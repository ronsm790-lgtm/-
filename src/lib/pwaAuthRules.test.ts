import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canAccessAttendanceFeature,
  canSendTeacherChannelNotification,
  doesNotificationMatchStudent,
  evaluateStudentGoogleBinding,
  formatArabicRequestStatus,
  isSafeImageSource,
  maskEmailForDisplay,
  normalizeNationalIdInput,
  validateAccountChangeRequestInput,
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

test('normalizeNationalIdInput converts Arabic-Indic digits and strips whitespace', () => {
  assert.equal(normalizeNationalIdInput(' ١٩٩٩١٢٣٤٥٦٧٨ '), '199912345678');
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

test('RBAC prevents teachers from accessing attendance and scopes teacher channel notifications', () => {
  assert.equal(canAccessAttendanceFeature('owner'), true);
  assert.equal(canAccessAttendanceFeature('supervisor'), true);
  assert.equal(canAccessAttendanceFeature('teacher'), false);
  assert.equal(canAccessAttendanceFeature('student'), false);
  assert.equal(canAccessAttendanceFeature('parent'), false);

  const assignments = [{ classId: 3, sectionId: 1, subjectId: 10 }];
  assert.equal(
    canSendTeacherChannelNotification({
      role: 'teacher',
      assignments,
      classId: 3,
      sectionId: 1,
      subjectId: 10,
    }),
    true
  );
  assert.equal(
    canSendTeacherChannelNotification({
      role: 'teacher',
      assignments,
      classId: 3,
      sectionId: 2,
      subjectId: 10,
    }),
    false
  );
  assert.equal(
    doesNotificationMatchStudent({ classId: 3, sectionId: null }, { classId: 3, sectionId: 2 }),
    true
  );
  assert.equal(
    doesNotificationMatchStudent({ classId: 3, sectionId: 1 }, { classId: 3, sectionId: 2 }),
    false
  );
});
