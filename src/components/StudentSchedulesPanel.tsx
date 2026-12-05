import { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CalendarClock,
  CalendarDays,
  CalendarRange,
  CheckCircle2,
  Clock,
  Download,
  Eye,
  Printer,
  XCircle,
} from 'lucide-react';
import { exportElementsAsPdf, printElementsAsImages } from '../lib/exportImage.ts';
import { ResponsiveSheetFrame } from './ui/ResponsiveSheetFrame.tsx';
import {
  DAY_OF_WEEK_LABELS,
  EXAM_STATUS_LABELS,
  filterExamScheduleForStudent,
  filterWeeklyScheduleForStudent,
  formatTimeTo12Hour,
  getArabicWeekdayFromDate,
  selectStudentHomeScheduleSummary,
} from '../lib/scheduleRules.ts';
import type {
  DayOfWeekKey,
  ExamScheduleEntry,
  SchoolSettings,
  StudentPersistentSession,
  WeeklyScheduleEntry,
} from '../types/school.ts';

interface StudentScheduleHomeSummaryProps {
  session: StudentPersistentSession;
  selectedYearId?: number | null;
  weeklySchedules: WeeklyScheduleEntry[];
  examSchedules: ExamScheduleEntry[];
  onOpenFullSchedules: (preferredSubTab?: 'weekly' | 'exams') => void;
}

export function StudentScheduleHomeSummaryCard({
  session,
  selectedYearId = null,
  weeklySchedules,
  examSchedules,
  onOpenFullSchedules,
}: StudentScheduleHomeSummaryProps) {
  const summary = useMemo(
    () =>
      selectStudentHomeScheduleSummary(
        weeklySchedules,
        examSchedules,
        {
          classId: session.classId,
          sectionId: session.sectionId,
          academicYearId: selectedYearId,
        },
        new Date()
      ),
    [examSchedules, selectedYearId, session.classId, session.sectionId, weeklySchedules]
  );

  const hasWeekly = summary.todaySlots.length > 0;
  const hasExams =
    summary.upcomingExams.length > 0 || summary.postponedOrCancelledExams.length > 0;

  return (
    <section
      aria-label="ملخص الجدول الأسبوعي والامتحانات القادمة"
      className="no-print bg-white border-2 border-[#0B1F3A]/15 rounded-2xl overflow-hidden shadow-xs"
    >
      {/* Navy & Gold Header */}
      <div className="bg-[#0B1F3A] text-white px-4 sm:px-5 py-3.5 border-b-2 border-[#C59B27] flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-[#132F56] border border-[#C59B27]/50 text-[#C59B27] flex items-center justify-center shrink-0">
            <CalendarRange className="w-5 h-5" />
          </div>
          <div>
            <h2 className="font-display text-sm sm:text-base font-extrabold text-white">
              جدولي الأسبوعي والامتحانات القادمة
            </h2>
            <p className="text-[11px] sm:text-xs text-slate-300">
              مخصص لـ {session.className} — شعبة {session.sectionName} فقط
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => onOpenFullSchedules(hasWeekly ? 'weekly' : 'exams')}
          className="min-h-[38px] inline-flex items-center gap-1.5 px-4 py-1.5 bg-[#C59B27] hover:bg-[#b58c1f] text-[#0B1F3A] text-xs font-extrabold rounded-xl transition-colors cursor-pointer"
        >
          <span>عرض الجدول الكامل</span>
          <ArrowLeft className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Urgent Exam Alerts (Postponed / Cancelled) */}
      {summary.postponedOrCancelledExams.length > 0 && (
        <div className="bg-amber-50 border-b border-amber-200 px-4 sm:px-5 py-3 space-y-2">
          {summary.postponedOrCancelledExams.slice(0, 2).map((ex) => (
            <div
              key={ex.id}
              className="flex flex-wrap items-center justify-between gap-2 text-xs text-amber-950"
            >
              <div className="flex items-start gap-2">
                {ex.status === 'cancelled' ? (
                  <XCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                ) : (
                  <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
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
                      <strong dir="ltr" className="font-mono">
                        {ex.newExamDate}
                      </strong>
                    </>
                  ) : null}
                  {ex.postponementReason ? ` (${ex.postponementReason})` : ''}
                </span>
              </div>
              <button
                type="button"
                onClick={() => onOpenFullSchedules('exams')}
                className="text-[11px] font-extrabold text-[#1E4E8C] hover:underline cursor-pointer"
              >
                تفاصيل الامتحانات
              </button>
            </div>
          ))}
        </div>
      )}

      <div className="p-4 sm:p-5 grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Column 1: Today / Next Day Weekly Lessons */}
        <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <CalendarDays className="w-4 h-4 text-[#1E4E8C]" />
              <h3 className="font-display text-xs sm:text-sm font-extrabold text-[#0B1F3A]">
                حصص {summary.todayDayLabel}
              </h3>
            </div>
            <button
              type="button"
              onClick={() => onOpenFullSchedules('weekly')}
              className="text-[11px] font-bold text-[#1E4E8C] hover:underline cursor-pointer"
            >
              الجدول الأسبوعي ({summary.totalWeeklySlotsCount})
            </button>
          </div>

          {hasWeekly ? (
            <div className="space-y-2">
              {summary.todaySlots.slice(0, 6).map((slot) => (
                <div
                  key={slot.id}
                  className="flex items-center justify-between gap-3 bg-white border border-slate-200 rounded-lg px-3 py-2 text-xs"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="w-7 h-7 rounded-lg bg-[#0B1F3A] text-[#C59B27] font-extrabold flex items-center justify-center shrink-0 tabular-nums">
                      {slot.periodNumber}
                    </span>
                    <div className="min-w-0">
                      <p className="font-extrabold text-[#0B1F3A] truncate">{slot.subjectName}</p>
                      <p className="text-[11px] text-slate-500 truncate">
                        {slot.teacherName || 'مدرس المادة'}
                        {slot.room ? ` · ${slot.room}` : ''}
                      </p>
                    </div>
                  </div>
                  <span dir="ltr" className="font-mono text-[11px] font-bold text-slate-600 shrink-0">
                    {formatTimeTo12Hour(slot.startTime)} - {formatTimeTo12Hour(slot.endTime)}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <div className="py-5 text-center text-xs text-slate-500">
              لم يُنشر جدول أسبوعي لصفك وشعبتك بعد.
            </div>
          )}
        </div>

        {/* Column 2: Upcoming Exams */}
        <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <CalendarClock className="w-4 h-4 text-[#C59B27]" />
              <h3 className="font-display text-xs sm:text-sm font-extrabold text-[#0B1F3A]">
                الامتحانات القادمة
              </h3>
            </div>
            <button
              type="button"
              onClick={() => onOpenFullSchedules('exams')}
              className="text-[11px] font-bold text-[#1E4E8C] hover:underline cursor-pointer"
            >
              كل الامتحانات
            </button>
          </div>

          {hasExams ? (
            <div className="space-y-2">
              {summary.upcomingExams.slice(0, 4).map((ex) => {
                const effDate =
                  ex.status === 'postponed' && ex.newExamDate ? ex.newExamDate : ex.examDate;
                return (
                  <div
                    key={ex.id}
                    className="flex items-center justify-between gap-3 bg-white border border-slate-200 rounded-lg px-3 py-2 text-xs"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <span className="font-extrabold text-[#0B1F3A] block truncate">
                        {ex.subjectName}
                      </span>
                      <p className="text-[11px] text-slate-500 truncate">{ex.examTitle}</p>
                    </div>
                    <div className="text-left shrink-0">
                      <span dir="ltr" className="font-mono font-extrabold text-[#0B1F3A] block">
                        {effDate}
                      </span>
                      <span className="text-[11px] text-slate-500 block">
                        {getArabicWeekdayFromDate(effDate)}
                        {ex.startTime ? ` · ${ex.startTime}` : ''}
                      </span>
                    </div>
                  </div>
                );
              })}
              {summary.upcomingExams.length === 0 && (
                <p className="text-xs text-slate-500 text-center py-4">
                  لا توجد امتحانات مجدولة قادمة حالياً غير التنبيهات أعلاه.
                </p>
              )}
            </div>
          ) : (
            <div className="py-5 text-center text-xs text-slate-500">
              لا توجد امتحانات منشورة قادمة لصفك وشعبتك حالياً.
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

interface StudentSchedulesFullViewProps {
  session: StudentPersistentSession;
  selectedYearId?: number | null;
  settings: SchoolSettings;
  weeklySchedules: WeeklyScheduleEntry[];
  examSchedules: ExamScheduleEntry[];
  initialSubTab?: 'weekly' | 'exams';
  onBackHome?: () => void;
}

const SCHOOL_DAYS: DayOfWeekKey[] = [
  'sunday',
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'saturday',
];

export function StudentSchedulesFullView({
  session,
  selectedYearId = null,
  settings,
  weeklySchedules,
  examSchedules,
  initialSubTab = 'weekly',
  onBackHome,
}: StudentSchedulesFullViewProps) {
  const [subTab, setSubTab] = useState<'weekly' | 'exams'>(initialSubTab);
  const [showPrintPreview, setShowPrintPreview] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const printSheetRef = useRef<HTMLDivElement | null>(null);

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

  const maxPeriods = useMemo(() => {
    const maxFound = studentWeekly.reduce((m, s) => Math.max(m, s.periodNumber), 6);
    return Math.max(6, Math.min(8, maxFound));
  }, [studentWeekly]);

  const weeklyMatrix = useMemo(() => {
    const map = new Map<string, WeeklyScheduleEntry>();
    for (const s of studentWeekly) {
      map.set(`${s.dayOfWeek}::${s.periodNumber}`, s);
    }
    return map;
  }, [studentWeekly]);

  const handlePrint = async () => {
    if (!printSheetRef.current) return;
    await printElementsAsImages(
      [printSheetRef.current],
      subTab === 'weekly' ? 'landscape' : 'portrait'
    );
  };

  const handleDownloadPdf = async () => {
    if (!printSheetRef.current) return;
    setExportingPdf(true);
    try {
      const kindName = subTab === 'weekly' ? 'الجدول-الأسبوعي' : 'جدول-الامتحانات';
      await exportElementsAsPdf(
        [printSheetRef.current],
        `${kindName}-${session.className}-شعبة-${session.sectionName}.pdf`,
        subTab === 'weekly' ? 'landscape' : 'portrait'
      );
    } finally {
      setExportingPdf(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header Banner */}
      <div className="no-print bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4 shadow-xs">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-11 h-11 rounded-xl bg-[#0B1F3A] text-[#C59B27] flex items-center justify-center shrink-0">
            <CalendarRange className="w-6 h-6" />
          </div>
          <div className="min-w-0">
            <h2 className="font-display text-base sm:text-lg font-extrabold text-[#0B1F3A]">
              الجداول المعتمدة لـ {session.className} — شعبة {session.sectionName}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              يظهر لك جدول صفك وشعبتك حصراً مع تنبيهات التعديل أو التأجيل وطباعة A4.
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
              onClick={() => setSubTab('exams')}
              className={`min-h-[36px] px-3.5 py-1.5 rounded-lg text-xs font-extrabold cursor-pointer transition-colors ${
                subTab === 'exams'
                  ? 'bg-[#0B1F3A] text-white'
                  : 'text-slate-600 hover:text-[#0B1F3A]'
              }`}
            >
              جدول الامتحانات ({studentExams.length})
            </button>
          </div>

          <button
            type="button"
            onClick={() => setShowPrintPreview(true)}
            className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white text-xs font-bold rounded-xl cursor-pointer"
          >
            <Eye className="w-4 h-4 text-[#C59B27]" />
            <span>معاينة وطباعة / PDF</span>
          </button>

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

      {/* Weekly Schedule Table */}
      {subTab === 'weekly' && (
        <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
          {studentWeekly.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500">
              لم تقم إدارة المدرسة بنشر الجدول الأسبوعي لـ {session.className} — شعبة {session.sectionName} بعد.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-right border-collapse min-w-[760px]">
                <thead>
                  <tr className="bg-[#0B1F3A] text-white text-xs font-extrabold">
                    <th className="p-3 border border-slate-700 w-28">اليوم / الحصة</th>
                    {Array.from({ length: maxPeriods }, (_, idx) => idx + 1).map((period) => (
                      <th key={period} className="p-3 border border-slate-700 text-center">
                        الحصة {period}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="text-xs">
                  {SCHOOL_DAYS.map((day) => {
                    const hasAnyForDay = Array.from({ length: maxPeriods }, (_, i) => i + 1).some(
                      (p) => weeklyMatrix.has(`${day}::${p}`)
                    );
                    if (!hasAnyForDay && day === 'saturday') return null;
                    return (
                      <tr key={day} className="odd:bg-white even:bg-slate-50/70">
                        <td className="p-3 border border-slate-200 font-extrabold text-[#0B1F3A] bg-slate-100/70">
                          {DAY_OF_WEEK_LABELS[day]}
                        </td>
                        {Array.from({ length: maxPeriods }, (_, idx) => idx + 1).map((period) => {
                          const slot = weeklyMatrix.get(`${day}::${period}`);
                          return (
                            <td key={period} className="p-2.5 border border-slate-200 align-top">
                              {slot ? (
                                <div className="space-y-1">
                                  <p className="font-extrabold text-[#0B1F3A]">{slot.subjectName}</p>
                                  <p className="text-[11px] text-slate-600">
                                    {slot.teacherName || 'مدرس المادة'}
                                  </p>
                                  <p dir="ltr" className="font-mono text-[10px] text-[#1E4E8C] font-bold">
                                    {formatTimeTo12Hour(slot.startTime)} - {formatTimeTo12Hour(slot.endTime)}
                                  </p>
                                  {slot.room && (
                                    <span className="inline-block px-1.5 py-0.5 rounded bg-amber-50 text-amber-900 text-[10px] font-semibold">
                                      {slot.room}
                                    </span>
                                  )}
                                </div>
                              ) : (
                                <span className="text-slate-300">—</span>
                              )}
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Exam Schedules Cards & Table */}
      {subTab === 'exams' && (
        <div className="space-y-3">
          {studentExams.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center text-sm text-slate-500">
              لا توجد امتحانات منشورة لـ {session.className} — شعبة {session.sectionName} حالياً.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
              {studentExams.map((ex) => {
                const isPostponed = ex.status === 'postponed';
                const isCancelled = ex.status === 'cancelled';
                return (
                  <article
                    key={ex.id}
                    className={`rounded-2xl border p-4 space-y-2.5 shadow-xs ${
                      isCancelled
                        ? 'bg-rose-50/70 border-rose-300'
                        : isPostponed
                          ? 'bg-amber-50/80 border-amber-300'
                          : 'bg-white border-slate-200'
                    }`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="px-2 py-0.5 rounded-md bg-[#0B1F3A] text-[#C59B27] text-[11px] font-bold">
                            {ex.examTitle}
                          </span>
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-extrabold ${
                              isCancelled
                                ? 'bg-rose-200 text-rose-950'
                                : isPostponed
                                  ? 'bg-amber-200 text-amber-950'
                                  : 'bg-emerald-100 text-emerald-900'
                            }`}
                          >
                            {isCancelled ? (
                              <XCircle className="w-3 h-3" />
                            ) : isPostponed ? (
                              <AlertTriangle className="w-3 h-3" />
                            ) : (
                              <CheckCircle2 className="w-3 h-3" />
                            )}
                            {EXAM_STATUS_LABELS[ex.status]}
                          </span>
                        </div>
                        <h3 className="font-display text-sm sm:text-base font-extrabold text-[#0B1F3A] mt-1.5">
                          {ex.subjectName}
                        </h3>
                      </div>

                      <div className="text-left shrink-0 bg-slate-100/90 px-3 py-1.5 rounded-xl border border-slate-200">
                        <span
                          dir="ltr"
                          className={`font-mono text-xs font-extrabold block ${
                            isPostponed || isCancelled ? 'line-through text-slate-500' : 'text-[#0B1F3A]'
                          }`}
                        >
                          {ex.examDate}
                        </span>
                        <span className="text-[11px] text-slate-600 block">
                          {getArabicWeekdayFromDate(
                            isPostponed && ex.newExamDate ? ex.newExamDate : ex.examDate
                          )}
                        </span>
                        {(ex.startTime || ex.endTime) && (
                          <span
                            dir="ltr"
                            className="font-mono text-[11px] text-slate-600 flex items-center gap-1 justify-end"
                          >
                            <Clock className="w-3 h-3" />
                            {ex.startTime}
                            {ex.endTime ? ` - ${ex.endTime}` : ''}
                          </span>
                        )}
                      </div>
                    </div>

                    {isPostponed && (
                      <div className="p-2.5 rounded-xl bg-amber-100/90 border border-amber-300 text-xs text-amber-950 space-y-0.5">
                        <p className="font-extrabold">
                          الموعد الجديد بعد التأجيل:{' '}
                          <span dir="ltr" className="font-mono">
                            {ex.newExamDate || 'سيُحدد لاحقاً'}
                          </span>
                        </p>
                        {ex.postponementReason && <p>السبب: {ex.postponementReason}</p>}
                      </div>
                    )}

                    {isCancelled && (
                      <div className="p-2.5 rounded-xl bg-rose-100/90 border border-rose-300 text-xs text-rose-950">
                        <p className="font-extrabold">
                          تم إلغاء هذا الامتحان
                          {ex.postponementReason ? ` — السبب: ${ex.postponementReason}` : ''}
                        </p>
                      </div>
                    )}

                    {ex.notes && (
                      <p className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
                        {ex.notes}
                      </p>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Official A4 Preview / Print / PDF Modal */}
      {showPrintPreview && (
        <div
          className="no-print fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-label="معاينة وطباعة الجدول"
        >
          <div className="w-full max-w-4xl bg-white rounded-2xl shadow-2xl overflow-hidden my-auto">
            <div className="bg-[#0B1F3A] text-white px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 border-b-2 border-[#C59B27]">
              <h3 className="font-display text-sm sm:text-base font-extrabold">
                معاينة رسمية A4 — {subTab === 'weekly' ? 'الجدول الأسبوعي' : 'جدول الامتحانات'}
              </h3>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handlePrint()}
                  className="min-h-[36px] inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-[#C59B27] text-[#0B1F3A] text-xs font-extrabold rounded-lg cursor-pointer"
                >
                  <Printer className="w-4 h-4" />
                  <span>طباعة A4</span>
                </button>
                <button
                  type="button"
                  disabled={exportingPdf}
                  onClick={() => void handleDownloadPdf()}
                  className="min-h-[36px] inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-white text-[#0B1F3A] text-xs font-extrabold rounded-lg cursor-pointer disabled:opacity-60"
                >
                  <Download className="w-4 h-4" />
                  <span>{exportingPdf ? 'جاري التصدير...' : 'تصدير PDF'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowPrintPreview(false)}
                  className="min-h-[36px] px-3 py-1.5 bg-white/10 hover:bg-white/20 text-white text-xs font-bold rounded-lg cursor-pointer"
                >
                  إغلاق
                </button>
              </div>
            </div>

            <div className="p-3 sm:p-6 bg-slate-100 max-h-[80vh] overflow-y-auto">
              <ResponsiveSheetFrame>
                <div
                  ref={printSheetRef}
                  dir="rtl"
                  className="bg-white border-2 border-[#0B1F3A] rounded-xl p-6 space-y-5 text-[#0B1F3A] mx-auto min-w-[680px]"
                >
                {/* Official Iraqi School Header */}
                <div className="flex items-center justify-between gap-4 border-b-2 border-[#C59B27] pb-4">
                  <div className="space-y-0.5 text-xs font-bold">
                    <p>{settings.republicHeader}</p>
                    <p>{settings.ministryHeader}</p>
                    <p className="text-slate-600">{settings.directorate}</p>
                  </div>
                  <div className="text-center">
                    <h4 className="font-display text-lg font-extrabold text-[#0B1F3A]">
                      {settings.schoolName}
                    </h4>
                    <p className="text-xs font-bold text-[#1E4E8C] mt-1">
                      {subTab === 'weekly' ? 'جدول الدروس الأسبوعي المعتمد' : 'جدول الامتحانات المعتمد'}
                    </p>
                    <p className="text-xs text-slate-600 mt-0.5">
                      {session.className} — شعبة {session.sectionName} · {settings.academicYear}
                    </p>
                  </div>
                  <div className="w-14 h-14 rounded-xl overflow-hidden border border-slate-200 shrink-0">
                    <img
                      src={settings.emblemUrl}
                      alt={settings.schoolName}
                      className="w-full h-full object-cover"
                    />
                  </div>
                </div>

                {subTab === 'weekly' ? (
                  <table className="w-full text-right border-collapse text-xs">
                    <thead>
                      <tr className="bg-[#0B1F3A] text-white">
                        <th className="p-2 border border-slate-700">اليوم</th>
                        {Array.from({ length: maxPeriods }, (_, i) => i + 1).map((p) => (
                          <th key={p} className="p-2 border border-slate-700 text-center">
                            الحصة {p}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {SCHOOL_DAYS.map((day) => {
                        const hasAny = Array.from({ length: maxPeriods }, (_, i) => i + 1).some((p) =>
                          weeklyMatrix.has(`${day}::${p}`)
                        );
                        if (!hasAny && day === 'saturday') return null;
                        return (
                          <tr key={day} className="odd:bg-white even:bg-slate-50">
                            <td className="p-2 border border-slate-300 font-extrabold bg-slate-100">
                              {DAY_OF_WEEK_LABELS[day]}
                            </td>
                            {Array.from({ length: maxPeriods }, (_, i) => i + 1).map((p) => {
                              const slot = weeklyMatrix.get(`${day}::${p}`);
                              return (
                                <td key={p} className="p-2 border border-slate-300 align-top">
                                  {slot ? (
                                    <div>
                                      <p className="font-bold">{slot.subjectName}</p>
                                      <p className="text-[10px] text-slate-600">{slot.teacherName}</p>
                                      <p dir="ltr" className="font-mono text-[10px] text-slate-500">
                                        {formatTimeTo12Hour(slot.startTime)} - {formatTimeTo12Hour(slot.endTime)}
                                      </p>
                                    </div>
                                  ) : (
                                    '—'
                                  )}
                                </td>
                              );
                            })}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                ) : (
                  <table className="w-full text-right border-collapse text-xs">
                    <thead>
                      <tr className="bg-[#0B1F3A] text-white">
                        <th className="p-2 border border-slate-700">المادة</th>
                        <th className="p-2 border border-slate-700">الامتحان</th>
                        <th className="p-2 border border-slate-700">اليوم</th>
                        <th className="p-2 border border-slate-700">التاريخ</th>
                        <th className="p-2 border border-slate-700">الوقت</th>
                        <th className="p-2 border border-slate-700">الحالة</th>
                      </tr>
                    </thead>
                    <tbody>
                      {studentExams.map((ex) => {
                        const effDate =
                          ex.status === 'postponed' && ex.newExamDate ? ex.newExamDate : ex.examDate;
                        return (
                          <tr key={ex.id} className="odd:bg-white even:bg-slate-50">
                            <td className="p-2 border border-slate-300 font-bold">{ex.subjectName}</td>
                            <td className="p-2 border border-slate-300">{ex.examTitle}</td>
                            <td className="p-2 border border-slate-300">
                              {getArabicWeekdayFromDate(effDate)}
                            </td>
                            <td dir="ltr" className="p-2 border border-slate-300 font-mono">
                              {ex.status === 'postponed' && ex.newExamDate
                                ? `${ex.newExamDate} (بدل ${ex.examDate})`
                                : ex.examDate}
                            </td>
                            <td dir="ltr" className="p-2 border border-slate-300 font-mono">
                              {ex.startTime ? `${ex.startTime}${ex.endTime ? ` - ${ex.endTime}` : ''}` : '—'}
                            </td>
                            <td className="p-2 border border-slate-300 font-bold">
                              {EXAM_STATUS_LABELS[ex.status]}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}

                <div className="pt-3 border-t border-slate-200 flex items-center justify-between text-[11px] text-slate-600">
                  <span>{settings.footerText}</span>
                  <span>تاريخ الإصدار: {new Date().toLocaleDateString('ar-IQ')}</span>
                </div>
                </div>
              </ResponsiveSheetFrame>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
