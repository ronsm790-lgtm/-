import {
  ArrowLeftRight,
  Compass,
  Minus,
  MoveLeft,
  MoveRight,
  Plus,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import {
  buildSeatSlotKey,
  getColumnStudentSlotsCount,
} from '../../lib/examSeatingRules.ts';
import type {
  ExamHallBench,
  ExamHallColumn,
  ExamHallSeatSlot,
  ExamHallSector,
  ExamHallTemplate,
  ExamSeatAssignment,
} from '../../types/school.ts';

export type ExamHallMapMode = 'designer' | 'admin_seating' | 'student_highlight' | 'print';

export interface ExamHallMapHeaderInfo {
  schoolName: string;
  emblemUrl?: string;
  examTitle: string;
  academicYear: string;
  subtitle?: string;
}

export interface ExamHallMapViewProps {
  hall: ExamHallTemplate;
  mode: ExamHallMapMode;
  assignments?: ExamSeatAssignment[];
  /** Optional official header displayed on the map (school logo, name, exam, academic year) */
  mapHeader?: ExamHallMapHeaderInfo | null;
  /** Used when occupied keys are supplied explicitly alongside assignments */
  occupiedSlotKeys?: string[];
  /** The exact slot belonging to the signed-in student in student_highlight mode */
  studentSeatSlotKey?: string | null;
  studentExamSeatNumber?: string | null;
  /** Currently selected student in admin_seating mode to place/swap on click */
  selectedStudentId?: number | null;
  /** Filter to print/display a single sector when requested */
  filterSectorId?: string | null;
  /** Filter to print/display a specific subset of sectors (e.g. 2 sectors per A4 page) */
  filterSectorIds?: string[] | null;
  /** Print sheet orientation hint so fixed card sizes fit 2 sectors per A4 page cleanly */
  printOrientation?: 'portrait' | 'landscape';
  /** Compact spacing for dense layouts */
  compactPrint?: boolean;
  /** Interactive callbacks for admin_seating mode */
  onSeatClick?: (slot: ExamHallSeatSlot, occupant?: ExamSeatAssignment) => void;
  onUnassignSeat?: (assignment: ExamSeatAssignment) => void;
  /** Interactive callbacks for designer mode */
  onRenameSector?: (sectorId: string, name: string) => void;
  onRemoveSector?: (sectorId: string) => void;
  onMoveSector?: (fromIndex: number, toIndex: number) => void;
  onAddColumn?: (sectorId: string) => void;
  onRenameColumn?: (sectorId: string, columnId: string, name: string) => void;
  onRemoveColumn?: (sectorId: string, columnId: string) => void;
  onMoveColumnOrder?: (sectorId: string, fromIndex: number, toIndex: number) => void;
  onChangeColumnCapacity?: (sectorId: string, columnId: string, nextCount: number) => void;
}

const COLUMN_HEADER_TONES = [
  {
    headerBg: 'bg-[#FBF7EB] dark:bg-amber-950/35 border-[#E5D399] dark:border-amber-800/60',
    headerText: 'text-[#0B1F3A] dark:text-amber-200',
    printHeaderBg: 'bg-[#FBF7EB]',
  },
  {
    headerBg: 'bg-[#EEF3FA] dark:bg-sky-950/35 border-[#C6D6EC] dark:border-sky-800/60',
    headerText: 'text-[#0B1F3A] dark:text-sky-200',
    printHeaderBg: 'bg-[#EEF3FA]',
  },
  {
    headerBg: 'bg-[#F1F5F9] dark:bg-slate-800 border-[#CBD5E1] dark:border-slate-700',
    headerText: 'text-[#0B1F3A] dark:text-slate-100',
    printHeaderBg: 'bg-[#F1F5F9]',
  },
];

function enumerateColumnStudentSlots(
  hall: ExamHallTemplate,
  sec: ExamHallSector,
  col: ExamHallColumn
): ExamHallSeatSlot[] {
  const slots: ExamHallSeatSlot[] = [];
  const sortedBenches: ExamHallBench[] = [...(col.benches || [])].sort(
    (a, b) => a.benchNumber - b.benchNumber
  );
  for (const bench of sortedBenches) {
    const count = Math.max(1, Number(bench.seatsCount) || 1);
    for (let seatIdx = 1; seatIdx <= count; seatIdx++) {
      slots.push({
        hallId: hall.id,
        hallName: hall.name,
        hallCode: hall.code,
        sectorId: sec.id,
        sectorName: sec.name,
        sectorOrder: sec.order,
        columnId: col.id,
        columnName: col.name,
        columnOrder: col.order,
        benchId: bench.id,
        benchNumber: bench.benchNumber,
        seatIndex: seatIdx,
        seatSlotKey: buildSeatSlotKey(hall.id, sec.id, col.id, bench.id, seatIdx),
      });
    }
  }
  return slots;
}

function getFixedPrintCardHeightClass(
  maxSlotsInHall: number,
  printOrientation: 'portrait' | 'landscape',
  compactPrint: boolean
): string {
  if (printOrientation === 'landscape' || compactPrint) {
    if (maxSlotsInHall <= 9) return 'h-[48px]';
    if (maxSlotsInHall <= 12) return 'h-[40px]';
    return 'h-[34px]';
  }
  if (maxSlotsInHall <= 10) return 'h-[58px]';
  if (maxSlotsInHall <= 12) return 'h-[50px]';
  if (maxSlotsInHall <= 15) return 'h-[42px]';
  return 'h-[36px]';
}

export function ExamHallMapView({
  hall,
  mode,
  assignments = [],
  mapHeader = null,
  studentSeatSlotKey = null,
  studentExamSeatNumber = null,
  selectedStudentId = null,
  filterSectorId = null,
  filterSectorIds = null,
  printOrientation = 'portrait',
  compactPrint = false,
  onSeatClick,
  onUnassignSeat,
  onRenameSector,
  onRemoveSector,
  onMoveSector,
  onAddColumn,
  onRenameColumn,
  onRemoveColumn,
  onMoveColumnOrder,
  onChangeColumnCapacity,
}: ExamHallMapViewProps) {
  const isPrint = mode === 'print';
  const isDesigner = mode === 'designer';
  const isAdminSeating = mode === 'admin_seating';
  const isStudentHighlight = mode === 'student_highlight';
  const isPrintLike = isPrint || (isStudentHighlight && compactPrint);

  const assignmentBySlot = new Map<string, ExamSeatAssignment>();
  for (const a of assignments) {
    assignmentBySlot.set(a.seatSlotKey, a);
  }

  const allHallSectors = [...(hall.sectors || [])].sort((a, b) => a.order - b.order);
  const maxSlotsInHall = allHallSectors.reduce((maxAcc, sec) => {
    for (const col of sec.columns || []) {
      const cnt = getColumnStudentSlotsCount(col);
      if (cnt > maxAcc) maxAcc = cnt;
    }
    return maxAcc;
  }, 0);

  const sectorFilterSet =
    Array.isArray(filterSectorIds) && filterSectorIds.length > 0
      ? new Set(filterSectorIds)
      : filterSectorId
        ? new Set([filterSectorId])
        : null;

  const sortedSectors: ExamHallSector[] = sectorFilterSet
    ? allHallSectors.filter((s) => sectorFilterSet.has(s.id))
    : allHallSectors;

  const fixedPrintHeightClass = getFixedPrintCardHeightClass(
    maxSlotsInHall,
    printOrientation,
    compactPrint
  );

  const renderStudentCard = (slot: ExamHallSeatSlot, positionInCol: number) => {
    const slotKey = slot.seatSlotKey;
    const occupant = assignmentBySlot.get(slotKey);

    if (isDesigner) {
      return (
        <div
          key={slotKey}
          className="h-[52px] shrink-0 overflow-hidden rounded-lg border border-dashed border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 px-2.5 flex items-center justify-between gap-2"
        >
          <span className="text-xs font-extrabold text-[#0B1F3A] dark:text-slate-200 tabular-nums">
            طالب ({positionInCol})
          </span>
          <span className="text-[10px] font-semibold text-slate-400 dark:text-slate-500">
            حقل ثابت
          </span>
        </div>
      );
    }

    // Print mode & compactPrint student A4 sheet: strictly fixed cell geometry regardless of empty/occupied
    if (isPrintLike) {
      const isStudentMine = isStudentHighlight && studentSeatSlotKey === slotKey;
      const effectiveSeatNumber = isStudentMine
        ? studentExamSeatNumber || occupant?.examSeatNumber || '—'
        : occupant?.examSeatNumber || '—';

      return (
        <div
          key={slotKey}
          aria-current={isStudentMine ? 'true' : undefined}
          className={`${fixedPrintHeightClass} shrink-0 overflow-hidden border px-1.5 py-1 flex flex-col items-center justify-between text-center ${
            isStudentMine
              ? 'border-2 border-emerald-600 bg-emerald-50 text-emerald-950'
              : occupant
                ? 'border-[#0B1F3A] bg-white text-black'
                : 'border-dashed border-slate-300 bg-slate-50/60 text-slate-400'
          }`}
        >
          {occupant || isStudentMine ? (
            <>
              <p
                className={`font-display font-extrabold text-[10px] leading-[1.15] line-clamp-2 w-full ${
                  isStudentMine ? 'text-emerald-950' : 'text-[#0B1F3A]'
                }`}
              >
                {occupant?.studentFullName || 'موقعك الامتحاني'}
              </p>
              <div
                className={`w-full pt-0.5 border-t flex items-center justify-between gap-1 ${
                  isStudentMine ? 'border-emerald-200' : 'border-slate-200'
                }`}
              >
                <span
                  className={`text-[8.5px] font-bold truncate ${
                    isStudentMine ? 'text-emerald-800' : 'text-slate-600'
                  }`}
                >
                  {occupant ? `${occupant.className} / ${occupant.sectionName}` : 'مقعدك'}
                </span>
                <span
                  className={`px-1.5 py-0.25 border font-mono text-[9.5px] font-extrabold tabular-nums leading-none shrink-0 ${
                    isStudentMine
                      ? 'border-emerald-500 bg-emerald-100 text-emerald-950'
                      : 'border-[#C59B27] bg-[#FBF7EB] text-[#0B1F3A]'
                  }`}
                >
                  {effectiveSeatNumber}
                </span>
              </div>
            </>
          ) : (
            <div className="flex-1 w-full flex items-center justify-center">
              <span className="text-[9.5px] font-semibold text-slate-400">شاغر</span>
            </div>
          )}
        </div>
      );
    }

    // Interactive Admin Seating & Interactive Student Map share IDENTICAL fixed-height card design (h-[94px])
    const isSelectedAdmin =
      isAdminSeating && selectedStudentId !== null && occupant?.studentId === selectedStudentId;
    const isMineStudent = isStudentHighlight && studentSeatSlotKey === slotKey;
    const canPlaceHint = isAdminSeating && selectedStudentId !== null;
    const effectiveSeatNum = isMineStudent
      ? studentExamSeatNumber || occupant?.examSeatNumber || '—'
      : occupant?.examSeatNumber || '—';

    const cardToneClass = isMineStudent
      ? 'bg-emerald-50 dark:bg-emerald-950/45 border-2 border-emerald-500 text-emerald-950 dark:text-emerald-100 shadow-xs'
      : isSelectedAdmin
        ? 'bg-[#0B1F3A] text-white border-2 border-[#C59B27] shadow-sm'
        : occupant
          ? `bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-700 text-[#0B1F3A] dark:text-slate-100 shadow-2xs ${
              isAdminSeating ? 'hover:border-[#1E4E8C]' : ''
            }`
          : canPlaceHint
            ? 'bg-emerald-50/70 dark:bg-emerald-950/25 border-emerald-400 dark:border-emerald-700 border-dashed text-emerald-900 dark:text-emerald-200 hover:bg-emerald-100'
            : 'bg-slate-50/70 dark:bg-slate-900/50 border-dashed border-slate-300 dark:border-slate-700 text-slate-400 dark:text-slate-500';

    const content = (
      <>
        {occupant || isMineStudent ? (
          <>
            <p
              className={`font-display text-xs font-extrabold leading-tight line-clamp-2 w-full px-1 ${
                isMineStudent
                  ? 'text-emerald-950 dark:text-emerald-100'
                  : isSelectedAdmin
                    ? 'text-white'
                    : 'text-[#0B1F3A] dark:text-white'
              }`}
            >
              {occupant?.studentFullName || 'موقعك المعتمد'}
            </p>

            <p
              className={`text-[10.5px] font-semibold truncate w-full leading-tight ${
                isMineStudent
                  ? 'text-emerald-800 dark:text-emerald-300'
                  : isSelectedAdmin
                    ? 'text-slate-200'
                    : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              {occupant ? `${occupant.className} — شعبة ${occupant.sectionName}` : 'مقعدك'}
            </p>

            <div
              className={`w-full pt-1 border-t flex items-center justify-center ${
                isMineStudent
                  ? 'border-emerald-200 dark:border-emerald-800'
                  : isSelectedAdmin
                    ? 'border-white/20'
                    : 'border-slate-100 dark:border-slate-800'
              }`}
            >
              <span
                className={`inline-block px-2.5 py-0.5 rounded-md font-mono text-sm font-extrabold tabular-nums leading-tight ${
                  isMineStudent
                    ? 'bg-emerald-100 dark:bg-emerald-900/70 border border-emerald-400 text-emerald-950 dark:text-emerald-100'
                    : isSelectedAdmin
                      ? 'bg-[#C59B27] text-[#0B1F3A]'
                      : 'bg-[#FBF7EB] dark:bg-[#132F56] border border-[#C59B27]/60 text-[#0B1F3A] dark:text-[#C59B27]'
                }`}
              >
                {effectiveSeatNum}
              </span>
            </div>
          </>
        ) : (
          <div className="flex-1 flex items-center justify-center w-full">
            <span className="text-[11px] font-bold">
              {canPlaceHint ? 'اضغط للتسكين' : 'شاغر'}
            </span>
          </div>
        )}
      </>
    );

    return (
      <div
        key={slotKey}
        aria-current={isMineStudent ? 'true' : undefined}
        className={`h-[94px] shrink-0 overflow-hidden rounded-xl border transition-colors p-2 text-center relative flex flex-col justify-between gap-1 ${cardToneClass}`}
      >
        {isAdminSeating ? (
          <button
            type="button"
            onClick={() => onSeatClick?.(slot, occupant)}
            className="w-full h-full flex flex-col items-center justify-between text-center gap-1 cursor-pointer focus:outline-none"
          >
            {content}
          </button>
        ) : (
          <div className="w-full h-full flex flex-col items-center justify-between text-center gap-1">
            {content}
          </div>
        )}

        {isAdminSeating && occupant && onUnassignSeat && (
          <button
            type="button"
            title="إخراج الطالب من هذا المقعد"
            aria-label={`تفريغ مقعد ${occupant.studentFullName}`}
            onClick={(e) => {
              e.stopPropagation();
              onUnassignSeat(occupant);
            }}
            className="absolute top-1 left-1 w-5 h-5 rounded-md inline-flex items-center justify-center bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-600 cursor-pointer"
          >
            <X className="w-3 h-3" />
          </button>
        )}
      </div>
    );
  };

  // Print Grid: place 2 sectors side-by-side cleanly inside a single hall map frame
  const sectorsContainerClass = isPrintLike
    ? sortedSectors.length >= 2
      ? 'grid grid-cols-2 gap-2 items-stretch'
      : 'grid grid-cols-1 gap-2 items-stretch'
    : 'space-y-4';

  return (
    <div dir="rtl" className={isPrintLike ? 'space-y-1.5' : 'space-y-4'}>
      {/* Optional Official School / Exam / Academic Year Map Header (Screen Mode) */}
      {mapHeader && !isPrintLike && (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-[#0B1F3A] text-white px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            {mapHeader.emblemUrl ? (
              <img
                src={mapHeader.emblemUrl}
                alt={`شعار ${mapHeader.schoolName}`}
                referrerPolicy="no-referrer"
                className="w-11 h-11 rounded-xl bg-white p-1 object-contain border border-[#C59B27] shrink-0"
              />
            ) : (
              <div className="w-11 h-11 rounded-xl bg-[#132F56] border border-[#C59B27] flex items-center justify-center shrink-0">
                <ShieldCheck className="w-6 h-6 text-[#C59B27]" />
              </div>
            )}
            <div className="min-w-0">
              <h3 className="font-display text-sm sm:text-base font-extrabold text-white truncate">
                {mapHeader.schoolName}
              </h3>
              <p className="text-xs text-[#C59B27] font-bold">
                {mapHeader.examTitle} · العام الدراسي{' '}
                <span dir="ltr" className="tabular-nums">
                  {mapHeader.academicYear}
                </span>
              </p>
            </div>
          </div>
          {mapHeader.subtitle && (
            <span className="text-xs font-bold text-slate-200">{mapHeader.subtitle}</span>
          )}
        </div>
      )}

      {/* Hall Front Reference Bar */}
      {isPrintLike ? (
        <div className="border-2 border-[#0B1F3A] bg-white p-1.5 space-y-1.5">
          <div className="bg-[#0B1F3A] text-white px-2.5 py-1 flex items-center justify-between gap-2 text-[10.5px] font-extrabold">
            <span>{hall.name}</span>
            <span className="text-[#C59B27]">
              {hall.frontLabel || 'مقدمة القاعة (منصة المراقبة / السبورة)'}
            </span>
            <span className="tabular-nums text-[10px] text-slate-200">
              {sortedSectors.map((s) => s.name).join(' + ')}
            </span>
          </div>

          <div className={sectorsContainerClass}>
            {sortedSectors.map((sec) => {
              const sortedCols = [...(sec.columns || [])].sort((a, b) => a.order - b.order);
              const colSlotsLists = sortedCols.map((col) =>
                enumerateColumnStudentSlots(hall, sec, col)
              );

              return (
                <div
                  key={sec.id}
                  className="border border-[#0B1F3A] bg-white p-1.5 space-y-1.5 flex flex-col"
                >
                  <div className="flex items-center justify-between gap-1 pb-1 border-b border-[#0B1F3A]">
                    <div className="flex items-center gap-1.5">
                      <div className="w-1.5 h-3.5 bg-[#C59B27]" aria-hidden="true" />
                      <h4 className="font-display text-xs font-extrabold text-[#0B1F3A]">
                        {sec.name}
                      </h4>
                    </div>
                    <span className="text-[9.5px] font-bold text-[#0B1F3A] tabular-nums">
                      {sortedCols.length} سرر ·{' '}
                      {colSlotsLists.reduce((acc, list) => acc + list.length, 0)} مقعد
                    </span>
                  </div>

                  <div
                    className="grid gap-1 flex-1"
                    style={{
                      gridTemplateColumns: `repeat(${Math.max(1, sortedCols.length)}, minmax(0, 1fr))`,
                    }}
                  >
                    {sortedCols.map((col, colIdx) => {
                      const colSlots = colSlotsLists[colIdx];
                      const tone = COLUMN_HEADER_TONES[colIdx % COLUMN_HEADER_TONES.length];

                      return (
                        <div
                          key={col.id}
                          className="border border-slate-400 bg-white p-1 space-y-1 flex flex-col"
                        >
                          <div
                            className={`border border-[#0B1F3A] px-1 py-0.5 text-center ${tone.printHeaderBg}`}
                          >
                            <span className="text-[10px] font-extrabold text-[#0B1F3A] block truncate">
                              {col.name}
                            </span>
                          </div>
                          <div className="space-y-1 flex-1">
                            {colSlots.map((slot, idx) => renderStudentCard(slot, idx + 1))}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <>
          <div className="rounded-xl border border-[#0B1F3A]/20 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 text-[#0B1F3A] dark:text-slate-100 text-center px-3 py-2 flex items-center justify-center gap-2">
            <Compass className="w-4 h-4 text-[#C59B27] shrink-0" />
            <span className="font-display text-xs font-extrabold">
              {hall.frontLabel || 'مقدمة القاعة (منصة المراقبة / السبورة)'}
            </span>
          </div>

          <div className={sectorsContainerClass}>
            {sortedSectors.map((sec, secIdx) => {
              const sortedCols = [...(sec.columns || [])].sort((a, b) => a.order - b.order);
              const colSlotsLists = sortedCols.map((col) =>
                enumerateColumnStudentSlots(hall, sec, col)
              );

              return (
                <div
                  key={sec.id}
                  className="rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-3.5 sm:p-4 space-y-3 shadow-xs"
                >
                  {/* Sector Banner */}
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-200 dark:border-slate-800">
                    {isDesigner && onRenameSector ? (
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-extrabold text-slate-500 dark:text-slate-400">
                          {hall.name} –
                        </span>
                        <input
                          type="text"
                          aria-label={`اسم ${sec.name}`}
                          value={sec.name}
                          onChange={(e) => onRenameSector(sec.id, e.target.value)}
                          className="min-h-[34px] px-2.5 py-1 text-xs font-extrabold text-[#0B1F3A] dark:text-white rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 w-44"
                        />
                      </div>
                    ) : (
                      <div className="flex items-center gap-2">
                        <div className="w-2 h-5 rounded-sm bg-[#C59B27]" aria-hidden="true" />
                        <h4 className="font-display font-extrabold text-sm sm:text-base text-[#0B1F3A] dark:text-white">
                          {hall.name} – {sec.name}
                        </h4>
                      </div>
                    )}

                    {isDesigner ? (
                      <div className="flex flex-wrap items-center gap-1">
                        {onMoveSector && secIdx > 0 && (
                          <button
                            type="button"
                            title="تقديم القطاع"
                            onClick={() => onMoveSector(secIdx, secIdx - 1)}
                            className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 cursor-pointer"
                          >
                            <MoveRight className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {onMoveSector && secIdx < sortedSectors.length - 1 && (
                          <button
                            type="button"
                            title="تأخير القطاع"
                            onClick={() => onMoveSector(secIdx, secIdx + 1)}
                            className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 cursor-pointer"
                          >
                            <MoveLeft className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {onAddColumn && (
                          <button
                            type="button"
                            onClick={() => onAddColumn(sec.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#0B1F3A] text-white text-[11px] font-bold cursor-pointer whitespace-nowrap"
                          >
                            <Plus className="w-3 h-3 text-[#C59B27]" />
                            <span>إضافة سرة</span>
                          </button>
                        )}
                        {onRemoveSector && sortedSectors.length > 1 && (
                          <button
                            type="button"
                            title="حذف القطاع"
                            onClick={() => onRemoveSector(sec.id)}
                            className="p-1.5 rounded-lg border border-rose-200 text-rose-600 hover:bg-rose-50 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    ) : (
                      <span className="text-[11px] font-bold tabular-nums text-slate-500 dark:text-slate-400">
                        {sortedCols.length} سرر ·{' '}
                        {colSlotsLists.reduce((acc, list) => acc + list.length, 0)} مقعد
                      </span>
                    )}
                  </div>

                  {/* Adjacent Columns Side by Side */}
                  <div className="overflow-x-auto pb-1">
                    <div
                      className="grid gap-3 min-w-0"
                      style={{
                        gridTemplateColumns: `repeat(${Math.max(1, sortedCols.length)}, minmax(185px, 1fr))`,
                      }}
                    >
                      {sortedCols.map((col, colIdx) => {
                        const colSlots = colSlotsLists[colIdx];
                        const tone = COLUMN_HEADER_TONES[colIdx % COLUMN_HEADER_TONES.length];
                        const slotsCount = getColumnStudentSlotsCount(col);

                        return (
                          <div
                            key={col.id}
                            className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-800/30 p-2 space-y-2 flex flex-col"
                          >
                            <div
                              className={`rounded-lg border px-2.5 py-2 flex items-center justify-between gap-1.5 ${tone.headerBg}`}
                            >
                              {isDesigner && onRenameColumn ? (
                                <input
                                  type="text"
                                  aria-label={`اسم ${col.name}`}
                                  value={col.name}
                                  onChange={(e) => onRenameColumn(sec.id, col.id, e.target.value)}
                                  className="min-h-[30px] w-full px-2 py-0.5 text-xs font-extrabold text-[#0B1F3A] dark:text-white rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900"
                                />
                              ) : (
                                <span
                                  className={`text-xs sm:text-[13px] font-extrabold mx-auto text-center ${tone.headerText}`}
                                >
                                  {col.name}
                                </span>
                              )}

                              {isDesigner && (
                                <div className="flex items-center gap-0.5 shrink-0">
                                  {onChangeColumnCapacity && (
                                    <div className="inline-flex items-center gap-0.5 px-1 py-0.5 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700">
                                      <button
                                        type="button"
                                        title="إنقاص طالب من السرة"
                                        disabled={slotsCount <= 1}
                                        onClick={() =>
                                          onChangeColumnCapacity(sec.id, col.id, slotsCount - 1)
                                        }
                                        className="p-0.5 rounded hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
                                      >
                                        <Minus className="w-3 h-3" />
                                      </button>
                                      <span className="px-1 font-mono text-[11px] font-extrabold tabular-nums">
                                        {slotsCount}
                                      </span>
                                      <button
                                        type="button"
                                        title="إضافة طالب للسرة"
                                        disabled={slotsCount >= 80}
                                        onClick={() =>
                                          onChangeColumnCapacity(sec.id, col.id, slotsCount + 1)
                                        }
                                        className="p-0.5 rounded hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
                                      >
                                        <Plus className="w-3 h-3" />
                                      </button>
                                    </div>
                                  )}
                                  {onMoveColumnOrder && colIdx > 0 && (
                                    <button
                                      type="button"
                                      title="نقل السرة يميناً"
                                      onClick={() => onMoveColumnOrder(sec.id, colIdx, colIdx - 1)}
                                      className="p-1 rounded hover:bg-white/70 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 cursor-pointer"
                                    >
                                      <MoveRight className="w-3 h-3" />
                                    </button>
                                  )}
                                  {onMoveColumnOrder && colIdx < sortedCols.length - 1 && (
                                    <button
                                      type="button"
                                      title="نقل السرة يساراً"
                                      onClick={() => onMoveColumnOrder(sec.id, colIdx, colIdx + 1)}
                                      className="p-1 rounded hover:bg-white/70 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 cursor-pointer"
                                    >
                                      <MoveLeft className="w-3 h-3" />
                                    </button>
                                  )}
                                  {onRemoveColumn && sortedCols.length > 1 && (
                                    <button
                                      type="button"
                                      title="حذف السرة"
                                      onClick={() => onRemoveColumn(sec.id, col.id)}
                                      className="p-1 rounded hover:bg-rose-100 text-rose-600 cursor-pointer"
                                    >
                                      <Trash2 className="w-3 h-3" />
                                    </button>
                                  )}
                                </div>
                              )}
                            </div>

                            {/* Sequential List of Fixed-Height Student Cards */}
                            <div className="space-y-2 flex-1">
                              {colSlots.map((slot, idx) => renderStudentCard(slot, idx + 1))}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}

      {isAdminSeating && selectedStudentId !== null && (
        <div className="flex items-center gap-2 text-xs font-bold text-emerald-900 dark:text-emerald-200 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 rounded-xl px-3.5 py-2">
          <ArrowLeftRight className="w-4 h-4 shrink-0 text-emerald-700 dark:text-emerald-400" />
          <span>
            اضغط على أي خانة شاغرة داخل أي سرة لتسكين الطالب المختار فيها، أو على بطاقة طالب
            لتبديل موقعه.
          </span>
        </div>
      )}
    </div>
  );
}
