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
  Save,
  Send,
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
  clearLocalDraftKey,
  readLocalDraftMap,
  writeLocalDraftBatch,
  writeLocalDraftEntry,
} from '../../lib/silentLocalDrafts.ts';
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
  QuickColumnFillBar,
  SheetViewControlsBar,
  StudentEvaluationDetailModal,
  StudentFocusEntryCard,
  type DailyEvalEntryMode,
  type DailyEvalMatrixScale,
} from './DailyEvaluationWorkspace.tsx';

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
  const [autoSaveState, setAutoSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const autoSaveTimerRef = useRef<number | null>(null);
  const autoSavingRef = useRef(false);
  const [busyAction, setBusyAction] = useState(false);
  const [bannerMsg, setBannerMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Display & Rapid Entry Controls
  const [matrixScale, setMatrixScale] = useState<DailyEvalMatrixScale>('fit');
  const [entryMode, setEntryMode] = useState<DailyEvalEntryMode>('table');
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [studentSearchQuery, setStudentSearchQuery] = useState('');
  const [showQuickFill, setShowQuickFill] = useState(false);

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
      setDraftEntries([]);
      setHasUnsavedChanges(false);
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
    const draftKey = buildLocalDraftKey({
      kind: 'daily_eval',
      owner: currentAdmin.username,
      yearId: activeSheet.academicYearId,
      classId: activeSheet.classId,
      sectionId: activeSheet.sectionId,
      subjectId: activeSheet.subjectId,
      extra: activeSheet.id,
    });
    const storedDrafts = readLocalDraftMap<Partial<DailyStudentEvaluationEntry>>(draftKey);
    let restoredAny = false;
    const merged = built.map((row) => {
      const saved = storedDrafts[row.studentNationalId]?.value;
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
      };
    });
    lastHydratedSheetRef.current = activeSheet.id;
    setDraftEntries(merged);
    if (sheetChanged) {
      setHasUnsavedChanges(restoredAny);
    }
  }, [activeSheet, entries, students, currentAdmin.username, hasUnsavedChanges]);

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
      });
      setNewPrepTopic('');
      setShowAddPrepInput(false);
      const lastCol = updated.prepColumns[updated.prepColumns.length - 1];
      setBannerMsg({
        type: 'ok',
        text: `تمت إضافة عمود ${lastCol?.label ?? 'التحضير الجديد'} بنجاح.`,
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

  const handlePrepCellChange = (studentNationalId: string, colId: string, val: string) => {
    setDraftEntries((prev) => {
      const next = prev.map((row) =>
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
      const updated = next.find((r) => r.studentNationalId === studentNationalId);
      const dKey = getActiveDailyDraftKey();
      if (dKey && updated) {
        writeLocalDraftEntry(dKey, studentNationalId, {
          prepRatings: updated.prepRatings,
          generalRatings: updated.generalRatings,
          teacherNote: updated.teacherNote,
          noteVisibleToStudent: updated.noteVisibleToStudent,
        });
      }
      return next;
    });
    setHasUnsavedChanges(true);
  };

  const handleGeneralCellChange = (studentNationalId: string, critId: string, val: string) => {
    setDraftEntries((prev) => {
      const next = prev.map((row) =>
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
      const updated = next.find((r) => r.studentNationalId === studentNationalId);
      const dKey = getActiveDailyDraftKey();
      if (dKey && updated) {
        writeLocalDraftEntry(dKey, studentNationalId, {
          prepRatings: updated.prepRatings,
          generalRatings: updated.generalRatings,
          teacherNote: updated.teacherNote,
          noteVisibleToStudent: updated.noteVisibleToStudent,
        });
      }
      return next;
    });
    setHasUnsavedChanges(true);
  };

  const handleInlineNoteChange = (
    studentNationalId: string,
    noteText: string,
    visibleToStudent: boolean
  ) => {
    setDraftEntries((prev) => {
      const next = prev.map((row) =>
        row.studentNationalId === studentNationalId
          ? {
              ...row,
              teacherNote: noteText,
              noteVisibleToStudent: visibleToStudent,
            }
          : row
      );
      const updated = next.find((r) => r.studentNationalId === studentNationalId);
      const dKey = getActiveDailyDraftKey();
      if (dKey && updated) {
        writeLocalDraftEntry(dKey, studentNationalId, {
          prepRatings: updated.prepRatings,
          generalRatings: updated.generalRatings,
          teacherNote: updated.teacherNote,
          noteVisibleToStudent: updated.noteVisibleToStudent,
        });
      }
      return next;
    });
    setHasUnsavedChanges(true);
  };

  const handleBulkFillColumn = (params: {
    targetKind: 'prep' | 'general';
    targetId: string;
    targetLabel: string;
    value: string | null;
    onlyUnrated: boolean;
  }) => {
    const visibleIds = new Set(filteredDraftEntries.map((r) => r.studentNationalId));
    let updatedCount = 0;
    const bulkDrafts: Record<string, Partial<DailyStudentEvaluationEntry>> = {};
    const nextEntries = draftEntries.map((row) => {
      if (!visibleIds.has(row.studentNationalId)) return row;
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
        bulkDrafts[row.studentNationalId] = {
          prepRatings: updatedRow.prepRatings,
          generalRatings: updatedRow.generalRatings,
          teacherNote: updatedRow.teacherNote,
          noteVisibleToStudent: updatedRow.noteVisibleToStudent,
        };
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
      bulkDrafts[row.studentNationalId] = {
        prepRatings: updatedRow.prepRatings,
        generalRatings: updatedRow.generalRatings,
        teacherNote: updatedRow.teacherNote,
        noteVisibleToStudent: updatedRow.noteVisibleToStudent,
      };
      return updatedRow;
    });

    if (updatedCount > 0) {
      const dKey = getActiveDailyDraftKey();
      if (dKey) {
        writeLocalDraftBatch(dKey, bulkDrafts);
      }
      setDraftEntries(nextEntries);
      setHasUnsavedChanges(true);
      setBannerMsg({
        type: 'ok',
        text: `تم تحديث ${params.targetLabel} لـ ${updatedCount} طالب وسيتم الحفظ تلقائياً في الخلفية.`,
      });
    } else {
      setBannerMsg({
        type: 'ok',
        text: `لا توجد خانات مطابقة للتحديث في ${params.targetLabel}.`,
      });
    }
  };

  const handleSaveEntries = async (silent = false) => {
    if (!activeTeacherSheet || autoSavingRef.current) return null;
    autoSavingRef.current = true;
    const dKey = getActiveDailyDraftKey();
    if (!silent) {
      setAutoSaveState('saving');
      setBusyAction(true);
      setBannerMsg(null);
    }
    try {
      const res = await saveDailyEvalSheetEntries({
        admin: currentAdmin,
        sheet: activeTeacherSheet,
        entriesDraft: draftEntries,
      });
      if (dKey) {
        clearLocalDraftKey(dKey);
      }
      setHasUnsavedChanges(false);
      setAutoSaveState('saved');
      if (!silent) {
        setBannerMsg({ type: 'ok', text: 'تم حفظ التقييمات والملاحظات بنجاح.' });
      }
      return res;
    } catch (err) {
      setAutoSaveState(silent ? 'saved' : 'error');
      if (!silent) {
        setBannerMsg({
          type: 'err',
          text: err instanceof Error ? err.message : 'تعذر حفظ التقييمات.',
        });
      }
      return null;
    } finally {
      autoSavingRef.current = false;
      if (!silent) setBusyAction(false);
    }
  };

  // Silent background debounced save on every daily evaluation edit (never auto-publishes or disrupts input)
  useEffect(() => {
    if (!hasUnsavedChanges || !activeTeacherSheet || isTeacherReadOnly) return;
    if (autoSaveTimerRef.current !== null) {
      window.clearTimeout(autoSaveTimerRef.current);
    }
    autoSaveTimerRef.current = window.setTimeout(() => {
      void handleSaveEntries(true);
    }, 900);
    return () => {
      if (autoSaveTimerRef.current !== null) {
        window.clearTimeout(autoSaveTimerRef.current);
      }
    };
  }, [hasUnsavedChanges, draftEntries, activeTeacherSheet, isTeacherReadOnly]);

  // Flush daily evaluation silently on app close / tab switch
  useEffect(() => {
    if (!activeTeacherSheet || isTeacherReadOnly) return;
    const flushDaily = () => {
      if (autoSaveTimerRef.current !== null) {
        window.clearTimeout(autoSaveTimerRef.current);
        autoSaveTimerRef.current = null;
      }
      if (hasUnsavedChanges) {
        void handleSaveEntries(true);
      }
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flushDaily();
    };
    window.addEventListener('pagehide', flushDaily);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pagehide', flushDaily);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [activeTeacherSheet, isTeacherReadOnly, hasUnsavedChanges]);

  const handlePublishStatus = async (targetStatus: 'approved' | 'published') => {
    if (!activeTeacherSheet) return;
    setBusyAction(true);
    setBannerMsg(null);
    try {
      let currentSheet = activeTeacherSheet;
      let currentEntries = draftEntries;
      if (hasUnsavedChanges) {
        const saved = await saveDailyEvalSheetEntries({
          admin: currentAdmin,
          sheet: activeTeacherSheet,
          entriesDraft: draftEntries,
          summaryNote: 'حفظ التغييرات قبل الاعتماد والنشر',
        });
        currentSheet = saved.sheet;
        currentEntries = saved.entries;
        setHasUnsavedChanges(false);
      }

      await approveAndPublishDailyEvalSheet({
        admin: currentAdmin,
        sheet: currentSheet,
        targetStatus,
        entries: currentEntries,
      });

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
    const updatedDraft = draftEntries.map((row) =>
      row.studentNationalId === noteModalStudent.studentNationalId
        ? {
            ...row,
            teacherNote: noteDraftText.trim(),
            noteVisibleToStudent: noteDraftVisible,
          }
        : row
    );
    setDraftEntries(updatedDraft);
    setNoteModalStudent(null);

    setBusyAction(true);
    try {
      await saveDailyEvalSheetEntries({
        admin: currentAdmin,
        sheet: activeTeacherSheet,
        entriesDraft: updatedDraft,
        summaryNote: `تحديث ملاحظة الطالب ${noteModalStudent.studentFullName}`,
      });
      setHasUnsavedChanges(false);
      setBannerMsg({
        type: 'ok',
        text: `تم حفظ ملاحظة الطالب ${noteModalStudent.studentFullName}.`,
      });
    } catch (err) {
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
        <div className="space-y-4">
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
              {/* Compact Filter Bar */}
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2">
                <div className="space-y-1">
                  <label htmlFor="de-subject-select" className="block text-[11px] font-bold text-slate-600 dark:text-slate-400">
                    المادة
                  </label>
                  <select
                    id="de-subject-select"
                    value={selectedSubjectId}
                    onChange={(e) => setSelectedSubjectId(Number(e.target.value))}
                    className="w-full min-h-[36px] px-2.5 py-1 text-xs font-bold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-[#0B1F3A] dark:text-white cursor-pointer"
                  >
                    {availableSubjects.map((sub) => (
                      <option key={sub.id} value={sub.id}>
                        {sub.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <label htmlFor="de-class-select" className="block text-[11px] font-bold text-slate-600 dark:text-slate-400">
                    الصف
                  </label>
                  <select
                    id="de-class-select"
                    value={selectedClassId}
                    onChange={(e) => setSelectedClassId(Number(e.target.value))}
                    className="w-full min-h-[36px] px-2.5 py-1 text-xs font-bold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-[#0B1F3A] dark:text-white cursor-pointer"
                  >
                    {availableClassesForSubject.map((cls) => (
                      <option key={cls.id} value={cls.id}>
                        {cls.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <label htmlFor="de-section-select" className="block text-[11px] font-bold text-slate-600 dark:text-slate-400">
                    الشعبة
                  </label>
                  <select
                    id="de-section-select"
                    value={selectedSectionId}
                    onChange={(e) => setSelectedSectionId(Number(e.target.value))}
                    className="w-full min-h-[36px] px-2.5 py-1 text-xs font-bold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-[#0B1F3A] dark:text-white cursor-pointer"
                  >
                    {availableSectionsForScope.map((sec) => (
                      <option key={sec.id} value={sec.id}>
                        {sec.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <label htmlFor="de-semester-select" className="block text-[11px] font-bold text-slate-600 dark:text-slate-400">
                    الفصل
                  </label>
                  <select
                    id="de-semester-select"
                    value={selectedSemester}
                    onChange={(e) => setSelectedSemester(e.target.value as DailyEvalSemester)}
                    className="w-full min-h-[36px] px-2.5 py-1 text-xs font-bold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-[#0B1F3A] dark:text-white cursor-pointer"
                  >
                    <option value="sem1">{DAILY_EVAL_SEMESTER_LABELS.sem1}</option>
                    <option value="sem2">{DAILY_EVAL_SEMESTER_LABELS.sem2}</option>
                  </select>
                </div>

                <div className="space-y-1 col-span-2 sm:col-span-1">
                  <label htmlFor="de-month-select" className="block text-[11px] font-bold text-slate-600 dark:text-slate-400">
                    الشهر
                  </label>
                  <select
                    id="de-month-select"
                    value={selectedMonth}
                    onChange={(e) => setSelectedMonth(e.target.value as DailyEvalMonth)}
                    className="w-full min-h-[36px] px-2.5 py-1 text-xs font-bold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-[#0B1F3A] dark:text-white cursor-pointer"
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
                <div
                  className={
                    isFullscreen
                      ? 'fixed inset-0 z-50 bg-slate-50 dark:bg-slate-950 p-3 sm:p-5 pb-20 overflow-y-auto space-y-3'
                      : 'space-y-3'
                  }
                >
                  {isFullscreen && bannerMsg && (
                    <div
                      role={bannerMsg.type === 'err' ? 'alert' : 'status'}
                      className={`flex items-center justify-between gap-3 p-3 rounded-xl border text-xs sm:text-sm font-semibold ${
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
                  {/* Compact Sheet Toolbar */}
                  <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-3.5 py-2.5 flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
                    <div className="flex flex-wrap items-center gap-2 min-w-0">
                      <span className="font-display text-sm font-extrabold text-[#0B1F3A] dark:text-white truncate">
                        {activeTeacherSheet.subjectName} · {activeTeacherSheet.className} ({activeTeacherSheet.sectionName})
                      </span>
                      <span className={`px-2 py-0.5 rounded border text-[10.5px] font-bold ${STATUS_BADGE_CLASSES[activeTeacherSheet.status]}`}>
                        {DAILY_EVAL_STATUS_LABELS[activeTeacherSheet.status]}
                      </span>
                      {autoSaveState === 'saving' ? (
                        <span className="px-2 py-0.5 rounded bg-blue-50 text-[#1E4E8C] border border-blue-200 text-[10.5px] font-bold">
                          جارٍ الحفظ...
                        </span>
                      ) : autoSaveState === 'saved' ? (
                        <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200 text-[10.5px] font-bold">
                          تم الحفظ
                        </span>
                      ) : autoSaveState === 'error' ? (
                        <span className="px-2 py-0.5 rounded bg-rose-50 text-rose-800 border border-rose-200 text-[10.5px] font-bold">
                          فشل الحفظ
                        </span>
                      ) : hasUnsavedChanges ? (
                        <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-900 text-[10.5px] font-bold">
                          جارٍ الحفظ...
                        </span>
                      ) : null}
                    </div>

                    {!isTeacherReadOnly && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        {!showAddPrepInput ? (
                          <button
                            type="button"
                            disabled={busyAction}
                            onClick={() => setShowAddPrepInput(true)}
                            className="min-h-[34px] inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#C59B27]/15 hover:bg-[#C59B27]/25 border border-[#C59B27]/40 text-[#0B1F3A] dark:text-[#f2d06b] text-xs font-extrabold cursor-pointer whitespace-nowrap"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            <span>تحضير {activeTeacherSheet.prepColumns.length + 1}</span>
                          </button>
                        ) : (
                          <div className="flex items-center gap-1 bg-slate-50 dark:bg-slate-800 p-0.5 rounded-lg border border-slate-200 dark:border-slate-700">
                            <input
                              type="text"
                              value={newPrepTopic}
                              onChange={(e) => setNewPrepTopic(e.target.value)}
                              placeholder={`عنوان تحضير ${activeTeacherSheet.prepColumns.length + 1}`}
                              className="min-h-[30px] px-2 py-1 text-xs rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-[#0B1F3A] dark:text-white w-36"
                            />
                            <button
                              type="button"
                              disabled={busyAction}
                              onClick={() => void handleAddPrepColumn()}
                              className="min-h-[30px] px-2.5 py-1 rounded bg-[#0B1F3A] text-white text-xs font-bold cursor-pointer whitespace-nowrap"
                            >
                              إضافة
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setShowAddPrepInput(false);
                                setNewPrepTopic('');
                              }}
                              aria-label="إلغاء"
                              className="p-1 text-slate-500 hover:text-slate-800 cursor-pointer"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}

                        <button
                          type="button"
                          disabled={busyAction}
                          onClick={() => void handleSaveEntries(false)}
                          className="min-h-[34px] inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white text-xs font-bold cursor-pointer disabled:opacity-50 whitespace-nowrap"
                        >
                          <Save className="w-3.5 h-3.5 text-[#C59B27]" />
                          <span>حفظ</span>
                        </button>

                        <button
                          type="button"
                          disabled={busyAction}
                          onClick={() => void handlePublishStatus('published')}
                          className="min-h-[34px] inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer disabled:opacity-50 whitespace-nowrap"
                        >
                          <Send className="w-3.5 h-3.5" />
                          <span>نشر</span>
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Display Mode Controls + Search + Collapsible Quick Fill */}
                  <SheetViewControlsBar
                    readOnly={isTeacherReadOnly}
                    entryMode={entryMode}
                    onEntryModeChange={setEntryMode}
                    matrixScale={matrixScale}
                    onMatrixScaleChange={setMatrixScale}
                    isFullscreen={isFullscreen}
                    onToggleFullscreen={() => setIsFullscreen((prev) => !prev)}
                    searchQuery={studentSearchQuery}
                    onSearchQueryChange={setStudentSearchQuery}
                    filteredCount={filteredDraftEntries.length}
                    totalCount={draftEntries.length}
                    showQuickFill={showQuickFill}
                    onToggleQuickFill={() => setShowQuickFill((prev) => !prev)}
                  />

                  {/* Collapsible Bulk Quick Column Fill Bar (Table Mode only) */}
                  {entryMode === 'table' && !isTeacherReadOnly && showQuickFill && (
                    <QuickColumnFillBar
                      key={`${activeTeacherSheet.id}:${activeTeacherSheet.prepColumns.length}`}
                      sheet={activeTeacherSheet}
                      busy={busyAction}
                      onBulkFillColumn={handleBulkFillColumn}
                    />
                  )}

                  {/* Interactive Roster Matrix OR Rapid Student-by-Student Focus Entry */}
                  {entryMode === 'focus' ? (
                    <StudentFocusEntryCard
                      key={activeTeacherSheet.id}
                      sheet={activeTeacherSheet}
                      entries={filteredDraftEntries}
                      readOnly={isTeacherReadOnly}
                      busy={busyAction}
                      onPrepChange={handlePrepCellChange}
                      onGeneralChange={handleGeneralCellChange}
                      onInlineNoteChange={handleInlineNoteChange}
                      onViewStudentReport={(entry, metrics) =>
                        setDetailModalData({ sheet: activeTeacherSheet, entry, metrics })
                      }
                    />
                  ) : (
                    <EvaluationMatrixTable
                      sheet={activeTeacherSheet}
                      entries={filteredDraftEntries}
                      readOnly={isTeacherReadOnly}
                      busy={busyAction}
                      matrixScale={matrixScale}
                      isFullscreen={isFullscreen}
                      onPrepChange={handlePrepCellChange}
                      onGeneralChange={handleGeneralCellChange}
                      onRemovePrepColumn={(colId, label) => void handleRemovePrepColumn(colId, label)}
                      onEditNote={(entry) => {
                        setNoteModalStudent(entry);
                        setNoteDraftText(entry.teacherNote || '');
                        setNoteDraftVisible(entry.noteVisibleToStudent !== false);
                      }}
                      onViewStudentReport={(entry, metrics) =>
                        setDetailModalData({ sheet: activeTeacherSheet, entry, metrics })
                      }
                    />
                  )}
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
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7 gap-3">
            <div className="space-y-1">
              <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300">الصف</label>
              <select
                value={selectedClassId}
                onChange={(e) => {
                  setSelectedClassId(Number(e.target.value));
                  setSelectedSectionId(0);
                }}
                className="w-full min-h-[38px] px-2.5 text-xs font-bold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-[#0B1F3A] dark:text-white"
              >
                <option value={0}>جميع الصفوف</option>
                {yearClasses.map((cls) => (
                  <option key={cls.id} value={cls.id}>
                    {cls.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300">الشعبة</label>
              <select
                value={selectedSectionId}
                onChange={(e) => setSelectedSectionId(Number(e.target.value))}
                className="w-full min-h-[38px] px-2.5 text-xs font-bold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-[#0B1F3A] dark:text-white"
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

            <div className="space-y-1">
              <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300">المادة</label>
              <select
                value={selectedSubjectId}
                onChange={(e) => setSelectedSubjectId(Number(e.target.value))}
                className="w-full min-h-[38px] px-2.5 text-xs font-bold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-[#0B1F3A] dark:text-white"
              >
                <option value={0}>جميع المواد</option>
                {yearSubjects.map((sub) => (
                  <option key={sub.id} value={sub.id}>
                    {sub.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300">المدرس</label>
              <select
                value={adminTeacherFilter}
                onChange={(e) => setAdminTeacherFilter(e.target.value)}
                className="w-full min-h-[38px] px-2.5 text-xs font-bold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-[#0B1F3A] dark:text-white"
              >
                <option value="all">جميع المدرسين</option>
                {uniqueTeachersInSheets.map((t) => (
                  <option key={t.username} value={t.username}>
                    {t.fullName}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300">الفصل الدراسي</label>
              <select
                value={adminSemesterFilter}
                onChange={(e) => setAdminSemesterFilter(e.target.value as DailyEvalSemester | 'all')}
                className="w-full min-h-[38px] px-2.5 text-xs font-bold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-[#0B1F3A] dark:text-white"
              >
                <option value="all">الفصلان</option>
                <option value="sem1">{DAILY_EVAL_SEMESTER_LABELS.sem1}</option>
                <option value="sem2">{DAILY_EVAL_SEMESTER_LABELS.sem2}</option>
              </select>
            </div>

            <div className="space-y-1">
              <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300">الشهر</label>
              <select
                value={adminMonthFilter}
                onChange={(e) => setAdminMonthFilter(e.target.value as DailyEvalMonth | 'all')}
                className="w-full min-h-[38px] px-2.5 text-xs font-bold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-[#0B1F3A] dark:text-white"
              >
                <option value="all">الشهران</option>
                <option value="m1">{DAILY_EVAL_MONTH_LABELS.m1}</option>
                <option value="m2">{DAILY_EVAL_MONTH_LABELS.m2}</option>
              </select>
            </div>

            <div className="space-y-1">
              <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300">الحالة</label>
              <select
                value={adminStatusFilter}
                onChange={(e) => setAdminStatusFilter(e.target.value)}
                className="w-full min-h-[38px] px-2.5 text-xs font-bold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-[#0B1F3A] dark:text-white"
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

