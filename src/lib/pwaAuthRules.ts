import type {
  AccountChangeRequestStatus,
  AdminRole,
  FirestoreUserRole,
} from '../types/school.ts';

export interface GoogleBindingEvaluation {
  decision: 'allow_bind' | 'allow_login' | 'require_account_change_request';
  maskedExistingEmail: string | null;
}

export function maskEmailForDisplay(email?: string | null): string | null {
  const clean = String(email || '').trim();
  if (!clean || !clean.includes('@')) return null;
  const [local, domain] = clean.split('@');
  if (!local || !domain) return null;
  const prefix = local.slice(0, Math.min(2, local.length));
  return `${prefix}${'*'.repeat(Math.max(3, local.length - prefix.length))}@${domain}`;
}

export function normalizeNationalIdInput(raw: string): string {
  const arabicIndic = '٠١٢٣٤٥٦٧٨٩';
  const easternIndic = '۰۱۲۳۴۵۶۷۸۹';
  let out = String(raw || '');
  for (let i = 0; i < 10; i++) {
    out = out.replaceAll(arabicIndic[i], String(i)).replaceAll(easternIndic[i], String(i));
  }
  return out.replace(/[\s\u200B-\u200F\u202A-\u202E\uFEFF\u061C]+/g, '').trim();
}

export function evaluateStudentGoogleBinding(params: {
  existingLinkedUid?: string | null;
  existingLinkedEmail?: string | null;
  incomingGoogleUid?: string | null;
  incomingGoogleEmail?: string | null;
}): GoogleBindingEvaluation {
  const existingUid = String(params.existingLinkedUid || '').trim();
  const existingEmail = String(params.existingLinkedEmail || '').trim().toLowerCase();
  const incomingUid = String(params.incomingGoogleUid || '').trim();
  const incomingEmail = String(params.incomingGoogleEmail || '').trim().toLowerCase();

  if (!existingUid && !existingEmail) {
    return {
      decision: 'allow_bind',
      maskedExistingEmail: null,
    };
  }

  if (existingUid && incomingUid && existingUid === incomingUid) {
    return {
      decision: 'allow_login',
      maskedExistingEmail: maskEmailForDisplay(existingEmail),
    };
  }

  if (!existingUid && existingEmail && incomingEmail && existingEmail === incomingEmail) {
    return {
      decision: 'allow_login',
      maskedExistingEmail: maskEmailForDisplay(existingEmail),
    };
  }

  return {
    decision: 'require_account_change_request',
    maskedExistingEmail: maskEmailForDisplay(existingEmail),
  };
}

export function isSafeImageSource(url: string): boolean {
  const trimmed = String(url || '').trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('https://')) return true;
  if (trimmed.startsWith('/')) return true;
  return /^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/i.test(trimmed);
}

export function validateAccountChangeRequestInput(params: {
  nationalId: string;
  newGoogleUid: string;
  newGoogleEmail: string;
  nationalIdImageUrl: string;
  selfieImageUrl: string;
}): { valid: boolean; error?: string } {
  const nid = normalizeNationalIdInput(params.nationalId);
  if (!nid || nid.length < 4) {
    return { valid: false, error: 'رقم البطاقة الوطنية غير صالح.' };
  }
  if (!String(params.newGoogleUid || '').trim() || !String(params.newGoogleEmail || '').trim()) {
    return { valid: false, error: 'بيانات حساب Google الجديد مطلوبة لإكمال الطلب.' };
  }
  if (!isSafeImageSource(params.nationalIdImageUrl)) {
    return { valid: false, error: 'يرجى رفع صورة واضحة وصالحة للبطاقة الوطنية.' };
  }
  if (!isSafeImageSource(params.selfieImageUrl)) {
    return { valid: false, error: 'يرجى رفع صورة شخصية حديثة وواضحة للطالب.' };
  }
  return { valid: true };
}

export function formatArabicRequestStatus(status: AccountChangeRequestStatus): string {
  if (status === 'pending') return 'قيد المراجعة';
  if (status === 'approved') return 'تمت الموافقة';
  return 'مرفوض';
}

export type NormalizedPortalRole = 'owner' | 'assistant' | 'teacher' | 'student' | 'unknown';

export function normalizePortalRole(rawRole?: string | null): NormalizedPortalRole {
  const clean = String(rawRole || '').trim().toLowerCase();
  if (clean === 'owner' || clean === 'admin' || clean === 'principal') return 'owner';
  if (clean === 'supervisor' || clean === 'assistant' || clean === 'vice_principal') return 'assistant';
  if (clean === 'teacher') return 'teacher';
  if (clean === 'student') return 'student';
  return 'unknown';
}

export function isManagementPortalRole(rawRole?: string | null): boolean {
  const role = normalizePortalRole(rawRole);
  return role === 'owner' || role === 'assistant';
}

export function getArabicRoleLabel(rawRole?: string | null): string {
  const role = normalizePortalRole(rawRole);
  if (role === 'owner') return 'المدير';
  if (role === 'assistant') return 'المعاون';
  if (role === 'teacher') return 'المدرس';
  if (role === 'student') return 'الطالب';
  return 'المستخدم';
}

export function mapAdminRoleToUsersRole(role: AdminRole | string): FirestoreUserRole {
  const normalized = normalizePortalRole(role);
  if (normalized === 'owner') return 'admin';
  if (normalized === 'assistant') return 'assistant';
  if (normalized === 'student') return 'student';
  return 'teacher';
}

export function mapRoleToAdminDocRole(role: AdminRole | string): 'owner' | 'supervisor' {
  return normalizePortalRole(role) === 'owner' ? 'owner' : 'supervisor';
}

export function canAccessAttendanceFeature(role: AdminRole | 'student' | 'parent' | string): boolean {
  return isManagementPortalRole(role);
}

export type PublishReadinessReason =
  | 'ready'
  | 'offline_queued'
  | 'unauthenticated'
  | 'email_unverified'
  | 'inactive_account'
  | 'google_link_mismatch'
  | 'missing_role_doc'
  | 'unauthorized_role';

export interface PublishReadinessResult {
  ready: boolean;
  reason: PublishReadinessReason;
  verifiedVia?: 'owner' | 'admins_doc' | 'staff_doc' | 'offline';
  message?: string;
}

/**
 * Verifies real Firebase Auth & Firestore RBAC readiness before publishing an announcement
 * so the UI never relies solely on a cosmetic badge like "صلاحية الإدارة".
 */
export function evaluateAnnouncementPublishReadiness(params: {
  role?: string | null;
  username?: string | null;
  authUid?: string | null;
  emailVerified?: boolean;
  isBootstrappedOwner?: boolean;
  adminDoc?: { active?: boolean; role?: string | null } | null;
  staffDoc?: {
    role?: string | null;
    isActive?: boolean;
    linkedGoogleUid?: string | null;
  } | null;
  offline?: boolean;
}): PublishReadinessResult {
  const normalizedRole = normalizePortalRole(params.role);
  if (normalizedRole !== 'owner' && normalizedRole !== 'assistant' && normalizedRole !== 'teacher') {
    return {
      ready: false,
      reason: 'unauthorized_role',
      message: 'هذا الحساب لا يملك صلاحية النشر في الصفحة الرئيسية.',
    };
  }

  if (params.offline) {
    return {
      ready: true,
      reason: 'offline_queued',
      verifiedVia: 'offline',
    };
  }

  const uid = String(params.authUid || '').trim();
  if (!uid) {
    return {
      ready: false,
      reason: 'unauthenticated',
      message:
        'جلسة حساب Google غير نشطة حالياً. يرجى تسجيل الدخول بحساب Google المرتبط بحسابك ثم إعادة المحاولة.',
    };
  }

  if (!params.emailVerified) {
    return {
      ready: false,
      reason: 'email_unverified',
      message:
        'بريد حساب Google الحالي غير موثق. يرجى تسجيل الدخول بحساب Google موثق ثم إعادة المحاولة.',
    };
  }

  if (params.isBootstrappedOwner) {
    return {
      ready: true,
      reason: 'ready',
      verifiedVia: 'owner',
    };
  }

  // Active admins/{uid} doc authorizes owner/assistant immediately
  if (params.adminDoc && params.adminDoc.active === true) {
    const adminDocRole = normalizePortalRole(params.adminDoc.role);
    if (adminDocRole === 'owner' || adminDocRole === 'assistant') {
      return {
        ready: true,
        reason: 'ready',
        verifiedVia: 'admins_doc',
      };
    }
  }

  // Otherwise check trusted users/staff_{username} record linked to the current Google UID
  if (params.staffDoc) {
    if (params.staffDoc.isActive === false) {
      return {
        ready: false,
        reason: 'inactive_account',
        message: 'حسابك الوظيفي معطّل حالياً في النظام. يرجى مراجعة مدير المدرسة لتفعيله.',
      };
    }
    const staffRole = normalizePortalRole(params.staffDoc.role);
    const linkedUid = String(params.staffDoc.linkedGoogleUid || '').trim();
    if (!linkedUid || linkedUid !== uid) {
      return {
        ready: false,
        reason: 'google_link_mismatch',
        message:
          'حساب Google المسجل حالياً غير مرتبط أو غير مطابق لحسابك الوظيفي. يرجى ربط حساب Google من إعدادات الدخول أو مراجعة مدير المدرسة.',
      };
    }
    if (staffRole === 'owner' || staffRole === 'assistant' || staffRole === 'teacher') {
      return {
        ready: true,
        reason: 'ready',
        verifiedVia: 'staff_doc',
      };
    }
  }

  return {
    ready: false,
    reason: 'missing_role_doc',
    message:
      'بيانات الصلاحية لحسابك غير مكتملة في قاعدة البيانات (لم يتم ربط الدور بحساب Google بعد). يرجى إعادة تسجيل الدخول بحساب Google المرتبط أو التواصل مع مدير المدرسة لتحديث الحساب.',
  };
}

export function formatFirestorePermissionErrorArabic(
  error: unknown,
  context?: { action?: string; role?: string | null }
): string {
  const rawCode =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code || '').toLowerCase()
      : '';
  const rawMsg = error instanceof Error ? error.message : String(error || '');
  const lowerMsg = rawMsg.toLowerCase();
  const actionLabel = context?.action || 'تنفيذ العملية';
  const roleLabel = context?.role ? ` (${getArabicRoleLabel(context.role)})` : '';

  if (rawCode === 'unauthenticated' || lowerMsg.includes('unauthenticated')) {
    return 'انتهت جلسة حساب Google أو لم يتم تسجيل الدخول بها. يرجى إعادة تسجيل الدخول بحساب Google المرتبط ثم إعادة المحاولة.';
  }

  if (
    rawCode === 'permission-denied' ||
    lowerMsg.includes('missing or insufficient permissions') ||
    lowerMsg.includes('permission_denied') ||
    lowerMsg.includes('permission-denied') ||
    lowerMsg.includes('insufficient permissions')
  ) {
    return `تعذر ${actionLabel}${roleLabel} بسبب عدم اكتمال صلاحية الوصول في قاعدة البيانات أو عدم مطابقة حساب Google المرتبط بالحساب الوظيفي. يرجى التأكد من تسجيل الدخول بحساب Google الصحيح المرتبط بحسابك، وإذا استمرت المشكلة فاطلب من مدير المدرسة تحديث ربط حسابك وتفعيل الدور.`;
  }

  if (rawCode === 'resource-exhausted' || lowerMsg.includes('quota exceeded')) {
    return 'تم تجاوز حصة القراءة/الكتابة اليومية لقاعدة البيانات مؤقتاً. يرجى المحاولة لاحقاً.';
  }

  if (rawCode === 'unavailable' || lowerMsg.includes('client is offline') || lowerMsg.includes('network')) {
    return 'الاتصال بالإنترنت غير متوفر حالياً. يرجى التحقق من الشبكة والمحاولة مرة أخرى.';
  }

  if (rawMsg && !/^[a-z0-9_.\s-]+$/i.test(rawMsg.trim())) {
    return rawMsg;
  }

  return `تعذر ${actionLabel}${roleLabel}. يرجى إعادة المحاولة بعد التأكد من الاتصال وحالة جلسة حساب Google.`;
}

export function formatFirebaseAuthErrorArabic(
  error: unknown,
  context?: { hostname?: string | null; online?: boolean }
): string {
  const rawCode =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code || '').toLowerCase()
      : '';
  const rawMsg = error instanceof Error ? error.message : String(error || '');
  const lowerMsg = rawMsg.toLowerCase();
  const host = String(context?.hostname || '').trim() || 'montazar-portal.ronsm790.workers.dev';

  if (
    context?.online === false ||
    rawCode === 'auth/network-request-failed' ||
    lowerMsg.includes('auth/network-request-failed') ||
    lowerMsg.includes('network-request-failed')
  ) {
    return `تعذر الاتصال بخدمة تسجيل الدخول من Google (auth/network-request-failed). يرجى التحقق من اتصال الإنترنت، وإيقاف أي VPN أو حظر DNS مؤقتاً، ثم التأكد من تحديث الصفحة (لتحديث ذاكرة الخدمة Service Worker) وإضافة النطاق (${host}) ضمن Authorized Domains في Firebase Authentication.`;
  }

  if (rawCode === 'auth/unauthorized-domain' || lowerMsg.includes('unauthorized-domain')) {
    return `النطاق الحالي (${host}) غير مُصرّح به لتسجيل الدخول بـ Google. يرجى إضافته في Firebase Console → Authentication → Settings → Authorized domains.`;
  }

  if (rawCode === 'auth/popup-blocked' || lowerMsg.includes('popup-blocked')) {
    return 'تم حظر نافذة تسجيل الدخول المنبثقة من المتصفح. يرجى السماح بالنوافذ المنبثقة لهذا الموقع ثم إعادة المحاولة.';
  }

  if (
    rawCode === 'auth/popup-closed-by-user' ||
    rawCode === 'auth/cancelled-popup-request' ||
    lowerMsg.includes('popup-closed-by-user') ||
    lowerMsg.includes('cancelled-popup-request')
  ) {
    return 'تم إغلاق نافذة اختيار حساب Google قبل إتمام التحقق. يرجى إعادة المحاولة واختيار الحساب.';
  }

  if (rawCode === 'auth/configuration-not-found' || lowerMsg.includes('configuration_not_found')) {
    return 'يرجى تفعيل مزود تسجيل الدخول بـ Google في إعدادات Firebase Authentication للمشروع أولاً.';
  }

  if (rawCode === 'auth/user-disabled' || lowerMsg.includes('user-disabled')) {
    return 'تم تعطيل حساب Google هذا في نظام المصادقة. يرجى مراجعة مدير المدرسة.';
  }

  if (rawCode === 'auth/operation-not-allowed' || lowerMsg.includes('operation-not-allowed')) {
    return 'تسجيل الدخول بـ Google غير مفعّل حالياً في Firebase Console. يرجى تفعيله من Authentication → Sign-in method.';
  }

  if (rawCode === 'auth/too-many-requests' || lowerMsg.includes('too-many-requests')) {
    return 'تم تنفيذ محاولات دخول متكررة خلال وقت قصير. يرجى الانتظار دقيقة ثم إعادة المحاولة.';
  }

  if (rawCode === 'auth/invalid-credential' || lowerMsg.includes('invalid-credential')) {
    return 'بيانات التحقق من حساب Google غير صالحة أو منتهية الصلاحية. يرجى إعادة تسجيل الدخول.';
  }

  if (rawMsg && !/^[a-z0-9_.\s/:()-]+$/i.test(rawMsg.trim())) {
    return rawMsg;
  }

  return 'تعذر إتمام تسجيل الدخول بحساب Google. يرجى التحقق من اتصال الإنترنت وإعادة المحاولة.';
}

export function isPlaceholderStudentName(name?: string | null): boolean {
  const clean = String(name || '').trim();
  if (!clean || clean.length < 2) return true;
  return clean === 'طالب' || clean === 'طالب جديد';
}

export interface ApprovedStudentValidationResult {
  valid: boolean;
  inquiryCode: string;
  fullName: string;
  classId: number;
  sectionId: number;
  academicYearId: number;
}

/**
 * Strictly validates that a Firestore student document represents a genuine,
 * admin-approved student record and NOT a skeleton/partial/placeholder doc.
 */
export function validateApprovedStudentCandidate(
  data: Record<string, unknown> | null | undefined,
  docId?: string
): ApprovedStudentValidationResult {
  if (!data || typeof data !== 'object') {
    return { valid: false, inquiryCode: '', fullName: '', classId: 0, sectionId: 0, academicYearId: 0 };
  }
  const explicitCode = normalizeNationalIdInput(String(data.inquiryCode || data.nationalId || ''));
  const docCode = docId && !docId.startsWith('student_')
    ? normalizeNationalIdInput(docId.split('_')[0] || '')
    : '';
  const inquiryCode = explicitCode || docCode;
  const fullName = String(data.fullName || data.name || '').trim();
  const classId = Number(data.classId);
  const sectionId = Number(data.sectionId);
  const academicYearId = Number(data.academicYearId) || 1;

  const valid =
    Boolean(explicitCode) &&
    Boolean(inquiryCode) &&
    !isPlaceholderStudentName(fullName) &&
    Number.isFinite(classId) &&
    classId >= 1 &&
    Number.isFinite(sectionId) &&
    sectionId >= 1;

  return {
    valid,
    inquiryCode,
    fullName,
    classId: Number.isFinite(classId) ? classId : 0,
    sectionId: Number.isFinite(sectionId) ? sectionId : 0,
    academicYearId,
  };
}

export function pickBestApprovedStudentRecord<
  T extends { isActive: boolean; academicYearId: number }
>(candidates: T[], targetYearId?: number | null): T | null {
  if (!candidates || candidates.length === 0) return null;
  const pool = targetYearId
    ? candidates.filter((c) => c.academicYearId === targetYearId)
    : candidates;
  if (pool.length === 0) return null;
  const sorted = [...pool].sort((a, b) => {
    if (a.isActive !== b.isActive) return a.isActive ? -1 : 1;
    return (b.academicYearId || 0) - (a.academicYearId || 0);
  });
  return sorted[0] ?? null;
}
