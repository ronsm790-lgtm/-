import type Database from 'better-sqlite3';

export const FIREBASE_PROJECT_ID = 'mntzr2023-56d09';
export const FIREBASE_API_KEY = 'AIzaSyDTGSx37dSpEhqYam465e3sncRBslNqpAU';

export interface FirestoreStudentPayload {
  inquiryCode: string;
  fullName: string;
  name?: string;
  classId?: number;
  className?: string;
  sectionId?: number;
  sectionName?: string;
  isActive?: boolean;
  notes?: string;
}

export interface FirestoreGradePayload {
  inquiryCode: string;
  studentName?: string;
  subjectId: number;
  subjectName?: string;
  examId: number;
  examName?: string;
  score: number | null;
  status: 'draft' | 'published';
  notes?: string;
}

function fromFsField(field: any): any {
  if (!field) return null;
  if (field.stringValue !== undefined) return field.stringValue;
  if (field.integerValue !== undefined) return Number(field.integerValue);
  if (field.doubleValue !== undefined) return Number(field.doubleValue);
  if (field.booleanValue !== undefined) return field.booleanValue;
  if (field.timestampValue !== undefined) return field.timestampValue;
  return null;
}

function toFsField(val: any): any {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === 'number') {
    return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val };
  }
  if (typeof val === 'boolean') return { booleanValue: val };
  return { stringValue: String(val) };
}

/**
 * Fetches a single student from Cloud Firestore by inquiryCode / national ID
 */
export async function fetchFirestoreStudent(inquiryCode: string): Promise<FirestoreStudentPayload | null> {
  const code = String(inquiryCode || '').trim();
  if (!code) return null;

  try {
    const url = `https://firestore.googleapis.com/v1/projects/${FIREBASE_PROJECT_ID}/databases/(default)/documents/students/${encodeURIComponent(code)}?key=${FIREBASE_API_KEY}`;
    const res = await fetch(url);
    if (!res.ok) return null;

    const docJson = await res.json() as any;
    const f = docJson.fields || {};

    const name = String(fromFsField(f.fullName) || fromFsField(f.name) || 'طالب').trim();
    const classId = Number(fromFsField(f.classId)) || 3;
    const sectionId = Number(fromFsField(f.sectionId)) || 1;
    const className = String(fromFsField(f.className) || (classId === 1 ? 'الرابع العلمي' : classId === 2 ? 'الخامس العلمي' : 'السادس العلمي'));
    const sectionName = String(fromFsField(f.sectionName) || (sectionId === 2 ? 'ب' : 'أ'));
    const isActive = fromFsField(f.isActive) !== false;
    const notes = String(fromFsField(f.notes) || '');

    return {
      inquiryCode: code,
      fullName: name,
      name,
      classId,
      className,
      sectionId,
      sectionName,
      isActive,
      notes,
    };
  } catch (error) {
    console.error('fetchFirestoreStudent error:', error);
    return null;
  }
}

/**
 * Saves a student to Cloud Firestore
 */
export async function saveFirestoreStudent(student: FirestoreStudentPayload): Promise<boolean> {
  const code = String(student.inquiryCode || '').trim();
  if (!code) return false;

  const name = String(student.fullName || student.name || 'طالب').trim();
  const classId = student.classId || 3;
  const sectionId = student.sectionId || 1;
  const className = student.className || (classId === 1 ? 'الرابع العلمي' : classId === 2 ? 'الخامس العلمي' : 'السادس العلمي');
  const sectionName = student.sectionName || (sectionId === 2 ? 'ب' : 'أ');

  try {
    const url = `https://firestore.googleapis.com/v1/projects/${FIREBASE_PROJECT_ID}/databases/(default)/documents/students/${encodeURIComponent(code)}?key=${FIREBASE_API_KEY}`;
    const body = {
      fields: {
        inquiryCode: toFsField(code),
        fullName: toFsField(name),
        name: toFsField(name),
        classId: toFsField(classId),
        className: toFsField(className),
        sectionId: toFsField(sectionId),
        sectionName: toFsField(sectionName),
        isActive: toFsField(student.isActive !== false),
        notes: toFsField(student.notes || ''),
        updatedAt: toFsField(new Date().toISOString()),
      },
    };

    const res = await fetch(url, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });

    return res.ok;
  } catch (error) {
    console.error('saveFirestoreStudent error:', error);
    return false;
  }
}

/**
 * Deletes a student from Cloud Firestore
 */
export async function deleteFirestoreStudent(inquiryCode: string): Promise<boolean> {
  const code = String(inquiryCode || '').trim();
  if (!code) return false;

  try {
    const url = `https://firestore.googleapis.com/v1/projects/${FIREBASE_PROJECT_ID}/databases/(default)/documents/students/${encodeURIComponent(code)}?key=${FIREBASE_API_KEY}`;
    const res = await fetch(url, { method: 'DELETE' });
    return res.ok;
  } catch (error) {
    console.error('deleteFirestoreStudent error:', error);
    return false;
  }
}

/**
 * Lists all students stored in Cloud Firestore
 */
export async function listFirestoreStudents(): Promise<FirestoreStudentPayload[]> {
  try {
    const url = `https://firestore.googleapis.com/v1/projects/${FIREBASE_PROJECT_ID}/databases/(default)/documents/students?key=${FIREBASE_API_KEY}&pageSize=300`;
    const res = await fetch(url);
    if (!res.ok) return [];

    const data = await res.json() as any;
    const documents = Array.isArray(data.documents) ? data.documents : [];
    const list: FirestoreStudentPayload[] = [];

    for (const d of documents) {
      const f = d.fields || {};
      const docCode = d.name?.split('/').pop() || '';
      const code = String(fromFsField(f.inquiryCode) || docCode).trim();
      const name = String(fromFsField(f.fullName) || fromFsField(f.name) || 'طالب').trim();
      const classId = Number(fromFsField(f.classId)) || 3;
      const sectionId = Number(fromFsField(f.sectionId)) || 1;
      const className = String(fromFsField(f.className) || (classId === 1 ? 'الرابع العلمي' : classId === 2 ? 'الخامس العلمي' : 'السادس العلمي'));
      const sectionName = String(fromFsField(f.sectionName) || (sectionId === 2 ? 'ب' : 'أ'));
      const isActive = fromFsField(f.isActive) !== false;
      const notes = String(fromFsField(f.notes) || '');

      list.push({
        inquiryCode: code,
        fullName: name,
        name,
        classId,
        className,
        sectionId,
        sectionName,
        isActive,
        notes,
      });
    }

    return list;
  } catch (error) {
    console.error('listFirestoreStudents error:', error);
    return [];
  }
}

/**
 * Saves a grade record into Cloud Firestore
 */
export async function saveFirestoreGrade(grade: FirestoreGradePayload): Promise<boolean> {
  const code = String(grade.inquiryCode || '').trim();
  if (!code) return false;

  const docId = `${code}_${grade.subjectId}_${grade.examId}`;
  try {
    const url = `https://firestore.googleapis.com/v1/projects/${FIREBASE_PROJECT_ID}/databases/(default)/documents/grades/${encodeURIComponent(docId)}?key=${FIREBASE_API_KEY}`;
    const body = {
      fields: {
        inquiryCode: toFsField(code),
        studentName: toFsField(grade.studentName || ''),
        subjectId: toFsField(grade.subjectId),
        subjectName: toFsField(grade.subjectName || ''),
        examId: toFsField(grade.examId),
        examName: toFsField(grade.examName || ''),
        score: grade.score !== null ? toFsField(grade.score) : { nullValue: null },
        status: toFsField(grade.status || 'draft'),
        notes: toFsField(grade.notes || ''),
        updatedAt: toFsField(new Date().toISOString()),
        publishedAt: grade.status === 'published' ? toFsField(new Date().toISOString()) : { nullValue: null },
      },
    };

    const res = await fetch(url, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });

    return res.ok;
  } catch (error) {
    console.error('saveFirestoreGrade error:', error);
    return false;
  }
}

/**
 * Fetches all grades for a student by inquiryCode from Cloud Firestore
 */
export async function fetchFirestoreGrades(inquiryCode: string): Promise<FirestoreGradePayload[]> {
  const code = String(inquiryCode || '').trim();
  if (!code) return [];

  try {
    const url = `https://firestore.googleapis.com/v1/projects/${FIREBASE_PROJECT_ID}/databases/(default)/documents:runQuery?key=${FIREBASE_API_KEY}`;
    const queryPayload = {
      structuredQuery: {
        from: [{ collectionId: 'grades' }],
        where: {
          fieldFilter: {
            field: { fieldPath: 'inquiryCode' },
            op: 'EQUAL',
            value: { stringValue: code },
          },
        },
      },
    };

    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(queryPayload),
    });

    if (!res.ok) return [];

    const results = await res.json() as any[];
    const list: FirestoreGradePayload[] = [];

    for (const r of results) {
      if (!r.document || !r.document.fields) continue;
      const f = r.document.fields;
      list.push({
        inquiryCode: String(fromFsField(f.inquiryCode) || code),
        studentName: String(fromFsField(f.studentName) || ''),
        subjectId: Number(fromFsField(f.subjectId)),
        subjectName: String(fromFsField(f.subjectName) || ''),
        examId: Number(fromFsField(f.examId)),
        examName: String(fromFsField(f.examName) || ''),
        score: fromFsField(f.score) !== null ? Number(fromFsField(f.score)) : null,
        status: (fromFsField(f.status) as 'draft' | 'published') || 'draft',
        notes: String(fromFsField(f.notes) || ''),
      });
    }

    return list;
  } catch (error) {
    console.error('fetchFirestoreGrades error:', error);
    return [];
  }
}

/**
 * Synchronizes student into SQLite database from Firestore
 */
export function ensureStudentInDatabase(db: Database.Database, fsStudent: FirestoreStudentPayload, yearId: number = 1): any {
  const existing = db
    .prepare(
      `SELECT st.id, st.academic_year_id as academicYearId, st.full_name as fullName, st.inquiry_code as inquiryCode,
              st.class_id as classId, st.section_id as sectionId,
              c.name as className, c.is_ministerial as isMinisterial, sec.name as sectionName,
              st.is_active as isActive, st.notes, st.created_at as createdAt, st.updated_at as updatedAt
       FROM students st
       JOIN classes c ON c.id = st.class_id
       JOIN sections sec ON sec.id = st.section_id
       WHERE st.inquiry_code = ? AND st.academic_year_id = ?`
    )
    .get(fsStudent.inquiryCode, yearId) as any;

  if (existing) {
    // Update name or status if changed
    db.prepare('UPDATE students SET full_name = ?, is_active = ?, updated_at = datetime("now") WHERE id = ?')
      .run(fsStudent.fullName, fsStudent.isActive !== false ? 1 : 0, existing.id);
    return { ...existing, fullName: fsStudent.fullName, isActive: fsStudent.isActive !== false ? 1 : 0 };
  }

  // Ensure class exists
  const targetClassName = fsStudent.className || 'السادس العلمي';
  let cls = db.prepare('SELECT id, name, is_ministerial as isMinisterial FROM classes WHERE name = ?').get(targetClassName) as any;
  if (!cls) {
    cls = db.prepare('SELECT id, name, is_ministerial as isMinisterial FROM classes ORDER BY id DESC LIMIT 1').get() as any;
  }
  const classId = cls?.id || 3;
  const isMinisterial = cls?.isMinisterial || 1;

  // Ensure section exists
  const targetSectionName = fsStudent.sectionName || 'أ';
  let sec = db.prepare('SELECT id, name FROM sections WHERE class_id = ? AND name = ? AND academic_year_id = ?').get(classId, targetSectionName, yearId) as any;
  if (!sec) {
    const secInsert = db.prepare('INSERT OR IGNORE INTO sections (academic_year_id, class_id, name, is_active) VALUES (?, ?, ?, 1)').run(yearId, classId, targetSectionName);
    sec = db.prepare('SELECT id, name FROM sections WHERE class_id = ? AND name = ? AND academic_year_id = ?').get(classId, targetSectionName, yearId) as any;
  }
  const sectionId = sec?.id || 1;

  // Insert student into SQLite
  const info = db.prepare(`
    INSERT INTO students (academic_year_id, full_name, inquiry_code, class_id, section_id, is_active, notes)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(academic_year_id, inquiry_code) DO UPDATE SET full_name = excluded.full_name, class_id = excluded.class_id, section_id = excluded.section_id
  `).run(
    yearId,
    fsStudent.fullName,
    fsStudent.inquiryCode,
    classId,
    sectionId,
    fsStudent.isActive !== false ? 1 : 0,
    fsStudent.notes || ''
  );

  const studentId = Number(info.lastInsertRowid);

  return {
    id: studentId,
    academicYearId: yearId,
    fullName: fsStudent.fullName,
    inquiryCode: fsStudent.inquiryCode,
    classId,
    className: targetClassName,
    isMinisterial,
    sectionId,
    sectionName: targetSectionName,
    isActive: fsStudent.isActive !== false ? 1 : 0,
    notes: fsStudent.notes || '',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Bidirectional background sync on boot
 */
export async function syncFirestoreOnBoot(db: Database.Database): Promise<void> {
  try {
    const fsStudents = await listFirestoreStudents();

    for (const fsStu of fsStudents) {
      ensureStudentInDatabase(db, fsStu, 1);
    }

    // Also push local students to Firestore if not already present in Firestore
    const localStudents = db.prepare(`
      SELECT st.id, st.full_name as fullName, st.inquiry_code as inquiryCode,
             st.class_id as classId, st.section_id as sectionId,
             c.name as className, sec.name as sectionName, st.is_active as isActive, st.notes
      FROM students st
      JOIN classes c ON c.id = st.class_id
      JOIN sections sec ON sec.id = st.section_id
    `).all() as any[];

    const fsCodes = new Set(fsStudents.map((s) => s.inquiryCode));
    for (const ls of localStudents) {
      if (!fsCodes.has(ls.inquiryCode)) {
        await saveFirestoreStudent({
          inquiryCode: ls.inquiryCode,
          fullName: ls.fullName,
          classId: ls.classId,
          className: ls.className,
          sectionId: ls.sectionId,
          sectionName: ls.sectionName,
          isActive: Boolean(ls.isActive),
          notes: ls.notes || '',
        });
      }
    }
  } catch (error) {
    console.error('syncFirestoreOnBoot error:', error);
  }
}
