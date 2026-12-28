import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildExamMaterialSheetRows,
  buildExamScheduleConfigId,
  buildExamScheduleEntryId,
  buildExamScheduleSubjectRows,
  calculateWeeklyPeriodTimes,
  canEditExamMaterial,
  detectExamScheduleConflicts,
  detectWeeklyPublishConflicts,
  detectWeeklyScheduleConflict,
  filterExamScheduleForStaff,
  filterExamScheduleForStudent,
  filterWeeklyScheduleForStaff,
  filterWeeklyScheduleForStudent,
  formatExamScheduleNotesCell,
  formatScheduleNotificationText,
  formatTimeTo12Hour,
  getArabicWeekdayFromDate,
  inferExamTypeFromName,
  isMonthlyExamForSchedule,
  isTeacherAssignedSubjectForScope,
  normalizeExamInstructionsScopeKey,
  normalizeExamMaterialInput,
  planConsecutiveWeeklySlots,
  planCopyWeeklyDaySlots,
  planCopyWeeklySectionSlots,
  prepareExamScheduleConfigForFirestore,
  prepareExamScheduleForFirestore,
  prepareScheduleRevisionForFirestore,
  prepareWeeklyScheduleConfigForFirestore,
  prepareWeeklyScheduleForFirestore,
  resolveEligibleTeachersForSubject,
  resolveExamInstructions,
  resolveTeacherAssignedScopes,
  selectStudentHomeScheduleSummary,
  validateExamScheduleInput,
  validateWeeklySlotInput,
} from './scheduleRules.ts';
import type {
  AdminUser,
  ExamScheduleConfig,
  ExamScheduleEntry,
  Subject,
  WeeklyScheduleEntry,
} from '../types/school.ts';

const weeklyEntries: WeeklyScheduleEntry[] = [
  {
    id: 'w1',
    academicYearId: 1,
    classId: 1,
    className: 'الرابع العلمي',
    sectionId: 1,
    sectionName: 'أ',
    dayOfWeek: 'sunday',
    periodNumber: 2,
    startTime: '08:50',
    endTime: '09:35',
    subjectId: 10,
    subjectName: 'الرياضيات',
    teacherUsername: 'ali_math',
    teacherName: 'الأستاذ علي حسن',
    isPublished: true,
    updatedBy: 'admin',
    createdAt: '2026-12-01T08:00:00Z',
    updatedAt: '2026-12-01T08:00:00Z',
  },
  {
    id: 'w2',
    academicYearId: 1,
    classId: 1,
    className: 'الرابع العلمي',
    sectionId: 1,
    sectionName: 'أ',
    dayOfWeek: 'sunday',
    periodNumber: 1,
    startTime: '08:00',
    endTime: '08:45',
    subjectId: 11,
    subjectName: 'الفيزياء',
    teacherUsername: 'mustafa_phys',
    teacherName: 'الأستاذ مصطفى كريم',
    isPublished: true,
    updatedBy: 'admin',
    createdAt: '2026-12-01T08:00:00Z',
    updatedAt: '2026-12-01T08:00:00Z',
  },
  {
    id: 'w3_draft',
    academicYearId: 1,
    classId: 1,
    className: 'الرابع العلمي',
    sectionId: 1,
    sectionName: 'أ',
    dayOfWeek: 'monday',
    periodNumber: 1,
    startTime: '08:00',
    endTime: '08:45',
    subjectId: 12,
    subjectName: 'الكيمياء',
    teacherUsername: 'haider_chem',
    teacherName: 'الأستاذ حيدر سعد',
    isPublished: false,
    updatedBy: 'admin',
    createdAt: '2026-12-01T08:00:00Z',
    updatedAt: '2026-12-01T08:00:00Z',
  },
  {
    id: 'w4_other_section',
    academicYearId: 1,
    classId: 1,
    className: 'الرابع العلمي',
    sectionId: 2,
    sectionName: 'ب',
    dayOfWeek: 'sunday',
    periodNumber: 1,
    startTime: '08:00',
    endTime: '08:45',
    subjectId: 10,
    subjectName: 'الرياضيات',
    teacherUsername: 'ali_math',
    teacherName: 'الأستاذ علي حسن',
    isPublished: true,
    updatedBy: 'admin',
    createdAt: '2026-12-01T08:00:00Z',
    updatedAt: '2026-12-01T08:00:00Z',
  },
  {
    id: 'w5_other_class',
    academicYearId: 1,
    classId: 3,
    className: 'السادس العلمي',
    sectionId: null,
    sectionName: null,
    dayOfWeek: 'sunday',
    periodNumber: 3,
    startTime: '09:40',
    endTime: '10:25',
    subjectId: 10,
    subjectName: 'الرياضيات',
    teacherUsername: 'other_math',
    teacherName: 'الأستاذ مازن',
    isPublished: true,
    updatedBy: 'admin',
    createdAt: '2026-12-01T08:00:00Z',
    updatedAt: '2026-12-01T08:00:00Z',
  },
];

const examEntries: ExamScheduleEntry[] = [
  {
    id: 'e1',
    academicYearId: 1,
    examType: 'monthly',
    examTitle: 'امتحان الشهر الأول',
    classId: 1,
    className: 'الرابع العلمي',
    sectionId: 1,
    sectionName: 'أ',
    subjectId: 10,
    subjectName: 'الرياضيات',
    examDate: '2026-12-12',
    startTime: '08:30',
    endTime: '09:30',
    status: 'scheduled',
    isPublished: true,
    updatedBy: 'admin',
    createdAt: '2026-12-01T08:00:00Z',
    updatedAt: '2026-12-01T08:00:00Z',
  },
  {
    id: 'e2_all_sections',
    academicYearId: 1,
    examType: 'midyear',
    examTitle: 'امتحانات نصف السنة',
    classId: 1,
    className: 'الرابع العلمي',
    sectionId: null,
    sectionName: null,
    subjectId: 11,
    subjectName: 'الفيزياء',
    examDate: '2026-12-08',
    newExamDate: '2026-12-15',
    postponementReason: 'تزامن مع عطلة رسمية',
    startTime: '09:00',
    endTime: '11:00',
    status: 'postponed',
    isPublished: true,
    updatedBy: 'admin',
    createdAt: '2026-12-01T08:00:00Z',
    updatedAt: '2026-12-01T08:00:00Z',
  },
  {
    id: 'e3_other_class',
    academicYearId: 1,
    examType: 'final',
    examTitle: 'الامتحانات النهائية',
    classId: 3,
    className: 'السادس العلمي',
    sectionId: null,
    sectionName: null,
    subjectId: 12,
    subjectName: 'الكيمياء',
    examDate: '2026-12-09',
    startTime: '08:00',
    endTime: '10:00',
    status: 'scheduled',
    isPublished: true,
    updatedBy: 'admin',
    createdAt: '2026-12-01T08:00:00Z',
    updatedAt: '2026-12-01T08:00:00Z',
  },
];

test('student schedule filtering strictly isolates published schedules to exact student class & section', () => {
  const weekly4A = filterWeeklyScheduleForStudent(weeklyEntries, {
    classId: 1,
    sectionId: 1,
    academicYearId: 1,
  });
  assert.deepEqual(
    weekly4A.map((w) => w.id),
    ['w2', 'w1']
  );

  const weekly4B = filterWeeklyScheduleForStudent(weeklyEntries, {
    classId: 1,
    sectionId: 2,
    academicYearId: 1,
  });
  assert.deepEqual(
    weekly4B.map((w) => w.id),
    ['w4_other_section']
  );

  const exams4A = filterExamScheduleForStudent(examEntries, {
    classId: 1,
    sectionId: 1,
    academicYearId: 1,
  });
  assert.deepEqual(
    exams4A.map((e) => e.id),
    ['e1', 'e2_all_sections'] // e1 is 2026-12-12, e2 effective postponed date is 2026-12-15
  );

  const exams4B = filterExamScheduleForStudent(examEntries, {
    classId: 1,
    sectionId: 2,
    academicYearId: 1,
  });
  assert.deepEqual(
    exams4B.map((e) => e.id),
    ['e2_all_sections']
  );
});

test('staff schedule filtering scopes teachers strictly to their assigned classes/subjects/sections', () => {
  const teacherWeekly = filterWeeklyScheduleForStaff(weeklyEntries, {
    role: 'teacher',
    username: 'ali_math',
    assignments: [{ classId: 1, sectionId: 1, subjectId: 10 }],
  });
  assert.deepEqual(
    teacherWeekly.map((w) => w.id),
    ['w4_other_section', 'w1'] // period 1 then period 2
  );

  const teacherExams = filterExamScheduleForStaff(examEntries, {
    role: 'teacher',
    assignments: [{ classId: 1, sectionId: 1, subjectId: 10 }],
  });
  assert.deepEqual(
    teacherExams.map((e) => e.id),
    ['e1']
  );

  const managerExams = filterExamScheduleForStaff(examEntries, {
    role: 'supervisor',
  });
  assert.equal(managerExams.length, 3);
});

test('home summary, conflict detection, validation, and Arabic notification text generation', () => {
  const summary = selectStudentHomeScheduleSummary(
    weeklyEntries,
    examEntries,
    { classId: 1, sectionId: 1, academicYearId: 1 },
    new Date('2026-12-06T09:00:00Z') // Sunday
  );
  assert.equal(summary.todayDayKey, 'sunday');
  assert.equal(summary.todaySlots.length, 2);
  assert.equal(summary.upcomingExams.length, 2);
  assert.equal(summary.postponedOrCancelledExams.length, 1);

  const conflicts = detectWeeklyScheduleConflict(
    {
      academicYearId: 1,
      classId: 1,
      sectionId: 2,
      dayOfWeek: 'sunday',
      periodNumber: 2,
      teacherUsername: 'ali_math',
    },
    weeklyEntries
  );
  assert.equal(conflicts.slotConflict, null);
  assert.equal(conflicts.teacherConflict?.id, 'w1');

  assert.ok(
    validateWeeklySlotInput({
      classId: 0,
      subjectId: 10,
      dayOfWeek: 'sunday',
      periodNumber: 1,
      startTime: '08:00',
      endTime: '08:45',
    })
  );
  assert.equal(
    validateExamScheduleInput({
      classId: 1,
      subjectId: 10,
      examType: 'monthly',
      examTitle: 'الشهر الأول',
      examDate: '2026-12-12',
      startTime: '08:30',
      endTime: '09:30',
    }),
    null
  );

  const postponedText = formatScheduleNotificationText({
    scheduleKind: 'exam',
    action: 'postponed',
    className: 'الرابع العلمي',
    sectionName: null,
    subjectName: 'الفيزياء',
    examTitle: 'نصف السنة',
    newExamDate: '2026-12-15',
    reason: 'عطلة رسمية',
  });
  assert.ok(postponedText.title.includes('تأجيل'));
  assert.ok(postponedText.summary.includes('2026-12-15'));
  assert.ok(postponedText.summary.includes('عطلة رسمية'));
});

test('weekly shift timing calculation supports morning (08:00), afternoon (13:00), and custom durations', () => {
  const morningPeriods = calculateWeeklyPeriodTimes({
    shift: 'morning',
    lessonDurationMinutes: 45,
    breakDurationMinutes: 5,
    lessonsCount: 3,
  });
  assert.deepEqual(morningPeriods, [
    { periodNumber: 1, startTime: '08:00', endTime: '08:45' },
    { periodNumber: 2, startTime: '08:50', endTime: '09:35' },
    { periodNumber: 3, startTime: '09:40', endTime: '10:25' },
  ]);

  const afternoonPeriods = calculateWeeklyPeriodTimes({
    shift: 'afternoon',
    lessonDurationMinutes: 40,
    breakDurationMinutes: 5,
    lessonsCount: 2,
  });
  assert.deepEqual(afternoonPeriods, [
    { periodNumber: 1, startTime: '13:00', endTime: '13:40' },
    { periodNumber: 2, startTime: '13:45', endTime: '14:25' },
  ]);
});

const defaultPerms = {
  manageStudents: false,
  manageStructure: false,
  manageGrades: false,
  publishGrades: false,
  manageImportExport: false,
  manageAnnouncements: false,
  manageSettings: false,
  manageNotes: false,
};

test('teacher eligibility resolver handles 0, 1, and multiple active assignments without random picking', () => {
  const staff: AdminUser[] = [
    {
      id: 1,
      username: 't_math_a',
      fullName: 'أ. علي الرياضيات',
      role: 'teacher',
      isActive: true,
      permissions: defaultPerms,
      createdAt: '2026-12-01T00:00:00Z',
      lastLoginAt: null,
      assignments: [{ classId: 1, sectionId: 1, subjectId: 10 }],
    },
    {
      id: 2,
      username: 't_math_b',
      fullName: 'أ. سامي الرياضيات',
      role: 'teacher',
      isActive: true,
      permissions: defaultPerms,
      createdAt: '2026-12-01T00:00:00Z',
      lastLoginAt: null,
      assignments: [{ classId: 1, sectionId: null, subjectId: 10 }],
    },
    {
      id: 3,
      username: 't_phys_only',
      fullName: 'أ. مهند الفيزياء',
      role: 'teacher',
      isActive: true,
      permissions: defaultPerms,
      createdAt: '2026-12-01T00:00:00Z',
      lastLoginAt: null,
      assignments: [{ classId: 1, sectionId: 1, subjectId: 11 }],
    },
    {
      id: 4,
      username: 't_inactive',
      fullName: 'أ. موقوف',
      role: 'teacher',
      isActive: false,
      permissions: defaultPerms,
      createdAt: '2026-12-01T00:00:00Z',
      lastLoginAt: null,
      assignments: [{ classId: 1, sectionId: 1, subjectId: 12 }],
    },
  ];

  // Zero active eligible teachers for chemistry (12)
  const noneRes = resolveEligibleTeachersForSubject(staff, {
    classId: 1,
    sectionId: 1,
    subjectId: 12,
  });
  assert.equal(noneRes.status, 'none');
  assert.equal(noneRes.teachers.length, 0);

  // Single eligible teacher for physics (11)
  const singleRes = resolveEligibleTeachersForSubject(staff, {
    classId: 1,
    sectionId: 1,
    subjectId: 11,
  });
  assert.equal(singleRes.status, 'single');
  assert.equal(singleRes.teachers[0].username, 't_phys_only');

  // Multiple eligible teachers for math (10) in section 1 (t_math_a direct + t_math_b whole-class)
  const multiRes = resolveEligibleTeachersForSubject(staff, {
    classId: 1,
    sectionId: 1,
    subjectId: 10,
  });
  assert.equal(multiRes.status, 'multiple');
  assert.equal(multiRes.teachers.length, 2);

  // In section 2, only t_math_b applies (whole-class) -> single!
  const sec2Res = resolveEligibleTeachersForSubject(staff, {
    classId: 1,
    sectionId: 2,
    subjectId: 10,
  });
  assert.equal(sec2Res.status, 'single');
  assert.equal(sec2Res.teachers[0].username, 't_math_b');
});

test('weekly bulk planners (copy day, copy section, consecutive slots) and pre-publish conflict scan', () => {
  const periodTimes = calculateWeeklyPeriodTimes({
    shift: 'afternoon',
    lessonDurationMinutes: 45,
    breakDurationMinutes: 5,
    lessonsCount: 5,
  });

  const copiedDay = planCopyWeeklyDaySlots({
    sourceSlots: weeklyEntries.filter((w) => w.classId === 1 && w.sectionId === 1 && w.dayOfWeek === 'sunday'),
    targetDay: 'tuesday',
    classId: 1,
    className: 'الرابع العلمي',
    sectionId: 1,
    sectionName: 'أ',
    shift: 'afternoon',
    periodTimes,
    isPublished: false,
  });
  assert.equal(copiedDay.length, 2);
  assert.equal(copiedDay[0].dayOfWeek, 'tuesday');
  assert.equal(copiedDay[0].shift, 'afternoon');
  assert.equal(copiedDay[0].startTime, '13:50'); // w1 period 2 mapped to afternoon period 2 (13:00 + 45 + 5)

  const consecutive = planConsecutiveWeeklySlots({
    academicYearId: 1,
    classId: 1,
    className: 'الرابع العلمي',
    sectionId: 1,
    sectionName: 'أ',
    shift: 'afternoon',
    dayOfWeek: 'wednesday',
    startPeriod: 4,
    consecutiveCount: 3, // should clamp cleanly at period 5 (maxPeriod=5)
    periodTimes,
    subjectId: 10,
    subjectName: 'الرياضيات',
    teacherUsername: 'ali_math',
    teacherName: 'الأستاذ علي حسن',
    isPublished: true,
  });
  assert.deepEqual(
    consecutive.map((c) => c.periodNumber),
    [4, 5]
  );

  const staff: AdminUser[] = [
    {
      id: 1,
      username: 'other_math',
      fullName: 'الأستاذ مازن',
      role: 'teacher',
      isActive: true,
      permissions: defaultPerms,
      createdAt: '2026-12-01T00:00:00Z',
      lastLoginAt: null,
      assignments: [{ classId: 1, sectionId: 2, subjectId: 10 }],
    },
  ];
  const copiedSec = planCopyWeeklySectionSlots({
    sourceSlots: [weeklyEntries[0]], // w1 subjectId=10 (math), originally ali_math
    targetSectionId: 2,
    targetSectionName: 'ب',
    teachers: staff,
    isPublished: false,
  });
  assert.equal(copiedSec[0].sectionId, 2);
  assert.equal(copiedSec[0].teacherUsername, 'other_math');

  // Time overlap conflict detection across different periods/sections
  const timeConflict = detectWeeklyScheduleConflict(
    {
      academicYearId: 1,
      classId: 2,
      sectionId: 5,
      dayOfWeek: 'sunday',
      periodNumber: 9,
      startTime: '08:40',
      endTime: '09:10', // overlaps w1 (08:50-09:35)
      teacherUsername: 'ali_math',
    },
    weeklyEntries
  );
  assert.equal(timeConflict.teacherConflict?.id, 'w1');

  // Publish conflict detection deduplicates conflicts for section 1 slots vs section 2 slots
  const publishConflicts = detectWeeklyPublishConflicts(
    [
      {
        ...weeklyEntries[1], // w2 period 1 sunday mustafa_phys
        teacherUsername: 'ali_math',
      },
    ],
    weeklyEntries // w4_other_section has ali_math at sunday period 1 in section 2
  );
  assert.equal(publishConflicts.length, 1);
  assert.equal(publishConflicts[0].slotB.id, 'w4_other_section');
});

test('Arabic weekday derivation, monthly vs comprehensive exam subject splits, conflicts, and archive exclusion', () => {
  assert.equal(getArabicWeekdayFromDate('2026-12-06'), 'الأحد');
  assert.equal(getArabicWeekdayFromDate('2026-12-10'), 'الخميس');
  assert.equal(getArabicWeekdayFromDate('invalid'), '—');

  assert.equal(inferExamTypeFromName('امتحان الشهر الأول'), 'monthly');
  assert.equal(inferExamTypeFromName('امتحانات نصف السنة'), 'midyear');
  assert.equal(inferExamTypeFromName('الامتحانات النهائية'), 'final');
  assert.equal(inferExamTypeFromName('الدور الثاني'), 'round2');

  assert.equal(isMonthlyExamForSchedule('امتحان الشهر الثاني'), true);
  assert.equal(isMonthlyExamForSchedule('امتحانات نصف السنة', 'monthly'), false);
  assert.equal(isMonthlyExamForSchedule('الامتحانات النهائية', 'final'), false);

  const sampleSubjects: Subject[] = [
    { id: 1, academicYearId: 1, name: 'التربية الإسلامية', maxScore: 100, displayOrder: 1, classId: 1, sectionId: null, isActive: true },
    { id: 2, academicYearId: 1, name: 'اللغة العربية', maxScore: 100, displayOrder: 2, classId: 1, sectionId: null, isActive: true },
    { id: 3, academicYearId: 1, name: 'اللغة الإنجليزية', maxScore: 100, displayOrder: 3, classId: 1, sectionId: null, isActive: true },
    { id: 4, academicYearId: 1, name: 'الرياضيات', maxScore: 100, displayOrder: 4, classId: 1, sectionId: null, isActive: true },
    { id: 5, academicYearId: 1, name: 'مادة ملغاة', maxScore: 100, displayOrder: 5, classId: 1, sectionId: null, isActive: false },
  ];

  // Monthly exam expands Arabic & English into القواعد + الأدب
  const monthlyRows = buildExamScheduleSubjectRows(sampleSubjects, 'امتحان الشهر الأول', 'monthly');
  assert.deepEqual(
    monthlyRows.map((r) => r.subjectName),
    [
      'التربية الإسلامية',
      'اللغة العربية / القواعد',
      'اللغة العربية / الأدب',
      'اللغة الإنجليزية / القواعد',
      'اللغة الإنجليزية / الأدب',
      'الرياضيات',
    ]
  );

  // Comprehensive exams (midyear, final, round1, round2) keep Arabic & English single
  const finalRows = buildExamScheduleSubjectRows(sampleSubjects, 'الامتحانات النهائية', 'final');
  assert.deepEqual(
    finalRows.map((r) => r.subjectName),
    ['التربية الإسلامية', 'اللغة العربية', 'اللغة الإنجليزية', 'الرياضيات']
  );

  // Optional startTime / endTime validation
  assert.equal(
    validateExamScheduleInput({
      classId: 1,
      subjectId: 1,
      examType: 'monthly',
      examTitle: 'الشهر الأول',
      examDate: '2026-12-12',
      startTime: '',
      endTime: '',
    }),
    null
  );
  assert.ok(
    validateExamScheduleInput({
      classId: 1,
      subjectId: 1,
      examType: 'monthly',
      examTitle: 'الشهر الأول',
      examDate: '2026-12-12',
      startTime: '08:30',
      endTime: '',
    })
  );
  assert.ok(
    validateExamScheduleInput({
      classId: 1,
      subjectId: 1,
      examType: 'monthly',
      examTitle: 'الشهر الأول',
      examDate: '2026-12-12',
      startTime: '10:00',
      endTime: '09:00',
    })
  );

  // Same-date conflict check allows non-overlapping times and flags missing/overlapping times
  const conflicts = detectExamScheduleConflicts([
    { classId: 1, sectionId: null, subjectName: 'العربية', examDate: '2026-12-14', startTime: '08:00', endTime: '09:30' },
    { classId: 1, sectionId: null, subjectName: 'الرياضيات', examDate: '2026-12-14', startTime: '10:00', endTime: '11:30' },
    { classId: 1, sectionId: null, subjectName: 'الفيزياء', examDate: '2026-12-14', startTime: '09:00', endTime: '10:30' },
  ]);
  assert.equal(conflicts.length, 2); // Physics overlaps Arabic (08:00-09:30) and Math (10:00-11:30)

  // Archived exam entries must stay hidden from students
  const archivedFiltered = filterExamScheduleForStudent(
    [
      ...examEntries,
      {
        ...examEntries[0],
        id: 'e_archived',
        isArchived: true,
      },
    ],
    { classId: 1, sectionId: 1, academicYearId: 1 }
  );
  assert.equal(archivedFiltered.some((e) => e.id === 'e_archived'), false);
});

test('formatTimeTo12Hour converts 24h to clean 12h Arabic format', () => {
  assert.equal(formatTimeTo12Hour('14:00'), '2:00 م');
  assert.equal(formatTimeTo12Hour('14:45'), '2:45 م');
  assert.equal(formatTimeTo12Hour('13:00'), '1:00 م');
  assert.equal(formatTimeTo12Hour('13:15'), '1:15 م');
  assert.equal(formatTimeTo12Hour('12:00'), '12:00 م');
  assert.equal(formatTimeTo12Hour('12:30'), '12:30 م');
  assert.equal(formatTimeTo12Hour('08:00'), '8:00 ص');
  assert.equal(formatTimeTo12Hour('08:45'), '8:45 ص');
  assert.equal(formatTimeTo12Hour('11:59'), '11:59 ص');
  assert.equal(formatTimeTo12Hour('00:00'), '12:00 ص');
  assert.equal(formatTimeTo12Hour(''), '');
});

test('subject-only weekly slot validation and default config formNumber work cleanly', async () => {
  const { buildDefaultWeeklyConfig, WEEKDAYS_SUNDAY_TO_THURSDAY } = await import('./scheduleRules.ts');
  assert.deepEqual(WEEKDAYS_SUNDAY_TO_THURSDAY, [
    'sunday',
    'monday',
    'tuesday',
    'wednesday',
    'thursday',
  ]);
  assert.equal(
    validateWeeklySlotInput({
      classId: 1,
      subjectId: 10,
      dayOfWeek: 'thursday',
      periodNumber: 3,
    }),
    null
  );
  const cfg = buildDefaultWeeklyConfig({
    academicYearId: 1,
    classId: 2,
    sectionId: 5,
  });
  assert.equal(cfg.formNumber, '1');
});

test('exam schedule instructions resolution, Firestore-safe IDs, and 4-column notes formatting', () => {
  const defaultId = buildExamScheduleConfigId(1, null);
  const specificId = buildExamScheduleConfigId(1, 'امتحان الشهر الأول');
  assert.equal(defaultId, 'excfg_y1_default');
  assert.match(specificId, /^[a-zA-Z0-9_-]+$/);
  assert.equal(normalizeExamInstructionsScopeKey('عام'), 'default');

  const configs: ExamScheduleConfig[] = [
    {
      id: defaultId,
      academicYearId: 1,
      scopeKey: 'default',
      examTitle: null,
      instructions: 'الحضور قبل ربع ساعة بالزي المدرسي.',
      updatedBy: 'manager',
      updatedAt: '2026-12-06T00:00:00Z',
    },
    {
      id: specificId,
      academicYearId: 1,
      scopeKey: normalizeExamInstructionsScopeKey('امتحان الشهر الأول'),
      examTitle: 'امتحان الشهر الأول',
      instructions: 'يمنع إدخال الآلة الحاسبة في امتحان الشهر الأول.',
      updatedBy: 'manager',
      updatedAt: '2026-12-06T00:05:00Z',
    },
  ];

  assert.equal(
    resolveExamInstructions(configs, 1, 'امتحان الشهر الأول'),
    'يمنع إدخال الآلة الحاسبة في امتحان الشهر الأول.'
  );
  assert.equal(
    resolveExamInstructions(configs, 1, 'نصف السنة'),
    'الحضور قبل ربع ساعة بالزي المدرسي.'
  );
  assert.equal(resolveExamInstructions(configs, 2, 'نصف السنة'), '');

  assert.equal(
    formatExamScheduleNotesCell({
      status: 'postponed',
      postponementReason: 'عطلة رسمية',
      room: '1',
      notes: 'يرجى المراجعة',
    }),
    'مؤجل (عطلة رسمية) — قاعة 1 — يرجى المراجعة'
  );
  assert.equal(
    formatExamScheduleNotesCell({
      status: 'scheduled',
      postponementReason: null,
      room: '',
      notes: '',
    }),
    ''
  );
});

test('exam material (syllabus) rules enforce admin-only editing, clean normalization, and 2-column sorted sheet rows', () => {
  assert.equal(canEditExamMaterial('owner'), true);
  assert.equal(canEditExamMaterial('supervisor'), true);
  assert.equal(canEditExamMaterial('teacher'), false);
  assert.equal(canEditExamMaterial('student'), false);
  assert.equal(canEditExamMaterial(null), false);

  assert.equal(normalizeExamMaterialInput('  الفصل الأول والفصل الثاني  '), 'الفصل الأول والفصل الثاني');
  assert.equal(normalizeExamMaterialInput(null), '');
  assert.equal(normalizeExamMaterialInput('أ'.repeat(600)).length, 500);

  const rows = buildExamMaterialSheetRows([
    {
      id: 'ex_2',
      academicYearId: 1,
      examType: 'monthly',
      examTitle: 'امتحان الشهر الأول',
      classId: 1,
      className: 'الرابع العلمي',
      sectionId: 1,
      sectionName: 'أ',
      subjectId: 2,
      subjectName: 'الرياضيات',
      examDate: '2026-12-12',
      startTime: '08:30',
      endTime: '10:00',
      status: 'scheduled',
      isPublished: true,
      examMaterial: '  الفصل الأول والفصل الثاني  ',
      updatedBy: 'admin',
      createdAt: '2026-12-01T00:00:00Z',
      updatedAt: '2026-12-01T00:00:00Z',
    },
    {
      id: 'ex_1',
      academicYearId: 1,
      examType: 'monthly',
      examTitle: 'امتحان الشهر الأول',
      classId: 1,
      className: 'الرابع العلمي',
      sectionId: 1,
      sectionName: 'أ',
      subjectId: 1,
      subjectName: 'اللغة العربية — القواعد',
      examDate: '2026-12-10',
      startTime: '08:30',
      endTime: '10:00',
      status: 'scheduled',
      isPublished: true,
      examMaterial: '',
      updatedBy: 'admin',
      createdAt: '2026-12-01T00:00:00Z',
      updatedAt: '2026-12-01T00:00:00Z',
    },
  ]);

  assert.equal(rows.length, 2);
  assert.equal(rows[0].subjectName, 'اللغة العربية — القواعد');
  assert.equal(rows[0].hasDefinedMaterial, false);
  assert.equal(rows[0].examMaterial, '');
  assert.equal(rows[1].subjectName, 'الرياضيات');
  assert.equal(rows[1].hasDefinedMaterial, true);
  assert.equal(rows[1].examMaterial, 'الفصل الأول والفصل الثاني');
});

function assertNoUndefinedOrNestedArrays(val: unknown, path = 'root'): void {
  assert.notEqual(val, undefined, `Expected no undefined at ${path}`);
  if (Array.isArray(val)) {
    for (let i = 0; i < val.length; i += 1) {
      assert.equal(Array.isArray(val[i]), false, `Nested array found at ${path}[${i}]`);
      assertNoUndefinedOrNestedArrays(val[i], `${path}[${i}]`);
    }
    return;
  }
  if (val && typeof val === 'object') {
    for (const [k, v] of Object.entries(val)) {
      assertNoUndefinedOrNestedArrays(v, `${path}.${k}`);
    }
  }
}

test('dynamic deterministic exam IDs distinguish all days/classes/sections and Firestore serializers eliminate undefined/nested arrays', () => {
  const idClass4SecA = buildExamScheduleEntryId({
    academicYearId: 1,
    examId: 10,
    examTitle: 'نصف السنة',
    classId: 4,
    sectionId: 1,
    subjectId: 2,
    subdivisionKey: null,
  });
  const idClass5SecB = buildExamScheduleEntryId({
    academicYearId: 1,
    examId: 10,
    examTitle: 'نصف السنة',
    classId: 5,
    sectionId: 2,
    subjectId: 2,
    subdivisionKey: null,
  });
  const idCustomSubdiv = buildExamScheduleEntryId({
    academicYearId: 1,
    examId: null,
    examTitle: 'امتحان الشهر الثاني',
    classId: 6,
    sectionId: null,
    subjectId: 2,
    subdivisionKey: 'grammar',
  });
  const idDuplicateRow = buildExamScheduleEntryId({
    academicYearId: 1,
    examId: 10,
    examTitle: 'نصف السنة',
    classId: 4,
    sectionId: 1,
    subjectId: 2,
    duplicateIndex: 1,
  });

  assert.notEqual(idClass4SecA, idClass5SecB);
  assert.notEqual(idClass4SecA, idDuplicateRow);
  assert.match(idClass4SecA, /^[a-zA-Z0-9_-]+$/);
  assert.match(idCustomSubdiv, /^[a-zA-Z0-9_-]+$/);

  // Weekly Thursday / Tuesday / Class 5 Section B payload sanitization
  const cleanWeekly = prepareWeeklyScheduleForFirestore({
    id: 'w_y1_c5_s2_thu_p4',
    academicYearId: 1,
    classId: 5,
    className: 'الخامس العلمي',
    sectionId: 2,
    sectionName: 'ب',
    dayOfWeek: 'thursday',
    periodNumber: 4,
    startTime: '',
    endTime: '',
    subjectId: 15,
    subjectName: 'الكيمياء',
    teacherUsername: '',
    teacherName: '',
    isPublished: true,
    updatedBy: 'admin',
    createdAt: '2026-12-12T00:00:00Z',
    updatedAt: '2026-12-12T00:00:00Z',
  });
  assertNoUndefinedOrNestedArrays(cleanWeekly, 'weekly');
  assert.equal(cleanWeekly.dayOfWeek, 'thursday');
  assert.equal(cleanWeekly.sectionId, 2);

  const cleanWeeklyCfg = prepareWeeklyScheduleConfigForFirestore({
    id: 'wcfg_y1_c5_s2',
    academicYearId: 1,
    classId: 5,
    sectionId: 2,
    shift: 'morning',
    shiftStartTime: '08:00',
    lessonDurationMinutes: 45,
    breakDurationMinutes: 5,
    lessonsCount: 7,
    formNumber: '5',
    updatedBy: 'admin',
    updatedAt: '2026-12-12T00:00:00Z',
  });
  assertNoUndefinedOrNestedArrays(cleanWeeklyCfg, 'weeklyCfg');

  const cleanExam = prepareExamScheduleForFirestore({
    id: idClass5SecB,
    academicYearId: 1,
    examType: 'midyear',
    examTitle: 'امتحان نصف السنة',
    classId: 5,
    className: 'الخامس العلمي',
    sectionId: 2,
    sectionName: 'ب',
    subjectId: 2,
    subjectName: 'اللغة العربية',
    examDate: '2026-12-20',
    startTime: '',
    endTime: '',
    status: 'scheduled',
    isPublished: true,
    updatedBy: 'admin',
    createdAt: '2026-12-12T00:00:00Z',
    updatedAt: '2026-12-12T00:00:00Z',
  });
  assertNoUndefinedOrNestedArrays(cleanExam, 'exam');

  const cleanExamCfg = prepareExamScheduleConfigForFirestore({
    id: 'excfg_y1_default',
    academicYearId: 1,
    scopeKey: 'default',
    examTitle: null,
    instructions: 'الحضور قبل الامتحان بنصف ساعة',
    updatedBy: 'admin',
    updatedAt: '2026-12-12T00:00:00Z',
  });
  assertNoUndefinedOrNestedArrays(cleanExamCfg, 'examCfg');

  const cleanRev = prepareScheduleRevisionForFirestore({
    id: 'rev_1',
    academicYearId: 1,
    scheduleKind: 'weekly',
    action: 'created',
    entityId: 'w_y1_c5_s2_thu_p4',
    classId: 5,
    className: 'الخامس العلمي',
    sectionId: 2,
    sectionName: 'ب',
    summary: 'إضافة حصة يوم الخميس',
    actorUsername: 'admin',
    actorName: 'المدير',
    createdAt: '2026-12-12T00:00:00Z',
  });
  assertNoUndefinedOrNestedArrays(cleanRev, 'revision');
});

test('resolveTeacherAssignedScopes expands null sections, deduplicates scopes, and merges assigned subjects', () => {
  const scopes = resolveTeacherAssignedScopes({
    classes: [
      { id: 4, name: 'الرابع العلمي' },
      { id: 5, name: 'الخامس العلمي' },
    ],
    sections: [
      { id: 10, classId: 4, name: 'أ' },
      { id: 11, classId: 4, name: 'ب' },
      { id: 20, classId: 5, name: 'أ' },
    ],
    subjects: [
      { id: 1, name: 'اللغة العربية' },
      { id: 2, name: 'الرياضيات' },
    ],
    assignments: [
      { classId: 4, sectionId: null, subjectId: 1, className: 'الرابع العلمي', subjectName: 'اللغة العربية' },
      { classId: 4, sectionId: 10, subjectId: 2, className: 'الرابع العلمي', sectionName: 'أ', subjectName: 'الرياضيات' },
      { classId: 5, sectionId: 20, subjectId: 1, className: 'الخامس العلمي', sectionName: 'أ', subjectName: 'اللغة العربية' },
    ],
  });

  assert.equal(scopes.length, 3);
  assert.deepEqual(
    scopes.map((s) => s.key),
    ['4_10', '4_11', '5_20']
  );
  assert.deepEqual(scopes[0].subjectIds, [1, 2]);
  assert.deepEqual(scopes[1].subjectIds, [1]);
  assert.deepEqual(scopes[2].subjectNames, ['اللغة العربية']);
});

test('isTeacherAssignedSubjectForScope matches by username, subjectId, normalized name, and monthly subdivision base', () => {
  const scope = {
    subjectIds: [2],
    subjectNames: ['اللغة العربية'],
  };

  assert.equal(
    isTeacherAssignedSubjectForScope({ subjectId: 2, subjectName: 'الرياضيات' }, scope, 'ali'),
    true
  );
  assert.equal(
    isTeacherAssignedSubjectForScope({ subjectId: 99, subjectName: 'اللغه العربيه / القواعد' }, scope, 'ali'),
    true
  );
  assert.equal(
    isTeacherAssignedSubjectForScope({ subjectId: 99, subjectName: 'الفيزياء', teacherUsername: 'ali' }, scope, 'ali'),
    true
  );
  assert.equal(
    isTeacherAssignedSubjectForScope({ subjectId: 77, subjectName: 'الكيمياء', teacherUsername: 'other' }, scope, 'ali'),
    false
  );
});





