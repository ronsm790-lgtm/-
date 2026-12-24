import {
  compareArabicNames,
  isSubjectExcludedForClass,
  normalizeArabicIndicDigits,
  normalizeArabicText,
} from './gradeRules.ts';
import type { GradeStatus, SchoolClass, Subject } from '../types/school.ts';

/**
 * Returns true strictly for Control-managed official exams:
 * Midyear (نصف السنة) and Final exams (الامتحان النهائي / الامتحانات النهائية / نهاية السنة).
 * Excludes monthly exams, semester efforts, annual effort, and computed final-grade columns.
 */
export function isControlAllowedExamName(examName: string): boolean {
  const norm = normalizeArabicText(examName || '');
  if (!norm) return false;
  const excludedNeedles = ['الدرجة النهائية', 'السعي', 'الشهر'].map(normalizeArabicText);
  if (excludedNeedles.some((needle) => norm.includes(needle))) {
    return false;
  }
  const allowedNeedles = [
    'نصف السنة',
    'الامتحان النهائي',
    'امتحان نهائي',
    'الامتحانات النهائية',
    'نهاية السنة',
    'آخر السنة',
  ].map(normalizeArabicText);
  return allowedNeedles.some((needle) => norm.includes(needle));
}

export function filterControlExams<T extends { name: string }>(exams: T[]): T[] {
  return exams.filter((e) => isControlAllowedExamName(e.name));
}

export interface CameraScanGateInput {
  hasLockedStudent: boolean;
  isResolving: boolean;
  isSaving: boolean;
  lastScanAt: number;
  now: number;
  debounceMs?: number;
}

/**
 * Prevents the camera QR scanner from re-scanning the same paper or switching
 * students while the admin is typing a score and before they explicitly click Save
 * or Cancel.
 */
export function shouldAcceptCameraScan(input: CameraScanGateInput): boolean {
  if (input.hasLockedStudent) return false;
  if (input.isResolving || input.isSaving) return false;
  const minGap = input.debounceMs ?? 1400;
  if (input.now - input.lastScanAt < minGap) return false;
  return true;
}

/**
 * Normalizes score text typed on Arabic or English mobile keyboards before passing
 * to validateScoreInput. Converts Arabic-Indic digits (٠-٩) and Arabic decimal
 * separators (٫, ,) into standard ASCII digits/dot.
 */
export function normalizeControlScoreInput(raw: string): string {
  return normalizeArabicIndicDigits(String(raw ?? ''))
    .replace(/[٫,،]/g, '.')
    .replace(/\s+/g, '')
    .trim();
}

export interface ResolveSubjectForStudentParams {
  subjects: Subject[];
  classes: SchoolClass[];
  selectedSubjectId: string | number | null | undefined;
  studentClassId: number | null | undefined;
}

/**
 * Ensures the chosen subject belongs to the resolved student's class (or is global),
 * auto-mapping by subject name when the student belongs to another class so grades
 * are never written under a mismatched subjectId.
 */
export function resolveSubjectForStudentClass(
  params: ResolveSubjectForStudentParams
): { subject: Subject | null; switchedByClassMismatch: boolean } {
  const { subjects, classes, selectedSubjectId, studentClassId } = params;
  const clsObj = studentClassId
    ? classes.find((c) => c.id === studentClassId) ?? null
    : null;

  const validSubjects = subjects.filter(
    (s) =>
      s.isActive &&
      (!studentClassId || s.classId === null || s.classId === studentClassId) &&
      !isSubjectExcludedForClass(s.name, clsObj?.name, clsObj?.isMinisterial)
  );

  if (validSubjects.length === 0) {
    return { subject: null, switchedByClassMismatch: false };
  }

  const numericSelId = Number(selectedSubjectId);
  const currentSelected = Number.isFinite(numericSelId)
    ? subjects.find((s) => s.id === numericSelId) ?? null
    : null;

  if (
    currentSelected &&
    validSubjects.some((s) => s.id === currentSelected.id)
  ) {
    return { subject: currentSelected, switchedByClassMismatch: false };
  }

  if (currentSelected) {
    const targetNormName = normalizeArabicText(currentSelected.name);
    const sameNameMatch = validSubjects.find(
      (s) => normalizeArabicText(s.name) === targetNormName
    );
    if (sameNameMatch) {
      return { subject: sameNameMatch, switchedByClassMismatch: true };
    }
  }

  return {
    subject: validSubjects[0] ?? null,
    switchedByClassMismatch: Boolean(currentSelected),
  };
}

export interface ControlGradeEntryLike {
  studentId: number;
  subjectId?: number;
  score: number | null;
  status: GradeStatus;
  notes?: string;
}

export interface ControlScopeStats {
  totalStudents: number;
  readyCount: number;
  publishedCount: number;
  draftCount: number;
  ungradedCount: number;
}

export function computeControlScopeStats(
  totalActiveStudents: number,
  entries: ControlGradeEntryLike[]
): ControlScopeStats {
  let readyCount = 0;
  let publishedCount = 0;
  let draftCount = 0;
  const gradedIds = new Set<number>();

  for (const e of entries) {
    if (e.score === null || e.score === undefined) continue;
    gradedIds.add(e.studentId);
    if (e.status === 'ready') readyCount++;
    else if (e.status === 'published') publishedCount++;
    else draftCount++;
  }

  const totalStudents = Math.max(0, totalActiveStudents);
  const ungradedCount = Math.max(0, totalStudents - gradedIds.size);
  return {
    totalStudents,
    readyCount,
    publishedCount,
    draftCount,
    ungradedCount,
  };
}

export interface UnifiedControlStudentLike {
  studentId: number;
  fullName: string;
  inquiryCode: string;
  classId: number;
  className: string;
  sectionId: number;
  sectionName: string;
}

export interface UnifiedControlCellGrade {
  score: number;
  status: GradeStatus;
  notes: string;
}

export interface UnifiedControlStudentRow {
  sequence: number;
  student: UnifiedControlStudentLike;
  gradesBySubjectId: Record<number, UnifiedControlCellGrade | undefined>;
}

export interface UnifiedControlRosterResult {
  rows: UnifiedControlStudentRow[];
  totalStudents: number;
  gradedCells: number;
  ungradedCells: number;
  readyCount: number;
  publishedCount: number;
  draftCount: number;
}

/**
 * Builds a single unified student list preserving exact alphabetical order (أ -> ي)
 * regardless of whether a student has a recorded grade or not. Unrecorded cells remain
 * undefined so the UI renders them blank with a soft light-red alert highlight.
 */
export function buildUnifiedControlClassRows(
  students: UnifiedControlStudentLike[],
  grades: Array<{
    studentId: number;
    subjectId: number;
    score: number | null;
    status: GradeStatus;
    notes?: string;
  }>,
  visibleSubjects: Array<{ id: number }>
): UnifiedControlRosterResult {
  const orderedStudents = [...students].sort((a, b) => {
    const secDiff = compareArabicNames(a.sectionName || '', b.sectionName || '');
    if (secDiff !== 0) return secDiff;
    return compareArabicNames(a.fullName, b.fullName);
  });

  const visibleSubjectIds = new Set(visibleSubjects.map((s) => s.id));
  const gradeMap = new Map<string, UnifiedControlCellGrade>();

  for (const g of grades) {
    if (g.score === null || g.score === undefined) continue;
    if (!visibleSubjectIds.has(g.subjectId)) continue;
    gradeMap.set(`${g.studentId}:${g.subjectId}`, {
      score: g.score,
      status: g.status,
      notes: g.notes || '',
    });
  }

  let gradedCells = 0;
  let ungradedCells = 0;
  let readyCount = 0;
  let publishedCount = 0;
  let draftCount = 0;

  const rows: UnifiedControlStudentRow[] = orderedStudents.map((student, idx) => {
    const gradesBySubjectId: Record<number, UnifiedControlCellGrade | undefined> = {};
    for (const sub of visibleSubjects) {
      const cell = gradeMap.get(`${student.studentId}:${sub.id}`);
      if (cell) {
        gradesBySubjectId[sub.id] = cell;
        gradedCells++;
        if (cell.status === 'ready') readyCount++;
        else if (cell.status === 'published') publishedCount++;
        else draftCount++;
      } else {
        gradesBySubjectId[sub.id] = undefined;
        ungradedCells++;
      }
    }
    return {
      sequence: idx + 1,
      student,
      gradesBySubjectId,
    };
  });

  return {
    rows,
    totalStudents: rows.length,
    gradedCells,
    ungradedCells,
    readyCount,
    publishedCount,
    draftCount,
  };
}

