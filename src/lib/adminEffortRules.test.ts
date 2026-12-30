import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildExemptionRegisterRows,
  computeAdminEffortEvaluation,
  getAdminEffortTargetKey,
  resolveAdminAnnualOutcome,
  resolveAdminEffortExamKind,
} from './adminEffortRules.ts';
import type { Subject } from '../types/school.ts';

function makeSubject(id: number, name: string): Subject {
  return {
    id,
    academicYearId: 1,
    name,
    maxScore: 100,
    displayOrder: id,
    classId: 1,
    sectionId: null,
    isActive: true,
  };
}

test('resolveAdminEffortExamKind identifies sem1, sem2, and annual effort exams only', () => {
  assert.equal(resolveAdminEffortExamKind('سعي الفصل الأول'), 'sem1');
  assert.equal(resolveAdminEffortExamKind('سعي الفصل الثاني'), 'sem2');
  assert.equal(resolveAdminEffortExamKind('السعي السنوي'), 'annual');
  assert.equal(resolveAdminEffortExamKind('الشهر الأول (الفصل الأول)'), null);
  assert.equal(resolveAdminEffortExamKind('نصف السنة'), null);
  assert.equal(resolveAdminEffortExamKind('الامتحان النهائي'), null);
  assert.equal(getAdminEffortTargetKey('sem1'), 'sem1Average');
  assert.equal(getAdminEffortTargetKey('sem2'), 'sem2Average');
  assert.equal(getAdminEffortTargetKey('annual'), 'annualEffort');
});

test('computeAdminEffortEvaluation leaves sem1/sem2 blank when a month is missing and warns properly', () => {
  const missingMonth = computeAdminEffortEvaluation({
    effortKind: 'sem1',
    scoresBySlot: { sem1Month1: 66, sem1Month2: null },
    enteredScore: null,
  });
  assert.equal(missingMonth.isComplete, false);
  assert.equal(missingMonth.computedScore, null);
  assert.equal(missingMonth.sources[0].missingAlert, false);
  assert.equal(missingMonth.sources[1].missingAlert, true);
  assert.equal(missingMonth.warning, null);

  const manualWithMissing = computeAdminEffortEvaluation({
    effortKind: 'sem1',
    scoresBySlot: { sem1Month1: 66, sem1Month2: null },
    enteredScore: 66,
  });
  assert.ok(manualWithMissing.warning);
  assert.equal(manualWithMissing.warning.kind, 'missing_source');
  assert.equal(manualWithMissing.warning.message, 'تنبيه: درجة الشهر الثاني غير متوفرة.');

  const completeExact = computeAdminEffortEvaluation({
    effortKind: 'sem2',
    scoresBySlot: { sem2Month1: 66, sem2Month2: 70 },
    enteredScore: 68,
  });
  assert.equal(completeExact.isComplete, true);
  assert.equal(completeExact.computedScore, 68);
  assert.equal(completeExact.warning, null);

  const completeMismatch = computeAdminEffortEvaluation({
    effortKind: 'sem2',
    scoresBySlot: { sem2Month1: 66, sem2Month2: 70 },
    enteredScore: 74,
  });
  assert.ok(completeMismatch.warning);
  assert.equal(completeMismatch.warning.kind, 'mismatch');
  assert.equal(completeMismatch.warning.expectedScore, 68);
  assert.equal(completeMismatch.warning.difference, 6);
});

test('computeAdminEffortEvaluation requires all 3 components for annual effort', () => {
  const missingMid = computeAdminEffortEvaluation({
    effortKind: 'annual',
    scoresBySlot: { sem1Average: 80, midyear: null, sem2Average: 90 },
    enteredScore: null,
  });
  assert.equal(missingMid.isComplete, false);
  assert.equal(missingMid.computedScore, null);
  assert.equal(missingMid.sources[1].missingAlert, true);

  const manualMissingMid = computeAdminEffortEvaluation({
    effortKind: 'annual',
    scoresBySlot: { sem1Average: 80, midyear: null, sem2Average: 90 },
    enteredScore: 85,
  });
  assert.ok(manualMissingMid.warning);
  assert.equal(manualMissingMid.warning.message, 'تنبيه: درجة نصف السنة غير متوفرة.');

  const complete = computeAdminEffortEvaluation({
    effortKind: 'annual',
    scoresBySlot: { sem1Average: 80, midyear: 75, sem2Average: 90 },
    enteredScore: null,
  });
  // (80 + 75 + 90) / 3 = 81.666... -> 82
  assert.equal(complete.isComplete, true);
  assert.equal(complete.computedScore, 82);
  assert.equal(complete.warning, null);
});

test('resolveAdminAnnualOutcome renders معفو for 4th/5th exemptions and numeric score otherwise', () => {
  const subjects = [makeSubject(1, 'رياضيات'), makeSubject(2, 'فيزياء')];
  const rules = { generalMinAvg: 75, minSubject: 75, individualMin: 90 };

  // General exemption: avg = 80, both >= 75
  const general = resolveAdminAnnualOutcome({
    isMinisterial: false,
    subjectId: 1,
    classSubjects: subjects,
    annualEffortBySubjectId: new Map([
      [1, 78],
      [2, 82],
    ]),
    exemptionRules: rules,
    grade6Rules: { maxFailSubjects: 3, decisionBonus: 10 },
  });
  assert.equal(general.kind, 'exempt_general');
  assert.equal(general.label, 'معفو');
  assert.equal(general.numericScore, 78);

  // Individual exemption: subject 1 is 92 (>=90), subject 2 is 60 (blocks general)
  const individual = resolveAdminAnnualOutcome({
    isMinisterial: false,
    subjectId: 1,
    classSubjects: subjects,
    annualEffortBySubjectId: new Map([
      [1, 92],
      [2, 60],
    ]),
    exemptionRules: rules,
    grade6Rules: { maxFailSubjects: 3, decisionBonus: 10 },
  });
  assert.equal(individual.kind, 'exempt_individual');
  assert.equal(individual.label, 'معفو');

  // Not exempt -> shows numeric score
  const numeric = resolveAdminAnnualOutcome({
    isMinisterial: false,
    subjectId: 2,
    classSubjects: subjects,
    annualEffortBySubjectId: new Map([
      [1, 92],
      [2, 60],
    ]),
    exemptionRules: rules,
    grade6Rules: { maxFailSubjects: 3, decisionBonus: 10 },
  });
  assert.equal(numeric.kind, 'numeric');
  assert.equal(numeric.label, '60');

  // Incomplete -> dash
  const incomplete = resolveAdminAnnualOutcome({
    isMinisterial: false,
    subjectId: 1,
    classSubjects: subjects,
    annualEffortBySubjectId: new Map([[2, 80]]),
    exemptionRules: rules,
    grade6Rules: { maxFailSubjects: 3, decisionBonus: 10 },
  });
  assert.equal(incomplete.kind, 'incomplete');
  assert.equal(incomplete.label, '—');
});

test('resolveAdminAnnualOutcome renders مؤهل / غير مؤهل for 6th ministerial classes', () => {
  const subjects = [
    makeSubject(1, 'رياضيات'),
    makeSubject(2, 'فيزياء'),
    makeSubject(3, 'كيمياء'),
    makeSubject(4, 'أحياء'),
  ];
  const rules = { generalMinAvg: 75, minSubject: 75, individualMin: 90 };

  // 1 failing subject (45) lifted by 10 decision bonus -> qualified
  const qualified = resolveAdminAnnualOutcome({
    isMinisterial: true,
    subjectId: 2,
    classSubjects: subjects,
    annualEffortBySubjectId: new Map([
      [1, 70],
      [2, 45],
      [3, 80],
      [4, 65],
    ]),
    exemptionRules: rules,
    grade6Rules: { maxFailSubjects: 2, decisionBonus: 10 },
  });
  assert.equal(qualified.kind, 'qualified');
  assert.equal(qualified.label, 'مؤهل');

  // 3 failing subjects with big deficits -> not qualified
  const notQualified = resolveAdminAnnualOutcome({
    isMinisterial: true,
    subjectId: 2,
    classSubjects: subjects,
    annualEffortBySubjectId: new Map([
      [1, 30],
      [2, 32],
      [3, 35],
      [4, 70],
    ]),
    exemptionRules: rules,
    grade6Rules: { maxFailSubjects: 1, decisionBonus: 5 },
  });
  assert.equal(notQualified.kind, 'not_qualified');
  assert.equal(notQualified.label, 'غير مؤهل');

  // Partial class data: subject 1 has 65 while others missing -> subject-level qualified
  const partialQualified = resolveAdminAnnualOutcome({
    isMinisterial: true,
    subjectId: 1,
    classSubjects: subjects,
    annualEffortBySubjectId: new Map([[1, 65]]),
    exemptionRules: rules,
    grade6Rules: { maxFailSubjects: 3, decisionBonus: 10 },
  });
  assert.equal(partialQualified.kind, 'qualified');
  assert.equal(partialQualified.label, 'مؤهل');
});

test('buildExemptionRegisterRows filters to exempt students only and keeps non-exempt cells blank', () => {
  const subjects = [makeSubject(1, 'رياضيات'), makeSubject(2, 'فيزياء'), makeSubject(3, 'كيمياء')];
  const rules = { generalMinAvg: 75, minSubject: 75, individualMin: 90 };
  const students = [
    { id: 1, fullName: 'طالب إعفاء عام', sectionName: 'أ' },
    { id: 2, fullName: 'طالب إعفاء فردي', sectionName: 'أ' },
    { id: 3, fullName: 'طالب غير معفي', sectionName: 'ب' },
  ];
  const efforts = new Map<number, Map<number, number>>([
    // General exempt (avg 83.3, all >= 75)
    [
      1,
      new Map([
        [1, 80],
        [2, 85],
        [3, 85],
      ]),
    ],
    // Individual exempt in subject 1 only (94 >= 90); subject 2 (65) blocks general exemption
    [
      2,
      new Map([
        [1, 94],
        [2, 65],
        [3, 72],
      ]),
    ],
    // No exemptions at all
    [
      3,
      new Map([
        [1, 70],
        [2, 60],
        [3, 68],
      ]),
    ],
  ]);

  const register = buildExemptionRegisterRows({
    isMinisterial: false,
    students,
    subjects,
    annualEffortByStudentId: efforts,
    rules,
  });

  assert.equal(register.totalExemptStudents, 2);
  assert.equal(register.generalExemptCount, 1);
  assert.equal(register.individualOnlyCount, 1);
  assert.equal(register.rows.length, 2);

  // Student 1: general exempt -> "معفى" in all subjects + "إعفاء عام" in general column
  assert.equal(register.rows[0].studentId, 1);
  assert.equal(register.rows[0].generalExemptionLabel, 'إعفاء عام');
  assert.equal(register.rows[0].subjectCellById[1], 'معفى');
  assert.equal(register.rows[0].subjectCellById[2], 'معفى');
  assert.equal(register.rows[0].subjectCellById[3], 'معفى');

  // Student 2: individual exempt only -> "معفى" in subject 1, EMPTY "" in subjects 2 & 3, EMPTY "" in general column
  assert.equal(register.rows[1].studentId, 2);
  assert.equal(register.rows[1].generalExemptionLabel, '');
  assert.equal(register.rows[1].subjectCellById[1], 'معفى');
  assert.equal(register.rows[1].subjectCellById[2], '');
  assert.equal(register.rows[1].subjectCellById[3], '');

  // Ministerial classes produce empty register
  const ministerial = buildExemptionRegisterRows({
    isMinisterial: true,
    students,
    subjects,
    annualEffortByStudentId: efforts,
    rules,
  });
  assert.equal(ministerial.rows.length, 0);
});
