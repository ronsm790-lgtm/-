import {
  collection,
  doc,
  onSnapshot,
  query,
  setDoc,
  where,
  type Query,
  type DocumentData,
  type Unsubscribe,
} from 'firebase/firestore';
import {
  db,
  isClientOffline,
  resilientGetDoc,
  resilientGetDocs,
} from './firebase.ts';
import {
  getLocalBucketSync,
  getLocalCacheEpoch,
  getLocalKvSync,
  getSectionSyncCursor,
  hasAnyStoredRoleSession,
  setLocalBucket,
  setLocalKv,
  setSectionSyncCursor,
} from './localDbCache.ts';
import {
  advanceSyncCursor,
  collectDeletedIdsSince,
  computeSafeDeltaQueryCursor,
  createEmptySyncMeta,
  mergeDeltaRecords,
  pruneOldTombstones,
  resolveNextSyncCursor,
  shouldSyncSection,
  type DeletionTombstone,
  type SyncMetaState,
  type SyncSectionKey,
} from './smartSyncEngine.ts';
import { realtimeListeners } from './realtimeListenerManager.ts';

const SYNC_META_COLLECTION = 'school_state';
const SYNC_META_DOC_ID = 'sync_meta';
const LOCAL_SYNC_META_KV_KEY = 'remote_sync_meta_snapshot_v1';

let inMemorySyncMeta: SyncMetaState | null = null;
let lastMetaFetchedAt = 0;
let inFlightMetaPromise: Promise<SyncMetaState> | null = null;
const syncMetaListeners = new Set<(meta: SyncMetaState) => void>();

export function resetInMemorySyncMeta(): void {
  inMemorySyncMeta = null;
  lastMetaFetchedAt = 0;
  inFlightMetaPromise = null;
}

function isSameSyncMeta(a: SyncMetaState | null, b: SyncMetaState): boolean {
  if (!a) return false;
  if (a.revision !== b.revision || a.updatedAt !== b.updatedAt) return false;
  for (const key of Object.keys(b.sections) as SyncSectionKey[]) {
    if ((a.sections[key] || '') !== (b.sections[key] || '')) return false;
  }
  return JSON.stringify(a.tombstones || {}) === JSON.stringify(b.tombstones || {});
}

function normalizeSyncMeta(raw: Record<string, unknown> | undefined | null): SyncMetaState {
  const base = createEmptySyncMeta();
  if (!raw || typeof raw !== 'object') return base;
  const rawSections =
    raw.sections && typeof raw.sections === 'object'
      ? (raw.sections as Record<string, unknown>)
      : {};
  for (const key of Object.keys(base.sections) as SyncSectionKey[]) {
    if (typeof rawSections[key] === 'string') {
      base.sections[key] = String(rawSections[key]);
    }
  }
  const rawTombstones =
    raw.tombstones && typeof raw.tombstones === 'object'
      ? (raw.tombstones as Record<string, unknown>)
      : {};
  for (const key of Object.keys(rawTombstones) as SyncSectionKey[]) {
    const arr = rawTombstones[key];
    if (Array.isArray(arr)) {
      base.tombstones[key] = arr
        .filter((x): x is DeletionTombstone => Boolean(x && typeof x === 'object' && 'id' in x))
        .map((x) => ({ id: String(x.id), deletedAt: String(x.deletedAt || '') }));
    }
  }
  base.revision = Number(raw.revision || 0);
  base.updatedAt = typeof raw.updatedAt === 'string' ? raw.updatedAt : '';
  return base;
}

export function getCachedSyncMeta(): SyncMetaState {
  if (inMemorySyncMeta) return inMemorySyncMeta;
  const stored = getLocalKvSync<SyncMetaState>(LOCAL_SYNC_META_KV_KEY);
  if (stored) {
    inMemorySyncMeta = stored;
    return stored;
  }
  return createEmptySyncMeta();
}

function storeSyncMetaLocally(meta: SyncMetaState, expectedEpoch = getLocalCacheEpoch()): void {
  if (expectedEpoch !== getLocalCacheEpoch()) return;
  const changed = !isSameSyncMeta(inMemorySyncMeta, meta);
  inMemorySyncMeta = meta;
  lastMetaFetchedAt = Date.now();
  if (hasAnyStoredRoleSession()) {
    setLocalKv(LOCAL_SYNC_META_KV_KEY, meta, expectedEpoch);
  }
  if (!changed) return;
  for (const cb of syncMetaListeners) {
    try {
      cb(meta);
    } catch {
      // ignore listener errors
    }
  }
}

/**
 * Reads `school_state/sync_meta` from Firestore (coalesced across rapid boot calls)
 * so we know with 1 single document read which sections actually changed.
 */
export async function fetchSyncMetaFromFirestore(maxAgeMs = 1500): Promise<SyncMetaState> {
  if (isClientOffline()) {
    return getCachedSyncMeta();
  }
  if (inMemorySyncMeta && Date.now() - lastMetaFetchedAt < maxAgeMs) {
    return inMemorySyncMeta;
  }
  if (inFlightMetaPromise) {
    return inFlightMetaPromise;
  }
  const epoch = getLocalCacheEpoch();
  inFlightMetaPromise = (async () => {
    try {
      const snap = await resilientGetDoc(doc(db, SYNC_META_COLLECTION, SYNC_META_DOC_ID));
      if (epoch !== getLocalCacheEpoch()) {
        return createEmptySyncMeta();
      }
      if (snap?.exists()) {
        const normalized = normalizeSyncMeta(snap.data() as Record<string, unknown>);
        storeSyncMetaLocally(normalized, epoch);
        return normalized;
      }
    } catch {
      // fallback cleanly to cached meta
    }
    return getCachedSyncMeta();
  })().finally(() => {
    inFlightMetaPromise = null;
  });
  return inFlightMetaPromise;
}

const SYNC_META_CHANNEL_KEY = 'school_state:sync_meta';

export function subscribeToSyncMeta(listener: (meta: SyncMetaState) => void): Unsubscribe {
  syncMetaListeners.add(listener);

  const unsubManaged = realtimeListeners.subscribe<SyncMetaState>({
    key: SYNC_META_CHANNEL_KEY,
    isEqual: (prev, next) => isSameSyncMeta(prev, next),
    attach: ({ onData }) => {
      try {
        return onSnapshot(
          doc(db, SYNC_META_COLLECTION, SYNC_META_DOC_ID),
          (snap) => {
            if (snap.exists()) {
              const normalized = normalizeSyncMeta(snap.data() as Record<string, unknown>);
              onData(normalized);
            }
          },
          () => {
            // Ignore transient offline/listener warnings; cached meta remains intact
          }
        );
      } catch {
        return () => {};
      }
    },
    onData: (normalized) => {
      storeSyncMetaLocally(normalized);
    },
  });

  return () => {
    syncMetaListeners.delete(listener);
    unsubManaged();
  };
}

/**
 * Stamps a monotonic `lastUpdated` cursor for one or more sections and appends deletion tombstones
 * so every other online/returning client knows exactly what delta to fetch.
 */
export async function bumpSyncMetaSections(
  sections: SyncSectionKey[],
  deletedIdsBySection?: Partial<Record<SyncSectionKey, string[]>>
): Promise<SyncMetaState> {
  const current = inMemorySyncMeta ?? getCachedSyncMeta();
  const next: SyncMetaState = {
    revision: (Number(current.revision) || 0) + 1,
    sections: { ...current.sections },
    tombstones: { ...current.tombstones },
    updatedAt: advanceSyncCursor(current.updatedAt),
  };

  for (const sec of sections) {
    const bumpedIso = advanceSyncCursor(current.sections[sec], next.updatedAt);
    next.sections[sec] = bumpedIso;
    const deletedIds = deletedIdsBySection?.[sec];
    if (deletedIds && deletedIds.length > 0) {
      const existingList = Array.isArray(next.tombstones[sec]) ? [...next.tombstones[sec]!] : [];
      for (const delId of deletedIds) {
        if (!delId) continue;
        existingList.push({ id: String(delId), deletedAt: bumpedIso });
      }
      next.tombstones[sec] = pruneOldTombstones(existingList, bumpedIso, 90);
    }
  }

  storeSyncMetaLocally(next);

  if (!isClientOffline()) {
    void setDoc(doc(db, SYNC_META_COLLECTION, SYNC_META_DOC_ID), next, { merge: true }).catch(
      () => {}
    );
  }

  return next;
}

export function bumpSyncMetaSection(
  section: SyncSectionKey,
  deletedIds?: string[]
): Promise<SyncMetaState> {
  return bumpSyncMetaSections(
    [section],
    deletedIds && deletedIds.length > 0 ? { [section]: deletedIds } : undefined
  );
}

/**
 * Generic Delta Sync Engine over IndexedDB:
 * 1. Serves cached IndexedDB bucket immediately with ZERO collection reads if `remoteLastUpdated <= localCursor`.
 * 2. When `remoteLastUpdated > localCursor` and local data already exists, executes a Delta query
 *    (`updatedAt > localCursor` or a scoped query), merges updates/additions, prunes tombstoned deletions,
 *    and stores everything in IndexedDB with zero limits.
 * 3. On cold start (empty IndexedDB), fetches full allowed scope once and establishes the local cursor.
 */
export async function syncCollectionWithDelta<T>(params: {
  section: SyncSectionKey;
  bucketKey: string;
  collectionName: string;
  scopeSuffix?: string;
  getId: (docId: string, data: Record<string, unknown>) => string;
  normalize: (docId: string, data: Record<string, unknown>) => T | null;
  itemId: (item: T) => string | number;
  buildFullQuery?: () => Query<DocumentData>;
  buildDeltaQuery?: (localCursor: string) => Query<DocumentData>;
  sortFn?: (a: T, b: T) => number;
  postFilter?: (items: T[]) => T[];
}): Promise<T[]> {
  const epoch = getLocalCacheEpoch();
  const scopeSuffix = params.scopeSuffix || 'global';
  const localItems = getLocalBucketSync<T>(params.bucketKey);
  const localCursor = getSectionSyncCursor(params.section, scopeSuffix);
  const hasLocalData = Array.isArray(localItems);

  if (isClientOffline()) {
    const out = localItems ?? [];
    return params.postFilter ? params.postFilter(out) : out;
  }

  const meta = await fetchSyncMetaFromFirestore();
  if (epoch !== getLocalCacheEpoch()) {
    return [];
  }
  const remoteUpdatedAt = meta.sections[params.section] || '';

  const needsPull = shouldSyncSection({
    remoteUpdatedAt,
    localCursor,
    hasLocalData,
  });

  if (!needsPull && localItems) {
    return params.postFilter ? params.postFilter(localItems) : localItems;
  }

  const safeDeltaCursor = computeSafeDeltaQueryCursor(localCursor, 10_000);
  const isDeltaPull = hasLocalData && Boolean(safeDeltaCursor);
  let snap = null;

  try {
    if (isDeltaPull) {
      const deltaQuery = params.buildDeltaQuery
        ? params.buildDeltaQuery(safeDeltaCursor)
        : query(collection(db, params.collectionName), where('updatedAt', '>', safeDeltaCursor));
      snap = await resilientGetDocs(deltaQuery);
    } else {
      const fullQuery = params.buildFullQuery
        ? params.buildFullQuery()
        : collection(db, params.collectionName);
      snap = await resilientGetDocs(fullQuery);
    }
  } catch {
    // Fallback cleanly to local IndexedDB data if network drops mid-query
    const out = localItems ?? [];
    return params.postFilter ? params.postFilter(out) : out;
  }

  if (epoch !== getLocalCacheEpoch()) {
    return [];
  }

  if (!snap) {
    const out = localItems ?? [];
    return params.postFilter ? params.postFilter(out) : out;
  }

  const fetchedItems: T[] = [];
  const fetchedTimestamps: string[] = [];
  snap.forEach((d) => {
    const raw = d.data() as Record<string, unknown>;
    const ts =
      typeof raw.updatedAt === 'string' && raw.updatedAt
        ? raw.updatedAt
        : typeof raw.createdAt === 'string'
          ? raw.createdAt
          : '';
    if (ts) fetchedTimestamps.push(ts);
    const normalized = params.normalize(d.id, raw);
    if (normalized) {
      fetchedItems.push(normalized);
    }
  });

  let nextItems: T[];
  if (isDeltaPull && localItems) {
    const deletedIds = collectDeletedIdsSince(meta.tombstones[params.section], localCursor);
    nextItems = mergeDeltaRecords({
      localItems,
      deltaItems: fetchedItems,
      deletedIds,
      getId: params.itemId,
      sortFn: params.sortFn,
    });
  } else {
    nextItems = fetchedItems;
    if (params.sortFn) {
      nextItems.sort(params.sortFn);
    }
  }

  if (params.postFilter) {
    nextItems = params.postFilter(nextItems);
  }

  if (epoch === getLocalCacheEpoch() && hasAnyStoredRoleSession()) {
    setLocalBucket(params.bucketKey, nextItems, epoch);
    const nextCursor = resolveNextSyncCursor(fetchedTimestamps, remoteUpdatedAt);
    setSectionSyncCursor(params.section, nextCursor, scopeSuffix, epoch);
  }

  return nextItems;
}
