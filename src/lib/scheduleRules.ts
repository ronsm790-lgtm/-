import type {
  AdminRole,
  AdminUser,
  DayOfWeekKey,
  ExamScheduleConfig,
  ExamScheduleEntry,
  ExamScheduleStatus,
  ExamScheduleTypeKey,
  ScheduleRevisionAction,
  Subject,
  TeacherAssignment,
  WeeklyScheduleConfig,
  WeeklyScheduleEntry,
  WeeklyShiftType,
} from '../types/school.ts';

export const WEEKDAYS_SUNDAY_TO_THURSDAY: DayOfWeekKey[] = [
  'sunday',
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
];

export const DAY_OF_WEEK_ORDER: DayOfWeekKey[] = [
  'sunday',
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'saturday',
];

export const DAY_OF_WEEK_LABELS: Record<DayOfWeekKey, string> = {
  sunday: 'الأحد',
  monday: 'الإثنين',
  tuesday: 'الثلاثاء',
  wednesday: 'الأربعاء',
  thursday: 'الخميس',
  saturday: 'السبت',
};

export const WEEKLY_SHIFT_LABELS: Record<WeeklyShiftType, string> = {
  morning: 'الدوام الصباحي',
  afternoon: 'الدوام المسائي (الظهري)',
};

export const DEFAULT_MORNING_START_TIME = '08:00';
export const DEFAULT_AFTERNOON_START_TIME = '13:00';
export const DEFAULT_LESSON_DURATION_MINUTES = 45;
export const DEFAULT_BREAK_DURATION_MINUTES = 5;
export const DEFAULT_LESSONS_COUNT = 6;

export const EXAM_TYPE_LABELS: Record<ExamScheduleTypeKey, string> = {
  monthly: 'الامتحانات الشهرية',
  midyear: 'امتحانات نصف السنة',
  final: 'الامتحانات النهائية',
  round1: 'امتحانات الدور الأول',
  round2: 'امتحانات الدور الثاني',
  custom: 'امتحان إضافي / خاص',
};

export const EXAM_STATUS_LABELS: Record<ExamScheduleStatus, string> = {
  scheduled: 'مقرر في موعده',
  postponed: 'مؤجل',
  cancelled: 'ملغي',
  completed: 'منجز',
};

export const SCHEDULE_REVISION_ACTION_LABELS: Record<ScheduleRevisionAction, string> = {
  created: 'إضافة',
  updated: 'تعديل',
  published: 'نشر للطلبة',
  unpublished: 'إلغاء النشر',
  postponed: 'تأجيل امتحان',
  cancelled: 'إلغاء امتحان',
  deleted: 'حذف',
  archived: 'أرشفة',
  restored: 'استعادة من الأرشيف',
};

function parseTimeToMinutes(hhmm: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec((hhmm || '').trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h < 0 || h > 23 || min < 0 || min > 59) return null;
  return h * 60 + min;
}

function formatMinutesToTime(totalMinutes: number): string {
  const normalized = ((Math.round(totalMinutes) % 1440) + 1440) % 1440;
  const hh = String(Math.floor(normalized / 60)).padStart(2, '0');
  const mm = String(normalized % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

export function formatTimeTo12Hour(hhmm: string): string {
  const m = /^(\d{1,2}):(\d{2})$/.exec((hhmm || '').trim());
  if (!m) return hhmm;
  const h24 = Number(m[1]);
  const min = m[2];
  const period = h24 >= 12 ? 'م' : 'ص';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${min} ${period}`;
}

export function buildDefaultWeeklyConfig(params: {
  academicYearId: number;
  classId: number;
  sectionId: number | null;
  shift?: WeeklyShiftType;
  formNumber?: string;
}): WeeklyScheduleConfig {
  const shift: WeeklyShiftType = params.shift ?? 'morning';
  return {
    id: `wcfg_y${params.academicYearId}_c${params.classId}_s${params.sectionId ?? 'all'}`,
    academicYearId: params.academicYearId,
    classId: params.classId,
    sectionId: params.sectionId,
    shift,
    shiftStartTime:
      shift === 'afternoon' ? DEFAULT_AFTERNOON_START_TIME : DEFAULT_MORNING_START_TIME,
    lessonDurationMinutes: DEFAULT_LESSON_DURATION_MINUTES,
    breakDurationMinutes: DEFAULT_BREAK_DURATION_MINUTES,
    lessonsCount: DEFAULT_LESSONS_COUNT,
    formNumber: params.formNumber ?? '1',
    updatedBy: 'system',
    updatedAt: '',
  };
}

export interface CalculatedWeeklyPeriodTime {
  periodNumber: number;
  startTime: string;
  endTime: string;
}

export function calculateWeeklyPeriodTimes(config: {
  shift: WeeklyShiftType;
  shiftStartTime?: string;
  lessonDurationMinutes?: number;
  breakDurationMinutes?: number;
  lessonsCount?: number;
}): CalculatedWeeklyPeriodTime[] {
  const fallbackStart =
    config.shift === 'afternoon' ? DEFAULT_AFTERNOON_START_TIME : DEFAULT_MORNING_START_TIME;
  const startMinutes =
    parseTimeToMinutes(config.shiftStartTime || '') ??
    parseTimeToMinutes(fallbackStart) ??
    480;
  const lessonDur = Math.max(
    10,
    Math.min(180, Number(config.lessonDurationMinutes) || DEFAULT_LESSON_DURATION_MINUTES)
  );
  const breakDur = Math.max(
    0,
    Math.min(60, Number.isFinite(Number(config.breakDurationMinutes))
      ? Number(config.breakDurationMinutes)
      : DEFAULT_BREAK_DURATION_MINUTES)
  );
  const count = Math.max(1, Math.min(10, Number(config.lessonsCount) || DEFAULT_LESSONS_COUNT));

  const out: CalculatedWeeklyPeriodTime[] = [];
  for (let i = 0; i < count; i += 1) {
    const pStart = startMinutes + i * (lessonDur + breakDur);
    const pEnd = pStart + lessonDur;
    out.push({
      periodNumber: i + 1,
      startTime: formatMinutesToTime(pStart),
      endTime: formatMinutesToTime(pEnd),
    });
  }
  return out;
}

export function resolveDayOfWeekKey(date: Date = new Date()): DayOfWeekKey {
  const jsDay = date.getDay(); // 0=Sun, 1=Mon, ..., 6=Sat
  switch (jsDay) {
    case 0:
      return 'sunday';
    case 1:
      return 'monday';
    case 2:
      return 'tuesday';
    case 3:
      return 'wednesday';
    case 4:
      return 'thursday';
    case 6:
      return 'saturday';
    default:
      // Friday falls forward to Sunday for school display
      return 'sunday';
  }
}

const ARABIC_WEEKDAYS = [
  'الأحد',
  'الإثنين',
  'الثلاثاء',
  'الأربعاء',
  'الخميس',
  'الجمعة',
  'السبت',
];

export function getArabicWeekdayFromDate(isoDate: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec((isoDate || '').trim());
  if (!m) return '—';
  const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  if (Number.isNaN(dt.getTime())) return '—';
  return ARABIC_WEEKDAYS[dt.getUTCDay()] ?? '—';
}

export function sortWeeklyScheduleEntries(entries: WeeklyScheduleEntry[]): WeeklyScheduleEntry[] {
  const dayRank = new Map(DAY_OF_WEEK_ORDER.map((d, idx) => [d, idx]));
  return [...entries].sort((a, b) => {
    const rA = dayRank.get(a.dayOfWeek) ?? 99;
    const rB = dayRank.get(b.dayOfWeek) ?? 99;
    if (rA !== rB) return rA - rB;
    if (a.periodNumber !== b.periodNumber) return a.periodNumber - b.periodNumber;
    return (a.startTime || '').localeCompare(b.startTime || '');
  });
}

export function sortExamScheduleEntries(entries: ExamScheduleEntry[]): ExamScheduleEntry[] {
  return [...entries].sort((a, b) => {
    const dateA = a.status === 'postponed' && a.newExamDate ? a.newExamDate : a.examDate;
    const dateB = b.status === 'postponed' && b.newExamDate ? b.newExamDate : b.examDate;
    if (dateA !== dateB) return (dateA || '').localeCompare(dateB || '');
    return (a.startTime || '').localeCompare(b.startTime || '');
  });
}

/**
 * Strictly returns ONLY published weekly schedule slots matching the student's class & section
 * (or whole-class slots where sectionId === null). Never exposes other classes or sections.
 */
export function filterWeeklyScheduleForStudent(
  entries: WeeklyScheduleEntry[],
  student: { classId: number; sectionId: number; academicYearId?: number | null }
): WeeklyScheduleEntry[] {
  const filtered = entries.filter((item) => {
    if (!item.isPublished) return false;
    if (
      student.academicYearId !== undefined &&
      student.academicYearId !== null &&
      item.academicYearId !== student.academicYearId
    ) {
      return false;
    }
    if (item.classId !== student.classId) return false;
    return item.sectionId === null || item.sectionId === student.sectionId;
  });
  return sortWeeklyScheduleEntries(filtered);
}

/**
 * Strictly returns ONLY published, non-archived exam schedules matching the student's class & section
 * (or whole-class exams where sectionId === null). Never exposes other classes or sections.
 */
export function filterExamScheduleForStudent(
  entries: ExamScheduleEntry[],
  student: { classId: number; sectionId: number; academicYearId?: number | null }
): ExamScheduleEntry[] {
  const filtered = entries.filter((item) => {
    if (!item.isPublished) return false;
    if (item.isArchived) return false;
    if (
      student.academicYearId !== undefined &&
      student.academicYearId !== null &&
      item.academicYearId !== student.academicYearId
    ) {
      return false;
    }
    if (item.classId !== student.classId) return false;
    return item.sectionId === null || item.sectionId === student.sectionId;
  });
  return sortExamScheduleEntries(filtered);
}

function teacherAssignmentMatchesScope(
  assignments: TeacherAssignment[],
  scope: { classId: number; sectionId: number | null; subjectId: number }
): boolean {
  return assignments.some((a) => {
    if (a.classId !== scope.classId || a.subjectId !== scope.subjectId) return false;
    if (a.sectionId === null || scope.sectionId === null) return true;
    return a.sectionId === scope.sectionId;
  });
}

export interface EligibleTeachersResolution {
  status: 'none' | 'single' | 'multiple';
  teachers: AdminUser[];
}

/**
 * Resolves eligible active teachers from existing TeacherAssignment records for a (classId, sectionId, subjectId).
 * - 'none': warn admin that no teacher is assigned.
 * - 'single': auto-assign that sole teacher.
 * - 'multiple': require administrator to choose explicitly (never auto-pick randomly).
 */
export function resolveEligibleTeachersForSubject(
  teachers: AdminUser[],
  scope: { classId: number; sectionId: number | null; subjectId: number }
): EligibleTeachersResolution {
  if (!scope.classId || !scope.subjectId) {
    return { status: 'none', teachers: [] };
  }
  const matching = teachers
    .filter(
      (t) =>
        t.role === 'teacher' &&
        t.isActive !== false &&
        teacherAssignmentMatchesScope(t.assignments ?? [], scope)
    )
    .sort((a, b) => a.fullName.localeCompare(b.fullName, 'ar'));

  if (matching.length === 0) return { status: 'none', teachers: [] };
  if (matching.length === 1) return { status: 'single', teachers: matching };
  return { status: 'multiple', teachers: matching };
}

/**
 * Returns weekly schedule entries visible to a staff member:
 * - Managers (owner/supervisor) see all entries.
 * - Teachers see ONLY entries explicitly assigned to them by username OR matching their subject/class/section assignments.
 */
export function filterWeeklyScheduleForStaff(
  entries: WeeklyScheduleEntry[],
  staff: { role: AdminRole; username: string; assignments?: TeacherAssignment[] }
): WeeklyScheduleEntry[] {
  if (staff.role !== 'teacher') return sortWeeklyScheduleEntries(entries);
  const assigns = staff.assignments ?? [];
  const filtered = entries.filter((item) => {
    if (item.teacherUsername && item.teacherUsername === staff.username) return true;
    return teacherAssignmentMatchesScope(assigns, {
      classId: item.classId,
      sectionId: item.sectionId,
      subjectId: item.subjectId,
    });
  });
  return sortWeeklyScheduleEntries(filtered);
}

/**
 * Returns exam schedule entries visible to a staff member:
 * - Managers (owner/supervisor) see all entries.
 * - Teachers see ONLY exams for subjects/classes/sections in their assignments.
 */
export function filterExamScheduleForStaff(
  entries: ExamScheduleEntry[],
  staff: { role: AdminRole; assignments?: TeacherAssignment[] }
): ExamScheduleEntry[] {
  if (staff.role !== 'teacher') return sortExamScheduleEntries(entries);
  const assigns = staff.assignments ?? [];
  const filtered = entries.filter((item) =>
    teacherAssignmentMatchesScope(assigns, {
      classId: item.classId,
      sectionId: item.sectionId,
      subjectId: item.subjectId,
    })
  );
  return sortExamScheduleEntries(filtered);
}

export interface TeacherAssignedScope {
  key: string;
  classId: number;
  className: string;
  sectionId: number;
  sectionName: string;
  subjectIds: number[];
  subjectNames: string[];
}

export function normalizeSubjectLabelForMatch(value?: string | null): string {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه');
}

/**
 * Expands a teacher's assignments into unique (class, section) scopes.
 * Assignments with sectionId === null expand to all sections belonging to that class.
 */
export function resolveTeacherAssignedScopes(params: {
  assignments?: TeacherAssignment[] | null;
  classes: Array<{ id: number; name: string }>;
  sections: Array<{ id: number; classId: number; name: string }>;
  subjects?: Array<{ id: number; name: string }>;
}): TeacherAssignedScope[] {
  const assignments = params.assignments ?? [];
  if (assignments.length === 0) return [];

  const classMap = new Map(params.classes.map((c) => [c.id, c]));
  const sectionMap = new Map(params.sections.map((s) => [s.id, s]));
  const subjectMap = new Map((params.subjects ?? []).map((s) => [s.id, s]));
  const scopeMap = new Map<string, TeacherAssignedScope>();

  for (const a of assignments) {
    if (!a.classId) continue;
    const clsName = classMap.get(a.classId)?.name || a.className || `صف ${a.classId}`;
    const subName = subjectMap.get(a.subjectId)?.name || a.subjectName || '';

    let targetSections: Array<{ id: number; name: string }>;
    if (a.sectionId === null) {
      const classSections = params.sections.filter((s) => s.classId === a.classId);
      targetSections =
        classSections.length > 0
          ? classSections.map((s) => ({ id: s.id, name: s.name }))
          : [{ id: 0, name: a.sectionName || 'كل الشعب' }];
    } else {
      const found = sectionMap.get(a.sectionId);
      targetSections = [
        {
          id: a.sectionId,
          name: found?.name || a.sectionName || String(a.sectionId),
        },
      ];
    }

    for (const sec of targetSections) {
      const key = `${a.classId}_${sec.id}`;
      let entry = scopeMap.get(key);
      if (!entry) {
        entry = {
          key,
          classId: a.classId,
          className: clsName,
          sectionId: sec.id,
          sectionName: sec.name,
          subjectIds: [],
          subjectNames: [],
        };
        scopeMap.set(key, entry);
      }
      if (a.subjectId && !entry.subjectIds.includes(a.subjectId)) {
        entry.subjectIds.push(a.subjectId);
      }
      if (subName && !entry.subjectNames.includes(subName)) {
        entry.subjectNames.push(subName);
      }
    }
  }

  return Array.from(scopeMap.values()).sort((a, b) => {
    if (a.classId !== b.classId) return a.classId - b.classId;
    return a.sectionName.localeCompare(b.sectionName, 'ar');
  });
}

/**
 * Checks whether a weekly period or exam row belongs to the teacher's assigned subject(s)
 * inside the given (class, section) scope so the UI can highlight it in light green.
 */
export function isTeacherAssignedSubjectForScope(
  entry: {
    subjectId?: number | null;
    subjectName?: string | null;
    teacherUsername?: string | null;
  },
  scope: Pick<TeacherAssignedScope, 'subjectIds' | 'subjectNames'>,
  teacherUsername?: string | null
): boolean {
  if (
    teacherUsername &&
    entry.teacherUsername &&
    entry.teacherUsername.trim().toLowerCase() === teacherUsername.trim().toLowerCase()
  ) {
    return true;
  }

  if (entry.subjectId && scope.subjectIds.includes(Number(entry.subjectId))) {
    return true;
  }

  const rawName = normalizeSubjectLabelForMatch(entry.subjectName);
  if (!rawName) return false;
  const baseName = rawName.split('/')[0]?.trim() || rawName;

  return scope.subjectNames.some((assigned) => {
    const normAssigned = normalizeSubjectLabelForMatch(assigned);
    if (!normAssigned) return false;
    return normAssigned === rawName || normAssigned === baseName;
  });
}

export interface StudentScheduleHomeSummary {
  todayDayKey: DayOfWeekKey;
  todayDayLabel: string;
  todaySlots: WeeklyScheduleEntry[];
  totalWeeklySlotsCount: number;
  upcomingExams: ExamScheduleEntry[];
  postponedOrCancelledExams: ExamScheduleEntry[];
}

export function selectStudentHomeScheduleSummary(
  weeklyEntries: WeeklyScheduleEntry[],
  examEntries: ExamScheduleEntry[],
  student: { classId: number; sectionId: number; academicYearId?: number | null },
  referenceDate: Date = new Date()
): StudentScheduleHomeSummary {
  const scopedWeekly = filterWeeklyScheduleForStudent(weeklyEntries, student);
  const scopedExams = filterExamScheduleForStudent(examEntries, student);

  let targetDayKey = resolveDayOfWeekKey(referenceDate);
  let todaySlots = scopedWeekly.filter((w) => w.dayOfWeek === targetDayKey);

  // If today has no slots (e.g., holiday or weekend), pick the first school day that has lessons
  if (todaySlots.length === 0 && scopedWeekly.length > 0) {
    targetDayKey = scopedWeekly[0].dayOfWeek;
    todaySlots = scopedWeekly.filter((w) => w.dayOfWeek === targetDayKey);
  }

  const todayIso = referenceDate.toISOString().slice(0, 10);
  const upcomingExams = scopedExams.filter((ex) => {
    if (ex.status === 'cancelled' || ex.status === 'completed') return false;
    const effectiveDate = ex.status === 'postponed' && ex.newExamDate ? ex.newExamDate : ex.examDate;
    return !effectiveDate || effectiveDate >= todayIso;
  });

  const postponedOrCancelledExams = scopedExams.filter(
    (ex) => ex.status === 'postponed' || ex.status === 'cancelled'
  );

  return {
    todayDayKey: targetDayKey,
    todayDayLabel: DAY_OF_WEEK_LABELS[targetDayKey],
    todaySlots,
    totalWeeklySlotsCount: scopedWeekly.length,
    upcomingExams,
    postponedOrCancelledExams,
  };
}

function timesOverlap(aStart: string, aEnd: string, bStart: string, bEnd: string): boolean {
  const s1 = parseTimeToMinutes(aStart);
  const e1 = parseTimeToMinutes(aEnd);
  const s2 = parseTimeToMinutes(bStart);
  const e2 = parseTimeToMinutes(bEnd);
  if (s1 === null || e1 === null || s2 === null || e2 === null) return false;
  return s1 < e2 && s2 < e1;
}

export function detectWeeklyScheduleConflict(
  candidate: {
    id?: string;
    academicYearId: number;
    classId: number;
    sectionId: number | null;
    dayOfWeek: DayOfWeekKey;
    periodNumber: number;
    startTime?: string;
    endTime?: string;
    teacherUsername: string;
  },
  existingEntries: WeeklyScheduleEntry[]
): {
  slotConflict: WeeklyScheduleEntry | null;
  teacherConflict: WeeklyScheduleEntry | null;
} {
  const sameYear = existingEntries.filter(
    (e) => e.id !== candidate.id && e.academicYearId === candidate.academicYearId
  );

  const slotConflict =
    sameYear.find(
      (e) =>
        e.classId === candidate.classId &&
        e.dayOfWeek === candidate.dayOfWeek &&
        e.periodNumber === candidate.periodNumber &&
        (e.sectionId === candidate.sectionId ||
          e.sectionId === null ||
          candidate.sectionId === null)
    ) ?? null;

  const teacherConflict =
    candidate.teacherUsername.trim()
      ? sameYear.find(
          (e) =>
            e.teacherUsername === candidate.teacherUsername &&
            e.dayOfWeek === candidate.dayOfWeek &&
            (e.periodNumber === candidate.periodNumber ||
              (candidate.startTime &&
                candidate.endTime &&
                timesOverlap(candidate.startTime, candidate.endTime, e.startTime, e.endTime))) &&
            !(
              e.classId === candidate.classId &&
              e.sectionId === candidate.sectionId
            )
        ) ?? null
      : null;

  return { slotConflict, teacherConflict };
}

export interface WeeklyPublishTeacherConflict {
  slotA: WeeklyScheduleEntry;
  slotB: WeeklyScheduleEntry;
}

/**
 * Scans every entry in `scopeEntries` against all other entries in `allEntries`
 * and returns deduplicated teacher scheduling conflicts across classes/sections before publish.
 */
export function detectWeeklyPublishConflicts(
  scopeEntries: WeeklyScheduleEntry[],
  allEntries: WeeklyScheduleEntry[]
): WeeklyPublishTeacherConflict[] {
  const seenPairs = new Set<string>();
  const conflicts: WeeklyPublishTeacherConflict[] = [];

  for (const slot of scopeEntries) {
    if (!slot.teacherUsername?.trim()) continue;
    for (const other of allEntries) {
      if (other.id === slot.id) continue;
      if (other.academicYearId !== slot.academicYearId) continue;
      if (other.teacherUsername !== slot.teacherUsername) continue;
      if (other.dayOfWeek !== slot.dayOfWeek) continue;
      if (other.classId === slot.classId && other.sectionId === slot.sectionId) continue;

      const periodMatch = other.periodNumber === slot.periodNumber;
      const timeMatch = timesOverlap(slot.startTime, slot.endTime, other.startTime, other.endTime);
      if (!periodMatch && !timeMatch) continue;

      const pairKey = [slot.id, other.id].sort().join('::');
      if (seenPairs.has(pairKey)) continue;
      seenPairs.add(pairKey);
      conflicts.push({ slotA: slot, slotB: other });
    }
  }

  return conflicts;
}

export interface PlannedWeeklySlotInput {
  academicYearId: number;
  classId: number;
  className: string;
  sectionId: number | null;
  sectionName: string | null;
  shift: WeeklyShiftType;
  dayOfWeek: DayOfWeekKey;
  periodNumber: number;
  startTime: string;
  endTime: string;
  subjectId: number;
  subjectName: string;
  teacherUsername: string;
  teacherName: string;
  room?: string;
  isPublished: boolean;
  notes?: string;
}

export function planCopyWeeklyDaySlots(params: {
  sourceSlots: WeeklyScheduleEntry[];
  targetDay: DayOfWeekKey;
  classId: number;
  className: string;
  sectionId: number | null;
  sectionName: string | null;
  shift: WeeklyShiftType;
  periodTimes: CalculatedWeeklyPeriodTime[];
  isPublished: boolean;
}): PlannedWeeklySlotInput[] {
  const timeByPeriod = new Map(params.periodTimes.map((t) => [t.periodNumber, t]));
  return params.sourceSlots.map((src) => {
    const calculated = timeByPeriod.get(src.periodNumber);
    return {
      academicYearId: src.academicYearId,
      classId: params.classId,
      className: params.className,
      sectionId: params.sectionId,
      sectionName: params.sectionName,
      shift: params.shift,
      dayOfWeek: params.targetDay,
      periodNumber: src.periodNumber,
      startTime: calculated?.startTime || src.startTime,
      endTime: calculated?.endTime || src.endTime,
      subjectId: src.subjectId,
      subjectName: src.subjectName,
      teacherUsername: src.teacherUsername,
      teacherName: src.teacherName,
      room: src.room || '',
      isPublished: params.isPublished,
      notes: src.notes || '',
    };
  });
}

export function planCopyWeeklySectionSlots(params: {
  sourceSlots: WeeklyScheduleEntry[];
  targetSectionId: number | null;
  targetSectionName: string | null;
  teachers: AdminUser[];
  isPublished: boolean;
}): PlannedWeeklySlotInput[] {
  return params.sourceSlots.map((src) => {
    const resolution = resolveEligibleTeachersForSubject(params.teachers, {
      classId: src.classId,
      sectionId: params.targetSectionId,
      subjectId: src.subjectId,
    });
    const resolvedTeacher =
      resolution.status === 'single'
        ? resolution.teachers[0]
        : resolution.teachers.find((t) => t.username === src.teacherUsername) || null;

    return {
      academicYearId: src.academicYearId,
      classId: src.classId,
      className: src.className,
      sectionId: params.targetSectionId,
      sectionName: params.targetSectionName,
      shift: src.shift ?? 'morning',
      dayOfWeek: src.dayOfWeek,
      periodNumber: src.periodNumber,
      startTime: src.startTime,
      endTime: src.endTime,
      subjectId: src.subjectId,
      subjectName: src.subjectName,
      teacherUsername: resolvedTeacher ? resolvedTeacher.username : src.teacherUsername,
      teacherName: resolvedTeacher ? resolvedTeacher.fullName : src.teacherName,
      room: src.room || '',
      isPublished: params.isPublished,
      notes: src.notes || '',
    };
  });
}

export function planConsecutiveWeeklySlots(params: {
  academicYearId: number;
  classId: number;
  className: string;
  sectionId: number | null;
  sectionName: string | null;
  shift: WeeklyShiftType;
  dayOfWeek: DayOfWeekKey;
  startPeriod: number;
  consecutiveCount: number;
  periodTimes: CalculatedWeeklyPeriodTime[];
  subjectId: number;
  subjectName: string;
  teacherUsername: string;
  teacherName: string;
  room?: string;
  isPublished: boolean;
}): PlannedWeeklySlotInput[] {
  const maxPeriod = Math.max(1, params.periodTimes.length);
  const count = Math.max(1, Math.min(4, params.consecutiveCount));
  const timeByPeriod = new Map(params.periodTimes.map((t) => [t.periodNumber, t]));
  const out: PlannedWeeklySlotInput[] = [];

  for (let offset = 0; offset < count; offset += 1) {
    const period = params.startPeriod + offset;
    if (period > maxPeriod) break;
    const timing = timeByPeriod.get(period);
    if (!timing) continue;
    out.push({
      academicYearId: params.academicYearId,
      classId: params.classId,
      className: params.className,
      sectionId: params.sectionId,
      sectionName: params.sectionName,
      shift: params.shift,
      dayOfWeek: params.dayOfWeek,
      periodNumber: period,
      startTime: timing.startTime,
      endTime: timing.endTime,
      subjectId: params.subjectId,
      subjectName: params.subjectName,
      teacherUsername: params.teacherUsername,
      teacherName: params.teacherName,
      room: params.room || '',
      isPublished: params.isPublished,
    });
  }
  return out;
}

export function validateWeeklySlotInput(input: {
  classId: number;
  subjectId: number;
  dayOfWeek: string;
  periodNumber: number;
  startTime?: string;
  endTime?: string;
}): string | null {
  if (!input.classId || !input.subjectId) {
    return 'يرجى تحديد الصف الدراسي والمادة الدراسية.';
  }
  if (!DAY_OF_WEEK_ORDER.includes(input.dayOfWeek as DayOfWeekKey)) {
    return 'يرجى اختيار يوم دراسي صحيح.';
  }
  if (!Number.isInteger(input.periodNumber) || input.periodNumber < 1 || input.periodNumber > 10) {
    return 'رقم الحصة يجب أن يكون بين 1 و 10.';
  }
  return null;
}

export function inferExamTypeFromName(examName: string): ExamScheduleTypeKey {
  const norm = (examName || '').trim();
  if (norm.includes('نصف السنة') || norm.includes('نصف السنه')) return 'midyear';
  if (norm.includes('الدور الثاني') || norm.includes('دور ثاني')) return 'round2';
  if (norm.includes('الدور الأول') || norm.includes('الدور الاول') || norm.includes('دور أول')) {
    return 'round1';
  }
  if (norm.includes('النهائي') || norm.includes('نهائي') || norm.includes('نهاية السنة') || norm.includes('آخر السنة')) {
    return 'final';
  }
  if (norm.includes('شهر')) return 'monthly';
  return 'custom';
}

export function isMonthlyExamForSchedule(
  examName: string,
  examType?: ExamScheduleTypeKey
): boolean {
  const norm = (examName || '').trim();
  if (
    norm.includes('نصف السنة') ||
    norm.includes('نصف السنه') ||
    norm.includes('نهائي') ||
    norm.includes('النهائي') ||
    norm.includes('نهاية السنة') ||
    norm.includes('آخر السنة') ||
    norm.includes('الدور الأول') ||
    norm.includes('الدور الاول') ||
    norm.includes('الدور الثاني')
  ) {
    return false;
  }
  if (norm.includes('شهر')) return true;
  return examType === 'monthly';
}

function isArabicSubjectName(name: string): boolean {
  const clean = (name || '').replace(/\s+/g, ' ').trim();
  return clean.includes('العربية') || clean.includes('عربي');
}

function isEnglishSubjectName(name: string): boolean {
  const clean = (name || '').replace(/\s+/g, ' ').trim().toLowerCase();
  return (
    clean.includes('إنجليز') ||
    clean.includes('انجليز') ||
    clean.includes('إنكليز') ||
    clean.includes('انكليز') ||
    clean.includes('english')
  );
}

export interface GeneratedExamSubjectRow {
  rowKey: string;
  subjectId: number;
  subjectName: string;
  subdivisionKey: string | null;
}

/**
 * Generates exam schedule subject rows according to Iraqi school examination conventions:
 * - Monthly exams ONLY:
 *   - Arabic -> اللغة العربية / القواعد  &  اللغة العربية / الأدب
 *   - English -> اللغة الإنجليزية / القواعد  &  اللغة الإنجليزية / الأدب
 *   - Other subjects -> displayed as a single normal subject row.
 * - Comprehensive exams (نصف السنة، النهائي، الدور الأول، الدور الثاني):
 *   - Arabic and English remain single subjects without subdivisions.
 */
export function buildExamScheduleSubjectRows(
  subjects: Subject[],
  examName: string,
  examType?: ExamScheduleTypeKey
): GeneratedExamSubjectRow[] {
  const isMonthly = isMonthlyExamForSchedule(examName, examType);
  const rows: GeneratedExamSubjectRow[] = [];
  const seenKeys = new Set<string>();

  for (const sub of subjects) {
    if (sub.isActive === false) continue;

    if (isMonthly && isArabicSubjectName(sub.name)) {
      const k1 = `${sub.id}::arabic_grammar`;
      const k2 = `${sub.id}::arabic_literature`;
      if (!seenKeys.has(k1)) {
        seenKeys.add(k1);
        rows.push({
          rowKey: k1,
          subjectId: sub.id,
          subjectName: 'اللغة العربية / القواعد',
          subdivisionKey: 'arabic_grammar',
        });
      }
      if (!seenKeys.has(k2)) {
        seenKeys.add(k2);
        rows.push({
          rowKey: k2,
          subjectId: sub.id,
          subjectName: 'اللغة العربية / الأدب',
          subdivisionKey: 'arabic_literature',
        });
      }
      continue;
    }

    if (isMonthly && isEnglishSubjectName(sub.name)) {
      const k1 = `${sub.id}::english_grammar`;
      const k2 = `${sub.id}::english_literature`;
      if (!seenKeys.has(k1)) {
        seenKeys.add(k1);
        rows.push({
          rowKey: k1,
          subjectId: sub.id,
          subjectName: 'اللغة الإنجليزية / القواعد',
          subdivisionKey: 'english_grammar',
        });
      }
      if (!seenKeys.has(k2)) {
        seenKeys.add(k2);
        rows.push({
          rowKey: k2,
          subjectId: sub.id,
          subjectName: 'اللغة الإنجليزية / الأدب',
          subdivisionKey: 'english_literature',
        });
      }
      continue;
    }

    const rowKey = `${sub.id}::base`;
    if (!seenKeys.has(rowKey)) {
      seenKeys.add(rowKey);
      rows.push({
        rowKey,
        subjectId: sub.id,
        subjectName: sub.name,
        subdivisionKey: null,
      });
    }
  }

  return rows;
}

export interface ExamScheduleConflict {
  entryA: { subjectName: string; examDate: string; startTime: string; endTime: string };
  entryB: { subjectName: string; examDate: string; startTime: string; endTime: string };
  reason: string;
}

export function detectExamScheduleConflicts(
  entries: Array<{
    id?: string;
    subjectName: string;
    examDate: string;
    startTime?: string;
    endTime?: string;
    classId: number;
    sectionId: number | null;
    status?: ExamScheduleStatus;
    newExamDate?: string | null;
    isArchived?: boolean;
  }>
): ExamScheduleConflict[] {
  const active = entries.filter((e) => !e.isArchived && e.status !== 'cancelled');
  const conflicts: ExamScheduleConflict[] = [];

  for (let i = 0; i < active.length; i += 1) {
    for (let j = i + 1; j < active.length; j += 1) {
      const a = active[i];
      const b = active[j];
      if (a.classId !== b.classId) continue;
      if (
        a.sectionId !== b.sectionId &&
        a.sectionId !== null &&
        b.sectionId !== null
      ) {
        continue;
      }
      const dateA = a.status === 'postponed' && a.newExamDate ? a.newExamDate : a.examDate;
      const dateB = b.status === 'postponed' && b.newExamDate ? b.newExamDate : b.examDate;
      if (!dateA || dateA !== dateB) continue;

      const hasTimesA = Boolean(a.startTime && a.endTime);
      const hasTimesB = Boolean(b.startTime && b.endTime);
      if (hasTimesA && hasTimesB && !timesOverlap(a.startTime!, a.endTime!, b.startTime!, b.endTime!)) {
        continue;
      }

      conflicts.push({
        entryA: {
          subjectName: a.subjectName,
          examDate: dateA,
          startTime: a.startTime || '',
          endTime: a.endTime || '',
        },
        entryB: {
          subjectName: b.subjectName,
          examDate: dateB,
          startTime: b.startTime || '',
          endTime: b.endTime || '',
        },
        reason:
          hasTimesA && hasTimesB
            ? `تعارض وقت امتحان (${a.subjectName}) و(${b.subjectName}) في نفس التاريخ (${dateA})`
            : `تزامن مادتين (${a.subjectName} و${b.subjectName}) في نفس اليوم (${dateA})`,
      });
    }
  }
  return conflicts;
}

export function validateExamScheduleInput(input: {
  classId: number;
  subjectId: number;
  examType: ExamScheduleTypeKey;
  examTitle: string;
  examDate: string;
  startTime?: string;
  endTime?: string;
}): string | null {
  if (!input.classId || !input.subjectId) {
    return 'يرجى تحديد الصف والمادة الامتحانية.';
  }
  if (!input.examTitle.trim() && input.examType === 'custom') {
    return 'يرجى تحديد اسم الامتحان.';
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.examDate.trim())) {
    return 'يرجى إدخال تاريخ امتحان صحيح.';
  }
  const s = (input.startTime || '').trim();
  const e = (input.endTime || '').trim();
  if ((s && !e) || (!s && e)) {
    return 'يرجى إدخال وقت البداية والنهاية معاً أو تركهما فارغين.';
  }
  if (s && e) {
    const sMin = parseTimeToMinutes(s);
    const eMin = parseTimeToMinutes(e);
    if (sMin === null || eMin === null || eMin <= sMin) {
      return 'وقت انتهاء الامتحان يجب أن يكون بعد وقت البداية.';
    }
  }
  return null;
}

export function formatScheduleNotificationText(params: {
  scheduleKind: 'weekly' | 'exam';
  action: 'published' | 'updated' | 'postponed' | 'cancelled';
  className: string;
  sectionName: string | null;
  subjectName?: string;
  examTitle?: string;
  dayLabel?: string;
  periodNumber?: number;
  examDate?: string;
  newExamDate?: string | null;
  reason?: string | null;
}): { title: string; summary: string } {
  const scopeLabel = `${params.className}${params.sectionName ? ` - شعبة ${params.sectionName}` : ' - كل الشعب'}`;

  if (params.scheduleKind === 'weekly') {
    if (params.action === 'published') {
      return {
        title: `نشر الجدول الأسبوعي (${scopeLabel})`,
        summary: `تم نشر وتحديث الجدول الأسبوعي للدروس الخاصة بـ ${scopeLabel}.`,
      };
    }
    const slotDetail = params.dayLabel
      ? ` (${params.dayLabel}${params.periodNumber ? ` - الحصة ${params.periodNumber}` : ''}${
          params.subjectName ? ` - ${params.subjectName}` : ''
        })`
      : '';
    return {
      title: `تعديل في الجدول الأسبوعي (${scopeLabel})`,
      summary: `تم تعديل الجدول الأسبوعي لـ ${scopeLabel}${slotDetail}. يرجى مراجعة الجدول المحدث.`,
    };
  }

  const examName = params.examTitle || 'الامتحان';
  const subj = params.subjectName ? `مادة ${params.subjectName}` : 'كافة المواد';

  if (params.action === 'postponed') {
    return {
      title: `تأجيل امتحان ${subj} (${scopeLabel})`,
      summary: `تم تأجيل ${subj} ضمن (${examName}) لـ ${scopeLabel} إلى تاريخ (${params.newExamDate || 'سيحدد لاحقاً'}).${
        params.reason ? ` السبب: ${params.reason}` : ''
      }`,
    };
  }

  if (params.action === 'cancelled') {
    return {
      title: `إلغاء امتحان ${subj} (${scopeLabel})`,
      summary: `تم إلغاء امتحان ${subj} ضمن (${examName}) لـ ${scopeLabel}.${
        params.reason ? ` السبب: ${params.reason}` : ''
      }`,
    };
  }

  if (params.action === 'published') {
    return {
      title: `نشر جدول ${examName} (${scopeLabel})`,
      summary: `تم نشر جدول ${examName} (${subj}) لـ ${scopeLabel}${
        params.examDate ? ` بتاريخ ${params.examDate}` : ''
      }.`,
    };
  }

  return {
    title: `تعديل جدول ${examName} (${scopeLabel})`,
    summary: `تم تحديث موعد امتحان ${subj} ضمن (${examName}) لـ ${scopeLabel}${
      params.examDate ? ` ليصبح بتاريخ ${params.examDate}` : ''
    }.`,
  };
}

export function normalizeExamInstructionsScopeKey(examTitle?: string | null): string {
  const clean = (examTitle || '').trim().replace(/\s+/g, ' ');
  if (!clean || clean === 'default' || clean === 'عام') {
    return 'default';
  }
  // Produce a deterministic ASCII slug safe for Firestore document IDs (^[a-zA-Z0-9_-]+$)
  let hash1 = 2166136261;
  let hash2 = 2166136261;
  for (let i = 0; i < clean.length; i += 1) {
    const ch = clean.charCodeAt(i);
    hash1 ^= ch;
    hash1 = Math.imul(hash1, 16777619);
    hash2 ^= ch * (i + 1);
    hash2 = Math.imul(hash2, 16777619);
  }
  const hex1 = (hash1 >>> 0).toString(36);
  const hex2 = (hash2 >>> 0).toString(36);
  return `exam_${hex1}_${hex2}`;
}

export function buildExamScheduleConfigId(
  academicYearId: number,
  examTitle?: string | null
): string {
  const scopeKey = normalizeExamInstructionsScopeKey(examTitle);
  return `excfg_y${academicYearId}_${scopeKey}`;
}

export function resolveExamInstructions(
  configs: ExamScheduleConfig[],
  academicYearId: number,
  examTitle?: string | null
): string {
  const yearConfigs = configs.filter((c) => c.academicYearId === academicYearId);
  if (yearConfigs.length === 0) return '';

  const normalizedTitle = (examTitle || '').trim().replace(/\s+/g, ' ');
  if (normalizedTitle) {
    const scopeKey = normalizeExamInstructionsScopeKey(normalizedTitle);
    const exactMatch = yearConfigs.find(
      (c) =>
        (c.scopeKey === scopeKey ||
          (c.examTitle || '').trim().replace(/\s+/g, ' ') === normalizedTitle) &&
        (c.instructions || '').trim().length > 0
    );
    if (exactMatch) {
      return exactMatch.instructions.trim();
    }
  }

  const defaultMatch = yearConfigs.find(
    (c) => c.scopeKey === 'default' && (c.instructions || '').trim().length > 0
  );
  return defaultMatch ? defaultMatch.instructions.trim() : '';
}

export function formatExamScheduleNotesCell(
  entry: Pick<ExamScheduleEntry, 'status' | 'postponementReason' | 'room' | 'notes'>
): string {
  const parts: string[] = [];
  if (entry.status === 'cancelled') {
    parts.push(
      entry.postponementReason
        ? `ملغى (${entry.postponementReason})`
        : 'ملغى'
    );
  } else if (entry.status === 'postponed') {
    parts.push(
      entry.postponementReason
        ? `مؤجل (${entry.postponementReason})`
        : 'مؤجل'
    );
  }
  const roomText = (entry.room || '').trim();
  if (roomText) {
    parts.push(`قاعة ${roomText}`);
  }
  const notesText = (entry.notes || '').trim();
  if (notesText) {
    parts.push(notesText);
  }
  return parts.join(' — ');
}

export function normalizeExamMaterialInput(raw?: string | null): string {
  return String(raw || '').trim().slice(0, 500);
}

export function canEditExamMaterial(role?: string | null): boolean {
  return role === 'owner' || role === 'supervisor';
}

export interface ExamMaterialSheetRow {
  id: string;
  subjectName: string;
  examMaterial: string;
  hasDefinedMaterial: boolean;
}

export function buildExamMaterialSheetRows(entries: ExamScheduleEntry[]): ExamMaterialSheetRow[] {
  const sorted = sortExamScheduleEntries(entries);
  return sorted.map((entry) => {
    const cleanMaterial = normalizeExamMaterialInput(entry.examMaterial);
    return {
      id: entry.id,
      subjectName: entry.subjectName,
      examMaterial: cleanMaterial,
      hasDefinedMaterial: cleanMaterial.length > 0,
    };
  });
}

function stableAsciiHash(input: string): string {
  let h1 = 2166136261;
  let h2 = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 16777619);
    h2 ^= ch * (i + 1);
    h2 = Math.imul(h2, 16777619);
  }
  return `${(h1 >>> 0).toString(36)}${(h2 >>> 0).toString(36)}`;
}

/**
 * Generates a deterministic ASCII Firestore document ID scoped dynamically to
 * academic year, exam, class, section, subject, and optional subdivision/index.
 */
export function buildExamScheduleEntryId(params: {
  academicYearId: number;
  examId?: number | null;
  examTitle: string;
  classId: number;
  sectionId: number | null;
  subjectId: number;
  subdivisionKey?: string | null;
  duplicateIndex?: number;
}): string {
  const examToken = params.examId
    ? `e${params.examId}`
    : `t${stableAsciiHash(params.examTitle.trim().replace(/\s+/g, ' '))}`;
  const cleanSubdiv = String(params.subdivisionKey || '').trim();
  const subdivPart = cleanSubdiv ? `_sd${stableAsciiHash(cleanSubdiv)}` : '';
  const dupPart =
    typeof params.duplicateIndex === 'number' && params.duplicateIndex > 0
      ? `_d${params.duplicateIndex}`
      : '';
  const raw = `ex_y${params.academicYearId}_${examToken}_c${params.classId}_s${
    params.sectionId ?? 'all'
  }_sub${params.subjectId}${subdivPart}${dupPart}`;
  return raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
}

export function prepareWeeklyScheduleForFirestore(
  entry: WeeklyScheduleEntry
): Record<string, unknown> {
  return {
    id: String(entry.id),
    academicYearId: Number(entry.academicYearId),
    classId: Number(entry.classId),
    className: String(entry.className || 'صف').slice(0, 120) || 'صف',
    sectionId: entry.sectionId ?? null,
    sectionName: entry.sectionName != null ? String(entry.sectionName).slice(0, 80) : null,
    shift: entry.shift === 'afternoon' ? 'afternoon' : 'morning',
    dayOfWeek: entry.dayOfWeek,
    periodNumber: Number(entry.periodNumber),
    startTime: String(entry.startTime ?? '').slice(0, 16),
    endTime: String(entry.endTime ?? '').slice(0, 16),
    subjectId: Number(entry.subjectId),
    subjectName: String(entry.subjectName || 'مادة').slice(0, 120) || 'مادة',
    teacherUsername: String(entry.teacherUsername ?? '').slice(0, 80),
    teacherName: String(entry.teacherName ?? '').slice(0, 200),
    room: String(entry.room ?? '').slice(0, 80),
    isPublished: Boolean(entry.isPublished),
    notes: String(entry.notes ?? '').slice(0, 500),
    updatedBy: String(entry.updatedBy || 'system').slice(0, 80) || 'system',
    updatedByName: String(entry.updatedByName ?? '').slice(0, 200),
    createdAt: String(entry.createdAt || entry.updatedAt || new Date().toISOString()).slice(0, 64),
    updatedAt: String(entry.updatedAt || new Date().toISOString()).slice(0, 64),
  };
}

export function prepareWeeklyScheduleConfigForFirestore(
  config: WeeklyScheduleConfig
): Record<string, unknown> {
  return {
    id: String(config.id),
    academicYearId: Number(config.academicYearId),
    classId: Number(config.classId),
    sectionId: config.sectionId ?? null,
    shift: config.shift === 'afternoon' ? 'afternoon' : 'morning',
    shiftStartTime: String(config.shiftStartTime || DEFAULT_MORNING_START_TIME).slice(0, 16),
    lessonDurationMinutes: Number(config.lessonDurationMinutes) || DEFAULT_LESSON_DURATION_MINUTES,
    breakDurationMinutes: Number.isFinite(Number(config.breakDurationMinutes))
      ? Number(config.breakDurationMinutes)
      : DEFAULT_BREAK_DURATION_MINUTES,
    lessonsCount: Number(config.lessonsCount) || DEFAULT_LESSONS_COUNT,
    formNumber: String(config.formNumber ?? '1').slice(0, 40),
    updatedBy: String(config.updatedBy || 'system').slice(0, 80) || 'system',
    updatedAt: String(config.updatedAt || new Date().toISOString()).slice(0, 64),
  };
}

export function prepareExamScheduleForFirestore(
  entry: ExamScheduleEntry
): Record<string, unknown> {
  return {
    id: String(entry.id),
    academicYearId: Number(entry.academicYearId),
    examId: entry.examId ?? null,
    examType: entry.examType,
    examTitle: String(entry.examTitle || 'امتحان').slice(0, 200) || 'امتحان',
    classId: Number(entry.classId),
    className: String(entry.className || 'صف').slice(0, 120) || 'صف',
    sectionId: entry.sectionId ?? null,
    sectionName: entry.sectionName != null ? String(entry.sectionName).slice(0, 80) : null,
    subjectId: Number(entry.subjectId),
    subjectName: String(entry.subjectName || 'مادة').slice(0, 120) || 'مادة',
    subdivisionKey:
      entry.subdivisionKey != null ? String(entry.subdivisionKey).slice(0, 80) || null : null,
    examDate: String(entry.examDate || '').slice(0, 32),
    startTime: String(entry.startTime ?? '').slice(0, 16),
    endTime: String(entry.endTime ?? '').slice(0, 16),
    room: String(entry.room ?? '').slice(0, 80),
    status: entry.status || 'scheduled',
    postponementReason:
      entry.postponementReason != null
        ? String(entry.postponementReason).slice(0, 500) || null
        : null,
    newExamDate:
      entry.newExamDate != null ? String(entry.newExamDate).slice(0, 32) || null : null,
    isPublished: Boolean(entry.isPublished),
    isArchived: Boolean(entry.isArchived),
    notes: String(entry.notes ?? '').slice(0, 500),
    examMaterial:
      entry.examMaterial != null ? normalizeExamMaterialInput(entry.examMaterial) || null : null,
    updatedBy: String(entry.updatedBy || 'system').slice(0, 80) || 'system',
    updatedByName: String(entry.updatedByName ?? '').slice(0, 200),
    createdAt: String(entry.createdAt || entry.updatedAt || new Date().toISOString()).slice(0, 64),
    updatedAt: String(entry.updatedAt || new Date().toISOString()).slice(0, 64),
  };
}

export function prepareExamScheduleConfigForFirestore(
  config: ExamScheduleConfig
): Record<string, unknown> {
  return {
    id: String(config.id),
    academicYearId: Number(config.academicYearId),
    scopeKey: String(config.scopeKey || 'default').slice(0, 120) || 'default',
    examTitle: config.examTitle != null ? String(config.examTitle).slice(0, 200) || null : null,
    instructions: String(config.instructions ?? '').slice(0, 3000),
    updatedBy: String(config.updatedBy || 'system').slice(0, 80) || 'system',
    updatedByName: String(config.updatedByName ?? '').slice(0, 200),
    updatedAt: String(config.updatedAt || new Date().toISOString()).slice(0, 64),
  };
}

export function prepareScheduleRevisionForFirestore(entry: {
  id: string;
  academicYearId: number;
  scheduleKind: 'weekly' | 'exam';
  action: ScheduleRevisionAction;
  entityId: string;
  classId: number;
  className: string;
  sectionId: number | null;
  sectionName: string | null;
  summary: string;
  actorUsername: string;
  actorName: string;
  createdAt: string;
}): Record<string, unknown> {
  return {
    id: String(entry.id),
    academicYearId: Number(entry.academicYearId),
    scheduleKind: entry.scheduleKind,
    action: entry.action,
    entityId: String(entry.entityId || 'entity').slice(0, 128) || 'entity',
    classId: Number(entry.classId || 0),
    className: String(entry.className || 'المدرسة').slice(0, 120) || 'المدرسة',
    sectionId: entry.sectionId ?? null,
    sectionName: entry.sectionName != null ? String(entry.sectionName).slice(0, 80) : null,
    summary: String(entry.summary || 'تحديث').slice(0, 800) || 'تحديث',
    actorUsername: String(entry.actorUsername || 'admin').slice(0, 80) || 'admin',
    actorName: String(entry.actorName || entry.actorUsername || 'الإدارة').slice(0, 200) || 'الإدارة',
    createdAt: String(entry.createdAt || new Date().toISOString()).slice(0, 64),
  };
}
