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
  auth,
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
import {
  buildStudentCompositeDocId,
  buildStudentYearMapKey,
  normalizeNationalId,
  sanitizeDocIdSegment,
  type AdminOwnerConfig,
} from './studentYearUtils.ts';
import { sortStudentsAlphabetically } from './gradeRules.ts';
import {
  isPlaceholderStudentName,
  mapAdminRoleToUsersRole,
  mapRoleToAdminDocRole,
  pickBestApprovedStudentRecord,
  validateApprovedStudentCandidate,
} from './pwaAuthRules.ts';
import {
  deriveDynamicAcademicYearLabel,
  resolveDefaultAcademicYear,
} from './academicYearRules.ts';
import { classifyAuditOperation } from './auditRules.ts';
import {
  classifyFirestoreError,
  logAuthFirestoreError,
  matchesIdentityRecord,
  normalizeCompactId,
  parseNumericId,
  pickIdentityByYear,
} from '../core/portalCore.ts';
import {
  getLocalBucketSync,
  getLocalCacheEpoch,
  getLocalKvSync,
  getSectionSyncCursor,
  hasAnyStoredRoleSession,
  removeLocalKv,
  setLocalBucket,
  setLocalKv,
  setSectionSyncCursor,
} from './localDbCache.ts';
import {
  loadOfflineAdminSession,
  loadOfflineScopedData,
  saveOfflineScopedData,
} from './offlineCache.ts';
import {
  collectDeletedIdsSince,
  mergeDeltaRecords,
  shouldSyncSection,
} from './smartSyncEngine.ts';
import {
  bumpSyncMetaSection,
  bumpSyncMetaSections,
  fetchSyncMetaFromFirestore,
  syncCollectionWithDelta,
} from './syncMetaService.ts';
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
  academicYear: '',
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
  const dynamicYearLabel = deriveDynamicAcademicYearLabel();
  const years: AcademicYear[] = [
    {
      id: 1,
      name: dynamicYearLabel,
      isCurrent: true,
      isActive: true,
      grade6MaxFailSubjects: 3,
      grade6DecisionBonus: 10,
      exemptionGeneralMinAvg: 85,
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
    academicYear: dynamicYearLabel,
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
        exemptionGeneralMinAvg: (() => {
          const raw = Number(y.exemption_general_min_avg ?? y.exemptionGeneralMinAvg);
          if (!Number.isFinite(raw)) return 85;
          if (!y.exemption_rule_v2 && raw === 75) return 85;
          return raw;
        })(),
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
      exemption_rule_v2: 1,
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
  let cached = getLocalKvSync<StoredStructure>('school_structure_v1');
  if (cached && Array.isArray(cached.years)) {
    let migrated = false;
    try {
      const done =
        typeof window !== 'undefined' &&
        window.localStorage?.getItem('almuntadhar_exemption_avg_85_v1') === '1';
      if (!done && cached.years.some((y) => Number(y.exemptionGeneralMinAvg) === 75)) {
        cached = {
          ...cached,
          years: cached.years.map((y) =>
            Number(y.exemptionGeneralMinAvg) === 75
              ? { ...y, exemptionGeneralMinAvg: 85 }
              : y
          ),
        };
        setLocalKv('school_structure_v1', cached);
        migrated = true;
      }
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.setItem('almuntadhar_exemption_avg_85_v1', '1');
      }
    } catch {
      // safe ignore storage access error
    }
    if (migrated && !isClientOffline() && auth.currentUser) {
      void saveSchoolStructure(cached).catch(() => {});
    }
  }
  const localCursor = getSectionSyncCursor('structure');

  if (!isClientOffline()) {
    const meta = await fetchSyncMetaFromFirestore().catch(() => null);
    const remoteUpdatedAt = meta?.sections?.structure || '';
    const needsSync = shouldSyncSection({
      remoteUpdatedAt,
      localCursor,
      hasLocalData: Boolean(cached && cached.years?.length > 0 && cached.classes?.length > 0),
    });

    if (!needsSync && cached) {
      return cached;
    }

    const snap = await resilientGetDoc(doc(db, 'school_state', 'structure')).catch(() => null);
    if (snap?.exists()) {
      const rawJson = String((snap.data() as Record<string, unknown>)?.payloadJson || '');
      if (rawJson) {
        const parsed = normalizeStructurePayload(rawJson);
        if (parsed && parsed.years.length > 0 && parsed.classes.length > 0) {
          setLocalKv('school_structure_v1', parsed);
          setSectionSyncCursor('structure', remoteUpdatedAt || new Date().toISOString());
          return parsed;
        }
      }
    }
  }

  if (cached && cached.years?.length > 0 && cached.classes?.length > 0) {
    return cached;
  }

  if (isClientOffline() || !auth.currentUser) {
    return buildDefaultStructure();
  }

  if (!structureInitPromise) {
    structureInitPromise = (async () => {
      const fresh = buildDefaultStructure();
      await saveSchoolStructure(fresh).catch((err) => {
        logAuthFirestoreError({
          collection: 'school_state',
          operation: 'update',
          error: err,
          query: "doc('school_state', 'structure')",
        });
      });
      return fresh;
    })().finally(() => {
      structureInitPromise = null;
    });
  }
  return structureInitPromise;
}

function resolveActiveActorUsername(explicit?: string | null): string {
  const clean = String(explicit || '').trim().toLowerCase();
  if (clean) return clean;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const tok =
        window.localStorage.getItem('montazar_admin_session_token') ||
        window.localStorage.getItem('admin_session_token') ||
        null;
      const offline = loadOfflineAdminSession(tok);
      if (offline?.username) return offline.username.trim().toLowerCase();
    }
  } catch {
    // ignore storage errors
  }
  const email = (auth.currentUser?.email || '').trim().toLowerCase();
  if (email.includes('@')) return email.split('@')[0] || 'admin';
  return 'admin';
}

export async function saveSchoolStructure(structure: StoredStructure): Promise<void> {
  const now = new Date().toISOString();
  setLocalKv('school_structure_v1', structure);
  await setDoc(
    doc(db, 'school_state', 'structure'),
    {
      payloadJson: serializeStructureForFirestore(structure),
      updatedBy: resolveActiveActorUsername(),
      updatedAt: now,
    },
    { merge: true }
  );
  const nextMeta = await bumpSyncMetaSection('structure').catch(() => null);
  setSectionSyncCursor('structure', nextMeta?.sections?.structure || now);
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
  return resolveDefaultAcademicYear(structure.years) ?? structure.years[0];
}

export function isYearCurrentInStructure(
  structure: StoredStructure | null | undefined,
  yearId?: number | null
): boolean {
  if (!structure || !Array.isArray(structure.years) || structure.years.length === 0) {
    return true;
  }
  if (!yearId) return true;
  const yr = structure.years.find((y) => y.id === yearId);
  if (!yr) return true;
  return yr.isCurrent === true;
}

// ============================================================================
// SETTINGS
// ============================================================================

export async function loadSchoolSettings(): Promise<SchoolSettings> {
  const cached = getLocalKvSync<SchoolSettings>('school_settings_v1');
  const localCursor = getSectionSyncCursor('settings');

  if (!isClientOffline()) {
    const meta = await fetchSyncMetaFromFirestore().catch(() => null);
    const remoteUpdatedAt = meta?.sections?.settings || '';
    const needsSync = shouldSyncSection({
      remoteUpdatedAt,
      localCursor,
      hasLocalData: Boolean(cached),
    });

    if (!needsSync && cached) {
      return { ...DEFAULT_SCHOOL_SETTINGS, ...cached };
    }

    const snap = await resilientGetDoc(doc(db, 'school_state', 'settings')).catch(() => null);
    if (snap?.exists()) {
      const merged = {
        ...DEFAULT_SCHOOL_SETTINGS,
        ...(snap.data() as Partial<SchoolSettings>),
      };
      setLocalKv('school_settings_v1', merged);
      setSectionSyncCursor('settings', remoteUpdatedAt || new Date().toISOString());
      return merged;
    }

    if (!cached && auth.currentUser?.emailVerified) {
      await setDoc(
        doc(db, 'school_state', 'settings'),
        { ...DEFAULT_SCHOOL_SETTINGS, updatedBy: resolveActiveActorUsername() },
        { merge: true }
      ).catch(() => {});
    }
  }

  return cached ? { ...DEFAULT_SCHOOL_SETTINGS, ...cached } : { ...DEFAULT_SCHOOL_SETTINGS };
}

export async function saveSchoolSettings(next: SchoolSettings): Promise<SchoolSettings> {
  const clean: SchoolSettings = {
    ...DEFAULT_SCHOOL_SETTINGS,
    ...next,
  };
  const now = new Date().toISOString();
  setLocalKv('school_settings_v1', clean);
  await setDoc(doc(db, 'school_state', 'settings'), {
    ...clean,
    updatedBy: resolveActiveActorUsername(),
    updatedAt: now,
  });
  const nextMeta = await bumpSyncMetaSection('settings').catch(() => null);
  setSectionSyncCursor('settings', nextMeta?.sections?.settings || now);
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
  void appendAuditLogToFirestore({
    actorUsername: event.actorUsername || 'system',
    actorName: event.actorName || event.actorUsername || 'النظام',
    actorRole: event.actorRole || 'owner',
    action: event.action,
    entityType: event.category,
    entityId: event.subjectId ? String(event.subjectId) : event.classId ? String(event.classId) : String(event.academicYearId),
    targetLabel: event.category,
    summary: event.summary,
  });
  notifyLocalSyncBus({ event });
  return event;
}

export async function listSyncEventsFromFirestore(options?: {
  yearId?: number | null;
  limitCount?: number;
  publishedOnly?: boolean;
}): Promise<SyncEvent[]> {
  const epoch = getLocalCacheEpoch();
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
  if (epoch === getLocalCacheEpoch() && hasAnyStoredRoleSession()) {
    setLocalBucket('sync_events_v1', filtered, epoch);
  }
  if (options?.limitCount && Number.isFinite(options.limitCount)) {
    return filtered.slice(0, options.limitCount);
  }
  return filtered;
}

const recentAuditDedupMap = new Map<string, number>();

export async function appendAuditLogToFirestore(params: {
  actorUsername: string;
  actorName?: string;
  actorRole?: string;
  operationType?: AuditLog['operationType'];
  targetLabel?: string;
  action: string;
  entityType: string;
  entityId: string;
  summary: string;
}): Promise<void> {
  const dedupKey = `${params.actorUsername}|${params.action}|${params.entityType}|${params.summary}`;
  const now = Date.now();
  const prevTs = recentAuditDedupMap.get(dedupKey);
  if (prevTs && now - prevTs < 3000) {
    return;
  }
  recentAuditDedupMap.set(dedupKey, now);
  if (recentAuditDedupMap.size > 120) {
    for (const [k, v] of recentAuditDedupMap.entries()) {
      if (now - v > 10000) recentAuditDedupMap.delete(k);
    }
  }

  const id = now * 100 + Math.floor(Math.random() * 100);
  const entry: AuditLog = {
    id,
    actorUsername: params.actorUsername || 'system',
    actorName: params.actorName || params.actorUsername || 'النظام',
    actorRole: params.actorRole || 'owner',
    operationType: params.operationType || classifyAuditOperation(params.action, params.summary),
    targetLabel: params.targetLabel || params.entityId || params.entityType,
    action: params.action,
    entityType: params.entityType,
    entityId: params.entityId,
    summary: params.summary,
    createdAt: new Date(now).toISOString(),
  };

  // Immediately update local cache so the Operations Log feels instantaneous
  const epoch = getLocalCacheEpoch();
  if (hasAnyStoredRoleSession()) {
    const existing = getLocalBucketSync<AuditLog>('audit_logs_v1') ?? [];
    const next = [entry, ...existing].slice(0, 500);
    setLocalBucket('audit_logs_v1', next, epoch);
  }

  await setDoc(doc(db, 'audit_logs', String(id)), entry).catch(() => {});
}

export async function listAuditLogsFromFirestore(limitCount = Number.POSITIVE_INFINITY): Promise<AuditLog[]> {
  const epoch = getLocalCacheEpoch();
  const cached = getLocalBucketSync<AuditLog>('audit_logs_v1') ?? [];
  const snap = await resilientGetDocs(collection(db, 'audit_logs')).catch(() => null);
  if (!snap) return cached;
  const byId = new Map<number, AuditLog>();
  for (const c of cached) {
    if (c?.id) byId.set(c.id, c);
  }
  snap.forEach((d) => {
    const data = d.data() as Partial<AuditLog>;
    if (!data.action) return;
    const id = Number(data.id || d.id) || 0;
    const summary = String(data.summary || '');
    const action = String(data.action);
    byId.set(id, {
      id,
      actorUsername: String(data.actorUsername || 'system'),
      actorName: data.actorName ? String(data.actorName) : undefined,
      actorRole: data.actorRole ? String(data.actorRole) : undefined,
      operationType: data.operationType || classifyAuditOperation(action, summary),
      targetLabel: data.targetLabel ? String(data.targetLabel) : undefined,
      action,
      entityType: String(data.entityType || ''),
      entityId: String(data.entityId || ''),
      summary,
      createdAt: String(data.createdAt || ''),
    });
  });
  const logs = Array.from(byId.values());
  logs.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || '') || b.id - a.id);
  if (epoch === getLocalCacheEpoch() && hasAnyStoredRoleSession()) {
    setLocalBucket('audit_logs_v1', logs.slice(0, 500), epoch);
  }
  return Number.isFinite(limitCount) ? logs.slice(0, limitCount) : logs;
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

export interface PublicTeacherIndexEntry {
  username: string;
  fullName: string;
  role: AdminRole;
  isActive: boolean;
  avatarUrl?: string | null;
  assignments?: TeacherAssignment[];
}

export async function loadAdminOwnerConfig(): Promise<AdminOwnerConfig | null> {
  const cached = getLocalKvSync<AdminOwnerConfig>('admin_owner_config_v1');
  if (isClientOffline()) return cached ?? null;
  const snap = await resilientGetDoc(doc(db, 'settings', 'adminConfig')).catch(() => null);
  if (!snap?.exists()) return cached ?? null;
  const data = snap.data() as Record<string, unknown>;
  const cfg: AdminOwnerConfig = {
    ownerEmail: data.ownerEmail ? String(data.ownerEmail).trim().toLowerCase() : null,
    ownerUid: data.ownerUid ? String(data.ownerUid).trim() : null,
    ownerUsername: String(data.ownerUsername || INITIAL_OWNER_USERNAME).trim().toLowerCase(),
    previousOwnerEmail: data.previousOwnerEmail
      ? String(data.previousOwnerEmail).trim().toLowerCase()
      : null,
    updatedAt: String(data.updatedAt || ''),
  };
  setLocalKv('admin_owner_config_v1', cfg);
  return cfg;
}

export async function prepareOwnerGoogleRebindToken(params: {
  admin: StoredAdminRecord;
  oldUid?: string | null;
  oldEmail?: string | null;
}): Promise<{ token: string }> {
  const token = generateRandomHex(20);
  const now = new Date().toISOString();
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();
  await setDoc(doc(db, 'settings', 'adminConfigRebind'), {
    token,
    ownerUsername: params.admin.username.trim().toLowerCase(),
    oldUid: params.oldUid || auth.currentUser?.uid || null,
    oldEmail:
      (params.oldEmail || auth.currentUser?.email || params.admin.googleEmail || '')
        .trim()
        .toLowerCase() || null,
    expiresAt,
    updatedAt: now,
  });
  return { token };
}

export async function syncPublicTeachersIndex(adminsInput?: StoredAdminRecord[]): Promise<void> {
  if (isClientOffline()) return;
  const list = adminsInput ?? getLocalBucketSync<StoredAdminRecord>('school_admins_v1') ?? [];
  if (list.length === 0) return;
  const teachers: PublicTeacherIndexEntry[] = list
    .filter((a) => a.isActive !== false)
    .map((a) => ({
      username: a.username,
      fullName: a.fullName,
      role: a.role,
      isActive: a.isActive,
      avatarUrl: a.avatarUrl ?? null,
      assignments: a.assignments ?? [],
    }));
  const payload = {
    teachers,
    updatedBy: resolveActiveActorUsername(),
    updatedAt: new Date().toISOString(),
  };
  setLocalKv('public_teachers_v1', payload);
  if (!auth.currentUser?.emailVerified) return;
  await setDoc(doc(db, 'school_state', 'public_teachers'), payload, { merge: true }).catch(() => {});
}

export async function listPublicTeachersFromFirestore(): Promise<PublicTeacherIndexEntry[]> {
  const cached = getLocalKvSync<{ teachers?: PublicTeacherIndexEntry[] }>('public_teachers_v1');
  if (!isClientOffline()) {
    const snap = await resilientGetDoc(doc(db, 'school_state', 'public_teachers')).catch(() => null);
    if (snap?.exists()) {
      const data = snap.data() as { teachers?: PublicTeacherIndexEntry[]; updatedAt?: string };
      if (Array.isArray(data?.teachers)) {
        setLocalKv('public_teachers_v1', data);
        return data.teachers;
      }
    }
  }
  return cached?.teachers ?? [];
}

export async function transferOwnerGoogleAccountInFirestore(params: {
  admin: StoredAdminRecord;
  newEmail: string;
  newUid: string;
  rebindToken?: string | null;
  sessionProof?: string | null;
}): Promise<StoredAdminRecord> {
  const cleanEmail = params.newEmail.trim().toLowerCase();
  const cleanUid = params.newUid.trim();
  const cleanUsername = params.admin.username.trim().toLowerCase();
  const now = new Date().toISOString();
  const existingConfig = await loadAdminOwnerConfig().catch(() => null);
  const previousOwnerEmail =
    existingConfig?.ownerEmail ??
    (params.admin.googleEmail ? params.admin.googleEmail.trim().toLowerCase() : null);

  await setDoc(doc(db, 'settings', 'adminConfig'), {
    ownerEmail: cleanEmail,
    ownerUid: cleanUid,
    ownerUsername: cleanUsername,
    previousOwnerEmail: previousOwnerEmail || null,
    updatedAt: now,
    ...(params.rebindToken ? { rebindToken: params.rebindToken } : {}),
    ...(params.sessionProof ? { sessionProof: params.sessionProof } : {}),
  });

  setLocalKv('admin_owner_config_v1', {
    ownerEmail: cleanEmail,
    ownerUid: cleanUid,
    ownerUsername: cleanUsername,
    previousOwnerEmail: previousOwnerEmail || null,
    updatedAt: now,
  });

  await setDoc(doc(db, 'admins', cleanUid), {
    uid: cleanUid,
    email: cleanEmail,
    role: 'owner',
    active: true,
  });

  const adminsSnap = await resilientGetDocs(collection(db, 'admins')).catch(() => null);
  if (adminsSnap) {
    const cleanups: Promise<unknown>[] = [];
    adminsSnap.forEach((d) => {
      const data = d.data() as Record<string, unknown>;
      if (d.id !== cleanUid && data?.role === 'owner') {
        cleanups.push(deleteDoc(d.ref).catch(() => {}));
      }
    });
    if (cleanups.length > 0) await Promise.all(cleanups);
  }

  await deleteDoc(doc(db, 'settings', 'adminConfigRebind')).catch(() => {});
  await setDoc(doc(db, 'settings', 'adminConfig'), {
    ownerEmail: cleanEmail,
    ownerUid: cleanUid,
    ownerUsername: cleanUsername,
    previousOwnerEmail: previousOwnerEmail || null,
    updatedAt: now,
  }).catch(() => {});

  const updated: StoredAdminRecord = {
    ...params.admin,
    googleEmail: cleanEmail,
  };
  await saveStoredAdmin(updated);

  await setDoc(
    doc(db, 'users', `staff_${cleanUsername}`),
    {
      id: `staff_${cleanUsername}`,
      role: 'admin',
      fullName: updated.fullName,
      username: cleanUsername,
      isActive: true,
      linkedGoogleEmail: cleanEmail,
      linkedGoogleUid: cleanUid,
      updatedAt: now,
    },
    { merge: true }
  ).catch(() => {});

  return updated;
}

export async function unlinkOwnerGoogleConfigInFirestore(params: {
  admin: StoredAdminRecord;
}): Promise<StoredAdminRecord> {
  const cleanUsername = params.admin.username.trim().toLowerCase();
  const previousEmail = params.admin.googleEmail
    ? params.admin.googleEmail.trim().toLowerCase()
    : null;
  const now = new Date().toISOString();

  const updated: StoredAdminRecord = {
    ...params.admin,
    googleEmail: null,
  };
  await saveStoredAdmin(updated);

  await setDoc(
    doc(db, 'users', `staff_${cleanUsername}`),
    {
      id: `staff_${cleanUsername}`,
      role: 'admin',
      fullName: updated.fullName,
      username: cleanUsername,
      isActive: true,
      linkedGoogleEmail: null,
      linkedGoogleUid: null,
      updatedAt: now,
    },
    { merge: true }
  ).catch(() => {});

  const adminsSnap = await resilientGetDocs(collection(db, 'admins')).catch(() => null);
  if (adminsSnap) {
    const deletes: Promise<unknown>[] = [];
    adminsSnap.forEach((d) => {
      const data = d.data() as Record<string, unknown>;
      if (data?.role === 'owner') {
        deletes.push(deleteDoc(d.ref).catch(() => {}));
      }
    });
    if (deletes.length > 0) await Promise.all(deletes);
  }

  await setDoc(doc(db, 'settings', 'adminConfig'), {
    ownerEmail: null,
    ownerUid: null,
    ownerUsername: cleanUsername,
    previousOwnerEmail: previousEmail,
    updatedAt: now,
  });

  setLocalKv('admin_owner_config_v1', {
    ownerEmail: null,
    ownerUid: null,
    ownerUsername: cleanUsername,
    previousOwnerEmail: previousEmail,
    updatedAt: now,
  });

  return updated;
}

export async function ensureInitialOwnerExists(): Promise<void> {
  if (isClientOffline()) return;
  if (!auth.currentUser || !auth.currentUser.emailVerified) return;
  if (!ownerSeedPromise) {
    ownerSeedPromise = (async () => {
      const [ownerDoc, ownerCfg] = await Promise.all([
        resilientGetDoc(doc(db, 'school_admins', INITIAL_OWNER_USERNAME)).catch(() => null),
        loadAdminOwnerConfig().catch(() => null),
      ]);
      if (!ownerDoc?.exists() && !ownerCfg) {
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
        }).catch(() => {});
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
  const epoch = getLocalCacheEpoch();
  const cached = getLocalBucketSync<StoredAdminRecord>('school_admins_v1');
  const localCursor = getSectionSyncCursor('admins');
  if (!isClientOffline()) {
    const meta = await fetchSyncMetaFromFirestore().catch(() => null);
    const remoteUpdatedAt = meta?.sections?.admins || '';
    if (
      !shouldSyncSection({
        remoteUpdatedAt,
        localCursor,
        hasLocalData: Boolean(cached && cached.length > 0),
      }) &&
      cached
    ) {
      return cached;
    }
    await ensureInitialOwnerExists();
    const snap = await resilientGetDocs(collection(db, 'school_admins')).catch(() => null);
    if (snap) {
      const list: StoredAdminRecord[] = [];
      snap.forEach((d) => {
        list.push(normalizeAdminRecord(d.data() as Record<string, unknown>, d.id));
      });
      list.sort((a, b) => {
        const order = (r: AdminRole) => (r === 'owner' ? 0 : r === 'supervisor' ? 1 : 2);
        return order(a.role) - order(b.role) || a.id - b.id;
      });
      if (epoch === getLocalCacheEpoch() && hasAnyStoredRoleSession()) {
        setLocalBucket('school_admins_v1', list, epoch);
        setSectionSyncCursor('admins', remoteUpdatedAt || new Date().toISOString(), 'global', epoch);
      }
      void syncPublicTeachersIndex(list).catch(() => {});
      return list;
    }
  }
  return cached ?? [];
}

export async function findStoredAdminByUsername(username: string): Promise<StoredAdminRecord | null> {
  await ensureInitialOwnerExists();
  const clean = username.trim().toLowerCase();
  if (!clean) return null;
  const cachedList = getLocalBucketSync<StoredAdminRecord>('school_admins_v1');
  if (isClientOffline() && cachedList) {
    return cachedList.find((a) => a.username.toLowerCase() === clean) ?? null;
  }
  let lastError: unknown = null;
  let direct = null;
  try {
    direct = await resilientGetDoc(doc(db, 'school_admins', clean));
  } catch (err) {
    lastError = err;
    logAuthFirestoreError({
      collection: 'school_admins',
      operation: 'get',
      error: err,
      query: `doc('school_admins', '${clean}')`,
    });
  }
  if (direct?.exists()) {
    return normalizeAdminRecord(direct.data() as Record<string, unknown>, direct.id);
  }
  if (clean === INITIAL_OWNER_USERNAME) {
    let ownerCfg = null;
    try {
      ownerCfg = await loadAdminOwnerConfig();
    } catch (err) {
      logAuthFirestoreError({
        collection: 'settings',
        operation: 'get',
        error: err,
        query: "doc('settings', 'adminConfig')",
      });
    }
    if (!ownerCfg && !lastError) {
      return {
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
        createdAt: new Date().toISOString(),
        lastLoginAt: null,
      };
    }
  }
  if (cachedList) {
    const cachedMatch = cachedList.find((a) => a.username.toLowerCase() === clean);
    if (cachedMatch) return cachedMatch;
  }
  try {
    const snap = await resilientGetDocs(collection(db, 'school_admins'));
    if (snap) {
      let found: StoredAdminRecord | null = null;
      snap.forEach((d) => {
        const rec = normalizeAdminRecord(d.data() as Record<string, unknown>, d.id);
        if (rec.username.toLowerCase() === clean) found = rec;
      });
      if (found) return found;
      lastError = null;
    }
  } catch (err) {
    lastError = err;
    logAuthFirestoreError({
      collection: 'school_admins',
      operation: 'query',
      error: err,
      query: "collection('school_admins')",
    });
  }
  if (lastError) {
    throw lastError;
  }
  return null;
}

export async function findStoredAdminById(id: number): Promise<StoredAdminRecord | null> {
  const all = await listStoredAdmins();
  return all.find((a) => a.id === id) ?? null;
}

export async function findStoredAdminByGoogleEmail(email: string): Promise<StoredAdminRecord | null> {
  const clean = email.trim().toLowerCase();
  if (!clean) return null;

  let lastError: unknown = null;
  let ownerCfg = null;
  try {
    ownerCfg = await loadAdminOwnerConfig();
  } catch (err) {
    logAuthFirestoreError({
      collection: 'settings',
      operation: 'get',
      error: err,
      query: "doc('settings', 'adminConfig')",
    });
  }
  if (ownerCfg?.ownerEmail && ownerCfg.ownerEmail === clean) {
    const ownerRec = await findStoredAdminByUsername(ownerCfg.ownerUsername || INITIAL_OWNER_USERNAME);
    if (ownerRec) return ownerRec;
  }

  if (!isClientOffline()) {
    try {
      const emailSnap = await resilientGetDocs(
        query(collection(db, 'school_admins'), where('googleEmail', '==', clean))
      );
      if (emailSnap && !emailSnap.empty) {
        const d = emailSnap.docs[0];
        return normalizeAdminRecord(d.data() as Record<string, unknown>, d.id);
      }
    } catch (err) {
      lastError = err;
      logAuthFirestoreError({
        collection: 'school_admins',
        operation: 'query',
        error: err,
        query: `collection('school_admins').where('googleEmail', '==', '${clean}')`,
      });
    }
  }

  const cachedList = getLocalBucketSync<StoredAdminRecord>('school_admins_v1');
  const cachedMatch = cachedList?.find((a) => a.googleEmail?.toLowerCase() === clean) ?? null;
  if (cachedMatch) return cachedMatch;

  if (!ownerCfg && clean === INITIAL_OWNER_EMAIL) {
    return findStoredAdminByUsername(INITIAL_OWNER_USERNAME);
  }
  if (lastError) {
    throw lastError;
  }
  return null;
}

export async function saveStoredAdmin(record: StoredAdminRecord): Promise<void> {
  const key = record.username.trim().toLowerCase();
  const normalizedGoogleEmail = record.googleEmail ? record.googleEmail.trim().toLowerCase() : null;
  await setDoc(
    doc(db, 'school_admins', key),
    { ...record, googleEmail: normalizedGoogleEmail },
    { merge: true }
  );
  const mappedRole = mapAdminRoleToUsersRole(record.role);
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
  ).catch((err) => {
    logAuthFirestoreError({
      collection: 'users',
      operation: 'update',
      error: err,
      query: `doc('users', 'staff_${key}')`,
    });
  });

  // Keep admins/{uid} synchronized when the signed-in user is the owner saving an owner/supervisor with matching email
  const fbUser = auth.currentUser;
  const currentEmail = (fbUser?.email || '').trim().toLowerCase();
  if (
    fbUser?.emailVerified &&
    normalizedGoogleEmail &&
    currentEmail === normalizedGoogleEmail &&
    (record.role === 'owner' || record.role === 'supervisor')
  ) {
    await setDoc(
      doc(db, 'admins', fbUser.uid),
      {
        uid: fbUser.uid,
        email: normalizedGoogleEmail,
        role: mapRoleToAdminDocRole(record.role),
        active: record.isActive !== false,
      },
      { merge: true }
    ).catch((err) => {
      logAuthFirestoreError({
        collection: 'admins',
        operation: 'update',
        error: err,
        query: `doc('admins', '${fbUser.uid}')`,
      });
    });
  }

  const prevAdmins = getLocalBucketSync<StoredAdminRecord>('school_admins_v1') ?? [];
  const nextAdmins = prevAdmins
    .filter((a) => a.username.toLowerCase() !== key)
    .concat({ ...record, googleEmail: normalizedGoogleEmail });
  setLocalBucket('school_admins_v1', nextAdmins);
  void syncPublicTeachersIndex(nextAdmins).catch(() => {});
  void bumpSyncMetaSection('admins').catch(() => {});
}

export async function deleteStoredAdmin(username: string): Promise<void> {
  const key = username.trim().toLowerCase();
  try {
    await deleteDoc(doc(db, 'school_admins', key));
  } catch (err) {
    logAuthFirestoreError({
      collection: 'school_admins',
      operation: 'delete',
      error: err,
      query: `doc('school_admins', '${key}')`,
    });
    throw err;
  }

  await deleteDoc(doc(db, 'users', `staff_${key}`)).catch((err) => {
    logAuthFirestoreError({
      collection: 'users',
      operation: 'delete',
      error: err,
      query: `doc('users', 'staff_${key}')`,
    });
  });

  const prevAdmins = getLocalBucketSync<StoredAdminRecord>('school_admins_v1') ?? [];
  const nextAdmins = prevAdmins.filter((a) => a.username.toLowerCase() !== key);
  setLocalBucket('school_admins_v1', nextAdmins);
  await syncPublicTeachersIndex(nextAdmins).catch(() => {});
  await bumpSyncMetaSection('admins', [key]).catch(() => {});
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
  const now = new Date().toISOString();
  await setDoc(doc(db, 'school_sessions', token), {
    token,
    username: admin.username,
    adminId: admin.id,
    role: admin.role,
    persistent: true,
    createdAt: now,
    expiresAt: '9999-12-31T23:59:59.000Z',
  });
  await saveStoredAdmin({ ...admin, lastLoginAt: now });
  return token;
}

export async function resolveFirestoreSession(token: string | null): Promise<StoredAdminRecord | null> {
  if (!token) return null;
  const offlineAdmin = loadOfflineAdminSession(token);
  if (isClientOffline()) {
    return offlineAdmin
      ? {
          ...offlineAdmin,
          passwordSalt: '',
          passwordHash: '',
        }
      : null;
  }

  const snap = await resilientGetDoc(doc(db, 'school_sessions', token)).catch(() => null);
  if (snap === null) {
    // Transient network error: preserve persistent login cleanly from local cache
    return offlineAdmin
      ? {
          ...offlineAdmin,
          passwordSalt: '',
          passwordHash: '',
        }
      : null;
  }
  if (!snap.exists()) return null;
  const data = snap.data() as { username?: string };
  if (!data?.username) return null;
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
): Student | null {
  const check = validateApprovedStudentCandidate(data, docId);
  if (!check.valid) {
    console.warn(`[StudentQuery] Skipping incomplete/placeholder student document ${docId}:`, data);
    return null;
  }

  const code = normalizeNationalId(check.inquiryCode);
  if (!code || isPlaceholderStudentName(check.fullName)) {
    return null;
  }

  const classId = check.classId;
  const sectionId = check.sectionId;
  const clsName =
    structure?.classes.find((c) => c.id === classId)?.name ||
    String(
      data.className ||
        (classId === 1 ? 'الرابع العلمي' : classId === 2 ? 'الخامس العلمي' : 'السادس العلمي')
    ).trim();
  const secName =
    structure?.sections.find((s) => s.id === sectionId)?.name ||
    String(data.sectionName || (sectionId === 2 ? 'ب' : 'أ')).trim();

  const numericId =
    Number.isSafeInteger(Number(data.id)) && Number(data.id) > 0
      ? Number(data.id)
      : deriveDeterministicStudentId(code);

  const explicitYearId = Number(data.academicYearId);
  const resolvedYearId =
    Number.isFinite(explicitYearId) && explicitYearId > 0
      ? explicitYearId
      : structure?.years.find((y) => y.isCurrent)?.id || 1;

  return {
    id: numericId,
    academicYearId: resolvedYearId,
    fullName: check.fullName,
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
  const epoch = getLocalCacheEpoch();
  const stStruct = structure || (await loadSchoolStructure());
  const rawCached = getLocalBucketSync<Student>('all_students_v1');
  const cached = rawCached
    ? rawCached.filter(
        (s) =>
          Boolean(s?.inquiryCode) &&
          !isPlaceholderStudentName(s?.fullName) &&
          Number(s?.classId) >= 1 &&
          Number(s?.sectionId) >= 1
      )
    : null;
  const localCursor = getSectionSyncCursor('students');

  if (isClientOffline()) {
    return cached ?? [];
  }

  const meta = await fetchSyncMetaFromFirestore().catch(() => null);
  const remoteUpdatedAt = meta?.sections?.students || '';
  const needsSync = shouldSyncSection({
    remoteUpdatedAt,
    localCursor,
    hasLocalData: Boolean(cached),
  });

  if (!needsSync && cached) {
    return cached;
  }

  const isDelta = Boolean(cached && localCursor);
  const studentMap = new Map<string, Student>();
  const deletedKeys = isDelta
    ? collectDeletedIdsSince(meta?.tombstones?.students, localCursor)
    : new Set<string>();

  if (cached && isDelta) {
    for (const s of cached) {
      const yrKey = buildStudentYearMapKey(s.academicYearId, s.inquiryCode);
      if (!deletedKeys.has(yrKey) && !deletedKeys.has(s.inquiryCode)) {
        studentMap.set(yrKey, s);
      }
    }
  }

  try {
    // Authoritative source ONLY: `students` collection. Never merge `users` collection.
    const studentsSnap = await resilientGetDocs(
      isDelta
        ? query(collection(db, 'students'), where('updatedAt', '>', localCursor))
        : collection(db, 'students')
    ).catch((err) => {
      console.error('[StudentsQuery] Failed to fetch students collection:', err);
      return null;
    });

    if (studentsSnap) {
      studentsSnap.forEach((d) => {
        const data = d.data() as Record<string, unknown>;
        const student = normalizeStudentDoc(d.id, data, stStruct);
        if (!student) return;
        const yrKey = buildStudentYearMapKey(student.academicYearId, student.inquiryCode);
        if (student.inquiryCode && !deletedKeys.has(yrKey) && !deletedKeys.has(d.id)) {
          const yearObj = stStruct.years.find((y) => y.id === student.academicYearId);
          const expectedCompositeId = buildStudentCompositeDocId(
            student.inquiryCode,
            yearObj?.name,
            student.academicYearId
          );
          // Prefer year-composite document over legacy fallback if both exist
          if (!studentMap.has(yrKey) || d.id === expectedCompositeId) {
            studentMap.set(yrKey, student);
          }
        }
      });
    }
  } catch (err) {
    console.error('[StudentsQuery] General error listing all students from Firestore:', err);
  }

  const list = sortStudentsAlphabetically(Array.from(studentMap.values()));
  if (epoch === getLocalCacheEpoch() && hasAnyStoredRoleSession()) {
    setLocalBucket('all_students_v1', list, epoch);
    setSectionSyncCursor('students', remoteUpdatedAt || new Date().toISOString(), 'global', epoch);
  }
  return list;
}

export async function listYearStudentsFromFirestore(
  yearId: number,
  structure?: StoredStructure
): Promise<Student[]> {
  const all = await listAllStudentsFromFirestore(structure);
  return all.filter((s) => s.academicYearId === yearId);
}

/**
 * Fetches strictly a SINGLE admin-approved student record by inquiryCode/nationalId for a target year
 * from the `students` collection ONLY. Never reads `users/student_*` as a student fallback.
 */
export async function getSingleStudentFromFirestore(
  inquiryCode: string,
  yearId?: number | null,
  structure?: StoredStructure
): Promise<Student | null> {
  const code = normalizeCompactId(inquiryCode) || normalizeNationalId(inquiryCode);
  if (!code) return null;
  const stStruct = structure || (await loadSchoolStructure());
  const bucketKey = `scoped_student:${code}:${yearId ?? 'any'}`;
  const rawCached = getLocalKvSync<Student>(bucketKey);
  const cached =
    rawCached &&
    !isPlaceholderStudentName(rawCached.fullName) &&
    Number(rawCached.classId) >= 1 &&
    Number(rawCached.sectionId) >= 1
      ? rawCached
      : null;
  if (rawCached && !cached) {
    removeLocalKv(bucketKey);
  }
  const scopeSuffix = `student_${code}_y${yearId ?? 'any'}`;
  const localCursor = getSectionSyncCursor('students', scopeSuffix);

  if (!isClientOffline()) {
    const meta = await fetchSyncMetaFromFirestore().catch(() => null);
    const remoteUpdatedAt = meta?.sections?.students || '';
    const deleted = collectDeletedIdsSince(meta?.tombstones?.students, localCursor);
    if (
      (yearId && deleted.has(buildStudentYearMapKey(yearId, code))) ||
      (!yearId && deleted.has(code))
    ) {
      return null;
    }

    const needsSync = shouldSyncSection({
      remoteUpdatedAt,
      localCursor,
      hasLocalData: Boolean(cached),
    });

    if (!needsSync && cached) {
      if (!yearId || !cached.academicYearId || cached.academicYearId === yearId) return cached;
    }

    const saveMatch = (stu: Student) => {
      setLocalKv(bucketKey, stu);
      setSectionSyncCursor('students', remoteUpdatedAt || new Date().toISOString(), scopeSuffix);
      return stu;
    };

    const safeCode = sanitizeDocIdSegment(code, 'student');
    const orderedYears = yearId
      ? stStruct.years.filter((y) => y.id === yearId)
      : [
          ...stStruct.years.filter((y) => y.isCurrent),
          ...stStruct.years.filter((y) => !y.isCurrent).sort((a, b) => b.id - a.id),
        ];

    const candidateDocIds = new Set<string>();
    for (const yr of orderedYears) {
      candidateDocIds.add(buildStudentCompositeDocId(code, yr.name, yr.id));
      candidateDocIds.add(`${safeCode}_y${yr.id}`);
    }
    candidateDocIds.add(code);

    let firstError: unknown = null;
    let firstErrorKind: 'permission' | 'network' | 'auth' | 'unknown' | null = null;
    const recordError = (err: unknown) => {
      const classified = classifyFirestoreError(err, 'students');
      if (
        !firstError ||
        (firstErrorKind !== 'permission' && classified.kind === 'permission') ||
        (firstErrorKind !== 'permission' &&
          firstErrorKind !== 'network' &&
          classified.kind === 'network')
      ) {
        firstError = err;
        firstErrorKind =
          classified.kind === 'not_found' ? 'unknown' : classified.kind;
      }
    };

    const matchedStudents: Student[] = [];
    const seenDocIds = new Set<string>();
    const collectCandidate = (docId: string, raw: Record<string, unknown> | undefined) => {
      if (!raw || seenDocIds.has(docId)) return;
      seenDocIds.add(docId);
      if (!matchesIdentityRecord(docId, raw, code)) return;
      const stu = normalizeStudentDoc(docId, raw, stStruct);
      if (stu) matchedStudents.push(stu);
    };

    for (const candidateId of candidateDocIds) {
      try {
        const snap = await resilientGetDoc(doc(db, 'students', candidateId));
        if (snap && snap.exists()) {
          collectCandidate(snap.id, snap.data() as Record<string, unknown>);
          const exact = pickIdentityByYear(matchedStudents, yearId, false);
          if (exact && (!yearId || !exact.academicYearId || exact.academicYearId === yearId)) {
            return saveMatch(exact);
          }
        }
      } catch (err) {
        recordError(err);
      }
    }

    const numericCode = parseNumericId(code);
    const searchFields = ['inquiryCode', 'nationalId', 'code', 'studentId'] as const;
    const searchValues: Array<string | number> = numericCode !== null ? [code, numericCode] : [code];

    if (auth.currentUser) {
      for (const field of searchFields) {
        for (const val of searchValues) {
          try {
            const qSnap = await resilientGetDocs(
              query(collection(db, 'students'), where(field, '==', val))
            );
            qSnap?.forEach((d) => collectCandidate(d.id, d.data() as Record<string, unknown>));
          } catch (err) {
            recordError(err);
          }
        }
      }
    } else if (matchedStudents.length === 0) {
      // Even without a signed-in user, try string/numeric lookup by inquiryCode/nationalId so rules permitting public reads work cleanly
      for (const field of ['inquiryCode', 'nationalId'] as const) {
        for (const val of searchValues) {
          try {
            const qSnap = await resilientGetDocs(
              query(collection(db, 'students'), where(field, '==', val))
            );
            qSnap?.forEach((d) => collectCandidate(d.id, d.data() as Record<string, unknown>));
          } catch (err) {
            recordError(err);
          }
        }
      }
    }

    if (matchedStudents.length > 0) {
      const best =
        pickBestApprovedStudentRecord(matchedStudents, yearId) ??
        pickIdentityByYear(matchedStudents, yearId, false);
      if (best) {
        return saveMatch(best);
      }
    }

    if (firstError) {
      if (cached) return cached;
      throw firstError;
    }

    // Online authoritative query succeeded with zero matches: clear stale cache
    if (auth.currentUser) {
      removeLocalKv(bucketKey);
    }
    return null;
  }

  return cached ?? null;
}

export async function findStudentByInquiryCodeOrId(
  queryCodeOrId: string | number,
  yearId?: number | null,
  structure?: StoredStructure
): Promise<Student | null> {
  const stStruct = structure || (await loadSchoolStructure());
  if (typeof queryCodeOrId === 'string' && queryCodeOrId.trim()) {
    const single = await getSingleStudentFromFirestore(queryCodeOrId.trim(), yearId, stStruct);
    if (single && (!yearId || single.academicYearId === yearId)) return single;
  }
  const all = await listAllStudentsFromFirestore(stStruct);
  const candidates = yearId ? all.filter((s) => s.academicYearId === yearId) : all;

  if (typeof queryCodeOrId === 'number') {
    return candidates.find((s) => s.id === queryCodeOrId) ?? null;
  }

  const raw = normalizeNationalId(String(queryCodeOrId));
  const byCode = candidates.find((s) => normalizeNationalId(s.inquiryCode) === raw);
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
  const code = normalizeNationalId(params.inquiryCode);
  const prevCode = params.previousInquiryCode ? normalizeNationalId(params.previousInquiryCode) : undefined;
  const stStruct = params.structure || (await loadSchoolStructure());
  const yearObj = stStruct.years.find((y) => y.id === params.academicYearId);
  const targetDocId = buildStudentCompositeDocId(code, yearObj?.name, params.academicYearId);
  const clsName = stStruct.classes.find((c) => c.id === params.classId)?.name || 'السادس العلمي';
  const secName = stStruct.sections.find((s) => s.id === params.sectionId)?.name || 'أ';
  const now = new Date().toISOString();
  const numericId = params.id && params.id > 0 ? params.id : deriveDeterministicStudentId(code);
  const cleanWhatsapp = params.parentWhatsapp !== undefined ? String(params.parentWhatsapp).trim() : undefined;

  const docPayload = {
    id: numericId,
    inquiryCode: code,
    nationalId: code,
    fullName: params.fullName.trim(),
    name: params.fullName.trim(),
    academicYearId: params.academicYearId,
    academicYear: yearObj?.name || '',
    classId: params.classId,
    className: clsName,
    sectionId: params.sectionId,
    sectionName: secName,
    isActive: params.isActive,
    ...(cleanWhatsapp !== undefined ? { parentWhatsapp: cleanWhatsapp } : {}),
    notes: params.notes.trim(),
    updatedBy: resolveActiveActorUsername(),
    updatedAt: now,
  };

  if (prevCode && prevCode !== code) {
    const prevCompositeId = buildStudentCompositeDocId(prevCode, yearObj?.name, params.academicYearId);
    await setDoc(doc(db, 'students', targetDocId), { ...docPayload, createdAt: now }, { merge: true });
    await deleteDoc(doc(db, 'students', prevCompositeId)).catch(() => {});

    const legacyPrevSnap = await resilientGetDoc(doc(db, 'students', prevCode)).catch(() => null);
    if (
      legacyPrevSnap?.exists() &&
      Number((legacyPrevSnap.data() as Record<string, unknown>)?.academicYearId || 1) === params.academicYearId
    ) {
      await deleteDoc(legacyPrevSnap.ref).catch(() => {});
    }

    const yearPrefix = params.academicYearId > 1 ? `y${params.academicYearId}_` : '';
    const [gSnap, attSnap, dirSnap, qSnap] = await Promise.all([
      resilientGetDocs(query(collection(db, 'grades'), where('inquiryCode', '==', prevCode))),
      resilientGetDocs(query(collection(db, 'attendance'), where('inquiryCode', '==', prevCode))),
      resilientGetDoc(doc(db, 'attendance_direct', yearPrefix ? `${yearPrefix}${prevCode}` : prevCode)),
      resilientGetDoc(doc(db, 'grade6_qualifications', `${params.academicYearId}_${prevCode}`)),
    ]);

    const batch = writeBatch(db);
    gSnap?.docs.forEach((d) => {
      const gd = d.data();
      if (Number(gd.academicYearId || 1) !== params.academicYearId) return;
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
      if (Number(ad.academicYearId || 1) !== params.academicYearId) return;
      const newDocId = `${yearPrefix}${code}_${ad.date}_${ad.lessonNumber}`;
      batch.set(
        doc(db, 'attendance', newDocId),
        { ...ad, inquiryCode: code, studentId: numericId, studentName: docPayload.fullName },
        { merge: true }
      );
      batch.delete(d.ref);
    });
    if (dirSnap?.exists() && Number(dirSnap.data()?.academicYearId || 1) === params.academicYearId) {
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
    const existingSnap = await resilientGetDoc(doc(db, 'students', targetDocId)).catch(() => null);
    await setDoc(
      doc(db, 'students', targetDocId),
      {
        ...docPayload,
        ...(existingSnap?.exists() ? {} : { createdAt: now }),
      },
      { merge: true }
    );
    const legacySnap = await resilientGetDoc(doc(db, 'students', code)).catch(() => null);
    if (
      legacySnap?.exists() &&
      legacySnap.id !== targetDocId &&
      Number((legacySnap.data() as Record<string, unknown>)?.academicYearId || 1) === params.academicYearId
    ) {
      await deleteDoc(legacySnap.ref).catch(() => {});
    }
  }

  const currentYearObj = resolveDefaultAcademicYear(stStruct.years);
  const isTargetCurrentYear = !currentYearObj || currentYearObj.id === params.academicYearId;
  const existingUserSnap = isTargetCurrentYear
    ? null
    : await resilientGetDoc(doc(db, 'users', `student_${code}`)).catch(() => null);

  if (isTargetCurrentYear || !existingUserSnap?.exists()) {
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
  }

  const normalized = normalizeStudentDoc(targetDocId, docPayload, stStruct);
  if (!normalized) {
    throw new Error('بيانات الطالب غير مكتملة ولا يمكن حفظها.');
  }
  const cachedStudents = getLocalBucketSync<Student>('all_students_v1');
  if (cachedStudents) {
    const newYrKey = buildStudentYearMapKey(params.academicYearId, code);
    const oldYrKey = prevCode ? buildStudentYearMapKey(params.academicYearId, prevCode) : newYrKey;
    const filtered = cachedStudents.filter((s) => {
      const k = buildStudentYearMapKey(s.academicYearId, s.inquiryCode);
      return k !== newYrKey && k !== oldYrKey;
    });
    setLocalBucket('all_students_v1', sortStudentsAlphabetically([...filtered, normalized]));
  }
  await bumpSyncMetaSection(
    'students',
    prevCode && prevCode !== code
      ? [buildStudentYearMapKey(params.academicYearId, prevCode)]
      : undefined
  ).catch(() => {});

  return normalized;
}

export async function deleteStudentCascadeFromFirestore(
  inquiryCode: string,
  academicYearId?: number,
  studentNumericId?: number
): Promise<void> {
  const code = normalizeNationalId(inquiryCode);
  if (!code) return;

  const stStruct = await loadSchoolStructure();
  const yearObj = academicYearId ? stStruct.years.find((y) => y.id === academicYearId) : undefined;
  const targetCompositeId = academicYearId
    ? buildStudentCompositeDocId(code, yearObj?.name, academicYearId)
    : code;
  const safeCode = sanitizeDocIdSegment(code, 'student');

  const matchesYear = (data: Record<string, unknown>) =>
    !academicYearId || Number(data.academicYearId || 1) === academicYearId;

  const candidateDocRefs = new Map<string, ReturnType<typeof doc>>();
  candidateDocRefs.set(targetCompositeId, doc(db, 'students', targetCompositeId));
  if (academicYearId) {
    const altYearDocId = `${safeCode}_y${academicYearId}`;
    candidateDocRefs.set(altYearDocId, doc(db, 'students', altYearDocId));
  }

  const [byInquirySnap, byNationalSnap, legacySnap] = await Promise.all([
    resilientGetDocs(query(collection(db, 'students'), where('inquiryCode', '==', code))).catch(() => null),
    resilientGetDocs(query(collection(db, 'students'), where('nationalId', '==', code))).catch(() => null),
    targetCompositeId !== code
      ? resilientGetDoc(doc(db, 'students', code)).catch(() => null)
      : Promise.resolve(null),
  ]);

  const deletedStudentDocIds: string[] = [];
  for (const snap of [byInquirySnap, byNationalSnap]) {
    snap?.docs.forEach((d) => {
      const data = d.data() as Record<string, unknown>;
      const docCode = normalizeNationalId(String(data.inquiryCode || data.nationalId || ''));
      const docNumId = Number(data.id || 0);
      if (
        matchesYear(data) &&
        (docCode === code || (studentNumericId && docNumId === studentNumericId))
      ) {
        candidateDocRefs.set(d.id, d.ref);
      }
    });
  }
  if (legacySnap?.exists()) {
    const legacyData = legacySnap.data() as Record<string, unknown>;
    if (matchesYear(legacyData)) {
      candidateDocRefs.set(legacySnap.id, legacySnap.ref);
    }
  }

  for (const [docId, ref] of candidateDocRefs.entries()) {
    await deleteDoc(ref);
    deletedStudentDocIds.push(docId);
  }

  const [gradesSnap, dailySnap, objSnap] = await Promise.all([
    resilientGetDocs(query(collection(db, 'grades'), where('inquiryCode', '==', code))),
    resilientGetDocs(query(collection(db, 'attendance'), where('inquiryCode', '==', code))),
    resilientGetDocs(query(collection(db, 'objections'), where('inquiryCode', '==', code))),
  ]);

  const matchingGrades = gradesSnap ? gradesSnap.docs.filter((d) => matchesYear(d.data())) : [];
  const matchingDaily = dailySnap ? dailySnap.docs.filter((d) => matchesYear(d.data())) : [];
  const matchingObjs = objSnap ? objSnap.docs.filter((d) => matchesYear(d.data())) : [];

  const deletedGradeIds = matchingGrades.map((d) => String(deriveDeterministicStudentId(d.id)));
  const deletedDailyIds = matchingDaily.map((d) => String(deriveDeterministicStudentId(d.id)));

  const docsToDelete = [
    ...matchingGrades.map((d) => d.ref),
    ...matchingDaily.map((d) => d.ref),
    ...matchingObjs.map((d) => d.ref),
  ];
  const deletedDirectIds: string[] = [];
  if (!academicYearId || academicYearId === 1) {
    docsToDelete.push(doc(db, 'attendance_direct', code));
    deletedDirectIds.push(String(deriveDeterministicStudentId(code)));
  }
  if (academicYearId) {
    if (academicYearId > 1) {
      const yKey = `y${academicYearId}_${code}`;
      docsToDelete.push(doc(db, 'attendance_direct', yKey));
      deletedDirectIds.push(String(deriveDeterministicStudentId(yKey)));
    }
    docsToDelete.push(doc(db, 'grade6_qualifications', `${academicYearId}_${code}`));
  }

  for (let i = 0; i < docsToDelete.length; i += 400) {
    const batch = writeBatch(db);
    docsToDelete.slice(i, i + 400).forEach((ref) => batch.delete(ref));
    await batch.commit();
  }

  // Delete `users/student_${code}` when no remaining approved student record exists for this code
  const remainingSnap = await resilientGetDocs(
    query(collection(db, 'students'), where('inquiryCode', '==', code))
  ).catch(() => null);
  const hasRemainingApproved = Boolean(
    remainingSnap?.docs.some((d) => validateApprovedStudentCandidate(d.data(), d.id).valid)
  );
  if (!hasRemainingApproved) {
    await deleteDoc(doc(db, 'users', `student_${code}`)).catch(() => {});
  }
  removeLocalKv(`scoped_student:${code}:${academicYearId ?? 'any'}`);
  removeLocalKv(`scoped_student:${code}:any`);

  const cachedStudents = getLocalBucketSync<Student>('all_students_v1');
  if (cachedStudents) {
    setLocalBucket(
      'all_students_v1',
      cachedStudents.filter((s) => {
        if (studentNumericId && s.id === studentNumericId && (!academicYearId || s.academicYearId === academicYearId)) {
          return false;
        }
        return academicYearId
          ? buildStudentYearMapKey(s.academicYearId, s.inquiryCode) !==
              buildStudentYearMapKey(academicYearId, code)
          : normalizeNationalId(s.inquiryCode) !== code;
      })
    );
  }
  const studentTombstone = academicYearId
    ? buildStudentYearMapKey(academicYearId, code)
    : code;
  await bumpSyncMetaSections(['students', 'grades', 'attendance'], {
    students: Array.from(new Set([studentTombstone, targetCompositeId, ...deletedStudentDocIds])),
    grades: deletedGradeIds,
    attendance: [...deletedDailyIds, ...deletedDirectIds],
  }).catch(() => {});
}

// ============================================================================
// GRADES (Doc ID = `${yearPrefix}${inquiryCode}_${subjectId}_${examId}`)
// ============================================================================

export async function listYearGradesFromFirestore(
  yearId: number,
  studentsByCode?: Map<string, Student>
): Promise<GradeRecord[]> {
  const stuList = studentsByCode ? null : await listYearStudentsFromFirestore(yearId);
  const codeMap =
    studentsByCode || new Map((stuList || []).map((s) => [s.inquiryCode, s]));

  const allGrades = await syncCollectionWithDelta<GradeRecord>({
    section: 'grades',
    bucketKey: 'all_grades_v1',
    collectionName: 'grades',
    getId: (docId) => String(deriveDeterministicStudentId(docId)),
    itemId: (item) => item.id,
    normalize: (docId, data) => {
      const docYearId = Number(data.academicYearId) || 1;
      const code = String(data.inquiryCode || '').trim();
      if (!code) return null;
      const stu = codeMap.get(code);
      const studentId = stu?.id || (Number(data.studentId) || deriveDeterministicStudentId(code));
      if (!studentId) return null;
      const subjectId = Number(data.subjectId);
      const examId = Number(data.examId);
      if (!Number.isInteger(subjectId) || !Number.isInteger(examId)) return null;
      return {
        id: deriveDeterministicStudentId(docId),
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
      };
    },
  });

  return allGrades.filter((g) => g.academicYearId === yearId);
}

/**
 * Student/Parent scoped grades query: reads ONLY this student's own grade docs
 * when remote `grades` timestamp changed; serves 100% from IndexedDB otherwise.
 */
export async function listSingleStudentGradesFromFirestore(
  yearId: number,
  student: Student
): Promise<GradeRecord[]> {
  const code = student.inquiryCode.trim();
  const bucketKey = `scoped_grades:${code}`;
  const scopeSuffix = `student_${code}`;
  const localItems = getLocalBucketSync<GradeRecord>(bucketKey);
  const localCursor = getSectionSyncCursor('grades', scopeSuffix);

  if (!isClientOffline()) {
    const meta = await fetchSyncMetaFromFirestore().catch(() => null);
    const remoteUpdatedAt = meta?.sections?.grades || '';
    const needsSync = shouldSyncSection({
      remoteUpdatedAt,
      localCursor,
      hasLocalData: Array.isArray(localItems),
    });

    if (needsSync) {
      const snap = await resilientGetDocs(
        query(collection(db, 'grades'), where('inquiryCode', '==', code))
      ).catch(() => null);
      if (snap) {
        const list: GradeRecord[] = [];
        snap.forEach((d) => {
          const data = d.data() as Record<string, unknown>;
          const subjectId = Number(data.subjectId);
          const examId = Number(data.examId);
          if (!Number.isInteger(subjectId) || !Number.isInteger(examId)) return;
          list.push({
            id: deriveDeterministicStudentId(d.id),
            academicYearId: Number(data.academicYearId) || 1,
            studentId: student.id,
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
        setLocalBucket(bucketKey, list);
        setSectionSyncCursor('grades', remoteUpdatedAt || new Date().toISOString(), scopeSuffix);
        return list.filter((g) => g.academicYearId === yearId);
      }
    }
  }

  return (localItems ?? []).filter((g) => g.academicYearId === yearId);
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
  const upsertedRecords: GradeRecord[] = [];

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
          updatedBy: resolveActiveActorUsername(params.updatedBy),
          updatedAt: now,
          publishedAt: entry.status === 'published' ? now : null,
        },
        { merge: true }
      );
      upsertedRecords.push({
        id: deriveDeterministicStudentId(docId),
        academicYearId: params.academicYearId,
        studentId: entry.student.id,
        subjectId: params.subjectId,
        examId: params.examId,
        score: entry.score,
        status: entry.status,
        notes: entry.notes,
        updatedBy: params.updatedBy,
        updatedAt: now,
        publishedAt: entry.status === 'published' ? now : null,
      });
    }
    await batch.commit();
  }

  const cachedAll = getLocalBucketSync<GradeRecord>('all_grades_v1');
  if (cachedAll && upsertedRecords.length > 0) {
    setLocalBucket(
      'all_grades_v1',
      mergeDeltaRecords({
        localItems: cachedAll,
        deltaItems: upsertedRecords,
        getId: (item) => item.id ?? `${item.academicYearId}_${item.studentId}`,
      })
    );
  }
  await bumpSyncMetaSection('grades').catch(() => {});

  return { savedCount: params.entries.length };
}

// ============================================================================
// GRADE 6 MINISTERIAL QUALIFICATION & EXEMPTIONS
// ============================================================================

export async function listGrade6QualificationsFromFirestore(yearId: number): Promise<{
  subjectQualifications: Grade6SubjectQualification[];
  overallQualifications: Grade6OverallQualification[];
}> {
  type QualDoc = {
    id: string;
    academicYearId: number;
    studentId: number;
    overallQualification?: Grade6OverallQualification;
    subjectQualifications?: Grade6SubjectQualification[];
  };

  const docs = await syncCollectionWithDelta<QualDoc>({
    section: 'grades',
    bucketKey: 'all_quals_v1',
    collectionName: 'grade6_qualifications',
    scopeSuffix: 'quals_global',
    getId: (id) => id,
    itemId: (it) => it.id,
    normalize: (docId, data) => {
      const docYearId = Number(data.academicYearId || 1);
      const studentId = Number(
        data.studentId || deriveDeterministicStudentId(String(data.inquiryCode || docId))
      );
      return {
        id: docId,
        academicYearId: docYearId,
        studentId,
        overallQualification: data.overallQualification as Grade6OverallQualification | undefined,
        subjectQualifications: Array.isArray(data.subjectQualifications)
          ? (data.subjectQualifications as Grade6SubjectQualification[])
          : undefined,
      };
    },
  });

  const subjectQualifications: Grade6SubjectQualification[] = [];
  const overallQualifications: Grade6OverallQualification[] = [];
  for (const d of docs) {
    if (d.academicYearId !== yearId) continue;
    if (d.overallQualification) {
      overallQualifications.push({
        ...d.overallQualification,
        academicYearId: yearId,
        studentId: d.studentId,
      });
    }
    if (d.subjectQualifications) {
      for (const sq of d.subjectQualifications) {
        subjectQualifications.push({
          ...sq,
          academicYearId: yearId,
          studentId: d.studentId,
        });
      }
    }
  }
  return { subjectQualifications, overallQualifications };
}

export async function listSingleStudentGrade6QualificationFromFirestore(
  yearId: number,
  student: Student
): Promise<{
  subjectQualifications: Grade6SubjectQualification[];
  overallQualification: Grade6OverallQualification | null;
}> {
  const code = student.inquiryCode.trim();
  const docId = `${yearId}_${code}`;
  const bucketKey = `scoped_qual:${docId}`;
  const cached = getLocalKvSync<{
    subjectQualifications: Grade6SubjectQualification[];
    overallQualification: Grade6OverallQualification | null;
  }>(bucketKey);
  const localCursor = getSectionSyncCursor('grades', `qual_${docId}`);

  if (!isClientOffline()) {
    const meta = await fetchSyncMetaFromFirestore().catch(() => null);
    const remoteUpdatedAt = meta?.sections?.grades || '';
    if (
      shouldSyncSection({
        remoteUpdatedAt,
        localCursor,
        hasLocalData: Boolean(cached),
      })
    ) {
      const snap = await resilientGetDoc(doc(db, 'grade6_qualifications', docId)).catch(() => null);
      const result = {
        subjectQualifications: [] as Grade6SubjectQualification[],
        overallQualification: null as Grade6OverallQualification | null,
      };
      if (snap?.exists()) {
        const data = snap.data() as Record<string, any>;
        if (data.overallQualification) {
          result.overallQualification = {
            ...(data.overallQualification as Grade6OverallQualification),
            academicYearId: yearId,
            studentId: student.id,
          };
        }
        if (Array.isArray(data.subjectQualifications)) {
          result.subjectQualifications = data.subjectQualifications.map(
            (sq: Grade6SubjectQualification) => ({
              ...sq,
              academicYearId: yearId,
              studentId: student.id,
            })
          );
        }
      }
      setLocalKv(bucketKey, result);
      setSectionSyncCursor('grades', remoteUpdatedAt || new Date().toISOString(), `qual_${docId}`);
      return result;
    }
  }

  return cached ?? { subjectQualifications: [], overallQualification: null };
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
          updatedBy: resolveActiveActorUsername(),
          updatedAt: now,
        },
        { merge: true }
      );
    }
    await batch.commit();
  }
  await bumpSyncMetaSection('grades').catch(() => {});
}

export async function listExemptionsFromFirestore(
  yearId: number,
  classId?: number | null
): Promise<{
  subjectExemptions: SubjectExemption[];
  overallExemptions: OverallExemption[];
}> {
  type ExDoc = {
    id: string;
    academicYearId: number;
    classId: number;
    studentId: number;
    overallExemption?: OverallExemption;
    subjectExemptions?: SubjectExemption[];
  };

  const docs = await syncCollectionWithDelta<ExDoc>({
    section: 'grades',
    bucketKey: 'all_exemptions_v1',
    collectionName: 'exemptions',
    scopeSuffix: 'exemptions_global',
    getId: (id) => id,
    itemId: (it) => it.id,
    normalize: (docId, data) => {
      const docYearId = Number(data.academicYearId || 1);
      const studentId = Number(
        data.studentId || deriveDeterministicStudentId(String(data.inquiryCode || docId))
      );
      return {
        id: docId,
        academicYearId: docYearId,
        classId: Number(data.classId || 0),
        studentId,
        overallExemption: data.overallExemption as OverallExemption | undefined,
        subjectExemptions: Array.isArray(data.subjectExemptions)
          ? (data.subjectExemptions as SubjectExemption[])
          : undefined,
      };
    },
  });

  const subjectExemptions: SubjectExemption[] = [];
  const overallExemptions: OverallExemption[] = [];
  for (const d of docs) {
    if (d.academicYearId !== yearId) continue;
    if (classId && d.classId !== classId) continue;
    if (d.overallExemption) {
      overallExemptions.push({
        ...d.overallExemption,
        academicYearId: yearId,
        studentId: d.studentId,
      });
    }
    if (d.subjectExemptions) {
      for (const se of d.subjectExemptions) {
        subjectExemptions.push({
          ...se,
          academicYearId: yearId,
          studentId: d.studentId,
        });
      }
    }
  }
  return { subjectExemptions, overallExemptions };
}

export async function listSingleStudentExemptionsFromFirestore(
  yearId: number,
  student: Student
): Promise<{
  subjectExemptions: SubjectExemption[];
  overallExemption: OverallExemption | null;
}> {
  const code = student.inquiryCode.trim();
  const docId = `${yearId}_${student.classId}_${code}`;
  const bucketKey = `scoped_exemptions:${docId}`;
  const cached = getLocalKvSync<{
    subjectExemptions: SubjectExemption[];
    overallExemption: OverallExemption | null;
  }>(bucketKey);
  const localCursor = getSectionSyncCursor('grades', `ex_${docId}`);

  if (!isClientOffline()) {
    const meta = await fetchSyncMetaFromFirestore().catch(() => null);
    const remoteUpdatedAt = meta?.sections?.grades || '';
    if (
      shouldSyncSection({
        remoteUpdatedAt,
        localCursor,
        hasLocalData: Boolean(cached),
      })
    ) {
      const snap = await resilientGetDoc(doc(db, 'exemptions', docId)).catch(() => null);
      const result = {
        subjectExemptions: [] as SubjectExemption[],
        overallExemption: null as OverallExemption | null,
      };
      if (snap?.exists()) {
        const data = snap.data() as Record<string, any>;
        if (data.overallExemption) {
          result.overallExemption = {
            ...(data.overallExemption as OverallExemption),
            academicYearId: yearId,
            studentId: student.id,
          };
        }
        if (Array.isArray(data.subjectExemptions)) {
          result.subjectExemptions = data.subjectExemptions.map((se: SubjectExemption) => ({
            ...se,
            academicYearId: yearId,
            studentId: student.id,
          }));
        }
      }
      setLocalKv(bucketKey, result);
      setSectionSyncCursor('grades', remoteUpdatedAt || new Date().toISOString(), `ex_${docId}`);
      return result;
    }
  }

  return cached ?? { subjectExemptions: [], overallExemption: null };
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
          updatedBy: resolveActiveActorUsername(),
          updatedAt: now,
        },
        { merge: true }
      );
    }
    await batch.commit();
  }
  await bumpSyncMetaSection('grades').catch(() => {});
}

// ============================================================================
// ATTENDANCE (Daily `attendance` collection + Direct `attendance_direct`)
// ============================================================================

export async function listYearDailyAttendanceFromFirestore(
  yearId: number,
  studentsByCode?: Map<string, Student>
): Promise<AttendanceRawRow[]> {
  const codeMap =
    studentsByCode ||
    new Map((await listYearStudentsFromFirestore(yearId)).map((s) => [s.inquiryCode, s]));

  const rows = await syncCollectionWithDelta<AttendanceRawRow>({
    section: 'attendance',
    bucketKey: 'all_attendance_daily_v1',
    collectionName: 'attendance',
    scopeSuffix: 'att_daily_global',
    getId: (docId) => String(deriveDeterministicStudentId(docId)),
    itemId: (it) =>
      it.id ?? `${it.academicYearId}_${it.studentId}_${it.date}_${it.lessonNumber}`,
    normalize: (docId, data) => {
      const docYearId = Number(data.academicYearId) || 1;
      const code = String(data.inquiryCode || '').trim();
      const stu = codeMap.get(code);
      const studentId = stu?.id || Number(data.studentId) || deriveDeterministicStudentId(code);
      const date = String(data.date || '').trim();
      const lessonNumber = Number(data.lessonNumber);
      if (!date || !Number.isInteger(lessonNumber)) return null;
      return {
        id: deriveDeterministicStudentId(docId),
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
      };
    },
  });

  return rows.filter((r) => r.academicYearId === yearId);
}

export async function listSingleStudentDailyAttendanceFromFirestore(
  yearId: number,
  student: Student
): Promise<AttendanceRawRow[]> {
  const code = student.inquiryCode.trim();
  const bucketKey = `scoped_att_daily:${code}`;
  const scopeSuffix = `att_daily_${code}`;
  const localItems = getLocalBucketSync<AttendanceRawRow>(bucketKey);
  const localCursor = getSectionSyncCursor('attendance', scopeSuffix);

  if (!isClientOffline()) {
    const meta = await fetchSyncMetaFromFirestore().catch(() => null);
    const remoteUpdatedAt = meta?.sections?.attendance || '';
    if (
      shouldSyncSection({
        remoteUpdatedAt,
        localCursor,
        hasLocalData: Array.isArray(localItems),
      })
    ) {
      const dailyQueryLabel = `collection('attendance').where('inquiryCode', '==', '${code}')`;
      let snap = null;
      try {
        snap = await resilientGetDocs(
          query(collection(db, 'attendance'), where('inquiryCode', '==', code))
        );
      } catch (err) {
        classifyFirestoreError(err, 'attendance', { query: dailyQueryLabel });
        if (Array.isArray(localItems)) {
          return localItems.filter((r) => r.academicYearId === yearId);
        }
        throw err;
      }
      if (snap) {
        const list: AttendanceRawRow[] = [];
        snap.forEach((d) => {
          const data = d.data() as Record<string, unknown>;
          const date = String(data.date || '').trim();
          const lessonNumber = Number(data.lessonNumber);
          if (!date || !Number.isInteger(lessonNumber)) return;
          list.push({
            id: deriveDeterministicStudentId(d.id),
            academicYearId: Number(data.academicYearId) || 1,
            studentId: student.id,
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
        setLocalBucket(bucketKey, list);
        setSectionSyncCursor('attendance', remoteUpdatedAt || new Date().toISOString(), scopeSuffix);
        return list.filter((r) => r.academicYearId === yearId);
      }
    }
  }

  return (localItems ?? []).filter((r) => r.academicYearId === yearId);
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
  const deletedRowIds: string[] = [];
  const upsertedRows: AttendanceRawRow[] = [];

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
        deletedRowIds.push(String(deriveDeterministicStudentId(docId)));
        if (yearPrefix) {
          const legacyId = `${code}_${params.date}_${l.lessonNumber}`;
          ops.push({ type: 'delete', docId: legacyId });
          deletedRowIds.push(String(deriveDeterministicStudentId(legacyId)));
        }
      } else {
        updatedExceptions++;
        const payload = {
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
          updatedBy: resolveActiveActorUsername(params.actorUsername),
          updatedAt: now,
          publishedAt: params.publishNow ? now : null,
        };
        ops.push({ type: 'set', docId, payload });
        upsertedRows.push({
          id: deriveDeterministicStudentId(docId),
          academicYearId: params.academicYearId,
          studentId: entry.student.id,
          date: params.date,
          lessonNumber: l.lessonNumber,
          status: l.status,
          reason: payload.reason,
          notes: payload.notes,
          publishStatus,
          updatedBy: resolveActiveActorUsername(params.actorUsername),
          updatedAt: now,
          publishedAt: params.publishNow ? now : null,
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

  const cachedAll = getLocalBucketSync<AttendanceRawRow>('all_attendance_daily_v1');
  if (cachedAll) {
    setLocalBucket(
      'all_attendance_daily_v1',
      mergeDeltaRecords({
        localItems: cachedAll,
        deltaItems: upsertedRows,
        deletedIds: deletedRowIds,
        getId: (item) =>
          item.id ?? `${item.academicYearId}_${item.studentId}_${item.date}_${item.lessonNumber}`,
      })
    );
  }
  await bumpSyncMetaSection('attendance', deletedRowIds).catch(() => {});

  return { updatedExceptions, clearedToPresent };
}

export async function listYearDirectAttendanceFromFirestore(
  yearId: number,
  studentsByCode?: Map<string, Student>
): Promise<AttendanceDirectRow[]> {
  const codeMap =
    studentsByCode ||
    new Map((await listYearStudentsFromFirestore(yearId)).map((s) => [s.inquiryCode, s]));

  const rows = await syncCollectionWithDelta<AttendanceDirectRow>({
    section: 'attendance',
    bucketKey: 'all_attendance_direct_v1',
    collectionName: 'attendance_direct',
    scopeSuffix: 'att_direct_global',
    getId: (docId) => String(deriveDeterministicStudentId(docId)),
    itemId: (it) => it.id ?? `${it.academicYearId}_${it.studentId}`,
    normalize: (docId, data) => {
      const docYearId = Number(data.academicYearId) || 1;
      const code = String(data.inquiryCode || docId).trim();
      const stu = codeMap.get(code);
      const studentId = stu?.id || Number(data.studentId) || deriveDeterministicStudentId(code);
      return {
        id: deriveDeterministicStudentId(docId),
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
      };
    },
  });

  return rows.filter((r) => r.academicYearId === yearId);
}

export async function listSingleStudentDirectAttendanceFromFirestore(
  yearId: number,
  student: Student
): Promise<AttendanceDirectRow | null> {
  const code = student.inquiryCode.trim();
  const yearPrefix = yearId > 1 ? `y${yearId}_` : '';
  const docId = `${yearPrefix}${code}`;
  const bucketKey = `scoped_att_direct:${docId}`;
  const cached = getLocalKvSync<{ row: AttendanceDirectRow | null }>(bucketKey);
  const localCursor = getSectionSyncCursor('attendance', `att_direct_${docId}`);

  if (!isClientOffline()) {
    const meta = await fetchSyncMetaFromFirestore().catch(() => null);
    const remoteUpdatedAt = meta?.sections?.attendance || '';
    if (
      shouldSyncSection({
        remoteUpdatedAt,
        localCursor,
        hasLocalData: Boolean(cached),
      })
    ) {
      const directQueryLabel = `doc('attendance_direct', '${docId}')`;
      let snap = null;
      let directErr: unknown = null;
      try {
        snap = await resilientGetDoc(doc(db, 'attendance_direct', docId));
      } catch (err) {
        directErr = err;
        classifyFirestoreError(err, 'attendance_direct', { query: directQueryLabel });
      }
      if ((!snap || !snap.exists()) && yearPrefix) {
        try {
          snap = await resilientGetDoc(doc(db, 'attendance_direct', code));
          directErr = null;
        } catch (err) {
          if (!directErr) directErr = err;
          classifyFirestoreError(err, 'attendance_direct', {
            query: `doc('attendance_direct', '${code}')`,
          });
        }
      }
      if (directErr && (!snap || !snap.exists())) {
        if (cached) return cached.row ?? null;
        throw directErr;
      }
      let row: AttendanceDirectRow | null = null;
      if (snap?.exists()) {
        const data = snap.data() as Record<string, unknown>;
        const docYearId = Number(data.academicYearId) || 1;
        if (docYearId === yearId) {
          row = {
            id: deriveDeterministicStudentId(snap.id),
            academicYearId: docYearId,
            studentId: student.id,
            fullAbsentDays: Number(data.fullAbsentDays || 0),
            absentLessons: Number(data.absentLessons || 0),
            leaveDays: Number(data.leaveDays || 0),
            notes: String(data.notes || ''),
            publishStatus: data.publishStatus === 'published' ? 'published' : 'draft',
            updatedBy: String(data.updatedBy || 'admin'),
            updatedAt: String(data.updatedAt || ''),
            publishedAt: data.publishedAt ? String(data.publishedAt) : null,
          };
        }
      }
      setLocalKv(bucketKey, { row });
      setSectionSyncCursor('attendance', remoteUpdatedAt || new Date().toISOString(), `att_direct_${docId}`);
      return row;
    }
  }

  return cached?.row ?? null;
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
  const deletedIds: string[] = [];
  const upsertedRows: AttendanceDirectRow[] = [];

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
        deletedIds.push(String(deriveDeterministicStudentId(docId)));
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
            updatedBy: resolveActiveActorUsername(params.actorUsername),
            updatedAt: now,
            publishedAt: params.publishNow ? now : null,
          },
          { merge: true }
        );
        upsertedRows.push({
          id: deriveDeterministicStudentId(docId),
          academicYearId: params.academicYearId,
          studentId: entry.student.id,
          fullAbsentDays: entry.fullAbsentDays,
          absentLessons: entry.absentLessons,
          leaveDays: entry.leaveDays,
          notes: entry.notes.trim(),
          publishStatus,
          updatedBy: resolveActiveActorUsername(params.actorUsername),
          updatedAt: now,
          publishedAt: params.publishNow ? now : null,
        });
      }
    }
    await batch.commit();
  }

  const cachedAll = getLocalBucketSync<AttendanceDirectRow>('all_attendance_direct_v1');
  if (cachedAll) {
    setLocalBucket(
      'all_attendance_direct_v1',
      mergeDeltaRecords({
        localItems: cachedAll,
        deltaItems: upsertedRows,
        deletedIds,
        getId: (item) => item.id ?? '',
      })
    );
  }
  await bumpSyncMetaSection('attendance', deletedIds).catch(() => {});

  return { upsertedCount, clearedCount };
}

// ============================================================================
// ANNOUNCEMENTS, PUBLISH LINKS, OBJECTIONS & ADMIN NOTES
// ============================================================================

export async function listAnnouncementsFromFirestore(onlyPublished = false): Promise<Announcement[]> {
  const list = await syncCollectionWithDelta<Announcement>({
    section: 'announcements',
    bucketKey: 'all_announcements_v1',
    collectionName: 'announcements',
    scopeSuffix: 'announcements_global',
    getId: (docId, data) => String(data.id || docId),
    itemId: (it) => it.id,
    normalize: (docId, data) => {
      const status = (data.status as Announcement['status']) || 'published';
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
      return {
        id: Number(data.id || docId) || deriveDeterministicStudentId(docId),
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
      };
    },
    sortFn: (a, b) =>
      String(b.createdAt || b.publishDate || '').localeCompare(String(a.createdAt || a.publishDate || '')) ||
      b.id - a.id,
  });

  return onlyPublished ? list.filter((a) => a.status === 'published') : list;
}

export async function listPublishLinksFromFirestore(yearId?: number | null): Promise<PublishLink[]> {
  const links = await syncCollectionWithDelta<PublishLink>({
    section: 'announcements',
    bucketKey: 'all_publish_links_v1',
    collectionName: 'publish_links',
    scopeSuffix: 'publish_links_global',
    getId: (docId, data) => String(data.slug || data.id || docId),
    itemId: (it) => it.slug || it.id,
    normalize: (_docId, data) => data as unknown as PublishLink,
    sortFn: (a, b) => (b.createdAt || '').localeCompare(a.createdAt || '') || b.id - a.id,
  });
  return yearId ? links.filter((l) => !l.academicYearId || l.academicYearId === yearId) : links;
}

export async function listObjectionsFromFirestore(yearId?: number | null): Promise<GradeObjection[]> {
  const list = await syncCollectionWithDelta<GradeObjection>({
    section: 'grades',
    bucketKey: 'all_objections_v1',
    collectionName: 'objections',
    scopeSuffix: 'objections_global',
    getId: (docId, data) => String(data.id || docId),
    itemId: (it) => it.id,
    normalize: (_docId, data) => data as unknown as GradeObjection,
    sortFn: (a, b) => (b.createdAt || '').localeCompare(a.createdAt || '') || b.id - a.id,
  });
  return yearId ? list.filter((o) => !o.academicYearId || o.academicYearId === yearId) : list;
}

export async function listSingleStudentObjectionsFromFirestore(
  yearId: number,
  student: Student
): Promise<GradeObjection[]> {
  const code = student.inquiryCode.trim();
  const bucketKey = `scoped_objections:${code}`;
  const scopeSuffix = `obj_${code}`;
  const localItems = getLocalBucketSync<GradeObjection>(bucketKey);
  const localCursor = getSectionSyncCursor('grades', scopeSuffix);

  if (!isClientOffline()) {
    const meta = await fetchSyncMetaFromFirestore().catch(() => null);
    const remoteUpdatedAt = meta?.sections?.grades || '';
    if (
      shouldSyncSection({
        remoteUpdatedAt,
        localCursor,
        hasLocalData: Array.isArray(localItems),
      })
    ) {
      const snap = await resilientGetDocs(
        query(collection(db, 'objections'), where('inquiryCode', '==', code))
      ).catch(() => null);
      if (snap) {
        const list: GradeObjection[] = [];
        snap.forEach((d) => {
          list.push(d.data() as GradeObjection);
        });
        list.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || '') || b.id - a.id);
        setLocalBucket(bucketKey, list);
        setSectionSyncCursor('grades', remoteUpdatedAt || new Date().toISOString(), scopeSuffix);
        return list.filter((o) => !o.academicYearId || o.academicYearId === yearId);
      }
    }
  }

  return (localItems ?? []).filter((o) => !o.academicYearId || o.academicYearId === yearId);
}

export async function listAdminNotesFromFirestore(): Promise<AdminNote[]> {
  return syncCollectionWithDelta<AdminNote>({
    section: 'settings',
    bucketKey: 'all_admin_notes_v1',
    collectionName: 'admin_notes',
    scopeSuffix: 'admin_notes_global',
    getId: (docId, data) => String(data.id || docId),
    itemId: (it) => it.id,
    normalize: (docId, data) => ({
      id: Number(data.id || docId) || deriveDeterministicStudentId(docId),
      title: String(data.title || ''),
      content: String(data.content || ''),
      color: String(data.color || 'gold'),
      pinned: Boolean(data.pinned),
      updatedBy: String(data.updatedBy || 'admin'),
      updatedAt: String(data.updatedAt || ''),
    }),
    sortFn: (a, b) => Number(b.pinned) - Number(a.pinned) || (b.updatedAt || '').localeCompare(a.updatedAt || ''),
  });
}

// ============================================================================
// VALIDATION OVERRIDE AUDITS & IMPORTED FILE FINGERPRINT HISTORY (PHASE 4)
// ============================================================================

const LOCAL_OVERRIDES_STORAGE_KEY = 'al_muntadhar_validation_overrides_v1';
const LOCAL_IMPORT_HISTORY_STORAGE_KEY = 'al_muntadhar_import_file_history_v1';

function readLocalCache<T>(key: string): T[] {
  return loadOfflineScopedData<T[]>(key) ?? [];
}

function writeLocalCache<T>(key: string, items: T[]): void {
  saveOfflineScopedData(key, items);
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
  limitCount = Number.POSITIVE_INFINITY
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
  return Number.isFinite(limitCount) ? all.slice(0, limitCount) : all;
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

const LOCAL_STAFF_GOOGLE_REQUESTS_KEY = 'al_muntadhar_staff_google_requests_v1';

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


