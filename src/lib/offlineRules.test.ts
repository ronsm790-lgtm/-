import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildOutboxDedupeKey,
  classifySyncError,
  coalesceOutboxItems,
  createOperationId,
  formatOfflineSyncStatusMessage,
  formatPendingEditsArabic,
  summarizeQueueItems,
} from './offlineRules.ts';

test('createOperationId generates unique operation identifiers', () => {
  const a = createOperationId();
  const b = createOperationId();
  assert.ok(a.length >= 10);
  assert.notEqual(a, b);
});

test('classifySyncError distinguishes auth, conflict, validation, and network errors', () => {
  assert.equal(classifySyncError(401, 'Unauthorized'), 'auth');
  assert.equal(classifySyncError(403, 'Forbidden'), 'auth');
  assert.equal(classifySyncError(409, 'تعارض في البيانات'), 'conflict');
  assert.equal(classifySyncError(400, 'قيمة غير صالحة'), 'validation');
  assert.equal(classifySyncError(undefined, 'Failed to fetch'), 'network');
  assert.equal(classifySyncError(undefined, 'Failed to get document because the client is offline.'), 'network');
  assert.equal(classifySyncError(undefined, 'unavailable'), 'network');
  assert.equal(classifySyncError(503, 'Service Unavailable'), 'network');
});

test('summarizeQueueItems counts pending, conflict, and failed mutations accurately', () => {
  const summary = summarizeQueueItems([
    { status: 'pending' },
    { status: 'syncing' },
    { status: 'conflict' },
    { status: 'failed' },
    { status: 'conflict' },
  ]);
  assert.deepEqual(summary, {
    total: 5,
    pending: 2,
    conflict: 2,
    failed: 1,
  });
});

test('formatPendingEditsArabic handles Arabic singular, dual, plural, and 11+ forms', () => {
  assert.equal(formatPendingEditsArabic(1), 'تعديل واحد');
  assert.equal(formatPendingEditsArabic(2), 'تعديلين');
  assert.equal(formatPendingEditsArabic(3), '3 تعديلات');
  assert.equal(formatPendingEditsArabic(10), '10 تعديلات');
  assert.equal(formatPendingEditsArabic(15), '15 تعديل');
});

test('formatOfflineSyncStatusMessage renders exact Arabic status messages for each Local-First phase', () => {
  assert.equal(
    formatOfflineSyncStatusMessage({
      isOnline: false,
      pendingCount: 0,
      syncPhase: 'idle',
      firstOfflineEmpty: true,
    }),
    'وضع عدم الاتصال - بانتظار أول اتصال بالإنترنت لمزامنة البيانات'
  );
  assert.equal(
    formatOfflineSyncStatusMessage({
      isOnline: false,
      pendingCount: 3,
      syncPhase: 'idle',
      firstOfflineEmpty: false,
    }),
    'وضع عدم الاتصال - 3 تعديلات بانتظار المزامنة'
  );
  assert.equal(
    formatOfflineSyncStatusMessage({
      isOnline: true,
      pendingCount: 0,
      syncPhase: 'synced',
    }),
    'تمت المزامنة'
  );
  assert.equal(
    formatOfflineSyncStatusMessage({
      isOnline: true,
      pendingCount: 0,
      syncPhase: 'idle',
    }),
    null
  );
});

test('buildOutboxDedupeKey and coalesceOutboxItems keep only newest pending edit per scope', () => {
  const keyA = buildOutboxDedupeKey(
    'POST',
    '/api/admin/grades/bulk',
    JSON.stringify({ yearId: 1, classId: 2, sectionId: 3, subjectId: 4, examId: 5 })
  );
  const keyB = buildOutboxDedupeKey(
    'POST',
    '/api/admin/grades/bulk',
    JSON.stringify({ yearId: 1, classId: 2, sectionId: 3, subjectId: 4, examId: 6 })
  );
  assert.ok(keyA);
  assert.notEqual(keyA, keyB);

  const { kept, supersededIds } = coalesceOutboxItems([
    { id: 1, dedupeKey: keyA, status: 'pending', createdAt: 100 },
    { id: 2, dedupeKey: keyA, status: 'pending', createdAt: 200 },
    { id: 3, dedupeKey: keyA, status: 'conflict', createdAt: 50 },
    { id: 4, dedupeKey: keyB, status: 'pending', createdAt: 150 },
  ]);
  assert.deepEqual(supersededIds, [1]);
  assert.deepEqual(kept.map((item) => item.id), [2, 3, 4]);
});
