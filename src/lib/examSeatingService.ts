import { onAuthStateChanged } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  query,
  setDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import type {
  AdminUser,
  ExamHallTemplate,
  ExamSeatAssignment,
  ExamSeatingExamKind,
  ExamSeatingPlan,
  ExamSeatingPlanStatus,
  PortalEntryRole,
  SchoolClass,
} from '../types/school.ts';
import {
  buildOccupiedSlotKeysByHall,
  canViewerAccessExamSeatingInquiry,
  cloneHallTemplate,
  DEFAULT_SEAT_NUMBER_CONFIG,
  filterEligibleClassesForExamSeating,
  filterHallsForDesignerExam,
  prepareExamHallTemplateForFirestore,
  prepareExamSeatAssignmentForFirestore,
  prepareExamSeatingPlanForFirestore,
  resolveStudentPublishedSeating,
} from './examSeatingRules.ts';
import {
  auth,
  db,
  firestoreCommitOfflineSafe,
  handleFirestoreError,
  isClientOffline,
  isFirestoreOfflineError,
  OperationType,
  sanitizeForFirestore,
  waitForFirebaseAuthUser,
  resilientGetDocs,
} from './firebase.ts';
import {
  getLocalCacheEpoch,
  getLocalKvSync,
  hasAnyStoredRoleSession,
  setLocalKv,
} from './localDbCache.ts';
import {
  loadOfflineExamHallTemplates,
  loadOfflineExamSeatAssignments,
  loadOfflineExamSeatingPlans,
  loadOfflineStudentExamSeatAssignments,
  loadOfflineStudentHallExamSeatAssignments,
  saveOfflineExamHallTemplates,
  saveOfflineExamSeatAssignments,
  saveOfflineExamSeatingPlans,
  saveOfflineStudentExamSeatAssignments,
  saveOfflineStudentHallExamSeatAssignments,
} from './offlineCache.ts';
import { mergeDeltaRecords } from './smartSyncEngine.ts';
import {
  bumpSyncMetaSection,
  subscribeToSyncMeta,
  syncCollectionWithDelta,
} from './syncMetaService.ts';

const SEATING_HALLS_EVENT = 'almuntadhar_exam_seating_halls_changed';
const SEATING_PLANS_EVENT = 'almuntadhar_exam_seating_plans_changed';
const SEATING_ASSIGNMENTS_EVENT = 'almuntadhar_exam_seating_assignments_changed';

const DELETED_HALLS_KEY = 'almuntadhar_deleted_seating_hall_ids_v1';
const DELETED_PLANS_KEY = 'almuntadhar_deleted_seating_plan_ids_v1';
const DELETED_ASSIGNMENTS_KEY = 'almuntadhar_deleted_seating_assignment_ids_v1';

function readDeletedIds(key: string): Set<string> {
  if (typeof window === 'undefined') return new Set();
  const fromKv = getLocalKvSync<string[]>(key);
  if (Array.isArray(fromKv)) return new Set(fromKv.map(String));
  return new Set();
}

function addDeletedIds(key: string, ids: string[]): void {
  if (typeof window === 'undefined' || ids.length === 0) return;
  const set = readDeletedIds(key);
  for (const id of ids) set.add(String(id));
  setLocalKv(key, Array.from(set));
}

function removeDeletedId(key: string, id: string): void {
  if (typeof window === 'undefined') return;
  const set = readDeletedIds(key);
  if (set.delete(String(id))) {
    setLocalKv(key, Array.from(set));
  }
}

function dispatchSeatingEvent(name: string): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(name));
  }
}

async function requireOnlineFirebaseAuthOrThrow(actionLabel: string): Promise<boolean> {
  if (isClientOffline()) return false;
  const user = await waitForFirebaseAuthUser(1800);
  if (!user) {
    throw new Error(
      `تعذر ${actionLabel} في Cloud Firestore: جلسة حساب Google غير نشطة حالياً. يرجى تسجيل الدخول بحساب Google المصرّح به وإعادة المحاولة.`
    );
  }
  return true;
}

// ============================================================================
// SUBSCRIPTIONS (ADMIN & STUDENT ISOLATED)
// ============================================================================

export function subscribeToExamHallTemplates(
  onData: (halls: ExamHallTemplate[]) => void
): Unsubscribe {
  let disposed = false;
  const emitLocal = () => {
    const deleted = readDeletedIds(DELETED_HALLS_KEY);
    const list = (loadOfflineExamHallTemplates() ?? [])
      .filter((h) => !deleted.has(h.id))
      .sort((a, b) => a.name.localeCompare(b.name, 'ar'));
    onData(list);
  };

  emitLocal();
  const onLocal = () => emitLocal();
  if (typeof window !== 'undefined') {
    window.addEventListener(SEATING_HALLS_EVENT, onLocal);
  }

  let syncing = false;
  const runSync = async () => {
    if (disposed || syncing || isClientOffline()) return;
    const user = await waitForFirebaseAuthUser(2000);
    if (disposed || !user) return;
    const epoch = getLocalCacheEpoch();
    syncing = true;
    try {
      const list = await syncCollectionWithDelta<ExamHallTemplate>({
        section: 'exam_seating',
        bucketKey: 'exam_hall_templates',
        collectionName: 'exam_hall_templates',
        scopeSuffix: 'exam_hall_templates',
        getId: (docId, data) => String(data.id || docId),
        itemId: (it) => it.id,
        normalize: (_docId, data) => data as unknown as ExamHallTemplate,
        sortFn: (a, b) => a.name.localeCompare(b.name, 'ar'),
      });
      if (!disposed && epoch === getLocalCacheEpoch() && hasAnyStoredRoleSession()) {
        const deleted = readDeletedIds(DELETED_HALLS_KEY);
        const filtered = list.filter((h) => !deleted.has(h.id));
        saveOfflineExamHallTemplates(filtered);
        onData(filtered);
      }
    } catch {
      // Keep local IndexedDB cache
    } finally {
      syncing = false;
    }
  };

  void runSync();
  const unsubAuth = onAuthStateChanged(auth, (u) => {
    if (u && !disposed) void runSync();
  });
  const unsubMeta = subscribeToSyncMeta(() => {
    void runSync();
  });

  return () => {
    disposed = true;
    if (typeof window !== 'undefined') {
      window.removeEventListener(SEATING_HALLS_EVENT, onLocal);
    }
    unsubAuth();
    unsubMeta();
  };
}

export function subscribeToExamSeatingPlans(
  onData: (plans: ExamSeatingPlan[]) => void,
  options?: { publishedOnly?: boolean }
): Unsubscribe {
  let disposed = false;
  const publishedOnly = Boolean(options?.publishedOnly);

  const emitLocal = () => {
    const deleted = readDeletedIds(DELETED_PLANS_KEY);
    const list = (loadOfflineExamSeatingPlans() ?? [])
      .filter((p) => !deleted.has(p.id) && (!publishedOnly || p.status === 'published'))
      .sort((a, b) => (b.updatedAt || b.createdAt).localeCompare(a.updatedAt || a.createdAt));
    onData(list);
  };

  emitLocal();
  const onLocal = () => emitLocal();
  if (typeof window !== 'undefined') {
    window.addEventListener(SEATING_PLANS_EVENT, onLocal);
  }

  let syncing = false;
  const runSync = async () => {
    if (disposed || syncing || isClientOffline()) return;
    const user = await waitForFirebaseAuthUser(2000);
    if (disposed || !user) return;
    const epoch = getLocalCacheEpoch();
    syncing = true;
    try {
      const list = await syncCollectionWithDelta<ExamSeatingPlan>({
        section: 'exam_seating',
        bucketKey: publishedOnly ? 'exam_seating_plans_pub' : 'exam_seating_plans',
        collectionName: 'exam_seating_plans',
        scopeSuffix: publishedOnly ? 'exam_seating_plans_pub' : 'exam_seating_plans',
        getId: (docId, data) => String(data.id || docId),
        itemId: (it) => it.id,
        normalize: (_docId, data) => data as unknown as ExamSeatingPlan,
        buildFullQuery: publishedOnly
          ? () => query(collection(db, 'exam_seating_plans'), where('status', '==', 'published'))
          : undefined,
        buildDeltaQuery: publishedOnly
          ? (cursor) =>
              query(
                collection(db, 'exam_seating_plans'),
                where('status', '==', 'published'),
                where('updatedAt', '>', cursor)
              )
          : undefined,
        sortFn: (a, b) => (b.updatedAt || b.createdAt).localeCompare(a.updatedAt || a.createdAt),
      });
      if (!disposed && epoch === getLocalCacheEpoch() && hasAnyStoredRoleSession()) {
        const deleted = readDeletedIds(DELETED_PLANS_KEY);
        const filtered = list.filter(
          (p) => !deleted.has(p.id) && (!publishedOnly || p.status === 'published')
        );
        if (!publishedOnly) {
          saveOfflineExamSeatingPlans(filtered);
        }
        onData(filtered);
      }
    } catch {
      // Keep local cache
    } finally {
      syncing = false;
    }
  };

  void runSync();
  const unsubAuth = onAuthStateChanged(auth, (u) => {
    if (u && !disposed) void runSync();
  });
  const unsubMeta = subscribeToSyncMeta(() => {
    void runSync();
  });

  return () => {
    disposed = true;
    if (typeof window !== 'undefined') {
      window.removeEventListener(SEATING_PLANS_EVENT, onLocal);
    }
    unsubAuth();
    unsubMeta();
  };
}

export function subscribeToExamSeatAssignments(
  onData: (assignments: ExamSeatAssignment[]) => void
): Unsubscribe {
  let disposed = false;
  const emitLocal = () => {
    const deleted = readDeletedIds(DELETED_ASSIGNMENTS_KEY);
    const list = (loadOfflineExamSeatAssignments() ?? []).filter((a) => !deleted.has(a.id));
    onData(list);
  };

  emitLocal();
  const onLocal = () => emitLocal();
  if (typeof window !== 'undefined') {
    window.addEventListener(SEATING_ASSIGNMENTS_EVENT, onLocal);
  }

  let syncing = false;
  const runSync = async () => {
    if (disposed || syncing || isClientOffline()) return;
    const user = await waitForFirebaseAuthUser(2000);
    if (disposed || !user) return;
    const epoch = getLocalCacheEpoch();
    syncing = true;
    try {
      const list = await syncCollectionWithDelta<ExamSeatAssignment>({
        section: 'exam_seating',
        bucketKey: 'exam_seat_assignments',
        collectionName: 'exam_seat_assignments',
        scopeSuffix: 'exam_seat_assignments',
        getId: (docId, data) => String(data.id || docId),
        itemId: (it) => it.id,
        normalize: (_docId, data) => data as unknown as ExamSeatAssignment,
        sortFn: (a, b) => a.studentFullName.localeCompare(b.studentFullName, 'ar'),
      });
      if (!disposed && epoch === getLocalCacheEpoch() && hasAnyStoredRoleSession()) {
        const deleted = readDeletedIds(DELETED_ASSIGNMENTS_KEY);
        const filtered = list.filter((a) => !deleted.has(a.id));
        saveOfflineExamSeatAssignments(filtered);
        onData(filtered);
      }
    } catch {
      // Keep local cache
    } finally {
      syncing = false;
    }
  };

  void runSync();
  const unsubAuth = onAuthStateChanged(auth, (u) => {
    if (u && !disposed) void runSync();
  });
  const unsubMeta = subscribeToSyncMeta(() => {
    void runSync();
  });

  return () => {
    disposed = true;
    if (typeof window !== 'undefined') {
      window.removeEventListener(SEATING_ASSIGNMENTS_EVENT, onLocal);
    }
    unsubAuth();
    unsubMeta();
  };
}

/**
 * Strictly student-only inquiry subscription:
 * - Immediately emits [] and blocks any Firestore/cache access for 'parent' or 'guest'.
 * - Fetches the signed-in student's published assignments + all published seats in the same hall
 *   so the student sees the exact same hall map with peer names and their own seat highlighted.
 */
export function subscribeToStudentPublishedSeating(params: {
  viewerRole: PortalEntryRole | 'student' | 'parent' | 'guest';
  studentNationalId: string;
  onData: (
    results: Array<{
      plan: ExamSeatingPlan;
      assignment: ExamSeatAssignment;
      hall: ExamHallTemplate | null;
      occupiedSlotKeys: string[];
      hallAssignments: ExamSeatAssignment[];
    }>
  ) => void;
}): Unsubscribe {
  if (!canViewerAccessExamSeatingInquiry(params.viewerRole)) {
    params.onData([]);
    return () => {};
  }

  const cleanNationalId = String(params.studentNationalId || '').trim();
  if (!cleanNationalId) {
    params.onData([]);
    return () => {};
  }

  let disposed = false;
  let currentPlans: ExamSeatingPlan[] = [];
  let currentStudentAssignments: ExamSeatAssignment[] =
    loadOfflineStudentHallExamSeatAssignments(cleanNationalId) ??
    loadOfflineStudentExamSeatAssignments(cleanNationalId) ??
    [];

  const emitCombined = () => {
    if (disposed) return;
    const resolved = resolveStudentPublishedSeating({
      viewerRole: params.viewerRole,
      studentNationalId: cleanNationalId,
      plans: currentPlans,
      assignments: currentStudentAssignments,
    });
    params.onData(resolved);
  };

  const unsubPlans = subscribeToExamSeatingPlans(
    (plans) => {
      currentPlans = plans;
      emitCombined();
    },
    { publishedOnly: true }
  );

  const fetchStudentAndHallAssignments = async () => {
    if (disposed || isClientOffline() || !auth.currentUser) {
      // Offline / local fallback on same device: resolve from global offline store strictly for student's published halls
      const fallbackAll = loadOfflineExamSeatAssignments();
      if (Array.isArray(fallbackAll)) {
        const own = fallbackAll.filter(
          (a) =>
            String(a?.studentNationalId || '').trim() === cleanNationalId &&
            a.planStatus === 'published'
        );
        if (own.length > 0) {
          const hallPairs = new Set(own.map((a) => `${a.planId}::${a.hallId}`));
          const hallScoped = fallbackAll.filter(
            (a) => a.planStatus === 'published' && hallPairs.has(`${a.planId}::${a.hallId}`)
          );
          currentStudentAssignments = hallScoped;
          saveOfflineStudentExamSeatAssignments(cleanNationalId, own);
          saveOfflineStudentHallExamSeatAssignments(cleanNationalId, hallScoped);
        }
      }
      emitCombined();
      return;
    }

    try {
      const ownQuery = query(
        collection(db, 'exam_seat_assignments'),
        where('studentNationalId', '==', cleanNationalId),
        where('planStatus', '==', 'published')
      );
      const ownSnap = await resilientGetDocs(ownQuery);
      if (disposed || !ownSnap) return;

      const ownList: ExamSeatAssignment[] = [];
      ownSnap.forEach((d) => {
        ownList.push(d.data() as ExamSeatAssignment);
      });
      saveOfflineStudentExamSeatAssignments(cleanNationalId, ownList);

      // Fetch peer assignments in each hall where this student is seated
      const hallPairs = new Map<string, { planId: string; hallId: string }>();
      for (const a of ownList) {
        hallPairs.set(`${a.planId}::${a.hallId}`, { planId: a.planId, hallId: a.hallId });
      }

      const byId = new Map<string, ExamSeatAssignment>();
      for (const a of ownList) byId.set(a.id, a);

      await Promise.all(
        Array.from(hallPairs.values()).map(async ({ planId, hallId }) => {
          try {
            const hallQuery = query(
              collection(db, 'exam_seat_assignments'),
              where('planId', '==', planId),
              where('hallId', '==', hallId),
              where('planStatus', '==', 'published')
            );
            const hallSnap = await resilientGetDocs(hallQuery);
            hallSnap?.forEach((d) => {
              const row = d.data() as ExamSeatAssignment;
              byId.set(row.id, row);
            });
          } catch {
            // Fallback: query plan-level published rows if 3-clause filter isn't indexed yet
            try {
              const planQuery = query(
                collection(db, 'exam_seat_assignments'),
                where('planId', '==', planId),
                where('planStatus', '==', 'published')
              );
              const planSnap = await resilientGetDocs(planQuery);
              planSnap?.forEach((d) => {
                const row = d.data() as ExamSeatAssignment;
                if (row.hallId === hallId) {
                  byId.set(row.id, row);
                }
              });
            } catch {
              // Keep own assignment safely
            }
          }
        })
      );

      if (disposed) return;
      const merged = Array.from(byId.values());
      currentStudentAssignments = merged;
      saveOfflineStudentHallExamSeatAssignments(cleanNationalId, merged);
      emitCombined();
    } catch {
      emitCombined();
    }
  };

  void fetchStudentAndHallAssignments();
  const unsubMeta = subscribeToSyncMeta(() => {
    void fetchStudentAndHallAssignments();
  });

  const onLocalChanged = () => {
    void fetchStudentAndHallAssignments();
  };
  if (typeof window !== 'undefined') {
    window.addEventListener(SEATING_ASSIGNMENTS_EVENT, onLocalChanged);
    window.addEventListener(SEATING_PLANS_EVENT, onLocalChanged);
  }

  return () => {
    disposed = true;
    unsubPlans();
    unsubMeta();
    if (typeof window !== 'undefined') {
      window.removeEventListener(SEATING_ASSIGNMENTS_EVENT, onLocalChanged);
      window.removeEventListener(SEATING_PLANS_EVENT, onLocalChanged);
    }
  };
}

// ============================================================================
// ADMIN MUTATIONS (TEMPLATES, PLANS, ASSIGNMENTS, PUBLISHING)
// ============================================================================

export async function saveExamHallTemplate(
  hall: ExamHallTemplate,
  actor: Pick<AdminUser, 'username'>
): Promise<ExamHallTemplate> {
  const nowIso = new Date().toISOString();
  const normalized: ExamHallTemplate = {
    ...cloneHallTemplate(hall),
    code: String(hall.code || '').trim() || '1',
    createdBy: hall.createdBy || actor.username,
    createdAt: hall.createdAt || nowIso,
    updatedAt: nowIso,
  };
  if (!normalized.examKind) {
    delete normalized.examKind;
  }

  const onlineAuthenticated = await requireOnlineFirebaseAuthOrThrow('حفظ تصميم القاعة');
  if (onlineAuthenticated || isClientOffline()) {
    try {
      const clean = sanitizeForFirestore(prepareExamHallTemplateForFirestore(normalized));
      await firestoreCommitOfflineSafe(
        setDoc(doc(db, 'exam_hall_templates', normalized.id), clean, { merge: true })
      );
      if (onlineAuthenticated) {
        await bumpSyncMetaSection('exam_seating');
      }
    } catch (err) {
      if (!isFirestoreOfflineError(err)) {
        handleFirestoreError(err, OperationType.WRITE, `exam_hall_templates/${normalized.id}`);
      }
    }
  }

  removeDeletedId(DELETED_HALLS_KEY, normalized.id);
  const prev = loadOfflineExamHallTemplates() ?? [];
  const next = mergeDeltaRecords({
    localItems: prev,
    deltaItems: [normalized],
    getId: (h) => h.id,
    sortFn: (a, b) => a.name.localeCompare(b.name, 'ar'),
  });
  saveOfflineExamHallTemplates(next);
  dispatchSeatingEvent(SEATING_HALLS_EVENT);
  return normalized;
}

export async function deleteExamHallTemplate(hallId: string): Promise<void> {
  const onlineAuthenticated = await requireOnlineFirebaseAuthOrThrow('حذف القاعة');
  if (onlineAuthenticated || isClientOffline()) {
    try {
      await firestoreCommitOfflineSafe(deleteDoc(doc(db, 'exam_hall_templates', hallId)));
      if (onlineAuthenticated) {
        await bumpSyncMetaSection('exam_seating', [hallId]);
      }
    } catch (err) {
      if (!isFirestoreOfflineError(err)) {
        handleFirestoreError(err, OperationType.DELETE, `exam_hall_templates/${hallId}`);
      }
    }
  }

  addDeletedIds(DELETED_HALLS_KEY, [hallId]);
  const prev = loadOfflineExamHallTemplates() ?? [];
  saveOfflineExamHallTemplates(prev.filter((h) => h.id !== hallId));
  dispatchSeatingEvent(SEATING_HALLS_EVENT);
}

export function buildExamSeatingPlanId(
  academicYearId: number,
  examKind: ExamSeatingExamKind
): string {
  return `plan_y${academicYearId}_${examKind}`;
}

export function createInitialExamSeatingPlan(params: {
  academicYearId: number;
  examKind: ExamSeatingExamKind;
  examId?: number | null;
  examTitle?: string;
  classes: SchoolClass[];
  halls: ExamHallTemplate[];
  actor: Pick<AdminUser, 'username'>;
  nowIso?: string;
}): ExamSeatingPlan {
  const nowIso = params.nowIso ?? new Date().toISOString();
  const eligible = filterEligibleClassesForExamSeating(params.classes, params.examKind);
  const matchingHalls =
    params.halls.length > 0 ? params.halls : filterHallsForDesignerExam(params.halls, params.examKind);
  const hallSnapshots: Record<string, ExamHallTemplate> = {};
  const participatingHallIds: string[] = [];
  for (const h of matchingHalls) {
    participatingHallIds.push(h.id);
    hallSnapshots[h.id] = cloneHallTemplate(h);
  }
  return {
    id: buildExamSeatingPlanId(params.academicYearId, params.examKind),
    academicYearId: params.academicYearId,
    examKind: params.examKind,
    examId: params.examId ?? null,
    examTitle:
      params.examTitle ||
      (params.examKind === 'midyear' ? 'امتحان نصف السنة' : 'الامتحان النهائي'),
    eligibleClassIds: eligible.map((c) => c.id),
    participatingHallIds,
    hallSnapshots,
    occupiedSlotKeysByHall: {},
    seatNumberConfig: { ...DEFAULT_SEAT_NUMBER_CONFIG },
    status: 'draft',
    publishedAt: null,
    publishedBy: null,
    updatedBy: params.actor.username,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

export async function saveExamSeatingPlan(
  plan: ExamSeatingPlan,
  actor: Pick<AdminUser, 'username'>
): Promise<ExamSeatingPlan> {
  const nowIso = new Date().toISOString();
  const next: ExamSeatingPlan = {
    ...plan,
    updatedBy: actor.username,
    updatedAt: nowIso,
  };

  const onlineAuthenticated = await requireOnlineFirebaseAuthOrThrow('حفظ خطة الجلوس');
  if (onlineAuthenticated || isClientOffline()) {
    try {
      const clean = sanitizeForFirestore(prepareExamSeatingPlanForFirestore(next));
      await firestoreCommitOfflineSafe(
        setDoc(doc(db, 'exam_seating_plans', next.id), clean, { merge: true })
      );
      if (onlineAuthenticated) {
        await bumpSyncMetaSection('exam_seating');
      }
    } catch (err) {
      if (!isFirestoreOfflineError(err)) {
        handleFirestoreError(err, OperationType.WRITE, `exam_seating_plans/${next.id}`);
      }
    }
  }

  removeDeletedId(DELETED_PLANS_KEY, next.id);
  const prev = loadOfflineExamSeatingPlans() ?? [];
  saveOfflineExamSeatingPlans(
    mergeDeltaRecords({
      localItems: prev,
      deltaItems: [next],
      getId: (p) => p.id,
      sortFn: (a, b) => (b.updatedAt || b.createdAt).localeCompare(a.updatedAt || a.createdAt),
    })
  );
  dispatchSeatingEvent(SEATING_PLANS_EVENT);
  return next;
}

/**
 * Atomically saves the plan (including updated occupiedSlotKeysByHall) and syncs
 * all changed/removed seat assignments for this plan across IndexedDB & Firestore.
 */
export async function commitPlanAndAssignments(params: {
  plan: ExamSeatingPlan;
  nextAssignments: ExamSeatAssignment[];
  previousAssignments: ExamSeatAssignment[];
  actor: Pick<AdminUser, 'username'>;
}): Promise<{ plan: ExamSeatingPlan; assignments: ExamSeatAssignment[] }> {
  const nowIso = new Date().toISOString();
  const normalizedAssignments = params.nextAssignments.map((a) => ({
    ...a,
    planId: params.plan.id,
    planStatus: params.plan.status,
    examTitle: params.plan.examTitle,
    updatedAt: a.updatedAt || nowIso,
  }));

  const nextIds = new Set(normalizedAssignments.map((a) => a.id));
  const deletedIds = params.previousAssignments
    .filter((a) => a.planId === params.plan.id && !nextIds.has(a.id))
    .map((a) => a.id);

  const nextPlan: ExamSeatingPlan = {
    ...params.plan,
    occupiedSlotKeysByHall: buildOccupiedSlotKeysByHall(normalizedAssignments),
    updatedBy: params.actor.username,
    updatedAt: nowIso,
  };

  // 1. Persist to Firestore first (batched chunks <= 420 ops per batch)
  const onlineAuthenticated = await requireOnlineFirebaseAuthOrThrow('حفظ وتوزيع أماكن الجلوس');
  if (onlineAuthenticated || isClientOffline()) {
    try {
      const cleanPlan = sanitizeForFirestore(prepareExamSeatingPlanForFirestore(nextPlan));
      await firestoreCommitOfflineSafe(
        setDoc(doc(db, 'exam_seating_plans', nextPlan.id), cleanPlan, { merge: true })
      );

      type BatchOp =
        | { kind: 'set'; item: ExamSeatAssignment }
        | { kind: 'del'; id: string };
      const ops: BatchOp[] = [
        ...normalizedAssignments.map((item) => ({ kind: 'set' as const, item })),
        ...deletedIds.map((id) => ({ kind: 'del' as const, id })),
      ];

      for (let i = 0; i < ops.length; i += 420) {
        const chunk = ops.slice(i, i + 420);
        const batch = writeBatch(db);
        for (const op of chunk) {
          const ref = doc(db, 'exam_seat_assignments', op.kind === 'set' ? op.item.id : op.id);
          if (op.kind === 'set') {
            const cleanAssignment = sanitizeForFirestore(
              prepareExamSeatAssignmentForFirestore(op.item)
            );
            batch.set(ref, cleanAssignment, { merge: true });
          } else {
            batch.delete(ref);
          }
        }
        await firestoreCommitOfflineSafe(batch.commit());
      }

      if (onlineAuthenticated) {
        await bumpSyncMetaSection('exam_seating', deletedIds);
      }
    } catch (err) {
      if (!isFirestoreOfflineError(err)) {
        handleFirestoreError(err, OperationType.WRITE, `exam_seating_plans/${nextPlan.id}`);
      }
    }
  }

  // 2. Update local IndexedDB state cleanly after confirmed write (or offline queue)
  removeDeletedId(DELETED_PLANS_KEY, nextPlan.id);
  for (const nid of nextIds) removeDeletedId(DELETED_ASSIGNMENTS_KEY, nid);
  if (deletedIds.length > 0) addDeletedIds(DELETED_ASSIGNMENTS_KEY, deletedIds);

  const prevPlans = loadOfflineExamSeatingPlans() ?? [];
  saveOfflineExamSeatingPlans(
    mergeDeltaRecords({
      localItems: prevPlans,
      deltaItems: [nextPlan],
      getId: (p) => p.id,
    })
  );

  const prevAllAssignments = loadOfflineExamSeatAssignments() ?? [];
  const otherPlanAssignments = prevAllAssignments.filter((a) => a.planId !== nextPlan.id);
  saveOfflineExamSeatAssignments([...otherPlanAssignments, ...normalizedAssignments]);

  dispatchSeatingEvent(SEATING_PLANS_EVENT);
  dispatchSeatingEvent(SEATING_ASSIGNMENTS_EVENT);

  return { plan: nextPlan, assignments: normalizedAssignments };
}

export async function setExamSeatingPlanPublishStatus(params: {
  plan: ExamSeatingPlan;
  assignments: ExamSeatAssignment[];
  nextStatus: ExamSeatingPlanStatus;
  actor: Pick<AdminUser, 'username' | 'fullName'>;
}): Promise<{ plan: ExamSeatingPlan; assignments: ExamSeatAssignment[] }> {
  const nowIso = new Date().toISOString();
  const updatedPlan: ExamSeatingPlan = {
    ...params.plan,
    status: params.nextStatus,
    publishedAt: params.nextStatus === 'published' ? nowIso : null,
    publishedBy:
      params.nextStatus === 'published'
        ? params.actor.fullName || params.actor.username
        : null,
    updatedBy: params.actor.username,
    updatedAt: nowIso,
  };

  const updatedAssignments = params.assignments.map((a) => ({
    ...a,
    planStatus: params.nextStatus,
    updatedAt: nowIso,
  }));

  return commitPlanAndAssignments({
    plan: updatedPlan,
    nextAssignments: updatedAssignments,
    previousAssignments: params.assignments,
    actor: params.actor,
  });
}
