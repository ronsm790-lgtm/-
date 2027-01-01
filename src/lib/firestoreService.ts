import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  onSnapshot,
  query,
  setDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import {
  auth,
  db,
  handleFirestoreError,
  isClientOffline,
  OperationType,
  resilientGetDoc,
  resilientGetDocs,
} from './firebase.ts';
import {
  areValuesStructurallyEqual,
  realtimeListeners,
} from './realtimeListenerManager.ts';
import {
  isPlaceholderStudentName,
  normalizeNationalIdInput,
  pickBestApprovedStudentRecord,
  validateApprovedStudentCandidate,
} from './pwaAuthRules.ts';
import {
  resolveDefaultAcademicYear,
  resolveEffectiveSelectedYearId,
} from './academicYearRules.ts';
import {
  classifyFirestoreError,
  logAuthFirestoreError,
  matchesIdentityRecord,
  normalizeCompactId,
  parseNumericId,
  pickIdentityByYear,
  resolveAcademicYearsWithFallback,
} from '../core/portalCore.ts';
import {
  bumpSyncMetaSection,
  bumpSyncMetaSections,
} from './syncMetaService.ts';
import type {
  AcademicYear,
  Announcement,
  Exam,
  GradeStatus,
  SchoolSettings,
  Student,
} from '../types/school.ts';

export interface FirestoreStudentDoc {
  inquiryCode: string;
  fullName: string;
  name?: string;
  academicYearId?: number;
  classId?: number;
  className?: string;
  sectionId?: number;
  sectionName?: string;
  isActive?: boolean;
  parentWhatsapp?: string;
  notes?: string;
  updatedBy?: string;
  createdAt?: string;
  updatedAt?: string;
}

function resolveServiceActor(explicit?: string | null): string {
  const clean = String(explicit || '').trim().toLowerCase();
  if (clean) return clean;
  const email = (auth.currentUser?.email || '').trim().toLowerCase();
  if (email.includes('@')) return email.split('@')[0] || 'admin';
  return 'admin';
}

export interface FirestoreGradeDoc {
  inquiryCode: string;
  studentName?: string;
  academicYearId?: number;
  subjectId: number;
  subjectName?: string;
  examId: number;
  examName?: string;
  score: number | null;
  status: GradeStatus;
  notes?: string;
  updatedBy?: string;
  updatedAt?: string;
  publishedAt?: string | null;
}

export interface FirestoreAttendanceDirectDoc {
  inquiryCode: string;
  studentName?: string;
  academicYearId?: number;
  fullAbsentDays: number;
  absentLessons: number;
  leaveDays: number;
  notes?: string;
  publishStatus?: 'draft' | 'published';
  updatedBy?: string;
  updatedAt?: string;
}

export interface FirestoreAttendanceLessonDoc {
  inquiryCode: string;
  studentName?: string;
  academicYearId?: number;
  date: string;
  lessonNumber: number;
  status: 'absent' | 'leave';
  reason?: string;
  notes?: string;
  publishStatus?: 'draft' | 'published';
  updatedBy?: string;
  updatedAt?: string;
}

function isPermissionDeniedError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error);
  return msg.toLowerCase().includes('permission') || msg.includes('PERMISSION_DENIED');
}

/**
 * Normalizes raw Firestore document data into standard Student object.
 * Returns null if the document is a skeleton/incomplete/placeholder record
 * (never fabricates a default name like 'طالب' or default class/section).
 */
export function normalizeFirestoreStudent(
  docId: string,
  data: Record<string, unknown>
): Student | null {
  const check = validateApprovedStudentCandidate(data, docId);
  if (!check.valid) {
    return null;
  }

  const code = check.inquiryCode;
  const classId = check.classId;
  const sectionId = check.sectionId;
  const className = String(
    data.className ||
      (classId === 1 ? 'الرابع العلمي' : classId === 2 ? 'الخامس العلمي' : 'السادس العلمي')
  ).trim();
  const sectionName = String(data.sectionName || (sectionId === 2 ? 'ب' : 'أ')).trim();

  return {
    id: Number(data.id) || (Number(code) && !Number.isNaN(Number(code)) ? Number(code) : 1),
    academicYearId: check.academicYearId,
    fullName: check.fullName,
    inquiryCode: code,
    classId,
    className,
    sectionId,
    sectionName,
    isActive: data.isActive !== undefined ? Boolean(data.isActive) : true,
    parentWhatsapp: String(data.parentWhatsapp || '').trim(),
    notes: String(data.notes || ''),
    createdAt: String(data.createdAt || new Date().toISOString()),
    updatedAt: String(data.updatedAt || new Date().toISOString()),
  };
}

/**
 * Fetches an admin-approved student by national ID (رقم الهوية الوطنية) directly from Cloud Firestore.
 * When `preferredYearId` is supplied, prioritizes that year's record (or requires it when `strictYear` is true).
 */
export async function getStudentFromFirestore(
  nationalId: string,
  preferredYearId?: number | null,
  strictYear = false
): Promise<Student | null> {
  const cleanCode = normalizeCompactId(nationalId) || normalizeNationalIdInput(nationalId);
  if (!cleanCode) return null;

  const numericCode = parseNumericId(cleanCode);
  const searchValues: Array<string | number> =
    numericCode !== null ? [cleanCode, numericCode] : [cleanCode];
  const fields = ['inquiryCode', 'nationalId', 'code', 'studentId'] as const;

  const candidates: Student[] = [];
  const seenDocIds = new Set<string>();
  let firstError: unknown = null;
  let firstErrorKind: 'permission' | 'network' | 'auth' | 'unknown' | null = null;

  const recordError = (err: unknown) => {
    const classified = classifyFirestoreError(err, 'students');
    if (
      !firstError ||
      (firstErrorKind !== 'permission' && classified.kind === 'permission') ||
      (firstErrorKind !== 'permission' &&
        firstErrorKind !== 'network' &&
        classified.kind === 'network')
    ) {
      firstError = err;
      firstErrorKind = classified.kind === 'not_found' ? 'unknown' : classified.kind;
    }
  };

  const collect = (id: string, raw: Record<string, unknown> | undefined) => {
    if (!raw || seenDocIds.has(id)) return;
    seenDocIds.add(id);
    if (!matchesIdentityRecord(id, raw, cleanCode)) return;
    const normalized = normalizeFirestoreStudent(id, raw);
    if (normalized) {
      candidates.push(normalized);
    }
  };

  try {
    const directSnap = await resilientGetDoc(doc(db, 'students', cleanCode));
    if (directSnap && directSnap.exists()) {
      collect(directSnap.id, directSnap.data() as Record<string, unknown>);
    }
  } catch (err) {
    recordError(err);
  }

  for (const field of fields) {
    for (const val of searchValues) {
      try {
        const snap = await resilientGetDocs(
          query(collection(db, 'students'), where(field, '==', val))
        );
        snap?.forEach((d) => collect(d.id, d.data() as Record<string, unknown>));
      } catch (err) {
        recordError(err);
      }
    }
  }

  if (candidates.length > 0) {
    const best =
      pickBestApprovedStudentRecord(candidates, preferredYearId ?? undefined) ??
      pickIdentityByYear(candidates, preferredYearId, strictYear);
    return best ?? pickIdentityByYear(candidates, preferredYearId, false);
  }

  if (firstError) {
    if (firstErrorKind === 'permission') {
      handleFirestoreError(firstError, OperationType.GET, `students/${cleanCode}`);
    }
    throw firstError;
  }

  return null;
}

/**
 * Saves or updates a validated student in Cloud Firestore using national ID as document ID
 */
export async function saveStudentToFirestore(studentData: {
  inquiryCode: string;
  previousInquiryCode?: string;
  fullName: string;
  academicYearId?: number;
  classId?: number;
  className?: string;
  sectionId?: number;
  sectionName?: string;
  isActive?: boolean;
  parentWhatsapp?: string;
  notes?: string;
}): Promise<Student> {
  const code = normalizeNationalIdInput(studentData.inquiryCode);
  if (!code) {
    throw new Error('رقم الهوية الوطنية مطلوب لحفظ الطالب في Firestore.');
  }

  const prevCode = studentData.previousInquiryCode
    ? normalizeNationalIdInput(studentData.previousInquiryCode)
    : '';
  const name = String(studentData.fullName || '').trim();
  if (isPlaceholderStudentName(name)) {
    throw new Error('الاسم الكامل الصحيح مطلوب لحفظ سجل الطالب.');
  }
  const classId = Number(studentData.classId);
  const sectionId = Number(studentData.sectionId);
  if (!Number.isFinite(classId) || classId < 1 || !Number.isFinite(sectionId) || sectionId < 1) {
    throw new Error('الصف والشعبة مطلوبان لحفظ سجل الطالب.');
  }
  const className =
    studentData.className ||
    (classId === 1 ? 'الرابع العلمي' : classId === 2 ? 'الخامس العلمي' : 'السادس العلمي');
  const sectionName = studentData.sectionName || (sectionId === 2 ? 'ب' : 'أ');
  const now = new Date().toISOString();
  const cleanWhatsapp = String(studentData.parentWhatsapp || '').trim();

  const payload: FirestoreStudentDoc = {
    inquiryCode: code,
    fullName: name,
    name,
    academicYearId: studentData.academicYearId || 1,
    classId,
    className,
    sectionId,
    sectionName,
    isActive: studentData.isActive !== false,
    ...(studentData.parentWhatsapp !== undefined ? { parentWhatsapp: cleanWhatsapp } : {}),
    notes: String(studentData.notes || '').trim(),
    updatedBy: resolveServiceActor(),
    updatedAt: now,
  };

  try {
    if (prevCode && prevCode !== code) {
      await deleteDoc(doc(db, 'students', prevCode));
    }
    const studentDocRef = doc(db, 'students', code);
    await setDoc(studentDocRef, payload, { merge: true });
    await setDoc(
      doc(db, 'users', `student_${code}`),
      {
        id: `student_${code}`,
        role: 'student',
        fullName: name,
        nationalId: code,
        classId,
        className,
        sectionId,
        sectionName,
        ...(studentData.parentWhatsapp !== undefined ? { parentWhatsapp: cleanWhatsapp } : {}),
        isActive: studentData.isActive !== false,
        updatedAt: now,
      },
      { merge: true }
    ).catch(() => {});
    await bumpSyncMetaSection('students', prevCode && prevCode !== code ? [prevCode] : undefined).catch(
      () => {}
    );
    const normalized = normalizeFirestoreStudent(code, payload as unknown as Record<string, unknown>);
    if (!normalized) {
      throw new Error('بيانات الطالب غير مكتملة للحفظ.');
    }
    return normalized;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `students/${code}`);
  }
}

/**
 * Deletes a student and their linked records from Cloud Firestore
 */
export async function deleteStudentFromFirestore(nationalId: string): Promise<void> {
  const code = normalizeNationalIdInput(nationalId);
  if (!code) return;

  try {
    const [matchingStudents, gradesSnap, dailySnap] = await Promise.all([
      getDocs(query(collection(db, 'students'), where('inquiryCode', '==', code))),
      getDocs(query(collection(db, 'grades'), where('inquiryCode', '==', code))),
      getDocs(query(collection(db, 'attendance'), where('inquiryCode', '==', code))),
    ]);
    const batch = writeBatch(db);
    let ops = 0;
    batch.delete(doc(db, 'students', code));
    ops++;
    matchingStudents.docs.forEach((d) => {
      batch.delete(d.ref);
      ops++;
    });
    batch.delete(doc(db, 'users', `student_${code}`));
    ops++;
    gradesSnap.docs.forEach((d) => {
      batch.delete(d.ref);
      ops++;
    });
    dailySnap.docs.forEach((d) => {
      batch.delete(d.ref);
      ops++;
    });
    batch.delete(doc(db, 'attendance_direct', code));
    ops++;
    if (ops > 0) {
      await batch.commit();
    }
    await bumpSyncMetaSections(['students', 'grades', 'attendance'], {
      students: [code],
    }).catch(() => {});
  } catch (error) {
    if (isPermissionDeniedError(error)) {
      handleFirestoreError(error, OperationType.DELETE, `students/${code}`);
    }
    console.warn('Firestore deleteStudentFromFirestore warning:', error);
  }
}

/**
 * Lists all valid admin-approved students directly from Cloud Firestore
 */
export async function listStudentsFromFirestore(): Promise<Student[]> {
  try {
    const snap = await resilientGetDocs(collection(db, 'students'));
    const list: Student[] = [];
    if (!snap) return list;
    snap.forEach((d) => {
      const normalized = normalizeFirestoreStudent(d.id, d.data());
      if (normalized) {
        list.push(normalized);
      }
    });
    return list;
  } catch (error) {
    if (isPermissionDeniedError(error)) {
      handleFirestoreError(error, OperationType.LIST, 'students');
    }
    console.error('Firestore listStudentsFromFirestore error:', error);
    return [];
  }
}

/**
 * Fetches all grades for a specific student by national ID from Cloud Firestore
 */
export async function fetchGradesForStudentFromFirestore(
  nationalId: string,
  yearId?: number | null
): Promise<FirestoreGradeDoc[]> {
  const code = normalizeNationalIdInput(nationalId);
  if (!code) return [];

  try {
    const q = query(collection(db, 'grades'), where('inquiryCode', '==', code));
    const snap = await resilientGetDocs(q);
    const results: FirestoreGradeDoc[] = [];
    if (!snap) return results;

    snap.forEach((d) => {
      const data = d.data() as FirestoreGradeDoc;
      const docYearId = Number(data.academicYearId) || 1;
      if (yearId && docYearId !== yearId) return;
      results.push({
        ...data,
        inquiryCode: String(data.inquiryCode || code),
        academicYearId: docYearId,
        subjectId: Number(data.subjectId),
        examId: Number(data.examId),
        score: data.score !== null && data.score !== undefined ? Number(data.score) : null,
        status: (data.status as GradeStatus) || 'draft',
      });
    });

    return results;
  } catch (error) {
    if (isPermissionDeniedError(error)) {
      handleFirestoreError(error, OperationType.GET, `grades?inquiryCode=${code}`);
    }
    console.error('Firestore fetchGradesForStudentFromFirestore error:', error);
    return [];
  }
}

/**
 * Subscribes silently in real time to published grades for a specific student via
 * the deduplicated, visibility-aware listener registry.
 */
export function subscribeToStudentPublishedGrades(
  nationalId: string,
  yearId: number | null | undefined,
  onGrades: (grades: FirestoreGradeDoc[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const code = normalizeCompactId(nationalId) || normalizeNationalIdInput(nationalId);
  if (!code) return () => {};

  let disposed = false;
  let lastEmitted: FirestoreGradeDoc[] | null = null;

  return realtimeListeners.subscribe<FirestoreGradeDoc[]>({
    key: `grades:student:${code}`,
    enabled: !isClientOffline(),
    attach: ({ onData, onError: pushError }) =>
      onSnapshot(
        query(collection(db, 'grades'), where('inquiryCode', '==', code), limit(200)),
        (snap) => {
          if (snap.metadata.fromCache && snap.empty) return;
          const all: FirestoreGradeDoc[] = [];
          snap.forEach((d) => {
            const data = d.data() as FirestoreGradeDoc;
            const docYearId = Number(data.academicYearId) || 1;
            all.push({
              ...data,
              inquiryCode: String(data.inquiryCode || code),
              academicYearId: docYearId,
              subjectId: Number(data.subjectId),
              examId: Number(data.examId),
              score: data.score !== null && data.score !== undefined ? Number(data.score) : null,
              status: (data.status as GradeStatus) || 'draft',
            });
          });
          all.sort((a, b) =>
            a.subjectId !== b.subjectId
              ? a.subjectId - b.subjectId
              : a.examId - b.examId
          );
          onData(all);
        },
        (err) => pushError(err)
      ),
    onData: (allGrades) => {
      if (disposed) return;
      const filtered = allGrades.filter((g) => {
        if (g.status !== 'published') return false;
        if (yearId && Number(g.academicYearId || 1) !== yearId) return false;
        return true;
      });
      if (lastEmitted && areValuesStructurallyEqual(lastEmitted, filtered)) return;
      lastEmitted = filtered;
      onGrades(filtered);
    },
    onError: (err) => {
      onError?.(err);
    },
  });
}

/**
 * Saves multiple grades into Cloud Firestore
 */
export async function saveGradesToFirestore(
  gradesList: Array<{
    inquiryCode: string;
    studentName?: string;
    academicYearId?: number;
    subjectId: number;
    subjectName?: string;
    examId: number;
    examName?: string;
    score: number | null;
    status: GradeStatus;
    notes?: string;
    updatedBy?: string;
  }>
): Promise<void> {
  if (gradesList.length === 0) return;

  const now = new Date().toISOString();
  const chunks: typeof gradesList[] = [];
  for (let i = 0; i < gradesList.length; i += 400) {
    chunks.push(gradesList.slice(i, i + 400));
  }

  try {
    for (const chunk of chunks) {
      const batch = writeBatch(db);
      for (const g of chunk) {
        const code = String(g.inquiryCode || '').trim();
        if (!code) continue;

        const yearPrefix = g.academicYearId && g.academicYearId > 1 ? `y${g.academicYearId}_` : '';
        const docId = `${yearPrefix}${code}_${g.subjectId}_${g.examId}`;
        const gradeRef = doc(db, 'grades', docId);

        const payload: FirestoreGradeDoc = {
          inquiryCode: code,
          studentName: g.studentName || '',
          academicYearId: g.academicYearId || 1,
          subjectId: g.subjectId,
          subjectName: g.subjectName || '',
          examId: g.examId,
          examName: g.examName || '',
          score: g.score !== null && g.score !== undefined ? Number(g.score) : null,
          status: g.status,
          notes: g.notes || '',
          updatedBy: resolveServiceActor(g.updatedBy),
          updatedAt: now,
          publishedAt: g.status === 'published' ? now : null,
        };

        batch.set(gradeRef, payload, { merge: true });
      }
      await batch.commit();
    }
    void bumpSyncMetaSection('grades').catch(() => {});
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'grades');
  }
}

/**
 * Fetches attendance summary directly from Cloud Firestore for a student
 */
export async function fetchAttendanceForStudentFromFirestore(
  nationalId: string,
  yearId?: number | null
): Promise<{
  direct?: FirestoreAttendanceDirectDoc | null;
  dailyLessons?: FirestoreAttendanceLessonDoc[];
}> {
  const code = normalizeCompactId(nationalId) || normalizeNationalIdInput(nationalId);
  if (!code) return { direct: null, dailyLessons: [] };

  const directDocId = yearId && yearId > 1 ? `y${yearId}_${code}` : code;
  const directQueryLabel = `doc('attendance_direct', '${directDocId}')`;
  const dailyQueryLabel = `collection('attendance').where('inquiryCode', '==', '${code}')`;

  let direct: FirestoreAttendanceDirectDoc | null = null;
  const dailyLessons: FirestoreAttendanceLessonDoc[] = [];
  let firstError: unknown = null;
  let firstErrorKind: 'permission' | 'network' | 'auth' | 'unknown' | null = null;
  let firstErrorPath = `attendance?inquiryCode=${code}`;

  const recordError = (
    err: unknown,
    col: 'attendance_direct' | 'attendance',
    queryLabel: string,
    pathLabel: string
  ) => {
    const classified = classifyFirestoreError(err, col, { query: queryLabel });
    if (
      !firstError ||
      (firstErrorKind !== 'permission' && classified.kind === 'permission') ||
      (firstErrorKind !== 'permission' &&
        firstErrorKind !== 'network' &&
        classified.kind === 'network')
    ) {
      firstError = err;
      firstErrorKind = classified.kind === 'not_found' ? 'unknown' : classified.kind;
      firstErrorPath = pathLabel;
    }
  };

  try {
    const directDocRef = doc(db, 'attendance_direct', directDocId);
    const directSnap = await resilientGetDoc(directDocRef);
    direct = directSnap?.exists()
      ? (directSnap.data() as FirestoreAttendanceDirectDoc)
      : null;
    if (direct && yearId && Number(direct.academicYearId || 1) !== yearId) {
      direct = null;
    }
  } catch (error) {
    recordError(error, 'attendance_direct', directQueryLabel, `attendance_direct/${directDocId}`);
  }

  try {
    const qDaily = query(collection(db, 'attendance'), where('inquiryCode', '==', code));
    const dailySnap = await resilientGetDocs(qDaily);
    dailySnap?.forEach((d) => {
      const item = d.data() as FirestoreAttendanceLessonDoc;
      if (yearId && Number(item.academicYearId || 1) !== yearId) return;
      dailyLessons.push(item);
    });
  } catch (error) {
    recordError(error, 'attendance', dailyQueryLabel, `attendance?inquiryCode=${code}`);
  }

  if (firstError && !direct && dailyLessons.length === 0) {
    if (firstErrorKind === 'permission') {
      handleFirestoreError(firstError, OperationType.GET, firstErrorPath);
    }
    throw firstError;
  }

  return { direct, dailyLessons };
}

/**
 * Subscribes silently in real time to both direct and daily attendance records for a student.
 */
export function subscribeToStudentAttendance(
  nationalId: string,
  yearId: number | null | undefined,
  onAttendance: (payload: {
    direct: FirestoreAttendanceDirectDoc | null;
    dailyLessons: FirestoreAttendanceLessonDoc[];
  }) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const code = normalizeCompactId(nationalId) || normalizeNationalIdInput(nationalId);
  if (!code) return () => {};

  let disposed = false;
  let directReady = false;
  let dailyReady = false;
  let directDocs: Array<{ id: string; data: FirestoreAttendanceDirectDoc }> = [];
  let lessonDocs: FirestoreAttendanceLessonDoc[] = [];
  let lastEmitted: {
    direct: FirestoreAttendanceDirectDoc | null;
    dailyLessons: FirestoreAttendanceLessonDoc[];
  } | null = null;

  const emitCombined = () => {
    if (disposed || (!directReady && !dailyReady)) return;

    const preferredId = yearId && yearId > 1 ? `y${yearId}_${code}` : code;
    const matchingDirect = directDocs.filter(
      (item) => !yearId || Number(item.data.academicYearId || 1) === yearId
    );
    const chosenDirectEntry =
      matchingDirect.find((item) => item.id === preferredId) ??
      [...matchingDirect].sort((a, b) =>
        String(b.data.updatedAt || '').localeCompare(String(a.data.updatedAt || ''))
      )[0] ??
      null;

    const filteredLessons = lessonDocs.filter(
      (item) => !yearId || Number(item.academicYearId || 1) === yearId
    );

    const payload = {
      direct: chosenDirectEntry ? chosenDirectEntry.data : null,
      dailyLessons: filteredLessons,
    };
    if (lastEmitted && areValuesStructurallyEqual(lastEmitted, payload)) return;
    lastEmitted = payload;
    onAttendance(payload);
  };

  const unsubDirect = realtimeListeners.subscribe<
    Array<{ id: string; data: FirestoreAttendanceDirectDoc }>
  >({
    key: `attendance_direct:student:${code}`,
    enabled: !isClientOffline(),
    attach: ({ onData, onError: pushError }) =>
      onSnapshot(
        query(collection(db, 'attendance_direct'), where('inquiryCode', '==', code), limit(10)),
        (snap) => {
          if (snap.metadata.fromCache && snap.empty) return;
          const items: Array<{ id: string; data: FirestoreAttendanceDirectDoc }> = [];
          snap.forEach((d) => {
            items.push({ id: d.id, data: d.data() as FirestoreAttendanceDirectDoc });
          });
          onData(items);
        },
        (err) => pushError(err)
      ),
    onData: (items) => {
      directDocs = items;
      directReady = true;
      emitCombined();
    },
    onError: (err) => onError?.(err),
  });

  const unsubDaily = realtimeListeners.subscribe<FirestoreAttendanceLessonDoc[]>({
    key: `attendance:student:${code}`,
    enabled: !isClientOffline(),
    attach: ({ onData, onError: pushError }) =>
      onSnapshot(
        query(collection(db, 'attendance'), where('inquiryCode', '==', code), limit(150)),
        (snap) => {
          if (snap.metadata.fromCache && snap.empty) return;
          const items: FirestoreAttendanceLessonDoc[] = [];
          snap.forEach((d) => {
            items.push(d.data() as FirestoreAttendanceLessonDoc);
          });
          items.sort((a, b) =>
            a.date !== b.date
              ? String(b.date || '').localeCompare(String(a.date || ''))
              : Number(a.lessonNumber || 0) - Number(b.lessonNumber || 0)
          );
          onData(items);
        },
        (err) => pushError(err)
      ),
    onData: (items) => {
      lessonDocs = items;
      dailyReady = true;
      emitCombined();
    },
    onError: (err) => onError?.(err),
  });

  return () => {
    disposed = true;
    unsubDirect();
    unsubDaily();
  };
}

/**
 * Saves direct attendance (days and lessons) for a student to Cloud Firestore
 */
export async function saveDirectAttendanceToFirestore(
  attendance: FirestoreAttendanceDirectDoc
): Promise<void> {
  const code = String(attendance.inquiryCode || '').trim();
  if (!code) return;

  try {
    const docRef = doc(db, 'attendance_direct', code);
    await setDoc(
      docRef,
      {
        ...attendance,
        updatedBy: resolveServiceActor(attendance.updatedBy),
        updatedAt: new Date().toISOString(),
      },
      { merge: true }
    );
    void bumpSyncMetaSection('attendance').catch(() => {});
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `attendance_direct/${code}`);
  }
}

/**
 * Saves a batch of direct attendance records to Cloud Firestore
 */
export async function saveDirectAttendanceBatchToFirestore(
  entries: FirestoreAttendanceDirectDoc[]
): Promise<void> {
  if (entries.length === 0) return;
  const now = new Date().toISOString();
  try {
    const batch = writeBatch(db);
    for (const item of entries) {
      const code = String(item.inquiryCode || '').trim();
      if (!code) continue;
      batch.set(
        doc(db, 'attendance_direct', code),
        {
          ...item,
          inquiryCode: code,
          updatedBy: resolveServiceActor(item.updatedBy),
          updatedAt: now,
        },
        { merge: true }
      );
    }
    await batch.commit();
    void bumpSyncMetaSection('attendance').catch(() => {});
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'attendance_direct');
  }
}

/**
 * Saves daily attendance lessons to Cloud Firestore
 */
export async function saveDailyAttendanceToFirestore(
  entries: FirestoreAttendanceLessonDoc[]
): Promise<void> {
  if (entries.length === 0) return;
  const now = new Date().toISOString();
  try {
    for (let i = 0; i < entries.length; i += 400) {
      const chunk = entries.slice(i, i + 400);
      const batch = writeBatch(db);
      for (const item of chunk) {
        const code = String(item.inquiryCode || '').trim();
        if (!code || !item.date) continue;
        const docId = `${code}_${item.date}_${item.lessonNumber}`;
        batch.set(
          doc(db, 'attendance', docId),
          {
            ...item,
            inquiryCode: code,
            updatedBy: resolveServiceActor(item.updatedBy),
            updatedAt: now,
          },
          { merge: true }
        );
      }
      await batch.commit();
    }
    void bumpSyncMetaSection('attendance').catch(() => {});
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'attendance');
  }
}

export async function fetchPublicBootstrapFromFirestore(yearId?: number | null): Promise<{
  settings?: Partial<SchoolSettings>;
  academicYears: AcademicYear[];
  selectedYear?: AcademicYear;
  exams: Exam[];
  announcements: Announcement[];
}> {
  const [settingsSnap, structureSnap, configYearsSnap, configMainSnap, announcementsSnap] =
    await Promise.all([
      resilientGetDoc(doc(db, 'school_state', 'settings')).catch((err) => {
        logAuthFirestoreError({
          collection: 'school_state',
          operation: 'get',
          error: err,
          query: "doc('school_state', 'settings')",
        });
        return null;
      }),
      resilientGetDoc(doc(db, 'school_state', 'structure')).catch((err) => {
        logAuthFirestoreError({
          collection: 'school_state',
          operation: 'get',
          error: err,
          query: "doc('school_state', 'structure')",
        });
        return null;
      }),
      resilientGetDoc(doc(db, 'school_config', 'academic_years')).catch((err) => {
        logAuthFirestoreError({
          collection: 'school_config',
          operation: 'get',
          error: err,
          query: "doc('school_config', 'academic_years')",
        });
        return null;
      }),
      resilientGetDoc(doc(db, 'school_config', 'main')).catch(() => null),
      resilientGetDocs(collection(db, 'announcements')).catch((err) => {
        logAuthFirestoreError({
          collection: 'announcements',
          operation: 'query',
          error: err,
          query: "collection('announcements')",
        });
        return null;
      }),
    ]);

  const settingsData = settingsSnap?.exists()
    ? (settingsSnap.data() as Partial<SchoolSettings>)
    : configMainSnap?.exists()
      ? (configMainSnap.data() as Partial<SchoolSettings>)
      : undefined;

  let academicYears: AcademicYear[] = [];
  let exams: Exam[] = [];
  const mapYearRecord = (y: any, idx: number): AcademicYear => ({
    id: Number(y.id || idx + 1),
    name: String(y.name),
    isCurrent: Boolean(y.is_current ?? y.isCurrent),
    isActive: (y.is_active ?? y.isActive ?? 1) !== 0,
    grade6MaxFailSubjects: Number(y.grade6_max_fail_subjects ?? y.grade6MaxFailSubjects ?? 3),
    grade6DecisionBonus: Number(y.grade6_decision_bonus ?? y.grade6DecisionBonus ?? 10),
    exemptionGeneralMinAvg: (() => {
      const raw = Number(y.exemption_general_min_avg ?? y.exemptionGeneralMinAvg);
      if (!Number.isFinite(raw)) return 85;
      if (!y.exemption_rule_v2 && raw === 75) return 85;
      return raw;
    })(),
    exemptionMinSubject: Number(y.exemption_min_subject ?? y.exemptionMinSubject ?? 75),
    exemptionIndividualMin: Number(y.exemption_individual_min ?? y.exemptionIndividualMin ?? 90),
    attendanceLessonsPerDay: Number(y.attendance_lessons_per_day ?? y.attendanceLessonsPerDay ?? 6),
    attendanceLessonsToDay: Number(y.attendance_lessons_to_day ?? y.attendanceLessonsToDay ?? 4),
    attendanceWarning1Days: Number(y.attendance_warning1_days ?? y.attendanceWarning1Days ?? 7),
    attendanceWarning2Days: Number(y.attendance_warning2_days ?? y.attendanceWarning2Days ?? 14),
    attendanceWarning3Days: Number(y.attendance_warning3_days ?? y.attendanceWarning3Days ?? 21),
    createdAt: String(y.created_at || y.createdAt || ''),
  });

  if (structureSnap?.exists()) {
    const rawJson = String((structureSnap.data() as Record<string, unknown>)?.payloadJson || '');
    if (rawJson) {
      try {
        const parsed = JSON.parse(rawJson) as { years?: any[]; exams?: any[] };
        if (Array.isArray(parsed.years)) {
          academicYears = parsed.years.filter((y) => y && y.name).map(mapYearRecord);
        }
        if (Array.isArray(parsed.exams)) {
          exams = parsed.exams
            .filter((e) => e && e.name && (e.is_active ?? e.isActive ?? 1) !== 0)
            .map((e) => {
              const eYearId = Number(e.academic_year_id || e.academicYearId || 1);
              const yrMatch = academicYears.find((y) => y.id === eYearId);
              return {
                id: Number(e.id || 1),
                academicYearId: eYearId,
                name: String(e.name),
                displayOrder: Number(e.display_order || e.displayOrder || 1),
                isActive: true,
                academicYear: String(
                  e.academic_year || e.academicYear || yrMatch?.name || settingsData?.academicYear || ''
                ),
                createdAt: String(e.created_at || e.createdAt || ''),
              };
            });
        }
      } catch {
        // ignore parse warning
      }
    }
  }

  // Fallback to open `school_config` collection if `school_state/structure` has no years
  if (academicYears.length === 0 && configYearsSnap?.exists()) {
    const cfgData = configYearsSnap.data() as Record<string, unknown>;
    const rawYears = Array.isArray(cfgData?.years)
      ? cfgData.years
      : Array.isArray(cfgData?.academicYears)
        ? cfgData.academicYears
        : [];
    if (rawYears.length > 0) {
      academicYears = rawYears.filter((y: any) => y && y.name).map(mapYearRecord);
    }
  }

  // Smart fallback: NEVER return an empty academicYears array that freezes the sidebar dropdown
  academicYears = resolveAcademicYearsWithFallback(
    academicYears,
    settingsData?.academicYear
  ) as AcademicYear[];

  const effectiveSelectedId = resolveEffectiveSelectedYearId(academicYears, yearId);
  const selectedYear =
    (effectiveSelectedId ? academicYears.find((y) => y.id === effectiveSelectedId) : undefined) ??
    resolveDefaultAcademicYear(academicYears) ??
    academicYears[0];

  if (selectedYear) {
    exams = exams.filter((e) => !e.academicYearId || e.academicYearId === selectedYear.id);
  }

  const announcements: Announcement[] = [];
  if (announcementsSnap) {
    announcementsSnap.forEach((d) => {
      const data = d.data() as Record<string, unknown>;
      const status = String(data.status || 'published') as Announcement['status'];
      if (status !== 'published') return;
      const audienceMode = (data.audienceMode ? String(data.audienceMode) : 'all') as Announcement['audienceMode'];
      const audienceTargetKeys = Array.isArray(data.audienceTargetKeys)
        ? (data.audienceTargetKeys as string[])
        : ['all'];
      if (audienceMode !== 'all' && !audienceTargetKeys.includes('all')) return;
      announcements.push({
        id: Number(data.id || d.id) || announcements.length + 1,
        title: String(data.title || '').trim(),
        customTitle: data.customTitle ? String(data.customTitle).trim() : null,
        body: String(data.body || '').trim(),
        publishDate: String(data.publishDate || ''),
        status,
        category: (data.category ? String(data.category) : 'إعلان') as Announcement['category'],
        attachments: Array.isArray(data.attachments) ? (data.attachments as Announcement['attachments']) : [],
        voiceNote: data.voiceNote && typeof data.voiceNote === 'object' ? (data.voiceNote as Announcement['voiceNote']) : null,
        authorRole: (data.authorRole ? String(data.authorRole) : 'owner') as Announcement['authorRole'],
        authorUsername: data.authorUsername ? String(data.authorUsername) : String(data.createdBy || 'admin'),
        authorFullName: data.authorFullName ? String(data.authorFullName) : undefined,
        authorSignature: data.authorSignature ? String(data.authorSignature) : 'إعدادية المنتظر',
        audienceMode,
        audienceTargets: Array.isArray(data.audienceTargets)
          ? (data.audienceTargets as Announcement['audienceTargets'])
          : [],
        audienceTargetKeys,
        audienceSummary: data.audienceSummary ? String(data.audienceSummary) : 'الجميع',
        createdBy: String(data.createdBy || 'admin'),
        createdAt: String(data.createdAt || ''),
        updatedAt: data.updatedAt ? String(data.updatedAt) : undefined,
      });
    });
  }

  const syncedSettings = selectedYear
    ? { ...(settingsData ?? {}), academicYear: selectedYear.name }
    : settingsData;

  return {
    settings: syncedSettings,
    academicYears,
    selectedYear,
    exams,
    announcements,
  };
}

