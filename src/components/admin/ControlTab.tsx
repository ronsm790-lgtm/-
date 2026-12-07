import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { Html5Qrcode } from 'html5-qrcode';
import QRCode from 'qrcode';
import {
  Camera,
  CameraOff,
  CheckCircle2,
  ClipboardCheck,
  FileText,
  ImageDown,
  Layers,
  Printer,
  QrCode,
  RefreshCw,
  RotateCcw,
  ScanLine,
  Save,
  Search,
  Send,
  SwitchCamera,
  Upload,
  X,
  Mic,
} from 'lucide-react';
import { VoiceGradeDictationModal } from './VoiceGradeDictationModal.tsx';
import { apiFetch } from '../../lib/api.ts';
import { getClassColorTheme } from '../../lib/classColors.ts';
import { groupControlEntriesByClassAndSection } from '../../lib/controlGrouping.ts';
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
import { useUndo } from '../../lib/undoManager.tsx';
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

interface RecentControlScan {
  id: string;
  studentId: number;
  fullName: string;
  inquiryCode: string;
  className: string;
  sectionName: string;
  subjectId: number;
  subjectName: string;
  examId: number;
  examName: string;
  score: number;
  status: 'ready' | 'published';
  offlineQueued?: boolean;
  time: string;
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
  const { stack, pushUndo, triggerUndo, isUndoing } = useUndo();
  const latestUndo = stack.length > 0 ? stack[stack.length - 1] : null;
  const [subTab, setSubTab] = useState<'cards' | 'scanner'>('cards');
  const [classId, setClassId] = useState<string>(classes[0] ? String(classes[0].id) : '');
  const [sectionId, setSectionId] = useState<string>('all');

  // Cards state
  const [cards, setCards] = useState<ControlStudentCard[]>([]);
  const [loadingCards, setLoadingCards] = useState(false);
  const [exportMode, setExportMode] = useState<'print' | 'pdf' | 'word' | 'png' | null>(null);
  const qrPageRefs = useRef<Array<HTMLDivElement | null>>([]);

  // Scanner & live lookup state
  const [allYearStudents, setAllYearStudents] = useState<ControlStudentCard[]>([]);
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
  const [scoreInput, setScoreInput] = useState('');
  const [notesInput, setNotesInput] = useState('');
  const [savingScan, setSavingScan] = useState(false);
  const [publishingControl, setPublishingControl] = useState(false);
  const [recentScans, setRecentScans] = useState<RecentControlScan[]>([]);
  const [lastSavedScanId, setLastSavedScanId] = useState<string | null>(null);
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

  // Filter subjects cleanly for the resolved student's class (and exclude Grade 6 Computer)
  const targetClassForSubjects = resolvedStudent ? resolvedStudent.classId : Number(classId);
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
    if (
      scopedSubjects.length > 0 &&
      !scopedSubjects.some((s) => String(s.id) === subjectId)
    ) {
      setSubjectId(String(scopedSubjects[0].id));
    }
  }, [scopedSubjects, subjectId]);

  const activeSubject = useMemo(
    () => scopedSubjects.find((s) => String(s.id) === subjectId) ?? null,
    [scopedSubjects, subjectId]
  );

  const loadAllYearStudents = useCallback(async () => {
    try {
      const qs = new URLSearchParams({
        ...(selectedYearId ? { yearId: String(selectedYearId) } : {}),
        sectionId: 'all',
      }).toString();
      const res = await apiFetch<{ students: ControlStudentCard[] }>(`/api/admin/control/students?${qs}`);
      setAllYearStudents(res.students ?? []);
    } catch {
      // handled gracefully via server resolve
    }
  }, [selectedYearId]);

  useEffect(() => {
    void loadAllYearStudents();
  }, [loadAllYearStudents]);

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
      loadCards();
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

  const liveMatchedStudents = useMemo(() => {
    const q = manualInput.trim();
    if (!q || q.startsWith('{')) return [];
    const normCodeQ = normalizeArabicIndicDigits(q).replace(/\s+/g, '');
    const normNameQ = normalizeArabicText(q);
    return allYearStudents
      .filter((st) => {
        const stCode = normalizeArabicIndicDigits(st.inquiryCode).replace(/\s+/g, '');
        const stName = normalizeArabicText(st.fullName);
        return (normCodeQ && stCode.includes(normCodeQ)) || (normNameQ && stName.includes(normNameQ));
      })
      .slice(0, 6);
  }, [manualInput, allYearStudents]);

  const resolvePayload = async (rawPayload: string) => {
    const clean = rawPayload.trim();
    if (!clean) return;
    setError(null);
    setNotice(null);
    setResolvingStudent(true);
    try {
      let queryToResolve = clean;
      if (!clean.startsWith('{') && liveMatchedStudents.length === 1 && !/^\d+$/.test(normalizeArabicIndicDigits(clean))) {
        queryToResolve = liveMatchedStudents[0].inquiryCode;
      }

      const res = await apiFetch<{
        student: Student;
        existingGrade?: { score: number | null; status: string; notes: string } | null;
      }>('/api/admin/control/resolve-student', {
        method: 'POST',
        body: JSON.stringify({
          ...(selectedYearId ? { yearId: selectedYearId } : {}),
          payload: queryToResolve,
          subjectId: subjectId ? Number(subjectId) : undefined,
          examId: examId ? Number(examId) : undefined,
        }),
      });
      setResolvedStudent(res.student);
      if (res.existingGrade && res.existingGrade.score !== null) {
        setScoreInput(String(res.existingGrade.score));
        setNotesInput(res.existingGrade.notes || '');
        setNotice(
          `تم تحديد الطالب (${res.student.fullName} — ${res.student.className} / شعبة ${res.student.sectionName}) واسترجاع الدرجة المرصودة مسبقاً (${res.existingGrade.score}).`
        );
      } else {
        setScoreInput('');
        setNotesInput('');
        setNotice(
          `تم تحديد الطالب (${res.student.fullName} — ${res.student.className} / شعبة ${res.student.sectionName}) — أدخل الدرجة الآن.`
        );
      }
      setTimeout(() => {
        if (fullscreenScannerOpen && overlayScoreFieldRef.current) {
          overlayScoreFieldRef.current.focus();
          overlayScoreFieldRef.current.select();
        } else {
          scoreFieldRef.current?.focus();
        }
      }, 90);
    } catch (err: any) {
      setResolvedStudent(null);
      setError(err?.message || 'الباركود أو رقم الهوية غير مطابق لأي طالب نشط في هذا العام.');
    } finally {
      setResolvingStudent(false);
    }
  };

  const startCamera = async (overrideCameraId?: string) => {
    setError(null);
    setNotice(null);
    setCameraStarting(true);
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
        if (now - lastScanTimeRef.current < 1400) return;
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
    }
  };

  const handleManualResolve = (e: FormEvent) => {
    e.preventDefault();
    void resolvePayload(manualInput);
  };

  const handleSaveScanGrade = async (e: FormEvent) => {
    e.preventDefault();
    if (!resolvedStudent || !subjectId || !examId) {
      setError('يرجى مسح باركود الطالب واختيار الامتحان والمادة أولاً.');
      return;
    }
    const maxScore = activeSubject?.maxScore ?? 100;
    const check = validateScoreInput(scoreInput, maxScore);
    if (!check.valid || check.score === null) {
      setError(check.error || 'يرجى إدخال درجة صالحة.');
      return;
    }

    setSavingScan(true);
    setError(null);
    setNotice(null);

    const payloadBody = {
      ...(selectedYearId ? { yearId: selectedYearId } : {}),
      studentId: resolvedStudent.id,
      subjectId: Number(subjectId),
      examId: Number(examId),
      score: check.score,
      notes: notesInput.trim(),
    };

    try {
      // Capture prior grade value for undo support
      let previousScore: number | null = null;
      let previousStatus = 'draft';
      try {
        const acad = await apiFetch<{ grades: Array<{ examId: number; subjectId?: number; subjectName: string; score: number | null; status: string }> }>(
          `/api/admin/students/${resolvedStudent.id}/academic`
        );
        const match = acad.grades?.find(
          (g) =>
            g.examId === Number(examId) &&
            (g.subjectId ? g.subjectId === Number(subjectId) : g.subjectName === activeSubject?.name)
        );
        if (match) {
          previousScore = match.score;
          previousStatus = match.status;
        }
      } catch {
        // offline or unavailable
      }

      const result = await saveWithOfflineFallback<{
        ok: boolean;
        saved?: {
          fullName: string;
          subjectName: string;
          examName: string;
          score: number;
        };
      }>('/api/admin/control/scan-grade', 'POST', payloadBody, `رصد كونترول: ${resolvedStudent.fullName}`);

      const examName = exams.find((ex) => String(ex.id) === examId)?.name || '';
      const subjectName = activeSubject?.name || '';
      const scanRecordId = `${Date.now()}-${resolvedStudent.id}`;
      const savedStudentClass = resolvedStudent.className || '';
      const savedStudentSection = resolvedStudent.sectionName || '';

      pushUndo(
        `التراجع عن درجة الكونترول: ${resolvedStudent.fullName} (${subjectName})`,
        async () => {
          await apiFetch('/api/admin/grades/save', {
            method: 'POST',
            body: JSON.stringify({
              ...(selectedYearId ? { yearId: selectedYearId } : {}),
              subjectId: Number(subjectId),
              examId: Number(examId),
              entries: [
                {
                  studentId: resolvedStudent.id,
                  score: previousScore,
                  status: previousStatus,
                  notes: '',
                },
              ],
            }),
          });
          setRecentScans((prev) => prev.filter((item) => item.id !== scanRecordId));
          setLastSavedScanId((prev) => (prev === scanRecordId ? null : prev));
          const scannedForSubject = recentScans.filter(
            (sc) => sc.examId === Number(examId) && (!subjectId || sc.subjectId === Number(subjectId))
          );
          if (scannedForSubject.length > 0) {
            void emitStudentGradeNotifications({
              actorName: 'لجنة الكونترول',
              action: 'published',
              items: scannedForSubject.map((sc) => ({
                studentNationalId: sc.inquiryCode,
                studentName: sc.fullName,
                subjectId: sc.subjectId,
                subjectName: sc.subjectName,
                examId: sc.examId,
                examName: sc.examName,
                score: sc.score,
                status: 'published',
              })),
            });
          }
          onChanged();
        }
      );

      setRecentScans((prev) => {
        const filtered = prev.filter(
          (item) =>
            !(
              item.studentId === resolvedStudent.id &&
              item.subjectId === Number(subjectId) &&
              item.examId === Number(examId)
            )
        );
        return [
          {
            id: scanRecordId,
            studentId: resolvedStudent.id,
            fullName: resolvedStudent.fullName,
            inquiryCode: resolvedStudent.inquiryCode,
            className: savedStudentClass,
            sectionName: savedStudentSection,
            subjectId: Number(subjectId),
            subjectName,
            examId: Number(examId),
            examName,
            score: check.score!,
            status: 'ready',
            offlineQueued: result.queued,
            time: new Date().toLocaleTimeString('ar-IQ', { hour: '2-digit', minute: '2-digit' }),
          },
          ...filtered,
        ];
      });
      setLastSavedScanId(scanRecordId);

      setNotice(
        result.queued
          ? `تم حفظ درجة (${resolvedStudent.fullName} — ${savedStudentClass} / شعبة ${savedStudentSection}) محلياً دون إنترنت.`
          : `تم رصد درجة (${resolvedStudent.fullName} — ${savedStudentClass} / شعبة ${savedStudentSection}: ${check.score}) في ${subjectName} بحالة «جاهزة للنشر».`
      );
      setResolvedStudent(null);
      setScoreInput('');
      setNotesInput('');
      setManualInput('');
      if (!result.queued) {
        void emitStudentGradeNotifications({
          actorName: 'لجنة الكونترول',
          action: 'saved',
          items: [
            {
              studentNationalId: resolvedStudent.inquiryCode,
              studentName: resolvedStudent.fullName,
              subjectId: Number(subjectId),
              subjectName: subjectName || 'المادة',
              examId: Number(examId),
              examName: examName || 'الامتحان',
              score: check.score!,
              status: 'ready',
            },
          ],
        });
        onChanged();
      }
      if (!fullscreenScannerOpen) {
        setTimeout(() => manualInputRef.current?.focus(), 60);
      }
    } catch (err: any) {
      setError(err?.message || 'تعذر حفظ درجة الكونترول.');
    } finally {
      setSavingScan(false);
    }
  };

  const handleUndoInsideScanner = async () => {
    setError(null);
    await triggerUndo();
    setNotice('تم التراجع عن آخر درجة مرصودة عبر الكونترول بنجاح.');
  };

  const handlePublishControlGrades = async (onlyScanned = false) => {
    if (!canPublish || !examId) return;
    setPublishingControl(true);
    setError(null);
    setNotice(null);
    try {
      const targetStudentIds = onlyScanned
        ? Array.from(new Set(recentScans.map((s) => s.studentId)))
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
          ...(targetStudentIds && targetStudentIds.length > 0 ? { studentIds: targetStudentIds } : {}),
        }),
      });

      setRecentScans((prev) =>
        prev.map((sc) =>
          sc.examId === Number(examId) && (!subjectId || sc.subjectId === Number(subjectId))
            ? { ...sc, status: 'published' }
            : sc
        )
      );
      setNotice(
        res.publishedCount > 0
          ? `تم اعتماد ونشر ${res.publishedCount} درجة مباشرة من قسم الكونترول (${res.subjectName} — ${res.examName}).`
          : `الدرجات المرصودة (${res.subjectName} — ${res.examName}) منشورة مسبقاً أو لا توجد درجات معلّقة للنشر.`
      );
      onChanged();
    } catch (err: any) {
      setError(err?.message || 'تعذر اعتماد نشر الدرجات من قسم الكونترول.');
    } finally {
      setPublishingControl(false);
    }
  };

  const groupedRecentScans = useMemo(
    () => groupControlEntriesByClassAndSection(recentScans),
    [recentScans]
  );

  const groupedQuickStudents = useMemo(
    () => groupControlEntriesByClassAndSection(allYearStudents),
    [allYearStudents]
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
            : 'قراءة رمز QR بالكاميرا أو الباركود اليدوي لفتح حقل الدرجة وحفظها بحالة «جاهزة للنشر» فوراً'}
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
                    className="print-sheet a4-sheet mx-auto border border-slate-300 bg-white text-black p-[6.5mm] flex flex-col gap-[3mm] shadow-xs print:shadow-none"
                  >
                    <div className="flex items-center justify-between border-b border-black pb-1.5 text-[11px] font-bold text-[#0B1F3A]">
                      <span>إعدادية المنتظر للبنين — بطاقات باركود الكونترول (4×5)</span>
                      <span className="tabular-nums">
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
                              <p className="text-[10.5px] font-extrabold text-[#0B1F3A] leading-tight line-clamp-2">
                                {card.fullName}
                              </p>
                              <p className="text-[9.5px] font-semibold text-slate-700">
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
                            <span className="font-mono text-[10.5px] font-bold text-[#1E4E8C] tabular-nums">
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
      {/* FULLSCREEN CAMERA QR SCANNER OVERLAY + INLINE INSTANT GRADE + UNDO   */}
      {/* ===================================================================== */}
      {fullscreenScannerOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="الماسح الضوئي بملء الشاشة"
          className="no-print fixed top-0 inset-x-0 bottom-[calc(4rem+env(safe-area-inset-bottom,0px))] z-[120] w-screen overflow-hidden bg-slate-950 text-white flex flex-col"
        >
          {/* Top Bar */}
          <div className="px-3 sm:px-5 py-3 bg-[#0B1F3A] border-b border-white/10 flex flex-wrap items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              <div className="w-8 h-8 rounded-lg bg-[#C59B27] text-[#0B1F3A] flex items-center justify-center shrink-0">
                <ScanLine className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <p className="text-xs font-extrabold text-white truncate">
                  {activeSubject?.name || 'المادة'} · {exams.find((e) => String(e.id) === examId)?.name || 'الامتحان'}
                </p>
                <p className="text-[11px] text-slate-300 truncate">
                  وجّه مربع القراءة على باركود الطالب لرصد الدرجة مباشرة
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

              {latestUndo && (
                <button
                  type="button"
                  disabled={isUndoing}
                  onClick={() => void handleUndoInsideScanner()}
                  className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-1.5 bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/50 text-amber-200 text-xs font-bold rounded-lg cursor-pointer disabled:opacity-50"
                >
                  <RotateCcw className="w-4 h-4" />
                  <span>تراجع</span>
                </button>
              )}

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
              <div className="w-60 h-60 sm:w-72 sm:h-72 rounded-2xl border-2 border-[#C59B27] shadow-[0_0_0_9999px_rgba(2,6,23,0.45)] relative">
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
                <span>بانتظار قراءة رمز QR من الدفتر لإظهار اسم الطالب ومربع الدرجة مباشرة...</span>
                {lastSavedScanId && latestUndo && (
                  <button
                    type="button"
                    disabled={isUndoing}
                    onClick={() => void handleUndoInsideScanner()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500/20 text-amber-200 border border-amber-400/40 font-bold cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>تراجع عن آخر درجة</span>
                  </button>
                )}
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
                    {resolvedStudent.className} · شعبة {resolvedStudent.sectionName} ·{' '}
                    <span className="font-mono text-slate-300">{resolvedStudent.inquiryCode}</span>
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <input
                    ref={overlayScoreFieldRef}
                    aria-label="الدرجة السريعة"
                    type="number"
                    inputMode="decimal"
                    enterKeyHint="done"
                    min={0}
                    max={activeSubject?.maxScore ?? 100}
                    step="0.5"
                    required
                    value={scoreInput}
                    onChange={(e) => setScoreInput(e.target.value)}
                    placeholder={`0-${activeSubject?.maxScore ?? 100}`}
                    className="min-h-[48px] w-28 px-3 py-2 text-xl font-extrabold text-center rounded-xl bg-white text-[#0B1F3A] border-2 border-[#C59B27] tabular-nums focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={savingScan}
                    className="min-h-[48px] inline-flex items-center gap-2 px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-extrabold rounded-xl cursor-pointer disabled:opacity-50"
                  >
                    <Save className="w-4 h-4" />
                    <span>{savingScan ? 'حفظ...' : 'حفظ مباشر'}</span>
                  </button>
                  {latestUndo && (
                    <button
                      type="button"
                      disabled={isUndoing}
                      onClick={() => void handleUndoInsideScanner()}
                      title="التراجع عن آخر حفظ"
                      className="min-h-[48px] inline-flex items-center gap-1.5 px-3.5 py-2 bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/50 text-amber-200 text-xs font-bold rounded-xl cursor-pointer disabled:opacity-50"
                    >
                      <RotateCcw className="w-4 h-4" />
                      <span>تراجع</span>
                    </button>
                  )}
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* SUB-TAB 2: CAMERA QR SCANNER + SCORE ENTRY + AUTO-GROUPING + PUBLISH  */}
      {/* ===================================================================== */}
      {subTab === 'scanner' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Left Column: Exam & Subject Scope + Camera/Barcode Reader */}
          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex items-center gap-2.5 border-b border-slate-100 pb-3">
              <SectionIconBadge icon={ScanLine} tone="blue" size="sm" />
              <h3 className="font-display text-base font-bold text-[#0B1F3A]">
                1) تحديد الامتحان والمادة ومسح باركود الدفتر
              </h3>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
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
                <span className="text-xs font-bold text-slate-700">قارئ الكاميرا بملء الشاشة:</span>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setIsVoiceModalOpen(true)}
                    className="min-h-[44px] inline-flex items-center gap-1.5 px-3.5 py-2 bg-gradient-to-r from-[#0B1F3A] to-[#1E4E8C] text-[#C59B27] border border-[#C59B27]/40 text-xs font-bold rounded-lg cursor-pointer hover:scale-105 transition shadow"
                  >
                    <Mic className="w-4 h-4 text-[#C59B27] animate-pulse" />
                    <span>رصد صوتي ذكي 🎙️</span>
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
                <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 px-4 py-5 text-center text-xs text-slate-600">
                  عند الضغط على «فتح الكاميرا بملء الشاشة» سيظهر مربع القراءة مباشرة مع اسم الطالب ومربع الدرجة وزر التراجع.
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
                  اختيار سريع للطلبة (مقسمون تلقائياً حسب الصفوف والشعب · {allYearStudents.length})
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

          {/* Right Column: Focused Student Score Entry + Auto-Grouped Recent Log + Control Publish */}
          <div className="lg:col-span-7 space-y-5">
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
                <div className="flex items-center gap-2.5">
                  <SectionIconBadge icon={ClipboardCheck} tone="emerald" size="sm" />
                  <h3 className="font-display text-base font-bold text-[#0B1F3A]">
                    2) رصد الدرجة السريع (تُحفظ فوراً بحالة «جاهزة للنشر»)
                  </h3>
                </div>
                {latestUndo && (
                  <button
                    type="button"
                    disabled={isUndoing}
                    onClick={() => void handleUndoInsideScanner()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-amber-50 hover:bg-amber-100 border border-amber-300 text-amber-900 text-xs font-bold rounded-lg cursor-pointer disabled:opacity-50"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>تراجع عن آخر رصد</span>
                  </button>
                )}
              </div>

              {!resolvedStudent ? (
                <div className="p-8 border border-dashed border-slate-200 rounded-xl text-center text-sm text-slate-500">
                  بانتظار مسح رمز QR للطالب أو اختياره لفتح حقل رصد الدرجة وعرض صفه وشعبته...
                </div>
              ) : (
                <form onSubmit={handleSaveScanGrade} className="space-y-4">
                  <div
                    className={`p-4 rounded-xl border ${
                      getClassColorTheme(resolvedStudent.className || '').cardBg
                    } ${getClassColorTheme(resolvedStudent.className || '').cardBorder}`}
                  >
                    <p className="text-xs font-bold text-slate-600">بيانات الطالب المحددة:</p>
                    <p className="font-display text-lg font-extrabold text-[#0B1F3A] mt-0.5">
                      {resolvedStudent.fullName}
                    </p>
                    <p className="text-xs font-bold text-slate-800 mt-1">
                      الصف: {resolvedStudent.className} · الشعبة: {resolvedStudent.sectionName} · الهوية:{' '}
                      <span className="font-mono text-[#1E4E8C]">{resolvedStudent.inquiryCode}</span>
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="ctrl-score" className="block text-xs font-bold text-slate-700 mb-1">
                        الدرجة ({activeSubject?.name || 'المادة'} · من {activeSubject?.maxScore ?? 100})
                      </label>
                      <input
                        id="ctrl-score"
                        ref={scoreFieldRef}
                        type="number"
                        min={0}
                        max={activeSubject?.maxScore ?? 100}
                        step="0.5"
                        required
                        value={scoreInput}
                        onChange={(e) => setScoreInput(e.target.value)}
                        className="min-h-[48px] w-full px-3 py-2 text-lg font-extrabold text-center rounded-lg border-2 border-[#1E4E8C] tabular-nums"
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
                        className="min-h-[48px] w-full px-3 py-2 text-sm rounded-lg border border-slate-300"
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                    <span className="text-xs font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 px-3 py-1.5 rounded-lg">
                      الحالة عند الحفظ: جاهزة للنشر مباشرة
                    </span>
                    <button
                      type="submit"
                      disabled={savingScan}
                      className="min-h-[44px] inline-flex items-center gap-2 px-5 py-2.5 bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white text-sm font-bold rounded-lg cursor-pointer disabled:opacity-50"
                    >
                      <Save className="w-4 h-4 text-[#C59B27]" />
                      <span>{savingScan ? 'جاري الرصد...' : 'حفظ الدرجة مباشرة'}</span>
                    </button>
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
                      اعتماد ونشر الدرجات من قسم الكونترول
                    </h4>
                    <p className="text-xs text-slate-600">
                      نشر درجات {activeSubject?.name || 'المادة'} ({exams.find((e) => String(e.id) === examId)?.name || 'الامتحان'}) ليتمكن الطلبة من رؤيتها فوراً.
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {recentScans.length > 0 && (
                    <button
                      type="button"
                      disabled={publishingControl}
                      onClick={() => void handlePublishControlGrades(true)}
                      className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 bg-white hover:bg-emerald-100 border border-emerald-300 text-emerald-900 text-xs font-bold rounded-lg cursor-pointer disabled:opacity-50"
                    >
                      <Send className="w-3.5 h-3.5" />
                      <span>اعتماد نشر المرصودين ({recentScans.length})</span>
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

            {/* Auto-Grouped Scanned Students by Class & Section */}
            {groupedRecentScans.length > 0 && (
              <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                  <div className="flex items-center gap-2.5">
                    <SectionIconBadge icon={Layers} tone="indigo" size="sm" />
                    <h4 className="font-display text-sm font-bold text-[#0B1F3A]">
                      الطلبة المرصودون بالكونترول (مقسمون تلقائياً حسب الصف والشعبة · {recentScans.length})
                    </h4>
                  </div>
                </div>
                <div className="space-y-3">
                  {groupedRecentScans.map((group) => {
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
                            <div key={sc.id} className="px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                              <div className="space-y-0.5">
                                <div className="font-bold text-[#0B1F3A]">
                                  {sc.fullName}
                                  <span className="text-slate-500 font-normal mx-1.5">
                                    ({sc.className} · شعبة {sc.sectionName})
                                  </span>
                                </div>
                                <div className="text-[11px] text-slate-500">
                                  {sc.subjectName} — {sc.examName}
                                  {sc.offlineQueued ? (
                                    <span className="mr-2 px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 font-bold">
                                      محلياً بانتظار المزامنة
                                    </span>
                                  ) : sc.status === 'published' ? (
                                    <span className="mr-2 px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-900 font-bold">
                                      منشورة للطلبة
                                    </span>
                                  ) : (
                                    <span className="mr-2 px-1.5 py-0.5 rounded bg-sky-100 text-sky-900 font-bold">
                                      جاهزة للنشر
                                    </span>
                                  )}
                                </div>
                              </div>
                              <div className="flex items-center gap-3 tabular-nums">
                                <span className="font-extrabold text-[#1E4E8C] text-sm">{sc.score}</span>
                                <span className="text-slate-400">{sc.time}</span>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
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
        subjects={scopedSubjects}
        exams={exams}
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
          onChanged();
        }}
        defaultSubjectId={Number(subjectId) || undefined}
        defaultExamId={Number(examId) || undefined}
      />
    </div>
  );
}
