import type { AuditLog } from '../types/school.ts';

export type AuditOperationCategory =
  | 'add'
  | 'edit'
  | 'entry'
  | 'delete'
  | 'publish'
  | 'export'
  | 'other';

export const AUDIT_CATEGORY_META: Record<
  AuditOperationCategory,
  { label: string; badgeClass: string }
> = {
  add: {
    label: 'إضافة',
    badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800/70',
  },
  edit: {
    label: 'تعديل',
    badgeClass: 'bg-sky-50 text-sky-900 border-sky-200 dark:bg-sky-950/50 dark:text-sky-300 dark:border-sky-800/70',
  },
  entry: {
    label: 'إدخال',
    badgeClass: 'bg-indigo-50 text-indigo-800 border-indigo-200 dark:bg-indigo-950/50 dark:text-indigo-300 dark:border-indigo-800/70',
  },
  delete: {
    label: 'حذف',
    badgeClass: 'bg-rose-50 text-rose-800 border-rose-200 dark:bg-rose-950/50 dark:text-rose-300 dark:border-rose-800/70',
  },
  publish: {
    label: 'نشر',
    badgeClass: 'bg-amber-50 text-amber-900 border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800/70',
  },
  export: {
    label: 'تصدير',
    badgeClass: 'bg-violet-50 text-violet-800 border-violet-200 dark:bg-violet-950/50 dark:text-violet-300 dark:border-violet-800/70',
  },
  other: {
    label: 'عملية',
    badgeClass: 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
  },
};

export function classifyAuditOperation(action: string, summary = ''): AuditOperationCategory {
  const hay = `${action} ${summary}`.toLowerCase();
  if (/delete|remove|trash|purge|unlink|حذف|مسح|إزالة|فك/.test(hay)) return 'delete';
  if (/export|download|print|تصدير|تحميل|طباعة/.test(hay)) return 'export';
  if (/publish|unpublish|approve|نشر|اعتماد|سحب/.test(hay)) return 'publish';
  if (/import|batch|grade|attendance|entry|score|استيراد|رصد|إدخال|درجات|غياب/.test(hay)) return 'entry';
  if (/create|add|new|إضافة|إنشاء|رفع/.test(hay)) return 'add';
  if (/update|edit|change|save|set|تعديل|تحديث|تغيير|حفظ|تعيين/.test(hay)) return 'edit';
  return 'other';
}

export function formatAuditRoleArabic(role?: string): string {
  switch (role) {
    case 'owner':
      return 'المدير';
    case 'supervisor':
      return 'المعاون';
    case 'teacher':
      return 'المدرس';
    case 'student':
      return 'الطالب';
    case 'system':
      return 'النظام';
    default:
      return role || 'إداري';
  }
}

export function formatAuditEntityArabic(entityType?: string): string {
  const key = (entityType || '').toLowerCase();
  const map: Record<string, string> = {
    student: 'سجل طالب',
    students: 'الطلبة',
    grade: 'درجة',
    grades: 'الدرجات',
    attendance: 'الغيابات',
    announcement: 'تبليغ / منشور',
    announcements: 'التبليغات',
    settings: 'إعدادات المدرسة',
    print_settings: 'إعدادات الطباعة',
    structure: 'الهيكل الدراسي',
    academic_year: 'العام الدراسي',
    class: 'صف دراسي',
    section: 'شعبة دراسية',
    subject: 'مادة دراسية',
    exam: 'امتحان',
    teacher: 'مدرس',
    admin: 'مستخدم إداري',
    supervisor: 'معاون',
    objection: 'اعتراض',
    schedule: 'جدول',
    backup: 'نسخة احتياطية',
    report: 'كشف / تقرير',
  };
  return map[key] || (entityType ? entityType : 'النظام');
}

export function formatAuditDateParts(isoString?: string): {
  dayName: string;
  dateText: string;
  timeText: string;
  dateKey: string;
} {
  if (!isoString) {
    return { dayName: '—', dateText: '—', timeText: '—', dateKey: '' };
  }
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) {
    return { dayName: '—', dateText: isoString.slice(0, 10), timeText: isoString.slice(11, 16) || '—', dateKey: isoString.slice(0, 10) };
  }
  const dayName = d.toLocaleDateString('ar-IQ', { weekday: 'long' });
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  const hour12 = d.getHours() % 12 || 12;
  const period = d.getHours() >= 12 ? 'م' : 'ص';
  return {
    dayName,
    dateText: `${yyyy}-${mm}-${dd}`,
    timeText: `${hour12}:${mi}:${ss} ${period}`,
    dateKey: `${yyyy}-${mm}-${dd}`,
  };
}

export function formatAuditActionTitleArabic(action: string): string {
  const clean = (action || '').trim();
  const map: Record<string, string> = {
    create_student: 'إضافة طالب',
    student_created: 'إضافة طالب',
    update_student: 'تعديل بيانات طالب',
    student_updated: 'تعديل بيانات طالب',
    student_status_updated: 'تغيير حالة طالب',
    delete_student: 'حذف طالب',
    student_deleted: 'حذف طالب',
    import_students: 'استيراد طلبة',
    students_imported: 'استيراد طلبة',
    student_google_unlinked: 'فك ربط حساب Google',
    google_unlinked: 'فك ربط حساب Google',
    save_grades: 'إدخال وحفظ درجات',
    grades_saved: 'إدخال وحفظ درجات',
    publish_grades: 'نشر درجات',
    grades_published: 'نشر درجات',
    unpublish_grades: 'سحب نشر درجات',
    grades_unpublished: 'سحب نشر درجات',
    import_grades: 'استيراد درجات',
    grades_imported: 'استيراد درجات',
    save_attendance: 'رصد غيابات',
    attendance_saved: 'رصد غيابات',
    publish_attendance: 'نشر غيابات',
    attendance_published: 'نشر غيابات',
    update_settings: 'تعديل الإعدادات',
    settings_updated: 'تعديل الإعدادات',
    update_print_settings: 'تعديل إعدادات الطباعة',
    print_settings_updated: 'تعديل إعدادات الطباعة',
    export_report: 'تصدير كشف/تقرير',
    report_exported: 'تصدير كشف/تقرير',
    create_announcement: 'نشر تبليغ',
    announcement_created: 'نشر تبليغ',
    update_announcement: 'تعديل تبليغ',
    announcement_updated: 'تعديل تبليغ',
    delete_announcement: 'حذف تبليغ',
    announcement_deleted: 'حذف تبليغ',
    academic_year_created: 'إضافة عام دراسي',
    academic_year_updated: 'تعديل عام دراسي',
    academic_year_deleted: 'حذف عام دراسي',
    academic_year_set_current: 'تعيين العام الدراسي الحالي',
    user_created: 'إضافة مستخدم',
    user_updated: 'تعديل مستخدم',
    user_deleted: 'حذف مستخدم',
    teacher_created: 'إضافة مدرس',
    teacher_updated: 'تعديل مدرس',
    teacher_deleted: 'حذف مدرس',
    backup_created: 'إنشاء نسخة احتياطية',
    backup_restored: 'استعادة نسخة احتياطية',
  };
  if (map[clean]) return map[clean];
  if (!clean) return 'عملية إدارية';
  if (/^[a-z0-9_:-]+$/i.test(clean)) {
    const cat = classifyAuditOperation(clean);
    return AUDIT_CATEGORY_META[cat].label;
  }
  return clean;
}

export function filterAuditLogs<T extends AuditLog>(
  logs: T[],
  filters: {
    query?: string;
    category?: AuditOperationCategory | 'all';
    role?: string;
    dateKey?: string;
  }
): T[] {
  const q = (filters.query || '').trim().toLowerCase();
  const cat = filters.category || 'all';
  const role = filters.role || 'all';
  const dateKey = (filters.dateKey || '').trim();

  return logs.filter((log) => {
    const logCat = log.operationType || classifyAuditOperation(log.action, log.summary);
    if (cat !== 'all' && logCat !== cat) return false;
    if (role !== 'all' && (log.actorRole || '') !== role) return false;
    if (dateKey) {
      const parts = formatAuditDateParts(log.createdAt);
      if (parts.dateKey !== dateKey) return false;
    }
    if (q) {
      const hay = [
        log.actorName,
        log.actorUsername,
        formatAuditRoleArabic(log.actorRole),
        log.action,
        formatAuditActionTitleArabic(log.action),
        log.summary,
        log.entityType,
        formatAuditEntityArabic(log.entityType),
        log.entityId,
        log.targetLabel,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

export const ALLOWED_OPERATIONS_LOG_ROLES = ['owner', 'supervisor', 'teacher'] as const;
export const ALLOWED_OPERATIONS_LOG_TYPES = ['add', 'entry', 'edit', 'delete'] as const;

export type StrictOperationType = (typeof ALLOWED_OPERATIONS_LOG_TYPES)[number];

const STRICT_ROLE_SET = new Set<string>(ALLOWED_OPERATIONS_LOG_ROLES);
const STRICT_TYPE_SET = new Set<string>(ALLOWED_OPERATIONS_LOG_TYPES);

export function resolveStrictOperationCategory(log: Pick<AuditLog, 'operationType' | 'action' | 'summary'>): StrictOperationType | null {
  const candidate = log.operationType || classifyAuditOperation(log.action, log.summary);
  if (STRICT_TYPE_SET.has(candidate)) {
    return candidate as StrictOperationType;
  }
  return null;
}

export function isStrictOperationsLogEntry(log: Pick<AuditLog, 'actorRole' | 'operationType' | 'action' | 'summary'>): boolean {
  if (!STRICT_ROLE_SET.has(log.actorRole || '')) return false;
  return resolveStrictOperationCategory(log) !== null;
}

export function filterStrictOperationsLogs<T extends AuditLog>(
  logs: T[],
  filters: {
    query?: string;
    category?: StrictOperationType | 'all';
    role?: (typeof ALLOWED_OPERATIONS_LOG_ROLES)[number] | 'all';
    dateKey?: string;
  } = {}
): T[] {
  const strictLogs = logs.filter((log) => isStrictOperationsLogEntry(log));
  return filterAuditLogs(strictLogs, {
    query: filters.query,
    category: filters.category || 'all',
    role: filters.role || 'all',
    dateKey: filters.dateKey,
  });
}

