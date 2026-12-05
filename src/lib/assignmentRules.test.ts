import test from 'node:test';
import assert from 'node:assert/strict';
import {
  deduplicateTeacherAssignments,
  expandMultiClassSubjectSectionAssignments,
  expandMultiSubjectSectionAssignments,
  normalizeTeacherPermissions,
  summarizeTeacherAssignments,
  teacherHasAssignmentScope,
} from './assignmentRules.ts';

test('deduplicating and expanding multi-subject & multi-section teacher assignments works cleanly', () => {
  const expanded = expandMultiSubjectSectionAssignments({
    classId: 1,
    subjectIds: [10, 11],
    sectionIds: [1, 2],
    classes: [{ id: 1, name: 'الرابع العلمي', displayOrder: 1, isMinisterial: false, createdAt: '' }],
    sections: [
      { id: 1, academicYearId: 1, classId: 1, name: 'أ', isActive: true, createdAt: '' },
      { id: 2, academicYearId: 1, classId: 1, name: 'ب', isActive: true, createdAt: '' },
    ],
    subjects: [
      { id: 10, academicYearId: 1, name: 'الرياضيات', maxScore: 100, displayOrder: 1, classId: 1, sectionId: null, isActive: true },
      { id: 11, academicYearId: 1, name: 'الفيزياء', maxScore: 100, displayOrder: 2, classId: 1, sectionId: null, isActive: true },
    ],
  });

  assert.equal(expanded.length, 4);

  const mergedWithWholeClass = deduplicateTeacherAssignments([
    ...expanded,
    { classId: 1, subjectId: 10, sectionId: null, className: 'الرابع العلمي', subjectName: 'الرياضيات', sectionName: null },
  ]);

  // Subject 10 should collapse to 1 whole-class entry, leaving 1 + 2 = 3 total entries
  assert.equal(mergedWithWholeClass.length, 3);
  assert.equal(
    teacherHasAssignmentScope(mergedWithWholeClass, { classId: 1, subjectId: 10, sectionId: 99 }),
    true
  );
  assert.equal(
    teacherHasAssignmentScope(mergedWithWholeClass, { classId: 1, subjectId: 11, sectionId: 2 }),
    true
  );
  assert.equal(
    teacherHasAssignmentScope(mergedWithWholeClass, { classId: 1, subjectId: 11, sectionId: 3 }),
    false
  );

  const summary = summarizeTeacherAssignments(mergedWithWholeClass, [], [], []);
  assert.equal(summary.subjectCount, 2);
  assert.equal(summary.classCount, 1);
});

test('expandMultiClassSubjectSectionAssignments expands across multiple classes, subjects, and sections accurately', () => {
  const classes = [
    { id: 1, name: 'الرابع العلمي', displayOrder: 1, isMinisterial: false, createdAt: '' },
    { id: 2, name: 'الخامس العلمي', displayOrder: 2, isMinisterial: false, createdAt: '' },
  ];
  const sections = [
    { id: 101, academicYearId: 1, classId: 1, name: 'أ', isActive: true, createdAt: '' },
    { id: 102, academicYearId: 1, classId: 1, name: 'ب', isActive: true, createdAt: '' },
    { id: 201, academicYearId: 1, classId: 2, name: 'أ', isActive: true, createdAt: '' },
  ];
  const subjects = [
    { id: 10, academicYearId: 1, name: 'الفيزياء', maxScore: 100, displayOrder: 1, classId: 1, sectionId: null, isActive: true },
    { id: 20, academicYearId: 1, name: 'الفيزياء', maxScore: 100, displayOrder: 1, classId: 2, sectionId: null, isActive: true },
    { id: 99, academicYearId: 1, name: 'الإسلامية', maxScore: 100, displayOrder: 2, classId: null, sectionId: null, isActive: true },
  ];

  const expanded = expandMultiClassSubjectSectionAssignments({
    classIds: [1, 2],
    subjectIds: [10, 20, 99],
    sectionIds: [101, 201],
    classes,
    sections,
    subjects,
  });

  // Class 1: 2 matching subjects (10, 99) x 1 matching section (101) = 2
  // Class 2: 2 matching subjects (20, 99) x 1 matching section (201) = 2
  assert.equal(expanded.length, 4);
  assert.equal(teacherHasAssignmentScope(expanded, { classId: 1, subjectId: 10, sectionId: 101 }), true);
  assert.equal(teacherHasAssignmentScope(expanded, { classId: 1, subjectId: 10, sectionId: 102 }), false);
  assert.equal(teacherHasAssignmentScope(expanded, { classId: 2, subjectId: 99, sectionId: 201 }), true);
});

test('normalizeTeacherPermissions applies safe defaults and preserves granular overrides', () => {
  const defaults = normalizeTeacherPermissions({});
  assert.equal(defaults.manageGrades, true);
  assert.equal(defaults.publishGrades, false);
  assert.equal(defaults.manageStudents, false);
  assert.equal(defaults.manageSchedules, false);

  const custom = normalizeTeacherPermissions({
    publishGrades: true,
    manageAnnouncements: true,
    manageSchedules: true,
  });
  assert.equal(custom.publishGrades, true);
  assert.equal(custom.manageAnnouncements, true);
  assert.equal(custom.manageSchedules, true);
});
