import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildBroadcastNotificationDraft,
  buildGradeNotificationDraft,
  buildObjectionNotificationDraft,
  buildScheduleNotificationDraft,
  classifySchoolInquiry,
  countUnreadNotifications,
  GENERIC_NOTIFICATION_PLACEHOLDER_BODY,
  getGenericNotificationTitle,
  resolveNotificationNavigationTarget,
} from './notificationRules.ts';

test('grade and objection notification drafts enforce published visibility, fixed generic titles, and route properly without leaking scores', () => {
  const unpublishedGrade = buildGradeNotificationDraft({
    studentNationalId: '199912345678',
    studentName: 'حسين علي',
    subjectId: 5,
    subjectName: 'الرياضيات',
    examId: 2,
    examName: 'نصف السنة',
    score: 88,
    status: 'draft',
    actorName: 'المدير',
    action: 'saved',
  });
  assert.equal(unpublishedGrade, null);

  const publishedGrade = buildGradeNotificationDraft({
    studentNationalId: '199912345678',
    studentName: 'حسين علي',
    subjectId: 5,
    subjectName: 'الرياضيات',
    examId: 2,
    examName: 'نصف السنة',
    score: 88,
    status: 'published',
    actorName: 'المدير',
    action: 'published',
  });
  assert.ok(publishedGrade);
  assert.equal(publishedGrade.category, 'grade_published');
  assert.equal(publishedGrade.navigationTarget, 'grades');
  assert.equal(publishedGrade.recipientKey, '199912345678');
  assert.equal(publishedGrade.title, 'تم نشر درجتك');
  assert.equal(publishedGrade.body, GENERIC_NOTIFICATION_PLACEHOLDER_BODY);
  assert.equal(publishedGrade.title.includes('88'), false);
  assert.equal(publishedGrade.body.includes('88'), false);
  assert.equal(publishedGrade.title.includes('الرياضيات'), false);
  assert.equal(publishedGrade.body.includes('الرياضيات'), false);

  const unresolvedObjection = buildObjectionNotificationDraft({
    studentNationalId: '199912345678',
    studentName: 'حسين علي',
    objectionId: 10,
    subjectId: 5,
    subjectName: 'الرياضيات',
    examId: 2,
    examName: 'نصف السنة',
    status: 'pending',
    correctedScore: null,
    adminNote: '',
    isPublished: false,
    actorName: 'اللجنة',
  });
  assert.equal(unresolvedObjection, null);

  const publishedObjection = buildObjectionNotificationDraft({
    studentNationalId: '199912345678',
    studentName: 'حسين علي',
    objectionId: 10,
    subjectId: 5,
    subjectName: 'الرياضيات',
    examId: 2,
    examName: 'نصف السنة',
    status: 'mismatching',
    correctedScore: 92,
    adminNote: 'تم تصحيح الجمع',
    isPublished: true,
    actorName: 'اللجنة',
  });
  assert.ok(publishedObjection);
  assert.equal(publishedObjection.category, 'objection_published');
  assert.equal(publishedObjection.title, 'تم تحديث نتيجة الاعتراض');
  assert.equal(publishedObjection.body, GENERIC_NOTIFICATION_PLACEHOLDER_BODY);
  assert.equal(publishedObjection.body.includes('92'), false);
  assert.equal(publishedObjection.body.includes('تصحيح الجمع'), false);
});

test('schedule notification draft scopes students to exact class/section, uses generic titles, and deep-links to schedules', () => {
  const sectionSchedNotif = buildScheduleNotificationDraft({
    scheduleKind: 'exam',
    action: 'postponed',
    classId: 3,
    className: 'السادس العلمي',
    sectionId: 2,
    sectionName: 'ب',
    title: 'تأجيل امتحان الفيزياء',
    changeSummary: 'تم التأجيل إلى تاريخ 2026-12-10 بسبب العطلة.',
    actorName: 'إدارة المدرسة',
  });

  assert.equal(sectionSchedNotif.recipientRole, 'student');
  assert.equal(sectionSchedNotif.recipientKey, 'section:3:2');
  assert.deepEqual(sectionSchedNotif.targetKeys, ['section:3:2']);
  assert.equal(sectionSchedNotif.category, 'exam_postponed');
  assert.equal(sectionSchedNotif.navigationTarget, 'schedules');
  assert.equal(sectionSchedNotif.title, 'تم تحديث جدول الامتحانات');
  assert.equal(sectionSchedNotif.body, GENERIC_NOTIFICATION_PLACEHOLDER_BODY);
  assert.equal(sectionSchedNotif.body.includes('2026-12-10'), false);

  const wholeClassWeeklyNotif = buildScheduleNotificationDraft({
    scheduleKind: 'weekly',
    action: 'published',
    classId: 1,
    className: 'الرابع العلمي',
    sectionId: null,
    sectionName: null,
    title: 'نشر الجدول الأسبوعي',
    changeSummary: 'تم نشر جدول الرابع العلمي',
    actorName: 'معاون المدير',
  });
  assert.equal(wholeClassWeeklyNotif.recipientKey, 'class:1');
  assert.equal(wholeClassWeeklyNotif.category, 'schedule_published');
  assert.equal(wholeClassWeeklyNotif.title, 'تم تحديث الجدول الدراسي');

  const resolved = resolveNotificationNavigationTarget(
    {
      id: 'n1',
      ...sectionSchedNotif,
      createdAt: '2026-12-01T10:00:00Z',
    },
    'student'
  );
  assert.equal(resolved.tab, 'schedules');
});

test('broadcast drafts, getGenericNotificationTitle, unread counter, and school inquiry classification work accurately', () => {
  const bcast = buildBroadcastNotificationDraft({
    title: 'تبليغ مهم',
    body: 'يرجى إحضار الكتب',
    category: 'admin_notice',
    targetKeys: ['section:1:1'],
    audienceSummary: 'الرابع العلمي - شعبة أ',
    actorName: 'المدير',
  });
  assert.equal(bcast.recipientKey, 'section:1:1');
  assert.equal(bcast.title, 'تم نشر إعلان أو تبليغ جديد');
  assert.equal(bcast.body, GENERIC_NOTIFICATION_PLACEHOLDER_BODY);
  assert.equal(bcast.title.includes('تبليغ مهم'), false);
  assert.equal(bcast.body.includes('إحضار الكتب'), false);

  assert.equal(
    getGenericNotificationTitle({ category: 'announcement', navigationTarget: 'home' }),
    'تم نشر إعلان أو تبليغ جديد'
  );
  assert.equal(
    getGenericNotificationTitle({ category: 'inquiry_reply', navigationTarget: 'inquiries' }),
    'لديك رسالة أو رد جديد'
  );
  assert.equal(
    getGenericNotificationTitle({ category: 'attendance', navigationTarget: 'attendance' }),
    'تم تحديث سجل الغيابات'
  );

  assert.equal(countUnreadNotifications([{ isRead: false }, { isRead: true }, { isRead: false }]), 2);

  const scheduleReply = classifySchoolInquiry('متى موعد جدول الامتحانات؟', {
    schoolName: 'إعدادية المنتظر للبنين',
    academicYear: '2025 - 2026',
    upcomingExamsCount: 3,
  });
  assert.equal(scheduleReply.shouldEscalate, false);
  assert.ok(scheduleReply.answer.includes('3'));

  const escalatedReply = classifySchoolInquiry('أريد نقل قيدي إلى مدرسة أخرى', {
    schoolName: 'إعدادية المنتظر للبنين',
    academicYear: '2025 - 2026',
  });
  assert.equal(escalatedReply.shouldEscalate, true);
});

