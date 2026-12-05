import { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Clock, MessageCircleQuestion, Search, Send } from 'lucide-react';
import {
  replyToSupportInquiry,
  subscribeToSupportInquiries,
} from '../../lib/superAppService.ts';
import type { AdminUser, SupportInquiry } from '../../types/school.ts';
import { SectionIconBadge } from './SectionIconBadge.tsx';

interface SupportInquiriesTabProps {
  currentAdmin: AdminUser;
  onOpenCountChanged?: (count: number) => void;
}

export function SupportInquiriesTab({
  currentAdmin,
  onOpenCountChanged,
}: SupportInquiriesTabProps) {
  const [inquiries, setInquiries] = useState<SupportInquiry[]>([]);
  const [filter, setFilter] = useState<'open' | 'answered' | 'all'>('open');
  const [searchTerm, setSearchTerm] = useState('');
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});
  const [sendingId, setSendingId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    const unsub = subscribeToSupportInquiries((list) => {
      setInquiries(list);
      onOpenCountChanged?.(list.filter((i) => i.status === 'open').length);
    });
    return () => unsub();
  }, [onOpenCountChanged]);

  const counts = useMemo(() => {
    const open = inquiries.filter((i) => i.status === 'open').length;
    const answered = inquiries.filter((i) => i.status === 'answered').length;
    return { total: inquiries.length, open, answered };
  }, [inquiries]);

  const filtered = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return inquiries.filter((inq) => {
      if (filter !== 'all' && inq.status !== filter) return false;
      if (!q) return true;
      const hay = `${inq.senderName} ${inq.senderNationalId || ''} ${inq.question} ${inq.senderClassName || ''}`.toLowerCase();
      return hay.includes(q);
    });
  }, [filter, inquiries, searchTerm]);

  const handleSendReply = async (inq: SupportInquiry) => {
    const text = (replyDrafts[inq.id] ?? '').trim();
    if (!text) return;
    setSendingId(inq.id);
    setNotice(null);
    try {
      await replyToSupportInquiry({
        inquiry: inq,
        adminReply: text,
        reviewerUsername: currentAdmin.fullName || currentAdmin.username,
      });
      setReplyDrafts((prev) => ({ ...prev, [inq.id]: '' }));
      setNotice(`تم إرسال رد الإدارة إلى (${inq.senderName}) وإشعاره بنجاح.`);
    } finally {
      setSendingId(null);
    }
  };

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
        <div className="flex items-center gap-3">
          <SectionIconBadge icon={MessageCircleQuestion} tone="blue" />
          <div>
            <h3 className="font-display text-base font-bold text-[#0B1F3A]">
              صندوق استفسارات البوت والإدارة ({counts.total})
            </h3>
            <p className="text-xs text-slate-500">
              الاستفسارات المحولة من المساعد الذكي للرد المباشر وإرسال الإشعار التلقائي لصاحب الطلب.
            </p>
          </div>
        </div>
      </div>

      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: 'open', label: 'بانتظار الرد', count: counts.open },
              { id: 'answered', label: 'تم الرد', count: counts.answered },
              { id: 'all', label: 'الكل', count: counts.total },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setFilter(t.id)}
              className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-bold border cursor-pointer tabular-nums ${
                filter === t.id
                  ? 'bg-[#0B1F3A] text-white border-[#0B1F3A]'
                  : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
              }`}
            >
              {t.label} ({t.count})
            </button>
          ))}
        </div>

        <div className="relative w-full md:w-64">
          <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="بحث باسم المرسل أو النص..."
            className="w-full pr-9 pl-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1E4E8C]"
          />
        </div>
      </div>

      {notice && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-900 rounded-lg text-xs font-semibold flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {filtered.length === 0 ? (
        <div className="py-10 text-center bg-slate-50 border border-dashed border-slate-200 rounded-xl text-xs text-slate-500">
          لا توجد استفسارات ضمن هذا القسم حالياً.
        </div>
      ) : (
        <div className="space-y-3">
          {filtered.map((inq) => (
            <div
              key={inq.id}
              className={`border rounded-xl p-4 space-y-3 ${
                inq.status === 'open'
                  ? 'bg-[#FFFDF6] border-amber-200'
                  : 'bg-slate-50/70 border-slate-200'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-bold text-sm text-[#0B1F3A]">{inq.senderName}</span>
                  <span className="text-slate-500">
                    ({inq.senderRole === 'student' ? 'طالب' : inq.senderRole === 'teacher' ? 'مدرس' : 'زائر / ولي أمر'})
                  </span>
                  {inq.senderClassName && (
                    <span className="text-[#1E4E8C] font-semibold">
                      {inq.senderClassName} {inq.senderSectionName ? `— شعبة ${inq.senderSectionName}` : ''}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2 text-[11px] font-bold">
                  <span className="text-slate-400 tabular-nums">
                    {new Date(inq.createdAt || Date.now()).toLocaleString('ar-IQ', {
                      month: 'short',
                      day: 'numeric',
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </span>
                  <span
                    className={
                      inq.status === 'open'
                        ? 'text-amber-700 inline-flex items-center gap-1'
                        : 'text-emerald-700 inline-flex items-center gap-1'
                    }
                  >
                    {inq.status === 'open' ? (
                      <>
                        <Clock className="w-3.5 h-3.5" />
                        بانتظار الرد
                      </>
                    ) : (
                      <>
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        تم الرد
                      </>
                    )}
                  </span>
                </div>
              </div>

              <div className="bg-white border border-slate-200 rounded-lg p-3 text-xs text-slate-800 leading-relaxed">
                {inq.question}
              </div>

              {inq.adminReply ? (
                <div className="bg-emerald-50 border border-emerald-200 rounded-lg p-3 text-xs text-emerald-950 space-y-1">
                  <p className="font-bold">
                    رد الإدارة ({inq.repliedBy || 'الإدارة'}):
                  </p>
                  <p>{inq.adminReply}</p>
                </div>
              ) : (
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    value={replyDrafts[inq.id] ?? ''}
                    onChange={(e) =>
                      setReplyDrafts((prev) => ({ ...prev, [inq.id]: e.target.value }))
                    }
                    placeholder="اكتب رد الإدارة هنا (يُرسل تلقائياً كإشعار للطالب)..."
                    className="min-h-[40px] flex-1 px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                  />
                  <button
                    type="button"
                    disabled={sendingId === inq.id || !(replyDrafts[inq.id] ?? '').trim()}
                    onClick={() => void handleSendReply(inq)}
                    className="min-h-[40px] inline-flex items-center justify-center gap-1.5 px-4 py-2 bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white text-xs font-bold rounded-lg cursor-pointer disabled:opacity-50"
                  >
                    <Send className="w-3.5 h-3.5 text-[#C59B27]" />
                    <span>{sendingId === inq.id ? 'جاري الإرسال...' : 'إرسال الرد'}</span>
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
