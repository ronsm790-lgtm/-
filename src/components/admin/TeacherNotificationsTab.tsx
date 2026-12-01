import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { Bell, CheckCircle2, Send, Trash2 } from 'lucide-react';
import {
  deleteTeacherChannelNotification,
  listTeacherChannelNotifications,
  sendTeacherChannelNotification,
} from '../../lib/superAppService.ts';
import type {
  AdminUser,
  SchoolClass,
  Section,
  Subject,
  TeacherChannelNotification,
} from '../../types/school.ts';
import { SectionIconBadge } from './SectionIconBadge.tsx';

interface TeacherNotificationsTabProps {
  admin: AdminUser;
  classes: SchoolClass[];
  sections: Section[];
  subjects: Subject[];
  selectedYearId: number | null;
}

export function TeacherNotificationsTab({
  admin,
  classes,
  sections,
  subjects,
  selectedYearId,
}: TeacherNotificationsTabProps) {
  const isTeacher = admin.role === 'teacher';
  const assignments = admin.assignments ?? [];

  const allowedChannels = useMemo(() => {
    if (!isTeacher) {
      return classes.map((c) => ({
        key: `${c.id}:all`,
        classId: c.id,
        className: c.name,
        sectionId: null as number | null,
        sectionName: null as string | null,
        subjectId: null as number | null,
        subjectName: null as string | null,
        label: `${c.name} — كافة الشعب والمواد`,
      }));
    }

    return assignments.map((a, idx) => {
      const clsName = a.className || classes.find((c) => c.id === a.classId)?.name || 'صف';
      const secName =
        a.sectionId === null
          ? null
          : a.sectionName || sections.find((s) => s.id === a.sectionId)?.name || '';
      const subName = a.subjectName || subjects.find((s) => s.id === a.subjectId)?.name || '';
      return {
        key: `${a.classId}:${a.sectionId ?? 'all'}:${a.subjectId}:${idx}`,
        classId: a.classId,
        className: clsName,
        sectionId: a.sectionId,
        sectionName: secName,
        subjectId: a.subjectId,
        subjectName: subName,
        label: `${subName} · ${clsName} (${secName ? `شعبة ${secName}` : 'كل الشعب'})`,
      };
    });
  }, [assignments, classes, isTeacher, sections, subjects]);

  const [selectedChannelKey, setSelectedChannelKey] = useState(allowedChannels[0]?.key || '');
  const [selectedSectionOverride, setSelectedSectionOverride] = useState<string>('all');
  const [selectedSubjectOverride, setSelectedSubjectOverride] = useState<string>('');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [sending, setSending] = useState(false);
  const [notices, setNotices] = useState<TeacherChannelNotification[]>([]);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!selectedChannelKey && allowedChannels[0]) {
      setSelectedChannelKey(allowedChannels[0].key);
    }
  }, [allowedChannels, selectedChannelKey]);

  const loadNotices = useCallback(async () => {
    const list = await listTeacherChannelNotifications(
      isTeacher ? { senderUsername: admin.username } : undefined
    );
    setNotices(list);
  }, [admin.username, isTeacher]);

  useEffect(() => {
    void loadNotices();
  }, [loadNotices]);

  const activeChannel =
    allowedChannels.find((c) => c.key === selectedChannelKey) ?? allowedChannels[0] ?? null;

  const handleSend = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setMessage(null);
    if (!activeChannel) {
      setError('لا توجد قناة صفية مسندة لإرسال التبليغ إليها.');
      return;
    }

    const effectiveSectionId = isTeacher
      ? activeChannel.sectionId
      : selectedSectionOverride === 'all'
        ? null
        : Number(selectedSectionOverride);
    const effectiveSectionName =
      effectiveSectionId === null
        ? null
        : sections.find((s) => s.id === effectiveSectionId)?.name || activeChannel.sectionName;

    const effectiveSubjectId = isTeacher
      ? activeChannel.subjectId
      : selectedSubjectOverride
        ? Number(selectedSubjectOverride)
        : null;
    const effectiveSubjectName =
      effectiveSubjectId === null
        ? null
        : subjects.find((s) => s.id === effectiveSubjectId)?.name || activeChannel.subjectName;

    setSending(true);
    try {
      await sendTeacherChannelNotification({
        sender: admin,
        academicYearId: selectedYearId || 1,
        classId: activeChannel.classId,
        className: activeChannel.className,
        sectionId: effectiveSectionId,
        sectionName: effectiveSectionName,
        subjectId: effectiveSubjectId,
        subjectName: effectiveSubjectName,
        title,
        body,
      });
      setTitle('');
      setBody('');
      setMessage('تم إرسال التبليغ إلى قناة الطلبة بنجاح وسيظهر في تطبيقاتهم.');
      await loadNotices();
    } catch (err: any) {
      setError(err?.message || 'تعذر إرسال التبليغ.');
    } finally {
      setSending(false);
    }
  };

  const handleDelete = async (id: string) => {
    await deleteTeacherChannelNotification(id);
    await loadNotices();
  };

  return (
    <div className="space-y-5">
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex items-center gap-3 border-b border-slate-100 pb-3">
          <SectionIconBadge icon={Bell} tone="blue" />
          <div>
            <h2 className="font-display text-base sm:text-lg font-extrabold text-[#0B1F3A]">
              {isTeacher ? 'إرسال التبليغات لقنواتي الدراسية' : 'تبليغات الصفوف والشعب'}
            </h2>
            <p className="text-xs text-slate-500">
              {isTeacher
                ? 'يمكنك توجيه التبليغات والواجبات للطلبة ضمن الصفوف والشعب والمواد المسندة لك فقط.'
                : 'توجيه تبليغات مباشرة تصل إلى هواتف الطلبة في الصفوف والشعب المختارة.'}
            </p>
          </div>
        </div>

        {allowedChannels.length === 0 ? (
          <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs sm:text-sm">
            لا توجد صفوف أو مواد مسندة لحسابك حالياً. يرجى مراجعة إدارة المدرسة.
          </div>
        ) : (
          <form onSubmit={handleSend} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="channel-select"
                  className="block text-xs font-bold text-slate-700 mb-1"
                >
                  {isTeacher ? 'القناة (المادة / الصف / الشعبة)' : 'الصف الدراسي'}
                </label>
                <select
                  id="channel-select"
                  value={selectedChannelKey}
                  onChange={(e) => {
                    setSelectedChannelKey(e.target.value);
                    setSelectedSectionOverride('all');
                    setSelectedSubjectOverride('');
                  }}
                  className="min-h-[42px] w-full px-3 py-2 text-xs sm:text-sm font-bold rounded-lg border border-slate-300 bg-white"
                >
                  {allowedChannels.map((c) => (
                    <option key={c.key} value={c.key}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </div>

              {!isTeacher && activeChannel && (
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">الشعبة</label>
                    <select
                      value={selectedSectionOverride}
                      onChange={(e) => setSelectedSectionOverride(e.target.value)}
                      className="min-h-[42px] w-full px-3 py-2 text-xs font-bold rounded-lg border border-slate-300 bg-white"
                    >
                      <option value="all">كل الشعب</option>
                      {sections
                        .filter((s) => s.classId === activeChannel.classId)
                        .map((s) => (
                          <option key={s.id} value={s.id}>
                            شعبة {s.name}
                          </option>
                        ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">المادة</label>
                    <select
                      value={selectedSubjectOverride}
                      onChange={(e) => setSelectedSubjectOverride(e.target.value)}
                      className="min-h-[42px] w-full px-3 py-2 text-xs font-bold rounded-lg border border-slate-300 bg-white"
                    >
                      <option value="">تبليغ إداري عام</option>
                      {subjects
                        .filter((s) => s.classId === null || s.classId === activeChannel.classId)
                        .map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name}
                          </option>
                        ))}
                    </select>
                  </div>
                </div>
              )}
            </div>

            <div>
              <label htmlFor="notif-title" className="block text-xs font-bold text-slate-700 mb-1">
                عنوان التبليغ
              </label>
              <input
                id="notif-title"
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="مثال: موعد امتحان الفصل الأول أو مراجعة المادة"
                required
                className="min-h-[42px] w-full px-3 py-2 text-sm rounded-lg border border-slate-300"
              />
            </div>

            <div>
              <label htmlFor="notif-body" className="block text-xs font-bold text-slate-700 mb-1">
                نص التبليغ للطلبة
              </label>
              <textarea
                id="notif-body"
                rows={3}
                value={body}
                onChange={(e) => setBody(e.target.value)}
                placeholder="اكتب تفاصيل التبليغ الموجه للطلبة..."
                required
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300"
              />
            </div>

            {message && (
              <div className="flex items-center gap-2 p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs font-bold">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>{message}</span>
              </div>
            )}

            {error && (
              <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-800 text-xs font-bold">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={sending}
              className="min-h-[42px] inline-flex items-center gap-2 px-5 py-2 bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white text-xs sm:text-sm font-bold rounded-lg cursor-pointer disabled:opacity-50"
            >
              <Send className="w-4 h-4 text-[#C59B27]" />
              <span>{sending ? 'جاري النشر...' : 'نشر التبليغ للقناة'}</span>
            </button>
          </form>
        )}
      </div>

      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
        <h3 className="font-display text-sm sm:text-base font-extrabold text-[#0B1F3A]">
          سجل التبليغات المرسلة ({notices.length})
        </h3>
        {notices.length === 0 ? (
          <p className="text-xs text-slate-500 py-4 text-center">لا توجد تبليغات مرسلة بعد.</p>
        ) : (
          <div className="space-y-2.5">
            {notices.map((n) => (
              <div
                key={n.id}
                className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 flex items-start justify-between gap-3"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-bold text-sm text-[#0B1F3A]">{n.title}</span>
                    <span className="text-[11px] font-bold px-2 py-0.5 rounded bg-blue-50 text-[#1E4E8C] border border-blue-200">
                      {n.subjectName || 'عام'} · {n.className}{' '}
                      {n.sectionName ? `(شعبة ${n.sectionName})` : '(كل الشعب)'}
                    </span>
                  </div>
                  <p className="text-xs text-slate-700 leading-relaxed whitespace-pre-line">
                    {n.body}
                  </p>
                  <p className="text-[11px] text-slate-400">
                    بواسطة: {n.senderName} ·{' '}
                    <span dir="ltr" className="font-mono">
                      {n.createdAt.slice(0, 16).replace('T', ' ')}
                    </span>
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void handleDelete(n.id)}
                  aria-label={`حذف التبليغ ${n.title}`}
                  className="p-1.5 text-red-600 hover:bg-red-50 rounded-md cursor-pointer shrink-0"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
