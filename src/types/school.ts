export type GradeStatus =
  | 'draft'
  | 'in_review'
  | 'ready'
  | 'published'
  | 'withdrawn'
  | 'archived';

export const GRADE_STATUS_LABELS: Record<GradeStatus, string> = {
  draft: 'مسودة',
  in_review: 'قيد المراجعة',
  ready: 'جاهزة للنشر',
  published: 'منشورة',
  withdrawn: 'مسحوبة',
  archived: 'مؤرشفة',
};

export type AdminRole = 'owner' | 'supervisor' | 'teacher';

export interface TeacherAssignment {
  id?: number;
  classId: number;
  className?: string;
  sectionId: number | null;
  sectionName?: string | null;
  subjectId: number;
  subjectName?: string;
}

export interface AdminPermissions {
  manageStudents: boolean;
  manageStructure: boolean;
  manageGrades: boolean;
  publishGrades: boolean;
  manageImportExport: boolean;
  manageAnnouncements: boolean;
  manageSettings: boolean;
  manageNotes: boolean;
  manageSchedules?: boolean;
}

export interface AdminUser {
  id: number;
  username: string;
  fullName: string;
  role: AdminRole;
  isActive: boolean;
  googleEmail?: string | null;
  avatarUrl?: string | null;
  permissions: AdminPermissions;
  assignments?: TeacherAssignment[];
  createdAt: string;
  lastLoginAt: string | null;
}

export interface GroupRosterSubject {
  id: number;
  name: string;
  maxScore: number;
}

export interface GroupRosterRow {
  sequence: number;
  studentId: number;
  fullName: string;
  inquiryCode: string;
  className: string;
  sectionName: string;
  scoresBySubject: Record<number, { score: number | null; status: GradeStatus; notes: string }>;
}

export type GroupRosterMode = 'exam_all_subjects' | 'subject_multi_exams';

export interface GroupExamRoster {
  schoolName: string;
  republicHeader: string;
  ministryHeader: string;
  directorate: string;
  academicYear: string;
  footerText: string;
  emblemUrl: string;
  rosterMode?: GroupRosterMode;
  examId: number;
  examIds?: number[];
  examName: string;
  examLabel?: string;
  className: string;
  sectionLabel: string;
  includeAllSections: boolean;
  subjectId: number | null;
  subjectLabel: string;
  subjects: GroupRosterSubject[];
  rows: GroupRosterRow[];
}

export type EffortCalculationTarget =
  | 'sem1Average'
  | 'sem2Average'
  | 'bothTerms'
  | 'annualEffort'
  | 'finalGrade'
  | 'all';

export interface PublishedGradeNotificationItem {
  studentNationalId: string;
  studentName: string;
  subjectId: number;
  subjectName: string;
  examId: number;
  examName: string;
  score: number;
}

export interface EffortCalculationResult {
  ok?: boolean;
  calculatedCount: number;
  skippedIncompleteCount: number;
  targetExamNames: string[];
  status: GradeStatus;
  publishedSubjectCount?: number;
  publishedItems?: PublishedGradeNotificationItem[];
}

export interface AcademicYear {
  id: number;
  name: string;
  isCurrent: boolean;
  isActive: boolean;
  grade6MaxFailSubjects: number;
  grade6DecisionBonus: number;
  exemptionGeneralMinAvg: number;
  exemptionMinSubject: number;
  exemptionIndividualMin: number;
  attendanceLessonsPerDay: number;
  attendanceLessonsToDay: number;
  attendanceWarning1Days: number;
  attendanceWarning2Days: number;
  attendanceWarning3Days: number;
  createdAt: string;
}

export interface SchoolClass {
  id: number;
  name: string;
  displayOrder: number;
  isMinisterial: boolean;
  createdAt: string;
}

export interface Section {
  id: number;
  academicYearId: number;
  classId: number;
  className?: string;
  name: string;
  isActive: boolean;
  createdAt: string;
}

export interface Subject {
  id: number;
  academicYearId: number;
  name: string;
  maxScore: number;
  displayOrder: number;
  classId: number | null;
  sectionId: number | null;
  className?: string | null;
  sectionName?: string | null;
  isActive: boolean;
}

export interface Exam {
  id: number;
  academicYearId: number;
  name: string;
  displayOrder: number;
  isActive: boolean;
  academicYear: string;
  createdAt: string;
}

export interface Student {
  id: number;
  academicYearId: number;
  fullName: string;
  inquiryCode: string;
  classId: number;
  sectionId: number;
  className?: string;
  sectionName?: string;
  isActive: boolean;
  notes: string;
  parentWhatsapp?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ExamScheduleConfig {
  id: string;
  academicYearId: number;
  scopeKey: string;
  examTitle?: string | null;
  instructions: string;
  updatedBy: string;
  updatedByName?: string;
  updatedAt: string;
}

export interface GradeRecord {
  id: number;
  academicYearId?: number;
  studentId: number;
  subjectId: number;
  examId: number;
  score: number | null;
  status: GradeStatus;
  notes: string;
  updatedBy: string;
  updatedAt: string;
  publishedAt: string | null;
}

export type MinisterialDecision = 'qualified' | 'not_qualified';

export interface Grade6SubjectQualification {
  id?: number;
  academicYearId: number;
  studentId: number;
  subjectId: number;
  decision: MinisterialDecision | null;
  decisionSource: 'manual' | 'import' | 'approved_calculation';
  bonusApplied: number;
  status: 'draft' | 'published';
  notes: string;
  updatedBy?: string;
  updatedAt?: string;
  publishedAt?: string | null;
}

export interface Grade6OverallQualification {
  id?: number;
  academicYearId: number;
  studentId: number;
  decision: MinisterialDecision | null;
  decisionSource: 'manual' | 'import' | 'approved_calculation';
  bonusUsed: number;
  maxFailSubjects: number;
  decisionBonusLimit: number;
  status: 'draft' | 'published';
  notes: string;
  updatedBy?: string;
  updatedAt?: string;
  publishedAt?: string | null;
}

export type ExemptionDecision = 'exempt' | 'not_exempt';

export interface SubjectExemption {
  id?: number;
  academicYearId: number;
  studentId: number;
  subjectId: number;
  decision: ExemptionDecision | null;
  exemptionType: 'individual' | 'general';
  decisionSource: 'manual' | 'import' | 'approved_calculation';
  status: 'draft' | 'published';
  notes: string;
  updatedBy?: string;
  updatedAt?: string;
  publishedAt?: string | null;
}

export interface OverallExemption {
  id?: number;
  academicYearId: number;
  studentId: number;
  decision: ExemptionDecision | null;
  annualAverage: number | null;
  decisionSource: 'manual' | 'import' | 'approved_calculation';
  status: 'draft' | 'published';
  notes: string;
  updatedBy?: string;
  updatedAt?: string;
  publishedAt?: string | null;
}

export type ObjectionStatus = 'pending' | 'matching' | 'mismatching';

export interface GradeObjection {
  id: number;
  academicYearId: number;
  studentId: number;
  studentName?: string;
  inquiryCode?: string;
  classId?: number;
  className?: string;
  sectionName?: string;
  subjectId: number;
  subjectName?: string;
  examId: number;
  examName?: string;
  recordedScore: number | null;
  reason: string;
  status: ObjectionStatus;
  correctedScore: number | null;
  adminNote: string;
  isPublished: boolean;
  createdAt: string;
  resolvedAt: string | null;
  resolvedBy: string | null;
}

export interface PublicObjectionNoticeItem {
  id: number;
  subjectId: number;
  subjectName: string;
  examId: number;
  examName: string;
  status: 'matching' | 'mismatching';
  recordedScore: number | null;
  correctedScore: number | null;
  adminNote: string;
  resolvedAt: string | null;
}

export interface ControlBarcodePayload {
  v: 1;
  sId: number;
  code: string;
  yId: number;
}

export interface PromotionCandidate {
  studentId: number;
  fullName: string;
  inquiryCode: string;
  sourceClassId: number;
  sourceClassName: string;
  sourceSectionId: number;
  sourceSectionName: string;
  standing: 'ناجح' | 'مكمل' | 'راسب' | 'قيد استكمال العام الدراسي';
  eligible: boolean;
  alreadyInTargetYear: boolean;
  reason: string;
}

export interface ReportCardRow {
  sequence: number;
  subjectId: number;
  subjectName: string;
  maxScore: number | null;
  score: number | null;
  rating: string;
  notes?: string;
  isSecondRoundUpdated?: boolean;
  isExempt?: boolean;
}

export interface PublicReportCard {
  schoolName: string;
  republicHeader: string;
  ministryHeader: string;
  directorate: string;
  academicYear: string;
  footerText: string;
  emblemUrl: string;
  ministrySealUrl: string;
  primaryColor: string;
  accentColor: string;
  examName: string;
  issuedAt: string | null;
  student: {
    fullName: string;
    inquiryCode: string;
    className: string;
    sectionName: string;
  };
  hasNotesColumn: boolean;
  hasMaxScoreColumn: boolean;
  rows: ReportCardRow[];
  summary: {
    subjectCount: number;
    totalScore: number;
    totalMaxScore: number | null;
    average: number;
    overallRating: string;
  } | null;
}

export interface IraqiCardRow {
  sequence: number;
  subjectId: number;
  subjectName: string;
  sem1Month1: number | null;
  sem1Month2: number | null;
  sem1Average: number | null;
  midyear: number | null;
  sem2Month1: number | null;
  sem2Month2: number | null;
  sem2Average: number | null;
  annualEffort: number | null;
  finalExam: number | null;
  finalGrade: number | null;
  secondRoundScore?: number | null;
  isSecondRoundUpdated?: boolean;
  isIndividualExempt?: boolean;
  isGeneralExempt?: boolean;
  ministerialQualification?: MinisterialDecision | null;
  notes: string;
}

export interface IraqiCardColumnSummary {
  count: number;
  total: number;
  average: number;
}

export interface IraqiCardSummary {
  subjectCount: number;
  sem1Month1: IraqiCardColumnSummary | null;
  sem1Month2: IraqiCardColumnSummary | null;
  sem1Average: IraqiCardColumnSummary | null;
  midyear: IraqiCardColumnSummary | null;
  sem2Month1: IraqiCardColumnSummary | null;
  sem2Month2: IraqiCardColumnSummary | null;
  sem2Average: IraqiCardColumnSummary | null;
  annualEffort: IraqiCardColumnSummary | null;
  finalExam: IraqiCardColumnSummary | null;
  finalGrade: IraqiCardColumnSummary | null;
  failingCount: number;
  standing: 'ناجح' | 'مكمل' | 'راسب' | 'قيد استكمال العام الدراسي';
  round1Result: 'ناجح' | 'مكمل' | 'راسب' | '';
  round1FailingSubjects?: string[];
  isGeneralExempt?: boolean;
  hasSecondRoundUpdates?: boolean;
  ministerialDecision?: MinisterialDecision | null;
  ministerialResultText?: 'مؤهل للامتحان الوزاري' | 'غير مؤهل للامتحان الوزاري' | '';
}

export interface PublishLink {
  id: number;
  academicYearId?: number;
  slug: string;
  title: string;
  classId: number;
  className?: string;
  sectionId: number | null;
  sectionName?: string | null;
  subjectId: number | null;
  subjectName?: string | null;
  examId: number;
  examName?: string;
  createdBy: string;
  createdAt: string;
}

export interface AllPublishedReportCard {
  schoolName: string;
  republicHeader: string;
  ministryHeader: string;
  directorate: string;
  academicYear: string;
  footerText: string;
  emblemUrl: string;
  ministrySealUrl: string;
  primaryColor: string;
  accentColor: string;
  isMinisterial?: boolean;
  student: {
    fullName: string;
    inquiryCode: string;
    className: string;
    sectionName: string;
  };
  exams: Array<{
    examId: number;
    examName: string;
    issuedAt: string | null;
    hasNotesColumn: boolean;
    hasMaxScoreColumn: boolean;
    rows: ReportCardRow[];
    summary: {
      subjectCount: number;
      totalScore: number;
      totalMaxScore: number | null;
      average: number;
      overallRating: string;
    } | null;
  }>;
  matrixSubjects: Array<{
    sequence: number;
    subjectId: number;
    subjectName: string;
    maxScore: number | null;
    scoresByExam: Record<number, { score: number | null; rating: string; notes?: string } | undefined>;
  }>;
  iraqiRows: IraqiCardRow[];
  iraqiSummary: IraqiCardSummary;
}

export type PublicSyncMode = 'all_updates' | 'published_only' | 'disabled';

export interface SchoolSettings {
  schoolName: string;
  republicHeader: string;
  ministryHeader: string;
  directorate: string;
  academicYear: string;
  contactInfo: string;
  footerText: string;
  printNote: string;
  emblemUrl: string;
  ministrySealUrl: string;
  primaryColor: string;
  accentColor: string;
  publicSyncMode?: PublicSyncMode;
}

export type HomePostCategory =
  | 'مهم'
  | 'تنبيه'
  | 'تنويه'
  | 'عاجل'
  | 'إعلان'
  | 'عطلة رسمية'
  | (string & {});

export interface AnnouncementAttachment {
  id?: string;
  kind: 'image' | 'video' | 'document';
  url: string;
  storagePath?: string | null;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
}

export interface AnnouncementVoiceNote {
  url: string;
  storagePath?: string | null;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  durationSec: number;
}

export interface Announcement {
  id: number;
  title: string;
  customTitle?: string | null;
  body: string;
  publishDate: string;
  status: 'published' | 'draft' | 'archived';
  category?: HomePostCategory | BroadcastCategory;
  attachments?: AnnouncementAttachment[];
  voiceNote?: AnnouncementVoiceNote | null;
  authorRole?: AdminRole;
  authorUsername?: string;
  authorFullName?: string;
  authorSignature?: string;
  authorUid?: string | null;
  audienceMode?: AudienceTargetMode;
  audienceTargets?: AudienceScopeTarget[];
  audienceTargetKeys?: string[];
  audienceSummary?: string;
  createdBy: string;
  createdAt: string;
  updatedAt?: string;
}

export interface AuditLog {
  id: number;
  actorUsername: string;
  actorName?: string;
  actorRole?: string;
  operationType?: 'add' | 'edit' | 'entry' | 'delete' | 'publish' | 'export' | 'other';
  targetLabel?: string;
  action: string;
  entityType: string;
  entityId: string;
  summary: string;
  createdAt: string;
}

export interface AdminNote {
  id: number;
  title: string;
  content: string;
  color: string;
  pinned: boolean;
  updatedBy: string;
  updatedAt: string;
}

export interface ImportRowPreview<T> {
  rowNumber: number;
  raw: Record<string, string>;
  valid: boolean;
  errors: string[];
  warnings?: ValidationIssue[];
  consistency?: GradeConsistencyComparison | null;
  normalized?: T;
}

export interface ImportPreviewResponse<T> {
  totalRows: number;
  validCount: number;
  invalidCount: number;
  warningCount?: number;
  fileHash?: string;
  fileName?: string;
  duplicateFileWarning?: DuplicateImportFileWarning | null;
  validationIssues?: ValidationIssue[];
  consistencyComparisons?: GradeConsistencyComparison[];
  rows: ImportRowPreview<T>[];
}

export type AttendanceLessonStatus = 'present' | 'absent' | 'leave';
export type AttendancePublishStatus = 'draft' | 'published';
export type AttendanceWarningLevel = 'none' | 'warning1' | 'warning2' | 'warning3';

export interface AttendanceConfig {
  academicYearId: number;
  lessonsPerDay: number;
  absentLessonsToFullDay: number;
  warning1Days: number;
  warning2Days: number;
  warning3Days: number;
}

export interface AttendanceLessonEntry {
  lessonNumber: number;
  status: AttendanceLessonStatus;
  reason: string;
  publishStatus?: AttendancePublishStatus;
}

export interface AttendanceRawRow {
  id?: number;
  academicYearId: number;
  studentId: number;
  date: string;
  lessonNumber: number;
  status: 'absent' | 'leave';
  reason: string;
  notes: string;
  publishStatus: AttendancePublishStatus;
  updatedBy?: string;
  updatedAt?: string;
  publishedAt?: string | null;
}

export interface AttendanceDayDetail {
  date: string;
  dayName: string;
  lessons: AttendanceLessonEntry[];
  absentLessonCount: number;
  leaveLessonCount: number;
  countedAsFullDay: boolean;
  partialAbsentLessons: number;
  dayType: 'full_absent' | 'partial_absent' | 'leave' | 'mixed';
  reasonsText: string;
  notes: string;
  publishStatus: 'published' | 'draft' | 'mixed';
}

export interface AttendanceDirectRow {
  id?: number;
  academicYearId: number;
  studentId: number;
  fullAbsentDays: number;
  absentLessons: number;
  leaveDays: number;
  notes: string;
  publishStatus: AttendancePublishStatus;
  updatedBy?: string;
  updatedAt?: string;
  publishedAt?: string | null;
}

export interface StudentAttendanceSummary {
  studentId: number;
  fullName: string;
  inquiryCode: string;
  classId: number;
  className: string;
  sectionId: number;
  sectionName: string;
  dailyFullAbsentDays: number;
  dailyPartialAbsentLessons: number;
  directFullAbsentDays: number;
  directAbsentLessons: number;
  directLeaveDays: number;
  directNotes: string;
  directPublishStatus: AttendancePublishStatus | 'none';
  hasDirectRecord: boolean;
  fullAbsentDays: number;
  partialAbsentLessonsTotal: number;
  convertedDaysFromLessons: number;
  effectiveAbsentDays: number;
  remainingAbsentLessons: number;
  totalRawAbsentLessons: number;
  leaveDaysCount: number;
  totalLeaveLessons: number;
  warningLevel: AttendanceWarningLevel;
  warningLabel: string;
  publishStatus: 'published' | 'draft' | 'mixed' | 'none';
  publishedDaysCount: number;
  draftDaysCount: number;
  days: AttendanceDayDetail[];
}

export interface PublicAttendanceReport {
  schoolName: string;
  republicHeader: string;
  ministryHeader: string;
  directorate: string;
  academicYear: string;
  footerText: string;
  emblemUrl: string;
  student: {
    fullName: string;
    inquiryCode: string;
    className: string;
    sectionName: string;
  };
  config: AttendanceConfig;
  summary: StudentAttendanceSummary;
}

export interface AttendanceImportNormalizedRow {
  studentId: number;
  inquiryCode: string;
  fullName: string;
  date: string;
  dayName: string;
  lessons: Array<{
    lessonNumber: number;
    status: AttendanceLessonStatus;
    reason: string;
  }>;
  notes: string;
}

export interface DirectAttendanceImportNormalizedRow {
  studentId: number;
  inquiryCode: string;
  fullName: string;
  fullAbsentDays: number;
  absentLessons: number;
  leaveDays: number;
  notes: string;
}

export type SyncEventCategory =
  | 'grades'
  | 'attendance'
  | 'students'
  | 'structure'
  | 'announcements'
  | 'settings';

export interface SyncEvent {
  id: number;
  academicYearId: number;
  category: SyncEventCategory;
  action: string;
  actorUsername: string;
  actorName: string;
  actorRole: AdminRole | 'public';
  isPublished: boolean;
  classId: number | null;
  examId: number | null;
  subjectId: number | null;
  summary: string;
  createdAt: string;
}

export type PortalEntryRole = 'admin' | 'teacher' | 'student' | 'parent';

export type FirestoreUserRole = 'admin' | 'assistant' | 'teacher' | 'student';

export interface PortalUserDoc {
  id: string;
  role: FirestoreUserRole;
  fullName: string;
  username?: string;
  nationalId?: string;
  parentWhatsapp?: string;
  classId?: number | null;
  className?: string;
  sectionId?: number | null;
  sectionName?: string;
  linkedGoogleUid?: string | null;
  linkedGoogleEmail?: string | null;
  googleLinkedAt?: string | null;
  avatarUrl?: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export type AccountChangeRequestStatus = 'pending' | 'approved' | 'rejected';

export interface AccountChangeRequest {
  id: string;
  nationalId: string;
  studentName: string;
  className: string;
  sectionName: string;
  previousGoogleUid: string | null;
  previousGoogleEmail: string | null;
  newGoogleUid: string;
  newGoogleEmail: string;
  newGoogleDisplayName: string;
  parentWhatsapp?: string;
  nationalIdImageUrl: string;
  selfieImageUrl: string;
  notes?: string;
  status: AccountChangeRequestStatus;
  rejectionReason?: string;
  reviewedBy?: string | null;
  reviewedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface StaffGoogleChangeRequest {
  id: string;
  username: string;
  fullName: string;
  role: AdminRole;
  previousGoogleEmail: string | null;
  newGoogleEmail: string;
  newGoogleUid: string;
  newGoogleDisplayName: string;
  reasonNote?: string;
  status: AccountChangeRequestStatus;
  rejectionReason?: string | null;
  reviewedBy?: string | null;
  reviewedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface StudentPersistentSession {
  nationalId: string;
  studentId?: number;
  fullName: string;
  classId: number;
  className: string;
  sectionId: number;
  sectionName: string;
  googleUid: string;
  googleEmail: string;
  parentWhatsapp?: string;
  loggedInAt: string;
}

export type AudienceTargetMode = 'all' | 'class' | 'section' | 'class_section' | 'custom' | 'multi';

export interface AudienceScopeTarget {
  classId: number;
  className: string;
  sectionId?: number | null;
  sectionName?: string | null;
}

export type BroadcastCategory =
  | 'مهم'
  | 'تنبيه'
  | 'تنويه'
  | 'عاجل'
  | 'إعلان'
  | 'عطلة رسمية'
  | 'normal'
  | 'announcement'
  | 'official_notice'
  | 'important_alert'
  | 'admin_notice'
  | 'urgent'
  | 'exam'
  | 'activity';

export type SupportInquiryStatus = 'open' | 'in_progress' | 'resolved' | 'closed' | 'answered';

export interface SupportInquiry {
  id: string;
  studentId?: number;
  fullName?: string | null;
  inquiryCode?: string | null;
  className?: string | null;
  sectionName?: string | null;
  subject?: string | null;
  message?: string | null;
  question?: string | null;
  botSuggestion?: string | null;
  senderName?: string | null;
  senderRole?: string | null;
  senderClassName?: string | null;
  senderSectionName?: string | null;
  senderNationalId?: string | null;
  status: SupportInquiryStatus;
  adminReply?: string | null;
  repliedBy?: string | null;
  repliedAt?: string | null;
  createdAt?: string;
  updatedAt?: string;
}

export type PrivateInquiryStatus = 'new' | 'in_progress' | 'answered';
export type PrivateInquiryRecipientType = 'administration' | 'teacher';

export interface PrivateInquiryAttachment {
  kind: 'image' | 'document';
  url: string;
  storagePath?: string | null;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
}

export interface PrivateInquiryMessage {
  id: string;
  inquiryId: string;
  senderRole: 'student' | 'admin' | 'teacher' | 'administration';
  senderKey: string;
  senderName: string;
  text: string;
  attachment: PrivateInquiryAttachment | null;
  createdAt: string;
}

export interface PrivateInquiryThread {
  id: string;
  recipientType: PrivateInquiryRecipientType;
  studentNationalId: string;
  studentId?: number | null;
  studentFullName: string;
  studentName?: string;
  classId: number;
  className: string;
  sectionId: number;
  sectionName: string;
  teacherUsername?: string | null;
  teacherFullName?: string | null;
  teacherName?: string | null;
  subjectId?: number | null;
  subjectName?: string | null;
  title: string;
  status: PrivateInquiryStatus;
  lastMessagePreview: string;
  lastMessageSenderRole: 'student' | 'admin' | 'teacher' | 'administration';
  lastSenderRole?: 'student' | 'admin' | 'teacher' | 'administration';
  unreadForStudent?: boolean;
  unreadByStudent?: boolean;
  unreadForRecipient?: boolean;
  unreadByRecipient?: boolean;
  messagesCount: number;
  createdAt: string;
  updatedAt: string;
  answeredAt?: string | null;
  messages?: PrivateInquiryMessage[];
}

export interface EligibleInquiryTeacher {
  teacherUsername: string;
  teacherFullName: string;
  teacherAvatarUrl: string | null;
  subjectId: number;
  subjectName: string;
  classId: number;
  className: string;
  sectionId: number | null;
  sectionName: string | null;
}

export type AppNotificationCategory =
  | 'announcement'
  | 'grade'
  | 'grade_published'
  | 'grade_saved'
  | 'attendance'
  | 'objection'
  | 'objection_published'
  | 'objection_resolved'
  | 'support'
  | 'system'
  | 'inquiry_reply'
  | 'inquiry_new'
  | 'schedule_published'
  | 'schedule_updated'
  | 'exam_postponed'
  | 'exam_cancelled'
  | string;

export type AppNotificationNavigationTarget =
  | 'home'
  | 'inquiries'
  | 'grades'
  | 'attendance'
  | 'objections'
  | 'schedules'
  | 'overview'
  | 'administration'
  | string;

export interface AppNotification {
  id: string;
  recipientKey?: string | null;
  recipientRole?: string;
  targetKeys?: string[];
  category: AppNotificationCategory;
  title: string;
  body: string;
  isRead: boolean;
  navigationTarget: AppNotificationNavigationTarget;
  navigationMeta?: Record<string, any>;
  createdBy?: string;
  createdAt: string;
}

export type DayOfWeekKey =
  | 'sunday'
  | 'monday'
  | 'tuesday'
  | 'wednesday'
  | 'thursday'
  | 'saturday';

export type WeeklyShiftType = 'morning' | 'afternoon';

export interface WeeklyScheduleConfig {
  id: string;
  academicYearId: number;
  classId: number;
  sectionId: number | null;
  shift: WeeklyShiftType;
  shiftStartTime: string;
  lessonDurationMinutes: number;
  breakDurationMinutes: number;
  lessonsCount: number;
  formNumber?: string;
  updatedBy: string;
  updatedAt: string;
}

export interface WeeklyScheduleEntry {
  id: string;
  academicYearId: number;
  classId: number;
  className: string;
  sectionId: number | null;
  sectionName: string | null;
  shift?: WeeklyShiftType;
  dayOfWeek: DayOfWeekKey;
  periodNumber: number;
  startTime: string;
  endTime: string;
  subjectId: number;
  subjectName: string;
  teacherUsername: string;
  teacherName: string;
  room?: string;
  isPublished: boolean;
  notes?: string;
  updatedBy: string;
  updatedByName?: string;
  createdAt: string;
  updatedAt: string;
}

export type ExamScheduleTypeKey =
  | 'monthly'
  | 'midyear'
  | 'final'
  | 'round1'
  | 'round2'
  | 'custom';

export type ExamScheduleStatus = 'scheduled' | 'postponed' | 'cancelled' | 'completed';

export interface ExamScheduleEntry {
  id: string;
  academicYearId: number;
  examId?: number | null;
  examType: ExamScheduleTypeKey;
  examTitle: string;
  classId: number;
  className: string;
  sectionId: number | null;
  sectionName: string | null;
  subjectId: number;
  subjectName: string;
  subdivisionKey?: string | null;
  examDate: string; // YYYY-MM-DD
  startTime: string;
  endTime: string;
  room?: string;
  status: ExamScheduleStatus;
  postponementReason?: string | null;
  newExamDate?: string | null;
  isPublished: boolean;
  isArchived?: boolean;
  notes?: string;
  examMaterial?: string | null;
  updatedBy: string;
  updatedByName?: string;
  createdAt: string;
  updatedAt: string;
}

export type ScheduleRevisionAction =
  | 'created'
  | 'updated'
  | 'published'
  | 'unpublished'
  | 'postponed'
  | 'cancelled'
  | 'deleted'
  | 'archived'
  | 'restored';

export interface ScheduleRevisionLog {
  id: string;
  academicYearId: number;
  scheduleKind: 'weekly' | 'exam';
  action: ScheduleRevisionAction;
  entityId: string;
  classId: number;
  className: string;
  sectionId: number | null;
  sectionName: string | null;
  summary: string;
  actorUsername: string;
  actorName: string;
  createdAt: string;
}

export type ValidationSeverity = 'info' | 'warning' | 'critical';

export type ValidationEntityType =
  | 'student'
  | 'grade'
  | 'import_file'
  | 'teacher_assignment'
  | 'weekly_schedule'
  | 'exam_schedule';

export interface ValidationIssue {
  id: string;
  code: string;
  severity: ValidationSeverity;
  entityType: ValidationEntityType;
  field?: string;
  recordId?: string | number | null;
  recordLabel: string;
  message: string;
  originalValue?: string | null;
  enteredValue?: string | null;
  canAdminOverride: boolean;
}

export interface GradeConsistencyComponent {
  label: string;
  slot: string;
  score: number;
}

export interface GradeConsistencyComparison {
  targetSlot: string;
  targetExamName: string;
  direction: 'derived_check' | 'component_impact';
  formulaLabel: string;
  components: GradeConsistencyComponent[];
  calculatedScore: number;
  enteredScore: number;
  difference: number;
  absDifference: number;
  isConsistent: boolean;
}

export interface ValidationOverrideRecord {
  id: string;
  academicYearId: number;
  actorUsername: string;
  actorName: string;
  actorRole: AdminRole;
  entityType: ValidationEntityType;
  entityId: string;
  recordLabel: string;
  issueCode: string;
  issueMessage: string;
  originalValue: string;
  newValue: string;
  reason: string;
  createdAt: string;
}

export interface ImportedFileRecord {
  id: string;
  academicYearId: number;
  importType: 'students' | 'grades';
  fileHash: string;
  fileName: string;
  rowCount: number;
  importedCount: number;
  importedByUsername: string;
  importedByName: string;
  createdAt: string;
}

export interface DuplicateImportFileWarning {
  fileHash: string;
  fileName: string;
  isExactContentMatch: boolean;
  previousRecord: ImportedFileRecord;
  message: string;
}

export interface VoiceMatchCandidate {
  student: Student;
  confidence: number;
  matchReason: string;
}

// ============================================================================
// DAILY EVALUATION SYSTEM (نظام التقييم اليومي)
// ============================================================================

export type DailyEvalSemester = 'sem1' | 'sem2';
export type DailyEvalMonth = 'm1' | 'm2';
export type DailyEvalSheetStatus = 'draft' | 'approved' | 'published';
export type DailyEvalAuditAction = 'created' | 'updated' | 'approved' | 'published';
export type DailyEvalColorTone = 'rose' | 'amber' | 'slate' | 'sky' | 'blue' | 'emerald';

export interface DailyEvalVerbalLevel {
  id: string;
  label: string;
  numericValue: number;
  order: number;
  colorTone?: DailyEvalColorTone;
}

export interface DailyEvalGeneralCriterion {
  id: string;
  label: string;
  weight: number;
  order: number;
}

export interface DailyEvalFormulaConfig {
  mode: 'weighted_prep_general' | 'equal_items';
  prepWeightPercent: number;
  generalWeightPercent: number;
}

export interface DailyEvalPrepColumn {
  id: string;
  index: number;
  label: string;
  topic?: string;
  createdAt: string;
}

export interface DailyEvaluationSettings {
  id: string;
  teacherUsername: string;
  scaleLevels: DailyEvalVerbalLevel[];
  criteria: DailyEvalGeneralCriterion[];
  formula: DailyEvalFormulaConfig;
  updatedAt: string;
}

export interface DailyEvaluationSheet {
  id: string;
  academicYearId: number;
  classId: number;
  className: string;
  sectionId: number;
  sectionName: string;
  subjectId: number;
  subjectName: string;
  semester: DailyEvalSemester;
  month: DailyEvalMonth;
  teacherUsername: string;
  teacherName: string;
  status: DailyEvalSheetStatus;
  prepColumns: DailyEvalPrepColumn[];
  scaleLevelsSnapshot: DailyEvalVerbalLevel[];
  criteriaSnapshot: DailyEvalGeneralCriterion[];
  formulaSnapshot: DailyEvalFormulaConfig;
  createdAt: string;
  updatedAt: string;
  approvedAt?: string | null;
  approvedBy?: string | null;
  publishedAt?: string | null;
  publishedBy?: string | null;
}

export interface DailyStudentEvaluationEntry {
  id: string;
  evaluationId: string;
  academicYearId: number;
  classId: number;
  className: string;
  sectionId: number;
  sectionName: string;
  subjectId: number;
  subjectName: string;
  semester: DailyEvalSemester;
  month: DailyEvalMonth;
  teacherUsername: string;
  teacherName: string;
  studentId: number;
  studentNationalId: string;
  studentFullName: string;
  sheetStatus: DailyEvalSheetStatus;
  prepRatings: Record<string, string | null>;
  generalRatings: Record<string, string | null>;
  directGeneralScore?: number | null;
  directGeneralLevelId?: string | null;
  manualOverallScore?: number | null;
  manualOverallLevelId?: string | null;
  teacherNote: string;
  noteVisibleToStudent: boolean;
  updatedBy: string;
  updatedAt: string;
  publishedAt?: string | null;
}

export interface DailyEvaluationAuditLog {
  id: string;
  evaluationId: string;
  academicYearId: number;
  classId: number;
  className: string;
  sectionId: number;
  sectionName: string;
  subjectId: number;
  subjectName: string;
  semester: DailyEvalSemester;
  month: DailyEvalMonth;
  action: DailyEvalAuditAction;
  actorUsername: string;
  actorName: string;
  summary: string;
  createdAt: string;
}

export interface DailyStudentComputedMetrics {
  evaluatedPrepCount: number;
  totalPrepColumns: number;
  prepPercentage: number | null;
  prepVerbalLabel: string;
  prepColorTone: DailyEvalColorTone;
  evaluatedCriteriaCount: number;
  totalCriteriaCount: number;
  generalPercentage: number | null;
  generalVerbalLabel: string;
  generalColorTone: DailyEvalColorTone;
  overallPercentage: number | null;
  overallVerbalLabel: string;
  overallColorTone: DailyEvalColorTone;
  formulaExplanation: string;
  usedDirectGeneral?: boolean;
  usedManualOverall?: boolean;
  isComplete?: boolean;
}

export interface DailyEvaluationStudentSubjectItem {
  sheet: DailyEvaluationSheet;
  entry: DailyStudentEvaluationEntry;
  metrics: DailyStudentComputedMetrics;
}

export interface DailyEvaluationOverallSummary {
  subjectSheetsCount: number;
  evaluatedSubjectsCount: number;
  overallPercentage: number | null;
  overallVerbalLabel: string;
  overallColorTone: DailyEvalColorTone;
  bySubject: Array<{
    subjectId: number;
    subjectName: string;
    sheetsCount: number;
    evaluatedSheetsCount: number;
    averagePercentage: number | null;
    verbalLabel: string;
    colorTone: DailyEvalColorTone;
    latestTeacherName: string;
  }>;
}

// ============================================================================
// EXAM SEATING MANAGEMENT SYSTEM (نظام أماكن الجلوس الامتحانية)
// ============================================================================

export type ExamSeatingExamKind = 'midyear' | 'final';
export type ExamSeatingPlanStatus = 'draft' | 'published';
export type ExamSeatingDistributionStrategy =
  | 'alternate_classes'
  | 'sequential_by_class'
  | 'alphabetical_all';

export interface ExamHallBench {
  id: string;
  benchNumber: number;
  label?: string;
  seatsCount: number;
}

export interface ExamHallColumn {
  id: string;
  name: string;
  order: number;
  benches: ExamHallBench[];
}

export interface ExamHallSector {
  id: string;
  name: string;
  order: number;
  columns: ExamHallColumn[];
}

export interface ExamHallTemplate {
  id: string;
  name: string;
  code: string;
  examKind?: ExamSeatingExamKind;
  frontLabel: string;
  notes?: string;
  sectors: ExamHallSector[];
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface ExamSeatNumberSequenceConfig {
  prefix: string;
  startNumber: number;
  step: number;
  zeroPad: number;
}

export interface ExamSeatingPlan {
  id: string;
  academicYearId: number;
  examKind: ExamSeatingExamKind;
  examId: number | null;
  examTitle: string;
  eligibleClassIds: number[];
  participatingHallIds: string[];
  hallSnapshots: Record<string, ExamHallTemplate>;
  occupiedSlotKeysByHall?: Record<string, string[]>;
  seatNumberConfig: ExamSeatNumberSequenceConfig;
  status: ExamSeatingPlanStatus;
  publishedAt?: string | null;
  publishedBy?: string | null;
  updatedBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface ExamSeatAssignment {
  id: string;
  planId: string;
  academicYearId: number;
  examKind: ExamSeatingExamKind;
  examTitle: string;
  planStatus: ExamSeatingPlanStatus;
  studentId: number;
  studentNationalId: string;
  studentFullName: string;
  classId: number;
  className: string;
  sectionId: number;
  sectionName: string;
  hallId: string;
  hallName: string;
  hallCode: string;
  sectorId: string;
  sectorName: string;
  columnId: string;
  columnName: string;
  benchId: string;
  benchNumber: number;
  seatIndex: number;
  seatSlotKey: string;
  examSeatNumber: string;
  isManualSeatNumber?: boolean;
  updatedBy: string;
  updatedAt: string;
}

export interface ExamHallSeatSlot {
  hallId: string;
  hallName: string;
  hallCode: string;
  sectorId: string;
  sectorName: string;
  sectorOrder: number;
  columnId: string;
  columnName: string;
  columnOrder: number;
  benchId: string;
  benchNumber: number;
  seatIndex: number;
  seatSlotKey: string;
}

// ============================================================================
// PRINT TYPOGRAPHY & A4 FONT ISOLATION SETTINGS (إعدادات الطباعة والخطوط)
// ============================================================================

export type PrintFontPresetId =
  | 'cairo'
  | 'tajawal'
  | 'ibm_plex_sans_arabic'
  | 'noto_naskh_arabic'
  | 'amiri'
  | 'traditional_arabic'
  | 'simplified_arabic'
  | 'arial'
  | 'times_new_roman'
  | 'custom';

export type PrintNumberFontMode = 'inherit_print' | 'tabular_sans' | 'mono_tabular';

export type PrintCustomFontFormat = 'woff2' | 'ttf' | 'otf';

export type PrintSettingsScopeMode = 'global' | 'per_year';

export interface PrintTypographySettings {
  fontPresetId: PrintFontPresetId;
  customFontName: string;
  customFontUrl: string;
  customFontFormat: PrintCustomFontFormat;
  headingSizePx: number;
  textSizePx: number;
  numberSizePx: number;
  footerSizePx: number;
  overallScale: number;
  numberFontMode: PrintNumberFontMode;
}

export interface PrintTypographyDoc {
  id: string;
  scopeMode: PrintSettingsScopeMode;
  academicYearId: number | null;
  enabled: boolean;
  settings: PrintTypographySettings;
  updatedByUsername: string;
  updatedByName: string;
  updatedAt: string;
}


