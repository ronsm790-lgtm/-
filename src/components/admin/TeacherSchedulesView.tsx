import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  CalendarRange,
  Download,
  ImageDown,
  Printer,
  XCircle,
} from 'lucide-react';
import { UnifiedSubTabs } from '../ui/UnifiedSubTabs.tsx';
import { ResponsiveSheetFrame } from '../ui/ResponsiveSheetFrame.tsx';
import { ExamMaterialSheet } from '../ExamMaterialSheet.tsx';
import { OfficialSheetHeader, PrincipalSignature } from '../ReportCard.tsx';
import {
  exportElementsAsPdf,
  exportElementsAsPngFiles,
  printElementsAsImages,
} from '../../lib/exportImage.ts';
import {
  subscribeToExamScheduleConfigs,
  subscribeToWeeklyScheduleConfigs,
} from '../../lib/schedulesService.ts';
import {
  DAY_OF_WEEK_LABELS,
  filterExamScheduleForStudent,
  filterWeeklyScheduleForStudent,
  formatExamScheduleNotesCell,
  isTeacherAssignedSubjectForScope,
  resolveExamInstructions,
  resolveTeacherAssignedScopes,
  WEEKDAYS_SUNDAY_TO_THURSDAY,
} from '../../lib/scheduleRules.ts';
import type {
  AdminUser,
  ExamScheduleConfig,
  ExamScheduleEntry,
  SchoolClass,
  SchoolSettings,
  Section,
  Subject,
  WeeklyScheduleConfig,
  WeeklyScheduleEntry,
} from '../../types/school.ts';

interface TeacherSchedulesViewProps {
  currentAdmin: AdminUser;
  classes: SchoolClass[];
  sections: Section[];
  subjects: Subject[];
  selectedYearId?: number | null;
  settings: SchoolSettings;
  weeklySchedules: WeeklyScheduleEntry[];
  examSchedules: ExamScheduleEntry[];
}

export function TeacherSchedulesView({
  currentAdmin,
  classes,
  sections,
  subjects,
  selectedYearId = null,
  settings,
  weeklySchedules,
  examSchedules,
}: TeacherSchedulesViewProps) {
  const [subTab, setSubTab] = useState<'weekly' | 'exams'>('weekly');
  const [examViewMode, setExamViewMode] = useState<'timetable' | 'material'>('timetable');
  const [weeklyConfigs, setWeeklyConfigs] = useState<WeeklyScheduleConfig[]>([]);
  const [examConfigs, setExamConfigs] = useState<ExamScheduleConfig[]>([]);
  const [selectedScopeKey, setSelectedScopeKey] = useState<string>('');
  const [selectedExamTitle, setSelectedExamTitle] = useState<string>('');
  const [exportingType, setExportingType] = useState<'pdf' | 'png' | 'print' | null>(null);
  const printSheetRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const unsubWeekly = subscribeToWeeklyScheduleConfigs(setWeeklyConfigs);
    const unsubExam = subscribeToExamScheduleConfigs(setExamConfigs);
    return () => {
      unsubWeekly();
      unsubExam();
    };
  }, []);

  const assignedScopes = useMemo(
    () =>
      resolveTeacherAssignedScopes({
        assignments: currentAdmin.assignments,
        classes,
        sections,
        subjects,
      }),
    [classes, currentAdmin.assignments, sections, subjects]
  );

  useEffect(() => {
    if (assignedScopes.length === 0) {
      if (selectedScopeKey) setSelectedScopeKey('');
      return;
    }
    if (!selectedScopeKey || !assignedScopes.some((s) => s.key === selectedScopeKey)) {
      setSelectedScopeKey(assignedScopes[0].key);
    }
  }, [assignedScopes, selectedScopeKey]);

  const activeScope = useMemo(
    () => assignedScopes.find((s) => s.key === selectedScopeKey) ?? assignedScopes[0] ?? null,
    [assignedScopes, selectedScopeKey]
  );

  const effectiveYearId = selectedYearId ?? 1;

  const scopedWeekly = useMemo(() => {
    if (!activeScope) return [];
    if (activeScope.sectionId === 0) {
      return weeklySchedules.filter(
        (item) =>
          item.isPublished &&
          item.classId === activeScope.classId &&
          (selectedYearId === null || item.academicYearId === selectedYearId)
      );
    }
    return filterWeeklyScheduleForStudent(weeklySchedules, {
      classId: activeScope.classId,
      sectionId: activeScope.sectionId,
      academicYearId: selectedYearId,
    });
  }, [activeScope, selectedYearId, weeklySchedules]);

  const scopedExams = useMemo(() => {
    if (!activeScope) return [];
    if (activeScope.sectionId === 0) {
      return examSchedules.filter(
        (item) =>
          item.isPublished &&
          !item.isArchived &&
          item.classId === activeScope.classId &&
          (selectedYearId === null || item.academicYearId === selectedYearId)
      );
    }
    return filterExamScheduleForStudent(examSchedules, {
      classId: activeScope.classId,
      sectionId: activeScope.sectionId,
      academicYearId: selectedYearId,
    });
  }, [activeScope, examSchedules, selectedYearId]);

  const examTitleOptions = useMemo(
    () => Array.from(new Set(scopedExams.map((ex) => ex.examTitle).filter(Boolean))),
    [scopedExams]
  );

  useEffect(() => {
    if (examTitleOptions.length === 0) {
      if (selectedExamTitle) setSelectedExamTitle('');
      return;
    }
    if (!selectedExamTitle || !examTitleOptions.includes(selectedExamTitle)) {
      setSelectedExamTitle(examTitleOptions[0]);
    }
  }, [examTitleOptions, selectedExamTitle]);

  const activeExamTitle = selectedExamTitle || examTitleOptions[0] || '';

  const displayedExams = useMemo(
    () =>
      activeExamTitle
        ? scopedExams.filter((ex) => ex.examTitle === activeExamTitle)
        : scopedExams,
    [activeExamTitle, scopedExams]
  );

  const highlightExamEntryIds = useMemo(() => {
    const ids = new Set<string>();
    if (!activeScope) return ids;
    for (const ex of displayedExams) {
      if (isTeacherAssignedSubjectForScope(ex, activeScope, currentAdmin.username)) {
        ids.add(ex.id);
      }
    }
    return ids;
  }, [activeScope, currentAdmin.username, displayedExams]);

  const activeExamInstructions = useMemo(
    () => resolveExamInstructions(examConfigs, effectiveYearId, activeExamTitle || null),
    [activeExamTitle, effectiveYearId, examConfigs]
  );

  const urgentExamAlerts = useMemo(
    () => displayedExams.filter((ex) => ex.status === 'postponed' || ex.status === 'cancelled'),
    [displayedExams]
  );

  const activeScopeConfig = useMemo(() => {
    if (!activeScope) return null;
    const exact = weeklyConfigs.find(
      (c) =>
        c.academicYearId === effectiveYearId &&
        c.classId === activeScope.classId &&
        c.sectionId === activeScope.sectionId
    );
    if (exact) return exact;
    return (
      weeklyConfigs.find(
        (c) =>
          c.academicYearId === effectiveYearId &&
          c.classId === activeScope.classId &&
          c.sectionId === null
      ) ?? null
    );
  }, [activeScope, effectiveYearId, weeklyConfigs]);

  const weeklyFormNumber = (activeScopeConfig?.formNumber || '').trim() || '1';

  const maxPeriods = useMemo(() => {
    const configCount = activeScopeConfig?.lessonsCount || 6;
    const maxFound = scopedWeekly.reduce((m, s) => Math.max(m, s.periodNumber), configCount);
    return Math.max(1, Math.min(10, Math.max(configCount, maxFound)));
  }, [activeScopeConfig?.lessonsCount, scopedWeekly]);

  const weeklyMatrix = useMemo(() => {
    const map = new Map<string, WeeklyScheduleEntry>();
    for (const s of scopedWeekly) {
      map.set(`${s.dayOfWeek}::${s.periodNumber}`, s);
    }
    return map;
  }, [scopedWeekly]);

  const handlePrint = async () => {
    if (!printSheetRef.current) return;
    setExportingType('print');
    try {
      await printElementsAsImages(
        [printSheetRef.current],
        subTab === 'weekly' ? 'landscape' : 'portrait'
      );
    } finally {
      setExportingType(null);
    }
  };

  const handleDownloadPdf = async () => {
    if (!printSheetRef.current || !activeScope) return;
    setExportingType('pdf');
    try {
      const kindName =
        subTab === 'weekly'
          ? 'الجدول-الأسبوعي'
          : examViewMode === 'material'
            ? `مادة-الامتحان-${activeExamTitle || 'الامتحانات'}`
            : `جدول-${activeExamTitle || 'الامتحانات'}`;
      await exportElementsAsPdf(
        [printSheetRef.current],
        `${kindName}-${activeScope.className}-شعبة-${activeScope.sectionName}.pdf`,
        subTab === 'weekly' ? 'landscape' : 'portrait'
      );
    } finally {
      setExportingType(null);
    }
  };

  const handleDownloadPng = async () => {
    if (!printSheetRef.current || !activeScope) return;
    setExportingType('png');
    try {
      const kindName =
        subTab === 'weekly'
          ? 'الجدول-الأسبوعي'
          : examViewMode === 'material'
            ? `مادة-الامتحان-${activeExamTitle || 'الامتحانات'}`
            : `جدول-${activeExamTitle || 'الامتحانات'}`;
      await exportElementsAsPngFiles(
        [printSheetRef.current],
        `${kindName}-${activeScope.className}-شعبة-${activeScope.sectionName}`
      );
    } finally {
      setExportingType(null);
    }
  };

  if (assignedScopes.length === 0 || !activeScope) {
    return (
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-8 text-center space-y-2">
        <div className="w-12 h-12 mx-auto rounded-xl bg-amber-50 border border-amber-200 text-amber-700 flex items-center justify-center">
          <CalendarRange className="w-6 h-6" />
        </div>
        <h2 className="font-display text-base font-extrabold text-[#0B1F3A] dark:text-white">
          لا توجد صفوف أو شعب مسندة إليك حالياً
        </h2>
        <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 max-w-md mx-auto">
          عند قيام الإدارة بإسناد صفوف وشعب ومواد إلى حسابك، ستظهر جداولها الأسبوعية والامتحانية هنا مباشرة مع تمييز مادتك باللون الأخضر الفاتح.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <style media="print">{`@page { size: A4 ${subTab === 'weekly' ? 'landscape' : 'portrait'}; margin: 7mm; }`}</style>

      {/* Top Toolbar: Class/Section Scope Picker, Schedule Type Tabs, Legend & Export */}
      <div className="no-print ui-panel space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-[#0B1F3A] text-[#E3B946] flex items-center justify-center shrink-0">
              <CalendarRange className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="font-display text-sm sm:text-base font-extrabold text-[#0B1F3A] dark:text-white">
                الجداول المعتمدة — {activeScope.className} (شعبة {activeScope.sectionName})
              </h2>
              <p className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400">
                تظهر فقط الصفوف والشعب المسندة إليك بنفس عرض الطالب مع تمييز مادتك باللون الأخضر الفاتح.
              </p>
            </div>
          </div>

          {/* Highlight Legend */}
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 text-[11px] font-bold text-emerald-900 dark:text-emerald-200">
            <span
              aria-hidden="true"
              className="w-3.5 h-3.5 rounded-sm bg-emerald-100 border border-emerald-500 shrink-0"
            />
            <span>
              مادتك المميزة: {activeScope.subjectNames.join('، ') || 'المادة المسندة'}
            </span>
          </div>
        </div>

        {/* Assigned Class + Section Selector */}
        {assignedScopes.length > 1 ? (
          <div className="space-y-1.5">
            <p className="block text-[11px] font-bold text-slate-600 dark:text-slate-300">
              اختر الصف والشعبة المسندة ({assignedScopes.length}):
            </p>
            <div className="flex flex-wrap gap-1.5">
              {assignedScopes.map((sc) => {
                const isActive = sc.key === activeScope.key;
                return (
                  <button
                    key={sc.key}
                    type="button"
                    aria-pressed={isActive}
                    onClick={() => setSelectedScopeKey(sc.key)}
                    className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors cursor-pointer ${
                      isActive
                        ? 'bg-[#0B1F3A] text-white border-[#0B1F3A] ring-1 ring-[#C59B27]/50'
                        : 'bg-slate-50 dark:bg-slate-800 text-[#0B1F3A] dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700'
                    }`}
                  >
                    {sc.className} — شعبة {sc.sectionName}
                  </button>
                );
              })}
            </div>
          </div>
        ) : null}

        <UnifiedSubTabs
          embedded
          ariaLabel="نوع الجدول"
          activeId={subTab}
          onChange={setSubTab}
          items={[
            { id: 'weekly', label: `الجدول الأسبوعي (${scopedWeekly.length})`, icon: CalendarRange },
            { id: 'exams', label: `جدول الامتحانات (${scopedExams.length})`, icon: BookOpen },
          ]}
        />

        <div className="flex flex-wrap items-center gap-2 max-w-full">
          {subTab === 'exams' && examTitleOptions.length > 0 && (
            <div
              role="tablist"
              aria-label="عرض جدول الامتحان أو مادة الامتحان"
              className="ui-subtab-bar grid-cols-2 w-full sm:w-[296px]"
            >
              <button
                type="button"
                role="tab"
                aria-selected={examViewMode === 'timetable'}
                data-active={examViewMode === 'timetable' ? 'true' : 'false'}
                onClick={() => setExamViewMode('timetable')}
                className="ui-subtab-btn"
              >
                <CalendarRange className="w-3.5 h-3.5 shrink-0" />
                <span>جدول المواعيد</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={examViewMode === 'material'}
                data-active={examViewMode === 'material' ? 'true' : 'false'}
                onClick={() => setExamViewMode('material')}
                className="ui-subtab-btn"
              >
                <BookOpen className="w-3.5 h-3.5 shrink-0" />
                <span>مادة الامتحان</span>
              </button>
            </div>
          )}

          <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-1.5 w-full sm:w-auto">
            <button
              type="button"
              disabled={exportingType !== null}
              onClick={() => void handlePrint()}
              className="ui-btn-uniform sm:min-w-[112px] bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white border border-[#0B1F3A] cursor-pointer disabled:opacity-60"
            >
              <Printer className="w-3.5 h-3.5 text-[#E3B946]" />
              <span>{exportingType === 'print' ? 'جاري التحضير...' : 'طباعة A4'}</span>
            </button>

            <button
              type="button"
              disabled={exportingType !== null}
              onClick={() => void handleDownloadPdf()}
              className="ui-btn-uniform sm:min-w-[112px] bg-[#C59B27] hover:bg-[#b58c1f] text-[#0B1F3A] border border-[#C59B27] cursor-pointer disabled:opacity-60"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{exportingType === 'pdf' ? 'جاري الحفظ...' : 'حفظ PDF'}</span>
            </button>

            <button
              type="button"
              disabled={exportingType !== null}
              onClick={() => void handleDownloadPng()}
              className="ui-btn-uniform sm:min-w-[112px] bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-[#0B1F3A] dark:text-slate-100 border border-slate-200 dark:border-slate-700 cursor-pointer disabled:opacity-60"
            >
              <ImageDown className="w-3.5 h-3.5 text-[#1E4E8C] dark:text-[#E3B946]" />
              <span>{exportingType === 'png' ? 'جاري الحفظ...' : 'حفظ صورة'}</span>
            </button>
          </div>
        </div>
      </div>

      {/* Urgent Exam Postponement / Cancellation Notice */}
      {subTab === 'exams' && urgentExamAlerts.length > 0 && (
        <div className="no-print bg-amber-50 border border-amber-300 rounded-2xl p-4 space-y-2">
          {urgentExamAlerts.map((ex) => (
            <div
              key={ex.id}
              className="flex flex-wrap items-center gap-2 text-xs text-amber-950"
            >
              {ex.status === 'cancelled' ? (
                <XCircle className="w-4 h-4 text-rose-600 shrink-0" />
              ) : (
                <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
              )}
              <span>
                <strong className="font-extrabold">
                  {ex.status === 'cancelled' ? 'إلغاء امتحان' : 'تأجيل امتحان'} {ex.subjectName}:
                </strong>{' '}
                {ex.examTitle}
                {ex.status === 'postponed' && ex.newExamDate ? (
                  <>
                    {' '}
                    — الموعد الجديد:{' '}
                    <strong dir="ltr" className="font-mono tabular-nums">
                      {ex.newExamDate}
                    </strong>
                  </>
                ) : null}
                {ex.postponementReason ? ` (السبب: ${ex.postponementReason})` : ''}
              </span>
            </div>
          ))}
        </div>
      )}

      {/* Per-Exam Title Switcher Bar */}
      {subTab === 'exams' && examTitleOptions.length > 0 && (
        <div className="no-print ui-panel space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-extrabold text-[#0B1F3A] dark:text-slate-100">
              الجداول الامتحانية المنشورة ({examTitleOptions.length}) — اختر الجدول أو «مادة الامتحان»:
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {examTitleOptions.map((title) => {
              const isActive = title === activeExamTitle;
              return (
                <div
                  key={title}
                  className={`grid grid-cols-2 gap-1 p-1 rounded-lg border transition-colors ${
                    isActive
                      ? 'bg-slate-100 dark:bg-slate-800 border-[#0B1F3A]/40 dark:border-[#C59B27]/50'
                      : 'bg-slate-50 dark:bg-slate-800/60 border-slate-200 dark:border-slate-700'
                  }`}
                >
                  <button
                    type="button"
                    data-active={isActive && examViewMode === 'timetable' ? 'true' : 'false'}
                    onClick={() => {
                      setSelectedExamTitle(title);
                      setExamViewMode('timetable');
                    }}
                    className="ui-subtab-btn h-[36px]"
                  >
                    <span className="truncate">{title}</span>
                  </button>
                  <button
                    type="button"
                    data-active={isActive && examViewMode === 'material' ? 'true' : 'false'}
                    onClick={() => {
                      setSelectedExamTitle(title);
                      setExamViewMode('material');
                    }}
                    className="ui-subtab-btn h-[36px]"
                  >
                    <BookOpen className="w-3.5 h-3.5 shrink-0" />
                    <span>مادة الامتحان</span>
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Helpful notice when no published entries exist yet */}
      {subTab === 'weekly' && scopedWeekly.length === 0 && (
        <div className="no-print bg-amber-50/70 border border-amber-200 rounded-xl px-4 py-3 text-xs font-bold text-amber-950">
          لم تقم إدارة المدرسة بنشر حصص الجدول الأسبوعي لـ {activeScope.className} — شعبة {activeScope.sectionName} بعد.
        </div>
      )}
      {subTab === 'exams' && scopedExams.length === 0 && (
        <div className="no-print bg-amber-50/70 border border-amber-200 rounded-xl px-4 py-3 text-xs font-bold text-amber-950">
          لا توجد امتحانات منشورة لـ {activeScope.className} — شعبة {activeScope.sectionName} حالياً.
        </div>
      )}

      {/* Direct A4 Sheet Preview matching Student View with Light-Green Subject Highlight */}
      <div className="bg-slate-200/70 border border-slate-300 rounded-2xl p-3 sm:p-5 print:p-0 print:bg-white print:border-none">
        <ResponsiveSheetFrame>
          {subTab === 'weekly' ? (
            <div
              ref={printSheetRef}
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
                        {activeScope.className} — شعبة {activeScope.sectionName}
                      </span>,
                      <span key="form" className="print-text-sm font-extrabold text-black tabular-nums">
                        نموذج رقم (<span className="print-number-sm">{weeklyFormNumber}</span>)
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
                    <h3 className="print-heading font-display text-lg font-extrabold text-black">
                      جدول الدروس الأسبوعي
                    </h3>
                  </div>

                  <table className="w-full table-fixed border-collapse text-center text-base">
                    <thead>
                      <tr className="bg-[#0B1F3A] text-white">
                        <th className="print-text w-28 p-3.5 border border-black text-base font-extrabold text-center">
                          الحصة
                        </th>
                        {WEEKDAYS_SUNDAY_TO_THURSDAY.map((day) => (
                          <th
                            key={day}
                            className="print-text p-3.5 border border-black text-base font-extrabold text-center"
                          >
                            {DAY_OF_WEEK_LABELS[day]}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {Array.from({ length: maxPeriods }, (_, idx) => idx + 1).map((period) => (
                        <tr key={period} className="odd:bg-white even:bg-slate-50/70">
                          <td className="print-text h-[74px] px-3 py-4 border border-black font-extrabold bg-slate-100 text-black text-base tabular-nums text-center">
                            الحصة <span className="print-number">{period}</span>
                          </td>
                          {WEEKDAYS_SUNDAY_TO_THURSDAY.map((day) => {
                            const slot = weeklyMatrix.get(`${day}::${period}`);
                            const isMine = slot
                              ? isTeacherAssignedSubjectForScope(
                                  slot,
                                  activeScope,
                                  currentAdmin.username
                                )
                              : false;
                            return (
                              <td
                                key={day}
                                data-highlighted={isMine ? 'true' : 'false'}
                                className={`print-text-lg h-[74px] px-3 py-4 border border-black align-middle font-extrabold text-base sm:text-[17px] text-center [print-color-adjust:exact] ${
                                  isMine
                                    ? 'bg-emerald-100 text-emerald-950'
                                    : 'text-black'
                                }`}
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
                      تاريخ الطباعة:{' '}
                      <span className="print-number-sm">{new Date().toLocaleDateString('ar-IQ')}</span>
                    </p>
                  </div>
                  <PrincipalSignature density="roster" />
                </div>
              </div>
            </div>
          ) : examViewMode === 'material' ? (
            <ExamMaterialSheet
              sheetRef={printSheetRef}
              settings={settings}
              examTitle={activeExamTitle || 'الامتحانات'}
              className={activeScope.className}
              sectionName={activeScope.sectionName}
              entries={displayedExams}
              highlightEntryIds={highlightExamEntryIds}
            />
          ) : (
            <div
              ref={printSheetRef}
              dir="rtl"
              className="print-a4-root print-sheet a4-sheet mx-auto border-2 border-black p-5 print:p-3 shadow-md bg-white text-black flex flex-col"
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
                        الامتحان: {activeExamTitle || 'الامتحانات'}
                      </span>,
                      <span key="scope" className="print-text-sm font-bold text-black">
                        {activeScope.className} — شعبة {activeScope.sectionName}
                      </span>,
                      <span key="year" className="print-text-sm font-semibold text-black">
                        العام الدراسي:{' '}
                        <span dir="ltr" className="print-number-sm font-bold tabular-nums whitespace-nowrap">
                          {settings.academicYear}
                        </span>
                      </span>,
                    ]}
                  />

                  <div className="text-center border-b border-black/30 pb-2.5">
                    <h3 className="print-heading font-display text-lg font-extrabold text-black">
                      جدول {activeExamTitle || 'الامتحانات المعتمد'}
                    </h3>
                  </div>

                  <table className="w-full text-center border-collapse text-xs sm:text-sm">
                    <thead>
                      <tr className="bg-[#0B1F3A] text-white">
                        <th className="print-text p-2.5 border border-black text-center w-12">ت</th>
                        <th className="print-text p-2.5 border border-black text-center">المادة</th>
                        <th className="print-text p-2.5 border border-black text-center w-36">التاريخ</th>
                        <th className="print-text p-2.5 border border-black text-center">الملاحظات</th>
                      </tr>
                    </thead>
                    <tbody>
                      {displayedExams.length === 0 ? (
                        <tr>
                          <td
                            colSpan={4}
                            className="print-text p-6 border border-black text-center text-neutral-500 font-semibold"
                          >
                            لا توجد امتحانات منشورة حالياً.
                          </td>
                        </tr>
                      ) : (
                        displayedExams.map((ex, idx) => {
                          const isMine = highlightExamEntryIds.has(ex.id);
                          return (
                            <tr key={ex.id} className="odd:bg-white even:bg-slate-50">
                              <td className="print-number-sm p-2.5 border border-black text-center font-bold tabular-nums">
                                {idx + 1}
                              </td>
                              <td
                                data-highlighted={isMine ? 'true' : 'false'}
                                className={`print-text p-2.5 border border-black text-center font-extrabold [print-color-adjust:exact] ${
                                  isMine
                                    ? 'bg-emerald-100 text-emerald-950'
                                    : 'text-black'
                                }`}
                              >
                                {ex.subjectName}
                              </td>
                              <td dir="ltr" className="print-number-sm p-2.5 border border-black font-mono text-center tabular-nums">
                                {ex.status === 'postponed' && ex.newExamDate
                                  ? `${ex.newExamDate} (بدل ${ex.examDate})`
                                  : ex.examDate}
                              </td>
                              <td className="print-text-sm p-2.5 border border-black text-center">
                                {formatExamScheduleNotesCell(ex)}
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>

                  {/* Dedicated Instructions Block Below Exam Table */}
                  <div className="border border-black p-3.5 min-h-[116px] text-right bg-white">
                    <h4 className="print-subheading font-display text-sm font-extrabold text-black pb-1.5 mb-2 border-b border-black/30">
                      التعليمات
                    </h4>
                    {activeExamInstructions ? (
                      <p className="print-text-sm text-xs leading-relaxed text-black whitespace-pre-line">
                        {activeExamInstructions}
                      </p>
                    ) : (
                      <div className="min-h-[64px]" />
                    )}
                  </div>
                </div>

                <div className="pt-3 border-t border-black flex items-end justify-between gap-4">
                  <div className="print-footer space-y-1 text-[11px] text-neutral-700 font-semibold">
                    <p className="print-footer">{settings.footerText}</p>
                    <p className="print-footer tabular-nums">
                      تاريخ الإصدار:{' '}
                      <span className="print-number-sm">{new Date().toLocaleDateString('ar-IQ')}</span>
                    </p>
                  </div>
                  <PrincipalSignature compact />
                </div>
              </div>
            </div>
          )}
        </ResponsiveSheetFrame>
      </div>
    </div>
  );
}
