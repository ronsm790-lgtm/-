import assert from 'node:assert/strict';
import test from 'node:test';
import {
  addSequentialPrepColumn,
  buildDailyEvaluationEntryId,
  buildDailyEvaluationSheetId,
  canAdminAuditDailyEval,
  canTeacherManageDailyEval,
  computeStudentDailyEvaluationMetrics,
  computeStudentOverallDailySummary,
  DEFAULT_DAILY_EVAL_CRITERIA,
  DEFAULT_DAILY_EVAL_FORMULA,
  DEFAULT_DAILY_EVAL_SCALE,
  evaluateSheetEvalCompleteness,
  evaluateStudentEvalCompleteness,
  filterStudentDailyEvaluations,
  getDefaultPrepLevelId,
  hasDuplicateDailyEvaluationSheet,
  isTeacherAuthorizedForDailyEvalScope,
  normalizeFormulaConfig,
  normalizeScaleLevels,
  removePrepColumnAndRenumber,
  resolveVerbalLevelForPercentage,
  UNRATED_DAILY_EVAL_LABEL,
} from './dailyEvaluationRules.ts';
import type {
  DailyEvaluationSheet,
  DailyStudentEvaluationEntry,
} from '../types/school.ts';

function makeSheet(overrides: Partial<DailyEvaluationSheet> = {}): DailyEvaluationSheet {
  return {
    id: buildDailyEvaluationSheetId({
      academicYearId: 1,
      classId: 3,
      sectionId: 1,
      subjectId: 10,
      semester: 'sem1',
      month: 'm1',
    }),
    academicYearId: 1,
    classId: 3,
    className: 'السادس العلمي',
    sectionId: 1,
    sectionName: 'أ',
    subjectId: 10,
    subjectName: 'الرياضيات',
    semester: 'sem1',
    month: 'm1',
    teacherUsername: 't_math',
    teacherName: 'أ. علي حسن',
    status: 'published',
    prepColumns: [
      { id: 'prep_1', index: 1, label: 'تحضير 1', createdAt: '2026-10-01T08:00:00Z' },
      { id: 'prep_2', index: 2, label: 'تحضير 2', createdAt: '2026-10-05T08:00:00Z' },
    ],
    scaleLevelsSnapshot: DEFAULT_DAILY_EVAL_SCALE,
    criteriaSnapshot: DEFAULT_DAILY_EVAL_CRITERIA,
    formulaSnapshot: DEFAULT_DAILY_EVAL_FORMULA,
    createdAt: '2026-10-01T08:00:00Z',
    updatedAt: '2026-10-05T08:00:00Z',
    ...overrides,
  };
}

function makeEntry(
  sheet: DailyEvaluationSheet,
  overrides: Partial<DailyStudentEvaluationEntry> = {}
): DailyStudentEvaluationEntry {
  const nationalId = overrides.studentNationalId || '9900112233';
  return {
    id: buildDailyEvaluationEntryId(sheet.id, nationalId),
    evaluationId: sheet.id,
    academicYearId: sheet.academicYearId,
    classId: sheet.classId,
    className: sheet.className,
    sectionId: sheet.sectionId,
    sectionName: sheet.sectionName,
    subjectId: sheet.subjectId,
    subjectName: sheet.subjectName,
    semester: sheet.semester,
    month: sheet.month,
    teacherUsername: sheet.teacherUsername,
    teacherName: sheet.teacherName,
    studentId: 101,
    studentNationalId: nationalId,
    studentFullName: 'محمد كريم',
    sheetStatus: sheet.status,
    prepRatings: {},
    generalRatings: {},
    teacherNote: '',
    noteVisibleToStudent: true,
    updatedBy: sheet.teacherUsername,
    updatedAt: '2026-10-05T08:00:00Z',
    ...overrides,
  };
}

test('addSequentialPrepColumn auto-numbers تحضير 1, تحضير 2, تحضير 3 and remove renumbers safely', () => {
  let cols = addSequentialPrepColumn([], '2026-10-01T08:00:00Z');
  assert.equal(cols.length, 1);
  assert.equal(cols[0].label, 'تحضير 1');
  assert.equal(cols[0].id, 'prep_1');

  cols = addSequentialPrepColumn(cols, '2026-10-02T08:00:00Z');
  cols = addSequentialPrepColumn(cols, '2026-10-03T08:00:00Z');
  assert.deepEqual(
    cols.map((c) => c.label),
    ['تحضير 1', 'تحضير 2', 'تحضير 3']
  );

  // Removing prep_2 renumbers labels to 1, 2 while keeping stable IDs prep_1 and prep_3
  const afterRemove = removePrepColumnAndRenumber(cols, 'prep_2');
  assert.equal(afterRemove.length, 2);
  assert.equal(afterRemove[0].id, 'prep_1');
  assert.equal(afterRemove[0].label, 'تحضير 1');
  assert.equal(afterRemove[1].id, 'prep_3');
  assert.equal(afterRemove[1].label, 'تحضير 2');

  // Adding next column picks unused ID prep_3+ and label تحضير 3
  const afterAddAgain = addSequentialPrepColumn(afterRemove, '2026-10-04T08:00:00Z');
  assert.equal(afterAddAgain[2].label, 'تحضير 3');
  assert.notEqual(afterAddAgain[2].id, 'prep_3');
});

test('unrated cells are NEVER counted as 0 and render لم يتم التقييم', () => {
  const sheet = makeSheet();
  const emptyEntry = makeEntry(sheet);
  const emptyMetrics = computeStudentDailyEvaluationMetrics({ sheet, entry: emptyEntry });

  assert.equal(emptyMetrics.evaluatedPrepCount, 0);
  assert.equal(emptyMetrics.prepPercentage, null);
  assert.equal(emptyMetrics.prepVerbalLabel, UNRATED_DAILY_EVAL_LABEL);
  assert.equal(emptyMetrics.generalPercentage, null);
  assert.equal(emptyMetrics.generalVerbalLabel, UNRATED_DAILY_EVAL_LABEL);
  assert.equal(emptyMetrics.overallPercentage, null);
  assert.equal(emptyMetrics.overallVerbalLabel, UNRATED_DAILY_EVAL_LABEL);

  // Only prep_1 evaluated with ممتاز (100), prep_2 left null -> prepPercentage MUST be 100, NOT 50!
  const partialEntry = makeEntry(sheet, {
    prepRatings: { prep_1: 'lvl_excellent', prep_2: null },
    generalRatings: {
      crit_participation: 'lvl_good', // 75
      crit_attendance: null,
      crit_behavior: null,
      crit_activity: null,
    },
  });
  const partialMetrics = computeStudentDailyEvaluationMetrics({ sheet, entry: partialEntry });
  assert.equal(partialMetrics.evaluatedPrepCount, 1);
  assert.equal(partialMetrics.prepPercentage, 100);
  assert.equal(partialMetrics.prepVerbalLabel, 'ممتاز');
  assert.equal(partialMetrics.evaluatedCriteriaCount, 1);
  assert.equal(partialMetrics.generalPercentage, 75);
  assert.equal(partialMetrics.generalVerbalLabel, 'جيد');
  // 60% of 100 + 40% of 75 = 60 + 30 = 90
  assert.equal(partialMetrics.overallPercentage, 90);
});

test('customizable verbal scale (lowest to highest) and custom formula preserve old snapshots', () => {
  const customScale = normalizeScaleLevels([
    { id: 'c3', label: 'متميز', numericValue: 5, order: 3, colorTone: 'emerald' },
    { id: 'c1', label: 'يحتاج دعم', numericValue: 1, order: 1, colorTone: 'rose' },
    { id: 'c2', label: 'متقن', numericValue: 3, order: 2, colorTone: 'sky' },
  ]);
  assert.deepEqual(
    customScale.map((s) => s.numericValue),
    [1, 3, 5]
  );
  assert.equal(resolveVerbalLevelForPercentage(100, customScale).label, 'متميز');
  assert.equal(resolveVerbalLevelForPercentage(60, customScale).label, 'متقن');

  const historicalSheet = makeSheet({
    scaleLevelsSnapshot: customScale,
    formulaSnapshot: normalizeFormulaConfig({
      mode: 'weighted_prep_general',
      prepWeightPercent: 70,
      generalWeightPercent: 30,
    }),
  });
  const entry = makeEntry(historicalSheet, {
    prepRatings: { prep_1: 'c3', prep_2: 'c2' }, // (5 + 3)/2 = 4 -> 80%
    generalRatings: { crit_participation: 'c3' }, // 5 -> 100%
  });
  const metrics = computeStudentDailyEvaluationMetrics({ sheet: historicalSheet, entry });
  assert.equal(metrics.prepPercentage, 80);
  assert.equal(metrics.generalPercentage, 100);
  // 80 * 0.7 + 100 * 0.3 = 56 + 30 = 86
  assert.equal(metrics.overallPercentage, 86);
});

test('duplicate prevention detects identical (year, class, section, subject, semester, month) tuple', () => {
  const sheet = makeSheet();
  const dup = hasDuplicateDailyEvaluationSheet([sheet], {
    academicYearId: 1,
    classId: 3,
    sectionId: 1,
    subjectId: 10,
    semester: 'sem1',
    month: 'm1',
  });
  assert.ok(dup);
  assert.equal(dup.id, sheet.id);

  const differentMonth = hasDuplicateDailyEvaluationSheet([sheet], {
    academicYearId: 1,
    classId: 3,
    sectionId: 1,
    subjectId: 10,
    semester: 'sem1',
    month: 'm2',
  });
  assert.equal(differentMonth, null);
});

test('teacher vs admin role boundaries and assignment authorization are enforced strictly', () => {
  const teacher = {
    role: 'teacher' as const,
    permissions: {
      manageStudents: false,
      manageStructure: false,
      manageGrades: true,
      publishGrades: false,
      manageImportExport: false,
      manageAnnouncements: true,
      manageSettings: false,
      manageNotes: false,
    },
    assignments: [{ classId: 3, sectionId: 1, subjectId: 10 }],
  };
  const owner = {
    role: 'owner' as const,
    permissions: teacher.permissions,
  };

  assert.equal(canTeacherManageDailyEval(teacher), true);
  assert.equal(canAdminAuditDailyEval(teacher), false);
  assert.equal(canTeacherManageDailyEval(owner), false);
  assert.equal(canAdminAuditDailyEval(owner), true);

  assert.equal(
    isTeacherAuthorizedForDailyEvalScope(teacher, { classId: 3, sectionId: 1, subjectId: 10 }),
    true
  );
  assert.equal(
    isTeacherAuthorizedForDailyEvalScope(teacher, { classId: 3, sectionId: 2, subjectId: 10 }),
    false
  );
  assert.equal(
    isTeacherAuthorizedForDailyEvalScope(teacher, { classId: 3, sectionId: 1, subjectId: 99 }),
    false
  );
});

test('student filtering enforces strict isolation, hides drafts, and aggregates multi-subject overall summary', () => {
  const mathPub = makeSheet({ id: 'de_math_m1', subjectId: 10, subjectName: 'الرياضيات', status: 'published' });
  const physApproved = makeSheet({ id: 'de_phys_m1', subjectId: 11, subjectName: 'الفيزياء', status: 'approved' });
  const chemDraft = makeSheet({ id: 'de_chem_m1', subjectId: 12, subjectName: 'الكيمياء', status: 'draft' });

  const entries: DailyStudentEvaluationEntry[] = [
    makeEntry(mathPub, {
      studentNationalId: 'STU_1',
      prepRatings: { prep_1: 'lvl_excellent' }, // 100%
    }),
    makeEntry(physApproved, {
      studentNationalId: 'STU_1',
      prepRatings: { prep_1: 'lvl_good' }, // 75%
    }),
    makeEntry(chemDraft, {
      studentNationalId: 'STU_1',
      prepRatings: { prep_1: 'lvl_weak' }, // draft must NOT appear
    }),
    makeEntry(mathPub, {
      studentNationalId: 'STU_OTHER',
      prepRatings: { prep_1: 'lvl_weak' }, // other student must NEVER appear
    }),
  ];

  const items = filterStudentDailyEvaluations({
    sheets: [mathPub, physApproved, chemDraft],
    entries,
    studentNationalId: 'STU_1',
  });

  assert.equal(items.length, 2);
  assert.ok(items.every((i) => i.entry.studentNationalId === 'STU_1'));
  assert.ok(items.every((i) => i.sheet.status !== 'draft'));

  const summary = computeStudentOverallDailySummary(items);
  assert.equal(summary.subjectSheetsCount, 2);
  assert.equal(summary.evaluatedSubjectsCount, 2);
  assert.equal(summary.overallPercentage, 87.5);
  assert.equal(summary.bySubject.length, 2);
});

test('getDefaultPrepLevelId prefers weak level and falls back to lowest numeric scale level', () => {
  assert.equal(getDefaultPrepLevelId(DEFAULT_DAILY_EVAL_SCALE), 'lvl_weak');

  const customScale = normalizeScaleLevels([
    { id: 'high', label: 'متميز', numericValue: 10, order: 2, colorTone: 'emerald' },
    { id: 'low', label: 'مبتدئ', numericValue: 2, order: 1, colorTone: 'rose' },
  ]);
  assert.equal(getDefaultPrepLevelId(customScale), 'low');
});

test('direct final general rating bypasses detailed criteria completeness and manual overall overrides result', () => {
  const sheet = makeSheet();

  // Direct numeric general rating (80) + all preps rated (100, 100) => complete!
  const directEntry = makeEntry(sheet, {
    prepRatings: { prep_1: 'lvl_excellent', prep_2: 'lvl_excellent' },
    generalRatings: {}, // bypassed by directGeneralScore
    directGeneralScore: 80,
  });
  const directCheck = evaluateStudentEvalCompleteness({ sheet, entry: directEntry });
  assert.equal(directCheck.isComplete, true);
  assert.equal(directCheck.usedDirectGeneral, true);
  assert.deepEqual(directCheck.missingCriteria, []);

  const directMetrics = computeStudentDailyEvaluationMetrics({ sheet, entry: directEntry });
  assert.equal(directMetrics.prepPercentage, 100);
  assert.equal(directMetrics.generalPercentage, 80);
  // 60% of 100 + 40% of 80 = 60 + 32 = 92
  assert.equal(directMetrics.overallPercentage, 92);
  assert.equal(directMetrics.usedDirectGeneral, true);
  assert.equal(directMetrics.isComplete, true);

  // Manual overall override via verbal level
  const manualEntry = makeEntry(sheet, {
    prepRatings: { prep_1: 'lvl_weak', prep_2: 'lvl_weak' },
    directGeneralLevelId: 'lvl_weak',
    manualOverallLevelId: 'lvl_very_good', // 85%
  });
  const manualMetrics = computeStudentDailyEvaluationMetrics({ sheet, entry: manualEntry });
  assert.equal(manualMetrics.usedManualOverall, true);
  assert.equal(manualMetrics.overallPercentage, 85);
  assert.equal(manualMetrics.overallVerbalLabel, 'جيد جداً');
});

test('evaluateSheetEvalCompleteness blocks incomplete students and names missing columns without treating as 0', () => {
  const sheet = makeSheet();
  const completeEntry = makeEntry(sheet, {
    studentNationalId: 'S1',
    studentFullName: 'أحمد كامل',
    prepRatings: { prep_1: 'lvl_good', prep_2: 'lvl_good' },
    directGeneralLevelId: 'lvl_good',
  });
  const incompleteEntry = makeEntry(sheet, {
    studentNationalId: 'S2',
    studentFullName: 'زيد ناقص',
    prepRatings: { prep_1: 'lvl_weak', prep_2: null },
    generalRatings: {
      crit_participation: 'lvl_good',
      crit_attendance: null,
      crit_behavior: null,
      crit_activity: null,
    },
  });

  const summary = evaluateSheetEvalCompleteness({
    sheet,
    entries: [completeEntry, incompleteEntry],
  });
  assert.equal(summary.totalCount, 2);
  assert.equal(summary.completeCount, 1);
  assert.equal(summary.incompleteCount, 1);
  assert.equal(summary.incompleteStudents[0].studentFullName, 'زيد ناقص');
  assert.ok(summary.incompleteStudents[0].missingSummary.includes('تحضير 2'));
  assert.ok(summary.incompleteStudents[0].missingSummary.includes('الحضور'));
  assert.ok(summary.blockingMessage.includes('زيد ناقص'));
});

