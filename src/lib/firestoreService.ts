import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  setDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db } from './firebase.ts';
import type {
  AllPublishedReportCard,
  Exam,
  GradeRecord,
  GradeStatus,
  PublicAttendanceReport,
  PublicReportCard,
  SchoolClass,
  SchoolSettings,
  Section,
  Student,
  Subject,
} from '../types/school.ts';

export interface FirestoreStudentDoc {
  inquiryCode: string;
  fullName: string;
  name?: string;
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
  fullAbsentDays: number;
  absentLessons: number;
  leaveDays: number;
  notes?: string;
  publishStatus?: 'draft' | 'published';
  updatedAt?: string;
}

export interface FirestoreAttendanceLessonDoc {
  inquiryCode: string;
  date: string;
  lessonNumber: number;
  status: 'absent' | 'leave';
  reason?: string;
  publishStatus?: 'draft' | 'published';
  updatedAt?: string;
}

/**
 * Normalizes raw Firestore document data into standard Student object
 */
export function normalizeFirestoreStudent(docId: string, data: Record<string, unknown>): Student {
  const code = String(data.inquiryCode || docId).trim();
  const name = String(data.fullName || data.name || 'طالب').trim();
  const classId = Number(data.classId) || 3;
  const sectionId = Number(data.sectionId) || 1;
  const className = String(data.className || (classId === 1 ? 'الرابع العلمي' : classId === 2 ? 'الخامس العلمي' : 'السادس العلمي'));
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

  try {
    // 1. First attempt: Direct document lookup by national ID as document ID
    const directDocRef = doc(db, 'students', cleanCode);
    const directSnap = await getDoc(directDocRef);

    if (directSnap.exists()) {
      return normalizeFirestoreStudent(directSnap.id, directSnap.data());
    }

    // 2. Second attempt: Query by inquiryCode field
    const q = query(collection(db, 'students'), where('inquiryCode', '==', cleanCode));
    const querySnap = await getDocs(q);

    if (!querySnap.empty) {
      const firstDoc = querySnap.docs[0];
      return normalizeFirestoreStudent(firstDoc.id, firstDoc.data());
    }

    // 3. Third attempt: Query by name field if user searched by exact name
    const qName = query(collection(db, 'students'), where('name', '==', cleanCode));
    const queryNameSnap = await getDocs(qName);
    if (!queryNameSnap.empty) {
      const firstDoc = queryNameSnap.docs[0];
      return normalizeFirestoreStudent(firstDoc.id, firstDoc.data());
    }

    return null;
  } catch (error) {
    console.error('Firestore getStudentFromFirestore error:', error);
    return null;
  }
}

/**
 * Saves or updates a student in Cloud Firestore using national ID as document ID
 */
export async function saveStudentToFirestore(studentData: {
  inquiryCode: string;
  fullName: string;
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

  const name = String(studentData.fullName || '').trim();
  const classId = studentData.classId || 3;
  const sectionId = studentData.sectionId || 1;
  const className = studentData.className || (classId === 1 ? 'الرابع العلمي' : classId === 2 ? 'الخامس العلمي' : 'السادس العلمي');
  const sectionName = studentData.sectionName || (sectionId === 2 ? 'ب' : 'أ');

  const payload: FirestoreStudentDoc = {
    inquiryCode: code,
    fullName: name,
    name,
    classId,
    className,
    sectionId,
    sectionName,
    isActive: studentData.isActive !== false,
    notes: String(studentData.notes || '').trim(),
    updatedAt: new Date().toISOString(),
  };

  const studentDocRef = doc(db, 'students', code);
  await setDoc(studentDocRef, payload, { merge: true });

  return normalizeFirestoreStudent(code, payload as Record<string, unknown>);
}

/**
 * Deletes a student from Cloud Firestore
 */
export async function deleteStudentFromFirestore(nationalId: string): Promise<void> {
  const code = String(nationalId || '').trim();
  if (!code) return;

  const studentDocRef = doc(db, 'students', code);
  await deleteDoc(studentDocRef);

  // Also remove associated grades for cleanup
  try {
    const q = query(collection(db, 'grades'), where('inquiryCode', '==', code));
    const snap = await getDocs(q);
    if (!snap.empty) {
      const batch = writeBatch(db);
      snap.docs.forEach((d) => batch.delete(d.ref));
      await batch.commit();
    }
  } catch {
    // optional cleanup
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
    console.error('Firestore listStudentsFromFirestore error:', error);
    return [];
  }
}

/**
 * Fetches all grades for a specific student by national ID from Cloud Firestore
 */
export async function fetchGradesForStudentFromFirestore(nationalId: string): Promise<FirestoreGradeDoc[]> {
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
        subjectId: Number(data.subjectId),
        examId: Number(data.examId),
        score: data.score !== null && data.score !== undefined ? Number(data.score) : null,
        status: (data.status as GradeStatus) || 'draft',
      });
    });

    return results;
  } catch (error) {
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
    subjectId: number;
    subjectName?: string;
    examId: number;
    examName?: string;
    score: number | null;
    status: GradeStatus;
    notes?: string;
  }>
): Promise<void> {
  if (gradesList.length === 0) return;

  const batch = writeBatch(db);
  const now = new Date().toISOString();

  for (const g of gradesList) {
    const code = String(g.inquiryCode || '').trim();
    if (!code) continue;

    const docId = `${code}_${g.subjectId}_${g.examId}`;
    const gradeRef = doc(db, 'grades', docId);

    const payload: FirestoreGradeDoc = {
      inquiryCode: code,
      studentName: g.studentName || '',
      subjectId: g.subjectId,
      subjectName: g.subjectName || '',
      examId: g.examId,
      examName: g.examName || '',
      score: g.score !== null && g.score !== undefined ? Number(g.score) : null,
      status: g.status,
      notes: g.notes || '',
      updatedAt: now,
      publishedAt: g.status === 'published' ? now : null,
    };

    batch.set(gradeRef, payload, { merge: true });
  }

  await batch.commit();
}

/**
 * Fetches attendance summary directly from Cloud Firestore for a student
 */
export async function fetchAttendanceForStudentFromFirestore(
  nationalId: string
): Promise<{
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

  const docRef = doc(db, 'attendance_direct', code);
  await setDoc(
    docRef,
    {
      ...attendance,
      updatedAt: new Date().toISOString(),
    },
    { merge: true }
  );
}

/**
 * Initializes and enriches existing Firestore records so student 1234
 * (and baseline records) work with rich details.
 */
export async function ensureFirestoreEnriched(): Promise<void> {
  try {
    const doc1234Ref = doc(db, 'students', '1234');
    const snap = await getDoc(doc1234Ref);

    if (snap.exists()) {
      const data = snap.data();
      const currentName = data.fullName || data.name || 'حسين';
      await setDoc(
        doc1234Ref,
        {
          inquiryCode: '1234',
          fullName: currentName,
          name: currentName,
          classId: data.classId || 3,
          className: data.className || 'السادس العلمي',
          sectionId: data.sectionId || 1,
          sectionName: data.sectionName || 'أ',
          isActive: true,
          notes: data.notes || '',
          updatedAt: new Date().toISOString(),
        },
        { merge: true }
      );
    }
  } catch (error) {
    console.warn('ensureFirestoreEnriched warning:', error);
  }
}
