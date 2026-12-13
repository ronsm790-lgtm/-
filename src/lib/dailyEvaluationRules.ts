import type {
  AdminUser,
  DailyEvalColorTone,
  DailyEvalFormulaConfig,
  DailyEvalGeneralCriterion,
  DailyEvalMonth,
  DailyEvalPrepColumn,
  DailyEvalSemester,
  DailyEvalSheetStatus,
  DailyEvalVerbalLevel,
  DailyEvalAuditAction,
  DailyEvaluationOverallSummary,
  DailyEvaluationSettings,
  DailyEvaluationSheet,
  DailyEvaluationStudentSubjectItem,
  DailyStudentComputedMetrics,
  DailyStudentEvaluationEntry,
} from '../types/school.ts';

export const UNRATED_DAILY_EVAL_LABEL = 'لم يتم التقييم';

export const DAILY_EVAL_SEMESTER_LABELS: Record<DailyEvalSemester, string> = {
  sem1: 'الفصل الدراسي الأول',
  sem2: 'الفصل الدراسي الثاني',
};

export const DAILY_EVAL_MONTH_LABELS: Record<DailyEvalMonth, string> = {
  m1: 'الشهر الأول',
  m2: 'الشهر الثاني',
};

export const DAILY_EVAL_STATUS_LABELS: Record<DailyEvalSheetStatus, string> = {
  draft: 'مسودة',
  approved: 'معتمد',
  published: 'منشور للطلبة',
};

export const DAILY_EVAL_AUDIT_ACTION_LABELS: Record<DailyEvalAuditAction, string> = {
  created: 'إنشاء تقييم',
  updated: 'تعديل التقييم',
  approved: 'اعتماد التقييم',
  published: 'اعتماد ونشر للطلبة',
};

export const DEFAULT_DAILY_EVAL_SCALE: DailyEvalVerbalLevel[] = [
  { id: 'lvl_weak', label: 'ضعيف', numericValue: 25, order: 1, colorTone: 'rose' },
  { id: 'lvl_acceptable', label: 'مقبول', numericValue: 50, order: 2, colorTone: 'amber' },
  { id: 'lvl_average', label: 'متوسط', numericValue: 65, order: 3, colorTone: 'slate' },
  { id: 'lvl_good', label: 'جيد', numericValue: 75, order: 4, colorTone: 'sky' },
  { id: 'lvl_very_good', label: 'جيد جداً', numericValue: 85, order: 5, colorTone: 'blue' },
  { id: 'lvl_excellent', label: 'ممتاز', numericValue: 100, order: 6, colorTone: 'emerald' },
];

export const DEFAULT_DAILY_EVAL_CRITERIA: DailyEvalGeneralCriterion[] = [
  { id: 'crit_participation', label: 'المشاركة', weight: 1, order: 1 },
  { id: 'crit_attendance', label: 'الحضور', weight: 1, order: 2 },
  { id: 'crit_behavior', label: 'السلوك', weight: 1, order: 3 },
  { id: 'crit_activity', label: 'النشاط', weight: 1, order: 4 },
];

export const DEFAULT_DAILY_EVAL_FORMULA: DailyEvalFormulaConfig = {
  mode: 'weighted_prep_general',
  prepWeightPercent: 60,
  generalWeightPercent: 40,
};

export function createDefaultDailyEvaluationSettings(
  teacherUsername: string,
  nowIso = new Date().toISOString()
): DailyEvaluationSettings {
  return {
    id: teacherUsername,
    teacherUsername,
    scaleLevels: DEFAULT_DAILY_EVAL_SCALE.map((l) => ({ ...l })),
    criteria: DEFAULT_DAILY_EVAL_CRITERIA.map((c) => ({ ...c })),
    formula: { ...DEFAULT_DAILY_EVAL_FORMULA },
    updatedAt: nowIso,
  };
}

export function sanitizeFirestoreIdSegment(raw: string): string {
  return String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_');
}

export function buildDailyEvaluationSheetId(params: {
  academicYearId: number;
  classId: number;
  sectionId: number;
  subjectId: number;
  semester: DailyEvalSemester;
  month: DailyEvalMonth;
}): string {
  return `de_y${params.academicYearId}_c${params.classId}_s${params.sectionId}_sub${params.subjectId}_${params.semester}_${params.month}`;
}

export function buildDailyEvaluationEntryId(
  evaluationId: string,
  studentNationalId: string
): string {
  return `${evaluationId}__st_${sanitizeFirestoreIdSegment(studentNationalId)}`;
}

export function hasDuplicateDailyEvaluationSheet(
  sheets: DailyEvaluationSheet[],
  target: {
    academicYearId: number;
    classId: number;
    sectionId: number;
    subjectId: number;
    semester: DailyEvalSemester;
    month: DailyEvalMonth;
  }
): DailyEvaluationSheet | null {
  const expectedId = buildDailyEvaluationSheetId(target);
  return (
    sheets.find(
      (s) =>
        s.id === expectedId ||
        (s.academicYearId === target.academicYearId &&
          s.classId === target.classId &&
          s.sectionId === target.sectionId &&
          s.subjectId === target.subjectId &&
          s.semester === target.semester &&
          s.month === target.month)
    ) ?? null
  );
}

export function canTeacherManageDailyEval(
  admin: Pick<AdminUser, 'role' | 'permissions'> | null | undefined
): boolean {
  if (!admin) return false;
  return admin.role === 'teacher';
}

export function canAdminAuditDailyEval(
  admin: Pick<AdminUser, 'role'> | null | undefined
): boolean {
  if (!admin) return false;
  return admin.role === 'owner' || admin.role === 'supervisor';
}

export function isTeacherAuthorizedForDailyEvalScope(
  admin: Pick<AdminUser, 'role' | 'assignments'> | null | undefined,
  scope: { classId: number; sectionId: number; subjectId: number }
): boolean {
  if (!admin || admin.role !== 'teacher') return false;
  const list = admin.assignments ?? [];
  return list.some(
    (a) =>
      a.classId === scope.classId &&
      a.subjectId === scope.subjectId &&
      (a.sectionId === null || a.sectionId === scope.sectionId)
  );
}

export function normalizeScaleLevels(
  levels: DailyEvalVerbalLevel[]
): DailyEvalVerbalLevel[] {
  const cleaned = levels
    .map((lvl, idx) => ({
      id: sanitizeFirestoreIdSegment(lvl.id || `lvl_${idx + 1}`) || `lvl_${idx + 1}`,
      label: String(lvl.label || '').trim(),
      numericValue: Number(lvl.numericValue),
      order: Number.isFinite(Number(lvl.order)) ? Number(lvl.order) : idx + 1,
      colorTone: lvl.colorTone || 'slate',
    }))
    .filter((lvl) => lvl.label.length > 0 && Number.isFinite(lvl.numericValue) && lvl.numericValue >= 0);

  if (cleaned.length < 2) {
    return DEFAULT_DAILY_EVAL_SCALE.map((l) => ({ ...l }));
  }

  cleaned.sort((a, b) => a.numericValue - b.numericValue || a.order - b.order);
  const maxVal = cleaned[cleaned.length - 1]?.numericValue ?? 0;
  if (maxVal <= 0) {
    return DEFAULT_DAILY_EVAL_SCALE.map((l) => ({ ...l }));
  }

  return cleaned.map((lvl, idx) => ({
    ...lvl,
    order: idx + 1,
  }));
}

export function normalizeGeneralCriteria(
  criteria: DailyEvalGeneralCriterion[]
): DailyEvalGeneralCriterion[] {
  const cleaned = criteria
    .map((c, idx) => ({
      id: sanitizeFirestoreIdSegment(c.id || `crit_${idx + 1}`) || `crit_${idx + 1}`,
      label: String(c.label || '').trim(),
      weight: Number.isFinite(Number(c.weight)) && Number(c.weight) > 0 ? Number(c.weight) : 1,
      order: Number.isFinite(Number(c.order)) ? Number(c.order) : idx + 1,
    }))
    .filter((c) => c.label.length > 0);

  if (cleaned.length === 0) {
    return DEFAULT_DAILY_EVAL_CRITERIA.map((c) => ({ ...c }));
  }

  return cleaned.map((c, idx) => ({
    ...c,
    order: idx + 1,
  }));
}

export function normalizeFormulaConfig(
  formula: Partial<DailyEvalFormulaConfig> | null | undefined
): DailyEvalFormulaConfig {
  const mode =
    formula?.mode === 'equal_items' ? 'equal_items' : 'weighted_prep_general';
  let prep = Number(formula?.prepWeightPercent);
  let gen = Number(formula?.generalWeightPercent);
  if (!Number.isFinite(prep) || prep < 0) prep = 60;
  if (!Number.isFinite(gen) || gen < 0) gen = 40;
  prep = Math.min(100, Math.max(0, Math.round(prep)));
  gen = Math.min(100, Math.max(0, Math.round(gen)));
  if (prep + gen !== 100) {
    if (prep + gen === 0) {
      prep = 60;
      gen = 40;
    } else {
      gen = 100 - prep;
    }
  }
  return {
    mode,
    prepWeightPercent: prep,
    generalWeightPercent: gen,
  };
}

export function addSequentialPrepColumn(
  existingColumns: DailyEvalPrepColumn[],
  nowIso = new Date().toISOString(),
  topic?: string
): DailyEvalPrepColumn[] {
  const existingIds = new Set(existingColumns.map((c) => c.id));
  let counter = existingColumns.length + 1;
  while (existingIds.has(`prep_${counter}`)) {
    counter += 1;
  }
  const nextIndex = existingColumns.length + 1;
  const cleanTopic = topic ? topic.trim().slice(0, 80) : '';
  const newCol: DailyEvalPrepColumn = {
    id: `prep_${counter}`,
    index: nextIndex,
    label: `تحضير ${nextIndex}`,
    ...(cleanTopic ? { topic: cleanTopic } : {}),
    createdAt: nowIso,
  };
  return [
    ...existingColumns.map((col, idx) => ({
      ...col,
      index: idx + 1,
      label: `تحضير ${idx + 1}`,
    })),
    newCol,
  ];
}

export function removePrepColumnAndRenumber(
  existingColumns: DailyEvalPrepColumn[],
  columnId: string
): DailyEvalPrepColumn[] {
  return existingColumns
    .filter((col) => col.id !== columnId)
    .map((col, idx) => ({
      ...col,
      index: idx + 1,
      label: `تحضير ${idx + 1}`,
    }));
}

export function resolveVerbalLevelForPercentage(
  percentage: number | null,
  scaleLevels: DailyEvalVerbalLevel[]
): { label: string; colorTone: DailyEvalColorTone } {
  if (percentage === null || !Number.isFinite(percentage)) {
    return { label: UNRATED_DAILY_EVAL_LABEL, colorTone: 'slate' };
  }
  const sorted = normalizeScaleLevels(scaleLevels);
  const maxNumeric = sorted[sorted.length - 1]?.numericValue || 100;

  let best = sorted[0];
  let bestDistance = Number.POSITIVE_INFINITY;

  for (const lvl of sorted) {
    const normalizedLvlPct = (lvl.numericValue / maxNumeric) * 100;
    const distance = Math.abs(percentage - normalizedLvlPct);
    if (distance < bestDistance - 1e-6 || (Math.abs(distance - bestDistance) <= 1e-6 && lvl.numericValue >= best.numericValue)) {
      best = lvl;
      bestDistance = distance;
    }
  }

  return {
    label: best.label,
    colorTone: best.colorTone || 'slate',
  };
}

function roundTwo(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Computes transparent percentage & verbal ratings for a single student entry
 * strictly using the sheet's snapshotted scale, criteria, and formula.
 * Unevaluated (`null` or empty) cells are EXCLUDED from averages and NEVER treated as 0.
 */
export function computeStudentDailyEvaluationMetrics(params: {
  sheet: DailyEvaluationSheet;
  entry: Pick<DailyStudentEvaluationEntry, 'prepRatings' | 'generalRatings'>;
}): DailyStudentComputedMetrics {
  const { sheet, entry } = params;
  const scale = normalizeScaleLevels(sheet.scaleLevelsSnapshot);
  const scaleMap = new Map(scale.map((s) => [s.id, s]));
  const maxNumeric = scale[scale.length - 1]?.numericValue || 100;
  const criteria = normalizeGeneralCriteria(sheet.criteriaSnapshot);
  const formula = normalizeFormulaConfig(sheet.formulaSnapshot);

  // 1. Preparation columns (evaluated only)
  const totalPrepColumns = sheet.prepColumns.length;
  let evaluatedPrepCount = 0;
  let prepNumericSum = 0;

  for (const col of sheet.prepColumns) {
    const ratingId = entry.prepRatings?.[col.id];
    if (!ratingId) continue;
    const lvl = scaleMap.get(ratingId);
    if (!lvl) continue;
    evaluatedPrepCount += 1;
    prepNumericSum += lvl.numericValue;
  }

  const prepPercentage =
    evaluatedPrepCount > 0
      ? roundTwo(((prepNumericSum / evaluatedPrepCount) / maxNumeric) * 100)
      : null;
  const prepVerbal = resolveVerbalLevelForPercentage(prepPercentage, scale);

  // 2. Monthly General Criteria (evaluated only)
  const totalCriteriaCount = criteria.length;
  let evaluatedCriteriaCount = 0;
  let generalWeightedSum = 0;
  let generalWeightTotal = 0;

  for (const crit of criteria) {
    const ratingId = entry.generalRatings?.[crit.id];
    if (!ratingId) continue;
    const lvl = scaleMap.get(ratingId);
    if (!lvl) continue;
    evaluatedCriteriaCount += 1;
    generalWeightedSum += lvl.numericValue * crit.weight;
    generalWeightTotal += crit.weight;
  }

  const generalPercentage =
    evaluatedCriteriaCount > 0 && generalWeightTotal > 0
      ? roundTwo(((generalWeightedSum / generalWeightTotal) / maxNumeric) * 100)
      : null;
  const generalVerbal = resolveVerbalLevelForPercentage(generalPercentage, scale);

  // 3. Combined Monthly Percentage using transparent active formula
  let overallPercentage: number | null = null;
  let formulaExplanation = '';

  if (prepPercentage !== null && generalPercentage !== null) {
    if (formula.mode === 'equal_items') {
      const totalNumerator = prepNumericSum + generalWeightedSum;
      const totalDenominatorWeight = evaluatedPrepCount + generalWeightTotal;
      overallPercentage =
        totalDenominatorWeight > 0
          ? roundTwo(((totalNumerator / totalDenominatorWeight) / maxNumeric) * 100)
          : null;
      formulaExplanation = `متوسط مباشر لجميع التقييمات الفعلية (${evaluatedPrepCount} تحضير + ${evaluatedCriteriaCount} معيار عام) دون احتساب الخانات الفارغة`;
    } else {
      const pW = formula.prepWeightPercent;
      const gW = formula.generalWeightPercent;
      const denom = pW + gW;
      overallPercentage =
        denom > 0
          ? roundTwo((prepPercentage * pW + generalPercentage * gW) / denom)
          : roundTwo((prepPercentage + generalPercentage) / 2);
      formulaExplanation = `التحضير (${pW}%) + التقييمات العامة الشهرية (${gW}%) من الخانات المقيّمة فعلياً فقط`;
    }
  } else if (prepPercentage !== null) {
    overallPercentage = prepPercentage;
    formulaExplanation = `محسوب من التحضيرات المقيّمة فعلياً (${evaluatedPrepCount} من ${totalPrepColumns}) — التقييمات العامة غير مكتملة ومستبعدة من المتوسط`;
  } else if (generalPercentage !== null) {
    overallPercentage = generalPercentage;
    formulaExplanation = `محسوب من التقييمات العامة الشهرية المقيّمة فعلياً (${evaluatedCriteriaCount} من ${totalCriteriaCount}) — لا توجد تحضيرات مقيّمة بعد`;
  } else {
    overallPercentage = null;
    formulaExplanation = 'لم يتم تسجيل أي تقييم فعلي بعد (لا تُحسب الخانات الفارغة صفراً)';
  }

  const overallVerbal = resolveVerbalLevelForPercentage(overallPercentage, scale);

  return {
    evaluatedPrepCount,
    totalPrepColumns,
    prepPercentage,
    prepVerbalLabel: prepVerbal.label,
    prepColorTone: prepVerbal.colorTone,
    evaluatedCriteriaCount,
    totalCriteriaCount,
    generalPercentage,
    generalVerbalLabel: generalVerbal.label,
    generalColorTone: generalVerbal.colorTone,
    overallPercentage,
    overallVerbalLabel: overallVerbal.label,
    overallColorTone: overallVerbal.colorTone,
    formulaExplanation,
  };
}

export function filterStudentDailyEvaluations(params: {
  sheets: DailyEvaluationSheet[];
  entries: DailyStudentEvaluationEntry[];
  studentNationalId: string;
  academicYearId?: number | null;
  semester?: DailyEvalSemester | 'all';
  month?: DailyEvalMonth | 'all';
  subjectId?: number | 'all';
}): DailyEvaluationStudentSubjectItem[] {
  const cleanId = String(params.studentNationalId || '').trim();
  if (!cleanId) return [];

  const sheetMap = new Map(params.sheets.map((s) => [s.id, s]));
  const items: DailyEvaluationStudentSubjectItem[] = [];

  for (const entry of params.entries) {
    // Strict per-student privacy isolation
    if (String(entry.studentNationalId || '').trim() !== cleanId) continue;

    const sheet = sheetMap.get(entry.evaluationId);
    if (!sheet) continue;

    // Draft sheets must NEVER be visible to students or parents
    if (sheet.status !== 'approved' && sheet.status !== 'published') continue;
    if (entry.sheetStatus !== 'approved' && entry.sheetStatus !== 'published') continue;

    if (params.academicYearId && sheet.academicYearId !== params.academicYearId) continue;
    if (params.semester && params.semester !== 'all' && sheet.semester !== params.semester) continue;
    if (params.month && params.month !== 'all' && sheet.month !== params.month) continue;
    if (params.subjectId && params.subjectId !== 'all' && sheet.subjectId !== params.subjectId) continue;

    items.push({
      sheet,
      entry,
      metrics: computeStudentDailyEvaluationMetrics({ sheet, entry }),
    });
  }

  items.sort((a, b) => {
    const semCmp = a.sheet.semester.localeCompare(b.sheet.semester);
    if (semCmp !== 0) return semCmp;
    const monthCmp = a.sheet.month.localeCompare(b.sheet.month);
    if (monthCmp !== 0) return monthCmp;
    return a.sheet.subjectName.localeCompare(b.sheet.subjectName, 'ar');
  });

  return items;
}

export function computeStudentOverallDailySummary(
  items: DailyEvaluationStudentSubjectItem[],
  referenceScale: DailyEvalVerbalLevel[] = DEFAULT_DAILY_EVAL_SCALE
): DailyEvaluationOverallSummary {
  const bySubjectMap = new Map<
    number,
    {
      subjectId: number;
      subjectName: string;
      sheetsCount: number;
      evaluatedPercentages: number[];
      latestTeacherName: string;
      scale: DailyEvalVerbalLevel[];
    }
  >();

  const allEvaluatedPercentages: number[] = [];

  for (const item of items) {
    const subId = item.sheet.subjectId;
    let bucket = bySubjectMap.get(subId);
    if (!bucket) {
      bucket = {
        subjectId: subId,
        subjectName: item.sheet.subjectName,
        sheetsCount: 0,
        evaluatedPercentages: [],
        latestTeacherName: item.sheet.teacherName,
        scale: item.sheet.scaleLevelsSnapshot,
      };
      bySubjectMap.set(subId, bucket);
    }
    bucket.sheetsCount += 1;
    bucket.latestTeacherName = item.sheet.teacherName || bucket.latestTeacherName;
    if (item.metrics.overallPercentage !== null) {
      bucket.evaluatedPercentages.push(item.metrics.overallPercentage);
      allEvaluatedPercentages.push(item.metrics.overallPercentage);
    }
  }

  const bySubject = Array.from(bySubjectMap.values())
    .map((b) => {
      const avg =
        b.evaluatedPercentages.length > 0
          ? roundTwo(
              b.evaluatedPercentages.reduce((acc, v) => acc + v, 0) /
                b.evaluatedPercentages.length
            )
          : null;
      const verbal = resolveVerbalLevelForPercentage(avg, b.scale);
      return {
        subjectId: b.subjectId,
        subjectName: b.subjectName,
        sheetsCount: b.sheetsCount,
        evaluatedSheetsCount: b.evaluatedPercentages.length,
        averagePercentage: avg,
        verbalLabel: verbal.label,
        colorTone: verbal.colorTone,
        latestTeacherName: b.latestTeacherName,
      };
    })
    .sort((a, b) => a.subjectName.localeCompare(b.subjectName, 'ar'));

  const overallPercentage =
    allEvaluatedPercentages.length > 0
      ? roundTwo(
          allEvaluatedPercentages.reduce((acc, v) => acc + v, 0) /
            allEvaluatedPercentages.length
        )
      : null;

  const overallVerbal = resolveVerbalLevelForPercentage(overallPercentage, referenceScale);

  return {
    subjectSheetsCount: items.length,
    evaluatedSubjectsCount: allEvaluatedPercentages.length,
    overallPercentage,
    overallVerbalLabel: overallVerbal.label,
    overallColorTone: overallVerbal.colorTone,
    bySubject,
  };
}
