import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Calculator,
  CalendarDays,
  CheckCircle2,
  ClipboardCheck,
  CloudOff,
  Edit3,
  EyeOff,
  FileSpreadsheet,
  GraduationCap,
  Loader2,
  RefreshCw,
  Save,
  Search,
  Send,
} from 'lucide-react';
import { ActionMenu } from '../ui/ActionMenu.tsx';
import type {
  AdminUser,
  DailyEvalMonth,
  DailyEvalSemester,
  DailyEvaluationSheet,
  DailyStudentEvaluationEntry,
  Exam,
  GradeStatus,
  PublishedGradeNotificationItem,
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
import {
  isSubjectExcludedForClass,
  roundIraqiHalfUp,
  sortStudentsAlphabetically,
  validateScoreInput,
} from '../../lib/gradeRules.ts';
import { emitStudentGradeNotifications } from '../../lib/notificationsService.ts';
import { saveWithOfflineFallback } from '../../lib/offlineSync.ts';
import {
  buildAdvisoryGradeWarning,
  buildEffortCalcNotes,
  buildMonthlyMergedNotes,
  canEditMonthlyMergedFinalScore,
  checkMonthlyNeedsReview,
  computeMergedMonthlyAverage,
  computeTermEffortRow,
  findMatchingMonthlyExam,
  findMatchingTermEffortExam,
  getTeacherGradeStatusDisplay,
  parseGradeCalcMeta,
  resolveRawMonthlyExamScore,
  scaleDailyPercentageToMax,
  stripCalcMetaFromNotes,
  type AdvisoryGradeWarning,
  type MonthlyCalcMode,
  type TeacherWorkType,
} from '../../lib/monthlyScoreCalcRules.ts';
import {
  buildGradesSheetCacheKey,
  loadOfflineScopedData,
  saveOfflineScopedData,
} from '../../lib/offlineCache.ts';
import {
  buildLocalDraftKey,
  clearLocalDraftEntries,
  clearLocalDraftEntryIfMatches,
  clearLocalDraftKey,
  computeCommittedGradeCounts,
  flushLocalDraftSnapshot,
  readLocalDraftMap,
  rehydrateLocalDraftMapFromIndexedDB,
  writeLocalDraftBatch,
  writeLocalDraftEntry,
  type StoredDraftRecord,
} from '../../lib/silentLocalDrafts.ts';
import { saveGradesBatchToFirestore } from '../../lib/firestoreStore.ts';
import { useUnsavedDraftProtection } from '../../lib/useUnsavedDraftProtection.ts';
import { PendingDraftBanner } from './PendingDraftBanner.tsx';

interface BatchGradeRow {
  studentId: number;
  fullName: string;
  inquiryCode: string;
  sectionName: string;
  gradeId?: number | null;
  score: number | null;
  status: GradeStatus;
  notes: string;
  updatedBy: string | null;
  updatedAt: string | null;
}

interface EditableRowState {
  rawInput: string;
  finalInput: string;
  cleanNotes: string;
  dirty: boolean;
  pendingCalculatedScore: number | null;
  calcAppliedLocally: boolean;
}

type AutoSaveVisualState = 'idle' | 'pending' | 'saving' | 'saved' | 'offline' | 'error';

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
  onChanged: (opts?: { silent?: boolean }) => void;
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

function hasRecordedScore(row: Pick<BatchGradeRow, 'score'> | null | undefined): boolean {
  return Boolean(row && row.score !== null && row.score !== undefined && Number.isFinite(Number(row.score)));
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

  const [workType, setWorkType] = useState<TeacherWorkType>('monthly');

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

  const [monthlyMode, setMonthlyMode] = useState<MonthlyCalcMode>('exam_only');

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
  const activeExamId = activeExam?.id ?? 0;
  const effortExamId = effortExam?.id ?? 0;
  const m1ExamId = m1Exam?.id ?? 0;
  const m2ExamId = m2Exam?.id ?? 0;
  const activeExamName = activeExam?.name ?? '';
  const selectedSubjectName = selectedSubject?.name ?? '';
  const selectedSubjectMaxScore = selectedSubject?.maxScore ?? 100;
  const modeStorageKey = `${selectedYearId ?? 'curr'}_${classId}_${sectionId}_${subjectId}_${activeExamId || 'none'}_${workType}`;
  const draftStorageKey = useMemo(
    () =>
      activeExamId && classId && sectionId && subjectId
        ? buildLocalDraftKey({
            kind: 'teacher_grades',
            owner: admin.username,
            yearId: selectedYearId,
            classId,
            sectionId,
            subjectId,
            examId: activeExamId,
            extra: workType,
          })
        : '',
    [activeExamId, admin.username, classId, sectionId, selectedYearId, subjectId, workType]
  );
  const sheetCacheKey = useMemo(
    () =>
      activeExamId && classId && sectionId && subjectId
        ? buildGradesSheetCacheKey({
            yearId: selectedYearId,
            classId,
            sectionId,
            subjectId,
            examId: activeExamId,
          })
        : '',
    [activeExamId, classId, sectionId, selectedYearId, subjectId]
  );

  // Loaded data
  const [dailySheets, setDailySheets] = useState<DailyEvaluationSheet[]>([]);
  const [dailyEntries, setDailyEntries] = useState<DailyStudentEvaluationEntry[]>([]);
  const [batchRows, setBatchRows] = useState<BatchGradeRow[]>([]);
  const [m1Rows, setM1Rows] = useState<BatchGradeRow[]>([]);
  const [m2Rows, setM2Rows] = useState<BatchGradeRow[]>([]);
  const [linkedEffortRows, setLinkedEffortRows] = useState<BatchGradeRow[]>([]);
  const [maxScore, setMaxScore] = useState<number>(100);
  const [edits, setEdits] = useState<Record<number, EditableRowState>>({});
  const [loading, setLoading] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [autoSaveState, setAutoSaveState] = useState<AutoSaveVisualState>('idle');
  const [autoSaveMessage, setAutoSaveMessage] = useState<string>('');
  const [feedback, setFeedback] = useState<{
    type: 'success' | 'error' | 'warning' | 'info';
    message: string;
  } | null>(null);

  const [restoredFromStorage, setRestoredFromStorage] = useState(false);

  const activeReqRef = useRef('');
  const loadedScopeKeyRef = useRef('');
  const isSavingRef = useRef(false);
  const editsRef = useRef<Record<number, EditableRowState>>({});
  const batchRowsRef = useRef<BatchGradeRow[]>([]);
  const draftStorageKeyRef = useRef('');
  const savedEditSnapshotRef = useRef<
    Record<number, { rawInput: string; finalInput: string; cleanNotes: string }>
  >({});

  useEffect(() => {
    editsRef.current = edits;
  }, [edits]);
  useEffect(() => {
    batchRowsRef.current = batchRows;
  }, [batchRows]);
  useEffect(() => {
    draftStorageKeyRef.current = draftStorageKey;
  }, [draftStorageKey]);

  // Subscribe to staff daily evaluations (reuse existing data)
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

  // Load batch scores for active exam AND linked semester exams (silent when already displaying this scope!)
  const loadScopeData = useCallback(
    async (opts?: { forceSpinner?: boolean }) => {
      if (!classId || !sectionId || !subjectId || !activeExamId) {
        setBatchRows([]);
        setM1Rows([]);
        setM2Rows([]);
        setLinkedEffortRows([]);
        setEdits({});
        loadedScopeKeyRef.current = '';
        return;
      }

      const scopeKey = `${selectedYearId ?? 'curr'}_${classId}_${sectionId}_${subjectId}_${workType}_${activeExamId}`;
      const isSameScope = loadedScopeKeyRef.current === scopeKey;
      const reqKey = `${scopeKey}_${Date.now()}`;
      activeReqRef.current = reqKey;

      type TeacherDraftPayload = {
        rawInput: string;
        finalInput?: string;
        cleanNotes: string;
        pendingCalculatedScore?: number | null;
        calcAppliedLocally?: boolean;
      };

      const mergeDraftRecordsOntoEdits = (
        baseEdits: Record<number, EditableRowState>,
        storedDrafts: Record<string, StoredDraftRecord<TeacherDraftPayload>>,
        snapshotMap: Record<number, { rawInput: string; finalInput: string; cleanNotes: string }>
      ): { merged: Record<number, EditableRowState>; restoredCount: number } => {
        const merged: Record<number, EditableRowState> = { ...baseEdits };
        let restoredCount = 0;
        for (const [sidStr, rec] of Object.entries(storedDrafts)) {
          const sid = Number(sidStr);
          if (!Number.isFinite(sid)) continue;
          const prevBase = merged[sid] ?? {
            rawInput: '',
            finalInput: '',
            cleanNotes: '',
            dirty: false,
            pendingCalculatedScore: null,
            calcAppliedLocally: false,
          };
          const nextRaw = String(rec.value.rawInput ?? prevBase.rawInput);
          const nextFinal =
            rec.value.finalInput !== undefined
              ? String(rec.value.finalInput)
              : prevBase.finalInput;
          const nextNotes = String(rec.value.cleanNotes ?? prevBase.cleanNotes);
          const calcApplied = Boolean(rec.value.calcAppliedLocally);
          const snap = snapshotMap[sid];
          const matchesSnap =
            !calcApplied &&
            Boolean(snap) &&
            nextRaw === snap.rawInput &&
            nextFinal === snap.finalInput &&
            nextNotes === snap.cleanNotes;
          if (matchesSnap) continue;
          merged[sid] = {
            rawInput: nextRaw,
            finalInput: nextFinal,
            cleanNotes: nextNotes,
            pendingCalculatedScore: rec.value.pendingCalculatedScore ?? null,
            calcAppliedLocally: calcApplied,
            dirty: true,
          };
          restoredCount += 1;
        }
        return { merged, restoredCount };
      };

      const applyLocalDraftsOntoEdits = (
        baseEdits: Record<number, EditableRowState>,
        targetDraftKey: string,
        snapshotMap: Record<number, { rawInput: string; finalInput: string; cleanNotes: string }>
      ): { merged: Record<number, EditableRowState>; restoredCount: number } => {
        const storedDrafts = readLocalDraftMap<TeacherDraftPayload>(targetDraftKey);
        return mergeDraftRecordsOntoEdits(baseEdits, storedDrafts, snapshotMap);
      };

      const triggerIndexedDbDraftRehydrate = (
        baseEdits: Record<number, EditableRowState>,
        targetDraftKey: string,
        snapshotMap: Record<number, { rawInput: string; finalInput: string; cleanNotes: string }>
      ) => {
        if (!targetDraftKey) return;
        void rehydrateLocalDraftMapFromIndexedDB<TeacherDraftPayload>(targetDraftKey).then(
          (idbDrafts) => {
            if (activeReqRef.current !== reqKey || Object.keys(idbDrafts).length === 0) return;
            const { merged: idbMerged, restoredCount: idbCount } = mergeDraftRecordsOntoEdits(
              baseEdits,
              idbDrafts,
              snapshotMap
            );
            if (idbCount > 0) {
              setEdits((prev) => {
                const combined = { ...prev };
                for (const [sidStr, entry] of Object.entries(idbMerged)) {
                  const sid = Number(sidStr);
                  if (entry.dirty && !prev[sid]?.dirty) {
                    combined[sid] = entry;
                  }
                }
                return combined;
              });
              setRestoredFromStorage(true);
              setAutoSaveState('offline');
              setAutoSaveMessage(`تمت استعادة ${idbCount} تعديل من المسودة المحلية`);
            }
          }
        );
      };

      // Hydrate immediately from local cache when entering a new scope (prevents blank spinner flash)
      const cached =
        !isSameScope && sheetCacheKey
          ? loadOfflineScopedData<{ maxScore: number; rows: BatchGradeRow[] }>(sheetCacheKey)
          : null;

      if (cached && !isSameScope && Array.isArray(cached.rows) && cached.rows.length > 0) {
        const sortedCached = sortStudentsAlphabetically(cached.rows);
        setMaxScore(cached.maxScore || selectedSubjectMaxScore || 100);
        setBatchRows(sortedCached);
        const baseCachedEdits: Record<number, EditableRowState> = {};
        const cachedSnapshot: Record<number, { rawInput: string; finalInput: string; cleanNotes: string }> = {};
        for (const r of sortedCached) {
          const rawVal =
            workType === 'monthly' ? resolveRawMonthlyExamScore(r.score, r.notes) : r.score;
          const metaCached = parseGradeCalcMeta(r.notes);
          const initialFinal =
            workType === 'monthly' &&
            metaCached.monthlyMode === 'average_with_daily' &&
            r.score !== null &&
            r.score !== undefined
              ? String(r.score)
              : '';
          const rawStr = rawVal === null || rawVal === undefined ? '' : String(rawVal);
          const cleanStr = stripCalcMetaFromNotes(r.notes);
          cachedSnapshot[r.studentId] = { rawInput: rawStr, finalInput: initialFinal, cleanNotes: cleanStr };
          baseCachedEdits[r.studentId] = {
            rawInput: rawStr,
            finalInput: initialFinal,
            cleanNotes: cleanStr,
            dirty: false,
            pendingCalculatedScore: null,
            calcAppliedLocally: false,
          };
        }
        savedEditSnapshotRef.current = cachedSnapshot;
        const { merged, restoredCount: cachedRestored } = applyLocalDraftsOntoEdits(
          baseCachedEdits,
          draftStorageKey,
          cachedSnapshot
        );
        setEdits(merged);
        setRestoredFromStorage(cachedRestored > 0);
        loadedScopeKeyRef.current = scopeKey;
        setLoading(false);
      } else if ((!isSameScope || opts?.forceSpinner) && batchRowsRef.current.length === 0) {
        setLoading(true);
      } else if (opts?.forceSpinner) {
        setLoading(true);
      }

      if (!isSameScope) {
        setFeedback(null);
      }

      try {
        const yearQs = selectedYearId ? `&yearId=${selectedYearId}` : '';
        const baseQs = `classId=${classId}&sectionId=${sectionId}&subjectId=${subjectId}${yearQs}`;

        const fetchBatch = (eid: number) =>
          apiFetch<{
            subject: { id: number; name: string; maxScore: number };
            rows: BatchGradeRow[];
          }>(`/api/admin/grades/batch?${baseQs}&examId=${eid}`);

        if (workType === 'monthly') {
          const [data, effortRes, m1Res, m2Res] = await Promise.all([
            fetchBatch(activeExamId),
            effortExamId ? fetchBatch(effortExamId) : Promise.resolve(null),
            m1ExamId && m1ExamId !== activeExamId ? fetchBatch(m1ExamId) : Promise.resolve(null),
            m2ExamId && m2ExamId !== activeExamId ? fetchBatch(m2ExamId) : Promise.resolve(null),
          ]);
          if (activeReqRef.current !== reqKey) return;
          const sorted = sortStudentsAlphabetically(data.rows || []);
          const resolvedMax = data.subject?.maxScore || selectedSubjectMaxScore || 100;
          setMaxScore(resolvedMax);
          setBatchRows(sorted);
          setLinkedEffortRows(effortRes?.rows || []);
          setM1Rows(month === 'm1' ? sorted : m1Res?.rows || []);
          setM2Rows(month === 'm2' ? sorted : m2Res?.rows || []);

          if (sheetCacheKey) {
            saveOfflineScopedData(sheetCacheKey, { maxScore: resolvedMax, rows: sorted });
          }

          if (!isSameScope) {
            const storedChoice = readStoredMode<MonthlyCalcMode>(modeStorageKey);
            const hasMergedMeta = sorted.some(
              (r) => parseGradeCalcMeta(r.notes).monthlyMode === 'average_with_daily'
            );
            if (storedChoice === 'exam_only' || storedChoice === 'average_with_daily') {
              setMonthlyMode(storedChoice);
            } else {
              setMonthlyMode(hasMergedMeta ? 'average_with_daily' : 'exam_only');
            }
          }

          const nextEdits: Record<number, EditableRowState> = {};
          const nextSnapshot: Record<number, { rawInput: string; finalInput: string; cleanNotes: string }> = {};
          for (const r of sorted) {
            const rawScore = resolveRawMonthlyExamScore(r.score, r.notes);
            const metaLoaded = parseGradeCalcMeta(r.notes);
            const initialFinal =
              metaLoaded.monthlyMode === 'average_with_daily' &&
              r.score !== null &&
              r.score !== undefined
                ? String(r.score)
                : '';
            const rawStr = rawScore === null ? '' : String(rawScore);
            const cleanStr = stripCalcMetaFromNotes(r.notes);
            nextSnapshot[r.studentId] = { rawInput: rawStr, finalInput: initialFinal, cleanNotes: cleanStr };
            const liveEdit = isSameScope ? editsRef.current[r.studentId] : undefined;
            if (liveEdit && liveEdit.dirty) {
              nextEdits[r.studentId] = liveEdit;
            } else {
              nextEdits[r.studentId] = {
                rawInput: rawStr,
                finalInput: initialFinal,
                cleanNotes: cleanStr,
                dirty: false,
                pendingCalculatedScore: null,
                calcAppliedLocally: false,
              };
            }
          }
          savedEditSnapshotRef.current = nextSnapshot;
          const { merged, restoredCount } = applyLocalDraftsOntoEdits(
            nextEdits,
            draftStorageKey,
            nextSnapshot
          );
          setEdits(merged);
          loadedScopeKeyRef.current = scopeKey;
          if (!isSameScope && restoredCount > 0) {
            setRestoredFromStorage(true);
            setAutoSaveState('offline');
            setAutoSaveMessage(`تمت استعادة ${restoredCount} تعديل من المسودة المحلية`);
          } else if (!isSameScope) {
            setRestoredFromStorage(false);
            setAutoSaveState('idle');
            setAutoSaveMessage('');
          }
          triggerIndexedDbDraftRehydrate(nextEdits, draftStorageKey, nextSnapshot);
        } else {
          const [effortRes, m1Res, m2Res] = await Promise.all([
            fetchBatch(activeExamId),
            m1ExamId ? fetchBatch(m1ExamId) : Promise.resolve(null),
            m2ExamId ? fetchBatch(m2ExamId) : Promise.resolve(null),
          ]);
          if (activeReqRef.current !== reqKey) return;
          const sorted = sortStudentsAlphabetically(effortRes.rows || []);
          const resolvedMax = effortRes.subject?.maxScore || selectedSubjectMaxScore || 100;
          setMaxScore(resolvedMax);
          setBatchRows(sorted);
          setLinkedEffortRows(sorted);
          setM1Rows(m1Res?.rows || []);
          setM2Rows(m2Res?.rows || []);

          if (sheetCacheKey) {
            saveOfflineScopedData(sheetCacheKey, { maxScore: resolvedMax, rows: sorted });
          }

          const nextEdits: Record<number, EditableRowState> = {};
          const nextSnapshot: Record<number, { rawInput: string; finalInput: string; cleanNotes: string }> = {};
          for (const r of sorted) {
            const rawStr = r.score === null ? '' : String(r.score);
            const cleanStr = stripCalcMetaFromNotes(r.notes);
            nextSnapshot[r.studentId] = { rawInput: rawStr, finalInput: '', cleanNotes: cleanStr };
            const liveEdit = isSameScope ? editsRef.current[r.studentId] : undefined;
            if (liveEdit && liveEdit.dirty) {
              nextEdits[r.studentId] = liveEdit;
            } else {
              nextEdits[r.studentId] = {
                rawInput: rawStr,
                finalInput: '',
                cleanNotes: cleanStr,
                dirty: false,
                pendingCalculatedScore: null,
                calcAppliedLocally: false,
              };
            }
          }
          savedEditSnapshotRef.current = nextSnapshot;
          const { merged, restoredCount } = applyLocalDraftsOntoEdits(
            nextEdits,
            draftStorageKey,
            nextSnapshot
          );
          setEdits(merged);
          loadedScopeKeyRef.current = scopeKey;
          if (!isSameScope && restoredCount > 0) {
            setRestoredFromStorage(true);
            setAutoSaveState('offline');
            setAutoSaveMessage(`تمت استعادة ${restoredCount} تعديل من المسودة المحلية`);
          } else if (!isSameScope) {
            setRestoredFromStorage(false);
            setAutoSaveState('idle');
            setAutoSaveMessage('');
          }
          triggerIndexedDbDraftRehydrate(nextEdits, draftStorageKey, nextSnapshot);
        }
      } catch (err: any) {
        if (activeReqRef.current !== reqKey) return;
        if (!cached && !isSameScope) {
          setBatchRows([]);
          setFeedback({
            type: 'error',
            message: err?.message || 'تعذر تحميل بيانات الطلبة والدرجات.',
          });
        } else {
          setAutoSaveState('offline');
          setAutoSaveMessage('تم عرض النسخة المحفوظة محلياً');
        }
      } finally {
        if (activeReqRef.current === reqKey) {
          setLoading(false);
        }
      }
    },
    [
      activeExamId,
      classId,
      draftStorageKey,
      effortExamId,
      m1ExamId,
      m2ExamId,
      modeStorageKey,
      month,
      sectionId,
      selectedSubjectMaxScore,
      selectedYearId,
      sheetCacheKey,
      subjectId,
      workType,
    ]
  );

  // Load on scope change (NEVER reloads on every keystroke/auto-save!)
  useEffect(() => {
    void loadScopeData();
  }, [loadScopeData]);

  // Silent background refresh only on explicit external syncVersion bump
  const prevSyncVersionRef = useRef(syncVersion);
  useEffect(() => {
    if (syncVersion !== prevSyncVersionRef.current) {
      prevSyncVersionRef.current = syncVersion;
      if (syncVersion > 0 && !isSavingRef.current) {
        void loadScopeData({ forceSpinner: false });
      }
    }
  }, [syncVersion, loadScopeData]);

  // Match daily evaluation sheet for current scope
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
  const effortByStudentId = useMemo(
    () => new Map(linkedEffortRows.map((r) => [r.studentId, r])),
    [linkedEffortRows]
  );

  // Derived view models including advisory warnings & accurate status
  const viewRows = useMemo(() => {
    return batchRows.map((row) => {
      const edit = edits[row.studentId] ?? {
        rawInput: row.score === null ? '' : String(row.score),
        finalInput:
          workType === 'monthly' &&
          parseGradeCalcMeta(row.notes).monthlyMode === 'average_with_daily' &&
          row.score !== null &&
          row.score !== undefined
            ? String(row.score)
            : '',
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
      const finalCheck = validateScoreInput(edit.finalInput ?? '', maxScore);
      const parsedFinal =
        (edit.finalInput ?? '').trim() !== '' && finalCheck.valid && finalCheck.score !== null
          ? finalCheck.score
          : null;
      const recorded = hasRecordedScore(row);
      const effectiveStatus = recorded ? row.status : null;

      const m1Row = m1ByStudentId.get(row.studentId) ?? null;
      const m2Row = m2ByStudentId.get(row.studentId) ?? null;
      const linkedEffort = effortByStudentId.get(row.studentId) ?? null;

      if (workType === 'monthly') {
        const dailyPct =
          dailyPctByStudent.byId.get(row.studentId) ??
          dailyPctByStudent.byCode.get(String(row.inquiryCode || '').trim()) ??
          null;
        const dailyScaled = scaleDailyPercentageToMax(dailyPct, maxScore);
        const computedAvg = computeMergedMonthlyAverage(parsedRaw, dailyScaled, maxScore);
        const needsReview = checkMonthlyNeedsReview({
          storedScore: row.score,
          storedStatus: effectiveStatus,
          storedNotes: row.notes,
          currentRawExamScore: parsedRaw,
          currentDailyScoreScaled: dailyScaled,
          mode: monthlyMode,
        });
        const alreadyMergedSame =
          monthlyMode === 'average_with_daily' &&
          computedAvg !== null &&
          recorded &&
          meta.monthlyMode === 'average_with_daily' &&
          meta.rawExamScore !== null &&
          meta.dailyScoreUsed !== null &&
          parsedRaw !== null &&
          dailyScaled !== null &&
          Math.abs(meta.rawExamScore - parsedRaw) < 0.01 &&
          Math.abs(meta.dailyScoreUsed - dailyScaled) < 0.01 &&
          parsedFinal !== null &&
          roundIraqiHalfUp(parsedFinal) === computedAvg &&
          roundIraqiHalfUp(row.score!) === computedAvg;

        const advisoryWarning: AdvisoryGradeWarning | null = buildAdvisoryGradeWarning({
          workType: 'monthly',
          monthlyMode,
          semester,
          month,
          enteredScore: parsedRaw,
          finalScoreEntered: parsedFinal,
          storedScore: recorded ? row.score : null,
          m1Score: hasRecordedScore(m1Row) ? m1Row!.score : null,
          m2Score: hasRecordedScore(m2Row) ? m2Row!.score : null,
          savedEffortScore: hasRecordedScore(linkedEffort) ? linkedEffort!.score : null,
          dailyScaledScore: dailyScaled,
          maxScore,
        });

        return {
          row,
          edit,
          meta,
          scoreCheck,
          finalCheck,
          parsedRaw,
          parsedFinal,
          recorded,
          effectiveStatus,
          dailyPct,
          dailyScaled,
          computedAvg,
          alreadySynced: alreadyMergedSame,
          needsReview,
          advisoryWarning,
          m1Row,
          m2Row,
          effortCalc: null as ReturnType<typeof computeTermEffortRow> | null,
        };
      }

      // term_effort (unified manual + auto — any recorded monthly score counts immediately)
      const effortCalc = computeTermEffortRow(
        {
          studentId: row.studentId,
          m1Score: hasRecordedScore(m1Row) ? m1Row!.score : null,
          m1Status: hasRecordedScore(m1Row) ? m1Row!.status : null,
          m2Score: hasRecordedScore(m2Row) ? m2Row!.score : null,
          m2Status: hasRecordedScore(m2Row) ? m2Row!.status : null,
          existingEffortScore: recorded ? row.score : null,
          existingEffortStatus: effectiveStatus,
          existingEffortNotes: row.notes,
        },
        maxScore,
        false
      );

      const advisoryWarning: AdvisoryGradeWarning | null = buildAdvisoryGradeWarning({
        workType: 'term_effort',
        semester,
        enteredScore: parsedRaw,
        m1Score: hasRecordedScore(m1Row) ? m1Row!.score : null,
        m2Score: hasRecordedScore(m2Row) ? m2Row!.score : null,
        maxScore,
      });

      return {
        row,
        edit,
        meta,
        scoreCheck,
        finalCheck,
        parsedRaw,
        parsedFinal,
        recorded,
        effectiveStatus,
        dailyPct: null as number | null,
        dailyScaled: null as number | null,
        computedAvg: effortCalc.computedScore,
        alreadySynced: effortCalc.alreadySynced,
        needsReview: effortCalc.needsReviewAfterSourceChange,
        advisoryWarning,
        m1Row,
        m2Row,
        effortCalc,
      };
    });
  }, [
    batchRows,
    dailyPctByStudent,
    edits,
    effortByStudentId,
    m1ByStudentId,
    m2ByStudentId,
    maxScore,
    month,
    monthlyMode,
    semester,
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

  const warningRows = useMemo(
    () => viewRows.filter((v) => v.advisoryWarning !== null),
    [viewRows]
  );

  const counts = useMemo(() => {
    // Strictly count server-committed grades ONLY (never unsaved local edits or offline-queued drafts).
    // Saved only → counted in `recorded`. Published → counted in BOTH `recorded` AND `published`.
    const committed = computeCommittedGradeCounts(batchRows);
    let needsReview = 0;
    let dirty = 0;
    let warnings = 0;
    for (const v of viewRows) {
      if (v.edit.dirty) dirty += 1;
      if (v.needsReview) needsReview += 1;
      if (v.advisoryWarning) warnings += 1;
    }
    return {
      total: viewRows.length,
      recorded: committed.saved,
      published: committed.published,
      needsReview,
      dirty,
      warnings,
    };
  }, [batchRows, viewRows]);

  // Ref holding latest viewRows for race-free debounced auto-save
  const viewRowsRef = useRef(viewRows);
  useEffect(() => {
    viewRowsRef.current = viewRows;
  }, [viewRows]);

  // Explicit atomic batch save (ONLY dirty/modified rows — ZERO background auto-save!)
  const persistDirtyEntries = useCallback(
    async (
      options: {
        isManual?: boolean;
        includeModeConversions?: boolean;
        publishNow?: boolean;
        forcedOverrides?: Map<
          number,
          {
            rawInput: string;
            finalInput: string;
            pendingCalculatedScore: number | null;
            calcAppliedLocally: boolean;
          }
        >;
      } = {}
    ): Promise<boolean> => {
      if (!canEdit || !activeExamId || !selectedSubjectName) return false;
      if (isSavingRef.current) return false;

      const currentRows = viewRowsRef.current;
      const entriesToSave: Array<{
        studentId: number;
        fullName: string;
        inquiryCode: string;
        score: number | null;
        rawInputSaved: string;
        finalInputSaved: string;
        cleanNotesSaved: string;
        status: GradeStatus;
        notes: string;
      }> = [];

      for (const v of currentRows) {
        const forced = options.forcedOverrides?.get(v.row.studentId);
        const effRawInput = forced ? forced.rawInput : v.edit.rawInput;
        const effFinalInput = forced ? forced.finalInput : v.edit.finalInput;
        const effCalcApplied = forced ? forced.calcAppliedLocally : v.edit.calcAppliedLocally;

        const rawCheck = forced ? validateScoreInput(effRawInput, maxScore) : v.scoreCheck;
        if (!rawCheck.valid) {
          if (options.isManual) {
            setFeedback({
              type: 'error',
              message: `درجة غير صالحة للطالب ${v.row.fullName}.`,
            });
          }
          setAutoSaveState('error');
          setAutoSaveMessage(`درجة غير صالحة (${v.row.fullName})`);
          return false;
        }
        const effParsedRaw =
          effRawInput.trim() !== '' && rawCheck.score !== null ? rawCheck.score : null;

        const finCheck =
          workType === 'monthly' && monthlyMode === 'average_with_daily'
            ? forced
              ? validateScoreInput(effFinalInput, maxScore)
              : v.finalCheck
            : { valid: true, score: null };
        if (!finCheck.valid) {
          if (options.isManual) {
            setFeedback({
              type: 'error',
              message: `الدرجة النهائية غير صالحة للطالب ${v.row.fullName}.`,
            });
          }
          setAutoSaveState('error');
          setAutoSaveMessage(`درجة نهائية غير صالحة (${v.row.fullName})`);
          return false;
        }
        const effParsedFinal =
          effFinalInput.trim() !== '' && finCheck.score !== null ? finCheck.score : null;

        const isModeConversion =
          Boolean(options.includeModeConversions) &&
          workType === 'monthly' &&
          ((monthlyMode === 'average_with_daily' &&
            v.computedAvg !== null &&
            !v.alreadySynced &&
            effCalcApplied) ||
            (monthlyMode === 'exam_only' &&
              v.meta.monthlyMode === 'average_with_daily' &&
              effParsedRaw !== null));

        const shouldInclude =
          Boolean(forced) || v.edit.dirty || effCalcApplied || isModeConversion;
        if (!shouldInclude) continue;

        // Explicit batch Save keeps 'draft'; Publish saves & publishes together in ONE step!
        const targetStatus: GradeStatus =
          options.publishNow && canPublish ? 'published' : 'draft';

        if (workType === 'monthly') {
          if (monthlyMode === 'average_with_daily') {
            const effComputed = computeMergedMonthlyAverage(effParsedRaw, v.dailyScaled, maxScore);
            if (effParsedRaw !== null && v.dailyScaled !== null && effComputed !== null) {
              if (effCalcApplied) {
                entriesToSave.push({
                  studentId: v.row.studentId,
                  fullName: v.row.fullName,
                  inquiryCode: v.row.inquiryCode,
                  score: effComputed,
                  rawInputSaved: effRawInput,
                  finalInputSaved: String(effComputed),
                  cleanNotesSaved: v.edit.cleanNotes,
                  status: targetStatus,
                  notes: buildMonthlyMergedNotes(v.edit.cleanNotes, effParsedRaw, v.dailyScaled),
                });
              } else if (effParsedFinal !== null) {
                entriesToSave.push({
                  studentId: v.row.studentId,
                  fullName: v.row.fullName,
                  inquiryCode: v.row.inquiryCode,
                  score: effParsedFinal,
                  rawInputSaved: effRawInput,
                  finalInputSaved: effFinalInput,
                  cleanNotesSaved: v.edit.cleanNotes,
                  status: targetStatus,
                  notes: buildMonthlyMergedNotes(v.edit.cleanNotes, effParsedRaw, v.dailyScaled),
                });
              } else {
                entriesToSave.push({
                  studentId: v.row.studentId,
                  fullName: v.row.fullName,
                  inquiryCode: v.row.inquiryCode,
                  score: effParsedRaw,
                  rawInputSaved: effRawInput,
                  finalInputSaved: '',
                  cleanNotesSaved: v.edit.cleanNotes,
                  status: targetStatus,
                  notes: v.edit.cleanNotes,
                });
              }
            } else {
              entriesToSave.push({
                studentId: v.row.studentId,
                fullName: v.row.fullName,
                inquiryCode: v.row.inquiryCode,
                score: effParsedRaw,
                rawInputSaved: effRawInput,
                finalInputSaved: '',
                cleanNotesSaved: v.edit.cleanNotes,
                status: targetStatus,
                notes: v.edit.cleanNotes,
              });
            }
          } else {
            entriesToSave.push({
              studentId: v.row.studentId,
              fullName: v.row.fullName,
              inquiryCode: v.row.inquiryCode,
              score: effParsedRaw,
              rawInputSaved: effRawInput,
              finalInputSaved: '',
              cleanNotesSaved: v.edit.cleanNotes,
              status: targetStatus,
              notes: v.edit.cleanNotes,
            });
          }
        } else {
          if (effCalcApplied && v.effortCalc?.canCalculate && v.effortCalc.computedScore !== null) {
            entriesToSave.push({
              studentId: v.row.studentId,
              fullName: v.row.fullName,
              inquiryCode: v.row.inquiryCode,
              score: v.effortCalc.computedScore,
              rawInputSaved: String(v.effortCalc.computedScore),
              finalInputSaved: '',
              cleanNotesSaved: v.edit.cleanNotes,
              status: targetStatus,
              notes: buildEffortCalcNotes(
                v.edit.cleanNotes,
                v.effortCalc.m1ApprovedScore!,
                v.effortCalc.m2ApprovedScore!
              ),
            });
          } else {
            entriesToSave.push({
              studentId: v.row.studentId,
              fullName: v.row.fullName,
              inquiryCode: v.row.inquiryCode,
              score: effParsedRaw,
              rawInputSaved: effRawInput,
              finalInputSaved: '',
              cleanNotesSaved: v.edit.cleanNotes,
              status: targetStatus,
              notes: v.edit.cleanNotes,
            });
          }
        }
      }

      if (entriesToSave.length === 0) {
        if (options.isManual) {
          setFeedback({ type: 'info', message: 'جميع الدرجات محفوظة بالفعل.' });
        }
        return true;
      }

      isSavingRef.current = true;
      const reqKeyAtStart = activeReqRef.current;
      const savedMap = new Map(entriesToSave.map((e) => [e.studentId, e]));
      const nowIso = new Date().toISOString();

      setAutoSaveState('saving');
      setAutoSaveMessage(`جاري حفظ ${entriesToSave.length} سجل...`);

      try {
        const res = await saveWithOfflineFallback<{
          savedCount: number;
          revertedCount: number;
          advisoryWarnings?: Array<{ message: string }>;
        }>(
          '/api/admin/grades/save',
          'POST',
          {
            ...(selectedYearId ? { yearId: selectedYearId } : {}),
            subjectId,
            examId: activeExamId,
            entries: entriesToSave.map((e) => ({
              studentId: e.studentId,
              score: e.score,
              status: e.status,
              notes: e.notes,
            })),
          },
          `حفظ جماعي (${entriesToSave.length} طالب)`
        );

        if (activeReqRef.current === reqKeyAtStart) {
          // Offline queued writes MUST NOT update batchRows or Saved/Published counters!
          if (res.queued) {
            setAutoSaveState('offline');
            setAutoSaveMessage('محفوظ محلياً (دون اتصال)');
            if (options.isManual) {
              setFeedback({
                type: 'info',
                message: `تم حفظ ${entriesToSave.length} تعديل محلياً فقط (دون اتصال) — ستُحدّث عدادات «المحفوظ/المنشورة» تلقائياً بعد المزامنة مع قاعدة البيانات.`,
              });
            }
            return false;
          }

          // Commit into server-confirmed batchRows ONLY after DB write succeeded
          setBatchRows((prev) => {
            const nextRows = prev.map((row) => {
              const saved = savedMap.get(row.studentId);
              if (!saved) return row;
              return {
                ...row,
                gradeId: saved.score !== null ? (row.gradeId ?? Date.now() + row.studentId) : null,
                score: saved.score,
                status: saved.score !== null ? saved.status : 'draft',
                notes: saved.notes,
                updatedBy: admin.username,
                updatedAt: nowIso,
              };
            });
            if (sheetCacheKey) {
              saveOfflineScopedData(sheetCacheKey, { maxScore, rows: nextRows });
            }
            return nextRows;
          });

          if (workType === 'monthly') {
            const updateMonthly = (prev: BatchGradeRow[]) =>
              prev.map((row) => {
                const saved = savedMap.get(row.studentId);
                if (!saved) return row;
                return {
                  ...row,
                  gradeId: saved.score !== null ? (row.gradeId ?? Date.now() + row.studentId) : null,
                  score: saved.score,
                  status: saved.score !== null ? saved.status : 'draft',
                  notes: saved.notes,
                };
              });
            if (month === 'm1') setM1Rows(updateMonthly);
            if (month === 'm2') setM2Rows(updateMonthly);
          }

          for (const saved of entriesToSave) {
            savedEditSnapshotRef.current[saved.studentId] = {
              rawInput: saved.rawInputSaved,
              finalInput: saved.finalInputSaved,
              cleanNotes: saved.cleanNotesSaved,
            };
          }

          const currentDraftKey = draftStorageKeyRef.current;
          setEdits((prev) => {
            const next = { ...prev };
            let remainingDirty = 0;
            for (const saved of entriesToSave) {
              if (currentDraftKey) {
                clearLocalDraftEntryIfMatches<{
                  rawInput: string;
                  finalInput?: string;
                  cleanNotes: string;
                }>(
                  currentDraftKey,
                  saved.studentId,
                  (d) =>
                    String(d.rawInput ?? '') === saved.rawInputSaved &&
                    String(d.finalInput ?? '') === saved.finalInputSaved &&
                    String(d.cleanNotes ?? '') === saved.cleanNotesSaved
                );
              }
              const curr = next[saved.studentId];
              if (!curr) continue;
              if (
                curr.rawInput === saved.rawInputSaved &&
                curr.finalInput === saved.finalInputSaved &&
                curr.cleanNotes === saved.cleanNotesSaved
              ) {
                next[saved.studentId] = {
                  ...curr,
                  dirty: false,
                  calcAppliedLocally: false,
                  pendingCalculatedScore: null,
                };
              }
            }
            for (const val of Object.values(next)) {
              if (val.dirty) remainingDirty += 1;
            }
            if (remainingDirty === 0 && currentDraftKey) {
              clearLocalDraftKey(currentDraftKey);
              setRestoredFromStorage(false);
            }
            return next;
          });

          const reverted = (res.response?.revertedCount ?? 0) > 0;
          setAutoSaveState('saved');
          setAutoSaveMessage(
            options.publishNow && canPublish
              ? 'تم الحفظ والنشر'
              : reverted
                ? 'تم الحفظ (أُعيد المنشور للمراجعة)'
                : 'تم الحفظ'
          );
          if (options.isManual && !options.publishNow) {
            setFeedback({
              type: 'success',
              message: reverted
                ? `تم حفظ ${entriesToSave.length} درجة (النتائج المنشورة المعدّلة عادت لمسودة للمراجعة).`
                : `تم حفظ ${entriesToSave.length} درجة وتحديث الحالة إلى «محفوظ».`,
            });
          }
          onChanged({ silent: true });
        }
        return true;
      } catch (err: any) {
        setAutoSaveState('error');
        const msg = err?.message || 'محفوظ محلياً — تعذر الاتصال بالخادم';
        setAutoSaveMessage('فشل الإرسال (محفوظ بالمسودة)');
        if (options.isManual) {
          setFeedback({ type: 'error', message: msg });
        }
        return false;
      } finally {
        isSavingRef.current = false;
      }
    },
    [
      activeExamId,
      admin.username,
      canEdit,
      canPublish,
      maxScore,
      month,
      monthlyMode,
      onChanged,
      selectedSubjectName,
      selectedYearId,
      sheetCacheKey,
      subjectId,
      workType,
    ]
  );

  // Atomic Firestore writeBatch flush on page leave (ONLY dirty modified grades, never auto-publishes)
  const autoBatchFlushTeacherGradesOnLeave = useCallback(() => {
    if (!canEdit || isSavingRef.current || !activeExamId || !selectedSubjectName) return;
    const targetYearId = selectedYearId ?? 1;
    const reqKeyAtFlush = activeReqRef.current;
    const currentRows = viewRowsRef.current;

    const batchEntries: Array<{
      studentId: number;
      inquiryCode: string;
      fullName: string;
      score: number | null;
      rawInputSaved: string;
      finalInputSaved: string;
      cleanNotesSaved: string;
      notes: string;
    }> = [];

    for (const v of currentRows) {
      if (!v.edit.dirty && !v.edit.calcAppliedLocally) continue;
      if (!v.scoreCheck.valid) continue;
      const code = String(v.row.inquiryCode ?? '').trim();
      if (!code) continue;

      const parsedRaw =
        v.edit.rawInput.trim() !== '' && v.scoreCheck.score !== null ? v.scoreCheck.score : null;

      if (workType === 'monthly' && monthlyMode === 'average_with_daily') {
        if (!v.finalCheck.valid) continue;
        const parsedFinal =
          (v.edit.finalInput ?? '').trim() !== '' && v.finalCheck.score !== null
            ? v.finalCheck.score
            : null;
        const effComputed = computeMergedMonthlyAverage(parsedRaw, v.dailyScaled, maxScore);
        if (parsedRaw !== null && v.dailyScaled !== null && effComputed !== null) {
          const finalScore = v.edit.calcAppliedLocally
            ? effComputed
            : parsedFinal !== null
              ? parsedFinal
              : parsedRaw;
          batchEntries.push({
            studentId: v.row.studentId,
            inquiryCode: code,
            fullName: v.row.fullName,
            score: finalScore,
            rawInputSaved: v.edit.rawInput,
            finalInputSaved:
              v.edit.calcAppliedLocally
                ? String(effComputed)
                : parsedFinal !== null
                  ? v.edit.finalInput
                  : '',
            cleanNotesSaved: v.edit.cleanNotes,
            notes:
              v.edit.calcAppliedLocally || parsedFinal !== null
                ? buildMonthlyMergedNotes(v.edit.cleanNotes, parsedRaw, v.dailyScaled)
                : v.edit.cleanNotes,
          });
        } else {
          batchEntries.push({
            studentId: v.row.studentId,
            inquiryCode: code,
            fullName: v.row.fullName,
            score: parsedRaw,
            rawInputSaved: v.edit.rawInput,
            finalInputSaved: '',
            cleanNotesSaved: v.edit.cleanNotes,
            notes: v.edit.cleanNotes,
          });
        }
      } else if (
        workType === 'term_effort' &&
        v.edit.calcAppliedLocally &&
        v.effortCalc?.canCalculate &&
        v.effortCalc.computedScore !== null
      ) {
        batchEntries.push({
          studentId: v.row.studentId,
          inquiryCode: code,
          fullName: v.row.fullName,
          score: v.effortCalc.computedScore,
          rawInputSaved: String(v.effortCalc.computedScore),
          finalInputSaved: '',
          cleanNotesSaved: v.edit.cleanNotes,
          notes: buildEffortCalcNotes(
            v.edit.cleanNotes,
            v.effortCalc.m1ApprovedScore!,
            v.effortCalc.m2ApprovedScore!
          ),
        });
      } else {
        batchEntries.push({
          studentId: v.row.studentId,
          inquiryCode: code,
          fullName: v.row.fullName,
          score: parsedRaw,
          rawInputSaved: v.edit.rawInput,
          finalInputSaved: '',
          cleanNotesSaved: v.edit.cleanNotes,
          notes: v.edit.cleanNotes,
        });
      }
    }

    if (batchEntries.length === 0) return;
    const nowIso = new Date().toISOString();
    const savedMap = new Map(batchEntries.map((e) => [e.studentId, e]));
    const currentDraftKey = draftStorageKeyRef.current;

    void saveGradesBatchToFirestore({
      academicYearId: targetYearId,
      subjectId,
      subjectName: selectedSubjectName,
      examId: activeExamId,
      examName: activeExam?.name || 'الامتحان',
      updatedBy: admin.username,
      entries: batchEntries.map((e) => ({
        student: {
          id: e.studentId,
          inquiryCode: e.inquiryCode,
          fullName: e.fullName,
          classId,
          sectionId,
          academicYearId: targetYearId,
        } as any,
        score: e.score,
        status: 'draft',
        notes: e.notes,
      })),
    })
      .then(() => {
        if (activeReqRef.current !== reqKeyAtFlush) return;
        setBatchRows((prev) =>
          prev.map((row) => {
            const saved = savedMap.get(row.studentId);
            if (!saved) return row;
            return {
              ...row,
              gradeId: saved.score !== null ? (row.gradeId ?? Date.now() + row.studentId) : null,
              score: saved.score,
              status: 'draft',
              notes: saved.notes,
              updatedBy: admin.username,
              updatedAt: nowIso,
            };
          })
        );
        for (const saved of batchEntries) {
          savedEditSnapshotRef.current[saved.studentId] = {
            rawInput: saved.rawInputSaved,
            finalInput: saved.finalInputSaved,
            cleanNotes: saved.cleanNotesSaved,
          };
          if (currentDraftKey) {
            clearLocalDraftEntryIfMatches<{
              rawInput: string;
              finalInput?: string;
              cleanNotes: string;
            }>(
              currentDraftKey,
              saved.studentId,
              (d) =>
                String(d.rawInput ?? '') === saved.rawInputSaved &&
                String(d.finalInput ?? '') === saved.finalInputSaved &&
                String(d.cleanNotes ?? '') === saved.cleanNotesSaved
            );
          }
        }
        setEdits((prev) => {
          const next = { ...prev };
          let remainingDirty = 0;
          for (const saved of batchEntries) {
            const curr = next[saved.studentId];
            if (!curr) continue;
            if (
              curr.rawInput === saved.rawInputSaved &&
              curr.finalInput === saved.finalInputSaved &&
              curr.cleanNotes === saved.cleanNotesSaved
            ) {
              next[saved.studentId] = {
                ...curr,
                dirty: false,
                calcAppliedLocally: false,
                pendingCalculatedScore: null,
              };
            }
          }
          for (const val of Object.values(next)) {
            if (val.dirty) remainingDirty += 1;
          }
          if (remainingDirty === 0 && currentDraftKey) {
            clearLocalDraftKey(currentDraftKey);
            setRestoredFromStorage(false);
            setAutoSaveState('saved');
            setAutoSaveMessage('تم حفظ التعديلات تلقائياً كدفعة واحدة');
          }
          return next;
        });
      })
      .catch(() => {
        // Local IndexedDB/localStorage draft remains intact for safe retry on next open
      });
  }, [
    activeExam?.name,
    activeExamId,
    admin.username,
    canEdit,
    classId,
    maxScore,
    monthlyMode,
    sectionId,
    selectedSubjectName,
    selectedYearId,
    subjectId,
    workType,
  ]);

  // Protect unsaved drafts: flush to IndexedDB + localStorage immediately & auto-commit dirty rows via writeBatch once on leave
  useUnsavedDraftProtection({
    hasPendingDrafts: canEdit && counts.dirty > 0 && Boolean(draftStorageKey),
    onFlushLocalDraft: () => {
      const key = draftStorageKeyRef.current;
      if (!key) return;
      const snapshot: Record<
        string,
        {
          rawInput: string;
          finalInput: string;
          cleanNotes: string;
          pendingCalculatedScore: number | null;
          calcAppliedLocally: boolean;
        }
      > = {};
      for (const [sidStr, entry] of Object.entries(editsRef.current)) {
        if (entry.dirty) {
          snapshot[sidStr] = {
            rawInput: entry.rawInput,
            finalInput: entry.finalInput,
            cleanNotes: entry.cleanNotes,
            pendingCalculatedScore: entry.pendingCalculatedScore,
            calcAppliedLocally: entry.calcAppliedLocally,
          };
        }
      }
      flushLocalDraftSnapshot(key, snapshot);
    },
    onAutoBatchFlush: autoBatchFlushTeacherGradesOnLeave,
  });

  const handleSelectMonthlyMode = (next: MonthlyCalcMode) => {
    setMonthlyMode(next);
    writeStoredMode(modeStorageKey, next);
    setFeedback(null);
  };

  const patchEdit = (studentId: number, patch: Partial<EditableRowState>) => {
    const prevCurr = editsRef.current[studentId] ?? {
      rawInput: '',
      finalInput: '',
      cleanNotes: '',
      dirty: false,
      pendingCalculatedScore: null,
      calcAppliedLocally: false,
    };

    const rowView = viewRowsRef.current.find((r) => r.row.studentId === studentId);
    const nextRawStr = patch.rawInput !== undefined ? patch.rawInput : prevCurr.rawInput;
    const rawChk = validateScoreInput(nextRawStr, maxScore);
    const nextParsedRaw =
      nextRawStr.trim() !== '' && rawChk.valid && rawChk.score !== null ? rawChk.score : null;
    const dailyScaledForRow = rowView?.dailyScaled ?? null;
    const hasBothInputs = canEditMonthlyMergedFinalScore(nextParsedRaw, dailyScaledForRow);

    if (
      workType === 'monthly' &&
      monthlyMode === 'average_with_daily' &&
      patch.finalInput !== undefined &&
      patch.finalInput.trim() !== '' &&
      !hasBothInputs
    ) {
      setFeedback({
        type: 'warning',
        message: `لا يمكن كتابة الدرجة النهائية للطالب ${rowView?.row.fullName || ''} إلا بعد توفر درجتي الامتحان والتقييم اليومي معاً.`,
      });
      return;
    }

    const sanitizedPatch: Partial<EditableRowState> = { ...patch };
    if (
      workType === 'monthly' &&
      monthlyMode === 'average_with_daily' &&
      patch.rawInput !== undefined &&
      !hasBothInputs &&
      prevCurr.finalInput.trim() !== ''
    ) {
      sanitizedPatch.finalInput = '';
      sanitizedPatch.calcAppliedLocally = false;
      sanitizedPatch.pendingCalculatedScore = null;
    }

    const mergedCandidate: EditableRowState = { ...prevCurr, ...sanitizedPatch, dirty: true };
    const snap = savedEditSnapshotRef.current[studentId];
    const matchesSaved =
      !mergedCandidate.calcAppliedLocally &&
      Boolean(snap) &&
      mergedCandidate.rawInput === snap.rawInput &&
      mergedCandidate.finalInput === snap.finalInput &&
      mergedCandidate.cleanNotes === snap.cleanNotes;

    const nextEntry: EditableRowState = {
      ...mergedCandidate,
      dirty: !matchesSaved,
    };

    if (draftStorageKeyRef.current) {
      if (matchesSaved) {
        clearLocalDraftEntries(draftStorageKeyRef.current, [studentId]);
      } else {
        writeLocalDraftEntry(draftStorageKeyRef.current, studentId, {
          rawInput: nextEntry.rawInput,
          finalInput: nextEntry.finalInput,
          cleanNotes: nextEntry.cleanNotes,
          pendingCalculatedScore: nextEntry.pendingCalculatedScore,
          calcAppliedLocally: nextEntry.calcAppliedLocally,
        });
      }
    }

    setEdits((prev) => {
      const updatedMap = { ...prev, [studentId]: nextEntry };
      const anyDirty = Object.values(updatedMap).some((e) => e.dirty);
      if (anyDirty) {
        setAutoSaveState('pending');
        setAutoSaveMessage('مسودة محلية (غير محفوظة)');
      } else {
        setRestoredFromStorage(false);
        setAutoSaveState('idle');
        setAutoSaveMessage('');
      }
      return updatedMap;
    });
  };

  const handleCalculatePreview = () => {
    if (!canEdit) return;
    let readyCount = 0;
    let skippedSynced = 0;
    let skippedMissing = 0;
    const draftBatch: Record<
      string,
      {
        rawInput: string;
        finalInput: string;
        cleanNotes: string;
        pendingCalculatedScore: number | null;
        calcAppliedLocally: boolean;
      }
    > = {};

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
          readyCount += 1;
          const computedStr = String(v.computedAvg);
          const updated: EditableRowState = {
            ...v.edit,
            finalInput: computedStr,
            pendingCalculatedScore: v.computedAvg,
            calcAppliedLocally: true,
            dirty: true,
          };
          next[v.row.studentId] = updated;
          draftBatch[String(v.row.studentId)] = {
            rawInput: updated.rawInput,
            finalInput: updated.finalInput,
            cleanNotes: updated.cleanNotes,
            pendingCalculatedScore: updated.pendingCalculatedScore,
            calcAppliedLocally: updated.calcAppliedLocally,
          };
        } else if (workType === 'term_effort') {
          if (!v.effortCalc?.canCalculate || v.effortCalc.computedScore === null) {
            skippedMissing += 1;
            continue;
          }
          if (v.alreadySynced && !v.edit.dirty) {
            skippedSynced += 1;
            continue;
          }
          readyCount += 1;
          const computedStr = String(v.effortCalc.computedScore);
          const updated: EditableRowState = {
            ...v.edit,
            rawInput: computedStr,
            pendingCalculatedScore: v.effortCalc.computedScore,
            calcAppliedLocally: true,
            dirty: true,
          };
          next[v.row.studentId] = updated;
          draftBatch[String(v.row.studentId)] = {
            rawInput: updated.rawInput,
            finalInput: updated.finalInput,
            cleanNotes: updated.cleanNotes,
            pendingCalculatedScore: updated.pendingCalculatedScore,
            calcAppliedLocally: updated.calcAppliedLocally,
          };
        }
      }
      if (draftStorageKeyRef.current && Object.keys(draftBatch).length > 0) {
        writeLocalDraftBatch(draftStorageKeyRef.current, draftBatch);
      }
      return next;
    });

    if (readyCount === 0 && skippedSynced > 0) {
      setFeedback({
        type: 'info',
        message: `الدرجات محسوبة ومطابقة مسبقاً (${skippedSynced} طالب) — لا حاجة لتكرار الحساب.`,
      });
      return;
    }
    if (readyCount === 0) {
      setFeedback({
        type: 'info',
        message:
          workType === 'monthly'
            ? 'لا توجد درجات مكتملة (درجة امتحان + تقييم يومي) جاهزة للدمج.'
            : 'لا توجد درجتا شهر أول وثانٍ محفوظتان جاهزتان لاحتساب السعي.',
      });
      return;
    }

    setAutoSaveState('pending');
    setAutoSaveMessage('مسودة محلية (تنتظر الحفظ)');
    setFeedback({
      type: 'success',
      message: `تم احتساب ${readyCount} درجة في المسودة المحلية${skippedMissing > 0 ? ` وتخطي ${skippedMissing} غير مكتمل` : ''} — اضغط «حفظ الدرجات» لحفظها أو «نشر للطلبة» لحفظها ونشرها.`,
    });
  };

  const handleDiscardDraft = () => {
    if (draftStorageKeyRef.current) {
      clearLocalDraftKey(draftStorageKeyRef.current);
    }
    const restored: Record<number, EditableRowState> = {};
    for (const r of batchRowsRef.current) {
      const snap = savedEditSnapshotRef.current[r.studentId];
      restored[r.studentId] = {
        rawInput: snap?.rawInput ?? '',
        finalInput: snap?.finalInput ?? '',
        cleanNotes: snap?.cleanNotes ?? '',
        dirty: false,
        pendingCalculatedScore: null,
        calcAppliedLocally: false,
      };
    }
    setEdits(restored);
    setRestoredFromStorage(false);
    setAutoSaveState('idle');
    setAutoSaveMessage('');
    setFeedback({
      type: 'info',
      message: 'تم تجاهل المسودة المحلية واستعادة آخر نسخة محفوظة.',
    });
  };

  // Independent Publish / Withdraw Action (Publish = Save dirty rows AND publish together in ONE step!)
  const handleStatusChange = async (status: 'published' | 'withdrawn') => {
    if (!canPublish || !activeExam) return;
    if (status === 'published' && counts.dirty > 0) {
      const ok = await persistDirtyEntries({
        isManual: true,
        includeModeConversions: true,
        publishNow: true,
      });
      if (!ok) return;
    }

    setPublishing(true);
    setFeedback(null);
    try {
      const res = await apiFetch<{
        updatedCount: number;
        publishedItems?: PublishedGradeNotificationItem[];
      }>('/api/admin/grades/status', {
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
        const notifyItems =
          Array.isArray(res.publishedItems) && res.publishedItems.length > 0
            ? res.publishedItems.map((it) => ({
                ...it,
                status: 'published' as const,
              }))
            : batchRowsRef.current
                .filter((r) => hasRecordedScore(r))
                .map((r) => ({
                  studentNationalId: r.inquiryCode,
                  studentName: r.fullName,
                  subjectId,
                  subjectName: selectedSubject?.name || 'المادة',
                  examId: activeExam.id,
                  examName: activeExam.name,
                  score: r.score,
                  status: 'published' as const,
                }));
        void emitStudentGradeNotifications({
          actorName: admin.fullName,
          action: 'published',
          items: notifyItems,
        });
      }

      setBatchRows((prev) =>
        prev.map((row) =>
          hasRecordedScore(row) ? { ...row, status } : row
        )
      );

      setFeedback({
        type: 'success',
        message:
          status === 'published'
            ? `تم نشر ${res.updatedCount} درجة للطلبة.`
            : `تم سحب نشر ${res.updatedCount} درجة للمراجعة.`,
      });
      onChanged();
    } catch (err: any) {
      setFeedback({
        type: 'error',
        message: err?.message || 'تعذر تحديث حالة النشر.',
      });
    } finally {
      setPublishing(false);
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
      {/* STEP 1: Work Type Selector + Excel Toggle */}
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
          className={`grid gap-1.5 sm:gap-2 items-end ${
            workType === 'monthly'
              ? 'grid-cols-6 lg:grid-cols-5'
              : 'grid-cols-2 sm:grid-cols-4'
          }`}
        >
          <label className={`space-y-1 min-w-0 ${workType === 'monthly' ? 'col-span-2 lg:col-span-1' : ''}`}>
            <span className="block text-[10.5px] font-bold text-slate-500 dark:text-slate-400 truncate">
              الصف
            </span>
            <select
              value={classId}
              onChange={(e) => setClassId(Number(e.target.value))}
              className="w-full min-w-0 !h-9 !min-h-[36px] px-1.5 sm:px-2 !pl-6 sm:!pl-7 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] sm:text-xs font-bold text-[#0B1F3A] dark:text-slate-100 cursor-pointer truncate"
            >
              {allowedClasses.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>

          <label className={`space-y-1 min-w-0 ${workType === 'monthly' ? 'col-span-2 lg:col-span-1' : ''}`}>
            <span className="block text-[10.5px] font-bold text-slate-500 dark:text-slate-400 truncate">
              الشعبة
            </span>
            <select
              value={sectionId}
              onChange={(e) => setSectionId(Number(e.target.value))}
              className="w-full min-w-0 !h-9 !min-h-[36px] px-1.5 sm:px-2 !pl-6 sm:!pl-7 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] sm:text-xs font-bold text-[#0B1F3A] dark:text-slate-100 cursor-pointer truncate"
            >
              {allowedSections.map((s) => (
                <option key={s.id} value={s.id}>
                  شعبة {s.name}
                </option>
              ))}
            </select>
          </label>

          <label className={`space-y-1 min-w-0 ${workType === 'monthly' ? 'col-span-2 lg:col-span-1' : ''}`}>
            <span className="block text-[10.5px] font-bold text-slate-500 dark:text-slate-400 truncate">
              المادة
            </span>
            <select
              value={subjectId}
              onChange={(e) => setSubjectId(Number(e.target.value))}
              className="w-full min-w-0 !h-9 !min-h-[36px] px-1.5 sm:px-2 !pl-6 sm:!pl-7 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] sm:text-xs font-bold text-[#0B1F3A] dark:text-slate-100 cursor-pointer truncate"
            >
              {allowedSubjects.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.maxScore})
                </option>
              ))}
            </select>
          </label>

          <label className={`space-y-1 min-w-0 ${workType === 'monthly' ? 'col-span-3 lg:col-span-1' : ''}`}>
            <span className="block text-[10.5px] font-bold text-slate-500 dark:text-slate-400 truncate">
              الفصل
            </span>
            <select
              value={semester}
              onChange={(e) => setSemester(e.target.value as DailyEvalSemester)}
              className="w-full min-w-0 !h-9 !min-h-[36px] px-1.5 sm:px-2 !pl-6 sm:!pl-7 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] sm:text-xs font-bold text-[#0B1F3A] dark:text-slate-100 cursor-pointer truncate"
            >
              <option value="sem1">{DAILY_EVAL_SEMESTER_LABELS.sem1}</option>
              <option value="sem2">{DAILY_EVAL_SEMESTER_LABELS.sem2}</option>
            </select>
          </label>

          {workType === 'monthly' && (
            <label className="space-y-1 col-span-3 lg:col-span-1 min-w-0">
              <span className="block text-[10.5px] font-bold text-slate-500 dark:text-slate-400 truncate">
                الشهر
              </span>
              <select
                value={month}
                onChange={(e) => setMonth(e.target.value as DailyEvalMonth)}
                className="w-full min-w-0 !h-9 !min-h-[36px] px-1.5 sm:px-2 !pl-6 sm:!pl-7 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] sm:text-xs font-bold text-[#0B1F3A] dark:text-slate-100 cursor-pointer truncate"
              >
                <option value="m1">{DAILY_EVAL_MONTH_LABELS.m1}</option>
                <option value="m2">{DAILY_EVAL_MONTH_LABELS.m2}</option>
              </select>
            </label>
          )}
        </div>

        {/* STEP 2: Calculation Method (monthly only — term effort merges manual & auto in one view) */}
        {workType === 'monthly' && (
          <div className="pt-2 border-t border-slate-100 dark:border-slate-800 grid grid-cols-2 gap-1.5">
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
          </div>
        )}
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

      {/* Status Summary Strip (no separate 'معتمد' tier — every recorded grade is accepted) */}
      <div className="grid grid-cols-3 gap-2">
        <div className="bg-white dark:bg-[#0D1E35] border border-slate-200 dark:border-slate-700/80 rounded-xl px-2 py-2 text-center">
          <p className="text-[10.5px] font-bold text-slate-500 dark:text-slate-400 truncate">
            الطلبة
          </p>
          <p className="text-sm sm:text-base font-extrabold text-[#0B1F3A] dark:text-white tabular-nums">
            {counts.total}
          </p>
        </div>
        <div className="bg-white dark:bg-[#0D1E35] border border-amber-200/80 dark:border-amber-800/60 rounded-xl px-2 py-2 text-center">
          <p className="text-[10.5px] font-bold text-amber-700 dark:text-amber-300 truncate">
            محفوظ
          </p>
          <p className="text-sm sm:text-base font-extrabold text-amber-800 dark:text-amber-200 tabular-nums">
            {counts.recorded}
          </p>
        </div>
        <div className="bg-white dark:bg-[#0D1E35] border border-emerald-200/80 dark:border-emerald-800/60 rounded-xl px-2 py-2 text-center">
          <p className="text-[10.5px] font-bold text-emerald-700 dark:text-emerald-300 truncate">
            منشورة
          </p>
          <p className="text-sm sm:text-base font-extrabold text-emerald-800 dark:text-emerald-200 tabular-nums">
            {counts.published}
          </p>
        </div>
      </div>

      {/* Advisory Calculation / Missing Month Summary (NON-BLOCKING) */}
      {counts.warnings > 0 && (
        <div
          role="status"
          className="rounded-xl border border-amber-300 bg-amber-50 dark:bg-amber-950/35 px-3 py-2 flex items-start gap-2 text-xs font-bold text-amber-900 dark:text-amber-200"
        >
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
          <span>
            {warningRows.length === 1
              ? `${warningRows[0].row.fullName}: ${warningRows[0].advisoryWarning!.message}`
              : `تنبيه إرشادي: يوجد ${counts.warnings} طالب بحاجة لمراجعة (نقص درجة أو اختلاف حسابي) — راجع التنبيهات بجانب أسماء الطلبة.`}
          </span>
        </div>
      )}

      {counts.needsReview > 0 && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 dark:bg-amber-950/35 px-3 py-2 flex items-center gap-2 text-xs font-bold text-amber-900 dark:text-amber-200">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>
            يوجد {counts.needsReview} نتيجة منشورة تغيّر مصدرها — اضغط «احتساب» ثم أعد النشر عند التأكد.
          </span>
        </div>
      )}

      {/* Feedback Banner */}
      {feedback && (
        <div
          role={feedback.type === 'error' || feedback.type === 'warning' ? 'alert' : 'status'}
          className={`rounded-xl border px-3 py-2 flex items-center gap-2 text-xs font-bold ${
            feedback.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800 dark:bg-emerald-950/40 dark:border-emerald-800 dark:text-emerald-200'
              : feedback.type === 'error'
                ? 'bg-rose-50 border-rose-200 text-rose-800 dark:bg-rose-950/40 dark:border-rose-800 dark:text-rose-200'
                : feedback.type === 'warning'
                  ? 'bg-amber-50 border-amber-300 text-amber-900 dark:bg-amber-950/40 dark:border-amber-700 dark:text-amber-200'
                  : 'bg-blue-50 border-blue-200 text-blue-800 dark:bg-blue-950/40 dark:border-blue-800 dark:text-blue-200'
          }`}
        >
          {feedback.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          ) : feedback.type === 'warning' ? (
            <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0" />
          )}
          <span>{feedback.message}</span>
        </div>
      )}

      {/* Pending Local Draft Banner (informational only — zero buttons) */}
      <PendingDraftBanner
        pendingCount={counts.dirty}
        restoredFromStorage={restoredFromStorage}
        canPublish={canPublish}
        domain="grades"
      />

      {/* STEP 3: Toolbar + Draft Status + Merged Save Button + Independent Publish */}
      <section className="bg-white dark:bg-[#0D1E35] border border-slate-200 dark:border-slate-700/80 rounded-xl p-2.5 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="relative flex-1 min-w-[160px]">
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
            {/* Local Draft / Cloud Save Status Indicator */}
            {autoSaveState !== 'idle' && (
              <span
                role="status"
                className={`h-9 px-2.5 rounded-lg border text-[11px] font-bold inline-flex items-center gap-1.5 ${
                  autoSaveState === 'saving'
                    ? 'bg-blue-50 border-blue-200 text-[#1E4E8C] dark:bg-blue-950/40 dark:border-blue-800 dark:text-blue-200'
                    : autoSaveState === 'saved'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800 dark:bg-emerald-950/40 dark:border-emerald-800 dark:text-emerald-200'
                      : autoSaveState === 'pending' || autoSaveState === 'offline'
                        ? 'bg-amber-50 border-amber-200 text-amber-800 dark:bg-amber-950/40 dark:border-amber-800 dark:text-amber-200'
                        : 'bg-rose-50 border-rose-200 text-rose-800 dark:bg-rose-950/40 dark:border-rose-800 dark:text-rose-200'
                }`}
              >
                {autoSaveState === 'saving' && (
                  <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                )}
                {autoSaveState === 'saved' && <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />}
                {(autoSaveState === 'pending' || autoSaveState === 'offline') && (
                  <CloudOff className="w-3.5 h-3.5 shrink-0" />
                )}
                {autoSaveState === 'error' && <AlertCircle className="w-3.5 h-3.5 shrink-0" />}
                <span>{autoSaveMessage}</span>
              </span>
            )}

            <button
              type="button"
              onClick={() => void loadScopeData({ forceSpinner: true })}
              disabled={loading || publishing}
              aria-label="تحديث البيانات"
              className="h-9 w-9 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 text-[#0B1F3A] dark:text-slate-200 flex items-center justify-center cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {/* Merged Unified Action Buttons (Calculate | Save | Publish Dropdown) */}
        <div
          className={`grid gap-1.5 ${
            canPublish ? 'grid-cols-2 sm:grid-cols-3' : 'grid-cols-2'
          }`}
        >
          <button
            type="button"
            disabled={
              !canEdit ||
              publishing ||
              loading ||
              !activeExam ||
              (workType === 'monthly' && monthlyMode === 'exam_only')
            }
            onClick={() => handleCalculatePreview()}
            className="h-9 px-2 rounded-lg border border-[#1E4E8C]/30 bg-blue-50 dark:bg-blue-950/40 hover:bg-blue-100 text-[#1E4E8C] dark:text-blue-200 text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap"
          >
            <Calculator className="w-3.5 h-3.5 shrink-0" />
            <span>{workType === 'term_effort' ? 'حساب السعي' : 'احتساب'}</span>
          </button>

          {/* Explicit Batch Save Button (saves dirty records ONLY — never publishes!) */}
          <button
            type="button"
            disabled={!canEdit || publishing || loading || !activeExam}
            onClick={() =>
              void persistDirtyEntries({
                isManual: true,
                includeModeConversions: true,
                publishNow: false,
              })
            }
            className="h-9 px-2 rounded-lg bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed truncate"
          >
            <Save className="w-3.5 h-3.5 shrink-0 text-[#E3B946]" />
            <span className="truncate">
              حفظ الدرجات{counts.dirty > 0 ? ` (${counts.dirty})` : ''}
            </span>
          </button>

          {canPublish && (
            <ActionMenu
              label="نشر للطلبة"
              icon={Send}
              variant="emerald"
              size="sm"
              className="col-span-2 sm:col-span-1 w-full [&>button]:w-full [&>button]:min-h-[36px] [&>button]:h-9 [&>button]:justify-center [&>button]:text-[11px] [&>button>span>svg]:w-3.5 [&>button>span>svg]:h-3.5"
              disabled={publishing || loading || !activeExam}
              items={[
                {
                  id: 'teacher-pub-subject',
                  label: 'نشر هذه المادة للطلبة',
                  description: 'اعتماد ونشر درجات المادة الحالية للطلبة',
                  icon: Send,
                  tone: 'emerald',
                  disabled: counts.total === 0,
                  onClick: () => void handleStatusChange('published'),
                },
                {
                  id: 'teacher-withdraw-subject',
                  label: 'سحب نشر هذه المادة',
                  description: 'إخفاء النتائج المنشورة مؤقتاً للمراجعة',
                  icon: EyeOff,
                  tone: 'amber',
                  dividerBefore: true,
                  disabled: counts.published === 0,
                  onClick: () => void handleStatusChange('withdrawn'),
                },
              ]}
            />
          )}
        </div>
      </section>

      {/* Students Table */}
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
                <tr className="bg-slate-50 dark:bg-slate-900/70 border-b border-slate-200 dark:border-slate-700 text-[10.5px] sm:text-[11px] font-extrabold text-slate-600 dark:text-slate-300">
                  <th className="py-2 px-1 sm:px-2 w-6 sm:w-8 text-center">#</th>
                  <th className="py-2 px-1.5 sm:px-2.5">اسم الطالب</th>

                  {workType === 'monthly' && monthlyMode === 'exam_only' && (
                    <>
                      <th className="py-2 px-1 sm:px-2 w-16 sm:w-24 text-center">الامتحان</th>
                      <th className="py-2 px-1 sm:px-2 w-[66px] sm:w-24 text-center">الحالة</th>
                      <th className="py-2 px-2 hidden sm:table-cell">ملاحظة</th>
                    </>
                  )}

                  {workType === 'monthly' && monthlyMode === 'average_with_daily' && (
                    <>
                      <th className="py-2 px-1 sm:px-2 w-14 sm:w-20 text-center">
                        <span className="sm:hidden">امتحان</span>
                        <span className="hidden sm:inline">درجة الامتحان</span>
                      </th>
                      <th className="py-2 px-1 sm:px-2 w-10 sm:w-20 text-center">
                        <span className="sm:hidden">يومي</span>
                        <span className="hidden sm:inline">التقييم اليومي</span>
                      </th>
                      <th className="py-2 px-1 sm:px-2 w-11 sm:w-20 text-center">
                        <span className="sm:hidden">نهائي</span>
                        <span className="hidden sm:inline">النهائية</span>
                      </th>
                      <th className="py-2 px-1 sm:px-2 w-[60px] sm:w-24 text-center">الحالة</th>
                    </>
                  )}

                  {workType === 'term_effort' && (
                    <>
                      <th className="py-2 px-1 sm:px-2 w-9 sm:w-20 text-center">
                        <span className="sm:hidden">ش1</span>
                        <span className="hidden sm:inline">الشهر الأول</span>
                      </th>
                      <th className="py-2 px-1 sm:px-2 w-9 sm:w-20 text-center">
                        <span className="sm:hidden">ش2</span>
                        <span className="hidden sm:inline">الشهر الثاني</span>
                      </th>
                      <th className="py-2 px-1 sm:px-2 w-14 sm:w-24 text-center">
                        <span className="sm:hidden">السعي</span>
                        <span className="hidden sm:inline">درجة السعي</span>
                      </th>
                      <th className="py-2 px-1 sm:px-2 w-[60px] sm:w-24 text-center">الحالة</th>
                    </>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filteredViewRows.map((v, idx) => {
                  const statusMeta = getTeacherGradeStatusDisplay(v.effectiveStatus, v.recorded);
                  const hasM1 = hasRecordedScore(v.m1Row);
                  const hasM2 = hasRecordedScore(v.m2Row);
                  const hasEnteredEffort = workType === 'term_effort' && v.parsedRaw !== null;
                  const m1MissingAlert =
                    workType === 'term_effort' && !hasM1 && (hasM2 || hasEnteredEffort);
                  const m2MissingAlert =
                    workType === 'term_effort' && !hasM2 && (hasM1 || hasEnteredEffort);
                  return (
                    <tr
                      key={v.row.studentId}
                      className={`hover:bg-slate-50/80 dark:hover:bg-slate-800/30 ${
                        v.advisoryWarning
                          ? 'bg-amber-50/55 dark:bg-amber-950/20'
                          : m1MissingAlert || m2MissingAlert
                            ? 'bg-amber-50/30 dark:bg-amber-950/15'
                            : v.edit.dirty
                              ? 'bg-blue-50/40 dark:bg-blue-950/20'
                              : v.needsReview
                                ? 'bg-amber-50/40 dark:bg-amber-950/15'
                                : ''
                      }`}
                    >
                      <td className="py-1.5 px-1 sm:px-2 text-center font-mono text-[10.5px] sm:text-[11px] text-slate-400">
                        {idx + 1}
                      </td>
                      <td
                        className="py-1.5 px-1.5 sm:px-2.5 font-bold text-[11.5px] sm:text-xs text-[#0B1F3A] dark:text-slate-100"
                        title={v.row.inquiryCode}
                      >
                        <span className="line-clamp-1">{v.row.fullName}</span>
                        {v.advisoryWarning && (
                          <p className="text-[10px] font-bold text-amber-800 dark:text-amber-300 mt-0.5 flex items-center gap-1 leading-tight">
                            <AlertTriangle className="w-3 h-3 shrink-0" />
                            <span>{v.advisoryWarning.message}</span>
                          </p>
                        )}
                      </td>

                      {/* Monthly: Exam Only */}
                      {workType === 'monthly' && monthlyMode === 'exam_only' && (
                        <>
                          {(() => {
                            const isRawFail =
                              v.scoreCheck.valid && v.parsedRaw !== null && v.parsedRaw < 50;
                            return (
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
                                  className={`w-16 h-8 px-1 text-center text-xs font-extrabold rounded-lg border tabular-nums ${
                                    !v.scoreCheck.valid
                                      ? 'border-rose-500 bg-white dark:bg-slate-900 text-rose-700'
                                      : isRawFail
                                        ? 'border-[#FADCDC] dark:border-red-900/50 bg-[#FFF6F6] dark:bg-red-950/20 text-black dark:text-slate-100'
                                        : v.advisoryWarning
                                          ? 'border-amber-500 bg-white dark:bg-slate-900 text-black dark:text-slate-100'
                                          : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-black dark:text-slate-100 focus:border-[#1E4E8C]'
                                  }`}
                                />
                              </td>
                            );
                          })()}
                          <td className="py-1.5 px-2 text-center">
                            <span
                              className={`inline-flex items-center justify-center min-w-[66px] px-1.5 py-0.5 rounded-md border text-[10px] font-bold ${getStatusPillClass(
                                v.needsReview ? 'draft' : statusMeta.key
                              )}`}
                            >
                              {v.needsReview ? 'مراجعة' : statusMeta.label}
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
                          {(() => {
                            const isRawFail =
                              v.scoreCheck.valid && v.parsedRaw !== null && v.parsedRaw < 50;
                            const isDailyFail = v.dailyScaled !== null && v.dailyScaled < 50;
                            const isFinalFail =
                              v.finalCheck.valid && v.parsedFinal !== null && v.parsedFinal < 50;
                            const hasBothInputs = canEditMonthlyMergedFinalScore(
                              v.parsedRaw,
                              v.dailyScaled
                            );
                            const canEditFinal = canEdit && hasBothInputs;
                            const hasStaleFinal =
                              !hasBothInputs && (v.edit.finalInput ?? '').trim() !== '';
                            return (
                              <>
                                <td className="py-1.5 px-1 sm:px-2 text-center">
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
                                    className={`w-12 sm:w-16 h-8 px-1 text-center text-xs font-extrabold rounded-lg border tabular-nums ${
                                      !v.scoreCheck.valid
                                        ? 'border-rose-500 bg-white dark:bg-slate-900 text-rose-700'
                                        : isRawFail
                                          ? 'border-[#FADCDC] dark:border-red-900/50 bg-[#FFF6F6] dark:bg-red-950/20 text-black dark:text-slate-100'
                                          : v.advisoryWarning
                                            ? 'border-amber-500 bg-white dark:bg-slate-900 text-black dark:text-slate-100'
                                            : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-black dark:text-slate-100 focus:border-[#1E4E8C]'
                                    }`}
                                  />
                                </td>
                                <td
                                  className={`py-1.5 px-1 sm:px-2 text-center font-mono text-[11px] sm:text-[11.5px] font-bold text-black dark:text-slate-100 ${
                                    isDailyFail ? 'bg-[#FFF6F6] dark:bg-red-950/20' : ''
                                  }`}
                                >
                                  {v.dailyScaled === null ? (
                                    <span className="text-slate-400">—</span>
                                  ) : (
                                    fmtNum(v.dailyScaled)
                                  )}
                                </td>
                                <td className="py-1.5 px-1 sm:px-2 text-center">
                                  <div
                                    onClick={() => {
                                      if (canEdit && !hasBothInputs) {
                                        setFeedback({
                                          type: 'warning',
                                          message: `لا يمكن كتابة الدرجة النهائية للطالب ${v.row.fullName} إلا بعد توفر درجتي الامتحان والتقييم اليومي معاً.`,
                                        });
                                      }
                                    }}
                                    title={
                                      !hasBothInputs
                                        ? 'لا يمكن كتابة الدرجة النهائية إلا بعد توفر درجتي الامتحان والتقييم اليومي معاً'
                                        : undefined
                                    }
                                    className="inline-flex flex-col items-center gap-0.5"
                                  >
                                    <input
                                      type="text"
                                      inputMode={canEditFinal ? 'decimal' : 'none'}
                                      dir="ltr"
                                      aria-label={`الدرجة النهائية للطالب ${v.row.fullName}`}
                                      placeholder={
                                        hasBothInputs && v.computedAvg !== null
                                          ? String(v.computedAvg)
                                          : '—'
                                      }
                                      disabled={!canEditFinal}
                                      value={v.edit.finalInput}
                                      onChange={(e) => {
                                        const nextVal = e.target.value;
                                        patchEdit(v.row.studentId, {
                                          finalInput: nextVal,
                                          calcAppliedLocally: false,
                                        });
                                        const nextChk = validateScoreInput(nextVal, maxScore);
                                        if (
                                          nextVal.trim() !== '' &&
                                          nextChk.valid &&
                                          nextChk.score !== null &&
                                          v.computedAvg !== null
                                        ) {
                                          const enteredR = roundIraqiHalfUp(nextChk.score);
                                          if (enteredR !== v.computedAvg) {
                                            setFeedback({
                                              type: 'warning',
                                              message: `تنبيه للطالب ${v.row.fullName}: حاصل جمع وقسمة الدرجتين (${fmtNum(v.parsedRaw)} و ${fmtNum(v.dailyScaled)}) هو ${v.computedAvg} وليس ${enteredR}.`,
                                            });
                                          } else {
                                            setFeedback((prev) =>
                                              prev?.type === 'warning' ? null : prev
                                            );
                                          }
                                        } else if (nextVal.trim() === '') {
                                          setFeedback((prev) =>
                                            prev?.type === 'warning' ? null : prev
                                          );
                                        }
                                      }}
                                      className={`w-12 sm:w-16 h-8 px-1 text-center text-xs font-extrabold rounded-lg border tabular-nums placeholder:font-semibold placeholder:text-slate-400/90 dark:placeholder:text-slate-500 ${
                                        !hasBothInputs
                                          ? 'border-slate-200 dark:border-slate-800 bg-slate-100/80 dark:bg-slate-800/60 text-slate-400 cursor-not-allowed pointer-events-none'
                                          : !v.finalCheck.valid
                                            ? 'border-rose-500 bg-white dark:bg-slate-900 text-rose-700'
                                            : v.advisoryWarning?.kind === 'monthly_merge_mismatch'
                                              ? 'border-amber-500 bg-amber-50/70 dark:bg-amber-950/35 text-black dark:text-slate-100'
                                              : isFinalFail
                                                ? 'border-[#FADCDC] dark:border-red-900/50 bg-[#FFF6F6] dark:bg-red-950/20 text-black dark:text-slate-100'
                                                : v.edit.calcAppliedLocally
                                                  ? 'border-[#1E4E8C] bg-blue-50/50 text-black dark:bg-blue-950/40 dark:text-slate-100'
                                                  : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-black dark:text-slate-100 focus:border-[#1E4E8C]'
                                      }`}
                                    />
                                    {hasStaleFinal && canEdit && (
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          patchEdit(v.row.studentId, {
                                            finalInput: '',
                                            calcAppliedLocally: false,
                                            pendingCalculatedScore: null,
                                          });
                                        }}
                                        className="text-[9.5px] font-bold text-rose-700 hover:text-rose-900 underline cursor-pointer leading-none"
                                      >
                                        إلغاء القيمة
                                      </button>
                                    )}
                                  </div>
                                </td>
                              </>
                            );
                          })()}
                          <td className="py-1.5 px-1 sm:px-2 text-center">
                            <span
                              className={`inline-flex items-center justify-center min-w-[52px] sm:min-w-[66px] px-1 sm:px-1.5 py-0.5 rounded-md border text-[9.5px] sm:text-[10px] font-bold whitespace-nowrap ${getStatusPillClass(
                                v.needsReview ? 'draft' : statusMeta.key
                              )}`}
                            >
                              {v.needsReview ? 'مراجعة' : statusMeta.label}
                            </span>
                          </td>
                        </>
                      )}

                      {/* Term Effort: Unified Manual + Auto (highlights missing month without blocking) */}
                      {workType === 'term_effort' && (
                        <>
                          {(() => {
                            const isM1Fail =
                              hasM1 && v.m1Row!.score !== null && v.m1Row!.score < 50;
                            const isM2Fail =
                              hasM2 && v.m2Row!.score !== null && v.m2Row!.score < 50;
                            const isEffortFail =
                              v.scoreCheck.valid && v.parsedRaw !== null && v.parsedRaw < 50;
                            return (
                              <>
                                <td
                                  className={`py-1.5 px-1 sm:px-2 text-center font-mono text-[11px] sm:text-[11.5px] ${
                                    isM1Fail ? 'bg-[#FFF6F6] dark:bg-red-950/20' : ''
                                  }`}
                                >
                                  {hasM1 ? (
                                    <span className="font-bold text-black dark:text-slate-100">
                                      {fmtNum(v.m1Row!.score)}
                                    </span>
                                  ) : m1MissingAlert ? (
                                    <span
                                      title="درجة الشهر الأول غير متوفرة"
                                      className="inline-flex items-center justify-center min-w-[26px] h-6 px-1 rounded-md border border-amber-400 bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:border-amber-600 dark:text-amber-200 font-bold"
                                    >
                                      —
                                    </span>
                                  ) : (
                                    <span className="text-slate-400">—</span>
                                  )}
                                </td>
                                <td
                                  className={`py-1.5 px-1 sm:px-2 text-center font-mono text-[11px] sm:text-[11.5px] ${
                                    isM2Fail ? 'bg-[#FFF6F6] dark:bg-red-950/20' : ''
                                  }`}
                                >
                                  {hasM2 ? (
                                    <span className="font-bold text-black dark:text-slate-100">
                                      {fmtNum(v.m2Row!.score)}
                                    </span>
                                  ) : m2MissingAlert ? (
                                    <span
                                      title="درجة الشهر الثاني غير متوفرة"
                                      className="inline-flex items-center justify-center min-w-[26px] h-6 px-1 rounded-md border border-amber-400 bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:border-amber-600 dark:text-amber-200 font-bold"
                                    >
                                      —
                                    </span>
                                  ) : (
                                    <span className="text-slate-400">—</span>
                                  )}
                                </td>
                                <td className="py-1.5 px-1 sm:px-2 text-center">
                                  <input
                                    type="text"
                                    inputMode="decimal"
                                    dir="ltr"
                                    aria-label={`سعي الطالب ${v.row.fullName}`}
                                    placeholder={
                                      v.effortCalc?.computedScore !== null &&
                                      v.effortCalc?.computedScore !== undefined
                                        ? String(v.effortCalc.computedScore)
                                        : '—'
                                    }
                                    disabled={!canEdit}
                                    value={v.edit.rawInput}
                                    onChange={(e) =>
                                      patchEdit(v.row.studentId, {
                                        rawInput: e.target.value,
                                        calcAppliedLocally: false,
                                      })
                                    }
                                    className={`w-12 sm:w-16 h-8 px-1 text-center text-xs font-extrabold rounded-lg border tabular-nums placeholder:text-[#1E4E8C]/60 dark:placeholder:text-blue-300/60 ${
                                      !v.scoreCheck.valid
                                        ? 'border-rose-500 bg-white dark:bg-slate-900 text-rose-700'
                                        : isEffortFail
                                          ? 'border-[#FADCDC] dark:border-red-900/50 bg-[#FFF6F6] dark:bg-red-950/20 text-black dark:text-slate-100'
                                          : v.advisoryWarning
                                            ? 'border-amber-500 bg-white dark:bg-slate-900 text-black dark:text-slate-100'
                                            : v.edit.calcAppliedLocally
                                              ? 'border-[#1E4E8C] bg-blue-50/50 text-black dark:bg-blue-950/40 dark:text-slate-100'
                                              : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-black dark:text-slate-100 focus:border-[#1E4E8C]'
                                    }`}
                                  />
                                </td>
                              </>
                            );
                          })()}
                          <td className="py-1.5 px-1 sm:px-2 text-center">
                            <span
                              className={`inline-flex items-center justify-center min-w-[52px] sm:min-w-[66px] px-1 sm:px-1.5 py-0.5 rounded-md border text-[9.5px] sm:text-[10px] font-bold whitespace-nowrap ${getStatusPillClass(
                                v.needsReview ? 'draft' : statusMeta.key
                              )}`}
                            >
                              {v.needsReview ? 'مراجعة' : statusMeta.label}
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
