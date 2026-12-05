import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifySyncError,
  createOperationId,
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
