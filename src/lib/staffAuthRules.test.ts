import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canRoleUnlinkGoogle,
  evaluateStaffGoogleBinding,
  resolveStaffPasswordLoginRequirement,
  STAFF_GOOGLE_REQUIRED_MESSAGE,
  TEACHER_GOOGLE_MISMATCH_MESSAGE,
} from './staffAuthRules.ts';

test('role permissions restrict unlinking strictly to manager (owner)', () => {
  assert.equal(canRoleUnlinkGoogle('owner'), true);
  assert.equal(canRoleUnlinkGoogle('teacher'), false);
  assert.equal(canRoleUnlinkGoogle('supervisor'), false);
});

test('evaluateStaffGoogleBinding allows manager direct rebind and blocks teachers with approval request', () => {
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

  // Owner mismatch rebinds directly without secret code
  const ownerMismatch = evaluateStaffGoogleBinding({
    role: 'owner',
    existingGoogleEmail: 'owner.old@gmail.com',
    incomingGoogleEmail: 'owner.new@gmail.com',
  });
  assert.equal(ownerMismatch.ok, true);
  if (ownerMismatch.ok) {
    assert.equal(ownerMismatch.action, 'rebound');
    assert.equal(ownerMismatch.nextGoogleEmail, 'owner.new@gmail.com');
  }

  // Teacher mismatch requires admin approval
  const teacherMismatch = evaluateStaffGoogleBinding({
    role: 'teacher',
    existingGoogleEmail: 'teacher.old@gmail.com',
    incomingGoogleEmail: 'teacher.new@gmail.com',
  });
  assert.equal(teacherMismatch.ok, false);
  if (!teacherMismatch.ok) {
    assert.equal(teacherMismatch.reason, 'teacher_requires_approval');
    assert.equal(teacherMismatch.requiresTeacherApproval, true);
    assert.equal(teacherMismatch.message, TEACHER_GOOGLE_MISMATCH_MESSAGE);
  }
});

test('resolveStaffPasswordLoginRequirement handles owner direct rebind vs teacher approval request', () => {
  const unlinkedOwner = resolveStaffPasswordLoginRequirement({
    role: 'owner',
    existingGoogleEmail: null,
    incomingGoogleEmail: '',
  });
  assert.equal(unlinkedOwner.status, 'require_first_time_binding');

  const ownerRebind = resolveStaffPasswordLoginRequirement({
    role: 'owner',
    existingGoogleEmail: 'manager@school.edu',
    incomingGoogleEmail: 'new.manager@gmail.com',
  });
  assert.equal(ownerRebind.status, 'allow_bound');
  if (ownerRebind.status === 'allow_bound') {
    assert.equal(ownerRebind.action, 'rebound');
    assert.equal(ownerRebind.nextGoogleEmail, 'new.manager@gmail.com');
  }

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
