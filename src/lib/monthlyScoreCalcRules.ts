import type {
  DailyEvalMonth,
  DailyEvalSemester,
  Exam,
} from '../types/school.ts';
import { matchIraqiExamSlot, roundIraqiHalfUp } from './gradeRules.ts';

export type MonthlyCalcMode = 'exam_only' | 'average_with_daily';

export type MonthlyCalcRowStatus =
  | 'averaged'
  | 'exam_only'
  | 'exam_only_no_daily'
  | 'missing_exam'
  | 'missing_both';

export interface MonthlyCalcRowInput {
  studentId: number;
  fullName: string;
  inquiryCode: string;
  sectionName: string;
  /** Daily evaluation overall percentage (0–100), or null if not evaluated */
  dailyEvalPercentage: number | null;
  /** Existing monthly exam score (0–maxScore), or null if not entered */
  examScore: number | null;
}

export interface MonthlyCalcRowResult extends MonthlyCalcRowInput {
  /** Daily evaluation scaled to subject maxScore (rounded to 1 decimal for display) */
  dailyScoreScaled: number | null;
  /** Final calculated monthly score (integer using Iraqi half-up rounding), or null */
  finalScore: number | null;
  /** Difference between finalScore and examScore (when both exist) */
  delta: number | null;
  status: MonthlyCalcRowStatus;
  /** Whether this row is eligible to be saved as a monthly grade update */
  canApply: boolean;
}

export interface MonthlyCalcSummary {
  totalStudents: number;
  averagedCount: number;
  examOnlyCount: number;
  examOnlyNoDailyCount: number;
  missingExamCount: number;
  missingBothCount: number;
  changedCount: number;
}

/**
 * Resolves the Iraqi monthly exam slot key matching a given semester + month.
 */
export function resolveMonthlyExamSlot(
  semester: DailyEvalSemester,
  month: DailyEvalMonth
): 'sem1Month1' | 'sem1Month2' | 'sem2Month1' | 'sem2Month2' {
  if (semester === 'sem1') {
    return month === 'm1' ? 'sem1Month1' : 'sem1Month2';
  }
  return month === 'm1' ? 'sem2Month1' : 'sem2Month2';
}

/**
 * Finds the matching monthly Exam record from the year's exam list.
 */
export function findMatchingMonthlyExam(
  exams: Exam[],
  semester: DailyEvalSemester,
  month: DailyEvalMonth
): Exam | null {
  const targetSlot = resolveMonthlyExamSlot(semester, month);
  return exams.find((ex) => matchIraqiExamSlot(ex.name) === targetSlot) ?? null;
}

/**
 * Computes optional monthly final grade combining Daily Evaluation and Monthly Exam Score.
 *
 * Rules:
 * - In 'exam_only' mode: keeps examScore as-is (no averaging).
 * - In 'average_with_daily' mode:
 *   - If both dailyEvalPercentage and examScore exist:
 *     scales dailyEvalPercentage to subject maxScore, averages (daily + exam) / 2, rounds via Iraqi half-up.
 *   - If only examScore exists (no daily eval recorded): NEVER treats daily eval as 0; keeps examScore.
 *   - If examScore is missing: returns null (never overwrites a missing exam score).
 */
export function computeMonthlyScoreRows(params: {
  rows: MonthlyCalcRowInput[];
  mode: MonthlyCalcMode;
  maxScore: number;
}): {
  results: MonthlyCalcRowResult[];
  summary: MonthlyCalcSummary;
} {
  const { rows, mode } = params;
  const maxScore = Number.isFinite(params.maxScore) && params.maxScore > 0 ? params.maxScore : 100;

  let averagedCount = 0;
  let examOnlyCount = 0;
  let examOnlyNoDailyCount = 0;
  let missingExamCount = 0;
  let missingBothCount = 0;
  let changedCount = 0;

  const results: MonthlyCalcRowResult[] = rows.map((row) => {
    const hasDaily =
      row.dailyEvalPercentage !== null &&
      row.dailyEvalPercentage !== undefined &&
      Number.isFinite(row.dailyEvalPercentage);
    const hasExam =
      row.examScore !== null &&
      row.examScore !== undefined &&
      Number.isFinite(row.examScore);

    const clampedDailyPct = hasDaily
      ? Math.min(100, Math.max(0, row.dailyEvalPercentage!))
      : null;
    const dailyScoreScaled =
      clampedDailyPct !== null
        ? Math.round((clampedDailyPct / 100) * maxScore * 10) / 10
        : null;
    const normalizedExam = hasExam
      ? Math.min(maxScore, Math.max(0, row.examScore!))
      : null;

    if (!hasExam && !hasDaily) {
      missingBothCount += 1;
      return {
        ...row,
        dailyScoreScaled: null,
        finalScore: null,
        delta: null,
        status: 'missing_both',
        canApply: false,
      };
    }

    if (!hasExam) {
      missingExamCount += 1;
      return {
        ...row,
        dailyScoreScaled,
        finalScore: null,
        delta: null,
        status: 'missing_exam',
        canApply: false,
      };
    }

    if (mode === 'exam_only') {
      examOnlyCount += 1;
      const finalScore = roundIraqiHalfUp(normalizedExam!);
      return {
        ...row,
        dailyScoreScaled,
        finalScore,
        delta: 0,
        status: 'exam_only',
        canApply: false,
      };
    }

    // mode === 'average_with_daily'
    if (!hasDaily || dailyScoreScaled === null) {
      examOnlyNoDailyCount += 1;
      const finalScore = roundIraqiHalfUp(normalizedExam!);
      return {
        ...row,
        dailyScoreScaled: null,
        finalScore,
        delta: 0,
        status: 'exam_only_no_daily',
        canApply: false,
      };
    }

    const rawAverage = (dailyScoreScaled + normalizedExam!) / 2;
    const finalScore = Math.min(maxScore, Math.max(0, roundIraqiHalfUp(rawAverage)));
    const delta = Math.round((finalScore - normalizedExam!) * 10) / 10;
    averagedCount += 1;
    if (finalScore !== roundIraqiHalfUp(normalizedExam!)) {
      changedCount += 1;
    }

    return {
      ...row,
      dailyScoreScaled,
      finalScore,
      delta,
      status: 'averaged',
      canApply: true,
    };
  });

  return {
    results,
    summary: {
      totalStudents: rows.length,
      averagedCount,
      examOnlyCount,
      examOnlyNoDailyCount,
      missingExamCount,
      missingBothCount,
      changedCount,
    },
  };
}
