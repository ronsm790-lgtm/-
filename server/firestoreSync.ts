import type Database from 'better-sqlite3';
import type { GradeStatus, SchoolSettings } from '../src/types/school.ts';

export const FIREBASE_PROJECT_ID = 'mntzr2023-56d09';
export const FIREBASE_API_KEY = 'AIzaSyDTGSx37dSpEhqYam465e3sncRBslNqpAU';
const FS_BASE = `https://firestore.googleapis.com/v1/projects/${FIREBASE_PROJECT_ID}/databases/(default)/documents`;

export interface FirestoreStudentPayload {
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
}

export interface FirestoreGradePayload {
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

export interface FirestoreDirectAttendancePayload {
  inquiryCode: string;
  studentName?: string;
  academicYearId?: number;
  fullAbsentDays: number;
  absentLessons: number;
  leaveDays: number;
  notes?: string;
  publishStatus: 'draft' | 'published';
  updatedBy?: string;
  updatedAt?: string;
  publishedAt?: string | null;
}

export interface FirestoreDailyAttendancePayload {
  inquiryCode: string;
  studentName?: string;
  academicYearId?: number;
  date: string;
  lessonNumber: number;
  status: 'absent' | 'leave';
  reason?: string;
  notes?: string;
  publishStatus: 'draft' | 'published';
  updatedBy?: string;
  updatedAt?: string;
  publishedAt?: string | null;
}

export interface FirestoreAnnouncementPayload {
  id: number;
  title: string;
  customTitle?: string | null;
  body: string;
  publishDate: string;
  status: 'published' | 'draft' | 'archived';
  category?: string;
  attachments?: unknown[];
  voiceNote?: unknown | null;
  authorRole?: string;
  authorUsername?: string;
  authorFullName?: string;
  authorSignature?: string;
  audienceMode?: string;
  audienceTargets?: unknown[];
  audienceTargetKeys?: string[];
  audienceSummary?: string;
  createdBy: string;
  createdAt?: string;
  updatedAt?: string;
}

const VALID_GRADE_STATUSES = new Set<GradeStatus>([
  'draft',
  'in_review',
  'ready',
  'published',
  'withdrawn',
  'archived',
]);

function normalizeGradeStatus(raw: unknown): GradeStatus {
  const s = String(raw || 'draft') as GradeStatus;
  return VALID_GRADE_STATUSES.has(s) ? s : 'draft';
}

function fromFsField(field: any): any {
  if (!field) return null;
  if (field.nullValue !== undefined) return null;
  if (field.stringValue !== undefined) return field.stringValue;
  if (field.integerValue !== undefined) return Number(field.integerValue);
  if (field.doubleValue !== undefined) return Number(field.doubleValue);
  if (field.booleanValue !== undefined) return field.booleanValue;
  if (field.timestampValue !== undefined) return field.timestampValue;
  if (field.arrayValue?.values) return field.arrayValue.values.map(fromFsField);
  if (field.mapValue?.fields) {
    const obj: Record<string, any> = {};
    for (const [k, v] of Object.entries(field.mapValue.fields)) {
      obj[k] = fromFsField(v);
    }
    return obj;
  }
  return null;
}

function toFsField(val: any): any {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === 'number') {
    if (!Number.isFinite(val)) return { nullValue: null };
    return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val };
  }
  if (typeof val === 'boolean') return { booleanValue: val };
  if (Array.isArray(val)) {
    return { arrayValue: { values: val.map(toFsField) } };
  }
  if (typeof val === 'object') {
    const fields: Record<string, any> = {};
    for (const [k, v] of Object.entries(val)) {
      fields[k] = toFsField(v);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

async function listCollectionDocs(collectionName: string): Promise<{ ok: boolean; docs: any[] }> {
  const docs: any[] = [];
  let pageToken = '';
  try {
    do {
      const tokenQs = pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : '';
      const url = `${FS_BASE}/${collectionName}?key=${FIREBASE_API_KEY}&pageSize=300${tokenQs}`;
      const res = await fetch(url, { signal: AbortSignal.timeout(12_000) });
      if (!res.ok) {
        return { ok: false, docs };
      }
      const data = (await res.json()) as any;
      if (Array.isArray(data.documents)) {
        docs.push(...data.documents);
      }
      pageToken = data.nextPageToken || '';
    } while (pageToken);
    return { ok: true, docs };
  } catch (error) {
    console.error(`listCollectionDocs(${collectionName}) error:`, error);
    return { ok: false, docs };
  }
}

async function runQueryByInquiryCode(collectionName: string, inquiryCode: string): Promise<any[]> {
  try {
    const url = `${FS_BASE}:runQuery?key=${FIREBASE_API_KEY}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(12_000),
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId: collectionName }],
          where: {
            fieldFilter: {
              field: { fieldPath: 'inquiryCode' },
              op: 'EQUAL',
              value: { stringValue: inquiryCode },
            },
          },
        },
      }),
    });
    if (!res.ok) return [];
    const results = (await res.json()) as any[];
    return results.filter((r) => r?.document?.fields).map((r) => r.document);
  } catch (error) {
    console.error(`runQueryByInquiryCode(${collectionName}) error:`, error);
    return [];
  }
}

async function patchFsDoc(collectionName: string, docId: string, fields: Record<string, any>): Promise<boolean> {
  try {
    const url = `${FS_BASE}/${collectionName}/${encodeURIComponent(docId)}?key=${FIREBASE_API_KEY}`;
    const res = await fetch(url, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(12_000),
      body: JSON.stringify({ fields }),
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      console.warn(`Firestore PATCH ${collectionName}/${docId} failed (${res.status}):`, errText);
    }
    return res.ok;
  } catch (error) {
    console.error(`patchFsDoc(${collectionName}/${docId}) error:`, error);
    return false;
  }
}

async function getFsDoc(collectionName: string, docId: string): Promise<Record<string, any> | null> {
  try {
    const url = `${FS_BASE}/${collectionName}/${encodeURIComponent(docId)}?key=${FIREBASE_API_KEY}`;
    const res = await fetch(url, { signal: AbortSignal.timeout(12_000) });
    if (!res.ok) return null;
    const json = (await res.json()) as any;
    return json?.fields || null;
  } catch {
    return null;
  }
}

async function deleteFsDoc(collectionName: string, docId: string): Promise<boolean> {
  try {
    const url = `${FS_BASE}/${collectionName}/${encodeURIComponent(docId)}?key=${FIREBASE_API_KEY}`;
    const res = await fetch(url, { method: 'DELETE', signal: AbortSignal.timeout(12_000) });
    return res.ok || res.status === 404;
  } catch (error) {
    console.error(`deleteFsDoc(${collectionName}/${docId}) error:`, error);
    return false;
  }
}

// =========================================================================
// STUDENTS
// =========================================================================

function normalizeSyncInquiryCode(raw: string): string {
  const arabicIndic = '٠١٢٣٤٥٦٧٨٩';
  const easternIndic = '۰۱۲۳۴۵۶۷۸۹';
  let out = String(raw || '');
  for (let i = 0; i < 10; i++) {
    out = out.replaceAll(arabicIndic[i], String(i)).replaceAll(easternIndic[i], String(i));
  }
  return out.replace(/[\s\u200B-\u200F\u202A-\u202E\uFEFF\u061C]+/g, '').trim();
}

function parseStudentDoc(d: any): FirestoreStudentPayload | null {
  const f = d.fields || {};
  const explicitCode = normalizeSyncInquiryCode(
    String(fromFsField(f.inquiryCode) || fromFsField(f.nationalId) || '')
  );
  const name = String(fromFsField(f.fullName) || fromFsField(f.name) || '').trim();
  const classId = Number(fromFsField(f.classId));
  const sectionId = Number(fromFsField(f.sectionId));

  if (
    !explicitCode ||
    !name ||
    name.length < 2 ||
    name === 'طالب' ||
    name === 'طالب جديد' ||
    !Number.isFinite(classId) ||
    classId < 1 ||
    !Number.isFinite(sectionId) ||
    sectionId < 1
  ) {
    return null;
  }

  const className = String(
    fromFsField(f.className) ||
      (classId === 1 ? 'الرابع العلمي' : classId === 2 ? 'الخامس العلمي' : 'السادس العلمي')
  ).trim();
  const sectionName = String(fromFsField(f.sectionName) || (sectionId === 2 ? 'ب' : 'أ')).trim();
  const isActive = fromFsField(f.isActive) !== false;
  const notes = String(fromFsField(f.notes) || '');
  const academicYearId = Number(fromFsField(f.academicYearId)) || 1;

  return {
    inquiryCode: explicitCode,
    fullName: name,
    name,
    academicYearId,
    classId,
    className,
    sectionId,
    sectionName,
    isActive,
    notes,
  };
}

export async function fetchFirestoreStudent(inquiryCode: string): Promise<FirestoreStudentPayload | null> {
  const code = normalizeSyncInquiryCode(inquiryCode);
  if (!code) return null;

  const fields = await getFsDoc('students', code);
  if (fields) {
    const parsed = parseStudentDoc({ name: `students/${code}`, fields });
    if (parsed) return parsed;
  }

  const byCode = await runQueryByInquiryCode('students', code);
  for (const doc of byCode) {
    const parsed = parseStudentDoc(doc);
    if (parsed) return parsed;
  }
  return null;
}

export async function saveFirestoreStudent(student: FirestoreStudentPayload): Promise<boolean> {
  const code = normalizeSyncInquiryCode(student.inquiryCode);
  const name = String(student.fullName || student.name || '').trim();
  const classId = Number(student.classId);
  const sectionId = Number(student.sectionId);
  if (
    !code ||
    !name ||
    name.length < 2 ||
    name === 'طالب' ||
    name === 'طالب جديد' ||
    !Number.isFinite(classId) ||
    classId < 1 ||
    !Number.isFinite(sectionId) ||
    sectionId < 1
  ) {
    return false;
  }

  const className =
    student.className ||
    (classId === 1 ? 'الرابع العلمي' : classId === 2 ? 'الخامس العلمي' : 'السادس العلمي');
  const sectionName = student.sectionName || (sectionId === 2 ? 'ب' : 'أ');

  return patchFsDoc('students', code, {
    inquiryCode: toFsField(code),
    fullName: toFsField(name),
    name: toFsField(name),
    academicYearId: toFsField(student.academicYearId || 1),
    classId: toFsField(classId),
    className: toFsField(className),
    sectionId: toFsField(sectionId),
    sectionName: toFsField(sectionName),
    isActive: toFsField(student.isActive !== false),
    notes: toFsField(student.notes || ''),
    updatedAt: toFsField(new Date().toISOString()),
  });
}

export async function deleteFirestoreStudent(inquiryCode: string): Promise<boolean> {
  const code = normalizeSyncInquiryCode(inquiryCode);
  if (!code) return false;

  const ok = await deleteFsDoc('students', code);

  // Cascade delete associated grades, daily attendance, and direct attendance in Firestore
  const [matchingStudents, gradeDocs, dailyDocs] = await Promise.all([
    runQueryByInquiryCode('students', code),
    runQueryByInquiryCode('grades', code),
    runQueryByInquiryCode('attendance', code),
  ]);

  await Promise.all([
    deleteFsDoc('users', `student_${code}`),
    deleteFsDoc('attendance_direct', code),
    ...matchingStudents.map((d) => deleteFsDoc('students', String(d.name?.split('/').pop() || ''))),
    ...gradeDocs.map((d) => deleteFsDoc('grades', String(d.name?.split('/').pop() || ''))),
    ...dailyDocs.map((d) => deleteFsDoc('attendance', String(d.name?.split('/').pop() || ''))),
  ]);

  return ok;
}

export async function listFirestoreStudents(): Promise<{ ok: boolean; students: FirestoreStudentPayload[] }> {
  const { ok, docs } = await listCollectionDocs('students');
  return {
    ok,
    students: docs
      .map(parseStudentDoc)
      .filter((s): s is FirestoreStudentPayload => Boolean(s && s.inquiryCode)),
  };
}

function resolveSqliteClassAndSection(
  db: Database.Database,
  yearId: number,
  fsStudent: FirestoreStudentPayload
): { classId: number; className: string; isMinisterial: number; sectionId: number; sectionName: string } {
  const targetClassName = (fsStudent.className || 'السادس العلمي').trim();
  let cls = db
    .prepare('SELECT id, name, is_ministerial as isMinisterial FROM classes WHERE name = ?')
    .get(targetClassName) as { id: number; name: string; isMinisterial: number } | undefined;

  if (!cls && fsStudent.classId) {
    cls = db
      .prepare('SELECT id, name, is_ministerial as isMinisterial FROM classes WHERE id = ?')
      .get(fsStudent.classId) as { id: number; name: string; isMinisterial: number } | undefined;
  }
  if (!cls) {
    cls = db
      .prepare('SELECT id, name, is_ministerial as isMinisterial FROM classes ORDER BY display_order DESC, id DESC LIMIT 1')
      .get() as { id: number; name: string; isMinisterial: number } | undefined;
  }

  const classId = cls?.id || 1;
  const className = cls?.name || targetClassName;
  const isMinisterial = cls?.isMinisterial ?? (className.includes('السادس') ? 1 : 0);

  const targetSectionName = (fsStudent.sectionName || 'أ').trim();
  let sec = db
    .prepare('SELECT id, name FROM sections WHERE class_id = ? AND name = ? AND academic_year_id = ?')
    .get(classId, targetSectionName, yearId) as { id: number; name: string } | undefined;

  if (!sec) {
    db.prepare(
      'INSERT OR IGNORE INTO sections (academic_year_id, class_id, name, is_active) VALUES (?, ?, ?, 1)'
    ).run(yearId, classId, targetSectionName);
    sec = db
      .prepare('SELECT id, name FROM sections WHERE class_id = ? AND name = ? AND academic_year_id = ?')
      .get(classId, targetSectionName, yearId) as { id: number; name: string } | undefined;
  }
  if (!sec) {
    sec = db
      .prepare('SELECT id, name FROM sections WHERE class_id = ? AND academic_year_id = ? ORDER BY id ASC LIMIT 1')
      .get(classId, yearId) as { id: number; name: string } | undefined;
  }

  return {
    classId,
    className,
    isMinisterial,
    sectionId: sec?.id || 1,
    sectionName: sec?.name || targetSectionName,
  };
}

export function ensureStudentInDatabase(
  db: Database.Database,
  fsStudent: FirestoreStudentPayload,
  defaultYearId: number = 1
): any {
  const yearId = fsStudent.academicYearId && fsStudent.academicYearId > 0 ? fsStudent.academicYearId : defaultYearId;
  const yearExists = db.prepare('SELECT id FROM academic_years WHERE id = ?').get(yearId);
  const effectiveYearId = yearExists ? yearId : defaultYearId;

  const { classId, className, isMinisterial, sectionId, sectionName } = resolveSqliteClassAndSection(
    db,
    effectiveYearId,
    fsStudent
  );

  const isActiveInt = fsStudent.isActive !== false ? 1 : 0;
  const notes = fsStudent.notes || '';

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
    .get(fsStudent.inquiryCode, effectiveYearId) as any;

  if (existing) {
    db.prepare(
      `UPDATE students
       SET full_name = ?, class_id = ?, section_id = ?, is_active = ?, notes = ?, updated_at = datetime('now')
       WHERE id = ?`
    ).run(fsStudent.fullName, classId, sectionId, isActiveInt, notes, existing.id);

    return {
      ...existing,
      fullName: fsStudent.fullName,
      classId,
      className,
      isMinisterial,
      sectionId,
      sectionName,
      isActive: isActiveInt,
      notes,
    };
  }

  db.prepare(`
    INSERT INTO students (academic_year_id, full_name, inquiry_code, class_id, section_id, is_active, notes)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(academic_year_id, inquiry_code) DO UPDATE SET
      full_name = excluded.full_name,
      class_id = excluded.class_id,
      section_id = excluded.section_id,
      is_active = excluded.is_active,
      notes = excluded.notes
  `).run(effectiveYearId, fsStudent.fullName, fsStudent.inquiryCode, classId, sectionId, isActiveInt, notes);

  const inserted = db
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
    .get(fsStudent.inquiryCode, effectiveYearId) as any;

  return inserted;
}

// =========================================================================
// GRADES
// =========================================================================

function parseGradeDoc(d: any): FirestoreGradePayload {
  const f = d.fields || {};
  const rawScore = fromFsField(f.score);
  return {
    inquiryCode: String(fromFsField(f.inquiryCode) || '').trim(),
    studentName: String(fromFsField(f.studentName) || ''),
    academicYearId: Number(fromFsField(f.academicYearId)) || 1,
    subjectId: Number(fromFsField(f.subjectId)),
    subjectName: String(fromFsField(f.subjectName) || ''),
    examId: Number(fromFsField(f.examId)),
    examName: String(fromFsField(f.examName) || ''),
    score: rawScore !== null && rawScore !== undefined ? Number(rawScore) : null,
    status: normalizeGradeStatus(fromFsField(f.status)),
    notes: String(fromFsField(f.notes) || ''),
    updatedBy: String(fromFsField(f.updatedBy) || 'system'),
    updatedAt: fromFsField(f.updatedAt) ? String(fromFsField(f.updatedAt)) : undefined,
    publishedAt: fromFsField(f.publishedAt) ? String(fromFsField(f.publishedAt)) : null,
  };
}

export async function saveFirestoreGrade(grade: FirestoreGradePayload): Promise<boolean> {
  const code = String(grade.inquiryCode || '').trim();
  if (!code || !grade.subjectId || !grade.examId) return false;

  const yearId = grade.academicYearId && grade.academicYearId > 0 ? grade.academicYearId : 1;
  const yearPrefix = yearId > 1 ? `y${yearId}_` : '';
  const docId = `${yearPrefix}${code}_${grade.subjectId}_${grade.examId}`;
  const now = new Date().toISOString();

  return patchFsDoc('grades', docId, {
    inquiryCode: toFsField(code),
    studentName: toFsField(grade.studentName || ''),
    academicYearId: toFsField(yearId),
    subjectId: toFsField(grade.subjectId),
    subjectName: toFsField(grade.subjectName || ''),
    examId: toFsField(grade.examId),
    examName: toFsField(grade.examName || ''),
    score: grade.score !== null && grade.score !== undefined ? toFsField(grade.score) : { nullValue: null },
    status: toFsField(grade.status || 'draft'),
    notes: toFsField(grade.notes || ''),
    updatedBy: toFsField(grade.updatedBy || 'system'),
    updatedAt: toFsField(grade.updatedAt || now),
    publishedAt:
      grade.status === 'published'
        ? toFsField(grade.publishedAt || now)
        : { nullValue: null },
  });
}

export async function saveFirestoreGradesBatch(grades: FirestoreGradePayload[]): Promise<void> {
  if (grades.length === 0) return;
  for (let i = 0; i < grades.length; i += 20) {
    const chunk = grades.slice(i, i + 20);
    await Promise.all(chunk.map((g) => saveFirestoreGrade(g)));
  }
}

export async function fetchFirestoreGrades(inquiryCode: string): Promise<FirestoreGradePayload[]> {
  const code = String(inquiryCode || '').trim();
  if (!code) return [];
  const docs = await runQueryByInquiryCode('grades', code);
  return docs.map(parseGradeDoc);
}

export async function listFirestoreGrades(): Promise<{ ok: boolean; grades: FirestoreGradePayload[] }> {
  const { ok, docs } = await listCollectionDocs('grades');
  return {
    ok,
    grades: docs.map(parseGradeDoc).filter((g) => Boolean(g.inquiryCode)),
  };
}

export function ensureGradeInDatabase(db: Database.Database, fsGrade: FirestoreGradePayload): void {
  if (!fsGrade.inquiryCode) return;
  const requestedYear = fsGrade.academicYearId && fsGrade.academicYearId > 0 ? fsGrade.academicYearId : 1;

  let student = db
    .prepare('SELECT id, academic_year_id as academicYearId, class_id as classId FROM students WHERE inquiry_code = ? AND academic_year_id = ?')
    .get(fsGrade.inquiryCode, requestedYear) as { id: number; academicYearId: number; classId: number } | undefined;

  if (!student) {
    student = db
      .prepare('SELECT id, academic_year_id as academicYearId, class_id as classId FROM students WHERE inquiry_code = ? ORDER BY academic_year_id DESC LIMIT 1')
      .get(fsGrade.inquiryCode) as { id: number; academicYearId: number; classId: number } | undefined;
  }
  if (!student) return;

  const yearId = student.academicYearId;

  // Match subject by name within class/global first, then fallback by id
  let subject: { id: number } | undefined;
  if (fsGrade.subjectName) {
    subject = db
      .prepare(
        `SELECT id FROM subjects
         WHERE academic_year_id = ? AND name = ?
         ORDER BY CASE WHEN class_id = ? THEN 0 WHEN class_id IS NULL THEN 1 ELSE 2 END, id ASC
         LIMIT 1`
      )
      .get(yearId, fsGrade.subjectName.trim(), student.classId) as { id: number } | undefined;
  }
  if (!subject && fsGrade.subjectId) {
    subject = db
      .prepare('SELECT id FROM subjects WHERE id = ? AND academic_year_id = ?')
      .get(fsGrade.subjectId, yearId) as { id: number } | undefined;
  }

  let exam: { id: number } | undefined;
  if (fsGrade.examName) {
    exam = db
      .prepare('SELECT id FROM exams WHERE academic_year_id = ? AND name = ? LIMIT 1')
      .get(yearId, fsGrade.examName.trim()) as { id: number } | undefined;
  }
  if (!exam && fsGrade.examId) {
    exam = db
      .prepare('SELECT id FROM exams WHERE id = ? AND academic_year_id = ?')
      .get(fsGrade.examId, yearId) as { id: number } | undefined;
  }

  if (!subject || !exam) return;

  db.prepare(`
    INSERT INTO grades (academic_year_id, student_id, subject_id, exam_id, score, status, notes, updated_by, updated_at, published_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), ?)
    ON CONFLICT(student_id, subject_id, exam_id) DO UPDATE SET
      score = excluded.score,
      status = excluded.status,
      notes = excluded.notes,
      updated_by = excluded.updated_by,
      updated_at = datetime('now'),
      published_at = excluded.published_at
  `).run(
    yearId,
    student.id,
    subject.id,
    exam.id,
    fsGrade.score,
    fsGrade.status,
    fsGrade.notes || '',
    fsGrade.updatedBy || 'firestore',
    fsGrade.status === 'published' ? fsGrade.publishedAt || new Date().toISOString().slice(0, 19).replace('T', ' ') : null
  );
}

export async function pushSqliteGradesToFirestore(
  db: Database.Database,
  options: {
    yearId?: number;
    examId?: number;
    subjectId?: number | null;
    classId?: number | null;
    sectionId?: number | null;
    studentIds?: number[];
  }
): Promise<void> {
  const conds: string[] = [];
  const params: Array<string | number> = [];

  if (options.yearId) {
    conds.push('g.academic_year_id = ?');
    params.push(options.yearId);
  }
  if (options.examId) {
    conds.push('g.exam_id = ?');
    params.push(options.examId);
  }
  if (options.subjectId) {
    conds.push('g.subject_id = ?');
    params.push(options.subjectId);
  }
  if (options.classId) {
    conds.push('st.class_id = ?');
    params.push(options.classId);
  }
  if (options.sectionId) {
    conds.push('st.section_id = ?');
    params.push(options.sectionId);
  }
  if (options.studentIds && options.studentIds.length > 0) {
    conds.push(`g.student_id IN (${options.studentIds.map(() => '?').join(',')})`);
    params.push(...options.studentIds);
  }

  const whereSql = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : '';
  const rows = db
    .prepare(
      `SELECT st.inquiry_code as inquiryCode, st.full_name as studentName,
              g.academic_year_id as academicYearId, g.subject_id as subjectId, sub.name as subjectName,
              g.exam_id as examId, ex.name as examName, g.score, g.status, g.notes,
              g.updated_by as updatedBy, g.updated_at as updatedAt, g.published_at as publishedAt
       FROM grades g
       JOIN students st ON st.id = g.student_id
       JOIN subjects sub ON sub.id = g.subject_id
       JOIN exams ex ON ex.id = g.exam_id
       ${whereSql}`
    )
    .all(...params) as FirestoreGradePayload[];

  await saveFirestoreGradesBatch(rows);
}

// =========================================================================
// ATTENDANCE (DIRECT & DAILY)
// =========================================================================

function parseDirectAttendanceDoc(d: any): FirestoreDirectAttendancePayload {
  const f = d.fields || {};
  const docCode = d.name?.split('/').pop() || '';
  return {
    inquiryCode: String(fromFsField(f.inquiryCode) || docCode).trim(),
    studentName: String(fromFsField(f.studentName) || ''),
    academicYearId: Number(fromFsField(f.academicYearId)) || 1,
    fullAbsentDays: Math.max(0, Math.floor(Number(fromFsField(f.fullAbsentDays)) || 0)),
    absentLessons: Math.max(0, Math.floor(Number(fromFsField(f.absentLessons)) || 0)),
    leaveDays: Math.max(0, Math.floor(Number(fromFsField(f.leaveDays)) || 0)),
    notes: String(fromFsField(f.notes) || ''),
    publishStatus: fromFsField(f.publishStatus) === 'published' ? 'published' : 'draft',
    updatedBy: String(fromFsField(f.updatedBy) || 'system'),
    updatedAt: fromFsField(f.updatedAt) ? String(fromFsField(f.updatedAt)) : undefined,
    publishedAt: fromFsField(f.publishedAt) ? String(fromFsField(f.publishedAt)) : null,
  };
}

export async function saveFirestoreDirectAttendance(entry: FirestoreDirectAttendancePayload): Promise<boolean> {
  const code = String(entry.inquiryCode || '').trim();
  if (!code) return false;
  const yearId = entry.academicYearId && entry.academicYearId > 0 ? entry.academicYearId : 1;
  const docId = yearId > 1 ? `y${yearId}_${code}` : code;

  if (entry.fullAbsentDays === 0 && entry.absentLessons === 0 && entry.leaveDays === 0) {
    return deleteFsDoc('attendance_direct', docId);
  }

  const now = new Date().toISOString();
  return patchFsDoc('attendance_direct', docId, {
    inquiryCode: toFsField(code),
    studentName: toFsField(entry.studentName || ''),
    academicYearId: toFsField(yearId),
    fullAbsentDays: toFsField(entry.fullAbsentDays),
    absentLessons: toFsField(entry.absentLessons),
    leaveDays: toFsField(entry.leaveDays),
    notes: toFsField(entry.notes || ''),
    publishStatus: toFsField(entry.publishStatus || 'draft'),
    updatedBy: toFsField(entry.updatedBy || 'system'),
    updatedAt: toFsField(entry.updatedAt || now),
    publishedAt:
      entry.publishStatus === 'published'
        ? toFsField(entry.publishedAt || now)
        : { nullValue: null },
  });
}

export async function saveFirestoreDirectAttendanceBatch(
  entries: FirestoreDirectAttendancePayload[]
): Promise<void> {
  if (entries.length === 0) return;
  for (let i = 0; i < entries.length; i += 20) {
    const chunk = entries.slice(i, i + 20);
    await Promise.all(chunk.map((e) => saveFirestoreDirectAttendance(e)));
  }
}

export async function fetchFirestoreDirectAttendance(
  inquiryCode: string
): Promise<FirestoreDirectAttendancePayload[]> {
  const code = String(inquiryCode || '').trim();
  if (!code) return [];
  const results: FirestoreDirectAttendancePayload[] = [];
  const direct = await getFsDoc('attendance_direct', code);
  if (direct) {
    results.push(parseDirectAttendanceDoc({ name: `attendance_direct/${code}`, fields: direct }));
  }
  const queried = await runQueryByInquiryCode('attendance_direct', code);
  for (const d of queried) {
    const parsed = parseDirectAttendanceDoc(d);
    if (!results.some((r) => r.academicYearId === parsed.academicYearId)) {
      results.push(parsed);
    }
  }
  return results;
}

export async function listFirestoreDirectAttendance(): Promise<{
  ok: boolean;
  entries: FirestoreDirectAttendancePayload[];
}> {
  const { ok, docs } = await listCollectionDocs('attendance_direct');
  return {
    ok,
    entries: docs.map(parseDirectAttendanceDoc).filter((e) => Boolean(e.inquiryCode)),
  };
}

export function ensureDirectAttendanceInDatabase(
  db: Database.Database,
  entry: FirestoreDirectAttendancePayload
): void {
  if (!entry.inquiryCode) return;
  const yearId = entry.academicYearId && entry.academicYearId > 0 ? entry.academicYearId : 1;
  const student = db
    .prepare('SELECT id, academic_year_id as academicYearId FROM students WHERE inquiry_code = ? AND academic_year_id = ?')
    .get(entry.inquiryCode, yearId) as { id: number; academicYearId: number } | undefined;
  if (!student) return;

  if (entry.fullAbsentDays === 0 && entry.absentLessons === 0 && entry.leaveDays === 0) {
    db.prepare('DELETE FROM student_attendance_direct WHERE academic_year_id = ? AND student_id = ?').run(
      student.academicYearId,
      student.id
    );
    return;
  }

  db.prepare(`
    INSERT INTO student_attendance_direct
      (academic_year_id, student_id, full_absent_days, absent_lessons, leave_days, notes, publish_status, updated_by, updated_at, published_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), ?)
    ON CONFLICT(academic_year_id, student_id) DO UPDATE SET
      full_absent_days = excluded.full_absent_days,
      absent_lessons = excluded.absent_lessons,
      leave_days = excluded.leave_days,
      notes = excluded.notes,
      publish_status = excluded.publish_status,
      updated_by = excluded.updated_by,
      updated_at = datetime('now'),
      published_at = excluded.published_at
  `).run(
    student.academicYearId,
    student.id,
    entry.fullAbsentDays,
    entry.absentLessons,
    entry.leaveDays,
    entry.notes || '',
    entry.publishStatus,
    entry.updatedBy || 'firestore',
    entry.publishStatus === 'published'
      ? entry.publishedAt || new Date().toISOString().slice(0, 19).replace('T', ' ')
      : null
  );
}

function parseDailyAttendanceDoc(d: any): FirestoreDailyAttendancePayload {
  const f = d.fields || {};
  return {
    inquiryCode: String(fromFsField(f.inquiryCode) || '').trim(),
    studentName: String(fromFsField(f.studentName) || ''),
    academicYearId: Number(fromFsField(f.academicYearId)) || 1,
    date: String(fromFsField(f.date) || '').trim(),
    lessonNumber: Number(fromFsField(f.lessonNumber)) || 1,
    status: fromFsField(f.status) === 'leave' ? 'leave' : 'absent',
    reason: String(fromFsField(f.reason) || ''),
    notes: String(fromFsField(f.notes) || ''),
    publishStatus: fromFsField(f.publishStatus) === 'published' ? 'published' : 'draft',
    updatedBy: String(fromFsField(f.updatedBy) || 'system'),
    updatedAt: fromFsField(f.updatedAt) ? String(fromFsField(f.updatedAt)) : undefined,
    publishedAt: fromFsField(f.publishedAt) ? String(fromFsField(f.publishedAt)) : null,
  };
}

export async function saveFirestoreDailyAttendanceLesson(
  entry: FirestoreDailyAttendancePayload
): Promise<boolean> {
  const code = String(entry.inquiryCode || '').trim();
  if (!code || !entry.date) return false;
  const yearId = entry.academicYearId && entry.academicYearId > 0 ? entry.academicYearId : 1;
  const yearPrefix = yearId > 1 ? `y${yearId}_` : '';
  const docId = `${yearPrefix}${code}_${entry.date}_${entry.lessonNumber}`;
  const now = new Date().toISOString();

  return patchFsDoc('attendance', docId, {
    inquiryCode: toFsField(code),
    studentName: toFsField(entry.studentName || ''),
    academicYearId: toFsField(yearId),
    date: toFsField(entry.date),
    lessonNumber: toFsField(entry.lessonNumber),
    status: toFsField(entry.status),
    reason: toFsField(entry.reason || ''),
    notes: toFsField(entry.notes || ''),
    publishStatus: toFsField(entry.publishStatus || 'draft'),
    updatedBy: toFsField(entry.updatedBy || 'system'),
    updatedAt: toFsField(entry.updatedAt || now),
    publishedAt:
      entry.publishStatus === 'published'
        ? toFsField(entry.publishedAt || now)
        : { nullValue: null },
  });
}

export async function deleteFirestoreDailyAttendanceLesson(
  inquiryCode: string,
  date: string,
  lessonNumber: number,
  academicYearId: number = 1
): Promise<boolean> {
  const code = String(inquiryCode || '').trim();
  if (!code || !date) return false;
  const yearPrefix = academicYearId > 1 ? `y${academicYearId}_` : '';
  const docId = `${yearPrefix}${code}_${date}_${lessonNumber}`;
  return deleteFsDoc('attendance', docId);
}

export async function syncDailyAttendanceEntriesToFirestore(params: {
  academicYearId: number;
  actorUsername: string;
  publishStatus: 'draft' | 'published';
  studentMap: Map<number, { inquiryCode: string; fullName: string }>;
  entries: Array<{
    studentId: number;
    date: string;
    notes?: string;
    lessons: Array<{ lessonNumber: number; status: 'present' | 'absent' | 'leave'; reason?: string }>;
  }>;
}): Promise<void> {
  const ops: Array<() => Promise<boolean>> = [];
  for (const entry of params.entries) {
    const stu = params.studentMap.get(entry.studentId);
    if (!stu?.inquiryCode) continue;
    for (const l of entry.lessons) {
      if (l.status === 'present') {
        ops.push(() =>
          deleteFirestoreDailyAttendanceLesson(
            stu.inquiryCode,
            entry.date,
            l.lessonNumber,
            params.academicYearId
          )
        );
      } else {
        const lessonStatus: 'absent' | 'leave' = l.status;
        ops.push(() =>
          saveFirestoreDailyAttendanceLesson({
            inquiryCode: stu.inquiryCode,
            studentName: stu.fullName,
            academicYearId: params.academicYearId,
            date: entry.date,
            lessonNumber: l.lessonNumber,
            status: lessonStatus,
            reason: l.reason || '',
            notes: entry.notes || '',
            publishStatus: params.publishStatus,
            updatedBy: params.actorUsername,
          })
        );
      }
    }
  }
  for (let i = 0; i < ops.length; i += 20) {
    await Promise.all(ops.slice(i, i + 20).map((fn) => fn()));
  }
}

export async function fetchFirestoreDailyAttendance(
  inquiryCode: string
): Promise<FirestoreDailyAttendancePayload[]> {
  const code = String(inquiryCode || '').trim();
  if (!code) return [];
  const docs = await runQueryByInquiryCode('attendance', code);
  return docs.map(parseDailyAttendanceDoc);
}

export async function listFirestoreDailyAttendance(): Promise<{
  ok: boolean;
  entries: FirestoreDailyAttendancePayload[];
}> {
  const { ok, docs } = await listCollectionDocs('attendance');
  return {
    ok,
    entries: docs.map(parseDailyAttendanceDoc).filter((e) => Boolean(e.inquiryCode && e.date)),
  };
}

export function ensureDailyAttendanceInDatabase(
  db: Database.Database,
  entry: FirestoreDailyAttendancePayload
): void {
  if (!entry.inquiryCode || !entry.date) return;
  const yearId = entry.academicYearId && entry.academicYearId > 0 ? entry.academicYearId : 1;
  const student = db
    .prepare('SELECT id, academic_year_id as academicYearId FROM students WHERE inquiry_code = ? AND academic_year_id = ?')
    .get(entry.inquiryCode, yearId) as { id: number; academicYearId: number } | undefined;
  if (!student) return;

  db.prepare(`
    INSERT INTO student_attendance
      (academic_year_id, student_id, attendance_date, lesson_number, status, reason, notes, publish_status, updated_by, updated_at, published_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), ?)
    ON CONFLICT(academic_year_id, student_id, attendance_date, lesson_number) DO UPDATE SET
      status = excluded.status,
      reason = excluded.reason,
      notes = excluded.notes,
      publish_status = excluded.publish_status,
      updated_by = excluded.updated_by,
      updated_at = datetime('now'),
      published_at = excluded.published_at
  `).run(
    student.academicYearId,
    student.id,
    entry.date,
    entry.lessonNumber,
    entry.status,
    entry.reason || '',
    entry.notes || '',
    entry.publishStatus,
    entry.updatedBy || 'firestore',
    entry.publishStatus === 'published'
      ? entry.publishedAt || new Date().toISOString().slice(0, 19).replace('T', ' ')
      : null
  );
}

export async function pushSqliteAttendancePublishStatusToFirestore(
  db: Database.Database,
  params: {
    academicYearId: number;
    studentIds?: number[];
    date?: string;
    classId?: number | null;
    sectionId?: number | null;
  }
): Promise<void> {
  const conds = ['sa.academic_year_id = ?'];
  const sqlParams: Array<string | number> = [params.academicYearId];
  if (params.date) {
    conds.push('sa.attendance_date = ?');
    sqlParams.push(params.date);
  }
  if (params.studentIds && params.studentIds.length > 0) {
    conds.push(`sa.student_id IN (${params.studentIds.map(() => '?').join(',')})`);
    sqlParams.push(...params.studentIds);
  } else {
    if (params.classId) {
      conds.push('st.class_id = ?');
      sqlParams.push(params.classId);
    }
    if (params.sectionId) {
      conds.push('st.section_id = ?');
      sqlParams.push(params.sectionId);
    }
  }

  const dailyRows = db
    .prepare(
      `SELECT st.inquiry_code as inquiryCode, st.full_name as studentName,
              sa.academic_year_id as academicYearId, sa.attendance_date as date,
              sa.lesson_number as lessonNumber, sa.status, sa.reason, sa.notes,
              sa.publish_status as publishStatus, sa.updated_by as updatedBy,
              sa.updated_at as updatedAt, sa.published_at as publishedAt
       FROM student_attendance sa
       JOIN students st ON st.id = sa.student_id
       WHERE ${conds.join(' AND ')}`
    )
    .all(...sqlParams) as FirestoreDailyAttendancePayload[];

  for (let i = 0; i < dailyRows.length; i += 20) {
    await Promise.all(dailyRows.slice(i, i + 20).map((r) => saveFirestoreDailyAttendanceLesson(r)));
  }

  if (!params.date) {
    const dConds = ['sad.academic_year_id = ?'];
    const dParams: Array<string | number> = [params.academicYearId];
    if (params.studentIds && params.studentIds.length > 0) {
      dConds.push(`sad.student_id IN (${params.studentIds.map(() => '?').join(',')})`);
      dParams.push(...params.studentIds);
    } else {
      if (params.classId) {
        dConds.push('st.class_id = ?');
        dParams.push(params.classId);
      }
      if (params.sectionId) {
        dConds.push('st.section_id = ?');
        dParams.push(params.sectionId);
      }
    }
    const directRows = db
      .prepare(
        `SELECT st.inquiry_code as inquiryCode, st.full_name as studentName,
                sad.academic_year_id as academicYearId, sad.full_absent_days as fullAbsentDays,
                sad.absent_lessons as absentLessons, sad.leave_days as leaveDays,
                sad.notes, sad.publish_status as publishStatus,
                sad.updated_by as updatedBy, sad.updated_at as updatedAt, sad.published_at as publishedAt
         FROM student_attendance_direct sad
         JOIN students st ON st.id = sad.student_id
         WHERE ${dConds.join(' AND ')}`
      )
      .all(...dParams) as FirestoreDirectAttendancePayload[];

    await saveFirestoreDirectAttendanceBatch(directRows);
  }
}

// =========================================================================
// SETTINGS, STRUCTURE & ANNOUNCEMENTS
// =========================================================================

export async function saveFirestoreSettings(settings: SchoolSettings): Promise<boolean> {
  return patchFsDoc('school_state', 'settings', {
    schoolName: toFsField(settings.schoolName),
    republicHeader: toFsField(settings.republicHeader),
    ministryHeader: toFsField(settings.ministryHeader),
    directorate: toFsField(settings.directorate),
    academicYear: toFsField(settings.academicYear),
    contactInfo: toFsField(settings.contactInfo),
    footerText: toFsField(settings.footerText),
    printNote: toFsField(settings.printNote),
    emblemUrl: toFsField(settings.emblemUrl),
    ministrySealUrl: toFsField(settings.ministrySealUrl),
    primaryColor: toFsField(settings.primaryColor),
    accentColor: toFsField(settings.accentColor),
    publicSyncMode: toFsField(settings.publicSyncMode || 'all_updates'),
    updatedAt: toFsField(new Date().toISOString()),
  });
}

export async function syncSettingsFromFirestore(db: Database.Database): Promise<void> {
  const fields = await getFsDoc('school_state', 'settings');
  if (!fields) return;
  const keys: Array<keyof SchoolSettings> = [
    'schoolName',
    'republicHeader',
    'ministryHeader',
    'directorate',
    'academicYear',
    'contactInfo',
    'footerText',
    'printNote',
    'emblemUrl',
    'ministrySealUrl',
    'primaryColor',
    'accentColor',
    'publicSyncMode',
  ];
  const stmt = db.prepare(
    "INSERT INTO settings (key, value, updated_at) VALUES (?, ?, datetime('now')) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')"
  );
  db.transaction(() => {
    for (const k of keys) {
      const val = fromFsField(fields[k]);
      if (typeof val === 'string' && val.length > 0) {
        stmt.run(k, val);
      }
    }
  })();
}

export async function saveFirestoreStructure(db: Database.Database): Promise<boolean> {
  const years = db.prepare('SELECT * FROM academic_years ORDER BY id ASC').all();
  const classes = db.prepare('SELECT * FROM classes ORDER BY display_order ASC, id ASC').all();
  const sections = db
    .prepare(
      `SELECT s.*, c.name as class_name FROM sections s JOIN classes c ON c.id = s.class_id ORDER BY s.id ASC`
    )
    .all();
  const subjects = db
    .prepare(
      `SELECT sub.*, c.name as class_name, sec.name as section_name
       FROM subjects sub
       LEFT JOIN classes c ON c.id = sub.class_id
       LEFT JOIN sections sec ON sec.id = sub.section_id
       ORDER BY sub.id ASC`
    )
    .all();
  const exams = db.prepare('SELECT * FROM exams ORDER BY display_order ASC, id ASC').all();

  return patchFsDoc('school_state', 'structure', {
    payloadJson: toFsField(JSON.stringify({ years, classes, sections, subjects, exams })),
    updatedAt: toFsField(new Date().toISOString()),
  });
}

export async function syncStructureFromFirestore(db: Database.Database): Promise<void> {
  const fields = await getFsDoc('school_state', 'structure');
  const rawJson = fields ? fromFsField(fields.payloadJson) : null;
  if (typeof rawJson !== 'string' || !rawJson) return;

  try {
    const parsed = JSON.parse(rawJson) as {
      years?: any[];
      classes?: any[];
      sections?: any[];
      subjects?: any[];
      exams?: any[];
    };

    db.transaction(() => {
      if (Array.isArray(parsed.years)) {
        for (const y of parsed.years) {
          if (!y?.name) continue;
          db.prepare(
            `INSERT INTO academic_years (
               name, is_current, is_active,
               grade6_max_fail_subjects, grade6_decision_bonus,
               exemption_general_min_avg, exemption_min_subject, exemption_individual_min,
               attendance_lessons_per_day, attendance_lessons_to_day,
               attendance_warning1_days, attendance_warning2_days, attendance_warning3_days
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(name) DO UPDATE SET
               is_current = excluded.is_current,
               is_active = excluded.is_active,
               grade6_max_fail_subjects = excluded.grade6_max_fail_subjects,
               grade6_decision_bonus = excluded.grade6_decision_bonus,
               exemption_general_min_avg = excluded.exemption_general_min_avg,
               exemption_min_subject = excluded.exemption_min_subject,
               exemption_individual_min = excluded.exemption_individual_min,
               attendance_lessons_per_day = excluded.attendance_lessons_per_day,
               attendance_lessons_to_day = excluded.attendance_lessons_to_day,
               attendance_warning1_days = excluded.attendance_warning1_days,
               attendance_warning2_days = excluded.attendance_warning2_days,
               attendance_warning3_days = excluded.attendance_warning3_days`
          ).run(
            String(y.name),
            y.is_current ? 1 : 0,
            y.is_active !== 0 ? 1 : 0,
            Number(y.grade6_max_fail_subjects ?? 3),
            Number(y.grade6_decision_bonus ?? 10),
            (() => {
              const raw = Number(y.exemption_general_min_avg);
              if (!Number.isFinite(raw)) return 85;
              if (!y.exemption_rule_v2 && raw === 75) return 85;
              return raw;
            })(),
            Number(y.exemption_min_subject ?? 75),
            Number(y.exemption_individual_min ?? 90),
            Number(y.attendance_lessons_per_day ?? 6),
            Number(y.attendance_lessons_to_day ?? 4),
            Number(y.attendance_warning1_days ?? 5),
            Number(y.attendance_warning2_days ?? 10),
            Number(y.attendance_warning3_days ?? 15)
          );
        }
      }

      if (Array.isArray(parsed.classes)) {
        for (const c of parsed.classes) {
          if (!c?.name || String(c.name).includes('الأدبي')) continue;
          db.prepare(
            `INSERT INTO classes (name, display_order, is_ministerial)
             VALUES (?, ?, ?)
             ON CONFLICT(name) DO UPDATE SET
               display_order = excluded.display_order,
               is_ministerial = excluded.is_ministerial`
          ).run(String(c.name), Number(c.display_order ?? 1), c.is_ministerial ? 1 : 0);
        }
      }

      if (Array.isArray(parsed.sections)) {
        for (const s of parsed.sections) {
          if (!s?.name || !s?.class_name) continue;
          const cls = db.prepare('SELECT id FROM classes WHERE name = ?').get(String(s.class_name)) as
            | { id: number }
            | undefined;
          if (!cls) continue;
          const yId = Number(s.academic_year_id || 1);
          const yOk = db.prepare('SELECT id FROM academic_years WHERE id = ?').get(yId);
          if (!yOk) continue;
          db.prepare(
            `INSERT INTO sections (academic_year_id, class_id, name, is_active)
             VALUES (?, ?, ?, ?)
             ON CONFLICT(academic_year_id, class_id, name) DO UPDATE SET is_active = excluded.is_active`
          ).run(yId, cls.id, String(s.name), s.is_active !== 0 ? 1 : 0);
        }
      }

      if (Array.isArray(parsed.exams)) {
        for (const e of parsed.exams) {
          if (!e?.name) continue;
          const yId = Number(e.academic_year_id || 1);
          const yOk = db.prepare('SELECT id FROM academic_years WHERE id = ?').get(yId);
          if (!yOk) continue;
          db.prepare(
            `INSERT INTO exams (academic_year_id, name, display_order, is_active, academic_year)
             VALUES (?, ?, ?, ?, ?)
             ON CONFLICT(academic_year_id, name) DO UPDATE SET
               display_order = excluded.display_order,
               is_active = excluded.is_active`
          ).run(
            yId,
            String(e.name),
            Number(e.display_order ?? 1),
            e.is_active !== 0 ? 1 : 0,
            String(
              e.academic_year ||
                (Array.isArray(parsed.years)
                  ? parsed.years.find((yr: any) => Number(yr?.id) === yId)?.name
                  : '') ||
                ''
            )
          );
        }
      }

      if (Array.isArray(parsed.subjects)) {
        for (const sub of parsed.subjects) {
          if (!sub?.name) continue;
          const yId = Number(sub.academic_year_id || 1);
          const yOk = db.prepare('SELECT id FROM academic_years WHERE id = ?').get(yId);
          if (!yOk) continue;
          const cls = sub.class_name
            ? (db.prepare('SELECT id FROM classes WHERE name = ?').get(String(sub.class_name)) as
                | { id: number }
                | undefined)
            : undefined;
          const classId = cls?.id ?? null;
          const existing = db
            .prepare(
              'SELECT id FROM subjects WHERE academic_year_id = ? AND name = ? AND COALESCE(class_id, 0) = COALESCE(?, 0)'
            )
            .get(yId, String(sub.name), classId) as { id: number } | undefined;
          if (existing) {
            db.prepare(
              'UPDATE subjects SET max_score = ?, display_order = ?, is_active = ? WHERE id = ?'
            ).run(
              Number(sub.max_score ?? 100),
              Number(sub.display_order ?? 1),
              sub.is_active !== 0 ? 1 : 0,
              existing.id
            );
          } else {
            db.prepare(
              'INSERT INTO subjects (academic_year_id, name, max_score, display_order, class_id, section_id, is_active) VALUES (?, ?, ?, ?, ?, NULL, ?)'
            ).run(
              yId,
              String(sub.name),
              Number(sub.max_score ?? 100),
              Number(sub.display_order ?? 1),
              classId,
              sub.is_active !== 0 ? 1 : 0
            );
          }
        }
      }
    })();
  } catch (err) {
    console.warn('syncStructureFromFirestore parse warning:', err);
  }
}

export async function saveFirestoreAnnouncement(item: FirestoreAnnouncementPayload): Promise<boolean> {
  return patchFsDoc('announcements', String(item.id), {
    id: toFsField(item.id),
    title: toFsField(item.title),
    customTitle: toFsField(item.customTitle ?? null),
    body: toFsField(item.body ?? ''),
    publishDate: toFsField(item.publishDate),
    status: toFsField(item.status),
    category: toFsField(item.category || 'إعلان'),
    attachments: toFsField(Array.isArray(item.attachments) ? item.attachments : []),
    voiceNote: toFsField(item.voiceNote ?? null),
    authorRole: toFsField(item.authorRole || 'owner'),
    authorUsername: toFsField(item.authorUsername || item.createdBy || 'admin'),
    authorFullName: toFsField(item.authorFullName || ''),
    authorSignature: toFsField(item.authorSignature || 'إعدادية المنتظر'),
    audienceMode: toFsField(item.audienceMode || 'all'),
    audienceTargets: toFsField(Array.isArray(item.audienceTargets) ? item.audienceTargets : []),
    audienceTargetKeys: toFsField(
      Array.isArray(item.audienceTargetKeys) && item.audienceTargetKeys.length > 0
        ? item.audienceTargetKeys
        : ['all']
    ),
    audienceSummary: toFsField(item.audienceSummary || 'الجميع'),
    createdBy: toFsField(item.createdBy || 'admin'),
    createdAt: toFsField(item.createdAt || new Date().toISOString()),
    updatedAt: toFsField(item.updatedAt || item.createdAt || new Date().toISOString()),
  });
}

export async function deleteFirestoreAnnouncement(id: number): Promise<boolean> {
  return deleteFsDoc('announcements', String(id));
}

export async function listWeeklySchedulesFromFirestore(): Promise<any[]> {
  const { ok, docs } = await listCollectionDocs('weekly_schedules');
  if (!ok || docs.length === 0) return [];
  return docs
    .map((d) => {
      const f = d.fields || {};
      return {
        id: String(fromFsField(f.id) || d.name?.split('/').pop() || ''),
        academicYearId: Number(fromFsField(f.academicYearId) || 1),
        classId: Number(fromFsField(f.classId) || 0),
        className: String(fromFsField(f.className) || ''),
        sectionId: Number(fromFsField(f.sectionId) || 0),
        sectionName: String(fromFsField(f.sectionName) || ''),
        teacherUsername: fromFsField(f.teacherUsername) ? String(fromFsField(f.teacherUsername)) : null,
        teacherName: String(fromFsField(f.teacherName) || ''),
        subjectName: String(fromFsField(f.subjectName) || ''),
      };
    })
    .filter((w) => w.classId > 0 && w.sectionId > 0);
}

export async function syncAnnouncementsFromFirestore(db: Database.Database): Promise<void> {
  const { ok, docs } = await listCollectionDocs('announcements');
  if (!ok || docs.length === 0) return;

  db.transaction(() => {
    for (const d of docs) {
      const f = d.fields || {};
      const id = Number(fromFsField(f.id) || d.name?.split('/').pop());
      const title = String(fromFsField(f.title) || '').trim();
      const customTitle = fromFsField(f.customTitle) ? String(fromFsField(f.customTitle)).trim() : null;
      const body = String(fromFsField(f.body) || '').trim();
      const attachmentsRaw = fromFsField(f.attachments);
      const attachments = Array.isArray(attachmentsRaw) ? attachmentsRaw : [];
      const voiceNoteRaw = fromFsField(f.voiceNote);
      const voiceNote = voiceNoteRaw && typeof voiceNoteRaw === 'object' ? voiceNoteRaw : null;

      if (!title && !body && attachments.length === 0 && !voiceNote) continue;

      const publishDate = String(fromFsField(f.publishDate) || new Date().toISOString().slice(0, 10));
      const statusRaw = String(fromFsField(f.status) || 'published');
      const status = ['published', 'draft', 'archived'].includes(statusRaw) ? statusRaw : 'published';
      const category = String(fromFsField(f.category) || 'إعلان');
      const authorRole = String(fromFsField(f.authorRole) || 'owner');
      const createdBy = String(fromFsField(f.createdBy) || 'admin');
      const authorUsername = String(fromFsField(f.authorUsername) || createdBy);
      const authorFullName = String(fromFsField(f.authorFullName) || '');
      const authorSignature = String(fromFsField(f.authorSignature) || 'إعدادية المنتظر');
      const audienceMode = String(fromFsField(f.audienceMode) || 'all');
      const audienceTargetsRaw = fromFsField(f.audienceTargets);
      const audienceTargets = Array.isArray(audienceTargetsRaw) ? audienceTargetsRaw : [];
      const audienceTargetKeysRaw = fromFsField(f.audienceTargetKeys);
      const audienceTargetKeys =
        Array.isArray(audienceTargetKeysRaw) && audienceTargetKeysRaw.length > 0
          ? audienceTargetKeysRaw
          : ['all'];
      const audienceSummary = String(fromFsField(f.audienceSummary) || 'الجميع');
      const createdAt = String(fromFsField(f.createdAt) || new Date().toISOString());
      const updatedAt = String(fromFsField(f.updatedAt) || createdAt);

      if (Number.isInteger(id) && id > 0) {
        db.prepare(
          `INSERT INTO announcements (
             id, title, custom_title, body, publish_date, status, category,
             attachments_json, voice_note_json, author_role, author_username, author_full_name, author_signature,
             audience_mode, audience_targets_json, audience_target_keys_json, audience_summary,
             created_by, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             title = excluded.title,
             custom_title = excluded.custom_title,
             body = excluded.body,
             publish_date = excluded.publish_date,
             status = excluded.status,
             category = excluded.category,
             attachments_json = excluded.attachments_json,
             voice_note_json = excluded.voice_note_json,
             author_role = excluded.author_role,
             author_username = excluded.author_username,
             author_full_name = excluded.author_full_name,
             author_signature = excluded.author_signature,
             audience_mode = excluded.audience_mode,
             audience_targets_json = excluded.audience_targets_json,
             audience_target_keys_json = excluded.audience_target_keys_json,
             audience_summary = excluded.audience_summary,
             updated_at = excluded.updated_at`
        ).run(
          id,
          title || category,
          customTitle,
          body,
          publishDate,
          status,
          category,
          JSON.stringify(attachments),
          voiceNote ? JSON.stringify(voiceNote) : null,
          authorRole,
          authorUsername,
          authorFullName,
          authorSignature,
          audienceMode,
          JSON.stringify(audienceTargets),
          JSON.stringify(audienceTargetKeys),
          audienceSummary,
          createdBy,
          createdAt,
          updatedAt
        );
      }
    }
  })();
}

// =========================================================================
// AUTHORITATIVE BOOT & ON-DEMAND CLOUD SYNC (WITH MUTEX)
// =========================================================================

let activeBootSync: Promise<void> | null = null;
let lastFullSyncAt = 0;

export async function syncFirestoreOnBoot(
  db: Database.Database,
  options: { force?: boolean } = {}
): Promise<void> {
  if (activeBootSync) {
    return activeBootSync;
  }
  const now = Date.now();
  if (!options.force && lastFullSyncAt > 0 && now - lastFullSyncAt < 8000) {
    return;
  }

  activeBootSync = (async () => {
    try {
      await syncSettingsFromFirestore(db);
      await syncStructureFromFirestore(db);
      await syncAnnouncementsFromFirestore(db);

      const { ok: stuOk, students: fsStudents } = await listFirestoreStudents();
      if (stuOk) {
        if (fsStudents.length > 0) {
          const fsCodes = new Set(fsStudents.map((s) => s.inquiryCode));
          for (const fsStu of fsStudents) {
            ensureStudentInDatabase(db, fsStu, 1);
          }
          // Firestore is authoritative: remove stale local students deleted from Firestore
          const localStudents = db
            .prepare('SELECT id, inquiry_code as inquiryCode FROM students')
            .all() as Array<{ id: number; inquiryCode: string }>;
          for (const ls of localStudents) {
            if (!fsCodes.has(ls.inquiryCode)) {
              db.prepare('DELETE FROM students WHERE id = ?').run(ls.id);
            }
          }
        } else {
          // Check if Cloud Firestore is brand new (meta not initialized yet) before removing local data
          const metaDoc = await getFsDoc('school_state', 'meta');
          if (metaDoc && fromFsField(metaDoc.initialized) === true) {
            db.prepare('DELETE FROM students').run();
          } else {
            const localStudents = db
              .prepare(
                `SELECT st.id, st.academic_year_id as academicYearId, st.full_name as fullName,
                        st.inquiry_code as inquiryCode, st.class_id as classId, st.section_id as sectionId,
                        c.name as className, sec.name as sectionName, st.is_active as isActive, st.notes
                 FROM students st
                 JOIN classes c ON c.id = st.class_id
                 JOIN sections sec ON sec.id = st.section_id`
              )
              .all() as FirestoreStudentPayload[];
            for (const ls of localStudents) {
              await saveFirestoreStudent(ls);
            }
          }
        }
        await patchFsDoc('school_state', 'meta', {
          initialized: toFsField(true),
          lastSyncedAt: toFsField(new Date().toISOString()),
        });
      }

      const [gradesRes, directRes, dailyRes] = await Promise.all([
        listFirestoreGrades(),
        listFirestoreDirectAttendance(),
        listFirestoreDailyAttendance(),
      ]);

      if (gradesRes.ok) {
        db.transaction(() => {
          for (const g of gradesRes.grades) {
            ensureGradeInDatabase(db, g);
          }
        })();
      }
      if (directRes.ok) {
        db.transaction(() => {
          for (const d of directRes.entries) {
            ensureDirectAttendanceInDatabase(db, d);
          }
        })();
      }
      if (dailyRes.ok) {
        db.transaction(() => {
          for (const dl of dailyRes.entries) {
            ensureDailyAttendanceInDatabase(db, dl);
          }
        })();
      }

      lastFullSyncAt = Date.now();
    } catch (error) {
      console.error('syncFirestoreOnBoot error:', error);
    } finally {
      activeBootSync = null;
    }
  })();

  return activeBootSync;
}

export async function hydrateStudentFromFirestoreByCode(
  db: Database.Database,
  inquiryCode: string,
  yearId: number
): Promise<any | null> {
  const code = normalizeSyncInquiryCode(inquiryCode);
  if (!code) return null;

  const fsStu = await fetchFirestoreStudent(code);
  if (!fsStu) return null;

  const studentRow = ensureStudentInDatabase(db, fsStu, yearId);

  const [fsGrades, fsDirect, fsDaily] = await Promise.all([
    fetchFirestoreGrades(code),
    fetchFirestoreDirectAttendance(code),
    fetchFirestoreDailyAttendance(code),
  ]);

  db.transaction(() => {
    for (const g of fsGrades) ensureGradeInDatabase(db, g);
    for (const d of fsDirect) ensureDirectAttendanceInDatabase(db, d);
    for (const dl of fsDaily) ensureDailyAttendanceInDatabase(db, dl);
  })();

  return studentRow;
}
