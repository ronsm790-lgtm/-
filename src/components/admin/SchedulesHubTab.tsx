import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Archive,
  ArchiveRestore,
  Armchair,
  BookOpen,
  CalendarCheck2,
  CalendarClock,
  CalendarRange,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  Eye,
  EyeOff,
  FilePlus2,
  History,
  ImageDown,
  Info,
  Pencil,
  Plus,
  Printer,
  ShieldAlert,
  Sparkles,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import { apiFetch } from '../../lib/api.ts';
import {
  exportElementsAsPdf,
  exportElementsAsPngFiles,
  printElementsAsImages,
} from '../../lib/exportImage.ts';
import { formatFirestoreUiError } from '../../lib/firebase.ts';
import { auditTeacherAndScheduleIntegrity } from '../../lib/validationRules.ts';
import { ExamMaterialSheet } from '../ExamMaterialSheet.tsx';
import { OfficialSheetHeader, PrincipalSignature } from '../ReportCard.tsx';
import { ResponsiveSheetFrame } from '../ui/ResponsiveSheetFrame.tsx';
import {
  buildDefaultWeeklyConfig,
  buildExamScheduleSubjectRows,
  canEditExamMaterial,
  DAY_OF_WEEK_LABELS,
  detectExamScheduleConflicts,
  EXAM_STATUS_LABELS,
  filterExamScheduleForStaff,
  filterWeeklyScheduleForStaff,
  formatExamScheduleNotesCell,
  formatTimeTo12Hour,
  getArabicWeekdayFromDate,
  inferExamTypeFromName,
  isMonthlyExamForSchedule,
  normalizeExamInstructionsScopeKey,
  normalizeExamMaterialInput,
  planCopyWeeklyDaySlots,
  resolveExamInstructions,
  SCHEDULE_REVISION_ACTION_LABELS,
  validateExamScheduleInput,
  WEEKDAYS_SUNDAY_TO_THURSDAY,
} from '../../lib/scheduleRules.ts';
import {
  archiveExamScheduleGroup,
  deleteExamScheduleEntry,
  deleteWeeklyScheduleSlot,
  postponeOrCancelExamSchedule,
  publishExamScheduleGroup,
  publishWeeklyScheduleForScope,
  saveExamScheduleBatch,
  saveWeeklyScheduleBatch,
  subscribeToExamScheduleConfigs,
  subscribeToExamSchedules,
  subscribeToScheduleRevisions,
  subscribeToWeeklyScheduleConfigs,
  subscribeToWeeklySchedules,
  toggleExamSchedulePublish,
  updateExamScheduleGroupMaterials,
  upsertExamScheduleEntry,
  upsertExamScheduleInstructions,
  upsertWeeklyScheduleConfig,
  upsertWeeklyScheduleSlot,
} from '../../lib/schedulesService.ts';
import type {
  AdminUser,
  DayOfWeekKey,
  Exam,
  ExamScheduleConfig,
  ExamScheduleEntry,
  ExamScheduleTypeKey,
  ScheduleRevisionLog,
  SchoolClass,
  SchoolSettings,
  Section,
  Student,
  Subject,
  WeeklyScheduleConfig,
  WeeklyScheduleEntry,
} from '../../types/school.ts';
import { ExamSeatingTab } from './ExamSeatingTab.tsx';
import { SectionIconBadge } from './SectionIconBadge.tsx';

interface SchedulesHubTabProps {
  currentAdmin: AdminUser;
  classes: SchoolClass[];
  sections: Section[];
  subjects: Subject[];
  exams?: Exam[];
  students?: Student[];
  selectedYearId: number | null;
  settings: SchoolSettings;
  lockedSubTab?: 'weekly' | 'exams';
  initialSubTab?: ScheduleSubTab;
}

type ScheduleSubTab = 'weekly' | 'exams' | 'revisions';

interface ExamBatchDraftRow {
  rowKey: string;
  existingId?: string;
  existingCreatedAt?: string;
  subjectId: number;
  subjectName: string;
  subdivisionKey: string | null;
  examDate: string;
  startTime: string;
  endTime: string;
  room: string;
  notes: string;
  examMaterial?: string;
}

export function SchedulesHubTab({
  currentAdmin,
  classes,
  sections,
  subjects,
  exams = [],
  students = [],
  selectedYearId,
  settings,
  lockedSubTab,
  initialSubTab,
}: SchedulesHubTabProps) {
  const effectiveYearId = selectedYearId ?? 1;
  const isTeacher = currentAdmin.role === 'teacher';
  const isOwner = currentAdmin.role === 'owner';
  const isManager = currentAdmin.role === 'owner' || currentAdmin.role === 'supervisor';
  const canEditSchedules = isManager || Boolean(currentAdmin.permissions?.manageSchedules);
  const canEditExamMaterialFlag = canEditExamMaterial(currentAdmin.role);

  const [subTab, setSubTab] = useState<ScheduleSubTab>(
    lockedSubTab ?? initialSubTab ?? 'weekly'
  );
  const [examsWorkspaceMode, setExamsWorkspaceMode] = useState<'schedules' | 'seating'>('schedules');

  useEffect(() => {
    if (lockedSubTab) {
      setSubTab(lockedSubTab);
      if (lockedSubTab === 'weekly') setExamsWorkspaceMode('schedules');
    } else if (initialSubTab) {
      setSubTab(initialSubTab);
    }
  }, [lockedSubTab, initialSubTab]);

  const [weeklyAll, setWeeklyAll] = useState<WeeklyScheduleEntry[]>([]);
  const [weeklyConfigs, setWeeklyConfigs] = useState<WeeklyScheduleConfig[]>([]);
  const [examsAll, setExamsAll] = useState<ExamScheduleEntry[]>([]);
  const [examConfigs, setExamConfigs] = useState<ExamScheduleConfig[]>([]);
  const [revisions, setRevisions] = useState<ScheduleRevisionLog[]>([]);
  const [staffTeachers, setStaffTeachers] = useState<AdminUser[]>([]);
  const [staffTeachersLoaded, setStaffTeachersLoaded] = useState(false);
  const [showIntegrityDetails, setShowIntegrityDetails] = useState(false);

  const [filterClassId, setFilterClassId] = useState<string>(classes[0] ? String(classes[0].id) : '');
  const [filterSectionId, setFilterSectionId] = useState<string>('');

  // Direct In-Table Cell Editor State (Subject & Form Number only)
  const [directCellModal, setDirectCellModal] = useState<{
    day: DayOfWeekKey;
    periodNumber: number;
    existingSlot?: WeeklyScheduleEntry;
    subjectId: string;
    formNumber: string;
  } | null>(null);
  const [showBulkCopyTools, setShowBulkCopyTools] = useState(false);

  // Weekly Config Draft State (lessons count & form number)
  const [cfgLessonsCount, setCfgLessonsCount] = useState(6);
  const [cfgFormNumber, setCfgFormNumber] = useState('1');

  // Weekly Bulk Copy Tools State
  const [copyFromDay, setCopyFromDay] = useState<DayOfWeekKey>('sunday');
  const [copyToDay, setCopyToDay] = useState<DayOfWeekKey>('monday');
  const weeklySheetRef = useRef<HTMLDivElement | null>(null);
  const [weeklyExportingType, setWeeklyExportingType] = useState<'print' | 'pdf' | 'png' | null>(null);

  // Exam Batch Builder State (Linked Exam -> Complete Multi-Subject Schedule)
  const activeExamsForYear = useMemo(
    () =>
      exams
        .filter((e) => e.isActive !== false && (!e.academicYearId || e.academicYearId === effectiveYearId))
        .sort((a, b) => a.displayOrder - b.displayOrder),
    [effectiveYearId, exams]
  );

  const [exSelectedExamId, setExSelectedExamId] = useState<string>(() =>
    activeExamsForYear[0] ? String(activeExamsForYear[0].id) : 'custom'
  );
  const [exCustomTitle, setExCustomTitle] = useState('امتحان الشهر الأول');
  const [exClassId, setExClassId] = useState<string>(classes[0] ? String(classes[0].id) : '');
  const [exSectionId, setExSectionId] = useState<string>('all');
  const [exDefaultStartTime, setExDefaultStartTime] = useState('');
  const [exDefaultEndTime, setExDefaultEndTime] = useState('');
  const [exBatchStartDate, setExBatchStartDate] = useState(() =>
    new Date().toISOString().slice(0, 10)
  );
  const [exBatchRows, setExBatchRows] = useState<ExamBatchDraftRow[]>([]);
  const [exManualSubjectId, setExManualSubjectId] = useState<string>('');
  const [exManualSubjectLabel, setExManualSubjectLabel] = useState<string>('');
  const [exNotifyStudents, setExNotifyStudents] = useState(true);

  // Single Exam Row Inline Edit Modal/Card State
  const [editingExamEntry, setEditingExamEntry] = useState<ExamScheduleEntry | null>(null);
  const [editSingleDate, setEditSingleDate] = useState('');
  const [editSingleStart, setEditSingleStart] = useState('');
  const [editSingleEnd, setEditSingleEnd] = useState('');
  const [editSingleRoom, setEditSingleRoom] = useState('');
  const [editSingleNotes, setEditSingleNotes] = useState('');
  const [editSingleExamMaterial, setEditSingleExamMaterial] = useState('');

  // Exam Material (Syllabus) Editor Modal State (Administration Only)
  const [materialEditorGroup, setMaterialEditorGroup] = useState<{
    key: string;
    examId: number | null;
    examTitle: string;
    classId: number;
    className: string;
    sectionId: number | null;
    sectionName: string | null;
    entries: ExamScheduleEntry[];
  } | null>(null);
  const [materialDrafts, setMaterialDrafts] = useState<Record<string, string>>({});
  const [materialNotifyStudents, setMaterialNotifyStudents] = useState(true);

  // Exam List Filters (Active vs Archived) — kept separate from Exam Batch Builder class state
  const [examArchiveFilter, setExamArchiveFilter] = useState<'active' | 'archived'>('active');
  const [filterExamName, setFilterExamName] = useState<string>('all');
  const [filterDirectoryClassId, setFilterDirectoryClassId] = useState<string>('');

  // Postpone / Cancel Modal State
  const [actionModalExam, setActionModalExam] = useState<{
    entry: ExamScheduleEntry;
    mode: 'postponed' | 'cancelled';
  } | null>(null);
  const [actionNewDate, setActionNewDate] = useState('');
  const [actionNewStartTime, setActionNewStartTime] = useState('');
  const [actionNewEndTime, setActionNewEndTime] = useState('');
  const [actionReason, setActionReason] = useState('');
  const [actionNotify, setActionNotify] = useState(true);

  // Exam Instructions State (Manager / Owner Only)
  const [instructionsScopeTitle, setInstructionsScopeTitle] = useState<string>('default');
  const [instructionsDraft, setInstructionsDraft] = useState<string>('');

  // Feedback & Official A4 Print / PDF / PNG Preview State
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [previewState, setPreviewState] = useState<{
    kind: 'weekly' | 'exam_group' | 'exam_draft' | 'exam_material';
    title: string;
    className: string;
    sectionName: string | null;
    rows?: ExamBatchDraftRow[];
    entries?: ExamScheduleEntry[];
    examGroupRef?: {
      key: string;
      examId: number | null;
      examTitle: string;
      classId: number;
      className: string;
      sectionId: number | null;
      sectionName: string | null;
      entries: ExamScheduleEntry[];
    };
  } | null>(null);
  const [exportingPdf, setExportingPdf] = useState(false);
  const printSheetRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const u1 = subscribeToWeeklySchedules(setWeeklyAll);
    const u2 = subscribeToExamSchedules(setExamsAll);
    const u3 = subscribeToScheduleRevisions(setRevisions);
    const u4 = subscribeToWeeklyScheduleConfigs(setWeeklyConfigs);
    const u5 = subscribeToExamScheduleConfigs(setExamConfigs);
    return () => {
      u1();
      u2();
      u3();
      u4();
      u5();
    };
  }, []);

  useEffect(() => {
    if (!isManager) return;
    let mounted = true;
    apiFetch<{ users: AdminUser[] }>(
      `/api/admin/users${effectiveYearId ? `?yearId=${effectiveYearId}` : ''}`
    )
      .then((res) => {
        if (!mounted) return;
        setStaffTeachers((res.users ?? []).filter((u) => u.role === 'teacher' && u.isActive));
        setStaffTeachersLoaded(true);
      })
      .catch(() => {
        if (mounted) setStaffTeachersLoaded(true);
      });
    return () => {
      mounted = false;
    };
  }, [effectiveYearId, isManager]);

  useEffect(() => {
    if (classes[0]) {
      if (!filterClassId) setFilterClassId(String(classes[0].id));
      if (!exClassId) setExClassId(String(classes[0].id));
    }
  }, [classes, exClassId, filterClassId]);

  // Keep linked exam selection synced with available exams list
  useEffect(() => {
    if (
      activeExamsForYear.length > 0 &&
      exSelectedExamId === 'custom' &&
      !exCustomTitle.trim()
    ) {
      setExSelectedExamId(String(activeExamsForYear[0].id));
    }
  }, [activeExamsForYear, exCustomTitle, exSelectedExamId]);

  const weeklySubjectsForFilterClass = useMemo(
    () =>
      subjects.filter(
        (s) => s.isActive && (s.classId === null || s.classId === Number(filterClassId))
      ),
    [filterClassId, subjects]
  );

  const weeklySectionsForFilterClass = useMemo(
    () => sections.filter((s) => s.classId === Number(filterClassId) && s.isActive !== false),
    [filterClassId, sections]
  );

  // Default manager filterSectionId to the first active section of the selected class (strict per-section timetable)
  useEffect(() => {
    if (!isManager) return;
    if (weeklySectionsForFilterClass.length > 0) {
      const exists = weeklySectionsForFilterClass.some(
        (s) => String(s.id) === filterSectionId
      );
      if (!exists) {
        setFilterSectionId(String(weeklySectionsForFilterClass[0].id));
      }
    } else {
      setFilterSectionId('');
    }
  }, [filterClassId, isManager, weeklySectionsForFilterClass, filterSectionId]);

  const resolvedFilterSectionId = useMemo(
    () => (filterSectionId && filterSectionId !== 'all' ? Number(filterSectionId) : null),
    [filterSectionId]
  );

  // Resolve persisted WeeklyScheduleConfig for active (year, class, section)
  const persistedScopeConfig = useMemo(() => {
    const clsId = Number(filterClassId);
    const secId = resolvedFilterSectionId;
    if (!clsId) return null;
    const exact = weeklyConfigs.find(
      (c) =>
        c.academicYearId === effectiveYearId &&
        c.classId === clsId &&
        c.sectionId === secId
    );
    if (exact) return exact;
    const classWide = weeklyConfigs.find(
      (c) =>
        c.academicYearId === effectiveYearId &&
        c.classId === clsId &&
        c.sectionId === null
    );
    return classWide ?? buildDefaultWeeklyConfig({ academicYearId: effectiveYearId, classId: clsId, sectionId: secId });
  }, [effectiveYearId, filterClassId, resolvedFilterSectionId, weeklyConfigs]);

  useEffect(() => {
    if (!persistedScopeConfig) return;
    setCfgLessonsCount(persistedScopeConfig.lessonsCount || 6);
    setCfgFormNumber((persistedScopeConfig.formNumber || '').trim() || '1');
  }, [persistedScopeConfig]);

  const examFormSubjects = useMemo(
    () =>
      subjects.filter(
        (s) => s.isActive && (s.classId === null || s.classId === Number(exClassId))
      ),
    [exClassId, subjects]
  );

  const examFormSections = useMemo(
    () => sections.filter((s) => s.classId === Number(exClassId) && s.isActive !== false),
    [exClassId, sections]
  );

  useEffect(() => {
    if (
      examFormSubjects.length > 0 &&
      !examFormSubjects.some((s) => String(s.id) === exManualSubjectId)
    ) {
      setExManualSubjectId(String(examFormSubjects[0].id));
    }
  }, [exManualSubjectId, examFormSubjects]);

  const selectedLinkedExamObj = useMemo(
    () => activeExamsForYear.find((e) => String(e.id) === exSelectedExamId) ?? null,
    [activeExamsForYear, exSelectedExamId]
  );

  const resolvedExamTitle = useMemo(() => {
    if (selectedLinkedExamObj) return selectedLinkedExamObj.name;
    return exCustomTitle.trim() || 'امتحان';
  }, [exCustomTitle, selectedLinkedExamObj]);

  const resolvedExamType: ExamScheduleTypeKey = useMemo(
    () => inferExamTypeFromName(resolvedExamTitle),
    [resolvedExamTitle]
  );

  const resolvedIsMonthlyExam = useMemo(
    () => isMonthlyExamForSchedule(resolvedExamTitle, resolvedExamType),
    [resolvedExamTitle, resolvedExamType]
  );

  // Scoped datasets for current academic year
  const yearWeeklyAll = useMemo(
    () => weeklyAll.filter((w) => w.academicYearId === effectiveYearId),
    [effectiveYearId, weeklyAll]
  );

  const roleScopedWeekly = useMemo(
    () => filterWeeklyScheduleForStaff(yearWeeklyAll, currentAdmin),
    [currentAdmin, yearWeeklyAll]
  );

  const roleScopedExams = useMemo(
    () =>
      filterExamScheduleForStaff(
        examsAll.filter((e) => e.academicYearId === effectiveYearId),
        currentAdmin
      ),
    [currentAdmin, effectiveYearId, examsAll]
  );

  const visibleWeekly = useMemo(() => {
    return roleScopedWeekly.filter((w) => {
      if (isManager && filterClassId && w.classId !== Number(filterClassId)) return false;
      if (isManager && resolvedFilterSectionId !== null) {
        if (w.sectionId !== resolvedFilterSectionId) return false;
      }
      return true;
    });
  }, [filterClassId, isManager, resolvedFilterSectionId, roleScopedWeekly]);

  // Comprehensive schedule & subject integrity audit
  const scheduleIntegrityIssues = useMemo(() => {
    if (!isManager || !staffTeachersLoaded) return [];
    return auditTeacherAndScheduleIntegrity({
      users: staffTeachers,
      classes,
      sections,
      subjects,
      weeklyEntries: weeklyAll,
      examEntries: examsAll,
      academicYearId: effectiveYearId,
    });
  }, [
    classes,
    effectiveYearId,
    examsAll,
    isManager,
    sections,
    staffTeachers,
    staffTeachersLoaded,
    subjects,
    weeklyAll,
  ]);

  const periodNumbers = useMemo(
    () => Array.from({ length: Math.max(1, Math.min(10, cfgLessonsCount)) }, (_, idx) => idx + 1),
    [cfgLessonsCount]
  );

  const batchConflicts = useMemo(() => {
    const clsId = Number(exClassId);
    const secId = exSectionId === 'all' ? null : Number(exSectionId);
    return detectExamScheduleConflicts(
      exBatchRows.map((r) => ({
        id: r.existingId || r.rowKey,
        subjectName: r.subjectName,
        examDate: r.examDate,
        startTime: r.startTime,
        endTime: r.endTime,
        classId: clsId,
        sectionId: secId,
        status: 'scheduled',
      }))
    );
  }, [exBatchRows, exClassId, exSectionId]);

  const visibleExamEntries = useMemo(() => {
    return roleScopedExams.filter((ex) => {
      const archived = Boolean(ex.isArchived);
      if (examArchiveFilter === 'active' && archived) return false;
      if (examArchiveFilter === 'archived' && !archived) return false;
      if (isManager && filterDirectoryClassId && ex.classId !== Number(filterDirectoryClassId)) return false;
      if (filterExamName !== 'all' && ex.examTitle !== filterExamName) return false;
      return true;
    });
  }, [examArchiveFilter, filterDirectoryClassId, filterExamName, isManager, roleScopedExams]);

  const distinctExamNames = useMemo(
    () => Array.from(new Set(roleScopedExams.map((e) => e.examTitle))),
    [roleScopedExams]
  );

  // Group exams by (examTitle + classId + sectionId) for whole-schedule management
  const groupedExamSchedules = useMemo(() => {
    const groups = new Map<
      string,
      {
        key: string;
        examId: number | null;
        examTitle: string;
        classId: number;
        className: string;
        sectionId: number | null;
        sectionName: string | null;
        isArchived: boolean;
        entries: ExamScheduleEntry[];
      }
    >();

    for (const ex of visibleExamEntries) {
      const key = `${ex.examId ?? ex.examTitle}::${ex.classId}::${ex.sectionId ?? 'all'}::${
        ex.isArchived ? 'arch' : 'act'
      }`;
      const existing = groups.get(key);
      if (existing) {
        existing.entries.push(ex);
      } else {
        groups.set(key, {
          key,
          examId: ex.examId ?? null,
          examTitle: ex.examTitle,
          classId: ex.classId,
          className: ex.className,
          sectionId: ex.sectionId,
          sectionName: ex.sectionName,
          isArchived: Boolean(ex.isArchived),
          entries: [ex],
        });
      }
    }
    return Array.from(groups.values());
  }, [visibleExamEntries]);

  const saveScopeConfig = async (nextFormNumber: string, nextLessonsCount: number) => {
    const cls = classes.find((c) => c.id === Number(filterClassId));
    if (!cls) return;
    const sec =
      resolvedFilterSectionId !== null
        ? sections.find((s) => s.id === resolvedFilterSectionId) || null
        : null;
    const id = `wcfg_y${effectiveYearId}_c${cls.id}_s${sec ? sec.id : 'all'}`;
    await upsertWeeklyScheduleConfig({
      config: {
        id,
        academicYearId: effectiveYearId,
        classId: cls.id,
        sectionId: sec ? sec.id : null,
        shift: 'morning',
        shiftStartTime: '08:00',
        lessonDurationMinutes: 45,
        breakDurationMinutes: 5,
        lessonsCount: nextLessonsCount,
        formNumber: nextFormNumber.trim() || '1',
      },
      className: cls.name,
      sectionName: sec ? sec.name : null,
      actor: currentAdmin,
      recalculateExistingSlots: false,
    });
  };

  const handleSaveWeeklyConfig = async () => {
    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      const normalizedForm = cfgFormNumber.trim() || '1';
      setCfgFormNumber(normalizedForm);
      await saveScopeConfig(normalizedForm, cfgLessonsCount);
      setMessage(`تم حفظ النموذج رقم (${normalizedForm}) وعدد الحصص (${cfgLessonsCount}) بنجاح.`);
    } catch (err: any) {
      setError(formatFirestoreUiError(err, 'تعذر حفظ إعدادات النموذج.'));
    } finally {
      setSaving(false);
    }
  };

  const openDirectCellModal = (day: DayOfWeekKey, p: number, slot?: WeeklyScheduleEntry) => {
    setError(null);
    setMessage(null);
    const currentSubId = slot
      ? String(slot.subjectId)
      : weeklySubjectsForFilterClass[0]
        ? String(weeklySubjectsForFilterClass[0].id)
        : '';

    setDirectCellModal({
      day,
      periodNumber: p,
      existingSlot: slot,
      subjectId: currentSubId,
      formNumber: cfgFormNumber.trim() || '1',
    });
  };

  const handleSaveDirectSlot = async () => {
    if (!directCellModal) return;
    const { day, periodNumber, existingSlot, subjectId, formNumber } = directCellModal;
    const clsId = Number(filterClassId);
    const secId = resolvedFilterSectionId;
    const subId = Number(subjectId);
    if (!clsId || !subId) {
      setError('يرجى اختيار الصف والمادة الدراسية.');
      return;
    }
    const cls = classes.find((c) => c.id === clsId);
    const sec = secId !== null ? sections.find((s) => s.id === secId) || null : null;
    const sub = subjects.find((s) => s.id === subId);

    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      await upsertWeeklyScheduleSlot({
        slot: {
          ...(existingSlot?.id ? { id: existingSlot.id } : {}),
          academicYearId: effectiveYearId,
          classId: clsId,
          className: cls?.name || 'صف',
          sectionId: sec ? sec.id : null,
          sectionName: sec ? sec.name : null,
          shift: 'morning',
          dayOfWeek: day,
          periodNumber,
          startTime: '',
          endTime: '',
          subjectId: subId,
          subjectName: sub?.name || 'مادة',
          teacherUsername: '',
          teacherName: '',
          room: '',
          isPublished: true,
        },
        actor: currentAdmin,
        notifyStudents: true,
        isEdit: Boolean(existingSlot),
      });

      const cleanForm = formNumber.trim() || '1';
      if (cleanForm !== (persistedScopeConfig?.formNumber || '1').trim()) {
        setCfgFormNumber(cleanForm);
        await saveScopeConfig(cleanForm, cfgLessonsCount);
      }

      setMessage(
        existingSlot
          ? `تم تعديل الحصة (${sub?.name}) في نموذج رقم (${cleanForm}) بنجاح.`
          : `تمت إضافة مادة (${sub?.name}) في يوم ${DAY_OF_WEEK_LABELS[day]} — الحصة ${periodNumber} بنجاح.`
      );
      setDirectCellModal(null);
    } catch (err: any) {
      setError(formatFirestoreUiError(err, 'تعذر حفظ الحصة في الجدول.'));
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteDirectSlot = async () => {
    if (!directCellModal?.existingSlot) return;
    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      await deleteWeeklyScheduleSlot({
        slot: directCellModal.existingSlot,
        actor: currentAdmin,
        notifyStudents: true,
      });
      setMessage('تم حذف الحصة من الجدول بنجاح.');
      setDirectCellModal(null);
    } catch (err: any) {
      setError(formatFirestoreUiError(err, 'تعذر حذف الحصة.'));
    } finally {
      setSaving(false);
    }
  };

  const handleInlineDeleteWeeklySlot = async (slot: WeeklyScheduleEntry) => {
    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      await deleteWeeklyScheduleSlot({
        slot,
        actor: currentAdmin,
        notifyStudents: true,
      });
      setMessage(`تم حذف حصة (${slot.subjectName}) من يوم ${DAY_OF_WEEK_LABELS[slot.dayOfWeek]} بنجاح.`);
    } catch (err: any) {
      setError(formatFirestoreUiError(err, 'تعذر حذف الحصة من الجدول.'));
    } finally {
      setSaving(false);
    }
  };

  const handleCopyDay = async () => {
    setError(null);
    setMessage(null);
    if (copyFromDay === copyToDay) {
      setError('يرجى اختيار يوم هدف مختلف عن اليوم المصدر.');
      return;
    }
    const sourceSlots = visibleWeekly.filter((w) => w.dayOfWeek === copyFromDay);
    if (sourceSlots.length === 0) {
      setError(`لا توجد حصص مسجلة في يوم ${DAY_OF_WEEK_LABELS[copyFromDay]} لنسخها.`);
      return;
    }
    const cls = classes.find((c) => c.id === Number(filterClassId));
    const sec =
      resolvedFilterSectionId !== null
        ? sections.find((s) => s.id === resolvedFilterSectionId) || null
        : null;
    if (!cls) return;

    const planned = planCopyWeeklyDaySlots({
      sourceSlots,
      targetDay: copyToDay,
      classId: cls.id,
      className: cls.name,
      sectionId: sec ? sec.id : null,
      sectionName: sec ? sec.name : null,
      shift: 'morning',
      periodTimes: [],
      isPublished: true,
    }).map((s) => ({
      ...s,
      startTime: '',
      endTime: '',
      teacherUsername: '',
      teacherName: '',
      room: '',
    }));

    setSaving(true);
    try {
      await saveWeeklyScheduleBatch({
        slots: planned,
        actor: currentAdmin,
        notifyStudents: true,
        summaryText: `نسخ حصص يوم ${DAY_OF_WEEK_LABELS[copyFromDay]} إلى يوم ${DAY_OF_WEEK_LABELS[copyToDay]} (${planned.length} حصص)`,
      });
      setMessage(
        `تم نسخ ${planned.length} حصص من يوم ${DAY_OF_WEEK_LABELS[copyFromDay]} إلى يوم ${DAY_OF_WEEK_LABELS[copyToDay]}.`
      );
    } catch (err: any) {
      setError(formatFirestoreUiError(err, 'تعذر نسخ حصص اليوم.'));
    } finally {
      setSaving(false);
    }
  };

  const handlePublishWholeScope = async (publishState: boolean) => {
    const cls = classes.find((c) => c.id === Number(filterClassId));
    if (!cls) return;
    const sec =
      resolvedFilterSectionId !== null
        ? sections.find((s) => s.id === resolvedFilterSectionId) || null
        : null;

    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      const count = await publishWeeklyScheduleForScope({
        academicYearId: effectiveYearId,
        classId: cls.id,
        className: cls.name,
        sectionId: sec ? sec.id : null,
        sectionName: sec ? sec.name : null,
        publishState,
        actor: currentAdmin,
        notifyStudents: publishState,
      });
      if (count === 0) {
        setError('لا توجد حصص مسجلة لهذا الصف/الشعبة لنشرها بعد.');
      } else {
        setMessage(
          publishState
            ? `تم نشر الجدول الأسبوعي (${count} حصة) وإرسال إشعارات تلقائية للطلبة.`
            : `تم إيقاف نشر الجدول الأسبوعي مؤقتاً (${count} حصة).`
        );
      }
    } catch (err: any) {
      setError(formatFirestoreUiError(err, 'تعذر تحديث حالة نشر الجدول الأسبوعي.'));
    } finally {
      setSaving(false);
    }
  };

  const handlePrintWeeklyInline = async () => {
    if (!weeklySheetRef.current) return;
    setWeeklyExportingType('print');
    try {
      await printElementsAsImages([weeklySheetRef.current], 'landscape');
    } finally {
      setWeeklyExportingType(null);
    }
  };

  const handleDownloadWeeklyInlinePdf = async () => {
    if (!weeklySheetRef.current) return;
    setWeeklyExportingType('pdf');
    try {
      await exportElementsAsPdf(
        [weeklySheetRef.current],
        `الجدول-الأسبوعي-${activeScopeLabel}-نموذج-${cfgFormNumber.trim() || '1'}.pdf`,
        'landscape'
      );
    } finally {
      setWeeklyExportingType(null);
    }
  };

  const handleDownloadWeeklyInlinePng = async () => {
    if (!weeklySheetRef.current) return;
    setWeeklyExportingType('png');
    try {
      await exportElementsAsPngFiles(
        [weeklySheetRef.current],
        `الجدول-الأسبوعي-${activeScopeLabel}-نموذج-${cfgFormNumber.trim() || '1'}`
      );
    } finally {
      setWeeklyExportingType(null);
    }
  };

  // Exam Batch Builder Actions
  const handleGenerateExamRows = () => {
    setError(null);
    setMessage(null);
    if (!exClassId) {
      setError('يرجى تحديد الصف الدراسي أولاً.');
      return;
    }
    const generated = buildExamScheduleSubjectRows(
      examFormSubjects,
      resolvedExamTitle,
      resolvedExamType
    );
    if (generated.length === 0) {
      setError('لا توجد مواد دراسية فعّالة لهذا الصف في هيكل المدرسة.');
      return;
    }

    const baseDate = new Date(`${exBatchStartDate || new Date().toISOString().slice(0, 10)}T00:00:00Z`);
    const rows: ExamBatchDraftRow[] = generated.map((item, idx) => {
      const d = new Date(baseDate.getTime() + idx * 86400000);
      // Skip Friday (day 5) automatically when stepping days forward
      if (d.getUTCDay() === 5) {
        d.setUTCDate(d.getUTCDate() + 1);
      }
      baseDate.setTime(d.getTime() - idx * 86400000);
      const iso = d.toISOString().slice(0, 10);
      return {
        rowKey: item.rowKey,
        subjectId: item.subjectId,
        subjectName: item.subjectName,
        subdivisionKey: item.subdivisionKey,
        examDate: iso,
        startTime: exDefaultStartTime,
        endTime: exDefaultEndTime,
        room: '',
        notes: '',
        examMaterial: '',
      };
    });

    setExBatchRows(rows);
    setMessage(
      resolvedIsMonthlyExam
        ? `تم توليد ${rows.length} صفاً للامتحان الشهري (${resolvedExamTitle}) مع تقسيم اللغة العربية والإنجليزية إلى القواعد والأدب.`
        : `تم توليد ${rows.length} مادة للامتحان (${resolvedExamTitle}) كمواد موحدة بدون تقسيم فرعي.`
    );
  };

  const handleAddManualExamRow = () => {
    const sub = examFormSubjects.find((s) => String(s.id) === exManualSubjectId) ?? examFormSubjects[0];
    if (!sub) return;
    const label = exManualSubjectLabel.trim() || sub.name;
    setExBatchRows((prev) => [
      ...prev,
      {
        rowKey: `manual_${sub.id}_${Date.now()}`,
        subjectId: sub.id,
        subjectName: label,
        subdivisionKey: null,
        examDate: exBatchStartDate || new Date().toISOString().slice(0, 10),
        startTime: exDefaultStartTime,
        endTime: exDefaultEndTime,
        room: '',
        notes: '',
        examMaterial: '',
      },
    ]);
    setExManualSubjectLabel('');
  };

  const handleSaveExamBatch = async (publishState: boolean) => {
    setError(null);
    setMessage(null);

    const clsId = Number(exClassId);
    const secId = exSectionId === 'all' ? null : Number(exSectionId);
    const cls = classes.find((c) => c.id === clsId);
    const sec = secId !== null ? sections.find((s) => s.id === secId) || null : null;

    if (!cls) {
      setError('يرجى تحديد الصف الدراسي.');
      return;
    }
    if (!resolvedExamTitle.trim()) {
      setError('يرجى تحديد الامتحان المرتبط أو كتابة اسمه.');
      return;
    }
    if (exBatchRows.length === 0) {
      setError('يرجى توليد مواد الامتحان أو إضافة مادة واحدة على الأقل قبل الحفظ.');
      return;
    }

    for (const row of exBatchRows) {
      const errMsg = validateExamScheduleInput({
        classId: clsId,
        subjectId: row.subjectId,
        examType: resolvedExamType,
        examTitle: resolvedExamTitle,
        examDate: row.examDate,
        startTime: row.startTime,
        endTime: row.endTime,
      });
      if (errMsg) {
        setError(`مادة (${row.subjectName}): ${errMsg}`);
        return;
      }
    }

    if (publishState && batchConflicts.length > 0) {
      setError(
        `يوجد ${batchConflicts.length} تعارض في المواعيد (${batchConflicts[0].reason}). يرجى معالجة التعارض قبل النشر للطلبة.`
      );
      return;
    }

    setSaving(true);
    try {
      const entriesPayload = exBatchRows.map((row) => {
        const existingMatch = row.existingId
          ? examsAll.find((e) => e.id === row.existingId)
          : undefined;
        return {
          ...(row.existingId ? { id: row.existingId } : {}),
          ...(row.existingCreatedAt ? { createdAt: row.existingCreatedAt } : {}),
          academicYearId: effectiveYearId,
          examId: selectedLinkedExamObj ? selectedLinkedExamObj.id : null,
          examType: resolvedExamType,
          examTitle: resolvedExamTitle,
          classId: clsId,
          className: cls.name,
          sectionId: sec ? sec.id : null,
          sectionName: sec ? sec.name : null,
          subjectId: row.subjectId,
          subjectName: row.subjectName,
          subdivisionKey: row.subdivisionKey,
          examDate: row.examDate,
          startTime: row.startTime.trim(),
          endTime: row.endTime.trim(),
          room: row.room.trim(),
          status: 'scheduled' as const,
          isPublished: publishState,
          isArchived: false,
          notes: row.notes.trim(),
          examMaterial: canEditExamMaterialFlag
            ? normalizeExamMaterialInput(row.examMaterial)
            : (existingMatch?.examMaterial ?? null),
        };
      });

      const savedBatch = await saveExamScheduleBatch({
        entries: entriesPayload,
        actor: currentAdmin,
        notifyStudents: publishState && exNotifyStudents,
        summaryText: publishState
          ? `نشر جدول ${resolvedExamTitle} الكامل (${entriesPayload.length} مواد) لـ ${cls.name}${sec ? ` شعبة ${sec.name}` : ''}`
          : `حفظ مسودة جدول ${resolvedExamTitle} (${entriesPayload.length} مواد) لـ ${cls.name}${sec ? ` شعبة ${sec.name}` : ''}`,
      });

      setExBatchRows((prev) =>
        prev.map((row, idx) => {
          const matched = savedBatch[idx];
          if (!matched) return row;
          return {
            ...row,
            existingId: matched.id,
            existingCreatedAt: matched.createdAt,
          };
        })
      );

      setMessage(
        publishState
          ? `تم نشر جدول ${resolvedExamTitle} بالكامل (${entriesPayload.length} مواد) وإرسال إشعار للطلبة.`
          : `تم حفظ جدول ${resolvedExamTitle} كمسودة (${entriesPayload.length} مواد) بنجاح.`
      );
    } catch (err: any) {
      setError(formatFirestoreUiError(err, 'تعذر حفظ جدول الامتحان.'));
    } finally {
      setSaving(false);
    }
  };

  const handleLoadGroupIntoEditor = (group: {
    examId: number | null;
    examTitle: string;
    classId: number;
    sectionId: number | null;
    entries: ExamScheduleEntry[];
  }) => {
    setError(null);
    if (group.examId && activeExamsForYear.some((e) => e.id === group.examId)) {
      setExSelectedExamId(String(group.examId));
    } else {
      setExSelectedExamId('custom');
      setExCustomTitle(group.examTitle);
    }
    setExClassId(String(group.classId));
    setExSectionId(group.sectionId === null ? 'all' : String(group.sectionId));
    setExBatchRows(
      group.entries.map((ex, i) => ({
        rowKey: ex.id || `loaded_${i}`,
        existingId: ex.id,
        existingCreatedAt: ex.createdAt,
        subjectId: ex.subjectId,
        subjectName: ex.subjectName,
        subdivisionKey: ex.subdivisionKey ?? null,
        examDate: ex.examDate,
        startTime: ex.startTime || '',
        endTime: ex.endTime || '',
        room: ex.room || '',
        notes: ex.notes || '',
        examMaterial: ex.examMaterial ?? '',
      }))
    );
    setMessage(`تم تحميل جدول (${group.examTitle}) في المحرر لتعديله.`);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleInlinePublishExamGroup = async (
    group: {
      examId: number | null;
      examTitle: string;
      classId: number;
      className: string;
      sectionId: number | null;
      sectionName: string | null;
    },
    publishState: boolean
  ) => {
    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      const count = await publishExamScheduleGroup({
        academicYearId: effectiveYearId,
        examId: group.examId,
        examTitle: group.examTitle,
        classId: group.classId,
        className: group.className,
        sectionId: group.sectionId,
        sectionName: group.sectionName,
        publishState,
        actor: currentAdmin,
        notifyStudents: true,
      });
      setMessage(
        publishState
          ? `تم نشر جدول (${group.examTitle}) بالكامل (${count} مواد) بنجاح.`
          : `تم إخفاء جدول (${group.examTitle}) من عرض الطلبة (${count} مواد).`
      );
    } catch (err: any) {
      setError(formatFirestoreUiError(err, 'تعذر تحديث حالة نشر جدول الامتحان.'));
    } finally {
      setSaving(false);
    }
  };

  const handleInlineArchiveExamGroup = async (
    group: {
      examId: number | null;
      examTitle: string;
      classId: number;
      className: string;
      sectionId: number | null;
      sectionName: string | null;
    },
    archiveState: boolean
  ) => {
    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      await archiveExamScheduleGroup({
        academicYearId: effectiveYearId,
        examId: group.examId,
        examTitle: group.examTitle,
        classId: group.classId,
        className: group.className,
        sectionId: group.sectionId,
        sectionName: group.sectionName,
        archiveState,
        actor: currentAdmin,
      });
      setMessage(
        archiveState
          ? `تمت أرشفة جدول (${group.examTitle}) بنجاح.`
          : `تمت استعادة جدول (${group.examTitle}) من الأرشيف بنجاح.`
      );
    } catch (err: any) {
      setError(formatFirestoreUiError(err, 'تعذر أرشفة أو استعادة جدول الامتحان.'));
    } finally {
      setSaving(false);
    }
  };

  const handleInlineToggleExamPublish = async (ex: ExamScheduleEntry) => {
    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      const nextPublished = !ex.isPublished;
      await toggleExamSchedulePublish({
        entry: ex,
        isPublished: nextPublished,
        actor: currentAdmin,
        notifyStudents: true,
      });
      setMessage(
        nextPublished
          ? `تم نشر امتحان مادة (${ex.subjectName}) بنجاح.`
          : `تم إخفاء امتحان مادة (${ex.subjectName}) بنجاح.`
      );
    } catch (err: any) {
      setError(formatFirestoreUiError(err, 'تعذر تغيير حالة نشر مادة الامتحان.'));
    } finally {
      setSaving(false);
    }
  };

  const handleInlineDeleteExamEntry = async (ex: ExamScheduleEntry) => {
    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      await deleteExamScheduleEntry({
        entry: ex,
        actor: currentAdmin,
        notifyStudents: true,
      });
      setMessage(`تم حذف امتحان مادة (${ex.subjectName}) بنجاح.`);
    } catch (err: any) {
      setError(formatFirestoreUiError(err, 'تعذر حذف مادة الامتحان.'));
    } finally {
      setSaving(false);
    }
  };

  const handleSaveSingleExamEdit = async (e: FormEvent) => {
    e.preventDefault();
    if (!editingExamEntry) return;
    const errMsg = validateExamScheduleInput({
      classId: editingExamEntry.classId,
      subjectId: editingExamEntry.subjectId,
      examType: editingExamEntry.examType,
      examTitle: editingExamEntry.examTitle,
      examDate: editSingleDate,
      startTime: editSingleStart,
      endTime: editSingleEnd,
    });
    if (errMsg) {
      setError(errMsg);
      return;
    }

    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      await upsertExamScheduleEntry({
        entry: {
          id: editingExamEntry.id,
          createdAt: editingExamEntry.createdAt,
          academicYearId: editingExamEntry.academicYearId,
          examId: editingExamEntry.examId ?? null,
          examType: editingExamEntry.examType,
          examTitle: editingExamEntry.examTitle,
          classId: editingExamEntry.classId,
          className: editingExamEntry.className,
          sectionId: editingExamEntry.sectionId,
          sectionName: editingExamEntry.sectionName,
          subjectId: editingExamEntry.subjectId,
          subjectName: editingExamEntry.subjectName,
          subdivisionKey: editingExamEntry.subdivisionKey ?? null,
          examDate: editSingleDate,
          startTime: editSingleStart.trim(),
          endTime: editSingleEnd.trim(),
          room: editSingleRoom.trim(),
          status: editingExamEntry.status,
          isPublished: editingExamEntry.isPublished,
          isArchived: editingExamEntry.isArchived ?? false,
          notes: editSingleNotes.trim(),
          examMaterial: canEditExamMaterialFlag
            ? normalizeExamMaterialInput(editSingleExamMaterial)
            : (editingExamEntry.examMaterial ?? null),
        },
        actor: currentAdmin,
        notifyStudents: editingExamEntry.isPublished,
        isEdit: true,
      });
      setMessage(`تم تحديث موعد مادة ${editingExamEntry.subjectName} وتسجيل التعديل.`);
      setEditingExamEntry(null);
    } catch (err: any) {
      setError(formatFirestoreUiError(err, 'تعذر حفظ تعديل مادة الامتحان.'));
    } finally {
      setSaving(false);
    }
  };

  const openMaterialEditor = (group: {
    key: string;
    examId: number | null;
    examTitle: string;
    classId: number;
    className: string;
    sectionId: number | null;
    sectionName: string | null;
    entries: ExamScheduleEntry[];
  }) => {
    if (!canEditExamMaterialFlag) {
      setError('تحديد وتعديل المادة الداخلة في الامتحان متاح للإدارة فقط.');
      return;
    }
    const drafts: Record<string, string> = {};
    for (const ex of group.entries) {
      drafts[ex.id] = ex.examMaterial ?? '';
    }
    setMaterialDrafts(drafts);
    setMaterialEditorGroup(group);
    setError(null);
  };

  const handleSaveExamMaterialEditor = async (e: FormEvent) => {
    e.preventDefault();
    if (!materialEditorGroup) return;
    if (!canEditExamMaterialFlag) {
      setError('تحديد وتعديل المادة الداخلة في الامتحان متاح للإدارة فقط.');
      return;
    }

    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      const updatedEntries = await updateExamScheduleGroupMaterials({
        academicYearId: effectiveYearId,
        entries: materialEditorGroup.entries,
        materialsByEntryId: materialDrafts,
        actor: currentAdmin,
        notifyStudents: materialNotifyStudents,
      });
      setMessage(
        updatedEntries.length > 0
          ? `تم حفظ المادة الداخلة في الامتحان لجدول (${materialEditorGroup.examTitle}) بنجاح (${updatedEntries.length} مادة محدثة).`
          : `لم يطرأ تغيير على المادة الداخلة في الامتحان لجدول (${materialEditorGroup.examTitle}).`
      );
      setMaterialEditorGroup(null);
    } catch (err: any) {
      setError(formatFirestoreUiError(err, 'تعذر حفظ المادة الداخلة في الامتحان.'));
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmExamAction = async (e: FormEvent) => {
    e.preventDefault();
    if (!actionModalExam) return;
    if (actionModalExam.mode === 'postponed' && !actionNewDate) {
      setError('يرجى تحديد التاريخ الجديد للامتحان المؤجل.');
      return;
    }
    if (!actionReason.trim()) {
      setError('يرجى كتابة سبب التأجيل أو الإلغاء ليظهر للطلبة وفي سجل التعديلات.');
      return;
    }

    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      await postponeOrCancelExamSchedule({
        entry: actionModalExam.entry,
        nextStatus: actionModalExam.mode,
        newExamDate: actionModalExam.mode === 'postponed' ? actionNewDate : null,
        newStartTime: actionNewStartTime || undefined,
        newEndTime: actionNewEndTime || undefined,
        reason: actionReason.trim(),
        actor: currentAdmin,
        notifyStudents: actionNotify,
      });
      setMessage(
        actionModalExam.mode === 'postponed'
          ? 'تم تأجيل الامتحان وتحديث الجدول وإشعار الطلبة بالتاريخ الجديد.'
          : 'تم إلغاء الامتحان وتوثيقه في سجل التعديلات وإشعار الطلبة.'
      );
      setActionModalExam(null);
      setActionReason('');
    } catch (err: any) {
      setError(formatFirestoreUiError(err, 'تعذر تنفيذ إجراء تأجيل أو إلغاء الامتحان.'));
    } finally {
      setSaving(false);
    }
  };

  const handlePrintPreviewSheet = useCallback(async () => {
    if (!printSheetRef.current || !previewState) return;
    setExportingPdf(true);
    try {
      await printElementsAsImages(
        [printSheetRef.current],
        previewState.kind === 'weekly' ? 'landscape' : 'portrait'
      );
    } finally {
      setExportingPdf(false);
    }
  }, [previewState]);

  const handleDownloadPreviewPdf = useCallback(async () => {
    if (!printSheetRef.current || !previewState) return;
    setExportingPdf(true);
    try {
      const titleBase =
        previewState.kind === 'weekly'
          ? `الجدول_الأسبوعي_${previewState.className}`
          : previewState.kind === 'exam_material'
            ? `مادة_الامتحان_${previewState.title}_${previewState.className}`
            : `جدول_${previewState.title}_${previewState.className}`;
      await exportElementsAsPdf(
        [printSheetRef.current],
        `${titleBase}.pdf`,
        previewState.kind === 'weekly' ? 'landscape' : 'portrait'
      );
    } finally {
      setExportingPdf(false);
    }
  }, [previewState]);

  const handleDownloadPreviewPng = useCallback(async () => {
    if (!printSheetRef.current || !previewState) return;
    setExportingPdf(true);
    try {
      const titleBase =
        previewState.kind === 'weekly'
          ? `الجدول_الأسبوعي_${previewState.className}`
          : previewState.kind === 'exam_material'
            ? `مادة_الامتحان_${previewState.title}_${previewState.className}`
            : `جدول_${previewState.title}_${previewState.className}`;
      await exportElementsAsPngFiles([printSheetRef.current], titleBase);
    } finally {
      setExportingPdf(false);
    }
  }, [previewState]);

  useEffect(() => {
    const targetScopeKey = normalizeExamInstructionsScopeKey(
      instructionsScopeTitle === 'default' ? null : instructionsScopeTitle
    );
    const match = examConfigs.find(
      (c) => c.academicYearId === effectiveYearId && c.scopeKey === targetScopeKey
    );
    setInstructionsDraft(match?.instructions ?? '');
  }, [effectiveYearId, examConfigs, instructionsScopeTitle]);

  const handleSaveExamInstructions = async () => {
    if (!isOwner) {
      setError('إضافة وتعديل تعليمات جدول الامتحانات متاح للمدير فقط.');
      return;
    }
    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      await upsertExamScheduleInstructions({
        academicYearId: effectiveYearId,
        examTitle: instructionsScopeTitle === 'default' ? null : instructionsScopeTitle,
        instructions: instructionsDraft,
        actor: currentAdmin,
      });
      setMessage(
        instructionsScopeTitle === 'default'
          ? 'تم حفظ التعليمات العامة لجميع جداول الامتحانات بنجاح.'
          : `تم حفظ تعليمات (${instructionsScopeTitle}) بنجاح.`
      );
    } catch (err: any) {
      setError(formatFirestoreUiError(err, 'تعذر حفظ التعليمات.'));
    } finally {
      setSaving(false);
    }
  };

  const resolvedPreviewInstructions = useMemo(() => {
    if (!previewState || previewState.kind === 'weekly') return '';
    return resolveExamInstructions(examConfigs, effectiveYearId, previewState.title);
  }, [effectiveYearId, examConfigs, previewState]);

  const activeScopeLabel = useMemo(() => {
    if (isTeacher) return `جدول الأستاذ: ${currentAdmin.fullName}`;
    const clsName = classes.find((c) => c.id === Number(filterClassId))?.name || '';
    const secName = sections.find((s) => s.id === Number(filterSectionId))?.name || '';
    return secName ? `${clsName} — شعبة ${secName}` : clsName;
  }, [classes, currentAdmin.fullName, filterClassId, filterSectionId, isTeacher, sections]);

  return (
    <div className="space-y-5">
      {/* Header & Optional Sub-Tab Switcher */}
      <section className="no-print bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-4 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <SectionIconBadge
              icon={lockedSubTab === 'exams' || subTab === 'exams' ? CalendarCheck2 : CalendarRange}
              tone={lockedSubTab === 'exams' || subTab === 'exams' ? 'gold' : 'navy'}
              size="lg"
            />
            <div>
              <h2 className="font-display text-base sm:text-lg font-extrabold text-[#0B1F3A]">
                {lockedSubTab === 'weekly'
                  ? isTeacher
                    ? 'جدولي الأسبوعي للحصص'
                    : 'إدارة الجداول الأسبوعية'
                  : lockedSubTab === 'exams'
                    ? isTeacher
                      ? 'جدول امتحانات موادي'
                      : 'إدارة جداول الامتحانات'
                    : 'إدارة الجداول الأسبوعية وجداول الامتحانات'}
              </h2>
              <p className="text-xs text-slate-500">
                {subTab === 'weekly'
                  ? 'جدول مستقل لكل صف وشعبة بالأيام من الأحد للخميس وبنموذج A4 أفقي معتمد برقم نموذج خاص.'
                  : subTab === 'exams'
                    ? 'بناء ونشر جداول الامتحانات كاملة، دعم تقسيم العربية والإنجليزية للامتحانات الشهرية فقط، والأرشفة والطباعة A4.'
                    : 'تتبع كافة التعديلات وسجل النشر والأرشفة.'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {subTab === 'weekly' && (
              <button
                type="button"
                disabled={weeklyExportingType !== null}
                onClick={() => void handlePrintWeeklyInline()}
                className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white text-xs font-bold rounded-xl cursor-pointer disabled:opacity-60"
              >
                <Printer className="w-4 h-4 text-[#C59B27]" />
                <span>{weeklyExportingType === 'print' ? 'جاري التحضير...' : 'طباعة الجدول A4 أفقي'}</span>
              </button>
            )}
            {lockedSubTab && isManager && (
              <button
                type="button"
                onClick={() =>
                  setSubTab(subTab === 'revisions' ? lockedSubTab : 'revisions')
                }
                className={`min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold cursor-pointer transition-colors ${
                  subTab === 'revisions'
                    ? 'bg-[#C59B27] text-[#0B1F3A]'
                    : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
                }`}
              >
                <History className="w-4 h-4" />
                <span>
                  {subTab === 'revisions'
                    ? lockedSubTab === 'weekly'
                      ? 'العودة للجدول الأسبوعي'
                      : 'العودة لجدول الامتحانات'
                    : `سجل التعديلات (${revisions.length})`}
                </span>
              </button>
            )}
          </div>
        </div>

        {!lockedSubTab && (
          <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setSubTab('weekly')}
              className={`min-h-[42px] inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs sm:text-sm font-bold cursor-pointer transition-all ${
                subTab === 'weekly'
                  ? 'bg-[#0B1F3A] text-white shadow-xs'
                  : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
              }`}
            >
              <CalendarRange className={`w-4 h-4 ${subTab === 'weekly' ? 'text-[#C59B27]' : ''}`} />
              <span>الجدول الأسبوعي للحصص ({roleScopedWeekly.length})</span>
            </button>

            <button
              type="button"
              onClick={() => setSubTab('exams')}
              className={`min-h-[42px] inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs sm:text-sm font-bold cursor-pointer transition-all ${
                subTab === 'exams'
                  ? 'bg-[#0B1F3A] text-white shadow-xs'
                  : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
              }`}
            >
              <CalendarCheck2 className={`w-4 h-4 ${subTab === 'exams' ? 'text-[#C59B27]' : ''}`} />
              <span>جداول الامتحانات ({roleScopedExams.length})</span>
            </button>

            {isManager && (
              <button
                type="button"
                onClick={() => setSubTab('revisions')}
                className={`min-h-[42px] inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs sm:text-sm font-bold cursor-pointer transition-all ${
                  subTab === 'revisions'
                    ? 'bg-[#0B1F3A] text-white shadow-xs'
                    : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
                }`}
              >
                <History className={`w-4 h-4 ${subTab === 'revisions' ? 'text-[#C59B27]' : ''}`} />
                <span>سجل التعديلات ({revisions.length})</span>
              </button>
            )}
          </div>
        )}
      </section>

      {isManager && staffTeachersLoaded && scheduleIntegrityIssues.length > 0 && (
        <section className="no-print bg-white border border-slate-200 rounded-2xl p-3.5 sm:p-4 space-y-2.5 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs sm:text-sm font-extrabold text-[#0B1F3A]">
              <ShieldAlert
                className={`w-4 h-4 shrink-0 ${
                  scheduleIntegrityIssues.some((i) => i.severity === 'critical')
                    ? 'text-rose-600'
                    : scheduleIntegrityIssues.length > 0
                      ? 'text-amber-600'
                      : 'text-emerald-600'
                }`}
              />
              <span>تدقيق سلامة الجداول وإسناد المدرسين:</span>
              {scheduleIntegrityIssues.length === 0 ? (
                <span className="text-emerald-700 font-bold">سليم — لا توجد تعارضات أو أخطاء إسناد</span>
              ) : (
                <span className="text-amber-800 font-bold tabular-nums">
                  {scheduleIntegrityIssues.filter((i) => i.severity === 'critical').length} حرج ·{' '}
                  {scheduleIntegrityIssues.filter((i) => i.severity === 'warning').length} تحذير ·{' '}
                  {scheduleIntegrityIssues.filter((i) => i.severity === 'info').length} تنبيه
                </span>
              )}
            </div>
            {scheduleIntegrityIssues.length > 0 && (
              <button
                type="button"
                onClick={() => setShowIntegrityDetails((prev) => !prev)}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-[#0B1F3A] text-xs font-bold cursor-pointer"
              >
                {showIntegrityDetails ? (
                  <>
                    <ChevronUp className="w-3.5 h-3.5" />
                    <span>إخفاء الملاحظات</span>
                  </>
                ) : (
                  <>
                    <ChevronDown className="w-3.5 h-3.5" />
                    <span>عرض تفاصيل الفحص ({scheduleIntegrityIssues.length})</span>
                  </>
                )}
              </button>
            )}
          </div>

          {showIntegrityDetails && scheduleIntegrityIssues.length > 0 && (
            <div className="max-h-64 overflow-y-auto space-y-1.5 pt-2 border-t border-slate-100">
              {scheduleIntegrityIssues.map((iss, idx) => (
                <div
                  key={`${iss.id}_${idx}`}
                  className={`rounded-lg px-3 py-2 text-xs border flex items-start gap-2 ${
                    iss.severity === 'critical'
                      ? 'bg-rose-50 border-rose-200 text-rose-900'
                      : iss.severity === 'warning'
                        ? 'bg-amber-50 border-amber-200 text-amber-950'
                        : 'bg-sky-50 border-sky-200 text-sky-950'
                  }`}
                >
                  {iss.severity === 'critical' ? (
                    <XCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  ) : iss.severity === 'warning' ? (
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  ) : (
                    <Info className="w-4 h-4 text-sky-600 shrink-0 mt-0.5" />
                  )}
                  <div className="min-w-0 flex-1">
                    <strong className="block text-[#0B1F3A]">{iss.recordLabel}</strong>
                    <p className="mt-0.5 leading-relaxed">{iss.message}</p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {message && (
        <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs sm:text-sm font-bold flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{message}</span>
        </div>
      )}
      {error && (
        <div role="alert" className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs sm:text-sm font-bold whitespace-pre-line">
          {error}
        </div>
      )}

      {/* ================================================================= */}
      {/* SUB-TAB 1: WEEKLY TIMETABLE MANAGEMENT (SUN-THU, SUBJECTS ONLY)   */}
      {/* ================================================================= */}
      {subTab === 'weekly' && (
        <div className="space-y-5">
          <style media="print">{`@page { size: A4 landscape; margin: 7mm; }`}</style>

          {/* Class / Section Scope, Form Number & Quick Actions Card */}
          {isManager && (
            <div className="no-print bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-4 shadow-xs">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div className="flex flex-wrap items-end gap-3">
                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 mb-1">الصف الدراسي</label>
                    <select
                      aria-label="الصف الدراسي للجدول الأسبوعي"
                      value={filterClassId}
                      onChange={(e) => {
                        setFilterClassId(e.target.value);
                        const nextSections = sections.filter(
                          (s) => s.classId === Number(e.target.value) && s.isActive !== false
                        );
                        setFilterSectionId(nextSections[0] ? String(nextSections[0].id) : '');
                      }}
                      className="min-h-[40px] px-3 py-1.5 text-xs font-bold rounded-lg border border-slate-300 bg-white"
                    >
                      {classes.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 mb-1">الشعبة</label>
                    <select
                      aria-label="الشعبة للجدول الأسبوعي"
                      value={filterSectionId}
                      onChange={(e) => setFilterSectionId(e.target.value)}
                      className="min-h-[40px] px-3 py-1.5 text-xs font-bold rounded-lg border border-slate-300 bg-white"
                    >
                      {weeklySectionsForFilterClass.map((s) => (
                        <option key={s.id} value={s.id}>
                          شعبة {s.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 mb-1">نموذج رقم</label>
                    <input
                      aria-label="نموذج رقم للجدول الأسبوعي"
                      type="text"
                      value={cfgFormNumber}
                      onChange={(e) => setCfgFormNumber(e.target.value)}
                      placeholder="مثال: 4"
                      className="min-h-[40px] w-24 px-3 py-1.5 text-xs font-mono font-bold text-center rounded-lg border border-slate-300 bg-white tabular-nums"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 mb-1">عدد الحصص</label>
                    <input
                      aria-label="عدد الحصص اليومية"
                      type="number"
                      min={1}
                      max={10}
                      value={cfgLessonsCount}
                      onChange={(e) =>
                        setCfgLessonsCount(Math.max(1, Math.min(10, Number(e.target.value) || 6)))
                      }
                      className="min-h-[40px] w-20 px-2.5 py-1.5 text-xs font-mono font-bold text-center rounded-lg border border-slate-300 bg-white tabular-nums"
                    />
                  </div>

                  {canEditSchedules && (
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void handleSaveWeeklyConfig()}
                      className="min-h-[40px] px-3.5 py-1.5 bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white text-xs font-bold rounded-lg cursor-pointer disabled:opacity-50"
                    >
                      حفظ رقم النموذج والحصص
                    </button>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowBulkCopyTools((v) => !v)}
                    className={`min-h-[40px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-lg border transition-colors cursor-pointer ${
                      showBulkCopyTools
                        ? 'bg-[#0B1F3A] text-white border-[#0B1F3A]'
                        : 'bg-white hover:bg-slate-50 text-slate-700 border-slate-300'
                    }`}
                  >
                    <Copy className="w-3.5 h-3.5 text-[#1E4E8C]" />
                    <span>نسخ يوم</span>
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handlePublishWholeScope(true)}
                    className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold rounded-lg cursor-pointer disabled:opacity-50"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    <span>نشر الجدول وإشعار الطلبة</span>
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handlePublishWholeScope(false)}
                    className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold rounded-lg cursor-pointer disabled:opacity-50"
                  >
                    <EyeOff className="w-3.5 h-3.5" />
                    <span>إلغاء النشر</span>
                  </button>
                </div>
              </div>

              {/* Bulk Copy Day Drawer (Sunday - Thursday) */}
              {canEditSchedules && showBulkCopyTools && (
                <div className="pt-3 border-t border-slate-100">
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex flex-wrap items-center gap-2 text-xs">
                    <Copy className="w-4 h-4 text-[#1E4E8C] shrink-0" />
                    <span className="font-extrabold text-[#0B1F3A]">نسخ يوم إلى يوم:</span>
                    <select
                      aria-label="اليوم المصدر"
                      value={copyFromDay}
                      onChange={(e) => setCopyFromDay(e.target.value as DayOfWeekKey)}
                      className="min-h-[34px] px-2 py-1 rounded-lg border border-slate-300 bg-white font-bold"
                    >
                      {WEEKDAYS_SUNDAY_TO_THURSDAY.map((d) => (
                        <option key={d} value={d}>
                          {DAY_OF_WEEK_LABELS[d]}
                        </option>
                      ))}
                    </select>
                    <span className="text-slate-500">←</span>
                    <select
                      aria-label="اليوم الهدف"
                      value={copyToDay}
                      onChange={(e) => setCopyToDay(e.target.value as DayOfWeekKey)}
                      className="min-h-[34px] px-2 py-1 rounded-lg border border-slate-300 bg-white font-bold"
                    >
                      {WEEKDAYS_SUNDAY_TO_THURSDAY.map((d) => (
                        <option key={d} value={d}>
                          {DAY_OF_WEEK_LABELS[d]}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void handleCopyDay()}
                      className="min-h-[34px] px-3 py-1 rounded-lg bg-[#0B1F3A] text-white font-bold cursor-pointer disabled:opacity-50"
                    >
                      نسخ اليوم
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Weekly Timetable Interactive Grid (Columns = Sun..Thu, Rows = Periods, Subject Name Only) */}
          <section className="no-print bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-3 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="font-display text-sm sm:text-base font-extrabold text-[#0B1F3A]">
                  الجدول الأسبوعي التفاعلي ({activeScopeLabel})
                </h3>
                <span className="text-xs font-extrabold text-[#1E4E8C] tabular-nums">
                  نموذج رقم ({cfgFormNumber.trim() || '1'})
                </span>
              </div>
              <span className="text-xs text-slate-500 font-semibold">
                إجمالي الحصص: <strong className="tabular-nums text-[#0B1F3A]">{visibleWeekly.length}</strong>
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] table-fixed border-collapse text-sm text-center">
                <thead>
                  <tr className="bg-[#0B1F3A] text-white">
                    <th className="p-3 border border-slate-700 text-center w-28 text-sm font-extrabold">الحصة</th>
                    {WEEKDAYS_SUNDAY_TO_THURSDAY.map((dayKey) => (
                      <th key={dayKey} className="p-3 border border-slate-700 text-center text-sm sm:text-base font-extrabold">
                        {DAY_OF_WEEK_LABELS[dayKey]}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {periodNumbers.map((p) => (
                    <tr key={p} className="hover:bg-slate-50/70">
                      <th className="p-3 border border-slate-200 bg-slate-50 text-center text-sm sm:text-base font-extrabold text-[#0B1F3A] tabular-nums">
                        الحصة {p}
                      </th>
                      {WEEKDAYS_SUNDAY_TO_THURSDAY.map((dayKey) => {
                        const cellSlots = visibleWeekly.filter(
                          (w) => w.dayOfWeek === dayKey && w.periodNumber === p
                        );
                        return (
                          <td
                            key={dayKey}
                            className="p-2 border border-slate-200 align-middle bg-white text-center"
                          >
                            {cellSlots.length === 0 ? (
                              canEditSchedules ? (
                                <button
                                  type="button"
                                  onClick={() => openDirectCellModal(dayKey, p)}
                                  className="w-full min-h-[82px] p-2.5 rounded-xl border border-dashed border-slate-300 hover:border-[#1E4E8C] hover:bg-sky-50/50 text-slate-500 hover:text-[#0B1F3A] text-xs font-bold flex items-center justify-center gap-1 cursor-pointer transition-all"
                                >
                                  <Plus className="w-4 h-4 text-[#1E4E8C]" />
                                  <span>إضافة مادة</span>
                                </button>
                              ) : (
                                <div className="min-h-[82px]" />
                              )
                            ) : (
                              <div className="space-y-1.5">
                                {cellSlots.map((slot) => (
                                  <div
                                    key={slot.id}
                                    onClick={() => canEditSchedules && openDirectCellModal(dayKey, p, slot)}
                                    className={`min-h-[82px] flex flex-col items-center justify-center p-2.5 rounded-xl border transition-all text-center ${
                                      canEditSchedules ? 'cursor-pointer hover:border-[#1E4E8C]' : ''
                                    } ${
                                      slot.isPublished
                                        ? 'bg-slate-50 border-slate-200'
                                        : 'bg-amber-50/70 border-amber-200'
                                    }`}
                                  >
                                    <p className="font-extrabold text-[#0B1F3A] text-sm sm:text-base leading-snug">
                                      {slot.subjectName}
                                    </p>
                                    {!slot.isPublished && (
                                      <span className="inline-block mt-1 text-[10px] font-bold text-amber-800">
                                        مسودة غير منشورة
                                      </span>
                                    )}
                                    {canEditSchedules && (
                                      <div
                                        className="w-full flex items-center justify-center gap-1.5 pt-1.5 mt-1.5 border-t border-slate-200/70"
                                        onClick={(e) => e.stopPropagation()}
                                      >
                                        <button
                                          type="button"
                                          onClick={() => openDirectCellModal(dayKey, p, slot)}
                                          aria-label={`تعديل حصة ${slot.subjectName}`}
                                          className="p-1 rounded hover:bg-slate-200 text-slate-600 cursor-pointer"
                                        >
                                          <Pencil className="w-3.5 h-3.5" />
                                        </button>
                                        <button
                                          type="button"
                                          disabled={saving}
                                          onClick={() => void handleInlineDeleteWeeklySlot(slot)}
                                          aria-label={`حذف حصة ${slot.subjectName}`}
                                          className="p-1 rounded hover:bg-rose-100 text-rose-600 cursor-pointer disabled:opacity-50"
                                        >
                                          <Trash2 className="w-3.5 h-3.5" />
                                        </button>
                                      </div>
                                    )}
                                  </div>
                                ))}
                              </div>
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* Live A4 Landscape Sheet Preview */}
          <section className="bg-slate-200/70 border border-slate-300 rounded-2xl p-4 sm:p-5 space-y-3 print:p-0 print:bg-white print:border-none">
            <div className="no-print flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-display text-sm sm:text-base font-extrabold text-[#0B1F3A]">
                معاينة مباشرة لصفحة A4 أفقية — {activeScopeLabel} (نموذج رقم {cfgFormNumber.trim() || '1'})
              </h3>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={weeklyExportingType !== null}
                  onClick={() => void handlePrintWeeklyInline()}
                  className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white text-xs font-bold rounded-xl cursor-pointer disabled:opacity-60"
                >
                  <Printer className="w-3.5 h-3.5 text-[#C59B27]" />
                  <span>{weeklyExportingType === 'print' ? 'جاري التحضير...' : 'طباعة A4'}</span>
                </button>
                <button
                  type="button"
                  disabled={weeklyExportingType !== null}
                  onClick={() => void handleDownloadWeeklyInlinePdf()}
                  className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-[#C59B27] hover:bg-[#b58c1f] text-[#0B1F3A] text-xs font-extrabold rounded-xl cursor-pointer disabled:opacity-60"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>{weeklyExportingType === 'pdf' ? 'جاري التصدير...' : 'تصدير PDF'}</span>
                </button>
                <button
                  type="button"
                  disabled={weeklyExportingType !== null}
                  onClick={() => void handleDownloadWeeklyInlinePng()}
                  className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-white hover:bg-slate-100 text-[#0B1F3A] border border-slate-300 text-xs font-bold rounded-xl cursor-pointer disabled:opacity-60"
                >
                  <ImageDown className="w-3.5 h-3.5 text-[#1E4E8C]" />
                  <span>{weeklyExportingType === 'png' ? 'جاري الحفظ...' : 'حفظ صورة'}</span>
                </button>
              </div>
            </div>

            <ResponsiveSheetFrame>
              <div
                ref={weeklySheetRef}
                dir="rtl"
                className="print-a4-root print-sheet a4-landscape-sheet mx-auto border-2 border-black p-4 print:p-2.5 shadow-md bg-white text-black flex flex-col"
              >
                <div className="border border-black p-4 print:p-2.5 flex-1 flex flex-col justify-between gap-3">
                  <div className="space-y-3">
                    <OfficialSheetHeader
                      density="roster"
                      republicHeader={settings.republicHeader}
                      ministryHeader={settings.ministryHeader}
                      directorate={settings.directorate}
                      schoolName={settings.schoolName}
                      emblemUrl={settings.emblemUrl}
                      metaItems={[
                        <span key="scope" className="print-text-sm font-bold text-black">
                          {activeScopeLabel}
                        </span>,
                        <span key="form" className="print-text-sm font-extrabold text-black tabular-nums">
                          نموذج رقم (<span className="print-number-sm">{cfgFormNumber.trim() || '1'}</span>)
                        </span>,
                        <span key="year" className="print-text-sm font-semibold text-black">
                          العام الدراسي:{' '}
                          <span dir="ltr" className="print-number-sm font-bold tabular-nums whitespace-nowrap">
                            {settings.academicYear}
                          </span>
                        </span>,
                      ]}
                    />

                    <div className="text-center border-b border-black/30 pb-2">
                      <h4 className="print-heading font-display text-lg font-extrabold text-black">
                        جدول الدروس الأسبوعي
                      </h4>
                    </div>

                    <table className="w-full table-fixed border-collapse text-center text-base">
                      <thead>
                        <tr className="bg-[#0B1F3A] text-white">
                          <th className="print-text w-28 p-3.5 border border-black text-base font-extrabold text-center">الحصة</th>
                          {WEEKDAYS_SUNDAY_TO_THURSDAY.map((dayKey) => (
                            <th key={dayKey} className="print-text p-3.5 border border-black text-base font-extrabold text-center">
                              {DAY_OF_WEEK_LABELS[dayKey]}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {periodNumbers.map((p) => (
                          <tr key={p} className="odd:bg-white even:bg-slate-50/70">
                            <td className="print-text h-[74px] px-3 py-4 border border-black font-extrabold bg-slate-100 text-black text-base tabular-nums text-center">
                              الحصة <span className="print-number">{p}</span>
                            </td>
                            {WEEKDAYS_SUNDAY_TO_THURSDAY.map((dayKey) => {
                              const slot = visibleWeekly.find(
                                (w) => w.dayOfWeek === dayKey && w.periodNumber === p
                              );
                              return (
                                <td
                                  key={dayKey}
                                  className="print-text-lg h-[74px] px-3 py-4 border border-black align-middle font-extrabold text-black text-base sm:text-[17px] text-center"
                                >
                                  {slot ? slot.subjectName : ''}
                                </td>
                              );
                            })}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  <div className="pt-2 border-t border-black flex items-end justify-between gap-4">
                    <div className="print-footer space-y-1 text-[11px] text-neutral-700 font-semibold">
                      <p className="print-footer">{settings.footerText}</p>
                      <p className="print-footer tabular-nums">
                        تاريخ الإصدار: <span className="print-number-sm">{new Date().toLocaleDateString('ar-IQ')}</span>
                      </p>
                    </div>
                    <PrincipalSignature density="roster" />
                  </div>
                </div>
              </div>
            </ResponsiveSheetFrame>
          </section>

          {/* Direct In-Table Cell Subject Picker Modal */}
          {directCellModal && (
            <div
              role="dialog"
              aria-modal="true"
              aria-label="تحديد مادة الحصة"
              className="no-print fixed top-0 inset-x-0 bottom-0 pb-[env(safe-area-inset-bottom,0px))] z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto"
            >
              <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-md overflow-hidden animate-in fade-in zoom-in-95">
                <div className="bg-[#0B1F3A] text-white px-5 py-4 flex items-center justify-between border-b-2 border-[#C59B27]">
                  <div className="space-y-0.5">
                    <h4 className="font-display text-base font-extrabold flex items-center gap-2">
                      <Plus className="w-4 h-4 text-[#C59B27]" />
                      <span>
                        {directCellModal.existingSlot ? 'تعديل مادة الحصة' : 'إضافة مادة للحصة'}
                      </span>
                    </h4>
                    <p className="text-xs text-slate-300">
                      يوم {DAY_OF_WEEK_LABELS[directCellModal.day]} — الحصة {directCellModal.periodNumber}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setDirectCellModal(null)}
                    aria-label="إغلاق"
                    className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-white/10 cursor-pointer"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>

                <div className="p-5 space-y-4">
                  {error && (
                    <div role="alert" className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-bold whitespace-pre-line">
                      {error}
                    </div>
                  )}
                  {/* Subject Selection Only */}
                  <div className="space-y-1.5">
                    <label className="block text-xs font-bold text-[#0B1F3A]">
                      المادة الدراسية <span className="text-rose-500">*</span>
                    </label>
                    <select
                      aria-label="المادة الدراسية للحصة"
                      value={directCellModal.subjectId}
                      onChange={(e) => {
                        const newSubId = e.target.value;
                        setDirectCellModal((prev) =>
                          prev ? { ...prev, subjectId: newSubId } : null
                        );
                      }}
                      className="w-full min-h-[44px] px-3 py-2 text-sm font-bold text-[#0B1F3A] bg-white rounded-xl border border-slate-300 focus:border-[#1E4E8C]"
                    >
                      {weeklySubjectsForFilterClass.map((s) => (
                        <option key={s.id} value={s.id} className="text-[#0B1F3A] bg-white py-1">
                          {s.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Form Number (editable upon every timetable modification) */}
                  <div className="space-y-1.5">
                    <label className="block text-xs font-bold text-[#0B1F3A]">
                      رقم النموذج المعتمد في الترويسة
                    </label>
                    <input
                      aria-label="رقم النموذج عند التعديل"
                      type="text"
                      value={directCellModal.formNumber}
                      onChange={(e) =>
                        setDirectCellModal((prev) =>
                          prev ? { ...prev, formNumber: e.target.value } : null
                        )
                      }
                      placeholder="مثال: 4"
                      className="w-full min-h-[42px] px-3 py-2 text-sm font-mono font-bold text-[#0B1F3A] bg-slate-50 rounded-xl border border-slate-300 tabular-nums"
                    />
                  </div>

                  {/* Action Buttons */}
                  <div className="pt-3 flex items-center justify-between gap-3 border-t border-slate-100">
                    {directCellModal.existingSlot ? (
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => void handleDeleteDirectSlot()}
                        className="min-h-[40px] px-3.5 py-2 bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-bold rounded-xl cursor-pointer"
                      >
                        حذف الحصة
                      </button>
                    ) : (
                      <div />
                    )}

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setDirectCellModal(null)}
                        className="min-h-[40px] px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold rounded-xl cursor-pointer"
                      >
                        إلغاء
                      </button>
                      <button
                        type="button"
                        disabled={saving || !directCellModal.subjectId}
                        onClick={() => void handleSaveDirectSlot()}
                        className="min-h-[40px] px-5 py-2 bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white text-xs sm:text-sm font-bold rounded-xl cursor-pointer disabled:opacity-50 shadow-xs"
                      >
                        {saving
                          ? 'جاري الحفظ...'
                          : directCellModal.existingSlot
                            ? 'حفظ التعديل'
                            : 'حفظ في الجدول'}
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ================================================================= */}
      {/* SUB-TAB 2: EXAM SCHEDULES OR EXAM SEATING SYSTEM                  */}
      {/* ================================================================= */}
      {subTab === 'exams' && isManager && (
        <div className="no-print bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-2 inline-flex flex-wrap items-center gap-1.5 shadow-xs">
          <button
            type="button"
            onClick={() => setExamsWorkspaceMode('schedules')}
            className={`min-h-[40px] inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs sm:text-sm font-extrabold cursor-pointer transition-colors ${
              examsWorkspaceMode === 'schedules'
                ? 'bg-[#0B1F3A] text-white shadow-xs'
                : 'text-[#0B1F3A] dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <CalendarCheck2 className={`w-4 h-4 ${examsWorkspaceMode === 'schedules' ? 'text-[#C59B27]' : ''}`} />
            <span>جداول الامتحانات ومواد الامتحان</span>
          </button>

          <button
            type="button"
            onClick={() => setExamsWorkspaceMode('seating')}
            className={`min-h-[40px] inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs sm:text-sm font-extrabold cursor-pointer transition-colors ${
              examsWorkspaceMode === 'seating'
                ? 'bg-[#0B1F3A] text-white shadow-xs'
                : 'text-[#0B1F3A] dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <Armchair className={`w-4 h-4 ${examsWorkspaceMode === 'seating' ? 'text-[#C59B27]' : ''}`} />
            <span>أماكن الجلوس الامتحانية والقاعات</span>
          </button>
        </div>
      )}

      {subTab === 'exams' && isManager && examsWorkspaceMode === 'seating' && (
        <ExamSeatingTab
          currentAdmin={currentAdmin}
          classes={classes}
          sections={sections}
          students={students}
          selectedYearId={selectedYearId}
          settings={settings}
        />
      )}

      {subTab === 'exams' && (!isManager || examsWorkspaceMode === 'schedules') && (
        <div className="space-y-5">
          {/* Complete Exam Schedule Builder */}
          {canEditSchedules && (
            <section className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-4 shadow-xs">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                <div>
                  <h3 className="font-display text-sm sm:text-base font-extrabold text-[#0B1F3A] flex items-center gap-2">
                    <FilePlus2 className="w-4 h-4 text-[#C59B27]" />
                    <span>إعداد جدول امتحان متكامل (مرتبط بامتحان محدد)</span>
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {resolvedIsMonthlyExam
                      ? 'الامتحان الشهري: تنقسم العربية والإنجليزية تلقائياً إلى القواعد والأدب وتبقى بقية المواد موحدة.'
                      : 'الامتحان الشامل (نصف السنة / النهائي / الدور الأول / الدور الثاني): تبقى العربية والإنجليزية مواد موحدة بدون تقسيم فرعي.'}
                  </p>
                </div>

                {exBatchRows.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setExBatchRows([])}
                    className="text-xs font-bold text-slate-600 hover:text-rose-700 cursor-pointer"
                  >
                    تفريغ المحرر
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
                <div className="lg:col-span-2">
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    الامتحان المرتبط
                  </label>
                  <select
                    aria-label="الامتحان المرتبط"
                    value={exSelectedExamId}
                    onChange={(e) => setExSelectedExamId(e.target.value)}
                    className="min-h-[40px] w-full px-3 py-1.5 text-xs font-bold rounded-lg border border-slate-300 bg-white"
                  >
                    {activeExamsForYear.map((ex) => (
                      <option key={ex.id} value={ex.id}>
                        {ex.name}
                      </option>
                    ))}
                    <option value="custom">اسم امتحان مخصص...</option>
                  </select>
                </div>

                {exSelectedExamId === 'custom' && (
                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 mb-1">اسم الامتحان</label>
                    <input
                      type="text"
                      value={exCustomTitle}
                      onChange={(e) => setExCustomTitle(e.target.value)}
                      placeholder="مثال: امتحان الشهر الثاني"
                      className="min-h-[40px] w-full px-3 py-1.5 text-xs font-bold rounded-lg border border-slate-300 bg-white"
                    />
                  </div>
                )}

                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">الصف الدراسي</label>
                  <select
                    aria-label="الصف للامتحان"
                    value={exClassId}
                    onChange={(e) => {
                      setExClassId(e.target.value);
                      setExSectionId('all');
                    }}
                    className="min-h-[40px] w-full px-3 py-1.5 text-xs font-bold rounded-lg border border-slate-300 bg-white"
                  >
                    {classes.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">الشعبة</label>
                  <select
                    aria-label="الشعبة للامتحان"
                    value={exSectionId}
                    onChange={(e) => setExSectionId(e.target.value)}
                    className="min-h-[40px] w-full px-3 py-1.5 text-xs font-bold rounded-lg border border-slate-300 bg-white"
                  >
                    <option value="all">كل الشعب</option>
                    {examFormSections.map((s) => (
                      <option key={s.id} value={s.id}>
                        شعبة {s.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">تاريخ البدء المقترح</label>
                  <input
                    type="date"
                    value={exBatchStartDate}
                    onChange={(e) => setExBatchStartDate(e.target.value)}
                    className="min-h-[40px] w-full px-2.5 py-1.5 text-xs font-mono font-bold rounded-lg border border-slate-300 bg-white"
                  />
                </div>

                <div className="grid grid-cols-2 gap-1.5">
                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 mb-1">من (اختياري)</label>
                    <input
                      type="time"
                      value={exDefaultStartTime}
                      onChange={(e) => setExDefaultStartTime(e.target.value)}
                      className="min-h-[40px] w-full px-2 py-1.5 text-xs font-mono rounded-lg border border-slate-300 bg-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 mb-1">إلى (اختياري)</label>
                    <input
                      type="time"
                      value={exDefaultEndTime}
                      onChange={(e) => setExDefaultEndTime(e.target.value)}
                      className="min-h-[40px] w-full px-2 py-1.5 text-xs font-mono rounded-lg border border-slate-300 bg-white"
                    />
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <button
                  type="button"
                  onClick={handleGenerateExamRows}
                  className="min-h-[40px] inline-flex items-center gap-2 px-4 py-2 bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white text-xs font-bold rounded-xl cursor-pointer"
                >
                  <Sparkles className="w-4 h-4 text-[#C59B27]" />
                  <span>توليد جميع مواد الامتحان تلقائياً</span>
                </button>

                <div className="flex flex-wrap items-center gap-2">
                  <select
                    aria-label="إضافة مادة مخصصة"
                    value={exManualSubjectId}
                    onChange={(e) => setExManualSubjectId(e.target.value)}
                    className="min-h-[38px] px-2.5 py-1.5 text-xs font-bold rounded-lg border border-slate-300 bg-slate-50"
                  >
                    {examFormSubjects.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    value={exManualSubjectLabel}
                    onChange={(e) => setExManualSubjectLabel(e.target.value)}
                    placeholder="عنوان مخصص (اختياري)"
                    className="min-h-[38px] px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 bg-slate-50 w-40"
                  />
                  <button
                    type="button"
                    onClick={handleAddManualExamRow}
                    className="min-h-[38px] inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-xs font-bold text-[#0B1F3A] cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>إضافة مادة</span>
                  </button>
                </div>
              </div>

              {/* Batch Conflict Alert */}
              {batchConflicts.length > 0 && (
                <div
                  role="alert"
                  className="p-3 rounded-xl bg-amber-50 border border-amber-300 text-amber-950 text-xs space-y-1"
                >
                  <p className="font-extrabold flex items-center gap-1.5">
                    <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
                    <span>تنبيه تعارض في مواعيد الجدول ({batchConflicts.length}):</span>
                  </p>
                  {batchConflicts.slice(0, 3).map((cf, i) => (
                    <p key={i} className="pr-5">
                      • {cf.reason}
                    </p>
                  ))}
                </div>
              )}

              {/* Batch Rows Editor Table (NO separate Exam Type column) */}
              {exBatchRows.length > 0 && (
                <div className="space-y-3">
                  <div className="overflow-x-auto border border-slate-200 rounded-xl">
                    <table className="w-full text-xs text-center border-collapse min-w-[760px]">
                      <thead>
                        <tr className="bg-[#0B1F3A] text-white">
                          <th className="p-2.5">المادة الامتحانية</th>
                          <th className="p-2.5">التاريخ</th>
                          <th className="p-2.5">اليوم (تلقائي)</th>
                          <th className="p-2.5">من (اختياري)</th>
                          <th className="p-2.5">إلى (اختياري)</th>
                          <th className="p-2.5">ملاحظات / القاعة</th>
                          {canEditExamMaterialFlag && (
                            <th className="p-2.5">المادة الداخلة بالامتحان</th>
                          )}
                          <th className="p-2.5 text-center">إزالة</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {exBatchRows.map((row) => (
                          <tr key={row.rowKey} className="hover:bg-slate-50">
                            <td className="p-2">
                              <input
                                type="text"
                                value={row.subjectName}
                                onChange={(e) =>
                                  setExBatchRows((prev) =>
                                    prev.map((r) =>
                                      r.rowKey === row.rowKey
                                        ? { ...r, subjectName: e.target.value }
                                        : r
                                    )
                                  )
                                }
                                className="min-h-[36px] w-full px-2.5 py-1 text-xs font-bold text-[#0B1F3A] rounded-lg border border-slate-200 bg-white"
                              />
                            </td>
                            <td className="p-2">
                              <input
                                type="date"
                                value={row.examDate}
                                onChange={(e) =>
                                  setExBatchRows((prev) =>
                                    prev.map((r) =>
                                      r.rowKey === row.rowKey
                                        ? { ...r, examDate: e.target.value }
                                        : r
                                    )
                                  )
                                }
                                className="min-h-[36px] px-2 py-1 text-xs font-mono font-bold rounded-lg border border-slate-200 bg-white"
                              />
                            </td>
                            <td className="p-2 font-bold text-[#1E4E8C] whitespace-nowrap">
                              {getArabicWeekdayFromDate(row.examDate)}
                            </td>
                            <td className="p-2">
                              <input
                                type="time"
                                value={row.startTime}
                                onChange={(e) =>
                                  setExBatchRows((prev) =>
                                    prev.map((r) =>
                                      r.rowKey === row.rowKey
                                        ? { ...r, startTime: e.target.value }
                                        : r
                                    )
                                  )
                                }
                                className="min-h-[36px] px-2 py-1 text-xs font-mono rounded-lg border border-slate-200 bg-white"
                              />
                            </td>
                            <td className="p-2">
                              <input
                                type="time"
                                value={row.endTime}
                                onChange={(e) =>
                                  setExBatchRows((prev) =>
                                    prev.map((r) =>
                                      r.rowKey === row.rowKey
                                        ? { ...r, endTime: e.target.value }
                                        : r
                                    )
                                  )
                                }
                                className="min-h-[36px] px-2 py-1 text-xs font-mono rounded-lg border border-slate-200 bg-white"
                              />
                            </td>
                            <td className="p-2">
                              <input
                                type="text"
                                value={row.notes}
                                onChange={(e) =>
                                  setExBatchRows((prev) =>
                                    prev.map((r) =>
                                      r.rowKey === row.rowKey
                                        ? { ...r, notes: e.target.value }
                                        : r
                                    )
                                  )
                                }
                                placeholder="القاعة أو ملاحظة..."
                                className="min-h-[36px] w-full px-2.5 py-1 text-xs rounded-lg border border-slate-200 bg-white"
                              />
                            </td>
                            {canEditExamMaterialFlag && (
                              <td className="p-2">
                                <input
                                  type="text"
                                  maxLength={500}
                                  value={row.examMaterial ?? ''}
                                  onChange={(e) =>
                                    setExBatchRows((prev) =>
                                      prev.map((r) =>
                                        r.rowKey === row.rowKey
                                          ? { ...r, examMaterial: e.target.value }
                                          : r
                                      )
                                    )
                                  }
                                  placeholder="الفصل الأول والفصل الثاني..."
                                  className="min-h-[36px] w-full min-w-[160px] px-2.5 py-1 text-xs rounded-lg border border-slate-200 bg-white"
                                />
                              </td>
                            )}
                            <td className="p-2 text-center">
                              <button
                                type="button"
                                onClick={() =>
                                  setExBatchRows((prev) =>
                                    prev.filter((r) => r.rowKey !== row.rowKey)
                                  )
                                }
                                aria-label={`إزالة ${row.subjectName}`}
                                className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                    <label className="inline-flex items-center gap-2 text-xs font-bold text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={exNotifyStudents}
                        onChange={(e) => setExNotifyStudents(e.target.checked)}
                      />
                      <span>إرسال إشعار تلقائي للطلبة عند النشر</span>
                    </label>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => void handleSaveExamBatch(false)}
                        className="min-h-[40px] px-4 py-2 rounded-xl border border-slate-300 bg-slate-100 hover:bg-slate-200 text-[#0B1F3A] text-xs font-bold cursor-pointer disabled:opacity-50"
                      >
                        حفظ كمسودة
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const clsName =
                            classes.find((c) => c.id === Number(exClassId))?.name || '';
                          const secName =
                            exSectionId === 'all'
                              ? null
                              : sections.find((s) => s.id === Number(exSectionId))?.name || null;
                          setPreviewState({
                            kind: 'exam_draft',
                            title: resolvedExamTitle,
                            className: clsName,
                            sectionName: secName,
                            rows: exBatchRows,
                          });
                        }}
                        className="min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-[#C59B27] bg-amber-50 hover:bg-amber-100 text-[#0B1F3A] text-xs font-bold cursor-pointer"
                      >
                        <Eye className="w-4 h-4 text-[#9B7514]" />
                        <span>معاينة الجدول قبل النشر</span>
                      </button>
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => void handleSaveExamBatch(true)}
                        className="min-h-[40px] inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                      >
                        <CheckCircle2 className="w-4 h-4" />
                        <span>نشر جدول الامتحان بالكامل</span>
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </section>
          )}

          {/* Exam Instructions Section (Manager / Owner Editable Only) */}
          <section className="no-print bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-3 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
              <div>
                <h3 className="font-display text-sm sm:text-base font-extrabold text-[#0B1F3A] flex items-center gap-2">
                  <Info className="w-4 h-4 text-[#C59B27]" />
                  <span>تعليمات جدول الامتحانات (تظهر أسفل صفحة A4)</span>
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {isOwner
                    ? 'يمكنك إضافة وتعديل التعليمات الخاصة بكل امتحان أو التعليمات العامة لتظهر أسفل جدول الامتحانات للطلبة.'
                    : 'للعرض فقط — إضافة وتعديل التعليمات متاح للمدير فقط.'}
                </p>
              </div>
              <select
                aria-label="نطاق التعليمات الامتحانية"
                value={instructionsScopeTitle}
                onChange={(e) => setInstructionsScopeTitle(e.target.value)}
                className="min-h-[38px] px-3 py-1.5 text-xs font-bold rounded-lg border border-slate-300 bg-slate-50"
              >
                <option value="default">عام (افتراضي لجميع جداول الامتحانات)</option>
                {Array.from(
                  new Set([
                    ...(resolvedExamTitle ? [resolvedExamTitle] : []),
                    ...distinctExamNames,
                    ...activeExamsForYear.map((e) => e.name),
                  ])
                )
                  .filter(Boolean)
                  .map((name) => (
                    <option key={name} value={name}>
                      خاص بامتحان: {name}
                    </option>
                  ))}
              </select>
            </div>

            {isOwner ? (
              <div className="space-y-3">
                <textarea
                  aria-label="نص تعليمات جدول الامتحانات"
                  rows={3}
                  value={instructionsDraft}
                  onChange={(e) => setInstructionsDraft(e.target.value)}
                  placeholder="اكتب التعليمات والإرشادات الامتحانية التي ستظهر أسفل جدول الامتحانات..."
                  className="w-full px-3.5 py-2.5 text-xs sm:text-sm rounded-xl border border-slate-300 bg-slate-50/70 focus:bg-white focus:border-[#1E4E8C] leading-relaxed"
                />
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] text-slate-500">
                    النطاق المحدد:{' '}
                    <strong className="text-[#0B1F3A]">
                      {instructionsScopeTitle === 'default'
                        ? 'التعليمات العامة لجميع الامتحانات'
                        : instructionsScopeTitle}
                    </strong>
                  </span>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleSaveExamInstructions()}
                    className="min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                  >
                    <CheckCircle2 className="w-4 h-4 text-[#C59B27]" />
                    <span>{saving ? 'جاري الحفظ...' : 'حفظ التعليمات'}</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-700 leading-relaxed whitespace-pre-line">
                {instructionsDraft.trim() || 'لا توجد تعليمات مسجلة لهذا النطاق حالياً.'}
              </div>
            )}
          </section>

          {/* Published / Draft / Archived Exam Schedules Directory */}
          <section className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-4 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex p-1 rounded-xl bg-slate-100 border border-slate-200">
                  <button
                    type="button"
                    onClick={() => setExamArchiveFilter('active')}
                    className={`min-h-[34px] px-3 py-1 rounded-lg text-xs font-bold cursor-pointer ${
                      examArchiveFilter === 'active'
                        ? 'bg-[#0B1F3A] text-white'
                        : 'text-slate-600'
                    }`}
                  >
                    الجداول النشطة
                  </button>
                  <button
                    type="button"
                    onClick={() => setExamArchiveFilter('archived')}
                    className={`min-h-[34px] px-3 py-1 rounded-lg text-xs font-bold cursor-pointer ${
                      examArchiveFilter === 'archived'
                        ? 'bg-[#0B1F3A] text-white'
                        : 'text-slate-600'
                    }`}
                  >
                    الأرشيف
                  </button>
                </div>

                <select
                  aria-label="تصفية حسب الامتحان"
                  value={filterExamName}
                  onChange={(e) => setFilterExamName(e.target.value)}
                  className="min-h-[38px] px-3 py-1.5 text-xs font-bold rounded-lg border border-slate-300 bg-slate-50"
                >
                  <option value="all">كل الامتحانات</option>
                  {distinctExamNames.map((name) => (
                    <option key={name} value={name}>
                      {name}
                    </option>
                  ))}
                </select>

                {isManager && (
                  <select
                    aria-label="تصفية حسب الصف"
                    value={filterDirectoryClassId}
                    onChange={(e) => setFilterDirectoryClassId(e.target.value)}
                    className="min-h-[38px] px-3 py-1.5 text-xs font-bold rounded-lg border border-slate-300 bg-slate-50"
                  >
                    <option value="">كل الصفوف</option>
                    {classes.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                )}
              </div>

              <span className="text-xs font-bold text-slate-500 tabular-nums">
                الجداول المعروضة: {groupedExamSchedules.length} ({visibleExamEntries.length} مادة)
              </span>
            </div>

            {groupedExamSchedules.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-500 bg-slate-50 border border-dashed border-slate-200 rounded-xl">
                {examArchiveFilter === 'archived'
                  ? 'لا توجد جداول امتحانات مؤرشفة حالياً.'
                  : 'لا توجد جداول امتحانات مسجلة مطابقة للتصفية الحالية.'}
              </div>
            ) : (
              <div className="space-y-4">
                {groupedExamSchedules.map((group) => {
                  const allPublished = group.entries.every((e) => e.isPublished);
                  return (
                    <div
                      key={group.key}
                      className="border border-slate-200 rounded-2xl overflow-hidden bg-slate-50/40"
                    >
                      <div className="bg-[#0B1F3A] text-white px-4 py-3 flex flex-wrap items-center justify-between gap-2 border-b-2 border-[#C59B27]">
                        <div>
                          <h4 className="font-display text-sm font-extrabold text-white">
                            {group.examTitle} — {group.className}{' '}
                            <span className="text-[#C59B27]">
                              ({group.sectionName ? `شعبة ${group.sectionName}` : 'كل الشعب'})
                            </span>
                          </h4>
                          <p className="text-[11px] text-slate-300 tabular-nums">
                            {group.entries.length} مواد ·{' '}
                            {group.isArchived
                              ? 'مؤرشف'
                              : allPublished
                                ? 'منشور للطلبة'
                                : 'يحتوي مسودات غير منشورة'}
                          </p>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              setPreviewState({
                                kind: 'exam_group',
                                title: group.examTitle,
                                className: group.className,
                                sectionName: group.sectionName,
                                entries: group.entries,
                              })
                            }
                            className="min-h-[34px] inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white text-[#0B1F3A] text-xs font-bold cursor-pointer"
                          >
                            <Printer className="w-3.5 h-3.5 text-[#1E4E8C]" />
                            <span>طباعة / PDF</span>
                          </button>

                          <button
                            type="button"
                            onClick={() =>
                              setPreviewState({
                                kind: 'exam_material',
                                title: group.examTitle,
                                className: group.className,
                                sectionName: group.sectionName,
                                entries: group.entries,
                                examGroupRef: group,
                              })
                            }
                            className="min-h-[34px] inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#FDF8E7] hover:bg-[#F9EDC7] text-[#0B1F3A] text-xs font-extrabold border border-[#C59B27] cursor-pointer"
                          >
                            <BookOpen className="w-3.5 h-3.5 text-[#9B7514]" />
                            <span>مادة الامتحان</span>
                          </button>

                          {canEditExamMaterialFlag && !group.isArchived && (
                            <button
                              type="button"
                              onClick={() => openMaterialEditor(group)}
                              className="min-h-[34px] inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#1E4E8C] hover:bg-[#2760AA] text-white text-xs font-bold border border-white/25 cursor-pointer"
                            >
                              <Pencil className="w-3.5 h-3.5 text-[#C59B27]" />
                              <span>تحديد مادة الامتحان</span>
                            </button>
                          )}

                          {canEditSchedules && !group.isArchived && (
                            <>
                              <button
                                type="button"
                                onClick={() => handleLoadGroupIntoEditor(group)}
                                className="min-h-[34px] inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#132F56] hover:bg-[#1E4E8C] text-white text-xs font-bold border border-white/20 cursor-pointer"
                              >
                                <Pencil className="w-3.5 h-3.5 text-[#C59B27]" />
                                <span>تعديل بالمحرر</span>
                              </button>
                              <button
                                type="button"
                                disabled={saving}
                                onClick={() => void handleInlinePublishExamGroup(group, !allPublished)}
                                className="min-h-[34px] inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#C59B27] text-[#0B1F3A] text-xs font-extrabold cursor-pointer disabled:opacity-50"
                              >
                                {allPublished ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                                <span>{allPublished ? 'إخفاء الكل' : 'نشر الكل'}</span>
                              </button>
                            </>
                          )}

                          {canEditSchedules && (
                            <button
                              type="button"
                              disabled={saving}
                              onClick={() => void handleInlineArchiveExamGroup(group, !group.isArchived)}
                              className="min-h-[34px] inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                            >
                              {group.isArchived ? (
                                <>
                                  <ArchiveRestore className="w-3.5 h-3.5 text-[#C59B27]" />
                                  <span>استعادة</span>
                                </>
                              ) : (
                                <>
                                  <Archive className="w-3.5 h-3.5 text-[#C59B27]" />
                                  <span>أرشفة</span>
                                </>
                              )}
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="overflow-x-auto bg-white">
                        <table className="w-full text-xs text-center border-collapse">
                          <thead>
                            <tr className="bg-slate-100 text-[#0B1F3A] border-b border-slate-200">
                              <th className="py-2.5 px-3 font-bold text-center">المادة</th>
                              <th className="py-2.5 px-3 font-bold text-center">اليوم</th>
                              <th className="py-2.5 px-3 font-bold text-center">التاريخ</th>
                              <th className="py-2.5 px-3 font-bold text-center">الوقت</th>
                              <th className="py-2.5 px-3 font-bold text-center">الحالة والملاحظات</th>
                              {canEditSchedules && <th className="py-2.5 px-3 font-bold text-center">إجراءات</th>}
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {group.entries.map((ex) => {
                              const effectiveDate =
                                ex.status === 'postponed' && ex.newExamDate
                                  ? ex.newExamDate
                                  : ex.examDate;
                              return (
                                <tr key={ex.id} className="hover:bg-slate-50/70">
                                  <td className="py-2.5 px-3 font-extrabold text-[#0B1F3A]">
                                    {ex.subjectName}
                                  </td>
                                  <td className="py-2.5 px-3 font-semibold text-[#1E4E8C]">
                                    {getArabicWeekdayFromDate(effectiveDate)}
                                  </td>
                                  <td className="py-2.5 px-3">
                                    <div dir="ltr" className="font-mono font-bold text-[#0B1F3A] inline-block">
                                      {ex.status === 'postponed' && ex.newExamDate ? (
                                        <>
                                          <span className="line-through text-slate-400 mr-1.5">
                                            {ex.examDate}
                                          </span>
                                          <span className="text-amber-700">{ex.newExamDate}</span>
                                        </>
                                      ) : (
                                        ex.examDate
                                      )}
                                    </div>
                                  </td>
                                  <td className="py-2.5 px-3 text-slate-600 tabular-nums">
                                    {ex.startTime
                                      ? `${formatTimeTo12Hour(ex.startTime)}${ex.endTime ? ` - ${formatTimeTo12Hour(ex.endTime)}` : ''}`
                                      : '—'}
                                  </td>
                                  <td className="py-2.5 px-3 space-y-1">
                                    <span
                                      className={`inline-block px-2 py-0.5 rounded font-bold text-[11px] ${
                                        ex.status === 'cancelled'
                                          ? 'bg-rose-100 text-rose-800'
                                          : ex.status === 'postponed'
                                            ? 'bg-amber-100 text-amber-900'
                                            : ex.isPublished
                                              ? 'bg-emerald-100 text-emerald-800'
                                              : 'bg-slate-100 text-slate-600'
                                      }`}
                                    >
                                      {ex.status !== 'scheduled'
                                        ? EXAM_STATUS_LABELS[ex.status]
                                        : ex.isPublished
                                          ? 'منشور للطلبة'
                                          : 'مسودة'}
                                    </span>
                                    {(ex.notes || ex.room) && (
                                      <p className="text-[11px] text-slate-500">
                                        {ex.room ? `${ex.room}${ex.notes ? ` · ${ex.notes}` : ''}` : ex.notes}
                                      </p>
                                    )}
                                    {ex.examMaterial && (
                                      <p className="text-[11px] font-semibold text-[#1E4E8C]">
                                        مادة الامتحان: {ex.examMaterial}
                                      </p>
                                    )}
                                    {ex.postponementReason && (
                                      <p className="text-[10px] text-slate-600">
                                        السبب: {ex.postponementReason}
                                      </p>
                                    )}
                                  </td>
                                  {canEditSchedules && (
                                    <td className="py-2.5 px-3">
                                      <div className="flex flex-wrap items-center justify-end gap-1.5">
                                        <button
                                          type="button"
                                          disabled={saving}
                                          onClick={() => void handleInlineToggleExamPublish(ex)}
                                          className="px-2 py-1 rounded-lg border border-slate-200 hover:bg-slate-100 font-bold text-slate-700 cursor-pointer disabled:opacity-50"
                                        >
                                          {ex.isPublished ? 'إخفاء' : 'نشر'}
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setError(null);
                                            setEditingExamEntry(ex);
                                            setEditSingleDate(ex.examDate);
                                            setEditSingleStart(ex.startTime || '');
                                            setEditSingleEnd(ex.endTime || '');
                                            setEditSingleRoom(ex.room || '');
                                            setEditSingleNotes(ex.notes || '');
                                            setEditSingleExamMaterial(ex.examMaterial || '');
                                          }}
                                          className="px-2 py-1 rounded-lg border border-slate-200 hover:bg-slate-100 font-bold text-slate-700 cursor-pointer"
                                        >
                                          تعديل
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setError(null);
                                            setActionModalExam({ entry: ex, mode: 'postponed' });
                                            setActionNewDate(ex.newExamDate || ex.examDate);
                                            setActionNewStartTime(ex.startTime || '');
                                            setActionNewEndTime(ex.endTime || '');
                                            setActionReason('');
                                          }}
                                          className="px-2 py-1 rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 font-bold text-amber-900 cursor-pointer"
                                        >
                                          تأجيل
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setError(null);
                                            setActionModalExam({ entry: ex, mode: 'cancelled' });
                                            setActionReason('');
                                          }}
                                          className="px-2 py-1 rounded-lg border border-rose-200 hover:bg-rose-50 font-bold text-rose-700 cursor-pointer"
                                        >
                                          إلغاء
                                        </button>
                                        <button
                                          type="button"
                                          disabled={saving}
                                          onClick={() => void handleInlineDeleteExamEntry(ex)}
                                          aria-label={`حذف امتحان ${ex.subjectName}`}
                                          className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50 cursor-pointer disabled:opacity-50"
                                        >
                                          <Trash2 className="w-3.5 h-3.5" />
                                        </button>
                                      </div>
                                    </td>
                                  )}
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      )}

      {/* ================================================================= */}
      {/* SUB-TAB 3: REVISION HISTORY LOG                                   */}
      {/* ================================================================= */}
      {subTab === 'revisions' && isManager && (
        <section className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-4 shadow-xs">
          <div className="flex items-center gap-3 border-b border-slate-100 pb-3">
            <SectionIconBadge icon={History} tone="gold" />
            <div>
              <h3 className="font-display text-sm sm:text-base font-extrabold text-[#0B1F3A]">
                سجل التعديلات على الجداول الأسبوعية والامتحانية
              </h3>
              <p className="text-xs text-slate-500">
                يوثّق كل إضافة أو تعديل أو نشر أو تأجيل أو إلغاء أو أرشفة مع اسم المنفذ وتاريخه ووقته.
              </p>
            </div>
          </div>

          {revisions.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-500 bg-slate-50 border border-dashed border-slate-200 rounded-xl">
              لم تسجل تعديلات على الجداول بعد.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-center border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <th className="py-2.5 px-3 font-bold">التاريخ والوقت</th>
                    <th className="py-2.5 px-3 font-bold">القسم</th>
                    <th className="py-2.5 px-3 font-bold">الإجراء</th>
                    <th className="py-2.5 px-3 font-bold">الصف والشعبة</th>
                    <th className="py-2.5 px-3 font-bold">تفاصيل التغيير</th>
                    <th className="py-2.5 px-3 font-bold">بواسطة</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {revisions.map((rev) => (
                    <tr key={rev.id} className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <span dir="ltr" className="font-mono text-slate-600 inline-block">
                          {rev.createdAt.slice(0, 16).replace('T', ' ')}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 font-bold text-[#0B1F3A]">
                        {rev.scheduleKind === 'weekly' ? 'جدول أسبوعي' : 'جدول امتحانات'}
                      </td>
                      <td className="py-2.5 px-3 font-bold text-[#1E4E8C]">
                        {SCHEDULE_REVISION_ACTION_LABELS[rev.action] || rev.action}
                      </td>
                      <td className="py-2.5 px-3 text-slate-700">
                        {rev.className} {rev.sectionName ? `(${rev.sectionName})` : '(كل الشعب)'}
                      </td>
                      <td className="py-2.5 px-3 text-slate-800 leading-relaxed">{rev.summary}</td>
                      <td className="py-2.5 px-3 font-bold text-[#0B1F3A]">{rev.actorName}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* ================================================================= */}
      {/* EDIT SINGLE EXAM ENTRY MODAL                                      */}
      {/* ================================================================= */}
      {editingExamEntry && (
        <div
          className="fixed top-0 inset-x-0 bottom-[calc(4rem+env(safe-area-inset-bottom,0px))] z-50 bg-slate-900/50 flex items-center justify-center p-4"
          onClick={() => setEditingExamEntry(null)}
        >
          <form
            onSubmit={handleSaveSingleExamEdit}
            onClick={(e) => e.stopPropagation()}
            className="bg-white border border-slate-200 rounded-2xl w-full max-w-md p-5 space-y-4 shadow-xl"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h4 className="font-display text-sm sm:text-base font-extrabold text-[#0B1F3A]">
                تعديل موعد امتحان {editingExamEntry.subjectName}
              </h4>
              <button
                type="button"
                onClick={() => setEditingExamEntry(null)}
                className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {error && (
              <div role="alert" className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-bold whitespace-pre-line">
                {error}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="sm:col-span-2">
                <label className="block font-bold text-slate-700 mb-1">
                  تاريخ الامتحان ({getArabicWeekdayFromDate(editSingleDate)})
                </label>
                <input
                  type="date"
                  required
                  value={editSingleDate}
                  onChange={(e) => setEditSingleDate(e.target.value)}
                  className="min-h-[40px] w-full px-3 py-1.5 font-mono font-bold rounded-lg border border-slate-300"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">من (اختياري)</label>
                <input
                  type="time"
                  value={editSingleStart}
                  onChange={(e) => setEditSingleStart(e.target.value)}
                  className="min-h-[40px] w-full px-2.5 py-1.5 font-mono rounded-lg border border-slate-300"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">إلى (اختياري)</label>
                <input
                  type="time"
                  value={editSingleEnd}
                  onChange={(e) => setEditSingleEnd(e.target.value)}
                  className="min-h-[40px] w-full px-2.5 py-1.5 font-mono rounded-lg border border-slate-300"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block font-bold text-slate-700 mb-1">القاعة</label>
                <input
                  type="text"
                  value={editSingleRoom}
                  onChange={(e) => setEditSingleRoom(e.target.value)}
                  className="min-h-[40px] w-full px-3 py-1.5 rounded-lg border border-slate-300"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block font-bold text-slate-700 mb-1">ملاحظات</label>
                <input
                  type="text"
                  value={editSingleNotes}
                  onChange={(e) => setEditSingleNotes(e.target.value)}
                  className="min-h-[40px] w-full px-3 py-1.5 rounded-lg border border-slate-300"
                />
              </div>
              {canEditExamMaterialFlag && (
                <div className="sm:col-span-2">
                  <label className="block font-bold text-slate-700 mb-1">
                    المادة الداخلة في الامتحان (للإدارة فقط)
                  </label>
                  <textarea
                    rows={2}
                    maxLength={500}
                    value={editSingleExamMaterial}
                    onChange={(e) => setEditSingleExamMaterial(e.target.value)}
                    placeholder="مثال: الفصل الأول والفصل الثاني..."
                    className="w-full px-3 py-1.5 rounded-lg border border-slate-300 leading-relaxed"
                  />
                </div>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setEditingExamEntry(null)}
                className="px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-100 rounded-lg cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-2 text-xs font-bold text-white bg-[#0B1F3A] hover:bg-[#1E4E8C] rounded-lg cursor-pointer"
              >
                حفظ التعديل
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ================================================================= */}
      {/* POSTPONE / CANCEL EXAM MODAL                                      */}
      {/* ================================================================= */}
      {actionModalExam && (
        <div
          className="fixed top-0 inset-x-0 bottom-[calc(4rem+env(safe-area-inset-bottom,0px))] z-50 bg-slate-900/50 flex items-center justify-center p-4"
          onClick={() => setActionModalExam(null)}
        >
          <form
            onSubmit={handleConfirmExamAction}
            onClick={(e) => e.stopPropagation()}
            className="bg-white border border-slate-200 rounded-2xl w-full max-w-md p-5 space-y-4 shadow-xl"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h4 className="font-display text-sm sm:text-base font-extrabold text-[#0B1F3A] flex items-center gap-2">
                {actionModalExam.mode === 'postponed' ? (
                  <CalendarClock className="w-4 h-4 text-amber-600" />
                ) : (
                  <XCircle className="w-4 h-4 text-rose-600" />
                )}
                <span>
                  {actionModalExam.mode === 'postponed'
                    ? `تأجيل امتحان ${actionModalExam.entry.subjectName}`
                    : `إلغاء امتحان ${actionModalExam.entry.subjectName}`}
                </span>
              </h4>
              <button
                type="button"
                onClick={() => setActionModalExam(null)}
                className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {error && (
              <div role="alert" className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-bold whitespace-pre-line">
                {error}
              </div>
            )}

            {actionModalExam.mode === 'postponed' && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div className="sm:col-span-3">
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    الموعد الجديد للامتحان
                  </label>
                  <input
                    type="date"
                    required
                    value={actionNewDate}
                    onChange={(e) => setActionNewDate(e.target.value)}
                    className="min-h-[40px] w-full px-3 py-1.5 text-xs font-mono font-bold rounded-lg border border-slate-300"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">من (اختياري)</label>
                  <input
                    type="time"
                    value={actionNewStartTime}
                    onChange={(e) => setActionNewStartTime(e.target.value)}
                    className="min-h-[38px] w-full px-2 py-1 text-xs font-mono rounded-lg border border-slate-300"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">إلى (اختياري)</label>
                  <input
                    type="time"
                    value={actionNewEndTime}
                    onChange={(e) => setActionNewEndTime(e.target.value)}
                    className="min-h-[38px] w-full px-2 py-1 text-xs font-mono rounded-lg border border-slate-300"
                  />
                </div>
              </div>
            )}

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                سبب {actionModalExam.mode === 'postponed' ? 'التأجيل' : 'الإلغاء'} (يظهر للطلبة)
              </label>
              <textarea
                rows={3}
                required
                value={actionReason}
                onChange={(e) => setActionReason(e.target.value)}
                placeholder="مثال: صادف الموعد عطلة رسمية..."
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300"
              />
            </div>

            <label className="inline-flex items-center gap-2 text-xs font-bold text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={actionNotify}
                onChange={(e) => setActionNotify(e.target.checked)}
              />
              <span>إرسال إشعار عاجل وتلقائي للطلبة المعنيين</span>
            </label>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setActionModalExam(null)}
                className="px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-100 rounded-lg cursor-pointer"
              >
                تراجع
              </button>
              <button
                type="submit"
                disabled={saving}
                className={`px-4 py-2 text-xs font-bold text-white rounded-lg cursor-pointer ${
                  actionModalExam.mode === 'postponed'
                    ? 'bg-amber-600 hover:bg-amber-700'
                    : 'bg-rose-700 hover:bg-rose-800'
                }`}
              >
                {actionModalExam.mode === 'postponed' ? 'تأكيد التأجيل والإشعار' : 'تأكيد الإلغاء والإشعار'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ================================================================= */}
      {/* ADMIN-ONLY EXAM MATERIAL (SYLLABUS) EDITOR MODAL                  */}
      {/* ================================================================= */}
      {materialEditorGroup && canEditExamMaterialFlag && (
        <div
          className="fixed top-0 inset-x-0 bottom-[calc(4rem+env(safe-area-inset-bottom,0px))] z-50 bg-slate-900/60 flex items-center justify-center p-3 sm:p-6 overflow-y-auto"
          onClick={() => setMaterialEditorGroup(null)}
        >
          <form
            onSubmit={handleSaveExamMaterialEditor}
            onClick={(e) => e.stopPropagation()}
            className="bg-white border border-slate-200 rounded-2xl w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden shadow-2xl"
          >
            <div className="bg-[#0B1F3A] text-white px-4 sm:px-5 py-3.5 flex items-center justify-between gap-2 shrink-0 border-b-2 border-[#C59B27]">
              <div className="flex items-center gap-2.5">
                <BookOpen className="w-4 h-4 text-[#C59B27] shrink-0" />
                <div>
                  <h4 className="font-display text-sm sm:text-base font-extrabold text-white">
                    تحديد المادة الداخلة في الامتحان — {materialEditorGroup.examTitle}
                  </h4>
                  <p className="text-[11px] text-slate-300">
                    {materialEditorGroup.className}
                    {materialEditorGroup.sectionName
                      ? ` — شعبة ${materialEditorGroup.sectionName}`
                      : ' — كل الشعب'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setMaterialEditorGroup(null)}
                aria-label="إغلاق نافذة مادة الامتحان"
                className="p-1.5 rounded-lg hover:bg-white/10 text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 sm:p-5 overflow-y-auto space-y-4">
              {error && (
                <div role="alert" className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-bold whitespace-pre-line">
                  {error}
                </div>
              )}
              <p className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5">
                حدد لكل مادة الجزء أو الفصول الداخلة في هذا الامتحان (مثال: الفصل الأول والفصل الثاني). يظهر هذا الجدول بشكل مستقل للطالب والمدرس مع إمكانية الطباعة.
              </p>

              <div className="border border-slate-200 rounded-xl overflow-hidden">
                <table className="w-full text-xs text-center border-collapse">
                  <thead>
                    <tr className="bg-[#0B1F3A] text-white">
                      <th className="py-2.5 px-3 font-bold w-1/3">المادة</th>
                      <th className="py-2.5 px-3 font-bold w-2/3">المادة الداخلة في الامتحان</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {materialEditorGroup.entries.map((entry) => (
                      <tr key={entry.id} className="hover:bg-slate-50/70">
                        <td className="p-3 font-extrabold text-[#0B1F3A] align-middle bg-slate-50/60">
                          {entry.subjectName}
                        </td>
                        <td className="p-2.5">
                          <textarea
                            rows={2}
                            maxLength={500}
                            aria-label={`المادة الداخلة في الامتحان لمادة ${entry.subjectName}`}
                            value={materialDrafts[entry.id] ?? ''}
                            onChange={(e) =>
                              setMaterialDrafts((prev) => ({
                                ...prev,
                                [entry.id]: e.target.value,
                              }))
                            }
                            placeholder="مثال: الفصل الأول والفصل الثاني..."
                            className="w-full px-3 py-2 text-xs font-medium rounded-lg border border-slate-300 bg-white focus:border-[#1E4E8C] leading-relaxed"
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <label className="inline-flex items-center gap-2 text-xs font-bold text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={materialNotifyStudents}
                  onChange={(e) => setMaterialNotifyStudents(e.target.checked)}
                />
                <span>إرسال إشعار للطلبة عند حفظ التعديلات (للجداول المنشورة)</span>
              </label>
            </div>

            <div className="px-4 sm:px-5 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setMaterialEditorGroup(null)}
                className="min-h-[40px] px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-200 rounded-xl cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={saving}
                className="min-h-[40px] inline-flex items-center gap-1.5 px-5 py-2 text-xs font-extrabold text-white bg-[#0B1F3A] hover:bg-[#1E4E8C] rounded-xl cursor-pointer disabled:opacity-50"
              >
                <CheckCircle2 className="w-4 h-4 text-[#C59B27]" />
                <span>{saving ? 'جاري الحفظ...' : 'حفظ مادة الامتحان'}</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ================================================================= */}
      {/* LIVE A4 PRINT / PDF / PNG PREVIEW MODAL FOR EXAM SCHEDULES        */}
      {/* ================================================================= */}
      {previewState && (
        <div
          className="fixed top-0 inset-x-0 bottom-0 pb-[env(safe-area-inset-bottom,0px))] z-50 bg-slate-900/60 flex items-center justify-center p-3 sm:p-6 overflow-y-auto"
          onClick={() => setPreviewState(null)}
        >
          <style media="print">{`@page { size: A4 ${previewState.kind === 'weekly' ? 'landscape' : 'portrait'}; margin: 7mm; }`}</style>
          <div
            className="bg-slate-100 rounded-2xl w-full max-w-5xl max-h-[92vh] flex flex-col overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="bg-[#0B1F3A] text-white px-4 py-3 flex flex-wrap items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2">
                {previewState.kind === 'exam_material' ? (
                  <BookOpen className="w-4 h-4 text-[#C59B27]" />
                ) : (
                  <CalendarCheck2 className="w-4 h-4 text-[#C59B27]" />
                )}
                <span className="font-display text-sm font-bold">
                  {previewState.kind === 'exam_material'
                    ? `معاينة وطباعة مادة الامتحان — ${previewState.title} (نموذج A4 عمودي)`
                    : `معاينة وطباعة ${previewState.title} (نموذج A4 عمودي)`}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {previewState.kind === 'exam_material' &&
                  canEditExamMaterialFlag &&
                  previewState.examGroupRef && (
                    <button
                      type="button"
                      onClick={() => {
                        const grp = previewState.examGroupRef!;
                        setPreviewState(null);
                        openMaterialEditor(grp);
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#1E4E8C] hover:bg-[#2760AA] text-white text-xs font-bold rounded-lg cursor-pointer"
                    >
                      <Pencil className="w-3.5 h-3.5 text-[#C59B27]" />
                      <span>تعديل مادة الامتحان</span>
                    </button>
                  )}
                <button
                  type="button"
                  disabled={exportingPdf}
                  onClick={() => void handlePrintPreviewSheet()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#C59B27] hover:bg-[#b58d1f] text-[#0B1F3A] text-xs font-extrabold rounded-lg cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>طباعة A4</span>
                </button>
                <button
                  type="button"
                  disabled={exportingPdf}
                  onClick={() => void handleDownloadPreviewPdf()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white text-[#0B1F3A] text-xs font-extrabold rounded-lg cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5 text-[#1E4E8C]" />
                  <span>{exportingPdf ? 'جاري التصدير...' : 'تصدير PDF'}</span>
                </button>
                <button
                  type="button"
                  disabled={exportingPdf}
                  onClick={() => void handleDownloadPreviewPng()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white/95 hover:bg-white text-[#0B1F3A] text-xs font-extrabold rounded-lg cursor-pointer"
                >
                  <ImageDown className="w-3.5 h-3.5 text-[#1E4E8C]" />
                  <span>حفظ صورة</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewState(null)}
                  aria-label="إغلاق المعاينة"
                  className="p-1.5 rounded-lg hover:bg-white/10 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-auto p-3 sm:p-6">
              <ResponsiveSheetFrame>
                {previewState.kind === 'exam_material' ? (
                  <ExamMaterialSheet
                    sheetRef={printSheetRef}
                    settings={settings}
                    examTitle={previewState.title}
                    className={previewState.className}
                    sectionName={previewState.sectionName}
                    entries={previewState.entries ?? []}
                  />
                ) : (
                  <div
                    ref={printSheetRef}
                    dir="rtl"
                    className="print-a4-root print-sheet a4-sheet mx-auto border-2 border-black p-5 print:p-3 bg-white text-black flex flex-col"
                  >
                    <div className="border border-black p-5 print:p-3 flex-1 flex flex-col justify-between gap-4">
                      <div className="space-y-4">
                        <OfficialSheetHeader
                          compact
                          republicHeader={settings.republicHeader}
                          ministryHeader={settings.ministryHeader}
                          directorate={settings.directorate}
                          schoolName={settings.schoolName}
                          emblemUrl={settings.emblemUrl}
                          metaItems={[
                            <span key="exam" className="print-text-sm font-extrabold text-black">
                              الامتحان: {previewState.title}
                            </span>,
                            <span key="scope" className="print-text-sm font-bold text-black">
                              {previewState.className}
                              {previewState.sectionName ? ` — شعبة ${previewState.sectionName}` : ' — كل الشعب'}
                            </span>,
                            <span key="year" className="print-text-sm font-semibold text-black">
                              العام الدراسي:{' '}
                              <span dir="ltr" className="print-number-sm font-bold tabular-nums whitespace-nowrap">
                                {settings.academicYear}
                              </span>
                            </span>,
                          ]}
                        />

                        <div className="text-center border-b border-black/30 pb-2">
                          <h4 className="print-heading font-display text-lg font-extrabold text-black">
                            جدول {previewState.title}
                          </h4>
                        </div>

                        <table className="w-full border-collapse text-xs text-center">
                          <thead>
                            <tr className="bg-[#0B1F3A] text-white">
                              <th className="print-text p-2.5 border border-black text-center w-12">ت</th>
                              <th className="print-text p-2.5 border border-black text-center">المادة</th>
                              <th className="print-text p-2.5 border border-black text-center w-36">التاريخ</th>
                              <th className="print-text p-2.5 border border-black text-center">الملاحظات</th>
                            </tr>
                          </thead>
                          <tbody>
                            {(previewState.entries ?? []).map((ex, idx) => (
                              <tr key={ex.id} className="odd:bg-white even:bg-slate-50/70">
                                <td className="print-number-sm p-2 border border-black text-center font-bold tabular-nums">
                                  {idx + 1}
                                </td>
                                <td className="print-text p-2 border border-black text-center font-extrabold">
                                  {ex.subjectName}
                                </td>
                                <td dir="ltr" className="print-number-sm p-2 border border-black font-mono text-center tabular-nums">
                                  {ex.status === 'postponed' && ex.newExamDate
                                    ? `${ex.newExamDate} (بدل ${ex.examDate})`
                                    : ex.examDate}
                                </td>
                                <td className="print-text-sm p-2 border border-black text-center">
                                  {formatExamScheduleNotesCell(ex)}
                                </td>
                              </tr>
                            ))}
                            {(previewState.rows ?? []).map((r, idx) => (
                              <tr key={r.rowKey} className="odd:bg-white even:bg-slate-50/70">
                                <td className="print-number-sm p-2 border border-black text-center font-bold tabular-nums">
                                  {idx + 1}
                                </td>
                                <td className="print-text p-2 border border-black text-center font-extrabold">
                                  {r.subjectName}
                                </td>
                                <td dir="ltr" className="print-number-sm p-2 border border-black font-mono text-center tabular-nums">
                                  {r.examDate}
                                </td>
                                <td className="print-text-sm p-2 border border-black text-center">
                                  {[r.room ? `قاعة ${r.room}` : '', r.notes].filter(Boolean).join(' — ')}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>

                        {/* Dedicated Instructions Block Below Exam Table */}
                        <div className="border border-black p-3.5 min-h-[116px] text-right bg-white">
                          <h5 className="print-subheading font-display text-sm font-extrabold text-black pb-1.5 mb-2 border-b border-black/30">
                            التعليمات
                          </h5>
                          {resolvedPreviewInstructions ? (
                            <p className="print-text-sm text-xs leading-relaxed text-black whitespace-pre-line">
                              {resolvedPreviewInstructions}
                            </p>
                          ) : (
                            <div className="min-h-[64px]" />
                          )}
                        </div>
                      </div>

                      <div className="pt-3 border-t border-black flex items-end justify-between gap-4">
                        <p className="print-footer text-[11px] text-neutral-700 font-semibold">
                          {settings.footerText}
                        </p>
                        <PrincipalSignature compact />
                      </div>
                    </div>
                  </div>
                )}
              </ResponsiveSheetFrame>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
