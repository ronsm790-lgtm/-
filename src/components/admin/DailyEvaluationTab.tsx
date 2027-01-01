import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  CheckCircle2,
  ClipboardCheck,
  Eye,
  History,
  Lock,
  MessageSquareText,
  Plus,
  RefreshCw,
  Settings2,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import type {
  AdminUser,
  DailyEvalColorTone,
  DailyEvalFormulaConfig,
  DailyEvalGeneralCriterion,
  DailyEvalMonth,
  DailyEvalSemester,
  DailyEvalVerbalLevel,
  DailyEvaluationAuditLog,
  DailyEvaluationSheet,
  DailyStudentComputedMetrics,
  DailyStudentEvaluationEntry,
  SchoolClass,
  Section,
  Student,
  Subject,
} from '../../types/school.ts';
import {
  buildLocalDraftKey,
  clearLocalDraftEntries,
  clearLocalDraftKey,
  diffModifiedDailyEvalEntries,
  flushLocalDraftSnapshot,
  readLocalDraftMap,
  rehydrateLocalDraftMapFromIndexedDB,
  writeLocalDraftBatch,
  writeLocalDraftEntry,
} from '../../lib/silentLocalDrafts.ts';
import { useUnsavedDraftProtection } from '../../lib/useUnsavedDraftProtection.ts';
import {
  DAILY_EVAL_AUDIT_ACTION_LABELS,
  DAILY_EVAL_MONTH_LABELS,
  DAILY_EVAL_SEMESTER_LABELS,
  DAILY_EVAL_STATUS_LABELS,
  DEFAULT_DAILY_EVAL_CRITERIA,
  DEFAULT_DAILY_EVAL_FORMULA,
  DEFAULT_DAILY_EVAL_SCALE,
  canAdminAuditDailyEval,
  canTeacherManageDailyEval,
  evaluateSheetEvalCompleteness,
  isTeacherAuthorizedForDailyEvalScope,
  normalizeFormulaConfig,
  normalizeGeneralCriteria,
  normalizeScaleLevels,
} from '../../lib/dailyEvaluationRules.ts';
import {
  addPrepColumnToSheet,
  approveAndPublishDailyEvalSheet,
  buildRosterEntriesForSheet,
  createDailyEvaluationSheet,
  getTeacherDailyEvalSettings,
  removePrepColumnFromSheet,
  saveDailyEvalSheetEntries,
  saveTeacherDailyEvalSettings,
  subscribeToStaffDailyEvaluations,
  syncStaffDailyEvaluations,
  updateActiveSheetRubricSnapshot,
} from '../../lib/dailyEvaluationService.ts';
import {
  EvaluationMatrixTable,
  SheetViewControlsBar,
  StudentEvaluationDetailModal,
  type DailyEvalMatrixScale,
} from './DailyEvaluationWorkspace.tsx';
import { TeacherDailyEvalPanel } from './TeacherDailyEvalPanel.tsx';
import { PendingDraftBanner } from './PendingDraftBanner.tsx';

interface DailyEvaluationTabProps {
  currentAdmin: AdminUser;
  classes: SchoolClass[];
  sections: Section[];
  subjects: Subject[];
  students: Student[];
  selectedYearId: number | null;
  selectedYearLabel?: string;
  readOnly?: boolean;
}

const TONE_OPTIONS: Array<{ value: DailyEvalColorTone; label: string }> = [
  { value: 'rose', label: 'أحمر' },
  { value: 'amber', label: 'كهرماني' },
  { value: 'slate', label: 'رمادي' },
  { value: 'sky', label: 'سماوي' },
  { value: 'blue', label: 'أزرق' },
  { value: 'emerald', label: 'أخضر' },
];

const STATUS_BADGE_CLASSES: Record<DailyEvaluationSheet['status'], string> = {
  draft: 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-200 dark:border-amber-800',
  approved: 'bg-sky-50 text-sky-800 border-sky-200 dark:bg-sky-950/40 dark:text-sky-200 dark:border-sky-800',
  published: 'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-200 dark:border-emerald-800',
};

function formatDateTimeAr(iso?: string | null): string {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleString('ar-IQ', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return String(iso);
  }
}

export function DailyEvaluationTab({
  currentAdmin,
  classes,
  sections,
  subjects,
  students,
  selectedYearId,
  selectedYearLabel,
  readOnly = false,
}: DailyEvaluationTabProps) {
  const isTeacher = canTeacherManageDailyEval(currentAdmin);
  const isTeacherReadOnly = isTeacher && Boolean(readOnly);
  const isAdminViewer = canAdminAuditDailyEval(currentAdmin);

  const [sheets, setSheets] = useState<DailyEvaluationSheet[]>([]);
  const [entries, setEntries] = useState<DailyStudentEvaluationEntry[]>([]);
  const [auditLogs, setAuditLogs] = useState<DailyEvaluationAuditLog[]>([]);
  const [syncing, setSyncing] = useState(false);

  // Scoped Teacher Selectors
  const teacherAssignments = useMemo(
    () => (isTeacher ? currentAdmin.assignments ?? [] : []),
    [isTeacher, currentAdmin.assignments]
  );

  const yearClasses = useMemo(() => classes, [classes]);

  const yearSections = useMemo(
    () =>
      sections.filter((s) => !selectedYearId || s.academicYearId === selectedYearId),
    [sections, selectedYearId]
  );

  const yearSubjects = useMemo(
    () =>
      subjects.filter(
        (sub) =>
          sub.isActive && (!selectedYearId || sub.academicYearId === selectedYearId)
      ),
    [subjects, selectedYearId]
  );

  const availableSubjects = useMemo(() => {
    if (!isTeacher) return yearSubjects;
    const assignedSubjectIds = new Set(teacherAssignments.map((a) => a.subjectId));
    return yearSubjects.filter((s) => assignedSubjectIds.has(s.id));
  }, [isTeacher, yearSubjects, teacherAssignments]);

  const [selectedSubjectId, setSelectedSubjectId] = useState<number>(0);
  const [selectedClassId, setSelectedClassId] = useState<number>(0);
  const [selectedSectionId, setSelectedSectionId] = useState<number>(0);
  const [selectedSemester, setSelectedSemester] = useState<DailyEvalSemester>('sem1');
  const [selectedMonth, setSelectedMonth] = useState<DailyEvalMonth>('m1');

  // Admin Oversight Extra Filters
  const [adminTeacherFilter, setAdminTeacherFilter] = useState<string>('all');
  const [adminStatusFilter, setAdminStatusFilter] = useState<string>('all');
  const [adminSemesterFilter, setAdminSemesterFilter] = useState<DailyEvalSemester | 'all'>('all');
  const [adminMonthFilter, setAdminMonthFilter] = useState<DailyEvalMonth | 'all'>('all');
  const [adminSelectedSheetId, setAdminSelectedSheetId] = useState<string | null>(null);

  // Teacher workspace state
  const [initialTopic, setInitialTopic] = useState('');
  const [newPrepTopic, setNewPrepTopic] = useState('');
  const [showAddPrepInput, setShowAddPrepInput] = useState(false);
  const [draftEntries, setDraftEntries] = useState<DailyStudentEvaluationEntry[]>([]);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [evalRestoredDraft, setEvalRestoredDraft] = useState(false);
  const [autoSaveState, setAutoSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const savedEntriesSnapshotRef = useRef<Record<string, DailyStudentEvaluationEntry>>({});
  const [snapshotVersion, setSnapshotVersion] = useState(0);
  const [busyAction, setBusyAction] = useState(false);
  const [bannerMsg, setBannerMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Display & Rapid Entry Controls
  const [matrixScale, setMatrixScale] = useState<DailyEvalMatrixScale>('fit');
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [studentSearchQuery, setStudentSearchQuery] = useState('');
  const [selectedPrepId, setSelectedPrepId] = useState<string>('');

  // Modals / Drawers
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [showAuditModal, setShowAuditModal] = useState(false);
  const [noteModalStudent, setNoteModalStudent] = useState<DailyStudentEvaluationEntry | null>(null);
  const [noteDraftText, setNoteDraftText] = useState('');
  const [noteDraftVisible, setNoteDraftVisible] = useState(true);
  const [detailModalData, setDetailModalData] = useState<{
    sheet: DailyEvaluationSheet;
    entry: DailyStudentEvaluationEntry;
    metrics: DailyStudentComputedMetrics;
  } | null>(null);

  // Teacher settings draft inside modal
  const [settingsScale, setSettingsScale] = useState<DailyEvalVerbalLevel[]>(
    DEFAULT_DAILY_EVAL_SCALE
  );
  const [settingsCriteria, setSettingsCriteria] = useState<DailyEvalGeneralCriterion[]>(
    DEFAULT_DAILY_EVAL_CRITERIA
  );
  const [settingsFormula, setSettingsFormula] = useState<DailyEvalFormulaConfig>(
    DEFAULT_DAILY_EVAL_FORMULA
  );

  // Subscribe to synced daily evaluations
  useEffect(() => {
    const unsub = subscribeToStaffDailyEvaluations({
      admin: currentAdmin,
      onData: (data) => {
        setSheets(data.sheets);
        setEntries(data.entries);
        setAuditLogs(data.auditLogs);
      },
    });
    return () => unsub();
  }, [currentAdmin]);

  // Load teacher default rubric settings
  useEffect(() => {
    if (!isTeacher) return;
    let active = true;
    void getTeacherDailyEvalSettings(currentAdmin.username).then((cfg) => {
      if (!active) return;
      setSettingsScale(cfg.scaleLevels);
      setSettingsCriteria(cfg.criteria);
      setSettingsFormula(cfg.formula);
    });
    return () => {
      active = false;
    };
  }, [isTeacher, currentAdmin.username]);

  // Auto-select scoped subject for teacher
  useEffect(() => {
    if (!isTeacher) return;
    if (availableSubjects.length === 0) {
      setSelectedSubjectId(0);
      return;
    }
    if (!availableSubjects.some((s) => s.id === selectedSubjectId)) {
      setSelectedSubjectId(availableSubjects[0].id);
    }
  }, [isTeacher, availableSubjects, selectedSubjectId]);

  const availableClassesForSubject = useMemo(() => {
    if (!isTeacher) return yearClasses;
    const assignedClassIds = new Set(
      teacherAssignments
        .filter((a) => !selectedSubjectId || a.subjectId === selectedSubjectId)
        .map((a) => a.classId)
    );
    return yearClasses.filter((c) => assignedClassIds.has(c.id));
  }, [isTeacher, yearClasses, teacherAssignments, selectedSubjectId]);

  useEffect(() => {
    if (!isTeacher) return;
    if (availableClassesForSubject.length === 0) {
      setSelectedClassId(0);
      return;
    }
    if (!availableClassesForSubject.some((c) => c.id === selectedClassId)) {
      setSelectedClassId(availableClassesForSubject[0].id);
    }
  }, [isTeacher, availableClassesForSubject, selectedClassId]);

  const availableSectionsForScope = useMemo(() => {
    const classSections = yearSections.filter((s) => s.classId === selectedClassId);
    if (!isTeacher) return classSections;
    const matching = teacherAssignments.filter(
      (a) =>
        a.classId === selectedClassId &&
        (!selectedSubjectId || a.subjectId === selectedSubjectId)
    );
    if (matching.some((a) => a.sectionId === null)) return classSections;
    const allowedIds = new Set(
      matching.map((a) => a.sectionId).filter((id): id is number => id !== null)
    );
    return classSections.filter((s) => allowedIds.has(s.id));
  }, [isTeacher, yearSections, selectedClassId, selectedSubjectId, teacherAssignments]);

  useEffect(() => {
    if (!isTeacher) return;
    if (availableSectionsForScope.length === 0) {
      setSelectedSectionId(0);
      return;
    }
    if (!availableSectionsForScope.some((s) => s.id === selectedSectionId)) {
      setSelectedSectionId(availableSectionsForScope[0].id);
    }
  }, [isTeacher, availableSectionsForScope, selectedSectionId]);

  const effectiveYearId = useMemo(() => {
    if (selectedYearId) return selectedYearId;
    return yearSections[0]?.academicYearId ?? yearSubjects[0]?.academicYearId ?? 1;
  }, [selectedYearId, yearSections, yearSubjects]);

  // Active sheet matching teacher selection
  const activeTeacherSheet = useMemo(() => {
    if (!isTeacher || !selectedSubjectId || !selectedClassId || !selectedSectionId) {
      return null;
    }
    return (
      sheets.find(
        (s) =>
          s.academicYearId === effectiveYearId &&
          s.classId === selectedClassId &&
          s.sectionId === selectedSectionId &&
          s.subjectId === selectedSubjectId &&
          s.semester === selectedSemester &&
          s.month === selectedMonth &&
          s.teacherUsername === currentAdmin.username
      ) ?? null
    );
  }, [
    isTeacher,
    sheets,
    effectiveYearId,
    selectedClassId,
    selectedSectionId,
    selectedSubjectId,
    selectedSemester,
    selectedMonth,
    currentAdmin.username,
  ]);

  // Active sheet for either Teacher or Admin
  const activeSheet: DailyEvaluationSheet | null = isTeacher
    ? activeTeacherSheet
    : sheets.find((s) => s.id === adminSelectedSheetId) ?? null;

  const lastHydratedSheetRef = useRef<string | null>(null);

  // Build roster draft rows when switching activeSheet or receiving clean external updates
  // (never clobber in-progress teacher edits if students/entries arrays refresh in background)
  useEffect(() => {
    if (!activeSheet) {
      lastHydratedSheetRef.current = null;
      savedEntriesSnapshotRef.current = {};
      setSnapshotVersion((v) => v + 1);
      setDraftEntries([]);
      setHasUnsavedChanges(false);
      setEvalRestoredDraft(false);
      setIsFullscreen(false);
      return;
    }

    const prevSheetId = lastHydratedSheetRef.current;
    const sheetChanged = prevSheetId !== activeSheet.id;
    if (!sheetChanged && hasUnsavedChanges) {
      return;
    }

    const built = buildRosterEntriesForSheet({
      sheet: activeSheet,
      students,
      existingEntries: entries,
      actorUsername: currentAdmin.username,
    });
    const savedSnap: Record<string, DailyStudentEvaluationEntry> = {};
    for (const row of built) {
      savedSnap[row.studentNationalId] = row;
    }
    savedEntriesSnapshotRef.current = savedSnap;
    setSnapshotVersion((v) => v + 1);

    const draftKey = buildLocalDraftKey({
      kind: 'daily_eval',
      owner: currentAdmin.username,
      yearId: activeSheet.academicYearId,
      classId: activeSheet.classId,
      sectionId: activeSheet.sectionId,
      subjectId: activeSheet.subjectId,
      extra: activeSheet.id,
    });
    const applyStoredMap = (
      sourceMap: Record<string, { value: Partial<DailyStudentEvaluationEntry> }>
    ) => {
      let restoredAny = false;
      const merged = built.map((row) => {
        const saved = sourceMap[row.studentNationalId]?.value;
        if (!saved) return row;
        restoredAny = true;
        return {
          ...row,
          ...saved,
          prepRatings: saved.prepRatings
            ? { ...row.prepRatings, ...saved.prepRatings }
            : row.prepRatings,
          generalRatings: saved.generalRatings
            ? { ...row.generalRatings, ...saved.generalRatings }
            : row.generalRatings,
          directGeneralScore:
            saved.directGeneralScore !== undefined
              ? saved.directGeneralScore
              : row.directGeneralScore ?? null,
          directGeneralLevelId:
            saved.directGeneralLevelId !== undefined
              ? saved.directGeneralLevelId
              : row.directGeneralLevelId ?? null,
          manualOverallScore:
            saved.manualOverallScore !== undefined
              ? saved.manualOverallScore
              : row.manualOverallScore ?? null,
          manualOverallLevelId:
            saved.manualOverallLevelId !== undefined
              ? saved.manualOverallLevelId
              : row.manualOverallLevelId ?? null,
        };
      });
      return { merged, restoredAny };
    };

    const storedDrafts = readLocalDraftMap<Partial<DailyStudentEvaluationEntry>>(draftKey);
    const { merged, restoredAny } = applyStoredMap(storedDrafts);
    const initialDirty = diffModifiedDailyEvalEntries(merged, savedSnap).length > 0;
    lastHydratedSheetRef.current = activeSheet.id;
    setDraftEntries(merged);
    if (sheetChanged || restoredAny) {
      setHasUnsavedChanges(initialDirty);
      setEvalRestoredDraft(restoredAny && initialDirty);
    } else {
      setHasUnsavedChanges(false);
      setEvalRestoredDraft(false);
    }

    if (isTeacher && !isTeacherReadOnly) {
      const targetSheetId = activeSheet.id;
      void rehydrateLocalDraftMapFromIndexedDB<Partial<DailyStudentEvaluationEntry>>(draftKey).then(
        (idbMap) => {
          if (
            lastHydratedSheetRef.current !== targetSheetId ||
            Object.keys(idbMap).length === 0
          ) {
            return;
          }
          const rehydrated = applyStoredMap(idbMap);
          if (!rehydrated.restoredAny) return;
          const hasDiff = diffModifiedDailyEvalEntries(rehydrated.merged, savedSnap).length > 0;
          setDraftEntries(rehydrated.merged);
          setHasUnsavedChanges(hasDiff);
          setEvalRestoredDraft(hasDiff);
        }
      );
    }
  }, [activeSheet, entries, students, currentAdmin.username, hasUnsavedChanges, isTeacher, isTeacherReadOnly]);

  // Keep selected prep column valid for teacher's active sheet
  useEffect(() => {
    if (!activeTeacherSheet) {
      setSelectedPrepId('');
      return;
    }
    const cols = activeTeacherSheet.prepColumns;
    if (cols.length > 0 && !cols.some((c) => c.id === selectedPrepId)) {
      setSelectedPrepId(cols[cols.length - 1].id);
    }
  }, [activeTeacherSheet, selectedPrepId]);

  // Escape exits fullscreen workspace when no higher modal is open
  useEffect(() => {
    if (!isFullscreen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.key === 'Escape' &&
        !showSettingsModal &&
        !showAuditModal &&
        !noteModalStudent &&
        !detailModalData
      ) {
        setIsFullscreen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isFullscreen, showSettingsModal, showAuditModal, noteModalStudent, detailModalData]);

  const filteredDraftEntries = useMemo(() => {
    const q = studentSearchQuery.trim().toLowerCase();
    if (!q) return draftEntries;
    return draftEntries.filter(
      (row) =>
        row.studentFullName.toLowerCase().includes(q) ||
        row.studentNationalId.toLowerCase().includes(q)
    );
  }, [draftEntries, studentSearchQuery]);

  const sectionStudentsCount = useMemo(() => {
    if (!selectedClassId || !selectedSectionId) return 0;
    return students.filter(
      (st) =>
        st.academicYearId === effectiveYearId &&
        st.classId === selectedClassId &&
        st.sectionId === selectedSectionId &&
        st.isActive
    ).length;
  }, [students, effectiveYearId, selectedClassId, selectedSectionId]);

  const activeSheetAuditLogs = useMemo(() => {
    const targetId = activeSheet?.id;
    return auditLogs
      .filter((l) => (!targetId ? true : l.evaluationId === targetId))
      .filter((l) => !selectedYearId || l.academicYearId === selectedYearId)
      .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  }, [auditLogs, activeSheet?.id, selectedYearId]);

  // Admin filtered sheets list
  const adminFilteredSheets = useMemo(() => {
    if (!isAdminViewer) return [];
    return sheets
      .filter((s) => !selectedYearId || s.academicYearId === selectedYearId)
      .filter((s) => !selectedSubjectId || s.subjectId === selectedSubjectId)
      .filter((s) => !selectedClassId || s.classId === selectedClassId)
      .filter((s) => !selectedSectionId || s.sectionId === selectedSectionId)
      .filter((s) => adminTeacherFilter === 'all' || s.teacherUsername === adminTeacherFilter)
      .filter((s) => adminStatusFilter === 'all' || s.status === adminStatusFilter)
      .filter((s) => adminSemesterFilter === 'all' || s.semester === adminSemesterFilter)
      .filter((s) => adminMonthFilter === 'all' || s.month === adminMonthFilter)
      .sort((a, b) => (b.updatedAt || b.createdAt).localeCompare(a.updatedAt || a.createdAt));
  }, [
    isAdminViewer,
    sheets,
    selectedYearId,
    selectedSubjectId,
    selectedClassId,
    selectedSectionId,
    adminTeacherFilter,
    adminStatusFilter,
    adminSemesterFilter,
    adminMonthFilter,
  ]);

  const uniqueTeachersInSheets = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of sheets) {
      if (!selectedYearId || s.academicYearId === selectedYearId) {
        map.set(s.teacherUsername, s.teacherName);
      }
    }
    return Array.from(map.entries()).map(([username, fullName]) => ({
      username,
      fullName,
    }));
  }, [sheets, selectedYearId]);

  const handleRefreshSync = async () => {
    setSyncing(true);
    setBannerMsg(null);
    try {
      const data = await syncStaffDailyEvaluations({ admin: currentAdmin, force: true });
      setSheets(data.sheets);
      setEntries(data.entries);
      setAuditLogs(data.auditLogs);
      setBannerMsg({ type: 'ok', text: 'تم تحديث سجلات التقييم اليومي بنجاح.' });
    } catch (err) {
      setBannerMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'تعذر تحديث سجلات التقييم اليومي.',
      });
    } finally {
      setSyncing(false);
    }
  };

  const handleCreateSheet = async () => {
    const classObj = classes.find((c) => c.id === selectedClassId);
    const sectionObj = sections.find((s) => s.id === selectedSectionId);
    const subjectObj = subjects.find((s) => s.id === selectedSubjectId);
    if (!classObj || !sectionObj || !subjectObj) {
      setBannerMsg({ type: 'err', text: 'يرجى اختيار المادة والصف والشعبة أولاً.' });
      return;
    }
    if (
      !isTeacherAuthorizedForDailyEvalScope(currentAdmin, {
        classId: classObj.id,
        sectionId: sectionObj.id,
        subjectId: subjectObj.id,
      })
    ) {
      setBannerMsg({ type: 'err', text: 'هذه المادة أو الشعبة غير مسندة إليك.' });
      return;
    }

    setBusyAction(true);
    setBannerMsg(null);
    try {
      await createDailyEvaluationSheet({
        admin: currentAdmin,
        academicYearId: effectiveYearId,
        classObj,
        sectionObj,
        subjectObj,
        semester: selectedSemester,
        month: selectedMonth,
        students,
        initialTopic: initialTopic.trim() || undefined,
      });
      setInitialTopic('');
      setBannerMsg({
        type: 'ok',
        text: 'تم إنشاء سجل التقييم اليومي وإضافة عمود «تحضير 1» بنجاح.',
      });
    } catch (err) {
      setBannerMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'تعذر إنشاء التقييم اليومي.',
      });
    } finally {
      setBusyAction(false);
    }
  };

  const handleAddPrepColumn = async () => {
    if (!activeTeacherSheet) return;
    setBusyAction(true);
    setBannerMsg(null);
    try {
      const updated = await addPrepColumnToSheet({
        admin: currentAdmin,
        sheet: activeTeacherSheet,
        topic: newPrepTopic.trim() || undefined,
        entries: draftEntries,
      });
      setNewPrepTopic('');
      setShowAddPrepInput(false);
      const lastCol = updated.prepColumns[updated.prepColumns.length - 1];
      if (lastCol) {
        setSelectedPrepId(lastCol.id);
      }
      setBannerMsg({
        type: 'ok',
        text: `تمت إضافة عمود ${lastCol?.label ?? 'التحضير الجديد'} بتقييم افتراضي «ضعيف» للجميع.`,
      });
    } catch (err) {
      setBannerMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'تعذر إضافة عمود التحضير.',
      });
    } finally {
      setBusyAction(false);
    }
  };

  const handleRemovePrepColumn = async (columnId: string, label: string) => {
    if (!activeTeacherSheet) return;
    if (activeTeacherSheet.prepColumns.length <= 1) {
      setBannerMsg({
        type: 'err',
        text: 'يجب الإبقاء على عمود تحضير واحد على الأقل في الجدول.',
      });
      return;
    }
    setBusyAction(true);
    setBannerMsg(null);
    try {
      await removePrepColumnFromSheet({
        admin: currentAdmin,
        sheet: activeTeacherSheet,
        columnId,
        entries: draftEntries,
      });
      setBannerMsg({
        type: 'ok',
        text: `تم حذف ${label} وإعادة ترقيم الأعمدة تلقائياً.`,
      });
    } catch (err) {
      setBannerMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'تعذر حذف عمود التحضير.',
      });
    } finally {
      setBusyAction(false);
    }
  };

  const getActiveDailyDraftKey = () =>
    activeTeacherSheet
      ? buildLocalDraftKey({
          kind: 'daily_eval',
          owner: currentAdmin.username,
          yearId: activeTeacherSheet.academicYearId,
          classId: activeTeacherSheet.classId,
          sectionId: activeTeacherSheet.sectionId,
          subjectId: activeTeacherSheet.subjectId,
          extra: activeTeacherSheet.id,
        })
      : '';

  const serializeEntryDraftPayload = (
    row: DailyStudentEvaluationEntry
  ): Partial<DailyStudentEvaluationEntry> => ({
    prepRatings: row.prepRatings,
    generalRatings: row.generalRatings,
    directGeneralScore: row.directGeneralScore ?? null,
    directGeneralLevelId: row.directGeneralLevelId ?? null,
    manualOverallScore: row.manualOverallScore ?? null,
    manualOverallLevelId: row.manualOverallLevelId ?? null,
    teacherNote: row.teacherNote,
    noteVisibleToStudent: row.noteVisibleToStudent,
  });

  const syncSingleRowLocalDraft = (
    updatedRow: DailyStudentEvaluationEntry | undefined,
    nextAllEntries: DailyStudentEvaluationEntry[]
  ) => {
    const dKey = getActiveDailyDraftKey();
    if (dKey && updatedRow) {
      const isRowDirty =
        diffModifiedDailyEvalEntries([updatedRow], savedEntriesSnapshotRef.current).length > 0;
      if (isRowDirty) {
        writeLocalDraftEntry(dKey, updatedRow.studentNationalId, serializeEntryDraftPayload(updatedRow));
      } else {
        clearLocalDraftEntries(dKey, [updatedRow.studentNationalId]);
      }
    }
    const anyDirty =
      diffModifiedDailyEvalEntries(nextAllEntries, savedEntriesSnapshotRef.current).length > 0;
    setHasUnsavedChanges(anyDirty);
    if (!anyDirty) {
      setEvalRestoredDraft(false);
    }
  };

  const handlePrepCellChange = (studentNationalId: string, colId: string, val: string) => {
    const next = draftEntries.map((row) =>
      row.studentNationalId === studentNationalId
        ? {
            ...row,
            prepRatings: {
              ...row.prepRatings,
              [colId]: val || null,
            },
          }
        : row
    );
    setDraftEntries(next);
    const updated = next.find((r) => r.studentNationalId === studentNationalId);
    syncSingleRowLocalDraft(updated, next);
  };

  const handleGeneralCellChange = (studentNationalId: string, critId: string, val: string) => {
    const next = draftEntries.map((row) =>
      row.studentNationalId === studentNationalId
        ? {
            ...row,
            generalRatings: {
              ...row.generalRatings,
              [critId]: val || null,
            },
          }
        : row
    );
    setDraftEntries(next);
    const updated = next.find((r) => r.studentNationalId === studentNationalId);
    syncSingleRowLocalDraft(updated, next);
  };

  const handleDirectGeneralChange = (
    studentNationalId: string,
    patch: { levelId?: string | null; score?: number | null }
  ) => {
    const next = draftEntries.map((row) =>
      row.studentNationalId === studentNationalId
        ? {
            ...row,
            directGeneralLevelId:
              patch.levelId !== undefined ? patch.levelId : row.directGeneralLevelId ?? null,
            directGeneralScore:
              patch.score !== undefined ? patch.score : row.directGeneralScore ?? null,
          }
        : row
    );
    setDraftEntries(next);
    const updated = next.find((r) => r.studentNationalId === studentNationalId);
    syncSingleRowLocalDraft(updated, next);
  };

  const handleManualOverallChange = (
    studentNationalId: string,
    patch: { levelId?: string | null; score?: number | null }
  ) => {
    const next = draftEntries.map((row) =>
      row.studentNationalId === studentNationalId
        ? {
            ...row,
            manualOverallLevelId:
              patch.levelId !== undefined ? patch.levelId : row.manualOverallLevelId ?? null,
            manualOverallScore:
              patch.score !== undefined ? patch.score : row.manualOverallScore ?? null,
          }
        : row
    );
    setDraftEntries(next);
    const updated = next.find((r) => r.studentNationalId === studentNationalId);
    syncSingleRowLocalDraft(updated, next);
  };

  const handleBulkFillColumn = (params: {
    targetKind: 'prep' | 'general';
    targetId: string;
    targetLabel: string;
    value: string | null;
    onlyUnrated: boolean;
  }) => {
    let updatedCount = 0;
    const bulkDrafts: Record<string, Partial<DailyStudentEvaluationEntry>> = {};
    const revertedIds: string[] = [];
    const nextEntries = draftEntries.map((row) => {
      if (params.targetKind === 'prep') {
        const existing = row.prepRatings?.[params.targetId] || null;
        if (params.onlyUnrated && existing) return row;
        if (existing === params.value) return row;
        updatedCount += 1;
        const updatedRow = {
          ...row,
          prepRatings: {
            ...row.prepRatings,
            [params.targetId]: params.value,
          },
        };
        if (
          diffModifiedDailyEvalEntries([updatedRow], savedEntriesSnapshotRef.current).length > 0
        ) {
          bulkDrafts[row.studentNationalId] = serializeEntryDraftPayload(updatedRow);
        } else {
          revertedIds.push(row.studentNationalId);
        }
        return updatedRow;
      }
      const existing = row.generalRatings?.[params.targetId] || null;
      if (params.onlyUnrated && existing) return row;
      if (existing === params.value) return row;
      updatedCount += 1;
      const updatedRow = {
        ...row,
        generalRatings: {
          ...row.generalRatings,
          [params.targetId]: params.value,
        },
      };
      if (
        diffModifiedDailyEvalEntries([updatedRow], savedEntriesSnapshotRef.current).length > 0
      ) {
        bulkDrafts[row.studentNationalId] = serializeEntryDraftPayload(updatedRow);
      } else {
        revertedIds.push(row.studentNationalId);
      }
      return updatedRow;
    });

    if (updatedCount > 0) {
      const dKey = getActiveDailyDraftKey();
      if (dKey) {
        if (Object.keys(bulkDrafts).length > 0) {
          writeLocalDraftBatch(dKey, bulkDrafts);
        }
        if (revertedIds.length > 0) {
          clearLocalDraftEntries(dKey, revertedIds);
        }
      }
      const anyDirty =
        diffModifiedDailyEvalEntries(nextEntries, savedEntriesSnapshotRef.current).length > 0;
      setDraftEntries(nextEntries);
      setHasUnsavedChanges(anyDirty);
      if (!anyDirty) setEvalRestoredDraft(false);
      setBannerMsg({
        type: 'ok',
        text: `تم تحديث ${params.targetLabel} لـ ${updatedCount} طالب في المسودة المحلية (اضغط «حفظ» لاعتماد التغييرات).`,
      });
    } else {
      setBannerMsg({
        type: 'ok',
        text: `لا توجد خانات مطابقة للتحديث في ${params.targetLabel}.`,
      });
    }
  };

  const modifiedEvalEntries = useMemo(() => {
    void snapshotVersion;
    return diffModifiedDailyEvalEntries(draftEntries, savedEntriesSnapshotRef.current);
  }, [draftEntries, snapshotVersion]);

  const evalPendingCount =
    isTeacher && !isTeacherReadOnly && Boolean(activeTeacherSheet)
      ? modifiedEvalEntries.length
      : 0;

  const evalCompletenessForBanner = useMemo(() => {
    if (!activeTeacherSheet) return false;
    return (
      evaluateSheetEvalCompleteness({
        sheet: activeTeacherSheet,
        entries: draftEntries,
      }).incompleteCount === 0
    );
  }, [activeTeacherSheet, draftEntries]);

  useUnsavedDraftProtection({
    hasPendingDrafts: evalPendingCount > 0,
    onFlushLocalDraft: () => {
      if (!activeTeacherSheet || modifiedEvalEntries.length === 0) return;
      const dKey = getActiveDailyDraftKey();
      if (!dKey) return;
      const payloadMap: Record<string, Partial<DailyStudentEvaluationEntry>> = {};
      for (const row of modifiedEvalEntries) {
        payloadMap[row.studentNationalId] = serializeEntryDraftPayload(row);
      }
      flushLocalDraftSnapshot(dKey, payloadMap);
    },
  });

  const handleSaveEntries = async () => {
    if (!activeTeacherSheet || busyAction) return null;
    const dKey = getActiveDailyDraftKey();
    const dirtyRows = diffModifiedDailyEvalEntries(draftEntries, savedEntriesSnapshotRef.current);
    if (dirtyRows.length === 0) {
      if (dKey) clearLocalDraftKey(dKey);
      setHasUnsavedChanges(false);
      setEvalRestoredDraft(false);
      setAutoSaveState('saved');
      setBannerMsg({ type: 'ok', text: 'لا توجد تعديلات جديدة لإرسالها إلى السحابة.' });
      return null;
    }

    setAutoSaveState('saving');
    setBusyAction(true);
    setBannerMsg(null);
    try {
      const res = await saveDailyEvalSheetEntries({
        admin: currentAdmin,
        sheet: activeTeacherSheet,
        entriesDraft: dirtyRows,
      });
      const updatedSnap = { ...savedEntriesSnapshotRef.current };
      for (const savedRow of res.entries) {
        updatedSnap[savedRow.studentNationalId] = savedRow;
      }
      savedEntriesSnapshotRef.current = updatedSnap;
      setSnapshotVersion((v) => v + 1);
      if (dKey) {
        clearLocalDraftKey(dKey);
      }
      setHasUnsavedChanges(false);
      setEvalRestoredDraft(false);
      setAutoSaveState('saved');
      setBannerMsg({
        type: 'ok',
        text: `تم حفظ التقييمات والملاحظات بنجاح (${dirtyRows.length} سجل معدّل).`,
      });
      return res;
    } catch (err) {
      setAutoSaveState('error');
      setBannerMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'تعذر حفظ التقييمات.',
      });
      return null;
    } finally {
      setBusyAction(false);
    }
  };

  const handleDiscardEvalDraft = () => {
    if (!activeTeacherSheet) return;
    const dKey = getActiveDailyDraftKey();
    if (dKey) {
      clearLocalDraftKey(dKey);
    }
    setDraftEntries((prev) =>
      prev.map((row) => savedEntriesSnapshotRef.current[row.studentNationalId] ?? row)
    );
    setHasUnsavedChanges(false);
    setEvalRestoredDraft(false);
    setAutoSaveState('idle');
    setBannerMsg({
      type: 'ok',
      text: 'تم تجاهل المسودة المحلية واستعادة آخر نسخة محفوظة.',
    });
  };

  const handlePublishStatus = async (targetStatus: 'approved' | 'published') => {
    if (!activeTeacherSheet) return;
    const completenessCheck = evaluateSheetEvalCompleteness({
      sheet: activeTeacherSheet,
      entries: draftEntries,
    });
    if (completenessCheck.incompleteCount > 0) {
      setBannerMsg({
        type: 'err',
        text: completenessCheck.blockingMessage,
      });
      return;
    }
    setBusyAction(true);
    setBannerMsg(null);
    const dKey = getActiveDailyDraftKey();
    try {
      let currentSheet = activeTeacherSheet;
      let currentEntries = draftEntries;
      const dirtyRows = diffModifiedDailyEvalEntries(draftEntries, savedEntriesSnapshotRef.current);
      if (dirtyRows.length > 0) {
        const saved = await saveDailyEvalSheetEntries({
          admin: currentAdmin,
          sheet: activeTeacherSheet,
          entriesDraft: dirtyRows,
          summaryNote: 'حفظ التغييرات قبل الاعتماد والنشر',
        });
        currentSheet = saved.sheet;
        const savedByNationalId = new Map(
          saved.entries.map((e) => [e.studentNationalId, e])
        );
        currentEntries = draftEntries.map(
          (row) => savedByNationalId.get(row.studentNationalId) ?? row
        );
        const updatedSnap = { ...savedEntriesSnapshotRef.current };
        for (const s of saved.entries) {
          updatedSnap[s.studentNationalId] = s;
        }
        savedEntriesSnapshotRef.current = updatedSnap;
        setSnapshotVersion((v) => v + 1);
      }

      if (dKey) {
        clearLocalDraftKey(dKey);
      }
      setHasUnsavedChanges(false);
      setEvalRestoredDraft(false);

      await approveAndPublishDailyEvalSheet({
        admin: currentAdmin,
        sheet: currentSheet,
        targetStatus,
        entries: currentEntries,
      });

      setAutoSaveState('saved');
      setBannerMsg({
        type: 'ok',
        text:
          targetStatus === 'published'
            ? 'تم اعتماد التقييم اليومي ونشره بنجاح للطلبة وأولياء الأمور.'
            : 'تم اعتماد التقييم اليومي بنجاح.',
      });
    } catch (err) {
      setBannerMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'تعذر تحديث حالة الاعتماد والنشر.',
      });
    } finally {
      setBusyAction(false);
    }
  };

  const handleSaveAndPublishEvalNow = async () => {
    if (evalCompletenessForBanner) {
      await handlePublishStatus('published');
    } else {
      await handleSaveEntries();
    }
  };

  const handleOpenSettingsModal = () => {
    if (activeTeacherSheet) {
      setSettingsScale(activeTeacherSheet.scaleLevelsSnapshot.map((l) => ({ ...l })));
      setSettingsCriteria(activeTeacherSheet.criteriaSnapshot.map((c) => ({ ...c })));
      setSettingsFormula({ ...activeTeacherSheet.formulaSnapshot });
    }
    setShowSettingsModal(true);
  };

  const handleSaveSettings = async (applyToActiveSheet: boolean) => {
    setBusyAction(true);
    setBannerMsg(null);
    try {
      const normalizedScale = normalizeScaleLevels(settingsScale);
      const normalizedCriteria = normalizeGeneralCriteria(settingsCriteria);
      const normalizedFormula = normalizeFormulaConfig(settingsFormula);

      await saveTeacherDailyEvalSettings({
        admin: currentAdmin,
        scaleLevels: normalizedScale,
        criteria: normalizedCriteria,
        formula: normalizedFormula,
      });

      if (applyToActiveSheet && activeTeacherSheet) {
        await updateActiveSheetRubricSnapshot({
          admin: currentAdmin,
          sheet: activeTeacherSheet,
          scaleLevels: normalizedScale,
          criteria: normalizedCriteria,
          formula: normalizedFormula,
        });
      }

      setShowSettingsModal(false);
      setBannerMsg({
        type: 'ok',
        text: applyToActiveSheet && activeTeacherSheet
          ? 'تم حفظ الإعدادات وتطبيقها على الشهر الحالي فقط دون تعديل الأشهر السابقة.'
          : 'تم حفظ إعدادات التقييم اليومي للتقييمات القادمة فقط (تبقى السجلات السابقة كما هي).',
      });
    } catch (err) {
      setBannerMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'تعذر حفظ إعدادات التقييم اليومي.',
      });
    } finally {
      setBusyAction(false);
    }
  };

  const handleSaveStudentNote = async () => {
    if (!noteModalStudent || !activeTeacherSheet) return;
    const targetId = noteModalStudent.studentNationalId;
    const updatedDraft = draftEntries.map((row) =>
      row.studentNationalId === targetId
        ? {
            ...row,
            teacherNote: noteDraftText.trim(),
            noteVisibleToStudent: noteDraftVisible,
          }
        : row
    );
    const updatedStudentRow = updatedDraft.find((r) => r.studentNationalId === targetId);
    if (!updatedStudentRow) return;
    setDraftEntries(updatedDraft);
    setNoteModalStudent(null);

    setBusyAction(true);
    try {
      const savedRes = await saveDailyEvalSheetEntries({
        admin: currentAdmin,
        sheet: activeTeacherSheet,
        entriesDraft: [updatedStudentRow],
        summaryNote: `تحديث ملاحظة الطالب ${noteModalStudent.studentFullName}`,
      });
      const updatedSnap = { ...savedEntriesSnapshotRef.current };
      for (const s of savedRes.entries) {
        updatedSnap[s.studentNationalId] = s;
      }
      savedEntriesSnapshotRef.current = updatedSnap;
      setSnapshotVersion((v) => v + 1);

      const dKey = getActiveDailyDraftKey();
      if (dKey) {
        clearLocalDraftEntries(dKey, [targetId]);
      }
      const stillDirty = diffModifiedDailyEvalEntries(updatedDraft, updatedSnap).length > 0;
      setHasUnsavedChanges(stillDirty);
      if (!stillDirty) {
        setEvalRestoredDraft(false);
      }
      setBannerMsg({
        type: 'ok',
        text: `تم حفظ ملاحظة الطالب ${noteModalStudent.studentFullName}.`,
      });
    } catch (err) {
      const dKey = getActiveDailyDraftKey();
      if (dKey) {
        writeLocalDraftEntry(dKey, targetId, serializeEntryDraftPayload(updatedStudentRow));
      }
      setHasUnsavedChanges(true);
      setBannerMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'تعذر حفظ الملاحظة.',
      });
    } finally {
      setBusyAction(false);
    }
  };

  if (!isTeacher && !isAdminViewer) {
    return (
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 text-center text-sm text-slate-600 dark:text-slate-300">
        لا تملك صلاحية عرض نظام التقييم اليومي.
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {/* Compact Header */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-[#0B1F3A] text-[#C59B27] flex items-center justify-center shrink-0">
            <ClipboardCheck className="w-4 h-4" />
          </div>
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <h3 className="font-display text-sm sm:text-base font-extrabold text-[#0B1F3A] dark:text-white leading-normal">
              التقييم اليومي
            </h3>
            {isAdminViewer && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-[10.5px] font-bold text-slate-600 dark:text-slate-300">
                <Lock className="w-3 h-3 text-[#C59B27]" />
                للقراءة فقط
              </span>
            )}
            {selectedYearLabel && (
              <span className="px-2 py-0.5 rounded-md bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800 text-[10.5px] font-bold text-[#1E4E8C] dark:text-blue-200">
                {selectedYearLabel}
              </span>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {isTeacher && !isTeacherReadOnly && (
            <button
              type="button"
              onClick={handleOpenSettingsModal}
              className="min-h-[34px] inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-[11px] sm:text-xs font-bold text-[#0B1F3A] dark:text-slate-100 cursor-pointer"
            >
              <Settings2 className="w-3.5 h-3.5 text-[#C59B27]" />
              <span>الإعدادات</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowAuditModal(true)}
            className="min-h-[34px] inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-[11px] sm:text-xs font-bold text-[#0B1F3A] dark:text-slate-100 cursor-pointer"
          >
            <History className="w-3.5 h-3.5 text-[#1E4E8C] dark:text-[#C59B27]" />
            <span>السجل</span>
            <span className="px-1 py-0.5 rounded bg-slate-100 dark:bg-slate-700 text-[10px] font-bold tabular-nums leading-none">
              {activeSheetAuditLogs.length}
            </span>
          </button>
          <button
            type="button"
            disabled={syncing}
            onClick={() => void handleRefreshSync()}
            className="min-h-[34px] inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-[11px] sm:text-xs font-bold text-[#0B1F3A] dark:text-slate-100 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-[#1E4E8C] dark:text-[#C59B27] ${syncing ? 'animate-spin' : ''}`} />
            <span>تحديث</span>
          </button>
        </div>
      </div>

      {bannerMsg && (
        <div
          role={bannerMsg.type === 'err' ? 'alert' : 'status'}
          className={`flex items-center justify-between gap-3 p-3.5 rounded-xl border text-xs sm:text-sm font-semibold ${
            bannerMsg.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900 dark:bg-emerald-950/40 dark:border-emerald-800 dark:text-emerald-200'
              : 'bg-rose-50 border-rose-200 text-rose-900 dark:bg-rose-950/40 dark:border-rose-800 dark:text-rose-200'
          }`}
        >
          <div className="flex items-center gap-2">
            {bannerMsg.type === 'ok' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
            )}
            <span>{bannerMsg.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setBannerMsg(null)}
            aria-label="إغلاق التنبيه"
            className="p-1 opacity-70 hover:opacity-100 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* TEACHER FILTER & WORKSPACE */}
      {isTeacher && (
        <div className="space-y-2.5">
          {availableSubjects.length === 0 ? (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center space-y-2">
              <BookOpen className="w-8 h-8 text-slate-400 mx-auto" />
              <p className="font-bold text-sm text-[#0B1F3A] dark:text-white">
                لا توجد مواد أو صفوف مسندة لحسابك حالياً
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                يمكنك إنشاء التقييم اليومي فور قيام الإدارة بإسناد المواد والصفوف والشعب لك.
              </p>
            </div>
          ) : (
            <>
              {/* Compact Filter Bar (Unified order: الصف · المادة · الشعبة · الفصل · الشهر) */}
              <div className="bg-white dark:bg-[#0D1E35] border border-slate-200 dark:border-slate-700/80 rounded-xl p-2 grid grid-cols-6 lg:grid-cols-5 gap-1.5 sm:gap-2 items-end">
                <div className="space-y-1 col-span-2 lg:col-span-1 min-w-0">
                  <label htmlFor="de-class-select" className="block text-[10.5px] font-bold text-slate-500 dark:text-slate-400 truncate">
                    الصف
                  </label>
                  <select
                    id="de-class-select"
                    value={selectedClassId}
                    onChange={(e) => setSelectedClassId(Number(e.target.value))}
                    className="w-full min-w-0 !h-9 !min-h-[36px] px-1.5 sm:px-2 !pl-6 sm:!pl-7 text-[11px] sm:text-xs font-bold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[#0B1F3A] dark:text-white cursor-pointer truncate"
                  >
                    {availableClassesForSubject.map((cls) => (
                      <option key={cls.id} value={cls.id}>
                        {cls.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1 col-span-2 lg:col-span-1 min-w-0">
                  <label htmlFor="de-subject-select" className="block text-[10.5px] font-bold text-slate-500 dark:text-slate-400 truncate">
                    المادة
                  </label>
                  <select
                    id="de-subject-select"
                    value={selectedSubjectId}
                    onChange={(e) => setSelectedSubjectId(Number(e.target.value))}
                    className="w-full min-w-0 !h-9 !min-h-[36px] px-1.5 sm:px-2 !pl-6 sm:!pl-7 text-[11px] sm:text-xs font-bold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[#0B1F3A] dark:text-white cursor-pointer truncate"
                  >
                    {availableSubjects.map((sub) => (
                      <option key={sub.id} value={sub.id}>
                        {sub.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1 col-span-2 lg:col-span-1 min-w-0">
                  <label htmlFor="de-section-select" className="block text-[10.5px] font-bold text-slate-500 dark:text-slate-400 truncate">
                    الشعبة
                  </label>
                  <select
                    id="de-section-select"
                    value={selectedSectionId}
                    onChange={(e) => setSelectedSectionId(Number(e.target.value))}
                    className="w-full min-w-0 !h-9 !min-h-[36px] px-1.5 sm:px-2 !pl-6 sm:!pl-7 text-[11px] sm:text-xs font-bold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[#0B1F3A] dark:text-white cursor-pointer truncate"
                  >
                    {availableSectionsForScope.map((sec) => (
                      <option key={sec.id} value={sec.id}>
                        شعبة {sec.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1 col-span-3 lg:col-span-1 min-w-0">
                  <label htmlFor="de-semester-select" className="block text-[10.5px] font-bold text-slate-500 dark:text-slate-400 truncate">
                    الفصل
                  </label>
                  <select
                    id="de-semester-select"
                    value={selectedSemester}
                    onChange={(e) => setSelectedSemester(e.target.value as DailyEvalSemester)}
                    className="w-full min-w-0 !h-9 !min-h-[36px] px-1.5 sm:px-2 !pl-6 sm:!pl-7 text-[11px] sm:text-xs font-bold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[#0B1F3A] dark:text-white cursor-pointer truncate"
                  >
                    <option value="sem1">{DAILY_EVAL_SEMESTER_LABELS.sem1}</option>
                    <option value="sem2">{DAILY_EVAL_SEMESTER_LABELS.sem2}</option>
                  </select>
                </div>

                <div className="space-y-1 col-span-3 lg:col-span-1 min-w-0">
                  <label htmlFor="de-month-select" className="block text-[10.5px] font-bold text-slate-500 dark:text-slate-400 truncate">
                    الشهر
                  </label>
                  <select
                    id="de-month-select"
                    value={selectedMonth}
                    onChange={(e) => setSelectedMonth(e.target.value as DailyEvalMonth)}
                    className="w-full min-w-0 !h-9 !min-h-[36px] px-1.5 sm:px-2 !pl-6 sm:!pl-7 text-[11px] sm:text-xs font-bold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[#0B1F3A] dark:text-white cursor-pointer truncate"
                  >
                    <option value="m1">{DAILY_EVAL_MONTH_LABELS.m1}</option>
                    <option value="m2">{DAILY_EVAL_MONTH_LABELS.m2}</option>
                  </select>
                </div>
              </div>

              {/* Empty Sheet CTA vs Active Matrix */}
              {!activeTeacherSheet ? (
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 sm:p-8 text-center space-y-4">
                  <div className="w-12 h-12 rounded-2xl bg-[#0B1F3A]/5 dark:bg-slate-800 text-[#0B1F3A] dark:text-[#C59B27] flex items-center justify-center mx-auto">
                    <ClipboardCheck className="w-6 h-6" />
                  </div>
                  <div className="space-y-1.5 max-w-lg mx-auto">
                    <h4 className="font-display text-base sm:text-lg font-extrabold text-[#0B1F3A] dark:text-white">
                      لا يوجد سجل تقييم يومي لهذا الشهر بعد
                    </h4>
                    <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400">
                      إنشاء التقييم اليومي اختياري لكل مدرس. عند الإنشاء سيتم تضمين قائمة طلبة الشعبة (
                      <span className="font-bold tabular-nums">{sectionStudentsCount}</span> طالب) وإضافة عمود «تحضير 1» ومعايير التقييم الشهرية وفق إعداداتك الحالية.
                    </p>
                  </div>

                  {isTeacherReadOnly ? (
                    <div className="max-w-md mx-auto rounded-xl bg-amber-50 border border-amber-200 px-4 py-2.5 text-xs font-bold text-amber-900">
                      هذا العام الدراسي مؤرشف (للعرض فقط) — لا يمكن إنشاء تقييم يومي جديد في عام سابق.
                    </div>
                  ) : (
                    <div className="max-w-md mx-auto flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 pt-1">
                      <input
                        type="text"
                        value={initialTopic}
                        onChange={(e) => setInitialTopic(e.target.value)}
                        placeholder="موضوع تحضير 1 (اختياري)"
                        className="flex-1 min-h-[42px] px-3 py-2 text-xs font-semibold rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-[#0B1F3A] dark:text-white"
                      />
                      <button
                        type="button"
                        disabled={busyAction || !selectedSubjectId || !selectedClassId || !selectedSectionId}
                        onClick={() => void handleCreateSheet()}
                        className="min-h-[42px] inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white text-xs sm:text-sm font-extrabold cursor-pointer disabled:opacity-50 whitespace-nowrap"
                      >
                        <Plus className="w-4 h-4 text-[#C59B27]" />
                        <span>إنشاء التقييم الشهري</span>
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                <div className="space-y-2.5">
                  {!isTeacherReadOnly && (
                    <PendingDraftBanner
                      pendingCount={evalPendingCount}
                      restoredFromStorage={evalRestoredDraft}
                      canPublish={evalCompletenessForBanner}
                      busy={busyAction}
                      onSaveAndPublishNow={() => void handleSaveAndPublishEvalNow()}
                      onDiscardDraft={handleDiscardEvalDraft}
                    />
                  )}
                  <TeacherDailyEvalPanel
                    sheet={activeTeacherSheet}
                    entries={draftEntries}
                    readOnly={isTeacherReadOnly}
                    busy={busyAction}
                    autoSaveState={autoSaveState}
                    hasUnsavedChanges={hasUnsavedChanges}
                    pendingCount={evalPendingCount}
                    selectedPrepId={selectedPrepId}
                    onSelectPrepId={setSelectedPrepId}
                    showAddPrepInput={showAddPrepInput}
                    newPrepTopic={newPrepTopic}
                    onShowAddPrepInputChange={setShowAddPrepInput}
                    onNewPrepTopicChange={setNewPrepTopic}
                    onAddPrepColumn={() => void handleAddPrepColumn()}
                    onRemovePrepColumn={(colId, label) => void handleRemovePrepColumn(colId, label)}
                    onPrepChange={handlePrepCellChange}
                    onGeneralChange={handleGeneralCellChange}
                    onDirectGeneralChange={handleDirectGeneralChange}
                    onManualOverallChange={handleManualOverallChange}
                    onBulkFillColumn={handleBulkFillColumn}
                    onSaveEntries={() => void handleSaveEntries()}
                    onApproveOrPublish={(status) => void handlePublishStatus(status)}
                    onOpenSettings={handleOpenSettingsModal}
                    onEditNote={(entry) => {
                      setNoteModalStudent(entry);
                      setNoteDraftText(entry.teacherNote || '');
                      setNoteDraftVisible(entry.noteVisibleToStudent !== false);
                    }}
                    onViewStudentReport={(entry, metrics) =>
                      setDetailModalData({ sheet: activeTeacherSheet, entry, metrics })
                    }
                  />
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* ADMINISTRATION READ-ONLY OVERSIGHT VIEW */}
      {isAdminViewer && (
        <div className="space-y-4">
          {/* Oversight Filters */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3 sm:p-4 grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-7 gap-2 sm:gap-2.5 items-end">
            <div className="space-y-1 min-w-0">
              <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 truncate">الصف</label>
              <select
                value={selectedClassId}
                onChange={(e) => {
                  setSelectedClassId(Number(e.target.value));
                  setSelectedSectionId(0);
                }}
                className="w-full min-w-0 !h-9 !min-h-[36px] px-2 !pl-6 text-[11px] sm:text-xs font-bold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-[#0B1F3A] dark:text-white truncate"
              >
                <option value={0}>جميع الصفوف</option>
                {yearClasses.map((cls) => (
                  <option key={cls.id} value={cls.id}>
                    {cls.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1 min-w-0">
              <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 truncate">الشعبة</label>
              <select
                value={selectedSectionId}
                onChange={(e) => setSelectedSectionId(Number(e.target.value))}
                className="w-full min-w-0 !h-9 !min-h-[36px] px-2 !pl-6 text-[11px] sm:text-xs font-bold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-[#0B1F3A] dark:text-white truncate"
              >
                <option value={0}>جميع الشعب</option>
                {yearSections
                  .filter((s) => !selectedClassId || s.classId === selectedClassId)
                  .map((sec) => (
                    <option key={sec.id} value={sec.id}>
                      {sec.name}
                    </option>
                  ))}
              </select>
            </div>

            <div className="space-y-1 min-w-0">
              <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 truncate">المادة</label>
              <select
                value={selectedSubjectId}
                onChange={(e) => setSelectedSubjectId(Number(e.target.value))}
                className="w-full min-w-0 !h-9 !min-h-[36px] px-2 !pl-6 text-[11px] sm:text-xs font-bold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-[#0B1F3A] dark:text-white truncate"
              >
                <option value={0}>جميع المواد</option>
                {yearSubjects.map((sub) => (
                  <option key={sub.id} value={sub.id}>
                    {sub.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1 min-w-0">
              <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 truncate">المدرس</label>
              <select
                value={adminTeacherFilter}
                onChange={(e) => setAdminTeacherFilter(e.target.value)}
                className="w-full min-w-0 !h-9 !min-h-[36px] px-2 !pl-6 text-[11px] sm:text-xs font-bold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-[#0B1F3A] dark:text-white truncate"
              >
                <option value="all">جميع المدرسين</option>
                {uniqueTeachersInSheets.map((t) => (
                  <option key={t.username} value={t.username}>
                    {t.fullName}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1 min-w-0">
              <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 truncate">الفصل الدراسي</label>
              <select
                value={adminSemesterFilter}
                onChange={(e) => setAdminSemesterFilter(e.target.value as DailyEvalSemester | 'all')}
                className="w-full min-w-0 !h-9 !min-h-[36px] px-2 !pl-6 text-[11px] sm:text-xs font-bold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-[#0B1F3A] dark:text-white truncate"
              >
                <option value="all">الفصلان</option>
                <option value="sem1">{DAILY_EVAL_SEMESTER_LABELS.sem1}</option>
                <option value="sem2">{DAILY_EVAL_SEMESTER_LABELS.sem2}</option>
              </select>
            </div>

            <div className="space-y-1 min-w-0">
              <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 truncate">الشهر</label>
              <select
                value={adminMonthFilter}
                onChange={(e) => setAdminMonthFilter(e.target.value as DailyEvalMonth | 'all')}
                className="w-full min-w-0 !h-9 !min-h-[36px] px-2 !pl-6 text-[11px] sm:text-xs font-bold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-[#0B1F3A] dark:text-white truncate"
              >
                <option value="all">الشهران</option>
                <option value="m1">{DAILY_EVAL_MONTH_LABELS.m1}</option>
                <option value="m2">{DAILY_EVAL_MONTH_LABELS.m2}</option>
              </select>
            </div>

            <div className="space-y-1 col-span-2 sm:col-span-2 xl:col-span-1 min-w-0">
              <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 truncate">الحالة</label>
              <select
                value={adminStatusFilter}
                onChange={(e) => setAdminStatusFilter(e.target.value)}
                className="w-full min-w-0 !h-9 !min-h-[36px] px-2 !pl-6 text-[11px] sm:text-xs font-bold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-[#0B1F3A] dark:text-white truncate"
              >
                <option value="all">كل الحالات</option>
                <option value="draft">مسودة</option>
                <option value="approved">معتمد</option>
                <option value="published">منشور للطلبة</option>
              </select>
            </div>
          </div>

          {/* Sheets Directory Table / Cards */}
          {adminFilteredSheets.length === 0 ? (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center text-sm text-slate-500 dark:text-slate-400">
              لا توجد سجلات تقييم يومي مطابقة للتصفية المحددة.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
              {adminFilteredSheets.map((sheet) => {
                const isSelected = activeSheet?.id === sheet.id;
                const sheetEntriesCount = entries.filter((e) => e.evaluationId === sheet.id).length;
                return (
                  <div
                    key={sheet.id}
                    className={`bg-white dark:bg-slate-900 border rounded-xl p-4 space-y-3 transition-colors ${
                      isSelected
                        ? 'border-[#0B1F3A] ring-1 ring-[#0B1F3A]/20 dark:border-[#C59B27]'
                        : 'border-slate-200 dark:border-slate-800'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="space-y-0.5 min-w-0">
                        <h4 className="font-display text-sm font-extrabold text-[#0B1F3A] dark:text-white truncate">
                          {sheet.subjectName} — {sheet.className} ({sheet.sectionName})
                        </h4>
                        <p className="text-xs text-slate-600 dark:text-slate-400 truncate">
                          المدرس: <strong className="text-[#0B1F3A] dark:text-slate-200">{sheet.teacherName}</strong>
                        </p>
                      </div>
                      <span className={`px-2 py-0.5 rounded-md border text-[11px] font-bold shrink-0 ${STATUS_BADGE_CLASSES[sheet.status]}`}>
                        {DAILY_EVAL_STATUS_LABELS[sheet.status]}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-600 dark:text-slate-300 tabular-nums">
                      <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-semibold">
                        {DAILY_EVAL_SEMESTER_LABELS[sheet.semester]}
                      </span>
                      <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-semibold">
                        {DAILY_EVAL_MONTH_LABELS[sheet.month]}
                      </span>
                      <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-semibold">
                        {sheet.prepColumns.length} تحضير
                      </span>
                      <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-semibold">
                        {sheetEntriesCount} سجل
                      </span>
                    </div>

                    <div className="flex items-center justify-between pt-1 border-t border-slate-100 dark:border-slate-800">
                      <span className="text-[11px] text-slate-500">
                        آخر تحديث: {formatDateTimeAr(sheet.updatedAt)}
                      </span>
                      <button
                        type="button"
                        onClick={() => setAdminSelectedSheetId(sheet.id)}
                        className={`min-h-[34px] inline-flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-bold cursor-pointer ${
                          isSelected
                            ? 'bg-[#0B1F3A] text-white'
                            : 'bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-[#0B1F3A] dark:text-white'
                        }`}
                      >
                        <Eye className="w-3.5 h-3.5 text-[#C59B27]" />
                        <span>{isSelected ? 'قيد العرض' : 'عرض التفاصيل'}</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Read-Only Selected Sheet Matrix for Administration */}
          {activeSheet && (
            <div
              className={
                isFullscreen
                  ? 'fixed inset-0 z-50 bg-slate-50 dark:bg-slate-950 p-3 sm:p-5 pb-20 overflow-y-auto space-y-3'
                  : 'space-y-3 pt-2'
              }
            >
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h4 className="font-display text-sm sm:text-base font-extrabold text-[#0B1F3A] dark:text-white">
                      تدقيق سجل: {activeSheet.subjectName} — {activeSheet.className} ({activeSheet.sectionName})
                    </h4>
                    <span className={`px-2.5 py-0.5 rounded-md border text-[11px] font-bold ${STATUS_BADGE_CLASSES[activeSheet.status]}`}>
                      {DAILY_EVAL_STATUS_LABELS[activeSheet.status]}
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-400">
                    المدرس: {activeSheet.teacherName} · {DAILY_EVAL_SEMESTER_LABELS[activeSheet.semester]} · {DAILY_EVAL_MONTH_LABELS[activeSheet.month]} · الصيغة:{' '}
                    {activeSheet.formulaSnapshot.mode === 'equal_items'
                      ? 'متوسط مباشر للعناصر المقيّمة'
                      : `التحضير ${activeSheet.formulaSnapshot.prepWeightPercent}% + التقييمات العامة ${activeSheet.formulaSnapshot.generalWeightPercent}%`}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setIsFullscreen(false);
                    setAdminSelectedSheetId(null);
                  }}
                  className="min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  إغلاق المعاينة
                </button>
              </div>

              <SheetViewControlsBar
                readOnly={true}
                entryMode="table"
                matrixScale={matrixScale}
                onMatrixScaleChange={setMatrixScale}
                isFullscreen={isFullscreen}
                onToggleFullscreen={() => setIsFullscreen((prev) => !prev)}
                searchQuery={studentSearchQuery}
                onSearchQueryChange={setStudentSearchQuery}
                filteredCount={filteredDraftEntries.length}
                totalCount={draftEntries.length}
              />

              <EvaluationMatrixTable
                sheet={activeSheet}
                entries={filteredDraftEntries}
                readOnly={true}
                busy={false}
                matrixScale={matrixScale}
                isFullscreen={isFullscreen}
                onViewStudentReport={(entry, metrics) =>
                  setDetailModalData({ sheet: activeSheet, entry, metrics })
                }
              />
            </div>
          )}
        </div>
      )}

      {/* SETTINGS MODAL (TEACHER) */}
      {showSettingsModal && isTeacher && (
        <div
          className="fixed inset-0 z-[60] bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5"
          role="dialog"
          aria-modal="true"
          aria-label="إعدادات المقياس والمعايير والصيغة"
        >
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-3xl max-h-[90vh] overflow-y-auto shadow-xl">
            <div className="sticky top-0 z-10 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-5 py-4 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <SlidersHorizontal className="w-5 h-5 text-[#C59B27]" />
                <div>
                  <h4 className="font-display text-base font-extrabold text-[#0B1F3A] dark:text-white">
                    إعدادات سلم التقييمات والمعايير وصيغة الحساب
                  </h4>
                  <p className="text-xs text-slate-500">
                    تُحفظ السجلات السابقة بلقطة تاريخية مستقلة ولا تتأثر بأي تعديل مستقبلي.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowSettingsModal(false)}
                aria-label="إغلاق"
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 space-y-6">
              {/* 1. Verbal Scale */}
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h5 className="font-display text-sm font-extrabold text-[#0B1F3A] dark:text-white">
                    1. سلم التقييمات اللفظي (من الأدنى إلى الأعلى)
                  </h5>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setSettingsScale(DEFAULT_DAILY_EVAL_SCALE.map((l) => ({ ...l })))}
                      className="text-xs font-bold text-slate-500 hover:text-[#0B1F3A] cursor-pointer"
                    >
                      استعادة الافتراضي
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setSettingsScale((prev) => [
                          ...prev,
                          {
                            id: `lvl_custom_${Date.now()}`,
                            label: 'مستوى جديد',
                            numericValue: 90,
                            order: prev.length + 1,
                            colorTone: 'blue',
                          },
                        ])
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-xs font-bold text-[#0B1F3A] dark:text-white cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>إضافة مستوى</span>
                    </button>
                  </div>
                </div>

                <div className="space-y-2">
                  {settingsScale.map((lvl, idx) => (
                    <div
                      key={lvl.id}
                      className="grid grid-cols-12 gap-2 items-center bg-slate-50 dark:bg-slate-800/60 p-2 rounded-xl border border-slate-200 dark:border-slate-700"
                    >
                      <input
                        type="text"
                        value={lvl.label}
                        onChange={(e) => {
                          const val = e.target.value;
                          setSettingsScale((prev) =>
                            prev.map((item, i) => (i === idx ? { ...item, label: val } : item))
                          );
                        }}
                        placeholder="التسمية اللفظية"
                        className="col-span-5 min-h-[36px] px-2.5 text-xs font-bold rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-[#0B1F3A] dark:text-white"
                      />
                      <input
                        type="number"
                        min={0}
                        max={1000}
                        value={lvl.numericValue}
                        onChange={(e) => {
                          const num = Number(e.target.value);
                          setSettingsScale((prev) =>
                            prev.map((item, i) =>
                              i === idx ? { ...item, numericValue: Number.isFinite(num) ? num : 0 } : item
                            )
                          );
                        }}
                        aria-label="القيمة الرقمية"
                        className="col-span-3 min-h-[36px] px-2.5 text-xs font-bold text-center tabular-nums rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-[#0B1F3A] dark:text-white"
                      />
                      <select
                        value={lvl.colorTone || 'slate'}
                        onChange={(e) => {
                          const tone = e.target.value as DailyEvalColorTone;
                          setSettingsScale((prev) =>
                            prev.map((item, i) => (i === idx ? { ...item, colorTone: tone } : item))
                          );
                        }}
                        className="col-span-3 min-h-[36px] px-2 text-xs font-bold rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-[#0B1F3A] dark:text-white"
                      >
                        {TONE_OPTIONS.map((t) => (
                          <option key={t.value} value={t.value}>
                            {t.label}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        disabled={settingsScale.length <= 2}
                        onClick={() =>
                          setSettingsScale((prev) => prev.filter((_, i) => i !== idx))
                        }
                        aria-label="حذف المستوى"
                        className="col-span-1 p-1.5 text-rose-600 hover:bg-rose-50 rounded-lg disabled:opacity-30 cursor-pointer flex justify-center"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              {/* 2. Monthly General Criteria */}
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h5 className="font-display text-sm font-extrabold text-[#0B1F3A] dark:text-white">
                    2. التقييمات العامة الشهرية (تُقيّم مرة واحدة في الشهر)
                  </h5>
                  <button
                    type="button"
                    onClick={() =>
                      setSettingsCriteria((prev) => [
                        ...prev,
                        {
                          id: `crit_custom_${Date.now()}`,
                          label: 'معيار إضافي',
                          weight: 1,
                          order: prev.length + 1,
                        },
                      ])
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-xs font-bold text-[#0B1F3A] dark:text-white cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>إضافة معيار</span>
                  </button>
                </div>

                <div className="space-y-2">
                  {settingsCriteria.map((crit, idx) => (
                    <div
                      key={crit.id}
                      className="grid grid-cols-12 gap-2 items-center bg-slate-50 dark:bg-slate-800/60 p-2 rounded-xl border border-slate-200 dark:border-slate-700"
                    >
                      <input
                        type="text"
                        value={crit.label}
                        onChange={(e) => {
                          const val = e.target.value;
                          setSettingsCriteria((prev) =>
                            prev.map((item, i) => (i === idx ? { ...item, label: val } : item))
                          );
                        }}
                        placeholder="اسم المعيار"
                        className="col-span-8 min-h-[36px] px-2.5 text-xs font-bold rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-[#0B1F3A] dark:text-white"
                      />
                      <div className="col-span-3 flex items-center gap-1.5">
                        <span className="text-[11px] font-bold text-slate-500">الوزن:</span>
                        <input
                          type="number"
                          min={0.5}
                          max={10}
                          step={0.5}
                          value={crit.weight}
                          onChange={(e) => {
                            const w = Number(e.target.value);
                            setSettingsCriteria((prev) =>
                              prev.map((item, i) =>
                                i === idx ? { ...item, weight: Number.isFinite(w) && w > 0 ? w : 1 } : item
                              )
                            );
                          }}
                          className="w-full min-h-[36px] px-2 text-xs font-bold text-center tabular-nums rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-[#0B1F3A] dark:text-white"
                        />
                      </div>
                      <button
                        type="button"
                        disabled={settingsCriteria.length <= 1}
                        onClick={() =>
                          setSettingsCriteria((prev) => prev.filter((_, i) => i !== idx))
                        }
                        aria-label="حذف المعيار"
                        className="col-span-1 p-1.5 text-rose-600 hover:bg-rose-50 rounded-lg disabled:opacity-30 cursor-pointer flex justify-center"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              {/* 3. Formula Config */}
              <div className="space-y-3">
                <h5 className="font-display text-sm font-extrabold text-[#0B1F3A] dark:text-white">
                  3. صيغة احتساب التقييم النهائي للشهر
                </h5>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() =>
                      setSettingsFormula((prev) => ({
                        ...prev,
                        mode: 'weighted_prep_general',
                      }))
                    }
                    className={`p-3.5 rounded-xl border text-right space-y-1 cursor-pointer ${
                      settingsFormula.mode === 'weighted_prep_general'
                        ? 'border-[#0B1F3A] bg-[#0B1F3A]/5 dark:border-[#C59B27]'
                        : 'border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    <p className="text-xs font-extrabold text-[#0B1F3A] dark:text-white">
                      نسبة موزونة (التحضير + التقييمات العامة)
                    </p>
                    <p className="text-[11px] text-slate-600 dark:text-slate-400">
                      يُحسب معدل التحضير ومعدل التقييمات العامة ثم يُدمجان وفق الأوزان أدناه.
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      setSettingsFormula((prev) => ({
                        ...prev,
                        mode: 'equal_items',
                      }))
                    }
                    className={`p-3.5 rounded-xl border text-right space-y-1 cursor-pointer ${
                      settingsFormula.mode === 'equal_items'
                        ? 'border-[#0B1F3A] bg-[#0B1F3A]/5 dark:border-[#C59B27]'
                        : 'border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    <p className="text-xs font-extrabold text-[#0B1F3A] dark:text-white">
                      متوسط مباشر لكل التقييمات المسجلة
                    </p>
                    <p className="text-[11px] text-slate-600 dark:text-slate-400">
                      يجمع كل عمود تحضير مقيّم وكل معيار عام مقيّم بوزنه المباشر دون تقسيم مئوي ثابت.
                    </p>
                  </button>
                </div>

                {settingsFormula.mode === 'weighted_prep_general' && (
                  <div className="grid grid-cols-2 gap-3 bg-slate-50 dark:bg-slate-800/60 p-3 rounded-xl border border-slate-200 dark:border-slate-700">
                    <div className="space-y-1">
                      <label className="block text-xs font-bold text-[#0B1F3A] dark:text-slate-200">
                        وزن التحضير (%)
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={100}
                        value={settingsFormula.prepWeightPercent}
                        onChange={(e) => {
                          const p = Math.min(100, Math.max(0, Math.round(Number(e.target.value) || 0)));
                          setSettingsFormula({
                            mode: 'weighted_prep_general',
                            prepWeightPercent: p,
                            generalWeightPercent: 100 - p,
                          });
                        }}
                        className="w-full min-h-[38px] px-3 text-xs font-bold tabular-nums rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-[#0B1F3A] dark:text-white"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="block text-xs font-bold text-[#0B1F3A] dark:text-slate-200">
                        وزن التقييمات العامة (%)
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={100}
                        value={settingsFormula.generalWeightPercent}
                        onChange={(e) => {
                          const g = Math.min(100, Math.max(0, Math.round(Number(e.target.value) || 0)));
                          setSettingsFormula({
                            mode: 'weighted_prep_general',
                            prepWeightPercent: 100 - g,
                            generalWeightPercent: g,
                          });
                        }}
                        className="w-full min-h-[38px] px-3 text-xs font-bold tabular-nums rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-[#0B1F3A] dark:text-white"
                      />
                    </div>
                  </div>
                )}
              </div>
            </div>

            <div className="sticky bottom-0 bg-slate-50 dark:bg-slate-800/90 border-t border-slate-200 dark:border-slate-800 px-5 py-3.5 flex flex-wrap items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setShowSettingsModal(false)}
                className="min-h-[40px] px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-600 text-xs font-bold text-slate-700 dark:text-slate-200 cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="button"
                disabled={busyAction}
                onClick={() => void handleSaveSettings(false)}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-white dark:bg-slate-900 border border-[#0B1F3A] text-[#0B1F3A] dark:text-white text-xs font-bold cursor-pointer disabled:opacity-50"
              >
                حفظ للتقييمات القادمة فقط
              </button>
              {activeTeacherSheet && (
                <button
                  type="button"
                  disabled={busyAction}
                  onClick={() => void handleSaveSettings(true)}
                  className="min-h-[40px] px-4 py-2 rounded-xl bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                >
                  حفظ وتطبيق على الشهر الحالي فقط
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TEACHER NOTE MODAL */}
      {noteModalStudent && (
        <div
          className="fixed inset-0 z-[60] bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="ملاحظة المدرس"
        >
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-lg p-5 space-y-4 shadow-xl">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <MessageSquareText className="w-5 h-5 text-[#C59B27]" />
                <h4 className="font-display text-base font-extrabold text-[#0B1F3A] dark:text-white">
                  ملاحظة المدرس — {noteModalStudent.studentFullName}
                </h4>
              </div>
              <button
                type="button"
                onClick={() => setNoteModalStudent(null)}
                aria-label="إغلاق"
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <textarea
              rows={4}
              value={noteDraftText}
              onChange={(e) => setNoteDraftText(e.target.value)}
              placeholder="اكتب ملاحظة تربوية أو تعليمية تخص التزام الطالب وتحضيره..."
              className="w-full p-3 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-[#0B1F3A] dark:text-white"
            />

            <label className="flex items-center gap-2.5 text-xs font-bold text-[#0B1F3A] dark:text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={noteDraftVisible}
                onChange={(e) => setNoteDraftVisible(e.target.checked)}
                className="w-4 h-4 accent-[#0B1F3A]"
              />
              <span>إظهار هذه الملاحظة للطالب وولي الأمر عند نشر التقييم</span>
            </label>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setNoteModalStudent(null)}
                className="min-h-[38px] px-4 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-bold cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="button"
                disabled={busyAction}
                onClick={() => void handleSaveStudentNote()}
                className="min-h-[38px] px-4 py-1.5 rounded-xl bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white text-xs font-bold cursor-pointer disabled:opacity-50"
              >
                حفظ الملاحظة
              </button>
            </div>
          </div>
        </div>
      )}

      {/* DETAILED STUDENT REPORT MODAL */}
      {detailModalData && (
        <StudentEvaluationDetailModal
          sheet={detailModalData.sheet}
          entry={detailModalData.entry}
          metrics={detailModalData.metrics}
          onClose={() => setDetailModalData(null)}
        />
      )}

      {/* AUDIT LOG MODAL */}
      {showAuditModal && (
        <div
          className="fixed inset-0 z-[60] bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="سجل تدقيق التقييم اليومي"
        >
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-2xl max-h-[85vh] overflow-y-auto shadow-xl">
            <div className="sticky top-0 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-5 py-4 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <History className="w-5 h-5 text-[#C59B27]" />
                <h4 className="font-display text-base font-extrabold text-[#0B1F3A] dark:text-white">
                  سجل التدقيق والمتابعة
                </h4>
              </div>
              <button
                type="button"
                onClick={() => setShowAuditModal(false)}
                aria-label="إغلاق"
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-5 space-y-2.5">
              {activeSheetAuditLogs.length === 0 ? (
                <p className="text-center text-sm text-slate-500 py-8">
                  لا توجد حركات مسجلة في سجل التدقيق بعد.
                </p>
              ) : (
                activeSheetAuditLogs.map((log) => (
                  <div
                    key={log.id}
                    className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 space-y-1"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-extrabold text-[#0B1F3A] dark:text-white">
                        {DAILY_EVAL_AUDIT_ACTION_LABELS[log.action]} · {log.actorName}
                      </span>
                      <span className="text-[11px] text-slate-500 tabular-nums">
                        {formatDateTimeAr(log.createdAt)}
                      </span>
                    </div>
                    <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                      {log.summary}
                    </p>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

