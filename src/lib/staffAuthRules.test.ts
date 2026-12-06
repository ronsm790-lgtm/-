import test from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluateStaffGoogleBinding,
  resolveStaffPasswordLoginRequirement,
  STAFF_GOOGLE_MISMATCH_MESSAGE,
  STAFF_GOOGLE_REBIND_SECRET,
  STAFF_GOOGLE_REQUIRED_MESSAGE,
} from './staffAuthRules.ts';

test('evaluateStaffGoogleBinding enforces mandatory Google account linking and secret code rebind', () => {
  // Missing incoming Google email
  const missing = evaluateStaffGoogleBinding({
    existingGoogleEmail: null,
    incomingGoogleEmail: '',
  });
  assert.equal(missing.ok, false);
  if (!missing.ok) {
    assert.equal(missing.reason, 'missing_google');
    assert.equal(missing.message, STAFF_GOOGLE_REQUIRED_MESSAGE);
  }

  // First-time binding
  const firstBind = evaluateStaffGoogleBinding({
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
    existingGoogleEmail: 'admin.test@gmail.com',
    incomingGoogleEmail: 'ADMIN.TEST@gmail.com',
  });
  assert.equal(matched.ok, true);
  if (matched.ok) {
    assert.equal(matched.action, 'matched');
    assert.equal(matched.nextGoogleEmail, 'admin.test@gmail.com');
  }

  // Mismatch without secret code -> blocks with exact prompt
  const mismatchNoCode = evaluateStaffGoogleBinding({
    existingGoogleEmail: 'owner.old@gmail.com',
    incomingGoogleEmail: 'owner.new@gmail.com',
  });
  assert.equal(mismatchNoCode.ok, false);
  if (!mismatchNoCode.ok) {
    assert.equal(mismatchNoCode.reason, 'mismatch_requires_code');
    assert.equal(mismatchNoCode.message, STAFF_GOOGLE_MISMATCH_MESSAGE);
  }

  // Mismatch with wrong secret code -> rejected
  const mismatchWrongCode = evaluateStaffGoogleBinding({
    existingGoogleEmail: 'owner.old@gmail.com',
    incomingGoogleEmail: 'owner.new@gmail.com',
    securityCode: 'WRONG-CODE',
  });
  assert.equal(mismatchWrongCode.ok, false);
  if (!mismatchWrongCode.ok) {
    assert.equal(mismatchWrongCode.reason, 'invalid_secret_code');
  }

  // Mismatch with exact secret code -> rebound automatically
  assert.equal(STAFF_GOOGLE_REBIND_SECRET, '1004LOM15760005606');
  const mismatchRightCode = evaluateStaffGoogleBinding({
    existingGoogleEmail: 'owner.old@gmail.com',
    incomingGoogleEmail: 'owner.new@gmail.com',
    securityCode: '1004LOM15760005606',
  });
  assert.equal(mismatchRightCode.ok, true);
  if (mismatchRightCode.ok) {
    assert.equal(mismatchRightCode.action, 'rebound');
    assert.equal(mismatchRightCode.nextGoogleEmail, 'owner.new@gmail.com');
  }
});

test('resolveStaffPasswordLoginRequirement requires Google binding ONLY on first login', () => {
  // 1. Unlinked account without incoming Google -> must prompt Google account chooser
  const firstAttempt = resolveStaffPasswordLoginRequirement({
    existingGoogleEmail: null,
    incomingGoogleEmail: '',
  });
  assert.equal(firstAttempt.status, 'require_first_time_binding');

  // 2. Unlinked account with incoming Google -> binds and succeeds
  const firstBind = resolveStaffPasswordLoginRequirement({
    existingGoogleEmail: null,
    incomingGoogleEmail: 'Manager@School.edu',
  });
  assert.equal(firstBind.status, 'allow_bound');
  if (firstBind.status === 'allow_bound') {
    assert.equal(firstBind.action, 'bind_new');
    assert.equal(firstBind.nextGoogleEmail, 'manager@school.edu');
  }

  // 3. Already linked account, subsequent password login without Google popup -> allowed immediately
  const repeatNoPopup = resolveStaffPasswordLoginRequirement({
    existingGoogleEmail: 'manager@school.edu',
    incomingGoogleEmail: '',
    activeSessionGoogleEmail: '',
  });
  assert.equal(repeatNoPopup.status, 'allow_password_login');
  if (repeatNoPopup.status === 'allow_password_login') {
    assert.equal(repeatNoPopup.nextGoogleEmail, 'manager@school.edu');
  }

  // 4. Already linked account, active browser Google matches -> allowed immediately
  const repeatSameActive = resolveStaffPasswordLoginRequirement({
    existingGoogleEmail: 'manager@school.edu',
    incomingGoogleEmail: '',
    activeSessionGoogleEmail: 'Manager@School.edu',
  });
  assert.equal(repeatSameActive.status, 'allow_password_login');

  // 5. Already linked account, active browser Google is DIFFERENT -> blocked unless secret code provided
  const repeatDiffActive = resolveStaffPasswordLoginRequirement({
    existingGoogleEmail: 'manager@school.edu',
    incomingGoogleEmail: '',
    activeSessionGoogleEmail: 'intruder@gmail.com',
  });
  assert.equal(repeatDiffActive.status, 'blocked');
  if (repeatDiffActive.status === 'blocked') {
    assert.equal(repeatDiffActive.reason, 'mismatch_requires_code');
    assert.equal(repeatDiffActive.message, STAFF_GOOGLE_MISMATCH_MESSAGE);
  }

  // 6. Explicit Google switch with secret code -> rebounds cleanly
  const explicitSwitchWithCode = resolveStaffPasswordLoginRequirement({
    existingGoogleEmail: 'manager@school.edu',
    incomingGoogleEmail: 'new.manager@gmail.com',
    securityCode: '1004LOM15760005606',
  });
  assert.equal(explicitSwitchWithCode.status, 'allow_bound');
  if (explicitSwitchWithCode.status === 'allow_bound') {
    assert.equal(explicitSwitchWithCode.action, 'rebound');
    assert.equal(explicitSwitchWithCode.nextGoogleEmail, 'new.manager@gmail.com');
  }
});

