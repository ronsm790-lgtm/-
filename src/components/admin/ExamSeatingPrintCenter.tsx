import { useMemo, useRef, useState } from 'react';
import {
  Download,
  FileDown,
  ImageDown,
  Layers,
  Map as MapIcon,
  Printer,
} from 'lucide-react';
import {
  chunkHallSectorsForPrint,
  EXAM_SEATING_EXAM_SHORT_LABELS,
  groupAssignmentsForPrint,
  sortAssignmentsBySpatialOrder,
} from '../../lib/examSeatingRules.ts';
import {
  exportElementsAsPdf,
  exportElementsAsPngFiles,
  printElementsAsImages,
  type SheetOrientation,
} from '../../lib/exportImage.ts';
import type {
  ExamHallTemplate,
  ExamSeatAssignment,
  ExamSeatingPlan,
  SchoolSettings,
} from '../../types/school.ts';
import { OfficialSheetHeader, PrincipalSignature } from '../ReportCard.tsx';
import { ResponsiveSheetFrame } from '../ui/ResponsiveSheetFrame.tsx';
import { ExamHallMapView } from './ExamHallMapView.tsx';

type PrintReportMode = 'sector_maps' | 'hall_rosters' | 'grouped_rosters';

type MapPrintScope =
  | 'all_halls_two_sectors'
  | 'hall_two_sectors'
  | 'single_sector'
  | 'hall_combined';

interface ExamSeatingPrintCenterProps {
  plan: ExamSeatingPlan;
  assignments: ExamSeatAssignment[];
  settings: SchoolSettings;
}

interface PrintablePageItem {
  id: string;
  fileSlug: string;
  title: string;
  subtitle: string;
  kind: 'map' | 'roster';
  hall?: ExamHallTemplate;
  hallAssignments?: ExamSeatAssignment[];
  filterSectorIds?: string[] | null;
  rosterRows?: ExamSeatAssignment[];
}

export function ExamSeatingPrintCenter({
  plan,
  assignments,
  settings,
}: ExamSeatingPrintCenterProps) {
  const participatingHalls = useMemo(
    () =>
      plan.participatingHallIds
        .map((id) => plan.hallSnapshots[id])
        .filter((h): h is ExamHallTemplate => Boolean(h)),
    [plan.hallSnapshots, plan.participatingHallIds]
  );

  const [printMode, setPrintMode] = useState<PrintReportMode>('sector_maps');
  const [mapScope, setMapScope] = useState<MapPrintScope>('all_halls_two_sectors');
  const [selectedHallId, setSelectedHallId] = useState<string>(participatingHalls[0]?.id ?? 'all');
  const [selectedSectorId, setSelectedSectorId] = useState<string>('all');
  const [rosterGroupBy, setRosterGroupBy] = useState<'hall' | 'class' | 'section'>('class');
  const [orientation, setOrientation] = useState<SheetOrientation>('portrait');
  const [exportingType, setExportingType] = useState<
    'print' | 'pdf_combined' | 'pdf_separate' | 'png' | null
  >(null);

  const pageRefs = useRef<Record<string, HTMLDivElement | null>>({});

  const examShortTitle = EXAM_SEATING_EXAM_SHORT_LABELS[plan.examKind] || plan.examTitle;

  const selectedHallObj = useMemo(
    () =>
      participatingHalls.find((h) => h.id === selectedHallId) ?? participatingHalls[0] ?? null,
    [participatingHalls, selectedHallId]
  );

  const sortedAllAssignments = useMemo(
    () =>
      sortAssignmentsBySpatialOrder(
        assignments,
        plan.participatingHallIds,
        plan.hallSnapshots
      ),
    [assignments, plan.hallSnapshots, plan.participatingHallIds]
  );

  const pages = useMemo<PrintablePageItem[]>(() => {
    if (printMode === 'sector_maps') {
      if (mapScope === 'all_halls_two_sectors') {
        const items: PrintablePageItem[] = [];
        for (const h of participatingHalls) {
          const hallAssignments = assignments.filter((a) => a.hallId === h.id);
          const sectorPairs = chunkHallSectorsForPrint(h, 2);
          sectorPairs.forEach((pair, pairIdx) => {
            const pairNames = pair.map((s) => s.name).join(' و ');
            items.push({
              id: `map_${h.id}_p${pairIdx + 1}`,
              fileSlug: `خريطة-${h.name}-${pair.map((s) => s.name).join('-')}`,
              title: `${h.name} — ${pairNames}`,
              subtitle: examShortTitle,
              kind: 'map',
              hall: h,
              hallAssignments,
              filterSectorIds: pair.map((s) => s.id),
            });
          });
        }
        return items;
      }

      if (mapScope === 'hall_two_sectors' && selectedHallObj) {
        const hallAssignments = assignments.filter((a) => a.hallId === selectedHallObj.id);
        const sectorPairs = chunkHallSectorsForPrint(selectedHallObj, 2);
        return sectorPairs.map((pair, pairIdx) => ({
          id: `map_${selectedHallObj.id}_p${pairIdx + 1}`,
          fileSlug: `خريطة-${selectedHallObj.name}-${pair.map((s) => s.name).join('-')}`,
          title: `${selectedHallObj.name} — ${pair.map((s) => s.name).join(' و ')}`,
          subtitle: examShortTitle,
          kind: 'map',
          hall: selectedHallObj,
          hallAssignments,
          filterSectorIds: pair.map((s) => s.id),
        }));
      }

      if (mapScope === 'single_sector' && selectedHallObj) {
        const sec =
          selectedHallObj.sectors.find((s) => s.id === selectedSectorId) ??
          selectedHallObj.sectors[0];
        if (!sec) return [];
        return [
          {
            id: `single_${selectedHallObj.id}_${sec.id}`,
            fileSlug: `خريطة-${selectedHallObj.name}-${sec.name}`,
            title: `${selectedHallObj.name} – ${sec.name}`,
            subtitle: examShortTitle,
            kind: 'map',
            hall: selectedHallObj,
            hallAssignments: assignments.filter((a) => a.hallId === selectedHallObj.id),
            filterSectorIds: [sec.id],
          },
        ];
      }

      // hall_combined
      const targetHalls =
        selectedHallId === 'all' || !selectedHallObj ? participatingHalls : [selectedHallObj];
      return targetHalls.map((h) => ({
        id: `hall_combined_${h.id}`,
        fileSlug: `خريطة-${h.name}`,
        title: `خريطة ${h.name} (جميع القطاعات)`,
        subtitle: examShortTitle,
        kind: 'map',
        hall: h,
        hallAssignments: assignments.filter((a) => a.hallId === h.id),
        filterSectorIds: null,
      }));
    }

    if (printMode === 'hall_rosters') {
      const targetHalls =
        selectedHallId === 'all'
          ? participatingHalls
          : participatingHalls.filter((h) => h.id === selectedHallId);
      return targetHalls.map((h) => {
        const rows = sortAssignmentsBySpatialOrder(
          assignments.filter((a) => a.hallId === h.id),
          [h.id],
          plan.hallSnapshots
        );
        return {
          id: `hroster_${h.id}`,
          fileSlug: `كشف-${h.name}`,
          title: `كشف طلبة ${h.name}`,
          subtitle: `${examShortTitle} (${rows.length} طالب)`,
          kind: 'roster',
          hall: h,
          rosterRows: rows,
        };
      });
    }

    // grouped_rosters
    const groups = groupAssignmentsForPrint(sortedAllAssignments, rosterGroupBy);
    return groups.map((g, idx) => ({
      id: `grouped_${idx}_${g.key}`,
      fileSlug: `توزيع-${g.title}`,
      title: `كشف أماكن الجلوس — ${g.title}`,
      subtitle: `${examShortTitle}${g.subtitle ? ` · ${g.subtitle}` : ''}`,
      kind: 'roster',
      rosterRows: g.rows,
    }));
  }, [
    assignments,
    examShortTitle,
    mapScope,
    participatingHalls,
    plan.hallSnapshots,
    printMode,
    rosterGroupBy,
    selectedHallId,
    selectedHallObj,
    selectedSectorId,
    sortedAllAssignments,
  ]);

  const getOrderedPageElements = (): HTMLDivElement[] =>
    pages
      .map((p) => pageRefs.current[p.id])
      .filter((el): el is HTMLDivElement => Boolean(el));

  const handlePrintAll = async () => {
    const els = getOrderedPageElements();
    if (els.length === 0) return;
    setExportingType('print');
    try {
      await printElementsAsImages(els, orientation);
    } finally {
      setExportingType(null);
    }
  };

  const handleExportCombinedPdf = async () => {
    const els = getOrderedPageElements();
    if (els.length === 0) return;
    setExportingType('pdf_combined');
    try {
      await exportElementsAsPdf(
        els,
        `خرائط-الجلوس-${examShortTitle}-ملف-موحد.pdf`,
        orientation
      );
    } finally {
      setExportingType(null);
    }
  };

  const handleExportSeparatePdfs = async () => {
    const valid = pages
      .map((p) => ({ page: p, el: pageRefs.current[p.id] }))
      .filter((item): item is { page: PrintablePageItem; el: HTMLDivElement } => Boolean(item.el));
    if (valid.length === 0) return;
    setExportingType('pdf_separate');
    try {
      for (let i = 0; i < valid.length; i++) {
        const { page, el } = valid[i];
        await exportElementsAsPdf([el], `${page.fileSlug}-${examShortTitle}.pdf`, orientation);
        if (i < valid.length - 1) {
          await new Promise<void>((resolve) => setTimeout(resolve, 180));
        }
      }
    } finally {
      setExportingType(null);
    }
  };

  const handleExportPngs = async () => {
    const els = getOrderedPageElements();
    if (els.length === 0) return;
    setExportingType('png');
    try {
      await exportElementsAsPngFiles(els, `خرائط-الجلوس-${examShortTitle}`);
    } finally {
      setExportingType(null);
    }
  };

  const handleSelectMode = (next: PrintReportMode) => {
    setPrintMode(next);
    if (next === 'sector_maps') {
      setOrientation(mapScope === 'hall_combined' ? 'landscape' : 'portrait');
    } else {
      setOrientation('portrait');
    }
    if (
      next === 'sector_maps' &&
      (mapScope === 'hall_two_sectors' || mapScope === 'single_sector') &&
      selectedHallId === 'all' &&
      participatingHalls[0]
    ) {
      setSelectedHallId(participatingHalls[0].id);
    }
  };

  return (
    <div className="space-y-4">
      <style media="print">{`@page { size: A4 ${orientation}; margin: 6mm; }`}</style>

      {/* Print Controls Toolbar */}
      <section className="no-print bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 space-y-4 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-display text-sm sm:text-base font-extrabold text-[#0B1F3A] dark:text-white">
              مركز طباعة الخرائط والكشوف (A4) — {examShortTitle}
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              خرائط القاعات مصممة بحقول ثابتة الحجم تعرض قطاعين في كل صفحة A4 مع كشوف القاعات والصفوف.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={exportingType !== null || pages.length === 0}
              onClick={() => void handlePrintAll()}
              className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white text-xs font-extrabold cursor-pointer disabled:opacity-50 whitespace-nowrap"
            >
              <Printer className="w-4 h-4 text-[#C59B27]" />
              <span>
                {exportingType === 'print' ? 'جاري التحضير...' : `طباعة A4 (${pages.length})`}
              </span>
            </button>

            <button
              type="button"
              disabled={exportingType !== null || pages.length === 0}
              onClick={() => void handleExportCombinedPdf()}
              className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#C59B27] hover:bg-[#b58c1f] text-[#0B1F3A] text-xs font-extrabold cursor-pointer disabled:opacity-50 whitespace-nowrap"
            >
              <Download className="w-4 h-4" />
              <span>
                {exportingType === 'pdf_combined' ? 'جاري التصدير...' : 'تصدير PDF موحد'}
              </span>
            </button>

            <button
              type="button"
              disabled={exportingType !== null || pages.length === 0}
              onClick={() => void handleExportSeparatePdfs()}
              className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 text-[#0B1F3A] dark:text-slate-100 text-xs font-bold cursor-pointer disabled:opacity-50 whitespace-nowrap"
            >
              <FileDown className="w-4 h-4 text-[#1E4E8C] dark:text-[#C59B27]" />
              <span>
                {exportingType === 'pdf_separate' ? 'جاري التنزيل...' : 'ملفات PDF منفصلة'}
              </span>
            </button>

            <button
              type="button"
              disabled={exportingType !== null || pages.length === 0}
              onClick={() => void handleExportPngs()}
              className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 text-[#0B1F3A] dark:text-slate-100 text-xs font-bold cursor-pointer disabled:opacity-50 whitespace-nowrap"
            >
              <ImageDown className="w-4 h-4 text-[#1E4E8C] dark:text-[#C59B27]" />
              <span>{exportingType === 'png' ? 'جاري الحفظ...' : 'حفظ صور PNG'}</span>
            </button>
          </div>
        </div>

        {/* Report Type Selector */}
        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
          {(
            [
              { id: 'sector_maps', label: '1. طباعة خرائط القاعات والقطاعات', icon: MapIcon },
              { id: 'hall_rosters', label: '2. كشوف القاعات', icon: Layers },
              { id: 'grouped_rosters', label: '3. كشوف حسب الصف / الشعبة', icon: Layers },
            ] as const
          ).map((opt) => {
            const Icon = opt.icon;
            const active = printMode === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => handleSelectMode(opt.id)}
                className={`min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-extrabold cursor-pointer transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-[#0B1F3A] text-white'
                    : 'bg-slate-100 dark:bg-slate-800 text-[#0B1F3A] dark:text-slate-200 hover:bg-slate-200'
                }`}
              >
                <Icon className={`w-3.5 h-3.5 ${active ? 'text-[#C59B27]' : ''}`} />
                <span>{opt.label}</span>
              </button>
            );
          })}
        </div>

        {/* Dynamic Scope Controls */}
        <div className="flex flex-wrap items-end gap-3 text-xs">
          {printMode === 'sector_maps' && (
            <div>
              <label className="block text-[10px] font-bold text-slate-500 mb-1">نطاق الخريطة</label>
              <select
                aria-label="نطاق طباعة الخرائط"
                value={mapScope}
                onChange={(e) => {
                  const val = e.target.value as MapPrintScope;
                  setMapScope(val);
                  if (val === 'hall_combined') {
                    setOrientation('landscape');
                  } else {
                    setOrientation('portrait');
                  }
                  if (
                    (val === 'hall_two_sectors' || val === 'single_sector') &&
                    selectedHallId === 'all' &&
                    participatingHalls[0]
                  ) {
                    setSelectedHallId(participatingHalls[0].id);
                  }
                }}
                className="min-h-[36px] px-2.5 py-1 text-xs font-bold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              >
                <option value="all_halls_two_sectors">جميع القاعات (قطاعين في كل صفحة)</option>
                <option value="hall_two_sectors">قاعة محددة (قطاعين في كل صفحة)</option>
                <option value="single_sector">قطاع واحد منفرد</option>
                <option value="hall_combined">القاعة كاملة (جميع القطاعات في صفحة واحدة)</option>
              </select>
            </div>
          )}

          {((printMode === 'sector_maps' && mapScope !== 'all_halls_two_sectors') ||
            printMode === 'hall_rosters') && (
            <div>
              <label className="block text-[10px] font-bold text-slate-500 mb-1">القاعة</label>
              <select
                aria-label="تحديد القاعة للطباعة"
                value={selectedHallId}
                onChange={(e) => {
                  setSelectedHallId(e.target.value);
                  setSelectedSectorId('all');
                }}
                className="min-h-[36px] px-2.5 py-1 text-xs font-bold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              >
                {printMode !== 'sector_maps' || mapScope === 'hall_combined' ? (
                  <option value="all">جميع القاعات</option>
                ) : null}
                {participatingHalls.map((h) => (
                  <option key={h.id} value={h.id}>
                    {h.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          {printMode === 'sector_maps' && mapScope === 'single_sector' && selectedHallObj && (
            <div>
              <label className="block text-[10px] font-bold text-slate-500 mb-1">القطاع</label>
              <select
                aria-label="تحديد القطاع للطباعة"
                value={selectedSectorId}
                onChange={(e) => setSelectedSectorId(e.target.value)}
                className="min-h-[36px] px-2.5 py-1 text-xs font-bold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              >
                {selectedHallObj.sectors.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          {printMode === 'grouped_rosters' && (
            <div>
              <label className="block text-[10px] font-bold text-slate-500 mb-1">
                التصنيف إلى كشوف منفصلة حسب
              </label>
              <select
                aria-label="تجميع القوائم حسب"
                value={rosterGroupBy}
                onChange={(e) => setRosterGroupBy(e.target.value as 'hall' | 'class' | 'section')}
                className="min-h-[36px] px-2.5 py-1 text-xs font-bold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              >
                <option value="class">كل صف في صفحة مستقلة</option>
                <option value="section">كل شعبة في صفحة مستقلة</option>
                <option value="hall">كل قاعة في صفحة مستقلة</option>
              </select>
            </div>
          )}

          <div>
            <label className="block text-[10px] font-bold text-slate-500 mb-1">اتجاه الورقة A4</label>
            <select
              aria-label="اتجاه الورقة A4"
              value={orientation}
              onChange={(e) => setOrientation(e.target.value as SheetOrientation)}
              className="min-h-[36px] px-2.5 py-1 text-xs font-bold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            >
              <option value="portrait">عمودي (Portrait)</option>
              <option value="landscape">أفقي (Landscape)</option>
            </select>
          </div>
        </div>
      </section>

      {/* Rendered A4 Sheets Preview */}
      {pages.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-10 text-center text-xs sm:text-sm font-bold text-slate-500">
          لا توجد بيانات جاهزة للطباعة ضمن التحديد الحالي. تأكد من ربط القاعات وتوزيع الطلبة أولاً.
        </div>
      ) : (
        <div className="space-y-6 bg-slate-200/70 border border-slate-300 rounded-2xl p-3 sm:p-5 print:p-0 print:bg-white print:border-none">
          {pages.map((page, pageIdx) => {
            const sheetClass =
              orientation === 'landscape' ? 'a4-landscape-sheet' : 'a4-sheet';

            return (
              <div
                key={page.id}
                className={pageIdx < pages.length - 1 ? 'print-page-break' : undefined}
              >
                <ResponsiveSheetFrame>
                  <div
                    ref={(el) => {
                      pageRefs.current[page.id] = el;
                    }}
                    dir="rtl"
                    className={`print-a4-root print-dense-sheet print-sheet ${sheetClass} mx-auto border-2 border-[#0B1F3A] p-3 print:p-2 shadow-md bg-white text-black flex flex-col`}
                  >
                    <div className="border border-[#0B1F3A] p-2.5 print:p-1.5 flex-1 flex flex-col justify-between gap-2">
                      <div className="space-y-2">
                        <OfficialSheetHeader
                          density="roster"
                          republicHeader={settings.republicHeader}
                          ministryHeader={settings.ministryHeader}
                          directorate={settings.directorate}
                          schoolName={settings.schoolName}
                          emblemUrl={settings.emblemUrl}
                          metaItems={[
                            <span key="title" className="print-dense-text font-extrabold text-[#0B1F3A]">
                              {page.title}
                            </span>,
                            <span key="sub" className="print-dense-text font-bold text-black">
                              {page.subtitle}
                            </span>,
                            <span key="year" className="print-dense-text font-semibold text-black">
                              العام الدراسي:{' '}
                              <span dir="ltr" className="print-dense-number-sm font-bold tabular-nums whitespace-nowrap">
                                {settings.academicYear}
                              </span>
                            </span>,
                          ]}
                        />

                        {page.kind === 'map' && page.hall && (
                          <ExamHallMapView
                            hall={page.hall}
                            mode="print"
                            assignments={page.hallAssignments ?? []}
                            filterSectorIds={page.filterSectorIds}
                            printOrientation={orientation}
                          />
                        )}

                        {page.kind === 'roster' && page.rosterRows && (
                          <table className="w-full text-center border-collapse text-[11px]">
                            <thead>
                              <tr className="bg-[#0B1F3A] text-white">
                                <th className="print-dense-text p-1.5 border border-black w-8">ت</th>
                                <th className="print-dense-text p-1.5 border border-black">اسم الطالب الكامل</th>
                                <th className="print-dense-text p-1.5 border border-black">الصف / الشعبة</th>
                                <th className="print-dense-text p-1.5 border border-black">القاعة</th>
                                <th className="print-dense-text p-1.5 border border-black">القطاع</th>
                                <th className="print-dense-text p-1.5 border border-black">السرة</th>
                                <th className="print-dense-text p-1.5 border border-black w-24">الرقم الامتحاني</th>
                              </tr>
                            </thead>
                            <tbody>
                              {page.rosterRows.map((row, rIdx) => (
                                <tr key={row.id} className="odd:bg-white even:bg-slate-50">
                                  <td className="print-dense-number-sm p-1.5 border border-black font-bold tabular-nums">
                                    {rIdx + 1}
                                  </td>
                                  <td className="print-dense-text p-1.5 border border-black font-extrabold text-right">
                                    {row.studentFullName}
                                  </td>
                                  <td className="print-dense-text p-1.5 border border-black">
                                    {row.className} / {row.sectionName}
                                  </td>
                                  <td className="print-dense-text p-1.5 border border-black font-bold">
                                    {row.hallName}
                                  </td>
                                  <td className="print-dense-text p-1.5 border border-black">{row.sectorName}</td>
                                  <td className="print-dense-text p-1.5 border border-black">{row.columnName}</td>
                                  <td className="print-dense-number p-1.5 border border-black font-mono font-extrabold tabular-nums">
                                    {row.examSeatNumber || '—'}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        )}
                      </div>

                      <div className="pt-1.5 border-t border-[#0B1F3A] flex items-end justify-between gap-4">
                        <div className="print-dense-footer space-y-0.5 text-[10px] text-neutral-700 font-semibold">
                          <p className="print-dense-footer">{settings.footerText}</p>
                          <p className="print-dense-footer tabular-nums">
                            تاريخ الطباعة: <span className="print-dense-number-sm">{new Date().toLocaleDateString('ar-IQ')}</span>
                          </p>
                        </div>
                        <PrincipalSignature density="roster" />
                      </div>
                    </div>
                  </div>
                </ResponsiveSheetFrame>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
