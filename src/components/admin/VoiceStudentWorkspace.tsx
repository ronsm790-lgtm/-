import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Mic,
  MicOff,
  Search,
  Send,
  Sparkles,
  Trash2,
  UserCheck,
  UserPlus,
  Volume2,
} from 'lucide-react';
import { saveStudentToFirestore } from '../../lib/firestoreService.ts';
import { saveWithOfflineFallback } from '../../lib/offlineSync.ts';
import {
  evaluateValidationGate,
  validateStudentRecord,
} from '../../lib/validationRules.ts';
import {
  matchStudentBySpokenName,
  parseVoiceStudentCommand,
} from '../../lib/voiceGradeParser.ts';
import type { AdminRole, SchoolClass, Section, Student } from '../../types/school.ts';
import { ValidationFeedbackPanel } from './ValidationFeedbackPanel.tsx';

interface VoiceStudentDraftItem {
  id: string;
  rawTranscript: string;
  fullName: string;
  inquiryCode: string;
  parentWhatsapp: string;
  classId: number;
  sectionId: number;
  notes: string;
  matchedExisting: Student | null;
  actionMode: 'create' | 'update';
  confidenceWarnings: string[];
  overrideReason: string;
  saving?: boolean;
  savedMessage?: string | null;
  errorMessage?: string | null;
}

interface VoiceStudentWorkspaceProps {
  students: Student[];
  classes: SchoolClass[];
  sections: Section[];
  selectedYearId?: number | null;
  actorRole?: AdminRole;
  canManage: boolean;
  onJumpToStudentSearch: (nameQuery: string) => void;
  onEditStudent: (student: Student) => void;
  onChanged: () => void;
}

export function VoiceStudentWorkspace({
  students,
  classes,
  sections,
  selectedYearId = null,
  actorRole = 'owner',
  canManage,
  onJumpToStudentSearch,
  onEditStudent,
  onChanged,
}: VoiceStudentWorkspaceProps) {
  const [speechSupported, setSpeechSupported] = useState(true);
  const [speechLang, setSpeechLang] = useState<'ar-IQ' | 'ar-SA'>('ar-IQ');
  const [isListening, setIsListening] = useState(false);
  const isListeningRef = useRef(false);
  const recognitionRef = useRef<any>(null);

  const [transcript, setTranscript] = useState('');
  const [commandInput, setCommandInput] = useState('');
  const [statusMessage, setStatusMessage] = useState(
    'انطق بيانات الطالب بالعربية أو باللهجة العراقية لإضافته إلى شاشة المراجعة: «إضافة الطالب حيدر كريم هوية 2026991 واتساب 07701234567 السادس شعبة أ».'
  );

  // Editable review queue — NO automatic saving from speech
  const [draftQueue, setDraftQueue] = useState<VoiceStudentDraftItem[]>([]);
  const [matchedLookup, setMatchedLookup] = useState<Student | null>(null);
  const [batchSaving, setBatchSaving] = useState(false);
  const [globalFeedback, setGlobalFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    const SpeechRecognition =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRecognition) setSpeechSupported(false);
    return () => {
      isListeningRef.current = false;
      try {
        recognitionRef.current?.stop();
      } catch {
        // ignore
      }
    };
  }, []);

  const handleVoiceCommand = useCallback(
    (rawText: string) => {
      const clean = rawText.trim();
      if (!clean) return;
      setGlobalFeedback(null);

      const parsed = parseVoiceStudentCommand(clean, classes, sections);
      const defaultClassId = parsed.classId ?? classes[0]?.id ?? 0;
      const defaultSectionPool = sections.filter((s) => s.classId === defaultClassId);
      const defaultSectionId = parsed.sectionId ?? defaultSectionPool[0]?.id ?? sections[0]?.id ?? 0;

      const candidate =
        (parsed.inquiryCode
          ? students.find((s) => s.inquiryCode === parsed.inquiryCode)
          : null) ||
        matchStudentBySpokenName(parsed.fullName, students).student ||
        null;

      setMatchedLookup(candidate);

      // Push into editable review queue rather than saving automatically
      if (canManage) {
        const draftItem: VoiceStudentDraftItem = {
          id: `vs_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          rawTranscript: clean,
          fullName: parsed.fullName || candidate?.fullName || '',
          inquiryCode: parsed.inquiryCode || (candidate ? candidate.inquiryCode : ''),
          parentWhatsapp: parsed.parentWhatsapp || candidate?.parentWhatsapp || '',
          classId: defaultClassId,
          sectionId: defaultSectionId,
          notes: 'إدخال صوتي مراجع',
          matchedExisting: candidate,
          actionMode: candidate && parsed.inquiryCode === candidate.inquiryCode ? 'update' : 'create',
          confidenceWarnings: parsed.confidenceWarnings,
          overrideReason: '',
          saving: false,
          savedMessage: null,
          errorMessage: null,
        };
        setDraftQueue((prev) => [draftItem, ...prev]);
      }

      if (!parsed.isCreateOrUpdateIntent && candidate) {
        setStatusMessage(
          `تم العثور على الطالب (${candidate.fullName}) وأُدرج في قائمة المراجعة للاختيار بين العرض أو التحديث.`
        );
      } else {
        setStatusMessage(
          'تم استخراج بيانات الطالب في شاشة المراجعة — تحقق من الحقول والتحذيرات ثم اضغط تأكيد وحفظ يدوياً.'
        );
      }
    },
    [canManage, classes, sections, students]
  );

  const startListening = (lang: 'ar-IQ' | 'ar-SA' = speechLang) => {
    const SpeechRecognition =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRecognition) {
      setSpeechSupported(false);
      return;
    }
    try {
      recognitionRef.current?.stop();
    } catch {
      // ignore
    }

    try {
      const recognition = new SpeechRecognition();
      recognition.lang = lang;
      recognition.continuous = true;
      recognition.interimResults = true;

      recognition.onstart = () => {
        isListeningRef.current = true;
        setIsListening(true);
        setStatusMessage('الميكروفون يعمل الآن... انطق الاسم ورقم الهوية والصف والشعبة.');
      };

      recognition.onresult = (event: any) => {
        let interim = '';
        let finalSeg = '';
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const res = event.results[i];
          if (res.isFinal) finalSeg += `${res[0].transcript} `;
          else interim += res[0].transcript;
        }
        const disp = (finalSeg || interim).trim();
        if (disp) setTranscript(disp);
        if (finalSeg.trim()) handleVoiceCommand(finalSeg.trim());
      };

      recognition.onerror = (err: any) => {
        const code = String(err?.error || '');
        if (code === 'language-not-supported' && lang === 'ar-IQ') {
          setSpeechLang('ar-SA');
          startListening('ar-SA');
          return;
        }
        if (code === 'not-allowed' || code === 'service-not-allowed') {
          isListeningRef.current = false;
          setIsListening(false);
          setStatusMessage('يرجى السماح بصلاحية الميكروفون أو المتابعة عبر الإدخال النصي السريع بالأسفل.');
        } else if (code !== 'no-speech' && code !== 'aborted') {
          setStatusMessage('التعرف الصوتي السحابي غير متاح حالياً — استخدم الإدخال النصي أو لوحة المفاتيح دون توقف.');
        }
      };

      recognition.onend = () => {
        if (isListeningRef.current) {
          setTimeout(() => {
            if (!isListeningRef.current) return;
            try {
              recognition.start();
            } catch {
              isListeningRef.current = false;
              setIsListening(false);
            }
          }, 180);
        } else {
          setIsListening(false);
        }
      };

      recognitionRef.current = recognition;
      isListeningRef.current = true;
      setIsListening(true);
      recognition.start();
    } catch {
      isListeningRef.current = false;
      setIsListening(false);
      setStatusMessage('تعذر تشغيل الميكروفون؛ يمكنك الإملاء عبر حقل النص السريع.');
    }
  };

  const stopListening = () => {
    isListeningRef.current = false;
    setIsListening(false);
    try {
      recognitionRef.current?.stop();
    } catch {
      // ignore
    }
    setStatusMessage('تم إيقاف الميكروفون.');
  };

  const updateDraftField = <K extends keyof VoiceStudentDraftItem>(
    draftId: string,
    key: K,
    value: VoiceStudentDraftItem[K]
  ) => {
    setDraftQueue((prev) =>
      prev.map((item) => {
        if (item.id !== draftId) return item;
        const next: VoiceStudentDraftItem = { ...item, [key]: value, errorMessage: null };
        if (key === 'classId') {
          const secs = sections.filter((s) => s.classId === Number(value));
          if (!secs.some((s) => s.id === next.sectionId)) {
            next.sectionId = secs[0]?.id ?? next.sectionId;
          }
        }
        return next;
      })
    );
  };

  const addBlankDraftForManualReview = () => {
    const defaultClassId = classes[0]?.id ?? 0;
    const defaultSectionId = sections.find((s) => s.classId === defaultClassId)?.id ?? sections[0]?.id ?? 0;
    setDraftQueue((prev) => [
      {
        id: `vs_manual_${Date.now()}`,
        rawTranscript: 'إدخال يدوي في شاشة المراجعة',
        fullName: '',
        inquiryCode: '',
        parentWhatsapp: '',
        classId: defaultClassId,
        sectionId: defaultSectionId,
        notes: 'مراجع قبل الحفظ',
        matchedExisting: null,
        actionMode: 'create',
        confidenceWarnings: [],
        overrideReason: '',
      },
      ...prev,
    ]);
  };

  const evaluatedDrafts = useMemo(() => {
    return draftQueue.map((item) => {
      const editingTarget = item.actionMode === 'update' ? item.matchedExisting : null;
      const issues = validateStudentRecord(
        {
          fullName: item.fullName,
          inquiryCode: item.inquiryCode,
          classId: item.classId || null,
          sectionId: item.sectionId || null,
          parentWhatsapp: item.parentWhatsapp,
          notes: item.notes,
        },
        students,
        classes,
        sections,
        {
          editingStudentId: editingTarget?.id ?? null,
          editingInquiryCode: editingTarget?.inquiryCode ?? null,
          academicYearId: selectedYearId ?? editingTarget?.academicYearId ?? null,
        }
      );
      const gate = evaluateValidationGate(issues, actorRole, item.overrideReason);
      return { item, issues, gate };
    });
  }, [actorRole, classes, draftQueue, sections, selectedYearId, students]);

  const confirmAndSaveDraft = async (draftId: string) => {
    const found = evaluatedDrafts.find((d) => d.item.id === draftId);
    if (!found || !canManage) return;
    const { item, gate } = found;

    if (!gate.canSave) {
      updateDraftField(
        draftId,
        'errorMessage',
        gate.blockingMessage || 'يرجى استيفاء شروط التحقق أو سبب التجاوز قبل الحفظ.'
      );
      return;
    }

    updateDraftField(draftId, 'saving', true);
    updateDraftField(draftId, 'errorMessage', null);
    try {
      const editingTarget = item.actionMode === 'update' ? item.matchedExisting : null;
      const endpoint = editingTarget ? `/api/admin/students/${editingTarget.id}` : '/api/admin/students';
      const httpMethod = editingTarget ? 'PUT' : 'POST';

      await saveWithOfflineFallback(
        endpoint,
        httpMethod,
        {
          yearId: selectedYearId ?? undefined,
          fullName: item.fullName.trim(),
          inquiryCode: item.inquiryCode.trim(),
          parentWhatsapp: item.parentWhatsapp.trim(),
          classId: Number(item.classId),
          sectionId: Number(item.sectionId),
          isActive: true,
          notes: item.notes.trim() || 'إدخال صوتي مراجع',
          ...(item.overrideReason.trim() ? { overrideReason: item.overrideReason.trim() } : {}),
        },
        `${editingTarget ? 'تحديث' : 'إضافة'} طالب صوتياً: ${item.fullName.trim()}`
      );

      try {
        await saveStudentToFirestore({
          inquiryCode: item.inquiryCode.trim(),
          ...(editingTarget ? { previousInquiryCode: editingTarget.inquiryCode } : {}),
          fullName: item.fullName.trim(),
          academicYearId: selectedYearId ?? 1,
          classId: Number(item.classId),
          className: classes.find((c) => c.id === Number(item.classId))?.name,
          sectionId: Number(item.sectionId),
          sectionName: sections.find((s) => s.id === Number(item.sectionId))?.name,
          isActive: true,
          notes: item.notes.trim() || 'إدخال صوتي مراجع',
          parentWhatsapp: item.parentWhatsapp.trim(),
        });
      } catch {
        // non-fatal mirror
      }

      setDraftQueue((prev) => prev.filter((x) => x.id !== draftId));
      setGlobalFeedback({
        type: 'success',
        text: `تم ${editingTarget ? 'تحديث' : 'تسجيل'} بيانات الطالب (${item.fullName.trim()}) بعد المراجعة والتأكيد اليدوي.`,
      });
      onChanged();
    } catch (err: any) {
      updateDraftField(draftId, 'saving', false);
      updateDraftField(draftId, 'errorMessage', err?.message || 'تعذر حفظ بيانات الطالب.');
    }
  };

  const confirmAndSaveAllReady = async () => {
    const readyList = evaluatedDrafts.filter((d) => d.gate.canSave && !d.item.saving);
    if (readyList.length === 0 || !canManage) return;
    setBatchSaving(true);
    for (const entry of readyList) {
      await confirmAndSaveDraft(entry.item.id);
    }
    setBatchSaving(false);
  };

  const readyCount = evaluatedDrafts.filter((d) => d.gate.canSave).length;

  return (
    <div className="space-y-4">
      <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-4 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-xl bg-[#0B1F3A] text-[#C59B27] flex items-center justify-center shrink-0">
              <Mic className={`w-6 h-6 ${isListening ? 'animate-pulse' : ''}`} />
            </div>
            <div>
              <h3 className="font-display text-base sm:text-lg font-extrabold text-[#0B1F3A] flex items-center gap-1.5">
                <span>الإدخال الصوتي للطلبة (شاشة المراجعة قبل الحفظ)</span>
                <Sparkles className="w-4 h-4 text-[#C59B27]" />
              </h3>
              <p className="text-xs text-slate-500">
                يُحلَّل النطق العربي والعراقي إلى حقول قابلة للتعديل والتدقيق أولاً؛ لا يُحفظ أي سجل دون موافقتك الصريحة.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setSpeechLang((l) => (l === 'ar-IQ' ? 'ar-SA' : 'ar-IQ'))}
            className="min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-300 bg-slate-50 text-xs font-bold text-[#0B1F3A] cursor-pointer"
          >
            اللهجة: {speechLang === 'ar-IQ' ? 'العراقية (ar-IQ)' : 'العربية الفصحى (ar-SA)'}
          </button>
        </div>

        <div className="rounded-2xl bg-slate-50 border border-slate-200 p-4 flex flex-col items-center text-center gap-3">
          {speechSupported ? (
            <button
              type="button"
              onClick={() => (isListening ? stopListening() : startListening(speechLang))}
              className={`min-h-[50px] px-6 py-3 rounded-2xl font-extrabold text-sm flex items-center gap-2.5 shadow-md transition-all cursor-pointer ${
                isListening
                  ? 'bg-rose-600 hover:bg-rose-700 text-white ring-4 ring-rose-500/20'
                  : 'bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white'
              }`}
            >
              {isListening ? <MicOff className="w-5 h-5" /> : <Mic className="w-5 h-5 text-[#C59B27]" />}
              <span>{isListening ? 'إيقاف الميكروفون' : 'تفعيل الميكروفون لالتقاط بيانات الطالب'}</span>
            </button>
          ) : (
            <div className="text-xs font-bold text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-4 py-2.5 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>التعرف الصوتي المباشر غير متاح في هذا المتصفح؛ يمكنك الإدخال النصي أدناه أو المتابعة عبر الإضافة اليدوية دون أي تعطيل.</span>
            </div>
          )}

          <p className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
            <Volume2 className={`w-4 h-4 shrink-0 ${isListening ? 'text-emerald-600 animate-pulse' : 'text-slate-400'}`} />
            <span>{statusMessage}</span>
          </p>

          {transcript && (
            <div className="w-full max-w-xl bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-600">
              آخر نص ملتقط: <strong className="text-[#0B1F3A]">«{transcript}»</strong>
            </div>
          )}

          <form
            onSubmit={(e: FormEvent) => {
              e.preventDefault();
              const clean = commandInput.trim();
              if (!clean) return;
              setTranscript(clean);
              setCommandInput('');
              handleVoiceCommand(clean);
            }}
            className="w-full max-w-2xl flex flex-wrap gap-2"
          >
            <input
              type="text"
              value={commandInput}
              onChange={(e) => setCommandInput(e.target.value)}
              placeholder="مثال: إضافة الطالب علي محمد جاسم هوية 2026991 واتساب 07701234567 السادس شعبة ألف"
              aria-label="إدخال نصي أو عبر ميكروفون لوحة المفاتيح"
              className="flex-1 min-w-[220px] min-h-[42px] px-3.5 py-2 text-xs rounded-xl border border-slate-300 bg-white"
            />
            <button
              type="submit"
              disabled={!commandInput.trim()}
              className="min-h-[42px] px-4 py-2 rounded-xl bg-[#0B1F3A] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-45"
            >
              <Send className="w-4 h-4 text-[#C59B27]" />
              <span>استخراج للمراجعة</span>
            </button>
          </form>
        </div>

        {matchedLookup && (
          <div className="p-3.5 rounded-xl bg-sky-50 border border-sky-200 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div>
              <p className="font-extrabold text-[#0B1F3A]">
                تطابق مع طالب مسجل: {matchedLookup.fullName}
              </p>
              <p className="text-slate-600 tabular-nums">
                {matchedLookup.className} · شعبة {matchedLookup.sectionName} · هوية {matchedLookup.inquiryCode}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => onJumpToStudentSearch(matchedLookup.fullName)}
                className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-slate-300 text-[#0B1F3A] font-bold cursor-pointer"
              >
                <Search className="w-3.5 h-3.5 text-[#1E4E8C]" />
                <span>عرض بالسجل</span>
              </button>
              {canManage && (
                <button
                  type="button"
                  onClick={() => onEditStudent(matchedLookup)}
                  className="min-h-[36px] px-3 py-1.5 rounded-lg bg-[#0B1F3A] text-white font-bold cursor-pointer"
                >
                  تعديل في النموذج الكامل
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {globalFeedback && (
        <div
          role="status"
          className={`p-3.5 rounded-xl border text-xs sm:text-sm font-bold flex items-center gap-2 ${
            globalFeedback.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-rose-50 border-rose-200 text-rose-900'
          }`}
        >
          {globalFeedback.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0" />
          )}
          <span>{globalFeedback.text}</span>
        </div>
      )}

      {canManage && (
        <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-4 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2">
              <UserCheck className="w-5 h-5 text-[#1E4E8C]" />
              <div>
                <h4 className="font-display text-sm sm:text-base font-extrabold text-[#0B1F3A]">
                  قائمة المراجعة قبل الاعتماد ({draftQueue.length})
                </h4>
                <p className="text-[11px] text-slate-500">
                  تخضع جميع السجلات المستخرجة لنفس قواعد التدقيق واكتشاف التكرارات قبل الحفظ.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={addBlankDraftForManualReview}
                className="min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-300 bg-slate-50 hover:bg-slate-100 text-xs font-bold text-[#0B1F3A] inline-flex items-center gap-1.5 cursor-pointer"
              >
                <UserPlus className="w-4 h-4 text-[#1E4E8C]" />
                <span>إضافة مسودة يدوية</span>
              </button>
              {readyCount > 0 && (
                <button
                  type="button"
                  disabled={batchSaving}
                  onClick={() => void confirmAndSaveAllReady()}
                  className="min-h-[38px] px-4 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>{batchSaving ? 'جاري الحفظ...' : `تأكيد وحفظ الجاهزين (${readyCount})`}</span>
                </button>
              )}
            </div>
          </div>

          {evaluatedDrafts.length === 0 ? (
            <div className="text-center py-8 text-xs text-slate-500 border border-dashed border-slate-200 rounded-xl">
              لا توجد مسودات في شاشة المراجعة بعد. انطق أو اكتب أمر إضافة طالب لتجهيزها للمراجعة هنا.
            </div>
          ) : (
            <div className="space-y-4">
              {evaluatedDrafts.map(({ item, issues, gate }) => {
                const availSections = sections.filter((s) => s.classId === Number(item.classId));
                return (
                  <div
                    key={item.id}
                    className={`rounded-2xl border p-4 space-y-3 ${
                      gate.hasCritical
                        ? 'border-rose-300 bg-rose-50/30'
                        : gate.hasWarnings
                          ? 'border-amber-300 bg-amber-50/30'
                          : 'border-slate-200 bg-slate-50/40'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/70 pb-2 text-xs">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="px-2 py-0.5 rounded bg-[#0B1F3A] text-[#C59B27] font-bold">
                          النص الملتقط: «{item.rawTranscript}»
                        </span>
                        {item.matchedExisting && (
                          <div className="inline-flex items-center gap-1 bg-sky-100 border border-sky-200 rounded-lg px-2 py-0.5 text-sky-900 font-bold">
                            <span>تطابق مع: {item.matchedExisting.fullName}</span>
                            <select
                              value={item.actionMode}
                              onChange={(e) =>
                                updateDraftField(item.id, 'actionMode', e.target.value as 'create' | 'update')
                              }
                              className="bg-white border border-sky-300 rounded px-1.5 py-0.5 text-[11px]"
                            >
                              <option value="create">إنشاء طالب جديد</option>
                              <option value="update">تحديث هذا الطالب</option>
                            </select>
                          </div>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => setDraftQueue((prev) => prev.filter((x) => x.id !== item.id))}
                        aria-label="حذف المسودة"
                        className="text-slate-400 hover:text-rose-600 p-1 cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>

                    {item.confidenceWarnings.length > 0 && (
                      <div className="rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 text-[11px] font-bold text-amber-900 space-y-0.5">
                        {item.confidenceWarnings.map((w, idx) => (
                          <p key={idx}>• {w}</p>
                        ))}
                      </div>
                    )}

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                      <div className="lg:col-span-2">
                        <label className="block text-[11px] font-bold text-slate-600 mb-1">اسم الطالب الكامل</label>
                        <input
                          type="text"
                          value={item.fullName}
                          onChange={(e) => updateDraftField(item.id, 'fullName', e.target.value)}
                          placeholder="الاسم الرباعي"
                          className="min-h-[40px] w-full px-3 py-1.5 text-xs font-bold rounded-lg border border-slate-300 bg-white"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-bold text-slate-600 mb-1">رقم الهوية الوطنية</label>
                        <input
                          type="text"
                          inputMode="numeric"
                          dir="ltr"
                          value={item.inquiryCode}
                          onChange={(e) => updateDraftField(item.id, 'inquiryCode', e.target.value)}
                          placeholder="2026xxx"
                          className="min-h-[40px] w-full px-3 py-1.5 text-xs font-mono rounded-lg border border-slate-300 bg-white"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-bold text-slate-600 mb-1">واتساب ولي الأمر</label>
                        <input
                          type="tel"
                          dir="ltr"
                          value={item.parentWhatsapp}
                          onChange={(e) => updateDraftField(item.id, 'parentWhatsapp', e.target.value)}
                          placeholder="0770xxxxxxx"
                          className="min-h-[40px] w-full px-3 py-1.5 text-xs font-mono rounded-lg border border-slate-300 bg-white"
                        />
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="block text-[11px] font-bold text-slate-600 mb-1">الصف</label>
                          <select
                            value={item.classId}
                            onChange={(e) => updateDraftField(item.id, 'classId', Number(e.target.value))}
                            className="min-h-[40px] w-full px-2 py-1.5 text-xs font-bold rounded-lg border border-slate-300 bg-white"
                          >
                            {classes.map((c) => (
                              <option key={c.id} value={c.id}>
                                {c.name}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="block text-[11px] font-bold text-slate-600 mb-1">الشعبة</label>
                          <select
                            value={item.sectionId}
                            onChange={(e) => updateDraftField(item.id, 'sectionId', Number(e.target.value))}
                            className="min-h-[40px] w-full px-2 py-1.5 text-xs font-bold rounded-lg border border-slate-300 bg-white"
                          >
                            {availSections.map((s) => (
                              <option key={s.id} value={s.id}>
                                {s.name}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>
                    </div>

                    {issues.length > 0 && (
                      <ValidationFeedbackPanel
                        issues={issues}
                        actorRole={actorRole}
                        overrideReason={item.overrideReason}
                        onOverrideReasonChange={(val) => updateDraftField(item.id, 'overrideReason', val)}
                        title="التحقق من بيانات الطالب قبل الاعتماد"
                        compact
                      />
                    )}

                    {item.errorMessage && (
                      <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-xs font-bold">
                        {item.errorMessage}
                      </div>
                    )}

                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        disabled={item.saving || !gate.canSave}
                        onClick={() => void confirmAndSaveDraft(item.id)}
                        className="min-h-[40px] inline-flex items-center gap-2 px-4 py-2 bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white text-xs font-bold rounded-xl cursor-pointer disabled:opacity-50"
                      >
                        <CheckCircle2 className="w-4 h-4 text-[#C59B27]" />
                        <span>
                          {item.saving
                            ? 'جاري الحفظ...'
                            : item.actionMode === 'update'
                              ? 'تأكيد وتحديث الطالب المراجع'
                              : 'تأكيد وحفظ السجل المراجع'}
                        </span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
