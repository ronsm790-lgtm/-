import {
  collection,
  doc,
  limit,
  onSnapshot,
  query,
  setDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import { sanitizeTargetIdSegment } from './announcementRules.ts';
import {
  classifyFirestoreError,
  requireFirebaseAuthForWrite,
} from '../core/portalCore.ts';
import {
  auth,
  db,
  firestoreCommitOfflineSafe,
  isClientOffline,
  isFirestoreOfflineError,
  resilientGetDoc,
  resilientGetDocs,
  uploadAnnouncementMediaFile,
} from './firebase.ts';
import {
  areValuesStructurallyEqual,
  executeOptimisticMutation,
  realtimeListeners,
} from './realtimeListenerManager.ts';
import {
  listStoredAdmins,
  loadSchoolStructure,
} from './firestoreStore.ts';
import {
  getSectionSyncCursor,
  setSectionSyncCursor,
} from './localDbCache.ts';
import {
  collectDeletedIdsSince,
  mergeDeltaRecords,
  shouldSyncSection,
} from './smartSyncEngine.ts';
import {
  bumpSyncMetaSection,
  fetchSyncMetaFromFirestore,
} from './syncMetaService.ts';
import {
  canReplyToPrivateInquiry,
  canUpdatePrivateInquiryStatus,
  canViewPrivateInquiry,
  classifyInquiryAttachmentKind,
  filterInquiryInboxForActor,
  getEligibleTeachersForStudent,
  MAX_INQUIRY_ATTACHMENT_BYTES,
  normalizeInquiryStatus,
  validateInquiryAttachment,
  validateNewPrivateInquiryInput,
  validateStaffDirectMessageInput,
  type InquiryActor,
} from './inquiryRules.ts';
import {
  GENERIC_NOTIFICATION_PLACEHOLDER_BODY,
  getGenericNotificationTitle,
} from './notificationRules.ts';
import { emitAppNotification } from './notificationsService.ts';
import {
  loadOfflinePrivateInquiries,
  loadOfflinePrivateInquiryMessages,
  loadOfflineWeeklySchedules,
  saveOfflinePrivateInquiries,
  saveOfflinePrivateInquiryMessages,
  saveOfflineWeeklySchedules,
} from './offlineCache.ts';
import { getStoredStudentSession } from './superAppService.ts';
import type {
  EligibleInquiryTeacher,
  PrivateInquiryAttachment,
  PrivateInquiryMessage,
  PrivateInquiryStatus,
  PrivateInquiryThread,
  WeeklyScheduleEntry,
} from '../types/school.ts';

const PRIVATE_INQUIRIES_EVENT = 'almuntadhar_private_inquiries_changed';

function dispatchInquiriesChanged(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(PRIVATE_INQUIRIES_EVENT));
  }
}

function resolveActor(actor?: InquiryActor): InquiryActor | null {
  if (actor) return actor;
  const session = getStoredStudentSession();
  if (!session) return null;
  return {
    kind: 'student',
    role: 'student',
    fullName: session.fullName,
    nationalId: session.nationalId,
    classId: session.classId,
    sectionId: session.sectionId,
  };
}

function normalizeThread(id: string, raw: Record<string, unknown>): PrivateInquiryThread {
  const studentFullName = String(raw.studentFullName || raw.studentName || 'طالب').trim();
  const teacherFullName = raw.teacherFullName || raw.teacherName
    ? String(raw.teacherFullName || raw.teacherName).trim()
    : null;
  const unreadByStudent = Boolean(raw.unreadByStudent ?? raw.unreadForStudent ?? false);
  const unreadByRecipient = Boolean(raw.unreadByRecipient ?? raw.unreadForRecipient ?? false);
  const lastRole = (raw.lastMessageSenderRole || raw.lastSenderRole || 'student') as PrivateInquiryThread['lastMessageSenderRole'];

  return {
    id: String(raw.id || id),
    recipientType: raw.recipientType === 'teacher' ? 'teacher' : 'administration',
    studentNationalId: String(raw.studentNationalId || ''),
    studentId: raw.studentId !== undefined && raw.studentId !== null ? Number(raw.studentId) : null,
    studentFullName,
    studentName: studentFullName,
    classId: Number(raw.classId || 0),
    className: String(raw.className || ''),
    sectionId: Number(raw.sectionId || 0),
    sectionName: String(raw.sectionName || ''),
    teacherUsername: raw.teacherUsername ? String(raw.teacherUsername) : null,
    teacherFullName,
    teacherName: teacherFullName,
    subjectId: raw.subjectId !== undefined && raw.subjectId !== null ? Number(raw.subjectId) : null,
    subjectName: raw.subjectName ? String(raw.subjectName) : null,
    title: String(raw.title || 'استفسار خاص'),
    status: normalizeInquiryStatus(raw.status ? String(raw.status) : 'new'),
    lastMessagePreview: String(raw.lastMessagePreview || ''),
    lastMessageSenderRole: lastRole,
    lastSenderRole: lastRole,
    unreadByStudent,
    unreadForStudent: unreadByStudent,
    unreadByRecipient,
    unreadForRecipient: unreadByRecipient,
    messagesCount: Number(raw.messagesCount || 1),
    createdAt: String(raw.createdAt || ''),
    updatedAt: String(raw.updatedAt || raw.createdAt || ''),
    answeredAt: raw.answeredAt ? String(raw.answeredAt) : null,
  };
}

function normalizeMessage(id: string, raw: Record<string, unknown>): PrivateInquiryMessage {
  return {
    id: String(raw.id || id),
    inquiryId: String(raw.inquiryId || ''),
    senderRole: (raw.senderRole ? String(raw.senderRole) : 'student') as PrivateInquiryMessage['senderRole'],
    senderKey: String(raw.senderKey || ''),
    senderName: String(raw.senderName || ''),
    text: String(raw.text || ''),
    attachment:
      raw.attachment && typeof raw.attachment === 'object'
        ? (raw.attachment as PrivateInquiryAttachment)
        : null,
    createdAt: String(raw.createdAt || ''),
  };
}

function mergeThreads(localList: PrivateInquiryThread[], remoteList: PrivateInquiryThread[]): PrivateInquiryThread[] {
  const byId = new Map<string, PrivateInquiryThread>();
  for (const t of localList) byId.set(t.id, t);
  for (const t of remoteList) {
    const prev = byId.get(t.id);
    if (!prev || String(t.updatedAt || t.createdAt) >= String(prev.updatedAt || prev.createdAt)) {
      byId.set(t.id, t);
    }
  }
  return Array.from(byId.values()).sort((a, b) =>
    String(b.updatedAt || b.createdAt).localeCompare(String(a.updatedAt || a.createdAt))
  );
}

function mergeMessages(localList: PrivateInquiryMessage[], remoteList: PrivateInquiryMessage[]): PrivateInquiryMessage[] {
  const byId = new Map<string, PrivateInquiryMessage>();
  for (const m of localList) byId.set(m.id, m);
  for (const m of remoteList) byId.set(m.id, m);
  return Array.from(byId.values()).sort((a, b) =>
    String(a.createdAt || '').localeCompare(String(b.createdAt || ''))
  );
}

export async function fetchEligibleInquiryTeachers(studentScope?: {
  classId: number;
  sectionId: number;
}): Promise<EligibleInquiryTeacher[]> {
  const session = getStoredStudentSession();
  const classId = Number(studentScope?.classId ?? session?.classId ?? 0);
  const sectionId = Number(studentScope?.sectionId ?? session?.sectionId ?? 0);
  if (!classId || !sectionId) return [];

  const offlineSchedules = loadOfflineWeeklySchedules() ?? [];
  let schedulesToUse: WeeklyScheduleEntry[] = offlineSchedules;

  if (!isClientOffline()) {
    const meta = await fetchSyncMetaFromFirestore().catch(() => null);
    const remoteUpdatedAt = meta?.sections?.schedules || '';
    const localCursor = getSectionSyncCursor('schedules', 'weekly_schedules');
    if (
      shouldSyncSection({
        remoteUpdatedAt,
        localCursor,
        hasLocalData: offlineSchedules.length > 0,
      })
    ) {
      const schedSnap = await resilientGetDocs(
        localCursor && offlineSchedules.length > 0
          ? query(collection(db, 'weekly_schedules'), where('updatedAt', '>', localCursor))
          : collection(db, 'weekly_schedules')
      ).catch(() => null);
      if (schedSnap) {
        const delta: WeeklyScheduleEntry[] = [];
        schedSnap.forEach((d) => {
          delta.push(d.data() as WeeklyScheduleEntry);
        });
        schedulesToUse = mergeDeltaRecords({
          localItems: offlineSchedules,
          deltaItems: delta,
          deletedIds: collectDeletedIdsSince(meta?.tombstones?.schedules, localCursor),
          getId: (w) => w.id,
        });
        saveOfflineWeeklySchedules(schedulesToUse);
        setSectionSyncCursor(
          'schedules',
          remoteUpdatedAt || new Date().toISOString(),
          'weekly_schedules'
        );
      }
    }
  }

  const [structure, admins] = await Promise.all([
    loadSchoolStructure().catch(() => null),
    listStoredAdmins().catch(() => []),
  ]);

  return getEligibleTeachersForStudent({
    student: { classId, sectionId },
    teachers: admins.map((a) => ({
      username: a.username,
      fullName: a.fullName,
      role: a.role,
      isActive: a.isActive,
      avatarUrl: a.avatarUrl ?? null,
      assignments: a.assignments ?? [],
    })),
    subjects: structure?.subjects ?? [],
    weeklySchedules: schedulesToUse,
    classes: structure?.classes ?? [],
    sections: structure?.sections ?? [],
  });
}

export async function uploadInquiryAttachment(file: File): Promise<PrivateInquiryAttachment> {
  const kind = classifyInquiryAttachmentKind(file.type || '', file.name);
  if (!kind) {
    throw new Error('المرفقات المسموحة في الاستفسارات هي الصور والمستندات فقط (PDF / Word / Excel).');
  }
  if (file.size > MAX_INQUIRY_ATTACHMENT_BYTES) {
    throw new Error('حجم المرفق يتجاوز الحد المسموح (12 ميجابايت).');
  }

  const uploaded = await uploadAnnouncementMediaFile({
    fileOrBlob: file,
    postId: `inquiry_${Date.now()}`,
    fileName: file.name,
    mimeType: file.type || 'application/octet-stream',
    kind,
  });

  const att: PrivateInquiryAttachment = {
    kind,
    url: uploaded.url,
    storagePath: uploaded.storagePath,
    fileName: file.name,
    mimeType: uploaded.mimeType,
    sizeBytes: uploaded.sizeBytes,
  };
  const check = validateInquiryAttachment(att);
  if (!check.valid) {
    throw new Error(check.error || 'تعذر التحقق من صلاحية المرفق.');
  }
  return att;
}

export async function fetchPrivateInquiries(actor?: InquiryActor): Promise<PrivateInquiryThread[]> {
  const resolvedActor = resolveActor(actor);
  const local = loadOfflinePrivateInquiries();
  if (!resolvedActor) return [];

  const actorScopeSuffix =
    resolvedActor.kind === 'student'
      ? `inq_student_${resolvedActor.nationalId || 'anon'}`
      : resolvedActor.kind === 'teacher'
        ? `inq_teacher_${resolvedActor.username || 'anon'}`
        : 'inq_management';

  if (isClientOffline()) {
    return filterInquiryInboxForActor(resolvedActor, local);
  }

  let remote: PrivateInquiryThread[] = [];
  try {
    const meta = await fetchSyncMetaFromFirestore().catch(() => null);
    const remoteUpdatedAt = meta?.sections?.inquiries || '';
    const localCursor = getSectionSyncCursor('inquiries', actorScopeSuffix);
    const hasCachedForActor = local.length > 0 && Boolean(localCursor);

    if (
      !shouldSyncSection({
        remoteUpdatedAt,
        localCursor,
        hasLocalData: hasCachedForActor,
      })
    ) {
      return filterInquiryInboxForActor(resolvedActor, local);
    }

    let snap = null;
    if (resolvedActor.kind === 'student' && resolvedActor.nationalId) {
      snap = await resilientGetDocs(
        query(
          collection(db, 'private_inquiries'),
          where('studentNationalId', '==', String(resolvedActor.nationalId).trim())
        )
      ).catch(() => null);
    } else if (resolvedActor.kind === 'management') {
      snap = await resilientGetDocs(
        query(collection(db, 'private_inquiries'), where('recipientType', '==', 'administration'))
      ).catch(() => null);
    } else if (resolvedActor.kind === 'teacher' && resolvedActor.username) {
      snap = await resilientGetDocs(
        query(
          collection(db, 'private_inquiries'),
          where('recipientType', '==', 'teacher'),
          where('teacherUsername', '==', resolvedActor.username)
        )
      ).catch(() => null);
    }

    if (snap) {
      const list: PrivateInquiryThread[] = [];
      snap.forEach((d) => {
        list.push(normalizeThread(d.id, d.data() as Record<string, unknown>));
      });
      remote = list;
      setSectionSyncCursor('inquiries', remoteUpdatedAt || new Date().toISOString(), actorScopeSuffix);
    }
  } catch {
    // offline fallback already loaded
  }

  const merged = mergeThreads(local, remote);
  saveOfflinePrivateInquiries(merged);

  return filterInquiryInboxForActor(resolvedActor, merged);
}

export function subscribeToStudentInquiries(
  actor: InquiryActor,
  onThreads: (threads: PrivateInquiryThread[]) => void
): Unsubscribe {
  let disposed = false;
  let lastEmitted: PrivateInquiryThread[] | null = null;

  const deliverIfChanged = (threads: PrivateInquiryThread[]) => {
    if (disposed) return;
    if (lastEmitted && areValuesStructurallyEqual(lastEmitted, threads)) return;
    lastEmitted = threads;
    onThreads(threads);
  };

  const emitLocal = () => {
    const local = loadOfflinePrivateInquiries();
    deliverIfChanged(filterInquiryInboxForActor(actor, local));
  };

  emitLocal();
  const onChanged = () => emitLocal();
  if (typeof window !== 'undefined') {
    window.addEventListener(PRIVATE_INQUIRIES_EVENT, onChanged);
  }

  const cleanId = actor.kind === 'student' ? String(actor.nationalId || '').trim() : '';
  const canAttachLive = !isClientOffline() && Boolean(auth.currentUser) && Boolean(cleanId);
  const unsubLive = realtimeListeners.subscribe<PrivateInquiryThread[]>({
    key: `inquiries:student:${cleanId || 'anon'}`,
    enabled: canAttachLive,
    attach: ({ onData, onError }) =>
      onSnapshot(
        query(
          collection(db, 'private_inquiries'),
          where('studentNationalId', '==', cleanId),
          limit(100)
        ),
        (snap) => {
          if (snap.metadata.fromCache && snap.empty) return;
          const remote: PrivateInquiryThread[] = [];
          snap.forEach((d) => {
            remote.push(normalizeThread(d.id, d.data() as Record<string, unknown>));
          });
          onData(remote);
        },
        (err) => onError(err)
      ),
    onData: (remote) => {
      if (disposed) return;
      const merged = mergeThreads(loadOfflinePrivateInquiries(), remote);
      saveOfflinePrivateInquiries(merged);
      deliverIfChanged(filterInquiryInboxForActor(actor, merged));
    },
    onError: () => {
      // keep cached data on transient snapshot error
    },
  });

  return () => {
    disposed = true;
    if (typeof window !== 'undefined') {
      window.removeEventListener(PRIVATE_INQUIRIES_EVENT, onChanged);
    }
    unsubLive();
  };
}

export function subscribeToStaffInquiries(
  actor: InquiryActor,
  onThreads: (threads: PrivateInquiryThread[]) => void
): Unsubscribe {
  let disposed = false;
  let lastEmitted: PrivateInquiryThread[] | null = null;

  const deliverIfChanged = (threads: PrivateInquiryThread[]) => {
    if (disposed) return;
    if (lastEmitted && areValuesStructurallyEqual(lastEmitted, threads)) return;
    lastEmitted = threads;
    onThreads(threads);
  };

  const emitLocal = () => {
    const local = loadOfflinePrivateInquiries();
    deliverIfChanged(filterInquiryInboxForActor(actor, local));
  };

  emitLocal();
  const onChanged = () => emitLocal();
  if (typeof window !== 'undefined') {
    window.addEventListener(PRIVATE_INQUIRIES_EVENT, onChanged);
  }

  const isMgmt = actor.kind === 'management';
  const teacherUsername = actor.kind === 'teacher' ? String(actor.username || '').trim() : '';
  const canAttachLive =
    !isClientOffline() &&
    Boolean(auth.currentUser) &&
    (isMgmt || Boolean(teacherUsername));
  const channelKey = isMgmt
    ? 'inquiries:staff:admin'
    : `inquiries:staff:teacher:${teacherUsername || 'anon'}`;

  const unsubLive = realtimeListeners.subscribe<PrivateInquiryThread[]>({
    key: channelKey,
    enabled: canAttachLive,
    attach: ({ onData, onError }) => {
      const q = isMgmt
        ? query(
            collection(db, 'private_inquiries'),
            where('recipientType', '==', 'administration'),
            limit(100)
          )
        : query(
            collection(db, 'private_inquiries'),
            where('teacherUsername', '==', teacherUsername),
            limit(100)
          );
      return onSnapshot(
        q,
        (snap) => {
          if (snap.metadata.fromCache && snap.empty) return;
          const remote: PrivateInquiryThread[] = [];
          snap.forEach((d) => {
            remote.push(normalizeThread(d.id, d.data() as Record<string, unknown>));
          });
          onData(remote);
        },
        (err) => onError(err)
      );
    },
    onData: (remote) => {
      if (disposed) return;
      const merged = mergeThreads(loadOfflinePrivateInquiries(), remote);
      saveOfflinePrivateInquiries(merged);
      deliverIfChanged(filterInquiryInboxForActor(actor, merged));
    },
    onError: () => {
      // keep cached data cleanly
    },
  });

  return () => {
    disposed = true;
    if (typeof window !== 'undefined') {
      window.removeEventListener(PRIVATE_INQUIRIES_EVENT, onChanged);
    }
    unsubLive();
  };
}

export function subscribeToInquiryMessages(
  inquiryId: string,
  onMessages: (messages: PrivateInquiryMessage[]) => void
): Unsubscribe {
  let disposed = false;
  let lastEmitted: PrivateInquiryMessage[] | null = null;

  const deliverIfChanged = (msgs: PrivateInquiryMessage[]) => {
    if (disposed) return;
    if (lastEmitted && areValuesStructurallyEqual(lastEmitted, msgs)) return;
    lastEmitted = msgs;
    onMessages(msgs);
  };

  const emitLocal = () => {
    deliverIfChanged(loadOfflinePrivateInquiryMessages(inquiryId));
  };

  emitLocal();
  const onChanged = () => emitLocal();
  if (typeof window !== 'undefined') {
    window.addEventListener(PRIVATE_INQUIRIES_EVENT, onChanged);
  }

  const canAttachLive = !isClientOffline() && Boolean(auth.currentUser) && Boolean(inquiryId);
  const unsubLive = realtimeListeners.subscribe<PrivateInquiryMessage[]>({
    key: `inquiries:messages:${inquiryId || 'none'}`,
    enabled: canAttachLive,
    attach: ({ onData, onError }) =>
      onSnapshot(
        query(
          collection(db, 'private_inquiry_messages'),
          where('inquiryId', '==', inquiryId),
          limit(200)
        ),
        (snap) => {
          if (snap.metadata.fromCache && snap.empty) return;
          const remote: PrivateInquiryMessage[] = [];
          snap.forEach((d) => {
            remote.push(normalizeMessage(d.id, d.data() as Record<string, unknown>));
          });
          onData(remote);
        },
        (err) => onError(err)
      ),
    onData: (remote) => {
      if (disposed) return;
      const merged = mergeMessages(loadOfflinePrivateInquiryMessages(inquiryId), remote);
      saveOfflinePrivateInquiryMessages(inquiryId, merged);
      deliverIfChanged(merged);
    },
    onError: () => {
      // non-blocking fallback
    },
  });

  return () => {
    disposed = true;
    if (typeof window !== 'undefined') {
      window.removeEventListener(PRIVATE_INQUIRIES_EVENT, onChanged);
    }
    unsubLive();
  };
}

export async function fetchPrivateInquiryThread(
  inquiryId: string,
  actorOrMarkRead?: InquiryActor | boolean,
  markReadArg?: boolean
): Promise<{ inquiry: PrivateInquiryThread; messages: PrivateInquiryMessage[] }> {
  const actor = typeof actorOrMarkRead === 'object' ? actorOrMarkRead : undefined;
  const markRead =
    typeof actorOrMarkRead === 'boolean' ? actorOrMarkRead : Boolean(markReadArg);
  const resolvedActor = resolveActor(actor);

  const localThreads = loadOfflinePrivateInquiries();
  let thread = localThreads.find((t) => t.id === inquiryId) ?? null;

  try {
    const snap = await resilientGetDoc(doc(db, 'private_inquiries', inquiryId)).catch(() => null);
    if (snap?.exists()) {
      thread = normalizeThread(snap.id, snap.data() as Record<string, unknown>);
    }
  } catch {
    // fallback to local
  }

  if (!thread) {
    throw new Error('لم يتم العثور على الاستفسار المطلوب.');
  }
  if (resolvedActor && !canViewPrivateInquiry(resolvedActor, thread)) {
    throw new Error('لا تملك صلاحية الوصول إلى هذه المحادثة الخاصة.');
  }

  const localMsgs = loadOfflinePrivateInquiryMessages(inquiryId);
  let remoteMsgs: PrivateInquiryMessage[] = [];
  try {
    const msgSnap = await resilientGetDocs(
      query(collection(db, 'private_inquiry_messages'), where('inquiryId', '==', inquiryId))
    ).catch(() => null);
    if (msgSnap) {
      const list: PrivateInquiryMessage[] = [];
      msgSnap.forEach((d) => {
        list.push(normalizeMessage(d.id, d.data() as Record<string, unknown>));
      });
      remoteMsgs = list;
    }
  } catch {
    // fallback to local messages
  }

  const mergedMessages = mergeMessages(localMsgs, remoteMsgs);
  saveOfflinePrivateInquiryMessages(inquiryId, mergedMessages);

  if (markRead && resolvedActor) {
    const shouldClearStudent = resolvedActor.kind === 'student' && thread.unreadByStudent;
    const shouldClearStaff = resolvedActor.kind !== 'student' && thread.unreadByRecipient;
    if (shouldClearStudent || shouldClearStaff) {
      const updatedThread: PrivateInquiryThread = {
        ...thread,
        unreadByStudent: shouldClearStudent ? false : thread.unreadByStudent,
        unreadForStudent: shouldClearStudent ? false : thread.unreadForStudent,
        unreadByRecipient: shouldClearStaff ? false : thread.unreadByRecipient,
        unreadForRecipient: shouldClearStaff ? false : thread.unreadForRecipient,
      };
      thread = updatedThread;
      saveOfflinePrivateInquiries(mergeThreads(localThreads, [updatedThread]));
      void firestoreCommitOfflineSafe(
        setDoc(
          doc(db, 'private_inquiries', inquiryId),
          {
            unreadByStudent: updatedThread.unreadByStudent,
            unreadForStudent: updatedThread.unreadByStudent,
            unreadByRecipient: updatedThread.unreadByRecipient,
            unreadForRecipient: updatedThread.unreadByRecipient,
          },
          { merge: true }
        )
      ).catch(() => {});
      dispatchInquiriesChanged();
    }
  }

  return {
    inquiry: thread,
    messages: mergedMessages,
  };
}

export async function createPrivateInquiry(params: {
  actor?: InquiryActor;
  studentClassName?: string;
  studentSectionName?: string;
  studentId?: number | null;
  recipientType: 'administration' | 'teacher';
  teacherUsername?: string | null;
  subjectId?: number | null;
  title: string;
  text: string;
  attachment?: PrivateInquiryAttachment | null;
}): Promise<{ inquiry: PrivateInquiryThread; message: PrivateInquiryMessage }> {
  const authGuard = await requireFirebaseAuthForWrite('إرسال الاستفسار');
  if (!authGuard.ok) {
    throw new Error(authGuard.message);
  }
  const session = getStoredStudentSession();
  const actor = resolveActor(params.actor);
  if (!actor || actor.kind !== 'student' || !actor.nationalId) {
    throw new Error('إنشاء الاستفسارات الجديدة متاح لحساب الطالب فقط.');
  }

  const classId = Number(actor.classId ?? session?.classId ?? 0);
  const sectionId = Number(actor.sectionId ?? session?.sectionId ?? 0);
  const eligibleTeachers =
    params.recipientType === 'teacher'
      ? await fetchEligibleInquiryTeachers({ classId, sectionId })
      : undefined;

  const check = validateNewPrivateInquiryInput({
    recipientType: params.recipientType,
    teacherUsername: params.teacherUsername,
    subjectId: params.subjectId,
    title: params.title,
    messageText: params.text,
    attachment: params.attachment,
    eligibleTeachers,
  });
  if (!check.valid) {
    throw new Error(check.error || 'تعذر التحقق من بيانات الاستفسار.');
  }

  const matchedTeacher =
    params.recipientType === 'teacher' && eligibleTeachers
      ? eligibleTeachers.find(
          (t) =>
            sanitizeTargetIdSegment(t.teacherUsername) ===
              sanitizeTargetIdSegment(params.teacherUsername || '') &&
            (!params.subjectId || Number(t.subjectId) === Number(params.subjectId))
        )
      : undefined;

  const now = new Date().toISOString();
  const inquiryId = `inq_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const msgId = `imsg_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const className = String(params.studentClassName || session?.className || '');
  const sectionName = String(params.studentSectionName || session?.sectionName || '');
  const preview = check.cleanText
    ? check.cleanText.slice(0, 120)
    : `مرفق: ${params.attachment?.fileName || 'ملف'}`;

  const thread: PrivateInquiryThread = {
    id: inquiryId,
    recipientType: params.recipientType,
    studentNationalId: String(actor.nationalId).trim(),
    studentId: params.studentId ?? session?.studentId ?? null,
    studentFullName: actor.fullName,
    studentName: actor.fullName,
    classId,
    className,
    sectionId,
    sectionName,
    teacherUsername: matchedTeacher ? matchedTeacher.teacherUsername : null,
    teacherFullName: matchedTeacher ? matchedTeacher.teacherFullName : null,
    teacherName: matchedTeacher ? matchedTeacher.teacherFullName : null,
    subjectId: matchedTeacher ? matchedTeacher.subjectId : null,
    subjectName: matchedTeacher ? matchedTeacher.subjectName : null,
    title: check.cleanTitle,
    status: 'new',
    lastMessagePreview: preview,
    lastMessageSenderRole: 'student',
    lastSenderRole: 'student',
    unreadByStudent: false,
    unreadForStudent: false,
    unreadByRecipient: true,
    unreadForRecipient: true,
    messagesCount: 1,
    createdAt: now,
    updatedAt: now,
    answeredAt: null,
  };

  const firstMessage: PrivateInquiryMessage = {
    id: msgId,
    inquiryId,
    senderRole: 'student',
    senderKey: String(actor.nationalId).trim(),
    senderName: actor.fullName,
    text: check.cleanText,
    attachment: params.attachment ?? null,
    createdAt: now,
  };

  try {
    await executeOptimisticMutation({
      snapshotPrev: () => ({
        threads: loadOfflinePrivateInquiries(),
        messages: loadOfflinePrivateInquiryMessages(inquiryId),
      }),
      applyOptimistic: () => {
        saveOfflinePrivateInquiries([thread, ...loadOfflinePrivateInquiries()]);
        saveOfflinePrivateInquiryMessages(inquiryId, [firstMessage]);
        dispatchInquiriesChanged();
      },
      commit: async () => {
        await Promise.all([
          firestoreCommitOfflineSafe(setDoc(doc(db, 'private_inquiries', inquiryId), thread)),
          firestoreCommitOfflineSafe(setDoc(doc(db, 'private_inquiry_messages', msgId), firstMessage)),
        ]);
      },
      rollback: (prev) => {
        saveOfflinePrivateInquiries(prev.threads);
        saveOfflinePrivateInquiryMessages(inquiryId, prev.messages);
        dispatchInquiriesChanged();
      },
      shouldPreserveOnError: (err) => isFirestoreOfflineError(err),
    });
  } catch (err) {
    const classified = classifyFirestoreError(err, 'private_inquiries');
    throw new Error(classified.userMessage);
  }
  void bumpSyncMetaSection('inquiries').catch(() => {});

  void (async () => {
    try {
      if (params.recipientType === 'administration') {
        await emitAppNotification({
          recipientKey: 'admin',
          recipientRole: 'admin',
          targetKeys: ['admin'],
          category: 'inquiry_new',
          title: getGenericNotificationTitle({ category: 'inquiry_new', navigationTarget: 'inquiries' }),
          body: GENERIC_NOTIFICATION_PLACEHOLDER_BODY,
          isRead: false,
          navigationTarget: 'inquiries',
          navigationMeta: { inquiryId },
          createdBy: actor.fullName,
        });
      } else if (matchedTeacher?.teacherUsername) {
        await emitAppNotification({
          recipientKey: matchedTeacher.teacherUsername,
          recipientRole: 'teacher',
          targetKeys: [`teacher:${matchedTeacher.teacherUsername}`],
          category: 'inquiry_new',
          title: getGenericNotificationTitle({ category: 'inquiry_new', navigationTarget: 'inquiries' }),
          body: GENERIC_NOTIFICATION_PLACEHOLDER_BODY,
          isRead: false,
          navigationTarget: 'inquiries',
          navigationMeta: { inquiryId },
          createdBy: actor.fullName,
        });
      }
    } catch {
      // non-blocking notification
    }
  })();

  return { inquiry: thread, message: firstMessage };
}

export async function createStaffPrivateInquiryToStudent(params: {
  actor: InquiryActor;
  studentId?: number | null;
  studentNationalId: string;
  studentFullName: string;
  classId: number;
  className: string;
  sectionId: number;
  sectionName: string;
  subjectId?: number | null;
  subjectName?: string | null;
  title: string;
  text: string;
  attachment?: PrivateInquiryAttachment | null;
}): Promise<{ inquiry: PrivateInquiryThread; message: PrivateInquiryMessage }> {
  const authGuard = await requireFirebaseAuthForWrite('إرسال الرسالة الخاصة');
  if (!authGuard.ok) {
    throw new Error(authGuard.message);
  }
  const actor = params.actor;
  if (!actor || actor.kind === 'student') {
    throw new Error('إرسال رسالة خاصة مباشرة إلى الطالب متاح لإدارة المدرسة والمدرسين فقط.');
  }

  const check = validateStaffDirectMessageInput({
    studentNationalId: params.studentNationalId,
    title: params.title,
    messageText: params.text,
    attachment: params.attachment,
  });
  if (!check.valid) {
    throw new Error(check.error || 'تعذر التحقق من بيانات الرسالة الخاصة.');
  }

  const recipientType: 'administration' | 'teacher' =
    actor.kind === 'teacher' ? 'teacher' : 'administration';
  const senderKey = String(actor.username || actor.role || 'admin').trim();
  const now = new Date().toISOString();
  const inquiryId = `inq_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const msgId = `imsg_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const preview = check.cleanText
    ? check.cleanText.slice(0, 120)
    : `مرفق: ${params.attachment?.fileName || 'ملف'}`;
  const cleanNationalId = String(params.studentNationalId || '').trim();

  const thread: PrivateInquiryThread = {
    id: inquiryId,
    recipientType,
    studentNationalId: cleanNationalId,
    studentId: params.studentId ?? null,
    studentFullName: String(params.studentFullName || 'طالب').trim(),
    studentName: String(params.studentFullName || 'طالب').trim(),
    classId: Number(params.classId || 0),
    className: String(params.className || ''),
    sectionId: Number(params.sectionId || 0),
    sectionName: String(params.sectionName || ''),
    teacherUsername: recipientType === 'teacher' ? actor.username || null : null,
    teacherFullName: recipientType === 'teacher' ? actor.fullName : null,
    teacherName: recipientType === 'teacher' ? actor.fullName : null,
    subjectId: recipientType === 'teacher' ? (params.subjectId ?? null) : null,
    subjectName: recipientType === 'teacher' ? (params.subjectName ?? null) : null,
    title: check.cleanTitle,
    status: 'in_progress',
    lastMessagePreview: preview,
    lastMessageSenderRole: recipientType,
    lastSenderRole: recipientType,
    unreadByStudent: true,
    unreadForStudent: true,
    unreadByRecipient: false,
    unreadForRecipient: false,
    messagesCount: 1,
    createdAt: now,
    updatedAt: now,
    answeredAt: null,
  };

  const firstMessage: PrivateInquiryMessage = {
    id: msgId,
    inquiryId,
    senderRole: recipientType,
    senderKey,
    senderName: actor.fullName,
    text: check.cleanText,
    attachment: params.attachment ?? null,
    createdAt: now,
  };

  try {
    await executeOptimisticMutation({
      snapshotPrev: () => ({
        threads: loadOfflinePrivateInquiries(),
        messages: loadOfflinePrivateInquiryMessages(inquiryId),
      }),
      applyOptimistic: () => {
        saveOfflinePrivateInquiries([thread, ...loadOfflinePrivateInquiries()]);
        saveOfflinePrivateInquiryMessages(inquiryId, [firstMessage]);
        dispatchInquiriesChanged();
      },
      commit: async () => {
        await Promise.all([
          firestoreCommitOfflineSafe(setDoc(doc(db, 'private_inquiries', inquiryId), thread)),
          firestoreCommitOfflineSafe(setDoc(doc(db, 'private_inquiry_messages', msgId), firstMessage)),
        ]);
      },
      rollback: (prev) => {
        saveOfflinePrivateInquiries(prev.threads);
        saveOfflinePrivateInquiryMessages(inquiryId, prev.messages);
        dispatchInquiriesChanged();
      },
      shouldPreserveOnError: (err) => isFirestoreOfflineError(err),
    });
  } catch (err) {
    const classified = classifyFirestoreError(err, 'private_inquiries');
    throw new Error(classified.userMessage);
  }
  void bumpSyncMetaSection('inquiries').catch(() => {});

  void emitAppNotification({
    recipientKey: cleanNationalId,
    recipientRole: 'student',
    targetKeys: [`student:${cleanNationalId}`],
    category: 'inquiry_reply',
    title: getGenericNotificationTitle({ category: 'inquiry_reply', navigationTarget: 'inquiries' }),
    body: GENERIC_NOTIFICATION_PLACEHOLDER_BODY,
    isRead: false,
    navigationTarget: 'inquiries',
    navigationMeta: { inquiryId },
    createdBy: actor.fullName,
  }).catch(() => {});

  return { inquiry: thread, message: firstMessage };
}

export async function sendPrivateInquiryMessage(
  inquiryId: string,
  params: {
    actor?: InquiryActor;
    text: string;
    attachment?: PrivateInquiryAttachment | null;
    status?: PrivateInquiryStatus;
  }
): Promise<{ inquiry: PrivateInquiryThread; message: PrivateInquiryMessage }> {
  const authGuard = await requireFirebaseAuthForWrite('إرسال الرد');
  if (!authGuard.ok) {
    throw new Error(authGuard.message);
  }
  const actor = resolveActor(params.actor);
  if (!actor) {
    throw new Error('يرجى تسجيل الدخول لإرسال الرد.');
  }

  const { inquiry: existingThread, messages: existingMessages } =
    await fetchPrivateInquiryThread(inquiryId, actor, false);

  if (!canReplyToPrivateInquiry(actor, existingThread)) {
    throw new Error('لا تملك صلاحية الرد على هذه المحادثة.');
  }

  const cleanText = String(params.text || '').trim();
  const attachment = params.attachment ?? null;
  if (!cleanText && !attachment) {
    throw new Error('يرجى كتابة نص الرسالة أو إرفاق ملف.');
  }
  const attCheck = validateInquiryAttachment(attachment);
  if (!attCheck.valid) {
    throw new Error(attCheck.error || 'المرفق غير صالح.');
  }

  const now = new Date().toISOString();
  const msgId = `imsg_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const senderRole: PrivateInquiryMessage['senderRole'] =
    actor.kind === 'student'
      ? 'student'
      : actor.kind === 'teacher'
        ? 'teacher'
        : 'administration';
  const senderKey =
    actor.kind === 'student'
      ? String(actor.nationalId || '')
      : String(actor.username || actor.role);

  const newMessage: PrivateInquiryMessage = {
    id: msgId,
    inquiryId,
    senderRole,
    senderKey,
    senderName: actor.fullName,
    text: cleanText,
    attachment,
    createdAt: now,
  };

  const nextStatus: PrivateInquiryStatus =
    params.status ??
    (actor.kind === 'student'
      ? existingThread.status === 'answered'
        ? 'in_progress'
        : existingThread.status
      : 'answered');

  const preview = cleanText
    ? cleanText.slice(0, 120)
    : `مرفق: ${attachment?.fileName || 'ملف'}`;

  const updatedThread: PrivateInquiryThread = {
    ...existingThread,
    status: nextStatus,
    lastMessagePreview: preview,
    lastMessageSenderRole: senderRole,
    lastSenderRole: senderRole,
    unreadByStudent: actor.kind !== 'student',
    unreadForStudent: actor.kind !== 'student',
    unreadByRecipient: actor.kind === 'student',
    unreadForRecipient: actor.kind === 'student',
    messagesCount: existingMessages.length + 1,
    updatedAt: now,
    answeredAt: actor.kind !== 'student' ? now : existingThread.answeredAt ?? null,
  };

  const nextMessages = [...existingMessages, newMessage];
  try {
    await executeOptimisticMutation({
      snapshotPrev: () => ({
        threads: loadOfflinePrivateInquiries(),
        messages: loadOfflinePrivateInquiryMessages(inquiryId),
      }),
      applyOptimistic: () => {
        saveOfflinePrivateInquiryMessages(inquiryId, nextMessages);
        saveOfflinePrivateInquiries(mergeThreads(loadOfflinePrivateInquiries(), [updatedThread]));
        dispatchInquiriesChanged();
      },
      commit: async () => {
        await Promise.all([
          firestoreCommitOfflineSafe(setDoc(doc(db, 'private_inquiry_messages', msgId), newMessage)),
          firestoreCommitOfflineSafe(
            setDoc(doc(db, 'private_inquiries', inquiryId), updatedThread, { merge: true })
          ),
        ]);
      },
      rollback: (prev) => {
        saveOfflinePrivateInquiries(prev.threads);
        saveOfflinePrivateInquiryMessages(inquiryId, prev.messages);
        dispatchInquiriesChanged();
      },
      shouldPreserveOnError: (err) => isFirestoreOfflineError(err),
    });
  } catch (err) {
    const classified = classifyFirestoreError(err, 'private_inquiry_messages');
    throw new Error(classified.userMessage);
  }
  void bumpSyncMetaSection('inquiries').catch(() => {});

  void (async () => {
    try {
      if (actor.kind !== 'student' && existingThread.studentNationalId) {
        await emitAppNotification({
          recipientKey: existingThread.studentNationalId,
          recipientRole: 'student',
          targetKeys: [`student:${existingThread.studentNationalId}`],
          category: 'inquiry_reply',
          title: getGenericNotificationTitle({ category: 'inquiry_reply', navigationTarget: 'inquiries' }),
          body: GENERIC_NOTIFICATION_PLACEHOLDER_BODY,
          isRead: false,
          navigationTarget: 'inquiries',
          navigationMeta: { inquiryId },
          createdBy: actor.fullName,
        });
      } else if (actor.kind === 'student') {
        if (existingThread.recipientType === 'administration') {
          await emitAppNotification({
            recipientKey: 'admin',
            recipientRole: 'admin',
            targetKeys: ['admin'],
            category: 'inquiry_new',
            title: getGenericNotificationTitle({ category: 'inquiry_new', navigationTarget: 'inquiries' }),
            body: GENERIC_NOTIFICATION_PLACEHOLDER_BODY,
            isRead: false,
            navigationTarget: 'inquiries',
            navigationMeta: { inquiryId },
            createdBy: actor.fullName,
          });
        } else if (existingThread.teacherUsername) {
          await emitAppNotification({
            recipientKey: existingThread.teacherUsername,
            recipientRole: 'teacher',
            targetKeys: [`teacher:${existingThread.teacherUsername}`],
            category: 'inquiry_new',
            title: getGenericNotificationTitle({ category: 'inquiry_new', navigationTarget: 'inquiries' }),
            body: GENERIC_NOTIFICATION_PLACEHOLDER_BODY,
            isRead: false,
            navigationTarget: 'inquiries',
            navigationMeta: { inquiryId },
            createdBy: actor.fullName,
          });
        }
      }
    } catch {
      // non-blocking notification
    }
  })();

  return { inquiry: updatedThread, message: newMessage };
}

export async function updatePrivateInquiryStatus(
  inquiryId: string,
  status: PrivateInquiryStatus,
  actor?: InquiryActor
): Promise<PrivateInquiryThread> {
  const resolvedActor = resolveActor(actor);
  const { inquiry: existingThread } = await fetchPrivateInquiryThread(inquiryId, resolvedActor ?? undefined, false);

  if (resolvedActor && !canUpdatePrivateInquiryStatus(resolvedActor, existingThread)) {
    throw new Error('لا تملك صلاحية تعديل حالة هذا الاستفسار.');
  }

  const now = new Date().toISOString();
  const nextStatus = normalizeInquiryStatus(status);
  const updatedThread: PrivateInquiryThread = {
    ...existingThread,
    status: nextStatus,
    updatedAt: now,
    answeredAt: nextStatus === 'answered' ? now : existingThread.answeredAt ?? null,
  };

  saveOfflinePrivateInquiries(mergeThreads(loadOfflinePrivateInquiries(), [updatedThread]));
  dispatchInquiriesChanged();

  await firestoreCommitOfflineSafe(
    setDoc(
      doc(db, 'private_inquiries', inquiryId),
      {
        status: nextStatus,
        updatedAt: now,
        answeredAt: updatedThread.answeredAt,
      },
      { merge: true }
    )
  );
  bumpSyncMetaSection('inquiries');

  return updatedThread;
}
