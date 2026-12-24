import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildPublicAttendanceReport,
  computeStudentAttendanceSummary,
  formatAbsenceDurationArabic,
  getArabicDayName,
  parseAttendanceDate,
  parseAttendanceToken,
  resolveStrictAttendanceScope,
  validateAttendanceImportRows,
  validateDirectAttendanceImportRows,
} from './attendanceRules.ts';
import type { AttendanceConfig, AttendanceRawRow, Student } from '../types/school.ts';

const baseConfig: AttendanceConfig = {
  academicYearId: 1,
  lessonsPerDay: 6,
  absentLessonsToFullDay: 4,
  warning1Days: 7,
  warning2Days: 14,
  warning3Days: 21,
};

const sampleStudent: Student = {
  id: 10,
  academicYearId: 1,
  fullName: 'حيدر علي حسين الكعبي',
  inquiryCode: '2026101',
  classId: 6,
  sectionId: 1,
  className: 'السادس العلمي',
  sectionName: 'أ',
  isActive: true,
  notes: '',
  createdAt: '',
  updatedAt: '',
};

test('getArabicDayName and parseAttendanceDate resolve Arabic weekdays & Excel dates accurately', () => {
  assert.equal(getArabicDayName('2026-11-23'), 'الاثنين');
  assert.equal(getArabicDayName('2026-11-22'), 'الأحد');
  assert.equal(parseAttendanceDate('23/11/2026'), '2026-11-23');
  assert.equal(parseAttendanceDate('٢٠٢٦-١١-٢٣'), '2026-11-23');
  assert.equal(parseAttendanceDate('2026-99-99'), null);
});

test('computeStudentAttendanceSummary converts partial absent lessons and excludes leaves from absence counts', () => {
  const rows: AttendanceRawRow[] = [
    // Day 1: 4 absent lessons -> 1 full day (>= 4 threshold)
    ...[1, 2, 3, 4].map((lessonNumber) => ({
      academicYearId: 1,
      studentId: 10,
      date: '2026-11-01',
      lessonNumber,
      status: 'absent' as const,
      reason: lessonNumber === 4 ? 'هروب' : '',
      notes: '',
      publishStatus: 'published' as const,
    })),
    // Day 2: 2 absent lessons (partial)
    ...[2, 3].map((lessonNumber) => ({
      academicYearId: 1,
      studentId: 10,
      date: '2026-11-02',
      lessonNumber,
      status: 'absent' as const,
      reason: 'طرد',
      notes: '',
      publishStatus: 'published' as const,
    })),
    // Day 3: 3 absent lessons (partial -> partial sum = 2 + 3 = 5 => +1 converted day & 1 remaining lesson)
    ...[1, 2, 3].map((lessonNumber) => ({
      academicYearId: 1,
      studentId: 10,
      date: '2026-11-03',
      lessonNumber,
      status: 'absent' as const,
      reason: '',
      notes: '',
      publishStatus: 'draft' as const,
    })),
    // Day 4: Full day leave (6 lessons leave -> must NOT count toward absence!)
    ...[1, 2, 3, 4, 5, 6].map((lessonNumber) => ({
      academicYearId: 1,
      studentId: 10,
      date: '2026-11-04',
      lessonNumber,
      status: 'leave' as const,
      reason: 'إجازة مرضية',
      notes: '',
      publishStatus: 'published' as const,
    })),
  ];

  const summary = computeStudentAttendanceSummary(sampleStudent, rows, baseConfig);
  assert.equal(summary.fullAbsentDays, 1);
  assert.equal(summary.convertedDaysFromLessons, 1);
  assert.equal(summary.effectiveAbsentDays, 2);
  assert.equal(summary.remainingAbsentLessons, 1);
  assert.equal(summary.totalRawAbsentLessons, 9);
  assert.equal(summary.leaveDaysCount, 1);
  assert.equal(summary.totalLeaveLessons, 6);
  assert.equal(summary.warningLevel, 'none');
  assert.equal(summary.publishStatus, 'mixed');
});

test('computeStudentAttendanceSummary triggers Warning 1, Warning 2, and Final Warning at 7/14/21 days', () => {
  const mkDay = (date: string) =>
    [1, 2, 3, 4, 5, 6].map((lessonNumber) => ({
      academicYearId: 1,
      studentId: 10,
      date,
      lessonNumber,
      status: 'absent' as const,
      reason: '',
      notes: '',
      publishStatus: 'published' as const,
    }));

  const days = (count: number) =>
    Array.from({ length: count }, (_, i) => mkDay(`2026-10-${String(i + 1).padStart(2, '0')}`)).flat();

  const s0 = computeStudentAttendanceSummary(sampleStudent, days(6), baseConfig);
  assert.equal(s0.effectiveAbsentDays, 6);
  assert.equal(s0.warningLevel, 'none');

  const s1 = computeStudentAttendanceSummary(sampleStudent, days(7), baseConfig);
  assert.equal(s1.effectiveAbsentDays, 7);
  assert.equal(s1.warningLevel, 'warning1');

  const s2 = computeStudentAttendanceSummary(sampleStudent, days(14), baseConfig);
  assert.equal(s2.effectiveAbsentDays, 14);
  assert.equal(s2.warningLevel, 'warning2');

  const s3 = computeStudentAttendanceSummary(sampleStudent, days(21), baseConfig);
  assert.equal(s3.effectiveAbsentDays, 21);
  assert.equal(s3.warningLevel, 'warning3');
  assert.equal(s3.warningLabel, 'إنذار ثالث نهائي (21+ يوم)');
});

test('parseAttendanceToken & validateAttendanceImportRows parse غ, غياب, إجازة, هروب, طرد and leave blanks as present', () => {
  assert.deepEqual(parseAttendanceToken('غ'), { valid: true, status: 'absent', reason: '' });
  assert.deepEqual(parseAttendanceToken('غياب'), { valid: true, status: 'absent', reason: '' });
  assert.deepEqual(parseAttendanceToken('غ - هروب'), { valid: true, status: 'absent', reason: 'هروب' });
  assert.deepEqual(parseAttendanceToken('طرد'), { valid: true, status: 'absent', reason: 'طرد' });
  assert.deepEqual(parseAttendanceToken('إجازة مرضية'), { valid: true, status: 'leave', reason: 'إجازة مرضية' });
  assert.deepEqual(parseAttendanceToken(''), { valid: true, status: 'present', reason: '' });

  const preview = validateAttendanceImportRows(
    [
      {
        'رقم الهوية الوطنية': '2026101',
        'اسم الطالب': 'حيدر علي حسين الكعبي',
        'التاريخ': '2026-11-23',
        'الدرس 1': 'غ',
        'الدرس 2': 'هروب',
        'الدرس 3': '',
        'الدرس 4': 'إجازة',
        'الدرس 5': '',
        'الدرس 6': '',
        'السبب': 'خروج مبكر',
      },
    ],
    [sampleStudent],
    baseConfig
  );

  assert.equal(preview.rows.length, 1);
  assert.equal(preview.rows[0].valid, true);
  assert.equal(preview.rows[0].normalized?.dayName, 'الاثنين');
  assert.equal(preview.rows[0].normalized?.lessons[0].status, 'absent');
  assert.equal(preview.rows[0].normalized?.lessons[0].reason, 'خروج مبكر');
  assert.equal(preview.rows[0].normalized?.lessons[1].reason, 'هروب');
  assert.equal(preview.rows[0].normalized?.lessons[2].status, 'present');
  assert.equal(preview.rows[0].normalized?.lessons[3].status, 'leave');
});

test('computeStudentAttendanceSummary handles direct days/lessons & distinguishes partial lessons from full days', () => {
  // User example 1: 6 full days + 42 partial lessons (4 lessons = 1 day) => 16 يوماً و درسان
  const directOnly = computeStudentAttendanceSummary(
    sampleStudent,
    [],
    baseConfig,
    {
      academicYearId: 1,
      studentId: 10,
      fullAbsentDays: 6,
      absentLessons: 42,
      leaveDays: 2,
      notes: 'مجموع الفصل الأول',
      publishStatus: 'published',
    }
  );
  assert.equal(directOnly.fullAbsentDays, 6);
  assert.equal(directOnly.partialAbsentLessonsTotal, 42);
  assert.equal(directOnly.convertedDaysFromLessons, 10);
  assert.equal(directOnly.effectiveAbsentDays, 16);
  assert.equal(directOnly.remainingAbsentLessons, 2);
  assert.equal(directOnly.leaveDaysCount, 2);
  assert.equal(directOnly.hasDirectRecord, true);
  assert.equal(directOnly.publishStatus, 'published');
  assert.equal(directOnly.warningLevel, 'warning2');
  assert.equal(directOnly.warningLabel, 'إنذار ثانٍ (14+ يوم)');
  assert.equal(
    formatAbsenceDurationArabic(directOnly.effectiveAbsentDays, directOnly.remainingAbsentLessons),
    '16 يوماً و درسان'
  );

  // User example 2: 40 partial lessons without full-day absence => 10 days, partialAbsentLessonsTotal = 40
  const fortyLessons = computeStudentAttendanceSummary(
    sampleStudent,
    [],
    baseConfig,
    {
      academicYearId: 1,
      studentId: 10,
      fullAbsentDays: 0,
      absentLessons: 40,
      leaveDays: 0,
      notes: '',
      publishStatus: 'draft',
    }
  );
  assert.equal(fortyLessons.effectiveAbsentDays, 10);
  assert.equal(fortyLessons.remainingAbsentLessons, 0);
  assert.equal(fortyLessons.partialAbsentLessonsTotal, 40);
  assert.equal(fortyLessons.publishStatus, 'draft');

  // Combined daily (1 full day of 6 lessons + 2 partial lessons) + direct (5 full days + 38 partial lessons)
  // => fullAbsentDays = 6, partialAbsentLessonsTotal = 40 (the 6 lessons of the full day do NOT inflate partial lessons!)
  const dailyRows: AttendanceRawRow[] = [
    ...[1, 2, 3, 4, 5, 6].map((lessonNumber) => ({
      academicYearId: 1,
      studentId: 10,
      date: '2026-11-10',
      lessonNumber,
      status: 'absent' as const,
      reason: '',
      notes: '',
      publishStatus: 'published' as const,
    })),
    ...[2, 5].map((lessonNumber) => ({
      academicYearId: 1,
      studentId: 10,
      date: '2026-11-11',
      lessonNumber,
      status: 'absent' as const,
      reason: 'هروب',
      notes: '',
      publishStatus: 'published' as const,
    })),
  ];
  const combined = computeStudentAttendanceSummary(sampleStudent, dailyRows, baseConfig, {
    academicYearId: 1,
    studentId: 10,
    fullAbsentDays: 5,
    absentLessons: 38,
    leaveDays: 1,
    notes: 'رصيد سابق',
    publishStatus: 'draft',
  });
  assert.equal(combined.dailyFullAbsentDays, 1);
  assert.equal(combined.dailyPartialAbsentLessons, 2);
  assert.equal(combined.fullAbsentDays, 6);
  assert.equal(combined.partialAbsentLessonsTotal, 40);
  assert.equal(combined.effectiveAbsentDays, 16);
  assert.equal(combined.remainingAbsentLessons, 0);
  assert.equal(combined.publishStatus, 'mixed');
});

test('validateDirectAttendanceImportRows parses direct days/lessons & validates inputs', () => {
  const res = validateDirectAttendanceImportRows(
    [
      {
        'رقم الهوية الوطنية': '٢٠٢٦١٠١',
        'اسم الطالب': 'حيدر علي حسين الكعبي',
        'أيام الغياب الكاملة': '٦',
        'دروس الغياب (دون يوم كامل)': '٤٢',
        'أيام الإجازة': '',
        'السبب / ملاحظات': 'غيابات سابقة',
      },
      {
        'رقم الهوية الوطنية': '2026101',
        'أيام الغياب الكاملة': '-3',
        'دروس الغياب': '5',
      },
    ],
    [sampleStudent]
  );

  assert.equal(res.rows.length, 2);
  assert.equal(res.rows[0].valid, true);
  assert.deepEqual(res.rows[0].normalized, {
    studentId: 10,
    inquiryCode: '2026101',
    fullName: 'حيدر علي حسين الكعبي',
    fullAbsentDays: 6,
    absentLessons: 42,
    leaveDays: 0,
    notes: 'غيابات سابقة',
  });
  assert.equal(res.rows[1].valid, false);
});

test('buildPublicAttendanceReport produces complete PublicAttendanceReport for both student portal and admin view', () => {
  const summary = computeStudentAttendanceSummary(sampleStudent, [], baseConfig, {
    academicYearId: 1,
    studentId: 10,
    fullAbsentDays: 3,
    absentLessons: 5,
    leaveDays: 1,
    notes: 'تأخر متكرر',
    publishStatus: 'published',
  });

  const report = buildPublicAttendanceReport({
    settings: {
      schoolName: 'إعدادية المنتظر للبنين',
      republicHeader: 'جمهورية العراق',
      ministryHeader: 'وزارة التربية',
      directorate: 'المديرية العامة لتربية واسط',
      footerText: 'التوثيق الرسمي',
      emblemUrl: '/logo.png',
    },
    academicYear: '2026-2027',
    student: sampleStudent,
    config: baseConfig,
    summary,
  });

  assert.equal(report.schoolName, 'إعدادية المنتظر للبنين');
  assert.equal(report.academicYear, '2026-2027');
  assert.equal(report.student.fullName, 'حيدر علي حسين الكعبي');
  assert.equal(report.student.inquiryCode, '2026101');
  assert.equal(report.student.className, 'السادس العلمي');
  assert.equal(report.student.sectionName, 'أ');
  assert.equal(report.summary.effectiveAbsentDays, 4);
  assert.equal(report.summary.remainingAbsentLessons, 1);
  assert.equal(report.config.warning1Days, 7);
});

test('resolveStrictAttendanceScope always enforces concrete class and section with no all-scope fallback', () => {
  const classes = [{ id: 4 }, { id: 5 }, { id: 6 }];
  const sections = [
    { id: 41, classId: 4 },
    { id: 42, classId: 4 },
    { id: 51, classId: 5 },
  ];

  // Empty / 'all' snaps strictly to first class and first section
  assert.deepEqual(resolveStrictAttendanceScope(classes, sections, '', 'all'), {
    classId: '4',
    sectionId: '41',
    hasValidScope: true,
  });

  // Valid class + section preserved as-is
  assert.deepEqual(resolveStrictAttendanceScope(classes, sections, '4', '42'), {
    classId: '4',
    sectionId: '42',
    hasValidScope: true,
  });

  // Changing class resets mismatched section to the new class's first section
  assert.deepEqual(resolveStrictAttendanceScope(classes, sections, '5', '42'), {
    classId: '5',
    sectionId: '51',
    hasValidScope: true,
  });

  // Class with zero sections yields hasValidScope: false (never falls back to all)
  assert.deepEqual(resolveStrictAttendanceScope(classes, sections, '6', 'all'), {
    classId: '6',
    sectionId: '',
    hasValidScope: false,
  });

  // No classes at all yields empty invalid scope
  assert.deepEqual(resolveStrictAttendanceScope([], sections, '', ''), {
    classId: '',
    sectionId: '',
    hasValidScope: false,
  });
});
