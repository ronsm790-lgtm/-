import assert from 'node:assert/strict';
import test from 'node:test';
import {
  classifyFirestoreError,
  clearUnifiedSessionCard,
  DEFAULT_FALLBACK_ACADEMIC_YEAR,
  getCollectionForRole,
  loadUnifiedSessionCard,
  logAuthFirestoreError,
  matchesIdentityRecord,
  normalizeCompactId,
  normalizeId,
  parseNumericId,
  pickIdentityByYear,
  requireFirebaseAuthForWrite,
  resolveAcademicYearsWithFallback,
  resolveIdentity,
  saveUnifiedSessionCard,
  shouldShowNotEnrolledBanner,
  shouldStartGoogleAuthBeforeStaffRead,
  subscribeUnifiedSessionCard,
  type IdentityFirestoreAdapter,
  type RawFirestoreRecord,
} from './portalCore.ts';

function createMemoryAdapter(
  dataByCollection: Record<string, RawFirestoreRecord[]>,
  throwOnCollection?: Record<string, Error & { code?: string }>
): IdentityFirestoreAdapter {
  const maybeThrow = (col: string) => {
    const err = throwOnCollection?.[col];
    if (err) throw err;
  };
  return {
    async getDocById(collectionName, docId) {
      maybeThrow(collectionName);
      const rows = dataByCollection[collectionName] || [];
      return rows.find((r) => r.id === docId) ?? null;
    },
    async queryByField(collectionName, field, value) {
      maybeThrow(collectionName);
      const rows = dataByCollection[collectionName] || [];
      return rows.filter((r) => r.data[field] === value);
    },
  };
}

test('normalizeId converts Arabic-Indic and Eastern Arabic digits and strips invisible whitespace', () => {
  assert.equal(normalizeId('٠١٢٣٤٥٦٧٨٩'), '0123456789');
  assert.equal(normalizeId('۰۱۲۳۴۵۶۷۸۹'), '0123456789');
  assert.equal(normalizeId('  \u200F٣٣٣٣٣\u200E  '), '33333');
  assert.equal(normalizeCompactId(' ٠٧٧٠  ١٢٣ ٠٤٥٦ '), '07701230456');
  assert.equal(normalizeId(null), '');
  assert.equal(normalizeId(undefined), '');
  assert.equal(parseNumericId('٣٣٣٣٣'), null);
  assert.equal(parseNumericId(normalizeCompactId('٣٣٣٣٣')), 33333);
});

test('getCollectionForRole maps roles to canonical Firestore collections', () => {
  assert.equal(getCollectionForRole('student'), 'students');
  assert.equal(getCollectionForRole('parent'), 'students');
  assert.equal(getCollectionForRole('teacher'), 'users');
  assert.equal(getCollectionForRole('assistant'), 'admins');
  assert.equal(getCollectionForRole('principal'), 'admins');
  assert.equal(getCollectionForRole('admin'), 'admins');
});

test('matchesIdentityRecord matches doc.id, string, and numeric fields across canonical names', () => {
  assert.equal(matchesIdentityRecord('33333', { fullName: 'حسين علي' }, '٣٣٣٣٣'), true);
  assert.equal(matchesIdentityRecord('doc_a', { studentId: 445566 }, '445566'), true);
  assert.equal(matchesIdentityRecord('doc_b', { code: '778899' }, 778899), true);
  assert.equal(matchesIdentityRecord('doc_c', { nationalId: 991122 }, '٩٩١١٢٢'), true);
  assert.equal(
    matchesIdentityRecord('staff_ali', { username: 'ali.teacher', email: 'Ali@Example.com' }, 'ali@example.com'),
    true
  );
  assert.equal(matchesIdentityRecord('doc_d', { inquiryCode: '111' }, '222'), false);
});

test('resolveIdentity finds student by numeric field and Arabic digits without rejecting missing year', async () => {
  const adapter = createMemoryAdapter({
    students: [
      {
        id: 'legacy_doc_1',
        data: {
          fullName: 'حسين علي',
          studentId: 33333,
          code: 33333,
          className: 'الرابع العلمي',
          sectionName: 'أ',
          // academicYearId intentionally omitted
        },
      },
    ],
  });

  const res = await resolveIdentity({
    role: 'student',
    identifier: '  ٣٣٣٣٣  ',
    yearId: 2,
    strictYear: true,
    adapter,
  });

  assert.equal(res.status, 'found');
  if (res.status === 'found') {
    assert.equal(res.collection, 'students');
    assert.equal(res.identity.fullName, 'حسين علي');
    assert.equal(res.identity.docId, 'legacy_doc_1');
  }
});

test('resolveIdentity finds teacher in users and admin in admins by username/email', async () => {
  const adapter = createMemoryAdapter({
    users: [
      {
        id: 'staff_karim',
        data: {
          username: 'karim',
          email: 'karim@school.edu',
          fullName: 'الأستاذ كريم',
          isActive: true,
        },
      },
    ],
    admins: [
      {
        id: 'uid_admin_1',
        data: {
          username: 'admin2026',
          email: 'ronsm799@gmail.com',
          fullName: 'المدير',
          isActive: true,
        },
      },
    ],
  });

  const teacherRes = await resolveIdentity({
    role: 'teacher',
    identifier: '@karim',
    adapter,
  });
  assert.equal(teacherRes.status, 'found');
  if (teacherRes.status === 'found') {
    assert.equal(teacherRes.collection, 'users');
    assert.equal(teacherRes.identity.fullName, 'الأستاذ كريم');
  }

  const adminRes = await resolveIdentity({
    role: 'principal',
    identifier: 'RONSM799@GMAIL.COM',
    adapter,
  });
  assert.equal(adminRes.status, 'found');
  if (adminRes.status === 'found') {
    assert.equal(adminRes.collection, 'admins');
    assert.equal(adminRes.identity.username, 'admin2026');
  }
});

test('resolveIdentity returns retryable error instead of not_found on permission or network failure', async () => {
  const permErr = Object.assign(new Error('Missing or insufficient permissions.'), {
    code: 'permission-denied',
  });
  const permAdapter = createMemoryAdapter({}, { students: permErr });
  const permRes = await resolveIdentity({
    role: 'student',
    identifier: '12345',
    adapter: permAdapter,
  });
  assert.equal(permRes.status, 'error');
  if (permRes.status === 'error') {
    assert.equal(permRes.error.kind, 'permission');
    assert.equal(permRes.error.collection, 'students');
    assert.equal(permRes.error.retryable, true);
  }

  const netErr = Object.assign(new Error('Network request failed'), {
    code: 'unavailable',
  });
  const netAdapter = createMemoryAdapter({}, { students: netErr });
  const netRes = await resolveIdentity({
    role: 'parent',
    identifier: '12345',
    adapter: netAdapter,
  });
  assert.equal(netRes.status, 'error');
  if (netRes.status === 'error') {
    assert.equal(netRes.error.kind, 'network');
    assert.equal(netRes.error.retryable, true);
  }
});

test('resolveIdentity returns not_found only when queries succeed with zero matches', async () => {
  const adapter = createMemoryAdapter({ students: [] });
  const res = await resolveIdentity({
    role: 'student',
    identifier: '999999999',
    adapter,
  });
  assert.equal(res.status, 'not_found');
});

test('pickIdentityByYear keeps unspecified year record instead of dropping it', () => {
  const chosen = pickIdentityByYear(
    [
      { id: 1, academicYearId: null, isActive: true },
      { id: 2, academicYearId: 1, isActive: true },
    ],
    5,
    true
  );
  assert.equal(chosen?.id, 1);
});

test('classifyFirestoreError identifies permission, network, and auth errors accurately', () => {
  const perm = classifyFirestoreError(
    Object.assign(new Error('Missing or insufficient permissions'), { code: 'permission-denied' }),
    'objections',
    { log: false }
  );
  assert.equal(perm.kind, 'permission');
  assert.equal(perm.collection, 'objections');
  assert.equal(perm.retryable, true);

  const authErr = classifyFirestoreError(
    Object.assign(new Error('Unauthenticated'), { code: 'unauthenticated' }),
    'private_inquiries',
    { log: false }
  );
  assert.equal(authErr.kind, 'auth');
  assert.equal(authErr.retryable, false);

  const net = classifyFirestoreError(
    Object.assign(new Error('Failed to fetch'), { code: 'unavailable' }),
    'students',
    { log: false }
  );
  assert.equal(net.kind, 'network');
  assert.equal(net.retryable, true);
});

test('unified session card save, load, subscribe, and clear work consistently', () => {
  clearUnifiedSessionCard();
  const seen: Array<string | null> = [];
  const unsub = subscribeUnifiedSessionCard((card) => {
    seen.push(card ? card.code : null);
  });

  saveUnifiedSessionCard({
    role: 'student',
    collection: 'students',
    docId: '33333',
    id: 33333,
    code: '33333',
    fullName: 'حسين علي',
    isActive: true,
    resolvedAt: new Date().toISOString(),
  });
  assert.equal(loadUnifiedSessionCard()?.fullName, 'حسين علي');
  clearUnifiedSessionCard();
  assert.equal(loadUnifiedSessionCard(), null);
  unsub();
  assert.deepEqual(seen, ['33333', null]);
});

test('requireFirebaseAuthForWrite blocks unauthenticated and unverified users with clear Arabic prompt', async () => {
  const missing = await requireFirebaseAuthForWrite('إرسال اعتراض', null);
  assert.equal(missing.ok, false);
  if (!missing.ok) {
    assert.equal(missing.code, 'unauthenticated');
    assert.ok(missing.message.includes('تسجيل الدخول'));
  }

  const unverified = await requireFirebaseAuthForWrite('إرسال استفسار', {
    uid: 'u1',
    email: 'test@example.com',
    emailVerified: false,
  });
  assert.equal(unverified.ok, false);
  if (!unverified.ok) {
    assert.equal(unverified.code, 'email_unverified');
  }

  const valid = await requireFirebaseAuthForWrite('إرسال استفسار', {
    uid: 'u1',
    email: 'Parent@Example.com',
    emailVerified: true,
  });
  assert.equal(valid.ok, true);
  if (valid.ok) {
    assert.equal(valid.uid, 'u1');
    assert.equal(valid.email, 'parent@example.com');
  }
});

test('shouldStartGoogleAuthBeforeStaffRead requires Google Auth whenever auth.currentUser is missing', () => {
  assert.equal(shouldStartGoogleAuthBeforeStaffRead(null), true);
  assert.equal(shouldStartGoogleAuthBeforeStaffRead(undefined), true);
  assert.equal(shouldStartGoogleAuthBeforeStaffRead({ uid: '' }), true);
  assert.equal(shouldStartGoogleAuthBeforeStaffRead({ uid: 'staff_uid_1', email: 'a@b.com' }), false);
});

test('shouldShowNotEnrolledBanner hides not-enrolled banner when permission-denied or load errors occur', () => {
  assert.equal(
    shouldShowNotEnrolledBanner({
      yearStudentLoaded: true,
      enrolledInSelectedYear: false,
      yearStudentError: 'Permission Denied',
    }),
    false
  );
  assert.equal(
    shouldShowNotEnrolledBanner({
      yearStudentLoaded: true,
      enrolledInSelectedYear: false,
      yearStudentError: null,
      attendanceErrorKind: 'permission',
    }),
    false
  );
  assert.equal(
    shouldShowNotEnrolledBanner({
      yearStudentLoaded: true,
      enrolledInSelectedYear: false,
      yearStudentError: null,
      gradesErrorKind: 'network',
    }),
    false
  );
  assert.equal(
    shouldShowNotEnrolledBanner({
      yearStudentLoaded: true,
      enrolledInSelectedYear: false,
      yearStudentError: null,
      attendanceErrorKind: 'not_found',
      gradesErrorKind: 'not_found',
    }),
    true
  );
});

test('classifyFirestoreError preserves query string metadata for permission debugging', () => {
  const err = classifyFirestoreError(
    Object.assign(new Error('Missing or insufficient permissions'), { code: 'permission-denied' }),
    'attendance_direct',
    { log: false, query: "doc('attendance_direct', 'y2_33333')" }
  );
  assert.equal(err.collection, 'attendance_direct');
  assert.equal(err.query, "doc('attendance_direct', 'y2_33333')");
  assert.equal(err.kind, 'permission');
});

test('resolveAcademicYearsWithFallback never returns an empty array so sidebar selector never hangs', () => {
  const emptyFallback = resolveAcademicYearsWithFallback([], '');
  assert.equal(emptyFallback.length, 1);
  assert.equal(emptyFallback[0].name, DEFAULT_FALLBACK_ACADEMIC_YEAR.name);
  assert.equal(emptyFallback[0].id, 1);
  assert.equal(emptyFallback[0].isCurrent, true);

  const customLabelFallback = resolveAcademicYearsWithFallback(null, '2025 - 2026');
  assert.equal(customLabelFallback.length, 1);
  assert.equal(customLabelFallback[0].name, '2025 - 2026');

  const existing = [{ id: 3, name: '2027 - 2028', isCurrent: true, isActive: true }];
  assert.deepEqual(resolveAcademicYearsWithFallback(existing, '2026 - 2027'), existing);
});

test('logAuthFirestoreError records collection, operation, code, and message cleanly', () => {
  const captured: unknown[] = [];
  const orig = console.error;
  console.error = (...args: unknown[]) => {
    captured.push(args);
  };
  try {
    const entry = logAuthFirestoreError({
      collection: 'school_admins',
      operation: 'query',
      error: Object.assign(new Error('Missing or insufficient permissions.'), {
        code: 'permission-denied',
      }),
      query: "collection('school_admins').where('googleEmail', '==', 'test@example.com')",
    });
    assert.equal(entry.collection, 'school_admins');
    assert.equal(entry.operation, 'query');
    assert.equal(entry.code, 'permission-denied');
    assert.equal(entry.kind, 'permission');
    assert.ok(entry.message.includes('Missing or insufficient permissions'));
    assert.equal(captured.length, 1);
  } finally {
    console.error = orig;
  }
});

