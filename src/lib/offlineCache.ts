import type {
  AcademicYear,
  AdminNote,
  AdminUser,
  AllPublishedReportCard,
  Announcement,
  AuditLog,
  Exam,
  ExamScheduleEntry,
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

function writeStorage(key: string, value: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Ignore storage quota / private mode restrictions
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
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(key);
  } catch {
    // ignore
  }
}

export function saveOfflineScopedData<T>(key: string, data: T): void {
  writeStorage(key, serializeOfflineEnvelope(data));
}

export function loadOfflineScopedData<T>(key: string): T | null {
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
  return (
    loadOfflineScopedData<CachedBootstrapPayload>(buildBootstrapCacheKey(yearId)) ??
    loadOfflineScopedData<CachedBootstrapPayload>(buildBootstrapCacheKey(null))
  );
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
  if (!cached || cached.tokenPrefix !== currentToken.slice(0, 16)) return null;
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
}

export function loadOfflineWeeklySchedules(): WeeklyScheduleEntry[] | null {
  return loadOfflineScopedData<WeeklyScheduleEntry[]>(WEEKLY_SCHEDULES_KEY);
}

export function saveOfflineWeeklyScheduleConfigs(
  configs: import('../types/school.ts').WeeklyScheduleConfig[]
): void {
  saveOfflineScopedData(WEEKLY_SCHEDULE_CONFIGS_KEY, configs);
}

export function loadOfflineWeeklyScheduleConfigs():
  | import('../types/school.ts').WeeklyScheduleConfig[]
  | null {
  return loadOfflineScopedData<import('../types/school.ts').WeeklyScheduleConfig[]>(
    WEEKLY_SCHEDULE_CONFIGS_KEY
  );
}

export function saveOfflineExamSchedules(entries: ExamScheduleEntry[]): void {
  saveOfflineScopedData(EXAM_SCHEDULES_KEY, entries);
}

export function loadOfflineExamSchedules(): ExamScheduleEntry[] | null {
  return loadOfflineScopedData<ExamScheduleEntry[]>(EXAM_SCHEDULES_KEY);
}

export function saveOfflineExamScheduleConfigs(
  configs: import('../types/school.ts').ExamScheduleConfig[]
): void {
  saveOfflineScopedData(EXAM_SCHEDULE_CONFIGS_KEY, configs);
}

export function loadOfflineExamScheduleConfigs():
  | import('../types/school.ts').ExamScheduleConfig[]
  | null {
  return loadOfflineScopedData<import('../types/school.ts').ExamScheduleConfig[]>(
    EXAM_SCHEDULE_CONFIGS_KEY
  );
}

export function saveOfflineScheduleRevisions(logs: ScheduleRevisionLog[]): void {
  saveOfflineScopedData(SCHEDULE_REVISIONS_KEY, logs);
}

export function loadOfflineScheduleRevisions(): ScheduleRevisionLog[] | null {
  return loadOfflineScopedData<ScheduleRevisionLog[]>(SCHEDULE_REVISIONS_KEY);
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

