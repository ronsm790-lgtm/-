import {
  collection,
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
import type {
  AdminUser,
  DailyEvalFormulaConfig,
  DailyEvalGeneralCriterion,
  DailyEvalMonth,
  DailyEvalSemester,
  DailyEvalSheetStatus,
  DailyEvalVerbalLevel,
  DailyEvalAuditAction,
  DailyEvaluationAuditLog,
  DailyEvaluationSettings,
  DailyEvaluationSheet,
  DailyStudentEvaluationEntry,
  SchoolClass,
  Section,
  Student,
  Subject,
} from '../types/school.ts';
import {
  DAILY_EVAL_MONTH_LABELS,
  DAILY_EVAL_SEMESTER_LABELS,
  addSequentialPrepColumn,
  buildDailyEvaluationEntryId,
  buildDailyEvaluationSheetId,
  canAdminAuditDailyEval,
  canTeacherManageDailyEval,
  createDefaultDailyEvaluationSettings,
  evaluateSheetEvalCompleteness,
  getDefaultPrepLevelId,
  hasDuplicateDailyEvaluationSheet,
  isTeacherAuthorizedForDailyEvalScope,
  normalizeFormulaConfig,
  normalizeGeneralCriteria,
  normalizeScaleLevels,
  removePrepColumnAndRenumber,
  sanitizeFirestoreIdSegment,
} from './dailyEvaluationRules.ts';
import {
  auth,
  db,
  firestoreCommitOfflineSafe,
  isClientOffline,
  resilientGetDoc,
  resilientGetDocs,
} from './firebase.ts';
import {
  isYearCurrentInStructure,
  loadSchoolStructure,
} from './firestoreStore.ts';
import {
  getLocalCacheEpoch,
  getSectionSyncCursor,
  setSectionSyncCursor,
} from './localDbCache.ts';
import {
  GENERIC_NOTIFICATION_PLACEHOLDER_BODY,
  getGenericNotificationTitle,
} from './notificationRules.ts';
import { emitAppNotification } from './notificationsService.ts';
import {
  loadOfflineDailyEvalAuditLogs,
  loadOfflineDailyEvalEntries,
  loadOfflineDailyEvalSettings,
  loadOfflineDailyEvalSheets,
  loadOfflineStudentDailyEvalEntries,
  saveOfflineDailyEvalAuditLogs,
  saveOfflineDailyEvalEntries,
  saveOfflineDailyEvalSettings,
  saveOfflineDailyEvalSheets,
  saveOfflineStudentDailyEvalEntries,
} from './offlineCache.ts';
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
  areValuesStructurallyEqual,
  realtimeListeners,
} from './realtimeListenerManager.ts';

export const DAILY_EVAL_CHANGED_EVENT = 'almuntadhar_daily_eval_changed';

function dispatchDailyEvalChanged(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(DAILY_EVAL_CHANGED_EVENT));
  }
}

function makeAuditLogId(): string {
  return `de_log_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function buildAuditLogRecord(params: {
  sheet: DailyEvaluationSheet;
  action: DailyEvalAuditAction;
  admin: Pick<AdminUser, 'username' | 'fullName'>;
  summary: string;
  nowIso: string;
}): DailyEvaluationAuditLog {
  return {
    id: makeAuditLogId(),
    evaluationId: params.sheet.id,
    academicYearId: params.sheet.academicYearId,
    classId: params.sheet.classId,
    className: params.sheet.className,
    sectionId: params.sheet.sectionId,
    sectionName: params.sheet.sectionName,
    subjectId: params.sheet.subjectId,
    subjectName: params.sheet.subjectName,
    semester: params.sheet.semester,
    month: params.sheet.month,
    action: params.action,
    actorUsername: params.admin.username,
    actorName: params.admin.fullName || params.admin.username,
    summary: params.summary,
    createdAt: params.nowIso,
  };
}

function upsertSheetsLocal(updated: DailyEvaluationSheet[]): DailyEvaluationSheet[] {
  const existing = loadOfflineDailyEvalSheets() ?? [];
  const merged = mergeDeltaRecords({
    localItems: existing,
    deltaItems: updated,
    getId: (s) => s.id,
    sortFn: (a, b) => (b.updatedAt || b.createdAt).localeCompare(a.updatedAt || a.createdAt),
  });
  saveOfflineDailyEvalSheets(merged);
  return merged;
}

function upsertEntriesLocal(updated: DailyStudentEvaluationEntry[]): DailyStudentEvaluationEntry[] {
  const existing = loadOfflineDailyEvalEntries() ?? [];
  const merged = mergeDeltaRecords({
    localItems: existing,
    deltaItems: updated,
    getId: (e) => e.id,
    sortFn: (a, b) => a.studentFullName.localeCompare(b.studentFullName, 'ar'),
  });
  saveOfflineDailyEvalEntries(merged);

  // Also keep isolated per-student caches synchronized for approved/published records
  const byStudent = new Map<string, DailyStudentEvaluationEntry[]>();
  for (const item of updated) {
    const nid = String(item.studentNationalId || '').trim();
    if (!nid) continue;
    const list = byStudent.get(nid) ?? [];
    list.push(item);
    byStudent.set(nid, list);
  }
  for (const [nid, items] of byStudent.entries()) {
    const prevStudent = loadOfflineStudentDailyEvalEntries(nid) ?? [];
    const nextStudent = mergeDeltaRecords({
      localItems: prevStudent,
      deltaItems: items.filter((it) => it.sheetStatus === 'approved' || it.sheetStatus === 'published'),
      getId: (e) => e.id,
    }).filter((it) => it.sheetStatus === 'approved' || it.sheetStatus === 'published');
    saveOfflineStudentDailyEvalEntries(nid, nextStudent);
  }

  return merged;
}

function upsertAuditLogsLocal(logs: DailyEvaluationAuditLog[]): DailyEvaluationAuditLog[] {
  const existing = loadOfflineDailyEvalAuditLogs() ?? [];
  const merged = mergeDeltaRecords({
    localItems: existing,
    deltaItems: logs,
    getId: (l) => l.id,
    sortFn: (a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''),
  });
  saveOfflineDailyEvalAuditLogs(merged);
  return merged;
}

function getStudentEvalRosterKey(student: Student): string {
  const cleanCode = String(student.inquiryCode || '').trim();
  return cleanCode || `id_${student.id}`;
}

function createEmptyEntryForStudent(
  sheet: DailyEvaluationSheet,
  student: Student,
  actorUsername: string,
  nowIso: string
): DailyStudentEvaluationEntry {
  const studentKey = getStudentEvalRosterKey(student);
  return {
    id: buildDailyEvaluationEntryId(sheet.id, studentKey),
    evaluationId: sheet.id,
    academicYearId: sheet.academicYearId,
    classId: sheet.classId,
    className: sheet.className,
    sectionId: sheet.sectionId,
    sectionName: sheet.sectionName,
    subjectId: sheet.subjectId,
    subjectName: sheet.subjectName,
    semester: sheet.semester,
    month: sheet.month,
    teacherUsername: sheet.teacherUsername,
    teacherName: sheet.teacherName,
    studentId: student.id,
    studentNationalId: studentKey,
    studentFullName: student.fullName,
    sheetStatus: sheet.status,
    prepRatings: {},
    generalRatings: {},
    teacherNote: '',
    noteVisibleToStudent: true,
    updatedBy: actorUsername,
    updatedAt: nowIso,
    publishedAt: sheet.publishedAt ?? null,
  };
}

export function buildRosterEntriesForSheet(params: {
  sheet: DailyEvaluationSheet;
  students: Student[];
  existingEntries: DailyStudentEvaluationEntry[];
  actorUsername: string;
}): DailyStudentEvaluationEntry[] {
  const nowIso = new Date().toISOString();
  const byStudentKey = new Map<string, DailyStudentEvaluationEntry>();
  const byStudentId = new Map<number, DailyStudentEvaluationEntry>();
  for (const entry of params.existingEntries) {
    if (entry.evaluationId !== params.sheet.id) continue;
    const cleanKey = String(entry.studentNationalId || '').trim();
    if (cleanKey) {
      byStudentKey.set(cleanKey, entry);
    }
    if (entry.studentId) {
      byStudentId.set(entry.studentId, entry);
    }
  }

  const sectionStudents = params.students
    .filter(
      (st) =>
        st.academicYearId === params.sheet.academicYearId &&
        st.classId === params.sheet.classId &&
        st.sectionId === params.sheet.sectionId &&
        st.isActive
    )
    .sort((a, b) => a.fullName.localeCompare(b.fullName, 'ar'));

  const seenStudentKeys = new Set<string>();
  const seenEntryIds = new Set<string>();
  const rows: DailyStudentEvaluationEntry[] = [];

  for (const st of sectionStudents) {
    const studentKey = getStudentEvalRosterKey(st);
    seenStudentKeys.add(studentKey);
    const existing = byStudentKey.get(studentKey) ?? byStudentId.get(st.id);
    if (existing) {
      const normalizedId = existing.studentNationalId
        ? existing.id
        : buildDailyEvaluationEntryId(params.sheet.id, studentKey);
      seenEntryIds.add(normalizedId);
      rows.push({
        ...existing,
        id: normalizedId,
        studentNationalId: existing.studentNationalId || studentKey,
        studentFullName: st.fullName,
        studentId: st.id,
        sheetStatus: params.sheet.status,
      });
    } else {
      const created = createEmptyEntryForStudent(params.sheet, st, params.actorUsername, nowIso);
      seenEntryIds.add(created.id);
      rows.push(created);
    }
  }

  // Keep any pre-existing archived/transferred entries that already belong to this sheet
  for (const existing of params.existingEntries) {
    if (existing.evaluationId !== params.sheet.id) continue;
    const cleanKey = String(existing.studentNationalId || '').trim();
    if (cleanKey && seenStudentKeys.has(cleanKey)) continue;
    if (seenEntryIds.has(existing.id)) continue;
    seenEntryIds.add(existing.id);
    rows.push(existing);
  }

  return rows;
}

export async function getTeacherDailyEvalSettings(
  teacherUsername: string
): Promise<DailyEvaluationSettings> {
  const cleanUser = sanitizeFirestoreIdSegment(teacherUsername);
  const local = loadOfflineDailyEvalSettings(teacherUsername);
  if (!isClientOffline() && auth.currentUser && cleanUser) {
    try {
      const snap = await resilientGetDoc(doc(db, 'daily_evaluation_settings', cleanUser));
      if (snap && snap.exists()) {
        const remote = snap.data() as DailyEvaluationSettings;
        const normalized: DailyEvaluationSettings = {
          id: cleanUser,
          teacherUsername,
          scaleLevels: normalizeScaleLevels(remote.scaleLevels ?? []),
          criteria: normalizeGeneralCriteria(remote.criteria ?? []),
          formula: normalizeFormulaConfig(remote.formula),
          updatedAt: String(remote.updatedAt || new Date().toISOString()),
        };
        saveOfflineDailyEvalSettings(normalized);
        return normalized;
      }
    } catch {
      // Fallback gracefully to offline cache / defaults
    }
  }

  if (local) {
    return {
      ...local,
      scaleLevels: normalizeScaleLevels(local.scaleLevels ?? []),
      criteria: normalizeGeneralCriteria(local.criteria ?? []),
      formula: normalizeFormulaConfig(local.formula),
    };
  }
  return createDefaultDailyEvaluationSettings(teacherUsername);
}

export async function saveTeacherDailyEvalSettings(params: {
  admin: AdminUser;
  scaleLevels: DailyEvalVerbalLevel[];
  criteria: DailyEvalGeneralCriterion[];
  formula: DailyEvalFormulaConfig;
}): Promise<DailyEvaluationSettings> {
  if (!canTeacherManageDailyEval(params.admin)) {
    throw new Error('تخصيص إعدادات التقييم اليومي متاح للمدرسين فقط.');
  }

  const cleanUser = sanitizeFirestoreIdSegment(params.admin.username);
  const settings: DailyEvaluationSettings = {
    id: cleanUser,
    teacherUsername: params.admin.username,
    scaleLevels: normalizeScaleLevels(params.scaleLevels),
    criteria: normalizeGeneralCriteria(params.criteria),
    formula: normalizeFormulaConfig(params.formula),
    updatedAt: new Date().toISOString(),
  };

  saveOfflineDailyEvalSettings(settings);
  dispatchDailyEvalChanged();

  if (auth.currentUser) {
    await firestoreCommitOfflineSafe(
      setDoc(doc(db, 'daily_evaluation_settings', cleanUser), settings)
    );
    bumpSyncMetaSection('daily_evaluations');
  }

  return settings;
}

function readLocalStaffData(admin: AdminUser): {
  sheets: DailyEvaluationSheet[];
  entries: DailyStudentEvaluationEntry[];
  auditLogs: DailyEvaluationAuditLog[];
} {
  const allSheets = loadOfflineDailyEvalSheets() ?? [];
  const allEntries = loadOfflineDailyEvalEntries() ?? [];
  const allLogs = loadOfflineDailyEvalAuditLogs() ?? [];

  if (admin.role === 'teacher') {
    const sheets = allSheets.filter((s) => s.teacherUsername === admin.username);
    const sheetIds = new Set(sheets.map((s) => s.id));
    return {
      sheets,
      entries: allEntries.filter(
        (e) => e.teacherUsername === admin.username || sheetIds.has(e.evaluationId)
      ),
      auditLogs: allLogs.filter(
        (l) => l.actorUsername === admin.username || sheetIds.has(l.evaluationId)
      ),
    };
  }

  return {
    sheets: allSheets,
    entries: allEntries,
    auditLogs: allLogs,
  };
}

export async function syncStaffDailyEvaluations(params: {
  admin: AdminUser;
  force?: boolean;
}): Promise<{
  sheets: DailyEvaluationSheet[];
  entries: DailyStudentEvaluationEntry[];
  auditLogs: DailyEvaluationAuditLog[];
}> {
  const { admin, force = false } = params;
  if (!canTeacherManageDailyEval(admin) && !canAdminAuditDailyEval(admin)) {
    return { sheets: [], entries: [], auditLogs: [] };
  }

  const localBefore = readLocalStaffData(admin);
  if (isClientOffline() || !auth.currentUser) {
    return localBefore;
  }

  const epoch = getLocalCacheEpoch();
  const scopeKey = `${admin.role}_${admin.username}`;
  const meta = await fetchSyncMetaFromFirestore(1500).catch(() => null);
  const remoteUpdatedAt = meta?.sections?.daily_evaluations || '';
  const localCursor = getSectionSyncCursor('daily_evaluations', scopeKey);

  if (
    !force &&
    !shouldSyncSection({
      remoteUpdatedAt,
      localCursor,
      hasLocalData: localBefore.sheets.length > 0 && Boolean(localCursor),
    })
  ) {
    return localBefore;
  }

  const useDelta = !force && Boolean(localCursor) && localBefore.sheets.length > 0;
  const isTeacher = admin.role === 'teacher';

  const sheetsQuery = isTeacher
    ? useDelta
      ? query(
          collection(db, 'daily_evaluations'),
          where('teacherUsername', '==', admin.username),
          where('updatedAt', '>', localCursor)
        )
      : query(
          collection(db, 'daily_evaluations'),
          where('teacherUsername', '==', admin.username)
        )
    : useDelta
      ? query(collection(db, 'daily_evaluations'), where('updatedAt', '>', localCursor))
      : collection(db, 'daily_evaluations');

  const entriesQuery = isTeacher
    ? useDelta
      ? query(
          collection(db, 'daily_evaluation_entries'),
          where('teacherUsername', '==', admin.username),
          where('updatedAt', '>', localCursor)
        )
      : query(
          collection(db, 'daily_evaluation_entries'),
          where('teacherUsername', '==', admin.username)
        )
    : useDelta
      ? query(collection(db, 'daily_evaluation_entries'), where('updatedAt', '>', localCursor))
      : collection(db, 'daily_evaluation_entries');

  const logsQuery = isTeacher
    ? useDelta
      ? query(
          collection(db, 'daily_evaluation_audit_logs'),
          where('actorUsername', '==', admin.username),
          where('createdAt', '>', localCursor)
        )
      : query(
          collection(db, 'daily_evaluation_audit_logs'),
          where('actorUsername', '==', admin.username)
        )
    : useDelta
      ? query(collection(db, 'daily_evaluation_audit_logs'), where('createdAt', '>', localCursor))
      : collection(db, 'daily_evaluation_audit_logs');

  const [sheetsSnap, entriesSnap, logsSnap] = await Promise.all([
    resilientGetDocs(sheetsQuery).catch(() => null),
    resilientGetDocs(entriesQuery).catch(() => null),
    resilientGetDocs(logsQuery).catch(() => null),
  ]);

  if (epoch !== getLocalCacheEpoch()) {
    return readLocalStaffData(admin);
  }

  const tombstones = collectDeletedIdsSince(meta?.tombstones?.daily_evaluations, localCursor);

  if (sheetsSnap) {
    const delta: DailyEvaluationSheet[] = [];
    sheetsSnap.forEach((d) => delta.push(d.data() as DailyEvaluationSheet));
    const existing = loadOfflineDailyEvalSheets() ?? [];
    const merged = mergeDeltaRecords({
      localItems: existing,
      deltaItems: delta,
      deletedIds: tombstones,
      getId: (s) => s.id,
      sortFn: (a, b) => (b.updatedAt || b.createdAt).localeCompare(a.updatedAt || a.createdAt),
    });
    saveOfflineDailyEvalSheets(merged);
  }

  if (entriesSnap) {
    const delta: DailyStudentEvaluationEntry[] = [];
    entriesSnap.forEach((d) => delta.push(d.data() as DailyStudentEvaluationEntry));
    const existing = loadOfflineDailyEvalEntries() ?? [];
    const merged = mergeDeltaRecords({
      localItems: existing,
      deltaItems: delta,
      deletedIds: tombstones,
      getId: (e) => e.id,
      sortFn: (a, b) => a.studentFullName.localeCompare(b.studentFullName, 'ar'),
    });
    saveOfflineDailyEvalEntries(merged);
  }

  if (logsSnap) {
    const delta: DailyEvaluationAuditLog[] = [];
    logsSnap.forEach((d) => delta.push(d.data() as DailyEvaluationAuditLog));
    upsertAuditLogsLocal(delta);
  }

  setSectionSyncCursor(
    'daily_evaluations',
    remoteUpdatedAt || new Date().toISOString(),
    scopeKey,
    epoch
  );

  return readLocalStaffData(admin);
}

export function subscribeToStaffDailyEvaluations(params: {
  admin: AdminUser;
  onData: (data: {
    sheets: DailyEvaluationSheet[];
    entries: DailyStudentEvaluationEntry[];
    auditLogs: DailyEvaluationAuditLog[];
  }) => void;
}): Unsubscribe {
  let disposed = false;
  let lastEmitted: {
    sheets: DailyEvaluationSheet[];
    entries: DailyStudentEvaluationEntry[];
    auditLogs: DailyEvaluationAuditLog[];
  } | null = null;

  const deliverIfChanged = (payload: {
    sheets: DailyEvaluationSheet[];
    entries: DailyStudentEvaluationEntry[];
    auditLogs: DailyEvaluationAuditLog[];
  }) => {
    if (disposed) return;
    if (lastEmitted && areValuesStructurallyEqual(lastEmitted, payload)) return;
    lastEmitted = payload;
    params.onData(payload);
  };

  const emitLocal = () => {
    if (disposed) return;
    deliverIfChanged(readLocalStaffData(params.admin));
  };

  emitLocal();

  const onChanged = () => emitLocal();
  if (typeof window !== 'undefined') {
    window.addEventListener(DAILY_EVAL_CHANGED_EVENT, onChanged);
  }

  const canSubscribe =
    !isClientOffline() &&
    Boolean(auth.currentUser) &&
    (canTeacherManageDailyEval(params.admin) || canAdminAuditDailyEval(params.admin));
  const isTeacher = params.admin.role === 'teacher';
  const scopeTag = isTeacher ? `teacher:${params.admin.username}` : 'admin';

  const unsubSheets = realtimeListeners.subscribe<DailyEvaluationSheet[]>({
    key: `daily_eval:sheets:${scopeTag}`,
    enabled: canSubscribe,
    attach: ({ onData, onError }) => {
      const q = isTeacher
        ? query(
            collection(db, 'daily_evaluations'),
            where('teacherUsername', '==', params.admin.username),
            limit(200)
          )
        : query(collection(db, 'daily_evaluations'), orderBy('updatedAt', 'desc'), limit(200));
      return onSnapshot(
        q,
        (snap) => {
          if (snap.metadata.fromCache && snap.empty) return;
          const items: DailyEvaluationSheet[] = [];
          snap.forEach((d) => items.push(d.data() as DailyEvaluationSheet));
          onData(items);
        },
        (err) => onError(err)
      );
    },
    onData: (remoteSheets) => {
      if (disposed) return;
      upsertSheetsLocal(remoteSheets);
      emitLocal();
    },
    onError: () => {
      // keep cached daily evaluations
    },
  });

  const unsubEntries = realtimeListeners.subscribe<DailyStudentEvaluationEntry[]>({
    key: `daily_eval:entries:${scopeTag}`,
    enabled: canSubscribe,
    attach: ({ onData, onError }) => {
      const q = isTeacher
        ? query(
            collection(db, 'daily_evaluation_entries'),
            where('teacherUsername', '==', params.admin.username),
            limit(400)
          )
        : query(
            collection(db, 'daily_evaluation_entries'),
            orderBy('updatedAt', 'desc'),
            limit(400)
          );
      return onSnapshot(
        q,
        (snap) => {
          if (snap.metadata.fromCache && snap.empty) return;
          const items: DailyStudentEvaluationEntry[] = [];
          snap.forEach((d) => items.push(d.data() as DailyStudentEvaluationEntry));
          onData(items);
        },
        (err) => onError(err)
      );
    },
    onData: (remoteEntries) => {
      if (disposed) return;
      upsertEntriesLocal(remoteEntries);
      emitLocal();
    },
    onError: () => {
      // keep cached entries
    },
  });

  const unsubLogs = realtimeListeners.subscribe<DailyEvaluationAuditLog[]>({
    key: `daily_eval:logs:${scopeTag}`,
    enabled: canSubscribe,
    attach: ({ onData, onError }) => {
      const q = isTeacher
        ? query(
            collection(db, 'daily_evaluation_audit_logs'),
            where('actorUsername', '==', params.admin.username),
            limit(120)
          )
        : query(
            collection(db, 'daily_evaluation_audit_logs'),
            orderBy('createdAt', 'desc'),
            limit(120)
          );
      return onSnapshot(
        q,
        (snap) => {
          if (snap.metadata.fromCache && snap.empty) return;
          const items: DailyEvaluationAuditLog[] = [];
          snap.forEach((d) => items.push(d.data() as DailyEvaluationAuditLog));
          onData(items);
        },
        (err) => onError(err)
      );
    },
    onData: (remoteLogs) => {
      if (disposed) return;
      upsertAuditLogsLocal(remoteLogs);
      emitLocal();
    },
    onError: () => {
      // keep cached logs
    },
  });

  return () => {
    disposed = true;
    if (typeof window !== 'undefined') {
      window.removeEventListener(DAILY_EVAL_CHANGED_EVENT, onChanged);
    }
    unsubSheets();
    unsubEntries();
    unsubLogs();
  };
}

export async function createDailyEvaluationSheet(params: {
  admin: AdminUser;
  academicYearId: number;
  classObj: SchoolClass;
  sectionObj: Section;
  subjectObj: Subject;
  semester: DailyEvalSemester;
  month: DailyEvalMonth;
  students: Student[];
  initialTopic?: string;
}): Promise<{ sheet: DailyEvaluationSheet; entries: DailyStudentEvaluationEntry[] }> {
  const { admin, academicYearId, classObj, sectionObj, subjectObj, semester, month, students } = params;

  if (!canTeacherManageDailyEval(admin)) {
    throw new Error('إنشاء التقييم اليومي متاح للمدرس فقط.');
  }
  const structure = await loadSchoolStructure().catch(() => null);
  if (!isYearCurrentInStructure(structure, academicYearId)) {
    throw new Error('هذا العام الدراسي مؤرشف (للعرض فقط) ولا يمكن للأستاذ التعديل عليه.');
  }
  if (
    !isTeacherAuthorizedForDailyEvalScope(admin, {
      classId: classObj.id,
      sectionId: sectionObj.id,
      subjectId: subjectObj.id,
    })
  ) {
    throw new Error('لا تملك صلاحية إنشاء تقييم يومي لهذه المادة أو الصف أو الشعبة.');
  }

  const existingLocal = loadOfflineDailyEvalSheets() ?? [];
  const dupLocal = hasDuplicateDailyEvaluationSheet(existingLocal, {
    academicYearId,
    classId: classObj.id,
    sectionId: sectionObj.id,
    subjectId: subjectObj.id,
    semester,
    month,
  });
  if (dupLocal) {
    throw new Error('يوجد تقييم يومي مسجل مسبقاً لنفس المادة والصف والشعبة والفصل والشهر.');
  }

  const sheetId = buildDailyEvaluationSheetId({
    academicYearId,
    classId: classObj.id,
    sectionId: sectionObj.id,
    subjectId: subjectObj.id,
    semester,
    month,
  });

  if (!isClientOffline() && auth.currentUser) {
    const existingRemote = await resilientGetDoc(doc(db, 'daily_evaluations', sheetId)).catch(() => null);
    if (existingRemote && existingRemote.exists()) {
      const remoteSheet = existingRemote.data() as DailyEvaluationSheet;
      upsertSheetsLocal([remoteSheet]);
      dispatchDailyEvalChanged();
      throw new Error('يوجد تقييم يومي مسجل مسبقاً لنفس المادة والصف والشعبة والفصل والشهر.');
    }
  }

  const settings = await getTeacherDailyEvalSettings(admin.username);
  const nowIso = new Date().toISOString();
  const initialCols = addSequentialPrepColumn([], nowIso, params.initialTopic);

  const sheet: DailyEvaluationSheet = {
    id: sheetId,
    academicYearId,
    classId: classObj.id,
    className: classObj.name,
    sectionId: sectionObj.id,
    sectionName: sectionObj.name,
    subjectId: subjectObj.id,
    subjectName: subjectObj.name,
    semester,
    month,
    teacherUsername: admin.username,
    teacherName: admin.fullName || admin.username,
    status: 'draft',
    prepColumns: initialCols,
    scaleLevelsSnapshot: normalizeScaleLevels(settings.scaleLevels),
    criteriaSnapshot: normalizeGeneralCriteria(settings.criteria),
    formulaSnapshot: normalizeFormulaConfig(settings.formula),
    createdAt: nowIso,
    updatedAt: nowIso,
    approvedAt: null,
    approvedBy: null,
    publishedAt: null,
    publishedBy: null,
  };

  const sectionStudents = students
    .filter(
      (st) =>
        st.academicYearId === academicYearId &&
        st.classId === classObj.id &&
        st.sectionId === sectionObj.id &&
        st.isActive
    )
    .sort((a, b) => a.fullName.localeCompare(b.fullName, 'ar'));

  const defaultPrepLevelId = getDefaultPrepLevelId(sheet.scaleLevelsSnapshot);
  const firstPrepId = initialCols[0]?.id;
  const entries = sectionStudents.map((st) => {
    const base = createEmptyEntryForStudent(sheet, st, admin.username, nowIso);
    if (firstPrepId) {
      return {
        ...base,
        prepRatings: { [firstPrepId]: defaultPrepLevelId },
      };
    }
    return base;
  });

  const auditLog = buildAuditLogRecord({
    sheet,
    action: 'created',
    admin,
    summary: `إنشاء سجل التقييم اليومي لمادة ${subjectObj.name} — ${classObj.name} (${sectionObj.name}) — ${DAILY_EVAL_SEMESTER_LABELS[semester]} / ${DAILY_EVAL_MONTH_LABELS[month]}`,
    nowIso,
  });

  upsertSheetsLocal([sheet]);
  if (entries.length > 0) upsertEntriesLocal(entries);
  upsertAuditLogsLocal([auditLog]);
  dispatchDailyEvalChanged();

  if (auth.currentUser) {
    // Firestore write batch limit is 500 ops: write sheet + log first, then entries in chunks
    const headerBatch = writeBatch(db);
    headerBatch.set(doc(db, 'daily_evaluations', sheet.id), sheet);
    headerBatch.set(doc(db, 'daily_evaluation_audit_logs', auditLog.id), auditLog);
    await firestoreCommitOfflineSafe(headerBatch.commit());

    for (let i = 0; i < entries.length; i += 400) {
      const chunk = entries.slice(i, i + 400);
      const batch = writeBatch(db);
      for (const entry of chunk) {
        batch.set(doc(db, 'daily_evaluation_entries', entry.id), entry);
      }
      await firestoreCommitOfflineSafe(batch.commit());
    }
    bumpSyncMetaSection('daily_evaluations');
  }

  return { sheet, entries };
}

function assertTeacherOwnsSheet(admin: AdminUser, sheet: DailyEvaluationSheet): void {
  if (!canTeacherManageDailyEval(admin)) {
    throw new Error('تعديل التقييم اليومي متاح للمدرس المنشئ فقط.');
  }
  if (sheet.teacherUsername !== admin.username) {
    throw new Error('لا يمكن تعديل تقييم يومي عائد لمدرس آخر.');
  }
  if (
    !isTeacherAuthorizedForDailyEvalScope(admin, {
      classId: sheet.classId,
      sectionId: sheet.sectionId,
      subjectId: sheet.subjectId,
    })
  ) {
    throw new Error('انتهت صلاحية إسناد هذه المادة أو الشعبة.');
  }
}

async function assertSheetYearCurrentForTeacher(academicYearId: number): Promise<void> {
  const structure = await loadSchoolStructure().catch(() => null);
  if (!isYearCurrentInStructure(structure, academicYearId)) {
    throw new Error('هذا العام الدراسي مؤرشف (للعرض فقط) ولا يمكن للأستاذ التعديل عليه.');
  }
}

export async function addPrepColumnToSheet(params: {
  admin: AdminUser;
  sheet: DailyEvaluationSheet;
  topic?: string;
  entries?: DailyStudentEvaluationEntry[];
}): Promise<DailyEvaluationSheet> {
  assertTeacherOwnsSheet(params.admin, params.sheet);
  await assertSheetYearCurrentForTeacher(params.sheet.academicYearId);
  const nowIso = new Date().toISOString();
  const nextColumns = addSequentialPrepColumn(params.sheet.prepColumns, nowIso, params.topic);
  const nextSheet: DailyEvaluationSheet = {
    ...params.sheet,
    prepColumns: nextColumns,
    updatedAt: nowIso,
  };
  const added = nextColumns[nextColumns.length - 1];
  const defaultPrepLevelId = getDefaultPrepLevelId(nextSheet.scaleLevelsSnapshot);
  const updatedEntries: DailyStudentEvaluationEntry[] =
    added && Array.isArray(params.entries)
      ? params.entries
          .filter((e) => e.evaluationId === params.sheet.id)
          .map((e) => {
            if (e.prepRatings && e.prepRatings[added.id]) return e;
            return {
              ...e,
              prepRatings: {
                ...(e.prepRatings || {}),
                [added.id]: defaultPrepLevelId,
              },
              updatedBy: params.admin.username,
              updatedAt: nowIso,
            };
          })
      : [];
  const auditLog = buildAuditLogRecord({
    sheet: nextSheet,
    action: 'updated',
    admin: params.admin,
    summary: `إضافة عمود ${added?.label ?? 'تحضير جديد'}${added?.topic ? ` (${added.topic})` : ''}`,
    nowIso,
  });

  upsertSheetsLocal([nextSheet]);
  if (updatedEntries.length > 0) upsertEntriesLocal(updatedEntries);
  upsertAuditLogsLocal([auditLog]);
  dispatchDailyEvalChanged();

  if (auth.currentUser) {
    const batch = writeBatch(db);
    batch.set(doc(db, 'daily_evaluations', nextSheet.id), nextSheet);
    batch.set(doc(db, 'daily_evaluation_audit_logs', auditLog.id), auditLog);
    await firestoreCommitOfflineSafe(batch.commit());

    for (let i = 0; i < updatedEntries.length; i += 400) {
      const chunk = updatedEntries.slice(i, i + 400);
      const entryBatch = writeBatch(db);
      for (const entry of chunk) {
        entryBatch.set(doc(db, 'daily_evaluation_entries', entry.id), entry);
      }
      await firestoreCommitOfflineSafe(entryBatch.commit());
    }
    bumpSyncMetaSection('daily_evaluations');
  }

  return nextSheet;
}

export async function removePrepColumnFromSheet(params: {
  admin: AdminUser;
  sheet: DailyEvaluationSheet;
  columnId: string;
  entries: DailyStudentEvaluationEntry[];
}): Promise<{ sheet: DailyEvaluationSheet; entries: DailyStudentEvaluationEntry[] }> {
  assertTeacherOwnsSheet(params.admin, params.sheet);
  await assertSheetYearCurrentForTeacher(params.sheet.academicYearId);
  const targetCol = params.sheet.prepColumns.find((c) => c.id === params.columnId);
  const nowIso = new Date().toISOString();
  const nextColumns = removePrepColumnAndRenumber(params.sheet.prepColumns, params.columnId);
  const nextSheet: DailyEvaluationSheet = {
    ...params.sheet,
    prepColumns: nextColumns,
    updatedAt: nowIso,
  };

  const nextEntries: DailyStudentEvaluationEntry[] = params.entries
    .filter((e) => e.evaluationId === params.sheet.id)
    .map((e) => {
      if (!(params.columnId in (e.prepRatings || {}))) return e;
      const cloned = { ...(e.prepRatings || {}) };
      delete cloned[params.columnId];
      return {
        ...e,
        prepRatings: cloned,
        updatedBy: params.admin.username,
        updatedAt: nowIso,
      };
    });

  const auditLog = buildAuditLogRecord({
    sheet: nextSheet,
    action: 'updated',
    admin: params.admin,
    summary: `حذف عمود ${targetCol?.label ?? params.columnId} وإعادة ترقيم التحضيرات تلقائياً`,
    nowIso,
  });

  upsertSheetsLocal([nextSheet]);
  if (nextEntries.length > 0) upsertEntriesLocal(nextEntries);
  upsertAuditLogsLocal([auditLog]);
  dispatchDailyEvalChanged();

  if (auth.currentUser) {
    const batch = writeBatch(db);
    batch.set(doc(db, 'daily_evaluations', nextSheet.id), nextSheet);
    batch.set(doc(db, 'daily_evaluation_audit_logs', auditLog.id), auditLog);
    await firestoreCommitOfflineSafe(batch.commit());

    for (let i = 0; i < nextEntries.length; i += 400) {
      const chunk = nextEntries.slice(i, i + 400);
      const entryBatch = writeBatch(db);
      for (const entry of chunk) {
        entryBatch.set(doc(db, 'daily_evaluation_entries', entry.id), entry);
      }
      await firestoreCommitOfflineSafe(entryBatch.commit());
    }
    bumpSyncMetaSection('daily_evaluations');
  }

  return { sheet: nextSheet, entries: nextEntries };
}

export async function updateActiveSheetRubricSnapshot(params: {
  admin: AdminUser;
  sheet: DailyEvaluationSheet;
  scaleLevels: DailyEvalVerbalLevel[];
  criteria: DailyEvalGeneralCriterion[];
  formula: DailyEvalFormulaConfig;
}): Promise<DailyEvaluationSheet> {
  assertTeacherOwnsSheet(params.admin, params.sheet);
  await assertSheetYearCurrentForTeacher(params.sheet.academicYearId);
  const nowIso = new Date().toISOString();
  const nextSheet: DailyEvaluationSheet = {
    ...params.sheet,
    scaleLevelsSnapshot: normalizeScaleLevels(params.scaleLevels),
    criteriaSnapshot: normalizeGeneralCriteria(params.criteria),
    formulaSnapshot: normalizeFormulaConfig(params.formula),
    updatedAt: nowIso,
  };

  const auditLog = buildAuditLogRecord({
    sheet: nextSheet,
    action: 'updated',
    admin: params.admin,
    summary: 'تحديث معايير التقييم أو سلم التقييمات أو صيغة الحساب لهذا الشهر فقط (مع حفظ السجلات القديمة)',
    nowIso,
  });

  upsertSheetsLocal([nextSheet]);
  upsertAuditLogsLocal([auditLog]);
  dispatchDailyEvalChanged();

  if (auth.currentUser) {
    const batch = writeBatch(db);
    batch.set(doc(db, 'daily_evaluations', nextSheet.id), nextSheet);
    batch.set(doc(db, 'daily_evaluation_audit_logs', auditLog.id), auditLog);
    await firestoreCommitOfflineSafe(batch.commit());
    bumpSyncMetaSection('daily_evaluations');
  }

  return nextSheet;
}

export async function saveDailyEvalSheetEntries(params: {
  admin: AdminUser;
  sheet: DailyEvaluationSheet;
  entriesDraft: DailyStudentEvaluationEntry[];
  summaryNote?: string;
}): Promise<{ sheet: DailyEvaluationSheet; entries: DailyStudentEvaluationEntry[] }> {
  assertTeacherOwnsSheet(params.admin, params.sheet);
  await assertSheetYearCurrentForTeacher(params.sheet.academicYearId);
  const nowIso = new Date().toISOString();

  const normalizedEntries: DailyStudentEvaluationEntry[] = params.entriesDraft.map((entry) => ({
    ...entry,
    evaluationId: params.sheet.id,
    academicYearId: params.sheet.academicYearId,
    classId: params.sheet.classId,
    className: params.sheet.className,
    sectionId: params.sheet.sectionId,
    sectionName: params.sheet.sectionName,
    subjectId: params.sheet.subjectId,
    subjectName: params.sheet.subjectName,
    semester: params.sheet.semester,
    month: params.sheet.month,
    teacherUsername: params.sheet.teacherUsername,
    teacherName: params.sheet.teacherName,
    sheetStatus: params.sheet.status,
    prepRatings: entry.prepRatings || {},
    generalRatings: entry.generalRatings || {},
    directGeneralScore: entry.directGeneralScore ?? null,
    directGeneralLevelId: entry.directGeneralLevelId ?? null,
    manualOverallScore: entry.manualOverallScore ?? null,
    manualOverallLevelId: entry.manualOverallLevelId ?? null,
    teacherNote: String(entry.teacherNote || '').slice(0, 1000),
    noteVisibleToStudent: entry.noteVisibleToStudent !== false,
    updatedBy: params.admin.username,
    updatedAt: nowIso,
    publishedAt: params.sheet.publishedAt ?? null,
  }));

  const nextSheet: DailyEvaluationSheet = {
    ...params.sheet,
    updatedAt: nowIso,
  };

  const auditLog = buildAuditLogRecord({
    sheet: nextSheet,
    action: 'updated',
    admin: params.admin,
    summary:
      params.summaryNote ||
      `حفظ تقييمات وملاحظات (${normalizedEntries.length} طالب) لمادة ${params.sheet.subjectName}`,
    nowIso,
  });

  upsertSheetsLocal([nextSheet]);
  if (normalizedEntries.length > 0) upsertEntriesLocal(normalizedEntries);
  upsertAuditLogsLocal([auditLog]);
  dispatchDailyEvalChanged();

  if (auth.currentUser) {
    const headerBatch = writeBatch(db);
    headerBatch.set(doc(db, 'daily_evaluations', nextSheet.id), nextSheet);
    headerBatch.set(doc(db, 'daily_evaluation_audit_logs', auditLog.id), auditLog);
    await firestoreCommitOfflineSafe(headerBatch.commit());

    for (let i = 0; i < normalizedEntries.length; i += 400) {
      const chunk = normalizedEntries.slice(i, i + 400);
      const batch = writeBatch(db);
      for (const entry of chunk) {
        batch.set(doc(db, 'daily_evaluation_entries', entry.id), entry);
      }
      await firestoreCommitOfflineSafe(batch.commit());
    }
    bumpSyncMetaSection('daily_evaluations');
  }

  return { sheet: nextSheet, entries: normalizedEntries };
}

export async function approveAndPublishDailyEvalSheet(params: {
  admin: AdminUser;
  sheet: DailyEvaluationSheet;
  targetStatus: DailyEvalSheetStatus;
  entries: DailyStudentEvaluationEntry[];
}): Promise<{ sheet: DailyEvaluationSheet; entries: DailyStudentEvaluationEntry[] }> {
  assertTeacherOwnsSheet(params.admin, params.sheet);
  await assertSheetYearCurrentForTeacher(params.sheet.academicYearId);
  const nowIso = new Date().toISOString();
  const isPublishing = params.targetStatus === 'published';
  const isApproving = params.targetStatus === 'approved' || isPublishing;
  const sheetEntries = params.entries.filter((e) => e.evaluationId === params.sheet.id);

  if (isApproving && sheetEntries.length > 0) {
    const completeness = evaluateSheetEvalCompleteness({
      sheet: params.sheet,
      entries: sheetEntries,
    });
    if (completeness.incompleteCount > 0) {
      throw new Error(completeness.blockingMessage);
    }
  }

  const nextSheet: DailyEvaluationSheet = {
    ...params.sheet,
    status: params.targetStatus,
    updatedAt: nowIso,
    approvedAt: isApproving ? params.sheet.approvedAt || nowIso : null,
    approvedBy: isApproving ? params.sheet.approvedBy || params.admin.fullName : null,
    publishedAt: isPublishing ? nowIso : params.targetStatus === 'approved' ? params.sheet.publishedAt ?? null : null,
    publishedBy: isPublishing ? params.admin.fullName : params.targetStatus === 'approved' ? params.sheet.publishedBy ?? null : null,
  };

  const nextEntries: DailyStudentEvaluationEntry[] = sheetEntries.map((e) => ({
    ...e,
    sheetStatus: params.targetStatus,
    updatedBy: params.admin.username,
    updatedAt: nowIso,
    publishedAt: nextSheet.publishedAt ?? null,
  }));

  const action: DailyEvalAuditAction =
    params.targetStatus === 'published'
      ? 'published'
      : params.targetStatus === 'approved'
        ? 'approved'
        : 'updated';

  const summaryMap: Record<DailyEvalSheetStatus, string> = {
    draft: 'إعادة التقييم اليومي إلى حالة مسودة',
    approved: 'اعتماد سجل التقييم اليومي وإتاحته للطلبة والإدارة',
    published: 'اعتماد ونشر التقييم اليومي رسمياً للطلبة وأولياء الأمور',
  };

  const auditLog = buildAuditLogRecord({
    sheet: nextSheet,
    action,
    admin: params.admin,
    summary: `${summaryMap[params.targetStatus]} — ${params.sheet.subjectName} (${params.sheet.className} - ${params.sheet.sectionName})`,
    nowIso,
  });

  upsertSheetsLocal([nextSheet]);
  if (nextEntries.length > 0) upsertEntriesLocal(nextEntries);
  upsertAuditLogsLocal([auditLog]);
  dispatchDailyEvalChanged();

  if (auth.currentUser) {
    const headerBatch = writeBatch(db);
    headerBatch.set(doc(db, 'daily_evaluations', nextSheet.id), nextSheet);
    headerBatch.set(doc(db, 'daily_evaluation_audit_logs', auditLog.id), auditLog);
    await firestoreCommitOfflineSafe(headerBatch.commit());

    for (let i = 0; i < nextEntries.length; i += 400) {
      const chunk = nextEntries.slice(i, i + 400);
      const batch = writeBatch(db);
      for (const entry of chunk) {
        batch.set(doc(db, 'daily_evaluation_entries', entry.id), entry);
      }
      await firestoreCommitOfflineSafe(batch.commit());
    }
    bumpSyncMetaSection('daily_evaluations');
  }

  if (isPublishing && nextEntries.length > 0) {
    // Non-blocking notification broadcast to each student in this section
    for (const entry of nextEntries) {
      void emitAppNotification({
        recipientKey: entry.studentNationalId,
        recipientRole: 'student',
        category: 'grade',
        title: getGenericNotificationTitle({ category: 'grade', navigationTarget: 'grades' }),
        body: GENERIC_NOTIFICATION_PLACEHOLDER_BODY,
        isRead: false,
        navigationTarget: 'grades',
        createdBy: params.admin.fullName || params.admin.username,
      }).catch(() => {});
    }
  }

  return { sheet: nextSheet, entries: nextEntries };
}

function readIsolatedLocalStudentDailyEval(cleanNationalId: string): {
  sheets: DailyEvaluationSheet[];
  entries: DailyStudentEvaluationEntry[];
} {
  const allSheets = (loadOfflineDailyEvalSheets() ?? []).filter(
    (s) => s.status === 'approved' || s.status === 'published'
  );
  const isolatedEntries = loadOfflineStudentDailyEvalEntries(cleanNationalId) ?? [];
  if (isolatedEntries.length > 0) {
    const filtered = isolatedEntries.filter(
      (e) =>
        String(e.studentNationalId || '').trim() === cleanNationalId &&
        (e.sheetStatus === 'approved' || e.sheetStatus === 'published')
    );
    return { sheets: allSheets, entries: filtered };
  }

  // Fallback: check shared device offline entries strictly filtered to this single student
  const sharedEntries = (loadOfflineDailyEvalEntries() ?? []).filter(
    (e) =>
      String(e.studentNationalId || '').trim() === cleanNationalId &&
      (e.sheetStatus === 'approved' || e.sheetStatus === 'published')
  );
  return { sheets: allSheets, entries: sharedEntries };
}

export async function fetchStudentDailyEvaluations(params: {
  studentNationalId: string;
  force?: boolean;
}): Promise<{
  sheets: DailyEvaluationSheet[];
  entries: DailyStudentEvaluationEntry[];
  fromCacheOnly: boolean;
}> {
  const cleanId = String(params.studentNationalId || '').trim();
  if (!cleanId) return { sheets: [], entries: [], fromCacheOnly: true };

  const localBefore = readIsolatedLocalStudentDailyEval(cleanId);
  if (isClientOffline() || !auth.currentUser) {
    return { ...localBefore, fromCacheOnly: true };
  }

  const epoch = getLocalCacheEpoch();
  const scopeKey = `student_${cleanId}`;
  const meta = await fetchSyncMetaFromFirestore(1500).catch(() => null);
  const remoteUpdatedAt = meta?.sections?.daily_evaluations || '';
  const localCursor = getSectionSyncCursor('daily_evaluations', scopeKey);

  if (
    !params.force &&
    !shouldSyncSection({
      remoteUpdatedAt,
      localCursor,
      hasLocalData: localBefore.entries.length > 0 && Boolean(localCursor),
    })
  ) {
    return { ...localBefore, fromCacheOnly: false };
  }

  try {
    const [sheetsSnap, entriesSnap] = await Promise.all([
      resilientGetDocs(
        query(collection(db, 'daily_evaluations'), where('status', 'in', ['approved', 'published']))
      ).catch(() => null),
      resilientGetDocs(
        query(
          collection(db, 'daily_evaluation_entries'),
          where('studentNationalId', '==', cleanId),
          where('sheetStatus', 'in', ['approved', 'published'])
        )
      ).catch(() => null),
    ]);

    if (epoch !== getLocalCacheEpoch()) {
      return { ...readIsolatedLocalStudentDailyEval(cleanId), fromCacheOnly: false };
    }

    const tombstones = collectDeletedIdsSince(meta?.tombstones?.daily_evaluations, localCursor);

    if (sheetsSnap) {
      const remoteSheets: DailyEvaluationSheet[] = [];
      sheetsSnap.forEach((d) => remoteSheets.push(d.data() as DailyEvaluationSheet));
      const mergedSheets = mergeDeltaRecords({
        localItems: loadOfflineDailyEvalSheets() ?? [],
        deltaItems: remoteSheets,
        deletedIds: tombstones,
        getId: (s) => s.id,
      });
      saveOfflineDailyEvalSheets(mergedSheets);
    }

    if (entriesSnap) {
      const remoteEntries: DailyStudentEvaluationEntry[] = [];
      entriesSnap.forEach((d) => {
        const item = d.data() as DailyStudentEvaluationEntry;
        if (String(item.studentNationalId || '').trim() === cleanId) {
          remoteEntries.push(item);
        }
      });
      const mergedEntries = mergeDeltaRecords({
        localItems: localBefore.entries,
        deltaItems: remoteEntries,
        deletedIds: tombstones,
        getId: (e) => e.id,
      }).filter(
        (e) =>
          String(e.studentNationalId || '').trim() === cleanId &&
          (e.sheetStatus === 'approved' || e.sheetStatus === 'published')
      );
      saveOfflineStudentDailyEvalEntries(cleanId, mergedEntries);
    }

    setSectionSyncCursor(
      'daily_evaluations',
      remoteUpdatedAt || new Date().toISOString(),
      scopeKey,
      epoch
    );

    return { ...readIsolatedLocalStudentDailyEval(cleanId), fromCacheOnly: false };
  } catch {
    return { ...localBefore, fromCacheOnly: true };
  }
}

export function subscribeToStudentDailyEvaluations(params: {
  studentNationalId: string;
  onData: (data: {
    sheets: DailyEvaluationSheet[];
    entries: DailyStudentEvaluationEntry[];
    fromCacheOnly: boolean;
  }) => void;
}): Unsubscribe {
  let disposed = false;
  const cleanId = String(params.studentNationalId || '').trim();
  let lastEmitted: {
    sheets: DailyEvaluationSheet[];
    entries: DailyStudentEvaluationEntry[];
    fromCacheOnly: boolean;
  } | null = null;

  const deliverIfChanged = (payload: {
    sheets: DailyEvaluationSheet[];
    entries: DailyStudentEvaluationEntry[];
    fromCacheOnly: boolean;
  }) => {
    if (disposed || !cleanId) return;
    if (lastEmitted && areValuesStructurallyEqual(lastEmitted, payload)) return;
    lastEmitted = payload;
    params.onData(payload);
  };

  const emitLocal = (fromCacheOnly = !auth.currentUser) => {
    if (disposed || !cleanId) return;
    deliverIfChanged({ ...readIsolatedLocalStudentDailyEval(cleanId), fromCacheOnly });
  };

  emitLocal();

  const onChanged = () => emitLocal();
  if (typeof window !== 'undefined') {
    window.addEventListener(DAILY_EVAL_CHANGED_EVENT, onChanged);
  }

  const canAttach = !isClientOffline() && Boolean(cleanId);

  const unsubSheets = realtimeListeners.subscribe<DailyEvaluationSheet[]>({
    key: 'daily_eval:student_sheets:published',
    enabled: canAttach,
    attach: ({ onData, onError }) =>
      onSnapshot(
        query(
          collection(db, 'daily_evaluations'),
          where('status', 'in', ['approved', 'published']),
          limit(150)
        ),
        (snap) => {
          if (snap.metadata.fromCache && snap.empty) return;
          const remote: DailyEvaluationSheet[] = [];
          snap.forEach((d) => remote.push(d.data() as DailyEvaluationSheet));
          onData(remote);
        },
        (err) => onError(err)
      ),
    onData: (remoteSheets) => {
      if (disposed) return;
      upsertSheetsLocal(remoteSheets);
      emitLocal(false);
    },
    onError: () => {
      // keep cached sheets cleanly
    },
  });

  const unsubEntries = realtimeListeners.subscribe<DailyStudentEvaluationEntry[]>({
    key: `daily_eval:student_entries:${cleanId || 'anon'}`,
    enabled: canAttach,
    attach: ({ onData, onError }) =>
      onSnapshot(
        query(
          collection(db, 'daily_evaluation_entries'),
          where('studentNationalId', '==', cleanId),
          limit(150)
        ),
        (snap) => {
          if (snap.metadata.fromCache && snap.empty) return;
          const remote: DailyStudentEvaluationEntry[] = [];
          snap.forEach((d) => {
            const item = d.data() as DailyStudentEvaluationEntry;
            if (
              String(item.studentNationalId || '').trim() === cleanId &&
              (item.sheetStatus === 'approved' || item.sheetStatus === 'published')
            ) {
              remote.push(item);
            }
          });
          onData(remote);
        },
        (err) => onError(err)
      ),
    onData: (remoteEntries) => {
      if (disposed) return;
      const merged = mergeDeltaRecords({
        localItems: readIsolatedLocalStudentDailyEval(cleanId).entries,
        deltaItems: remoteEntries,
        getId: (e) => e.id,
      }).filter(
        (e) =>
          String(e.studentNationalId || '').trim() === cleanId &&
          (e.sheetStatus === 'approved' || e.sheetStatus === 'published')
      );
      saveOfflineStudentDailyEvalEntries(cleanId, merged);
      emitLocal(false);
    },
    onError: () => {
      // keep cached student entries cleanly
    },
  });

  return () => {
    disposed = true;
    if (typeof window !== 'undefined') {
      window.removeEventListener(DAILY_EVAL_CHANGED_EVENT, onChanged);
    }
    unsubSheets();
    unsubEntries();
  };
}
