import type { AdminPermissions, AdminUser } from '../types/school.ts';

export type MainAdminSectionKey =
  | 'home'
  | 'inquiries'
  | 'attendance'
  | 'grades'
  | 'students'
  | 'administration';

export type AdministrationSubSectionKey =
  | 'general_settings'
  | 'print_settings'
  | 'school_structure'
  | 'teachers_staff'
  | 'admins_permissions'
  | 'weekly_schedules'
  | 'exam_schedules';

export type StudentsSubSectionKey = 'list' | 'voice' | 'requests';
export type GradesSubSectionKey =
  | 'control'
  | 'grades'
  | 'daily_evaluation'
  | 'voice'
  | 'group_results'
  | 'exam_seating'
  | 'objections';

export interface MainSectionMeta {
  id: MainAdminSectionKey;
  label: string;
  shortLabel: string;
  description: string;
}

export interface AdminSubsectionMeta {
  id: AdministrationSubSectionKey;
  label: string;
  shortLabel: string;
  description: string;
}

export const MAIN_SECTIONS_ORDER: MainAdminSectionKey[] = [
  'home',
  'inquiries',
  'attendance',
  'grades',
  'students',
  'administration',
];

export const MAIN_SECTION_META: Record<MainAdminSectionKey, MainSectionMeta> = {
  home: {
    id: 'home',
    label: 'الصفحة الرئيسية',
    shortLabel: 'الرئيسية',
    description: 'المنشورات والتبليغات المدرسية الموجهة مع النشر والمرفقات',
  },
  inquiries: {
    id: 'inquiries',
    label: 'الاستفسارات',
    shortLabel: 'الاستفسارات',
    description: 'الرسائل والاستفسارات الخاصة مع الطلبة والرد عليها',
  },
  administration: {
    id: 'administration',
    label: 'الإدارة',
    shortLabel: 'الإدارة',
    description: 'الإعدادات العامة، الهيكل الدراسي، الكادر، الصلاحيات، والجداول',
  },
  students: {
    id: 'students',
    label: 'الطلبة',
    shortLabel: 'الطلبة',
    description: 'سجلات الطلبة، الإدخال الصوتي، وطلبات تغيير الحسابات',
  },
  grades: {
    id: 'grades',
    label: 'الدرجات والتحصيل الدراسي',
    shortLabel: 'الدرجات',
    description: 'الكنترول، رصد الدرجات اليدوي والصوتي، قوائم النتائج، والاعتراضات',
  },
  attendance: {
    id: 'attendance',
    label: 'الغيابات والحضور',
    shortLabel: 'الغيابات',
    description: 'متابعة الحضور اليومي (6 دروس)، الإدخال المباشر، والإنذارات',
  },
};

export const ADMINISTRATION_SUBSECTIONS_ORDER: AdministrationSubSectionKey[] = [
  'general_settings',
  'print_settings',
  'school_structure',
  'teachers_staff',
  'admins_permissions',
  'weekly_schedules',
  'exam_schedules',
];

export const ADMINISTRATION_SUBSECTION_META: Record<
  AdministrationSubSectionKey,
  AdminSubsectionMeta
> = {
  general_settings: {
    id: 'general_settings',
    label: 'الإعدادات العامة',
    shortLabel: 'الإعدادات العامة',
    description: 'هوية المدرسة، الشعار، النسخ الاحتياطي، وحساب الدخول',
  },
  print_settings: {
    id: 'print_settings',
    label: 'إعدادات الطباعة والخطوط',
    shortLabel: 'إعدادات الطباعة',
    description: 'التحكم الموحد بنوع الخط وأحجام النصوص والأرقام لجميع أوراق A4',
  },
  school_structure: {
    id: 'school_structure',
    label: 'الهيكل الدراسي',
    shortLabel: 'الهيكل الدراسي',
    description: 'الأعوام الدراسية، الصفوف، الشعب، المواد، والامتحانات',
  },
  teachers_staff: {
    id: 'teachers_staff',
    label: 'المدرسون والكادر',
    shortLabel: 'المدرسون والكادر',
    description: 'إضافة وتعديل المدرسين وإسنادات المواد والصفوف والشعب والصلاحيات',
  },
  admins_permissions: {
    id: 'admins_permissions',
    label: 'المعاونون والصلاحيات',
    shortLabel: 'المعاونون والصلاحيات',
    description: 'إدارة حسابات المعاونين والمشرفين وتحديد الصلاحيات الإدارية',
  },
  weekly_schedules: {
    id: 'weekly_schedules',
    label: 'الجداول الأسبوعية',
    shortLabel: 'الجداول الأسبوعية',
    description: 'إعداد ونشر جداول الحصص الأسبوعية لجميع الصفوف والشعب',
  },
  exam_schedules: {
    id: 'exam_schedules',
    label: 'جداول الامتحانات',
    shortLabel: 'جداول الامتحانات',
    description: 'جداول الامتحانات الشهرية ونصف السنة والنهائية والدورين',
  },
};

function hasPerm(admin: Pick<AdminUser, 'role' | 'permissions'>, key: keyof AdminPermissions): boolean {
  if (admin.role === 'owner') return true;
  return Boolean(admin.permissions?.[key]);
}

function canSupervisorManageSchedules(admin: Pick<AdminUser, 'role' | 'permissions'>): boolean {
  if (admin.role === 'owner') return true;
  if (admin.role === 'teacher') return true; // Teachers always view their own scoped schedule
  // Preserve access for legacy supervisor records where manageSchedules was undefined
  return admin.permissions?.manageSchedules !== false;
}

export function canAccessAdminSubsection(
  admin: Pick<AdminUser, 'role' | 'permissions'>,
  sub: AdministrationSubSectionKey
): boolean {
  if (admin.role === 'owner') return true;

  if (admin.role === 'teacher') {
    return sub === 'weekly_schedules' || sub === 'exam_schedules' || sub === 'general_settings';
  }

  // Supervisor RBAC checks
  switch (sub) {
    case 'general_settings':
      // Always accessible for own password/avatar; school-wide edits inside check manageSettings
      return true;
    case 'print_settings':
      return hasPerm(admin, 'manageSettings');
    case 'school_structure':
      return hasPerm(admin, 'manageStructure');
    case 'teachers_staff':
    case 'admins_permissions':
      return hasPerm(admin, 'manageSettings');
    case 'weekly_schedules':
    case 'exam_schedules':
      return canSupervisorManageSchedules(admin);
    default:
      return false;
  }
}

export function getVisibleAdminSubsections(
  admin: Pick<AdminUser, 'role' | 'permissions'>
): AdminSubsectionMeta[] {
  return ADMINISTRATION_SUBSECTIONS_ORDER.filter((id) =>
    canAccessAdminSubsection(admin, id)
  ).map((id) => ADMINISTRATION_SUBSECTION_META[id]);
}

export function canAccessMainSection(
  admin: Pick<AdminUser, 'role' | 'permissions'>,
  section: MainAdminSectionKey
): boolean {
  if (admin.role === 'owner') return true;

  if (admin.role === 'teacher') {
    if (section === 'students' || section === 'attendance') return false;
    if (section === 'grades') {
      return (
        hasPerm(admin, 'manageGrades') ||
        hasPerm(admin, 'publishGrades') ||
        hasPerm(admin, 'manageImportExport')
      );
    }
    return section === 'home' || section === 'inquiries' || section === 'administration';
  }

  // Supervisor RBAC
  switch (section) {
    case 'home':
    case 'inquiries':
      return true;
    case 'administration':
      return getVisibleAdminSubsections(admin).length > 0;
    case 'students':
      return hasPerm(admin, 'manageStudents');
    case 'attendance':
      return hasPerm(admin, 'manageStudents');
    case 'grades':
      return (
        hasPerm(admin, 'manageGrades') ||
        hasPerm(admin, 'publishGrades') ||
        hasPerm(admin, 'manageImportExport') ||
        hasPerm(admin, 'manageStructure')
      );
    default:
      return false;
  }
}

export function getVisibleMainSections(
  admin: Pick<AdminUser, 'role' | 'permissions'>
): MainSectionMeta[] {
  return MAIN_SECTIONS_ORDER.filter((id) => canAccessMainSection(admin, id)).map(
    (id) => MAIN_SECTION_META[id]
  );
}

export function getDefaultMainSection(
  admin: Pick<AdminUser, 'role' | 'permissions'>
): MainAdminSectionKey {
  const visible = getVisibleMainSections(admin);
  return visible[0]?.id ?? 'home';
}

export function getDefaultAdminSubsection(
  admin: Pick<AdminUser, 'role' | 'permissions'>
): AdministrationSubSectionKey {
  const visible = getVisibleAdminSubsections(admin);
  if (admin.role === 'teacher') {
    if (visible.some((s) => s.id === 'weekly_schedules')) return 'weekly_schedules';
  }
  return visible[0]?.id ?? 'general_settings';
}

export interface ResolvedAdminDestination {
  section: MainAdminSectionKey;
  adminSub?: AdministrationSubSectionKey;
  studentsSub?: StudentsSubSectionKey;
  gradesSub?: GradesSubSectionKey;
  showOverviewSummary?: boolean;
}

/**
 * Resolves any internal, overview shortcut, or notification navigation target
 * cleanly into the 6-section + 6-administration-subsection navigation structure,
 * while strictly enforcing RBAC permissions.
 */
export function resolveAdminNavigationTarget(
  target: string,
  admin: Pick<AdminUser, 'role' | 'permissions'>
): ResolvedAdminDestination | null {
  const trySection = (dest: ResolvedAdminDestination): ResolvedAdminDestination | null => {
    if (!canAccessMainSection(admin, dest.section)) return null;
    if (dest.section === 'administration' && dest.adminSub) {
      if (!canAccessAdminSubsection(admin, dest.adminSub)) {
        return {
          section: 'administration',
          adminSub: getDefaultAdminSubsection(admin),
        };
      }
    }
    return dest;
  };

  switch (target) {
    case 'home':
    case 'communication':
    case 'channels':
    case 'communications':
    case 'communications:channels':
    case 'notifications':
    case 'announcements':
    case 'communications:broadcasts':
    case 'private_channels':
    case 'communications:private_channels':
      return trySection({ section: 'home' });

    case 'inquiries':
    case 'support':
    case 'communications:inquiries':
      return trySection({ section: 'inquiries' });

    case 'administration':
      return trySection({
        section: 'administration',
        adminSub: getDefaultAdminSubsection(admin),
      });
    case 'overview':
    case 'administration:overview':
      return trySection({
        section: 'administration',
        adminSub: getDefaultAdminSubsection(admin),
        showOverviewSummary: true,
      });
    case 'settings':
    case 'administration:general_settings':
      return trySection({ section: 'administration', adminSub: 'general_settings' });
    case 'print_settings':
    case 'administration:print_settings':
      return trySection({ section: 'administration', adminSub: 'print_settings' });
    case 'structure':
    case 'structure:structure':
    case 'administration:school_structure':
      return trySection({ section: 'administration', adminSub: 'school_structure' });
    case 'structure:teachers':
    case 'teachers':
    case 'settings:assignments':
    case 'administration:teachers_staff':
      return trySection({ section: 'administration', adminSub: 'teachers_staff' });
    case 'administration:admins_permissions':
    case 'supervisors':
      return trySection({ section: 'administration', adminSub: 'admins_permissions' });
    case 'schedules':
    case 'schedules:weekly':
    case 'administration:weekly_schedules':
      return trySection({ section: 'administration', adminSub: 'weekly_schedules' });
    case 'schedules:exams':
    case 'administration:exam_schedules':
      return trySection({ section: 'administration', adminSub: 'exam_schedules' });

    case 'students':
    case 'students:list':
      return trySection({ section: 'students', studentsSub: 'list' });
    case 'students:voice':
      return trySection({ section: 'students', studentsSub: 'voice' });
    case 'students:requests':
    case 'account_requests':
      return trySection({ section: 'students', studentsSub: 'requests' });

    case 'attendance':
      return trySection({ section: 'attendance' });

    case 'grades':
    case 'grades:grades':
    case 'grades_hub':
      return trySection({ section: 'grades', gradesSub: 'grades' });
    case 'daily_evaluation':
    case 'grades:daily_evaluation':
      return trySection({ section: 'grades', gradesSub: 'daily_evaluation' });
    case 'grades:voice':
      return trySection({ section: 'grades', gradesSub: 'voice' });
    case 'control':
    case 'grades:control':
      return trySection({
        section: 'grades',
        gradesSub: admin.role === 'teacher' ? 'grades' : 'control',
      });
    case 'group_results':
    case 'grades:group_results':
      return trySection({
        section: 'grades',
        gradesSub: 'group_results',
      });
    case 'exam_seating':
    case 'schedules:seating':
    case 'grades:exam_seating':
      return trySection({
        section: 'grades',
        gradesSub: admin.role === 'teacher' ? 'grades' : 'exam_seating',
      });
    case 'objections':
    case 'grades:objections':
      return trySection({
        section: 'grades',
        gradesSub: admin.role === 'teacher' ? 'grades' : 'objections',
      });

    default:
      return null;
  }
}
