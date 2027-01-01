import { onAuthStateChanged } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  setDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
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
} from './firebase.ts';
import {
  getLocalCacheEpoch,
  getLocalKvSync,
  hasAnyStoredRoleSession,
  setLocalKv,
} from './localDbCache.ts';
import { bumpSyncMetaSection } from './syncMetaService.ts';
import {
  areValuesStructurallyEqual,
  executeOptimisticMutation,
  realtimeListeners,
} from './realtimeListenerManager.ts';
import { buildScheduleNotificationDraft } from './notificationRules.ts';
import { emitAppNotification } from './notificationsService.ts';
import {
  loadOfflineExamScheduleConfigs,
  loadOfflineExamSchedules,
  loadOfflineScheduleRevisions,
  loadOfflineWeeklyScheduleConfigs,
  loadOfflineWeeklySchedules,
  saveOfflineExamScheduleConfigs,
  saveOfflineExamSchedules,
  saveOfflineScheduleRevisions,
  saveOfflineWeeklyScheduleConfigs,
  saveOfflineWeeklySchedules,
} from './offlineCache.ts';
import {
  buildExamScheduleConfigId,
  buildExamScheduleEntryId,
  calculateWeeklyPeriodTimes,
  canEditExamMaterial,
  DAY_OF_WEEK_LABELS,
  EXAM_TYPE_LABELS,
  formatScheduleNotificationText,
  normalizeExamInstructionsScopeKey,
  normalizeExamMaterialInput,
  prepareExamScheduleConfigForFirestore,
  prepareExamScheduleForFirestore,
  prepareScheduleRevisionForFirestore,
  prepareWeeklyScheduleConfigForFirestore,
  prepareWeeklyScheduleForFirestore,
  sortExamScheduleEntries,
  sortWeeklyScheduleEntries,
} from './scheduleRules.ts';
import type {
  AdminUser,
  DayOfWeekKey,
  ExamScheduleConfig,
  ExamScheduleEntry,
  ExamScheduleTypeKey,
  ScheduleRevisionAction,
  ScheduleRevisionLog,
  WeeklyScheduleConfig,
  WeeklyScheduleEntry,
} from '../types/school.ts';

const WEEKLY_EVENT = 'almuntadhar_weekly_schedules_changed';
const WEEKLY_CONFIGS_EVENT = 'almuntadhar_weekly_configs_changed';
const EXAMS_EVENT = 'almuntadhar_exam_schedules_changed';
const EXAM_CONFIGS_EVENT = 'almuntadhar_exam_configs_changed';
const REVISIONS_EVENT = 'almuntadhar_schedule_revisions_changed';
const DELETED_WEEKLY_KEY = 'almuntadhar_deleted_weekly_ids_v1';
const DELETED_EXAMS_KEY = 'almuntadhar_deleted_exam_ids_v1';

function readDeletedIds(key: string): Set<string> {
  if (typeof window === 'undefined') return new Set();
  const fromKv = getLocalKvSync<string[]>(key);
  if (Array.isArray(fromKv)) return new Set(fromKv.map(String));
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? new Set(parsed.map(String)) : new Set();
  } catch {
    return new Set();
  }
}

function addDeletedId(key: string, id: string): void {
  if (typeof window === 'undefined') return;
  const set = readDeletedIds(key);
  set.add(id);
  setLocalKv(key, Array.from(set));
}

function removeDeletedId(key: string, id: string): void {
  if (typeof window === 'undefined') return;
  const set = readDeletedIds(key);
  if (set.delete(id)) {
    setLocalKv(key, Array.from(set));
  }
}

function dispatchScheduleEvent(eventName: string): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(eventName));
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

export function buildWeeklySlotId(params: {
  academicYearId: number;
  classId: number;
  sectionId: number | null;
  dayOfWeek: DayOfWeekKey;
  periodNumber: number;
}): string {
  return `wk_y${params.academicYearId}_c${params.classId}_s${params.sectionId ?? 'all'}_${params.dayOfWeek}_p${params.periodNumber}`;
}

export interface ScheduleSubscriptionOptions {
  yearId?: number | null;
  activeOnly?: boolean;
}

export function subscribeToWeeklySchedules(
  onData: (items: WeeklyScheduleEntry[]) => void,
  options?: ScheduleSubscriptionOptions
): Unsubscribe {
  let disposed = false;
  let lastEmitted: WeeklyScheduleEntry[] | null = null;
  const scopedYearId = typeof options?.yearId === 'number' && options.yearId > 0 ? options.yearId : null;

  const filterForConsumer = (items: WeeklyScheduleEntry[]) => {
    const deleted = readDeletedIds(DELETED_WEEKLY_KEY);
    return sortWeeklyScheduleEntries(
      items.filter((it) => {
        if (deleted.has(it.id)) return false;
        if (scopedYearId && it.academicYearId !== scopedYearId) return false;
        return true;
      })
    );
  };

  const deliverIfChanged = (items: WeeklyScheduleEntry[]) => {
    if (disposed) return;
    if (lastEmitted && areValuesStructurallyEqual(lastEmitted, items)) return;
    lastEmitted = items;
    onData(items);
  };

  const emitLocal = () => {
    const localItems = loadOfflineWeeklySchedules() ?? [];
    deliverIfChanged(filterForConsumer(localItems));
  };

  emitLocal();
  const onLocal = () => emitLocal();
  if (typeof window !== 'undefined') {
    window.addEventListener(WEEKLY_EVENT, onLocal);
  }

  const channelKey = scopedYearId
    ? `schedules:weekly:y${scopedYearId}`
    : 'schedules:weekly:all';

  const unsubLive = realtimeListeners.subscribe<WeeklyScheduleEntry[]>({
    key: channelKey,
    enabled: !isClientOffline(),
    attach: ({ onData: pushRemote, onError }) => {
      const q = scopedYearId
        ? query(
            collection(db, 'weekly_schedules'),
            where('academicYearId', '==', scopedYearId),
            limit(400)
          )
        : query(collection(db, 'weekly_schedules'), limit(400));
      return onSnapshot(
        q,
        (snap) => {
          if (snap.metadata.fromCache && snap.empty) return;
          const items: WeeklyScheduleEntry[] = [];
          snap.forEach((d) => {
            items.push(d.data() as WeeklyScheduleEntry);
          });
          pushRemote(items);
        },
        (err) => onError(err)
      );
    },
    onData: (remoteItems) => {
      if (disposed) return;
      const epoch = getLocalCacheEpoch();
      const deleted = readDeletedIds(DELETED_WEEKLY_KEY);
      const cleanRemote = remoteItems.filter((it) => !deleted.has(it.id));
      if (epoch === getLocalCacheEpoch()) {
        if (scopedYearId) {
          const existingOtherYears = (loadOfflineWeeklySchedules() ?? []).filter(
            (it) => it.academicYearId !== scopedYearId && !deleted.has(it.id)
          );
          saveOfflineWeeklySchedules(
            sortWeeklyScheduleEntries([...existingOtherYears, ...cleanRemote])
          );
        } else {
          saveOfflineWeeklySchedules(sortWeeklyScheduleEntries(cleanRemote));
        }
      }
      deliverIfChanged(filterForConsumer(cleanRemote));
    },
    onError: () => {
      // keep cached schedules cleanly
    },
  });

  return () => {
    disposed = true;
    if (typeof window !== 'undefined') {
      window.removeEventListener(WEEKLY_EVENT, onLocal);
    }
    unsubLive();
  };
}

export function subscribeToExamSchedules(
  onData: (items: ExamScheduleEntry[]) => void,
  options?: ScheduleSubscriptionOptions
): Unsubscribe {
  let disposed = false;
  let lastEmitted: ExamScheduleEntry[] | null = null;
  const scopedYearId = typeof options?.yearId === 'number' && options.yearId > 0 ? options.yearId : null;
  const activeOnly = Boolean(options?.activeOnly);

  const filterForConsumer = (items: ExamScheduleEntry[]) => {
    const deleted = readDeletedIds(DELETED_EXAMS_KEY);
    return sortExamScheduleEntries(
      items.filter((it) => {
        if (deleted.has(it.id)) return false;
        if (scopedYearId && it.academicYearId !== scopedYearId) return false;
        if (activeOnly && it.isArchived) return false;
        return true;
      })
    );
  };

  const deliverIfChanged = (items: ExamScheduleEntry[]) => {
    if (disposed) return;
    if (lastEmitted && areValuesStructurallyEqual(lastEmitted, items)) return;
    lastEmitted = items;
    onData(items);
  };

  const emitLocal = () => {
    const localItems = loadOfflineExamSchedules() ?? [];
    deliverIfChanged(filterForConsumer(localItems));
  };

  emitLocal();
  const onLocal = () => emitLocal();
  if (typeof window !== 'undefined') {
    window.addEventListener(EXAMS_EVENT, onLocal);
  }

  const channelKey = scopedYearId
    ? `schedules:exams:y${scopedYearId}`
    : activeOnly
      ? 'schedules:exams:active'
      : 'schedules:exams:all';

  const unsubLive = realtimeListeners.subscribe<ExamScheduleEntry[]>({
    key: channelKey,
    enabled: !isClientOffline(),
    attach: ({ onData: pushRemote, onError }) => {
      const q = scopedYearId
        ? query(
            collection(db, 'exam_schedules'),
            where('academicYearId', '==', scopedYearId),
            limit(400)
          )
        : activeOnly
          ? query(
              collection(db, 'exam_schedules'),
              where('isArchived', '==', false),
              limit(300)
            )
          : query(collection(db, 'exam_schedules'), limit(400));
      return onSnapshot(
        q,
        (snap) => {
          if (snap.metadata.fromCache && snap.empty) return;
          const items: ExamScheduleEntry[] = [];
          snap.forEach((d) => {
            items.push(d.data() as ExamScheduleEntry);
          });
          pushRemote(items);
        },
        (err) => onError(err)
      );
    },
    onData: (remoteItems) => {
      if (disposed) return;
      const epoch = getLocalCacheEpoch();
      const deleted = readDeletedIds(DELETED_EXAMS_KEY);
      const cleanRemote = remoteItems.filter((it) => !deleted.has(it.id));
      if (epoch === getLocalCacheEpoch()) {
        if (scopedYearId) {
          const existingOther = (loadOfflineExamSchedules() ?? []).filter(
            (it) => it.academicYearId !== scopedYearId && !deleted.has(it.id)
          );
          saveOfflineExamSchedules(sortExamScheduleEntries([...existingOther, ...cleanRemote]));
        } else if (activeOnly) {
          const existingArchived = (loadOfflineExamSchedules() ?? []).filter(
            (it) => Boolean(it.isArchived) && !deleted.has(it.id)
          );
          saveOfflineExamSchedules(sortExamScheduleEntries([...existingArchived, ...cleanRemote]));
        } else {
          saveOfflineExamSchedules(sortExamScheduleEntries(cleanRemote));
        }
      }
      deliverIfChanged(filterForConsumer(cleanRemote));
    },
    onError: () => {
      // keep local cache on error
    },
  });

  return () => {
    disposed = true;
    if (typeof window !== 'undefined') {
      window.removeEventListener(EXAMS_EVENT, onLocal);
    }
    unsubLive();
  };
}

export function subscribeToScheduleRevisions(
  onData: (items: ScheduleRevisionLog[]) => void
): Unsubscribe {
  let disposed = false;
  let lastEmitted: ScheduleRevisionLog[] | null = null;
  let unsubLive: Unsubscribe | null = null;

  const deliverIfChanged = (items: ScheduleRevisionLog[]) => {
    if (disposed) return;
    if (lastEmitted && areValuesStructurallyEqual(lastEmitted, items)) return;
    lastEmitted = items;
    onData(items);
  };

  const emitLocal = () => {
    const localItems = loadOfflineScheduleRevisions() ?? [];
    const sorted = [...localItems].sort((a, b) =>
      (b.createdAt || '').localeCompare(a.createdAt || '')
    );
    deliverIfChanged(sorted);
  };

  emitLocal();
  const onLocal = () => emitLocal();
  if (typeof window !== 'undefined') {
    window.addEventListener(REVISIONS_EVENT, onLocal);
  }

  const syncLiveAttachment = (hasUser: boolean) => {
    if (disposed) return;
    if (!hasUser || isClientOffline()) {
      unsubLive?.();
      unsubLive = null;
      return;
    }
    if (unsubLive) return;
    unsubLive = realtimeListeners.subscribe<ScheduleRevisionLog[]>({
      key: 'schedules:revisions:100',
      attach: ({ onData: pushRemote, onError }) =>
        onSnapshot(
          query(
            collection(db, 'schedule_revisions'),
            orderBy('createdAt', 'desc'),
            limit(100)
          ),
          (snap) => {
            if (snap.metadata.fromCache && snap.empty) return;
            const list: ScheduleRevisionLog[] = [];
            snap.forEach((d) => {
              list.push(d.data() as ScheduleRevisionLog);
            });
            list.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
            pushRemote(list);
          },
          (err) => onError(err)
        ),
      onData: (list) => {
        if (disposed) return;
        if (hasAnyStoredRoleSession()) {
          saveOfflineScheduleRevisions(list);
        }
        deliverIfChanged(list);
      },
      onError: () => {
        // non-blocking fallback for non-admin sessions
      },
    });
  };

  syncLiveAttachment(Boolean(auth.currentUser));
  const unsubAuth = onAuthStateChanged(auth, (u) => {
    syncLiveAttachment(Boolean(u));
  });

  return () => {
    disposed = true;
    if (typeof window !== 'undefined') {
      window.removeEventListener(REVISIONS_EVENT, onLocal);
    }
    unsubAuth();
    unsubLive?.();
    unsubLive = null;
  };
}

async function appendScheduleRevision(params: {
  academicYearId: number;
  scheduleKind: 'weekly' | 'exam';
  action: ScheduleRevisionAction;
  entityId: string;
  classId: number;
  className: string;
  sectionId: number | null;
  sectionName: string | null;
  summary: string;
  actor: AdminUser;
}): Promise<ScheduleRevisionLog> {
  const id = `rev_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const entry: ScheduleRevisionLog = {
    id,
    academicYearId: params.academicYearId,
    scheduleKind: params.scheduleKind,
    action: params.action,
    entityId: params.entityId,
    classId: params.classId,
    className: params.className,
    sectionId: params.sectionId,
    sectionName: params.sectionName,
    summary: params.summary,
    actorUsername: params.actor.username,
    actorName: params.actor.fullName,
    createdAt: new Date().toISOString(),
  };

  const current = loadOfflineScheduleRevisions() ?? [];
  saveOfflineScheduleRevisions([entry, ...current]);
  dispatchScheduleEvent(REVISIONS_EVENT);

  const user = await waitForFirebaseAuthUser(800);
  if (user || isClientOffline()) {
    try {
      const clean = sanitizeForFirestore(prepareScheduleRevisionForFirestore(entry));
      await firestoreCommitOfflineSafe(setDoc(doc(db, 'schedule_revisions', id), clean, { merge: true }));
    } catch {
      // Keep local audit mirror intact
    }
  }

  return entry;
}

export async function upsertWeeklyScheduleSlot(params: {
  slot: Omit<WeeklyScheduleEntry, 'id' | 'createdAt' | 'updatedAt' | 'updatedBy' | 'updatedByName'> & {
    id?: string;
    createdAt?: string;
  };
  actor: AdminUser;
  notifyStudents: boolean;
  isEdit?: boolean;
}): Promise<WeeklyScheduleEntry> {
  const now = new Date().toISOString();
  const id =
    params.slot.id ||
    buildWeeklySlotId({
      academicYearId: params.slot.academicYearId,
      classId: params.slot.classId,
      sectionId: params.slot.sectionId,
      dayOfWeek: params.slot.dayOfWeek,
      periodNumber: params.slot.periodNumber,
    });

  const saved: WeeklyScheduleEntry = {
    ...params.slot,
    id,
    updatedBy: params.actor.username,
    updatedByName: params.actor.fullName,
    createdAt: params.slot.createdAt || now,
    updatedAt: now,
  };

  const onlineAuthenticated = await requireOnlineFirebaseAuthOrThrow('حفظ الحصة الأسبوعية');
  await executeOptimisticMutation({
    snapshotPrev: () => ({
      items: loadOfflineWeeklySchedules() ?? [],
      wasDeleted: readDeletedIds(DELETED_WEEKLY_KEY).has(id),
    }),
    applyOptimistic: () => {
      removeDeletedId(DELETED_WEEKLY_KEY, id);
      const existing = loadOfflineWeeklySchedules() ?? [];
      saveOfflineWeeklySchedules(existing.filter((w) => w.id !== id).concat(saved));
      dispatchScheduleEvent(WEEKLY_EVENT);
    },
    commit: async () => {
      if (!onlineAuthenticated && !isClientOffline()) return;
      try {
        const clean = sanitizeForFirestore(prepareWeeklyScheduleForFirestore(saved));
        await firestoreCommitOfflineSafe(setDoc(doc(db, 'weekly_schedules', id), clean, { merge: true }));
        if (onlineAuthenticated) {
          void bumpSyncMetaSection('schedules').catch(() => {});
        }
      } catch (err) {
        if (!isFirestoreOfflineError(err)) {
          handleFirestoreError(err, OperationType.WRITE, `weekly_schedules/${id}`);
        }
      }
    },
    rollback: (prev) => {
      if (prev.wasDeleted) addDeletedId(DELETED_WEEKLY_KEY, id);
      saveOfflineWeeklySchedules(prev.items);
      dispatchScheduleEvent(WEEKLY_EVENT);
    },
    shouldPreserveOnError: (err) => isFirestoreOfflineError(err),
  });

  const dayLabel = DAY_OF_WEEK_LABELS[saved.dayOfWeek];
  const scopeText = `${saved.className}${saved.sectionName ? ` - شعبة ${saved.sectionName}` : ' - كل الشعب'}`;
  const action: ScheduleRevisionAction = params.isEdit
    ? 'updated'
    : saved.isPublished
      ? 'published'
      : 'created';

  await appendScheduleRevision({
    academicYearId: saved.academicYearId,
    scheduleKind: 'weekly',
    action,
    entityId: id,
    classId: saved.classId,
    className: saved.className,
    sectionId: saved.sectionId,
    sectionName: saved.sectionName,
    summary: `${params.isEdit ? 'تعديل' : 'إضافة'} حصة ${saved.subjectName} (${dayLabel} · الحصة ${saved.periodNumber}) لـ ${scopeText}${saved.teacherName ? ` · ${saved.teacherName}` : ''}`,
    actor: params.actor,
  });

  if (params.notifyStudents && saved.isPublished) {
    const notifText = formatScheduleNotificationText({
      scheduleKind: 'weekly',
      action: params.isEdit ? 'updated' : 'published',
      className: saved.className,
      sectionName: saved.sectionName,
      subjectName: saved.subjectName,
      dayLabel,
      periodNumber: saved.periodNumber,
    });
    await emitAppNotification(
      buildScheduleNotificationDraft({
        scheduleKind: 'weekly',
        action: params.isEdit ? 'updated' : 'published',
        classId: saved.classId,
        className: saved.className,
        sectionId: saved.sectionId,
        sectionName: saved.sectionName,
        title: notifText.title,
        changeSummary: notifText.summary,
        actorName: params.actor.fullName,
      })
    );
    if (saved.teacherUsername) {
      await emitAppNotification(
        buildScheduleNotificationDraft({
          scheduleKind: 'weekly',
          action: params.isEdit ? 'updated' : 'published',
          classId: saved.classId,
          className: saved.className,
          sectionId: saved.sectionId,
          sectionName: saved.sectionName,
          title: notifText.title,
          changeSummary: notifText.summary,
          actorName: params.actor.fullName,
          recipientRole: 'teacher',
          teacherUsername: saved.teacherUsername,
        })
      );
    }
  }

  return saved;
}

export async function publishWeeklyScheduleForScope(params: {
  academicYearId: number;
  classId: number;
  className: string;
  sectionId: number | null;
  sectionName: string | null;
  publishState: boolean;
  actor: AdminUser;
  notifyStudents: boolean;
}): Promise<number> {
  const existing = loadOfflineWeeklySchedules() ?? [];
  const now = new Date().toISOString();
  let updatedCount = 0;

  const updatedList = existing.map((item) => {
    const matchesClass =
      item.academicYearId === params.academicYearId && item.classId === params.classId;
    const matchesSection =
      params.sectionId === null || item.sectionId === params.sectionId;
    if (!matchesClass || !matchesSection) return item;
    updatedCount += 1;
    return {
      ...item,
      isPublished: params.publishState,
      updatedBy: params.actor.username,
      updatedByName: params.actor.fullName,
      updatedAt: now,
    };
  });

  if (updatedCount === 0) return 0;

  const matchingUpdated = updatedList.filter(
    (item) =>
      item.academicYearId === params.academicYearId &&
      item.classId === params.classId &&
      (params.sectionId === null || item.sectionId === params.sectionId)
  );

  const onlineAuthenticated = await requireOnlineFirebaseAuthOrThrow('نشر الجدول الأسبوعي');
  await executeOptimisticMutation({
    snapshotPrev: () => existing,
    applyOptimistic: () => {
      saveOfflineWeeklySchedules(updatedList);
      dispatchScheduleEvent(WEEKLY_EVENT);
    },
    commit: async () => {
      if (!onlineAuthenticated && !isClientOffline()) return;
      try {
        const batch = writeBatch(db);
        for (const item of matchingUpdated) {
          const clean = sanitizeForFirestore(prepareWeeklyScheduleForFirestore(item));
          batch.set(doc(db, 'weekly_schedules', item.id), clean, { merge: true });
        }
        await firestoreCommitOfflineSafe(batch.commit());
        if (onlineAuthenticated) {
          void bumpSyncMetaSection('schedules').catch(() => {});
        }
      } catch (err) {
        if (!isFirestoreOfflineError(err)) {
          handleFirestoreError(err, OperationType.WRITE, `weekly_schedules/scope_c${params.classId}`);
        }
      }
    },
    rollback: (prev) => {
      saveOfflineWeeklySchedules(prev);
      dispatchScheduleEvent(WEEKLY_EVENT);
    },
    shouldPreserveOnError: (err) => isFirestoreOfflineError(err),
  });

  const scopeText = `${params.className}${params.sectionName ? ` - شعبة ${params.sectionName}` : ' - كل الشعب'}`;
  await appendScheduleRevision({
    academicYearId: params.academicYearId,
    scheduleKind: 'weekly',
    action: params.publishState ? 'published' : 'unpublished',
    entityId: `scope_c${params.classId}_s${params.sectionId ?? 'all'}`,
    classId: params.classId,
    className: params.className,
    sectionId: params.sectionId,
    sectionName: params.sectionName,
    summary: params.publishState
      ? `نشر كامل الجدول الأسبوعي (${updatedCount} حصة) لـ ${scopeText}`
      : `إلغاء نشر الجدول الأسبوعي لـ ${scopeText}`,
    actor: params.actor,
  });

  if (params.publishState && params.notifyStudents) {
    const notifText = formatScheduleNotificationText({
      scheduleKind: 'weekly',
      action: 'published',
      className: params.className,
      sectionName: params.sectionName,
    });
    await emitAppNotification(
      buildScheduleNotificationDraft({
        scheduleKind: 'weekly',
        action: 'published',
        classId: params.classId,
        className: params.className,
        sectionId: params.sectionId,
        sectionName: params.sectionName,
        title: notifText.title,
        changeSummary: notifText.summary,
        actorName: params.actor.fullName,
      })
    );
  }

  return updatedCount;
}

export async function deleteWeeklyScheduleSlot(params: {
  slot: WeeklyScheduleEntry;
  actor: AdminUser;
  notifyStudents?: boolean;
}): Promise<void> {
  const onlineAuthenticated = await requireOnlineFirebaseAuthOrThrow('حذف الحصة الأسبوعية');
  await executeOptimisticMutation({
    snapshotPrev: () => loadOfflineWeeklySchedules() ?? [],
    applyOptimistic: () => {
      addDeletedId(DELETED_WEEKLY_KEY, params.slot.id);
      const existing = loadOfflineWeeklySchedules() ?? [];
      saveOfflineWeeklySchedules(existing.filter((w) => w.id !== params.slot.id));
      dispatchScheduleEvent(WEEKLY_EVENT);
    },
    commit: async () => {
      if (!onlineAuthenticated && !isClientOffline()) return;
      try {
        await firestoreCommitOfflineSafe(deleteDoc(doc(db, 'weekly_schedules', params.slot.id)));
        if (onlineAuthenticated) {
          void bumpSyncMetaSection('schedules', [params.slot.id]).catch(() => {});
        }
      } catch (err) {
        if (!isFirestoreOfflineError(err)) {
          handleFirestoreError(err, OperationType.DELETE, `weekly_schedules/${params.slot.id}`);
        }
      }
    },
    rollback: (prev) => {
      removeDeletedId(DELETED_WEEKLY_KEY, params.slot.id);
      saveOfflineWeeklySchedules(prev);
      dispatchScheduleEvent(WEEKLY_EVENT);
    },
    shouldPreserveOnError: (err) => isFirestoreOfflineError(err),
  });

  const dayLabel = DAY_OF_WEEK_LABELS[params.slot.dayOfWeek];
  await appendScheduleRevision({
    academicYearId: params.slot.academicYearId,
    scheduleKind: 'weekly',
    action: 'deleted',
    entityId: params.slot.id,
    classId: params.slot.classId,
    className: params.slot.className,
    sectionId: params.slot.sectionId,
    sectionName: params.slot.sectionName,
    summary: `حذف حصة ${params.slot.subjectName} (${dayLabel} - الحصة ${params.slot.periodNumber}) لـ ${params.slot.className}${params.slot.sectionName ? ` شعبة ${params.slot.sectionName}` : ''}`,
    actor: params.actor,
  });

  if (params.notifyStudents && params.slot.isPublished) {
    const notifText = formatScheduleNotificationText({
      scheduleKind: 'weekly',
      action: 'updated',
      className: params.slot.className,
      sectionName: params.slot.sectionName,
      subjectName: params.slot.subjectName,
      dayLabel,
      periodNumber: params.slot.periodNumber,
    });
    await emitAppNotification(
      buildScheduleNotificationDraft({
        scheduleKind: 'weekly',
        action: 'updated',
        classId: params.slot.classId,
        className: params.slot.className,
        sectionId: params.slot.sectionId,
        sectionName: params.slot.sectionName,
        title: notifText.title,
        changeSummary: `تم حذف أو تعديل حصة ${params.slot.subjectName} يوم ${dayLabel} (الحصة ${params.slot.periodNumber}).`,
        actorName: params.actor.fullName,
      })
    );
  }
}

export async function upsertExamScheduleEntry(params: {
  entry: Omit<ExamScheduleEntry, 'id' | 'createdAt' | 'updatedAt' | 'updatedBy' | 'updatedByName'> & {
    id?: string;
    createdAt?: string;
  };
  actor: AdminUser;
  notifyStudents: boolean;
  isEdit?: boolean;
}): Promise<ExamScheduleEntry> {
  const now = new Date().toISOString();
  const resolvedTitle =
    params.entry.examTitle.trim() ||
    EXAM_TYPE_LABELS[params.entry.examType as ExamScheduleTypeKey] ||
    'امتحان';

  const id =
    params.entry.id ||
    buildExamScheduleEntryId({
      academicYearId: params.entry.academicYearId,
      examId: params.entry.examId ?? null,
      examTitle: resolvedTitle,
      classId: params.entry.classId,
      sectionId: params.entry.sectionId ?? null,
      subjectId: params.entry.subjectId,
      subdivisionKey: params.entry.subdivisionKey ?? null,
    });

  const saved: ExamScheduleEntry = {
    ...params.entry,
    id,
    examTitle: resolvedTitle,
    isArchived: Boolean(params.entry.isArchived),
    ...(params.entry.examMaterial !== undefined
      ? { examMaterial: normalizeExamMaterialInput(params.entry.examMaterial) || null }
      : {}),
    updatedBy: params.actor.username,
    updatedByName: params.actor.fullName,
    createdAt: params.entry.createdAt || now,
    updatedAt: now,
  };

  const onlineAuthenticated = await requireOnlineFirebaseAuthOrThrow('حفظ موعد الامتحان');
  await executeOptimisticMutation({
    snapshotPrev: () => ({
      items: loadOfflineExamSchedules() ?? [],
      wasDeleted: readDeletedIds(DELETED_EXAMS_KEY).has(id),
    }),
    applyOptimistic: () => {
      removeDeletedId(DELETED_EXAMS_KEY, id);
      const existing = loadOfflineExamSchedules() ?? [];
      saveOfflineExamSchedules(existing.filter((e) => e.id !== id).concat(saved));
      dispatchScheduleEvent(EXAMS_EVENT);
    },
    commit: async () => {
      if (!onlineAuthenticated && !isClientOffline()) return;
      try {
        const clean = sanitizeForFirestore(prepareExamScheduleForFirestore(saved));
        await firestoreCommitOfflineSafe(setDoc(doc(db, 'exam_schedules', id), clean, { merge: true }));
        if (onlineAuthenticated) {
          void bumpSyncMetaSection('schedules').catch(() => {});
        }
      } catch (err) {
        if (!isFirestoreOfflineError(err)) {
          handleFirestoreError(err, OperationType.WRITE, `exam_schedules/${id}`);
        }
      }
    },
    rollback: (prev) => {
      if (prev.wasDeleted) addDeletedId(DELETED_EXAMS_KEY, id);
      saveOfflineExamSchedules(prev.items);
      dispatchScheduleEvent(EXAMS_EVENT);
    },
    shouldPreserveOnError: (err) => isFirestoreOfflineError(err),
  });

  const scopeText = `${saved.className}${saved.sectionName ? ` - شعبة ${saved.sectionName}` : ' - كل الشعب'}`;
  const revAction: ScheduleRevisionAction = params.isEdit
    ? 'updated'
    : saved.isPublished
      ? 'published'
      : 'created';

  await appendScheduleRevision({
    academicYearId: saved.academicYearId,
    scheduleKind: 'exam',
    action: revAction,
    entityId: id,
    classId: saved.classId,
    className: saved.className,
    sectionId: saved.sectionId,
    sectionName: saved.sectionName,
    summary: `${params.isEdit ? 'تعديل' : 'إضافة'} امتحان ${saved.subjectName} (${saved.examTitle}) لـ ${scopeText} بتاريخ ${saved.examDate} (${saved.startTime} - ${saved.endTime})`,
    actor: params.actor,
  });

  if (params.notifyStudents && saved.isPublished) {
    const notifAction = params.isEdit ? 'updated' : 'published';
    const notifText = formatScheduleNotificationText({
      scheduleKind: 'exam',
      action: notifAction,
      className: saved.className,
      sectionName: saved.sectionName,
      subjectName: saved.subjectName,
      examTitle: saved.examTitle,
      examDate: saved.examDate,
    });
    await emitAppNotification(
      buildScheduleNotificationDraft({
        scheduleKind: 'exam',
        action: notifAction,
        classId: saved.classId,
        className: saved.className,
        sectionId: saved.sectionId,
        sectionName: saved.sectionName,
        title: notifText.title,
        changeSummary: notifText.summary,
        actorName: params.actor.fullName,
      })
    );
  }

  return saved;
}

export async function postponeOrCancelExamSchedule(params: {
  entry: ExamScheduleEntry;
  nextStatus: 'postponed' | 'cancelled';
  newExamDate?: string | null;
  newStartTime?: string;
  newEndTime?: string;
  reason: string;
  actor: AdminUser;
  notifyStudents: boolean;
}): Promise<ExamScheduleEntry> {
  const now = new Date().toISOString();
  const updated: ExamScheduleEntry = {
    ...params.entry,
    status: params.nextStatus,
    postponementReason: params.reason.trim(),
    newExamDate:
      params.nextStatus === 'postponed' ? params.newExamDate || params.entry.examDate : null,
    ...(params.newStartTime ? { startTime: params.newStartTime } : {}),
    ...(params.newEndTime ? { endTime: params.newEndTime } : {}),
    isPublished: true,
    updatedBy: params.actor.username,
    updatedByName: params.actor.fullName,
    updatedAt: now,
  };

  const onlineAuthenticated = await requireOnlineFirebaseAuthOrThrow('تحديث حالة الامتحان');
  await executeOptimisticMutation({
    snapshotPrev: () => loadOfflineExamSchedules() ?? [],
    applyOptimistic: () => {
      const existing = loadOfflineExamSchedules() ?? [];
      saveOfflineExamSchedules(existing.map((e) => (e.id === updated.id ? updated : e)));
      dispatchScheduleEvent(EXAMS_EVENT);
    },
    commit: async () => {
      if (!onlineAuthenticated && !isClientOffline()) return;
      try {
        const clean = sanitizeForFirestore(prepareExamScheduleForFirestore(updated));
        await firestoreCommitOfflineSafe(
          setDoc(doc(db, 'exam_schedules', updated.id), clean, { merge: true })
        );
        if (onlineAuthenticated) {
          void bumpSyncMetaSection('schedules').catch(() => {});
        }
      } catch (err) {
        if (!isFirestoreOfflineError(err)) {
          handleFirestoreError(err, OperationType.WRITE, `exam_schedules/${updated.id}`);
        }
      }
    },
    rollback: (prev) => {
      saveOfflineExamSchedules(prev);
      dispatchScheduleEvent(EXAMS_EVENT);
    },
    shouldPreserveOnError: (err) => isFirestoreOfflineError(err),
  });

  const scopeText = `${updated.className}${updated.sectionName ? ` - شعبة ${updated.sectionName}` : ' - كل الشعب'}`;
  await appendScheduleRevision({
    academicYearId: updated.academicYearId,
    scheduleKind: 'exam',
    action: params.nextStatus,
    entityId: updated.id,
    classId: updated.classId,
    className: updated.className,
    sectionId: updated.sectionId,
    sectionName: updated.sectionName,
    summary:
      params.nextStatus === 'postponed'
        ? `تأجيل امتحان ${updated.subjectName} (${updated.examTitle}) لـ ${scopeText} إلى ${updated.newExamDate} — السبب: ${params.reason}`
        : `إلغاء امتحان ${updated.subjectName} (${updated.examTitle}) لـ ${scopeText} — السبب: ${params.reason}`,
    actor: params.actor,
  });

  if (params.notifyStudents) {
    const notifText = formatScheduleNotificationText({
      scheduleKind: 'exam',
      action: params.nextStatus,
      className: updated.className,
      sectionName: updated.sectionName,
      subjectName: updated.subjectName,
      examTitle: updated.examTitle,
      newExamDate: updated.newExamDate,
      reason: params.reason,
    });
    await emitAppNotification(
      buildScheduleNotificationDraft({
        scheduleKind: 'exam',
        action: params.nextStatus,
        classId: updated.classId,
        className: updated.className,
        sectionId: updated.sectionId,
        sectionName: updated.sectionName,
        title: notifText.title,
        changeSummary: notifText.summary,
        actorName: params.actor.fullName,
      })
    );
  }

  return updated;
}

export async function toggleExamSchedulePublish(params: {
  entry: ExamScheduleEntry;
  isPublished: boolean;
  actor: AdminUser;
  notifyStudents: boolean;
}): Promise<ExamScheduleEntry> {
  const now = new Date().toISOString();
  const updated: ExamScheduleEntry = {
    ...params.entry,
    isPublished: params.isPublished,
    updatedBy: params.actor.username,
    updatedByName: params.actor.fullName,
    updatedAt: now,
  };

  const onlineAuthenticated = await requireOnlineFirebaseAuthOrThrow('تغيير حالة نشر الامتحان');
  await executeOptimisticMutation({
    snapshotPrev: () => loadOfflineExamSchedules() ?? [],
    applyOptimistic: () => {
      const existing = loadOfflineExamSchedules() ?? [];
      saveOfflineExamSchedules(existing.map((e) => (e.id === updated.id ? updated : e)));
      dispatchScheduleEvent(EXAMS_EVENT);
    },
    commit: async () => {
      if (!onlineAuthenticated && !isClientOffline()) return;
      try {
        const clean = sanitizeForFirestore(prepareExamScheduleForFirestore(updated));
        await firestoreCommitOfflineSafe(
          setDoc(doc(db, 'exam_schedules', updated.id), clean, { merge: true })
        );
        if (onlineAuthenticated) {
          void bumpSyncMetaSection('schedules').catch(() => {});
        }
      } catch (err) {
        if (!isFirestoreOfflineError(err)) {
          handleFirestoreError(err, OperationType.WRITE, `exam_schedules/${updated.id}`);
        }
      }
    },
    rollback: (prev) => {
      saveOfflineExamSchedules(prev);
      dispatchScheduleEvent(EXAMS_EVENT);
    },
    shouldPreserveOnError: (err) => isFirestoreOfflineError(err),
  });

  await appendScheduleRevision({
    academicYearId: updated.academicYearId,
    scheduleKind: 'exam',
    action: params.isPublished ? 'published' : 'unpublished',
    entityId: updated.id,
    classId: updated.classId,
    className: updated.className,
    sectionId: updated.sectionId,
    sectionName: updated.sectionName,
    summary: `${params.isPublished ? 'نشر' : 'إلغاء نشر'} موعد امتحان ${updated.subjectName} (${updated.examTitle}) لـ ${updated.className}${updated.sectionName ? ` شعبة ${updated.sectionName}` : ''}`,
    actor: params.actor,
  });

  if (params.isPublished && params.notifyStudents) {
    const notifText = formatScheduleNotificationText({
      scheduleKind: 'exam',
      action: 'published',
      className: updated.className,
      sectionName: updated.sectionName,
      subjectName: updated.subjectName,
      examTitle: updated.examTitle,
      examDate: updated.examDate,
    });
    await emitAppNotification(
      buildScheduleNotificationDraft({
        scheduleKind: 'exam',
        action: 'published',
        classId: updated.classId,
        className: updated.className,
        sectionId: updated.sectionId,
        sectionName: updated.sectionName,
        title: notifText.title,
        changeSummary: notifText.summary,
        actorName: params.actor.fullName,
      })
    );
  }

  return updated;
}

export async function deleteExamScheduleEntry(params: {
  entry: ExamScheduleEntry;
  actor: AdminUser;
  notifyStudents?: boolean;
}): Promise<void> {
  const onlineAuthenticated = await requireOnlineFirebaseAuthOrThrow('حذف موعد الامتحان');
  await executeOptimisticMutation({
    snapshotPrev: () => loadOfflineExamSchedules() ?? [],
    applyOptimistic: () => {
      addDeletedId(DELETED_EXAMS_KEY, params.entry.id);
      const existing = loadOfflineExamSchedules() ?? [];
      saveOfflineExamSchedules(existing.filter((e) => e.id !== params.entry.id));
      dispatchScheduleEvent(EXAMS_EVENT);
    },
    commit: async () => {
      if (!onlineAuthenticated && !isClientOffline()) return;
      try {
        await firestoreCommitOfflineSafe(deleteDoc(doc(db, 'exam_schedules', params.entry.id)));
        if (onlineAuthenticated) {
          void bumpSyncMetaSection('schedules', [params.entry.id]).catch(() => {});
        }
      } catch (err) {
        if (!isFirestoreOfflineError(err)) {
          handleFirestoreError(err, OperationType.DELETE, `exam_schedules/${params.entry.id}`);
        }
      }
    },
    rollback: (prev) => {
      removeDeletedId(DELETED_EXAMS_KEY, params.entry.id);
      saveOfflineExamSchedules(prev);
      dispatchScheduleEvent(EXAMS_EVENT);
    },
    shouldPreserveOnError: (err) => isFirestoreOfflineError(err),
  });

  await appendScheduleRevision({
    academicYearId: params.entry.academicYearId,
    scheduleKind: 'exam',
    action: 'deleted',
    entityId: params.entry.id,
    classId: params.entry.classId,
    className: params.entry.className,
    sectionId: params.entry.sectionId,
    sectionName: params.entry.sectionName,
    summary: `حذف موعد امتحان ${params.entry.subjectName} (${params.entry.examTitle}) بتاريخ ${params.entry.examDate}`,
    actor: params.actor,
  });

  if (params.notifyStudents && params.entry.isPublished) {
    await emitAppNotification(
      buildScheduleNotificationDraft({
        scheduleKind: 'exam',
        action: 'updated',
        classId: params.entry.classId,
        className: params.entry.className,
        sectionId: params.entry.sectionId,
        sectionName: params.entry.sectionName,
        title: `تحديث جدول ${params.entry.examTitle}`,
        changeSummary: `تم تعديل أو إزالة موعد امتحان ${params.entry.subjectName} الذي كان مقرراً بتاريخ ${params.entry.examDate}.`,
        actorName: params.actor.fullName,
      })
    );
  }
}

export function subscribeToWeeklyScheduleConfigs(
  onData: (items: WeeklyScheduleConfig[]) => void
): Unsubscribe {
  let disposed = false;
  let lastEmitted: WeeklyScheduleConfig[] | null = null;
  let unsubLive: Unsubscribe | null = null;

  const deliverIfChanged = (items: WeeklyScheduleConfig[]) => {
    if (disposed) return;
    if (lastEmitted && areValuesStructurallyEqual(lastEmitted, items)) return;
    lastEmitted = items;
    onData(items);
  };

  const emitLocal = () => {
    deliverIfChanged(loadOfflineWeeklyScheduleConfigs() ?? []);
  };

  emitLocal();
  const onLocal = () => emitLocal();
  if (typeof window !== 'undefined') {
    window.addEventListener(WEEKLY_CONFIGS_EVENT, onLocal);
  }

  const syncLiveAttachment = (hasUser: boolean) => {
    if (disposed) return;
    if (!hasUser || isClientOffline()) {
      unsubLive?.();
      unsubLive = null;
      return;
    }
    if (unsubLive) return;
    unsubLive = realtimeListeners.subscribe<WeeklyScheduleConfig[]>({
      key: 'schedules:weekly_configs',
      attach: ({ onData: pushRemote, onError }) =>
        onSnapshot(
          query(collection(db, 'weekly_schedule_configs'), limit(150)),
          (snap) => {
            if (snap.metadata.fromCache && snap.empty) return;
            const list: WeeklyScheduleConfig[] = [];
            snap.forEach((d) => {
              list.push(d.data() as WeeklyScheduleConfig);
            });
            pushRemote(list);
          },
          (err) => onError(err)
        ),
      onData: (list) => {
        if (disposed) return;
        if (hasAnyStoredRoleSession()) {
          saveOfflineWeeklyScheduleConfigs(list);
        }
        deliverIfChanged(list);
      },
      onError: () => {
        // keep cached configs
      },
    });
  };

  syncLiveAttachment(Boolean(auth.currentUser));
  const unsubAuth = onAuthStateChanged(auth, (u) => {
    syncLiveAttachment(Boolean(u));
  });

  return () => {
    disposed = true;
    if (typeof window !== 'undefined') {
      window.removeEventListener(WEEKLY_CONFIGS_EVENT, onLocal);
    }
    unsubAuth();
    unsubLive?.();
    unsubLive = null;
  };
}

export async function upsertWeeklyScheduleConfig(params: {
  config: Omit<WeeklyScheduleConfig, 'updatedBy' | 'updatedAt'>;
  className: string;
  sectionName: string | null;
  actor: AdminUser;
  recalculateExistingSlots?: boolean;
}): Promise<{ config: WeeklyScheduleConfig; recalculatedCount: number }> {
  const now = new Date().toISOString();
  const saved: WeeklyScheduleConfig = {
    ...params.config,
    updatedBy: params.actor.username,
    updatedAt: now,
  };

  const onlineAuthenticated = await requireOnlineFirebaseAuthOrThrow('حفظ إعدادات التوقيت');
  if (onlineAuthenticated || isClientOffline()) {
    try {
      const cleanConfig = sanitizeForFirestore(prepareWeeklyScheduleConfigForFirestore(saved));
      await firestoreCommitOfflineSafe(
        setDoc(doc(db, 'weekly_schedule_configs', saved.id), cleanConfig, { merge: true })
      );
      if (onlineAuthenticated) {
        await bumpSyncMetaSection('schedules');
      }
    } catch (err) {
      if (!isFirestoreOfflineError(err)) {
        handleFirestoreError(err, OperationType.WRITE, `weekly_schedule_configs/${saved.id}`);
      }
    }
  }

  const existingConfigs = loadOfflineWeeklyScheduleConfigs() ?? [];
  saveOfflineWeeklyScheduleConfigs(
    existingConfigs.filter((c) => c.id !== saved.id).concat(saved)
  );
  dispatchScheduleEvent(WEEKLY_CONFIGS_EVENT);

  let recalculatedCount = 0;
  if (params.recalculateExistingSlots) {
    const periodTimes = calculateWeeklyPeriodTimes(saved);
    const timeByPeriod = new Map(periodTimes.map((t) => [t.periodNumber, t]));
    const existingSlots = loadOfflineWeeklySchedules() ?? [];
    const updatedSlotsToWrite: WeeklyScheduleEntry[] = [];

    const nextSlots = existingSlots.map((slot) => {
      const sameScope =
        slot.academicYearId === saved.academicYearId &&
        slot.classId === saved.classId &&
        (saved.sectionId === null || slot.sectionId === saved.sectionId);
      if (!sameScope) return slot;
      const calc = timeByPeriod.get(slot.periodNumber);
      if (!calc) return slot;
      recalculatedCount += 1;
      const updated: WeeklyScheduleEntry = {
        ...slot,
        shift: saved.shift,
        startTime: calc.startTime,
        endTime: calc.endTime,
        updatedBy: params.actor.username,
        updatedByName: params.actor.fullName,
        updatedAt: now,
      };
      updatedSlotsToWrite.push(updated);
      return updated;
    });

    if (recalculatedCount > 0) {
      if (onlineAuthenticated || isClientOffline()) {
        try {
          const batch = writeBatch(db);
          for (const sl of updatedSlotsToWrite) {
            const cleanSlot = sanitizeForFirestore(prepareWeeklyScheduleForFirestore(sl));
            batch.set(doc(db, 'weekly_schedules', sl.id), cleanSlot, { merge: true });
          }
          await firestoreCommitOfflineSafe(batch.commit());
          if (onlineAuthenticated) {
            await bumpSyncMetaSection('schedules');
          }
        } catch (err) {
          if (!isFirestoreOfflineError(err)) {
            handleFirestoreError(err, OperationType.WRITE, `weekly_schedules/recalc_c${saved.classId}`);
          }
        }
      }
      saveOfflineWeeklySchedules(nextSlots);
      dispatchScheduleEvent(WEEKLY_EVENT);
    }
  }

  const scopeLabel = `${params.className}${params.sectionName ? ` - شعبة ${params.sectionName}` : ' - كل الشعب'}`;
  await appendScheduleRevision({
    academicYearId: saved.academicYearId,
    scheduleKind: 'weekly',
    action: 'updated',
    entityId: saved.id,
    classId: saved.classId,
    className: params.className,
    sectionId: saved.sectionId,
    sectionName: params.sectionName,
    summary: `تحديث إعدادات الجدول الأسبوعي (نموذج رقم ${saved.formNumber || '1'}، عدد الحصص ${saved.lessonsCount}) لـ ${scopeLabel}`,
    actor: params.actor,
  });

  return { config: saved, recalculatedCount };
}

export async function saveWeeklyScheduleBatch(params: {
  slots: Array<
    Omit<WeeklyScheduleEntry, 'id' | 'createdAt' | 'updatedAt' | 'updatedBy' | 'updatedByName'> & {
      id?: string;
      createdAt?: string;
    }
  >;
  actor: AdminUser;
  notifyStudents: boolean;
  summaryText: string;
}): Promise<WeeklyScheduleEntry[]> {
  if (params.slots.length === 0) return [];
  const now = new Date().toISOString();
  const savedItems: WeeklyScheduleEntry[] = params.slots.map((slot) => {
    const id =
      slot.id ||
      buildWeeklySlotId({
        academicYearId: slot.academicYearId,
        classId: slot.classId,
        sectionId: slot.sectionId,
        dayOfWeek: slot.dayOfWeek,
        periodNumber: slot.periodNumber,
      });
    removeDeletedId(DELETED_WEEKLY_KEY, id);
    return {
      ...slot,
      id,
      updatedBy: params.actor.username,
      updatedByName: params.actor.fullName,
      createdAt: slot.createdAt || now,
      updatedAt: now,
    };
  });

  const onlineAuthenticated = await requireOnlineFirebaseAuthOrThrow('حفظ دفعة الحصص الأسبوعية');
  await executeOptimisticMutation({
    snapshotPrev: () => ({
      items: loadOfflineWeeklySchedules() ?? [],
      deletedBefore: readDeletedIds(DELETED_WEEKLY_KEY),
    }),
    applyOptimistic: () => {
      for (const item of savedItems) {
        removeDeletedId(DELETED_WEEKLY_KEY, item.id);
      }
      const savedById = new Map(savedItems.map((s) => [s.id, s]));
      const existing = loadOfflineWeeklySchedules() ?? [];
      saveOfflineWeeklySchedules(existing.filter((w) => !savedById.has(w.id)).concat(savedItems));
      dispatchScheduleEvent(WEEKLY_EVENT);
    },
    commit: async () => {
      if (!onlineAuthenticated && !isClientOffline()) return;
      try {
        for (let i = 0; i < savedItems.length; i += 400) {
          const chunk = savedItems.slice(i, i + 400);
          const batch = writeBatch(db);
          for (const item of chunk) {
            const clean = sanitizeForFirestore(prepareWeeklyScheduleForFirestore(item));
            batch.set(doc(db, 'weekly_schedules', item.id), clean, { merge: true });
          }
          await firestoreCommitOfflineSafe(batch.commit());
        }
        if (onlineAuthenticated) {
          void bumpSyncMetaSection('schedules').catch(() => {});
        }
      } catch (err) {
        if (!isFirestoreOfflineError(err)) {
          handleFirestoreError(err, OperationType.WRITE, 'weekly_schedules/batch');
        }
      }
    },
    rollback: (prev) => {
      for (const item of savedItems) {
        if (prev.deletedBefore.has(item.id)) addDeletedId(DELETED_WEEKLY_KEY, item.id);
      }
      saveOfflineWeeklySchedules(prev.items);
      dispatchScheduleEvent(WEEKLY_EVENT);
    },
    shouldPreserveOnError: (err) => isFirestoreOfflineError(err),
  });

  const head = savedItems[0];
  await appendScheduleRevision({
    academicYearId: head.academicYearId,
    scheduleKind: 'weekly',
    action: head.isPublished ? 'published' : 'updated',
    entityId: `batch_c${head.classId}_s${head.sectionId ?? 'all'}_${Date.now()}`,
    classId: head.classId,
    className: head.className,
    sectionId: head.sectionId,
    sectionName: head.sectionName,
    summary: params.summaryText,
    actor: params.actor,
  });

  if (params.notifyStudents && savedItems.some((s) => s.isPublished)) {
    const notifText = formatScheduleNotificationText({
      scheduleKind: 'weekly',
      action: 'updated',
      className: head.className,
      sectionName: head.sectionName,
    });
    await emitAppNotification(
      buildScheduleNotificationDraft({
        scheduleKind: 'weekly',
        action: 'updated',
        classId: head.classId,
        className: head.className,
        sectionId: head.sectionId,
        sectionName: head.sectionName,
        title: notifText.title,
        changeSummary: params.summaryText,
        actorName: params.actor.fullName,
      })
    );
  }

  return savedItems;
}

export async function saveExamScheduleBatch(params: {
  entries: Array<
    Omit<ExamScheduleEntry, 'id' | 'createdAt' | 'updatedAt' | 'updatedBy' | 'updatedByName'> & {
      id?: string;
      createdAt?: string;
    }
  >;
  actor: AdminUser;
  notifyStudents: boolean;
  summaryText: string;
}): Promise<ExamScheduleEntry[]> {
  if (params.entries.length === 0) return [];
  const now = new Date().toISOString();
  const usedIdsInBatch = new Set<string>();
  const savedItems: ExamScheduleEntry[] = params.entries.map((entry) => {
    const resolvedTitle =
      entry.examTitle.trim() ||
      EXAM_TYPE_LABELS[entry.examType as ExamScheduleTypeKey] ||
      'امتحان';
    let id = entry.id || '';
    if (!id) {
      let dupIndex = 0;
      do {
        id = buildExamScheduleEntryId({
          academicYearId: entry.academicYearId,
          examId: entry.examId ?? null,
          examTitle: resolvedTitle,
          classId: entry.classId,
          sectionId: entry.sectionId ?? null,
          subjectId: entry.subjectId,
          subdivisionKey: entry.subdivisionKey ?? null,
          duplicateIndex: dupIndex,
        });
        dupIndex += 1;
      } while (usedIdsInBatch.has(id));
    }
    usedIdsInBatch.add(id);
    return {
      ...entry,
      id,
      examTitle: resolvedTitle,
      isArchived: Boolean(entry.isArchived),
      ...(entry.examMaterial !== undefined
        ? { examMaterial: normalizeExamMaterialInput(entry.examMaterial) || null }
        : {}),
      updatedBy: params.actor.username,
      updatedByName: params.actor.fullName,
      createdAt: entry.createdAt || now,
      updatedAt: now,
    };
  });

  const onlineAuthenticated = await requireOnlineFirebaseAuthOrThrow('حفظ جدول الامتحانات');
  await executeOptimisticMutation({
    snapshotPrev: () => ({
      items: loadOfflineExamSchedules() ?? [],
      deletedBefore: readDeletedIds(DELETED_EXAMS_KEY),
    }),
    applyOptimistic: () => {
      for (const item of savedItems) {
        removeDeletedId(DELETED_EXAMS_KEY, item.id);
      }
      const savedById = new Map(savedItems.map((s) => [s.id, s]));
      const existing = loadOfflineExamSchedules() ?? [];
      saveOfflineExamSchedules(existing.filter((e) => !savedById.has(e.id)).concat(savedItems));
      dispatchScheduleEvent(EXAMS_EVENT);
    },
    commit: async () => {
      if (!onlineAuthenticated && !isClientOffline()) return;
      try {
        for (let i = 0; i < savedItems.length; i += 400) {
          const chunk = savedItems.slice(i, i + 400);
          const batch = writeBatch(db);
          for (const item of chunk) {
            const clean = sanitizeForFirestore(prepareExamScheduleForFirestore(item));
            batch.set(doc(db, 'exam_schedules', item.id), clean, { merge: true });
          }
          await firestoreCommitOfflineSafe(batch.commit());
        }
        if (onlineAuthenticated) {
          void bumpSyncMetaSection('schedules').catch(() => {});
        }
      } catch (err) {
        if (!isFirestoreOfflineError(err)) {
          handleFirestoreError(err, OperationType.WRITE, 'exam_schedules/batch');
        }
      }
    },
    rollback: (prev) => {
      for (const item of savedItems) {
        if (prev.deletedBefore.has(item.id)) addDeletedId(DELETED_EXAMS_KEY, item.id);
      }
      saveOfflineExamSchedules(prev.items);
      dispatchScheduleEvent(EXAMS_EVENT);
    },
    shouldPreserveOnError: (err) => isFirestoreOfflineError(err),
  });

  const head = savedItems[0];
  await appendScheduleRevision({
    academicYearId: head.academicYearId,
    scheduleKind: 'exam',
    action: head.isPublished ? 'published' : 'created',
    entityId: `exbatch_c${head.classId}_s${head.sectionId ?? 'all'}_${Date.now()}`,
    classId: head.classId,
    className: head.className,
    sectionId: head.sectionId,
    sectionName: head.sectionName,
    summary: params.summaryText,
    actor: params.actor,
  });

  if (params.notifyStudents && savedItems.some((s) => s.isPublished && !s.isArchived)) {
    const notifText = formatScheduleNotificationText({
      scheduleKind: 'exam',
      action: 'published',
      className: head.className,
      sectionName: head.sectionName,
      examTitle: head.examTitle,
    });
    await emitAppNotification(
      buildScheduleNotificationDraft({
        scheduleKind: 'exam',
        action: 'published',
        classId: head.classId,
        className: head.className,
        sectionId: head.sectionId,
        sectionName: head.sectionName,
        title: notifText.title,
        changeSummary: params.summaryText,
        actorName: params.actor.fullName,
      })
    );
  }

  return savedItems;
}

function matchesExamGroup(
  item: ExamScheduleEntry,
  group: {
    academicYearId: number;
    examId?: number | null;
    examTitle: string;
    classId: number;
    sectionId: number | null;
  }
): boolean {
  if (item.academicYearId !== group.academicYearId) return false;
  if (item.classId !== group.classId) return false;
  if (item.sectionId !== group.sectionId) return false;
  if (group.examId && item.examId) return item.examId === group.examId;
  return item.examTitle.trim() === group.examTitle.trim();
}

export async function publishExamScheduleGroup(params: {
  academicYearId: number;
  examId?: number | null;
  examTitle: string;
  classId: number;
  className: string;
  sectionId: number | null;
  sectionName: string | null;
  publishState: boolean;
  actor: AdminUser;
  notifyStudents: boolean;
}): Promise<number> {
  const existing = loadOfflineExamSchedules() ?? [];
  const now = new Date().toISOString();
  const changed: ExamScheduleEntry[] = [];

  const next = existing.map((item) => {
    if (item.isArchived || !matchesExamGroup(item, params)) return item;
    const updated: ExamScheduleEntry = {
      ...item,
      isPublished: params.publishState,
      updatedBy: params.actor.username,
      updatedByName: params.actor.fullName,
      updatedAt: now,
    };
    changed.push(updated);
    return updated;
  });

  if (changed.length === 0) return 0;

  const onlineAuthenticated = await requireOnlineFirebaseAuthOrThrow('نشر أو إخفاء جدول الامتحان');
  await executeOptimisticMutation({
    snapshotPrev: () => existing,
    applyOptimistic: () => {
      saveOfflineExamSchedules(next);
      dispatchScheduleEvent(EXAMS_EVENT);
    },
    commit: async () => {
      if (!onlineAuthenticated && !isClientOffline()) return;
      try {
        const batch = writeBatch(db);
        for (const item of changed) {
          const clean = sanitizeForFirestore(prepareExamScheduleForFirestore(item));
          batch.set(doc(db, 'exam_schedules', item.id), clean, { merge: true });
        }
        await firestoreCommitOfflineSafe(batch.commit());
        if (onlineAuthenticated) {
          void bumpSyncMetaSection('schedules').catch(() => {});
        }
      } catch (err) {
        if (!isFirestoreOfflineError(err)) {
          handleFirestoreError(err, OperationType.WRITE, `exam_schedules/publish_c${params.classId}`);
        }
      }
    },
    rollback: (prev) => {
      saveOfflineExamSchedules(prev);
      dispatchScheduleEvent(EXAMS_EVENT);
    },
    shouldPreserveOnError: (err) => isFirestoreOfflineError(err),
  });

  const scopeText = `${params.className}${params.sectionName ? ` - شعبة ${params.sectionName}` : ' - كل الشعب'}`;
  await appendScheduleRevision({
    academicYearId: params.academicYearId,
    scheduleKind: 'exam',
    action: params.publishState ? 'published' : 'unpublished',
    entityId: `exgrp_c${params.classId}_s${params.sectionId ?? 'all'}`,
    classId: params.classId,
    className: params.className,
    sectionId: params.sectionId,
    sectionName: params.sectionName,
    summary: params.publishState
      ? `نشر كامل جدول ${params.examTitle} (${changed.length} مواد) لـ ${scopeText}`
      : `إخفاء جدول ${params.examTitle} لـ ${scopeText} مؤقتاً`,
    actor: params.actor,
  });

  if (params.publishState && params.notifyStudents) {
    const notifText = formatScheduleNotificationText({
      scheduleKind: 'exam',
      action: 'published',
      className: params.className,
      sectionName: params.sectionName,
      examTitle: params.examTitle,
    });
    await emitAppNotification(
      buildScheduleNotificationDraft({
        scheduleKind: 'exam',
        action: 'published',
        classId: params.classId,
        className: params.className,
        sectionId: params.sectionId,
        sectionName: params.sectionName,
        title: notifText.title,
        changeSummary: notifText.summary,
        actorName: params.actor.fullName,
      })
    );
  }

  return changed.length;
}

export function subscribeToExamScheduleConfigs(
  onData: (items: ExamScheduleConfig[]) => void
): Unsubscribe {
  let disposed = false;
  let lastEmitted: ExamScheduleConfig[] | null = null;
  let unsubLive: Unsubscribe | null = null;

  const deliverIfChanged = (items: ExamScheduleConfig[]) => {
    if (disposed) return;
    if (lastEmitted && areValuesStructurallyEqual(lastEmitted, items)) return;
    lastEmitted = items;
    onData(items);
  };

  const emitLocal = () => {
    deliverIfChanged(loadOfflineExamScheduleConfigs() ?? []);
  };

  emitLocal();
  const onLocal = () => emitLocal();
  if (typeof window !== 'undefined') {
    window.addEventListener(EXAM_CONFIGS_EVENT, onLocal);
  }

  const syncLiveAttachment = (hasUser: boolean) => {
    if (disposed) return;
    if (!hasUser || isClientOffline()) {
      unsubLive?.();
      unsubLive = null;
      return;
    }
    if (unsubLive) return;
    unsubLive = realtimeListeners.subscribe<ExamScheduleConfig[]>({
      key: 'schedules:exam_configs',
      attach: ({ onData: pushRemote, onError }) =>
        onSnapshot(
          query(collection(db, 'exam_schedule_configs'), limit(150)),
          (snap) => {
            if (snap.metadata.fromCache && snap.empty) return;
            const list: ExamScheduleConfig[] = [];
            snap.forEach((d) => {
              list.push(d.data() as ExamScheduleConfig);
            });
            pushRemote(list);
          },
          (err) => onError(err)
        ),
      onData: (list) => {
        if (disposed) return;
        if (hasAnyStoredRoleSession()) {
          saveOfflineExamScheduleConfigs(list);
        }
        deliverIfChanged(list);
      },
      onError: () => {
        // keep cached configs
      },
    });
  };

  syncLiveAttachment(Boolean(auth.currentUser));
  const unsubAuth = onAuthStateChanged(auth, (u) => {
    syncLiveAttachment(Boolean(u));
  });

  return () => {
    disposed = true;
    if (typeof window !== 'undefined') {
      window.removeEventListener(EXAM_CONFIGS_EVENT, onLocal);
    }
    unsubAuth();
    unsubLive?.();
    unsubLive = null;
  };
}

export async function upsertExamScheduleInstructions(params: {
  academicYearId: number;
  examTitle?: string | null;
  instructions: string;
  actor: AdminUser;
}): Promise<ExamScheduleConfig> {
  if (params.actor.role !== 'owner') {
    throw new Error('إضافة وتعديل تعليمات جدول الامتحانات متاح للمدير فقط.');
  }

  const cleanTitle = (params.examTitle || '').trim().replace(/\s+/g, ' ');
  const scopeKey = normalizeExamInstructionsScopeKey(cleanTitle);
  const id = buildExamScheduleConfigId(params.academicYearId, cleanTitle);
  const now = new Date().toISOString();

  const saved: ExamScheduleConfig = {
    id,
    academicYearId: params.academicYearId,
    scopeKey,
    examTitle: scopeKey === 'default' ? null : cleanTitle,
    instructions: params.instructions.trim(),
    updatedBy: params.actor.username,
    updatedByName: params.actor.fullName,
    updatedAt: now,
  };

  const onlineAuthenticated = await requireOnlineFirebaseAuthOrThrow('حفظ تعليمات جدول الامتحان');
  if (onlineAuthenticated || isClientOffline()) {
    try {
      const clean = sanitizeForFirestore(prepareExamScheduleConfigForFirestore(saved));
      await firestoreCommitOfflineSafe(
        setDoc(doc(db, 'exam_schedule_configs', id), clean, { merge: true })
      );
      if (onlineAuthenticated) {
        await bumpSyncMetaSection('schedules');
      }
    } catch (err) {
      if (!isFirestoreOfflineError(err)) {
        handleFirestoreError(err, OperationType.WRITE, `exam_schedule_configs/${id}`);
      }
    }
  }

  const existing = loadOfflineExamScheduleConfigs() ?? [];
  saveOfflineExamScheduleConfigs(existing.filter((c) => c.id !== id).concat(saved));
  dispatchScheduleEvent(EXAM_CONFIGS_EVENT);

  await appendScheduleRevision({
    academicYearId: params.academicYearId,
    scheduleKind: 'exam',
    action: 'updated',
    entityId: id,
    classId: 0,
    className: scopeKey === 'default' ? 'التعليمات العامة للامتحانات' : cleanTitle,
    sectionId: null,
    sectionName: null,
    summary: `تحديث تعليمات جدول الامتحانات (${scopeKey === 'default' ? 'الافتراضية لجميع الامتحانات' : cleanTitle})`,
    actor: params.actor,
  });

  return saved;
}


export async function archiveExamScheduleGroup(params: {
  academicYearId: number;
  examId?: number | null;
  examTitle: string;
  classId: number;
  className: string;
  sectionId: number | null;
  sectionName: string | null;
  archiveState: boolean;
  actor: AdminUser;
}): Promise<number> {
  const existing = loadOfflineExamSchedules() ?? [];
  const now = new Date().toISOString();
  const changed: ExamScheduleEntry[] = [];

  const next = existing.map((item) => {
    if (!matchesExamGroup(item, params)) return item;
    const updated: ExamScheduleEntry = {
      ...item,
      isArchived: params.archiveState,
      ...(params.archiveState ? { isPublished: false } : {}),
      updatedBy: params.actor.username,
      updatedByName: params.actor.fullName,
      updatedAt: now,
    };
    changed.push(updated);
    return updated;
  });

  if (changed.length === 0) return 0;

  const onlineAuthenticated = await requireOnlineFirebaseAuthOrThrow('أرشفة أو استعادة جدول الامتحان');
  await executeOptimisticMutation({
    snapshotPrev: () => existing,
    applyOptimistic: () => {
      saveOfflineExamSchedules(next);
      dispatchScheduleEvent(EXAMS_EVENT);
    },
    commit: async () => {
      if (!onlineAuthenticated && !isClientOffline()) return;
      try {
        const batch = writeBatch(db);
        for (const item of changed) {
          const clean = sanitizeForFirestore(prepareExamScheduleForFirestore(item));
          batch.set(doc(db, 'exam_schedules', item.id), clean, { merge: true });
        }
        await firestoreCommitOfflineSafe(batch.commit());
        if (onlineAuthenticated) {
          void bumpSyncMetaSection('schedules').catch(() => {});
        }
      } catch (err) {
        if (!isFirestoreOfflineError(err)) {
          handleFirestoreError(err, OperationType.WRITE, `exam_schedules/archive_c${params.classId}`);
        }
      }
    },
    rollback: (prev) => {
      saveOfflineExamSchedules(prev);
      dispatchScheduleEvent(EXAMS_EVENT);
    },
    shouldPreserveOnError: (err) => isFirestoreOfflineError(err),
  });

  const scopeText = `${params.className}${params.sectionName ? ` - شعبة ${params.sectionName}` : ' - كل الشعب'}`;
  await appendScheduleRevision({
    academicYearId: params.academicYearId,
    scheduleKind: 'exam',
    action: params.archiveState ? 'archived' : 'restored',
    entityId: `exarch_c${params.classId}_s${params.sectionId ?? 'all'}`,
    classId: params.classId,
    className: params.className,
    sectionId: params.sectionId,
    sectionName: params.sectionName,
    summary: params.archiveState
      ? `أرشفة جدول ${params.examTitle} (${changed.length} مواد) لـ ${scopeText}`
      : `استعادة جدول ${params.examTitle} (${changed.length} مواد) من الأرشيف لـ ${scopeText}`,
    actor: params.actor,
  });

  return changed.length;
}

export async function updateExamScheduleGroupMaterials(params: {
  academicYearId: number;
  entries: ExamScheduleEntry[];
  materialsByEntryId: Record<string, string>;
  actor: AdminUser;
  notifyStudents?: boolean;
}): Promise<ExamScheduleEntry[]> {
  if (!canEditExamMaterial(params.actor.role)) {
    throw new Error('تحديد المادة الداخلة في الامتحان متاح للإدارة فقط.');
  }
  if (params.entries.length === 0) return [];

  const now = new Date().toISOString();
  const targetIds = new Set(params.entries.map((e) => e.id));
  const existing = loadOfflineExamSchedules() ?? [];
  const existingById = new Map(existing.map((e) => [e.id, e]));
  for (const item of params.entries) {
    if (!existingById.has(item.id)) {
      existingById.set(item.id, item);
    }
  }

  const changed: ExamScheduleEntry[] = [];
  for (const id of targetIds) {
    const base = existingById.get(id);
    if (!base) continue;
    const cleanMaterial = normalizeExamMaterialInput(params.materialsByEntryId[id]);
    const updated: ExamScheduleEntry = {
      ...base,
      examMaterial: cleanMaterial || null,
      updatedBy: params.actor.username,
      updatedByName: params.actor.fullName,
      updatedAt: now,
    };
    existingById.set(id, updated);
    changed.push(updated);
  }

  if (changed.length === 0) return [];

  const onlineAuthenticated = await requireOnlineFirebaseAuthOrThrow('حفظ المادة الداخلة في الامتحان');
  await executeOptimisticMutation({
    snapshotPrev: () => existing,
    applyOptimistic: () => {
      saveOfflineExamSchedules(Array.from(existingById.values()));
      dispatchScheduleEvent(EXAMS_EVENT);
    },
    commit: async () => {
      if (!onlineAuthenticated && !isClientOffline()) return;
      try {
        const batch = writeBatch(db);
        for (const item of changed) {
          const clean = sanitizeForFirestore(prepareExamScheduleForFirestore(item));
          batch.set(doc(db, 'exam_schedules', item.id), clean, { merge: true });
        }
        await firestoreCommitOfflineSafe(batch.commit());
        if (onlineAuthenticated) {
          void bumpSyncMetaSection('schedules').catch(() => {});
        }
      } catch (err) {
        if (!isFirestoreOfflineError(err)) {
          handleFirestoreError(err, OperationType.WRITE, 'exam_schedules/materials_batch');
        }
      }
    },
    rollback: (prev) => {
      saveOfflineExamSchedules(prev);
      dispatchScheduleEvent(EXAMS_EVENT);
    },
    shouldPreserveOnError: (err) => isFirestoreOfflineError(err),
  });

  const head = changed[0];
  const scopeText = `${head.className}${head.sectionName ? ` - شعبة ${head.sectionName}` : ' - كل الشعب'}`;
  await appendScheduleRevision({
    academicYearId: params.academicYearId,
    scheduleKind: 'exam',
    action: 'updated',
    entityId: `exmat_c${head.classId}_s${head.sectionId ?? 'all'}_${Date.now()}`,
    classId: head.classId,
    className: head.className,
    sectionId: head.sectionId,
    sectionName: head.sectionName,
    summary: `تحديد المادة الداخلة في ${head.examTitle} (${changed.length} مواد) لـ ${scopeText}`,
    actor: params.actor,
  });

  if (params.notifyStudents && changed.some((item) => item.isPublished && !item.isArchived)) {
    const definedCount = changed.filter((item) => Boolean(item.examMaterial)).length;
    await emitAppNotification(
      buildScheduleNotificationDraft({
        scheduleKind: 'exam',
        action: 'updated',
        classId: head.classId,
        className: head.className,
        sectionId: head.sectionId,
        sectionName: head.sectionName,
        title: `تحديث المادة الداخلة في ${head.examTitle}`,
        changeSummary:
          definedCount > 0
            ? `تم تحديد وتحديث المادة الداخلة في الامتحان (${definedCount} مواد) لـ ${scopeText}`
            : `تم تحديث جدول المادة الداخلة في ${head.examTitle} لـ ${scopeText}`,
        actorName: params.actor.fullName,
      })
    );
  }

  return changed;
}

