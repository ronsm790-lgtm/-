import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildUnifiedControlClassRows,
  computeControlScopeStats,
  filterControlExams,
  isControlAllowedExamName,
  normalizeControlScoreInput,
  resolveSubjectForStudentClass,
  shouldAcceptCameraScan,
} from './controlRules.ts';
import type { SchoolClass, Subject } from '../types/school.ts';

test('shouldAcceptCameraScan locks camera once a student booklet is open awaiting explicit Save', () => {
  assert.equal(
    shouldAcceptCameraScan({
      hasLockedStudent: true,
      isResolving: false,
      isSaving: false,
      lastScanAt: 0,
      now: 5000,
    }),
    false
  );
  assert.equal(
    shouldAcceptCameraScan({
      hasLockedStudent: false,
      isResolving: true,
      isSaving: false,
      lastScanAt: 0,
      now: 5000,
    }),
    false
  );
  assert.equal(
    shouldAcceptCameraScan({
      hasLockedStudent: false,
      isResolving: false,
      isSaving: false,
      lastScanAt: 4000,
      now: 5000,
    }),
    false
  );
  assert.equal(
    shouldAcceptCameraScan({
      hasLockedStudent: false,
      isResolving: false,
      isSaving: false,
      lastScanAt: 1000,
      now: 3000,
    }),
    true
  );
});

test('normalizeControlScoreInput handles Arabic-Indic digits and decimal separators cleanly', () => {
  assert.equal(normalizeControlScoreInput('٨٧'), '87');
  assert.equal(normalizeControlScoreInput(' ٩٢٫٥ '), '92.5');
  assert.equal(normalizeControlScoreInput('75,5'), '75.5');
});

test('resolveSubjectForStudentClass auto-maps matching subject name across classes and excludes Grade 6 Computer', () => {
  const classes: SchoolClass[] = [
    { id: 1, name: 'الرابع العلمي', displayOrder: 1, isMinisterial: false, createdAt: '' },
    { id: 2, name: 'السادس العلمي', displayOrder: 2, isMinisterial: true, createdAt: '' },
  ];
  const subjects: Subject[] = [
    { id: 10, academicYearId: 1, classId: 1, sectionId: null, name: 'الرياضيات', maxScore: 100, displayOrder: 1, isActive: true },
    { id: 11, academicYearId: 1, classId: 1, sectionId: null, name: 'الحاسوب', maxScore: 100, displayOrder: 2, isActive: true },
    { id: 20, academicYearId: 1, classId: 2, sectionId: null, name: 'الرياضيات', maxScore: 100, displayOrder: 1, isActive: true },
    { id: 21, academicYearId: 1, classId: 2, sectionId: null, name: 'الحاسوب', maxScore: 100, displayOrder: 2, isActive: true },
  ];

  const sameClass = resolveSubjectForStudentClass({
    subjects,
    classes,
    selectedSubjectId: 10,
    studentClassId: 1,
  });
  assert.equal(sameClass.subject?.id, 10);
  assert.equal(sameClass.switchedByClassMismatch, false);

  const crossClass = resolveSubjectForStudentClass({
    subjects,
    classes,
    selectedSubjectId: 10,
    studentClassId: 2,
  });
  assert.equal(crossClass.subject?.id, 20);
  assert.equal(crossClass.switchedByClassMismatch, true);

  const excludedComputer = resolveSubjectForStudentClass({
    subjects,
    classes,
    selectedSubjectId: 21,
    studentClassId: 2,
  });
  assert.equal(excludedComputer.subject?.id, 20);
  assert.equal(excludedComputer.switchedByClassMismatch, true);
});

test('computeControlScopeStats counts ready, published, draft, and ungraded accurately', () => {
  const stats = computeControlScopeStats(5, [
    { studentId: 1, score: 88, status: 'ready' },
    { studentId: 2, score: 95, status: 'published' },
    { studentId: 3, score: 70, status: 'draft' },
    { studentId: 4, score: null, status: 'draft' },
  ]);
  assert.deepEqual(stats, {
    totalStudents: 5,
    readyCount: 1,
    publishedCount: 1,
    draftCount: 1,
    ungradedCount: 2,
  });
});

test('isControlAllowedExamName & filterControlExams strictly allow midyear and final exams only', () => {
  assert.equal(isControlAllowedExamName('نصف السنة'), true);
  assert.equal(isControlAllowedExamName('امتحان نصف السنة'), true);
  assert.equal(isControlAllowedExamName('الامتحان النهائي'), true);
  assert.equal(isControlAllowedExamName('الامتحانات النهائية'), true);
  assert.equal(isControlAllowedExamName('امتحان نهاية السنة'), true);

  assert.equal(isControlAllowedExamName('الشهر الأول ف1'), false);
  assert.equal(isControlAllowedExamName('الشهر الثاني ف2'), false);
  assert.equal(isControlAllowedExamName('سعي الفصل الأول'), false);
  assert.equal(isControlAllowedExamName('السعي السنوي'), false);
  assert.equal(isControlAllowedExamName('الدرجة النهائية'), false);

  const filtered = filterControlExams([
    { name: 'الشهر الأول ف1' },
    { name: 'نصف السنة' },
    { name: 'سعي الفصل الثاني' },
    { name: 'الامتحان النهائي' },
    { name: 'الدرجة النهائية' },
  ]);
  assert.deepEqual(
    filtered.map((e) => e.name),
    ['نصف السنة', 'الامتحان النهائي']
  );
});

test('buildUnifiedControlClassRows preserves alphabetical student order across graded and ungraded students', () => {
  const students = [
    { studentId: 3, fullName: 'يوسف كريم', inquiryCode: '300', classId: 1, className: 'الرابع العلمي', sectionId: 1, sectionName: 'أ' },
    { studentId: 1, fullName: 'أحمد علي', inquiryCode: '100', classId: 1, className: 'الرابع العلمي', sectionId: 1, sectionName: 'أ' },
    { studentId: 2, fullName: 'حسين محمد', inquiryCode: '200', classId: 1, className: 'الرابع العلمي', sectionId: 1, sectionName: 'أ' },
  ];
  const grades = [
    { studentId: 3, subjectId: 10, score: 91, status: 'published' as const },
    { studentId: 1, subjectId: 10, score: 78, status: 'ready' as const },
    { studentId: 1, subjectId: 11, score: 84, status: 'ready' as const },
  ];

  const result = buildUnifiedControlClassRows(students, grades, [{ id: 10 }, { id: 11 }]);
  assert.deepEqual(
    result.rows.map((r) => r.student.fullName),
    ['أحمد علي', 'حسين محمد', 'يوسف كريم']
  );
  // حسين محمد has neither subject entered -> both undefined (empty alert cells) while staying in middle
  assert.equal(result.rows[1].gradesBySubjectId[10], undefined);
  assert.equal(result.rows[1].gradesBySubjectId[11], undefined);
  assert.equal(result.rows[0].gradesBySubjectId[10]?.score, 78);
  assert.equal(result.rows[2].gradesBySubjectId[10]?.score, 91);
  assert.equal(result.gradedCells, 3);
  assert.equal(result.ungradedCells, 3);
  assert.equal(result.readyCount, 2);
  assert.equal(result.publishedCount, 1);
  assert.equal(result.draftCount, 0);
});
