import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeStudentExemptionNeeds,
  getNazirPageGuidance,
  isNazirAllowedRole,
  sanitizeNazirContext,
} from './nazirRules.ts';
import type { AdminPermissions, IraqiCardRow } from '../types/school.ts';

function makeRow(
  subjectId: number,
  subjectName: string,
  overrides: Partial<IraqiCardRow> = {}
): IraqiCardRow {
  return {
    sequence: subjectId,
    subjectId,
    subjectName,
    sem1Month1: null,
    sem1Month2: null,
    sem1Average: null,
    midyear: null,
    sem2Month1: null,
    sem2Month2: null,
    sem2Average: null,
    annualEffort: null,
    finalExam: null,
    finalGrade: null,
    notes: '—',
    ...overrides,
  };
}

const FULL_PERMS: AdminPermissions = {
  manageStudents: true,
  manageGrades: true,
  publishGrades: true,
  manageImportExport: true,
  manageAnnouncements: true,
  manageStructure: true,
  manageSettings: true,
  manageNotes: true,
  manageSchedules: true,
};

test('isNazirAllowedRole permits student/teacher/owner/supervisor and strictly rejects parent/guest', () => {
  assert.equal(isNazirAllowedRole('student'), true);
  assert.equal(isNazirAllowedRole('teacher'), true);
  assert.equal(isNazirAllowedRole('owner'), true);
  assert.equal(isNazirAllowedRole('supervisor'), true);

  assert.equal(isNazirAllowedRole('parent'), false);
  assert.equal(isNazirAllowedRole('guest'), false);
  assert.equal(isNazirAllowedRole(''), false);
  assert.equal(isNazirAllowedRole(null), false);
  assert.equal(isNazirAllowedRole(undefined), false);
});

test('computeStudentExemptionNeeds calculates exact missing marks for general and individual exemption', () => {
  const rows: IraqiCardRow[] = [
    makeRow(1, 'الرياضيات', { annualEffort: 92 }),
    makeRow(2, 'الفيزياء', { annualEffort: 88 }),
    makeRow(3, 'الكيمياء', { annualEffort: 72 }),
    makeRow(4, 'الأحياء', { annualEffort: 65 }),
  ];

  const res = computeStudentExemptionNeeds({ iraqiRows: rows, isMinisterial: false });
  assert.equal(res.incomplete, false);
  assert.equal(res.generalExemptionStatus, 'not_qualified');
  assert.deepEqual(res.individualExemptSubjects, ['الرياضيات']);
  assert.equal(res.currentAnnualTotal, 317);
  // Required general total for 4 subjects * 75 = 300 -> average deficit = 0
  // Floor deficits: الكيمياء (75-72=3) + الأحياء (75-65=10) = 13
  assert.equal(res.totalMarksNeededForGeneralAvg, 0);
  assert.equal(res.sumOfSubjectFloorDeficits, 13);
  assert.equal(res.minimumTotalMarksNeededForGeneral, 13);
  assert.deepEqual(res.closestToIndividualSubject, {
    subjectName: 'الفيزياء',
    annualEffort: 88,
    marksNeeded: 2,
  });
});

test('computeStudentExemptionNeeds detects general exemption average deficit when all subjects meet floor >= 75', () => {
  const rows: IraqiCardRow[] = [
    makeRow(1, 'العربية', { annualEffort: 75 }),
    makeRow(2, 'الإنكليزية', { annualEffort: 75 }),
    makeRow(3, 'التاريخ', { annualEffort: 74 }),
  ];
  // Total = 224. Required = 3 * 75 = 225 -> avg deficit 1, floor deficit 1 (التاريخ)
  const res = computeStudentExemptionNeeds({ iraqiRows: rows, isMinisterial: false });
  assert.equal(res.generalExemptionStatus, 'not_qualified');
  assert.equal(res.totalMarksNeededForGeneralAvg, 1);
  assert.equal(res.sumOfSubjectFloorDeficits, 1);
  assert.equal(res.minimumTotalMarksNeededForGeneral, 1);
});

test('computeStudentExemptionNeeds projects exact minimum Sem 2 score using Iraqi round-half-up and flags missing grades without guessing', () => {
  const rows: IraqiCardRow[] = [
    // sem1=88, mid=89 => (88 + 89 + 92)/3 = 89.67 -> rounds to 90; 91 gives 89.33 -> 89
    makeRow(1, 'الرياضيات', { sem1Average: 88, midyear: 89 }),
    makeRow(2, 'الأدب', { sem1Average: 60, midyear: 65 }),
  ];

  const res = computeStudentExemptionNeeds({ iraqiRows: rows, isMinisterial: false });
  assert.equal(res.incomplete, true);
  assert.equal(res.generalExemptionStatus, 'incomplete');
  assert.deepEqual(res.missingAnnualEffortSubjects, ['الرياضيات', 'الأدب']);

  const math = res.subjects[0];
  assert.equal(math.minSem2NeededForIndividual, 92);
  assert.equal(math.impossibleIndividualViaSem2Only, false);

  const lit = res.subjects[1];
  // (60 + 65 + 100)/3 = 75 -> impossible for 90, exact 100 needed for 75 floor
  assert.equal(lit.impossibleIndividualViaSem2Only, true);
  assert.equal(lit.maxPossibleAnnualEffortIfSem2Is100, 75);
  assert.equal(lit.minSem2NeededForGeneralFloor, 99); // (60+65+99)/3 = 74.67 -> 75!
});

test('computeStudentExemptionNeeds handles Grade 6 ministerial correctly', () => {
  const res = computeStudentExemptionNeeds({
    iraqiRows: [makeRow(1, 'الرياضيات', { annualEffort: 95 })],
    isMinisterial: true,
  });
  assert.equal(res.isMinisterial, true);
  assert.equal(res.generalExemptionStatus, 'ministerial_not_applicable');
});

test('sanitizeNazirContext blocks parents and strips restricted supervisor permissions', () => {
  assert.equal(
    sanitizeNazirContext({
      role: 'parent',
      schoolName: 'إعدادية المنتظر',
      academicYear: '2026-2027',
      currentPage: 'public',
    }),
    null
  );

  const limitedSupervisor = sanitizeNazirContext({
    role: 'supervisor',
    schoolName: 'إعدادية المنتظر',
    academicYear: '2026-2027',
    currentPage: 'administration',
    adminData: {
      fullName: 'مشرف محدود',
      role: 'supervisor',
      permissions: {
        ...FULL_PERMS,
        manageGrades: false,
        manageStudents: false,
        manageStructure: false,
      },
      studentsCount: 300,
      teachersCount: 25,
      pendingObjectionsCount: 7,
      openInquiriesCount: 3,
      pendingAccountRequestsCount: 2,
      unreadNotificationsCount: 4,
      validationAlertsSummary: {
        totalWarnings: 5,
        criticalCount: 1,
        sampleIssues: ['تحذير'],
      },
    },
  });

  assert.ok(limitedSupervisor?.admin);
  assert.equal(limitedSupervisor.admin?.studentsCount, undefined);
  assert.equal(limitedSupervisor.admin?.teachersCount, undefined);
  assert.equal(limitedSupervisor.admin?.pendingObjectionsCount, undefined);
  assert.equal(limitedSupervisor.admin?.validationAlertsSummary, undefined);
  assert.equal(limitedSupervisor.admin?.openInquiriesCount, 3);
});

test('getNazirPageGuidance adapts prompts and selectors by role and active section', () => {
  const studentGrades = getNazirPageGuidance({ role: 'student', activeTab: 'grades' });
  assert.ok(studentGrades.suggestedPrompts.some((p) => p.includes('الإعفاء')));
  assert.ok(studentGrades.targetSelectors.length > 0);

  const teacherHome = getNazirPageGuidance({ role: 'teacher', activeTab: 'home' });
  assert.ok(teacherHome.pageLabel.includes('الصفحة الرئيسية'));
  assert.deepEqual(teacherHome.targetSelectors, ['[data-nazir-target="admin-section-home"]']);

  const studentInquiries = getNazirPageGuidance({ role: 'student', activeTab: 'inquiries' });
  assert.ok(studentInquiries.targetSelectors.includes('[data-nazir-target="student-tab-inquiries"]'));
});
