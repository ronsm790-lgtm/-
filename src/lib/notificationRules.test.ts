import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildBroadcastNotificationDraft,
  buildGradeNotificationDraft,
  buildObjectionNotificationDraft,
  buildScheduleNotificationDraft,
  buildStudentPublishedGradeNotifications,
  classifySchoolInquiry,
  countUnreadNotifications,
  formatPublishedGradesNotificationText,
  GENERIC_NOTIFICATION_PLACEHOLDER_BODY,
  getGenericNotificationTitle,
  hasEnteredGradeScore,
  resolveNotificationNavigationTarget,
} from './notificationRules.ts';

test('grade and objection notification drafts enforce published visibility, empty-score rejection, exact wording, and route properly without leaking numeric scores', () => {
  assert.equal(hasEnteredGradeScore(null), false);
  assert.equal(hasEnteredGradeScore(undefined), false);
  assert.equal(hasEnteredGradeScore(''), false);
  assert.equal(hasEnteredGradeScore('   '), false);
  assert.equal(hasEnteredGradeScore(Number.NaN), false);
  assert.equal(hasEnteredGradeScore(0), true);
  assert.equal(hasEnteredGradeScore('0'), true);
  assert.equal(hasEnteredGradeScore(88), true);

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

  const emptyScorePublishedGrade = buildGradeNotificationDraft({
    studentNationalId: '199912345678',
    studentName: 'حسين علي',
    subjectId: 5,
    subjectName: 'الرياضيات',
    examId: 2,
    examName: 'نصف السنة',
    score: null,
    status: 'published',
    actorName: 'المدير',
    action: 'published',
  });
  assert.equal(emptyScorePublishedGrade, null);

  const publishedGrade = buildGradeNotificationDraft({
    studentNationalId: '199912345678',
    studentName: 'حسين علي',
    subjectId: 5,
    subjectName: 'الإسلامية',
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
  assert.equal(
    publishedGrade.body,
    'تم نشر درجتك في مادة الإسلامية لامتحان نصف السنة'
  );
  assert.equal(publishedGrade.title.includes('88'), false);
  assert.equal(publishedGrade.body.includes('88'), false);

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

test('buildStudentPublishedGradeNotifications filters empty scores, formats single/multiple/all subjects accurately, and deduplicates unless scores change', () => {
  assert.equal(
    formatPublishedGradesNotificationText({
      examName: 'نصف السنة',
      subjectNames: ['الإسلامية'],
      allSubjectsPublished: false,
    }).body,
    'تم نشر درجتك في مادة الإسلامية لامتحان نصف السنة'
  );
  assert.equal(
    formatPublishedGradesNotificationText({
      examName: 'نصف السنة',
      subjectNames: ['الرياضيات', 'الفيزياء'],
      allSubjectsPublished: false,
    }).body,
    'تم نشر درجاتك في المواد: الرياضيات، الفيزياء لامتحان نصف السنة'
  );
  assert.equal(
    formatPublishedGradesNotificationText({
      examName: 'نصف السنة',
      subjectNames: ['الإسلامية', 'العربية', 'الرياضيات'],
      allSubjectsPublished: true,
    }).body,
    'تم نشر درجتك في جميع المواد لامتحان نصف السنة'
  );

  // Batch publish across all subjects (3 published subjects in exam):
  // - Student A: has all 3 subjects (including score 0) -> "جميع المواد"
  // - Student B: has only 2 subjects -> "المواد: العربية، الفيزياء"
  // - Student C: has only 1 subject -> "مادة الكيمياء"
  // - Student D: has null / empty / whitespace scores only -> excluded completely (0 notifications)
  const batchPlan = buildStudentPublishedGradeNotifications({
    actorName: 'المدير',
    action: 'published',
    isAllSubjectsBatch: true,
    publishedSubjectCount: 3,
    nowIso: '2027-01-01T10:00:00.000Z',
    items: [
      {
        studentNationalId: '1001',
        studentName: 'أحمد',
        subjectId: 1,
        subjectName: 'الإسلامية',
        examId: 5,
        examName: 'نصف السنة',
        score: 95,
        status: 'published',
      },
      {
        studentNationalId: '1001',
        studentName: 'أحمد',
        subjectId: 2,
        subjectName: 'العربية',
        examId: 5,
        examName: 'نصف السنة',
        score: 0,
        status: 'published',
      },
      {
        studentNationalId: '1001',
        studentName: 'أحمد',
        subjectId: 3,
        subjectName: 'الرياضيات',
        examId: 5,
        examName: 'نصف السنة',
        score: 88,
        status: 'published',
      },
      {
        studentNationalId: '1002',
        studentName: 'باقر',
        subjectId: 2,
        subjectName: 'العربية',
        examId: 5,
        examName: 'نصف السنة',
        score: 77,
        status: 'published',
      },
      {
        studentNationalId: '1002',
        studentName: 'باقر',
        subjectId: 4,
        subjectName: 'الفيزياء',
        examId: 5,
        examName: 'نصف السنة',
        score: 81,
        status: 'published',
      },
      {
        studentNationalId: '1002',
        studentName: 'باقر',
        subjectId: 1,
        subjectName: 'الإسلامية',
        examId: 5,
        examName: 'نصف السنة',
        score: '   ',
        status: 'published',
      },
      {
        studentNationalId: '1003',
        studentName: 'جعفر',
        subjectId: 5,
        subjectName: 'الكيمياء',
        examId: 5,
        examName: 'نصف السنة',
        score: 64,
        status: 'published',
      },
      {
        studentNationalId: '1004',
        studentName: 'حسن',
        subjectId: 1,
        subjectName: 'الإسلامية',
        examId: 5,
        examName: 'نصف السنة',
        score: null,
        status: 'published',
      },
      {
        studentNationalId: '1004',
        studentName: 'حسن',
        subjectId: 2,
        subjectName: 'العربية',
        examId: 5,
        examName: 'نصف السنة',
        score: '',
        status: 'published',
      },
    ],
  });

  assert.equal(batchPlan.length, 3);
  const byStudent = new Map(batchPlan.map((p) => [p.notification.recipientKey, p]));
  assert.equal(byStudent.has('1004'), false);
  assert.equal(
    byStudent.get('1001')?.notification.body,
    'تم نشر درجتك في جميع المواد لامتحان نصف السنة'
  );
  assert.equal(
    byStudent.get('1002')?.notification.body,
    'تم نشر درجاتك في المواد: العربية، الفيزياء لامتحان نصف السنة'
  );
  assert.equal(
    byStudent.get('1003')?.notification.body,
    'تم نشر درجتك في مادة الكيمياء لامتحان نصف السنة'
  );
  assert.equal(byStudent.get('1001')?.operation, 'create');

  // Re-pressing Publish with identical scores -> 0 notifications emitted
  const existingNotifications = batchPlan.map((p) => p.notification);
  const repeatUnchanged = buildStudentPublishedGradeNotifications({
    actorName: 'المدير',
    action: 'published',
    isAllSubjectsBatch: true,
    publishedSubjectCount: 3,
    existingNotifications,
    nowIso: '2027-01-01T10:05:00.000Z',
    items: [
      {
        studentNationalId: '1001',
        studentName: 'أحمد',
        subjectId: 1,
        subjectName: 'الإسلامية',
        examId: 5,
        examName: 'نصف السنة',
        score: 95,
        status: 'published',
      },
      {
        studentNationalId: '1001',
        studentName: 'أحمد',
        subjectId: 2,
        subjectName: 'العربية',
        examId: 5,
        examName: 'نصف السنة',
        score: 0,
        status: 'published',
      },
      {
        studentNationalId: '1001',
        studentName: 'أحمد',
        subjectId: 3,
        subjectName: 'الرياضيات',
        examId: 5,
        examName: 'نصف السنة',
        score: 88,
        status: 'published',
      },
      {
        studentNationalId: '1003',
        studentName: 'جعفر',
        subjectId: 5,
        subjectName: 'الكيمياء',
        examId: 5,
        examName: 'نصف السنة',
        score: 64,
        status: 'published',
      },
    ],
  });
  assert.equal(repeatUnchanged.length, 0);

  // Single-subject publish check against already-published batch: if score unchanged -> skip; if changed -> update
  const singleUnchanged = buildStudentPublishedGradeNotifications({
    actorName: 'المدير',
    action: 'published',
    existingNotifications,
    items: [
      {
        studentNationalId: '1001',
        studentName: 'أحمد',
        subjectId: 3,
        subjectName: 'الرياضيات',
        examId: 5,
        examName: 'نصف السنة',
        score: 88,
        status: 'published',
      },
    ],
  });
  assert.equal(singleUnchanged.length, 0);

  // Updating student 1001's math score from 88 -> 93 and re-publishing -> emits notification!
  const singleChanged = buildStudentPublishedGradeNotifications({
    actorName: 'المدير',
    action: 'published',
    existingNotifications,
    nowIso: '2027-01-01T10:10:00.000Z',
    items: [
      {
        studentNationalId: '1001',
        studentName: 'أحمد',
        subjectId: 3,
        subjectName: 'الرياضيات',
        examId: 5,
        examName: 'نصف السنة',
        score: 93,
        status: 'published',
      },
    ],
  });
  assert.equal(singleChanged.length, 1);
  assert.equal(
    singleChanged[0].notification.body,
    'تم نشر درجتك في مادة الرياضيات لامتحان نصف السنة'
  );
  assert.equal(singleChanged[0].notification.isRead, false);

  // Re-pressing Publish All when student 1002 score changed from 77 -> 82 -> emits update operation reusing existing doc ID
  const batchChanged = buildStudentPublishedGradeNotifications({
    actorName: 'المدير',
    action: 'published',
    isAllSubjectsBatch: true,
    publishedSubjectCount: 3,
    existingNotifications,
    nowIso: '2027-01-01T10:15:00.000Z',
    items: [
      {
        studentNationalId: '1002',
        studentName: 'باقر',
        subjectId: 2,
        subjectName: 'العربية',
        examId: 5,
        examName: 'نصف السنة',
        score: 82,
        status: 'published',
      },
      {
        studentNationalId: '1002',
        studentName: 'باقر',
        subjectId: 4,
        subjectName: 'الفيزياء',
        examId: 5,
        examName: 'نصف السنة',
        score: 81,
        status: 'published',
      },
      {
        studentNationalId: '1003',
        studentName: 'جعفر',
        subjectId: 5,
        subjectName: 'الكيمياء',
        examId: 5,
        examName: 'نصف السنة',
        score: 64,
        status: 'published',
      },
    ],
  });
  assert.equal(batchChanged.length, 1);
  assert.equal(batchChanged[0].operation, 'update');
  assert.equal(batchChanged[0].notification.recipientKey, '1002');
  assert.equal(
    batchChanged[0].notification.id,
    byStudent.get('1002')!.notification.id
  );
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

