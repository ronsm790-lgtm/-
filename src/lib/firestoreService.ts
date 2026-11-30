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
import { db, handleFirestoreError, OperationType } from './firebase.ts';
import type { GradeStatus, Student } from '../types/school.ts';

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
  notes?: string;
  createdAt?: string;
  updatedAt?: string;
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
  updatedAt?: string;
}

function isPermissionDeniedError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error);
  return msg.toLowerCase().includes('permission') || msg.includes('PERMISSION_DENIED');
}

/**
 * Normalizes raw Firestore document data into standard Student object
 */
export function normalizeFirestoreStudent(docId: string, data: Record<string, unknown>): Student {
  const code = String(data.inquiryCode || docId).trim();
  const name = String(data.fullName || data.name || 'طالب').trim();
  const classId = Number(data.classId) || 3;
  const sectionId = Number(data.sectionId) || 1;
  const className = String(
    data.className ||
      (classId === 1 ? 'الرابع العلمي' : classId === 2 ? 'الخامس العلمي' : 'السادس العلمي')
  );
  const sectionName = String(data.sectionName || (sectionId === 2 ? 'ب' : 'أ'));

  return {
    id: Number(data.id) || (Number(code) && !Number.isNaN(Number(code)) ? Number(code) : 1),
    academicYearId: Number(data.academicYearId) || 1,
    fullName: name,
    inquiryCode: code,
    classId,
    className,
    sectionId,
    sectionName,
    isActive: data.isActive !== undefined ? Boolean(data.isActive) : true,
    notes: String(data.notes || ''),
    createdAt: String(data.createdAt || new Date().toISOString()),
    updatedAt: String(data.updatedAt || new Date().toISOString()),
  };
}

/**
 * Fetches a student by national ID (رقم الهوية الوطنية) directly from Cloud Firestore
 */
export async function getStudentFromFirestore(nationalId: string): Promise<Student | null> {
  const cleanCode = String(nationalId || '').trim();
  if (!cleanCode) return null;

  const docPath = `students/${cleanCode}`;
  try {
    const directDocRef = doc(db, 'students', cleanCode);
    const directSnap = await getDoc(directDocRef);

    if (directSnap.exists()) {
      return normalizeFirestoreStudent(directSnap.id, directSnap.data());
    }

    const q = query(collection(db, 'students'), where('inquiryCode', '==', cleanCode));
    const querySnap = await getDocs(q);

    if (!querySnap.empty) {
      const firstDoc = querySnap.docs[0];
      return normalizeFirestoreStudent(firstDoc.id, firstDoc.data());
    }

    const qName = query(collection(db, 'students'), where('name', '==', cleanCode));
    const queryNameSnap = await getDocs(qName);
    if (!queryNameSnap.empty) {
      const firstDoc = queryNameSnap.docs[0];
      return normalizeFirestoreStudent(firstDoc.id, firstDoc.data());
    }

    return null;
  } catch (error) {
    if (isPermissionDeniedError(error)) {
      handleFirestoreError(error, OperationType.GET, docPath);
    }
    console.error('Firestore getStudentFromFirestore error:', error);
    return null;
  }
}

/**
 * Saves or updates a student in Cloud Firestore using national ID as document ID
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
  notes?: string;
}): Promise<Student> {
  const code = String(studentData.inquiryCode || '').trim();
  if (!code) {
    throw new Error('رقم الهوية الوطنية مطلوب لحفظ الطالب في Firestore.');
  }

  const prevCode = String(studentData.previousInquiryCode || '').trim();
  const name = String(studentData.fullName || '').trim();
  const classId = studentData.classId || 3;
  const sectionId = studentData.sectionId || 1;
  const className =
    studentData.className ||
    (classId === 1 ? 'الرابع العلمي' : classId === 2 ? 'الخامس العلمي' : 'السادس العلمي');
  const sectionName = studentData.sectionName || (sectionId === 2 ? 'ب' : 'أ');
  const now = new Date().toISOString();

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
    notes: String(studentData.notes || '').trim(),
    updatedAt: now,
  };

  try {
    if (prevCode && prevCode !== code) {
      await deleteDoc(doc(db, 'students', prevCode));
    }
    const studentDocRef = doc(db, 'students', code);
    await setDoc(studentDocRef, payload, { merge: true });
    return normalizeFirestoreStudent(code, payload as unknown as Record<string, unknown>);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `students/${code}`);
  }
}

/**
 * Deletes a student and their linked records from Cloud Firestore
 */
export async function deleteStudentFromFirestore(nationalId: string): Promise<void> {
  const code = String(nationalId || '').trim();
  if (!code) return;

  try {
    const studentDocRef = doc(db, 'students', code);
    await deleteDoc(studentDocRef);

    // Also remove associated grades, direct attendance, and daily attendance
    const [gradesSnap, dailySnap] = await Promise.all([
      getDocs(query(collection(db, 'grades'), where('inquiryCode', '==', code))),
      getDocs(query(collection(db, 'attendance'), where('inquiryCode', '==', code))),
    ]);
    const batch = writeBatch(db);
    let ops = 0;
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
  } catch (error) {
    if (isPermissionDeniedError(error)) {
      handleFirestoreError(error, OperationType.DELETE, `students/${code}`);
    }
    console.warn('Firestore deleteStudentFromFirestore warning:', error);
  }
}

/**
 * Lists all students directly from Cloud Firestore
 */
export async function listStudentsFromFirestore(): Promise<Student[]> {
  try {
    const snap = await getDocs(collection(db, 'students'));
    const list: Student[] = [];
    snap.forEach((d) => {
      list.push(normalizeFirestoreStudent(d.id, d.data()));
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
  nationalId: string
): Promise<FirestoreGradeDoc[]> {
  const code = String(nationalId || '').trim();
  if (!code) return [];

  try {
    const q = query(collection(db, 'grades'), where('inquiryCode', '==', code));
    const snap = await getDocs(q);
    const results: FirestoreGradeDoc[] = [];

    snap.forEach((d) => {
      const data = d.data() as FirestoreGradeDoc;
      results.push({
        ...data,
        inquiryCode: String(data.inquiryCode || code),
        academicYearId: Number(data.academicYearId) || 1,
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
          updatedBy: g.updatedBy || '',
          updatedAt: now,
          publishedAt: g.status === 'published' ? now : null,
        };

        batch.set(gradeRef, payload, { merge: true });
      }
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'grades');
  }
}

/**
 * Fetches attendance summary directly from Cloud Firestore for a student
 */
export async function fetchAttendanceForStudentFromFirestore(nationalId: string): Promise<{
  direct?: FirestoreAttendanceDirectDoc | null;
  dailyLessons?: FirestoreAttendanceLessonDoc[];
}> {
  const code = String(nationalId || '').trim();
  if (!code) return { direct: null, dailyLessons: [] };

  try {
    const directDocRef = doc(db, 'attendance_direct', code);
    const directSnap = await getDoc(directDocRef);
    const direct = directSnap.exists()
      ? (directSnap.data() as FirestoreAttendanceDirectDoc)
      : null;

    const qDaily = query(collection(db, 'attendance'), where('inquiryCode', '==', code));
    const dailySnap = await getDocs(qDaily);
    const dailyLessons: FirestoreAttendanceLessonDoc[] = [];

    dailySnap.forEach((d) => {
      dailyLessons.push(d.data() as FirestoreAttendanceLessonDoc);
    });

    return { direct, dailyLessons };
  } catch (error) {
    if (isPermissionDeniedError(error)) {
      handleFirestoreError(error, OperationType.GET, `attendance/${code}`);
    }
    console.error('Firestore fetchAttendanceForStudentFromFirestore error:', error);
    return { direct: null, dailyLessons: [] };
  }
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
        updatedAt: new Date().toISOString(),
      },
      { merge: true }
    );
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
        { ...item, inquiryCode: code, updatedAt: now },
        { merge: true }
      );
    }
    await batch.commit();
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
          { ...item, inquiryCode: code, updatedAt: now },
          { merge: true }
        );
      }
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'attendance');
  }
}
