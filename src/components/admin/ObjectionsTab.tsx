import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  MessageSquareWarning,
  RefreshCw,
  Search,
  Send,
} from 'lucide-react';
import { apiFetch } from '../../lib/api.ts';
import { emitObjectionResolutionNotification } from '../../lib/notificationsService.ts';
import type { AdminUser, GradeObjection } from '../../types/school.ts';
import { SectionIconBadge } from './SectionIconBadge.tsx';

interface ObjectionsTabProps {
  currentAdmin: AdminUser;
  selectedYearId: number | null;
  canManage: boolean;
  canPublish: boolean;
  onChanged: () => void;
  onPendingCountChanged?: (count: number) => void;
}

type ObjectionFilter = 'pending' | 'matching' | 'mismatching' | 'all';

const OBJECTION_STATUS_LABELS: Record<GradeObjection['status'], string> = {
  pending: 'قيد التدقيق',
  matching: 'مطابقة (الدرجة صحيحة)',
  mismatching: 'غير مطابقة (تعديل الدرجة)',
};

export function ObjectionsTab({
  currentAdmin,
  selectedYearId,
  canManage,
  canPublish,
  onChanged,
  onPendingCountChanged,
}: ObjectionsTabProps) {
  const [objections, setObjections] = useState<GradeObjection[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<ObjectionFilter>('pending');
  const [searchTerm, setSearchTerm] = useState('');
  const [resolvingId, setResolvingId] = useState<number | null>(null);
  const [publishingAll, setPublishingAll] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [drafts, setDrafts] = useState<
    Record<
      number,
      {
        status: 'matching' | 'mismatching';
        correctedScore: string;
        adminNote: string;
      }
    >
  >({});

  const loadObjections = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = selectedYearId ? `?yearId=${selectedYearId}` : '';
      const res = await apiFetch<{ objections: GradeObjection[] }>(`/api/admin/objections${qs}`);
      const list = res.objections ?? [];
      setObjections(list);
      onPendingCountChanged?.(list.filter((o) => o.status === 'pending').length);
    } catch (err: any) {
      setError(err?.message || 'تعذر تحميل اعتراضات الطلبة.');
    } finally {
      setLoading(false);
    }
  }, [onPendingCountChanged, selectedYearId]);

  useEffect(() => {
    void loadObjections();
  }, [loadObjections]);

  const counts = useMemo(() => {
    let pending = 0;
    let matching = 0;
    let mismatching = 0;
    let readyToPublish = 0;
    for (const ob of objections) {
      if (ob.status === 'pending') pending++;
      else if (ob.status === 'matching') matching++;
      else if (ob.status === 'mismatching') mismatching++;
      if (ob.status !== 'pending' && !ob.isPublished) readyToPublish++;
    }
    return { total: objections.length, pending, matching, mismatching, readyToPublish };
  }, [objections]);

  const filteredObjections = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return objections.filter((ob) => {
      if (filter !== 'all' && ob.status !== filter) return false;
      if (!q) return true;
      const hay = `${ob.studentName} ${ob.inquiryCode} ${ob.subjectName} ${ob.examName} ${ob.className}`.toLowerCase();
      return hay.includes(q);
    });
  }, [filter, objections, searchTerm]);

  const handleResolveObjection = async (ob: GradeObjection, publishImmediately = false) => {
    const draft = drafts[ob.id] ?? {
      status: ob.status === 'mismatching' ? 'mismatching' : 'matching',
      correctedScore:
        ob.correctedScore !== null && ob.correctedScore !== undefined
          ? String(ob.correctedScore)
          : '',
      adminNote: ob.adminNote || '',
    };

    if (draft.status === 'mismatching') {
      const num = Number(draft.correctedScore);
      if (draft.correctedScore.trim() === '' || !Number.isFinite(num) || num < 0 || num > 100) {
        setError('يرجى إدخال درجة مصححة صالحة بين 0 و 100 قبل اعتماد حالة (غير مطابقة).');
        return;
      }
    }

    setError(null);
    setNotice(null);
    setResolvingId(ob.id);
    try {
      const correctedVal = draft.status === 'mismatching' ? Number(draft.correctedScore) : null;
      await apiFetch(`/api/admin/objections/${ob.id}/resolve`, {
        method: 'PUT',
        body: JSON.stringify({
          status: draft.status,
          ...(draft.status === 'mismatching' ? { correctedScore: correctedVal } : {}),
          adminNote: draft.adminNote.trim(),
        }),
      });

      if (publishImmediately && canPublish) {
        await apiFetch('/api/admin/objections/publish', {
          method: 'POST',
          body: JSON.stringify({
            ...(selectedYearId ? { yearId: selectedYearId } : {}),
            objectionIds: [ob.id],
          }),
        });
      }

      void emitObjectionResolutionNotification({
        studentNationalId: ob.inquiryCode || '',
        studentName: ob.studentName || 'طالب',
        objectionId: ob.id,
        subjectId: ob.subjectId,
        subjectName: ob.subjectName || '',
        examId: ob.examId,
        examName: ob.examName || '',
        status: draft.status,
        correctedScore: correctedVal,
        adminNote: draft.adminNote.trim(),
        isPublished: Boolean(publishImmediately && canPublish),
        actorName: currentAdmin.fullName,
      });

      setNotice(
        publishImmediately && canPublish
          ? `تم تدقيق ونشر نتيجة اعتراض الطالب (${ob.studentName}) وإشعاره بنجاح.`
          : `تم حفظ نتيجة تدقيق اعتراض الطالب (${ob.studentName}) بنجاح.`
      );
      await loadObjections();
      onChanged();
    } catch (err: any) {
      setError(err?.message || 'تعذر حفظ نتيجة مراجعة الاعتراض.');
    } finally {
      setResolvingId(null);
    }
  };

  const handlePublishAllReviewed = async () => {
    setError(null);
    setNotice(null);
    setPublishingAll(true);
    try {
      const unpublishedReviewed = objections.filter((o) => o.status !== 'pending' && !o.isPublished);
      const res = await apiFetch<{ ok: boolean; publishedCount: number }>(
        '/api/admin/objections/publish',
        {
          method: 'POST',
          body: JSON.stringify({
            ...(selectedYearId ? { yearId: selectedYearId } : {}),
          }),
        }
      );

      for (const ob of unpublishedReviewed) {
        void emitObjectionResolutionNotification({
          studentNationalId: ob.inquiryCode || '',
          studentName: ob.studentName || 'طالب',
          objectionId: ob.id,
          subjectId: ob.subjectId,
          subjectName: ob.subjectName || '',
          examId: ob.examId,
          examName: ob.examName || '',
          status: ob.status,
          correctedScore: ob.correctedScore,
          adminNote: ob.adminNote || '',
          isPublished: true,
          actorName: currentAdmin.fullName,
        });
      }

      setNotice(`تم نشر نتائج (${res.publishedCount}) اعتراض وإرسال إشعارات الطلبة بنجاح.`);
      await loadObjections();
      onChanged();
    } catch (err: any) {
      setError(err?.message || 'تعذر نشر نتائج الاعتراضات.');
    } finally {
      setPublishingAll(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
          <div className="flex items-center gap-3">
            <SectionIconBadge icon={MessageSquareWarning} tone="rose" />
            <div>
              <h3 className="font-display text-base font-bold text-[#0B1F3A]">
                إدارة اعتراضات الطلبة على الدرجات
              </h3>
              <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                الإجمالي: <strong className="text-[#0B1F3A]">{counts.total}</strong> · قيد التدقيق:{' '}
                <strong className="text-amber-700">{counts.pending}</strong> · مدقق بانتظار النشر:{' '}
                <strong className="text-[#1E4E8C]">{counts.readyToPublish}</strong>
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void loadObjections()}
              className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold border border-slate-200 rounded-lg bg-slate-50 hover:bg-slate-100 text-[#0B1F3A] cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>تحديث</span>
            </button>
            {canPublish && (
              <button
                type="button"
                disabled={publishingAll || counts.readyToPublish === 0}
                onClick={handlePublishAllReviewed}
                className="min-h-[40px] inline-flex items-center gap-2 px-4 py-2 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold rounded-lg cursor-pointer disabled:opacity-50"
              >
                <Send className="w-3.5 h-3.5" />
                <span>
                  {publishingAll
                    ? 'جاري النشر...'
                    : `نشر نتائج الاعتراضات المدققة (${counts.readyToPublish})`}
                </span>
              </button>
            )}
          </div>
        </div>

        {/* Filters & Search */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5" role="tablist">
            {(
              [
                { id: 'pending', label: 'قيد التدقيق', count: counts.pending },
                { id: 'mismatching', label: 'غير مطابقة', count: counts.mismatching },
                { id: 'matching', label: 'مطابقة', count: counts.matching },
                { id: 'all', label: 'الكل', count: counts.total },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={filter === tab.id}
                onClick={() => setFilter(tab.id)}
                className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors cursor-pointer tabular-nums ${
                  filter === tab.id
                    ? 'bg-[#0B1F3A] text-white border-[#0B1F3A]'
                    : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                }`}
              >
                {tab.label} ({tab.count})
              </button>
            ))}
          </div>

          <div className="relative w-full md:w-72">
            <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="بحث بالاسم، الرقم الوطني، المادة..."
              className="w-full pr-9 pl-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1E4E8C]"
            />
          </div>
        </div>

        {error && (
          <div className="p-3 bg-rose-50 border border-rose-200 text-rose-800 rounded-lg text-xs font-semibold flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}
        {notice && (
          <div className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-900 rounded-lg text-xs font-semibold flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{notice}</span>
          </div>
        )}

        {loading ? (
          <div className="py-10 text-center text-xs text-slate-500">جاري تحميل قائمة الاعتراضات...</div>
        ) : filteredObjections.length === 0 ? (
          <div className="py-10 text-center bg-slate-50 border border-dashed border-slate-200 rounded-xl text-xs text-slate-500">
            لا توجد اعتراضات ضمن هذا التصنيف حالياً.
          </div>
        ) : (
          <div className="space-y-3">
            {filteredObjections.map((ob) => {
              const draft = drafts[ob.id] ?? {
                status: ob.status === 'mismatching' ? 'mismatching' : 'matching',
                correctedScore:
                  ob.correctedScore !== null && ob.correctedScore !== undefined
                    ? String(ob.correctedScore)
                    : '',
                adminNote: ob.adminNote || '',
              };

              return (
                <div
                  key={ob.id}
                  className={`border rounded-xl p-4 space-y-3 ${
                    ob.status === 'pending'
                      ? 'bg-[#FFFDF6] border-amber-200'
                      : ob.status === 'mismatching'
                        ? 'bg-emerald-50/30 border-emerald-200'
                        : 'bg-white border-slate-200'
                  }`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-2 text-xs">
                    <div className="space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-bold text-sm text-[#0B1F3A]">{ob.studentName}</span>
                        <span className="font-mono text-[#1E4E8C] tabular-nums">
                          #{ob.inquiryCode}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-500">
                        {ob.className} {ob.sectionName ? `— شعبة ${ob.sectionName}` : ''} ·{' '}
                        <span className="tabular-nums">
                          {ob.createdAt ? new Date(ob.createdAt).toLocaleDateString('ar-IQ') : ''}
                        </span>
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-3 text-[11px] font-bold">
                      <span
                        className={
                          ob.status === 'pending'
                            ? 'text-amber-700 inline-flex items-center gap-1'
                            : ob.status === 'mismatching'
                              ? 'text-emerald-700 inline-flex items-center gap-1'
                              : 'text-[#1E4E8C] inline-flex items-center gap-1'
                        }
                      >
                        {ob.status === 'pending' ? (
                          <Clock className="w-3.5 h-3.5" />
                        ) : (
                          <CheckCircle2 className="w-3.5 h-3.5" />
                        )}
                        {OBJECTION_STATUS_LABELS[ob.status]}
                      </span>
                      {ob.isPublished && (
                        <span className="text-emerald-800 border border-emerald-300 bg-emerald-50 px-2 py-0.5 rounded">
                          منشور للطالب
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                      <span>
                        <strong className="text-[#0B1F3A]">المادة:</strong> {ob.subjectName}
                      </span>
                      <span>
                        <strong className="text-[#0B1F3A]">الامتحان:</strong> {ob.examName}
                      </span>
                      <span>
                        <strong className="text-[#0B1F3A]">الدرجة المرصودة:</strong>{' '}
                        <span className="font-mono font-bold text-[#0B1F3A] tabular-nums">
                          {ob.recordedScore ?? '—'}
                        </span>
                      </span>
                      {ob.correctedScore !== null && ob.correctedScore !== undefined && (
                        <span>
                          <strong className="text-emerald-800">الدرجة بعد التدقيق:</strong>{' '}
                          <span className="font-mono font-bold text-emerald-800 tabular-nums">
                            {ob.correctedScore}
                          </span>
                        </span>
                      )}
                    </div>
                    <p>
                      <strong className="text-[#0B1F3A]">تفاصيل اعتراض الطالب:</strong> {ob.reason}
                    </p>
                    {ob.resolvedBy && (
                      <p className="text-[11px] text-slate-500 pt-1 border-t border-slate-200">
                        دُقق بواسطة: <strong className="text-slate-700">{ob.resolvedBy}</strong>
                        {ob.resolvedAt
                          ? ` · ${new Date(ob.resolvedAt).toLocaleString('ar-IQ', {
                              month: 'short',
                              day: 'numeric',
                              hour: '2-digit',
                              minute: '2-digit',
                            })}`
                          : ''}
                      </p>
                    )}
                  </div>

                  {canManage && (
                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end pt-1">
                      <div className="sm:col-span-3">
                        <label className="block text-[11px] font-bold text-slate-600 mb-1">
                          قرار اللجنة الامتحانية
                        </label>
                        <select
                          value={draft.status}
                          onChange={(e) =>
                            setDrafts((prev) => ({
                              ...prev,
                              [ob.id]: {
                                ...draft,
                                status: e.target.value === 'mismatching' ? 'mismatching' : 'matching',
                              },
                            }))
                          }
                          className="min-h-[40px] w-full px-2.5 py-1.5 text-xs font-bold rounded-lg border border-slate-300 bg-white"
                        >
                          <option value="matching">مطابقة (الدرجة صحيحة)</option>
                          <option value="mismatching">غير مطابقة (تعديل الدرجة)</option>
                        </select>
                      </div>

                      {draft.status === 'mismatching' && (
                        <div className="sm:col-span-2">
                          <label className="block text-[11px] font-bold text-slate-600 mb-1">
                            الدرجة المصححة
                          </label>
                          <input
                            type="number"
                            min={0}
                            max={100}
                            step="0.5"
                            value={draft.correctedScore}
                            onChange={(e) =>
                              setDrafts((prev) => ({
                                ...prev,
                                [ob.id]: { ...draft, correctedScore: e.target.value },
                              }))
                            }
                            placeholder="مثال: 88"
                            className="min-h-[40px] w-full px-2.5 py-1.5 text-xs font-bold text-center rounded-lg border border-emerald-400 bg-white tabular-nums"
                          />
                        </div>
                      )}

                      <div className={draft.status === 'mismatching' ? 'sm:col-span-4' : 'sm:col-span-6'}>
                        <label className="block text-[11px] font-bold text-slate-600 mb-1">
                          ملاحظة للطالب (اختياري)
                        </label>
                        <input
                          type="text"
                          value={draft.adminNote}
                          onChange={(e) =>
                            setDrafts((prev) => ({
                              ...prev,
                              [ob.id]: { ...draft, adminNote: e.target.value },
                            }))
                          }
                          placeholder="توضيح نتيجة الفحص..."
                          className="min-h-[40px] w-full px-3 py-1.5 text-xs rounded-lg border border-slate-300 bg-white"
                        />
                      </div>

                      <div className="sm:col-span-3 flex flex-wrap sm:flex-nowrap gap-1.5 justify-end">
                        <button
                          type="button"
                          disabled={resolvingId === ob.id}
                          onClick={() => void handleResolveObjection(ob, false)}
                          className="min-h-[40px] flex-1 px-3 py-1.5 bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white text-xs font-bold rounded-lg cursor-pointer disabled:opacity-50"
                        >
                          {resolvingId === ob.id ? 'جاري الحفظ...' : 'حفظ التدقيق'}
                        </button>
                        {canPublish && !ob.isPublished && (
                          <button
                            type="button"
                            disabled={resolvingId === ob.id}
                            onClick={() => void handleResolveObjection(ob, true)}
                            className="min-h-[40px] px-3 py-1.5 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold rounded-lg cursor-pointer disabled:opacity-50 whitespace-nowrap"
                          >
                            حفظ ونشر
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
