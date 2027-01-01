import { doc, writeBatch } from 'firebase/firestore';
import { ApiError, apiFetch } from './api.ts';
import {
  db,
  getFirestorePendingWriteCount,
  subscribeFirestorePendingWrites,
  waitForFirestoreOnlineSync,
} from './firebase.ts';
import {
  buildOutboxDedupeKey,
  classifySyncError,
  coalesceOutboxItems,
  createOperationId,
  summarizeQueueItems,
  type OfflineItemStatus,
  type OfflineQueueCounts,
  type SyncPhase,
} from './offlineRules.ts';

export type { OfflineItemStatus, OfflineQueueCounts, SyncPhase };

export interface FirestoreOutboxOp {
  collection: string;
  docId: string;
  type: 'set' | 'update' | 'delete';
  data?: Record<string, unknown>;
  merge?: boolean;
}

export interface OfflineMutationItem {
  id?: number;
  operationId: string;
  idempotencyKey: string;
  dedupeKey?: string;
  kind?: 'api' | 'firestore_batch';
  firestoreOps?: FirestoreOutboxOp[];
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
const FIRESTORE_BATCH_CHUNK_SIZE = 450;

type QueueListener = (count: number, summary: OfflineQueueCounts) => void;
type SyncPhaseListener = (phase: SyncPhase) => void;

const listeners = new Set<QueueListener>();
const syncPhaseListeners = new Set<SyncPhaseListener>();
let lastCloudSyncAt: string | null = null;
let currentSyncPhase: SyncPhase = 'idle';
let syncedResetTimer: ReturnType<typeof setTimeout> | null = null;
let flushInFlightPromise: Promise<{
  synced: number;
  conflicts: number;
  failed: number;
  remaining: number;
}> | null = null;

function setSyncPhase(next: SyncPhase): void {
  if (syncedResetTimer) {
    clearTimeout(syncedResetTimer);
    syncedResetTimer = null;
  }
  currentSyncPhase = next;
  syncPhaseListeners.forEach((cb) => {
    try {
      cb(next);
    } catch {
      // ignore listener errors
    }
  });
  if (next === 'synced') {
    syncedResetTimer = setTimeout(() => {
      syncedResetTimer = null;
      if (currentSyncPhase === 'synced') {
        currentSyncPhase = 'idle';
        syncPhaseListeners.forEach((cb) => {
          try {
            cb('idle');
          } catch {
            // ignore
          }
        });
      }
    }, 4500);
  }
}

export function getSyncPhase(): SyncPhase {
  return currentSyncPhase;
}

export function subscribeSyncPhase(listener: SyncPhaseListener): () => void {
  syncPhaseListeners.add(listener);
  try {
    listener(currentSyncPhase);
  } catch {
    // ignore
  }
  return () => {
    syncPhaseListeners.delete(listener);
  };
}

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
      const database = req.result;
      if (!database.objectStoreNames.contains(STORE_NAME)) {
        database.createObjectStore(STORE_NAME, { keyPath: 'id', autoIncrement: true });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open offline queue'));
  });
}

let fsBridgeSubscribed = false;

function buildCombinedSummary(items: OfflineMutationItem[]): OfflineQueueCounts {
  const { kept } = coalesceOutboxItems(items);
  const base = summarizeQueueItems(kept);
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
    const items = await listOfflineQueue();
    return coalesceOutboxItems(items).kept.length;
  } catch {
    return 0;
  }
}

export async function listOfflineQueue(): Promise<OfflineMutationItem[]> {
  try {
    const database = await openQueueDb();
    return await new Promise<OfflineMutationItem[]>((resolve) => {
      const tx = database.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.getAll();
      req.onsuccess = () => {
        const rows = ((req.result as Array<Partial<OfflineMutationItem>>) || []).map((row) => ({
          id: row.id,
          operationId: row.operationId || `legacy_${row.id || Date.now()}`,
          idempotencyKey: row.idempotencyKey || row.operationId || `legacy_${row.id || Date.now()}`,
          dedupeKey: row.dedupeKey,
          kind: (row.kind || 'api') as 'api' | 'firestore_batch',
          firestoreOps: Array.isArray(row.firestoreOps) ? row.firestoreOps : undefined,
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

async function deleteMutationIdsRaw(ids: number[]): Promise<void> {
  if (ids.length === 0) return;
  const database = await openQueueDb();
  await new Promise<void>((resolve) => {
    const tx = database.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    for (const id of ids) {
      store.delete(id);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
    tx.onabort = () => resolve();
  });
}

export async function enqueueOfflineMutation(
  item: Pick<OfflineMutationItem, 'url' | 'method' | 'body' | 'label'> & {
    operationId?: string;
    idempotencyKey?: string;
    dedupeKey?: string;
    kind?: 'api' | 'firestore_batch';
    firestoreOps?: FirestoreOutboxOp[];
  }
): Promise<OfflineMutationItem> {
  const operationId = item.operationId || createOperationId();
  const dedupeKey = item.dedupeKey ?? buildOutboxDedupeKey(item.method, item.url, item.body);
  const now = Date.now();
  const entry: Omit<OfflineMutationItem, 'id'> = {
    operationId,
    idempotencyKey: item.idempotencyKey || operationId,
    dedupeKey,
    kind: item.kind || 'api',
    firestoreOps: item.firestoreOps,
    url: item.url,
    method: item.method,
    body: item.body,
    label: item.label,
    status: 'pending',
    retryCount: 0,
    createdAt: now,
    updatedAt: now,
  };

  if (dedupeKey) {
    const existing = await listOfflineQueue();
    const superseded = existing
      .filter(
        (row) =>
          row.dedupeKey === dedupeKey &&
          (row.status === 'pending' || row.status === 'syncing') &&
          typeof row.id === 'number'
      )
      .map((row) => row.id as number);
    if (superseded.length > 0) {
      await deleteMutationIdsRaw(superseded);
    }
  }

  const database = await openQueueDb();
  const id = await new Promise<number>((resolve, reject) => {
    const tx = database.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const req = store.add(entry);
    req.onsuccess = () => resolve(Number(req.result));
    req.onerror = () => reject(req.error || new Error('Queue add failed'));
  });
  await notifyListeners();
  return { ...entry, id };
}

export async function enqueueFirestoreBatchOutbox(params: {
  ops: FirestoreOutboxOp[];
  label: string;
  dedupeKey?: string;
}): Promise<OfflineMutationItem | null> {
  if (!params.ops || params.ops.length === 0) return null;
  return enqueueOfflineMutation({
    url: 'firestore://batch',
    method: 'POST',
    body: JSON.stringify({ count: params.ops.length }),
    label: params.label,
    kind: 'firestore_batch',
    firestoreOps: params.ops,
    dedupeKey: params.dedupeKey,
  });
}

async function commitFirestoreBatchOps(ops: FirestoreOutboxOp[]): Promise<void> {
  for (let i = 0; i < ops.length; i += FIRESTORE_BATCH_CHUNK_SIZE) {
    const chunk = ops.slice(i, i + FIRESTORE_BATCH_CHUNK_SIZE);
    const batch = writeBatch(db);
    for (const op of chunk) {
      const ref = doc(db, op.collection, op.docId);
      if (op.type === 'delete') {
        batch.delete(ref);
      } else if (op.type === 'update') {
        batch.update(ref, op.data || {});
      } else {
        batch.set(ref, op.data || {}, { merge: op.merge !== false });
      }
    }
    await batch.commit();
  }
}

async function updateOfflineMutation(item: OfflineMutationItem): Promise<void> {
  if (typeof item.id !== 'number') return;
  const database = await openQueueDb();
  await new Promise<void>((resolve) => {
    const tx = database.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const req = store.put({ ...item, updatedAt: Date.now() });
    req.onsuccess = () => resolve();
    req.onerror = () => resolve();
  });
}

export async function discardOfflineMutation(id: number): Promise<void> {
  await deleteMutationIdsRaw([id]);
  await notifyListeners();
}

export async function retryOfflineMutation(id: number): Promise<{ ok: boolean; error?: string }> {
  const items = await listOfflineQueue();
  const target = items.find((i) => i.id === id);
  if (!target) return { ok: false, error: 'العنصر غير موجود في قائمة المزامنة.' };

  await updateOfflineMutation({ ...target, status: 'syncing' });
  setSyncPhase('syncing');
  try {
    if (target.kind === 'firestore_batch' && Array.isArray(target.firestoreOps)) {
      await commitFirestoreBatchOps(target.firestoreOps);
    } else {
      await apiFetch(target.url, {
        method: target.method,
        body: target.body,
        headers: {
          'X-Idempotency-Key': target.idempotencyKey,
        },
      });
    }
    await discardOfflineMutation(id);
    markLastCloudSyncAt();
    setSyncPhase('synced');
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
    setSyncPhase('error');
    await notifyListeners();
    return { ok: false, error: msg };
  }
}

async function runFlushOfflineQueue(): Promise<{
  synced: number;
  conflicts: number;
  failed: number;
  remaining: number;
}> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    const current = await listOfflineQueue();
    const s = buildCombinedSummary(current);
    return { synced: 0, conflicts: s.conflict, failed: s.failed, remaining: s.total };
  }

  const rawItems = await listOfflineQueue();
  const { kept: items, supersededIds } = coalesceOutboxItems(rawItems);
  if (supersededIds.length > 0) {
    await deleteMutationIdsRaw(supersededIds);
  }

  const pendingItems = items.filter(
    (item) => item.status !== 'conflict' && item.status !== 'failed'
  );
  if (pendingItems.length > 0) {
    setSyncPhase('syncing');
  }

  let synced = 0;
  let hadNetworkError = false;

  for (const item of pendingItems) {
    try {
      await updateOfflineMutation({ ...item, status: 'syncing' });
      if (item.kind === 'firestore_batch' && Array.isArray(item.firestoreOps)) {
        await commitFirestoreBatchOps(item.firestoreOps);
      } else {
        await apiFetch(item.url, {
          method: item.method,
          body: item.body,
          headers: {
            'X-Idempotency-Key': item.idempotencyKey,
          },
        });
      }
      if (typeof item.id === 'number') {
        await deleteMutationIdsRaw([item.id]);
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
        hadNetworkError = true;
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
      hadNetworkError = true;
      break;
    }
  }

  const summary = await notifyListeners();
  if (synced > 0 && summary.pending === 0 && !hadNetworkError) {
    setSyncPhase('synced');
  } else if (hadNetworkError && pendingItems.length > 0) {
    setSyncPhase('error');
  } else if (summary.pending === 0 && currentSyncPhase === 'syncing') {
    setSyncPhase('idle');
  }

  return {
    synced,
    conflicts: summary.conflict,
    failed: summary.failed,
    remaining: summary.total,
  };
}

export async function flushOfflineQueue(): Promise<{
  synced: number;
  conflicts: number;
  failed: number;
  remaining: number;
}> {
  if (flushInFlightPromise) {
    return flushInFlightPromise;
  }
  flushInFlightPromise = runFlushOfflineQueue().finally(() => {
    flushInFlightPromise = null;
  });
  return flushInFlightPromise;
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
      dedupeKey: buildOutboxDedupeKey(method, url, body),
    });
    return { queued: true };
  }
}

let listenerRegistered = false;
const autoSyncCallbacks = new Set<(synced: number) => void>();

export function registerOfflineAutoSync(onSynced?: (synced: number) => void): void {
  if (onSynced) {
    autoSyncCallbacks.add(onSynced);
  }
  if (listenerRegistered || typeof window === 'undefined') return;
  listenerRegistered = true;

  const triggerSync = () => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    void (async () => {
      const hadFsPending = getFirestorePendingWriteCount() > 0;
      const [res] = await Promise.all([flushOfflineQueue(), waitForFirestoreOnlineSync()]);
      const syncedTotal = res.synced + (hadFsPending ? 1 : 0);
      if (syncedTotal > 0) {
        setSyncPhase('synced');
        autoSyncCallbacks.forEach((cb) => {
          try {
            cb(syncedTotal);
          } catch {
            // ignore
          }
        });
      }
    })();
  };

  const handleVisibility = () => {
    if (typeof document !== 'undefined' && document.hidden) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    void getOfflineQueueCount().then((c) => {
      if (c > 0 || getFirestorePendingWriteCount() > 0) {
        triggerSync();
      }
    });
  };

  window.addEventListener('online', triggerSync);
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', handleVisibility);
  }

  if (typeof navigator !== 'undefined' && navigator.onLine !== false) {
    void getOfflineQueueCount().then((c) => {
      if (c > 0 || getFirestorePendingWriteCount() > 0) triggerSync();
    });
  }
}

