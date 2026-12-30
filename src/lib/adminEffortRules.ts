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
