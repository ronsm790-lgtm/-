import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ADMINISTRATION_SUBSECTIONS_ORDER,
  MAIN_SECTIONS_ORDER,
  canAccessAdminSubsection,
  canAccessMainSection,
  canDeleteTeacherAccount,
  getDefaultAdminSubsection,
  getDefaultMainSection,
  getVisibleAdminSubsections,
  getVisibleMainSections,
  resolveAdminNavigationTarget,
} from './adminNavigation.ts';
import type { AdminPermissions } from '../types/school.ts';

const fullPerms: AdminPermissions = {
  manageStudents: true,
  manageStructure: true,
  manageGrades: true,
  publishGrades: true,
  manageImportExport: true,
  manageAnnouncements: true,
  manageSettings: true,
  manageNotes: true,
  manageSchedules: true,
};

test('owner sees the 5 main sections starting with home plus 8 administration subsections', () => {
  const owner = { role: 'owner' as const, permissions: fullPerms };
  const main = getVisibleMainSections(owner);
  assert.deepEqual(
    main.map((s) => s.id),
    MAIN_SECTIONS_ORDER.filter((id) => id !== 'schedules')
  );
  assert.equal(main.length, 5);
  assert.equal(main[0].id, 'home');
  assert.equal(main[1].id, 'attendance');
  assert.equal(canAccessMainSection(owner, 'schedules'), false);

  const subs = getVisibleAdminSubsections(owner);
  assert.deepEqual(
    subs.map((s) => s.id),
    ADMINISTRATION_SUBSECTIONS_ORDER
  );
  assert.equal(subs.length, 8);
  assert.equal(subs.some((s) => s.id === 'operations_log'), true);
  assert.equal(subs.some((s) => s.id === 'account_requests'), true);
  assert.equal(subs[subs.length - 1].id, 'account_requests');
  assert.equal(subs.some((s) => (s.id as string) === 'print_settings'), false);
  assert.equal(getDefaultMainSection(owner), 'home');
  assert.equal(getDefaultAdminSubsection(owner), 'general_settings');
});

test('attendance remains independent while inquiry and communication/schedule targets resolve properly', () => {
  const owner = { role: 'owner' as const, permissions: fullPerms };

  assert.deepEqual(resolveAdminNavigationTarget('home', owner), {
    section: 'home',
  });
  assert.deepEqual(resolveAdminNavigationTarget('communication', owner), {
    section: 'home',
  });
  assert.deepEqual(resolveAdminNavigationTarget('announcements', owner), {
    section: 'home',
  });
  assert.deepEqual(resolveAdminNavigationTarget('inquiries', owner), {
    section: 'home',
    homeSub: 'communication',
  });
  assert.deepEqual(resolveAdminNavigationTarget('support', owner), {
    section: 'home',
    homeSub: 'communication',
  });
  assert.deepEqual(resolveAdminNavigationTarget('attendance', owner), {
    section: 'attendance',
  });
  assert.deepEqual(resolveAdminNavigationTarget('schedules:weekly', owner), {
    section: 'administration',
    adminSub: 'weekly_schedules',
  });
  assert.deepEqual(resolveAdminNavigationTarget('schedules:exams', owner), {
    section: 'administration',
    adminSub: 'exam_schedules',
  });
  assert.deepEqual(resolveAdminNavigationTarget('settings:assignments', owner), {
    section: 'administration',
    adminSub: 'teachers_staff',
  });
  assert.deepEqual(resolveAdminNavigationTarget('structure', owner), {
    section: 'administration',
    adminSub: 'school_structure',
  });
  assert.deepEqual(resolveAdminNavigationTarget('overview', owner), {
    section: 'administration',
    adminSub: 'operations_log',
  });
  assert.deepEqual(resolveAdminNavigationTarget('operations_log', owner), {
    section: 'administration',
    adminSub: 'operations_log',
  });
  assert.equal(resolveAdminNavigationTarget('print_settings', owner), null);
  assert.equal(resolveAdminNavigationTarget('students:voice', owner), null);
  assert.equal(resolveAdminNavigationTarget('grades:voice', owner), null);
  assert.deepEqual(resolveAdminNavigationTarget('exam_seating', owner), {
    section: 'administration',
    adminSub: 'exam_schedules',
  });
  assert.deepEqual(resolveAdminNavigationTarget('students:requests', owner), {
    section: 'administration',
    adminSub: 'account_requests',
  });
  assert.deepEqual(resolveAdminNavigationTarget('account_requests', owner), {
    section: 'administration',
    adminSub: 'account_requests',
  });
});

test('supervisor RBAC permissions control access to main sections and administration subsections', () => {
  const limitedSupervisor = {
    role: 'supervisor' as const,
    permissions: {
      manageStudents: false,
      manageStructure: false,
      manageGrades: true,
      publishGrades: false,
      manageImportExport: true,
      manageAnnouncements: false,
      manageSettings: false,
      manageNotes: false,
      manageSchedules: false,
    },
  };

  assert.equal(canAccessMainSection(limitedSupervisor, 'home'), true);
  assert.equal(canAccessMainSection(limitedSupervisor, 'students'), false);
  assert.equal(canAccessMainSection(limitedSupervisor, 'attendance'), false);
  assert.equal(canAccessMainSection(limitedSupervisor, 'grades'), true);
  assert.equal(canAccessAdminSubsection(limitedSupervisor, 'school_structure'), false);
  assert.equal(canAccessAdminSubsection(limitedSupervisor, 'operations_log'), false);
  assert.equal(canAccessAdminSubsection(limitedSupervisor, 'teachers_staff'), true);
  assert.equal(canAccessAdminSubsection(limitedSupervisor, 'admins_permissions'), false);
  assert.equal(canAccessAdminSubsection(limitedSupervisor, 'weekly_schedules'), false);
  assert.equal(canAccessAdminSubsection(limitedSupervisor, 'account_requests'), false);
  assert.equal(canAccessAdminSubsection(limitedSupervisor, 'general_settings'), true);

  assert.equal(resolveAdminNavigationTarget('students', limitedSupervisor), null);
  assert.equal(resolveAdminNavigationTarget('attendance', limitedSupervisor), null);
  assert.deepEqual(resolveAdminNavigationTarget('structure', limitedSupervisor), {
    section: 'administration',
    adminSub: 'general_settings',
  });
  assert.deepEqual(resolveAdminNavigationTarget('administration:operations_log', limitedSupervisor), {
    section: 'administration',
    adminSub: 'general_settings',
  });
  assert.equal(resolveAdminNavigationTarget('administration:print_settings', limitedSupervisor), null);
});

test('teacher role sees home, grades, schedules, administration and is restricted from students and staff management', () => {
  const teacher = {
    role: 'teacher' as const,
    permissions: {
      manageStudents: false,
      manageStructure: false,
      manageGrades: true,
      publishGrades: false,
      manageImportExport: true,
      manageAnnouncements: false,
      manageSettings: false,
      manageNotes: false,
      manageSchedules: false,
    },
  };

  const mainIds = getVisibleMainSections(teacher).map((s) => s.id);
  assert.deepEqual(mainIds, ['home', 'grades', 'schedules', 'administration']);

  const subIds = getVisibleAdminSubsections(teacher).map((s) => s.id);
  assert.deepEqual(subIds, ['general_settings']);
  assert.equal(canAccessAdminSubsection(teacher, 'operations_log'), false);
  assert.equal(canAccessAdminSubsection(teacher, 'weekly_schedules'), false);
  assert.equal(canAccessAdminSubsection(teacher, 'exam_schedules'), false);
  assert.equal(canAccessAdminSubsection(teacher, 'account_requests'), false);

  assert.equal(resolveAdminNavigationTarget('students', teacher), null);
  assert.equal(resolveAdminNavigationTarget('attendance', teacher), null);
  assert.deepEqual(resolveAdminNavigationTarget('administration:operations_log', teacher), {
    section: 'administration',
    adminSub: 'general_settings',
  });
  assert.equal(resolveAdminNavigationTarget('administration:print_settings', teacher), null);
  assert.deepEqual(resolveAdminNavigationTarget('schedules', teacher), {
    section: 'schedules',
  });
  assert.deepEqual(resolveAdminNavigationTarget('schedules:weekly', teacher), {
    section: 'schedules',
  });
  assert.deepEqual(resolveAdminNavigationTarget('schedules:exams', teacher), {
    section: 'schedules',
  });
  assert.deepEqual(resolveAdminNavigationTarget('exam_seating', teacher), {
    section: 'schedules',
  });
  assert.deepEqual(resolveAdminNavigationTarget('group_results', teacher), {
    section: 'grades',
    gradesSub: 'group_results',
  });
});

test('owner and all supervisors can access teachers_staff and delete any teacher while teachers cannot', () => {
  const owner = { role: 'owner' as const, permissions: fullPerms };
  assert.equal(canDeleteTeacherAccount(owner), true);

  const supMinimal = {
    role: 'supervisor' as const,
    permissions: {
      manageStudents: false,
      manageStructure: false,
      manageGrades: false,
      publishGrades: false,
      manageImportExport: false,
      manageAnnouncements: false,
      manageSettings: false,
      manageNotes: false,
      manageSchedules: false,
    },
  };
  assert.equal(canDeleteTeacherAccount(supMinimal), true);
  assert.equal(canAccessAdminSubsection(supMinimal, 'teachers_staff'), true);
  assert.equal(canAccessAdminSubsection(supMinimal, 'admins_permissions'), false);

  const supLegacySettings = {
    role: 'supervisor' as const,
    permissions: {
      manageStudents: false,
      manageStructure: false,
      manageGrades: false,
      publishGrades: false,
      manageImportExport: false,
      manageAnnouncements: false,
      manageSettings: true,
      manageNotes: false,
      manageSchedules: false,
    },
  };
  assert.equal(canDeleteTeacherAccount(supLegacySettings), true);

  const teacher = {
    role: 'teacher' as const,
    permissions: { ...fullPerms },
  };
  assert.equal(canDeleteTeacherAccount(teacher), false);
});

