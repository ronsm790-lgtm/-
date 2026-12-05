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
