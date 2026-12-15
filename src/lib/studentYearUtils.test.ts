import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildStudentCompositeDocId,
  buildStudentYearMapKey,
  doesStudentExistInYear,
  isOwnerAuthorizedByConfig,
  isStaffOrOwnerAuthorizedByConfig,
  normalizeAcademicYearKey,
  normalizeNationalId,
} from './studentYearUtils.ts';

test('normalizeAcademicYearKey formats Arabic/English year names cleanly', () => {
  assert.equal(normalizeAcademicYearKey('2025 - 2026', 1), '2025-2026');
  assert.equal(normalizeAcademicYearKey('٢٠٢٦ - ٢٠٢٧', 2), '2026-2027');
  assert.equal(normalizeAcademicYearKey('', 3), 'y3');
});

test('buildStudentCompositeDocId creates year-isolated document IDs passing ^[a-zA-Z0-9_-]+$', () => {
  const id1 = buildStudentCompositeDocId('٢٢٢٢', '2025 - 2026', 1);
  const id2 = buildStudentCompositeDocId('2222', '2026 - 2027', 2);
  assert.equal(id1, '2222_2025-2026');
  assert.equal(id2, '2222_2026-2027');
  assert.notEqual(id1, id2);
  assert.match(id1, /^[a-zA-Z0-9_-]+$/);
  assert.match(id2, /^[a-zA-Z0-9_-]+$/);
});

test('multi-year uniqueness allows same national ID in different academic years but blocks duplicates in the same year', () => {
  const students = [
    { id: 101, inquiryCode: '1234567890', academicYearId: 1 },
    { id: 102, inquiryCode: '9988776655', academicYearId: 2 },
  ];

  // Allowed in year 2 (different academic year)
  assert.equal(doesStudentExistInYear(students, '1234567890', 2), false);
  // Blocked in year 1 (same academic year)
  assert.equal(doesStudentExistInYear(students, '1234567890', 1), true);
  // Allowed when editing the same record
  assert.equal(doesStudentExistInYear(students, '1234567890', 1, 101), false);
  // Map keys stay distinct across years
  assert.notEqual(
    buildStudentYearMapKey(1, normalizeNationalId('1234567890')),
    buildStudentYearMapKey(2, normalizeNationalId('1234567890'))
  );
});

test('isOwnerAuthorizedByConfig enforces SSOT when settings/adminConfig exists and revokes previous owner', () => {
  const bootstrapEmail = 'ronsm799@gmail.com';
  const switchedConfig = {
    ownerEmail: 'new-principal@gmail.com',
    ownerUid: 'uid_new_principal',
    ownerUsername: 'admin2026',
    previousOwnerEmail: 'ronsm799@gmail.com',
    updatedAt: '2026-12-15T00:00:00.000Z',
  };

  // New owner succeeds
  assert.equal(
    isOwnerAuthorizedByConfig({
      email: 'new-principal@gmail.com',
      uid: 'uid_new_principal',
      emailVerified: true,
      config: switchedConfig,
      adminDoc: { active: true, role: 'owner', email: 'new-principal@gmail.com' },
      bootstrapEmail,
    }),
    true
  );

  // Old bootstrap email is strictly rejected even with stale admins/{oldUid} doc
  assert.equal(
    isOwnerAuthorizedByConfig({
      email: 'ronsm799@gmail.com',
      uid: 'uid_old_bootstrap',
      emailVerified: true,
      config: switchedConfig,
      adminDoc: { active: true, role: 'owner', email: 'ronsm799@gmail.com' },
      bootstrapEmail,
    }),
    false
  );

  // Unverified email is always rejected
  assert.equal(
    isOwnerAuthorizedByConfig({
      email: 'new-principal@gmail.com',
      uid: 'uid_new_principal',
      emailVerified: false,
      config: switchedConfig,
      bootstrapEmail,
    }),
    false
  );

  // Supervisor remains supervisor even after owner switches
  assert.equal(
    isStaffOrOwnerAuthorizedByConfig({
      email: 'assistant@school.edu',
      uid: 'uid_sup',
      emailVerified: true,
      config: switchedConfig,
      adminDoc: { active: true, role: 'supervisor', email: 'assistant@school.edu' },
      bootstrapEmail,
    }),
    'supervisor'
  );

  // Bootstrap fallback works ONLY before adminConfig is created
  assert.equal(
    isOwnerAuthorizedByConfig({
      email: 'ronsm799@gmail.com',
      uid: 'uid_old_bootstrap',
      emailVerified: true,
      config: null,
      adminDoc: null,
      bootstrapEmail,
    }),
    true
  );
});
