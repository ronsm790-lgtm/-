import type {
  DailyEvalMonth,
  DailyEvalSemester,
  Exam,
  GradeStatus,
} from '../types/school.ts';
import {
  matchIraqiExamSlot,
  roundIraqiHalfUp,
  stripCalcMetaFromNotes,
} from './gradeRules.ts';

export { stripCalcMetaFromNotes };

export type MonthlyCalcMode = 'exam_only' | 'average_with_daily';
export type EffortEntryMode = 'manual' | 'auto_effort';
export type TeacherWorkType = 'monthly' | 'term_effort';

export type MonthlyCalcRowStatus =
  | 'averaged'
  | 'exam_only'
  | 'exam_only_no_daily'
  | 'missing_exam'
  | 'missing_both';

export interface GradeCalcMeta {
  /** User-written notes with internal calculation markers removed */
  cleanNotes: string;
  /** Preserved raw monthly exam score before averaging with daily eval */
  rawExamScore: number | null;
  /** Daily evaluation score (scaled to maxScore) used in the last merge */
  dailyScoreUsed: number | null;
  /** Whether the stored monthly grade currently represents an averaged merge */
  monthlyMode: MonthlyCalcMode | null;
  /** Preserved m1 & m2 scores used in the last term effort auto-calculation */
  effortM1Used: number | null;
  effortM2Used: number | null;
  effortMode: EffortEntryMode | null;
}

const MONTHLY_META_REGEX = /\s*⟦أصل:([0-9.]+)\|يومي:([0-9.]+)⟧\s*/g;
const EFFORT_META_REGEX = /\s*⟦سعي:([0-9.]+)\+([0-9.]+)⟧\s*/g;

/**
 * Extracts preserved original scores and calculation mode from GradeRecord.notes.
 * This guarantees ZERO double-averaging and non-destructive switching between
 * "exam_only" and "average_with_daily" without adding extra Firestore collections.
 */
export function parseGradeCalcMeta(notes: string | null | undefined): GradeCalcMeta {
  const raw = String(notes || '');
  let rawExamScore: number | null = null;
  let dailyScoreUsed: number | null = null;
  let monthlyMode: MonthlyCalcMode | null = null;
  let effortM1Used: number | null = null;
  let effortM2Used: number | null = null;
  let effortMode: EffortEntryMode | null = null;

  MONTHLY_META_REGEX.lastIndex = 0;
  const mMatch = MONTHLY_META_REGEX.exec(raw);
  if (mMatch) {
    const rVal = Number(mMatch[1]);
    const dVal = Number(mMatch[2]);
    if (Number.isFinite(rVal)) rawExamScore = rVal;
    if (Number.isFinite(dVal)) dailyScoreUsed = dVal;
    if (rawExamScore !== null && dailyScoreUsed !== null) {
      monthlyMode = 'average_with_daily';
    }
  }

  EFFORT_META_REGEX.lastIndex = 0;
  const eMatch = EFFORT_META_REGEX.exec(raw);
  if (eMatch) {
    const m1Val = Number(eMatch[1]);
    const m2Val = Number(eMatch[2]);
    if (Number.isFinite(m1Val)) effortM1Used = m1Val;
    if (Number.isFinite(m2Val)) effortM2Used = m2Val;
    if (effortM1Used !== null && effortM2Used !== null) {
      effortMode = 'auto_effort';
    }
  }

  return {
    cleanNotes: stripCalcMetaFromNotes(raw),
    rawExamScore,
    dailyScoreUsed,
    monthlyMode,
    effortM1Used,
    effortM2Used,
    effortMode,
  };
}

function fmtMetaNum(val: number): string {
  const rounded = Math.round(val * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : String(rounded);
}

/**
 * Formats notes with preserved monthly raw exam + daily evaluation source tag.
 */
export function buildMonthlyMergedNotes(
  cleanNotes: string,
  rawExamScore: number,
  dailyScoreUsed: number
): string {
  const base = stripCalcMetaFromNotes(cleanNotes);
  const tag = `⟦أصل:${fmtMetaNum(rawExamScore)}|يومي:${fmtMetaNum(dailyScoreUsed)}⟧`;
  return base ? `${base} ${tag}` : tag;
}

/**
 * Formats notes with preserved term effort source scores (Month 1 + Month 2).
 */
export function buildEffortCalcNotes(
  cleanNotes: string,
  m1Score: number,
  m2Score: number
): string {
  const base = stripCalcMetaFromNotes(cleanNotes);
  const tag = `⟦سعي:${fmtMetaNum(m1Score)}+${fmtMetaNum(m2Score)}⟧`;
  return base ? `${base} ${tag}` : tag;
}

/**
 * Resolves the safe original raw exam score for a monthly grade row so
 * re-running "Exam + Daily / 2" NEVER double-averages an already-merged score.
 */
export function resolveRawMonthlyExamScore(
  storedScore: number | null,
  storedNotes: string | null | undefined
): number | null {
  const meta = parseGradeCalcMeta(storedNotes);
  if (meta.rawExamScore !== null && Number.isFinite(meta.rawExamScore)) {
    return meta.rawExamScore;
  }
  return storedScore !== null && Number.isFinite(storedScore) ? storedScore : null;
}

export interface MonthlyCalcRowInput {
  studentId: number;
  fullName: string;
  inquiryCode: string;
  sectionName: string;
  /** Daily evaluation overall percentage (0–100), or null if not evaluated */
  dailyEvalPercentage: number | null;
  /** Original raw monthly exam score (0–maxScore), or null if not entered */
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
 * Resolves the Iraqi semester effort exam slot key.
 */
export function resolveTermEffortSlot(
  semester: DailyEvalSemester
): 'sem1Average' | 'sem2Average' {
  return semester === 'sem1' ? 'sem1Average' : 'sem2Average';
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
 * Finds the matching term effort Exam record (سعي الفصل الأول / سعي الفصل الثاني).
 */
export function findMatchingTermEffortExam(
  exams: Exam[],
  semester: DailyEvalSemester
): Exam | null {
  const targetSlot = resolveTermEffortSlot(semester);
  return exams.find((ex) => matchIraqiExamSlot(ex.name) === targetSlot) ?? null;
}

/**
 * Scales a daily evaluation percentage (0–100) to the subject's maxScore.
 */
export function scaleDailyPercentageToMax(
  dailyPercentage: number | null | undefined,
  maxScore: number
): number | null {
  if (dailyPercentage === null || dailyPercentage === undefined || !Number.isFinite(dailyPercentage)) {
    return null;
  }
  const safeMax = Number.isFinite(maxScore) && maxScore > 0 ? maxScore : 100;
  const clamped = Math.min(100, Math.max(0, dailyPercentage));
  return Math.round((clamped / 100) * safeMax * 10) / 10;
}

/**
 * Single canonical formula for merging a monthly exam score with a daily evaluation score:
 *   (examScore + dailyScoreScaled) / 2  -> rounded via Iraqi half-up.
 * Returns null if EITHER input is missing or non-finite (never treats missing as 0 or partial).
 */
export function computeMergedMonthlyAverage(
  examScore: number | null | undefined,
  dailyScoreScaled: number | null | undefined,
  maxScore: number
): number | null {
  if (
    examScore === null ||
    examScore === undefined ||
    !Number.isFinite(examScore) ||
    dailyScoreScaled === null ||
    dailyScoreScaled === undefined ||
    !Number.isFinite(dailyScoreScaled)
  ) {
    return null;
  }
  const safeMax = Number.isFinite(maxScore) && maxScore > 0 ? maxScore : 100;
  const clampedExam = Math.min(safeMax, Math.max(0, examScore));
  const clampedDaily = Math.min(safeMax, Math.max(0, dailyScoreScaled));
  const rawAverage = (clampedExam + clampedDaily) / 2;
  return Math.min(safeMax, Math.max(0, roundIraqiHalfUp(rawAverage)));
}

/**
 * Returns true only when BOTH monthly exam score and daily evaluation score
 * are present so a merged monthly final grade may be entered or calculated.
 */
export function canEditMonthlyMergedFinalScore(
  examScore: number | null | undefined,
  dailyScoreScaled: number | null | undefined
): boolean {
  return (
    examScore !== null &&
    examScore !== undefined &&
    Number.isFinite(examScore) &&
    dailyScoreScaled !== null &&
    dailyScoreScaled !== undefined &&
    Number.isFinite(dailyScoreScaled)
  );
}

/**
 * Computes optional monthly final grade combining Daily Evaluation and Monthly Exam Score.
 *
 * Rules:
 * - In 'exam_only' mode: keeps examScore as-is (no averaging).
 * - In 'average_with_daily' mode:
 *   - Always expects the RAW exam score (never an already-merged score).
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
    const dailyScoreScaled = scaleDailyPercentageToMax(row.dailyEvalPercentage, maxScore);
    const hasDaily = dailyScoreScaled !== null;
    const hasExam =
      row.examScore !== null &&
      row.examScore !== undefined &&
      Number.isFinite(row.examScore);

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
      return {
        ...row,
        dailyScoreScaled: null,
        finalScore: null,
        delta: null,
        status: 'exam_only_no_daily',
        canApply: false,
      };
    }

    const finalScore = computeMergedMonthlyAverage(normalizedExam!, dailyScoreScaled, maxScore);
    if (finalScore === null) {
      examOnlyNoDailyCount += 1;
      return {
        ...row,
        dailyScoreScaled,
        finalScore: null,
        delta: null,
        status: 'exam_only_no_daily',
        canApply: false,
      };
    }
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

export interface TermEffortRowInput {
  studentId: number;
  m1Score: number | null;
  m1Status: GradeStatus | null;
  m2Score: number | null;
  m2Status: GradeStatus | null;
  existingEffortScore: number | null;
  existingEffortStatus: GradeStatus | null;
  existingEffortNotes: string;
}

export interface TermEffortRowCalc {
  studentId: number;
  m1ApprovedScore: number | null;
  m2ApprovedScore: number | null;
  computedScore: number | null;
  canCalculate: boolean;
  /** True if either m1 or m2 is present but not yet approved/published */
  hasUnapprovedSource: boolean;
  /** True if stored effort already matches the exact m1 + m2 source (prevents duplicate calc) */
  alreadySynced: boolean;
  /** True if a published effort's source changed and requires teacher review + republish */
  needsReviewAfterSourceChange: boolean;
}

function isApprovedSourceStatus(status: GradeStatus | null): boolean {
  return status === 'published' || status === 'ready';
}

/**
 * Computes automatic term effort = (Month 1 final + Month 2 final) / 2 (Iraqi half-up).
 * Never silently alters published effort grades and flags already-synced rows so
 * teachers cannot accidentally double-calculate.
 */
export function computeTermEffortRow(
  input: TermEffortRowInput,
  maxScore: number,
  requireApprovedSources = false
): TermEffortRowCalc {
  const safeMax = Number.isFinite(maxScore) && maxScore > 0 ? maxScore : 100;
  const m1Valid = input.m1Score !== null && Number.isFinite(input.m1Score);
  const m2Valid = input.m2Score !== null && Number.isFinite(input.m2Score);
  const m1Ok = m1Valid && (!requireApprovedSources || isApprovedSourceStatus(input.m1Status));
  const m2Ok = m2Valid && (!requireApprovedSources || isApprovedSourceStatus(input.m2Status));
  const hasUnapprovedSource =
    requireApprovedSources &&
    ((m1Valid && !isApprovedSourceStatus(input.m1Status)) ||
      (m2Valid && !isApprovedSourceStatus(input.m2Status)));

  if (!m1Ok || !m2Ok) {
    return {
      studentId: input.studentId,
      m1ApprovedScore: m1Ok ? input.m1Score : null,
      m2ApprovedScore: m2Ok ? input.m2Score : null,
      computedScore: null,
      canCalculate: false,
      hasUnapprovedSource,
      alreadySynced: false,
      needsReviewAfterSourceChange: false,
    };
  }

  const m1 = Math.min(safeMax, Math.max(0, input.m1Score!));
  const m2 = Math.min(safeMax, Math.max(0, input.m2Score!));
  const computedScore = Math.min(safeMax, Math.max(0, roundIraqiHalfUp((m1 + m2) / 2)));

  const meta = parseGradeCalcMeta(input.existingEffortNotes);
  const sameScore =
    input.existingEffortScore !== null &&
    roundIraqiHalfUp(input.existingEffortScore) === computedScore;
  const sameSourceMeta =
    meta.effortM1Used !== null &&
    meta.effortM2Used !== null &&
    Math.abs(meta.effortM1Used - m1) < 0.01 &&
    Math.abs(meta.effortM2Used - m2) < 0.01;

  const alreadySynced = sameScore && (sameSourceMeta || input.existingEffortStatus !== null && meta.effortMode === null && sameScore);
  const needsReviewAfterSourceChange =
    input.existingEffortStatus === 'published' &&
    input.existingEffortScore !== null &&
    !alreadySynced &&
    (meta.effortMode === 'auto_effort' || !sameScore);

  return {
    studentId: input.studentId,
    m1ApprovedScore: m1,
    m2ApprovedScore: m2,
    computedScore,
    canCalculate: true,
    hasUnapprovedSource: false,
    alreadySynced,
    needsReviewAfterSourceChange,
  };
}

/**
 * Checks whether a stored grade status maps to the teacher's simplified workflow label.
 * Whenever a numeric score is saved, NEVER return 'غير محفوظ' — show 'محفوظ' (or 'منشورة' / 'مسحوبة').
 */
export function getTeacherGradeStatusDisplay(
  status: GradeStatus | null,
  hasScore?: boolean
): {
  label: string;
  key: 'empty' | 'draft' | 'saved' | 'published' | 'withdrawn';
} {
  if (hasScore === false) return { label: 'غير محفوظ', key: 'empty' };
  if (!status) {
    return hasScore ? { label: 'محفوظ', key: 'draft' } : { label: 'غير محفوظ', key: 'empty' };
  }
  if (status === 'published') return { label: 'منشورة', key: 'published' };
  if (status === 'withdrawn') return { label: 'مسحوبة', key: 'withdrawn' };
  return { label: 'محفوظ', key: 'draft' };
}

export interface AdvisoryGradeWarning {
  kind:
    | 'manual_effort_mismatch'
    | 'missing_effort_source'
    | 'monthly_affects_effort'
    | 'monthly_merge_mismatch'
    | 'missing_monthly_merge_source';
  expectedScore: number | null;
  actualScore: number;
  difference: number | null;
  message: string;
}

/**
 * Pure advisory consistency checker for teachers (NEVER blocks saving or mutates scores).
 * - Checks manual term effort against (M1 + M2) / 2.
 * - Checks monthly score edits against an already-saved term effort for that semester.
 * - Checks merged monthly score against (rawExam + dailyScaled) / 2.
 */
export function buildAdvisoryGradeWarning(params: {
  workType: TeacherWorkType;
  monthlyMode?: MonthlyCalcMode;
  effortMode?: EffortEntryMode;
  semester: DailyEvalSemester;
  month?: DailyEvalMonth;
  enteredScore: number | null;
  /** Optional explicit/saved final score in the Final field (for average_with_daily mode). */
  finalScoreEntered?: number | null;
  storedScore?: number | null;
  m1Score?: number | null;
  m2Score?: number | null;
  savedEffortScore?: number | null;
  dailyScaledScore?: number | null;
  maxScore: number;
}): AdvisoryGradeWarning | null {
  const safeMax = Number.isFinite(params.maxScore) && params.maxScore > 0 ? params.maxScore : 100;
  const termLabel = params.semester === 'sem1' ? 'الفصل الأول' : 'الفصل الثاني';

  // 1) Term Effort entered: warn if Month 1 / Month 2 is missing OR mismatches (M1 + M2) / 2
  if (params.workType === 'term_effort') {
    if (params.enteredScore !== null && Number.isFinite(params.enteredScore)) {
      const hasM1 =
        params.m1Score !== null &&
        params.m1Score !== undefined &&
        Number.isFinite(params.m1Score);
      const hasM2 =
        params.m2Score !== null &&
        params.m2Score !== undefined &&
        Number.isFinite(params.m2Score);
      const enteredRounded = roundIraqiHalfUp(params.enteredScore);

      if (!hasM1 || !hasM2) {
        const missingMsg =
          !hasM1 && !hasM2
            ? 'درجتا الشهر الأول والثاني غير متوفرتين.'
            : !hasM1
              ? 'درجة الشهر الأول غير متوفرة.'
              : 'درجة الشهر الثاني غير متوفرة.';
        return {
          kind: 'missing_effort_source',
          expectedScore: null,
          actualScore: enteredRounded,
          difference: null,
          message: `تنبيه: ${missingMsg}`,
        };
      }

      const expected = Math.min(
        safeMax,
        Math.max(0, roundIraqiHalfUp((params.m1Score! + params.m2Score!) / 2))
      );
      const diff = Math.round((enteredRounded - expected) * 10) / 10;
      if (diff !== 0) {
        const sign = diff > 0 ? `+${diff}` : String(diff);
        return {
          kind: 'manual_effort_mismatch',
          expectedScore: expected,
          actualScore: enteredRounded,
          difference: diff,
          message: `الدرجة المدخلة (${enteredRounded}) لا تطابق السعي المتوقع (${expected}) من الشهر الأول (${fmtMetaNum(params.m1Score!)}) والثاني (${fmtMetaNum(params.m2Score!)}) — فرق ${sign}.`,
        };
      }
    }
    return null;
  }

  // 2) Monthly exam edited when a saved term effort already exists OR merged final differs
  if (params.workType === 'monthly') {
    const expectedMerged =
      params.monthlyMode === 'average_with_daily'
        ? computeMergedMonthlyAverage(params.enteredScore, params.dailyScaledScore, safeMax)
        : null;

    const actualFinalToCheck =
      params.monthlyMode === 'average_with_daily'
        ? params.finalScoreEntered !== undefined
          ? params.finalScoreEntered
          : (params.storedScore ?? null)
        : null;

    if (
      params.monthlyMode === 'average_with_daily' &&
      params.finalScoreEntered !== null &&
      params.finalScoreEntered !== undefined &&
      Number.isFinite(params.finalScoreEntered) &&
      !canEditMonthlyMergedFinalScore(params.enteredScore, params.dailyScaledScore)
    ) {
      const hasExam = params.enteredScore !== null && params.enteredScore !== undefined && Number.isFinite(params.enteredScore);
      const hasDaily = params.dailyScaledScore !== null && params.dailyScaledScore !== undefined && Number.isFinite(params.dailyScaledScore);
      const missingText =
        !hasExam && !hasDaily
          ? 'درجتا الامتحان والتقييم اليومي غير متوفرتين.'
          : !hasExam
            ? 'درجة الامتحان غير متوفرة.'
            : 'درجة التقييم اليومي غير متوفرة.';
      return {
        kind: 'missing_monthly_merge_source',
        expectedScore: null,
        actualScore: roundIraqiHalfUp(params.finalScoreEntered),
        difference: null,
        message: `تنبيه: لا يمكن اعتماد الدرجة النهائية لأن ${missingText}`,
      };
    }

    if (
      params.monthlyMode === 'average_with_daily' &&
      expectedMerged !== null &&
      actualFinalToCheck !== null &&
      Number.isFinite(actualFinalToCheck)
    ) {
      const actualR = roundIraqiHalfUp(actualFinalToCheck);
      if (actualR !== expectedMerged) {
        const diff = Math.round((actualR - expectedMerged) * 10) / 10;
        return {
          kind: 'monthly_merge_mismatch',
          expectedScore: expectedMerged,
          actualScore: actualR,
          difference: diff,
          message: `تنبيه: حاصل جمع وقسمة الدرجتين (${fmtMetaNum(params.enteredScore!)} و ${fmtMetaNum(params.dailyScaledScore!)}) هو ${expectedMerged} وليس ${actualR}.`,
        };
      }
    }

    const effectiveMonthlyScore =
      params.monthlyMode === 'average_with_daily'
        ? actualFinalToCheck !== null && Number.isFinite(actualFinalToCheck)
          ? roundIraqiHalfUp(actualFinalToCheck)
          : expectedMerged
        : params.enteredScore;

    if (
      params.savedEffortScore !== null &&
      params.savedEffortScore !== undefined &&
      Number.isFinite(params.savedEffortScore) &&
      effectiveMonthlyScore !== null &&
      Number.isFinite(effectiveMonthlyScore)
    ) {
      const otherMonth = params.month === 'm1' ? params.m2Score : params.m1Score;
      if (otherMonth !== null && otherMonth !== undefined && Number.isFinite(otherMonth)) {
        const expectedEffort = Math.min(
          safeMax,
          Math.max(0, roundIraqiHalfUp((effectiveMonthlyScore + otherMonth) / 2))
        );
        const savedR = roundIraqiHalfUp(params.savedEffortScore);
        const diff = Math.round((savedR - expectedEffort) * 10) / 10;
        if (diff !== 0) {
          return {
            kind: 'monthly_affects_effort',
            expectedScore: expectedEffort,
            actualScore: savedR,
            difference: diff,
            message: `سعي ${termLabel} المحفوظ (${savedR}) يختلف عن السعي المتوقع بعد التعديل (${expectedEffort}).`,
          };
        }
      }
    }
  }

  return null;
}

/**
 * Checks whether a persisted monthly calculation needs teacher review because
 * either the preserved raw score or the daily evaluation changed since last merge.
 */
export function checkMonthlyNeedsReview(params: {
  storedScore: number | null;
  storedStatus: GradeStatus | null;
  storedNotes: string;
  currentRawExamScore: number | null;
  currentDailyScoreScaled: number | null;
  mode: MonthlyCalcMode;
}): boolean {
  const meta = parseGradeCalcMeta(params.storedNotes);
  if (params.storedScore === null || params.storedStatus !== 'published') return false;
  if (params.mode === 'average_with_daily') {
    const expected = computeMergedMonthlyAverage(
      params.currentRawExamScore,
      params.currentDailyScoreScaled,
      Math.max(params.storedScore, params.currentRawExamScore ?? 0, params.currentDailyScoreScaled ?? 0, 100)
    );
    if (expected === null) return false;
    if (meta.monthlyMode === 'average_with_daily') {
      const sourceChanged =
        (meta.rawExamScore !== null && Math.abs(meta.rawExamScore - params.currentRawExamScore!) >= 0.01) ||
        (meta.dailyScoreUsed !== null && Math.abs(meta.dailyScoreUsed - params.currentDailyScoreScaled!) >= 0.01);
      return sourceChanged || roundIraqiHalfUp(params.storedScore) !== expected;
    }
    return roundIraqiHalfUp(params.storedScore) !== expected;
  }
  // mode === 'exam_only'
  if (meta.monthlyMode === 'average_with_daily' && meta.rawExamScore !== null) {
    return roundIraqiHalfUp(params.storedScore) !== roundIraqiHalfUp(meta.rawExamScore);
  }
  return false;
}
