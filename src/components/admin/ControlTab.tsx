import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { Html5Qrcode } from 'html5-qrcode';
import QRCode from 'qrcode';
import {
  Camera,
  CheckCircle2,
  ClipboardCheck,
  Edit3,
  FileText,
  ImageDown,
  Layers,
  Mic,
  Printer,
  QrCode,
  RefreshCw,
  ScanLine,
  Save,
  Search,
  Send,
  SwitchCamera,
  Upload,
  X,
} from 'lucide-react';
import { VoiceGradeDictationModal } from './VoiceGradeDictationModal.tsx';
import { apiFetch } from '../../lib/api.ts';
import { getClassColorTheme } from '../../lib/classColors.ts';
import { groupControlEntriesByClassAndSection } from '../../lib/controlGrouping.ts';
import {
  computeControlScopeStats,
  normalizeControlScoreInput,
  resolveSubjectForStudentClass,
  shouldAcceptCameraScan,
} from '../../lib/controlRules.ts';
import { SectionIconBadge } from './SectionIconBadge.tsx';
import {
  exportElementsAsDocx,
  exportElementsAsPdf,
  exportElementsAsPngFiles,
  printElementsAsImages,
} from '../../lib/exportImage.ts';
import {
  isSubjectExcludedForClass,
  normalizeArabicIndicDigits,
  normalizeArabicText,
  validateScoreInput,
} from '../../lib/gradeRules.ts';
import { saveWithOfflineFallback } from '../../lib/offlineSync.ts';
import { emitStudentGradeNotifications } from '../../lib/notificationsService.ts';
import type { Exam, SchoolClass, Section, Student, Subject } from '../../types/school.ts';
import { ActionMenu } from '../ui/ActionMenu.tsx';

interface ControlTabProps {
  classes: SchoolClass[];
  sections: Section[];
  subjects: Subject[];
  exams: Exam[];
  selectedYearId: number | null;
  canPublish?: boolean;
  onChanged: () => void;
}

interface ControlStudentCard {
  studentId: number;
  fullName: string;
  inquiryCode: string;
  classId: number;
  className: string;
  sectionId: number;
  sectionName: string;
  payload: string;
  qrDataUrl?: string;
}

interface PersistedControlGrade {
  id: string;
  studentId: number;
  fullName: string;
  inquiryCode: string;
  classId: number;
  className: string;
  sectionId: number;
  sectionName: string;
  subjectId: number;
  subjectName: string;
  examId: number;
  examName: string;
  score: number;
  status: 'draft' | 'in_review' | 'ready' | 'published';
  notes: string;
  updatedBy?: string;
  updatedAt?: string;
  offlineQueued?: boolean;
}

export function ControlTab({
  classes,
  sections,
  subjects,
  exams,
  selectedYearId,
  canPublish = false,
  onChanged,
}: ControlTabProps) {
  const [subTab, setSubTab] = useState<'cards' | 'scanner'>('cards');
  const [classId, setClassId] = useState<string>(classes[0] ? String(classes[0].id) : '');
  const [sectionId, setSectionId] = useState<string>('all');

  // Cards state
  const [cards, setCards] = useState<ControlStudentCard[]>([]);
  const [loadingCards, setLoadingCards] = useState(false);
  const [exportMode, setExportMode] = useState<'print' | 'pdf' | 'word' | 'png' | null>(null);
  const qrPageRefs = useRef<Array<HTMLDivElement | null>>([]);

  // Scanner & explicit save state
  const [allYearStudents, setAllYearStudents] = useState<ControlStudentCard[]>([]);
  const [scannerClassId, setScannerClassId] = useState<string>('');
  const [examId, setExamId] = useState<string>(() => {
    const mid = exams.find((e) => e.name.includes('نصف السنة'));
    return mid ? String(mid.id) : exams[0] ? String(exams[0].id) : '';
  });
  const [subjectId, setSubjectId] = useState<string>('');
  const [fullscreenScannerOpen, setFullscreenScannerOpen] = useState(false);
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraStarting, setCameraStarting] = useState(false);
  const [availableCameras, setAvailableCameras] = useState<Array<{ id: string; label: string }>>([]);
  const [selectedCameraId, setSelectedCameraId] = useState<string>('');
  const [manualInput, setManualInput] = useState('');
  const [resolvingStudent, setResolvingStudent] = useState(false);
  const [resolvedStudent, setResolvedStudent] = useState<Student | null>(null);
  const [resolvedExistingStatus, setResolvedExistingStatus] = useState<string | null>(null);
  const [scoreInput, setScoreInput] = useState('');
  const [notesInput, setNotesInput] = useState('');
  const [savingScan, setSavingScan] = useState(false);
  const [publishingControl, setPublishingControl] = useState(false);

  // Persisted grades list & filters
  const [persistedGrades, setPersistedGrades] = useState<PersistedControlGrade[]>([]);
  const [offlineQueuedGrades, setOfflineQueuedGrades] = useState<PersistedControlGrade[]>([]);
  const [loadingGrades, setLoadingGrades] = useState(false);
  const [statusFilter, setStatusFilter] = useState<'all' | 'ready' | 'published'>('all');
  const [listSearchQuery, setListSearchQuery] = useState('');

  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isVoiceModalOpen, setIsVoiceModalOpen] = useState(false);

  const scannerRef = useRef<Html5Qrcode | null>(null);
  const scoreFieldRef = useRef<HTMLInputElement | null>(null);
  const overlayScoreFieldRef = useRef<HTMLInputElement | null>(null);
  const manualInputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const overlayFileInputRef = useRef<HTMLInputElement | null>(null);
  const lastScanTimeRef = useRef<number>(0);

  // Live refs so Html5Qrcode callback always checks up-to-date lock state
  const hasLockedStudentRef = useRef(false);
  const resolvingRef = useRef(false);
  const savingRef = useRef(false);
  const fullscreenOpenRef = useRef(false);
  const subjectIdRef = useRef(subjectId);
  const examIdRef = useRef(examId);

  hasLockedStudentRef.current = Boolean(resolvedStudent);
  resolvingRef.current = resolvingStudent;
  savingRef.current = savingScan;
  fullscreenOpenRef.current = fullscreenScannerOpen;
  subjectIdRef.current = subjectId;
  examIdRef.current = examId;

  const readerElementId = 'control-qr-reader';

  useEffect(() => {
    if (!classId && classes[0]) setClassId(String(classes[0].id));
  }, [classes, classId]);

  useEffect(() => {
    if (!examId && exams[0]) {
      const mid = exams.find((e) => e.name.includes('نصف السنة'));
      setExamId(mid ? String(mid.id) : String(exams[0].id));
    }
  }, [exams, examId]);

  const classSections = useMemo(
    () => sections.filter((s) => !classId || s.classId === Number(classId)),
    [sections, classId]
  );

  // Filter subjects cleanly for the resolved student's class or selected scanner class (excluding Grade 6 Computer)
  const targetClassForSubjects = resolvedStudent
    ? resolvedStudent.classId
    : scannerClassId
      ? Number(scannerClassId)
      : Number(classId || 0);
  const targetClassObj = useMemo(
    () => classes.find((c) => c.id === targetClassForSubjects) ?? null,
    [classes, targetClassForSubjects]
  );
  const scopedSubjects = useMemo(
    () =>
      subjects.filter(
        (s) =>
          s.isActive &&
          (!targetClassForSubjects || s.classId === null || s.classId === targetClassForSubjects) &&
          !isSubjectExcludedForClass(s.name, targetClassObj?.name, targetClassObj?.isMinisterial)
      ),
    [subjects, targetClassForSubjects, targetClassObj]
  );

  useEffect(() => {
    if (scopedSubjects.length > 0 && !scopedSubjects.some((s) => String(s.id) === subjectId)) {
      setSubjectId(String(scopedSubjects[0].id));
    }
  }, [scopedSubjects, subjectId]);

  const activeSubject = useMemo(() => {
    const direct = scopedSubjects.find((s) => String(s.id) === subjectId);
    if (direct) return direct;
    return subjects.find((s) => String(s.id) === subjectId) ?? scopedSubjects[0] ?? null;
  }, [scopedSubjects, subjects, subjectId]);

  const activeExam = useMemo(
    () => exams.find((e) => String(e.id) === examId) ?? null,
    [exams, examId]
  );

  const loadAllYearStudents = useCallback(async () => {
    try {
      const qs = new URLSearchParams({
        ...(selectedYearId ? { yearId: String(selectedYearId) } : {}),
        sectionId: 'all',
      }).toString();
      const res = await apiFetch<{ students: ControlStudentCard[] }>(
        `/api/admin/control/students?${qs}`
      );
      setAllYearStudents(res.students ?? []);
    } catch {
      // handled gracefully via server resolve
    }
  }, [selectedYearId]);

  useEffect(() => {
    void loadAllYearStudents();
  }, [loadAllYearStudents]);

  const loadPersistedControlGrades = useCallback(async () => {
    if (!examId) {
      setPersistedGrades([]);
      return;
    }
    setLoadingGrades(true);
    try {
      const qs = new URLSearchParams({
        ...(selectedYearId ? { yearId: String(selectedYearId) } : {}),
        examId,
        ...(subjectId ? { subjectId } : {}),
        ...(scannerClassId ? { classId: scannerClassId } : {}),
      }).toString();
      const res = await apiFetch<{ grades: PersistedControlGrade[] }>(
        `/api/admin/control/grades?${qs}`
      );
      setPersistedGrades(res.grades ?? []);
    } catch {
      // keep existing UI state if offline
    } finally {
      setLoadingGrades(false);
    }
  }, [selectedYearId, examId, subjectId, scannerClassId]);

  useEffect(() => {
    if (subTab === 'scanner') {
      void loadPersistedControlGrades();
    }
  }, [subTab, loadPersistedControlGrades]);

  const loadCards = async () => {
    setLoadingCards(true);
    setError(null);
    try {
      const qs = new URLSearchParams({
        ...(selectedYearId ? { yearId: String(selectedYearId) } : {}),
        ...(classId ? { classId } : {}),
        sectionId: sectionId || 'all',
      }).toString();
      const res = await apiFetch<{ students: ControlStudentCard[] }>(
        `/api/admin/control/students?${qs}`
      );
      const withQr = await Promise.all(
        (res.students ?? []).map(async (st) => ({
          ...st,
          qrDataUrl: await QRCode.toDataURL(st.payload, {
            margin: 1,
            width: 140,
            errorCorrectionLevel: 'M',
          }),
        }))
      );
      setCards(withQr);
    } catch (err: any) {
      setError(err?.message || 'تعذر تحميل بطاقات باركود الكونترول.');
    } finally {
      setLoadingCards(false);
    }
  };

  useEffect(() => {
    if (subTab === 'cards') {
      void loadCards();
    }
  }, [subTab, classId, sectionId, selectedYearId]);

  // Cleanly stop camera when closing fullscreen scanner, leaving sub-tab, or unmounting
  const stopCamera = async (closeModal = true) => {
    const inst = scannerRef.current;
    scannerRef.current = null;
    setCameraActive(false);
    if (closeModal) {
      setFullscreenScannerOpen(false);
    }
    if (inst) {
      try {
        if (inst.isScanning) {
          await inst.stop();
        }
      } catch {
        // ignore stop errors
      }
      try {
        await Promise.resolve(inst.clear());
      } catch {
        // ignore clear errors
      }
    }
  };

  useEffect(() => {
    if (subTab !== 'scanner' && (cameraActive || fullscreenScannerOpen)) {
      void stopCamera(true);
    }
  }, [subTab, cameraActive, fullscreenScannerOpen]);

  useEffect(() => {
    if (!fullscreenScannerOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [fullscreenScannerOpen]);

  useEffect(() => {
    return () => {
      const inst = scannerRef.current;
      scannerRef.current = null;
      if (inst) {
        Promise.resolve()
          .then(async () => {
            if (inst.isScanning) {
              await inst.stop();
            }
          })
          .catch(() => {})
          .finally(() => {
            try {
              inst.clear();
            } catch {
              // ignore clear errors on unmount
            }
          });
      }
    };
  }, []);

  const scopedStudentsForSearch = useMemo(() => {
    if (!scannerClassId) return allYearStudents;
    const clsNum = Number(scannerClassId);
    return allYearStudents.filter((st) => st.classId === clsNum);
  }, [allYearStudents, scannerClassId]);

  const liveMatchedStudents = useMemo(() => {
    const q = manualInput.trim();
    if (!q || q.startsWith('{')) return [];
    const normCodeQ = normalizeArabicIndicDigits(q).replace(/\s+/g, '');
    const normNameQ = normalizeArabicText(q);
    return scopedStudentsForSearch
      .filter((st) => {
        const stCode = normalizeArabicIndicDigits(st.inquiryCode).replace(/\s+/g, '');
        const stName = normalizeArabicText(st.fullName);
        return (normCodeQ && stCode.includes(normCodeQ)) || (normNameQ && stName.includes(normNameQ));
      })
      .slice(0, 6);
  }, [manualInput, scopedStudentsForSearch]);

  const clearPendingStudentSelection = (clearMessages = true) => {
    hasLockedStudentRef.current = false;
    setResolvedStudent(null);
    setResolvedExistingStatus(null);
    setScoreInput('');
    setNotesInput('');
    if (clearMessages) {
      setError(null);
      setNotice(null);
    }
    if (!fullscreenOpenRef.current) {
      setTimeout(() => manualInputRef.current?.focus(), 60);
    }
  };

  const resolvePayload = async (rawPayload: string) => {
    const clean = rawPayload.trim();
    if (!clean) return;
    setError(null);
    setNotice(null);
    resolvingRef.current = true;
    setResolvingStudent(true);
    try {
      let queryToResolve = clean;
      if (
        !clean.startsWith('{') &&
        liveMatchedStudents.length === 1 &&
        !/^\d+$/.test(normalizeArabicIndicDigits(clean))
      ) {
        queryToResolve = liveMatchedStudents[0].inquiryCode;
      }

      const currentSubjectId = subjectIdRef.current ? Number(subjectIdRef.current) : undefined;
      const currentExamId = examIdRef.current ? Number(examIdRef.current) : undefined;

      const res = await apiFetch<{
        student: Student;
        existingGrade?: { score: number | null; status: string; notes: string } | null;
        resolvedSubjectId?: number | null;
        switchedByClassMismatch?: boolean;
      }>('/api/admin/control/resolve-student', {
        method: 'POST',
        body: JSON.stringify({
          ...(selectedYearId ? { yearId: selectedYearId } : {}),
          payload: queryToResolve,
          subjectId: currentSubjectId,
          examId: currentExamId,
        }),
      });

      const mapped = resolveSubjectForStudentClass({
        subjects,
        classes,
        selectedSubjectId: res.resolvedSubjectId ?? currentSubjectId,
        studentClassId: res.student.classId,
      });
      if (mapped.subject && String(mapped.subject.id) !== subjectIdRef.current) {
        setSubjectId(String(mapped.subject.id));
      }

      hasLockedStudentRef.current = true;
      setResolvedStudent(res.student);
      setResolvedExistingStatus(res.existingGrade?.status ?? null);

      const switchNote =
        (res.switchedByClassMismatch || mapped.switchedByClassMismatch) && mapped.subject
          ? ` — تم ضبط المادة إلى «${mapped.subject.name}» الخاصة بصف الطالب`
          : '';

      if (res.existingGrade && res.existingGrade.score !== null) {
        setScoreInput(String(res.existingGrade.score));
        setNotesInput(res.existingGrade.notes || '');
        const statusText =
          res.existingGrade.status === 'published'
            ? 'منشورة'
            : res.existingGrade.status === 'ready'
              ? 'جاهزة للنشر'
              : 'مسودة';
        setNotice(
          `تم فتح دفتر الطالب (${res.student.fullName} — ${res.student.className} / شعبة ${res.student.sectionName}) · الدرجة الحالية: ${res.existingGrade.score} (${statusText})${switchNote}. لن يُحفظ أي تعديل إلا بعد الضغط على زر الحفظ.`
        );
      } else {
        setScoreInput('');
        setNotesInput('');
        setNotice(
          `تم قراءة دفتر الطالب (${res.student.fullName} — ${res.student.className} / شعبة ${res.student.sectionName})${switchNote} — أدخل الدرجة ثم اضغط زر «حفظ الدرجة (جاهزة للنشر)».`
        );
      }
      setTimeout(() => {
        if (fullscreenOpenRef.current && overlayScoreFieldRef.current) {
          overlayScoreFieldRef.current.focus();
          overlayScoreFieldRef.current.select();
        } else {
          scoreFieldRef.current?.focus();
          scoreFieldRef.current?.select();
        }
      }, 90);
    } catch (err: any) {
      hasLockedStudentRef.current = false;
      setResolvedStudent(null);
      setResolvedExistingStatus(null);
      setError(err?.message || 'الباركود أو رقم الهوية غير مطابق لأي طالب نشط في هذا العام.');
    } finally {
      resolvingRef.current = false;
      setResolvingStudent(false);
    }
  };

  const startCamera = async (overrideCameraId?: string) => {
    setError(null);
    setNotice(null);
    setCameraStarting(true);
    fullscreenOpenRef.current = true;
    setFullscreenScannerOpen(true);
    let html5Qr: Html5Qrcode | null = null;
    try {
      await stopCamera(false);
      setCameraActive(true);
      await new Promise<void>((resolve) => requestAnimationFrame(() => setTimeout(resolve, 140)));

      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        throw new Error(
          'تعذر الوصول المباشر للكاميرا من هذا المتصفح. تأكد من فتح التطبيق بصلاحية الكاميرا أو استخدم زر «مسح صورة QR» من أعلى النافذة.'
        );
      }

      // Prime mobile browser/WebView permission prompt before enumerating camera IDs
      try {
        const probeStream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' } },
          audio: false,
        });
        probeStream.getTracks().forEach((track) => track.stop());
      } catch {
        // Let Html5Qrcode try remaining constraints below
      }

      html5Qr = new Html5Qrcode(readerElementId);
      scannerRef.current = html5Qr;

      const qrConfig = {
        fps: 12,
        qrbox: (viewW: number, viewH: number) => {
          const edge = Math.max(180, Math.min(300, Math.floor(Math.min(viewW, viewH) * 0.66)));
          return { width: edge, height: edge };
        },
      };
      const onScanSuccess = (decodedText: string) => {
        const now = Date.now();
        if (
          !shouldAcceptCameraScan({
            hasLockedStudent: hasLockedStudentRef.current,
            isResolving: resolvingRef.current,
            isSaving: savingRef.current,
            lastScanAt: lastScanTimeRef.current,
            now,
          })
        ) {
          return;
        }
        lastScanTimeRef.current = now;
        void resolvePayload(decodedText);
      };

      const started = await (async () => {
        if (overrideCameraId) {
          await html5Qr!.start(overrideCameraId, qrConfig, onScanSuccess, () => {});
          setSelectedCameraId(overrideCameraId);
          return true;
        }
        try {
          await html5Qr!.start({ facingMode: { ideal: 'environment' } }, qrConfig, onScanSuccess, () => {});
          return true;
        } catch {
          try {
            await html5Qr!.start({ facingMode: 'environment' }, qrConfig, onScanSuccess, () => {});
            return true;
          } catch {
            try {
              await html5Qr!.start({ facingMode: 'user' }, qrConfig, onScanSuccess, () => {});
              return true;
            } catch {
              const fallbackCams = await Html5Qrcode.getCameras().catch(() => []);
              if (fallbackCams.length > 0) {
                setAvailableCameras(fallbackCams);
                setSelectedCameraId(fallbackCams[0].id);
                await html5Qr!.start(fallbackCams[0].id, qrConfig, onScanSuccess, () => {});
                return true;
              }
              return false;
            }
          }
        }
      })();

      if (!started) {
        throw new Error('لم يتم العثور على كاميرا متاحة للفتح على هذا الجهاز.');
      }

      try {
        const cams = await Html5Qrcode.getCameras();
        if (cams && cams.length > 0) {
          setAvailableCameras(cams);
          if (!overrideCameraId) {
            const backCam = cams.find((c) => /back|rear|environment|خلفية/i.test(c.label));
            if (backCam) setSelectedCameraId(backCam.id);
          }
        }
      } catch {
        // non-fatal after stream started
      }
    } catch (err: any) {
      if (html5Qr) {
        try {
          await Promise.resolve(html5Qr.clear());
        } catch {
          // ignore clear errors
        }
      }
      if (scannerRef.current === html5Qr) {
        scannerRef.current = null;
      }
      setCameraActive(false);
      const rawMsg = String(err?.message || err || '');
      let friendly =
        'تعذر تشغيل كاميرا الجهاز — يمكنك استخدام زر «مسح صورة QR» من الأعلى أو البحث بالاسم/الهوية.';
      if (/NotAllowed|Permission|denied/i.test(rawMsg)) {
        friendly =
          'تم رفض إذن الكاميرا. اسمح للتطبيق بالوصول إلى الكاميرا من إعدادات الهاتف أو شريط العنوان ثم أعد المحاولة.';
      } else if (/NotFound|Requested device not found|no camera/i.test(rawMsg)) {
        friendly =
          'لم يتم العثور على كاميرا متصلة بهذا الجهاز. يمكنك استخدام زر «مسح صورة QR» أو قارئ الباركود السلكي.';
      } else if (/NotReadable|TrackStartError|in use/i.test(rawMsg)) {
        friendly = 'الكاميرا مستخدمة حالياً من تطبيق آخر. أغلق التطبيق الآخر ثم أعد المحاولة.';
      } else if (rawMsg && /[\u0600-\u06FF]/.test(rawMsg)) {
        friendly = rawMsg;
      }
      setError(friendly);
    } finally {
      setCameraStarting(false);
    }
  };

  const handleScanQrFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setNotice(null);
    let tempScanner: Html5Qrcode | null = null;
    try {
      if (scannerRef.current) {
        const decoded = await scannerRef.current.scanFile(file, true);
        await resolvePayload(decoded);
      } else {
        tempScanner = new Html5Qrcode('qr-file-scratchpad');
        const decoded = await tempScanner.scanFile(file, true);
        await resolvePayload(decoded);
      }
    } catch {
      setError('تعذر قراءة رمز QR من الصورة المحددة. يرجى التأكد من وضوح الرمز وإعادة المحاولة.');
    } finally {
      if (tempScanner) {
        try {
          await Promise.resolve(tempScanner.clear());
        } catch {
          // ignore clear error
        }
      }
      if (fileInputRef.current) fileInputRef.current.value = '';
      if (overlayFileInputRef.current) overlayFileInputRef.current.value = '';
    }
  };

  const handleManualResolve = (e: FormEvent) => {
    e.preventDefault();
    void resolvePayload(manualInput);
  };

  const handleSaveScanGrade = async (e: FormEvent) => {
    e.preventDefault();
    if (!resolvedStudent || !examId) {
      setError('يرجى مسح باركود الطالب واختيار الامتحان والمادة أولاً.');
      return;
    }

    const mappedSubject = resolveSubjectForStudentClass({
      subjects,
      classes,
      selectedSubjectId: subjectId,
      studentClassId: resolvedStudent.classId,
    });
    const effectiveSubject = mappedSubject.subject ?? activeSubject;
    if (!effectiveSubject) {
      setError('لا توجد مادة فعالة مطابقة لصف هذا الطالب.');
      return;
    }

    const maxScore = effectiveSubject.maxScore ?? 100;
    const normalizedScore = normalizeControlScoreInput(scoreInput);
    const check = validateScoreInput(normalizedScore, maxScore);
    if (!check.valid || check.score === null) {
      setError(check.error || 'يرجى إدخال درجة صالحة.');
      return;
    }

    savingRef.current = true;
    setSavingScan(true);
    setError(null);
    setNotice(null);

    const payloadBody = {
      ...(selectedYearId ? { yearId: selectedYearId } : {}),
      studentId: resolvedStudent.id,
      inquiryCode: resolvedStudent.inquiryCode,
      subjectId: effectiveSubject.id,
      examId: Number(examId),
      score: check.score,
      notes: notesInput.trim(),
    };

    try {
      const result = await saveWithOfflineFallback<{
        ok: boolean;
        saved?: PersistedControlGrade;
      }>('/api/admin/control/scan-grade', 'POST', payloadBody, `رصد كونترول: ${resolvedStudent.fullName}`);

      const examName = activeExam?.name || 'الامتحان';
      const subjectName = effectiveSubject.name;
      const savedStudentClass = resolvedStudent.className || '';
      const savedStudentSection = resolvedStudent.sectionName || '';

      if (result.queued) {
        const queuedRecord: PersistedControlGrade = {
          id: `${resolvedStudent.id}_${effectiveSubject.id}_${examId}`,
          studentId: resolvedStudent.id,
          fullName: resolvedStudent.fullName,
          inquiryCode: resolvedStudent.inquiryCode,
          classId: resolvedStudent.classId,
          className: savedStudentClass,
          sectionId: resolvedStudent.sectionId,
          sectionName: savedStudentSection,
          subjectId: effectiveSubject.id,
          subjectName,
          examId: Number(examId),
          examName,
          score: check.score,
          status: 'ready',
          notes: notesInput.trim(),
          offlineQueued: true,
          updatedAt: new Date().toISOString(),
        };
        setOfflineQueuedGrades((prev) => [
          queuedRecord,
          ...prev.filter((item) => item.id !== queuedRecord.id),
        ]);
        setNotice(
          `تم حفظ درجة (${resolvedStudent.fullName} — ${savedStudentClass} / شعبة ${savedStudentSection}: ${check.score}) محلياً كدرجة «جاهزة للنشر» لحين عودة الاتصال.`
        );
      } else {
        setOfflineQueuedGrades((prev) =>
          prev.filter(
            (item) => item.id !== `${resolvedStudent.id}_${effectiveSubject.id}_${examId}`
          )
        );
        setNotice(
          `تم اعتماد وحفظ درجة (${resolvedStudent.fullName} — ${savedStudentClass} / شعبة ${savedStudentSection}: ${check.score}) في ${subjectName} بحالة «جاهزة للنشر».`
        );
        void emitStudentGradeNotifications({
          actorName: 'لجنة الكونترول',
          action: 'saved',
          items: [
            {
              studentNationalId: resolvedStudent.inquiryCode,
              studentName: resolvedStudent.fullName,
              subjectId: effectiveSubject.id,
              subjectName,
              examId: Number(examId),
              examName,
              score: check.score,
              status: 'ready',
            },
          ],
        });
        await loadPersistedControlGrades();
        onChanged();
      }

      hasLockedStudentRef.current = false;
      setResolvedStudent(null);
      setResolvedExistingStatus(null);
      setScoreInput('');
      setNotesInput('');
      setManualInput('');
      if (!fullscreenOpenRef.current) {
        setTimeout(() => manualInputRef.current?.focus(), 60);
      }
    } catch (err: any) {
      setError(err?.message || 'تعذر حفظ درجة الكونترول.');
    } finally {
      savingRef.current = false;
      setSavingScan(false);
    }
  };

  const handlePublishControlGrades = async (onlyReadyList = false) => {
    if (!canPublish || !examId) return;
    setPublishingControl(true);
    setError(null);
    setNotice(null);
    try {
      const readyStudentIds = onlyReadyList
        ? Array.from(
            new Set(
              mergedControlGrades
                .filter((g) => g.status !== 'published' && !g.offlineQueued)
                .map((g) => g.studentId)
            )
          )
        : undefined;

      const res = await apiFetch<{
        ok: boolean;
        publishedCount: number;
        examName: string;
        subjectName: string;
      }>('/api/admin/control/publish', {
        method: 'POST',
        body: JSON.stringify({
          ...(selectedYearId ? { yearId: selectedYearId } : {}),
          examId: Number(examId),
          ...(subjectId ? { subjectId: Number(subjectId) } : {}),
          ...(scannerClassId ? { classId: Number(scannerClassId) } : {}),
          ...(readyStudentIds && readyStudentIds.length > 0 ? { studentIds: readyStudentIds } : {}),
        }),
      });

      await loadPersistedControlGrades();
      setNotice(
        res.publishedCount > 0
          ? `تم اعتماد ونشر ${res.publishedCount} درجة للطلبة (${res.subjectName} — ${res.examName}).`
          : `لا توجد درجات معلّقة للنشر ضمن (${res.subjectName} — ${res.examName}).`
      );
      onChanged();
    } catch (err: any) {
      setError(err?.message || 'تعذر اعتماد نشر الدرجات من قسم الكونترول.');
    } finally {
      setPublishingControl(false);
    }
  };

  const mergedControlGrades = useMemo(() => {
    const map = new Map<string, PersistedControlGrade>();
    for (const g of persistedGrades) {
      map.set(g.id, g);
    }
    for (const q of offlineQueuedGrades) {
      if (
        (!examId || q.examId === Number(examId)) &&
        (!subjectId || q.subjectId === Number(subjectId))
      ) {
        map.set(q.id, q);
      }
    }
    return Array.from(map.values());
  }, [persistedGrades, offlineQueuedGrades, examId, subjectId]);

  const scopeStats = useMemo(
    () => computeControlScopeStats(scopedStudentsForSearch.length, mergedControlGrades),
    [scopedStudentsForSearch.length, mergedControlGrades]
  );

  const filteredControlGrades = useMemo(() => {
    const q = listSearchQuery.trim();
    const normCodeQ = normalizeArabicIndicDigits(q).replace(/\s+/g, '');
    const normNameQ = normalizeArabicText(q);
    return mergedControlGrades.filter((item) => {
      if (statusFilter === 'ready' && item.status !== 'ready') return false;
      if (statusFilter === 'published' && item.status !== 'published') return false;
      if (!q) return true;
      const codeMatch = normCodeQ && normalizeArabicIndicDigits(item.inquiryCode).includes(normCodeQ);
      const nameMatch = normNameQ && normalizeArabicText(item.fullName).includes(normNameQ);
      return Boolean(codeMatch || nameMatch);
    });
  }, [mergedControlGrades, statusFilter, listSearchQuery]);

  const groupedControlGrades = useMemo(
    () => groupControlEntriesByClassAndSection(filteredControlGrades),
    [filteredControlGrades]
  );

  const groupedQuickStudents = useMemo(
    () => groupControlEntriesByClassAndSection(scopedStudentsForSearch),
    [scopedStudentsForSearch]
  );

  const groupedCardsSummary = useMemo(
    () => groupControlEntriesByClassAndSection(cards),
    [cards]
  );

  // Chunk into 20-card A4 sheets (4 columns × 5 rows)
  const cardPages = useMemo(() => {
    const pages: ControlStudentCard[][] = [];
    for (let i = 0; i < cards.length; i += 20) {
      pages.push(cards.slice(i, i + 20));
    }
    return pages;
  }, [cards]);

  const getQrPageElements = (): HTMLElement[] =>
    cardPages
      .map((_, idx) => qrPageRefs.current[idx])
      .filter((el): el is HTMLDivElement => Boolean(el));

  const qrBaseFilename = useMemo(() => {
    const clsName = classes.find((c) => String(c.id) === classId)?.name;
    const secName = classSections.find((s) => String(s.id) === sectionId)?.name;
    return [
      'بطاقات-باركود-الكونترول',
      clsName || 'كل-الصفوف',
      secName ? `شعبة-${secName}` : '',
    ]
      .filter(Boolean)
      .join('-');
  }, [classes, classId, classSections, sectionId]);

  const handleExportQrPdf = async () => {
    const targets = getQrPageElements();
    if (targets.length === 0) return;
    setExportMode('pdf');
    setError(null);
    try {
      await exportElementsAsPdf(targets, `${qrBaseFilename}.pdf`, 'portrait', {
        pixelRatio: 2.2,
      });
    } catch (err: any) {
      setError(err?.message || 'تعذر تصدير بطاقات الباركود بصيغة PDF.');
    } finally {
      setExportMode(null);
    }
  };

  const handleExportQrWord = async () => {
    const targets = getQrPageElements();
    if (targets.length === 0) return;
    setExportMode('word');
    setError(null);
    try {
      await exportElementsAsDocx(targets, `${qrBaseFilename}.docx`, 'portrait', {
        pixelRatio: 2.2,
      });
    } catch (err: any) {
      setError(err?.message || 'تعذر تصدير بطاقات الباركود بصيغة Word.');
    } finally {
      setExportMode(null);
    }
  };

  const handleExportQrPng = async () => {
    const targets = getQrPageElements();
    if (targets.length === 0) return;
    setExportMode('png');
    setError(null);
    try {
      await exportElementsAsPngFiles(targets, qrBaseFilename, { pixelRatio: 2.2 });
    } catch (err: any) {
      setError(err?.message || 'تعذر حفظ صفحات الباركود كصور PNG.');
    } finally {
      setExportMode(null);
    }
  };

  const handlePrintQrAsImages = async () => {
    const targets = getQrPageElements();
    if (targets.length === 0) return;
    setExportMode('print');
    setError(null);
    try {
      await printElementsAsImages(targets, 'portrait', { pixelRatio: 2.2 });
    } catch (err: any) {
      setError(err?.message || 'تعذر تجهيز بطاقات الباركود للطباعة كصور.');
    } finally {
      setExportMode(null);
    }
  };

  return (
    <div className="space-y-5">
      <style media="print">{'@page { size: A4 portrait; margin: 6mm; }'}</style>

      {/* Sub-tab Switcher */}
      <div className="no-print bg-white border border-slate-200 rounded-xl p-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5 p-1 bg-slate-100 rounded-lg">
          <button
            type="button"
            onClick={() => setSubTab('cards')}
            className={`min-h-[44px] inline-flex items-center gap-2 px-4 py-2 text-xs sm:text-sm font-bold rounded-md cursor-pointer transition-colors ${
              subTab === 'cards'
                ? 'bg-[#0B1F3A] text-white shadow-xs'
                : 'text-slate-600 hover:text-[#0B1F3A]'
            }`}
          >
            <QrCode className="w-4 h-4 text-[#C59B27]" />
            <span>بطاقات باركود 4×5 للدفاتر</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab('scanner')}
            className={`min-h-[44px] inline-flex items-center gap-2 px-4 py-2 text-xs sm:text-sm font-bold rounded-md cursor-pointer transition-colors ${
              subTab === 'scanner'
                ? 'bg-[#0B1F3A] text-white shadow-xs'
                : 'text-slate-600 hover:text-[#0B1F3A]'
            }`}
          >
            <ScanLine className="w-4 h-4 text-[#C59B27]" />
            <span>الماسح الضوئي ورصد الدرجات</span>
          </button>
        </div>
        <span className="text-xs text-slate-500">
          {subTab === 'cards'
            ? 'بطاقات مرتبة 4×5 (20 بطاقة لكل صفحة A4) جاهزة للطباعة والقص'
            : 'يقرأ باركود الطالب ويفتح إدخال الدرجة دون أي حفظ تلقائي حتى تضغط «حفظ الدرجة (جاهزة للنشر)»'}
        </span>
      </div>

      {error && (
        <div role="alert" className="no-print p-3.5 rounded-lg bg-red-50 border border-red-200 text-red-800 text-sm">
          {error}
        </div>
      )}
      {notice && (
        <div role="status" className="no-print flex items-center gap-2 p-3.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-900 text-sm">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {/* ===================================================================== */}
      {/* SUB-TAB 1: 4x5 PRINTABLE QR CARDS                                     */}
      {/* ===================================================================== */}
      {subTab === 'cards' && (
        <div className="space-y-5">
          <div className="no-print bg-white border border-slate-200 rounded-xl p-4 space-y-3">
            <div className="flex items-center gap-2.5 border-b border-slate-100 pb-3">
              <SectionIconBadge icon={QrCode} tone="navy" size="sm" />
              <div>
                <h3 className="font-display text-sm sm:text-base font-bold text-[#0B1F3A]">
                  تجهيز وطباعة بطاقات باركود الكونترول (4×5)
                </h3>
                <p className="text-[11px] text-slate-500">
                  اختر الصف والشعبة ثم اطبع البطاقات أو نزّلها بصيغ PDF و Word و PNG.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div className="flex flex-wrap items-end gap-3">
                <div>
                  <label htmlFor="ctrl-class" className="block text-xs font-bold text-slate-600 mb-1">
                    الصف الدراسي
                  </label>
                  <select
                    id="ctrl-class"
                    value={classId}
                    onChange={(e) => {
                      setClassId(e.target.value);
                      setSectionId('all');
                    }}
                    className="min-h-[44px] px-3 py-2 text-sm rounded-lg border border-slate-300 bg-white"
                  >
                    <option value="">كل الصفوف</option>
                    {classes.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="ctrl-section" className="block text-xs font-bold text-slate-600 mb-1">
                    الشعبة
                  </label>
                  <select
                    id="ctrl-section"
                    value={sectionId}
                    onChange={(e) => setSectionId(e.target.value)}
                    className="min-h-[44px] px-3 py-2 text-sm rounded-lg border border-slate-300 bg-white"
                  >
                    <option value="all">جميع الشعب</option>
                    {classSections.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.className} — شعبة {s.name}
                      </option>
                    ))}
                  </select>
                </div>

                <ActionMenu
                  label={
                    exportMode === 'print'
                      ? 'جاري تجهيز الطباعة...'
                      : exportMode === 'pdf'
                        ? 'جاري إنشاء PDF...'
                        : exportMode === 'word'
                          ? 'جاري إنشاء Word...'
                          : exportMode === 'png'
                            ? 'جاري حفظ الصور...'
                            : 'أوامر طباعة الباركود (4×5)'
                  }
                  icon={QrCode}
                  variant="navy"
                  disabled={exportMode !== null}
                  items={[
                    {
                      id: 'print',
                      label: 'طباعة A4 مباشرة كصورة (20 بطاقة / صفحة)',
                      description: 'طباعة مطابقة تماماً لشبكة 4×5',
                      icon: Printer,
                      disabled: cards.length === 0,
                      tone: 'primary',
                      onClick: () => void handlePrintQrAsImages(),
                    },
                    {
                      id: 'pdf',
                      label: 'تنزيل PDF للبطاقات (4×5 كصور)',
                      description: 'ملف PDF يحتوي على كل صفحة 4×5 كصورة عالية الدقة',
                      icon: FileText,
                      disabled: cards.length === 0,
                      onClick: () => void handleExportQrPdf(),
                    },
                    {
                      id: 'word',
                      label: 'تنزيل Word (.docx) للبطاقات (4×5 كصور)',
                      description: 'ملف وورد يحتوي على صفحات 4×5 مرتبة للطباعة والقص',
                      icon: FileText,
                      disabled: cards.length === 0,
                      onClick: () => void handleExportQrWord(),
                    },
                    {
                      id: 'png',
                      label: 'حفظ صفحات الباركود كصور عادية (PNG)',
                      description: 'تنزيل كل ورقة 20 بطاقة كصورة مستقلة',
                      icon: ImageDown,
                      disabled: cards.length === 0,
                      tone: 'emerald',
                      onClick: () => void handleExportQrPng(),
                    },
                    {
                      id: 'refresh',
                      label: 'تحديث قائمة البطاقات',
                      icon: RefreshCw,
                      dividerBefore: true,
                      onClick: loadCards,
                    },
                  ]}
                />
              </div>

              <div className="no-print hidden" />
            </div>
          </div>

          {loadingCards ? (
            <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-500">
              جاري توليد رموز الباركود لبطاقات الكونترول...
            </div>
          ) : cards.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-500">
              لا يوجد طلاب نشطون في هذا النطاق.
            </div>
          ) : (
            <div className="space-y-4">
              {groupedCardsSummary.length > 0 && (
                <div className="no-print bg-white border border-slate-200 rounded-xl p-3.5 flex flex-wrap items-center gap-2 text-xs">
                  <span className="font-bold text-[#0B1F3A]">التقسيم التلقائي حسب الصف والشعبة:</span>
                  {groupedCardsSummary.map((grp) => {
                    const theme = getClassColorTheme(grp.className);
                    return (
                      <span
                        key={grp.key}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border font-bold ${theme.badgeBg} ${theme.badgeText} ${theme.badgeBorder}`}
                      >
                        <span>
                          {grp.className} · شعبة {grp.sectionName}
                        </span>
                        <span className="tabular-nums opacity-80">({grp.items.length})</span>
                      </span>
                    );
                  })}
                </div>
              )}

              <div className="print-sheet-wrapper overflow-x-auto pb-2 space-y-6 print:space-y-0">
                {cardPages.map((pageCards, pageIdx) => (
                  <div
                    key={pageIdx}
                    className={`space-y-2 print:space-y-0 ${
                      pageIdx < cardPages.length - 1 ? 'print-page-break print:break-after-page' : ''
                    }`}
                  >
                    <div className="no-print max-w-[210mm] mx-auto flex items-center justify-between text-xs text-slate-500 px-1">
                      <span>
                        صفحة {pageIdx + 1} من {cardPages.length} — {pageCards.length} بطاقة باركود (شبكة 4×5 — 20 بطاقة/صفحة)
                      </span>
                      <span className="tabular-nums">إجمالي الطلبة: {cards.length}</span>
                    </div>

                    <div
                      ref={(el) => {
                        qrPageRefs.current[pageIdx] = el;
                      }}
                      dir="rtl"
                      className="print-a4-root print-dense-sheet print-sheet a4-sheet mx-auto border border-slate-300 bg-white text-black p-[6.5mm] flex flex-col gap-[3mm] shadow-xs print:shadow-none"
                    >
                      <div className="print-dense-heading flex items-center justify-between border-b border-black pb-1.5 text-[11px] font-bold text-[#0B1F3A]">
                        <span>إعدادية المنتظر للبنين — بطاقات باركود الكونترول (4×5)</span>
                        <span className="print-dense-number-sm tabular-nums">
                          صفحة {pageIdx + 1} من {cardPages.length} ({pageCards.length} بطاقة)
                        </span>
                      </div>

                      <div className="grid grid-cols-4 gap-[3mm]">
                        {pageCards.map((card) => {
                          const theme = getClassColorTheme(card.className);
                          return (
                            <div
                              key={card.studentId}
                              className={`border border-dashed border-slate-500 rounded-md p-[2mm] flex flex-col items-center justify-between text-center gap-1 h-[51mm] print:border-black ${theme.cardBg}`}
                            >
                              <div className="w-full space-y-0.5">
                                <p className="print-dense-text text-[10.5px] font-extrabold text-[#0B1F3A] leading-tight line-clamp-2">
                                  {card.fullName}
                                </p>
                                <p className="print-dense-text-xs text-[9.5px] font-semibold text-slate-700">
                                  {card.className} · شعبة {card.sectionName}
                                </p>
                              </div>
                              {card.qrDataUrl && (
                                <img
                                  src={card.qrDataUrl}
                                  alt={`رمز QR الطالب ${card.fullName}`}
                                  className="w-[24.5mm] h-[24.5mm] object-contain bg-white p-0.5 rounded border border-slate-300"
                                />
                              )}
                              <span className="print-dense-number font-mono text-[10.5px] font-bold text-[#1E4E8C] tabular-nums">
                                {card.inquiryCode}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* ===================================================================== */}
      {/* FULLSCREEN CAMERA QR SCANNER OVERLAY + LOCKED EXPLICIT GRADE SAVE      */}
      {/* ===================================================================== */}
      {fullscreenScannerOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="الماسح الضوئي بملء الشاشة"
          className="no-print fixed top-0 inset-x-0 bottom-0 pb-[env(safe-area-inset-bottom,0px))] z-[120] w-screen overflow-hidden bg-slate-950 text-white flex flex-col"
        >
          {/* Top Bar */}
          <div className="px-3 sm:px-5 py-3 bg-[#0B1F3A] border-b border-white/10 flex flex-wrap items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              <div className="w-8 h-8 rounded-lg bg-[#C59B27] text-[#0B1F3A] flex items-center justify-center shrink-0">
                <ScanLine className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <p className="text-xs font-extrabold text-white truncate">
                  {activeSubject?.name || 'المادة'} · {activeExam?.name || 'الامتحان'}
                </p>
                <p className="text-[11px] text-slate-300 truncate">
                  {resolvedStudent
                    ? 'تم قفل المسح على هذا الطالب حتى تضغط «حفظ (جاهزة للنشر)» أو «إلغاء»'
                    : 'وجّه مربع القراءة على باركود الدفتر لفتح حقل إدخال الدرجة'}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              {availableCameras.length > 1 && (
                <button
                  type="button"
                  onClick={() => {
                    const currentIdx = availableCameras.findIndex((c) => c.id === selectedCameraId);
                    const nextCam = availableCameras[(currentIdx + 1) % availableCameras.length];
                    if (nextCam) void startCamera(nextCam.id);
                  }}
                  className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-1.5 bg-white/10 hover:bg-white/20 text-white text-xs font-bold rounded-lg cursor-pointer"
                >
                  <SwitchCamera className="w-4 h-4 text-[#C59B27]" />
                  <span className="hidden sm:inline">تبديل العدسة</span>
                </button>
              )}

              <label className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-1.5 bg-white/10 hover:bg-white/20 text-white text-xs font-bold rounded-lg cursor-pointer">
                <Upload className="w-4 h-4 text-[#C59B27]" />
                <span>صورة QR</span>
                <input
                  ref={overlayFileInputRef}
                  type="file"
                  accept="image/*"
                  onChange={handleScanQrFile}
                  className="hidden"
                />
              </label>

              <button
                type="button"
                onClick={() => void stopCamera(true)}
                className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-red-600 hover:bg-red-700 text-white text-xs font-bold rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
                <span>إغلاق</span>
              </button>
            </div>
          </div>

          {/* Center Camera Feed & Reading Box */}
          <div className="relative flex-1 bg-black overflow-hidden flex items-center justify-center">
            {/* Keep Html5Qrcode mount node strictly empty of React children */}
            <div id={readerElementId} className="w-full h-full" />

            {/* Crisp Visual Scanning Reticle Overlay */}
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-3 p-4">
              <div
                className={`w-60 h-60 sm:w-72 sm:h-72 rounded-2xl border-2 relative shadow-[0_0_0_9999px_rgba(2,6,23,0.45)] ${
                  resolvedStudent ? 'border-emerald-400' : 'border-[#C59B27]'
                }`}
              >
                <span className="absolute -top-1 -right-1 w-7 h-7 border-t-4 border-r-4 border-[#C59B27] rounded-tr-lg" />
                <span className="absolute -top-1 -left-1 w-7 h-7 border-t-4 border-l-4 border-[#C59B27] rounded-tl-lg" />
                <span className="absolute -bottom-1 -right-1 w-7 h-7 border-b-4 border-r-4 border-[#C59B27] rounded-br-lg" />
                <span className="absolute -bottom-1 -left-1 w-7 h-7 border-b-4 border-l-4 border-[#C59B27] rounded-bl-lg" />
              </div>
              {cameraStarting && (
                <span className="px-3 py-1.5 rounded-lg bg-slate-900/90 text-xs font-bold text-amber-200">
                  جاري تهيئة الكاميرا...
                </span>
              )}
              {resolvedStudent && (
                <span className="px-3.5 py-1.5 rounded-lg bg-emerald-950/90 border border-emerald-400/50 text-xs font-bold text-emerald-100">
                  تم قراءة الدفتر وتثبيت الطالب — أدخل الدرجة بالأسفل ثم اضغط الحفظ
                </span>
              )}
            </div>

            {error && (
              <div className="absolute top-3 inset-x-3 sm:inset-x-auto sm:max-w-lg sm:left-1/2 sm:-translate-x-1/2 p-3 rounded-xl bg-red-950/95 border border-red-400/50 text-red-100 text-xs font-semibold text-center">
                {error}
              </div>
            )}

            {notice && !error && (
              <div className="absolute top-3 inset-x-3 sm:inset-x-auto sm:max-w-lg sm:left-1/2 sm:-translate-x-1/2 p-2.5 rounded-xl bg-emerald-950/90 border border-emerald-400/40 text-emerald-100 text-xs font-bold flex items-center justify-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                <span className="truncate">{notice}</span>
              </div>
            )}
          </div>

          {/* Bottom Score Entry Bar inside Fullscreen Camera */}
          <div className="bg-slate-900 border-t border-white/15 px-4 py-3.5 shrink-0">
            {!resolvedStudent ? (
              <div className="max-w-2xl mx-auto flex flex-wrap items-center justify-between gap-2 text-xs text-slate-300">
                <span>بانتظار قراءة رمز QR من الدفتر لعرض بيانات الطالب وحقل الدرجة (بدون حفظ تلقائي)...</span>
              </div>
            ) : (
              <form
                onSubmit={handleSaveScanGrade}
                className="max-w-3xl mx-auto flex flex-col sm:flex-row sm:items-center gap-3"
              >
                <div className="flex-1 min-w-0">
                  <p className="text-sm sm:text-base font-extrabold text-white truncate">
                    {resolvedStudent.fullName}
                  </p>
                  <p className="text-xs font-bold text-[#C59B27] mt-0.5">
                    {resolvedStudent.className} · شعبة {resolvedStudent.sectionName} · {activeSubject?.name || 'المادة'} ·{' '}
                    <span className="font-mono text-slate-300">{resolvedStudent.inquiryCode}</span>
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <input
                    ref={overlayScoreFieldRef}
                    aria-label="الدرجة السريعة"
                    type="text"
                    inputMode="decimal"
                    dir="ltr"
                    enterKeyHint="done"
                    required
                    value={scoreInput}
                    onChange={(e) => setScoreInput(e.target.value)}
                    placeholder={`0-${activeSubject?.maxScore ?? 100}`}
                    className="min-h-[48px] w-28 px-3 py-2 text-xl font-extrabold text-center rounded-xl bg-white text-[#0B1F3A] border-2 border-[#C59B27] tabular-nums focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={savingScan}
                    className="min-h-[48px] inline-flex items-center gap-2 px-4 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-extrabold rounded-xl cursor-pointer disabled:opacity-50"
                  >
                    <Save className="w-4 h-4" />
                    <span>{savingScan ? 'جاري الحفظ...' : 'حفظ (جاهزة للنشر)'}</span>
                  </button>
                  <button
                    type="button"
                    disabled={savingScan}
                    onClick={() => clearPendingStudentSelection(true)}
                    className="min-h-[48px] inline-flex items-center gap-1.5 px-3.5 py-2 bg-white/10 hover:bg-white/20 text-slate-200 text-xs font-bold rounded-xl cursor-pointer disabled:opacity-50"
                  >
                    <X className="w-4 h-4" />
                    <span>إلغاء</span>
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* SUB-TAB 2: CAMERA QR SCANNER + EXPLICIT SAVE + PERSISTED LOG + PUBLISH */}
      {/* ===================================================================== */}
      {subTab === 'scanner' && (
        <div className="space-y-5">
          {/* Live Scope Status KPIs */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="bg-white border border-slate-200 rounded-xl p-3.5">
              <p className="text-[11px] font-bold text-slate-500">إجمالي طلبة النطاق</p>
              <p className="font-display text-xl font-extrabold text-[#0B1F3A] tabular-nums mt-1">
                {scopeStats.totalStudents}
              </p>
            </div>
            <div className="bg-sky-50/80 border border-sky-200 rounded-xl p-3.5">
              <p className="text-[11px] font-bold text-sky-800">جاهزة للنشر (بانتظار الاعتماد)</p>
              <p className="font-display text-xl font-extrabold text-sky-950 tabular-nums mt-1">
                {scopeStats.readyCount}
              </p>
            </div>
            <div className="bg-emerald-50/80 border border-emerald-200 rounded-xl p-3.5">
              <p className="text-[11px] font-bold text-emerald-800">منشورة للطلبة</p>
              <p className="font-display text-xl font-extrabold text-emerald-950 tabular-nums mt-1">
                {scopeStats.publishedCount}
              </p>
            </div>
            <div className="bg-amber-50/80 border border-amber-200 rounded-xl p-3.5">
              <p className="text-[11px] font-bold text-amber-800">بانتظار الرصد</p>
              <p className="font-display text-xl font-extrabold text-amber-950 tabular-nums mt-1">
                {scopeStats.ungradedCount}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {/* Left Column: Scope + QR Camera/Image + Manual Search */}
            <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
              <div className="flex items-center gap-2.5 border-b border-slate-100 pb-3">
                <SectionIconBadge icon={ScanLine} tone="blue" size="sm" />
                <h3 className="font-display text-base font-bold text-[#0B1F3A]">
                  1) تحديد النطاق وقراءة باركود الدفتر
                </h3>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-1 xl:grid-cols-3 gap-3">
                <div>
                  <label htmlFor="scan-class" className="block text-xs font-bold text-slate-600 mb-1">
                    الصف الدراسي
                  </label>
                  <select
                    id="scan-class"
                    value={scannerClassId}
                    onChange={(e) => setScannerClassId(e.target.value)}
                    className="min-h-[44px] w-full px-3 py-2 text-sm rounded-lg border border-slate-300 bg-white"
                  >
                    <option value="">كل الصفوف</option>
                    {classes.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="scan-exam" className="block text-xs font-bold text-slate-600 mb-1">
                    الامتحان المستهدف
                  </label>
                  <select
                    id="scan-exam"
                    value={examId}
                    onChange={(e) => setExamId(e.target.value)}
                    className="min-h-[44px] w-full px-3 py-2 text-sm rounded-lg border border-slate-300 bg-white"
                  >
                    {exams.map((ex) => (
                      <option key={ex.id} value={ex.id}>
                        {ex.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="scan-subject" className="block text-xs font-bold text-slate-600 mb-1">
                    المادة الدراسية
                  </label>
                  <select
                    id="scan-subject"
                    value={subjectId}
                    onChange={(e) => setSubjectId(e.target.value)}
                    className="min-h-[44px] w-full px-3 py-2 text-sm rounded-lg border border-slate-300 bg-white"
                  >
                    {scopedSubjects.map((sub) => (
                      <option key={sub.id} value={sub.id}>
                        {sub.name} (من {sub.maxScore})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Camera Controls */}
              <div className="space-y-3 pt-2 border-t border-slate-100">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-700">قارئ الكاميرا والباركود:</span>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setIsVoiceModalOpen(true)}
                      className="min-h-[44px] inline-flex items-center gap-1.5 px-3.5 py-2 bg-gradient-to-r from-[#0B1F3A] to-[#1E4E8C] text-[#C59B27] border border-[#C59B27]/40 text-xs font-bold rounded-lg cursor-pointer hover:scale-105 transition shadow"
                    >
                      <Mic className="w-4 h-4 text-[#C59B27] animate-pulse" />
                      <span>رصد صوتي ذكي</span>
                    </button>
                    <label
                      title="مسح رمز QR من صورة محفوظة على الجهاز"
                      className="min-h-[44px] inline-flex items-center gap-1.5 px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300 text-xs font-bold rounded-lg cursor-pointer"
                    >
                      <Upload className="w-4 h-4 text-[#1E4E8C]" />
                      <span>مسح صورة QR</span>
                      <input
                        ref={fileInputRef}
                        type="file"
                        accept="image/*"
                        onChange={handleScanQrFile}
                        className="hidden"
                      />
                    </label>
                    <button
                      type="button"
                      disabled={cameraStarting}
                      onClick={() => void startCamera()}
                      className="group min-h-[44px] inline-flex items-center gap-1.5 px-4 py-2 bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white text-xs font-bold rounded-lg cursor-pointer disabled:opacity-50"
                    >
                      <Camera className="w-4 h-4 text-[#C59B27] transition-transform duration-200 group-hover:scale-110" />
                      <span>{cameraStarting ? 'جاري فتح الكاميرا...' : 'فتح الكاميرا بملء الشاشة'}</span>
                    </button>
                  </div>
                </div>

                <div id="qr-file-scratchpad" className="hidden" />

                {!fullscreenScannerOpen && (
                  <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 px-4 py-4 text-center text-xs text-slate-600 leading-relaxed">
                    عند قراءة باركود الدفتر يظهر اسم الطالب وحقل إدخال الدرجة؛ ويتم التثبيت ومنع الحفظ التلقائي حتى يضغط المسؤول على زر <strong className="text-[#0B1F3A]">حفظ الدرجة (جاهزة للنشر)</strong>.
                  </div>
                )}
              </div>

              {/* Manual, Live Autocomplete, or USB Barcode Input */}
              <form onSubmit={handleManualResolve} className="space-y-2.5 pt-2 border-t border-slate-100">
                <label htmlFor="ctrl-manual-code" className="block text-xs font-bold text-slate-700">
                  البحث برقم الهوية / الاسم أو قارئ الباركود (USB):
                </label>
                <div className="flex gap-2">
                  <div className="relative flex-1">
                    <Search className="w-4 h-4 text-slate-400 pointer-events-none absolute right-3 top-1/2 -translate-y-1/2" />
                    <input
                      id="ctrl-manual-code"
                      ref={manualInputRef}
                      type="text"
                      value={manualInput}
                      onChange={(e) => setManualInput(e.target.value)}
                      placeholder="اكتب رقم الهوية أو اسم الطالب..."
                      className="min-h-[44px] w-full pr-9 pl-3 py-2 text-sm rounded-lg border border-slate-300 bg-white focus:border-[#1E4E8C] focus:outline-none"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={resolvingStudent || !manualInput.trim()}
                    className="min-h-[44px] px-4 py-2 bg-[#1E4E8C] hover:bg-[#0B1F3A] text-white text-xs font-bold rounded-lg cursor-pointer shrink-0 disabled:opacity-50"
                  >
                    {resolvingStudent ? 'جاري البحث...' : 'تحديد الطالب'}
                  </button>
                </div>

                {liveMatchedStudents.length > 0 && (
                  <div className="border border-slate-200 rounded-lg bg-slate-50 divide-y divide-slate-200 overflow-hidden">
                    {liveMatchedStudents.map((st) => (
                      <button
                        key={st.studentId}
                        type="button"
                        onClick={() => {
                          setManualInput(st.inquiryCode);
                          void resolvePayload(st.inquiryCode);
                        }}
                        className="w-full px-3 py-2 text-right flex items-center justify-between gap-2 hover:bg-blue-50/70 transition-colors cursor-pointer text-xs"
                      >
                        <span className="font-bold text-[#0B1F3A] truncate">{st.fullName}</span>
                        <span className="text-[11px] text-slate-600 shrink-0 tabular-nums">
                          {st.className} · شعبة {st.sectionName} ·{' '}
                          <span className="font-mono font-bold text-[#1E4E8C]">{st.inquiryCode}</span>
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </form>

              {/* Quick Student Selector Grouped Automatically by Class & Section */}
              {groupedQuickStudents.length > 0 && (
                <details className="pt-2 border-t border-slate-100">
                  <summary className="text-xs font-bold text-[#0B1F3A] cursor-pointer select-none py-1">
                    اختيار سريع للطلبة (مقسمون حسب الصف والشعبة · {scopedStudentsForSearch.length})
                  </summary>
                  <div className="mt-2.5 max-h-64 overflow-y-auto space-y-2.5 pr-0.5">
                    {groupedQuickStudents.map((grp) => {
                      const theme = getClassColorTheme(grp.className);
                      return (
                        <div key={grp.key} className={`rounded-lg border ${theme.cardBorder} ${theme.cardBg} p-2 space-y-1.5`}>
                          <div className="flex items-center justify-between text-[11px] font-extrabold text-[#0B1F3A]">
                            <span>
                              {grp.className} · شعبة {grp.sectionName}
                            </span>
                            <span className="tabular-nums opacity-75">{grp.items.length} طالب</span>
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {grp.items.map((st) => (
                              <button
                                key={st.studentId}
                                type="button"
                                onClick={() => void resolvePayload(st.inquiryCode)}
                                className="px-2 py-1 rounded bg-white hover:bg-blue-50 border border-slate-200 text-[11px] font-bold text-[#0B1F3A] cursor-pointer transition-colors"
                              >
                                {st.fullName}
                              </button>
                            ))}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </details>
              )}
            </div>

            {/* Right Column: Explicit Score Entry Form + Publish Control + Persisted List */}
            <div className="lg:col-span-7 space-y-5">
              <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
                  <div className="flex items-center gap-2.5">
                    <SectionIconBadge icon={ClipboardCheck} tone="emerald" size="sm" />
                    <div>
                      <h3 className="font-display text-base font-bold text-[#0B1F3A]">
                        2) إدخال الدرجة والاعتماد بالضغط على زر الحفظ
                      </h3>
                      <p className="text-[11px] text-slate-500">
                        تبقى الدرجة مؤقتة أمام المسؤول ولا تُسجل في النظام حتى الضغط على «حفظ الدرجة (جاهزة للنشر)».
                      </p>
                    </div>
                  </div>
                  {resolvedStudent && (
                    <button
                      type="button"
                      disabled={savingScan}
                      onClick={() => clearPendingStudentSelection(true)}
                      className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 bg-slate-100 hover:bg-slate-200 border border-slate-300 text-slate-700 text-xs font-bold rounded-lg cursor-pointer disabled:opacity-50"
                    >
                      <X className="w-3.5 h-3.5" />
                      <span>إلغاء / طالب آخر</span>
                    </button>
                  )}
                </div>

                {!resolvedStudent ? (
                  <div className="p-8 border border-dashed border-slate-200 rounded-xl text-center text-sm text-slate-500">
                    بانتظار قراءة باركود الدفتر أو اختيار الطالب لفتح مربع الدرجة...
                  </div>
                ) : (
                  <form onSubmit={handleSaveScanGrade} className="space-y-4">
                    <div
                      className={`p-4 rounded-xl border ${
                        getClassColorTheme(resolvedStudent.className || '').cardBg
                      } ${getClassColorTheme(resolvedStudent.className || '').cardBorder}`}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <p className="text-xs font-bold text-slate-600">الطالب المحدد حالياً:</p>
                          <p className="font-display text-lg font-extrabold text-[#0B1F3A] mt-0.5">
                            {resolvedStudent.fullName}
                          </p>
                          <p className="text-xs font-bold text-slate-800 mt-1">
                            الصف: {resolvedStudent.className} · الشعبة: {resolvedStudent.sectionName} · الهوية:{' '}
                            <span className="font-mono text-[#1E4E8C]">{resolvedStudent.inquiryCode}</span>
                          </p>
                        </div>
                        {resolvedExistingStatus && (
                          <span
                            className={`px-2.5 py-1 rounded-md text-[11px] font-bold border ${
                              resolvedExistingStatus === 'published'
                                ? 'bg-emerald-100 text-emerald-900 border-emerald-300'
                                : 'bg-sky-100 text-sky-900 border-sky-300'
                            }`}
                          >
                            {resolvedExistingStatus === 'published'
                              ? 'منشورة مسبقاً — سيتحوّل حفظها إلى جاهزة للنشر'
                              : 'درجة محفوظة مسبقاً'}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label htmlFor="ctrl-score" className="block text-xs font-bold text-slate-700 mb-1">
                          الدرجة ({activeSubject?.name || 'المادة'} · من {activeSubject?.maxScore ?? 100})
                        </label>
                        <input
                          id="ctrl-score"
                          ref={scoreFieldRef}
                          type="text"
                          inputMode="decimal"
                          dir="ltr"
                          required
                          value={scoreInput}
                          onChange={(e) => setScoreInput(e.target.value)}
                          placeholder={`0-${activeSubject?.maxScore ?? 100}`}
                          className="min-h-[54px] w-full px-3 py-2 text-2xl font-extrabold text-center rounded-lg border-2 border-[#1E4E8C] tabular-nums focus:outline-none"
                        />
                      </div>
                      <div>
                        <label htmlFor="ctrl-notes" className="block text-xs font-bold text-slate-700 mb-1">
                          ملاحظات الكونترول (اختياري)
                        </label>
                        <input
                          id="ctrl-notes"
                          type="text"
                          value={notesInput}
                          onChange={(e) => setNotesInput(e.target.value)}
                          placeholder="أي ملاحظة على الدفتر..."
                          className="min-h-[48px] w-full px-3 py-2 text-sm rounded-lg border border-slate-300 focus:border-[#1E4E8C] focus:outline-none"
                        />
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                      <span className="text-xs font-bold text-sky-900 bg-sky-50 border border-sky-200 px-3 py-1.5 rounded-lg">
                        الحالة عند الضغط على الحفظ: جاهزة للنشر
                      </span>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={savingScan}
                          onClick={() => clearPendingStudentSelection(true)}
                          className="min-h-[44px] inline-flex items-center gap-1.5 px-4 py-2 bg-slate-100 hover:bg-slate-200 border border-slate-300 text-slate-800 text-xs font-bold rounded-lg cursor-pointer disabled:opacity-50"
                        >
                          <X className="w-4 h-4" />
                          <span>إلغاء</span>
                        </button>
                        <button
                          type="submit"
                          disabled={savingScan || !scoreInput.trim()}
                          className="min-h-[44px] inline-flex items-center gap-2 px-5 py-2.5 bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white text-sm font-bold rounded-lg cursor-pointer disabled:opacity-50"
                        >
                          <Save className="w-4 h-4 text-[#C59B27]" />
                          <span>{savingScan ? 'جاري الحفظ...' : 'حفظ الدرجة (جاهزة للنشر)'}</span>
                        </button>
                      </div>
                    </div>
                  </form>
                )}
              </div>

              {/* Direct Control Publish Panel */}
              {canPublish && (
                <div className="bg-emerald-50/70 border border-emerald-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <SectionIconBadge icon={Send} tone="emerald" size="sm" />
                    <div className="space-y-0.5">
                      <h4 className="font-display text-sm font-bold text-[#0B1F3A]">
                        اعتماد ونشر الدرجات الجاهزة للطلبة
                      </h4>
                      <p className="text-xs text-slate-600">
                        نشر درجات {activeSubject?.name || 'المادة'} ({activeExam?.name || 'الامتحان'}) ليتمكن الطلبة وأولياء الأمور من عرضها.
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {scopeStats.readyCount > 0 && (
                      <button
                        type="button"
                        disabled={publishingControl}
                        onClick={() => void handlePublishControlGrades(true)}
                        className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 bg-white hover:bg-emerald-100 border border-emerald-300 text-emerald-900 text-xs font-bold rounded-lg cursor-pointer disabled:opacity-50"
                      >
                        <Send className="w-3.5 h-3.5" />
                        <span>نشر الدرجات الجاهزة ({scopeStats.readyCount})</span>
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={publishingControl || !examId}
                      onClick={() => void handlePublishControlGrades(false)}
                      className="min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold rounded-lg cursor-pointer disabled:opacity-50"
                    >
                      <Send className="w-3.5 h-3.5" />
                      <span>{publishingControl ? 'جاري النشر...' : 'اعتماد النشر الكامل للمادة'}</span>
                    </button>
                  </div>
                </div>
              )}

              {/* Persisted Control Grades Grouped by Class & Section */}
              <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
                  <div className="flex items-center gap-2.5">
                    <SectionIconBadge icon={Layers} tone="indigo" size="sm" />
                    <div>
                      <h4 className="font-display text-sm font-bold text-[#0B1F3A]">
                        سجل الدرجات المحفوظة في الكونترول ({mergedControlGrades.length})
                      </h4>
                      <p className="text-[11px] text-slate-500">
                        محفوظة مباشرة في قاعدة البيانات ومقسمة حسب الصف والشعبة.
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => void loadPersistedControlGrades()}
                    disabled={loadingGrades}
                    className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-bold text-slate-700 cursor-pointer disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${loadingGrades ? 'animate-spin' : ''}`} />
                    <span>تحديث</span>
                  </button>
                </div>

                {/* Filter & Search Bar */}
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-1.5 p-1 rounded-lg bg-slate-100">
                    {(
                      [
                        { id: 'all', label: `الكل (${mergedControlGrades.length})` },
                        { id: 'ready', label: `جاهزة للنشر (${scopeStats.readyCount})` },
                        { id: 'published', label: `منشورة (${scopeStats.publishedCount})` },
                      ] as const
                    ).map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => setStatusFilter(f.id)}
                        className={`px-3 py-1.5 text-xs font-bold rounded-md cursor-pointer transition-colors ${
                          statusFilter === f.id
                            ? 'bg-[#0B1F3A] text-white'
                            : 'text-slate-600 hover:text-[#0B1F3A]'
                        }`}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>

                  <div className="relative flex-1 min-w-[200px] max-w-xs">
                    <Search className="w-3.5 h-3.5 text-slate-400 pointer-events-none absolute right-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={listSearchQuery}
                      onChange={(e) => setListSearchQuery(e.target.value)}
                      placeholder="تصفية القائمة بالاسم أو الهوية..."
                      className="min-h-[38px] w-full pr-8 pl-3 py-1.5 text-xs rounded-lg border border-slate-300 bg-white focus:border-[#1E4E8C] focus:outline-none"
                    />
                  </div>
                </div>

                {loadingGrades && mergedControlGrades.length === 0 ? (
                  <div className="p-6 text-center text-xs text-slate-500">
                    جاري تحميل سجل الدرجات المحفوظة...
                  </div>
                ) : groupedControlGrades.length === 0 ? (
                  <div className="p-6 border border-dashed border-slate-200 rounded-xl text-center text-xs text-slate-500">
                    لا توجد درجات محفوظة ضمن هذا النطاق أو التصفية الحالية.
                  </div>
                ) : (
                  <div className="space-y-3">
                    {groupedControlGrades.map((group) => {
                      const theme = getClassColorTheme(group.className);
                      return (
                        <div key={group.key} className={`rounded-xl border ${theme.cardBorder} overflow-hidden`}>
                          <div className={`px-3.5 py-2 border-b ${theme.cardBorder} ${theme.cardBg} flex items-center justify-between text-xs font-extrabold text-[#0B1F3A]`}>
                            <span>
                              {group.className} — شعبة {group.sectionName}
                            </span>
                            <span className="tabular-nums text-slate-600">{group.items.length} طالب</span>
                          </div>
                          <div className="divide-y divide-slate-100 bg-white">
                            {group.items.map((sc) => (
                              <div key={sc.id} className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                                <div className="space-y-0.5 min-w-0">
                                  <div className="font-bold text-[#0B1F3A] flex flex-wrap items-center gap-1.5">
                                    <span>{sc.fullName}</span>
                                    <span className="text-[11px] font-mono text-slate-500">
                                      ({sc.inquiryCode})
                                    </span>
                                  </div>
                                  <div className="text-[11px] text-slate-500 flex flex-wrap items-center gap-1.5">
                                    <span>
                                      {sc.subjectName} — {sc.examName}
                                    </span>
                                    {sc.offlineQueued ? (
                                      <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 font-bold">
                                        محلياً بانتظار المزامنة
                                      </span>
                                    ) : sc.status === 'published' ? (
                                      <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-900 font-bold">
                                        منشورة للطلبة
                                      </span>
                                    ) : (
                                      <span className="px-1.5 py-0.5 rounded bg-sky-100 text-sky-900 font-bold">
                                        جاهزة للنشر
                                      </span>
                                    )}
                                    {sc.notes && (
                                      <span className="text-slate-600">· {sc.notes}</span>
                                    )}
                                  </div>
                                </div>
                                <div className="flex items-center gap-2.5 tabular-nums shrink-0">
                                  <span className="px-3 py-1 rounded-md bg-slate-100 font-extrabold text-[#1E4E8C] text-base sm:text-lg tabular-nums">
                                    {sc.score}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => void resolvePayload(sc.inquiryCode)}
                                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 hover:bg-blue-50 text-[#0B1F3A] font-bold cursor-pointer"
                                  >
                                    <Edit3 className="w-3.5 h-3.5 text-[#1E4E8C]" />
                                    <span>تعديل</span>
                                  </button>
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      <VoiceGradeDictationModal
        isOpen={isVoiceModalOpen}
        onClose={() => setIsVoiceModalOpen(false)}
        students={(allYearStudents.length > 0 ? allYearStudents : cards).map((c) => ({
          id: c.studentId,
          academicYearId: selectedYearId || 1,
          fullName: c.fullName,
          inquiryCode: c.inquiryCode,
          classId: c.classId,
          sectionId: c.sectionId,
          className: c.className,
          sectionName: c.sectionName,
          isActive: true,
          notes: '',
          createdAt: '',
          updatedAt: '',
        }))}
        classes={classes}
        sections={sections}
        subjects={scopedSubjects}
        exams={exams}
        grades={persistedGrades.map((pg, idx) => ({
          id: idx + 1,
          academicYearId: selectedYearId || 1,
          studentId: pg.studentId,
          subjectId: pg.subjectId,
          examId: pg.examId,
          score: pg.score,
          status: pg.status,
          notes: pg.notes,
          updatedBy: pg.updatedBy || '',
          updatedAt: pg.updatedAt || '',
          publishedAt: null,
        }))}
        onSaveGrade={async (payload) => {
          await apiFetch('/api/admin/grades/save', {
            method: 'POST',
            body: JSON.stringify({
              ...(selectedYearId ? { yearId: selectedYearId } : {}),
              subjectId: payload.subjectId,
              examId: payload.examId,
              entries: [
                {
                  studentId: payload.studentId,
                  score: payload.score,
                  status: 'ready',
                  notes: payload.notes || 'رصد صوتي كنترول',
                },
              ],
            }),
          });
          await loadPersistedControlGrades();
          onChanged();
        }}
        defaultClassId={Number(scannerClassId || classId) || undefined}
        defaultSectionId={sectionId !== 'all' ? Number(sectionId) || undefined : undefined}
        defaultSubjectId={Number(subjectId) || undefined}
        defaultExamId={Number(examId) || undefined}
      />
    </div>
  );
}
