import { normalizeArabicIndicDigits } from './gradeRules.ts';

export interface AdminOwnerConfig {
  ownerEmail: string | null;
  ownerUid: string | null;
  ownerUsername: string;
  previousOwnerEmail?: string | null;
  updatedAt: string;
}

export function normalizeNationalId(raw: string): string {
  return normalizeArabicIndicDigits(String(raw || '')).replace(/\s+/g, '').trim();
}

export function sanitizeDocIdSegment(raw: string, fallback = 'item'): string {
  const normalized = normalizeArabicIndicDigits(String(raw || '')).trim();
  const safe = normalized.replace(/[^a-zA-Z0-9_\-]/g, '_').replace(/_+/g, '_').replace(/^_+|_+$/g, '');
  return safe || fallback;
}

export function normalizeAcademicYearKey(
  yearLabelOrId: string | number | null | undefined,
  fallbackYearId?: number | null
): string {
  if (typeof yearLabelOrId === 'number' && Number.isFinite(yearLabelOrId) && yearLabelOrId > 0) {
    return `y${Math.trunc(yearLabelOrId)}`;
  }
  const raw = normalizeArabicIndicDigits(String(yearLabelOrId || '')).trim();
  const yearsMatch = raw.match(/(\d{4})\D+(\d{4})/);
  if (yearsMatch) {
    return `${yearsMatch[1]}-${yearsMatch[2]}`;
  }
  const safe = raw.replace(/[^a-zA-Z0-9_\-]/g, '-').replace(/-+/g, '-').replace(/^-+|-+$/g, '');
  if (safe) {
    return safe.slice(0, 32);
  }
  if (fallbackYearId && Number.isFinite(fallbackYearId) && fallbackYearId > 0) {
    return `y${Math.trunc(fallbackYearId)}`;
  }
  return 'y1';
}

export function buildStudentCompositeDocId(
  nationalId: string,
  yearLabelOrId: string | number | null | undefined,
  fallbackYearId?: number | null
): string {
  const safeCode = sanitizeDocIdSegment(normalizeNationalId(nationalId), 'student');
  const yearKey = normalizeAcademicYearKey(yearLabelOrId, fallbackYearId);
  return `${safeCode.slice(0, 88)}_${yearKey}`;
}

export function buildStudentYearMapKey(yearId: number | string, inquiryCode: string): string {
  const yr = Number(yearId) || 1;
  return `${yr}::${normalizeNationalId(inquiryCode)}`;
}

export function doesStudentExistInYear(
  existingStudents: Array<{ inquiryCode: string; academicYearId: number; id?: number }>,
  inquiryCode: string,
  academicYearId: number,
  excludeStudentId?: number | null
): boolean {
  const norm = normalizeNationalId(inquiryCode);
  if (!norm) return false;
  return existingStudents.some(
    (s) =>
      s.academicYearId === academicYearId &&
      normalizeNationalId(s.inquiryCode) === norm &&
      (excludeStudentId === undefined || excludeStudentId === null || s.id !== excludeStudentId)
  );
}

export function isOwnerAuthorizedByConfig(params: {
  email?: string | null;
  uid?: string | null;
  emailVerified?: boolean;
  config?: AdminOwnerConfig | null;
  adminDoc?: { active?: boolean; role?: string | null; email?: string | null } | null;
  bootstrapEmail?: string;
}): boolean {
  if (!params.emailVerified) return false;
  const email = String(params.email || '').trim().toLowerCase();
  const uid = String(params.uid || '').trim();
  if (!uid && !email) return false;

  const cfg = params.config;
  if (cfg) {
    const cfgUid = String(cfg.ownerUid || '').trim();
    const cfgEmail = String(cfg.ownerEmail || '').trim().toLowerCase();
    // If manager explicitly unlinked Google, neither old nor arbitrary emails can bypass as owner
    if (!cfgUid && !cfgEmail) {
      return false;
    }
    if (cfgUid && uid === cfgUid) {
      return true;
    }
    if (!cfgUid && cfgEmail && email === cfgEmail) {
      return true;
    }
    // Strict revocation: if owner in config switched to another UID/email, do NOT treat stale admin doc or bootstrap email as owner
    if (params.adminDoc?.active === true && params.adminDoc.role === 'supervisor') {
      return false;
    }
    return false;
  }

  // Bootstrap fallback ONLY when settings/adminConfig does not exist yet
  if (params.adminDoc?.active === true && params.adminDoc.role === 'owner') {
    return true;
  }
  const boot = String(params.bootstrapEmail || '').trim().toLowerCase();
  return Boolean(boot && email && email === boot);
}

export function isStaffOrOwnerAuthorizedByConfig(params: {
  email?: string | null;
  uid?: string | null;
  emailVerified?: boolean;
  config?: AdminOwnerConfig | null;
  adminDoc?: { active?: boolean; role?: string | null; email?: string | null } | null;
  bootstrapEmail?: string;
}): 'owner' | 'supervisor' | null {
  if (!params.emailVerified) return null;
  if (isOwnerAuthorizedByConfig(params)) return 'owner';
  if (params.adminDoc?.active === true) {
    if (params.adminDoc.role === 'supervisor') return 'supervisor';
    if (params.adminDoc.role === 'owner' && !params.config) return 'owner';
  }
  return null;
}
