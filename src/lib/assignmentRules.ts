import type {
  AdminPermissions,
  SchoolClass,
  Section,
  Subject,
  TeacherAssignment,
} from '../types/school.ts';

export const TEACHER_PERMISSION_KEYS: Array<keyof AdminPermissions> = [
  'manageGrades',
  'publishGrades',
  'manageImportExport',
  'manageAnnouncements',
  'manageSchedules',
  'manageNotes',
];

export const TEACHER_PERMISSION_LABELS: Record<string, string> = {
  manageGrades: 'رصد وتعديل الدرجات لطلبته',
  publishGrades: 'نشر وسحب درجات طلبته',
  manageImportExport: 'استيراد وتصدير Excel للدرجات',
  manageAnnouncements: 'إرسال التبليغات لطلبته',
  manageSchedules: 'تحديث جدوله ضمن المواد المسندة',
  manageNotes: 'استخدام المفكرة الإدارية',
  manageStudents: 'إدارة بيانات الطلبة',
  manageStructure: 'إدارة الصفوف والشعب',
  manageSettings: 'تعديل إعدادات النظام',
};

export function normalizeTeacherPermissions(
  partial?: Partial<AdminPermissions> | null
): AdminPermissions {
  return {
    manageStudents: Boolean(partial?.manageStudents ?? false),
    manageStructure: Boolean(partial?.manageStructure ?? false),
    manageGrades: partial?.manageGrades !== undefined ? Boolean(partial.manageGrades) : true,
    publishGrades: Boolean(partial?.publishGrades ?? false),
    manageImportExport:
      partial?.manageImportExport !== undefined ? Boolean(partial.manageImportExport) : true,
    manageAnnouncements: Boolean(partial?.manageAnnouncements ?? false),
    manageSettings: Boolean(partial?.manageSettings ?? false),
    manageNotes: Boolean(partial?.manageNotes ?? false),
    manageSchedules: Boolean(partial?.manageSchedules ?? false),
  };
}

/**
 * Deduplicates teacher assignment items. If an assignment has sectionId === null
 * ("كل الشعب") for a given classId + subjectId, individual sections for that
 * same classId + subjectId are subsumed automatically.
 */
export function deduplicateTeacherAssignments(
  assignments: TeacherAssignment[]
): TeacherAssignment[] {
  const valid = assignments.filter(
    (a) => Number.isInteger(Number(a.classId)) && Number(a.classId) > 0 && Number.isInteger(Number(a.subjectId)) && Number(a.subjectId) > 0
  );

  const wholeClassKeys = new Set<string>();
  for (const a of valid) {
    if (a.sectionId === null || a.sectionId === undefined) {
      wholeClassKeys.add(`${Number(a.classId)}:${Number(a.subjectId)}`);
    }
  }

  const seen = new Set<string>();
  const result: TeacherAssignment[] = [];

  for (const raw of valid) {
    const classId = Number(raw.classId);
    const subjectId = Number(raw.subjectId);
    const sectionId =
      raw.sectionId === null || raw.sectionId === undefined ? null : Number(raw.sectionId);
    const pairKey = `${classId}:${subjectId}`;

    if (sectionId !== null && wholeClassKeys.has(pairKey)) {
      continue;
    }

    const dedupKey = `${pairKey}:${sectionId === null ? 'all' : sectionId}`;
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);

    result.push({
      ...raw,
      classId,
      subjectId,
      sectionId,
    });
  }

  return result;
}

/**
 * Expands multi-selected subjects and sections within a single class into clean deduplicated assignment entries.
 */
export function expandMultiSubjectSectionAssignments(params: {
  classId: number;
  subjectIds: number[];
  sectionIds: Array<number | null>; // empty or [null] => whole class
  classes?: SchoolClass[];
  sections?: Section[];
  subjects?: Subject[];
}): TeacherAssignment[] {
  const targetSections =
    params.sectionIds.length === 0 || params.sectionIds.includes(null)
      ? [null]
      : params.sectionIds;

  const clsName = params.classes?.find((c) => c.id === params.classId)?.name;
  const generated: TeacherAssignment[] = [];

  for (const subjectId of params.subjectIds) {
    const subName = params.subjects?.find((s) => s.id === subjectId)?.name;
    for (const sectionId of targetSections) {
      const secName =
        sectionId === null
          ? null
          : params.sections?.find((s) => s.id === sectionId)?.name;
      generated.push({
        classId: params.classId,
        className: clsName,
        sectionId,
        sectionName: secName,
        subjectId,
        subjectName: subName,
      });
    }
  }

  return deduplicateTeacherAssignments(generated);
}

/**
 * Expands selections across multiple classes, multiple subjects, and multiple sections
 * (or whole-class sections when sectionIds is empty or includes null) into deduplicated
 * TeacherAssignment entries, automatically respecting class-scoped subjects.
 */
export function expandMultiClassSubjectSectionAssignments(params: {
  classIds: number[];
  subjectIds: number[];
  sectionIds: Array<number | null>; // empty or [null] => whole class for each selected class
  classes: SchoolClass[];
  sections: Section[];
  subjects: Subject[];
}): TeacherAssignment[] {
  const uniqueClassIds = Array.from(new Set(params.classIds.filter((id) => Number.isInteger(id) && id > 0)));
  const uniqueSubjectIds = Array.from(
    new Set(params.subjectIds.filter((id) => Number.isInteger(id) && id > 0))
  );
  if (uniqueClassIds.length === 0 || uniqueSubjectIds.length === 0) return [];

  const includeAllSections = params.sectionIds.length === 0 || params.sectionIds.includes(null);
  const specificSectionIds = includeAllSections
    ? []
    : (params.sectionIds.filter((id) => id !== null && Number.isInteger(id)) as number[]);

  const generated: TeacherAssignment[] = [];

  for (const classId of uniqueClassIds) {
    const clsName = params.classes.find((c) => c.id === classId)?.name;

    // Determine valid subjects for this class from the selected subjectIds
    const matchingSubjects = params.subjects.filter(
      (sub) =>
        uniqueSubjectIds.includes(sub.id) &&
        (sub.classId === null || sub.classId === classId)
    );
    if (matchingSubjects.length === 0) continue;

    // Determine sections for this class
    let targetSectionsForClass: Array<number | null> = [null];
    if (!includeAllSections) {
      const matchedSections = params.sections
        .filter((sec) => sec.classId === classId && specificSectionIds.includes(sec.id))
        .map((sec) => sec.id);
      targetSectionsForClass = matchedSections.length > 0 ? matchedSections : [null];
    }

    for (const sub of matchingSubjects) {
      for (const secId of targetSectionsForClass) {
        const secName =
          secId === null
            ? null
            : params.sections.find((s) => s.id === secId)?.name ?? null;
        generated.push({
          classId,
          className: clsName,
          sectionId: secId,
          sectionName: secName,
          subjectId: sub.id,
          subjectName: sub.name,
        });
      }
    }
  }

  return deduplicateTeacherAssignments(generated);
}

export function teacherHasAssignmentScope(
  assignments: TeacherAssignment[],
  target: {
    classId: number;
    sectionId?: number | null;
    subjectId?: number | null;
  }
): boolean {
  return assignments.some((a) => {
    if (a.classId !== target.classId) return false;
    if (
      target.subjectId !== undefined &&
      target.subjectId !== null &&
      a.subjectId !== target.subjectId
    ) {
      return false;
    }
    if (
      target.sectionId === undefined ||
      target.sectionId === null ||
      a.sectionId === null
    ) {
      return true;
    }
    return a.sectionId === target.sectionId;
  });
}

export function summarizeTeacherAssignments(
  assignments: TeacherAssignment[],
  classes: SchoolClass[],
  sections: Section[],
  subjects: Subject[]
): {
  subjectCount: number;
  classCount: number;
  sectionCount: number;
  labels: string[];
} {
  const uniqueSubjects = new Set<number>();
  const uniqueClasses = new Set<number>();
  const uniqueSections = new Set<string>();
  const labels: string[] = [];

  for (const a of assignments) {
    uniqueSubjects.add(a.subjectId);
    uniqueClasses.add(a.classId);
    uniqueSections.add(`${a.classId}:${a.sectionId ?? 'all'}`);

    const subName = a.subjectName || subjects.find((s) => s.id === a.subjectId)?.name || 'مادة';
    const clsName = a.className || classes.find((c) => c.id === a.classId)?.name || 'صف';
    const secName =
      a.sectionId === null
        ? 'كل الشعب'
        : `شعبة ${a.sectionName || sections.find((s) => s.id === a.sectionId)?.name || ''}`;
    labels.push(`${subName} · ${clsName} (${secName})`);
  }

  return {
    subjectCount: uniqueSubjects.size,
    classCount: uniqueClasses.size,
    sectionCount: uniqueSections.size,
    labels,
  };
}
