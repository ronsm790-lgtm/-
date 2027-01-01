export type OfflineItemStatus = 'pending' | 'syncing' | 'conflict' | 'failed';

export type OfflineErrorKind = 'auth' | 'conflict' | 'validation' | 'network';

export interface OfflineQueueCounts {
  total: number;
  pending: number;
  conflict: number;
  failed: number;
}

export function createOperationId(): string {
  if (typeof globalThis !== 'undefined' && globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return `op_${Date.now()}_${Math.random().toString(36).slice(2, 11)}`;
}

export function classifySyncError(statusCode?: number, message?: string): OfflineErrorKind {
  if (statusCode === 401 || statusCode === 403) return 'auth';
  if (statusCode === 409) return 'conflict';
  if (statusCode && statusCode >= 400 && statusCode < 500) return 'validation';

  const msg = String(message || '').toLowerCase();
  if (
    msg.includes('401') ||
    msg.includes('403') ||
    msg.includes('غير مصرح') ||
    msg.includes('تسجيل الدخول')
  ) {
    return 'auth';
  }
  if (msg.includes('409') || msg.includes('تعارض') || msg.includes('مسبقاً') || msg.includes('conflict')) {
    return 'conflict';
  }
  if (
    msg === 'offline' ||
    msg.includes('failed to fetch') ||
    msg.includes('networkerror') ||
    msg.includes('load failed') ||
    msg.includes('network') ||
    msg.includes('unavailable') ||
    msg.includes('client is offline') ||
    msg.includes('timeout')
  ) {
    return 'network';
  }
  if (statusCode && statusCode >= 500) {
    return 'network';
  }
  return 'validation';
}

export function summarizeQueueItems(
  items: Array<{ status?: OfflineItemStatus }>
): OfflineQueueCounts {
  let pending = 0;
  let conflict = 0;
  let failed = 0;
  for (const item of items) {
    const st = item.status || 'pending';
    if (st === 'conflict') conflict += 1;
    else if (st === 'failed') failed += 1;
    else pending += 1;
  }
  return {
    total: items.length,
    pending,
    conflict,
    failed,
  };
}

export type SyncPhase = 'idle' | 'syncing' | 'synced' | 'error';

export function formatPendingEditsArabic(count: number): string {
  const n = Math.max(0, Math.floor(Number(count) || 0));
  if (n === 1) return 'تعديل واحد';
  if (n === 2) return 'تعديلين';
  if (n >= 3 && n <= 10) return `${n} تعديلات`;
  return `${n} تعديل`;
}

export function formatOfflineSyncStatusMessage(params: {
  isOnline: boolean;
  pendingCount: number;
  syncPhase: SyncPhase;
  firstOfflineEmpty?: boolean;
  justReconnected?: boolean;
}): string | null {
  const pending = Math.max(0, Math.floor(Number(params.pendingCount) || 0));
  if (!params.isOnline) {
    if (pending > 0) {
      return `وضع عدم الاتصال - ${formatPendingEditsArabic(pending)} بانتظار المزامنة`;
    }
    if (params.firstOfflineEmpty) {
      return 'وضع عدم الاتصال - بانتظار أول اتصال بالإنترنت لمزامنة البيانات';
    }
    return 'وضع عدم الاتصال - عرض البيانات المحفوظة محلياً';
  }
  if (params.syncPhase === 'syncing' || pending > 0) {
    if (pending > 0) {
      return `جاري مزامنة ${formatPendingEditsArabic(pending)}...`;
    }
    return 'جاري المزامنة...';
  }
  if (params.syncPhase === 'error') {
    return 'تعذرت المزامنة مؤقتاً - التعديلات محفوظة محلياً';
  }
  if (params.syncPhase === 'synced' || params.justReconnected) {
    return 'تمت المزامنة';
  }
  return null;
}

export function buildOutboxDedupeKey(method: string, url: string, body?: string): string | undefined {
  const upperMethod = String(method || '').toUpperCase();
  const cleanUrl = String(url || '').trim();
  if (!cleanUrl) return undefined;
  if (upperMethod !== 'POST' && upperMethod !== 'PUT') return undefined;

  // Coalesce repeated offline saves targeting the exact same grade/attendance/eval scope
  if (
    cleanUrl.includes('/grades') ||
    cleanUrl.includes('/attendance') ||
    cleanUrl.includes('/daily-evaluation')
  ) {
    try {
      const parsed = JSON.parse(body || '{}') as Record<string, unknown>;
      const scopeParts = [
        upperMethod,
        cleanUrl,
        String(parsed.yearId ?? parsed.academicYearId ?? ''),
        String(parsed.classId ?? ''),
        String(parsed.sectionId ?? ''),
        String(parsed.subjectId ?? ''),
        String(parsed.examId ?? ''),
        String(parsed.date ?? parsed.attendanceDate ?? ''),
      ];
      return `scope:${scopeParts.join(':')}`;
    } catch {
      return `scope:${upperMethod}:${cleanUrl}`;
    }
  }
  return undefined;
}

export function coalesceOutboxItems<
  T extends {
    id?: number;
    dedupeKey?: string;
    status?: OfflineItemStatus;
    createdAt?: number;
    updatedAt?: number;
  },
>(items: T[]): { kept: T[]; supersededIds: number[] } {
  const latestByKey = new Map<string, T>();
  const supersededIds: number[] = [];

  const isPendingLike = (item: T) => {
    const st = item.status || 'pending';
    return st === 'pending' || st === 'syncing';
  };

  for (const item of items) {
    if (!item.dedupeKey || !isPendingLike(item)) continue;
    const prev = latestByKey.get(item.dedupeKey);
    if (!prev) {
      latestByKey.set(item.dedupeKey, item);
      continue;
    }
    const prevTs = Number(prev.updatedAt ?? prev.createdAt ?? 0);
    const currTs = Number(item.updatedAt ?? item.createdAt ?? 0);
    const takeCurrent = currTs >= prevTs;
    const drop = takeCurrent ? prev : item;
    if (typeof drop.id === 'number') {
      supersededIds.push(drop.id);
    }
    if (takeCurrent) {
      latestByKey.set(item.dedupeKey, item);
    }
  }

  const droppedSet = new Set(supersededIds);
  const kept = items.filter((item) => typeof item.id !== 'number' || !droppedSet.has(item.id));
  return { kept, supersededIds };
}

