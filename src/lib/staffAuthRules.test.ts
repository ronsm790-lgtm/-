import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canRoleUnlinkGoogle,
  canRoleUseSecretCodeRebind,
  evaluateStaffGoogleBinding,
  resolveStaffPasswordLoginRequirement,
  STAFF_GOOGLE_MISMATCH_MESSAGE,
  STAFF_GOOGLE_REBIND_SECRET,
  STAFF_GOOGLE_REQUIRED_MESSAGE,
  TEACHER_GOOGLE_MISMATCH_MESSAGE,
  validateNewRebindSecretCode,
} from './staffAuthRules.ts';

test('role permissions restrict unlinking and secret-code rebinding strictly to manager (owner)', () => {
  assert.equal(canRoleUnlinkGoogle('owner'), true);
  assert.equal(canRoleUnlinkGoogle('teacher'), false);
  assert.equal(canRoleUnlinkGoogle('supervisor'), false);

  assert.equal(canRoleUseSecretCodeRebind('owner'), true);
  assert.equal(canRoleUseSecretCodeRebind('teacher'), false);
  assert.equal(canRoleUseSecretCodeRebind('supervisor'), false);
});

test('evaluateStaffGoogleBinding enforces owner secret code & configurable override vs teacher approval block', () => {
  // Missing incoming Google email
  const missing = evaluateStaffGoogleBinding({
    role: 'owner',
    existingGoogleEmail: null,
    incomingGoogleEmail: '',
  });
  assert.equal(missing.ok, false);
  if (!missing.ok) {
    assert.equal(missing.reason, 'missing_google');
    assert.equal(missing.message, STAFF_GOOGLE_REQUIRED_MESSAGE);
  }

  // First-time binding (or after owner unlinked account)
  const firstBind = evaluateStaffGoogleBinding({
    role: 'owner',
    existingGoogleEmail: null,
    incomingGoogleEmail: 'Admin.Test@Gmail.com ',
  });
  assert.equal(firstBind.ok, true);
  if (firstBind.ok) {
    assert.equal(firstBind.action, 'bind_new');
    assert.equal(firstBind.nextGoogleEmail, 'admin.test@gmail.com');
  }

  // Matching existing Google email (case-insensitive)
  const matched = evaluateStaffGoogleBinding({
    role: 'teacher',
    existingGoogleEmail: 'teacher.test@gmail.com',
    incomingGoogleEmail: 'TEACHER.TEST@gmail.com',
  });
  assert.equal(matched.ok, true);
  if (matched.ok) {
    assert.equal(matched.action, 'matched');
    assert.equal(matched.nextGoogleEmail, 'teacher.test@gmail.com');
  }

  // Owner mismatch without secret code -> triggers secret code modal
  const mismatchNoCode = evaluateStaffGoogleBinding({
    role: 'owner',
    existingGoogleEmail: 'owner.old@gmail.com',
    incomingGoogleEmail: 'owner.new@gmail.com',
  });
  assert.equal(mismatchNoCode.ok, false);
  if (!mismatchNoCode.ok) {
    assert.equal(mismatchNoCode.reason, 'mismatch_requires_code');
    assert.equal(mismatchNoCode.requiresSecretCodeModal, true);
    assert.equal(mismatchNoCode.message, STAFF_GOOGLE_MISMATCH_MESSAGE);
  }

  // Owner mismatch with wrong secret code -> rejected
  const mismatchWrongCode = evaluateStaffGoogleBinding({
    role: 'owner',
    existingGoogleEmail: 'owner.old@gmail.com',
    incomingGoogleEmail: 'owner.new@gmail.com',
    securityCode: 'WRONG-CODE',
  });
  assert.equal(mismatchWrongCode.ok, false);
  if (!mismatchWrongCode.ok) {
    assert.equal(mismatchWrongCode.reason, 'invalid_secret_code');
    assert.equal(mismatchWrongCode.requiresSecretCodeModal, true);
  }

  // Owner mismatch with default secret code -> rebound automatically
  assert.equal(STAFF_GOOGLE_REBIND_SECRET, '1004LOM15760005606');
  const mismatchRightCode = evaluateStaffGoogleBinding({
    role: 'owner',
    existingGoogleEmail: 'owner.old@gmail.com',
    incomingGoogleEmail: 'owner.new@gmail.com',
    securityCode: '1004LOM15760005606',
  });
  assert.equal(mismatchRightCode.ok, true);
  if (mismatchRightCode.ok) {
    assert.equal(mismatchRightCode.action, 'rebound');
    assert.equal(mismatchRightCode.nextGoogleEmail, 'owner.new@gmail.com');
  }

  // Owner mismatch with customized secret code -> old default rejected, custom accepted
  const customRejectedOld = evaluateStaffGoogleBinding({
    role: 'owner',
    existingGoogleEmail: 'owner.old@gmail.com',
    incomingGoogleEmail: 'owner.new@gmail.com',
    securityCode: STAFF_GOOGLE_REBIND_SECRET,
    expectedSecretCode: 'CUSTOM-SECRET-2027',
  });
  assert.equal(customRejectedOld.ok, false);
  if (!customRejectedOld.ok) {
    assert.equal(customRejectedOld.reason, 'invalid_secret_code');
  }

  const customAcceptedNew = evaluateStaffGoogleBinding({
    role: 'owner',
    existingGoogleEmail: 'owner.old@gmail.com',
    incomingGoogleEmail: 'owner.new@gmail.com',
    securityCode: 'CUSTOM-SECRET-2027',
    expectedSecretCode: 'CUSTOM-SECRET-2027',
  });
  assert.equal(customAcceptedNew.ok, true);
  if (customAcceptedNew.ok) {
    assert.equal(customAcceptedNew.action, 'rebound');
  }

  // Teacher mismatch CANNOT use secret code; must request administration approval
  const teacherWithSecretAttempt = evaluateStaffGoogleBinding({
    role: 'teacher',
    existingGoogleEmail: 'teacher.old@gmail.com',
    incomingGoogleEmail: 'teacher.new@gmail.com',
    securityCode: STAFF_GOOGLE_REBIND_SECRET,
  });
  assert.equal(teacherWithSecretAttempt.ok, false);
  if (!teacherWithSecretAttempt.ok) {
    assert.equal(teacherWithSecretAttempt.reason, 'teacher_requires_approval');
    assert.equal(teacherWithSecretAttempt.requiresTeacherApproval, true);
    assert.equal(teacherWithSecretAttempt.message, TEACHER_GOOGLE_MISMATCH_MESSAGE);
  }
});

test('resolveStaffPasswordLoginRequirement handles owner secret modal vs teacher approval request', () => {
  // 1. Unlinked owner account (or after unlinking) prompts first-time Google selection
  const unlinkedOwner = resolveStaffPasswordLoginRequirement({
    role: 'owner',
    existingGoogleEmail: null,
    incomingGoogleEmail: '',
  });
  assert.equal(unlinkedOwner.status, 'require_first_time_binding');

  // 2. Owner rebinds on mismatch with secret code
  const ownerRebind = resolveStaffPasswordLoginRequirement({
    role: 'owner',
    existingGoogleEmail: 'manager@school.edu',
    incomingGoogleEmail: 'new.manager@gmail.com',
    securityCode: '1004LOM15760005606',
  });
  assert.equal(ownerRebind.status, 'allow_bound');
  if (ownerRebind.status === 'allow_bound') {
    assert.equal(ownerRebind.action, 'rebound');
    assert.equal(ownerRebind.nextGoogleEmail, 'new.manager@gmail.com');
  }

  // 3. Teacher logging in with mismatched Google is directed to administration approval ONLY
  const teacherMismatch = resolveStaffPasswordLoginRequirement({
    role: 'teacher',
    existingGoogleEmail: 'teacher.a@gmail.com',
    incomingGoogleEmail: 'teacher.b@gmail.com',
  });
  assert.equal(teacherMismatch.status, 'blocked');
  if (teacherMismatch.status === 'blocked') {
    assert.equal(teacherMismatch.reason, 'teacher_requires_approval');
    assert.equal(teacherMismatch.requiresTeacherApproval, true);
  }
});

test('validateNewRebindSecretCode validates minimum length and rejects whitespace', () => {
  assert.equal(validateNewRebindSecretCode('123').valid, false);
  assert.equal(validateNewRebindSecretCode('abc 1234').valid, false);
  assert.equal(validateNewRebindSecretCode('  1004LOM15760005606  ').valid, true);
  assert.equal(validateNewRebindSecretCode('  1004LOM15760005606  ').clean, '1004LOM15760005606');
});
