import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildExemptionRegisterRows,
  buildQualificationRegisterRows,
  computeAdminEffortEvaluation,
  computeFinalGradeRowEvaluation,
  getAdminEffortTargetKey,
  resolveAdminAnnualOutcome,
  resolveAdminEffortExamKind,
  resolveFinalExamExemptionEval,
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
  const rules = { generalMinAvg: 85, minSubject: 75, individualMin: 90 };

  // General exemption: avg = 85, both >= 75
  const general = resolveAdminAnnualOutcome({
    isMinisterial: false,
    subjectId: 1,
    classSubjects: subjects,
    annualEffortBySubjectId: new Map([
      [1, 80],
      [2, 90],
    ]),
    exemptionRules: rules,
    grade6Rules: { maxFailSubjects: 3, decisionBonus: 10 },
  });
  assert.equal(general.kind, 'exempt_general');
  assert.equal(general.label, 'معفو');
  assert.equal(general.numericScore, 80);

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
  const rules = { generalMinAvg: 85, minSubject: 75, individualMin: 90 };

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
  const rules = { generalMinAvg: 85, minSubject: 75, individualMin: 90 };
  const students = [
    { id: 1, fullName: 'طالب إعفاء عام', sectionName: 'أ' },
    { id: 2, fullName: 'طالب إعفاء فردي', sectionName: 'أ' },
    { id: 3, fullName: 'طالب غير معفي', sectionName: 'ب' },
  ];
  const efforts = new Map<number, Map<number, number>>([
    // General exempt (avg 86.67 >= 85, all >= 75)
    [
      1,
      new Map([
        [1, 80],
        [2, 90],
        [3, 90],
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

test('resolveFinalExamExemptionEval marks >=90 as معفو, warns on manual score or missing annual effort', () => {
  const subjects = [makeSubject(1, 'رياضيات'), makeSubject(2, 'فيزياء')];
  const rules = { generalMinAvg: 85, minSubject: 75, individualMin: 90 };

  // Individual exempt (>=90) with no manual exam score -> autoFinalGrade repeats annualEffort
  const indiv = resolveFinalExamExemptionEval({
    isMinisterial: false,
    subjectId: 1,
    classSubjects: subjects,
    annualEffortBySubjectId: new Map([
      [1, 90],
      [2, 65],
    ]),
    rules,
    enteredExamScore: null,
  });
  assert.equal(indiv.isExempt, true);
  assert.equal(indiv.isIndividualExempt, true);
  assert.equal(indiv.isGeneralExempt, false);
  assert.equal(indiv.label, 'معفو');
  assert.equal(indiv.autoFinalGrade, 90);
  assert.equal(indiv.warning, null);

  // Exempt student with manual score EQUAL to annual effort (92 === 92) -> valid, NO warning!
  const equalOnExempt = resolveFinalExamExemptionEval({
    isMinisterial: false,
    subjectId: 1,
    classSubjects: subjects,
    annualEffortBySubjectId: new Map([
      [1, 92],
      [2, 60],
    ]),
    rules,
    enteredExamScore: 92,
  });
  assert.equal(equalOnExempt.isExempt, true);
  assert.equal(equalOnExempt.matchesAnnualEffort, true);
  assert.equal(equalOnExempt.autoFinalGrade, 92);
  assert.equal(equalOnExempt.warning, null);

  // Exempt student with manual score DIFFERENT from annual effort (80 !== 92) -> warns with expected 92 vs entered 80
  const manualOnExempt = resolveFinalExamExemptionEval({
    isMinisterial: false,
    subjectId: 1,
    classSubjects: subjects,
    annualEffortBySubjectId: new Map([
      [1, 92],
      [2, 60],
    ]),
    rules,
    enteredExamScore: 80,
  });
  assert.equal(manualOnExempt.isExempt, true);
  assert.equal(manualOnExempt.matchesAnnualEffort, false);
  assert.equal(manualOnExempt.autoFinalGrade, 92);
  assert.ok(manualOnExempt.warning);
  assert.equal(manualOnExempt.warning.kind, 'score_on_exempt');
  assert.match(manualOnExempt.warning.message, /92/);
  assert.match(manualOnExempt.warning.message, /80/);

  // General exempt (avg 85 >= 85, all >=75) -> autoFinalGrade repeats annualEffort (78)
  const general = resolveFinalExamExemptionEval({
    isMinisterial: false,
    subjectId: 2,
    classSubjects: subjects,
    annualEffortBySubjectId: new Map([
      [1, 92],
      [2, 78],
    ]),
    rules,
    enteredExamScore: null,
  });
  assert.equal(general.isExempt, true);
  assert.equal(general.isGeneralExempt, true);
  assert.equal(general.label, 'معفو');
  assert.equal(general.autoFinalGrade, 78);

  // General exempt entering exact annualEffort (78) -> NO warning
  const generalEqual = resolveFinalExamExemptionEval({
    isMinisterial: false,
    subjectId: 2,
    classSubjects: subjects,
    annualEffortBySubjectId: new Map([
      [1, 92],
      [2, 78],
    ]),
    rules,
    enteredExamScore: 78,
  });
  assert.equal(generalEqual.matchesAnnualEffort, true);
  assert.equal(generalEqual.warning, null);

  // General exempt entering mismatched score (65 !== 78) -> warns
  const generalMismatch = resolveFinalExamExemptionEval({
    isMinisterial: false,
    subjectId: 2,
    classSubjects: subjects,
    annualEffortBySubjectId: new Map([
      [1, 92],
      [2, 78],
    ]),
    rules,
    enteredExamScore: 65,
  });
  assert.equal(generalMismatch.matchesAnnualEffort, false);
  assert.ok(generalMismatch.warning);
  assert.equal(generalMismatch.warning.kind, 'score_on_exempt');
  assert.match(generalMismatch.warning.message, /78/);
  assert.match(generalMismatch.warning.message, /65/);

  // Avg >= 85 (85) but one subject < 75 (72) -> NOT general exempt; subject 2 autoFinalGrade is null
  const blocked = resolveFinalExamExemptionEval({
    isMinisterial: false,
    subjectId: 2,
    classSubjects: subjects,
    annualEffortBySubjectId: new Map([
      [1, 98],
      [2, 72],
    ]),
    rules,
    enteredExamScore: null,
  });
  assert.equal(blocked.isGeneralExempt, false);
  assert.equal(blocked.isExempt, false);
  assert.equal(blocked.autoFinalGrade, null);

  // Missing annual effort warns
  const missing = resolveFinalExamExemptionEval({
    isMinisterial: false,
    subjectId: 1,
    classSubjects: subjects,
    annualEffortBySubjectId: new Map(),
    rules,
    enteredExamScore: 70,
  });
  assert.equal(missing.isExempt, false);
  assert.ok(missing.warning);
  assert.equal(missing.warning.kind, 'missing_annual');
});

test('buildQualificationRegisterRows computes Grade 6 ministerial qualification per subject and overall', () => {
  const subjects = [
    makeSubject(1, 'رياضيات'),
    makeSubject(2, 'فيزياء'),
    makeSubject(3, 'كيمياء'),
  ];
  const students = [
    { id: 1, fullName: 'طالب مؤهل', sectionName: 'أ' },
    { id: 2, fullName: 'طالب غير مؤهل', sectionName: 'أ' },
    { id: 3, fullName: 'طالب غير مكتمل', sectionName: 'ب' },
  ];
  const efforts = new Map<number, Map<number, number>>([
    // 1 failing subject (45), bonus 10 lifts it -> remaining 0 <= 1 -> مؤهل
    [
      1,
      new Map([
        [1, 70],
        [2, 45],
        [3, 80],
      ]),
    ],
    // 3 failing subjects with large deficits -> remaining 3 > 1 -> غير مؤهل
    [
      2,
      new Map([
        [1, 30],
        [2, 32],
        [3, 35],
      ]),
    ],
    // Missing chemistry -> incomplete overall, qualified in math
    [
      3,
      new Map([
        [1, 60],
        [2, 40],
      ]),
    ],
  ]);

  const register = buildQualificationRegisterRows({
    isMinisterial: true,
    students,
    subjects,
    annualEffortByStudentId: efforts,
    maxFailSubjects: 1,
    decisionBonus: 10,
  });

  assert.equal(register.totalStudents, 3);
  assert.equal(register.qualifiedCount, 1);
  assert.equal(register.notQualifiedCount, 1);
  assert.equal(register.incompleteCount, 1);

  assert.equal(register.rows[0].overallLabel, 'مؤهل');
  assert.equal(register.rows[0].subjectCellById[1], 'مؤهل');
  assert.equal(register.rows[0].subjectCellById[2], 'غير مؤهل');
  assert.equal(register.rows[0].subjectCellById[3], 'مؤهل');

  assert.equal(register.rows[1].overallLabel, 'غير مؤهل');
  assert.equal(register.rows[2].overallLabel, '');
  assert.equal(register.rows[2].subjectCellById[1], 'مؤهل');
  assert.equal(register.rows[2].subjectCellById[3], '');

  // Non-ministerial returns empty register
  const nonMin = buildQualificationRegisterRows({
    isMinisterial: false,
    students,
    subjects,
    annualEffortByStudentId: efforts,
    maxFailSubjects: 3,
    decisionBonus: 10,
  });
  assert.equal(nonMin.rows.length, 0);
});

test('computeFinalGradeRowEvaluation handles exempt, non-exempt, and missing scores', () => {
  // Exempt student: finalExamDisplay = "معفو", final grade repeats annual effort
  const exempt = computeFinalGradeRowEvaluation({
    annualEffort: 92,
    finalExamScore: 70,
    isExempt: true,
    isGeneralExempt: false,
    isIndividualExempt: true,
  });
  assert.equal(exempt.finalExamDisplay, 'معفو');
  assert.equal(exempt.finalExamScore, null);
  assert.equal(exempt.computedFinalGrade, 92);
  assert.equal(exempt.isLocked, true);
  assert.equal(exempt.missingAnnual, false);
  assert.equal(exempt.missingFinalExam, false);

  // Exempt student missing annual effort -> computedFinalGrade is null
  const exemptNoAnnual = computeFinalGradeRowEvaluation({
    annualEffort: null,
    finalExamScore: null,
    isExempt: true,
    isGeneralExempt: true,
    isIndividualExempt: false,
  });
  assert.equal(exemptNoAnnual.finalExamDisplay, 'معفو');
  assert.equal(exemptNoAnnual.computedFinalGrade, null);
  assert.equal(exemptNoAnnual.isLocked, false);
  assert.equal(exemptNoAnnual.missingAnnual, true);

  // Non-exempt with both scores -> Iraqi half-up average (75 + 80) / 2 = 77.5 -> 78
  const nonExemptComplete = computeFinalGradeRowEvaluation({
    annualEffort: 75,
    finalExamScore: 80,
    isExempt: false,
    isGeneralExempt: false,
    isIndividualExempt: false,
  });
  assert.equal(nonExemptComplete.finalExamDisplay, '80');
  assert.equal(nonExemptComplete.computedFinalGrade, 78);
  assert.equal(nonExemptComplete.isLocked, false);
  assert.equal(nonExemptComplete.missingAnnual, false);
  assert.equal(nonExemptComplete.missingFinalExam, false);

  // Non-exempt missing final exam -> computedFinalGrade is null
  const nonExemptMissingExam = computeFinalGradeRowEvaluation({
    annualEffort: 75,
    finalExamScore: null,
    isExempt: false,
    isGeneralExempt: false,
    isIndividualExempt: false,
  });
  assert.equal(nonExemptMissingExam.finalExamDisplay, '');
  assert.equal(nonExemptMissingExam.computedFinalGrade, null);
  assert.equal(nonExemptMissingExam.missingAnnual, false);
  assert.equal(nonExemptMissingExam.missingFinalExam, true);

  // Non-exempt missing annual effort -> computedFinalGrade is null
  const nonExemptMissingAnnual = computeFinalGradeRowEvaluation({
    annualEffort: null,
    finalExamScore: 82,
    isExempt: false,
    isGeneralExempt: false,
    isIndividualExempt: false,
  });
  assert.equal(nonExemptMissingAnnual.finalExamDisplay, '82');
  assert.equal(nonExemptMissingAnnual.computedFinalGrade, null);
  assert.equal(nonExemptMissingAnnual.missingAnnual, true);
  assert.equal(nonExemptMissingAnnual.missingFinalExam, false);
});

test('buildQualificationRegisterRows honors manual overrides and decision bonus boundaries', () => {
  const subjects = [
    makeSubject(1, 'رياضيات'),
    makeSubject(2, 'فيزياء'),
    makeSubject(3, 'كيمياء'),
    makeSubject(4, 'أحياء'),
  ];
  const students = [
    { id: 1, fullName: 'طالب حد القرار', sectionName: 'أ' },
    { id: 2, fullName: 'طالب يتجاوز القرار', sectionName: 'أ' },
  ];
  const efforts = new Map<number, Map<number, number>>([
    // 2 failing subjects (45 + 45 = deficit 10 exactly == bonus 10) -> remaining 0 <= 0 -> مؤهل
    [1, new Map([[1, 45], [2, 45], [3, 60], [4, 70]])],
    // 2 failing subjects (44 + 45 = deficit 11 > bonus 10) -> lifts 45 (5 left), remaining 1 > 0 -> غير مؤهل
    [2, new Map([[1, 44], [2, 45], [3, 60], [4, 70]])],
  ]);

  const register = buildQualificationRegisterRows({
    isMinisterial: true,
    students,
    subjects,
    annualEffortByStudentId: efforts,
    maxFailSubjects: 0,
    decisionBonus: 10,
  });
  assert.equal(register.rows[0].overallLabel, 'مؤهل');
  assert.equal(register.rows[0].bonusUsed, 10);
  assert.equal(register.rows[0].remainingFailingCount, 0);
  assert.equal(register.rows[1].overallLabel, 'غير مؤهل');
  assert.equal(register.rows[1].bonusUsed, 5);
  assert.equal(register.rows[1].remainingFailingCount, 1);
});

