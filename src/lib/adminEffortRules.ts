import {
  evaluateIraqiExemptions,
  evaluateIraqiGrade6Qualification,
  matchIraqiExamSlot,
  roundIraqiHalfUp,
  type IraqiExemptionRuleConfig,
} from './gradeRules.ts';
import type { Exam, GradeRecord, Subject } from '../types/school.ts';

type IraqiExamSlot = NonNullable<ReturnType<typeof matchIraqiExamSlot>>;

export type AdminEffortExamKind = 'sem1' | 'sem2' | 'annual';

export interface AdminEffortSourceCell {
  slot: IraqiExamSlot;
  shortLabel: string;
  label: string;
  score: number | null;
  missingAlert: boolean;
}

export interface AdminEffortWarning {
  kind: 'missing_source' | 'mismatch';
  expectedScore: number | null;
  enteredScore: number | null;
  difference: number | null;
  message: string;
}

export interface AdminEffortEvaluation {
  effortKind: AdminEffortExamKind;
  sources: AdminEffortSourceCell[];
  computedScore: number | null;
  isComplete: boolean;
  missingLabels: string[];
  warning: AdminEffortWarning | null;
}

export interface AdminAnnualOutcome {
  kind:
    | 'exempt_general'
    | 'exempt_individual'
    | 'numeric'
    | 'qualified'
    | 'not_qualified'
    | 'incomplete';
  label: string;
  numericScore: number | null;
  detail: string | null;
}

export function resolveAdminEffortExamKind(examName: string | null | undefined): AdminEffortExamKind | null {
  if (!examName) return null;
  const slot = matchIraqiExamSlot(examName);
  if (slot === 'sem1Average') return 'sem1';
  if (slot === 'sem2Average') return 'sem2';
  if (slot === 'annualEffort') return 'annual';
  return null;
}

export function getAdminEffortTargetKey(kind: AdminEffortExamKind): 'sem1Average' | 'sem2Average' | 'annualEffort' {
  if (kind === 'sem1') return 'sem1Average';
  if (kind === 'sem2') return 'sem2Average';
  return 'annualEffort';
}

export function getAdminEffortTitle(kind: AdminEffortExamKind): string {
  if (kind === 'sem1') return 'سعي الفصل الأول';
  if (kind === 'sem2') return 'سعي الفصل الثاني';
  return 'السعي السنوي';
}

function getSourceDefs(kind: AdminEffortExamKind): Array<{
  slot: IraqiExamSlot;
  shortLabel: string;
  label: string;
}> {
  if (kind === 'sem1') {
    return [
      { slot: 'sem1Month1', shortLabel: 'ش1', label: 'الشهر الأول' },
      { slot: 'sem1Month2', shortLabel: 'ش2', label: 'الشهر الثاني' },
    ];
  }
  if (kind === 'sem2') {
    return [
      { slot: 'sem2Month1', shortLabel: 'ش1', label: 'الشهر الأول' },
      { slot: 'sem2Month2', shortLabel: 'ش2', label: 'الشهر الثاني' },
    ];
  }
  return [
    { slot: 'sem1Average', shortLabel: 'سعي1', label: 'سعي الفصل الأول' },
    { slot: 'midyear', shortLabel: 'ن.س', label: 'نصف السنة' },
    { slot: 'sem2Average', shortLabel: 'سعي2', label: 'سعي الفصل الثاني' },
  ];
}

export function computeAdminEffortEvaluation(params: {
  effortKind: AdminEffortExamKind;
  scoresBySlot: Partial<Record<IraqiExamSlot, number | null | undefined>>;
  enteredScore: number | null;
}): AdminEffortEvaluation {
  const { effortKind, scoresBySlot, enteredScore } = params;
  const defs = getSourceDefs(effortKind);

  const normalizedScores = defs.map((def) => {
    const raw = scoresBySlot[def.slot];
    return typeof raw === 'number' && Number.isFinite(raw) ? roundIraqiHalfUp(raw) : null;
  });

  const hasAnyOtherSource = (idx: number) =>
    normalizedScores.some((val, i) => i !== idx && val !== null);
  const hasEntered = typeof enteredScore === 'number' && Number.isFinite(enteredScore);

  const sources: AdminEffortSourceCell[] = defs.map((def, idx) => ({
    slot: def.slot,
    shortLabel: def.shortLabel,
    label: def.label,
    score: normalizedScores[idx],
    missingAlert:
      normalizedScores[idx] === null && (hasAnyOtherSource(idx) || hasEntered),
  }));

  const missingLabels = sources
    .filter((s) => s.score === null)
    .map((s) => s.label);
  const isComplete = missingLabels.length === 0;

  let computedScore: number | null = null;
  if (isComplete) {
    const sum = sources.reduce((acc, s) => acc + (s.score ?? 0), 0);
    computedScore = roundIraqiHalfUp(sum / sources.length);
  }

  let warning: AdminEffortWarning | null = null;
  if (hasEntered) {
    const cleanEntered = roundIraqiHalfUp(enteredScore);
    if (!isComplete) {
      warning = {
        kind: 'missing_source',
        expectedScore: null,
        enteredScore: cleanEntered,
        difference: null,
        message:
          missingLabels.length === 1
            ? `تنبيه: درجة ${missingLabels[0]} غير متوفرة.`
            : `تنبيه: درجات مطلوبة غير متوفرة (${missingLabels.join('، ')}).`,
      };
    } else if (computedScore !== null && Math.abs(cleanEntered - computedScore) > 0.001) {
      const diff = Math.round((cleanEntered - computedScore) * 100) / 100;
      warning = {
        kind: 'mismatch',
        expectedScore: computedScore,
        enteredScore: cleanEntered,
        difference: diff,
        message: `تنبيه: الدرجة المدخلة (${cleanEntered}) تختلف عن المحسوبة (${computedScore}) — فرق ${Math.abs(diff)}.`,
      };
    }
  }

  return {
    effortKind,
    sources,
    computedScore,
    isComplete,
    missingLabels,
    warning,
  };
}

export function buildStudentSlotScoresMap(params: {
  studentGrades: GradeRecord[];
  examsById: Map<number, Exam>;
}): Partial<Record<IraqiExamSlot, number>> {
  const { studentGrades, examsById } = params;
  const out: Partial<Record<IraqiExamSlot, number>> = {};
  for (const g of studentGrades) {
    if (g.score === null || g.score === undefined || !Number.isFinite(g.score)) continue;
    const exam = examsById.get(g.examId);
    if (!exam) continue;
    const slot = matchIraqiExamSlot(exam.name);
    if (slot) {
      out[slot] = g.score;
    }
  }
  return out;
}

export function resolveAdminAnnualOutcome(params: {
  isMinisterial: boolean;
  subjectId: number;
  classSubjects: Subject[];
  annualEffortBySubjectId: Map<number, number>;
  exemptionRules: IraqiExemptionRuleConfig;
  grade6Rules: { maxFailSubjects: number; decisionBonus: number };
}): AdminAnnualOutcome {
  const {
    isMinisterial,
    subjectId,
    classSubjects,
    annualEffortBySubjectId,
    exemptionRules,
    grade6Rules,
  } = params;

  if (isMinisterial) {
    const evalRes = evaluateIraqiGrade6Qualification({
      subjects: classSubjects,
      annualEffortBySubjectId,
      maxFailSubjects: grade6Rules.maxFailSubjects,
      decisionBonus: grade6Rules.decisionBonus,
    });
    const subjectItem = evalRes.subjectDecisions.find((s) => s.subjectId === subjectId);
    if (!subjectItem || subjectItem.annualEffort === null) {
      return {
        kind: 'incomplete',
        label: '—',
        numericScore: null,
        detail: 'بانتظار السعي السنوي',
      };
    }
    if (evalRes.overallDecision === 'qualified') {
      return {
        kind: 'qualified',
        label: 'مؤهل',
        numericScore: subjectItem.annualEffort,
        detail: evalRes.bonusUsed > 0 ? `قرار ${evalRes.bonusUsed}` : 'مؤهل وزارياً',
      };
    }
    if (evalRes.overallDecision === 'not_qualified') {
      return {
        kind: 'not_qualified',
        label: 'غير مؤهل',
        numericScore: subjectItem.annualEffort,
        detail: 'غير مؤهل وزارياً',
      };
    }
    // Subject has a recorded score while some other class subjects still lack annual effort
    return {
      kind: subjectItem.decision === 'qualified' ? 'qualified' : 'not_qualified',
      label: subjectItem.decision === 'qualified' ? 'مؤهل' : 'غير مؤهل',
      numericScore: subjectItem.annualEffort,
      detail: 'للمادة (بقية المواد غير مكتملة)',
    };
  }

  const exemptRes = evaluateIraqiExemptions({
    isMinisterial: false,
    subjects: classSubjects,
    annualEffortBySubjectId,
    rules: exemptionRules,
  });
  const subjectItem = exemptRes.subjectDecisions.find((s) => s.subjectId === subjectId);
  if (exemptRes.overallDecision === 'exempt') {
    return {
      kind: 'exempt_general',
      label: 'معفو',
      numericScore: subjectItem?.annualEffort ?? null,
      detail: 'إعفاء عام',
    };
  }
  if (!subjectItem || subjectItem.annualEffort === null) {
    return {
      kind: 'incomplete',
      label: '—',
      numericScore: null,
      detail: 'بانتظار السعي السنوي',
    };
  }
  if (subjectItem.decision === 'exempt') {
    return {
      kind: 'exempt_individual',
      label: 'معفو',
      numericScore: subjectItem.annualEffort,
      detail: 'إعفاء فردي',
    };
  }
  return {
    kind: 'numeric',
    label: String(subjectItem.annualEffort),
    numericScore: subjectItem.annualEffort,
    detail: null,
  };
}

export interface ExemptionRegisterRow {
  studentId: number;
  fullName: string;
  sectionName: string;
  subjectCellById: Record<number, 'معفى' | ''>;
  generalExemptionLabel: 'إعفاء عام' | '';
  isGeneralExempt: boolean;
  exemptSubjectsCount: number;
}

export interface ExemptionRegisterSummary {
  rows: ExemptionRegisterRow[];
  totalExemptStudents: number;
  generalExemptCount: number;
  individualOnlyCount: number;
}

/**
 * Builds the read-only exemption register rows for the Principal's inspection view:
 * - Only includes students who earned general exemption OR at least one individual subject exemption.
 * - Exempt subject cells contain "معفى"; non-exempt subject cells stay strictly empty "".
 * - The "الإعفاء العام" column contains "إعفاء عام" ONLY for students with general exemption; otherwise "".
 */
export function buildExemptionRegisterRows(params: {
  isMinisterial: boolean;
  students: Array<{ id: number; fullName: string; sectionName: string }>;
  subjects: Subject[];
  annualEffortByStudentId: Map<number, Map<number, number>>;
  rules: IraqiExemptionRuleConfig;
}): ExemptionRegisterSummary {
  const { isMinisterial, students, subjects, annualEffortByStudentId, rules } = params;
  if (isMinisterial || students.length === 0 || subjects.length === 0) {
    return {
      rows: [],
      totalExemptStudents: 0,
      generalExemptCount: 0,
      individualOnlyCount: 0,
    };
  }

  const rows: ExemptionRegisterRow[] = [];
  let generalExemptCount = 0;
  let individualOnlyCount = 0;

  for (const stu of students) {
    const effortsMap = annualEffortByStudentId.get(stu.id) ?? new Map<number, number>();
    const evalRes = evaluateIraqiExemptions({
      isMinisterial: false,
      subjects,
      annualEffortBySubjectId: effortsMap,
      rules,
    });
    const isGeneralExempt = evalRes.overallDecision === 'exempt';
    const subjectCellById: Record<number, 'معفى' | ''> = {};
    let exemptSubjectsCount = 0;

    for (const sub of subjects) {
      const subEval = evalRes.subjectDecisions.find((d) => d.subjectId === sub.id);
      if (isGeneralExempt || subEval?.decision === 'exempt') {
        subjectCellById[sub.id] = 'معفى';
        exemptSubjectsCount += 1;
      } else {
        subjectCellById[sub.id] = '';
      }
    }

    if (!isGeneralExempt && exemptSubjectsCount === 0) {
      continue;
    }

    if (isGeneralExempt) generalExemptCount += 1;
    else individualOnlyCount += 1;

    rows.push({
      studentId: stu.id,
      fullName: stu.fullName,
      sectionName: stu.sectionName,
      subjectCellById,
      generalExemptionLabel: isGeneralExempt ? 'إعفاء عام' : '',
      isGeneralExempt,
      exemptSubjectsCount,
    });
  }

  return {
    rows,
    totalExemptStudents: rows.length,
    generalExemptCount,
    individualOnlyCount,
  };
}

export const MINISTERIAL_QUAL_EXAM_ID = '__ministerial_qual__';

export interface FinalExamExemptionEval {
  annualEffort: number | null;
  isGeneralExempt: boolean;
  isIndividualExempt: boolean;
  isExempt: boolean;
  reason: 'general' | 'individual' | null;
  label: 'معفو' | '';
  detail: string | null;
  /** True when the entered score on the final exam equals the student's annual effort (valid, no warning). */
  matchesAnnualEffort: boolean;
  /** Annual effort automatically repeated in the Final Grade column when exempt. */
  autoFinalGrade: number | null;
  warning: {
    kind: 'missing_annual' | 'score_on_exempt';
    message: string;
  } | null;
}

/**
 * Evaluates a student's exemption state on the "الامتحان النهائي" sheet for non-ministerial
 * classes (4th & 5th grades) using the student's annual effort scores.
 * - If annual effort >= individualMin (default 90) or student earns general exemption,
 *   the student is marked "معفو" (still allowing explicit principal override/editing).
 * - Raises non-blocking warnings when annual effort is missing or when a numeric score is
 *   entered for an exempt student.
 */
export function resolveFinalExamExemptionEval(params: {
  isMinisterial: boolean;
  subjectId: number;
  classSubjects: Subject[];
  annualEffortBySubjectId: Map<number, number>;
  rules: IraqiExemptionRuleConfig;
  enteredExamScore: number | null;
}): FinalExamExemptionEval {
  const {
    isMinisterial,
    subjectId,
    classSubjects,
    annualEffortBySubjectId,
    rules,
    enteredExamScore,
  } = params;

  if (isMinisterial) {
    return {
      annualEffort: null,
      isGeneralExempt: false,
      isIndividualExempt: false,
      isExempt: false,
      reason: null,
      label: '',
      detail: null,
      matchesAnnualEffort: false,
      autoFinalGrade: null,
      warning: null,
    };
  }

  const rawAnnual = annualEffortBySubjectId.get(subjectId);
  const annualEffort =
    typeof rawAnnual === 'number' && Number.isFinite(rawAnnual)
      ? roundIraqiHalfUp(rawAnnual)
      : null;

  const evalRes = evaluateIraqiExemptions({
    isMinisterial: false,
    subjects: classSubjects,
    annualEffortBySubjectId,
    rules,
  });

  const isGeneralExempt = evalRes.overallDecision === 'exempt';
  const subjectEval = evalRes.subjectDecisions.find((d) => d.subjectId === subjectId);
  const isIndividualExempt = !isGeneralExempt && subjectEval?.decision === 'exempt';
  const isExempt = isGeneralExempt || isIndividualExempt;
  const reason: 'general' | 'individual' | null = isGeneralExempt
    ? 'general'
    : isIndividualExempt
      ? 'individual'
      : null;

  const hasEnteredScore =
    typeof enteredExamScore === 'number' && Number.isFinite(enteredExamScore);
  const cleanEntered = hasEnteredScore ? roundIraqiHalfUp(enteredExamScore) : null;
  const matchesAnnualEffort =
    isExempt &&
    annualEffort !== null &&
    cleanEntered !== null &&
    cleanEntered === annualEffort;

  let warning: FinalExamExemptionEval['warning'] = null;
  if (isExempt && cleanEntered !== null) {
    if (annualEffort !== null && cleanEntered !== annualEffort) {
      warning = {
        kind: 'score_on_exempt',
        message: isGeneralExempt
          ? `تنبيه: الطالب حاصل على إعفاء عام — الدرجة المفترضة هي ${annualEffort} (مطابقة للسعي السنوي) وليست ${cleanEntered}.`
          : `تنبيه: الطالب معفو فردياً — الدرجة المفترضة هي ${annualEffort} (مطابقة للسعي السنوي) وليست ${cleanEntered}.`,
      };
    }
    // When cleanEntered === annualEffort, (annual + exam) / 2 === annual -> mathematically identical to "معفو", no warning!
  } else if (annualEffort === null) {
    warning = {
      kind: 'missing_annual',
      message: hasEnteredScore
        ? 'تنبيه: درجة السعي السنوي غير متوفرة للتحقق من الإعفاء.'
        : 'تنبيه: السعي السنوي غير مدخل.',
    };
  }

  return {
    annualEffort,
    isGeneralExempt,
    isIndividualExempt,
    isExempt,
    reason,
    label: isExempt ? 'معفو' : '',
    detail: isGeneralExempt
      ? 'إعفاء عام'
      : isIndividualExempt
        ? `إعفاء فردي (${annualEffort} ≥ ${rules.individualMin})`
        : null,
    matchesAnnualEffort,
    autoFinalGrade: isExempt && annualEffort !== null ? annualEffort : null,
    warning,
  };
}

export interface QualificationRegisterRow {
  studentId: number;
  fullName: string;
  sectionName: string;
  subjectCellById: Record<number, 'مؤهل' | 'غير مؤهل' | ''>;
  overallLabel: 'مؤهل' | 'غير مؤهل' | '';
  isOverallQualified: boolean;
  isIncomplete: boolean;
  bonusUsed: number;
  rawFailingCount: number;
  remainingFailingCount: number;
}

export interface QualificationRegisterSummary {
  rows: QualificationRegisterRow[];
  totalStudents: number;
  qualifiedCount: number;
  notQualifiedCount: number;
  incompleteCount: number;
}

/**
 * Builds the read-only A4 qualification register rows for Sixth Grade Ministerial classes
 * using approved Iraqi qualification rules (maxFailSubjects + decisionBonus), optionally
 * honoring explicit manual qualification overrides.
 */
export function buildQualificationRegisterRows(params: {
  isMinisterial: boolean;
  students: Array<{ id: number; fullName: string; sectionName: string }>;
  subjects: Subject[];
  annualEffortByStudentId: Map<number, Map<number, number>>;
  manualSubjectDecisionsByStudentId?: Map<number, Map<number, 'qualified' | 'not_qualified'>>;
  manualOverallByStudentId?: Map<number, 'qualified' | 'not_qualified'>;
  maxFailSubjects: number;
  decisionBonus: number;
}): QualificationRegisterSummary {
  const {
    isMinisterial,
    students,
    subjects,
    annualEffortByStudentId,
    manualSubjectDecisionsByStudentId,
    manualOverallByStudentId,
    maxFailSubjects,
    decisionBonus,
  } = params;

  if (!isMinisterial || students.length === 0 || subjects.length === 0) {
    return {
      rows: [],
      totalStudents: 0,
      qualifiedCount: 0,
      notQualifiedCount: 0,
      incompleteCount: 0,
    };
  }

  const rows: QualificationRegisterRow[] = [];
  let qualifiedCount = 0;
  let notQualifiedCount = 0;
  let incompleteCount = 0;

  for (const stu of students) {
    const effortsMap = annualEffortByStudentId.get(stu.id) ?? new Map<number, number>();
    const manualSubjMap = manualSubjectDecisionsByStudentId?.get(stu.id);
    const manualOverall = manualOverallByStudentId?.get(stu.id);

    const evalRes = evaluateIraqiGrade6Qualification({
      subjects,
      annualEffortBySubjectId: effortsMap,
      maxFailSubjects,
      decisionBonus,
    });

    const subjectCellById: Record<number, 'مؤهل' | 'غير مؤهل' | ''> = {};
    for (const sub of subjects) {
      const manualDec = manualSubjMap?.get(sub.id);
      if (manualDec === 'qualified') {
        subjectCellById[sub.id] = 'مؤهل';
      } else if (manualDec === 'not_qualified') {
        subjectCellById[sub.id] = 'غير مؤهل';
      } else {
        const subEval = evalRes.subjectDecisions.find((d) => d.subjectId === sub.id);
        if (subEval?.decision === 'qualified') subjectCellById[sub.id] = 'مؤهل';
        else if (subEval?.decision === 'not_qualified') subjectCellById[sub.id] = 'غير مؤهل';
        else subjectCellById[sub.id] = '';
      }
    }

    const effectiveOverall = manualOverall ?? evalRes.overallDecision;
    const overallLabel: 'مؤهل' | 'غير مؤهل' | '' =
      effectiveOverall === 'qualified'
        ? 'مؤهل'
        : effectiveOverall === 'not_qualified'
          ? 'غير مؤهل'
          : '';
    const isOverallQualified = overallLabel === 'مؤهل';
    const isIncomplete = overallLabel === '';

    if (overallLabel === 'مؤهل') qualifiedCount += 1;
    else if (overallLabel === 'غير مؤهل') notQualifiedCount += 1;
    else incompleteCount += 1;

    rows.push({
      studentId: stu.id,
      fullName: stu.fullName,
      sectionName: stu.sectionName,
      subjectCellById,
      overallLabel,
      isOverallQualified,
      isIncomplete,
      bonusUsed: evalRes.bonusUsed,
      rawFailingCount: evalRes.rawFailingCount,
      remainingFailingCount: evalRes.remainingFailingCount,
    });
  }

  return {
    rows,
    totalStudents: rows.length,
    qualifiedCount,
    notQualifiedCount,
    incompleteCount,
  };
}

export interface FinalGradeRowEvaluation {
  annualEffort: number | null;
  finalExamScore: number | null;
  /** 'معفو' for exempt students, formatted score for non-exempt, null when missing. */
  finalExamDisplay: string;
  isExempt: boolean;
  isGeneralExempt: boolean;
  isIndividualExempt: boolean;
  /** Computed Final Grade: annualEffort if exempt, else roundIraqiHalfUp((annualEffort + finalExam) / 2), else null. */
  computedFinalGrade: number | null;
  /** True when the final grade is fixed/read-only (exempt student with known annual effort). */
  isLocked: boolean;
  missingAnnual: boolean;
  missingFinalExam: boolean;
}

/**
 * Evaluates a single student's Final Grade row (الدرجة النهائية) for non-ministerial classes:
 * - If exempt (general avg >= 85 with all subjects >= 75, OR individual >= 90):
 *     finalExamDisplay = 'معفو', computedFinalGrade = annualEffort (repeats effort score).
 * - If NOT exempt:
 *     finalExamDisplay = numeric score (or ''), computedFinalGrade = (annualEffort + finalExam) / 2
 *     when BOTH scores are present; otherwise null.
 */
export function computeFinalGradeRowEvaluation(params: {
  annualEffort: number | null;
  finalExamScore: number | null;
  isExempt: boolean;
  isGeneralExempt: boolean;
  isIndividualExempt: boolean;
}): FinalGradeRowEvaluation {
  const { annualEffort, finalExamScore, isExempt, isGeneralExempt, isIndividualExempt } = params;
  const cleanAnnual =
    typeof annualEffort === 'number' && Number.isFinite(annualEffort)
      ? roundIraqiHalfUp(annualEffort)
      : null;
  const cleanExam =
    typeof finalExamScore === 'number' && Number.isFinite(finalExamScore)
      ? roundIraqiHalfUp(finalExamScore)
      : null;

  if (isExempt) {
    return {
      annualEffort: cleanAnnual,
      finalExamScore: null,
      finalExamDisplay: 'معفو',
      isExempt: true,
      isGeneralExempt,
      isIndividualExempt,
      computedFinalGrade: cleanAnnual,
      isLocked: cleanAnnual !== null,
      missingAnnual: cleanAnnual === null,
      missingFinalExam: false,
    };
  }

  const computed =
    cleanAnnual !== null && cleanExam !== null
      ? roundIraqiHalfUp((cleanAnnual + cleanExam) / 2)
      : null;

  return {
    annualEffort: cleanAnnual,
    finalExamScore: cleanExam,
    finalExamDisplay: cleanExam !== null ? String(cleanExam) : '',
    isExempt: false,
    isGeneralExempt: false,
    isIndividualExempt: false,
    computedFinalGrade: computed,
    isLocked: false,
    missingAnnual: cleanAnnual === null,
    missingFinalExam: cleanExam === null,
  };
}

