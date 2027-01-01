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
  resolveStrictAttendanceScope,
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
  buildAttendanceDailyCacheKey,
  buildAttendanceDirectCacheKey,
  buildAttendanceSummaryCacheKey,
  loadOfflineScopedData,
  saveOfflineScopedData,
} from '../../lib/offlineCache.ts';
import { saveWithOfflineFallback } from '../../lib/offlineSync.ts';
import {
  buildLocalDraftKey,
  clearLocalDraftEntries,
  clearLocalDraftKey,
  diffModifiedDailyAttendanceRows,
  diffModifiedDirectAttendanceRows,
  flushLocalDraftSnapshot,
  readLocalDraftMap,
  rehydrateLocalDraftMapFromIndexedDB,
  writeLocalDraftEntry,
  type StoredDraftRecord,
} from '../../lib/silentLocalDrafts.ts';
import { useUnsavedDraftProtection } from '../../lib/useUnsavedDraftProtection.ts';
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
import { UnifiedSubTabs } from '../ui/UnifiedSubTabs.tsx';
import { PendingDraftBanner } from './PendingDraftBanner.tsx';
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

  // Shared strict scope filters (always a single concrete class + section — no "all" mode)
  const initialScope = resolveStrictAttendanceScope(classes, sections, '', '');
  const [classId, setClassId] = useState<string>(initialScope.classId);
  const [sectionId, setSectionId] = useState<string>(initialScope.sectionId);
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
  const [dailyRestoredDraft, setDailyRestoredDraft] = useState(false);
  const [directRestoredDraft, setDirectRestoredDraft] = useState(false);

  const dailySavedSnapshotRef = useRef<
    Record<
      number,
      {
        notes: string;
        lessons: Array<{ lessonNumber: number; status: AttendanceLessonStatus; reason: string }>;
      }
    >
  >({});
  const directSavedSnapshotRef = useRef<
    Record<
      number,
      {
        studentId: number;
        fullAbsentDays: number;
        absentLessons: number;
        leaveDays: number;
        notes: string;
      }
    >
  >({});
  const dailyReqRef = useRef('');
  const directReqRef = useRef('');
  const dailyRowsRef = useRef<DailyRowState[]>([]);
  const directRowsRef = useRef<DirectRowState[]>([]);

  useEffect(() => {
    dailyRowsRef.current = dailyRows;
  }, [dailyRows]);
  useEffect(() => {
    directRowsRef.current = directRows;
  }, [directRows]);

  const availableSections = useMemo(
    () => sections.filter((s) => Boolean(classId) && String(s.classId) === classId),
    [sections, classId]
  );

  const hasValidScope = useMemo(
    () =>
      Boolean(
        classId &&
          sectionId &&
          sectionId !== 'all' &&
          availableSections.some((s) => String(s.id) === sectionId)
      ),
    [classId, sectionId, availableSections]
  );

  const dailyDraftKey = useMemo(
    () =>
      hasValidScope && selectedDate
        ? buildLocalDraftKey({
            kind: 'attendance_daily',
            owner: 'admin',
            yearId: selectedYearId,
            classId,
            sectionId,
            extra: selectedDate,
          })
        : '',
    [hasValidScope, selectedYearId, classId, sectionId, selectedDate]
  );
  const directDraftKey = useMemo(
    () =>
      hasValidScope
        ? buildLocalDraftKey({
            kind: 'attendance_direct',
            owner: 'admin',
            yearId: selectedYearId,
            classId,
            sectionId,
          })
        : '',
    [hasValidScope, selectedYearId, classId, sectionId]
  );
  const dailyDraftKeyRef = useRef(dailyDraftKey);
  const directDraftKeyRef = useRef(directDraftKey);
  useEffect(() => {
    dailyDraftKeyRef.current = dailyDraftKey;
  }, [dailyDraftKey]);
  useEffect(() => {
    directDraftKeyRef.current = directDraftKey;
  }, [directDraftKey]);

  const dailyModifiedRows = useMemo(
    () => diffModifiedDailyAttendanceRows(dailyRows, dailySavedSnapshotRef.current),
    [dailyRows]
  );
  const directModifiedRows = useMemo(
    () => diffModifiedDirectAttendanceRows(directRows, directSavedSnapshotRef.current),
    [directRows]
  );
  const dailyPendingCount = dailyModifiedRows.length;
  const directPendingCount = directModifiedRows.length;

  useEffect(() => {
    setDailyDirty(dailyPendingCount > 0);
  }, [dailyPendingCount]);
  useEffect(() => {
    setDirectDirty(directPendingCount > 0);
  }, [directPendingCount]);

  useEffect(() => {
    const next = resolveStrictAttendanceScope(classes, sections, classId, sectionId);
    if (next.classId !== classId) setClassId(next.classId);
    if (next.sectionId !== sectionId) setSectionId(next.sectionId);
  }, [classes, sections, classId, sectionId]);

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
    if (!hasValidScope) {
      setDailyRows([]);
      dailySavedSnapshotRef.current = {};
      setDailyRestoredDraft(false);
      setDailyDirty(false);
      setLoadingDaily(false);
      return;
    }
    const reqKey = `${selectedYearId ?? 'curr'}_${selectedDate}_${classId}_${sectionId}_${Date.now()}`;
    dailyReqRef.current = reqKey;
    setLoadingDaily(true);

    type DailyDraftPayload = {
      notes: string;
      lessons: Array<{ lessonNumber: number; status: AttendanceLessonStatus; reason: string }>;
    };

    const mergeDailyDrafts = (
      baseRows: DailyRowState[],
      draftMap: Record<string, StoredDraftRecord<DailyDraftPayload>>
    ): { merged: DailyRowState[]; restoredCount: number } => {
      let restoredCount = 0;
      const merged = baseRows.map((row) => {
        const rec = draftMap[String(row.studentId)]?.value;
        if (!rec) return row;
        const candidate: DailyRowState = {
          ...row,
          notes: String(rec.notes ?? row.notes),
          lessons: Array.isArray(rec.lessons)
            ? row.lessons.map((l) => {
                const dLesson = rec.lessons.find((dl) => dl.lessonNumber === l.lessonNumber);
                return dLesson
                  ? {
                      lessonNumber: l.lessonNumber,
                      status: dLesson.status,
                      reason: String(dLesson.reason ?? ''),
                    }
                  : l;
              })
            : row.lessons,
        };
        if (diffModifiedDailyAttendanceRows([candidate], dailySavedSnapshotRef.current).length === 0) {
          return row;
        }
        restoredCount += 1;
        return candidate;
      });
      return { merged, restoredCount };
    };

    const buildDailySnapshot = (rows: DailyRowState[]) => {
      const snap: Record<number, DailyDraftPayload> = {};
      for (const r of rows) {
        snap[r.studentId] = {
          notes: r.notes || '',
          lessons: (r.lessons || []).map((l) => ({
            lessonNumber: l.lessonNumber,
            status: l.status,
            reason: l.reason || '',
          })),
        };
      }
      dailySavedSnapshotRef.current = snap;
    };

    const cacheKey = buildAttendanceDailyCacheKey({
      yearId: selectedYearId,
      date: selectedDate,
      classId,
      sectionId,
    });
    const targetDraftKey = buildLocalDraftKey({
      kind: 'attendance_daily',
      owner: 'admin',
      yearId: selectedYearId,
      classId,
      sectionId,
      extra: selectedDate,
    });

    const cached = loadOfflineScopedData<{ config: AttendanceConfig; rows: DailyRowState[] }>(cacheKey);
    if (cached && Array.isArray(cached.rows)) {
      const cachedNormalized = cached.rows
        .filter((r) => String(r.classId) === classId && String(r.sectionId) === sectionId)
        .map((r) => ({
          ...r,
          cumulative: r.cumulative || DEFAULT_CUMULATIVE,
        }));
      buildDailySnapshot(cachedNormalized);
      const lsDrafts = readLocalDraftMap<DailyDraftPayload>(targetDraftKey);
      const { merged, restoredCount } = mergeDailyDrafts(cachedNormalized, lsDrafts);
      setConfig(cached.config);
      setDailyRows(merged);
      setDailyRestoredDraft(restoredCount > 0);
    }

    try {
      const params = new URLSearchParams();
      if (selectedYearId) params.set('yearId', String(selectedYearId));
      params.set('date', selectedDate);
      params.set('classId', classId);
      params.set('sectionId', sectionId);
      const data = await apiFetch<{
        date: string;
        config: AttendanceConfig;
        rows: DailyRowState[];
      }>(`/api/admin/attendance/daily?${params.toString()}`);
      if (dailyReqRef.current !== reqKey) return;
      setConfig(data.config);
      const normalized = (data.rows || [])
        .filter((r) => String(r.classId) === classId && String(r.sectionId) === sectionId)
        .map((r) => ({
          ...r,
          cumulative: r.cumulative || DEFAULT_CUMULATIVE,
          lessons: (r.lessons || []).map((l) => ({
            lessonNumber: l.lessonNumber,
            status: l.status,
            reason: l.reason || '',
          })),
        }));
      buildDailySnapshot(normalized);
      saveOfflineScopedData(cacheKey, { config: data.config, rows: normalized });

      const lsDrafts = readLocalDraftMap<DailyDraftPayload>(targetDraftKey);
      const { merged, restoredCount } = mergeDailyDrafts(normalized, lsDrafts);
      setDailyRows(merged);
      setDailyRestoredDraft(restoredCount > 0);

      void rehydrateLocalDraftMapFromIndexedDB<DailyDraftPayload>(targetDraftKey).then((idbDrafts) => {
        if (dailyReqRef.current !== reqKey || Object.keys(idbDrafts).length === 0) return;
        const { merged: idbMerged, restoredCount: idbRestored } = mergeDailyDrafts(
          normalized,
          idbDrafts
        );
        if (idbRestored > 0) {
          setDailyRows((curr) =>
            curr.map((row) => {
              const idbRow = idbMerged.find((m) => m.studentId === row.studentId);
              if (!idbRow) return row;
              const isCurrModified =
                diffModifiedDailyAttendanceRows([row], dailySavedSnapshotRef.current).length > 0;
              return isCurrModified ? row : idbRow;
            })
          );
          setDailyRestoredDraft(true);
        }
      });
    } catch (err: any) {
      if (!cached) {
        setFeedback({ type: 'error', message: err?.message || 'تعذر تحميل سجل الغياب اليومي.' });
      }
    } finally {
      if (dailyReqRef.current === reqKey) {
        setLoadingDaily(false);
      }
    }
  }, [hasValidScope, selectedYearId, selectedDate, classId, sectionId]);

  const loadSummary = useCallback(async () => {
    if (!hasValidScope) {
      setSummaries([]);
      setSummaryStats({
        totalStudents: 0,
        studentsWithAbsence: 0,
        warning1Count: 0,
        warning2Count: 0,
        warning3Count: 0,
        warnedTotalCount: 0,
        totalLeavesStudents: 0,
        draftCount: 0,
      });
      setLoadingSummary(false);
      return;
    }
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
      setSummaries(
        (cached.summaries || []).filter(
          (s) => String(s.classId) === classId && String(s.sectionId) === sectionId
        )
      );
      setSummaryStats(cached.stats);
    }

    try {
      const params = new URLSearchParams();
      if (selectedYearId) params.set('yearId', String(selectedYearId));
      params.set('classId', classId);
      params.set('sectionId', sectionId);
      if (warningFilter && warningFilter !== 'all') params.set('warningFilter', warningFilter);
      if (search.trim()) params.set('search', search.trim());

      const data = await apiFetch<{
        config: AttendanceConfig;
        summaries: StudentAttendanceSummary[];
        stats: typeof summaryStats;
      }>(`/api/admin/attendance/summary?${params.toString()}`);
      const scopedSummaries = (data.summaries || []).filter(
        (s) => String(s.classId) === classId && String(s.sectionId) === sectionId
      );
      setConfig(data.config);
      setSummaries(scopedSummaries);
      setSummaryStats(data.stats);
      if (!search.trim()) {
        saveOfflineScopedData(cacheKey, { ...data, summaries: scopedSummaries });
      }
    } catch (err: any) {
      if (!cached) {
        setFeedback({ type: 'error', message: err?.message || 'تعذر تحميل خلاصة الغيابات.' });
      }
    } finally {
      setLoadingSummary(false);
    }
  }, [hasValidScope, selectedYearId, classId, sectionId, warningFilter, search]);

  const loadDirect = useCallback(async () => {
    if (!hasValidScope) {
      setDirectRows([]);
      directSavedSnapshotRef.current = {};
      setDirectRawDrafts({});
      setDirectRestoredDraft(false);
      setDirectDirty(false);
      setLoadingDirect(false);
      return;
    }
    const reqKey = `${selectedYearId ?? 'curr'}_${classId}_${sectionId}_${Date.now()}`;
    directReqRef.current = reqKey;
    setLoadingDirect(true);

    type DirectDraftPayload = {
      fullAbsentDays: number;
      absentLessons: number;
      leaveDays: number;
      notes: string;
    };

    const mergeDirectDrafts = (
      baseRows: DirectRowState[],
      draftMap: Record<string, StoredDraftRecord<DirectDraftPayload>>
    ): { merged: DirectRowState[]; restoredCount: number } => {
      let restoredCount = 0;
      const merged = baseRows.map((row) => {
        const rec = draftMap[String(row.studentId)]?.value;
        if (!rec) return row;
        const candidate: DirectRowState = {
          ...row,
          fullAbsentDays: Number(rec.fullAbsentDays ?? row.fullAbsentDays),
          absentLessons: Number(rec.absentLessons ?? row.absentLessons),
          leaveDays: Number(rec.leaveDays ?? row.leaveDays),
          notes: String(rec.notes ?? row.notes),
        };
        if (diffModifiedDirectAttendanceRows([candidate], directSavedSnapshotRef.current).length === 0) {
          return row;
        }
        restoredCount += 1;
        return candidate;
      });
      return { merged, restoredCount };
    };

    const buildDirectSnapshot = (rows: DirectRowState[]) => {
      const snap: Record<
        number,
        {
          studentId: number;
          fullAbsentDays: number;
          absentLessons: number;
          leaveDays: number;
          notes: string;
        }
      > = {};
      for (const r of rows) {
        snap[r.studentId] = {
          studentId: r.studentId,
          fullAbsentDays: r.fullAbsentDays || 0,
          absentLessons: r.absentLessons || 0,
          leaveDays: r.leaveDays || 0,
          notes: r.notes || '',
        };
      }
      directSavedSnapshotRef.current = snap;
    };

    const cacheKey = buildAttendanceDirectCacheKey({
      yearId: selectedYearId,
      classId,
      sectionId,
    });
    const targetDraftKey = buildLocalDraftKey({
      kind: 'attendance_direct',
      owner: 'admin',
      yearId: selectedYearId,
      classId,
      sectionId,
    });

    const cached = loadOfflineScopedData<{
      config: AttendanceConfig;
      rows: DirectRowState[];
    }>(cacheKey);
    if (cached) {
      const cachedRows = (cached.rows || []).filter(
        (r) => String(r.classId) === classId && String(r.sectionId) === sectionId
      );
      buildDirectSnapshot(cachedRows);
      const lsDrafts = readLocalDraftMap<DirectDraftPayload>(targetDraftKey);
      const { merged, restoredCount } = mergeDirectDrafts(cachedRows, lsDrafts);
      setConfig(cached.config);
      setDirectRows(merged);
      setDirectRestoredDraft(restoredCount > 0);
    }

    try {
      const params = new URLSearchParams();
      if (selectedYearId) params.set('yearId', String(selectedYearId));
      params.set('classId', classId);
      params.set('sectionId', sectionId);
      const data = await apiFetch<{
        config: AttendanceConfig;
        rows: DirectRowState[];
      }>(`/api/admin/attendance/direct?${params.toString()}`);
      if (directReqRef.current !== reqKey) return;
      const scopedRows = (data.rows || []).filter(
        (r) => String(r.classId) === classId && String(r.sectionId) === sectionId
      );
      setConfig(data.config);
      buildDirectSnapshot(scopedRows);
      saveOfflineScopedData(cacheKey, { config: data.config, rows: scopedRows });
      setDirectRawDrafts({});

      const lsDrafts = readLocalDraftMap<DirectDraftPayload>(targetDraftKey);
      const { merged, restoredCount } = mergeDirectDrafts(scopedRows, lsDrafts);
      setDirectRows(merged);
      setDirectRestoredDraft(restoredCount > 0);

      void rehydrateLocalDraftMapFromIndexedDB<DirectDraftPayload>(targetDraftKey).then((idbDrafts) => {
        if (directReqRef.current !== reqKey || Object.keys(idbDrafts).length === 0) return;
        const { merged: idbMerged, restoredCount: idbRestored } = mergeDirectDrafts(
          scopedRows,
          idbDrafts
        );
        if (idbRestored > 0) {
          setDirectRows((curr) =>
            curr.map((row) => {
              const idbRow = idbMerged.find((m) => m.studentId === row.studentId);
              if (!idbRow) return row;
              const isCurrModified =
                diffModifiedDirectAttendanceRows([row], directSavedSnapshotRef.current).length > 0;
              return isCurrModified ? row : idbRow;
            })
          );
          setDirectRestoredDraft(true);
        }
      });
    } catch (err: any) {
      if (!cached) {
        setFeedback({ type: 'error', message: err?.message || 'تعذر تحميل سجل الرفع المباشر.' });
      }
    } finally {
      if (directReqRef.current === reqKey) {
        setLoadingDirect(false);
      }
    }
  }, [hasValidScope, selectedYearId, classId, sectionId]);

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
    if (!hasValidScope) return [];
    const q = search.trim();
    const scoped = dailyRows.filter(
      (r) => String(r.classId) === classId && String(r.sectionId) === sectionId
    );
    if (!q) return scoped;
    return scoped.filter((r) => r.fullName.includes(q) || r.inquiryCode.includes(q));
  }, [hasValidScope, dailyRows, classId, sectionId, search]);

  const filteredDirectRows = useMemo(() => {
    if (!hasValidScope) return [];
    const q = search.trim();
    const scoped = directRows.filter(
      (r) => String(r.classId) === classId && String(r.sectionId) === sectionId
    );
    if (!q) return scoped;
    return scoped.filter((r) => r.fullName.includes(q) || r.inquiryCode.includes(q));
  }, [hasValidScope, directRows, classId, sectionId, search]);

  const syncDailyRowDraft = (nextRow: DailyRowState) => {
    const key = dailyDraftKeyRef.current;
    if (!key) return;
    if (diffModifiedDailyAttendanceRows([nextRow], dailySavedSnapshotRef.current).length === 0) {
      clearLocalDraftEntries(key, [nextRow.studentId]);
    } else {
      writeLocalDraftEntry(key, nextRow.studentId, {
        notes: nextRow.notes,
        lessons: nextRow.lessons,
      });
    }
  };

  // Daily row lesson interactions (pure local state + IndexedDB/localStorage draft — zero Firestore writes)
  const cycleLessonStatus = (studentId: number, lessonNumber: number) => {
    if (!canEdit) return;
    setDailyRows((prev) =>
      prev.map((row) => {
        if (row.studentId !== studentId) return row;
        const nextRow: DailyRowState = {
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
        syncDailyRowDraft(nextRow);
        return nextRow;
      })
    );
  };

  const applyRowBulkStatus = (
    studentId: number,
    targetStatus: AttendanceLessonStatus,
    forcedReason?: string
  ) => {
    if (!canEdit) return;
    setDailyRows((prev) =>
      prev.map((row) => {
        if (row.studentId !== studentId) return row;
        const nextRow: DailyRowState = {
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
        syncDailyRowDraft(nextRow);
        return nextRow;
      })
    );
  };

  const updateRowReasonAndNotes = (
    studentId: number,
    patch: { primaryReason?: string; notes?: string }
  ) => {
    setDailyRows((prev) =>
      prev.map((row) => {
        if (row.studentId !== studentId) return row;
        const nextRow: DailyRowState = {
          ...row,
          notes: patch.notes !== undefined ? patch.notes : row.notes,
          lessons:
            patch.primaryReason !== undefined
              ? row.lessons.map((l) =>
                  l.status === 'present' ? l : { ...l, reason: patch.primaryReason ?? '' }
                )
              : row.lessons,
        };
        syncDailyRowDraft(nextRow);
        return nextRow;
      })
    );
  };

  const handleDiscardDailyDraft = () => {
    if (dailyDraftKeyRef.current) {
      clearLocalDraftKey(dailyDraftKeyRef.current);
    }
    setDailyRows((prev) =>
      prev.map((row) => {
        const snap = dailySavedSnapshotRef.current[row.studentId];
        if (!snap) return row;
        return {
          ...row,
          notes: snap.notes,
          lessons: snap.lessons.map((l) => ({ ...l })),
        };
      })
    );
    setDailyRestoredDraft(false);
    setFeedback({
      type: 'success',
      message: 'تم تجاهل مسودة الغياب اليومي واستعادة آخر نسخة محفوظة.',
    });
  };

  const handleSaveDaily = async (publishNow: boolean): Promise<boolean> => {
    setFeedback(null);
    const modifiedRows = diffModifiedDailyAttendanceRows(dailyRows, dailySavedSnapshotRef.current);
    const modifiedIds = new Set(modifiedRows.map((r) => r.studentId));
    const entriesToSend = publishNow
      ? dailyRows.filter(
          (r) =>
            modifiedIds.has(r.studentId) ||
            r.publishStatus === 'draft' ||
            r.publishStatus === 'mixed'
        )
      : modifiedRows;

    if (entriesToSend.length === 0) {
      setFeedback({
        type: 'success',
        message: publishNow
          ? 'جميع السجلات المسجلة لهذا اليوم محفوظة ومنشورة بالفعل.'
          : 'لا توجد تعديلات جديدة في الغياب اليومي للحفظ.',
      });
      return true;
    }

    setSavingDaily(true);
    saveOfflineScopedData(
      buildAttendanceDailyCacheKey({
        yearId: selectedYearId,
        date: selectedDate,
        classId,
        sectionId,
      }),
      { config, rows: dailyRows }
    );
    try {
      const payload = {
        ...(selectedYearId ? { yearId: selectedYearId } : {}),
        date: selectedDate,
        publishNow,
        entries: entriesToSend.map((r) => ({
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

      if (result.queued) {
        setFeedback({
          type: 'success',
          message: `تم حفظ ${entriesToSend.length} سجل ليوم ${getArabicDayName(selectedDate)} (${selectedDate}) محلياً فقط (دون اتصال) — ستُحدّث العدادات بعد المزامنة مع قاعدة البيانات.`,
        });
        return false;
      }

      const res = result.response!;
      if (dailyDraftKeyRef.current) {
        clearLocalDraftKey(dailyDraftKeyRef.current);
      }
      setDailyRestoredDraft(false);
      setDailyDirty(false);
      setFeedback({
        type: 'success',
        message: publishNow
          ? `تم حفظ ونشر ${entriesToSend.length} سجل ليوم ${getArabicDayName(selectedDate)} (${selectedDate}) للطلبة بنجاح (${res.updatedExceptions} حصة غياب/إجازة).`
          : `تم حفظ ${entriesToSend.length} سجل ليوم ${getArabicDayName(selectedDate)} (${selectedDate}) كمسودة دون نشر (${res.updatedExceptions} حصة غياب/إجازة).`,
      });
      void loadDaily();
      onChanged();
      return true;
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'تعذر حفظ سجل الغياب اليومي.' });
      return false;
    } finally {
      setSavingDaily(false);
    }
  };

  // Excel template & import handlers
  const handleDownloadTemplate = async () => {
    if (!hasValidScope) {
      setFeedback({ type: 'error', message: 'يرجى اختيار الصف الدراسي والشعبة أولاً.' });
      return;
    }
    setFeedback(null);
    try {
      const params = new URLSearchParams();
      if (selectedYearId) params.set('yearId', String(selectedYearId));
      params.set('date', selectedDate);
      params.set('classId', classId);
      params.set('sectionId', sectionId);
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

  const syncDirectRowDraft = (nextRow: DirectRowState) => {
    const key = directDraftKeyRef.current;
    if (!key) return;
    if (diffModifiedDirectAttendanceRows([nextRow], directSavedSnapshotRef.current).length === 0) {
      clearLocalDraftEntries(key, [nextRow.studentId]);
    } else {
      writeLocalDraftEntry(key, nextRow.studentId, {
        fullAbsentDays: nextRow.fullAbsentDays,
        absentLessons: nextRow.absentLessons,
        leaveDays: nextRow.leaveDays,
        notes: nextRow.notes,
      });
    }
  };

  // Direct Days & Lessons Handlers (pure local state + IndexedDB/localStorage draft)
  const updateDirectField = (
    studentId: number,
    patch: Partial<Pick<DirectRowState, 'fullAbsentDays' | 'absentLessons' | 'leaveDays' | 'notes'>>
  ) => {
    setDirectRows((prev) =>
      prev.map((r) => {
        if (r.studentId !== studentId) return r;
        const nextRow = { ...r, ...patch };
        syncDirectRowDraft(nextRow);
        return nextRow;
      })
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

  const handleDiscardDirectDraft = () => {
    if (directDraftKeyRef.current) {
      clearLocalDraftKey(directDraftKeyRef.current);
    }
    setDirectRows((prev) =>
      prev.map((r) => {
        const snap = directSavedSnapshotRef.current[r.studentId];
        if (!snap) return r;
        return {
          ...r,
          fullAbsentDays: snap.fullAbsentDays,
          absentLessons: snap.absentLessons,
          leaveDays: snap.leaveDays,
          notes: snap.notes,
        };
      })
    );
    setDirectRawDrafts({});
    setDirectRestoredDraft(false);
    setFeedback({
      type: 'success',
      message: 'تم تجاهل مسودة الغياب المباشر واستعادة آخر نسخة محفوظة.',
    });
  };

  const handleSaveDirect = async (publishNow: boolean): Promise<boolean> => {
    setFeedback(null);
    const modifiedRows = diffModifiedDirectAttendanceRows(
      directRows,
      directSavedSnapshotRef.current
    );
    const modifiedIds = new Set(modifiedRows.map((r) => r.studentId));
    const entriesToSend = publishNow
      ? directRows.filter((r) => modifiedIds.has(r.studentId) || r.publishStatus === 'draft')
      : modifiedRows;

    if (entriesToSend.length === 0) {
      setFeedback({
        type: 'success',
        message: publishNow
          ? 'جميع أرصدة الغياب المباشر محفوظة ومنشورة بالفعل.'
          : 'لا توجد تعديلات جديدة في الرصيد المباشر للحفظ.',
      });
      return true;
    }

    setSavingDirect(true);
    saveOfflineScopedData(
      buildAttendanceDirectCacheKey({
        yearId: selectedYearId,
        classId,
        sectionId,
      }),
      { config, rows: directRows }
    );
    try {
      const payload = {
        ...(selectedYearId ? { yearId: selectedYearId } : {}),
        publishNow,
        entries: entriesToSend.map((r) => ({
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

      if (result.queued) {
        setFeedback({
          type: 'success',
          message: `تم حفظ الرصيد المباشر (${entriesToSend.length} طالب) محلياً فقط (دون اتصال) — ستُحدّث العدادات بعد المزامنة مع قاعدة البيانات.`,
        });
        return false;
      }

      const res = result.response!;
      if (directDraftKeyRef.current) {
        clearLocalDraftKey(directDraftKeyRef.current);
      }
      setDirectRestoredDraft(false);
      setDirectDirty(false);
      setDirectRawDrafts({});
      setFeedback({
        type: 'success',
        message: publishNow
          ? `تم حفظ ونشر الرصيد المباشر للطلبة بنجاح (${res.upsertedCount} طالب مضاف/محدث، ${res.clearedCount} مسحوب).`
          : `تم حفظ الرصيد المباشر كمسودة دون نشر (${res.upsertedCount} طالب مضاف/محدث، ${res.clearedCount} مسحوب).`,
      });
      void loadDirect();
      void loadSummary();
      onChanged();
      return true;
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'تعذر حفظ الرصيد المباشر.' });
      return false;
    } finally {
      setSavingDirect(false);
    }
  };

  // Protect unsaved daily/direct attendance drafts strictly in local storage + IndexedDB (zero Firestore writes!)
  useUnsavedDraftProtection({
    hasPendingDrafts: canEdit && (dailyPendingCount > 0 || directPendingCount > 0),
    onFlushLocalDraft: () => {
      if (dailyDraftKeyRef.current && dailyRowsRef.current.length > 0) {
        const modDaily = diffModifiedDailyAttendanceRows(
          dailyRowsRef.current,
          dailySavedSnapshotRef.current
        );
        if (modDaily.length > 0) {
          const snap: Record<
            string,
            {
              notes: string;
              lessons: Array<{ lessonNumber: number; status: AttendanceLessonStatus; reason: string }>;
            }
          > = {};
          for (const r of modDaily) {
            snap[String(r.studentId)] = { notes: r.notes, lessons: r.lessons };
          }
          flushLocalDraftSnapshot(dailyDraftKeyRef.current, snap);
        }
      }
      if (directDraftKeyRef.current && directRowsRef.current.length > 0) {
        const modDirect = diffModifiedDirectAttendanceRows(
          directRowsRef.current,
          directSavedSnapshotRef.current
        );
        if (modDirect.length > 0) {
          const snap: Record<
            string,
            { fullAbsentDays: number; absentLessons: number; leaveDays: number; notes: string }
          > = {};
          for (const r of modDirect) {
            snap[String(r.studentId)] = {
              fullAbsentDays: r.fullAbsentDays,
              absentLessons: r.absentLessons,
              leaveDays: r.leaveDays,
              notes: r.notes,
            };
          }
          flushLocalDraftSnapshot(directDraftKeyRef.current, snap);
        }
      }
    },
  });

  const handleDownloadDirectTemplate = async () => {
    if (!hasValidScope) {
      setFeedback({ type: 'error', message: 'يرجى اختيار الصف الدراسي والشعبة أولاً.' });
      return;
    }
    setFeedback(null);
    try {
      const params = new URLSearchParams();
      if (selectedYearId) params.set('yearId', String(selectedYearId));
      params.set('classId', classId);
      params.set('sectionId', sectionId);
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
    if (!hasValidScope) {
      setFeedback({ type: 'error', message: 'يرجى اختيار الصف الدراسي والشعبة أولاً.' });
      return;
    }
    setFeedback(null);
    // Publish = Save any pending daily/direct attendance edits AND publish together in ONE step!
    if (opts.publishStatus === 'published' && canEdit) {
      if (dailyPendingCount > 0) {
        const dailyOk = await handleSaveDaily(true);
        if (!dailyOk) return;
      }
      if (directPendingCount > 0) {
        const directOk = await handleSaveDirect(true);
        if (!directOk) return;
      }
    }
    setPublishingBusy(true);
    try {
      const res = await apiFetch<{ updatedCount: number; message?: string }>(
        '/api/admin/attendance/publish',
        {
          method: 'POST',
          body: JSON.stringify({
            ...(selectedYearId ? { yearId: selectedYearId } : {}),
            classId: Number(classId),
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
    const clsName = classId ? classes.find((c) => String(c.id) === classId)?.name || '' : '';
    const secName = sectionId
      ? availableSections.find((s) => String(s.id) === sectionId)?.name || ''
      : '';
    if (!clsName) return 'اختر الصف والشعبة';
    return secName ? `${clsName} (شعبة ${secName})` : clsName;
  }, [classId, sectionId, classes, availableSections]);

  const runRosterExport = async (kind: 'print' | 'pdf' | 'docx' | 'png' | 'xlsx') => {
    if (!hasValidScope) {
      setFeedback({ type: 'error', message: 'يرجى اختيار الصف الدراسي والشعبة أولاً.' });
      return;
    }
    setFeedback(null);
    if (kind === 'xlsx') {
      setExportingKind('xlsx');
      try {
        const params = new URLSearchParams();
        if (selectedYearId) params.set('yearId', String(selectedYearId));
        params.set('classId', classId);
        params.set('sectionId', sectionId);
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
    <div className="space-y-3">
      <UnifiedSubTabs
        ariaLabel="أقسام الغيابات"
        activeId={subTab}
        onChange={setSubTab}
        metaText={`النظام المعتمد: ${config.lessonsPerDay} دروس · كل ${config.absentLessonsToFullDay} دروس غياب = يوم · إنذار أول (${config.warning1Days}) / ثانٍ (${config.warning2Days}) / نهائي (${config.warning3Days})`}
        items={[
          { id: 'daily', label: 'التسجيل اليومي (6 دروس)', icon: CalendarDays },
          { id: 'direct', label: 'الرفع المباشر', icon: Layers },
          {
            id: 'summary',
            label: 'الخلاصة والإنذارات',
            icon: ClipboardList,
            badge: summaryStats.warnedTotalCount > 0 ? summaryStats.warnedTotalCount : undefined,
          },
          { id: 'settings', label: 'الضوابط والإعدادات', icon: Settings2 },
        ]}
      />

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
          <div className="w-full space-y-3 print:max-w-none print:space-y-0">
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
          <PendingDraftBanner
            pendingCount={dailyPendingCount}
            restoredFromStorage={dailyRestoredDraft}
            canPublish={canPublish}
            domain="attendance"
          />
          <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2 sm:gap-2.5 items-end">
              <div className="min-w-0">
                <label htmlFor="att-date" className="block text-[11px] font-bold text-slate-600 mb-1 truncate">
                  التاريخ ({dayName || 'اختر تاريخاً'})
                </label>
                <input
                  id="att-date"
                  type="date"
                  value={selectedDate}
                  onChange={(e) => setSelectedDate(e.target.value)}
                  className="w-full min-w-0 !h-9 !min-h-[36px] px-2 text-xs font-bold rounded-lg border border-slate-300 bg-white tabular-nums"
                />
              </div>

              <div className="min-w-0">
                <label htmlFor="att-class" className="block text-[11px] font-bold text-slate-600 mb-1 truncate">
                  الصف الدراسي
                </label>
                <select
                  id="att-class"
                  value={classId}
                  onChange={(e) => setClassId(e.target.value)}
                  disabled={classes.length === 0}
                  className="w-full min-w-0 !h-9 !min-h-[36px] px-2 !pl-6 text-xs font-bold rounded-lg border border-slate-300 bg-white cursor-pointer disabled:opacity-60 truncate"
                >
                  {classes.length === 0 ? (
                    <option value="">لا توجد صفوف</option>
                  ) : (
                    classes.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))
                  )}
                </select>
              </div>

              <div className="min-w-0">
                <label htmlFor="att-section" className="block text-[11px] font-bold text-slate-600 mb-1 truncate">
                  الشعبة
                </label>
                <select
                  id="att-section"
                  value={sectionId}
                  onChange={(e) => setSectionId(e.target.value)}
                  disabled={availableSections.length === 0}
                  className="w-full min-w-0 !h-9 !min-h-[36px] px-2 !pl-6 text-xs font-bold rounded-lg border border-slate-300 bg-white cursor-pointer disabled:opacity-60 truncate"
                >
                  {availableSections.length === 0 ? (
                    <option value="">لا توجد شعب لهذا الصف</option>
                  ) : (
                    availableSections.map((s) => (
                      <option key={s.id} value={s.id}>
                        شعبة {s.name}
                      </option>
                    ))
                  )}
                </select>
              </div>

              <div className="min-w-0">
                <label
                  htmlFor="att-quick-reason"
                  className="block text-[11px] font-bold text-slate-600 mb-1 truncate"
                >
                  السبب الافتراضي (اختياري)
                </label>
                <select
                  id="att-quick-reason"
                  value={quickReason}
                  onChange={(e) => setQuickReason(e.target.value)}
                  className="w-full min-w-0 !h-9 !min-h-[36px] px-2 !pl-6 text-xs font-bold rounded-lg border border-slate-300 bg-white cursor-pointer truncate"
                >
                  <option value="">بدون سبب محدد</option>
                  {ATTENDANCE_REASON_PRESETS.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
              </div>

              <div className="col-span-2 sm:col-span-2 lg:col-span-1 min-w-0">
                <label htmlFor="att-search" className="block text-[11px] font-bold text-slate-600 mb-1 truncate">
                  بحث بالاسم أو الهوية
                </label>
                <input
                  id="att-search"
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="ابحث عن طالب..."
                  className="w-full min-w-0 !h-9 !min-h-[36px] px-2.5 text-xs rounded-lg border border-slate-300 bg-white"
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
                    {dailyPendingCount} تعديل يومي غير محفوظ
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
                      <span>
                        {savingDaily
                          ? 'جاري الحفظ...'
                          : `حفظ الغيابات${dailyPendingCount > 0 ? ` (${dailyPendingCount})` : ''}`}
                      </span>
                    </button>
                    {canPublish && (
                      <button
                        type="button"
                        disabled={savingDaily || dailyRows.length === 0}
                        onClick={() => void handleSaveDaily(true)}
                        className="min-h-[42px] inline-flex items-center gap-1.5 px-3.5 py-2 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold rounded-lg transition-colors cursor-pointer disabled:opacity-50"
                      >
                        <Send className="w-3.5 h-3.5" />
                        <span>نشر للطلبة</span>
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
            ) : !hasValidScope ? (
              <div className="p-8 text-center text-sm font-semibold text-slate-600">
                يرجى اختيار الصف الدراسي والشعبة لعرض طلبة الاختيار.
              </div>
            ) : filteredDailyRows.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">
                لا يوجد طلبة في هذا الصف وهذه الشعبة.
              </div>
            ) : (
              <>
                {/* Mobile Compact Stacked Rows (student name opens record, compact buttons) */}
                <div className="md:hidden divide-y divide-slate-100" data-testid="attendance-daily-mobile">
                  {filteredDailyRows.map((row, idx) => (
                    <div
                      key={row.studentId}
                      className={`px-2.5 py-2 space-y-1.5 ${idx % 2 === 0 ? 'bg-white' : 'bg-slate-50/70'}`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <button
                          type="button"
                          data-testid={`open-student-attendance-mobile-${row.studentId}`}
                          onClick={() => void handleOpenStudentReport(row.studentId, row.inquiryCode)}
                          className="min-w-0 flex-1 text-right cursor-pointer group"
                          title="اضغط لعرض سجل الغياب الكامل للطالب"
                        >
                          <p className="font-bold text-[12.5px] text-[#0B1F3A] group-hover:text-[#1E4E8C] group-hover:underline m-0 leading-tight truncate">
                            <span className="text-slate-400 tabular-nums ml-1">{idx + 1}.</span>
                            {row.fullName}
                          </p>
                          <p className="text-[10px] text-slate-500 m-0 tabular-nums mt-0.5 truncate">
                            {row.className} ({row.sectionName})
                          </p>
                        </button>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <span className="text-[10px] font-extrabold text-[#0B1F3A] tabular-nums">
                            {formatAbsenceDurationArabic(
                              row.cumulative?.effectiveAbsentDays ?? 0,
                              row.cumulative?.remainingAbsentLessons ?? 0
                            )}
                          </span>
                          <span
                            className={`px-1.5 py-0.5 rounded text-[9.5px] font-bold ${
                              row.cumulative?.warningLevel === 'warning3'
                                ? 'bg-red-700 text-white'
                                : row.cumulative?.warningLevel === 'warning2'
                                  ? 'bg-orange-100 text-orange-950'
                                  : row.cumulative?.warningLevel === 'warning1'
                                    ? 'bg-amber-100 text-amber-900'
                                    : 'bg-slate-100 text-slate-600'
                            }`}
                          >
                            {row.cumulative?.warningLabel || 'سليم'}
                          </span>
                        </div>
                      </div>

                      {/* Compact lesson toggles + Full day & Leave buttons */}
                      <div className="flex items-center gap-1.5">
                        <div
                          className="grid gap-1 flex-1 min-w-0"
                          style={{
                            gridTemplateColumns: `repeat(${Math.max(1, row.lessons.length)}, minmax(0, 1fr))`,
                          }}
                        >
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
                                className={`h-[30px] rounded-md border flex flex-col items-center justify-center leading-none cursor-pointer transition-colors disabled:opacity-60 ${btnStyle}`}
                              >
                                <span className="text-[8px] opacity-80">د{l.lessonNumber}</span>
                                <span className="text-[11px] font-extrabold">{glyph}</span>
                              </button>
                            );
                          })}
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            disabled={!canEdit}
                            aria-label={`غياب يوم كامل للطالب ${row.fullName}`}
                            onClick={() => applyRowBulkStatus(row.studentId, 'absent')}
                            className="h-[30px] px-2 text-[10px] font-bold rounded-md bg-red-50 active:bg-red-600 text-red-800 active:text-white border border-red-200 cursor-pointer disabled:opacity-50 whitespace-nowrap"
                          >
                            يوم كامل
                          </button>
                          <button
                            type="button"
                            disabled={!canEdit}
                            aria-label={`تسجيل إجازة للطالب ${row.fullName}`}
                            onClick={() =>
                              applyRowBulkStatus(row.studentId, 'leave', 'إجازة مرضية')
                            }
                            className="h-[30px] px-2 text-[10px] font-bold rounded-md bg-sky-50 active:bg-sky-600 text-sky-900 active:text-white border border-sky-200 cursor-pointer disabled:opacity-50 whitespace-nowrap"
                          >
                            إجازة
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>

                {/* Desktop & Tablet Compact Table */}
                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full text-center text-xs border-collapse" data-testid="attendance-daily-table">
                    <thead className="bg-[#0B1F3A] text-white">
                      <tr>
                        <th className="py-2 px-1.5 w-9">ت</th>
                        <th className="py-2 px-2">اسم الطالب</th>
                        {lessonNumbers.map((lNum) => (
                          <th key={lNum} className="py-2 px-1 w-9">
                            د{lNum}
                          </th>
                        ))}
                        <th className="py-2 px-2">التراكمي والإنذار</th>
                        <th className="py-2 px-2 w-[136px]">تسجيل سريع</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredDailyRows.map((row, idx) => (
                        <tr
                          key={row.studentId}
                          className={`border-b border-slate-100 ${
                            idx % 2 === 0 ? 'bg-white' : 'bg-slate-50/70'
                          }`}
                        >
                          <td className="py-1 px-1 tabular-nums font-semibold text-slate-500 text-[11px]">
                            {idx + 1}
                          </td>
                          <td className="py-1 px-2 text-center">
                            <button
                              type="button"
                              data-testid={`open-student-attendance-btn-${row.studentId}`}
                              onClick={() =>
                                void handleOpenStudentReport(row.studentId, row.inquiryCode)
                              }
                              title="اضغط لعرض سجل الغياب الكامل للطالب"
                              aria-label={`عرض سجل الغياب للطالب ${row.fullName}`}
                              className="cursor-pointer group text-center inline-flex flex-col items-center"
                            >
                              <span className="font-bold text-[#0B1F3A] group-hover:text-[#1E4E8C] group-hover:underline leading-tight text-xs">
                                {row.fullName}
                              </span>
                              <span className="text-[10px] text-slate-500 tabular-nums leading-tight mt-0.5">
                                {row.className} ({row.sectionName})
                              </span>
                            </button>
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
                              <td key={l.lessonNumber} className="py-1 px-0.5">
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
                                  className={`w-7 h-7 rounded-md border font-extrabold text-[11px] cursor-pointer transition-colors disabled:opacity-60 ${btnStyle}`}
                                >
                                  {glyph}
                                </button>
                              </td>
                            );
                          })}
                          <td className="py-1 px-1.5 text-[10.5px]">
                            <span className="font-extrabold text-[#0B1F3A] tabular-nums ml-1">
                              {formatAbsenceDurationArabic(
                                row.cumulative?.effectiveAbsentDays ?? 0,
                                row.cumulative?.remainingAbsentLessons ?? 0
                              )}
                            </span>
                            <span
                              className={`inline-block px-1.5 py-0.5 rounded text-[9.5px] font-bold ${
                                row.cumulative?.warningLevel === 'warning3'
                                  ? 'bg-red-700 text-white'
                                  : row.cumulative?.warningLevel === 'warning2'
                                    ? 'bg-orange-100 text-orange-950'
                                    : row.cumulative?.warningLevel === 'warning1'
                                      ? 'bg-amber-100 text-amber-900'
                                      : 'bg-slate-100 text-slate-600'
                              }`}
                            >
                              {row.cumulative?.warningLabel || 'سليم'}
                            </span>
                          </td>
                          <td className="py-1 px-1">
                            <div className="inline-flex items-center justify-center gap-1">
                              <button
                                type="button"
                                disabled={!canEdit}
                                title="غياب يوم كامل (كل الدروس)"
                                aria-label={`غياب يوم كامل للطالب ${row.fullName}`}
                                onClick={() => applyRowBulkStatus(row.studentId, 'absent')}
                                className="h-7 px-2 text-[10.5px] font-bold rounded-md bg-red-50 hover:bg-red-600 text-red-800 hover:text-white border border-red-200 cursor-pointer transition-colors disabled:opacity-50 whitespace-nowrap"
                              >
                                يوم كامل
                              </button>
                              <button
                                type="button"
                                disabled={!canEdit}
                                title="إجازة رسمية أو مرضية"
                                aria-label={`تسجيل إجازة للطالب ${row.fullName}`}
                                onClick={() =>
                                  applyRowBulkStatus(row.studentId, 'leave', 'إجازة مرضية')
                                }
                                className="h-7 px-2 text-[10.5px] font-bold rounded-md bg-sky-50 hover:bg-sky-600 text-sky-900 hover:text-white border border-sky-200 cursor-pointer transition-colors disabled:opacity-50 whitespace-nowrap"
                              >
                                إجازة
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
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
          <PendingDraftBanner
            pendingCount={directPendingCount}
            restoredFromStorage={directRestoredDraft}
            canPublish={canPublish}
            domain="attendance"
          />
          <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 sm:gap-3 items-end">
              <div className="min-w-0">
                <label htmlFor="dir-class" className="block text-[11px] font-bold text-slate-600 mb-1 truncate">
                  الصف الدراسي
                </label>
                <select
                  id="dir-class"
                  value={classId}
                  onChange={(e) => setClassId(e.target.value)}
                  disabled={classes.length === 0}
                  className="w-full min-w-0 !h-9 !min-h-[36px] px-2 !pl-6 text-xs font-bold rounded-lg border border-slate-300 bg-white cursor-pointer disabled:opacity-60 truncate"
                >
                  {classes.length === 0 ? (
                    <option value="">لا توجد صفوف</option>
                  ) : (
                    classes.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))
                  )}
                </select>
              </div>
              <div className="min-w-0">
                <label htmlFor="dir-section" className="block text-[11px] font-bold text-slate-600 mb-1 truncate">
                  الشعبة
                </label>
                <select
                  id="dir-section"
                  value={sectionId}
                  onChange={(e) => setSectionId(e.target.value)}
                  disabled={availableSections.length === 0}
                  className="w-full min-w-0 !h-9 !min-h-[36px] px-2 !pl-6 text-xs font-bold rounded-lg border border-slate-300 bg-white cursor-pointer disabled:opacity-60 truncate"
                >
                  {availableSections.length === 0 ? (
                    <option value="">لا توجد شعب لهذا الصف</option>
                  ) : (
                    availableSections.map((s) => (
                      <option key={s.id} value={s.id}>
                        شعبة {s.name}
                      </option>
                    ))
                  )}
                </select>
              </div>
              <div className="col-span-2 sm:col-span-1 min-w-0">
                <label htmlFor="dir-search" className="block text-[11px] font-bold text-slate-600 mb-1 truncate">
                  بحث بالاسم أو الهوية
                </label>
                <input
                  id="dir-search"
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="ابحث عن طالب..."
                  className="w-full min-w-0 !h-9 !min-h-[36px] px-2.5 text-xs rounded-lg border border-slate-300 bg-white"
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
                    {directPendingCount} تعديل مباشر غير محفوظ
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
                      <span>
                        {savingDirect
                          ? 'جاري الحفظ...'
                          : `حفظ الغيابات${directPendingCount > 0 ? ` (${directPendingCount})` : ''}`}
                      </span>
                    </button>
                    {canPublish && (
                      <button
                        type="button"
                        disabled={savingDirect || directRows.length === 0}
                        onClick={() => void handleSaveDirect(true)}
                        className="min-h-[42px] inline-flex items-center gap-1.5 px-3.5 py-2 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold rounded-lg transition-colors cursor-pointer disabled:opacity-50"
                      >
                        <Send className="w-3.5 h-3.5" />
                        <span>نشر للطلبة</span>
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
            ) : !hasValidScope ? (
              <div className="p-8 text-center text-sm font-semibold text-slate-600">
                يرجى اختيار الصف الدراسي والشعبة لعرض طلبة الاختيار.
              </div>
            ) : filteredDirectRows.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">
                لا يوجد طلبة في هذا الصف وهذه الشعبة.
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
                          <td className="p-1.5 min-w-[82px]">
                            <input
                              type="text"
                              inputMode="numeric"
                              maxLength={4}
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
                              className="w-[74px] min-w-[74px] h-[34px] px-2 text-sm text-center font-extrabold rounded-lg border border-slate-300 bg-white text-[#0B1F3A] tabular-nums focus:border-[#1E4E8C] focus:outline-none"
                            />
                          </td>
                          <td className="p-1.5 min-w-[82px]">
                            <input
                              type="text"
                              inputMode="numeric"
                              maxLength={4}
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
                              className="w-[74px] min-w-[74px] h-[34px] px-2 text-sm text-center font-extrabold rounded-lg border border-slate-300 bg-white text-[#0B1F3A] tabular-nums focus:border-[#1E4E8C] focus:outline-none"
                            />
                          </td>
                          <td className="p-1.5 min-w-[82px]">
                            <input
                              type="text"
                              inputMode="numeric"
                              maxLength={4}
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
                              className="w-[74px] min-w-[74px] h-[34px] px-2 text-sm text-center font-extrabold rounded-lg border border-slate-300 bg-white text-sky-900 tabular-nums focus:border-[#1E4E8C] focus:outline-none"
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
                  disabled={classes.length === 0}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 bg-white cursor-pointer disabled:opacity-60"
                >
                  {classes.length === 0 ? (
                    <option value="">لا توجد صفوف</option>
                  ) : (
                    classes.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))
                  )}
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
                  disabled={availableSections.length === 0}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 bg-white cursor-pointer disabled:opacity-60"
                >
                  {availableSections.length === 0 ? (
                    <option value="">لا توجد شعب لهذا الصف</option>
                  ) : (
                    availableSections.map((s) => (
                      <option key={s.id} value={s.id}>
                        شعبة {s.name}
                      </option>
                    ))
                  )}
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
            ) : !hasValidScope ? (
              <div className="p-8 text-center text-sm font-semibold text-slate-600">
                يرجى اختيار الصف الدراسي والشعبة لعرض طلبة الاختيار.
              </div>
            ) : summaries.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">
                لا يوجد طلبة في هذا الصف وهذه الشعبة مطابقون للتصفية الحالية.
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
