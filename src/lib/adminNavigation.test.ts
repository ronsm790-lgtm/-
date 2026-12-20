import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ADMINISTRATION_SUBSECTIONS_ORDER,
  MAIN_SECTIONS_ORDER,
  canAccessAdminSubsection,
  canAccessMainSection,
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

test('owner sees the 6 main sections starting with home and inquiries plus 7 administration subsections', () => {
  const owner = { role: 'owner' as const, permissions: fullPerms };
  const main = getVisibleMainSections(owner);
  assert.deepEqual(
    main.map((s) => s.id),
    MAIN_SECTIONS_ORDER
  );
  assert.equal(main.length, 6);
  assert.equal(main[0].id, 'home');
  assert.equal(main[1].id, 'inquiries');

  const subs = getVisibleAdminSubsections(owner);
  assert.deepEqual(
    subs.map((s) => s.id),
    ADMINISTRATION_SUBSECTIONS_ORDER
  );
  assert.equal(subs.length, 7);
  assert.equal(getDefaultMainSection(owner), 'home');
  assert.equal(getDefaultAdminSubsection(owner), 'general_settings');
});

test('attendance and inquiries remain independent while legacy communication/schedule targets resolve properly', () => {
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
    section: 'inquiries',
  });
  assert.deepEqual(resolveAdminNavigationTarget('support', owner), {
    section: 'inquiries',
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
  assert.equal(canAccessMainSection(limitedSupervisor, 'inquiries'), true);
  assert.equal(canAccessMainSection(limitedSupervisor, 'students'), false);
  assert.equal(canAccessMainSection(limitedSupervisor, 'attendance'), false);
  assert.equal(canAccessMainSection(limitedSupervisor, 'grades'), true);
  assert.equal(canAccessAdminSubsection(limitedSupervisor, 'school_structure'), false);
  assert.equal(canAccessAdminSubsection(limitedSupervisor, 'print_settings'), false);
  assert.equal(canAccessAdminSubsection(limitedSupervisor, 'teachers_staff'), false);
  assert.equal(canAccessAdminSubsection(limitedSupervisor, 'admins_permissions'), false);
  assert.equal(canAccessAdminSubsection(limitedSupervisor, 'weekly_schedules'), false);
  assert.equal(canAccessAdminSubsection(limitedSupervisor, 'general_settings'), true);

  assert.equal(resolveAdminNavigationTarget('students', limitedSupervisor), null);
  assert.equal(resolveAdminNavigationTarget('attendance', limitedSupervisor), null);
  assert.deepEqual(resolveAdminNavigationTarget('structure', limitedSupervisor), {
    section: 'administration',
    adminSub: 'general_settings',
  });
  assert.deepEqual(resolveAdminNavigationTarget('administration:print_settings', limitedSupervisor), {
    section: 'administration',
    adminSub: 'general_settings',
  });
});

test('teacher role sees home, inquiries, grades, administration and is restricted from students and staff management', () => {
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
  assert.deepEqual(mainIds, ['home', 'inquiries', 'grades', 'administration']);

  const subIds = getVisibleAdminSubsections(teacher).map((s) => s.id);
  assert.deepEqual(subIds, ['general_settings', 'weekly_schedules', 'exam_schedules']);
  assert.equal(canAccessAdminSubsection(teacher, 'print_settings'), false);

  assert.equal(resolveAdminNavigationTarget('students', teacher), null);
  assert.equal(resolveAdminNavigationTarget('attendance', teacher), null);
  assert.deepEqual(resolveAdminNavigationTarget('administration:print_settings', teacher), {
    section: 'administration',
    adminSub: 'weekly_schedules',
  });
  assert.deepEqual(resolveAdminNavigationTarget('schedules:exams', teacher), {
    section: 'administration',
    adminSub: 'exam_schedules',
  });
  assert.deepEqual(resolveAdminNavigationTarget('group_results', teacher), {
    section: 'grades',
    gradesSub: 'group_results',
  });
});
