import { useEffect, useMemo, useState } from 'react';
import {
  Award,
  BookOpen,
  Calendar,
  CheckCircle2,
  ClipboardCheck,
  FileText,
  Info,
  MessageSquareText,
  RefreshCw,
  User,
  X,
} from 'lucide-react';
import type {
  DailyEvalColorTone,
  DailyEvalMonth,
  DailyEvalSemester,
  DailyEvaluationSheet,
  DailyEvaluationStudentSubjectItem,
  DailyStudentEvaluationEntry,
} from '../types/school.ts';
import {
  DAILY_EVAL_MONTH_LABELS,
  DAILY_EVAL_SEMESTER_LABELS,
  UNRATED_DAILY_EVAL_LABEL,
  computeStudentOverallDailySummary,
  filterStudentDailyEvaluations,
  normalizeGeneralCriteria,
  normalizeScaleLevels,
} from '../lib/dailyEvaluationRules.ts';
import {
  fetchStudentDailyEvaluations,
  subscribeToStudentDailyEvaluations,
} from '../lib/dailyEvaluationService.ts';

interface StudentDailyEvaluationPanelProps {
  studentNationalId: string;
  studentName?: string;
  academicYearId?: number | null;
  academicYearLabel?: string;
  viewerMode: 'student' | 'parent';
}

const TONE_BADGE_CLASSES: Record<DailyEvalColorTone, string> = {
  rose: 'bg-rose-50 text-rose-800 border-rose-200 dark:bg-rose-950/50 dark:text-rose-200 dark:border-rose-800',
  amber: 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/50 dark:text-amber-200 dark:border-amber-800',
  slate: 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:border-slate-700',
  sky: 'bg-sky-50 text-sky-800 border-sky-200 dark:bg-sky-950/50 dark:text-sky-200 dark:border-sky-800',
  blue: 'bg-blue-50 text-blue-800 border-blue-200 dark:bg-blue-950/50 dark:text-blue-200 dark:border-blue-800',
  emerald: 'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-200 dark:border-emerald-800',
};

export function StudentDailyEvaluationPanel({
  studentNationalId,
  studentName,
  academicYearId,
  academicYearLabel,
  viewerMode,
}: StudentDailyEvaluationPanelProps) {
  const [sheets, setSheets] = useState<DailyEvaluationSheet[]>([]);
  const [entries, setEntries] = useState<DailyStudentEvaluationEntry[]>([]);
  const [fromCacheOnly, setFromCacheOnly] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const [semesterFilter, setSemesterFilter] = useState<DailyEvalSemester | 'all'>('all');
  const [monthFilter, setMonthFilter] = useState<DailyEvalMonth | 'all'>('all');
  const [subjectFilter, setSubjectFilter] = useState<number | 'all'>('all');

  const [selectedDetailItem, setSelectedDetailItem] =
    useState<DailyEvaluationStudentSubjectItem | null>(null);

  useEffect(() => {
    const cleanId = String(studentNationalId || '').trim();
    if (!cleanId) {
      setSheets([]);
      setEntries([]);
      return;
    }
    const unsub = subscribeToStudentDailyEvaluations({
      studentNationalId: cleanId,
      onData: (data) => {
        setSheets(data.sheets);
        setEntries(data.entries);
        setFromCacheOnly(data.fromCacheOnly);
      },
    });
    return () => unsub();
  }, [studentNationalId]);

  const handleManualRefresh = async () => {
    const cleanId = String(studentNationalId || '').trim();
    if (!cleanId) return;
    setRefreshing(true);
    try {
      const res = await fetchStudentDailyEvaluations({
        studentNationalId: cleanId,
        force: true,
      });
      setSheets(res.sheets);
      setEntries(res.entries);
      setFromCacheOnly(res.fromCacheOnly);
    } finally {
      setRefreshing(false);
    }
  };

  // All approved/published evaluations for this student in current academicYear
  const allYearItems = useMemo(
    () =>
      filterStudentDailyEvaluations({
        sheets,
        entries,
        studentNationalId,
        academicYearId: academicYearId ?? null,
      }),
    [sheets, entries, studentNationalId, academicYearId]
  );

  const availableSubjects = useMemo(() => {
    const map = new Map<number, string>();
    for (const item of allYearItems) {
      map.set(item.sheet.subjectId, item.sheet.subjectName);
    }
    return Array.from(map.entries())
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name, 'ar'));
  }, [allYearItems]);

  const filteredItems = useMemo(
    () =>
      filterStudentDailyEvaluations({
        sheets,
        entries,
        studentNationalId,
        academicYearId: academicYearId ?? null,
        semester: semesterFilter,
        month: monthFilter,
        subjectId: subjectFilter,
      }),
    [
      sheets,
      entries,
      studentNationalId,
      academicYearId,
      semesterFilter,
      monthFilter,
      subjectFilter,
    ]
  );

  const overallSummary = useMemo(
    () => computeStudentOverallDailySummary(filteredItems),
    [filteredItems]
  );

  return (
    <div className="space-y-4">
      {/* Header & Filters */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-3.5 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-xl bg-[#0B1F3A] text-[#C59B27] flex items-center justify-center shrink-0">
              <ClipboardCheck className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-display text-sm sm:text-base font-extrabold text-[#0B1F3A] dark:text-white">
                التقييم اليومي{studentName ? ` — ${studentName}` : ''}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                متابعة التحضير اليومي والتقييمات الشهرية العامة
                {academicYearLabel ? ` · ${academicYearLabel}` : ''}
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={refreshing}
            onClick={() => void handleManualRefresh()}
            className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-bold text-[#0B1F3A] dark:text-slate-100 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-[#1E4E8C] dark:text-[#C59B27] ${refreshing ? 'animate-spin' : ''}`} />
            <span>تحديث</span>
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          <div className="space-y-1">
            <label htmlFor="st-de-semester" className="block text-[11px] font-bold text-slate-600 dark:text-slate-300">
              الفصل الدراسي
            </label>
            <select
              id="st-de-semester"
              value={semesterFilter}
              onChange={(e) => setSemesterFilter(e.target.value as DailyEvalSemester | 'all')}
              className="w-full min-h-[40px] px-3 py-1.5 text-xs font-bold rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-[#0B1F3A] dark:text-white cursor-pointer"
            >
              <option value="all">الفصلان الدراسيان</option>
              <option value="sem1">{DAILY_EVAL_SEMESTER_LABELS.sem1}</option>
              <option value="sem2">{DAILY_EVAL_SEMESTER_LABELS.sem2}</option>
            </select>
          </div>

          <div className="space-y-1">
            <label htmlFor="st-de-month" className="block text-[11px] font-bold text-slate-600 dark:text-slate-300">
              الشهر
            </label>
            <select
              id="st-de-month"
              value={monthFilter}
              onChange={(e) => setMonthFilter(e.target.value as DailyEvalMonth | 'all')}
              className="w-full min-h-[40px] px-3 py-1.5 text-xs font-bold rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-[#0B1F3A] dark:text-white cursor-pointer"
            >
              <option value="all">الشهران</option>
              <option value="m1">{DAILY_EVAL_MONTH_LABELS.m1}</option>
              <option value="m2">{DAILY_EVAL_MONTH_LABELS.m2}</option>
            </select>
          </div>

          <div className="space-y-1">
            <label htmlFor="st-de-subject" className="block text-[11px] font-bold text-slate-600 dark:text-slate-300">
              المادة الدراسية
            </label>
            <select
              id="st-de-subject"
              value={subjectFilter === 'all' ? 'all' : String(subjectFilter)}
              onChange={(e) => {
                const v = e.target.value;
                setSubjectFilter(v === 'all' ? 'all' : Number(v));
              }}
              className="w-full min-h-[40px] px-3 py-1.5 text-xs font-bold rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-[#0B1F3A] dark:text-white cursor-pointer"
            >
              <option value="all">جميع المواد</option>
              {availableSubjects.map((sub) => (
                <option key={sub.id} value={sub.id}>
                  {sub.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        <p className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
          <Info className="w-3.5 h-3.5 text-[#C59B27] shrink-0" />
          <span>
            التقييم اليومي مؤشر لمتابعة التحضير والالتزام، ولا يُدمج تلقائياً مع درجات الامتحانات أو السعي الرسمي.
          </span>
        </p>
      </div>

      {/* Combined Overall Summary Across Subjects */}
      {filteredItems.length > 0 && (
        <div className="bg-white dark:bg-slate-900 border border-[#C59B27]/40 rounded-2xl p-4 sm:p-5 space-y-4 shadow-xs">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 rounded-xl bg-[#0B1F3A] text-[#C59B27] flex items-center justify-center shrink-0">
                <Award className="w-6 h-6" />
              </div>
              <div>
                <h4 className="font-display text-sm sm:text-base font-extrabold text-[#0B1F3A] dark:text-white">
                  الملخص العام للتقييم اليومي عبر المواد
                </h4>
                <p className="text-xs text-slate-600 dark:text-slate-400 tabular-nums">
                  {overallSummary.evaluatedSubjectsCount} تقييم مقيّم من أصل {overallSummary.subjectSheetsCount} سجل منشور
                </p>
              </div>
            </div>

            <div className="flex items-center gap-3 bg-slate-50 dark:bg-slate-800 px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700">
              <div className="text-center">
                <div className="text-[10px] font-bold text-slate-500">المعدل العام</div>
                <div className="text-lg font-extrabold tabular-nums text-[#0B1F3A] dark:text-white">
                  {overallSummary.overallPercentage !== null
                    ? `${overallSummary.overallPercentage}%`
                    : '—'}
                </div>
              </div>
              <span
                className={`px-2.5 py-1 rounded-md border text-xs font-extrabold ${
                  TONE_BADGE_CLASSES[overallSummary.overallColorTone]
                }`}
              >
                {overallSummary.overallVerbalLabel}
              </span>
            </div>
          </div>

          {overallSummary.bySubject.length > 1 && (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2.5 pt-2 border-t border-slate-100 dark:border-slate-800">
              {overallSummary.bySubject.map((sub) => (
                <button
                  key={sub.subjectId}
                  type="button"
                  onClick={() => setSubjectFilter(sub.subjectId)}
                  className="p-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 hover:border-[#0B1F3A]/40 text-right space-y-1 cursor-pointer transition-colors"
                >
                  <div className="text-xs font-extrabold text-[#0B1F3A] dark:text-white truncate">
                    {sub.subjectName}
                  </div>
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="text-xs font-extrabold tabular-nums text-[#1E4E8C] dark:text-[#f2d06b]">
                      {sub.averagePercentage !== null ? `${sub.averagePercentage}%` : '—'}
                    </span>
                    <span
                      className={`px-1.5 py-0.5 rounded border text-[10px] font-bold ${
                        TONE_BADGE_CLASSES[sub.colorTone]
                      }`}
                    >
                      {sub.verbalLabel}
                    </span>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Per-Subject Cards */}
      {filteredItems.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-8 text-center space-y-2">
          <BookOpen className="w-8 h-8 text-slate-400 mx-auto" />
          <p className="font-bold text-sm text-[#0B1F3A] dark:text-white">
            لا توجد تقييمات يومية منشورة مطابقة للتصفية المختارة
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
            {viewerMode === 'parent' && fromCacheOnly
              ? 'يُعرض التقييم اليومي هنا فور نشره من قبل المدرسين أو بعد مزامنته على الحساب.'
              : 'تظهر التقييمات اليومية هنا فور قيام مدرس المادة باعتمادها أو نشرها.'}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {filteredItems.map((item) => {
            const { sheet, entry, metrics } = item;
            const hasVisibleNote = Boolean(entry.teacherNote?.trim() && entry.noteVisibleToStudent);
            return (
              <div
                key={entry.id}
                onClick={() => setSelectedDetailItem(item)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setSelectedDetailItem(item);
                  }
                }}
                className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-[#0B1F3A] dark:hover:border-[#C59B27] rounded-2xl p-4 space-y-3.5 transition-colors cursor-pointer shadow-xs"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="space-y-1 min-w-0">
                    <h4 className="font-display text-sm sm:text-base font-extrabold text-[#0B1F3A] dark:text-white truncate">
                      {sheet.subjectName}
                    </h4>
                    <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-600 dark:text-slate-400">
                      <span className="inline-flex items-center gap-1">
                        <User className="w-3 h-3 text-[#C59B27]" />
                        {sheet.teacherName}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="inline-flex items-center gap-1">
                        <Calendar className="w-3 h-3 text-[#C59B27]" />
                        {DAILY_EVAL_SEMESTER_LABELS[sheet.semester]} / {DAILY_EVAL_MONTH_LABELS[sheet.month]}
                      </span>
                    </div>
                  </div>

                  <div className="text-center shrink-0">
                    <div className="text-base font-extrabold tabular-nums text-[#0B1F3A] dark:text-[#f2d06b]">
                      {metrics.overallPercentage !== null ? `${metrics.overallPercentage}%` : '—'}
                    </div>
                    <span
                      className={`inline-block px-2 py-0.5 rounded-md border text-[11px] font-extrabold ${
                        TONE_BADGE_CLASSES[metrics.overallColorTone]
                      }`}
                    >
                      {metrics.overallVerbalLabel}
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-1">
                    <div className="text-[11px] font-bold text-slate-500">
                      التحضير ({metrics.evaluatedPrepCount}/{metrics.totalPrepColumns})
                    </div>
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="font-extrabold tabular-nums text-[#0B1F3A] dark:text-white">
                        {metrics.prepPercentage !== null ? `${metrics.prepPercentage}%` : '—'}
                      </span>
                      <span
                        className={`px-1.5 py-0.5 rounded border text-[10px] font-bold ${
                          TONE_BADGE_CLASSES[metrics.prepColorTone]
                        }`}
                      >
                        {metrics.prepVerbalLabel}
                      </span>
                    </div>
                  </div>

                  <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-1">
                    <div className="text-[11px] font-bold text-slate-500">
                      العامة ({metrics.evaluatedCriteriaCount}/{metrics.totalCriteriaCount})
                    </div>
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="font-extrabold tabular-nums text-[#0B1F3A] dark:text-white">
                        {metrics.generalPercentage !== null ? `${metrics.generalPercentage}%` : '—'}
                      </span>
                      <span
                        className={`px-1.5 py-0.5 rounded border text-[10px] font-bold ${
                          TONE_BADGE_CLASSES[metrics.generalColorTone]
                        }`}
                      >
                        {metrics.generalVerbalLabel}
                      </span>
                    </div>
                  </div>
                </div>

                {hasVisibleNote && (
                  <div className="p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-xs text-amber-950 dark:text-amber-100 flex items-start gap-2">
                    <MessageSquareText className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                    <p className="line-clamp-2 leading-relaxed">{entry.teacherNote}</p>
                  </div>
                )}

                <div className="flex items-center justify-between pt-2 border-t border-slate-100 dark:border-slate-800 text-xs font-bold text-[#1E4E8C] dark:text-[#C59B27]">
                  <span className="inline-flex items-center gap-1">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    اضغط لعرض التقرير التفصيلي ({sheet.prepColumns.length} تحضير)
                  </span>
                  <FileText className="w-4 h-4" />
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Detailed Subject Evaluation Modal */}
      {selectedDetailItem && (
        <StudentSubjectReportModal
          item={selectedDetailItem}
          onClose={() => setSelectedDetailItem(null)}
        />
      )}
    </div>
  );
}

function StudentSubjectReportModal({
  item,
  onClose,
}: {
  item: DailyEvaluationStudentSubjectItem;
  onClose: () => void;
}) {
  const { sheet, entry, metrics } = item;
  const scale = normalizeScaleLevels(sheet.scaleLevelsSnapshot);
  const scaleMap = new Map(scale.map((s) => [s.id, s]));
  const criteria = normalizeGeneralCriteria(sheet.criteriaSnapshot);
  const visibleNote =
    entry.noteVisibleToStudent !== false && entry.teacherNote?.trim()
      ? entry.teacherNote.trim()
      : '';

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label={`تفاصيل التقييم اليومي لمادة ${sheet.subjectName}`}
    >
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-2xl max-h-[90vh] overflow-y-auto shadow-xl">
        <div className="sticky top-0 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-5 py-4 flex items-center justify-between gap-3">
          <div>
            <h4 className="font-display text-base font-extrabold text-[#0B1F3A] dark:text-white">
              تقرير التقييم اليومي — {sheet.subjectName}
            </h4>
            <p className="text-xs text-slate-500">
              المدرس: {sheet.teacherName} · {DAILY_EVAL_SEMESTER_LABELS[sheet.semester]} / {DAILY_EVAL_MONTH_LABELS[sheet.month]}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق التقرير"
            className="p-1.5 text-slate-400 hover:text-slate-700 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-5">
          {/* Totals */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 text-center space-y-1">
              <div className="text-[11px] font-bold text-slate-500">معدل التحضير</div>
              <div className="text-lg font-extrabold tabular-nums text-[#0B1F3A] dark:text-white">
                {metrics.prepPercentage !== null ? `${metrics.prepPercentage}%` : '—'}
              </div>
              <span className={`inline-block px-2 py-0.5 rounded border text-[11px] font-bold ${TONE_BADGE_CLASSES[metrics.prepColorTone]}`}>
                {metrics.prepVerbalLabel}
              </span>
            </div>

            <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 text-center space-y-1">
              <div className="text-[11px] font-bold text-slate-500">التقييمات العامة</div>
              <div className="text-lg font-extrabold tabular-nums text-[#0B1F3A] dark:text-white">
                {metrics.generalPercentage !== null ? `${metrics.generalPercentage}%` : '—'}
              </div>
              <span className={`inline-block px-2 py-0.5 rounded border text-[11px] font-bold ${TONE_BADGE_CLASSES[metrics.generalColorTone]}`}>
                {metrics.generalVerbalLabel}
              </span>
            </div>

            <div className="p-3.5 rounded-xl border border-[#C59B27]/50 bg-[#0B1F3A] text-white text-center space-y-1">
              <div className="text-[11px] font-bold text-[#f2d06b]">النتيجة النهائية</div>
              <div className="text-xl font-extrabold tabular-nums">
                {metrics.overallPercentage !== null ? `${metrics.overallPercentage}%` : '—'}
              </div>
              <span className={`inline-block px-2.5 py-0.5 rounded border text-[11px] font-bold ${TONE_BADGE_CLASSES[metrics.overallColorTone]}`}>
                {metrics.overallVerbalLabel}
              </span>
            </div>
          </div>

          {/* Sequential Prep Breakdown */}
          <div className="space-y-2">
            <h5 className="font-display text-sm font-extrabold text-[#0B1F3A] dark:text-white">
              أولاً: درجات التحضير اليومية ({metrics.evaluatedPrepCount} مقيّم من {metrics.totalPrepColumns})
            </h5>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
              {sheet.prepColumns.map((col) => {
                const lvl = entry.prepRatings?.[col.id]
                  ? scaleMap.get(entry.prepRatings[col.id]!)
                  : null;
                return (
                  <div
                    key={col.id}
                    className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-extrabold text-[#0B1F3A] dark:text-white">
                        {col.label}
                      </div>
                      {col.topic && (
                        <div className="text-[11px] text-slate-500 truncate">{col.topic}</div>
                      )}
                    </div>
                    {lvl ? (
                      <span className={`px-2 py-0.5 rounded border text-[11px] font-bold shrink-0 ${TONE_BADGE_CLASSES[lvl.colorTone || 'slate']}`}>
                        {lvl.label}
                      </span>
                    ) : (
                      <span className="text-[11px] text-slate-400 shrink-0">{UNRATED_DAILY_EVAL_LABEL}</span>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Monthly General Criteria */}
          <div className="space-y-2">
            <h5 className="font-display text-sm font-extrabold text-[#0B1F3A] dark:text-white">
              ثانياً: التقييمات العامة الشهرية
            </h5>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {criteria.map((crit) => {
                const lvl = entry.generalRatings?.[crit.id]
                  ? scaleMap.get(entry.generalRatings[crit.id]!)
                  : null;
                return (
                  <div
                    key={crit.id}
                    className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2"
                  >
                    <span className="text-xs font-extrabold text-[#0B1F3A] dark:text-white">
                      {crit.label}
                    </span>
                    {lvl ? (
                      <span className={`px-2 py-0.5 rounded border text-[11px] font-bold ${TONE_BADGE_CLASSES[lvl.colorTone || 'slate']}`}>
                        {lvl.label}
                      </span>
                    ) : (
                      <span className="text-[11px] text-slate-400">{UNRATED_DAILY_EVAL_LABEL}</span>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Formula */}
          <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-1 text-xs">
            <p className="font-bold text-[#0B1F3A] dark:text-white">
              طريقة احتساب التقييم:
            </p>
            <p className="text-slate-600 dark:text-slate-300">{metrics.formulaExplanation}</p>
          </div>

          {visibleNote && (
            <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 space-y-1 text-xs">
              <p className="font-extrabold text-amber-950 dark:text-amber-200">
                ملاحظة المدرس:
              </p>
              <p className="text-amber-900 dark:text-amber-100 leading-relaxed">{visibleNote}</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
