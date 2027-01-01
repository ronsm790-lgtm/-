import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  Link2,
  Megaphone,
  Pencil,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { apiFetch } from '../../lib/api.ts';
import {
  BROADCAST_CATEGORY_LABELS,
  buildAudienceTargetKeys,
  formatAudienceSummaryArabic,
} from '../../lib/announcementRules.ts';
import { emitTargetedBroadcastNotifications } from '../../lib/notificationsService.ts';
import {
  executeOptimisticMutation,
  mergeSilentCollection,
} from '../../lib/realtimeListenerManager.ts';
import type {
  AdminUser,
  Announcement,
  AudienceScopeTarget,
  AudienceTargetMode,
  BroadcastCategory,
  Exam,
  PublishLink,
  SchoolClass,
  Section,
  Subject,
} from '../../types/school.ts';
import { SectionIconBadge } from './SectionIconBadge.tsx';

interface AnnouncementsTabProps {
  currentAdmin?: Pick<AdminUser, 'username' | 'fullName'>;
  announcements: Announcement[];
  classes: SchoolClass[];
  sections: Section[];
  subjects: Subject[];
  exams: Exam[];
  selectedYearId: number | null;
  canManage: boolean;
  canPublish: boolean;
  onChanged: () => void;
}

const STATUS_AR: Record<Announcement['status'], string> = {
  published: 'منشور',
  draft: 'مسودة',
  archived: 'مؤرشف',
};

export function AnnouncementsTab({
  currentAdmin,
  announcements,
  classes,
  sections,
  subjects,
  exams,
  selectedYearId,
  canManage,
  onChanged,
}: AnnouncementsTabProps) {
  const [editing, setEditing] = useState<Announcement | null>(null);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [publishDate, setPublishDate] = useState(new Date().toISOString().slice(0, 10));
  const [status, setStatus] = useState<Announcement['status']>('published');
  const [category, setCategory] = useState<BroadcastCategory>('announcement');
  const [audienceMode, setAudienceMode] = useState<AudienceTargetMode>('all');
  const [singleClassId, setSingleClassId] = useState<string>(classes[0] ? String(classes[0].id) : '');
  const [singleSectionId, setSingleSectionId] = useState<string>('');
  const [multiTargets, setMultiTargets] = useState<AudienceScopeTarget[]>([]);

  const [optimisticAnnouncements, setOptimisticAnnouncements] = useState<Announcement[]>(announcements);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    setOptimisticAnnouncements((prev) => mergeSilentCollection({ prev, next: announcements }));
  }, [announcements]);

  // Manual Publish Link & Announcement Generator
  const [genClassId, setGenClassId] = useState<string>(classes[0] ? String(classes[0].id) : '');
  const [genSectionId, setGenSectionId] = useState<string>('all');
  const [genExamIds, setGenExamIds] = useState<number[]>(exams[0] ? [exams[0].id] : []);
  const [genSubjectIds, setGenSubjectIds] = useState<number[]>([]);
  const [genCustomTitle, setGenCustomTitle] = useState('');
  const [genCreateAnn, setGenCreateAnn] = useState(true);
  const [generatingLink, setGeneratingLink] = useState(false);
  const [generatedOutput, setGeneratedOutput] = useState<{
    link: PublishLink;
    title: string;
    announcementBody: string;
    publishedSubjects: string[];
    publishedStudentsCount: number;
  } | null>(null);
  const [publishLinks, setPublishLinks] = useState<PublishLink[]>([]);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    if (!genClassId && classes[0]) setGenClassId(String(classes[0].id));
    if (!singleClassId && classes[0]) setSingleClassId(String(classes[0].id));
  }, [classes, genClassId, singleClassId]);

  useEffect(() => {
    if (genExamIds.length === 0 && exams[0]) setGenExamIds([exams[0].id]);
  }, [exams, genExamIds.length]);

  const classSections = useMemo(
    () => sections.filter((s) => s.classId === Number(genClassId)),
    [sections, genClassId]
  );

  const formClassSections = useMemo(
    () => sections.filter((s) => s.classId === Number(singleClassId)),
    [sections, singleClassId]
  );

  useEffect(() => {
    if (formClassSections.length > 0 && !formClassSections.some((s) => String(s.id) === singleSectionId)) {
      setSingleSectionId(String(formClassSections[0].id));
    }
  }, [formClassSections, singleSectionId]);

  const classSubjects = useMemo(
    () =>
      subjects.filter(
        (s) => s.isActive && (s.classId === null || s.classId === Number(genClassId))
      ),
    [subjects, genClassId]
  );

  const loadLinks = async () => {
    try {
      const qs = selectedYearId ? `?yearId=${selectedYearId}` : '';
      const linksRes = await apiFetch<{ links: PublishLink[] }>(`/api/admin/publish-links${qs}`);
      setPublishLinks(linksRes.links);
    } catch {
      // non-fatal
    }
  };

  useEffect(() => {
    void loadLinks();
  }, [selectedYearId]);

  const buildShareUrl = (slug: string) => {
    if (typeof window === 'undefined') return `/?publish=${slug}`;
    return `${window.location.origin}/?publish=${slug}`;
  };

  const copyText = (key: string, text: string) => {
    void navigator.clipboard?.writeText(text);
    setCopiedId(key);
    setTimeout(() => setCopiedId((prev) => (prev === key ? null : prev)), 2200);
  };

  const handleGeneratePublishLink = async (e: FormEvent) => {
    e.preventDefault();
    if (!genClassId || genExamIds.length === 0) {
      setError('يرجى تحديد الصف الدراسي وامتحان واحد على الأقل لتوليد الرابط.');
      return;
    }
    setError(null);
    setNotice(null);
    setGeneratingLink(true);
    try {
      const res = await apiFetch<{
        link: PublishLink;
        title: string;
        announcementBody: string;
        publishedSubjects: string[];
        publishedStudentsCount: number;
        announcementCreated: boolean;
      }>('/api/admin/publish-links/generate', {
        method: 'POST',
        body: JSON.stringify({
          ...(selectedYearId ? { yearId: selectedYearId } : {}),
          classId: Number(genClassId),
          sectionId: genSectionId === 'all' ? 'all' : Number(genSectionId),
          examIds: genExamIds,
          subjectIds: genSubjectIds,
          customTitle: genCustomTitle.trim(),
          createAnnouncement: genCreateAnn,
        }),
      });
      setGeneratedOutput(res);
      setNotice(
        res.announcementCreated
          ? 'تم توليد الرابط وإنشاء الإعلان ونشره تلقائياً بناءً على الدرجات المنشورة فقط.'
          : 'تم توليد رابط النشر والصياغة بنجاح (اعتماداً على الدرجات المنشورة فقط).'
      );
      await loadLinks();
      if (res.announcementCreated) onChanged();
    } catch (err: any) {
      setError(err?.message || 'تعذر توليد الرابط.');
    } finally {
      setGeneratingLink(false);
    }
  };

  const handleDeletePublishLink = async (id: number) => {
    setError(null);
    try {
      await apiFetch(`/api/admin/publish-links/${id}`, { method: 'DELETE' });
      if (generatedOutput?.link?.id === id) setGeneratedOutput(null);
      await loadLinks();
    } catch (err: any) {
      setError(err?.message || 'تعذر حذف الرابط.');
    }
  };

  const resetForm = () => {
    setEditing(null);
    setTitle('');
    setBody('');
    setPublishDate(new Date().toISOString().slice(0, 10));
    setStatus('published');
    setCategory('announcement');
    setAudienceMode('all');
    setMultiTargets([]);
  };

  const startEdit = (a: Announcement) => {
    setEditing(a);
    setTitle(a.title);
    setBody(a.body);
    setPublishDate(a.publishDate);
    setStatus(a.status);
    setCategory((a.category as BroadcastCategory) || 'announcement');
    setAudienceMode(a.audienceMode || 'all');
    if (a.audienceMode === 'multi' && Array.isArray(a.audienceTargets)) {
      setMultiTargets(a.audienceTargets);
    } else if (a.audienceTargets && a.audienceTargets[0]) {
      setSingleClassId(String(a.audienceTargets[0].classId));
      if (a.audienceTargets[0].sectionId) {
        setSingleSectionId(String(a.audienceTargets[0].sectionId));
      }
      setMultiTargets([]);
    } else {
      setMultiTargets([]);
    }
  };

  const toggleMultiTarget = (target: AudienceScopeTarget) => {
    setMultiTargets((prev) => {
      const exists = prev.some(
        (t) => t.classId === target.classId && (t.sectionId ?? null) === (target.sectionId ?? null)
      );
      if (exists) {
        return prev.filter(
          (t) => !(t.classId === target.classId && (t.sectionId ?? null) === (target.sectionId ?? null))
        );
      }
      return [...prev, target];
    });
  };

  const resolveAudiencePayload = (): {
    mode: AudienceTargetMode;
    targets: AudienceScopeTarget[];
  } => {
    if (audienceMode === 'all') {
      return { mode: 'all', targets: [] };
    }
    if (audienceMode === 'class') {
      const cls = classes.find((c) => c.id === Number(singleClassId));
      return {
        mode: 'class',
        targets: cls
          ? [{ classId: cls.id, className: cls.name, sectionId: null, sectionName: null }]
          : [],
      };
    }
    if (audienceMode === 'section') {
      const cls = classes.find((c) => c.id === Number(singleClassId));
      const sec = sections.find((s) => s.id === Number(singleSectionId));
      return {
        mode: 'section',
        targets: cls
          ? [
              {
                classId: cls.id,
                className: cls.name,
                sectionId: sec ? sec.id : null,
                sectionName: sec ? sec.name : null,
              },
            ]
          : [],
      };
    }
    return { mode: 'multi', targets: multiTargets };
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const { mode, targets } = resolveAudiencePayload();
      if (mode !== 'all' && targets.length === 0) {
        setError('يرجى تحديد صف أو شعبة مستهدفة واحدة على الأقل.');
        setSaving(false);
        return;
      }
      const audienceTargetKeys = buildAudienceTargetKeys(mode, targets);
      const audienceSummary = formatAudienceSummaryArabic(mode, targets);
      const editingTarget = editing;

      const payload = {
        title: title.trim(),
        body: body.trim(),
        publishDate,
        status,
        category,
        audienceMode: mode,
        audienceTargets: targets,
        audienceTargetKeys,
        audienceSummary,
      };
      const nowIso = new Date().toISOString();
      const tempId = editingTarget ? editingTarget.id : Date.now();
      const optimisticEntry: Announcement = {
        ...(editingTarget ?? {
          id: tempId,
          academicYearId: selectedYearId ?? 1,
          createdBy: currentAdmin?.username || 'admin',
          createdAt: nowIso,
          updatedAt: nowIso,
        }),
        ...payload,
        updatedAt: nowIso,
      };

      const saved = await executeOptimisticMutation<Announcement[], Announcement | null>({
        snapshotPrev: () => optimisticAnnouncements,
        applyOptimistic: () => {
          setOptimisticAnnouncements((prev) =>
            editingTarget
              ? prev.map((a) => (a.id === editingTarget.id ? optimisticEntry : a))
              : [optimisticEntry, ...prev]
          );
          resetForm();
        },
        commit: async () => {
          if (editingTarget) {
            const res = await apiFetch<{ announcement?: Announcement }>(`/api/admin/announcements/${editingTarget.id}`, {
              method: 'PUT',
              body: JSON.stringify(payload),
            });
            return res?.announcement ?? null;
          }
          const res = await apiFetch<{ announcement?: Announcement; id?: number }>('/api/admin/announcements', {
            method: 'POST',
            body: JSON.stringify(payload),
          });
          if (res?.announcement) return res.announcement;
          if (res?.id) return { ...optimisticEntry, id: res.id };
          return null;
        },
        rollback: (prev) => {
          setOptimisticAnnouncements(prev);
        },
      });

      if (saved) {
        setOptimisticAnnouncements((prev) =>
          prev.map((a) => (a.id === tempId || a.id === saved.id ? saved : a))
        );
      }

      if (payload.status === 'published') {
        void emitTargetedBroadcastNotifications({
          title: payload.title,
          body: payload.body,
          category: payload.category,
          targetKeys: audienceTargetKeys,
          audienceSummary,
          actorName: currentAdmin?.fullName || 'إدارة المدرسة',
          channelId: 'public_school',
        });
      }

      setNotice(
        editingTarget
          ? 'تم تحديث الإعلان الموجه بنجاح.'
          : `تم حفظ ونشر التبليغ (${BROADCAST_CATEGORY_LABELS[category]}) — الفئة: ${audienceSummary}`
      );
      onChanged();
    } catch (err: any) {
      setError(err?.message || 'تعذر حفظ الإعلان.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: number) => {
    setError(null);
    try {
      await executeOptimisticMutation({
        snapshotPrev: () => optimisticAnnouncements,
        applyOptimistic: () => {
          setOptimisticAnnouncements((prev) => prev.filter((a) => a.id !== id));
        },
        commit: () => apiFetch(`/api/admin/announcements/${id}`, { method: 'DELETE' }),
        rollback: (prev) => {
          setOptimisticAnnouncements(prev);
        },
      });
      onChanged();
    } catch (err: any) {
      setError(err?.message || 'تعذر حذف الإعلان.');
    }
  };

  return (
    <div className="space-y-6">
      {notice && (
        <div role="status" className="flex items-center gap-2 p-3.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs sm:text-sm font-semibold">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}
      {error && (
        <div role="alert" className="flex items-center gap-2 p-3.5 rounded-lg bg-red-50 border border-red-200 text-red-800 text-xs sm:text-sm font-semibold">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* ===================================================================== */}
      {/* 1) TARGETED ANNOUNCEMENT & BROADCAST COMPOSER                         */}
      {/* ===================================================================== */}
      {canManage && (
        <form
          onSubmit={handleSubmit}
          className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
        >
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div className="flex items-center gap-3">
              <SectionIconBadge icon={Megaphone} tone="blue" />
              <div>
                <h3 className="font-display text-base font-bold text-[#0B1F3A]">
                  {editing ? 'تعديل الإعلان الموجه' : 'إنشاء تبليغ أو إعلان موجه'}
                </h3>
                <p className="text-xs text-slate-500">
                  اختر التصنيف والفئة المستهدفة بدقة (المدرسة كاملة، صف محدد، شعبة محددة، أو عدة صفوف وشعب).
                </p>
              </div>
            </div>
            {editing && (
              <button
                type="button"
                onClick={resetForm}
                className="text-slate-500 hover:text-slate-800 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">تصنيف الإعلان</label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as BroadcastCategory)}
                className="min-h-[42px] w-full px-3 py-2 text-xs font-bold rounded-lg border border-slate-300 bg-white"
              >
                {(Object.entries(BROADCAST_CATEGORY_LABELS) as Array<[BroadcastCategory, string]>).map(
                  ([key, label]) => (
                    <option key={key} value={key}>
                      {label}
                    </option>
                  )
                )}
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">العنوان</label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                required
                placeholder="مثال: جدول امتحانات نصف السنة"
                className="min-h-[42px] w-full px-3 py-2 text-xs sm:text-sm rounded-lg border border-slate-300"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">تاريخ النشر</label>
              <input
                type="date"
                value={publishDate}
                onChange={(e) => setPublishDate(e.target.value)}
                required
                className="min-h-[42px] w-full px-3 py-2 text-xs sm:text-sm rounded-lg border border-slate-300 tabular-nums"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">الحالة</label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as Announcement['status'])}
                className="min-h-[42px] w-full px-3 py-2 text-xs font-bold rounded-lg border border-slate-300 bg-white"
              >
                <option value="published">منشور للطلاب</option>
                <option value="draft">مسودة</option>
                <option value="archived">مؤرشف</option>
              </select>
            </div>
          </div>

          {/* Multi-Audience Target Selector */}
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-3">
            <p className="text-xs font-bold text-[#0B1F3A]">تحديد الفئة المستهدفة:</p>
            <div className="flex flex-wrap gap-2">
              {(
                [
                  { id: 'all', label: 'جميع طلبة المدرسة' },
                  { id: 'class', label: 'صف دراسي محدد (كل الشعب)' },
                  { id: 'section', label: 'شعبة محددة في صف' },
                  { id: 'multi', label: 'عدة صفوف أو شعب مخصصة' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setAudienceMode(opt.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold border cursor-pointer ${
                    audienceMode === opt.id
                      ? 'bg-[#0B1F3A] text-white border-[#0B1F3A]'
                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {(audienceMode === 'class' || audienceMode === 'section') && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">اختر الصف</label>
                  <select
                    value={singleClassId}
                    onChange={(e) => setSingleClassId(e.target.value)}
                    className="min-h-[40px] w-full px-3 py-2 text-xs font-bold rounded-lg border border-slate-300 bg-white"
                  >
                    {classes.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>

                {audienceMode === 'section' && (
                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 mb-1">اختر الشعبة</label>
                    <select
                      value={singleSectionId}
                      onChange={(e) => setSingleSectionId(e.target.value)}
                      className="min-h-[40px] w-full px-3 py-2 text-xs font-bold rounded-lg border border-slate-300 bg-white"
                    >
                      {formClassSections.map((s) => (
                        <option key={s.id} value={s.id}>
                          شعبة {s.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>
            )}

            {audienceMode === 'multi' && (
              <div className="space-y-2 pt-1">
                <p className="text-[11px] text-slate-600">
                  اختر صفاً كاملاً أو شعباً محددة من القائمة أدناه:
                </p>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                  {classes.map((cls) => {
                    const clsSecs = sections.filter((s) => s.classId === cls.id);
                    const wholeClassChecked = multiTargets.some(
                      (t) => t.classId === cls.id && (t.sectionId === null || t.sectionId === undefined)
                    );
                    return (
                      <div key={cls.id} className="bg-white border border-slate-200 rounded-lg p-2.5 space-y-1.5">
                        <label className="flex items-center gap-2 text-xs font-bold text-[#0B1F3A] cursor-pointer">
                          <input
                            type="checkbox"
                            checked={wholeClassChecked}
                            onChange={() =>
                              toggleMultiTarget({
                                classId: cls.id,
                                className: cls.name,
                                sectionId: null,
                                sectionName: null,
                              })
                            }
                          />
                          <span>{cls.name} (كافة الشعب)</span>
                        </label>
                        {!wholeClassChecked && clsSecs.length > 0 && (
                          <div className="flex flex-wrap gap-2 pr-5">
                            {clsSecs.map((sec) => {
                              const checked = multiTargets.some(
                                (t) => t.classId === cls.id && t.sectionId === sec.id
                              );
                              return (
                                <label
                                  key={sec.id}
                                  className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-700 cursor-pointer"
                                >
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={() =>
                                      toggleMultiTarget({
                                        classId: cls.id,
                                        className: cls.name,
                                        sectionId: sec.id,
                                        sectionName: sec.name,
                                      })
                                    }
                                  />
                                  <span>شعبة {sec.name}</span>
                                </label>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">نص الإعلان أو التبليغ</label>
            <textarea
              rows={3}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              required
              placeholder="اكتب التفاصيل الكاملة للطلبة المستهدفين..."
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300"
            />
          </div>

          <button
            type="submit"
            disabled={saving}
            className="min-h-[44px] inline-flex items-center gap-2 px-5 py-2.5 bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white text-xs font-bold rounded-lg cursor-pointer disabled:opacity-50"
          >
            <Plus className="w-4 h-4 text-[#C59B27]" />
            <span>{saving ? 'جاري الحفظ...' : editing ? 'تحديث الإعلان' : 'نشر وإشعار المستهدفين'}</span>
          </button>
        </form>
      )}

      {/* ===================================================================== */}
      {/* 2) ANNOUNCEMENTS LIST                                                 */}
      {/* ===================================================================== */}
      <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100">
        {optimisticAnnouncements.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">لا توجد إعلانات مسجلة.</div>
        ) : (
          optimisticAnnouncements.map((a) => (
            <div key={a.id} className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 tabular-nums">
                  <span className="font-bold text-[#1E4E8C]">{STATUS_AR[a.status]}</span>
                  {a.category && (
                    <>
                      <span>·</span>
                      <span className="font-bold text-[#0B1F3A]">
                        {BROADCAST_CATEGORY_LABELS[a.category] || a.category}
                      </span>
                    </>
                  )}
                  <span>·</span>
                  <span className="text-slate-600 font-semibold">
                    {a.audienceSummary || 'جميع طلبة المدرسة'}
                  </span>
                  <span>·</span>
                  <span>{a.publishDate}</span>
                </div>
                <h4 className="font-display font-bold text-base text-[#0B1F3A]">{a.title}</h4>
                <p className="text-sm text-slate-700 whitespace-pre-line">{a.body}</p>
              </div>
              {canManage && (
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => startEdit(a)}
                    aria-label={`تعديل ${a.title}`}
                    className="p-2 text-slate-600 hover:bg-slate-100 rounded-lg cursor-pointer"
                  >
                    <Pencil className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDelete(a.id)}
                    aria-label={`حذف ${a.title}`}
                    className="p-2 text-red-600 hover:bg-red-50 rounded-lg cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              )}
            </div>
          ))
        )}
      </div>

      {/* ===================================================================== */}
      {/* 3) MANUAL PUBLISH LINK & ANNOUNCEMENT GENERATOR                       */}
      {/* ===================================================================== */}
      {canManage && (
        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <div className="flex items-center gap-3">
              <SectionIconBadge icon={Link2} tone="gold" />
              <div>
                <h3 className="font-display text-base font-bold text-[#0B1F3A]">
                  مولد الإعلان ورابط النشرة الخاص (يدوياً)
                </h3>
                <p className="text-xs text-slate-500">
                  يفحص الدرجات <strong>المنشورة فقط</strong> في النطاق المحدد ويولد رابطاً مباشراً وصيغة إعلان جاهزة للمشاركة.
                </p>
              </div>
            </div>
          </div>

          <form onSubmit={handleGeneratePublishLink} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">الصف الدراسي</label>
                <select
                  value={genClassId}
                  onChange={(e) => {
                    setGenClassId(e.target.value);
                    setGenSectionId('all');
                    setGenSubjectIds([]);
                  }}
                  className="min-h-[44px] w-full px-3 py-2 text-sm rounded-lg border border-slate-300 bg-white"
                >
                  {classes.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">الشعبة</label>
                <select
                  value={genSectionId}
                  onChange={(e) => setGenSectionId(e.target.value)}
                  className="min-h-[44px] w-full px-3 py-2 text-sm rounded-lg border border-slate-300 bg-white"
                >
                  <option value="all">جميع الشعب</option>
                  {classSections.map((s) => (
                    <option key={s.id} value={s.id}>
                      شعبة {s.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  عنوان مخصص للإعلان (اختياري)
                </label>
                <input
                  type="text"
                  value={genCustomTitle}
                  onChange={(e) => setGenCustomTitle(e.target.value)}
                  placeholder="يُولّد تلقائياً إذا تُرك فارغاً..."
                  className="min-h-[44px] w-full px-3 py-2 text-sm rounded-lg border border-slate-300"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-2">
                <p className="text-xs font-bold text-[#0B1F3A]">الامتحانات المشمولة في النشرة:</p>
                <div className="flex flex-wrap gap-2">
                  {exams.map((ex) => {
                    const checked = genExamIds.includes(ex.id);
                    return (
                      <label
                        key={ex.id}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded border text-xs font-semibold cursor-pointer ${
                          checked
                            ? 'bg-[#0B1F3A] text-white border-[#0B1F3A]'
                            : 'bg-white text-slate-700 border-slate-300'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            if (e.target.checked) {
                              setGenExamIds((prev) => [...prev, ex.id]);
                            } else {
                              setGenExamIds((prev) => prev.filter((id) => id !== ex.id));
                            }
                          }}
                          className="sr-only"
                        />
                        <span>{ex.name}</span>
                      </label>
                    );
                  })}
                </div>
              </div>

              <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-2">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-bold text-[#0B1F3A]">
                    المواد المنشورة (اترك الكل غير محدد لتضمين كل مادة منشورة):
                  </p>
                  {genSubjectIds.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setGenSubjectIds([])}
                      className="text-[11px] font-bold text-[#1E4E8C] hover:underline cursor-pointer"
                    >
                      كل المواد المنشورة
                    </button>
                  )}
                </div>
                <div className="flex flex-wrap gap-2">
                  {classSubjects.map((sub) => {
                    const checked = genSubjectIds.includes(sub.id);
                    return (
                      <label
                        key={sub.id}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded border text-xs font-semibold cursor-pointer ${
                          checked
                            ? 'bg-[#1E4E8C] text-white border-[#1E4E8C]'
                            : 'bg-white text-slate-700 border-slate-300'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            if (e.target.checked) {
                              setGenSubjectIds((prev) => [...prev, sub.id]);
                            } else {
                              setGenSubjectIds((prev) => prev.filter((id) => id !== sub.id));
                            }
                          }}
                          className="sr-only"
                        />
                        <span>{sub.name}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={genCreateAnn}
                  onChange={(e) => setGenCreateAnn(e.target.checked)}
                />
                <span>نشر هذا النص تلقائياً كإعلان عام في البوابة عند التوليد</span>
              </label>

              <button
                type="submit"
                disabled={generatingLink}
                className="min-h-[44px] inline-flex items-center gap-2 px-5 py-2.5 bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white text-xs font-bold rounded-lg cursor-pointer disabled:opacity-50"
              >
                <Link2 className="w-4 h-4 text-[#C59B27]" />
                <span>{generatingLink ? 'جاري الفحص والتوليد...' : 'توليد الرابط وصياغة الإعلان'}</span>
              </button>
            </div>
          </form>

          {generatedOutput && (
            <div className="bg-[#0B1F3A] text-white border border-[#C59B27] rounded-xl p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="text-xs font-bold text-[#C59B27]">
                    النشرة جاهزة ({generatedOutput.publishedStudentsCount} طالب —{' '}
                    {generatedOutput.publishedSubjects.join('، ')})
                  </span>
                  <h4 className="font-display font-bold text-sm mt-0.5">{generatedOutput.title}</h4>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => copyText('gen-link', buildShareUrl(generatedOutput.link.slug))}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#C59B27] text-[#0B1F3A] text-xs font-extrabold rounded-md cursor-pointer"
                  >
                    {copiedId === 'gen-link' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copiedId === 'gen-link' ? 'تم نسخ الرابط' : 'نسخ الرابط'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      copyText(
                        'gen-text',
                        `${generatedOutput.title}\n\n${generatedOutput.announcementBody}\n\nالرابط المباشر:\n${buildShareUrl(generatedOutput.link.slug)}`
                      )
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white/10 hover:bg-white/20 text-white text-xs font-bold rounded-md cursor-pointer"
                  >
                    {copiedId === 'gen-text' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copiedId === 'gen-text' ? 'تم نسخ النص' : 'نسخ نص الإعلان والرابط'}</span>
                  </button>
                </div>
              </div>
              <p dir="ltr" className="font-mono text-xs text-amber-200 break-all text-right">
                {buildShareUrl(generatedOutput.link.slug)}
              </p>
              <p className="text-xs text-slate-200 whitespace-pre-line leading-relaxed bg-white/5 p-3 rounded-lg">
                {generatedOutput.announcementBody}
              </p>
            </div>
          )}

          {publishLinks.length > 0 && (
            <div className="border-t border-slate-100 pt-3 space-y-2">
              <p className="text-xs font-bold text-slate-600">
                الروابط النشطة المنشورة ({publishLinks.length}):
              </p>
              <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg max-h-60 overflow-y-auto">
                {publishLinks.map((lnk) => (
                  <div
                    key={lnk.id}
                    className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="font-bold text-[#0B1F3A]">{lnk.title}</p>
                      <p dir="ltr" className="font-mono text-[11px] text-slate-500 break-all text-right">
                        {buildShareUrl(lnk.slug)}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => copyText(`lnk-${lnk.id}`, buildShareUrl(lnk.slug))}
                        className="inline-flex items-center gap-1 px-2.5 py-1 bg-slate-100 hover:bg-slate-200 rounded font-bold text-[#0B1F3A] cursor-pointer"
                      >
                        {copiedId === `lnk-${lnk.id}` ? (
                          <Check className="w-3.5 h-3.5 text-emerald-700" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                        <span>نسخ</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeletePublishLink(lnk.id)}
                        aria-label={`حذف رابط ${lnk.title}`}
                        className="p-1.5 text-red-600 hover:bg-red-50 rounded cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
