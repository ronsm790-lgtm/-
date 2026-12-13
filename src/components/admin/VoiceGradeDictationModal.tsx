import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Mic,
  MicOff,
  RotateCcw,
  Send,
  Sparkles,
  Trash2,
  Volume2,
  X,
} from 'lucide-react';
import {
  evaluateValidationGate,
  validateGradeEntryAndConsistency,
} from '../../lib/validationRules.ts';
import {
  detectVoiceGradeConflicts,
  parseVoiceGradeCommand,
  validateVoiceEntryScope,
} from '../../lib/voiceGradeParser.ts';
import type {
  AdminRole,
  Exam,
  GradeConsistencyComparison,
  GradeRecord,
  SchoolClass,
  Section,
  Student,
  Subject,
  ValidationIssue,
  VoiceMatchCandidate,
} from '../../types/school.ts';
import { ValidationFeedbackPanel } from './ValidationFeedbackPanel.tsx';

interface PendingDictatedGrade {
  id: string;
  rawText: string;
  studentId: number;
  subjectId: number;
  examId: number;
  score: string;
  candidates: VoiceMatchCandidate[];
  isAmbiguous: boolean;
  ambiguityReason: string | null;
  confidence: number;
  cleanedQuery: string;
}

interface VoiceGradeDictationModalProps {
  isOpen: boolean;
  onClose: () => void;
  students: Student[];
  classes?: SchoolClass[];
  sections?: Section[];
  subjects: Subject[];
  exams: Exam[];
  grades?: GradeRecord[];
  actorRole?: AdminRole;
  onSaveGrade: (payload: {
    studentId: number;
    subjectId: number;
    examId: number;
    score: number;
    notes?: string;
    overrideReason?: string;
  }) => Promise<void>;
  defaultClassId?: number;
  defaultSectionId?: number;
  defaultSubjectId?: number;
  defaultExamId?: number;
}

export function VoiceGradeDictationModal({
  isOpen,
  onClose,
  students,
  classes,
  sections,
  subjects,
  exams,
  grades = [],
  actorRole = 'owner',
  onSaveGrade,
  defaultClassId,
  defaultSectionId,
  defaultSubjectId,
  defaultExamId,
}: VoiceGradeDictationModalProps) {
  const [isListening, setIsListening] = useState(false);
  const isListeningRef = useRef(false);
  const [transcript, setTranscript] = useState('');
  const [manualCommand, setManualCommand] = useState('');

  const availableClasses = useMemo<Array<{ id: number; name: string }>>(() => {
    if (classes && classes.length > 0) {
      return classes.map((c) => ({ id: c.id, name: c.name }));
    }
    const map = new Map<number, string>();
    for (const st of students) {
      if (st.classId && !map.has(st.classId)) {
        map.set(st.classId, st.className || `صف ${st.classId}`);
      }
    }
    return Array.from(map.entries()).map(([id, name]) => ({ id, name }));
  }, [classes, students]);

  const [selectedClassId, setSelectedClassId] = useState<string>(
    defaultClassId
      ? String(defaultClassId)
      : availableClasses[0]?.id
        ? String(availableClasses[0].id)
        : ''
  );

  const availableSections = useMemo<Array<{ id: number; name: string }>>(() => {
    const clsNum = Number(selectedClassId);
    if (!clsNum) return [];
    if (sections && sections.length > 0) {
      return sections.filter((s) => s.classId === clsNum).map((s) => ({ id: s.id, name: s.name }));
    }
    const map = new Map<number, string>();
    for (const st of students) {
      if (st.classId === clsNum && st.sectionId && !map.has(st.sectionId)) {
        map.set(st.sectionId, st.sectionName || `شعبة ${st.sectionId}`);
      }
    }
    return Array.from(map.entries()).map(([id, name]) => ({ id, name }));
  }, [sections, selectedClassId, students]);

  const [selectedSectionId, setSelectedSectionId] = useState<string>(
    defaultSectionId ? String(defaultSectionId) : ''
  );

  const scopedSubjects = useMemo(() => {
    const clsNum = Number(selectedClassId);
    if (!clsNum) return subjects;
    const filtered = subjects.filter((s) => s.classId === null || s.classId === clsNum);
    return filtered.length > 0 ? filtered : subjects;
  }, [selectedClassId, subjects]);

  const [selectedSubjectId, setSelectedSubjectId] = useState<string>(
    defaultSubjectId
      ? String(defaultSubjectId)
      : scopedSubjects[0]?.id
        ? String(scopedSubjects[0].id)
        : ''
  );
  const [selectedExamId, setSelectedExamId] = useState<string>(
    defaultExamId ? String(defaultExamId) : exams[0]?.id ? String(exams[0].id) : ''
  );
  const [pendingQueue, setPendingQueue] = useState<PendingDictatedGrade[]>([]);
  const [overrideReason, setOverrideReason] = useState('');
  const [savingAll, setSavingAll] = useState(false);
  const [saveMessage, setSaveMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );
  const [speechSupported, setSpeechSupported] = useState(true);
  const [statusMessage, setStatusMessage] = useState('');

  const recognitionRef = useRef<any>(null);

  useEffect(() => {
    if (defaultClassId) setSelectedClassId(String(defaultClassId));
  }, [defaultClassId]);

  useEffect(() => {
    if (defaultSectionId) setSelectedSectionId(String(defaultSectionId));
  }, [defaultSectionId]);

  useEffect(() => {
    if (defaultSubjectId) setSelectedSubjectId(String(defaultSubjectId));
  }, [defaultSubjectId]);

  useEffect(() => {
    if (defaultExamId) setSelectedExamId(String(defaultExamId));
  }, [defaultExamId]);

  useEffect(() => {
    if (
      availableClasses.length > 0 &&
      !availableClasses.some((c) => String(c.id) === selectedClassId)
    ) {
      setSelectedClassId(String(availableClasses[0].id));
    }
  }, [availableClasses, selectedClassId]);

  useEffect(() => {
    if (
      selectedSectionId &&
      !availableSections.some((s) => String(s.id) === selectedSectionId)
    ) {
      setSelectedSectionId(availableSections[0] ? String(availableSections[0].id) : '');
    } else if (!selectedSectionId && availableSections.length === 1) {
      setSelectedSectionId(String(availableSections[0].id));
    }
  }, [availableSections, selectedSectionId]);

  useEffect(() => {
    if (
      scopedSubjects.length > 0 &&
      !scopedSubjects.some((s) => String(s.id) === selectedSubjectId)
    ) {
      setSelectedSubjectId(String(scopedSubjects[0].id));
    }
  }, [scopedSubjects, selectedSubjectId]);

  const scopedStudents = useMemo(() => {
    const clsNum = Number(selectedClassId);
    const secNum = Number(selectedSectionId);
    if (!clsNum || !secNum) return [];
    const secName = availableSections.find((s) => s.id === secNum)?.name;
    return students.filter((st) => {
      if (Number(st.classId) !== clsNum) return false;
      if (st.sectionId && Number(st.sectionId) === secNum) return true;
      if (!st.sectionId && secName && st.sectionName === secName) return true;
      return false;
    });
  }, [availableSections, selectedClassId, selectedSectionId, students]);

  const scopeValidation = useMemo(
    () =>
      validateVoiceEntryScope({
        classId: selectedClassId,
        sectionId: selectedSectionId,
        subjectId: selectedSubjectId,
        examId: selectedExamId,
      }),
    [selectedClassId, selectedExamId, selectedSectionId, selectedSubjectId]
  );

  useEffect(() => {
    const SpeechRecognition =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRecognition) {
      setSpeechSupported(false);
    }
    return () => {
      isListeningRef.current = false;
      try {
        recognitionRef.current?.stop();
      } catch {
        // ignore
      }
    };
  }, []);

  const stopListening = () => {
    isListeningRef.current = false;
    setIsListening(false);
    if (recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {
        // ignore
      }
    }
    setStatusMessage('تم إيقاف التسجيل الصوتي.');
  };

  const enqueueSpokenCommand = (spokenText: string) => {
    const clean = spokenText.trim();
    if (!clean) return;
    if (!scopeValidation.valid) {
      setStatusMessage(
        scopeValidation.message || 'يرجى اختيار الصف والشعبة والمادة والامتحان أولاً.'
      );
      return;
    }
    setSaveMessage(null);

    const parsed = parseVoiceGradeCommand({
      rawTranscript: clean,
      students: scopedStudents,
      subjects: scopedSubjects,
      exams,
      defaultSubjectId: Number(selectedSubjectId) || null,
      defaultExamId: Number(selectedExamId) || null,
      preferredClassId: Number(selectedClassId) || null,
      preferredSectionId: Number(selectedSectionId) || null,
    });

    const item: PendingDictatedGrade = {
      id: `vdm_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      rawText: clean,
      studentId: parsed.selectedStudent?.id ?? 0,
      subjectId: parsed.subject?.id ?? (Number(selectedSubjectId) || scopedSubjects[0]?.id || 0),
      examId: parsed.exam?.id ?? (Number(selectedExamId) || exams[0]?.id || 0),
      score: parsed.score !== null ? String(parsed.score) : '',
      candidates: parsed.candidates,
      isAmbiguous: parsed.isAmbiguous || !parsed.selectedStudent,
      ambiguityReason: parsed.ambiguityReason,
      confidence: parsed.confidence,
      cleanedQuery: parsed.cleanedStudentQuery,
    };

    setPendingQueue((prev) => [item, ...prev]);
    if (parsed.isAmbiguous || !parsed.selectedStudent) {
      setStatusMessage(
        parsed.ambiguityReason ||
          `تعذر حسم اسم الطالب في "${clean}" — يرجى اختيار الطالب بدقة من المرشحين في جدول المراجعة.`
      );
    } else {
      setStatusMessage(
        `أُضيف للمراجعة: ${parsed.selectedStudent.fullName} (${parsed.score ?? '؟'}) — لن يُحفظ إلا بعد تأكيدك.`
      );
    }
  };

  const enqueueRef = useRef(enqueueSpokenCommand);
  enqueueRef.current = enqueueSpokenCommand;

  const startListening = (lang: 'ar-IQ' | 'ar-SA' = 'ar-IQ') => {
    if (!scopeValidation.valid) {
      setStatusMessage(
        scopeValidation.message || 'يرجى تحديد الصف والشعبة والمادة والامتحان أولاً.'
      );
      return;
    }
    const SpeechRecognition =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRecognition) {
      setSpeechSupported(false);
      return;
    }

    try {
      try {
        recognitionRef.current?.stop();
      } catch {
        // ignore
      }

      const recognition = new SpeechRecognition();
      recognition.lang = lang;
      recognition.continuous = true;
      recognition.interimResults = true;

      recognition.onstart = () => {
        isListeningRef.current = true;
        setIsListening(true);
        setStatusMessage('جاري الاستماع... انطق اسم الطالب الكامل والدرجة (مثال: أحمد علي كريم 85)');
      };

      recognition.onresult = (event: any) => {
        let interim = '';
        let final = '';
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const res = event.results[i];
          if (res.isFinal) {
            final += `${res[0].transcript} `;
          } else {
            interim += res[0].transcript;
          }
        }

        const currentText = (final || interim).trim();
        if (currentText) setTranscript(currentText);

        if (final.trim()) {
          enqueueRef.current(final.trim());
        }
      };

      recognition.onerror = (err: any) => {
        const code = String(err?.error || '');
        if (code === 'language-not-supported' && lang === 'ar-IQ') {
          startListening('ar-SA');
          return;
        }
        if (code === 'not-allowed' || code === 'service-not-allowed') {
          isListeningRef.current = false;
          setIsListening(false);
          setStatusMessage('تم رفض إذن الميكروفون. فعّل إذن الميكروفون أو استخدم حقل الإدخال السريع.');
          return;
        }
        if (code !== 'no-speech' && code !== 'aborted') {
          setStatusMessage('تعذر التعرف الصوتي السحابي — استخدم حقل الإملاء السريع بالأسفل.');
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
      setStatusMessage('تعذر تشغيل الميكروفون — يمكنك استخدام خانة الإدخال السريع أدناه.');
    }
  };

  const evaluatedQueue = useMemo(() => {
    const allIssues: ValidationIssue[] = [];
    const comparisons: GradeConsistencyComparison[] = [];

    const rows = pendingQueue.map((item) => {
      const stu = students.find((s) => s.id === item.studentId) ?? null;
      const sub = subjects.find((s) => s.id === item.subjectId) ?? null;
      const ex = exams.find((e) => e.id === item.examId) ?? null;

      const rowIssues: ValidationIssue[] = [];
      let consistency: GradeConsistencyComparison | null = null;
      let parsedScore: number | null = null;

      if (!stu) {
        rowIssues.push({
          id: `vdm_no_stu_${item.id}`,
          code: 'VOICE_STUDENT_UNRESOLVED',
          severity: 'critical',
          entityType: 'grade',
          recordLabel: item.cleanedQuery || item.rawText,
          message: `يرجى تحديد الطالب بدقة لعبارة "${item.rawText}".`,
          canAdminOverride: false,
        });
      }
      if (!sub || !ex) {
        rowIssues.push({
          id: `vdm_no_ctx_${item.id}`,
          code: 'VOICE_SUBJECT_OR_EXAM_MISSING',
          severity: 'critical',
          entityType: 'grade',
          recordLabel: stu?.fullName || item.rawText,
          message: 'يرجى تحديد المادة والامتحان.',
          canAdminOverride: false,
        });
      }

      if (stu && sub && ex) {
        const res = validateGradeEntryAndConsistency({
          student: stu,
          subject: sub,
          exam: ex,
          rawScore: item.score,
          allStudentSubjectGrades: grades.filter(
            (g) => g.studentId === stu.id && g.subjectId === sub.id
          ),
          allExams: exams,
          actorRole,
        });
        rowIssues.push(...res.issues);
        consistency = res.consistency;
        parsedScore = res.parsedScore;
        if (consistency && !consistency.isConsistent) {
          comparisons.push(consistency);
        }
      }

      if (parsedScore === null && rowIssues.length === 0) {
        rowIssues.push({
          id: `vdm_empty_score_${item.id}`,
          code: 'VOICE_SCORE_REQUIRED',
          severity: 'critical',
          entityType: 'grade',
          recordLabel: stu?.fullName || item.rawText,
          message: 'الدرجة الرقمية مطلوبة قبل الحفظ.',
          canAdminOverride: false,
        });
      }

      allIssues.push(...rowIssues);
      return { item, stu, sub, ex, rowIssues, consistency, parsedScore };
    });

    const conflictReport = detectVoiceGradeConflicts({
      entries: pendingQueue.map((item) => {
        const stu = students.find((s) => s.id === item.studentId);
        const trimmed = item.score.trim();
        const num = trimmed === '' ? null : Number(trimmed);
        return {
          key: item.id,
          studentId: item.studentId,
          studentName: stu?.fullName || item.cleanedQuery || item.rawText,
          subjectId: item.subjectId,
          examId: item.examId,
          score: num !== null && Number.isFinite(num) ? num : null,
        };
      }),
      existingGrades: grades.map((g) => ({
        studentId: g.studentId,
        subjectId: g.subjectId,
        examId: g.examId,
        score: g.score,
      })),
    });

    const gate = evaluateValidationGate(allIssues, actorRole, overrideReason);
    return { rows, allIssues, comparisons, conflictReport, gate };
  }, [actorRole, exams, grades, overrideReason, pendingQueue, students, subjects]);

  const handleConfirmAll = async () => {
    if (pendingQueue.length === 0) return;
    if (!scopeValidation.valid) {
      setSaveMessage({
        type: 'error',
        text: scopeValidation.message || 'يرجى تحديد الصف والشعبة والمادة والامتحان أولاً.',
      });
      return;
    }
    if (evaluatedQueue.conflictReport.hasBlockingConflict) {
      setSaveMessage({
        type: 'error',
        text:
          evaluatedQueue.conflictReport.conflicts[0]?.message ||
          'يوجد تعارض أو تكرار بدرجتين مختلفتين لنفس الطالب — تم إيقاف الحفظ.',
      });
      return;
    }
    if (!evaluatedQueue.gate.canSave) {
      setSaveMessage({
        type: 'error',
        text: evaluatedQueue.gate.blockingMessage || 'يرجى معالجة الأخطاء أو كتابة سبب التجاوز قبل الحفظ.',
      });
      return;
    }

    setSavingAll(true);
    setSaveMessage(null);
    try {
      let savedCount = 0;
      for (const row of evaluatedQueue.rows) {
        if (!row.stu || !row.sub || !row.ex || row.parsedScore === null) continue;
        await onSaveGrade({
          studentId: row.stu.id,
          subjectId: row.sub.id,
          examId: row.ex.id,
          score: row.parsedScore,
          notes: 'رصد صوتي مراجع ومعتمد',
          overrideReason: overrideReason.trim() || undefined,
        });
        savedCount += 1;
      }
      setPendingQueue([]);
      setOverrideReason('');
      setSaveMessage({
        type: 'success',
        text: `تم اعتماد وحفظ ${savedCount} درجة بنجاح بعد المراجعة اليدوية.`,
      });
    } catch (err: any) {
      setSaveMessage({
        type: 'error',
        text: err?.message || 'تعذر حفظ الدرجات المعتمدة.',
      });
    } finally {
      setSavingAll(false);
    }
  };

  if (!isOpen) return null;

  const currentClassName =
    availableClasses.find((c) => String(c.id) === selectedClassId)?.name || 'غير محدد';
  const currentSectionName =
    availableSections.find((s) => String(s.id) === selectedSectionId)?.name || 'غير محددة';
  const currentSubjectName =
    scopedSubjects.find((s) => String(s.id) === selectedSubjectId)?.name || 'غير محددة';
  const currentExamName = exams.find((e) => String(e.id) === selectedExamId)?.name || 'غير محدد';
  const canSubmitVoice = scopeValidation.valid && scopedStudents.length > 0;
  const saveBlocked =
    savingAll ||
    !scopeValidation.valid ||
    !evaluatedQueue.gate.canSave ||
    evaluatedQueue.conflictReport.hasBlockingConflict;

  return (
    <div
      className="fixed top-0 inset-x-0 bottom-[calc(4rem+env(safe-area-inset-bottom,0px))] z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4"
      dir="rtl"
    >
      <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-2xl w-full max-w-3xl overflow-hidden border border-slate-200 dark:border-slate-700 flex flex-col max-h-[92vh]">
        <div className="bg-[#0B1F3A] text-white px-5 py-4 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#C59B27]/20 flex items-center justify-center text-[#C59B27] border border-[#C59B27]/30">
              <Mic className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-display font-bold text-base sm:text-lg flex items-center gap-1.5">
                الإدخال الصوتي الذكي للدرجات (مراجعة قبل الحفظ)
                <Sparkles className="w-4 h-4 text-[#C59B27]" />
              </h3>
              <p className="text-xs text-slate-300">
                اختر الصف والشعبة والمادة والامتحان أولاً، مع منع حفظ الدرجات المتضاربة وحسم تشابه الأسماء.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              stopListening();
              onClose();
            }}
            aria-label="إغلاق"
            className="w-9 h-9 rounded-lg hover:bg-white/10 flex items-center justify-center text-slate-300 hover:text-white cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-4 sm:p-5 overflow-y-auto space-y-4 flex-1">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 bg-slate-50 dark:bg-slate-800/60 p-3 rounded-xl border border-slate-200 dark:border-slate-700">
            <div>
              <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1">
                1. الصف الدراسي <span className="text-rose-600">*</span>
              </label>
              <select
                value={selectedClassId}
                onChange={(e) => {
                  setSelectedClassId(e.target.value);
                  setSelectedSectionId('');
                }}
                disabled={isListening}
                className="w-full px-3 py-2 text-xs font-bold bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:border-[#1E4E8C] disabled:opacity-60"
              >
                <option value="">— اختر الصف —</option>
                {availableClasses.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1">
                2. الشعبة <span className="text-rose-600">*</span>
              </label>
              <select
                value={selectedSectionId}
                onChange={(e) => setSelectedSectionId(e.target.value)}
                disabled={isListening || !selectedClassId}
                className="w-full px-3 py-2 text-xs font-bold bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:border-[#1E4E8C] disabled:opacity-60"
              >
                <option value="">— اختر الشعبة —</option>
                {availableSections.map((sec) => (
                  <option key={sec.id} value={sec.id}>
                    شعبة {sec.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1">
                3. المادة الدراسية <span className="text-rose-600">*</span>
              </label>
              <select
                value={selectedSubjectId}
                onChange={(e) => setSelectedSubjectId(e.target.value)}
                disabled={isListening}
                className="w-full px-3 py-2 text-xs font-bold bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:border-[#1E4E8C] disabled:opacity-60"
              >
                <option value="">— اختر المادة —</option>
                {scopedSubjects.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1">
                4. الامتحان <span className="text-rose-600">*</span>
              </label>
              <select
                value={selectedExamId}
                onChange={(e) => setSelectedExamId(e.target.value)}
                disabled={isListening}
                className="w-full px-3 py-2 text-xs font-bold bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:border-[#1E4E8C] disabled:opacity-60"
              >
                <option value="">— اختر الامتحان —</option>
                {exams.map((ex) => (
                  <option key={ex.id} value={ex.id}>
                    {ex.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl bg-slate-100/80 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 text-xs font-bold">
            <span className="text-[#0B1F3A] dark:text-slate-200">
              النطاق النشط: {currentClassName} — شعبة {currentSectionName} · {currentSubjectName} ({currentExamName}) · عدد الطلبة: {scopedStudents.length}
            </span>
            {!scopeValidation.valid && (
              <span className="text-rose-700 dark:text-rose-400">{scopeValidation.message}</span>
            )}
          </div>

          <div className="flex flex-col items-center justify-center py-4 px-4 bg-slate-50 dark:bg-slate-800/40 rounded-2xl border border-slate-200 dark:border-slate-800 text-center space-y-3">
            {!speechSupported ? (
              <div className="text-amber-800 dark:text-amber-200 text-xs font-bold">
                التعرف الصوتي المباشر غير متوفر؛ استخدم خانة الإدخال السريع أو ميكروفون لوحة المفاتيح أدناه.
              </div>
            ) : (
              <button
                type="button"
                disabled={!canSubmitVoice}
                onClick={() => (isListening ? stopListening() : startListening('ar-IQ'))}
                className={`px-7 py-3 rounded-2xl font-bold text-sm flex items-center gap-2.5 transition-all cursor-pointer shadow-md disabled:opacity-50 ${
                  isListening
                    ? 'bg-rose-600 hover:bg-rose-700 text-white ring-4 ring-rose-500/20'
                    : 'bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white'
                }`}
              >
                {isListening ? (
                  <>
                    <MicOff className="w-5 h-5" />
                    <span>إيقاف الاستماع</span>
                  </>
                ) : (
                  <>
                    <Mic className="w-5 h-5 text-[#C59B27]" />
                    <span>بدء النطق وإضافة للمراجعة</span>
                  </>
                )}
              </button>
            )}

            <p className="text-xs font-semibold text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
              <Volume2 className={`w-4 h-4 ${isListening ? 'text-emerald-600' : 'text-slate-400'}`} />
              {statusMessage ||
                (!scopeValidation.valid
                  ? scopeValidation.message
                  : `جاهز لرصد مادة: ${currentSubjectName} (${currentExamName}) — ${currentClassName} شعبة ${currentSectionName}`)}
            </p>

            {transcript && (
              <div className="w-full bg-white dark:bg-slate-900 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs text-slate-700 dark:text-slate-300">
                ما تم سماعه: <strong className="text-[#0B1F3A] dark:text-white">«{transcript}»</strong>
              </div>
            )}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                const cmd = manualCommand.trim();
                if (!cmd) return;
                setTranscript(cmd);
                setManualCommand('');
                enqueueSpokenCommand(cmd);
              }}
              className="w-full flex gap-2"
            >
              <input
                type="text"
                value={manualCommand}
                onChange={(e) => setManualCommand(e.target.value)}
                placeholder="مثال: أحمد علي كريم 88"
                className="flex-1 min-h-[40px] px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
              />
              <button
                type="submit"
                disabled={!manualCommand.trim() || !canSubmitVoice}
                className="min-h-[40px] px-4 py-2 rounded-lg bg-[#0B1F3A] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-45 whitespace-nowrap"
              >
                <Send className="w-3.5 h-3.5 text-[#C59B27]" />
                <span>أضف للمراجعة</span>
              </button>
            </form>
          </div>

          {saveMessage && (
            <div
              role="status"
              className={`p-3 rounded-xl border text-xs font-bold flex items-center gap-2 ${
                saveMessage.type === 'success'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-900 dark:bg-emerald-950/40 dark:border-emerald-800 dark:text-emerald-200'
                  : 'bg-rose-50 border-rose-200 text-rose-800 dark:bg-rose-950/40 dark:border-rose-800 dark:text-rose-200'
              }`}
            >
              {saveMessage.type === 'success' ? (
                <CheckCircle2 className="w-4 h-4 shrink-0" />
              ) : (
                <AlertCircle className="w-4 h-4 shrink-0" />
              )}
              <span>{saveMessage.text}</span>
            </div>
          )}

          {evaluatedQueue.conflictReport.hasBlockingConflict && (
            <div
              role="alert"
              className="p-3.5 rounded-xl border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 text-rose-900 dark:text-rose-200 space-y-1.5"
            >
              <div className="flex items-center gap-2 font-extrabold text-xs sm:text-sm">
                <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
                <span>تنبيه إيقاف الحفظ: تم رصد درجتين مختلفتين لنفس الطالب</span>
              </div>
              <ul className="space-y-1 text-[11px] font-bold pr-5 list-disc">
                {evaluatedQueue.conflictReport.conflicts.map((c, idx) => (
                  <li key={`${c.type}_${c.studentId}_${idx}`}>{c.message}</li>
                ))}
              </ul>
            </div>
          )}

          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-extrabold text-[#0B1F3A] dark:text-white">
                جدول المراجعة قبل الاعتماد ({pendingQueue.length})
              </span>
              {pendingQueue.length > 0 && (
                <button
                  type="button"
                  onClick={() => setPendingQueue([])}
                  className="text-xs text-slate-500 hover:text-rose-600 flex items-center gap-1 cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" /> تفريغ القائمة
                </button>
              )}
            </div>

            {pendingQueue.length === 0 ? (
              <div className="text-center py-6 text-xs text-slate-400 border border-dashed border-slate-200 dark:border-slate-700 rounded-xl">
                لا توجد درجات قيد المراجعة بعد. انطق أو اكتب الدرجات لمراجعتها هنا قبل الحفظ.
              </div>
            ) : (
              <div className="space-y-2.5 max-h-64 overflow-y-auto">
                {evaluatedQueue.rows.map(({ item, rowIssues, consistency }) => {
                  const isConflicted = evaluatedQueue.conflictReport.blockedKeys.includes(item.id);
                  const rowConflict = evaluatedQueue.conflictReport.conflicts.find(
                    (c) =>
                      c.studentId === item.studentId &&
                      c.subjectId === item.subjectId &&
                      c.examId === item.examId
                  );
                  const hasCritical =
                    isConflicted || rowIssues.some((i) => i.severity === 'critical');
                  const hasWarn = rowIssues.some((i) => i.severity === 'warning');
                  return (
                    <div
                      key={item.id}
                      className={`p-3 rounded-xl border space-y-2 text-xs ${
                        hasCritical
                          ? 'bg-rose-50/50 dark:bg-rose-950/25 border-rose-300 dark:border-rose-800'
                          : item.isAmbiguous || hasWarn
                            ? 'bg-amber-50/60 dark:bg-amber-950/25 border-amber-300 dark:border-amber-800'
                            : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400 truncate">
                          المنطوق: «{item.rawText}»
                        </span>
                        <div className="flex items-center gap-2 shrink-0">
                          {(item.isAmbiguous || !item.studentId) && (
                            <span className="px-2 py-0.5 rounded bg-amber-100 dark:bg-amber-900/50 text-amber-900 dark:text-amber-200 font-bold text-[10px] flex items-center gap-1">
                              <AlertTriangle className="w-3 h-3" />
                              تشابه أسماء — حدد الطالب بدقة ({Math.round(item.confidence * 100)}%)
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={() =>
                              setPendingQueue((prev) => prev.filter((x) => x.id !== item.id))
                            }
                            aria-label="حذف السطر"
                            className="text-slate-400 hover:text-rose-600 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                        <select
                          aria-label="اختيار الطالب"
                          value={item.studentId}
                          onChange={(e) => {
                            const nextStuId = Number(e.target.value);
                            setPendingQueue((prev) =>
                              prev.map((x) =>
                                x.id === item.id
                                  ? {
                                      ...x,
                                      studentId: nextStuId,
                                      isAmbiguous: nextStuId === 0,
                                      ambiguityReason: nextStuId === 0 ? x.ambiguityReason : null,
                                    }
                                  : x
                              )
                            );
                          }}
                          className={`sm:col-span-2 min-h-[38px] px-2 py-1 rounded-lg border font-bold bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 ${
                            item.isAmbiguous || !item.studentId
                              ? 'border-amber-400'
                              : 'border-slate-300 dark:border-slate-700'
                          }`}
                        >
                          <option value={0}>— اختر الطالب بدقة —</option>
                          {item.candidates.length > 0 && (
                            <optgroup label="المرشحون الأقرب صوتياً">
                              {item.candidates.map((c) => (
                                <option key={`cand_${c.student.id}`} value={c.student.id}>
                                  {c.student.fullName} ({c.student.inquiryCode}) [{Math.round(c.confidence * 100)}%]
                                </option>
                              ))}
                            </optgroup>
                          )}
                          <optgroup label="طلبة الشعبة المختارة">
                            {scopedStudents.map((st) => (
                              <option key={`all_${st.id}`} value={st.id}>
                                {st.fullName} ({st.inquiryCode})
                              </option>
                            ))}
                          </optgroup>
                        </select>

                        <select
                          aria-label="المادة"
                          value={item.subjectId}
                          onChange={(e) => {
                            const nextSubId = Number(e.target.value);
                            setPendingQueue((prev) =>
                              prev.map((x) => (x.id === item.id ? { ...x, subjectId: nextSubId } : x))
                            );
                          }}
                          className="min-h-[38px] px-2 py-1 rounded-lg border border-slate-300 dark:border-slate-700 font-bold bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                        >
                          {scopedSubjects.map((sub) => (
                            <option key={sub.id} value={sub.id}>
                              {sub.name}
                            </option>
                          ))}
                        </select>

                        <div className="flex items-center gap-1.5">
                          <select
                            aria-label="الامتحان"
                            value={item.examId}
                            onChange={(e) => {
                              const nextExId = Number(e.target.value);
                              setPendingQueue((prev) =>
                                prev.map((x) => (x.id === item.id ? { ...x, examId: nextExId } : x))
                              );
                            }}
                            className="flex-1 min-h-[38px] px-2 py-1 rounded-lg border border-slate-300 dark:border-slate-700 font-bold bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                          >
                            {exams.map((ex) => (
                              <option key={ex.id} value={ex.id}>
                                {ex.name}
                              </option>
                            ))}
                          </select>
                          <input
                            aria-label="الدرجة"
                            type="text"
                            inputMode="decimal"
                            dir="ltr"
                            value={item.score}
                            onChange={(e) =>
                              setPendingQueue((prev) =>
                                prev.map((x) =>
                                  x.id === item.id ? { ...x, score: e.target.value } : x
                                )
                              )
                            }
                            className="w-20 min-h-[38px] px-2 py-1 text-center text-base font-extrabold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-[#0B1F3A] dark:text-white tabular-nums"
                          />
                        </div>
                      </div>

                      {(item.isAmbiguous || !item.studentId) && item.candidates.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                          <span className="text-[11px] font-bold text-amber-800 dark:text-amber-300">
                            {item.ambiguityReason || 'اختر الطالب المقصود:'}
                          </span>
                          {item.candidates.slice(0, 4).map((c) => (
                            <button
                              key={`cand_btn_${item.id}_${c.student.id}`}
                              type="button"
                              onClick={() =>
                                setPendingQueue((prev) =>
                                  prev.map((x) =>
                                    x.id === item.id
                                      ? {
                                          ...x,
                                          studentId: c.student.id,
                                          isAmbiguous: false,
                                          ambiguityReason: null,
                                        }
                                      : x
                                  )
                                )
                              }
                              className="px-2 py-1 rounded-lg bg-amber-100 dark:bg-amber-900/50 hover:bg-amber-200 dark:hover:bg-amber-800/70 border border-amber-300 dark:border-amber-700 text-[11px] font-bold text-[#0B1F3A] dark:text-amber-100 cursor-pointer"
                            >
                              {c.student.fullName} · {c.student.inquiryCode} ({Math.round(c.confidence * 100)}%)
                            </button>
                          ))}
                        </div>
                      )}

                      {isConflicted && rowConflict && (
                        <div className="text-[11px] font-bold text-rose-800 dark:text-rose-200 bg-rose-100/80 dark:bg-rose-900/40 rounded-lg px-2.5 py-1.5">
                          {rowConflict.message}
                        </div>
                      )}

                      {consistency && !consistency.isConsistent && (
                        <div className="text-[11px] font-bold text-amber-900 dark:text-amber-200 bg-amber-100/70 dark:bg-amber-900/40 rounded-lg px-2.5 py-1">
                          تباين في {consistency.targetExamName}: المحسوبة {consistency.calculatedScore} | المدخلة{' '}
                          {consistency.enteredScore} | الفرق {consistency.absDifference}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {(evaluatedQueue.allIssues.length > 0 || evaluatedQueue.comparisons.length > 0) && (
              <ValidationFeedbackPanel
                issues={evaluatedQueue.allIssues}
                consistencyComparisons={evaluatedQueue.comparisons}
                actorRole={actorRole}
                overrideReason={overrideReason}
                onOverrideReasonChange={setOverrideReason}
                title="تدقيق الدرجات قبل الاعتماد النهائي"
                compact
              />
            )}

            {pendingQueue.length > 0 && (
              <div className="flex items-center justify-end pt-2 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  disabled={saveBlocked}
                  onClick={() => void handleConfirmAll()}
                  className="min-h-[42px] px-5 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs sm:text-sm font-bold inline-flex items-center gap-2 cursor-pointer disabled:opacity-50 whitespace-nowrap"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>
                    {savingAll
                      ? 'جاري الحفظ...'
                      : `اعتماد وحفظ الدرجات المراجعة (${pendingQueue.length})`}
                  </span>
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
