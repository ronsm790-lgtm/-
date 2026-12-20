import assert from 'node:assert/strict';
import test from 'node:test';
import {
  deriveDynamicAcademicYearLabel,
  getAcademicYearPermissions,
  isAcademicYearArchived,
  resolveDefaultAcademicYear,
  resolveEffectiveSelectedYearId,
  resolveStudentProfileForYear,
} from './academicYearRules.ts';
import type {
  AcademicYear,
  Student,
  StudentPersistentSession,
} from '../types/school.ts';

function makeYear(overrides: Partial<AcademicYear>): AcademicYear {
  return {
    id: 1,
    name: '2026 - 2027',
    isCurrent: false,
    isActive: true,
    grade6MaxFailSubjects: 3,
    grade6DecisionBonus: 10,
    exemptionGeneralMinAvg: 75,
    exemptionMinSubject: 75,
    exemptionIndividualMin: 90,
    attendanceLessonsPerDay: 6,
    attendanceLessonsToDay: 4,
    attendanceWarning1Days: 7,
    attendanceWarning2Days: 14,
    attendanceWarning3Days: 21,
    createdAt: '',
    ...overrides,
  };
}

test('deriveDynamicAcademicYearLabel computes academic span from date without hardcoded year', () => {
  assert.equal(deriveDynamicAcademicYearLabel(new Date('2026-10-01T00:00:00Z')), '2026 - 2027');
  assert.equal(deriveDynamicAcademicYearLabel(new Date('2027-03-15T00:00:00Z')), '2026 - 2027');
  assert.equal(deriveDynamicAcademicYearLabel(new Date('2028-09-02T00:00:00Z')), '2028 - 2029');
});

test('resolveDefaultAcademicYear prioritizes admin-designated isCurrent active year', () => {
  const y1 = makeYear({ id: 1, name: '2025 - 2026', isCurrent: false });
  const y2 = makeYear({ id: 2, name: '2026 - 2027', isCurrent: true });
  const y3 = makeYear({ id: 3, name: '2027 - 2028', isCurrent: false });

  assert.equal(resolveDefaultAcademicYear([y1, y2, y3])?.id, 2);
  assert.equal(resolveDefaultAcademicYear([y1, y3])?.id, 1);
  assert.equal(resolveDefaultAcademicYear([]), null);
});

test('resolveEffectiveSelectedYearId snaps immediately to current year when a selected year is deleted', () => {
  const y1 = makeYear({ id: 1, name: '2025 - 2026', isCurrent: false });
  const y2 = makeYear({ id: 2, name: '2026 - 2027', isCurrent: true });

  // Selected year 3 was deleted from Firestore
  assert.equal(resolveEffectiveSelectedYearId([y1, y2], 3), 2);
  // Null or undefined candidate picks isCurrent
  assert.equal(resolveEffectiveSelectedYearId([y1, y2], null), 2);
  // Valid archived candidate stays selected when user explicitly picks it
  assert.equal(resolveEffectiveSelectedYearId([y1, y2], 1), 1);
  // Deactivated candidate snaps back to current year
  const inactiveY1 = makeYear({ id: 1, name: '2025 - 2026', isCurrent: false, isActive: false });
  assert.equal(resolveEffectiveSelectedYearId([inactiveY1, y2], 1), 2);
});

test('archived year permissions enforce strict read-only and limit student tabs to grades & attendance', () => {
  const archivedYear = makeYear({ id: 1, name: '2025 - 2026', isCurrent: false });
  const currentYear = makeYear({ id: 2, name: '2026 - 2027', isCurrent: true });

  assert.equal(isAcademicYearArchived(archivedYear), true);
  assert.equal(isAcademicYearArchived(currentYear), false);

  const studentArchived = getAcademicYearPermissions({ year: archivedYear, role: 'student' });
  assert.equal(studentArchived.isArchived, true);
  assert.equal(studentArchived.isReadOnly, true);
  assert.equal(studentArchived.canEdit, false);
  assert.equal(studentArchived.canSubmitObjection, false);
  assert.equal(studentArchived.canViewDailyEvaluation, false);
  assert.deepEqual(studentArchived.allowedStudentTabs, ['grades', 'attendance']);

  const studentCurrent = getAcademicYearPermissions({ year: currentYear, role: 'student' });
  assert.equal(studentCurrent.isArchived, false);
  assert.equal(studentCurrent.canEdit, true);
  assert.equal(studentCurrent.canSubmitObjection, true);
  assert.equal(studentCurrent.canViewDailyEvaluation, true);
  assert.deepEqual(studentCurrent.allowedStudentTabs, [
    'home',
    'inquiries',
    'attendance',
    'grades',
    'schedules',
    'profile',
  ]);

  const teacherArchived = getAcademicYearPermissions({ year: archivedYear, role: 'teacher' });
  assert.equal(teacherArchived.isArchived, true);
  assert.equal(teacherArchived.isReadOnly, true);
  assert.equal(teacherArchived.canEdit, false);
  assert.equal(teacherArchived.canPublish, false);

  const teacherCurrent = getAcademicYearPermissions({ year: currentYear, role: 'teacher' });
  assert.equal(teacherCurrent.isArchived, false);
  assert.equal(teacherCurrent.isReadOnly, false);
  assert.equal(teacherCurrent.canEdit, true);

  const ownerArchived = getAcademicYearPermissions({ year: archivedYear, role: 'owner' });
  assert.equal(ownerArchived.isArchived, true);
  assert.equal(ownerArchived.canEdit, true);
});

test('resolveStudentProfileForYear isolates class & section per academic year without cross-year leak', () => {
  const session: StudentPersistentSession = {
    nationalId: '199912345678',
    studentId: 1001,
    fullName: 'علي حسن كاظم',
    classId: 2,
    className: 'الخامس العلمي',
    sectionId: 5,
    sectionName: 'أ',
    googleUid: 'uid-1',
    googleEmail: 'ali@example.com',
    loggedInAt: '2026-09-01T00:00:00.000Z',
  };

  const year1Student: Student = {
    id: 1001,
    academicYearId: 1,
    fullName: 'علي حسن كاظم',
    inquiryCode: '199912345678',
    classId: 1,
    className: 'الرابع العلمي',
    sectionId: 1,
    sectionName: 'أ',
    isActive: true,
    notes: '',
    createdAt: '',
    updatedAt: '',
  };

  const y1Profile = resolveStudentProfileForYear(session, year1Student, 1, true);
  assert.equal(y1Profile.enrolledInSelectedYear, true);
  assert.equal(y1Profile.className, 'الرابع العلمي');
  assert.equal(y1Profile.classId, 1);
  assert.equal(y1Profile.effectiveSession.className, 'الرابع العلمي');

  // When switching to Year 3 where student is not registered:
  const y3Profile = resolveStudentProfileForYear(session, null, 3, true);
  assert.equal(y3Profile.enrolledInSelectedYear, false);
  assert.equal(y3Profile.classId, 0);
  assert.equal(y3Profile.className, '');
});
