export const STAFF_GOOGLE_REBIND_SECRET = '1004LOM15760005606';

export const STAFF_GOOGLE_MISMATCH_MESSAGE =
  'هذا الحساب مربوط بحساب Google آخر. إذا أردت تغييره وربطه بالحساب الحالي، يرجى إدخال رمز الدخول الخاص.';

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
      reason: 'missing_google' | 'mismatch_requires_code' | 'invalid_secret_code';
      existingGoogleEmail?: string;
      incomingGoogleEmail?: string;
      message: string;
    };

export function normalizeGoogleEmail(email: string | null | undefined): string {
  return String(email || '').trim().toLowerCase();
}

export function evaluateStaffGoogleBinding(params: {
  existingGoogleEmail?: string | null;
  incomingGoogleEmail?: string | null;
  securityCode?: string | null;
}): StaffGoogleBindingResult {
  const existing = normalizeGoogleEmail(params.existingGoogleEmail);
  const incoming = normalizeGoogleEmail(params.incomingGoogleEmail);
  const code = String(params.securityCode || '').trim();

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

  if (!code) {
    return {
      ok: false,
      reason: 'mismatch_requires_code',
      existingGoogleEmail: existing,
      incomingGoogleEmail: incoming,
      message: STAFF_GOOGLE_MISMATCH_MESSAGE,
    };
  }

  if (code !== STAFF_GOOGLE_REBIND_SECRET) {
    return {
      ok: false,
      reason: 'invalid_secret_code',
      existingGoogleEmail: existing,
      incomingGoogleEmail: incoming,
      message: 'رمز الدخول الخاص غير صحيح. يرجى التحقق من الرمز وإعادة المحاولة.',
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
      reason: 'mismatch_requires_code' | 'invalid_secret_code';
      existingGoogleEmail: string;
      incomingGoogleEmail: string;
      message: string;
    };

export function resolveStaffPasswordLoginRequirement(params: {
  existingGoogleEmail?: string | null;
  incomingGoogleEmail?: string | null;
  activeSessionGoogleEmail?: string | null;
  securityCode?: string | null;
}): StaffPasswordLoginResolution {
  const existing = normalizeGoogleEmail(params.existingGoogleEmail);
  const incoming = normalizeGoogleEmail(params.incomingGoogleEmail);
  const activeSession = normalizeGoogleEmail(params.activeSessionGoogleEmail);

  // First-time login (not yet linked to any Google account): MUST pick & bind a Google account
  if (!existing) {
    if (!incoming) {
      return {
        status: 'require_first_time_binding',
        message: STAFF_GOOGLE_REQUIRED_MESSAGE,
      };
    }
    const bound = evaluateStaffGoogleBinding({
      existingGoogleEmail: null,
      incomingGoogleEmail: incoming,
      securityCode: params.securityCode,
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
  // If user explicitly chose a Google account (e.g. switching linked Google), validate via evaluateStaffGoogleBinding
  if (incoming) {
    const res = evaluateStaffGoogleBinding({
      existingGoogleEmail: existing,
      incomingGoogleEmail: incoming,
      securityCode: params.securityCode,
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
        res.reason === 'invalid_secret_code' ? 'invalid_secret_code' : 'mismatch_requires_code',
      existingGoogleEmail: existing,
      incomingGoogleEmail: incoming,
      message: res.message,
    };
  }

  // Subsequent password login without switching Google account:
  // If an active browser Google session exists and belongs to a DIFFERENT email, guard against silent mismatch.
  if (activeSession && activeSession !== existing) {
    const res = evaluateStaffGoogleBinding({
      existingGoogleEmail: existing,
      incomingGoogleEmail: activeSession,
      securityCode: params.securityCode,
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
        res.reason === 'invalid_secret_code' ? 'invalid_secret_code' : 'mismatch_requires_code',
      existingGoogleEmail: existing,
      incomingGoogleEmail: activeSession,
      message: res.message,
    };
  }

  // Already linked and no conflicting Google session -> allow direct password login without prompting again
  return {
    status: 'allow_password_login',
    nextGoogleEmail: existing,
  };
}

