import { compareArabicNames, normalizeArabicText } from './gradeRules.ts';
import type {
  ExamHallBench,
  ExamHallColumn,
  ExamHallSeatSlot,
  ExamHallSector,
  ExamHallTemplate,
  ExamSeatAssignment,
  ExamSeatNumberSequenceConfig,
  ExamSeatingDistributionStrategy,
  ExamSeatingExamKind,
  ExamSeatingPlan,
  PortalEntryRole,
  SchoolClass,
  Student,
} from '../types/school.ts';

export const EXAM_SEATING_EXAM_KIND_LABELS: Record<ExamSeatingExamKind, string> = {
  midyear: 'امتحان نصف السنة (الرابع والخامس والسادس)',
  final: 'الامتحان النهائي (الرابع والخامس فقط)',
};

export const EXAM_SEATING_EXAM_SHORT_LABELS: Record<ExamSeatingExamKind, string> = {
  midyear: 'امتحان نصف السنة',
  final: 'الامتحان النهائي',
};

export const DEFAULT_FRONT_LABEL = 'مقدمة القاعة (منصة المراقبة / السبورة)';

export const DEFAULT_SEAT_NUMBER_CONFIG: ExamSeatNumberSequenceConfig = {
  prefix: '',
  startNumber: 1001,
  step: 1,
  zeroPad: 0,
};

function makeSubId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function cloneHallTemplate(hall: ExamHallTemplate): ExamHallTemplate {
  return {
    ...hall,
    sectors: (hall.sectors || []).map((sec) => ({
      ...sec,
      columns: (sec.columns || []).map((col) => ({
        ...col,
        benches: (col.benches || []).map((b) => ({ ...b })),
      })),
    })),
  };
}

export function createDefaultBench(benchNumber: number, seatsCount = 2): ExamHallBench {
  const safeSeats = Math.max(1, Math.min(10, Math.round(Number(seatsCount) || 2)));
  return {
    id: makeSubId('bn'),
    benchNumber,
    seatsCount: safeSeats,
  };
}

export function createDefaultColumn(
  name: string,
  order: number,
  benchesCount = 10,
  seatsPerBench = 1
): ExamHallColumn {
  const safeBenches = Math.max(0, Math.min(80, Math.round(Number(benchesCount) || 10)));
  const benches: ExamHallBench[] = [];
  for (let i = 1; i <= safeBenches; i++) {
    benches.push(createDefaultBench(i, seatsPerBench));
  }
  return {
    id: makeSubId('col'),
    name: name.trim() || `السرة ${order}`,
    order,
    benches,
  };
}

export function createDefaultSector(
  name: string,
  order: number,
  columnsCount = 3,
  benchesPerColumn = 10,
  seatsPerBench = 1
): ExamHallSector {
  const defaultColumnNames = ['السرة اليمنى', 'السرة الوسطى', 'السرة اليسار', 'السرة الرابعة'];
  const safeCols = Math.max(1, Math.min(12, Math.round(Number(columnsCount) || 3)));
  const columns: ExamHallColumn[] = [];
  for (let i = 0; i < safeCols; i++) {
    const colName =
      safeCols === 2
        ? i === 0
          ? 'السرة اليمنى'
          : 'السرة اليسرى'
        : safeCols === 3
          ? ['السرة اليمنى', 'السرة الوسطى', 'السرة اليسرى'][i]
          : defaultColumnNames[i] || `السرة ${i + 1}`;
    columns.push(createDefaultColumn(colName, i + 1, benchesPerColumn, seatsPerBench));
  }
  return {
    id: makeSubId('sec'),
    name: name.trim() || `القطاع رقم (${order})`,
    order,
    columns,
  };
}

export function createDefaultHallTemplate(params: {
  id?: string;
  name: string;
  code: string;
  examKind?: ExamSeatingExamKind;
  frontLabel?: string;
  notes?: string;
  sectorsCount?: number;
  columnsPerSector?: number;
  benchesPerColumn?: number;
  seatsPerBench?: number;
  createdBy?: string;
  nowIso?: string;
}): ExamHallTemplate {
  const nowIso = params.nowIso || new Date().toISOString();
  const safeSectors = Math.max(1, Math.min(10, Math.round(Number(params.sectorsCount) || 2)));
  const sectors: ExamHallSector[] = [];
  for (let i = 0; i < safeSectors; i++) {
    sectors.push(
      createDefaultSector(
        `القطاع رقم (${i + 1})`,
        i + 1,
        params.columnsPerSector ?? 3,
        params.benchesPerColumn ?? 10,
        params.seatsPerBench ?? 1
      )
    );
  }
  return {
    id: params.id || `hall_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    name: params.name.trim() || 'قاعة رقم (1)',
    code: params.code.trim() || '1',
    ...(params.examKind ? { examKind: params.examKind } : {}),
    frontLabel: (params.frontLabel || '').trim() || DEFAULT_FRONT_LABEL,
    notes: (params.notes || '').trim(),
    sectors,
    createdBy: params.createdBy || 'owner',
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

export function filterHallsForDesignerExam(
  halls: ExamHallTemplate[],
  examKind: ExamSeatingExamKind
): ExamHallTemplate[] {
  return halls.filter((h) => !h.examKind || h.examKind === examKind);
}

// ============================================================================
// GRADE & EXAM ELIGIBILITY RULES (Midyear: 4, 5, 6 | Final: 4, 5 ONLY)
// ============================================================================

export function inferGradeNumberFromClass(
  cls: Pick<SchoolClass, 'name' | 'isMinisterial'>
): 4 | 5 | 6 | null {
  if (cls.isMinisterial) return 6;
  const norm = normalizeArabicText(cls.name || '');
  if (norm.includes('السادس') || norm.includes('سادس') || /\b6\b/.test(norm)) return 6;
  if (norm.includes('الخامس') || norm.includes('خامس') || /\b5\b/.test(norm)) return 5;
  if (norm.includes('الرابع') || norm.includes('رابع') || /\b4\b/.test(norm)) return 4;
  return null;
}

export function isClassEligibleForExamSeating(
  cls: Pick<SchoolClass, 'name' | 'isMinisterial'>,
  examKind: ExamSeatingExamKind
): boolean {
  const grade = inferGradeNumberFromClass(cls);
  if (examKind === 'final') {
    // Final exam is strictly for grades 4 and 5 only (grade 6 excluded as ministerial)
    return grade === 4 || grade === 5;
  }
  // Midyear exam covers grades 4, 5, and 6
  return grade === 4 || grade === 5 || grade === 6;
}

export function filterEligibleClassesForExamSeating(
  classes: SchoolClass[],
  examKind: ExamSeatingExamKind
): SchoolClass[] {
  return classes
    .filter((c) => isClassEligibleForExamSeating(c, examKind))
    .sort((a, b) => a.displayOrder - b.displayOrder);
}

export function filterEligibleStudentsForExamSeating(
  students: Student[],
  classes: SchoolClass[],
  examKind: ExamSeatingExamKind,
  academicYearId?: number | null
): Student[] {
  const eligibleIds = new Set(
    filterEligibleClassesForExamSeating(classes, examKind).map((c) => c.id)
  );
  return students.filter((s) => {
    if (s.isActive === false) return false;
    if (academicYearId && s.academicYearId !== academicYearId) return false;
    return eligibleIds.has(s.classId);
  });
}

// ============================================================================
// INTERACTIVE HALL GEOMETRY MUTATORS (PURE IMMUTABLE UPDATES)
// ============================================================================

function renumberSectors(sectors: ExamHallSector[]): ExamHallSector[] {
  return sectors.map((s, idx) => ({
    ...s,
    order: idx + 1,
    columns: s.columns.map((c, cIdx) => ({
      ...c,
      order: cIdx + 1,
      benches: c.benches.map((b, bIdx) => ({
        ...b,
        benchNumber: bIdx + 1,
      })),
    })),
  }));
}

export function addSectorToHall(
  hall: ExamHallTemplate,
  name?: string
): ExamHallTemplate {
  const next = cloneHallTemplate(hall);
  const order = next.sectors.length + 1;
  next.sectors.push(
    createDefaultSector(name || `القطاع رقم (${order})`, order, 3, 10, 1)
  );
  next.sectors = renumberSectors(next.sectors);
  return next;
}

export function removeSectorFromHall(
  hall: ExamHallTemplate,
  sectorId: string
): ExamHallTemplate {
  if (hall.sectors.length <= 1) return hall;
  const next = cloneHallTemplate(hall);
  next.sectors = renumberSectors(next.sectors.filter((s) => s.id !== sectorId));
  return next;
}

export function renameSectorInHall(
  hall: ExamHallTemplate,
  sectorId: string,
  name: string
): ExamHallTemplate {
  const next = cloneHallTemplate(hall);
  next.sectors = next.sectors.map((s) =>
    s.id === sectorId ? { ...s, name: name.trim() || s.name } : s
  );
  return next;
}

export function reorderSectorsInHall(
  hall: ExamHallTemplate,
  fromIndex: number,
  toIndex: number
): ExamHallTemplate {
  const next = cloneHallTemplate(hall);
  if (
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= next.sectors.length ||
    toIndex >= next.sectors.length ||
    fromIndex === toIndex
  ) {
    return next;
  }
  const [moved] = next.sectors.splice(fromIndex, 1);
  next.sectors.splice(toIndex, 0, moved);
  next.sectors = renumberSectors(next.sectors);
  return next;
}

export function addColumnToSector(
  hall: ExamHallTemplate,
  sectorId: string,
  name?: string,
  benchesCount = 10,
  seatsPerBench = 1
): ExamHallTemplate {
  const next = cloneHallTemplate(hall);
  next.sectors = next.sectors.map((sec) => {
    if (sec.id !== sectorId) return sec;
    const nextOrder = sec.columns.length + 1;
    const defaultName =
      sec.columns.length === 0
        ? 'السرة اليمنى'
        : sec.columns.length === 1
          ? 'السرة الوسطى'
          : sec.columns.length === 2
            ? 'السرة اليسرى'
            : `السرة ${nextOrder}`;
    return {
      ...sec,
      columns: [
        ...sec.columns,
        createDefaultColumn(name || defaultName, nextOrder, benchesCount, seatsPerBench),
      ],
    };
  });
  next.sectors = renumberSectors(next.sectors);
  return next;
}

export function removeColumnFromSector(
  hall: ExamHallTemplate,
  sectorId: string,
  columnId: string
): ExamHallTemplate {
  const next = cloneHallTemplate(hall);
  next.sectors = next.sectors.map((sec) => {
    if (sec.id !== sectorId) return sec;
    if (sec.columns.length <= 1) return sec;
    return {
      ...sec,
      columns: sec.columns.filter((c) => c.id !== columnId),
    };
  });
  next.sectors = renumberSectors(next.sectors);
  return next;
}

export function renameColumnInSector(
  hall: ExamHallTemplate,
  sectorId: string,
  columnId: string,
  name: string
): ExamHallTemplate {
  const next = cloneHallTemplate(hall);
  next.sectors = next.sectors.map((sec) => {
    if (sec.id !== sectorId) return sec;
    return {
      ...sec,
      columns: sec.columns.map((c) =>
        c.id === columnId ? { ...c, name: name.trim() || c.name } : c
      ),
    };
  });
  return next;
}

export function reorderColumnsInSector(
  hall: ExamHallTemplate,
  sectorId: string,
  fromIndex: number,
  toIndex: number
): ExamHallTemplate {
  const next = cloneHallTemplate(hall);
  next.sectors = next.sectors.map((sec) => {
    if (sec.id !== sectorId) return sec;
    if (
      fromIndex < 0 ||
      toIndex < 0 ||
      fromIndex >= sec.columns.length ||
      toIndex >= sec.columns.length ||
      fromIndex === toIndex
    ) {
      return sec;
    }
    const cols = [...sec.columns];
    const [moved] = cols.splice(fromIndex, 1);
    cols.splice(toIndex, 0, moved);
    return { ...sec, columns: cols };
  });
  next.sectors = renumberSectors(next.sectors);
  return next;
}

export function moveColumnAcrossSectors(
  hall: ExamHallTemplate,
  fromSectorId: string,
  columnId: string,
  toSectorId: string
): ExamHallTemplate {
  if (fromSectorId === toSectorId) return hall;
  const next = cloneHallTemplate(hall);
  const sourceSec = next.sectors.find((s) => s.id === fromSectorId);
  const targetSec = next.sectors.find((s) => s.id === toSectorId);
  if (!sourceSec || !targetSec || sourceSec.columns.length <= 1) return hall;
  const colIdx = sourceSec.columns.findIndex((c) => c.id === columnId);
  if (colIdx === -1) return hall;
  const [movedCol] = sourceSec.columns.splice(colIdx, 1);
  targetSec.columns.push(movedCol);
  next.sectors = renumberSectors(next.sectors);
  return next;
}

export function addBenchToColumn(
  hall: ExamHallTemplate,
  sectorId: string,
  columnId: string,
  seatsCount = 2
): ExamHallTemplate {
  const next = cloneHallTemplate(hall);
  next.sectors = next.sectors.map((sec) => {
    if (sec.id !== sectorId) return sec;
    return {
      ...sec,
      columns: sec.columns.map((col) => {
        if (col.id !== columnId) return col;
        return {
          ...col,
          benches: [...col.benches, createDefaultBench(col.benches.length + 1, seatsCount)],
        };
      }),
    };
  });
  next.sectors = renumberSectors(next.sectors);
  return next;
}

export function removeBenchFromColumn(
  hall: ExamHallTemplate,
  sectorId: string,
  columnId: string,
  benchId: string
): ExamHallTemplate {
  const next = cloneHallTemplate(hall);
  next.sectors = next.sectors.map((sec) => {
    if (sec.id !== sectorId) return sec;
    return {
      ...sec,
      columns: sec.columns.map((col) => {
        if (col.id !== columnId) return col;
        return {
          ...col,
          benches: col.benches.filter((b) => b.id !== benchId),
        };
      }),
    };
  });
  next.sectors = renumberSectors(next.sectors);
  return next;
}

export function updateBenchSeatsCount(
  hall: ExamHallTemplate,
  sectorId: string,
  columnId: string,
  benchId: string,
  seatsCount: number
): ExamHallTemplate {
  const safeSeats = Math.max(1, Math.min(10, Math.round(Number(seatsCount) || 1)));
  const next = cloneHallTemplate(hall);
  next.sectors = next.sectors.map((sec) => {
    if (sec.id !== sectorId) return sec;
    return {
      ...sec,
      columns: sec.columns.map((col) => {
        if (col.id !== columnId) return col;
        return {
          ...col,
          benches: col.benches.map((b) =>
            b.id === benchId ? { ...b, seatsCount: safeSeats } : b
          ),
        };
      }),
    };
  });
  return next;
}

export function reorderBenchesInColumn(
  hall: ExamHallTemplate,
  sectorId: string,
  columnId: string,
  fromIndex: number,
  toIndex: number
): ExamHallTemplate {
  const next = cloneHallTemplate(hall);
  next.sectors = next.sectors.map((sec) => {
    if (sec.id !== sectorId) return sec;
    return {
      ...sec,
      columns: sec.columns.map((col) => {
        if (col.id !== columnId) return col;
        if (
          fromIndex < 0 ||
          toIndex < 0 ||
          fromIndex >= col.benches.length ||
          toIndex >= col.benches.length ||
          fromIndex === toIndex
        ) {
          return col;
        }
        const list = [...col.benches];
        const [moved] = list.splice(fromIndex, 1);
        list.splice(toIndex, 0, moved);
        return { ...col, benches: list };
      }),
    };
  });
  next.sectors = renumberSectors(next.sectors);
  return next;
}

export function setColumnBenchesBatch(
  hall: ExamHallTemplate,
  sectorId: string,
  columnId: string,
  benchCount: number,
  seatsPerBench: number
): ExamHallTemplate {
  const safeCount = Math.max(0, Math.min(80, Math.round(Number(benchCount) || 0)));
  const safeSeats = Math.max(1, Math.min(10, Math.round(Number(seatsPerBench) || 1)));
  const next = cloneHallTemplate(hall);
  next.sectors = next.sectors.map((sec) => {
    if (sec.id !== sectorId) return sec;
    return {
      ...sec,
      columns: sec.columns.map((col) => {
        if (col.id !== columnId) return col;
        const nextBenches: ExamHallBench[] = [];
        for (let i = 0; i < safeCount; i++) {
          const prev = col.benches[i];
          nextBenches.push(
            prev
              ? { ...prev, benchNumber: i + 1, seatsCount: safeSeats }
              : createDefaultBench(i + 1, safeSeats)
          );
        }
        return { ...col, benches: nextBenches };
      }),
    };
  });
  next.sectors = renumberSectors(next.sectors);
  return next;
}

export function getColumnStudentSlotsCount(col: ExamHallColumn): number {
  return (col.benches || []).reduce(
    (sum, b) => sum + Math.max(1, Number(b.seatsCount) || 1),
    0
  );
}

export function setColumnStudentSlotsCount(
  hall: ExamHallTemplate,
  sectorId: string,
  columnId: string,
  studentsCount: number
): ExamHallTemplate {
  const safeCount = Math.max(1, Math.min(80, Math.round(Number(studentsCount) || 1)));
  return setColumnBenchesBatch(hall, sectorId, columnId, safeCount, 1);
}

// ============================================================================
// SLOT ENUMERATION & CAPACITY ANALYTICS
// ============================================================================

export function buildSeatSlotKey(
  hallId: string,
  sectorId: string,
  columnId: string,
  benchId: string,
  seatIndex: number
): string {
  return `${hallId}::${sectorId}::${columnId}::${benchId}::${seatIndex}`;
}

export function enumerateHallSeats(hall: ExamHallTemplate): ExamHallSeatSlot[] {
  const slots: ExamHallSeatSlot[] = [];
  const sectors = [...(hall.sectors || [])].sort((a, b) => a.order - b.order);
  for (const sec of sectors) {
    const columns = [...(sec.columns || [])].sort((a, b) => a.order - b.order);
    for (const col of columns) {
      const benches = [...(col.benches || [])].sort((a, b) => a.benchNumber - b.benchNumber);
      for (const bench of benches) {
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
    }
  }
  return slots;
}

export interface HallCapacitySummary {
  sectorsCount: number;
  columnsCount: number;
  benchesCount: number;
  seatsCount: number;
}

export function computeHallCapacity(hall: ExamHallTemplate): HallCapacitySummary {
  let columnsCount = 0;
  let benchesCount = 0;
  let seatsCount = 0;
  for (const sec of hall.sectors || []) {
    columnsCount += (sec.columns || []).length;
    for (const col of sec.columns || []) {
      benchesCount += (col.benches || []).length;
      for (const b of col.benches || []) {
        seatsCount += Math.max(1, Number(b.seatsCount) || 1);
      }
    }
  }
  return {
    sectorsCount: (hall.sectors || []).length,
    columnsCount,
    benchesCount,
    seatsCount,
  };
}

// ============================================================================
// EXAM SEAT NUMBERS & DUPLICATE VALIDATION
// ============================================================================

export function formatExamSeatNumber(
  numericVal: number,
  config: ExamSeatNumberSequenceConfig
): string {
  const numStr =
    config.zeroPad > 0
      ? String(Math.max(0, numericVal)).padStart(config.zeroPad, '0')
      : String(numericVal);
  return `${(config.prefix || '').trim()}${numStr}`;
}

export function checkDuplicateExamSeatNumber(
  assignments: ExamSeatAssignment[],
  targetStudentId: number,
  candidateNumber: string
): { duplicate: boolean; conflictStudentName?: string } {
  const clean = candidateNumber.trim();
  if (!clean) return { duplicate: false };
  const conflict = assignments.find(
    (a) => a.studentId !== targetStudentId && a.examSeatNumber.trim() === clean
  );
  if (conflict) {
    return {
      duplicate: true,
      conflictStudentName: conflict.studentFullName,
    };
  }
  return { duplicate: false };
}

export function sortAssignmentsBySpatialOrder(
  assignments: ExamSeatAssignment[],
  hallOrderIds: string[],
  hallSnapshots: Record<string, ExamHallTemplate>
): ExamSeatAssignment[] {
  const slotOrderMap = new Map<string, number>();
  let seq = 0;
  for (const hallId of hallOrderIds) {
    const hall = hallSnapshots[hallId];
    if (!hall) continue;
    for (const slot of enumerateHallSeats(hall)) {
      slotOrderMap.set(slot.seatSlotKey, seq++);
    }
  }
  return [...assignments].sort((a, b) => {
    const oa = slotOrderMap.get(a.seatSlotKey) ?? Number.MAX_SAFE_INTEGER;
    const ob = slotOrderMap.get(b.seatSlotKey) ?? Number.MAX_SAFE_INTEGER;
    if (oa !== ob) return oa - ob;
    return compareArabicNames(a.studentFullName, b.studentFullName);
  });
}

export function assignExamSeatNumbersAuto(params: {
  assignments: ExamSeatAssignment[];
  hallOrderIds: string[];
  hallSnapshots: Record<string, ExamHallTemplate>;
  config: ExamSeatNumberSequenceConfig;
  preserveManual?: boolean;
  actorUsername: string;
  nowIso?: string;
}): ExamSeatAssignment[] {
  const nowIso = params.nowIso || new Date().toISOString();
  const ordered = sortAssignmentsBySpatialOrder(
    params.assignments,
    params.hallOrderIds,
    params.hallSnapshots
  );
  const preserve = params.preserveManual !== false;
  const usedNumbers = new Set<string>();
  if (preserve) {
    for (const item of ordered) {
      if (item.isManualSeatNumber && item.examSeatNumber.trim()) {
        usedNumbers.add(item.examSeatNumber.trim());
      }
    }
  }

  let currentNum = Number.isFinite(Number(params.config.startNumber))
    ? Number(params.config.startNumber)
    : 1001;
  const step = Math.max(1, Math.round(Number(params.config.step) || 1));

  return ordered.map((item) => {
    if (preserve && item.isManualSeatNumber && item.examSeatNumber.trim()) {
      return item;
    }
    let formatted = formatExamSeatNumber(currentNum, params.config);
    while (usedNumbers.has(formatted)) {
      currentNum += step;
      formatted = formatExamSeatNumber(currentNum, params.config);
    }
    usedNumbers.add(formatted);
    currentNum += step;
    return {
      ...item,
      examSeatNumber: formatted,
      isManualSeatNumber: false,
      updatedBy: params.actorUsername,
      updatedAt: nowIso,
    };
  });
}

// ============================================================================
// STUDENT DISTRIBUTION ENGINE (AUTO + MANUAL + MOVE + VALIDATION)
// ============================================================================

export function buildAssignmentId(planId: string, studentId: number): string {
  return `seat_${planId}_s${studentId}`;
}

export function orderStudentsForDistribution(
  students: Student[],
  strategy: ExamSeatingDistributionStrategy
): Student[] {
  if (strategy === 'alphabetical_all') {
    return [...students].sort((a, b) => compareArabicNames(a.fullName, b.fullName));
  }

  // Group by classId + sectionId, sorted deterministically
  const buckets = new Map<string, Student[]>();
  const sortedCopy = [...students].sort((a, b) => {
    if (a.classId !== b.classId) return a.classId - b.classId;
    if (a.sectionId !== b.sectionId) return a.sectionId - b.sectionId;
    return compareArabicNames(a.fullName, b.fullName);
  });

  for (const st of sortedCopy) {
    const key = `${st.classId}::${st.sectionId}`;
    const arr = buckets.get(key) ?? [];
    arr.push(st);
    buckets.set(key, arr);
  }

  if (strategy === 'sequential_by_class') {
    return Array.from(buckets.values()).flat();
  }

  // alternate_classes: first group by classId (mixing sections inside each class),
  // then round-robin across distinct classes so benchmates never share the same grade when avoidable.
  const byClassBuckets = new Map<number, Student[][]>();
  for (const [key, list] of buckets.entries()) {
    const classId = Number(key.split('::')[0]);
    const listGroup = byClassBuckets.get(classId) ?? [];
    listGroup.push([...list]);
    byClassBuckets.set(classId, listGroup);
  }

  const classQueues: Student[][] = Array.from(byClassBuckets.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([, secQueues]) => {
      const mixedWithinClass: Student[] = [];
      let pulled = true;
      while (pulled) {
        pulled = false;
        for (const sq of secQueues) {
          const item = sq.shift();
          if (item) {
            mixedWithinClass.push(item);
            pulled = true;
          }
        }
      }
      return mixedWithinClass;
    });

  const interleaved: Student[] = [];
  let added = true;
  while (added) {
    added = false;
    for (const q of classQueues) {
      const next = q.shift();
      if (next) {
        interleaved.push(next);
        added = true;
      }
    }
  }
  return interleaved;
}

export function clearClassAssignments(
  assignments: ExamSeatAssignment[],
  classId: number
): ExamSeatAssignment[] {
  return assignments.filter((a) => a.classId !== classId);
}

export function autoDistributeStudentsToHalls(params: {
  plan: ExamSeatingPlan;
  students: Student[];
  classes: SchoolClass[];
  existingAssignments: ExamSeatAssignment[];
  strategy: ExamSeatingDistributionStrategy;
  fillMode: 'fill_vacant_only' | 'redistribute_all';
  targetClassId?: number | null;
  targetHallIds?: string[] | null;
  autoAssignSeatNumbers?: boolean;
  actorUsername: string;
  nowIso?: string;
}): {
  assignments: ExamSeatAssignment[];
  unplacedStudents: Student[];
  newlyPlacedCount: number;
} {
  const nowIso = params.nowIso || new Date().toISOString();
  const allEligibleStudents = filterEligibleStudentsForExamSeating(
    params.students,
    params.classes,
    params.plan.examKind,
    params.plan.academicYearId
  );
  const allEligibleStudentIds = new Set(allEligibleStudents.map((s) => s.id));
  const scopedClassId =
    params.targetClassId !== undefined && params.targetClassId !== null
      ? Number(params.targetClassId)
      : null;

  const targetStudents =
    scopedClassId !== null
      ? allEligibleStudents.filter((s) => s.classId === scopedClassId)
      : allEligibleStudents;

  // All valid slots across ALL participating halls (preserving placements of other classes)
  const allPlanValidSlotKeys = new Set<string>();
  for (const hallId of params.plan.participatingHallIds) {
    const hall = params.plan.hallSnapshots[hallId];
    if (!hall) continue;
    for (const sl of enumerateHallSeats(hall)) {
      allPlanValidSlotKeys.add(sl.seatSlotKey);
    }
  }

  // Target halls for placing this batch (defaults to all participating halls in order)
  const targetHallFilter =
    Array.isArray(params.targetHallIds) && params.targetHallIds.length > 0
      ? new Set(params.targetHallIds)
      : null;
  const targetSlots: ExamHallSeatSlot[] = [];
  for (const hallId of params.plan.participatingHallIds) {
    if (targetHallFilter && !targetHallFilter.has(hallId)) continue;
    const hall = params.plan.hallSnapshots[hallId];
    if (!hall) continue;
    targetSlots.push(...enumerateHallSeats(hall));
  }

  const keptAssignments = params.existingAssignments.filter((a) => {
    if (!allEligibleStudentIds.has(a.studentId)) return false;
    if (!allPlanValidSlotKeys.has(a.seatSlotKey)) return false;
    if (scopedClassId !== null && a.classId !== scopedClassId) {
      // Always preserve other classes' existing seats on the shared hall maps
      return true;
    }
    return params.fillMode === 'fill_vacant_only';
  });

  const placedStudentIds = new Set(keptAssignments.map((a) => a.studentId));
  const occupiedSlots = new Set(keptAssignments.map((a) => a.seatSlotKey));

  const remainingStudents = orderStudentsForDistribution(
    targetStudents.filter((s) => !placedStudentIds.has(s.id)),
    params.strategy
  );
  const freeSlots = targetSlots.filter((sl) => !occupiedSlots.has(sl.seatSlotKey));

  const newAssignments: ExamSeatAssignment[] = [];
  const unplacedStudents: Student[] = [];

  for (let i = 0; i < remainingStudents.length; i++) {
    const st = remainingStudents[i];
    const slot = freeSlots[i];
    if (!slot) {
      unplacedStudents.push(st);
      continue;
    }
    const existingRecord = params.existingAssignments.find((a) => a.studentId === st.id);
    newAssignments.push({
      id: buildAssignmentId(params.plan.id, st.id),
      planId: params.plan.id,
      academicYearId: params.plan.academicYearId,
      examKind: params.plan.examKind,
      examTitle: params.plan.examTitle,
      planStatus: params.plan.status,
      studentId: st.id,
      studentNationalId: String(
        st.inquiryCode || (st as { nationalId?: string }).nationalId || ''
      ).trim(),
      studentFullName: st.fullName,
      classId: st.classId,
      className: String(st.className || 'صف').trim() || 'صف',
      sectionId: st.sectionId,
      sectionName: String(st.sectionName || '').trim() || '—',
      hallId: slot.hallId,
      hallName: slot.hallName,
      hallCode: String(slot.hallCode || ''),
      sectorId: slot.sectorId,
      sectorName: slot.sectorName,
      columnId: slot.columnId,
      columnName: slot.columnName,
      benchId: slot.benchId,
      benchNumber: slot.benchNumber,
      seatIndex: slot.seatIndex,
      seatSlotKey: slot.seatSlotKey,
      examSeatNumber:
        params.fillMode === 'fill_vacant_only' && existingRecord?.isManualSeatNumber
          ? existingRecord.examSeatNumber
          : '',
      isManualSeatNumber:
        params.fillMode === 'fill_vacant_only' && Boolean(existingRecord?.isManualSeatNumber),
      updatedBy: params.actorUsername,
      updatedAt: nowIso,
    });
  }

  let combined = [...keptAssignments, ...newAssignments];
  if (params.autoAssignSeatNumbers !== false) {
    combined = assignExamSeatNumbersAuto({
      assignments: combined,
      hallOrderIds: params.plan.participatingHallIds,
      hallSnapshots: params.plan.hallSnapshots,
      config: params.plan.seatNumberConfig,
      preserveManual: true,
      actorUsername: params.actorUsername,
      nowIso,
    });
  }

  return {
    assignments: combined,
    unplacedStudents,
    newlyPlacedCount: newAssignments.length,
  };
}

export function placeOrMoveStudentToSeat(params: {
  plan: ExamSeatingPlan;
  assignments: ExamSeatAssignment[];
  student: Student;
  targetSlot: ExamHallSeatSlot;
  classes: SchoolClass[];
  swapIfOccupied?: boolean;
  actorUsername: string;
  nowIso?: string;
}): {
  ok: boolean;
  error?: string;
  assignments: ExamSeatAssignment[];
} {
  const cls = params.classes.find((c) => c.id === params.student.classId);
  if (!cls || !isClassEligibleForExamSeating(cls, params.plan.examKind)) {
    return {
      ok: false,
      error:
        params.plan.examKind === 'final'
          ? 'الامتحان النهائي مخصص لطلبة الرابع والخامس فقط ولا يشمل الصف السادس.'
          : 'الطالب لا ينتمي للصفوف المشمولة بهذا الامتحان.',
      assignments: params.assignments,
    };
  }

  const nowIso = params.nowIso || new Date().toISOString();
  const currentForStudent = params.assignments.find(
    (a) => a.studentId === params.student.id
  );
  const occupant = params.assignments.find(
    (a) =>
      a.seatSlotKey === params.targetSlot.seatSlotKey &&
      a.studentId !== params.student.id
  );

  if (occupant && !params.swapIfOccupied) {
    return {
      ok: false,
      error: `هذا المقعد مشغول بالفعل بالطالب (${occupant.studentFullName}).`,
      assignments: params.assignments,
    };
  }

  const withoutBoth = params.assignments.filter(
    (a) =>
      a.studentId !== params.student.id &&
      (!occupant || a.studentId !== occupant.studentId)
  );

  const movedRecord: ExamSeatAssignment = {
    id: buildAssignmentId(params.plan.id, params.student.id),
    planId: params.plan.id,
    academicYearId: params.plan.academicYearId,
    examKind: params.plan.examKind,
    examTitle: params.plan.examTitle,
    planStatus: params.plan.status,
    studentId: params.student.id,
    studentNationalId: String(
      params.student.inquiryCode ||
        (params.student as { nationalId?: string }).nationalId ||
        ''
    ).trim(),
    studentFullName: params.student.fullName,
    classId: params.student.classId,
    className: String(cls.name || params.student.className || 'صف').trim() || 'صف',
    sectionId: params.student.sectionId,
    sectionName: String(params.student.sectionName || '').trim() || '—',
    hallId: params.targetSlot.hallId,
    hallName: params.targetSlot.hallName,
    hallCode: String(params.targetSlot.hallCode || ''),
    sectorId: params.targetSlot.sectorId,
    sectorName: params.targetSlot.sectorName,
    columnId: params.targetSlot.columnId,
    columnName: params.targetSlot.columnName,
    benchId: params.targetSlot.benchId,
    benchNumber: params.targetSlot.benchNumber,
    seatIndex: params.targetSlot.seatIndex,
    seatSlotKey: params.targetSlot.seatSlotKey,
    examSeatNumber: currentForStudent?.examSeatNumber || '',
    isManualSeatNumber: Boolean(currentForStudent?.isManualSeatNumber),
    updatedBy: params.actorUsername,
    updatedAt: nowIso,
  };

  const nextList = [...withoutBoth, movedRecord];

  if (occupant && currentForStudent && params.swapIfOccupied) {
    nextList.push({
      ...occupant,
      hallId: currentForStudent.hallId,
      hallName: currentForStudent.hallName,
      hallCode: currentForStudent.hallCode,
      sectorId: currentForStudent.sectorId,
      sectorName: currentForStudent.sectorName,
      columnId: currentForStudent.columnId,
      columnName: currentForStudent.columnName,
      benchId: currentForStudent.benchId,
      benchNumber: currentForStudent.benchNumber,
      seatIndex: currentForStudent.seatIndex,
      seatSlotKey: currentForStudent.seatSlotKey,
      updatedBy: params.actorUsername,
      updatedAt: nowIso,
    });
  }

  return {
    ok: true,
    assignments: nextList,
  };
}

export interface SeatingPlanValidationIssue {
  code:
    | 'duplicate_seat_slot'
    | 'duplicate_student'
    | 'duplicate_exam_seat_number'
    | 'invalid_slot'
    | 'missing_seat_number';
  message: string;
  studentId?: number;
  seatSlotKey?: string;
}

export function validateAssignmentsForPlan(
  plan: ExamSeatingPlan,
  assignments: ExamSeatAssignment[]
): SeatingPlanValidationIssue[] {
  const issues: SeatingPlanValidationIssue[] = [];
  const validSlots = new Set<string>();
  for (const hId of plan.participatingHallIds) {
    const hall = plan.hallSnapshots[hId];
    if (!hall) continue;
    for (const s of enumerateHallSeats(hall)) {
      validSlots.add(s.seatSlotKey);
    }
  }

  const seenSlots = new Map<string, ExamSeatAssignment>();
  const seenStudents = new Map<number, ExamSeatAssignment>();
  const seenNumbers = new Map<string, ExamSeatAssignment>();

  for (const a of assignments) {
    if (!validSlots.has(a.seatSlotKey)) {
      issues.push({
        code: 'invalid_slot',
        message: `المقعد المسند للطالب ${a.studentFullName} لم يعد موجوداً في تصميم القاعة.`,
        studentId: a.studentId,
        seatSlotKey: a.seatSlotKey,
      });
    }
    const prevSlot = seenSlots.get(a.seatSlotKey);
    if (prevSlot) {
      issues.push({
        code: 'duplicate_seat_slot',
        message: `تعارض مقعد: المقعد نفسه مشغول بالطالبين ${prevSlot.studentFullName} و ${a.studentFullName}.`,
        seatSlotKey: a.seatSlotKey,
      });
    } else {
      seenSlots.set(a.seatSlotKey, a);
    }

    if (seenStudents.has(a.studentId)) {
      issues.push({
        code: 'duplicate_student',
        message: `الطالب ${a.studentFullName} مكرر في أكثر من مقعد.`,
        studentId: a.studentId,
      });
    } else {
      seenStudents.set(a.studentId, a);
    }

    const num = a.examSeatNumber.trim();
    if (!num) {
      issues.push({
        code: 'missing_seat_number',
        message: `الطالب ${a.studentFullName} لا يملك رقم جلوس امتحاني بعد.`,
        studentId: a.studentId,
      });
    } else {
      const prevNum = seenNumbers.get(num);
      if (prevNum) {
        issues.push({
          code: 'duplicate_exam_seat_number',
          message: `تعارض رقم الجلوس (${num}) بين ${prevNum.studentFullName} و ${a.studentFullName}.`,
          studentId: a.studentId,
        });
      } else {
        seenNumbers.set(num, a);
      }
    }
  }

  return issues;
}

// ============================================================================
// OCCUPIED SLOTS INDEX & STUDENT-ONLY ACCESS CONTROL
// ============================================================================

export function buildOccupiedSlotKeysByHall(
  assignments: ExamSeatAssignment[]
): Record<string, string[]> {
  const map: Record<string, string[]> = {};
  for (const a of assignments) {
    if (!map[a.hallId]) map[a.hallId] = [];
    map[a.hallId].push(a.seatSlotKey);
  }
  return map;
}

export function canViewerAccessExamSeatingInquiry(
  viewerRole: PortalEntryRole | 'student' | 'parent' | 'guest'
): boolean {
  return viewerRole === 'student';
}

export function resolveStudentPublishedSeating(params: {
  viewerRole: PortalEntryRole | 'student' | 'parent' | 'guest';
  studentNationalId: string;
  plans: ExamSeatingPlan[];
  assignments: ExamSeatAssignment[];
}): Array<{
  plan: ExamSeatingPlan;
  assignment: ExamSeatAssignment;
  hall: ExamHallTemplate | null;
  occupiedSlotKeys: string[];
  hallAssignments: ExamSeatAssignment[];
}> {
  if (!canViewerAccessExamSeatingInquiry(params.viewerRole)) {
    return [];
  }
  const cleanId = String(params.studentNationalId || '').trim();
  if (!cleanId) return [];

  const publishedPlansById = new Map(
    params.plans.filter((p) => p.status === 'published').map((p) => [p.id, p])
  );

  const matchingAssignments = params.assignments.filter(
    (a) =>
      String(a?.studentNationalId || '').trim() === cleanId &&
      a.planStatus === 'published' &&
      publishedPlansById.has(a.planId)
  );

  return matchingAssignments
    .map((assignment) => {
      const plan = publishedPlansById.get(assignment.planId)!;
      const hall = plan.hallSnapshots?.[assignment.hallId] ?? null;
      const peersInHall = params.assignments.filter(
        (a) =>
          a.planId === assignment.planId &&
          a.hallId === assignment.hallId &&
          a.planStatus === 'published'
      );
      const hallAssignments = peersInHall.some((a) => a.id === assignment.id)
        ? peersInHall
        : [assignment, ...peersInHall];
      const occupiedSlotKeys =
        hallAssignments.length > 0
          ? hallAssignments.map((a) => a.seatSlotKey)
          : plan.occupiedSlotKeysByHall?.[assignment.hallId] ?? [assignment.seatSlotKey];
      return {
        plan,
        assignment,
        hall,
        occupiedSlotKeys,
        hallAssignments,
      };
    })
    .sort((a, b) => (a.plan.examKind === 'midyear' ? -1 : 1));
}

// ============================================================================
// PRINT CENTER GROUPING, SECTOR CHUNKING & HALL STATS
// ============================================================================

export function chunkHallSectorsForPrint(
  hall: ExamHallTemplate,
  sectorsPerPage = 2
): ExamHallSector[][] {
  const sorted = [...(hall.sectors || [])].sort((a, b) => a.order - b.order);
  const safeSize = Math.max(1, Math.round(sectorsPerPage) || 2);
  const chunks: ExamHallSector[][] = [];
  for (let i = 0; i < sorted.length; i += safeSize) {
    chunks.push(sorted.slice(i, i + safeSize));
  }
  return chunks;
}

export function buildHallSeatingStats(
  hall: ExamHallTemplate,
  hallAssignments: ExamSeatAssignment[]
): {
  totalSeats: number;
  occupiedSeats: number;
  vacantSeats: number;
  byClass: Array<{ className: string; count: number }>;
} {
  const cap = computeHallCapacity(hall);
  const byClassMap = new Map<string, number>();
  for (const a of hallAssignments) {
    byClassMap.set(a.className, (byClassMap.get(a.className) ?? 0) + 1);
  }
  return {
    totalSeats: cap.seatsCount,
    occupiedSeats: hallAssignments.length,
    vacantSeats: Math.max(0, cap.seatsCount - hallAssignments.length),
    byClass: Array.from(byClassMap.entries()).map(([className, count]) => ({
      className,
      count,
    })),
  };
}

export function groupAssignmentsForPrint(
  assignments: ExamSeatAssignment[],
  groupBy: 'hall' | 'class' | 'section'
): Array<{
  key: string;
  title: string;
  subtitle: string;
  rows: ExamSeatAssignment[];
}> {
  const groups = new Map<
    string,
    { key: string; title: string; subtitle: string; rows: ExamSeatAssignment[] }
  >();

  for (const a of assignments) {
    let key = '';
    let title = '';
    let subtitle = '';
    if (groupBy === 'hall') {
      key = `hall:${a.hallId}`;
      title = a.hallName;
      subtitle = a.hallCode ? `رمز القاعة: ${a.hallCode}` : '';
    } else if (groupBy === 'class') {
      key = `class:${a.classId}`;
      title = a.className;
      subtitle = 'جميع الشعب';
    } else {
      key = `section:${a.classId}:${a.sectionId}`;
      title = `${a.className} — شعبة ${a.sectionName}`;
      subtitle = a.className;
    }

    if (!groups.has(key)) {
      groups.set(key, { key, title, subtitle, rows: [] });
    }
    groups.get(key)!.rows.push(a);
  }

  return Array.from(groups.values()).map((g) => ({
    ...g,
    rows: [...g.rows].sort((a, b) => {
      if (groupBy === 'hall') {
        if (a.sectorName !== b.sectorName) return a.sectorName.localeCompare(b.sectorName, 'ar');
        if (a.columnName !== b.columnName) return a.columnName.localeCompare(b.columnName, 'ar');
        if (a.benchNumber !== b.benchNumber) return a.benchNumber - b.benchNumber;
        return a.seatIndex - b.seatIndex;
      }
      return compareArabicNames(a.studentFullName, b.studentFullName);
    }),
  }));
}

export function prepareExamHallTemplateForFirestore(
  hall: ExamHallTemplate
): Record<string, unknown> {
  const cleanHall = cloneHallTemplate(hall);
  const nowIso = new Date().toISOString();
  return {
    id: String(cleanHall.id),
    name: String(cleanHall.name || 'قاعة امتحانية').trim().slice(0, 160) || 'قاعة امتحانية',
    code: String(cleanHall.code || '1').trim().slice(0, 40) || '1',
    frontLabel:
      String(cleanHall.frontLabel || 'السبورة — مقدمة القاعة').trim().slice(0, 200) ||
      'السبورة — مقدمة القاعة',
    notes: String(cleanHall.notes ?? '').slice(0, 600),
    examKind: cleanHall.examKind === 'midyear' || cleanHall.examKind === 'final' ? cleanHall.examKind : null,
    sectors: (cleanHall.sectors || []).map((sec, sIdx) => ({
      id: String(sec.id || `sec_${sIdx + 1}`),
      name: String(sec.name || `قطاع ${sIdx + 1}`),
      order: Number.isFinite(Number(sec.order)) ? Number(sec.order) : sIdx + 1,
      columns: (sec.columns || []).map((col, cIdx) => ({
        id: String(col.id || `col_${cIdx + 1}`),
        name: String(col.name || `سرة ${cIdx + 1}`),
        order: Number.isFinite(Number(col.order)) ? Number(col.order) : cIdx + 1,
        benches: (col.benches || []).map((b, bIdx) => ({
          id: String(b.id || `bench_${bIdx + 1}`),
          benchNumber: Number.isFinite(Number(b.benchNumber)) ? Number(b.benchNumber) : bIdx + 1,
          label: String(b.label ?? ''),
          seatsCount: Math.max(1, Number(b.seatsCount) || 1),
        })),
      })),
    })),
    createdBy: String(cleanHall.createdBy || 'admin').slice(0, 80) || 'admin',
    createdAt: String(cleanHall.createdAt || cleanHall.updatedAt || nowIso).slice(0, 64),
    updatedAt: String(cleanHall.updatedAt || nowIso).slice(0, 64),
  };
}

export function prepareExamSeatingPlanForFirestore(
  plan: ExamSeatingPlan
): Record<string, unknown> {
  const nowIso = new Date().toISOString();
  const hallSnapshotsOut: Record<string, unknown> = {};
  for (const [hallId, hall] of Object.entries(plan.hallSnapshots || {})) {
    if (!hall) continue;
    hallSnapshotsOut[hallId] = prepareExamHallTemplateForFirestore(hall);
  }
  const occupiedOut: Record<string, string[]> = {};
  for (const [hallId, keys] of Object.entries(plan.occupiedSlotKeysByHall || {})) {
    if (Array.isArray(keys)) {
      occupiedOut[hallId] = keys.map((k) => String(k));
    }
  }
  return {
    id: String(plan.id),
    academicYearId: Number(plan.academicYearId),
    examKind: plan.examKind === 'final' ? 'final' : 'midyear',
    examId: plan.examId ?? null,
    examTitle: String(plan.examTitle || 'خطة الجلوس').slice(0, 200) || 'خطة الجلوس',
    eligibleClassIds: (plan.eligibleClassIds || []).map((id) => Number(id)),
    participatingHallIds: (plan.participatingHallIds || []).map((id) => String(id)),
    hallSnapshots: hallSnapshotsOut,
    occupiedSlotKeysByHall: occupiedOut,
    seatNumberConfig: {
      prefix: String(plan.seatNumberConfig?.prefix ?? ''),
      startNumber: Number(plan.seatNumberConfig?.startNumber ?? 1001),
      step: Math.max(1, Number(plan.seatNumberConfig?.step ?? 1)),
      zeroPad: Math.max(0, Number(plan.seatNumberConfig?.zeroPad ?? 0)),
    },
    status: plan.status === 'published' ? 'published' : 'draft',
    publishedAt: plan.publishedAt != null ? String(plan.publishedAt).slice(0, 64) : null,
    publishedBy: plan.publishedBy != null ? String(plan.publishedBy).slice(0, 128) : null,
    updatedBy: String(plan.updatedBy || 'admin').slice(0, 80) || 'admin',
    createdAt: String(plan.createdAt || plan.updatedAt || nowIso).slice(0, 64),
    updatedAt: String(plan.updatedAt || nowIso).slice(0, 64),
  };
}

export function prepareExamSeatAssignmentForFirestore(
  assignment: ExamSeatAssignment
): Record<string, unknown> {
  const nowIso = new Date().toISOString();
  return {
    id: String(assignment.id),
    planId: String(assignment.planId),
    academicYearId: Number(assignment.academicYearId),
    examKind: assignment.examKind === 'final' ? 'final' : 'midyear',
    examTitle: String(assignment.examTitle || 'الامتحان').slice(0, 200) || 'الامتحان',
    planStatus: assignment.planStatus === 'published' ? 'published' : 'draft',
    studentId: Number(assignment.studentId),
    studentNationalId: String(assignment.studentNationalId || String(assignment.studentId)).trim().slice(0, 64),
    studentFullName: String(assignment.studentFullName || 'طالب').slice(0, 200) || 'طالب',
    classId: Number(assignment.classId),
    className: String(assignment.className || 'صف').slice(0, 120) || 'صف',
    sectionId: Number(assignment.sectionId || 0),
    sectionName: String(assignment.sectionName || '').trim().slice(0, 80) || '—',
    hallId: String(assignment.hallId).slice(0, 128),
    hallName: String(assignment.hallName || 'قاعة').slice(0, 160) || 'قاعة',
    hallCode: String(assignment.hallCode ?? '').slice(0, 40),
    sectorId: String(assignment.sectorId).slice(0, 128),
    sectorName: String(assignment.sectorName || 'قطاع').slice(0, 120) || 'قطاع',
    columnId: String(assignment.columnId).slice(0, 128),
    columnName: String(assignment.columnName || 'سرة').slice(0, 120) || 'سرة',
    benchId: String(assignment.benchId).slice(0, 128),
    benchNumber: Math.max(1, Number(assignment.benchNumber) || 1),
    seatIndex: Math.max(1, Number(assignment.seatIndex) || 1),
    seatSlotKey: String(assignment.seatSlotKey).slice(0, 250),
    examSeatNumber: String(assignment.examSeatNumber ?? '').slice(0, 64),
    isManualSeatNumber: Boolean(assignment.isManualSeatNumber),
    updatedBy: String(assignment.updatedBy || 'admin').slice(0, 80) || 'admin',
    updatedAt: String(assignment.updatedAt || nowIso).slice(0, 64),
  };
}
