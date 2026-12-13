import { sanitizeTargetIdSegment } from './announcementRules.ts';
import type {
  AdminPermissions,
  AdminRole,
  AdminUser,
  EligibleInquiryTeacher,
  PrivateInquiryAttachment,
  PrivateInquiryRecipientType,
  PrivateInquiryStatus,
  PrivateInquiryThread,
  SchoolClass,
  Section,
  Subject,
  WeeklyScheduleEntry,
} from '../types/school.ts';

export const PRIVATE_INQUIRY_STATUS_LABELS: Record<PrivateInquiryStatus, string> = {
  new: 'جديد',
  in_progress: 'قيد المتابعة',
  answered: 'تم الرد',
};

export const MAX_INQUIRY_TEXT_LENGTH = 3000;
export const MAX_INQUIRY_ATTACHMENT_BYTES = 12 * 1024 * 1024; // 12 MB

export interface InquiryActor {
  kind: 'management' | 'teacher' | 'student';
  role: AdminRole | 'student';
  fullName: string;
  nationalId?: string;
  username?: string;
  classId?: number;
  sectionId?: number;
  permissions?: AdminPermissions;
}

export function normalizeInquiryStatus(raw: string | undefined | null): PrivateInquiryStatus {
  if (raw === 'in_progress') return 'in_progress';
  if (raw === 'answered' || raw === 'resolved' || raw === 'closed') return 'answered';
  return 'new';
}

export function getEligibleTeachersForStudent(params: {
  student: { classId: number; sectionId: number };
  teachers: Array<
    Pick<AdminUser, 'username' | 'fullName' | 'role' | 'isActive' | 'avatarUrl' | 'assignments'>
  >;
  subjects: Array<Pick<Subject, 'id' | 'name' | 'classId' | 'sectionId' | 'isActive'>>;
  weeklySchedules?: Array<
    Pick<
      WeeklyScheduleEntry,
      'classId' | 'className' | 'sectionId' | 'sectionName' | 'subjectId' | 'subjectName' | 'teacherUsername' | 'teacherName'
    >
  >;
  classes?: Array<Pick<SchoolClass, 'id' | 'name'>>;
  sections?: Array<Pick<Section, 'id' | 'name'>>;
}): EligibleInquiryTeacher[] {
  const activeSubjectsById = new Map<number, Pick<Subject, 'id' | 'name' | 'classId' | 'sectionId' | 'isActive'>>();
  for (const s of params.subjects) {
    if (!s.isActive) continue;
    if (s.classId !== null && Number(s.classId) !== Number(params.student.classId)) continue;
    if (s.sectionId !== null && Number(s.sectionId) !== Number(params.student.sectionId)) continue;
    activeSubjectsById.set(Number(s.id), s);
  }

  const classObj = params.classes?.find((c) => Number(c.id) === Number(params.student.classId));
  const sectionObj = params.sections?.find((s) => Number(s.id) === Number(params.student.sectionId));

  const out: EligibleInquiryTeacher[] = [];
  const dedup = new Set<string>();
  const activeTeachersByKey = new Map<
    string,
    Pick<AdminUser, 'username' | 'fullName' | 'role' | 'isActive' | 'avatarUrl' | 'assignments'>
  >();

  for (const teacher of params.teachers) {
    if (teacher.role !== 'teacher' || teacher.isActive === false) continue;
    activeTeachersByKey.set(sanitizeTargetIdSegment(teacher.username), teacher);
    const assigns = teacher.assignments ?? [];
    for (const a of assigns) {
      if (Number(a.classId) !== Number(params.student.classId)) continue;
      if (a.sectionId !== null && a.sectionId !== undefined && Number(a.sectionId) !== Number(params.student.sectionId)) {
        continue;
      }
      const subject = activeSubjectsById.get(Number(a.subjectId));
      if (!subject) continue;

      const cleanUsername = sanitizeTargetIdSegment(teacher.username);
      const key = `${cleanUsername}::${subject.id}`;
      if (dedup.has(key)) continue;
      dedup.add(key);

      out.push({
        teacherUsername: teacher.username,
        teacherFullName: teacher.fullName,
        teacherAvatarUrl: teacher.avatarUrl ?? null,
        subjectId: Number(subject.id),
        subjectName: a.subjectName || subject.name,
        classId: Number(params.student.classId),
        className: a.className || classObj?.name || '',
        sectionId: a.sectionId === null || a.sectionId === undefined ? null : Number(a.sectionId),
        sectionName: a.sectionId === null || a.sectionId === undefined ? null : a.sectionName || sectionObj?.name || null,
      });
    }
  }

  for (const w of params.weeklySchedules || []) {
    if (Number(w.classId) !== Number(params.student.classId)) continue;
    if (w.sectionId !== null && w.sectionId !== undefined && Number(w.sectionId) !== Number(params.student.sectionId)) {
      continue;
    }
    const cleanUsername = sanitizeTargetIdSegment(w.teacherUsername);
    const teacher = activeTeachersByKey.get(cleanUsername);
    if (!teacher) continue;
    const subject = activeSubjectsById.get(Number(w.subjectId));
    if (!subject) continue;

    const key = `${cleanUsername}::${subject.id}`;
    if (dedup.has(key)) continue;
    dedup.add(key);

    out.push({
      teacherUsername: teacher.username,
      teacherFullName: teacher.fullName || w.teacherName,
      teacherAvatarUrl: teacher.avatarUrl ?? null,
      subjectId: Number(subject.id),
      subjectName: w.subjectName || subject.name,
      classId: Number(params.student.classId),
      className: w.className || classObj?.name || '',
      sectionId: w.sectionId === null || w.sectionId === undefined ? null : Number(w.sectionId),
      sectionName: w.sectionId === null || w.sectionId === undefined ? null : w.sectionName || sectionObj?.name || null,
    });
  }

  return out.sort((a, b) => a.subjectName.localeCompare(b.subjectName, 'ar'));
}

export function canViewPrivateInquiry(
  actor: InquiryActor,
  thread: Pick<PrivateInquiryThread, 'recipientType' | 'studentNationalId' | 'teacherUsername'>
): boolean {
  if (actor.kind === 'student') {
    return (
      Boolean(actor.nationalId) &&
      String(actor.nationalId).trim() === String(thread.studentNationalId || '').trim()
    );
  }
  if (actor.kind === 'management') {
    return thread.recipientType === 'administration';
  }
  if (actor.kind === 'teacher') {
    return (
      thread.recipientType === 'teacher' &&
      Boolean(actor.username) &&
      Boolean(thread.teacherUsername) &&
      sanitizeTargetIdSegment(actor.username || '') ===
        sanitizeTargetIdSegment(thread.teacherUsername || '')
    );
  }
  return false;
}

export function canReplyToPrivateInquiry(
  actor: InquiryActor,
  thread: Pick<PrivateInquiryThread, 'recipientType' | 'studentNationalId' | 'teacherUsername'>
): boolean {
  return canViewPrivateInquiry(actor, thread);
}

export function canUpdatePrivateInquiryStatus(
  actor: InquiryActor,
  thread: Pick<PrivateInquiryThread, 'recipientType' | 'teacherUsername'>
): boolean {
  if (actor.kind === 'student') return false;
  if (actor.kind === 'management') {
    return thread.recipientType === 'administration';
  }
  if (actor.kind === 'teacher') {
    return (
      thread.recipientType === 'teacher' &&
      Boolean(actor.username) &&
      Boolean(thread.teacherUsername) &&
      sanitizeTargetIdSegment(actor.username || '') ===
        sanitizeTargetIdSegment(thread.teacherUsername || '')
    );
  }
  return false;
}

export function filterInquiryInboxForActor<T extends PrivateInquiryThread>(
  actor: InquiryActor,
  threads: T[]
): T[] {
  return threads
    .filter((t) => canViewPrivateInquiry(actor, t))
    .sort((a, b) => (b.updatedAt || b.createdAt || '').localeCompare(a.updatedAt || a.createdAt || ''));
}

export function classifyInquiryAttachmentKind(
  mimeType: string,
  fileName: string
): PrivateInquiryAttachment['kind'] | null {
  const mime = String(mimeType || '').toLowerCase();
  const ext = String(fileName || '').toLowerCase().split('.').pop() || '';
  if (mime.startsWith('image/') || ['png', 'jpg', 'jpeg', 'webp', 'gif'].includes(ext)) {
    return 'image';
  }
  if (
    mime === 'application/pdf' ||
    mime.includes('word') ||
    mime.includes('officedocument') ||
    mime.includes('ms-excel') ||
    mime.includes('ms-powerpoint') ||
    mime === 'text/plain' ||
    ['pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'txt'].includes(ext)
  ) {
    return 'document';
  }
  return null;
}

export function validateInquiryAttachment(
  attachment: PrivateInquiryAttachment | null | undefined
): { valid: boolean; error?: string } {
  if (!attachment) return { valid: true };
  if (attachment.kind !== 'image' && attachment.kind !== 'document') {
    return {
      valid: false,
      error: 'المرفقات المسموحة في مركز الاستفسارات هي الصور والمستندات فقط (PDF / Word).',
    };
  }
  const url = String(attachment.url || '').trim();
  const isAllowedUrl =
    url.startsWith('https://') ||
    url.startsWith('http://') ||
    url.startsWith('/') ||
    url.startsWith('data:image/') ||
    url.startsWith('data:application/pdf');
  if (!isAllowedUrl) {
    return { valid: false, error: 'رابط المرفق غير صالح أو غير مدعوم.' };
  }
  if (Number(attachment.sizeBytes || 0) > MAX_INQUIRY_ATTACHMENT_BYTES) {
    return { valid: false, error: 'حجم المرفق يتجاوز الحد المسموح (12 ميجابايت).' };
  }
  return { valid: true };
}

export function validateNewPrivateInquiryInput(params: {
  recipientType: PrivateInquiryRecipientType;
  teacherUsername?: string | null;
  subjectId?: number | null;
  title: string;
  messageText: string;
  attachment?: PrivateInquiryAttachment | null;
  eligibleTeachers?: EligibleInquiryTeacher[];
}): { valid: boolean; error?: string; cleanTitle: string; cleanText: string } {
  const cleanTitle = String(params.title || '').trim();
  const cleanText = String(params.messageText || '').trim();

  if (cleanTitle.length < 3) {
    return {
      valid: false,
      error: 'يرجى كتابة عنوان واضح للاستفسار (3 أحرف على الأقل).',
      cleanTitle,
      cleanText,
    };
  }
  if (!cleanText && !params.attachment) {
    return {
      valid: false,
      error: 'يرجى كتابة نص الاستفسار أو إرفاق صورة/مستند.',
      cleanTitle,
      cleanText,
    };
  }
  if (cleanText.length > MAX_INQUIRY_TEXT_LENGTH) {
    return {
      valid: false,
      error: `نص الرسالة يتجاوز الحد الأقصى (${MAX_INQUIRY_TEXT_LENGTH} حرف).`,
      cleanTitle,
      cleanText,
    };
  }

  const attCheck = validateInquiryAttachment(params.attachment);
  if (!attCheck.valid) {
    return { valid: false, error: attCheck.error, cleanTitle, cleanText };
  }

  if (params.recipientType === 'teacher') {
    const cleanTeacher = sanitizeTargetIdSegment(params.teacherUsername || '');
    if (!params.teacherUsername || !cleanTeacher) {
      return {
        valid: false,
        error: 'يرجى اختيار أستاذ المادة المستهدف للاستفسار.',
        cleanTitle,
        cleanText,
      };
    }
    if (params.eligibleTeachers) {
      const matched = params.eligibleTeachers.some(
        (t) =>
          sanitizeTargetIdSegment(t.teacherUsername) === cleanTeacher &&
          (!params.subjectId || Number(t.subjectId) === Number(params.subjectId))
      );
      if (!matched) {
        return {
          valid: false,
          error: 'يمكنك مراسلة الأساتذة المسندين لصفك وشعبتك وموادك الفعالة فقط.',
          cleanTitle,
          cleanText,
        };
      }
    }
  }

  return { valid: true, cleanTitle, cleanText };
}

export interface StaffEligibleStudentItem {
  studentId: number;
  studentNationalId: string;
  studentFullName: string;
  classId: number;
  className: string;
  sectionId: number;
  sectionName: string;
  subjectId: number | null;
  subjectName: string | null;
  linkedGoogleEmail?: string | null;
}

export interface StaffClassSectionStudentGroup {
  groupKey: string;
  classId: number;
  className: string;
  sectionId: number;
  sectionName: string;
  students: StaffEligibleStudentItem[];
}

export function getEligibleStudentsForStaffComposer(params: {
  actor: Pick<InquiryActor, 'kind' | 'username'> & {
    assignments?: Array<{
      classId: number;
      sectionId: number | null;
      subjectId: number;
      subjectName?: string;
    }>;
  };
  students: Array<{
    id: number;
    inquiryCode: string;
    fullName: string;
    classId: number;
    className?: string;
    sectionId: number;
    sectionName?: string;
    isActive: boolean;
    linkedGoogleEmail?: string | null;
  }>;
  classes: Array<Pick<SchoolClass, 'id' | 'name' | 'displayOrder'>>;
  sections: Array<Pick<Section, 'id' | 'name'>>;
  subjects: Array<Pick<Subject, 'id' | 'name'>>;
  weeklySchedules?: Array<
    Pick<
      WeeklyScheduleEntry,
      'classId' | 'sectionId' | 'subjectId' | 'subjectName' | 'teacherUsername'
    >
  >;
}): StaffEligibleStudentItem[] {
  const classMap = new Map(params.classes.map((c) => [Number(c.id), c.name]));
  const sectionMap = new Map(params.sections.map((s) => [Number(s.id), s.name]));
  const subjectMap = new Map(params.subjects.map((s) => [Number(s.id), s.name]));

  const activeStudents = params.students.filter((st) => st.isActive !== false && st.inquiryCode);

  if (params.actor.kind === 'management') {
    return activeStudents.map((st) => ({
      studentId: Number(st.id),
      studentNationalId: String(st.inquiryCode).trim(),
      studentFullName: String(st.fullName).trim(),
      classId: Number(st.classId),
      className: st.className || classMap.get(Number(st.classId)) || `صف ${st.classId}`,
      sectionId: Number(st.sectionId),
      sectionName: st.sectionName || sectionMap.get(Number(st.sectionId)) || `شعبة ${st.sectionId}`,
      subjectId: null,
      subjectName: null,
      linkedGoogleEmail: st.linkedGoogleEmail ?? null,
    }));
  }

  if (params.actor.kind !== 'teacher') return [];

  const cleanTeacher = sanitizeTargetIdSegment(params.actor.username || '');
  const teacherScopes: Array<{ classId: number; sectionId: number | null; subjectId: number; subjectName: string }> = [];
  for (const a of params.actor.assignments || []) {
    teacherScopes.push({
      classId: Number(a.classId),
      sectionId: a.sectionId === null || a.sectionId === undefined ? null : Number(a.sectionId),
      subjectId: Number(a.subjectId),
      subjectName: a.subjectName || subjectMap.get(Number(a.subjectId)) || 'المادة',
    });
  }
  for (const w of params.weeklySchedules || []) {
    if (cleanTeacher && sanitizeTargetIdSegment(w.teacherUsername || '') !== cleanTeacher) continue;
    teacherScopes.push({
      classId: Number(w.classId),
      sectionId: w.sectionId === null || w.sectionId === undefined ? null : Number(w.sectionId),
      subjectId: Number(w.subjectId),
      subjectName: w.subjectName || subjectMap.get(Number(w.subjectId)) || 'المادة',
    });
  }

  const out: StaffEligibleStudentItem[] = [];
  for (const st of activeStudents) {
    const matchedScope = teacherScopes.find(
      (sc) =>
        sc.classId === Number(st.classId) &&
        (sc.sectionId === null || sc.sectionId === Number(st.sectionId))
    );
    if (!matchedScope) continue;
    out.push({
      studentId: Number(st.id),
      studentNationalId: String(st.inquiryCode).trim(),
      studentFullName: String(st.fullName).trim(),
      classId: Number(st.classId),
      className: st.className || classMap.get(Number(st.classId)) || `صف ${st.classId}`,
      sectionId: Number(st.sectionId),
      sectionName: st.sectionName || sectionMap.get(Number(st.sectionId)) || `شعبة ${st.sectionId}`,
      subjectId: matchedScope.subjectId,
      subjectName: matchedScope.subjectName,
      linkedGoogleEmail: st.linkedGoogleEmail ?? null,
    });
  }
  return out;
}

export function groupStudentsByClassAndSection(params: {
  students: StaffEligibleStudentItem[];
  classes?: Array<Pick<SchoolClass, 'id' | 'displayOrder'>>;
  searchQuery?: string;
}): StaffClassSectionStudentGroup[] {
  const q = String(params.searchQuery || '').trim().toLowerCase();
  const orderMap = new Map(
    (params.classes || []).map((c) => [Number(c.id), Number(c.displayOrder || c.id)])
  );

  const byGroup = new Map<string, StaffClassSectionStudentGroup>();
  for (const st of params.students) {
    if (q) {
      const hay = `${st.studentFullName} ${st.studentNationalId} ${st.className} ${st.sectionName} ${st.linkedGoogleEmail || ''}`.toLowerCase();
      if (!hay.includes(q)) continue;
    }
    const groupKey = `${st.classId}::${st.sectionId}`;
    let grp = byGroup.get(groupKey);
    if (!grp) {
      grp = {
        groupKey,
        classId: st.classId,
        className: st.className,
        sectionId: st.sectionId,
        sectionName: st.sectionName,
        students: [],
      };
      byGroup.set(groupKey, grp);
    }
    grp.students.push(st);
  }

  const groups = Array.from(byGroup.values());
  for (const grp of groups) {
    grp.students.sort((a, b) => a.studentFullName.localeCompare(b.studentFullName, 'ar'));
  }

  groups.sort((a, b) => {
    const oa = orderMap.get(a.classId) ?? a.classId;
    const ob = orderMap.get(b.classId) ?? b.classId;
    if (oa !== ob) return oa - ob;
    return a.sectionName.localeCompare(b.sectionName, 'ar') || a.sectionId - b.sectionId;
  });

  return groups;
}

export function validateStaffDirectMessageInput(params: {
  studentNationalId?: string | null;
  title: string;
  messageText: string;
  attachment?: PrivateInquiryAttachment | null;
}): { valid: boolean; error?: string; cleanTitle: string; cleanText: string } {
  const cleanTitle = String(params.title || '').trim();
  const cleanText = String(params.messageText || '').trim();

  if (!String(params.studentNationalId || '').trim()) {
    return {
      valid: false,
      error: 'يرجى اختيار الطالب المستهدف من القائمة.',
      cleanTitle,
      cleanText,
    };
  }
  if (cleanTitle.length < 3) {
    return {
      valid: false,
      error: 'يرجى كتابة عنوان واضح للرسالة الخاصة (3 أحرف على الأقل).',
      cleanTitle,
      cleanText,
    };
  }
  if (!cleanText && !params.attachment) {
    return {
      valid: false,
      error: 'يرجى كتابة نص الرسالة أو إرفاق صورة/مستند.',
      cleanTitle,
      cleanText,
    };
  }
  if (cleanText.length > MAX_INQUIRY_TEXT_LENGTH) {
    return {
      valid: false,
      error: `نص الرسالة يتجاوز الحد الأقصى (${MAX_INQUIRY_TEXT_LENGTH} حرف).`,
      cleanTitle,
      cleanText,
    };
  }

  const attCheck = validateInquiryAttachment(params.attachment);
  if (!attCheck.valid) {
    return { valid: false, error: attCheck.error, cleanTitle, cleanText };
  }

  return { valid: true, cleanTitle, cleanText };
}

export interface StaffClassOption {
  classId: number;
  className: string;
  studentCount: number;
}

export interface StaffSectionOption {
  sectionId: number;
  sectionName: string;
  studentCount: number;
}

export function getStaffStudentClassOptions(
  eligibleStudents: StaffEligibleStudentItem[],
  classes?: Array<Pick<SchoolClass, 'id' | 'name' | 'displayOrder'>>
): StaffClassOption[] {
  const orderMap = new Map(
    (classes || []).map((c) => [Number(c.id), Number(c.displayOrder || c.id)])
  );
  const byClass = new Map<number, StaffClassOption>();

  for (const st of eligibleStudents) {
    const cid = Number(st.classId);
    const existing = byClass.get(cid);
    if (existing) {
      existing.studentCount += 1;
    } else {
      byClass.set(cid, {
        classId: cid,
        className: st.className,
        studentCount: 1,
      });
    }
  }

  return Array.from(byClass.values()).sort((a, b) => {
    const oa = orderMap.get(a.classId) ?? a.classId;
    const ob = orderMap.get(b.classId) ?? b.classId;
    if (oa !== ob) return oa - ob;
    return a.className.localeCompare(b.className, 'ar');
  });
}

export function getStaffStudentSectionOptions(
  eligibleStudents: StaffEligibleStudentItem[],
  selectedClassId: number | string | null | undefined
): StaffSectionOption[] {
  const cid = Number(selectedClassId);
  if (!cid) return [];

  const bySection = new Map<number, StaffSectionOption>();
  for (const st of eligibleStudents) {
    if (Number(st.classId) !== cid) continue;
    const sid = Number(st.sectionId);
    const existing = bySection.get(sid);
    if (existing) {
      existing.studentCount += 1;
    } else {
      bySection.set(sid, {
        sectionId: sid,
        sectionName: st.sectionName,
        studentCount: 1,
      });
    }
  }

  return Array.from(bySection.values()).sort(
    (a, b) => a.sectionName.localeCompare(b.sectionName, 'ar') || a.sectionId - b.sectionId
  );
}

export function getStudentsForSelectedClassAndSection(params: {
  eligibleStudents: StaffEligibleStudentItem[];
  classId: number | string | null | undefined;
  sectionId: number | string | null | undefined;
  searchQuery?: string;
}): StaffEligibleStudentItem[] {
  const cid = Number(params.classId);
  const sid = Number(params.sectionId);
  if (!cid || !sid) return [];

  const q = String(params.searchQuery || '').trim().toLowerCase();
  return params.eligibleStudents
    .filter((st) => {
      if (Number(st.classId) !== cid || Number(st.sectionId) !== sid) return false;
      if (!q) return true;
      const hay = `${st.studentFullName} ${st.studentNationalId} ${st.linkedGoogleEmail || ''}`.toLowerCase();
      return hay.includes(q);
    })
    .sort((a, b) => a.studentFullName.localeCompare(b.studentFullName, 'ar'));
}

