import { useMemo, useRef, useState } from 'react';
import {
  Download,
  FileDown,
  ImageDown,
  Layers,
  Map as MapIcon,
  Printer,
  Scissors,
  ShieldCheck,
  Ticket,
} from 'lucide-react';
import {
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

type PrintReportMode =
  | 'sector_maps'
  | 'seat_cards'
  | 'hall_rosters'
  | 'grouped_rosters';

type MapPrintScope = 'all_halls_sectors' | 'hall_all_sectors' | 'single_sector' | 'hall_combined';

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
  kind: 'map' | 'roster' | 'cards';
  hall?: ExamHallTemplate;
  hallAssignments?: ExamSeatAssignment[];
  filterSectorId?: string | null;
  rosterRows?: ExamSeatAssignment[];
  cardsRows?: ExamSeatAssignment[];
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
  const [mapScope, setMapScope] = useState<MapPrintScope>('all_halls_sectors');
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
      if (mapScope === 'all_halls_sectors') {
        const items: PrintablePageItem[] = [];
        for (const h of participatingHalls) {
          const hallAssignments = assignments.filter((a) => a.hallId === h.id);
          const sortedSecs = [...(h.sectors || [])].sort((a, b) => a.order - b.order);
          for (const sec of sortedSecs) {
            items.push({
              id: `map_${h.id}_${sec.id}`,
              fileSlug: `خريطة-${h.name}-${sec.name}`,
              title: `${h.name} – ${sec.name}`,
              subtitle: examShortTitle,
              kind: 'map',
              hall: h,
              hallAssignments,
              filterSectorId: sec.id,
            });
          }
        }
        return items;
      }

      if (mapScope === 'hall_all_sectors' && selectedHallObj) {
        const hallAssignments = assignments.filter((a) => a.hallId === selectedHallObj.id);
        return [...(selectedHallObj.sectors || [])]
          .sort((a, b) => a.order - b.order)
          .map((sec) => ({
            id: `map_${selectedHallObj.id}_${sec.id}`,
            fileSlug: `خريطة-${selectedHallObj.name}-${sec.name}`,
            title: `${selectedHallObj.name} – ${sec.name}`,
            subtitle: examShortTitle,
            kind: 'map',
            hall: selectedHallObj,
            hallAssignments,
            filterSectorId: sec.id,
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
            filterSectorId: sec.id,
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
        filterSectorId: null,
      }));
    }

    if (printMode === 'seat_cards') {
      const hallFiltered =
        selectedHallId === 'all'
          ? sortedAllAssignments
          : sortedAllAssignments.filter((a) => a.hallId === selectedHallId);
      const sourceRows =
        selectedHallId !== 'all' && selectedSectorId !== 'all'
          ? hallFiltered.filter((a) => a.sectorId === selectedSectorId)
          : hallFiltered;

      const cardsPerPage = orientation === 'landscape' ? 6 : 8;
      const chunks: ExamSeatAssignment[][] = [];
      for (let i = 0; i < sourceRows.length; i += cardsPerPage) {
        chunks.push(sourceRows.slice(i, i + cardsPerPage));
      }
      return chunks.map((chunk, idx) => ({
        id: `cards_p${idx + 1}`,
        fileSlug: `بطاقات-الجلوس-صفحة-${idx + 1}`,
        title: `بطاقات الجلوس الامتحانية للقص واللصق (صفحة ${idx + 1})`,
        subtitle: `${examShortTitle} (${chunk.length} بطاقة)`,
        kind: 'cards',
        cardsRows: chunk,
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
    orientation,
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
        `أماكن-الجلوس-${examShortTitle}-ملف-موحد.pdf`,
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
      await exportElementsAsPngFiles(els, `أماكن-الجلوس-${examShortTitle}`);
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
      (mapScope === 'hall_all_sectors' || mapScope === 'single_sector') &&
      selectedHallId === 'all' &&
      participatingHalls[0]
    ) {
      setSelectedHallId(participatingHalls[0].id);
    }
  };

  return (
    <div className="space-y-4">
      <style media="print">{`@page { size: A4 ${orientation}; margin: 7mm; }`}</style>

      {/* Print Controls Toolbar */}
      <section className="no-print bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 space-y-4 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-display text-sm sm:text-base font-extrabold text-[#0B1F3A] dark:text-white">
              مركز الطباعة والقص الشامل (A4) — {examShortTitle}
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              طباعة خرائط القطاعات والقاعات، أو استخراج بطاقات الطلبة المنفصلة بعلامات قص جاهزة للصق.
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
              { id: 'sector_maps', label: '1. طباعة خرائط القطاعات والقاعات', icon: MapIcon },
              { id: 'seat_cards', label: '2. طباعة بطاقات الطلبة (قص ولصق)', icon: Ticket },
              { id: 'hall_rosters', label: 'كشوف القاعات', icon: Layers },
              { id: 'grouped_rosters', label: 'كشوف حسب الصف / الشعبة', icon: Layers },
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
                    (val === 'hall_all_sectors' || val === 'single_sector') &&
                    selectedHallId === 'all' &&
                    participatingHalls[0]
                  ) {
                    setSelectedHallId(participatingHalls[0].id);
                  }
                }}
                className="min-h-[36px] px-2.5 py-1 text-xs font-bold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              >
                <option value="all_halls_sectors">جميع القاعات والقطاعات (كل قطاع في صفحة)</option>
                <option value="hall_all_sectors">جميع قطاعات قاعة محددة (كل قطاع في صفحة)</option>
                <option value="single_sector">قطاع واحد محدد</option>
                <option value="hall_combined">قاعة كاملة (جميع القطاعات في صفحة واحدة)</option>
              </select>
            </div>
          )}

          {((printMode === 'sector_maps' && mapScope !== 'all_halls_sectors') ||
            printMode === 'hall_rosters' ||
            printMode === 'seat_cards') && (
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

          {((printMode === 'sector_maps' && mapScope === 'single_sector') ||
            (printMode === 'seat_cards' && selectedHallId !== 'all')) &&
            selectedHallObj && (
              <div>
                <label className="block text-[10px] font-bold text-slate-500 mb-1">القطاع</label>
                <select
                  aria-label="تحديد القطاع للطباعة"
                  value={selectedSectorId}
                  onChange={(e) => setSelectedSectorId(e.target.value)}
                  className="min-h-[36px] px-2.5 py-1 text-xs font-bold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                >
                  {printMode === 'seat_cards' && <option value="all">جميع قطاعات القاعة</option>}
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
                    className={`print-sheet ${sheetClass} mx-auto border-2 border-[#0B1F3A] p-4 print:p-2.5 shadow-md bg-white text-black flex flex-col`}
                  >
                    <div className="border border-[#0B1F3A] p-3.5 print:p-2 flex-1 flex flex-col justify-between gap-3">
                      <div className="space-y-3">
                        <OfficialSheetHeader
                          density="roster"
                          republicHeader={settings.republicHeader}
                          ministryHeader={settings.ministryHeader}
                          directorate={settings.directorate}
                          schoolName={settings.schoolName}
                          emblemUrl={settings.emblemUrl}
                          metaItems={[
                            <span key="title" className="font-extrabold text-[#0B1F3A]">
                              {page.title}
                            </span>,
                            <span key="sub" className="font-bold text-black">
                              {page.subtitle}
                            </span>,
                            <span key="year" className="font-semibold text-black">
                              العام الدراسي:{' '}
                              <span dir="ltr" className="font-bold tabular-nums whitespace-nowrap">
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
                            filterSectorId={page.filterSectorId}
                            compactPrint={orientation === 'landscape'}
                          />
                        )}

                        {page.kind === 'roster' && page.rosterRows && (
                          <table className="w-full text-center border-collapse text-[11px]">
                            <thead>
                              <tr className="bg-[#0B1F3A] text-white">
                                <th className="p-1.5 border border-black w-8">ت</th>
                                <th className="p-1.5 border border-black">اسم الطالب الكامل</th>
                                <th className="p-1.5 border border-black">الصف / الشعبة</th>
                                <th className="p-1.5 border border-black">القاعة</th>
                                <th className="p-1.5 border border-black">القطاع</th>
                                <th className="p-1.5 border border-black">السرة</th>
                                <th className="p-1.5 border border-black w-24">الرقم الامتحاني</th>
                              </tr>
                            </thead>
                            <tbody>
                              {page.rosterRows.map((row, rIdx) => (
                                <tr key={row.id} className="odd:bg-white even:bg-slate-50">
                                  <td className="p-1.5 border border-black font-bold tabular-nums">
                                    {rIdx + 1}
                                  </td>
                                  <td className="p-1.5 border border-black font-extrabold text-right">
                                    {row.studentFullName}
                                  </td>
                                  <td className="p-1.5 border border-black">
                                    {row.className} / {row.sectionName}
                                  </td>
                                  <td className="p-1.5 border border-black font-bold">
                                    {row.hallName}
                                  </td>
                                  <td className="p-1.5 border border-black">{row.sectorName}</td>
                                  <td className="p-1.5 border border-black">{row.columnName}</td>
                                  <td className="p-1.5 border border-black font-mono font-extrabold tabular-nums">
                                    {row.examSeatNumber || '—'}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        )}

                        {page.kind === 'cards' && page.cardsRows && (
                          <div className="space-y-2">
                            <div className="flex items-center justify-between text-[10px] font-bold text-slate-600 px-1">
                              <span className="inline-flex items-center gap-1">
                                <Scissors className="w-3 h-3 text-[#0B1F3A]" />
                                <span>قص البطاقات على امتداد الحدود المنقطة ولصقها على مكان الطالب</span>
                              </span>
                              <span className="tabular-nums">{page.cardsRows.length} بطاقة</span>
                            </div>

                            <div className="grid grid-cols-2 gap-3">
                              {page.cardsRows.map((card) => {
                                const longName = card.studentFullName.length > 26;
                                return (
                                  /* Dashed Cut-Guide Perimeter around Each Desk Card */
                                  <div
                                    key={card.id}
                                    className="relative border border-dashed border-slate-400 p-2 bg-white break-inside-avoid"
                                  >
                                    {/* Corner Cut Marks */}
                                    <span className="absolute -top-0.5 -right-0.5 w-2 h-2 border-t-2 border-r-2 border-black" />
                                    <span className="absolute -top-0.5 -left-0.5 w-2 h-2 border-t-2 border-l-2 border-black" />
                                    <span className="absolute -bottom-0.5 -right-0.5 w-2 h-2 border-b-2 border-r-2 border-black" />
                                    <span className="absolute -bottom-0.5 -left-0.5 w-2 h-2 border-b-2 border-l-2 border-black" />

                                    <div className="border-2 border-[#0B1F3A] bg-white text-black flex flex-col justify-between min-h-[168px]">
                                      {/* Card Top Navy Header */}
                                      <div className="bg-[#0B1F3A] text-white px-2.5 py-1.5 flex items-center justify-between gap-2 border-b-2 border-[#C59B27]">
                                        <div className="flex items-center gap-1.5 min-w-0">
                                          {settings.emblemUrl ? (
                                            <img
                                              src={settings.emblemUrl}
                                              alt={settings.schoolName}
                                              referrerPolicy="no-referrer"
                                              className="w-6 h-6 rounded bg-white p-0.5 object-contain shrink-0"
                                            />
                                          ) : (
                                            <ShieldCheck className="w-4 h-4 text-[#C59B27] shrink-0" />
                                          )}
                                          <span className="text-[10px] font-extrabold truncate">
                                            {settings.schoolName}
                                          </span>
                                        </div>
                                        <span className="text-[9.5px] font-bold text-[#C59B27] shrink-0">
                                          {card.examTitle} · {settings.academicYear}
                                        </span>
                                      </div>

                                      {/* Card Body: Name, Class/Section, Prominent Exam Seat Number */}
                                      <div className="p-2.5 text-center space-y-1.5 flex-1 flex flex-col justify-center">
                                        <h4
                                          className={`font-display font-extrabold text-[#0B1F3A] leading-snug text-balance ${
                                            longName ? 'text-xs' : 'text-sm'
                                          }`}
                                        >
                                          {card.studentFullName}
                                        </h4>
                                        <p className="text-[11px] font-bold text-slate-700">
                                          {card.className} — شعبة {card.sectionName}
                                        </p>

                                        <div className="pt-1 flex items-center justify-center">
                                          <div className="inline-flex items-center gap-2 px-3.5 py-1 rounded-md border-2 border-[#C59B27] bg-[#FBF7EB]">
                                            <span className="text-[10px] font-extrabold text-[#0B1F3A]">
                                              الرقم الامتحاني
                                            </span>
                                            <span className="font-mono text-xl font-extrabold text-[#0B1F3A] tabular-nums leading-none">
                                              {card.examSeatNumber || '—'}
                                            </span>
                                          </div>
                                        </div>
                                      </div>

                                      {/* Card Bottom Desk Location Strip (Hall · Sector · Column) */}
                                      <div className="px-2.5 py-1 bg-slate-100 border-t border-slate-300 flex items-center justify-center gap-2 text-[10px] font-bold text-[#0B1F3A]">
                                        <span>{card.hallName}</span>
                                        <span aria-hidden="true">·</span>
                                        <span>{card.sectorName}</span>
                                        <span aria-hidden="true">·</span>
                                        <span>{card.columnName}</span>
                                      </div>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        )}
                      </div>

                      <div className="pt-2 border-t border-[#0B1F3A] flex items-end justify-between gap-4">
                        <div className="space-y-0.5 text-[10.5px] text-neutral-700 font-semibold">
                          <p>{settings.footerText}</p>
                          <p className="tabular-nums">
                            تاريخ الطباعة: {new Date().toLocaleDateString('ar-IQ')}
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
