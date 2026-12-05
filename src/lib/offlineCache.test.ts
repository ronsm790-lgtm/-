import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAdminSnapshotCacheKey,
  buildAttendanceDailyCacheKey,
  buildBootstrapCacheKey,
  buildGradesSheetCacheKey,
  buildStudentAttendanceCacheKey,
  buildStudentResultsCacheKey,
  OFFLINE_CACHE_VERSION,
  parseOfflineEnvelope,
  serializeOfflineEnvelope,
} from './offlineCache.ts';

test('offlineCache serializes and parses versioned envelopes safely', () => {
  const payload = { schoolName: 'إعدادية المنتظر للبنين', count: 42 };
  const raw = serializeOfflineEnvelope(payload, '2026-12-01T10:00:00.000Z');
  const parsed = parseOfflineEnvelope<typeof payload>(raw);

  assert.ok(parsed);
  assert.equal(parsed.v, OFFLINE_CACHE_VERSION);
  assert.equal(parsed.savedAt, '2026-12-01T10:00:00.000Z');
  assert.deepEqual(parsed.data, payload);

  assert.equal(parseOfflineEnvelope(null), null);
  assert.equal(parseOfflineEnvelope('{invalid json'), null);
  assert.equal(parseOfflineEnvelope(JSON.stringify({ v: 999, data: {} })), null);
});

test('offlineCache constructs deterministic cache keys per student, year, class, subject, and date', () => {
  assert.equal(
    buildBootstrapCacheKey(2),
    'almuntadhar_offline_cache_v1:bootstrap:2'
  );
  assert.equal(
    buildAdminSnapshotCacheKey(null),
    'almuntadhar_offline_cache_v1:admin_snapshot:current'
  );
  assert.equal(
    buildStudentResultsCacheKey('12345678', 1, 'all'),
    'almuntadhar_offline_cache_v1:student_results:12345678:1:all'
  );
  assert.equal(
    buildStudentAttendanceCacheKey('12345678', 1),
    'almuntadhar_offline_cache_v1:student_attendance:12345678:1'
  );
  assert.equal(
    buildGradesSheetCacheKey({ yearId: 1, classId: 3, sectionId: 'all', subjectId: 5, examId: 2 }),
    'almuntadhar_offline_cache_v1:grades_sheet:1:3:all:5:2'
  );
  assert.equal(
    buildAttendanceDailyCacheKey({ yearId: 1, date: '2026-12-01', classId: 2, sectionId: 4 }),
    'almuntadhar_offline_cache_v1:att_daily:1:2026-12-01:2:4'
  );
});
