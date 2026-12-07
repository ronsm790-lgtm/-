import {
  isSubjectExcludedForClass,
  normalizeArabicIndicDigits,
  normalizeArabicText,
} from './gradeRules.ts';
import type { SchoolClass, Subject } from '../types/school.ts';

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
  score: number | null;
  status: 'draft' | 'in_review' | 'ready' | 'published';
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
