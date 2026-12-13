import { useEffect, useState, type FormEvent } from 'react';
import {
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  MessageCircleQuestion,
  Send,
  X,
} from 'lucide-react';
import {
  classifySchoolInquiry,
  type SchoolInquiryLiveContext,
} from '../lib/notificationRules.ts';
import {
  submitSupportInquiry,
  subscribeToSupportInquiries,
} from '../lib/superAppService.ts';
import type { SupportInquiry } from '../types/school.ts';

interface SchoolInquiryBotProps {
  context: SchoolInquiryLiveContext;
  senderRole: SupportInquiry['senderRole'];
  senderDefaultName?: string;
  senderNationalId?: string | null;
  senderClassName?: string | null;
  senderSectionName?: string | null;
  mobileAboveNav?: boolean;
  externalOpenSignal?: number;
}

interface ChatMessage {
  id: string;
  role: 'bot' | 'user';
  text: string;
  shouldEscalate?: boolean;
  quickFollowUps?: string[];
}

export function SchoolInquiryBot({
  context,
  senderRole,
  senderDefaultName = '',
  senderNationalId = null,
  senderClassName = null,
  senderSectionName = null,
  mobileAboveNav = false,
  externalOpenSignal = 0,
}: SchoolInquiryBotProps) {
  const [open, setOpen] = useState(false);
  const [inputText, setInputText] = useState('');
  const [messages, setMessages] = useState<ChatMessage[]>(() => {
    const welcome = classifySchoolInquiry('', context);
    return [
      {
        id: 'welcome',
        role: 'bot',
        text: welcome.answer,
        quickFollowUps: welcome.quickFollowUps,
      },
    ];
  });

  // Escalation to Administration form
  const [showEscalateForm, setShowEscalateForm] = useState(false);
  const [escName, setEscName] = useState(senderDefaultName);
  const [escQuestion, setEscQuestion] = useState('');
  const [submittingEsc, setSubmittingEsc] = useState(false);
  const [escSuccess, setEscSuccess] = useState<string | null>(null);
  const [escError, setEscError] = useState<string | null>(null);

  // User's own inquiries & admin replies
  const [myInquiries, setMyInquiries] = useState<SupportInquiry[]>([]);
  const [showMyHistory, setShowMyHistory] = useState(false);

  useEffect(() => {
    if (externalOpenSignal > 0) {
      setOpen(true);
    }
  }, [externalOpenSignal]);

  useEffect(() => {
    if (senderDefaultName && !escName) setEscName(senderDefaultName);
  }, [escName, senderDefaultName]);

  useEffect(() => {
    if (!senderNationalId) return;
    const unsub = subscribeToSupportInquiries((list) => {
      setMyInquiries(list);
    }, senderNationalId);
    return () => unsub();
  }, [senderNationalId]);

  const askBot = (rawQuestion: string) => {
    const clean = rawQuestion.trim();
    if (!clean) return;
    if (clean === 'إرسال استفسار للإدارة') {
      setShowEscalateForm(true);
      setEscError(null);
      setEscSuccess(null);
      return;
    }

    const reply = classifySchoolInquiry(clean, context);
    setMessages((prev) => [
      ...prev,
      { id: `u_${Date.now()}`, role: 'user', text: clean },
      {
        id: `b_${Date.now() + 1}`,
        role: 'bot',
        text: reply.answer,
        shouldEscalate: reply.shouldEscalate,
        quickFollowUps: reply.quickFollowUps,
      },
    ]);
    if (reply.shouldEscalate) {
      setEscQuestion(clean);
      setShowEscalateForm(true);
    }
    setInputText('');
  };

  const handleSubmitChat = (e: FormEvent) => {
    e.preventDefault();
    askBot(inputText);
  };

  const handleEscalateSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setEscError(null);
    setEscSuccess(null);
    if (!escName.trim() || escQuestion.trim().length < 5) {
      setEscError('يرجى كتابة الاسم ونص الاستفسار بوضوح لإرساله إلى إدارة المدرسة.');
      return;
    }
    setSubmittingEsc(true);
    try {
      await submitSupportInquiry({
        senderRole,
        senderName: escName.trim(),
        senderNationalId,
        senderClassName,
        senderSectionName,
        question: escQuestion.trim(),
      });
      setEscQuestion('');
      setEscSuccess('تم إرسال استفسارك لإدارة المدرسة بنجاح؛ سيصلك الرد في الإشعارات وسجل الاستفسارات.');
      setShowEscalateForm(false);
    } catch (err: any) {
      setEscError(err?.message || 'تعذر إرسال الاستفسار حالياً.');
    } finally {
      setSubmittingEsc(false);
    }
  };

  return (
    <>
      {/* Compact Trigger Button */}
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label="المساعد والاستفسار المدرسي"
        className={`fixed left-3 sm:left-4 z-[41] inline-flex items-center gap-2 px-3 sm:px-3.5 py-2 sm:py-2.5 rounded-xl bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white border border-[#C59B27]/60 text-xs font-bold whitespace-nowrap cursor-pointer transition-colors shadow-lg ${
          mobileAboveNav
            ? 'bottom-[calc(8.75rem+env(safe-area-inset-bottom,0px))] lg:bottom-[calc(5.25rem+env(safe-area-inset-bottom,0px))]'
            : 'bottom-[calc(4.75rem+env(safe-area-inset-bottom,0px))] sm:bottom-[124px]'
        }`}
      >
        <Bot className="w-4 h-4 text-[#C59B27] shrink-0" />
        <span>المساعد والاستفسار</span>
      </button>

      {/* Interactive Drawer */}
      {open && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="المساعد الإرشادي للمدرسة"
          className="fixed top-0 inset-x-0 bottom-[calc(4rem+env(safe-area-inset-bottom,0px))] z-50 bg-slate-900/40 flex items-end sm:items-center justify-start p-0 sm:p-4"
          onClick={() => setOpen(false)}
        >
          <div
            className="w-full sm:max-w-md h-full max-h-[85dvh] sm:h-[580px] sm:max-h-full bg-white border border-slate-200 sm:rounded-2xl flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="bg-[#0B1F3A] text-white px-4 py-3 flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-[#16345C] flex items-center justify-center">
                  <Bot className="w-4 h-4 text-[#C59B27]" />
                </div>
                <div>
                  <h3 className="font-display text-sm font-bold">المساعد الإرشادي للمدرسة</h3>
                  <p className="text-[11px] text-slate-300">إجابات فورية وتواصل مباشر مع الإدارة</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="إغلاق المساعد"
                className="w-8 h-8 rounded-lg hover:bg-white/10 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Messages Area */}
            <div className="flex-1 overflow-y-auto p-3.5 space-y-3 bg-slate-50">
              {messages.map((m) => (
                <div
                  key={m.id}
                  className={`flex flex-col ${m.role === 'user' ? 'items-start' : 'items-end'}`}
                >
                  <div
                    className={`max-w-[90%] rounded-xl px-3.5 py-2.5 text-xs leading-relaxed border ${
                      m.role === 'user'
                        ? 'bg-[#0B1F3A] text-white border-[#0B1F3A]'
                        : 'bg-white text-slate-800 border-slate-200'
                    }`}
                  >
                    {m.text}
                  </div>
                  {m.role === 'bot' && m.quickFollowUps && m.quickFollowUps.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 mt-2 justify-end">
                      {m.quickFollowUps.map((q) => (
                        <button
                          key={q}
                          type="button"
                          onClick={() => askBot(q)}
                          className="px-2.5 py-1 rounded-lg bg-white hover:bg-slate-100 border border-slate-200 text-[11px] font-bold text-[#1E4E8C] cursor-pointer"
                        >
                          {q}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              ))}

              {escSuccess && (
                <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs font-semibold flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>{escSuccess}</span>
                </div>
              )}

              {/* Escalation to Admin Form */}
              {showEscalateForm && (
                <form
                  onSubmit={handleEscalateSubmit}
                  className="bg-white border border-amber-200 rounded-xl p-3.5 space-y-2.5"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-[#0B1F3A] flex items-center gap-1.5">
                      <MessageCircleQuestion className="w-4 h-4 text-[#C59B27]" />
                      إرسال الاستفسار لإدارة المدرسة
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowEscalateForm(false)}
                      className="text-[11px] text-slate-500 hover:text-slate-800 cursor-pointer"
                    >
                      إلغاء
                    </button>
                  </div>

                  {escError && (
                    <p className="text-[11px] text-rose-700 font-semibold">{escError}</p>
                  )}

                  <input
                    type="text"
                    required
                    value={escName}
                    onChange={(e) => setEscName(e.target.value)}
                    placeholder="الاسم الثلاثي..."
                    className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg"
                  />
                  <textarea
                    rows={3}
                    required
                    value={escQuestion}
                    onChange={(e) => setEscQuestion(e.target.value)}
                    placeholder="اكتب استفسارك لإدارة المدرسة ليصلك الرد مباشرة..."
                    className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg resize-none"
                  />
                  <button
                    type="submit"
                    disabled={submittingEsc}
                    className="w-full min-h-[38px] inline-flex items-center justify-center gap-1.5 bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white text-xs font-bold rounded-lg cursor-pointer disabled:opacity-50"
                  >
                    <Send className="w-3.5 h-3.5 text-[#C59B27]" />
                    <span>{submittingEsc ? 'جاري الإرسال...' : 'إرسال لإدارة المدرسة'}</span>
                  </button>
                </form>
              )}

              {/* Previous User Inquiries & Admin Replies */}
              {myInquiries.length > 0 && (
                <div className="bg-white border border-slate-200 rounded-xl p-3 space-y-2">
                  <button
                    type="button"
                    onClick={() => setShowMyHistory((v) => !v)}
                    className="w-full flex items-center justify-between text-xs font-bold text-[#0B1F3A] cursor-pointer"
                  >
                    <span>استفساراتي السابقة ({myInquiries.length})</span>
                    {showMyHistory ? (
                      <ChevronUp className="w-4 h-4" />
                    ) : (
                      <ChevronDown className="w-4 h-4" />
                    )}
                  </button>
                  {showMyHistory && (
                    <div className="space-y-2 pt-2 border-t border-slate-100">
                      {myInquiries.map((inq) => (
                        <div key={inq.id} className="text-[11px] space-y-1 bg-slate-50 p-2 rounded-lg">
                          <p className="font-bold text-[#0B1F3A]">{inq.question}</p>
                          {inq.adminReply ? (
                            <p className="text-emerald-800 font-semibold">
                              رد الإدارة: {inq.adminReply}
                            </p>
                          ) : (
                            <p className="text-amber-700">بانتظار رد الإدارة...</p>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Footer Input */}
            <div className="p-3 bg-white border-t border-slate-200 space-y-2 shrink-0">
              <form onSubmit={handleSubmitChat} className="flex items-center gap-2">
                <input
                  type="text"
                  value={inputText}
                  onChange={(e) => setInputText(e.target.value)}
                  placeholder="اسأل عن النتائج، الغياب، التبليغات، الاستفسارات..."
                  className="flex-1 min-h-[40px] px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1E4E8C]"
                />
                <button
                  type="submit"
                  disabled={!inputText.trim()}
                  className="min-h-[40px] px-3.5 py-2 bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white text-xs font-bold rounded-lg cursor-pointer disabled:opacity-50"
                >
                  إرسال
                </button>
              </form>
              {!showEscalateForm && (
                <button
                  type="button"
                  onClick={() => {
                    setShowEscalateForm(true);
                    setEscError(null);
                  }}
                  className="w-full py-1.5 text-[11px] font-bold text-[#1E4E8C] hover:text-[#0B1F3A] cursor-pointer text-center"
                >
                  أو أرسل استفساراً مباشراً لإدارة المدرسة
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
