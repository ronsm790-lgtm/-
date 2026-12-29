import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Calculator,
  CheckCircle2,
  FileCheck2,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
} from 'lucide-react';
import type {
  AdminUser,
  DailyEvalMonth,
  DailyEvalSemester,
  DailyEvaluationSheet,
  DailyStudentEvaluationEntry,
  Exam,
  GradeStatus,
  SchoolClass,
  Section,
  Student,
  Subject,
} from '../../types/school.ts';
import { apiFetch } from '../../lib/api.ts';
import {
  DAILY_EVAL_MONTH_LABELS,
  DAILY_EVAL_SEMESTER_LABELS,
  computeStudentDailyEvaluationMetrics,
} from '../../lib/dailyEvaluationRules.ts';
import {
  buildRosterEntriesForSheet,
  subscribeToStaffDailyEvaluations,
} from '../../lib/dailyEvaluationService.ts';
import { saveGradesToFirestore } from '../../lib/firestoreService.ts';
import { sortStudentsAlphabetically } from '../../lib/gradeRules.ts';
import { saveWithOfflineFallback } from '../../lib/offlineSync.ts';
import {
  computeMonthlyScoreRows,
  findMatchingMonthlyExam,
  type MonthlyCalcMode,
  type MonthlyCalcRowInput,
  type MonthlyCalcRowStatus,
} from '../../lib/monthlyScoreCalcRules.ts';

interface BatchGradeRow {
  studentId: number;
  fullName: string;
  inquiryCode: string;
  sectionName: string;
  gradeId: number | null;
  score: number | null;
  status: GradeStatus;
  notes: string;
  updatedBy: string | null;
  updatedAt: string | null;
}

interface BackupEntry {
  studentId: number;
  score: number | null;
  status: GradeStatus;
  notes: string;
}

interface MonthlyScoreCalcTabProps {
  currentAdmin: AdminUser;
  classes: SchoolClass[];
  sections: Section[];
  subjects: Subject[];
  exams: Exam[];
  students: Student[];
  selectedYearId: number | null;
  readOnly?: boolean;
  canPublish?: boolean;
  onChanged: () => void;
}

const STATUS_BADGE_MAP: Record<
  MonthlyCalcRowStatus,
  { label: string; className: string }
> = {
  averaged: {
    label: 'متوسط اليومي والامتحان',
    className:
      'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-200 dark:border-emerald-800',
  },
  exam_only: {
    label: 'درجة الامتحان فقط',
    className:
      'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:border-slate-700',
  },
  exam_only_no_daily: {
    label: 'دون تقييم يومي',
    className:
      'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-200 dark:border-amber-800',
  },
  missing_exam: {
    label: 'لا توجد درجة امتحان',
    className:
      'bg-rose-50 text-rose-800 border-rose-200 dark:bg-rose-950/40 dark:text-rose-200 dark:border-rose-800',
  },
  missing_both: {
    label: 'غير مرصود',
    className:
      'bg-slate-50 text-slate-500 border-slate-200 dark:bg-slate-900 dark:text-slate-400 dark:border-slate-800',
  },
};

function formatNumeric(value: number | null): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  return Number.isInteger(value) ? String(value) : String(Math.round(value * 10) / 10);
}

export function MonthlyScoreCalcTab({
  currentAdmin,
  classes,
  sections,
  subjects,
  exams,
  students,
  selectedYearId,
  readOnly = false,
  canPublish = false,
  onChanged,
}: MonthlyScoreCalcTabProps) {
  const isTeacher = currentAdmin.role === 'teacher';
  const assignments = useMemo(() => currentAdmin.assignments ?? [], [currentAdmin.assignments]);

  const allowedSubjects = useMemo(() => {
    if (!isTeacher) return subjects;
    const ids = new Set(assignments.map((a) => a.subjectId));
    return subjects.filter((s) => ids.has(s.id));
  }, [assignments, isTeacher, subjects]);

  const [subjectId, setSubjectId] = useState<number>(allowedSubjects[0]?.id ?? 0);

  const allowedClasses = useMemo(() => {
    if (!isTeacher) return classes;
    const ids = new Set(
      assignments
        .filter((a) => !subjectId || a.subjectId === subjectId)
        .map((a) => a.classId)
    );
    return classes.filter((c) => ids.has(c.id));
  }, [assignments, classes, isTeacher, subjectId]);

  const [classId, setClassId] = useState<number>(allowedClasses[0]?.id ?? 0);

  const allowedSections = useMemo(() => {
    const classSections = sections.filter((s) => s.classId === classId);
    if (!isTeacher) return classSections;
    const matched = assignments.filter(
      (a) => a.classId === classId && a.subjectId === subjectId
    );
    if (matched.some((a) => a.sectionId === null)) return classSections;
    const ids = new Set(
      matched.map((a) => a.sectionId).filter((id): id is number => id !== null)
    );
    return classSections.filter((s) => ids.has(s.id));
  }, [assignments, classId, isTeacher, sections, subjectId]);

  const [sectionId, setSectionId] = useState<number>(allowedSections[0]?.id ?? 0);
  const [semester, setSemester] = useState<DailyEvalSemester>('sem1');
  const [month, setMonth] = useState<DailyEvalMonth>('m1');
  const [mode, setMode] = useState<MonthlyCalcMode>('exam_only');
  const [searchQuery, setSearchQuery] = useState('');
  const [saveAsPublished, setSaveAsPublished] = useState(false);

  const [dailySheets, setDailySheets] = useState<DailyEvaluationSheet[]>([]);
  const [dailyEntries, setDailyEntries] = useState<DailyStudentEvaluationEntry[]>([]);
  const [examRows, setExamRows] = useState<BatchGradeRow[]>([]);
  const [maxScore, setMaxScore] = useState<number>(100);
  const [loadingExam, setLoadingExam] = useState(false);
  const [saving, setSaving] = useState(false);
  const [selectedStudentIds, setSelectedStudentIds] = useState<Set<number>>(new Set());
  const [feedback, setFeedback] = useState<{
    type: 'success' | 'error' | 'info';
    message: string;
  } | null>(null);
  const [lastBackup, setLastBackup] = useState<{
    subjectId: number;
    examId: number;
    yearId: number | null;
    entries: BackupEntry[];
  } | null>(null);

  const activeRequestRef = useRef('');

  // Keep selections valid when parent data or assignments change
  useEffect(() => {
    if (!allowedSubjects.some((s) => s.id === subjectId)) {
      setSubjectId(allowedSubjects[0]?.id ?? 0);
    }
  }, [allowedSubjects, subjectId]);

  useEffect(() => {
    if (!allowedClasses.some((c) => c.id === classId)) {
      setClassId(allowedClasses[0]?.id ?? 0);
    }
  }, [allowedClasses, classId]);

  useEffect(() => {
    if (!allowedSections.some((s) => s.id === sectionId)) {
      setSectionId(allowedSections[0]?.id ?? 0);
    }
  }, [allowedSections, sectionId]);

  // Subscribe to staff daily evaluations
  useEffect(() => {
    const unsub = subscribeToStaffDailyEvaluations({
      admin: currentAdmin,
      onData: ({ sheets, entries }) => {
        setDailySheets(sheets);
        setDailyEntries(entries);
      },
    });
    return () => unsub();
  }, [currentAdmin]);

  const matchingExam = useMemo(
    () => findMatchingMonthlyExam(exams, semester, month),
    [exams, semester, month]
  );

  const selectedSubject = useMemo(
    () => subjects.find((s) => s.id === subjectId) ?? null,
    [subjects, subjectId]
  );

  // Load matching monthly exam scores from backend
  const loadMonthlyExamScores = useCallback(async () => {
    if (!classId || !sectionId || !subjectId || !matchingExam) {
      setExamRows([]);
      return;
    }
    const reqKey = `${selectedYearId ?? 'curr'}_${classId}_${sectionId}_${subjectId}_${matchingExam.id}`;
    activeRequestRef.current = reqKey;
    setLoadingExam(true);
    setFeedback(null);
    try {
      const yearQs = selectedYearId ? `&yearId=${selectedYearId}` : '';
      const data = await apiFetch<{
        subject: { id: number; name: string; maxScore: number };
        rows: BatchGradeRow[];
      }>(
        `/api/admin/grades/batch?classId=${classId}&sectionId=${sectionId}&subjectId=${subjectId}&examId=${matchingExam.id}${yearQs}`
      );
      if (activeRequestRef.current !== reqKey) return;
      setMaxScore(data.subject?.maxScore || selectedSubject?.maxScore || 100);
      setExamRows(sortStudentsAlphabetically(data.rows || []));
    } catch (err: any) {
      if (activeRequestRef.current !== reqKey) return;
      setExamRows([]);
      setFeedback({
        type: 'error',
        message: err?.message || 'تعذر تحميل درجات الامتحان الشهري.',
      });
    } finally {
      if (activeRequestRef.current === reqKey) {
        setLoadingExam(false);
      }
    }
  }, [classId, matchingExam, sectionId, selectedSubject?.maxScore, selectedYearId, subjectId]);

  useEffect(() => {
    void loadMonthlyExamScores();
  }, [loadMonthlyExamScores]);

  // Reset backup when scope changes
  useEffect(() => {
    setLastBackup(null);
  }, [classId, sectionId, subjectId, semester, month, selectedYearId]);

  // Match daily evaluation sheet for current scope
  const matchedDailySheet = useMemo(() => {
    if (!classId || !sectionId || !subjectId) return null;
    const candidates = dailySheets.filter((sh) => {
      if (selectedYearId && sh.academicYearId !== selectedYearId) return false;
      if (
        sh.classId !== classId ||
        sh.sectionId !== sectionId ||
        sh.subjectId !== subjectId ||
        sh.semester !== semester ||
        sh.month !== month
      ) {
        return false;
      }
      if (isTeacher) {
        return sh.teacherUsername === currentAdmin.username;
      }
      return true;
    });
    return candidates[0] ?? null;
  }, [
    classId,
    currentAdmin.username,
    dailySheets,
    isTeacher,
    month,
    sectionId,
    selectedYearId,
    semester,
    subjectId,
  ]);

  // Build daily evaluation percentage map keyed by studentId and national/inquiry id
  const dailyPercentByStudent = useMemo(() => {
    const byId = new Map<number, number>();
    const byCode = new Map<string, number>();
    if (!matchedDailySheet) return { byId, byCode };

    const roster = buildRosterEntriesForSheet({
      sheet: matchedDailySheet,
      students,
      existingEntries: dailyEntries,
      actorUsername: currentAdmin.username,
    });

    for (const entry of roster) {
      const metrics = computeStudentDailyEvaluationMetrics({
        sheet: matchedDailySheet,
        entry,
      });
      if (metrics.overallPercentage === null) continue;
      if (entry.studentId) {
        byId.set(entry.studentId, metrics.overallPercentage);
      }
      const code = String(entry.studentNationalId || '').trim();
      if (code) {
        byCode.set(code, metrics.overallPercentage);
      }
    }
    return { byId, byCode };
  }, [currentAdmin.username, dailyEntries, matchedDailySheet, students]);

  // Prepare inputs and compute preview rows
  const { results: computedRows, summary } = useMemo(() => {
    const inputs: MonthlyCalcRowInput[] = examRows.map((row) => {
      const code = String(row.inquiryCode || '').trim();
      const dailyPct =
        dailyPercentByStudent.byId.get(row.studentId) ??
        (code ? dailyPercentByStudent.byCode.get(code) : undefined) ??
        null;
      return {
        studentId: row.studentId,
        fullName: row.fullName,
        inquiryCode: row.inquiryCode,
        sectionName: row.sectionName,
        dailyEvalPercentage: dailyPct,
        examScore:
          row.score === null || row.score === undefined || !Number.isFinite(Number(row.score))
            ? null
            : Number(row.score),
      };
    });

    return computeMonthlyScoreRows({
      rows: inputs,
      mode,
      maxScore,
    });
  }, [dailyPercentByStudent, examRows, maxScore, mode]);

  // Auto-select eligible rows when scope/mode/data changes
  useEffect(() => {
    if (mode !== 'average_with_daily') {
      setSelectedStudentIds(new Set());
      return;
    }
    const next = new Set<number>();
    for (const r of computedRows) {
      if (r.canApply) next.add(r.studentId);
    }
    setSelectedStudentIds(next);
  }, [computedRows, mode]);

  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return computedRows;
    return computedRows.filter(
      (r) =>
        r.fullName.toLowerCase().includes(q) ||
        r.inquiryCode.toLowerCase().includes(q)
    );
  }, [computedRows, searchQuery]);

  const eligibleVisibleRows = useMemo(
    () => filteredRows.filter((r) => r.canApply),
    [filteredRows]
  );

  const selectedApplicableRows = useMemo(
    () => computedRows.filter((r) => r.canApply && selectedStudentIds.has(r.studentId)),
    [computedRows, selectedStudentIds]
  );

  const allEligibleSelected =
    eligibleVisibleRows.length > 0 &&
    eligibleVisibleRows.every((r) => selectedStudentIds.has(r.studentId));

  const toggleAllEligible = () => {
    setSelectedStudentIds((prev) => {
      const next = new Set(prev);
      if (allEligibleSelected) {
        for (const r of eligibleVisibleRows) next.delete(r.studentId);
      } else {
        for (const r of eligibleVisibleRows) next.add(r.studentId);
      }
      return next;
    });
  };

  const toggleRow = (studentId: number) => {
    setSelectedStudentIds((prev) => {
      const next = new Set(prev);
      if (next.has(studentId)) next.delete(studentId);
      else next.add(studentId);
      return next;
    });
  };

  const examRowById = useMemo(
    () => new Map(examRows.map((r) => [r.studentId, r])),
    [examRows]
  );

  const handleApplyScores = async () => {
    if (
      readOnly ||
      mode !== 'average_with_daily' ||
      !matchingExam ||
      selectedApplicableRows.length === 0
    ) {
      return;
    }

    setSaving(true);
    setFeedback(null);

    const backupEntries: BackupEntry[] = [];
    const targetStatus: GradeStatus = canPublish && saveAsPublished ? 'published' : 'draft';
    const entries = selectedApplicableRows.map((row) => {
      const orig = examRowById.get(row.studentId);
      backupEntries.push({
        studentId: row.studentId,
        score: orig?.score ?? null,
        status: orig?.status ?? 'draft',
        notes: orig?.notes ?? '',
      });
      return {
        studentId: row.studentId,
        score: row.finalScore,
        status: orig?.status === 'published' && !canPublish ? 'published' : targetStatus,
        notes: orig?.notes ?? '',
      };
    });

    try {
      const res = await saveWithOfflineFallback<{ savedCount: number }>(
        '/api/admin/grades/save',
        'POST',
        {
          ...(selectedYearId ? { yearId: selectedYearId } : {}),
          subjectId,
          examId: matchingExam.id,
          entries,
        },
        `حساب درجة الشهر (${entries.length} طالب)`
      );

      if (!res.queued) {
        try {
          await saveGradesToFirestore(
            selectedApplicableRows.map((row) => {
              const orig = examRowById.get(row.studentId);
              return {
                inquiryCode: row.inquiryCode,
                studentName: row.fullName,
                academicYearId: selectedYearId ?? 1,
                subjectId,
                subjectName: selectedSubject?.name || '',
                examId: matchingExam.id,
                examName: matchingExam.name,
                score: row.finalScore,
                status: orig?.status === 'published' && !canPublish ? 'published' : targetStatus,
                notes: orig?.notes ?? '',
                updatedBy: currentAdmin.username,
              };
            })
          );
        } catch {
          // Backend REST already synced
        }
      }

      setLastBackup({
        subjectId,
        examId: matchingExam.id,
        yearId: selectedYearId,
        entries: backupEntries,
      });

      setFeedback({
        type: 'success',
        message: res.queued
          ? `تم حفظ ${entries.length} درجة محلياً وسيتم رفعها عند عودة الاتصال.`
          : `تم اعتماد وحفظ الدرجة النهائية لـ ${entries.length} طالب.`,
      });
      await loadMonthlyExamScores();
      onChanged();
    } catch (err: any) {
      setFeedback({
        type: 'error',
        message: err?.message || 'تعذر حفظ الدرجات النهائية.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleUndoLastSave = async () => {
    if (!lastBackup || lastBackup.entries.length === 0) return;
    setSaving(true);
    setFeedback(null);
    try {
      await saveWithOfflineFallback<{ savedCount: number }>(
        '/api/admin/grades/save',
        'POST',
        {
          ...(lastBackup.yearId ? { yearId: lastBackup.yearId } : {}),
          subjectId: lastBackup.subjectId,
          examId: lastBackup.examId,
          entries: lastBackup.entries,
        },
        'تراجع عن حساب درجة الشهر'
      );
      setLastBackup(null);
      setFeedback({
        type: 'info',
        message: 'تم التراجع واستعادة درجات الامتحان الشهري السابقة.',
      });
      await loadMonthlyExamScores();
      onChanged();
    } catch (err: any) {
      setFeedback({
        type: 'error',
        message: err?.message || 'تعذر استعادة الدرجات السابقة.',
      });
    } finally {
      setSaving(false);
    }
  };

  const noAssignments = isTeacher && allowedSubjects.length === 0;

  if (noAssignments) {
    return (
      <div className="bg-white dark:bg-[#0D1E35] rounded-2xl border border-slate-200 dark:border-slate-700/80 p-8 text-center">
        <Calculator className="w-8 h-8 text-slate-400 mx-auto mb-2" />
        <p className="text-sm font-bold text-[#0B1F3A] dark:text-slate-100">
          لا توجد مواد مسندة لحسابك حالياً
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-3" dir="rtl">
      {/* Compact Header */}
      <div className="bg-white dark:bg-[#0D1E35] rounded-2xl border border-slate-200 dark:border-slate-700/80 p-3.5 sm:p-4 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-[#0B1F3A] text-[#E3B946] flex items-center justify-center shrink-0">
            <Calculator className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h3 className="text-sm sm:text-base font-extrabold text-[#0B1F3A] dark:text-white truncate">
              حساب درجة الأشهر
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
              خيار اختياري لدمج التقييم اليومي مع درجة الامتحان الشهري أو الاعتماد على الامتحان فقط
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void loadMonthlyExamScores()}
          disabled={loadingExam || saving}
          className="h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-bold text-[#0B1F3A] dark:text-slate-200 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loadingExam ? 'animate-spin' : ''}`} />
          تحديث
        </button>
      </div>

      {/* Filters */}
      <div className="bg-white dark:bg-[#0D1E35] rounded-2xl border border-slate-200 dark:border-slate-700/80 p-3 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
        <label className="space-y-1">
          <span className="block text-[11px] font-bold text-slate-600 dark:text-slate-300">
            المادة
          </span>
          <select
            value={subjectId}
            onChange={(e) => setSubjectId(Number(e.target.value))}
            className="w-full min-h-[38px] rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2.5 text-xs font-bold text-[#0B1F3A] dark:text-slate-100"
          >
            {allowedSubjects.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>

        <label className="space-y-1">
          <span className="block text-[11px] font-bold text-slate-600 dark:text-slate-300">
            الصف
          </span>
          <select
            value={classId}
            onChange={(e) => setClassId(Number(e.target.value))}
            className="w-full min-h-[38px] rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2.5 text-xs font-bold text-[#0B1F3A] dark:text-slate-100"
          >
            {allowedClasses.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>

        <label className="space-y-1">
          <span className="block text-[11px] font-bold text-slate-600 dark:text-slate-300">
            الشعبة
          </span>
          <select
            value={sectionId}
            onChange={(e) => setSectionId(Number(e.target.value))}
            className="w-full min-h-[38px] rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2.5 text-xs font-bold text-[#0B1F3A] dark:text-slate-100"
          >
            {allowedSections.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>

        <label className="space-y-1">
          <span className="block text-[11px] font-bold text-slate-600 dark:text-slate-300">
            الفصل
          </span>
          <select
            value={semester}
            onChange={(e) => setSemester(e.target.value as DailyEvalSemester)}
            className="w-full min-h-[38px] rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2.5 text-xs font-bold text-[#0B1F3A] dark:text-slate-100"
          >
            <option value="sem1">{DAILY_EVAL_SEMESTER_LABELS.sem1}</option>
            <option value="sem2">{DAILY_EVAL_SEMESTER_LABELS.sem2}</option>
          </select>
        </label>

        <label className="space-y-1 col-span-2 sm:col-span-1">
          <span className="block text-[11px] font-bold text-slate-600 dark:text-slate-300">
            الشهر
          </span>
          <select
            value={month}
            onChange={(e) => setMonth(e.target.value as DailyEvalMonth)}
            className="w-full min-h-[38px] rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2.5 text-xs font-bold text-[#0B1F3A] dark:text-slate-100"
          >
            <option value="m1">{DAILY_EVAL_MONTH_LABELS.m1}</option>
            <option value="m2">{DAILY_EVAL_MONTH_LABELS.m2}</option>
          </select>
        </label>
      </div>

      {/* Mode Selection */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        <button
          type="button"
          onClick={() => setMode('exam_only')}
          className={`p-3 rounded-xl border text-right transition-all cursor-pointer flex items-center gap-3 ${
            mode === 'exam_only'
              ? 'bg-[#0B1F3A] text-white border-[#0B1F3A] ring-2 ring-[#C59B27]/40'
              : 'bg-white dark:bg-[#0D1E35] text-[#0B1F3A] dark:text-slate-100 border-slate-200 dark:border-slate-700/80 hover:border-[#1E4E8C]'
          }`}
        >
          <div
            className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${
              mode === 'exam_only'
                ? 'bg-white/15 text-[#E3B946]'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
            }`}
          >
            <FileCheck2 className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <p className="text-xs sm:text-sm font-extrabold">درجة الامتحان فقط</p>
            <p
              className={`text-[11px] truncate ${
                mode === 'exam_only'
                  ? 'text-slate-300'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              إبقاء درجة الامتحان الشهري دون تغيير
            </p>
          </div>
        </button>

        <button
          type="button"
          onClick={() => setMode('average_with_daily')}
          className={`p-3 rounded-xl border text-right transition-all cursor-pointer flex items-center gap-3 ${
            mode === 'average_with_daily'
              ? 'bg-[#1E4E8C] text-white border-[#1E4E8C] ring-2 ring-[#C59B27]/50'
              : 'bg-white dark:bg-[#0D1E35] text-[#0B1F3A] dark:text-slate-100 border-slate-200 dark:border-slate-700/80 hover:border-[#1E4E8C]'
          }`}
        >
          <div
            className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${
              mode === 'average_with_daily'
                ? 'bg-white/15 text-[#E3B946]'
                : 'bg-blue-50 dark:bg-blue-950/50 text-[#1E4E8C] dark:text-blue-300'
            }`}
          >
            <Calculator className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <p className="text-xs sm:text-sm font-extrabold">
              التقييم اليومي + الامتحان ÷ 2
            </p>
            <p
              className={`text-[11px] truncate ${
                mode === 'average_with_daily'
                  ? 'text-blue-100'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              حساب المتوسط تلقائياً للطلبة ذوي تقييم يومي ودرجة امتحان
            </p>
          </div>
        </button>
      </div>

      {/* Status Notice if matching exam or daily sheet missing */}
      {!matchingExam && (
        <div className="rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 px-3.5 py-2.5 flex items-center gap-2 text-xs font-bold text-amber-800 dark:text-amber-200">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>
            لا يوجد امتحان مطابق لـ ({DAILY_EVAL_SEMESTER_LABELS[semester]} —{' '}
            {DAILY_EVAL_MONTH_LABELS[month]}) في الهيكل الدراسي.
          </span>
        </div>
      )}

      {matchingExam && !matchedDailySheet && mode === 'average_with_daily' && (
        <div className="rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 px-3.5 py-2.5 flex items-center gap-2 text-xs font-bold text-amber-800 dark:text-amber-200">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>لا يوجد كشف تقييم يومي لهذا الشهر؛ لن تُعدّل درجات الامتحان.</span>
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
        <div className="bg-white dark:bg-[#0D1E35] rounded-xl border border-slate-200 dark:border-slate-700/80 px-3 py-2.5">
          <p className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
            إجمالي الطلبة
          </p>
          <p className="text-lg font-extrabold text-[#0B1F3A] dark:text-white mt-0.5">
            {summary.totalStudents}
          </p>
        </div>
        <div className="bg-white dark:bg-[#0D1E35] rounded-xl border border-slate-200 dark:border-slate-700/80 px-3 py-2.5">
          <p className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
            جاهز للمتوسط
          </p>
          <p className="text-lg font-extrabold text-emerald-700 dark:text-emerald-400 mt-0.5">
            {mode === 'average_with_daily' ? summary.averagedCount : 0}
          </p>
        </div>
        <div className="bg-white dark:bg-[#0D1E35] rounded-xl border border-slate-200 dark:border-slate-700/80 px-3 py-2.5">
          <p className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
            سيتغير
          </p>
          <p className="text-lg font-extrabold text-[#1E4E8C] dark:text-blue-300 mt-0.5">
            {mode === 'average_with_daily' ? summary.changedCount : 0}
          </p>
        </div>
        <div className="bg-white dark:bg-[#0D1E35] rounded-xl border border-slate-200 dark:border-slate-700/80 px-3 py-2.5">
          <p className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
            دون تقييم يومي
          </p>
          <p className="text-lg font-extrabold text-amber-700 dark:text-amber-400 mt-0.5">
            {mode === 'average_with_daily' ? summary.examOnlyNoDailyCount : 0}
          </p>
        </div>
      </div>

      {/* Feedback Banner */}
      {feedback && (
        <div
          className={`rounded-xl border px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs font-bold ${
            feedback.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800 dark:bg-emerald-950/40 dark:border-emerald-800 dark:text-emerald-200'
              : feedback.type === 'error'
                ? 'bg-rose-50 border-rose-200 text-rose-800 dark:bg-rose-950/40 dark:border-rose-800 dark:text-rose-200'
                : 'bg-blue-50 border-blue-200 text-blue-800 dark:bg-blue-950/40 dark:border-blue-800 dark:text-blue-200'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            {feedback.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0" />
            )}
            <span>{feedback.message}</span>
          </div>
          {lastBackup && feedback.type === 'success' && !readOnly && (
            <button
              type="button"
              onClick={() => void handleUndoLastSave()}
              disabled={saving}
              className="shrink-0 h-7 px-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-[#0B1F3A] dark:text-slate-100 text-[11px] font-extrabold flex items-center gap-1 cursor-pointer hover:bg-slate-50"
            >
              <RotateCcw className="w-3 h-3" />
              تراجع
            </button>
          )}
        </div>
      )}

      {/* Table Toolbar & Action Controls */}
      <div className="bg-white dark:bg-[#0D1E35] rounded-2xl border border-slate-200 dark:border-slate-700/80 overflow-hidden">
        <div className="p-3 border-b border-slate-200 dark:border-slate-700/80 flex flex-wrap items-center justify-between gap-2.5">
          <div className="relative flex-1 min-w-[200px] max-w-xs">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="بحث باسم الطالب..."
              className="w-full h-9 pr-8 pl-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-medium text-[#0B1F3A] dark:text-slate-100"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {maxScore !== 100 && (
              <span className="h-8 px-2.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-[11px] font-bold text-slate-600 dark:text-slate-300 flex items-center">
                الدرجة العظمى: {maxScore}
              </span>
            )}

            {mode === 'average_with_daily' && canPublish && !readOnly && (
              <label className="h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 flex items-center gap-1.5 text-[11px] font-bold text-[#0B1F3A] dark:text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={saveAsPublished}
                  onChange={(e) => setSaveAsPublished(e.target.checked)}
                  className="accent-[#1E4E8C]"
                />
                نشر مباشر
              </label>
            )}

            <button
              type="button"
              onClick={() => void handleApplyScores()}
              disabled={
                readOnly ||
                saving ||
                loadingExam ||
                mode !== 'average_with_daily' ||
                !matchingExam ||
                selectedApplicableRows.length === 0
              }
              className="h-9 px-3.5 rounded-lg bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white text-xs font-extrabold flex items-center gap-1.5 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed transition-colors"
            >
              <Save className="w-3.5 h-3.5 text-[#E3B946]" />
              <span>
                اعتماد وحفظ الدرجة النهائية
                {mode === 'average_with_daily' && selectedApplicableRows.length > 0
                  ? ` (${selectedApplicableRows.length})`
                  : ''}
              </span>
            </button>
          </div>
        </div>

        {/* Table */}
        <div className="overflow-x-auto">
          <table className="w-full text-right border-collapse min-w-[680px]">
            <thead>
              <tr className="bg-slate-50 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-700/80 text-[11px] font-extrabold text-slate-600 dark:text-slate-300">
                <th className="py-2.5 px-3 w-10 text-center">
                  <input
                    type="checkbox"
                    aria-label="تحديد جميع الطلبة المؤهلين"
                    checked={allEligibleSelected}
                    disabled={
                      readOnly ||
                      mode !== 'average_with_daily' ||
                      eligibleVisibleRows.length === 0
                    }
                    onChange={toggleAllEligible}
                    className="accent-[#1E4E8C] cursor-pointer disabled:cursor-not-allowed"
                  />
                </th>
                <th className="py-2.5 px-2 w-10 text-center">#</th>
                <th className="py-2.5 px-3">اسم الطالب</th>
                <th className="py-2.5 px-3 text-center">التقييم اليومي</th>
                <th className="py-2.5 px-3 text-center">درجة الامتحان</th>
                <th className="py-2.5 px-3 text-center">النتيجة النهائية</th>
                <th className="py-2.5 px-3 text-center">الفرق</th>
                <th className="py-2.5 px-3 text-center">الحالة</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
              {loadingExam ? (
                <tr>
                  <td
                    colSpan={8}
                    className="py-10 text-center text-slate-500 dark:text-slate-400 font-bold"
                  >
                    جاري تحميل درجات الشهر...
                  </td>
                </tr>
              ) : filteredRows.length === 0 ? (
                <tr>
                  <td
                    colSpan={8}
                    className="py-10 text-center text-slate-500 dark:text-slate-400 font-bold"
                  >
                    لا توجد بيانات طلبة مطابقة لهذا النطاق.
                  </td>
                </tr>
              ) : (
                filteredRows.map((row, idx) => {
                  const statusMeta = STATUS_BADGE_MAP[row.status];
                  const isChecked = row.canApply && selectedStudentIds.has(row.studentId);
                  return (
                    <tr
                      key={row.studentId}
                      className={`hover:bg-slate-50/80 dark:hover:bg-slate-800/30 transition-colors ${
                        isChecked ? 'bg-blue-50/35 dark:bg-blue-950/15' : ''
                      }`}
                    >
                      <td className="py-2 px-3 text-center">
                        <input
                          type="checkbox"
                          checked={isChecked}
                          disabled={
                            readOnly || mode !== 'average_with_daily' || !row.canApply
                          }
                          onChange={() => toggleRow(row.studentId)}
                          className="accent-[#1E4E8C] cursor-pointer disabled:cursor-not-allowed"
                        />
                      </td>
                      <td className="py-2 px-2 text-center font-mono text-[11px] text-slate-500">
                        {idx + 1}
                      </td>
                      <td
                        className="py-2 px-3 font-bold text-[#0B1F3A] dark:text-slate-100 whitespace-nowrap"
                        title={row.inquiryCode}
                      >
                        {row.fullName}
                      </td>
                      <td className="py-2 px-3 text-center font-mono text-[12px] text-slate-700 dark:text-slate-200">
                        {row.dailyScoreScaled === null ? (
                          <span className="text-slate-400">—</span>
                        ) : (
                          <span>
                            {formatNumeric(row.dailyScoreScaled)}
                            {maxScore !== 100 && row.dailyEvalPercentage !== null && (
                              <span className="block text-[10px] text-slate-400">
                                ({formatNumeric(row.dailyEvalPercentage)}%)
                              </span>
                            )}
                          </span>
                        )}
                      </td>
                      <td className="py-2 px-3 text-center font-mono text-[12px] font-bold text-slate-800 dark:text-slate-100">
                        {formatNumeric(row.examScore)}
                      </td>
                      <td className="py-2 px-3 text-center">
                        {row.finalScore === null ? (
                          <span className="text-slate-400 font-mono">—</span>
                        ) : (
                          <span
                            className={`inline-flex items-center justify-center min-w-[44px] h-7 px-2 rounded-lg font-mono text-xs font-extrabold border ${
                              row.status === 'averaged'
                                ? 'bg-[#0B1F3A] text-[#E3B946] border-[#0B1F3A]'
                                : 'bg-slate-100 dark:bg-slate-800 text-[#0B1F3A] dark:text-slate-100 border-slate-200 dark:border-slate-700'
                            }`}
                          >
                            {formatNumeric(row.finalScore)}
                          </span>
                        )}
                      </td>
                      <td className="py-2 px-3 text-center font-mono text-[11px] font-extrabold">
                        {row.delta === null || row.delta === 0 ? (
                          <span className="text-slate-400">0</span>
                        ) : row.delta > 0 ? (
                          <span className="text-emerald-700 dark:text-emerald-400">
                            +{formatNumeric(row.delta)}
                          </span>
                        ) : (
                          <span className="text-rose-700 dark:text-rose-400">
                            {formatNumeric(row.delta)}
                          </span>
                        )}
                      </td>
                      <td className="py-2 px-3 text-center whitespace-nowrap">
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-md border text-[10px] font-bold ${statusMeta.className}`}
                        >
                          {statusMeta.label}
                        </span>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
