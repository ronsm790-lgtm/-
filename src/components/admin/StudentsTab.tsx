import { useEffect, useMemo, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Eye,
  EyeOff,
  FileSpreadsheet,
  FileText,
  GraduationCap,
  History,
  Link2Off,
  Pencil,
  Plus,
  Search,
  Trash2,
  Upload,
  UserCheck,
  UserCog,
  UserPlus,
  UsersRound,
  UserX,
  X,
} from 'lucide-react';
import { apiDownload, apiFetch } from '../../lib/api.ts';
import { getClassColorTheme } from '../../lib/classColors.ts';
import { sortStudentsAlphabetically } from '../../lib/gradeRules.ts';
import { saveWithOfflineFallback } from '../../lib/offlineSync.ts';
import {
  listStudentPortalAccountsMap,
  unlinkStudentGoogleAccount,
} from '../../lib/superAppService.ts';
import { parseSpreadsheetBuffer } from '../../lib/spreadsheet.ts';
import { useUndo } from '../../lib/undoManager.tsx';
import {
  evaluateValidationGate,
  validateStudentRecord,
} from '../../lib/validationRules.ts';
import {
  GRADE_STATUS_LABELS,
  type AdminUser,
  type AllPublishedReportCard,
  type Exam,
  type GradeStatus,
  type ImportPreviewResponse,
  type PortalUserDoc,
  type PublicReportCard,
  type SchoolClass,
  type Section,
  type Student,
} from '../../types/school.ts';
import { AllResultsReportCard, ReportCard } from '../ReportCard.tsx';
import { ActionMenu } from '../ui/ActionMenu.tsx';
import { SectionIconBadge } from './SectionIconBadge.tsx';
import {
  ValidationFeedbackPanel,
  ValidationOverrideAuditModal,
} from './ValidationFeedbackPanel.tsx';

interface StudentsTabProps {
  currentAdmin?: AdminUser | null;
  students: Student[];
  classes: SchoolClass[];
  sections: Section[];
  exams: Exam[];
  selectedYearId?: number | null;
  canManage: boolean;
  onStudentDeleted?: (student: Student) => void;
  onChanged: () => void;
}

export function StudentsTab({
  currentAdmin = null,
  students,
  classes,
  sections,
  exams,
  selectedYearId = null,
  canManage,
  onStudentDeleted,
  onChanged,
}: StudentsTabProps) {
  const { pushUndo } = useUndo();

  const [portalAccountsMap, setPortalAccountsMap] = useState<Record<string, PortalUserDoc>>({});
  const [googleFilter, setGoogleFilter] = useState<'all' | 'linked' | 'unlinked'>('all');
  const [confirmUnlinkCode, setConfirmUnlinkCode] = useState<string | null>(null);
  const [confirmDeleteStudent, setConfirmDeleteStudent] = useState<Student | null>(null);
  const [deletingStudentId, setDeletingStudentId] = useState<number | null>(null);
  const [optimisticallyDeletedIds, setOptimisticallyDeletedIds] = useState<Set<number>>(() => new Set());

  const [query, setQuery] = useState('');
  const [filterClassId, setFilterClassId] = useState<string>(() =>
    classes[0] ? String(classes[0].id) : ''
  );
  const [filterSectionId, setFilterSectionId] = useState<string>('');
  const [showStudentsList, setShowStudentsList] = useState<boolean>(true);
  const [showImportPanel, setShowImportPanel] = useState<boolean>(false);

  const [exporting, setExporting] = useState(false);
  const [downloadingTpl, setDownloadingTpl] = useState(false);
  const [editing, setEditing] = useState<Student | null>(null);
  const [creating, setCreating] = useState(false);

  const [fullName, setFullName] = useState('');
  const [inquiryCode, setInquiryCode] = useState('');
  const [parentWhatsapp, setParentWhatsapp] = useState('');
  const [classId, setClassId] = useState<string>(classes[0] ? String(classes[0].id) : '');
  const [sectionId, setSectionId] = useState<string>('');
  const [isActive, setIsActive] = useState(true);
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [formOverrideReason, setFormOverrideReason] = useState('');
  const [showAuditModal, setShowAuditModal] = useState(false);

  // Merged Student Excel Import state (students only)
  const [importDefaultClassId, setImportDefaultClassId] = useState<string>(
    classes[0] ? String(classes[0].id) : ''
  );
  const [importDefaultSectionId, setImportDefaultSectionId] = useState<string>('');
  const [allowUpdateExisting, setAllowUpdateExisting] = useState<boolean>(false);
  const [rawRows, setRawRows] = useState<Record<string, string>[]>([]);
  const [importFileName, setImportFileName] = useState('');
  const [importOverrideReason, setImportOverrideReason] = useState('');
  const [preview, setPreview] = useState<ImportPreviewResponse<any> | null>(null);
  const [importBusy, setImportBusy] = useState(false);

  // Academic view & report card preview
  const [academicStudent, setAcademicStudent] = useState<Student | null>(null);
  const [academicRows, setAcademicRows] = useState<
    Array<{
      id: number;
      examId: number;
      examName: string;
      subjectName: string;
      maxScore: number;
      score: number | null;
      status: GradeStatus;
      updatedAt: string;
    }>
  >([]);
  const [previewReport, setPreviewReport] = useState<PublicReportCard | null>(null);
  const [previewAllReport, setPreviewAllReport] = useState<AllPublishedReportCard | null>(null);

  useEffect(() => {
    if (classes.length === 0) {
      if (filterClassId !== '') {
        setFilterClassId('');
        setFilterSectionId('');
      }
      return;
    }
    const exists = classes.some((c) => String(c.id) === filterClassId);
    if (!filterClassId || !exists) {
      setFilterClassId(String(classes[0].id));
      setFilterSectionId('');
    }
  }, [classes, filterClassId]);

  useEffect(() => {
    let mounted = true;
    listStudentPortalAccountsMap()
      .then((map) => {
        if (mounted) setPortalAccountsMap(map);
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, [students]);

  useEffect(() => {
    if (!importDefaultClassId && classes[0]) setImportDefaultClassId(String(classes[0].id));
  }, [classes, importDefaultClassId]);

  const availableSectionsForForm = useMemo(
    () => sections.filter((s) => s.classId === Number(classId)),
    [sections, classId]
  );

  const importDefaultSections = useMemo(
    () => sections.filter((s) => s.classId === Number(importDefaultClassId)),
    [sections, importDefaultClassId]
  );

  useEffect(() => {
    setOptimisticallyDeletedIds((prev) => {
      if (prev.size === 0) return prev;
      const liveIds = new Set(students.map((st) => st.id));
      let changed = false;
      const next = new Set<number>();
      for (const id of prev) {
        if (liveIds.has(id)) {
          next.add(id);
        } else {
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [students]);

  const visibleStudents = useMemo(() => {
    if (optimisticallyDeletedIds.size === 0) return students;
    return students.filter((st) => !optimisticallyDeletedIds.has(st.id));
  }, [students, optimisticallyDeletedIds]);

  const classCounts = useMemo(() => {
    const map = new Map<number, number>();
    for (const st of visibleStudents) {
      map.set(st.classId, (map.get(st.classId) ?? 0) + 1);
    }
    return map;
  }, [visibleStudents]);

  const selectedClassObj = useMemo(
    () => classes.find((c) => String(c.id) === filterClassId) ?? classes[0] ?? null,
    [classes, filterClassId]
  );

  const selectedClassSections = useMemo(
    () => (selectedClassObj ? sections.filter((s) => s.classId === selectedClassObj.id) : []),
    [sections, selectedClassObj]
  );

  const effectiveFilterClassId = selectedClassObj ? String(selectedClassObj.id) : '';

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const matched = visibleStudents.filter((st) => {
      if (effectiveFilterClassId && st.classId !== Number(effectiveFilterClassId)) return false;
      if (filterSectionId && st.sectionId !== Number(filterSectionId)) return false;
      if (googleFilter !== 'all') {
        const linkedEmail = portalAccountsMap[st.inquiryCode]?.linkedGoogleEmail;
        if (googleFilter === 'linked' && !linkedEmail) return false;
        if (googleFilter === 'unlinked' && linkedEmail) return false;
      }
      if (
        q &&
        !st.fullName.toLowerCase().includes(q) &&
        !st.inquiryCode.toLowerCase().includes(q) &&
        !(st.parentWhatsapp || '').toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
    return sortStudentsAlphabetically(matched);
  }, [visibleStudents, query, effectiveFilterClassId, filterSectionId, googleFilter, portalAccountsMap]);

  const handleUnlinkStudentGoogle = async (st: Student) => {
    setError(null);
    setNotice(null);
    try {
      await unlinkStudentGoogleAccount(st.inquiryCode);
      setPortalAccountsMap((prev) => {
        const next = { ...prev };
        if (next[st.inquiryCode]) {
          next[st.inquiryCode] = { ...next[st.inquiryCode], linkedGoogleEmail: null, linkedGoogleUid: null };
        }
        return next;
      });
      setConfirmUnlinkCode(null);
      setNotice(`تم فك ارتباط حساب Google للطالب (${st.fullName}) بنجاح؛ يمكنه الآن الربط من جديد.`);
    } catch (err: any) {
      setError(err?.message || 'تعذر فك ارتباط حساب Google.');
    }
  };

  const actorRole = currentAdmin?.role ?? 'teacher';

  const formValidationIssues = useMemo(() => {
    if (!creating && !editing) return [];
    const resolvedSecId = Number(sectionId || availableSectionsForForm[0]?.id) || null;
    return validateStudentRecord(
      {
        fullName,
        inquiryCode,
        classId: classId ? Number(classId) : null,
        sectionId: resolvedSecId,
        parentWhatsapp,
        notes,
      },
      students,
      classes,
      sections,
      {
        editingStudentId: editing?.id ?? null,
        editingInquiryCode: editing?.inquiryCode ?? null,
        academicYearId: selectedYearId ?? editing?.academicYearId ?? null,
      }
    );
  }, [
    availableSectionsForForm,
    classId,
    classes,
    creating,
    editing,
    fullName,
    inquiryCode,
    notes,
    parentWhatsapp,
    sectionId,
    sections,
    selectedYearId,
    students,
  ]);

  const formGate = useMemo(
    () => evaluateValidationGate(formValidationIssues, actorRole, formOverrideReason),
    [actorRole, formOverrideReason, formValidationIssues]
  );

  const importGate = useMemo(
    () => evaluateValidationGate(preview?.validationIssues ?? [], actorRole, importOverrideReason),
    [actorRole, importOverrideReason, preview?.validationIssues]
  );

  const openCreate = () => {
    const defaultCls = effectiveFilterClassId || (classes[0]?.id ? String(classes[0].id) : '');
    const defaultSec =
      filterSectionId ||
      String(sections.find((s) => s.classId === Number(defaultCls))?.id ?? '');
    setEditing(null);
    setCreating(true);
    setFullName('');
    setInquiryCode('');
    setParentWhatsapp('');
    setClassId(String(defaultCls));
    setSectionId(String(defaultSec));
    setIsActive(true);
    setNotes('');
    setFormOverrideReason('');
    setError(null);
  };

  const openEdit = (st: Student) => {
    setCreating(false);
    setEditing(st);
    setFullName(st.fullName);
    setInquiryCode(st.inquiryCode);
    setParentWhatsapp(st.parentWhatsapp || '');
    setClassId(String(st.classId));
    setSectionId(String(st.sectionId));
    setIsActive(st.isActive);
    setNotes(st.notes);
    setFormOverrideReason('');
    setError(null);
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    if (!formGate.canSave) {
      setError(formGate.blockingMessage || 'يرجى معالجة أخطاء التحقق أو توثيق سبب التجاوز قبل الحفظ.');
      return;
    }
    setSaving(true);
    try {
      const prevStudent = editing;
      const resolvedSectionId = Number(sectionId || availableSectionsForForm[0]?.id);
      const payload = {
        fullName: fullName.trim(),
        inquiryCode: inquiryCode.trim(),
        parentWhatsapp: parentWhatsapp.trim(),
        classId: Number(classId),
        sectionId: resolvedSectionId,
        isActive,
        notes: notes.trim(),
        ...(formOverrideReason.trim() ? { overrideReason: formOverrideReason.trim() } : {}),
        ...(selectedYearId ? { yearId: selectedYearId } : {}),
      };
      if (editing) {
        const res = await saveWithOfflineFallback(
          `/api/admin/students/${editing.id}`,
          'PUT',
          payload,
          `تحديث بيانات الطالب (${payload.fullName})`
        );
        if (res.queued) {
          setNotice(
            `تم حفظ تعديلات الطالب (${payload.fullName}) محلياً وستُزامن تلقائياً فور عودة الإنترنت.`
          );
          setEditing(null);
          setCreating(false);
          return;
        }
        if (prevStudent) {
          pushUndo(
            `التراجع عن تعديل بيانات الطالب: ${prevStudent.fullName}`,
            async () => {
              await apiFetch(`/api/admin/students/${prevStudent.id}`, {
                method: 'PUT',
                body: JSON.stringify({
                  fullName: prevStudent.fullName,
                  inquiryCode: prevStudent.inquiryCode,
                  parentWhatsapp: prevStudent.parentWhatsapp ?? '',
                  classId: prevStudent.classId,
                  sectionId: prevStudent.sectionId,
                  isActive: prevStudent.isActive,
                  notes: prevStudent.notes,
                  yearId: prevStudent.academicYearId ?? selectedYearId ?? undefined,
                }),
              });
              onChanged();
            }
          );
        }
        setNotice(`تم تحديث بيانات الطالب (${payload.fullName}) وحفظها في Cloud Firestore بنجاح.`);
      } else {
        const res = await saveWithOfflineFallback(
          '/api/admin/students',
          'POST',
          payload,
          `إضافة الطالب (${payload.fullName})`
        );
        if (res.queued) {
          setNotice(
            `تم حفظ الطالب (${payload.fullName}) محلياً وسيُرفع تلقائياً فور عودة الإنترنت.`
          );
          setEditing(null);
          setCreating(false);
          return;
        }
        setNotice(`تمت إضافة الطالب (${payload.fullName}) وحفظه في Cloud Firestore بنجاح.`);
      }
      setEditing(null);
      setCreating(false);
      onChanged();
    } catch (err: any) {
      setError(err?.message || 'تعذر حفظ بيانات الطالب.');
    } finally {
      setSaving(false);
    }
  };

  const openDeleteConfirm = (st: Student) => {
    setError(null);
    setConfirmDeleteStudent(st);
  };

  const handleConfirmDelete = async () => {
    const st = confirmDeleteStudent;
    if (!st || deletingStudentId !== null) return;
    setError(null);
    setNotice(null);
    setDeletingStudentId(st.id);
    try {
      const targetYearId = st.academicYearId ?? selectedYearId;
      const params = new URLSearchParams();
      if (targetYearId) params.set('yearId', String(targetYearId));
      if (st.inquiryCode) params.set('inquiryCode', st.inquiryCode);
      const qs = params.toString() ? `?${params.toString()}` : '';
      const res = await saveWithOfflineFallback(
        `/api/admin/students/${st.id}${qs}`,
        'DELETE',
        { yearId: targetYearId ?? undefined, inquiryCode: st.inquiryCode },
        `حذف سجل الطالب (${st.fullName})`
      );
      if (res.queued) {
        setConfirmDeleteStudent(null);
        setNotice(`تم جدولة حذف الطالب (${st.fullName}) للمزامنة التلقائية فور عودة الإنترنت.`);
        return;
      }
      setOptimisticallyDeletedIds((prev) => {
        const next = new Set(prev);
        next.add(st.id);
        return next;
      });
      if (editing?.id === st.id) {
        setEditing(null);
        setCreating(false);
      }
      if (academicStudent?.id === st.id) {
        setAcademicStudent(null);
        setPreviewReport(null);
        setPreviewAllReport(null);
      }
      setConfirmDeleteStudent(null);
      onStudentDeleted?.(st);
      setNotice(`تم حذف الطالب (${st.fullName}) من قاعدة البيانات Firestore وتحديث السجل بنجاح.`);
      onChanged();
    } catch (err: any) {
      setConfirmDeleteStudent(null);
      setError(err?.message || `تعذر حذف الطالب (${st.fullName}) من قاعدة البيانات.`);
    } finally {
      setDeletingStudentId(null);
    }
  };

  const handleToggleActive = async (st: Student) => {
    setError(null);
    setNotice(null);
    const prevActive = st.isActive;
    const targetYearId = st.academicYearId ?? selectedYearId;
    try {
      await apiFetch(`/api/admin/students/${st.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          fullName: st.fullName,
          inquiryCode: st.inquiryCode,
          classId: st.classId,
          sectionId: st.sectionId,
          isActive: !prevActive,
          notes: st.notes,
          ...(targetYearId ? { yearId: targetYearId } : {}),
        }),
      });
      pushUndo(
        `التراجع عن تغيير حالة الطالب: ${st.fullName}`,
        async () => {
          await apiFetch(`/api/admin/students/${st.id}`, {
            method: 'PUT',
            body: JSON.stringify({
              fullName: st.fullName,
              inquiryCode: st.inquiryCode,
              classId: st.classId,
              sectionId: st.sectionId,
              isActive: prevActive,
              notes: st.notes,
              ...(targetYearId ? { yearId: targetYearId } : {}),
            }),
          });
          onChanged();
        }
      );
      onChanged();
    } catch (err: any) {
      setError(err?.message || 'تعذر تحديث حالة الطالب.');
    }
  };

  const handleExportExcel = async () => {
    setError(null);
    setExporting(true);
    try {
      const qs = new URLSearchParams({
        ...(selectedYearId ? { yearId: String(selectedYearId) } : {}),
        ...(effectiveFilterClassId ? { classId: effectiveFilterClassId } : {}),
        ...(filterSectionId ? { sectionId: filterSectionId } : {}),
      }).toString();
      await apiDownload(`/api/admin/export/students.xlsx?${qs}`, 'سجل-الطلبة.xlsx');
    } catch (err: any) {
      setError(err?.message || 'تعذر تصدير قائمة الطلاب.');
    } finally {
      setExporting(false);
    }
  };

  const handleDownloadStudentTemplate = async () => {
    setError(null);
    setDownloadingTpl(true);
    try {
      const qs = new URLSearchParams({
        ...(selectedYearId ? { yearId: String(selectedYearId) } : {}),
        ...(effectiveFilterClassId ? { classId: effectiveFilterClassId } : {}),
        ...(filterSectionId ? { sectionId: filterSectionId } : {}),
      }).toString();
      await apiDownload(
        `/api/admin/export/template/students${qs ? `?${qs}` : ''}`,
        'قالب_استيراد_الطلبة.xlsx'
      );
    } catch (err: any) {
      setError(err?.message || 'تعذر تنزيل قالب الطلبة.');
    } finally {
      setDownloadingTpl(false);
    }
  };

  const runImportPreview = async (
    rowsToPreview: Record<string, string>[],
    overrideFileName?: string
  ) => {
    const res = await apiFetch<ImportPreviewResponse<any>>('/api/admin/import/preview', {
      method: 'POST',
      body: JSON.stringify({
        type: 'students',
        rows: rowsToPreview,
        fileName: overrideFileName ?? importFileName,
        ...(selectedYearId ? { yearId: selectedYearId } : {}),
        options: {
          defaultClassId: importDefaultClassId ? Number(importDefaultClassId) : null,
          defaultSectionId: importDefaultSectionId ? Number(importDefaultSectionId) : null,
          allowUpdateExisting,
          ...(selectedYearId ? { yearId: selectedYearId } : {}),
        },
      }),
    });
    setPreview(res);
  };

  useEffect(() => {
    if (rawRows.length > 0) {
      runImportPreview(rawRows).catch(() => {});
    }
  }, [importDefaultClassId, importDefaultSectionId, allowUpdateExisting]);

  const handleStudentExcelUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setNotice(null);
    setPreview(null);
    setImportOverrideReason('');
    setImportFileName(file.name);
    setImportBusy(true);
    try {
      const buffer = await file.arrayBuffer();
      const normalized = parseSpreadsheetBuffer(buffer, file.name);
      setRawRows(normalized);
      await runImportPreview(normalized, file.name);
    } catch (err: any) {
      setError(err?.message || 'تعذر قراءة ملف Excel / CSV.');
    } finally {
      setImportBusy(false);
      e.target.value = '';
    }
  };

  const handleCommitStudentImport = async () => {
    if (rawRows.length === 0) return;
    if (!importGate.canSave) {
      setError(importGate.blockingMessage || 'يرجى توثيق سبب التجاوز للتحذيرات قبل اعتماد الاستيراد.');
      return;
    }
    setImportBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch<{ importedCount: number; rejectedCount: number }>(
        '/api/admin/import/commit',
        {
          method: 'POST',
          body: JSON.stringify({
            type: 'students',
            rows: rawRows,
            fileName: importFileName,
            ...(importOverrideReason.trim() ? { overrideReason: importOverrideReason.trim() } : {}),
            ...(selectedYearId ? { yearId: selectedYearId } : {}),
            options: {
              defaultClassId: importDefaultClassId ? Number(importDefaultClassId) : null,
              defaultSectionId: importDefaultSectionId ? Number(importDefaultSectionId) : null,
              allowUpdateExisting,
              ...(selectedYearId ? { yearId: selectedYearId } : {}),
            },
          }),
        }
      );
      setNotice(
        `تم استيراد ${res.importedCount} طالب بنجاح${res.rejectedCount > 0 ? ` (مرفوض: ${res.rejectedCount})` : ''}.`
      );
      setRawRows([]);
      setImportFileName('');
      setImportOverrideReason('');
      setPreview(null);
      onChanged();
    } catch (err: any) {
      setError(err?.message || 'تعذر تنفيذ استيراد الطلبة.');
    } finally {
      setImportBusy(false);
    }
  };

  const openAcademic = async (st: Student) => {
    setAcademicStudent(st);
    setPreviewReport(null);
    setPreviewAllReport(null);
    try {
      const targetYearId = st.academicYearId ?? selectedYearId;
      const yearQs = targetYearId ? `?yearId=${targetYearId}` : '';
      const data = await apiFetch<{ grades: any[] }>(`/api/admin/students/${st.id}/academic${yearQs}`);
      setAcademicRows(data.grades);
    } catch {
      setAcademicRows([]);
    }
  };

  const loadReportPreview = async (studentId: number, examId: number | 'all') => {
    setError(null);
    setPreviewReport(null);
    setPreviewAllReport(null);
    try {
      const yearQs = selectedYearId ? `&yearId=${selectedYearId}` : '';
      const data = await apiFetch<{
        mode: 'all' | 'single';
        report?: PublicReportCard;
        allReport?: AllPublishedReportCard;
      }>(`/api/admin/report-card?studentId=${studentId}&examId=${examId}&includeDrafts=true${yearQs}`);
      if (data.mode === 'all' && data.allReport) {
        setPreviewAllReport(data.allReport);
      } else if (data.report) {
        setPreviewReport(data.report);
      }
    } catch (err: any) {
      setError(err?.message || 'لا توجد درجات مسجلة لهذا الامتحان.');
    }
  };

  const classTabsGridClass =
    classes.length <= 2
      ? 'grid-cols-2'
      : classes.length === 3
        ? 'grid-cols-3'
        : 'grid-cols-2 sm:grid-cols-4';

  const selectedClassTheme = getClassColorTheme(selectedClassObj?.name || '');
  const canViewAuditOverrides = actorRole === 'owner' || actorRole === 'supervisor';
  const actionButtonCount = (canManage ? 3 : 0) + (canViewAuditOverrides ? 1 : 0) + 2;
  const actionGridClass =
    actionButtonCount >= 6
      ? 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-6'
      : actionButtonCount === 5
        ? 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-5'
        : actionButtonCount === 4
          ? 'grid-cols-2 lg:grid-cols-4'
          : actionButtonCount === 3
            ? 'grid-cols-3'
            : 'grid-cols-2';
  const uniformActionBtnBase =
    'w-full h-[36px] inline-flex items-center justify-center gap-1.5 px-2 text-[11px] sm:text-xs font-bold rounded-lg border cursor-pointer transition-colors whitespace-nowrap disabled:opacity-50 min-w-0';

  return (
    <div className="space-y-3 print:space-y-0">
      {/* Horizontal Class Tabs — Replaces "كل الصفوف" dropdown */}
      {classes.length > 0 && (
        <div
          role="tablist"
          aria-label="اختيار الصف الدراسي"
          className={`no-print grid ${classTabsGridClass} gap-1.5 w-full`}
        >
          {classes.map((c) => {
            const theme = getClassColorTheme(c.name);
            const cnt = classCounts.get(c.id) ?? 0;
            const active = selectedClassObj?.id === c.id;
            return (
              <button
                key={c.id}
                type="button"
                role="tab"
                aria-selected={active}
                data-active={active ? 'true' : 'false'}
                onClick={() => {
                  setFilterClassId(String(c.id));
                  setFilterSectionId('');
                }}
                className={`min-h-[46px] sm:min-h-[42px] px-1.5 sm:px-3 py-1.5 rounded-xl border text-center transition-all cursor-pointer flex flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-1.5 min-w-0 ${
                  active
                    ? 'bg-[#0B1F3A] text-white border-[#0B1F3A] ring-1 ring-[#C59B27]/60 shadow-xs'
                    : `${theme.badgeBg} ${theme.badgeText} ${theme.badgeBorder} hover:brightness-95 dark:bg-slate-900 dark:border-slate-700 dark:text-slate-200`
                }`}
              >
                <span className="text-[11px] sm:text-xs font-extrabold leading-snug max-w-full truncate">
                  {c.name}
                </span>
                <span
                  className={`min-w-[24px] h-[17px] px-1.5 rounded-full text-[10px] font-bold inline-flex items-center justify-center tabular-nums shrink-0 leading-none ${
                    active
                      ? 'bg-[#C59B27] text-[#0B1F3A]'
                      : 'bg-white/85 dark:bg-slate-800 text-[#0B1F3A] dark:text-slate-200'
                  }`}
                >
                  {cnt}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {/* Selected Class Card — Compact Filters, Search, and Uniform Actions Grid */}
      <div className="no-print bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3 sm:p-3.5 space-y-2.5 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-2.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <SectionIconBadge icon={UsersRound} tone="navy" size="sm" />
            <div className="min-w-0 space-y-0.5">
              <h3 className="font-display text-xs sm:text-sm font-extrabold text-[#0B1F3A] dark:text-white leading-normal">
                {selectedClassObj ? `طلبة ${selectedClassObj.name}` : 'دليل وسجلات الطلبة'}
              </h3>
              <p className="text-[10.5px] text-slate-500 dark:text-slate-400 tabular-nums leading-normal">
                إجمالي الصف: {selectedClassObj ? classCounts.get(selectedClassObj.id) ?? 0 : visibleStudents.length} طالب · مرتبون أبجدياً
              </p>
            </div>
          </div>
          <span
            className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold tabular-nums shrink-0 leading-none ${selectedClassTheme.badgeBg} ${selectedClassTheme.badgeText} ${selectedClassTheme.badgeBorder}`}
          >
            المطابقون: {filtered.length}
          </span>
        </div>

        {/* Section Dropdown + Google Link Status + Search */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 items-center">
          <select
            aria-label="تصفية حسب الشعبة"
            value={filterSectionId}
            onChange={(e) => setFilterSectionId(e.target.value)}
            className="w-full min-w-0 !h-9 !min-h-[36px] px-2 !pl-6 text-xs font-bold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-[#0B1F3A] dark:text-slate-100 focus:border-[#1E4E8C] focus:outline-none truncate"
          >
            <option value="">كل الشعب</option>
            {selectedClassSections.map((s) => (
              <option key={s.id} value={s.id}>
                شعبة {s.name}
              </option>
            ))}
          </select>

          <select
            aria-label="حالة ربط Google"
            value={googleFilter}
            onChange={(e) => setGoogleFilter(e.target.value as 'all' | 'linked' | 'unlinked')}
            className="w-full min-w-0 !h-9 !min-h-[36px] px-2 !pl-6 text-xs font-bold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-[#0B1F3A] dark:text-slate-100 focus:border-[#1E4E8C] focus:outline-none truncate"
          >
            <option value="all">كل حالات الربط</option>
            <option value="linked">مرتبط بحساب Google</option>
            <option value="unlinked">غير مرتبط</option>
          </select>

          <div className="relative col-span-2 min-w-0">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="بحث بالاسم، الهوية الوطنية، أو واتساب..."
              className="!h-9 !min-h-[36px] w-full pr-8 pl-2.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-[#0B1F3A] dark:text-slate-100 focus:border-[#1E4E8C] focus:outline-none"
            />
          </div>
        </div>

        {/* Uniform Symmetrical Action Buttons Grid */}
        <div className={`grid ${actionGridClass} gap-2 pt-1 border-t border-slate-100 dark:border-slate-800`}>
          {canManage && (
            <>
              <button
                type="button"
                onClick={openCreate}
                className={`${uniformActionBtnBase} bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white border-[#0B1F3A]`}
              >
                <Plus className="w-3.5 h-3.5 text-[#C59B27] shrink-0" />
                <span className="truncate">إضافة طالب</span>
              </button>

              <button
                type="button"
                onClick={() => setShowImportPanel((v) => !v)}
                className={`${uniformActionBtnBase} ${
                  showImportPanel
                    ? 'bg-[#1E4E8C] text-white border-[#1E4E8C]'
                    : 'bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-[#0B1F3A] dark:text-slate-100 border-slate-300 dark:border-slate-700'
                }`}
              >
                <Upload className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{showImportPanel ? 'إغلاق الاستيراد' : 'استيراد Excel'}</span>
              </button>
            </>
          )}

          <button
            type="button"
            disabled={exporting}
            onClick={() => void handleExportExcel()}
            className={`${uniformActionBtnBase} bg-emerald-50 dark:bg-emerald-950/40 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 border-emerald-300 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200`}
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400 shrink-0" />
            <span className="truncate">{exporting ? 'جاري التصدير...' : 'تصدير Excel'}</span>
          </button>

          {canManage && (
            <button
              type="button"
              disabled={downloadingTpl}
              onClick={() => void handleDownloadStudentTemplate()}
              className={`${uniformActionBtnBase} bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 border-slate-300 dark:border-slate-700 text-[#0B1F3A] dark:text-slate-100`}
            >
              <Download className="w-3.5 h-3.5 text-[#1E4E8C] dark:text-[#C59B27] shrink-0" />
              <span className="truncate">{downloadingTpl ? 'جاري التنزيل...' : 'قالب Excel'}</span>
            </button>
          )}

          {canViewAuditOverrides && (
            <button
              type="button"
              onClick={() => setShowAuditModal(true)}
              className={`${uniformActionBtnBase} bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 border-slate-300 dark:border-slate-700 text-[#0B1F3A] dark:text-slate-100`}
            >
              <History className="w-3.5 h-3.5 text-slate-600 dark:text-slate-300 shrink-0" />
              <span className="truncate">سجل التجاوزات</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setShowStudentsList((v) => !v)}
            className={`${uniformActionBtnBase} bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200`}
          >
            {showStudentsList ? (
              <EyeOff className="w-3.5 h-3.5 shrink-0" />
            ) : (
              <Eye className="w-3.5 h-3.5 shrink-0" />
            )}
            <span className="truncate">{showStudentsList ? 'إخفاء الجدول' : 'عرض الجدول'}</span>
          </button>
        </div>
      </div>

      {notice && (
        <div role="status" className="no-print flex items-center gap-2 p-3.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-900 text-sm">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {error && (
        <div role="alert" className="no-print p-3 rounded-lg bg-red-50 border border-red-200 text-red-800 text-sm">
          {error}
        </div>
      )}

      {/* Merged Student-Only Excel Import & Template Section */}
      {canManage && showImportPanel && (
        <section className="no-print bg-white border border-[#1E4E8C]/30 rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
            <div className="flex items-center gap-3">
              <SectionIconBadge icon={FileSpreadsheet} tone="emerald" />
              <div>
                <h3 className="font-display text-base font-bold text-[#0B1F3A]">
                  استيراد وتصدير قوائم الطلبة (Excel / CSV)
                </h3>
                <p className="text-xs text-slate-600 mt-0.5">
                  نزّل قالب الطلبة الرسمي ثم ارفع ملف Excel ليتم فحصه قبل الاعتماد (مخصص لبيانات الطلبة فقط).
                </p>
              </div>
            </div>
            <button
              type="button"
              disabled={downloadingTpl}
              onClick={handleDownloadStudentTemplate}
              className="min-h-[44px] inline-flex items-center gap-1.5 px-3.5 py-2 bg-slate-100 hover:bg-slate-200 text-[#0B1F3A] border border-slate-300 text-xs font-bold rounded-lg cursor-pointer disabled:opacity-50"
            >
              <Download className="w-4 h-4 text-[#1E4E8C]" />
              <span>{downloadingTpl ? 'جاري التنزيل...' : 'تنزيل قالب الطلبة (Excel)'}</span>
            </button>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-3 items-end">
            <div className="lg:col-span-2 grid grid-cols-2 gap-2 sm:gap-3 items-end">
              <div className="min-w-0">
                <label className="block text-[11px] font-bold text-slate-600 mb-1 truncate">
                  الصف الافتراضي (إذا خلا في الملف)
                </label>
                <select
                  value={importDefaultClassId}
                  onChange={(e) => {
                    setImportDefaultClassId(e.target.value);
                    setImportDefaultSectionId('');
                  }}
                  className="w-full min-w-0 !h-9 !min-h-[36px] px-2 !pl-6 text-xs font-bold rounded-lg border border-slate-300 bg-white truncate"
                >
                  {classes.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="min-w-0">
                <label className="block text-[11px] font-bold text-slate-600 mb-1 truncate">
                  الشعبة الافتراضية
                </label>
                <select
                  value={importDefaultSectionId}
                  onChange={(e) => setImportDefaultSectionId(e.target.value)}
                  className="w-full min-w-0 !h-9 !min-h-[36px] px-2 !pl-6 text-xs font-bold rounded-lg border border-slate-300 bg-white truncate"
                >
                  <option value="">تلقائي من الملف أو أول شعبة</option>
                  {importDefaultSections.map((s) => (
                    <option key={s.id} value={s.id}>
                      شعبة {s.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={allowUpdateExisting}
                  onChange={(e) => setAllowUpdateExisting(e.target.checked)}
                />
                <span>تحديث الطلبة الموجودين</span>
              </label>
              <label className="min-h-[44px] inline-flex items-center gap-2 px-4 py-2 bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white text-xs font-bold rounded-lg cursor-pointer">
                <Upload className="w-4 h-4 text-[#C59B27]" />
                <span>{importBusy ? 'جاري الفحص...' : 'رفع ملف الطلبة'}</span>
                <input
                  type="file"
                  accept=".xlsx,.xls,.csv"
                  onChange={handleStudentExcelUpload}
                  className="sr-only"
                />
              </label>
            </div>
          </div>

          {preview && (
            <div className="space-y-3 pt-2 border-t border-slate-100">
              {preview.duplicateFileWarning && (
                <div className="rounded-xl bg-amber-50 border border-amber-300 p-3.5 text-xs text-amber-950 flex items-start gap-2.5">
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <p className="font-extrabold">{preview.duplicateFileWarning.message}</p>
                    <p className="text-[11px] text-amber-800">
                      اسم الملف الحالي: {preview.duplicateFileWarning.fileName} — بصمة البيانات:{' '}
                      <span className="font-mono">{preview.duplicateFileWarning.fileHash}</span>
                    </p>
                  </div>
                </div>
              )}

              {(preview.validationIssues?.length ?? 0) > 0 && (
                <ValidationFeedbackPanel
                  issues={preview.validationIssues ?? []}
                  actorRole={actorRole}
                  overrideReason={importOverrideReason}
                  onOverrideReasonChange={setImportOverrideReason}
                  title="فحص ملف الاستيراد واكتشاف التكرارات"
                  compact
                />
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-50 border border-slate-200 rounded-lg px-4 py-2.5 text-xs">
                <div className="flex items-center gap-4 tabular-nums">
                  <span>
                    الإجمالي: <strong>{preview.totalRows}</strong>
                  </span>
                  <span className="text-emerald-700">
                    صالح: <strong>{preview.validCount}</strong>
                  </span>
                  <span className="text-red-700">
                    مرفوض: <strong>{preview.invalidCount}</strong>
                  </span>
                  {(preview.warningCount ?? 0) > 0 && (
                    <span className="text-amber-700">
                      تحذيرات: <strong>{preview.warningCount}</strong>
                    </span>
                  )}
                </div>
                {preview.validCount > 0 && (
                  <button
                    type="button"
                    disabled={importBusy || !importGate.canSave}
                    onClick={handleCommitStudentImport}
                    className="min-h-[40px] px-4 py-1.5 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold rounded-lg cursor-pointer disabled:opacity-50"
                  >
                    اعتماد واستيراد الطلبة الصالحين ({preview.validCount})
                  </button>
                )}
              </div>

              <div className="max-h-60 overflow-auto border border-slate-200 rounded-lg">
                <table className="w-full text-xs text-center border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 font-bold text-slate-600">
                      <th className="px-2.5 py-2 text-center">الصف</th>
                      <th className="px-2.5 py-2 text-center">الحالة</th>
                      <th className="px-2.5 py-2 text-center">اسم الطالب</th>
                      <th className="px-2.5 py-2 text-center">رقم الهوية</th>
                      <th className="px-2.5 py-2 text-center">الملاحظات والتحذيرات</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {preview.rows.map((r) => (
                      <tr
                        key={r.rowNumber}
                        className={
                          !r.valid
                            ? 'bg-red-50/50'
                            : (r.warnings?.length ?? 0) > 0
                              ? 'bg-amber-50/50'
                              : 'bg-white'
                        }
                      >
                        <td className="px-2.5 py-1.5 font-mono tabular-nums">{r.rowNumber}</td>
                        <td className="px-2.5 py-1.5 font-bold">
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
                        <td className="px-2.5 py-1.5 font-bold text-[#0B1F3A]">
                          {r.normalized?.fullName || r.raw['اسم الطالب'] || '—'}
                        </td>
                        <td className="px-2.5 py-1.5 font-mono text-[#1E4E8C] tabular-nums">
                          {r.normalized?.inquiryCode || r.raw['رقم الهوية الوطنية'] || '—'}
                        </td>
                        <td className="px-2.5 py-1.5">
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
        </section>
      )}

      {/* Add / Edit Student Form */}
      {(creating || editing) && (
        <form
          onSubmit={handleSave}
          className="no-print bg-white border border-[#1E4E8C]/40 rounded-xl p-5 space-y-4 shadow-xs"
        >
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2.5">
              <SectionIconBadge icon={editing ? UserCog : UserPlus} tone="blue" size="sm" />
              <h3 className="font-display text-base font-bold text-[#0B1F3A]">
                {editing ? `تعديل بيانات: ${editing.fullName}` : 'تسجيل طالب جديد'}
              </h3>
            </div>
            <button
              type="button"
              aria-label="إغلاق النموذج"
              onClick={() => {
                setCreating(false);
                setEditing(null);
              }}
              className="text-slate-500 hover:text-slate-800 cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">الاسم الكامل</label>
              <input
                type="text"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                required
                className="min-h-[44px] w-full px-3 py-2 text-sm rounded-lg border border-slate-300"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">رقم البطاقة الوطنية (الهوية)</label>
              <input
                type="text"
                inputMode="numeric"
                value={inquiryCode}
                onChange={(e) => setInquiryCode(e.target.value)}
                placeholder="رقم البطاقة الوطنية"
                required
                className="min-h-[44px] w-full px-3 py-2 text-sm rounded-lg border border-slate-300 font-mono tracking-wider tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">رقم واتساب ولي الأمر</label>
              <input
                type="tel"
                dir="ltr"
                value={parentWhatsapp}
                onChange={(e) => setParentWhatsapp(e.target.value)}
                placeholder="07701234567"
                className="min-h-[44px] w-full px-3 py-2 text-sm rounded-lg border border-slate-300 font-mono text-right"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">الصف الدراسي</label>
              <select
                value={classId}
                onChange={(e) => {
                  const nextCid = e.target.value;
                  setClassId(nextCid);
                  const firstSec = sections.find((s) => s.classId === Number(nextCid));
                  setSectionId(firstSec ? String(firstSec.id) : '');
                }}
                className="min-h-[44px] w-full px-3 py-2 text-sm rounded-lg border border-slate-300 bg-white"
              >
                {classes.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">الشعبة</label>
              <select
                value={
                  sectionId || (availableSectionsForForm[0]?.id ? String(availableSectionsForForm[0].id) : '')
                }
                onChange={(e) => setSectionId(e.target.value)}
                className="min-h-[44px] w-full px-3 py-2 text-sm rounded-lg border border-slate-300 bg-white"
              >
                {availableSectionsForForm.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {formValidationIssues.length > 0 && (
            <ValidationFeedbackPanel
              issues={formValidationIssues}
              actorRole={actorRole}
              overrideReason={formOverrideReason}
              onOverrideReasonChange={setFormOverrideReason}
              title="نتائج فحص بيانات الطالب"
              compact
            />
          )}

          <div className="flex flex-wrap items-center justify-between gap-4 pt-2">
            <label className="inline-flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={isActive}
                onChange={(e) => setIsActive(e.target.checked)}
                className="rounded border-slate-300"
              />
              <span>حساب الطالب نشط ومسموح له بالاستعلام</span>
            </label>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setCreating(false);
                  setEditing(null);
                }}
                className="min-h-[44px] px-4 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-100 rounded-lg cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={saving || !formGate.canSave}
                className="min-h-[44px] px-5 py-2 text-sm font-bold text-white bg-[#0B1F3A] hover:bg-[#1E4E8C] rounded-lg cursor-pointer disabled:opacity-60"
              >
                {saving ? 'جاري الحفظ...' : 'حفظ البيانات'}
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Students Table — Compact Full View Sorted أ → ي */}
      {!showStudentsList ? (
        <div className="no-print bg-white border border-slate-200 rounded-xl p-6 text-center space-y-3">
          <p className="text-sm font-bold text-[#0B1F3A]">
            تم إخفاء جدول الطلبة مؤقتاً (إجمالي المطابقين: {filtered.length} طالب — مرتبون أبجدياً من أ إلى ي)
          </p>
          <button
            type="button"
            onClick={() => setShowStudentsList(true)}
            className="min-h-[44px] inline-flex items-center gap-2 px-4 py-2 bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white text-xs font-bold rounded-lg cursor-pointer"
          >
            <Eye className="w-4 h-4 text-[#C59B27]" />
            <span>عرض قائمة الطلاب كاملة</span>
          </button>
        </div>
      ) : (
        <div className="no-print bg-white border border-slate-200 rounded-xl overflow-hidden">
          {filtered.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">
              لا يوجد طلاب مطابقون لمعايير البحث الحالية.
            </div>
          ) : (
            <>
              {/* Compact Mobile Student List */}
              <div className="sm:hidden divide-y divide-slate-200/70">
                {filtered.map((st, idx) => {
                  const theme = getClassColorTheme(st.className || '');
                  return (
                    <div key={st.id} className={`px-2.5 py-1.5 flex items-center justify-between gap-2 ${theme.rowBg}`}>
                      <div className="min-w-0 flex-1 flex items-center gap-1.5">
                        <span className="text-[10px] tabular-nums text-slate-400 w-4 shrink-0 text-center">
                          {idx + 1}
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="text-[11.5px] font-bold text-[#0B1F3A] truncate leading-tight">
                            {st.fullName}
                          </p>
                          <p className="text-[9.5px] text-slate-600 truncate tabular-nums">
                            {st.className} · شعبة {st.sectionName} · {st.inquiryCode}
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => void openAcademic(st)}
                          title="معاينة الدرجات"
                          className="p-1.5 rounded bg-white border border-slate-200 text-[#1E4E8C] cursor-pointer"
                        >
                          <Eye className="w-3.5 h-3.5" />
                        </button>
                        {canManage && (
                          <>
                            <button
                              type="button"
                              onClick={() => openEdit(st)}
                              title="تعديل"
                              aria-label={`تعديل ${st.fullName}`}
                              className="p-1.5 rounded bg-white border border-slate-200 text-[#0B1F3A] cursor-pointer"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => openDeleteConfirm(st)}
                              title="حذف الطالب"
                              aria-label={`حذف الطالب ${st.fullName}`}
                              className="p-1.5 rounded bg-rose-50 border border-rose-200 text-rose-700 hover:bg-rose-100 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="hidden sm:block overflow-x-auto">
                <table className="w-full text-xs text-center border-collapse" data-testid="students-main-table">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-xs font-extrabold text-slate-600">
                    <th className="px-2.5 py-2.5 text-center">ت</th>
                    <th className="px-3 py-2.5 text-center">اسم الطالب (أ ← ي)</th>
                    <th className="px-2.5 py-2.5 text-center">رقم الهوية</th>
                    <th className="px-2.5 py-2.5 text-center">الصف والشعبة</th>
                    <th className="px-2.5 py-2.5 text-center">حساب Google</th>
                    <th className="px-2.5 py-2.5 text-center">الحالة</th>
                    <th className="px-2.5 py-2.5 text-center">الإجراءات</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/70">
                  {filtered.map((st, idx) => {
                    const theme = getClassColorTheme(st.className || '');
                    const linkedEmail = portalAccountsMap[st.inquiryCode]?.linkedGoogleEmail || null;
                    return (
                      <tr key={st.id} className={`${theme.rowBg} ${theme.rowHoverBg} transition-colors`}>
                        <td className="px-1.5 py-2 text-center tabular-nums text-[11px] text-slate-500 font-semibold">
                          {idx + 1}
                        </td>
                        <td className="px-2 py-2 text-center font-bold text-[#0B1F3A] text-xs leading-snug">
                          {st.fullName}
                        </td>
                        <td className="px-1.5 py-2 text-center font-mono text-[11px] font-semibold text-[#1E4E8C] tabular-nums">
                          {st.inquiryCode}
                        </td>
                        <td className="px-1.5 py-2 text-center text-[11.5px] font-bold text-[#0B1F3A] leading-snug">
                          {st.className} · {st.sectionName}
                        </td>
                        <td className="px-2.5 py-2 text-center text-xs">
                          {linkedEmail ? (
                            <div className="flex items-center justify-center gap-1.5">
                              <span dir="ltr" className="font-mono text-emerald-700 font-semibold truncate max-w-[160px]" title={linkedEmail}>
                                {linkedEmail}
                              </span>
                              {canManage &&
                                (confirmUnlinkCode === st.inquiryCode ? (
                                  <span className="inline-flex items-center gap-1 text-[10px]">
                                    <button
                                      type="button"
                                      onClick={() => void handleUnlinkStudentGoogle(st)}
                                      className="text-rose-700 font-bold hover:underline cursor-pointer"
                                    >
                                      تأكيد فك الربط
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setConfirmUnlinkCode(null)}
                                      className="text-slate-500 cursor-pointer"
                                    >
                                      إلغاء
                                    </button>
                                  </span>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => setConfirmUnlinkCode(st.inquiryCode)}
                                    title="فك ربط حساب Google"
                                    className="p-1 text-amber-700 hover:bg-amber-50 rounded cursor-pointer"
                                  >
                                    <Link2Off className="w-3.5 h-3.5" />
                                  </button>
                                ))}
                            </div>
                          ) : (
                            <span className="text-slate-400">غير مرتبط</span>
                          )}
                        </td>
                        <td className="px-2.5 py-2 text-center text-xs font-bold">
                          <span className={st.isActive ? 'text-emerald-700' : 'text-slate-400'}>
                            {st.isActive ? 'نشط' : 'معطل'}
                          </span>
                        </td>
                        <td className="px-1.5 py-2 text-center">
                          <div className="inline-flex flex-nowrap items-center justify-center gap-0.5 lg:gap-1">
                            <button
                              type="button"
                              onClick={() => openAcademic(st)}
                              title={`عرض الملف الأكاديمي للطالب ${st.fullName}`}
                              aria-label={`عرض الملف الأكاديمي للطالب ${st.fullName}`}
                              className="p-1.5 text-slate-600 hover:text-[#1E4E8C] hover:bg-white/80 rounded-md cursor-pointer shrink-0"
                            >
                              <Eye className="w-3.5 h-3.5" />
                            </button>
                            {canManage && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => handleToggleActive(st)}
                                  title={st.isActive ? `تعطيل ${st.fullName}` : `تنشيط ${st.fullName}`}
                                  aria-label={st.isActive ? `تعطيل ${st.fullName}` : `تنشيط ${st.fullName}`}
                                  className="p-1.5 text-slate-600 hover:text-[#1E4E8C] hover:bg-white/80 rounded-md cursor-pointer shrink-0"
                                >
                                  {st.isActive ? (
                                    <UserX className="w-3.5 h-3.5 text-amber-700" />
                                  ) : (
                                    <UserCheck className="w-3.5 h-3.5 text-emerald-700" />
                                  )}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => openEdit(st)}
                                  title={`تعديل ${st.fullName}`}
                                  aria-label={`تعديل ${st.fullName}`}
                                  className="p-1.5 text-slate-600 hover:text-[#0B1F3A] hover:bg-white/80 rounded-md cursor-pointer shrink-0"
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  data-testid={`delete-student-btn-${st.id}`}
                                  onClick={() => openDeleteConfirm(st)}
                                  title={`حذف الطالب ${st.fullName}`}
                                  aria-label={`حذف الطالب ${st.fullName}`}
                                  className="inline-flex items-center gap-1 px-1.5 py-1 text-[10.5px] font-bold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-md cursor-pointer transition-colors whitespace-nowrap shrink-0"
                                >
                                  <Trash2 className="w-3 h-3 shrink-0" />
                                  <span>حذف</span>
                                </button>
                              </>
                            )}
                          </div>
                        </td>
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

      {/* Academic Record & Individual PDF Preview */}
      {academicStudent && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4 print:border-none print:rounded-none print:p-0 print:space-y-0">
          <div className="no-print flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
            <div className="flex items-center gap-3">
              <SectionIconBadge icon={GraduationCap} tone="gold" />
              <div>
                <h3 className="font-display text-base font-bold text-[#0B1F3A]">
                  السجل الأكاديمي: {academicStudent.fullName}
                </h3>
                <p className="text-xs text-slate-500">
                  {academicStudent.className} · شعبة {academicStudent.sectionName} · رقم الهوية الوطنية{' '}
                  <span className="font-mono">{academicStudent.inquiryCode}</span>
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <ActionMenu
                label="عرض كشف أو بطاقة (A4)"
                icon={FileText}
                variant="navy"
                items={[
                  {
                    id: 'card-all',
                    label: 'البطاقة الشاملة (كل الامتحانات A4 بالعرض)',
                    description: 'النموذج العراقي الكامل مع السعي والامتحان النهائي',
                    icon: FileText,
                    tone: 'primary',
                    onClick: () => void loadReportPreview(academicStudent.id, 'all'),
                  },
                  ...exams.map((ex, idx) => ({
                    id: `card-exam-${ex.id}`,
                    label: `كشف: ${ex.name} (A4 بالطول)`,
                    icon: FileText,
                    dividerBefore: idx === 0,
                    onClick: () => void loadReportPreview(academicStudent.id, ex.id),
                  })),
                ]}
              />
              {canManage && (
                <button
                  type="button"
                  onClick={() => openDeleteConfirm(academicStudent)}
                  className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-lg cursor-pointer transition-colors"
                >
                  <Trash2 className="w-3.5 h-3.5 shrink-0" />
                  <span>حذف الطالب</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setAcademicStudent(null);
                  setPreviewReport(null);
                  setPreviewAllReport(null);
                }}
                className="p-2 text-slate-500 hover:text-slate-800 hover:bg-slate-100 rounded-lg cursor-pointer"
                aria-label="إغلاق السجل الأكاديمي"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>

          {academicRows.length === 0 ? (
            <p className="no-print text-sm text-slate-500">لا توجد درجات مسجلة لهذا الطالب بعد.</p>
          ) : (
            <div className="no-print overflow-x-auto">
              <table className="w-full text-xs text-center border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 font-bold text-slate-600">
                    <th className="px-3 py-2 text-center">الامتحان</th>
                    <th className="px-3 py-2 text-center">المادة</th>
                    <th className="px-3 py-2 text-center">الدرجة</th>
                    <th className="px-3 py-2 text-center">العظمى</th>
                    <th className="px-3 py-2 text-center">الحالة</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {academicRows.map((r) => (
                    <tr key={r.id}>
                      <td className="px-3 py-2 text-center font-semibold">{r.examName}</td>
                      <td className="px-3 py-2 text-center">{r.subjectName}</td>
                      <td
                        className={`px-3 py-2 text-center text-base font-extrabold tabular-nums text-black ${
                          r.score !== null && r.score < 50 ? 'bg-[#FFF6F6]' : ''
                        }`}
                      >
                        {r.score ?? '—'}
                      </td>
                      <td className="px-3 py-2 text-center tabular-nums">{r.maxScore}</td>
                      <td className="px-3 py-2 text-center">{GRADE_STATUS_LABELS[r.status]}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {previewAllReport && (
            <div className="pt-4 border-t border-slate-200 print:pt-0 print:border-t-0">
              <AllResultsReportCard allReport={previewAllReport} />
            </div>
          )}

          {previewReport && (
            <div className="pt-4 border-t border-slate-200 print:pt-0 print:border-t-0">
              <ReportCard report={previewReport} />
            </div>
          )}
        </div>
      )}

      <ValidationOverrideAuditModal
        isOpen={showAuditModal}
        onClose={() => setShowAuditModal(false)}
        selectedYearId={selectedYearId}
        filterEntityType="student"
      />

      {confirmDeleteStudent && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-[2px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-student-confirm-title"
          data-testid="delete-student-confirm-modal"
          dir="rtl"
        >
          <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl shadow-2xl overflow-hidden">
            <div className="px-5 py-4 bg-rose-50 dark:bg-rose-950/40 border-b border-rose-200 dark:border-rose-900/60 flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-rose-100 dark:bg-rose-900/60 text-rose-700 dark:text-rose-300 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <h4
                  id="delete-student-confirm-title"
                  className="font-display text-sm sm:text-base font-extrabold text-rose-950 dark:text-rose-100"
                >
                  تأكيد حذف الطالب نهائياً
                </h4>
                <p className="text-xs text-rose-700 dark:text-rose-300 mt-0.5">
                  سيتم حذف سجل الطالب ودرجاته وغياباته من قاعدة البيانات Firestore فوراً.
                </p>
              </div>
            </div>

            <div className="p-5 space-y-4">
              <div className="rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 p-3.5 space-y-2 text-xs sm:text-sm">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500 dark:text-slate-400 font-semibold">اسم الطالب:</span>
                  <span className="font-extrabold text-[#0B1F3A] dark:text-white text-left">
                    {confirmDeleteStudent.fullName}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500 dark:text-slate-400 font-semibold">الصف والشعبة:</span>
                  <span className="font-bold text-[#1E4E8C] dark:text-blue-300 text-left">
                    {confirmDeleteStudent.className || '—'} — شعبة {confirmDeleteStudent.sectionName || '—'}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500 dark:text-slate-400 font-semibold">رقم الهوية الوطنية:</span>
                  <span className="font-mono font-bold text-slate-700 dark:text-slate-200 tabular-nums" dir="ltr">
                    {confirmDeleteStudent.inquiryCode}
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2.5 pt-1">
                <button
                  type="button"
                  disabled={deletingStudentId !== null}
                  onClick={() => setConfirmDeleteStudent(null)}
                  className="min-h-[44px] px-4 py-2 text-xs sm:text-sm font-bold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-xl cursor-pointer disabled:opacity-60"
                >
                  إلغاء
                </button>
                <button
                  type="button"
                  data-testid="confirm-delete-student-btn"
                  disabled={deletingStudentId !== null}
                  onClick={() => void handleConfirmDelete()}
                  className="min-h-[44px] inline-flex items-center gap-2 px-4 py-2 text-xs sm:text-sm font-bold text-white bg-rose-600 hover:bg-rose-700 rounded-xl shadow-sm cursor-pointer disabled:opacity-60"
                >
                  <Trash2 className="w-4 h-4 shrink-0" />
                  <span>{deletingStudentId !== null ? 'جاري حذف الطالب...' : 'تأكيد حذف الطالب'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
