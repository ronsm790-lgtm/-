import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  History,
  Info,
  Search,
  ShieldAlert,
  X,
  XCircle,
} from 'lucide-react';
import { apiFetch } from '../../lib/api.ts';
import type {
  AdminRole,
  GradeConsistencyComparison,
  ValidationEntityType,
  ValidationIssue,
  ValidationOverrideRecord,
} from '../../types/school.ts';

interface ValidationFeedbackPanelProps {
  issues: ValidationIssue[];
  consistencyComparisons?: GradeConsistencyComparison[];
  actorRole: AdminRole;
  overrideReason: string;
  onOverrideReasonChange: (value: string) => void;
  title?: string;
  compact?: boolean;
}

export function ValidationFeedbackPanel({
  issues,
  consistencyComparisons = [],
  actorRole,
  overrideReason,
  onOverrideReasonChange,
  title = 'نتائج التحقق الذكي وتدقيق البيانات',
  compact = false,
}: ValidationFeedbackPanelProps) {
  const criticalIssues = issues.filter((i) => i.severity === 'critical');
  const warningIssues = issues.filter((i) => i.severity === 'warning');
  const infoIssues = issues.filter((i) => i.severity === 'info');

  const canAdminOverride = actorRole === 'owner' || actorRole === 'supervisor';
  const showOverrideBox = warningIssues.length > 0 && criticalIssues.length === 0;
  const trimmedReason = overrideReason.trim();

  if (issues.length === 0 && consistencyComparisons.length === 0) {
    return null;
  }

  return (
    <div
      className={`rounded-xl border border-slate-200 bg-slate-50/90 ${
        compact ? 'p-3 space-y-2.5' : 'p-4 space-y-3'
      }`}
      dir="rtl"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 pb-2">
        <div className="flex items-center gap-2">
          <ShieldAlert
            className={`w-4 h-4 shrink-0 ${
              criticalIssues.length > 0
                ? 'text-rose-600'
                : warningIssues.length > 0
                  ? 'text-amber-600'
                  : 'text-sky-600'
            }`}
          />
          <h4 className="text-xs sm:text-sm font-extrabold text-[#0B1F3A]">{title}</h4>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-bold">
          {criticalIssues.length > 0 && (
            <span className="px-2 py-0.5 rounded bg-rose-100 text-rose-800 border border-rose-200 tabular-nums">
              أخطاء حرجة: {criticalIssues.length}
            </span>
          )}
          {warningIssues.length > 0 && (
            <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-900 border border-amber-200 tabular-nums">
              تحذيرات: {warningIssues.length}
            </span>
          )}
          {infoIssues.length > 0 && (
            <span className="px-2 py-0.5 rounded bg-sky-100 text-sky-900 border border-sky-200 tabular-nums">
              تنبيهات: {infoIssues.length}
            </span>
          )}
        </div>
      </div>

      {/* Consistency Breakdown Cards */}
      {consistencyComparisons.filter((c) => !c.isConsistent).length > 0 && (
        <div className="space-y-2">
          {consistencyComparisons
            .filter((c) => !c.isConsistent)
            .map((cmp, idx) => (
              <div
                key={`${cmp.targetSlot}_${idx}`}
                className="rounded-xl bg-amber-50 border border-amber-300 p-3 text-xs space-y-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-extrabold text-amber-950">
                    مقارنة الاتساق الحسابي — {cmp.targetExamName}
                  </span>
                  <span className="text-[11px] font-bold text-amber-800">{cmp.formulaLabel}</span>
                </div>
                <div className="flex flex-wrap gap-2 text-[11px] text-slate-700">
                  {cmp.components.map((comp) => (
                    <span
                      key={comp.slot}
                      className="px-2 py-1 rounded-md bg-white border border-amber-200 tabular-nums font-bold"
                    >
                      {comp.label}: {comp.score}
                    </span>
                  ))}
                </div>
                <div className="grid grid-cols-3 gap-2 pt-1 text-center">
                  <div className="rounded-lg bg-white border border-amber-200 px-2 py-1.5">
                    <span className="block text-[10px] text-slate-500">القيمة المحسوبة</span>
                    <strong className="text-sm font-extrabold text-emerald-700 tabular-nums">
                      {cmp.calculatedScore}
                    </strong>
                  </div>
                  <div className="rounded-lg bg-white border border-amber-200 px-2 py-1.5">
                    <span className="block text-[10px] text-slate-500">القيمة المدخلة</span>
                    <strong className="text-sm font-extrabold text-[#0B1F3A] tabular-nums">
                      {cmp.enteredScore}
                    </strong>
                  </div>
                  <div className="rounded-lg bg-white border border-amber-200 px-2 py-1.5">
                    <span className="block text-[10px] text-slate-500">الفرق</span>
                    <strong className="text-sm font-extrabold text-rose-700 tabular-nums">
                      {cmp.difference > 0 ? `+${cmp.difference}` : cmp.difference}
                    </strong>
                  </div>
                </div>
              </div>
            ))}
        </div>
      )}

      {/* Critical Errors */}
      {criticalIssues.length > 0 && (
        <div className="space-y-1.5">
          {criticalIssues.map((issue) => (
            <div
              key={issue.id}
              className="rounded-lg bg-rose-50 border border-rose-200 px-3 py-2 text-xs text-rose-900 flex items-start gap-2"
            >
              <XCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5 font-extrabold">
                  <span className="text-rose-700">[خطأ حرج يمنع الحفظ]</span>
                  <span className="text-[#0B1F3A]">{issue.recordLabel}</span>
                </div>
                <p className="mt-0.5 leading-relaxed">{issue.message}</p>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Non-Critical Warnings */}
      {warningIssues.length > 0 && (
        <div className="space-y-1.5">
          {warningIssues.map((issue) => (
            <div
              key={issue.id}
              className="rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 text-xs text-amber-950 flex items-start gap-2"
            >
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5 font-extrabold">
                  <span className="text-amber-800">[تحذير قابل للتجاوز الإداري]</span>
                  <span className="text-[#0B1F3A]">{issue.recordLabel}</span>
                </div>
                <p className="mt-0.5 leading-relaxed">{issue.message}</p>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Informational Notes */}
      {infoIssues.length > 0 && (
        <div className="space-y-1.5">
          {infoIssues.map((issue) => (
            <div
              key={issue.id}
              className="rounded-lg bg-sky-50 border border-sky-200 px-3 py-2 text-xs text-sky-950 flex items-start gap-2"
            >
              <Info className="w-4 h-4 text-sky-600 shrink-0 mt-0.5" />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5 font-extrabold">
                  <span className="text-sky-800">[معلومة]</span>
                  <span className="text-[#0B1F3A]">{issue.recordLabel}</span>
                </div>
                <p className="mt-0.5 leading-relaxed">{issue.message}</p>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Admin Override Justification Input */}
      {showOverrideBox && (
        <div className="rounded-xl bg-white border border-amber-300 p-3 space-y-2">
          {canAdminOverride ? (
            <>
              <label className="block text-xs font-extrabold text-[#0B1F3A]">
                تجاوز التحذيرات غير الحرجة (يتطلب سبباً موثقاً في سجل التدقيق)
              </label>
              <textarea
                rows={2}
                value={overrideReason}
                onChange={(e) => onOverrideReasonChange(e.target.value)}
                placeholder="اكتب مبرر التجاوز الإداري بوضوح (5 أحرف على الأقل)، مثال: تصحيح مرصود من اللجنة الامتحانية بعد التدقيق..."
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 bg-white focus:border-[#1E4E8C] focus:outline-none"
              />
              <div className="flex items-center justify-between text-[11px]">
                <span
                  className={
                    trimmedReason.length >= 5
                      ? 'text-emerald-700 font-bold flex items-center gap-1'
                      : 'text-amber-800 font-bold'
                  }
                >
                  {trimmedReason.length >= 5 ? (
                    <>
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>تم استيفاء سبب التجاوز وسيُحفظ في السجل التدقيقي عند الاعتماد.</span>
                    </>
                  ) : (
                    <span>أدخل سبب التجاوز لتفعيل الحفظ دون تعديل القيم المدخلة.</span>
                  )}
                </span>
                <span className="text-slate-400 tabular-nums">{trimmedReason.length}/5+</span>
              </div>
            </>
          ) : (
            <div className="text-xs font-bold text-rose-800 flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 shrink-0" />
              <span>
                توجد تحذيرات تتطلب صلاحية الإدارة (المدير أو المعاون) للموافقة عليها وتوثيق السبب قبل الحفظ.
              </span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

const ENTITY_LABELS: Record<ValidationEntityType, string> = {
  student: 'سجلات الطلبة',
  grade: 'الدرجات والاتساق',
  import_file: 'ملفات الاستيراد',
  teacher_assignment: 'إسناد المدرسين',
  weekly_schedule: 'الجدول الأسبوعي',
  exam_schedule: 'جدول الامتحانات',
};

interface ValidationOverrideAuditModalProps {
  isOpen: boolean;
  onClose: () => void;
  selectedYearId?: number | null;
  filterEntityType?: ValidationEntityType | 'all';
}

export function ValidationOverrideAuditModal({
  isOpen,
  onClose,
  selectedYearId,
  filterEntityType = 'all',
}: ValidationOverrideAuditModalProps) {
  const [logs, setLogs] = useState<ValidationOverrideRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [entityFilter, setEntityFilter] = useState<ValidationEntityType | 'all'>(filterEntityType);

  const loadLogs = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({
        ...(selectedYearId ? { yearId: String(selectedYearId) } : {}),
        ...(entityFilter !== 'all' ? { entityType: entityFilter } : {}),
        limit: '250',
      }).toString();
      const data = await apiFetch<{ overrides: ValidationOverrideRecord[] }>(
        `/api/admin/validation-overrides?${qs}`
      );
      setLogs(data.overrides || []);
    } catch (err: any) {
      setError(err?.message || 'تعذر تحميل سجل التجاوزات التدقيقي.');
    } finally {
      setLoading(false);
    }
  }, [entityFilter, selectedYearId]);

  useEffect(() => {
    setEntityFilter(filterEntityType);
  }, [filterEntityType]);

  useEffect(() => {
    if (isOpen) {
      void loadLogs();
    }
  }, [isOpen, loadLogs]);

  if (!isOpen) return null;

  const filtered = logs.filter((item) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return `${item.actorName} ${item.actorUsername} ${item.recordLabel} ${item.issueMessage} ${item.reason}`
      .toLowerCase()
      .includes(q);
  });

  return (
    <div
      className="fixed top-0 inset-x-0 bottom-[calc(4rem+env(safe-area-inset-bottom,0px))] z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5"
      dir="rtl"
    >
      <div className="bg-white border border-slate-200 rounded-2xl shadow-2xl w-full max-w-4xl max-h-[88vh] flex flex-col overflow-hidden">
        <div className="bg-[#0B1F3A] text-white px-5 py-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#C59B27]/20 border border-[#C59B27]/30 flex items-center justify-center text-[#C59B27]">
              <History className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-display text-base sm:text-lg font-extrabold">
                سجل تدقيق التجاوزات الإدارية للتحذيرات
              </h3>
              <p className="text-xs text-slate-300">
                توثيق كامل للمسؤول، التوقيت، السجل المتأثر، القيمة الأصلية والجديدة، ومبرر التجاوز.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق"
            className="w-9 h-9 rounded-lg hover:bg-white/10 flex items-center justify-center text-slate-300 hover:text-white cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-4 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center gap-2.5">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="w-4 h-4 text-slate-400 absolute right-3 top-3" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="بحث بالاسم، المسؤول، السجل، أو سبب التجاوز..."
              className="min-h-[40px] w-full pr-9 pl-3 py-2 text-xs rounded-lg border border-slate-300 bg-white"
            />
          </div>
          <select
            value={entityFilter}
            onChange={(e) => setEntityFilter(e.target.value as ValidationEntityType | 'all')}
            className="min-h-[40px] px-3 py-2 text-xs font-bold rounded-lg border border-slate-300 bg-white"
          >
            <option value="all">جميع الأقسام</option>
            <option value="student">الطلبة</option>
            <option value="grade">الدرجات والاتساق</option>
            <option value="import_file">ملفات الاستيراد</option>
            <option value="teacher_assignment">إسنادات المدرسين</option>
            <option value="weekly_schedule">الجدول الأسبوعي</option>
          </select>
          <button
            type="button"
            onClick={() => void loadLogs()}
            className="min-h-[40px] px-3.5 py-2 rounded-lg bg-[#0B1F3A] text-white text-xs font-bold cursor-pointer"
          >
            تحديث السجل
          </button>
        </div>

        <div className="p-4 overflow-y-auto flex-1 space-y-3">
          {error && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-bold">
              {error}
            </div>
          )}
          {loading ? (
            <p className="text-center text-xs text-slate-500 py-10">جاري تحميل سجل التجاوزات...</p>
          ) : filtered.length === 0 ? (
            <div className="text-center py-12 text-xs text-slate-500 border border-dashed border-slate-200 rounded-xl space-y-2">
              <ClipboardCheck className="w-8 h-8 text-slate-300 mx-auto" />
              <p>لا توجد تجاوزات إدارية مسجلة تطابق معايير البحث الحالية.</p>
            </div>
          ) : (
            <div className="space-y-2.5">
              {filtered.map((item) => (
                <div
                  key={item.id}
                  className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-2 text-xs shadow-2xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="px-2 py-0.5 rounded bg-[#0B1F3A] text-[#C59B27] font-bold text-[11px]">
                        {ENTITY_LABELS[item.entityType] || item.entityType}
                      </span>
                      <strong className="text-[#0B1F3A] text-xs sm:text-sm">{item.recordLabel}</strong>
                    </div>
                    <span className="text-[11px] text-slate-500 tabular-nums" dir="ltr">
                      {item.createdAt ? item.createdAt.slice(0, 19).replace('T', ' ') : ''}
                    </span>
                  </div>

                  <p className="text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5 font-semibold">
                    {item.issueMessage}
                  </p>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11px]">
                    <div className="bg-slate-50 rounded-lg px-2.5 py-1.5 border border-slate-200">
                      <span className="text-slate-500 block">المسؤول المنفذ:</span>
                      <strong className="text-[#0B1F3A]">
                        {item.actorName || item.actorUsername} ({item.actorRole})
                      </strong>
                    </div>
                    <div className="bg-slate-50 rounded-lg px-2.5 py-1.5 border border-slate-200">
                      <span className="text-slate-500 block">القيمة الأصلية / المحسوبة:</span>
                      <strong className="text-slate-800">{item.originalValue || '—'}</strong>
                    </div>
                    <div className="bg-slate-50 rounded-lg px-2.5 py-1.5 border border-slate-200">
                      <span className="text-slate-500 block">القيمة المعتمدة / الجديدة:</span>
                      <strong className="text-[#1E4E8C]">{item.newValue || '—'}</strong>
                    </div>
                  </div>

                  <div className="bg-emerald-50/70 border border-emerald-200 rounded-lg px-3 py-2 text-emerald-950">
                    <span className="font-extrabold">سبب التجاوز الموثق: </span>
                    <span>{item.reason}</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
