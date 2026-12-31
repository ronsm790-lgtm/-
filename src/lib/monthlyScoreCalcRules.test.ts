import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildAdvisoryGradeWarning,
  buildEffortCalcNotes,
  buildMonthlyMergedNotes,
  canEditMonthlyMergedFinalScore,
  checkMonthlyNeedsReview,
  computeMergedMonthlyAverage,
  computeMonthlyScoreRows,
  computeTermEffortRow,
  findMatchingMonthlyExam,
  findMatchingTermEffortExam,
  getTeacherGradeStatusDisplay,
  parseGradeCalcMeta,
  resolveMonthlyExamSlot,
  resolveRawMonthlyExamScore,
  stripCalcMetaFromNotes,
} from './monthlyScoreCalcRules.ts';
import { computeEffortCalculations } from './gradeRules.ts';
import type { Exam, GradeRecord, Student, Subject } from '../types/school.ts';

function makeExam(id: number, name: string, displayOrder: number): Exam {
  return {
    id,
    academicYearId: 1,
    name,
    displayOrder,
    isActive: true,
    academicYear: '2026-2027',
    createdAt: '2026-01-01T00:00:00.000Z',
  };
}

function makeStudent(id: number): Student {
  return {
    id,
    academicYearId: 1,
    fullName: `طالب ${id}`,
    inquiryCode: `1000${id}`,
    classId: 1,
    sectionId: 1,
    isActive: true,
    notes: '',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

function makeSubject(id: number, name: string, maxScore = 100): Subject {
  return {
    id,
    academicYearId: 1,
    name,
    maxScore,
    displayOrder: id,
    classId: 1,
    sectionId: null,
    isActive: true,
  };
}

function makeGrade(
  id: number,
  studentId: number,
  subjectId: number,
  examId: number,
  score: number
): GradeRecord {
  return {
    id,
    academicYearId: 1,
    studentId,
    subjectId,
    examId,
    score,
    status: 'draft',
    notes: '',
    updatedBy: 'teacher1',
    updatedAt: '2026-01-01T00:00:00.000Z',
    publishedAt: null,
  };
}

test('resolveMonthlyExamSlot maps semester and month accurately', () => {
  assert.equal(resolveMonthlyExamSlot('sem1', 'm1'), 'sem1Month1');
  assert.equal(resolveMonthlyExamSlot('sem1', 'm2'), 'sem1Month2');
  assert.equal(resolveMonthlyExamSlot('sem2', 'm1'), 'sem2Month1');
  assert.equal(resolveMonthlyExamSlot('sem2', 'm2'), 'sem2Month2');
});

test('findMatchingMonthlyExam and findMatchingTermEffortExam locate Iraqi exams', () => {
  const exams: Exam[] = [
    makeExam(1, 'الشهر الأول (الفصل الأول)', 1),
    makeExam(2, 'الشهر الثاني (الفصل الأول)', 2),
    makeExam(3, 'سعي الفصل الأول', 3),
    makeExam(4, 'الشهر الأول (الفصل الثاني)', 4),
    makeExam(5, 'سعي الفصل الثاني', 5),
  ];
  assert.equal(findMatchingMonthlyExam(exams, 'sem1', 'm1')?.id, 1);
  assert.equal(findMatchingMonthlyExam(exams, 'sem1', 'm2')?.id, 2);
  assert.equal(findMatchingMonthlyExam(exams, 'sem2', 'm1')?.id, 4);
  assert.equal(findMatchingMonthlyExam(exams, 'sem2', 'm2'), null);
  assert.equal(findMatchingTermEffortExam(exams, 'sem1')?.id, 3);
  assert.equal(findMatchingTermEffortExam(exams, 'sem2')?.id, 5);
});

test('metadata helpers preserve raw exam score and prevent double-averaging', () => {
  const mergedNotes = buildMonthlyMergedNotes('مشاركة جيدة', 70, 90);
  const parsed = parseGradeCalcMeta(mergedNotes);
  assert.equal(parsed.cleanNotes, 'مشاركة جيدة');
  assert.equal(parsed.rawExamScore, 70);
  assert.equal(parsed.dailyScoreUsed, 90);
  assert.equal(parsed.monthlyMode, 'average_with_daily');
  assert.equal(stripCalcMetaFromNotes(mergedNotes), 'مشاركة جيدة');

  // Even though stored final score is 80, re-reading raw score yields 70 (NO double average!)
  const rawScore = resolveRawMonthlyExamScore(80, mergedNotes);
  assert.equal(rawScore, 70);
});

test('computeMonthlyScoreRows averages daily and exam scores using Iraqi half-up rounding', () => {
  const { results, summary } = computeMonthlyScoreRows({
    mode: 'average_with_daily',
    maxScore: 100,
    rows: [
      {
        studentId: 1,
        fullName: 'طالب 1',
        inquiryCode: '1001',
        sectionName: 'أ',
        dailyEvalPercentage: 80,
        examScore: 80,
      },
      {
        studentId: 2,
        fullName: 'طالب 2',
        inquiryCode: '1002',
        sectionName: 'أ',
        dailyEvalPercentage: 75,
        examScore: 84,
      },
    ],
  });

  assert.equal(results[0].finalScore, 80);
  assert.equal(results[0].delta, 0);
  assert.equal(results[0].status, 'averaged');
  assert.equal(results[0].canApply, true);

  // (75 + 84) / 2 = 79.5 -> 80 via Iraqi half-up
  assert.equal(results[1].finalScore, 80);
  assert.equal(results[1].delta, -4);
  assert.equal(results[1].status, 'averaged');
  assert.equal(summary.averagedCount, 2);
  assert.equal(summary.changedCount, 1);
});

test('computeMonthlyScoreRows keeps exam_only mode untouched and never treats missing daily as 0', () => {
  const examOnly = computeMonthlyScoreRows({
    mode: 'exam_only',
    maxScore: 100,
    rows: [
      {
        studentId: 1,
        fullName: 'طالب 1',
        inquiryCode: '1001',
        sectionName: 'أ',
        dailyEvalPercentage: 95,
        examScore: 70,
      },
    ],
  });
  assert.equal(examOnly.results[0].finalScore, 70);
  assert.equal(examOnly.results[0].canApply, false);

  const missing = computeMonthlyScoreRows({
    mode: 'average_with_daily',
    maxScore: 100,
    rows: [
      {
        studentId: 2,
        fullName: 'دون يومي',
        inquiryCode: '1002',
        sectionName: 'أ',
        dailyEvalPercentage: null,
        examScore: 72,
      },
      {
        studentId: 3,
        fullName: 'دون امتحان',
        inquiryCode: '1003',
        sectionName: 'أ',
        dailyEvalPercentage: 90,
        examScore: null,
      },
    ],
  });
  assert.equal(missing.results[0].finalScore, null);
  assert.equal(missing.results[0].delta, null);
  assert.equal(missing.results[0].status, 'exam_only_no_daily');
  assert.equal(missing.results[1].finalScore, null);
  assert.equal(missing.results[1].status, 'missing_exam');
});

test('computeMergedMonthlyAverage computes (exam + daily) / 2 and returns null if either is missing', () => {
  assert.equal(computeMergedMonthlyAverage(66, 70, 100), 68);
  assert.equal(computeMergedMonthlyAverage(66, null, 100), null);
  assert.equal(computeMergedMonthlyAverage(null, 70, 100), null);
  assert.equal(computeMergedMonthlyAverage(null, null, 100), null);
  assert.equal(computeMergedMonthlyAverage(75, 84, 100), 80);
});

test('canEditMonthlyMergedFinalScore requires both exam and daily scores to be present', () => {
  assert.equal(canEditMonthlyMergedFinalScore(80, 80), true);
  assert.equal(canEditMonthlyMergedFinalScore(0, 0), true);
  assert.equal(canEditMonthlyMergedFinalScore(66, null), false);
  assert.equal(canEditMonthlyMergedFinalScore(null, 70), false);
  assert.equal(canEditMonthlyMergedFinalScore(null, null), false);
});

test('computeTermEffortRow accepts any recorded score by default, prevents duplicate calc, and flags review', () => {
  // Default (requireApprovedSources = false): draft m2 is immediately accepted!
  const draftAccepted = computeTermEffortRow(
    {
      studentId: 1,
      m1Score: 80,
      m1Status: 'published',
      m2Score: 90,
      m2Status: 'draft',
      existingEffortScore: null,
      existingEffortStatus: null,
      existingEffortNotes: '',
    },
    100
  );
  assert.equal(draftAccepted.canCalculate, true);
  assert.equal(draftAccepted.computedScore, 85);
  assert.equal(draftAccepted.hasUnapprovedSource, false);

  // Explicit opt-in requireApprovedSources = true still blocks draft m2
  const unapproved = computeTermEffortRow(
    {
      studentId: 1,
      m1Score: 80,
      m1Status: 'published',
      m2Score: 90,
      m2Status: 'draft',
      existingEffortScore: null,
      existingEffortStatus: null,
      existingEffortNotes: '',
    },
    100,
    true
  );
  assert.equal(unapproved.canCalculate, false);
  assert.equal(unapproved.hasUnapprovedSource, true);

  // Recorded m1 + m2 already synced -> alreadySynced = true
  const syncedNotes = buildEffortCalcNotes('', 80, 90);
  const synced = computeTermEffortRow(
    {
      studentId: 2,
      m1Score: 80,
      m1Status: 'draft',
      m2Score: 90,
      m2Status: 'draft',
      existingEffortScore: 85,
      existingEffortStatus: 'published',
      existingEffortNotes: syncedNotes,
    },
    100
  );
  assert.equal(synced.canCalculate, true);
  assert.equal(synced.computedScore, 85);
  assert.equal(synced.alreadySynced, true);
  assert.equal(synced.needsReviewAfterSourceChange, false);

  // Source m2 changed on a published effort -> needsReviewAfterSourceChange = true
  const stale = computeTermEffortRow(
    {
      studentId: 3,
      m1Score: 80,
      m1Status: 'published',
      m2Score: 96,
      m2Status: 'draft',
      existingEffortScore: 85,
      existingEffortStatus: 'published',
      existingEffortNotes: syncedNotes,
    },
    100
  );
  assert.equal(stale.computedScore, 88);
  assert.equal(stale.alreadySynced, false);
  assert.equal(stale.needsReviewAfterSourceChange, true);
});

test('checkMonthlyNeedsReview flags published grade only when source or mode changed', () => {
  const merged = buildMonthlyMergedNotes('', 70, 90);
  assert.equal(
    checkMonthlyNeedsReview({
      storedScore: 80,
      storedStatus: 'published',
      storedNotes: merged,
      currentRawExamScore: 70,
      currentDailyScoreScaled: 90,
      mode: 'average_with_daily',
    }),
    false
  );
  assert.equal(
    checkMonthlyNeedsReview({
      storedScore: 80,
      storedStatus: 'published',
      storedNotes: merged,
      currentRawExamScore: 70,
      currentDailyScoreScaled: 96,
      mode: 'average_with_daily',
    }),
    true
  );
  assert.equal(
    checkMonthlyNeedsReview({
      storedScore: 80,
      storedStatus: 'published',
      storedNotes: merged,
      currentRawExamScore: 70,
      currentDailyScoreScaled: 90,
      mode: 'exam_only',
    }),
    true
  );
});

test('getTeacherGradeStatusDisplay returns محفوظ for all non-published recorded scores and غير محفوظ when empty', () => {
  assert.equal(getTeacherGradeStatusDisplay(null, false).label, 'غير محفوظ');
  assert.equal(getTeacherGradeStatusDisplay(null, true).label, 'محفوظ');
  assert.equal(getTeacherGradeStatusDisplay('draft', true).label, 'محفوظ');
  assert.equal(getTeacherGradeStatusDisplay('ready', true).label, 'محفوظ');
  assert.equal(getTeacherGradeStatusDisplay('in_review', true).label, 'محفوظ');
  assert.equal(getTeacherGradeStatusDisplay('published', true).label, 'منشورة');
});

test('buildAdvisoryGradeWarning flags unified term effort mismatch, missing source month, and linked monthly edits', () => {
  const mismatch = buildAdvisoryGradeWarning({
    workType: 'term_effort',
    semester: 'sem1',
    enteredScore: 90,
    m1Score: 80,
    m2Score: 80,
    maxScore: 100,
  });
  assert.ok(mismatch);
  assert.equal(mismatch.kind, 'manual_effort_mismatch');
  assert.equal(mismatch.expectedScore, 80);
  assert.equal(mismatch.actualScore, 90);
  assert.equal(mismatch.difference, 10);

  const missingM2 = buildAdvisoryGradeWarning({
    workType: 'term_effort',
    semester: 'sem1',
    enteredScore: 66,
    m1Score: 66,
    m2Score: null,
    maxScore: 100,
  });
  assert.ok(missingM2);
  assert.equal(missingM2.kind, 'missing_effort_source');
  assert.equal(missingM2.expectedScore, null);
  assert.equal(missingM2.message, 'تنبيه: درجة الشهر الثاني غير متوفرة.');

  const missingM1 = buildAdvisoryGradeWarning({
    workType: 'term_effort',
    semester: 'sem1',
    enteredScore: 75,
    m1Score: null,
    m2Score: 75,
    maxScore: 100,
  });
  assert.ok(missingM1);
  assert.equal(missingM1.kind, 'missing_effort_source');
  assert.equal(missingM1.message, 'تنبيه: درجة الشهر الأول غير متوفرة.');

  const exact = buildAdvisoryGradeWarning({
    workType: 'term_effort',
    semester: 'sem1',
    enteredScore: 80,
    m1Score: 80,
    m2Score: 80,
    maxScore: 100,
  });
  assert.equal(exact, null);

  const monthlyAffectsEffort = buildAdvisoryGradeWarning({
    workType: 'monthly',
    monthlyMode: 'exam_only',
    semester: 'sem1',
    month: 'm1',
    enteredScore: 90,
    m1Score: 80,
    m2Score: 80,
    savedEffortScore: 80,
    maxScore: 100,
  });
  assert.ok(monthlyAffectsEffort);
  assert.equal(monthlyAffectsEffort.kind, 'monthly_affects_effort');
  assert.equal(monthlyAffectsEffort.expectedScore, 85);

  // Preview only (finalScoreEntered: null) must NOT trigger a mismatch warning
  const previewOnly = buildAdvisoryGradeWarning({
    workType: 'monthly',
    monthlyMode: 'average_with_daily',
    semester: 'sem1',
    month: 'm1',
    enteredScore: 66,
    dailyScaledScore: 70,
    finalScoreEntered: null,
    storedScore: 66,
    maxScore: 100,
  });
  assert.equal(previewOnly, null);

  // Exact merged score (66 + 70) / 2 = 68 must NOT trigger any warning
  const exactMerged = buildAdvisoryGradeWarning({
    workType: 'monthly',
    monthlyMode: 'average_with_daily',
    semester: 'sem1',
    month: 'm1',
    enteredScore: 66,
    dailyScaledScore: 70,
    finalScoreEntered: 68,
    maxScore: 100,
  });
  assert.equal(exactMerged, null);

  // Manual override differing from (80 + 80) / 2 = 80 shows clear mismatch warning
  const manualOverride = buildAdvisoryGradeWarning({
    workType: 'monthly',
    monthlyMode: 'average_with_daily',
    semester: 'sem1',
    month: 'm1',
    enteredScore: 80,
    dailyScaledScore: 80,
    finalScoreEntered: 90,
    maxScore: 100,
  });
  assert.ok(manualOverride);
  assert.equal(manualOverride.kind, 'monthly_merge_mismatch');
  assert.equal(manualOverride.expectedScore, 80);
  assert.equal(manualOverride.actualScore, 90);
  assert.equal(manualOverride.difference, 10);
  assert.match(manualOverride.message, /80/);
  assert.match(manualOverride.message, /90/);

  // Missing daily with empty final must NOT trigger a warning
  const missingDailyPreview = buildAdvisoryGradeWarning({
    workType: 'monthly',
    monthlyMode: 'average_with_daily',
    semester: 'sem1',
    month: 'm1',
    enteredScore: 66,
    dailyScaledScore: null,
    finalScoreEntered: null,
    maxScore: 100,
  });
  assert.equal(missingDailyPreview, null);

  // Legacy/entered final while daily is missing flags missing_monthly_merge_source
  const missingDailyWithFinal = buildAdvisoryGradeWarning({
    workType: 'monthly',
    monthlyMode: 'average_with_daily',
    semester: 'sem1',
    month: 'm1',
    enteredScore: 66,
    dailyScaledScore: null,
    finalScoreEntered: 88,
    maxScore: 100,
  });
  assert.ok(missingDailyWithFinal);
  assert.equal(missingDailyWithFinal.kind, 'missing_monthly_merge_source');
});

test('computeEffortCalculations with bothTerms updates only sem1Average and sem2Average', () => {
  const exams: Exam[] = [
    makeExam(1, 'الشهر الأول (الفصل الأول)', 1),
    makeExam(2, 'الشهر الثاني (الفصل الأول)', 2),
    makeExam(3, 'سعي الفصل الأول', 3),
    makeExam(4, 'نصف السنة', 4),
    makeExam(5, 'الشهر الأول (الفصل الثاني)', 5),
    makeExam(6, 'الشهر الثاني (الفصل الثاني)', 6),
    makeExam(7, 'سعي الفصل الثاني', 7),
    makeExam(8, 'السعي السنوي', 8),
    makeExam(9, 'الدرجة النهائية', 9),
  ];

  const result = computeEffortCalculations({
    target: 'bothTerms',
    exams,
    students: [makeStudent(10)],
    subjects: [makeSubject(100, 'رياضيات', 100)],
    grades: [
      makeGrade(1, 10, 100, 1, 80),
      makeGrade(2, 10, 100, 2, 90),
      makeGrade(3, 10, 100, 4, 70),
      makeGrade(4, 10, 100, 5, 60),
      makeGrade(5, 10, 100, 6, 80),
    ],
  });

  const examIds = new Set(result.entries.map((u) => u.examId));
  assert.deepEqual([...examIds].sort((a, b) => a - b), [3, 7]);
  assert.equal(result.entries.find((u) => u.examId === 3)?.score, 85);
  assert.equal(result.entries.find((u) => u.examId === 7)?.score, 70);
});
