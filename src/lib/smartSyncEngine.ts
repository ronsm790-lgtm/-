import type { Announcement, StudentPersistentSession } from '../types/school.ts';

export type SyncSectionKey =
  | 'settings'
  | 'structure'
  | 'students'
  | 'grades'
  | 'attendance'
  | 'announcements'
  | 'schedules'
  | 'inquiries'
  | 'notifications'
  | 'admins'
  | 'daily_evaluations'
  | 'exam_seating';

export const ALL_SYNC_SECTIONS: SyncSectionKey[] = [
  'settings',
  'structure',
  'students',
  'grades',
  'attendance',
  'announcements',
  'schedules',
  'inquiries',
  'notifications',
  'admins',
  'daily_evaluations',
  'exam_seating',
];

export interface DeletionTombstone {
  id: string;
  deletedAt: string;
}

export interface SyncMetaState {
  revision: number;
  sections: Record<SyncSectionKey, string>;
  tombstones: Partial<Record<SyncSectionKey, DeletionTombstone[]>>;
  updatedAt: string;
}

export type LocalRoleScopeKind = 'guest' | 'parent' | 'student' | 'teacher' | 'admin';

export interface LocalRoleScope {
  role: LocalRoleScopeKind;
  actorKey: string;
  studentNationalId?: string | null;
  classId?: number | null;
  sectionId?: number | null;
}

export function createEmptySyncMeta(): SyncMetaState {
  return {
    revision: 0,
    sections: {
      settings: '',
      structure: '',
      students: '',
      grades: '',
      attendance: '',
      announcements: '',
      schedules: '',
      inquiries: '',
      notifications: '',
      admins: '',
      daily_evaluations: '',
      exam_seating: '',
    },
    tombstones: {},
    updatedAt: '',
  };
}

/**
 * Produces a strictly increasing ISO timestamp cursor even if two mutations happen
 * within the same millisecond or slight client clock skew exists.
 */
export function advanceSyncCursor(currentIso?: string | null, candidateIso?: string): string {
  const candidateMs = candidateIso ? Date.parse(candidateIso) : Date.now();
  const safeCandidateMs = Number.isFinite(candidateMs) ? candidateMs : Date.now();
  const currentMs = currentIso ? Date.parse(currentIso) : 0;
  const safeCurrentMs = Number.isFinite(currentMs) ? currentMs : 0;
  const nextMs = Math.max(safeCandidateMs, safeCurrentMs + 1);
  return new Date(nextMs).toISOString();
}

/**
 * Rewinds the local cursor by a small overlap window (default 10s) when querying
 * Firestore deltas so writes happening in the same millisecond or under slight
 * client clock skew are never skipped. Deduplication is handled by mergeDeltaRecords.
 */
export function computeSafeDeltaQueryCursor(
  localCursor: string | null | undefined,
  overlapMs = 10_000
): string {
  const raw = String(localCursor || '').trim();
  if (!raw) return '';
  const parsedMs = Date.parse(raw);
  if (!Number.isFinite(parsedMs)) return '';
  const safeOverlap = Math.max(0, Number.isFinite(overlapMs) ? overlapMs : 10_000);
  const adjustedMs = Math.max(0, parsedMs - safeOverlap);
  return new Date(adjustedMs).toISOString();
}

/**
 * Chooses the next local sync cursor using the newest timestamp seen across the
 * fetched snapshot and the remote sync_meta section timestamp.
 */
export function resolveNextSyncCursor(
  docsUpdatedAts: Array<string | null | undefined>,
  remoteUpdatedAt?: string | null
): string {
  let maxMs = 0;
  let maxIso = '';
  const candidates = [...docsUpdatedAts, remoteUpdatedAt];
  for (const val of candidates) {
    const clean = String(val || '').trim();
    if (!clean) continue;
    const ms = Date.parse(clean);
    if (Number.isFinite(ms) && ms > maxMs) {
      maxMs = ms;
      maxIso = clean;
    }
  }
  return maxIso || new Date().toISOString();
}

/**
 * Determines whether a Firestore delta pull is needed for a given section.
 * Returns `false` (serve 100% from IndexedDB with zero Firestore reads) when
 * local data is already cached and remote `lastUpdated <= localCursor`.
 */
export function shouldSyncSection(params: {
  remoteUpdatedAt: string | null | undefined;
  localCursor: string | null | undefined;
  hasLocalData: boolean;
}): boolean {
  const remote = String(params.remoteUpdatedAt || '').trim();
  const local = String(params.localCursor || '').trim();
  if (!params.hasLocalData) return true;
  if (!local) return true;
  if (!remote) return false;
  return remote > local;
}

export function collectDeletedIdsSince(
  tombstones: DeletionTombstone[] | undefined,
  localCursor: string | null | undefined
): Set<string> {
  const out = new Set<string>();
  if (!Array.isArray(tombstones) || tombstones.length === 0) return out;
  const cursor = String(localCursor || '').trim();
  for (const t of tombstones) {
    if (!t || !t.id) continue;
    if (!cursor || String(t.deletedAt || '') > cursor) {
      out.add(String(t.id));
    }
  }
  return out;
}

export function pruneOldTombstones(
  tombstones: DeletionTombstone[],
  nowIso = new Date().toISOString(),
  retentionDays = 90
): DeletionTombstone[] {
  const nowMs = Date.parse(nowIso);
  if (!Number.isFinite(nowMs)) return tombstones;
  const cutoffMs = nowMs - retentionDays * 24 * 60 * 60 * 1000;
  const byId = new Map<string, DeletionTombstone>();
  for (const t of tombstones) {
    if (!t || !t.id) continue;
    const tMs = Date.parse(t.deletedAt || '');
    if (Number.isFinite(tMs) && tMs < cutoffMs) continue;
    const prev = byId.get(t.id);
    if (!prev || String(t.deletedAt) >= String(prev.deletedAt)) {
      byId.set(t.id, t);
    }
  }
  return Array.from(byId.values());
}

/**
 * Merges delta records (additions + updates) and deletion tombstones into the full
 * locally-cached list without imposing any artificial row limit.
 */
export function mergeDeltaRecords<T>(params: {
  localItems: T[];
  deltaItems: T[];
  deletedIds?: Set<string> | string[];
  getId: (item: T) => string | number;
  sortFn?: (a: T, b: T) => number;
}): T[] {
  const deletedSet =
    params.deletedIds instanceof Set
      ? params.deletedIds
      : new Set((params.deletedIds || []).map(String));

  const map = new Map<string, T>();
  for (const item of params.localItems) {
    if (!item) continue;
    const id = String(params.getId(item));
    if (!id || deletedSet.has(id)) continue;
    map.set(id, item);
  }
  for (const item of params.deltaItems) {
    if (!item) continue;
    const id = String(params.getId(item));
    if (!id || deletedSet.has(id)) continue;
    map.set(id, item);
  }

  const merged = Array.from(map.values());
  if (params.sortFn) {
    merged.sort(params.sortFn);
  }
  return merged;
}

export function buildAnnouncementScopeTargetKeys(params: {
  studentNationalId?: string | null;
  classId?: number | null;
  sectionId?: number | null;
}): string[] {
  const keys = ['all'];
  if (params.classId) {
    keys.push(`class:${params.classId}`);
    if (params.sectionId) {
      keys.push(`section:${params.classId}:${params.sectionId}`);
    }
  }
  if (params.studentNationalId) {
    keys.push(`student:${String(params.studentNationalId).trim()}`);
  }
  return keys;
}

/**
 * Strict role-based privacy scoping for announcements & posts:
 * - Student/Parent ONLY caches published posts targeted to 'all', their class, their section, or their personal nationalId.
 * - Guest ONLY caches published public ('all') posts.
 * - Staff (teacher/admin) sees all announcements without caps.
 */
export function filterAnnouncementsForRoleScope(
  items: Announcement[],
  scope: {
    role: LocalRoleScopeKind;
    student?: {
      inquiryCode?: string | null;
      classId?: number | null;
      sectionId?: number | null;
    } | null;
  }
): Announcement[] {
  if (scope.role === 'admin' || scope.role === 'teacher') {
    return [...items];
  }

  if (scope.role === 'guest') {
    return items.filter((a) => {
      if ((a.status || 'published') !== 'published') return false;
      const keys = Array.isArray(a.audienceTargetKeys) && a.audienceTargetKeys.length > 0
        ? a.audienceTargetKeys
        : ['all'];
      return !a.audienceMode || a.audienceMode === 'all' || keys.includes('all');
    });
  }

  // Student or Parent scoped to single student
  const studentClassId =
    scope.student?.classId !== null && scope.student?.classId !== undefined
      ? Number(scope.student.classId)
      : null;
  const studentSectionId =
    scope.student?.sectionId !== null && scope.student?.sectionId !== undefined
      ? Number(scope.student.sectionId)
      : null;
  const allowedKeys = new Set(
    buildAnnouncementScopeTargetKeys({
      studentNationalId: scope.student?.inquiryCode,
      classId: studentClassId,
      sectionId: studentSectionId,
    })
  );

  return items.filter((a) => {
    if ((a.status || 'published') !== 'published') return false;
    if (!a.audienceMode || a.audienceMode === 'all') return true;
    const keys = Array.isArray(a.audienceTargetKeys) ? a.audienceTargetKeys : [];
    const targets = Array.isArray(a.audienceTargets) ? a.audienceTargets : [];
    if (targets.length === 0 && keys.length === 0) return true;
    if (keys.some((k) => allowedKeys.has(k))) return true;
    if (studentClassId !== null && Number.isFinite(studentClassId)) {
      return targets.some((t) => {
        if (Number(t.classId) !== studentClassId) return false;
        if (t.sectionId === null || t.sectionId === undefined) return true;
        return studentSectionId !== null && Number(t.sectionId) === studentSectionId;
      });
    }
    return false;
  });
}

export function isStudentRecordInScope(
  recordCodeOrId: string | number | null | undefined,
  targetCodeOrId: string | number | null | undefined
): boolean {
  const a = String(recordCodeOrId ?? '').trim();
  const b = String(targetCodeOrId ?? '').trim();
  if (!a || !b) return false;
  return a === b;
}

/**
 * Login sessions across all roles (admin, supervisor, teacher, student, parent)
 * remain permanently active until explicit manual logout.
 */
export function isPersistentSessionValid(
  session:
    | {
        loggedOut?: boolean;
        isActive?: boolean;
        username?: string | null;
        nationalId?: string | null;
        inquiryCode?: string | null;
      }
    | null
    | undefined
): boolean {
  if (!session) return false;
  if (session.loggedOut === true) return false;
  if (session.isActive === false) return false;
  const hasIdentity = Boolean(
    (session.username && String(session.username).trim()) ||
      (session.nationalId && String(session.nationalId).trim()) ||
      (session.inquiryCode && String(session.inquiryCode).trim())
  );
  return hasIdentity;
}

export function normalizePersistentStudentSession(
  raw: Partial<StudentPersistentSession> | null | undefined
): StudentPersistentSession | null {
  if (!raw || !raw.nationalId || !raw.fullName) return null;
  const cleanName = String(raw.fullName || '').trim();
  if (!cleanName || cleanName === 'طالب' || cleanName === 'طالب جديد') return null;
  if (!Number.isFinite(Number(raw.classId)) || Number(raw.classId) < 1) return null;
  if (!Number.isFinite(Number(raw.sectionId)) || Number(raw.sectionId) < 1) return null;
  if (!isPersistentSessionValid(raw)) return null;
  return raw as StudentPersistentSession;
}
