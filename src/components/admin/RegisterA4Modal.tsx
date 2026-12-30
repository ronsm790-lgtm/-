import { useMemo, useRef, useState } from 'react';
import {
  Award,
  Download,
  FileText,
  Loader2,
  Printer,
  RefreshCw,
  ShieldCheck,
  X,
} from 'lucide-react';
import { exportElementsAsPdf, printElementsAsImages } from '../../lib/exportImage.ts';
import type {
  ExemptionRegisterSummary,
  QualificationRegisterSummary,
} from '../../lib/adminEffortRules.ts';
import type { SchoolSettings, Subject } from '../../types/school.ts';
import { OfficialSheetHeader, PrincipalSignature } from '../ReportCard.tsx';
import { ResponsiveSheetFrame } from '../ui/ResponsiveSheetFrame.tsx';

const ROWS_PER_A4_PAGE = 50;

const FALLBACK_SETTINGS: Pick<
  SchoolSettings,
  'republicHeader' | 'ministryHeader' | 'directorate' | 'schoolName' | 'emblemUrl' | 'academicYear'
> = {
  republicHeader: 'جمهورية العراق',
  ministryHeader: 'وزارة التربية',
  directorate: 'المديرية العامة للتربية',
  schoolName: 'إعدادية المنتظر للبنين',
  emblemUrl: '/assets/aistudio/school_logo_original_f35f0f97.jpg',
  academicYear: '',
};

interface RegisterA4ModalProps {
  isOpen: boolean;
  mode: 'exemption' | 'qualification';
  classNameLabel: string;
  sectionLabel: string;
  academicYearLabel?: string;
  settings?: SchoolSettings;
  subjects: Subject[];
  exemptionSummary: ExemptionRegisterSummary;
  qualificationSummary: QualificationRegisterSummary;
  exemptionRules: { generalMinAvg: number; minSubject: number; individualMin: number };
  grade6Rules: { maxFailSubjects: number; decisionBonus: number };
  exporting?: boolean;
  onRefresh: () => void;
  onExportExcel: () => void;
  onClose: () => void;
}

export function RegisterA4Modal({
  isOpen,
  mode,
  classNameLabel,
  sectionLabel,
  academicYearLabel,
  settings,
  subjects,
  exemptionSummary,
  qualificationSummary,
  exemptionRules,
  grade6Rules,
  exporting = false,
  onRefresh,
  onExportExcel,
  onClose,
}: RegisterA4ModalProps) {
  const [qualFilter, setQualFilter] = useState<'all' | 'qualified' | 'not_qualified'>('all');
  const [busyAction, setBusyAction] = useState<'print' | 'pdf' | null>(null);
  const pageRefs = useRef<Array<HTMLDivElement | null>>([]);

  const headerInfo = {
    republicHeader: settings?.republicHeader || FALLBACK_SETTINGS.republicHeader,
    ministryHeader: settings?.ministryHeader || FALLBACK_SETTINGS.ministryHeader,
    directorate: settings?.directorate || FALLBACK_SETTINGS.directorate,
    schoolName: settings?.schoolName || FALLBACK_SETTINGS.schoolName,
    emblemUrl: settings?.emblemUrl || FALLBACK_SETTINGS.emblemUrl,
    academicYear: academicYearLabel || settings?.academicYear || '—',
  };

  const isExemption = mode === 'exemption';

  const activeRows = useMemo(() => {
    if (isExemption) return exemptionSummary.rows;
    if (qualFilter === 'qualified') {
      return qualificationSummary.rows.filter((r) => r.overallLabel === 'مؤهل');
    }
    if (qualFilter === 'not_qualified') {
      return qualificationSummary.rows.filter((r) => r.overallLabel === 'غير مؤهل');
    }
    return qualificationSummary.rows;
  }, [exemptionSummary.rows, isExemption, qualFilter, qualificationSummary.rows]);

  const pages = useMemo(() => {
    if (activeRows.length === 0) return [];
    const chunks: Array<typeof activeRows> = [];
    for (let i = 0; i < activeRows.length; i += ROWS_PER_A4_PAGE) {
      chunks.push(activeRows.slice(i, i + ROWS_PER_A4_PAGE));
    }
    return chunks;
  }, [activeRows]);

  if (!isOpen) return null;

  const getValidPageElements = () =>
    pageRefs.current.filter((el): el is HTMLDivElement => Boolean(el));

  const handlePrintA4 = async () => {
    const els = getValidPageElements();
    if (els.length === 0) return;
    setBusyAction('print');
    try {
      await printElementsAsImages(els, 'portrait', { pixelRatio: 2 });
    } catch {
      window.print();
    } finally {
      setBusyAction(null);
    }
  };

  const handleExportPdf = async () => {
    const els = getValidPageElements();
    if (els.length === 0) return;
    setBusyAction('pdf');
    try {
      const baseTitle = isExemption
        ? `كشف-المعفيين-${classNameLabel}-${sectionLabel}.pdf`
        : `كشف-المؤهلين-${classNameLabel}-${sectionLabel}.pdf`;
      await exportElementsAsPdf(els, baseTitle.replace(/\s+/g, '_'), 'portrait', {
        pixelRatio: 2,
        marginMm: 4,
      });
    } finally {
      setBusyAction(null);
    }
  };

  const sheetTitle = isExemption
    ? 'كشف الطلبة المعفيين (الإعفاء الفردي والعام)'
    : qualFilter === 'qualified'
      ? 'كشف الطلبة المؤهلين للامتحان الوزاري'
      : qualFilter === 'not_qualified'
        ? 'كشف الطلبة غير المؤهلين للامتحان الوزاري'
        : 'كشف التأهيل للامتحان الوزاري (مؤهل / غير مؤهل)';

  const rulesHint = isExemption
    ? `الإعفاء العام ≥ ${exemptionRules.generalMinAvg} (أدنى مادة ${exemptionRules.minSubject}) · الفردي ≥ ${exemptionRules.individualMin}`
    : `ضابط التأهيل: ${grade6Rules.maxFailSubjects} دروس · ${grade6Rules.decisionBonus} درجات قرار`;

  const lastColHeader = isExemption ? 'الإعفاء العام' : 'التأهيل الوزاري';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={sheetTitle}
      className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-[2px] flex items-center justify-center p-2 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-[96vw] xl:max-w-[980px] max-h-[94vh] bg-slate-100 dark:bg-[#081526] border border-slate-300 dark:border-slate-700 rounded-2xl shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Modal Header */}
        <div className="no-print bg-[#0B1F3A] text-white px-3.5 py-2.5 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <span
              className={`w-7 h-7 rounded-lg border flex items-center justify-center shrink-0 ${
                isExemption
                  ? 'bg-emerald-500/20 border-emerald-400/35 text-emerald-300'
                  : 'bg-[#C59B27]/20 border-[#C59B27]/40 text-[#E3B946]'
              }`}
            >
              {isExemption ? (
                <ShieldCheck className="w-4 h-4" />
              ) : (
                <Award className="w-4 h-4" />
              )}
            </span>
            <div className="min-w-0">
              <h3 className="font-display text-xs sm:text-sm font-extrabold truncate m-0">
                {isExemption
                  ? `كشف المعفيين — ${classNameLabel} (${sectionLabel})`
                  : `كشف المؤهلين — ${classNameLabel} (${sectionLabel})`}
              </h3>
              <p className="text-[10.5px] text-slate-300 truncate m-0">
                معاينة وطباعة صفحة A4 عمودية (50 طالباً/صفحة) · {rulesHint}
              </p>
            </div>
          </div>

          <button
            type="button"
            aria-label="إغلاق الكشف"
            onClick={onClose}
            className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 text-white flex items-center justify-center cursor-pointer shrink-0 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Non-Print Toolbar */}
        <div className="no-print px-3.5 py-2 bg-white dark:bg-[#0D1E35] border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 shrink-0">
          {/* Stats & Qualification Filter */}
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            {isExemption ? (
              <>
                <span className="px-2 py-1 rounded-md bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-bold text-[#0B1F3A] dark:text-slate-100 tabular-nums">
                  إجمالي المعفيين: {exemptionSummary.totalExemptStudents}
                </span>
                <span className="px-2 py-1 rounded-md bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 font-bold text-emerald-800 dark:text-emerald-200 tabular-nums">
                  إعفاء عام: {exemptionSummary.generalExemptCount}
                </span>
                <span className="px-2 py-1 rounded-md bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800 font-bold text-[#1E4E8C] dark:text-blue-200 tabular-nums">
                  فردي فقط: {exemptionSummary.individualOnlyCount}
                </span>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => setQualFilter('all')}
                  className={`h-7 px-2.5 rounded-md border text-[11px] font-bold cursor-pointer tabular-nums transition-colors ${
                    qualFilter === 'all'
                      ? 'bg-[#0B1F3A] border-[#0B1F3A] text-white'
                      : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-[#0B1F3A] dark:text-slate-200'
                  }`}
                >
                  الكل ({qualificationSummary.totalStudents})
                </button>
                <button
                  type="button"
                  onClick={() => setQualFilter('qualified')}
                  className={`h-7 px-2.5 rounded-md border text-[11px] font-bold cursor-pointer tabular-nums transition-colors ${
                    qualFilter === 'qualified'
                      ? 'bg-emerald-700 border-emerald-700 text-white'
                      : 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
                  }`}
                >
                  مؤهل ({qualificationSummary.qualifiedCount})
                </button>
                <button
                  type="button"
                  onClick={() => setQualFilter('not_qualified')}
                  className={`h-7 px-2.5 rounded-md border text-[11px] font-bold cursor-pointer tabular-nums transition-colors ${
                    qualFilter === 'not_qualified'
                      ? 'bg-rose-700 border-rose-700 text-white'
                      : 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200'
                  }`}
                >
                  غير مؤهل ({qualificationSummary.notQualifiedCount})
                </button>
                {qualificationSummary.incompleteCount > 0 && (
                  <span className="px-2 py-1 rounded-md bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 font-bold text-amber-800 dark:text-amber-200 tabular-nums">
                    غير مكتمل: {qualificationSummary.incompleteCount}
                  </span>
                )}
              </>
            )}
          </div>

          {/* Actions */}
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={onRefresh}
              className="h-8 px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 text-[#0B1F3A] dark:text-slate-200 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
            >
              <RefreshCw className="w-3 h-3" />
              <span>تحديث</span>
            </button>
            <button
              type="button"
              onClick={onExportExcel}
              disabled={exporting}
              className="h-8 px-2.5 rounded-lg border border-emerald-700 bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
            >
              <Download className="w-3 h-3" />
              <span>تصدير Excel</span>
            </button>
            <button
              type="button"
              onClick={() => void handleExportPdf()}
              disabled={busyAction !== null || pages.length === 0}
              className="h-8 px-2.5 rounded-lg border border-[#1E4E8C] bg-[#1E4E8C] hover:bg-[#0B1F3A] text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
            >
              {busyAction === 'pdf' ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : (
                <FileText className="w-3 h-3 text-[#E3B946]" />
              )}
              <span>PDF A4</span>
            </button>
            <button
              type="button"
              onClick={() => void handlePrintA4()}
              disabled={busyAction !== null || pages.length === 0}
              className="h-8 px-3 rounded-lg bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
            >
              {busyAction === 'print' ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : (
                <Printer className="w-3 h-3 text-[#E3B946]" />
              )}
              <span>طباعة A4</span>
            </button>
          </div>
        </div>

        {/* Scrollable A4 Paper Preview Area */}
        <div className="flex-1 overflow-auto p-3 sm:p-5 space-y-5">
          {pages.length === 0 ? (
            <div className="max-w-xl mx-auto my-12 bg-white dark:bg-[#0D1E35] border border-slate-200 dark:border-slate-700 rounded-2xl p-8 text-center space-y-2 shadow-sm">
              {isExemption ? (
                <ShieldCheck className="w-10 h-10 text-slate-300 dark:text-slate-600 mx-auto" />
              ) : (
                <Award className="w-10 h-10 text-slate-300 dark:text-slate-600 mx-auto" />
              )}
              <p className="text-sm font-extrabold text-[#0B1F3A] dark:text-slate-100">
                {isExemption
                  ? 'لا يوجد طلبة حاصلون على إعفاء فردي أو عام في هذا النطاق حالياً.'
                  : 'لا يوجد طلبة مطابقون للتصفية الحالية.'}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {isExemption
                  ? 'تأكد من استكمال درجات «السعي السنوي» ثم افتح الكشف من «الامتحان النهائي».'
                  : 'تأكد من استكمال درجات «السعي السنوي» أو احتساب التأهيل الوزاري للصف السادس.'}
              </p>
            </div>
          ) : (
            pages.map((pageRows, pageIdx) => {
              const startSeq = pageIdx * ROWS_PER_A4_PAGE;
              return (
                <ResponsiveSheetFrame key={pageIdx}>
                  <div
                    ref={(el) => {
                      pageRefs.current[pageIdx] = el;
                    }}
                    dir="rtl"
                    className={`print-a4-root print-sheet a4-portrait-sheet mx-auto border-[2px] border-[#0B1F3A] bg-white text-black p-2 shadow-lg flex flex-col justify-between ${
                      pageIdx < pages.length - 1 ? 'print-page-break' : ''
                    }`}
                  >
                    <div className="border border-black/80 p-1.5 flex-1 flex flex-col gap-1 bg-white">
                      {/* Official Iraqi School Header */}
                      <OfficialSheetHeader
                        density="roster"
                        republicHeader={headerInfo.republicHeader}
                        ministryHeader={headerInfo.ministryHeader}
                        directorate={headerInfo.directorate}
                        schoolName={headerInfo.schoolName}
                        emblemUrl={headerInfo.emblemUrl}
                        metaItems={[
                          <span key="year" className="text-[9.5px] font-semibold text-black">
                            العام:{' '}
                            <span dir="ltr" className="font-bold tabular-nums whitespace-nowrap">
                              {headerInfo.academicYear}
                            </span>
                          </span>,
                          <span key="cls" className="text-[9.5px] font-bold text-black">
                            الصف: <span className="font-extrabold">{classNameLabel}</span>
                          </span>,
                          <span key="sec" className="text-[9.5px] font-bold text-black">
                            الشعبة: <span className="font-extrabold">{sectionLabel}</span>
                          </span>,
                          <span key="pg" className="text-[9px] font-semibold text-neutral-700">
                            صفحة {pageIdx + 1} / {pages.length} ({startSeq + 1}–{startSeq + pageRows.length})
                          </span>,
                        ]}
                      />

                      {/* Title Banner */}
                      <div className="flex items-center justify-between gap-2 px-2 py-0.5 bg-[#0B1F3A] text-white border border-black">
                        <h2 className="font-display text-[11px] font-extrabold m-0">
                          {sheetTitle}
                        </h2>
                        <span className="text-[8.5px] font-bold text-[#F6E29D] whitespace-nowrap">
                          {rulesHint}
                        </span>
                      </div>

                      {/* Official Portrait Matrix Table (fits 50 students per A4 page) */}
                      <div className="flex-1">
                        <table className="w-full table-fixed border-collapse text-center">
                          <thead>
                            <tr className="bg-[#E5E7EB] text-black">
                              <th className="w-[22px] border border-black py-1 px-0.5 text-[8px] font-extrabold">
                                ت
                              </th>
                              <th className="w-[134px] border border-black py-1 px-1 text-[8.5px] font-extrabold">
                                اسم الطالب
                              </th>
                              {subjects.map((sub) => (
                                <th
                                  key={sub.id}
                                  className="border border-black py-0.5 px-0.5 text-[7px] font-extrabold leading-[1.15] break-words"
                                >
                                  {sub.name}
                                </th>
                              ))}
                              <th
                                className={`w-[58px] border border-black py-1 px-0.5 text-[7.5px] font-extrabold leading-tight ${
                                  isExemption ? 'bg-[#DCFCE7]' : 'bg-[#FEF3C7]'
                                }`}
                              >
                                {lastColHeader}
                              </th>
                            </tr>
                          </thead>
                          <tbody>
                            {pageRows.map((row, idx) => {
                              const rowNum = startSeq + idx + 1;
                              const stripe = idx % 2 === 0 ? 'bg-white' : 'bg-[#F8FAFC]';

                              if (isExemption) {
                                const exRow = row as (typeof exemptionSummary.rows)[number];
                                return (
                                  <tr
                                    key={exRow.studentId}
                                    className={`h-[16px] ${
                                      exRow.isGeneralExempt ? 'bg-[#F0FDF4]' : stripe
                                    }`}
                                  >
                                    <td className="border border-black py-0 px-0.5 text-[7.5px] font-bold tabular-nums leading-none">
                                      {rowNum}
                                    </td>
                                    <td className="border border-black py-0 px-1 text-right text-[8px] font-bold leading-none whitespace-nowrap overflow-hidden text-ellipsis">
                                      {exRow.fullName}
                                      {sectionLabel === 'جميع الشعب' && exRow.sectionName ? (
                                        <span className="text-[7px] font-medium text-neutral-600 mr-0.5">
                                          ({exRow.sectionName})
                                        </span>
                                      ) : null}
                                    </td>
                                    {subjects.map((sub) => {
                                      const val = exRow.subjectCellById[sub.id];
                                      return (
                                        <td
                                          key={sub.id}
                                          className={`border border-black py-0 px-0 text-[7px] font-extrabold leading-none ${
                                            val === 'معفى'
                                              ? 'text-[#065F46] bg-[#ECFDF5]'
                                              : 'bg-transparent'
                                          }`}
                                        >
                                          {val === 'معفى' ? 'معفى' : ''}
                                        </td>
                                      );
                                    })}
                                    <td
                                      className={`border border-black py-0 px-0.5 text-[7.5px] font-extrabold leading-none ${
                                        exRow.generalExemptionLabel === 'إعفاء عام'
                                          ? 'text-[#065F46] bg-[#DCFCE7]'
                                          : ''
                                      }`}
                                    >
                                      {exRow.generalExemptionLabel === 'إعفاء عام'
                                        ? 'إعفاء عام'
                                        : ''}
                                    </td>
                                  </tr>
                                );
                              }

                              const qRow = row as (typeof qualificationSummary.rows)[number];
                              return (
                                <tr
                                  key={qRow.studentId}
                                  className={`h-[16px] ${
                                    qRow.overallLabel === 'مؤهل'
                                      ? 'bg-[#F0FDF4]'
                                      : qRow.overallLabel === 'غير مؤهل'
                                        ? 'bg-[#FEF2F2]'
                                        : stripe
                                  }`}
                                >
                                  <td className="border border-black py-0 px-0.5 text-[7.5px] font-bold tabular-nums leading-none">
                                    {rowNum}
                                  </td>
                                  <td className="border border-black py-0 px-1 text-right text-[8px] font-bold leading-none whitespace-nowrap overflow-hidden text-ellipsis">
                                    {qRow.fullName}
                                    {sectionLabel === 'جميع الشعب' && qRow.sectionName ? (
                                      <span className="text-[7px] font-medium text-neutral-600 mr-0.5">
                                        ({qRow.sectionName})
                                      </span>
                                    ) : null}
                                  </td>
                                  {subjects.map((sub) => {
                                    const val = qRow.subjectCellById[sub.id];
                                    return (
                                      <td
                                        key={sub.id}
                                        className={`border border-black py-0 px-0 text-[6.5px] font-extrabold leading-none ${
                                          val === 'مؤهل'
                                            ? 'text-[#065F46] bg-[#ECFDF5]'
                                            : val === 'غير مؤهل'
                                              ? 'text-[#991B1B] bg-[#FEF2F2]'
                                              : ''
                                        }`}
                                      >
                                        {val}
                                      </td>
                                    );
                                  })}
                                  <td
                                    className={`border border-black py-0 px-0.5 text-[7.5px] font-extrabold leading-none ${
                                      qRow.overallLabel === 'مؤهل'
                                        ? 'text-[#065F46] bg-[#DCFCE7]'
                                        : qRow.overallLabel === 'غير مؤهل'
                                          ? 'text-[#991B1B] bg-[#FEE2E2]'
                                          : ''
                                    }`}
                                  >
                                    {qRow.overallLabel}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>

                      {/* A4 Footer Summary & Principal Signature */}
                      <div className="pt-1 border-t border-black flex items-end justify-between gap-2">
                        <div className="space-y-0.5 text-[8.5px] font-bold text-black">
                          {isExemption ? (
                            <p className="m-0">
                              ملخص الكشف: إجمالي المعفيين ({exemptionSummary.totalExemptStudents}) · إعفاء عام ({exemptionSummary.generalExemptCount}) · إعفاء فردي فقط ({exemptionSummary.individualOnlyCount})
                            </p>
                          ) : (
                            <p className="m-0">
                              ملخص الكشف: عدد الطلبة ({qualificationSummary.totalStudents}) · مؤهل ({qualificationSummary.qualifiedCount}) · غير مؤهل ({qualificationSummary.notQualifiedCount})
                              {qualificationSummary.incompleteCount > 0
                                ? ` · غير مكتمل (${qualificationSummary.incompleteCount})`
                                : ''}
                            </p>
                          )}
                          <p className="m-0 text-[7.5px] font-semibold text-neutral-600">
                            {isExemption
                              ? 'تُترك خانات المواد غير المعفاة وخانة الإعفاء العام للطلبة غير المشمولين فارغة وفق التعليمات.'
                              : 'يعتمد التأهيل الوزاري على درجات السعي السنوي والضوابط المعتمدة للعام الدراسي.'}
                          </p>
                        </div>

                        <PrincipalSignature density="roster" />
                      </div>
                    </div>
                  </div>
                </ResponsiveSheetFrame>
              );
            })
          )}
        </div>

        {/* Non-Print Bottom Footer */}
        <div className="no-print px-3.5 py-2 bg-white dark:bg-[#0D1E35] border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 text-[10.5px] text-slate-500 dark:text-slate-400 shrink-0">
          <span>كشف رسمي للعرض والاستبيان والطباعة بصيغة A4 — لا يعدّل أي درجة أو قرار محفوظ.</span>
          <button
            type="button"
            onClick={onClose}
            className="h-7 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 text-[#0B1F3A] dark:text-slate-100 text-[11px] font-bold cursor-pointer"
          >
            إغلاق
          </button>
        </div>
      </div>
    </div>
  );
}
