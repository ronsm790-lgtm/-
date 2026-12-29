export const LOCAL_DRAFT_PREFIX = 'almuntadhar_local_draft_v1:';

export interface LocalDraftScope {
  kind: 'teacher_grades' | 'admin_grades' | 'daily_eval' | 'qual' | 'exemptions';
  owner?: string | null;
  yearId?: number | string | null;
  classId?: number | string | null;
  sectionId?: number | string | null;
  subjectId?: number | string | null;
  examId?: number | string | null;
  extra?: string | null;
}

export interface StoredDraftRecord<T> {
  value: T;
  updatedAt: number;
}

function getDefaultStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // Storage access blocked (private mode / quota)
  }
  return null;
}

/**
 * Builds a deterministic localStorage key for pending unsynced edits.
 * Keys remain intentionally preserved even across app closes or logout so
 * users never lose in-progress entries until cloud sync confirms them.
 */
export function buildLocalDraftKey(scope: LocalDraftScope): string {
  const parts = [
    scope.kind,
    scope.owner ? String(scope.owner).trim().toLowerCase() : 'all',
    scope.yearId ?? 'curr',
    scope.classId ?? 'na',
    scope.sectionId ?? 'na',
    scope.subjectId ?? 'na',
    scope.examId ?? 'na',
  ];
  if (scope.extra) {
    parts.push(String(scope.extra).trim());
  }
  return `${LOCAL_DRAFT_PREFIX}${parts.join(':')}`;
}

export function readLocalDraftMap<T>(
  key: string,
  storage: Storage | null = getDefaultStorage()
): Record<string, StoredDraftRecord<T>> {
  if (!storage || !key) return {};
  try {
    const raw = storage.getItem(key);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const result: Record<string, StoredDraftRecord<T>> = {};
    for (const [id, entry] of Object.entries(parsed as Record<string, unknown>)) {
      if (
        entry &&
        typeof entry === 'object' &&
        'value' in entry &&
        'updatedAt' in entry &&
        typeof (entry as StoredDraftRecord<T>).updatedAt === 'number'
      ) {
        result[id] = entry as StoredDraftRecord<T>;
      }
    }
    return result;
  } catch {
    return {};
  }
}

function writeRawMap<T>(
  key: string,
  map: Record<string, StoredDraftRecord<T>>,
  storage: Storage | null
): void {
  if (!storage || !key) return;
  try {
    const keys = Object.keys(map);
    if (keys.length === 0) {
      storage.removeItem(key);
    } else {
      storage.setItem(key, JSON.stringify(map));
    }
  } catch {
    // Ignore storage quota or serialization errors so typing is never interrupted
  }
}

export function writeLocalDraftEntry<T>(
  key: string,
  entryId: string | number,
  value: T,
  storage: Storage | null = getDefaultStorage(),
  now: number = Date.now()
): void {
  if (!storage || !key) return;
  const current = readLocalDraftMap<T>(key, storage);
  current[String(entryId)] = { value, updatedAt: now };
  writeRawMap(key, current, storage);
}

export function writeLocalDraftBatch<T>(
  key: string,
  entries: Record<string, T>,
  storage: Storage | null = getDefaultStorage(),
  now: number = Date.now()
): void {
  if (!storage || !key) return;
  const ids = Object.keys(entries);
  if (ids.length === 0) return;
  const current = readLocalDraftMap<T>(key, storage);
  for (const id of ids) {
    current[id] = { value: entries[id], updatedAt: now };
  }
  writeRawMap(key, current, storage);
}

export function clearLocalDraftEntries<T = unknown>(
  key: string,
  entryIds: Array<string | number>,
  storage: Storage | null = getDefaultStorage()
): void {
  if (!storage || !key || entryIds.length === 0) return;
  const current = readLocalDraftMap<T>(key, storage);
  let changed = false;
  for (const id of entryIds) {
    const strId = String(id);
    if (strId in current) {
      delete current[strId];
      changed = true;
    }
  }
  if (changed) {
    writeRawMap(key, current, storage);
  }
}

export function clearLocalDraftEntryIfMatches<T>(
  key: string,
  entryId: string | number,
  predicate: (storedValue: T) => boolean,
  storage: Storage | null = getDefaultStorage()
): boolean {
  if (!storage || !key) return false;
  const current = readLocalDraftMap<T>(key, storage);
  const strId = String(entryId);
  const rec = current[strId];
  if (!rec) return false;
  if (!predicate(rec.value)) return false;
  delete current[strId];
  writeRawMap(key, current, storage);
  return true;
}

export function clearLocalDraftKey(
  key: string,
  storage: Storage | null = getDefaultStorage()
): void {
  if (!storage || !key) return;
  try {
    storage.removeItem(key);
  } catch {
    // ignore
  }
}

export function countLocalDraftEntries(
  key: string,
  storage: Storage | null = getDefaultStorage()
): number {
  return Object.keys(readLocalDraftMap(key, storage)).length;
}
