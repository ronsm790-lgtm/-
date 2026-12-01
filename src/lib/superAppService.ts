import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  setDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  db,
  handleFirestoreError,
  OperationType,
  uploadVerificationImage,
} from './firebase.ts';
import { getStudentFromFirestore } from './firestoreService.ts';
import {
  canSendTeacherChannelNotification,
  doesNotificationMatchStudent,
  evaluateStudentGoogleBinding,
  mapAdminRoleToUsersRole,
  normalizeNationalIdInput,
  validateAccountChangeRequestInput,
} from './pwaAuthRules.ts';
import type {
  AccountChangeRequest,
  AdminRole,
  AdminUser,
  PortalUserDoc,
  Student,
  StudentPersistentSession,
  TeacherChannelNotification,
} from '../types/school.ts';

const STUDENT_SESSION_KEY = 'almuntadhar_pwa_student_session_v1';

function isPermissionDeniedError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error);
  return msg.toLowerCase().includes('permission') || msg.includes('PERMISSION_DENIED');
}

export function getStoredStudentSession(): StudentPersistentSession | null {
  try {
    const raw = window.localStorage.getItem(STUDENT_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StudentPersistentSession;
    if (!parsed || !parsed.nationalId || !parsed.fullName) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function saveStoredStudentSession(session: StudentPersistentSession): void {
  try {
    window.localStorage.setItem(STUDENT_SESSION_KEY, JSON.stringify(session));
  } catch {
    // ignore storage quota errors
  }
}

export function clearStoredStudentSession(): void {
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
    const refDoc = doc(db, 'users', docId);
    const snap = await getDoc(refDoc).catch(() => null);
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
  if (!cleanId) return;
  const docId = `student_${cleanId}`;
  const now = new Date().toISOString();
  const payload: Partial<PortalUserDoc> = {
    id: docId,
    role: 'student',
    fullName: String(student.fullName || '').trim(),
    nationalId: cleanId,
    classId: student.classId ?? 3,
    className: student.className || 'السادس العلمي',
    sectionId: student.sectionId ?? 1,
    sectionName: student.sectionName || 'أ',
    ...(student.parentWhatsapp !== undefined
      ? { parentWhatsapp: String(student.parentWhatsapp || '').trim() }
      : {}),
    isActive: student.isActive !== false,
    updatedAt: now,
  };
  try {
    const refDoc = doc(db, 'users', docId);
    const snap = await getDoc(refDoc).catch(() => null);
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
    const snap = await getDoc(doc(db, 'users', docId));
    if (snap.exists()) {
      return { id: snap.id, ...(snap.data() as Omit<PortalUserDoc, 'id'>) };
    }
    const q = query(
      collection(db, 'users'),
      where('role', '==', 'student'),
      where('nationalId', '==', cleanId)
    );
    const qSnap = await getDocs(q);
    if (!qSnap.empty) {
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
): Promise<void> {
  const cleanId = normalizeNationalIdInput(nationalId);
  if (!cleanId) return;
  const cleanPhone = String(parentWhatsapp || '').trim();
  const now = new Date().toISOString();
  try {
    const batch = writeBatch(db);
    batch.set(
      doc(db, 'users', `student_${cleanId}`),
      { parentWhatsapp: cleanPhone, updatedAt: now },
      { merge: true }
    );
    batch.set(
      doc(db, 'students', cleanId),
      { parentWhatsapp: cleanPhone, updatedAt: now },
      { merge: true }
    );
    await batch.commit();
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

  const [student, userDoc] = await Promise.all([
    getStudentFromFirestore(cleanId),
    getStudentUserDoc(cleanId),
  ]);

  if (!student && !userDoc) {
    return {
      status: 'not_found',
      message:
        'لم يتم العثور على طالب مسجل برقم البطاقة الوطنية هذا. يرجى مراجعة إدارة المدرسة للتأكد من إدراج اسمك.',
    };
  }

  if ((student && student.isActive === false) || (userDoc && userDoc.isActive === false)) {
    return {
      status: 'inactive',
      message: 'حساب الطالب غير نشط حالياً. يرجى مراجعة إدارة المدرسة.',
    };
  }

  const realFullName = String(student?.fullName || userDoc?.fullName || 'طالب').trim();
  const classId = Number(student?.classId || userDoc?.classId || 3);
  const sectionId = Number(student?.sectionId || userDoc?.sectionId || 1);
  const className = String(student?.className || userDoc?.className || 'السادس العلمي');
  const sectionName = String(student?.sectionName || userDoc?.sectionName || 'أ');
  const parentWhatsapp = String(student?.parentWhatsapp || userDoc?.parentWhatsapp || '').trim();

  const evaluation = evaluateStudentGoogleBinding({
    existingLinkedUid: userDoc?.linkedGoogleUid,
    existingLinkedEmail: userDoc?.linkedGoogleEmail,
    incomingGoogleUid: params.googleUid,
    incomingGoogleEmail: params.googleEmail,
  });

  if (evaluation.decision === 'require_account_change_request') {
    let existingPendingRequest: AccountChangeRequest | null = null;
    try {
      const q = query(
        collection(db, 'account_requests'),
        where('nationalId', '==', cleanId),
        where('status', '==', 'pending')
      );
      const snap = await getDocs(q);
      if (!snap.empty) {
        const d = snap.docs[0];
        existingPendingRequest = { id: d.id, ...(d.data() as Omit<AccountChangeRequest, 'id'>) };
      }
    } catch {
      // ignore non-fatal lookup error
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
    studentId: student?.id,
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
    return payload;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `account_requests/${reqId}`);
  }
}

export async function listAccountChangeRequests(): Promise<AccountChangeRequest[]> {
  try {
    const snap = await getDocs(collection(db, 'account_requests'));
    const items: AccountChangeRequest[] = [];
    snap.forEach((d) => {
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
    const snap = await getDoc(reqRef);
    if (!snap.exists()) {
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
        updatedAt: now,
      },
      { merge: true }
    );
    await batch.commit();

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
    const snap = await getDoc(reqRef);
    if (!snap.exists()) {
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

export async function sendTeacherChannelNotification(params: {
  sender: AdminUser;
  academicYearId: number;
  classId: number;
  className: string;
  sectionId: number | null;
  sectionName: string | null;
  subjectId: number | null;
  subjectName: string | null;
  title: string;
  body: string;
}): Promise<TeacherChannelNotification> {
  const allowed = canSendTeacherChannelNotification({
    role: params.sender.role,
    assignments: params.sender.assignments,
    classId: params.classId,
    sectionId: params.sectionId,
    subjectId: params.subjectId,
  });

  if (!allowed) {
    throw new Error('يمكنك إرسال التبليغات فقط ضمن الصفوف والشعب والمواد المسندة لحسابك.');
  }

  const title = String(params.title || '').trim();
  const body = String(params.body || '').trim();
  if (title.length < 2 || body.length < 2) {
    throw new Error('يرجى كتابة عنوان ونص واضح للتبليغ.');
  }

  const id = `notif_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const entry: TeacherChannelNotification = {
    id,
    academicYearId: params.academicYearId || 1,
    classId: params.classId,
    className: params.className,
    sectionId: params.sectionId,
    sectionName: params.sectionName,
    subjectId: params.subjectId,
    subjectName: params.subjectName,
    title,
    body,
    senderUsername: params.sender.username,
    senderName: params.sender.fullName,
    senderRole: params.sender.role,
    createdAt: new Date().toISOString(),
  };

  try {
    await setDoc(doc(db, 'teacher_notifications', id), entry);
    return entry;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `teacher_notifications/${id}`);
  }
}

export async function listTeacherChannelNotifications(filter?: {
  studentClassId?: number;
  studentSectionId?: number;
  senderUsername?: string;
}): Promise<TeacherChannelNotification[]> {
  try {
    const snap = await getDocs(collection(db, 'teacher_notifications'));
    let items: TeacherChannelNotification[] = [];
    snap.forEach((d) => {
      items.push({ id: d.id, ...(d.data() as Omit<TeacherChannelNotification, 'id'>) });
    });

    if (filter?.senderUsername) {
      const target = filter.senderUsername.toLowerCase();
      items = items.filter((n) => n.senderUsername.toLowerCase() === target);
    }

    if (filter?.studentClassId !== undefined && filter?.studentSectionId !== undefined) {
      items = items.filter((n) =>
        doesNotificationMatchStudent(n, {
          classId: filter.studentClassId!,
          sectionId: filter.studentSectionId!,
        })
      );
    }

    return items.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  } catch (err) {
    if (isPermissionDeniedError(err)) {
      handleFirestoreError(err, OperationType.LIST, 'teacher_notifications');
    }
    return [];
  }
}

export async function deleteTeacherChannelNotification(id: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'teacher_notifications', id));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `teacher_notifications/${id}`);
  }
}
