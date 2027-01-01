import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type KeyboardEvent,
} from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Award,
  Calculator,
  CheckCircle2,
  CloudOff,
  Download,
  Eye,
  EyeOff,
  FileSpreadsheet,
  GraduationCap,
  History,
  Layers,
  Loader2,
  Lock,
  PenLine,
  RefreshCw,
  Save,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  Upload,
} from 'lucide-react';
import { apiDownload, apiFetch } from '../../lib/api.ts';
import { getClassColorTheme } from '../../lib/classColors.ts';
import {
  isSubjectExcludedForClass,
  isTeacherAllowedExamName,
  matchIraqiExamSlot,
  sortStudentsAlphabetically,
  validateScoreInput,
  type NormalizedExemptionImport,
} from '../../lib/gradeRules.ts';
import {
  buildGradesSheetCacheKey,
  loadOfflineScopedData,
  saveOfflineScopedData,
} from '../../lib/offlineCache.ts';
import {
  buildDirtyGradeBatchPayload,
  buildLocalDraftKey,
  clearLocalDraftEntries,
  clearLocalDraftEntryIfMatches,
  clearLocalDraftKey,
  computeCommittedGradeCounts,
  diffModifiedAdminGradeRows,
  diffModifiedExemptRows,
  diffModifiedQualRows,
  flushLocalDraftSnapshot,
  readLocalDraftMap,
  rehydrateLocalDraftMapFromIndexedDB,
  writeLocalDraftBatch,
  writeLocalDraftEntry,
} from '../../lib/silentLocalDrafts.ts';
import { useUnsavedDraftProtection } from '../../lib/useUnsavedDraftProtection.ts';
import { saveWithOfflineFallback } from '../../lib/offlineSync.ts';
import { saveGradesBatchToFirestore } from '../../lib/firestoreStore.ts';
import { emitStudentGradeNotifications } from '../../lib/notificationsService.ts';
import { parseSpreadsheetBuffer } from '../../lib/spreadsheet.ts';
import { useUndo } from '../../lib/undoManager.tsx';
import { PendingDraftBanner } from './PendingDraftBanner.tsx';
import {
  MINISTERIAL_QUAL_EXAM_ID,
  buildExemptionRegisterRows,
  buildQualificationRegisterRows,
  buildStudentSlotScoresMap,
  computeAdminEffortEvaluation,
  computeFinalGradeRowEvaluation,
  getAdminEffortTargetKey,
  getAdminEffortTitle,
  resolveAdminEffortExamKind,
  resolveFinalExamExemptionEval,
  type AdminEffortEvaluation,
  type FinalExamExemptionEval,
  type FinalGradeRowEvaluation,
} from '../../lib/adminEffortRules.ts';
import {
  checkGradeConsistency,
  evaluateValidationGate,
} from '../../lib/validationRules.ts';
import { SectionIconBadge } from './SectionIconBadge.tsx';
import {
  ValidationFeedbackPanel,
  ValidationOverrideAuditModal,
} from './ValidationFeedbackPanel.tsx';
import {
  GRADE_STATUS_LABELS,
  type AcademicYear,
  type AdminUser,
  type EffortCalculationResult,
  type EffortCalculationTarget,
  type Exam,
  type ExemptionDecision,
  type GradeConsistencyComparison,
  type GradeRecord,
  type GradeStatus,
  type ImportPreviewResponse,
  type MinisterialDecision,
  type PublishedGradeNotificationItem,
  type SchoolClass,
  type SchoolSettings,
  type Section,
  type Student,
  type Subject,
  type ValidationIssue,
} from '../../types/school.ts';
import { ActionMenu } from '../ui/ActionMenu.tsx';
import { RegisterA4Modal } from './RegisterA4Modal.tsx';
import { TeacherGradesWorkspace } from './TeacherGradesWorkspace.tsx';

function parseNumericScore(raw: string | number | null | undefined): number | null {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const num = Number(trimmed);
  return Number.isFinite(num) ? num : null;
}

interface BatchRow {
  studentId: number;
  fullName: string;
  inquiryCode: string;
  sectionName: string;
  gradeId: number | null;
  score: string;
  status: GradeStatus;
  notes: string;
  updatedBy: string | null;
  updatedAt: string | null;
}

interface QualGridRow {
  sequence: number;
  studentId: number;
  fullName: string;
  inquiryCode: string;
  sectionName: string;
  annualEffortBySubject: Record<number, number | null>;
  subjectDecisions: Record<number, MinisterialDecision | null>;
  overallDecision: MinisterialDecision | null;
  overallStatus: 'draft' | 'published';
  overallNotes: string;
}

interface QualImportPreviewNormalized {
  studentId: number;
  studentName: string;
  inquiryCode: string;
  overallDecision: MinisterialDecision | null;
  subjectDecisions: Array<{ subjectId: number; subjectName: string; decision: MinisterialDecision }>;
}

interface ExemptionGridRow {
  sequence: number;
  studentId: number;
  fullName: string;
  inquiryCode: string;
  sectionName: string;
  annualEffortBySubject: Record<number, number | null>;
  subjectDecisions: Record<number, ExemptionDecision | null>;
  subjectTypes: Record<number, 'individual' | 'general'>;
  overallDecision: ExemptionDecision | null;
  annualAverage: number | null;
  overallStatus: 'draft' | 'published';
}

interface NormalizedGradePreview {
  studentId: number;
  studentName: string;
  inquiryCode: string;
  subjectId: number;
  subjectName: string;
  examId: number;
  examName: string;
  score: number;
  notes: string;
}

interface SavedRowSnapshot {
  score: string;
  status: GradeStatus;
  notes: string;
}

interface GradesTabProps {
  admin: AdminUser;
  classes: SchoolClass[];
  sections: Section[];
  subjects: Subject[];
  exams: Exam[];
  students?: Student[];
  settings?: SchoolSettings;
  selectedYearId?: number | null;
  selectedYear?: AcademicYear | null;
  canEdit: boolean;
  canPublish: boolean;
  syncVersion?: number;
  onChanged: (opts?: { silent?: boolean }) => void;
}

export function GradesTab({
  admin,
  classes,
  sections,
  subjects,
  exams,
  students = [],
  settings,
  selectedYearId = null,
  selectedYear = null,
  canEdit,
  canPublish,
  syncVersion = 0,
  onChanged,
}: GradesTabProps) {
  const { pushUndo } = useUndo();
  const isTeacher = admin.role === 'teacher';
  const assignments = admin.assignments ?? [];

  // Scope available classes to teacher's assignments when role === 'teacher'
  const allowedClasses = useMemo(() => {
    if (!isTeacher) return classes;
    const assignedClassIds = new Set(assignments.map((a) => a.classId));
    return classes.filter((c) => assignedClassIds.has(c.id));
  }, [isTeacher, classes, assignments]);

  const [classId, setClassId] = useState<string>(
    allowedClasses[0] ? String(allowedClasses[0].id) : ''
  );

  useEffect(() => {
    if (allowedClasses.length > 0 && !allowedClasses.some((c) => String(c.id) === classId)) {
      setClassId(String(allowedClasses[0].id));
    }
  }, [allowedClasses, classId]);

  const selectedClassObj = useMemo(
    () => classes.find((c) => String(c.id) === classId) ?? null,
    [classes, classId]
  );

  // Scope available subjects based on teacher's assignments & exclude Grade 6 Computer
  const allowedSubjects = useMemo(() => {
    const activeSubjects = subjects.filter(
      (s) =>
        s.isActive &&
        (s.classId === null || s.classId === Number(classId)) &&
        !isSubjectExcludedForClass(s.name, selectedClassObj?.name, selectedClassObj?.isMinisterial)
    );
    if (!isTeacher) return activeSubjects.length > 0 ? activeSubjects : subjects;
    const assignedSubIds = new Set(
      assignments.filter((a) => a.classId === Number(classId)).map((a) => a.subjectId)
    );
    return subjects.filter(
      (s) =>
        assignedSubIds.has(s.id) &&
        !isSubjectExcludedForClass(s.name, selectedClassObj?.name, selectedClassObj?.isMinisterial)
    );
  }, [isTeacher, subjects, assignments, classId, selectedClassObj]);

  const [subjectId, setSubjectId] = useState<string>(
    allowedSubjects[0] ? String(allowedSubjects[0].id) : ''
  );

  useEffect(() => {
    if (allowedSubjects.length > 0 && !allowedSubjects.some((s) => String(s.id) === subjectId)) {
      setSubjectId(String(allowedSubjects[0].id));
    }
  }, [allowedSubjects, subjectId]);

  // Teachers are strictly restricted to the 6 Monthly & Semester Effort exams.
  // For Grade 6 ministerial classes, remove "الامتحان النهائي" and "الدرجة النهائية" (only "التأهيل الوزاري" applies).
  const allowedExams = useMemo(() => {
    if (isTeacher) {
      return exams.filter((ex) => isTeacherAllowedExamName(ex.name));
    }
    if (selectedClassObj?.isMinisterial) {
      return exams.filter((ex) => {
        const slot = matchIraqiExamSlot(ex.name);
        return slot !== 'finalExam' && slot !== 'finalGrade';
      });
    }
    return exams;
  }, [isTeacher, exams, selectedClassObj?.isMinisterial]);

  const [examId, setExamId] = useState<string>(
    allowedExams[0] ? String(allowedExams[0].id) : ''
  );

  useEffect(() => {
    if (!isTeacher && selectedClassObj?.isMinisterial && examId === MINISTERIAL_QUAL_EXAM_ID) {
      return;
    }
    if (allowedExams.length > 0 && !allowedExams.some((e) => String(e.id) === examId)) {
      setExamId(String(allowedExams[0].id));
    }
  }, [allowedExams, examId, isTeacher, selectedClassObj?.isMinisterial]);

  // Scope available sections for selected class + subject
  const canViewAllSections = useMemo(() => {
    if (!isTeacher) return true;
    return assignments.some(
      (a) =>
        a.classId === Number(classId) &&
        a.subjectId === Number(subjectId) &&
        a.sectionId === null
    );
  }, [isTeacher, assignments, classId, subjectId]);

  const filteredSections = useMemo(() => {
    const classSecs = sections.filter((s) => s.classId === Number(classId));
    if (!isTeacher) return classSecs;
    if (canViewAllSections) return classSecs;
    const assignedSecIds = new Set(
      assignments
        .filter((a) => a.classId === Number(classId) && a.subjectId === Number(subjectId) && a.sectionId !== null)
        .map((a) => a.sectionId!)
    );
    return classSecs.filter((s) => assignedSecIds.has(s.id));
  }, [sections, classId, isTeacher, canViewAllSections, assignments, subjectId]);

  const [sectionId, setSectionId] = useState<string>('');

  const effectiveSectionId = useMemo(() => {
    if (sectionId === 'all' && canViewAllSections) return 'all';
    if (filteredSections.some((s) => String(s.id) === sectionId)) return sectionId;
    if (canViewAllSections) return 'all';
    return filteredSections[0] ? String(filteredSections[0].id) : '';
  }, [sectionId, canViewAllSections, filteredSections]);

  // Mode toggle: manual vs unified batch import/export vs Grade 6 qual vs non-ministerial exemptions
  const [entryMode, setEntryMode] = useState<'manual' | 'batch' | 'qual' | 'exemptions'>('manual');
  const [showStudentsTable, setShowStudentsTable] = useState<boolean>(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [maxScore, setMaxScore] = useState<number>(100);
  const [rows, setRows] = useState<BatchRow[]>([]);
  const [dirtyStudentIds, setDirtyStudentIds] = useState<number[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [autoSaveStatus, setAutoSaveStatus] = useState<'idle' | 'saving' | 'saved' | 'offline' | 'error'>('idle');
  const [autoSaveNote, setAutoSaveNote] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(
    null
  );
  const [yearSnapshotGrades, setYearSnapshotGrades] = useState<GradeRecord[]>([]);
  const [manualOverrideReason, setManualOverrideReason] = useState('');
  const [showAuditModal, setShowAuditModal] = useState(false);
  const [showRegisterModal, setShowRegisterModal] = useState<'exemption' | 'qualification' | null>(null);
  const [manualExemptOverrides, setManualExemptOverrides] = useState<Record<string, boolean>>({});

  // Unified Batch Excel state
  const [batchSubjectScope, setBatchSubjectScope] = useState<'selected' | 'all'>('selected');
  const [batchRawRows, setBatchRawRows] = useState<Record<string, string>[]>([]);
  const [batchFileName, setBatchFileName] = useState('');
  const [batchOverrideReason, setBatchOverrideReason] = useState('');
  const [batchPreview, setBatchPreview] =
    useState<ImportPreviewResponse<NormalizedGradePreview> | null>(null);
  const [batchTargetStatus, setBatchTargetStatus] = useState<'draft' | 'published'>('draft');
  const [downloadingTemplate, setDownloadingTemplate] = useState(false);

  // Explicit Effort & Final Grade calculation (teachers: sem1/sem2 only)
  const [showEffortCalc, setShowEffortCalc] = useState(false);
  const [calcTarget, setCalcTarget] = useState<EffortCalculationTarget>(
    isTeacher ? 'bothTerms' : 'all'
  );
  const [calcSubjectScope, setCalcSubjectScope] = useState<'all' | 'selected'>(
    isTeacher ? 'selected' : 'all'
  );
  const [calcRequirePublished, setCalcRequirePublished] = useState(false);
  const [calcTargetStatus, setCalcTargetStatus] = useState<'draft' | 'published'>('draft');
  const [calculating, setCalculating] = useState(false);

  // Grade 6 Ministerial Qualification state
  const [qualLoading, setQualLoading] = useState(false);
  const [qualSaving, setQualSaving] = useState(false);
  const [qualSubjects, setQualSubjects] = useState<Subject[]>([]);
  const [qualRows, setQualRows] = useState<QualGridRow[]>([]);
  const [qualDirty, setQualDirty] = useState(false);
  const [qualRuleInfo, setQualRuleInfo] = useState<{ maxFail: number; bonus: number }>({
    maxFail: selectedYear?.grade6MaxFailSubjects ?? 3,
    bonus: selectedYear?.grade6DecisionBonus ?? 10,
  });
  const [qualCalcStatus, setQualCalcStatus] = useState<'draft' | 'published'>('draft');
  const [qualImportRawRows, setQualImportRawRows] = useState<Record<string, string>[]>([]);
  const [qualImportPreview, setQualImportPreview] =
    useState<ImportPreviewResponse<QualImportPreviewNormalized> | null>(null);
  const [qualImportStatus, setQualImportStatus] = useState<'draft' | 'published'>('draft');

  // Non-Ministerial Iraqi Exemptions state (Individual >=90 & General >=85 / Min >=75)
  const [exemptLoading, setExemptLoading] = useState(false);
  const [exemptSaving, setExemptSaving] = useState(false);
  const [exemptIsMinisterial, setExemptIsMinisterial] = useState(false);
  const [exemptSubjects, setExemptSubjects] = useState<Subject[]>([]);
  const [exemptRows, setExemptRows] = useState<ExemptionGridRow[]>([]);
  const [exemptDirty, setExemptDirty] = useState(false);
  const [exemptRules, setExemptRules] = useState<{
    generalMinAvg: number;
    minSubject: number;
    individualMin: number;
  }>({
    generalMinAvg: selectedYear?.exemptionGeneralMinAvg ?? 85,
    minSubject: selectedYear?.exemptionMinSubject ?? 75,
    individualMin: selectedYear?.exemptionIndividualMin ?? 90,
  });
  const [exemptCalcStatus, setExemptCalcStatus] = useState<'draft' | 'published'>('draft');
  const [exemptImportRawRows, setExemptImportRawRows] = useState<Record<string, string>[]>([]);
  const [exemptImportPreview, setExemptImportPreview] =
    useState<ImportPreviewResponse<NormalizedExemptionImport> | null>(null);
  const [exemptImportStatus, setExemptImportStatus] = useState<'draft' | 'published'>('draft');
  const [qualCalcSummary, setQualCalcSummary] = useState<{
    qualifiedCount: number;
    notQualifiedCount: number;
    incompleteCount: number;
    status: 'draft' | 'published';
  } | null>(null);
  const [exemptCalcSummary, setExemptCalcSummary] = useState<{
    processedStudents: number;
    generalCount: number;
    individualCount: number;
    status: 'draft' | 'published';
  } | null>(null);

  const [qualAutoState, setQualAutoState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [exemptAutoState, setExemptAutoState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [manualRestoredDraft, setManualRestoredDraft] = useState(false);
  const [qualRestoredDraft, setQualRestoredDraft] = useState(false);
  const [exemptRestoredDraft, setExemptRestoredDraft] = useState(false);
  const qualEditVersionRef = useRef(0);
  const exemptEditVersionRef = useRef(0);
  const qualRowsRef = useRef<QualGridRow[]>([]);
  qualRowsRef.current = qualRows;
  const qualSubjectsRef = useRef<Subject[]>([]);
  qualSubjectsRef.current = qualSubjects;
  const qualSavedSnapshotRef = useRef<
    Record<
      number,
      {
        studentId: number;
        overallDecision: MinisterialDecision | null;
        overallNotes: string;
        subjectDecisions: Record<number, MinisterialDecision | null>;
      }
    >
  >({});
  const exemptRowsRef = useRef<ExemptionGridRow[]>([]);
  exemptRowsRef.current = exemptRows;
  const exemptSavedSnapshotRef = useRef<
    Record<
      number,
      {
        studentId: number;
        overallDecision: ExemptionDecision | null;
        subjectDecisions: Record<number, ExemptionDecision | null>;
        subjectTypes: Record<number, 'individual' | 'general'>;
      }
    >
  >({});

  const selectedExamObj = useMemo(
    () => allowedExams.find((e) => String(e.id) === examId) ?? null,
    [allowedExams, examId]
  );
  const selectedSubjectObj = useMemo(
    () => allowedSubjects.find((s) => String(s.id) === subjectId) ?? null,
    [allowedSubjects, subjectId]
  );

  const classTheme = useMemo(
    () => getClassColorTheme(selectedClassObj?.name || classId),
    [selectedClassObj, classId]
  );

  const isMinisterialQualSelected = useMemo(
    () => !isTeacher && Boolean(selectedClassObj?.isMinisterial) && examId === MINISTERIAL_QUAL_EXAM_ID,
    [examId, isTeacher, selectedClassObj?.isMinisterial]
  );

  const isFinalExamSelected = useMemo(() => {
    if (isTeacher || selectedClassObj?.isMinisterial || !selectedExamObj) return false;
    return matchIraqiExamSlot(selectedExamObj.name) === 'finalExam';
  }, [isTeacher, selectedClassObj?.isMinisterial, selectedExamObj]);

  const isFinalGradeSelected = useMemo(() => {
    if (isTeacher || selectedClassObj?.isMinisterial || !selectedExamObj) return false;
    return matchIraqiExamSlot(selectedExamObj.name) === 'finalGrade';
  }, [isTeacher, selectedClassObj?.isMinisterial, selectedExamObj]);

  const finalGradeExamObj = useMemo(
    () => exams.find((e) => matchIraqiExamSlot(e.name) === 'finalGrade') ?? null,
    [exams]
  );

  const isSecondRoundSelected = useMemo(() => {
    if (!selectedExamObj || isMinisterialQualSelected) return false;
    return (
      matchIraqiExamSlot(selectedExamObj.name) === 'secondRound' ||
      selectedExamObj.name.includes('الدور الثاني')
    );
  }, [selectedExamObj, isMinisterialQualSelected]);

  const activeEffortKind = useMemo(() => {
    if (isTeacher || isMinisterialQualSelected || !selectedExamObj) return null;
    return resolveAdminEffortExamKind(selectedExamObj.name);
  }, [isTeacher, isMinisterialQualSelected, selectedExamObj]);

  const examsById = useMemo(() => {
    const map = new Map<number, Exam>();
    for (const ex of exams) map.set(ex.id, ex);
    return map;
  }, [exams]);

  const classSubjectsForEval = useMemo(() => {
    if (!selectedClassObj) return allowedSubjects;
    const filtered = subjects.filter(
      (s) =>
        s.isActive &&
        (s.classId === null || s.classId === selectedClassObj.id) &&
        !isSubjectExcludedForClass(s.name, selectedClassObj.name, selectedClassObj.isMinisterial)
    );
    return filtered.length > 0 ? filtered : allowedSubjects;
  }, [allowedSubjects, selectedClassObj, subjects]);

  const activeExemptionRules = useMemo(
    () => ({
      generalMinAvg: selectedYear?.exemptionGeneralMinAvg ?? exemptRules.generalMinAvg ?? 85,
      minSubject: selectedYear?.exemptionMinSubject ?? exemptRules.minSubject ?? 75,
      individualMin: selectedYear?.exemptionIndividualMin ?? exemptRules.individualMin ?? 90,
    }),
    [exemptRules.generalMinAvg, exemptRules.individualMin, exemptRules.minSubject, selectedYear]
  );

  const activeGrade6Rules = useMemo(
    () => ({
      maxFailSubjects: selectedYear?.grade6MaxFailSubjects ?? qualRuleInfo.maxFail ?? 3,
      decisionBonus: selectedYear?.grade6DecisionBonus ?? qualRuleInfo.bonus ?? 10,
    }),
    [qualRuleInfo.bonus, qualRuleInfo.maxFail, selectedYear]
  );

  const scoreInputRefs = useRef<Array<HTMLInputElement | null>>([]);
  const savedSnapshotRef = useRef<Record<number, SavedRowSnapshot>>({});
  const [snapshotVersion, setSnapshotVersion] = useState(0);
  const bumpSnapshotVersion = useCallback(() => {
    setSnapshotVersion((v) => v + 1);
  }, []);
  const rowsRef = useRef<BatchRow[]>([]);
  rowsRef.current = rows;
  const activeContextRef = useRef<string>('');
  const savingRef = useRef<boolean>(false);
  savingRef.current = saving;

  const buildBatchContextKey = useCallback(
    () => `${selectedYearId ?? 'cur'}:${classId}:${effectiveSectionId}:${subjectId}:${examId}`,
    [selectedYearId, classId, effectiveSectionId, subjectId, examId]
  );

  const loadBatch = useCallback(
    async (preserveFeedback = false) => {
      if (!classId || !effectiveSectionId || !subjectId || !examId || examId === MINISTERIAL_QUAL_EXAM_ID) {
        setRows([]);
        savedSnapshotRef.current = {};
        bumpSnapshotVersion();
        setDirtyStudentIds([]);
        return;
      }
      const ctxKey = buildBatchContextKey();
      activeContextRef.current = ctxKey;
      const cacheKey = buildGradesSheetCacheKey({
        yearId: selectedYearId,
        classId,
        sectionId: effectiveSectionId,
        subjectId,
        examId,
      });
      const draftKey = buildLocalDraftKey({
        kind: 'admin_grades',
        owner: admin.username,
        yearId: selectedYearId,
        classId,
        sectionId: effectiveSectionId,
        subjectId,
        examId,
      });
      const cachedSheet = loadOfflineScopedData<{
        maxScore: number;
        rows: BatchRow[];
      }>(cacheKey);

      const mergeLocalDraftMap = (
        baseRows: BatchRow[],
        stored: Record<string, { value: { score: string; status: GradeStatus; notes: string }; updatedAt: number }>
      ): { merged: BatchRow[]; dirtyIds: number[] } => {
        const merged = baseRows.map((r) => {
          const d = stored[String(r.studentId)]?.value;
          if (!d) return r;
          return {
            ...r,
            score: d.score ?? r.score,
            status: d.status ?? r.status,
            notes: d.notes ?? r.notes,
          };
        });
        const snapById: Record<number, SavedRowSnapshot> = {};
        for (const r of baseRows) {
          snapById[r.studentId] = { score: r.score, status: r.status, notes: r.notes };
        }
        const dirtyIds = diffModifiedAdminGradeRows(merged, snapById).map((r) => r.studentId);
        return { merged, dirtyIds };
      };

      // Only show loading spinner on a genuinely uncached foreground scope switch
      if (!preserveFeedback && !cachedSheet) {
        setLoading(true);
      }
      if (!preserveFeedback) {
        setFeedback(null);
        setAutoSaveStatus('idle');
        setAutoSaveNote(null);
        setManualRestoredDraft(false);
      }
      if (cachedSheet && !preserveFeedback) {
        setMaxScore(cachedSheet.maxScore);
        const snap: Record<number, SavedRowSnapshot> = {};
        for (const r of cachedSheet.rows) {
          snap[r.studentId] = { score: r.score, status: r.status, notes: r.notes };
        }
        savedSnapshotRef.current = snap;
        bumpSnapshotVersion();
        const lsStored = readLocalDraftMap<{ score: string; status: GradeStatus; notes: string }>(draftKey);
        const { merged, dirtyIds } = mergeLocalDraftMap(cachedSheet.rows, lsStored);
        setRows(merged);
        setDirtyStudentIds(dirtyIds);
        if (dirtyIds.length > 0) setManualRestoredDraft(true);
      }

      try {
        const yearQs = selectedYearId ? `&yearId=${selectedYearId}` : '';
        const data = await apiFetch<{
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
            updatedBy: string | null;
            updatedAt: string | null;
          }>;
        }>(
          `/api/admin/grades/batch?classId=${classId}&sectionId=${effectiveSectionId}&subjectId=${subjectId}&examId=${examId}${yearQs}`
        );
        if (activeContextRef.current !== ctxKey) return;
        setMaxScore(data.subject.maxScore);
        const mapped: BatchRow[] = sortStudentsAlphabetically(data.rows).map((r) => ({
          ...r,
          score: r.score === null || r.score === undefined ? '' : String(r.score),
        }));
        const snap: Record<number, SavedRowSnapshot> = {};
        for (const r of mapped) {
          snap[r.studentId] = { score: r.score, status: r.status, notes: r.notes };
        }
        savedSnapshotRef.current = snap;
        bumpSnapshotVersion();
        saveOfflineScopedData(cacheKey, {
          maxScore: data.subject.maxScore,
          rows: mapped,
        });
        const mergedDraftStored = await rehydrateLocalDraftMapFromIndexedDB<{
          score: string;
          status: GradeStatus;
          notes: string;
        }>(draftKey);
        if (activeContextRef.current !== ctxKey) return;
        const { merged, dirtyIds } = mergeLocalDraftMap(mapped, mergedDraftStored);
        setRows(merged);
        setDirtyStudentIds(dirtyIds);
        if (dirtyIds.length > 0) {
          setManualRestoredDraft(true);
          setAutoSaveStatus('offline');
          setAutoSaveNote(`مسودة محلية (${dirtyIds.length})`);
        } else {
          setManualRestoredDraft(false);
        }
      } catch (err: any) {
        if (cachedSheet) {
          setAutoSaveNote('تم استعراض الدرجات من التخزين المحلي لعدم توفر اتصال.');
        } else {
          setFeedback({ type: 'error', message: err?.message || 'تعذر تحميل جدول الدرجات.' });
          setRows([]);
          savedSnapshotRef.current = {};
          bumpSnapshotVersion();
        }
      } finally {
        setLoading(false);
      }
    },
    [admin.username, buildBatchContextKey, classId, effectiveSectionId, examId, selectedYearId, subjectId]
  );

  const loadYearSnapshot = useCallback(async () => {
    try {
      const qs = selectedYearId ? `?yearId=${selectedYearId}` : '';
      const res = await apiFetch<{ grades: GradeRecord[] }>(
        `/api/admin/grades/year-snapshot${qs}`
      );
      setYearSnapshotGrades(res.grades || []);
    } catch {
      // Non-fatal if offline
    }
  }, [selectedYearId]);

  useEffect(() => {
    void loadBatch();
  }, [loadBatch]);

  useEffect(() => {
    void loadYearSnapshot();
  }, [loadYearSnapshot]);

  useEffect(() => {
    if (syncVersion <= 0) return;
    if (entryMode === 'manual' && dirtyStudentIds.length === 0 && !saving) {
      void loadBatch(true);
      void loadYearSnapshot();
    }
  }, [syncVersion, entryMode, dirtyStudentIds.length, saving, loadBatch, loadYearSnapshot]);

  const loadQualificationGrid = useCallback(
    async (preserveFeedback = false) => {
      if (isTeacher || !classId) {
        setQualRows([]);
        qualSavedSnapshotRef.current = {};
        setQualDirty(false);
        return;
      }
      setQualLoading(true);
      if (!preserveFeedback) {
        setFeedback(null);
        setQualRestoredDraft(false);
      }
      setQualDirty(false);
      const qualDraftKey = buildLocalDraftKey({
        kind: 'qual',
        owner: admin.username,
        yearId: selectedYearId,
        classId,
        sectionId: effectiveSectionId || 'all',
      });
      try {
        const qs = new URLSearchParams({
          ...(selectedYearId ? { yearId: String(selectedYearId) } : {}),
          classId,
          sectionId: effectiveSectionId || 'all',
        }).toString();
        const data = await apiFetch<{
          academicYear: AcademicYear;
          subjects: Subject[];
          rows: Array<{
            sequence: number;
            studentId: number;
            fullName: string;
            inquiryCode: string;
            sectionName: string;
            annualEffortBySubject: Record<number, number | null>;
            subjectQualificationBySubject: Record<
              number,
              { decision: MinisterialDecision | null }
            >;
            overallQualification: {
              decision: MinisterialDecision | null;
              status: 'draft' | 'published';
              notes: string;
            };
          }>;
        }>(`/api/admin/grade6-qualification?${qs}`);

        setQualSubjects(data.subjects ?? []);
        if (data.academicYear) {
          setQualRuleInfo({
            maxFail: data.academicYear.grade6MaxFailSubjects,
            bonus: data.academicYear.grade6DecisionBonus,
          });
        }
        const mappedRows: QualGridRow[] = sortStudentsAlphabetically(data.rows ?? []).map((r, idx) => {
          const subMap: Record<number, MinisterialDecision | null> = {};
          for (const sub of data.subjects ?? []) {
            subMap[sub.id] = r.subjectQualificationBySubject?.[sub.id]?.decision ?? null;
          }
          return {
            sequence: idx + 1,
            studentId: r.studentId,
            fullName: r.fullName,
            inquiryCode: r.inquiryCode,
            sectionName: r.sectionName,
            annualEffortBySubject: r.annualEffortBySubject ?? {},
            subjectDecisions: subMap,
            overallDecision: r.overallQualification?.decision ?? null,
            overallStatus: r.overallQualification?.status ?? 'draft',
            overallNotes: r.overallQualification?.notes ?? '',
          };
        });
        const qualSnap: typeof qualSavedSnapshotRef.current = {};
        for (const r of mappedRows) {
          qualSnap[r.studentId] = {
            studentId: r.studentId,
            overallDecision: r.overallDecision,
            overallNotes: r.overallNotes,
            subjectDecisions: { ...r.subjectDecisions },
          };
        }
        qualSavedSnapshotRef.current = qualSnap;

        const restoredDrafts = await rehydrateLocalDraftMapFromIndexedDB<{
          overallDecision: MinisterialDecision | null;
          overallNotes: string;
          subjectDecisions: Record<number, MinisterialDecision | null>;
        }>(qualDraftKey);

        const mergedRows = mappedRows.map((r) => {
          const d = restoredDrafts[String(r.studentId)]?.value;
          if (!d) return r;
          return {
            ...r,
            overallDecision: d.overallDecision !== undefined ? d.overallDecision : r.overallDecision,
            overallNotes: d.overallNotes !== undefined ? d.overallNotes : r.overallNotes,
            subjectDecisions: d.subjectDecisions
              ? { ...r.subjectDecisions, ...d.subjectDecisions }
              : r.subjectDecisions,
          };
        });
        const hasDiff = diffModifiedQualRows(mergedRows, qualSnap).length > 0;
        setQualRows(mergedRows);
        setQualDirty(hasDiff);
        setQualRestoredDraft(hasDiff);
      } catch (err: any) {
        setFeedback({ type: 'error', message: err?.message || 'تعذر تحميل سجل التأهيل الوزاري.' });
        setQualRows([]);
      } finally {
        setQualLoading(false);
      }
    },
    [admin.username, classId, effectiveSectionId, isTeacher, selectedYearId]
  );

  useEffect(() => {
    if ((entryMode === 'qual' || isMinisterialQualSelected) && !isTeacher) {
      setQualAutoState('idle');
      void loadQualificationGrid();
    }
  }, [entryMode, isMinisterialQualSelected, isTeacher, loadQualificationGrid]);

  const loadExemptionsGrid = useCallback(
    async (preserveFeedback = false) => {
      if (isTeacher || !classId) {
        setExemptRows([]);
        exemptSavedSnapshotRef.current = {};
        setExemptDirty(false);
        return;
      }
      setExemptLoading(true);
      if (!preserveFeedback) {
        setFeedback(null);
        setExemptRestoredDraft(false);
      }
      setExemptDirty(false);
      const exemptDraftKey = buildLocalDraftKey({
        kind: 'exemptions',
        owner: admin.username,
        yearId: selectedYearId,
        classId,
        sectionId: effectiveSectionId || 'all',
      });
      try {
        const qs = new URLSearchParams({
          ...(selectedYearId ? { yearId: String(selectedYearId) } : {}),
          classId,
          sectionId: effectiveSectionId || 'all',
        }).toString();
        const data = await apiFetch<{
          isMinisterial: boolean;
          className: string;
          rules: { generalMinAvg: number; minSubject: number; individualMin: number };
          subjects: Subject[];
          rows: ExemptionGridRow[];
        }>(`/api/admin/exemptions?${qs}`);
        setExemptIsMinisterial(Boolean(data.isMinisterial));
        if (data.rules) setExemptRules(data.rules);
        setExemptSubjects(data.subjects ?? []);
        const mappedRows = sortStudentsAlphabetically(data.rows ?? []).map((r, idx) => ({
          ...r,
          sequence: idx + 1,
        }));
        const exSnap: typeof exemptSavedSnapshotRef.current = {};
        for (const r of mappedRows) {
          exSnap[r.studentId] = {
            studentId: r.studentId,
            overallDecision: r.overallDecision,
            subjectDecisions: { ...r.subjectDecisions },
            subjectTypes: { ...r.subjectTypes },
          };
        }
        exemptSavedSnapshotRef.current = exSnap;

        const restoredDrafts = await rehydrateLocalDraftMapFromIndexedDB<{
          overallDecision: ExemptionDecision | null;
          subjectDecisions: Record<number, ExemptionDecision | null>;
          subjectTypes: Record<number, 'individual' | 'general'>;
        }>(exemptDraftKey);

        const mergedRows = mappedRows.map((r) => {
          const d = restoredDrafts[String(r.studentId)]?.value;
          if (!d) return r;
          return {
            ...r,
            overallDecision: d.overallDecision !== undefined ? d.overallDecision : r.overallDecision,
            subjectDecisions: d.subjectDecisions
              ? { ...r.subjectDecisions, ...d.subjectDecisions }
              : r.subjectDecisions,
            subjectTypes: d.subjectTypes
              ? { ...r.subjectTypes, ...d.subjectTypes }
              : r.subjectTypes,
          };
        });
        const hasDiff = diffModifiedExemptRows(mergedRows, exSnap).length > 0;
        setExemptRows(mergedRows);
        setExemptDirty(hasDiff);
        setExemptRestoredDraft(hasDiff);
      } catch (err: any) {
        setFeedback({ type: 'error', message: err?.message || 'تعذر تحميل سجل الإعفاء الفردي والعام.' });
        setExemptRows([]);
      } finally {
        setExemptLoading(false);
      }
    },
    [admin.username, classId, effectiveSectionId, isTeacher, selectedYearId]
  );

  useEffect(() => {
    if (entryMode === 'exemptions' && !isTeacher) {
      setExemptAutoState('idle');
      void loadExemptionsGrid();
    }
  }, [entryMode, isTeacher, loadExemptionsGrid]);

  const displayedRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter(
      (r) =>
        r.fullName.toLowerCase().includes(q) || r.inquiryCode.toLowerCase().includes(q)
    );
  }, [rows, searchQuery]);

  const effortEvalByStudentId = useMemo(() => {
    const map: Record<number, AdminEffortEvaluation> = {};
    if (!activeEffortKind || !subjectId) return map;
    const targetSubjectId = Number(subjectId);
    for (const r of rows) {
      const check = validateScoreInput(r.score, maxScore);
      const enteredScore = check.valid ? check.score : null;
      const studentSubjectGrades = yearSnapshotGrades.filter(
        (g) => g.studentId === r.studentId && g.subjectId === targetSubjectId
      );
      const scoresBySlot = buildStudentSlotScoresMap({
        studentGrades: studentSubjectGrades,
        examsById,
      });
      map[r.studentId] = computeAdminEffortEvaluation({
        effortKind: activeEffortKind,
        scoresBySlot,
        enteredScore,
      });
    }
    return map;
  }, [activeEffortKind, examsById, maxScore, rows, subjectId, yearSnapshotGrades]);

  const annualEffortExamIds = useMemo(
    () => new Set(exams.filter((e) => matchIraqiExamSlot(e.name) === 'annualEffort').map((e) => e.id)),
    [exams]
  );

  const finalExamExemptionByStudentId = useMemo(() => {
    const map: Record<number, FinalExamExemptionEval> = {};
    if ((!isFinalExamSelected && !isFinalGradeSelected) || !subjectId || !selectedClassObj) return map;
    const targetSubjectId = Number(subjectId);
    for (const r of rows) {
      const annualMap = new Map<number, number>();
      for (const g of yearSnapshotGrades) {
        if (g.studentId !== r.studentId) continue;
        if (!annualEffortExamIds.has(g.examId)) continue;
        if (g.score === null || g.score === undefined || !Number.isFinite(g.score)) continue;
        annualMap.set(g.subjectId, g.score);
      }
      const check = validateScoreInput(r.score, maxScore);
      const enteredScore = check.valid && check.score !== null ? check.score : null;
      const baseEval = resolveFinalExamExemptionEval({
        isMinisterial: false,
        subjectId: targetSubjectId,
        classSubjects: classSubjectsForEval,
        annualEffortBySubjectId: annualMap,
        rules: activeExemptionRules,
        enteredExamScore: isFinalExamSelected ? enteredScore : null,
      });
      const overrideKey = `${r.studentId}:${targetSubjectId}`;
      const hasOverride = Object.prototype.hasOwnProperty.call(manualExemptOverrides, overrideKey);
      if (hasOverride) {
        const forcedExempt = manualExemptOverrides[overrideKey];
        const cleanEntered = enteredScore !== null ? Math.round(enteredScore) : null;
        const matchesAnnual =
          forcedExempt &&
          baseEval.annualEffort !== null &&
          cleanEntered !== null &&
          cleanEntered === baseEval.annualEffort;
        map[r.studentId] = {
          ...baseEval,
          isExempt: forcedExempt,
          label: forcedExempt ? 'معفو' : '',
          detail: forcedExempt ? baseEval.detail || 'إعفاء يدوي' : 'ملغى يدوياً',
          matchesAnnualEffort: matchesAnnual,
          autoFinalGrade: forcedExempt && baseEval.annualEffort !== null ? baseEval.annualEffort : null,
          warning:
            isFinalExamSelected &&
            forcedExempt &&
            cleanEntered !== null &&
            baseEval.annualEffort !== null &&
            cleanEntered !== baseEval.annualEffort
              ? {
                  kind: 'score_on_exempt',
                  message: `تنبيه: الطالب معفو — الدرجة المفترضة هي ${baseEval.annualEffort} (مطابقة للسعي السنوي) وليست ${cleanEntered}.`,
                }
              : !forcedExempt && baseEval.isExempt
                ? {
                    kind: 'score_on_exempt',
                    message: `تنبيه: يستحق الإعفاء (${baseEval.detail || 'سعي ≥ ' + activeExemptionRules.individualMin}) — تم إلغاء الإعفاء يدوياً.`,
                  }
                : baseEval.warning && baseEval.warning.kind !== 'score_on_exempt'
                  ? baseEval.warning
                  : null,
        };
      } else {
        map[r.studentId] = baseEval;
      }
    }
    return map;
  }, [
    activeExemptionRules,
    annualEffortExamIds,
    classSubjectsForEval,
    isFinalExamSelected,
    isFinalGradeSelected,
    manualExemptOverrides,
    maxScore,
    rows,
    selectedClassObj,
    subjectId,
    yearSnapshotGrades,
  ]);

  const finalExamExamIds = useMemo(
    () => new Set(exams.filter((e) => matchIraqiExamSlot(e.name) === 'finalExam').map((e) => e.id)),
    [exams]
  );

  const finalGradeEvalByStudentId = useMemo(() => {
    const map: Record<number, FinalGradeRowEvaluation> = {};
    if (!isFinalGradeSelected || !subjectId || !selectedClassObj) return map;
    const targetSubjectId = Number(subjectId);
    for (const r of rows) {
      const exEval = finalExamExemptionByStudentId[r.studentId];
      let finalExamScore: number | null = null;
      for (const g of yearSnapshotGrades) {
        if (g.studentId !== r.studentId || g.subjectId !== targetSubjectId) continue;
        if (!finalExamExamIds.has(g.examId)) continue;
        if (g.score === null || g.score === undefined || !Number.isFinite(g.score)) continue;
        finalExamScore = g.score;
      }
      map[r.studentId] = computeFinalGradeRowEvaluation({
        annualEffort: exEval?.annualEffort ?? null,
        finalExamScore,
        isExempt: Boolean(exEval?.isExempt),
        isGeneralExempt: Boolean(exEval?.isGeneralExempt),
        isIndividualExempt: Boolean(exEval?.isIndividualExempt),
      });
    }
    return map;
  }, [
    finalExamExamIds,
    finalExamExemptionByStudentId,
    isFinalGradeSelected,
    rows,
    selectedClassObj,
    subjectId,
    yearSnapshotGrades,
  ]);

  const exemptionRegister = useMemo(() => {
    if (isTeacher || !selectedClassObj || selectedClassObj.isMinisterial) {
      return {
        rows: [],
        totalExemptStudents: 0,
        generalExemptCount: 0,
        individualOnlyCount: 0,
      };
    }

    const sectionNameById = new Map<number, string>();
    for (const sec of sections) sectionNameById.set(sec.id, sec.name);

    const targetClassId = selectedClassObj.id;
    const targetSecId = effectiveSectionId !== 'all' ? Number(effectiveSectionId) : null;

    const scopedFromProp = students
      .filter(
        (stu) =>
          stu.isActive &&
          stu.classId === targetClassId &&
          (!targetSecId || stu.sectionId === targetSecId) &&
          (!selectedYearId || stu.academicYearId === selectedYearId)
      )
      .map((stu) => ({
        id: stu.id,
        fullName: stu.fullName,
        sectionName: sectionNameById.get(stu.sectionId) || '',
      }));

    const studentList = sortStudentsAlphabetically(
      scopedFromProp.length > 0
        ? scopedFromProp
        : rows.map((r) => ({
            id: r.studentId,
            fullName: r.fullName,
            sectionName: r.sectionName,
          }))
    );

    const effortByStudentId = new Map<number, Map<number, number>>();
    for (const g of yearSnapshotGrades) {
      if (!annualEffortExamIds.has(g.examId)) continue;
      if (g.score === null || g.score === undefined || !Number.isFinite(g.score)) continue;
      let inner = effortByStudentId.get(g.studentId);
      if (!inner) {
        inner = new Map<number, number>();
        effortByStudentId.set(g.studentId, inner);
      }
      inner.set(g.subjectId, g.score);
    }

    return buildExemptionRegisterRows({
      isMinisterial: false,
      students: studentList,
      subjects: classSubjectsForEval,
      annualEffortByStudentId: effortByStudentId,
      rules: activeExemptionRules,
    });
  }, [
    activeExemptionRules,
    annualEffortExamIds,
    classSubjectsForEval,
    effectiveSectionId,
    isTeacher,
    rows,
    sections,
    selectedClassObj,
    selectedYearId,
    students,
    yearSnapshotGrades,
  ]);

  const qualificationRegister = useMemo(() => {
    if (isTeacher || !selectedClassObj?.isMinisterial) {
      return {
        rows: [],
        totalStudents: 0,
        qualifiedCount: 0,
        notQualifiedCount: 0,
        incompleteCount: 0,
      };
    }

    const sectionNameById = new Map<number, string>();
    for (const sec of sections) sectionNameById.set(sec.id, sec.name);

    const targetClassId = selectedClassObj.id;
    const targetSecId = effectiveSectionId !== 'all' ? Number(effectiveSectionId) : null;

    const scopedFromProp = students
      .filter(
        (stu) =>
          stu.isActive &&
          stu.classId === targetClassId &&
          (!targetSecId || stu.sectionId === targetSecId) &&
          (!selectedYearId || stu.academicYearId === selectedYearId)
      )
      .map((stu) => ({
        id: stu.id,
        fullName: stu.fullName,
        sectionName: sectionNameById.get(stu.sectionId) || '',
      }));

    const studentList = sortStudentsAlphabetically(
      scopedFromProp.length > 0
        ? scopedFromProp
        : qualRows.map((r) => ({
            id: r.studentId,
            fullName: r.fullName,
            sectionName: r.sectionName,
          }))
    );

    const effortByStudentId = new Map<number, Map<number, number>>();
    for (const g of yearSnapshotGrades) {
      if (!annualEffortExamIds.has(g.examId)) continue;
      if (g.score === null || g.score === undefined || !Number.isFinite(g.score)) continue;
      let inner = effortByStudentId.get(g.studentId);
      if (!inner) {
        inner = new Map<number, number>();
        effortByStudentId.set(g.studentId, inner);
      }
      inner.set(g.subjectId, g.score);
    }

    const manualSubjMap = new Map<number, Map<number, 'qualified' | 'not_qualified'>>();
    const manualOverallMap = new Map<number, 'qualified' | 'not_qualified'>();
    for (const qr of qualRows) {
      if (qr.overallDecision) manualOverallMap.set(qr.studentId, qr.overallDecision);
      const inner = new Map<number, 'qualified' | 'not_qualified'>();
      for (const [subIdStr, dec] of Object.entries(qr.subjectDecisions)) {
        if (dec === 'qualified' || dec === 'not_qualified') {
          inner.set(Number(subIdStr), dec);
        }
      }
      if (inner.size > 0) manualSubjMap.set(qr.studentId, inner);
    }

    return buildQualificationRegisterRows({
      isMinisterial: true,
      students: studentList,
      subjects: qualSubjects.length > 0 ? qualSubjects : classSubjectsForEval,
      annualEffortByStudentId: effortByStudentId,
      manualSubjectDecisionsByStudentId: manualSubjMap,
      manualOverallByStudentId: manualOverallMap,
      maxFailSubjects: activeGrade6Rules.maxFailSubjects,
      decisionBonus: activeGrade6Rules.decisionBonus,
    });
  }, [
    activeGrade6Rules.decisionBonus,
    activeGrade6Rules.maxFailSubjects,
    annualEffortExamIds,
    classSubjectsForEval,
    effectiveSectionId,
    isTeacher,
    qualRows,
    qualSubjects,
    sections,
    selectedClassObj,
    selectedYearId,
    students,
    yearSnapshotGrades,
  ]);

  const displayedQualRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return qualRows;
    return qualRows.filter(
      (r) =>
        r.fullName.toLowerCase().includes(q) || r.inquiryCode.toLowerCase().includes(q)
    );
  }, [qualRows, searchQuery]);

  const consistencyByStudentId = useMemo(() => {
    const map: Record<number, GradeConsistencyComparison> = {};
    if (!selectedExamObj || isMinisterialQualSelected || !subjectId) return map;
    const targetSubjectId = Number(subjectId);
    for (const r of rows) {
      const check = validateScoreInput(r.score, maxScore);
      if (!check.valid || check.score === null) continue;
      const cmp = checkGradeConsistency({
        examName: selectedExamObj.name,
        enteredScore: check.score,
        allStudentSubjectGrades: yearSnapshotGrades.filter(
          (g) => g.studentId === r.studentId && g.subjectId === targetSubjectId
        ),
        allExams: exams,
      });
      const exEval = finalExamExemptionByStudentId[r.studentId];
      // For exempt students on final grade, compare directly against their fixed annual effort
      if (isFinalGradeSelected && exEval?.isExempt && exEval.annualEffort !== null) {
        const calc = exEval.annualEffort;
        const diff = Math.round((check.score - calc) * 100) / 100;
        if (diff !== 0) {
          map[r.studentId] = {
            targetSlot: 'finalGrade',
            targetExamName: selectedExamObj.name,
            direction: 'derived_check',
            formulaLabel: 'الطالب معفو — الدرجة النهائية الثابتة = السعي السنوي',
            components: [
              { label: 'السعي السنوي', slot: 'annualEffort', score: calc },
            ],
            calculatedScore: calc,
            enteredScore: check.score,
            difference: diff,
            absDifference: Math.abs(diff),
            isConsistent: false,
          };
        }
        continue;
      }
      if (cmp) map[r.studentId] = cmp;
    }
    return map;
  }, [exams, finalExamExemptionByStudentId, isFinalGradeSelected, isMinisterialQualSelected, maxScore, rows, selectedExamObj, subjectId, yearSnapshotGrades]);

  const manualCounts = useMemo(() => {
    // Strictly count server-committed grades ONLY (never unsaved local edits or offline-queued drafts).
    // Saved only → counted in `saved`. Published → counted in BOTH `saved` AND `published`.
    const committed = computeCommittedGradeCounts(Object.values(savedSnapshotRef.current));
    let warnings = 0;
    let exemptCount = 0;
    for (const r of rows) {
      if (activeEffortKind) {
        if (effortEvalByStudentId[r.studentId]?.warning) warnings += 1;
      } else if (isFinalExamSelected || isFinalGradeSelected) {
        const exEval = finalExamExemptionByStudentId[r.studentId];
        if (exEval?.isExempt) exemptCount += 1;
        if (exEval?.warning) warnings += 1;
        else {
          const cmp = consistencyByStudentId[r.studentId];
          if (cmp && !cmp.isConsistent) warnings += 1;
        }
      } else {
        const cmp = consistencyByStudentId[r.studentId];
        if (cmp && !cmp.isConsistent) warnings += 1;
      }
    }
    return {
      total: rows.length,
      saved: committed.saved,
      published: committed.published,
      warnings,
      exemptCount,
    };
  }, [
    activeEffortKind,
    consistencyByStudentId,
    effortEvalByStudentId,
    finalExamExemptionByStudentId,
    isFinalExamSelected,
    isFinalGradeSelected,
    rows,
    snapshotVersion,
  ]);

  const dirtyValidation = useMemo(() => {
    const issues: ValidationIssue[] = [];
    const comparisons: GradeConsistencyComparison[] = [];
    const dirtySet = new Set(dirtyStudentIds);
    for (const r of rows) {
      if (!dirtySet.has(r.studentId)) continue;
      const check = validateScoreInput(r.score, maxScore);
      if (!check.valid) {
        issues.push({
          id: `manual_range_${r.studentId}`,
          code: 'GRADE_OUT_OF_RANGE',
          severity: 'critical',
          entityType: 'grade',
          field: 'score',
          recordId: r.studentId,
          recordLabel: r.fullName,
          message: check.error || 'الدرجة خارج النطاق المسموح.',
          enteredValue: r.score,
          canAdminOverride: false,
        });
        continue;
      }
      if (isFinalExamSelected) {
        const exEval = finalExamExemptionByStudentId[r.studentId];
        if (exEval?.isExempt && exEval.warning?.kind === 'score_on_exempt') {
          issues.push({
            id: `manual_exempt_mismatch_${r.studentId}`,
            code: 'GRADE_CONSISTENCY_MISMATCH',
            severity: 'warning',
            entityType: 'grade',
            field: 'score',
            recordId: r.studentId,
            recordLabel: r.fullName,
            message: exEval.warning.message,
            originalValue: exEval.annualEffort !== null ? String(exEval.annualEffort) : undefined,
            enteredValue: r.score,
            canAdminOverride: true,
          });
        }
      }
      const cmp = consistencyByStudentId[r.studentId];
      if (cmp && !cmp.isConsistent) {
        comparisons.push(cmp);
        const msg =
          cmp.direction === 'derived_check'
            ? `تباين حسابي في (${cmp.targetExamName}): القيمة المحسوبة وفق القاعدة المعتمدة هي ${cmp.calculatedScore} بينما القيمة المدخلة هي ${cmp.enteredScore} (الفرق: ${cmp.absDifference}).`
            : `تعديل هذه الدرجة يُحدث فرقاً مع (${cmp.targetExamName}) المسجل حالياً: المحسوبة ${cmp.calculatedScore}، المسجلة ${cmp.enteredScore} (الفرق: ${cmp.absDifference}).`;
        issues.push({
          id: `manual_consistency_${r.studentId}`,
          code: 'GRADE_CONSISTENCY_MISMATCH',
          severity: 'warning',
          entityType: 'grade',
          field: 'score',
          recordId: r.studentId,
          recordLabel: r.fullName,
          message: msg,
          originalValue: String(cmp.calculatedScore),
          enteredValue: String(cmp.enteredScore),
          canAdminOverride: true,
        });
      }
    }
    const gate = evaluateValidationGate(issues, admin.role, manualOverrideReason);
    return { issues, comparisons, gate };
  }, [admin.role, consistencyByStudentId, dirtyStudentIds, finalExamExemptionByStudentId, isFinalExamSelected, manualOverrideReason, maxScore, rows]);

  const batchGate = useMemo(
    () =>
      evaluateValidationGate(
        batchPreview?.validationIssues ?? [],
        admin.role,
        batchOverrideReason
      ),
    [admin.role, batchOverrideReason, batchPreview?.validationIssues]
  );

  const updateRow = (studentId: number, patch: Partial<BatchRow>) => {
    // Prevent manual score edits on exempt students' Final Grade rows (locked to annual effort)
    const fgEval = isFinalGradeSelected ? finalGradeEvalByStudentId[studentId] : undefined;
    const safePatch =
      fgEval?.isLocked && patch.score !== undefined
        ? { ...patch, score: String(fgEval.computedFinalGrade) }
        : patch;
    setRows((prev) => {
      const next = prev.map((r) => (r.studentId === studentId ? { ...r, ...safePatch } : r));
      const updated = next.find((r) => r.studentId === studentId);
      const snap = savedSnapshotRef.current[studentId];
      const differsFromSaved = updated
        ? !snap ||
          String(updated.score ?? '').trim() !== String(snap.score ?? '').trim() ||
          updated.status !== snap.status ||
          String(updated.notes ?? '').trim() !== String(snap.notes ?? '').trim()
        : false;
      if (updated && classId && effectiveSectionId && subjectId && examId) {
        const draftKey = buildLocalDraftKey({
          kind: 'admin_grades',
          owner: admin.username,
          yearId: selectedYearId,
          classId,
          sectionId: effectiveSectionId,
          subjectId,
          examId,
        });
        if (differsFromSaved) {
          writeLocalDraftEntry(draftKey, studentId, {
            score: updated.score,
            status: updated.status,
            notes: updated.notes,
          });
        } else {
          clearLocalDraftEntries(draftKey, [studentId]);
        }
      }
      const nextDirtyIds = diffModifiedAdminGradeRows(next, savedSnapshotRef.current).map(
        (r) => r.studentId
      );
      setDirtyStudentIds(nextDirtyIds);
      if (nextDirtyIds.length > 0) {
        setAutoSaveStatus('offline');
        setAutoSaveNote(`مسودة محلية (${nextDirtyIds.length})`);
      } else {
        setAutoSaveStatus('idle');
        setAutoSaveNote(null);
        setManualRestoredDraft(false);
      }
      return next;
    });
  };

  const applyBulkRowStatus = (nextStatus: GradeStatus) => {
    if (nextStatus === 'published' && !canPublish) return;
    const affectedIds = rowsRef.current
      .filter((r) => r.score.trim() !== '')
      .map((r) => r.studentId);
    if (affectedIds.length === 0) return;
    setRows((prev) => {
      const next = prev.map((r) => (r.score.trim() !== '' ? { ...r, status: nextStatus } : r));
      if (classId && effectiveSectionId && subjectId && examId) {
        const draftKey = buildLocalDraftKey({
          kind: 'admin_grades',
          owner: admin.username,
          yearId: selectedYearId,
          classId,
          sectionId: effectiveSectionId,
          subjectId,
          examId,
        });
        const batch: Record<string, { score: string; status: GradeStatus; notes: string }> = {};
        for (const r of diffModifiedAdminGradeRows(next, savedSnapshotRef.current)) {
          batch[String(r.studentId)] = { score: r.score, status: r.status, notes: r.notes };
        }
        if (Object.keys(batch).length > 0) {
          writeLocalDraftBatch(draftKey, batch);
        }
      }
      const nextDirtyIds = diffModifiedAdminGradeRows(next, savedSnapshotRef.current).map(
        (r) => r.studentId
      );
      setDirtyStudentIds(nextDirtyIds);
      return next;
    });
  };

  const handleScoreKeyDown = (e: KeyboardEvent<HTMLInputElement>, index: number) => {
    if (e.key === 'Enter' || e.key === 'ArrowDown') {
      e.preventDefault();
      scoreInputRefs.current[index + 1]?.focus();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      scoreInputRefs.current[index - 1]?.focus();
    }
  };

  const saveManualEntries = useCallback(
    async (idsToSave: number[], isManualButton = false, publishNow = false): Promise<boolean> => {
      if (!subjectId || !examId) return false;
      const ctxAtSchedule = buildBatchContextKey();
      const targetSubjectId = Number(subjectId);
      const targetExamId = Number(examId);
      const targetYearId = selectedYearId;
      const currentRows = rowsRef.current;

      // Strictly filter down to ONLY records that actually changed vs the saved snapshot
      const scopeRows =
        idsToSave.length > 0
          ? currentRows.filter((r) => idsToSave.includes(r.studentId))
          : [];
      const dirtyRows = diffModifiedAdminGradeRows(scopeRows, savedSnapshotRef.current).map(
        (r) => (publishNow && canPublish ? { ...r, status: 'published' as GradeStatus } : r)
      );

      if (dirtyRows.length === 0) {
        if (isManualButton && !publishNow) {
          setFeedback({ type: 'success', message: 'لا توجد تعديلات جديدة للحفظ.' });
        }
        return true;
      }

      const parsedScores = new Map<number, number | null>();
      const entryIssues: ValidationIssue[] = [];
      for (const r of dirtyRows) {
        const check = validateScoreInput(r.score, maxScore);
        if (!check.valid) {
          setAutoSaveStatus('error');
          setAutoSaveNote(`${r.fullName}: ${check.error}`);
          if (isManualButton) {
            setFeedback({ type: 'error', message: `${r.fullName}: ${check.error}` });
          }
          return false;
        }
        parsedScores.set(r.studentId, check.score);
        if (check.score !== null && selectedExamObj) {
          const cmp = checkGradeConsistency({
            examName: selectedExamObj.name,
            enteredScore: check.score,
            allStudentSubjectGrades: yearSnapshotGrades.filter(
              (g) => g.studentId === r.studentId && g.subjectId === targetSubjectId
            ),
            allExams: exams,
          });
          if (cmp && !cmp.isConsistent) {
            entryIssues.push({
              id: `save_cmp_${r.studentId}`,
              code: 'GRADE_CONSISTENCY_MISMATCH',
              severity: 'warning',
              entityType: 'grade',
              recordId: r.studentId,
              recordLabel: r.fullName,
              message: `تباين حسابي (${cmp.targetExamName}): المحسوبة ${cmp.calculatedScore}، المدخلة ${cmp.enteredScore} (الفرق: ${cmp.absDifference}).`,
              originalValue: String(cmp.calculatedScore),
              enteredValue: String(cmp.enteredScore),
              canAdminOverride: true,
            });
          }
        }
      }

      const blockingIssues = entryIssues.filter(
        (i) => i.code !== 'GRADE_CONSISTENCY_MISMATCH'
      );
      const gate = evaluateValidationGate(blockingIssues, admin.role, manualOverrideReason);
      if (!gate.canSave) {
        setAutoSaveStatus('error');
        const msg =
          gate.blockingMessage ||
          'تعذر الحفظ بسبب وجود خطأ في القيم المدخلة.';
        setAutoSaveNote(msg);
        if (isManualButton) {
          setFeedback({ type: 'error', message: msg });
        }
        return false;
      }

      const previousEntries = dirtyRows.map((r) => {
        const prev = savedSnapshotRef.current[r.studentId] ?? {
          score: '',
          status: 'draft' as GradeStatus,
          notes: '',
        };
        const prevCheck = validateScoreInput(prev.score, maxScore);
        return {
          studentId: r.studentId,
          score: prevCheck.valid ? prevCheck.score : null,
          scoreStr: prev.score,
          status: prev.status,
          notes: prev.notes,
        };
      });

      const entriesToSave = dirtyRows.map((r) => {
        const fgEval = isFinalGradeSelected ? finalGradeEvalByStudentId[r.studentId] : undefined;
        if (fgEval?.isLocked && fgEval.computedFinalGrade !== null) {
          return {
            studentId: r.studentId,
            score: fgEval.computedFinalGrade,
            status: r.status,
            notes: 'معفو',
          };
        }
        return {
          studentId: r.studentId,
          score: parsedScores.get(r.studentId) ?? null,
          status: r.status,
          notes: r.notes,
        };
      });

      const prevSnapshotsById: Record<number, { score: string; status: GradeStatus; notes: string }> = {};
      for (const p of previousEntries) {
        prevSnapshotsById[p.studentId] = {
          score: p.scoreStr,
          status: p.status,
          notes: p.notes,
        };
      }

      setSaving(true);
      setAutoSaveStatus('saving');
      setAutoSaveNote(`جاري حفظ ${dirtyRows.length} تعديل...`);
      try {
        const result = await saveWithOfflineFallback<{
          savedCount: number;
          revertedCount: number;
        }>(
          '/api/admin/grades/save',
          'POST',
          {
            ...(targetYearId ? { yearId: targetYearId } : {}),
            subjectId: targetSubjectId,
            examId: targetExamId,
            ...(manualOverrideReason.trim() ? { overrideReason: manualOverrideReason.trim() } : {}),
            entries: entriesToSave,
          },
          `حفظ جماعي (${dirtyRows.length} طالب)`
        );

        if (activeContextRef.current !== ctxAtSchedule) return true;

        // Offline queued writes MUST NOT update savedSnapshotRef or Saved/Published counters!
        // They stay in the local draft / outbox until actually committed to Firestore.
        if (result.queued) {
          setAutoSaveStatus('offline');
          setAutoSaveNote('محفوظ محلياً (دون إنترنت)');
          if (isManualButton) {
            setFeedback({
              type: 'success',
              message: `تم حفظ ${dirtyRows.length} تعديل محلياً فقط (دون اتصال) — ستُحدّث عدادات «المحفوظ/المنشورة» تلقائياً بعد المزامنة مع قاعدة البيانات.`,
            });
          }
          return false;
        }

        const reverted = (result.response?.revertedCount ?? 0) > 0;
        const nextRowsPatch = new Map<number, GradeStatus>();
        for (const r of dirtyRows) {
          const prevSnap = savedSnapshotRef.current[r.studentId];
          const changed =
            prevSnap &&
            (prevSnap.score !== r.score || prevSnap.notes.trim() !== r.notes.trim());
          const effectiveStatus: GradeStatus =
            !publishNow && prevSnap?.status === 'published' && changed
              ? 'draft'
              : r.status;
          savedSnapshotRef.current[r.studentId] = {
            score: r.score,
            status: effectiveStatus,
            notes: r.notes,
          };
          if (effectiveStatus !== r.status || publishNow) {
            nextRowsPatch.set(r.studentId, effectiveStatus);
          }
        }
        bumpSnapshotVersion();
        if (nextRowsPatch.size > 0) {
          setRows((prev) =>
            prev.map((row) =>
              nextRowsPatch.has(row.studentId)
                ? { ...row, status: nextRowsPatch.get(row.studentId)! }
                : row
            )
          );
        }

        const savedDraftKey =
          classId && effectiveSectionId && subjectId && targetExamId
            ? buildLocalDraftKey({
                kind: 'admin_grades',
                owner: admin.username,
                yearId: targetYearId,
                classId,
                sectionId: effectiveSectionId,
                subjectId: targetSubjectId,
                examId: targetExamId,
              })
            : '';
        if (savedDraftKey) {
          for (const r of dirtyRows) {
            clearLocalDraftEntryIfMatches<{ score: string; status: GradeStatus; notes: string }>(
              savedDraftKey,
              r.studentId,
              (d) =>
                String(d.score ?? '') === String(r.score ?? '') &&
                String(d.notes ?? '') === String(r.notes ?? '')
            );
          }
        }

        const remainingDirtyIds = diffModifiedAdminGradeRows(
          rowsRef.current.map((row) =>
            nextRowsPatch.has(row.studentId)
              ? { ...row, status: nextRowsPatch.get(row.studentId)! }
              : row
          ),
          savedSnapshotRef.current
        ).map((r) => r.studentId);
        setDirtyStudentIds(remainingDirtyIds);
        if (remainingDirtyIds.length === 0) {
          setManualRestoredDraft(false);
          if (savedDraftKey) clearLocalDraftKey(savedDraftKey);
        }

        if (classId && effectiveSectionId && targetSubjectId && targetExamId) {
          const cacheKey = buildGradesSheetCacheKey({
            yearId: targetYearId,
            classId,
            sectionId: effectiveSectionId,
            subjectId: targetSubjectId,
            examId: targetExamId,
          });
          saveOfflineScopedData(cacheKey, {
            maxScore,
            rows: rowsRef.current.map((row) =>
              nextRowsPatch.has(row.studentId)
                ? { ...row, status: nextRowsPatch.get(row.studentId)! }
                : row
            ),
          });
        }

        {
          setAutoSaveStatus('saved');
          setManualOverrideReason('');
          void loadYearSnapshot();
          const msg = reverted
            ? 'تم الحفظ (أُعيدت الدرجات المنشورة المعدلة لمسودة للمراجعة)'
            : publishNow
              ? `تم حفظ ونشر ${dirtyRows.length} درجة معدلة دفعة واحدة بنجاح.`
              : `تم حفظ ${dirtyRows.length} تعديل في Cloud Firestore بنجاح.`;
          setAutoSaveNote(msg);
          if (isManualButton) {
            setFeedback({ type: 'success', message: msg });
          }

          // Strict Rule #4: Never send or emit student notifications unless explicitly published
          if (publishNow && canPublish) {
            const publishedNotifyItems = dirtyRows
              .filter((r) => {
                const sc = parsedScores.get(r.studentId);
                return sc !== null && sc !== undefined && Number.isFinite(sc);
              })
              .map((r) => ({
                studentNationalId: r.inquiryCode,
                studentName: r.fullName,
                subjectId: targetSubjectId,
                subjectName: selectedSubjectObj?.name || 'المادة',
                examId: targetExamId,
                examName: selectedExamObj?.name || 'الامتحان',
                score: Number(parsedScores.get(r.studentId)),
                status: 'published' as const,
              }));
            if (publishedNotifyItems.length > 0) {
              void emitStudentGradeNotifications({
                actorName: admin.fullName,
                action: 'published',
                items: publishedNotifyItems,
              });
            }
          }
          onChanged({ silent: !isManualButton });
        }

        pushUndo(
          dirtyRows.length === 1
            ? `تعديل درجة ${dirtyRows[0].fullName}`
            : `تعديل ${dirtyRows.length} درجات`,
          async () => {
            await saveWithOfflineFallback(
              '/api/admin/grades/save',
              'POST',
              {
                ...(targetYearId ? { yearId: targetYearId } : {}),
                subjectId: targetSubjectId,
                examId: targetExamId,
                entries: previousEntries.map((p) => ({
                  studentId: p.studentId,
                  score: p.score,
                  status: p.status === 'published' && !canPublish ? 'draft' : p.status,
                  notes: p.notes,
                })),
              },
              'تراجع عن تعديل الدرجات'
            );
            await loadBatch(true);
            void loadYearSnapshot();
            onChanged();
          }
        );
        return true;
      } catch (err: any) {
        if (activeContextRef.current === ctxAtSchedule) {
          for (const [sid, snap] of Object.entries(prevSnapshotsById)) {
            savedSnapshotRef.current[Number(sid)] = snap;
          }
          bumpSnapshotVersion();
          setDirtyStudentIds(
            diffModifiedAdminGradeRows(rowsRef.current, savedSnapshotRef.current).map(
              (r) => r.studentId
            )
          );
        }
        setAutoSaveStatus('error');
        const msg = err?.message || 'تعذر حفظ الدرجات.';
        setAutoSaveNote(msg);
        if (isManualButton) {
          setFeedback({ type: 'error', message: msg });
        }
        return false;
      } finally {
        setSaving(false);
      }
    },
    [
      admin.fullName,
      admin.role,
      admin.username,
      buildBatchContextKey,
      canPublish,
      classId,
      effectiveSectionId,
      examId,
      exams,
      finalGradeEvalByStudentId,
      isFinalGradeSelected,
      loadBatch,
      loadYearSnapshot,
      manualOverrideReason,
      maxScore,
      onChanged,
      pushUndo,
      selectedExamObj,
      selectedSubjectObj?.name,
      selectedYearId,
      subjectId,
      yearSnapshotGrades,
    ]
  );

  const handleSaveAndPublishManualNow = async () => {
    const dirtyIds = diffModifiedAdminGradeRows(rowsRef.current, savedSnapshotRef.current).map(
      (r) => r.studentId
    );
    if (dirtyIds.length > 0) {
      await saveManualEntries(dirtyIds, true, canPublish);
    }
    if (canPublish) {
      await handleBatchStatus('published');
    }
  };

  const handleDiscardManualDraft = () => {
    if (classId && effectiveSectionId && subjectId && examId) {
      clearLocalDraftKey(
        buildLocalDraftKey({
          kind: 'admin_grades',
          owner: admin.username,
          yearId: selectedYearId,
          classId,
          sectionId: effectiveSectionId,
          subjectId,
          examId,
        })
      );
    }
    setRows((prev) =>
      prev.map((r) => {
        const snap = savedSnapshotRef.current[r.studentId];
        if (!snap) return r;
        return {
          ...r,
          score: snap.score,
          status: snap.status,
          notes: snap.notes,
        };
      })
    );
    setDirtyStudentIds([]);
    setManualRestoredDraft(false);
    setAutoSaveStatus('idle');
    setAutoSaveNote(null);
    setFeedback({
      type: 'success',
      message: 'تم تجاهل المسودة المحلية واستعادة آخر نسخة محفوظة.',
    });
  };

  const manualPendingCount = useMemo(
    () => diffModifiedAdminGradeRows(rows, savedSnapshotRef.current).length,
    [rows]
  );
  const qualPendingCount = useMemo(
    () => diffModifiedQualRows(qualRows, qualSavedSnapshotRef.current).length,
    [qualRows]
  );
  const exemptPendingCount = useMemo(
    () => diffModifiedExemptRows(exemptRows, exemptSavedSnapshotRef.current).length,
    [exemptRows]
  );

  const flushActiveLocalDraftOnly = useCallback(() => {
    if (entryMode === 'manual' && !isMinisterialQualSelected && classId && effectiveSectionId && subjectId && examId) {
      const modified = diffModifiedAdminGradeRows(rowsRef.current, savedSnapshotRef.current);
      if (modified.length > 0) {
        const payload: Record<string, { score: string; status: GradeStatus; notes: string }> = {};
        for (const r of modified) {
          payload[String(r.studentId)] = { score: r.score, status: r.status, notes: r.notes };
        }
        flushLocalDraftSnapshot(
          buildLocalDraftKey({
            kind: 'admin_grades',
            owner: admin.username,
            yearId: selectedYearId,
            classId,
            sectionId: effectiveSectionId,
            subjectId,
            examId,
          }),
          payload
        );
      }
    }
    if ((entryMode === 'qual' || isMinisterialQualSelected) && classId) {
      const modifiedQual = diffModifiedQualRows(qualRowsRef.current, qualSavedSnapshotRef.current);
      if (modifiedQual.length > 0) {
        const payload: Record<
          string,
          {
            overallDecision: MinisterialDecision | null;
            overallNotes: string;
            subjectDecisions: Record<number, MinisterialDecision | null>;
          }
        > = {};
        for (const r of modifiedQual) {
          payload[String(r.studentId)] = {
            overallDecision: r.overallDecision,
            overallNotes: r.overallNotes,
            subjectDecisions: r.subjectDecisions,
          };
        }
        flushLocalDraftSnapshot(
          buildLocalDraftKey({
            kind: 'qual',
            owner: admin.username,
            yearId: selectedYearId,
            classId,
            sectionId: effectiveSectionId || 'all',
          }),
          payload
        );
      }
    }
    if (entryMode === 'exemptions' && classId) {
      const modifiedExempt = diffModifiedExemptRows(exemptRowsRef.current, exemptSavedSnapshotRef.current);
      if (modifiedExempt.length > 0) {
        const payload: Record<
          string,
          {
            overallDecision: ExemptionDecision | null;
            subjectDecisions: Record<number, ExemptionDecision | null>;
            subjectTypes: Record<number, 'individual' | 'general'>;
          }
        > = {};
        for (const r of modifiedExempt) {
          payload[String(r.studentId)] = {
            overallDecision: r.overallDecision,
            subjectDecisions: r.subjectDecisions,
            subjectTypes: r.subjectTypes,
          };
        }
        flushLocalDraftSnapshot(
          buildLocalDraftKey({
            kind: 'exemptions',
            owner: admin.username,
            yearId: selectedYearId,
            classId,
            sectionId: effectiveSectionId || 'all',
          }),
          payload
        );
      }
    }
  }, [
    admin.username,
    classId,
    effectiveSectionId,
    entryMode,
    examId,
    isMinisterialQualSelected,
    selectedYearId,
    subjectId,
  ]);

  // Atomic Firestore writeBatch flush on page leave (ONLY dirty modified grades, never auto-publishes)
  const autoBatchFlushManualGradesOnLeave = useCallback(() => {
    if (
      !canEdit ||
      savingRef.current ||
      entryMode !== 'manual' ||
      isMinisterialQualSelected ||
      !subjectId ||
      !examId
    ) {
      return;
    }
    const targetYearId = selectedYearId ?? 1;
    const targetSubjectId = Number(subjectId);
    const targetExamId = Number(examId);
    const ctxAtFlush = buildBatchContextKey();
    const candidates = rowsRef.current.map((r) => {
      const check = validateScoreInput(r.score, maxScore);
      return {
        studentId: r.studentId,
        inquiryCode: r.inquiryCode,
        fullName: r.fullName,
        score: r.score,
        notes: r.notes,
        status: r.status,
        validScore: check.valid ? check.score : null,
        isScoreValid: check.valid,
      };
    });
    const dirtyPayload = buildDirtyGradeBatchPayload(candidates, savedSnapshotRef.current);
    if (dirtyPayload.length === 0) return;

    const draftKey =
      classId && effectiveSectionId && subjectId && examId
        ? buildLocalDraftKey({
            kind: 'admin_grades',
            owner: admin.username,
            yearId: selectedYearId,
            classId,
            sectionId: effectiveSectionId,
            subjectId,
            examId,
          })
        : '';

    void saveGradesBatchToFirestore({
      academicYearId: targetYearId,
      subjectId: targetSubjectId,
      subjectName: selectedSubjectObj?.name || 'المادة',
      examId: targetExamId,
      examName: selectedExamObj?.name || 'الامتحان',
      updatedBy: admin.username,
      entries: dirtyPayload.map((d) => ({
        student: {
          id: d.studentId,
          inquiryCode: d.inquiryCode,
          fullName: d.fullName,
          classId: Number(classId) || 0,
          sectionId: effectiveSectionId === 'all' ? 0 : Number(effectiveSectionId) || 0,
          academicYearId: targetYearId,
        } as any,
        score: d.score,
        status: 'draft',
        notes: d.notes,
      })),
    })
      .then(() => {
        if (activeContextRef.current !== ctxAtFlush) return;
        for (const d of dirtyPayload) {
          savedSnapshotRef.current[d.studentId] = {
            score: d.scoreStr,
            status: 'draft',
            notes: d.notes,
          };
          if (draftKey) {
            clearLocalDraftEntryIfMatches<{ score: string; status: GradeStatus; notes: string }>(
              draftKey,
              d.studentId,
              (entry) =>
                String(entry.score ?? '') === d.scoreStr &&
                String(entry.notes ?? '') === d.notes
            );
          }
        }
        bumpSnapshotVersion();
        const remaining = diffModifiedAdminGradeRows(
          rowsRef.current.map((r) => {
            const match = dirtyPayload.find((d) => d.studentId === r.studentId);
            return match ? { ...r, status: 'draft' as GradeStatus } : r;
          }),
          savedSnapshotRef.current
        ).map((r) => r.studentId);
        setDirtyStudentIds(remaining);
        if (remaining.length === 0) {
          setManualRestoredDraft(false);
          if (draftKey) clearLocalDraftKey(draftKey);
          setAutoSaveStatus('saved');
          setAutoSaveNote('تم حفظ التعديلات تلقائياً كدفعة واحدة');
        }
      })
      .catch(() => {
        // Local IndexedDB/localStorage draft remains intact for safe retry on next open
      });
  }, [
    admin.username,
    buildBatchContextKey,
    bumpSnapshotVersion,
    canEdit,
    classId,
    effectiveSectionId,
    entryMode,
    examId,
    isMinisterialQualSelected,
    maxScore,
    selectedExamObj?.name,
    selectedSubjectObj?.name,
    selectedYearId,
    subjectId,
  ]);

  // Warn on closing/refreshing, flush local draft immediately, & auto-commit dirty grades via writeBatch once on leave
  useUnsavedDraftProtection({
    hasPendingDrafts:
      canEdit && (manualPendingCount > 0 || qualPendingCount > 0 || exemptPendingCount > 0),
    onFlushLocalDraft: flushActiveLocalDraftOnly,
    onAutoBatchFlush: autoBatchFlushManualGradesOnLeave,
  });

  const handleBatchStatus = async (status: GradeStatus) => {
    setFeedback(null);
    // Publish = Save dirty edits AND publish together in ONE step (never require pressing Save first!)
    if (status === 'published' && canEdit && canPublish) {
      const dirtyIds = diffModifiedAdminGradeRows(rowsRef.current, savedSnapshotRef.current).map(
        (r) => r.studentId
      );
      if (dirtyIds.length > 0) {
        const savedOk = await saveManualEntries(dirtyIds, true, true);
        if (!savedOk) return;
      }
    }

    setSaving(true);
    const prevRowsSnapshot = rowsRef.current;
    try {
      const res = await apiFetch<{
        updatedCount: number;
        publishedItems?: PublishedGradeNotificationItem[];
      }>('/api/admin/grades/status', {
        method: 'POST',
        body: JSON.stringify({
          ...(selectedYearId ? { yearId: selectedYearId } : {}),
          classId: Number(classId),
          sectionId: effectiveSectionId === 'all' ? 'all' : Number(effectiveSectionId),
          subjectId: Number(subjectId),
          examId: Number(examId),
          status,
        }),
      });
      setRows((prev) =>
        prev.map((row) => (row.score.trim() !== '' ? { ...row, status } : row))
      );
      for (const row of prevRowsSnapshot) {
        const snap = savedSnapshotRef.current[row.studentId];
        if (snap && snap.score.trim() !== '') {
          savedSnapshotRef.current[row.studentId] = { ...snap, status };
        }
      }
      bumpSnapshotVersion();
      setFeedback({
        type: 'success',
        message:
          status === 'published'
            ? `تم حفظ ونشر ${res.updatedCount} درجة في "${GRADE_STATUS_LABELS[status]}" بنجاح.`
            : `تم تحديث حالة ${res.updatedCount} درجة مرصودة إلى "${GRADE_STATUS_LABELS[status]}".`,
      });
      if (status === 'published' && res.updatedCount > 0) {
        const notifyItems =
          Array.isArray(res.publishedItems) && res.publishedItems.length > 0
            ? res.publishedItems.map((it) => ({
                ...it,
                status: 'published' as const,
              }))
            : prevRowsSnapshot
                .filter((r) => r.score.trim() !== '' && Number.isFinite(Number(r.score)))
                .map((r) => ({
                  studentNationalId: r.inquiryCode,
                  studentName: r.fullName,
                  subjectId: Number(subjectId),
                  subjectName: selectedSubjectObj?.name || 'المادة',
                  examId: Number(examId),
                  examName: selectedExamObj?.name || 'الامتحان',
                  score: Number(r.score),
                  status: 'published' as const,
                }));
        void emitStudentGradeNotifications({
          actorName: admin.fullName,
          action: 'published',
          items: notifyItems,
        });
      }
      void loadBatch(true);
      onChanged({ silent: true });
    } catch (err: any) {
      setRows(prevRowsSnapshot);
      setFeedback({ type: 'error', message: err?.message || 'تعذر تحديث الحالة.' });
    } finally {
      setSaving(false);
    }
  };

  const handlePublishAllSubjects = async () => {
    if (!classId || !examId) return;
    setFeedback(null);
    // Ensure any dirty edits in the currently open subject are saved & published first
    if (canEdit && canPublish && subjectId) {
      const dirtyIds = diffModifiedAdminGradeRows(rowsRef.current, savedSnapshotRef.current).map(
        (r) => r.studentId
      );
      if (dirtyIds.length > 0) {
        const savedOk = await saveManualEntries(dirtyIds, true, true);
        if (!savedOk) return;
      }
    }
    setSaving(true);
    try {
      const res = await apiFetch<{
        updatedCount: number;
        subjectCount: number;
        publishedSubjectCount?: number;
        publishedItems?: PublishedGradeNotificationItem[];
      }>('/api/admin/grades/publish-all-subjects', {
        method: 'POST',
        body: JSON.stringify({
          ...(selectedYearId ? { yearId: selectedYearId } : {}),
          classId: Number(classId),
          sectionId: effectiveSectionId === 'all' ? 'all' : Number(effectiveSectionId),
          examId: Number(examId),
          status: 'published',
        }),
      });
      setFeedback({
        type: 'success',
        message:
          res.updatedCount > 0
            ? `تم نشر جميع المواد دفعة واحدة لهذا الامتحان (${res.subjectCount} مادة — ${res.updatedCount} درجة معتمدة). يمكنك الآن إنشاء رابط النشرة من قسم "الإعلانات والاعتراضات".`
            : 'لا توجد درجات مسجلة لنشرها في هذا الامتحان وهذا الصف حتى الآن.',
      });
      if (
        res.updatedCount > 0 &&
        Array.isArray(res.publishedItems) &&
        res.publishedItems.length > 0
      ) {
        void emitStudentGradeNotifications({
          actorName: admin.fullName,
          action: 'published',
          isAllSubjectsBatch: true,
          publishedSubjectCount: res.publishedSubjectCount ?? res.subjectCount,
          items: res.publishedItems.map((it) => ({
            ...it,
            status: 'published' as const,
          })),
        });
      }
      await loadBatch(true);
      onChanged();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'تعذر نشر جميع المواد.' });
    } finally {
      setSaving(false);
    }
  };

  const handleCalculateEfforts = async () => {
    if (!classId || !canEdit) return;
    if (isTeacher && !subjectId) {
      setFeedback({ type: 'error', message: 'يرجى اختيار المادة الدراسية أولاً.' });
      return;
    }
    const safeTarget: EffortCalculationTarget = isTeacher
      ? calcTarget === 'sem1Average' || calcTarget === 'sem2Average' || calcTarget === 'bothTerms'
        ? calcTarget
        : 'bothTerms'
      : calcTarget;
    const safeSubjectId =
      isTeacher || calcSubjectScope === 'selected' ? Number(subjectId) : 'all';

    setFeedback(null);
    setCalculating(true);
    try {
      const res = await apiFetch<EffortCalculationResult>('/api/admin/grades/calculate-efforts', {
        method: 'POST',
        body: JSON.stringify({
          ...(selectedYearId ? { yearId: selectedYearId } : {}),
          target: safeTarget,
          classId: Number(classId),
          sectionId: effectiveSectionId === 'all' ? 'all' : Number(effectiveSectionId),
          subjectId: safeSubjectId,
          requirePublishedComponents: calcRequirePublished,
          targetStatus: canPublish ? calcTargetStatus : 'draft',
        }),
      });
      setFeedback({
        type: 'success',
        message:
          res.calculatedCount > 0
            ? `تم حساب ${res.targetExamNames.join('، ')}: ${res.calculatedCount} درجة (${res.status === 'published' ? 'منشورة' : 'مسودة'})، غير مكتمل: ${res.skippedIncompleteCount}.`
            : `لا توجد درجات مكتملة للحساب في هذا النطاق (غير مكتمل: ${res.skippedIncompleteCount}).`,
      });
      if (
        res.calculatedCount > 0 &&
        res.status === 'published' &&
        Array.isArray(res.publishedItems) &&
        res.publishedItems.length > 0
      ) {
        void emitStudentGradeNotifications({
          actorName: admin.fullName,
          action: 'published',
          isAllSubjectsBatch: !isTeacher && calcSubjectScope !== 'selected',
          publishedSubjectCount: res.publishedSubjectCount,
          items: res.publishedItems.map((it) => ({
            ...it,
            status: 'published' as const,
          })),
        });
      }
      await loadBatch(true);
      onChanged();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'تعذر تنفيذ حساب السعي.' });
    } finally {
      setCalculating(false);
    }
  };

  const handleCalculateActiveAdminEffort = async () => {
    if (!activeEffortKind || !classId || !subjectId || !canEdit) return;
    setFeedback(null);
    setCalculating(true);
    const effortTitle = getAdminEffortTitle(activeEffortKind);
    const targetKey = getAdminEffortTargetKey(activeEffortKind);
    try {
      const res = await apiFetch<EffortCalculationResult>('/api/admin/grades/calculate-efforts', {
        method: 'POST',
        body: JSON.stringify({
          ...(selectedYearId ? { yearId: selectedYearId } : {}),
          target: targetKey,
          classId: Number(classId),
          sectionId: effectiveSectionId === 'all' ? 'all' : Number(effectiveSectionId),
          subjectId: Number(subjectId),
          requirePublishedComponents: false,
          targetStatus: 'draft',
        }),
      });

      const incompleteCount = res.skippedIncompleteCount ?? 0;
      if (res.calculatedCount > 0) {
        setFeedback({
          type: 'success',
          message: `تم حساب وحفظ ${effortTitle} لـ ${res.calculatedCount} طالب${incompleteCount > 0 ? ` · تنبيه: ${incompleteCount} طالب غير مكتمل الدرجات المطلوبة ولم يُحتسب لهم` : ''}.`,
        });
      } else {
        setFeedback({
          type: 'error',
          message: `لا توجد درجات مكتملة لحساب ${effortTitle} (غير مكتمل: ${incompleteCount} طالب). يرجى استكمال الدرجات المطلوبة أولاً.`,
        });
      }

      await Promise.all([loadBatch(true), loadYearSnapshot()]);
      onChanged();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || `تعذر حساب ${effortTitle}.` });
    } finally {
      setCalculating(false);
    }
  };

  const handleCalculateFinalGrades = async () => {
    if (!isFinalGradeSelected || !classId || !subjectId || !examId || !canEdit) return;
    setFeedback(null);
    setCalculating(true);
    try {
      let exemptApplied = 0;
      let examComputed = 0;
      let incompleteCount = 0;
      const entriesToSave: Array<{
        studentId: number;
        score: number;
        status: GradeStatus;
        notes: string;
      }> = [];
      const patchById = new Map<number, { score: string; notes: string }>();

      for (const r of rowsRef.current) {
        const fgEval = finalGradeEvalByStudentId[r.studentId];
        if (!fgEval || fgEval.computedFinalGrade === null) {
          incompleteCount += 1;
          continue;
        }
        const nextScoreStr = String(fgEval.computedFinalGrade);
        const nextNotes = fgEval.isExempt ? 'معفو' : r.notes;
        patchById.set(r.studentId, { score: nextScoreStr, notes: nextNotes });
        entriesToSave.push({
          studentId: r.studentId,
          score: fgEval.computedFinalGrade,
          status: r.status === 'published' ? 'published' : 'draft',
          notes: nextNotes,
        });
        if (fgEval.isExempt) exemptApplied += 1;
        else examComputed += 1;
      }

      if (entriesToSave.length === 0) {
        setFeedback({
          type: 'error',
          message: `لا توجد درجات مكتملة لحساب الدرجة النهائية (غير مكتمل: ${incompleteCount} طالب). يرجى استكمال السعي السنوي والامتحان النهائي أولاً.`,
        });
        return;
      }

      const targetYearId = selectedYearId ?? undefined;
      const fgSaveRes = await saveWithOfflineFallback(
        '/api/admin/grades/save',
        'POST',
        {
          ...(targetYearId ? { yearId: targetYearId } : {}),
          subjectId: Number(subjectId),
          examId: Number(examId),
          entries: entriesToSave,
        },
        `حساب الدرجة النهائية (${entriesToSave.length} طالب)`
      );

      setRows((prev) =>
        prev.map((row) => {
          const patch = patchById.get(row.studentId);
          return patch ? { ...row, score: patch.score, notes: patch.notes } : row;
        })
      );
      if (!fgSaveRes.queued) {
        for (const entry of entriesToSave) {
          savedSnapshotRef.current[entry.studentId] = {
            score: String(entry.score),
            status: entry.status,
            notes: entry.notes,
          };
        }
        bumpSnapshotVersion();
        setDirtyStudentIds((prev) => prev.filter((id) => !patchById.has(id)));
      }
      setFeedback({
        type: 'success',
        message: `تم حساب وحفظ الدرجة النهائية لـ ${entriesToSave.length} طالب (معفو: ${exemptApplied} · بالامتحان النهائي: ${examComputed}${incompleteCount > 0 ? ` · غير مكتمل: ${incompleteCount}` : ''}).`,
      });
      await Promise.all([loadBatch(true), loadYearSnapshot()]);
      onChanged();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'تعذر حساب الدرجة النهائية.' });
    } finally {
      setCalculating(false);
    }
  };

  const handleCalculateFinalExamExemptions = async () => {
    if (!isFinalExamSelected || !classId || !canEdit) return;
    setFeedback(null);
    setCalculating(true);
    try {
      const res = await apiFetch<{
        ok: boolean;
        processedStudents: number;
        generalExemptCount: number;
        individualSubjectCount: number;
        status: 'draft' | 'published';
      }>('/api/admin/exemptions/calculate', {
        method: 'POST',
        body: JSON.stringify({
          ...(selectedYearId ? { yearId: selectedYearId } : {}),
          classId: Number(classId),
          sectionId: effectiveSectionId || 'all',
          targetStatus: 'draft',
        }),
      });
      setFeedback({
        type: 'success',
        message: `تم حساب واعتماد الإعفاء لـ ${res.processedStudents} طالب: إعفاء عام (${res.generalExemptCount}) · مواد إعفاء فردي (${res.individualSubjectCount}).`,
      });
      await Promise.all([loadBatch(true), loadYearSnapshot()]);
      onChanged();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'تعذر حساب الإعفاء.' });
    } finally {
      setCalculating(false);
    }
  };

  const handleDownloadScopedTemplate = async (scope: 'selected' | 'all') => {
    setDownloadingTemplate(true);
    setFeedback(null);
    try {
      const params = new URLSearchParams({
        ...(selectedYearId ? { yearId: String(selectedYearId) } : {}),
        classId,
        sectionId: effectiveSectionId || 'all',
        subjectId: scope === 'all' ? 'all' : subjectId,
        examId,
      });
      const clsLabel = selectedClassObj?.name || 'الصف';
      const subjLabel = selectedSubjectObj?.name || 'المادة';
      const examLabel = selectedExamObj?.name || 'الامتحان';
      await apiDownload(
        `/api/admin/export/template/grades?${params.toString()}`,
        scope === 'all'
          ? `قالب-درجات-كل-المواد-${clsLabel}-${examLabel}.xlsx`
          : `قالب-درجات-${subjLabel}-${clsLabel}-${examLabel}.xlsx`
      );
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'تعذر تنزيل قالب الدرجات.' });
    } finally {
      setDownloadingTemplate(false);
    }
  };

  const handleExportGradesExcel = async (scope: 'subject' | 'all' = 'all') => {
    setDownloadingTemplate(true);
    setFeedback(null);
    try {
      const params = new URLSearchParams({
        ...(selectedYearId ? { yearId: String(selectedYearId) } : {}),
        ...(classId ? { classId } : {}),
        ...(effectiveSectionId && effectiveSectionId !== 'all' ? { sectionId: effectiveSectionId } : {}),
        ...(examId ? { examId } : {}),
        ...(scope === 'subject' && subjectId ? { subjectId } : {}),
      });
      const clsLabel = selectedClassObj?.name || 'جميع-الصفوف';
      const subjLabel = selectedSubjectObj?.name || 'المادة';
      await apiDownload(
        `/api/admin/export/grades.xlsx?${params.toString()}`,
        scope === 'subject' && subjectId
          ? `سجل-درجات-${subjLabel}-${clsLabel}.xlsx`
          : `سجل-الدرجات-${clsLabel}.xlsx`
      );
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'تعذر تصدير سجل الدرجات.' });
    } finally {
      setDownloadingTemplate(false);
    }
  };

  const handleExportQualificationRegister = async () => {
    if (!classId) return;
    setDownloadingTemplate(true);
    setFeedback(null);
    try {
      const qs = new URLSearchParams({
        ...(selectedYearId ? { yearId: String(selectedYearId) } : {}),
        classId: String(classId),
        ...(effectiveSectionId && effectiveSectionId !== 'all' ? { sectionId: effectiveSectionId } : {}),
      });
      const clsLabel = selectedClassObj?.name || 'السادس-العلمي';
      await apiDownload(`/api/admin/export/grade6-qualification.xlsx?${qs.toString()}`, `سجل-تأهيل-السادس-${clsLabel}.xlsx`);
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'تعذر تصدير سجل التأهيل الوزاري.' });
    } finally {
      setDownloadingTemplate(false);
    }
  };

  const handleExportExemptionsRegister = async () => {
    if (!classId) return;
    setDownloadingTemplate(true);
    setFeedback(null);
    try {
      const qs = new URLSearchParams({
        ...(selectedYearId ? { yearId: String(selectedYearId) } : {}),
        classId: String(classId),
        ...(effectiveSectionId && effectiveSectionId !== 'all' ? { sectionId: effectiveSectionId } : {}),
      });
      const clsLabel = selectedClassObj?.name || 'الصف';
      await apiDownload(`/api/admin/export/exemptions.xlsx?${qs.toString()}`, `سجل-الإعفاءات-${clsLabel}.xlsx`);
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'تعذر تصدير سجل الإعفاءات.' });
    } finally {
      setDownloadingTemplate(false);
    }
  };

  // Grade 6 Ministerial Qualification handlers (local draft only until explicit Batch Save)
  const syncQualDraftLocal = (nextRows: QualGridRow[]) => {
    if (!classId) return;
    const qualDraftKey = buildLocalDraftKey({
      kind: 'qual',
      owner: admin.username,
      yearId: selectedYearId,
      classId,
      sectionId: effectiveSectionId || 'all',
    });
    const modified = diffModifiedQualRows(nextRows, qualSavedSnapshotRef.current);
    setQualDirty(modified.length > 0);
    if (modified.length === 0) {
      clearLocalDraftKey(qualDraftKey);
      setQualRestoredDraft(false);
      setQualAutoState('idle');
      return;
    }
    const payload: Record<
      string,
      {
        overallDecision: MinisterialDecision | null;
        overallNotes: string;
        subjectDecisions: Record<number, MinisterialDecision | null>;
      }
    > = {};
    for (const r of modified) {
      payload[String(r.studentId)] = {
        overallDecision: r.overallDecision,
        overallNotes: r.overallNotes,
        subjectDecisions: r.subjectDecisions,
      };
    }
    flushLocalDraftSnapshot(qualDraftKey, payload);
  };

  const updateQualRowSubject = (
    studentId: number,
    subjId: number,
    val: MinisterialDecision | null
  ) => {
    qualEditVersionRef.current += 1;
    setQualAutoState('idle');
    setQualRows((prev) => {
      const next = prev.map((r) =>
        r.studentId === studentId
          ? { ...r, subjectDecisions: { ...r.subjectDecisions, [subjId]: val } }
          : r
      );
      syncQualDraftLocal(next);
      return next;
    });
  };

  const updateQualRowOverall = (
    studentId: number,
    val: MinisterialDecision | null,
    notes?: string
  ) => {
    qualEditVersionRef.current += 1;
    setQualAutoState('idle');
    setQualRows((prev) => {
      const next = prev.map((r) =>
        r.studentId === studentId
          ? {
              ...r,
              overallDecision: val,
              ...(notes !== undefined ? { overallNotes: notes } : {}),
            }
          : r
      );
      syncQualDraftLocal(next);
      return next;
    });
  };

  const handleSaveQualification = async (targetStatus: 'draft' | 'published') => {
    if (isTeacher || qualRows.length === 0) return;
    const modifiedRows = diffModifiedQualRows(qualRows, qualSavedSnapshotRef.current);
    const targetRows =
      targetStatus === 'published'
        ? qualRows.filter(
            (r) =>
              modifiedRows.some((m) => m.studentId === r.studentId) ||
              r.overallStatus !== 'published'
          )
        : modifiedRows;
    if (targetRows.length === 0) {
      setFeedback({ type: 'success', message: 'جميع قرارات التأهيل الوزاري محفوظة بالفعل.' });
      return;
    }
    setFeedback(null);
    setQualSaving(true);
    setQualAutoState('saving');
    try {
      const entries = targetRows.map((r) => ({
        studentId: r.studentId,
        overallDecision: r.overallDecision,
        overallNotes: r.overallNotes,
        subjectDecisions: qualSubjects.map((sub) => ({
          subjectId: sub.id,
          decision: r.subjectDecisions[sub.id] ?? null,
        })),
      }));
      const res = await apiFetch<{
        savedSubjects: number;
        savedOverall: number;
        status: 'draft' | 'published';
      }>('/api/admin/grade6-qualification/save', {
        method: 'POST',
        body: JSON.stringify({
          ...(selectedYearId ? { yearId: selectedYearId } : {}),
          entries,
          status: targetStatus,
        }),
      });
      if (classId) {
        clearLocalDraftKey(
          buildLocalDraftKey({
            kind: 'qual',
            owner: admin.username,
            yearId: selectedYearId,
            classId,
            sectionId: effectiveSectionId || 'all',
          })
        );
      }
      setQualDirty(false);
      setQualRestoredDraft(false);
      setQualAutoState('saved');
      setFeedback({
        type: 'success',
        message:
          res.status === 'published'
            ? `تم اعتماد ونشر التأهيل الوزاري لـ ${targetRows.length} طالب بنجاح (${res.savedSubjects} تأهيل مادة، ${res.savedOverall} قرار عام).`
            : `تم حفظ مسودة التأهيل الوزاري لـ ${targetRows.length} طالب معدّل (${res.savedSubjects} مادة، ${res.savedOverall} قرار عام).`,
      });
      await loadQualificationGrid(true);
      onChanged();
    } catch (err: any) {
      setQualAutoState('error');
      setFeedback({ type: 'error', message: err?.message || 'تعذر حفظ التأهيل الوزاري.' });
    } finally {
      setQualSaving(false);
    }
  };

  const handleDiscardQualDraft = () => {
    if (classId) {
      clearLocalDraftKey(
        buildLocalDraftKey({
          kind: 'qual',
          owner: admin.username,
          yearId: selectedYearId,
          classId,
          sectionId: effectiveSectionId || 'all',
        })
      );
    }
    setQualRows((prev) =>
      prev.map((r) => {
        const snap = qualSavedSnapshotRef.current[r.studentId];
        if (!snap) return r;
        return {
          ...r,
          overallDecision: snap.overallDecision,
          overallNotes: snap.overallNotes,
          subjectDecisions: { ...snap.subjectDecisions },
        };
      })
    );
    setQualDirty(false);
    setQualRestoredDraft(false);
    setQualAutoState('idle');
    setFeedback({ type: 'success', message: 'تم تجاهل مسودة التأهيل المحلية.' });
  };

  const handleCalculateQualification = async () => {
    if (isTeacher || !classId) return;
    setFeedback(null);
    setQualSaving(true);
    try {
      const res = await apiFetch<{
        processedCount: number;
        qualifiedCount: number;
        notQualifiedCount: number;
        incompleteCount: number;
        status: 'draft' | 'published';
      }>('/api/admin/grade6-qualification/calculate', {
        method: 'POST',
        body: JSON.stringify({
          ...(selectedYearId ? { yearId: selectedYearId } : {}),
          classId: Number(classId),
          sectionId: effectiveSectionId || 'all',
          targetStatus: canPublish ? qualCalcStatus : 'draft',
        }),
      });
      setQualCalcSummary({
        qualifiedCount: res.qualifiedCount,
        notQualifiedCount: res.notQualifiedCount,
        incompleteCount: res.incompleteCount,
        status: res.status,
      });
      setFeedback({
        type: 'success',
        message: `تم احتساب التأهيل الوزاري بأمر المدير (ضابط ${qualRuleInfo.maxFail} دروس + ${qualRuleInfo.bonus} قرار): مؤهل ${res.qualifiedCount} · غير مؤهل ${res.notQualifiedCount} · غير مكتمل السعي السنوي ${res.incompleteCount} (${res.status === 'published' ? 'منشور' : 'مسودة للمراجعة'}).`,
      });
      await loadQualificationGrid(true);
      onChanged();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'تعذر تنفيذ حساب التأهيل الوزاري.' });
    } finally {
      setQualSaving(false);
    }
  };

  const handleDownloadQualificationTemplate = async () => {
    if (!classId) return;
    setDownloadingTemplate(true);
    setFeedback(null);
    try {
      const qs = new URLSearchParams({
        ...(selectedYearId ? { yearId: String(selectedYearId) } : {}),
        classId,
        sectionId: effectiveSectionId || 'all',
      }).toString();
      await apiDownload(
        `/api/admin/export/template/grade6-qualification?${qs}`,
        `قالب-تأهيل-السادس-${selectedClassObj?.name || 'السادس-العلمي'}.xlsx`
      );
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'تعذر تنزيل قالب التأهيل الوزاري.' });
    } finally {
      setDownloadingTemplate(false);
    }
  };

  const handleQualExcelUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFeedback(null);
    setQualImportPreview(null);
    setQualSaving(true);
    try {
      const buffer = await file.arrayBuffer();
      const normalized = parseSpreadsheetBuffer(buffer, file.name);
      setQualImportRawRows(normalized);
      const previewRes = await apiFetch<ImportPreviewResponse<QualImportPreviewNormalized>>(
        '/api/admin/grade6-qualification/import-preview',
        {
          method: 'POST',
          body: JSON.stringify({
            ...(selectedYearId ? { yearId: selectedYearId } : {}),
            classId: Number(classId),
            sectionId: effectiveSectionId || 'all',
            rows: normalized,
          }),
        }
      );
      setQualImportPreview(previewRes);
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'تعذر قراءة ملف التأهيل الوزاري.' });
    } finally {
      setQualSaving(false);
      e.target.value = '';
    }
  };

  const handleCommitQualImport = async () => {
    if (qualImportRawRows.length === 0) return;
    setFeedback(null);
    setQualSaving(true);
    try {
      await apiFetch('/api/admin/grade6-qualification/import-commit', {
        method: 'POST',
        body: JSON.stringify({
          ...(selectedYearId ? { yearId: selectedYearId } : {}),
          classId: Number(classId),
          sectionId: effectiveSectionId || 'all',
          rows: qualImportRawRows,
          targetStatus: canPublish ? qualImportStatus : 'draft',
        }),
      });
      setQualImportPreview(null);
      setQualImportRawRows([]);
      setFeedback({
        type: 'success',
        message: 'تم اعتماد استيراد قرارات التأهيل الوزاري وحفظها في النظام.',
      });
      await loadQualificationGrid(true);
      onChanged();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'تعذر اعتماد استيراد التأهيل.' });
    } finally {
      setQualSaving(false);
    }
  };

  // Non-Ministerial Iraqi Exemptions handlers (local draft only until explicit Batch Save)
  const syncExemptDraftLocal = (nextRows: ExemptionGridRow[]) => {
    if (!classId) return;
    const exemptDraftKey = buildLocalDraftKey({
      kind: 'exemptions',
      owner: admin.username,
      yearId: selectedYearId,
      classId,
      sectionId: effectiveSectionId || 'all',
    });
    const modified = diffModifiedExemptRows(nextRows, exemptSavedSnapshotRef.current);
    setExemptDirty(modified.length > 0);
    if (modified.length === 0) {
      clearLocalDraftKey(exemptDraftKey);
      setExemptRestoredDraft(false);
      setExemptAutoState('idle');
      return;
    }
    const payload: Record<
      string,
      {
        overallDecision: ExemptionDecision | null;
        subjectDecisions: Record<number, ExemptionDecision | null>;
        subjectTypes: Record<number, 'individual' | 'general'>;
      }
    > = {};
    for (const r of modified) {
      payload[String(r.studentId)] = {
        overallDecision: r.overallDecision,
        subjectDecisions: r.subjectDecisions,
        subjectTypes: r.subjectTypes,
      };
    }
    flushLocalDraftSnapshot(exemptDraftKey, payload);
  };

  const updateExemptionSubject = (
    studentId: number,
    subjId: number,
    val: ExemptionDecision | null
  ) => {
    exemptEditVersionRef.current += 1;
    setExemptAutoState('idle');
    setExemptRows((prev) => {
      const next = prev.map((r) =>
        r.studentId === studentId
          ? {
              ...r,
              subjectDecisions: { ...r.subjectDecisions, [subjId]: val },
              subjectTypes: {
                ...r.subjectTypes,
                [subjId]: r.overallDecision === 'exempt' ? ('general' as const) : ('individual' as const),
              },
            }
          : r
      );
      syncExemptDraftLocal(next);
      return next;
    });
  };

  const updateExemptionOverall = (studentId: number, val: ExemptionDecision | null) => {
    exemptEditVersionRef.current += 1;
    setExemptAutoState('idle');
    setExemptRows((prev) => {
      const next = prev.map((r) => {
        if (r.studentId !== studentId) return r;
        const nextSubjDecisions = { ...r.subjectDecisions };
        const nextSubjTypes = { ...r.subjectTypes };
        if (val === 'exempt') {
          for (const sub of exemptSubjects) {
            nextSubjDecisions[sub.id] = 'exempt';
            nextSubjTypes[sub.id] = 'general';
          }
        }
        return {
          ...r,
          overallDecision: val,
          subjectDecisions: nextSubjDecisions,
          subjectTypes: nextSubjTypes,
        };
      });
      syncExemptDraftLocal(next);
      return next;
    });
  };

  const handleSaveExemptions = async (targetStatus: 'draft' | 'published') => {
    if (isTeacher || exemptRows.length === 0) return;
    const modifiedRows = diffModifiedExemptRows(exemptRows, exemptSavedSnapshotRef.current);
    const targetRows =
      targetStatus === 'published'
        ? exemptRows.filter(
            (r) =>
              modifiedRows.some((m) => m.studentId === r.studentId) ||
              r.overallStatus !== 'published'
          )
        : modifiedRows;
    if (targetRows.length === 0) {
      setFeedback({ type: 'success', message: 'جميع قرارات الإعفاء محفوظة بالفعل.' });
      return;
    }
    setFeedback(null);
    setExemptSaving(true);
    setExemptAutoState('saving');
    const snapshot = targetRows.map((r) => ({
      studentId: r.studentId,
      overallDecision: r.overallDecision,
      annualAverage: r.annualAverage,
      subjectDecisions: { ...r.subjectDecisions },
      subjectTypes: { ...r.subjectTypes },
    }));
    try {
      const res = await saveWithOfflineFallback<{
        ok: boolean;
        savedCount: number;
        status: 'draft' | 'published';
      }>(
        '/api/admin/exemptions/save',
        'POST',
        {
          ...(selectedYearId ? { yearId: selectedYearId } : {}),
          classId: Number(classId),
          entries: snapshot,
          status: targetStatus,
        },
        'حفظ قرارات الإعفاء'
      );

      if (classId) {
        clearLocalDraftKey(
          buildLocalDraftKey({
            kind: 'exemptions',
            owner: admin.username,
            yearId: selectedYearId,
            classId,
            sectionId: effectiveSectionId || 'all',
          })
        );
      }

      if (res.queued) {
        setFeedback({
          type: 'success',
          message: 'تم حفظ قرارات الإعفاء محلياً دون اتصال، وستُزامَن فور عودة الإنترنت.',
        });
      } else {
        setFeedback({
          type: 'success',
          message:
            res.response?.status === 'published'
              ? `تم اعتماد ونشر قرارات الإعفاء الفردي والعام (${res.response?.savedCount ?? snapshot.length} طالب).`
              : `تم حفظ مسودة قرارات الإعفاء لـ ${res.response?.savedCount ?? snapshot.length} طالب معدّل.`,
        });
        await loadExemptionsGrid(true);
        onChanged();
      }
      setExemptDirty(false);
      setExemptRestoredDraft(false);
      setExemptAutoState('saved');
    } catch (err: any) {
      setExemptAutoState('error');
      setFeedback({ type: 'error', message: err?.message || 'تعذر حفظ قرارات الإعفاء.' });
    } finally {
      setExemptSaving(false);
    }
  };

  const handleDiscardExemptDraft = () => {
    if (classId) {
      clearLocalDraftKey(
        buildLocalDraftKey({
          kind: 'exemptions',
          owner: admin.username,
          yearId: selectedYearId,
          classId,
          sectionId: effectiveSectionId || 'all',
        })
      );
    }
    setExemptRows((prev) =>
      prev.map((r) => {
        const snap = exemptSavedSnapshotRef.current[r.studentId];
        if (!snap) return r;
        return {
          ...r,
          overallDecision: snap.overallDecision,
          subjectDecisions: { ...snap.subjectDecisions },
          subjectTypes: { ...snap.subjectTypes },
        };
      })
    );
    setExemptDirty(false);
    setExemptRestoredDraft(false);
    setExemptAutoState('idle');
    setFeedback({ type: 'success', message: 'تم تجاهل مسودة الإعفاء المحلية.' });
  };

  const handleCalculateExemptions = async () => {
    if (isTeacher || !classId) return;
    setFeedback(null);
    setExemptSaving(true);
    try {
      const res = await apiFetch<{
        ok: boolean;
        processedStudents: number;
        generalExemptCount: number;
        individualSubjectCount: number;
        status: 'draft' | 'published';
      }>('/api/admin/exemptions/calculate', {
        method: 'POST',
        body: JSON.stringify({
          ...(selectedYearId ? { yearId: selectedYearId } : {}),
          classId: Number(classId),
          sectionId: effectiveSectionId || 'all',
          targetStatus: canPublish ? exemptCalcStatus : 'draft',
        }),
      });
      setExemptCalcSummary({
        processedStudents: res.processedStudents,
        generalCount: res.generalExemptCount,
        individualCount: res.individualSubjectCount,
        status: res.status,
      });
      setFeedback({
        type: 'success',
        message: `تم احتساب الإعفاءات بأمر المدير (${res.processedStudents} طالب): إعفاء عام (${res.generalExemptCount}) · مواد إعفاء فردي (${res.individualSubjectCount}) [${res.status === 'published' ? 'منشور للطلبة' : 'مسودة للمراجعة'}].`,
      });
      await loadExemptionsGrid(true);
      onChanged();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'تعذر تنفيذ احتساب الإعفاءات.' });
    } finally {
      setExemptSaving(false);
    }
  };

  const handleDownloadExemptionTemplate = async () => {
    if (!classId) return;
    setDownloadingTemplate(true);
    setFeedback(null);
    try {
      const qs = new URLSearchParams({
        ...(selectedYearId ? { yearId: String(selectedYearId) } : {}),
        classId,
        sectionId: effectiveSectionId || 'all',
      }).toString();
      await apiDownload(
        `/api/admin/export/template/exemptions?${qs}`,
        `قالب-الإعفاءات-${selectedClassObj?.name || 'الصف'}.xlsx`
      );
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'تعذر تنزيل قالب الإعفاءات.' });
    } finally {
      setDownloadingTemplate(false);
    }
  };

  const handleExemptionExcelUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFeedback(null);
    setExemptImportPreview(null);
    setExemptSaving(true);
    try {
      const buffer = await file.arrayBuffer();
      const normalized = parseSpreadsheetBuffer(buffer, file.name);
      setExemptImportRawRows(normalized);
      const previewRes = await apiFetch<ImportPreviewResponse<NormalizedExemptionImport>>(
        '/api/admin/exemptions/import-preview',
        {
          method: 'POST',
          body: JSON.stringify({
            ...(selectedYearId ? { yearId: selectedYearId } : {}),
            classId: Number(classId),
            sectionId: effectiveSectionId || 'all',
            rows: normalized,
          }),
        }
      );
      setExemptImportPreview(previewRes);
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'تعذر قراءة ملف الإعفاءات.' });
    } finally {
      setExemptSaving(false);
      e.target.value = '';
    }
  };

  const handleCommitExemptionImport = async () => {
    if (exemptImportRawRows.length === 0) return;
    setFeedback(null);
    setExemptSaving(true);
    try {
      const res = await apiFetch<{ importedCount: number; rejectedCount: number }>(
        '/api/admin/exemptions/import-commit',
        {
          method: 'POST',
          body: JSON.stringify({
            ...(selectedYearId ? { yearId: selectedYearId } : {}),
            classId: Number(classId),
            sectionId: effectiveSectionId || 'all',
            rows: exemptImportRawRows,
            targetStatus: canPublish ? exemptImportStatus : 'draft',
          }),
        }
      );
      setExemptImportPreview(null);
      setExemptImportRawRows([]);
      setFeedback({
        type: 'success',
        message: `تم استيراد واعتماد قرارات الإعفاء (${res.importedCount} طالب، مرفوض: ${res.rejectedCount}).`,
      });
      await loadExemptionsGrid(true);
      onChanged();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'تعذر اعتماد استيراد الإعفاءات.' });
    } finally {
      setExemptSaving(false);
    }
  };

  // Unified Batch Grade Import handlers (supports single subject or all subjects matrix)
  const handleBatchExcelUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFeedback(null);
    setBatchPreview(null);
    setBatchOverrideReason('');
    setBatchFileName(file.name);
    setSaving(true);
    try {
      const buffer = await file.arrayBuffer();
      const normalized = parseSpreadsheetBuffer(buffer, file.name);
      setBatchRawRows(normalized);

      const useAllScope = !isTeacher && batchSubjectScope === 'all';
      const previewRes = await apiFetch<ImportPreviewResponse<NormalizedGradePreview>>(
        '/api/admin/import/preview',
        {
          method: 'POST',
          body: JSON.stringify({
            type: 'grades',
            rows: normalized,
            fileName: file.name,
            ...(selectedYearId ? { yearId: selectedYearId } : {}),
            options: {
              ...(selectedYearId ? { yearId: selectedYearId } : {}),
              defaultSubjectId: useAllScope ? null : Number(subjectId),
              defaultExamId: Number(examId),
              defaultClassId: Number(classId),
              defaultSectionId: effectiveSectionId,
            },
          }),
        }
      );
      setBatchPreview(previewRes);
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'تعذر قراءة ملف Excel.' });
    } finally {
      setSaving(false);
      e.target.value = '';
    }
  };

  const handleCommitBatchExcel = async () => {
    if (batchRawRows.length === 0) return;
    if (!batchGate.canSave) {
      setFeedback({
        type: 'error',
        message: batchGate.blockingMessage || 'يرجى توثيق سبب التجاوز للتحذيرات قبل اعتماد الملف.',
      });
      return;
    }
    setSaving(true);
    setFeedback(null);
    try {
      const useAllScope = !isTeacher && batchSubjectScope === 'all';
      const res = await apiFetch<{ importedCount: number; rejectedCount: number }>(
        '/api/admin/import/commit',
        {
          method: 'POST',
          body: JSON.stringify({
            type: 'grades',
            rows: batchRawRows,
            fileName: batchFileName,
            ...(batchOverrideReason.trim() ? { overrideReason: batchOverrideReason.trim() } : {}),
            ...(selectedYearId ? { yearId: selectedYearId } : {}),
            options: {
              ...(selectedYearId ? { yearId: selectedYearId } : {}),
              defaultSubjectId: useAllScope ? null : Number(subjectId),
              defaultExamId: Number(examId),
              defaultClassId: Number(classId),
              defaultSectionId: effectiveSectionId,
              targetStatus: canPublish ? batchTargetStatus : 'draft',
            },
          }),
        }
      );
      setBatchPreview(null);
      setBatchRawRows([]);
      setBatchFileName('');
      setBatchOverrideReason('');
      setEntryMode('manual');
      setShowStudentsTable(true);
      setFeedback({
        type: 'success',
        message: `تم رفع واعتماد ${res.importedCount} درجة بنجاح (مرفوض: ${res.rejectedCount}).`,
      });
      if (res.importedCount > 0 && batchPreview?.rows) {
        const validRows = batchPreview.rows.filter((r) => r.valid && r.normalized);
        const effStatus: GradeStatus = canPublish && batchTargetStatus === 'published' ? 'published' : 'draft';
        void emitStudentGradeNotifications({
          actorName: admin.fullName,
          action: effStatus === 'published' ? 'published' : 'saved',
          items: validRows.map((r) => ({
            studentNationalId: r.normalized!.inquiryCode,
            studentName: r.normalized!.studentName,
            subjectId: r.normalized!.subjectId,
            subjectName: r.normalized!.subjectName,
            examId: r.normalized!.examId,
            examName: r.normalized!.examName,
            score: r.normalized!.score,
            status: effStatus,
          })),
        });
      }
      await loadBatch(true);
      void loadYearSnapshot();
      onChanged();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'تعذر اعتماد الدرجات المستوردة.' });
    } finally {
      setSaving(false);
    }
  };

  if (isTeacher && allowedClasses.length === 0) {
    return (
      <div className="bg-amber-50 border border-amber-200 rounded-xl p-8 text-center text-sm text-amber-900">
        لم يتم إسناد أي مواد أو صفوف لحسابك التدريسي حتى الآن. يرجى مراجعة مدير المدرسة.
      </div>
    );
  }

  if (isTeacher && entryMode === 'manual') {
    return (
      <TeacherGradesWorkspace
        admin={admin}
        classes={classes}
        sections={sections}
        subjects={subjects}
        exams={exams}
        students={students}
        selectedYearId={selectedYearId}
        canEdit={canEdit}
        canPublish={canPublish}
        syncVersion={syncVersion}
        onSwitchToExcel={() => setEntryMode('batch')}
        onChanged={onChanged}
      />
    );
  }

  return (
    <div className="space-y-3">
      {/* Compact Teacher Assignments Strip */}
      {isTeacher && assignments.length > 0 && (
        <div className="bg-[#0B1F3A] text-white rounded-xl px-3.5 py-2.5 flex flex-wrap items-center gap-2">
          <GraduationCap className="w-4 h-4 text-[#C59B27] shrink-0" />
          <div className="flex flex-wrap gap-1.5 min-w-0">
            {assignments.map((a, i) => (
              <span
                key={i}
                className="px-2 py-0.5 rounded-md bg-white/10 border border-white/15 text-[11px] font-bold text-[#F6E29D]"
              >
                {a.subjectName} · {a.className} ({a.sectionId === null ? 'كل الشعب' : a.sectionName})
              </span>
            ))}
          </div>
        </div>
      )}

      {/* STEP 1: Compact Mode Toggle + Class Buttons + Dropdown Filters */}
      <section className="bg-white dark:bg-[#0D1E35] border border-slate-200 dark:border-slate-700/80 rounded-xl p-2 sm:p-2.5 space-y-2">
        {/* Clean compact 2-mode toggle */}
        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={() => setEntryMode('manual')}
            className={`h-8 px-2.5 rounded-lg border text-[11px] font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
              entryMode === 'manual'
                ? 'bg-[#0B1F3A] border-[#0B1F3A] text-white'
                : 'bg-slate-50 dark:bg-slate-800/70 border-slate-200 dark:border-slate-700 text-[#0B1F3A] dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <PenLine
              className={`w-3 h-3 shrink-0 ${
                entryMode === 'manual' ? 'text-[#E3B946]' : 'text-[#1E4E8C] dark:text-blue-400'
              }`}
            />
            <span className="truncate">الدرجات والرصد اليدوي</span>
          </button>

          <button
            type="button"
            onClick={() => setEntryMode('batch')}
            className={`h-8 px-2.5 rounded-lg border text-[11px] font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
              entryMode === 'batch'
                ? 'bg-[#0B1F3A] border-[#0B1F3A] text-white'
                : 'bg-slate-50 dark:bg-slate-800/70 border-slate-200 dark:border-slate-700 text-[#0B1F3A] dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <FileSpreadsheet
              className={`w-3 h-3 shrink-0 ${
                entryMode === 'batch' ? 'text-[#E3B946]' : 'text-emerald-700 dark:text-emerald-400'
              }`}
            />
            <span className="truncate">استيراد وتصدير Excel</span>
          </button>
        </div>

        {/* Classes as compact direct buttons */}
        <div className="space-y-1">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10.5px] font-bold text-slate-500 dark:text-slate-400">
              الصف الدراسي
            </span>
            {selectedClassObj && !isTeacher && (
              <span className="text-[10px] font-semibold text-slate-500 dark:text-slate-400 inline-flex items-center gap-1">
                {selectedClassObj.isMinisterial ? (
                  <>
                    <Award className="w-3 h-3 text-[#C59B27]" />
                    <span>صف وزاري</span>
                  </>
                ) : (
                  <>
                    <ShieldCheck className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                    <span>خاضع لضوابط الإعفاء</span>
                  </>
                )}
              </span>
            )}
          </div>
          <div
            className="grid gap-1"
            style={{
              gridTemplateColumns: `repeat(${Math.min(Math.max(allowedClasses.length, 1), 3)}, minmax(0, 1fr))`,
            }}
          >
            {allowedClasses.map((cls) => {
              const active = String(cls.id) === classId;
              return (
                <button
                  key={cls.id}
                  type="button"
                  data-active={active ? 'true' : 'false'}
                  onClick={() => {
                    setClassId(String(cls.id));
                    if (canViewAllSections) setSectionId('all');
                  }}
                  className={`h-8 px-2 rounded-lg border text-[11px] font-bold flex items-center justify-center gap-1 transition-colors cursor-pointer whitespace-nowrap truncate ${
                    active
                      ? 'bg-[#0B1F3A] border-[#0B1F3A] text-white'
                      : 'bg-slate-50 dark:bg-slate-800/70 border-slate-200 dark:border-slate-700 text-[#0B1F3A] dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  <GraduationCap
                    className={`w-3 h-3 shrink-0 ${
                      active ? 'text-[#E3B946]' : 'text-[#1E4E8C] dark:text-blue-400'
                    }`}
                  />
                  <span className="truncate">{cls.name}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Compact Dropdown Row: Section · Subject · Exam */}
        <div className="pt-1.5 border-t border-slate-100 dark:border-slate-800 grid grid-cols-3 gap-1.5 sm:gap-2 items-end">
          <label className="space-y-0.5 min-w-0">
            <span className="block text-[10.5px] font-bold text-slate-500 dark:text-slate-400 truncate">
              الشعبة
            </span>
            <select
              id="grades-section"
              value={effectiveSectionId}
              onChange={(e) => setSectionId(e.target.value)}
              className="w-full min-w-0 !h-9 !min-h-[36px] px-1.5 sm:px-2 !pl-6 sm:!pl-7 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] sm:text-xs font-bold text-[#0B1F3A] dark:text-slate-100 cursor-pointer truncate"
            >
              {canViewAllSections && <option value="all">جميع الشعب</option>}
              {filteredSections.map((s) => (
                <option key={s.id} value={s.id}>
                  شعبة {s.name}
                </option>
              ))}
            </select>
          </label>

          <label className="space-y-0.5 min-w-0">
            <span className="block text-[10.5px] font-bold text-slate-500 dark:text-slate-400 truncate">
              المادة الدراسية
            </span>
            <select
              id="grades-subject"
              value={subjectId}
              onChange={(e) => setSubjectId(e.target.value)}
              className="w-full min-w-0 !h-9 !min-h-[36px] px-1.5 sm:px-2 !pl-6 sm:!pl-7 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] sm:text-xs font-bold text-[#0B1F3A] dark:text-slate-100 cursor-pointer truncate"
            >
              {allowedSubjects.map((sub) => (
                <option key={sub.id} value={sub.id}>
                  {sub.name} ({sub.maxScore})
                </option>
              ))}
            </select>
          </label>

          <label className="space-y-0.5 min-w-0">
            <span className="block text-[10.5px] font-bold text-slate-500 dark:text-slate-400 truncate">
              الامتحان / السعي
            </span>
            <select
              id="grades-exam"
              value={examId}
              onChange={(e) => setExamId(e.target.value)}
              className="w-full min-w-0 !h-9 !min-h-[36px] px-1.5 sm:px-2 !pl-6 sm:!pl-7 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] sm:text-xs font-bold text-[#0B1F3A] dark:text-slate-100 cursor-pointer truncate"
            >
              {allowedExams.map((ex) => (
                <option key={ex.id} value={ex.id}>
                  {ex.name}
                </option>
              ))}
              {!isTeacher && selectedClassObj?.isMinisterial && (
                <option value={MINISTERIAL_QUAL_EXAM_ID}>التأهيل الوزاري</option>
              )}
            </select>
          </label>
        </div>

        {/* Quiet inline rule hint */}
        {activeEffortKind === 'annual' && !isTeacher && (
          <div className="pt-1.5 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-[10.5px] text-slate-600 dark:text-slate-300">
            <span className="inline-flex items-center gap-1 font-semibold">
              <Calculator className="w-3 h-3 text-[#1E4E8C] dark:text-blue-400 shrink-0" />
              <span>السعي السنوي = (سعي الفصل الأول + نصف السنة + سعي الفصل الثاني) ÷ 3</span>
            </span>
          </div>
        )}
        {isFinalExamSelected && !isTeacher && (
          <div className="pt-1.5 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-[10.5px] text-slate-600 dark:text-slate-300">
            <span className="inline-flex items-center gap-1 font-semibold">
              <ShieldCheck className="w-3 h-3 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <span>
                ضوابط الإعفاء: العام ≥{activeExemptionRules.generalMinAvg} (كل مادة ≥{activeExemptionRules.minSubject}) · الفردي ≥{activeExemptionRules.individualMin} — للمعفو يُعرض «معفو» ويُقبل إدخال نفس درجة السعي دون خطأ
              </span>
            </span>
          </div>
        )}
        {isFinalGradeSelected && !isTeacher && (
          <div className="pt-1.5 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-[10.5px] text-slate-600 dark:text-slate-300">
            <span className="inline-flex items-center gap-1 font-semibold">
              <Calculator className="w-3 h-3 text-[#1E4E8C] dark:text-blue-400 shrink-0" />
              <span>
                الدرجة النهائية = (السعي السنوي + الامتحان النهائي) ÷ 2 · وللمعفو (عام ≥{activeExemptionRules.generalMinAvg} / كل مادة ≥{activeExemptionRules.minSubject}، أو فردي ≥{activeExemptionRules.individualMin}) تُثبَّت درجة السعي تلقائياً ولا تُعدَّل يدوياً
              </span>
            </span>
          </div>
        )}
        {isMinisterialQualSelected && !isTeacher && (
          <div className="pt-1.5 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-[10.5px] text-slate-600 dark:text-slate-300">
            <span className="inline-flex items-center gap-1 font-semibold">
              <Award className="w-3 h-3 text-[#C59B27] shrink-0" />
              <span>
                ضوابط التأهيل الوزاري للسادس: {activeGrade6Rules.maxFailSubjects} دروس · {activeGrade6Rules.decisionBonus} درجات قرار
              </span>
            </span>
          </div>
        )}
      </section>

      {/* Compact Summary Strip */}
      {entryMode === 'manual' && !isMinisterialQualSelected && (
        <div
          className={`grid gap-1.5 ${
            isFinalExamSelected || isFinalGradeSelected ? 'grid-cols-2 sm:grid-cols-4' : 'grid-cols-3'
          }`}
        >
          <div className="bg-white dark:bg-[#0D1E35] border border-slate-200 dark:border-slate-700/80 rounded-xl px-2 py-1.5 text-center">
            <p className="text-[10px] font-bold text-slate-500 dark:text-slate-400 truncate">
              الطلبة
            </p>
            <p className="text-sm font-extrabold text-[#0B1F3A] dark:text-white tabular-nums leading-tight">
              {manualCounts.total}
            </p>
          </div>
          <div className="bg-white dark:bg-[#0D1E35] border border-amber-200/80 dark:border-amber-800/60 rounded-xl px-2 py-1.5 text-center">
            <p className="text-[10px] font-bold text-amber-700 dark:text-amber-300 truncate">
              محفوظ
            </p>
            <p className="text-sm font-extrabold text-amber-800 dark:text-amber-200 tabular-nums leading-tight">
              {manualCounts.saved}
            </p>
          </div>
          <div className="bg-white dark:bg-[#0D1E35] border border-emerald-200/80 dark:border-emerald-800/60 rounded-xl px-2 py-1.5 text-center">
            <p className="text-[10px] font-bold text-emerald-700 dark:text-emerald-300 truncate">
              منشورة
            </p>
            <p className="text-sm font-extrabold text-emerald-800 dark:text-emerald-200 tabular-nums leading-tight">
              {manualCounts.published}
            </p>
          </div>
          {(isFinalExamSelected || isFinalGradeSelected) && (
            <div className="bg-white dark:bg-[#0D1E35] border border-emerald-200/80 dark:border-emerald-800/60 rounded-xl px-2 py-1.5 text-center">
              <p className="text-[10px] font-bold text-emerald-700 dark:text-emerald-300 truncate">
                معفو
              </p>
              <p className="text-sm font-extrabold text-emerald-800 dark:text-emerald-200 tabular-nums leading-tight">
                {manualCounts.exemptCount}
              </p>
            </div>
          )}
        </div>
      )}

      {entryMode === 'manual' && isMinisterialQualSelected && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
          <div className="bg-white dark:bg-[#0D1E35] border border-slate-200 dark:border-slate-700/80 rounded-xl px-2 py-1.5 text-center">
            <p className="text-[10px] font-bold text-slate-500 dark:text-slate-400 truncate">
              الطلبة
            </p>
            <p className="text-sm font-extrabold text-[#0B1F3A] dark:text-white tabular-nums leading-tight">
              {qualificationRegister.totalStudents}
            </p>
          </div>
          <div className="bg-white dark:bg-[#0D1E35] border border-emerald-200/80 dark:border-emerald-800/60 rounded-xl px-2 py-1.5 text-center">
            <p className="text-[10px] font-bold text-emerald-700 dark:text-emerald-300 truncate">
              مؤهل
            </p>
            <p className="text-sm font-extrabold text-emerald-800 dark:text-emerald-200 tabular-nums leading-tight">
              {qualificationRegister.qualifiedCount}
            </p>
          </div>
          <div className="bg-white dark:bg-[#0D1E35] border border-rose-200/80 dark:border-rose-800/60 rounded-xl px-2 py-1.5 text-center">
            <p className="text-[10px] font-bold text-rose-700 dark:text-rose-300 truncate">
              غير مؤهل
            </p>
            <p className="text-sm font-extrabold text-rose-800 dark:text-rose-200 tabular-nums leading-tight">
              {qualificationRegister.notQualifiedCount}
            </p>
          </div>
          <div className="bg-white dark:bg-[#0D1E35] border border-amber-200/80 dark:border-amber-800/60 rounded-xl px-2 py-1.5 text-center">
            <p className="text-[10px] font-bold text-amber-700 dark:text-amber-300 truncate">
              غير مكتمل
            </p>
            <p className="text-sm font-extrabold text-amber-800 dark:text-amber-200 tabular-nums leading-tight">
              {qualificationRegister.incompleteCount}
            </p>
          </div>
        </div>
      )}

      {/* Pending Safe Local Draft Banner (Manual Grades or Grade 6 Qualification) */}
      {entryMode === 'manual' && !isMinisterialQualSelected && canEdit && manualPendingCount > 0 && (
        <PendingDraftBanner
          pendingCount={manualPendingCount}
          restoredFromStorage={manualRestoredDraft}
          canPublish={canPublish}
          domain="grades"
        />
      )}
      {entryMode === 'manual' && isMinisterialQualSelected && canEdit && qualPendingCount > 0 && (
        <PendingDraftBanner
          pendingCount={qualPendingCount}
          restoredFromStorage={qualRestoredDraft}
          canPublish={canPublish}
          domain="qualification"
        />
      )}

      {/* Non-blocking Advisory Consistency Alert */}
      {entryMode === 'manual' && manualCounts.warnings > 0 && (
        <div
          role="status"
          className="rounded-xl border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/35 px-2.5 py-1.5 flex items-start gap-2 text-[11px] font-bold text-amber-900 dark:text-amber-200"
        >
          <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
          <span>
            تنبيه إرشادي: يوجد {manualCounts.warnings} طالب لديهم نقص في الدرجات المصدرية أو اختلاف حسابي مقارنة بالمحسوب — يمكنك المراجعة أو المتابعة والحفظ بحرية.
          </span>
        </div>
      )}

      {/* Compact Unified Manual Toolbar */}
      {entryMode === 'manual' && (
        <section className="bg-white dark:bg-[#0D1E35] border border-slate-200 dark:border-slate-700/80 rounded-xl p-2 space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <div className="relative flex-1 min-w-[150px]">
              <Search className="w-3 h-3 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="بحث باسم الطالب أو الهوية..."
                className="w-full h-8 pr-7 pl-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-[11.5px] font-medium text-[#0B1F3A] dark:text-slate-100"
              />
            </div>

            <div className="flex items-center gap-1 shrink-0">
              {!isMinisterialQualSelected && autoSaveStatus !== 'idle' && autoSaveNote && (
                <span
                  role="status"
                  className={`h-8 px-2 rounded-lg border text-[10.5px] font-bold inline-flex items-center gap-1 ${
                    autoSaveStatus === 'saving'
                      ? 'bg-blue-50 border-blue-200 text-[#1E4E8C] dark:bg-blue-950/40 dark:border-blue-800 dark:text-blue-200'
                      : autoSaveStatus === 'saved'
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-800 dark:bg-emerald-950/40 dark:border-emerald-800 dark:text-emerald-200'
                        : autoSaveStatus === 'offline'
                          ? 'bg-amber-50 border-amber-200 text-amber-800 dark:bg-amber-950/40 dark:border-amber-800 dark:text-amber-200'
                          : 'bg-rose-50 border-rose-200 text-rose-800 dark:bg-rose-950/40 dark:border-rose-800 dark:text-rose-200'
                  }`}
                >
                  {autoSaveStatus === 'saving' && <Loader2 className="w-3 h-3 animate-spin shrink-0" />}
                  {autoSaveStatus === 'saved' && <CheckCircle2 className="w-3 h-3 shrink-0" />}
                  {autoSaveStatus === 'offline' && <CloudOff className="w-3 h-3 shrink-0" />}
                  {autoSaveStatus === 'error' && <AlertCircle className="w-3 h-3 shrink-0" />}
                  <span>{autoSaveNote}</span>
                </span>
              )}

              {isMinisterialQualSelected && qualAutoState !== 'idle' && (
                <span
                  role="status"
                  className={`h-8 px-2 rounded-lg border text-[10.5px] font-bold inline-flex items-center gap-1 ${
                    qualAutoState === 'saving'
                      ? 'bg-blue-50 border-blue-200 text-[#1E4E8C]'
                      : qualAutoState === 'saved'
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                        : 'bg-rose-50 border-rose-200 text-rose-800'
                  }`}
                >
                  {qualAutoState === 'saving' && <Loader2 className="w-3 h-3 animate-spin shrink-0" />}
                  {qualAutoState === 'saved' && <CheckCircle2 className="w-3 h-3 shrink-0" />}
                  {qualAutoState === 'error' && <AlertCircle className="w-3 h-3 shrink-0" />}
                  <span>
                    {qualAutoState === 'saving'
                      ? 'جاري الحفظ...'
                      : qualAutoState === 'saved'
                        ? 'تم الحفظ'
                        : 'تعذر الحفظ'}
                  </span>
                </span>
              )}

              {!isMinisterialQualSelected && (
                <button
                  type="button"
                  onClick={() => setShowStudentsTable((v) => !v)}
                  title={showStudentsTable ? 'إخفاء جدول الطلبة' : `عرض جدول الطلبة (${rows.length})`}
                  aria-label={showStudentsTable ? 'إخفاء جدول الطلبة' : `عرض جدول الطلبة (${rows.length})`}
                  className="h-8 w-8 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-[#0B1F3A] dark:text-slate-200 flex items-center justify-center cursor-pointer"
                >
                  {showStudentsTable ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
                </button>
              )}

              {!isTeacher && !isMinisterialQualSelected && (
                <button
                  type="button"
                  onClick={() => setShowAuditModal(true)}
                  title="سجل التجاوزات التدقيقي"
                  aria-label="سجل التجاوزات التدقيقي"
                  className="h-8 w-8 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-[#0B1F3A] dark:text-slate-200 flex items-center justify-center cursor-pointer"
                >
                  <History className="w-3 h-3" />
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  if (isMinisterialQualSelected) {
                    void loadQualificationGrid(false);
                    void loadYearSnapshot();
                  } else {
                    void loadBatch(false);
                    void loadYearSnapshot();
                  }
                }}
                disabled={loading || saving || qualLoading || qualSaving}
                title="تحديث البيانات"
                aria-label="تحديث البيانات"
                className="h-8 w-8 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-[#0B1F3A] dark:text-slate-200 flex items-center justify-center cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3 h-3 ${loading || qualLoading ? 'animate-spin' : ''}`} />
              </button>
            </div>
          </div>

          {isMinisterialQualSelected ? (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
              {canEdit && (
                <button
                  type="button"
                  disabled={qualSaving || qualLoading || !classId}
                  onClick={() => void handleCalculateQualification()}
                  className="h-8 px-2 rounded-lg border border-[#1E4E8C] bg-[#1E4E8C] hover:bg-[#0B1F3A] text-white text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer whitespace-nowrap disabled:opacity-45"
                >
                  <Calculator className={`w-3 h-3 shrink-0 text-[#E3B946] ${qualSaving ? 'animate-pulse' : ''}`} />
                  <span>{qualSaving ? 'جاري الحساب...' : 'حساب التأهيل'}</span>
                </button>
              )}
              {canEdit && (
                <button
                  type="button"
                  disabled={qualSaving || qualRows.length === 0}
                  onClick={() => void handleSaveQualification('draft')}
                  className="h-8 px-2 rounded-lg bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer disabled:opacity-45 whitespace-nowrap"
                >
                  <Save className="w-3 h-3 shrink-0 text-[#E3B946]" />
                  <span>حفظ التأهيل</span>
                </button>
              )}
              {canPublish && (
                <button
                  type="button"
                  disabled={qualSaving || qualRows.length === 0}
                  onClick={() => void handleSaveQualification('published')}
                  className="h-8 px-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer disabled:opacity-45 whitespace-nowrap"
                >
                  <Send className="w-3 h-3 shrink-0" />
                  <span>نشر للطلبة</span>
                </button>
              )}
              <ActionMenu
                label="كشف المؤهلين"
                icon={Award}
                variant="amber-soft"
                size="sm"
                className="w-full [&>button]:w-full [&>button]:min-h-[32px] [&>button]:h-8 [&>button]:justify-center [&>button]:text-[11px] [&>button>span>svg]:w-3 [&>button>span>svg]:h-3 [&>button>svg]:w-3.5 [&>button>svg]:h-3.5"
                disabled={qualSaving}
                items={[
                  {
                    id: 'view-qual-register',
                    label: 'عرض وطباعة كشف المؤهلين (A4)',
                    description: 'معاينة وطباعة صفحة A4 رسمية بمواد الصف والتأهيل',
                    icon: Award,
                    tone: 'amber',
                    onClick: () => {
                      setShowRegisterModal('qualification');
                      void loadYearSnapshot();
                    },
                  },
                  {
                    id: 'export-qual-register',
                    label: 'تصدير سجل التأهيل الوزاري (Excel)',
                    description: 'تنزيل ملف Excel بسجل التأهيل الوزاري الكامل',
                    icon: FileSpreadsheet,
                    tone: 'emerald',
                    disabled: !classId || downloadingTemplate,
                    dividerBefore: true,
                    onClick: () => void handleExportQualificationRegister(),
                  },
                ]}
              />
            </div>
          ) : (
            <div
              className={`grid gap-1.5 ${
                isFinalExamSelected && canEdit && canPublish
                  ? 'grid-cols-2 sm:grid-cols-4'
                  : (activeEffortKind || isFinalGradeSelected) && canEdit && canPublish
                    ? 'grid-cols-3'
                    : isFinalExamSelected && (canEdit || canPublish)
                      ? 'grid-cols-2 sm:grid-cols-3'
                      : (activeEffortKind || isFinalGradeSelected || canPublish) && canEdit
                        ? 'grid-cols-2'
                        : 'grid-cols-1 sm:grid-cols-2'
              }`}
            >
              {/* Show Calculate Effort button ONLY when an effort exam is selected */}
              {canEdit && activeEffortKind && (
                <button
                  type="button"
                  disabled={calculating || loading || !classId || !subjectId}
                  onClick={() => void handleCalculateActiveAdminEffort()}
                  className="h-8 px-2 rounded-lg border border-[#1E4E8C] bg-[#1E4E8C] hover:bg-[#0B1F3A] text-white text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer whitespace-nowrap transition-colors disabled:opacity-45 disabled:cursor-not-allowed"
                >
                  <Calculator className={`w-3 h-3 shrink-0 text-[#E3B946] ${calculating ? 'animate-pulse' : ''}`} />
                  <span>{calculating ? 'جاري الحساب...' : 'حساب السعي'}</span>
                </button>
              )}

              {/* Show Calculate Exemption button ONLY on Final Exam for 4th/5th grades */}
              {canEdit && isFinalExamSelected && (
                <button
                  type="button"
                  disabled={calculating || loading || !classId}
                  onClick={() => void handleCalculateFinalExamExemptions()}
                  className="h-8 px-2 rounded-lg border border-[#1E4E8C] bg-[#1E4E8C] hover:bg-[#0B1F3A] text-white text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer whitespace-nowrap transition-colors disabled:opacity-45 disabled:cursor-not-allowed"
                >
                  <ShieldCheck className={`w-3 h-3 shrink-0 text-[#E3B946] ${calculating ? 'animate-pulse' : ''}`} />
                  <span>{calculating ? 'جاري الحساب...' : 'حساب الإعفاء'}</span>
                </button>
              )}

              {/* Show Calculate Final Grade button ONLY on Final Grade for 4th/5th grades */}
              {canEdit && isFinalGradeSelected && (
                <button
                  type="button"
                  disabled={calculating || loading || !classId || !subjectId}
                  onClick={() => void handleCalculateFinalGrades()}
                  className="h-8 px-2 rounded-lg border border-[#1E4E8C] bg-[#1E4E8C] hover:bg-[#0B1F3A] text-white text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer whitespace-nowrap transition-colors disabled:opacity-45 disabled:cursor-not-allowed"
                >
                  <Calculator className={`w-3 h-3 shrink-0 text-[#E3B946] ${calculating ? 'animate-pulse' : ''}`} />
                  <span>{calculating ? 'جاري الحساب...' : 'حساب الدرجة النهائية'}</span>
                </button>
              )}

              {/* Exemption Register Menu (ALL exemption register/export commands grouped together) */}
              {isFinalExamSelected && (
                <ActionMenu
                  label={`كشف المعفيين${exemptionRegister.totalExemptStudents > 0 ? ` (${exemptionRegister.totalExemptStudents})` : ''}`}
                  icon={ShieldCheck}
                  variant="emerald-soft"
                  size="sm"
                  className="w-full [&>button]:w-full [&>button]:min-h-[32px] [&>button]:h-8 [&>button]:justify-center [&>button]:text-[11px] [&>button>span>svg]:w-3 [&>button>span>svg]:h-3 [&>button>svg]:w-3.5 [&>button>svg]:h-3.5"
                  disabled={!classId}
                  items={[
                    {
                      id: 'view-exemption-register',
                      label: `عرض وطباعة كشف المعفيين (A4)${exemptionRegister.totalExemptStudents > 0 ? ` (${exemptionRegister.totalExemptStudents})` : ''}`,
                      description: 'معاينة وطباعة صفحة A4 للطلبة المعفيين فقط',
                      icon: ShieldCheck,
                      tone: 'emerald',
                      disabled: !classId,
                      onClick: () => {
                        setShowRegisterModal('exemption');
                        void loadYearSnapshot();
                      },
                    },
                    {
                      id: 'export-exempt-register',
                      label: 'تصدير سجل الإعفاءات (Excel)',
                      description: 'تنزيل ملف Excel بسجل الطلبة المعفيين',
                      icon: FileSpreadsheet,
                      tone: 'emerald',
                      disabled: !classId || downloadingTemplate,
                      dividerBefore: true,
                      onClick: () => void handleExportExemptionsRegister(),
                    },
                  ]}
                />
              )}

              {canEdit && (
                <button
                  type="button"
                  disabled={saving || loading || rows.length === 0}
                  onClick={() => {
                    void saveManualEntries(dirtyStudentIds, true, false);
                  }}
                  className="h-8 px-2 rounded-lg bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed truncate"
                >
                  <Save className="w-3 h-3 shrink-0 text-[#E3B946]" />
                  <span className="truncate">
                    {dirtyStudentIds.length > 0
                      ? `حفظ الدرجات (${dirtyStudentIds.length})`
                      : 'حفظ الدرجات'}
                  </span>
                </button>
              )}

              {/* Unified Publish Menu (ALL publish & withdraw commands grouped together) */}
              {canPublish && (
                <ActionMenu
                  label="نشر للطلبة"
                  icon={Send}
                  variant="emerald"
                  size="sm"
                  className="w-full [&>button]:w-full [&>button]:min-h-[32px] [&>button]:h-8 [&>button]:justify-center [&>button]:text-[11px] [&>button>span>svg]:w-3 [&>button>span>svg]:h-3 [&>button>svg]:w-3.5 [&>button>svg]:h-3.5"
                  disabled={saving || loading}
                  items={[
                    {
                      id: 'manual-pub-subject',
                      label: 'نشر هذه المادة للطلبة',
                      description: 'اعتماد ونشر درجات المادة الحالية فقط',
                      icon: Send,
                      tone: 'emerald',
                      disabled: rows.length === 0,
                      onClick: () => void handleBatchStatus('published'),
                    },
                    ...(!isTeacher
                      ? [
                          {
                            id: 'manual-pub-all-subjects',
                            label: 'نشر جميع المواد دفعة واحدة لهذا الامتحان',
                            description: 'اعتماد ونشر كل مواد الصف المختار',
                            icon: Layers,
                            disabled: !classId || !examId,
                            tone: 'primary' as const,
                            dividerBefore: true,
                            onClick: () => void handlePublishAllSubjects(),
                          },
                        ]
                      : []),
                    {
                      id: 'manual-withdraw',
                      label: 'سحب نشر هذه المادة',
                      description: 'إخفاء النتائج مؤقتاً للمراجعة',
                      icon: EyeOff,
                      disabled: rows.length === 0,
                      tone: 'amber',
                      dividerBefore: true,
                      onClick: () => void handleBatchStatus('withdrawn'),
                    },
                  ]}
                />
              )}
            </div>
          )}
        </section>
      )}

      {/* Second Round Notice */}
      {isSecondRoundSelected && entryMode === 'manual' && (
        <div className="bg-amber-50 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-700 rounded-xl px-3 py-2.5 flex items-start gap-2 text-xs text-amber-950 dark:text-amber-200">
          <Sparkles className="w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0 mt-0.5" />
          <div>
            <strong>وضع رصد الدور الثاني:</strong> عند حفظ أو نشر درجة الدور الثاني يتم احتساب الدرجة النهائية تلقائياً من السعي السنوي ودرجة الدور الثاني، مع تمييز المادة في بطاقة الطالب.
          </div>
        </div>
      )}

      {feedback && (
        <div
          role={feedback.type === 'error' ? 'alert' : 'status'}
          className={`flex items-center gap-2 p-3.5 rounded-lg border text-sm ${
            feedback.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-red-50 border-red-200 text-red-800'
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

      {entryMode === 'manual' &&
        (dirtyValidation.issues.length > 0 || dirtyValidation.comparisons.length > 0) && (
          <ValidationFeedbackPanel
            issues={dirtyValidation.issues}
            consistencyComparisons={dirtyValidation.comparisons}
            actorRole={admin.role}
            overrideReason={manualOverrideReason}
            onOverrideReasonChange={setManualOverrideReason}
            title="فحص الاتساق الحسابي والدرجات المعدلة"
            compact
          />
        )}

      {/* ===================================================================== */}
      {/* UNIFIED BATCH EXCEL IMPORT & EXPORT MODE                              */}
      {/* ===================================================================== */}
      {entryMode === 'batch' && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
            <div className="flex items-center gap-3">
              <SectionIconBadge icon={FileSpreadsheet} tone="emerald" />
              <div>
                <h3 className="font-display text-base font-bold text-[#0B1F3A]">
                  استيراد وتصدير الدرجات (Excel / CSV)
                </h3>
                <p className="text-xs text-slate-600 mt-0.5">
                  نزّل قالب المادة الواحدة أو القالب العام لكل المواد بأسماء الطلبة وأرقامهم الوطنية، أو صدّر السجل الكامل للدرجات.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <ActionMenu
                label={
                  downloadingTemplate
                    ? 'جاري التنزيل / التصدير...'
                    : saving
                      ? 'جاري فحص الملف...'
                      : 'أوامر القوالب والتصدير والاستيراد (Excel)'
                }
                icon={FileSpreadsheet}
                variant="navy"
                disabled={downloadingTemplate || saving}
                items={[
                  {
                    id: 'tpl-selected',
                    label: 'تنزيل قالب المادة المختارة (Excel)',
                    description: 'مرتب بالأسماء وأرقام الهوية للمادة والامتحان المحددين',
                    icon: Download,
                    disabled: !classId || !subjectId || !examId,
                    onClick: () => void handleDownloadScopedTemplate('selected'),
                  },
                  ...(!isTeacher
                    ? [
                        {
                          id: 'tpl-all',
                          label: 'تنزيل القالب العام لكل المواد (Excel)',
                          description: 'يشمل جميع مواد الصف المختار في أعمدة مستقلة',
                          icon: Download,
                          disabled: !classId || !examId,
                          onClick: () => void handleDownloadScopedTemplate('all'),
                        },
                      ]
                    : []),
                  {
                    id: 'exp-grades-subject',
                    label: 'تصدير سجل درجات المادة الحالية (Excel)',
                    icon: FileSpreadsheet,
                    tone: 'emerald',
                    dividerBefore: true,
                    disabled: !subjectId,
                    onClick: () => void handleExportGradesExcel('subject'),
                  },
                  ...(!isTeacher
                    ? [
                        {
                          id: 'exp-grades-all',
                          label: 'تصدير سجل درجات جميع المواد (Excel)',
                          icon: FileSpreadsheet,
                          tone: 'emerald' as const,
                          onClick: () => void handleExportGradesExcel('all'),
                        },
                      ]
                    : []),
                  ...(canEdit
                    ? [
                        {
                          id: 'imp-grades-upload',
                          label: 'رفع ملف Excel / CSV لمعاينة الدرجات',
                          description: 'فحص الصفوف قبل اعتماد الحفظ في قاعدة البيانات',
                          icon: Upload,
                          tone: 'primary' as const,
                          dividerBefore: true,
                          fileAccept: '.xlsx,.xls,.csv',
                          onFileChange: handleBatchExcelUpload,
                        },
                      ]
                    : []),
                ]}
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-4">
            {!isTeacher && (
              <div className="flex items-center gap-2 text-xs">
                <span className="font-bold text-slate-600">نطاق الاستيراد:</span>
                <select
                  aria-label="نطاق استيراد الدرجات"
                  value={batchSubjectScope}
                  onChange={(e) =>
                    setBatchSubjectScope(e.target.value === 'all' ? 'all' : 'selected')
                  }
                  className="min-h-[44px] px-3 py-1.5 rounded-lg border border-slate-300 bg-white font-semibold"
                >
                  <option value="selected">المادة المختارة أعلاه فقط</option>
                  <option value="all">جميع المواد (جدول شامل متعدد الأعمدة)</option>
                </select>
              </div>
            )}

            {canPublish && (
              <div className="flex items-center gap-2 text-xs">
                <span className="font-bold text-slate-600">الحالة عند الحفظ:</span>
                <select
                  value={batchTargetStatus}
                  onChange={(e) =>
                    setBatchTargetStatus(e.target.value === 'published' ? 'published' : 'draft')
                  }
                  className="min-h-[44px] px-3 py-1.5 rounded-lg border border-slate-300 bg-white font-semibold"
                >
                  <option value="draft">مسودة (بانتظار النشر)</option>
                  <option value="published">نشر مباشر للطلبة</option>
                </select>
              </div>
            )}
          </div>

          {batchPreview && (
            <div className="space-y-3">
              {batchPreview.duplicateFileWarning && (
                <div className="rounded-xl bg-amber-50 border border-amber-300 p-3.5 text-xs text-amber-950 flex items-start gap-2.5">
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <p className="font-extrabold">{batchPreview.duplicateFileWarning.message}</p>
                    <p className="text-[11px] text-amber-800">
                      اسم الملف: {batchPreview.duplicateFileWarning.fileName} — بصمة البيانات:{' '}
                      <span className="font-mono">{batchPreview.duplicateFileWarning.fileHash}</span>
                    </p>
                  </div>
                </div>
              )}

              {((batchPreview.validationIssues?.length ?? 0) > 0 ||
                (batchPreview.consistencyComparisons?.length ?? 0) > 0) && (
                <ValidationFeedbackPanel
                  issues={batchPreview.validationIssues ?? []}
                  consistencyComparisons={batchPreview.consistencyComparisons ?? []}
                  actorRole={admin.role}
                  overrideReason={batchOverrideReason}
                  onOverrideReasonChange={setBatchOverrideReason}
                  title="تدقيق ملف الدرجات والاتساق الحسابي"
                  compact
                />
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-50 border border-slate-200 rounded-lg px-4 py-3 text-xs sm:text-sm">
                <div className="flex items-center gap-4 tabular-nums">
                  <span>
                    الإجمالي: <strong>{batchPreview.totalRows}</strong>
                  </span>
                  <span className="text-emerald-700">
                    الصالح: <strong>{batchPreview.validCount}</strong>
                  </span>
                  <span className="text-red-700">
                    المرفوض: <strong>{batchPreview.invalidCount}</strong>
                  </span>
                  {(batchPreview.warningCount ?? 0) > 0 && (
                    <span className="text-amber-700">
                      التحذيرات: <strong>{batchPreview.warningCount}</strong>
                    </span>
                  )}
                </div>
                {canEdit && batchPreview.validCount > 0 && (
                  <button
                    type="button"
                    disabled={saving || !batchGate.canSave}
                    onClick={handleCommitBatchExcel}
                    className="min-h-[44px] inline-flex items-center gap-1.5 px-4 py-2 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold rounded-lg cursor-pointer disabled:opacity-50"
                  >
                    <FileSpreadsheet className="w-4 h-4" />
                    <span>اعتماد وحفظ الدرجات الصالحة ({batchPreview.validCount})</span>
                  </button>
                )}
              </div>

              <div className="max-h-80 overflow-auto border border-slate-200 rounded-lg">
                <table className="w-full text-xs text-center border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 font-bold text-slate-600">
                      <th className="px-3 py-2 text-center">الصف</th>
                      <th className="px-3 py-2 text-center">الحالة</th>
                      <th className="px-3 py-2 text-center">الطالب</th>
                      <th className="px-3 py-2 text-center">المادة</th>
                      <th className="px-3 py-2 text-center">الدرجة</th>
                      <th className="px-3 py-2 text-center">الملاحظات والتحذيرات</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {batchPreview.rows.map((r, i) => (
                      <tr
                        key={`${r.rowNumber}-${i}`}
                        className={
                          !r.valid
                            ? 'bg-red-50/50'
                            : (r.warnings?.length ?? 0) > 0
                              ? 'bg-amber-50/50'
                              : 'bg-white'
                        }
                      >
                        <td className="px-3 py-2 text-center font-mono tabular-nums">{r.rowNumber}</td>
                        <td className="px-3 py-2 text-center font-bold">
                          <span
                            className={
                              !r.valid
                                ? 'text-red-700'
                                : (r.warnings?.length ?? 0) > 0
                                  ? 'text-amber-700'
                                  : 'text-emerald-700'
                            }
                          >
                            {!r.valid
                              ? 'مرفوض'
                              : (r.warnings?.length ?? 0) > 0
                                ? 'صالح مع تحذير'
                                : 'صالح'}
                          </span>
                        </td>
                        <td className="px-3 py-2 text-center font-bold text-[#0B1F3A]">
                          {r.normalized?.studentName || r.raw['اسم الطالب'] || '—'}
                        </td>
                        <td className="px-3 py-2 text-center text-slate-700 font-semibold">
                          {r.normalized?.subjectName || r.raw['المادة'] || selectedSubjectObj?.name || '—'}
                        </td>
                        {(() => {
                          const rawScore = r.normalized?.score ?? r.raw['الدرجة'];
                          const numScore = parseNumericScore(rawScore);
                          const isFailing = numScore !== null && numScore < 50;
                          return (
                            <td
                              className={`px-3 py-2 text-center text-base font-extrabold tabular-nums text-black ${
                                isFailing ? 'bg-[#FFF6F6]' : ''
                              }`}
                            >
                              {rawScore ?? '—'}
                            </td>
                          );
                        })()}
                        <td className="px-3 py-2 text-center">
                          {r.errors.length > 0 && (
                            <span className="text-red-700 block">{r.errors.join(' | ')}</span>
                          )}
                          {(r.warnings?.length ?? 0) > 0 && (
                            <span className="text-amber-800 block">{r.warnings!.join(' | ')}</span>
                          )}
                          {r.errors.length === 0 && (r.warnings?.length ?? 0) === 0 && '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ===================================================================== */}
      {/* MANUAL FLEXIBLE GRID MODE (HIDDEN BY DEFAULT UNTIL TOGGLED)           */}
      {/* ===================================================================== */}
      {entryMode === 'manual' && !showStudentsTable && (
        <div className="bg-white dark:bg-[#0D1E35] border border-slate-200 dark:border-slate-700/80 rounded-xl p-6 text-center space-y-3">
          <p className="text-sm font-bold text-[#0B1F3A] dark:text-slate-100">
            قائمة طلبة {selectedClassObj?.name || 'الصف المختار'} ({rows.length} طالب) مخفية حالياً.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                if (canViewAllSections) setSectionId('all');
                setShowStudentsTable(true);
              }}
              className="group h-9 inline-flex items-center gap-2 px-4 bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white text-xs font-bold rounded-lg cursor-pointer"
            >
              <Eye className="w-3.5 h-3.5 text-[#E3B946] transition-transform duration-200 group-hover:scale-110" />
              <span>عرض الطلاب ({rows.length})</span>
            </button>
          </div>
        </div>
      )}

      {/* Dedicated Ministerial Qualification Table for Grade 6 */}
      {entryMode === 'manual' && isMinisterialQualSelected && (
        <div className="bg-white dark:bg-[#0D1E35] border border-slate-200 dark:border-slate-700/80 rounded-xl overflow-hidden">
          {qualLoading ? (
            <div className="p-8 text-center text-xs font-bold text-slate-500">
              جاري تحميل سجل التأهيل الوزاري...
            </div>
          ) : displayedQualRows.length === 0 ? (
            <div className="p-8 text-center text-xs font-bold text-slate-500">
              {qualRows.length === 0
                ? 'لا يوجد طلبة مسجلون في هذا الصف وهذه الشعبة.'
                : 'لا توجد نتائج مطابقة للبحث.'}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-right text-xs border-collapse" data-testid="grades-qual-inline-table">
                <thead>
                  <tr className="bg-slate-50 dark:bg-slate-900/70 border-b border-slate-200 dark:border-slate-700 text-[11px] font-extrabold text-slate-600 dark:text-slate-300">
                    <th className="py-2 px-2 w-8 text-center">#</th>
                    <th className="py-2 px-2.5 min-w-[160px]">اسم الطالب</th>
                    {effectiveSectionId === 'all' && (
                      <th className="py-2 px-2 text-center w-16">الشعبة</th>
                    )}
                    <th className="py-2 px-2 w-24 text-center">السعي السنوي</th>
                    <th className="py-2 px-2 w-32 text-center">
                      التأهيل ({selectedSubjectObj?.name || 'المادة'})
                    </th>
                    <th className="py-2 px-2 w-28 text-center bg-amber-50/70 dark:bg-amber-950/30">
                      التأهيل العام
                    </th>
                    <th className="py-2 px-2 w-20 text-center">الحالة</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {displayedQualRows.map((qr, idx) => {
                    const targetSubId = Number(subjectId);
                    const annualScore = qr.annualEffortBySubject?.[targetSubId] ?? null;
                    const subjDec = qr.subjectDecisions[targetSubId] ?? null;
                    const ruleSuggested =
                      annualScore === null ? null : annualScore >= 50 ? 'qualified' : 'not_qualified';
                    const effectiveDec = subjDec ?? ruleSuggested ?? '';
                    const missingAnnual = annualScore === null;
                    const differsFromRule =
                      subjDec !== null && ruleSuggested !== null && subjDec !== ruleSuggested;

                    return (
                      <tr
                        key={qr.studentId}
                        className={`hover:bg-slate-50/80 dark:hover:bg-slate-800/30 ${
                          differsFromRule || missingAnnual
                            ? 'bg-amber-50/40 dark:bg-amber-950/15'
                            : effectiveDec === 'qualified'
                              ? 'bg-emerald-50/20 dark:bg-emerald-950/10'
                              : effectiveDec === 'not_qualified'
                                ? 'bg-rose-50/20 dark:bg-rose-950/10'
                                : ''
                        }`}
                      >
                        <td className="py-1.5 px-2 text-center font-mono text-[11px] text-slate-400">
                          {idx + 1}
                        </td>
                        <td className="py-1.5 px-2.5 font-bold text-xs text-[#0B1F3A] dark:text-slate-100">
                          <span>{qr.fullName}</span>
                          {missingAnnual && (
                            <p className="text-[10px] font-bold text-amber-800 dark:text-amber-300 mt-0.5 flex items-center gap-1 leading-tight">
                              <AlertTriangle className="w-3 h-3 shrink-0" />
                              <span>تنبيه: درجة السعي السنوي غير متوفرة لهذه المادة.</span>
                            </p>
                          )}
                          {differsFromRule && (
                            <p className="text-[10px] font-bold text-amber-800 dark:text-amber-300 mt-0.5 flex items-center gap-1 leading-tight">
                              <AlertTriangle className="w-3 h-3 shrink-0" />
                              <span>
                                تنبيه: القرار اليدوي يختلف عن ضابط السعي ({annualScore} ←{' '}
                                {ruleSuggested === 'qualified' ? 'مؤهل' : 'غير مؤهل'}).
                              </span>
                            </p>
                          )}
                        </td>
                        {effectiveSectionId === 'all' && (
                          <td className="py-1.5 px-2 text-center text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                            {qr.sectionName}
                          </td>
                        )}
                        <td
                          className={`py-1.5 px-2 text-center text-xs font-extrabold tabular-nums ${
                            annualScore !== null && annualScore < 50
                              ? 'bg-[#FFF6F6] dark:bg-red-950/20'
                              : ''
                          }`}
                        >
                          {annualScore !== null ? (
                            <span className="text-black dark:text-slate-100">
                              {annualScore}
                            </span>
                          ) : (
                            <span className="text-amber-700 dark:text-amber-300 text-[10.5px] font-bold">
                              غير متوفر
                            </span>
                          )}
                        </td>
                        <td className="py-1.5 px-2 text-center">
                          <select
                            aria-label={`تأهيل الطالب ${qr.fullName} في ${selectedSubjectObj?.name || 'المادة'}`}
                            disabled={!canEdit || !targetSubId}
                            value={subjDec || ''}
                            onChange={(e) =>
                              updateQualRowSubject(
                                qr.studentId,
                                targetSubId,
                                e.target.value ? (e.target.value as MinisterialDecision) : null
                              )
                            }
                            className={`w-full h-8 px-1.5 text-[11px] font-extrabold rounded-lg border bg-white dark:bg-slate-900 ${
                              effectiveDec === 'qualified'
                                ? 'border-emerald-400 text-emerald-800 dark:text-emerald-200'
                                : effectiveDec === 'not_qualified'
                                  ? 'border-rose-400 text-rose-800 dark:text-rose-200'
                                  : 'border-slate-300 dark:border-slate-700 text-slate-500'
                            }`}
                          >
                            <option value="">
                              {ruleSuggested === 'qualified'
                                ? 'مؤهل (تلقائي)'
                                : ruleSuggested === 'not_qualified'
                                  ? 'غير مؤهل (تلقائي)'
                                  : '—'}
                            </option>
                            <option value="qualified">مؤهل</option>
                            <option value="not_qualified">غير مؤهل</option>
                          </select>
                        </td>
                        <td className="py-1.5 px-2 text-center bg-amber-50/25 dark:bg-amber-950/10">
                          <select
                            aria-label={`التأهيل العام للطالب ${qr.fullName}`}
                            disabled={!canEdit}
                            value={qr.overallDecision || ''}
                            onChange={(e) =>
                              updateQualRowOverall(
                                qr.studentId,
                                e.target.value ? (e.target.value as MinisterialDecision) : null
                              )
                            }
                            className={`w-full h-8 px-1.5 text-[11px] font-extrabold rounded-lg border bg-white dark:bg-slate-900 ${
                              qr.overallDecision === 'qualified'
                                ? 'border-emerald-500 text-emerald-800 dark:text-emerald-200'
                                : qr.overallDecision === 'not_qualified'
                                  ? 'border-rose-500 text-rose-800 dark:text-rose-200'
                                  : 'border-slate-300 dark:border-slate-700 text-slate-600'
                            }`}
                          >
                            <option value="">—</option>
                            <option value="qualified">مؤهل</option>
                            <option value="not_qualified">غير مؤهل</option>
                          </select>
                        </td>
                        <td className="py-1.5 px-2 text-center">
                          <span
                            className={`inline-block px-2 py-0.5 rounded text-[10.5px] font-bold ${
                              qr.overallStatus === 'published'
                                ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                                : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                            }`}
                          >
                            {qr.overallStatus === 'published' ? 'منشور' : 'محفوظ'}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {entryMode === 'manual' && !isMinisterialQualSelected && showStudentsTable && (
        <div className="bg-white dark:bg-[#0D1E35] border border-slate-200 dark:border-slate-700/80 rounded-xl overflow-hidden">
          {rows.length > 0 && (
            <div className="px-2.5 sm:px-3 py-2 border-b border-slate-200 dark:border-slate-700/80 bg-slate-50/80 dark:bg-slate-900/50 flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-bold text-[#0B1F3A] dark:text-slate-100 tabular-nums">
                  المعروضون: {displayedRows.length} طالب
                </span>
                <span className="text-slate-500 dark:text-slate-400">
                  العظمى: <strong className="text-[#0B1F3A] dark:text-white tabular-nums">{maxScore}</strong>
                </span>
                {canViewAllSections && effectiveSectionId !== 'all' && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery('');
                      setSectionId('all');
                    }}
                    className="px-2 py-1 rounded-md bg-blue-50 hover:bg-blue-100 border border-blue-200 text-[#1E4E8C] dark:bg-blue-950/40 dark:border-blue-800 dark:text-blue-200 font-bold cursor-pointer"
                  >
                    عرض جميع الشعب
                  </button>
                )}
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    className="px-2 py-1 rounded-md bg-slate-100 hover:bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-200 font-bold cursor-pointer"
                  >
                    إظهار الكل
                  </button>
                )}
              </div>
              <div className="flex items-center gap-2">
                <span className="hidden md:inline text-slate-500 dark:text-slate-400">
                  التنقل: <strong className="text-[#0B1F3A] dark:text-white">Enter</strong> أو الأسهم
                </span>
                {canEdit && (
                  <select
                    aria-label="تعيين حالة جميع الدرجات المدخلة"
                    defaultValue=""
                    onChange={(e) => {
                      if (e.target.value) {
                        applyBulkRowStatus(e.target.value as GradeStatus);
                        e.target.value = '';
                      }
                    }}
                    className="h-8 px-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] font-bold text-[#0B1F3A] dark:text-slate-100 cursor-pointer"
                  >
                    <option value="">تعيين حالة الكل...</option>
                    <option value="draft">مسودة</option>
                    <option value="ready">جاهزة للنشر</option>
                    {canPublish && <option value="published">منشورة</option>}
                  </select>
                )}
              </div>
            </div>
          )}

          {loading ? (
            <div className="p-8 text-center text-xs font-bold text-slate-500">
              جاري تحميل قائمة الطلبة والدرجات...
            </div>
          ) : displayedRows.length === 0 ? (
            <div className="p-8 text-center text-xs font-bold text-slate-500">
              {rows.length === 0
                ? 'لا يوجد طلاب مسجلون في هذا الصف وهذه الشعبة.'
                : 'لا توجد نتائج مطابقة للبحث.'}
            </div>
          ) : (
            <>
              {/* Compact Mobile Table — clean Annual Effort & Final Exam Exemption support */}
              <div className="sm:hidden overflow-x-auto">
                <table className="w-full text-right border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 dark:bg-slate-900/70 border-b border-slate-200 dark:border-slate-700 text-[10.5px] font-extrabold text-slate-600 dark:text-slate-300">
                      <th className="py-2 px-1 w-6 text-center">#</th>
                      <th className="py-2 px-1.5">اسم الطالب</th>
                      {activeEffortKind === 'sem1' || activeEffortKind === 'sem2' ? (
                        <>
                          <th className="py-2 px-0.5 w-8 text-center">ش1</th>
                          <th className="py-2 px-0.5 w-8 text-center">ش2</th>
                          <th className="py-2 px-1 w-12 text-center">السعي</th>
                        </>
                      ) : activeEffortKind === 'annual' ? (
                        <>
                          <th className="py-2 px-0.5 w-8 text-center">س1</th>
                          <th className="py-2 px-0.5 w-8 text-center">ن.س</th>
                          <th className="py-2 px-0.5 w-8 text-center">س2</th>
                          <th className="py-2 px-1 w-12 text-center">السنوي</th>
                        </>
                      ) : isFinalExamSelected ? (
                        <th className="py-2 px-1 w-16 text-center">الامتحان النهائي</th>
                      ) : isFinalGradeSelected ? (
                        <>
                          <th className="py-2 px-0.5 w-10 text-center">السنوي</th>
                          <th className="py-2 px-0.5 w-12 text-center">النهائي</th>
                          <th className="py-2 px-1 w-12 text-center">النهائية</th>
                        </>
                      ) : (
                        <th className="py-2 px-1 w-14 text-center">الدرجة</th>
                      )}
                      <th className="py-2 px-1 w-[68px] text-center">الحالة</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {displayedRows.map((r, idx) => {
                      const check = validateScoreInput(r.score, maxScore);
                      const effortEval = activeEffortKind ? effortEvalByStudentId[r.studentId] : undefined;
                      const exEval = (isFinalExamSelected || isFinalGradeSelected) ? finalExamExemptionByStudentId[r.studentId] : undefined;
                      const fgEval = isFinalGradeSelected ? finalGradeEvalByStudentId[r.studentId] : undefined;
                      const cmp = !activeEffortKind ? consistencyByStudentId[r.studentId] : undefined;
                      const hasWarning = Boolean(
                        effortEval?.warning || (isFinalExamSelected && exEval?.warning) || (cmp && !cmp.isConsistent)
                      );
                      const hasMissingAlert = Boolean(
                        effortEval?.sources.some((s) => s.missingAlert) ||
                        (isFinalGradeSelected && (fgEval?.missingAnnual || fgEval?.missingFinalExam))
                      );
                      return (
                        <tr
                          key={r.studentId}
                          className={`hover:bg-slate-50/80 dark:hover:bg-slate-800/30 ${
                            hasWarning
                              ? 'bg-amber-50/55 dark:bg-amber-950/20'
                              : hasMissingAlert
                                ? 'bg-amber-50/30 dark:bg-amber-950/15'
                                : dirtyStudentIds.includes(r.studentId)
                                  ? 'bg-blue-50/40 dark:bg-blue-950/20'
                                  : ''
                          }`}
                        >
                          <td className="py-1.5 px-1 text-center font-mono text-[10.5px] text-slate-400">
                            {idx + 1}
                          </td>
                          <td className="py-1.5 px-1.5 font-bold text-[11px] text-[#0B1F3A] dark:text-slate-100">
                            <span className="line-clamp-1">{r.fullName}</span>
                            {effectiveSectionId === 'all' && (
                              <span className="block text-[9.5px] font-medium text-slate-500 dark:text-slate-400 leading-tight">
                                شعبة {r.sectionName}
                              </span>
                            )}
                            {effortEval?.warning && (
                              <p className="text-[9.5px] font-bold text-amber-800 dark:text-amber-300 flex items-center gap-0.5 leading-tight mt-0.5">
                                <AlertTriangle className="w-2.5 h-2.5 shrink-0" />
                                <span>{effortEval.warning.message}</span>
                              </p>
                            )}
                            {isFinalExamSelected && !effortEval?.warning && exEval?.warning && (
                              <p className="text-[9.5px] font-bold text-amber-800 dark:text-amber-300 flex items-center gap-0.5 leading-tight mt-0.5">
                                <AlertTriangle className="w-2.5 h-2.5 shrink-0" />
                                <span>{exEval.warning.message}</span>
                              </p>
                            )}
                            {isFinalGradeSelected && fgEval?.isLocked && r.score.trim() !== '' && cmp && !cmp.isConsistent && (
                              <p className="text-[9.5px] font-bold text-amber-800 dark:text-amber-300 flex items-center gap-0.5 leading-tight mt-0.5">
                                <AlertTriangle className="w-2.5 h-2.5 shrink-0" />
                                <span>
                                  قيمة سابقة ({r.score}) مخالفة — اضغط «حساب الدرجة النهائية» لتثبيتها على {fgEval.computedFinalGrade}
                                </span>
                              </p>
                            )}
                            {isFinalExamSelected && exEval?.isExempt && exEval.matchesAnnualEffort && !exEval.warning && (
                              <p className="text-[9.5px] font-bold text-emerald-700 dark:text-emerald-300 flex items-center gap-0.5 leading-tight mt-0.5">
                                <ShieldCheck className="w-2.5 h-2.5 shrink-0" />
                                <span>معفو (مطابق للسعي السنوي)</span>
                              </p>
                            )}
                            {!effortEval?.warning &&
                              !(isFinalExamSelected && exEval?.warning) &&
                              !(isFinalGradeSelected && fgEval?.isLocked) &&
                              cmp &&
                              !cmp.isConsistent && (
                              <p className="text-[9.5px] font-bold text-amber-800 dark:text-amber-300 flex items-center gap-0.5 tabular-nums leading-tight mt-0.5">
                                <AlertTriangle className="w-2.5 h-2.5 shrink-0" />
                                <span>
                                  محسوبة {cmp.calculatedScore} | فرق {cmp.absDifference}
                                </span>
                              </p>
                            )}
                          </td>
                          {effortEval &&
                            effortEval.sources.map((src) => (
                              <td
                                key={src.slot}
                                className={`py-1.5 px-0.5 text-center text-[10.5px] font-bold tabular-nums ${
                                  src.missingAlert
                                    ? 'text-amber-800 dark:text-amber-300 bg-amber-50/80 dark:bg-amber-950/35'
                                    : src.score === null
                                      ? 'text-slate-300 dark:text-slate-600'
                                      : src.score < 50
                                        ? 'text-black dark:text-slate-100 bg-[#FFF6F6] dark:bg-red-950/20'
                                        : 'text-black dark:text-slate-100'
                                }`}
                              >
                                {src.score !== null ? src.score : src.missingAlert ? 'ناقص' : '—'}
                              </td>
                            ))}
                          {isFinalGradeSelected && (
                            <>
                              <td
                                className={`py-1.5 px-0.5 text-center text-[10.5px] font-bold tabular-nums ${
                                  fgEval?.missingAnnual
                                    ? 'text-amber-800 dark:text-amber-300 bg-amber-50/80 dark:bg-amber-950/35'
                                    : fgEval?.annualEffort !== null &&
                                        fgEval?.annualEffort !== undefined &&
                                        fgEval.annualEffort < 50
                                      ? 'text-black dark:text-slate-100 bg-[#FFF6F6] dark:bg-red-950/20'
                                      : 'text-black dark:text-slate-100'
                                }`}
                              >
                                {fgEval?.annualEffort !== null && fgEval?.annualEffort !== undefined
                                  ? fgEval.annualEffort
                                  : 'ناقص'}
                              </td>
                              <td
                                className={`py-1.5 px-0.5 text-center text-[10px] font-extrabold tabular-nums ${
                                  fgEval?.isExempt
                                    ? 'text-emerald-800 dark:text-emerald-300 bg-emerald-50/70 dark:bg-emerald-950/35'
                                    : fgEval?.missingFinalExam
                                      ? 'text-amber-800 dark:text-amber-300 bg-amber-50/80 dark:bg-amber-950/35'
                                      : fgEval?.finalExamScore !== null &&
                                          fgEval?.finalExamScore !== undefined &&
                                          fgEval.finalExamScore < 50
                                        ? 'text-black dark:text-slate-100 bg-[#FFF6F6] dark:bg-red-950/20'
                                        : 'text-black dark:text-slate-100'
                                }`}
                              >
                                {fgEval?.isExempt
                                  ? 'معفو'
                                  : fgEval?.finalExamScore !== null && fgEval?.finalExamScore !== undefined
                                    ? fgEval.finalExamScore
                                    : 'ناقص'}
                              </td>
                            </>
                          )}
                          {(() => {
                            const parsedScore = parseNumericScore(r.score);
                            const isFailingScore = check.valid && parsedScore !== null && parsedScore < 50;
                            const isLockedFailing = Boolean(
                              isFinalGradeSelected &&
                                fgEval?.isLocked &&
                                fgEval.computedFinalGrade !== null &&
                                fgEval.computedFinalGrade < 50
                            );
                            return (
                              <td className="py-1.5 px-1 text-center">
                                {isFinalGradeSelected && fgEval?.isLocked && fgEval.computedFinalGrade !== null ? (
                                  <div
                                    title="الدرجة النهائية ثابتة للطالب المعفو (مطابقة للسعي السنوي ولا يمكن تعديلها يدوياً)"
                                    className={`inline-flex items-center justify-center gap-0.5 w-12 h-8 rounded-lg border text-xs font-extrabold tabular-nums select-none text-black dark:text-slate-100 ${
                                      isLockedFailing
                                        ? 'border-[#FADCDC] dark:border-red-900/50 bg-[#FFF6F6] dark:bg-red-950/20'
                                        : 'border-emerald-400 bg-emerald-50/85 dark:bg-emerald-950/45'
                                    }`}
                                  >
                                    <Lock className="w-2.5 h-2.5 shrink-0 text-emerald-700 dark:text-emerald-300" />
                                    <span>{fgEval.computedFinalGrade}</span>
                                  </div>
                                ) : (
                                  <input
                                    aria-label={`درجة الطالب ${r.fullName}`}
                                    type="text"
                                    inputMode="decimal"
                                    dir="ltr"
                                    placeholder={
                                      isFinalExamSelected && exEval?.isExempt && r.score.trim() === ''
                                        ? 'معفو'
                                        : isFinalGradeSelected && fgEval?.computedFinalGrade !== null && fgEval?.computedFinalGrade !== undefined
                                          ? String(fgEval.computedFinalGrade)
                                          : effortEval?.computedScore !== null && effortEval?.computedScore !== undefined
                                            ? String(effortEval.computedScore)
                                            : ''
                                    }
                                    disabled={!canEdit}
                                    value={r.score}
                                    onChange={(e) => updateRow(r.studentId, { score: e.target.value })}
                                    className={`w-12 h-8 px-1 text-center text-xs font-extrabold rounded-lg border tabular-nums placeholder:font-extrabold ${
                                      !check.valid
                                        ? 'border-rose-500 bg-white dark:bg-slate-900 text-rose-700 placeholder:text-slate-400/90'
                                        : isFailingScore
                                          ? 'border-[#FADCDC] dark:border-red-900/50 bg-[#FFF6F6] dark:bg-red-950/20 text-black dark:text-slate-100 placeholder:text-slate-400/90'
                                          : isFinalExamSelected && exEval?.isExempt && !exEval.warning
                                            ? 'border-emerald-400 bg-emerald-50/60 text-black dark:text-slate-100 placeholder:text-emerald-700'
                                            : hasWarning
                                              ? 'border-amber-500 bg-white dark:bg-slate-900 text-black dark:text-slate-100 placeholder:text-slate-400/90'
                                              : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-black dark:text-slate-100 focus:border-[#1E4E8C] placeholder:text-slate-400/90'
                                    }`}
                                  />
                                )}
                              </td>
                            );
                          })()}
                          <td className="py-1.5 px-1 text-center">
                            <select
                              aria-label={`حالة درجة الطالب ${r.fullName}`}
                              disabled={!canEdit}
                              value={r.status}
                              onChange={(e) =>
                                updateRow(r.studentId, { status: e.target.value as GradeStatus })
                              }
                              className={`w-[64px] h-7 px-0.5 text-[10px] font-bold rounded-md border ${
                                r.status === 'published'
                                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-200 dark:border-emerald-800'
                                  : r.status === 'withdrawn'
                                    ? 'bg-rose-50 text-rose-800 border-rose-200 dark:bg-rose-950/40 dark:text-rose-200 dark:border-rose-800'
                                    : r.score.trim() !== ''
                                      ? 'bg-blue-50 text-[#1E4E8C] border-blue-200 dark:bg-blue-950/40 dark:text-blue-200 dark:border-blue-800'
                                      : 'bg-slate-50 text-slate-500 border-slate-200 dark:bg-slate-900 dark:text-slate-400 dark:border-slate-700'
                              }`}
                            >
                              {(Object.keys(GRADE_STATUS_LABELS) as GradeStatus[]).map((stKey) => (
                                <option
                                  key={stKey}
                                  value={stKey}
                                  disabled={stKey === 'published' && !canPublish}
                                >
                                  {stKey === 'draft' && r.score.trim() !== ''
                                    ? 'محفوظ'
                                    : stKey === 'draft'
                                      ? 'غير محفوظ'
                                      : GRADE_STATUS_LABELS[stKey]}
                                </option>
                              ))}
                            </select>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Desktop / Tablet Table — unified with TeacherGradesWorkspace styling */}
              <div className="hidden sm:block overflow-x-auto">
                <table className="w-full text-right text-xs border-collapse" data-testid="grades-main-table">
                  <thead>
                    <tr className="bg-slate-50 dark:bg-slate-900/70 border-b border-slate-200 dark:border-slate-700 text-[11px] font-extrabold text-slate-600 dark:text-slate-300">
                      <th className="py-2 px-2 w-8 text-center">#</th>
                      <th className="py-2 px-2.5">اسم الطالب</th>
                      {!activeEffortKind && (
                        <th className="py-2 px-2 text-center hidden md:table-cell">رقم الهوية</th>
                      )}
                      {effectiveSectionId === 'all' && (
                        <th className="py-2 px-2 text-center w-16">الشعبة</th>
                      )}
                      {activeEffortKind === 'sem1' || activeEffortKind === 'sem2' ? (
                        <>
                          <th className="py-2 px-2 w-20 text-center">الشهر الأول</th>
                          <th className="py-2 px-2 w-20 text-center">الشهر الثاني</th>
                          <th className="py-2 px-2 w-24 text-center">درجة السعي</th>
                        </>
                      ) : activeEffortKind === 'annual' ? (
                        <>
                          <th className="py-2 px-2 w-20 text-center">سعي 1</th>
                          <th className="py-2 px-2 w-20 text-center">نصف السنة</th>
                          <th className="py-2 px-2 w-20 text-center">سعي 2</th>
                          <th className="py-2 px-2 w-24 text-center">السعي السنوي</th>
                        </>
                      ) : isFinalExamSelected ? (
                        <th className="py-2 px-2 w-28 text-center">الامتحان النهائي</th>
                      ) : isFinalGradeSelected ? (
                        <>
                          <th className="py-2 px-2 w-24 text-center">السعي السنوي</th>
                          <th className="py-2 px-2 w-28 text-center">الامتحان النهائي</th>
                          <th className="py-2 px-2 w-24 text-center">الدرجة النهائية</th>
                        </>
                      ) : (
                        <th className="py-2 px-2 w-24 text-center">الدرجة ({maxScore})</th>
                      )}
                      <th className="py-2 px-2 w-28 text-center">الحالة</th>
                      {!activeEffortKind && (
                        <>
                          <th className="py-2 px-2">ملاحظة</th>
                          <th className="py-2 px-2 text-center hidden lg:table-cell">آخر تعديل</th>
                        </>
                      )}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {displayedRows.map((r, idx) => {
                      const check = validateScoreInput(r.score, maxScore);
                      const effortEval = activeEffortKind ? effortEvalByStudentId[r.studentId] : undefined;
                      const exEval = (isFinalExamSelected || isFinalGradeSelected) ? finalExamExemptionByStudentId[r.studentId] : undefined;
                      const fgEval = isFinalGradeSelected ? finalGradeEvalByStudentId[r.studentId] : undefined;
                      const cmp = !activeEffortKind ? consistencyByStudentId[r.studentId] : undefined;
                      const hasWarning = Boolean(
                        effortEval?.warning || (isFinalExamSelected && exEval?.warning) || (cmp && !cmp.isConsistent)
                      );
                      const hasMissingAlert = Boolean(
                        effortEval?.sources.some((s) => s.missingAlert) ||
                        (isFinalGradeSelected && (fgEval?.missingAnnual || fgEval?.missingFinalExam))
                      );
                      return (
                        <tr
                          key={r.studentId}
                          className={`hover:bg-slate-50/80 dark:hover:bg-slate-800/30 ${
                            hasWarning
                              ? 'bg-amber-50/55 dark:bg-amber-950/20'
                              : hasMissingAlert
                                ? 'bg-amber-50/30 dark:bg-amber-950/15'
                                : dirtyStudentIds.includes(r.studentId)
                                  ? 'bg-blue-50/40 dark:bg-blue-950/20'
                                  : ''
                          }`}
                        >
                          <td className="py-1.5 px-2 text-center font-mono text-[11px] text-slate-400">
                            {idx + 1}
                          </td>
                          <td className="py-1.5 px-2.5 font-bold text-xs text-[#0B1F3A] dark:text-slate-100">
                            <span>{r.fullName}</span>
                            {effortEval?.warning && (
                              <p className="text-[10px] font-bold text-amber-800 dark:text-amber-300 mt-0.5 flex items-center gap-1 leading-tight">
                                <AlertTriangle className="w-3 h-3 shrink-0" />
                                <span>{effortEval.warning.message}</span>
                              </p>
                            )}
                            {isFinalExamSelected && !effortEval?.warning && exEval?.warning && (
                              <p className="text-[10px] font-bold text-amber-800 dark:text-amber-300 mt-0.5 flex items-center gap-1 leading-tight">
                                <AlertTriangle className="w-3 h-3 shrink-0" />
                                <span>{exEval.warning.message}</span>
                              </p>
                            )}
                            {isFinalGradeSelected && fgEval?.isLocked && r.score.trim() !== '' && cmp && !cmp.isConsistent && (
                              <p className="text-[10px] font-bold text-amber-800 dark:text-amber-300 mt-0.5 flex items-center gap-1 leading-tight">
                                <AlertTriangle className="w-3 h-3 shrink-0" />
                                <span>
                                  قيمة سابقة ({r.score}) مخالفة — اضغط «حساب الدرجة النهائية» لتثبيتها على {fgEval.computedFinalGrade}
                                </span>
                              </p>
                            )}
                            {isFinalExamSelected && exEval?.isExempt && exEval.matchesAnnualEffort && !exEval.warning && (
                              <p className="text-[10px] font-bold text-emerald-700 dark:text-emerald-300 mt-0.5 flex items-center gap-1 leading-tight">
                                <ShieldCheck className="w-3 h-3 shrink-0" />
                                <span>معفو (مطابق للسعي السنوي)</span>
                              </p>
                            )}
                            {!effortEval?.warning &&
                              !(isFinalExamSelected && exEval?.warning) &&
                              !(isFinalGradeSelected && fgEval?.isLocked) &&
                              cmp &&
                              !cmp.isConsistent && (
                              <p className="text-[10px] font-bold text-amber-800 dark:text-amber-300 mt-0.5 flex items-center gap-1 leading-tight tabular-nums">
                                <AlertTriangle className="w-3 h-3 shrink-0" />
                                <span>
                                  محسوبة {cmp.calculatedScore} | مدخلة {cmp.enteredScore} | فرق {cmp.absDifference}
                                </span>
                              </p>
                            )}
                          </td>
                          {!activeEffortKind && (
                            <td className="py-1.5 px-2 text-center font-mono text-[11px] text-[#1E4E8C] dark:text-blue-300 tabular-nums hidden md:table-cell">
                              {r.inquiryCode}
                            </td>
                          )}
                          {effectiveSectionId === 'all' && (
                            <td className="py-1.5 px-2 text-center text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                              {r.sectionName}
                            </td>
                          )}
                          {effortEval &&
                            effortEval.sources.map((src) => (
                              <td
                                key={src.slot}
                                className={`py-1.5 px-2 text-center text-xs font-bold tabular-nums ${
                                  src.missingAlert
                                    ? 'text-amber-800 dark:text-amber-300 bg-amber-50/80 dark:bg-amber-950/35'
                                    : src.score === null
                                      ? 'text-slate-300 dark:text-slate-600'
                                      : src.score < 50
                                        ? 'text-black dark:text-slate-100 bg-[#FFF6F6] dark:bg-red-950/20'
                                        : 'text-black dark:text-slate-100'
                                }`}
                              >
                                {src.score !== null ? src.score : src.missingAlert ? 'غير متوفر' : '—'}
                              </td>
                            ))}
                          {isFinalGradeSelected && (
                            <>
                              <td
                                className={`py-1.5 px-2 text-center text-xs font-extrabold tabular-nums ${
                                  fgEval?.missingAnnual
                                    ? 'text-amber-800 dark:text-amber-300 bg-amber-50/80 dark:bg-amber-950/35'
                                    : fgEval?.annualEffort !== null &&
                                        fgEval?.annualEffort !== undefined &&
                                        fgEval.annualEffort < 50
                                      ? 'text-black dark:text-slate-100 bg-[#FFF6F6] dark:bg-red-950/20'
                                      : 'text-black dark:text-slate-100'
                                }`}
                              >
                                {fgEval?.annualEffort !== null && fgEval?.annualEffort !== undefined
                                  ? fgEval.annualEffort
                                  : 'غير متوفر'}
                              </td>
                              <td
                                className={`py-1.5 px-2 text-center text-xs font-extrabold tabular-nums ${
                                  fgEval?.isExempt
                                    ? 'text-emerald-800 dark:text-emerald-300 bg-emerald-50/70 dark:bg-emerald-950/35'
                                    : fgEval?.missingFinalExam
                                      ? 'text-amber-800 dark:text-amber-300 bg-amber-50/80 dark:bg-amber-950/35'
                                      : fgEval?.finalExamScore !== null &&
                                          fgEval?.finalExamScore !== undefined &&
                                          fgEval.finalExamScore < 50
                                        ? 'text-black dark:text-slate-100 bg-[#FFF6F6] dark:bg-red-950/20'
                                        : 'text-black dark:text-slate-100'
                                }`}
                              >
                                {fgEval?.isExempt ? (
                                  <span className="inline-flex items-center px-2 py-0.5 rounded-md border border-emerald-300 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-950/50 text-[11px] font-extrabold text-emerald-800 dark:text-emerald-200">
                                    معفو
                                  </span>
                                ) : fgEval?.finalExamScore !== null && fgEval?.finalExamScore !== undefined ? (
                                  fgEval.finalExamScore
                                ) : (
                                  'غير متوفر'
                                )}
                              </td>
                            </>
                          )}
                          {(() => {
                            const parsedScore = parseNumericScore(r.score);
                            const isFailingScore = check.valid && parsedScore !== null && parsedScore < 50;
                            const isLockedFailing = Boolean(
                              isFinalGradeSelected &&
                                fgEval?.isLocked &&
                                fgEval.computedFinalGrade !== null &&
                                fgEval.computedFinalGrade < 50
                            );
                            return (
                              <td className="py-1.5 px-2 text-center">
                                {isFinalGradeSelected && fgEval?.isLocked && fgEval.computedFinalGrade !== null ? (
                                  <div className="inline-flex flex-col items-center">
                                    <div
                                      title="الدرجة النهائية ثابتة للطالب المعفو (مطابقة للسعي السنوي ولا يمكن تعديلها يدوياً)"
                                      className={`inline-flex items-center justify-center gap-1 w-20 h-8 rounded-lg border text-xs font-extrabold tabular-nums select-none text-black dark:text-slate-100 ${
                                        isLockedFailing
                                          ? 'border-[#FADCDC] dark:border-red-900/50 bg-[#FFF6F6] dark:bg-red-950/20'
                                          : 'border-emerald-400 bg-emerald-50/85 dark:bg-emerald-950/45'
                                      }`}
                                    >
                                      <Lock className="w-3 h-3 shrink-0 text-emerald-700 dark:text-emerald-300" />
                                      <span>{fgEval.computedFinalGrade}</span>
                                    </div>
                                    <span className="block text-[9.5px] font-bold text-emerald-700 dark:text-emerald-300 mt-0.5 leading-none whitespace-nowrap">
                                      ثابتة (معفو)
                                    </span>
                                  </div>
                                ) : (
                                  <>
                                    <input
                                      ref={(el) => {
                                        scoreInputRefs.current[idx] = el;
                                      }}
                                      aria-label={`درجة الطالب ${r.fullName}`}
                                      type="text"
                                      inputMode="decimal"
                                      dir="ltr"
                                      placeholder={
                                        isFinalExamSelected && exEval?.isExempt && r.score.trim() === ''
                                          ? 'معفو'
                                          : isFinalGradeSelected && fgEval?.computedFinalGrade !== null && fgEval?.computedFinalGrade !== undefined
                                            ? String(fgEval.computedFinalGrade)
                                            : effortEval
                                              ? effortEval.computedScore !== null
                                                ? String(effortEval.computedScore)
                                                : ''
                                              : '—'
                                      }
                                      disabled={!canEdit}
                                      value={r.score}
                                      onKeyDown={(e) => handleScoreKeyDown(e, idx)}
                                      onChange={(e) => updateRow(r.studentId, { score: e.target.value })}
                                      className={`w-20 h-8 px-1.5 text-center text-xs font-extrabold rounded-lg border tabular-nums placeholder:font-extrabold ${
                                        !check.valid
                                          ? 'border-rose-500 bg-white dark:bg-slate-900 text-rose-700 placeholder:text-slate-400/90'
                                          : isFailingScore
                                            ? 'border-[#FADCDC] dark:border-red-900/50 bg-[#FFF6F6] dark:bg-red-950/20 text-black dark:text-slate-100 placeholder:text-slate-400/90'
                                            : isFinalExamSelected && exEval?.isExempt && !exEval.warning
                                              ? 'border-emerald-400 bg-emerald-50/60 text-black dark:text-slate-100 placeholder:text-emerald-700'
                                              : hasWarning
                                                ? 'border-amber-500 bg-white dark:bg-slate-900 text-black dark:text-slate-100 placeholder:text-slate-400/90'
                                                : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-black dark:text-slate-100 focus:border-[#1E4E8C] placeholder:text-slate-400/90'
                                      }`}
                                    />
                                    {isFinalExamSelected && exEval?.isExempt && r.score.trim() === '' && (
                                      <span className="block text-[9.5px] font-bold text-emerald-700 dark:text-emerald-300 mt-0.5 leading-none whitespace-nowrap">
                                        معفو
                                      </span>
                                    )}
                                  </>
                                )}
                              </td>
                            );
                          })()}
                          <td className="py-1.5 px-2 text-center">
                            <select
                              aria-label={`حالة درجة الطالب ${r.fullName}`}
                              disabled={!canEdit}
                              value={r.status}
                              onChange={(e) =>
                                updateRow(r.studentId, { status: e.target.value as GradeStatus })
                              }
                              className={`w-full h-8 px-2 text-[10.5px] font-bold rounded-md border ${
                                r.status === 'published'
                                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-200 dark:border-emerald-800'
                                  : r.status === 'withdrawn'
                                    ? 'bg-rose-50 text-rose-800 border-rose-200 dark:bg-rose-950/40 dark:text-rose-200 dark:border-rose-800'
                                    : r.score.trim() !== ''
                                      ? 'bg-blue-50 text-[#1E4E8C] border-blue-200 dark:bg-blue-950/40 dark:text-blue-200 dark:border-blue-800'
                                      : 'bg-slate-50 text-slate-500 border-slate-200 dark:bg-slate-900 dark:text-slate-400 dark:border-slate-700'
                              }`}
                            >
                              {(Object.keys(GRADE_STATUS_LABELS) as GradeStatus[]).map((stKey) => (
                                <option
                                  key={stKey}
                                  value={stKey}
                                  disabled={stKey === 'published' && !canPublish}
                                >
                                  {stKey === 'draft' && r.score.trim() !== ''
                                    ? 'محفوظ'
                                    : stKey === 'draft'
                                      ? 'غير محفوظ'
                                      : GRADE_STATUS_LABELS[stKey]}
                                </option>
                              ))}
                            </select>
                          </td>
                          {!activeEffortKind && (
                            <>
                              <td className="py-1.5 px-2">
                                <input
                                  type="text"
                                  aria-label={`ملاحظات الطالب ${r.fullName}`}
                                  disabled={!canEdit}
                                  value={r.notes}
                                  onChange={(e) => updateRow(r.studentId, { notes: e.target.value })}
                                  placeholder="—"
                                  className="w-full h-8 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px]"
                                />
                              </td>
                              <td className="py-1.5 px-2 text-center text-[10.5px] text-slate-500 dark:text-slate-400 hidden lg:table-cell">
                                {r.updatedBy ? (
                                  <span>
                                    <span dir="ltr" className="inline-block font-mono">
                                      {r.updatedBy}
                                    </span>{' '}
                                    ·{' '}
                                    <span dir="ltr" className="inline-block font-mono">
                                      {r.updatedAt?.slice(0, 16)}
                                    </span>
                                  </span>
                                ) : (
                                  '—'
                                )}
                              </td>
                            </>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      )}

      {/* ===================================================================== */}
      {/* NON-MINISTERIAL IRAQI EXEMPTIONS MODE (INDIVIDUAL & GENERAL)          */}
      {/* ===================================================================== */}
      {entryMode === 'exemptions' && !isTeacher && (
        <div className="space-y-4">
          {exemptIsMinisterial ? (
            <div className="p-5 rounded-xl bg-amber-50 border border-amber-200 text-amber-950 text-xs sm:text-sm space-y-1">
              <p className="font-bold">
                الصف المختار ({selectedClassObj?.name || 'السادس'}) مصنّف كصف وزاري، ولا يشمله نظام الإعفاء الفردي أو العام.
              </p>
              <p>
                لإدارة تأهيل طلبة السادس للامتحان الوزاري، انتقل إلى تبويب «تأهيل السادس الوزاري».
              </p>
            </div>
          ) : (
            <>
              <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
                  <div className="flex items-center gap-3">
                    <SectionIconBadge icon={Sparkles} tone="teal" />
                    <div>
                      <h3 className="font-display text-base font-bold text-[#0B1F3A]">
                        إدارة الإعفاء الفردي والعام ({selectedClassObj?.name || 'الصف المختار'})
                      </h3>
                      <p className="text-xs text-slate-600 mt-0.5">
                        الإعفاء العام: معدل سعي سنوي لا يقل عن {exemptRules.generalMinAvg} ولا تقل أي مادة عن {exemptRules.minSubject}. الإعفاء الفردي: درجة السعي السنوي ≥{exemptRules.individualMin} في المادة.
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-bold ${
                        exemptAutoState === 'saving' || exemptPendingCount > 0
                          ? 'bg-amber-50 border-amber-200 text-amber-900'
                          : exemptAutoState === 'saved'
                            ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                            : 'bg-slate-50 border-slate-200 text-slate-700'
                      }`}
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>
                        {exemptAutoState === 'saving'
                          ? 'جاري الحفظ الجماعي...'
                          : exemptPendingCount > 0
                            ? `مسودة محلية (${exemptPendingCount})`
                            : exemptAutoState === 'saved'
                              ? 'تم الحفظ في السحابة'
                              : 'محفوظ محلياً عند التعديل'}
                      </span>
                    </span>
                    {canEdit && (
                      <button
                        type="button"
                        disabled={exemptSaving || exemptRows.length === 0}
                        onClick={() => void handleSaveExemptions('draft')}
                        className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white text-xs font-bold rounded-lg cursor-pointer disabled:opacity-50"
                      >
                        <Save className="w-3.5 h-3.5 text-[#C59B27]" />
                        <span>
                          {exemptPendingCount > 0
                            ? `حفظ الإعفاء (${exemptPendingCount})`
                            : 'حفظ الإعفاء'}
                        </span>
                      </button>
                    )}
                    {canPublish && (
                      <ActionMenu
                        label="أوامر اعتماد الإعفاء"
                        icon={Send}
                        variant="emerald"
                        disabled={exemptSaving || exemptRows.length === 0}
                        items={[
                          {
                            id: 'exempt-publish',
                            label: 'اعتماد ونشر الإعفاء للطلبة',
                            icon: Send,
                            tone: 'emerald',
                            onClick: () => void handleSaveExemptions('published'),
                          },
                          {
                            id: 'exempt-draft',
                            label: 'حفظ التعديلات كمسودة',
                            icon: CheckCircle2,
                            onClick: () => void handleSaveExemptions('draft'),
                          },
                        ]}
                      />
                    )}
                  </div>
                </div>

                {canEdit && exemptPendingCount > 0 && (
                  <PendingDraftBanner
                    pendingCount={exemptPendingCount}
                    restoredFromStorage={exemptRestoredDraft}
                    canPublish={canPublish}
                    domain="exemptions"
                  />
                )}

                {exemptCalcSummary && (
                  <div className="rounded-xl border border-emerald-300 bg-emerald-50/70 p-4 flex flex-wrap items-center justify-between gap-3">
                    <div className="space-y-1 text-xs">
                      <p className="font-extrabold text-[#0B1F3A] text-sm">
                        نتائج احتساب الإعفاءات للمراجعة والاعتماد ({exemptCalcSummary.status === 'published' ? 'معتمد ومنشور' : 'مسودة بانتظار موافقة المدير'})
                      </p>
                      <div className="flex flex-wrap items-center gap-3 tabular-nums font-bold">
                        <span className="px-2.5 py-1 rounded bg-white border border-slate-200 text-[#0B1F3A]">
                          الطلبة المشمولون: {exemptCalcSummary.processedStudents}
                        </span>
                        <span className="px-2.5 py-1 rounded bg-emerald-100 text-emerald-900 border border-emerald-300">
                          إعفاء عام: {exemptCalcSummary.generalCount}
                        </span>
                        <span className="px-2.5 py-1 rounded bg-sky-100 text-sky-900 border border-sky-300">
                          مواد إعفاء فردي: {exemptCalcSummary.individualCount}
                        </span>
                      </div>
                    </div>
                    {canPublish && exemptCalcSummary.status === 'draft' && (
                      <button
                        type="button"
                        disabled={exemptSaving || exemptRows.length === 0}
                        onClick={() => handleSaveExemptions('published')}
                        className="min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold rounded-lg cursor-pointer"
                      >
                        <Send className="w-3.5 h-3.5" />
                        <span>موافقة ونشر الإعفاءات الآن</span>
                      </button>
                    )}
                  </div>
                )}

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3">
                    <div className="flex items-center gap-2.5">
                      <SectionIconBadge icon={Calculator} tone="blue" size="sm" />
                      <h4 className="font-display text-sm font-bold text-[#0B1F3A]">
                        1) احتساب الإعفاء بأمر المدير
                      </h4>
                    </div>
                    <p className="text-xs text-slate-600 leading-relaxed">
                      يحتسب الإعفاء العام والفردي من درجات السعي السنوي المرصودة وفق الضوابط المعتمدة للعام الدراسي دون فرض تلقائي على الطالب قبل موافقة المدير.
                    </p>
                    <div className="flex flex-wrap items-center gap-2">
                      {canPublish && (
                        <select
                          aria-label="حالة نتيجة حساب الإعفاء"
                          value={exemptCalcStatus}
                          onChange={(e) =>
                            setExemptCalcStatus(e.target.value === 'published' ? 'published' : 'draft')
                          }
                          className="min-h-[44px] px-3 py-2 text-xs font-semibold rounded-lg border border-slate-300 bg-white"
                        >
                          <option value="draft">حفظ الناتج كمسودة للمراجعة</option>
                          <option value="published">اعتماد ونشر مباشر للطلبة</option>
                        </select>
                      )}
                      <button
                        type="button"
                        disabled={exemptSaving || !classId}
                        onClick={handleCalculateExemptions}
                        className="min-h-[44px] inline-flex items-center gap-1.5 px-4 py-2 bg-[#1E4E8C] hover:bg-[#0B1F3A] text-white text-xs font-bold rounded-lg cursor-pointer disabled:opacity-50"
                      >
                        <Calculator className="w-4 h-4 text-[#C59B27]" />
                        <span>احتساب الإعفاء (بأمر المدير)</span>
                      </button>
                    </div>
                  </div>

                  <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3">
                    <div className="flex items-center gap-2.5">
                      <SectionIconBadge icon={FileSpreadsheet} tone="emerald" size="sm" />
                      <h4 className="font-display text-sm font-bold text-[#0B1F3A]">
                        2) القالب الجاهز والتصدير والاستيراد (Excel)
                      </h4>
                    </div>
                    <p className="text-xs text-slate-600 leading-relaxed">
                      نزّل قالب الإعفاءات الجاهز المرفق بدرجات السعي السنوي، أو صدّر سجل الإعفاءات المعتمد، أو ارفع ملف الإعفاء للمعاينة.
                    </p>
                    <div className="flex flex-wrap items-center gap-2">
                      <ActionMenu
                        label="أوامر قوالب واستيراد الإعفاء (Excel)"
                        icon={FileSpreadsheet}
                        variant="navy"
                        disabled={downloadingTemplate || !classId}
                        items={[
                          {
                            id: 'exempt-tpl',
                            label: 'تنزيل قالب الإعفاء الجاهز (Excel)',
                            icon: Download,
                            onClick: () => void handleDownloadExemptionTemplate(),
                          },
                          {
                            id: 'exempt-export',
                            label: 'تصدير سجل الإعفاءات المعتمد (Excel)',
                            icon: FileSpreadsheet,
                            tone: 'emerald',
                            onClick: () => void handleExportExemptionsRegister(),
                          },
                          {
                            id: 'exempt-upload',
                            label: 'رفع ملف الإعفاء (Excel / CSV)',
                            icon: Upload,
                            tone: 'primary',
                            dividerBefore: true,
                            fileAccept: '.xlsx,.xls,.csv',
                            onFileChange: handleExemptionExcelUpload,
                          },
                        ]}
                      />
                    </div>
                  </div>
                </div>

                {exemptImportPreview && (
                  <div className="border border-emerald-200 bg-emerald-50/40 rounded-xl p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
                      <div className="flex items-center gap-3 tabular-nums">
                        <span>
                          إجمالي الصفوف: <strong>{exemptImportPreview.totalRows}</strong>
                        </span>
                        <span className="text-emerald-700">
                          صالح: <strong>{exemptImportPreview.validCount}</strong>
                        </span>
                        <span className="text-red-700">
                          مرفوض: <strong>{exemptImportPreview.invalidCount}</strong>
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        {canPublish && (
                          <select
                            value={exemptImportStatus}
                            onChange={(e) =>
                              setExemptImportStatus(
                                e.target.value === 'published' ? 'published' : 'draft'
                              )
                            }
                            className="min-h-[40px] px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white font-semibold"
                          >
                            <option value="draft">مسودة</option>
                            <option value="published">نشر مباشر</option>
                          </select>
                        )}
                        {exemptImportPreview.validCount > 0 && (
                          <button
                            type="button"
                            disabled={exemptSaving}
                            onClick={handleCommitExemptionImport}
                            className="min-h-[40px] px-4 py-1.5 bg-emerald-700 hover:bg-emerald-800 text-white font-bold rounded-lg cursor-pointer"
                          >
                            اعتماد استيراد الإعفاءات ({exemptImportPreview.validCount})
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="max-h-56 overflow-auto border border-slate-200 rounded-lg bg-white">
                      <table className="w-full text-xs text-center border-collapse">
                        <thead>
                          <tr className="bg-slate-50 border-b border-slate-200 font-bold text-slate-600">
                            <th className="px-3 py-2 text-center">الصف</th>
                            <th className="px-3 py-2 text-center">الحالة</th>
                            <th className="px-3 py-2 text-center">الطالب</th>
                            <th className="px-3 py-2 text-center">الإعفاء العام</th>
                            <th className="px-3 py-2 text-center">ملاحظات / سبب الرفض</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {exemptImportPreview.rows.map((r) => (
                            <tr key={r.rowNumber} className={r.valid ? 'bg-white' : 'bg-red-50/50'}>
                              <td className="px-3 py-2 text-center font-mono">{r.rowNumber}</td>
                              <td className="px-3 py-2 text-center font-bold">
                                <span className={r.valid ? 'text-emerald-700' : 'text-red-700'}>
                                  {r.valid ? 'صالح' : 'مرفوض'}
                                </span>
                              </td>
                              <td className="px-3 py-2 text-center font-bold text-[#0B1F3A]">
                                {r.normalized?.studentName || r.raw['اسم الطالب'] || '—'}
                              </td>
                              <td className="px-3 py-2 text-center font-bold">
                                {r.normalized?.overallDecision === 'exempt'
                                  ? 'معفو عام'
                                  : r.normalized?.overallDecision === 'not_exempt'
                                    ? 'غير معفو'
                                    : '—'}
                              </td>
                              <td className="px-3 py-2 text-center text-red-700">{r.errors.join(' | ') || '—'}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </div>

              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                {exemptLoading ? (
                  <div className="p-8 text-center text-sm text-slate-500">جاري تحميل جدول الإعفاء...</div>
                ) : exemptRows.length === 0 ? (
                  <div className="p-8 text-center text-sm text-slate-500">
                    لا يوجد طلبة مسجلون في هذا الصف وهذه الشعبة.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs text-center border-collapse" data-testid="grades-exempt-table">
                      <thead>
                        <tr className="bg-slate-50 border-b border-slate-200 font-bold text-slate-700">
                          <th className="px-2 py-2 text-center">ت</th>
                          <th className="px-3 py-2 text-center">اسم الطالب</th>
                          <th className="px-2 py-2 text-center hidden lg:table-cell">الهوية</th>
                          <th className="px-2 py-2 text-center">السعي</th>
                          {exemptSubjects.map((sub) => (
                            <th key={sub.id} className="px-1.5 py-2 text-center text-[11px] leading-tight">
                              {sub.name}
                            </th>
                          ))}
                          <th className="px-2 py-2 text-center bg-emerald-50/70 text-[#0B1F3A]">
                            الإعفاء العام
                          </th>
                          <th className="px-2 py-2 text-center">الحالة</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {exemptRows.map((row) => (
                          <tr key={row.studentId} className={`${classTheme.rowBg} ${classTheme.rowHoverBg}`}>
                            <td className="px-1 py-2 text-center tabular-nums text-slate-500">
                              {row.sequence}
                            </td>
                            <td className="px-1.5 py-2 text-center font-bold text-[#0B1F3A] leading-snug">{row.fullName}</td>
                            <td className="px-1 py-2 text-center font-mono text-[#1E4E8C] tabular-nums hidden lg:table-cell">
                              {row.inquiryCode}
                            </td>
                            <td className="px-2 py-2 text-center font-extrabold tabular-nums">
                              {row.annualAverage !== null && row.annualAverage !== undefined ? (
                                <span
                                  className={`inline-block px-2 py-0.5 rounded border text-sm font-extrabold text-black ${
                                    row.annualAverage < 50
                                      ? 'bg-[#FFF6F6] border-[#FADCDC]'
                                      : row.annualAverage >= exemptRules.generalMinAvg
                                        ? 'bg-emerald-50 border-emerald-300'
                                        : 'bg-slate-100 border-slate-200'
                                  }`}
                                >
                                  {row.annualAverage}
                                </span>
                              ) : (
                                <span className="text-slate-400">—</span>
                              )}
                            </td>
                            {exemptSubjects.map((sub) => {
                              const effortVal = row.annualEffortBySubject[sub.id];
                              const decVal = row.subjectDecisions[sub.id] ?? '';
                              const effortTone =
                                effortVal === null || effortVal === undefined
                                  ? 'bg-slate-100 border-slate-200 text-slate-500'
                                  : effortVal < 50
                                    ? 'bg-[#FFF6F6] border-[#FADCDC] text-black'
                                    : effortVal >= exemptRules.individualMin
                                      ? 'bg-emerald-50 border-emerald-300 text-black'
                                      : effortVal >= exemptRules.minSubject
                                        ? 'bg-sky-50 border-sky-200 text-black'
                                        : 'bg-slate-100 border-slate-200 text-black';
                              return (
                                <td key={sub.id} className="px-1.5 py-2 text-center">
                                  <div className="space-y-1">
                                    <span
                                      className={`block px-1.5 py-0.5 rounded border text-xs font-extrabold tabular-nums ${effortTone}`}
                                    >
                                      سعي: {effortVal !== null && effortVal !== undefined ? effortVal : '—'}
                                    </span>
                                    <select
                                      aria-label={`إعفاء ${sub.name} للطالب ${row.fullName}`}
                                      disabled={!canEdit}
                                      value={decVal || ''}
                                      onChange={(e) =>
                                        updateExemptionSubject(
                                          row.studentId,
                                          sub.id,
                                          e.target.value ? (e.target.value as ExemptionDecision) : null
                                        )
                                      }
                                      className={`w-full px-1.5 py-1 text-[11px] font-bold rounded border bg-white ${
                                        decVal === 'exempt'
                                          ? 'border-emerald-500 text-emerald-800'
                                          : decVal === 'not_exempt'
                                            ? 'border-slate-300 text-slate-700'
                                            : 'border-slate-300 text-slate-500'
                                      }`}
                                    >
                                      <option value="">—</option>
                                      <option value="exempt">معفو</option>
                                      <option value="not_exempt">غير معفو</option>
                                    </select>
                                  </div>
                                </td>
                              );
                            })}
                            <td className="px-2 py-2 text-center bg-emerald-50/30">
                              <select
                                aria-label={`الإعفاء العام للطالب ${row.fullName}`}
                                disabled={!canEdit}
                                value={row.overallDecision || ''}
                                onChange={(e) =>
                                  updateExemptionOverall(
                                    row.studentId,
                                    e.target.value ? (e.target.value as ExemptionDecision) : null
                                  )
                                }
                                className={`w-full px-2 py-1.5 text-xs font-extrabold rounded border bg-white ${
                                  row.overallDecision === 'exempt'
                                    ? 'border-emerald-600 text-emerald-800'
                                    : 'border-slate-300 text-slate-600'
                                }`}
                              >
                                <option value="">—</option>
                                <option value="exempt">معفو عام</option>
                                <option value="not_exempt">غير معفو</option>
                              </select>
                            </td>
                            <td className="px-2.5 py-2 text-center">
                              <span
                                className={`inline-block px-2 py-0.5 rounded text-[11px] font-bold ${
                                  row.overallStatus === 'published'
                                    ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                                    : 'bg-slate-100 text-slate-600'
                                }`}
                              >
                                {row.overallStatus === 'published' ? 'منشور' : 'مسودة'}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      )}

      {/* ===================================================================== */}
      {/* GRADE 6 MINISTERIAL QUALIFICATION MODE (EXPLICIT MANAGER CONTROL)     */}
      {/* ===================================================================== */}
      {entryMode === 'qual' && !isTeacher && (
        <div className="space-y-4">
          {!selectedClassObj?.isMinisterial && (
            <div className="p-3.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-xs sm:text-sm">
              تنبيه: الصف المختار حالياً ({selectedClassObj?.name || '—'}) غير مصنف كصف سادس وزاري. يُطبق التأهيل الوزاري حصرياً على صف السادس العلمي فقط.
            </div>
          )}

          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
              <div className="flex items-center gap-3">
                <SectionIconBadge icon={Award} tone="gold" />
                <div>
                  <h3 className="font-display text-base font-bold text-[#0B1F3A]">
                    إدارة التأهيل الوزاري للسادس ({selectedClassObj?.name || 'الصف المختار'})
                  </h3>
                  <p className="text-xs text-slate-600 mt-0.5">
                    لا يُكتب أي تأهيل تلقائياً؛ يمكن للمدير احتسابه وفق ضابط ({qualRuleInfo.maxFail} دروس رسوب + {qualRuleInfo.bonus} درجات قرار) أو إدخاله يدوياً أو استيراده من Excel.
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-bold ${
                    qualAutoState === 'saving' || qualPendingCount > 0
                      ? 'bg-amber-50 border-amber-200 text-amber-900'
                      : qualAutoState === 'saved'
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                        : 'bg-slate-50 border-slate-200 text-slate-700'
                  }`}
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>
                    {qualAutoState === 'saving'
                      ? 'جاري الحفظ الجماعي...'
                      : qualPendingCount > 0
                        ? `مسودة محلية (${qualPendingCount})`
                        : qualAutoState === 'saved'
                          ? 'تم الحفظ في السحابة'
                          : 'محفوظ محلياً عند التعديل'}
                  </span>
                </span>
                {canEdit && (
                  <button
                    type="button"
                    disabled={qualSaving || qualRows.length === 0}
                    onClick={() => void handleSaveQualification('draft')}
                    className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white text-xs font-bold rounded-lg cursor-pointer disabled:opacity-50"
                  >
                    <Save className="w-3.5 h-3.5 text-[#C59B27]" />
                    <span>
                      {qualPendingCount > 0
                        ? `حفظ التأهيل (${qualPendingCount})`
                        : 'حفظ التأهيل'}
                    </span>
                  </button>
                )}
                {canPublish && (
                  <ActionMenu
                    label="أوامر اعتماد التأهيل الوزاري"
                    icon={Send}
                    variant="emerald"
                    disabled={qualSaving || qualRows.length === 0}
                    items={[
                      {
                        id: 'qual-publish',
                        label: 'اعتماد ونشر التأهيل الوزاري للطلبة',
                        icon: Send,
                        tone: 'emerald',
                        onClick: () => void handleSaveQualification('published'),
                      },
                      {
                        id: 'qual-draft',
                        label: 'حفظ التعديلات كمسودة',
                        icon: CheckCircle2,
                        onClick: () => void handleSaveQualification('draft'),
                      },
                    ]}
                  />
                )}
              </div>
            </div>

            {canEdit && qualPendingCount > 0 && (
              <PendingDraftBanner
                pendingCount={qualPendingCount}
                restoredFromStorage={qualRestoredDraft}
                canPublish={canPublish}
                domain="qualification"
              />
            )}

            {qualCalcSummary && (
              <div className="rounded-xl border border-amber-300 bg-amber-50/70 p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-1 text-xs">
                  <p className="font-extrabold text-[#0B1F3A] text-sm">
                    ملخص احتساب التأهيل الوزاري للمراجعة ({qualCalcSummary.status === 'published' ? 'معتمد ومنشور' : 'مسودة بانتظار موافقة المدير'})
                  </p>
                  <div className="flex flex-wrap items-center gap-3 tabular-nums font-bold">
                    <span className="px-2.5 py-1 rounded bg-emerald-100 text-emerald-900 border border-emerald-300">
                      مؤهل للوزاري: {qualCalcSummary.qualifiedCount}
                    </span>
                    <span className="px-2.5 py-1 rounded bg-red-100 text-red-800 border border-red-300">
                      غير مؤهل: {qualCalcSummary.notQualifiedCount}
                    </span>
                    <span className="px-2.5 py-1 rounded bg-white text-slate-700 border border-slate-200">
                      غير مكتمل السعي السنوي: {qualCalcSummary.incompleteCount}
                    </span>
                  </div>
                </div>
                {canPublish && qualCalcSummary.status === 'draft' && (
                  <button
                    type="button"
                    disabled={qualSaving || qualRows.length === 0}
                    onClick={() => handleSaveQualification('published')}
                    className="min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold rounded-lg cursor-pointer"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>موافقة ونشر التأهيل الآن</span>
                  </button>
                )}
              </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3">
                <div className="flex items-center gap-2.5">
                  <SectionIconBadge icon={Calculator} tone="blue" size="sm" />
                  <h4 className="font-display text-sm font-bold text-[#0B1F3A]">
                    1) احتساب التأهيل من السعي السنوي بأمر المدير
                  </h4>
                </div>
                <p className="text-xs text-slate-600 leading-relaxed">
                  يفحص درجات «السعي السنوي» المرصودة ويطبّق ضابط العام الحالي ({qualRuleInfo.maxFail} دروس رسوب مع {qualRuleInfo.bonus} درجات قرار لتكميل الدروس القريبة من النجاح).
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  {canPublish && (
                    <select
                      aria-label="حالة نتيجة الحساب الوزاري"
                      value={qualCalcStatus}
                      onChange={(e) =>
                        setQualCalcStatus(e.target.value === 'published' ? 'published' : 'draft')
                      }
                      className="min-h-[44px] px-3 py-2 text-xs font-semibold rounded-lg border border-slate-300 bg-white"
                    >
                      <option value="draft">حفظ الناتج كمسودة للمراجعة</option>
                      <option value="published">اعتماد ونشر مباشر للطلبة</option>
                    </select>
                  )}
                  <button
                    type="button"
                    disabled={qualSaving || !classId}
                    onClick={handleCalculateQualification}
                    className="min-h-[44px] inline-flex items-center gap-1.5 px-4 py-2 bg-[#1E4E8C] hover:bg-[#0B1F3A] text-white text-xs font-bold rounded-lg cursor-pointer disabled:opacity-50"
                  >
                    <Calculator className="w-4 h-4 text-[#C59B27]" />
                    <span>احتساب التأهيل الوزاري (بأمر المدير)</span>
                  </button>
                </div>
              </div>

              <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3">
                <div className="flex items-center gap-2.5">
                  <SectionIconBadge icon={FileSpreadsheet} tone="emerald" size="sm" />
                  <h4 className="font-display text-sm font-bold text-[#0B1F3A]">
                    2) القالب الجاهز والتصدير والاستيراد (Excel)
                  </h4>
                </div>
                <p className="text-xs text-slate-600 leading-relaxed">
                  نزّل قالب التأهيل بأسماء الطلبة والمواد ودرجات السعي السنوي، أو صدّر سجل التأهيل المعتمد، أو ارفع ملف التأهيل للمعاينة.
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <ActionMenu
                    label="أوامر قوالب واستيراد التأهيل (Excel)"
                    icon={FileSpreadsheet}
                    variant="navy"
                    disabled={downloadingTemplate || !classId}
                    items={[
                      {
                        id: 'qual-tpl',
                        label: 'تنزيل قالب التأهيل (Excel)',
                        icon: Download,
                        onClick: () => void handleDownloadQualificationTemplate(),
                      },
                      {
                        id: 'qual-export',
                        label: 'تصدير سجل التأهيل الوزاري (Excel)',
                        icon: FileSpreadsheet,
                        tone: 'emerald',
                        onClick: () => void handleExportQualificationRegister(),
                      },
                      {
                        id: 'qual-upload',
                        label: 'رفع ملف التأهيل (Excel / CSV)',
                        icon: Upload,
                        tone: 'primary',
                        dividerBefore: true,
                        fileAccept: '.xlsx,.xls,.csv',
                        onFileChange: handleQualExcelUpload,
                      },
                    ]}
                  />
                </div>
              </div>
            </div>

            {qualImportPreview && (
              <div className="border border-emerald-200 bg-emerald-50/40 rounded-xl p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
                  <div className="flex items-center gap-3 tabular-nums">
                    <span>
                      إجمالي الصفوف: <strong>{qualImportPreview.totalRows}</strong>
                    </span>
                    <span className="text-emerald-700">
                      صالح: <strong>{qualImportPreview.validCount}</strong>
                    </span>
                    <span className="text-red-700">
                      مرفوض: <strong>{qualImportPreview.invalidCount}</strong>
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    {canPublish && (
                      <select
                        value={qualImportStatus}
                        onChange={(e) =>
                          setQualImportStatus(e.target.value === 'published' ? 'published' : 'draft')
                        }
                        className="min-h-[40px] px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white font-semibold"
                      >
                        <option value="draft">مسودة</option>
                        <option value="published">نشر مباشر</option>
                      </select>
                    )}
                    {qualImportPreview.validCount > 0 && (
                      <button
                        type="button"
                        disabled={qualSaving}
                        onClick={handleCommitQualImport}
                        className="min-h-[40px] px-4 py-1.5 bg-emerald-700 hover:bg-emerald-800 text-white font-bold rounded-lg cursor-pointer"
                      >
                        اعتماد استيراد التأهيل ({qualImportPreview.validCount})
                      </button>
                    )}
                  </div>
                </div>

                <div className="max-h-56 overflow-auto border border-slate-200 rounded-lg bg-white">
                  <table className="w-full text-xs text-center border-collapse">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 font-bold text-slate-600">
                        <th className="px-3 py-2 text-center">الصف</th>
                        <th className="px-3 py-2 text-center">الحالة</th>
                        <th className="px-3 py-2 text-center">الطالب</th>
                        <th className="px-3 py-2 text-center">القرار العام</th>
                        <th className="px-3 py-2 text-center">ملاحظات / سبب الرفض</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {qualImportPreview.rows.map((r) => (
                        <tr key={r.rowNumber} className={r.valid ? 'bg-white' : 'bg-red-50/50'}>
                          <td className="px-3 py-2 text-center font-mono">{r.rowNumber}</td>
                          <td className="px-3 py-2 text-center font-bold">
                            <span className={r.valid ? 'text-emerald-700' : 'text-red-700'}>
                              {r.valid ? 'صالح' : 'مرفوض'}
                            </span>
                          </td>
                          <td className="px-3 py-2 text-center font-bold text-[#0B1F3A]">
                            {r.normalized?.studentName || r.raw['اسم الطالب'] || '—'}
                          </td>
                          <td className="px-3 py-2 text-center font-bold">
                            {r.normalized?.overallDecision === 'qualified'
                              ? 'مؤهل'
                              : r.normalized?.overallDecision === 'not_qualified'
                                ? 'غير مؤهل'
                                : '—'}
                          </td>
                          <td className="px-3 py-2 text-center text-red-700">{r.errors.join(' | ') || '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            {qualLoading ? (
              <div className="p-8 text-center text-sm text-slate-500">جاري تحميل جدول التأهيل الوزاري...</div>
            ) : qualRows.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">
                لا يوجد طلبة مسجلون في هذا الصف وهذه الشعبة.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-center border-collapse" data-testid="grades-qual-table">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 font-bold text-slate-700">
                      <th className="px-2 py-2 text-center">ت</th>
                      <th className="px-3 py-2 text-center">اسم الطالب</th>
                      <th className="px-2 py-2 text-center hidden lg:table-cell">الهوية</th>
                      {qualSubjects.map((sub) => (
                        <th key={sub.id} className="px-1.5 py-2 text-center text-[11px] leading-tight">
                          {sub.name}
                        </th>
                      ))}
                      <th className="px-2 py-2 text-center bg-amber-50/70 text-[#0B1F3A]">
                        التأهيل العام
                      </th>
                      <th className="px-2 py-2 text-center">الحالة</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {qualRows.map((row) => (
                      <tr key={row.studentId} className={`${classTheme.rowBg} ${classTheme.rowHoverBg}`}>
                        <td className="px-1 py-2 text-center tabular-nums text-slate-500">
                          {row.sequence}
                        </td>
                        <td className="px-1.5 py-2 text-center font-bold text-[#0B1F3A] leading-snug">{row.fullName}</td>
                        <td className="px-1 py-2 text-center font-mono text-[#1E4E8C] tabular-nums hidden lg:table-cell">
                          {row.inquiryCode}
                        </td>
                        {qualSubjects.map((sub) => {
                          const effortVal = row.annualEffortBySubject[sub.id];
                          const decVal = row.subjectDecisions[sub.id] ?? '';
                          const effortTone =
                            effortVal === null || effortVal === undefined
                              ? 'bg-slate-100 border-slate-200 text-slate-500'
                              : effortVal >= 50
                                ? 'bg-emerald-50 border-emerald-300 text-black'
                                : 'bg-[#FFF6F6] border-[#FADCDC] text-black';
                          return (
                            <td key={sub.id} className="px-1.5 py-2 text-center">
                              <div className="space-y-1">
                                <span
                                  className={`block px-1.5 py-0.5 rounded border text-xs font-extrabold tabular-nums ${effortTone}`}
                                >
                                  سعي: {effortVal !== null && effortVal !== undefined ? effortVal : '—'}
                                </span>
                                <select
                                  aria-label={`تأهيل ${sub.name} للطالب ${row.fullName}`}
                                  disabled={!canEdit}
                                  value={decVal || ''}
                                  onChange={(e) =>
                                    updateQualRowSubject(
                                      row.studentId,
                                      sub.id,
                                      e.target.value ? (e.target.value as MinisterialDecision) : null
                                    )
                                  }
                                  className={`w-full px-1.5 py-1 text-[11px] font-bold rounded border bg-white ${
                                    decVal === 'qualified'
                                      ? 'border-emerald-400 text-emerald-800'
                                      : decVal === 'not_qualified'
                                        ? 'border-red-400 text-red-700'
                                        : 'border-slate-300 text-slate-600'
                                  }`}
                                >
                                  <option value="">—</option>
                                  <option value="qualified">مؤهل</option>
                                  <option value="not_qualified">غير مؤهل</option>
                                </select>
                              </div>
                            </td>
                          );
                        })}
                        <td className="px-2 py-2 text-center bg-amber-50/30">
                          <select
                            aria-label={`التأهيل الوزاري العام للطالب ${row.fullName}`}
                            disabled={!canEdit}
                            value={row.overallDecision || ''}
                            onChange={(e) =>
                              updateQualRowOverall(
                                row.studentId,
                                e.target.value ? (e.target.value as MinisterialDecision) : null
                              )
                            }
                            className={`w-full px-2 py-1.5 text-xs font-extrabold rounded border bg-white ${
                              row.overallDecision === 'qualified'
                                ? 'border-emerald-500 text-emerald-800'
                                : row.overallDecision === 'not_qualified'
                                  ? 'border-red-500 text-red-700'
                                  : 'border-slate-300 text-slate-600'
                            }`}
                          >
                            <option value="">—</option>
                            <option value="qualified">مؤهل</option>
                            <option value="not_qualified">غير مؤهل</option>
                          </select>
                        </td>
                        <td className="px-2.5 py-2 text-center">
                          <span
                            className={`inline-block px-2 py-0.5 rounded text-[11px] font-bold ${
                              row.overallStatus === 'published'
                                ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                                : 'bg-slate-100 text-slate-600'
                            }`}
                          >
                            {row.overallStatus === 'published' ? 'منشور' : 'مسودة'}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Official A4 Landscape Printable Register Modal (Exemptions for 4th/5th, Qualification for 6th) */}
      <RegisterA4Modal
        isOpen={Boolean(showRegisterModal) && !isTeacher}
        mode={showRegisterModal === 'qualification' ? 'qualification' : 'exemption'}
        classNameLabel={selectedClassObj?.name || 'الصف'}
        sectionLabel={
          effectiveSectionId === 'all'
            ? 'جميع الشعب'
            : `شعبة ${filteredSections.find((s) => String(s.id) === effectiveSectionId)?.name || ''}`
        }
        academicYearLabel={selectedYear?.name}
        settings={settings}
        subjects={
          showRegisterModal === 'qualification' && qualSubjects.length > 0
            ? qualSubjects
            : classSubjectsForEval
        }
        exemptionSummary={exemptionRegister}
        qualificationSummary={qualificationRegister}
        exemptionRules={activeExemptionRules}
        grade6Rules={activeGrade6Rules}
        exporting={downloadingTemplate}
        onRefresh={() => {
          void loadYearSnapshot();
          if (showRegisterModal === 'qualification') void loadQualificationGrid(true);
        }}
        onExportExcel={() => {
          if (showRegisterModal === 'qualification') void handleExportQualificationRegister();
          else void handleExportExemptionsRegister();
        }}
        onClose={() => setShowRegisterModal(null)}
      />

      <ValidationOverrideAuditModal
        isOpen={showAuditModal}
        onClose={() => setShowAuditModal(false)}
        selectedYearId={selectedYearId}
        filterEntityType="grade"
      />
    </div>
  );
}
