import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canReplyToPrivateInquiry,
  canUpdatePrivateInquiryStatus,
  canViewPrivateInquiry,
  classifyInquiryAttachmentKind,
  filterInquiryInboxForActor,
  getEligibleStudentsForStaffComposer,
  getEligibleTeachersForStudent,
  groupStudentsByClassAndSection,
  validateInquiryAttachment,
  validateNewPrivateInquiryInput,
  validateStaffDirectMessageInput,
  type InquiryActor,
} from './inquiryRules.ts';
import type { PrivateInquiryThread } from '../types/school.ts';

const subjects = [
  { id: 1, name: 'الرياضيات', classId: 3, sectionId: null, isActive: true },
  { id: 2, name: 'الكيمياء', classId: 3, sectionId: null, isActive: true },
  { id: 3, name: 'مادة ملغاة', classId: 3, sectionId: null, isActive: false },
  { id: 4, name: 'الفيزياء', classId: 1, sectionId: null, isActive: true },
];

const teachers = [
  {
    username: 'ali_math',
    fullName: 'الأستاذ علي حسن',
    role: 'teacher' as const,
    isActive: true,
    avatarUrl: null,
    assignments: [{ classId: 3, sectionId: null, subjectId: 1 }],
  },
  {
    username: 'huda_chem',
    fullName: 'الأستاذة هدى كريم',
    role: 'teacher' as const,
    isActive: true,
    avatarUrl: null,
    assignments: [
      { classId: 3, sectionId: 2, subjectId: 2 }, // Section 2 ONLY!
      { classId: 3, sectionId: 1, subjectId: 3 }, // Inactive subject!
    ],
  },
  {
    username: 'zain_phys',
    fullName: 'الأستاذ زين العابدين',
    role: 'teacher' as const,
    isActive: true,
    avatarUrl: null,
    assignments: [{ classId: 1, sectionId: null, subjectId: 4 }], // Different class!
  },
];

const student6A: InquiryActor = {
  kind: 'student',
  role: 'student',
  fullName: 'علي حسين',
  nationalId: '2026101',
  classId: 3,
  sectionId: 1,
};

const student6B: InquiryActor = {
  kind: 'student',
  role: 'student',
  fullName: 'محمد كريم',
  nationalId: '2026102',
  classId: 3,
  sectionId: 2,
};

const adminActor: InquiryActor = {
  kind: 'management',
  role: 'owner',
  fullName: 'مدير المدرسة',
  username: 'admin2023',
};

const aliTeacherActor: InquiryActor = {
  kind: 'teacher',
  role: 'teacher',
  fullName: 'الأستاذ علي حسن',
  username: 'ali_math',
};

const otherTeacherActor: InquiryActor = {
  kind: 'teacher',
  role: 'teacher',
  fullName: 'الأستاذة هدى كريم',
  username: 'huda_chem',
};

test('eligible teachers for student strictly respect class, section, and active subjects', () => {
  const eligibleFor6A = getEligibleTeachersForStudent({
    student: { classId: 3, sectionId: 1 },
    teachers,
    subjects,
  });
  assert.equal(eligibleFor6A.length, 1);
  assert.equal(eligibleFor6A[0].teacherUsername, 'ali_math');
  assert.equal(eligibleFor6A[0].subjectName, 'الرياضيات');

  const eligibleFor6B = getEligibleTeachersForStudent({
    student: { classId: 3, sectionId: 2 },
    teachers,
    subjects,
  });
  assert.equal(eligibleFor6B.length, 2);
});

test('strict inbox & thread isolation across students, administration, and teachers', () => {
  const adminInquiry: PrivateInquiryThread = {
    id: 'inq_admin_1',
    recipientType: 'administration',
    studentNationalId: '2026101',
    studentFullName: 'علي حسين',
    classId: 3,
    className: 'السادس العلمي',
    sectionId: 1,
    sectionName: 'أ',
    title: 'طلب تأييد استمرارية بالدوام',
    status: 'new',
    lastMessagePreview: 'أرجو تزويدي بتأييد دوام',
    lastMessageSenderRole: 'student',
    messagesCount: 1,
    createdAt: '2026-12-03T08:00:00Z',
    updatedAt: '2026-12-03T08:00:00Z',
  };

  const teacherInquiry: PrivateInquiryThread = {
    id: 'inq_teacher_1',
    recipientType: 'teacher',
    studentNationalId: '2026101',
    studentFullName: 'علي حسين',
    classId: 3,
    className: 'السادس العلمي',
    sectionId: 1,
    sectionName: 'أ',
    teacherUsername: 'ali_math',
    teacherFullName: 'الأستاذ علي حسن',
    subjectId: 1,
    subjectName: 'الرياضيات',
    title: 'استفسار عن سؤال الفصل الثالث',
    status: 'in_progress',
    lastMessagePreview: 'هل التمرين الخامس مطلوب؟',
    lastMessageSenderRole: 'student',
    messagesCount: 2,
    createdAt: '2026-12-03T09:00:00Z',
    updatedAt: '2026-12-03T09:10:00Z',
  };

  const allThreads = [adminInquiry, teacherInquiry];

  // Student 6A sees both own threads; Student 6B sees NEITHER
  assert.equal(filterInquiryInboxForActor(student6A, allThreads).length, 2);
  assert.equal(filterInquiryInboxForActor(student6B, allThreads).length, 0);
  assert.equal(canViewPrivateInquiry(student6B, adminInquiry), false);
  assert.equal(canReplyToPrivateInquiry(student6B, teacherInquiry), false);

  // Admin sees ONLY administration inquiry (NOT teacher private inquiry)
  const adminInbox = filterInquiryInboxForActor(adminActor, allThreads);
  assert.deepEqual(adminInbox.map((t) => t.id), ['inq_admin_1']);
  assert.equal(canUpdatePrivateInquiryStatus(adminActor, teacherInquiry), false);

  // Ali sees ONLY inquiries addressed to ali_math (NOT admin inquiry)
  const aliInbox = filterInquiryInboxForActor(aliTeacherActor, allThreads);
  assert.deepEqual(aliInbox.map((t) => t.id), ['inq_teacher_1']);
  assert.equal(canUpdatePrivateInquiryStatus(aliTeacherActor, teacherInquiry), true);
  assert.equal(canUpdatePrivateInquiryStatus(student6A, teacherInquiry), false);

  // Other teacher sees NEITHER
  assert.equal(filterInquiryInboxForActor(otherTeacherActor, allThreads).length, 0);
});

test('inquiry attachment validation allows image & document only and enforces teacher eligibility', () => {
  assert.equal(classifyInquiryAttachmentKind('image/png', 'photo.png'), 'image');
  assert.equal(classifyInquiryAttachmentKind('application/pdf', 'form.pdf'), 'document');
  assert.equal(classifyInquiryAttachmentKind('video/mp4', 'clip.mp4'), null);

  assert.equal(
    validateInquiryAttachment({
      kind: 'image',
      url: '/uploads/inquiries/test.png',
      fileName: 'test.png',
      mimeType: 'image/png',
      sizeBytes: 1024,
    }).valid,
    true
  );

  assert.equal(
    validateInquiryAttachment({
      kind: 'video' as any,
      url: '/uploads/inquiries/test.mp4',
      fileName: 'test.mp4',
      mimeType: 'video/mp4',
      sizeBytes: 1024,
    }).valid,
    false
  );

  const eligible = getEligibleTeachersForStudent({
    student: { classId: 3, sectionId: 1 },
    teachers,
    subjects,
  });

  const forgedTeacherReq = validateNewPrivateInquiryInput({
    recipientType: 'teacher',
    teacherUsername: 'zain_phys',
    subjectId: 4,
    title: 'استفسار',
    messageText: 'مرحبا أستاذ',
    eligibleTeachers: eligible,
  });
  assert.equal(forgedTeacherReq.valid, false);

  const validTeacherReq = validateNewPrivateInquiryInput({
    recipientType: 'teacher',
    teacherUsername: 'ali_math',
    subjectId: 1,
    title: 'استفسار رياضيات',
    messageText: 'متى موعد تسليم الدفتر؟',
    eligibleTeachers: eligible,
  });
  assert.equal(validTeacherReq.valid, true);
});

test('staff private messaging groups eligible students by class & section and scopes teacher access', () => {
  const classes = [
    { id: 1, name: 'الرابع العلمي', displayOrder: 1 },
    { id: 3, name: 'السادس العلمي', displayOrder: 3 },
  ];
  const sections = [
    { id: 1, name: 'أ' },
    { id: 2, name: 'ب' },
  ];
  const students = [
    { id: 10, inquiryCode: '1001', fullName: 'علي حسين', classId: 3, sectionId: 1, isActive: true, linkedGoogleEmail: 'ali@gmail.com' },
    { id: 11, inquiryCode: '1002', fullName: 'محمد كريم', classId: 3, sectionId: 2, isActive: true },
    { id: 12, inquiryCode: '1003', fullName: 'سجاد طالب', classId: 1, sectionId: 1, isActive: true },
    { id: 13, inquiryCode: '1004', fullName: 'طالب معطل', classId: 3, sectionId: 1, isActive: false },
  ];

  // Manager sees all active students grouped cleanly by class & section
  const managerEligible = getEligibleStudentsForStaffComposer({
    actor: adminActor,
    students,
    classes,
    sections,
    subjects,
  });
  assert.equal(managerEligible.length, 3);
  const managerGroups = groupStudentsByClassAndSection({ students: managerEligible, classes });
  assert.equal(managerGroups.length, 3);
  assert.equal(managerGroups[0].classId, 1); // Ordered by displayOrder
  assert.equal(managerGroups[1].className, 'السادس العلمي');
  assert.equal(managerGroups[1].sectionName, 'أ');

  // Teacher huda_chem only has Sixth Scientific section 2
  const hudaEligible = getEligibleStudentsForStaffComposer({
    actor: {
      ...otherTeacherActor,
      assignments: [{ classId: 3, sectionId: 2, subjectId: 2, subjectName: 'الكيمياء' }],
    },
    students,
    classes,
    sections,
    subjects,
  });
  assert.deepEqual(hudaEligible.map((s) => s.studentNationalId), ['1002']);
  assert.equal(hudaEligible[0].subjectName, 'الكيمياء');

  // Search filter
  const filteredGroups = groupStudentsByClassAndSection({
    students: managerEligible,
    classes,
    searchQuery: 'ali@gmail',
  });
  assert.equal(filteredGroups.length, 1);
  assert.equal(filteredGroups[0].students[0].studentNationalId, '1001');

  // Direct message validation
  assert.equal(
    validateStaffDirectMessageInput({ studentNationalId: '', title: 'تنبيه', messageText: 'مرحبا' }).valid,
    false
  );
  assert.equal(
    validateStaffDirectMessageInput({ studentNationalId: '1001', title: 'تنبيه مهم', messageText: 'يرجى الحضور غداً' }).valid,
    true
  );
});

test('step-by-step class -> section picker displays only students of the chosen section', async () => {
  const {
    getStaffStudentClassOptions,
    getStaffStudentSectionOptions,
    getStudentsForSelectedClassAndSection,
  } = await import('./inquiryRules.ts');

  const classes = [
    { id: 1, name: 'الرابع العلمي', displayOrder: 1 },
    { id: 3, name: 'السادس العلمي', displayOrder: 3 },
  ];
  const sections = [
    { id: 1, name: 'أ' },
    { id: 2, name: 'ب' },
  ];
  const students = [
    { id: 10, inquiryCode: '1001', fullName: 'علي حسين', classId: 3, sectionId: 1, isActive: true },
    { id: 11, inquiryCode: '1002', fullName: 'محمد كريم', classId: 3, sectionId: 2, isActive: true },
    { id: 12, inquiryCode: '1003', fullName: 'سجاد طالب', classId: 1, sectionId: 1, isActive: true },
  ];

  const eligible = getEligibleStudentsForStaffComposer({
    actor: adminActor,
    students,
    classes,
    sections,
    subjects,
  });

  const classOpts = getStaffStudentClassOptions(eligible, classes);
  assert.deepEqual(
    classOpts.map((c) => c.classId),
    [1, 3]
  );

  const secOptsForClass3 = getStaffStudentSectionOptions(eligible, 3);
  assert.deepEqual(
    secOptsForClass3.map((s) => s.sectionName),
    ['أ', 'ب']
  );

  // Without both classId and sectionId selected, zero students are exposed
  assert.equal(
    getStudentsForSelectedClassAndSection({ eligibleStudents: eligible, classId: 3, sectionId: '' }).length,
    0
  );

  // Selecting Class 3 Section 1 shows ONLY Ali Hussein (1001)
  const sec1Students = getStudentsForSelectedClassAndSection({
    eligibleStudents: eligible,
    classId: 3,
    sectionId: 1,
  });
  assert.deepEqual(
    sec1Students.map((s) => s.studentNationalId),
    ['1001']
  );
});


