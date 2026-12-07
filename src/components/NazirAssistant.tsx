import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Award,
  ChevronLeft,
  EyeOff,
  Loader2,
  Minimize2,
  Send,
  Sparkles,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  askNazirAssistant,
  buildDeterministicOfflineFallbackReply,
  type NazirChatTurn,
} from '../lib/nazirClientService.ts';
import {
  getNazirPageGuidance,
  isNazirAllowedRole,
  sanitizeNazirContext,
  type NazirAllowedRole,
} from '../lib/nazirRules.ts';
import { NazirRobotAvatar, type NazirRobotMood } from './NazirRobotAvatar.tsx';

export type NazirVisibilityMode = 'open' | 'roaming' | 'minimized' | 'hidden';

export interface NazirNavigationAction {
  label: string;
  target: string;
  subTarget?: string;
}

interface NazirAssistantProps {
  role: NazirAllowedRole | 'parent' | 'guest';
  identityKey?: string;
  schoolName: string;
  academicYear: string;
  activeTab: string;
  subTab?: string;
  mobileAboveNav?: boolean;
  alwaysAboveBottomBar?: boolean;
  contextPayload: Parameters<typeof sanitizeNazirContext>[0];
  quickActions?: NazirNavigationAction[];
  onNavigate?: (target: string, subTarget?: string) => void;
}

export const NazirAssistant: React.FC<NazirAssistantProps> = ({
  role,
  identityKey,
  schoolName,
  academicYear,
  activeTab,
  subTab,
  mobileAboveNav = true,
  alwaysAboveBottomBar = false,
  contextPayload,
  quickActions = [],
  onNavigate,
}) => {
  const allowed = isNazirAllowedRole(role);

  const [mode, setMode] = useState<NazirVisibilityMode>(() =>
    activeTab === 'home' || activeTab === 'inquiries' ? 'minimized' : 'roaming'
  );

  useEffect(() => {
    if ((activeTab === 'home' || activeTab === 'inquiries') && mode === 'open') {
      setMode('minimized');
    }
  }, [activeTab, mode]);
  const [mood, setMood] = useState<NazirRobotMood>('wave');
  const [pointDir, setPointDir] = useState<'left' | 'right' | 'up'>('left');
  const [bubbleText, setBubbleText] = useState<string | null>(null);

  // Free-roaming drag state
  const [customPos, setCustomPos] = useState<{ x: number; y: number } | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const dragStartRef = useRef<{ clientX: number; clientY: number; startX: number; startY: number }>({
    clientX: 0,
    clientY: 0,
    startX: 0,
    startY: 0,
  });

  const [question, setQuestion] = useState('');
  const [sending, setSending] = useState(false);
  const [aiUnavailableMsg, setAiUnavailableMsg] = useState<string | null>(null);
  const [messages, setMessages] = useState<NazirChatTurn[]>([]);
  const [soundEnabled, setSoundEnabled] = useState(true);

  const chatEndRef = useRef<HTMLDivElement | null>(null);

  const safeRole: NazirAllowedRole = allowed ? role : 'student';
  const isAdminOrSupervisor = safeRole === 'owner' || safeRole === 'supervisor';
  const isTeacher = safeRole === 'teacher';
  const isStudent = safeRole === 'student';

  const guidance = useMemo(
    () =>
      getNazirPageGuidance({
        role: safeRole,
        activeTab,
        subTab,
      }),
    [safeRole, activeTab, subTab]
  );

  const sanitizedContext = useMemo(
    () => (allowed ? sanitizeNazirContext(contextPayload) : null),
    [allowed, contextPayload]
  );

  const exemptionAnalysis = isStudent ? sanitizedContext?.student?.exemptionAnalysis ?? null : null;

  // Initialize role-based greeting
  useEffect(() => {
    if (!allowed) return;
    const greeting = isStudent
      ? `هلا بيك ${sanitizedContext?.student?.fullName || ''} 👋 أني «نظير»، مساعدك الأكاديمي في ${schoolName}. أكدر أحسب لك بدقة السعي السنوي طبقاً لمعادلة وزارة التربية (سعي الفصل الأول + نصف السنة + سعي الفصل الثاني / 3) ومعرفة متطلبات الإعفاء الفردي (≥ 90) والعام (معدل ≥ 75 دون أي مادة أقل من 75).`
      : isTeacher
        ? `أهلاً أستاذ ${sanitizedContext?.teacher?.fullName || ''} 👋 أني «نظير». أساعدك بمراجعة صفوفك المخصّصة، جدولك، طلابك، والاستفسارات.`
        : `مرحباً ${sanitizedContext?.admin?.fullName || 'بالإدارة'} 👋 أني «نظير»، مساعدك الإداري الرسمي في ${schoolName}. أقدّم لك ملخص النظام، إحصائيات الطلبة، تنبيهات التدقيق، والتقارير بدقة تامة.`;

    setMessages((prev) => (prev.length === 0 ? [{ role: 'assistant', text: greeting }] : prev));
  }, [allowed, isStudent, isTeacher, schoolName, sanitizedContext]);

  // Free-roaming movement across viewport
  useEffect(() => {
    if (!allowed || mode !== 'roaming' || customPos !== null) return;

    const glideInterval = window.setInterval(() => {
      if (typeof window === 'undefined') return;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const randomX = Math.floor(Math.random() * (vw - 120)) + 20;
      const randomY = Math.floor(Math.random() * (vh - 220)) + 80;
      setCustomPos({ x: randomX, y: randomY });
      setMood('jump');
      window.setTimeout(() => setMood('idle'), 1200);
    }, 26000);

    return () => window.clearInterval(glideInterval);
  }, [allowed, mode, customPos]);

  useEffect(() => {
    if (allowed && mode === 'roaming' && customPos === null) {
      setBubbleText(guidance.contextualTip);
      const hideTimer = window.setTimeout(() => setBubbleText(null), 6000);
      return () => window.clearTimeout(hideTimer);
    }
  }, [allowed, mode, guidance, customPos]);

  useEffect(() => {
    if (mode === 'open') {
      chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, mode, sending]);

  const speakText = (text: string) => {
    if (!soundEnabled || typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    try {
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = 'ar-SA';
      utterance.rate = 0.95;
      window.speechSynthesis.speak(utterance);
    } catch {
      // ignore
    }
  };

  if (!allowed) {
    return null;
  }

  // Pointer Drag Handlers
  const handlePointerDown = (e: React.PointerEvent) => {
    setIsDragging(true);
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    dragStartRef.current = {
      clientX: e.clientX,
      clientY: e.clientY,
      startX: customPos ? customPos.x : rect.left,
      startY: customPos ? customPos.y : rect.top,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (!isDragging) return;
    const dx = e.clientX - dragStartRef.current.clientX;
    const dy = e.clientY - dragStartRef.current.clientY;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const nextX = Math.max(10, Math.min(vw - 80, dragStartRef.current.startX + dx));
    const nextY = Math.max(50, Math.min(vh - 170, dragStartRef.current.startY + dy));
    setCustomPos({ x: nextX, y: nextY });
  };

  const handlePointerUp = (e: React.PointerEvent) => {
    setIsDragging(false);
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {}
  };

  const handleSend = async (rawText?: string) => {
    const promptText = String(rawText ?? question).trim();
    if (!promptText || sending) return;

    if (!rawText) setQuestion('');
    const nextHistory = [...messages, { role: 'user' as const, text: promptText }];
    setMessages(nextHistory);
    setSending(true);
    setMood('think');
    setAiUnavailableMsg(null);

    const resp = await askNazirAssistant({
      role: safeRole,
      identityKey,
      message: promptText,
      history: nextHistory,
      contextPayload,
    });

    setSending(false);

    if (resp.ok && resp.reply) {
      setMood('wave');
      setMessages((prev) => [...prev, { role: 'assistant', text: resp.reply! }]);
      speakText(resp.reply!);
      window.setTimeout(() => setMood('idle'), 1600);
      return;
    }

    const offlineDeterministic = buildDeterministicOfflineFallbackReply({
      question: promptText,
      role: safeRole,
      sanitizedContext,
      exemptionAnalysis,
    });

    if (resp.unavailable) {
      setAiUnavailableMsg(
        resp.error ||
          'المساعد الذكي «نظير» غير متاح مؤقتاً. جميع خدمات البوابة تعمل بشكل طبيعي.'
      );
    }

    const fallbackNotice = offlineDeterministic
      ? `${offlineDeterministic}\n\n(ملاحظة: هذه الأرقام محسوبة محلياً بدقة وفق قواعد وزارة التربية؛ خدمة الشرح الذكي عبر الإنترنت غير متاحة مؤقتاً.)`
      : resp.error ||
        'المساعد الذكي «نظير» غير متاح مؤقتاً حالياً، ويمكنك الاستمرار باستخدام كافة أقسام البوابة بشكل طبيعي.';

    setMood('idle');
    setMessages((prev) => [...prev, { role: 'assistant', text: fallbackNotice }]);
    speakText(fallbackNotice);
  };

  const bottomOffsetClass = alwaysAboveBottomBar
    ? 'bottom-[152px]'
    : mobileAboveNav
      ? 'bottom-[152px] lg:bottom-20'
      : 'bottom-20';

  if (mode === 'hidden') {
    return (
      <div className={`no-print fixed left-3 sm:left-5 ${bottomOffsetClass} z-[41]`}>
        <button
          type="button"
          onClick={() => {
            setCustomPos(null);
            setMode('roaming');
          }}
          data-testid="nazir-reopen-btn"
          title="إظهار المساعد الذكي نظير"
          className="flex items-center gap-1.5 px-3 py-2 rounded-2xl bg-[#0B1F3A] hover:bg-[#13335F] text-[#F5C443] border border-[#C59B27]/60 shadow-xl text-xs font-extrabold transition-transform hover:-translate-y-0.5 cursor-pointer"
        >
          <Sparkles className="w-4 h-4 text-[#F5C443]" />
          <span>استدعِ نظير</span>
        </button>
      </div>
    );
  }

  if (mode === 'minimized') {
    return (
      <div className={`no-print fixed left-3 sm:left-5 ${bottomOffsetClass} z-[41] flex items-center gap-1.5`}>
        <button
          type="button"
          onClick={() => setMode('open')}
          data-testid="nazir-minimized-pill"
          className="flex items-center gap-2 pl-3 pr-2.5 py-2 rounded-2xl bg-[#0B1F3A] text-white border border-[#C59B27]/50 shadow-xl hover:bg-[#13335F] transition-transform hover:-translate-y-0.5 cursor-pointer"
        >
          <NazirRobotAvatar mood="idle" size={30} />
          <div className="text-right">
            <span className="block text-xs font-extrabold leading-tight text-[#F5C443]">
              {isAdminOrSupervisor ? 'نظير · مرشد الإدارة' : isTeacher ? 'نظير · مرشد المدرس' : 'نظير · مرشد الطالب'}
            </span>
            <span className="block text-[10px] text-slate-200">اضغط للفتح</span>
          </div>
        </button>
        <button
          type="button"
          onClick={() => setMode('hidden')}
          title="إخفاء مؤقت"
          aria-label="إخفاء نظير مؤقتاً"
          className="p-2 rounded-xl bg-white/95 border border-slate-200 text-slate-500 hover:text-slate-800 shadow-sm cursor-pointer"
        >
          <EyeOff className="w-4 h-4" />
        </button>
      </div>
    );
  }

  return (
    <>
      {/* Free-Roaming Draggable Robot Character */}
      {mode === 'roaming' && (
        <div
          className={`no-print fixed z-[41] touch-none select-none cursor-grab active:cursor-grabbing ${!customPos ? `left-4 sm:left-6 ${bottomOffsetClass}` : ''}`}
          style={
            customPos
              ? { left: customPos.x, top: customPos.y, position: 'fixed' }
              : undefined
          }
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
        >
          <div className="relative flex flex-col items-start gap-2">
            {bubbleText && (
              <div
                role="status"
                className="max-w-[250px] sm:max-w-[290px] rounded-2xl rounded-bl-sm bg-white/95 backdrop-blur-md border border-[#C59B27]/45 shadow-xl px-3.5 py-2.5 text-right pointer-events-auto"
              >
                <div className="flex items-start justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setBubbleText(null);
                      setMode('open');
                    }}
                    className="text-xs font-semibold text-slate-800 hover:text-[#0B1F3A] text-right leading-relaxed cursor-pointer"
                  >
                    <span className="font-extrabold text-[#C59B27] ml-1">نظير AI:</span>
                    {bubbleText}
                  </button>
                  <button
                    type="button"
                    onClick={() => setBubbleText(null)}
                    aria-label="إغلاق التلميح"
                    className="text-slate-400 hover:text-slate-600 p-0.5 shrink-0 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}

            <div className="flex items-end gap-1.5 pointer-events-auto">
              <button
                type="button"
                onClick={() => {
                  setBubbleText(null);
                  setMode('open');
                }}
                data-testid="nazir-robot-launcher"
                aria-label="فتح المساعد الذكي نظير"
                className="group relative flex flex-col items-center focus:outline-none cursor-pointer"
              >
                <NazirRobotAvatar
                  mood={mood}
                  pointDirection={pointDir}
                  size={70}
                  className="transition-transform duration-200 group-hover:scale-105"
                />
                <span className="mt-0.5 px-2.5 py-0.5 rounded-full bg-[#0B1F3A] text-[#F5C443] border border-[#C59B27]/50 text-[10px] font-extrabold shadow-md tracking-tight">
                  {isAdminOrSupervisor ? 'نظير · إدارة' : isTeacher ? 'نظير · تدريس' : 'نظير · طالب'}
                </span>
              </button>

              <div className="flex flex-col gap-1 mb-2">
                <button
                  type="button"
                  onClick={() => setMode('minimized')}
                  title="تصغير المساعد"
                  aria-label="تصغير نظير"
                  className="w-6 h-6 rounded-full bg-white/95 border border-slate-200 text-slate-600 hover:text-[#0B1F3A] shadow flex items-center justify-center cursor-pointer"
                >
                  <Minimize2 className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  onClick={() => setMode('hidden')}
                  title="إخفاء مؤقت"
                  aria-label="إخفاء نظير مؤقتاً"
                  className="w-6 h-6 rounded-full bg-white/95 border border-slate-200 text-slate-600 hover:text-rose-600 shadow flex items-center justify-center cursor-pointer"
                >
                  <EyeOff className="w-3 h-3" />
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Pure, Direct Flexible Conversational Chat Interface (No Tabs) */}
      {mode === 'open' && (
        <div
          dir="rtl"
          data-testid="nazir-panel"
          className="no-print fixed left-3 right-3 sm:right-auto sm:left-5 sm:w-[440px] bottom-20 z-[45] rounded-3xl bg-white border border-slate-200 shadow-2xl overflow-hidden flex flex-col max-h-[min(620px,calc(100vh-144px))]"
        >
          {/* Header */}
          <div className="px-4 py-3 bg-gradient-to-l from-[#0B1F3A] via-[#13335F] to-[#0B1F3A] text-white flex items-center justify-between gap-2 border-b border-white/10">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-11 h-11 rounded-2xl bg-white/10 border border-[#C59B27]/45 flex items-center justify-center shrink-0">
                <NazirRobotAvatar mood={mood} size={40} />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <h3 className="text-sm font-extrabold text-[#F5C443] truncate">
                    نظير AI · {isAdminOrSupervisor ? 'مساعد الإدارة' : isTeacher ? 'مساعد المدرس' : 'المساعد الأكاديمي'}
                  </h3>
                  <span className="px-1.5 py-0.5 rounded-full bg-[#C59B27]/20 border border-[#C59B27]/40 text-[10px] font-extrabold text-[#F5C443]">
                    {schoolName}
                  </span>
                </div>
                <p className="text-[11px] text-slate-200 truncate mt-0.5">
                  السياق: {guidance.pageLabel}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => setSoundEnabled((v) => !v)}
                title={soundEnabled ? 'كتم النطق الصوتي' : 'تفعيل النطق الصوتي'}
                aria-label="تبديل الصوت"
                className="p-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-slate-100 cursor-pointer"
              >
                {soundEnabled ? <Volume2 className="w-4 h-4 text-[#F5C443]" /> : <VolumeX className="w-4 h-4 text-slate-400" />}
              </button>
              <button
                type="button"
                onClick={() => setMode('minimized')}
                title="تصغير"
                aria-label="تصغير النافذة"
                className="p-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-slate-100 cursor-pointer"
              >
                <Minimize2 className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setMode('hidden')}
                title="إخفاء مؤقت"
                aria-label="إخفاء مؤقت"
                className="p-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-slate-100 cursor-pointer"
              >
                <EyeOff className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setMode('roaming')}
                title="إغلاق الدردشة وعودة نظير للتجوال"
                aria-label="إغلاق الدردشة"
                className="p-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Student Exemption Banner (ONLY for Students) */}
          {isStudent && exemptionAnalysis && (
            <div className="px-3.5 py-2.5 bg-amber-50/95 border-b border-amber-200/80 text-xs">
              <div className="flex items-center justify-between gap-2 mb-1">
                <span className="font-extrabold text-[#0B1F3A] flex items-center gap-1.5">
                  <Award className="w-3.5 h-3.5 text-[#C59B27]" />
                  حاسبة الإعفاء التلقائية (وفق الوزارة)
                </span>
                <span className="font-bold text-[11px] text-amber-900 tabular-nums">
                  {exemptionAnalysis.isMinisterial
                    ? 'صف وزاري'
                    : exemptionAnalysis.generalExemptionStatus === 'qualified'
                      ? 'مؤهل للإعفاء العام'
                      : `مجموع النقص العام: ${exemptionAnalysis.minimumTotalMarksNeededForGeneral ?? 0}`}
                </span>
              </div>
              <p className="text-[11px] text-slate-700 leading-relaxed">
                {exemptionAnalysis.summaryArabic}
              </p>
            </div>
          )}

          {/* Admin / Teacher Summary Banner (ONLY for Admins & Teachers) */}
          {isAdminOrSupervisor && sanitizedContext?.admin?.validationAlertsSummary && (
            <div className="px-3.5 py-2 bg-sky-50 border-b border-sky-200 text-sky-950 text-xs flex items-center justify-between">
              <span className="font-bold">تنبيهات تدقيق البيانات ونظام المدرسة:</span>
              <span className="px-2 py-0.5 rounded bg-sky-200 text-sky-900 font-extrabold text-[11px]">
                {sanitizedContext.admin.validationAlertsSummary.totalWarnings} تنبيه
              </span>
            </div>
          )}

          {aiUnavailableMsg && (
            <div className="px-3.5 py-2 bg-rose-50 border-b border-rose-200 text-rose-900 text-[11px] flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 text-rose-600 mt-0.5" />
              <span>{aiUnavailableMsg}</span>
            </div>
          )}

          {/* Pure Direct Conversational Chat Area */}
          <div className="flex-1 overflow-y-auto p-3.5 space-y-3 bg-slate-50/75 min-h-[260px] max-h-[420px]">
            {messages.map((m, idx) => (
              <div
                key={idx}
                className={`flex ${m.role === 'user' ? 'justify-start' : 'justify-end'}`}
              >
                <div
                  className={`relative max-w-[88%] rounded-2xl px-3.5 py-2.5 text-xs sm:text-[13px] leading-relaxed whitespace-pre-wrap shadow-sm ${
                    m.role === 'user'
                      ? 'bg-[#0B1F3A] text-white rounded-br-sm'
                      : 'bg-white text-slate-800 border border-slate-200 rounded-bl-sm'
                  }`}
                >
                  {m.text}
                  {m.role === 'assistant' && (
                    <button
                      type="button"
                      onClick={() => speakText(m.text)}
                      title="استماع للنطق"
                      aria-label="قراءة النص صوتياً"
                      className="absolute -left-7 top-2 p-1 rounded-full bg-white border border-slate-200 text-slate-500 hover:text-[#0B1F3A] shadow-xs cursor-pointer"
                    >
                      <Volume2 className="w-3 h-3 text-[#C59B27]" />
                    </button>
                  )}
                </div>
              </div>
            ))}
            {sending && (
              <div className="flex justify-end">
                <div className="inline-flex items-center gap-2 rounded-2xl bg-white border border-slate-200 px-3 py-2 text-xs text-slate-600 shadow-sm">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-[#C59B27]" />
                  <span>نظير يحلل ويجيب بدقة...</span>
                </div>
              </div>
            )}
            <div ref={chatEndRef} />
          </div>

          {/* Quick Action Chips Bar */}
          <div className="px-3 pt-2 pb-1.5 bg-white border-t border-slate-100 space-y-2">
            <div className="flex gap-1.5 overflow-x-auto pb-1 no-scrollbar">
              {guidance.suggestedPrompts.map((p) => (
                <button
                  key={p}
                  type="button"
                  disabled={sending}
                  onClick={() => void handleSend(p)}
                  className="shrink-0 px-3 py-1 rounded-xl bg-slate-100 hover:bg-amber-50 hover:text-[#0B1F3A] text-slate-700 border border-slate-200/80 text-[11px] font-bold transition-colors cursor-pointer disabled:opacity-50"
                >
                  {p}
                </button>
              ))}
            </div>

            {quickActions.length > 0 && onNavigate && (
              <div className="flex flex-wrap gap-1.5">
                {quickActions.map((act) => (
                  <button
                    key={`${act.target}:${act.subTarget || ''}`}
                    type="button"
                    onClick={() => {
                      onNavigate(act.target, act.subTarget);
                      setMode('roaming');
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#0B1F3A]/5 hover:bg-[#0B1F3A]/10 text-[#0B1F3A] text-[11px] font-extrabold cursor-pointer"
                  >
                    <span>{act.label}</span>
                    <ChevronLeft className="w-3 h-3" />
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Bottom Flexible Input Bar */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleSend();
            }}
            className="p-2.5 bg-white border-t border-slate-200 flex items-center gap-2"
          >
            <label htmlFor="nazir-chat-input" className="sr-only">
              اسأل نظير عن أي استفسار دراسي أو إداري
            </label>
            <input
              id="nazir-chat-input"
              type="text"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder={
                isStudent
                  ? 'اسأل عن درجاتك، السعي، أو الإعفاء...'
                  : isTeacher
                    ? 'اسأل عن جدولك وطلابك...'
                    : 'اسأل عن إحصائيات المدرسة والتقارير...'
              }
              className="flex-1 px-3.5 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs sm:text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#0B1F3A]"
            />
            <button
              type="submit"
              disabled={sending || !question.trim()}
              aria-label="إرسال"
              className="px-4 py-2 rounded-xl bg-[#0B1F3A] hover:bg-[#13335F] text-[#F5C443] font-bold text-xs flex items-center gap-1.5 disabled:opacity-50 cursor-pointer shrink-0 shadow-md"
            >
              <Send className="w-3.5 h-3.5" />
              <span>إرسال</span>
            </button>
          </form>
        </div>
      )}
    </>
  );
};
