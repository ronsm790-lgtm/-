import type {
  AcademicYear,
  AdminNote,
  AdminUser,
  AllPublishedReportCard,
  Announcement,
  AuditLog,
  DailyEvaluationAuditLog,
  DailyEvaluationSettings,
  DailyEvaluationSheet,
  DailyStudentEvaluationEntry,
  Exam,
  ExamHallTemplate,
  ExamScheduleEntry,
  ExamSeatAssignment,
  ExamSeatingPlan,
  PrivateInquiryMessage,
  PrivateInquiryThread,
  PublicAttendanceReport,
  PublicObjectionNoticeItem,
  PublicReportCard,
  ScheduleRevisionLog,
  SchoolClass,
  SchoolSettings,
  Section,
  Subject,
  Student,
  WeeklyScheduleEntry,
} from '../types/school.ts';
import {
  getLocalBucketSync,
  getLocalKvSync,
  removeLocalBucket,
  removeLocalKeysMatching,
  removeLocalKv,
  setLocalBucket,
  setLocalKv,
} from './localDbCache.ts';

export const OFFLINE_CACHE_VERSION = 1;
const KEY_PREFIX = 'almuntadhar_offline_cache_v1:';

export interface OfflineEnvelope<T> {
  v: number;
  savedAt: string;
  data: T;
}

export function serializeOfflineEnvelope<T>(data: T, savedAt = new Date().toISOString()): string {
  const envelope: OfflineEnvelope<T> = {
    v: OFFLINE_CACHE_VERSION,
    savedAt,
    data,
  };
  return JSON.stringify(envelope);
}

export function parseOfflineEnvelope<T>(raw: string | null | undefined): OfflineEnvelope<T> | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<OfflineEnvelope<T>>;
    if (!parsed || parsed.v !== OFFLINE_CACHE_VERSION || parsed.data === undefined) {
      return null;
    }
    return {
      v: parsed.v,
      savedAt: typeof parsed.savedAt === 'string' ? parsed.savedAt : '',
      data: parsed.data,
    };
  } catch {
    return null;
  }
}

export function buildBootstrapCacheKey(yearId?: number | null): string {
  return `${KEY_PREFIX}bootstrap:${yearId ?? 'current'}`;
}

export function buildAdminSnapshotCacheKey(yearId?: number | null): string {
  return `${KEY_PREFIX}admin_snapshot:${yearId ?? 'current'}`;
}

export function buildStudentResultsCacheKey(
  nationalId: string,
  yearId?: number | null,
  examId?: string | number
): string {
  const cleanId = String(nationalId || '').trim();
  return `${KEY_PREFIX}student_results:${cleanId}:${yearId ?? 'cur'}:${examId ?? 'all'}`;
}

export function buildStudentAttendanceCacheKey(nationalId: string, yearId?: number | null): string {
  const cleanId = String(nationalId || '').trim();
  return `${KEY_PREFIX}student_attendance:${cleanId}:${yearId ?? 'cur'}`;
}

export function buildHomeAnnouncementsCacheKey(scopeKey: string): string {
  return `${KEY_PREFIX}home_announcements:${scopeKey || 'public'}`;
}

export function buildGradesSheetCacheKey(params: {
  yearId?: number | null;
  classId: string | number;
  sectionId: string | number;
  subjectId: string | number;
  examId: string | number;
}): string {
  return `${KEY_PREFIX}grades_sheet:${params.yearId ?? 'cur'}:${params.classId}:${params.sectionId || 'all'}:${params.subjectId}:${params.examId}`;
}

export function buildAttendanceDailyCacheKey(params: {
  yearId?: number | null;
  date: string;
  classId?: string | number;
  sectionId?: string | number;
}): string {
  return `${KEY_PREFIX}att_daily:${params.yearId ?? 'cur'}:${params.date}:${params.classId || 'all'}:${params.sectionId || 'all'}`;
}

export function buildAttendanceDirectCacheKey(params: {
  yearId?: number | null;
  classId?: string | number;
  sectionId?: string | number;
}): string {
  return `${KEY_PREFIX}att_direct:${params.yearId ?? 'cur'}:${params.classId || 'all'}:${params.sectionId || 'all'}`;
}

export function buildAttendanceSummaryCacheKey(params: {
  yearId?: number | null;
  classId?: string | number;
  sectionId?: string | number;
  warningFilter?: string;
}): string {
  return `${KEY_PREFIX}att_summary:${params.yearId ?? 'cur'}:${params.classId || 'all'}:${params.sectionId || 'all'}:${params.warningFilter || 'all'}`;
}

const ADMIN_SESSION_MIRROR_KEY = `${KEY_PREFIX}admin_session`;

function isSmallSyncKey(key: string): boolean {
  return (
    key === ADMIN_SESSION_MIRROR_KEY ||
    key.startsWith(`${KEY_PREFIX}bootstrap:`) ||
    key === `${KEY_PREFIX}home_announcements:public` ||
    key.includes('weekly_schedules') ||
    key.includes('exam_schedules') ||
    key.includes('notifications')
  );
}

function writeStorage(key: string, value: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Ignore localStorage quota restrictions; IndexedDB handles full datasets
  }
}

function readStorage(key: string): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function removeStorage(key: string): void {
  removeLocalKv(key);
  removeLocalBucket(key);
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(key);
  } catch {
    // ignore
  }
}

export function saveOfflineScopedData<T>(key: string, data: T): void {
  if (Array.isArray(data)) {
    setLocalBucket(key, data);
  } else {
    setLocalKv(key, data);
  }
  if (isSmallSyncKey(key)) {
    writeStorage(key, serializeOfflineEnvelope(data));
  }
}

export function loadOfflineScopedData<T>(key: string): T | null {
  const fromBucket = getLocalBucketSync<unknown>(key);
  if (fromBucket !== null) return fromBucket as unknown as T;
  const fromKv = getLocalKvSync<any>(key);
  if (fromKv !== null) {
    if (fromKv && typeof fromKv === 'object' && fromKv.v === OFFLINE_CACHE_VERSION && 'data' in fromKv) {
      return fromKv.data as T;
    }
    return fromKv as T;
  }
  const env = parseOfflineEnvelope<T>(readStorage(key));
  return env ? env.data : null;
}

export interface CachedBootstrapPayload {
  settings: SchoolSettings;
  academicYears?: AcademicYear[];
  currentYear?: AcademicYear;
  selectedYear?: AcademicYear;
  exams: Exam[];
  announcements: Announcement[];
}

export function saveOfflineBootstrap(
  payload: CachedBootstrapPayload,
  yearId?: number | null
): void {
  saveOfflineScopedData(buildBootstrapCacheKey(yearId), payload);
  if (yearId !== undefined && yearId !== null) {
    saveOfflineScopedData(buildBootstrapCacheKey(null), payload);
  }
}

export function loadOfflineBootstrap(yearId?: number | null): CachedBootstrapPayload | null {
  const raw =
    yearId !== undefined && yearId !== null
      ? loadOfflineScopedData<CachedBootstrapPayload>(buildBootstrapCacheKey(yearId))
      : loadOfflineScopedData<CachedBootstrapPayload>(buildBootstrapCacheKey(null));
  if (!raw) return null;
  const fixYear = (y?: AcademicYear): AcademicYear | undefined =>
    y && Number(y.exemptionGeneralMinAvg) === 75
      ? { ...y, exemptionGeneralMinAvg: 85 }
      : y;
  try {
    const done =
      typeof window !== 'undefined' &&
      window.localStorage?.getItem('almuntadhar_exemption_avg_85_boot_v1') === '1';
    if (!done) {
      return {
        ...raw,
        academicYears: Array.isArray(raw.academicYears)
          ? raw.academicYears.map((y) => fixYear(y)!)
          : raw.academicYears,
        currentYear: fixYear(raw.currentYear),
        selectedYear: fixYear(raw.selectedYear),
      };
    }
  } catch {
    // ignore storage errors
  }
  return raw;
}

export function purgeYearOfflineCaches(yearId: number): void {
  if (!Number.isFinite(yearId)) return;
  const yrStr = String(yearId);
  removeLocalKeysMatching((key) => {
    if (key === `${KEY_PREFIX}bootstrap:${yrStr}`) return true;
    if (key === `${KEY_PREFIX}bootstrap:current`) return true;
    if (key === `${KEY_PREFIX}admin_snapshot:${yrStr}`) return true;
    if (key === `${KEY_PREFIX}admin_snapshot:current`) return true;
    if (key === `all_grades_y${yrStr}`) return true;
    if (key.startsWith(`${KEY_PREFIX}grades_sheet:${yrStr}:`)) return true;
    if (key.startsWith(`${KEY_PREFIX}att_daily:${yrStr}:`)) return true;
    if (key.startsWith(`${KEY_PREFIX}att_direct:${yrStr}:`)) return true;
    if (key.startsWith(`${KEY_PREFIX}att_summary:${yrStr}:`)) return true;
    if (key.startsWith(`${KEY_PREFIX}student_results:`) && (key.includes(`:${yrStr}:`) || key.includes(':cur:'))) return true;
    if (key.startsWith(`${KEY_PREFIX}student_attendance:`) && (key.endsWith(`:${yrStr}`) || key.endsWith(':cur'))) return true;
    if (key.startsWith('scoped_student:') && key.endsWith(`:${yrStr}`)) return true;
    return false;
  });
  const cachedStudents = getLocalBucketSync<Student>('all_students_v1');
  if (Array.isArray(cachedStudents)) {
    const filtered = cachedStudents.filter((s) => Number(s.academicYearId) !== yearId);
    if (filtered.length !== cachedStudents.length) {
      setLocalBucket('all_students_v1', filtered);
    }
  }
}

export function pruneStaleYearsFromOfflineCaches(validYearIds: number[]): void {
  if (!Array.isArray(validYearIds) || validYearIds.length === 0) return;
  const validSet = new Set(validYearIds.map((id) => String(id)));
  removeLocalKeysMatching((key) => {
    if (key.startsWith(`${KEY_PREFIX}bootstrap:`)) {
      const suffix = key.slice(`${KEY_PREFIX}bootstrap:`.length);
      if (suffix !== 'current' && !validSet.has(suffix)) return true;
    }
    if (key.startsWith(`${KEY_PREFIX}admin_snapshot:`)) {
      const suffix = key.slice(`${KEY_PREFIX}admin_snapshot:`.length);
      if (suffix !== 'current' && !validSet.has(suffix)) return true;
    }
    if (key.startsWith('all_grades_y')) {
      const suffix = key.slice('all_grades_y'.length);
      if (!validSet.has(suffix)) return true;
    }
    if (key.startsWith('scoped_student:')) {
      const parts = key.split(':');
      const yr = parts[parts.length - 1];
      if (yr && yr !== 'any' && !validSet.has(yr)) return true;
    }
    for (const prefix of [
      `${KEY_PREFIX}grades_sheet:`,
      `${KEY_PREFIX}att_daily:`,
      `${KEY_PREFIX}att_direct:`,
      `${KEY_PREFIX}att_summary:`,
    ]) {
      if (key.startsWith(prefix)) {
        const yr = key.slice(prefix.length).split(':')[0];
        if (yr && yr !== 'cur' && !validSet.has(yr)) return true;
      }
    }
    if (key.startsWith(`${KEY_PREFIX}student_results:`)) {
      const parts = key.slice(`${KEY_PREFIX}student_results:`.length).split(':');
      const yr = parts[1];
      if (yr && yr !== 'cur' && !validSet.has(yr)) return true;
    }
    if (key.startsWith(`${KEY_PREFIX}student_attendance:`)) {
      const parts = key.slice(`${KEY_PREFIX}student_attendance:`.length).split(':');
      const yr = parts[1];
      if (yr && yr !== 'cur' && !validSet.has(yr)) return true;
    }
    return false;
  });
  const cachedStudents = getLocalBucketSync<Student>('all_students_v1');
  if (Array.isArray(cachedStudents)) {
    const filtered = cachedStudents.filter((s) => validSet.has(String(s.academicYearId)));
    if (filtered.length !== cachedStudents.length) {
      setLocalBucket('all_students_v1', filtered);
    }
  }
}

const ADMIN_SESSION_CACHE_KEY = `${KEY_PREFIX}admin_session`;

export function saveOfflineAdminSession(admin: AdminUser, sessionToken: string | null): void {
  if (!sessionToken) return;
  saveOfflineScopedData(ADMIN_SESSION_CACHE_KEY, {
    tokenPrefix: sessionToken.slice(0, 16),
    admin,
  });
}

export function loadOfflineAdminSession(currentToken: string | null): AdminUser | null {
  if (!currentToken) return null;
  const cached = loadOfflineScopedData<{ tokenPrefix: string; admin: AdminUser }>(
    ADMIN_SESSION_CACHE_KEY
  );
  if (!cached || !cached.admin) return null;
  if (cached.tokenPrefix && cached.tokenPrefix !== currentToken.slice(0, 16)) {
    return null;
  }
  return cached.admin;
}

export function clearOfflineAdminSession(): void {
  removeStorage(ADMIN_SESSION_CACHE_KEY);
}

export interface CachedAdminSnapshot {
  academicYears: AcademicYear[];
  selectedYearId: number | null;
  stats: any;
  alerts: Array<{ level: 'warning' | 'info'; message: string }>;
  auditLogs: AuditLog[];
  students: Student[];
  classes: SchoolClass[];
  sections: Section[];
  subjects: Subject[];
  exams: Exam[];
  announcements: Announcement[];
}

export function saveOfflineAdminSnapshot(
  snapshot: CachedAdminSnapshot,
  yearId?: number | null
): void {
  saveOfflineScopedData(buildAdminSnapshotCacheKey(yearId), snapshot);
  if (yearId !== undefined && yearId !== null) {
    saveOfflineScopedData(buildAdminSnapshotCacheKey(null), snapshot);
  }
}

export function loadOfflineAdminSnapshot(yearId?: number | null): CachedAdminSnapshot | null {
  return (
    loadOfflineScopedData<CachedAdminSnapshot>(buildAdminSnapshotCacheKey(yearId)) ??
    loadOfflineScopedData<CachedAdminSnapshot>(buildAdminSnapshotCacheKey(null))
  );
}

export interface CachedStudentResultsPayload {
  mode?: 'single' | 'all' | 'registered_no_grades';
  report?: PublicReportCard;
  examId?: number;
  allReport?: AllPublishedReportCard;
  objectionNotices?: PublicObjectionNoticeItem[];
  message?: string;
}

export function saveOfflineStudentResults(
  nationalId: string,
  yearId: number | null | undefined,
  examId: string | number,
  data: CachedStudentResultsPayload
): void {
  saveOfflineScopedData(buildStudentResultsCacheKey(nationalId, yearId, examId), data);
}

export function loadOfflineStudentResults(
  nationalId: string,
  yearId: number | null | undefined,
  examId: string | number
): CachedStudentResultsPayload | null {
  return loadOfflineScopedData<CachedStudentResultsPayload>(
    buildStudentResultsCacheKey(nationalId, yearId, examId)
  );
}

export function saveOfflineStudentAttendance(
  nationalId: string,
  yearId: number | null | undefined,
  report: PublicAttendanceReport
): void {
  saveOfflineScopedData(buildStudentAttendanceCacheKey(nationalId, yearId), report);
}

export function loadOfflineStudentAttendance(
  nationalId: string,
  yearId: number | null | undefined
): PublicAttendanceReport | null {
  return loadOfflineScopedData<PublicAttendanceReport>(
    buildStudentAttendanceCacheKey(nationalId, yearId)
  );
}

export function saveOfflineHomeAnnouncements(
  scopeKey: string,
  items: Announcement[]
): void {
  saveOfflineScopedData(buildHomeAnnouncementsCacheKey(scopeKey), items);
}

export function loadOfflineHomeAnnouncements(scopeKey: string): Announcement[] | null {
  return loadOfflineScopedData<Announcement[]>(buildHomeAnnouncementsCacheKey(scopeKey));
}

const ADMIN_NOTES_KEY = `${KEY_PREFIX}admin_notes`;

export function saveOfflineAdminNotes(notes: AdminNote[]): void {
  saveOfflineScopedData(ADMIN_NOTES_KEY, notes);
}

export function loadOfflineAdminNotes(): AdminNote[] | null {
  return loadOfflineScopedData<AdminNote[]>(ADMIN_NOTES_KEY);
}

const WEEKLY_SCHEDULES_KEY = `${KEY_PREFIX}weekly_schedules_v1`;
const WEEKLY_SCHEDULE_CONFIGS_KEY = `${KEY_PREFIX}weekly_schedule_configs_v1`;
const EXAM_SCHEDULES_KEY = `${KEY_PREFIX}exam_schedules_v1`;
const EXAM_SCHEDULE_CONFIGS_KEY = `${KEY_PREFIX}exam_schedule_configs_v1`;
const SCHEDULE_REVISIONS_KEY = `${KEY_PREFIX}schedule_revisions_v1`;

export function saveOfflineWeeklySchedules(entries: WeeklyScheduleEntry[]): void {
  saveOfflineScopedData(WEEKLY_SCHEDULES_KEY, entries);
  setLocalBucket('weekly_schedules', entries);
}

export function loadOfflineWeeklySchedules(): WeeklyScheduleEntry[] | null {
  return (
    loadOfflineScopedData<WeeklyScheduleEntry[]>(WEEKLY_SCHEDULES_KEY) ??
    getLocalBucketSync<WeeklyScheduleEntry>('weekly_schedules')
  );
}

export function saveOfflineWeeklyScheduleConfigs(
  configs: import('../types/school.ts').WeeklyScheduleConfig[]
): void {
  saveOfflineScopedData(WEEKLY_SCHEDULE_CONFIGS_KEY, configs);
  setLocalBucket('weekly_schedule_configs', configs);
}

export function loadOfflineWeeklyScheduleConfigs():
  | import('../types/school.ts').WeeklyScheduleConfig[]
  | null {
  return (
    loadOfflineScopedData<import('../types/school.ts').WeeklyScheduleConfig[]>(
      WEEKLY_SCHEDULE_CONFIGS_KEY
    ) ?? getLocalBucketSync<import('../types/school.ts').WeeklyScheduleConfig>('weekly_schedule_configs')
  );
}

export function saveOfflineExamSchedules(entries: ExamScheduleEntry[]): void {
  saveOfflineScopedData(EXAM_SCHEDULES_KEY, entries);
  setLocalBucket('exam_schedules', entries);
}

export function loadOfflineExamSchedules(): ExamScheduleEntry[] | null {
  return (
    loadOfflineScopedData<ExamScheduleEntry[]>(EXAM_SCHEDULES_KEY) ??
    getLocalBucketSync<ExamScheduleEntry>('exam_schedules')
  );
}

export function saveOfflineExamScheduleConfigs(
  configs: import('../types/school.ts').ExamScheduleConfig[]
): void {
  saveOfflineScopedData(EXAM_SCHEDULE_CONFIGS_KEY, configs);
  setLocalBucket('exam_schedule_configs', configs);
}

export function loadOfflineExamScheduleConfigs():
  | import('../types/school.ts').ExamScheduleConfig[]
  | null {
  return (
    loadOfflineScopedData<import('../types/school.ts').ExamScheduleConfig[]>(
      EXAM_SCHEDULE_CONFIGS_KEY
    ) ?? getLocalBucketSync<import('../types/school.ts').ExamScheduleConfig>('exam_schedule_configs')
  );
}

export function saveOfflineScheduleRevisions(logs: ScheduleRevisionLog[]): void {
  saveOfflineScopedData(SCHEDULE_REVISIONS_KEY, logs);
  setLocalBucket('schedule_revisions', logs);
}

export function loadOfflineScheduleRevisions(): ScheduleRevisionLog[] | null {
  return (
    loadOfflineScopedData<ScheduleRevisionLog[]>(SCHEDULE_REVISIONS_KEY) ??
    getLocalBucketSync<ScheduleRevisionLog>('schedule_revisions')
  );
}

const PRIVATE_INQUIRIES_KEY = `${KEY_PREFIX}private_inquiries_v1`;
const PRIVATE_INQUIRY_MESSAGES_KEY_PREFIX = `${KEY_PREFIX}private_inquiry_messages_v1:`;

export function saveOfflinePrivateInquiries(items: PrivateInquiryThread[]): void {
  saveOfflineScopedData(PRIVATE_INQUIRIES_KEY, items);
}

export function loadOfflinePrivateInquiries(): PrivateInquiryThread[] {
  return loadOfflineScopedData<PrivateInquiryThread[]>(PRIVATE_INQUIRIES_KEY) ?? [];
}

export function saveOfflinePrivateInquiryMessages(
  inquiryId: string,
  messages: PrivateInquiryMessage[]
): void {
  saveOfflineScopedData(`${PRIVATE_INQUIRY_MESSAGES_KEY_PREFIX}${inquiryId}`, messages);
}

export function loadOfflinePrivateInquiryMessages(inquiryId: string): PrivateInquiryMessage[] {
  return (
    loadOfflineScopedData<PrivateInquiryMessage[]>(
      `${PRIVATE_INQUIRY_MESSAGES_KEY_PREFIX}${inquiryId}`
    ) ?? []
  );
}

const DAILY_EVAL_SHEETS_KEY = `${KEY_PREFIX}daily_eval_sheets_v1`;
const DAILY_EVAL_ENTRIES_KEY = `${KEY_PREFIX}daily_eval_entries_v1`;
const DAILY_EVAL_AUDIT_KEY = `${KEY_PREFIX}daily_eval_audit_v1`;
const DAILY_EVAL_SETTINGS_PREFIX = `${KEY_PREFIX}daily_eval_settings_v1:`;
const DAILY_EVAL_STUDENT_ENTRIES_PREFIX = `${KEY_PREFIX}daily_eval_student_v1:`;

export function saveOfflineDailyEvalSheets(sheets: DailyEvaluationSheet[]): void {
  saveOfflineScopedData(DAILY_EVAL_SHEETS_KEY, sheets);
}

export function loadOfflineDailyEvalSheets(): DailyEvaluationSheet[] | null {
  return loadOfflineScopedData<DailyEvaluationSheet[]>(DAILY_EVAL_SHEETS_KEY);
}

export function saveOfflineDailyEvalEntries(entries: DailyStudentEvaluationEntry[]): void {
  saveOfflineScopedData(DAILY_EVAL_ENTRIES_KEY, entries);
}

export function loadOfflineDailyEvalEntries(): DailyStudentEvaluationEntry[] | null {
  return loadOfflineScopedData<DailyStudentEvaluationEntry[]>(DAILY_EVAL_ENTRIES_KEY);
}

export function saveOfflineStudentDailyEvalEntries(
  nationalId: string,
  entries: DailyStudentEvaluationEntry[]
): void {
  const cleanId = String(nationalId || '').trim();
  if (!cleanId) return;
  saveOfflineScopedData(`${DAILY_EVAL_STUDENT_ENTRIES_PREFIX}${cleanId}`, entries);
}

export function loadOfflineStudentDailyEvalEntries(
  nationalId: string
): DailyStudentEvaluationEntry[] | null {
  const cleanId = String(nationalId || '').trim();
  if (!cleanId) return null;
  return loadOfflineScopedData<DailyStudentEvaluationEntry[]>(
    `${DAILY_EVAL_STUDENT_ENTRIES_PREFIX}${cleanId}`
  );
}

export function saveOfflineDailyEvalAuditLogs(logs: DailyEvaluationAuditLog[]): void {
  saveOfflineScopedData(DAILY_EVAL_AUDIT_KEY, logs);
}

export function loadOfflineDailyEvalAuditLogs(): DailyEvaluationAuditLog[] | null {
  return loadOfflineScopedData<DailyEvaluationAuditLog[]>(DAILY_EVAL_AUDIT_KEY);
}

export function saveOfflineDailyEvalSettings(settings: DailyEvaluationSettings): void {
  saveOfflineScopedData(`${DAILY_EVAL_SETTINGS_PREFIX}${settings.teacherUsername}`, settings);
}

export function loadOfflineDailyEvalSettings(
  teacherUsername: string
): DailyEvaluationSettings | null {
  return loadOfflineScopedData<DailyEvaluationSettings>(
    `${DAILY_EVAL_SETTINGS_PREFIX}${teacherUsername}`
  );
}

const EXAM_SEATING_HALLS_KEY = `${KEY_PREFIX}exam_seating_halls_v1`;
const EXAM_SEATING_PLANS_KEY = `${KEY_PREFIX}exam_seating_plans_v1`;
const EXAM_SEATING_ASSIGNMENTS_KEY = `${KEY_PREFIX}exam_seating_assignments_v1`;
const EXAM_SEATING_STUDENT_PREFIX = `${KEY_PREFIX}exam_seating_student_v1:`;

export function saveOfflineExamHallTemplates(halls: ExamHallTemplate[]): void {
  saveOfflineScopedData(EXAM_SEATING_HALLS_KEY, halls);
  setLocalBucket('exam_hall_templates', halls);
}

export function loadOfflineExamHallTemplates(): ExamHallTemplate[] | null {
  return (
    loadOfflineScopedData<ExamHallTemplate[]>(EXAM_SEATING_HALLS_KEY) ??
    getLocalBucketSync<ExamHallTemplate>('exam_hall_templates')
  );
}

export function saveOfflineExamSeatingPlans(plans: ExamSeatingPlan[]): void {
  saveOfflineScopedData(EXAM_SEATING_PLANS_KEY, plans);
  setLocalBucket('exam_seating_plans', plans);
  setLocalBucket(
    'exam_seating_plans_pub',
    plans.filter((p) => p.status === 'published')
  );
}

export function loadOfflineExamSeatingPlans(): ExamSeatingPlan[] | null {
  return (
    loadOfflineScopedData<ExamSeatingPlan[]>(EXAM_SEATING_PLANS_KEY) ??
    getLocalBucketSync<ExamSeatingPlan>('exam_seating_plans')
  );
}

export function saveOfflineExamSeatAssignments(assignments: ExamSeatAssignment[]): void {
  saveOfflineScopedData(EXAM_SEATING_ASSIGNMENTS_KEY, assignments);
  setLocalBucket('exam_seat_assignments', assignments);
}

export function loadOfflineExamSeatAssignments(): ExamSeatAssignment[] | null {
  return (
    loadOfflineScopedData<ExamSeatAssignment[]>(EXAM_SEATING_ASSIGNMENTS_KEY) ??
    getLocalBucketSync<ExamSeatAssignment>('exam_seat_assignments')
  );
}

const EXAM_SEATING_STUDENT_HALL_PREFIX = `${KEY_PREFIX}exam_seating_student_hall_v1:`;

export function saveOfflineStudentExamSeatAssignments(
  nationalId: string,
  assignments: ExamSeatAssignment[]
): void {
  const cleanId = String(nationalId || '').trim();
  if (!cleanId) return;
  saveOfflineScopedData(`${EXAM_SEATING_STUDENT_PREFIX}${cleanId}`, assignments);
}

export function loadOfflineStudentExamSeatAssignments(
  nationalId: string
): ExamSeatAssignment[] | null {
  const cleanId = String(nationalId || '').trim();
  if (!cleanId) return null;
  return loadOfflineScopedData<ExamSeatAssignment[]>(
    `${EXAM_SEATING_STUDENT_PREFIX}${cleanId}`
  );
}

export function saveOfflineStudentHallExamSeatAssignments(
  nationalId: string,
  assignments: ExamSeatAssignment[]
): void {
  const cleanId = String(nationalId || '').trim();
  if (!cleanId) return;
  saveOfflineScopedData(`${EXAM_SEATING_STUDENT_HALL_PREFIX}${cleanId}`, assignments);
}

export function loadOfflineStudentHallExamSeatAssignments(
  nationalId: string
): ExamSeatAssignment[] | null {
  const cleanId = String(nationalId || '').trim();
  if (!cleanId) return null;
  return loadOfflineScopedData<ExamSeatAssignment[]>(
    `${EXAM_SEATING_STUDENT_HALL_PREFIX}${cleanId}`
  );
}

export function hasAnyCachedPortalData(): boolean {
  if (typeof window === 'undefined') return false;
  if (loadOfflineBootstrap() !== null) return true;
  if (loadOfflineAdminSnapshot() !== null) return true;
  try {
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const key = window.localStorage.key(i);
      if (
        key &&
        (key.startsWith(`${KEY_PREFIX}bootstrap:`) ||
          key.startsWith(`${KEY_PREFIX}admin_snapshot:`) ||
          key.startsWith(`${KEY_PREFIX}student_results:`) ||
          key.startsWith(`${KEY_PREFIX}student_attendance:`) ||
          key === ADMIN_SESSION_MIRROR_KEY ||
          key === 'almuntadhar_parent_session_v1' ||
          key === 'almuntadhar_student_session_v1')
      ) {
        return true;
      }
    }
  } catch {
    // ignore storage read errors
  }
  return false;
}



