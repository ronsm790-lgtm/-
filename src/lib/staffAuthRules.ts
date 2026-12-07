import type { AdminRole } from '../types/school.ts';

export const STAFF_GOOGLE_REBIND_SECRET = '1004LOM15760005606';
export const DEFAULT_STAFF_GOOGLE_REBIND_SECRET = STAFF_GOOGLE_REBIND_SECRET;

export const STAFF_GOOGLE_MISMATCH_MESSAGE =
  'هذا الحساب مرتبط بحساب Google آخر. إذا كنت المدير وتريد تغيير الربط للحساب الجديد يرجى إدخال الرمز السري الخاص لإثبات الهوية.';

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
      reason:
        | 'missing_google'
        | 'mismatch_requires_code'
        | 'invalid_secret_code'
        | 'teacher_requires_approval';
      existingGoogleEmail?: string;
      incomingGoogleEmail?: string;
      requiresSecretCodeModal?: boolean;
      requiresTeacherApproval?: boolean;
      message: string;
    };

export function normalizeGoogleEmail(email: string | null | undefined): string {
  return String(email || '').trim().toLowerCase();
}

export function canRoleUnlinkGoogle(role: AdminRole | string | undefined): boolean {
  return role === 'owner';
}

export function canRoleUseSecretCodeRebind(role: AdminRole | string | undefined): boolean {
  return role === 'owner';
}

export function resolveEffectiveSecretCode(expectedSecretCode?: string | null): string {
  const clean = String(expectedSecretCode || '').trim();
  return clean.length >= 6 ? clean : DEFAULT_STAFF_GOOGLE_REBIND_SECRET;
}

export function validateNewRebindSecretCode(rawCode: string): {
  valid: boolean;
  clean: string;
  error?: string;
} {
  const clean = String(rawCode || '').trim();
  if (clean.length < 6) {
    return {
      valid: false,
      clean,
      error: 'يجب أن يتكون الرمز السري الخاص من 6 أحرف أو أرقام على الأقل.',
    };
  }
  if (clean.length > 128) {
    return {
      valid: false,
      clean,
      error: 'الرمز السري طويل جداً (الحد الأقصى 128 حرفاً).',
    };
  }
  if (/\s/.test(clean)) {
    return {
      valid: false,
      clean,
      error: 'يجب ألا يحتوي الرمز السري على مسافات.',
    };
  }
  return { valid: true, clean };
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
  securityCode?: string | null;
  expectedSecretCode?: string | null;
}): StaffGoogleBindingResult {
  const role: AdminRole = params.role ?? 'owner';
  const existing = normalizeGoogleEmail(params.existingGoogleEmail);
  const incoming = normalizeGoogleEmail(params.incomingGoogleEmail);
  const code = String(params.securityCode || '').trim();
  const expected = resolveEffectiveSecretCode(params.expectedSecretCode);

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

  // Only the Manager (owner) can rebind via the secret code
  if (!canRoleUseSecretCodeRebind(role)) {
    return {
      ok: false,
      reason: 'teacher_requires_approval',
      existingGoogleEmail: existing,
      incomingGoogleEmail: incoming,
      requiresTeacherApproval: true,
      message: TEACHER_GOOGLE_MISMATCH_MESSAGE,
    };
  }

  if (!code) {
    return {
      ok: false,
      reason: 'mismatch_requires_code',
      existingGoogleEmail: existing,
      incomingGoogleEmail: incoming,
      requiresSecretCodeModal: true,
      message: STAFF_GOOGLE_MISMATCH_MESSAGE,
    };
  }

  if (code !== expected) {
    return {
      ok: false,
      reason: 'invalid_secret_code',
      existingGoogleEmail: existing,
      incomingGoogleEmail: incoming,
      requiresSecretCodeModal: true,
      message: 'الرمز السري غير صحيح. يرجى التحقق من الرمز وإعادة المحاولة.',
    };
  }

  return {
    ok: true,
    action: 'rebound',
    nextGoogleEmail: incoming,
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
      reason: 'mismatch_requires_code' | 'invalid_secret_code' | 'teacher_requires_approval';
      existingGoogleEmail: string;
      incomingGoogleEmail: string;
      requiresSecretCodeModal?: boolean;
      requiresTeacherApproval?: boolean;
      message: string;
    };

export function resolveStaffPasswordLoginRequirement(params: {
  role?: AdminRole;
  existingGoogleEmail?: string | null;
  incomingGoogleEmail?: string | null;
  activeSessionGoogleEmail?: string | null;
  securityCode?: string | null;
  expectedSecretCode?: string | null;
}): StaffPasswordLoginResolution {
  const role: AdminRole = params.role ?? 'owner';
  const existing = normalizeGoogleEmail(params.existingGoogleEmail);
  const incoming = normalizeGoogleEmail(params.incomingGoogleEmail);
  const activeSession = normalizeGoogleEmail(params.activeSessionGoogleEmail);

  // First-time login or after manager unlinked Google account: must pick & bind a Google account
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
      securityCode: params.securityCode,
      expectedSecretCode: params.expectedSecretCode,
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

  // Account is ALREADY linked:
  // 1) User explicitly chose a Google account
  if (incoming) {
    const res = evaluateStaffGoogleBinding({
      role,
      existingGoogleEmail: existing,
      incomingGoogleEmail: incoming,
      securityCode: params.securityCode,
      expectedSecretCode: params.expectedSecretCode,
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
      reason:
        res.reason === 'teacher_requires_approval'
          ? 'teacher_requires_approval'
          : res.reason === 'invalid_secret_code'
            ? 'invalid_secret_code'
            : 'mismatch_requires_code',
      existingGoogleEmail: existing,
      incomingGoogleEmail: incoming,
      ...(res.requiresSecretCodeModal ? { requiresSecretCodeModal: true } : {}),
      ...(res.requiresTeacherApproval ? { requiresTeacherApproval: true } : {}),
      message: res.message,
    };
  }

  // 2) Active browser Google session belongs to a DIFFERENT email
  if (activeSession && activeSession !== existing) {
    const res = evaluateStaffGoogleBinding({
      role,
      existingGoogleEmail: existing,
      incomingGoogleEmail: activeSession,
      securityCode: params.securityCode,
      expectedSecretCode: params.expectedSecretCode,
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
      reason:
        res.reason === 'teacher_requires_approval'
          ? 'teacher_requires_approval'
          : res.reason === 'invalid_secret_code'
            ? 'invalid_secret_code'
            : 'mismatch_requires_code',
      existingGoogleEmail: existing,
      incomingGoogleEmail: activeSession,
      ...(res.requiresSecretCodeModal ? { requiresSecretCodeModal: true } : {}),
      ...(res.requiresTeacherApproval ? { requiresTeacherApproval: true } : {}),
      message: res.message,
    };
  }

  // Already linked and no conflicting Google session -> allow direct password login
  return {
    status: 'allow_password_login',
    nextGoogleEmail: existing,
  };
}
