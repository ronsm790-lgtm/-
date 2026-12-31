import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Html5Qrcode } from 'html5-qrcode';
import QRCode from 'qrcode';
import {
  Camera,
  CheckCircle2,
  ClipboardList,
  FileText,
  IdCard,
  ImageDown,
  Printer,
  QrCode,
  RefreshCw,
  Save,
  ScanLine,
  Search,
  Send,
  SwitchCamera,
  X,
} from 'lucide-react';
import { apiFetch } from '../../lib/api.ts';
import { getClassColorTheme } from '../../lib/classColors.ts';
import { groupControlEntriesByClassAndSection } from '../../lib/controlGrouping.ts';
import {
  buildUnifiedControlClassRows,
  filterControlExams,
  normalizeControlScoreInput,
  resolveSubjectForStudentClass,
  shouldAcceptCameraScan,
} from '../../lib/controlRules.ts';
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
import { emitStudentGradeNotifications } from '../../lib/notificationsService.ts';
import { saveWithOfflineFallback } from '../../lib/offlineSync.ts';
import type { Exam, GradeStatus, SchoolClass, Section, Student, Subject } from '../../types/school.ts';
import { ActionMenu } from '../ui/ActionMenu.tsx';
import { UnifiedSubTabs } from '../ui/UnifiedSubTabs.tsx';
import { SectionIconBadge } from './SectionIconBadge.tsx';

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
  status: GradeStatus;
  notes: string;
  updatedBy?: string;
  updatedAt?: string;
  offlineQueued?: boolean;
}

interface PublishConfirmTarget {
  label: string;
  description: string;
  classId?: number;
  subjectId?: number;
  subjectName?: string;
  pendingCount: number;
}

function getStatusBadgeInfo(status: GradeStatus): { label: string; className: string } {
  if (status === 'published') {
    return {
      label: 'منشورة',
      className:
        'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-200 dark:border-emerald-800',
    };
  }
  if (status === 'ready') {
    return {
      label: 'جاهزة للنشر',
      className:
        'bg-sky-50 text-sky-900 border-sky-200 dark:bg-sky-950/50 dark:text-sky-200 dark:border-sky-800',
    };
  }
  return {
    label: 'مسودة',
    className:
      'bg-slate-100 text-slate-700 border-slate-300 dark:bg-slate-800 dark:text-slate-200 dark:border-slate-700',
  };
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
  const [subTab, setSubTab] = useState<'recorded' | 'scanner' | 'cards'>('recorded');

  // Control is strictly dedicated to Midyear (نصف السنة) and Final (الامتحان النهائي) exams only
  const controlExams = useMemo(() => filterControlExams(exams), [exams]);

  const [examId, setExamId] = useState<string>(() => {
    const mid = controlExams.find((e) => e.name.includes('نصف السنة'));
    return mid ? String(mid.id) : controlExams[0] ? String(controlExams[0].id) : '';
  });

  useEffect(() => {
    if (controlExams.length === 0) {
      if (examId) setExamId('');
      return;
    }
    if (!controlExams.some((e) => String(e.id) === examId)) {
      const mid = controlExams.find((e) => e.name.includes('نصف السنة'));
      setExamId(mid ? String(mid.id) : String(controlExams[0].id));
    }
  }, [controlExams, examId]);

  const activeExam = useMemo(
    () => controlExams.find((e) => String(e.id) === examId) ?? null,
    [controlExams, examId]
  );

  // Shared year students & recorded grades
  const [allYearStudents, setAllYearStudents] = useState<ControlStudentCard[]>([]);
  const [allExamGrades, setAllExamGrades] = useState<PersistedControlGrade[]>([]);
  const [offlineQueuedGrades, setOfflineQueuedGrades] = useState<PersistedControlGrade[]>([]);
  const [loadingRecorded, setLoadingRecorded] = useState(false);

  // Recorded Grades List sub-tab filters
  const [recordedClassId, setRecordedClassId] = useState<string>(classes[0] ? String(classes[0].id) : '');
  const [recordedSectionId, setRecordedSectionId] = useState<string>('all');
  const [recordedSubjectId, setRecordedSubjectId] = useState<string>('all');
  const [recordedSearch, setRecordedSearch] = useState('');
  const [publishingControl, setPublishingControl] = useState(false);
  const [publishConfirm, setPublishConfirm] = useState<PublishConfirmTarget | null>(null);

  // Simplified Scanner & National ID Entry state
  const [scannerSubjectId, setScannerSubjectId] = useState<string>('');
  const [fullscreenScannerOpen, setFullscreenScannerOpen] = useState(false);
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraStarting, setCameraStarting] = useState(false);
  const [availableCameras, setAvailableCameras] = useState<Array<{ id: string; label: string }>>([]);
  const [selectedCameraId, setSelectedCameraId] = useState<string>('');
  const [nationalIdInput, setNationalIdInput] = useState('');
  const [resolvingStudent, setResolvingStudent] = useState(false);
  const [resolvedStudent, setResolvedStudent] = useState<Student | null>(null);
  const [resolvedExistingScore, setResolvedExistingScore] = useState<{
    score: number;
    status: string;
  } | null>(null);
  const [scoreInput, setScoreInput] = useState('');
  const [savingScan, setSavingScan] = useState(false);

  // 4x5 QR Cards state
  const [cardsClassId, setCardsClassId] = useState<string>(classes[0] ? String(classes[0].id) : '');
  const [cardsSectionId, setCardsSectionId] = useState<string>('all');
  const [cards, setCards] = useState<ControlStudentCard[]>([]);
  const [loadingCards, setLoadingCards] = useState(false);
  const [exportMode, setExportMode] = useState<'print' | 'pdf' | 'word' | 'png' | null>(null);
  const qrPageRefs = useRef<Array<HTMLDivElement | null>>([]);

  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const scannerRef = useRef<Html5Qrcode | null>(null);
  const scoreFieldRef = useRef<HTMLInputElement | null>(null);
  const overlayScoreFieldRef = useRef<HTMLInputElement | null>(null);
  const nationalIdFieldRef = useRef<HTMLInputElement | null>(null);
  const lastScanTimeRef = useRef<number>(0);

  const hasLockedStudentRef = useRef(false);
  const resolvingRef = useRef(false);
  const savingRef = useRef(false);
  const fullscreenOpenRef = useRef(false);
  const scannerSubjectIdRef = useRef(scannerSubjectId);
  const examIdRef = useRef(examId);

  hasLockedStudentRef.current = Boolean(resolvedStudent);
  resolvingRef.current = resolvingStudent;
  savingRef.current = savingScan;
  fullscreenOpenRef.current = fullscreenScannerOpen;
  scannerSubjectIdRef.current = scannerSubjectId;
  examIdRef.current = examId;

  const readerElementId = 'control-qr-reader';

  useEffect(() => {
    if (!recordedClassId && classes[0]) setRecordedClassId(String(classes[0].id));
    if (!cardsClassId && classes[0]) setCardsClassId(String(classes[0].id));
  }, [classes, recordedClassId, cardsClassId]);

  // Unique active subject list for the simplified scanner dropdown (auto-mapped to student's class on scan/lookup)
  const uniqueActiveSubjects = useMemo(() => {
    const seen = new Set<string>();
    const list: Subject[] = [];
    for (const sub of subjects) {
      if (!sub.isActive) continue;
      const key = normalizeArabicText(sub.name);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      list.push(sub);
    }
    return list;
  }, [subjects]);

  useEffect(() => {
    if (
      uniqueActiveSubjects.length > 0 &&
      !uniqueActiveSubjects.some((s) => String(s.id) === scannerSubjectId)
    ) {
      setScannerSubjectId(String(uniqueActiveSubjects[0].id));
    }
  }, [uniqueActiveSubjects, scannerSubjectId]);

  const activeScannerSubject = useMemo(() => {
    if (resolvedStudent) {
      const mapped = resolveSubjectForStudentClass({
        subjects,
        classes,
        selectedSubjectId: scannerSubjectId,
        studentClassId: resolvedStudent.classId,
      });
      if (mapped.subject) return mapped.subject;
    }
    return (
      subjects.find((s) => String(s.id) === scannerSubjectId) ??
      uniqueActiveSubjects[0] ??
      null
    );
  }, [resolvedStudent, subjects, classes, scannerSubjectId, uniqueActiveSubjects]);

  // Recorded tab class, sections, and subjects
  const recordedClassObj = useMemo(
    () => classes.find((c) => String(c.id) === recordedClassId) ?? null,
    [classes, recordedClassId]
  );

  const recordedClassSections = useMemo(
    () => sections.filter((s) => recordedClassId && s.classId === Number(recordedClassId)),
    [sections, recordedClassId]
  );

  const recordedClassSubjects = useMemo(() => {
    if (!recordedClassId) return [];
    const clsNum = Number(recordedClassId);
    const seen = new Set<string>();
    return subjects
      .filter(
        (s) =>
          s.isActive &&
          (s.classId === null || s.classId === clsNum) &&
          !isSubjectExcludedForClass(s.name, recordedClassObj?.name, recordedClassObj?.isMinisterial)
      )
      .filter((s) => {
        const key = `${s.id}:${normalizeArabicText(s.name)}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
  }, [subjects, recordedClassId, recordedClassObj]);

  useEffect(() => {
    if (
      recordedSubjectId !== 'all' &&
      !recordedClassSubjects.some((s) => String(s.id) === recordedSubjectId)
    ) {
      setRecordedSubjectId('all');
    }
  }, [recordedClassSubjects, recordedSubjectId]);

  const selectedRecordedSubject = useMemo(
    () =>
      recordedSubjectId === 'all'
        ? null
        : recordedClassSubjects.find((s) => String(s.id) === recordedSubjectId) ?? null,
    [recordedSubjectId, recordedClassSubjects]
  );

  const visibleRecordedSubjects = useMemo(
    () => (selectedRecordedSubject ? [selectedRecordedSubject] : recordedClassSubjects),
    [selectedRecordedSubject, recordedClassSubjects]
  );

  const loadRecordedData = useCallback(async () => {
    if (!examId) {
      setAllExamGrades([]);
      return;
    }
    setLoadingRecorded(true);
    try {
      const stuQs = new URLSearchParams({
        ...(selectedYearId ? { yearId: String(selectedYearId) } : {}),
        sectionId: 'all',
      }).toString();
      const gradeQs = new URLSearchParams({
        ...(selectedYearId ? { yearId: String(selectedYearId) } : {}),
        examId,
      }).toString();
      const [stuRes, gradeRes] = await Promise.all([
        apiFetch<{ students: ControlStudentCard[] }>(`/api/admin/control/students?${stuQs}`),
        apiFetch<{ grades: PersistedControlGrade[] }>(`/api/admin/control/grades?${gradeQs}`),
      ]);
      setAllYearStudents(stuRes.students ?? []);
      setAllExamGrades(gradeRes.grades ?? []);
    } catch {
      // keep existing UI state if temporarily offline
    } finally {
      setLoadingRecorded(false);
    }
  }, [selectedYearId, examId]);

  useEffect(() => {
    void loadRecordedData();
  }, [loadRecordedData]);

  // Merge offline queued grades into exam grades so saved entries appear immediately
  const mergedExamGrades = useMemo(() => {
    const map = new Map<string, PersistedControlGrade>();
    for (const g of allExamGrades) map.set(g.id, g);
    for (const q of offlineQueuedGrades) {
      if (!examId || q.examId === Number(examId)) {
        map.set(q.id, q);
      }
    }
    return Array.from(map.values());
  }, [allExamGrades, offlineQueuedGrades, examId]);

  // Unified class roster (keeps exact alphabetical order regardless of grade presence)
  const recordedClassStudents = useMemo(() => {
    if (!recordedClassId) return [];
    const clsNum = Number(recordedClassId);
    const secNum = recordedSectionId !== 'all' ? Number(recordedSectionId) : null;
    const q = recordedSearch.trim();
    const normCode = normalizeArabicIndicDigits(q).replace(/\s+/g, '');
    const normName = normalizeArabicText(q);
    return allYearStudents.filter((st) => {
      if (st.classId !== clsNum) return false;
      if (secNum && st.sectionId !== secNum) return false;
      if (!q) return true;
      const codeMatch = normCode && normalizeArabicIndicDigits(st.inquiryCode).includes(normCode);
      const nameMatch = normName && normalizeArabicText(st.fullName).includes(normName);
      return Boolean(codeMatch || nameMatch);
    });
  }, [allYearStudents, recordedClassId, recordedSectionId, recordedSearch]);

  const unifiedRoster = useMemo(
    () =>
      buildUnifiedControlClassRows(
        recordedClassStudents,
        mergedExamGrades,
        visibleRecordedSubjects
      ),
    [recordedClassStudents, mergedExamGrades, visibleRecordedSubjects]
  );

  // Pending unpublished counts for flexible publish controls
  const publishCounts = useMemo(() => {
    const clsNum = recordedClassId ? Number(recordedClassId) : null;
    const targetSubNameNorm = selectedRecordedSubject
      ? normalizeArabicText(selectedRecordedSubject.name)
      : '';
    let selectedSubInClass = 0;
    let allSubsInClass = 0;
    let selectedSubAllClasses = 0;
    let allSubsAllClasses = 0;

    for (const g of mergedExamGrades) {
      if (g.offlineQueued || g.status === 'published') continue;
      allSubsAllClasses++;
      const sameClass = clsNum !== null && g.classId === clsNum;
      if (sameClass) allSubsInClass++;
      if (selectedRecordedSubject) {
        if (sameClass && g.subjectId === selectedRecordedSubject.id) {
          selectedSubInClass++;
        }
        if (normalizeArabicText(g.subjectName) === targetSubNameNorm) {
          selectedSubAllClasses++;
        }
      }
    }

    return {
      selectedSubInClass,
      allSubsInClass,
      selectedSubAllClasses,
      allSubsAllClasses,
    };
  }, [mergedExamGrades, recordedClassId, selectedRecordedSubject]);

  const handleConfirmPublish = async () => {
    if (!publishConfirm || !canPublish || !examId) return;
    setPublishingControl(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch<{
        ok: boolean;
        publishedCount: number;
        examName: string;
        subjectName: string;
        className?: string;
      }>('/api/admin/control/publish', {
        method: 'POST',
        body: JSON.stringify({
          ...(selectedYearId ? { yearId: selectedYearId } : {}),
          examId: Number(examId),
          ...(publishConfirm.classId ? { classId: publishConfirm.classId } : {}),
          ...(publishConfirm.subjectId ? { subjectId: publishConfirm.subjectId } : {}),
          ...(publishConfirm.subjectName ? { subjectName: publishConfirm.subjectName } : {}),
        }),
      });
      setPublishConfirm(null);
      await loadRecordedData();
      setNotice(
        res.publishedCount > 0
          ? `تم اعتماد ونشر ${res.publishedCount} درجة (${res.subjectName} — ${res.className || 'كل الصفوف'} — ${res.examName}).`
          : `لا توجد درجات معلّقة للنشر ضمن (${res.subjectName} — ${res.className || 'كل الصفوف'}).`
      );
      onChanged();
    } catch (err: any) {
      setError(err?.message || 'تعذر نشر الدرجات من قسم الكنترول.');
    } finally {
      setPublishingControl(false);
    }
  };

  // =========================================================================
  // 4x5 QR Cards logic (unchanged)
  // =========================================================================
  const cardsClassSections = useMemo(
    () => sections.filter((s) => !cardsClassId || s.classId === Number(cardsClassId)),
    [sections, cardsClassId]
  );

  const loadCards = async () => {
    setLoadingCards(true);
    setError(null);
    try {
      const qs = new URLSearchParams({
        ...(selectedYearId ? { yearId: String(selectedYearId) } : {}),
        ...(cardsClassId ? { classId: cardsClassId } : {}),
        sectionId: cardsSectionId || 'all',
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
  }, [subTab, cardsClassId, cardsSectionId, selectedYearId]);

  const groupedCardsSummary = useMemo(
    () => groupControlEntriesByClassAndSection(cards),
    [cards]
  );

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
    const clsName = classes.find((c) => String(c.id) === cardsClassId)?.name;
    const secName = cardsClassSections.find((s) => String(s.id) === cardsSectionId)?.name;
    return [
      'بطاقات-باركود-الكونترول',
      clsName || 'كل-الصفوف',
      secName ? `شعبة-${secName}` : '',
    ]
      .filter(Boolean)
      .join('-');
  }, [classes, cardsClassId, cardsClassSections, cardsSectionId]);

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

  // =========================================================================
  // Simplified Camera QR Scanner & National ID Entry
  // =========================================================================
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

  const clearPendingStudentSelection = (clearMessages = true) => {
    hasLockedStudentRef.current = false;
    setResolvedStudent(null);
    setResolvedExistingScore(null);
    setScoreInput('');
    if (clearMessages) {
      setError(null);
      setNotice(null);
    }
    if (!fullscreenOpenRef.current) {
      setTimeout(() => nationalIdFieldRef.current?.focus(), 60);
    }
  };

  const resolvePayload = async (rawPayload: string) => {
    const clean = normalizeArabicIndicDigits(rawPayload).trim();
    if (!clean) return;
    setError(null);
    setNotice(null);
    resolvingRef.current = true;
    setResolvingStudent(true);
    try {
      const currentSubjectId = scannerSubjectIdRef.current
        ? Number(scannerSubjectIdRef.current)
        : undefined;
      const currentExamId = examIdRef.current ? Number(examIdRef.current) : undefined;

      const res = await apiFetch<{
        student: Student;
        existingGrade?: { score: number | null; status: string; notes: string } | null;
        resolvedSubjectId?: number | null;
      }>('/api/admin/control/resolve-student', {
        method: 'POST',
        body: JSON.stringify({
          ...(selectedYearId ? { yearId: selectedYearId } : {}),
          payload: clean,
          subjectId: currentSubjectId,
          examId: currentExamId,
        }),
      });

      hasLockedStudentRef.current = true;
      setResolvedStudent(res.student);
      if (res.existingGrade && res.existingGrade.score !== null) {
        setScoreInput(String(res.existingGrade.score));
        setResolvedExistingScore({
          score: res.existingGrade.score,
          status: res.existingGrade.status,
        });
      } else {
        setScoreInput('');
        setResolvedExistingScore(null);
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
      setResolvedExistingScore(null);
      setError(err?.message || 'رمز QR أو رقم الهوية الوطنية غير مطابق لأي طالب نشط.');
    } finally {
      resolvingRef.current = false;
      setResolvingStudent(false);
    }
  };

  const startCamera = async (overrideCameraId?: string) => {
    if (!examId) {
      setError('يرجى اختيار الامتحان (نصف السنة أو النهائي) أولاً.');
      return;
    }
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
        throw new Error('تعذر فتح الكاميرا من هذا المتصفح. تحقق من أذونات الكاميرا.');
      }

      try {
        const probeStream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' } },
          audio: false,
        });
        probeStream.getTracks().forEach((track) => track.stop());
      } catch {
        // Fallback constraints below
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
        throw new Error('لم يتم العثور على كاميرا متاحة على هذا الجهاز.');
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
        // ignore after start
      }
    } catch (err: any) {
      if (html5Qr) {
        try {
          await Promise.resolve(html5Qr.clear());
        } catch {
          // ignore
        }
      }
      if (scannerRef.current === html5Qr) scannerRef.current = null;
      setCameraActive(false);
      const rawMsg = String(err?.message || err || '');
      let friendly = 'تعذر تشغيل الكاميرا — تأكد من السماح بإذن الكاميرا ثم أعد المحاولة.';
      if (/NotAllowed|Permission|denied/i.test(rawMsg)) {
        friendly = 'تم رفض إذن الكاميرا. اسمح للتطبيق بالوصول إلى الكاميرا ثم أعد المحاولة.';
      } else if (/NotReadable|TrackStartError|in use/i.test(rawMsg)) {
        friendly = 'الكاميرا مستخدمة حالياً من تطبيق آخر.';
      } else if (rawMsg && /[\u0600-\u06FF]/.test(rawMsg)) {
        friendly = rawMsg;
      }
      setError(friendly);
    } finally {
      setCameraStarting(false);
    }
  };

  const handleNationalIdLookup = (e: FormEvent) => {
    e.preventDefault();
    void resolvePayload(nationalIdInput);
  };

  const handleSaveScanGrade = async (e: FormEvent) => {
    e.preventDefault();
    if (!resolvedStudent || !examId) {
      setError('يرجى تحديد الطالب والامتحان والمادة أولاً.');
      return;
    }

    const mappedSubject = resolveSubjectForStudentClass({
      subjects,
      classes,
      selectedSubjectId: scannerSubjectId,
      studentClassId: resolvedStudent.classId,
    });
    const effectiveSubject = mappedSubject.subject;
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
    };

    try {
      const result = await saveWithOfflineFallback<{
        ok: boolean;
        saved?: PersistedControlGrade;
      }>('/api/admin/control/scan-grade', 'POST', payloadBody, `رصد كونترول: ${resolvedStudent.fullName}`);

      const examName = activeExam?.name || 'الامتحان';
      const subjectName = effectiveSubject.name;
      const savedClassName = resolvedStudent.className || '';
      const savedSectionName = resolvedStudent.sectionName || '';

      if (result.queued) {
        const queuedRecord: PersistedControlGrade = {
          id: `${resolvedStudent.id}_${effectiveSubject.id}_${examId}`,
          studentId: resolvedStudent.id,
          fullName: resolvedStudent.fullName,
          inquiryCode: resolvedStudent.inquiryCode,
          classId: resolvedStudent.classId,
          className: savedClassName,
          sectionId: resolvedStudent.sectionId,
          sectionName: savedSectionName,
          subjectId: effectiveSubject.id,
          subjectName,
          examId: Number(examId),
          examName,
          score: check.score,
          status: 'ready',
          notes: '',
          offlineQueued: true,
          updatedAt: new Date().toISOString(),
        };
        setOfflineQueuedGrades((prev) => [
          queuedRecord,
          ...prev.filter((item) => item.id !== queuedRecord.id),
        ]);
        setNotice(
          `تم حفظ درجة ${resolvedStudent.fullName} (${check.score}) محلياً بحالة «جاهزة للنشر».`
        );
      } else {
        setOfflineQueuedGrades((prev) =>
          prev.filter(
            (item) => item.id !== `${resolvedStudent.id}_${effectiveSubject.id}_${examId}`
          )
        );
        setNotice(
          `تم حفظ درجة ${resolvedStudent.fullName} (${subjectName}: ${check.score}) بحالة «جاهزة للنشر».`
        );
        void emitStudentGradeNotifications({
          actorName: 'لجنة الكنترول',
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
        await loadRecordedData();
        onChanged();
      }

      hasLockedStudentRef.current = false;
      setResolvedStudent(null);
      setResolvedExistingScore(null);
      setScoreInput('');
      setNationalIdInput('');
      if (!fullscreenOpenRef.current) {
        setTimeout(() => nationalIdFieldRef.current?.focus(), 60);
      }
    } catch (err: any) {
      setError(err?.message || 'تعذر حفظ الدرجة.');
    } finally {
      savingRef.current = false;
      setSavingScan(false);
    }
  };

  return (
    <div className="space-y-3">
      <style media="print">{'@page { size: A4 portrait; margin: 6mm; }'}</style>

      <UnifiedSubTabs
        ariaLabel="أقسام الكنترول"
        activeId={subTab}
        onChange={setSubTab}
        metaText="مخصص فقط لامتحانات نصف السنة والامتحانات النهائية — تُحفظ جميع الدرجات بحالة «جاهزة للنشر»"
        items={[
          { id: 'recorded', label: 'قائمة الدرجات المرصودة', icon: ClipboardList },
          { id: 'scanner', label: 'الماسح الضوئي ورصد الدرجات', icon: ScanLine },
          { id: 'cards', label: 'بطاقات باركود 4×5 للدفاتر', icon: QrCode },
        ]}
      />

      {error && (
        <div role="alert" className="no-print p-3 rounded-lg bg-red-50 border border-red-200 text-red-800 text-xs sm:text-sm font-semibold">
          {error}
        </div>
      )}
      {notice && (
        <div role="status" className="no-print flex items-center gap-2 p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs sm:text-sm font-semibold">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {controlExams.length === 0 && subTab !== 'cards' && (
        <div className="no-print ui-panel text-center py-8 text-sm font-semibold text-amber-900 bg-amber-50 border-amber-200">
          لا توجد امتحانات نصف السنة أو امتحانات نهائية مفعّلة في هذا العام الدراسي حالياً. قسم الكنترول مخصص فقط لهذين الامتحانين.
        </div>
      )}

      {/* ===================================================================== */}
      {/* SUB-TAB 1: UNIFIED RECORDED & UNRECORDED GRADES LIST + FLEXIBLE PUBLISH */}
      {/* ===================================================================== */}
      {subTab === 'recorded' && controlExams.length > 0 && (
        <div className="space-y-3">
          {/* Class Selector Bar (أقسام الصفوف) */}
          <div className="ui-subtab-bar" style={{ gridTemplateColumns: `repeat(${Math.min(Math.max(classes.length, 1), 4)}, minmax(0, 1fr))` }}>
            {classes.map((cls) => {
              const active = String(cls.id) === recordedClassId;
              return (
                <button
                  key={cls.id}
                  type="button"
                  data-active={active ? 'true' : 'false'}
                  onClick={() => {
                    setRecordedClassId(String(cls.id));
                    setRecordedSectionId('all');
                  }}
                  className="ui-subtab-btn"
                >
                  <span className="ui-subtab-label">{cls.name}</span>
                </button>
              );
            })}
          </div>

          {/* Filter & Publish Panel */}
          <div className="ui-panel space-y-2.5">
            <div className="grid grid-cols-3 gap-1.5 sm:gap-2.5 items-end">
              <div className="min-w-0">
                <label htmlFor="ctrl-rec-exam" className="block text-[10.5px] sm:text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1 truncate">
                  الامتحان
                </label>
                <select
                  id="ctrl-rec-exam"
                  value={examId}
                  onChange={(e) => setExamId(e.target.value)}
                  className="w-full min-w-0 !h-9 !min-h-[36px] px-1.5 sm:px-2.5 !pl-6 sm:!pl-7 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] sm:text-xs font-bold text-[#0B1F3A] dark:text-slate-100 cursor-pointer truncate"
                >
                  {controlExams.map((ex) => (
                    <option key={ex.id} value={ex.id}>
                      {ex.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="min-w-0">
                <label htmlFor="ctrl-rec-subject" className="block text-[10.5px] sm:text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1 truncate">
                  المادة الدراسية
                </label>
                <select
                  id="ctrl-rec-subject"
                  value={recordedSubjectId}
                  onChange={(e) => setRecordedSubjectId(e.target.value)}
                  className="w-full min-w-0 !h-9 !min-h-[36px] px-1.5 sm:px-2.5 !pl-6 sm:!pl-7 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] sm:text-xs font-bold text-[#0B1F3A] dark:text-slate-100 cursor-pointer truncate"
                >
                  <option value="all">كل المواد</option>
                  {recordedClassSubjects.map((sub) => (
                    <option key={sub.id} value={sub.id}>
                      {sub.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="min-w-0">
                <label htmlFor="ctrl-rec-section" className="block text-[10.5px] sm:text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1 truncate">
                  الشعبة
                </label>
                <select
                  id="ctrl-rec-section"
                  value={recordedSectionId}
                  onChange={(e) => setRecordedSectionId(e.target.value)}
                  className="w-full min-w-0 !h-9 !min-h-[36px] px-1.5 sm:px-2.5 !pl-6 sm:!pl-7 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] sm:text-xs font-bold text-[#0B1F3A] dark:text-slate-100 cursor-pointer truncate"
                >
                  <option value="all">جميع الشعب</option>
                  {recordedClassSections.map((sec) => (
                    <option key={sec.id} value={sec.id}>
                      شعبة {sec.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 items-end">
              <div>
                <label htmlFor="ctrl-rec-search" className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                  بحث بالاسم أو الهوية
                </label>
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    id="ctrl-rec-search"
                    type="text"
                    value={recordedSearch}
                    onChange={(e) => setRecordedSearch(e.target.value)}
                    placeholder="ابحث عن طالب..."
                    className="!h-9 w-full pr-8 pl-3 border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                  />
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void loadRecordedData()}
                  disabled={loadingRecorded}
                  className="ui-btn-uniform flex-1 border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 text-[#0B1F3A] dark:text-slate-100"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loadingRecorded ? 'animate-spin' : ''}`} />
                  <span>تحديث</span>
                </button>
                {canPublish && (
                  <ActionMenu
                    label={publishingControl ? 'جاري النشر...' : 'نشر الدرجات'}
                    icon={Send}
                    variant="navy"
                    disabled={publishingControl || !examId}
                    items={[
                      ...(selectedRecordedSubject && recordedClassObj
                        ? [
                            {
                              id: 'pub-sub-class',
                              label: `نشر «${selectedRecordedSubject.name}» (${recordedClassObj.name})`,
                              description: `${publishCounts.selectedSubInClass} درجة غير منشورة`,
                              icon: Send,
                              tone: 'emerald' as const,
                              disabled: publishCounts.selectedSubInClass === 0,
                              onClick: () =>
                                setPublishConfirm({
                                  label: `نشر مادة ${selectedRecordedSubject.name} — ${recordedClassObj.name}`,
                                  description: `سيتم نشر درجات مادة «${selectedRecordedSubject.name}» لطلبة «${recordedClassObj.name}» في «${activeExam?.name || ''}».`,
                                  classId: recordedClassObj.id,
                                  subjectId: selectedRecordedSubject.id,
                                  pendingCount: publishCounts.selectedSubInClass,
                                }),
                            },
                            {
                              id: 'pub-sub-all-classes',
                              label: `نشر «${selectedRecordedSubject.name}» لكل الصفوف`,
                              description: `${publishCounts.selectedSubAllClasses} درجة غير منشورة`,
                              icon: Send,
                              disabled: publishCounts.selectedSubAllClasses === 0,
                              onClick: () =>
                                setPublishConfirm({
                                  label: `نشر مادة ${selectedRecordedSubject.name} لكل الصفوف`,
                                  description: `سيتم نشر درجات مادة «${selectedRecordedSubject.name}» في جميع الصفوف لامتحان «${activeExam?.name || ''}».`,
                                  subjectName: selectedRecordedSubject.name,
                                  pendingCount: publishCounts.selectedSubAllClasses,
                                }),
                            },
                          ]
                        : []),
                      ...(recordedClassObj
                        ? [
                            {
                              id: 'pub-all-subs-class',
                              label: `نشر كل المواد (${recordedClassObj.name})`,
                              description: `${publishCounts.allSubsInClass} درجة غير منشورة`,
                              icon: Send,
                              tone: 'primary' as const,
                              dividerBefore: Boolean(selectedRecordedSubject),
                              disabled: publishCounts.allSubsInClass === 0,
                              onClick: () =>
                                setPublishConfirm({
                                  label: `نشر جميع مواد ${recordedClassObj.name}`,
                                  description: `سيتم نشر كل الدرجات المرصودة وغير المنشورة في جميع مواد «${recordedClassObj.name}» لامتحان «${activeExam?.name || ''}».`,
                                  classId: recordedClassObj.id,
                                  pendingCount: publishCounts.allSubsInClass,
                                }),
                            },
                          ]
                        : []),
                      {
                        id: 'pub-all-subs-all-classes',
                        label: 'نشر كل المواد ولكل الصفوف',
                        description: `${publishCounts.allSubsAllClasses} درجة غير منشورة`,
                        icon: Send,
                        tone: 'emerald',
                        dividerBefore: true,
                        disabled: publishCounts.allSubsAllClasses === 0,
                        onClick: () =>
                          setPublishConfirm({
                            label: 'نشر كل المواد ولكل الصفوف',
                            description: `سيتم اعتماد ونشر جميع الدرجات المرصودة وغير المنشورة في كافة الصفوف وكافة المواد لامتحان «${activeExam?.name || ''}».`,
                            pendingCount: publishCounts.allSubsAllClasses,
                          }),
                      },
                    ]}
                  />
                )}
              </div>
            </div>

            {/* Compact Counts Row */}
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 pt-2 border-t border-slate-100 dark:border-slate-800 text-[11.5px] font-bold">
              <span className="text-[#0B1F3A] dark:text-slate-100">
                الطلبة: <span className="tabular-nums">{unifiedRoster.totalStudents}</span>
              </span>
              <span className="text-emerald-800 dark:text-emerald-300">
                المرصودة: <span className="tabular-nums">{unifiedRoster.gradedCells}</span>
              </span>
              <span className="text-red-700 dark:text-red-300">
                غير المرصودة: <span className="tabular-nums">{unifiedRoster.ungradedCells}</span>
              </span>
              <span className="text-sky-800 dark:text-sky-300">
                جاهزة للنشر: <span className="tabular-nums">{unifiedRoster.readyCount}</span>
              </span>
              <span className="text-slate-600 dark:text-slate-300">
                منشورة: <span className="tabular-nums">{unifiedRoster.publishedCount}</span>
              </span>
              <span className="text-[11px] font-semibold text-red-700/90 dark:text-red-300 mr-auto">
                الحقل المظلل بالأحمر الخفيف = درجة غير مرصودة بعد
              </span>
            </div>
          </div>

          {/* Unified Student Table (same alphabetical order regardless of grade status) */}
          <div className="ui-panel p-0 overflow-hidden">
            {loadingRecorded && allYearStudents.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">
                جاري تحميل قائمة الطلبة والدرجات...
              </div>
            ) : unifiedRoster.rows.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">
                لا يوجد طلبة مطابقون لهذا الصف أو التصفية الحالية.
              </div>
            ) : selectedRecordedSubject ? (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-center text-xs sm:text-[13px]">
                  <thead>
                    <tr className="bg-[#0B1F3A] text-white">
                      <th className="px-2 py-2.5 font-bold w-12 border-b border-slate-700">ت</th>
                      <th className="px-3 py-2.5 font-bold min-w-[180px] border-b border-slate-700">
                        اسم الطالب
                      </th>
                      <th className="px-2.5 py-2.5 font-bold w-28 border-b border-slate-700">
                        رقم الهوية
                      </th>
                      <th className="px-2.5 py-2.5 font-bold w-20 border-b border-slate-700">
                        الشعبة
                      </th>
                      <th className="px-2.5 py-2.5 font-bold w-28 border-b border-slate-700">
                        {selectedRecordedSubject.name}
                      </th>
                      <th className="px-2.5 py-2.5 font-bold w-28 border-b border-slate-700">
                        الحالة
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {unifiedRoster.rows.map((row) => {
                      const cell = row.gradesBySubjectId[selectedRecordedSubject.id];
                      const missing = !cell;
                      const badge = cell ? getStatusBadgeInfo(cell.status) : null;
                      return (
                        <tr
                          key={row.student.studentId}
                          className={
                            missing
                              ? 'bg-red-50/75 dark:bg-red-950/25'
                              : 'bg-white dark:bg-slate-900 hover:bg-slate-50/80 dark:hover:bg-slate-800/50'
                          }
                        >
                          <td className="px-2 py-2 tabular-nums font-bold text-slate-600 dark:text-slate-300 border-l border-slate-100 dark:border-slate-800">
                            {row.sequence}
                          </td>
                          <td className="px-3 py-2 font-bold text-[#0B1F3A] dark:text-slate-100 border-l border-slate-100 dark:border-slate-800">
                            {row.student.fullName}
                          </td>
                          <td className="px-2.5 py-2 font-mono tabular-nums text-slate-700 dark:text-slate-300 border-l border-slate-100 dark:border-slate-800">
                            {row.student.inquiryCode}
                          </td>
                          <td className="px-2.5 py-2 font-semibold text-slate-700 dark:text-slate-300 border-l border-slate-100 dark:border-slate-800">
                            {row.student.sectionName}
                          </td>
                          <td
                            className={`px-2.5 py-2 tabular-nums font-extrabold text-sm border-l border-slate-100 dark:border-slate-800 text-black dark:text-slate-100 ${
                              missing
                                ? 'bg-red-100/70 dark:bg-red-950/50'
                                : cell.score < 50
                                  ? 'bg-[#FFF6F6] dark:bg-red-950/20'
                                  : ''
                            }`}
                          >
                            {cell ? cell.score : ''}
                          </td>
                          <td className="px-2.5 py-2">
                            {badge ? (
                              <span
                                className={`inline-flex items-center px-2 py-0.5 rounded border text-[11px] font-bold ${badge.className}`}
                              >
                                {badge.label}
                              </span>
                            ) : (
                              <span className="inline-flex items-center px-2 py-0.5 rounded border border-red-200 bg-red-100/70 text-red-800 dark:bg-red-950/60 dark:border-red-800 dark:text-red-200 text-[11px] font-bold">
                                غير مرصودة
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-center text-xs">
                  <thead>
                    <tr className="bg-[#0B1F3A] text-white">
                      <th className="px-2 py-2.5 font-bold w-10 border-l border-slate-700">ت</th>
                      <th className="px-3 py-2.5 font-bold min-w-[165px] border-l border-slate-700">
                        اسم الطالب
                      </th>
                      <th className="px-2 py-2.5 font-bold w-16 border-l border-slate-700">
                        الشعبة
                      </th>
                      {recordedClassSubjects.map((sub) => (
                        <th
                          key={sub.id}
                          className="px-2 py-2.5 font-bold min-w-[88px] border-l border-slate-700 leading-tight"
                        >
                          {sub.name}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {unifiedRoster.rows.map((row, rIdx) => (
                      <tr
                        key={row.student.studentId}
                        className={
                          rIdx % 2 === 0
                            ? 'bg-white dark:bg-slate-900'
                            : 'bg-slate-50/60 dark:bg-slate-800/35'
                        }
                      >
                        <td className="px-2 py-2 tabular-nums font-bold text-slate-600 dark:text-slate-300 border-l border-slate-200 dark:border-slate-800">
                          {row.sequence}
                        </td>
                        <td className="px-3 py-2 font-bold text-[#0B1F3A] dark:text-slate-100 whitespace-nowrap border-l border-slate-200 dark:border-slate-800">
                          {row.student.fullName}
                        </td>
                        <td className="px-2 py-2 font-semibold text-slate-700 dark:text-slate-300 border-l border-slate-200 dark:border-slate-800">
                          {row.student.sectionName}
                        </td>
                        {recordedClassSubjects.map((sub) => {
                          const cell = row.gradesBySubjectId[sub.id];
                          if (!cell) {
                            return (
                              <td
                                key={sub.id}
                                title={`${sub.name} — غير مرصودة`}
                                className="px-1.5 py-2 border-l border-slate-200 dark:border-slate-800 bg-red-50/90 dark:bg-red-950/35"
                              />
                            );
                          }
                          const isFail = cell.score < 50;
                          const cellTone = isFail
                            ? 'bg-[#FFF6F6] dark:bg-red-950/20'
                            : cell.status === 'published'
                              ? 'bg-emerald-50/55 dark:bg-emerald-950/25'
                              : cell.status === 'ready'
                                ? 'bg-sky-50/65 dark:bg-sky-950/25'
                                : '';
                          return (
                            <td
                              key={sub.id}
                              title={`${sub.name}: ${cell.score} (${getStatusBadgeInfo(cell.status).label})`}
                              className={`px-1.5 py-2 border-l border-slate-200 dark:border-slate-800 tabular-nums font-extrabold text-[13px] text-black dark:text-slate-100 ${cellTone}`}
                            >
                              {cell.score}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Inline Publish Confirmation Modal (never uses window.confirm) */}
      {publishConfirm && (
        <div
          role="dialog"
          aria-modal="true"
          className="no-print fixed inset-0 z-[130] bg-slate-950/60 flex items-center justify-center p-4"
        >
          <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl p-5 space-y-4 shadow-xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="font-display text-base font-bold text-[#0B1F3A] dark:text-white">
                  تأكيد نشر الدرجات
                </h3>
                <p className="text-xs font-bold text-[#1E4E8C] dark:text-[#E3B946] mt-0.5">
                  {publishConfirm.label}
                </p>
              </div>
              <button
                type="button"
                disabled={publishingControl}
                onClick={() => setPublishConfirm(null)}
                className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                aria-label="إغلاق"
              >
                <X className="w-4 h-4 text-slate-500" />
              </button>
            </div>
            <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
              {publishConfirm.description}
            </p>
            <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs font-bold text-emerald-900 dark:text-emerald-200">
              عدد الدرجات الجاهزة/غير المنشورة ضمن هذا النطاق:{' '}
              <span className="tabular-nums text-sm">{publishConfirm.pendingCount}</span>
            </div>
            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={publishingControl}
                onClick={() => setPublishConfirm(null)}
                className="ui-btn-uniform border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200"
              >
                إلغاء
              </button>
              <button
                type="button"
                disabled={publishingControl}
                onClick={() => void handleConfirmPublish()}
                className="ui-btn-uniform bg-emerald-700 hover:bg-emerald-800 text-white disabled:opacity-50"
              >
                <Send className="w-3.5 h-3.5" />
                <span>{publishingControl ? 'جاري النشر...' : 'تأكيد النشر الآن'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* FULLSCREEN CAMERA QR SCANNER OVERLAY                                  */}
      {/* ===================================================================== */}
      {fullscreenScannerOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="الماسح الضوئي بملء الشاشة"
          className="no-print fixed top-0 inset-x-0 bottom-0 pb-[env(safe-area-inset-bottom,0px)] z-[120] w-screen overflow-hidden bg-slate-950 text-white flex flex-col"
        >
          <div className="px-3 sm:px-5 py-3 bg-[#0B1F3A] border-b border-white/10 flex flex-wrap items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              <div className="w-8 h-8 rounded-lg bg-[#C59B27] text-[#0B1F3A] flex items-center justify-center shrink-0">
                <ScanLine className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <p className="text-xs font-extrabold text-white truncate">
                  {activeScannerSubject?.name || 'المادة'} · {activeExam?.name || 'الامتحان'}
                </p>
                <p className="text-[11px] text-slate-300 truncate">
                  {resolvedStudent
                    ? 'أدخل الدرجة ثم اضغط «حفظ (جاهزة للنشر)»'
                    : 'وجّه الكاميرا نحو باركود دفتر الطالب'}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              {availableCameras.length > 1 && (
                <button
                  type="button"
                  onClick={() => {
                    const idx = availableCameras.findIndex((c) => c.id === selectedCameraId);
                    const nextCam = availableCameras[(idx + 1) % availableCameras.length];
                    if (nextCam) void startCamera(nextCam.id);
                  }}
                  className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-1.5 bg-white/10 hover:bg-white/20 text-white text-xs font-bold rounded-lg cursor-pointer"
                >
                  <SwitchCamera className="w-4 h-4 text-[#C59B27]" />
                  <span className="hidden sm:inline">تبديل الكاميرا</span>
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

          <div className="relative flex-1 bg-black overflow-hidden flex items-center justify-center">
            <div id={readerElementId} className="w-full h-full" />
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
                  جاري تشغيل الكاميرا...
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

          <div className="bg-slate-900 border-t border-white/15 px-4 py-3.5 shrink-0">
            {!resolvedStudent ? (
              <p className="max-w-2xl mx-auto text-center text-xs text-slate-300">
                بانتظار قراءة رمز QR من دفتر الطالب...
              </p>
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
                    {activeScannerSubject?.name || 'المادة'}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    ref={overlayScoreFieldRef}
                    aria-label="الدرجة"
                    type="text"
                    inputMode="decimal"
                    dir="ltr"
                    enterKeyHint="done"
                    required
                    value={scoreInput}
                    onChange={(e) => setScoreInput(e.target.value)}
                    placeholder={`0-${activeScannerSubject?.maxScore ?? 100}`}
                    className="min-h-[48px] w-28 px-3 py-2 text-xl font-extrabold text-center rounded-xl bg-white text-[#0B1F3A] border-2 border-[#C59B27] tabular-nums focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={savingScan || !scoreInput.trim()}
                    className="min-h-[48px] inline-flex items-center gap-2 px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-extrabold rounded-xl cursor-pointer disabled:opacity-50"
                  >
                    <Save className="w-4 h-4" />
                    <span>{savingScan ? 'جاري الحفظ...' : 'حفظ (جاهزة للنشر)'}</span>
                  </button>
                  <button
                    type="button"
                    disabled={savingScan}
                    onClick={() => clearPendingStudentSelection(true)}
                    className="min-h-[48px] inline-flex items-center gap-1 px-3 py-2 bg-white/10 hover:bg-white/20 text-slate-200 text-xs font-bold rounded-xl cursor-pointer disabled:opacity-50"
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
      {/* SUB-TAB 2: SIMPLIFIED CAMERA QR SCANNER + NATIONAL ID ENTRY ONLY      */}
      {/* ===================================================================== */}
      {subTab === 'scanner' && controlExams.length > 0 && (
        <div className="max-w-2xl mx-auto space-y-4">
          <div className="ui-panel space-y-4">
            {/* Step 1: Exam & Subject selection only */}
            <div className="grid grid-cols-2 gap-2 sm:gap-3 items-end">
              <div className="min-w-0">
                <label
                  htmlFor="scan-exam"
                  className="block text-[11px] sm:text-xs font-bold text-[#0B1F3A] dark:text-slate-200 mb-1 truncate"
                >
                  الامتحان
                </label>
                <select
                  id="scan-exam"
                  value={examId}
                  onChange={(e) => setExamId(e.target.value)}
                  className="w-full min-w-0 !h-9 !min-h-[36px] px-2 !pl-7 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-bold text-[#0B1F3A] dark:text-slate-100 cursor-pointer truncate"
                >
                  {controlExams.map((ex) => (
                    <option key={ex.id} value={ex.id}>
                      {ex.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="min-w-0">
                <label
                  htmlFor="scan-subject"
                  className="block text-[11px] sm:text-xs font-bold text-[#0B1F3A] dark:text-slate-200 mb-1 truncate"
                >
                  المادة الامتحانية
                </label>
                <select
                  id="scan-subject"
                  value={scannerSubjectId}
                  onChange={(e) => setScannerSubjectId(e.target.value)}
                  className="w-full min-w-0 !h-9 !min-h-[36px] px-2 !pl-7 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-bold text-[#0B1F3A] dark:text-slate-100 cursor-pointer truncate"
                >
                  {uniqueActiveSubjects.map((sub) => (
                    <option key={sub.id} value={sub.id}>
                      {sub.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Option 1: Big simple Camera Scan button */}
            <button
              type="button"
              disabled={cameraStarting || !examId || !scannerSubjectId}
              onClick={() => void startCamera()}
              className="w-full min-h-[52px] inline-flex items-center justify-center gap-2.5 px-5 py-3 rounded-xl bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white text-sm sm:text-base font-extrabold cursor-pointer transition-colors disabled:opacity-50"
            >
              <Camera className="w-5 h-5 text-[#E3B946]" />
              <span>{cameraStarting ? 'جاري فتح الكاميرا...' : 'الرصد باستخدام الكاميرا'}</span>
            </button>

            <div className="flex items-center gap-3 text-[11px] font-bold text-slate-400">
              <div className="flex-1 border-t border-slate-200 dark:border-slate-800" />
              <span>أو</span>
              <div className="flex-1 border-t border-slate-200 dark:border-slate-800" />
            </div>

            {/* Option 2: Simplified National ID lookup */}
            <form onSubmit={handleNationalIdLookup} className="space-y-2">
              <label
                htmlFor="ctrl-national-id"
                className="flex items-center gap-1.5 text-xs font-bold text-[#0B1F3A] dark:text-slate-200"
              >
                <IdCard className="w-4 h-4 text-[#1E4E8C] dark:text-[#E3B946]" />
                <span>الرصد باستخدام رقم الهوية الوطنية</span>
              </label>
              <div className="flex gap-2">
                <input
                  id="ctrl-national-id"
                  ref={nationalIdFieldRef}
                  type="text"
                  inputMode="numeric"
                  dir="ltr"
                  value={nationalIdInput}
                  onChange={(e) => setNationalIdInput(e.target.value)}
                  placeholder="أدخل رقم الهوية الوطنية..."
                  className="h-[42px] flex-1 px-3 border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-mono font-bold text-center tabular-nums"
                />
                <button
                  type="submit"
                  disabled={resolvingStudent || !nationalIdInput.trim()}
                  className="h-[42px] px-5 rounded-lg bg-[#1E4E8C] hover:bg-[#0B1F3A] text-white text-xs sm:text-sm font-bold cursor-pointer disabled:opacity-50 shrink-0"
                >
                  {resolvingStudent ? 'جاري البحث...' : 'بحث'}
                </button>
              </div>
            </form>

            {/* Score Entry Card (shown once student is resolved via camera or National ID) */}
            {resolvedStudent && (
              <form
                onSubmit={handleSaveScanGrade}
                className="p-4 rounded-xl border-2 border-[#1E4E8C]/30 bg-slate-50 dark:bg-slate-800/60 space-y-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="font-display text-base font-extrabold text-[#0B1F3A] dark:text-white">
                      {resolvedStudent.fullName}
                    </p>
                    <p className="text-xs font-bold text-slate-600 dark:text-slate-300 mt-0.5">
                      {resolvedStudent.className} · شعبة {resolvedStudent.sectionName} ·{' '}
                      {activeScannerSubject?.name || 'المادة'} ({activeExam?.name || ''})
                    </p>
                  </div>
                  {resolvedExistingScore && (
                    <span className="px-2 py-0.5 rounded border border-sky-200 bg-sky-50 text-sky-900 text-[11px] font-bold tabular-nums shrink-0">
                      السابقة: {resolvedExistingScore.score}
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  <input
                    ref={scoreFieldRef}
                    aria-label="الدرجة"
                    type="text"
                    inputMode="decimal"
                    dir="ltr"
                    required
                    value={scoreInput}
                    onChange={(e) => setScoreInput(e.target.value)}
                    placeholder={`0-${activeScannerSubject?.maxScore ?? 100}`}
                    className="h-[48px] w-32 px-3 text-xl font-extrabold text-center rounded-lg border-2 border-[#1E4E8C] bg-white dark:bg-slate-900 text-[#0B1F3A] dark:text-white tabular-nums focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={savingScan || !scoreInput.trim()}
                    className="h-[48px] flex-1 min-w-[170px] inline-flex items-center justify-center gap-2 px-4 bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-extrabold rounded-lg cursor-pointer disabled:opacity-50"
                  >
                    <Save className="w-4 h-4" />
                    <span>{savingScan ? 'جاري الحفظ...' : 'حفظ الدرجة (جاهزة للنشر)'}</span>
                  </button>
                  <button
                    type="button"
                    disabled={savingScan}
                    onClick={() => clearPendingStudentSelection(true)}
                    className="h-[48px] px-3.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 text-xs font-bold cursor-pointer disabled:opacity-50"
                  >
                    إلغاء
                  </button>
                </div>
              </form>
            )}

            <p className="text-[11px] font-semibold text-center text-slate-500 dark:text-slate-400">
              جميع الدرجات تُحفظ مباشرة بحالة «جاهزة للنشر» وتظهر تلقائياً في تبويب قائمة الدرجات المرصودة.
            </p>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* SUB-TAB 3: 4x5 PRINTABLE QR CARDS                                     */}
      {/* ===================================================================== */}
      {subTab === 'cards' && (
        <div className="space-y-4">
          <div className="no-print ui-panel space-y-3">
            <div className="flex items-center gap-2.5 border-b border-slate-100 pb-2.5">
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

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-2.5 items-end">
              <div className="lg:col-span-8 grid grid-cols-2 gap-2 sm:gap-3 items-end">
                <div className="min-w-0">
                  <label htmlFor="ctrl-class" className="block text-[11px] sm:text-xs font-bold text-slate-600 mb-1 truncate">
                    الصف الدراسي
                  </label>
                  <select
                    id="ctrl-class"
                    value={cardsClassId}
                    onChange={(e) => {
                      setCardsClassId(e.target.value);
                      setCardsSectionId('all');
                    }}
                    className="w-full min-w-0 !h-9 !min-h-[36px] px-2 !pl-7 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-bold text-[#0B1F3A] dark:text-slate-100 cursor-pointer truncate"
                  >
                    <option value="">كل الصفوف</option>
                    {classes.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="min-w-0">
                  <label htmlFor="ctrl-section" className="block text-[11px] sm:text-xs font-bold text-slate-600 mb-1 truncate">
                    الشعبة
                  </label>
                  <select
                    id="ctrl-section"
                    value={cardsSectionId}
                    onChange={(e) => setCardsSectionId(e.target.value)}
                    className="w-full min-w-0 !h-9 !min-h-[36px] px-2 !pl-7 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-bold text-[#0B1F3A] dark:text-slate-100 cursor-pointer truncate"
                  >
                    <option value="all">جميع الشعب</option>
                    {cardsClassSections.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.className} — شعبة {s.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="lg:col-span-4 flex items-end">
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
            </div>
          </div>

          {loadingCards ? (
            <div className="ui-panel p-8 text-center text-sm text-slate-500">
              جاري توليد رموز الباركود لبطاقات الكونترول...
            </div>
          ) : cards.length === 0 ? (
            <div className="ui-panel p-8 text-center text-sm text-slate-500">
              لا يوجد طلاب نشطون في هذا النطاق.
            </div>
          ) : (
            <div className="space-y-4">
              {groupedCardsSummary.length > 0 && (
                <div className="no-print ui-panel flex flex-wrap items-center gap-2 text-xs">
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
    </div>
  );
}
