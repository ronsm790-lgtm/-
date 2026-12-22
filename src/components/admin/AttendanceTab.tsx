import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import {
  AlertTriangle,
  CalendarDays,
  CheckCircle2,
  ClipboardList,
  Clock3,
  Download,
  Eye,
  FileSpreadsheet,
  FileText,
  IdCard,
  ImageDown,
  Layers,
  Printer,
  RefreshCw,
  RotateCcw,
  Save,
  Send,
  Settings2,
  ShieldAlert,
  SlidersHorizontal,
  Upload,
  UsersRound,
  X,
} from 'lucide-react';
import { apiDownload, apiFetch } from '../../lib/api.ts';
import {
  ATTENDANCE_REASON_PRESETS,
  buildPublicAttendanceReport,
  computeCombinedAbsenceTotals,
  formatAbsenceDurationArabic,
  getArabicDayName,
} from '../../lib/attendanceRules.ts';
import {
  exportElementsAsDocx,
  exportElementsAsPdf,
  exportElementsAsPngFiles,
  printElementsAsImages,
} from '../../lib/exportImage.ts';
import { parseSpreadsheetBuffer } from '../../lib/spreadsheet.ts';
import { normalizeArabicIndicDigits } from '../../lib/gradeRules.ts';
import {
  saveDailyAttendanceToFirestore,
  saveDirectAttendanceBatchToFirestore,
} from '../../lib/firestoreService.ts';
import {
  buildAttendanceDailyCacheKey,
  buildAttendanceDirectCacheKey,
  buildAttendanceSummaryCacheKey,
  loadOfflineScopedData,
  saveOfflineScopedData,
} from '../../lib/offlineCache.ts';
import { saveWithOfflineFallback } from '../../lib/offlineSync.ts';
import type {
  AcademicYear,
  AttendanceConfig,
  AttendanceImportNormalizedRow,
  AttendanceLessonStatus,
  AttendanceWarningLevel,
  DirectAttendanceImportNormalizedRow,
  ImportPreviewResponse,
  PublicAttendanceReport,
  SchoolClass,
  SchoolSettings,
  Section,
  StudentAttendanceSummary,
} from '../../types/school.ts';
import { AttendanceReportCard, AttendanceRosterSheet } from '../AttendanceReportCard.tsx';
import { ActionMenu } from '../ui/ActionMenu.tsx';
import { SectionIconBadge } from './SectionIconBadge.tsx';

interface AttendanceTabProps {
  classes: SchoolClass[];
  sections: Section[];
  selectedYearId: number | null;
  selectedYear: AcademicYear | null;
  settings: SchoolSettings;
  canEdit: boolean;
  canPublish: boolean;
  canConfigure: boolean;
  syncVersion?: number;
  onChanged: () => void;
}

interface DailyRowState {
  studentId: number;
  fullName: string;
  inquiryCode: string;
  classId: number;
  className: string;
  sectionId: number;
  sectionName: string;
  lessons: Array<{
    lessonNumber: number;
    status: AttendanceLessonStatus;
    reason: string;
  }>;
  notes: string;
  publishStatus: 'none' | 'draft' | 'published' | 'mixed';
  cumulative: {
    effectiveAbsentDays: number;
    remainingAbsentLessons: number;
    partialAbsentLessonsTotal: number;
    totalRawAbsentLessons: number;
    leaveDaysCount: number;
    warningLevel: AttendanceWarningLevel;
    warningLabel: string;
  };
}

interface DirectRowState {
  studentId: number;
  fullName: string;
  inquiryCode: string;
  classId: number;
  className: string;
  sectionId: number;
  sectionName: string;
  fullAbsentDays: number;
  absentLessons: number;
  leaveDays: number;
  notes: string;
  publishStatus: 'none' | 'draft' | 'published';
  dailyFullAbsentDays: number;
  dailyPartialAbsentLessons: number;
}

const DEFAULT_CUMULATIVE: DailyRowState['cumulative'] = {
  effectiveAbsentDays: 0,
  remainingAbsentLessons: 0,
  partialAbsentLessonsTotal: 0,
  totalRawAbsentLessons: 0,
  leaveDaysCount: 0,
  warningLevel: 'none',
  warningLabel: 'سليم (لا يوجد إنذار)',
};

function todayIsoDate(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function AttendanceTab({
  classes,
  sections,
  selectedYearId,
  selectedYear,
  settings,
  canEdit,
  canPublish,
  canConfigure,
  syncVersion = 0,
  onChanged,
}: AttendanceTabProps) {
  const [subTab, setSubTab] = useState<'daily' | 'direct' | 'summary' | 'settings'>('daily');

  // Shared scope filters
  const [classId, setClassId] = useState<string>('');
  const [sectionId, setSectionId] = useState<string>('all');
  const [search, setSearch] = useState('');
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(
    null
  );

  // Rules config state
  const [config, setConfig] = useState<AttendanceConfig>({
    academicYearId: selectedYearId ?? 1,
    lessonsPerDay: selectedYear?.attendanceLessonsPerDay ?? 6,
    absentLessonsToFullDay: selectedYear?.attendanceLessonsToDay ?? 4,
    warning1Days: 7,
    warning2Days: 14,
    warning3Days: 21,
  });
  const [cfgForm, setCfgForm] = useState({
    lessonsPerDay: String(selectedYear?.attendanceLessonsPerDay ?? 6),
    absentLessonsToFullDay: String(selectedYear?.attendanceLessonsToDay ?? 4),
    warning1Days: '7',
    warning2Days: '14',
    warning3Days: '21',
  });
  const [savingConfig, setSavingConfig] = useState(false);

  // Daily register state
  const [selectedDate, setSelectedDate] = useState<string>(() => todayIsoDate());
  const [dailyRows, setDailyRows] = useState<DailyRowState[]>([]);
  const [loadingDaily, setLoadingDaily] = useState(false);
  const [savingDaily, setSavingDaily] = useState(false);
  const [dailyDirty, setDailyDirty] = useState(false);
  const [quickReason, setQuickReason] = useState<string>('');

  // Excel import state (daily)
  const [importPreview, setImportPreview] =
    useState<ImportPreviewResponse<AttendanceImportNormalizedRow> | null>(null);
  const [importRawRows, setImportRawRows] = useState<Array<Record<string, unknown>>>([]);
  const [importTargetStatus, setImportTargetStatus] = useState<'draft' | 'published'>('draft');
  const [importBusy, setImportBusy] = useState(false);

  // Direct days & lessons state
  const [directRows, setDirectRows] = useState<DirectRowState[]>([]);
  const [loadingDirect, setLoadingDirect] = useState(false);
  const [savingDirect, setSavingDirect] = useState(false);
  const [directDirty, setDirectDirty] = useState(false);
  const [directRawDrafts, setDirectRawDrafts] = useState<
    Record<number, { fullAbsentDays?: string; absentLessons?: string; leaveDays?: string }>
  >({});
  const [directImportPreview, setDirectImportPreview] =
    useState<ImportPreviewResponse<DirectAttendanceImportNormalizedRow> | null>(null);
  const [directImportRawRows, setDirectImportRawRows] = useState<Array<Record<string, unknown>>>([]);
  const [directImportTargetStatus, setDirectImportTargetStatus] = useState<'draft' | 'published'>('draft');
  const [directImportBusy, setDirectImportBusy] = useState(false);

  // Summary & Warnings state
  const [warningFilter, setWarningFilter] = useState<string>('all');
  const [summaries, setSummaries] = useState<StudentAttendanceSummary[]>([]);
  const [summaryStats, setSummaryStats] = useState({
    totalStudents: 0,
    studentsWithAbsence: 0,
    warning1Count: 0,
    warning2Count: 0,
    warning3Count: 0,
    warnedTotalCount: 0,
    totalLeavesStudents: 0,
    draftCount: 0,
  });
  const [loadingSummary, setLoadingSummary] = useState(false);
  const [publishingBusy, setPublishingBusy] = useState(false);
  const [selectedStudentReport, setSelectedStudentReport] =
    useState<PublicAttendanceReport | null>(null);
  const [loadingStudentReport, setLoadingStudentReport] = useState(false);
  const [exportingKind, setExportingKind] = useState<string | null>(null);

  const rosterPageRefs = useRef<Array<HTMLDivElement | null>>([]);

  const availableSections = useMemo(
    () => sections.filter((s) => !classId || String(s.classId) === classId),
    [sections, classId]
  );

  useEffect(() => {
    setSectionId('all');
  }, [classId]);

  useEffect(() => {
    if (!selectedStudentReport) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSelectedStudentReport(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedStudentReport]);

  const loadConfig = useCallback(async () => {
    try {
      const qs = selectedYearId ? `?yearId=${selectedYearId}` : '';
      const data = await apiFetch<{ config: AttendanceConfig }>(`/api/admin/attendance/config${qs}`);
      setConfig(data.config);
      setCfgForm({
        lessonsPerDay: String(data.config.lessonsPerDay),
        absentLessonsToFullDay: String(data.config.absentLessonsToFullDay),
        warning1Days: '7',
        warning2Days: '14',
        warning3Days: '21',
      });
    } catch {
      // handled cleanly
    }
  }, [selectedYearId]);

  const loadDaily = useCallback(async () => {
    setLoadingDaily(true);
    const cacheKey = buildAttendanceDailyCacheKey({
      yearId: selectedYearId,
      date: selectedDate,
      classId,
      sectionId,
    });
    const cached = loadOfflineScopedData<{ config: AttendanceConfig; rows: DailyRowState[] }>(cacheKey);
    if (cached && Array.isArray(cached.rows)) {
      setConfig(cached.config);
      setDailyRows(
        cached.rows.map((r) => ({
          ...r,
          cumulative: r.cumulative || DEFAULT_CUMULATIVE,
        }))
      );
    }

    try {
      const params = new URLSearchParams();
      if (selectedYearId) params.set('yearId', String(selectedYearId));
      params.set('date', selectedDate);
      if (classId) params.set('classId', classId);
      if (sectionId && sectionId !== 'all') params.set('sectionId', sectionId);
      const data = await apiFetch<{
        date: string;
        config: AttendanceConfig;
        rows: DailyRowState[];
      }>(`/api/admin/attendance/daily?${params.toString()}`);
      setConfig(data.config);
      const normalized = (data.rows || []).map((r) => ({
        ...r,
        cumulative: r.cumulative || DEFAULT_CUMULATIVE,
        lessons: (r.lessons || []).map((l) => ({
          lessonNumber: l.lessonNumber,
          status: l.status,
          reason: l.reason || '',
        })),
      }));
      setDailyRows(normalized);
      saveOfflineScopedData(cacheKey, { config: data.config, rows: normalized });
      setDailyDirty(false);
    } catch (err: any) {
      if (!cached) {
        setFeedback({ type: 'error', message: err?.message || 'تعذر تحميل سجل الغياب اليومي.' });
      }
    } finally {
      setLoadingDaily(false);
    }
  }, [selectedYearId, selectedDate, classId, sectionId]);

  const loadSummary = useCallback(async () => {
    setLoadingSummary(true);
    const cacheKey = buildAttendanceSummaryCacheKey({
      yearId: selectedYearId,
      classId,
      sectionId,
      warningFilter,
    });
    const cached = loadOfflineScopedData<{
      config: AttendanceConfig;
      summaries: StudentAttendanceSummary[];
      stats: typeof summaryStats;
    }>(cacheKey);
    if (cached) {
      setConfig(cached.config);
      setSummaries(cached.summaries);
      setSummaryStats(cached.stats);
    }

    try {
      const params = new URLSearchParams();
      if (selectedYearId) params.set('yearId', String(selectedYearId));
      if (classId) params.set('classId', classId);
      if (sectionId && sectionId !== 'all') params.set('sectionId', sectionId);
      if (warningFilter && warningFilter !== 'all') params.set('warningFilter', warningFilter);
      if (search.trim()) params.set('search', search.trim());

      const data = await apiFetch<{
        config: AttendanceConfig;
        summaries: StudentAttendanceSummary[];
        stats: typeof summaryStats;
      }>(`/api/admin/attendance/summary?${params.toString()}`);
      setConfig(data.config);
      setSummaries(data.summaries);
      setSummaryStats(data.stats);
      if (!search.trim()) {
        saveOfflineScopedData(cacheKey, data);
      }
    } catch (err: any) {
      if (!cached) {
        setFeedback({ type: 'error', message: err?.message || 'تعذر تحميل خلاصة الغيابات.' });
      }
    } finally {
      setLoadingSummary(false);
    }
  }, [selectedYearId, classId, sectionId, warningFilter, search]);

  const loadDirect = useCallback(async () => {
    setLoadingDirect(true);
    const cacheKey = buildAttendanceDirectCacheKey({
      yearId: selectedYearId,
      classId,
      sectionId,
    });
    const cached = loadOfflineScopedData<{
      config: AttendanceConfig;
      rows: DirectRowState[];
    }>(cacheKey);
    if (cached) {
      setConfig(cached.config);
      setDirectRows(cached.rows);
    }

    try {
      const params = new URLSearchParams();
      if (selectedYearId) params.set('yearId', String(selectedYearId));
      if (classId) params.set('classId', classId);
      if (sectionId && sectionId !== 'all') params.set('sectionId', sectionId);
      const data = await apiFetch<{
        config: AttendanceConfig;
        rows: DirectRowState[];
      }>(`/api/admin/attendance/direct?${params.toString()}`);
      setConfig(data.config);
      setDirectRows(data.rows);
      saveOfflineScopedData(cacheKey, data);
      setDirectRawDrafts({});
      setDirectDirty(false);
    } catch (err: any) {
      if (!cached) {
        setFeedback({ type: 'error', message: err?.message || 'تعذر تحميل سجل الرفع المباشر.' });
      }
    } finally {
      setLoadingDirect(false);
    }
  }, [selectedYearId, classId, sectionId]);

  useEffect(() => {
    void loadConfig();
  }, [loadConfig]);

  useEffect(() => {
    if (subTab === 'daily') {
      void loadDaily();
    } else if (subTab === 'direct') {
      void loadDirect();
    } else if (subTab === 'summary') {
      void loadSummary();
    }
  }, [subTab, loadDaily, loadDirect, loadSummary]);

  useEffect(() => {
    if (syncVersion <= 0) return;
    void loadConfig();
    if (subTab === 'summary') {
      void loadSummary();
    } else if (subTab === 'daily' && !savingDaily) {
      void loadDaily();
    } else if (subTab === 'direct' && !savingDirect) {
      void loadDirect();
    }
  }, [syncVersion, subTab, savingDaily, savingDirect, loadConfig, loadDaily, loadDirect, loadSummary]);

  const filteredDailyRows = useMemo(() => {
    const q = search.trim();
    if (!q) return dailyRows;
    return dailyRows.filter((r) => r.fullName.includes(q) || r.inquiryCode.includes(q));
  }, [dailyRows, search]);

  const filteredDirectRows = useMemo(() => {
    const q = search.trim();
    if (!q) return directRows;
    return directRows.filter((r) => r.fullName.includes(q) || r.inquiryCode.includes(q));
  }, [directRows, search]);

  // Daily row lesson interactions
  const cycleLessonStatus = (studentId: number, lessonNumber: number) => {
    if (!canEdit) return;
    setDailyDirty(true);
    setDailyRows((prev) =>
      prev.map((row) => {
        if (row.studentId !== studentId) return row;
        return {
          ...row,
          lessons: row.lessons.map((l) => {
            if (l.lessonNumber !== lessonNumber) return l;
            const nextStatus: AttendanceLessonStatus =
              l.status === 'present' ? 'absent' : l.status === 'absent' ? 'leave' : 'present';
            const nextReason =
              nextStatus === 'present'
                ? ''
                : nextStatus === 'absent'
                  ? l.reason || quickReason
                  : l.reason || (quickReason.includes('إجازة') ? quickReason : 'إجازة مرضية');
            return { ...l, status: nextStatus, reason: nextReason };
          }),
        };
      })
    );
  };

  const applyRowBulkStatus = (
    studentId: number,
    targetStatus: AttendanceLessonStatus,
    forcedReason?: string
  ) => {
    if (!canEdit) return;
    setDailyDirty(true);
    setDailyRows((prev) =>
      prev.map((row) => {
        if (row.studentId !== studentId) return row;
        return {
          ...row,
          lessons: row.lessons.map((l) => ({
            ...l,
            status: targetStatus,
            reason:
              targetStatus === 'present'
                ? ''
                : forcedReason ??
                  (targetStatus === 'leave'
                    ? 'إجازة رسمية'
                    : quickReason || l.reason),
          })),
        };
      })
    );
  };

  const updateRowReasonAndNotes = (
    studentId: number,
    patch: { primaryReason?: string; notes?: string }
  ) => {
    setDailyDirty(true);
    setDailyRows((prev) =>
      prev.map((row) => {
        if (row.studentId !== studentId) return row;
        return {
          ...row,
          notes: patch.notes !== undefined ? patch.notes : row.notes,
          lessons:
            patch.primaryReason !== undefined
              ? row.lessons.map((l) =>
                  l.status === 'present' ? l : { ...l, reason: patch.primaryReason ?? '' }
                )
              : row.lessons,
        };
      })
    );
  };

  const handleSaveDaily = async (publishNow: boolean) => {
    setFeedback(null);
    setSavingDaily(true);
    try {
      const payload = {
        ...(selectedYearId ? { yearId: selectedYearId } : {}),
        date: selectedDate,
        publishNow,
        entries: dailyRows.map((r) => ({
          studentId: r.studentId,
          notes: r.notes,
          lessons: r.lessons,
        })),
      };
      const result = await saveWithOfflineFallback<{
        updatedExceptions: number;
        clearedToPresent: number;
      }>(
        '/api/admin/attendance/daily',
        'POST',
        payload,
        `حفظ سجل الغياب اليومي (${selectedDate})`
      );

      saveOfflineScopedData(
        buildAttendanceDailyCacheKey({
          yearId: selectedYearId,
          date: selectedDate,
          classId,
          sectionId,
        }),
        { config, rows: dailyRows }
      );

      if (result.queued) {
        setDailyDirty(false);
        setFeedback({
          type: 'success',
          message: `تم حفظ سجل يوم ${getArabicDayName(selectedDate)} (${selectedDate}) محلياً وسيُزامن تلقائياً فور عودة الإنترنت.`,
        });
        return;
      }

      const res = result.response!;
      try {
        const fsEntries = dailyRows.flatMap((r) =>
          r.lessons
            .filter((l) => l.status === 'absent' || l.status === 'leave')
            .map((l) => ({
              inquiryCode: r.inquiryCode,
              studentName: r.fullName,
              academicYearId: selectedYearId ?? 1,
              date: selectedDate,
              lessonNumber: l.lessonNumber,
              status: l.status as 'absent' | 'leave',
              reason: l.reason || '',
              notes: r.notes || '',
              publishStatus: (publishNow ? 'published' : 'draft') as 'draft' | 'published',
            }))
        );
        if (fsEntries.length > 0) {
          await saveDailyAttendanceToFirestore(fsEntries);
        }
      } catch {
        // Backend REST already synced daily attendance to Cloud Firestore
      }
      setDailyDirty(false);
      setFeedback({
        type: 'success',
        message: `تم حفظ سجل يوم ${getArabicDayName(selectedDate)} (${selectedDate}) في Cloud Firestore (${res.updatedExceptions} حصة غياب/إجازة — ${publishNow ? 'منشور للطالب' : 'مسودة إدارية'}).`,
      });
      await loadDaily();
      onChanged();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'تعذر حفظ سجل الغياب اليومي.' });
    } finally {
      setSavingDaily(false);
    }
  };

  // Excel template & import handlers
  const handleDownloadTemplate = async () => {
    setFeedback(null);
    try {
      const params = new URLSearchParams();
      if (selectedYearId) params.set('yearId', String(selectedYearId));
      params.set('date', selectedDate);
      if (classId) params.set('classId', classId);
      if (sectionId && sectionId !== 'all') params.set('sectionId', sectionId);
      await apiDownload(
        `/api/admin/attendance/template.xlsx?${params.toString()}`,
        `قالب_غياب_${selectedDate}.xlsx`
      );
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'تعذر تنزيل قالب الغيابات.' });
    }
  };

  const handleImportFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFeedback(null);
    setImportPreview(null);
    setImportBusy(true);
    try {
      const buffer = await file.arrayBuffer();
      const parsedRows = parseSpreadsheetBuffer(buffer, file.name);
      setImportRawRows(parsedRows);
      const preview = await apiFetch<ImportPreviewResponse<AttendanceImportNormalizedRow>>(
        '/api/admin/attendance/import/preview',
        {
          method: 'POST',
          body: JSON.stringify({
            ...(selectedYearId ? { yearId: selectedYearId } : {}),
            ...(classId ? { classId: Number(classId) } : {}),
            sectionId,
            defaultDate: selectedDate,
            rows: parsedRows,
          }),
        }
      );
      setImportPreview(preview);
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'تعذر قراءة ملف الغيابات المرفوع.' });
    } finally {
      setImportBusy(false);
      e.target.value = '';
    }
  };

  const handleCommitImport = async () => {
    if (importRawRows.length === 0) return;
    setFeedback(null);
    setImportBusy(true);
    try {
      const res = await apiFetch<{ importedDays: number; updatedExceptions: number }>(
        '/api/admin/attendance/import/commit',
        {
          method: 'POST',
          body: JSON.stringify({
            ...(selectedYearId ? { yearId: selectedYearId } : {}),
            ...(classId ? { classId: Number(classId) } : {}),
            sectionId,
            defaultDate: selectedDate,
            rows: importRawRows,
            targetStatus: canPublish ? importTargetStatus : 'draft',
          }),
        }
      );
      setImportPreview(null);
      setImportRawRows([]);
      setFeedback({
        type: 'success',
        message: `تم استرداد واعتماد ${res.importedDays} سجل يومي (${res.updatedExceptions} حصة غياب/إجازة).`,
      });
      await loadDaily();
      await loadSummary();
      onChanged();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'تعذر اعتماد استيراد ملف الغياب.' });
    } finally {
      setImportBusy(false);
    }
  };

  // Direct Days & Lessons Handlers
  const updateDirectField = (
    studentId: number,
    patch: Partial<Pick<DirectRowState, 'fullAbsentDays' | 'absentLessons' | 'leaveDays' | 'notes'>>
  ) => {
    setDirectDirty(true);
    setDirectRows((prev) =>
      prev.map((r) => (r.studentId === studentId ? { ...r, ...patch } : r))
    );
  };

  const handleDirectNumericInput = (
    studentId: number,
    field: 'fullAbsentDays' | 'absentLessons' | 'leaveDays',
    raw: string,
    maxVal: number
  ) => {
    const normalized = normalizeArabicIndicDigits(raw).replace(/[^\d]/g, '');
    setDirectRawDrafts((prev) => ({
      ...prev,
      [studentId]: { ...prev[studentId], [field]: normalized },
    }));
    const numericVal =
      normalized === '' ? 0 : Math.max(0, Math.min(maxVal, parseInt(normalized, 10) || 0));
    updateDirectField(studentId, { [field]: numericVal });
  };

  const clearDirectNumericDraft = (
    studentId: number,
    field: 'fullAbsentDays' | 'absentLessons' | 'leaveDays'
  ) => {
    setDirectRawDrafts((prev) => {
      if (!prev[studentId]) return prev;
      const nextStudent = { ...prev[studentId] };
      delete nextStudent[field];
      return { ...prev, [studentId]: nextStudent };
    });
  };

  const handleSaveDirect = async (publishNow: boolean) => {
    setFeedback(null);
    setSavingDirect(true);
    try {
      const payload = {
        ...(selectedYearId ? { yearId: selectedYearId } : {}),
        publishNow,
        entries: directRows.map((r) => ({
          studentId: r.studentId,
          fullAbsentDays: r.fullAbsentDays,
          absentLessons: r.absentLessons,
          leaveDays: r.leaveDays,
          notes: r.notes,
        })),
      };
      const result = await saveWithOfflineFallback<{
        upsertedCount: number;
        clearedCount: number;
      }>(
        '/api/admin/attendance/direct',
        'POST',
        payload,
        'حفظ الرصيد المباشر للغيابات'
      );

      saveOfflineScopedData(
        buildAttendanceDirectCacheKey({
          yearId: selectedYearId,
          classId,
          sectionId,
        }),
        { config, rows: directRows }
      );

      if (result.queued) {
        setDirectDirty(false);
        setDirectRawDrafts({});
        setFeedback({
          type: 'success',
          message:
            'تم حفظ الرصيد المباشر للأيام والدروس محلياً وسيُزامن تلقائياً فور عودة الاتصال بالإنترنت.',
        });
        return;
      }

      const res = result.response!;
      try {
        await saveDirectAttendanceBatchToFirestore(
          directRows.map((r) => ({
            inquiryCode: r.inquiryCode,
            studentName: r.fullName,
            academicYearId: selectedYearId ?? 1,
            fullAbsentDays: r.fullAbsentDays,
            absentLessons: r.absentLessons,
            leaveDays: r.leaveDays,
            notes: r.notes,
            publishStatus: publishNow ? 'published' : 'draft',
          }))
        );
      } catch {
        // Backend REST already synced direct attendance to Cloud Firestore
      }
      setDirectDirty(false);
      setDirectRawDrafts({});
      setFeedback({
        type: 'success',
        message: `تم حفظ الرصيد المباشر للأيام والدروس في Cloud Firestore (${res.upsertedCount} طالب مضاف/محدث، ${res.clearedCount} مسحوب — ${publishNow ? 'منشور للبوابة العامة' : 'مسودة إدارية'}).`,
      });
      await loadDirect();
      await loadSummary();
      onChanged();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'تعذر حفظ الرصيد المباشر.' });
    } finally {
      setSavingDirect(false);
    }
  };

  const handleDownloadDirectTemplate = async () => {
    setFeedback(null);
    try {
      const params = new URLSearchParams();
      if (selectedYearId) params.set('yearId', String(selectedYearId));
      if (classId) params.set('classId', classId);
      if (sectionId && sectionId !== 'all') params.set('sectionId', sectionId);
      await apiDownload(
        `/api/admin/attendance/direct/template.xlsx?${params.toString()}`,
        'قالب_رفع_الغياب_المباشر.xlsx'
      );
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'تعذر تنزيل قالب الرفع المباشر.' });
    }
  };

  const handleDirectImportFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFeedback(null);
    setDirectImportPreview(null);
    setDirectImportBusy(true);
    try {
      const buffer = await file.arrayBuffer();
      const parsedRows = parseSpreadsheetBuffer(buffer, file.name);
      setDirectImportRawRows(parsedRows);
      const preview = await apiFetch<ImportPreviewResponse<DirectAttendanceImportNormalizedRow>>(
        '/api/admin/attendance/direct/import/preview',
        {
          method: 'POST',
          body: JSON.stringify({
            ...(selectedYearId ? { yearId: selectedYearId } : {}),
            ...(classId ? { classId: Number(classId) } : {}),
            sectionId,
            rows: parsedRows,
          }),
        }
      );
      setDirectImportPreview(preview);
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'تعذر قراءة ملف الرفع المباشر.' });
    } finally {
      setDirectImportBusy(false);
      e.target.value = '';
    }
  };

  const handleCommitDirectImport = async () => {
    if (directImportRawRows.length === 0) return;
    setFeedback(null);
    setDirectImportBusy(true);
    try {
      const res = await apiFetch<{ importedStudents: number; upsertedCount: number }>(
        '/api/admin/attendance/direct/import/commit',
        {
          method: 'POST',
          body: JSON.stringify({
            ...(selectedYearId ? { yearId: selectedYearId } : {}),
            ...(classId ? { classId: Number(classId) } : {}),
            sectionId,
            rows: directImportRawRows,
            targetStatus: canPublish ? directImportTargetStatus : 'draft',
          }),
        }
      );
      setDirectImportPreview(null);
      setDirectImportRawRows([]);
      setFeedback({
        type: 'success',
        message: `تم رفع واعتماد رصيد الأيام والدروس لـ ${res.importedStudents} طالب بنجاح.`,
      });
      await loadDirect();
      await loadSummary();
      onChanged();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'تعذر اعتماد ملف الرفع المباشر.' });
    } finally {
      setDirectImportBusy(false);
    }
  };

  // Publishing & Alerts handlers
  const handlePublishAction = async (opts: {
    publishStatus: 'published' | 'draft';
    onlyWarned?: 'all_warned' | 'warning1' | 'warning2' | 'warning3';
    studentIds?: number[];
  }) => {
    setFeedback(null);
    setPublishingBusy(true);
    try {
      const res = await apiFetch<{ updatedCount: number; message?: string }>(
        '/api/admin/attendance/publish',
        {
          method: 'POST',
          body: JSON.stringify({
            ...(selectedYearId ? { yearId: selectedYearId } : {}),
            ...(classId ? { classId: Number(classId) } : {}),
            sectionId,
            publishStatus: opts.publishStatus,
            onlyWarned: opts.onlyWarned,
            studentIds: opts.studentIds,
          }),
        }
      );
      setFeedback({
        type: 'success',
        message:
          res.message ||
          `${opts.publishStatus === 'published' ? 'تم نشر' : 'تم سحب نشر'} (${res.updatedCount}) سجل غياب بنجاح.`,
      });
      await loadSummary();
      await loadDaily();
      onChanged();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'تعذر تنفيذ إجراء النشر.' });
    } finally {
      setPublishingBusy(false);
    }
  };

  const handleOpenStudentReport = async (studentId: number, inquiryCode?: string) => {
    setLoadingStudentReport(true);
    setFeedback(null);
    try {
      const params = new URLSearchParams();
      if (selectedYearId) params.set('yearId', String(selectedYearId));
      if (inquiryCode?.trim()) params.set('inquiryCode', inquiryCode.trim());
      const qs = params.toString() ? `?${params.toString()}` : '';
      const res = await apiFetch<{
        report?: PublicAttendanceReport;
        config?: AttendanceConfig;
        summary?: StudentAttendanceSummary;
      }>(`/api/admin/attendance/student/${studentId}${qs}`);

      const resolvedReport =
        res.report ??
        (res.summary
          ? buildPublicAttendanceReport({
              settings,
              academicYear: selectedYear?.name || settings.academicYear,
              student: {
                fullName: res.summary.fullName,
                inquiryCode: res.summary.inquiryCode,
                className: res.summary.className,
                sectionName: res.summary.sectionName,
              },
              config: res.config ?? config,
              summary: res.summary,
            })
          : null);

      if (!resolvedReport) {
        setFeedback({ type: 'error', message: 'تعذر تجهيز سجل الغيابات الفردي للطالب.' });
        return;
      }
      setSelectedStudentReport(resolvedReport);
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'تعذر تحميل بطاقة الطالب.' });
    } finally {
      setLoadingStudentReport(false);
    }
  };

  const handleSaveConfig = async () => {
    setFeedback(null);
    setSavingConfig(true);
    try {
      const res = await apiFetch<{ config: AttendanceConfig }>('/api/admin/attendance/config', {
        method: 'PUT',
        body: JSON.stringify({
          ...(selectedYearId ? { yearId: selectedYearId } : {}),
          lessonsPerDay: Number(cfgForm.lessonsPerDay),
          absentLessonsToFullDay: Number(cfgForm.absentLessonsToFullDay),
          warning1Days: Number(cfgForm.warning1Days),
          warning2Days: Number(cfgForm.warning2Days),
          warning3Days: Number(cfgForm.warning3Days),
        }),
      });
      setConfig(res.config);
      setFeedback({
        type: 'success',
        message: `تم حفظ ضوابط الغياب والإنذارات: ${res.config.lessonsPerDay} دروس يومياً، كل ${res.config.absentLessonsToFullDay} دروس = يوم، الأول (${res.config.warning1Days} يوم)، الثاني (${res.config.warning2Days} يوم)، الثالث النهائي (${res.config.warning3Days} يوم).`,
      });
      onChanged();
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'تعذر حفظ إعدادات الغياب.' });
    } finally {
      setSavingConfig(false);
    }
  };

  // Image-based Roster Print/Exports
  const rosterPages = useMemo(() => {
    const pageSize = 32;
    const chunks: StudentAttendanceSummary[][] = [];
    for (let i = 0; i < summaries.length; i += pageSize) {
      chunks.push(summaries.slice(i, i + pageSize));
    }
    if (chunks.length === 0) chunks.push([]);
    return chunks;
  }, [summaries]);

  const scopeLabel = useMemo(() => {
    const clsName = classId ? classes.find((c) => String(c.id) === classId)?.name || '' : 'جميع الصفوف';
    const secName =
      sectionId !== 'all'
        ? availableSections.find((s) => String(s.id) === sectionId)?.name || ''
        : 'جميع الشعب';
    return `${clsName} (${secName})`;
  }, [classId, sectionId, classes, availableSections]);

  const runRosterExport = async (kind: 'print' | 'pdf' | 'docx' | 'png' | 'xlsx') => {
    setFeedback(null);
    if (kind === 'xlsx') {
      setExportingKind('xlsx');
      try {
        const params = new URLSearchParams();
        if (selectedYearId) params.set('yearId', String(selectedYearId));
        if (classId) params.set('classId', classId);
        if (sectionId && sectionId !== 'all') params.set('sectionId', sectionId);
        await apiDownload(
          `/api/admin/attendance/export.xlsx?${params.toString()}`,
          `سجل_الغيابات_والإنذارات.xlsx`
        );
      } catch (err: any) {
        setFeedback({ type: 'error', message: err?.message || 'تعذر تصدير ملف الإكسل.' });
      } finally {
        setExportingKind(null);
      }
      return;
    }

    const elements = rosterPageRefs.current.filter((el): el is HTMLDivElement => Boolean(el));
    if (elements.length === 0) return;

    const baseName = `خلاصة-الغياب-والإنذارات-${scopeLabel}-${selectedYear?.name || settings.academicYear}`.replace(
      /[\\/:*?"<>|]/g,
      '_'
    );
    setExportingKind(kind);
    try {
      if (kind === 'print') {
        await printElementsAsImages(elements, 'portrait');
      } else if (kind === 'pdf') {
        await exportElementsAsPdf(elements, `${baseName}.pdf`, 'portrait', { marginMm: 4 });
      } else if (kind === 'docx') {
        await exportElementsAsDocx(elements, `${baseName}.docx`, 'portrait', { marginMm: 4 });
      } else {
        await exportElementsAsPngFiles(elements, baseName);
      }
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'تعذر تجهيز الطباعة المصوّرة.' });
    } finally {
      setExportingKind(null);
    }
  };

  const dayName = getArabicDayName(selectedDate);
  const lessonNumbers = Array.from({ length: config.lessonsPerDay }, (_, i) => i + 1);

  return (
    <div className="space-y-4">
      {/* Standard Sub-Tabs Bar */}
      <div className="no-print bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-2">
          {(
            [
              { id: 'daily', label: 'التسجيل اليومي (6 دروس)', icon: CalendarDays },
              { id: 'direct', label: 'الرفع المباشر', icon: Layers },
              {
                id: 'summary',
                label: 'الخلاصة والإنذارات',
                icon: ClipboardList,
                badge: summaryStats.warnedTotalCount > 0 ? summaryStats.warnedTotalCount : undefined,
              },
              { id: 'settings', label: 'الضوابط والإعدادات', icon: Settings2 },
            ] as Array<{
              id: 'daily' | 'direct' | 'summary' | 'settings';
              label: string;
              icon: typeof CalendarDays;
              badge?: number;
            }>
          ).map((tab) => {
            const Icon = tab.icon;
            const active = subTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSubTab(tab.id)}
                className={`min-h-[42px] inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs sm:text-sm font-bold cursor-pointer transition-colors ${
                  active
                    ? 'bg-[#0B1F3A] text-white'
                    : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700'
                }`}
              >
                <Icon className={`w-4 h-4 ${active ? 'text-[#E3B946]' : 'text-[#1E4E8C] dark:text-[#E3B946]'}`} />
                <span>{tab.label}</span>
                {tab.badge !== undefined && tab.badge > 0 && (
                  <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-rose-600 text-white text-[10px] font-bold flex items-center justify-center tabular-nums">
                    {tab.badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>
        <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 px-1 tabular-nums">
          النظام المعتمد: {config.lessonsPerDay} دروس · كل {config.absentLessonsToFullDay} دروس غياب = يوم ·
          إنذار أول ({config.warning1Days}) / ثانٍ ({config.warning2Days}) / نهائي ({config.warning3Days})
        </span>
      </div>

      {/* Warning Banner visible across Daily/Summary whenever students crossed warning thresholds */}
      {summaryStats.warnedTotalCount > 0 && subTab !== 'settings' && (
        <div className="no-print bg-amber-50 border border-amber-300 rounded-xl p-3.5 sm:p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <ShieldAlert className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
            <div className="text-xs sm:text-sm text-amber-950 space-y-0.5">
              <p className="font-extrabold m-0">
                تنبيه للمدير: يوجد{' '}
                <span className="tabular-nums underline">{summaryStats.warnedTotalCount}</span> طالب
                تجاوزوا حد الإنذار ({summaryStats.warning1Count} أولي من {config.warning1Days}+ أيام،{' '}
                {summaryStats.warning2Count} ثانٍ من {config.warning2Days}+ أيام،{' '}
                {summaryStats.warning3Count} ثالث نهائي من {config.warning3Days}+ أيام)
              </p>
              <p className="text-xs text-amber-800 m-0">
                يمكنك عرض قائمة المنذرين ونشر غياباتهم وإنذاراتهم فوراً للطلبة عبر البوابة العامة.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setWarningFilter('any_warning');
                setSubTab('summary');
              }}
              className="min-h-[38px] px-3 py-1.5 text-xs font-bold bg-white hover:bg-amber-100 text-amber-950 border border-amber-400 rounded-lg cursor-pointer"
            >
              عرض الطلبة المنذرين
            </button>
            {canPublish && (
              <button
                type="button"
                disabled={publishingBusy}
                onClick={() =>
                  void handlePublishAction({ publishStatus: 'published', onlyWarned: 'all_warned' })
                }
                className="min-h-[38px] px-3 py-1.5 text-xs font-bold bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white rounded-lg cursor-pointer disabled:opacity-50"
              >
                نشر سجلات المنذرين الآن
              </button>
            )}
          </div>
        </div>
      )}

      {feedback && (
        <div
          role="status"
          className={`no-print p-3.5 rounded-xl border text-xs sm:text-sm flex items-start justify-between gap-2 ${
            feedback.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-red-50 border-red-200 text-red-900'
          }`}
        >
          <span className="font-semibold">{feedback.message}</span>
          <button
            type="button"
            aria-label="إغلاق الرسالة"
            onClick={() => setFeedback(null)}
            className="p-1 rounded hover:bg-black/5 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Selected Student Attendance Page Overlay (Identical to Student Portal Attendance Page) */}
      {loadingStudentReport && (
        <div
          className="no-print fixed inset-0 z-50 bg-slate-950/45 backdrop-blur-[2px] flex items-center justify-center p-4"
          role="status"
          aria-live="polite"
        >
          <div className="bg-white border border-slate-200 rounded-2xl px-6 py-5 shadow-xl text-center text-sm font-bold text-[#0B1F3A]">
            جاري تجهيز صفحة سجل الغيابات للطالب...
          </div>
        </div>
      )}

      {selectedStudentReport && (
        <div
          className="fixed inset-0 z-50 bg-slate-100/95 dark:bg-slate-950/90 backdrop-blur-[2px] overflow-y-auto p-3 sm:p-6 print:static print:bg-white print:p-0 print:overflow-visible"
          role="dialog"
          aria-modal="true"
          aria-label={`سجل غيابات الطالب ${selectedStudentReport.student.fullName}`}
          data-testid="admin-student-attendance-modal"
          dir="rtl"
        >
          <div className="max-w-7xl mx-auto space-y-4 print:max-w-none print:space-y-0">
            <div className="no-print bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 shadow-sm">
              <div className="flex items-center gap-2.5 min-w-0">
                <SectionIconBadge icon={IdCard} tone="navy" size="sm" />
                <div className="min-w-0">
                  <h3 className="font-display text-sm sm:text-base font-extrabold text-[#0B1F3A] dark:text-white m-0 truncate">
                    سجل الغيابات والإنذارات — {selectedStudentReport.student.fullName}
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 m-0 truncate">
                    {selectedStudentReport.student.className} ({selectedStudentReport.student.sectionName}) · رقم الهوية{' '}
                    <span className="font-mono tabular-nums">{selectedStudentReport.student.inquiryCode}</span>
                  </p>
                </div>
              </div>
              <button
                type="button"
                data-testid="close-student-attendance-modal"
                onClick={() => setSelectedStudentReport(null)}
                className="min-h-[42px] inline-flex items-center gap-1.5 px-3.5 py-2 text-xs sm:text-sm font-bold text-white bg-[#0B1F3A] hover:bg-[#1E4E8C] rounded-xl cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
                <span>العودة إلى سجل الغيابات</span>
              </button>
            </div>

            <AttendanceReportCard report={selectedStudentReport} />
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* SUBTAB 1: DAILY 6-LESSON ATTENDANCE & EXCEL TEMPLATE/IMPORT           */}
      {/* ===================================================================== */}
      {subTab === 'daily' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
              <div>
                <label htmlFor="att-date" className="block text-xs font-bold text-slate-600 mb-1">
                  التاريخ ({dayName || 'اختر تاريخاً'})
                </label>
                <input
                  id="att-date"
                  type="date"
                  value={selectedDate}
                  onChange={(e) => setSelectedDate(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 bg-white tabular-nums"
                />
              </div>

              <div>
                <label htmlFor="att-class" className="block text-xs font-bold text-slate-600 mb-1">
                  الصف الدراسي
                </label>
                <select
                  id="att-class"
                  value={classId}
                  onChange={(e) => setClassId(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 bg-white cursor-pointer"
                >
                  <option value="">جميع الصفوف</option>
                  {classes.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="att-section" className="block text-xs font-bold text-slate-600 mb-1">
                  الشعبة
                </label>
                <select
                  id="att-section"
                  value={sectionId}
                  onChange={(e) => setSectionId(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 bg-white cursor-pointer"
                >
                  <option value="all">جميع الشعب</option>
                  {availableSections.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="att-quick-reason"
                  className="block text-xs font-bold text-slate-600 mb-1"
                >
                  السبب الافتراضي عند النقر (اختياري)
                </label>
                <select
                  id="att-quick-reason"
                  value={quickReason}
                  onChange={(e) => setQuickReason(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 bg-white cursor-pointer"
                >
                  <option value="">بدون سبب محدد</option>
                  {ATTENDANCE_REASON_PRESETS.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="att-search" className="block text-xs font-bold text-slate-600 mb-1">
                  بحث بالاسم أو الهوية
                </label>
                <input
                  id="att-search"
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="ابحث عن طالب..."
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
              <div className="text-xs text-slate-600 leading-relaxed">
                <span className="font-bold text-[#0B1F3A]">قاعدة الرصد التلقائي:</span> سجّل فقط
                الغياب (<span className="font-bold text-red-700">غ</span>) أو الإجازة (
                <span className="font-bold text-sky-800">ج</span>)، وباقي الدروس والطلبة يُسجلون{' '}
                <strong className="text-emerald-800">حضوراً تلقائياً</strong>. الإجازات لا تُحتسب
                ضمن الغياب أو الإنذارات.
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {dailyDirty && (
                  <span className="px-2.5 py-1 rounded-md bg-amber-100 text-amber-900 text-xs font-bold">
                    تعديلات يومية غير محفوظة
                  </span>
                )}
                <ActionMenu
                  label={importBusy ? 'جاري معالجة الملف...' : 'قالب Excel والاستيراد'}
                  icon={FileSpreadsheet}
                  variant="gold"
                  disabled={importBusy}
                  items={[
                    {
                      id: 'att-tpl',
                      label: 'تنزيل قالب Excel للغيابات',
                      description: 'قالب مملوء بالطلبة مع ورقة تعليمات الاستيراد (غ / إجازة)',
                      icon: Download,
                      onClick: () => void handleDownloadTemplate(),
                    },
                    {
                      id: 'att-imp',
                      label: 'استيراد / استرداد ملف Excel أو CSV',
                      description: 'كتابة «غ» أو «غياب» أو «هروب» أو «إجازة» والباقي حضور تلقائي',
                      icon: Upload,
                      disabled: !canEdit,
                      tone: 'primary',
                      fileAccept: '.xlsx,.xls,.csv',
                      onFileChange: (ev) => void handleImportFile(ev),
                    },
                  ]}
                />

                {canEdit && (
                  <>
                    <button
                      type="button"
                      disabled={savingDaily || dailyRows.length === 0}
                      onClick={() => void handleSaveDaily(false)}
                      className="min-h-[42px] inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white text-xs font-bold rounded-lg transition-colors cursor-pointer disabled:opacity-50"
                    >
                      <Save className="w-3.5 h-3.5 text-[#C59B27]" />
                      <span>{savingDaily ? 'جاري الحفظ...' : 'حفظ اليوم (مسودة)'}</span>
                    </button>
                    {canPublish && (
                      <button
                        type="button"
                        disabled={savingDaily || dailyRows.length === 0}
                        onClick={() => void handleSaveDaily(true)}
                        className="min-h-[42px] inline-flex items-center gap-1.5 px-3.5 py-2 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold rounded-lg transition-colors cursor-pointer disabled:opacity-50"
                      >
                        <Send className="w-3.5 h-3.5" />
                        <span>حفظ ونشر للطلبة</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void loadDaily()}
                      title="إعادة تحميل بيانات اليوم"
                      aria-label="إعادة تحميل بيانات اليوم"
                      className="min-h-[42px] inline-flex items-center gap-1 px-3 py-2 bg-slate-100 hover:bg-slate-200 border border-slate-300 text-slate-700 text-xs font-bold rounded-lg cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>

          {/* Excel Import Preview Panel */}
          {importPreview && (
            <div className="bg-white border-2 border-[#1E4E8C] rounded-xl p-4 sm:p-5 space-y-4 shadow-md">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
                <div className="flex items-center gap-3">
                  <SectionIconBadge icon={FileSpreadsheet} tone="blue" size="sm" />
                  <div>
                    <h3 className="font-display text-base font-extrabold text-[#0B1F3A]">
                      معاينة ملف استرداد الغيابات قبل الاعتماد
                    </h3>
                    <p className="text-xs text-slate-600 mt-0.5 tabular-nums">
                      إجمالي الصفوف: <strong>{importPreview.totalRows}</strong> · صالحة للاعتماد:{' '}
                      <strong className="text-emerald-700">{importPreview.validCount}</strong> · أخطاء:{' '}
                      <strong className="text-red-700">{importPreview.invalidCount}</strong>
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {canPublish && (
                    <select
                      aria-label="حالة النشر بعد الاستيراد"
                      value={importTargetStatus}
                      onChange={(e) =>
                        setImportTargetStatus(e.target.value === 'published' ? 'published' : 'draft')
                      }
                      className="px-3 py-2 text-xs font-bold rounded-lg border border-slate-300 bg-white"
                    >
                      <option value="draft">حفظ كمسودة</option>
                      <option value="published">حفظ ونشر للبوابة العامة</option>
                    </select>
                  )}
                  <button
                    type="button"
                    disabled={importBusy || importPreview.validCount === 0}
                    onClick={() => void handleCommitImport()}
                    className="min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold bg-emerald-700 hover:bg-emerald-800 text-white rounded-lg cursor-pointer disabled:opacity-50"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    <span>اعتماد السجلات الصالحة ({importPreview.validCount})</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setImportPreview(null);
                      setImportRawRows([]);
                    }}
                    className="min-h-[40px] px-3 py-2 text-xs font-bold bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg cursor-pointer"
                  >
                    إلغاء
                  </button>
                </div>
              </div>

              <div className="overflow-x-auto overflow-y-auto max-h-72 border border-slate-200 rounded-lg">
                <table className="w-full text-center text-xs border-collapse">
                  <thead className="bg-slate-100">
                    <tr>
                      <th className="p-2 border-b border-slate-200">الصف</th>
                      <th className="p-2 border-b border-slate-200">الطالب</th>
                      <th className="p-2 border-b border-slate-200">اليوم والتاريخ</th>
                      <th className="p-2 border-b border-slate-200">ملخص الدروس</th>
                      <th className="p-2 border-b border-slate-200">الحالة</th>
                    </tr>
                  </thead>
                  <tbody>
                    {importPreview.rows.slice(0, 60).map((r) => {
                      const absentCnt =
                        r.normalized?.lessons.filter((l) => l.status === 'absent').length ?? 0;
                      const leaveCnt =
                        r.normalized?.lessons.filter((l) => l.status === 'leave').length ?? 0;
                      const reasons = Array.from(
                        new Set((r.normalized?.lessons || []).map((l) => l.reason).filter(Boolean))
                      ).join(' · ');
                      return (
                        <tr key={r.rowNumber} className="border-b border-slate-100">
                          <td className="p-2 tabular-nums">{r.rowNumber}</td>
                          <td className="p-2 font-bold">
                            {r.normalized?.fullName || r.raw['اسم الطالب'] || '—'}
                          </td>
                          <td className="p-2 font-mono tabular-nums">
                            {r.normalized
                              ? `${r.normalized.dayName} (${r.normalized.date})`
                              : r.raw['التاريخ'] || '—'}
                          </td>
                          <td className="p-2">
                            {r.normalized ? (
                              <span>
                                غياب: <strong className="text-red-700">{absentCnt}</strong> · إجازة:{' '}
                                <strong className="text-sky-800">{leaveCnt}</strong>
                                {reasons ? ` (${reasons})` : ''}
                              </span>
                            ) : (
                              '—'
                            )}
                          </td>
                          <td className="p-2">
                            {r.valid ? (
                              <span className="text-emerald-700 font-bold">صالح</span>
                            ) : (
                              <span className="text-red-700 font-bold">{r.errors.join(' · ')}</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Daily Students Matrix Table */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            {loadingDaily ? (
              <div className="p-8 text-center text-sm text-slate-500">
                جاري تحميل كشف الغياب اليومي...
              </div>
            ) : filteredDailyRows.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">
                لا يوجد طلبة ضمن النطاق المحدد.
              </div>
            ) : (
              <>
                {/* Mobile Compact Stacked Cards (all 6 lessons visible simultaneously) */}
                <div className="md:hidden divide-y divide-slate-100" data-testid="attendance-daily-mobile">
                  {filteredDailyRows.map((row, idx) => {
                    const activeReasons = Array.from(
                      new Set(
                        row.lessons
                          .filter((l) => l.status !== 'present' && l.reason.trim())
                          .map((l) => l.reason.trim())
                      )
                    ).join(' · ');
                    const hasException = row.lessons.some((l) => l.status !== 'present');
                    return (
                      <div
                        key={row.studentId}
                        className={`p-3 space-y-2.5 ${idx % 2 === 0 ? 'bg-white' : 'bg-slate-50/60'}`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="font-bold text-[13px] text-[#0B1F3A] m-0 leading-snug">
                              <span className="text-slate-400 tabular-nums ml-1">{idx + 1}.</span>
                              {row.fullName}
                            </p>
                            <p className="text-[11px] text-slate-500 m-0 tabular-nums mt-0.5">
                              {row.className} ({row.sectionName}) · {row.inquiryCode}
                            </p>
                          </div>
                          <div className="text-left shrink-0">
                            <div className="text-[11px] font-extrabold text-[#0B1F3A] tabular-nums">
                              {formatAbsenceDurationArabic(
                                row.cumulative?.effectiveAbsentDays ?? 0,
                                row.cumulative?.remainingAbsentLessons ?? 0
                              )}
                            </div>
                            <span
                              className={`inline-block mt-0.5 px-1.5 py-0.5 rounded text-[10px] font-bold ${
                                row.cumulative?.warningLevel === 'warning3'
                                  ? 'bg-red-700 text-white'
                                  : row.cumulative?.warningLevel === 'warning2'
                                    ? 'bg-orange-100 text-orange-950'
                                    : row.cumulative?.warningLevel === 'warning1'
                                      ? 'bg-amber-100 text-amber-900'
                                      : 'bg-slate-100 text-slate-700'
                              }`}
                            >
                              {row.cumulative?.warningLabel || 'سليم'}
                            </span>
                          </div>
                        </div>

                        {/* All 6 lessons laid out evenly across 100% width */}
                        <div className="grid grid-cols-6 gap-1.5">
                          {row.lessons.map((l) => {
                            const btnStyle =
                              l.status === 'absent'
                                ? 'bg-red-600 text-white border-red-700'
                                : l.status === 'leave'
                                  ? 'bg-sky-600 text-white border-sky-700'
                                  : 'bg-emerald-50 text-emerald-800 border-emerald-200';
                            const glyph =
                              l.status === 'absent' ? 'غ' : l.status === 'leave' ? 'ج' : 'ح';
                            return (
                              <button
                                key={l.lessonNumber}
                                type="button"
                                disabled={!canEdit}
                                onClick={() => cycleLessonStatus(row.studentId, l.lessonNumber)}
                                aria-label={`الدرس ${l.lessonNumber} للطالب ${row.fullName}`}
                                className={`min-h-[42px] rounded-lg border flex flex-col items-center justify-center leading-none cursor-pointer transition-colors disabled:opacity-60 ${btnStyle}`}
                              >
                                <span className="text-[9px] opacity-80">د{l.lessonNumber}</span>
                                <span className="text-xs font-extrabold mt-0.5">{glyph}</span>
                              </button>
                            );
                          })}
                        </div>

                        <div className="flex items-center gap-1.5">
                          <input
                            type="text"
                            list="attendance-reason-presets"
                            disabled={!canEdit || !hasException}
                            value={activeReasons}
                            onChange={(e) =>
                              updateRowReasonAndNotes(row.studentId, {
                                primaryReason: e.target.value,
                              })
                            }
                            placeholder={hasException ? 'السبب (هروب، طرد...)' : 'حضور تلقائي'}
                            className="min-h-[40px] flex-1 min-w-0 px-2.5 text-xs text-center rounded-lg border border-slate-300 bg-white focus:border-[#1E4E8C] focus:outline-none disabled:bg-slate-50 disabled:text-slate-400"
                          />
                          <button
                            type="button"
                            onClick={() => void handleOpenStudentReport(row.studentId, row.inquiryCode)}
                            className="min-h-[40px] px-3 rounded-lg bg-slate-100 hover:bg-[#0B1F3A] text-[#0B1F3A] hover:text-white border border-slate-200 text-xs font-bold inline-flex items-center gap-1 cursor-pointer transition-colors shrink-0"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            <span>سجل</span>
                          </button>
                        </div>

                        <div className="grid grid-cols-5 gap-1">
                          <button type="button" disabled={!canEdit} onClick={() => applyRowBulkStatus(row.studentId, 'absent')} className="min-h-[34px] text-[10.5px] font-bold rounded-lg bg-red-50 text-red-800 border border-red-200 cursor-pointer disabled:opacity-50">غ يوم</button>
                          <button type="button" disabled={!canEdit} onClick={() => applyRowBulkStatus(row.studentId, 'absent', 'هروب')} className="min-h-[34px] text-[10.5px] font-bold rounded-lg bg-amber-50 text-amber-900 border border-amber-200 cursor-pointer disabled:opacity-50">هروب</button>
                          <button type="button" disabled={!canEdit} onClick={() => applyRowBulkStatus(row.studentId, 'absent', 'طرد')} className="min-h-[34px] text-[10.5px] font-bold rounded-lg bg-orange-50 text-orange-900 border border-orange-200 cursor-pointer disabled:opacity-50">طرد</button>
                          <button type="button" disabled={!canEdit} onClick={() => applyRowBulkStatus(row.studentId, 'leave', 'إجازة مرضية')} className="min-h-[34px] text-[10.5px] font-bold rounded-lg bg-sky-50 text-sky-900 border border-sky-200 cursor-pointer disabled:opacity-50">إجازة</button>
                          <button type="button" disabled={!canEdit} onClick={() => applyRowBulkStatus(row.studentId, 'present')} className="min-h-[34px] text-[10.5px] font-bold rounded-lg bg-emerald-50 text-emerald-900 border border-emerald-200 cursor-pointer disabled:opacity-50">حضور</button>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Desktop & Tablet Table */}
                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full text-center text-xs border-collapse" data-testid="attendance-daily-table">
                    <thead className="bg-[#0B1F3A] text-white">
                      <tr>
                        <th className="py-2.5 px-2">ت</th>
                        <th className="py-2.5 px-3">اسم الطالب والصف</th>
                        {lessonNumbers.map((lNum) => (
                          <th key={lNum} className="py-2.5 px-1.5">
                            د{lNum}
                          </th>
                        ))}
                        <th className="py-2.5 px-2">السبب</th>
                        <th className="py-2.5 px-2">التراكمي والإنذار</th>
                        <th className="py-2.5 px-2">إجراءات سريعة</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredDailyRows.map((row, idx) => {
                        const activeReasons = Array.from(
                          new Set(
                            row.lessons
                              .filter((l) => l.status !== 'present' && l.reason.trim())
                              .map((l) => l.reason.trim())
                          )
                        ).join(' · ');
                        const hasException = row.lessons.some((l) => l.status !== 'present');
                        return (
                          <tr
                            key={row.studentId}
                            className={`border-b border-slate-100 ${
                              idx % 2 === 0 ? 'bg-white' : 'bg-slate-50/70'
                            }`}
                          >
                            <td className="py-2 px-1 tabular-nums font-semibold text-slate-600">
                              {idx + 1}
                            </td>
                            <td className="py-2 px-1.5 text-center">
                              <p className="font-bold text-[#0B1F3A] m-0 leading-snug text-xs">
                                {row.fullName}
                              </p>
                              <p className="text-[10.5px] text-slate-500 m-0 tabular-nums mt-0.5">
                                {row.className} ({row.sectionName})
                              </p>
                            </td>
                            {row.lessons.map((l) => {
                              const btnStyle =
                                l.status === 'absent'
                                  ? 'bg-red-600 text-white border-red-700 hover:bg-red-700'
                                  : l.status === 'leave'
                                    ? 'bg-sky-600 text-white border-sky-700 hover:bg-sky-700'
                                    : 'bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100';
                              const glyph =
                                l.status === 'absent' ? 'غ' : l.status === 'leave' ? 'ج' : 'ح';
                              return (
                                <td key={l.lessonNumber} className="py-1.5 px-0.5">
                                  <button
                                    type="button"
                                    disabled={!canEdit}
                                    onClick={() => cycleLessonStatus(row.studentId, l.lessonNumber)}
                                    aria-label={`الدرس ${l.lessonNumber} للطالب ${row.fullName}: ${
                                      l.status === 'absent'
                                        ? 'غياب'
                                        : l.status === 'leave'
                                          ? 'إجازة'
                                          : 'حاضر'
                                    }`}
                                    title="انقر للتبديل: حاضر (ح) ← غياب (غ) ← إجازة (ج)"
                                    className={`w-full max-w-[36px] h-9 rounded-lg border font-extrabold text-xs cursor-pointer transition-colors disabled:opacity-60 ${btnStyle}`}
                                  >
                                    {glyph}
                                  </button>
                                </td>
                              );
                            })}
                            <td className="py-1.5 px-1">
                              <input
                                type="text"
                                list="attendance-reason-presets"
                                disabled={!canEdit || !hasException}
                                value={activeReasons}
                                onChange={(e) =>
                                  updateRowReasonAndNotes(row.studentId, {
                                    primaryReason: e.target.value,
                                  })
                                }
                                placeholder={hasException ? 'هروب، طرد...' : 'حضور'}
                                className="w-full px-1.5 py-1.5 text-[11px] rounded-lg border border-slate-300 bg-white text-center disabled:bg-slate-50 disabled:text-slate-400"
                              />
                            </td>
                            <td className="py-1.5 px-1 text-[11px]">
                              <p className="font-extrabold text-[#0B1F3A] m-0 tabular-nums leading-snug">
                                {formatAbsenceDurationArabic(
                                  row.cumulative?.effectiveAbsentDays ?? 0,
                                  row.cumulative?.remainingAbsentLessons ?? 0
                                )}
                              </p>
                              <span
                                className={`inline-block mt-0.5 px-1.5 py-0.5 rounded text-[10px] font-bold ${
                                  row.cumulative?.warningLevel === 'warning3'
                                    ? 'bg-red-700 text-white'
                                    : row.cumulative?.warningLevel === 'warning2'
                                      ? 'bg-orange-100 text-orange-950'
                                      : row.cumulative?.warningLevel === 'warning1'
                                        ? 'bg-amber-100 text-amber-900'
                                        : 'bg-slate-100 text-slate-700'
                                }`}
                              >
                                {row.cumulative?.warningLabel || 'سليم'}
                              </span>
                            </td>
                            <td className="py-1.5 px-1">
                              <div className="flex flex-wrap items-center justify-center gap-1">
                                <button
                                  type="button"
                                  disabled={!canEdit}
                                  title="غياب يوم كامل (كل الدروس)"
                                  aria-label={`غياب يوم كامل للطالب ${row.fullName}`}
                                  onClick={() => applyRowBulkStatus(row.studentId, 'absent')}
                                  className="px-1.5 py-1 text-[10.5px] font-bold rounded bg-red-50 hover:bg-red-600 text-red-800 hover:text-white border border-red-200 cursor-pointer transition-colors disabled:opacity-50"
                                >
                                  غ يوم
                                </button>
                                <button
                                  type="button"
                                  disabled={!canEdit}
                                  title="تسجيل هروب لليوم"
                                  aria-label={`تسجيل هروب للطالب ${row.fullName}`}
                                  onClick={() => applyRowBulkStatus(row.studentId, 'absent', 'هروب')}
                                  className="px-1.5 py-1 text-[10.5px] font-bold rounded bg-amber-50 hover:bg-amber-600 text-amber-900 hover:text-white border border-amber-200 cursor-pointer transition-colors disabled:opacity-50"
                                >
                                  هروب
                                </button>
                                <button
                                  type="button"
                                  disabled={!canEdit}
                                  title="تسجيل طرد من الدرس"
                                  aria-label={`تسجيل طرد للطالب ${row.fullName}`}
                                  onClick={() => applyRowBulkStatus(row.studentId, 'absent', 'طرد')}
                                  className="px-1.5 py-1 text-[10.5px] font-bold rounded bg-orange-50 hover:bg-orange-600 text-orange-900 hover:text-white border border-orange-200 cursor-pointer transition-colors disabled:opacity-50"
                                >
                                  طرد
                                </button>
                                <button
                                  type="button"
                                  disabled={!canEdit}
                                  title="إجازة رسمية أو مرضية"
                                  aria-label={`تسجيل إجازة للطالب ${row.fullName}`}
                                  onClick={() =>
                                    applyRowBulkStatus(row.studentId, 'leave', 'إجازة مرضية')
                                  }
                                  className="px-1.5 py-1 text-[10.5px] font-bold rounded bg-sky-50 hover:bg-sky-600 text-sky-900 hover:text-white border border-sky-200 cursor-pointer transition-colors disabled:opacity-50"
                                >
                                  إجازة
                                </button>
                                <button
                                  type="button"
                                  disabled={!canEdit}
                                  title="إعادة للحضور الكامل"
                                  aria-label={`حضور كامل للطالب ${row.fullName}`}
                                  onClick={() => applyRowBulkStatus(row.studentId, 'present')}
                                  className="px-1.5 py-1 text-[10.5px] font-bold rounded bg-emerald-50 hover:bg-emerald-600 text-emerald-900 hover:text-white border border-emerald-200 cursor-pointer transition-colors disabled:opacity-50"
                                >
                                  ح
                                </button>
                                <button
                                  type="button"
                                  data-testid={`open-student-attendance-btn-${row.studentId}`}
                                  title="سجل الغياب الفردي للطالب"
                                  aria-label={`عرض سجل الغياب للطالب ${row.fullName}`}
                                  onClick={() => void handleOpenStudentReport(row.studentId, row.inquiryCode)}
                                  className="px-1.5 py-1 text-[10.5px] font-bold rounded bg-slate-100 hover:bg-[#0B1F3A] text-[#0B1F3A] hover:text-white border border-slate-200 cursor-pointer transition-colors inline-flex items-center gap-0.5"
                                >
                                  <Eye className="w-3 h-3" />
                                  <span>سجل</span>
                                </button>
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
          <datalist id="attendance-reason-presets">
            {ATTENDANCE_REASON_PRESETS.map((p) => (
              <option key={p} value={p} />
            ))}
          </datalist>
        </div>
      )}

      {/* ===================================================================== */}
      {/* SUBTAB 2: DIRECT DAYS & LESSONS UPLOAD / ENTRY                        */}
      {/* ===================================================================== */}
      {subTab === 'direct' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label htmlFor="dir-class" className="block text-xs font-bold text-slate-600 mb-1">
                  الصف الدراسي
                </label>
                <select
                  id="dir-class"
                  value={classId}
                  onChange={(e) => setClassId(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 bg-white cursor-pointer"
                >
                  <option value="">جميع الصفوف</option>
                  {classes.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="dir-section" className="block text-xs font-bold text-slate-600 mb-1">
                  الشعبة
                </label>
                <select
                  id="dir-section"
                  value={sectionId}
                  onChange={(e) => setSectionId(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 bg-white cursor-pointer"
                >
                  <option value="all">جميع الشعب</option>
                  {availableSections.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="dir-search" className="block text-xs font-bold text-slate-600 mb-1">
                  بحث بالاسم أو الهوية
                </label>
                <input
                  id="dir-search"
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="ابحث عن طالب..."
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300"
                />
              </div>
            </div>

            <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 text-xs text-slate-700 leading-relaxed">
              <strong className="text-[#0B1F3A]">الرفع والإدخال المباشر دون الحاجة لتاريخ كل يوم:</strong>{' '}
              أدخل مباشرة عدد <strong>أيام الغياب الكاملة</strong> وعدد{' '}
              <strong>دروس الغياب (دون غياب يوم كامل)</strong> لكل طالب يدوياً أو عبر ملف Excel.{' '}
              يحوّل النظام كل <strong className="tabular-nums">{config.absentLessonsToFullDay}</strong>{' '}
              دروس غياب إلى يوم واحد ويجمعها مع أيام الغياب الكاملة لحساب{' '}
              <strong>الغياب المحتسب الإجمالي</strong> (مثلاً 6 أيام كاملة + 42 درساً = 16 يوماً و درسان).
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
              <div className="text-xs text-slate-600 tabular-nums">
                عدد الطلبة المعروضين: <strong>{filteredDirectRows.length}</strong>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {directDirty && (
                  <span className="px-2.5 py-1 rounded-md bg-amber-100 text-amber-900 text-xs font-bold">
                    تعديلات مباشرة غير محفوظة
                  </span>
                )}
                <ActionMenu
                  label={
                    directImportBusy
                      ? 'جاري معالجة الملف...'
                      : 'قالب ورفع Excel المباشر'
                  }
                  icon={FileSpreadsheet}
                  variant="gold"
                  disabled={directImportBusy}
                  items={[
                    {
                      id: 'dir-tpl',
                      label: 'تنزيل قالب Excel للرفع المباشر',
                      description: 'قالب جاهز بأعمدة الأيام الكاملة ودروس الغياب دون يوم كامل',
                      icon: Download,
                      onClick: () => void handleDownloadDirectTemplate(),
                    },
                    {
                      id: 'dir-imp',
                      label: 'رفع / استيراد ملف Excel أو CSV مباشر',
                      description: 'يرفع عدد الأيام والدروس للطلبة دفعة واحدة دون تواريخ يومية',
                      icon: Upload,
                      disabled: !canEdit,
                      tone: 'primary',
                      fileAccept: '.xlsx,.xls,.csv',
                      onFileChange: (ev) => void handleDirectImportFile(ev),
                    },
                  ]}
                />

                {canEdit && (
                  <>
                    <button
                      type="button"
                      disabled={savingDirect || directRows.length === 0}
                      onClick={() => void handleSaveDirect(false)}
                      className="min-h-[42px] inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white text-xs font-bold rounded-lg transition-colors cursor-pointer disabled:opacity-50"
                    >
                      <Save className="w-3.5 h-3.5 text-[#C59B27]" />
                      <span>{savingDirect ? 'جاري الحفظ...' : 'حفظ الرصيد (مسودة)'}</span>
                    </button>
                    {canPublish && (
                      <button
                        type="button"
                        disabled={savingDirect || directRows.length === 0}
                        onClick={() => void handleSaveDirect(true)}
                        className="min-h-[42px] inline-flex items-center gap-1.5 px-3.5 py-2 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold rounded-lg transition-colors cursor-pointer disabled:opacity-50"
                      >
                        <Send className="w-3.5 h-3.5" />
                        <span>حفظ ونشر للطلبة</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void loadDirect()}
                      title="إعادة تحميل الأرصدة المباشرة"
                      aria-label="إعادة تحميل الأرصدة المباشرة"
                      className="min-h-[42px] inline-flex items-center gap-1 px-3 py-2 bg-slate-100 hover:bg-slate-200 border border-slate-300 text-slate-700 text-xs font-bold rounded-lg cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>

          {/* Direct Excel Import Preview Panel */}
          {directImportPreview && (
            <div className="bg-white border-2 border-[#1E4E8C] rounded-xl p-4 sm:p-5 space-y-4 shadow-md">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
                <div className="flex items-center gap-3">
                  <SectionIconBadge icon={FileSpreadsheet} tone="teal" size="sm" />
                  <div>
                    <h3 className="font-display text-base font-extrabold text-[#0B1F3A]">
                      معاينة ملف الرفع المباشر للأيام والدروس قبل الاعتماد
                    </h3>
                    <p className="text-xs text-slate-600 mt-0.5 tabular-nums">
                      إجمالي الصفوف: <strong>{directImportPreview.totalRows}</strong> · صالحة للاعتماد:{' '}
                      <strong className="text-emerald-700">{directImportPreview.validCount}</strong> ·
                      أخطاء: <strong className="text-red-700">{directImportPreview.invalidCount}</strong>
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {canPublish && (
                    <select
                      aria-label="حالة النشر بعد الرفع المباشر"
                      value={directImportTargetStatus}
                      onChange={(e) =>
                        setDirectImportTargetStatus(
                          e.target.value === 'published' ? 'published' : 'draft'
                        )
                      }
                      className="px-3 py-2 text-xs font-bold rounded-lg border border-slate-300 bg-white"
                    >
                      <option value="draft">حفظ كمسودة</option>
                      <option value="published">حفظ ونشر للبوابة العامة</option>
                    </select>
                  )}
                  <button
                    type="button"
                    disabled={directImportBusy || directImportPreview.validCount === 0}
                    onClick={() => void handleCommitDirectImport()}
                    className="min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold bg-emerald-700 hover:bg-emerald-800 text-white rounded-lg cursor-pointer disabled:opacity-50"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    <span>اعتماد الرفع المباشر ({directImportPreview.validCount})</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setDirectImportPreview(null);
                      setDirectImportRawRows([]);
                    }}
                    className="min-h-[40px] px-3 py-2 text-xs font-bold bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg cursor-pointer"
                  >
                    إلغاء
                  </button>
                </div>
              </div>

              <div className="overflow-x-auto overflow-y-auto max-h-72 border border-slate-200 rounded-lg">
                <table className="w-full text-center text-xs border-collapse">
                  <thead className="bg-slate-100">
                    <tr>
                      <th className="p-2 border-b border-slate-200">ت</th>
                      <th className="p-2 border-b border-slate-200">الطالب</th>
                      <th className="p-2 border-b border-slate-200">أيام</th>
                      <th className="p-2 border-b border-slate-200">دروس</th>
                      <th className="p-2 border-b border-slate-200">المحتسب</th>
                      <th className="p-2 border-b border-slate-200">إجازة</th>
                      <th className="p-2 border-b border-slate-200">الحالة</th>
                    </tr>
                  </thead>
                  <tbody>
                    {directImportPreview.rows.slice(0, 80).map((r) => {
                      const calc = r.normalized
                        ? computeCombinedAbsenceTotals({
                            dailyFullAbsentDays: 0,
                            dailyPartialAbsentLessons: 0,
                            directFullAbsentDays: r.normalized.fullAbsentDays,
                            directAbsentLessons: r.normalized.absentLessons,
                            config,
                          })
                        : null;
                      return (
                        <tr key={r.rowNumber} className="border-b border-slate-100">
                          <td className="p-2 tabular-nums">{r.rowNumber}</td>
                          <td className="p-2 font-bold">
                            {r.normalized?.fullName || r.raw['اسم الطالب'] || '—'}
                          </td>
                          <td className="p-2 font-bold tabular-nums">
                            {r.normalized ? r.normalized.fullAbsentDays : '—'}
                          </td>
                          <td className="p-2 font-bold tabular-nums">
                            {r.normalized ? r.normalized.absentLessons : '—'}
                          </td>
                          <td className="p-2 font-extrabold text-[#0B1F3A] tabular-nums">
                            {calc
                              ? formatAbsenceDurationArabic(
                                  calc.effectiveAbsentDays,
                                  calc.remainingAbsentLessons
                                )
                              : '—'}
                          </td>
                          <td className="p-2 tabular-nums text-sky-800">
                            {r.normalized ? r.normalized.leaveDays : '—'}
                          </td>
                          <td className="p-2">
                            {r.valid ? (
                              <span className="text-emerald-700 font-bold">صالح</span>
                            ) : (
                              <span className="text-red-700 font-bold">{r.errors.join(' · ')}</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Direct Entry Interactive Table */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            {loadingDirect ? (
              <div className="p-8 text-center text-sm text-slate-500">
                جاري تحميل بيانات الرفع المباشر...
              </div>
            ) : filteredDirectRows.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">
                لا يوجد طلبة ضمن النطاق المحدد.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-center text-xs border-collapse" data-testid="attendance-direct-table">
                  <thead className="bg-[#0B1F3A] text-white">
                    <tr>
                      <th className="py-2.5 px-2">ت</th>
                      <th className="py-2.5 px-3">الطالب والصف</th>
                      <th className="py-2.5 px-2">أيام</th>
                      <th className="py-2.5 px-2">دروس</th>
                      <th className="py-2.5 px-2">إجازة</th>
                      <th className="py-2.5 px-2 hidden sm:table-cell">ملاحظات</th>
                      <th className="py-2.5 px-2">المحتسب</th>
                      <th className="py-2.5 px-2 hidden sm:table-cell">النشر</th>
                      <th className="py-2.5 px-2">إجراء</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredDirectRows.map((row, idx) => {
                      const combined = computeCombinedAbsenceTotals({
                        dailyFullAbsentDays: row.dailyFullAbsentDays,
                        dailyPartialAbsentLessons: row.dailyPartialAbsentLessons,
                        directFullAbsentDays: row.fullAbsentDays,
                        directAbsentLessons: row.absentLessons,
                        config,
                      });
                      const hasDaily =
                        row.dailyFullAbsentDays > 0 || row.dailyPartialAbsentLessons > 0;
                      return (
                        <tr
                          key={row.studentId}
                          className={`border-b border-slate-100 ${
                            idx % 2 === 0 ? 'bg-white' : 'bg-slate-50/70'
                          }`}
                        >
                          <td className="p-2 tabular-nums font-semibold text-slate-600">
                            {idx + 1}
                          </td>
                          <td className="p-2 text-center">
                            <p className="font-bold text-[#0B1F3A] m-0 leading-snug">
                              {row.fullName}
                            </p>
                            <p className="text-[11px] text-slate-500 m-0 tabular-nums">
                              {row.className} ({row.sectionName}) · {row.inquiryCode}
                            </p>
                            {hasDaily && (
                              <p className="text-[10.5px] text-sky-800 m-0 tabular-nums">
                                (+ مسجل يومياً: {row.dailyFullAbsentDays}ي و{' '}
                                {row.dailyPartialAbsentLessons}د)
                              </p>
                            )}
                          </td>
                          <td className="p-2">
                            <input
                              type="text"
                              inputMode="numeric"
                              dir="ltr"
                              disabled={!canEdit}
                              aria-label={`أيام الغياب الكاملة للطالب ${row.fullName}`}
                              value={
                                directRawDrafts[row.studentId]?.fullAbsentDays ??
                                String(row.fullAbsentDays)
                              }
                              onFocus={(e) => e.currentTarget.select()}
                              onBlur={() => clearDirectNumericDraft(row.studentId, 'fullAbsentDays')}
                              onChange={(e) =>
                                handleDirectNumericInput(
                                  row.studentId,
                                  'fullAbsentDays',
                                  e.target.value,
                                  365
                                )
                              }
                              className="w-full max-w-[68px] px-1 py-1.5 text-center font-extrabold rounded-lg border border-slate-300 bg-white tabular-nums"
                            />
                          </td>
                          <td className="p-2">
                            <input
                              type="text"
                              inputMode="numeric"
                              dir="ltr"
                              disabled={!canEdit}
                              aria-label={`دروس الغياب دون يوم كامل للطالب ${row.fullName}`}
                              value={
                                directRawDrafts[row.studentId]?.absentLessons ??
                                String(row.absentLessons)
                              }
                              onFocus={(e) => e.currentTarget.select()}
                              onBlur={() => clearDirectNumericDraft(row.studentId, 'absentLessons')}
                              onChange={(e) =>
                                handleDirectNumericInput(
                                  row.studentId,
                                  'absentLessons',
                                  e.target.value,
                                  2000
                                )
                              }
                              className="w-full max-w-[68px] px-1 py-1.5 text-center font-extrabold rounded-lg border border-slate-300 bg-white tabular-nums"
                            />
                          </td>
                          <td className="p-2">
                            <input
                              type="text"
                              inputMode="numeric"
                              dir="ltr"
                              disabled={!canEdit}
                              aria-label={`أيام الإجازة للطالب ${row.fullName}`}
                              value={
                                directRawDrafts[row.studentId]?.leaveDays ??
                                String(row.leaveDays)
                              }
                              onFocus={(e) => e.currentTarget.select()}
                              onBlur={() => clearDirectNumericDraft(row.studentId, 'leaveDays')}
                              onChange={(e) =>
                                handleDirectNumericInput(
                                  row.studentId,
                                  'leaveDays',
                                  e.target.value,
                                  365
                                )
                              }
                              className="w-full max-w-[60px] px-1 py-1.5 text-center font-bold rounded-lg border border-slate-300 bg-white text-sky-900 tabular-nums"
                            />
                          </td>
                          <td className="p-1.5 hidden sm:table-cell">
                            <input
                              type="text"
                              disabled={!canEdit}
                              aria-label={`السبب والملاحظات للطالب ${row.fullName}`}
                              value={row.notes}
                              onChange={(e) =>
                                updateDirectField(row.studentId, { notes: e.target.value })
                              }
                              placeholder="ملاحظة..."
                              className="w-full px-1.5 py-1.5 text-[11px] text-center rounded-lg border border-slate-300 bg-white"
                            />
                          </td>
                          <td className="p-2 text-xs">
                            <p className="font-extrabold text-[#0B1F3A] m-0 tabular-nums">
                              {formatAbsenceDurationArabic(
                                combined.effectiveAbsentDays,
                                combined.remainingAbsentLessons
                              )}
                            </p>
                            <span
                              className={`inline-block mt-0.5 px-1.5 py-0.5 rounded text-[10px] font-bold ${
                                combined.warningLevel === 'warning3'
                                  ? 'bg-red-700 text-white'
                                  : combined.warningLevel === 'warning2'
                                    ? 'bg-orange-100 text-orange-950'
                                    : combined.warningLevel === 'warning1'
                                      ? 'bg-amber-100 text-amber-900'
                                      : 'bg-slate-100 text-slate-700'
                              }`}
                            >
                              {combined.warningLabel}
                            </span>
                          </td>
                          <td className="p-1.5 text-[11px] font-bold hidden sm:table-cell">
                            {row.publishStatus === 'published' ? (
                              <span className="text-emerald-700">منشور</span>
                            ) : row.publishStatus === 'draft' ? (
                              <span className="text-slate-600">مسودة</span>
                            ) : (
                              <span className="text-slate-400">—</span>
                            )}
                          </td>
                          <td className="p-2">
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                title="سجل الغياب الفردي للطالب"
                                aria-label={`عرض سجل الغياب للطالب ${row.fullName}`}
                                onClick={() => void handleOpenStudentReport(row.studentId, row.inquiryCode)}
                                className="px-2 py-1 text-[11px] font-bold rounded bg-slate-100 hover:bg-[#0B1F3A] text-[#0B1F3A] hover:text-white border border-slate-200 cursor-pointer transition-colors inline-flex items-center gap-1"
                              >
                                <Eye className="w-3 h-3" />
                                <span>سجل</span>
                              </button>
                              {canEdit && (
                                <button
                                  type="button"
                                  title="تصفير السجل المباشر"
                                  aria-label={`تصفير السجل المباشر للطالب ${row.fullName}`}
                                  onClick={() =>
                                    updateDirectField(row.studentId, {
                                      fullAbsentDays: 0,
                                      absentLessons: 0,
                                      leaveDays: 0,
                                      notes: '',
                                    })
                                  }
                                  className="inline-flex items-center justify-center p-1.5 text-slate-600 hover:text-red-700 hover:bg-red-50 rounded-lg cursor-pointer"
                                >
                                  <RotateCcw className="w-4 h-4" />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* SUBTAB 2: SUMMARY, WARNINGS, PUBLISHING & IMAGE PRINTS                */}
      {/* ===================================================================== */}
      {subTab === 'summary' && (
        <div className="space-y-5">
          {/* KPI Summary Cards */}
          <div className="no-print grid grid-cols-2 sm:grid-cols-5 gap-3">
            <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col justify-between gap-1.5">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-bold text-slate-500 m-0">طلبة لديهم غيابات</p>
                <SectionIconBadge icon={UsersRound} tone="blue" size="sm" />
              </div>
              <p className="font-display text-2xl font-extrabold text-[#0B1F3A] mt-1 mb-0 tabular-nums">
                {summaryStats.studentsWithAbsence}{' '}
                <span className="text-xs font-normal text-slate-500">
                  / {summaryStats.totalStudents}
                </span>
              </p>
            </div>
            <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 flex flex-col justify-between gap-1.5">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-bold text-amber-900 m-0">
                  تجاوزوا الإنذار الأولي ({config.warning1Days}+ يوم)
                </p>
                <SectionIconBadge icon={AlertTriangle} tone="gold" size="sm" />
              </div>
              <p className="font-display text-2xl font-extrabold text-amber-950 mt-1 mb-0 tabular-nums">
                {summaryStats.warning1Count}
              </p>
            </div>
            <div className="bg-orange-50 border border-orange-200 rounded-xl p-4 flex flex-col justify-between gap-1.5">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-bold text-orange-900 m-0">
                  تجاوزوا الإنذار الثاني ({config.warning2Days}+ يوم)
                </p>
                <SectionIconBadge icon={AlertTriangle} tone="rose" size="sm" />
              </div>
              <p className="font-display text-2xl font-extrabold text-orange-950 mt-1 mb-0 tabular-nums">
                {summaryStats.warning2Count}
              </p>
            </div>
            <div className="bg-red-50 border-2 border-red-300 rounded-xl p-4 flex flex-col justify-between gap-1.5">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-bold text-red-900 m-0">
                  الإنذار الثالث النهائي ({config.warning3Days}+ يوم)
                </p>
                <SectionIconBadge icon={ShieldAlert} tone="rose" size="sm" />
              </div>
              <p className="font-display text-2xl font-extrabold text-red-950 mt-1 mb-0 tabular-nums">
                {summaryStats.warning3Count}
              </p>
            </div>
            <div className="bg-sky-50 border border-sky-200 rounded-xl p-4 col-span-2 sm:col-span-1 flex flex-col justify-between gap-1.5">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-bold text-sky-900 m-0">
                  سجلات بانتظار النشر للبوابة
                </p>
                <SectionIconBadge icon={Clock3} tone="indigo" size="sm" />
              </div>
              <p className="font-display text-2xl font-extrabold text-sky-950 mt-1 mb-0 tabular-nums">
                {summaryStats.draftCount}
              </p>
            </div>
          </div>

          {/* Filter & Action Toolbar */}
          <div className="no-print bg-white border border-slate-200 rounded-xl p-4 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <label htmlFor="sum-class" className="block text-xs font-bold text-slate-600 mb-1">
                  الصف الدراسي
                </label>
                <select
                  id="sum-class"
                  value={classId}
                  onChange={(e) => setClassId(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 bg-white"
                >
                  <option value="">جميع الصفوف</option>
                  {classes.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="sum-sec" className="block text-xs font-bold text-slate-600 mb-1">
                  الشعبة
                </label>
                <select
                  id="sum-sec"
                  value={sectionId}
                  onChange={(e) => setSectionId(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 bg-white"
                >
                  <option value="all">جميع الشعب</option>
                  {availableSections.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="sum-warn" className="block text-xs font-bold text-slate-600 mb-1">
                  تصفية حسب الإنذار والنشر
                </label>
                <select
                  id="sum-warn"
                  value={warningFilter}
                  onChange={(e) => setWarningFilter(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 bg-white"
                >
                  <option value="all">جميع الطلبة</option>
                  <option value="any_warning">تجاوزوا الإنذار (الأول / الثاني / الثالث)</option>
                  <option value="warning1">الإنذار الأولي فقط</option>
                  <option value="warning2">الإنذار الثاني فقط</option>
                  <option value="warning3">الإنذار الثالث النهائي فقط</option>
                  <option value="has_absence">لديهم غيابات أو إجازات</option>
                  <option value="unpublished">سجلات غير منشورة (مسودة)</option>
                </select>
              </div>
              <div>
                <label htmlFor="sum-search" className="block text-xs font-bold text-slate-600 mb-1">
                  بحث بالاسم أو الهوية
                </label>
                <input
                  id="sum-search"
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="ابحث عن طالب..."
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
              <div className="text-xs text-slate-600">
                النتائج المطابقة: <strong className="tabular-nums">{summaries.length}</strong> طالب
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {canPublish && (
                  <ActionMenu
                    label={publishingBusy ? 'جاري النشر...' : 'أوامر النشر والإنذارات'}
                    icon={Send}
                    variant="emerald"
                    disabled={publishingBusy}
                    items={[
                      {
                        id: 'pub-warned',
                        label: 'نشر سجلات المتجاوزين للإنذار (الأول والثاني والثالث)',
                        description: 'إظهار الغيابات والإنذارات لكل من تجاوز حد الإنذار',
                        icon: AlertTriangle,
                        tone: 'amber',
                        onClick: () =>
                          void handlePublishAction({
                            publishStatus: 'published',
                            onlyWarned: 'all_warned',
                          }),
                      },
                      {
                        id: 'pub-w1',
                        label: 'نشر أصحاب الإنذار الأولي فقط',
                        onClick: () =>
                          void handlePublishAction({
                            publishStatus: 'published',
                            onlyWarned: 'warning1',
                          }),
                      },
                      {
                        id: 'pub-w2',
                        label: 'نشر أصحاب الإنذار الثاني فقط',
                        onClick: () =>
                          void handlePublishAction({
                            publishStatus: 'published',
                            onlyWarned: 'warning2',
                          }),
                      },
                      {
                        id: 'pub-w3',
                        label: 'نشر أصحاب الإنذار الثالث النهائي فقط',
                        tone: 'danger',
                        onClick: () =>
                          void handlePublishAction({
                            publishStatus: 'published',
                            onlyWarned: 'warning3',
                          }),
                      },
                      {
                        id: 'pub-all',
                        label: 'نشر جميع سجلات الغياب في النطاق الحالي',
                        icon: Send,
                        tone: 'emerald',
                        dividerBefore: true,
                        onClick: () => void handlePublishAction({ publishStatus: 'published' }),
                      },
                      {
                        id: 'unpub-all',
                        label: 'سحب النشر وتحويلها لمسودة',
                        tone: 'danger',
                        onClick: () => void handlePublishAction({ publishStatus: 'draft' }),
                      },
                    ]}
                  />
                )}

                <ActionMenu
                  label={
                    exportingKind
                      ? 'جاري تجهيز الملف...'
                      : 'طباعة وتصدير القائمة (صورة / PDF / Word / Excel)'
                  }
                  icon={Printer}
                  variant="navy"
                  disabled={exportingKind !== null || summaries.length === 0}
                  items={[
                    {
                      id: 'exp-print',
                      label: 'طباعة قائمة الغيابات كصورة (A4 عمودي)',
                      icon: Printer,
                      tone: 'primary',
                      onClick: () => void runRosterExport('print'),
                    },
                    {
                      id: 'exp-pdf',
                      label: 'تنزيل القائمة PDF مصوّر',
                      icon: FileText,
                      onClick: () => void runRosterExport('pdf'),
                    },
                    {
                      id: 'exp-docx',
                      label: 'تنزيل القائمة Word (.docx) مصوّر',
                      icon: FileText,
                      onClick: () => void runRosterExport('docx'),
                    },
                    {
                      id: 'exp-png',
                      label: 'حفظ القائمة كصورة عادية (PNG)',
                      icon: ImageDown,
                      onClick: () => void runRosterExport('png'),
                    },
                    {
                      id: 'exp-xlsx',
                      label: 'تصدير سجل الغيابات التفصيلي (Excel .xlsx)',
                      description: 'ملف إكسل بملخص الغيابات وتفاصيل الدروس والأيام',
                      icon: FileSpreadsheet,
                      dividerBefore: true,
                      tone: 'emerald',
                      onClick: () => void runRosterExport('xlsx'),
                    },
                  ]}
                />
              </div>
            </div>
          </div>

          {/* Summary Roster Interactive Table */}
          <div className="no-print bg-white border border-slate-200 rounded-xl overflow-hidden">
            {loadingSummary ? (
              <div className="p-8 text-center text-sm text-slate-500">
                جاري تحميل خلاصة الغياب والإنذارات...
              </div>
            ) : summaries.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">
                لا يوجد طلبة مطابقون للتصفية الحالية.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-center text-xs border-collapse" data-testid="attendance-summary-table">
                  <thead className="bg-[#0B1F3A] text-white">
                    <tr>
                      <th className="py-2.5 px-2">ت</th>
                      <th className="py-2.5 px-3">اسم الطالب</th>
                      <th className="py-2.5 px-2 hidden md:table-cell">الهوية</th>
                      <th className="py-2.5 px-2 hidden sm:table-cell">الصف والشعبة</th>
                      <th className="py-2.5 px-2">أيام</th>
                      <th className="py-2.5 px-2">دروس</th>
                      <th className="py-2.5 px-2">المحتسب</th>
                      <th className="py-2.5 px-2 hidden md:table-cell">إجازة</th>
                      <th className="py-2.5 px-2">الإنذار</th>
                      <th className="py-2.5 px-2 hidden sm:table-cell">النشر</th>
                      <th className="py-2.5 px-2">إجراءات</th>
                    </tr>
                  </thead>
                  <tbody>
                    {summaries.map((sum, idx) => (
                      <tr
                        key={sum.studentId}
                        className={`border-b border-slate-100 ${
                          idx % 2 === 0 ? 'bg-white' : 'bg-slate-50/70'
                        }`}
                      >
                        <td className="p-2 tabular-nums font-semibold text-slate-600">{idx + 1}</td>
                        <td className="p-2 font-bold text-[#0B1F3A]">{sum.fullName}</td>
                        <td className="p-1.5 font-mono tabular-nums text-slate-700 hidden md:table-cell">
                          {sum.inquiryCode}
                        </td>
                        <td className="p-1.5 text-slate-700 hidden sm:table-cell">
                          {sum.className} ({sum.sectionName})
                        </td>
                        <td className="p-1 tabular-nums font-bold text-[#0B1F3A]">
                          {sum.fullAbsentDays}
                        </td>
                        <td className="p-1 tabular-nums font-bold">
                          {sum.partialAbsentLessonsTotal}
                        </td>
                        <td className="p-1 font-extrabold tabular-nums text-[#0B1F3A]">
                          {formatAbsenceDurationArabic(
                            sum.effectiveAbsentDays,
                            sum.remainingAbsentLessons
                          )}
                        </td>
                        <td className="p-1 tabular-nums text-sky-900 font-semibold hidden md:table-cell">
                          {sum.leaveDaysCount} ي
                          {sum.totalLeaveLessons > 0 ? ` / ${sum.totalLeaveLessons} د` : ''}
                        </td>
                        <td className="p-1">
                          <span
                            className={`inline-block px-1.5 py-0.5 rounded text-[10.5px] font-bold ${
                              sum.warningLevel === 'warning3'
                                ? 'bg-red-700 text-white'
                                : sum.warningLevel === 'warning2'
                                  ? 'bg-orange-100 text-orange-950'
                                  : sum.warningLevel === 'warning1'
                                    ? 'bg-amber-100 text-amber-950'
                                    : 'bg-emerald-100 text-emerald-900'
                            }`}
                          >
                            {sum.warningLabel}
                          </span>
                        </td>
                        <td className="p-1 text-[10.5px] font-bold hidden sm:table-cell">
                          {sum.publishStatus === 'published' ? (
                            <span className="text-emerald-700">منشور</span>
                          ) : sum.publishStatus === 'mixed' ? (
                            <span className="text-amber-700">جزئي</span>
                          ) : sum.publishStatus === 'draft' ? (
                            <span className="text-slate-600">مسودة</span>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                        <td className="p-1">
                          <div className="flex flex-wrap items-center justify-center gap-1">
                            <button
                              type="button"
                              onClick={() => void handleOpenStudentReport(sum.studentId, sum.inquiryCode)}
                              className="inline-flex items-center gap-1 px-2 py-1 text-[10.5px] font-bold bg-[#1E4E8C] hover:bg-[#0B1F3A] text-white rounded-lg cursor-pointer"
                            >
                              <Eye className="w-3 h-3" />
                              <span>سجل</span>
                            </button>
                            {canPublish && (sum.days.length > 0 || sum.hasDirectRecord) && (
                              <button
                                type="button"
                                disabled={publishingBusy}
                                onClick={() =>
                                  void handlePublishAction({
                                    publishStatus:
                                      sum.publishStatus === 'published' ? 'draft' : 'published',
                                    studentIds: [sum.studentId],
                                  })
                                }
                                className="px-2.5 py-1.5 text-xs font-bold bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-lg cursor-pointer"
                              >
                                {sum.publishStatus === 'published' ? 'سحب' : 'نشر'}
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Printable A4 Landscape Roster Sheets Preview (for exact image capture) */}
          <div className="space-y-4">
            <p className="no-print text-xs font-bold text-slate-500">
              معاينة ورقة الطباعة المعتمدة (A4 عمودي — تُطبع وتُصدّر كصورة كما تظهر أدناه):
            </p>
            <div className="print-sheet-wrapper overflow-x-auto pb-2 space-y-6">
              {rosterPages.map((pageRows, pageIdx) => (
                <AttendanceRosterSheet
                  key={pageIdx}
                  summaries={pageRows}
                  config={config}
                  schoolMeta={{
                    republicHeader: settings.republicHeader,
                    ministryHeader: settings.ministryHeader,
                    directorate: settings.directorate,
                    schoolName: settings.schoolName,
                    emblemUrl: settings.emblemUrl,
                    academicYear: selectedYear?.name || settings.academicYear,
                  }}
                  scopeLabel={scopeLabel}
                  pageIdx={pageIdx}
                  totalPages={rosterPages.length}
                  sheetRef={(el) => {
                    rosterPageRefs.current[pageIdx] = el;
                  }}
                />
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* SUBTAB 3: DIRECTOR SETTINGS FOR ATTENDANCE CONVERSION & WARNINGS      */}
      {/* ===================================================================== */}
      {subTab === 'settings' && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 max-w-3xl space-y-5">
          <div className="border-b border-slate-100 pb-3 flex items-start gap-3">
            <SectionIconBadge icon={SlidersHorizontal} tone="gold" />
            <div>
              <h3 className="font-display text-lg font-extrabold text-[#0B1F3A] m-0">
                ضوابط احتساب الغياب والإنذارات للعام الدراسي ({selectedYear?.name || settings.academicYear})
              </h3>
              <p className="text-xs sm:text-sm text-slate-600 mt-1">
                يحدد مدير المدرسة هنا عدد الدروس اليومية، وعدد دروس الغياب التي تُحتسب يوماً كاملاً،
                وحدود الإنذار الأولي والثاني والثالث النهائي.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <div>
              <label
                htmlFor="cfg-lessons-per-day"
                className="block text-xs sm:text-sm font-bold text-[#0B1F3A] mb-1.5"
              >
                عدد الدروس في اليوم الدراسي
              </label>
              <input
                id="cfg-lessons-per-day"
                type="number"
                min={1}
                max={10}
                disabled={!canConfigure}
                value={cfgForm.lessonsPerDay}
                onChange={(e) => setCfgForm((p) => ({ ...p, lessonsPerDay: e.target.value }))}
                className="w-full px-3.5 py-2.5 text-sm font-bold rounded-lg border border-slate-300 tabular-nums"
              />
              <p className="text-[11px] text-slate-500 mt-1">الافتراضي في المدارس الإعدادية: 6 دروس.</p>
            </div>

            <div className="sm:col-span-1 lg:col-span-2">
              <label
                htmlFor="cfg-lessons-to-day"
                className="block text-xs sm:text-sm font-bold text-[#0B1F3A] mb-1.5"
              >
                عدد دروس الغياب التي تُحتسب يوماً واحداً
              </label>
              <input
                id="cfg-lessons-to-day"
                type="number"
                min={1}
                max={Number(cfgForm.lessonsPerDay) || 6}
                disabled={!canConfigure}
                value={cfgForm.absentLessonsToFullDay}
                onChange={(e) =>
                  setCfgForm((p) => ({ ...p, absentLessonsToFullDay: e.target.value }))
                }
                className="w-full px-3.5 py-2.5 text-sm font-bold rounded-lg border border-slate-300 tabular-nums"
              />
              <p className="text-[11px] text-slate-500 mt-1">
                مثال: كل 4 دروس غياب متفرقة أو في يوم واحد تُحتسب يوماً غياباً كاملاً.
              </p>
            </div>

            <div className="sm:col-span-2 p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-950 text-xs sm:text-sm font-bold space-y-1">
              <p>عتبات الإنذارات للغياب مثبتة رسمياً بشكل دائم ولا يمكن تغييرها:</p>
              <ul className="list-disc list-inside text-xs space-y-0.5 text-amber-950">
                <li>الإنذار الأول: <strong>7 أيام</strong> غياب فعلي</li>
                <li>الإنذار الثاني: <strong>14 يوماً</strong> غياب فعلي</li>
                <li>الإنذار الثالث النهائي: <strong>21 يوماً</strong> غياب فعلي</li>
              </ul>
            </div>
          </div>

          <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 text-xs sm:text-sm text-slate-700 leading-relaxed">
            <strong className="text-[#0B1F3A]">معاينة تطبيق الضابط الحالي:</strong>
            <br />
            • إذا غاب الطالب <strong>{cfgForm.absentLessonsToFullDay || 4}</strong> دروس من أصل{' '}
            <strong>{cfgForm.lessonsPerDay || 6}</strong> دروس، يُحسب له{' '}
            <strong>يوم غياب كامل (1 يوم)</strong>.<br />
            • إذا غاب درسين اليوم ودرسين في يوم آخر (ومجموعها{' '}
            <strong>{cfgForm.absentLessonsToFullDay || 4}</strong> دروس)، تتجمع تلقائياً لتُحسب{' '}
            <strong>يوم غياب واحد</strong>.<br />
            • الإجازات المرضية أو الرسمية لا تدخلใน الحساب مطلقاً، ولكنها تظهر للطالب وللإدارة.<br />
            • يظهر تنبيه الإنذار الأولي عند بلوغ <strong>7</strong> أيام، والإنذار الثاني عند <strong>14</strong> يوماً، والإنذار الثالث النهائي عند <strong>21</strong> يوماً.
          </div>

          {canConfigure && (
            <button
              type="button"
              disabled={savingConfig}
              onClick={() => void handleSaveConfig()}
              className="min-h-[44px] inline-flex items-center gap-2 px-5 py-2.5 bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white text-sm font-bold rounded-lg cursor-pointer disabled:opacity-60"
            >
              <Save className="w-4 h-4 text-[#C59B27]" />
              <span>{savingConfig ? 'جاري الحفظ...' : 'حفظ ضوابط الغياب والإنذارات'}</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
}
