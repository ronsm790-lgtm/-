import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeControlScopeStats,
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

  // Same class stays unchanged
  const sameClass = resolveSubjectForStudentClass({
    subjects,
    classes,
    selectedSubjectId: 10,
    studentClassId: 1,
  });
  assert.equal(sameClass.subject?.id, 10);
  assert.equal(sameClass.switchedByClassMismatch, false);

  // Scanned Grade 6 student while Grade 4 Mathematics was selected -> maps to Grade 6 Mathematics (20)
  const crossClass = resolveSubjectForStudentClass({
    subjects,
    classes,
    selectedSubjectId: 10,
    studentClassId: 2,
  });
  assert.equal(crossClass.subject?.id, 20);
  assert.equal(crossClass.switchedByClassMismatch, true);

  // Grade 6 Computer selected -> excluded for Grade 6 ministerial, falls back to Mathematics (20)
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
