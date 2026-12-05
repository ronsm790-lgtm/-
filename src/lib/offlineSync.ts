import { ApiError, apiFetch } from './api.ts';
import {
  getFirestorePendingWriteCount,
  subscribeFirestorePendingWrites,
  waitForFirestoreOnlineSync,
} from './firebase.ts';
import {
  classifySyncError,
  createOperationId,
  summarizeQueueItems,
  type OfflineItemStatus,
  type OfflineQueueCounts,
} from './offlineRules.ts';

export type { OfflineItemStatus, OfflineQueueCounts };

export interface OfflineMutationItem {
  id?: number;
  operationId: string;
  idempotencyKey: string;
  url: string;
  method: 'POST' | 'PUT' | 'DELETE';
  body: string;
  label: string;
  status: OfflineItemStatus;
  retryCount: number;
  lastError?: string;
  createdAt: number;
  updatedAt?: number;
}

const DB_NAME = 'al_muntadhar_offline_queue';
const STORE_NAME = 'mutations';
const DB_VERSION = 2;

type QueueListener = (count: number, summary: OfflineQueueCounts) => void;
const listeners = new Set<QueueListener>();
let lastCloudSyncAt: string | null = null;

export function getLastCloudSyncAt(): string | null {
  return lastCloudSyncAt;
}

export function markLastCloudSyncAt(iso?: string): void {
  lastCloudSyncAt = iso || new Date().toISOString();
}

function openQueueDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id', autoIncrement: true });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open offline queue'));
  });
}

let fsBridgeSubscribed = false;

function buildCombinedSummary(items: OfflineMutationItem[]): OfflineQueueCounts {
  const base = summarizeQueueItems(items);
  const fsPending = getFirestorePendingWriteCount();
  return {
    total: base.total + fsPending,
    pending: base.pending + fsPending,
    conflict: base.conflict,
    failed: base.failed,
  };
}

async function notifyListeners(): Promise<OfflineQueueCounts> {
  const items = await listOfflineQueue();
  const summary = buildCombinedSummary(items);
  listeners.forEach((cb) => {
    try {
      cb(summary.total, summary);
    } catch {
      // ignore listener errors
    }
  });
  return summary;
}

export function subscribeOfflineQueue(listener: QueueListener): () => void {
  if (!fsBridgeSubscribed) {
    fsBridgeSubscribed = true;
    subscribeFirestorePendingWrites(() => {
      void notifyListeners();
    });
  }
  listeners.add(listener);
  void listOfflineQueue().then((items) => {
    const summary = buildCombinedSummary(items);
    listener(summary.total, summary);
  });
  return () => {
    listeners.delete(listener);
  };
}

export async function getOfflineQueueCount(): Promise<number> {
  try {
    const db = await openQueueDb();
    return await new Promise<number>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const countReq = store.count();
      countReq.onsuccess = () => resolve(countReq.result || 0);
      countReq.onerror = () => resolve(0);
    });
  } catch {
    return 0;
  }
}

export async function listOfflineQueue(): Promise<OfflineMutationItem[]> {
  try {
    const db = await openQueueDb();
    return await new Promise<OfflineMutationItem[]>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.getAll();
      req.onsuccess = () => {
        const rows = ((req.result as Array<Partial<OfflineMutationItem>>) || []).map((row) => ({
          id: row.id,
          operationId: row.operationId || `legacy_${row.id || Date.now()}`,
          idempotencyKey: row.idempotencyKey || row.operationId || `legacy_${row.id || Date.now()}`,
          url: String(row.url || ''),
          method: (row.method || 'POST') as 'POST' | 'PUT' | 'DELETE',
          body: String(row.body || '{}'),
          label: String(row.label || 'عملية محلية'),
          status: (row.status || 'pending') as OfflineItemStatus,
          retryCount: Number(row.retryCount || 0),
          lastError: row.lastError,
          createdAt: Number(row.createdAt || Date.now()),
          updatedAt: row.updatedAt,
        }));
        resolve(rows);
      };
      req.onerror = () => resolve([]);
    });
  } catch {
    return [];
  }
}

export async function enqueueOfflineMutation(
  item: Pick<OfflineMutationItem, 'url' | 'method' | 'body' | 'label'> & {
    operationId?: string;
    idempotencyKey?: string;
  }
): Promise<OfflineMutationItem> {
  const operationId = item.operationId || createOperationId();
  const entry: Omit<OfflineMutationItem, 'id'> = {
    operationId,
    idempotencyKey: item.idempotencyKey || operationId,
    url: item.url,
    method: item.method,
    body: item.body,
    label: item.label,
    status: 'pending',
    retryCount: 0,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };

  const db = await openQueueDb();
  const id = await new Promise<number>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const req = store.add(entry);
    req.onsuccess = () => resolve(Number(req.result));
    req.onerror = () => reject(req.error || new Error('Queue add failed'));
  });
  await notifyListeners();
  return { ...entry, id };
}

async function updateOfflineMutation(item: OfflineMutationItem): Promise<void> {
  if (typeof item.id !== 'number') return;
  const db = await openQueueDb();
  await new Promise<void>((resolve) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const req = store.put({ ...item, updatedAt: Date.now() });
    req.onsuccess = () => resolve();
    req.onerror = () => resolve();
  });
}

export async function discardOfflineMutation(id: number): Promise<void> {
  const db = await openQueueDb();
  await new Promise<void>((resolve) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const req = store.delete(id);
    req.onsuccess = () => resolve();
    req.onerror = () => resolve();
  });
  await notifyListeners();
}

export async function retryOfflineMutation(id: number): Promise<{ ok: boolean; error?: string }> {
  const items = await listOfflineQueue();
  const target = items.find((i) => i.id === id);
  if (!target) return { ok: false, error: 'العنصر غير موجود في قائمة المزامنة.' };

  await updateOfflineMutation({ ...target, status: 'syncing' });
  try {
    await apiFetch(target.url, {
      method: target.method,
      body: target.body,
      headers: {
        'X-Idempotency-Key': target.idempotencyKey,
      },
    });
    await discardOfflineMutation(id);
    markLastCloudSyncAt();
    return { ok: true };
  } catch (err) {
    const status = err instanceof ApiError ? err.status : undefined;
    const msg = err instanceof Error ? err.message : String(err);
    const kind = classifySyncError(status, msg);
    await updateOfflineMutation({
      ...target,
      status: kind === 'conflict' ? 'conflict' : kind === 'validation' ? 'failed' : 'pending',
      retryCount: target.retryCount + 1,
      lastError: msg,
    });
    await notifyListeners();
    return { ok: false, error: msg };
  }
}

export async function flushOfflineQueue(): Promise<{
  synced: number;
  conflicts: number;
  failed: number;
  remaining: number;
}> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    const current = await listOfflineQueue();
    const s = summarizeQueueItems(current);
    return { synced: 0, conflicts: s.conflict, failed: s.failed, remaining: s.total };
  }

  const items = await listOfflineQueue();
  let synced = 0;

  for (const item of items) {
    // Only auto-flush pending/syncing items; conflicted/failed items stay visible until operator resolves/retries
    if (item.status === 'conflict' || item.status === 'failed') {
      continue;
    }

    try {
      await updateOfflineMutation({ ...item, status: 'syncing' });
      await apiFetch(item.url, {
        method: item.method,
        body: item.body,
        headers: {
          'X-Idempotency-Key': item.idempotencyKey,
        },
      });
      if (typeof item.id === 'number') {
        await discardOfflineMutation(item.id);
      }
      synced++;
      markLastCloudSyncAt();
    } catch (err) {
      const statusCode = err instanceof ApiError ? err.status : undefined;
      const msg = err instanceof Error ? err.message : String(err);
      const kind = classifySyncError(statusCode, msg);

      if (kind === 'auth') {
        await updateOfflineMutation({
          ...item,
          status: 'pending',
          lastError: 'انتهت جلسة الإدارة — يرجى إعادة تسجيل الدخول لاستكمال المزامنة.',
        });
        break;
      }

      if (kind === 'conflict') {
        await updateOfflineMutation({
          ...item,
          status: 'conflict',
          retryCount: item.retryCount + 1,
          lastError: msg,
        });
        continue;
      }

      if (kind === 'validation') {
        await updateOfflineMutation({
          ...item,
          status: 'failed',
          retryCount: item.retryCount + 1,
          lastError: msg,
        });
        continue;
      }

      // Network failure: keep pending in queue and abort remaining flush
      await updateOfflineMutation({
        ...item,
        status: 'pending',
        retryCount: item.retryCount + 1,
        lastError: msg,
      });
      break;
    }
  }

  const summary = await notifyListeners();
  return {
    synced,
    conflicts: summary.conflict,
    failed: summary.failed,
    remaining: summary.total,
  };
}

export async function saveWithOfflineFallback<T>(
  url: string,
  method: 'POST' | 'PUT' | 'DELETE',
  payload: unknown,
  label: string
): Promise<{ queued: boolean; response?: T }> {
  const body = JSON.stringify(payload);
  const operationId = createOperationId();
  try {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      throw new Error('offline');
    }
    const response = await apiFetch<T>(url, {
      method,
      body,
      headers: {
        'X-Idempotency-Key': operationId,
      },
    });
    markLastCloudSyncAt();
    return { queued: false, response };
  } catch (err) {
    const statusCode = err instanceof ApiError ? err.status : undefined;
    const msg = err instanceof Error ? err.message : '';
    const kind = classifySyncError(statusCode, msg);
    if (kind !== 'network') {
      throw err;
    }
    await enqueueOfflineMutation({
      url,
      method,
      body,
      label,
      operationId,
      idempotencyKey: operationId,
    });
    return { queued: true };
  }
}

let listenerRegistered = false;
export function registerOfflineAutoSync(onSynced?: (synced: number) => void): void {
  if (listenerRegistered || typeof window === 'undefined') return;
  listenerRegistered = true;
  const triggerSync = () => {
    void (async () => {
      const hadFsPending = getFirestorePendingWriteCount() > 0;
      const [res] = await Promise.all([flushOfflineQueue(), waitForFirestoreOnlineSync()]);
      const syncedTotal = res.synced + (hadFsPending ? 1 : 0);
      if (syncedTotal > 0) {
        onSynced?.(syncedTotal);
      }
    })();
  };
  window.addEventListener('online', triggerSync);
  if (typeof navigator !== 'undefined' && navigator.onLine !== false) {
    void getOfflineQueueCount().then((c) => {
      if (c > 0) triggerSync();
    });
  }
}
