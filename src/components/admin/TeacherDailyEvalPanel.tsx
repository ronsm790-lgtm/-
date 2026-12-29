import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  BookOpenCheck,
  CheckCircle2,
  ClipboardCheck,
  Eye,
  ListChecks,
  MessageSquareText,
  Plus,
  RotateCcw,
  Save,
  Search,
  Send,
  Settings2,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import type {
  DailyEvaluationSheet,
  DailyStudentComputedMetrics,
  DailyStudentEvaluationEntry,
} from '../../types/school.ts';
import {
  DAILY_EVAL_STATUS_LABELS,
  computeStudentDailyEvaluationMetrics,
  evaluateSheetEvalCompleteness,
  evaluateStudentEvalCompleteness,
  getDefaultPrepLevelId,
  normalizeGeneralCriteria,
  normalizeScaleLevels,
} from '../../lib/dailyEvaluationRules.ts';
import { TONE_BADGE_CLASSES } from './DailyEvaluationWorkspace.tsx';

export type TeacherDailySubTab = 'prep' | 'general' | 'summary';
export type GeneralEntrySubMode = 'detailed' | 'direct';
export type CompletenessFilter = 'all' | 'complete' | 'incomplete';

interface TeacherDailyEvalPanelProps {
  sheet: DailyEvaluationSheet;
  entries: DailyStudentEvaluationEntry[];
  readOnly: boolean;
  busy: boolean;
  autoSaveState: 'idle' | 'saving' | 'saved' | 'error';
  hasUnsavedChanges: boolean;
  selectedPrepId: string;
  onSelectPrepId: (id: string) => void;
  showAddPrepInput: boolean;
  newPrepTopic: string;
  onShowAddPrepInputChange: (show: boolean) => void;
  onNewPrepTopicChange: (val: string) => void;
  onAddPrepColumn: () => void;
  onRemovePrepColumn: (colId: string, label: string) => void;
  onPrepChange: (studentNationalId: string, colId: string, val: string) => void;
  onGeneralChange: (studentNationalId: string, critId: string, val: string) => void;
  onDirectGeneralChange: (
    studentNationalId: string,
    patch: { levelId?: string | null; score?: number | null }
  ) => void;
  onManualOverallChange: (
    studentNationalId: string,
    patch: { levelId?: string | null; score?: number | null }
  ) => void;
  onBulkFillColumn: (params: {
    targetKind: 'prep' | 'general';
    targetId: string;
    targetLabel: string;
    value: string | null;
    onlyUnrated: boolean;
  }) => void;
  onSaveEntries: () => void;
  onApproveOrPublish: (status: 'approved' | 'published') => void;
  onOpenSettings: () => void;
  onEditNote: (entry: DailyStudentEvaluationEntry) => void;
  onViewStudentReport: (
    entry: DailyStudentEvaluationEntry,
    metrics: DailyStudentComputedMetrics
  ) => void;
}

const STATUS_BADGE_CLASSES: Record<DailyEvaluationSheet['status'], string> = {
  draft:
    'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-200 dark:border-amber-800',
  approved:
    'bg-sky-50 text-sky-800 border-sky-200 dark:bg-sky-950/40 dark:text-sky-200 dark:border-sky-800',
  published:
    'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-200 dark:border-emerald-800',
};

function fmtPct(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return '—';
  return `${Number.isInteger(val) ? val : Math.round(val * 10) / 10}%`;
}

export function TeacherDailyEvalPanel({
  sheet,
  entries,
  readOnly,
  busy,
  autoSaveState,
  hasUnsavedChanges,
  selectedPrepId,
  onSelectPrepId,
  showAddPrepInput,
  newPrepTopic,
  onShowAddPrepInputChange,
  onNewPrepTopicChange,
  onAddPrepColumn,
  onRemovePrepColumn,
  onPrepChange,
  onGeneralChange,
  onDirectGeneralChange,
  onManualOverallChange,
  onBulkFillColumn,
  onSaveEntries,
  onApproveOrPublish,
  onOpenSettings,
  onEditNote,
  onViewStudentReport,
}: TeacherDailyEvalPanelProps) {
  const scale = useMemo(
    () => normalizeScaleLevels(sheet.scaleLevelsSnapshot),
    [sheet.scaleLevelsSnapshot]
  );
  const scaleMap = useMemo(() => new Map(scale.map((l) => [l.id, l])), [scale]);
  const criteria = useMemo(
    () => normalizeGeneralCriteria(sheet.criteriaSnapshot),
    [sheet.criteriaSnapshot]
  );
  const defaultPrepLevelId = useMemo(() => getDefaultPrepLevelId(scale), [scale]);

  const [subTab, setSubTab] = useState<TeacherDailySubTab>('prep');
  const [generalMode, setGeneralMode] = useState<GeneralEntrySubMode>('detailed');
  const [selectedCritId, setSelectedCritId] = useState<string>(() => criteria[0]?.id || '');
  const [searchQuery, setSearchQuery] = useState('');
  const [completenessFilter, setCompletenessFilter] = useState<CompletenessFilter>('all');
  const [bulkPrepLevelId, setBulkPrepLevelId] = useState<string>(defaultPrepLevelId);
  const [bulkCritLevelId, setBulkCritLevelId] = useState<string>(
    () => scale[scale.length - 1]?.id || defaultPrepLevelId
  );

  // Keep selected criterion valid when criteria snapshot changes
  useEffect(() => {
    if (criteria.length > 0 && !criteria.some((c) => c.id === selectedCritId)) {
      setSelectedCritId(criteria[0].id);
    }
  }, [criteria, selectedCritId]);

  // Keep bulk prep dropdown valid when scale changes
  useEffect(() => {
    if (scale.length > 0 && !scale.some((s) => s.id === bulkPrepLevelId)) {
      setBulkPrepLevelId(defaultPrepLevelId);
    }
    if (scale.length > 0 && !scale.some((s) => s.id === bulkCritLevelId)) {
      setBulkCritLevelId(scale[scale.length - 1]?.id || defaultPrepLevelId);
    }
  }, [scale, bulkPrepLevelId, bulkCritLevelId, defaultPrepLevelId]);

  const activePrepCol = useMemo(
    () => sheet.prepColumns.find((c) => c.id === selectedPrepId) ?? sheet.prepColumns[0] ?? null,
    [sheet.prepColumns, selectedPrepId]
  );

  const activeCriterion = useMemo(
    () => criteria.find((c) => c.id === selectedCritId) ?? criteria[0] ?? null,
    [criteria, selectedCritId]
  );

  const sheetCompleteness = useMemo(
    () => evaluateSheetEvalCompleteness({ sheet, entries }),
    [sheet, entries]
  );

  const rowComputed = useMemo(() => {
    const map = new Map<
      string,
      {
        completeness: ReturnType<typeof evaluateStudentEvalCompleteness>;
        metrics: DailyStudentComputedMetrics;
      }
    >();
    for (const entry of entries) {
      map.set(entry.studentNationalId, {
        completeness: evaluateStudentEvalCompleteness({ sheet, entry }),
        metrics: computeStudentDailyEvaluationMetrics({ sheet, entry }),
      });
    }
    return map;
  }, [sheet, entries]);

  const filteredEntries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return entries.filter((entry) => {
      if (q) {
        const matchesName = entry.studentFullName.toLowerCase().includes(q);
        const matchesId = entry.studentNationalId.toLowerCase().includes(q);
        if (!matchesName && !matchesId) return false;
      }
      if (completenessFilter !== 'all') {
        const isComplete = rowComputed.get(entry.studentNationalId)?.completeness.isComplete ?? false;
        if (completenessFilter === 'complete' && !isComplete) return false;
        if (completenessFilter === 'incomplete' && isComplete) return false;
      }
      return true;
    });
  }, [entries, searchQuery, completenessFilter, rowComputed]);

  const prepCountsByCol = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const col of sheet.prepColumns) {
      let rated = 0;
      for (const entry of entries) {
        const r = entry.prepRatings?.[col.id];
        if (r && scaleMap.has(r)) rated += 1;
      }
      counts[col.id] = rated;
    }
    return counts;
  }, [sheet.prepColumns, entries, scaleMap]);

  const critCountsById = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const crit of criteria) {
      let rated = 0;
      for (const entry of entries) {
        const comp = rowComputed.get(entry.studentNationalId)?.completeness;
        if (comp?.usedDirectGeneral) {
          rated += 1;
          continue;
        }
        const r = entry.generalRatings?.[crit.id];
        if (r && scaleMap.has(r)) rated += 1;
      }
      counts[crit.id] = rated;
    }
    return counts;
  }, [criteria, entries, rowComputed, scaleMap]);

  const hasIncomplete = sheetCompleteness.incompleteCount > 0;
  const maxScaleNumeric = scale[scale.length - 1]?.numericValue || 100;

  return (
    <div className="space-y-2.5" dir="rtl">
      {/* 1. Compact Sheet Header & Save Status */}
      <div className="bg-white dark:bg-[#0D1E35] border border-slate-200 dark:border-slate-700/80 rounded-xl px-3 py-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
          <span className="font-display text-xs sm:text-sm font-extrabold text-[#0B1F3A] dark:text-white truncate">
            {sheet.subjectName} · {sheet.className} ({sheet.sectionName})
          </span>
          <span
            className={`px-2 py-0.5 rounded-md border text-[10.5px] font-bold shrink-0 ${STATUS_BADGE_CLASSES[sheet.status]}`}
          >
            {DAILY_EVAL_STATUS_LABELS[sheet.status]}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {autoSaveState === 'saving' || hasUnsavedChanges ? (
            <span className="px-2 py-0.5 rounded-md bg-blue-50 dark:bg-blue-950/40 text-[#1E4E8C] dark:text-blue-200 border border-blue-200 dark:border-blue-800 text-[10.5px] font-bold">
              جارٍ الحفظ...
            </span>
          ) : autoSaveState === 'error' ? (
            <span className="px-2 py-0.5 rounded-md bg-rose-50 dark:bg-rose-950/40 text-rose-800 dark:text-rose-200 border border-rose-200 dark:border-rose-800 text-[10.5px] font-bold">
              فشل الحفظ
            </span>
          ) : autoSaveState === 'saved' ? (
            <span className="px-2 py-0.5 rounded-md bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200 border border-emerald-200 dark:border-emerald-800 text-[10.5px] font-bold">
              تم الحفظ
            </span>
          ) : (
            <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 text-[10.5px] font-bold">
              محفوظ محلياً
            </span>
          )}
          {!readOnly && (
            <button
              type="button"
              disabled={busy}
              onClick={onSaveEntries}
              className="h-8 inline-flex items-center gap-1 px-2.5 rounded-lg bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white text-[11px] font-bold cursor-pointer disabled:opacity-50 whitespace-nowrap"
            >
              <Save className="w-3.5 h-3.5 text-[#E3B946]" />
              <span>حفظ</span>
            </button>
          )}
        </div>
      </div>

      {/* 2. Three-Card Summary Strip (unified with TeacherGradesWorkspace) */}
      <div className="grid grid-cols-3 gap-2">
        <div className="bg-white dark:bg-[#0D1E35] border border-slate-200 dark:border-slate-700/80 rounded-xl px-2 py-2 text-center">
          <p className="text-[10.5px] font-bold text-slate-500 dark:text-slate-400 truncate">
            الطلبة
          </p>
          <p className="text-sm sm:text-base font-extrabold text-[#0B1F3A] dark:text-white tabular-nums">
            {sheetCompleteness.totalCount}
          </p>
        </div>
        <div className="bg-white dark:bg-[#0D1E35] border border-emerald-200/80 dark:border-emerald-800/60 rounded-xl px-2 py-2 text-center">
          <p className="text-[10.5px] font-bold text-emerald-700 dark:text-emerald-300 truncate">
            مكتمل
          </p>
          <p className="text-sm sm:text-base font-extrabold text-emerald-700 dark:text-emerald-300 tabular-nums">
            {sheetCompleteness.completeCount}
          </p>
        </div>
        <div className="bg-white dark:bg-[#0D1E35] border border-amber-200/80 dark:border-amber-800/60 rounded-xl px-2 py-2 text-center">
          <p className="text-[10.5px] font-bold text-amber-700 dark:text-amber-300 truncate">
            متبقٍ
          </p>
          <p className="text-sm sm:text-base font-extrabold text-amber-700 dark:text-amber-300 tabular-nums">
            {sheetCompleteness.incompleteCount}
          </p>
        </div>
      </div>

      {/* 3. Three Independent Sub-section Tabs */}
      <div className="bg-white dark:bg-[#0D1E35] border border-slate-200 dark:border-slate-700/80 rounded-xl p-1.5 grid grid-cols-3 gap-1.5">
        <button
          type="button"
          onClick={() => setSubTab('prep')}
          className={`h-9 px-2 rounded-lg border text-[11px] sm:text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-colors truncate ${
            subTab === 'prep'
              ? 'bg-[#0B1F3A] border-[#0B1F3A] text-white'
              : 'bg-slate-50 dark:bg-slate-800/70 border-slate-200 dark:border-slate-700 text-[#0B1F3A] dark:text-slate-200 hover:bg-slate-100'
          }`}
        >
          <BookOpenCheck
            className={`w-3.5 h-3.5 shrink-0 ${subTab === 'prep' ? 'text-[#E3B946]' : 'text-[#1E4E8C] dark:text-blue-300'}`}
          />
          <span className="truncate">التحاضير</span>
          <span
            className={`hidden sm:inline px-1.5 py-0.5 rounded text-[10px] tabular-nums leading-none ${
              subTab === 'prep'
                ? 'bg-white/15 text-[#E3B946]'
                : 'bg-slate-200/80 dark:bg-slate-700 text-slate-700 dark:text-slate-200'
            }`}
          >
            {sheet.prepColumns.length}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setSubTab('general')}
          className={`h-9 px-2 rounded-lg border text-[11px] sm:text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-colors truncate ${
            subTab === 'general'
              ? 'bg-[#0B1F3A] border-[#0B1F3A] text-white'
              : 'bg-slate-50 dark:bg-slate-800/70 border-slate-200 dark:border-slate-700 text-[#0B1F3A] dark:text-slate-200 hover:bg-slate-100'
          }`}
        >
          <ListChecks
            className={`w-3.5 h-3.5 shrink-0 ${subTab === 'general' ? 'text-[#E3B946]' : 'text-[#1E4E8C] dark:text-blue-300'}`}
          />
          <span className="truncate">المعايير العامة</span>
        </button>

        <button
          type="button"
          onClick={() => setSubTab('summary')}
          className={`h-9 px-2 rounded-lg border text-[11px] sm:text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-colors truncate ${
            subTab === 'summary'
              ? 'bg-[#0B1F3A] border-[#0B1F3A] text-white'
              : 'bg-slate-50 dark:bg-slate-800/70 border-slate-200 dark:border-slate-700 text-[#0B1F3A] dark:text-slate-200 hover:bg-slate-100'
          }`}
        >
          <ClipboardCheck
            className={`w-3.5 h-3.5 shrink-0 ${subTab === 'summary' ? 'text-[#E3B946]' : 'text-[#1E4E8C] dark:text-blue-300'}`}
          />
          <span className="truncate">النتيجة والخلاصة</span>
        </button>
      </div>

      {/* 4. Search & Completeness Filter Bar */}
      <div className="bg-white dark:bg-[#0D1E35] border border-slate-200 dark:border-slate-700/80 rounded-xl p-2 flex flex-col sm:flex-row sm:items-center gap-2">
        <div className="relative flex-1 min-w-0">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="بحث باسم الطالب..."
            className="w-full h-9 pr-8 pl-7 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-bold text-[#0B1F3A] dark:text-white"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="مسح البحث"
              className="absolute left-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <div className="grid grid-cols-3 gap-1 shrink-0">
          {(
            [
              { id: 'all', label: 'الكل', count: sheetCompleteness.totalCount },
              { id: 'complete', label: 'مكتمل', count: sheetCompleteness.completeCount },
              { id: 'incomplete', label: 'غير مكتمل', count: sheetCompleteness.incompleteCount },
            ] as const
          ).map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setCompletenessFilter(opt.id)}
              className={`h-9 px-2.5 rounded-lg border text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer transition-colors whitespace-nowrap ${
                completenessFilter === opt.id
                  ? 'bg-[#1E4E8C] border-[#1E4E8C] text-white'
                  : 'bg-slate-50 dark:bg-slate-800/70 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100'
              }`}
            >
              <span>{opt.label}</span>
              <span className="tabular-nums opacity-85">({opt.count})</span>
            </button>
          ))}
        </div>
      </div>

      {/* ═══════════════ TAB 1: التحاضير ═══════════════ */}
      {subTab === 'prep' && (
        <div className="space-y-2.5">
          {/* Prep Selector Strip + Add / Remove */}
          <div className="bg-white dark:bg-[#0D1E35] border border-slate-200 dark:border-slate-700/80 rounded-xl p-2.5 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-extrabold text-[#0B1F3A] dark:text-slate-100">
                اختر التحضير المطلوب:
              </span>
              {!readOnly && activePrepCol && sheet.prepColumns.length > 1 && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onRemovePrepColumn(activePrepCol.id, activePrepCol.label)}
                  className="h-7 inline-flex items-center gap-1 px-2 rounded-lg border border-rose-200 dark:border-rose-800/70 bg-rose-50 dark:bg-rose-950/30 text-rose-700 dark:text-rose-300 text-[10.5px] font-bold cursor-pointer disabled:opacity-50"
                >
                  <Trash2 className="w-3 h-3" />
                  <span>حذف {activePrepCol.label}</span>
                </button>
              )}
            </div>

            <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
              {sheet.prepColumns.map((col) => {
                const isSelected = activePrepCol?.id === col.id;
                const rated = prepCountsByCol[col.id] ?? 0;
                const isAllRated = entries.length > 0 && rated === entries.length;
                return (
                  <button
                    key={col.id}
                    type="button"
                    onClick={() => onSelectPrepId(col.id)}
                    className={`h-9 shrink-0 px-3 rounded-lg border text-[11px] font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                      isSelected
                        ? 'bg-[#0B1F3A] border-[#0B1F3A] text-white'
                        : 'bg-slate-50 dark:bg-slate-800/70 border-slate-200 dark:border-slate-700 text-[#0B1F3A] dark:text-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    <span>{col.label}</span>
                    <span
                      className={`text-[10px] tabular-nums px-1.5 py-0.5 rounded leading-none ${
                        isSelected
                          ? isAllRated
                            ? 'bg-emerald-500/30 text-emerald-100'
                            : 'bg-amber-400/25 text-amber-100'
                          : isAllRated
                            ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                            : 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                      }`}
                    >
                      {rated}/{entries.length}
                    </span>
                  </button>
                );
              })}

              {!readOnly &&
                (!showAddPrepInput ? (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => onShowAddPrepInputChange(true)}
                    className="h-9 shrink-0 px-3 rounded-lg border border-[#E3B946]/60 bg-[#E3B946]/15 hover:bg-[#E3B946]/25 text-[#0B1F3A] dark:text-[#f2d06b] text-[11px] font-extrabold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap disabled:opacity-50"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>تحضير {sheet.prepColumns.length + 1}</span>
                  </button>
                ) : (
                  <div className="flex items-center gap-1 shrink-0 bg-slate-50 dark:bg-slate-800 p-0.5 rounded-lg border border-slate-300 dark:border-slate-600">
                    <input
                      type="text"
                      value={newPrepTopic}
                      onChange={(e) => onNewPrepTopicChange(e.target.value)}
                      placeholder={`موضوع تحضير ${sheet.prepColumns.length + 1} (اختياري)`}
                      className="h-8 px-2 text-xs font-semibold rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[#0B1F3A] dark:text-white w-44"
                    />
                    <button
                      type="button"
                      disabled={busy}
                      onClick={onAddPrepColumn}
                      className="h-8 px-2.5 rounded bg-[#0B1F3A] text-white text-[11px] font-bold cursor-pointer whitespace-nowrap disabled:opacity-50"
                    >
                      إضافة
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onShowAddPrepInputChange(false);
                        onNewPrepTopicChange('');
                      }}
                      aria-label="إلغاء"
                      className="p-1 text-slate-500 hover:text-slate-800 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
            </div>

            {activePrepCol?.topic && (
              <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-slate-800/60 px-2.5 py-1.5 rounded-lg">
                الموضوع: <strong className="text-[#0B1F3A] dark:text-white">{activePrepCol.topic}</strong>
              </p>
            )}
          </div>

          {/* Uniform Rating for All Students Bar */}
          {!readOnly && activePrepCol && (
            <div className="bg-blue-50/70 dark:bg-[#0D1E35] border border-blue-200/80 dark:border-slate-700 rounded-xl p-2.5 flex flex-wrap items-center gap-2">
              <div className="inline-flex items-center gap-1.5 text-[11px] font-extrabold text-[#1E4E8C] dark:text-[#E3B946]">
                <Users className="w-3.5 h-3.5" />
                <span>تقييم موحد للجميع ({activePrepCol.label}):</span>
              </div>
              <select
                value={bulkPrepLevelId}
                onChange={(e) => setBulkPrepLevelId(e.target.value)}
                className="h-9 px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-bold text-[#0B1F3A] dark:text-white"
              >
                {scale.map((lvl) => (
                  <option key={lvl.id} value={lvl.id}>
                    {lvl.label} ({Math.round((lvl.numericValue / maxScaleNumeric) * 100)}%)
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={busy || filteredEntries.length === 0}
                onClick={() =>
                  onBulkFillColumn({
                    targetKind: 'prep',
                    targetId: activePrepCol.id,
                    targetLabel: activePrepCol.label,
                    value: bulkPrepLevelId,
                    onlyUnrated: false,
                  })
                }
                className="h-9 px-3 rounded-lg bg-[#1E4E8C] hover:bg-[#0B1F3A] text-white text-[11px] font-bold cursor-pointer disabled:opacity-50 whitespace-nowrap"
              >
                تطبيق على الجميع
              </button>
              <button
                type="button"
                disabled={busy || filteredEntries.length === 0}
                onClick={() =>
                  onBulkFillColumn({
                    targetKind: 'prep',
                    targetId: activePrepCol.id,
                    targetLabel: activePrepCol.label,
                    value: bulkPrepLevelId,
                    onlyUnrated: true,
                  })
                }
                className="h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 hover:bg-slate-50 text-[#0B1F3A] dark:text-slate-100 text-[11px] font-bold cursor-pointer disabled:opacity-50 whitespace-nowrap"
              >
                غير المقيّمين فقط
              </button>
            </div>
          )}

          {/* Compact Single-Prep Table */}
          {activePrepCol && (
            <div className="bg-white dark:bg-[#0D1E35] border border-slate-200 dark:border-slate-700/80 rounded-xl overflow-hidden">
              <table className="w-full text-right border-collapse">
                <thead>
                  <tr className="bg-slate-50 dark:bg-slate-800/80 border-b border-slate-200 dark:border-slate-700 text-[11px] font-extrabold text-slate-600 dark:text-slate-300">
                    <th className="py-2 px-2 w-10 text-center">#</th>
                    <th className="py-2 px-2">اسم الطالب</th>
                    <th className="py-2 px-2 w-36 sm:w-44 text-center">{activePrepCol.label}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredEntries.length === 0 ? (
                    <tr>
                      <td
                        colSpan={3}
                        className="py-6 text-center text-xs font-semibold text-slate-500 dark:text-slate-400"
                      >
                        لا يوجد طلبة مطابقون للتصفية الحالية.
                      </td>
                    </tr>
                  ) : (
                    filteredEntries.map((entry, idx) => {
                      const val = entry.prepRatings?.[activePrepCol.id] || '';
                      const lvl = val ? scaleMap.get(val) : null;
                      const badgeCls = lvl
                        ? TONE_BADGE_CLASSES[lvl.colorTone || 'slate']
                        : 'bg-amber-50/70 text-amber-800 border-amber-300 dark:bg-amber-950/30 dark:text-amber-200 dark:border-amber-800';
                      return (
                        <tr
                          key={entry.id}
                          className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40"
                        >
                          <td className="py-2 px-2 text-center text-[11px] font-bold text-slate-500 tabular-nums">
                            {idx + 1}
                          </td>
                          <td className="py-2 px-2 text-xs font-bold text-[#0B1F3A] dark:text-slate-100">
                            {entry.studentFullName}
                          </td>
                          <td className="py-1.5 px-2 text-center">
                            {readOnly ? (
                              <span
                                className={`inline-flex items-center justify-center px-2.5 py-1 rounded-lg border text-[11px] font-bold ${badgeCls}`}
                              >
                                {lvl ? lvl.label : 'غير مقيّم'}
                              </span>
                            ) : (
                              <select
                                value={val}
                                onChange={(e) =>
                                  onPrepChange(
                                    entry.studentNationalId,
                                    activePrepCol.id,
                                    e.target.value
                                  )
                                }
                                aria-label={`تقييم ${activePrepCol.label} للطالب ${entry.studentFullName}`}
                                className={`w-full h-9 px-2 rounded-lg border text-xs font-bold cursor-pointer ${badgeCls}`}
                              >
                                <option value="">— غير مقيّم —</option>
                                {scale.map((s) => (
                                  <option key={s.id} value={s.id}>
                                    {s.label}
                                  </option>
                                ))}
                              </select>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* ═══════════════ TAB 2: المعايير العامة ═══════════════ */}
      {subTab === 'general' && (
        <div className="space-y-2.5">
          {/* Sub-mode Toggle + Settings */}
          <div className="bg-white dark:bg-[#0D1E35] border border-slate-200 dark:border-slate-700/80 rounded-xl p-2.5 flex flex-wrap items-center justify-between gap-2">
            <div className="grid grid-cols-2 gap-1.5 flex-1 min-w-[230px]">
              <button
                type="button"
                onClick={() => setGeneralMode('detailed')}
                className={`h-9 px-2.5 rounded-lg border text-[11px] font-bold cursor-pointer transition-colors truncate ${
                  generalMode === 'detailed'
                    ? 'bg-[#1E4E8C] border-[#1E4E8C] text-white'
                    : 'bg-slate-50 dark:bg-slate-800/70 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                }`}
              >
                تقييم تفصيلي بالمعايير
              </button>
              <button
                type="button"
                onClick={() => setGeneralMode('direct')}
                className={`h-9 px-2.5 rounded-lg border text-[11px] font-bold cursor-pointer transition-colors truncate ${
                  generalMode === 'direct'
                    ? 'bg-[#1E4E8C] border-[#1E4E8C] text-white'
                    : 'bg-slate-50 dark:bg-slate-800/70 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                }`}
              >
                تقييم عام مباشر
              </button>
            </div>

            {!readOnly && (
              <button
                type="button"
                onClick={onOpenSettings}
                className="h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 text-[#0B1F3A] dark:text-slate-100 text-[11px] font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <Settings2 className="w-3.5 h-3.5 text-[#E3B946]" />
                <span>إدارة المعايير والسلم</span>
              </button>
            )}
          </div>

          {generalMode === 'detailed' ? (
            <>
              {/* Criteria Selector Chips */}
              <div className="bg-white dark:bg-[#0D1E35] border border-slate-200 dark:border-slate-700/80 rounded-xl p-2.5 flex items-center gap-1.5 overflow-x-auto">
                {criteria.map((crit) => {
                  const isSelected = activeCriterion?.id === crit.id;
                  const rated = critCountsById[crit.id] ?? 0;
                  const isAllRated = entries.length > 0 && rated === entries.length;
                  return (
                    <button
                      key={crit.id}
                      type="button"
                      onClick={() => setSelectedCritId(crit.id)}
                      className={`h-9 shrink-0 px-3 rounded-lg border text-[11px] font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                        isSelected
                          ? 'bg-[#0B1F3A] border-[#0B1F3A] text-white'
                          : 'bg-slate-50 dark:bg-slate-800/70 border-slate-200 dark:border-slate-700 text-[#0B1F3A] dark:text-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      <span>{crit.label}</span>
                      <span
                        className={`text-[10px] tabular-nums px-1.5 py-0.5 rounded leading-none ${
                          isSelected
                            ? isAllRated
                              ? 'bg-emerald-500/30 text-emerald-100'
                              : 'bg-amber-400/25 text-amber-100'
                            : isAllRated
                              ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                              : 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                        }`}
                      >
                        {rated}/{entries.length}
                      </span>
                    </button>
                  );
                })}
              </div>

              {/* Uniform Fill for Selected Criterion */}
              {!readOnly && activeCriterion && (
                <div className="bg-blue-50/70 dark:bg-[#0D1E35] border border-blue-200/80 dark:border-slate-700 rounded-xl p-2.5 flex flex-wrap items-center gap-2">
                  <span className="text-[11px] font-extrabold text-[#1E4E8C] dark:text-[#E3B946]">
                    تقييم موحد ({activeCriterion.label}):
                  </span>
                  <select
                    value={bulkCritLevelId}
                    onChange={(e) => setBulkCritLevelId(e.target.value)}
                    className="h-9 px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-bold text-[#0B1F3A] dark:text-white"
                  >
                    {scale.map((lvl) => (
                      <option key={lvl.id} value={lvl.id}>
                        {lvl.label} ({Math.round((lvl.numericValue / maxScaleNumeric) * 100)}%)
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={busy || filteredEntries.length === 0}
                    onClick={() =>
                      onBulkFillColumn({
                        targetKind: 'general',
                        targetId: activeCriterion.id,
                        targetLabel: activeCriterion.label,
                        value: bulkCritLevelId,
                        onlyUnrated: false,
                      })
                    }
                    className="h-9 px-3 rounded-lg bg-[#1E4E8C] hover:bg-[#0B1F3A] text-white text-[11px] font-bold cursor-pointer disabled:opacity-50 whitespace-nowrap"
                  >
                    تطبيق على الجميع
                  </button>
                  <button
                    type="button"
                    disabled={busy || filteredEntries.length === 0}
                    onClick={() =>
                      onBulkFillColumn({
                        targetKind: 'general',
                        targetId: activeCriterion.id,
                        targetLabel: activeCriterion.label,
                        value: bulkCritLevelId,
                        onlyUnrated: true,
                      })
                    }
                    className="h-9 px-3 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 hover:bg-slate-50 text-[#0B1F3A] dark:text-slate-100 text-[11px] font-bold cursor-pointer disabled:opacity-50 whitespace-nowrap"
                  >
                    غير المقيّمين فقط
                  </button>
                </div>
              )}

              {/* Compact Detailed Criterion Table */}
              {activeCriterion && (
                <div className="bg-white dark:bg-[#0D1E35] border border-slate-200 dark:border-slate-700/80 rounded-xl overflow-hidden">
                  <table className="w-full text-right border-collapse">
                    <thead>
                      <tr className="bg-slate-50 dark:bg-slate-800/80 border-b border-slate-200 dark:border-slate-700 text-[11px] font-extrabold text-slate-600 dark:text-slate-300">
                        <th className="py-2 px-2 w-10 text-center">#</th>
                        <th className="py-2 px-2">اسم الطالب</th>
                        <th className="py-2 px-2 w-36 sm:w-44 text-center">
                          {activeCriterion.label}
                        </th>
                        <th className="py-2 px-2 w-16 text-center hidden sm:table-cell">القيمة</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {filteredEntries.length === 0 ? (
                        <tr>
                          <td
                            colSpan={4}
                            className="py-6 text-center text-xs font-semibold text-slate-500 dark:text-slate-400"
                          >
                            لا يوجد طلبة مطابقون للتصفية الحالية.
                          </td>
                        </tr>
                      ) : (
                        filteredEntries.map((entry, idx) => {
                          const comp = rowComputed.get(entry.studentNationalId)?.completeness;
                          const metrics = rowComputed.get(entry.studentNationalId)?.metrics;
                          const val = entry.generalRatings?.[activeCriterion.id] || '';
                          const lvl = val ? scaleMap.get(val) : null;
                          const badgeCls = lvl
                            ? TONE_BADGE_CLASSES[lvl.colorTone || 'slate']
                            : 'bg-amber-50/70 text-amber-800 border-amber-300 dark:bg-amber-950/30 dark:text-amber-200 dark:border-amber-800';
                          const pctVal = lvl
                            ? Math.round((lvl.numericValue / maxScaleNumeric) * 100)
                            : null;

                          return (
                            <tr
                              key={entry.id}
                              className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40"
                            >
                              <td className="py-2 px-2 text-center text-[11px] font-bold text-slate-500 tabular-nums">
                                {idx + 1}
                              </td>
                              <td className="py-2 px-2 text-xs font-bold text-[#0B1F3A] dark:text-slate-100">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span>{entry.studentFullName}</span>
                                  {comp?.usedDirectGeneral && (
                                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-sky-100 dark:bg-sky-950/60 text-sky-800 dark:text-sky-200 text-[10px] font-bold">
                                      عام مباشر: {fmtPct(metrics?.generalPercentage)}
                                    </span>
                                  )}
                                </div>
                              </td>
                              <td className="py-1.5 px-2 text-center">
                                {comp?.usedDirectGeneral ? (
                                  <button
                                    type="button"
                                    disabled={readOnly || busy}
                                    onClick={() =>
                                      onDirectGeneralChange(entry.studentNationalId, {
                                        levelId: null,
                                        score: null,
                                      })
                                    }
                                    className="h-8 px-2.5 rounded-lg border border-sky-200 dark:border-sky-800 bg-sky-50 dark:bg-sky-950/40 text-sky-800 dark:text-sky-200 text-[10.5px] font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                                  >
                                    <RotateCcw className="w-3 h-3" />
                                    <span>رجوع للتفصيلي</span>
                                  </button>
                                ) : readOnly ? (
                                  <span
                                    className={`inline-flex items-center justify-center px-2.5 py-1 rounded-lg border text-[11px] font-bold ${badgeCls}`}
                                  >
                                    {lvl ? lvl.label : 'غير مقيّم'}
                                  </span>
                                ) : (
                                  <select
                                    value={val}
                                    onChange={(e) =>
                                      onGeneralChange(
                                        entry.studentNationalId,
                                        activeCriterion.id,
                                        e.target.value
                                      )
                                    }
                                    aria-label={`تقييم ${activeCriterion.label} للطالب ${entry.studentFullName}`}
                                    className={`w-full h-9 px-2 rounded-lg border text-xs font-bold cursor-pointer ${badgeCls}`}
                                  >
                                    <option value="">— غير مقيّم —</option>
                                    {scale.map((s) => (
                                      <option key={s.id} value={s.id}>
                                        {s.label}
                                      </option>
                                    ))}
                                  </select>
                                )}
                              </td>
                              <td className="py-2 px-2 text-center text-[11px] font-extrabold text-slate-600 dark:text-slate-300 tabular-nums hidden sm:table-cell">
                                {comp?.usedDirectGeneral
                                  ? fmtPct(metrics?.generalPercentage)
                                  : pctVal !== null
                                    ? `${pctVal}%`
                                    : '—'}
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          ) : (
            /* Direct Final General Evaluation Mode */
            <div className="space-y-2">
              <div className="rounded-xl border border-sky-200 dark:border-sky-800/70 bg-sky-50/70 dark:bg-sky-950/30 px-3 py-2 text-[11px] font-semibold text-sky-900 dark:text-sky-200">
                أدخل التقييم العام النهائي مباشرةً (لفظياً أو رقمياً من 0 إلى 100) لتجاوز تعبئة المعايير التفصيلية لهذا الطالب.
              </div>

              <div className="bg-white dark:bg-[#0D1E35] border border-slate-200 dark:border-slate-700/80 rounded-xl overflow-hidden">
                <table className="w-full text-right border-collapse">
                  <thead>
                    <tr className="bg-slate-50 dark:bg-slate-800/80 border-b border-slate-200 dark:border-slate-700 text-[11px] font-extrabold text-slate-600 dark:text-slate-300">
                      <th className="py-2 px-2 w-8 text-center">#</th>
                      <th className="py-2 px-2">اسم الطالب</th>
                      <th className="py-2 px-2 w-28 sm:w-36 text-center">لفظي</th>
                      <th className="py-2 px-2 w-20 sm:w-24 text-center">رقمي %</th>
                      {!readOnly && <th className="py-2 px-1.5 w-10 text-center">مسح</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {filteredEntries.length === 0 ? (
                      <tr>
                        <td
                          colSpan={readOnly ? 4 : 5}
                          className="py-6 text-center text-xs font-semibold text-slate-500 dark:text-slate-400"
                        >
                          لا يوجد طلبة مطابقون للتصفية الحالية.
                        </td>
                      </tr>
                    ) : (
                      filteredEntries.map((entry, idx) => {
                        const directScore =
                          typeof entry.directGeneralScore === 'number' &&
                          Number.isFinite(entry.directGeneralScore)
                            ? String(entry.directGeneralScore)
                            : '';
                        const directLvl = entry.directGeneralLevelId || '';
                        const hasDirect = Boolean(directLvl || directScore !== '');
                        return (
                          <tr
                            key={entry.id}
                            className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40"
                          >
                            <td className="py-2 px-2 text-center text-[11px] font-bold text-slate-500 tabular-nums">
                              {idx + 1}
                            </td>
                            <td className="py-2 px-2 text-xs font-bold text-[#0B1F3A] dark:text-slate-100">
                              {entry.studentFullName}
                            </td>
                            <td className="py-1.5 px-1.5 text-center">
                              <select
                                disabled={readOnly || busy}
                                value={directLvl}
                                onChange={(e) =>
                                  onDirectGeneralChange(entry.studentNationalId, {
                                    levelId: e.target.value || null,
                                    score: null,
                                  })
                                }
                                className="w-full h-9 px-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] font-bold text-[#0B1F3A] dark:text-white cursor-pointer disabled:opacity-60"
                              >
                                <option value="">— لفظي —</option>
                                {scale.map((s) => (
                                  <option key={s.id} value={s.id}>
                                    {s.label}
                                  </option>
                                ))}
                              </select>
                            </td>
                            <td className="py-1.5 px-1.5 text-center">
                              <input
                                type="number"
                                min={0}
                                max={100}
                                step="any"
                                disabled={readOnly || busy}
                                value={directScore}
                                onChange={(e) => {
                                  const raw = e.target.value.trim();
                                  if (raw === '') {
                                    onDirectGeneralChange(entry.studentNationalId, {
                                      score: null,
                                      levelId: directLvl || null,
                                    });
                                    return;
                                  }
                                  const num = Number(raw);
                                  if (Number.isFinite(num) && num >= 0 && num <= 100) {
                                    onDirectGeneralChange(entry.studentNationalId, {
                                      score: num,
                                      levelId: null,
                                    });
                                  }
                                }}
                                placeholder="0-100"
                                className="w-full h-9 px-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-center text-xs font-bold tabular-nums text-[#0B1F3A] dark:text-white disabled:opacity-60"
                              />
                            </td>
                            {!readOnly && (
                              <td className="py-1.5 px-1 text-center">
                                {hasDirect && (
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() =>
                                      onDirectGeneralChange(entry.studentNationalId, {
                                        levelId: null,
                                        score: null,
                                      })
                                    }
                                    aria-label="مسح التقييم المباشر"
                                    className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                                  >
                                    <RotateCcw className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </td>
                            )}
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ═══════════════ TAB 3: النتيجة والخلاصة ═══════════════ */}
      {subTab === 'summary' && (
        <div className="space-y-2.5">
          {/* Completeness Guard Banner */}
          {hasIncomplete ? (
            <div
              role="alert"
              className="rounded-xl border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 p-3 space-y-1.5"
            >
              <div className="flex items-start gap-2 text-xs font-extrabold text-amber-900 dark:text-amber-200">
                <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <span>
                  يوجد {sheetCompleteness.incompleteCount} طالب غير مكتمل التقييم. لا تُحتسب النتيجة النهائية ولا يُسمح بالاعتماد أو النشر قبل استكمال الأعمدة الناقصة (ولا تُحسب صفراً أبداً).
                </span>
              </div>
              <div className="text-[11px] font-semibold text-amber-800 dark:text-amber-300 space-y-0.5 pr-6">
                {sheetCompleteness.incompleteStudents.slice(0, 5).map((s) => (
                  <p key={s.studentNationalId}>
                    • <strong>{s.studentFullName}</strong>: {s.missingSummary}
                  </p>
                ))}
                {sheetCompleteness.incompleteStudents.length > 5 && (
                  <p>و{sheetCompleteness.incompleteStudents.length - 5} طلاب آخرين...</p>
                )}
              </div>
            </div>
          ) : (
            <div className="rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/30 px-3 py-2 flex items-center gap-2 text-xs font-bold text-emerald-800 dark:text-emerald-200">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>جميع الطلبة مكتملو التقييم وجاهزون للاعتماد أو النشر.</span>
            </div>
          )}

          {/* Approve & Publish Action Bar */}
          {!readOnly && (
            <div className="bg-white dark:bg-[#0D1E35] border border-slate-200 dark:border-slate-700/80 rounded-xl p-2.5 flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] font-bold text-slate-600 dark:text-slate-300">
                الصيغة:{' '}
                {sheet.formulaSnapshot.mode === 'equal_items'
                  ? 'متوسط مباشر للعناصر'
                  : `التحاضير ${sheet.formulaSnapshot.prepWeightPercent}% + العام ${sheet.formulaSnapshot.generalWeightPercent}%`}
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={busy || hasIncomplete}
                  onClick={() => onApproveOrPublish('approved')}
                  className="h-9 px-3 rounded-lg bg-[#1E4E8C] hover:bg-[#0B1F3A] text-white text-[11px] font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed whitespace-nowrap"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>اعتماد</span>
                </button>
                <button
                  type="button"
                  disabled={busy || hasIncomplete}
                  onClick={() => onApproveOrPublish('published')}
                  className="h-9 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed whitespace-nowrap"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>نشر للطلبة</span>
                </button>
              </div>
            </div>
          )}

          {/* Summary Table */}
          <div className="bg-white dark:bg-[#0D1E35] border border-slate-200 dark:border-slate-700/80 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-right border-collapse">
                <thead>
                  <tr className="bg-slate-50 dark:bg-slate-800/80 border-b border-slate-200 dark:border-slate-700 text-[11px] font-extrabold text-slate-600 dark:text-slate-300">
                    <th className="py-2 px-2 w-8 text-center">#</th>
                    <th className="py-2 px-2">اسم الطالب</th>
                    <th className="py-2 px-2 text-center hidden sm:table-cell">التحاضير</th>
                    <th className="py-2 px-2 text-center hidden sm:table-cell">العام</th>
                    <th className="py-2 px-2 text-center">النهائية</th>
                    <th className="py-2 px-1.5 w-16 text-center">إجراء</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredEntries.length === 0 ? (
                    <tr>
                      <td
                        colSpan={6}
                        className="py-6 text-center text-xs font-semibold text-slate-500 dark:text-slate-400"
                      >
                        لا يوجد طلبة مطابقون للتصفية الحالية.
                      </td>
                    </tr>
                  ) : (
                    filteredEntries.map((entry, idx) => {
                      const data = rowComputed.get(entry.studentNationalId);
                      const comp = data?.completeness;
                      const metrics = data?.metrics;
                      const isComplete = Boolean(comp?.isComplete);
                      const manualScoreVal =
                        typeof entry.manualOverallScore === 'number' &&
                        Number.isFinite(entry.manualOverallScore)
                          ? String(entry.manualOverallScore)
                          : '';
                      const manualLevelVal = entry.manualOverallLevelId || '';
                      const hasManual = Boolean(manualLevelVal || manualScoreVal !== '');

                      return (
                        <tr
                          key={entry.id}
                          className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40"
                        >
                          <td className="py-2 px-2 text-center text-[11px] font-bold text-slate-500 tabular-nums">
                            {idx + 1}
                          </td>
                          <td className="py-2 px-2">
                            <p className="text-xs font-bold text-[#0B1F3A] dark:text-slate-100">
                              {entry.studentFullName}
                            </p>
                            {!isComplete && comp?.missingSummary && (
                              <p className="text-[10px] font-bold text-amber-700 dark:text-amber-300 mt-0.5">
                                {comp.missingSummary}
                              </p>
                            )}
                            {isComplete && (
                              <p className="text-[10px] font-semibold text-slate-500 sm:hidden mt-0.5 tabular-nums">
                                التحاضير: {fmtPct(metrics?.prepPercentage)} · العام:{' '}
                                {fmtPct(metrics?.generalPercentage)}
                                {comp?.usedDirectGeneral ? ' (مباشر)' : ''}
                              </p>
                            )}
                          </td>
                          <td className="py-2 px-2 text-center hidden sm:table-cell">
                            <span
                              className={`inline-flex px-2 py-0.5 rounded border text-[10.5px] font-bold tabular-nums ${
                                metrics?.prepPercentage !== null &&
                                metrics?.prepPercentage !== undefined
                                  ? TONE_BADGE_CLASSES[metrics.prepColorTone]
                                  : 'bg-slate-100 text-slate-500 border-slate-200 dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700'
                              }`}
                            >
                              {fmtPct(metrics?.prepPercentage)}
                            </span>
                          </td>
                          <td className="py-2 px-2 text-center hidden sm:table-cell">
                            <span
                              className={`inline-flex px-2 py-0.5 rounded border text-[10.5px] font-bold tabular-nums ${
                                metrics?.generalPercentage !== null &&
                                metrics?.generalPercentage !== undefined
                                  ? TONE_BADGE_CLASSES[metrics.generalColorTone]
                                  : 'bg-slate-100 text-slate-500 border-slate-200 dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700'
                              }`}
                            >
                              {fmtPct(metrics?.generalPercentage)}
                              {comp?.usedDirectGeneral ? ' *' : ''}
                            </span>
                          </td>
                          <td className="py-1.5 px-2 text-center">
                            {!isComplete ? (
                              <span className="inline-flex items-center px-2 py-1 rounded-lg border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-200 text-[10.5px] font-extrabold whitespace-nowrap">
                                غير مكتمل
                              </span>
                            ) : (
                              <div className="flex flex-col items-center gap-1">
                                <span
                                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border text-[11px] font-extrabold tabular-nums ${
                                    metrics
                                      ? TONE_BADGE_CLASSES[metrics.overallColorTone]
                                      : 'bg-slate-100 text-slate-600 border-slate-200'
                                  }`}
                                >
                                  <span>{metrics?.overallVerbalLabel}</span>
                                  <span>({fmtPct(metrics?.overallPercentage)})</span>
                                </span>
                                {!readOnly && (
                                  <div className="flex items-center justify-center gap-1">
                                    <select
                                      value={manualLevelVal}
                                      onChange={(e) =>
                                        onManualOverallChange(entry.studentNationalId, {
                                          levelId: e.target.value || null,
                                          score: null,
                                        })
                                      }
                                      aria-label={`تعديل النتيجة النهائية لفظياً للطالب ${entry.studentFullName}`}
                                      className="h-7 px-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[10px] font-bold text-[#0B1F3A] dark:text-slate-100 cursor-pointer"
                                    >
                                      <option value="">تلقائي</option>
                                      {scale.map((s) => (
                                        <option key={s.id} value={s.id}>
                                          {s.label}
                                        </option>
                                      ))}
                                    </select>
                                    <input
                                      type="number"
                                      min={0}
                                      max={100}
                                      step="any"
                                      value={manualScoreVal}
                                      onChange={(e) => {
                                        const raw = e.target.value.trim();
                                        if (raw === '') {
                                          onManualOverallChange(entry.studentNationalId, {
                                            score: null,
                                            levelId: manualLevelVal || null,
                                          });
                                          return;
                                        }
                                        const num = Number(raw);
                                        if (Number.isFinite(num) && num >= 0 && num <= 100) {
                                          onManualOverallChange(entry.studentNationalId, {
                                            score: num,
                                            levelId: null,
                                          });
                                        }
                                      }}
                                      placeholder="يدوي"
                                      className="w-12 h-7 px-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-center text-[10px] font-bold tabular-nums text-[#0B1F3A] dark:text-slate-100"
                                    />
                                    {hasManual && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          onManualOverallChange(entry.studentNationalId, {
                                            levelId: null,
                                            score: null,
                                          })
                                        }
                                        title="إعادة للاحتساب التلقائي"
                                        aria-label="إعادة للاحتساب التلقائي"
                                        className="p-1 rounded text-slate-400 hover:text-rose-600 cursor-pointer"
                                      >
                                        <RotateCcw className="w-3 h-3" />
                                      </button>
                                    )}
                                  </div>
                                )}
                              </div>
                            )}
                          </td>
                          <td className="py-1.5 px-1.5 text-center">
                            <div className="inline-flex items-center gap-0.5">
                              {!readOnly && (
                                <button
                                  type="button"
                                  onClick={() => onEditNote(entry)}
                                  title="ملاحظة للطالب"
                                  aria-label={`ملاحظة الطالب ${entry.studentFullName}`}
                                  className={`p-1.5 rounded-lg cursor-pointer ${
                                    entry.teacherNote
                                      ? 'text-[#1E4E8C] bg-blue-50 dark:bg-blue-950/40 dark:text-blue-300'
                                      : 'text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                                  }`}
                                >
                                  <MessageSquareText className="w-3.5 h-3.5" />
                                </button>
                              )}
                              {metrics && (
                                <button
                                  type="button"
                                  onClick={() => onViewStudentReport(entry, metrics)}
                                  title="تفاصيل التقييم"
                                  aria-label={`تفاصيل الطالب ${entry.studentFullName}`}
                                  className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                                >
                                  <Eye className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
