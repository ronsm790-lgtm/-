import * as XLSX from 'xlsx';
import {
  computeCombinedAbsenceTotals,
  computeStudentAttendanceSummary,
  formatAbsenceDurationArabic,
  normalizeAttendanceConfig,
} from './attendanceRules.ts';
import {
  buildGroupExamRoster,
  evaluateIraqiExemptions,
  evaluateIraqiGrade6Qualification,
  isSubjectExcludedForClass,
  isTeacherAllowedExamName,
  isTeacherAuthorizedForScope,
  parseRequestedRosterExamIds,
  sortStudentsAlphabetically,
} from './gradeRules.ts';
import {
  listAdminNotesFromFirestore,
  listAllStudentsFromFirestore,
  listAnnouncementsFromFirestore,
  listExemptionsFromFirestore,
  listGrade6QualificationsFromFirestore,
  listObjectionsFromFirestore,
  listPublishLinksFromFirestore,
  listStoredAdmins,
  listYearDailyAttendanceFromFirestore,
  listYearDirectAttendanceFromFirestore,
  listYearGradesFromFirestore,
  loadSchoolSettings,
  loadSchoolStructure,
  resolveYearFromStructure,
  type StoredAdminRecord,
} from './firestoreStore.ts';
import type { AcademicYear, SchoolSettings, Student } from '../types/school.ts';

function workbookToBlob(wb: XLSX.WorkBook): Blob {
  wb.Workbook = wb.Workbook || {};
  wb.Workbook.Views = [{ RTL: true }];
  const arr = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
  return new Blob([arr], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
}

function setRtlSheet(ws: XLSX.WorkSheet, colWidths?: number[]) {
  ws['!views'] = [{ RTL: true }];
  if (colWidths) {
    ws['!cols'] = colWidths.map((wch) => ({ wch }));
  }
}

export async function exportFullSchoolSnapshotObject(): Promise<Record<string, unknown>> {
  const [structure, settings, students, admins, announcements, links, objections, notes] =
    await Promise.all([
      loadSchoolStructure(),
      loadSchoolSettings(),
      listAllStudentsFromFirestore(),
      listStoredAdmins(),
      listAnnouncementsFromFirestore(false),
      listPublishLinksFromFirestore(),
      listObjectionsFromFirestore(),
      listAdminNotesFromFirestore(),
    ]);

  const yearsData = await Promise.all(
    structure.years.map(async (yr) => {
      const yrStudents = students.filter((s) => s.academicYearId === yr.id);
      const stuMap = new Map(yrStudents.map((s) => [s.inquiryCode, s]));
      const [grades, dailyAttendance, directAttendance, quals, exempts] = await Promise.all([
        listYearGradesFromFirestore(yr.id, stuMap),
        listYearDailyAttendanceFromFirestore(yr.id, stuMap),
        listYearDirectAttendanceFromFirestore(yr.id, stuMap),
        listGrade6QualificationsFromFirestore(yr.id),
        listExemptionsFromFirestore(yr.id),
      ]);
      return {
        yearId: yr.id,
        yearName: yr.name,
        grades,
        dailyAttendance,
        directAttendance,
        grade6Qualifications: quals,
        exemptions: exempts,
      };
    })
  );

  return {
    format: 'al_muntadhar_firestore_snapshot_v1',
    exportedAt: new Date().toISOString(),
    settings,
    structure,
    students,
    admins: admins.map(({ passwordHash: _ph, passwordSalt: _ps, ...safe }) => safe),
    announcements,
    publishLinks: links,
    objections,
    notes,
    yearsData,
  };
}

export async function generateDownloadBlobFromFirestore(
  rawUrl: string,
  fallbackFilename: string,
  admin?: StoredAdminRecord
): Promise<{ blob: Blob; filename: string; contentType: string }> {
  const parsed = new URL(rawUrl, window.location.origin);
  const path = parsed.pathname;
  const qs = parsed.searchParams;

  const structure = await loadSchoolStructure();
  const settings = await loadSchoolSettings();
  const yearObj = resolveYearFromStructure(structure, qs.get('yearId'));
  const yearId = yearObj.id;

  const allStudents = await listAllStudentsFromFirestore(structure);
  const yearStudents = sortStudentsAlphabetically(
    allStudents.filter((s) => s.academicYearId === yearId)
  );
  const stuByCode = new Map(yearStudents.map((s) => [s.inquiryCode, s]));

  // 1) JSON / Full Snapshot Backups
  if (
    path === '/api/admin/export/school-json' ||
    path === '/api/admin/backups/export-complete' ||
    path === '/api/admin/backups/export-encrypted' ||
    path.startsWith('/api/admin/backups/')
  ) {
    const snap = await exportFullSchoolSnapshotObject();
    const json = JSON.stringify(snap, null, 2);
    const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
    return {
      blob,
      filename: fallbackFilename,
      contentType: 'application/json',
    };
  }

  // 2) Export Students XLSX
  if (path === '/api/admin/export/students.xlsx') {
    const classId = qs.get('classId') ? Number(qs.get('classId')) : null;
    const sectionId = qs.get('sectionId') ? Number(qs.get('sectionId')) : null;
    const rows = yearStudents.filter(
      (s) => (!classId || s.classId === classId) && (!sectionId || s.sectionId === sectionId)
    );
    const aoa = [
      ['ت', 'اسم الطالب', 'رقم الهوية الوطنية', 'الصف', 'الشعبة', 'الحالة', 'ملاحظات'],
      ...rows.map((st, idx) => [
        idx + 1,
        st.fullName,
        st.inquiryCode,
        st.className || '',
        st.sectionName || '',
        st.isActive ? 'نشط' : 'معطّل',
        st.notes || '',
      ]),
    ];
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    setRtlSheet(ws, [6, 32, 20, 18, 12, 12, 28]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'الطلبة');
    return {
      blob: workbookToBlob(wb),
      filename: fallbackFilename,
      contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    };
  }

  // 3) Student Import Template XLSX
  if (path === '/api/admin/export/template/students') {
    const classId = qs.get('classId') ? Number(qs.get('classId')) : null;
    const sectionId = qs.get('sectionId') ? Number(qs.get('sectionId')) : null;
    const defCls =
      (classId ? structure.classes.find((c) => c.id === classId)?.name : null) ||
      structure.classes[0]?.name ||
      'السادس العلمي';
    const defSec =
      (sectionId ? structure.sections.find((s) => s.id === sectionId)?.name : null) || 'أ';
    const aoa = [
      ['اسم الطالب', 'رقم الهوية الوطنية', 'الصف', 'الشعبة'],
      ['مثال: أحمد علي محمد', '2026999', defCls, defSec],
    ];
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    setRtlSheet(ws, [30, 20, 18, 12]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'قالب_الطلبة');
    return {
      blob: workbookToBlob(wb),
      filename: fallbackFilename,
      contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    };
  }

  // 4) Export Grades XLSX or Template Grades XLSX
  if (path === '/api/admin/export/grades.xlsx' || path === '/api/admin/export/template/grades') {
    const isTemplate = path.endsWith('/template/grades');
    const classId = qs.get('classId') ? Number(qs.get('classId')) : null;
    const rawSec = qs.get('sectionId');
    const sectionId = rawSec && rawSec !== 'all' ? Number(rawSec) : null;
    const rawSub = qs.get('subjectId');
    const subjectId = rawSub && rawSub !== 'all' ? Number(rawSub) : null;
    const examId = qs.get('examId') ? Number(qs.get('examId')) : null;

    const targetStudents = yearStudents.filter(
      (s) =>
        s.isActive &&
        (!classId || s.classId === classId) &&
        (!sectionId || s.sectionId === sectionId)
    );
    const clsName = classId ? structure.classes.find((c) => c.id === classId)?.name : undefined;
    const isMinisterial = classId
      ? Boolean(structure.classes.find((c) => c.id === classId)?.isMinisterial)
      : false;
    const targetSubjects = structure.subjects
      .filter(
        (sub) =>
          sub.academicYearId === yearId &&
          sub.isActive &&
          (!subjectId || sub.id === subjectId) &&
          (!classId || sub.classId === null || sub.classId === classId) &&
          !isSubjectExcludedForClass(sub.name, clsName, isMinisterial)
      )
      .sort((a, b) => a.displayOrder - b.displayOrder || a.id - b.id);

    if (subjectId && targetSubjects.length === 1) {
      const sub = targetSubjects[0];
      const exam = examId
        ? structure.exams.find((e) => e.id === examId)
        : structure.exams.find((e) => e.academicYearId === yearId);
      const grades = isTemplate ? [] : await listYearGradesFromFirestore(yearId, stuByCode);
      const gMap = new Map(
        grades
          .filter((g) => g.subjectId === sub.id && (!exam || g.examId === exam.id))
          .map((g) => [g.studentId, g])
      );
      const aoa = [
        ['ت', 'رقم الهوية الوطنية', 'اسم الطالب', 'الصف', 'الشعبة', 'الدرجة', 'ملاحظات'],
        ...targetStudents.map((st, idx) => {
          const g = gMap.get(st.id);
          return [
            idx + 1,
            st.inquiryCode,
            st.fullName,
            st.className || '',
            st.sectionName || '',
            g?.score ?? '',
            g?.notes || '',
          ];
        }),
      ];
      const ws = XLSX.utils.aoa_to_sheet(aoa);
      setRtlSheet(ws, [6, 18, 30, 18, 12, 14, 24]);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, sub.name.slice(0, 28));
      return {
        blob: workbookToBlob(wb),
        filename: fallbackFilename,
        contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      };
    } else {
      // Multi-subject matrix
      const exam = examId
        ? structure.exams.find((e) => e.id === examId)
        : structure.exams.find((e) => e.academicYearId === yearId);
      const grades = isTemplate ? [] : await listYearGradesFromFirestore(yearId, stuByCode);
      const header = [
        'ت',
        'رقم الهوية الوطنية',
        'اسم الطالب',
        'الصف',
        'الشعبة',
        ...targetSubjects.map((s) => s.name),
      ];
      const aoa = [
        header,
        ...targetStudents.map((st, idx) => [
          idx + 1,
          st.inquiryCode,
          st.fullName,
          st.className || '',
          st.sectionName || '',
          ...targetSubjects.map((sub) => {
            if (isTemplate) return '';
            const g = grades.find(
              (gr) => gr.studentId === st.id && gr.subjectId === sub.id && (!exam || gr.examId === exam.id)
            );
            return g?.score ?? '';
          }),
        ]),
      ];
      const ws = XLSX.utils.aoa_to_sheet(aoa);
      setRtlSheet(ws, [6, 18, 28, 18, 10, ...targetSubjects.map(() => 14)]);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'الدرجات');
      return {
        blob: workbookToBlob(wb),
        filename: fallbackFilename,
        contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      };
    }
  }

  // 5) Group Results XLSX
  if (path === '/api/admin/group-results/xlsx') {
    const isTeacher = admin?.role === 'teacher';
    const classId = Number(qs.get('classId'));
    const rawSec = qs.get('sectionId') || 'all';
    const sectionId = rawSec === 'all' ? null : Number(rawSec);
    const rawSub = qs.get('subjectId') || 'all';
    const subjectId = rawSub === 'all' ? null : Number(rawSub);
    const onlyPublished = qs.get('onlyPublished') === 'true';

    const yearExams = structure.exams.filter((e) => e.academicYearId === yearId);
    const selectedExams = parseRequestedRosterExamIds(qs.get('examId'), qs.get('examIds'), yearExams);
    const schoolClass = structure.classes.find((c) => c.id === classId) || null;
    const yearSections = structure.sections.filter((s) => s.academicYearId === yearId);
    const section = sectionId ? yearSections.find((s) => s.id === sectionId && s.classId === classId) || null : null;

    if (isTeacher) {
      if (subjectId === null) {
        throw new Error('لا يُسمح للمدرس بتصدير كل المواد؛ يرجى اختيار مادة مسندة إليك فقط.');
      }
      const assignments = admin?.assignments ?? [];
      const authorizedForSection =
        section !== null
          ? isTeacherAuthorizedForScope(assignments, classId, section.id, subjectId)
          : assignments.some((a) => a.classId === classId && a.subjectId === subjectId);
      if (!authorizedForSection) {
        throw new Error('غير مصرح لك بتصدير درجات هذه المادة أو الشعبة.');
      }
      if (yearExams.some((e) => isTeacherAllowedExamName(e.name))) {
        const disallowedExam = selectedExams.find((e) => !isTeacherAllowedExamName(e.name));
        if (disallowedExam) {
          throw new Error(`غير مصرح للمدرس بتصدير نتائج (${disallowedExam.name}).`);
        }
      }
    }

    const grades = await listYearGradesFromFirestore(yearId, stuByCode);
    const roster =
      selectedExams.length > 0 && schoolClass
        ? buildGroupExamRoster({
            settings: { ...settings, academicYear: yearObj.name } as SchoolSettings,
            exams: selectedExams,
            schoolClass,
            section,
            students: yearStudents,
            subjects: structure.subjects.filter((s) => s.academicYearId === yearId),
            grades,
            onlyPublished,
            subjectId,
            teacherAssignments: admin?.assignments,
            restrictToTeacher: isTeacher,
          })
        : null;

    if (!roster) {
      throw new Error('لا توجد بيانات متاحة لتصدير هذا الكشف.');
    }

    const header = [
      'ت',
      'اسم الطالب',
      ...(roster.includeAllSections ? ['الشعبة'] : []),
      ...roster.subjects.map((s) => s.name),
    ];
    const aoa = [
      header,
      ...roster.rows.map((r) => [
        r.sequence,
        r.fullName,
        ...(roster.includeAllSections ? [r.sectionName] : []),
        ...roster.subjects.map((s) => r.scoresBySubject[s.id]?.score ?? ''),
      ]),
    ];
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    setRtlSheet(ws, [6, 26, ...(roster.includeAllSections ? [10] : []), ...roster.subjects.map(() => 12)]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'النتائج_الجماعية');
    return {
      blob: workbookToBlob(wb),
      filename: fallbackFilename,
      contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    };
  }

  // 6) Grade 6 Ministerial Qualification XLSX / Template
  if (
    path === '/api/admin/export/grade6-qualification.xlsx' ||
    path === '/api/admin/export/template/grade6-qualification'
  ) {
    const classId = Number(qs.get('classId'));
    const rawSec = qs.get('sectionId') || 'all';
    const sectionId = rawSec === 'all' ? null : Number(rawSec);
    const targetStudents = yearStudents.filter(
      (s) => s.isActive && s.classId === classId && (!sectionId || s.sectionId === sectionId)
    );
    const clsName = structure.classes.find((c) => c.id === classId)?.name || 'السادس العلمي';
    const targetSubjects = structure.subjects
      .filter(
        (sub) =>
          sub.academicYearId === yearId &&
          sub.isActive &&
          (sub.classId === null || sub.classId === classId) &&
          !isSubjectExcludedForClass(sub.name, clsName, true)
      )
      .sort((a, b) => a.displayOrder - b.displayOrder || a.id - b.id);

    const quals = await listGrade6QualificationsFromFirestore(yearId);
    const header = [
      'ت',
      'رقم الهوية الوطنية',
      'اسم الطالب',
      'الشعبة',
      ...targetSubjects.map((s) => s.name),
      'قرار التأهيل النهائي',
      'ملاحظات',
    ];
    const aoa = [
      header,
      ...targetStudents.map((st, idx) => {
        const ov = quals.overallQualifications.find((o) => o.studentId === st.id);
        return [
          idx + 1,
          st.inquiryCode,
          st.fullName,
          st.sectionName || '',
          ...targetSubjects.map((sub) => {
            const sq = quals.subjectQualifications.find(
              (q) => q.studentId === st.id && q.subjectId === sub.id
            );
            return sq?.decision === 'qualified'
              ? 'مؤهل'
              : sq?.decision === 'not_qualified'
                ? 'غير مؤهل'
                : '';
          }),
          ov?.decision === 'qualified'
            ? 'مؤهل'
            : ov?.decision === 'not_qualified'
              ? 'غير مؤهل'
              : '',
          ov?.notes || '',
        ];
      }),
    ];
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    setRtlSheet(ws, [6, 18, 28, 10, ...targetSubjects.map(() => 14), 18, 22]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'تأهيل_السادس');
    return {
      blob: workbookToBlob(wb),
      filename: fallbackFilename,
      contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    };
  }

  // 7) Exemptions XLSX / Template
  if (
    path === '/api/admin/export/exemptions.xlsx' ||
    path === '/api/admin/export/template/exemptions'
  ) {
    const classId = Number(qs.get('classId'));
    const rawSec = qs.get('sectionId') || 'all';
    const sectionId = rawSec === 'all' ? null : Number(rawSec);
    const targetStudents = yearStudents.filter(
      (s) => s.isActive && s.classId === classId && (!sectionId || s.sectionId === sectionId)
    );
    const clsObj = structure.classes.find((c) => c.id === classId);
    const targetSubjects = structure.subjects
      .filter(
        (sub) =>
          sub.academicYearId === yearId &&
          sub.isActive &&
          (sub.classId === null || sub.classId === classId) &&
          !isSubjectExcludedForClass(sub.name, clsObj?.name, clsObj?.isMinisterial)
      )
      .sort((a, b) => a.displayOrder - b.displayOrder || a.id - b.id);

    const exs = await listExemptionsFromFirestore(yearId, classId);
    const header = [
      'ت',
      'رقم الهوية الوطنية',
      'اسم الطالب',
      'الشعبة',
      ...targetSubjects.map((s) => s.name),
      'الإعفاء العام',
    ];
    const aoa = [
      header,
      ...targetStudents.map((st, idx) => {
        const ov = exs.overallExemptions.find((o) => o.studentId === st.id);
        return [
          idx + 1,
          st.inquiryCode,
          st.fullName,
          st.sectionName || '',
          ...targetSubjects.map((sub) => {
            const se = exs.subjectExemptions.find(
              (x) => x.studentId === st.id && x.subjectId === sub.id
            );
            return se?.decision === 'exempt' ? 'معفى' : se?.decision === 'not_exempt' ? 'غير معفى' : '';
          }),
          ov?.decision === 'exempt' ? 'معفى عام' : ov?.decision === 'not_exempt' ? 'غير معفى' : '',
        ];
      }),
    ];
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    setRtlSheet(ws, [6, 18, 28, 10, ...targetSubjects.map(() => 14), 16]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'الإعفاءات');
    return {
      blob: workbookToBlob(wb),
      filename: fallbackFilename,
      contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    };
  }

  // 8) Attendance Templates & Export XLSX
  if (
    path === '/api/admin/attendance/template.xlsx' ||
    path === '/api/admin/attendance/direct/template.xlsx' ||
    path === '/api/admin/attendance/export.xlsx'
  ) {
    const classId = qs.get('classId') ? Number(qs.get('classId')) : null;
    const rawSec = qs.get('sectionId');
    const sectionId = rawSec && rawSec !== 'all' ? Number(rawSec) : null;
    const targetStudents = yearStudents.filter(
      (s) =>
        s.isActive &&
        (!classId || s.classId === classId) &&
        (!sectionId || s.sectionId === sectionId)
    );
    const cfg = normalizeAttendanceConfig(yearObj as any);

    if (path === '/api/admin/attendance/direct/template.xlsx') {
      const aoa = [
        ['ت', 'رقم الهوية الوطنية', 'اسم الطالب', 'أيام الغياب', 'دروس الغياب', 'أيام الإجازة', 'ملاحظات'],
        ...targetStudents.map((st, idx) => [idx + 1, st.inquiryCode, st.fullName, 0, 0, 0, '']),
      ];
      const ws = XLSX.utils.aoa_to_sheet(aoa);
      setRtlSheet(ws, [6, 18, 30, 14, 14, 14, 24]);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'قالب_الغياب_المباشر');
      return {
        blob: workbookToBlob(wb),
        filename: fallbackFilename,
        contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      };
    }

    if (path === '/api/admin/attendance/template.xlsx') {
      const dateStr = qs.get('date') || new Date().toISOString().slice(0, 10);
      const lessonHeaders = Array.from({ length: cfg.lessonsPerDay }, (_, i) => `الدرس ${i + 1}`);
      const aoa = [
        ['ت', 'رقم الهوية الوطنية', 'اسم الطالب', 'التاريخ', ...lessonHeaders, 'ملاحظات'],
        ...targetStudents.map((st, idx) => [
          idx + 1,
          st.inquiryCode,
          st.fullName,
          dateStr,
          ...lessonHeaders.map(() => 'حاضر'),
          '',
        ]),
      ];
      const ws = XLSX.utils.aoa_to_sheet(aoa);
      setRtlSheet(ws, [6, 18, 30, 14, ...lessonHeaders.map(() => 12), 22]);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'قالب_الغياب_اليومي');
      return {
        blob: workbookToBlob(wb),
        filename: fallbackFilename,
        contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      };
    }

    // Export attendance summary
    const [dailyRows, directRows] = await Promise.all([
      listYearDailyAttendanceFromFirestore(yearId, stuByCode),
      listYearDirectAttendanceFromFirestore(yearId, stuByCode),
    ]);
    const aoa = [
      ['ت', 'رقم الهوية الوطنية', 'اسم الطالب', 'الصف', 'الشعبة', 'صافي الغياب الفعلي', 'أيام الإجازة', 'حالة الإنذار', 'حالة النشر'],
      ...targetStudents.map((st, idx) => {
        const stuDaily = dailyRows.filter((r) => r.studentId === st.id);
        const stuDirect = directRows.find((r) => r.studentId === st.id) || null;
        const summary = computeStudentAttendanceSummary(st, stuDaily, cfg, stuDirect);
        return [
          idx + 1,
          st.inquiryCode,
          st.fullName,
          st.className || '',
          st.sectionName || '',
          formatAbsenceDurationArabic(summary.effectiveAbsentDays, summary.remainingAbsentLessons),
          summary.leaveDaysCount,
          summary.warningLabel,
          summary.publishStatus === 'published' ? 'منشور' : summary.publishStatus === 'draft' ? 'مسودة' : 'لا يوجد',
        ];
      }),
    ];
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    setRtlSheet(ws, [6, 18, 28, 18, 10, 22, 12, 22, 12]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'خلاصة_الغيابات');
    return {
      blob: workbookToBlob(wb),
      filename: fallbackFilename,
      contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    };
  }

  throw new Error('نوع ملف التصدير غير مدعوم.');
}

// Keep unused imports referenced for tree-shake clarity if needed
void computeCombinedAbsenceTotals;
void evaluateIraqiGrade6Qualification;
void evaluateIraqiExemptions;
void (() => [] as AcademicYear[] & Student[]);
