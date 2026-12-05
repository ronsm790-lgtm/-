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

  // Enforce student privacy: only emit student-facing notification when the grade is published
  if (params.action !== 'published' && params.status !== 'published') {
    return null;
  }

  const scoreText =
    params.score !== null && params.score !== undefined ? `الدرجة المسجلة: ${params.score}` : 'تم اعتماد النتيجة';

  return {
    recipientKey: cleanId,
    recipientRole: 'student',
    targetKeys: [`student:${cleanId}`],
    category: 'grade_published',
    title: `نشر نتيجة ${params.subjectName} — ${params.examName}`,
    body: `تم نشر نتيجتك في مادة ${params.subjectName} (${params.examName}). ${scoreText}.`,
    isRead: false,
    navigationTarget: 'grades',
    navigationMeta: {
      examId: params.examId,
      subjectId: params.subjectId,
    },
    createdBy: params.actorName || 'إدارة المدرسة',
  };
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

  const outcomeText =
    params.status === 'mismatching'
      ? `تمت مراجعة الدفتر وتعديل الدرجة إلى (${params.correctedScore ?? 'محدّثة'}).`
      : 'تمت المطابقة والتدقيق وتأكدت صحة الدرجة المرصودة.';

  return {
    recipientKey: cleanId,
    recipientRole: 'student',
    targetKeys: [`student:${cleanId}`],
    category: 'objection_published',
    title: `نتيجة الاعتراض — ${params.subjectName} (${params.examName})`,
    body: `${outcomeText}${params.adminNote ? ` ملاحظة اللجنة: ${params.adminNote}` : ''}`,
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

  return {
    recipientKey: primaryRecipientKey,
    recipientRole: 'student',
    targetKeys: cleanTargets,
    category: params.category === 'exam' ? 'schedule_published' : 'announcement',
    title: params.title.trim(),
    body: `${params.body.trim()}${params.audienceSummary ? ` (${params.audienceSummary})` : ''}`,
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

  if (params.recipientRole === 'teacher' && params.teacherUsername) {
    return {
      recipientKey: params.teacherUsername,
      recipientRole: 'teacher',
      targetKeys: [`teacher:${params.teacherUsername}`],
      category,
      title: params.title,
      body: params.changeSummary,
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
    title: params.title,
    body: params.changeSummary,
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
