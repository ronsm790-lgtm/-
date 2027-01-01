export const LOCAL_DRAFT_PREFIX = 'almuntadhar_local_draft_v1:';
export const LOCAL_DRAFT_IDB_NAME = 'almuntadhar_local_drafts_db';
export const LOCAL_DRAFT_IDB_STORE = 'drafts';

export type LocalDraftKind =
  | 'teacher_grades'
  | 'admin_grades'
  | 'daily_eval'
  | 'qual'
  | 'exemptions'
  | 'attendance_daily'
  | 'attendance_direct';

export interface LocalDraftScope {
  kind: LocalDraftKind;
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

function openDraftsDb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || typeof window.indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const req = window.indexedDB.open(LOCAL_DRAFT_IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(LOCAL_DRAFT_IDB_STORE)) {
          db.createObjectStore(LOCAL_DRAFT_IDB_STORE, { keyPath: 'key' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

const idbWriteQueues = new Map<string, Promise<void>>();

function enqueueIdbSync<T>(
  key: string,
  entries: Record<string, StoredDraftRecord<T>>
): void {
  if (typeof window === 'undefined' || typeof window.indexedDB === 'undefined' || !key) {
    return;
  }
  const snapshot = { ...entries };
  const prev = idbWriteQueues.get(key) ?? Promise.resolve();
  const next = prev
    .catch(() => {})
    .then(async () => {
      const db = await openDraftsDb();
      if (!db) return;
      await new Promise<void>((resolve) => {
        try {
          const tx = db.transaction(LOCAL_DRAFT_IDB_STORE, 'readwrite');
          const store = tx.objectStore(LOCAL_DRAFT_IDB_STORE);
          if (Object.keys(snapshot).length === 0) {
            store.delete(key);
          } else {
            store.put({
              key,
              entries: snapshot,
              updatedAt: Date.now(),
            });
          }
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => {
            db.close();
            resolve();
          };
          tx.onabort = () => {
            db.close();
            resolve();
          };
        } catch {
          try {
            db.close();
          } catch {
            // ignore
          }
          resolve();
        }
      });
    });
  idbWriteQueues.set(key, next);
}

export async function readIndexedDbDraftMap<T>(
  key: string
): Promise<Record<string, StoredDraftRecord<T>>> {
  if (!key || typeof window === 'undefined' || typeof window.indexedDB === 'undefined') {
    return {};
  }
  const pending = idbWriteQueues.get(key);
  if (pending) {
    await pending.catch(() => {});
  }
  const db = await openDraftsDb();
  if (!db) return {};
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(LOCAL_DRAFT_IDB_STORE, 'readonly');
      const store = tx.objectStore(LOCAL_DRAFT_IDB_STORE);
      const req = store.get(key);
      req.onsuccess = () => {
        const res = req.result as
          | { key: string; entries?: Record<string, StoredDraftRecord<T>> }
          | undefined;
        db.close();
        resolve(normalizeDraftMap<T>(res?.entries));
      };
      req.onerror = () => {
        db.close();
        resolve({});
      };
    } catch {
      try {
        db.close();
      } catch {
        // ignore
      }
      resolve({});
    }
  });
}

function normalizeDraftMap<T>(raw: unknown): Record<string, StoredDraftRecord<T>> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const result: Record<string, StoredDraftRecord<T>> = {};
  for (const [id, entry] of Object.entries(raw as Record<string, unknown>)) {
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
}

/**
 * Merges two StoredDraftRecord maps (e.g. localStorage + IndexedDB), keeping
 * the record with the newer `updatedAt` timestamp per key.
 */
export function mergeStoredDraftMaps<T>(
  primary: Record<string, StoredDraftRecord<T>>,
  secondary: Record<string, StoredDraftRecord<T>>
): Record<string, StoredDraftRecord<T>> {
  const merged: Record<string, StoredDraftRecord<T>> = { ...primary };
  for (const [id, rec] of Object.entries(secondary)) {
    const existing = merged[id];
    if (!existing || rec.updatedAt > existing.updatedAt) {
      merged[id] = rec;
    }
  }
  return merged;
}

/**
 * Builds a deterministic local draft key for pending unsaved edits containing:
 * entry kind, user/owner id, year/class/section/subject/exam, and optional date or sheet id.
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
    return normalizeDraftMap<T>(JSON.parse(raw));
  } catch {
    return {};
  }
}

function writeRawMap<T>(
  key: string,
  map: Record<string, StoredDraftRecord<T>>,
  storage: Storage | null
): void {
  if (!key) return;
  if (storage) {
    try {
      const keys = Object.keys(map);
      if (keys.length === 0) {
        storage.removeItem(key);
      } else {
        storage.setItem(key, JSON.stringify(map));
      }
    } catch {
      // Ignore quota/serialization errors; IndexedDB remains active primary
    }
  }
  enqueueIdbSync(key, map);
}

export function writeLocalDraftEntry<T>(
  key: string,
  entryId: string | number,
  value: T,
  storage: Storage | null = getDefaultStorage(),
  now: number = Date.now()
): void {
  if (!key) return;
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
  if (!key) return;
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
  if (!key || entryIds.length === 0) return;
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
  if (!key) return false;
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
  if (!key) return;
  if (storage) {
    try {
      storage.removeItem(key);
    } catch {
      // ignore
    }
  }
  enqueueIdbSync(key, {});
}

export function countLocalDraftEntries(
  key: string,
  storage: Storage | null = getDefaultStorage()
): number {
  return Object.keys(readLocalDraftMap(key, storage)).length;
}

/**
 * Rehydrates a scope's draft from both IndexedDB and localStorage fallback,
 * preferring whichever entry has the newest `updatedAt` timestamp and syncing
 * back to localStorage if IndexedDB recovered additional/newer records.
 */
export async function rehydrateLocalDraftMapFromIndexedDB<T>(
  key: string,
  storage: Storage | null = getDefaultStorage()
): Promise<Record<string, StoredDraftRecord<T>>> {
  if (!key) return {};
  const lsMap = readLocalDraftMap<T>(key, storage);
  const idbMap = await readIndexedDbDraftMap<T>(key);
  const merged = mergeStoredDraftMaps(lsMap, idbMap);
  const idbHasDiff =
    Object.keys(merged).length !== Object.keys(lsMap).length ||
    Object.entries(merged).some(([k, v]) => !lsMap[k] || lsMap[k].updatedAt < v.updatedAt);
  if (idbHasDiff && storage) {
    try {
      if (Object.keys(merged).length > 0) {
        storage.setItem(key, JSON.stringify(merged));
      }
    } catch {
      // Ignore quota errors
    }
  }
  return merged;
}

/**
 * Flushes an entire dirty map synchronously into localStorage fallback and
 * asynchronously into IndexedDB (used on visibilitychange / pagehide).
 */
export function flushLocalDraftSnapshot<T>(
  key: string,
  entries: Record<string, T>,
  storage: Storage | null = getDefaultStorage(),
  now: number = Date.now()
): void {
  if (!key) return;
  const ids = Object.keys(entries);
  if (ids.length === 0) return;
  const map: Record<string, StoredDraftRecord<T>> = {};
  for (const id of ids) {
    map[id] = { value: entries[id], updatedAt: now };
  }
  writeRawMap(key, map, storage);
}

/**
 * Formats an accurate Arabic banner title describing the count of pending unsaved edits.
 */
export function formatPendingEditsBannerText(count: number): string {
  const safe = Math.max(0, Math.floor(count));
  if (safe === 0) return '';
  if (safe === 1) return 'لديك تعديل واحد غير محفوظ';
  if (safe === 2) return 'لديك تعديلان غير محفوظان';
  if (safe >= 3 && safe <= 10) return `لديك ${safe} تعديلات غير محفوظة`;
  return `لديك ${safe} تعديلاً غير محفوظ`;
}

export type PendingDraftDomain = 'grades' | 'attendance' | 'daily_eval' | 'exemptions' | 'qualification';

/**
 * Returns clear, button-free guidance copy instructing the teacher or manager
 * how to persist or publish pending local edits.
 */
export function resolvePendingDraftGuidance(params: {
  domain?: PendingDraftDomain;
  canPublish?: boolean;
  restoredFromStorage?: boolean;
}): string {
  const domain = params.domain ?? 'grades';
  const canPublish = params.canPublish ?? true;
  const restoredPrefix = params.restoredFromStorage
    ? 'تمت استعادة تعديلاتك المحلية بأمان — '
    : '';

  if (domain === 'attendance') {
    return canPublish
      ? `${restoredPrefix}توجد تعديلات محلية غير محفوظة — اضغط على «حفظ الغيابات» لحفظها، أو «نشر للطلبة» لحفظها ونشرها للطلبة.`
      : `${restoredPrefix}توجد تعديلات محلية غير محفوظة — اضغط على «حفظ الغيابات» لحفظها في قاعدة البيانات.`;
  }

  if (domain === 'daily_eval') {
    return canPublish
      ? `${restoredPrefix}توجد تعديلات محلية غير محفوظة — اضغط على «حفظ» لحفظها، أو «نشر» لحفظها ونشرها للطلبة.`
      : `${restoredPrefix}توجد تعديلات محلية غير محفوظة — اضغط على «حفظ» لحفظها في قاعدة البيانات.`;
  }

  if (domain === 'exemptions') {
    return canPublish
      ? `${restoredPrefix}توجد تعديلات إعفاءات محلية غير محفوظة — اضغط على «حفظ» لحفظها، أو «نشر» لحفظها ونشرها.`
      : `${restoredPrefix}توجد تعديلات إعفاءات محلية غير محفوظة — اضغط على «حفظ» لحفظها في قاعدة البيانات.`;
  }

  if (domain === 'qualification') {
    return canPublish
      ? `${restoredPrefix}توجد تعديلات تأهيل وزاري محلية غير محفوظة — اضغط على «حفظ» لحفظها، أو «نشر» لحفظها ونشرها.`
      : `${restoredPrefix}توجد تعديلات تأهيل وزاري محلية غير محفوظة — اضغط على «حفظ» لحفظها في قاعدة البيانات.`;
  }

  return canPublish
    ? `${restoredPrefix}توجد تعديلات محلية غير محفوظة — اضغط على «حفظ الدرجات» لحفظها، أو «نشر للطلبة» لحفظها ونشرها للطلبة.`
    : `${restoredPrefix}توجد تعديلات محلية غير محفوظة — اضغط على «حفظ الدرجات» لحفظها في قاعدة البيانات.`;
}

/**
 * Computes accurate statistics strictly from server-committed grade snapshots:
 * - Unsaved local edits and offline-queued drafts MUST NOT be passed in here.
 * - Saved ONLY → counted in `saved` only.
 * - Published → counted in BOTH `saved` AND `published`.
 * - Withdrawn → excluded from both `saved` and `published`.
 */
export function computeCommittedGradeCounts(
  committedRecords: Iterable<{
    score: string | number | null | undefined;
    status: string | null | undefined;
  }>
): { saved: number; published: number } {
  let saved = 0;
  let published = 0;
  for (const r of committedRecords) {
    const raw = r.score;
    const hasScore =
      raw !== null &&
      raw !== undefined &&
      String(raw).trim() !== '' &&
      Number.isFinite(Number(raw));
    if (!hasScore) continue;
    if (r.status === 'withdrawn') continue;
    saved += 1;
    if (r.status === 'published') {
      published += 1;
    }
  }
  return { saved, published };
}

export interface DirtyBatchFlushCandidate {
  studentId: number;
  inquiryCode: string;
  fullName: string;
  score: string;
  notes: string;
  status: string;
  validScore: number | null;
  isScoreValid: boolean;
}

/**
 * Filters a grade sheet strictly down to genuinely entered/modified dirty rows
 * with valid scores, ready for a single atomic Firestore `writeBatch` commit.
 * Never auto-publishes on background/leave flush (`status` forced to `'draft'`).
 */
export function buildDirtyGradeBatchPayload(
  rows: DirtyBatchFlushCandidate[],
  savedSnapshot: Record<number, { score: string; status: string; notes: string }>
): Array<{
  studentId: number;
  inquiryCode: string;
  fullName: string;
  score: number | null;
  scoreStr: string;
  status: 'draft';
  notes: string;
}> {
  const modified = diffModifiedAdminGradeRows(rows, savedSnapshot);
  const result: Array<{
    studentId: number;
    inquiryCode: string;
    fullName: string;
    score: number | null;
    scoreStr: string;
    status: 'draft';
    notes: string;
  }> = [];

  for (const row of modified) {
    if (!row.isScoreValid) continue;
    const code = String(row.inquiryCode ?? '').trim();
    if (!code) continue;
    result.push({
      studentId: row.studentId,
      inquiryCode: code,
      fullName: row.fullName,
      score: row.validScore,
      scoreStr: String(row.score ?? ''),
      status: 'draft',
      notes: String(row.notes ?? ''),
    });
  }
  return result;
}

// ============================================================================
// Pure Dirty-Only Diff Helpers (Send ONLY changed records in Batch Save)
// ============================================================================

export interface AdminGradeComparableRow {
  studentId: number;
  score: string;
  status: string;
  notes: string;
}

export function diffModifiedAdminGradeRows<T extends AdminGradeComparableRow>(
  rows: T[],
  savedSnapshot: Record<number, { score: string; status: string; notes: string }>
): T[] {
  return rows.filter((row) => {
    const snap = savedSnapshot[row.studentId];
    if (!snap) {
      return (
        String(row.score ?? '').trim() !== '' ||
        String(row.notes ?? '').trim() !== '' ||
        row.status !== 'draft'
      );
    }
    return (
      String(row.score ?? '').trim() !== String(snap.score ?? '').trim() ||
      row.status !== snap.status ||
      String(row.notes ?? '').trim() !== String(snap.notes ?? '').trim()
    );
  });
}

export interface DailyAttendanceComparableRow {
  studentId: number;
  notes: string;
  lessons: Array<{ lessonNumber: number; status: string; reason: string }>;
}

export function diffModifiedDailyAttendanceRows<T extends DailyAttendanceComparableRow>(
  rows: T[],
  savedSnapshot: Record<
    number,
    { notes: string; lessons: Array<{ lessonNumber: number; status: string; reason: string }> }
  >
): T[] {
  return rows.filter((row) => {
    const snap = savedSnapshot[row.studentId];
    if (!snap) return true;
    if (String(row.notes ?? '').trim() !== String(snap.notes ?? '').trim()) {
      return true;
    }
    if (row.lessons.length !== snap.lessons.length) return true;
    for (let i = 0; i < row.lessons.length; i++) {
      const cur = row.lessons[i];
      const prev = snap.lessons.find((l) => l.lessonNumber === cur.lessonNumber) ?? snap.lessons[i];
      if (!prev) return true;
      if (
        cur.status !== prev.status ||
        String(cur.reason ?? '').trim() !== String(prev.reason ?? '').trim()
      ) {
        return true;
      }
    }
    return false;
  });
}

export interface DirectAttendanceComparableRow {
  studentId: number;
  fullAbsentDays: number;
  absentLessons: number;
  leaveDays: number;
  notes: string;
}

export function diffModifiedDirectAttendanceRows<T extends DirectAttendanceComparableRow>(
  rows: T[],
  savedSnapshot: Record<number, DirectAttendanceComparableRow>
): T[] {
  return rows.filter((row) => {
    const snap = savedSnapshot[row.studentId];
    if (!snap) {
      return (
        row.fullAbsentDays !== 0 ||
        row.absentLessons !== 0 ||
        row.leaveDays !== 0 ||
        String(row.notes ?? '').trim() !== ''
      );
    }
    return (
      Number(row.fullAbsentDays || 0) !== Number(snap.fullAbsentDays || 0) ||
      Number(row.absentLessons || 0) !== Number(snap.absentLessons || 0) ||
      Number(row.leaveDays || 0) !== Number(snap.leaveDays || 0) ||
      String(row.notes ?? '').trim() !== String(snap.notes ?? '').trim()
    );
  });
}

export interface DailyEvalComparableEntry {
  studentNationalId: string;
  prepRatings?: Record<string, string | null>;
  generalRatings?: Record<string, string | null>;
  directGeneralScore?: number | null;
  directGeneralLevelId?: string | null;
  manualOverallScore?: number | null;
  manualOverallLevelId?: string | null;
  teacherNote?: string;
  noteVisibleToStudent?: boolean;
}

function shallowRecordDiffers(
  a: Record<string, string | null> | undefined,
  b: Record<string, string | null> | undefined
): boolean {
  const keys = new Set([...Object.keys(a ?? {}), ...Object.keys(b ?? {})]);
  for (const k of keys) {
    if ((a?.[k] ?? null) !== (b?.[k] ?? null)) return true;
  }
  return false;
}

export function diffModifiedDailyEvalEntries<T extends DailyEvalComparableEntry>(
  entries: T[],
  savedSnapshot: Record<string, DailyEvalComparableEntry>
): T[] {
  return entries.filter((entry) => {
    const snap = savedSnapshot[entry.studentNationalId];
    if (!snap) return true;
    if (shallowRecordDiffers(entry.prepRatings, snap.prepRatings)) return true;
    if (shallowRecordDiffers(entry.generalRatings, snap.generalRatings)) return true;
    if ((entry.directGeneralScore ?? null) !== (snap.directGeneralScore ?? null)) return true;
    if ((entry.directGeneralLevelId ?? null) !== (snap.directGeneralLevelId ?? null)) return true;
    if ((entry.manualOverallScore ?? null) !== (snap.manualOverallScore ?? null)) return true;
    if ((entry.manualOverallLevelId ?? null) !== (snap.manualOverallLevelId ?? null)) return true;
    if (String(entry.teacherNote ?? '') !== String(snap.teacherNote ?? '')) return true;
    if ((entry.noteVisibleToStudent !== false) !== (snap.noteVisibleToStudent !== false)) {
      return true;
    }
    return false;
  });
}

export interface QualComparableRow {
  studentId: number;
  overallDecision: string | null;
  overallNotes: string;
  subjectDecisions: Record<number, string | null>;
}

export function diffModifiedQualRows<T extends QualComparableRow>(
  rows: T[],
  savedSnapshot: Record<number, QualComparableRow>
): T[] {
  return rows.filter((row) => {
    const snap = savedSnapshot[row.studentId];
    if (!snap) return true;
    if ((row.overallDecision ?? null) !== (snap.overallDecision ?? null)) return true;
    if (String(row.overallNotes ?? '').trim() !== String(snap.overallNotes ?? '').trim()) {
      return true;
    }
    const subKeys = new Set([
      ...Object.keys(row.subjectDecisions ?? {}),
      ...Object.keys(snap.subjectDecisions ?? {}),
    ]);
    for (const k of subKeys) {
      if ((row.subjectDecisions?.[Number(k)] ?? null) !== (snap.subjectDecisions?.[Number(k)] ?? null)) {
        return true;
      }
    }
    return false;
  });
}

export interface ExemptComparableRow {
  studentId: number;
  overallDecision: string | null;
  subjectDecisions: Record<number, string | null>;
  subjectTypes: Record<number, string | null>;
}

export function diffModifiedExemptRows<T extends ExemptComparableRow>(
  rows: T[],
  savedSnapshot: Record<number, ExemptComparableRow>
): T[] {
  return rows.filter((row) => {
    const snap = savedSnapshot[row.studentId];
    if (!snap) return true;
    if ((row.overallDecision ?? null) !== (snap.overallDecision ?? null)) return true;
    const subKeys = new Set([
      ...Object.keys(row.subjectDecisions ?? {}),
      ...Object.keys(snap.subjectDecisions ?? {}),
    ]);
    for (const k of subKeys) {
      const id = Number(k);
      if ((row.subjectDecisions?.[id] ?? null) !== (snap.subjectDecisions?.[id] ?? null)) {
        return true;
      }
      if ((row.subjectTypes?.[id] ?? null) !== (snap.subjectTypes?.[id] ?? null)) {
        return true;
      }
    }
    return false;
  });
}
