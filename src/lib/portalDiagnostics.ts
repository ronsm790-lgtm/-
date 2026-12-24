import { doc, getDocFromServer } from 'firebase/firestore';
import { auth, db, ensureAuthReady, testFirestoreConnection } from './firebase.ts';
import {
  formatFirebaseAuthErrorArabic,
  formatFirestorePermissionErrorArabic,
  normalizePortalRole,
} from './pwaAuthRules.ts';

export type DiagnosticCategory = 'ok' | 'network_auth' | 'rules_collection' | 'user_doc_fields';

export interface DiagnosticCheckItem {
  id: string;
  label: string;
  status: 'pass' | 'warn' | 'fail';
  detail: string;
}

export interface PortalDiagnosticsReport {
  checkedAt: string;
  category: DiagnosticCategory;
  headline: string;
  checks: DiagnosticCheckItem[];
}

export async function runPortalDiagnostics(params: {
  username?: string | null;
  role?: string | null;
}): Promise<PortalDiagnosticsReport> {
  const checks: DiagnosticCheckItem[] = [];
  const hostname = typeof window !== 'undefined' ? window.location.hostname : '';
  const online = typeof navigator !== 'undefined' ? navigator.onLine : true;

  // 1. Network & domain check
  checks.push({
    id: 'network',
    label: 'الاتصال بالشبكة والنطاق',
    status: online ? 'pass' : 'fail',
    detail: online
      ? `متصل (${hostname || 'local'})`
      : 'المتصفح غير متصل بالإنترنت حالياً.',
  });

  if (!online) {
    return {
      checkedAt: new Date().toISOString(),
      category: 'network_auth',
      headline: 'المشكلة من الشبكة/الإنترنت: الجهاز غير متصل بالإنترنت حالياً.',
      checks,
    };
  }

  // 2. Firebase Auth session & ID token refresh
  await ensureAuthReady();
  const fbUser = auth.currentUser;
  if (!fbUser) {
    checks.push({
      id: 'auth',
      label: 'جلسة حساب Google',
      status: 'fail',
      detail: 'لا توجد جلسة Google Auth نشطة حالياً (auth.currentUser فارغ).',
    });
    return {
      checkedAt: new Date().toISOString(),
      category: 'network_auth',
      headline:
        'المشكلة من المصادقة (Auth): جلسة Google غير نشطة، لذلك سترفض قاعدة البيانات أي حفظ أو نشر.',
      checks,
    };
  }

  let tokenOk = false;
  try {
    await fbUser.getIdToken(true);
    tokenOk = true;
    checks.push({
      id: 'auth',
      label: 'جلسة حساب Google',
      status: fbUser.emailVerified ? 'pass' : 'warn',
      detail: `${fbUser.email || fbUser.uid} · ${fbUser.emailVerified ? 'البريد موثق' : 'البريد غير موثق'}`,
    });
  } catch (err) {
    checks.push({
      id: 'auth',
      label: 'جلسة حساب Google',
      status: 'fail',
      detail: formatFirebaseAuthErrorArabic(err, { hostname, online }),
    });
    return {
      checkedAt: new Date().toISOString(),
      category: 'network_auth',
      headline:
        'المشكلة من الشبكة/مصادقة Google: تعذر تحديث رمز الدخول (ID Token). تحقق من VPN أو DNS أو النطاقات المصرح بها.',
      checks,
    };
  }

  // 3. Firestore server reachability
  const conn = await testFirestoreConnection();
  if (!conn.ok) {
    checks.push({
      id: 'firestore_conn',
      label: 'الاتصال بقاعدة البيانات (Firestore)',
      status: 'fail',
      detail: conn.error || 'تعذر الوصول إلى الخادم.',
    });
    return {
      checkedAt: new Date().toISOString(),
      category: 'network_auth',
      headline: 'المشكلة من الاتصال بقاعدة البيانات Firestore أو قواعد test/connection.',
      checks,
    };
  }
  checks.push({
    id: 'firestore_conn',
    label: 'الاتصال بقاعدة البيانات (Firestore)',
    status: 'pass',
    detail: `متصل (${conn.latencyMs}ms)`,
  });

  // 4. Probe admins/{uid}
  let adminDocExists = false;
  let adminDocActive = false;
  let adminDocRole = '';
  let adminDocDenied = false;
  try {
    const adminSnap = await getDocFromServer(doc(db, 'admins', fbUser.uid));
    if (adminSnap.exists()) {
      const data = adminSnap.data() as Record<string, unknown>;
      adminDocExists = true;
      adminDocActive = data.active === true;
      adminDocRole = String(data.role || '');
      checks.push({
        id: 'admins_doc',
        label: `سجل الإدارة (admins/${fbUser.uid.slice(0, 6)}…)`,
        status: adminDocActive && normalizePortalRole(adminDocRole) !== 'unknown' ? 'pass' : 'warn',
        detail: `role=${adminDocRole || 'غير محدد'} · active=${String(adminDocActive)}`,
      });
    } else {
      checks.push({
        id: 'admins_doc',
        label: 'سجل الإدارة (admins/{uid})',
        status: 'warn',
        detail: 'غير موجود (سيُعتمد على سجل users/staff_{username} إذا كان موثقاً).',
      });
    }
  } catch (err) {
    adminDocDenied = true;
    checks.push({
      id: 'admins_doc',
      label: 'سجل الإدارة (admins/{uid})',
      status: 'fail',
      detail: formatFirestorePermissionErrorArabic(err, { action: 'قراءة وثيقة admins', role: params.role }),
    });
  }

  // 5. Probe users/staff_{username}
  const cleanUsername = String(params.username || '').trim().toLowerCase();
  let staffDocIssue = false;
  let rulesIssue = adminDocDenied;
  if (cleanUsername) {
    const staffId = `staff_${cleanUsername}`;
    try {
      const staffSnap = await getDocFromServer(doc(db, 'users', staffId));
      if (!staffSnap.exists()) {
        staffDocIssue = true;
        checks.push({
          id: 'staff_doc',
          label: `وثيقة الحساب (users/${staffId})`,
          status: 'fail',
          detail: 'الوثيقة غير موجودة في مجموعة users.',
        });
      } else {
        const d = staffSnap.data() as Record<string, unknown>;
        const roleVal = String(d.role || '').trim();
        const isActiveVal = d.isActive === true;
        const linkedUid = String(d.linkedGoogleUid || '').trim();
        const linkedEmail = String(d.linkedGoogleEmail || '').trim().toLowerCase();
        const currentEmail = String(fbUser.email || '').trim().toLowerCase();
        const uidMatches = Boolean(linkedUid && linkedUid === fbUser.uid);
        const emailMatches = Boolean(!linkedUid && linkedEmail && linkedEmail === currentEmail);
        const missing: string[] = [];
        if (normalizePortalRole(roleVal) === 'unknown') missing.push('role');
        if (!isActiveVal) missing.push('isActive=true');
        if (!uidMatches && !emailMatches) missing.push('linkedGoogleUid/Email');
        if (missing.length > 0) {
          staffDocIssue = true;
          checks.push({
            id: 'staff_doc',
            label: `وثيقة الحساب (users/${staffId})`,
            status: 'fail',
            detail: `حقول ناقصة أو غير مطابقة: ${missing.join('، ')}`,
          });
        } else {
          checks.push({
            id: 'staff_doc',
            label: `وثيقة الحساب (users/${staffId})`,
            status: 'pass',
            detail: `role=${roleVal} · isActive=true · ${uidMatches ? 'مطابقة UID' : 'مطابقة Email'}`,
          });
        }
      }
    } catch (err) {
      rulesIssue = true;
      checks.push({
        id: 'staff_doc',
        label: `وثيقة الحساب (users/${staffId})`,
        status: 'fail',
        detail: formatFirestorePermissionErrorArabic(err, { action: 'قراءة وثيقة users', role: params.role }),
      });
    }
  }

  // 6. Final classification
  if (rulesIssue) {
    return {
      checkedAt: new Date().toISOString(),
      category: 'rules_collection',
      headline: 'المشكلة من قواعد Firestore أو اسم المجموعة: تم رفض القراءة رغم وجود جلسة Google صالحة.',
      checks,
    };
  }
  if (!tokenOk || !fbUser.emailVerified) {
    return {
      checkedAt: new Date().toISOString(),
      category: 'network_auth',
      headline: 'المشكلة من مصادقة Google: البريد غير موثق أو رمز الدخول غير صالح.',
      checks,
    };
  }
  if (staffDocIssue && !(adminDocExists && adminDocActive)) {
    return {
      checkedAt: new Date().toISOString(),
      category: 'user_doc_fields',
      headline: 'المشكلة من حقول وثيقة المستخدم: راجع role أو isActive أو ربط linkedGoogleUid / linkedGoogleEmail.',
      checks,
    };
  }

  return {
    checkedAt: new Date().toISOString(),
    category: 'ok',
    headline: 'جميع الفحوصات سليمة: الشبكة وجلسة Google ووثائق الصلاحيات جاهزة للنشر والحفظ.',
    checks,
  };
}
