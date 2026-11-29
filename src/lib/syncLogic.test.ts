import assert from 'node:assert/strict';
import test from 'node:test';
import {
  filterPublicSyncEvents,
  formatSyncActorRoleArabic,
  formatSyncCategoryArabic,
  mergeSyncEvents,
  shouldAutoRefreshPublicInquiry,
} from './syncLogic.ts';
import type { SyncEvent } from '../types/school.ts';

function makeEvent(overrides: Partial<SyncEvent>): SyncEvent {
  return {
    id: 1,
    academicYearId: 1,
    category: 'grades',
    action: 'SAVE_GRADES',
    actorUsername: 'admin2023',
    actorName: 'مدير المدرسة',
    actorRole: 'owner',
    isPublished: false,
    classId: 5,
    examId: 1,
    subjectId: 2,
    summary: 'حفظ 12 درجة لمادة الرياضيات',
    createdAt: '2026-11-24 08:00:00',
    ...overrides,
  };
}

test('mergeSyncEvents deduplicates by id, sorts newest first, and enforces cap', () => {
  const e1 = makeEvent({ id: 10, summary: 'old' });
  const e2 = makeEvent({ id: 12, summary: 'newest' });
  const e2Updated = makeEvent({ id: 12, summary: 'newest-updated' });
  const e3 = makeEvent({ id: 11, summary: 'middle' });

  const merged = mergeSyncEvents([e1, e2], [e2Updated, e3], 2);
  assert.equal(merged.length, 2);
  assert.equal(merged[0].id, 12);
  assert.equal(merged[0].summary, 'newest-updated');
  assert.equal(merged[1].id, 11);
});

test('filterPublicSyncEvents honors all_updates, published_only, disabled, and category filter', () => {
  const events = [
    makeEvent({ id: 1, category: 'grades', isPublished: false }),
    makeEvent({ id: 2, category: 'grades', isPublished: true }),
    makeEvent({ id: 3, category: 'attendance', isPublished: false }),
    makeEvent({ id: 4, category: 'attendance', isPublished: true }),
  ];

  assert.equal(filterPublicSyncEvents(events, 'disabled').length, 0);
  assert.equal(filterPublicSyncEvents(events, 'all_updates', 'all').length, 4);
  assert.equal(filterPublicSyncEvents(events, 'all_updates', 'attendance').length, 2);
  assert.deepEqual(
    filterPublicSyncEvents(events, 'published_only', 'all').map((e) => e.id),
    [2, 4]
  );
  assert.deepEqual(
    filterPublicSyncEvents(events, 'published_only', 'grades').map((e) => e.id),
    [2]
  );
});

test('shouldAutoRefreshPublicInquiry matches active inquiry scope accurately', () => {
  assert.equal(
    shouldAutoRefreshPublicInquiry(makeEvent({ category: 'grades', isPublished: true }), {
      activeTab: 'grades',
      hasActiveReport: false,
      activeYearId: 1,
    }),
    false
  );

  // Grades inquiry refreshes on published/withdrawn grades, not on attendance
  assert.equal(
    shouldAutoRefreshPublicInquiry(makeEvent({ category: 'grades', isPublished: true }), {
      activeTab: 'grades',
      hasActiveReport: true,
      activeYearId: 1,
    }),
    true
  );
  assert.equal(
    shouldAutoRefreshPublicInquiry(makeEvent({ category: 'attendance', isPublished: true }), {
      activeTab: 'grades',
      hasActiveReport: true,
      activeYearId: 1,
    }),
    false
  );

  // Attendance inquiry refreshes on attendance updates in the same year
  assert.equal(
    shouldAutoRefreshPublicInquiry(
      makeEvent({ category: 'attendance', action: 'PUBLISH_ATTENDANCE', isPublished: true }),
      {
        activeTab: 'attendance',
        hasActiveReport: true,
        activeYearId: 1,
      }
    ),
    true
  );

  // Different year does not trigger refresh
  assert.equal(
    shouldAutoRefreshPublicInquiry(
      makeEvent({ academicYearId: 2, category: 'attendance', isPublished: true }),
      {
        activeTab: 'attendance',
        hasActiveReport: true,
        activeYearId: 1,
      }
    ),
    false
  );

  // Settings / structure updates refresh across tabs
  assert.equal(
    shouldAutoRefreshPublicInquiry(makeEvent({ category: 'settings', academicYearId: 1 }), {
      activeTab: 'attendance',
      hasActiveReport: true,
      activeYearId: 2,
    }),
    true
  );
});

test('format helpers return clean Arabic labels', () => {
  assert.equal(formatSyncCategoryArabic('grades'), 'النتائج والدرجات');
  assert.equal(formatSyncCategoryArabic('attendance'), 'الغياب والإنذارات');
  assert.equal(formatSyncActorRoleArabic('teacher'), 'مدرس مادة');
  assert.equal(formatSyncActorRoleArabic('owner'), 'مدير المدرسة');
});
