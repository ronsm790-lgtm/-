import { useEffect, useRef, useState } from 'react';
import {
  Armchair,
  Download,
  MapPin,
  Printer,
} from 'lucide-react';
import {
  chunkHallSectorsForPrint,
  EXAM_SEATING_EXAM_SHORT_LABELS,
} from '../lib/examSeatingRules.ts';
import { subscribeToStudentPublishedSeating } from '../lib/examSeatingService.ts';
import { exportElementsAsPdf, printElementsAsImages } from '../lib/exportImage.ts';
import type {
  ExamHallTemplate,
  ExamSeatAssignment,
  ExamSeatingPlan,
  SchoolSettings,
  StudentPersistentSession,
} from '../types/school.ts';
import { ExamHallMapView } from './admin/ExamHallMapView.tsx';
import { OfficialSheetHeader, PrincipalSignature } from './ReportCard.tsx';
import { ResponsiveSheetFrame } from './ui/ResponsiveSheetFrame.tsx';

interface StudentExamSeatingPanelProps {
  session: StudentPersistentSession;
  settings: SchoolSettings;
  selectedYearId?: number | null;
}

export function StudentExamSeatingPanel({
  session,
  settings,
  selectedYearId = null,
}: StudentExamSeatingPanelProps) {
  const [items, setItems] = useState<
    Array<{
      plan: ExamSeatingPlan;
      assignment: ExamSeatAssignment;
      hall: ExamHallTemplate | null;
      occupiedSlotKeys: string[];
      hallAssignments: ExamSeatAssignment[];
    }>
  >([]);
  const [selectedPlanId, setSelectedPlanId] = useState<string>('');
  const [exporting, setExporting] = useState<'print' | 'pdf' | null>(null);
  const slipRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const unsub = subscribeToStudentPublishedSeating({
      viewerRole: 'student',
      studentNationalId: session.nationalId,
      onData: (rows) => {
        const yearFiltered = selectedYearId
          ? rows.filter((r) => r.plan.academicYearId === selectedYearId)
          : rows;
        setItems(yearFiltered);
        if (yearFiltered.length > 0) {
          setSelectedPlanId((prev) =>
            yearFiltered.some((r) => r.plan.id === prev) ? prev : yearFiltered[0].plan.id
          );
        }
      },
    });
    return () => unsub();
  }, [selectedYearId, session.nationalId]);

  const activeItem =
    items.find((it) => it.plan.id === selectedPlanId) ?? items[0] ?? null;

  const handlePrintSlip = async () => {
    if (!slipRef.current) return;
    setExporting('print');
    try {
      await printElementsAsImages([slipRef.current], 'portrait');
    } finally {
      setExporting(null);
    }
  };

  const handleDownloadSlipPdf = async () => {
    if (!slipRef.current || !activeItem) return;
    setExporting('pdf');
    try {
      await exportElementsAsPdf(
        [slipRef.current],
        `بطاقة-الجلوس-${session.fullName}-${activeItem.assignment.examSeatNumber || 'امتحان'}.pdf`,
        'portrait'
      );
    } finally {
      setExporting(null);
    }
  };

  if (items.length === 0 || !activeItem) {
    return (
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-8 text-center space-y-2.5 shadow-xs">
        <div className="w-12 h-12 rounded-2xl bg-[#0B1F3A] text-[#C59B27] flex items-center justify-center mx-auto">
          <Armchair className="w-6 h-6" />
        </div>
        <h3 className="font-display text-base font-extrabold text-[#0B1F3A] dark:text-white">
          لم يُنشر مكان الجلوس الامتحاني بعد
        </h3>
        <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 max-w-md mx-auto">
          عندما تنشر إدارة المدرسة توزيع القاعات الامتحانية لامتحان نصف السنة أو الامتحان النهائي
          سيظهر هنا تفصيل قاعتك والقطاع والسرة ورقم جلوسك وخريطة القاعة كاملة.
        </p>
      </div>
    );
  }

  const { plan, assignment, hall, occupiedSlotKeys, hallAssignments } = activeItem;
  const examLabel = EXAM_SEATING_EXAM_SHORT_LABELS[plan.examKind] || assignment.examTitle;
  const mapHeader = {
    schoolName: settings.schoolName,
    emblemUrl: settings.emblemUrl,
    examTitle: examLabel,
    academicYear: settings.academicYear,
  };

  // Pick the 2-sector chunk containing the student's sector for the printable A4 map sheet
  const printableSectorIds = hall
    ? (
        chunkHallSectorsForPrint(hall, 2).find((pair) =>
          pair.some((s) => s.id === assignment.sectorId)
        ) ?? [hall.sectors[0]]
      )
        .filter(Boolean)
        .map((s) => s.id)
    : null;

  return (
    <div className="space-y-4">
      {/* Exam Switcher & Actions Bar */}
      <div className="no-print bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3 shadow-xs">
        <div className="flex flex-wrap items-center gap-2">
          {items.map((it) => {
            const active = it.plan.id === activeItem.plan.id;
            return (
              <button
                key={it.plan.id}
                type="button"
                onClick={() => setSelectedPlanId(it.plan.id)}
                className={`min-h-[38px] px-3.5 py-1.5 rounded-xl text-xs font-extrabold cursor-pointer transition-colors ${
                  active
                    ? 'bg-[#0B1F3A] text-white shadow-xs'
                    : 'bg-slate-100 dark:bg-slate-800 text-[#0B1F3A] dark:text-slate-200 hover:bg-slate-200'
                }`}
              >
                {EXAM_SEATING_EXAM_SHORT_LABELS[it.plan.examKind] || it.assignment.examTitle}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={exporting !== null}
            onClick={() => void handlePrintSlip()}
            className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white text-xs font-extrabold cursor-pointer disabled:opacity-60"
          >
            <Printer className="w-4 h-4 text-[#C59B27]" />
            <span>{exporting === 'print' ? 'جاري التحضير...' : 'طباعة خريطة القاعة'}</span>
          </button>

          <button
            type="button"
            disabled={exporting !== null}
            onClick={() => void handleDownloadSlipPdf()}
            className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-[#C59B27] hover:bg-[#b58c1f] text-[#0B1F3A] text-xs font-extrabold cursor-pointer disabled:opacity-60"
          >
            <Download className="w-4 h-4" />
            <span>{exporting === 'pdf' ? 'جاري التنزيل...' : 'حفظ PDF'}</span>
          </button>
        </div>
      </div>

      {/* Prominent Student Seat Details Card */}
      <section className="no-print bg-[#0B1F3A] text-white rounded-2xl p-4 sm:p-5 border border-[#C59B27]/60 shadow-sm space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-xl bg-[#C59B27] text-[#0B1F3A] flex items-center justify-center shrink-0">
              <MapPin className="w-6 h-6" />
            </div>
            <div>
              <span className="text-[11px] font-bold text-[#C59B27] block">
                موقعك المعتمد في {examLabel}
              </span>
              <h3 className="font-display text-base sm:text-lg font-extrabold text-white">
                {assignment.studentFullName}
              </h3>
              <p className="text-xs text-slate-300">
                {assignment.className} — شعبة {assignment.sectionName}
              </p>
            </div>
          </div>

          <div className="px-4 py-2 rounded-xl bg-[#C59B27] text-[#0B1F3A] text-center">
            <span className="block text-[10px] font-extrabold">الرقم الامتحاني</span>
            <span className="font-mono text-xl font-extrabold tabular-nums">
              {assignment.examSeatNumber || '—'}
            </span>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
          <div className="p-2.5 rounded-xl bg-[#132F56] border border-white/10">
            <span className="text-slate-300 block text-[10px]">القاعة</span>
            <strong className="text-white font-extrabold mt-0.5 block">{assignment.hallName}</strong>
          </div>
          <div className="p-2.5 rounded-xl bg-[#132F56] border border-white/10">
            <span className="text-slate-300 block text-[10px]">القطاع</span>
            <strong className="text-white font-extrabold mt-0.5 block">{assignment.sectorName}</strong>
          </div>
          <div className="p-2.5 rounded-xl bg-[#132F56] border border-white/10">
            <span className="text-slate-300 block text-[10px]">السرة</span>
            <strong className="text-white font-extrabold mt-0.5 block">{assignment.columnName}</strong>
          </div>
        </div>
      </section>

      {/* Full Interactive Hall Map Showing All Students in the Hall + Soft Green Student Highlight */}
      {hall && (
        <section className="no-print bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 space-y-3 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100 dark:border-slate-800">
            <div>
              <h4 className="font-display text-sm sm:text-base font-extrabold text-[#0B1F3A] dark:text-white">
                خريطة توزيع {hall.name} ({hallAssignments.length} طالب)
              </h4>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                تعرض الخريطة توزيع طلبة قاعتك بالقطاعات والسرر، ومقعدك مميز باللون الأخضر الفاتح.
              </p>
            </div>
            <div className="inline-flex items-center gap-2 text-[11px] font-bold text-emerald-800 dark:text-emerald-300">
              <span className="w-3 h-3 rounded-sm bg-emerald-100 border-2 border-emerald-500 inline-block" />
              <span>مقعدك في القاعة</span>
            </div>
          </div>

          <ExamHallMapView
            hall={hall}
            mode="student_highlight"
            assignments={hallAssignments}
            mapHeader={mapHeader}
            occupiedSlotKeys={occupiedSlotKeys}
            studentSeatSlotKey={assignment.seatSlotKey}
            studentExamSeatNumber={assignment.examSeatNumber}
          />
        </section>
      )}

      {/* Printable Official Seat & Hall Map Sheet (A4) */}
      <div className="bg-slate-200/70 border border-slate-300 rounded-2xl p-3 sm:p-5 print:p-0 print:bg-white print:border-none">
        <ResponsiveSheetFrame>
          <div
            ref={slipRef}
            dir="rtl"
            className="print-sheet a4-sheet mx-auto border-2 border-[#0B1F3A] p-3 print:p-2 shadow-md bg-white text-black flex flex-col"
          >
            <div className="border border-[#0B1F3A] p-2.5 print:p-1.5 flex-1 flex flex-col justify-between gap-2">
              <div className="space-y-2.5">
                <OfficialSheetHeader
                  density="roster"
                  republicHeader={settings.republicHeader}
                  ministryHeader={settings.ministryHeader}
                  directorate={settings.directorate}
                  schoolName={settings.schoolName}
                  emblemUrl={settings.emblemUrl}
                  metaItems={[
                    <span key="doc" className="font-extrabold text-[#0B1F3A]">
                      خريطة ومكان الجلوس الامتحاني
                    </span>,
                    <span key="exam" className="font-bold text-black">
                      {examLabel}
                    </span>,
                    <span key="year" className="font-semibold text-black">
                      العام الدراسي:{' '}
                      <span dir="ltr" className="font-bold tabular-nums whitespace-nowrap">
                        {settings.academicYear}
                      </span>
                    </span>,
                  ]}
                />

                <table className="w-full border-collapse text-xs text-center">
                  <tbody>
                    <tr className="bg-slate-100">
                      <th className="p-1.5 border border-black font-extrabold w-1/4">الاسم الكامل</th>
                      <td className="p-1.5 border border-black font-extrabold text-sm w-1/4">
                        {assignment.studentFullName}
                      </td>
                      <th className="p-1.5 border border-black font-extrabold w-1/4">الرقم الامتحاني</th>
                      <td className="p-1.5 border border-black font-mono text-base font-extrabold tabular-nums w-1/4">
                        {assignment.examSeatNumber || '—'}
                      </td>
                    </tr>
                    <tr>
                      <th className="p-1.5 border border-black font-bold">الصف والشعبة</th>
                      <td className="p-1.5 border border-black font-bold">
                        {assignment.className} — شعبة {assignment.sectionName}
                      </td>
                      <th className="p-1.5 border border-black font-bold">القاعة / القطاع / السرة</th>
                      <td className="p-1.5 border border-black font-bold">
                        {assignment.hallName} — {assignment.sectorName} — {assignment.columnName}
                      </td>
                    </tr>
                  </tbody>
                </table>

                {hall && (
                  <div className="space-y-1">
                    <ExamHallMapView
                      hall={hall}
                      mode="student_highlight"
                      assignments={hallAssignments}
                      filterSectorIds={printableSectorIds}
                      compactPrint
                      occupiedSlotKeys={occupiedSlotKeys}
                      studentSeatSlotKey={assignment.seatSlotKey}
                      studentExamSeatNumber={assignment.examSeatNumber}
                    />
                  </div>
                )}
              </div>

              <div className="pt-1.5 border-t border-[#0B1F3A] flex items-end justify-between gap-4">
                <div className="space-y-0.5 text-[10px] text-neutral-700 font-semibold">
                  <p>{settings.footerText}</p>
                  <p className="tabular-nums">
                    تاريخ الإصدار: {new Date().toLocaleDateString('ar-IQ')}
                  </p>
                </div>
                <PrincipalSignature density="roster" />
              </div>
            </div>
          </div>
        </ResponsiveSheetFrame>
      </div>
    </div>
  );
}
