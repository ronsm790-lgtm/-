import assert from 'node:assert/strict';
import test from 'node:test';
import type {
  AdminUser,
  Exam,
  ExamScheduleEntry,
  GradeRecord,
  ImportedFileRecord,
  SchoolClass,
  Section,
  Student,
  Subject,
  WeeklyScheduleEntry,
} from '../types/school.ts';
import {
  auditTeacherAndScheduleIntegrity,
  checkDuplicateImport,
  checkGradeConsistency,
  computeImportFingerprint,
  evaluateValidationGate,
  validateGradeEntryAndConsistency,
  validateStudentRecord,
  validateTeacherAssignments,
} from './validationRules.ts';

const classes: SchoolClass[] = [
  { id: 1, name: 'الرابع العلمي', displayOrder: 1, isMinisterial: false, createdAt: '' },
  { id: 2, name: 'السادس العلمي', displayOrder: 2, isMinisterial: true, createdAt: '' },
];

const sections: Section[] = [
  { id: 10, academicYearId: 1, classId: 1, name: 'أ', isActive: true, createdAt: '' },
  { id: 11, academicYearId: 1, classId: 1, name: 'ب', isActive: true, createdAt: '' },
  { id: 20, academicYearId: 1, classId: 2, name: 'أ', isActive: true, createdAt: '' },
  { id: 21, academicYearId: 1, classId: 2, name: 'ج', isActive: false, createdAt: '' },
];

const subjects: Subject[] = [
  { id: 1, academicYearId: 1, name: 'الرياضيات', maxScore: 100, displayOrder: 1, classId: null, sectionId: null, isActive: true },
  { id: 2, academicYearId: 1, name: 'الحاسوب', maxScore: 100, displayOrder: 2, classId: null, sectionId: null, isActive: true },
  { id: 3, academicYearId: 1, name: 'الفيزياء', maxScore: 100, displayOrder: 3, classId: 2, sectionId: null, isActive: true },
];

const exams: Exam[] = [
  { id: 1, academicYearId: 1, name: 'الشهر الأول (الفصل الأول)', displayOrder: 1, isActive: true, academicYear: '2025 - 2026', createdAt: '' },
  { id: 2, academicYearId: 1, name: 'الشهر الثاني (الفصل الأول)', displayOrder: 2, isActive: true, academicYear: '2025 - 2026', createdAt: '' },
  { id: 3, academicYearId: 1, name: 'سعي الفصل الأول', displayOrder: 3, isActive: true, academicYear: '2025 - 2026', createdAt: '' },
  { id: 4, academicYearId: 1, name: 'نصف السنة', displayOrder: 4, isActive: true, academicYear: '2025 - 2026', createdAt: '' },
  { id: 5, academicYearId: 1, name: 'الشهر الأول (الفصل الثاني)', displayOrder: 5, isActive: true, academicYear: '2025 - 2026', createdAt: '' },
  { id: 6, academicYearId: 1, name: 'الشهر الثاني (الفصل الثاني)', displayOrder: 6, isActive: true, academicYear: '2025 - 2026', createdAt: '' },
  { id: 7, academicYearId: 1, name: 'سعي الفصل الثاني', displayOrder: 7, isActive: true, academicYear: '2025 - 2026', createdAt: '' },
  { id: 8, academicYearId: 1, name: 'السعي السنوي', displayOrder: 8, isActive: true, academicYear: '2025 - 2026', createdAt: '' },
  { id: 9, academicYearId: 1, name: 'الامتحان النهائي', displayOrder: 9, isActive: true, academicYear: '2025 - 2026', createdAt: '' },
  { id: 10, academicYearId: 1, name: 'الدرجة النهائية', displayOrder: 10, isActive: true, academicYear: '2025 - 2026', createdAt: '' },
];

const existingStudents: Student[] = [
  {
    id: 1,
    academicYearId: 1,
    fullName: 'أحمد كريم حسن',
    inquiryCode: '20261001',
    classId: 1,
    sectionId: 10,
    className: 'الرابع العلمي',
    sectionName: 'أ',
    isActive: true,
    notes: '',
    createdAt: '',
    updatedAt: '',
  },
];

test('validateStudentRecord catches missing fields, duplicate national ID (critical), duplicate name (warning), section mismatch, and invalid WhatsApp', () => {
  // 1) Duplicate national ID + duplicate fullName in same class & section + short WhatsApp
  const dupIssues = validateStudentRecord(
    {
      fullName: 'احمد كريم حسن',
      inquiryCode: '20261001',
      classId: 1,
      sectionId: 10,
      parentWhatsapp: '077012',
    },
    existingStudents,
    classes,
    sections,
    { academicYearId: 1 }
  );

  assert.ok(dupIssues.some((i) => i.code === 'DUPLICATE_NATIONAL_ID' && i.severity === 'critical'));
  assert.ok(dupIssues.some((i) => i.code === 'DUPLICATE_STUDENT_RECORD' && i.severity === 'warning'));
  assert.ok(dupIssues.some((i) => i.code === 'STUDENT_WHATSAPP_FORMAT' && i.severity === 'warning'));

  // 2) Section from wrong class -> critical
  const mismatchIssues = validateStudentRecord(
    {
      fullName: 'علي حسين جاسم',
      inquiryCode: '20269999',
      classId: 1,
      sectionId: 20, // belongs to class 2
    },
    existingStudents,
    classes,
    sections,
    { academicYearId: 1 }
  );
  assert.ok(
    mismatchIssues.some((i) => i.code === 'STUDENT_SECTION_CLASS_MISMATCH' && i.severity === 'critical')
  );

  // 3) Self-edit does not flag own ID/name
  const selfEditIssues = validateStudentRecord(
    {
      fullName: 'أحمد كريم حسن',
      inquiryCode: '20261001',
      classId: 1,
      sectionId: 10,
      parentWhatsapp: '07701234567',
    },
    existingStudents,
    classes,
    sections,
    { editingStudentId: 1, academicYearId: 1 }
  );
  assert.equal(selfEditIssues.length, 0);
});

test('computeImportFingerprint and checkDuplicateImport distinguish exact content matches vs same-name different content', () => {
  const rowsA = [
    { 'اسم الطالب': 'سجاد علي', 'رقم الهوية الوطنية': '٢٠٢٦٥٥١' },
    { 'اسم الطالب': 'كرار جاسم', 'رقم الهوية الوطنية': '2026552' },
  ];
  const rowsEquivalent = [
    { 'رقم الهوية الوطنية': '2026551', 'اسم الطالب': '  سجاد   علي ' },
    { 'اسم الطالب': 'كرار جاسم', 'رقم الهوية الوطنية': '2026552' },
  ];
  const rowsChanged = [
    { 'اسم الطالب': 'سجاد علي', 'رقم الهوية الوطنية': '2026551' },
    { 'اسم الطالب': 'مصطفى حسن', 'رقم الهوية الوطنية': '2026559' },
  ];

  const hashA = computeImportFingerprint({ importType: 'students', academicYearId: 1, rows: rowsA });
  const hashEq = computeImportFingerprint({ importType: 'students', academicYearId: 1, rows: rowsEquivalent });
  const hashCh = computeImportFingerprint({ importType: 'students', academicYearId: 1, rows: rowsChanged });

  assert.equal(hashA, hashEq);
  assert.notEqual(hashA, hashCh);

  const history: ImportedFileRecord[] = [
    {
      id: 'h1',
      importType: 'students',
      academicYearId: 1,
      fileHash: hashA,
      fileName: 'grade4_students.xlsx',
      rowCount: 2,
      importedCount: 2,
      importedByUsername: 'owner',
      importedByName: 'المدير',
      createdAt: '2026-10-01T10:00:00Z',
    },
  ];

  const exactWarning = checkDuplicateImport({
    fileHash: hashEq,
    fileName: 'copy_renamed.xlsx',
    importType: 'students',
    academicYearId: 1,
    history,
  });
  assert.ok(exactWarning);
  assert.equal(exactWarning.isExactContentMatch, true);

  const sameNameWarning = checkDuplicateImport({
    fileHash: hashCh,
    fileName: 'grade4_students.xlsx',
    importType: 'students',
    academicYearId: 1,
    history,
  });
  assert.ok(sameNameWarning);
  assert.equal(sameNameWarning.isExactContentMatch, false);
});

test('checkGradeConsistency verifies exact Iraqi rules including M1=70, M2=90, Entered Sem1=90 -> Diff 10, annualEffort, and reverse check', () => {
  const studentGrades: GradeRecord[] = [
    { id: 1, studentId: 1, subjectId: 1, examId: 1, score: 70, status: 'draft', notes: '', updatedBy: 'a', updatedAt: '', publishedAt: null },
    { id: 2, studentId: 1, subjectId: 1, examId: 2, score: 90, status: 'draft', notes: '', updatedBy: 'a', updatedAt: '', publishedAt: null },
  ];

  // 1) Forward check matching exact specification example
  const sem1Mismatch = checkGradeConsistency({
    examName: 'سعي الفصل الأول',
    enteredScore: 90,
    allStudentSubjectGrades: studentGrades,
    allExams: exams,
  });
  assert.ok(sem1Mismatch);
  assert.equal(sem1Mismatch.calculatedScore, 80);
  assert.equal(sem1Mismatch.enteredScore, 90);
  assert.equal(sem1Mismatch.difference, 10);
  assert.equal(sem1Mismatch.isConsistent, false);

  // 2) Annual Effort uses 3-component Iraqi rule with roundIraqiHalfUp: (80 + 75 + 81) / 3 = 78.666 -> 79
  const annualGrades: GradeRecord[] = [
    { id: 3, studentId: 1, subjectId: 1, examId: 3, score: 80, status: 'draft', notes: '', updatedBy: 'a', updatedAt: '', publishedAt: null },
    { id: 4, studentId: 1, subjectId: 1, examId: 4, score: 75, status: 'draft', notes: '', updatedBy: 'a', updatedAt: '', publishedAt: null },
    { id: 5, studentId: 1, subjectId: 1, examId: 7, score: 81, status: 'draft', notes: '', updatedBy: 'a', updatedAt: '', publishedAt: null },
  ];
  const annualOk = checkGradeConsistency({
    examName: 'السعي السنوي',
    enteredScore: 79,
    allStudentSubjectGrades: annualGrades,
    allExams: exams,
  });
  assert.ok(annualOk);
  assert.equal(annualOk.calculatedScore, 79);
  assert.equal(annualOk.isConsistent, true);

  // 3) Reverse component impact check: changing Month 1 from 70 to 60 when Sem1Avg=80 is already stored
  const withStoredAvg: GradeRecord[] = [
    ...studentGrades,
    { id: 6, studentId: 1, subjectId: 1, examId: 3, score: 80, status: 'draft', notes: '', updatedBy: 'a', updatedAt: '', publishedAt: null },
  ];
  const reverseImpact = checkGradeConsistency({
    examName: 'الشهر الأول (الفصل الأول)',
    enteredScore: 60,
    allStudentSubjectGrades: withStoredAvg,
    allExams: exams,
  });
  assert.ok(reverseImpact);
  assert.equal(reverseImpact.direction, 'component_impact');
  assert.equal(reverseImpact.calculatedScore, 75);
  assert.equal(reverseImpact.enteredScore, 80);
  assert.equal(reverseImpact.difference, 5);
  assert.equal(reverseImpact.isConsistent, false);
});

test('validateGradeEntryAndConsistency rejects out-of-range, ministerial exclusions, and unauthorized teacher scope', () => {
  const resBadScore = validateGradeEntryAndConsistency({
    student: existingStudents[0],
    subject: subjects[0],
    exam: exams[0],
    rawScore: 105,
    allStudentSubjectGrades: [],
    allExams: exams,
    actorRole: 'owner',
  });
  assert.ok(resBadScore.issues.some((i) => i.code === 'GRADE_OUT_OF_RANGE' && i.severity === 'critical'));

  const g6Student: Student = {
    ...existingStudents[0],
    id: 2,
    classId: 2,
    sectionId: 20,
    className: 'السادس العلمي',
  };
  const resMinisterialExcl = validateGradeEntryAndConsistency({
    student: g6Student,
    subject: subjects[1], // الحاسوب excluded from السادس العلمي
    exam: exams[0],
    rawScore: 90,
    allStudentSubjectGrades: [],
    allExams: exams,
    actorRole: 'owner',
  });
  assert.ok(resMinisterialExcl.issues.some((i) => i.code === 'SUBJECT_EXCLUDED_FOR_CLASS'));

  const resTeacherForbiddenExam = validateGradeEntryAndConsistency({
    student: existingStudents[0],
    subject: subjects[0],
    exam: exams[3], // نصف السنة (forbidden for teachers)
    rawScore: 85,
    allStudentSubjectGrades: [],
    allExams: exams,
    actorRole: 'teacher',
    teacherAssignments: [{ classId: 1, sectionId: null, subjectId: 1 }],
  });
  assert.ok(resTeacherForbiddenExam.issues.some((i) => i.code === 'TEACHER_UNAUTHORIZED_EXAM'));
});

test('validateTeacherAssignments & auditTeacherAndScheduleIntegrity catch exclusions, collisions, and unassigned timetable slots', () => {
  // Assignment with Computing in Grade 6 -> critical; inactive section -> warning; class-restricted Physics in Grade 4 -> critical
  const assignIssues = validateTeacherAssignments({
    teacherName: 'أ. مهند',
    role: 'teacher',
    assignments: [
      { classId: 2, sectionId: 20, subjectId: 2 }, // الحاسوب في السادس
      { classId: 1, sectionId: 10, subjectId: 3 }, // فيزياء السادس في الرابع
      { classId: 2, sectionId: 21, subjectId: 3 }, // شعبة معطلة
    ],
    classes,
    sections,
    subjects,
    academicYearId: 1,
  });

  assert.ok(assignIssues.some((i) => i.code === 'ASSIGNMENT_MINISTERIAL_EXCLUSION' && i.severity === 'critical'));
  assert.ok(assignIssues.some((i) => i.code === 'ASSIGNMENT_SUBJECT_CLASS_MISMATCH' && i.severity === 'critical'));
  assert.ok(assignIssues.some((i) => i.code === 'ASSIGNMENT_SECTION_INACTIVE' && i.severity === 'warning'));

  const users: AdminUser[] = [
    {
      id: 10,
      username: 'math_teacher',
      fullName: 'الأستاذ علي',
      role: 'teacher',
      isActive: true,
      permissions: {
        manageStudents: false,
        manageStructure: false,
        manageGrades: true,
        publishGrades: false,
        manageImportExport: false,
        manageAnnouncements: false,
        manageSettings: false,
        manageNotes: false,
        manageSchedules: false,
      },
      assignments: [{ classId: 1, sectionId: null, subjectId: 1 }],
      createdAt: '',
      lastLoginAt: null,
    },
  ];

  const weeklyEntries: WeeklyScheduleEntry[] = [
    {
      id: 'w1',
      academicYearId: 1,
      classId: 1,
      className: 'الرابع العلمي',
      sectionId: 10,
      sectionName: 'أ',
      shift: 'morning',
      dayOfWeek: 'sunday',
      periodNumber: 1,
      startTime: '08:00',
      endTime: '08:45',
      subjectId: 1,
      subjectName: 'الرياضيات',
      teacherUsername: 'math_teacher',
      teacherName: 'الأستاذ علي',
      room: '1',
      isPublished: true,
      updatedBy: 'owner',
      createdAt: '',
      updatedAt: '',
    },
    {
      id: 'w2',
      academicYearId: 1,
      classId: 1,
      className: 'الرابع العلمي',
      sectionId: 11,
      sectionName: 'ب',
      shift: 'morning',
      dayOfWeek: 'sunday',
      periodNumber: 1,
      startTime: '08:00',
      endTime: '08:45',
      subjectId: 1,
      subjectName: 'الرياضيات',
      teacherUsername: 'math_teacher',
      teacherName: 'الأستاذ علي',
      room: '2',
      isPublished: true,
      updatedBy: 'owner',
      createdAt: '',
      updatedAt: '',
    },
  ];

  const examEntries: ExamScheduleEntry[] = [];
  const auditIssues = auditTeacherAndScheduleIntegrity({
    users,
    classes,
    sections,
    subjects,
    weeklyEntries,
    examEntries,
    academicYearId: 1,
  });

  assert.ok(auditIssues.some((i) => i.code === 'WEEKLY_TEACHER_CONFLICT' && i.severity === 'critical'));
});

test('evaluateValidationGate enforces critical blocking and role-gated warning overrides', () => {
  const warningOnly = [
    {
      id: 'w1',
      code: 'GRADE_CONSISTENCY_MISMATCH',
      severity: 'warning' as const,
      entityType: 'grade' as const,
      recordLabel: 'طالب تجريبي',
      message: 'فرق 10 درجات',
      canAdminOverride: true,
    },
  ];
  const withCritical = [
    ...warningOnly,
    {
      id: 'c1',
      code: 'GRADE_OUT_OF_RANGE',
      severity: 'critical' as const,
      entityType: 'grade' as const,
      recordLabel: 'طالب تجريبي',
      message: 'خارج النطاق',
      canAdminOverride: false,
    },
  ];

  // Teacher cannot override warnings even with reason
  assert.equal(evaluateValidationGate(warningOnly, 'teacher', 'سبب طويل للتجربة').canSave, false);

  // Admin blocked without >=5 char reason
  assert.equal(evaluateValidationGate(warningOnly, 'owner', 'abc').canSave, false);

  // Admin allowed with valid written justification
  assert.equal(evaluateValidationGate(warningOnly, 'supervisor', 'معتمد بعد مراجعة دفتر الامتحان').canSave, true);

  // Critical issues block everyone regardless of justification
  assert.equal(evaluateValidationGate(withCritical, 'owner', 'معتمد بعد مراجعة دفتر الامتحان').canSave, false);
});
