import type {
  AppNotification,
  AppNotificationNavigationTarget,
  BroadcastCategory,
  GradeStatus,
  ObjectionStatus,
} from '../types/school.ts';

export const APP_NOTIFICATION_CATEGORY_LABELS: Record<string, string> = {
  announcement: 'تبليغ ومنشور',
  grade: 'الدرجات والنتائج',
  grade_published: 'نشر نتيجة امتحان',
  grade_saved: 'تحديث درجة',
  attendance: 'الغيابات والإنذارات',
  objection: 'اعتراض درجة',
  objection_published: 'نتيجة اعتراض',
  objection_resolved: 'حسم اعتراض',
  support: 'استفسار',
  system: 'إشعار نظام',
  inquiry_new: 'استفسار جديد',
  inquiry_reply: 'الرد على الاستفسار',
  schedule_published: 'نشر جدول دراسي / امتحاني',
  schedule_updated: 'تعديل جدول',
  exam_postponed: 'تأجيل موعد امتحان',
  exam_cancelled: 'إلغاء امتحان',
};

export const GENERIC_NOTIFICATION_PLACEHOLDER_BODY =
  'افتح الإشعار للانتقال إلى القسم المختص.';

export const GENERIC_PUSH_PLACEHOLDER_BODY =
  'افتح البوابة المدرسية للاطلاع على التفاصيل.';

export function getGenericNotificationTitle(
  notif: Pick<AppNotification, 'category' | 'navigationTarget'>
): string {
  switch (notif.category) {
    case 'announcement':
      return 'تم نشر إعلان أو تبليغ جديد';
    case 'grade':
    case 'grade_published':
    case 'grade_saved':
      return 'تم نشر درجتك';
    case 'objection':
    case 'objection_published':
    case 'objection_resolved':
      return 'تم تحديث نتيجة الاعتراض';
    case 'schedule_published':
    case 'schedule_updated':
      return 'تم تحديث الجدول الدراسي';
    case 'exam_postponed':
    case 'exam_cancelled':
      return 'تم تحديث جدول الامتحانات';
    case 'attendance':
      return 'تم تحديث سجل الغيابات';
    case 'inquiry_reply':
      return 'لديك رسالة أو رد جديد';
    case 'inquiry_new':
    case 'support':
      return 'لديك استفسار أو رسالة جديدة';
    case 'account_request':
      return 'تحديث بخصوص ربط الحساب';
    default: {
      if (notif.navigationTarget === 'grades' || notif.navigationTarget === 'objections') {
        return 'تم نشر درجتك';
      }
      if (notif.navigationTarget === 'schedules') {
        return 'تم تحديث الجدول الدراسي';
      }
      if (notif.navigationTarget === 'attendance') {
        return 'تم تحديث سجل الغيابات';
      }
      if (notif.navigationTarget === 'inquiries' || notif.navigationTarget === 'support') {
        return 'لديك رسالة أو رد جديد';
      }
      if (notif.navigationTarget === 'home') {
        return 'تم نشر إعلان أو تبليغ جديد';
      }
      return 'لديك إشعار جديد';
    }
  }
}

export function countUnreadNotifications(
  notifications: Array<{ isRead?: boolean }>
): number {
  let count = 0;
  for (const n of notifications) {
    if (!n.isRead) count += 1;
  }
  return count;
}

export function resolveNotificationNavigationTarget(
  notif: AppNotification,
  viewerRole: 'student' | 'teacher' | 'admin'
): {
  tab: AppNotificationNavigationTarget;
  examId?: number;
} {
  const meta = notif.navigationMeta || {};
  const examId =
    meta.examId !== undefined && meta.examId !== null && Number.isFinite(Number(meta.examId))
      ? Number(meta.examId)
      : undefined;

  const rawTarget = notif.navigationTarget || 'home';

  if (viewerRole === 'student') {
    if (rawTarget === 'grades' || rawTarget === 'objections') {
      return { tab: 'grades', examId };
    }
    if (rawTarget === 'attendance') {
      return { tab: 'attendance' };
    }
    if (rawTarget === 'schedules') {
      return { tab: 'schedules' };
    }
    if (
      rawTarget === 'inquiries' ||
      rawTarget === 'support' ||
      notif.category === 'inquiry_reply'
    ) {
      return { tab: 'inquiries' };
    }
    return { tab: 'home' };
  }

  if (viewerRole === 'teacher') {
    if (rawTarget === 'grades') return { tab: 'grades', examId };
    if (rawTarget === 'schedules') return { tab: 'schedules' };
    if (
      rawTarget === 'inquiries' ||
      rawTarget === 'support' ||
      notif.category === 'inquiry_new' ||
      notif.category === 'inquiry_reply'
    ) {
      return { tab: 'inquiries' };
    }
    return { tab: 'home' };
  }

  // Admin
  const normalizedAdminTab =
    rawTarget === 'channels' ||
    rawTarget === 'announcements' ||
    rawTarget === 'private_channels' ||
    rawTarget === 'communication'
      ? 'home'
      : rawTarget === 'support'
        ? 'inquiries'
        : rawTarget || 'overview';
  return {
    tab: normalizedAdminTab,
    examId,
  };
}

export function hasEnteredGradeScore(score: unknown): boolean {
  if (score === null || score === undefined || typeof score === 'boolean') {
    return false;
  }
  if (typeof score === 'number') {
    return Number.isFinite(score);
  }
  if (typeof score === 'string') {
    const trimmed = score.trim();
    if (!trimmed) return false;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed);
  }
  return false;
}

export function normalizeGradeScoreValue(score: unknown): number | null {
  if (!hasEnteredGradeScore(score)) return null;
  const num = Number(typeof score === 'string' ? score.trim() : score);
  if (!Number.isFinite(num)) return null;
  return Math.round(num * 100) / 100;
}

function hashCanonicalString(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    h1 ^= code;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= code + ((h1 >>> 0) & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(36)}_${(h2 >>> 0).toString(36)}`;
}

export function buildSafeGradeNotificationStudentKey(nationalId: string): string {
  const cleanId = String(nationalId || '').trim();
  if (/^[a-zA-Z0-9_-]{1,56}$/.test(cleanId)) {
    return cleanId;
  }
  return `h_${hashCanonicalString(cleanId)}`;
}

export function hashPublishedGradeScore(
  examId: number,
  subjectId: number,
  score: number
): string {
  return hashCanonicalString(`v1|e:${examId}|s:${subjectId}|v:${score}`);
}

export function formatPublishedGradesNotificationText(params: {
  examName: string;
  subjectNames: string[];
  allSubjectsPublished?: boolean;
}): {
  title: string;
  body: string;
  publishMode: 'single' | 'multiple' | 'all';
} {
  const cleanExam = String(params.examName || '').trim() || 'الامتحان';
  const cleanSubjects: string[] = [];
  const seen = new Set<string>();
  for (const raw of params.subjectNames || []) {
    const s = String(raw || '').trim();
    if (!s || seen.has(s)) continue;
    seen.add(s);
    cleanSubjects.push(s);
  }

  if (params.allSubjectsPublished && cleanSubjects.length > 1) {
    const message = `تم نشر درجتك في جميع المواد لامتحان ${cleanExam}`;
    return {
      title: `نتائج امتحان ${cleanExam}`,
      body: message,
      publishMode: 'all',
    };
  }

  if (cleanSubjects.length <= 1) {
    const subjectLabel = cleanSubjects[0] || 'المادة';
    const message = `تم نشر درجتك في مادة ${subjectLabel} لامتحان ${cleanExam}`;
    return {
      title: `نتيجة مادة ${subjectLabel}`,
      body: message,
      publishMode: 'single',
    };
  }

  const message = `تم نشر درجاتك في المواد: ${cleanSubjects.join('، ')} لامتحان ${cleanExam}`;
  return {
    title: `نتائج امتحان ${cleanExam}`,
    body: message,
    publishMode: 'multiple',
  };
}

export interface GradeNotificationItemInput {
  studentNationalId: string;
  studentName: string;
  subjectId: number;
  subjectName: string;
  examId: number;
  examName: string;
  score: unknown;
  status: GradeStatus;
}

export interface PlannedStudentGradeNotification {
  operation: 'create' | 'update';
  notification: AppNotification;
}

export function buildGradeNotificationDraft(params: {
  studentNationalId: string;
  studentName: string;
  subjectId: number;
  subjectName: string;
  examId: number;
  examName: string;
  score: number | null;
  status: GradeStatus;
  actorName: string;
  action: 'saved' | 'published' | 'calculated';
}): Omit<AppNotification, 'id' | 'createdAt'> | null {
  const cleanId = String(params.studentNationalId || '').trim();
  if (!cleanId) return null;

  // Enforce student privacy: only emit student-facing notification when the grade is published and has a real score
  if (params.status !== 'published' || !hasEnteredGradeScore(params.score)) {
    return null;
  }

  const normalizedScore = normalizeGradeScoreValue(params.score)!;
  const formatted = formatPublishedGradesNotificationText({
    examName: params.examName,
    subjectNames: [params.subjectName],
    allSubjectsPublished: false,
  });
  const scoreHash = hashPublishedGradeScore(params.examId, params.subjectId, normalizedScore);
  const subjectScoreHashes: Record<string, string> = {
    [String(params.subjectId)]: scoreHash,
  };
  const scoreSignature = hashCanonicalString(
    `single|e:${params.examId}|${params.subjectId}:${scoreHash}`
  );

  return {
    recipientKey: cleanId,
    recipientRole: 'student',
    targetKeys: [`student:${cleanId}`],
    category: 'grade_published',
    title: formatted.title,
    body: formatted.body,
    isRead: false,
    navigationTarget: 'grades',
    navigationMeta: {
      examId: params.examId,
      examName: params.examName,
      subjectId: params.subjectId,
      subjectIds: [params.subjectId],
      subjectNames: [params.subjectName],
      publishMode: 'single',
      scoreSignature,
      subjectScoreHashes,
    },
    createdBy: params.actorName || 'إدارة المدرسة',
  };
}

export function buildStudentPublishedGradeNotifications(params: {
  actorName: string;
  action: 'saved' | 'published' | 'calculated';
  items: GradeNotificationItemInput[];
  isAllSubjectsBatch?: boolean;
  expectedSubjectCount?: number;
  publishedSubjectCount?: number;
  existingNotifications?: AppNotification[];
  nowIso?: string;
}): PlannedStudentGradeNotification[] {
  if (!params.items || params.items.length === 0) return [];

  const createdAt = params.nowIso || new Date().toISOString();

  type SubjectScoreEntry = {
    subjectId: number;
    subjectName: string;
    score: number;
    hash: string;
  };
  type StudentExamGroup = {
    studentNationalId: string;
    examId: number;
    examName: string;
    subjectsMap: Map<number, SubjectScoreEntry>;
  };

  const groups = new Map<string, StudentExamGroup>();

  for (const row of params.items) {
    const cleanId = String(row.studentNationalId || '').trim();
    if (!cleanId) continue;
    if (row.status !== 'published') continue;
    const numericScore = normalizeGradeScoreValue(row.score);
    if (numericScore === null) continue;

    const examId = Number(row.examId) || 0;
    const subjectId = Number(row.subjectId) || 0;
    const examName = String(row.examName || '').trim() || 'الامتحان';
    const subjectName = String(row.subjectName || '').trim() || 'المادة';

    const gKey = `${cleanId}::${examId}`;
    let group = groups.get(gKey);
    if (!group) {
      group = {
        studentNationalId: cleanId,
        examId,
        examName,
        subjectsMap: new Map<number, SubjectScoreEntry>(),
      };
      groups.set(gKey, group);
    }
    group.subjectsMap.set(subjectId, {
      subjectId,
      subjectName,
      score: numericScore,
      hash: hashPublishedGradeScore(examId, subjectId, numericScore),
    });
  }

  const existingList = Array.isArray(params.existingNotifications)
    ? params.existingNotifications
    : [];

  const totalSubjectsThreshold =
    params.publishedSubjectCount && params.publishedSubjectCount > 0
      ? params.publishedSubjectCount
      : params.expectedSubjectCount && params.expectedSubjectCount > 0
        ? params.expectedSubjectCount
        : 0;

  const planned: PlannedStudentGradeNotification[] = [];

  for (const group of groups.values()) {
    const subjects = Array.from(group.subjectsMap.values());
    if (subjects.length === 0) continue;

    const sortedSubjectsForSig = [...subjects].sort((a, b) => a.subjectId - b.subjectId);
    const subjectScoreHashes: Record<string, string> = {};
    for (const s of sortedSubjectsForSig) {
      subjectScoreHashes[String(s.subjectId)] = s.hash;
    }

    const isAllSatisfied =
      Boolean(params.isAllSubjectsBatch) &&
      subjects.length > 1 &&
      (totalSubjectsThreshold === 0 || subjects.length >= totalSubjectsThreshold);

    const formatted = formatPublishedGradesNotificationText({
      examName: group.examName,
      subjectNames: subjects.map((s) => s.subjectName),
      allSubjectsPublished: isAllSatisfied,
    });

    const sigRaw = `${formatted.publishMode}|e:${group.examId}|${sortedSubjectsForSig
      .map((s) => `${s.subjectId}:${s.hash}`)
      .join('|')}`;
    const scoreSignature = hashCanonicalString(sigRaw);

    const safeStuKey = buildSafeGradeNotificationStudentKey(group.studentNationalId);
    const isSinglePublish = !params.isAllSubjectsBatch && subjects.length === 1;
    const deterministicId = isSinglePublish
      ? `ntf_g_${safeStuKey}_e${group.examId}_s${subjects[0].subjectId}`
      : `ntf_g_${safeStuKey}_e${group.examId}_batch`;

    const matchingExistingForStudentExam = existingList
      .filter(
        (n) =>
          n.recipientKey === group.studentNationalId &&
          n.category === 'grade_published' &&
          Number(n.navigationMeta?.examId) === group.examId
      )
      .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));

    // Check if an exact matching notification (by signature) or covering latest per-subject hashes already exists
    const existingTargetDoc = matchingExistingForStudentExam.find(
      (n) => n.id === deterministicId
    );

    let alreadyNotifiedUnchanged = false;
    if (existingTargetDoc?.navigationMeta?.scoreSignature === scoreSignature) {
      alreadyNotifiedUnchanged = true;
    } else if (sortedSubjectsForSig.length === 1) {
      const targetSubKey = String(sortedSubjectsForSig[0].subjectId);
      const targetHash = sortedSubjectsForSig[0].hash;
      const latestCoveringSubject = matchingExistingForStudentExam.find((n) => {
        const hashes = n.navigationMeta?.subjectScoreHashes as
          | Record<string, string>
          | undefined;
        return Boolean(hashes && typeof hashes[targetSubKey] === 'string');
      });
      if (latestCoveringSubject) {
        const latestHashes = latestCoveringSubject.navigationMeta
          ?.subjectScoreHashes as Record<string, string>;
        if (latestHashes[targetSubKey] === targetHash) {
          alreadyNotifiedUnchanged = true;
        }
      }
    } else if (matchingExistingForStudentExam.length > 0) {
      // Multi-subject: if existing notification covers the exact same subjectIds + exact same hashes + same mode
      const exactSameSubjectsAndScores = matchingExistingForStudentExam.find((n) => {
        const meta = n.navigationMeta;
        if (!meta || meta.publishMode !== formatted.publishMode) return false;
        const hashes = meta.subjectScoreHashes as Record<string, string> | undefined;
        if (!hashes) return false;
        const keys = Object.keys(hashes);
        if (keys.length !== sortedSubjectsForSig.length) return false;
        return sortedSubjectsForSig.every((s) => hashes[String(s.subjectId)] === s.hash);
      });
      if (exactSameSubjectsAndScores) {
        alreadyNotifiedUnchanged = true;
      }
    }

    if (alreadyNotifiedUnchanged) {
      continue;
    }

    const notification: AppNotification = {
      id: deterministicId,
      recipientKey: group.studentNationalId,
      recipientRole: 'student',
      targetKeys: [`student:${group.studentNationalId}`],
      category: 'grade_published',
      title: formatted.title,
      body: formatted.body,
      isRead: false,
      navigationTarget: 'grades',
      navigationMeta: {
        examId: group.examId,
        examName: group.examName,
        subjectId: subjects.length === 1 ? subjects[0].subjectId : null,
        subjectIds: sortedSubjectsForSig.map((s) => s.subjectId),
        subjectNames: subjects.map((s) => s.subjectName),
        publishMode: formatted.publishMode,
        scoreSignature,
        subjectScoreHashes,
      },
      createdBy: params.actorName || 'إدارة المدرسة',
      createdAt,
    };

    planned.push({
      operation: existingTargetDoc ? 'update' : 'create',
      notification,
    });
  }

  return planned;
}

export function buildObjectionNotificationDraft(params: {
  studentNationalId: string;
  studentName: string;
  objectionId: number;
  subjectId: number;
  subjectName: string;
  examId: number;
  examName: string;
  status: ObjectionStatus;
  correctedScore: number | null;
  adminNote: string;
  isPublished: boolean;
  actorName: string;
}): Omit<AppNotification, 'id' | 'createdAt'> | null {
  const cleanId = String(params.studentNationalId || '').trim();
  if (!cleanId || !params.isPublished || params.status === 'pending') {
    return null;
  }

  return {
    recipientKey: cleanId,
    recipientRole: 'student',
    targetKeys: [`student:${cleanId}`],
    category: 'objection_published',
    title: getGenericNotificationTitle({ category: 'objection_published', navigationTarget: 'grades' }),
    body: GENERIC_NOTIFICATION_PLACEHOLDER_BODY,
    isRead: false,
    navigationTarget: 'grades',
    navigationMeta: {
      examId: params.examId,
      subjectId: params.subjectId,
      objectionId: params.objectionId,
    },
    createdBy: params.actorName || 'اللجنة الامتحانية',
  };
}

export function buildBroadcastNotificationDraft(params: {
  title: string;
  body: string;
  category?: BroadcastCategory;
  targetKeys: string[];
  audienceSummary: string;
  actorName: string;
}): Omit<AppNotification, 'id' | 'createdAt'> {
  const cleanTargets = params.targetKeys.length > 0 ? params.targetKeys : ['all'];
  const primaryRecipientKey = cleanTargets.includes('all') ? 'all' : cleanTargets[0];
  const category = params.category === 'exam' ? 'schedule_published' : 'announcement';

  return {
    recipientKey: primaryRecipientKey,
    recipientRole: 'student',
    targetKeys: cleanTargets,
    category,
    title: getGenericNotificationTitle({ category, navigationTarget: 'home' }),
    body: GENERIC_NOTIFICATION_PLACEHOLDER_BODY,
    isRead: false,
    navigationTarget: 'home',
    createdBy: params.actorName || 'إدارة المدرسة',
  };
}

export function buildScheduleNotificationDraft(params: {
  scheduleKind: 'weekly' | 'exam';
  action: 'published' | 'updated' | 'postponed' | 'cancelled';
  classId: number;
  className: string;
  sectionId: number | null;
  sectionName: string | null;
  title: string;
  changeSummary: string;
  actorName: string;
  recipientRole?: 'student' | 'teacher';
  teacherUsername?: string;
}): Omit<AppNotification, 'id' | 'createdAt'> {
  const scopeKey =
    params.sectionId !== null && params.sectionId !== undefined
      ? `section:${params.classId}:${params.sectionId}`
      : `class:${params.classId}`;

  const category =
    params.action === 'postponed'
      ? 'exam_postponed'
      : params.action === 'cancelled'
        ? 'exam_cancelled'
        : params.action === 'published'
          ? 'schedule_published'
          : 'schedule_updated';
  const genericTitle = getGenericNotificationTitle({ category, navigationTarget: 'schedules' });

  if (params.recipientRole === 'teacher' && params.teacherUsername) {
    return {
      recipientKey: params.teacherUsername,
      recipientRole: 'teacher',
      targetKeys: [`teacher:${params.teacherUsername}`],
      category,
      title: genericTitle,
      body: GENERIC_NOTIFICATION_PLACEHOLDER_BODY,
      isRead: false,
      navigationTarget: 'schedules',
      navigationMeta: {
        scheduleKind: params.scheduleKind,
        classId: params.classId,
        sectionId: params.sectionId,
      },
      createdBy: params.actorName || 'إدارة المدرسة',
    };
  }

  return {
    recipientKey: scopeKey,
    recipientRole: 'student',
    targetKeys: [scopeKey],
    category,
    title: genericTitle,
    body: GENERIC_NOTIFICATION_PLACEHOLDER_BODY,
    isRead: false,
    navigationTarget: 'schedules',
    navigationMeta: {
      scheduleKind: params.scheduleKind,
      classId: params.classId,
      sectionId: params.sectionId,
    },
    createdBy: params.actorName || 'إدارة المدرسة',
  };
}

export interface SchoolInquiryLiveContext {
  schoolName: string;
  academicYear: string;
  publishedAnnouncementsCount?: number;
  latestAnnouncementTitle?: string;
  studentPublishedExamsCount?: number;
  studentEffectiveAbsentDays?: number;
  studentWarningLabel?: string;
  upcomingExamsCount?: number;
}

export function classifySchoolInquiry(
  rawQuestion: string,
  context: SchoolInquiryLiveContext
): {
  answer: string;
  shouldEscalate: boolean;
  quickFollowUps: string[];
} {
  const q = String(rawQuestion || '').trim().toLowerCase();

  if (!q) {
    const annText = context.latestAnnouncementTitle
      ? ` وآخر منشور: "${context.latestAnnouncementTitle}".`
      : '.';
    return {
      answer: `مرحباً بك في المساعد الإرشادي لبوابة ${context.schoolName} (${context.academicYear})${annText} يمكنك سؤالي عن النتائج أو الجداول والامتحانات أو الغيابات أو الصفحة الرئيسية والتبليغات أو إرسال استفسار خاص.`,
      shouldEscalate: false,
      quickFollowUps: [
        'متى تنشر الدرجات والنتائج؟',
        'أين أجد الجدول الأسبوعي والامتحانات؟',
        'كيف أتابع الغيابات والإنذارات؟',
        'إرسال استفسار للإدارة',
      ],
    };
  }

  if (
    q.includes('جدول') ||
    q.includes('امتحان') ||
    q.includes('حصص') ||
    q.includes('موعد') ||
    q.includes('تأجيل')
  ) {
    const upcomingInfo =
      typeof context.upcomingExamsCount === 'number'
        ? ` يوجد حالياً (${context.upcomingExamsCount}) امتحان قادم مسجل لصفك وشعبتك.`
        : '';
    return {
      answer: `يمكنك متابعة الجدول الأسبوعي للحصص وجداول الامتحانات الشهرية ونصف السنة والنهائية من ملخص الجداول في الصفحة الرئيسية أو قسم «الجداول والامتحانات»، مع إشعارك تلقائياً بأي تعديل أو تأجيل.${upcomingInfo}`,
      shouldEscalate: false,
      quickFollowUps: ['متى تنشر الدرجات والنتائج؟', 'إرسال استفسار للإدارة'],
    };
  }

  if (q.includes('درج') || q.includes('نتيج') || q.includes('نتائج') || q.includes('سعي')) {
    const publishedInfo =
      typeof context.studentPublishedExamsCount === 'number'
        ? ` لديك حالياً (${context.studentPublishedExamsCount}) نتيجة امتحان منشورة في حسابك.`
        : '';
    return {
      answer: `تظهر الدرجات فور اعتمادها ونشرها من إدارة المدرسة والكنترول في تبويب «الدرجات والنتائج»، كما يمكنك طباعتها أو تنزيلها بصيغة PDF.${publishedInfo}`,
      shouldEscalate: false,
      quickFollowUps: ['كيف أقدم اعتراض على درجة؟', 'إرسال استفسار للإدارة'],
    };
  }

  if (q.includes('اعتراض') || q.includes('تصحيح') || q.includes('خطأ في الدرجة')) {
    return {
      answer:
        'يمكنك رفع اعتراض إلكتروني على أي درجة منشورة من أسفل صفحة «الدرجات والنتائج»، وسيصل مباشرة إلى اللجنة الامتحانية لتدقيق الدفتر وإشعارك بالنتيجة.',
      shouldEscalate: false,
      quickFollowUps: ['متى تنشر الدرجات والنتائج؟', 'إرسال استفسار للإدارة'],
    };
  }

  if (q.includes('غياب') || q.includes('إنذار') || q.includes('انذار') || q.includes('حضور')) {
    const attInfo =
      typeof context.studentEffectiveAbsentDays === 'number'
        ? ` مجموع أيام غيابك الفعلي المنشورة حالياً: (${context.studentEffectiveAbsentDays}) يوم (${context.studentWarningLabel || 'ضمن الوضع الاعتيادي'}).`
        : '';
    return {
      answer: `يتم احتساب الغياب يومياً بنظام الـ 6 دروس في المدرسة، وتظهر الإنذارات والتفاصيل في تبويب «الغيابات والإنذارات».${attInfo}`,
      shouldEscalate: false,
      quickFollowUps: ['أين أجد الجدول الأسبوعي والامتحانات؟', 'إرسال استفسار للإدارة'],
    };
  }

  if (
    q.includes('قنا') ||
    q.includes('المدرس') ||
    q.includes('مدرسين') ||
    q.includes('أستاذ') ||
    q.includes('استاذ') ||
    q.includes('تبليغ') ||
    q.includes('إعلان') ||
    q.includes('رئيس') ||
    q.includes('استفسار')
  ) {
    const annCountInfo =
      typeof context.publishedAnnouncementsCount === 'number'
        ? ` يتوفر حالياً (${context.publishedAnnouncementsCount}) منشور وتبليغ في الصفحة الرئيسية.`
        : '';
    return {
      answer: `تظهر جميع التبليغات والمنشورات المدرسية الموجهة لصفك وشعبتك في «الصفحة الرئيسية»، كما يمكنك مراسلة إدارة المدرسة أو مدرسي صفك بشكل خاص عبر تبويب «الاستفسارات».${annCountInfo}`,
      shouldEscalate: false,
      quickFollowUps: ['أين أجد الجدول الأسبوعي والامتحانات؟', 'إرسال استفسار للإدارة'],
    };
  }

  return {
    answer:
      'هذا السؤال يحتاج متابعة مباشرة من إدارة المدرسة؛ لقد فتحت لك نموذج إرسال الاستفسار ليصل للإدارة وسيصلك الرد في الإشعارات.',
    shouldEscalate: true,
    quickFollowUps: ['متى تنشر الدرجات والنتائج؟', 'أين أجد الجدول الأسبوعي والامتحانات؟'],
  };
}
