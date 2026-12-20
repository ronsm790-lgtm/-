import assert from 'node:assert/strict';
import test from 'node:test';
import {
  advanceSyncCursor,
  buildAnnouncementScopeTargetKeys,
  collectDeletedIdsSince,
  computeSafeDeltaQueryCursor,
  filterAnnouncementsForRoleScope,
  isPersistentSessionValid,
  isStudentRecordInScope,
  mergeDeltaRecords,
  normalizePersistentStudentSession,
  pruneOldTombstones,
  resolveNextSyncCursor,
  shouldSyncSection,
} from './smartSyncEngine.ts';
import type { Announcement } from '../types/school.ts';

function makeAnnouncement(overrides: Partial<Announcement>): Announcement {
  return {
    id: 1,
    title: 'تعميم مدرسي',
    body: 'محتوى التعميم',
    publishDate: '2026-12-01',
    status: 'published',
    audienceMode: 'all',
    audienceTargetKeys: ['all'],
    createdBy: 'admin',
    createdAt: '2026-12-01T08:00:00.000Z',
    ...overrides,
  };
}

test('shouldSyncSection skips Firestore reads when local cache matches or exceeds remote lastUpdated', () => {
  assert.equal(
    shouldSyncSection({
      remoteUpdatedAt: '2026-12-08T10:00:00.000Z',
      localCursor: '2026-12-08T10:00:00.000Z',
      hasLocalData: true,
    }),
    false
  );

  assert.equal(
    shouldSyncSection({
      remoteUpdatedAt: '2026-12-08T10:00:00.000Z',
      localCursor: '2026-12-08T10:05:00.000Z',
      hasLocalData: true,
    }),
    false
  );

  assert.equal(
    shouldSyncSection({
      remoteUpdatedAt: '2026-12-08T10:00:01.000Z',
      localCursor: '2026-12-08T10:00:00.000Z',
      hasLocalData: true,
    }),
    true
  );

  // If local cache is empty, must always sync
  assert.equal(
    shouldSyncSection({
      remoteUpdatedAt: '2026-12-08T10:00:00.000Z',
      localCursor: '2026-12-08T10:00:00.000Z',
      hasLocalData: false,
    }),
    true
  );
});

test('mergeDeltaRecords merges updates, inserts new records, removes deleted tombstones, and enforces zero caps', () => {
  const localItems = Array.from({ length: 450 }, (_, idx) => ({
    id: `rec_${idx + 1}`,
    val: idx + 1,
  }));

  const deltaItems = [
    { id: 'rec_2', val: 999 },
    { id: 'rec_451', val: 451 },
  ];

  const deletedIds = collectDeletedIdsSince(
    [
      { id: 'rec_3', deletedAt: '2026-12-08T10:05:00.000Z' },
      { id: 'rec_4', deletedAt: '2026-12-08T09:00:00.000Z' },
    ],
    '2026-12-08T10:00:00.000Z'
  );

  assert.deepEqual(Array.from(deletedIds), ['rec_3']);

  const merged = mergeDeltaRecords({
    localItems,
    deltaItems,
    deletedIds,
    getId: (item) => item.id,
  });

  // 450 - 1 deleted (rec_3) + 1 new (rec_451) = 450 (no artificial cap at 50/200/300)
  assert.equal(merged.length, 450);
  assert.equal(merged.find((i) => i.id === 'rec_2')?.val, 999);
  assert.equal(merged.find((i) => i.id === 'rec_3'), undefined);
  assert.equal(merged.find((i) => i.id === 'rec_451')?.val, 451);
});

test('advanceSyncCursor produces strictly monotonic ISO timestamps', () => {
  const t1 = '2026-12-08T12:00:00.000Z';
  const t2 = advanceSyncCursor(t1, t1);
  assert.ok(t2 > t1);
  const t3 = advanceSyncCursor(t2, '2026-12-08T11:00:00.000Z');
  assert.ok(t3 > t2);
});

test('pruneOldTombstones drops entries older than retention window cleanly', () => {
  const pruned = pruneOldTombstones(
    [
      { id: 'old', deletedAt: '2025-01-01T00:00:00.000Z' },
      { id: 'recent', deletedAt: '2026-12-01T00:00:00.000Z' },
    ],
    '2026-12-08T00:00:00.000Z',
    90
  );
  assert.deepEqual(pruned.map((p) => p.id), ['recent']);
});

test('filterAnnouncementsForRoleScope strictly isolates student & parent posts', () => {
  const posts: Announcement[] = [
    makeAnnouncement({ id: 1, audienceMode: 'all', audienceTargetKeys: ['all'] }),
    makeAnnouncement({
      id: 2,
      audienceMode: 'class',
      audienceTargetKeys: ['class:3'],
    }),
    makeAnnouncement({
      id: 3,
      audienceMode: 'section',
      audienceTargetKeys: ['section:3:2'],
    }),
    makeAnnouncement({
      id: 4,
      audienceMode: 'custom',
      audienceTargetKeys: ['student:11223344'],
    }),
    makeAnnouncement({
      id: 5,
      audienceMode: 'custom',
      audienceTargetKeys: ['student:99887766'],
    }),
    makeAnnouncement({
      id: 6,
      status: 'draft',
      audienceMode: 'all',
      audienceTargetKeys: ['all'],
    }),
  ];

  const targetKeys = buildAnnouncementScopeTargetKeys({
    studentNationalId: '11223344',
    classId: 3,
    sectionId: 1,
  });
  assert.deepEqual(targetKeys, ['all', 'class:3', 'section:3:1', 'student:11223344']);

  const studentVisible = filterAnnouncementsForRoleScope(posts, {
    role: 'student',
    student: { inquiryCode: '11223344', classId: 3, sectionId: 1 },
  });
  assert.deepEqual(
    studentVisible.map((p) => p.id),
    [1, 2, 4]
  );

  const guestVisible = filterAnnouncementsForRoleScope(posts, { role: 'guest' });
  assert.deepEqual(
    guestVisible.map((p) => p.id),
    [1]
  );

  const adminVisible = filterAnnouncementsForRoleScope(posts, { role: 'admin' });
  assert.equal(adminVisible.length, 6);
});

test('isStudentRecordInScope prevents cross-student leaks', () => {
  assert.equal(isStudentRecordInScope('123456', '123456'), true);
  assert.equal(isStudentRecordInScope('123456', '999999'), false);
  assert.equal(isStudentRecordInScope('', '123456'), false);
});

test('isPersistentSessionValid keeps sessions permanently valid until explicit manual logout', () => {
  assert.equal(isPersistentSessionValid({ username: 'admin2023', isActive: true }), true);
  assert.equal(isPersistentSessionValid({ nationalId: '100200300', isActive: true }), true);
  assert.equal(
    isPersistentSessionValid({ username: 'admin2023', isActive: true, loggedOut: true }),
    false
  );
  assert.equal(isPersistentSessionValid({ username: 'admin2023', isActive: false }), false);
  assert.equal(isPersistentSessionValid(null), false);
});

test('normalizePersistentStudentSession rejects dummy placeholder names and invalid class/section', () => {
  assert.equal(
    normalizePersistentStudentSession({
      nationalId: '123456',
      fullName: 'طالب',
      classId: 3,
      sectionId: 1,
    }),
    null
  );
  assert.equal(
    normalizePersistentStudentSession({
      nationalId: '123456',
      fullName: 'طالب جديد',
      classId: 3,
      sectionId: 1,
    }),
    null
  );
  assert.equal(
    normalizePersistentStudentSession({
      nationalId: '123456',
      fullName: 'أحمد علي',
      classId: 0,
      sectionId: 1,
    }),
    null
  );
  const valid = normalizePersistentStudentSession({
    nationalId: '123456',
    fullName: 'أحمد علي',
    classId: 3,
    sectionId: 1,
  });
  assert.equal(valid?.fullName, 'أحمد علي');
});

test('computeSafeDeltaQueryCursor rewinds safely and resolveNextSyncCursor advances to newest document or remote timestamp', () => {
  assert.equal(computeSafeDeltaQueryCursor(''), '');
  assert.equal(computeSafeDeltaQueryCursor(null), '');
  assert.equal(computeSafeDeltaQueryCursor('invalid-date'), '');

  const cursor = '2026-12-12T10:00:00.000Z';
  const rewound = computeSafeDeltaQueryCursor(cursor, 10_000);
  assert.equal(rewound, '2026-12-12T09:59:50.000Z');

  // Chooses newest timestamp across fetched docs and remoteUpdatedAt
  assert.equal(
    resolveNextSyncCursor(
      ['2026-12-12T10:01:00.000Z', '2026-12-12T10:03:00.000Z'],
      '2026-12-12T10:02:00.000Z'
    ),
    '2026-12-12T10:03:00.000Z'
  );
  assert.equal(
    resolveNextSyncCursor(['2026-12-12T10:01:00.000Z'], '2026-12-12T10:05:00.000Z'),
    '2026-12-12T10:05:00.000Z'
  );
});

test('filterAnnouncementsForRoleScope preserves student posts matched via audienceTargets or omitted status', () => {
  const posts: Announcement[] = [
    makeAnnouncement({
      id: 10,
      status: undefined as unknown as Announcement['status'],
      audienceMode: 'section',
      audienceTargetKeys: [],
      audienceTargets: [{ classId: 3, className: 'السادس العلمي', sectionId: 2, sectionName: 'ب' }],
    }),
    makeAnnouncement({
      id: 11,
      audienceMode: 'section',
      audienceTargetKeys: [],
      audienceTargets: [{ classId: 3, className: 'السادس العلمي', sectionId: 1, sectionName: 'أ' }],
    }),
  ];

  const visible = filterAnnouncementsForRoleScope(posts, {
    role: 'student',
    student: { inquiryCode: '11223344', classId: 3, sectionId: 2 },
  });
  assert.deepEqual(visible.map((p) => p.id), [10]);
});

