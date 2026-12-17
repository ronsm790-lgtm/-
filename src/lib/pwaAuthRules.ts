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

export function mapAdminRoleToUsersRole(role: AdminRole): FirestoreUserRole {
  if (role === 'owner') return 'admin';
  if (role === 'supervisor') return 'assistant';
  return 'teacher';
}

export function canAccessAttendanceFeature(role: AdminRole | 'student' | 'parent'): boolean {
  return role === 'owner' || role === 'supervisor';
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
