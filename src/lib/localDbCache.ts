import {
  ALL_SYNC_SECTIONS,
  type LocalRoleScope,
  type SyncSectionKey,
} from './smartSyncEngine.ts';

const DB_NAME = 'al_muntadhar_local_db_v1';
const DB_VERSION = 1;
const KV_STORE = 'kv';
const COLLECTIONS_STORE = 'collections';

export interface PersistentParentSession {
  inquiryCode: string;
  studentName?: string;
  className?: string;
  sectionName?: string;
  mode: 'grades' | 'attendance';
  examId?: string;
  yearId: number | null;
  savedAt: string;
  persistent?: boolean;
}

export const PARENT_SESSION_LOCAL_KEY = 'almuntadhar_parent_session_v1';

// In-memory warm cache hydrated from IndexedDB so reads inside React/sync helpers are 0ms
const memoryKv = new Map<string, unknown>();
const memoryBuckets = new Map<string, unknown[]>();
let dbPromise: Promise<IDBDatabase | null> | null = null;
let hydrationPromise: Promise<void> | null = null;
let hydrated = false;
let cacheEpoch = 1;

export function getLocalCacheEpoch(): number {
  return cacheEpoch;
}

function hasIndexedDb(): boolean {
  return typeof window !== 'undefined' && typeof window.indexedDB !== 'undefined';
}

function openLocalDb(): Promise<IDBDatabase | null> {
  if (!hasIndexedDb()) return Promise.resolve(null);
  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const req = window.indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(KV_STORE)) {
          db.createObjectStore(KV_STORE);
        }
        if (!db.objectStoreNames.contains(COLLECTIONS_STORE)) {
          db.createObjectStore(COLLECTIONS_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

async function idbPut(
  storeName: string,
  key: string,
  value: unknown,
  expectedEpoch = cacheEpoch
): Promise<void> {
  if (expectedEpoch !== cacheEpoch) return;
  const db = await openLocalDb();
  if (!db || expectedEpoch !== cacheEpoch) return;
  await new Promise<void>((resolve) => {
    try {
      if (expectedEpoch !== cacheEpoch) {
        resolve();
        return;
      }
      const tx = db.transaction(storeName, 'readwrite');
      const store = tx.objectStore(storeName);
      store.put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function idbDelete(
  storeName: string,
  key: string,
  expectedEpoch = cacheEpoch
): Promise<void> {
  if (expectedEpoch !== cacheEpoch) return;
  const db = await openLocalDb();
  if (!db || expectedEpoch !== cacheEpoch) return;
  await new Promise<void>((resolve) => {
    try {
      if (expectedEpoch !== cacheEpoch) {
        resolve();
        return;
      }
      const tx = db.transaction(storeName, 'readwrite');
      const store = tx.objectStore(storeName);
      store.delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function idbClearAll(): Promise<void> {
  const db = await openLocalDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction([KV_STORE, COLLECTIONS_STORE], 'readwrite');
      tx.objectStore(KV_STORE).clear();
      tx.objectStore(COLLECTIONS_STORE).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

/**
 * Hydrates all IndexedDB key-values and unlimited collection buckets into warm memory at boot.
 */
export async function hydrateLocalDbCache(): Promise<void> {
  if (hydrated) return;
  if (hydrationPromise) return hydrationPromise;

  hydrationPromise = (async () => {
    const db = await openLocalDb();
    if (!db) {
      hydrated = true;
      return;
    }

    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction([KV_STORE, COLLECTIONS_STORE], 'readonly');
        const kvStore = tx.objectStore(KV_STORE);
        const colStore = tx.objectStore(COLLECTIONS_STORE);

        const kvReq = kvStore.openCursor();
        kvReq.onsuccess = () => {
          const cursor = kvReq.result;
          if (cursor) {
            if (!memoryKv.has(String(cursor.key))) {
              memoryKv.set(String(cursor.key), cursor.value);
            }
            cursor.continue();
          }
        };

        const colReq = colStore.openCursor();
        colReq.onsuccess = () => {
          const cursor = colReq.result;
          if (cursor) {
            if (!memoryBuckets.has(String(cursor.key)) && Array.isArray(cursor.value)) {
              memoryBuckets.set(String(cursor.key), cursor.value as unknown[]);
            }
            cursor.continue();
          }
        };

        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
        tx.onabort = () => resolve();
      } catch {
        resolve();
      }
    });

    hydrated = true;
  })();

  return hydrationPromise;
}

export function isLocalDbHydrated(): boolean {
  return hydrated;
}

export function getLocalKvSync<T>(key: string): T | null {
  if (memoryKv.has(key)) {
    return memoryKv.get(key) as T;
  }
  return null;
}

export async function getLocalKvAsync<T>(key: string): Promise<T | null> {
  await hydrateLocalDbCache();
  return getLocalKvSync<T>(key);
}

export function setLocalKv<T>(key: string, value: T, expectedEpoch = cacheEpoch): void {
  if (expectedEpoch !== cacheEpoch) return;
  memoryKv.set(key, value);
  void idbPut(KV_STORE, key, value, expectedEpoch);
}

export function removeLocalKv(key: string): void {
  const epoch = cacheEpoch;
  memoryKv.delete(key);
  void idbDelete(KV_STORE, key, epoch);
}

export function getLocalBucketSync<T>(bucketKey: string): T[] | null {
  if (memoryBuckets.has(bucketKey)) {
    return memoryBuckets.get(bucketKey) as T[];
  }
  return null;
}

export async function getLocalBucketAsync<T>(bucketKey: string): Promise<T[] | null> {
  await hydrateLocalDbCache();
  return getLocalBucketSync<T>(bucketKey);
}

export function setLocalBucket<T>(bucketKey: string, items: T[], expectedEpoch = cacheEpoch): void {
  if (expectedEpoch !== cacheEpoch) return;
  const copy = [...items];
  memoryBuckets.set(bucketKey, copy);
  void idbPut(COLLECTIONS_STORE, bucketKey, copy, expectedEpoch);
}

export function removeLocalBucket(bucketKey: string): void {
  const epoch = cacheEpoch;
  memoryBuckets.delete(bucketKey);
  void idbDelete(COLLECTIONS_STORE, bucketKey, epoch);
}

export function removeLocalKeysMatching(predicate: (key: string) => boolean): void {
  const epoch = cacheEpoch;
  for (const key of Array.from(memoryKv.keys())) {
    if (predicate(key)) {
      memoryKv.delete(key);
      void idbDelete(KV_STORE, key, epoch);
    }
  }
  for (const key of Array.from(memoryBuckets.keys())) {
    if (predicate(key)) {
      memoryBuckets.delete(key);
      void idbDelete(COLLECTIONS_STORE, key, epoch);
    }
  }
  if (typeof window !== 'undefined') {
    try {
      const toDelete: string[] = [];
      for (let i = 0; i < window.localStorage.length; i++) {
        const k = window.localStorage.key(i);
        if (k && predicate(k)) {
          toDelete.push(k);
        }
      }
      for (const k of toDelete) {
        window.localStorage.removeItem(k);
      }
    } catch {
      // ignore
    }
  }
}

// ============================================================================
// SECTION CURSORS & ROLE SCOPE TRACKING
// ============================================================================

const SYNC_CURSORS_KV_KEY = 'sync_section_cursors_v1';
const ROLE_SCOPE_KV_KEY = 'active_role_scope_v1';

export type SyncCursorMap = Partial<Record<string, string>>;

export function getLocalSyncCursors(): SyncCursorMap {
  return getLocalKvSync<SyncCursorMap>(SYNC_CURSORS_KV_KEY) ?? {};
}

export function getSectionSyncCursor(section: SyncSectionKey, scopeSuffix = 'global'): string {
  const map = getLocalSyncCursors();
  return map[`${section}:${scopeSuffix}`] || '';
}

export function setSectionSyncCursor(
  section: SyncSectionKey,
  isoTimestamp: string,
  scopeSuffix = 'global',
  expectedEpoch = cacheEpoch
): void {
  if (expectedEpoch !== cacheEpoch) return;
  const prev = getLocalSyncCursors();
  const next: SyncCursorMap = {
    ...prev,
    [`${section}:${scopeSuffix}`]: isoTimestamp,
  };
  setLocalKv(SYNC_CURSORS_KV_KEY, next, expectedEpoch);
}

export function resetAllSectionSyncCursors(): void {
  const empty: SyncCursorMap = {};
  for (const s of ALL_SYNC_SECTIONS) {
    empty[`${s}:global`] = '';
  }
  setLocalKv(SYNC_CURSORS_KV_KEY, empty);
}

export function getLocalRoleScope(): LocalRoleScope | null {
  return getLocalKvSync<LocalRoleScope>(ROLE_SCOPE_KV_KEY);
}

export function setLocalRoleScope(scope: LocalRoleScope): void {
  setLocalKv(ROLE_SCOPE_KV_KEY, scope);
}

// ============================================================================
// PERSISTENT PARENT SESSION (Saved locally until explicit logout)
// ============================================================================

export function getStoredParentSession(): PersistentParentSession | null {
  const fromMem = getLocalKvSync<PersistentParentSession>(PARENT_SESSION_LOCAL_KEY);
  if (fromMem?.inquiryCode) return fromMem;
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(PARENT_SESSION_LOCAL_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PersistentParentSession;
    if (!parsed || !parsed.inquiryCode) return null;
    memoryKv.set(PARENT_SESSION_LOCAL_KEY, parsed);
    return parsed;
  } catch {
    return null;
  }
}

export function saveStoredParentSession(session: PersistentParentSession): void {
  setLocalKv(PARENT_SESSION_LOCAL_KEY, session);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(PARENT_SESSION_LOCAL_KEY, JSON.stringify(session));
    } catch {
      // ignore localStorage quota; IndexedDB already stores it
    }
  }
}

export function clearStoredParentSession(): void {
  removeLocalKv(PARENT_SESSION_LOCAL_KEY);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.removeItem(PARENT_SESSION_LOCAL_KEY);
    } catch {
      // ignore
    }
  }
}

// ============================================================================
// MANUAL LOGOUT COMPLETE CACHE CLEANUP
// ============================================================================

export function hasAnyStoredRoleSession(): boolean {
  if (memoryKv.has(PARENT_SESSION_LOCAL_KEY) || memoryKv.has('almuntadhar_pwa_student_session_v1') || memoryKv.has('al_muntadhar_admin_token') || memoryKv.has('almuntadhar_offline_cache_v1:admin_session')) {
    return true;
  }
  if (typeof window === 'undefined') return false;
  try {
    return Boolean(
      window.localStorage.getItem('al_muntadhar_admin_token') ||
        window.sessionStorage.getItem('al_muntadhar_admin_token') ||
        window.localStorage.getItem('almuntadhar_pwa_student_session_v1') ||
        window.localStorage.getItem(PARENT_SESSION_LOCAL_KEY)
    );
  } catch {
    return false;
  }
}

/**
 * Clears all local IndexedDB role caches, sync cursors, and stored auth caches.
 * Must ONLY be invoked when the user explicitly clicks "تسجيل الخروج".
 */
export async function clearAllLocalRoleCaches(): Promise<void> {
  cacheEpoch += 1;
  memoryKv.clear();
  memoryBuckets.clear();
  hydrated = false;
  hydrationPromise = null;

  if (typeof window !== 'undefined') {
    try {
      const keysToRemove: string[] = [];
      for (let i = 0; i < window.localStorage.length; i++) {
        const k = window.localStorage.key(i);
        if (!k) continue;
        // Preserve visual theme/background appearance settings while wiping all role/school data & sessions
        if (k === 'al_muntadhar_appearance_v1') continue;
        if (
          k.startsWith('almuntadhar_') ||
          k.startsWith('al_muntadhar_')
        ) {
          keysToRemove.push(k);
        }
      }
      for (const k of keysToRemove) {
        window.localStorage.removeItem(k);
      }
      window.sessionStorage.removeItem('al_muntadhar_admin_token');
    } catch {
      // ignore
    }
  }

  await idbClearAll();
}
