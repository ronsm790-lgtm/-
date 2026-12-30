import { useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { FileText, ImageDown, Layers, Printer, RotateCcw } from 'lucide-react';
import {
  exportElementsAsDocx,
  exportElementsAsPdf,
  exportElementsAsPngFiles,
  printElementsAsImages,
} from '../lib/exportImage.ts';
import { computeAllResultsCardLayout } from '../lib/reportCardLayout.ts';
import type { AllPublishedReportCard, PublicReportCard } from '../types/school.ts';
import { ActionMenu, type ActionMenuItem } from './ui/ActionMenu.tsx';
import { ResponsiveSheetFrame } from './ui/ResponsiveSheetFrame.tsx';

function formatScoreCell(
  score: number | null,
  blankWhenNull = false,
  sizeClass = 'print-number text-sm sm:text-[15px]'
) {
  if (score === null) {
    return blankWhenNull ? null : <span className="text-neutral-400 font-normal print-number">—</span>;
  }
  return (
    <span className={`tabular-nums leading-none font-extrabold text-black ${sizeClass}`}>
      {score}
    </span>
  );
}

function getScoreCellBg(score: number | null, defaultBg = ''): string {
  if (score !== null && score < 50) return 'bg-[#FEE2E2]';
  return defaultBg;
}

export function PrincipalSignature({
  compact = false,
  density,
}: {
  compact?: boolean;
  density?: 'default' | 'compact' | 'roster';
}) {
  const mode = density ?? (compact ? 'compact' : 'default');
  const fontHook = mode === 'roster' ? 'print-dense-footer' : 'print-footer';
  return (
    <div
      className={`${
        mode === 'roster'
          ? 'pt-0.5 text-[10.5px] leading-tight'
          : mode === 'compact'
            ? 'pt-1 text-xs'
            : 'pt-2 text-xs sm:text-sm'
      } ${fontHook} flex flex-col items-center justify-center text-center font-bold text-black`}
    >
      <p className={`m-0 ${fontHook}`}>مدير المدرسة</p>
      <p className={`m-0 mt-0.5 font-extrabold ${fontHook}`}>الأستاذ عدي عبدالكاظم</p>
      <div
        className={`w-40 mx-auto border-b border-dashed border-black ${
          mode === 'roster' ? 'card-sig-line mt-2.5' : mode === 'compact' ? 'mt-4' : 'mt-6'
        }`}
      />
    </div>
  );
}

export interface OfficialSheetHeaderProps {
  republicHeader: string;
  ministryHeader: string;
  directorate: string;
  schoolName: string;
  emblemUrl: string;
  metaItems?: ReactNode[];
  metaLines?: ReactNode;
  compact?: boolean;
  density?: 'default' | 'compact' | 'roster';
}

export function OfficialSheetHeader({
  republicHeader,
  ministryHeader,
  directorate,
  schoolName,
  emblemUrl,
  metaItems,
  metaLines,
  compact = false,
  density,
}: OfficialSheetHeaderProps) {
  const mode = density ?? (compact ? 'compact' : 'default');
  const logoSizeClass =
    mode === 'roster'
      ? 'w-[66px] h-[66px]'
      : mode === 'compact'
        ? 'w-[78px] h-[78px]'
        : 'w-[88px] h-[88px]';
  const cellPadClass =
    mode === 'roster' ? 'pb-2 px-2' : mode === 'compact' ? 'pb-3 px-2' : 'pb-3.5 px-2';
  const rowPadClass = mode === 'roster' ? 'py-[1.5px]' : 'py-[2.5px]';
  const rightLineClass =
    mode === 'roster'
      ? 'print-dense-text text-[11px] leading-[1.45]'
      : mode === 'compact'
        ? 'print-text-sm text-xs leading-[1.55]'
        : 'print-text text-[13px] sm:text-sm leading-[1.6]';
  const schoolTitleClass =
    mode === 'roster'
      ? 'print-dense-heading text-xs font-extrabold leading-[1.45]'
      : mode === 'compact'
        ? 'print-subheading text-sm font-extrabold leading-[1.55]'
        : 'print-heading text-[15px] sm:text-base font-extrabold leading-[1.6]';
  const leftTextClass =
    mode === 'roster'
      ? 'print-dense-text text-[10.5px] leading-[1.45]'
      : mode === 'compact'
        ? 'print-text-sm text-xs leading-[1.6]'
        : 'print-text-sm text-xs sm:text-[13px] leading-[1.65]';

  return (
    <header className="w-full border-b-2 border-black text-center">
      <table className="w-full table-fixed border-collapse">
        <tbody>
          <tr>
            <td className={`w-[39%] align-middle text-center ${cellPadClass}`}>
              <table className="w-full border-collapse font-display text-black">
                <tbody>
                  <tr>
                    <td className={`${rowPadClass} text-center align-middle`}>
                      <span className={`block ${rightLineClass} font-bold`}>{republicHeader}</span>
                    </td>
                  </tr>
                  <tr>
                    <td className={`${rowPadClass} text-center align-middle`}>
                      <span className={`block ${rightLineClass} font-bold`}>{ministryHeader}</span>
                    </td>
                  </tr>
                  <tr>
                    <td className={`${rowPadClass} text-center align-middle`}>
                      <span className={`block ${rightLineClass} font-semibold`}>{directorate}</span>
                    </td>
                  </tr>
                  <tr>
                    <td className={`${rowPadClass} pt-1 text-center align-middle`}>
                      <span className={`block ${schoolTitleClass}`}>{schoolName}</span>
                    </td>
                  </tr>
                </tbody>
              </table>
            </td>

            <td className={`w-[22%] align-middle text-center ${cellPadClass}`}>
              <div
                className={`${logoSizeClass} ${mode === 'roster' ? 'card-logo' : ''} mx-auto rounded-full overflow-hidden border-[1.5px] border-black bg-white`}
              >
                <img
                  src={emblemUrl}
                  alt={`شعار ${schoolName}`}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover scale-[1.06] block"
                />
              </div>
            </td>

            <td className={`w-[39%] align-middle text-center ${cellPadClass}`}>
              {metaItems && metaItems.length > 0 ? (
                <table className={`w-full border-collapse text-black ${leftTextClass}`}>
                  <tbody>
                    {metaItems.map((item, idx) => (
                      <tr key={idx}>
                        <td className={`${rowPadClass} ${leftTextClass} text-center align-middle`}>{item}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <div className={`space-y-1.5 ${leftTextClass} text-black`}>{metaLines}</div>
              )}
            </td>
          </tr>
        </tbody>
      </table>
    </header>
  );
}

interface StudentMetaStripProps {
  fullName: string;
  inquiryCode: string;
  className: string;
  sectionName: string;
  compact?: boolean;
}

function StudentMetaStrip({
  fullName,
  inquiryCode,
  className,
  sectionName,
  compact = false,
}: StudentMetaStripProps) {
  return (
    <div
      dir="rtl"
      className={`w-full border-y border-black/40 ${compact ? 'py-1 px-2' : 'py-2.5 px-2'}`}
    >
      <table className="w-full table-fixed border-collapse text-center text-sm">
        <tbody>
          <tr>
            <td className="w-[38%] align-middle px-1.5">
              <div
                className={`${compact ? 'mb-0 card-meta-label' : 'mb-1 print-text-sm'} text-[11px] font-semibold text-neutral-600 leading-tight`}
              >
                اسم الطالب
              </div>
              <div
                className={`${compact ? 'card-meta-value' : 'print-text'} font-extrabold text-black leading-tight`}
              >
                {fullName}
              </div>
            </td>
            <td className="w-[22%] align-middle px-1.5">
              <div
                className={`${compact ? 'mb-0 card-meta-label' : 'mb-1 print-text-sm'} text-[11px] font-semibold text-neutral-600 leading-tight`}
              >
                رقم الهوية الوطنية
              </div>
              <div
                className={`${compact ? 'card-meta-number' : 'print-number'} font-mono font-bold text-black tabular-nums leading-tight`}
              >
                {inquiryCode}
              </div>
            </td>
            <td className="w-[25%] align-middle px-1.5">
              <div
                className={`${compact ? 'mb-0 card-meta-label' : 'mb-1 print-text-sm'} text-[11px] font-semibold text-neutral-600 leading-tight`}
              >
                الصف الدراسي
              </div>
              <div
                className={`${compact ? 'card-meta-value' : 'print-text'} font-bold text-black leading-tight`}
              >
                {className}
              </div>
            </td>
            <td className="w-[15%] align-middle px-1.5">
              <div
                className={`${compact ? 'mb-0 card-meta-label' : 'mb-1 print-text-sm'} text-[11px] font-semibold text-neutral-600 leading-tight`}
              >
                الشعبة
              </div>
              <div
                className={`${compact ? 'card-meta-value' : 'print-text'} font-bold text-black leading-tight`}
              >
                {sectionName}
              </div>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}

export function SingleReportSheet({ report }: { report: PublicReportCard }) {
  return (
    <div
      dir="rtl"
      className="print-a4-root print-sheet a4-sheet mx-auto border-2 border-black p-5 print:p-3 shadow-md bg-white text-black flex flex-col"
    >
      <div className="border border-black p-6 print:p-4 flex-1 flex flex-col justify-between gap-6 print:gap-3">
        <div className="space-y-5 print:space-y-3">
          <OfficialSheetHeader
            republicHeader={report.republicHeader}
            ministryHeader={report.ministryHeader}
            directorate={report.directorate}
            schoolName={report.schoolName}
            emblemUrl={report.emblemUrl}
            metaItems={[
              <span key="year" className="font-semibold text-black print-text-sm">
                العام الدراسي:{' '}
                <span dir="ltr" className="print-number-sm font-bold text-black tabular-nums whitespace-nowrap">
                  {report.academicYear}
                </span>
              </span>,
              <span key="exam" className="font-semibold text-black print-text">
                الامتحان: <span className="font-extrabold text-black print-text">{report.examName}</span>
              </span>,
              ...(report.issuedAt
                ? [
                    <span key="date" className="font-semibold text-black print-text-sm">
                      التاريخ:{' '}
                      <span dir="ltr" className="print-number-sm font-bold text-black tabular-nums whitespace-nowrap">
                        {report.issuedAt.slice(0, 10)}
                      </span>
                    </span>,
                  ]
                : []),
            ]}
          />

          <div className="text-center py-2 bg-[#F3F4F6] border border-black">
            <h2 className="print-heading font-display text-lg sm:text-xl font-extrabold text-black text-center">
              كشف درجات الطالب — {report.examName}
            </h2>
          </div>

          <StudentMetaStrip
            fullName={report.student.fullName}
            inquiryCode={report.student.inquiryCode}
            className={report.student.className}
            sectionName={report.student.sectionName}
          />

          <table className="w-full border-collapse text-base text-center">
            <thead>
              <tr className="bg-[#E5E7EB] text-black">
                <th className="print-text-lg border border-black px-2.5 py-3 text-center w-14 font-extrabold">ت</th>
                <th className="print-text-lg border border-black px-4 py-3 text-center font-extrabold">
                  المادة الدراسية
                </th>
                <th className="print-text-lg border border-black px-3 py-3 text-center w-32 font-extrabold">
                  الدرجة
                </th>
                {report.hasNotesColumn && (
                  <th className="print-text-lg border border-black px-3 py-3 text-center font-extrabold">
                    الملاحظات
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {report.rows.map((row, idx) => (
                <tr key={row.subjectId} className={idx % 2 === 0 ? 'bg-white' : 'bg-[#F9FAFB]'}>
                  <td className="print-number-sm border border-black px-2.5 py-3 text-center tabular-nums font-bold text-sm">
                    {row.sequence}
                  </td>
                  <td className="print-text-lg border border-black px-4 py-3 text-center font-extrabold text-black">
                    {row.subjectName}
                  </td>
                  <td
                    className={`border border-black px-3 py-3 text-center ${getScoreCellBg(row.score)}`}
                  >
                    {formatScoreCell(row.score, true, 'print-number-lg text-xl sm:text-2xl')}
                  </td>
                  {report.hasNotesColumn && (
                    <td className="print-text-sm border border-black px-3 py-3 text-center text-xs sm:text-sm text-black">
                      {row.notes}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <footer className="pt-4 space-y-4 text-center">
          <PrincipalSignature />

          {report.footerText && (
            <div className="print-footer border-t border-black pt-3 text-center text-xs text-black leading-relaxed">
              {report.footerText}
            </div>
          )}
        </footer>
      </div>
    </div>
  );
}

export function AllResultsReportSheet({ allReport }: { allReport: AllPublishedReportCard }) {
  const { iraqiRows, iraqiSummary } = allReport;
  const isMinisterial = Boolean(allReport.isMinisterial);
  const r1Text = iraqiSummary.round1Result;
  const r1Tone =
    r1Text === 'ناجح'
      ? 'text-emerald-800'
      : r1Text === 'راسب'
        ? 'text-[#DC2626]'
        : 'text-black';

  const ministerialText = iraqiSummary.ministerialResultText || '';
  const ministerialTone =
    iraqiSummary.ministerialDecision === 'qualified'
      ? 'text-emerald-800'
      : iraqiSummary.ministerialDecision === 'not_qualified'
        ? 'text-[#DC2626]'
        : 'text-black';

  const layout = computeAllResultsCardLayout(iraqiRows.length, isMinisterial);
  const dynamicCardVars = {
    '--card-row-h': `${layout.rowHeightPx}px`,
    '--card-summary-h': `${layout.summaryBarHeightPx}px`,
    '--card-cell-py': `${layout.cellPadYPx}px`,
    '--card-thead-py': `${layout.theadPadYPx}px`,
    '--card-meta-label-fs': `${layout.metaLabelFontPx}px`,
    '--card-meta-value-fs': `${layout.metaValueFontPx}px`,
    '--card-th-fs': `${layout.thFontPx}px`,
    '--card-th-subject-fs': `${layout.thSubjectFontPx}px`,
    '--card-th-sub-fs': `${layout.thSubFontPx}px`,
    '--card-subject-fs': `${layout.subjectFontPx}px`,
    '--card-num-sm-fs': `${layout.numSmFontPx}px`,
    '--card-num-fs': `${layout.numFontPx}px`,
    '--card-num-lg-fs': `${layout.numLgFontPx}px`,
    '--card-note-fs': `${layout.noteFontPx}px`,
    '--card-summary-fs': `${layout.summaryFontPx}px`,
    '--card-footer-fs': `${layout.footerFontPx}px`,
    '--card-logo-size': `${layout.logoSizePx}px`,
    '--card-sig-gap': `${layout.signatureGapPx}px`,
  } as CSSProperties;

  return (
    <div
      dir="rtl"
      style={dynamicCardVars}
      data-subject-count={layout.subjectCount}
      className="print-a4-root print-sheet a4-landscape-sheet all-results-landscape-sheet mx-auto border-2 border-black p-2.5 print:p-2 shadow-md bg-white text-black flex flex-col"
    >
      <div className="border-[1.5px] border-black px-3 py-2 print:px-2.5 print:py-2 flex flex-col gap-2 print:gap-1.5 bg-white text-black">
        <div className="space-y-1.5 print:space-y-1">
          <OfficialSheetHeader
            density="roster"
            republicHeader={allReport.republicHeader}
            ministryHeader={allReport.ministryHeader}
            directorate={allReport.directorate}
            schoolName={allReport.schoolName}
            emblemUrl={allReport.emblemUrl}
            metaItems={[
              <span key="year" className="font-semibold text-black card-meta-value">
                العام الدراسي:{' '}
                <span dir="ltr" className="card-meta-number font-bold text-black tabular-nums whitespace-nowrap">
                  {allReport.academicYear}
                </span>
              </span>,
              <span key="title" className="font-semibold text-black card-meta-value">
                بطاقة الدرجات المدرسية:{' '}
                <span className="font-extrabold text-black card-meta-value">
                  {isMinisterial ? 'السادس الإعدادي (وزاري)' : 'المرحلة الإعدادية'}
                </span>
              </span>,
            ]}
          />

          <StudentMetaStrip
            compact
            fullName={allReport.student.fullName}
            inquiryCode={allReport.student.inquiryCode}
            className={allReport.student.className}
            sectionName={allReport.student.sectionName}
          />

          <table className="w-full table-fixed border-collapse text-center card-table">
            <thead>
              <tr className="bg-[#E5E7EB] text-black">
                <th rowSpan={2} className="card-th border border-black px-1 py-1 text-center w-[34px] font-extrabold">
                  ت
                </th>
                <th
                  rowSpan={2}
                  className="card-th-subject border border-black px-1.5 py-1 text-center font-extrabold w-[150px]"
                >
                  المواد الدراسية
                </th>
                <th colSpan={3} className="card-th border border-black px-1 py-1 text-center font-extrabold">
                  الفصل الأول
                </th>
                <th rowSpan={2} className="card-th border border-black px-1 py-1 text-center font-extrabold w-[66px]">
                  نصف السنة
                </th>
                <th colSpan={3} className="card-th border border-black px-1 py-1 text-center font-extrabold">
                  الفصل الثاني
                </th>
                <th
                  rowSpan={2}
                  className="card-th border border-black px-1 py-1 text-center font-extrabold w-[68px] bg-[#D1D5DB]"
                >
                  السعي السنوي
                </th>
                {isMinisterial ? (
                  <th
                    rowSpan={2}
                    className="card-th border border-black px-1.5 py-1 text-center font-extrabold w-[88px] bg-[#D1D5DB]"
                  >
                    التأهيل
                  </th>
                ) : (
                  <>
                    <th rowSpan={2} className="card-th border border-black px-1 py-1 text-center font-extrabold w-[70px]">
                      الامتحان النهائي
                    </th>
                    <th
                      rowSpan={2}
                      className="card-th border border-black px-1 py-1 text-center font-extrabold w-[68px] bg-[#D1D5DB]"
                    >
                      الدرجة النهائية
                    </th>
                  </>
                )}
                <th
                  rowSpan={2}
                  className="card-th border border-black px-1.5 py-1 text-center font-extrabold"
                >
                  الملاحظات
                </th>
              </tr>
              <tr className="bg-[#F3F4F6] text-black">
                <th className="card-th-sub border border-black px-0.5 py-1 text-center font-extrabold w-[60px] leading-tight">
                  الشهر الأول
                </th>
                <th className="card-th-sub border border-black px-0.5 py-1 text-center font-extrabold w-[60px] leading-tight">
                  الشهر الثاني
                </th>
                <th className="card-th-sub border border-black px-0.5 py-1 text-center font-extrabold w-[68px] leading-tight bg-[#E5E7EB]">
                  سعي الفصل الأول
                </th>
                <th className="card-th-sub border border-black px-0.5 py-1 text-center font-extrabold w-[60px] leading-tight">
                  الشهر الأول
                </th>
                <th className="card-th-sub border border-black px-0.5 py-1 text-center font-extrabold w-[60px] leading-tight">
                  الشهر الثاني
                </th>
                <th className="card-th-sub border border-black px-0.5 py-1 text-center font-extrabold w-[68px] leading-tight bg-[#E5E7EB]">
                  سعي الفصل الثاني
                </th>
              </tr>
            </thead>
            <tbody>
              {iraqiRows.map((row, idx) => {
                const isExempt = Boolean(row.isIndividualExempt || row.isGeneralExempt);
                const isSecondRoundUpdated = Boolean(row.isSecondRoundUpdated);
                const rowBg = isSecondRoundUpdated
                  ? 'bg-amber-50/80'
                  : isExempt
                    ? 'bg-emerald-50/50'
                    : idx % 2 === 0
                      ? 'bg-white'
                      : 'bg-[#F9FAFB]';
                const qual = row.ministerialQualification;
                return (
                  <tr key={row.subjectId} className={rowBg}>
                    <td className="card-num-sm border border-black px-0.5 py-[3px] text-center tabular-nums font-bold">
                      {row.sequence}
                    </td>
                    <td className="card-subject border border-black px-2 py-[3px] text-center font-extrabold text-black">
                      {row.subjectName}
                    </td>
                    <td
                      className={`border border-black px-0.5 py-[3px] text-center ${getScoreCellBg(
                        row.sem1Month1
                      )}`}
                    >
                      {formatScoreCell(row.sem1Month1, true, 'card-num')}
                    </td>
                    <td
                      className={`border border-black px-0.5 py-[3px] text-center ${getScoreCellBg(
                        row.sem1Month2
                      )}`}
                    >
                      {formatScoreCell(row.sem1Month2, true, 'card-num')}
                    </td>
                    <td
                      className={`border border-black px-0.5 py-[3px] text-center ${getScoreCellBg(
                        row.sem1Average,
                        'bg-[#F3F4F6]'
                      )}`}
                    >
                      {formatScoreCell(row.sem1Average, true, 'card-num')}
                    </td>
                    <td
                      className={`border border-black px-0.5 py-[3px] text-center ${getScoreCellBg(
                        row.midyear
                      )}`}
                    >
                      {formatScoreCell(row.midyear, true, 'card-num')}
                    </td>
                    <td
                      className={`border border-black px-0.5 py-[3px] text-center ${getScoreCellBg(
                        row.sem2Month1
                      )}`}
                    >
                      {formatScoreCell(row.sem2Month1, true, 'card-num')}
                    </td>
                    <td
                      className={`border border-black px-0.5 py-[3px] text-center ${getScoreCellBg(
                        row.sem2Month2
                      )}`}
                    >
                      {formatScoreCell(row.sem2Month2, true, 'card-num')}
                    </td>
                    <td
                      className={`border border-black px-0.5 py-[3px] text-center ${getScoreCellBg(
                        row.sem2Average,
                        'bg-[#F3F4F6]'
                      )}`}
                    >
                      {formatScoreCell(row.sem2Average, true, 'card-num')}
                    </td>
                    <td
                      className={`border border-black px-0.5 py-[3px] text-center ${getScoreCellBg(
                        row.annualEffort,
                        'bg-[#F3F4F6]'
                      )}`}
                    >
                      {formatScoreCell(row.annualEffort, true, 'card-num-lg')}
                    </td>
                    {isMinisterial ? (
                      <td className="card-note border border-black px-1 py-[3px] text-center bg-[#E5E7EB] whitespace-nowrap">
                        {qual === 'qualified' ? (
                          <span className="font-extrabold text-emerald-800">مؤهل</span>
                        ) : qual === 'not_qualified' ? (
                          <span className="font-extrabold text-[#DC2626]">غير مؤهل</span>
                        ) : (
                          ''
                        )}
                      </td>
                    ) : (
                      <>
                        <td
                          className={`border border-black px-0.5 py-[3px] text-center ${
                            isExempt ? '' : getScoreCellBg(row.finalExam)
                          }`}
                        >
                          {isExempt ? (
                            <span className="card-note font-extrabold text-emerald-800">معفو</span>
                          ) : (
                            formatScoreCell(row.finalExam, true, 'card-num')
                          )}
                        </td>
                        <td
                          className={`border border-black px-0.5 py-[3px] text-center ${getScoreCellBg(
                            row.finalGrade,
                            isSecondRoundUpdated ? 'bg-amber-100/80' : 'bg-[#E5E7EB]'
                          )}`}
                        >
                          {formatScoreCell(row.finalGrade, true, 'card-num-lg')}
                        </td>
                      </>
                    )}
                    <td className="card-note border border-black px-1.5 py-[3px] text-center text-black">
                      {[
                        row.isGeneralExempt
                          ? 'إعفاء عام'
                          : row.isIndividualExempt
                            ? 'إعفاء فردي'
                            : '',
                        row.isSecondRoundUpdated
                          ? `دور ثاني (${row.secondRoundScore ?? ''})`
                          : '',
                        row.notes,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>

          {isMinisterial ? (
            <div className="w-full pt-1">
              <div className="card-summary w-full border border-black bg-[#F9FAFB] px-3 flex items-center justify-between font-bold text-black">
                <span>النتيجة النهائية للتأهيل الوزاري:</span>
                <span className={`font-extrabold ${ministerialTone}`}>{ministerialText || ''}</span>
                <span className="w-14" />
              </div>
            </div>
          ) : (
            <div className="w-full space-y-1 pt-1">
              <div className="card-summary w-full border border-black bg-[#F9FAFB] px-3 flex items-center justify-between font-bold text-black">
                <span>نتيجة الدور الأول:</span>
                <span className={`font-extrabold ${r1Tone}`}>
                  {iraqiSummary.isGeneralExempt
                    ? 'ناجح (إعفاء عام)'
                    : r1Text || ''}
                </span>
                <span className="w-14" />
              </div>
              <div className="card-summary w-full border border-black bg-white px-3 flex items-center justify-between font-bold text-black">
                <span>نتيجة الدور الثاني:</span>
                <span className="font-extrabold text-amber-900">
                  {iraqiSummary.hasSecondRoundUpdates ? iraqiSummary.standing : ''}
                </span>
                <span className="w-14" />
              </div>
            </div>
          )}
        </div>

        <footer className="pt-0.5 space-y-1 text-center">
          <PrincipalSignature density="roster" />

          {allReport.footerText && (
            <div className="card-footer border-t border-black pt-1 text-center text-black leading-tight">
              {allReport.footerText}
            </div>
          )}
        </footer>
      </div>
    </div>
  );
}

export interface ReportPdfRequestParams {
  inquiryCode: string;
  examId: string | number;
  yearId?: number | null;
  publishSlug?: string;
}

interface ReportCardProps {
  report: PublicReportCard;
  pdfParams?: ReportPdfRequestParams;
  onReset?: () => void;
  onShowAllResults?: () => void;
}

export function ReportCard({
  report,
  pdfParams: _pdfParams,
  onReset,
  onShowAllResults,
}: ReportCardProps) {
  const [exportMode, setExportMode] = useState<'print' | 'pdf' | 'word' | 'png' | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const sheetRef = useRef<HTMLDivElement | null>(null);

  const getTargetSheet = (): HTMLElement[] => {
    const el =
      (sheetRef.current?.querySelector('.print-sheet') as HTMLElement | null) || sheetRef.current;
    return el ? [el] : [];
  };

  const baseFileName = `نتيجة-${report.student.fullName}-${report.examName}`;
  const isBusy = exportMode !== null;

  const handlePrintAsImage = async () => {
    const targets = getTargetSheet();
    if (targets.length === 0) return;
    setExportMode('print');
    setExportError(null);
    try {
      await printElementsAsImages(targets, 'portrait', { pixelRatio: 2.2 });
    } catch (err: any) {
      setExportError(err?.message || 'تعذر تجهيز البطاقة للطباعة كصورة.');
    } finally {
      setExportMode(null);
    }
  };

  const handleDownloadPdf = async () => {
    const targets = getTargetSheet();
    if (targets.length === 0) return;
    setExportMode('pdf');
    setExportError(null);
    try {
      await exportElementsAsPdf(targets, `${baseFileName}.pdf`, 'portrait', { pixelRatio: 2.2 });
    } catch (err: any) {
      setExportError(err?.message || 'تعذر تصدير ملف PDF المصوّر. يرجى المحاولة مجدداً.');
    } finally {
      setExportMode(null);
    }
  };

  const handleDownloadWord = async () => {
    const targets = getTargetSheet();
    if (targets.length === 0) return;
    setExportMode('word');
    setExportError(null);
    try {
      await exportElementsAsDocx(targets, `${baseFileName}.docx`, 'portrait', { pixelRatio: 2.2 });
    } catch (err: any) {
      setExportError(err?.message || 'تعذر تصدير ملف Word المصوّر. يرجى المحاولة مجدداً.');
    } finally {
      setExportMode(null);
    }
  };

  const handleDownloadImage = async () => {
    const targets = getTargetSheet();
    if (targets.length === 0) return;
    setExportMode('png');
    setExportError(null);
    try {
      await exportElementsAsPngFiles(targets, baseFileName, { pixelRatio: 2.2 });
    } catch (err: any) {
      setExportError(err?.message || 'تعذر حفظ النتيجة كصورة PNG. يرجى المحاولة مجدداً.');
    } finally {
      setExportMode(null);
    }
  };

  const menuLabel =
    exportMode === 'print'
      ? 'جاري تجهيز الطباعة...'
      : exportMode === 'pdf'
        ? 'جاري إنشاء PDF...'
        : exportMode === 'word'
          ? 'جاري إنشاء Word...'
          : exportMode === 'png'
            ? 'جاري حفظ الصورة...'
            : 'أوامر الطباعة والحفظ';

  return (
    <section aria-label="كشف الدرجات الرسمي" className="space-y-4">
      <style media="print">{'@page { size: A4 portrait; margin: 7mm; }'}</style>

      <div className="no-print flex flex-wrap items-center justify-between gap-3 bg-white border border-slate-200 rounded-xl px-4 sm:px-5 py-3.5 shadow-xs">
        <div className="text-sm font-semibold text-[#0B1F3A]">
          بطاقة الدرجات المعتمدة — <span className="text-[#1E4E8C]">{report.examName}</span>
        </div>
        <ActionMenu
          label={menuLabel}
          icon={Printer}
          variant="navy"
          disabled={isBusy}
          items={[
            {
              id: 'print',
              label: 'طباعة مباشرة كصورة (A4)',
              description: 'طباعة مطابقة تماماً للشكل المعروض بحجم A4 عمودي',
              icon: Printer,
              disabled: isBusy,
              onClick: () => void handlePrintAsImage(),
            },
            {
              id: 'pdf',
              label: 'تنزيل PDF (نسخة مصوّرة)',
              description: 'ملف PDF يحتوي على صورة البطاقة بدقة عالية',
              icon: FileText,
              disabled: isBusy,
              onClick: () => void handleDownloadPdf(),
            },
            {
              id: 'word',
              label: 'تنزيل Word (.docx) مصوّر',
              description: 'ملف وورد يحتوي على صورة البطاقة بحجم A4',
              icon: FileText,
              disabled: isBusy,
              onClick: () => void handleDownloadWord(),
            },
            {
              id: 'png',
              label: 'حفظ كصورة عادية (PNG)',
              description: 'صورة عالية الوضوح جاهزة للإرسال',
              icon: ImageDown,
              disabled: isBusy,
              onClick: () => void handleDownloadImage(),
            },
            ...(onShowAllResults
              ? [
                  {
                    id: 'show-all',
                    label: 'عرض البطاقة الشاملة (كل النتائج)',
                    icon: Layers,
                    tone: 'amber',
                    dividerBefore: true,
                    onClick: onShowAllResults,
                  } satisfies ActionMenuItem,
                ]
              : []),
            ...(onReset
              ? [
                  {
                    id: 'reset',
                    label: 'استعلام عن طالب آخر',
                    icon: RotateCcw,
                    dividerBefore: !onShowAllResults,
                    onClick: onReset,
                  } satisfies ActionMenuItem,
                ]
              : []),
          ]}
        />
      </div>

      {exportError && (
        <div className="no-print bg-red-50 border border-red-200 text-red-800 text-sm px-4 py-3 rounded-lg">
          {exportError}
        </div>
      )}

      <div className="print-sheet-wrapper pb-2">
        <ResponsiveSheetFrame>
          <div ref={sheetRef} className="w-fit mx-auto">
            <SingleReportSheet report={report} />
          </div>
        </ResponsiveSheetFrame>
      </div>
    </section>
  );
}

interface AllResultsReportCardProps {
  allReport: AllPublishedReportCard;
  pdfParams?: ReportPdfRequestParams;
  onReset?: () => void;
}

export function AllResultsReportCard({
  allReport,
  pdfParams: _pdfParams,
  onReset,
}: AllResultsReportCardProps) {
  const [exportMode, setExportMode] = useState<'print' | 'pdf' | 'word' | 'png' | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const sheetRef = useRef<HTMLDivElement | null>(null);

  const getTargetSheet = (): HTMLElement[] => {
    const el =
      (sheetRef.current?.querySelector('.print-sheet') as HTMLElement | null) || sheetRef.current;
    return el ? [el] : [];
  };

  const baseFileName = `بطاقة-الدرجات-${allReport.student.fullName}`;
  const isBusy = exportMode !== null;

  const handlePrintAsImage = async () => {
    const targets = getTargetSheet();
    if (targets.length === 0) return;
    setExportMode('print');
    setExportError(null);
    try {
      await printElementsAsImages(targets, 'landscape', { pixelRatio: 2.2 });
    } catch (err: any) {
      setExportError(err?.message || 'تعذر تجهيز البطاقة للطباعة كصورة.');
    } finally {
      setExportMode(null);
    }
  };

  const handleDownloadPdf = async () => {
    const targets = getTargetSheet();
    if (targets.length === 0) return;
    setExportMode('pdf');
    setExportError(null);
    try {
      await exportElementsAsPdf(targets, `${baseFileName}.pdf`, 'landscape', { pixelRatio: 2.2 });
    } catch (err: any) {
      setExportError(err?.message || 'تعذر تصدير ملف PDF المصوّر. يرجى المحاولة مجدداً.');
    } finally {
      setExportMode(null);
    }
  };

  const handleDownloadWord = async () => {
    const targets = getTargetSheet();
    if (targets.length === 0) return;
    setExportMode('word');
    setExportError(null);
    try {
      await exportElementsAsDocx(targets, `${baseFileName}.docx`, 'landscape', { pixelRatio: 2.2 });
    } catch (err: any) {
      setExportError(err?.message || 'تعذر تصدير ملف Word المصوّر. يرجى المحاولة مجدداً.');
    } finally {
      setExportMode(null);
    }
  };

  const handleDownloadImage = async () => {
    const targets = getTargetSheet();
    if (targets.length === 0) return;
    setExportMode('png');
    setExportError(null);
    try {
      await exportElementsAsPngFiles(targets, baseFileName, { pixelRatio: 2.2 });
    } catch (err: any) {
      setExportError(err?.message || 'تعذر حفظ البطاقة كصورة PNG. يرجى المحاولة مجدداً.');
    } finally {
      setExportMode(null);
    }
  };

  const menuLabel =
    exportMode === 'print'
      ? 'جاري تجهيز الطباعة...'
      : exportMode === 'pdf'
        ? 'جاري إنشاء PDF...'
        : exportMode === 'word'
          ? 'جاري إنشاء Word...'
          : exportMode === 'png'
            ? 'جاري حفظ الصورة...'
            : 'أوامر الطباعة والحفظ';

  return (
    <section aria-label="بطاقة الدرجات المدرسية الرسمية" className="space-y-4">
      <style media="print">{'@page { size: A4 landscape; margin: 7mm; }'}</style>

      <div className="no-print flex flex-wrap items-center justify-between gap-3 bg-white border border-slate-200 rounded-xl px-4 sm:px-5 py-3.5 shadow-xs">
        <div className="space-y-0.5">
          <div className="text-sm font-bold text-[#0B1F3A]">
            بطاقة الدرجات المدرسية الرسمية (A4 أفقي)
          </div>
          <div className="text-xs text-slate-500">
            {allReport.student.fullName} — {allReport.student.className} ({allReport.student.sectionName})
          </div>
        </div>

        <ActionMenu
          label={menuLabel}
          icon={Printer}
          variant="navy"
          disabled={isBusy}
          items={[
            {
              id: 'print',
              label: 'طباعة البطاقة كصورة (A4 أفقي)',
              description: 'طباعة مطابقة تماماً للشكل المعروض في ورقة واحدة',
              icon: Printer,
              disabled: isBusy,
              onClick: () => void handlePrintAsImage(),
            },
            {
              id: 'pdf',
              label: 'تنزيل PDF (نسخة مصوّرة)',
              description: 'بطاقة الدرجات كصورة عالية الدقة بصيغة PDF',
              icon: FileText,
              disabled: isBusy,
              onClick: () => void handleDownloadPdf(),
            },
            {
              id: 'word',
              label: 'تنزيل Word (.docx) مصوّر',
              description: 'ملف وورد أفقي يحتوي على صورة البطاقة',
              icon: FileText,
              disabled: isBusy,
              onClick: () => void handleDownloadWord(),
            },
            {
              id: 'png',
              label: 'حفظ كصورة عادية (PNG)',
              description: 'حفظ البطاقة كصورة جاهزة للمشاركة',
              icon: ImageDown,
              disabled: isBusy,
              onClick: () => void handleDownloadImage(),
            },
            ...(onReset
              ? [
                  {
                    id: 'reset',
                    label: 'استعلام عن طالب آخر',
                    icon: RotateCcw,
                    dividerBefore: true,
                    onClick: onReset,
                  } satisfies ActionMenuItem,
                ]
              : []),
          ]}
        />
      </div>

      {exportError && (
        <div className="no-print bg-red-50 border border-red-200 text-red-800 text-sm px-4 py-3 rounded-lg">
          {exportError}
        </div>
      )}

      <div className="print-sheet-wrapper pb-2">
        <ResponsiveSheetFrame>
          <div ref={sheetRef} className="w-fit mx-auto">
            <AllResultsReportSheet allReport={allReport} />
          </div>
        </ResponsiveSheetFrame>
      </div>
    </section>
  );
}
