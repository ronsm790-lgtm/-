import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Armchair,
  BookOpen,
  CalendarRange,
  Download,
  ImageDown,
  Printer,
  XCircle,
} from 'lucide-react';
import {
  exportElementsAsPdf,
  exportElementsAsPngFiles,
  printElementsAsImages,
} from '../lib/exportImage.ts';
import {
  subscribeToExamScheduleConfigs,
  subscribeToWeeklyScheduleConfigs,
} from '../lib/schedulesService.ts';
import {
  DAY_OF_WEEK_LABELS,
  filterExamScheduleForStudent,
  filterWeeklyScheduleForStudent,
  formatExamScheduleNotesCell,
  resolveExamInstructions,
  WEEKDAYS_SUNDAY_TO_THURSDAY,
} from '../lib/scheduleRules.ts';
import type {
  ExamScheduleConfig,
  ExamScheduleEntry,
  SchoolSettings,
  StudentPersistentSession,
  WeeklyScheduleConfig,
  WeeklyScheduleEntry,
} from '../types/school.ts';
import { ExamMaterialSheet } from './ExamMaterialSheet.tsx';
import { OfficialSheetHeader, PrincipalSignature } from './ReportCard.tsx';
import { StudentExamSeatingPanel } from './StudentExamSeatingPanel.tsx';
import { ResponsiveSheetFrame } from './ui/ResponsiveSheetFrame.tsx';

interface StudentSchedulesFullViewProps {
  session: StudentPersistentSession;
  selectedYearId?: number | null;
  settings: SchoolSettings;
  weeklySchedules: WeeklyScheduleEntry[];
  examSchedules: ExamScheduleEntry[];
  initialSubTab?: 'weekly' | 'exams' | 'seating';
  onBackHome?: () => void;
}

export function StudentSchedulesFullView({
  session,
  selectedYearId = null,
  settings,
  weeklySchedules,
  examSchedules,
  initialSubTab = 'weekly',
  onBackHome,
}: StudentSchedulesFullViewProps) {
  const [subTab, setSubTab] = useState<'weekly' | 'exams' | 'seating'>(initialSubTab);
  const [examViewMode, setExamViewMode] = useState<'timetable' | 'material'>('timetable');
  const [weeklyConfigs, setWeeklyConfigs] = useState<WeeklyScheduleConfig[]>([]);
  const [examConfigs, setExamConfigs] = useState<ExamScheduleConfig[]>([]);
  const [selectedExamTitle, setSelectedExamTitle] = useState<string>('');
  const [exportingType, setExportingType] = useState<'pdf' | 'png' | 'print' | null>(null);
  const printSheetRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setSubTab(initialSubTab);
  }, [initialSubTab]);

  useEffect(() => {
    const unsubWeekly = subscribeToWeeklyScheduleConfigs(setWeeklyConfigs);
    const unsubExam = subscribeToExamScheduleConfigs(setExamConfigs);
    return () => {
      unsubWeekly();
      unsubExam();
    };
  }, []);

  const effectiveYearId = selectedYearId ?? 1;

  const studentWeekly = useMemo(
    () =>
      filterWeeklyScheduleForStudent(weeklySchedules, {
        classId: session.classId,
        sectionId: session.sectionId,
        academicYearId: selectedYearId,
      }),
    [selectedYearId, session.classId, session.sectionId, weeklySchedules]
  );

  const studentExams = useMemo(
    () =>
      filterExamScheduleForStudent(examSchedules, {
        classId: session.classId,
        sectionId: session.sectionId,
        academicYearId: selectedYearId,
      }),
    [examSchedules, selectedYearId, session.classId, session.sectionId]
  );

  const examTitleOptions = useMemo(
    () => Array.from(new Set(studentExams.map((ex) => ex.examTitle).filter(Boolean))),
    [studentExams]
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
        ? studentExams.filter((ex) => ex.examTitle === activeExamTitle)
        : studentExams,
    [activeExamTitle, studentExams]
  );

  const activeExamInstructions = useMemo(
    () => resolveExamInstructions(examConfigs, effectiveYearId, activeExamTitle || null),
    [activeExamTitle, effectiveYearId, examConfigs]
  );

  const urgentExamAlerts = useMemo(
    () => displayedExams.filter((ex) => ex.status === 'postponed' || ex.status === 'cancelled'),
    [displayedExams]
  );

  const activeScopeConfig = useMemo(() => {
    const exact = weeklyConfigs.find(
      (c) =>
        c.academicYearId === effectiveYearId &&
        c.classId === session.classId &&
        c.sectionId === session.sectionId
    );
    if (exact) return exact;
    return (
      weeklyConfigs.find(
        (c) =>
          c.academicYearId === effectiveYearId &&
          c.classId === session.classId &&
          c.sectionId === null
      ) ?? null
    );
  }, [effectiveYearId, session.classId, session.sectionId, weeklyConfigs]);

  const weeklyFormNumber = (activeScopeConfig?.formNumber || '').trim() || '1';

  const maxPeriods = useMemo(() => {
    const configCount = activeScopeConfig?.lessonsCount || 6;
    const maxFound = studentWeekly.reduce((m, s) => Math.max(m, s.periodNumber), configCount);
    return Math.max(1, Math.min(10, Math.max(configCount, maxFound)));
  }, [activeScopeConfig?.lessonsCount, studentWeekly]);

  const weeklyMatrix = useMemo(() => {
    const map = new Map<string, WeeklyScheduleEntry>();
    for (const s of studentWeekly) {
      map.set(`${s.dayOfWeek}::${s.periodNumber}`, s);
    }
    return map;
  }, [studentWeekly]);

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
    if (!printSheetRef.current) return;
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
        `${kindName}-${session.className}-شعبة-${session.sectionName}.pdf`,
        subTab === 'weekly' ? 'landscape' : 'portrait'
      );
    } finally {
      setExportingType(null);
    }
  };

  const handleDownloadPng = async () => {
    if (!printSheetRef.current) return;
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
        `${kindName}-${session.className}-شعبة-${session.sectionName}`
      );
    } finally {
      setExportingType(null);
    }
  };

  return (
    <div className="space-y-4">
      <style media="print">{`@page { size: A4 ${subTab === 'weekly' ? 'landscape' : 'portrait'}; margin: 7mm; }`}</style>

      {/* Top Switcher & Print/Export Toolbar */}
      <div className="no-print bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4 shadow-xs">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-11 h-11 rounded-xl bg-[#0B1F3A] text-[#C59B27] flex items-center justify-center shrink-0">
            <CalendarRange className="w-6 h-6" />
          </div>
          <div className="min-w-0">
            <h2 className="font-display text-base sm:text-lg font-extrabold text-[#0B1F3A]">
              الجداول المعتمدة — {session.className} (شعبة {session.sectionName})
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              معاينة مباشرة بصيغة A4 جاهزة للطباعة والحفظ بصيغة PDF أو صورة.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 max-w-full">
          <div
            role="tablist"
            aria-label="نوع الجدول"
            className="inline-flex flex-wrap p-1 rounded-xl bg-slate-100 border border-slate-200 max-w-full"
          >
            <button
              type="button"
              role="tab"
              aria-selected={subTab === 'weekly'}
              onClick={() => setSubTab('weekly')}
              className={`min-h-[36px] px-3.5 py-1.5 rounded-lg text-xs font-extrabold cursor-pointer transition-colors ${
                subTab === 'weekly'
                  ? 'bg-[#0B1F3A] text-white'
                  : 'text-slate-600 hover:text-[#0B1F3A]'
              }`}
            >
              الجدول الأسبوعي ({studentWeekly.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={subTab === 'exams'}
              onClick={() => {
                setSubTab('exams');
              }}
              className={`min-h-[36px] px-3.5 py-1.5 rounded-lg text-xs font-extrabold cursor-pointer transition-colors ${
                subTab === 'exams'
                  ? 'bg-[#0B1F3A] text-white'
                  : 'text-slate-600 hover:text-[#0B1F3A]'
              }`}
            >
              جدول الامتحانات ({studentExams.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={subTab === 'seating'}
              onClick={() => setSubTab('seating')}
              className={`min-h-[36px] inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-extrabold cursor-pointer transition-colors ${
                subTab === 'seating'
                  ? 'bg-[#C59B27] text-[#0B1F3A]'
                  : 'text-slate-600 hover:text-[#0B1F3A]'
              }`}
            >
              <Armchair className="w-3.5 h-3.5" />
              <span>أماكن الجلوس</span>
            </button>
          </div>

          {subTab === 'exams' && examTitleOptions.length > 0 && (
            <div
              role="tablist"
              aria-label="عرض جدول الامتحان أو مادة الامتحان"
              className="inline-flex flex-wrap p-1 rounded-xl bg-amber-50 border border-amber-200 max-w-full"
            >
              <button
                type="button"
                role="tab"
                aria-selected={examViewMode === 'timetable'}
                onClick={() => setExamViewMode('timetable')}
                className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-extrabold cursor-pointer transition-colors ${
                  examViewMode === 'timetable'
                    ? 'bg-[#0B1F3A] text-white'
                    : 'text-[#0B1F3A] hover:bg-amber-100'
                }`}
              >
                جدول المواعيد
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={examViewMode === 'material'}
                onClick={() => setExamViewMode('material')}
                className={`min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-extrabold cursor-pointer transition-colors ${
                  examViewMode === 'material'
                    ? 'bg-[#C59B27] text-[#0B1F3A]'
                    : 'text-[#0B1F3A] hover:bg-amber-100'
                }`}
              >
                <BookOpen className="w-3.5 h-3.5" />
                <span>مادة الامتحان</span>
              </button>
            </div>
          )}

          {subTab !== 'seating' && (
            <>
              <button
                type="button"
                disabled={exportingType !== null}
                onClick={() => void handlePrint()}
                className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white text-xs font-bold rounded-xl cursor-pointer disabled:opacity-60"
              >
                <Printer className="w-4 h-4 text-[#C59B27]" />
                <span>{exportingType === 'print' ? 'جاري التحضير...' : 'طباعة A4'}</span>
              </button>

              <button
                type="button"
                disabled={exportingType !== null}
                onClick={() => void handleDownloadPdf()}
                className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#C59B27] hover:bg-[#b58c1f] text-[#0B1F3A] text-xs font-extrabold rounded-xl cursor-pointer disabled:opacity-60"
              >
                <Download className="w-4 h-4" />
                <span>{exportingType === 'pdf' ? 'جاري الحفظ...' : 'حفظ PDF'}</span>
              </button>

              <button
                type="button"
                disabled={exportingType !== null}
                onClick={() => void handleDownloadPng()}
                className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 bg-slate-100 hover:bg-slate-200 text-[#0B1F3A] text-xs font-bold rounded-xl cursor-pointer disabled:opacity-60"
              >
                <ImageDown className="w-4 h-4 text-[#1E4E8C]" />
                <span>{exportingType === 'png' ? 'جاري الحفظ...' : 'حفظ صورة'}</span>
              </button>
            </>
          )}

          {onBackHome && (
            <button
              type="button"
              onClick={onBackHome}
              className="min-h-[40px] px-3 py-2 text-xs font-bold text-slate-600 hover:bg-slate-100 rounded-xl cursor-pointer"
            >
              العودة للرئيسية
            </button>
          )}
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

      {/* Per-Exam Schedule & Paired "مادة الامتحان" Bar */}
      {subTab === 'exams' && examTitleOptions.length > 0 && (
        <div className="no-print bg-white border border-slate-200 rounded-2xl p-3.5 sm:p-4 space-y-2.5 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-extrabold text-[#0B1F3A]">
              الجداول الامتحانية المنشورة ({examTitleOptions.length}) — اختر الجدول أو اضغط «مادة الامتحان» لكل امتحان:
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            {examTitleOptions.map((title) => {
              const isActive = title === activeExamTitle;
              return (
                <div
                  key={title}
                  className={`inline-flex flex-wrap items-center gap-1 p-1 rounded-xl border transition-colors ${
                    isActive
                      ? 'bg-slate-100 border-[#0B1F3A]/40'
                      : 'bg-slate-50 border-slate-200'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedExamTitle(title);
                      setExamViewMode('timetable');
                    }}
                    className={`min-h-[34px] px-3 py-1 rounded-lg text-xs font-extrabold cursor-pointer transition-colors ${
                      isActive && examViewMode === 'timetable'
                        ? 'bg-[#0B1F3A] text-white'
                        : 'text-[#0B1F3A] hover:bg-white'
                    }`}
                  >
                    {title}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedExamTitle(title);
                      setExamViewMode('material');
                    }}
                    className={`min-h-[34px] inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-extrabold cursor-pointer transition-colors ${
                      isActive && examViewMode === 'material'
                        ? 'bg-[#C59B27] text-[#0B1F3A]'
                        : 'bg-amber-50 text-[#0B1F3A] border border-amber-200 hover:bg-amber-100'
                    }`}
                  >
                    <BookOpen className="w-3.5 h-3.5 text-[#9B7514]" />
                    <span>مادة الامتحان</span>
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Helpful notice when no published entries exist yet */}
      {subTab === 'weekly' && studentWeekly.length === 0 && (
        <div className="no-print bg-amber-50/70 border border-amber-200 rounded-xl px-4 py-3 text-xs font-bold text-amber-950">
          لم تقم إدارة المدرسة بنشر حصص الجدول الأسبوعي لـ {session.className} — شعبة {session.sectionName} بعد.
        </div>
      )}
      {subTab === 'exams' && studentExams.length === 0 && (
        <div className="no-print bg-amber-50/70 border border-amber-200 rounded-xl px-4 py-3 text-xs font-bold text-amber-950">
          لا توجد امتحانات منشورة لـ {session.className} — شعبة {session.sectionName} حالياً.
        </div>
      )}

      {subTab === 'seating' ? (
        <StudentExamSeatingPanel
          session={session}
          settings={settings}
          selectedYearId={selectedYearId}
        />
      ) : (
      /* Always-Visible Direct A4 Sheet Preview (Landscape for Weekly, Portrait for Exams) */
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
                        {session.className} — شعبة {session.sectionName}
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
                        <th className="print-text w-28 p-3.5 border border-black text-base font-extrabold text-center">الحصة</th>
                        {WEEKDAYS_SUNDAY_TO_THURSDAY.map((day) => (
                          <th key={day} className="print-text p-3.5 border border-black text-base font-extrabold text-center">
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
                            return (
                              <td
                                key={day}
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
                      تاريخ الطباعة: <span className="print-number-sm">{new Date().toLocaleDateString('ar-IQ')}</span>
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
              className={session.className}
              sectionName={session.sectionName}
              entries={displayedExams}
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
                        {session.className} — شعبة {session.sectionName}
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
                        displayedExams.map((ex, idx) => (
                          <tr key={ex.id} className="odd:bg-white even:bg-slate-50">
                            <td className="print-number-sm p-2.5 border border-black text-center font-bold tabular-nums">
                              {idx + 1}
                            </td>
                            <td className="print-text p-2.5 border border-black text-center font-extrabold">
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
                        ))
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
                      تاريخ الإصدار: <span className="print-number-sm">{new Date().toLocaleDateString('ar-IQ')}</span>
                    </p>
                  </div>
                  <PrincipalSignature compact />
                </div>
              </div>
            </div>
          )}
        </ResponsiveSheetFrame>
      </div>
      )}
    </div>
  );
}
