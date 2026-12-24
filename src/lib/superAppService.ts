import {
  collection,
  deleteDoc,
  doc,
  query,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import {
  auth,
  db,
  firestoreCommitOfflineSafe,
  handleFirestoreError,
  isClientOffline,
  OperationType,
  resilientGetDoc,
  resilientGetDocs,
  uploadVerificationImage,
} from './firebase.ts';
import { getStudentFromFirestore } from './firestoreService.ts';
import { loadSchoolStructure } from './firestoreStore.ts';
import { resolveDefaultAcademicYear } from './academicYearRules.ts';
import {
  GENERIC_NOTIFICATION_PLACEHOLDER_BODY,
  getGenericNotificationTitle,
} from './notificationRules.ts';
import { emitAppNotification } from './notificationsService.ts';
import {
  getLocalKvSync,
  getSectionSyncCursor,
  removeLocalKv,
  setLocalKv,
  setSectionSyncCursor,
} from './localDbCache.ts';
import {
  loadOfflineScopedData,
  saveOfflineScopedData,
} from './offlineCache.ts';
import {
  collectDeletedIdsSince,
  isPersistentSessionValid,
  mergeDeltaRecords,
  normalizePersistentStudentSession,
  shouldSyncSection,
} from './smartSyncEngine.ts';
import {
  bumpSyncMetaSection,
  bumpSyncMetaSections,
  fetchSyncMetaFromFirestore,
  subscribeToSyncMeta,
} from './syncMetaService.ts';
import {
  evaluateStudentGoogleBinding,
  isPlaceholderStudentName,
  mapAdminRoleToUsersRole,
  normalizeNationalIdInput,
  validateAccountChangeRequestInput,
  validateApprovedStudentCandidate,
} from './pwaAuthRules.ts';
import type {
  AccountChangeRequest,
  AdminRole,
  PortalUserDoc,
  StudentPersistentSession,
  SupportInquiry,
  SupportInquiryStatus,
} from '../types/school.ts';

const BOOTSTRAPPED_OWNER_EMAIL = 'ronsm799@gmail.com';
const STUDENT_SESSION_KEY = 'almuntadhar_pwa_student_session_v1';
const LOCAL_INQUIRIES_KEY = 'almuntadhar_support_inquiries_local_v1';
const LOCAL_INQUIRIES_EVENT = 'almuntadhar_support_inquiries_changed';

function isPermissionDeniedError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error);
  return msg.toLowerCase().includes('permission') || msg.includes('PERMISSION_DENIED');
}

export type AccountRequestsAccessState = 'ready' | 'unauthenticated' | 'unauthorized';

export async function getAccountRequestsAccessState(): Promise<AccountRequestsAccessState> {
  try {
    await auth.authStateReady();
  } catch {
    // ignore authStateReady error
  }
  const user = auth.currentUser;
  if (!user || !user.emailVerified) {
    return 'unauthenticated';
  }
  const email = (user.email || '').trim().toLowerCase();
  if (email === BOOTSTRAPPED_OWNER_EMAIL) {
    return 'ready';
  }
  try {
    const adminSnap = await resilientGetDoc(doc(db, 'admins', user.uid));
    if (adminSnap?.exists() && adminSnap.data()?.active === true) {
      return 'ready';
    }
  } catch {
    // fall through as unauthorized
  }
  return 'unauthorized';
}

export function getStoredStudentSession(): StudentPersistentSession | null {
  try {
    const kv = getLocalKvSync<StudentPersistentSession>(STUDENT_SESSION_KEY);
    const normKv = normalizePersistentStudentSession(kv);
    if (normKv) return normKv;
    const raw = window.localStorage.getItem(STUDENT_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StudentPersistentSession;
    const normParsed = normalizePersistentStudentSession(parsed);
    if (!normParsed) {
      clearStoredStudentSession();
      return null;
    }
    return normParsed;
  } catch {
    return null;
  }
}

export function saveStoredStudentSession(session: StudentPersistentSession): void {
  const normalized = normalizePersistentStudentSession(session);
  if (!normalized) return;
  setLocalKv(STUDENT_SESSION_KEY, normalized);
  try {
    window.localStorage.setItem(STUDENT_SESSION_KEY, JSON.stringify(normalized));
  } catch {
    // ignore storage quota errors
  }
}

export function clearStoredStudentSession(): void {
  removeLocalKv(STUDENT_SESSION_KEY);
  try {
    window.localStorage.removeItem(STUDENT_SESSION_KEY);
  } catch {
    // ignore
  }
}

export async function syncStaffUserToFirestoreUsers(staff: {
  username: string;
  fullName: string;
  role: AdminRole;
  isActive: boolean;
  googleEmail?: string | null;
  googleUid?: string | null;
}): Promise<void> {
  const cleanUsername = String(staff.username || '').trim().toLowerCase();
  if (!cleanUsername) return;
  const docId = `staff_${cleanUsername}`;
  const now = new Date().toISOString();
  const payload: Partial<PortalUserDoc> = {
    id: docId,
    role: mapAdminRoleToUsersRole(staff.role),
    fullName: String(staff.fullName || '').trim(),
    username: cleanUsername,
    isActive: staff.isActive !== false,
    updatedAt: now,
    ...(staff.googleEmail !== undefined
      ? { linkedGoogleEmail: staff.googleEmail ? staff.googleEmail.toLowerCase() : null }
      : {}),
    ...(staff.googleUid !== undefined
      ? { linkedGoogleUid: staff.googleUid || null }
      : {}),
  };
  try {
    await auth.authStateReady();
  } catch {
    // ignore
  }
  const fbUser = auth.currentUser;
  if (!fbUser || !fbUser.emailVerified) return;

  try {
    const refDoc = doc(db, 'users', docId);
    const snap = await resilientGetDoc(refDoc).catch(() => null);
    const existingData = snap?.exists() ? (snap.data() as Record<string, unknown>) : null;
    if (!existingData) {
      payload.createdAt = now;
    }
    await setDoc(refDoc, payload, { merge: true });

    const effectiveUid =
      String(staff.googleUid || '').trim() ||
      String(existingData?.linkedGoogleUid || '').trim();
    const effectiveEmail =
      String(staff.googleEmail || '').trim().toLowerCase() ||
      String(existingData?.linkedGoogleEmail || '').trim().toLowerCase();

    if (
      (staff.role === 'owner' || staff.role === 'supervisor') &&
      effectiveUid &&
      effectiveEmail &&
      (fbUser.email || '').trim().toLowerCase() === BOOTSTRAPPED_OWNER_EMAIL
    ) {
      const adminRef = doc(db, 'admins', effectiveUid);
      const adminSnap = await resilientGetDoc(adminRef).catch(() => null);
      const adminRole = staff.role === 'owner' ? 'owner' : 'supervisor';
      if (!adminSnap || !adminSnap.exists()) {
        await setDoc(adminRef, {
          uid: effectiveUid,
          email: effectiveEmail,
          role: adminRole,
          active: staff.isActive !== false,
        }).catch(() => {});
      } else {
        await setDoc(
          adminRef,
          {
            uid: effectiveUid,
            email: effectiveEmail,
            role: adminRole,
            active: staff.isActive !== false,
          },
          { merge: true }
        ).catch(() => {});
      }
    }
  } catch (err) {
    if (isPermissionDeniedError(err)) {
      handleFirestoreError(err, OperationType.WRITE, `users/${docId}`);
    }
  }
}

export async function syncStudentUserToFirestoreUsers(student: {
  inquiryCode: string;
  fullName: string;
  classId?: number;
  className?: string;
  sectionId?: number;
  sectionName?: string;
  parentWhatsapp?: string;
  isActive?: boolean;
}): Promise<void> {
  const cleanId = normalizeNationalIdInput(student.inquiryCode);
  const cleanName = String(student.fullName || '').trim();
  const classId = Number(student.classId);
  const sectionId = Number(student.sectionId);
  if (
    !cleanId ||
    isPlaceholderStudentName(cleanName) ||
    !Number.isFinite(classId) ||
    classId < 1 ||
    !Number.isFinite(sectionId) ||
    sectionId < 1
  ) {
    return;
  }
  try {
    await auth.authStateReady();
  } catch {
    // ignore
  }
  if (!auth.currentUser || !auth.currentUser.emailVerified) return;

  const docId = `student_${cleanId}`;
  const now = new Date().toISOString();
  const payload: Partial<PortalUserDoc> = {
    id: docId,
    role: 'student',
    fullName: cleanName,
    nationalId: cleanId,
    classId,
    ...(student.className ? { className: student.className } : {}),
    sectionId,
    ...(student.sectionName ? { sectionName: student.sectionName } : {}),
    ...(student.parentWhatsapp !== undefined
      ? { parentWhatsapp: String(student.parentWhatsapp || '').trim() }
      : {}),
    isActive: student.isActive !== false,
    updatedAt: now,
  };
  try {
    const refDoc = doc(db, 'users', docId);
    const snap = await resilientGetDoc(refDoc).catch(() => null);
    if (!snap || !snap.exists()) {
      payload.createdAt = now;
    }
    await setDoc(refDoc, payload, { merge: true });
  } catch (err) {
    if (isPermissionDeniedError(err)) {
      handleFirestoreError(err, OperationType.WRITE, `users/${docId}`);
    }
  }
}

export async function getStudentUserDoc(nationalId: string): Promise<PortalUserDoc | null> {
  const cleanId = normalizeNationalIdInput(nationalId);
  if (!cleanId) return null;

  const docId = `student_${cleanId}`;
  try {
    const snap = await resilientGetDoc(doc(db, 'users', docId));
    if (snap?.exists()) {
      return { id: snap.id, ...(snap.data() as Omit<PortalUserDoc, 'id'>) };
    }
    const q = query(
      collection(db, 'users'),
      where('role', '==', 'student'),
      where('nationalId', '==', cleanId)
    );
    const qSnap = await resilientGetDocs(q);
    if (qSnap && !qSnap.empty) {
      const first = qSnap.docs[0];
      return { id: first.id, ...(first.data() as Omit<PortalUserDoc, 'id'>) };
    }
    return null;
  } catch (err) {
    if (isPermissionDeniedError(err)) {
      handleFirestoreError(err, OperationType.GET, `users/${docId}`);
    }
    return null;
  }
}

export async function updateStudentParentWhatsapp(
  nationalId: string,
  parentWhatsapp: string
): Promise<{ offlineQueued: boolean }> {
  const cleanId = normalizeNationalIdInput(nationalId);
  if (!cleanId) return { offlineQueued: false };
  const cleanPhone = String(parentWhatsapp || '').trim();
  const now = new Date().toISOString();
  try {
    const [qSnap, legacySnap, userSnap] = await Promise.all([
      resilientGetDocs(query(collection(db, 'students'), where('inquiryCode', '==', cleanId))).catch(() => null),
      resilientGetDoc(doc(db, 'students', cleanId)).catch(() => null),
      resilientGetDoc(doc(db, 'users', `student_${cleanId}`)).catch(() => null),
    ]);

    const batch = writeBatch(db);
    let ops = 0;

    if (userSnap?.exists()) {
      batch.update(userSnap.ref, { parentWhatsapp: cleanPhone, updatedAt: now });
      ops++;
    }

    const updatedRefs = new Set<string>();
    qSnap?.forEach((d) => {
      if (validateApprovedStudentCandidate(d.data() as Record<string, unknown>, d.id).valid) {
        updatedRefs.add(d.ref.path);
        batch.update(d.ref, { parentWhatsapp: cleanPhone, updatedAt: now });
        ops++;
      }
    });
    if (
      legacySnap?.exists() &&
      !updatedRefs.has(legacySnap.ref.path) &&
      validateApprovedStudentCandidate(legacySnap.data() as Record<string, unknown>, legacySnap.id).valid
    ) {
      batch.update(legacySnap.ref, { parentWhatsapp: cleanPhone, updatedAt: now });
      ops++;
    }

    if (ops === 0) {
      return { offlineQueued: false };
    }
    const res = await firestoreCommitOfflineSafe(batch.commit());
    bumpSyncMetaSection('students');
    return res;
  } catch (err) {
    if (isPermissionDeniedError(err)) {
      handleFirestoreError(err, OperationType.WRITE, `users/student_${cleanId}`);
    }
    throw err;
  }
}

export type StudentGoogleAuthResult =
  | { status: 'not_found'; message: string }
  | { status: 'inactive'; message: string }
  | { status: 'authenticated'; session: StudentPersistentSession; firstTimeBound: boolean }
  | {
      status: 'mismatch_requires_verification';
      nationalId: string;
      studentName: string;
      className: string;
      sectionName: string;
      parentWhatsapp: string;
      previousGoogleUid: string | null;
      previousGoogleEmail: string | null;
      maskedExistingEmail: string | null;
      existingPendingRequest: AccountChangeRequest | null;
    };

export async function authenticateOrVerifyStudentGoogle(params: {
  nationalId: string;
  googleUid: string;
  googleEmail: string;
  googleDisplayName?: string;
}): Promise<StudentGoogleAuthResult> {
  const cleanId = normalizeNationalIdInput(params.nationalId);
  if (!cleanId) {
    return {
      status: 'not_found',
      message: 'يرجى إدخال رقم البطاقة الوطنية بشكل صحيح.',
    };
  }

  // Strictly look up ONLY admin-approved student records in `students` collection.
  // Prioritize the admin-designated current academic year when student exists across multiple years.
  const structure = await loadSchoolStructure().catch(() => null);
  const currentYearId = resolveDefaultAcademicYear(structure?.years)?.id ?? null;
  const student = await getStudentFromFirestore(cleanId, currentYearId);
  if (
    !student ||
    isPlaceholderStudentName(student.fullName) ||
    !Number.isFinite(Number(student.classId)) ||
    Number(student.classId) < 1 ||
    !Number.isFinite(Number(student.sectionId)) ||
    Number(student.sectionId) < 1
  ) {
    return {
      status: 'not_found',
      message:
        'رقم الهوية الوطنية غير مسجل في سجلات الطلبة المعتمدة لدى إدارة المدرسة. يرجى مراجعة الإدارة للتأكد من إدراج اسمك.',
    };
  }

  if (student.isActive === false) {
    return {
      status: 'inactive',
      message: 'حساب الطالب غير نشط حالياً. يرجى مراجعة إدارة المدرسة.',
    };
  }

  const realFullName = String(student.fullName).trim();
  const classId = Number(student.classId);
  const sectionId = Number(student.sectionId);
  const className = String(student.className || '').trim();
  const sectionName = String(student.sectionName || '').trim();
  const parentWhatsapp = String(student.parentWhatsapp || '').trim();

  // Check `users/student_${cleanId}` strictly for existing Google Lock binding metadata.
  const userDoc = await getStudentUserDoc(cleanId);

  const evaluation = evaluateStudentGoogleBinding({
    existingLinkedUid: userDoc?.linkedGoogleUid,
    existingLinkedEmail: userDoc?.linkedGoogleEmail,
    incomingGoogleUid: params.googleUid,
    incomingGoogleEmail: params.googleEmail,
  });

  if (evaluation.decision === 'require_account_change_request') {
    let existingPendingRequest: AccountChangeRequest | null = null;
    if (auth.currentUser?.emailVerified && auth.currentUser.uid === params.googleUid) {
      try {
        const q = query(
          collection(db, 'account_requests'),
          where('nationalId', '==', cleanId),
          where('newGoogleUid', '==', params.googleUid),
          where('status', '==', 'pending')
        );
        const snap = await resilientGetDocs(q);
        if (snap && !snap.empty) {
          const d = snap.docs[0];
          existingPendingRequest = { id: d.id, ...(d.data() as Omit<AccountChangeRequest, 'id'>) };
        }
      } catch {
        // ignore non-fatal lookup error
      }
    }

    return {
      status: 'mismatch_requires_verification',
      nationalId: cleanId,
      studentName: realFullName,
      className,
      sectionName,
      parentWhatsapp,
      previousGoogleUid: userDoc?.linkedGoogleUid || null,
      previousGoogleEmail: userDoc?.linkedGoogleEmail || null,
      maskedExistingEmail: evaluation.maskedExistingEmail,
      existingPendingRequest,
    };
  }

  const now = new Date().toISOString();
  const userDocId = `student_${cleanId}`;
  const updatedUserPayload: PortalUserDoc = {
    id: userDocId,
    role: 'student',
    fullName: realFullName,
    nationalId: cleanId,
    parentWhatsapp,
    classId,
    className,
    sectionId,
    sectionName,
    linkedGoogleUid: params.googleUid,
    linkedGoogleEmail: params.googleEmail.trim().toLowerCase(),
    googleLinkedAt: userDoc?.googleLinkedAt || now,
    isActive: true,
    createdAt: userDoc?.createdAt || now,
    updatedAt: now,
  };

  try {
    await setDoc(doc(db, 'users', userDocId), updatedUserPayload, { merge: true });
  } catch (err) {
    if (isPermissionDeniedError(err)) {
      handleFirestoreError(err, OperationType.WRITE, `users/${userDocId}`);
    }
  }

  const session: StudentPersistentSession = {
    nationalId: cleanId,
    studentId: student.id,
    fullName: realFullName,
    classId,
    className,
    sectionId,
    sectionName,
    googleUid: params.googleUid,
    googleEmail: params.googleEmail.trim().toLowerCase(),
    parentWhatsapp,
    loggedInAt: now,
  };
  saveStoredStudentSession(session);

  return {
    status: 'authenticated',
    session,
    firstTimeBound: evaluation.decision === 'allow_bind',
  };
}

export async function submitAccountChangeRequest(params: {
  nationalId: string;
  studentName: string;
  className: string;
  sectionName: string;
  previousGoogleUid: string | null;
  previousGoogleEmail: string | null;
  newGoogleUid: string;
  newGoogleEmail: string;
  newGoogleDisplayName: string;
  parentWhatsapp?: string;
  nationalIdImageFile: File;
  selfieImageFile: File;
  notes?: string;
}): Promise<AccountChangeRequest> {
  if (!auth.currentUser) {
    throw new Error('انتهت جلسة التحقق من حساب Google. يرجى إعادة تسجيل الدخول بحساب Google ثم إرسال الطلب.');
  }

  const cleanId = normalizeNationalIdInput(params.nationalId);
  const reqId = `req_${cleanId}_${Date.now()}`;

  const [nationalIdImageUrl, selfieImageUrl] = await Promise.all([
    uploadVerificationImage(params.nationalIdImageFile, reqId, 'national_id'),
    uploadVerificationImage(params.selfieImageFile, reqId, 'selfie'),
  ]);

  const check = validateAccountChangeRequestInput({
    nationalId: cleanId,
    newGoogleUid: params.newGoogleUid,
    newGoogleEmail: params.newGoogleEmail,
    nationalIdImageUrl,
    selfieImageUrl,
  });

  if (!check.valid) {
    throw new Error(check.error || 'يرجى استكمال جميع المستندات الثبوتية المطلوبة.');
  }

  const now = new Date().toISOString();
  const payload: AccountChangeRequest = {
    id: reqId,
    nationalId: cleanId,
    studentName: String(params.studentName || '').trim(),
    className: String(params.className || '').trim(),
    sectionName: String(params.sectionName || '').trim(),
    previousGoogleUid: params.previousGoogleUid || null,
    previousGoogleEmail: params.previousGoogleEmail || null,
    newGoogleUid: params.newGoogleUid.trim(),
    newGoogleEmail: params.newGoogleEmail.trim().toLowerCase(),
    newGoogleDisplayName: String(params.newGoogleDisplayName || params.newGoogleEmail).trim(),
    parentWhatsapp: String(params.parentWhatsapp || '').trim(),
    nationalIdImageUrl,
    selfieImageUrl,
    notes: String(params.notes || '').trim(),
    status: 'pending',
    rejectionReason: '',
    reviewedBy: null,
    reviewedAt: null,
    createdAt: now,
    updatedAt: now,
  };

  try {
    await setDoc(doc(db, 'account_requests', reqId), payload);
    bumpSyncMetaSection('admins');
    try {
      await emitAppNotification({
        category: 'account_request',
        title: getGenericNotificationTitle({ category: 'account_request', navigationTarget: 'account_requests' }),
        body: GENERIC_NOTIFICATION_PLACEHOLDER_BODY,
        recipientKey: 'admin',
        recipientRole: 'admin',
        targetKeys: ['admin'],
        navigationTarget: 'account_requests',
        isRead: false,
        createdBy: payload.studentName || cleanId,
      });
    } catch {
      // non-fatal notification
    }
    return payload;
  } catch (err) {
    if (isPermissionDeniedError(err)) {
      console.error('account_requests create denied:', err);
      throw new Error('تعذر حفظ الطلب حالياً بسبب صلاحيات الحساب. يرجى التأكد من تسجيل الدخول بحساب Google الجديد والمحاولة مرة أخرى.');
    }
    throw new Error(err instanceof Error ? err.message : 'تعذر إرسال طلب تغيير الحساب. يرجى المحاولة مرة أخرى.');
  }
}

export async function listAccountChangeRequests(): Promise<AccountChangeRequest[]> {
  const access = await getAccountRequestsAccessState();
  if (access !== 'ready') {
    return [];
  }
  try {
    const snap = await resilientGetDocs(collection(db, 'account_requests'));
    const items: AccountChangeRequest[] = [];
    snap?.forEach((d) => {
      items.push({ id: d.id, ...(d.data() as Omit<AccountChangeRequest, 'id'>) });
    });
    return items.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  } catch (err) {
    if (isPermissionDeniedError(err)) {
      handleFirestoreError(err, OperationType.LIST, 'account_requests');
    }
    return [];
  }
}

export async function approveAccountChangeRequest(
  reqId: string,
  reviewerUsername: string
): Promise<AccountChangeRequest> {
  const reqRef = doc(db, 'account_requests', reqId);
  try {
    const snap = await resilientGetDoc(reqRef);
    if (!snap || !snap.exists()) {
      throw new Error('لم يتم العثور على طلب تغيير الحساب.');
    }
    const existing = { id: snap.id, ...(snap.data() as Omit<AccountChangeRequest, 'id'>) };
    const now = new Date().toISOString();
    const userDocId = `student_${normalizeNationalIdInput(existing.nationalId)}`;

    const batch = writeBatch(db);
    batch.set(
      reqRef,
      {
        status: 'approved',
        reviewedBy: reviewerUsername,
        reviewedAt: now,
        updatedAt: now,
      },
      { merge: true }
    );
    batch.set(
      doc(db, 'users', userDocId),
      {
        id: userDocId,
        role: 'student',
        fullName: existing.studentName,
        nationalId: normalizeNationalIdInput(existing.nationalId),
        linkedGoogleUid: existing.newGoogleUid,
        linkedGoogleEmail: existing.newGoogleEmail.toLowerCase(),
        googleLinkedAt: now,
        isActive: true,
        updatedAt: now,
      },
      { merge: true }
    );
    await batch.commit();
    bumpSyncMetaSections(['admins', 'students']);

    return {
      ...existing,
      status: 'approved',
      reviewedBy: reviewerUsername,
      reviewedAt: now,
      updatedAt: now,
    };
  } catch (err) {
    if (isPermissionDeniedError(err)) {
      handleFirestoreError(err, OperationType.WRITE, `account_requests/${reqId}`);
    }
    throw err;
  }
}

export async function rejectAccountChangeRequest(
  reqId: string,
  reviewerUsername: string,
  rejectionReason?: string
): Promise<AccountChangeRequest> {
  const reqRef = doc(db, 'account_requests', reqId);
  try {
    const snap = await resilientGetDoc(reqRef);
    if (!snap || !snap.exists()) {
      throw new Error('لم يتم العثور على طلب تغيير الحساب.');
    }
    const existing = { id: snap.id, ...(snap.data() as Omit<AccountChangeRequest, 'id'>) };
    const now = new Date().toISOString();
    const cleanReason = String(rejectionReason || 'لم تستوفِ المستندات المرفوعة شروط المطابقة.').trim();
    await setDoc(
      reqRef,
      {
        status: 'rejected',
        rejectionReason: cleanReason,
        reviewedBy: reviewerUsername,
        reviewedAt: now,
        updatedAt: now,
      },
      { merge: true }
    );
    bumpSyncMetaSection('admins');
    return {
      ...existing,
      status: 'rejected',
      rejectionReason: cleanReason,
      reviewedBy: reviewerUsername,
      reviewedAt: now,
      updatedAt: now,
    };
  } catch (err) {
    if (isPermissionDeniedError(err)) {
      handleFirestoreError(err, OperationType.UPDATE, `account_requests/${reqId}`);
    }
    throw err;
  }
}

export async function linkStaffGoogleToFirestore(params: {
  username: string;
  fullName: string;
  role: AdminRole;
  googleUid: string;
  googleEmail: string;
}): Promise<void> {
  const cleanUsername = String(params.username || '').trim().toLowerCase();
  const cleanEmail = String(params.googleEmail || '').trim().toLowerCase();
  if (!cleanUsername || !cleanEmail) return;
  try {
    await setDoc(
      doc(db, 'school_admins', cleanUsername),
      { googleEmail: cleanEmail },
      { merge: true }
    );
    await syncStaffUserToFirestoreUsers({
      username: cleanUsername,
      fullName: params.fullName,
      role: params.role,
      isActive: true,
      googleEmail: cleanEmail,
      googleUid: params.googleUid,
    });
  } catch (err) {
    if (isPermissionDeniedError(err)) {
      handleFirestoreError(err, OperationType.WRITE, `users/staff_${cleanUsername}`);
    }
  }
}

export async function listStudentPortalAccountsMap(): Promise<Record<string, PortalUserDoc>> {
  const map: Record<string, PortalUserDoc> = {};
  if (!auth.currentUser) return map;
  try {
    const snap = await resilientGetDocs(
      query(collection(db, 'users'), where('role', '==', 'student'))
    );
    snap?.forEach((d) => {
      const data = { id: d.id, ...(d.data() as Omit<PortalUserDoc, 'id'>) };
      const nid = normalizeNationalIdInput(data.nationalId || d.id.replace(/^student_/, ''));
      if (nid) map[nid] = data;
    });
  } catch {
    // non-fatal
  }
  return map;
}

export async function unlinkStudentGoogleAccount(nationalId: string): Promise<void> {
  const cleanId = normalizeNationalIdInput(nationalId);
  if (!cleanId) return;
  const docId = `student_${cleanId}`;
  try {
    const refDoc = doc(db, 'users', docId);
    const snap = await resilientGetDoc(refDoc).catch(() => null);
    if (!snap?.exists()) return;
    await firestoreCommitOfflineSafe(
      updateDoc(refDoc, {
        linkedGoogleUid: null,
        linkedGoogleEmail: null,
        googleLinkedAt: null,
        updatedAt: new Date().toISOString(),
      })
    );
  } catch (err) {
    if (isPermissionDeniedError(err)) {
      handleFirestoreError(err, OperationType.WRITE, `users/${docId}`);
    }
    throw err;
  }
}

function readLocalInquiries(): SupportInquiry[] {
  if (typeof window === 'undefined') return [];
  return loadOfflineScopedData<SupportInquiry[]>(LOCAL_INQUIRIES_KEY) ?? [];
}

function writeLocalInquiries(list: SupportInquiry[]): void {
  if (typeof window === 'undefined') return;
  saveOfflineScopedData(LOCAL_INQUIRIES_KEY, list);
  window.dispatchEvent(new CustomEvent(LOCAL_INQUIRIES_EVENT));
}

export function subscribeToSupportInquiries(
  onInquiries: (list: SupportInquiry[]) => void,
  filterNationalId?: string | null
): Unsubscribe {
  let disposed = false;
  const cleanNid = filterNationalId ? normalizeNationalIdInput(filterNationalId) : null;
  const scopeSuffix = cleanNid ? `support_inq_${cleanNid}` : 'support_inq_all';

  const emitMerged = () => {
    let items = readLocalInquiries();
    if (cleanNid) {
      items = items.filter((i) => normalizeNationalIdInput(i.senderNationalId || '') === cleanNid);
    }
    items = [...items].sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
    onInquiries(items);
  };

  emitMerged();
  const onLocal = () => emitMerged();
  if (typeof window !== 'undefined') {
    window.addEventListener(LOCAL_INQUIRIES_EVENT, onLocal);
  }

  let syncing = false;
  const runDelta = async () => {
    if (disposed || syncing || isClientOffline() || !auth.currentUser) return;
    syncing = true;
    try {
      const meta = await fetchSyncMetaFromFirestore(0).catch(() => null);
      if (!meta || disposed) return;
      const remoteUpdatedAt = meta.sections?.inquiries || '';
      const localCursor = getSectionSyncCursor('inquiries', scopeSuffix);
      const localList = readLocalInquiries();
      if (
        !shouldSyncSection({
          remoteUpdatedAt,
          localCursor,
          hasLocalData: localList.length > 0,
        })
      ) {
        return;
      }

      const q = cleanNid
        ? query(collection(db, 'support_inquiries'), where('senderNationalId', '==', cleanNid))
        : localCursor && localList.length > 0
          ? query(collection(db, 'support_inquiries'), where('updatedAt', '>', localCursor))
          : collection(db, 'support_inquiries');
      const snap = await resilientGetDocs(q).catch(() => null);
      if (!snap || disposed) return;

      const delta: SupportInquiry[] = [];
      snap.forEach((d) => {
        delta.push({ id: d.id, ...(d.data() as Omit<SupportInquiry, 'id'>) });
      });

      const merged = mergeDeltaRecords({
        localItems: localList,
        deltaItems: delta,
        deletedIds: collectDeletedIdsSince(meta.tombstones?.inquiries, localCursor),
        getId: (i) => i.id,
        sortFn: (a, b) =>
          String(b.updatedAt || b.createdAt || '').localeCompare(
            String(a.updatedAt || a.createdAt || '')
          ),
      });
      writeLocalInquiries(merged);
      setSectionSyncCursor('inquiries', remoteUpdatedAt || new Date().toISOString(), scopeSuffix);
      emitMerged();
    } finally {
      syncing = false;
    }
  };

  void runDelta();
  const unsubMeta = subscribeToSyncMeta(() => {
    void runDelta();
  });

  return () => {
    disposed = true;
    if (typeof window !== 'undefined') {
      window.removeEventListener(LOCAL_INQUIRIES_EVENT, onLocal);
    }
    unsubMeta();
  };
}

export async function submitSupportInquiry(params: {
  senderRole: SupportInquiry['senderRole'];
  senderName: string;
  senderNationalId?: string | null;
  senderClassName?: string | null;
  senderSectionName?: string | null;
  question: string;
  botSuggestion?: string | null;
}): Promise<SupportInquiry> {
  const now = new Date().toISOString();
  const id = `inq_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const entry: SupportInquiry = {
    id,
    senderRole: params.senderRole,
    senderName: String(params.senderName || 'زائر البوابة').trim(),
    senderNationalId: params.senderNationalId ? normalizeNationalIdInput(params.senderNationalId) : null,
    senderClassName: params.senderClassName || null,
    senderSectionName: params.senderSectionName || null,
    question: String(params.question || '').trim(),
    botSuggestion: params.botSuggestion || null,
    status: 'open',
    adminReply: null,
    repliedBy: null,
    repliedAt: null,
    createdAt: now,
    updatedAt: now,
  };

  writeLocalInquiries([entry, ...readLocalInquiries()]);

  if (auth.currentUser) {
    try {
      await firestoreCommitOfflineSafe(setDoc(doc(db, 'support_inquiries', id), entry));
      bumpSyncMetaSection('inquiries');
    } catch {
      // keep local synced fallback
    }
  }

  await emitAppNotification({
    category: 'inquiry_new',
    title: getGenericNotificationTitle({ category: 'inquiry_new', navigationTarget: 'inquiries' }),
    body: GENERIC_NOTIFICATION_PLACEHOLDER_BODY,
    recipientKey: 'admin',
    recipientRole: 'admin',
    targetKeys: ['admin'],
    navigationTarget: 'inquiries',
    isRead: false,
    createdBy: String(entry.senderName || ''),
  });

  return entry;
}

export async function replyToSupportInquiry(params: {
  inquiry: SupportInquiry;
  adminReply: string;
  reviewerUsername: string;
  status?: SupportInquiryStatus;
}): Promise<void> {
  const now = new Date().toISOString();
  const replyText = String(params.adminReply || '').trim();
  const nextStatus: SupportInquiryStatus = params.status || 'answered';

  const nextList = readLocalInquiries().map((item) =>
    item.id === params.inquiry.id
      ? {
          ...item,
          status: nextStatus,
          adminReply: replyText,
          repliedBy: params.reviewerUsername,
          repliedAt: now,
          updatedAt: now,
        }
      : item
  );
  writeLocalInquiries(nextList);

  if (auth.currentUser) {
    try {
      await firestoreCommitOfflineSafe(
        setDoc(
          doc(db, 'support_inquiries', params.inquiry.id),
          {
            status: nextStatus,
            adminReply: replyText,
            repliedBy: params.reviewerUsername,
            repliedAt: now,
            updatedAt: now,
          },
          { merge: true }
        )
      );
      bumpSyncMetaSection('inquiries');
    } catch {
      // non-fatal
    }
  }

  if (params.inquiry.senderNationalId) {
    await emitAppNotification({
      category: 'inquiry_reply',
      title: getGenericNotificationTitle({ category: 'inquiry_reply', navigationTarget: 'inquiries' }),
      body: GENERIC_NOTIFICATION_PLACEHOLDER_BODY,
      recipientKey: params.inquiry.senderNationalId,
      recipientRole: 'student',
      targetKeys: [`student:${params.inquiry.senderNationalId}`],
      navigationTarget: 'inquiries',
      isRead: false,
      createdBy: params.reviewerUsername,
    });
  }
}
