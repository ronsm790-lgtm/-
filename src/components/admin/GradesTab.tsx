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
  PenLine,
  Printer,
  RefreshCw,
  Save,
  Search,
  Send,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import { apiDownload, apiFetch } from '../../lib/api.ts';
import { getClassColorTheme } from '../../lib/classColors.ts';
import { saveGradesToFirestore } from '../../lib/firestoreService.ts';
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
  buildLocalDraftKey,
  clearLocalDraftEntryIfMatches,
  readLocalDraftMap,
  writeLocalDraftBatch,
  writeLocalDraftEntry,
} from '../../lib/silentLocalDrafts.ts';
import { saveWithOfflineFallback } from '../../lib/offlineSync.ts';
import { emitStudentGradeNotifications } from '../../lib/notificationsService.ts';
import { parseSpreadsheetBuffer } from '../../lib/spreadsheet.ts';
import { useUndo } from '../../lib/undoManager.tsx';
import {
  buildExemptionRegisterRows,
  buildStudentSlotScoresMap,
  computeAdminEffortEvaluation,
  getAdminEffortTargetKey,
  getAdminEffortTitle,
  resolveAdminAnnualOutcome,
  resolveAdminEffortExamKind,
  type AdminAnnualOutcome,
  type AdminEffortEvaluation,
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
  type SchoolClass,
  type Section,
  type Student,
  type Subject,
  type ValidationIssue,
} from '../../types/school.ts';
import { ActionMenu } from '../ui/ActionMenu.tsx';
import { TeacherGradesWorkspace } from './TeacherGradesWorkspace.tsx';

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

  // Teachers are strictly restricted to the 6 Monthly & Semester Effort exams
  const allowedExams = useMemo(() => {
    if (!isTeacher) return exams;
    return exams.filter((ex) => isTeacherAllowedExamName(ex.name));
  }, [isTeacher, exams]);

  const [examId, setExamId] = useState<string>(
    allowedExams[0] ? String(allowedExams[0].id) : ''
  );

  useEffect(() => {
    if (allowedExams.length > 0 && !allowedExams.some((e) => String(e.id) === examId)) {
      setExamId(String(allowedExams[0].id));
    }
  }, [allowedExams, examId]);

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
  const [showExemptionRegisterModal, setShowExemptionRegisterModal] = useState(false);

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

  // Non-Ministerial Iraqi Exemptions state (Individual >=90 & General >=75)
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
    generalMinAvg: selectedYear?.exemptionGeneralMinAvg ?? 75,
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
  const qualEditVersionRef = useRef(0);
  const exemptEditVersionRef = useRef(0);
  const qualRowsRef = useRef<QualGridRow[]>([]);
  qualRowsRef.current = qualRows;
  const qualSubjectsRef = useRef<Subject[]>([]);
  qualSubjectsRef.current = qualSubjects;
  const exemptRowsRef = useRef<ExemptionGridRow[]>([]);
  exemptRowsRef.current = exemptRows;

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

  const isSecondRoundSelected = useMemo(() => {
    if (!selectedExamObj) return false;
    return (
      matchIraqiExamSlot(selectedExamObj.name) === 'secondRound' ||
      selectedExamObj.name.includes('الدور الثاني')
    );
  }, [selectedExamObj]);

  const activeEffortKind = useMemo(() => {
    if (isTeacher || !selectedExamObj) return null;
    return resolveAdminEffortExamKind(selectedExamObj.name);
  }, [isTeacher, selectedExamObj]);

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
      generalMinAvg: selectedYear?.exemptionGeneralMinAvg ?? exemptRules.generalMinAvg ?? 75,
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
  const rowsRef = useRef<BatchRow[]>([]);
  rowsRef.current = rows;
  const activeContextRef = useRef<string>('');

  const buildBatchContextKey = useCallback(
    () => `${selectedYearId ?? 'cur'}:${classId}:${effectiveSectionId}:${subjectId}:${examId}`,
    [selectedYearId, classId, effectiveSectionId, subjectId, examId]
  );

  const loadBatch = useCallback(
    async (preserveFeedback = false) => {
      if (!classId || !effectiveSectionId || !subjectId || !examId) {
        setRows([]);
        savedSnapshotRef.current = {};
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

      const mergeLocalDrafts = (baseRows: BatchRow[]): { merged: BatchRow[]; dirtyIds: number[] } => {
        const stored = readLocalDraftMap<{ score: string; status: GradeStatus; notes: string }>(draftKey);
        const dirtyIds: number[] = [];
        const merged = baseRows.map((r) => {
          const d = stored[String(r.studentId)]?.value;
          if (!d) return r;
          dirtyIds.push(r.studentId);
          return {
            ...r,
            score: d.score ?? r.score,
            status: d.status ?? r.status,
            notes: d.notes ?? r.notes,
          };
        });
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
      }
      if (cachedSheet && !preserveFeedback) {
        setMaxScore(cachedSheet.maxScore);
        const snap: Record<number, SavedRowSnapshot> = {};
        for (const r of cachedSheet.rows) {
          snap[r.studentId] = { score: r.score, status: r.status, notes: r.notes };
        }
        savedSnapshotRef.current = snap;
        const { merged, dirtyIds } = mergeLocalDrafts(cachedSheet.rows);
        setRows(merged);
        setDirtyStudentIds(dirtyIds);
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
        saveOfflineScopedData(cacheKey, {
          maxScore: data.subject.maxScore,
          rows: mapped,
        });
        const { merged, dirtyIds } = mergeLocalDrafts(mapped);
        setRows(merged);
        setDirtyStudentIds(dirtyIds);
        if (dirtyIds.length > 0 && !preserveFeedback) {
          setAutoSaveStatus('offline');
          setAutoSaveNote(`تمت استعادة ${dirtyIds.length} تعديل محفوظ محلياً`);
        }
      } catch (err: any) {
        if (cachedSheet) {
          setAutoSaveNote('تم استعراض الدرجات من التخزين المحلي لعدم توفر اتصال.');
        } else {
          setFeedback({ type: 'error', message: err?.message || 'تعذر تحميل جدول الدرجات.' });
          setRows([]);
          savedSnapshotRef.current = {};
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
        return;
      }
      setQualLoading(true);
      if (!preserveFeedback) setFeedback(null);
      setQualDirty(false);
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
        setQualRows(
          sortStudentsAlphabetically(data.rows ?? []).map((r, idx) => {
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
          })
        );
      } catch (err: any) {
        setFeedback({ type: 'error', message: err?.message || 'تعذر تحميل سجل التأهيل الوزاري.' });
        setQualRows([]);
      } finally {
        setQualLoading(false);
      }
    },
    [classId, effectiveSectionId, isTeacher, selectedYearId]
  );

  useEffect(() => {
    if (entryMode === 'qual' && !isTeacher) {
      setQualAutoState('idle');
      void loadQualificationGrid();
    }
  }, [entryMode, isTeacher, loadQualificationGrid]);

  const loadExemptionsGrid = useCallback(
    async (preserveFeedback = false) => {
      if (isTeacher || !classId) {
        setExemptRows([]);
        return;
      }
      setExemptLoading(true);
      if (!preserveFeedback) setFeedback(null);
      setExemptDirty(false);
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
        setExemptRows(
          sortStudentsAlphabetically(data.rows ?? []).map((r, idx) => ({
            ...r,
            sequence: idx + 1,
          }))
        );
      } catch (err: any) {
        setFeedback({ type: 'error', message: err?.message || 'تعذر تحميل سجل الإعفاء الفردي والعام.' });
        setExemptRows([]);
      } finally {
        setExemptLoading(false);
      }
    },
    [classId, effectiveSectionId, isTeacher, selectedYearId]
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

  const annualOutcomeByStudentId = useMemo(() => {
    const map: Record<number, AdminAnnualOutcome> = {};
    if (activeEffortKind !== 'annual' || !subjectId || !selectedClassObj) return map;
    const targetSubjectId = Number(subjectId);
    const annualExamIds = new Set(
      exams.filter((e) => matchIraqiExamSlot(e.name) === 'annualEffort').map((e) => e.id)
    );
    for (const r of rows) {
      const annualMap = new Map<number, number>();
      for (const g of yearSnapshotGrades) {
        if (g.studentId !== r.studentId) continue;
        if (!annualExamIds.has(g.examId)) continue;
        if (g.score === null || g.score === undefined || !Number.isFinite(g.score)) continue;
        annualMap.set(g.subjectId, g.score);
      }
      // Prefer live entered score in current table; otherwise keep saved snapshot
      const check = validateScoreInput(r.score, maxScore);
      if (check.valid && check.score !== null) {
        annualMap.set(targetSubjectId, check.score);
      } else if (r.score.trim() === '') {
        annualMap.delete(targetSubjectId);
      }
      map[r.studentId] = resolveAdminAnnualOutcome({
        isMinisterial: Boolean(selectedClassObj.isMinisterial),
        subjectId: targetSubjectId,
        classSubjects: classSubjectsForEval,
        annualEffortBySubjectId: annualMap,
        exemptionRules: activeExemptionRules,
        grade6Rules: activeGrade6Rules,
      });
    }
    return map;
  }, [
    activeEffortKind,
    activeExemptionRules,
    activeGrade6Rules,
    classSubjectsForEval,
    exams,
    maxScore,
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

    const annualExamIds = new Set(
      exams.filter((e) => matchIraqiExamSlot(e.name) === 'annualEffort').map((e) => e.id)
    );
    const effortByStudentId = new Map<number, Map<number, number>>();
    for (const g of yearSnapshotGrades) {
      if (!annualExamIds.has(g.examId)) continue;
      if (g.score === null || g.score === undefined || !Number.isFinite(g.score)) continue;
      let inner = effortByStudentId.get(g.studentId);
      if (!inner) {
        inner = new Map<number, number>();
        effortByStudentId.set(g.studentId, inner);
      }
      inner.set(g.subjectId, g.score);
    }

    // Merge live unsaved edits when currently on Annual Effort
    if (activeEffortKind === 'annual' && subjectId) {
      const targetSubjectId = Number(subjectId);
      for (const r of rows) {
        const check = validateScoreInput(r.score, maxScore);
        if (check.valid && check.score !== null) {
          let inner = effortByStudentId.get(r.studentId);
          if (!inner) {
            inner = new Map<number, number>();
            effortByStudentId.set(r.studentId, inner);
          }
          inner.set(targetSubjectId, check.score);
        } else if (r.score.trim() === '') {
          effortByStudentId.get(r.studentId)?.delete(targetSubjectId);
        }
      }
    }

    return buildExemptionRegisterRows({
      isMinisterial: false,
      students: studentList,
      subjects: classSubjectsForEval,
      annualEffortByStudentId: effortByStudentId,
      rules: activeExemptionRules,
    });
  }, [
    activeEffortKind,
    activeExemptionRules,
    classSubjectsForEval,
    effectiveSectionId,
    exams,
    isTeacher,
    maxScore,
    rows,
    sections,
    selectedClassObj,
    selectedYearId,
    students,
    subjectId,
    yearSnapshotGrades,
  ]);

  const consistencyByStudentId = useMemo(() => {
    const map: Record<number, GradeConsistencyComparison> = {};
    if (!selectedExamObj || !subjectId) return map;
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
      if (cmp) map[r.studentId] = cmp;
    }
    return map;
  }, [exams, maxScore, rows, selectedExamObj, subjectId, yearSnapshotGrades]);

  const manualCounts = useMemo(() => {
    let saved = 0;
    let published = 0;
    let warnings = 0;
    let exemptCount = 0;
    let qualifiedCount = 0;
    let notQualifiedCount = 0;
    for (const r of rows) {
      const hasScore = r.score.trim() !== '';
      if (hasScore) {
        if (r.status === 'published') published += 1;
        else if (r.status !== 'withdrawn') saved += 1;
      }
      if (activeEffortKind) {
        if (effortEvalByStudentId[r.studentId]?.warning) warnings += 1;
      } else {
        const cmp = consistencyByStudentId[r.studentId];
        if (cmp && !cmp.isConsistent) warnings += 1;
      }
      if (activeEffortKind === 'annual') {
        const outcome = annualOutcomeByStudentId[r.studentId];
        if (outcome?.kind === 'exempt_general' || outcome?.kind === 'exempt_individual') exemptCount += 1;
        if (outcome?.kind === 'qualified') qualifiedCount += 1;
        if (outcome?.kind === 'not_qualified') notQualifiedCount += 1;
      }
    }
    return { total: rows.length, saved, published, warnings, exemptCount, qualifiedCount, notQualifiedCount };
  }, [
    activeEffortKind,
    annualOutcomeByStudentId,
    consistencyByStudentId,
    effortEvalByStudentId,
    rows,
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
  }, [admin.role, consistencyByStudentId, dirtyStudentIds, manualOverrideReason, maxScore, rows]);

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
    setDirtyStudentIds((prev) => (prev.includes(studentId) ? prev : [...prev, studentId]));
    setRows((prev) => {
      const next = prev.map((r) => (r.studentId === studentId ? { ...r, ...patch } : r));
      const updated = next.find((r) => r.studentId === studentId);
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
        writeLocalDraftEntry(draftKey, studentId, {
          score: updated.score,
          status: updated.status,
          notes: updated.notes,
        });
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
    setDirtyStudentIds((prev) => Array.from(new Set([...prev, ...affectedIds])));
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
        for (const r of next) {
          if (r.score.trim() !== '') {
            batch[String(r.studentId)] = { score: r.score, status: r.status, notes: r.notes };
          }
        }
        writeLocalDraftBatch(draftKey, batch);
      }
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
    async (idsToSave: number[], isManualButton = false) => {
      if (!subjectId || !examId || idsToSave.length === 0) return;
      const ctxAtSchedule = buildBatchContextKey();
      const targetSubjectId = Number(subjectId);
      const targetExamId = Number(examId);
      const targetYearId = selectedYearId;
      const currentRows = rowsRef.current;
      const dirtyRows = currentRows.filter((r) => idsToSave.includes(r.studentId));
      if (dirtyRows.length === 0) return;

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
          return;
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
        return;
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

      const entriesToSave = dirtyRows.map((r) => ({
        studentId: r.studentId,
        score: parsedScores.get(r.studentId) ?? null,
        status: r.status,
        notes: r.notes,
      }));

      setAutoSaveStatus('saving');
      setAutoSaveNote(isManualButton ? 'جاري الحفظ في السحابة...' : 'جاري الحفظ...');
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
          `حفظ ${isManualButton ? 'يدوي' : 'تلقائي'} (${dirtyRows.length} طالب)`
        );

        if (activeContextRef.current !== ctxAtSchedule) return;

        // Direct Cloud Firestore sync (non-blocking if offline or client-rule gated)
        if (!result.queued) {
          try {
            await saveGradesToFirestore(
              dirtyRows.map((r) => ({
                inquiryCode: r.inquiryCode,
                studentName: r.fullName,
                academicYearId: targetYearId ?? 1,
                subjectId: targetSubjectId,
                subjectName: selectedSubjectObj?.name || '',
                examId: targetExamId,
                examName: selectedExamObj?.name || '',
                score: parsedScores.get(r.studentId) ?? null,
                status: r.status,
                notes: r.notes,
                updatedBy: admin.username,
              }))
            );
          } catch {
            // Backend REST already synced to Cloud Firestore
          }
        }

        const reverted = !result.queued && (result.response?.revertedCount ?? 0) > 0;
        const nextRowsPatch = new Map<number, GradeStatus>();
        for (const r of dirtyRows) {
          const prevSnap = savedSnapshotRef.current[r.studentId];
          const changed =
            prevSnap &&
            (prevSnap.score !== r.score || prevSnap.notes.trim() !== r.notes.trim());
          const effectiveStatus: GradeStatus =
            !result.queued && prevSnap?.status === 'published' && changed
              ? 'draft'
              : r.status;
          savedSnapshotRef.current[r.studentId] = {
            score: r.score,
            status: effectiveStatus,
            notes: r.notes,
          };
          if (effectiveStatus !== r.status) {
            nextRowsPatch.set(r.studentId, effectiveStatus);
          }
        }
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
                d.score === r.score &&
                d.status === r.status &&
                d.notes === r.notes
            );
          }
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

        setDirtyStudentIds((prev) => prev.filter((id) => !idsToSave.includes(id)));

        if (result.queued) {
          setAutoSaveStatus('offline');
          setAutoSaveNote('محفوظ محلياً (دون إنترنت)');
        } else {
          setAutoSaveStatus('saved');
          setManualOverrideReason('');
          void loadYearSnapshot();
          const msg = reverted
            ? 'تم الحفظ (أُعيدت الدرجات المنشورة المعدلة لمسودة)'
            : `تم حفظ ${dirtyRows.length} درجة في Cloud Firestore بنجاح`;
          setAutoSaveNote(msg);
          if (isManualButton) {
            setFeedback({ type: 'success', message: msg });
          }
          void emitStudentGradeNotifications({
            actorName: admin.fullName,
            action: dirtyRows.some((r) => r.status === 'published') ? 'published' : 'saved',
            items: dirtyRows.map((r) => ({
              studentNationalId: r.inquiryCode,
              studentName: r.fullName,
              subjectId: targetSubjectId,
              subjectName: selectedSubjectObj?.name || 'المادة',
              examId: targetExamId,
              examName: selectedExamObj?.name || 'الامتحان',
              score: parsedScores.get(r.studentId) ?? null,
              status: nextRowsPatch.get(r.studentId) ?? r.status,
            })),
          });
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
      } catch (err: any) {
        setAutoSaveStatus('error');
        const msg = err?.message || 'تعذر حفظ الدرجات.';
        setAutoSaveNote(msg);
        if (isManualButton) {
          setFeedback({ type: 'error', message: msg });
        }
      }
    },
    [
      admin.fullName,
      admin.role,
      admin.username,
      buildBatchContextKey,
      canPublish,
      examId,
      exams,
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

  // Debounced live auto-save (pauses automatically when validation/consistency gate requires explicit override)
  useEffect(() => {
    if (
      entryMode !== 'manual' ||
      !canEdit ||
      loading ||
      !subjectId ||
      !examId ||
      dirtyStudentIds.length === 0
    ) {
      return;
    }

    if (!dirtyValidation.gate.canSave) {
      setAutoSaveStatus('error');
      setAutoSaveNote(
        dirtyValidation.gate.blockingMessage ||
          'الحفظ متوقف مؤقتاً بانتظار معالجة التنبيه أو كتابة سبب التجاوز.'
      );
      return;
    }

    const ctxAtSchedule = buildBatchContextKey();
    const idsToSave = [...dirtyStudentIds];

    const timer = window.setTimeout(() => {
      if (activeContextRef.current !== ctxAtSchedule) return;
      void saveManualEntries(idsToSave, false);
    }, 850);

    return () => window.clearTimeout(timer);
  }, [
    buildBatchContextKey,
    canEdit,
    dirtyStudentIds,
    dirtyValidation.gate.blockingMessage,
    dirtyValidation.gate.canSave,
    entryMode,
    examId,
    loading,
    saveManualEntries,
    subjectId,
  ]);

  // Debounced auto-save for Grade 6 Ministerial Qualification drafts
  useEffect(() => {
    if (entryMode !== 'qual' || isTeacher || !canEdit || qualLoading || !qualDirty) return;
    const rowsSnap = qualRowsRef.current;
    const subjectsSnap = qualSubjectsRef.current;
    if (rowsSnap.length === 0) return;

    const verAtSchedule = qualEditVersionRef.current;
    const yearSnap = selectedYearId;
    const timer = window.setTimeout(async () => {
      setQualAutoState('saving');
      try {
        const entries = qualRowsRef.current.map((r) => ({
          studentId: r.studentId,
          overallDecision: r.overallDecision,
          overallNotes: r.overallNotes,
          subjectDecisions: subjectsSnap.map((sub) => ({
            subjectId: sub.id,
            decision: r.subjectDecisions[sub.id] ?? null,
          })),
        }));
        await apiFetch('/api/admin/grade6-qualification/save', {
          method: 'POST',
          body: JSON.stringify({
            ...(yearSnap ? { yearId: yearSnap } : {}),
            entries,
            status: 'draft',
          }),
        });
        if (qualEditVersionRef.current === verAtSchedule) {
          setQualDirty(false);
          setQualAutoState('saved');
          onChanged({ silent: true });
        }
      } catch (err: any) {
        setQualAutoState('error');
        setFeedback({ type: 'error', message: err?.message || 'تعذر الحفظ التلقائي لمسودة التأهيل.' });
      }
    }, 650);
    return () => window.clearTimeout(timer);
  }, [entryMode, isTeacher, canEdit, qualLoading, qualDirty, qualRows, selectedYearId, onChanged]);

  // Debounced auto-save for Non-Ministerial Exemptions drafts
  useEffect(() => {
    if (entryMode !== 'exemptions' || isTeacher || !canEdit || exemptLoading || !exemptDirty) return;
    if (exemptRowsRef.current.length === 0 || !classId) return;

    const verAtSchedule = exemptEditVersionRef.current;
    const yearSnap = selectedYearId;
    const classSnap = Number(classId);
    const timer = window.setTimeout(async () => {
      setExemptAutoState('saving');
      try {
        const entries = exemptRowsRef.current.map((r) => ({
          studentId: r.studentId,
          overallDecision: r.overallDecision,
          annualAverage: r.annualAverage,
          subjectDecisions: { ...r.subjectDecisions },
          subjectTypes: { ...r.subjectTypes },
        }));
        await saveWithOfflineFallback(
          '/api/admin/exemptions/save',
          'POST',
          {
            ...(yearSnap ? { yearId: yearSnap } : {}),
            classId: classSnap,
            entries,
            status: 'draft',
          },
          'حفظ تلقائي لمسودة الإعفاءات'
        );
        if (exemptEditVersionRef.current === verAtSchedule) {
          setExemptDirty(false);
          setExemptAutoState('saved');
          onChanged({ silent: true });
        }
      } catch (err: any) {
        setExemptAutoState('error');
        setFeedback({ type: 'error', message: err?.message || 'تعذر الحفظ التلقائي لمسودة الإعفاء.' });
      }
    }, 650);
    return () => window.clearTimeout(timer);
  }, [entryMode, isTeacher, canEdit, exemptLoading, exemptDirty, exemptRows, classId, selectedYearId, onChanged]);

  const handleBatchStatus = async (status: GradeStatus) => {
    setFeedback(null);
    setSaving(true);
    try {
      const res = await apiFetch<{ updatedCount: number }>('/api/admin/grades/status', {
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
      setFeedback({
        type: 'success',
        message:
          status === 'published'
            ? `تم اعتماد ونشر ${res.updatedCount} درجة في "${GRADE_STATUS_LABELS[status]}". لتوليد رابط مشاركة خارجي، استخدم تبويب "الإعلانات والاعتراضات".`
            : `تم تحديث حالة ${res.updatedCount} درجة مرصودة إلى "${GRADE_STATUS_LABELS[status]}".`,
      });
      if (status === 'published' && res.updatedCount > 0) {
        const scoredRows = rowsRef.current.filter((r) => r.score.trim() !== '');
        void emitStudentGradeNotifications({
          actorName: admin.fullName,
          action: 'published',
          items: scoredRows.map((r) => ({
            studentNationalId: r.inquiryCode,
            studentName: r.fullName,
            subjectId: Number(subjectId),
            subjectName: selectedSubjectObj?.name || 'المادة',
            examId: Number(examId),
            examName: selectedExamObj?.name || 'الامتحان',
            score: Number.isFinite(Number(r.score)) ? Number(r.score) : null,
            status: 'published',
          })),
        });
      }
      await loadBatch(true);
      onChanged();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'تعذر تحديث الحالة.' });
    } finally {
      setSaving(false);
    }
  };

  const handlePublishAllSubjects = async () => {
    if (!classId || !examId) return;
    setFeedback(null);
    setSaving(true);
    try {
      const res = await apiFetch<{ updatedCount: number; subjectCount: number }>(
        '/api/admin/grades/publish-all-subjects',
        {
          method: 'POST',
          body: JSON.stringify({
            ...(selectedYearId ? { yearId: selectedYearId } : {}),
            classId: Number(classId),
            sectionId: effectiveSectionId === 'all' ? 'all' : Number(effectiveSectionId),
            examId: Number(examId),
            status: 'published',
          }),
        }
      );
      setFeedback({
        type: 'success',
        message:
          res.updatedCount > 0
            ? `تم نشر جميع المواد دفعة واحدة لهذا الامتحان (${res.subjectCount} مادة — ${res.updatedCount} درجة معتمدة). يمكنك الآن إنشاء رابط النشرة من قسم "الإعلانات والاعتراضات".`
            : 'لا توجد درجات مسجلة لنشرها في هذا الامتحان وهذا الصف حتى الآن.',
      });
      if (res.updatedCount > 0 && rowsRef.current.length > 0) {
        void emitStudentGradeNotifications({
          actorName: admin.fullName,
          action: 'published',
          items: rowsRef.current.map((r) => ({
            studentNationalId: r.inquiryCode,
            studentName: r.fullName,
            subjectId: Number(subjectId) || 0,
            subjectName: 'جميع المواد',
            examId: Number(examId),
            examName: selectedExamObj?.name || 'الامتحان',
            score: null,
            status: 'published',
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
      if (res.calculatedCount > 0 && rowsRef.current.length > 0) {
        void emitStudentGradeNotifications({
          actorName: admin.fullName,
          action: res.status === 'published' ? 'published' : 'calculated',
          items: rowsRef.current.map((r) => ({
            studentNationalId: r.inquiryCode,
            studentName: r.fullName,
            subjectId: Number(subjectId) || 0,
            subjectName: isTeacher || calcSubjectScope === 'selected' ? selectedSubjectObj?.name || 'المادة' : 'معدلات السعي',
            examId: Number(examId) || 0,
            examName: res.targetExamNames.join(' / ') || 'السعي',
            score: null,
            status: res.status === 'published' ? 'published' : 'draft',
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

      let extraSummary = '';
      if (activeEffortKind === 'annual') {
        try {
          if (selectedClassObj?.isMinisterial) {
            const qualRes = await apiFetch<{
              qualifiedCount: number;
              notQualifiedCount: number;
              incompleteCount: number;
            }>('/api/admin/grade6-qualification/calculate', {
              method: 'POST',
              body: JSON.stringify({
                ...(selectedYearId ? { yearId: selectedYearId } : {}),
                classId: Number(classId),
                sectionId: effectiveSectionId || 'all',
                targetStatus: 'draft',
              }),
            });
            extraSummary = ` · التأهيل الوزاري: مؤهل ${qualRes.qualifiedCount}، غير مؤهل ${qualRes.notQualifiedCount}`;
          } else {
            const exemptRes = await apiFetch<{
              generalExemptCount: number;
              individualSubjectCount: number;
            }>('/api/admin/exemptions/calculate', {
              method: 'POST',
              body: JSON.stringify({
                ...(selectedYearId ? { yearId: selectedYearId } : {}),
                classId: Number(classId),
                sectionId: effectiveSectionId || 'all',
                targetStatus: 'draft',
              }),
            });
            extraSummary = ` · الإعفاء: عام ${exemptRes.generalExemptCount}، فردي ${exemptRes.individualSubjectCount} مادة`;
          }
        } catch {
          // Non-fatal: annual effort grades are already saved
        }
      }

      const incompleteCount = res.skippedIncompleteCount ?? 0;
      if (res.calculatedCount > 0) {
        setFeedback({
          type: 'success',
          message: `تم حساب وحفظ ${effortTitle} لـ ${res.calculatedCount} طالب${incompleteCount > 0 ? ` · تنبيه: ${incompleteCount} طالب غير مكتمل الدرجات المطلوبة ولم يُحتسب لهم` : ''}${extraSummary}.`,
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

  // Grade 6 Ministerial Qualification handlers
  const updateQualRowSubject = (
    studentId: number,
    subjId: number,
    val: MinisterialDecision | null
  ) => {
    qualEditVersionRef.current += 1;
    setQualDirty(true);
    setQualAutoState('idle');
    setQualRows((prev) =>
      prev.map((r) =>
        r.studentId === studentId
          ? { ...r, subjectDecisions: { ...r.subjectDecisions, [subjId]: val } }
          : r
      )
    );
  };

  const updateQualRowOverall = (
    studentId: number,
    val: MinisterialDecision | null,
    notes?: string
  ) => {
    qualEditVersionRef.current += 1;
    setQualDirty(true);
    setQualAutoState('idle');
    setQualRows((prev) =>
      prev.map((r) =>
        r.studentId === studentId
          ? {
              ...r,
              overallDecision: val,
              ...(notes !== undefined ? { overallNotes: notes } : {}),
            }
          : r
      )
    );
  };

  const handleSaveQualification = async (targetStatus: 'draft' | 'published') => {
    if (isTeacher || qualRows.length === 0) return;
    setFeedback(null);
    setQualSaving(true);
    try {
      const entries = qualRows.map((r) => ({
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
      setFeedback({
        type: 'success',
        message:
          res.status === 'published'
            ? `تم اعتماد ونشر التأهيل الوزاري للسادس بنجاح (${res.savedSubjects} تأهيل مادة، ${res.savedOverall} قرار عام).`
            : `تم حفظ مسودة التأهيل الوزاري (${res.savedSubjects} مادة، ${res.savedOverall} قرار عام).`,
      });
      await loadQualificationGrid(true);
      onChanged();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'تعذر حفظ التأهيل الوزاري.' });
    } finally {
      setQualSaving(false);
    }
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

  // Non-Ministerial Iraqi Exemptions handlers
  const updateExemptionSubject = (
    studentId: number,
    subjId: number,
    val: ExemptionDecision | null
  ) => {
    exemptEditVersionRef.current += 1;
    setExemptDirty(true);
    setExemptAutoState('idle');
    setExemptRows((prev) =>
      prev.map((r) =>
        r.studentId === studentId
          ? {
              ...r,
              subjectDecisions: { ...r.subjectDecisions, [subjId]: val },
              subjectTypes: { ...r.subjectTypes, [subjId]: r.overallDecision === 'exempt' ? 'general' : 'individual' },
            }
          : r
      )
    );
  };

  const updateExemptionOverall = (studentId: number, val: ExemptionDecision | null) => {
    exemptEditVersionRef.current += 1;
    setExemptDirty(true);
    setExemptAutoState('idle');
    setExemptRows((prev) =>
      prev.map((r) => {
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
      })
    );
  };

  const handleSaveExemptions = async (targetStatus: 'draft' | 'published') => {
    if (isTeacher || exemptRows.length === 0) return;
    setFeedback(null);
    setExemptSaving(true);
    const snapshot = exemptRows.map((r) => ({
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
              : `تم حفظ مسودة قرارات الإعفاء (${res.response?.savedCount ?? snapshot.length} طالب).`,
        });
        await loadExemptionsGrid(true);
        onChanged();
      }
      setExemptDirty(false);
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'تعذر حفظ قرارات الإعفاء.' });
    } finally {
      setExemptSaving(false);
    }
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
        <div className="pt-1.5 border-t border-slate-100 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-3 gap-1.5">
          <label className="space-y-0.5">
            <span className="block text-[10.5px] font-bold text-slate-500 dark:text-slate-400">
              الشعبة
            </span>
            <select
              id="grades-section"
              value={effectiveSectionId}
              onChange={(e) => setSectionId(e.target.value)}
              className="w-full h-8 px-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11.5px] font-bold text-[#0B1F3A] dark:text-slate-100 cursor-pointer"
            >
              {canViewAllSections && <option value="all">جميع الشعب</option>}
              {filteredSections.map((s) => (
                <option key={s.id} value={s.id}>
                  شعبة {s.name}
                </option>
              ))}
            </select>
          </label>

          <label className="space-y-0.5">
            <span className="block text-[10.5px] font-bold text-slate-500 dark:text-slate-400">
              المادة الدراسية
            </span>
            <select
              id="grades-subject"
              value={subjectId}
              onChange={(e) => setSubjectId(e.target.value)}
              className="w-full h-8 px-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11.5px] font-bold text-[#0B1F3A] dark:text-slate-100 cursor-pointer"
            >
              {allowedSubjects.map((sub) => (
                <option key={sub.id} value={sub.id}>
                  {sub.name} ({sub.maxScore})
                </option>
              ))}
            </select>
          </label>

          <label className="space-y-0.5">
            <span className="block text-[10.5px] font-bold text-slate-500 dark:text-slate-400">
              الامتحان / السعي
            </span>
            <select
              id="grades-exam"
              value={examId}
              onChange={(e) => setExamId(e.target.value)}
              className="w-full h-8 px-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11.5px] font-bold text-[#0B1F3A] dark:text-slate-100 cursor-pointer"
            >
              {allowedExams.map((ex) => (
                <option key={ex.id} value={ex.id}>
                  {ex.name}
                </option>
              ))}
            </select>
          </label>
        </div>

        {/* Quiet inline rule hint when Annual Effort is selected */}
        {activeEffortKind === 'annual' && !isTeacher && (
          <div className="pt-1.5 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-[10.5px] text-slate-600 dark:text-slate-300">
            <span className="inline-flex items-center gap-1 font-semibold">
              <SlidersHorizontal className="w-3 h-3 text-[#1E4E8C] dark:text-blue-400 shrink-0" />
              {selectedClassObj?.isMinisterial
                ? `ضوابط التأهل الوزاري للسادس: ${activeGrade6Rules.maxFailSubjects} دروس · ${activeGrade6Rules.decisionBonus} درجات قرار`
                : `ضوابط الإعفاء: العام ≥${activeExemptionRules.generalMinAvg} (أدنى مادة ${activeExemptionRules.minSubject}) · الفردي ≥${activeExemptionRules.individualMin}`}
            </span>
            <span className="font-semibold text-slate-500 dark:text-slate-400">
              السعي السنوي = (سعي1 + نصف السنة + سعي2) ÷ 3
            </span>
          </div>
        )}
      </section>

      {/* Compact Summary Strip */}
      {entryMode === 'manual' && (
        <div
          className={`grid gap-1.5 ${
            activeEffortKind === 'annual'
              ? selectedClassObj?.isMinisterial
                ? 'grid-cols-3 sm:grid-cols-5'
                : 'grid-cols-2 sm:grid-cols-4'
              : 'grid-cols-3'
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
          {activeEffortKind === 'annual' && !selectedClassObj?.isMinisterial && (
            <div className="bg-white dark:bg-[#0D1E35] border border-emerald-200/80 dark:border-emerald-800/60 rounded-xl px-2 py-1.5 text-center">
              <p className="text-[10px] font-bold text-emerald-700 dark:text-emerald-300 truncate">
                معفو
              </p>
              <p className="text-sm font-extrabold text-emerald-800 dark:text-emerald-200 tabular-nums leading-tight">
                {manualCounts.exemptCount}
              </p>
            </div>
          )}
          {activeEffortKind === 'annual' && selectedClassObj?.isMinisterial && (
            <>
              <div className="bg-white dark:bg-[#0D1E35] border border-emerald-200/80 dark:border-emerald-800/60 rounded-xl px-2 py-1.5 text-center">
                <p className="text-[10px] font-bold text-emerald-700 dark:text-emerald-300 truncate">
                  مؤهل
                </p>
                <p className="text-sm font-extrabold text-emerald-800 dark:text-emerald-200 tabular-nums leading-tight">
                  {manualCounts.qualifiedCount}
                </p>
              </div>
              <div className="bg-white dark:bg-[#0D1E35] border border-rose-200/80 dark:border-rose-800/60 rounded-xl px-2 py-1.5 text-center">
                <p className="text-[10px] font-bold text-rose-700 dark:text-rose-300 truncate">
                  غير مؤهل
                </p>
                <p className="text-sm font-extrabold text-rose-800 dark:text-rose-200 tabular-nums leading-tight">
                  {manualCounts.notQualifiedCount}
                </p>
              </div>
            </>
          )}
        </div>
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
              {autoSaveStatus !== 'idle' && autoSaveNote && (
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

              <button
                type="button"
                onClick={() => {
                  void loadBatch(false);
                  void loadYearSnapshot();
                }}
                disabled={loading || saving}
                aria-label="تحديث البيانات"
                className="h-8 w-8 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-[#0B1F3A] dark:text-slate-200 flex items-center justify-center cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
              </button>
            </div>
          </div>

          <div
            className={`grid gap-1.5 ${
              activeEffortKind && canEdit && canPublish
                ? 'grid-cols-2 sm:grid-cols-4'
                : (activeEffortKind && canEdit) || (canEdit && canPublish)
                  ? 'grid-cols-2 sm:grid-cols-3'
                  : 'grid-cols-2'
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

            {canEdit && (
              <button
                type="button"
                disabled={saving || loading || rows.length === 0}
                onClick={() => {
                  const targetIds =
                    dirtyStudentIds.length > 0
                      ? dirtyStudentIds
                      : rowsRef.current.map((r) => r.studentId);
                  void saveManualEntries(targetIds, true);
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

            {canPublish && (
              <button
                type="button"
                disabled={saving || loading || rows.length === 0}
                onClick={() => void handleBatchStatus('published')}
                className="h-8 px-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed truncate"
              >
                <Send className="w-3 h-3 shrink-0" />
                <span className="truncate">نشر للطلبة</span>
              </button>
            )}

            <ActionMenu
              label="المزيد"
              icon={SlidersHorizontal}
              variant="secondary"
              size="sm"
              className="w-full [&>button]:w-full [&>button]:min-h-[32px] [&>button]:h-8 [&>button]:justify-center [&>button]:text-[11px] [&>button>svg]:w-3 [&>button>svg]:h-3"
              disabled={saving}
              items={[
                {
                  id: 'manual-toggle-table',
                  label: showStudentsTable ? 'إخفاء جدول الطلبة' : `عرض جدول الطلبة (${rows.length})`,
                  icon: showStudentsTable ? EyeOff : Eye,
                  onClick: () => setShowStudentsTable((v) => !v),
                },
                ...(!isTeacher && !selectedClassObj?.isMinisterial
                  ? [
                      {
                        id: 'view-exemption-register',
                        label: `كشف المعفيين (فردي / عام)${exemptionRegister.totalExemptStudents > 0 ? ` (${exemptionRegister.totalExemptStudents})` : ''}`,
                        description: 'استبيان الأسماء والمواد المعفاة والإعفاء العام',
                        icon: ShieldCheck,
                        tone: 'emerald' as const,
                        disabled: !classId,
                        dividerBefore: true,
                        onClick: () => {
                          setShowExemptionRegisterModal(true);
                          void loadYearSnapshot();
                        },
                      },
                    ]
                  : []),
                ...(activeEffortKind === 'annual' && !isTeacher
                  ? selectedClassObj?.isMinisterial
                    ? [
                        {
                          id: 'export-qual-register',
                          label: 'تصدير سجل التأهيل الوزاري (Excel)',
                          icon: Award,
                          tone: 'amber' as const,
                          disabled: !classId || downloadingTemplate,
                          dividerBefore: true,
                          onClick: () => void handleExportQualificationRegister(),
                        },
                      ]
                    : [
                        {
                          id: 'export-exempt-register',
                          label: 'تصدير سجل الإعفاءات (Excel)',
                          icon: ShieldCheck,
                          tone: 'emerald' as const,
                          disabled: !classId || downloadingTemplate,
                          onClick: () => void handleExportExemptionsRegister(),
                        },
                      ]
                  : []),
                ...(canPublish && !isTeacher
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
                ...(canPublish
                  ? [
                      {
                        id: 'manual-withdraw',
                        label: 'سحب نشر هذه المادة',
                        description: 'إخفاء النتائج مؤقتاً للمراجعة',
                        icon: EyeOff,
                        disabled: rows.length === 0,
                        tone: 'amber' as const,
                        onClick: () => void handleBatchStatus('withdrawn'),
                      },
                    ]
                  : []),
                ...(!isTeacher
                  ? [
                      {
                        id: 'manual-audit-overrides',
                        label: 'سجل التجاوزات التدقيقي',
                        description: 'عرض كل التحذيرات التي تم تجاوزها وأسبابها',
                        icon: History,
                        dividerBefore: true,
                        onClick: () => setShowAuditModal(true),
                      },
                    ]
                  : []),
              ]}
            />
          </div>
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
                        <td className="px-3 py-2 text-center text-base font-extrabold tabular-nums">
                          {r.normalized?.score ?? r.raw['الدرجة'] ?? '—'}
                        </td>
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

      {entryMode === 'manual' && showStudentsTable && (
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
              {/* Compact Mobile Table — unified with TeacherGradesWorkspace & supports effort/exempt/qualified columns */}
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
                          <th className="py-2 px-1 w-14 text-center">
                            {selectedClassObj?.isMinisterial ? 'التأهل' : 'المعفو'}
                          </th>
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
                      const annualOutcome = activeEffortKind === 'annual' ? annualOutcomeByStudentId[r.studentId] : undefined;
                      const cmp = !activeEffortKind ? consistencyByStudentId[r.studentId] : undefined;
                      const hasWarning = Boolean(
                        effortEval?.warning || (cmp && !cmp.isConsistent)
                      );
                      const hasMissingAlert = Boolean(effortEval?.sources.some((s) => s.missingAlert));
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
                            {!effortEval?.warning && cmp && !cmp.isConsistent && (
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
                                      : 'text-slate-700 dark:text-slate-200'
                                }`}
                              >
                                {src.score !== null ? src.score : src.missingAlert ? 'ناقص' : '—'}
                              </td>
                            ))}
                          <td className="py-1.5 px-1 text-center">
                            <input
                              aria-label={`درجة الطالب ${r.fullName}`}
                              type="text"
                              inputMode="decimal"
                              dir="ltr"
                              placeholder={
                                effortEval?.computedScore !== null && effortEval?.computedScore !== undefined
                                  ? String(effortEval.computedScore)
                                  : ''
                              }
                              disabled={!canEdit}
                              value={r.score}
                              onChange={(e) => updateRow(r.studentId, { score: e.target.value })}
                              className={`w-11 h-8 px-1 text-center text-xs font-extrabold rounded-lg border tabular-nums bg-white dark:bg-slate-900 placeholder:font-semibold placeholder:text-slate-400/90 dark:placeholder:text-slate-500 ${
                                !check.valid
                                  ? 'border-rose-500 text-rose-700'
                                  : hasWarning
                                    ? 'border-amber-500 text-amber-900 dark:text-amber-200'
                                    : 'border-slate-300 dark:border-slate-700 focus:border-[#1E4E8C]'
                              }`}
                            />
                          </td>
                          {activeEffortKind === 'annual' && (
                            <td className="py-1.5 px-1 text-center">
                              {annualOutcome?.kind === 'exempt_general' || annualOutcome?.kind === 'exempt_individual' ? (
                                <span
                                  title={annualOutcome.detail || 'معفو'}
                                  className="inline-flex items-center justify-center px-1.5 py-0.5 rounded-md border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/45 text-emerald-800 dark:text-emerald-200 text-[10px] font-extrabold whitespace-nowrap"
                                >
                                  معفو
                                </span>
                              ) : annualOutcome?.kind === 'qualified' ? (
                                <span
                                  title={annualOutcome.detail || 'مؤهل'}
                                  className="inline-flex items-center justify-center px-1.5 py-0.5 rounded-md border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/45 text-emerald-800 dark:text-emerald-200 text-[10px] font-extrabold whitespace-nowrap"
                                >
                                  مؤهل
                                </span>
                              ) : annualOutcome?.kind === 'not_qualified' ? (
                                <span
                                  title={annualOutcome.detail || 'غير مؤهل'}
                                  className="inline-flex items-center justify-center px-1.5 py-0.5 rounded-md border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/45 text-rose-800 dark:text-rose-200 text-[10px] font-extrabold whitespace-nowrap"
                                >
                                  غير مؤهل
                                </span>
                              ) : (
                                <span className="text-[10.5px] font-bold tabular-nums text-slate-600 dark:text-slate-300">
                                  {annualOutcome?.label || '—'}
                                </span>
                              )}
                            </td>
                          )}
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
                          <th className="py-2 px-2 w-28 text-center">
                            {selectedClassObj?.isMinisterial ? 'التأهل الوزاري' : 'السعي المعفو'}
                          </th>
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
                      const annualOutcome = activeEffortKind === 'annual' ? annualOutcomeByStudentId[r.studentId] : undefined;
                      const cmp = !activeEffortKind ? consistencyByStudentId[r.studentId] : undefined;
                      const hasWarning = Boolean(
                        effortEval?.warning || (cmp && !cmp.isConsistent)
                      );
                      const hasMissingAlert = Boolean(effortEval?.sources.some((s) => s.missingAlert));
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
                            {!effortEval?.warning && cmp && !cmp.isConsistent && (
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
                                      : 'text-slate-700 dark:text-slate-200'
                                }`}
                              >
                                {src.score !== null ? src.score : src.missingAlert ? 'غير متوفر' : '—'}
                              </td>
                            ))}
                          <td className="py-1.5 px-2 text-center">
                            <input
                              ref={(el) => {
                                scoreInputRefs.current[idx] = el;
                              }}
                              aria-label={`درجة الطالب ${r.fullName}`}
                              type="text"
                              inputMode="decimal"
                              dir="ltr"
                              placeholder={
                                effortEval
                                  ? effortEval.computedScore !== null
                                    ? String(effortEval.computedScore)
                                    : ''
                                  : '—'
                              }
                              disabled={!canEdit}
                              value={r.score}
                              onKeyDown={(e) => handleScoreKeyDown(e, idx)}
                              onChange={(e) => updateRow(r.studentId, { score: e.target.value })}
                              className={`w-20 h-8 px-1.5 text-center text-xs font-extrabold rounded-lg border tabular-nums bg-white dark:bg-slate-900 placeholder:font-semibold placeholder:text-slate-400/90 dark:placeholder:text-slate-500 ${
                                !check.valid
                                  ? 'border-rose-500 text-rose-700'
                                  : hasWarning
                                    ? 'border-amber-500 text-amber-900 dark:text-amber-200'
                                    : 'border-slate-300 dark:border-slate-700 focus:border-[#1E4E8C]'
                              }`}
                            />
                          </td>
                          {activeEffortKind === 'annual' && (
                            <td className="py-1.5 px-2 text-center">
                              {annualOutcome?.kind === 'exempt_general' || annualOutcome?.kind === 'exempt_individual' ? (
                                <div className="inline-flex flex-col items-center gap-0.5">
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/45 text-emerald-800 dark:text-emerald-200 text-[11px] font-extrabold whitespace-nowrap">
                                    <ShieldCheck className="w-3 h-3 shrink-0" />
                                    <span>معفو</span>
                                  </span>
                                  {annualOutcome.detail && (
                                    <span className="text-[9.5px] font-semibold text-emerald-700 dark:text-emerald-300">
                                      {annualOutcome.detail}
                                    </span>
                                  )}
                                </div>
                              ) : annualOutcome?.kind === 'qualified' ? (
                                <div className="inline-flex flex-col items-center gap-0.5">
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/45 text-emerald-800 dark:text-emerald-200 text-[11px] font-extrabold whitespace-nowrap">
                                    <CheckCircle2 className="w-3 h-3 shrink-0" />
                                    <span>مؤهل</span>
                                  </span>
                                  {annualOutcome.detail && (
                                    <span className="text-[9.5px] font-semibold text-slate-500 dark:text-slate-400">
                                      {annualOutcome.detail}
                                    </span>
                                  )}
                                </div>
                              ) : annualOutcome?.kind === 'not_qualified' ? (
                                <div className="inline-flex flex-col items-center gap-0.5">
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/45 text-rose-800 dark:text-rose-200 text-[11px] font-extrabold whitespace-nowrap">
                                    <AlertCircle className="w-3 h-3 shrink-0" />
                                    <span>غير مؤهل</span>
                                  </span>
                                  {annualOutcome.detail && (
                                    <span className="text-[9.5px] font-semibold text-slate-500 dark:text-slate-400">
                                      {annualOutcome.detail}
                                    </span>
                                  )}
                                </div>
                              ) : (
                                <span className="text-xs font-extrabold tabular-nums text-[#0B1F3A] dark:text-slate-200">
                                  {annualOutcome?.label || '—'}
                                </span>
                              )}
                            </td>
                          )}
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
                        exemptAutoState === 'saving' || exemptDirty
                          ? 'bg-amber-50 border-amber-200 text-amber-900'
                          : exemptAutoState === 'saved'
                            ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                            : 'bg-slate-50 border-slate-200 text-slate-700'
                      }`}
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>
                        {exemptAutoState === 'saving' || exemptDirty
                          ? 'جاري الحفظ تلقائياً...'
                          : exemptAutoState === 'saved'
                            ? 'تم حفظ المسودة تلقائياً'
                            : 'حفظ تلقائي للمسودات'}
                      </span>
                    </span>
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
                                  className={`inline-block px-2 py-0.5 rounded border text-sm font-extrabold ${
                                    row.annualAverage >= exemptRules.generalMinAvg
                                      ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                                      : 'bg-slate-100 border-slate-200 text-slate-800'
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
                                  : effortVal >= exemptRules.individualMin
                                    ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                                    : effortVal >= exemptRules.minSubject
                                      ? 'bg-sky-50 border-sky-200 text-sky-900'
                                      : 'bg-slate-100 border-slate-200 text-slate-700';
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
                    qualAutoState === 'saving' || qualDirty
                      ? 'bg-amber-50 border-amber-200 text-amber-900'
                      : qualAutoState === 'saved'
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                        : 'bg-slate-50 border-slate-200 text-slate-700'
                  }`}
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>
                    {qualAutoState === 'saving' || qualDirty
                      ? 'جاري الحفظ تلقائياً...'
                      : qualAutoState === 'saved'
                        ? 'تم حفظ المسودة تلقائياً'
                        : 'حفظ تلقائي للمسودات'}
                  </span>
                </span>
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
                                ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                                : 'bg-red-50 border-red-300 text-red-800';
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

      {/* Read-only Principal Exemption Register Modal (Individual & General) */}
      {showExemptionRegisterModal && !isTeacher && !selectedClassObj?.isMinisterial && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="كشف الطلبة المعفيين (فردي وعام)"
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-[1px] flex items-center justify-center p-2 sm:p-4"
          onClick={() => setShowExemptionRegisterModal(false)}
        >
          <div
            className="w-full max-w-6xl max-h-[90vh] bg-white dark:bg-[#0D1E35] border border-slate-200 dark:border-slate-700 rounded-2xl shadow-2xl flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="bg-[#0B1F3A] text-white px-3.5 py-2.5 flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <span className="w-7 h-7 rounded-lg bg-emerald-500/20 border border-emerald-400/30 flex items-center justify-center shrink-0">
                  <ShieldCheck className="w-4 h-4 text-emerald-300" />
                </span>
                <div className="min-w-0">
                  <h3 className="font-display text-xs sm:text-sm font-extrabold truncate m-0">
                    كشف الطلبة المعفيين (إعفاء فردي وعام)
                  </h3>
                  <p className="text-[10.5px] text-slate-300 truncate m-0">
                    {selectedClassObj?.name || 'الصف'}
                    {' · '}
                    {effectiveSectionId === 'all'
                      ? 'جميع الشعب'
                      : `شعبة ${filteredSections.find((s) => String(s.id) === effectiveSectionId)?.name || ''}`}
                    {' · '}
                    العام ≥{activeExemptionRules.generalMinAvg} (أدنى مادة {activeExemptionRules.minSubject})
                    {' · '}
                    الفردي ≥{activeExemptionRules.individualMin}
                  </p>
                </div>
              </div>
              <button
                type="button"
                aria-label="إغلاق الكشف"
                onClick={() => setShowExemptionRegisterModal(false)}
                className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 text-white flex items-center justify-center cursor-pointer shrink-0 transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Summary & Actions Bar */}
            <div className="no-print px-3.5 py-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/50 flex flex-wrap items-center justify-between gap-2 shrink-0">
              <div className="flex flex-wrap items-center gap-2 text-[11px]">
                <span className="px-2 py-0.5 rounded-md bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-bold text-[#0B1F3A] dark:text-slate-100 tabular-nums">
                  إجمالي المعفيين: {exemptionRegister.totalExemptStudents}
                </span>
                <span className="px-2 py-0.5 rounded-md bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 font-bold text-emerald-800 dark:text-emerald-200 tabular-nums">
                  إعفاء عام: {exemptionRegister.generalExemptCount}
                </span>
                <span className="px-2 py-0.5 rounded-md bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800 font-bold text-[#1E4E8C] dark:text-blue-200 tabular-nums">
                  إعفاء فردي فقط: {exemptionRegister.individualOnlyCount}
                </span>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void loadYearSnapshot()}
                  className="h-7 px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 text-[#0B1F3A] dark:text-slate-200 text-[10.5px] font-bold inline-flex items-center gap-1 cursor-pointer"
                >
                  <RefreshCw className="w-3 h-3" />
                  <span>تحديث</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleExportExemptionsRegister()}
                  disabled={downloadingTemplate}
                  className="h-7 px-2.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-[10.5px] font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                >
                  <Download className="w-3 h-3" />
                  <span>تصدير Excel</span>
                </button>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="h-7 px-2.5 rounded-lg bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white text-[10.5px] font-bold inline-flex items-center gap-1 cursor-pointer"
                >
                  <Printer className="w-3 h-3 text-[#E3B946]" />
                  <span>طباعة</span>
                </button>
              </div>
            </div>

            {/* Table Content */}
            <div className="flex-1 overflow-auto p-3">
              {exemptionRegister.rows.length === 0 ? (
                <div className="py-12 text-center space-y-2">
                  <ShieldCheck className="w-8 h-8 text-slate-300 dark:text-slate-600 mx-auto" />
                  <p className="text-xs font-bold text-slate-600 dark:text-slate-300">
                    لا يوجد طلبة حاصلون على إعفاء فردي أو عام في هذا الصف والشعبة حتى الآن.
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    يعتمد هذا الكشف للعرض والاستبيان على درجات «السعي السنوي» المرصودة وفق الضوابط المعتمدة.
                  </p>
                </div>
              ) : (
                <div className="border border-slate-200 dark:border-slate-700 rounded-xl overflow-x-auto">
                  <table className="w-full text-right border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-100 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-700 text-[11px] font-extrabold text-[#0B1F3A] dark:text-slate-200">
                        <th className="py-2 px-2 w-9 text-center border-l border-slate-200/80 dark:border-slate-700/80">
                          #
                        </th>
                        <th className="py-2 px-2.5 min-w-[170px] sticky right-0 z-10 bg-slate-100 dark:bg-slate-900 border-l border-slate-200/80 dark:border-slate-700/80">
                          اسم الطالب
                        </th>
                        {classSubjectsForEval.map((sub) => (
                          <th
                            key={sub.id}
                            className="py-2 px-2 text-center whitespace-nowrap border-l border-slate-200/80 dark:border-slate-700/80"
                          >
                            {sub.name}
                          </th>
                        ))}
                        <th className="py-2 px-2.5 text-center whitespace-nowrap bg-emerald-50/90 dark:bg-emerald-950/50 text-emerald-900 dark:text-emerald-200 min-w-[96px]">
                          الإعفاء العام
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {exemptionRegister.rows.map((row, idx) => (
                        <tr
                          key={row.studentId}
                          className={
                            row.isGeneralExempt
                              ? 'bg-emerald-50/35 dark:bg-emerald-950/15 hover:bg-emerald-50/60 dark:hover:bg-emerald-950/25'
                              : 'bg-white dark:bg-[#0D1E35] hover:bg-slate-50/80 dark:hover:bg-slate-800/30'
                          }
                        >
                          <td className="py-1.5 px-2 text-center font-mono text-[10.5px] text-slate-400 border-l border-slate-100 dark:border-slate-800">
                            {idx + 1}
                          </td>
                          <td
                            className={`py-1.5 px-2.5 font-bold text-xs text-[#0B1F3A] dark:text-slate-100 sticky right-0 z-10 border-l border-slate-100 dark:border-slate-800 ${
                              row.isGeneralExempt
                                ? 'bg-emerald-50/90 dark:bg-[#0f2629]'
                                : 'bg-white dark:bg-[#0D1E35]'
                            }`}
                          >
                            <span className="block whitespace-nowrap">{row.fullName}</span>
                            {effectiveSectionId === 'all' && row.sectionName && (
                              <span className="block text-[9.5px] font-medium text-slate-500 dark:text-slate-400 leading-tight">
                                شعبة {row.sectionName}
                              </span>
                            )}
                          </td>
                          {classSubjectsForEval.map((sub) => {
                            const cellVal = row.subjectCellById[sub.id];
                            return (
                              <td
                                key={sub.id}
                                className="py-1.5 px-2 text-center border-l border-slate-100 dark:border-slate-800"
                              >
                                {cellVal === 'معفى' ? (
                                  <span className="inline-flex items-center justify-center px-2 py-0.5 rounded-md border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-200 text-[10.5px] font-extrabold whitespace-nowrap">
                                    معفى
                                  </span>
                                ) : null}
                              </td>
                            );
                          })}
                          <td className="py-1.5 px-2 text-center bg-emerald-50/25 dark:bg-emerald-950/10">
                            {row.generalExemptionLabel === 'إعفاء عام' ? (
                              <span className="inline-flex items-center justify-center gap-1 px-2 py-0.5 rounded-md border border-emerald-300 dark:border-emerald-700 bg-emerald-100/90 dark:bg-emerald-900/60 text-emerald-900 dark:text-emerald-100 text-[10.5px] font-extrabold whitespace-nowrap">
                                <CheckCircle2 className="w-3 h-3 shrink-0" />
                                <span>إعفاء عام</span>
                              </span>
                            ) : null}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Footer */}
            <div className="no-print px-3.5 py-2 border-t border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/40 flex items-center justify-between gap-2 text-[10.5px] text-slate-500 dark:text-slate-400 shrink-0">
              <span>كشف للعرض والاستبيان فقط — لا يعدّل أي درجة أو قرار محفوظ.</span>
              <button
                type="button"
                onClick={() => setShowExemptionRegisterModal(false)}
                className="h-7 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 text-[#0B1F3A] dark:text-slate-100 text-[11px] font-bold cursor-pointer"
              >
                إغلاق
              </button>
            </div>
          </div>
        </div>
      )}

      <ValidationOverrideAuditModal
        isOpen={showAuditModal}
        onClose={() => setShowAuditModal(false)}
        selectedYearId={selectedYearId}
        filterEntityType="grade"
      />
    </div>
  );
}
