import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildDirtyGradeBatchPayload,
  buildLocalDraftKey,
  clearLocalDraftKey,
  computeCommittedGradeCounts,
  diffModifiedAdminGradeRows,
  diffModifiedDailyAttendanceRows,
  diffModifiedDailyEvalEntries,
  diffModifiedDirectAttendanceRows,
  diffModifiedExemptRows,
  diffModifiedQualRows,
  flushLocalDraftSnapshot,
  formatPendingEditsBannerText,
  mergeStoredDraftMaps,
  readLocalDraftMap,
  resolvePendingDraftGuidance,
  writeLocalDraftBatch,
  writeLocalDraftEntry,
} from './silentLocalDrafts.ts';

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(k: string) {
      return store.has(k) ? store.get(k)! : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(k: string) {
      store.delete(k);
    },
    setItem(k: string, v: string) {
      store.set(k, String(v));
    },
  };
}

test('buildLocalDraftKey generates unique deterministic keys with kind, scope, and owner', () => {
  const gradesKey = buildLocalDraftKey({
    kind: 'admin_grades',
    owner: 'Director1',
    yearId: 2,
    classId: 4,
    sectionId: 11,
    subjectId: 7,
    examId: 9,
  });
  const attDailyKey = buildLocalDraftKey({
    kind: 'attendance_daily',
    owner: 'SupervisorA',
    yearId: 2,
    classId: 4,
    sectionId: 11,
    extra: '2026-10-14',
  });

  assert.equal(gradesKey, 'almuntadhar_local_draft_v1:admin_grades:director1:2:4:11:7:9');
  assert.equal(
    attDailyKey,
    'almuntadhar_local_draft_v1:attendance_daily:supervisora:2:4:11:na:na:2026-10-14'
  );
  assert.notEqual(gradesKey, attDailyKey);
});

test('localStorage fallback write, batch update, timestamp merge, and clear work accurately', () => {
  const storage = createMemoryStorage();
  const key = buildLocalDraftKey({
    kind: 'teacher_grades',
    owner: 't_ali',
    yearId: 1,
    classId: 3,
    sectionId: 2,
    subjectId: 5,
    examId: 1,
  });

  writeLocalDraftEntry(key, 101, { score: '88' }, storage, 1000);
  writeLocalDraftBatch(key, { '102': { score: '95' }, '103': { score: '77' } }, storage, 1200);

  const lsMap = readLocalDraftMap<{ score: string }>(key, storage);
  assert.equal(Object.keys(lsMap).length, 3);
  assert.equal(lsMap['101'].updatedAt, 1000);
  assert.equal(lsMap['102'].value.score, '95');

  // Newer IndexedDB record overrides older localStorage record, while older IDB loses
  const idbSimulated = {
    '101': { value: { score: '91' }, updatedAt: 1500 },
    '102': { value: { score: '60' }, updatedAt: 900 },
    '104': { value: { score: '82' }, updatedAt: 1600 },
  };
  const merged = mergeStoredDraftMaps(lsMap, idbSimulated);
  assert.equal(merged['101'].value.score, '91');
  assert.equal(merged['102'].value.score, '95');
  assert.equal(merged['104'].value.score, '82');

  flushLocalDraftSnapshot(key, { '101': { score: '99' } }, storage, 2000);
  const flushed = readLocalDraftMap<{ score: string }>(key, storage);
  assert.equal(Object.keys(flushed).length, 1);
  assert.equal(flushed['101'].value.score, '99');

  clearLocalDraftKey(key, storage);
  assert.deepEqual(readLocalDraftMap(key, storage), {});
});

test('formatPendingEditsBannerText renders exact Arabic count strings including 14', () => {
  assert.equal(formatPendingEditsBannerText(0), '');
  assert.equal(formatPendingEditsBannerText(1), 'لديك تعديل واحد غير محفوظ');
  assert.equal(formatPendingEditsBannerText(2), 'لديك تعديلان غير محفوظان');
  assert.equal(formatPendingEditsBannerText(5), 'لديك 5 تعديلات غير محفوظة');
  assert.equal(formatPendingEditsBannerText(14), 'لديك 14 تعديلاً غير محفوظ');
});

test('diffModifiedAdminGradeRows emits ONLY genuinely modified rows and ignores reverted values', () => {
  const snapshot = {
    1: { score: '85', status: 'draft', notes: '' },
    2: { score: '90', status: 'published', notes: 'ممتاز' },
    3: { score: '', status: 'draft', notes: '' },
  };
  const currentRows = [
    { studentId: 1, score: '85', status: 'draft', notes: '  ' }, // unchanged
    { studentId: 2, score: '92', status: 'published', notes: 'ممتاز' }, // changed score
    { studentId: 3, score: '', status: 'draft', notes: '' }, // unchanged empty
    { studentId: 4, score: '70', status: 'draft', notes: '' }, // new un-snapshotted score
  ];
  const diff = diffModifiedAdminGradeRows(currentRows, snapshot);
  assert.deepEqual(
    diff.map((d) => d.studentId),
    [2, 4]
  );
});

test('diffModifiedDailyAttendanceRows and diffModifiedDirectAttendanceRows detect only altered students', () => {
  const dailySnap = {
    1: {
      notes: '',
      lessons: [
        { lessonNumber: 1, status: 'present', reason: '' },
        { lessonNumber: 2, status: 'present', reason: '' },
      ],
    },
    2: {
      notes: 'تأخر',
      lessons: [
        { lessonNumber: 1, status: 'absent', reason: 'مرضي' },
        { lessonNumber: 2, status: 'present', reason: '' },
      ],
    },
  };
  const dailyCurr = [
    {
      studentId: 1,
      notes: '',
      lessons: [
        { lessonNumber: 1, status: 'present', reason: '' },
        { lessonNumber: 2, status: 'present', reason: '' },
      ],
    },
    {
      studentId: 2,
      notes: 'تأخر',
      lessons: [
        { lessonNumber: 1, status: 'absent', reason: 'بدون عذر' },
        { lessonNumber: 2, status: 'present', reason: '' },
      ],
    },
  ];
  assert.deepEqual(
    diffModifiedDailyAttendanceRows(dailyCurr, dailySnap).map((r) => r.studentId),
    [2]
  );

  const directSnap = {
    10: { studentId: 10, fullAbsentDays: 2, absentLessons: 1, leaveDays: 0, notes: '' },
    11: { studentId: 11, fullAbsentDays: 0, absentLessons: 0, leaveDays: 0, notes: '' },
  };
  const directCurr = [
    { studentId: 10, fullAbsentDays: 2, absentLessons: 1, leaveDays: 0, notes: '' },
    { studentId: 11, fullAbsentDays: 1, absentLessons: 0, leaveDays: 0, notes: 'إجازة' },
  ];
  assert.deepEqual(
    diffModifiedDirectAttendanceRows(directCurr, directSnap).map((r) => r.studentId),
    [11]
  );
});

test('diffModifiedDailyEvalEntries, diffModifiedQualRows, and diffModifiedExemptRows isolate modified items', () => {
  const evalSnap = {
    '1001': {
      studentNationalId: '1001',
      prepRatings: { p1: 'good' },
      generalRatings: { g1: 'vgood' },
      teacherNote: 'جيد',
      noteVisibleToStudent: true,
    },
    '1002': {
      studentNationalId: '1002',
      prepRatings: { p1: 'weak' },
      generalRatings: { g1: 'good' },
      teacherNote: '',
      noteVisibleToStudent: true,
    },
  };
  const evalCurr = [
    {
      studentNationalId: '1001',
      prepRatings: { p1: 'good' },
      generalRatings: { g1: 'vgood' },
      teacherNote: 'جيد جداً',
      noteVisibleToStudent: true,
    },
    {
      studentNationalId: '1002',
      prepRatings: { p1: 'weak' },
      generalRatings: { g1: 'good' },
      teacherNote: '',
      noteVisibleToStudent: true,
    },
  ];
  assert.deepEqual(
    diffModifiedDailyEvalEntries(evalCurr, evalSnap).map((e) => e.studentNationalId),
    ['1001']
  );

  const qualSnap = {
    1: { studentId: 1, overallDecision: 'qualified', overallNotes: '', subjectDecisions: { 10: 'qualified' } },
  };
  assert.deepEqual(
    diffModifiedQualRows(
      [
        { studentId: 1, overallDecision: 'qualified', overallNotes: '', subjectDecisions: { 10: 'qualified' } },
        { studentId: 2, overallDecision: 'not_qualified', overallNotes: '', subjectDecisions: { 10: 'not_qualified' } },
      ],
      qualSnap
    ).map((r) => r.studentId),
    [2]
  );

  const exSnap = {
    1: {
      studentId: 1,
      overallDecision: null,
      subjectDecisions: { 10: 'exempt' },
      subjectTypes: { 10: 'individual' },
    },
  };
  assert.deepEqual(
    diffModifiedExemptRows(
      [
        {
          studentId: 1,
          overallDecision: null,
          subjectDecisions: { 10: 'exempt' },
          subjectTypes: { 10: 'individual' },
        },
        {
          studentId: 1,
          overallDecision: null,
          subjectDecisions: { 10: 'not_exempt' },
          subjectTypes: { 10: 'individual' },
        },
      ],
      exSnap
    ).length,
    1
  );
});

test('resolvePendingDraftGuidance produces clear button-free Arabic instructions for grades and attendance', () => {
  const gradesPub = resolvePendingDraftGuidance({ domain: 'grades', canPublish: true });
  assert.match(gradesPub, /حفظ الدرجات/);
  assert.match(gradesPub, /نشر للطلبة/);

  const gradesNoPub = resolvePendingDraftGuidance({ domain: 'grades', canPublish: false });
  assert.match(gradesNoPub, /حفظ الدرجات/);
  assert.doesNotMatch(gradesNoPub, /نشر للطلبة/);

  const attPub = resolvePendingDraftGuidance({
    domain: 'attendance',
    canPublish: true,
    restoredFromStorage: true,
  });
  assert.match(attPub, /استعادة/);
  assert.match(attPub, /حفظ الغيابات/);
  assert.match(attPub, /نشر للطلبة/);
});

test('computeCommittedGradeCounts counts saved-only in saved and published in BOTH saved and published', () => {
  const counts = computeCommittedGradeCounts([
    { score: '88', status: 'draft' },       // saved only
    { score: 95, status: 'ready' },         // saved only
    { score: '72', status: 'published' },   // BOTH saved AND published
    { score: '', status: 'draft' },         // empty -> ignored
    { score: null, status: 'published' },   // null -> ignored
    { score: '50', status: 'withdrawn' },   // withdrawn -> ignored
  ]);
  assert.deepEqual(counts, { saved: 3, published: 1 });
});

test('buildDirtyGradeBatchPayload emits ONLY genuinely modified valid rows and never auto-publishes', () => {
  const snap = {
    1: { score: '80', status: 'draft', notes: '' },
    2: { score: '90', status: 'published', notes: 'ممتاز' },
  };
  const payload = buildDirtyGradeBatchPayload(
    [
      {
        studentId: 1,
        inquiryCode: '100001',
        fullName: 'طالب بدون تعديل',
        score: '80',
        notes: '',
        status: 'draft',
        validScore: 80,
        isScoreValid: true,
      },
      {
        studentId: 2,
        inquiryCode: '100002',
        fullName: 'طالب معدّل',
        score: '95',
        notes: 'ممتاز',
        status: 'published',
        validScore: 95,
        isScoreValid: true,
      },
      {
        studentId: 3,
        inquiryCode: '100003',
        fullName: 'طالب بدرجة غير صالحة',
        score: '150',
        notes: '',
        status: 'draft',
        validScore: null,
        isScoreValid: false,
      },
      {
        studentId: 4,
        inquiryCode: '100004',
        fullName: 'طالب جديد',
        score: '77',
        notes: '',
        status: 'published', // must still flush as draft on leave!
        validScore: 77,
        isScoreValid: true,
      },
    ],
    snap
  );
  assert.deepEqual(
    payload.map((p) => ({ studentId: p.studentId, score: p.score, status: p.status })),
    [
      { studentId: 2, score: 95, status: 'draft' },
      { studentId: 4, score: 77, status: 'draft' },
    ]
  );
});
