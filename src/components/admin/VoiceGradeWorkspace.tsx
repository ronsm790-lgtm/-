import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  Mic,
  MicOff,
  RotateCcw,
  Send,
  Sparkles,
  Trash2,
  Volume2,
} from 'lucide-react';
import { apiFetch } from '../../lib/api.ts';
import { saveGradesToFirestore } from '../../lib/firestoreService.ts';
import {
  isSubjectExcludedForClass,
  isTeacherAllowedExamName,
  sortStudentsAlphabetically,
} from '../../lib/gradeRules.ts';
import { emitStudentGradeNotifications } from '../../lib/notificationsService.ts';
import {
  buildGradesSheetCacheKey,
  loadOfflineScopedData,
} from '../../lib/offlineCache.ts';
import { saveWithOfflineFallback } from '../../lib/offlineSync.ts';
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
  AdminUser,
  Exam,
  GradeConsistencyComparison,
  GradeRecord,
  GradeStatus,
  SchoolClass,
  Section,
  Student,
  Subject,
  ValidationIssue,
  VoiceMatchCandidate,
} from '../../types/school.ts';
import { ValidationFeedbackPanel } from './ValidationFeedbackPanel.tsx';

interface VoiceSheetRow {
  studentId: number;
  fullName: string;
  inquiryCode: string;
  sectionName: string;
  gradeId: number | null;
  score: number | null;
  status: GradeStatus;
  notes: string;
}

interface VoiceGradeReviewRow {
  id: string;
  rawTranscript: string;
  studentId: number;
  cleanedStudentQuery: string;
  candidates: VoiceMatchCandidate[];
  isAmbiguous: boolean;
  ambiguityReason: string | null;
  confidence: number;
  subjectId: number;
  subjectDetectedFromSpeech: boolean;
  examId: number;
  examDetectedFromSpeech: boolean;
  score: string;
  notes: string;
}

export interface VoiceGradeWorkspaceProps {
  currentAdmin: AdminUser;
  classes: SchoolClass[];
  sections: Section[];
  subjects: Subject[];
  exams: Exam[];
  selectedYearId?: number | null;
  canPublish?: boolean;
  defaultClassId?: number | string;
  defaultSectionId?: number | string;
  defaultSubjectId?: number | string;
  defaultExamId?: number | string;
  onChanged: () => void;
}

export function VoiceGradeWorkspace({
  currentAdmin,
  classes,
  sections,
  subjects,
  exams,
  selectedYearId = null,
  canPublish = false,
  defaultClassId,
  defaultSectionId,
  defaultSubjectId,
  defaultExamId,
  onChanged,
}: VoiceGradeWorkspaceProps) {
  const isTeacher = currentAdmin.role === 'teacher';

  const allowedClasses = useMemo(() => {
    if (!isTeacher) return classes;
    const ids = new Set((currentAdmin.assignments ?? []).map((a) => a.classId));
    return classes.filter((c) => ids.has(c.id));
  }, [classes, currentAdmin.assignments, isTeacher]);

  const [classId, setClassId] = useState<string>(
    defaultClassId
      ? String(defaultClassId)
      : allowedClasses[0]?.id
        ? String(allowedClasses[0].id)
        : ''
  );

  const allowedSections = useMemo(() => {
    const clsNum = Number(classId);
    const inClass = sections.filter((s) => s.classId === clsNum);
    if (!isTeacher) return inClass;
    const assigned = (currentAdmin.assignments ?? []).filter((a) => a.classId === clsNum);
    if (assigned.some((a) => a.sectionId === null)) return inClass;
    const secIds = new Set(assigned.map((a) => a.sectionId).filter((v): v is number => v !== null));
    return inClass.filter((s) => secIds.has(s.id));
  }, [classId, currentAdmin.assignments, isTeacher, sections]);

  const [sectionId, setSectionId] = useState<string>(
    defaultSectionId ? String(defaultSectionId) : ''
  );

  const selectedClassName = useMemo(
    () => allowedClasses.find((c) => String(c.id) === classId)?.name || '',
    [allowedClasses, classId]
  );

  const allowedSubjects = useMemo(() => {
    const clsNum = Number(classId);
    const forClass = subjects.filter((sub) => {
      if (sub.classId && clsNum && sub.classId !== clsNum) return false;
      if (isSubjectExcludedForClass(sub.name, selectedClassName)) return false;
      return true;
    });
    if (!isTeacher) return forClass;
    const secNum = sectionId ? Number(sectionId) : null;
    const subIds = new Set(
      (currentAdmin.assignments ?? [])
        .filter(
          (a) =>
            a.classId === clsNum &&
            (a.sectionId === null || secNum === null || a.sectionId === secNum)
        )
        .map((a) => a.subjectId)
    );
    return forClass.filter((sub) => subIds.has(sub.id));
  }, [classId, currentAdmin.assignments, isTeacher, sectionId, selectedClassName, subjects]);

  const allowedExams = useMemo(() => {
    if (!isTeacher) return exams;
    return exams.filter((ex) => isTeacherAllowedExamName(ex.name));
  }, [exams, isTeacher]);

  const [subjectId, setSubjectId] = useState<string>(
    defaultSubjectId ? String(defaultSubjectId) : ''
  );
  const [examId, setExamId] = useState<string>(
    defaultExamId ? String(defaultExamId) : ''
  );
  const [saveAsPublished, setSaveAsPublished] = useState<boolean>(false);

  useEffect(() => {
    if (!allowedClasses.some((c) => String(c.id) === classId)) {
      setClassId(allowedClasses[0] ? String(allowedClasses[0].id) : '');
    }
  }, [allowedClasses, classId]);

  useEffect(() => {
    if (!allowedSections.some((s) => String(s.id) === sectionId)) {
      setSectionId(allowedSections[0] ? String(allowedSections[0].id) : '');
    }
  }, [allowedSections, sectionId]);

  useEffect(() => {
    if (!allowedSubjects.some((s) => String(s.id) === subjectId)) {
      setSubjectId(allowedSubjects[0] ? String(allowedSubjects[0].id) : '');
    }
  }, [allowedSubjects, subjectId]);

  useEffect(() => {
    if (!allowedExams.some((e) => String(e.id) === examId)) {
      setExamId(allowedExams[0] ? String(allowedExams[0].id) : '');
    }
  }, [allowedExams, examId]);

  const [rows, setRows] = useState<VoiceSheetRow[]>([]);
  const [yearGrades, setYearGrades] = useState<GradeRecord[]>([]);
  const [loadingSheet, setLoadingSheet] = useState(false);

  const [speechSupported, setSpeechSupported] = useState(true);
  const [speechLang, setSpeechLang] = useState<'ar-IQ' | 'ar-SA'>('ar-IQ');
  const [isListening, setIsListening] = useState(false);
  const isListeningRef = useRef(false);
  const recognitionRef = useRef<any>(null);

  const [transcript, setTranscript] = useState('');
  const [manualCommand, setManualCommand] = useState('');
  const [statusMessage, setStatusMessage] = useState(
    'انطق اسم الطالب والمادة والامتحان والدرجة (أو الاسم والدرجة)، لتُعرض في جدول المراجعة قبل الحفظ.'
  );

  // Editable review queue — NO automatic save from speech
  const [reviewQueue, setReviewQueue] = useState<VoiceGradeReviewRow[]>([]);
  const [overrideReason, setOverrideReason] = useState('');
  const [savingBatch, setSavingBatch] = useState(false);
  const [batchFeedback, setBatchFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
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

  const loadRosterAndSnapshot = useCallback(async () => {
    if (!classId || !sectionId || !subjectId || !examId) {
      setRows([]);
      return;
    }
    setLoadingSheet(true);
    const cacheKey = buildGradesSheetCacheKey({
      yearId: selectedYearId,
      classId,
      sectionId,
      subjectId,
      examId,
    });
    const cached = loadOfflineScopedData<{ maxScore: number; rows: any[] }>(cacheKey);
    if (cached?.rows) {
      setRows(
        sortStudentsAlphabetically(
          cached.rows.map((r: any) => ({
            studentId: Number(r.studentId),
            fullName: String(r.fullName),
            inquiryCode: String(r.inquiryCode),
            sectionName: String(r.sectionName || ''),
            gradeId: r.gradeId ?? null,
            score: r.score === '' || r.score === null || r.score === undefined ? null : Number(r.score),
            status: (r.status || 'draft') as GradeStatus,
            notes: String(r.notes || ''),
          }))
        )
      );
    }

    try {
      const yearQs = selectedYearId ? `&yearId=${selectedYearId}` : '';
      const yearOnlyQs = selectedYearId ? `?yearId=${selectedYearId}` : '';
      const [data, snapshotData] = await Promise.all([
        apiFetch<{
          subject: { id: number; name: string; maxScore: number };
          rows: Array<{
            studentId: number;
            fullName: string;
            inquiryCode: string;
            sectionName: string;
            gradeId: number | null;
            score: number | null;
            status: GradeStatus;
            notes: string;
          }>;
        }>(
          `/api/admin/grades/batch?classId=${classId}&sectionId=${sectionId}&subjectId=${subjectId}&examId=${examId}${yearQs}`
        ),
        apiFetch<{ grades: GradeRecord[] }>(`/api/admin/grades/year-snapshot${yearOnlyQs}`).catch(
          () => ({ grades: [] })
        ),
      ]);
      setRows(sortStudentsAlphabetically(data.rows));
      setYearGrades(snapshotData.grades || []);
    } catch {
      // keep cache if offline
    } finally {
      setLoadingSheet(false);
    }
  }, [classId, examId, sectionId, selectedYearId, subjectId]);

  useEffect(() => {
    void loadRosterAndSnapshot();
  }, [loadRosterAndSnapshot]);

  const rosterAsStudents = useMemo<Student[]>(() => {
    const clsObj = allowedClasses.find((c) => String(c.id) === classId);
    const secObj = allowedSections.find((s) => String(s.id) === sectionId);
    return rows.map((r) => ({
      id: r.studentId,
      academicYearId: selectedYearId ?? 1,
      fullName: r.fullName,
      inquiryCode: r.inquiryCode,
      classId: Number(classId) || 0,
      className: clsObj?.name || '',
      sectionId: Number(sectionId) || 0,
      sectionName: r.sectionName || secObj?.name || '',
      isActive: true,
      notes: '',
      createdAt: '',
      updatedAt: '',
    }));
  }, [allowedClasses, allowedSections, classId, rows, sectionId, selectedYearId]);

  const scopeValidation = useMemo(
    () =>
      validateVoiceEntryScope({
        classId,
        sectionId,
        subjectId,
        examId,
      }),
    [classId, examId, sectionId, subjectId]
  );

  const enqueueCommandText = useCallback(
    (rawText: string) => {
      const clean = rawText.trim();
      if (!clean) return;
      if (!scopeValidation.valid) {
        setStatusMessage(
          scopeValidation.message || 'يرجى تحديد الصف والشعبة والمادة والامتحان أولاً.'
        );
        return;
      }
      setBatchFeedback(null);

      const parsed = parseVoiceGradeCommand({
        rawTranscript: clean,
        students: rosterAsStudents,
        subjects: allowedSubjects,
        exams: allowedExams,
        defaultSubjectId: Number(subjectId) || null,
        defaultExamId: Number(examId) || null,
        preferredClassId: Number(classId) || null,
        preferredSectionId: Number(sectionId) || null,
      });

      const entry: VoiceGradeReviewRow = {
        id: `vg_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        rawTranscript: clean,
        studentId: parsed.selectedStudent?.id ?? 0,
        cleanedStudentQuery: parsed.cleanedStudentQuery,
        candidates: parsed.candidates,
        isAmbiguous: parsed.isAmbiguous || !parsed.selectedStudent,
        ambiguityReason: parsed.ambiguityReason,
        confidence: parsed.confidence,
        subjectId: parsed.subject?.id ?? (Number(subjectId) || allowedSubjects[0]?.id || 0),
        subjectDetectedFromSpeech: parsed.subjectDetectedFromSpeech,
        examId: parsed.exam?.id ?? (Number(examId) || allowedExams[0]?.id || 0),
        examDetectedFromSpeech: parsed.examDetectedFromSpeech,
        score: parsed.score !== null ? String(parsed.score) : '',
        notes: 'رصد صوتي مراجع',
      };

      setReviewQueue((prev) => [entry, ...prev]);

      if (parsed.isAmbiguous || !parsed.selectedStudent) {
        setStatusMessage(
          parsed.ambiguityReason ||
            `لم يُحسم اسم الطالب في "${clean}" — يرجى اختيار الطالب بدقة من المرشحين في جدول المراجعة.`
        );
      } else {
        setStatusMessage(
          `أُدرج في جدول المراجعة: ${parsed.selectedStudent.fullName} — الدرجة ${parsed.score ?? '؟'} (لن تُحفظ إلا بعد المراجعة والاعتماد).`
        );
      }
    },
    [
      allowedExams,
      allowedSubjects,
      classId,
      examId,
      rosterAsStudents,
      scopeValidation,
      sectionId,
      subjectId,
    ]
  );

  const enqueueRef = useRef(enqueueCommandText);
  enqueueRef.current = enqueueCommandText;

  const startRecognitionWithLang = useCallback((lang: 'ar-IQ' | 'ar-SA') => {
    const SpeechRecognition =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRecognition) {
      setSpeechSupported(false);
      setIsListening(false);
      isListeningRef.current = false;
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
      recognition.maxAlternatives = 1;

      recognition.onstart = () => {
        setIsListening(true);
        isListeningRef.current = true;
        setStatusMessage('الميكروفون يعمل... انطق اسم الطالب، المادة، الامتحان، والدرجة (لن تُحفظ تلقائياً).');
      };

      recognition.onresult = (event: any) => {
        let interim = '';
        let finalSegment = '';
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const res = event.results[i];
          if (res.isFinal) {
            finalSegment += `${res[0].transcript} `;
          } else {
            interim += res[0].transcript;
          }
        }
        const combinedDisplay = (finalSegment || interim).trim();
        if (combinedDisplay) setTranscript(combinedDisplay);
        if (finalSegment.trim()) {
          enqueueRef.current(finalSegment.trim());
        }
      };

      recognition.onerror = (err: any) => {
        const code = String(err?.error || '');
        if (code === 'language-not-supported' && lang === 'ar-IQ') {
          setSpeechLang('ar-SA');
          startRecognitionWithLang('ar-SA');
          return;
        }
        if (code === 'not-allowed' || code === 'service-not-allowed') {
          isListeningRef.current = false;
          setIsListening(false);
          setStatusMessage('تم رفض إذن الميكروفون؛ يمكنك الاستمرار بالإدخال النصي أو ميكروفون الكيبورد.');
          return;
        }
        if (code === 'audio-capture' || code === 'network') {
          isListeningRef.current = false;
          setIsListening(false);
          setStatusMessage('خدمة الميكروفون غير متوفرة حالياً — استخدم الإدخال النصي أدناه.');
          return;
        }
        if (code !== 'no-speech' && code !== 'aborted') {
          setStatusMessage(`تنبيه التعرف الصوتي (${code}) — يمكنك المتابعة عبر الإدخال السريع.`);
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
      setStatusMessage('تعذر تشغيل التعرف الصوتي؛ يمكنك الإدخال النصي المباشر أدناه.');
    }
  }, []);

  const stopListening = useCallback(() => {
    isListeningRef.current = false;
    setIsListening(false);
    try {
      recognitionRef.current?.stop();
    } catch {
      // ignore
    }
    setStatusMessage('تم إيقاف الميكروفون.');
  }, []);

  const handleManualSubmit = (e: FormEvent) => {
    e.preventDefault();
    const clean = manualCommand.trim();
    if (!clean) return;
    setTranscript(clean);
    setManualCommand('');
    enqueueCommandText(clean);
  };

  // Validate every review row + check Iraqi deterministic consistency
  const evaluatedReview = useMemo(() => {
    const allIssues: ValidationIssue[] = [];
    const consistencyComparisons: GradeConsistencyComparison[] = [];

    const items = reviewQueue.map((row) => {
      const stu = rosterAsStudents.find((s) => s.id === row.studentId) ?? null;
      const sub = subjects.find((s) => s.id === row.subjectId) ?? null;
      const ex = exams.find((e) => e.id === row.examId) ?? null;

      const rowIssues: ValidationIssue[] = [];
      let consistency: GradeConsistencyComparison | null = null;
      let parsedScore: number | null = null;

      if (!stu) {
        rowIssues.push({
          id: `vg_no_stu_${row.id}`,
          code: 'VOICE_STUDENT_UNRESOLVED',
          severity: 'critical',
          entityType: 'grade',
          recordLabel: row.cleanedStudentQuery || row.rawTranscript,
          message: `لم يتم تحديد الطالب لعبارة "${row.rawTranscript}" — اختر الطالب من القائمة.`,
          canAdminOverride: false,
        });
      }

      if (!sub || !ex) {
        rowIssues.push({
          id: `vg_no_ctx_${row.id}`,
          code: 'VOICE_CONTEXT_MISSING',
          severity: 'critical',
          entityType: 'grade',
          recordLabel: stu?.fullName || row.rawTranscript,
          message: 'يرجى اختيار المادة والامتحان لهذا السطر.',
          canAdminOverride: false,
        });
      }

      if (stu && sub && ex) {
        // Merge any other queued grades for same student+subject so multi-row review catches consistency live
        const queuedOverrideMap = new Map<number, number>();
        for (const other of reviewQueue) {
          if (other.id !== row.id && other.studentId === stu.id && other.subjectId === sub.id) {
            const num = Number(other.score);
            if (other.score.trim() !== '' && Number.isFinite(num)) {
              queuedOverrideMap.set(other.examId, num);
            }
          }
        }

        const res = validateGradeEntryAndConsistency({
          student: stu,
          subject: sub,
          exam: ex,
          rawScore: row.score,
          allStudentSubjectGrades: yearGrades.filter(
            (g) => g.studentId === stu.id && g.subjectId === sub.id
          ),
          allExams: exams,
          actorRole: currentAdmin.role,
          teacherAssignments: currentAdmin.assignments,
          overrideScoresByExamId: queuedOverrideMap,
        });
        rowIssues.push(...res.issues);
        consistency = res.consistency;
        parsedScore = res.parsedScore;
        if (consistency && !consistency.isConsistent) {
          consistencyComparisons.push(consistency);
        }
      }

      if (parsedScore === null && !rowIssues.some((i) => i.code === 'GRADE_OUT_OF_RANGE')) {
        rowIssues.push({
          id: `vg_empty_score_${row.id}`,
          code: 'VOICE_SCORE_REQUIRED',
          severity: 'critical',
          entityType: 'grade',
          recordLabel: stu?.fullName || row.rawTranscript,
          message: 'يرجى إدخال درجة رقمية صالحة قبل الحفظ.',
          canAdminOverride: false,
        });
      }

      allIssues.push(...rowIssues);
      return { row, stu, sub, ex, rowIssues, consistency, parsedScore };
    });

    const existingMap = new Map<
      string,
      { studentId: number; subjectId: number; examId: number; score: number | null }
    >();
    for (const g of yearGrades) {
      existingMap.set(`${g.studentId}::${g.subjectId}::${g.examId}`, {
        studentId: g.studentId,
        subjectId: g.subjectId,
        examId: g.examId,
        score: g.score,
      });
    }
    const currentSubNum = Number(subjectId);
    const currentExNum = Number(examId);
    if (currentSubNum && currentExNum) {
      for (const r of rows) {
        if (r.score === null) continue;
        const k = `${r.studentId}::${currentSubNum}::${currentExNum}`;
        if (!existingMap.has(k)) {
          existingMap.set(k, {
            studentId: r.studentId,
            subjectId: currentSubNum,
            examId: currentExNum,
            score: r.score,
          });
        }
      }
    }

    const conflictReport = detectVoiceGradeConflicts({
      entries: reviewQueue.map((row) => {
        const stu = rosterAsStudents.find((s) => s.id === row.studentId);
        const trimmed = row.score.trim();
        const num = trimmed === '' ? null : Number(trimmed);
        return {
          key: row.id,
          studentId: row.studentId,
          studentName: stu?.fullName || row.cleanedStudentQuery || row.rawTranscript,
          subjectId: row.subjectId,
          examId: row.examId,
          score: num !== null && Number.isFinite(num) ? num : null,
        };
      }),
      existingGrades: Array.from(existingMap.values()),
    });

    const gate = evaluateValidationGate(allIssues, currentAdmin.role, overrideReason);
    return { items, allIssues, consistencyComparisons, conflictReport, gate };
  }, [
    currentAdmin.assignments,
    currentAdmin.role,
    examId,
    exams,
    overrideReason,
    reviewQueue,
    rosterAsStudents,
    rows,
    subjectId,
    subjects,
    yearGrades,
  ]);

  const handleConfirmAndSaveReviewQueue = async () => {
    if (reviewQueue.length === 0) return;
    if (!scopeValidation.valid) {
      setBatchFeedback({
        type: 'error',
        text: scopeValidation.message || 'يرجى تحديد الصف والشعبة والمادة والامتحان أولاً.',
      });
      return;
    }
    if (evaluatedReview.conflictReport.hasBlockingConflict) {
      setBatchFeedback({
        type: 'error',
        text:
          evaluatedReview.conflictReport.conflicts[0]?.message ||
          'يوجد تعارض أو تكرار بدرجتين مختلفتين لنفس الطالب — تم إيقاف الحفظ حتى المعالجة.',
      });
      return;
    }
    if (!evaluatedReview.gate.canSave) {
      setBatchFeedback({
        type: 'error',
        text:
          evaluatedReview.gate.blockingMessage ||
          'يرجى تصحيح الأخطاء الحرجة أو كتابة سبب التجاوز الإداري قبل الحفظ.',
      });
      return;
    }

    setSavingBatch(true);
    setBatchFeedback(null);
    const targetStatus: GradeStatus = canPublish && saveAsPublished ? 'published' : 'draft';

    try {
      // Group by subjectId + examId so each batch saves via /api/admin/grades/save cleanly
      const grouped = new Map<
        string,
        {
          subjectId: number;
          examId: number;
          entries: Array<{
            studentId: number;
            inquiryCode: string;
            fullName: string;
            score: number;
            notes: string;
          }>;
        }
      >();

      for (const item of evaluatedReview.items) {
        if (!item.stu || !item.sub || !item.ex || item.parsedScore === null) continue;
        const key = `${item.sub.id}:${item.ex.id}`;
        const bucket = grouped.get(key) ?? {
          subjectId: item.sub.id,
          examId: item.ex.id,
          entries: [],
        };
        bucket.entries.push({
          studentId: item.stu.id,
          inquiryCode: item.stu.inquiryCode,
          fullName: item.stu.fullName,
          score: item.parsedScore,
          notes: item.row.notes || 'رصد صوتي مراجع ومعتمد',
        });
        grouped.set(key, bucket);
      }

      let savedTotal = 0;
      for (const bucket of grouped.values()) {
        await saveWithOfflineFallback(
          '/api/admin/grades/save',
          'POST',
          {
            yearId: selectedYearId ?? undefined,
            subjectId: bucket.subjectId,
            examId: bucket.examId,
            ...(overrideReason.trim() ? { overrideReason: overrideReason.trim() } : {}),
            entries: bucket.entries.map((e) => ({
              studentId: e.studentId,
              score: e.score,
              status: targetStatus,
              notes: e.notes,
            })),
          },
          `اعتماد درجات صوتية (${bucket.entries.length})`
        );

        const subjectName = subjects.find((s) => s.id === bucket.subjectId)?.name || '';
        const examName = exams.find((e) => e.id === bucket.examId)?.name || '';
        try {
          await saveGradesToFirestore(
            bucket.entries.map((e) => ({
              academicYearId: selectedYearId ?? 1,
              subjectId: bucket.subjectId,
              subjectName,
              examId: bucket.examId,
              examName,
              inquiryCode: e.inquiryCode,
              studentName: e.fullName,
              score: e.score,
              status: targetStatus,
              notes: e.notes,
              updatedBy: currentAdmin.username,
            }))
          );
        } catch {
          // best-effort secondary mirror
        }

        if (targetStatus === 'published') {
          void emitStudentGradeNotifications({
            actorName: currentAdmin.fullName || currentAdmin.username,
            action: 'published',
            items: bucket.entries.map((e) => ({
              studentNationalId: e.inquiryCode,
              studentName: e.fullName,
              subjectId: bucket.subjectId,
              subjectName,
              examId: bucket.examId,
              examName,
              score: e.score,
              status: targetStatus,
            })),
          });
        }

        savedTotal += bucket.entries.length;
      }

      setReviewQueue([]);
      setOverrideReason('');
      setBatchFeedback({
        type: 'success',
        text: `تم اعتماد وحفظ ${savedTotal} درجة بنجاح بعد المراجعة اليدوية.`,
      });
      await loadRosterAndSnapshot();
      onChanged();
    } catch (err: any) {
      setBatchFeedback({
        type: 'error',
        text: err?.message || 'تعذر حفظ الدرجات المراجعة.',
      });
    } finally {
      setSavingBatch(false);
    }
  };

  const currentClassName =
    allowedClasses.find((c) => String(c.id) === classId)?.name || 'غير محدد';
  const currentSectionName =
    allowedSections.find((s) => String(s.id) === sectionId)?.name || 'غير محددة';
  const currentSubjectName =
    allowedSubjects.find((s) => String(s.id) === subjectId)?.name || 'غير محددة';
  const currentExamName = allowedExams.find((e) => String(e.id) === examId)?.name || 'غير محدد';
  const canSubmitVoice = scopeValidation.valid && rows.length > 0;
  const saveBlocked =
    savingBatch ||
    !scopeValidation.valid ||
    !evaluatedReview.gate.canSave ||
    evaluatedReview.conflictReport.hasBlockingConflict;

  return (
    <div className="space-y-4">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 space-y-4 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-3">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-xl bg-[#0B1F3A] text-[#C59B27] flex items-center justify-center shrink-0">
              <Mic className="w-6 h-6" />
            </div>
            <div>
              <h3 className="font-display text-base sm:text-lg font-extrabold text-[#0B1F3A] dark:text-white flex items-center gap-1.5">
                <span>الإدخال الصوتي للدرجات (جدول المراجعة والاعتماد)</span>
                <Sparkles className="w-4 h-4 text-[#C59B27]" />
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                اختر الصف والشعبة والمادة والامتحان أولاً، مع منع حفظ الدرجات المتعارضة وحسم تشابه الأسماء بدقة.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setSpeechLang((l) => (l === 'ar-IQ' ? 'ar-SA' : 'ar-IQ'))}
            className="min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-bold text-[#0B1F3A] dark:text-slate-100 cursor-pointer whitespace-nowrap"
          >
            لهجة النطق: {speechLang === 'ar-IQ' ? 'العربية (العراق)' : 'العربية القياسية'}
          </button>
        </div>

        {/* Selectors Row (All 4 Required) */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <label htmlFor="voice-grade-class" className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1">
              1. الصف الدراسي <span className="text-rose-600">*</span>
            </label>
            <div className="relative">
              <select
                id="voice-grade-class"
                value={classId}
                onChange={(e) => setClassId(e.target.value)}
                disabled={isListening}
                className="min-h-[42px] w-full appearance-none pr-3 pl-8 py-2 text-xs font-bold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 disabled:opacity-60"
              >
                {allowedClasses.length === 0 && <option value="">— اختر الصف —</option>}
                {allowedClasses.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
              <ChevronDown className="w-4 h-4 text-slate-500 pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2" />
            </div>
          </div>

          <div>
            <label htmlFor="voice-grade-section" className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1">
              2. الشعبة <span className="text-rose-600">*</span>
            </label>
            <div className="relative">
              <select
                id="voice-grade-section"
                value={sectionId}
                onChange={(e) => setSectionId(e.target.value)}
                disabled={isListening}
                className="min-h-[42px] w-full appearance-none pr-3 pl-8 py-2 text-xs font-bold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 disabled:opacity-60"
              >
                {allowedSections.length === 0 && <option value="">— اختر الشعبة —</option>}
                {allowedSections.map((s) => (
                  <option key={s.id} value={s.id}>
                    شعبة {s.name}
                  </option>
                ))}
              </select>
              <ChevronDown className="w-4 h-4 text-slate-500 pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2" />
            </div>
          </div>

          <div>
            <label htmlFor="voice-grade-subject" className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1">
              3. المادة الدراسية <span className="text-rose-600">*</span>
            </label>
            <div className="relative">
              <select
                id="voice-grade-subject"
                value={subjectId}
                onChange={(e) => setSubjectId(e.target.value)}
                disabled={isListening}
                className="min-h-[42px] w-full appearance-none pr-3 pl-8 py-2 text-xs font-bold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 disabled:opacity-60"
              >
                {allowedSubjects.length === 0 && <option value="">— اختر المادة —</option>}
                {allowedSubjects.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
              <ChevronDown className="w-4 h-4 text-slate-500 pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2" />
            </div>
          </div>

          <div>
            <label htmlFor="voice-grade-exam" className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1">
              4. الامتحان <span className="text-rose-600">*</span>
            </label>
            <div className="relative">
              <select
                id="voice-grade-exam"
                value={examId}
                onChange={(e) => setExamId(e.target.value)}
                disabled={isListening}
                className="min-h-[42px] w-full appearance-none pr-3 pl-8 py-2 text-xs font-bold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 disabled:opacity-60"
              >
                {allowedExams.length === 0 && <option value="">— اختر الامتحان —</option>}
                {allowedExams.map((ex) => (
                  <option key={ex.id} value={ex.id}>
                    {ex.name}
                  </option>
                ))}
              </select>
              <ChevronDown className="w-4 h-4 text-slate-500 pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2" />
            </div>
          </div>
        </div>

        {/* Active Scope Summary */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 text-xs">
          <div className="flex flex-wrap items-center gap-2 font-bold text-[#0B1F3A] dark:text-slate-100">
            <span>النطاق النشط:</span>
            <span className="px-2 py-0.5 rounded-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700">
              {currentClassName} — شعبة {currentSectionName}
            </span>
            <span className="px-2 py-0.5 rounded-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700">
              {currentSubjectName}
            </span>
            <span className="px-2 py-0.5 rounded-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700">
              {currentExamName}
            </span>
          </div>
          {!scopeValidation.valid && (
            <span className="text-rose-700 dark:text-rose-400 font-bold">{scopeValidation.message}</span>
          )}
        </div>

        {canPublish && (
          <label className="inline-flex items-center gap-2 text-xs font-bold text-[#0B1F3A] dark:text-slate-200 cursor-pointer">
            <input
              type="checkbox"
              checked={saveAsPublished}
              onChange={(e) => setSaveAsPublished(e.target.checked)}
            />
            <span>نشر الدرجات المعتمدة للطالب وولي الأمر عند التأكيد (وإلا تُحفظ كمسودة)</span>
          </label>
        )}

        {/* Microphone Control Area */}
        <div className="rounded-2xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-800 p-4 sm:p-5 flex flex-col items-center text-center gap-3">
          {speechSupported ? (
            <button
              type="button"
              disabled={!canSubmitVoice}
              onClick={() => (isListening ? stopListening() : startRecognitionWithLang(speechLang))}
              className={`min-h-[54px] px-7 py-3 rounded-2xl font-extrabold text-sm sm:text-base flex items-center gap-2.5 shadow-md transition-all cursor-pointer disabled:opacity-50 ${
                isListening
                  ? 'bg-rose-600 hover:bg-rose-700 text-white ring-4 ring-rose-500/20'
                  : 'bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white'
              }`}
            >
              {isListening ? (
                <>
                  <MicOff className="w-6 h-6" />
                  <span>إيقاف الاستماع الصوتي</span>
                </>
              ) : (
                <>
                  <Mic className="w-6 h-6 text-[#C59B27]" />
                  <span>تفعيل الميكروفون للإملاء للمراجعة</span>
                </>
              )}
            </button>
          ) : (
            <div className="text-xs font-bold text-amber-800 dark:text-amber-200 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 rounded-xl px-4 py-2.5 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>التعرف الصوتي المباشر غير متوفر؛ استخدم خانة الإملاء السريع بالأسفل دون تعطيل الإدخال اليدوي.</span>
            </div>
          )}

          <p className="text-xs font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
            <Volume2 className={`w-4 h-4 shrink-0 ${isListening ? 'text-emerald-600' : 'text-slate-400'}`} />
            <span>{statusMessage}</span>
          </p>

          {transcript && (
            <div className="w-full max-w-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-3.5 py-2 text-xs text-slate-600 dark:text-slate-300">
              آخر جملة منطوقة: <strong className="text-[#0B1F3A] dark:text-white">«{transcript}»</strong>
            </div>
          )}

          <form onSubmit={handleManualSubmit} className="w-full max-w-2xl flex flex-wrap gap-2 pt-1">
            <input
              type="text"
              value={manualCommand}
              onChange={(e) => setManualCommand(e.target.value)}
              placeholder="مثال: مصطفى كريم جاسم 92"
              aria-label="إدخال عبارة الدرجة للمراجعة"
              className="flex-1 min-w-[220px] min-h-[42px] px-3.5 py-2 text-xs sm:text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#1E4E8C]"
            />
            <button
              type="submit"
              disabled={!manualCommand.trim() || !canSubmitVoice}
              className="min-h-[42px] inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white text-xs font-bold cursor-pointer disabled:opacity-45 whitespace-nowrap"
            >
              <Send className="w-4 h-4 text-[#C59B27]" />
              <span>إضافة لجدول المراجعة</span>
            </button>
          </form>
        </div>
      </div>

      {batchFeedback && (
        <div
          role="status"
          className={`p-3.5 rounded-xl border text-xs sm:text-sm font-bold flex items-center gap-2 ${
            batchFeedback.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900 dark:bg-emerald-950/40 dark:border-emerald-800 dark:text-emerald-200'
              : 'bg-rose-50 border-rose-200 text-rose-800 dark:bg-rose-950/40 dark:border-rose-800 dark:text-rose-200'
          }`}
        >
          {batchFeedback.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0" />
          )}
          <span>{batchFeedback.text}</span>
        </div>
      )}

      {/* Dual-Grade / Conflict Blocker Alert */}
      {evaluatedReview.conflictReport.hasBlockingConflict && (
        <div
          role="alert"
          className="p-4 rounded-2xl border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 text-rose-900 dark:text-rose-200 space-y-2 shadow-xs"
        >
          <div className="flex items-center gap-2 font-extrabold text-sm">
            <AlertTriangle className="w-5 h-5 text-rose-600 dark:text-rose-400 shrink-0" />
            <span>تم إيقاف الحفظ: تعارض أو رصد درجتين مختلفتين لنفس الطالب</span>
          </div>
          <ul className="space-y-1 text-xs font-bold pr-6 list-disc">
            {evaluatedReview.conflictReport.conflicts.map((c, idx) => (
              <li key={`${c.type}_${c.studentId}_${idx}`}>{c.message}</li>
            ))}
          </ul>
        </div>
      )}

      {/* Editable Review Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 space-y-4 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-3">
          <div>
            <h4 className="font-display text-sm sm:text-base font-extrabold text-[#0B1F3A] dark:text-white">
              جدول مراجعة الدرجات المستخرجة قبل الحفظ ({reviewQueue.length})
            </h4>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              تظهر هنا حالات تشابه الأسماء وتعارض الدرجات؛ لن يتم حفظ أي درجة عند وجود تعارض أو عدم حسم الاسم.
            </p>
          </div>
          <div className="flex items-center gap-2">
            {reviewQueue.length > 0 && (
              <button
                type="button"
                onClick={() => setReviewQueue([])}
                className="text-xs font-bold text-slate-500 hover:text-rose-600 inline-flex items-center gap-1 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>تفريغ القائمة</span>
              </button>
            )}
          </div>
        </div>

        {reviewQueue.length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-slate-400 py-8 text-center border border-dashed border-slate-200 dark:border-slate-700 rounded-xl">
            لا توجد درجات قيد المراجعة بعد. انطق أو اكتب عبارة لإضافتها هنا ومراجعتها قبل الحفظ.
          </p>
        ) : (
          <div className="overflow-x-auto border border-slate-200 dark:border-slate-700 rounded-xl">
            <table className="w-full text-xs border-collapse text-center">
              <thead>
                <tr className="bg-slate-50 dark:bg-slate-800 border-b border-slate-200 dark:border-slate-700 font-bold text-slate-700 dark:text-slate-200">
                  <th className="px-3 py-2.5 text-center">النص المنطوق</th>
                  <th className="px-3 py-2.5 text-center min-w-[230px]">الطالب المطابق</th>
                  <th className="px-3 py-2.5 text-center min-w-[140px]">المادة</th>
                  <th className="px-3 py-2.5 text-center min-w-[140px]">الامتحان</th>
                  <th className="px-3 py-2.5 text-center w-28">الدرجة</th>
                  <th className="px-3 py-2.5 text-center min-w-[190px]">التدقيق والاتساق</th>
                  <th className="px-2 py-2.5 text-center w-12">حذف</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {evaluatedReview.items.map(({ row, rowIssues, consistency }) => {
                  const isConflicted = evaluatedReview.conflictReport.blockedKeys.includes(row.id);
                  const rowConflict = evaluatedReview.conflictReport.conflicts.find(
                    (c) =>
                      c.studentId === row.studentId &&
                      c.subjectId === row.subjectId &&
                      c.examId === row.examId
                  );
                  const hasCritical =
                    isConflicted || rowIssues.some((i) => i.severity === 'critical');
                  const hasWarn = rowIssues.some((i) => i.severity === 'warning');
                  return (
                    <tr
                      key={row.id}
                      className={
                        hasCritical
                          ? 'bg-rose-50/50 dark:bg-rose-950/25'
                          : row.isAmbiguous || hasWarn
                            ? 'bg-amber-50/50 dark:bg-amber-950/25'
                            : 'bg-white dark:bg-slate-900'
                      }
                    >
                      <td
                        className="px-3 py-2 text-center text-slate-600 dark:text-slate-300 max-w-[180px] truncate"
                        title={row.rawTranscript}
                      >
                        «{row.rawTranscript}»
                      </td>
                      <td className="px-3 py-2 space-y-1.5 text-center">
                        <select
                          aria-label={`الطالب للسطر ${row.rawTranscript}`}
                          value={row.studentId}
                          onChange={(e) => {
                            const nextId = Number(e.target.value);
                            setReviewQueue((prev) =>
                              prev.map((x) =>
                                x.id === row.id
                                  ? {
                                      ...x,
                                      studentId: nextId,
                                      isAmbiguous: nextId === 0,
                                      ambiguityReason: nextId === 0 ? x.ambiguityReason : null,
                                    }
                                  : x
                              )
                            );
                          }}
                          className={`w-full min-h-[38px] px-2 py-1 rounded-lg border font-bold bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 text-center ${
                            row.isAmbiguous || !row.studentId
                              ? 'border-amber-400 ring-1 ring-amber-300'
                              : 'border-slate-300 dark:border-slate-700'
                          }`}
                        >
                          <option value={0}>— اختر الطالب بدقة —</option>
                          {row.candidates.length > 0 && (
                            <optgroup label="المرشحون الأقرب صوتياً">
                              {row.candidates.map((c) => (
                                <option key={`cand_${c.student.id}`} value={c.student.id}>
                                  {c.student.fullName} — شعبة {c.student.sectionName} ({c.student.inquiryCode}) [{Math.round(c.confidence * 100)}%]
                                </option>
                              ))}
                            </optgroup>
                          )}
                          <optgroup label="كل طلبة الشعبة المختارة">
                            {rosterAsStudents.map((st) => (
                              <option key={`stu_${st.id}`} value={st.id}>
                                {st.fullName} ({st.inquiryCode})
                              </option>
                            ))}
                          </optgroup>
                        </select>

                        {(row.isAmbiguous || !row.studentId) && (
                          <div className="space-y-1 text-center">
                            <span className="inline-flex items-center justify-center gap-1 text-[11px] font-bold text-amber-800 dark:text-amber-300">
                              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                              <span>
                                {row.ambiguityReason ||
                                  `تطابق غير حاسم (${Math.round(row.confidence * 100)}%) — اختر الطالب بدقة`}
                              </span>
                            </span>
                            {row.candidates.length > 0 && (
                              <div className="flex flex-wrap justify-center gap-1 pt-0.5">
                                {row.candidates.slice(0, 4).map((c) => (
                                  <button
                                    key={`pick_${row.id}_${c.student.id}`}
                                    type="button"
                                    onClick={() =>
                                      setReviewQueue((prev) =>
                                        prev.map((x) =>
                                          x.id === row.id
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
                                    className="px-2 py-1 rounded-lg bg-amber-100/80 dark:bg-amber-900/40 hover:bg-amber-200 dark:hover:bg-amber-800/60 border border-amber-300 dark:border-amber-700 text-[11px] font-bold text-[#0B1F3A] dark:text-amber-100 cursor-pointer"
                                  >
                                    {c.student.fullName} · {c.student.inquiryCode} ({Math.round(c.confidence * 100)}%)
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-2 text-center">
                        <select
                          aria-label="المادة"
                          value={row.subjectId}
                          onChange={(e) => {
                            const nextSubId = Number(e.target.value);
                            setReviewQueue((prev) =>
                              prev.map((x) => (x.id === row.id ? { ...x, subjectId: nextSubId } : x))
                            );
                          }}
                          className="w-full min-h-[38px] px-2 py-1 rounded-lg border border-slate-300 dark:border-slate-700 font-bold bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 text-center"
                        >
                          {allowedSubjects.map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.name}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="px-3 py-2 text-center">
                        <select
                          aria-label="الامتحان"
                          value={row.examId}
                          onChange={(e) => {
                            const nextExId = Number(e.target.value);
                            setReviewQueue((prev) =>
                              prev.map((x) => (x.id === row.id ? { ...x, examId: nextExId } : x))
                            );
                          }}
                          className="w-full min-h-[38px] px-2 py-1 rounded-lg border border-slate-300 dark:border-slate-700 font-bold bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 text-center"
                        >
                          {allowedExams.map((ex) => (
                            <option key={ex.id} value={ex.id}>
                              {ex.name}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="px-3 py-2 text-center">
                        <input
                          aria-label="الدرجة"
                          type="text"
                          inputMode="decimal"
                          dir="ltr"
                          value={row.score}
                          onChange={(e) =>
                            setReviewQueue((prev) =>
                              prev.map((x) => (x.id === row.id ? { ...x, score: e.target.value } : x))
                            )
                          }
                          className={`w-full min-h-[40px] px-2 py-1 text-center text-base sm:text-lg font-extrabold rounded-lg border bg-white dark:bg-slate-800 text-[#0B1F3A] dark:text-white tabular-nums ${
                            isConflicted
                              ? 'border-rose-400 ring-1 ring-rose-300'
                              : 'border-slate-300 dark:border-slate-700'
                          }`}
                        />
                      </td>
                      <td className="px-3 py-2 text-center">
                        {isConflicted && rowConflict ? (
                          <span className="text-rose-700 dark:text-rose-300 font-bold block">
                            {rowConflict.type === 'different_from_saved'
                              ? `محفوظة مسبقاً: ${rowConflict.existingSavedScore} ≠ الجديدة: ${row.score} (لن تُحفظ)`
                              : `تكرار درجتين مختلفتين: (${rowConflict.scores.join(' / ')})`}
                          </span>
                        ) : hasCritical ? (
                          <span className="text-rose-700 dark:text-rose-300 font-bold block">
                            {rowIssues.find((i) => i.severity === 'critical')?.message}
                          </span>
                        ) : consistency && !consistency.isConsistent ? (
                          <span className="text-amber-900 dark:text-amber-300 font-bold block">
                            محسوبة: {consistency.calculatedScore} | مدخلة: {consistency.enteredScore} | فرق:{' '}
                            {consistency.absDifference}
                          </span>
                        ) : (
                          <span className="text-emerald-700 dark:text-emerald-400 font-bold inline-flex items-center justify-center gap-1">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>جاهز للاعتماد</span>
                          </span>
                        )}
                      </td>
                      <td className="px-2 py-2 text-center">
                        <button
                          type="button"
                          onClick={() => setReviewQueue((prev) => prev.filter((x) => x.id !== row.id))}
                          aria-label="حذف السطر"
                          className="p-1.5 text-slate-400 hover:text-rose-600 cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {(evaluatedReview.allIssues.length > 0 ||
          evaluatedReview.consistencyComparisons.length > 0) && (
          <ValidationFeedbackPanel
            issues={evaluatedReview.allIssues}
            consistencyComparisons={evaluatedReview.consistencyComparisons}
            actorRole={currentAdmin.role}
            overrideReason={overrideReason}
            onOverrideReasonChange={setOverrideReason}
            title="تدقيق الدرجات قبل الاعتماد"
            compact
          />
        )}

        {reviewQueue.length > 0 && (
          <div className="flex flex-wrap items-center justify-end gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
            <button
              type="button"
              disabled={saveBlocked}
              onClick={() => void handleConfirmAndSaveReviewQueue()}
              className="min-h-[44px] px-6 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs sm:text-sm font-bold inline-flex items-center gap-2 cursor-pointer disabled:opacity-50 whitespace-nowrap"
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>
                {savingBatch
                  ? 'جاري الحفظ والاعتماد...'
                  : `اعتماد وحفظ الدرجات المراجعة (${reviewQueue.length})`}
              </span>
            </button>
          </div>
        )}
      </div>

      {/* Reference Class Roster */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3 shadow-xs">
        <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
          <h4 className="font-display text-sm font-extrabold text-[#0B1F3A]">
            طلبة الشعبة المختارة ({rows.length}) — {currentSubjectName} ({currentExamName})
          </h4>
        </div>
        {loadingSheet ? (
          <p className="text-xs text-slate-500 py-6 text-center">جاري تحميل قائمة الطلبة...</p>
        ) : rows.length === 0 ? (
          <p className="text-xs text-slate-500 py-6 text-center">
            لا يوجد طلبة مسجلون في هذه الشعبة بعد.
          </p>
        ) : (
          <div className="max-h-60 overflow-y-auto divide-y divide-slate-100 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-4">
            {rows.map((r, idx) => (
              <div key={r.studentId} className="py-2 px-1 flex items-center justify-between gap-2 text-xs">
                <span className="font-bold text-[#0B1F3A] truncate">
                  {idx + 1}. {r.fullName}
                </span>
                <span
                  className={`px-2 py-0.5 rounded-md font-extrabold tabular-nums shrink-0 ${
                    r.score === null
                      ? 'bg-slate-100 text-slate-500'
                      : r.status === 'published'
                        ? 'bg-emerald-100 text-emerald-900'
                        : 'bg-amber-100 text-amber-900'
                  }`}
                >
                  {r.score === null ? '—' : r.score}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
