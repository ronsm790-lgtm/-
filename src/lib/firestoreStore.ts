import {
  collection,
  deleteDoc,
  doc,
  query,
  setDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  db,
  isClientOffline,
  resilientGetDoc,
  resilientGetDocs,
} from './firebase.ts';
import {
  deriveDeterministicStudentId,
  generateRandomHex,
  hashPasswordWithSalt,
  INITIAL_OWNER_EMAIL,
  INITIAL_OWNER_HASH,
  INITIAL_OWNER_SALT,
  INITIAL_OWNER_USERNAME,
  verifyPasswordHash,
} from './firestoreCrypto.ts';
import { sortStudentsAlphabetically } from './gradeRules.ts';
import {
  DEFAULT_STAFF_GOOGLE_REBIND_SECRET,
  validateNewRebindSecretCode,
} from './staffAuthRules.ts';
import type {
  AcademicYear,
  AdminNote,
  AdminPermissions,
  AdminRole,
  AdminUser,
  Announcement,
  AttendanceConfig,
  AttendanceDirectRow,
  AttendanceRawRow,
  AuditLog,
  Exam,
  ExemptionDecision,
  Grade6OverallQualification,
  Grade6SubjectQualification,
  GradeObjection,
  GradeRecord,
  GradeStatus,
  ImportedFileRecord,
  MinisterialDecision,
  OverallExemption,
  PublishLink,
  SchoolClass,
  SchoolSettings,
  Section,
  StaffGoogleChangeRequest,
  Student,
  Subject,
  SubjectExemption,
  SyncEvent,
  SyncEventCategory,
  TeacherAssignment,
  ValidationOverrideRecord,
} from '../types/school.ts';

export const DEFAULT_SCHOOL_SETTINGS: SchoolSettings = {
  schoolName: 'إعدادية المنتظر للبنين',
  republicHeader: 'جمهورية العراق',
  ministryHeader: 'وزارة التربية',
  directorate: 'المديرية العامة لتربية واسط',
  academicYear: '2025 - 2026',
  contactInfo: 'محافظة واسط — جمهورية العراق · البريد الرسمي لإدارة الامتحانات',
  footerText:
    'هذا الكشف صادر إلكترونياً عن اللجنة الامتحانية وإدارة إعدادية المنتظر للبنين، ولا يعتد بالنسخ المعدلة يدوياً.',
  printNote: 'معتمد للطباعة الرسمية على ورق A4',
  emblemUrl: '/assets/aistudio/school_logo_original_f35f0f97.jpg',
  ministrySealUrl: '/src/assets/images/ministry_seal_emblem_1795173275872.jpg',
  primaryColor: '#0B1F3A',
  accentColor: '#C59B27',
  publicSyncMode: 'all_updates',
};

export const OWNER_DEFAULT_PERMISSIONS: AdminPermissions = {
  manageStudents: true,
  manageStructure: true,
  manageGrades: true,
  publishGrades: true,
  manageImportExport: true,
  manageAnnouncements: true,
  manageSettings: true,
  manageNotes: true,
  manageSchedules: true,
};

export const TEACHER_DEFAULT_PERMISSIONS: AdminPermissions = {
  manageStudents: false,
  manageStructure: false,
  manageGrades: true,
  publishGrades: false,
  manageImportExport: true,
  manageAnnouncements: false,
  manageSettings: false,
  manageNotes: false,
  manageSchedules: false,
};

export interface StoredAdminRecord {
  id: number;
  username: string;
  fullName: string;
  role: AdminRole;
  isActive: boolean;
  passwordSalt: string;
  passwordHash: string;
  googleEmail?: string | null;
  avatarUrl?: string | null;
  permissions: AdminPermissions;
  assignments?: TeacherAssignment[];
  createdAt: string;
  lastLoginAt: string | null;
}

export interface StoredStructure {
  years: AcademicYear[];
  classes: SchoolClass[];
  sections: Section[];
  subjects: Subject[];
  exams: Exam[];
}

export interface StoredGoogleAccessRequest {
  email: string;
  displayName: string;
  uid: string;
  status: 'pending' | 'approved' | 'rejected';
  requestedAt: string;
  resolvedAt: string | null;
  assignedUsername?: string | null;
}

export function getDefaultCurriculumForClassName(className: string): string[] {
  const n = className.trim();
  if (n.includes('الرابع')) {
    return [
      'التربية الإسلامية',
      'اللغة العربية',
      'اللغة الإنكليزية',
      'اللغة الكردية',
      'جرائم حزب البعث',
      'الرياضيات',
      'الأحياء',
      'الكيمياء',
      'الفيزياء',
      'التربية الفنية',
      'التربية الرياضية',
    ];
  }
  if (n.includes('الخامس')) {
    return [
      'التربية الإسلامية',
      'اللغة العربية',
      'اللغة الإنكليزية',
      'اللغة الكردية',
      'علم الأرض',
      'الرياضيات',
      'الأحياء',
      'الكيمياء',
      'الفيزياء',
      'التربية الفنية',
      'التربية الرياضية',
    ];
  }
  return [
    'التربية الإسلامية',
    'اللغة العربية',
    'اللغة الإنكليزية',
    'الأحياء',
    'الرياضيات',
    'الكيمياء',
    'الفيزياء',
    'التربية الفنية',
    'التربية الرياضية',
  ];
}

export function buildDefaultStructure(): StoredStructure {
  const now = new Date().toISOString();
  const years: AcademicYear[] = [
    {
      id: 1,
      name: '2025 - 2026',
      isCurrent: true,
      isActive: true,
      grade6MaxFailSubjects: 3,
      grade6DecisionBonus: 10,
      exemptionGeneralMinAvg: 75,
      exemptionMinSubject: 75,
      exemptionIndividualMin: 90,
      attendanceLessonsPerDay: 6,
      attendanceLessonsToDay: 4,
      attendanceWarning1Days: 5,
      attendanceWarning2Days: 10,
      attendanceWarning3Days: 15,
      createdAt: now,
    },
  ];

  const classes: SchoolClass[] = [
    { id: 1, name: 'الرابع العلمي', displayOrder: 1, isMinisterial: false, createdAt: now },
    { id: 2, name: 'الخامس العلمي', displayOrder: 2, isMinisterial: false, createdAt: now },
    { id: 3, name: 'السادس العلمي', displayOrder: 3, isMinisterial: true, createdAt: now },
  ];

  const sections: Section[] = [];
  let secId = 1;
  for (const cls of classes) {
    for (const secName of ['أ', 'ب']) {
      sections.push({
        id: secId++,
        academicYearId: 1,
        classId: cls.id,
        className: cls.name,
        name: secName,
        isActive: true,
        createdAt: now,
      });
    }
  }

  const subjects: Subject[] = [];
  let subId = 1;
  for (const cls of classes) {
    const names = getDefaultCurriculumForClassName(cls.name);
    names.forEach((subjName, idx) => {
      subjects.push({
        id: subId++,
        academicYearId: 1,
        name: subjName,
        maxScore: 100,
        displayOrder: idx + 1,
        classId: cls.id,
        sectionId: null,
        className: cls.name,
        sectionName: null,
        isActive: true,
      });
    });
  }

  const examNames = [
    'الشهر الأول (الفصل الأول)',
    'الشهر الثاني (الفصل الأول)',
    'سعي الفصل الأول',
    'نصف السنة',
    'الشهر الأول (الفصل الثاني)',
    'الشهر الثاني (الفصل الثاني)',
    'سعي الفصل الثاني',
    'السعي السنوي',
    'الامتحان النهائي',
    'الدرجة النهائية',
    'الدور الثاني',
  ];
  const exams: Exam[] = examNames.map((name, idx) => ({
    id: idx + 1,
    academicYearId: 1,
    name,
    displayOrder: idx + 1,
    isActive: true,
    academicYear: '2025 - 2026',
    createdAt: now,
  }));

  return { years, classes, sections, subjects, exams };
}

function normalizeStructurePayload(rawJson: string): StoredStructure | null {
  try {
    const parsed = JSON.parse(rawJson) as {
      years?: any[];
      classes?: any[];
      sections?: any[];
      subjects?: any[];
      exams?: any[];
    };
    const years: AcademicYear[] = (parsed.years || [])
      .filter((y) => y && y.name)
      .map((y, idx) => ({
        id: Number(y.id || idx + 1),
        name: String(y.name),
        isCurrent: Boolean(y.is_current ?? y.isCurrent),
        isActive: (y.is_active ?? y.isActive ?? 1) !== 0,
        grade6MaxFailSubjects: Number(y.grade6_max_fail_subjects ?? y.grade6MaxFailSubjects ?? 3),
        grade6DecisionBonus: Number(y.grade6_decision_bonus ?? y.grade6DecisionBonus ?? 10),
        exemptionGeneralMinAvg: Number(y.exemption_general_min_avg ?? y.exemptionGeneralMinAvg ?? 75),
        exemptionMinSubject: Number(y.exemption_min_subject ?? y.exemptionMinSubject ?? 75),
        exemptionIndividualMin: Number(y.exemption_individual_min ?? y.exemptionIndividualMin ?? 90),
        attendanceLessonsPerDay: Number(y.attendance_lessons_per_day ?? y.attendanceLessonsPerDay ?? 6),
        attendanceLessonsToDay: Number(y.attendance_lessons_to_day ?? y.attendanceLessonsToDay ?? 4),
        attendanceWarning1Days: Number(y.attendance_warning1_days ?? y.attendanceWarning1Days ?? 5),
        attendanceWarning2Days: Number(y.attendance_warning2_days ?? y.attendanceWarning2Days ?? 10),
        attendanceWarning3Days: Number(y.attendance_warning3_days ?? y.attendanceWarning3Days ?? 15),
        createdAt: String(y.created_at || y.createdAt || ''),
      }));

    if (years.length === 0) return null;

    const classes: SchoolClass[] = (parsed.classes || [])
      .filter((c) => c && c.name && !String(c.name).includes('الأدبي'))
      .map((c, idx) => ({
        id: Number(c.id || idx + 1),
        name: String(c.name),
        displayOrder: Number(c.display_order ?? c.displayOrder ?? idx + 1),
        isMinisterial: Boolean(c.is_ministerial ?? c.isMinisterial),
        createdAt: String(c.created_at || c.createdAt || ''),
      }))
      .sort((a, b) => a.displayOrder - b.displayOrder || a.id - b.id);

    const clsNameMap = new Map(classes.map((c) => [c.id, c.name]));

    const sections: Section[] = (parsed.sections || [])
      .filter((s) => s && s.name)
      .map((s, idx) => {
        const classId = Number(s.class_id ?? s.classId);
        return {
          id: Number(s.id || idx + 1),
          academicYearId: Number(s.academic_year_id ?? s.academicYearId ?? years[0].id),
          classId,
          className: String(s.class_name ?? s.className ?? clsNameMap.get(classId) ?? ''),
          name: String(s.name),
          isActive: (s.is_active ?? s.isActive ?? 1) !== 0,
          createdAt: String(s.created_at || s.createdAt || ''),
        };
      })
      .filter((s) => clsNameMap.has(s.classId));

    const secNameMap = new Map(sections.map((s) => [s.id, s.name]));

    const subjects: Subject[] = (parsed.subjects || [])
      .filter((sub) => sub && sub.name)
      .map((sub, idx) => {
        const classId =
          sub.class_id !== null && sub.class_id !== undefined
            ? Number(sub.class_id)
            : sub.classId !== null && sub.classId !== undefined
              ? Number(sub.classId)
              : null;
        const sectionId =
          sub.section_id !== null && sub.section_id !== undefined
            ? Number(sub.section_id)
            : sub.sectionId !== null && sub.sectionId !== undefined
              ? Number(sub.sectionId)
              : null;
        return {
          id: Number(sub.id || idx + 1),
          academicYearId: Number(sub.academic_year_id ?? sub.academicYearId ?? years[0].id),
          name: String(sub.name),
          maxScore: Number(sub.max_score ?? sub.maxScore ?? 100),
          displayOrder: Number(sub.display_order ?? sub.displayOrder ?? idx + 1),
          classId,
          sectionId,
          className: classId ? clsNameMap.get(classId) ?? String(sub.class_name || '') : null,
          sectionName: sectionId ? secNameMap.get(sectionId) ?? String(sub.section_name || '') : null,
          isActive: (sub.is_active ?? sub.isActive ?? 1) !== 0,
        };
      });

    const exams: Exam[] = (parsed.exams || [])
      .filter((e) => e && e.name)
      .map((e, idx) => ({
        id: Number(e.id || idx + 1),
        academicYearId: Number(e.academic_year_id ?? e.academicYearId ?? years[0].id),
        name: String(e.name),
        displayOrder: Number(e.display_order ?? e.displayOrder ?? idx + 1),
        isActive: (e.is_active ?? e.isActive ?? 1) !== 0,
        academicYear: String(e.academic_year || e.academicYear || years[0].name),
        createdAt: String(e.created_at || e.createdAt || ''),
      }))
      .sort((a, b) => a.displayOrder - b.displayOrder || a.id - b.id);

    return { years, classes, sections, subjects, exams };
  } catch {
    return null;
  }
}

function serializeStructureForFirestore(structure: StoredStructure): string {
  // Store in compatible snake_case format matching server/firestoreSync.ts and fetchPublicBootstrapFromFirestore
  const payload = {
    years: structure.years.map((y) => ({
      id: y.id,
      name: y.name,
      is_current: y.isCurrent ? 1 : 0,
      is_active: y.isActive ? 1 : 0,
      grade6_max_fail_subjects: y.grade6MaxFailSubjects,
      grade6_decision_bonus: y.grade6DecisionBonus,
      exemption_general_min_avg: y.exemptionGeneralMinAvg,
      exemption_min_subject: y.exemptionMinSubject,
      exemption_individual_min: y.exemptionIndividualMin,
      attendance_lessons_per_day: y.attendanceLessonsPerDay,
      attendance_lessons_to_day: y.attendanceLessonsToDay,
      attendance_warning1_days: y.attendanceWarning1Days,
      attendance_warning2_days: y.attendanceWarning2Days,
      attendance_warning3_days: y.attendanceWarning3Days,
      created_at: y.createdAt,
    })),
    classes: structure.classes.map((c) => ({
      id: c.id,
      name: c.name,
      display_order: c.displayOrder,
      is_ministerial: c.isMinisterial ? 1 : 0,
      created_at: c.createdAt,
    })),
    sections: structure.sections.map((s) => ({
      id: s.id,
      academic_year_id: s.academicYearId,
      class_id: s.classId,
      class_name: s.className || '',
      name: s.name,
      is_active: s.isActive ? 1 : 0,
      created_at: s.createdAt,
    })),
    subjects: structure.subjects.map((sub) => ({
      id: sub.id,
      academic_year_id: sub.academicYearId,
      name: sub.name,
      max_score: sub.maxScore,
      display_order: sub.displayOrder,
      class_id: sub.classId,
      section_id: sub.sectionId,
      class_name: sub.className ?? null,
      section_name: sub.sectionName ?? null,
      is_active: sub.isActive ? 1 : 0,
    })),
    exams: structure.exams.map((ex) => ({
      id: ex.id,
      academic_year_id: ex.academicYearId,
      name: ex.name,
      display_order: ex.displayOrder,
      is_active: ex.isActive ? 1 : 0,
      academic_year: ex.academicYear,
      created_at: ex.createdAt,
    })),
  };
  return JSON.stringify(payload);
}

let structureInitPromise: Promise<StoredStructure> | null = null;

export async function loadSchoolStructure(): Promise<StoredStructure> {
  const snap = await resilientGetDoc(doc(db, 'school_state', 'structure')).catch(() => null);
  if (snap?.exists()) {
    const rawJson = String((snap.data() as Record<string, unknown>)?.payloadJson || '');
    if (rawJson) {
      const parsed = normalizeStructurePayload(rawJson);
      if (parsed && parsed.years.length > 0 && parsed.classes.length > 0) {
        return parsed;
      }
    }
  }

  if (isClientOffline()) {
    return buildDefaultStructure();
  }

  if (!structureInitPromise) {
    structureInitPromise = (async () => {
      const fresh = buildDefaultStructure();
      await saveSchoolStructure(fresh);
      return fresh;
    })().finally(() => {
      structureInitPromise = null;
    });
  }
  return structureInitPromise;
}

export async function saveSchoolStructure(structure: StoredStructure): Promise<void> {
  await setDoc(
    doc(db, 'school_state', 'structure'),
    {
      payloadJson: serializeStructureForFirestore(structure),
      updatedAt: new Date().toISOString(),
    },
    { merge: true }
  );
}

export function resolveYearFromStructure(
  structure: StoredStructure,
  rawYearId?: unknown
): AcademicYear {
  const num = Number(rawYearId);
  if (Number.isInteger(num) && num > 0) {
    const found = structure.years.find((y) => y.id === num);
    if (found) return found;
  }
  return structure.years.find((y) => y.isCurrent) ?? structure.years[0];
}

// ============================================================================
// SETTINGS
// ============================================================================

export async function loadSchoolSettings(): Promise<SchoolSettings> {
  const snap = await resilientGetDoc(doc(db, 'school_state', 'settings')).catch(() => null);
  if (!snap?.exists()) {
    if (!isClientOffline()) {
      await setDoc(doc(db, 'school_state', 'settings'), DEFAULT_SCHOOL_SETTINGS, { merge: true }).catch(
        () => {}
      );
    }
    return { ...DEFAULT_SCHOOL_SETTINGS };
  }
  const raw = snap.data() as Partial<SchoolSettings>;
  return {
    ...DEFAULT_SCHOOL_SETTINGS,
    ...raw,
  };
}

export async function saveSchoolSettings(next: SchoolSettings): Promise<SchoolSettings> {
  const clean: SchoolSettings = {
    ...DEFAULT_SCHOOL_SETTINGS,
    ...next,
  };
  await setDoc(doc(db, 'school_state', 'settings'), {
    ...clean,
    updatedAt: new Date().toISOString(),
  });
  return clean;
}

// ============================================================================
// LOCAL SYNC EVENT BUS + FIRESTORE SYNC EVENTS & AUDIT LOGS
// ============================================================================

type LocalSyncListener = (payload: {
  event?: SyncEvent;
  settings?: SchoolSettings;
}) => void;
const localSyncListeners = new Set<LocalSyncListener>();

export function subscribeLocalSyncBus(listener: LocalSyncListener): () => void {
  localSyncListeners.add(listener);
  return () => {
    localSyncListeners.delete(listener);
  };
}

export function notifyLocalSyncBus(payload: { event?: SyncEvent; settings?: SchoolSettings }): void {
  for (const listener of localSyncListeners) {
    try {
      listener(payload);
    } catch {
      // ignore listener errors
    }
  }
}

export async function emitFirestoreSyncEvent(params: {
  academicYearId: number;
  category: SyncEventCategory;
  action: string;
  actorUsername: string;
  actorName: string;
  actorRole: AdminRole | 'public';
  isPublished: boolean;
  classId?: number | null;
  examId?: number | null;
  subjectId?: number | null;
  summary: string;
}): Promise<SyncEvent> {
  const id = Date.now() * 100 + Math.floor(Math.random() * 100);
  const event: SyncEvent = {
    id,
    academicYearId: params.academicYearId,
    category: params.category,
    action: params.action,
    actorUsername: params.actorUsername,
    actorName: params.actorName,
    actorRole: params.actorRole,
    isPublished: params.isPublished,
    classId: params.classId ?? null,
    examId: params.examId ?? null,
    subjectId: params.subjectId ?? null,
    summary: params.summary,
    createdAt: new Date().toISOString(),
  };

  await setDoc(doc(db, 'sync_events', String(id)), event).catch(() => {});
  notifyLocalSyncBus({ event });
  return event;
}

export async function listSyncEventsFromFirestore(options?: {
  yearId?: number | null;
  limitCount?: number;
  publishedOnly?: boolean;
}): Promise<SyncEvent[]> {
  const snap = await resilientGetDocs(collection(db, 'sync_events')).catch(() => null);
  if (!snap) return [];
  const all: SyncEvent[] = [];
  snap.forEach((d) => {
    const data = d.data() as Partial<SyncEvent>;
    if (!data.category) return;
    all.push({
      id: Number(data.id || d.id) || Date.now(),
      academicYearId: Number(data.academicYearId || 1),
      category: data.category,
      action: String(data.action || ''),
      actorUsername: String(data.actorUsername || ''),
      actorName: String(data.actorName || ''),
      actorRole: (data.actorRole as AdminRole | 'public') || 'owner',
      isPublished: Boolean(data.isPublished),
      classId: data.classId !== undefined && data.classId !== null ? Number(data.classId) : null,
      examId: data.examId !== undefined && data.examId !== null ? Number(data.examId) : null,
      subjectId: data.subjectId !== undefined && data.subjectId !== null ? Number(data.subjectId) : null,
      summary: String(data.summary || ''),
      createdAt: String(data.createdAt || ''),
    });
  });

  const filtered = all.filter((ev) => {
    if (options?.publishedOnly && !ev.isPublished && ev.category !== 'announcements') return false;
    if (
      options?.yearId &&
      ev.academicYearId !== options.yearId &&
      ev.category !== 'settings' &&
      ev.category !== 'announcements'
    ) {
      return false;
    }
    return true;
  });

  filtered.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || '') || b.id - a.id);
  return filtered.slice(0, options?.limitCount ?? 50);
}

export async function appendAuditLogToFirestore(params: {
  actorUsername: string;
  action: string;
  entityType: string;
  entityId: string;
  summary: string;
}): Promise<void> {
  const id = Date.now() * 100 + Math.floor(Math.random() * 100);
  const entry: AuditLog = {
    id,
    actorUsername: params.actorUsername,
    action: params.action,
    entityType: params.entityType,
    entityId: params.entityId,
    summary: params.summary,
    createdAt: new Date().toISOString(),
  };
  await setDoc(doc(db, 'audit_logs', String(id)), entry).catch(() => {});
}

export async function listAuditLogsFromFirestore(limitCount = 100): Promise<AuditLog[]> {
  const snap = await resilientGetDocs(collection(db, 'audit_logs')).catch(() => null);
  if (!snap) return [];
  const logs: AuditLog[] = [];
  snap.forEach((d) => {
    const data = d.data() as Partial<AuditLog>;
    if (!data.action) return;
    logs.push({
      id: Number(data.id || d.id) || 0,
      actorUsername: String(data.actorUsername || 'system'),
      action: String(data.action),
      entityType: String(data.entityType || ''),
      entityId: String(data.entityId || ''),
      summary: String(data.summary || ''),
      createdAt: String(data.createdAt || ''),
    });
  });
  logs.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || '') || b.id - a.id);
  return logs.slice(0, limitCount);
}

// ============================================================================
// ADMINS, SESSIONS & GOOGLE ACCESS (Firestore Direct Auth)
// ============================================================================

let ownerSeedPromise: Promise<void> | null = null;

function normalizeAdminRecord(raw: Record<string, unknown>, docId: string): StoredAdminRecord {
  const role: AdminRole =
    raw.role === 'owner' || raw.role === 'supervisor' || raw.role === 'teacher'
      ? raw.role
      : 'supervisor';
  const basePerms = role === 'teacher' ? TEACHER_DEFAULT_PERMISSIONS : OWNER_DEFAULT_PERMISSIONS;
  const rawPerms = (raw.permissions as Partial<AdminPermissions>) || {};
  const rawName = String(raw.fullName || raw.username || 'مشرف').trim();
  const normalizedFullName =
    role === 'owner' && rawName.includes('المالك') ? 'المدير' : rawName;
  return {
    id: Number(raw.id) || deriveDeterministicStudentId(docId),
    username: String(raw.username || docId),
    fullName: normalizedFullName,
    role,
    isActive: raw.isActive !== false,
    passwordSalt: String(raw.passwordSalt || ''),
    passwordHash: String(raw.passwordHash || ''),
    googleEmail: raw.googleEmail ? String(raw.googleEmail).toLowerCase() : null,
    permissions:
      role === 'owner'
        ? { ...OWNER_DEFAULT_PERMISSIONS }
        : {
            ...basePerms,
            ...rawPerms,
          },
    assignments: Array.isArray(raw.assignments) ? (raw.assignments as TeacherAssignment[]) : [],
    createdAt: String(raw.createdAt || new Date().toISOString()),
    lastLoginAt: raw.lastLoginAt ? String(raw.lastLoginAt) : null,
  };
}

export async function ensureInitialOwnerExists(): Promise<void> {
  if (isClientOffline()) return;
  if (!ownerSeedPromise) {
    ownerSeedPromise = (async () => {
      const snap = await resilientGetDocs(collection(db, 'school_admins'));
      if (!snap) return;
      let hasOwner = false;
      snap.forEach((d) => {
        const data = d.data();
        if (data?.role === 'owner') hasOwner = true;
      });
      if (!hasOwner) {
        const now = new Date().toISOString();
        const ownerRecord: StoredAdminRecord = {
          id: 1,
          username: INITIAL_OWNER_USERNAME,
          fullName: 'المدير',
          role: 'owner',
          isActive: true,
          passwordSalt: INITIAL_OWNER_SALT,
          passwordHash: INITIAL_OWNER_HASH,
          googleEmail: INITIAL_OWNER_EMAIL,
          permissions: { ...OWNER_DEFAULT_PERMISSIONS },
          assignments: [],
          createdAt: now,
          lastLoginAt: null,
        };
        await setDoc(doc(db, 'school_admins', INITIAL_OWNER_USERNAME), ownerRecord, {
          merge: true,
        });
      }
    })().finally(() => {
      ownerSeedPromise = null;
    });
  }
  return ownerSeedPromise;
}

export function hydrateAdminForUi(
  rec: StoredAdminRecord,
  structure?: StoredStructure,
  yearId?: number | null
): AdminUser {
  let assignments = rec.assignments ?? [];
  if (structure && rec.role === 'teacher') {
    const classMap = new Map(structure.classes.map((c) => [c.id, c.name]));
    const secMap = new Map(structure.sections.map((s) => [s.id, s.name]));
    const subMap = new Map(structure.subjects.map((s) => [s.id, s]));
    assignments = assignments
      .filter((a) => {
        if (!yearId) return true;
        const sub = subMap.get(a.subjectId);
        return !sub || sub.academicYearId === yearId;
      })
      .map((a) => ({
        ...a,
        className: classMap.get(a.classId) ?? a.className ?? '',
        sectionName: a.sectionId ? (secMap.get(a.sectionId) ?? a.sectionName ?? '') : null,
        subjectName: subMap.get(a.subjectId)?.name ?? a.subjectName ?? '',
      }));
  }

  return {
    id: rec.id,
    username: rec.username,
    fullName: rec.fullName,
    role: rec.role,
    isActive: rec.isActive,
    googleEmail: rec.googleEmail ?? null,
    permissions: rec.permissions,
    assignments,
    createdAt: rec.createdAt,
    lastLoginAt: rec.lastLoginAt,
  };
}

export async function listStoredAdmins(): Promise<StoredAdminRecord[]> {
  await ensureInitialOwnerExists();
  const snap = await resilientGetDocs(collection(db, 'school_admins')).catch(() => null);
  const list: StoredAdminRecord[] = [];
  if (!snap) return list;
  snap.forEach((d) => {
    list.push(normalizeAdminRecord(d.data() as Record<string, unknown>, d.id));
  });
  list.sort((a, b) => {
    const order = (r: AdminRole) => (r === 'owner' ? 0 : r === 'supervisor' ? 1 : 2);
    return order(a.role) - order(b.role) || a.id - b.id;
  });
  return list;
}

export async function findStoredAdminByUsername(username: string): Promise<StoredAdminRecord | null> {
  await ensureInitialOwnerExists();
  const clean = username.trim().toLowerCase();
  if (!clean) return null;
  const direct = await resilientGetDoc(doc(db, 'school_admins', clean)).catch(() => null);
  if (direct?.exists()) {
    return normalizeAdminRecord(direct.data() as Record<string, unknown>, direct.id);
  }
  const all = await listStoredAdmins();
  return all.find((a) => a.username.toLowerCase() === clean) ?? null;
}

export async function findStoredAdminById(id: number): Promise<StoredAdminRecord | null> {
  const all = await listStoredAdmins();
  return all.find((a) => a.id === id) ?? null;
}

export async function findStoredAdminByGoogleEmail(email: string): Promise<StoredAdminRecord | null> {
  const clean = email.trim().toLowerCase();
  if (!clean) return null;
  const all = await listStoredAdmins();
  return all.find((a) => a.googleEmail?.toLowerCase() === clean) ?? null;
}

export async function saveStoredAdmin(record: StoredAdminRecord): Promise<void> {
  const key = record.username.trim().toLowerCase();
  const normalizedGoogleEmail = record.googleEmail ? record.googleEmail.trim().toLowerCase() : null;
  await setDoc(
    doc(db, 'school_admins', key),
    { ...record, googleEmail: normalizedGoogleEmail },
    { merge: true }
  );
  const mappedRole = record.role === 'owner' ? 'admin' : record.role === 'supervisor' ? 'assistant' : 'teacher';
  await setDoc(
    doc(db, 'users', `staff_${key}`),
    {
      id: `staff_${key}`,
      role: mappedRole,
      fullName: record.fullName,
      username: key,
      isActive: record.isActive !== false,
      linkedGoogleEmail: normalizedGoogleEmail,
      ...(normalizedGoogleEmail === null ? { linkedGoogleUid: null } : {}),
      updatedAt: new Date().toISOString(),
    },
    { merge: true }
  ).catch(() => {});
}

export async function verifyAdminLogin(
  username: string,
  password: string
): Promise<StoredAdminRecord | null> {
  const admin = await findStoredAdminByUsername(username);
  if (!admin) return null;
  const ok = await verifyPasswordHash(password, admin.passwordSalt, admin.passwordHash);
  if (!ok) return null;
  return admin;
}

export async function createFirestoreSession(admin: StoredAdminRecord): Promise<string> {
  const token = `fsess_${generateRandomHex(24)}`;
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 1000 * 60 * 60 * 24 * 7).toISOString();
  await setDoc(doc(db, 'school_sessions', token), {
    token,
    username: admin.username,
    adminId: admin.id,
    role: admin.role,
    createdAt: now.toISOString(),
    expiresAt,
  });
  await saveStoredAdmin({ ...admin, lastLoginAt: now.toISOString() });
  return token;
}

export async function resolveFirestoreSession(token: string | null): Promise<StoredAdminRecord | null> {
  if (!token) return null;
  const snap = await resilientGetDoc(doc(db, 'school_sessions', token)).catch(() => null);
  if (!snap?.exists()) return null;
  const data = snap.data() as { username?: string; expiresAt?: string };
  if (!data?.username) return null;
  if (data.expiresAt && Date.parse(data.expiresAt) < Date.now()) {
    if (!isClientOffline()) {
      await deleteDoc(doc(db, 'school_sessions', token)).catch(() => {});
    }
    return null;
  }
  const admin = await findStoredAdminByUsername(data.username);
  if (!admin || !admin.isActive) return null;
  return admin;
}

export async function deleteFirestoreSession(token: string | null): Promise<void> {
  if (!token) return;
  await deleteDoc(doc(db, 'school_sessions', token)).catch(() => {});
}

export async function updateAdminPasswordInFirestore(
  admin: StoredAdminRecord,
  newPassword: string
): Promise<StoredAdminRecord> {
  const { salt, hash } = await hashPasswordWithSalt(newPassword);
  const updated: StoredAdminRecord = {
    ...admin,
    passwordSalt: salt,
    passwordHash: hash,
  };
  await saveStoredAdmin(updated);
  return updated;
}

export async function recordGoogleAccessRequest(params: {
  email: string;
  displayName: string;
  uid: string;
}): Promise<StoredGoogleAccessRequest> {
  const cleanEmail = params.email.trim().toLowerCase();
  const docId = cleanEmail.replace(/[^a-z0-9._-]/g, '_');
  const existing = await resilientGetDoc(doc(db, 'google_access_requests', docId)).catch(() => null);
  if (existing?.exists()) {
    return existing.data() as StoredGoogleAccessRequest;
  }
  const entry: StoredGoogleAccessRequest = {
    email: cleanEmail,
    displayName: params.displayName || cleanEmail,
    uid: params.uid,
    status: 'pending',
    requestedAt: new Date().toISOString(),
    resolvedAt: null,
    assignedUsername: null,
  };
  await setDoc(doc(db, 'google_access_requests', docId), entry);
  return entry;
}

export async function listGoogleAccessRequests(): Promise<StoredGoogleAccessRequest[]> {
  const snap = await resilientGetDocs(collection(db, 'google_access_requests')).catch(() => null);
  if (!snap) return [];
  const items: StoredGoogleAccessRequest[] = [];
  snap.forEach((d) => items.push(d.data() as StoredGoogleAccessRequest));
  return items;
}

// ============================================================================
// STUDENTS (Doc ID = National ID `inquiryCode`)
// ============================================================================

export function normalizeStudentDoc(
  docId: string,
  data: Record<string, unknown>,
  structure?: StoredStructure
): Student {
  const code = String(data.inquiryCode || data.nationalId || docId.replace(/^student_/, '')).trim();
  const name = String(data.fullName || data.name || '').trim();
  if (!name || !code) {
    console.warn(`[StudentQuery] Warning: Student document ${docId} is missing fullName or inquiryCode/nationalId:`, data);
  }
  const resolvedName = name || 'طالب';
  const classId = Number(data.classId) || structure?.classes[0]?.id || 3;
  const sectionId = Number(data.sectionId) || structure?.sections[0]?.id || 1;
  const clsName =
    structure?.classes.find((c) => c.id === classId)?.name ||
    String(
      data.className ||
        (classId === 1 ? 'الرابع العلمي' : classId === 2 ? 'الخامس العلمي' : 'السادس العلمي')
    );
  const secName =
    structure?.sections.find((s) => s.id === sectionId)?.name ||
    String(data.sectionName || (sectionId === 2 ? 'ب' : 'أ'));

  const numericId =
    Number.isSafeInteger(Number(data.id)) && Number(data.id) > 0
      ? Number(data.id)
      : deriveDeterministicStudentId(code);

  return {
    id: numericId,
    academicYearId: Number(data.academicYearId) || structure?.years.find((y) => y.isCurrent)?.id || 1,
    fullName: resolvedName,
    inquiryCode: code,
    classId,
    className: clsName,
    sectionId,
    sectionName: secName,
    isActive: data.isActive !== undefined ? Boolean(data.isActive) : true,
    parentWhatsapp: String(data.parentWhatsapp || '').trim(),
    notes: String(data.notes || ''),
    createdAt: String(data.createdAt || new Date().toISOString()),
    updatedAt: String(data.updatedAt || new Date().toISOString()),
  };
}

export async function listAllStudentsFromFirestore(
  structure?: StoredStructure
): Promise<Student[]> {
  const stStruct = structure || (await loadSchoolStructure());
  const studentMap = new Map<string, Student>();

  try {
    const [studentsSnap, usersSnap] = await Promise.all([
      resilientGetDocs(collection(db, 'students')).catch((err) => {
        console.error('[StudentsQuery] Failed to fetch students collection:', err);
        return null;
      }),
      resilientGetDocs(collection(db, 'users')).catch((err) => {
        console.error('[StudentsQuery] Failed to fetch users collection:', err);
        return null;
      }),
    ]);

    if (studentsSnap) {
      studentsSnap.forEach((d) => {
        const data = d.data() as Record<string, unknown>;
        const student = normalizeStudentDoc(d.id, data, stStruct);
        if (student.inquiryCode) {
          studentMap.set(student.inquiryCode, student);
        }
      });
    }

    if (usersSnap) {
      usersSnap.forEach((d) => {
        const data = d.data() as Record<string, unknown>;
        const role = String(data.role || '').toLowerCase();
        const isStudentDoc = role === 'student' || d.id.startsWith('student_');
        if (isStudentDoc) {
          const student = normalizeStudentDoc(d.id, data, stStruct);
          if (student.inquiryCode && !studentMap.has(student.inquiryCode)) {
            studentMap.set(student.inquiryCode, student);
          }
        }
      });
    }
  } catch (err) {
    console.error('[StudentsQuery] General error listing all students from Firestore:', err);
  }

  const list = Array.from(studentMap.values());
  return sortStudentsAlphabetically(list);
}

export async function listYearStudentsFromFirestore(
  yearId: number,
  structure?: StoredStructure
): Promise<Student[]> {
  const all = await listAllStudentsFromFirestore(structure);
  return all.filter((s) => s.academicYearId === yearId);
}

export async function findStudentByInquiryCodeOrId(
  queryCodeOrId: string | number,
  yearId?: number | null,
  structure?: StoredStructure
): Promise<Student | null> {
  const stStruct = structure || (await loadSchoolStructure());
  const all = await listAllStudentsFromFirestore(stStruct);
  const candidates = yearId ? all.filter((s) => s.academicYearId === yearId) : all;

  if (typeof queryCodeOrId === 'number') {
    return candidates.find((s) => s.id === queryCodeOrId) ?? null;
  }

  const raw = String(queryCodeOrId).trim();
  const byCode = candidates.find((s) => s.inquiryCode === raw);
  if (byCode) return byCode;

  const num = Number(raw);
  if (Number.isFinite(num)) {
    return candidates.find((s) => s.id === num) ?? null;
  }
  return null;
}

export async function upsertStudentDocInFirestore(params: {
  inquiryCode: string;
  previousInquiryCode?: string;
  fullName: string;
  academicYearId: number;
  classId: number;
  sectionId: number;
  isActive: boolean;
  parentWhatsapp?: string;
  notes: string;
  id?: number;
  structure?: StoredStructure;
}): Promise<Student> {
  const code = params.inquiryCode.trim();
  const prevCode = params.previousInquiryCode?.trim();
  const stStruct = params.structure || (await loadSchoolStructure());
  const clsName = stStruct.classes.find((c) => c.id === params.classId)?.name || 'السادس العلمي';
  const secName = stStruct.sections.find((s) => s.id === params.sectionId)?.name || 'أ';
  const now = new Date().toISOString();
  const numericId = params.id && params.id > 0 ? params.id : deriveDeterministicStudentId(code);
  const cleanWhatsapp = params.parentWhatsapp !== undefined ? String(params.parentWhatsapp).trim() : undefined;

  const docPayload = {
    id: numericId,
    inquiryCode: code,
    fullName: params.fullName.trim(),
    name: params.fullName.trim(),
    academicYearId: params.academicYearId,
    classId: params.classId,
    className: clsName,
    sectionId: params.sectionId,
    sectionName: secName,
    isActive: params.isActive,
    ...(cleanWhatsapp !== undefined ? { parentWhatsapp: cleanWhatsapp } : {}),
    notes: params.notes.trim(),
    updatedAt: now,
  };

  if (prevCode && prevCode !== code) {
    // Re-key student & migrate child documents (grades, attendance, attendance_direct, qual, exemptions, objections)
    await setDoc(doc(db, 'students', code), { ...docPayload, createdAt: now }, { merge: true });
    await deleteDoc(doc(db, 'students', prevCode)).catch(() => {});

    const yearPrefix = params.academicYearId > 1 ? `y${params.academicYearId}_` : '';
    const [gSnap, attSnap, dirSnap, qSnap] = await Promise.all([
      resilientGetDocs(query(collection(db, 'grades'), where('inquiryCode', '==', prevCode))),
      resilientGetDocs(query(collection(db, 'attendance'), where('inquiryCode', '==', prevCode))),
      resilientGetDoc(doc(db, 'attendance_direct', prevCode)),
      resilientGetDoc(doc(db, 'grade6_qualifications', `${params.academicYearId}_${prevCode}`)),
    ]);

    const batch = writeBatch(db);
    gSnap?.docs.forEach((d) => {
      const gd = d.data();
      const newDocId = `${yearPrefix}${code}_${gd.subjectId}_${gd.examId}`;
      batch.set(
        doc(db, 'grades', newDocId),
        { ...gd, inquiryCode: code, studentId: numericId, studentName: docPayload.fullName },
        { merge: true }
      );
      batch.delete(d.ref);
    });
    attSnap?.docs.forEach((d) => {
      const ad = d.data();
      const newDocId = `${yearPrefix}${code}_${ad.date}_${ad.lessonNumber}`;
      batch.set(
        doc(db, 'attendance', newDocId),
        { ...ad, inquiryCode: code, studentId: numericId, studentName: docPayload.fullName },
        { merge: true }
      );
      batch.delete(d.ref);
    });
    if (dirSnap?.exists()) {
      batch.set(
        doc(db, 'attendance_direct', yearPrefix ? `${yearPrefix}${code}` : code),
        { ...dirSnap.data(), inquiryCode: code, studentId: numericId, studentName: docPayload.fullName },
        { merge: true }
      );
      batch.delete(dirSnap.ref);
    }
    if (qSnap?.exists()) {
      batch.set(
        doc(db, 'grade6_qualifications', `${params.academicYearId}_${code}`),
        { ...qSnap.data(), inquiryCode: code, studentId: numericId },
        { merge: true }
      );
      batch.delete(qSnap.ref);
    }
    await batch.commit();
  } else {
    const existingSnap = await resilientGetDoc(doc(db, 'students', code));
    await setDoc(
      doc(db, 'students', code),
      {
        ...docPayload,
        ...(existingSnap?.exists() ? {} : { createdAt: now }),
      },
      { merge: true }
    );
  }

  await setDoc(
    doc(db, 'users', `student_${code}`),
    {
      id: `student_${code}`,
      role: 'student',
      fullName: docPayload.fullName,
      nationalId: code,
      classId: params.classId,
      className: clsName,
      sectionId: params.sectionId,
      sectionName: secName,
      ...(cleanWhatsapp !== undefined ? { parentWhatsapp: cleanWhatsapp } : {}),
      isActive: params.isActive,
      updatedAt: now,
    },
    { merge: true }
  ).catch(() => {});

  return normalizeStudentDoc(code, docPayload, stStruct);
}

export async function deleteStudentCascadeFromFirestore(
  inquiryCode: string,
  academicYearId?: number
): Promise<void> {
  const code = inquiryCode.trim();
  if (!code) return;

  await deleteDoc(doc(db, 'students', code));
  const [gradesSnap, dailySnap, objSnap] = await Promise.all([
    resilientGetDocs(query(collection(db, 'grades'), where('inquiryCode', '==', code))),
    resilientGetDocs(query(collection(db, 'attendance'), where('inquiryCode', '==', code))),
    resilientGetDocs(query(collection(db, 'objections'), where('inquiryCode', '==', code))),
  ]);

  const docsToDelete = [
    ...(gradesSnap ? gradesSnap.docs.map((d) => d.ref) : []),
    ...(dailySnap ? dailySnap.docs.map((d) => d.ref) : []),
    ...(objSnap ? objSnap.docs.map((d) => d.ref) : []),
  ];
  docsToDelete.push(doc(db, 'attendance_direct', code));
  if (academicYearId) {
    if (academicYearId > 1) {
      docsToDelete.push(doc(db, 'attendance_direct', `y${academicYearId}_${code}`));
    }
    docsToDelete.push(doc(db, 'grade6_qualifications', `${academicYearId}_${code}`));
  }

  for (let i = 0; i < docsToDelete.length; i += 400) {
    const batch = writeBatch(db);
    docsToDelete.slice(i, i + 400).forEach((ref) => batch.delete(ref));
    await batch.commit();
  }
}

// ============================================================================
// GRADES (Doc ID = `${yearPrefix}${inquiryCode}_${subjectId}_${examId}`)
// ============================================================================

export async function listYearGradesFromFirestore(
  yearId: number,
  studentsByCode?: Map<string, Student>
): Promise<GradeRecord[]> {
  let snap = null;
  try {
    snap = await resilientGetDocs(collection(db, 'grades'));
  } catch (err) {
    console.error('[GradesIntegration] Failed to fetch grades from Firestore:', err);
    return [];
  }
  if (!snap) return [];

  const stuList = studentsByCode ? null : await listYearStudentsFromFirestore(yearId);
  const codeMap =
    studentsByCode || new Map((stuList || []).map((s) => [s.inquiryCode, s]));

  const grades: GradeRecord[] = [];
  snap.forEach((d) => {
    const data = d.data() as Record<string, unknown>;
    const docYearId = Number(data.academicYearId) || 1;
    if (docYearId !== yearId) return;

    const code = String(data.inquiryCode || '').trim();
    if (!code) {
      console.warn(`[GradesIntegration] Warning: Grade document ${d.id} is missing inquiryCode:`, data);
      return;
    }

    const stu = codeMap.get(code);
    const studentId = stu?.id || (Number(data.studentId) || deriveDeterministicStudentId(code));
    if (!studentId) return;

    const subjectId = Number(data.subjectId);
    const examId = Number(data.examId);
    if (!Number.isInteger(subjectId) || !Number.isInteger(examId)) {
      console.warn(`[GradesIntegration] Warning: Grade document ${d.id} has invalid subjectId or examId:`, data);
      return;
    }

    grades.push({
      id: deriveDeterministicStudentId(d.id),
      academicYearId: docYearId,
      studentId,
      subjectId,
      examId,
      score:
        data.score !== null && data.score !== undefined && data.score !== ''
          ? Number(data.score)
          : null,
      status: (data.status as GradeStatus) || 'draft',
      notes: String(data.notes || ''),
      updatedBy: String(data.updatedBy || 'admin'),
      updatedAt: String(data.updatedAt || new Date().toISOString()),
      publishedAt: data.publishedAt ? String(data.publishedAt) : null,
    });
  });

  return grades;
}

export async function saveGradesBatchToFirestore(params: {
  academicYearId: number;
  subjectId: number;
  subjectName: string;
  examId: number;
  examName: string;
  updatedBy: string;
  entries: Array<{
    student: Student;
    score: number | null;
    status: GradeStatus;
    notes: string;
  }>;
}): Promise<{ savedCount: number }> {
  if (params.entries.length === 0) return { savedCount: 0 };
  const yearPrefix = params.academicYearId > 1 ? `y${params.academicYearId}_` : '';
  const now = new Date().toISOString();

  for (let i = 0; i < params.entries.length; i += 400) {
    const chunk = params.entries.slice(i, i + 400);
    const batch = writeBatch(db);
    for (const entry of chunk) {
      const code = entry.student.inquiryCode.trim();
      if (!code) continue;
      const docId = `${yearPrefix}${code}_${params.subjectId}_${params.examId}`;
      batch.set(
        doc(db, 'grades', docId),
        {
          inquiryCode: code,
          studentId: entry.student.id,
          studentName: entry.student.fullName,
          academicYearId: params.academicYearId,
          subjectId: params.subjectId,
          subjectName: params.subjectName,
          examId: params.examId,
          examName: params.examName,
          score: entry.score,
          status: entry.status,
          notes: entry.notes,
          updatedBy: params.updatedBy,
          updatedAt: now,
          publishedAt: entry.status === 'published' ? now : null,
        },
        { merge: true }
      );
    }
    await batch.commit();
  }

  return { savedCount: params.entries.length };
}

// ============================================================================
// GRADE 6 MINISTERIAL QUALIFICATION & EXEMPTIONS
// ============================================================================

export async function listGrade6QualificationsFromFirestore(yearId: number): Promise<{
  subjectQualifications: Grade6SubjectQualification[];
  overallQualifications: Grade6OverallQualification[];
}> {
  const snap = await resilientGetDocs(collection(db, 'grade6_qualifications')).catch(() => null);
  const subjectQualifications: Grade6SubjectQualification[] = [];
  const overallQualifications: Grade6OverallQualification[] = [];
  if (!snap) return { subjectQualifications, overallQualifications };

  snap.forEach((d) => {
    const data = d.data() as Record<string, any>;
    if (Number(data.academicYearId || 1) !== yearId) return;
    const studentId = Number(data.studentId || deriveDeterministicStudentId(String(data.inquiryCode || d.id)));
    if (data.overallQualification) {
      overallQualifications.push({
        ...(data.overallQualification as Grade6OverallQualification),
        academicYearId: yearId,
        studentId,
      });
    }
    if (Array.isArray(data.subjectQualifications)) {
      for (const sq of data.subjectQualifications) {
        subjectQualifications.push({
          ...(sq as Grade6SubjectQualification),
          academicYearId: yearId,
          studentId,
        });
      }
    }
  });

  return { subjectQualifications, overallQualifications };
}

export async function saveGrade6QualificationsToFirestore(
  yearId: number,
  studentMap: Map<number, Student>,
  records: Array<{
    studentId: number;
    overall: Grade6OverallQualification;
    subjects: Grade6SubjectQualification[];
  }>
): Promise<void> {
  if (records.length === 0) return;
  const now = new Date().toISOString();
  for (let i = 0; i < records.length; i += 400) {
    const chunk = records.slice(i, i + 400);
    const batch = writeBatch(db);
    for (const r of chunk) {
      const stu = studentMap.get(r.studentId);
      if (!stu) continue;
      const docId = `${yearId}_${stu.inquiryCode}`;
      batch.set(
        doc(db, 'grade6_qualifications', docId),
        {
          academicYearId: yearId,
          inquiryCode: stu.inquiryCode,
          studentId: r.studentId,
          overallQualification: r.overall,
          subjectQualifications: r.subjects,
          updatedAt: now,
        },
        { merge: true }
      );
    }
    await batch.commit();
  }
}

export async function listExemptionsFromFirestore(
  yearId: number,
  classId?: number | null
): Promise<{
  subjectExemptions: SubjectExemption[];
  overallExemptions: OverallExemption[];
}> {
  const snap = await resilientGetDocs(collection(db, 'exemptions')).catch(() => null);
  const subjectExemptions: SubjectExemption[] = [];
  const overallExemptions: OverallExemption[] = [];
  if (!snap) return { subjectExemptions, overallExemptions };

  snap.forEach((d) => {
    const data = d.data() as Record<string, any>;
    if (Number(data.academicYearId || 1) !== yearId) return;
    if (classId && Number(data.classId) !== classId) return;
    const studentId = Number(data.studentId || deriveDeterministicStudentId(String(data.inquiryCode || d.id)));
    if (data.overallExemption) {
      overallExemptions.push({
        ...(data.overallExemption as OverallExemption),
        academicYearId: yearId,
        studentId,
      });
    }
    if (Array.isArray(data.subjectExemptions)) {
      for (const se of data.subjectExemptions) {
        subjectExemptions.push({
          ...(se as SubjectExemption),
          academicYearId: yearId,
          studentId,
        });
      }
    }
  });

  return { subjectExemptions, overallExemptions };
}

export async function saveExemptionsToFirestore(
  yearId: number,
  classId: number,
  studentMap: Map<number, Student>,
  records: Array<{
    studentId: number;
    overall: OverallExemption;
    subjects: SubjectExemption[];
  }>
): Promise<void> {
  if (records.length === 0) return;
  const now = new Date().toISOString();
  for (let i = 0; i < records.length; i += 400) {
    const chunk = records.slice(i, i + 400);
    const batch = writeBatch(db);
    for (const r of chunk) {
      const stu = studentMap.get(r.studentId);
      if (!stu) continue;
      const docId = `${yearId}_${classId}_${stu.inquiryCode}`;
      batch.set(
        doc(db, 'exemptions', docId),
        {
          academicYearId: yearId,
          classId,
          inquiryCode: stu.inquiryCode,
          studentId: r.studentId,
          overallExemption: r.overall,
          subjectExemptions: r.subjects,
          updatedAt: now,
        },
        { merge: true }
      );
    }
    await batch.commit();
  }
}

// ============================================================================
// ATTENDANCE (Daily `attendance` collection + Direct `attendance_direct`)
// ============================================================================

export async function listYearDailyAttendanceFromFirestore(
  yearId: number,
  studentsByCode?: Map<string, Student>
): Promise<AttendanceRawRow[]> {
  const snap = await resilientGetDocs(collection(db, 'attendance')).catch(() => null);
  if (!snap) return [];
  const codeMap =
    studentsByCode ||
    new Map((await listYearStudentsFromFirestore(yearId)).map((s) => [s.inquiryCode, s]));

  const rows: AttendanceRawRow[] = [];
  snap.forEach((d) => {
    const data = d.data() as Record<string, unknown>;
    const docYearId = Number(data.academicYearId) || 1;
    if (docYearId !== yearId) return;
    const code = String(data.inquiryCode || '').trim();
    const stu = codeMap.get(code);
    const studentId = stu?.id || Number(data.studentId) || deriveDeterministicStudentId(code);
    const date = String(data.date || '').trim();
    const lessonNumber = Number(data.lessonNumber);
    if (!date || !Number.isInteger(lessonNumber)) return;

    rows.push({
      id: deriveDeterministicStudentId(d.id),
      academicYearId: docYearId,
      studentId,
      date,
      lessonNumber,
      status: data.status === 'leave' ? 'leave' : 'absent',
      reason: String(data.reason || ''),
      notes: String(data.notes || ''),
      publishStatus: data.publishStatus === 'published' ? 'published' : 'draft',
      updatedBy: String(data.updatedBy || 'admin'),
      updatedAt: String(data.updatedAt || ''),
      publishedAt: data.publishedAt ? String(data.publishedAt) : null,
    });
  });

  return rows;
}

export async function saveDailyAttendanceBatchToFirestore(params: {
  academicYearId: number;
  date: string;
  publishNow: boolean;
  actorUsername: string;
  entries: Array<{
    student: Student;
    notes: string;
    lessons: Array<{ lessonNumber: number; status: 'present' | 'absent' | 'leave'; reason: string }>;
  }>;
}): Promise<{ updatedExceptions: number; clearedToPresent: number }> {
  const yearPrefix = params.academicYearId > 1 ? `y${params.academicYearId}_` : '';
  const now = new Date().toISOString();
  const publishStatus = params.publishNow ? 'published' : 'draft';
  let updatedExceptions = 0;
  let clearedToPresent = 0;

  const ops: Array<
    | { type: 'set'; docId: string; payload: Record<string, unknown> }
    | { type: 'delete'; docId: string }
  > = [];

  for (const entry of params.entries) {
    const code = entry.student.inquiryCode.trim();
    if (!code) continue;
    for (const l of entry.lessons) {
      const docId = `${yearPrefix}${code}_${params.date}_${l.lessonNumber}`;
      if (l.status === 'present') {
        clearedToPresent++;
        ops.push({ type: 'delete', docId });
        if (yearPrefix) {
          ops.push({ type: 'delete', docId: `${code}_${params.date}_${l.lessonNumber}` });
        }
      } else {
        updatedExceptions++;
        ops.push({
          type: 'set',
          docId,
          payload: {
            inquiryCode: code,
            studentId: entry.student.id,
            studentName: entry.student.fullName,
            academicYearId: params.academicYearId,
            date: params.date,
            lessonNumber: l.lessonNumber,
            status: l.status,
            reason: (l.reason || '').trim(),
            notes: (entry.notes || '').trim(),
            publishStatus,
            updatedBy: params.actorUsername,
            updatedAt: now,
            publishedAt: params.publishNow ? now : null,
          },
        });
      }
    }
  }

  for (let i = 0; i < ops.length; i += 400) {
    const batch = writeBatch(db);
    for (const op of ops.slice(i, i + 400)) {
      const ref = doc(db, 'attendance', op.docId);
      if (op.type === 'delete') {
        batch.delete(ref);
      } else {
        batch.set(ref, op.payload, { merge: true });
      }
    }
    await batch.commit();
  }

  return { updatedExceptions, clearedToPresent };
}

export async function listYearDirectAttendanceFromFirestore(
  yearId: number,
  studentsByCode?: Map<string, Student>
): Promise<AttendanceDirectRow[]> {
  const snap = await resilientGetDocs(collection(db, 'attendance_direct')).catch(() => null);
  if (!snap) return [];
  const codeMap =
    studentsByCode ||
    new Map((await listYearStudentsFromFirestore(yearId)).map((s) => [s.inquiryCode, s]));

  const rows: AttendanceDirectRow[] = [];
  snap.forEach((d) => {
    const data = d.data() as Record<string, unknown>;
    const docYearId = Number(data.academicYearId) || 1;
    if (docYearId !== yearId) return;
    const code = String(data.inquiryCode || d.id).trim();
    const stu = codeMap.get(code);
    const studentId = stu?.id || Number(data.studentId) || deriveDeterministicStudentId(code);

    rows.push({
      id: deriveDeterministicStudentId(d.id),
      academicYearId: docYearId,
      studentId,
      fullAbsentDays: Number(data.fullAbsentDays || 0),
      absentLessons: Number(data.absentLessons || 0),
      leaveDays: Number(data.leaveDays || 0),
      notes: String(data.notes || ''),
      publishStatus: data.publishStatus === 'published' ? 'published' : 'draft',
      updatedBy: String(data.updatedBy || 'admin'),
      updatedAt: String(data.updatedAt || ''),
      publishedAt: data.publishedAt ? String(data.publishedAt) : null,
    });
  });

  return rows;
}

export async function saveDirectAttendanceToFirestoreStore(params: {
  academicYearId: number;
  publishNow: boolean;
  actorUsername: string;
  entries: Array<{
    student: Student;
    fullAbsentDays: number;
    absentLessons: number;
    leaveDays: number;
    notes: string;
  }>;
}): Promise<{ upsertedCount: number; clearedCount: number }> {
  const yearPrefix = params.academicYearId > 1 ? `y${params.academicYearId}_` : '';
  const now = new Date().toISOString();
  const publishStatus = params.publishNow ? 'published' : 'draft';
  let upsertedCount = 0;
  let clearedCount = 0;

  for (let i = 0; i < params.entries.length; i += 400) {
    const batch = writeBatch(db);
    for (const entry of params.entries.slice(i, i + 400)) {
      const code = entry.student.inquiryCode.trim();
      if (!code) continue;
      const docId = `${yearPrefix}${code}`;
      const ref = doc(db, 'attendance_direct', docId);
      if (
        entry.fullAbsentDays === 0 &&
        entry.absentLessons === 0 &&
        entry.leaveDays === 0 &&
        !entry.notes.trim()
      ) {
        clearedCount++;
        batch.delete(ref);
      } else {
        upsertedCount++;
        batch.set(
          ref,
          {
            inquiryCode: code,
            studentId: entry.student.id,
            studentName: entry.student.fullName,
            academicYearId: params.academicYearId,
            fullAbsentDays: entry.fullAbsentDays,
            absentLessons: entry.absentLessons,
            leaveDays: entry.leaveDays,
            notes: entry.notes.trim(),
            publishStatus,
            updatedBy: params.actorUsername,
            updatedAt: now,
            publishedAt: params.publishNow ? now : null,
          },
          { merge: true }
        );
      }
    }
    await batch.commit();
  }

  return { upsertedCount, clearedCount };
}

// ============================================================================
// ANNOUNCEMENTS, PUBLISH LINKS, OBJECTIONS & ADMIN NOTES
// ============================================================================

export async function listAnnouncementsFromFirestore(onlyPublished = false): Promise<Announcement[]> {
  const snap = await resilientGetDocs(collection(db, 'announcements')).catch(() => null);
  if (!snap) return [];
  const list: Announcement[] = [];
  snap.forEach((d) => {
    const data = d.data() as Record<string, unknown>;
    const status = (data.status as Announcement['status']) || 'published';
    if (onlyPublished && status !== 'published') return;
    const attachments = Array.isArray(data.attachments)
      ? (data.attachments as Announcement['attachments'])
      : [];
    const voiceNote =
      data.voiceNote && typeof data.voiceNote === 'object'
        ? (data.voiceNote as Announcement['voiceNote'])
        : null;
    const audienceTargets = Array.isArray(data.audienceTargets)
      ? (data.audienceTargets as Announcement['audienceTargets'])
      : [];
    const audienceTargetKeys = Array.isArray(data.audienceTargetKeys)
      ? (data.audienceTargetKeys as string[])
      : ['all'];
    list.push({
      id: Number(data.id || d.id) || deriveDeterministicStudentId(d.id),
      title: String(data.title || '').trim(),
      customTitle: data.customTitle ? String(data.customTitle).trim() : null,
      body: String(data.body || '').trim(),
      publishDate: String(data.publishDate || ''),
      status,
      category: (data.category ? String(data.category) : 'إعلان') as Announcement['category'],
      attachments,
      voiceNote,
      authorRole: (data.authorRole ? String(data.authorRole) : 'owner') as Announcement['authorRole'],
      authorUsername: data.authorUsername ? String(data.authorUsername) : String(data.createdBy || 'admin'),
      authorFullName: data.authorFullName ? String(data.authorFullName) : undefined,
      authorSignature: data.authorSignature ? String(data.authorSignature) : 'إعدادية المنتظر',
      audienceMode: (data.audienceMode ? String(data.audienceMode) : 'all') as Announcement['audienceMode'],
      audienceTargets,
      audienceTargetKeys: audienceTargetKeys.length > 0 ? audienceTargetKeys : ['all'],
      audienceSummary: data.audienceSummary ? String(data.audienceSummary) : 'الجميع',
      createdBy: String(data.createdBy || 'admin'),
      createdAt: String(data.createdAt || ''),
      updatedAt: data.updatedAt ? String(data.updatedAt) : undefined,
    });
  });
  list.sort(
    (a, b) =>
      String(b.createdAt || b.publishDate || '').localeCompare(String(a.createdAt || a.publishDate || '')) ||
      b.id - a.id
  );
  return list;
}

export async function listPublishLinksFromFirestore(yearId?: number | null): Promise<PublishLink[]> {
  const snap = await resilientGetDocs(collection(db, 'publish_links')).catch(() => null);
  if (!snap) return [];
  const links: PublishLink[] = [];
  snap.forEach((d) => {
    const data = d.data() as PublishLink;
    if (yearId && data.academicYearId && data.academicYearId !== yearId) return;
    links.push(data);
  });
  links.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || '') || b.id - a.id);
  return links;
}

export async function listObjectionsFromFirestore(yearId?: number | null): Promise<GradeObjection[]> {
  const snap = await resilientGetDocs(collection(db, 'objections')).catch(() => null);
  if (!snap) return [];
  const list: GradeObjection[] = [];
  snap.forEach((d) => {
    const data = d.data() as GradeObjection;
    if (yearId && data.academicYearId && data.academicYearId !== yearId) return;
    list.push(data);
  });
  list.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || '') || b.id - a.id);
  return list;
}

export async function listAdminNotesFromFirestore(): Promise<AdminNote[]> {
  const snap = await resilientGetDocs(collection(db, 'admin_notes')).catch(() => null);
  if (!snap) return [];
  const list: AdminNote[] = [];
  snap.forEach((d) => {
    const data = d.data() as AdminNote;
    list.push({
      id: Number(data.id || d.id) || deriveDeterministicStudentId(d.id),
      title: String(data.title || ''),
      content: String(data.content || ''),
      color: String(data.color || 'gold'),
      pinned: Boolean(data.pinned),
      updatedBy: String(data.updatedBy || 'admin'),
      updatedAt: String(data.updatedAt || ''),
    });
  });
  list.sort((a, b) => Number(b.pinned) - Number(a.pinned) || (b.updatedAt || '').localeCompare(a.updatedAt || ''));
  return list;
}

// ============================================================================
// VALIDATION OVERRIDE AUDITS & IMPORTED FILE FINGERPRINT HISTORY (PHASE 4)
// ============================================================================

const LOCAL_OVERRIDES_STORAGE_KEY = 'al_muntadhar_validation_overrides_v1';
const LOCAL_IMPORT_HISTORY_STORAGE_KEY = 'al_muntadhar_import_file_history_v1';

function readLocalCache<T>(key: string): T[] {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

function writeLocalCache<T>(key: string, items: T[]): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(items.slice(0, 300)));
  } catch {
    // ignore storage quota errors
  }
}

export async function recordValidationOverridesToFirestore(
  records: ValidationOverrideRecord[]
): Promise<void> {
  if (records.length === 0) return;
  const cached = readLocalCache<ValidationOverrideRecord>(LOCAL_OVERRIDES_STORAGE_KEY);
  const byId = new Map<string, ValidationOverrideRecord>();
  for (const item of [...records, ...cached]) {
    if (item && item.id) byId.set(item.id, item);
  }
  writeLocalCache(
    LOCAL_OVERRIDES_STORAGE_KEY,
    Array.from(byId.values()).sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''))
  );

  for (const rec of records) {
    await setDoc(doc(db, 'validation_overrides', rec.id), {
      id: rec.id,
      academicYearId: Number(rec.academicYearId) || 1,
      actorUsername: String(rec.actorUsername || '').slice(0, 80),
      actorName: String(rec.actorName || '').slice(0, 200),
      actorRole: rec.actorRole,
      entityType: rec.entityType,
      entityId: String(rec.entityId || '').slice(0, 128),
      recordLabel: String(rec.recordLabel || '').slice(0, 250),
      issueCode: String(rec.issueCode || '').slice(0, 80),
      issueMessage: String(rec.issueMessage || '').slice(0, 800),
      originalValue: String(rec.originalValue ?? '').slice(0, 250),
      newValue: String(rec.newValue ?? '').slice(0, 250),
      reason: String(rec.reason || '').slice(0, 600),
      createdAt: rec.createdAt || new Date().toISOString(),
    }).catch(() => {});
  }
}

export async function listValidationOverridesFromFirestore(
  yearId?: number | null,
  limitCount = 200
): Promise<ValidationOverrideRecord[]> {
  const byId = new Map<string, ValidationOverrideRecord>();
  for (const localItem of readLocalCache<ValidationOverrideRecord>(LOCAL_OVERRIDES_STORAGE_KEY)) {
    byId.set(localItem.id, localItem);
  }

  const snap = await resilientGetDocs(collection(db, 'validation_overrides')).catch(() => null);
  if (snap) {
    snap.forEach((d) => {
      const data = d.data() as Partial<ValidationOverrideRecord>;
      if (!data || !data.issueCode || !data.reason) return;
      const rec: ValidationOverrideRecord = {
        id: String(data.id || d.id),
        academicYearId: Number(data.academicYearId) || 1,
        actorUsername: String(data.actorUsername || ''),
        actorName: String(data.actorName || data.actorUsername || ''),
        actorRole: (data.actorRole as AdminRole) || 'supervisor',
        entityType: (data.entityType as ValidationOverrideRecord['entityType']) || 'grade',
        entityId: String(data.entityId || ''),
        recordLabel: String(data.recordLabel || ''),
        issueCode: String(data.issueCode || ''),
        issueMessage: String(data.issueMessage || ''),
        originalValue: String(data.originalValue ?? ''),
        newValue: String(data.newValue ?? ''),
        reason: String(data.reason || ''),
        createdAt: String(data.createdAt || ''),
      };
      byId.set(rec.id, rec);
    });
  }

  const all = Array.from(byId.values())
    .filter((r) => !yearId || r.academicYearId === yearId)
    .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  return all.slice(0, limitCount);
}

export async function recordImportedFileHistoryToFirestore(
  record: ImportedFileRecord
): Promise<void> {
  const cached = readLocalCache<ImportedFileRecord>(LOCAL_IMPORT_HISTORY_STORAGE_KEY);
  const byId = new Map<string, ImportedFileRecord>();
  for (const item of [record, ...cached]) {
    if (item && item.id) byId.set(item.id, item);
  }
  writeLocalCache(
    LOCAL_IMPORT_HISTORY_STORAGE_KEY,
    Array.from(byId.values()).sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''))
  );

  await setDoc(doc(db, 'import_file_history', record.id), {
    id: record.id,
    academicYearId: Number(record.academicYearId) || 1,
    importType: record.importType,
    fileHash: String(record.fileHash || '').slice(0, 128),
    fileName: String(record.fileName || '').slice(0, 240),
    rowCount: Number(record.rowCount) || 0,
    importedCount: Number(record.importedCount) || 0,
    importedByUsername: String(record.importedByUsername || '').slice(0, 80),
    importedByName: String(record.importedByName || '').slice(0, 200),
    createdAt: record.createdAt || new Date().toISOString(),
  }).catch(() => {});
}

export async function listImportedFileHistoryFromFirestore(
  yearId?: number | null,
  importType?: 'students' | 'grades'
): Promise<ImportedFileRecord[]> {
  const byId = new Map<string, ImportedFileRecord>();
  for (const localItem of readLocalCache<ImportedFileRecord>(LOCAL_IMPORT_HISTORY_STORAGE_KEY)) {
    byId.set(localItem.id, localItem);
  }

  const snap = await resilientGetDocs(collection(db, 'import_file_history')).catch(() => null);
  if (snap) {
    snap.forEach((d) => {
      const data = d.data() as Partial<ImportedFileRecord>;
      if (!data || !data.fileHash) return;
      const rec: ImportedFileRecord = {
        id: String(data.id || d.id),
        academicYearId: Number(data.academicYearId) || 1,
        importType: data.importType === 'grades' ? 'grades' : 'students',
        fileHash: String(data.fileHash),
        fileName: String(data.fileName || ''),
        rowCount: Number(data.rowCount) || 0,
        importedCount: Number(data.importedCount) || 0,
        importedByUsername: String(data.importedByUsername || ''),
        importedByName: String(data.importedByName || data.importedByUsername || ''),
        createdAt: String(data.createdAt || ''),
      };
      byId.set(rec.id, rec);
    });
  }

  return Array.from(byId.values())
    .filter((r) => {
      if (yearId && r.academicYearId !== yearId) return false;
      if (importType && r.importType !== importType) return false;
      return true;
    })
    .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
}

// ============================================================================
// OWNER CONFIGURABLE REBIND SECRET & STAFF GOOGLE CHANGE REQUESTS
// ============================================================================

const LOCAL_STAFF_REBIND_SECRET_KEY = 'al_muntadhar_staff_rebind_secret_v1';
const LOCAL_STAFF_GOOGLE_REQUESTS_KEY = 'al_muntadhar_staff_google_requests_v1';

export async function loadStaffGoogleRebindSecret(): Promise<string> {
  let localFallback = '';
  try {
    if (typeof window !== 'undefined') {
      localFallback = String(window.localStorage.getItem(LOCAL_STAFF_REBIND_SECRET_KEY) || '').trim();
    }
  } catch {
    localFallback = '';
  }

  const snap = await resilientGetDoc(doc(db, 'school_state', 'staff_security')).catch(() => null);
  if (snap?.exists()) {
    const rawSecret = String((snap.data() as Record<string, unknown>)?.rebindSecretCode || '').trim();
    if (rawSecret) {
      try {
        if (typeof window !== 'undefined') {
          window.localStorage.setItem(LOCAL_STAFF_REBIND_SECRET_KEY, rawSecret);
        }
      } catch {
        // ignore storage error
      }
      return rawSecret;
    }
  }

  return localFallback || DEFAULT_STAFF_GOOGLE_REBIND_SECRET;
}

export async function saveStaffGoogleRebindSecret(
  rawSecret: string,
  updatedBy = 'admin2026'
): Promise<string> {
  const validation = validateNewRebindSecretCode(rawSecret);
  if (!validation.valid) {
    throw new Error(validation.error || 'الرمز السري غير صالح.');
  }
  const secret = validation.clean;
  try {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(LOCAL_STAFF_REBIND_SECRET_KEY, secret);
    }
  } catch {
    // ignore storage error
  }
  await setDoc(
    doc(db, 'school_state', 'staff_security'),
    {
      rebindSecretCode: secret,
      updatedBy: String(updatedBy || 'owner').slice(0, 80),
      updatedAt: new Date().toISOString(),
    },
    { merge: true }
  ).catch(() => {});
  return secret;
}

export async function listStaffGoogleChangeRequests(): Promise<StaffGoogleChangeRequest[]> {
  const byId = new Map<string, StaffGoogleChangeRequest>();
  for (const cached of readLocalCache<StaffGoogleChangeRequest>(LOCAL_STAFF_GOOGLE_REQUESTS_KEY)) {
    if (cached?.id) byId.set(cached.id, cached);
  }

  const snap = await resilientGetDocs(collection(db, 'staff_account_requests')).catch(() => null);
  if (snap) {
    snap.forEach((d) => {
      const data = d.data() as Partial<StaffGoogleChangeRequest>;
      if (!data || !data.username || !data.newGoogleEmail) return;
      const req: StaffGoogleChangeRequest = {
        id: String(data.id || d.id),
        username: String(data.username).trim().toLowerCase(),
        fullName: String(data.fullName || data.username),
        role: data.role === 'supervisor' ? 'supervisor' : 'teacher',
        previousGoogleEmail: data.previousGoogleEmail ? String(data.previousGoogleEmail).toLowerCase() : null,
        newGoogleEmail: String(data.newGoogleEmail).trim().toLowerCase(),
        newGoogleUid: String(data.newGoogleUid || ''),
        newGoogleDisplayName: data.newGoogleDisplayName ? String(data.newGoogleDisplayName) : '',
        reasonNote: data.reasonNote ? String(data.reasonNote) : '',
        status:
          data.status === 'approved' || data.status === 'rejected' ? data.status : 'pending',
        rejectionReason: data.rejectionReason ? String(data.rejectionReason) : null,
        reviewedBy: data.reviewedBy ? String(data.reviewedBy) : null,
        reviewedAt: data.reviewedAt ? String(data.reviewedAt) : null,
        createdAt: String(data.createdAt || ''),
        updatedAt: String(data.updatedAt || data.createdAt || ''),
      };
      byId.set(req.id, req);
    });
  }

  const all = Array.from(byId.values()).sort((a, b) => {
    if (a.status === 'pending' && b.status !== 'pending') return -1;
    if (a.status !== 'pending' && b.status === 'pending') return 1;
    return (b.updatedAt || b.createdAt || '').localeCompare(a.updatedAt || a.createdAt || '');
  });
  writeLocalCache(LOCAL_STAFF_GOOGLE_REQUESTS_KEY, all);
  return all;
}

export async function saveStaffGoogleChangeRequest(
  requestItem: StaffGoogleChangeRequest
): Promise<StaffGoogleChangeRequest> {
  const existing = readLocalCache<StaffGoogleChangeRequest>(LOCAL_STAFF_GOOGLE_REQUESTS_KEY);
  const byId = new Map<string, StaffGoogleChangeRequest>();
  for (const item of existing) {
    if (item?.id) byId.set(item.id, item);
  }
  byId.set(requestItem.id, requestItem);
  writeLocalCache(
    LOCAL_STAFF_GOOGLE_REQUESTS_KEY,
    Array.from(byId.values()).sort((a, b) =>
      (b.updatedAt || b.createdAt || '').localeCompare(a.updatedAt || a.createdAt || '')
    )
  );

  await setDoc(doc(db, 'staff_account_requests', requestItem.id), requestItem, {
    merge: true,
  }).catch(() => {});
  return requestItem;
}


