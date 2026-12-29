import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Calculator,
  CalendarDays,
  CheckCircle2,
  ClipboardCheck,
  Edit3,
  EyeOff,
  FileSpreadsheet,
  GraduationCap,
  RefreshCw,
  Save,
  Search,
  Send,
  ShieldCheck,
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
import {
  isSubjectExcludedForClass,
  roundIraqiHalfUp,
  sortStudentsAlphabetically,
  validateScoreInput,
} from '../../lib/gradeRules.ts';
import { emitStudentGradeNotifications } from '../../lib/notificationsService.ts';
import { saveWithOfflineFallback } from '../../lib/offlineSync.ts';
import {
  buildEffortCalcNotes,
  buildMonthlyMergedNotes,
  checkMonthlyNeedsReview,
  computeTermEffortRow,
  findMatchingMonthlyExam,
  findMatchingTermEffortExam,
  getTeacherGradeStatusDisplay,
  parseGradeCalcMeta,
  resolveRawMonthlyExamScore,
  scaleDailyPercentageToMax,
  stripCalcMetaFromNotes,
  type EffortEntryMode,
  type MonthlyCalcMode,
  type TeacherWorkType,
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

interface EditableRowState {
  /** For monthly exams: raw exam score text. For effort: manual effort score text. */
  rawInput: string;
  /** Clean user-written notes (without internal metadata markers) */
  cleanNotes: string;
  /** True when teacher edited rawInput/cleanNotes or clicked Calculate & Review locally */
  dirty: boolean;
  /** Previewed calculated score pending Save/Approve (does not overwrite DB until saved) */
  pendingCalculatedScore: number | null;
  /** True if teacher explicitly ran calculation for this row */
  calcAppliedLocally: boolean;
}

interface TeacherGradesWorkspaceProps {
  admin: AdminUser;
  classes: SchoolClass[];
  sections: Section[];
  subjects: Subject[];
  exams: Exam[];
  students: Student[];
  selectedYearId: number | null;
  canEdit: boolean;
  canPublish: boolean;
  syncVersion?: number;
  onSwitchToExcel: () => void;
  onChanged: () => void;
}

const MODE_STORAGE_PREFIX = 'almuntadhar_teacher_calc_mode_v1:';

function readStoredMode<T extends string>(key: string): T | null {
  try {
    const val = window.localStorage.getItem(MODE_STORAGE_PREFIX + key);
    return (val as T) || null;
  } catch {
    return null;
  }
}

function writeStoredMode(key: string, val: string): void {
  try {
    window.localStorage.setItem(MODE_STORAGE_PREFIX + key, val);
  } catch {
    // Ignore storage quota errors
  }
}

function fmtNum(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return '—';
  return Number.isInteger(val) ? String(val) : String(Math.round(val * 10) / 10);
}

function getStatusPillClass(key: 'empty' | 'draft' | 'saved' | 'published' | 'withdrawn'): string {
  switch (key) {
    case 'published':
      return 'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-200 dark:border-emerald-800';
    case 'saved':
      return 'bg-blue-50 text-[#1E4E8C] border-blue-200 dark:bg-blue-950/40 dark:text-blue-200 dark:border-blue-800';
    case 'draft':
      return 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-200 dark:border-amber-800';
    case 'withdrawn':
      return 'bg-rose-50 text-rose-800 border-rose-200 dark:bg-rose-950/40 dark:text-rose-200 dark:border-rose-800';
    default:
      return 'bg-slate-50 text-slate-500 border-slate-200 dark:bg-slate-900 dark:text-slate-400 dark:border-slate-700';
  }
}

export function TeacherGradesWorkspace({
  admin,
  classes,
  sections,
  subjects,
  exams,
  students,
  selectedYearId,
  canEdit,
  canPublish,
  syncVersion = 0,
  onSwitchToExcel,
  onChanged,
}: TeacherGradesWorkspaceProps) {
  const assignments = useMemo(() => admin.assignments ?? [], [admin.assignments]);

  // Step 1: Work Type (Monthly Exam vs Term Effort)
  const [workType, setWorkType] = useState<TeacherWorkType>('monthly');

  // Scope selectors restricted to teacher assignments
  const allowedClasses = useMemo(() => {
    const ids = new Set(assignments.map((a) => a.classId));
    return classes.filter((c) => ids.has(c.id));
  }, [assignments, classes]);

  const [classId, setClassId] = useState<number>(allowedClasses[0]?.id ?? 0);

  useEffect(() => {
    if (allowedClasses.length > 0 && !allowedClasses.some((c) => c.id === classId)) {
      setClassId(allowedClasses[0].id);
    }
  }, [allowedClasses, classId]);

  const selectedClass = useMemo(
    () => classes.find((c) => c.id === classId) ?? null,
    [classes, classId]
  );

  const allowedSubjects = useMemo(() => {
    const ids = new Set(
      assignments.filter((a) => a.classId === classId).map((a) => a.subjectId)
    );
    return subjects.filter(
      (s) =>
        ids.has(s.id) &&
        !isSubjectExcludedForClass(s.name, selectedClass?.name, selectedClass?.isMinisterial)
    );
  }, [assignments, classId, selectedClass, subjects]);

  const [subjectId, setSubjectId] = useState<number>(allowedSubjects[0]?.id ?? 0);

  useEffect(() => {
    if (allowedSubjects.length > 0 && !allowedSubjects.some((s) => s.id === subjectId)) {
      setSubjectId(allowedSubjects[0].id);
    }
  }, [allowedSubjects, subjectId]);

  const allowedSections = useMemo(() => {
    const classSecs = sections.filter((s) => s.classId === classId);
    const matched = assignments.filter(
      (a) => a.classId === classId && a.subjectId === subjectId
    );
    if (matched.some((a) => a.sectionId === null)) return classSecs;
    const ids = new Set(
      matched.map((a) => a.sectionId).filter((id): id is number => id !== null)
    );
    return classSecs.filter((s) => ids.has(s.id));
  }, [assignments, classId, sections, subjectId]);

  const [sectionId, setSectionId] = useState<number>(allowedSections[0]?.id ?? 0);

  useEffect(() => {
    if (allowedSections.length > 0 && !allowedSections.some((s) => s.id === sectionId)) {
      setSectionId(allowedSections[0].id);
    }
  }, [allowedSections, sectionId]);

  const [semester, setSemester] = useState<DailyEvalSemester>('sem1');
  const [month, setMonth] = useState<DailyEvalMonth>('m1');
  const [searchQuery, setSearchQuery] = useState('');

  // Step 2: Calculation Modes (per subject + exam)
  const [monthlyMode, setMonthlyMode] = useState<MonthlyCalcMode>('exam_only');
  const [effortMode, setEffortMode] = useState<EffortEntryMode>('auto_effort');

  // Target exams resolved from Iraqi naming
  const selectedSubject = useMemo(
    () => subjects.find((s) => s.id === subjectId) ?? null,
    [subjects, subjectId]
  );

  const monthlyExam = useMemo(
    () => findMatchingMonthlyExam(exams, semester, month),
    [exams, semester, month]
  );
  const effortExam = useMemo(
    () => findMatchingTermEffortExam(exams, semester),
    [exams, semester]
  );
  const m1Exam = useMemo(
    () => findMatchingMonthlyExam(exams, semester, 'm1'),
    [exams, semester]
  );
  const m2Exam = useMemo(
    () => findMatchingMonthlyExam(exams, semester, 'm2'),
    [exams, semester]
  );

  const activeExam = workType === 'monthly' ? monthlyExam : effortExam;
  const modeStorageKey = `${selectedYearId ?? 'curr'}_${classId}_${sectionId}_${subjectId}_${activeExam?.id ?? 'none'}_${workType}`;

  // Data state
  const [dailySheets, setDailySheets] = useState<DailyEvaluationSheet[]>([]);
  const [dailyEntries, setDailyEntries] = useState<DailyStudentEvaluationEntry[]>([]);
  const [batchRows, setBatchRows] = useState<BatchGradeRow[]>([]);
  const [m1Rows, setM1Rows] = useState<BatchGradeRow[]>([]);
  const [m2Rows, setM2Rows] = useState<BatchGradeRow[]>([]);
  const [maxScore, setMaxScore] = useState<number>(100);
  const [edits, setEdits] = useState<Record<number, EditableRowState>>({});
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{
    type: 'success' | 'error' | 'info';
    message: string;
  } | null>(null);

  const activeReqRef = useRef('');

  // Subscribe to existing staff daily evaluations (read-only reuse — no duplicate data)
  useEffect(() => {
    const unsub = subscribeToStaffDailyEvaluations({
      admin,
      onData: ({ sheets, entries }) => {
        setDailySheets(sheets);
        setDailyEntries(entries);
      },
    });
    return () => unsub();
  }, [admin]);

  // Load batch scores for active exam (+ m1 & m2 when in term_effort mode)
  const loadScopeData = useCallback(async () => {
    if (!classId || !sectionId || !subjectId || !activeExam) {
      setBatchRows([]);
      setM1Rows([]);
      setM2Rows([]);
      setEdits({});
      return;
    }

    const reqKey = `${selectedYearId ?? 'curr'}_${classId}_${sectionId}_${subjectId}_${workType}_${activeExam.id}_${syncVersion}`;
    activeReqRef.current = reqKey;
    setLoading(true);
    setFeedback(null);

    try {
      const yearQs = selectedYearId ? `&yearId=${selectedYearId}` : '';
      const baseQs = `classId=${classId}&sectionId=${sectionId}&subjectId=${subjectId}${yearQs}`;

      const fetchBatch = (eid: number) =>
        apiFetch<{
          subject: { id: number; name: string; maxScore: number };
          rows: BatchGradeRow[];
        }>(`/api/admin/grades/batch?${baseQs}&examId=${eid}`);

      if (workType === 'monthly') {
        const data = await fetchBatch(activeExam.id);
        if (activeReqRef.current !== reqKey) return;
        const sorted = sortStudentsAlphabetically(data.rows || []);
        setMaxScore(data.subject?.maxScore || selectedSubject?.maxScore || 100);
        setBatchRows(sorted);
        setM1Rows([]);
        setM2Rows([]);

        // Detect persisted mode (prefer saved local choice, fallback to stored metadata)
        const storedChoice = readStoredMode<MonthlyCalcMode>(modeStorageKey);
        const hasMergedMeta = sorted.some(
          (r) => parseGradeCalcMeta(r.notes).monthlyMode === 'average_with_daily'
        );
        if (storedChoice === 'exam_only' || storedChoice === 'average_with_daily') {
          setMonthlyMode(storedChoice);
        } else {
          setMonthlyMode(hasMergedMeta ? 'average_with_daily' : 'exam_only');
        }

        const nextEdits: Record<number, EditableRowState> = {};
        for (const r of sorted) {
          const rawScore = resolveRawMonthlyExamScore(r.score, r.notes);
          nextEdits[r.studentId] = {
            rawInput: rawScore === null ? '' : String(rawScore),
            cleanNotes: stripCalcMetaFromNotes(r.notes),
            dirty: false,
            pendingCalculatedScore: null,
            calcAppliedLocally: false,
          };
        }
        setEdits(nextEdits);
      } else {
        // term_effort: fetch effort exam + both monthly exams in parallel
        const [effortRes, m1Res, m2Res] = await Promise.all([
          fetchBatch(activeExam.id),
          m1Exam ? fetchBatch(m1Exam.id) : Promise.resolve(null),
          m2Exam ? fetchBatch(m2Exam.id) : Promise.resolve(null),
        ]);
        if (activeReqRef.current !== reqKey) return;
        const sorted = sortStudentsAlphabetically(effortRes.rows || []);
        setMaxScore(effortRes.subject?.maxScore || selectedSubject?.maxScore || 100);
        setBatchRows(sorted);
        setM1Rows(m1Res?.rows || []);
        setM2Rows(m2Res?.rows || []);

        const storedChoice = readStoredMode<EffortEntryMode>(modeStorageKey);
        const hasEffortMeta = sorted.some(
          (r) => parseGradeCalcMeta(r.notes).effortMode === 'auto_effort'
        );
        if (storedChoice === 'manual' || storedChoice === 'auto_effort') {
          setEffortMode(storedChoice);
        } else {
          setEffortMode(hasEffortMeta ? 'auto_effort' : 'auto_effort');
        }

        const nextEdits: Record<number, EditableRowState> = {};
        for (const r of sorted) {
          nextEdits[r.studentId] = {
            rawInput: r.score === null ? '' : String(r.score),
            cleanNotes: stripCalcMetaFromNotes(r.notes),
            dirty: false,
            pendingCalculatedScore: null,
            calcAppliedLocally: false,
          };
        }
        setEdits(nextEdits);
      }
    } catch (err: any) {
      if (activeReqRef.current !== reqKey) return;
      setBatchRows([]);
      setFeedback({
        type: 'error',
        message: err?.message || 'تعذر تحميل بيانات الطلبة والدرجات.',
      });
    } finally {
      if (activeReqRef.current === reqKey) {
        setLoading(false);
      }
    }
  }, [
    activeExam,
    classId,
    m1Exam,
    m2Exam,
    modeStorageKey,
    sectionId,
    selectedSubject?.maxScore,
    selectedYearId,
    subjectId,
    syncVersion,
    workType,
  ]);

  useEffect(() => {
    void loadScopeData();
  }, [loadScopeData]);

  // Match daily evaluation sheet for current scope (only used when monthly + average_with_daily)
  const matchedDailySheet = useMemo(() => {
    if (workType !== 'monthly' || !classId || !sectionId || !subjectId) return null;
    return (
      dailySheets.find(
        (sh) =>
          (!selectedYearId || sh.academicYearId === selectedYearId) &&
          sh.classId === classId &&
          sh.sectionId === sectionId &&
          sh.subjectId === subjectId &&
          sh.semester === semester &&
          sh.month === month &&
          sh.teacherUsername === admin.username
      ) ?? null
    );
  }, [
    admin.username,
    classId,
    dailySheets,
    month,
    sectionId,
    selectedYearId,
    semester,
    subjectId,
    workType,
  ]);

  const dailyPctByStudent = useMemo(() => {
    const byId = new Map<number, number>();
    const byCode = new Map<string, number>();
    if (!matchedDailySheet) return { byId, byCode };
    const roster = buildRosterEntriesForSheet({
      sheet: matchedDailySheet,
      students,
      existingEntries: dailyEntries,
      actorUsername: admin.username,
    });
    for (const entry of roster) {
      const metrics = computeStudentDailyEvaluationMetrics({
        sheet: matchedDailySheet,
        entry,
      });
      if (metrics.overallPercentage === null) continue;
      if (entry.studentId) byId.set(entry.studentId, metrics.overallPercentage);
      const code = String(entry.studentNationalId || '').trim();
      if (code) byCode.set(code, metrics.overallPercentage);
    }
    return { byId, byCode };
  }, [admin.username, dailyEntries, matchedDailySheet, students]);

  const m1ByStudentId = useMemo(
    () => new Map(m1Rows.map((r) => [r.studentId, r])),
    [m1Rows]
  );
  const m2ByStudentId = useMemo(
    () => new Map(m2Rows.map((r) => [r.studentId, r])),
    [m2Rows]
  );

  // Derived row view models
  const viewRows = useMemo(() => {
    return batchRows.map((row) => {
      const edit = edits[row.studentId] ?? {
        rawInput: row.score === null ? '' : String(row.score),
        cleanNotes: stripCalcMetaFromNotes(row.notes),
        dirty: false,
        pendingCalculatedScore: null,
        calcAppliedLocally: false,
      };
      const meta = parseGradeCalcMeta(row.notes);
      const scoreCheck = validateScoreInput(edit.rawInput, maxScore);
      const parsedRaw =
        edit.rawInput.trim() !== '' && scoreCheck.valid && scoreCheck.score !== null
          ? scoreCheck.score
          : null;

      if (workType === 'monthly') {
        const dailyPct =
          dailyPctByStudent.byId.get(row.studentId) ??
          dailyPctByStudent.byCode.get(String(row.inquiryCode || '').trim()) ??
          null;
        const dailyScaled = scaleDailyPercentageToMax(dailyPct, maxScore);
        const computedAvg =
          parsedRaw !== null && dailyScaled !== null
            ? Math.min(maxScore, Math.max(0, roundIraqiHalfUp((parsedRaw + dailyScaled) / 2)))
            : null;
        const needsReview = checkMonthlyNeedsReview({
          storedScore: row.score,
          storedStatus: row.gradeId ? row.status : null,
          storedNotes: row.notes,
          currentRawExamScore: parsedRaw,
          currentDailyScoreScaled: dailyScaled,
          mode: monthlyMode,
        });
        const alreadyMergedSame =
          monthlyMode === 'average_with_daily' &&
          computedAvg !== null &&
          row.score !== null &&
          meta.monthlyMode === 'average_with_daily' &&
          meta.rawExamScore !== null &&
          meta.dailyScoreUsed !== null &&
          parsedRaw !== null &&
          dailyScaled !== null &&
          Math.abs(meta.rawExamScore - parsedRaw) < 0.01 &&
          Math.abs(meta.dailyScoreUsed - dailyScaled) < 0.01 &&
          roundIraqiHalfUp(row.score) === computedAvg;

        const targetScore =
          monthlyMode === 'average_with_daily'
            ? computedAvg ?? parsedRaw
            : parsedRaw;

        return {
          row,
          edit,
          meta,
          scoreCheck,
          parsedRaw,
          dailyPct,
          dailyScaled,
          computedAvg,
          targetScore,
          alreadySynced: alreadyMergedSame,
          needsReview,
          m1Row: null as BatchGradeRow | null,
          m2Row: null as BatchGradeRow | null,
          effortCalc: null as ReturnType<typeof computeTermEffortRow> | null,
        };
      }

      // term_effort
      const m1Row = m1ByStudentId.get(row.studentId) ?? null;
      const m2Row = m2ByStudentId.get(row.studentId) ?? null;
      const effortCalc = computeTermEffortRow(
        {
          studentId: row.studentId,
          m1Score: m1Row?.score ?? null,
          m1Status: m1Row?.gradeId ? m1Row.status : null,
          m2Score: m2Row?.score ?? null,
          m2Status: m2Row?.gradeId ? m2Row.status : null,
          existingEffortScore: row.score,
          existingEffortStatus: row.gradeId ? row.status : null,
          existingEffortNotes: row.notes,
        },
        maxScore,
        true
      );
      const targetScore =
        effortMode === 'auto_effort'
          ? edit.calcAppliedLocally && edit.pendingCalculatedScore !== null
            ? edit.pendingCalculatedScore
            : effortCalc.computedScore
          : parsedRaw;

      return {
        row,
        edit,
        meta,
        scoreCheck,
        parsedRaw,
        dailyPct: null as number | null,
        dailyScaled: null as number | null,
        computedAvg: effortCalc.computedScore,
        targetScore,
        alreadySynced: effortCalc.alreadySynced,
        needsReview: effortCalc.needsReviewAfterSourceChange,
        m1Row,
        m2Row,
        effortCalc,
      };
    });
  }, [
    batchRows,
    dailyPctByStudent,
    edits,
    effortMode,
    m1ByStudentId,
    m2ByStudentId,
    maxScore,
    monthlyMode,
    workType,
  ]);

  const filteredViewRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return viewRows;
    return viewRows.filter(
      (v) =>
        v.row.fullName.toLowerCase().includes(q) ||
        v.row.inquiryCode.toLowerCase().includes(q)
    );
  }, [searchQuery, viewRows]);

  // Status KPI counts
  const counts = useMemo(() => {
    let draft = 0;
    let saved = 0;
    let published = 0;
    let needsReview = 0;
    let dirty = 0;
    for (const v of viewRows) {
      if (v.edit.dirty) dirty += 1;
      if (v.needsReview) needsReview += 1;
      if (v.row.gradeId && v.row.score !== null) {
        if (v.row.status === 'published') published += 1;
        else if (v.row.status === 'ready' || v.row.status === 'in_review') saved += 1;
        else if (v.row.status === 'draft') draft += 1;
      }
    }
    return { total: viewRows.length, draft, saved, published, needsReview, dirty };
  }, [viewRows]);

  const handleSelectMonthlyMode = (next: MonthlyCalcMode) => {
    setMonthlyMode(next);
    writeStoredMode(modeStorageKey, next);
    setFeedback(null);
  };

  const handleSelectEffortMode = (next: EffortEntryMode) => {
    setEffortMode(next);
    writeStoredMode(modeStorageKey, next);
    setFeedback(null);
  };

  const patchEdit = (studentId: number, patch: Partial<EditableRowState>) => {
    setEdits((prev) => {
      const curr = prev[studentId] ?? {
        rawInput: '',
        cleanNotes: '',
        dirty: false,
        pendingCalculatedScore: null,
        calcAppliedLocally: false,
      };
      return {
        ...prev,
        [studentId]: { ...curr, ...patch, dirty: true },
      };
    });
  };

  // Explicit Step: Calculate & Preview (NEVER overwrites published DB scores directly!)
  const handleCalculatePreview = () => {
    if (!canEdit) return;
    let readyCount = 0;
    let skippedSynced = 0;
    let skippedMissing = 0;
    let reviewPublished = 0;

    setEdits((prev) => {
      const next = { ...prev };
      for (const v of viewRows) {
        if (workType === 'monthly' && monthlyMode === 'average_with_daily') {
          if (v.parsedRaw === null || v.dailyScaled === null || v.computedAvg === null) {
            skippedMissing += 1;
            continue;
          }
          if (v.alreadySynced && !v.edit.dirty) {
            skippedSynced += 1;
            continue;
          }
          if (v.row.status === 'published') reviewPublished += 1;
          readyCount += 1;
          next[v.row.studentId] = {
            ...v.edit,
            pendingCalculatedScore: v.computedAvg,
            calcAppliedLocally: true,
            dirty: true,
          };
        } else if (workType === 'term_effort' && effortMode === 'auto_effort') {
          if (!v.effortCalc?.canCalculate || v.effortCalc.computedScore === null) {
            skippedMissing += 1;
            continue;
          }
          if (v.alreadySynced && !v.edit.dirty) {
            skippedSynced += 1;
            continue;
          }
          if (v.row.status === 'published') reviewPublished += 1;
          readyCount += 1;
          next[v.row.studentId] = {
            ...v.edit,
            pendingCalculatedScore: v.effortCalc.computedScore,
            calcAppliedLocally: true,
            dirty: true,
          };
        }
      }
      return next;
    });

    if (readyCount === 0 && skippedSynced > 0) {
      setFeedback({
        type: 'info',
        message: `الدرجات محسوبة ومطابقة مسبقاً (${skippedSynced} طالب) — لا حاجة لتكرار الحساب.`,
      });
    } else if (readyCount === 0) {
      setFeedback({
        type: 'info',
        message:
          workType === 'monthly'
            ? 'لا توجد درجات مكتملة (درجة امتحان + تقييم يومي) جاهزة للدمج.'
            : 'لا توجد درجتا شهر أول وثانٍ نهائيتان معتمدتان جاهزتان لاحتساب السعي.',
      });
    } else {
      const pubNote =
        reviewPublished > 0
          ? ` (${reviewPublished} نتيجة منشورة تتطلب مراجعة وإعادة نشر عند الحفظ).`
          : '';
      setFeedback({
        type: 'success',
        message: `تم احتساب ${readyCount} نتيجة للمراجعة${skippedMissing > 0 ? ` وتخطي ${skippedMissing} غير مكتمل` : ''}${pubNote}`,
      });
    }
  };

  // Explicit Step: Save ('draft') or Approve ('ready')
  const handlePersistGrades = async (targetStatus: 'draft' | 'ready') => {
    if (!canEdit || !activeExam || !selectedSubject) return;

    const entriesToSave: Array<{
      studentId: number;
      fullName: string;
      inquiryCode: string;
      score: number | null;
      status: GradeStatus;
      notes: string;
    }> = [];

    for (const v of viewRows) {
      if (!v.scoreCheck.valid) {
        setFeedback({
          type: 'error',
          message: `درجة غير صالحة للطالب ${v.row.fullName}.`,
        });
        return;
      }

      const needsStatusBump =
        targetStatus === 'ready' &&
        v.row.gradeId !== null &&
        v.row.score !== null &&
        v.row.status !== 'ready' &&
        v.row.status !== 'published';

      // Decide which rows should be persisted
      const isModeConversion =
        workType === 'monthly' &&
        ((monthlyMode === 'average_with_daily' &&
          v.computedAvg !== null &&
          !v.alreadySynced &&
          v.edit.calcAppliedLocally) ||
          (monthlyMode === 'exam_only' &&
            v.meta.monthlyMode === 'average_with_daily' &&
            v.parsedRaw !== null));

      const shouldInclude =
        v.edit.dirty || v.edit.calcAppliedLocally || isModeConversion || needsStatusBump;

      if (!shouldInclude) continue;

      if (workType === 'monthly') {
        if (monthlyMode === 'average_with_daily') {
          if (v.parsedRaw !== null && v.dailyScaled !== null && v.computedAvg !== null) {
            const nextNotes = buildMonthlyMergedNotes(
              v.edit.cleanNotes,
              v.parsedRaw,
              v.dailyScaled
            );
            entriesToSave.push({
              studentId: v.row.studentId,
              fullName: v.row.fullName,
              inquiryCode: v.row.inquiryCode,
              score: v.computedAvg,
              status: targetStatus,
              notes: nextNotes,
            });
          } else {
            // Keep raw exam score only (NEVER treat missing daily eval as 0)
            entriesToSave.push({
              studentId: v.row.studentId,
              fullName: v.row.fullName,
              inquiryCode: v.row.inquiryCode,
              score: v.parsedRaw,
              status: targetStatus,
              notes: v.edit.cleanNotes,
            });
          }
        } else {
          // exam_only: store clean raw score and strip calculation tag
          entriesToSave.push({
            studentId: v.row.studentId,
            fullName: v.row.fullName,
            inquiryCode: v.row.inquiryCode,
            score: v.parsedRaw,
            status: targetStatus,
            notes: v.edit.cleanNotes,
          });
        }
      } else {
        // term_effort
        if (effortMode === 'auto_effort') {
          if (v.effortCalc?.canCalculate && v.effortCalc.computedScore !== null) {
            const nextNotes = buildEffortCalcNotes(
              v.edit.cleanNotes,
              v.effortCalc.m1ApprovedScore!,
              v.effortCalc.m2ApprovedScore!
            );
            entriesToSave.push({
              studentId: v.row.studentId,
              fullName: v.row.fullName,
              inquiryCode: v.row.inquiryCode,
              score: v.effortCalc.computedScore,
              status: targetStatus,
              notes: nextNotes,
            });
          } else if (v.edit.dirty && v.parsedRaw !== null) {
            entriesToSave.push({
              studentId: v.row.studentId,
              fullName: v.row.fullName,
              inquiryCode: v.row.inquiryCode,
              score: v.parsedRaw,
              status: targetStatus,
              notes: v.edit.cleanNotes,
            });
          }
        } else {
          entriesToSave.push({
            studentId: v.row.studentId,
            fullName: v.row.fullName,
            inquiryCode: v.row.inquiryCode,
            score: v.parsedRaw,
            status: targetStatus,
            notes: v.edit.cleanNotes,
          });
        }
      }
    }

    if (entriesToSave.length === 0) {
      setFeedback({
        type: 'info',
        message: 'لا توجد تعديلات أو درجات جديدة للحفظ.',
      });
      return;
    }

    setSaving(true);
    setFeedback(null);
    try {
      const res = await saveWithOfflineFallback<{
        savedCount: number;
        revertedCount: number;
      }>(
        '/api/admin/grades/save',
        'POST',
        {
          ...(selectedYearId ? { yearId: selectedYearId } : {}),
          subjectId,
          examId: activeExam.id,
          entries: entriesToSave.map((e) => ({
            studentId: e.studentId,
            score: e.score,
            status: e.status,
            notes: e.notes,
          })),
        },
        `${targetStatus === 'ready' ? 'اعتماد' : 'حفظ مسودة'} (${entriesToSave.length} طالب)`
      );

      if (!res.queued) {
        try {
          await saveGradesToFirestore(
            entriesToSave.map((e) => ({
              inquiryCode: e.inquiryCode,
              studentName: e.fullName,
              academicYearId: selectedYearId ?? 1,
              subjectId,
              subjectName: selectedSubject.name,
              examId: activeExam.id,
              examName: activeExam.name,
              score: e.score,
              status: e.status,
              notes: e.notes,
              updatedBy: admin.username,
            }))
          );
        } catch {
          // Backend REST already synced
        }
      }

      const reverted = !res.queued && (res.response?.revertedCount ?? 0) > 0;
      setFeedback({
        type: 'success',
        message: res.queued
          ? `تم حفظ ${entriesToSave.length} درجة محلياً وسيتم رفعها عند عودة الاتصال.`
          : targetStatus === 'ready'
            ? `تم اعتماد وحفظ ${entriesToSave.length} درجة وهي جاهزة للنشر.`
            : `تم حفظ ${entriesToSave.length} درجة كمسودة${reverted ? ' (تحولت النتائج المنشورة المعدلة لمسودة للمراجعة).' : '.'}`,
      });
      await loadScopeData();
      onChanged();
    } catch (err: any) {
      setFeedback({
        type: 'error',
        message: err?.message || 'تعذر حفظ الدرجات.',
      });
    } finally {
      setSaving(false);
    }
  };

  // Explicit Step: Publish / Withdraw
  const handleStatusChange = async (status: 'published' | 'withdrawn') => {
    if (!canPublish || !activeExam) return;
    if (counts.dirty > 0 && status === 'published') {
      setFeedback({
        type: 'info',
        message: 'يرجى حفظ أو اعتماد التعديلات الحالية أولاً قبل النشر للطلبة.',
      });
      return;
    }

    setSaving(true);
    setFeedback(null);
    try {
      const res = await apiFetch<{ updatedCount: number }>('/api/admin/grades/status', {
        method: 'POST',
        body: JSON.stringify({
          ...(selectedYearId ? { yearId: selectedYearId } : {}),
          classId,
          sectionId,
          subjectId,
          examId: activeExam.id,
          status,
        }),
      });

      if (status === 'published' && res.updatedCount > 0) {
        const scoredRows = batchRows.filter((r) => r.score !== null);
        void emitStudentGradeNotifications({
          actorName: admin.fullName,
          action: 'published',
          items: scoredRows.map((r) => ({
            studentNationalId: r.inquiryCode,
            studentName: r.fullName,
            subjectId,
            subjectName: selectedSubject?.name || 'المادة',
            examId: activeExam.id,
            examName: activeExam.name,
            score: r.score,
            status: 'published',
          })),
        });
      }

      setFeedback({
        type: 'success',
        message:
          status === 'published'
            ? `تم نشر ${res.updatedCount} درجة معتمدة للطلبة.`
            : `تم سحب نشر ${res.updatedCount} درجة للمراجعة.`,
      });
      await loadScopeData();
      onChanged();
    } catch (err: any) {
      setFeedback({
        type: 'error',
        message: err?.message || 'تعذر تحديث حالة النشر.',
      });
    } finally {
      setSaving(false);
    }
  };

  const noAssignments = allowedClasses.length === 0;
  if (noAssignments) {
    return (
      <div className="bg-white dark:bg-[#0D1E35] rounded-xl border border-slate-200 dark:border-slate-700 p-8 text-center">
        <GraduationCap className="w-8 h-8 text-slate-400 mx-auto mb-2" />
        <p className="text-sm font-bold text-[#0B1F3A] dark:text-slate-100">
          لا توجد صفوف أو مواد مسندة لحسابك حالياً
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-3" dir="rtl">
      {/* STEP 1: Work Type Selector + Excel Toggle (Uniform Equal-Size Grid) */}
      <section className="bg-white dark:bg-[#0D1E35] border border-slate-200 dark:border-slate-700/80 rounded-xl p-2.5 sm:p-3 space-y-2.5">
        <div className="grid grid-cols-3 gap-1.5">
          <button
            type="button"
            onClick={() => setWorkType('monthly')}
            className={`h-9 px-2 rounded-lg border text-[11.5px] font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer truncate ${
              workType === 'monthly'
                ? 'bg-[#0B1F3A] border-[#0B1F3A] text-white'
                : 'bg-slate-50 dark:bg-slate-800/70 border-slate-200 dark:border-slate-700 text-[#0B1F3A] dark:text-slate-200 hover:bg-slate-100'
            }`}
          >
            <CalendarDays className={`w-3.5 h-3.5 shrink-0 ${workType === 'monthly' ? 'text-[#E3B946]' : 'text-[#1E4E8C]'}`} />
            <span className="truncate">امتحان شهري</span>
          </button>

          <button
            type="button"
            onClick={() => setWorkType('term_effort')}
            className={`h-9 px-2 rounded-lg border text-[11.5px] font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer truncate ${
              workType === 'term_effort'
                ? 'bg-[#0B1F3A] border-[#0B1F3A] text-white'
                : 'bg-slate-50 dark:bg-slate-800/70 border-slate-200 dark:border-slate-700 text-[#0B1F3A] dark:text-slate-200 hover:bg-slate-100'
            }`}
          >
            <Calculator className={`w-3.5 h-3.5 shrink-0 ${workType === 'term_effort' ? 'text-[#E3B946]' : 'text-[#1E4E8C]'}`} />
            <span className="truncate">سعي فصلي</span>
          </button>

          <button
            type="button"
            onClick={onSwitchToExcel}
            className="h-9 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 hover:bg-slate-100 text-[#0B1F3A] dark:text-slate-200 text-[11.5px] font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer truncate"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 shrink-0 text-emerald-700 dark:text-emerald-400" />
            <span className="truncate">استيراد Excel</span>
          </button>
        </div>

        {/* Scope Filters */}
        <div
          className={`grid gap-2 ${
            workType === 'monthly'
              ? 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-5'
              : 'grid-cols-2 sm:grid-cols-4'
          }`}
        >
          <label className="space-y-1">
            <span className="block text-[10.5px] font-bold text-slate-500 dark:text-slate-400">
              الصف
            </span>
            <select
              value={classId}
              onChange={(e) => setClassId(Number(e.target.value))}
              className="w-full h-9 px-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-bold text-[#0B1F3A] dark:text-slate-100"
            >
              {allowedClasses.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>

          <label className="space-y-1">
            <span className="block text-[10.5px] font-bold text-slate-500 dark:text-slate-400">
              الشعبة
            </span>
            <select
              value={sectionId}
              onChange={(e) => setSectionId(Number(e.target.value))}
              className="w-full h-9 px-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-bold text-[#0B1F3A] dark:text-slate-100"
            >
              {allowedSections.map((s) => (
                <option key={s.id} value={s.id}>
                  شعبة {s.name}
                </option>
              ))}
            </select>
          </label>

          <label className="space-y-1">
            <span className="block text-[10.5px] font-bold text-slate-500 dark:text-slate-400">
              المادة
            </span>
            <select
              value={subjectId}
              onChange={(e) => setSubjectId(Number(e.target.value))}
              className="w-full h-9 px-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-bold text-[#0B1F3A] dark:text-slate-100"
            >
              {allowedSubjects.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.maxScore})
                </option>
              ))}
            </select>
          </label>

          <label className="space-y-1">
            <span className="block text-[10.5px] font-bold text-slate-500 dark:text-slate-400">
              الفصل
            </span>
            <select
              value={semester}
              onChange={(e) => setSemester(e.target.value as DailyEvalSemester)}
              className="w-full h-9 px-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-bold text-[#0B1F3A] dark:text-slate-100"
            >
              <option value="sem1">{DAILY_EVAL_SEMESTER_LABELS.sem1}</option>
              <option value="sem2">{DAILY_EVAL_SEMESTER_LABELS.sem2}</option>
            </select>
          </label>

          {workType === 'monthly' && (
            <label className="space-y-1 col-span-2 sm:col-span-1">
              <span className="block text-[10.5px] font-bold text-slate-500 dark:text-slate-400">
                الشهر
              </span>
              <select
                value={month}
                onChange={(e) => setMonth(e.target.value as DailyEvalMonth)}
                className="w-full h-9 px-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-bold text-[#0B1F3A] dark:text-slate-100"
              >
                <option value="m1">{DAILY_EVAL_MONTH_LABELS.m1}</option>
                <option value="m2">{DAILY_EVAL_MONTH_LABELS.m2}</option>
              </select>
            </label>
          )}
        </div>

        {/* STEP 2: Calculation Method (2 Equal-Width Fixed-Height Buttons) */}
        <div className="pt-2 border-t border-slate-100 dark:border-slate-800 grid grid-cols-2 gap-1.5">
          {workType === 'monthly' ? (
            <>
              <button
                type="button"
                onClick={() => handleSelectMonthlyMode('exam_only')}
                className={`h-9 px-2.5 rounded-lg border text-[11.5px] font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-colors truncate ${
                  monthlyMode === 'exam_only'
                    ? 'bg-[#1E4E8C] border-[#1E4E8C] text-white'
                    : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50'
                }`}
              >
                <Edit3 className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">درجة الامتحان فقط</span>
              </button>
              <button
                type="button"
                onClick={() => handleSelectMonthlyMode('average_with_daily')}
                className={`h-9 px-2.5 rounded-lg border text-[11.5px] font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-colors truncate ${
                  monthlyMode === 'average_with_daily'
                    ? 'bg-[#1E4E8C] border-[#1E4E8C] text-white'
                    : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50'
                }`}
              >
                <ClipboardCheck className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">الامتحان + التقييم اليومي</span>
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => handleSelectEffortMode('manual')}
                className={`h-9 px-2.5 rounded-lg border text-[11.5px] font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-colors truncate ${
                  effortMode === 'manual'
                    ? 'bg-[#1E4E8C] border-[#1E4E8C] text-white'
                    : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50'
                }`}
              >
                <Edit3 className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">إدخال يدوي</span>
              </button>
              <button
                type="button"
                onClick={() => handleSelectEffortMode('auto_effort')}
                className={`h-9 px-2.5 rounded-lg border text-[11.5px] font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-colors truncate ${
                  effortMode === 'auto_effort'
                    ? 'bg-[#1E4E8C] border-[#1E4E8C] text-white'
                    : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50'
                }`}
              >
                <Calculator className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">احتساب تلقائي</span>
              </button>
            </>
          )}
        </div>
      </section>

      {/* Missing Exam / Daily Sheet Alerts */}
      {!activeExam && (
        <div className="rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 px-3 py-2 flex items-center gap-2 text-xs font-bold text-amber-800 dark:text-amber-200">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>الامتحان المطلوب غير معرف في الهيكل الدراسي لهذا العام.</span>
        </div>
      )}

      {activeExam &&
        workType === 'monthly' &&
        monthlyMode === 'average_with_daily' &&
        !matchedDailySheet && (
          <div className="rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 px-3 py-2 flex items-center gap-2 text-xs font-bold text-amber-800 dark:text-amber-200">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>لا يوجد كشف تقييم يومي لهذا الشهر؛ لن تُحتسب درجة التقييم صفراً.</span>
          </div>
        )}

      {/* Status Summary Strip (4 Uniform Equal-Height Cards) */}
      <div className="grid grid-cols-4 gap-1.5">
        <div className="bg-white dark:bg-[#0D1E35] border border-slate-200 dark:border-slate-700/80 rounded-xl px-2 py-2 text-center">
          <p className="text-[10px] font-bold text-slate-500 dark:text-slate-400 truncate">
            الطلبة
          </p>
          <p className="text-sm sm:text-base font-extrabold text-[#0B1F3A] dark:text-white tabular-nums">
            {counts.total}
          </p>
        </div>
        <div className="bg-white dark:bg-[#0D1E35] border border-amber-200/80 dark:border-amber-800/60 rounded-xl px-2 py-2 text-center">
          <p className="text-[10px] font-bold text-amber-700 dark:text-amber-300 truncate">
            مسودة
          </p>
          <p className="text-sm sm:text-base font-extrabold text-amber-800 dark:text-amber-200 tabular-nums">
            {counts.draft}
          </p>
        </div>
        <div className="bg-white dark:bg-[#0D1E35] border border-blue-200/80 dark:border-blue-800/60 rounded-xl px-2 py-2 text-center">
          <p className="text-[10px] font-bold text-[#1E4E8C] dark:text-blue-300 truncate">
            محفوظة
          </p>
          <p className="text-sm sm:text-base font-extrabold text-[#1E4E8C] dark:text-blue-200 tabular-nums">
            {counts.saved}
          </p>
        </div>
        <div className="bg-white dark:bg-[#0D1E35] border border-emerald-200/80 dark:border-emerald-800/60 rounded-xl px-2 py-2 text-center">
          <p className="text-[10px] font-bold text-emerald-700 dark:text-emerald-300 truncate">
            منشورة
          </p>
          <p className="text-sm sm:text-base font-extrabold text-emerald-800 dark:text-emerald-200 tabular-nums">
            {counts.published}
          </p>
        </div>
      </div>

      {/* Warning if any published score needs re-review after source changed */}
      {counts.needsReview > 0 && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 dark:bg-amber-950/35 px-3 py-2 flex items-center gap-2 text-xs font-bold text-amber-900 dark:text-amber-200">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>
            يوجد {counts.needsReview} طالب بنتيجة منشورة تغيّر مصدرها — اضغط «احتساب ومراجعة» ثم «حفظ» و«نشر» للتحديث.
          </span>
        </div>
      )}

      {/* Feedback Banner */}
      {feedback && (
        <div
          role={feedback.type === 'error' ? 'alert' : 'status'}
          className={`rounded-xl border px-3 py-2 flex items-center gap-2 text-xs font-bold ${
            feedback.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800 dark:bg-emerald-950/40 dark:border-emerald-800 dark:text-emerald-200'
              : feedback.type === 'error'
                ? 'bg-rose-50 border-rose-200 text-rose-800 dark:bg-rose-950/40 dark:border-rose-800 dark:text-rose-200'
                : 'bg-blue-50 border-blue-200 text-blue-800 dark:bg-blue-950/40 dark:border-blue-800 dark:text-blue-200'
          }`}
        >
          {feedback.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0" />
          )}
          <span>{feedback.message}</span>
        </div>
      )}

      {/* STEP 3: Uniform Action Bar (Fixed-height Equal-Width Buttons) */}
      <section className="bg-white dark:bg-[#0D1E35] border border-slate-200 dark:border-slate-700/80 rounded-xl p-2.5 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="relative flex-1 min-w-[180px]">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="بحث باسم الطالب..."
              className="w-full h-9 pr-8 pl-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-medium text-[#0B1F3A] dark:text-slate-100"
            />
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <span className="h-9 px-2.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-[11px] font-bold text-[#0B1F3A] dark:text-slate-200 flex items-center truncate max-w-[190px]">
              {activeExam?.name || 'غير محدد'}
            </span>
            <button
              type="button"
              onClick={() => void loadScopeData()}
              disabled={loading || saving}
              aria-label="تحديث البيانات"
              className="h-9 w-9 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 text-[#0B1F3A] dark:text-slate-200 flex items-center justify-center cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {/* Unified Workflow Action Buttons */}
        <div
          className={`grid gap-1.5 ${
            canPublish
              ? counts.published > 0
                ? 'grid-cols-2 sm:grid-cols-5'
                : 'grid-cols-2 sm:grid-cols-4'
              : 'grid-cols-2 sm:grid-cols-3'
          }`}
        >
          <button
            type="button"
            disabled={
              !canEdit ||
              saving ||
              loading ||
              !activeExam ||
              (workType === 'monthly' && monthlyMode === 'exam_only') ||
              (workType === 'term_effort' && effortMode === 'manual')
            }
            onClick={handleCalculatePreview}
            className="h-9 px-2 rounded-lg border border-[#1E4E8C]/30 bg-blue-50 dark:bg-blue-950/40 hover:bg-blue-100 text-[#1E4E8C] dark:text-blue-200 text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed truncate"
          >
            <Calculator className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">احتساب ومراجعة</span>
          </button>

          <button
            type="button"
            disabled={!canEdit || saving || loading || !activeExam}
            onClick={() => void handlePersistGrades('draft')}
            className="h-9 px-2 rounded-lg bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed truncate"
          >
            <Save className="w-3.5 h-3.5 shrink-0 text-[#E3B946]" />
            <span className="truncate">حفظ كمسودة</span>
          </button>

          <button
            type="button"
            disabled={!canEdit || saving || loading || !activeExam}
            onClick={() => void handlePersistGrades('ready')}
            className="h-9 px-2 rounded-lg bg-[#1E4E8C] hover:bg-[#163B6A] text-white text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed truncate"
          >
            <ShieldCheck className="w-3.5 h-3.5 shrink-0 text-[#E3B946]" />
            <span className="truncate">اعتماد وحفظ</span>
          </button>

          {canPublish && (
            <button
              type="button"
              disabled={saving || loading || !activeExam || counts.total === 0}
              onClick={() => void handleStatusChange('published')}
              className="h-9 px-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed truncate"
            >
              <Send className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">نشر للطلبة</span>
            </button>
          )}

          {canPublish && counts.published > 0 && (
            <button
              type="button"
              disabled={saving || loading || !activeExam}
              onClick={() => void handleStatusChange('withdrawn')}
              className="h-9 px-2 rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed truncate col-span-2 sm:col-span-1"
            >
              <EyeOff className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">سحب النشر</span>
            </button>
          )}
        </div>
      </section>

      {/* Students Table — Clean, Adaptive Columns Strictly Matching Active Mode */}
      <div className="bg-white dark:bg-[#0D1E35] border border-slate-200 dark:border-slate-700/80 rounded-xl overflow-hidden">
        {loading ? (
          <div className="p-8 text-center text-xs font-bold text-slate-500">
            جاري تحميل قائمة الطلبة والدرجات...
          </div>
        ) : filteredViewRows.length === 0 ? (
          <div className="p-8 text-center text-xs font-bold text-slate-500">
            لا توجد سجلات طلبة مطابقة لهذا النطاق.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-right border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 dark:bg-slate-900/70 border-b border-slate-200 dark:border-slate-700 text-[11px] font-extrabold text-slate-600 dark:text-slate-300">
                  <th className="py-2.5 px-2 w-8 text-center">#</th>
                  <th className="py-2.5 px-2.5 min-w-[140px]">اسم الطالب</th>

                  {workType === 'monthly' && monthlyMode === 'exam_only' && (
                    <>
                      <th className="py-2.5 px-2 w-24 text-center">درجة الامتحان</th>
                      <th className="py-2.5 px-2 w-24 text-center">الحالة</th>
                      <th className="py-2.5 px-2 hidden sm:table-cell">ملاحظة</th>
                    </>
                  )}

                  {workType === 'monthly' && monthlyMode === 'average_with_daily' && (
                    <>
                      <th className="py-2.5 px-2 w-24 text-center">درجة الامتحان</th>
                      <th className="py-2.5 px-2 w-24 text-center">التقييم اليومي</th>
                      <th className="py-2.5 px-2 w-24 text-center">النهائية</th>
                      <th className="py-2.5 px-2 w-24 text-center">الحالة</th>
                    </>
                  )}

                  {workType === 'term_effort' && effortMode === 'manual' && (
                    <>
                      <th className="py-2.5 px-2 w-24 text-center">درجة السعي</th>
                      <th className="py-2.5 px-2 w-24 text-center">الحالة</th>
                      <th className="py-2.5 px-2 hidden sm:table-cell">ملاحظة</th>
                    </>
                  )}

                  {workType === 'term_effort' && effortMode === 'auto_effort' && (
                    <>
                      <th className="py-2.5 px-2 w-20 text-center">الشهر الأول</th>
                      <th className="py-2.5 px-2 w-20 text-center">الشهر الثاني</th>
                      <th className="py-2.5 px-2 w-24 text-center">السعي المحسوب</th>
                      <th className="py-2.5 px-2 w-24 text-center">الحالة</th>
                    </>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filteredViewRows.map((v, idx) => {
                  const statusMeta = getTeacherGradeStatusDisplay(
                    v.row.gradeId && v.row.score !== null ? v.row.status : null
                  );
                  return (
                    <tr
                      key={v.row.studentId}
                      className={`hover:bg-slate-50/80 dark:hover:bg-slate-800/30 ${
                        v.edit.dirty
                          ? 'bg-blue-50/40 dark:bg-blue-950/20'
                          : v.needsReview
                            ? 'bg-amber-50/45 dark:bg-amber-950/15'
                            : ''
                      }`}
                    >
                      <td className="py-1.5 px-2 text-center font-mono text-[11px] text-slate-400">
                        {idx + 1}
                      </td>
                      <td
                        className="py-1.5 px-2.5 font-bold text-[#0B1F3A] dark:text-slate-100"
                        title={v.row.inquiryCode}
                      >
                        <span className="line-clamp-1">{v.row.fullName}</span>
                      </td>

                      {/* Monthly: Exam Only */}
                      {workType === 'monthly' && monthlyMode === 'exam_only' && (
                        <>
                          <td className="py-1.5 px-2 text-center">
                            <input
                              type="text"
                              inputMode="decimal"
                              dir="ltr"
                              placeholder="—"
                              disabled={!canEdit}
                              value={v.edit.rawInput}
                              onChange={(e) =>
                                patchEdit(v.row.studentId, {
                                  rawInput: e.target.value,
                                  calcAppliedLocally: false,
                                })
                              }
                              className={`w-16 h-8 px-1 text-center text-xs font-extrabold rounded-lg border tabular-nums bg-white dark:bg-slate-900 ${
                                !v.scoreCheck.valid
                                  ? 'border-rose-500 text-rose-700'
                                  : 'border-slate-300 dark:border-slate-700 focus:border-[#1E4E8C]'
                              }`}
                            />
                          </td>
                          <td className="py-1.5 px-2 text-center">
                            <span
                              className={`inline-flex items-center justify-center min-w-[62px] px-1.5 py-0.5 rounded-md border text-[10px] font-bold ${getStatusPillClass(
                                statusMeta.key
                              )}`}
                            >
                              {v.edit.dirty ? 'غير محفوظ' : v.needsReview ? 'تحتاج مراجعة' : statusMeta.label}
                            </span>
                          </td>
                          <td className="py-1.5 px-2 hidden sm:table-cell">
                            <input
                              type="text"
                              disabled={!canEdit}
                              value={v.edit.cleanNotes}
                              placeholder="—"
                              onChange={(e) =>
                                patchEdit(v.row.studentId, { cleanNotes: e.target.value })
                              }
                              className="w-full h-8 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px]"
                            />
                          </td>
                        </>
                      )}

                      {/* Monthly: Exam + Daily Evaluation */}
                      {workType === 'monthly' && monthlyMode === 'average_with_daily' && (
                        <>
                          <td className="py-1.5 px-2 text-center">
                            <input
                              type="text"
                              inputMode="decimal"
                              dir="ltr"
                              placeholder="—"
                              disabled={!canEdit}
                              value={v.edit.rawInput}
                              onChange={(e) =>
                                patchEdit(v.row.studentId, {
                                  rawInput: e.target.value,
                                  calcAppliedLocally: false,
                                })
                              }
                              className={`w-16 h-8 px-1 text-center text-xs font-extrabold rounded-lg border tabular-nums bg-white dark:bg-slate-900 ${
                                !v.scoreCheck.valid
                                  ? 'border-rose-500 text-rose-700'
                                  : 'border-slate-300 dark:border-slate-700 focus:border-[#1E4E8C]'
                              }`}
                            />
                          </td>
                          <td className="py-1.5 px-2 text-center font-mono text-[11.5px] font-bold text-slate-700 dark:text-slate-200">
                            {v.dailyScaled === null ? (
                              <span className="text-slate-400">—</span>
                            ) : (
                              fmtNum(v.dailyScaled)
                            )}
                          </td>
                          <td className="py-1.5 px-2 text-center">
                            {v.computedAvg === null ? (
                              <span className="font-mono text-slate-400">
                                {v.parsedRaw !== null ? fmtNum(v.parsedRaw) : '—'}
                              </span>
                            ) : (
                              <span className="inline-flex items-center justify-center min-w-[42px] h-7 px-2 rounded-lg bg-[#0B1F3A] text-[#E3B946] font-mono text-xs font-extrabold">
                                {fmtNum(v.computedAvg)}
                              </span>
                            )}
                          </td>
                          <td className="py-1.5 px-2 text-center">
                            <span
                              className={`inline-flex items-center justify-center min-w-[62px] px-1.5 py-0.5 rounded-md border text-[10px] font-bold ${getStatusPillClass(
                                v.needsReview ? 'draft' : statusMeta.key
                              )}`}
                            >
                              {v.edit.dirty
                                ? 'غير محفوظ'
                                : v.needsReview
                                  ? 'تحتاج مراجعة'
                                  : v.alreadySynced
                                    ? statusMeta.label
                                    : statusMeta.label}
                            </span>
                          </td>
                        </>
                      )}

                      {/* Term Effort: Manual */}
                      {workType === 'term_effort' && effortMode === 'manual' && (
                        <>
                          <td className="py-1.5 px-2 text-center">
                            <input
                              type="text"
                              inputMode="decimal"
                              dir="ltr"
                              placeholder="—"
                              disabled={!canEdit}
                              value={v.edit.rawInput}
                              onChange={(e) =>
                                patchEdit(v.row.studentId, {
                                  rawInput: e.target.value,
                                  calcAppliedLocally: false,
                                })
                              }
                              className={`w-16 h-8 px-1 text-center text-xs font-extrabold rounded-lg border tabular-nums bg-white dark:bg-slate-900 ${
                                !v.scoreCheck.valid
                                  ? 'border-rose-500 text-rose-700'
                                  : 'border-slate-300 dark:border-slate-700 focus:border-[#1E4E8C]'
                              }`}
                            />
                          </td>
                          <td className="py-1.5 px-2 text-center">
                            <span
                              className={`inline-flex items-center justify-center min-w-[62px] px-1.5 py-0.5 rounded-md border text-[10px] font-bold ${getStatusPillClass(
                                statusMeta.key
                              )}`}
                            >
                              {v.edit.dirty ? 'غير محفوظ' : statusMeta.label}
                            </span>
                          </td>
                          <td className="py-1.5 px-2 hidden sm:table-cell">
                            <input
                              type="text"
                              disabled={!canEdit}
                              value={v.edit.cleanNotes}
                              placeholder="—"
                              onChange={(e) =>
                                patchEdit(v.row.studentId, { cleanNotes: e.target.value })
                              }
                              className="w-full h-8 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px]"
                            />
                          </td>
                        </>
                      )}

                      {/* Term Effort: Auto from Approved M1 + M2 */}
                      {workType === 'term_effort' && effortMode === 'auto_effort' && (
                        <>
                          <td className="py-1.5 px-2 text-center font-mono text-[11.5px]">
                            {v.effortCalc?.m1ApprovedScore !== null &&
                            v.effortCalc?.m1ApprovedScore !== undefined ? (
                              <span className="font-bold text-slate-800 dark:text-slate-100">
                                {fmtNum(v.effortCalc.m1ApprovedScore)}
                              </span>
                            ) : v.m1Row?.score !== null && v.m1Row?.score !== undefined ? (
                              <span
                                title="مسودة غير معتمدة"
                                className="text-amber-600 dark:text-amber-400 font-bold"
                              >
                                {fmtNum(v.m1Row.score)}*
                              </span>
                            ) : (
                              <span className="text-slate-400">—</span>
                            )}
                          </td>
                          <td className="py-1.5 px-2 text-center font-mono text-[11.5px]">
                            {v.effortCalc?.m2ApprovedScore !== null &&
                            v.effortCalc?.m2ApprovedScore !== undefined ? (
                              <span className="font-bold text-slate-800 dark:text-slate-100">
                                {fmtNum(v.effortCalc.m2ApprovedScore)}
                              </span>
                            ) : v.m2Row?.score !== null && v.m2Row?.score !== undefined ? (
                              <span
                                title="مسودة غير معتمدة"
                                className="text-amber-600 dark:text-amber-400 font-bold"
                              >
                                {fmtNum(v.m2Row.score)}*
                              </span>
                            ) : (
                              <span className="text-slate-400">—</span>
                            )}
                          </td>
                          <td className="py-1.5 px-2 text-center">
                            {v.effortCalc?.computedScore !== null &&
                            v.effortCalc?.computedScore !== undefined ? (
                              <span className="inline-flex items-center justify-center min-w-[42px] h-7 px-2 rounded-lg bg-[#0B1F3A] text-[#E3B946] font-mono text-xs font-extrabold">
                                {fmtNum(v.effortCalc.computedScore)}
                              </span>
                            ) : (
                              <span className="font-mono text-slate-400">—</span>
                            )}
                          </td>
                          <td className="py-1.5 px-2 text-center">
                            <span
                              className={`inline-flex items-center justify-center min-w-[62px] px-1.5 py-0.5 rounded-md border text-[10px] font-bold ${getStatusPillClass(
                                v.needsReview
                                  ? 'draft'
                                  : v.effortCalc?.hasUnapprovedSource
                                    ? 'draft'
                                    : statusMeta.key
                              )}`}
                            >
                              {v.edit.dirty
                                ? 'غير محفوظ'
                                : v.needsReview
                                  ? 'تحتاج مراجعة'
                                  : v.effortCalc?.hasUnapprovedSource
                                    ? 'بانتظار اعتماد'
                                    : statusMeta.label}
                            </span>
                          </td>
                        </>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
