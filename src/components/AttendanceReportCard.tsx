import { useRef, useState } from 'react';
import {
  AlertTriangle,
  Award,
  CheckCircle2,
  FileText,
  ImageDown,
  Printer,
  RotateCcw,
} from 'lucide-react';
import { formatAbsenceDurationArabic } from '../lib/attendanceRules.ts';
import {
  exportElementsAsDocx,
  exportElementsAsPdf,
  exportElementsAsPngFiles,
  printElementsAsImages,
} from '../lib/exportImage.ts';
import type {
  AttendanceConfig,
  PublicAttendanceReport,
  StudentAttendanceSummary,
} from '../types/school.ts';
import { OfficialSheetHeader, PrincipalSignature } from './ReportCard.tsx';
import { ActionMenu } from './ui/ActionMenu.tsx';
import { ResponsiveSheetFrame } from './ui/ResponsiveSheetFrame.tsx';

export function StudentAttendanceSheet({
  report,
  sheetRef,
}: {
  report: PublicAttendanceReport;
  sheetRef?: (el: HTMLDivElement | null) => void;
}) {
  const { config, summary, student } = report;
  const lessonNumbers = Array.from({ length: config.lessonsPerDay }, (_, i) => i + 1);
  const durationLabel = formatAbsenceDurationArabic(
    summary.effectiveAbsentDays,
    summary.remainingAbsentLessons
  );

  const warningBadgeClass =
    summary.warningLevel === 'warning3'
      ? 'bg-red-100 border-red-800 text-red-950'
      : summary.warningLevel === 'warning2'
        ? 'bg-orange-50 border-orange-600 text-orange-950'
        : summary.warningLevel === 'warning1'
          ? 'bg-amber-50 border-amber-600 text-amber-950'
          : 'bg-emerald-50 border-emerald-600 text-emerald-950';

  return (
    <article
      ref={sheetRef}
      dir="rtl"
      className="print-sheet a4-sheet mx-auto bg-white text-black border-2 border-black shadow-lg px-5 py-4 sm:px-7 sm:py-5 print:shadow-none flex flex-col justify-between space-y-3"
    >
      <div className="space-y-3">
        <OfficialSheetHeader
          density="compact"
          republicHeader={report.republicHeader}
          ministryHeader={report.ministryHeader}
          directorate={report.directorate}
          schoolName={report.schoolName}
          emblemUrl={report.emblemUrl}
          metaItems={[
            <span key="year" className="font-semibold text-black">
              العام الدراسي:{' '}
              <span dir="ltr" className="font-bold tabular-nums whitespace-nowrap">
                {report.academicYear}
              </span>
            </span>,
            <span key="doc" className="font-semibold text-black">
              الوثيقة: <span className="font-bold">بيان الغيابات والإنذارات</span>
            </span>,
            <span key="rule" className="font-semibold text-black">
              النظام: <span className="font-bold tabular-nums">{config.lessonsPerDay}</span> دروس
              يومياً (كل <span className="font-bold tabular-nums">{config.absentLessonsToFullDay}</span>{' '}
              = يوم)
            </span>,
          ]}
        />

        <div className="bg-[#F3F4F6] border border-black py-1.5 px-3 text-center">
          <h2 className="font-display text-sm sm:text-base font-extrabold text-black m-0">
            سجل الدوام والغيابات التفصيلي للطالب
          </h2>
        </div>

        {/* Student Identity Strip */}
        <table className="w-full table-fixed border-collapse text-center text-xs">
          <tbody>
            <tr className="bg-white">
              <td className="border border-black px-2 py-1.5 font-bold w-[44%]">
                اسم الطالب: <span className="font-extrabold">{student.fullName}</span>
              </td>
              <td className="border border-black px-2 py-1.5 font-bold w-[28%]">
                الصف والشعبة:{' '}
                <span className="font-extrabold">
                  {student.className} ({student.sectionName})
                </span>
              </td>
              <td className="border border-black px-2 py-1.5 font-bold w-[28%]">
                رقم الهوية الوطنية:{' '}
                <span className="font-mono font-extrabold tabular-nums">{student.inquiryCode}</span>
              </td>
            </tr>
          </tbody>
        </table>

        {/* Summary Metrics Grid */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5 text-center">
          <div className="border-2 border-black bg-[#F9FAFB] p-2">
            <p className="text-[10.5px] font-bold text-neutral-700 m-0">إجمالي الغياب المحتسب</p>
            <p className="font-display text-xs sm:text-sm font-extrabold text-black mt-1 mb-0 tabular-nums">
              {durationLabel}
            </p>
          </div>
          <div className="border border-black bg-[#F9FAFB] p-2">
            <p className="text-[10.5px] font-bold text-neutral-700 m-0">أيام الغياب الكاملة</p>
            <p className="font-display text-xs sm:text-sm font-extrabold text-black mt-1 mb-0 tabular-nums">
              {summary.fullAbsentDays} يوم
            </p>
          </div>
          <div className="border border-black bg-[#F9FAFB] p-2">
            <p className="text-[10.5px] font-bold text-neutral-700 m-0">
              دروس الغياب (دون يوم كامل)
            </p>
            <p className="font-display text-xs sm:text-sm font-extrabold text-black mt-1 mb-0 tabular-nums">
              {summary.partialAbsentLessonsTotal} درس
            </p>
          </div>
          <div className="border border-black bg-[#F9FAFB] p-2">
            <p className="text-[10.5px] font-bold text-neutral-700 m-0">
              الإجازات (لا تُحسب غياباً)
            </p>
            <p className="font-display text-xs sm:text-sm font-extrabold text-sky-900 mt-1 mb-0 tabular-nums">
              {summary.leaveDaysCount} يوم
              {summary.totalLeaveLessons > 0 ? ` (${summary.totalLeaveLessons}د)` : ''}
            </p>
          </div>
          <div className={`border-2 p-2 col-span-2 sm:col-span-1 ${warningBadgeClass}`}>
            <p className="text-[10.5px] font-bold m-0">موقف الإنذارات</p>
            <p className="font-display text-xs sm:text-sm font-extrabold mt-1 mb-0">
              {summary.warningLabel}
            </p>
          </div>
        </div>

        <div className="border border-black bg-[#F9FAFB] px-3 py-1.5 text-[11px] text-center leading-relaxed">
          <span className="font-bold">ضابط الاحتساب المعتمد:</span> تُحتسب كل{' '}
          <span className="font-extrabold tabular-nums">{config.absentLessonsToFullDay}</span> دروس
          غياب (دون غياب يوم كامل) يوماً غياباً كاملاً وتُجمع مع أيام الغياب الكاملة، ويصدر الإنذار
          الأولي عند بلوغ{' '}
          <span className="font-extrabold tabular-nums">{config.warning1Days}</span> أيام، والإنذار
          الثاني عند{' '}
          <span className="font-extrabold tabular-nums">{config.warning2Days}</span> أيام، والإنذار
          الثالث النهائي عند{' '}
          <span className="font-extrabold tabular-nums">{config.warning3Days}</span> يوماً. تُسجل
          الإجازات للتوثيق فقط ولا تدخل ضمن حساب الغياب أو الإنذارات، وجميع الدروس والأيام غير
          المثبتة أدناه تُعد حضوراً كاملاً تلقائياً.
        </div>

        {summary.hasDirectRecord && (
          <div className="border border-black bg-white p-2.5 text-center space-y-1">
            <p className="text-[11px] font-extrabold text-black m-0">
              رصيد الغياب المرفوع إجمالياً (مباشر دون تقسيم يومي):
            </p>
            <p className="text-xs font-bold text-neutral-800 m-0 tabular-nums">
              أيام الغياب الكاملة:{' '}
              <span className="text-[#B91C1C] font-extrabold">
                {summary.directFullAbsentDays} يوم
              </span>{' '}
              · دروس الغياب (دون يوم كامل):{' '}
              <span className="text-[#B91C1C] font-extrabold">
                {summary.directAbsentLessons} درس
              </span>
              {summary.directLeaveDays > 0 && (
                <>
                  {' '}
                  · الإجازات (لا تُحسب):{' '}
                  <span className="text-sky-900 font-extrabold">
                    {summary.directLeaveDays} يوم
                  </span>
                </>
              )}
              {summary.directNotes ? ` · الملاحظة: ${summary.directNotes}` : ''}
            </p>
          </div>
        )}

        {/* Detailed Days & Lessons Table */}
        {summary.days.length === 0 && !summary.hasDirectRecord ? (
          <div className="border border-black bg-emerald-50/50 py-8 px-4 text-center space-y-1.5">
            <CheckCircle2 className="w-8 h-8 text-emerald-700 mx-auto" />
            <p className="font-display text-sm font-extrabold text-black m-0">
              الطالب ملتزم بالدوام الكامل — لا توجد غيابات أو إجازات مسجلة
            </p>
            <p className="text-xs text-neutral-700 m-0">
              جميع أيام الدوام الدراسي مسجلة كحضور منتظم تلقائياً.
            </p>
          </div>
        ) : summary.days.length > 0 ? (
          <table className="w-full table-fixed border-collapse text-center text-[11px] leading-snug">
            <thead>
              <tr className="bg-[#E5E7EB] text-black">
                <th className="border border-black text-center align-middle font-bold w-[24px] py-1.5 px-1">
                  ت
                </th>
                <th className="border border-black text-center align-middle font-bold w-[68px] py-1.5 px-1">
                  اليوم
                </th>
                <th className="border border-black text-center align-middle font-bold w-[82px] py-1.5 px-1">
                  التاريخ
                </th>
                {lessonNumbers.map((lNum) => (
                  <th
                    key={lNum}
                    className="border border-black text-center align-middle font-bold w-[30px] py-1.5 px-0.5"
                  >
                    د{lNum}
                  </th>
                ))}
                <th className="border border-black text-center align-middle font-bold w-[96px] py-1.5 px-1">
                  الاحتساب
                </th>
                <th className="border border-black text-center align-middle font-bold py-1.5 px-1.5">
                  السبب والملاحظة
                </th>
              </tr>
            </thead>
            <tbody>
              {summary.days.map((day, idx) => {
                const impactLabel = day.countedAsFullDay
                  ? `يوم كامل (${day.absentLessonCount}د)`
                  : day.partialAbsentLessons > 0
                    ? `${day.partialAbsentLessons} دروس غياب`
                    : 'إجازة (لا تُحسب)';
                const detailReason = [day.reasonsText, day.notes].filter(Boolean).join(' — ');
                return (
                  <tr
                    key={day.date}
                    className={idx % 2 === 0 ? 'bg-white' : 'bg-[#F9FAFB]'}
                  >
                    <td className="border border-black text-center align-middle tabular-nums font-semibold py-1.5 px-1">
                      {idx + 1}
                    </td>
                    <td className="border border-black text-center align-middle font-bold py-1.5 px-1">
                      {day.dayName}
                    </td>
                    <td className="border border-black text-center align-middle font-mono tabular-nums font-semibold py-1.5 px-1">
                      {day.date}
                    </td>
                    {day.lessons.map((l) => (
                      <td
                        key={l.lessonNumber}
                        title={
                          l.status === 'absent'
                            ? `غياب${l.reason ? ` (${l.reason})` : ''}`
                            : l.status === 'leave'
                              ? `إجازة${l.reason ? ` (${l.reason})` : ''}`
                              : 'حاضر'
                        }
                        className="border border-black text-center align-middle py-1 px-0.5 font-extrabold"
                      >
                        {l.status === 'absent' ? (
                          <span className="inline-block px-1 py-0.5 rounded bg-red-100 text-[#B91C1C]">
                            غ
                          </span>
                        ) : l.status === 'leave' ? (
                          <span className="inline-block px-1 py-0.5 rounded bg-sky-100 text-sky-900">
                            ج
                          </span>
                        ) : (
                          <span className="text-neutral-500 font-normal">ح</span>
                        )}
                      </td>
                    ))}
                    <td className="border border-black text-center align-middle font-bold py-1.5 px-1">
                      <span
                        className={
                          day.countedAsFullDay || day.partialAbsentLessons > 0
                            ? 'text-[#B91C1C]'
                            : 'text-sky-900'
                        }
                      >
                        {impactLabel}
                      </span>
                    </td>
                    <td className="border border-black text-center align-middle py-1.5 px-1.5 break-words">
                      {detailReason || '—'}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : null}

        <div className="flex flex-wrap items-center justify-center gap-4 text-[10.5px] font-bold text-neutral-700 pt-1">
          <span>
            <span className="inline-block px-1.5 py-0.5 rounded bg-red-100 text-[#B91C1C] ml-1">
              غ
            </span>
            غياب غير مبرر / منقطع
          </span>
          <span>
            <span className="inline-block px-1.5 py-0.5 rounded bg-sky-100 text-sky-900 ml-1">
              ج
            </span>
            إجازة رسمية أو مرضية (لا تُحسب غياباً)
          </span>
          <span>
            <span className="inline-block px-1.5 py-0.5 text-neutral-500 ml-1">ح</span>
            حضور منتظم
          </span>
        </div>
      </div>

      <footer className="pt-2 border-t border-black flex items-end justify-between gap-4">
        <div className="text-[10.5px] text-neutral-700 leading-relaxed max-w-[58%]">
          <p className="font-bold text-black m-0">{report.schoolName}</p>
          <p className="m-0">{report.footerText}</p>
        </div>
        <PrincipalSignature compact />
      </footer>
    </article>
  );
}

export function AttendanceReportCard({
  report,
  onReset,
  onSwitchToGrades,
}: {
  report: PublicAttendanceReport;
  onReset?: () => void;
  onSwitchToGrades?: () => void;
}) {
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const [busyAction, setBusyAction] = useState<'print' | 'pdf' | 'docx' | 'png' | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);

  const baseName = `سجل-غياب-${report.student.fullName}-${report.academicYear}`.replace(
    /[\\/:*?"<>|]/g,
    '_'
  );

  const runImageAction = async (kind: 'print' | 'pdf' | 'docx' | 'png') => {
    const el = sheetRef.current;
    if (!el) return;
    setExportError(null);
    setBusyAction(kind);
    try {
      if (kind === 'print') {
        await printElementsAsImages([el], 'portrait');
      } else if (kind === 'pdf') {
        await exportElementsAsPdf([el], `${baseName}.pdf`, 'portrait', { marginMm: 5 });
      } else if (kind === 'docx') {
        await exportElementsAsDocx([el], `${baseName}.docx`, 'portrait', { marginMm: 5 });
      } else {
        await exportElementsAsPngFiles([el], baseName);
      }
    } catch (err: any) {
      setExportError(err?.message || 'تعذر تجهيز ملف الطباعة المصوّر.');
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="no-print bg-white border border-slate-200 rounded-xl p-3.5 sm:p-4 flex flex-wrap items-center justify-between gap-3 shadow-xs">
        <div className="flex items-center gap-2.5">
          {report.summary.warningLevel === 'none' ? (
            <Award className="w-5 h-5 text-emerald-700 shrink-0" />
          ) : (
            <AlertTriangle
              className={`w-5 h-5 shrink-0 ${
                report.summary.warningLevel === 'warning3'
                  ? 'text-red-700'
                  : report.summary.warningLevel === 'warning2'
                    ? 'text-orange-600'
                    : 'text-amber-600'
              }`}
            />
          )}
          <div>
            <p className="text-xs sm:text-sm font-extrabold text-[#0B1F3A]">
              {report.student.fullName} — {report.summary.warningLabel}
            </p>
            <p className="text-[11px] text-slate-600 tabular-nums">
              الغياب المحتسب:{' '}
              <strong>
                {formatAbsenceDurationArabic(
                  report.summary.effectiveAbsentDays,
                  report.summary.remainingAbsentLessons
                )}
              </strong>{' '}
              · أيام كاملة: <strong>{report.summary.fullAbsentDays}</strong> · دروس (دون يوم كامل):{' '}
              <strong>{report.summary.partialAbsentLessonsTotal}</strong>
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <ActionMenu
            label={
              busyAction
                ? 'جاري تجهيز البطاقة...'
                : 'طباعة وتصدير بطاقة الغياب (صورة)'
            }
            icon={Printer}
            variant="navy"
            disabled={busyAction !== null}
            items={[
              {
                id: 'att-print',
                label: 'طباعة مباشرة كصورة A4',
                description: 'تطابق تام مع التخطيط الظاهر على الشاشة',
                icon: Printer,
                tone: 'primary',
                onClick: () => void runImageAction('print'),
              },
              {
                id: 'att-pdf',
                label: 'تنزيل بصيغة PDF مصوّر',
                description: 'وثيقة PDF جاهزة للحفظ والمشاركة',
                icon: FileText,
                onClick: () => void runImageAction('pdf'),
              },
              {
                id: 'att-docx',
                label: 'تنزيل بصيغة Word (.docx)',
                description: 'مستند وورد يتضمن الورقة كصورة عالية الدقة',
                icon: FileText,
                onClick: () => void runImageAction('docx'),
              },
              {
                id: 'att-png',
                label: 'حفظ كصورة عادية (PNG)',
                description: 'ملف صورة عالي الدقة للطباعة أو الإرسال',
                icon: ImageDown,
                dividerBefore: true,
                onClick: () => void runImageAction('png'),
              },
            ]}
          />

          {onSwitchToGrades && (
            <button
              type="button"
              onClick={onSwitchToGrades}
              className="min-h-[44px] px-3.5 py-2 text-xs sm:text-sm font-bold text-[#1E4E8C] bg-sky-50 hover:bg-sky-100 border border-sky-200 rounded-lg cursor-pointer"
            >
              عرض كشف الدرجات
            </button>
          )}

          {onReset && (
            <button
              type="button"
              onClick={onReset}
              className="min-h-[44px] inline-flex items-center gap-1.5 px-3.5 py-2 text-xs sm:text-sm font-bold text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded-lg cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" />
              <span>استعلام جديد</span>
            </button>
          )}
        </div>
      </div>

      {exportError && (
        <div role="alert" className="no-print p-3 rounded-lg bg-red-50 border border-red-200 text-red-800 text-xs sm:text-sm">
          {exportError}
        </div>
      )}

      <div className="print-sheet-wrapper pb-2">
        <ResponsiveSheetFrame>
          <StudentAttendanceSheet
            report={report}
            sheetRef={(el) => {
              sheetRef.current = el;
            }}
          />
        </ResponsiveSheetFrame>
      </div>
    </div>
  );
}

export function AttendanceRosterSheet({
  summaries,
  config,
  schoolMeta,
  scopeLabel,
  pageIdx,
  totalPages,
  sheetRef,
}: {
  summaries: StudentAttendanceSummary[];
  config: AttendanceConfig;
  schoolMeta: {
    republicHeader: string;
    ministryHeader: string;
    directorate: string;
    schoolName: string;
    emblemUrl: string;
    academicYear: string;
  };
  scopeLabel: string;
  pageIdx: number;
  totalPages: number;
  sheetRef?: (el: HTMLDivElement | null) => void;
}) {
  return (
    <div
      ref={sheetRef}
      dir="rtl"
      className={`group-print-sheet a4-portrait-sheet mx-auto border-2 border-black bg-white text-black px-3 py-3 print:px-[3mm] print:py-[2.5mm] flex flex-col justify-between shadow-md ${
        pageIdx < totalPages - 1 ? 'print-page-break print:break-after-page' : ''
      }`}
    >
      <div className="w-full mx-auto space-y-1.5">
        <OfficialSheetHeader
          density="roster"
          republicHeader={schoolMeta.republicHeader}
          ministryHeader={schoolMeta.ministryHeader}
          directorate={schoolMeta.directorate}
          schoolName={schoolMeta.schoolName}
          emblemUrl={schoolMeta.emblemUrl}
          metaItems={[
            <span key="y" className="font-semibold text-black">
              العام الدراسي:{' '}
              <span dir="ltr" className="font-bold tabular-nums whitespace-nowrap">
                {schoolMeta.academicYear}
              </span>
            </span>,
            <span key="s" className="font-semibold text-black">
              النطاق: <span className="font-bold">{scopeLabel}</span>
            </span>,
            <span key="r" className="font-semibold text-black">
              الضابط: كل <span className="font-bold tabular-nums">{config.absentLessonsToFullDay}</span>{' '}
              دروس = يوم (أول {config.warning1Days} / ثانٍ {config.warning2Days} / ثالث نهائي{' '}
              {config.warning3Days})
            </span>,
          ]}
        />

        <div className="text-center py-0.5 bg-[#F3F4F6] border border-black">
          <h2 className="font-display text-[11px] font-extrabold text-black text-center m-0">
            قائمة خلاصة الغيابات والإنذارات — {scopeLabel}
            {totalPages > 1 ? ` (صفحة ${pageIdx + 1} من ${totalPages})` : ''}
          </h2>
        </div>

        <div className="w-full">
          <table className="w-full table-fixed border-collapse text-center text-[7.8px] leading-[1.2]">
            <thead>
              <tr className="bg-[#E5E7EB] text-black">
                <th className="border border-black text-center align-middle font-bold w-[20px] py-1 px-0.5">
                  ت
                </th>
                <th className="border border-black text-center align-middle font-bold w-[120px] py-1 px-1">
                  اسم الطالب
                </th>
                <th className="border border-black text-center align-middle font-bold w-[60px] py-1 px-0.5">
                  رقم الهوية
                </th>
                <th className="border border-black text-center align-middle font-bold w-[70px] py-1 px-0.5">
                  الصف والشعبة
                </th>
                <th className="border border-black text-center align-middle font-bold w-[38px] py-1 px-0.5">
                  أيام كاملة
                </th>
                <th className="border border-black text-center align-middle font-bold w-[46px] py-1 px-0.5">
                  دروس دون يوم
                </th>
                <th className="border border-black text-center align-middle font-bold w-[72px] py-1 px-0.5">
                  الغياب المحتسب
                </th>
                <th className="border border-black text-center align-middle font-bold w-[52px] py-1 px-0.5">
                  الإجازات
                </th>
                <th className="border border-black text-center align-middle font-bold w-[78px] py-1 px-0.5">
                  حالة الإنذار
                </th>
                <th className="border border-black text-center align-middle font-bold w-[42px] py-1 px-0.5">
                  حالة النشر
                </th>
              </tr>
            </thead>
            <tbody>
              {summaries.map((sum, idx) => {
                const slot = pageIdx * 32 + idx + 1;
                const warnClass =
                  sum.warningLevel === 'warning3'
                    ? 'font-extrabold text-[#991B1B] bg-red-100'
                    : sum.warningLevel === 'warning2'
                      ? 'font-extrabold text-orange-900 bg-orange-50'
                      : sum.warningLevel === 'warning1'
                        ? 'font-extrabold text-amber-900 bg-amber-50'
                        : 'font-semibold text-emerald-900';
                const pubLabel =
                  sum.publishStatus === 'published'
                    ? 'منشور'
                    : sum.publishStatus === 'mixed'
                      ? 'جزئي'
                      : sum.publishStatus === 'draft'
                        ? 'مسودة'
                        : '—';
                return (
                  <tr key={sum.studentId} className={idx % 2 === 0 ? 'bg-white' : 'bg-[#F9FAFB]'}>
                    <td className="border border-black text-center align-middle tabular-nums font-semibold py-0.5 px-0.5">
                      {slot}
                    </td>
                    <td className="border border-black text-center align-middle font-bold py-0.5 px-1 truncate">
                      {sum.fullName}
                    </td>
                    <td className="border border-black text-center align-middle font-mono tabular-nums py-0.5 px-0.5">
                      {sum.inquiryCode}
                    </td>
                    <td className="border border-black text-center align-middle py-0.5 px-0.5 truncate">
                      {sum.className} ({sum.sectionName})
                    </td>
                    <td className="border border-black text-center align-middle font-bold tabular-nums py-0.5 px-0.5">
                      {sum.fullAbsentDays}
                    </td>
                    <td className="border border-black text-center align-middle font-bold tabular-nums py-0.5 px-0.5">
                      {sum.partialAbsentLessonsTotal}
                    </td>
                    <td className="border border-black text-center align-middle font-extrabold tabular-nums py-0.5 px-0.5">
                      {formatAbsenceDurationArabic(
                        sum.effectiveAbsentDays,
                        sum.remainingAbsentLessons
                      )}
                    </td>
                    <td className="border border-black text-center align-middle tabular-nums text-sky-900 py-0.5 px-0.5">
                      {sum.leaveDaysCount}ي{sum.totalLeaveLessons > 0 ? ` / ${sum.totalLeaveLessons}د` : ''}
                    </td>
                    <td className={`border border-black text-center align-middle py-0.5 px-0.5 ${warnClass}`}>
                      {sum.warningLabel}
                    </td>
                    <td className="border border-black text-center align-middle font-semibold py-0.5 px-0.5">
                      {pubLabel}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <footer className="pt-0.5 text-center">
          <PrincipalSignature density="roster" />
        </footer>
      </div>
    </div>
  );
}
