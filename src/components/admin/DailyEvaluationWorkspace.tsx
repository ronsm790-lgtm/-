import { useMemo, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  FileText,
  Layers,
  Maximize2,
  MessageSquareText,
  Minimize2,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type {
  DailyEvalColorTone,
  DailyEvaluationSheet,
  DailyStudentComputedMetrics,
  DailyStudentEvaluationEntry,
} from '../../types/school.ts';
import {
  DAILY_EVAL_MONTH_LABELS,
  DAILY_EVAL_SEMESTER_LABELS,
  UNRATED_DAILY_EVAL_LABEL,
  computeStudentDailyEvaluationMetrics,
  normalizeGeneralCriteria,
  normalizeScaleLevels,
} from '../../lib/dailyEvaluationRules.ts';

export type DailyEvalMatrixScale = 'fit' | 'expanded';
export type DailyEvalEntryMode = 'table' | 'focus';

export const TONE_BADGE_CLASSES: Record<DailyEvalColorTone, string> = {
  rose: 'bg-rose-50 text-rose-800 border-rose-200 dark:bg-rose-950/50 dark:text-rose-200 dark:border-rose-800',
  amber: 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/50 dark:text-amber-200 dark:border-amber-800',
  slate: 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:border-slate-700',
  sky: 'bg-sky-50 text-sky-800 border-sky-200 dark:bg-sky-950/50 dark:text-sky-200 dark:border-sky-800',
  blue: 'bg-blue-50 text-blue-800 border-blue-200 dark:bg-blue-950/50 dark:text-blue-200 dark:border-blue-800',
  emerald: 'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-200 dark:border-emerald-800',
};

const TONE_ACTIVE_BUTTON_CLASSES: Record<DailyEvalColorTone, string> = {
  rose: 'bg-rose-600 text-white border-rose-700 shadow-xs',
  amber: 'bg-amber-500 text-slate-950 border-amber-600 shadow-xs',
  slate: 'bg-slate-600 text-white border-slate-700 shadow-xs',
  sky: 'bg-sky-600 text-white border-sky-700 shadow-xs',
  blue: 'bg-[#1E4E8C] text-white border-[#0B1F3A] shadow-xs',
  emerald: 'bg-emerald-600 text-white border-emerald-700 shadow-xs',
};

interface QuickColumnFillBarProps {
  sheet: DailyEvaluationSheet;
  busy: boolean;
  onBulkFillColumn: (params: {
    targetKind: 'prep' | 'general';
    targetId: string;
    targetLabel: string;
    value: string | null;
    onlyUnrated: boolean;
  }) => void;
}

export function QuickColumnFillBar({
  sheet,
  busy,
  onBulkFillColumn,
}: QuickColumnFillBarProps) {
  const scale = useMemo(
    () => normalizeScaleLevels(sheet.scaleLevelsSnapshot),
    [sheet.scaleLevelsSnapshot]
  );
  const criteria = useMemo(
    () => normalizeGeneralCriteria(sheet.criteriaSnapshot),
    [sheet.criteriaSnapshot]
  );

  const columnOptions = useMemo(
    () => [
      ...sheet.prepColumns.map((col) => ({
        key: `prep:${col.id}`,
        kind: 'prep' as const,
        id: col.id,
        label: col.topic ? `${col.label} (${col.topic})` : col.label,
      })),
      ...criteria.map((crit) => ({
        key: `general:${crit.id}`,
        kind: 'general' as const,
        id: crit.id,
        label: `العامة · ${crit.label}`,
      })),
    ],
    [sheet.prepColumns, criteria]
  );

  const [selectedColKey, setSelectedColKey] = useState<string>(() => {
    const latestPrep = sheet.prepColumns[sheet.prepColumns.length - 1];
    return latestPrep ? `prep:${latestPrep.id}` : columnOptions[0]?.key || '';
  });
  const [selectedLevelId, setSelectedLevelId] = useState<string>(
    () => scale[scale.length - 1]?.id || ''
  );

  const resolvedCol =
    columnOptions.find((c) => c.key === selectedColKey) ?? columnOptions[0] ?? null;
  const resolvedLevelId =
    selectedLevelId === '__clear__' || scale.some((s) => s.id === selectedLevelId)
      ? selectedLevelId
      : scale[scale.length - 1]?.id || '';

  if (!resolvedCol) return null;

  const applyValue = resolvedLevelId === '__clear__' ? null : resolvedLevelId || null;

  return (
    <div className="bg-slate-50/90 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2.5 flex flex-wrap items-center gap-2">
      <div className="inline-flex items-center gap-1.5 text-xs font-extrabold text-[#0B1F3A] dark:text-slate-100 whitespace-nowrap shrink-0">
        <Sparkles className="w-3.5 h-3.5 text-[#C59B27]" />
        <span>تعبئة سريعة لعمود:</span>
      </div>

      <select
        aria-label="اختيار العمود للتعبئة السريعة"
        value={resolvedCol.key}
        disabled={busy}
        onChange={(e) => setSelectedColKey(e.target.value)}
        className="min-h-[36px] px-2.5 py-1 text-xs font-bold rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-[#0B1F3A] dark:text-white cursor-pointer"
      >
        {columnOptions.map((col) => (
          <option key={col.key} value={col.key}>
            {col.label}
          </option>
        ))}
      </select>

      <select
        aria-label="اختيار التقييم للتعبئة السريعة"
        value={resolvedLevelId}
        disabled={busy}
        onChange={(e) => setSelectedLevelId(e.target.value)}
        className="min-h-[36px] px-2.5 py-1 text-xs font-bold rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-[#0B1F3A] dark:text-white cursor-pointer"
      >
        {scale.map((lvl) => (
          <option key={lvl.id} value={lvl.id}>
            {lvl.label}
          </option>
        ))}
        <option value="__clear__">مسح التقييم (غير مقيّم)</option>
      </select>

      {applyValue !== null && (
        <button
          type="button"
          disabled={busy}
          onClick={() =>
            onBulkFillColumn({
              targetKind: resolvedCol.kind,
              targetId: resolvedCol.id,
              targetLabel: resolvedCol.label,
              value: applyValue,
              onlyUnrated: true,
            })
          }
          className="min-h-[36px] px-3 py-1.5 rounded-lg bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white text-xs font-bold cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
        >
          تطبيق على غير المقيّمين
        </button>
      )}

      <button
        type="button"
        disabled={busy}
        onClick={() =>
          onBulkFillColumn({
            targetKind: resolvedCol.kind,
            targetId: resolvedCol.id,
            targetLabel: resolvedCol.label,
            value: applyValue,
            onlyUnrated: false,
          })
        }
        className="min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-[#0B1F3A] dark:text-slate-100 text-xs font-bold cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
      >
        {applyValue === null ? 'مسح العمود بالكامل' : 'تطبيق على جميع الظاهرين'}
      </button>
    </div>
  );
}

interface SheetViewToolbarProps {
  readOnly: boolean;
  entryMode: DailyEvalEntryMode;
  onEntryModeChange?: (mode: DailyEvalEntryMode) => void;
  matrixScale: DailyEvalMatrixScale;
  onMatrixScaleChange: (scale: DailyEvalMatrixScale) => void;
  isFullscreen: boolean;
  onToggleFullscreen: () => void;
  searchQuery: string;
  onSearchQueryChange: (q: string) => void;
  filteredCount: number;
  totalCount: number;
  showQuickFill?: boolean;
  onToggleQuickFill?: () => void;
}

export function SheetViewControlsBar({
  readOnly,
  entryMode,
  onEntryModeChange,
  isFullscreen,
  onToggleFullscreen,
  searchQuery,
  onSearchQueryChange,
  filteredCount,
  totalCount,
  showQuickFill = false,
  onToggleQuickFill,
}: SheetViewToolbarProps) {
  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 flex flex-wrap items-center justify-between gap-2">
      {/* Search + Count */}
      <div className="flex items-center gap-2 flex-1 min-w-[180px] max-w-sm">
        <div className="relative flex-1">
          <Search className="w-3.5 h-3.5 text-slate-400 pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => onSearchQueryChange(e.target.value)}
            placeholder="بحث باسم الطالب..."
            aria-label="بحث باسم الطالب"
            className="w-full min-h-[34px] pr-8 pl-2.5 py-1 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-[#0B1F3A] dark:text-white"
          />
        </div>
        <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap shrink-0">
          {filteredCount === totalCount ? `${totalCount}` : `${filteredCount}/${totalCount}`}
        </span>
      </div>

      {/* Mode + Quick Fill Toggle + Fullscreen */}
      <div className="flex flex-wrap items-center gap-1.5">
        {!readOnly && onEntryModeChange && (
          <div
            role="tablist"
            aria-label="طريقة عرض وإدخال التقييم"
            className="inline-flex items-center p-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
          >
            <button
              type="button"
              role="tab"
              aria-selected={entryMode === 'table'}
              onClick={() => onEntryModeChange('table')}
              className={`min-h-[30px] inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                entryMode === 'table'
                  ? 'bg-white dark:bg-slate-900 text-[#0B1F3A] dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-300 hover:text-[#0B1F3A]'
              }`}
            >
              <Layers className="w-3.5 h-3.5 text-[#C59B27]" />
              <span>جدول</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={entryMode === 'focus'}
              onClick={() => onEntryModeChange('focus')}
              className={`min-h-[30px] inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                entryMode === 'focus'
                  ? 'bg-white dark:bg-slate-900 text-[#0B1F3A] dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-300 hover:text-[#0B1F3A]'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5 text-[#C59B27]" />
              <span>طالب بطالب</span>
            </button>
          </div>
        )}

        {!readOnly && entryMode === 'table' && onToggleQuickFill && (
          <button
            type="button"
            aria-pressed={showQuickFill}
            onClick={onToggleQuickFill}
            className={`min-h-[34px] inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-xs font-bold cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
              showQuickFill
                ? 'bg-[#0B1F3A] text-white border-[#0B1F3A]'
                : 'bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 border-slate-300 dark:border-slate-600 text-[#0B1F3A] dark:text-slate-100'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5 text-[#C59B27]" />
            <span>تعبئة سريعة</span>
          </button>
        )}

        <button
          type="button"
          onClick={onToggleFullscreen}
          title={isFullscreen ? 'إغلاق ملء الشاشة' : 'ملء الشاشة'}
          aria-label={isFullscreen ? 'إغلاق ملء الشاشة' : 'ملء الشاشة'}
          className={`min-h-[34px] inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-xs font-bold cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
            isFullscreen
              ? 'bg-[#0B1F3A] text-white border-[#C59B27]'
              : 'bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 border-slate-300 dark:border-slate-600 text-[#0B1F3A] dark:text-slate-100'
          }`}
        >
          {isFullscreen ? (
            <Minimize2 className="w-3.5 h-3.5 text-[#C59B27]" />
          ) : (
            <Maximize2 className="w-3.5 h-3.5 text-[#C59B27]" />
          )}
          <span className="hidden sm:inline">{isFullscreen ? 'تصغير' : 'ملء الشاشة'}</span>
        </button>
      </div>
    </div>
  );
}

interface EvaluationMatrixTableProps {
  sheet: DailyEvaluationSheet;
  entries: DailyStudentEvaluationEntry[];
  readOnly: boolean;
  busy: boolean;
  matrixScale: DailyEvalMatrixScale;
  isFullscreen: boolean;
  onPrepChange?: (studentNationalId: string, colId: string, val: string) => void;
  onGeneralChange?: (studentNationalId: string, critId: string, val: string) => void;
  onRemovePrepColumn?: (colId: string, label: string) => void;
  onEditNote?: (entry: DailyStudentEvaluationEntry) => void;
  onViewStudentReport: (
    entry: DailyStudentEvaluationEntry,
    metrics: DailyStudentComputedMetrics
  ) => void;
}

export function EvaluationMatrixTable({
  sheet,
  entries,
  readOnly,
  busy,
  matrixScale,
  isFullscreen,
  onPrepChange,
  onGeneralChange,
  onRemovePrepColumn,
  onEditNote,
  onViewStudentReport,
}: EvaluationMatrixTableProps) {
  const scale = useMemo(
    () => normalizeScaleLevels(sheet.scaleLevelsSnapshot),
    [sheet.scaleLevelsSnapshot]
  );
  const scaleMap = useMemo(() => new Map(scale.map((s) => [s.id, s])), [scale]);
  const criteria = useMemo(
    () => normalizeGeneralCriteria(sheet.criteriaSnapshot),
    [sheet.criteriaSnapshot]
  );

  if (entries.length === 0) {
    return (
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center text-sm text-slate-500 dark:text-slate-400">
        لا يوجد طلبة مطابقون للعرض في هذا السجل.
      </div>
    );
  }

  const isFitMode = matrixScale === 'fit';
  const totalEvalCols = sheet.prepColumns.length + criteria.length;
  // In fit-to-screen mode up to ~9 evaluation columns fit naturally inside the desktop container without horizontal scrolling;
  // beyond that (e.g. 8+ added preps), allow subtle horizontal scroll rather than crushing cells below legibility.
  const useTableFixed = isFitMode && totalEvalCols <= 9;

  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden shadow-xs">
      <div
        className={`overflow-y-auto ${
          useTableFixed ? 'overflow-x-auto lg:overflow-x-hidden' : 'overflow-x-auto'
        } ${isFullscreen ? 'max-h-[calc(100vh-265px)]' : 'max-h-[68vh]'}`}
      >
        <table
          className={`w-full border-collapse ${
            useTableFixed
              ? 'min-w-[820px] lg:min-w-0 lg:table-fixed text-[11px]'
              : isFitMode
              ? 'min-w-max text-[11px]'
              : 'min-w-max text-xs sm:text-sm'
          }`}
        >
          <thead className="sticky top-0 z-20">
            {/* Group Headers */}
            <tr className="bg-[#0B1F3A] text-white border-b border-white/15">
              <th
                rowSpan={2}
                className={`${
                  useTableFixed ? 'w-8 px-1' : 'w-11 px-2.5'
                } py-2 text-center font-bold border-l border-white/15`}
              >
                #
              </th>
              <th
                rowSpan={2}
                className={`sticky right-0 z-30 bg-[#0B1F3A] text-right font-extrabold border-l border-white/15 shadow-[-4px_0_8px_-4px_rgba(0,0,0,0.28)] ${
                  useTableFixed
                    ? 'w-[140px] lg:w-[15%] px-2 py-2'
                    : isFitMode
                    ? 'min-w-[145px] px-2.5 py-2'
                    : 'min-w-[162px] px-2.5 py-2'
                }`}
              >
                اسم الطالب
              </th>
              <th
                colSpan={Math.max(1, sheet.prepColumns.length)}
                className="px-2 py-1.5 text-center font-extrabold border-l border-white/15 bg-[#122d52]"
              >
                التحضير ({sheet.prepColumns.length})
              </th>
              <th
                colSpan={criteria.length}
                className="px-2 py-1.5 text-center font-extrabold border-l border-white/15 bg-[#173a66]"
              >
                المعايير العامة
              </th>
              <th
                colSpan={4}
                className="px-2 py-1.5 text-center font-extrabold bg-[#0B1F3A]"
              >
                الخلاصة
              </th>
            </tr>

            {/* Individual Columns */}
            <tr className="bg-slate-100 dark:bg-slate-800 text-[#0B1F3A] dark:text-slate-100 border-b border-slate-200 dark:border-slate-700 text-[11px]">
              {sheet.prepColumns.map((col) => (
                <th
                  key={col.id}
                  title={col.topic ? `${col.label}: ${col.topic}` : col.label}
                  className={`text-center font-extrabold border-l border-slate-200 dark:border-slate-700 ${
                    useTableFixed
                      ? 'px-1 py-1.5'
                      : 'px-1.5 py-1.5 min-w-[84px]'
                  }`}
                >
                  <div className="flex items-center justify-center gap-1">
                    <span className="truncate">{col.label}</span>
                    {!readOnly && sheet.prepColumns.length > 1 && onRemovePrepColumn && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => onRemovePrepColumn(col.id, col.label)}
                        title={`حذف ${col.label}`}
                        aria-label={`حذف ${col.label}`}
                        className="p-0.5 rounded text-slate-400 hover:text-rose-600 cursor-pointer shrink-0"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                  {col.topic && (
                    <div className="text-[10px] font-medium text-slate-500 truncate mx-auto max-w-[78px]">
                      {col.topic}
                    </div>
                  )}
                </th>
              ))}

              {criteria.map((crit) => (
                <th
                  key={crit.id}
                  title={crit.label}
                  className={`text-center font-extrabold border-l border-slate-200 dark:border-slate-700 bg-sky-50/60 dark:bg-slate-800/80 ${
                    useTableFixed
                      ? 'px-1 py-1.5'
                      : 'px-1.5 py-1.5 min-w-[78px]'
                  }`}
                >
                  <span className="block truncate">{crit.label}</span>
                </th>
              ))}

              <th className="text-center font-extrabold border-l border-slate-200 dark:border-slate-700 px-1.5 py-1.5 min-w-[58px]">
                تحضير %
              </th>
              <th className="text-center font-extrabold border-l border-slate-200 dark:border-slate-700 px-1.5 py-1.5 min-w-[58px]">
                عامة %
              </th>
              <th className="text-center font-extrabold border-l border-slate-200 dark:border-slate-700 px-1.5 py-1.5 min-w-[82px] bg-[#0B1F3A]/5 dark:bg-slate-900">
                النهائي
              </th>
              <th className="text-center font-extrabold px-1.5 py-1.5 min-w-[70px]">
                إجراءات
              </th>
            </tr>
          </thead>

          <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
            {entries.map((entry, idx) => {
              const metrics = computeStudentDailyEvaluationMetrics({ sheet, entry });
              return (
                <tr
                  key={`${entry.id}__${entry.studentNationalId || entry.studentId || idx}`}
                  className="hover:bg-blue-50/40 dark:hover:bg-slate-800/50 transition-colors"
                >
                  <td className="text-center text-[11px] font-bold text-slate-500 tabular-nums border-l border-slate-200 dark:border-slate-800 px-1 py-2">
                    {idx + 1}
                  </td>

                  <td
                    title={`${entry.studentFullName} (${entry.studentNationalId})`}
                    className="sticky right-0 z-10 bg-white dark:bg-slate-900 text-right border-l border-slate-200 dark:border-slate-800 shadow-[-4px_0_8px_-4px_rgba(15,23,42,0.08)] px-2.5 py-2"
                  >
                    <div className="font-bold text-[#0B1F3A] dark:text-white leading-snug text-xs truncate">
                      {entry.studentFullName}
                    </div>
                  </td>

                  {/* Prep Columns */}
                  {sheet.prepColumns.map((col) => {
                    const currentVal = entry.prepRatings?.[col.id] || '';
                    const lvl = currentVal ? scaleMap.get(currentVal) : null;
                    return (
                      <td
                        key={col.id}
                        className={`text-center border-l border-slate-200 dark:border-slate-800 ${
                          isFitMode ? 'px-0.5 py-1' : 'px-1.5 py-2'
                        }`}
                      >
                        {readOnly ? (
                          lvl ? (
                            <span
                              className={`inline-block rounded border font-bold ${
                                isFitMode ? 'px-1.5 py-0.5 text-[10px]' : 'px-2 py-1 text-[11px]'
                              } ${TONE_BADGE_CLASSES[lvl.colorTone || 'slate']}`}
                            >
                              {lvl.label}
                            </span>
                          ) : (
                            <span
                              title={UNRATED_DAILY_EVAL_LABEL}
                              className="text-[10px] text-slate-400"
                            >
                              {isFitMode ? '—' : 'غير مقيّم'}
                            </span>
                          )
                        ) : (
                          <select
                            aria-label={`${entry.studentFullName} - ${col.label}`}
                            title={
                              lvl
                                ? `${col.label}: ${lvl.label}`
                                : `${col.label}: ${UNRATED_DAILY_EVAL_LABEL}`
                            }
                            value={currentVal}
                            disabled={busy}
                            onChange={(e) =>
                              onPrepChange?.(entry.studentNationalId, col.id, e.target.value)
                            }
                            className={`w-full rounded-lg border cursor-pointer text-center font-bold transition-colors ${
                              isFitMode
                                ? 'min-h-[30px] px-0.5 py-0.5 text-[11px]'
                                : 'min-h-[38px] max-w-[104px] px-1.5 py-1 text-xs'
                            } ${
                              lvl
                                ? TONE_BADGE_CLASSES[lvl.colorTone || 'slate']
                                : 'bg-white dark:bg-slate-800 border-slate-300 dark:border-slate-700 text-slate-500 dark:text-slate-400'
                            }`}
                          >
                            <option value="">
                              {isFitMode ? '—' : 'غير مقيّم'}
                            </option>
                            {scale.map((s) => (
                              <option key={s.id} value={s.id}>
                                {s.label}
                              </option>
                            ))}
                          </select>
                        )}
                      </td>
                    );
                  })}

                  {/* General Monthly Criteria */}
                  {criteria.map((crit) => {
                    const currentVal = entry.generalRatings?.[crit.id] || '';
                    const lvl = currentVal ? scaleMap.get(currentVal) : null;
                    return (
                      <td
                        key={crit.id}
                        className={`text-center border-l border-slate-200 dark:border-slate-800 ${
                          isFitMode ? 'px-0.5 py-1' : 'px-1.5 py-2'
                        }`}
                      >
                        {readOnly ? (
                          lvl ? (
                            <span
                              className={`inline-block rounded border font-bold ${
                                isFitMode ? 'px-1.5 py-0.5 text-[10px]' : 'px-2 py-1 text-[11px]'
                              } ${TONE_BADGE_CLASSES[lvl.colorTone || 'slate']}`}
                            >
                              {lvl.label}
                            </span>
                          ) : (
                            <span
                              title={UNRATED_DAILY_EVAL_LABEL}
                              className="text-[10px] text-slate-400"
                            >
                              {isFitMode ? '—' : 'غير مقيّم'}
                            </span>
                          )
                        ) : (
                          <select
                            aria-label={`${entry.studentFullName} - ${crit.label}`}
                            title={
                              lvl
                                ? `${crit.label}: ${lvl.label}`
                                : `${crit.label}: ${UNRATED_DAILY_EVAL_LABEL}`
                            }
                            value={currentVal}
                            disabled={busy}
                            onChange={(e) =>
                              onGeneralChange?.(
                                entry.studentNationalId,
                                crit.id,
                                e.target.value
                              )
                            }
                            className={`w-full rounded-lg border cursor-pointer text-center font-bold transition-colors ${
                              isFitMode
                                ? 'min-h-[30px] px-0.5 py-0.5 text-[11px]'
                                : 'min-h-[38px] max-w-[104px] px-1.5 py-1 text-xs'
                            } ${
                              lvl
                                ? TONE_BADGE_CLASSES[lvl.colorTone || 'slate']
                                : 'bg-white dark:bg-slate-800 border-slate-300 dark:border-slate-700 text-slate-500 dark:text-slate-400'
                            }`}
                          >
                            <option value="">
                              {isFitMode ? '—' : 'غير مقيّم'}
                            </option>
                            {scale.map((s) => (
                              <option key={s.id} value={s.id}>
                                {s.label}
                              </option>
                            ))}
                          </select>
                        )}
                      </td>
                    );
                  })}

                  {/* Prep % */}
                  <td className="text-center border-l border-slate-200 dark:border-slate-800 px-1.5 py-1.5">
                    {metrics.prepPercentage !== null ? (
                      <span
                        title={metrics.prepVerbalLabel}
                        className="text-xs font-extrabold tabular-nums text-[#0B1F3A] dark:text-white"
                      >
                        {metrics.prepPercentage}%
                      </span>
                    ) : (
                      <span className="text-[11px] text-slate-300">—</span>
                    )}
                  </td>

                  {/* General % */}
                  <td className="text-center border-l border-slate-200 dark:border-slate-800 px-1.5 py-1.5">
                    {metrics.generalPercentage !== null ? (
                      <span
                        title={metrics.generalVerbalLabel}
                        className="text-xs font-extrabold tabular-nums text-[#0B1F3A] dark:text-white"
                      >
                        {metrics.generalPercentage}%
                      </span>
                    ) : (
                      <span className="text-[11px] text-slate-300">—</span>
                    )}
                  </td>

                  {/* Final Overall Summary */}
                  <td className="text-center border-l border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 px-1.5 py-1.5">
                    {metrics.overallPercentage !== null ? (
                      <span
                        className={`inline-flex items-center justify-center gap-1 px-1.5 py-0.5 rounded-md border text-[11px] font-extrabold tabular-nums whitespace-nowrap ${TONE_BADGE_CLASSES[metrics.overallColorTone]}`}
                      >
                        <span>{metrics.overallPercentage}%</span>
                      </span>
                    ) : (
                      <span className="text-[11px] text-slate-300">—</span>
                    )}
                  </td>

                  {/* Merged Compact Actions: Note + Report */}
                  <td className="text-center px-1.5 py-1.5">
                    <div className="inline-flex items-center justify-center gap-1">
                      {!readOnly && (
                        <button
                          type="button"
                          aria-label={
                            entry.teacherNote
                              ? `تعديل ملاحظة ${entry.studentFullName}`
                              : `إضافة ملاحظة للطالب ${entry.studentFullName}`
                          }
                          title={entry.teacherNote ? entry.teacherNote : 'إضافة ملاحظة'}
                          onClick={() => onEditNote?.(entry)}
                          className={`min-h-[28px] w-[28px] inline-flex items-center justify-center rounded-md cursor-pointer ${
                            entry.teacherNote
                              ? 'bg-amber-50 border border-amber-300 text-amber-800'
                              : 'bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          <MessageSquareText className="w-3.5 h-3.5 shrink-0" />
                        </button>
                      )}
                      <button
                        type="button"
                        aria-label={`عرض تقرير ${entry.studentFullName}`}
                        title={`عرض تقرير ${entry.studentFullName}`}
                        onClick={() => onViewStudentReport(entry, metrics)}
                        className="min-h-[28px] w-[28px] inline-flex items-center justify-center rounded-md bg-[#0B1F3A]/8 hover:bg-[#0B1F3A]/15 dark:bg-slate-800 dark:hover:bg-slate-700 text-[#0B1F3A] dark:text-white cursor-pointer"
                      >
                        <FileText className="w-3.5 h-3.5 text-[#C59B27] shrink-0" />
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

interface StudentFocusEntryCardProps {
  sheet: DailyEvaluationSheet;
  entries: DailyStudentEvaluationEntry[];
  readOnly?: boolean;
  busy: boolean;
  onPrepChange: (studentNationalId: string, colId: string, val: string) => void;
  onGeneralChange: (studentNationalId: string, critId: string, val: string) => void;
  onInlineNoteChange: (
    studentNationalId: string,
    noteText: string,
    visibleToStudent: boolean
  ) => void;
  onViewStudentReport: (
    entry: DailyStudentEvaluationEntry,
    metrics: DailyStudentComputedMetrics
  ) => void;
}

export function StudentFocusEntryCard({
  sheet,
  entries,
  readOnly = false,
  busy,
  onPrepChange,
  onGeneralChange,
  onInlineNoteChange,
  onViewStudentReport,
}: StudentFocusEntryCardProps) {
  const scale = useMemo(
    () => normalizeScaleLevels(sheet.scaleLevelsSnapshot),
    [sheet.scaleLevelsSnapshot]
  );
  const criteria = useMemo(
    () => normalizeGeneralCriteria(sheet.criteriaSnapshot),
    [sheet.criteriaSnapshot]
  );

  const [selectedStudentId, setSelectedStudentId] = useState<string>(
    () => entries[0]?.studentNationalId || ''
  );

  const activeIndex = useMemo(() => {
    const idx = entries.findIndex((e) => e.studentNationalId === selectedStudentId);
    return idx >= 0 ? idx : 0;
  }, [entries, selectedStudentId]);

  const currentEntry = entries[activeIndex] ?? null;

  if (!currentEntry) {
    return (
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center text-sm text-slate-500">
        لا يوجد طلبة مطابقون للعرض.
      </div>
    );
  }

  const metrics = computeStudentDailyEvaluationMetrics({ sheet, entry: currentEntry });
  const prevStudent = activeIndex > 0 ? entries[activeIndex - 1] : null;
  const nextStudent = activeIndex < entries.length - 1 ? entries[activeIndex + 1] : null;

  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 space-y-5 shadow-xs">
      {/* Navigation & Live Summary Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-4 border-b border-slate-200 dark:border-slate-800">
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            disabled={!prevStudent || busy}
            onClick={() => prevStudent && setSelectedStudentId(prevStudent.studentNationalId)}
            aria-label="الطالب السابق"
            className="min-h-[40px] inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 text-xs font-bold text-[#0B1F3A] dark:text-white cursor-pointer disabled:opacity-40"
          >
            <ChevronRight className="w-4 h-4" />
            <span>السابق</span>
          </button>

          <select
            aria-label="اختيار الطالب للإدخال السريع"
            value={currentEntry.studentNationalId}
            onChange={(e) => setSelectedStudentId(e.target.value)}
            className="min-h-[40px] min-w-[210px] px-3 py-1.5 text-sm font-extrabold rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-[#0B1F3A] dark:text-white cursor-pointer"
          >
            {entries.map((st, idx) => (
              <option
                key={`${st.studentNationalId || st.studentId}_${idx}`}
                value={st.studentNationalId}
              >
                {idx + 1}. {st.studentFullName} ({st.studentNationalId})
              </option>
            ))}
          </select>

          <button
            type="button"
            disabled={!nextStudent || busy}
            onClick={() => nextStudent && setSelectedStudentId(nextStudent.studentNationalId)}
            aria-label="الطالب التالي"
            className="min-h-[40px] inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-[#0B1F3A] hover:bg-[#1E4E8C] text-xs font-bold text-white cursor-pointer disabled:opacity-40"
          >
            <span>التالي</span>
            <ChevronLeft className="w-4 h-4 text-[#C59B27]" />
          </button>

          <span className="text-xs font-bold text-slate-500 tabular-nums">
            طالب {activeIndex + 1} من {entries.length}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="text-xs font-bold text-slate-600 dark:text-slate-300 flex flex-wrap items-center gap-2.5 tabular-nums">
            <span>
              التحضير:{' '}
              <strong className="text-[#0B1F3A] dark:text-white">
                {metrics.prepPercentage !== null ? `${metrics.prepPercentage}%` : '—'}
              </strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              العامة:{' '}
              <strong className="text-[#0B1F3A] dark:text-white">
                {metrics.generalPercentage !== null ? `${metrics.generalPercentage}%` : '—'}
              </strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              النهائي:{' '}
              <strong className="text-[#0B1F3A] dark:text-[#f2d06b] text-sm">
                {metrics.overallPercentage !== null
                  ? `${metrics.overallPercentage}% (${metrics.overallVerbalLabel})`
                  : UNRATED_DAILY_EVAL_LABEL}
              </strong>
            </span>
          </div>

          <button
            type="button"
            onClick={() => onViewStudentReport(currentEntry, metrics)}
            className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 text-xs font-bold text-[#0B1F3A] dark:text-white cursor-pointer"
          >
            <FileText className="w-3.5 h-3.5 text-[#C59B27]" />
            <span>معاينة التقرير</span>
          </button>
        </div>
      </div>

      {/* Two-column Rating Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Prep Columns */}
        <div className="space-y-3">
          <h4 className="font-display text-sm font-extrabold text-[#0B1F3A] dark:text-white">
            أولاً: تقييم التحضير ({sheet.prepColumns.length})
          </h4>
          <div className="space-y-2.5">
            {sheet.prepColumns.map((col) => {
              const currentVal = currentEntry.prepRatings?.[col.id] || '';
              return (
                <div
                  key={col.id}
                  className="p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-800/40 space-y-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs sm:text-sm font-extrabold text-[#0B1F3A] dark:text-white">
                      {col.label}
                    </span>
                    {col.topic && (
                      <span className="text-[11px] font-medium text-slate-500 truncate max-w-[200px]">
                        {col.topic}
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {scale.map((lvl) => {
                      const active = currentVal === lvl.id;
                      return (
                        <button
                          key={lvl.id}
                          type="button"
                          disabled={busy || readOnly}
                          aria-pressed={active}
                          onClick={() =>
                            !readOnly &&
                            onPrepChange(
                              currentEntry.studentNationalId,
                              col.id,
                              active ? '' : lvl.id
                            )
                          }
                          className={`min-h-[38px] px-3 py-1.5 rounded-lg border text-xs font-bold transition-colors ${readOnly ? 'cursor-default opacity-80' : 'cursor-pointer'} ${
                            active
                              ? TONE_ACTIVE_BUTTON_CLASSES[lvl.colorTone || 'blue']
                              : 'bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-200 hover:bg-slate-100'
                          }`}
                        >
                          {lvl.label}
                        </button>
                      );
                    })}
                    {currentVal && !readOnly && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          onPrepChange(currentEntry.studentNationalId, col.id, '')
                        }
                        className="min-h-[38px] px-2.5 py-1.5 rounded-lg text-[11px] font-bold text-slate-500 hover:text-rose-700 cursor-pointer"
                      >
                        مسح
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* General Monthly Criteria */}
        <div className="space-y-3">
          <h4 className="font-display text-sm font-extrabold text-[#0B1F3A] dark:text-white">
            ثانياً: التقييمات العامة الشهرية ({criteria.length})
          </h4>
          <div className="space-y-2.5">
            {criteria.map((crit) => {
              const currentVal = currentEntry.generalRatings?.[crit.id] || '';
              return (
                <div
                  key={crit.id}
                  className="p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-800/40 space-y-2"
                >
                  <div className="text-xs sm:text-sm font-extrabold text-[#0B1F3A] dark:text-white">
                    {crit.label}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {scale.map((lvl) => {
                      const active = currentVal === lvl.id;
                      return (
                        <button
                          key={lvl.id}
                          type="button"
                          disabled={busy || readOnly}
                          aria-pressed={active}
                          onClick={() =>
                            !readOnly &&
                            onGeneralChange(
                              currentEntry.studentNationalId,
                              crit.id,
                              active ? '' : lvl.id
                            )
                          }
                          className={`min-h-[38px] px-3 py-1.5 rounded-lg border text-xs font-bold transition-colors ${readOnly ? 'cursor-default opacity-80' : 'cursor-pointer'} ${
                            active
                              ? TONE_ACTIVE_BUTTON_CLASSES[lvl.colorTone || 'blue']
                              : 'bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-200 hover:bg-slate-100'
                          }`}
                        >
                          {lvl.label}
                        </button>
                      );
                    })}
                    {currentVal && !readOnly && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          onGeneralChange(currentEntry.studentNationalId, crit.id, '')
                        }
                        className="min-h-[38px] px-2.5 py-1.5 rounded-lg text-[11px] font-bold text-slate-500 hover:text-rose-700 cursor-pointer"
                      >
                        مسح
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Inline Teacher Note */}
      <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label
            htmlFor={`focus-note-${currentEntry.studentNationalId}`}
            className="text-xs font-extrabold text-[#0B1F3A] dark:text-white flex items-center gap-1.5"
          >
            <MessageSquareText className="w-4 h-4 text-[#C59B27]" />
            <span>ملاحظة المدرس الخاصة بهذا الطالب (تُحفظ مع زر حفظ التقييمات)</span>
          </label>
          <label className="flex items-center gap-2 text-xs font-bold text-slate-600 dark:text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              disabled={readOnly}
              checked={currentEntry.noteVisibleToStudent !== false}
              onChange={(e) =>
                !readOnly &&
                onInlineNoteChange(
                  currentEntry.studentNationalId,
                  currentEntry.teacherNote || '',
                  e.target.checked
                )
              }
              className="w-4 h-4 accent-[#0B1F3A]"
            />
            <span>إظهار للطالب وولي الأمر</span>
          </label>
        </div>
        <textarea
          id={`focus-note-${currentEntry.studentNationalId}`}
          rows={2}
          disabled={readOnly}
          value={currentEntry.teacherNote || ''}
          onChange={(e) =>
            onInlineNoteChange(
              currentEntry.studentNationalId,
              e.target.value,
              currentEntry.noteVisibleToStudent !== false
            )
          }
          placeholder="أدخل ملاحظة مختصرة حول تحضير الطالب والتزامه..."
          className="w-full p-2.5 text-xs sm:text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-[#0B1F3A] dark:text-white"
        />
      </div>
    </div>
  );
}

export function StudentEvaluationDetailModal({
  sheet,
  entry,
  metrics,
  onClose,
}: {
  sheet: DailyEvaluationSheet;
  entry: DailyStudentEvaluationEntry;
  metrics: DailyStudentComputedMetrics;
  onClose: () => void;
}) {
  const scale = normalizeScaleLevels(sheet.scaleLevelsSnapshot);
  const scaleMap = new Map(scale.map((s) => [s.id, s]));
  const criteria = normalizeGeneralCriteria(sheet.criteriaSnapshot);

  return (
    <div
      className="fixed inset-0 z-[60] bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="تقرير التقييم اليومي للطالب"
    >
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-2xl max-h-[90vh] overflow-y-auto shadow-xl">
        <div className="sticky top-0 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-5 py-4 flex items-center justify-between gap-2">
          <div>
            <h4 className="font-display text-base font-extrabold text-[#0B1F3A] dark:text-white">
              تقرير التقييم اليومي — {entry.studentFullName}
            </h4>
            <p className="text-xs text-slate-500">
              {sheet.subjectName} · {sheet.className} ({sheet.sectionName}) ·{' '}
              {DAILY_EVAL_SEMESTER_LABELS[sheet.semester]} /{' '}
              {DAILY_EVAL_MONTH_LABELS[sheet.month]}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق"
            className="p-1.5 text-slate-400 hover:text-slate-700 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-5">
          {/* Summary Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 text-center space-y-1">
              <div className="text-[11px] font-bold text-slate-500">معدل التحضير</div>
              <div className="text-lg font-extrabold tabular-nums text-[#0B1F3A] dark:text-white">
                {metrics.prepPercentage !== null ? `${metrics.prepPercentage}%` : '—'}
              </div>
              <span
                className={`inline-block px-2 py-0.5 rounded border text-[11px] font-bold ${
                  TONE_BADGE_CLASSES[metrics.prepColorTone]
                }`}
              >
                {metrics.prepVerbalLabel}
              </span>
            </div>

            <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 text-center space-y-1">
              <div className="text-[11px] font-bold text-slate-500">
                التقييمات العامة الشهرية
              </div>
              <div className="text-lg font-extrabold tabular-nums text-[#0B1F3A] dark:text-white">
                {metrics.generalPercentage !== null ? `${metrics.generalPercentage}%` : '—'}
              </div>
              <span
                className={`inline-block px-2 py-0.5 rounded border text-[11px] font-bold ${
                  TONE_BADGE_CLASSES[metrics.generalColorTone]
                }`}
              >
                {metrics.generalVerbalLabel}
              </span>
            </div>

            <div className="p-3.5 rounded-xl border border-[#C59B27]/50 bg-[#0B1F3A] text-white text-center space-y-1">
              <div className="text-[11px] font-bold text-[#f2d06b]">النتيجة النهائية للشهر</div>
              <div className="text-xl font-extrabold tabular-nums">
                {metrics.overallPercentage !== null ? `${metrics.overallPercentage}%` : '—'}
              </div>
              <span
                className={`inline-block px-2.5 py-0.5 rounded border text-[11px] font-bold ${
                  TONE_BADGE_CLASSES[metrics.overallColorTone]
                }`}
              >
                {metrics.overallVerbalLabel}
              </span>
            </div>
          </div>

          {/* Sequential Prep Details */}
          <div className="space-y-2">
            <h5 className="font-display text-sm font-extrabold text-[#0B1F3A] dark:text-white">
              أولاً: درجات التحضير المتسلسلة ({metrics.evaluatedPrepCount} مقيّم من{' '}
              {metrics.totalPrepColumns})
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
                      <span
                        className={`px-2 py-0.5 rounded border text-[11px] font-bold shrink-0 ${
                          TONE_BADGE_CLASSES[lvl.colorTone || 'slate']
                        }`}
                      >
                        {lvl.label}
                      </span>
                    ) : (
                      <span className="text-[11px] text-slate-400 shrink-0">
                        {UNRATED_DAILY_EVAL_LABEL}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* General Monthly Criteria */}
          <div className="space-y-2">
            <h5 className="font-display text-sm font-extrabold text-[#0B1F3A] dark:text-white">
              ثانياً: التقييمات العامة الشهرية ({metrics.evaluatedCriteriaCount} مقيّم من{' '}
              {metrics.totalCriteriaCount})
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
                      <span
                        className={`px-2 py-0.5 rounded border text-[11px] font-bold ${
                          TONE_BADGE_CLASSES[lvl.colorTone || 'slate']
                        }`}
                      >
                        {lvl.label}
                      </span>
                    ) : (
                      <span className="text-[11px] text-slate-400">
                        {UNRATED_DAILY_EVAL_LABEL}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Formula Transparency & Note */}
          <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-1.5 text-xs">
            <p className="font-bold text-[#0B1F3A] dark:text-white">تفاصيل صيغة الاحتساب:</p>
            <p className="text-slate-600 dark:text-slate-300">{metrics.formulaExplanation}</p>
          </div>

          {entry.teacherNote && (
            <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 space-y-1 text-xs">
              <p className="font-extrabold text-amber-950 dark:text-amber-200">
                ملاحظة المدرس (
                {entry.noteVisibleToStudent
                  ? 'ظاهرة للطالب وولي الأمر'
                  : 'داخلية للمدرس والإدارة فقط'}
                ):
              </p>
              <p className="text-amber-900 dark:text-amber-100 leading-relaxed">
                {entry.teacherNote}
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
