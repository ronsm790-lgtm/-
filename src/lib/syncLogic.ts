import type {
  AdminRole,
  PublicSyncMode,
  SyncEvent,
  SyncEventCategory,
} from '../types/school.ts';

export function mergeSyncEvents(
  existing: SyncEvent[],
  incoming: SyncEvent[],
  maxItems = 50
): SyncEvent[] {
  const byId = new Map<number, SyncEvent>();
  for (const item of existing) {
    if (item && Number.isFinite(item.id)) {
      byId.set(item.id, item);
    }
  }
  for (const item of incoming) {
    if (item && Number.isFinite(item.id)) {
      byId.set(item.id, item);
    }
  }
  const sorted = Array.from(byId.values()).sort((a, b) => b.id - a.id);
  return Number.isFinite(maxItems) ? sorted.slice(0, Math.max(1, maxItems)) : sorted;
}

export function filterPublicSyncEvents(
  events: SyncEvent[],
  mode: PublicSyncMode,
  categoryFilter: SyncEventCategory | 'all' = 'all'
): SyncEvent[] {
  if (mode === 'disabled') {
    return [];
  }
  return events.filter((ev) => {
    if (mode === 'published_only' && !ev.isPublished) {
      return false;
    }
    if (categoryFilter !== 'all' && ev.category !== categoryFilter) {
      return false;
    }
    return true;
  });
}

export function shouldAutoRefreshPublicInquiry(
  event: Pick<
    SyncEvent,
    'academicYearId' | 'category' | 'action' | 'isPublished' | 'examId'
  >,
  ctx: {
    activeTab: 'grades' | 'attendance';
    hasActiveReport: boolean;
    activeYearId: number | null;
  }
): boolean {
  if (!ctx.hasActiveReport) {
    return false;
  }

  if (
    event.category !== 'settings' &&
    event.category !== 'announcements' &&
    ctx.activeYearId !== null &&
    event.academicYearId !== ctx.activeYearId
  ) {
    return false;
  }

  if (event.category === 'settings' || event.category === 'structure') {
    return true;
  }

  if (ctx.activeTab === 'grades') {
    if (event.category === 'students') return true;
    if (event.category !== 'grades') return false;
    if (event.isPublished) return true;
    // Also refresh when grades/objections are withdrawn, saved (reverted from published), or resolved
    const act = event.action.toUpperCase();
    return (
      act.includes('STATUS') ||
      act.includes('PUBLISH') ||
      act.includes('WITHDRAW') ||
      act.includes('SAVE_GRADES') ||
      act.includes('RESOLVE_OBJECTION') ||
      act.includes('CALCULATE')
    );
  }

  if (ctx.activeTab === 'attendance') {
    if (event.category === 'students') return true;
    if (event.category !== 'attendance') return false;
    if (event.isPublished) return true;
    const act = event.action.toUpperCase();
    return (
      act.includes('PUBLISH') ||
      act.includes('UNPUBLISH') ||
      act.includes('CONFIG') ||
      act.includes('SAVE_')
    );
  }

  return false;
}

export function formatSyncCategoryArabic(category: SyncEventCategory): string {
  switch (category) {
    case 'grades':
      return 'النتائج والدرجات';
    case 'attendance':
      return 'الغياب والإنذارات';
    case 'students':
      return 'سجل الطلبة';
    case 'structure':
      return 'الهيكل الدراسي';
    case 'announcements':
      return 'الإعلانات والروابط';
    case 'settings':
      return 'إعدادات المدرسة';
    default:
      return 'تحديث عام';
  }
}

export function formatSyncActorRoleArabic(role: AdminRole | 'public'): string {
  switch (role) {
    case 'owner':
      return 'مدير المدرسة';
    case 'supervisor':
      return 'مشرف إداري';
    case 'teacher':
      return 'مدرس مادة';
    case 'public':
      return 'طالب / ولي أمر';
    default:
      return 'مستخدم';
  }
}

export function formatSyncTimestampArabic(isoOrSqliteDate: string): string {
  const raw = String(isoOrSqliteDate || '').trim();
  if (!raw) return '';
  const normalized = raw.includes('T') ? raw : raw.replace(' ', 'T') + 'Z';
  const date = new Date(normalized);
  if (Number.isNaN(date.getTime())) {
    return raw;
  }
  try {
    return new Intl.DateTimeFormat('ar-IQ', {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(date);
  } catch {
    return raw;
  }
}
