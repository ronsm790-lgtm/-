import type { AdminPermissions, AdminUser } from '../types/school.ts';

export type MainAdminSectionKey =
  | 'home'
  | 'attendance'
  | 'grades'
  | 'students'
  | 'schedules'
  | 'administration';

export type AdministrationSubSectionKey =
  | 'general_settings'
  | 'school_structure'
  | 'teachers_staff'
  | 'admins_permissions'
  | 'weekly_schedules'
  | 'exam_schedules'
  | 'operations_log'
  | 'account_requests';

export type StudentsSubSectionKey = 'list' | 'requests';
export type GradesSubSectionKey =
  | 'control'
  | 'grades'
  | 'daily_evaluation'
  | 'monthly_calc'
  | 'group_results'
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
  'attendance',
  'grades',
  'students',
  'schedules',
  'administration',
];

export const MAIN_SECTION_META: Record<MainAdminSectionKey, MainSectionMeta> = {
  home: {
    id: 'home',
    label: 'الصفحة الرئيسية',
    shortLabel: 'الرئيسية',
    description: 'المنشورات والتبليغات المدرسية الموجهة وقسم التواصل والاستفسارات',
  },
  administration: {
    id: 'administration',
    label: 'الإدارة',
    shortLabel: 'الإدارة',
    description: 'الإعدادات العامة، الهيكل الدراسي، الكادر، الصلاحيات، الجداول، وطلبات الحسابات',
  },
  students: {
    id: 'students',
    label: 'الطلبة',
    shortLabel: 'الطلبة',
    description: 'سجلات الطلبة، الهويات، والملفات الأكاديمية حسب الصف والشعبة',
  },
  grades: {
    id: 'grades',
    label: 'الدرجات والتحصيل الدراسي',
    shortLabel: 'الدرجات',
    description: 'الكنترول، رصد الدرجات اليدوي وExcel، قوائم النتائج، والاعتراضات',
  },
  schedules: {
    id: 'schedules',
    label: 'الجداول',
    shortLabel: 'الجداول',
    description: 'الجدول الأسبوعي وجداول الامتحانات للصفوف والشعب المسندة إليك',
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
  'school_structure',
  'teachers_staff',
  'admins_permissions',
  'weekly_schedules',
  'exam_schedules',
  'operations_log',
  'account_requests',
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
  operations_log: {
    id: 'operations_log',
    label: 'سجل العمليات',
    shortLabel: 'سجل العمليات',
    description: 'سجل عمليات الإضافة والإدخال والتعديل والحذف للمدير والمعاونين والأساتذة بالتوقيت الدقيق',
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
  account_requests: {
    id: 'account_requests',
    label: 'طلبات تغيير الحسابات',
    shortLabel: 'طلبات تغيير الحسابات',
    description: 'مراجعة والموافقة على طلبات تغيير حساب Google للطلبة والكادر',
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

export function canDeleteTeacherAccount(
  admin: Pick<AdminUser, 'role' | 'permissions'>
): boolean {
  return admin.role === 'owner' || admin.role === 'supervisor';
}

export function canAccessAdminSubsection(
  admin: Pick<AdminUser, 'role' | 'permissions'>,
  sub: AdministrationSubSectionKey
): boolean {
  if (admin.role === 'owner') return true;

  if (admin.role === 'teacher') {
    return sub === 'general_settings';
  }

  // Supervisor RBAC checks
  switch (sub) {
    case 'general_settings':
      // Always accessible for own password/avatar; school-wide edits inside check manageSettings
      return true;
    case 'school_structure':
      return hasPerm(admin, 'manageStructure');
    case 'teachers_staff':
      return canDeleteTeacherAccount(admin);
    case 'admins_permissions':
    case 'operations_log':
      return hasPerm(admin, 'manageSettings');
    case 'weekly_schedules':
    case 'exam_schedules':
      return canSupervisorManageSchedules(admin);
    case 'account_requests':
      return hasPerm(admin, 'manageStudents');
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
  if (admin.role === 'owner') {
    return section !== 'schedules';
  }

  if (admin.role === 'teacher') {
    if (section === 'students' || section === 'attendance') return false;
    if (section === 'grades') {
      return (
        hasPerm(admin, 'manageGrades') ||
        hasPerm(admin, 'publishGrades') ||
        hasPerm(admin, 'manageImportExport')
      );
    }
    return section === 'home' || section === 'schedules' || section === 'administration';
  }

  // Supervisor RBAC
  switch (section) {
    case 'home':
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
  return visible[0]?.id ?? 'general_settings';
}

export type HomeSubSectionKey = 'feed' | 'communication';

export interface ResolvedAdminDestination {
  section: MainAdminSectionKey;
  homeSub?: HomeSubSectionKey;
  adminSub?: AdministrationSubSectionKey;
  studentsSub?: StudentsSubSectionKey;
  gradesSub?: GradesSubSectionKey;
}

/**
 * Resolves any internal, overview shortcut, or notification navigation target
 * cleanly into the 5-section + 7-administration-subsection navigation structure,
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
      return trySection({ section: 'home', homeSub: 'communication' });

    case 'administration':
      return trySection({
        section: 'administration',
        adminSub: getDefaultAdminSubsection(admin),
      });
    case 'overview':
    case 'administration:overview':
    case 'operations_log':
    case 'administration:operations_log':
      return trySection({
        section: 'administration',
        adminSub: 'operations_log',
      });
    case 'settings':
    case 'administration:general_settings':
      return trySection({ section: 'administration', adminSub: 'general_settings' });
    case 'print_settings':
    case 'administration:print_settings':
      return null;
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
      if (admin.role === 'teacher') {
        return trySection({ section: 'schedules' });
      }
      return trySection({ section: 'administration', adminSub: 'weekly_schedules' });
    case 'schedules:exams':
    case 'administration:exam_schedules':
      if (admin.role === 'teacher') {
        return trySection({ section: 'schedules' });
      }
      return trySection({ section: 'administration', adminSub: 'exam_schedules' });

    case 'students':
    case 'students:list':
      return trySection({ section: 'students', studentsSub: 'list' });
    case 'students:requests':
    case 'account_requests':
    case 'administration:account_requests':
      return trySection({ section: 'administration', adminSub: 'account_requests' });

    case 'attendance':
      return trySection({ section: 'attendance' });

    case 'grades':
    case 'grades:grades':
    case 'grades_hub':
      return trySection({ section: 'grades', gradesSub: 'grades' });
    case 'daily_evaluation':
    case 'grades:daily_evaluation':
      return trySection({ section: 'grades', gradesSub: 'daily_evaluation' });
    case 'monthly_calc':
    case 'grades:monthly_calc':
      return trySection({
        section: 'grades',
        gradesSub: admin.role === 'teacher' ? 'monthly_calc' : 'grades',
      });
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
      if (admin.role === 'teacher') {
        return trySection({ section: 'schedules' });
      }
      return trySection({ section: 'administration', adminSub: 'exam_schedules' });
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
