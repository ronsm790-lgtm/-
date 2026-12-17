import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canAccessAttendanceFeature,
  evaluateStudentGoogleBinding,
  formatArabicRequestStatus,
  isPlaceholderStudentName,
  isSafeImageSource,
  maskEmailForDisplay,
  normalizeNationalIdInput,
  pickBestApprovedStudentRecord,
  validateAccountChangeRequestInput,
  validateApprovedStudentCandidate,
} from './pwaAuthRules.ts';

test('evaluateStudentGoogleBinding allows first-time bind, matching account login, and flags different Google account', () => {
  const firstBind = evaluateStudentGoogleBinding({
    existingLinkedUid: null,
    existingLinkedEmail: null,
    incomingGoogleUid: 'uid-111',
    incomingGoogleEmail: 'student@gmail.com',
  });
  assert.equal(firstBind.decision, 'allow_bind');

  const sameUid = evaluateStudentGoogleBinding({
    existingLinkedUid: 'uid-111',
    existingLinkedEmail: 'student@gmail.com',
    incomingGoogleUid: 'uid-111',
    incomingGoogleEmail: 'student@gmail.com',
  });
  assert.equal(sameUid.decision, 'allow_login');

  const differentAccount = evaluateStudentGoogleBinding({
    existingLinkedUid: 'uid-111',
    existingLinkedEmail: 'ahmed.ali@gmail.com',
    incomingGoogleUid: 'uid-222',
    incomingGoogleEmail: 'new.ahmed@gmail.com',
  });
  assert.equal(differentAccount.decision, 'require_account_change_request');
  assert.equal(differentAccount.maskedExistingEmail, 'ah*******@gmail.com');
});

test('maskEmailForDisplay protects student PII while giving helpful hint', () => {
  assert.equal(maskEmailForDisplay('student@gmail.com'), 'st*****@gmail.com');
  assert.equal(maskEmailForDisplay(null), null);
});

test('normalizeNationalIdInput converts Arabic-Indic digits and strips internal/outer whitespace', () => {
  assert.equal(normalizeNationalIdInput(' ١٩٩٩ ١٢٣٤ ٥٦٧٨\u200F '), '199912345678');
});

test('validateAccountChangeRequestInput requires both safe national ID image and selfie image', () => {
  assert.equal(isSafeImageSource('javascript:alert(1)'), false);
  assert.equal(isSafeImageSource('https://firebasestorage.googleapis.com/v0/b/test/o/id.jpg'), true);
  assert.equal(isSafeImageSource('data:image/jpeg;base64,/9j/4AAQSkZJRg=='), true);

  const missingSelfie = validateAccountChangeRequestInput({
    nationalId: '12345678',
    newGoogleUid: 'uid-2',
    newGoogleEmail: 'new@gmail.com',
    nationalIdImageUrl: 'https://firebasestorage.googleapis.com/v0/b/test/o/id.jpg',
    selfieImageUrl: '',
  });
  assert.equal(missingSelfie.valid, false);

  const ok = validateAccountChangeRequestInput({
    nationalId: '12345678',
    newGoogleUid: 'uid-2',
    newGoogleEmail: 'new@gmail.com',
    nationalIdImageUrl: 'data:image/jpeg;base64,/9j/4AAQSkZJRg==',
    selfieImageUrl: 'data:image/png;base64,iVBORw0KGgo=',
  });
  assert.equal(ok.valid, true);
  assert.equal(formatArabicRequestStatus('pending'), 'قيد المراجعة');
});

test('RBAC prevents teachers and students from accessing attendance management', () => {
  assert.equal(canAccessAttendanceFeature('owner'), true);
  assert.equal(canAccessAttendanceFeature('supervisor'), true);
  assert.equal(canAccessAttendanceFeature('teacher'), false);
  assert.equal(canAccessAttendanceFeature('student'), false);
  assert.equal(canAccessAttendanceFeature('parent'), false);
});

test('validateApprovedStudentCandidate rejects skeleton docs and placeholder student names', () => {
  assert.equal(isPlaceholderStudentName('طالب'), true);
  assert.equal(isPlaceholderStudentName('طالب جديد'), true);
  assert.equal(isPlaceholderStudentName(''), true);
  assert.equal(isPlaceholderStudentName('علي حسن محمد'), false);

  // Skeleton doc created with only fcmTokens or parentWhatsapp
  assert.equal(validateApprovedStudentCandidate({ fcmTokens: ['tok-1'] }, '99887766').valid, false);
  assert.equal(
    validateApprovedStudentCandidate({ parentWhatsapp: '07701234567' }, '99887766').valid,
    false
  );

  // Placeholder name doc
  assert.equal(
    validateApprovedStudentCandidate(
      { inquiryCode: '99887766', fullName: 'طالب', classId: 1, sectionId: 1 },
      '99887766_2025'
    ).valid,
    false
  );

  // Missing classId or sectionId
  assert.equal(
    validateApprovedStudentCandidate(
      { inquiryCode: '99887766', fullName: 'سجاد كريم عباس', classId: 0, sectionId: 1 },
      '99887766_2025'
    ).valid,
    false
  );

  // Valid admin-approved student document
  const valid = validateApprovedStudentCandidate(
    {
      inquiryCode: ' ١٢٣٤٥٦٧٨ ',
      fullName: 'حيدر محمد علي',
      classId: 3,
      sectionId: 2,
      academicYearId: 2,
    },
    '12345678_2025-2026'
  );
  assert.equal(valid.valid, true);
  assert.equal(valid.inquiryCode, '12345678');
  assert.equal(valid.fullName, 'حيدر محمد علي');
  assert.equal(valid.classId, 3);
  assert.equal(valid.sectionId, 2);
  assert.equal(valid.academicYearId, 2);
});

test('pickBestApprovedStudentRecord prefers active and newest academic year or exact target year', () => {
  const olderInactive = { id: 1, academicYearId: 1, isActive: false };
  const newerActive = { id: 2, academicYearId: 2, isActive: true };
  assert.equal(pickBestApprovedStudentRecord([olderInactive, newerActive])?.id, 2);
  assert.equal(pickBestApprovedStudentRecord([olderInactive, newerActive], 1)?.id, 1);
  assert.equal(pickBestApprovedStudentRecord([olderInactive, newerActive], 99), null);
  assert.equal(pickBestApprovedStudentRecord([]), null);
});

