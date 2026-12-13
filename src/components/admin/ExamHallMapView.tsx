import {
  ArrowLeftRight,
  Compass,
  Minus,
  MoveLeft,
  MoveRight,
  Plus,
  ShieldCheck,
  Trash2,
  UserMinus,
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
  /** Used in student_highlight mode for privacy-safe occupied display without other students' names */
  occupiedSlotKeys?: string[];
  /** The exact slot belonging to the signed-in student in student_highlight mode */
  studentSeatSlotKey?: string | null;
  studentExamSeatNumber?: string | null;
  /** Currently selected student in admin_seating mode to place/swap on click */
  selectedStudentId?: number | null;
  /** Filter to print/display a single sector when requested */
  filterSectorId?: string | null;
  /** Compact spacing for dense columns during A4 printing */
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

export function ExamHallMapView({
  hall,
  mode,
  assignments = [],
  mapHeader = null,
  occupiedSlotKeys,
  studentSeatSlotKey = null,
  studentExamSeatNumber = null,
  selectedStudentId = null,
  filterSectorId = null,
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

  const assignmentBySlot = new Map<string, ExamSeatAssignment>();
  for (const a of assignments) {
    assignmentBySlot.set(a.seatSlotKey, a);
  }
  const occupiedSet = new Set<string>(occupiedSlotKeys ?? assignments.map((a) => a.seatSlotKey));

  const sortedSectors: ExamHallSector[] = [...(hall.sectors || [])]
    .sort((a, b) => a.order - b.order)
    .filter((s) => !filterSectorId || s.id === filterSectorId);

  const renderStudentCard = (
    slot: ExamHallSeatSlot,
    positionInCol: number,
    denseColumn: boolean
  ) => {
    const slotKey = slot.seatSlotKey;

    if (isDesigner) {
      return (
        <div
          key={slotKey}
          className="rounded-xl border border-dashed border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 px-3 py-2.5 flex items-center justify-between gap-2"
        >
          <span className="text-xs font-bold text-slate-600 dark:text-slate-300">
            طالب ({positionInCol})
          </span>
          <span className="text-[10px] font-semibold text-slate-400 dark:text-slate-500">
            بطاقة جاهزة للتوزيع
          </span>
        </div>
      );
    }

    if (isStudentHighlight) {
      const isMine = studentSeatSlotKey === slotKey;
      const isOccupiedByOther = !isMine && occupiedSet.has(slotKey);
      const mineOccupant = isMine ? assignmentBySlot.get(slotKey) : undefined;

      if (isMine) {
        return (
          <div
            key={slotKey}
            aria-current="true"
            className="rounded-xl border-2 border-[#C59B27] bg-[#0B1F3A] text-white p-3 text-center shadow-sm space-y-1.5"
          >
            <span className="inline-block text-[10px] font-extrabold text-[#C59B27]">
              موقعك المعتمد
            </span>
            {mineOccupant && (
              <>
                <p className="font-display text-xs sm:text-sm font-extrabold text-white leading-snug text-balance">
                  {mineOccupant.studentFullName}
                </p>
                <p className="text-[11px] font-semibold text-slate-200">
                  {mineOccupant.className} — شعبة {mineOccupant.sectionName}
                </p>
              </>
            )}
            <div className="pt-1">
              <span className="inline-block px-3 py-1 rounded-lg bg-[#C59B27] text-[#0B1F3A] font-mono text-base sm:text-lg font-extrabold tabular-nums">
                {studentExamSeatNumber || mineOccupant?.examSeatNumber || '—'}
              </span>
            </div>
          </div>
        );
      }

      return (
        <div
          key={slotKey}
          className={`rounded-xl border px-3 py-2.5 text-center ${
            isOccupiedByOther
              ? 'border-slate-200 dark:border-slate-700 bg-slate-100/80 dark:bg-slate-800/70 text-slate-600 dark:text-slate-300'
              : 'border-dashed border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-400 dark:text-slate-500'
          }`}
        >
          <span className="text-[11px] font-bold">
            {isOccupiedByOther ? 'محجوز' : 'شاغر'}
          </span>
        </div>
      );
    }

    const occupant = assignmentBySlot.get(slotKey);
    const isSelectedStudentHere =
      selectedStudentId !== null && occupant?.studentId === selectedStudentId;
    const isLongName = (occupant?.studentFullName?.length || 0) > 26;

    if (isPrint) {
      return (
        <div
          key={slotKey}
          className={`border border-[#0B1F3A] ${
            denseColumn || compactPrint
              ? 'px-2 py-1.5 min-h-[58px]'
              : 'px-2.5 py-2 min-h-[70px]'
          } flex flex-col items-center justify-between text-center gap-1 ${
            occupant ? 'bg-white text-black' : 'bg-slate-50/70 text-neutral-500 border-dashed'
          }`}
        >
          {occupant ? (
            <>
              <p
                className={`font-display font-extrabold text-[#0B1F3A] leading-snug text-balance w-full ${
                  isLongName
                    ? compactPrint
                      ? 'text-[10.5px]'
                      : 'text-[11.5px]'
                    : compactPrint
                      ? 'text-[11.5px]'
                      : 'text-[12.5px]'
                }`}
              >
                {occupant.studentFullName}
              </p>
              <p className="text-[10px] font-bold text-slate-700 leading-tight">
                {occupant.className} — شعبة {occupant.sectionName}
              </p>
              <div className="w-full pt-1 border-t border-slate-200 flex items-center justify-center">
                <span
                  className={`inline-block px-2.5 py-0.5 border border-[#C59B27] bg-[#FBF7EB] text-[#0B1F3A] font-mono font-extrabold tabular-nums leading-tight ${
                    compactPrint ? 'text-sm' : 'text-base'
                  }`}
                >
                  {occupant.examSeatNumber || '—'}
                </span>
              </div>
            </>
          ) : (
            <div className="flex-1 flex items-center justify-center">
              <span className="text-[10px] font-semibold text-neutral-500">شاغر</span>
            </div>
          )}
        </div>
      );
    }

    // admin_seating interactive rectangular student cards
    const canPlaceHint = selectedStudentId !== null;
    return (
      <div
        key={slotKey}
        className={`rounded-xl border transition-all p-2.5 text-center relative flex flex-col justify-between gap-1.5 min-h-[96px] ${
          isSelectedStudentHere
            ? 'bg-[#0B1F3A] text-white border-2 border-[#C59B27] shadow-sm'
            : occupant
              ? 'bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-700 hover:border-[#1E4E8C] text-[#0B1F3A] dark:text-slate-100 shadow-2xs'
              : canPlaceHint
                ? 'bg-emerald-50/70 dark:bg-emerald-950/25 border-emerald-400 dark:border-emerald-700 border-dashed text-emerald-900 dark:text-emerald-200 hover:bg-emerald-100'
                : 'bg-slate-50/70 dark:bg-slate-900/50 border-dashed border-slate-300 dark:border-slate-700 text-slate-500 dark:text-slate-400 hover:border-[#1E4E8C]'
        }`}
      >
        <button
          type="button"
          onClick={() => onSeatClick?.(slot, occupant)}
          className="w-full flex-1 flex flex-col items-center justify-between text-center gap-1 cursor-pointer focus:outline-none"
        >
          {occupant ? (
            <>
              {/* 1. Student Name */}
              <p
                className={`font-display font-extrabold leading-snug text-balance w-full ${
                  isLongName ? 'text-xs' : 'text-[13px]'
                } ${isSelectedStudentHere ? 'text-white' : 'text-[#0B1F3A] dark:text-white'}`}
              >
                {occupant.studentFullName}
              </p>

              {/* 2. Class & Section */}
              <p
                className={`text-[11px] font-semibold leading-tight ${
                  isSelectedStudentHere ? 'text-slate-200' : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {occupant.className} — شعبة {occupant.sectionName}
              </p>

              {/* 3. Exam Seat Number (Large & Prominent) */}
              <div
                className={`w-full pt-1.5 mt-0.5 border-t flex items-center justify-center ${
                  isSelectedStudentHere ? 'border-white/20' : 'border-slate-100 dark:border-slate-800'
                }`}
              >
                <span
                  className={`inline-block px-3 py-0.5 rounded-lg font-mono text-base font-extrabold tabular-nums leading-tight ${
                    isSelectedStudentHere
                      ? 'bg-[#C59B27] text-[#0B1F3A]'
                      : 'bg-[#FBF7EB] dark:bg-[#132F56] border border-[#C59B27]/60 text-[#0B1F3A] dark:text-[#C59B27]'
                  }`}
                >
                  {occupant.examSeatNumber || '—'}
                </span>
              </div>
            </>
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center py-3">
              <span className="text-xs font-bold">
                {canPlaceHint ? 'اضغط للتسكين هنا' : 'شاغر'}
              </span>
            </div>
          )}
        </button>

        {isAdminSeating && occupant && onUnassignSeat && (
          <button
            type="button"
            title="إخراج الطالب من هذا الموضع"
            aria-label={`إزالة ${occupant.studentFullName} من القائمة`}
            onClick={(e) => {
              e.stopPropagation();
              onUnassignSeat(occupant);
            }}
            className="w-full inline-flex items-center justify-center gap-1 py-1 rounded-lg border border-rose-200 dark:border-rose-900/50 bg-rose-50/70 dark:bg-rose-950/30 hover:bg-rose-100 text-rose-700 dark:text-rose-300 text-[10px] font-bold cursor-pointer"
          >
            <UserMinus className="w-3 h-3" />
            <span>تفريغ</span>
          </button>
        )}
      </div>
    );
  };

  return (
    <div dir="rtl" className="space-y-4">
      {/* Optional Official School / Exam / Academic Year Map Header */}
      {mapHeader && !isPrint && (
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

      {/* Subtle Front of Hall Reference */}
      {!isPrint && (
        <div className="rounded-xl border border-[#0B1F3A]/20 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 text-[#0B1F3A] dark:text-slate-100 text-center px-3 py-2 flex items-center justify-center gap-2">
          <Compass className="w-4 h-4 text-[#C59B27] shrink-0" />
          <span className="font-display text-xs font-extrabold">
            {hall.frontLabel || 'مقدمة القاعة (منصة المراقبة / السبورة)'}
          </span>
        </div>
      )}

      {/* Each Sector renders its clear title "{Hall} – {Sector}" with adjacent Columns (السرر) of Rectangular Student Cards */}
      <div className="space-y-4">
        {sortedSectors.map((sec, secIdx) => {
          const sortedCols = [...(sec.columns || [])].sort((a, b) => a.order - b.order);
          const colSlotsLists = sortedCols.map((col) =>
            enumerateColumnStudentSlots(hall, sec, col)
          );
          const maxStudentsInAnyCol = colSlotsLists.reduce(
            (max, list) => Math.max(max, list.length),
            0
          );
          const denseColumn = maxStudentsInAnyCol >= 12;

          return (
            <div
              key={sec.id}
              className={
                isPrint
                  ? 'border-2 border-[#0B1F3A] bg-white p-2.5 space-y-2'
                  : 'rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-3.5 sm:p-4 space-y-3 shadow-xs'
              }
            >
              {/* Sector Banner: "{hall.name} – {sec.name}" */}
              <div
                className={`flex flex-wrap items-center justify-between gap-2 pb-2.5 ${
                  isPrint
                    ? 'border-b-2 border-[#0B1F3A]'
                    : 'border-b border-slate-200 dark:border-slate-800'
                }`}
              >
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
                    <h4
                      className={`font-display font-extrabold ${
                        isPrint
                          ? 'text-sm text-[#0B1F3A]'
                          : 'text-sm sm:text-base text-[#0B1F3A] dark:text-white'
                      }`}
                    >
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
                  <span
                    className={`text-[11px] font-bold tabular-nums ${
                      isPrint ? 'text-[#0B1F3A]' : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {sortedCols.length} سرر ·{' '}
                    {colSlotsLists.reduce((acc, list) => acc + list.length, 0)} طالب
                  </span>
                )}
              </div>

              {isPrint && (
                <div className="text-center py-1 bg-slate-100 border border-slate-300 text-[10px] font-extrabold text-[#0B1F3A]">
                  {hall.frontLabel || 'مقدمة القاعة (منصة المراقبة / السبورة)'}
                </div>
              )}

              {/* Adjacent Columns (السرر الثلاث أو حسب التخصيص) Side by Side */}
              <div className="overflow-x-auto pb-1">
                <div
                  className="grid gap-3 min-w-0"
                  style={{
                    gridTemplateColumns: `repeat(${Math.max(1, sortedCols.length)}, minmax(${
                      isPrint ? '0px' : '195px'
                    }, 1fr))`,
                  }}
                >
                  {sortedCols.map((col, colIdx) => {
                    const colSlots = colSlotsLists[colIdx];
                    const tone = COLUMN_HEADER_TONES[colIdx % COLUMN_HEADER_TONES.length];
                    const slotsCount = getColumnStudentSlotsCount(col);

                    return (
                      <div
                        key={col.id}
                        className={
                          isPrint
                            ? 'border border-[#0B1F3A] bg-white p-1.5 space-y-1.5 flex flex-col'
                            : 'rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-800/30 p-2 space-y-2 flex flex-col'
                        }
                      >
                        {/* Independent Calm Column Header (السرة) */}
                        <div
                          className={`rounded-lg border px-2.5 py-2 flex items-center justify-between gap-1.5 ${
                            isPrint ? `${tone.printHeaderBg} border-[#0B1F3A]` : tone.headerBg
                          }`}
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
                              className={`text-xs sm:text-[13px] font-extrabold mx-auto text-center ${
                                isPrint ? 'text-[#0B1F3A]' : tone.headerText
                              }`}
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

                        {/* Sequential List of Equal Rectangular Student Cards */}
                        <div className={isPrint ? 'space-y-1.5 flex-1' : 'space-y-2 flex-1'}>
                          {colSlots.map((slot, idx) =>
                            renderStudentCard(slot, idx + 1, denseColumn)
                          )}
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

      {isAdminSeating && selectedStudentId !== null && (
        <div className="flex items-center gap-2 text-xs font-bold text-emerald-900 dark:text-emerald-200 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 rounded-xl px-3.5 py-2">
          <ArrowLeftRight className="w-4 h-4 shrink-0 text-emerald-700 dark:text-emerald-400" />
          <span>
            اضغط على أي بطاقة شاغرة داخل أي سرة لتسكين الطالب المختار فيها، أو على بطاقة طالب
            لتبديل موقعه.
          </span>
        </div>
      )}
    </div>
  );
}
