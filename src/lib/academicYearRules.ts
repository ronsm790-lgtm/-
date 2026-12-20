import type {
  AcademicYear,
  AdminRole,
  Student,
  StudentPersistentSession,
} from '../types/school.ts';

export type AcademicYearRole = AdminRole | 'student' | 'public';
export type StudentPortalTabKey =
  | 'home'
  | 'inquiries'
  | 'attendance'
  | 'grades'
  | 'schedules'
  | 'profile';

export const ALL_STUDENT_TABS: readonly StudentPortalTabKey[] = [
  'home',
  'inquiries',
  'attendance',
  'grades',
  'schedules',
  'profile',
] as const;

export const ARCHIVED_STUDENT_TABS: readonly StudentPortalTabKey[] = [
  'grades',
  'attendance',
] as const;

export interface AcademicYearPermissions {
  isArchived: boolean;
  isCurrent: boolean;
  isReadOnly: boolean;
  canEdit: boolean;
  canPublish: boolean;
  canSubmitObjection: boolean;
  canViewDailyEvaluation: boolean;
  allowedStudentTabs: StudentPortalTabKey[];
}

export interface YearResolvedStudentProfile {
  effectiveSession: StudentPersistentSession;
  enrolledInSelectedYear: boolean;
  studentId: number | null;
  classId: number;
  className: string;
  sectionId: number;
  sectionName: string;
}

/**
 * Generates a fallback academic year label from the current calendar date
 * (Sept–Dec => Y - Y+1, Jan–Aug => Y-1 - Y) without hardcoding any fixed year.
 */
export function deriveDynamicAcademicYearLabel(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = date.getMonth(); // 0-indexed: 8 = September
  if (month >= 8) {
    return `${year} - ${year + 1}`;
  }
  return `${year - 1} - ${year}`;
}

/**
 * Selects the authoritative default academic year from Firestore's list:
 * prioritizes `isCurrent === true` & active, then any `isCurrent === true`,
 * then first active year, then first entry, or null if empty.
 */
export function resolveDefaultAcademicYear(
  years: AcademicYear[] | null | undefined
): AcademicYear | null {
  if (!Array.isArray(years) || years.length === 0) return null;
  const activePool = years.filter((y) => y && y.isActive !== false);
  const searchPool = activePool.length > 0 ? activePool : years.filter(Boolean);
  return (
    searchPool.find((y) => Boolean(y.isCurrent)) ??
    years.find((y) => Boolean(y?.isCurrent)) ??
    searchPool[0] ??
    null
  );
}

/**
 * Validates `candidateYearId` against the current live Firestore `years` list.
 * If the candidate was deleted or deactivated, immediately snaps back to the
 * active current year so deleted years never linger in UI state or cache.
 */
export function resolveEffectiveSelectedYearId(
  years: AcademicYear[] | null | undefined,
  candidateYearId?: number | null
): number | null {
  if (!Array.isArray(years) || years.length === 0) return null;
  if (candidateYearId !== undefined && candidateYearId !== null) {
    const matched = years.find(
      (y) => y && y.id === Number(candidateYearId) && y.isActive !== false
    );
    if (matched) return matched.id;
  }
  return resolveDefaultAcademicYear(years)?.id ?? null;
}

export function isAcademicYearArchived(
  year: AcademicYear | null | undefined
): boolean {
  if (!year) return false;
  return year.isCurrent !== true;
}

/**
 * Computes permissions & allowed views for a given academic year & user role.
 * - Archived year (`isCurrent === false`):
 *   - Student: read-only, ONLY `grades` and `attendance` tabs allowed; no objections/inquiries/home/schedules/profile edits.
 *   - Teacher: strict read-only across all teacher tabs (view records only, zero writes).
 *   - Management (owner/supervisor): retains administrative edit powers if correcting past records.
 */
export function getAcademicYearPermissions(params: {
  year: AcademicYear | null | undefined;
  role: AcademicYearRole;
}): AcademicYearPermissions {
  const isArchived = isAcademicYearArchived(params.year);
  const isCurrent = !isArchived;

  if (params.role === 'student') {
    return {
      isArchived,
      isCurrent,
      isReadOnly: isArchived,
      canEdit: isCurrent,
      canPublish: false,
      canSubmitObjection: isCurrent,
      canViewDailyEvaluation: isCurrent,
      allowedStudentTabs: isArchived
        ? [...ARCHIVED_STUDENT_TABS]
        : [...ALL_STUDENT_TABS],
    };
  }

  if (params.role === 'teacher') {
    return {
      isArchived,
      isCurrent,
      isReadOnly: isArchived,
      canEdit: isCurrent,
      canPublish: isCurrent,
      canSubmitObjection: false,
      canViewDailyEvaluation: true,
      allowedStudentTabs: [],
    };
  }

  if (params.role === 'public') {
    return {
      isArchived,
      isCurrent,
      isReadOnly: true,
      canEdit: false,
      canPublish: false,
      canSubmitObjection: false,
      canViewDailyEvaluation: isCurrent,
      allowedStudentTabs: isArchived
        ? [...ARCHIVED_STUDENT_TABS]
        : [...ALL_STUDENT_TABS],
    };
  }

  // owner / supervisor
  return {
    isArchived,
    isCurrent,
    isReadOnly: false,
    canEdit: true,
    canPublish: true,
    canSubmitObjection: false,
    canViewDailyEvaluation: true,
    allowedStudentTabs: [],
  };
}

/**
 * Resolves a student's class/section/identity specifically for `selectedYearId`
 * so switching years updates the student's grade level (e.g. 4th -> 5th) cleanly
 * without leaking another year's class or section.
 */
export function resolveStudentProfileForYear(
  baseSession: StudentPersistentSession,
  yearStudent: Student | null | undefined,
  selectedYearId: number | null,
  isYearDataLoaded = true
): YearResolvedStudentProfile {
  if (yearStudent && (selectedYearId === null || yearStudent.academicYearId === selectedYearId)) {
    const classId = Number(yearStudent.classId || 0);
    const className = String(yearStudent.className || '').trim();
    const sectionId = Number(yearStudent.sectionId || 0);
    const sectionName = String(yearStudent.sectionName || '').trim();
    return {
      effectiveSession: {
        ...baseSession,
        studentId: yearStudent.id,
        fullName: String(yearStudent.fullName || baseSession.fullName).trim(),
        classId,
        className,
        sectionId,
        sectionName,
        parentWhatsapp:
          yearStudent.parentWhatsapp !== undefined
            ? yearStudent.parentWhatsapp
            : baseSession.parentWhatsapp,
      },
      enrolledInSelectedYear: true,
      studentId: yearStudent.id,
      classId,
      className,
      sectionId,
      sectionName,
    };
  }

  // While selected year student lookup is still resolving, avoid flashing wrong-year data
  // only once loaded with null do we explicitly mark enrolledInSelectedYear = false
  if (selectedYearId !== null && isYearDataLoaded && !yearStudent) {
    return {
      effectiveSession: {
        ...baseSession,
        studentId: 0,
        classId: 0,
        className: '',
        sectionId: 0,
        sectionName: '',
      },
      enrolledInSelectedYear: false,
      studentId: null,
      classId: 0,
      className: '',
      sectionId: 0,
      sectionName: '',
    };
  }

  return {
    effectiveSession: baseSession,
    enrolledInSelectedYear: true,
    studentId: baseSession.studentId ?? null,
    classId: baseSession.classId,
    className: baseSession.className,
    sectionId: baseSession.sectionId,
    sectionName: baseSession.sectionName,
  };
}
