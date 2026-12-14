import { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  Building2,
  CalendarCheck2,
  CheckCircle2,
  Copy,
  Layers,
  Plus,
  RefreshCw,
  Save,
  Trash2,
} from 'lucide-react';
import {
  addColumnToSector,
  addSectorToHall,
  cloneHallTemplate,
  computeHallCapacity,
  createDefaultHallTemplate,
  DEFAULT_FRONT_LABEL,
  EXAM_SEATING_EXAM_KIND_LABELS,
  EXAM_SEATING_EXAM_SHORT_LABELS,
  filterHallsForDesignerExam,
  getColumnStudentSlotsCount,
  moveColumnAcrossSectors,
  removeColumnFromSector,
  removeSectorFromHall,
  renameColumnInSector,
  renameSectorInHall,
  reorderColumnsInSector,
  reorderSectorsInHall,
  setColumnStudentSlotsCount,
} from '../../lib/examSeatingRules.ts';
import {
  deleteExamHallTemplate,
  saveExamHallTemplate,
} from '../../lib/examSeatingService.ts';
import { formatFirestoreUiError } from '../../lib/firebase.ts';
import type {
  AdminUser,
  ExamHallTemplate,
  ExamSeatingExamKind,
} from '../../types/school.ts';
import { ExamHallMapView } from './ExamHallMapView.tsx';

interface ExamHallDesignerProps {
  currentAdmin: AdminUser;
  halls: ExamHallTemplate[];
  canManage: boolean;
  onSelectExamKind?: (kind: ExamSeatingExamKind) => void;
}

const EXAM_DESIGNER_OPTIONS: Array<{
  kind: ExamSeatingExamKind;
  title: string;
  scopeDesc: string;
}> = [
  {
    kind: 'midyear',
    title: 'امتحان نصف السنة',
    scopeDesc: 'الصفوف المشمولة: الرابع، الخامس، السادس',
  },
  {
    kind: 'final',
    title: 'الامتحان النهائي',
    scopeDesc: 'الصفوف المشمولة: الرابع والخامس فقط',
  },
];

export function ExamHallDesigner({
  currentAdmin,
  halls,
  canManage,
  onSelectExamKind,
}: ExamHallDesignerProps) {
  const [selectedExamKind, setSelectedExamKind] = useState<ExamSeatingExamKind | null>(null);
  const [selectedHallId, setSelectedHallId] = useState<string>('');
  const [draft, setDraft] = useState<ExamHallTemplate | null>(null);
  const [isNewUnsaved, setIsNewUnsaved] = useState(false);
  const [isDirty, setIsDirty] = useState(false);

  // Batch column editor controls
  const [batchTargetSectorId, setBatchTargetSectorId] = useState('');
  const [batchTargetColId, setBatchTargetColId] = useState('');
  const [batchStudentsCount, setBatchStudentsCount] = useState(10);
  const [moveColTargetSectorId, setMoveColTargetSectorId] = useState('');

  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const visibleHalls = useMemo(
    () => (selectedExamKind ? filterHallsForDesignerExam(halls, selectedExamKind) : []),
    [halls, selectedExamKind]
  );

  useEffect(() => {
    if (!selectedExamKind) {
      setSelectedHallId('');
      setDraft(null);
      setIsNewUnsaved(false);
      setIsDirty(false);
      return;
    }
    if (isNewUnsaved) return;
    if (visibleHalls.length === 0) {
      setSelectedHallId('');
      setDraft(null);
      setIsDirty(false);
      return;
    }
    if (isDirty && selectedHallId && visibleHalls.some((h) => h.id === selectedHallId)) {
      return;
    }
    const found = visibleHalls.find((h) => h.id === selectedHallId) ?? visibleHalls[0];
    if (found) {
      setSelectedHallId(found.id);
      setDraft(cloneHallTemplate(found));
      setIsDirty(false);
    }
  }, [isDirty, isNewUnsaved, selectedExamKind, selectedHallId, visibleHalls]);

  useEffect(() => {
    if (!draft || draft.sectors.length === 0) return;
    const sec =
      draft.sectors.find((s) => s.id === batchTargetSectorId) ?? draft.sectors[0];
    if (sec && sec.id !== batchTargetSectorId) {
      setBatchTargetSectorId(sec.id);
    }
    if (sec && sec.columns.length > 0) {
      const col =
        sec.columns.find((c) => c.id === batchTargetColId) ?? sec.columns[0];
      if (col && col.id !== batchTargetColId) {
        setBatchTargetColId(col.id);
        setBatchStudentsCount(getColumnStudentSlotsCount(col) || 10);
      }
    }
    const otherSec = draft.sectors.find((s) => s.id !== sec?.id) ?? draft.sectors[0];
    if (otherSec && !moveColTargetSectorId) {
      setMoveColTargetSectorId(otherSec.id);
    }
  }, [batchTargetColId, batchTargetSectorId, draft, moveColTargetSectorId]);

  const capacity = useMemo(
    () => (draft ? computeHallCapacity(draft) : null),
    [draft]
  );

  const mutateDraft = (updater: (prev: ExamHallTemplate) => ExamHallTemplate) => {
    setIsDirty(true);
    setDraft((prev) => (prev ? updater(prev) : prev));
  };

  const handleChooseExamKind = (kind: ExamSeatingExamKind) => {
    setSelectedExamKind(kind);
    setIsNewUnsaved(false);
    setIsDirty(false);
    setSelectedHallId('');
    setDraft(null);
    setMessage(null);
    setError(null);
    onSelectExamKind?.(kind);
  };

  const handleCreateNewHall = () => {
    if (!selectedExamKind) return;
    setError(null);
    setMessage(null);
    const nextNum = visibleHalls.length + 1;
    const fresh = createDefaultHallTemplate({
      name: `قاعة رقم (${nextNum})`,
      code: String(nextNum),
      examKind: selectedExamKind,
      sectorsCount: 2,
      columnsPerSector: 3,
      benchesPerColumn: 10,
      seatsPerBench: 1,
      createdBy: currentAdmin.username,
    });
    setIsNewUnsaved(true);
    setIsDirty(true);
    setSelectedHallId(fresh.id);
    setDraft(fresh);
  };

  const handleDuplicateHall = () => {
    if (!draft || !selectedExamKind) return;
    setError(null);
    setMessage(null);
    const copy = createDefaultHallTemplate({
      name: `${draft.name} (نسخة)`,
      code: `${draft.code}-ن`,
      examKind: draft.examKind ?? selectedExamKind,
      frontLabel: draft.frontLabel,
      notes: draft.notes,
      createdBy: currentAdmin.username,
    });
    copy.sectors = cloneHallTemplate(draft).sectors;
    setIsNewUnsaved(true);
    setIsDirty(true);
    setSelectedHallId(copy.id);
    setDraft(copy);
  };

  const handleSelectSavedHall = (hall: ExamHallTemplate) => {
    setIsNewUnsaved(false);
    setIsDirty(false);
    setSelectedHallId(hall.id);
    setDraft(cloneHallTemplate(hall));
    setMessage(null);
    setError(null);
  };

  const handleSaveHall = async () => {
    if (!draft || !selectedExamKind) return;
    if (!draft.name.trim()) {
      setError('يرجى إدخال اسم أو رقم القاعة.');
      return;
    }
    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      const cloned = cloneHallTemplate(draft);
      const toSave: ExamHallTemplate = {
        ...cloned,
        code: String(cloned.code || '').trim() || '1',
        examKind: isNewUnsaved ? (cloned.examKind ?? selectedExamKind) : cloned.examKind,
      };
      const saved = await saveExamHallTemplate(toSave, currentAdmin);
      setIsNewUnsaved(false);
      setIsDirty(false);
      setSelectedHallId(saved.id);
      setDraft(cloneHallTemplate(saved));
      const examLabel = saved.examKind
        ? EXAM_SEATING_EXAM_SHORT_LABELS[saved.examKind]
        : 'جميع الامتحانات';
      setMessage(
        `تم حفظ تصميم (${saved.name}) لـ «${examLabel}» بسعة إجمالية (${computeHallCapacity(saved).seatsCount} طالب) بنجاح.`
      );
    } catch (err: any) {
      setError(formatFirestoreUiError(err, 'تعذر حفظ تصميم القاعة.'));
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteHall = async (hallId: string) => {
    if (!canManage) return;
    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      await deleteExamHallTemplate(hallId);
      setIsNewUnsaved(false);
      setIsDirty(false);
      setMessage('تم حذف تصميم القاعة بنجاح.');
    } catch (err: any) {
      setError(formatFirestoreUiError(err, 'تعذر حذف تصميم القاعة.'));
    } finally {
      setSaving(false);
    }
  };

  const activeBatchSector = draft?.sectors.find((s) => s.id === batchTargetSectorId);

  // Step 1: Require choosing the exam first before starting hall design
  if (!selectedExamKind) {
    return (
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-7 space-y-5 shadow-xs">
        <div className="flex items-start gap-3">
          <div className="w-11 h-11 rounded-xl bg-[#0B1F3A] text-[#C59B27] flex items-center justify-center shrink-0">
            <CalendarCheck2 className="w-5 h-5" />
          </div>
          <div>
            <span className="inline-block text-[11px] font-extrabold text-[#C59B27] mb-0.5">
              الخطوة 1 · قبل البدء بالتصميم
            </span>
            <h3 className="font-display text-base sm:text-lg font-extrabold text-[#0B1F3A] dark:text-white">
              اختر الامتحان أولاً ثم ابدأ بتصميم القاعات
            </h3>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 mt-1">
              حدد نوع الامتحان الذي تريد تصميم القاعات والقطاعات والسرر له، وبعد الاختيار ستفتح لك أدوات التصميم ومكتبة القاعات المرتبطة به.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {EXAM_DESIGNER_OPTIONS.map((opt) => {
            const count = filterHallsForDesignerExam(halls, opt.kind).length;
            return (
              <button
                key={opt.kind}
                type="button"
                onClick={() => handleChooseExamKind(opt.kind)}
                className="group text-right rounded-2xl border-2 border-slate-200 dark:border-slate-700 hover:border-[#0B1F3A] dark:hover:border-[#C59B27] bg-slate-50/70 dark:bg-slate-800/60 hover:bg-white dark:hover:bg-slate-800 p-5 transition-all cursor-pointer flex flex-col justify-between gap-4 shadow-2xs"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="space-y-1">
                    <span className="inline-block px-2.5 py-0.5 rounded-md bg-[#0B1F3A] text-[#C59B27] text-[10px] font-extrabold">
                      {EXAM_SEATING_EXAM_SHORT_LABELS[opt.kind]}
                    </span>
                    <h4 className="font-display text-base sm:text-lg font-extrabold text-[#0B1F3A] dark:text-white pt-1">
                      {opt.title}
                    </h4>
                    <p className="text-xs text-slate-600 dark:text-slate-300 font-semibold">
                      {opt.scopeDesc}
                    </p>
                  </div>
                  <div className="w-10 h-10 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[#0B1F3A] dark:text-[#C59B27] flex items-center justify-center shrink-0 group-hover:bg-[#0B1F3A] group-hover:text-[#C59B27] transition-colors">
                    <Building2 className="w-5 h-5" />
                  </div>
                </div>

                <div className="pt-3 border-t border-slate-200 dark:border-slate-700 flex items-center justify-between gap-2 text-xs">
                  <span className="font-bold text-slate-500 dark:text-slate-400 tabular-nums">
                    القاعات المتاحة: <strong className="text-[#0B1F3A] dark:text-white">{count}</strong>
                  </span>
                  <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#C59B27] text-[#0B1F3A] font-extrabold">
                    <span>اختيار والبدء بالتصميم</span>
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      </section>
    );
  }

  return (
    <div className="space-y-4">
      {/* Selected Exam Context Strip */}
      <section className="bg-[#0B1F3A] text-white border border-[#C59B27]/50 rounded-2xl p-3.5 sm:p-4 flex flex-wrap items-center justify-between gap-3 shadow-xs">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-[#C59B27] text-[#0B1F3A] flex items-center justify-center shrink-0">
            <CalendarCheck2 className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <span className="block text-[10px] font-bold text-[#C59B27]">
              الخطوة 2 · التصميم نشط للامتحان المختار
            </span>
            <h3 className="font-display text-sm sm:text-base font-extrabold text-white truncate">
              {EXAM_SEATING_EXAM_KIND_LABELS[selectedExamKind]}
            </h3>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex p-1 rounded-xl bg-[#132F56] border border-white/10 gap-1">
            {EXAM_DESIGNER_OPTIONS.map((opt) => {
              const active = selectedExamKind === opt.kind;
              return (
                <button
                  key={opt.kind}
                  type="button"
                  onClick={() => handleChooseExamKind(opt.kind)}
                  className={`min-h-[32px] px-2.5 py-1 rounded-lg text-[11px] font-extrabold cursor-pointer transition-colors ${
                    active
                      ? 'bg-[#C59B27] text-[#0B1F3A]'
                      : 'text-slate-200 hover:bg-white/10'
                  }`}
                >
                  {EXAM_SEATING_EXAM_SHORT_LABELS[opt.kind]}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => {
              setSelectedExamKind(null);
              setIsNewUnsaved(false);
              setMessage(null);
              setError(null);
            }}
            className="min-h-[34px] inline-flex items-center gap-1.5 px-3 py-1 rounded-lg border border-white/20 bg-white/10 hover:bg-white/20 text-white text-xs font-bold cursor-pointer whitespace-nowrap"
          >
            <RefreshCw className="w-3.5 h-3.5 text-[#C59B27]" />
            <span>تغيير الامتحان</span>
          </button>
        </div>
      </section>

      {/* Saved Hall Library Bar */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 space-y-3 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-xl bg-[#0B1F3A] text-[#C59B27] flex items-center justify-center shrink-0">
              <Building2 className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-display text-sm sm:text-base font-extrabold text-[#0B1F3A] dark:text-white">
                مكتبة القاعات — {EXAM_SEATING_EXAM_SHORT_LABELS[selectedExamKind]}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                صمّم القاعات بالقطاعات والسرر وحدد عدد الطلبة في كل سرة لهذا الامتحان أو شاركها مع الامتحانات الأخرى.
              </p>
            </div>
          </div>

          {canManage && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleCreateNewHall}
                className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white text-xs font-extrabold cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-4 h-4 text-[#C59B27]" />
                <span>تصميم قاعة جديدة</span>
              </button>
              {draft && (
                <button
                  type="button"
                  onClick={handleDuplicateHall}
                  className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 text-[#0B1F3A] dark:text-slate-100 text-xs font-bold cursor-pointer whitespace-nowrap"
                >
                  <Copy className="w-3.5 h-3.5 text-[#1E4E8C] dark:text-[#C59B27]" />
                  <span>تكرار التصميم الحالي</span>
                </button>
              )}
            </div>
          )}
        </div>

        {visibleHalls.length === 0 && !draft ? (
          <div className="p-6 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-dashed border-slate-300 dark:border-slate-700 text-center space-y-2.5">
            <p className="text-xs sm:text-sm font-bold text-slate-600 dark:text-slate-300">
              لا توجد قاعات مصممة لـ «{EXAM_SEATING_EXAM_SHORT_LABELS[selectedExamKind]}» بعد. ابدأ بإنشاء أول قاعة الآن.
            </p>
            {canManage && (
              <button
                type="button"
                onClick={handleCreateNewHall}
                className="min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#C59B27] hover:bg-[#b58c1f] text-[#0B1F3A] text-xs font-extrabold cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>إنشاء القاعة الأولى الآن</span>
              </button>
            )}
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
            {visibleHalls.map((h) => {
              const cap = computeHallCapacity(h);
              const active = !isNewUnsaved && selectedHallId === h.id;
              return (
                <button
                  key={h.id}
                  type="button"
                  onClick={() => handleSelectSavedHall(h)}
                  className={`min-h-[42px] inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border text-xs font-bold transition-colors cursor-pointer ${
                    active
                      ? 'bg-[#0B1F3A] text-white border-[#0B1F3A] shadow-xs'
                      : 'bg-slate-50 dark:bg-slate-800 text-[#0B1F3A] dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:bg-slate-100'
                  }`}
                >
                  <span className="font-extrabold">{h.name}</span>
                  <span
                    className={`px-1.5 py-0.5 rounded text-[10px] font-mono tabular-nums ${
                      active
                        ? 'bg-[#C59B27] text-[#0B1F3A]'
                        : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {cap.seatsCount} طالب
                  </span>
                  {!h.examKind && (
                    <span className="text-[10px] opacity-75">(مشتركة)</span>
                  )}
                </button>
              );
            })}
            {isNewUnsaved && draft && (
              <span className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border-2 border-dashed border-[#C59B27] bg-amber-50 text-[#0B1F3A] text-xs font-extrabold">
                <span>مسودة جديدة: {draft.name}</span>
              </span>
            )}
          </div>
        )}
      </section>

      {message && (
        <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs sm:text-sm font-bold flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{message}</span>
        </div>
      )}
      {error && (
        <div role="alert" className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs sm:text-sm font-bold whitespace-pre-line">
          {error}
        </div>
      )}

      {/* Active Hall Blueprint Editor */}
      {draft && (
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 space-y-4 shadow-xs">
          {/* Metadata & Summary */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
            <div>
              <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                اسم / رقم القاعة
              </label>
              <input
                type="text"
                value={draft.name}
                onChange={(e) => mutateDraft((prev) => ({ ...prev, name: e.target.value }))}
                placeholder="مثال: قاعة رقم (1)"
                className="min-h-[40px] w-full px-3 py-1.5 text-xs font-extrabold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-[#0B1F3A] dark:text-white"
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                رمز القاعة المختصر
              </label>
              <input
                type="text"
                value={draft.code}
                onChange={(e) => mutateDraft((prev) => ({ ...prev, code: e.target.value }))}
                placeholder="مثال: 1"
                className="min-h-[40px] w-full px-3 py-1.5 text-xs font-mono font-bold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-[#0B1F3A] dark:text-white"
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                الامتحان المرتبط بالقاعة
              </label>
              <select
                aria-label="الامتحان المرتبط بالقاعة"
                value={draft.examKind ?? ''}
                onChange={(e) => {
                  const val = e.target.value as ExamSeatingExamKind | '';
                  mutateDraft((prev) => {
                    if (!val) {
                      const next = { ...prev };
                      delete next.examKind;
                      return next;
                    }
                    return { ...prev, examKind: val };
                  });
                }}
                className="min-h-[40px] w-full px-2.5 py-1.5 text-xs font-bold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-[#0B1F3A] dark:text-white"
              >
                <option value="midyear">امتحان نصف السنة</option>
                <option value="final">الامتحان النهائي</option>
                <option value="">مشتركة لجميع الامتحانات</option>
              </select>
            </div>

            <div className="sm:col-span-2">
              <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                عنوان مقدمة القاعة الظاهر على الخريطة
              </label>
              <input
                type="text"
                value={draft.frontLabel}
                onChange={(e) => mutateDraft((prev) => ({ ...prev, frontLabel: e.target.value }))}
                placeholder={DEFAULT_FRONT_LABEL}
                className="min-h-[40px] w-full px-3 py-1.5 text-xs font-bold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-[#0B1F3A] dark:text-white"
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                ملاحظات القاعة
              </label>
              <input
                type="text"
                value={draft.notes || ''}
                onChange={(e) => mutateDraft((prev) => ({ ...prev, notes: e.target.value }))}
                placeholder="الطابق أو الموقع..."
                className="min-h-[40px] w-full px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-[#0B1F3A] dark:text-white"
              />
            </div>
          </div>

          {/* Capacity & Top Layout Action Strip */}
          <div className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
            <div className="flex flex-wrap items-center gap-4 text-xs font-bold text-[#0B1F3A] dark:text-slate-200 tabular-nums">
              <span>
                القطاعات: <strong>{capacity?.sectorsCount ?? 0}</strong>
              </span>
              <span>
                السرر: <strong>{capacity?.columnsCount ?? 0}</strong>
              </span>
              <span className="text-[#1E4E8C] dark:text-[#C59B27] font-extrabold">
                سعة القاعة الإجمالية: <strong>{capacity?.seatsCount ?? 0} طالب</strong>
              </span>
            </div>

            {canManage && (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => mutateDraft((prev) => addSectorToHall(prev))}
                  className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 hover:bg-slate-100 text-xs font-bold text-[#0B1F3A] dark:text-white cursor-pointer whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5 text-[#1E4E8C] dark:text-[#C59B27]" />
                  <span>إضافة قطاع</span>
                </button>

                {!isNewUnsaved && (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleDeleteHall(draft.id)}
                    className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-bold cursor-pointer whitespace-nowrap"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>حذف القاعة</span>
                  </button>
                )}

                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleSaveHall()}
                  className="min-h-[38px] inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-[#C59B27] hover:bg-[#b58c1f] text-[#0B1F3A] text-xs font-extrabold cursor-pointer disabled:opacity-60 whitespace-nowrap shadow-xs"
                >
                  <Save className="w-4 h-4" />
                  <span>{saving ? 'جاري الحفظ...' : 'حفظ تصميم القاعة'}</span>
                </button>
              </div>
            )}
          </div>

          {/* Quick Column Student Capacity & Cross-Sector Column Mover */}
          {canManage && (
            <div className="p-3.5 rounded-xl bg-amber-50/60 dark:bg-slate-800/70 border border-amber-200 dark:border-slate-700 space-y-2.5">
              <div className="flex items-center gap-2 text-xs font-extrabold text-[#0B1F3A] dark:text-[#C59B27]">
                <Layers className="w-4 h-4" />
                <span>تحديد عدد الطلبة في أي سرة أو نقلها بين القطاعات</span>
              </div>
              <div className="flex flex-wrap items-end gap-2.5">
                <div>
                  <label className="block text-[10px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                    القطاع
                  </label>
                  <select
                    value={batchTargetSectorId}
                    onChange={(e) => setBatchTargetSectorId(e.target.value)}
                    className="min-h-[36px] px-2.5 py-1 text-xs font-bold rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900"
                  >
                    {draft.sectors.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[10px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                    السرة
                  </label>
                  <select
                    value={batchTargetColId}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      setBatchTargetColId(nextId);
                      const colObj = activeBatchSector?.columns.find((c) => c.id === nextId);
                      if (colObj) {
                        setBatchStudentsCount(getColumnStudentSlotsCount(colObj));
                      }
                    }}
                    className="min-h-[36px] px-2.5 py-1 text-xs font-bold rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900"
                  >
                    {(activeBatchSector?.columns ?? []).map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[10px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                    عدد الطلبة داخل السرة
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={80}
                    value={batchStudentsCount}
                    onChange={(e) => setBatchStudentsCount(Number(e.target.value) || 1)}
                    className="min-h-[36px] w-24 px-2 py-1 text-xs font-mono font-bold text-center rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 tabular-nums"
                  />
                </div>

                <button
                  type="button"
                  onClick={() => {
                    if (!batchTargetSectorId || !batchTargetColId) return;
                    mutateDraft((prev) =>
                      setColumnStudentSlotsCount(
                        prev,
                        batchTargetSectorId,
                        batchTargetColId,
                        batchStudentsCount
                      )
                    );
                  }}
                  className="min-h-[36px] px-3 py-1.5 rounded-lg bg-[#0B1F3A] text-white text-xs font-bold cursor-pointer whitespace-nowrap"
                >
                  تطبيق على السرة
                </button>

                {draft.sectors.length > 1 && (activeBatchSector?.columns.length ?? 0) > 1 && (
                  <div className="flex items-end gap-1.5 mr-auto">
                    <div>
                      <label className="block text-[10px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                        نقل السرة إلى قطاع
                      </label>
                      <select
                        value={moveColTargetSectorId}
                        onChange={(e) => setMoveColTargetSectorId(e.target.value)}
                        className="min-h-[36px] px-2.5 py-1 text-xs font-bold rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900"
                      >
                        {draft.sectors
                          .filter((s) => s.id !== batchTargetSectorId)
                          .map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.name}
                            </option>
                          ))}
                      </select>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        if (!batchTargetSectorId || !batchTargetColId || !moveColTargetSectorId) return;
                        mutateDraft((prev) =>
                          moveColumnAcrossSectors(
                            prev,
                            batchTargetSectorId,
                            batchTargetColId,
                            moveColTargetSectorId
                          )
                        );
                      }}
                      className="min-h-[36px] inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-[#0B1F3A] text-xs font-bold cursor-pointer whitespace-nowrap"
                    >
                      <ArrowLeftRight className="w-3.5 h-3.5" />
                      <span>نقل السرة</span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Interactive Column-List Hall Map Preview */}
          <ExamHallMapView
            hall={draft}
            mode="designer"
            onRenameSector={
              canManage
                ? (secId, name) => mutateDraft((p) => renameSectorInHall(p, secId, name))
                : undefined
            }
            onRemoveSector={
              canManage
                ? (secId) => mutateDraft((p) => removeSectorFromHall(p, secId))
                : undefined
            }
            onMoveSector={
              canManage
                ? (from, to) => mutateDraft((p) => reorderSectorsInHall(p, from, to))
                : undefined
            }
            onAddColumn={
              canManage
                ? (secId) => mutateDraft((p) => addColumnToSector(p, secId))
                : undefined
            }
            onRenameColumn={
              canManage
                ? (secId, colId, name) =>
                    mutateDraft((p) => renameColumnInSector(p, secId, colId, name))
                : undefined
            }
            onRemoveColumn={
              canManage
                ? (secId, colId) =>
                    mutateDraft((p) => removeColumnFromSector(p, secId, colId))
                : undefined
            }
            onMoveColumnOrder={
              canManage
                ? (secId, from, to) =>
                    mutateDraft((p) => reorderColumnsInSector(p, secId, from, to))
                : undefined
            }
            onChangeColumnCapacity={
              canManage
                ? (secId, colId, nextCount) =>
                    mutateDraft((p) =>
                      setColumnStudentSlotsCount(p, secId, colId, nextCount)
                    )
                : undefined
            }
          />
        </section>
      )}
    </div>
  );
}
