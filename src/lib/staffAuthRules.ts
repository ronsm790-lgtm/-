import type { AdminRole } from '../types/school.ts';

export const TEACHER_GOOGLE_MISMATCH_MESSAGE =
  'هذا الحساب مرتبط بحساب Google آخر. لا يمكن للمدرس تغيير الحساب المرتبط تلقائياً؛ يرجى تقديم طلب للإدارة للموافقة أو الرفض.';

export const STAFF_GOOGLE_REQUIRED_MESSAGE =
  'يجب ربط حسابك بحساب Google لإتمام تسجيل الدخول بنجاح.';

export type StaffGoogleBindingResult =
  | {
      ok: true;
      action: 'matched' | 'bind_new' | 'rebound';
      nextGoogleEmail: string;
    }
  | {
      ok: false;
      reason: 'missing_google' | 'teacher_requires_approval';
      existingGoogleEmail?: string;
      incomingGoogleEmail?: string;
      requiresTeacherApproval?: boolean;
      message: string;
    };

export function normalizeGoogleEmail(email: string | null | undefined): string {
  return String(email || '').trim().toLowerCase();
}

export function canRoleUnlinkGoogle(role: AdminRole | string | undefined): boolean {
  return role === 'owner';
}

export function maskEmailForDisplay(email: string | null | undefined): string | null {
  const clean = normalizeGoogleEmail(email);
  if (!clean || !clean.includes('@')) return clean || null;
  const [local, domain] = clean.split('@');
  if (local.length <= 2) return `${local[0] || '*'}***@${domain}`;
  return `${local.slice(0, 2)}${'*'.repeat(Math.min(6, local.length - 2))}@${domain}`;
}

export function evaluateStaffGoogleBinding(params: {
  role?: AdminRole;
  existingGoogleEmail?: string | null;
  incomingGoogleEmail?: string | null;
}): StaffGoogleBindingResult {
  const role: AdminRole = params.role ?? 'owner';
  const existing = normalizeGoogleEmail(params.existingGoogleEmail);
  const incoming = normalizeGoogleEmail(params.incomingGoogleEmail);

  if (!incoming) {
    return {
      ok: false,
      reason: 'missing_google',
      message: STAFF_GOOGLE_REQUIRED_MESSAGE,
    };
  }

  if (!existing) {
    return {
      ok: true,
      action: 'bind_new',
      nextGoogleEmail: incoming,
    };
  }

  if (existing === incoming) {
    return {
      ok: true,
      action: 'matched',
      nextGoogleEmail: incoming,
    };
  }

  // Manager (owner) rebinds directly without secret code
  if (role === 'owner') {
    return {
      ok: true,
      action: 'rebound',
      nextGoogleEmail: incoming,
    };
  }

  // Teacher / supervisor requires admin approval
  return {
    ok: false,
    reason: 'teacher_requires_approval',
    existingGoogleEmail: existing,
    incomingGoogleEmail: incoming,
    requiresTeacherApproval: true,
    message: TEACHER_GOOGLE_MISMATCH_MESSAGE,
  };
}

export type StaffPasswordLoginResolution =
  | {
      status: 'allow_password_login';
      nextGoogleEmail: string;
    }
  | {
      status: 'allow_bound';
      action: 'matched' | 'bind_new' | 'rebound';
      nextGoogleEmail: string;
    }
  | {
      status: 'require_first_time_binding';
      message: string;
    }
  | {
      status: 'blocked';
      reason: 'teacher_requires_approval';
      existingGoogleEmail: string;
      incomingGoogleEmail: string;
      requiresTeacherApproval?: boolean;
      message: string;
    };

export function resolveStaffPasswordLoginRequirement(params: {
  role?: AdminRole;
  existingGoogleEmail?: string | null;
  incomingGoogleEmail?: string | null;
  activeSessionGoogleEmail?: string | null;
}): StaffPasswordLoginResolution {
  const role: AdminRole = params.role ?? 'owner';
  const existing = normalizeGoogleEmail(params.existingGoogleEmail);
  const incoming = normalizeGoogleEmail(params.incomingGoogleEmail);
  const activeSession = normalizeGoogleEmail(params.activeSessionGoogleEmail);

  if (!existing) {
    if (!incoming) {
      return {
        status: 'require_first_time_binding',
        message: STAFF_GOOGLE_REQUIRED_MESSAGE,
      };
    }
    const bound = evaluateStaffGoogleBinding({
      role,
      existingGoogleEmail: null,
      incomingGoogleEmail: incoming,
    });
    if (bound.ok) {
      return {
        status: 'allow_bound',
        action: bound.action,
        nextGoogleEmail: bound.nextGoogleEmail,
      };
    }
    return {
      status: 'require_first_time_binding',
      message: bound.message,
    };
  }

  if (incoming) {
    const res = evaluateStaffGoogleBinding({
      role,
      existingGoogleEmail: existing,
      incomingGoogleEmail: incoming,
    });
    if (res.ok) {
      return {
        status: 'allow_bound',
        action: res.action,
        nextGoogleEmail: res.nextGoogleEmail,
      };
    }
    return {
      status: 'blocked',
      reason: 'teacher_requires_approval',
      existingGoogleEmail: existing,
      incomingGoogleEmail: incoming,
      requiresTeacherApproval: true,
      message: res.message,
    };
  }

  if (activeSession && activeSession !== existing) {
    const res = evaluateStaffGoogleBinding({
      role,
      existingGoogleEmail: existing,
      incomingGoogleEmail: activeSession,
    });
    if (res.ok) {
      return {
        status: 'allow_bound',
        action: res.action,
        nextGoogleEmail: res.nextGoogleEmail,
      };
    }
    return {
      status: 'blocked',
      reason: 'teacher_requires_approval',
      existingGoogleEmail: existing,
      incomingGoogleEmail: activeSession,
      requiresTeacherApproval: true,
      message: res.message,
    };
  }

  return {
    status: 'allow_password_login',
    nextGoogleEmail: existing,
  };
}
