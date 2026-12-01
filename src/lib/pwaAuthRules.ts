import type {
  AccountChangeRequestStatus,
  AdminRole,
  FirestoreUserRole,
  TeacherChannelNotification,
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

export function canSendTeacherChannelNotification(params: {
  role: AdminRole;
  assignments?: Array<{ classId: number; sectionId: number | null; subjectId: number }>;
  classId: number;
  sectionId: number | null;
  subjectId: number | null;
}): boolean {
  if (params.role === 'owner' || params.role === 'supervisor') return true;
  if (params.role !== 'teacher') return false;
  const assigns = params.assignments ?? [];
  return assigns.some((a) => {
    if (a.classId !== params.classId) return false;
    if (params.subjectId !== null && a.subjectId !== params.subjectId) return false;
    if (a.sectionId === null) return true;
    return params.sectionId === a.sectionId;
  });
}

export function doesNotificationMatchStudent(
  notif: Pick<TeacherChannelNotification, 'classId' | 'sectionId'>,
  student: { classId: number; sectionId: number }
): boolean {
  if (Number(notif.classId) !== Number(student.classId)) return false;
  if (notif.sectionId === null || notif.sectionId === undefined) return true;
  return Number(notif.sectionId) === Number(student.sectionId);
}
