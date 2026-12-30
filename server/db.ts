import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { hashPassword } from './auth.ts';
import crypto from 'node:crypto';
import { deriveDynamicAcademicYearLabel } from '../src/lib/academicYearRules.ts';
import type {
  AcademicYear,
  AdminNote,
  AdminPermissions,
  AdminRole,
  AdminUser,
  Announcement,
  AttendanceConfig,
  AttendanceDirectRow,
  AttendanceRawRow,
  AuditLog,
  Exam,
  ExemptionDecision,
  Grade6OverallQualification,
  Grade6SubjectQualification,
  GradeObjection,
  GradeRecord,
  MinisterialDecision,
  OverallExemption,
  PublicObjectionNoticeItem,
  PublicSyncMode,
  PublishLink,
  SchoolClass,
  SchoolSettings,
  Section,
  Student,
  Subject,
  SubjectExemption,
  SyncEvent,
  SyncEventCategory,
  TeacherAssignment,
} from '../src/types/school.ts';

const DATA_DIR = path.resolve(process.env.SCHOOL_DATA_DIR || path.join(process.cwd(), 'data'));
const BACKUPS_DIR = path.resolve(process.env.SCHOOL_BACKUPS_DIR || path.join(process.cwd(), 'backups'));
const DB_PATH = path.join(DATA_DIR, 'school.db');
const GUARD_PATH = path.join(DATA_DIR, 'db-guard.json');

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(BACKUPS_DIR, { recursive: true });

export interface DbGuardState {
  status: 'healthy' | 'warning' | 'corrupted';
  integrityCheck: string;
  anomalyDetected: boolean;
  anomalyMessage: string | null;
  expectedMinStudents: number;
  currentStudents: number;
  lastHealthyAt: string | null;
  dataDir: string;
  backupsDir: string;
}

let dbInstance: Database.Database | null = null;
let lastGuardState: DbGuardState = {
  status: 'healthy',
  integrityCheck: 'ok',
  anomalyDetected: false,
  anomalyMessage: null,
  expectedMinStudents: 0,
  currentStudents: 0,
  lastHealthyAt: null,
  dataDir: DATA_DIR,
  backupsDir: BACKUPS_DIR,
};

function readGuardFile(): { expectedMinStudents?: number; lastHealthyAt?: string } {
  try {
    if (fs.existsSync(GUARD_PATH)) {
      return JSON.parse(fs.readFileSync(GUARD_PATH, 'utf8'));
    }
  } catch {
    // ignore
  }
  return {};
}

function writeGuardFile(expectedMinStudents: number): void {
  try {
    fs.writeFileSync(
      GUARD_PATH,
      JSON.stringify(
        {
          expectedMinStudents,
          lastHealthyAt: new Date().toISOString(),
        },
        null,
        2
      )
    );
  } catch {
    // ignore
  }
}

export function getDatabaseGuardState(): DbGuardState {
  return { ...lastGuardState };
}

export function refreshDatabaseGuardState(db: Database.Database): DbGuardState {
  const integrityRow = db.prepare('PRAGMA integrity_check(1)').get() as
    | { integrity_check?: string }
    | undefined;
  const integrityCheck = String(integrityRow?.integrity_check || 'unknown');
  const stuRow = db.prepare('SELECT COUNT(*) as c FROM students').get() as { c: number } | undefined;
  const currentStudents = Number(stuRow?.c || 0);
  const prev = readGuardFile();
  const prevMin = Number(prev.expectedMinStudents || 0);

  if (integrityCheck.toLowerCase() !== 'ok') {
    lastGuardState = {
      status: 'corrupted',
      integrityCheck,
      anomalyDetected: true,
      anomalyMessage: `فشل فحص سلامة قاعدة البيانات (${integrityCheck}). يرجى عدم استبدال القاعدة التالفة بقاعدة فارغة واستخدام أداة الاستعادة الآمنة.`,
      expectedMinStudents: prevMin,
      currentStudents,
      lastHealthyAt: prev.lastHealthyAt || null,
      dataDir: DATA_DIR,
      backupsDir: BACKUPS_DIR,
    };
    return lastGuardState;
  }

  if (prevMin > 0 && currentStudents === 0) {
    lastGuardState = {
      status: 'warning',
      integrityCheck,
      anomalyDetected: true,
      anomalyMessage: `تنبيه حماية البيانات: كانت القاعدة تحتوي على ${prevMin} طالباً على الأقل وأصبحت الآن فارغة. تم تفعيل وضع الحماية لمنع الكتابة التلقائية فوق النسخ السحابية.`,
      expectedMinStudents: prevMin,
      currentStudents,
      lastHealthyAt: prev.lastHealthyAt || null,
      dataDir: DATA_DIR,
      backupsDir: BACKUPS_DIR,
    };
    return lastGuardState;
  }

  const nextExpected = Math.max(prevMin, currentStudents > 0 ? Math.min(prevMin || currentStudents, currentStudents) : 0);
  if (currentStudents > 0) {
    writeGuardFile(Math.max(1, nextExpected));
  }
  lastGuardState = {
    status: 'healthy',
    integrityCheck,
    anomalyDetected: false,
    anomalyMessage: null,
    expectedMinStudents: nextExpected,
    currentStudents,
    lastHealthyAt: new Date().toISOString(),
    dataDir: DATA_DIR,
    backupsDir: BACKUPS_DIR,
  };
  return lastGuardState;
}

export function getDb(): Database.Database {
  if (!dbInstance) {
    let db: Database.Database | undefined = undefined;
    const recoverFromLatestBackup = (): boolean => {
      try {
        if (!fs.existsSync(BACKUPS_DIR)) return false;
        const backupFiles = fs
          .readdirSync(BACKUPS_DIR)
          .filter((f) => f.endsWith('.db') && !f.includes('pre-reindex'))
          .map((f) => ({
            name: f,
            path: path.join(BACKUPS_DIR, f),
            mtime: fs.statSync(path.join(BACKUPS_DIR, f)).mtimeMs,
            isAuto: f.startsWith('auto-backup-'),
          }))
          .sort((a, b) => (b.isAuto ? 1 : 0) - (a.isAuto ? 1 : 0) || b.mtime - a.mtime);

        for (const item of backupFiles) {
          const candidatePath = item.path;
          try {
            const testDb = new Database(candidatePath, { readonly: true });
            const check = testDb.prepare('PRAGMA integrity_check(1)').get() as { integrity_check?: string };
            testDb.close();
            if (check?.integrity_check?.toLowerCase() === 'ok') {
              // Remove corrupt WAL/SHM artifacts
              try { fs.unlinkSync(`${DB_PATH}-wal`); } catch {}
              try { fs.unlinkSync(`${DB_PATH}-shm`); } catch {}
              fs.copyFileSync(candidatePath, DB_PATH);
              console.log(`[db] Auto-recovered healthy database from ${item.name}`);
              return true;
            }
          } catch {
            // try next backup
          }
        }
      } catch {
        // backup discovery error
      }
      return false;
    };

    try {
      const fileExistedBeforeOpen = fs.existsSync(DB_PATH) && fs.statSync(DB_PATH).size > 0;
      try {
        db = new Database(DB_PATH);
        if (fileExistedBeforeOpen) {
          let integrityMsg = '';
          try {
            const integrity = db.prepare('PRAGMA integrity_check(1)').get() as
              | { integrity_check?: string }
              | undefined;
            integrityMsg = String(integrity?.integrity_check || '');
          } catch {
            integrityMsg = 'malformed';
          }

          if (integrityMsg.toLowerCase() !== 'ok') {
            try { db.close(); } catch {}
            const recovered = recoverFromLatestBackup();
            if (recovered) {
              db = new Database(DB_PATH);
            } else {
              throw new Error(`Database corrupted and no healthy backup available: ${integrityMsg}`);
            }
          }
        }
      } catch (openErr) {
        const recovered = recoverFromLatestBackup();
        if (recovered) {
          db = new Database(DB_PATH);
        } else {
          throw openErr;
        }
      }
      db.pragma('foreign_keys = ON');
      db.pragma('journal_mode = WAL');
      initializeSchema(db);
      seedInitialData(db);
      const literaryCleanup = removeLiteraryClassesMigration(db);
      if (literaryCleanup.removedStudents > 0) {
        const prev = readGuardFile();
        const prevMin = Number(prev.expectedMinStudents || 0);
        if (prevMin > 0) {
          const stuRow = db.prepare('SELECT COUNT(*) as c FROM students').get() as { c: number } | undefined;
          const currentStu = Number(stuRow?.c || 0);
          writeGuardFile(Math.min(Math.max(1, currentStu), Math.max(1, prevMin - literaryCleanup.removedStudents)));
        }
      }
      dbInstance = db;
      refreshDatabaseGuardState(dbInstance);
    } catch (err) {
      if (typeof db !== 'undefined' && db) {
        try {
          db.close();
        } catch {
          // ignore close error
        }
      }
      throw err;
    }
  }
  return dbInstance;
}

export function closeDbHandle(): void {
  if (dbInstance) {
    dbInstance.close();
    dbInstance = null;
  }
}

export function getDataDir(): string {
  return DATA_DIR;
}

export function getDbPath(): string {
  return DB_PATH;
}

export function getBackupsDir(): string {
  return BACKUPS_DIR;
}

function tableHasColumn(db: Database.Database, tableName: string, columnName: string): boolean {
  const cols = db.prepare(`PRAGMA table_info(${tableName})`).all() as Array<{ name: string }>;
  return cols.some((c) => c.name === columnName);
}

function getTableSql(db: Database.Database, tableName: string): string {
  const row = db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?")
    .get(tableName) as { sql?: string } | undefined;
  return row?.sql || '';
}

function initializeSchema(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS academic_years (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      is_current INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      grade6_max_fail_subjects INTEGER NOT NULL DEFAULT 3,
      grade6_decision_bonus INTEGER NOT NULL DEFAULT 10,
      exemption_general_min_avg REAL NOT NULL DEFAULT 85,
      exemption_min_subject REAL NOT NULL DEFAULT 75,
      exemption_individual_min REAL NOT NULL DEFAULT 90,
      attendance_lessons_per_day INTEGER NOT NULL DEFAULT 6,
      attendance_lessons_to_day INTEGER NOT NULL DEFAULT 4,
      attendance_warning1_days INTEGER NOT NULL DEFAULT 5,
      attendance_warning2_days INTEGER NOT NULL DEFAULT 10,
      attendance_warning3_days INTEGER NOT NULL DEFAULT 15,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS classes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      display_order INTEGER NOT NULL DEFAULT 1,
      is_ministerial INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS sections (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      academic_year_id INTEGER NOT NULL DEFAULT 1,
      class_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(academic_year_id, class_id, name),
      FOREIGN KEY (academic_year_id) REFERENCES academic_years(id) ON DELETE CASCADE,
      FOREIGN KEY (class_id) REFERENCES classes(id) ON DELETE RESTRICT
    );

    CREATE TABLE IF NOT EXISTS students (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      academic_year_id INTEGER NOT NULL DEFAULT 1,
      full_name TEXT NOT NULL,
      inquiry_code TEXT NOT NULL,
      class_id INTEGER NOT NULL,
      section_id INTEGER NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(academic_year_id, inquiry_code),
      FOREIGN KEY (academic_year_id) REFERENCES academic_years(id) ON DELETE CASCADE,
      FOREIGN KEY (class_id) REFERENCES classes(id) ON DELETE RESTRICT,
      FOREIGN KEY (section_id) REFERENCES sections(id) ON DELETE RESTRICT
    );

    CREATE TABLE IF NOT EXISTS subjects (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      academic_year_id INTEGER NOT NULL DEFAULT 1,
      name TEXT NOT NULL,
      max_score REAL NOT NULL DEFAULT 100,
      display_order INTEGER NOT NULL DEFAULT 1,
      class_id INTEGER NULL,
      section_id INTEGER NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      FOREIGN KEY (academic_year_id) REFERENCES academic_years(id) ON DELETE CASCADE,
      FOREIGN KEY (class_id) REFERENCES classes(id) ON DELETE SET NULL,
      FOREIGN KEY (section_id) REFERENCES sections(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS exams (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      academic_year_id INTEGER NOT NULL DEFAULT 1,
      name TEXT NOT NULL,
      display_order INTEGER NOT NULL DEFAULT 1,
      is_active INTEGER NOT NULL DEFAULT 1,
      academic_year TEXT NOT NULL DEFAULT '2025 - 2026',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(academic_year_id, name),
      FOREIGN KEY (academic_year_id) REFERENCES academic_years(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS grades (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      academic_year_id INTEGER NOT NULL DEFAULT 1,
      student_id INTEGER NOT NULL,
      subject_id INTEGER NOT NULL,
      exam_id INTEGER NOT NULL,
      score REAL NULL,
      status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','in_review','ready','published','withdrawn','archived')),
      notes TEXT NOT NULL DEFAULT '',
      updated_by TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      published_at TEXT NULL,
      UNIQUE(student_id, subject_id, exam_id),
      FOREIGN KEY (academic_year_id) REFERENCES academic_years(id) ON DELETE CASCADE,
      FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE,
      FOREIGN KEY (subject_id) REFERENCES subjects(id) ON DELETE RESTRICT,
      FOREIGN KEY (exam_id) REFERENCES exams(id) ON DELETE RESTRICT
    );

    CREATE TABLE IF NOT EXISTS grade6_subject_qualifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      academic_year_id INTEGER NOT NULL,
      student_id INTEGER NOT NULL,
      subject_id INTEGER NOT NULL,
      decision TEXT NULL CHECK (decision IN ('qualified','not_qualified')),
      decision_source TEXT NOT NULL DEFAULT 'manual' CHECK (decision_source IN ('manual','import','approved_calculation')),
      bonus_applied REAL NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published')),
      notes TEXT NOT NULL DEFAULT '',
      updated_by TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      published_at TEXT NULL,
      UNIQUE(academic_year_id, student_id, subject_id),
      FOREIGN KEY (academic_year_id) REFERENCES academic_years(id) ON DELETE CASCADE,
      FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE,
      FOREIGN KEY (subject_id) REFERENCES subjects(id) ON DELETE RESTRICT
    );

    CREATE TABLE IF NOT EXISTS grade6_overall_qualifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      academic_year_id INTEGER NOT NULL,
      student_id INTEGER NOT NULL,
      decision TEXT NULL CHECK (decision IN ('qualified','not_qualified')),
      decision_source TEXT NOT NULL DEFAULT 'manual' CHECK (decision_source IN ('manual','import','approved_calculation')),
      bonus_used REAL NOT NULL DEFAULT 0,
      max_fail_subjects INTEGER NOT NULL DEFAULT 3,
      decision_bonus_limit REAL NOT NULL DEFAULT 10,
      status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published')),
      notes TEXT NOT NULL DEFAULT '',
      updated_by TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      published_at TEXT NULL,
      UNIQUE(academic_year_id, student_id),
      FOREIGN KEY (academic_year_id) REFERENCES academic_years(id) ON DELETE CASCADE,
      FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS exemptions_subject (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      academic_year_id INTEGER NOT NULL,
      student_id INTEGER NOT NULL,
      subject_id INTEGER NOT NULL,
      decision TEXT NULL CHECK (decision IN ('exempt','not_exempt')),
      exemption_type TEXT NOT NULL DEFAULT 'individual' CHECK (exemption_type IN ('individual','general')),
      decision_source TEXT NOT NULL DEFAULT 'manual' CHECK (decision_source IN ('manual','import','approved_calculation')),
      status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published')),
      notes TEXT NOT NULL DEFAULT '',
      updated_by TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      published_at TEXT NULL,
      UNIQUE(academic_year_id, student_id, subject_id),
      FOREIGN KEY (academic_year_id) REFERENCES academic_years(id) ON DELETE CASCADE,
      FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE,
      FOREIGN KEY (subject_id) REFERENCES subjects(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS exemptions_overall (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      academic_year_id INTEGER NOT NULL,
      student_id INTEGER NOT NULL,
      decision TEXT NULL CHECK (decision IN ('exempt','not_exempt')),
      annual_average REAL NULL,
      decision_source TEXT NOT NULL DEFAULT 'manual' CHECK (decision_source IN ('manual','import','approved_calculation')),
      status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published')),
      notes TEXT NOT NULL DEFAULT '',
      updated_by TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      published_at TEXT NULL,
      UNIQUE(academic_year_id, student_id),
      FOREIGN KEY (academic_year_id) REFERENCES academic_years(id) ON DELETE CASCADE,
      FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS grade_objections (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      academic_year_id INTEGER NOT NULL,
      student_id INTEGER NOT NULL,
      subject_id INTEGER NOT NULL,
      exam_id INTEGER NOT NULL,
      recorded_score REAL NULL,
      reason TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','matching','mismatching')),
      corrected_score REAL NULL,
      admin_note TEXT NOT NULL DEFAULT '',
      is_published INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      resolved_at TEXT NULL,
      resolved_by TEXT NULL,
      FOREIGN KEY (academic_year_id) REFERENCES academic_years(id) ON DELETE CASCADE,
      FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE,
      FOREIGN KEY (subject_id) REFERENCES subjects(id) ON DELETE CASCADE,
      FOREIGN KEY (exam_id) REFERENCES exams(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS student_attendance (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      academic_year_id INTEGER NOT NULL,
      student_id INTEGER NOT NULL,
      attendance_date TEXT NOT NULL,
      lesson_number INTEGER NOT NULL CHECK (lesson_number BETWEEN 1 AND 10),
      status TEXT NOT NULL CHECK (status IN ('absent','leave')),
      reason TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      publish_status TEXT NOT NULL DEFAULT 'draft' CHECK (publish_status IN ('draft','published')),
      updated_by TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      published_at TEXT NULL,
      UNIQUE(academic_year_id, student_id, attendance_date, lesson_number),
      FOREIGN KEY (academic_year_id) REFERENCES academic_years(id) ON DELETE CASCADE,
      FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_student_attendance_scope
      ON student_attendance (academic_year_id, attendance_date, student_id, publish_status);

    CREATE TABLE IF NOT EXISTS student_attendance_direct (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      academic_year_id INTEGER NOT NULL,
      student_id INTEGER NOT NULL,
      full_absent_days INTEGER NOT NULL DEFAULT 0 CHECK (full_absent_days >= 0),
      absent_lessons INTEGER NOT NULL DEFAULT 0 CHECK (absent_lessons >= 0),
      leave_days INTEGER NOT NULL DEFAULT 0 CHECK (leave_days >= 0),
      notes TEXT NOT NULL DEFAULT '',
      publish_status TEXT NOT NULL DEFAULT 'draft' CHECK (publish_status IN ('draft','published')),
      updated_by TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      published_at TEXT NULL,
      UNIQUE(academic_year_id, student_id),
      FOREIGN KEY (academic_year_id) REFERENCES academic_years(id) ON DELETE CASCADE,
      FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_student_attendance_direct_scope
      ON student_attendance_direct (academic_year_id, student_id, publish_status);

    CREATE TABLE IF NOT EXISTS admins (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE,
      full_name TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('owner','supervisor','teacher')),
      password_hash TEXT NOT NULL,
      password_salt TEXT NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      google_email TEXT NULL,
      permissions_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      last_login_at TEXT NULL
    );

    CREATE TABLE IF NOT EXISTS teacher_assignments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      academic_year_id INTEGER NOT NULL DEFAULT 1,
      admin_id INTEGER NOT NULL,
      class_id INTEGER NOT NULL,
      section_id INTEGER NULL,
      subject_id INTEGER NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (academic_year_id) REFERENCES academic_years(id) ON DELETE CASCADE,
      FOREIGN KEY (admin_id) REFERENCES admins(id) ON DELETE CASCADE,
      FOREIGN KEY (class_id) REFERENCES classes(id) ON DELETE CASCADE,
      FOREIGN KEY (section_id) REFERENCES sections(id) ON DELETE CASCADE,
      FOREIGN KEY (subject_id) REFERENCES subjects(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS announcements (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL DEFAULT '',
      custom_title TEXT NULL,
      body TEXT NOT NULL DEFAULT '',
      publish_date TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('published','draft','archived')),
      category TEXT NOT NULL DEFAULT 'إعلان',
      attachments_json TEXT NULL,
      voice_note_json TEXT NULL,
      author_role TEXT NULL,
      author_username TEXT NULL,
      author_full_name TEXT NULL,
      author_signature TEXT NULL,
      audience_mode TEXT NOT NULL DEFAULT 'all',
      audience_targets_json TEXT NULL,
      audience_target_keys_json TEXT NULL,
      audience_summary TEXT NOT NULL DEFAULT 'الجميع',
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NULL
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      actor_username TEXT NOT NULL,
      action TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      summary TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS admin_notes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      content TEXT NOT NULL DEFAULT '',
      color TEXT NOT NULL DEFAULT 'navy',
      pinned INTEGER NOT NULL DEFAULT 0,
      updated_by TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS publish_links (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      academic_year_id INTEGER NOT NULL DEFAULT 1,
      slug TEXT NOT NULL UNIQUE,
      title TEXT NOT NULL,
      class_id INTEGER NOT NULL,
      section_id INTEGER NULL,
      subject_id INTEGER NULL,
      exam_id INTEGER NOT NULL,
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (academic_year_id) REFERENCES academic_years(id) ON DELETE CASCADE,
      FOREIGN KEY (class_id) REFERENCES classes(id) ON DELETE CASCADE,
      FOREIGN KEY (section_id) REFERENCES sections(id) ON DELETE CASCADE,
      FOREIGN KEY (subject_id) REFERENCES subjects(id) ON DELETE CASCADE,
      FOREIGN KEY (exam_id) REFERENCES exams(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS validation_override_logs (
      id TEXT PRIMARY KEY,
      academic_year_id INTEGER NOT NULL DEFAULT 1,
      actor_username TEXT NOT NULL,
      actor_name TEXT NOT NULL,
      actor_role TEXT NOT NULL CHECK (actor_role IN ('owner','supervisor','teacher')),
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      record_label TEXT NOT NULL,
      issue_code TEXT NOT NULL,
      issue_message TEXT NOT NULL,
      original_value TEXT NOT NULL DEFAULT '',
      new_value TEXT NOT NULL DEFAULT '',
      reason TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_validation_override_logs_year
      ON validation_override_logs (academic_year_id, created_at);

    CREATE TABLE IF NOT EXISTS import_file_history (
      id TEXT PRIMARY KEY,
      academic_year_id INTEGER NOT NULL DEFAULT 1,
      import_type TEXT NOT NULL CHECK (import_type IN ('students','grades')),
      file_hash TEXT NOT NULL,
      file_name TEXT NOT NULL,
      row_count INTEGER NOT NULL DEFAULT 0,
      imported_count INTEGER NOT NULL DEFAULT 0,
      imported_by_username TEXT NOT NULL,
      imported_by_name TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_import_file_history_scope
      ON import_file_history (academic_year_id, import_type, file_hash);
  `);

  // Ensure default Academic Year row exists before migrating existing rows
  const yearCount = (db.prepare('SELECT COUNT(*) as count FROM academic_years').get() as { count: number }).count;
  if (yearCount === 0) {
    const yearSetting = db.prepare("SELECT value FROM settings WHERE key = 'academicYear'").get() as
      | { value?: string }
      | undefined;
    const defaultYearName = (yearSetting?.value || deriveDynamicAcademicYearLabel()).trim();
    db.prepare(`
      INSERT INTO academic_years (id, name, is_current, is_active, grade6_max_fail_subjects, grade6_decision_bonus)
      VALUES (1, ?, 1, 1, 3, 10)
    `).run(defaultYearName);
  }

  // Idempotent migration: academic_years exemption thresholds
  if (!tableHasColumn(db, 'academic_years', 'exemption_general_min_avg')) {
    db.exec('ALTER TABLE academic_years ADD COLUMN exemption_general_min_avg REAL NOT NULL DEFAULT 85');
  }
  if (!tableHasColumn(db, 'academic_years', 'exemption_min_subject')) {
    db.exec('ALTER TABLE academic_years ADD COLUMN exemption_min_subject REAL NOT NULL DEFAULT 75');
  }
  if (!tableHasColumn(db, 'academic_years', 'exemption_individual_min')) {
    db.exec('ALTER TABLE academic_years ADD COLUMN exemption_individual_min REAL NOT NULL DEFAULT 90');
  }
  // One-time migration: Iraqi general exemption average updated from 75 to 85 (min subject stays 75)
  const exMigDone = db
    .prepare("SELECT value FROM settings WHERE key = 'exemption_general_avg_85_migrated'")
    .get() as { value: string } | undefined;
  if (!exMigDone) {
    db.exec('UPDATE academic_years SET exemption_general_min_avg = 85 WHERE exemption_general_min_avg = 75');
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('exemption_general_avg_85_migrated', '1')").run();
  }
  if (!tableHasColumn(db, 'academic_years', 'attendance_lessons_per_day')) {
    db.exec('ALTER TABLE academic_years ADD COLUMN attendance_lessons_per_day INTEGER NOT NULL DEFAULT 6');
  }
  if (!tableHasColumn(db, 'academic_years', 'attendance_lessons_to_day')) {
    db.exec('ALTER TABLE academic_years ADD COLUMN attendance_lessons_to_day INTEGER NOT NULL DEFAULT 4');
  }
  if (!tableHasColumn(db, 'academic_years', 'attendance_warning1_days')) {
    db.exec('ALTER TABLE academic_years ADD COLUMN attendance_warning1_days INTEGER NOT NULL DEFAULT 5');
  }
  if (!tableHasColumn(db, 'academic_years', 'attendance_warning2_days')) {
    db.exec('ALTER TABLE academic_years ADD COLUMN attendance_warning2_days INTEGER NOT NULL DEFAULT 10');
  }
  if (!tableHasColumn(db, 'academic_years', 'attendance_warning3_days')) {
    db.exec('ALTER TABLE academic_years ADD COLUMN attendance_warning3_days INTEGER NOT NULL DEFAULT 15');
  }

  // Idempotent migration: admins.google_email
  if (!tableHasColumn(db, 'admins', 'google_email')) {
    db.exec('ALTER TABLE admins ADD COLUMN google_email TEXT NULL');
  }

  // Idempotent migration: students.google_uid & students.google_email
  if (!tableHasColumn(db, 'students', 'google_uid')) {
    db.exec('ALTER TABLE students ADD COLUMN google_uid TEXT NULL');
  }
  if (!tableHasColumn(db, 'students', 'google_email')) {
    db.exec('ALTER TABLE students ADD COLUMN google_email TEXT NULL');
  }

  // Idempotent migration: classes.is_ministerial
  if (!tableHasColumn(db, 'classes', 'is_ministerial')) {
    db.exec('ALTER TABLE classes ADD COLUMN is_ministerial INTEGER NOT NULL DEFAULT 0');
    db.exec("UPDATE classes SET is_ministerial = 1 WHERE name LIKE '%السادس%'");
  }

  // Idempotent migration: rebuild sections to scope UNIQUE(academic_year_id, class_id, name)
  const sectionsSql = getTableSql(db, 'sections');
  if (!tableHasColumn(db, 'sections', 'academic_year_id') || !sectionsSql.includes('academic_year_id, class_id, name')) {
    db.pragma('foreign_keys = OFF');
    db.transaction(() => {
      db.exec(`
        CREATE TABLE sections_migrated (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          academic_year_id INTEGER NOT NULL DEFAULT 1,
          class_id INTEGER NOT NULL,
          name TEXT NOT NULL,
          is_active INTEGER NOT NULL DEFAULT 1,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          UNIQUE(academic_year_id, class_id, name),
          FOREIGN KEY (academic_year_id) REFERENCES academic_years(id) ON DELETE CASCADE,
          FOREIGN KEY (class_id) REFERENCES classes(id) ON DELETE RESTRICT
        );
        INSERT INTO sections_migrated (id, academic_year_id, class_id, name, is_active, created_at)
        SELECT id, 1, class_id, name, is_active, created_at FROM sections;
        DROP TABLE sections;
        ALTER TABLE sections_migrated RENAME TO sections;
      `);
    })();
    db.pragma('foreign_keys = ON');
  }

  // Idempotent migration: rebuild students to scope UNIQUE(academic_year_id, inquiry_code)
  const studentsSql = getTableSql(db, 'students');
  if (!tableHasColumn(db, 'students', 'academic_year_id') || !studentsSql.includes('academic_year_id, inquiry_code')) {
    db.pragma('foreign_keys = OFF');
    db.transaction(() => {
      db.exec(`
        CREATE TABLE students_migrated (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          academic_year_id INTEGER NOT NULL DEFAULT 1,
          full_name TEXT NOT NULL,
          inquiry_code TEXT NOT NULL,
          class_id INTEGER NOT NULL,
          section_id INTEGER NOT NULL,
          is_active INTEGER NOT NULL DEFAULT 1,
          notes TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          updated_at TEXT NOT NULL DEFAULT (datetime('now')),
          UNIQUE(academic_year_id, inquiry_code),
          FOREIGN KEY (academic_year_id) REFERENCES academic_years(id) ON DELETE CASCADE,
          FOREIGN KEY (class_id) REFERENCES classes(id) ON DELETE RESTRICT,
          FOREIGN KEY (section_id) REFERENCES sections(id) ON DELETE RESTRICT
        );
        INSERT INTO students_migrated (id, academic_year_id, full_name, inquiry_code, class_id, section_id, is_active, notes, created_at, updated_at)
        SELECT id, 1, full_name, inquiry_code, class_id, section_id, is_active, notes, created_at, updated_at FROM students;
        DROP TABLE students;
        ALTER TABLE students_migrated RENAME TO students;
      `);
    })();
    db.pragma('foreign_keys = ON');
  }

  // Idempotent migration: rebuild exams to scope UNIQUE(academic_year_id, name)
  const examsSql = getTableSql(db, 'exams');
  if (!tableHasColumn(db, 'exams', 'academic_year_id') || !examsSql.includes('academic_year_id, name')) {
    db.pragma('foreign_keys = OFF');
    db.transaction(() => {
      db.exec(`
        CREATE TABLE exams_migrated (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          academic_year_id INTEGER NOT NULL DEFAULT 1,
          name TEXT NOT NULL,
          display_order INTEGER NOT NULL DEFAULT 1,
          is_active INTEGER NOT NULL DEFAULT 1,
          academic_year TEXT NOT NULL DEFAULT '2025 - 2026',
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          UNIQUE(academic_year_id, name),
          FOREIGN KEY (academic_year_id) REFERENCES academic_years(id) ON DELETE CASCADE
        );
        INSERT INTO exams_migrated (id, academic_year_id, name, display_order, is_active, academic_year, created_at)
        SELECT id, 1, name, display_order, is_active, academic_year, created_at FROM exams;
        DROP TABLE exams;
        ALTER TABLE exams_migrated RENAME TO exams;
      `);
    })();
    db.pragma('foreign_keys = ON');
  }

  // Idempotent column additions on remaining tables
  for (const tbl of ['subjects', 'grades', 'teacher_assignments', 'publish_links']) {
    if (!tableHasColumn(db, tbl, 'academic_year_id')) {
      db.exec(`ALTER TABLE ${tbl} ADD COLUMN academic_year_id INTEGER NOT NULL DEFAULT 1`);
    }
  }

  // Idempotent migration if existing admins table was created without 'teacher' in CHECK constraint
  const adminsSql = getTableSql(db, 'admins');
  if (adminsSql && !adminsSql.includes("'teacher'")) {
    db.pragma('foreign_keys = OFF');
    const migrateTx = db.transaction(() => {
      db.exec(`
        CREATE TABLE admins_migrated (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          username TEXT NOT NULL UNIQUE,
          full_name TEXT NOT NULL,
          role TEXT NOT NULL CHECK (role IN ('owner','supervisor','teacher')),
          password_hash TEXT NOT NULL,
          password_salt TEXT NOT NULL,
          is_active INTEGER NOT NULL DEFAULT 1,
          permissions_json TEXT NOT NULL DEFAULT '{}',
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          last_login_at TEXT NULL
        );
        INSERT INTO admins_migrated (id, username, full_name, role, password_hash, password_salt, is_active, permissions_json, created_at, last_login_at)
        SELECT id, username, full_name, role, password_hash, password_salt, is_active, permissions_json, created_at, last_login_at FROM admins;
        DROP TABLE admins;
        ALTER TABLE admins_migrated RENAME TO admins;
      `);
    });
    migrateTx();
    db.pragma('foreign_keys = ON');
  }

  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_students_inquiry_code ON students(inquiry_code);
    CREATE INDEX IF NOT EXISTS idx_students_year ON students(academic_year_id, class_id, section_id);
    CREATE INDEX IF NOT EXISTS idx_sections_year ON sections(academic_year_id, class_id);
    CREATE INDEX IF NOT EXISTS idx_subjects_year ON subjects(academic_year_id);
    CREATE INDEX IF NOT EXISTS idx_exams_year ON exams(academic_year_id);
    CREATE INDEX IF NOT EXISTS idx_grades_lookup ON grades(student_id, exam_id, status);
    CREATE INDEX IF NOT EXISTS idx_grades_batch ON grades(exam_id, subject_id, status);
    CREATE INDEX IF NOT EXISTS idx_grades_year ON grades(academic_year_id);
    CREATE INDEX IF NOT EXISTS idx_g6_subj_qual_lookup ON grade6_subject_qualifications(academic_year_id, student_id, status);
    CREATE INDEX IF NOT EXISTS idx_g6_overall_qual_lookup ON grade6_overall_qualifications(academic_year_id, student_id, status);
    CREATE INDEX IF NOT EXISTS idx_exempt_subj_lookup ON exemptions_subject(academic_year_id, student_id, status);
    CREATE INDEX IF NOT EXISTS idx_exempt_overall_lookup ON exemptions_overall(academic_year_id, student_id, status);
    CREATE INDEX IF NOT EXISTS idx_objections_lookup ON grade_objections(academic_year_id, status, is_published);
    CREATE INDEX IF NOT EXISTS idx_announcements_status ON announcements(status, publish_date);
    CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_teacher_assignments_admin ON teacher_assignments(admin_id, academic_year_id);
    CREATE TABLE IF NOT EXISTS sync_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      academic_year_id INTEGER NOT NULL DEFAULT 1,
      category TEXT NOT NULL CHECK (category IN ('grades','attendance','students','structure','announcements','settings')),
      action TEXT NOT NULL,
      actor_username TEXT NOT NULL,
      actor_name TEXT NOT NULL DEFAULT '',
      actor_role TEXT NOT NULL DEFAULT 'owner',
      is_published INTEGER NOT NULL DEFAULT 0,
      class_id INTEGER NULL,
      exam_id INTEGER NULL,
      subject_id INTEGER NULL,
      summary TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_sync_events_lookup ON sync_events(academic_year_id, id DESC);
    CREATE INDEX IF NOT EXISTS idx_sync_events_created ON sync_events(id DESC);

    CREATE INDEX IF NOT EXISTS idx_publish_links_slug ON publish_links(slug);
    CREATE INDEX IF NOT EXISTS idx_subjects_class ON subjects(academic_year_id, class_id);

    CREATE TABLE IF NOT EXISTS backup_records (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      backup_id TEXT NOT NULL UNIQUE,
      filename TEXT NOT NULL,
      source TEXT NOT NULL DEFAULT 'manual',
      size_bytes INTEGER NOT NULL DEFAULT 0,
      record_count INTEGER NOT NULL DEFAULT 0,
      counts_json TEXT NOT NULL DEFAULT '{}',
      sha256_checksum TEXT NOT NULL DEFAULT '',
      integrity_status TEXT NOT NULL DEFAULT 'pending' CHECK (integrity_status IN ('verified','corrupted','pending','failed')),
      cloud_targets_json TEXT NOT NULL DEFAULT '[]',
      error_message TEXT NOT NULL DEFAULT '',
      created_by TEXT NOT NULL DEFAULT 'system',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_backup_records_created ON backup_records(created_at DESC);

    CREATE TABLE IF NOT EXISTS recovery_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      backup_id TEXT NOT NULL,
      filename TEXT NOT NULL,
      source TEXT NOT NULL DEFAULT 'local',
      pre_restore_snapshot TEXT NOT NULL DEFAULT '',
      outcome TEXT NOT NULL CHECK (outcome IN ('restored','rejected','failed')),
      record_count INTEGER NOT NULL DEFAULT 0,
      sha256_checksum TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      actor_username TEXT NOT NULL DEFAULT 'system',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_recovery_history_created ON recovery_history(created_at DESC);

    CREATE TABLE IF NOT EXISTS integration_configs (
      service_id TEXT PRIMARY KEY,
      enabled INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'incomplete' CHECK (status IN ('connected','incomplete','auth_required','failed','unavailable','not_implemented')),
      config_json TEXT NOT NULL DEFAULT '{}',
      last_tested_at TEXT NULL,
      last_success_at TEXT NULL,
      last_error TEXT NOT NULL DEFAULT '',
      updated_by TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS login_attempts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username_or_email TEXT NOT NULL,
      auth_method TEXT NOT NULL CHECK (auth_method IN ('password','google')),
      success INTEGER NOT NULL DEFAULT 0,
      ip_address TEXT NOT NULL DEFAULT '',
      user_agent TEXT NOT NULL DEFAULT '',
      reason TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_login_attempts_created ON login_attempts(created_at DESC);

    CREATE TABLE IF NOT EXISTS google_access_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT NOT NULL UNIQUE,
      firebase_uid TEXT NOT NULL DEFAULT '',
      display_name TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','revoked')),
      assigned_role TEXT NOT NULL DEFAULT 'supervisor' CHECK (assigned_role IN ('owner','supervisor','teacher')),
      linked_admin_id INTEGER NULL,
      requested_at TEXT NOT NULL DEFAULT (datetime('now')),
      reviewed_by TEXT NULL,
      reviewed_at TEXT NULL
    );

    CREATE TABLE IF NOT EXISTS idempotency_keys (
      key TEXT PRIMARY KEY,
      method TEXT NOT NULL,
      path TEXT NOT NULL,
      status_code INTEGER NOT NULL,
      response_json TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS mutation_journal (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      entity_type TEXT NOT NULL,
      action TEXT NOT NULL,
      entity_id TEXT NOT NULL DEFAULT '',
      actor_username TEXT NOT NULL DEFAULT 'system',
      summary TEXT NOT NULL DEFAULT '',
      checkpoint_backup_id TEXT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_mutation_journal_checkpoint ON mutation_journal(checkpoint_backup_id, id DESC);

    CREATE TABLE IF NOT EXISTS cloud_backup_objects (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      backup_id TEXT NOT NULL,
      provider TEXT NOT NULL CHECK (provider IN ('google_drive','s3_storage','firestore')),
      remote_id TEXT NOT NULL,
      remote_name TEXT NOT NULL,
      folder_id TEXT NOT NULL DEFAULT '',
      folder_name TEXT NOT NULL DEFAULT '',
      account_email TEXT NOT NULL DEFAULT '',
      sha256_checksum TEXT NOT NULL DEFAULT '',
      md5_checksum TEXT NOT NULL DEFAULT '',
      size_bytes INTEGER NOT NULL DEFAULT 0,
      record_count INTEGER NOT NULL DEFAULT 0,
      verified INTEGER NOT NULL DEFAULT 1,
      metadata_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(provider, remote_id)
    );
    CREATE INDEX IF NOT EXISTS idx_cloud_backup_objects_provider ON cloud_backup_objects(provider, created_at DESC);

    CREATE TABLE IF NOT EXISTS app_notifications (
      id TEXT PRIMARY KEY,
      recipient_key TEXT NULL,
      recipient_role TEXT NULL,
      target_keys_json TEXT NULL,
      category TEXT NOT NULL,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      is_read INTEGER NOT NULL DEFAULT 0,
      read_by_json TEXT NOT NULL DEFAULT '[]',
      navigation_target TEXT NOT NULL DEFAULT 'home',
      navigation_meta_json TEXT NULL,
      created_by TEXT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_app_notifications_created ON app_notifications(created_at DESC);

    CREATE TABLE IF NOT EXISTS private_inquiries (
      id TEXT PRIMARY KEY,
      recipient_type TEXT NOT NULL CHECK (recipient_type IN ('administration','teacher')),
      student_id INTEGER NOT NULL DEFAULT 0,
      student_national_id TEXT NOT NULL,
      student_name TEXT NOT NULL,
      class_id INTEGER NOT NULL DEFAULT 0,
      class_name TEXT NOT NULL DEFAULT '',
      section_id INTEGER NOT NULL DEFAULT 0,
      section_name TEXT NOT NULL DEFAULT '',
      teacher_username TEXT NULL,
      teacher_name TEXT NULL,
      subject_id INTEGER NULL,
      subject_name TEXT NULL,
      title TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','in_progress','answered')),
      last_message_preview TEXT NOT NULL DEFAULT '',
      last_sender_role TEXT NOT NULL DEFAULT 'student',
      unread_by_recipient INTEGER NOT NULL DEFAULT 1,
      unread_by_student INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      answered_at TEXT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_private_inquiries_student ON private_inquiries(student_national_id, updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_private_inquiries_recipient ON private_inquiries(recipient_type, teacher_username, updated_at DESC);

    CREATE TABLE IF NOT EXISTS private_inquiry_messages (
      id TEXT PRIMARY KEY,
      inquiry_id TEXT NOT NULL,
      sender_role TEXT NOT NULL CHECK (sender_role IN ('student','administration','teacher')),
      sender_key TEXT NOT NULL,
      sender_name TEXT NOT NULL,
      text TEXT NOT NULL DEFAULT '',
      attachment_json TEXT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (inquiry_id) REFERENCES private_inquiries(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_private_inquiry_messages_thread ON private_inquiry_messages(inquiry_id, created_at ASC);

    CREATE TABLE IF NOT EXISTS staff_google_requests (
      id TEXT PRIMARY KEY,
      username TEXT NOT NULL,
      full_name TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'teacher',
      previous_google_email TEXT NULL,
      new_google_email TEXT NOT NULL,
      new_google_uid TEXT NOT NULL DEFAULT '',
      new_google_display_name TEXT NOT NULL DEFAULT '',
      reason_note TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
      rejection_reason TEXT NULL,
      reviewed_by TEXT NULL,
      reviewed_at TEXT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_staff_google_requests_status ON staff_google_requests(status, updated_at DESC);

    CREATE TABLE IF NOT EXISTS fcm_tokens (
      id TEXT PRIMARY KEY,
      recipient_key TEXT NOT NULL,
      role TEXT NOT NULL,
      target_keys_json TEXT NOT NULL DEFAULT '[]',
      token TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_fcm_tokens_recipient ON fcm_tokens(recipient_key, role);

    DROP TABLE IF EXISTS teacher_channels;
    DROP TABLE IF EXISTS channel_requests;
    DROP TABLE IF EXISTS channel_posts;
    DROP TABLE IF EXISTS teacher_notifications;
    DROP TABLE IF EXISTS channel_visual_settings;
    DROP TABLE IF EXISTS channel_audit_logs;
  `);

  const announcementMigrations: Array<[string, string]> = [
    ['custom_title', 'TEXT NULL'],
    ['category', "TEXT NOT NULL DEFAULT 'إعلان'"],
    ['attachments_json', 'TEXT NULL'],
    ['voice_note_json', 'TEXT NULL'],
    ['author_role', 'TEXT NULL'],
    ['author_username', 'TEXT NULL'],
    ['author_full_name', 'TEXT NULL'],
    ['author_signature', 'TEXT NULL'],
    ['audience_mode', "TEXT NOT NULL DEFAULT 'all'"],
    ['audience_targets_json', 'TEXT NULL'],
    ['audience_target_keys_json', 'TEXT NULL'],
    ['audience_summary', "TEXT NOT NULL DEFAULT 'الجميع'"],
    ['updated_at', 'TEXT NULL'],
  ];
  for (const [col, def] of announcementMigrations) {
    if (!tableHasColumn(db, 'announcements', col)) {
      db.exec(`ALTER TABLE announcements ADD COLUMN ${col} ${def}`);
    }
  }
}

export function isLiteraryClassName(className: string): boolean {
  return /أدبي|الأدبي|ادبي|الادبي/.test(String(className || '').trim());
}

export function removeLiteraryClassesMigration(db: Database.Database): {
  removedClasses: number;
  removedStudents: number;
} {
  const allClasses = db
    .prepare('SELECT id, name FROM classes ORDER BY id ASC')
    .all() as Array<{ id: number; name: string }>;
  const literaryClasses = allClasses.filter((c) => isLiteraryClassName(c.name));
  if (literaryClasses.length === 0) {
    return { removedClasses: 0, removedStudents: 0 };
  }

  const classIds = literaryClasses.map((c) => c.id);
  const clsPlaceholders = classIds.map(() => '?').join(', ');

  let removedStudents = 0;

  db.pragma('foreign_keys = OFF');
  try {
    const cleanupTx = db.transaction(() => {
      const sectionRows = db
        .prepare(`SELECT id FROM sections WHERE class_id IN (${clsPlaceholders})`)
        .all(...classIds) as Array<{ id: number }>;
      const sectionIds = sectionRows.map((r) => r.id);

      const subjectRows = db
        .prepare(`SELECT id FROM subjects WHERE class_id IN (${clsPlaceholders})`)
        .all(...classIds) as Array<{ id: number }>;
      const subjectIds = subjectRows.map((r) => r.id);

      let studentIds: number[] = [];
      if (sectionIds.length > 0) {
        const secPlaceholders = sectionIds.map(() => '?').join(', ');
        const stuRows = db
          .prepare(
            `SELECT id FROM students WHERE class_id IN (${clsPlaceholders}) OR section_id IN (${secPlaceholders})`
          )
          .all(...classIds, ...sectionIds) as Array<{ id: number }>;
        studentIds = stuRows.map((r) => r.id);
      } else {
        const stuRows = db
          .prepare(`SELECT id FROM students WHERE class_id IN (${clsPlaceholders})`)
          .all(...classIds) as Array<{ id: number }>;
        studentIds = stuRows.map((r) => r.id);
      }

      if (studentIds.length > 0) {
        const stuPlaceholders = studentIds.map(() => '?').join(', ');
        db.prepare(`DELETE FROM grades WHERE student_id IN (${stuPlaceholders})`).run(...studentIds);
        db.prepare(`DELETE FROM student_attendance WHERE student_id IN (${stuPlaceholders})`).run(...studentIds);
        db.prepare(`DELETE FROM student_attendance_direct WHERE student_id IN (${stuPlaceholders})`).run(...studentIds);
        db.prepare(`DELETE FROM exemptions_subject WHERE student_id IN (${stuPlaceholders})`).run(...studentIds);
        db.prepare(`DELETE FROM exemptions_overall WHERE student_id IN (${stuPlaceholders})`).run(...studentIds);
        db.prepare(`DELETE FROM grade6_subject_qualifications WHERE student_id IN (${stuPlaceholders})`).run(...studentIds);
        db.prepare(`DELETE FROM grade6_overall_qualifications WHERE student_id IN (${stuPlaceholders})`).run(...studentIds);
        db.prepare(`DELETE FROM grade_objections WHERE student_id IN (${stuPlaceholders})`).run(...studentIds);
        removedStudents = db
          .prepare(`DELETE FROM students WHERE id IN (${stuPlaceholders})`)
          .run(...studentIds).changes;
      }

      if (subjectIds.length > 0) {
        const subPlaceholders = subjectIds.map(() => '?').join(', ');
        db.prepare(`DELETE FROM grades WHERE subject_id IN (${subPlaceholders})`).run(...subjectIds);
        db.prepare(`DELETE FROM grade6_subject_qualifications WHERE subject_id IN (${subPlaceholders})`).run(...subjectIds);
        db.prepare(`DELETE FROM exemptions_subject WHERE subject_id IN (${subPlaceholders})`).run(...subjectIds);
        db.prepare(`DELETE FROM grade_objections WHERE subject_id IN (${subPlaceholders})`).run(...subjectIds);
        db.prepare(`DELETE FROM teacher_assignments WHERE subject_id IN (${subPlaceholders})`).run(...subjectIds);
        db.prepare(`DELETE FROM publish_links WHERE subject_id IN (${subPlaceholders})`).run(...subjectIds);
        db.prepare(`DELETE FROM subjects WHERE id IN (${subPlaceholders})`).run(...subjectIds);
      }

      if (sectionIds.length > 0) {
        const secPlaceholders = sectionIds.map(() => '?').join(', ');
        db.prepare(`DELETE FROM teacher_assignments WHERE section_id IN (${secPlaceholders})`).run(...sectionIds);
        db.prepare(`DELETE FROM publish_links WHERE section_id IN (${secPlaceholders})`).run(...sectionIds);
        db.prepare(`DELETE FROM sections WHERE id IN (${secPlaceholders})`).run(...sectionIds);
      }

      db.prepare(`DELETE FROM teacher_assignments WHERE class_id IN (${clsPlaceholders})`).run(...classIds);
      db.prepare(`DELETE FROM publish_links WHERE class_id IN (${clsPlaceholders})`).run(...classIds);
      db.prepare(`DELETE FROM sync_events WHERE class_id IN (${clsPlaceholders})`).run(...classIds);
      db.prepare(`DELETE FROM classes WHERE id IN (${clsPlaceholders})`).run(...classIds);

      db.prepare("UPDATE classes SET display_order = 1 WHERE name = 'الرابع العلمي'").run();
      db.prepare("UPDATE classes SET display_order = 2 WHERE name = 'الخامس العلمي'").run();
      db.prepare("UPDATE classes SET display_order = 3, is_ministerial = 1 WHERE name = 'السادس العلمي'").run();
    });
    cleanupTx();
  } finally {
    db.pragma('foreign_keys = ON');
  }

  return { removedClasses: literaryClasses.length, removedStudents };
}

export function getDefaultCurriculumForClassName(className: string): string[] {
  const n = className.trim();
  if (n.includes('الرابع')) {
    return [
      'التربية الإسلامية',
      'اللغة العربية',
      'اللغة الإنكليزية',
      'اللغة الكردية',
      'جرائم حزب البعث',
      'الرياضيات',
      'الأحياء',
      'الكيمياء',
      'الفيزياء',
      'التربية الفنية',
      'التربية الرياضية',
    ];
  }
  if (n.includes('الخامس')) {
    return [
      'التربية الإسلامية',
      'اللغة العربية',
      'اللغة الإنكليزية',
      'اللغة الكردية',
      'علم الأرض',
      'الرياضيات',
      'الأحياء',
      'الكيمياء',
      'الفيزياء',
      'التربية الفنية',
      'التربية الرياضية',
    ];
  }
  if (n.includes('السادس')) {
    return [
      'التربية الإسلامية',
      'اللغة العربية',
      'اللغة الإنكليزية',
      'الأحياء',
      'الرياضيات',
      'الكيمياء',
      'الفيزياء',
      'التربية الفنية',
      'التربية الرياضية',
    ];
  }
  return [
    'التربية الإسلامية',
    'اللغة العربية',
    'اللغة الإنكليزية',
    'الرياضيات',
    'الأحياء',
    'الكيمياء',
    'الفيزياء',
    'التربية الفنية',
    'التربية الرياضية',
  ];
}

export const OWNER_DEFAULT_PERMISSIONS: AdminPermissions = {
  manageStudents: true,
  manageStructure: true,
  manageGrades: true,
  publishGrades: true,
  manageImportExport: true,
  manageAnnouncements: true,
  manageSettings: true,
  manageNotes: true,
  manageSchedules: true,
};

function seedInitialData(db: Database.Database): void {
  const adminCount = (db.prepare('SELECT COUNT(*) as count FROM admins').get() as { count: number }).count;
  if (adminCount === 0) {
    const initialUsername = process.env.INITIAL_OWNER_USERNAME || 'admin2023';
    const initialPassword = process.env.INITIAL_OWNER_PASSWORD || 'mntzr2023';
    const { hash, salt } = hashPassword(initialPassword);
    db.prepare(`
      INSERT INTO admins (username, full_name, role, password_hash, password_salt, is_active, permissions_json)
      VALUES (?, ?, 'owner', ?, ?, 1, ?)
    `).run(
      initialUsername,
      'مدير النظام والمالك الأساسي',
      hash,
      salt,
      JSON.stringify(OWNER_DEFAULT_PERMISSIONS)
    );
  }

  // Idempotent migration to secret owner credentials (admin2023 / mntzr2023)
  const migratedOwner = db.prepare("SELECT value FROM settings WHERE key = 'migrated_owner_admin2023_v1'").get();
  if (!migratedOwner) {
    const ownerUsername = process.env.INITIAL_OWNER_USERNAME || 'admin2023';
    const ownerPassword = process.env.INITIAL_OWNER_PASSWORD || 'mntzr2023';
    const { hash, salt } = hashPassword(ownerPassword);
    const ownerRow = db
      .prepare("SELECT id, username FROM admins WHERE role = 'owner' ORDER BY id ASC LIMIT 1")
      .get() as { id: number; username: string } | undefined;

    if (ownerRow) {
      db.prepare(`
        UPDATE admins
        SET username = ?, password_hash = ?, password_salt = ?, is_active = 1
        WHERE id = ?
      `).run(ownerUsername, hash, salt, ownerRow.id);

      const legacyUsers = [ownerRow.username, 'mmzr2023', '@mmzr2023'].filter((u) => u !== ownerUsername);
      for (const oldUser of legacyUsers) {
        db.prepare('UPDATE grades SET updated_by = ? WHERE updated_by = ?').run(ownerUsername, oldUser);
        db.prepare('UPDATE announcements SET created_by = ? WHERE created_by = ?').run(ownerUsername, oldUser);
        db.prepare('UPDATE admin_notes SET updated_by = ? WHERE updated_by = ?').run(ownerUsername, oldUser);
        db.prepare('UPDATE audit_logs SET actor_username = ? WHERE actor_username = ?').run(ownerUsername, oldUser);
      }
    }

    db.prepare(
      "INSERT INTO settings (key, value) VALUES ('migrated_owner_admin2023_v1', '1') ON CONFLICT(key) DO UPDATE SET value = '1'"
    ).run();
  }

  const settingsCount = (db.prepare('SELECT COUNT(*) as count FROM settings').get() as { count: number }).count;
  if (settingsCount === 0) {
    const defaults: Record<string, string> = {
      schoolName: 'إعدادية المنتظر للبنين',
      republicHeader: 'جمهورية العراق',
      ministryHeader: 'وزارة التربية',
      directorate: 'المديرية العامة لتربية واسط',
      academicYear: deriveDynamicAcademicYearLabel(),
      contactInfo: 'محافظة واسط — جمهورية العراق · البريد الرسمي لإدارة الامتحانات',
      footerText: 'هذا الكشف صادر إلكترونياً عن اللجنة الامتحانية وإدارة إعدادية المنتظر للبنين، ولا يعتد بالنسخ المعدلة يدوياً.',
      printNote: 'معتمد للطباعة الرسمية على ورق A4',
      emblemUrl: '/assets/aistudio/school_logo_original_f35f0f97.jpg',
      ministrySealUrl: '/src/assets/images/ministry_seal_emblem_1795173275872.jpg',
      primaryColor: '#0B1F3A',
      accentColor: '#C59B27',
    };
    const insertSetting = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)');
    const tx = db.transaction(() => {
      for (const [k, v] of Object.entries(defaults)) {
        insertSetting.run(k, v);
      }
    });
    tx();
  } else {
    db.prepare(
      "UPDATE settings SET value = 'المديرية العامة لتربية واسط' WHERE key = 'directorate' AND value = 'المديرية العامة للتربية في محافظة بغداد / الرصافة'"
    ).run();
    db.prepare(
      "UPDATE settings SET value = 'محافظة واسط — جمهورية العراق · البريد الرسمي لإدارة الامتحانات' WHERE key = 'contactInfo' AND value LIKE 'بغداد%'"
    ).run();
    const migratedLogo = db.prepare("SELECT value FROM settings WHERE key = 'migrated_original_emblem_f35f0f97_v1'").get();
    if (!migratedLogo) {
      db.prepare(
        "UPDATE settings SET value = '/assets/aistudio/school_logo_original_f35f0f97.jpg' WHERE key = 'emblemUrl' AND (value = '/src/assets/images/school_emblem_1795173276794.jpg' OR value = '/src/assets/images/school_logo_original.svg')"
      ).run();
      db.prepare(
        "INSERT INTO settings (key, value) VALUES ('migrated_original_emblem_f35f0f97_v1', '1') ON CONFLICT(key) DO UPDATE SET value = '1'"
      ).run();
    }
  }

  // Idempotent migration of exam names to Iraqi Semester 1 / Semester 2 structure
  const examRenames: Array<[string, string]> = [
    ['الشهر الأول', 'الشهر الأول (الفصل الأول)'],
    ['الشهر الثاني', 'الشهر الثاني (الفصل الأول)'],
    ['الشهر الثالث', 'الشهر الأول (الفصل الثاني)'],
    ['الشهر الرابع', 'الشهر الثاني (الفصل الثاني)'],
  ];
  for (const [oldName, newName] of examRenames) {
    const existsNew = db.prepare('SELECT id FROM exams WHERE name = ?').get(newName);
    if (!existsNew) {
      db.prepare('UPDATE exams SET name = ? WHERE name = ?').run(newName, oldName);
    }
  }

  const classesCount = (db.prepare('SELECT COUNT(*) as count FROM classes').get() as { count: number }).count;
  if (classesCount > 0) {
    // Ensure Iraqi semester effort exams & sample student 2026102 full semester dataset exist in persisted DBs
    const migratedIraqiExams = db.prepare("SELECT value FROM settings WHERE key = 'migrated_iraqi_card_exams_v1'").get();
    if (!migratedIraqiExams) {
      const targetOrder: Array<[string, number]> = [
        ['الشهر الأول (الفصل الأول)', 1],
        ['الشهر الثاني (الفصل الأول)', 2],
        ['سعي الفصل الأول', 3],
        ['نصف السنة', 4],
        ['الشهر الأول (الفصل الثاني)', 5],
        ['الشهر الثاني (الفصل الثاني)', 6],
        ['سعي الفصل الثاني', 7],
        ['السعي السنوي', 8],
        ['الامتحان النهائي', 9],
        ['الدرجة النهائية', 10],
      ];
      const upsertExam = db.prepare(`
        INSERT INTO exams (academic_year_id, name, display_order, is_active, academic_year)
        VALUES (1, ?, ?, 1, '2025 - 2026')
        ON CONFLICT(academic_year_id, name) DO UPDATE SET display_order = excluded.display_order
      `);
      for (const [name, order] of targetOrder) {
        upsertExam.run(name, order);
      }

      // Idempotently populate student 2026102 with complete Semester 1 + Midyear + Semester 2 published grades
      const stu2 = db.prepare("SELECT id FROM students WHERE inquiry_code = '2026102'").get() as { id: number } | undefined;
      if (stu2) {
        const subjectRows = db
          .prepare('SELECT id FROM subjects WHERE is_active = 1 ORDER BY display_order ASC, id ASC')
          .all() as Array<{ id: number }>;
        const examRows = db.prepare('SELECT id, name FROM exams WHERE academic_year_id = 1').all() as Array<{ id: number; name: string }>;
        const examIdByName = new Map(examRows.map((e) => [e.name, e.id]));

        const sem1M2Id = examIdByName.get('الشهر الثاني (الفصل الأول)');
        const midId = examIdByName.get('نصف السنة');
        const sem2M1Id = examIdByName.get('الشهر الأول (الفصل الثاني)');
        const sem2M2Id = examIdByName.get('الشهر الثاني (الفصل الثاني)');

        const sem1M2Scores = [86, 81, 80, 90, 74, 83, 87, 92];
        const midScores = [85, 80, 81, 89, 75, 82, 86, 91];
        const sem2M1Scores = [87, 83, 84, 91, 78, 84, 88, 93];
        const sem2M2Scores = [89, 85, 86, 93, 80, 86, 90, 95];

        const insertIfAbsent = db.prepare(`
          INSERT OR IGNORE INTO grades (academic_year_id, student_id, subject_id, exam_id, score, status, notes, updated_by, published_at)
          VALUES (1, ?, ?, ?, ?, 'published', '', 'admin2023', ?)
        `);

        subjectRows.forEach((subj, idx) => {
          if (idx >= sem1M2Scores.length) return;
          if (sem1M2Id) insertIfAbsent.run(stu2.id, subj.id, sem1M2Id, sem1M2Scores[idx], '2026-03-01 10:00:00');
          if (midId) insertIfAbsent.run(stu2.id, subj.id, midId, midScores[idx], '2026-03-10 09:00:00');
          if (sem2M1Id) insertIfAbsent.run(stu2.id, subj.id, sem2M1Id, sem2M1Scores[idx], '2026-04-12 10:00:00');
          if (sem2M2Id) insertIfAbsent.run(stu2.id, subj.id, sem2M2Id, sem2M2Scores[idx], '2026-05-04 10:00:00');
        });
      }

      db.prepare(
        "INSERT INTO settings (key, value) VALUES ('migrated_iraqi_card_exams_v1', '1') ON CONFLICT(key) DO UPDATE SET value = '1'"
      ).run();
    }

    const migratedFinalExam = db.prepare("SELECT value FROM settings WHERE key = 'migrated_final_grade_exam_v1'").get();
    if (!migratedFinalExam) {
      db.prepare(`
        INSERT INTO exams (academic_year_id, name, display_order, is_active, academic_year)
        VALUES (1, 'الدرجة النهائية', 10, 1, '2025 - 2026')
        ON CONFLICT(academic_year_id, name) DO UPDATE SET display_order = 10
      `).run();
      db.prepare(
        "INSERT INTO settings (key, value) VALUES ('migrated_final_grade_exam_v1', '1') ON CONFLICT(key) DO UPDATE SET value = '1'"
      ).run();
    }
    const migratedSecondRound = db.prepare("SELECT value FROM settings WHERE key = 'migrated_second_round_exam_v1'").get();
    if (!migratedSecondRound) {
      const years = db.prepare('SELECT id, name FROM academic_years').all() as Array<{ id: number; name: string }>;
      for (const yr of years) {
        db.prepare(`
          INSERT INTO exams (academic_year_id, name, display_order, is_active, academic_year)
          VALUES (?, 'الدور الثاني', 11, 1, ?)
          ON CONFLICT(academic_year_id, name) DO UPDATE SET display_order = 11, is_active = 1
        `).run(yr.id, yr.name);
      }
      db.prepare(
        "INSERT INTO settings (key, value) VALUES ('migrated_second_round_exam_v1', '1') ON CONFLICT(key) DO UPDATE SET value = '1'"
      ).run();
    }

    // Idempotent migration: convert global shared subjects (class_id IS NULL) into independent per-class subjects
    // and ensure exact Iraqi curriculum subjects exist per class cleanly without losing grades or assignments.
    const migratedClassSubjects = db
      .prepare("SELECT value FROM settings WHERE key = 'migrated_class_specific_subjects_v1'")
      .get();
    if (!migratedClassSubjects) {
      const allYears = db.prepare('SELECT id FROM academic_years').all() as Array<{ id: number }>;
      const allClasses = db
        .prepare('SELECT id, name FROM classes ORDER BY display_order ASC, id ASC')
        .all() as Array<{ id: number; name: string }>;

      db.pragma('foreign_keys = OFF');
      const migrateSubjectsTx = db.transaction(() => {
        for (const yr of allYears) {
          const sharedSubjects = db
            .prepare(
              'SELECT id, name, max_score as maxScore, display_order as displayOrder, is_active as isActive FROM subjects WHERE academic_year_id = ? AND class_id IS NULL ORDER BY display_order ASC, id ASC'
            )
            .all(yr.id) as Array<{
            id: number;
            name: string;
            maxScore: number;
            displayOrder: number;
            isActive: number;
          }>;

          // Map (oldSharedSubjectId -> classId -> newClassSubjectId)
          const remapByOldAndClass = new Map<string, number>();

          for (const cls of allClasses) {
            const curriculumNames = getDefaultCurriculumForClassName(cls.name);
            const curriculumSet = new Set(curriculumNames);

            // Check existing class-specific subjects
            const existingClassSubs = db
              .prepare(
                'SELECT id, name FROM subjects WHERE academic_year_id = ? AND class_id = ?'
              )
              .all(yr.id, cls.id) as Array<{ id: number; name: string }>;
            const classSubByName = new Map(existingClassSubs.map((s) => [s.name.trim(), s.id]));

            // Ensure all default curriculum subjects exist for this class
            curriculumNames.forEach((subjName, idx) => {
              if (!classSubByName.has(subjName)) {
                const matchingShared = sharedSubjects.find((s) => s.name.trim() === subjName);
                const info = db
                  .prepare(
                    'INSERT INTO subjects (academic_year_id, name, max_score, display_order, class_id, section_id, is_active) VALUES (?, ?, ?, ?, ?, NULL, 1)'
                  )
                  .run(yr.id, subjName, matchingShared?.maxScore ?? 100, idx + 1, cls.id);
                classSubByName.set(subjName, Number(info.lastInsertRowid));
              }
            });

            // Clone any additional shared subjects that have grades/assignments in this class (e.g. الحاسوب)
            for (const shared of sharedSubjects) {
              const sName = shared.name.trim();
              let targetId = classSubByName.get(sName);
              if (!targetId) {
                const hasRef =
                  db
                    .prepare(
                      `SELECT 1 FROM grades g JOIN students st ON st.id = g.student_id
                       WHERE g.subject_id = ? AND st.class_id = ? AND g.academic_year_id = ? LIMIT 1`
                    )
                    .get(shared.id, cls.id, yr.id) ||
                  db
                    .prepare(
                      'SELECT 1 FROM teacher_assignments WHERE subject_id = ? AND class_id = ? AND academic_year_id = ? LIMIT 1'
                    )
                    .get(shared.id, cls.id, yr.id);

                if (hasRef || !curriculumSet.size) {
                  const info = db
                    .prepare(
                      'INSERT INTO subjects (academic_year_id, name, max_score, display_order, class_id, section_id, is_active) VALUES (?, ?, ?, ?, ?, NULL, ?)'
                    )
                    .run(yr.id, sName, shared.maxScore, shared.displayOrder, cls.id, shared.isActive);
                  targetId = Number(info.lastInsertRowid);
                  classSubByName.set(sName, targetId);
                }
              }
              if (targetId) {
                remapByOldAndClass.set(`${shared.id}:${cls.id}`, targetId);
              }
            }
          }

          // Remap grades, qualifications, exemptions, objections, publish_links, teacher_assignments
          for (const shared of sharedSubjects) {
            const stuGrades = db
              .prepare(
                `SELECT g.id, st.class_id as classId
                 FROM grades g JOIN students st ON st.id = g.student_id
                 WHERE g.subject_id = ? AND g.academic_year_id = ?`
              )
              .all(shared.id, yr.id) as Array<{ id: number; classId: number }>;
            for (const g of stuGrades) {
              const newId = remapByOldAndClass.get(`${shared.id}:${g.classId}`);
              if (newId) {
                db.prepare('UPDATE OR IGNORE grades SET subject_id = ? WHERE id = ?').run(newId, g.id);
              }
            }

            const quals = db
              .prepare(
                `SELECT q.id, st.class_id as classId
                 FROM grade6_subject_qualifications q JOIN students st ON st.id = q.student_id
                 WHERE q.subject_id = ? AND q.academic_year_id = ?`
              )
              .all(shared.id, yr.id) as Array<{ id: number; classId: number }>;
            for (const q of quals) {
              const newId = remapByOldAndClass.get(`${shared.id}:${q.classId}`);
              if (newId) {
                db.prepare('UPDATE OR IGNORE grade6_subject_qualifications SET subject_id = ? WHERE id = ?').run(
                  newId,
                  q.id
                );
              }
            }

            const tas = db
              .prepare(
                'SELECT id, class_id as classId FROM teacher_assignments WHERE subject_id = ? AND academic_year_id = ?'
              )
              .all(shared.id, yr.id) as Array<{ id: number; classId: number }>;
            for (const ta of tas) {
              const newId = remapByOldAndClass.get(`${shared.id}:${ta.classId}`);
              if (newId) {
                db.prepare('UPDATE teacher_assignments SET subject_id = ? WHERE id = ?').run(newId, ta.id);
              }
            }

            const links = db
              .prepare(
                'SELECT id, class_id as classId FROM publish_links WHERE subject_id = ? AND academic_year_id = ?'
              )
              .all(shared.id, yr.id) as Array<{ id: number; classId: number }>;
            for (const lk of links) {
              const newId = remapByOldAndClass.get(`${shared.id}:${lk.classId}`);
              if (newId) {
                db.prepare('UPDATE publish_links SET subject_id = ? WHERE id = ?').run(newId, lk.id);
              }
            }

            // Delete old shared row now that all references are moved to class-specific subjects
            db.prepare('DELETE FROM subjects WHERE id = ?').run(shared.id);
          }
        }

        db.prepare(
          "INSERT INTO settings (key, value) VALUES ('migrated_class_specific_subjects_v1', '1') ON CONFLICT(key) DO UPDATE SET value = '1'"
        ).run();
      });
      migrateSubjectsTx();
      db.pragma('foreign_keys = ON');
    }

    // Idempotent migration: enforce ONLY Grade 6 is ministerial (0 for others) and remove الحاسوب from Grade 6
    const migratedRemoveG6Computer = db
      .prepare("SELECT value FROM settings WHERE key = 'migrated_remove_g6_computer_v1'")
      .get();
    if (!migratedRemoveG6Computer) {
      db.pragma('foreign_keys = OFF');
      const g6CleanTx = db.transaction(() => {
        db.exec("UPDATE classes SET is_ministerial = CASE WHEN name LIKE '%السادس%' THEN 1 ELSE 0 END");

        const g6ComputerSubs = db.prepare(`
          SELECT s.id
          FROM subjects s
          JOIN classes c ON c.id = s.class_id
          WHERE c.name LIKE '%السادس%' AND (s.name = 'الحاسوب' OR s.name LIKE '%حاسوب%')
        `).all() as Array<{ id: number }>;

        for (const sub of g6ComputerSubs) {
          db.prepare('DELETE FROM grades WHERE subject_id = ?').run(sub.id);
          db.prepare('DELETE FROM grade6_subject_qualifications WHERE subject_id = ?').run(sub.id);
          db.prepare('DELETE FROM exemptions_subject WHERE subject_id = ?').run(sub.id);
          db.prepare('DELETE FROM grade_objections WHERE subject_id = ?').run(sub.id);
          db.prepare('DELETE FROM teacher_assignments WHERE subject_id = ?').run(sub.id);
          db.prepare('DELETE FROM publish_links WHERE subject_id = ?').run(sub.id);
          db.prepare('DELETE FROM subjects WHERE id = ?').run(sub.id);
        }

        db.prepare(
          "INSERT INTO settings (key, value) VALUES ('migrated_remove_g6_computer_v1', '1') ON CONFLICT(key) DO UPDATE SET value = '1'"
        ).run();
      });
      g6CleanTx();
      db.pragma('foreign_keys = ON');
    }

    const artSportsMigrated = db
      .prepare("SELECT value FROM settings WHERE key = 'migrated_art_sports_all_classes_v1'")
      .get() as { value?: string } | undefined;
    if (!artSportsMigrated?.value) {
      const artSportsTx = db.transaction(() => {
        const years = db.prepare('SELECT id FROM academic_years ORDER BY id ASC').all() as Array<{ id: number }>;
        const classes = db.prepare('SELECT id FROM classes ORDER BY display_order ASC, id ASC').all() as Array<{ id: number }>;
        const selectClassSubs = db.prepare(
          'SELECT name, display_order FROM subjects WHERE academic_year_id = ? AND class_id = ? AND is_active = 1'
        );
        const insertSubj = db.prepare(
          'INSERT INTO subjects (academic_year_id, name, max_score, display_order, class_id, section_id, is_active) VALUES (?, ?, 100, ?, ?, NULL, 1)'
        );

        for (const yr of years) {
          for (const cls of classes) {
            const existing = selectClassSubs.all(yr.id, cls.id) as Array<{ name: string; display_order: number }>;
            let maxOrder = existing.reduce((acc, s) => Math.max(acc, Number(s.display_order) || 0), 0);
            const hasArt = existing.some((s) => s.name.includes('فنية'));
            const hasSports = existing.some((s) => s.name.includes('رياضية'));

            if (!hasArt) {
              maxOrder += 1;
              insertSubj.run(yr.id, 'التربية الفنية', maxOrder, cls.id);
            }
            if (!hasSports) {
              maxOrder += 1;
              insertSubj.run(yr.id, 'التربية الرياضية', maxOrder, cls.id);
            }
          }
        }

        db.prepare(
          "INSERT INTO settings (key, value) VALUES ('migrated_art_sports_all_classes_v1', '1') ON CONFLICT(key) DO UPDATE SET value = '1'"
        ).run();
      });
      artSportsTx();
    }
    return;
  }

  const seedTx = db.transaction(() => {
    const classNames = [
      ['الرابع العلمي', 1, 0],
      ['الخامس العلمي', 2, 0],
      ['السادس العلمي', 3, 1],
    ] as const;

    const insertClass = db.prepare('INSERT INTO classes (name, display_order, is_ministerial) VALUES (?, ?, ?)');
    const insertSection = db.prepare('INSERT INTO sections (academic_year_id, class_id, name, is_active) VALUES (1, ?, ?, 1)');

    const classIds: Record<string, number> = {};
    const sectionIds: Record<string, number> = {};

    for (const [name, order, isMinisterial] of classNames) {
      const info = insertClass.run(name, order, isMinisterial);
      const cid = Number(info.lastInsertRowid);
      classIds[name] = cid;
      for (const secName of ['أ', 'ب']) {
        const sInfo = insertSection.run(cid, secName);
        sectionIds[`${name}::${secName}`] = Number(sInfo.lastInsertRowid);
      }
    }

    const insertSubject = db.prepare(
      'INSERT INTO subjects (academic_year_id, name, max_score, display_order, class_id, section_id, is_active) VALUES (1, ?, 100, ?, ?, NULL, 1)'
    );
    const subjectIdsByClass: Record<string, number[]> = {};
    for (const [clsName] of classNames) {
      const cid = classIds[clsName];
      const curriculum = getDefaultCurriculumForClassName(clsName);
      subjectIdsByClass[clsName] = [];
      curriculum.forEach((subName, idx) => {
        const info = insertSubject.run(subName, idx + 1, cid);
        subjectIdsByClass[clsName].push(Number(info.lastInsertRowid));
      });
    }
    const subjectIds = subjectIdsByClass['السادس العلمي'];

    const examDefs = [
      ['الشهر الأول (الفصل الأول)', 1],
      ['الشهر الثاني (الفصل الأول)', 2],
      ['سعي الفصل الأول', 3],
      ['نصف السنة', 4],
      ['الشهر الأول (الفصل الثاني)', 5],
      ['الشهر الثاني (الفصل الثاني)', 6],
      ['سعي الفصل الثاني', 7],
      ['السعي السنوي', 8],
      ['الامتحان النهائي', 9],
      ['الدرجة النهائية', 10],
      ['الدور الثاني', 11],
    ] as const;

    const insertExam = db.prepare(
      "INSERT INTO exams (name, display_order, is_active, academic_year) VALUES (?, ?, 1, '2025 - 2026')"
    );
    const examIds: Record<string, number> = {};
    for (const [name, order] of examDefs) {
      const info = insertExam.run(name, order);
      examIds[name] = Number(info.lastInsertRowid);
    }

    const sampleStudents = [
      ['حيدر علي حسين الكعبي', '2026101', 'السادس العلمي', 'أ'],
      ['مصطفى كريم جاسم الموسوي', '2026102', 'السادس العلمي', 'أ'],
      ['علي رضا حسن التميمي', '2026103', 'السادس العلمي', 'ب'],
      ['زين العابدين صادق جعفر', '2026104', 'الخامس العلمي', 'أ'],
      ['محمد باقر فاضل العبيدي', '2026105', 'الرابع العلمي', 'أ'],
      ['سجاد طارق عبد الأمير', '2026106', 'السادس العلمي', 'ب'],
    ] as const;

    const insertStudent = db.prepare(
      'INSERT INTO students (full_name, inquiry_code, class_id, section_id, is_active, notes) VALUES (?, ?, ?, ?, 1, ?)'
    );
    const studentIds: number[] = [];
    for (const [fullName, code, clsName, secName] of sampleStudents) {
      const info = insertStudent.run(
        fullName,
        code,
        classIds[clsName],
        sectionIds[`${clsName}::${secName}`],
        ''
      );
      studentIds.push(Number(info.lastInsertRowid));
    }

    const insertGrade = db.prepare(`
      INSERT INTO grades (student_id, subject_id, exam_id, score, status, notes, updated_by, published_at)
      VALUES (?, ?, ?, ?, ?, ?, 'admin2023', ?)
    `);

    const scoresFirstStudentExam1 = [96, 91, 88, 94, 90, 93, 95, 98];
    const scoresFirstStudentMidterm = [94, 89, 86, 92, 88, 91, 93, 97];
    const scoresSecondStudentExam1 = [84, 79, 82, 88, 76, 81, 85, 90];
    const scoresSecondStudentExam2 = [86, 81, 80, 90, 74, 83, 87, 92];
    const scoresSecondStudentMid = [85, 80, 81, 89, 75, 82, 86, 91];
    const scoresSecondStudentSem2M1 = [87, 83, 84, 91, 78, 84, 88, 93];
    const scoresSecondStudentSem2M2 = [89, 85, 86, 93, 80, 86, 90, 95];

    subjectIds.forEach((subjId, idx) => {
      insertGrade.run(
        studentIds[0],
        subjId,
        examIds['الشهر الأول (الفصل الأول)'],
        scoresFirstStudentExam1[idx],
        'published',
        idx === 3 ? 'متميز في حل المسائل' : '',
        '2026-02-15 10:30:00'
      );
      insertGrade.run(
        studentIds[0],
        subjId,
        examIds['نصف السنة'],
        scoresFirstStudentMidterm[idx],
        'published',
        '',
        '2026-03-10 09:00:00'
      );
      insertGrade.run(
        studentIds[1],
        subjId,
        examIds['الشهر الأول (الفصل الأول)'],
        scoresSecondStudentExam1[idx],
        'published',
        '',
        '2026-02-15 10:30:00'
      );
      insertGrade.run(
        studentIds[1],
        subjId,
        examIds['الشهر الثاني (الفصل الأول)'],
        scoresSecondStudentExam2[idx],
        'published',
        '',
        '2026-03-01 10:00:00'
      );
      insertGrade.run(
        studentIds[1],
        subjId,
        examIds['نصف السنة'],
        scoresSecondStudentMid[idx],
        'published',
        '',
        '2026-03-10 09:00:00'
      );
      insertGrade.run(
        studentIds[1],
        subjId,
        examIds['الشهر الأول (الفصل الثاني)'],
        scoresSecondStudentSem2M1[idx],
        'published',
        '',
        '2026-04-12 10:00:00'
      );
      insertGrade.run(
        studentIds[1],
        subjId,
        examIds['الشهر الثاني (الفصل الثاني)'],
        scoresSecondStudentSem2M2[idx],
        'published',
        '',
        '2026-05-04 10:00:00'
      );
    });

    const insertAnnouncement = db.prepare(`
      INSERT INTO announcements (title, body, publish_date, status, created_by)
      VALUES (?, ?, ?, 'published', 'admin2023')
    `);
    insertAnnouncement.run(
      'إعلان نشر نتائج امتحانات الفصل الأول ونصف السنة',
      'تعلن إدارة إعدادية المنتظر للبنين عن إتاحة الاستعلام الإلكتروني عن نتائج الفصل الأول ونصف السنة للعام الدراسي 2025 - 2026 عبر البوابة باستخدام رقم الهوية الوطنية الخاص بكل طالب.',
      new Date().toISOString().split('T')[0]
    );
  });
  seedTx();


}

export function getSettings(db: Database.Database = getDb()): SchoolSettings {
  const rows = db.prepare('SELECT key, value FROM settings').all() as Array<{ key: string; value: string }>;
  const map: Record<string, string> = {};
  for (const r of rows) map[r.key] = r.value;
  let activeYearName = '';
  try {
    const curYear = db
      .prepare('SELECT name FROM academic_years WHERE is_active = 1 ORDER BY is_current DESC, id ASC LIMIT 1')
      .get() as { name?: string } | undefined;
    activeYearName = (curYear?.name || '').trim();
  } catch {
    activeYearName = '';
  }
  return {
    schoolName: map.schoolName || 'إعدادية المنتظر للبنين',
    republicHeader: map.republicHeader || 'جمهورية العراق',
    ministryHeader: map.ministryHeader || 'وزارة التربية',
    directorate: map.directorate || 'المديرية العامة للتربية',
    academicYear: activeYearName || map.academicYear || deriveDynamicAcademicYearLabel(),
    contactInfo: map.contactInfo || '',
    footerText: map.footerText || '',
    printNote: map.printNote || '',
    emblemUrl: map.emblemUrl || '/assets/aistudio/school_logo_original_f35f0f97.jpg',
    ministrySealUrl: map.ministrySealUrl || '/src/assets/images/ministry_seal_emblem_1795173275872.jpg',
    primaryColor: map.primaryColor || '#0B1F3A',
    accentColor: map.accentColor || '#C59B27',
    publicSyncMode: (
      map.publicSyncMode === 'published_only' || map.publicSyncMode === 'disabled'
        ? map.publicSyncMode
        : 'all_updates'
    ) as PublicSyncMode,
  };
}



const TRACKED_MUTATION_ENTITIES = new Set([
  'student',
  'students',
  'grade',
  'grades',
  'attendance',
  'class',
  'section',
  'subject',
  'exam',
  'academic_year',
  'admin',
  'settings',
  'announcement',
  'exemption',
  'grade6_qualification',
  'objection',
  'publish_link',
]);

let mutationHook: ((actorUsername: string, entityType: string, action: string) => void) | null = null;

export function setCriticalMutationHook(
  fn: (actorUsername: string, entityType: string, action: string) => void
): void {
  mutationHook = fn;
}

export function recordAuditLog(
  actorUsername: string,
  action: string,
  entityType: string,
  entityId: string | number,
  summary: string
): void {
  const db = getDb();
  db.prepare(`
    INSERT INTO audit_logs (actor_username, action, entity_type, entity_id, summary)
    VALUES (?, ?, ?, ?, ?)
  `).run(actorUsername, action, entityType, String(entityId), summary);

  const normEntity = entityType.trim().toLowerCase();
  const isLoginAction = action.startsWith('LOGIN') || action.startsWith('LOGOUT');
  if (!isLoginAction && TRACKED_MUTATION_ENTITIES.has(normEntity)) {
    try {
      db.prepare(`
        INSERT INTO mutation_journal (entity_type, action, entity_id, actor_username, summary)
        VALUES (?, ?, ?, ?, ?)
      `).run(normEntity, action, String(entityId), actorUsername, summary);
      db.prepare(
        "INSERT INTO settings (key, value, updated_at) VALUES ('local_user_mutated_v1', '1', datetime('now')) ON CONFLICT(key) DO UPDATE SET value = '1', updated_at = datetime('now')"
      ).run();
      refreshDatabaseGuardState(db);
      if (mutationHook) {
        queueMicrotask(() => {
          try {
            mutationHook?.(actorUsername, normEntity, action);
          } catch {
            // never block primary DB mutation
          }
        });
      }
    } catch {
      // ignore journal error
    }
  }
}

export const TEACHER_DEFAULT_PERMISSIONS: AdminPermissions = {
  manageStudents: false,
  manageStructure: false,
  manageGrades: true,
  publishGrades: false,
  manageImportExport: true,
  manageAnnouncements: false,
  manageSettings: false,
  manageNotes: false,
  manageSchedules: false,
};

export function getTeacherAssignments(adminId: number, academicYearId?: number): TeacherAssignment[] {
  const db = getDb();
  if (academicYearId) {
    return db
      .prepare(`
        SELECT ta.id, ta.class_id as classId, c.name as className,
               ta.section_id as sectionId, sec.name as sectionName,
               ta.subject_id as subjectId, sub.name as subjectName
        FROM teacher_assignments ta
        JOIN classes c ON c.id = ta.class_id
        LEFT JOIN sections sec ON sec.id = ta.section_id
        JOIN subjects sub ON sub.id = ta.subject_id
        WHERE ta.admin_id = ? AND ta.academic_year_id = ?
        ORDER BY c.display_order ASC, sub.display_order ASC, ta.id ASC
      `)
      .all(adminId, academicYearId) as TeacherAssignment[];
  }
  return db
    .prepare(`
      SELECT ta.id, ta.class_id as classId, c.name as className,
             ta.section_id as sectionId, sec.name as sectionName,
             ta.subject_id as subjectId, sub.name as subjectName
      FROM teacher_assignments ta
      JOIN classes c ON c.id = ta.class_id
      LEFT JOIN sections sec ON sec.id = ta.section_id
      JOIN subjects sub ON sub.id = ta.subject_id
      WHERE ta.admin_id = ?
      ORDER BY c.display_order ASC, sub.display_order ASC, ta.id ASC
    `)
    .all(adminId) as TeacherAssignment[];
}

export function setTeacherAssignments(
  adminId: number,
  assignments: Array<{ classId: number; sectionId: number | null; subjectId: number }>,
  academicYearId?: number
): void {
  const db = getDb();
  const effectiveYearId = resolveAcademicYearId(academicYearId);
  const seen = new Set<string>();
  const deduped: Array<{ classId: number; sectionId: number | null; subjectId: number }> = [];
  for (const a of assignments) {
    if (!Number.isInteger(a.classId) || !Number.isInteger(a.subjectId)) continue;
    const secId =
      a.sectionId !== null &&
      a.sectionId !== undefined &&
      Number.isInteger(Number(a.sectionId)) &&
      Number(a.sectionId) > 0
        ? Number(a.sectionId)
        : null;
    const key = `${a.classId}:${secId ?? 'all'}:${a.subjectId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push({ classId: a.classId, sectionId: secId, subjectId: a.subjectId });
  }

  const delStmt = db.prepare('DELETE FROM teacher_assignments WHERE admin_id = ? AND academic_year_id = ?');
  const insStmt = db.prepare(
    'INSERT INTO teacher_assignments (academic_year_id, admin_id, class_id, section_id, subject_id) VALUES (?, ?, ?, ?, ?)'
  );
  const tx = db.transaction(() => {
    delStmt.run(adminId, effectiveYearId);
    for (const item of deduped) {
      insStmt.run(effectiveYearId, adminId, item.classId, item.sectionId, item.subjectId);
    }
  });
  tx();
}

export function mapAdminRow(row: Record<string, unknown>, academicYearId?: number): AdminUser {
  const role = row.role as AdminRole;
  let permissions: AdminPermissions =
    role === 'teacher'
      ? { ...TEACHER_DEFAULT_PERMISSIONS }
      : {
          manageStudents: true,
          manageStructure: false,
          manageGrades: true,
          publishGrades: false,
          manageImportExport: true,
          manageAnnouncements: true,
          manageSettings: false,
          manageNotes: true,
          manageSchedules: true,
        };
  try {
    const parsed = JSON.parse(String(row.permissions_json || '{}')) as Partial<AdminPermissions>;
    if (role === 'teacher') {
      permissions = {
        ...TEACHER_DEFAULT_PERMISSIONS,
        manageGrades:
          parsed.manageGrades !== undefined
            ? Boolean(parsed.manageGrades)
            : TEACHER_DEFAULT_PERMISSIONS.manageGrades,
        publishGrades: Boolean(parsed.publishGrades),
        manageImportExport:
          parsed.manageImportExport !== undefined
            ? Boolean(parsed.manageImportExport)
            : TEACHER_DEFAULT_PERMISSIONS.manageImportExport,
        manageAnnouncements: Boolean(parsed.manageAnnouncements),
        manageNotes: Boolean(parsed.manageNotes),
        manageSchedules: Boolean(parsed.manageSchedules),
      };
    } else {
      permissions = { ...permissions, ...parsed };
    }
  } catch {
    // keep defaults
  }
  const id = Number(row.id);
  const assignments = role === 'teacher' ? getTeacherAssignments(id, academicYearId) : [];
  return {
    id,
    username: String(row.username),
    fullName: String(row.full_name),
    role,
    isActive: Boolean(row.is_active),
    googleEmail: row.google_email ? String(row.google_email) : null,
    permissions: role === 'owner' ? OWNER_DEFAULT_PERMISSIONS : permissions,
    assignments,
    createdAt: String(row.created_at),
    lastLoginAt: row.last_login_at ? String(row.last_login_at) : null,
  };
}

let lastAutoBackupAt = 0;

export function getSystemSetting(key: string, db: Database.Database = getDb()): string | null {
  try {
    const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value?: string } | undefined;
    return row?.value !== undefined ? String(row.value) : null;
  } catch {
    return null;
  }
}

export function setSystemSetting(key: string, value: string, db: Database.Database = getDb()): void {
  db.prepare(
    "INSERT INTO settings (key, value, updated_at) VALUES (?, ?, datetime('now')) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')"
  ).run(key, value);
}

export function isFreshBaselineDatabase(db: Database.Database = getDb()): boolean {
  try {
    const mutated = getSystemSetting('local_user_mutated_v1', db);
    if (mutated === '1') return false;
    const journalCnt = (db.prepare('SELECT COUNT(*) as c FROM mutation_journal').get() as { c: number } | undefined)?.c || 0;
    if (Number(journalCnt) > 0) return false;
    const recoveryCnt = (db.prepare('SELECT COUNT(*) as c FROM recovery_history').get() as { c: number } | undefined)?.c || 0;
    if (Number(recoveryCnt) > 0) return false;
    const studentCnt = (db.prepare('SELECT COUNT(*) as c FROM students').get() as { c: number } | undefined)?.c || 0;
    return Number(studentCnt) <= 6;
  } catch {
    return false;
  }
}

export function createCleanCompactedSnapshotBuffer(): Buffer {
  const db = getDb();
  db.pragma('wal_checkpoint(FULL)');
  const tmpPath = path.join(
    BACKUPS_DIR,
    `.compact-${Date.now()}-${crypto.randomBytes(3).toString('hex')}.db`
  );
  try {
    fs.copyFileSync(DB_PATH, tmpPath);
    const tmpDb = new Database(tmpPath);
    try {
      tmpDb.pragma('journal_mode = DELETE');
      tmpDb.exec('VACUUM;');
    } finally {
      tmpDb.close();
    }
    return fs.readFileSync(tmpPath);
  } finally {
    for (const suffix of ['', '-wal', '-shm']) {
      try {
        if (fs.existsSync(`${tmpPath}${suffix}`)) fs.unlinkSync(`${tmpPath}${suffix}`);
      } catch {
        // ignore cleanup
      }
    }
  }
}

export function createBackupSnapshot(prefix = 'school-backup'): {
  filename: string;
  sizeBytes: number;
  createdAt: string;
} {
  const db = getDb();
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const filename = `${prefix}-${stamp}.db`;
  const destPath = path.join(BACKUPS_DIR, filename);
  db.pragma('wal_checkpoint(FULL)');
  fs.copyFileSync(DB_PATH, destPath);
  const stat = fs.statSync(destPath);
  return {
    filename,
    sizeBytes: stat.size,
    createdAt: new Date().toISOString(),
  };
}

export function triggerAutoBackupSnapshot(force = false): {
  filename: string;
  sizeBytes: number;
  createdAt: string;
} | null {
  const now = Date.now();
  if (!force && now - lastAutoBackupAt < 1000 * 60 * 3) {
    return null;
  }
  try {
    lastAutoBackupAt = now;
    const snap = createBackupSnapshot('auto-backup');
    // Prune older automatic backups beyond 10 to conserve disk
    const autoFiles = fs
      .readdirSync(BACKUPS_DIR)
      .filter((f) => f.startsWith('auto-backup-') && f.endsWith('.db'))
      .map((f) => ({ name: f, mtime: fs.statSync(path.join(BACKUPS_DIR, f)).mtimeMs }))
      .sort((a, b) => b.mtime - a.mtime);
    for (const stale of autoFiles.slice(10)) {
      try {
        fs.unlinkSync(path.join(BACKUPS_DIR, stale.name));
      } catch {
        // ignore cleanup failure
      }
    }
    return snap;
  } catch {
    return null;
  }
}

export function restoreFromBackupFile(filename: string): void {
  const safeName = path.basename(filename);
  if (!safeName.endsWith('.db') || safeName.includes('..')) {
    throw new Error('اسم ملف النسخة الاحتياطية غير صالح.');
  }
  const sourcePath = path.join(BACKUPS_DIR, safeName);
  if (!fs.existsSync(sourcePath)) {
    throw new Error('ملف النسخة الاحتياطية غير موجود.');
  }

  // Validate SQLite header before closing active DB
  const header = fs.readFileSync(sourcePath).subarray(0, 16).toString('utf8');
  if (!header.startsWith('SQLite format 3')) {
    throw new Error('الملف المحدد ليس قاعدة بيانات SQLite صالحة.');
  }

  if (dbInstance) {
    dbInstance.close();
    dbInstance = null;
  }
  fs.copyFileSync(sourcePath, DB_PATH);
  // Remove stale WAL/SHM if present
  for (const suffix of ['-wal', '-shm']) {
    const walPath = `${DB_PATH}${suffix}`;
    if (fs.existsSync(walPath)) fs.unlinkSync(walPath);
  }
  getDb();
}

// =============================================================================
// ACADEMIC YEARS & SCOPED QUERIES
// =============================================================================

function mapAcademicYearRow(r: any): AcademicYear {
  return {
    id: Number(r.id),
    name: String(r.name),
    isCurrent: Boolean(r.isCurrent),
    isActive: Boolean(r.isActive),
    grade6MaxFailSubjects: Number(r.grade6MaxFailSubjects ?? 3),
    grade6DecisionBonus: Number(r.grade6DecisionBonus ?? 10),
    exemptionGeneralMinAvg: Number(r.exemptionGeneralMinAvg ?? 85),
    exemptionMinSubject: Number(r.exemptionMinSubject ?? 75),
    exemptionIndividualMin: Number(r.exemptionIndividualMin ?? 90),
    attendanceLessonsPerDay: Number(r.attendanceLessonsPerDay ?? 6),
    attendanceLessonsToDay: Number(r.attendanceLessonsToDay ?? 4),
    attendanceWarning1Days: Number(r.attendanceWarning1Days ?? 5),
    attendanceWarning2Days: Number(r.attendanceWarning2Days ?? 10),
    attendanceWarning3Days: Number(r.attendanceWarning3Days ?? 15),
    createdAt: String(r.createdAt),
  };
}

export function listAcademicYears(onlyActive = false): AcademicYear[] {
  const sql = onlyActive
    ? `SELECT id, name, is_current as isCurrent, is_active as isActive,
              grade6_max_fail_subjects as grade6MaxFailSubjects,
              grade6_decision_bonus as grade6DecisionBonus,
              exemption_general_min_avg as exemptionGeneralMinAvg,
              exemption_min_subject as exemptionMinSubject,
              exemption_individual_min as exemptionIndividualMin,
              attendance_lessons_per_day as attendanceLessonsPerDay,
              attendance_lessons_to_day as attendanceLessonsToDay,
              attendance_warning1_days as attendanceWarning1Days,
              attendance_warning2_days as attendanceWarning2Days,
              attendance_warning3_days as attendanceWarning3Days,
              created_at as createdAt
       FROM academic_years
       WHERE is_active = 1
       ORDER BY is_current DESC, id DESC`
    : `SELECT id, name, is_current as isCurrent, is_active as isActive,
              grade6_max_fail_subjects as grade6MaxFailSubjects,
              grade6_decision_bonus as grade6DecisionBonus,
              exemption_general_min_avg as exemptionGeneralMinAvg,
              exemption_min_subject as exemptionMinSubject,
              exemption_individual_min as exemptionIndividualMin,
              attendance_lessons_per_day as attendanceLessonsPerDay,
              attendance_lessons_to_day as attendanceLessonsToDay,
              attendance_warning1_days as attendanceWarning1Days,
              attendance_warning2_days as attendanceWarning2Days,
              attendance_warning3_days as attendanceWarning3Days,
              created_at as createdAt
       FROM academic_years
       ORDER BY is_current DESC, id DESC`;
  return getDb().prepare(sql).all().map(mapAcademicYearRow);
}

export function getAcademicYearById(id: number): AcademicYear | null {
  const row = getDb()
    .prepare(`
      SELECT id, name, is_current as isCurrent, is_active as isActive,
             grade6_max_fail_subjects as grade6MaxFailSubjects,
             grade6_decision_bonus as grade6DecisionBonus,
             exemption_general_min_avg as exemptionGeneralMinAvg,
             exemption_min_subject as exemptionMinSubject,
             exemption_individual_min as exemptionIndividualMin,
             attendance_lessons_per_day as attendanceLessonsPerDay,
             attendance_lessons_to_day as attendanceLessonsToDay,
             attendance_warning1_days as attendanceWarning1Days,
             attendance_warning2_days as attendanceWarning2Days,
             attendance_warning3_days as attendanceWarning3Days,
             created_at as createdAt
      FROM academic_years
      WHERE id = ?
    `)
    .get(id);
  return row ? mapAcademicYearRow(row) : null;
}

export function getCurrentAcademicYear(): AcademicYear {
  const db = getDb();
  const row =
    db
      .prepare(`
        SELECT id, name, is_current as isCurrent, is_active as isActive,
               grade6_max_fail_subjects as grade6MaxFailSubjects,
               grade6_decision_bonus as grade6DecisionBonus,
               exemption_general_min_avg as exemptionGeneralMinAvg,
               exemption_min_subject as exemptionMinSubject,
               exemption_individual_min as exemptionIndividualMin,
               attendance_lessons_per_day as attendanceLessonsPerDay,
               attendance_lessons_to_day as attendanceLessonsToDay,
               attendance_warning1_days as attendanceWarning1Days,
               attendance_warning2_days as attendanceWarning2Days,
               attendance_warning3_days as attendanceWarning3Days,
               created_at as createdAt
        FROM academic_years
        WHERE is_current = 1
        ORDER BY id DESC
        LIMIT 1
      `)
      .get() ??
    db
      .prepare(`
        SELECT id, name, is_current as isCurrent, is_active as isActive,
               grade6_max_fail_subjects as grade6MaxFailSubjects,
               grade6_decision_bonus as grade6DecisionBonus,
               exemption_general_min_avg as exemptionGeneralMinAvg,
               exemption_min_subject as exemptionMinSubject,
               exemption_individual_min as exemptionIndividualMin,
               attendance_lessons_per_day as attendanceLessonsPerDay,
               attendance_lessons_to_day as attendanceLessonsToDay,
               attendance_warning1_days as attendanceWarning1Days,
               attendance_warning2_days as attendanceWarning2Days,
               attendance_warning3_days as attendanceWarning3Days,
               created_at as createdAt
        FROM academic_years
        ORDER BY id ASC
        LIMIT 1
      `)
      .get();
  if (!row) {
    return {
      id: 1,
      name: deriveDynamicAcademicYearLabel(),
      isCurrent: true,
      isActive: true,
      grade6MaxFailSubjects: 3,
      grade6DecisionBonus: 10,
      exemptionGeneralMinAvg: 85,
      exemptionMinSubject: 75,
      exemptionIndividualMin: 90,
      attendanceLessonsPerDay: 6,
      attendanceLessonsToDay: 4,
      attendanceWarning1Days: 7,
      attendanceWarning2Days: 14,
      attendanceWarning3Days: 21,
      createdAt: new Date().toISOString(),
    };
  }
  return mapAcademicYearRow(row);
}

export function resolveAcademicYearId(requestedYearId?: unknown): number {
  const parsed = Number(requestedYearId);
  if (Number.isInteger(parsed) && parsed > 0) {
    const found = getAcademicYearById(parsed);
    if (found) return found.id;
  }
  return getCurrentAcademicYear().id;
}

export function listClasses(): SchoolClass[] {
  return getDb()
    .prepare(
      'SELECT id, name, display_order as displayOrder, is_ministerial as isMinisterial, created_at as createdAt FROM classes ORDER BY display_order ASC, id ASC'
    )
    .all()
    .map((r: any) => ({ ...r, isMinisterial: Boolean(r.isMinisterial) }));
}

export function listSections(academicYearId?: number): Section[] {
  const db = getDb();
  const where = academicYearId ? 'WHERE s.academic_year_id = ?' : '';
  const params = academicYearId ? [academicYearId] : [];
  return db
    .prepare(`
      SELECT s.id, s.academic_year_id as academicYearId, s.class_id as classId, c.name as className,
             s.name, s.is_active as isActive, s.created_at as createdAt
      FROM sections s
      JOIN classes c ON c.id = s.class_id
      ${where}
      ORDER BY c.display_order ASC, s.name ASC
    `)
    .all(...params)
    .map((r: any) => ({ ...r, isActive: Boolean(r.isActive) }));
}

export function listSubjects(academicYearId?: number): Subject[] {
  const db = getDb();
  const where = academicYearId ? 'WHERE sub.academic_year_id = ?' : '';
  const params = academicYearId ? [academicYearId] : [];
  return db
    .prepare(`
      SELECT sub.id, sub.academic_year_id as academicYearId, sub.name, sub.max_score as maxScore,
             sub.display_order as displayOrder, sub.class_id as classId, sub.section_id as sectionId,
             c.name as className, sec.name as sectionName, sub.is_active as isActive
      FROM subjects sub
      LEFT JOIN classes c ON c.id = sub.class_id
      LEFT JOIN sections sec ON sec.id = sub.section_id
      ${where}
      ORDER BY COALESCE(c.display_order, 999) ASC, sub.display_order ASC, sub.id ASC
    `)
    .all(...params)
    .map((r: any) => ({ ...r, isActive: Boolean(r.isActive) }));
}

export function listExams(academicYearId?: number): Exam[] {
  const db = getDb();
  const where = academicYearId ? 'WHERE academic_year_id = ?' : '';
  const params = academicYearId ? [academicYearId] : [];
  return db
    .prepare(`
      SELECT id, academic_year_id as academicYearId, name, display_order as displayOrder,
             is_active as isActive, academic_year as academicYear, created_at as createdAt
      FROM exams
      ${where}
      ORDER BY display_order ASC, id ASC
    `)
    .all(...params)
    .map((r: any) => ({ ...r, isActive: Boolean(r.isActive) }));
}

export function listStudents(academicYearId?: number): Student[] {
  const db = getDb();
  const where = academicYearId ? 'WHERE st.academic_year_id = ?' : '';
  const params = academicYearId ? [academicYearId] : [];
  const rows = db
    .prepare(`
      SELECT st.id, st.academic_year_id as academicYearId, st.full_name as fullName, st.inquiry_code as inquiryCode,
             st.class_id as classId, st.section_id as sectionId,
             c.name as className, sec.name as sectionName,
             st.is_active as isActive, st.notes, st.created_at as createdAt, st.updated_at as updatedAt
      FROM students st
      JOIN classes c ON c.id = st.class_id
      JOIN sections sec ON sec.id = st.section_id
      ${where}
    `)
    .all(...params)
    .map((r: any) => ({ ...r, isActive: Boolean(r.isActive) })) as Student[];

  return rows.sort((a, b) => a.fullName.localeCompare(b.fullName, 'ar', { sensitivity: 'base' }));
}

function parseJsonSafe<T>(raw: unknown, fallback: T): T {
  if (!raw || typeof raw !== 'string') return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function listAnnouncements(onlyPublished = false): Announcement[] {
  const sql = onlyPublished
    ? `SELECT * FROM announcements WHERE status = 'published' ORDER BY COALESCE(created_at, publish_date) DESC, id DESC`
    : `SELECT * FROM announcements ORDER BY COALESCE(created_at, publish_date) DESC, id DESC`;
  const rows = getDb().prepare(sql).all() as Array<Record<string, any>>;
  return rows.map((r) => {
    const attachments = parseJsonSafe<Announcement['attachments']>(r.attachments_json, []);
    const voiceNote = parseJsonSafe<Announcement['voiceNote']>(r.voice_note_json, null);
    const audienceTargets = parseJsonSafe<Announcement['audienceTargets']>(r.audience_targets_json, []);
    const audienceTargetKeys = parseJsonSafe<string[]>(r.audience_target_keys_json, ['all']);
    const authorRole = (r.author_role ? String(r.author_role) : 'owner') as Announcement['authorRole'];
    return {
      id: Number(r.id),
      title: String(r.title || ''),
      customTitle: r.custom_title ? String(r.custom_title) : null,
      body: String(r.body || ''),
      publishDate: String(r.publish_date || ''),
      status: (String(r.status || 'published') as Announcement['status']),
      category: (r.category ? String(r.category) : 'إعلان') as Announcement['category'],
      attachments: Array.isArray(attachments) ? attachments : [],
      voiceNote: voiceNote && voiceNote.url ? voiceNote : null,
      authorRole,
      authorUsername: r.author_username ? String(r.author_username) : String(r.created_by || ''),
      authorFullName: r.author_full_name ? String(r.author_full_name) : undefined,
      authorSignature: r.author_signature ? String(r.author_signature) : 'إعدادية المنتظر',
      audienceMode: (r.audience_mode ? String(r.audience_mode) : 'all') as Announcement['audienceMode'],
      audienceTargets: Array.isArray(audienceTargets) ? audienceTargets : [],
      audienceTargetKeys: Array.isArray(audienceTargetKeys) && audienceTargetKeys.length > 0 ? audienceTargetKeys : ['all'],
      audienceSummary: r.audience_summary ? String(r.audience_summary) : 'الجميع',
      createdBy: String(r.created_by || ''),
      createdAt: String(r.created_at || ''),
      updatedAt: r.updated_at ? String(r.updated_at) : undefined,
    };
  });
}

export function listGrades(academicYearId?: number): GradeRecord[] {
  const db = getDb();
  const where = academicYearId ? 'WHERE academic_year_id = ?' : '';
  const params = academicYearId ? [academicYearId] : [];
  return db
    .prepare(`
      SELECT id, academic_year_id as academicYearId, student_id as studentId, subject_id as subjectId, exam_id as examId,
             score, status, notes, updated_by as updatedBy, updated_at as updatedAt, published_at as publishedAt
      FROM grades
      ${where}
    `)
    .all(...params) as GradeRecord[];
}

export function listGrade6SubjectQualifications(
  academicYearId: number,
  studentId?: number
): Grade6SubjectQualification[] {
  const db = getDb();
  const sql = studentId
    ? `SELECT id, academic_year_id as academicYearId, student_id as studentId, subject_id as subjectId,
              decision, decision_source as decisionSource, bonus_applied as bonusApplied,
              status, notes, updated_by as updatedBy, updated_at as updatedAt, published_at as publishedAt
       FROM grade6_subject_qualifications
       WHERE academic_year_id = ? AND student_id = ?`
    : `SELECT id, academic_year_id as academicYearId, student_id as studentId, subject_id as subjectId,
              decision, decision_source as decisionSource, bonus_applied as bonusApplied,
              status, notes, updated_by as updatedBy, updated_at as updatedAt, published_at as publishedAt
       FROM grade6_subject_qualifications
       WHERE academic_year_id = ?`;
  const rows = studentId ? db.prepare(sql).all(academicYearId, studentId) : db.prepare(sql).all(academicYearId);
  return rows.map((r: any) => ({
    ...r,
    decision: (r.decision as MinisterialDecision | null) ?? null,
    bonusApplied: Number(r.bonusApplied ?? 0),
  }));
}

export function listGrade6OverallQualifications(
  academicYearId: number,
  studentId?: number
): Grade6OverallQualification[] {
  const db = getDb();
  const sql = studentId
    ? `SELECT id, academic_year_id as academicYearId, student_id as studentId,
              decision, decision_source as decisionSource, bonus_used as bonusUsed,
              max_fail_subjects as maxFailSubjects, decision_bonus_limit as decisionBonusLimit,
              status, notes, updated_by as updatedBy, updated_at as updatedAt, published_at as publishedAt
       FROM grade6_overall_qualifications
       WHERE academic_year_id = ? AND student_id = ?`
    : `SELECT id, academic_year_id as academicYearId, student_id as studentId,
              decision, decision_source as decisionSource, bonus_used as bonusUsed,
              max_fail_subjects as maxFailSubjects, decision_bonus_limit as decisionBonusLimit,
              status, notes, updated_by as updatedBy, updated_at as updatedAt, published_at as publishedAt
       FROM grade6_overall_qualifications
       WHERE academic_year_id = ?`;
  const rows = studentId ? db.prepare(sql).all(academicYearId, studentId) : db.prepare(sql).all(academicYearId);
  return rows.map((r: any) => ({
    ...r,
    decision: (r.decision as MinisterialDecision | null) ?? null,
    bonusUsed: Number(r.bonusUsed ?? 0),
    maxFailSubjects: Number(r.maxFailSubjects ?? 3),
    decisionBonusLimit: Number(r.decisionBonusLimit ?? 10),
  }));
}

export function listAuditLogs(limit = 30): AuditLog[] {
  return getDb()
    .prepare(`
      SELECT id, actor_username as actorUsername, action, entity_type as entityType,
             entity_id as entityId, summary, created_at as createdAt
      FROM audit_logs ORDER BY id DESC LIMIT ?
    `)
    .all(limit) as AuditLog[];
}

export function listAdminNotes(): AdminNote[] {
  return getDb()
    .prepare(`
      SELECT id, title, content, color, pinned, updated_by as updatedBy, updated_at as updatedAt
      FROM admin_notes ORDER BY pinned DESC, id DESC
    `)
    .all()
    .map((r: any) => ({ ...r, pinned: Boolean(r.pinned) }));
}

function queryPublishLinksWhere(whereSql = '', params: unknown[] = []): PublishLink[] {
  return getDb()
    .prepare(`
      SELECT pl.id, pl.academic_year_id as academicYearId, pl.slug, pl.title,
             pl.class_id as classId, c.name as className,
             pl.section_id as sectionId, sec.name as sectionName,
             pl.subject_id as subjectId, sub.name as subjectName,
             pl.exam_id as examId, e.name as examName,
             pl.created_by as createdBy, pl.created_at as createdAt
      FROM publish_links pl
      JOIN classes c ON c.id = pl.class_id
      LEFT JOIN sections sec ON sec.id = pl.section_id
      LEFT JOIN subjects sub ON sub.id = pl.subject_id
      JOIN exams e ON e.id = pl.exam_id
      ${whereSql}
      ORDER BY pl.id DESC
    `)
    .all(...params) as PublishLink[];
}

export function listPublishLinks(limit = 30, academicYearId?: number): PublishLink[] {
  if (academicYearId) {
    return queryPublishLinksWhere('WHERE pl.academic_year_id = ?', [academicYearId]).slice(0, limit);
  }
  return queryPublishLinksWhere('', []).slice(0, limit);
}

export function getPublishLinkBySlug(slug: string): PublishLink | null {
  const rows = queryPublishLinksWhere('WHERE pl.slug = ?', [slug.trim()]);
  return rows[0] ?? null;
}

export function deletePublishLink(id: number): boolean {
  const info = getDb().prepare('DELETE FROM publish_links WHERE id = ?').run(id);
  return info.changes > 0;
}

export function ensurePublishLink(params: {
  academicYearId?: number;
  classId: number;
  sectionId: number | null;
  subjectId: number | null;
  examId: number;
  createdBy: string;
}): PublishLink | null {
  const db = getDb();
  const effectiveYearId = resolveAcademicYearId(params.academicYearId);
  const cls = db.prepare('SELECT id, name FROM classes WHERE id = ?').get(params.classId) as
    | { id: number; name: string }
    | undefined;
  const exam = db.prepare('SELECT id, name FROM exams WHERE id = ?').get(params.examId) as
    | { id: number; name: string }
    | undefined;
  if (!cls || !exam) return null;

  const sec = params.sectionId
    ? (db.prepare('SELECT id, name FROM sections WHERE id = ?').get(params.sectionId) as
        | { id: number; name: string }
        | undefined)
    : undefined;
  const sub = params.subjectId
    ? (db.prepare('SELECT id, name FROM subjects WHERE id = ?').get(params.subjectId) as
        | { id: number; name: string }
        | undefined)
    : undefined;

  const sectionLabel = sec ? `شعبة ${sec.name}` : 'جميع الشعب';
  const subjectLabel = sub ? `مادة ${sub.name}` : 'جميع المواد الدراسية';
  const title = `نتائج ${subjectLabel} — ${exam.name} — ${cls.name} (${sectionLabel})`;

  const existing = db
    .prepare(
      `SELECT slug FROM publish_links
       WHERE academic_year_id = ?
         AND class_id = ?
         AND ((? IS NULL AND section_id IS NULL) OR section_id = ?)
         AND ((? IS NULL AND subject_id IS NULL) OR subject_id = ?)
         AND exam_id = ?
       LIMIT 1`
    )
    .get(
      effectiveYearId,
      params.classId,
      params.sectionId,
      params.sectionId,
      params.subjectId,
      params.subjectId,
      params.examId
    ) as { slug: string } | undefined;

  if (existing) {
    db.prepare(
      "UPDATE publish_links SET title = ?, created_by = ?, created_at = datetime('now') WHERE slug = ?"
    ).run(title, params.createdBy, existing.slug);
    return getPublishLinkBySlug(existing.slug);
  }

  const slug = `n${crypto.randomBytes(4).toString('hex')}`;
  db.prepare(
    `INSERT INTO publish_links (academic_year_id, slug, title, class_id, section_id, subject_id, exam_id, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    effectiveYearId,
    slug,
    title,
    params.classId,
    params.sectionId,
    params.subjectId,
    params.examId,
    params.createdBy
  );

  return getPublishLinkBySlug(slug);
}

export function listSubjectExemptions(
  academicYearId: number,
  studentId?: number
): SubjectExemption[] {
  const db = getDb();
  const sql = studentId
    ? `SELECT id, academic_year_id as academicYearId, student_id as studentId, subject_id as subjectId,
              decision, exemption_type as exemptionType, decision_source as decisionSource,
              status, notes, updated_by as updatedBy, updated_at as updatedAt, published_at as publishedAt
       FROM exemptions_subject
       WHERE academic_year_id = ? AND student_id = ?`
    : `SELECT id, academic_year_id as academicYearId, student_id as studentId, subject_id as subjectId,
              decision, exemption_type as exemptionType, decision_source as decisionSource,
              status, notes, updated_by as updatedBy, updated_at as updatedAt, published_at as publishedAt
       FROM exemptions_subject
       WHERE academic_year_id = ?`;
  const rows = studentId ? db.prepare(sql).all(academicYearId, studentId) : db.prepare(sql).all(academicYearId);
  return rows.map((r: any) => ({
    ...r,
    decision: (r.decision as ExemptionDecision | null) ?? null,
    exemptionType: r.exemptionType === 'general' ? 'general' : 'individual',
  }));
}

export function listOverallExemptions(
  academicYearId: number,
  studentId?: number
): OverallExemption[] {
  const db = getDb();
  const sql = studentId
    ? `SELECT id, academic_year_id as academicYearId, student_id as studentId,
              decision, annual_average as annualAverage, decision_source as decisionSource,
              status, notes, updated_by as updatedBy, updated_at as updatedAt, published_at as publishedAt
       FROM exemptions_overall
       WHERE academic_year_id = ? AND student_id = ?`
    : `SELECT id, academic_year_id as academicYearId, student_id as studentId,
              decision, annual_average as annualAverage, decision_source as decisionSource,
              status, notes, updated_by as updatedBy, updated_at as updatedAt, published_at as publishedAt
       FROM exemptions_overall
       WHERE academic_year_id = ?`;
  const rows = studentId ? db.prepare(sql).all(academicYearId, studentId) : db.prepare(sql).all(academicYearId);
  return rows.map((r: any) => ({
    ...r,
    decision: (r.decision as ExemptionDecision | null) ?? null,
    annualAverage: r.annualAverage !== null && r.annualAverage !== undefined ? Number(r.annualAverage) : null,
  }));
}

export function listGradeObjections(academicYearId?: number): GradeObjection[] {
  const db = getDb();
  const where = academicYearId ? 'WHERE o.academic_year_id = ?' : '';
  const params = academicYearId ? [academicYearId] : [];
  return db
    .prepare(`
      SELECT o.id, o.academic_year_id as academicYearId, o.student_id as studentId,
             st.full_name as studentName, st.inquiry_code as inquiryCode,
             st.class_id as classId, c.name as className, sec.name as sectionName,
             o.subject_id as subjectId, sub.name as subjectName,
             o.exam_id as examId, ex.name as examName,
             o.recorded_score as recordedScore, o.reason, o.status,
             o.corrected_score as correctedScore, o.admin_note as adminNote,
             o.is_published as isPublished, o.created_at as createdAt,
             o.resolved_at as resolvedAt, o.resolved_by as resolvedBy
      FROM grade_objections o
      JOIN students st ON st.id = o.student_id
      JOIN classes c ON c.id = st.class_id
      JOIN sections sec ON sec.id = st.section_id
      JOIN subjects sub ON sub.id = o.subject_id
      JOIN exams ex ON ex.id = o.exam_id
      ${where}
      ORDER BY CASE WHEN o.status = 'pending' THEN 0 ELSE 1 END ASC, o.id DESC
    `)
    .all(...params)
    .map((r: any) => ({
      ...r,
      recordedScore: r.recordedScore !== null && r.recordedScore !== undefined ? Number(r.recordedScore) : null,
      correctedScore: r.correctedScore !== null && r.correctedScore !== undefined ? Number(r.correctedScore) : null,
      isPublished: Boolean(r.isPublished),
    })) as GradeObjection[];
}

export function listPublicObjectionNotices(
  academicYearId: number,
  studentId: number
): PublicObjectionNoticeItem[] {
  return getDb()
    .prepare(`
      SELECT o.id, o.subject_id as subjectId, sub.name as subjectName,
             o.exam_id as examId, ex.name as examName,
             o.status, o.recorded_score as recordedScore,
             o.corrected_score as correctedScore, o.admin_note as adminNote,
             o.resolved_at as resolvedAt
      FROM grade_objections o
      JOIN subjects sub ON sub.id = o.subject_id
      JOIN exams ex ON ex.id = o.exam_id
      WHERE o.academic_year_id = ?
        AND o.student_id = ?
        AND o.is_published = 1
        AND o.status IN ('matching','mismatching')
      ORDER BY o.id DESC
    `)
    .all(academicYearId, studentId)
    .map((r: any) => ({
      ...r,
      recordedScore: r.recordedScore !== null && r.recordedScore !== undefined ? Number(r.recordedScore) : null,
      correctedScore: r.correctedScore !== null && r.correctedScore !== undefined ? Number(r.correctedScore) : null,
    })) as PublicObjectionNoticeItem[];
}

export function getAttendanceConfig(academicYearId: number): AttendanceConfig {
  const year = getAcademicYearById(academicYearId) ?? getCurrentAcademicYear();
  const lessonsPerDay = Math.max(1, Math.min(10, Number(year.attendanceLessonsPerDay ?? 6)));
  const absentLessonsToFullDay = Math.max(
    1,
    Math.min(lessonsPerDay, Number(year.attendanceLessonsToDay ?? 4))
  );
  const warning1Days = Math.max(1, Number(year.attendanceWarning1Days ?? 5));
  const warning2Days = Math.max(warning1Days, Number(year.attendanceWarning2Days ?? 10));
  const warning3Days = Math.max(warning2Days, Number(year.attendanceWarning3Days ?? 15));
  return {
    academicYearId: year.id,
    lessonsPerDay,
    absentLessonsToFullDay,
    warning1Days,
    warning2Days,
    warning3Days,
  };
}

export function updateAttendanceConfig(
  academicYearId: number,
  input: Partial<AttendanceConfig>
): AttendanceConfig {
  const current = getAttendanceConfig(academicYearId);
  const lessonsPerDay = Math.max(
    1,
    Math.min(10, Math.round(Number(input.lessonsPerDay ?? current.lessonsPerDay)))
  );
  const absentLessonsToFullDay = Math.max(
    1,
    Math.min(
      lessonsPerDay,
      Math.round(Number(input.absentLessonsToFullDay ?? current.absentLessonsToFullDay))
    )
  );
  const warning1Days = Math.max(
    1,
    Math.min(180, Math.round(Number(input.warning1Days ?? current.warning1Days)))
  );
  const warning2Days = Math.max(
    warning1Days,
    Math.min(365, Math.round(Number(input.warning2Days ?? current.warning2Days)))
  );
  const warning3Days = Math.max(
    warning2Days,
    Math.min(365, Math.round(Number(input.warning3Days ?? current.warning3Days)))
  );

  getDb()
    .prepare(
      `UPDATE academic_years
       SET attendance_lessons_per_day = ?,
           attendance_lessons_to_day = ?,
           attendance_warning1_days = ?,
           attendance_warning2_days = ?,
           attendance_warning3_days = ?
       WHERE id = ?`
    )
    .run(lessonsPerDay, absentLessonsToFullDay, warning1Days, warning2Days, warning3Days, academicYearId);

  return getAttendanceConfig(academicYearId);
}

export function listAttendanceRows(
  academicYearId: number,
  filters?: {
    studentId?: number;
    date?: string;
    classId?: number | null;
    sectionId?: number | null;
    onlyPublished?: boolean;
  }
): AttendanceRawRow[] {
  const conditions = ['sa.academic_year_id = ?'];
  const params: Array<string | number> = [academicYearId];

  if (filters?.studentId) {
    conditions.push('sa.student_id = ?');
    params.push(filters.studentId);
  }
  if (filters?.date) {
    conditions.push('sa.attendance_date = ?');
    params.push(filters.date);
  }
  if (filters?.onlyPublished) {
    conditions.push("sa.publish_status = 'published'");
  }
  if (filters?.classId) {
    conditions.push('st.class_id = ?');
    params.push(filters.classId);
  }
  if (filters?.sectionId) {
    conditions.push('st.section_id = ?');
    params.push(filters.sectionId);
  }

  return getDb()
    .prepare(
      `SELECT sa.id, sa.academic_year_id as academicYearId, sa.student_id as studentId,
              sa.attendance_date as date, sa.lesson_number as lessonNumber,
              sa.status, sa.reason, sa.notes, sa.publish_status as publishStatus,
              sa.updated_by as updatedBy, sa.updated_at as updatedAt, sa.published_at as publishedAt
       FROM student_attendance sa
       JOIN students st ON st.id = sa.student_id
       WHERE ${conditions.join(' AND ')}
       ORDER BY sa.attendance_date DESC, sa.lesson_number ASC`
    )
    .all(...params) as AttendanceRawRow[];
}

export function upsertAttendanceBatch(params: {
  academicYearId: number;
  actorUsername: string;
  entries: Array<{
    studentId: number;
    date: string;
    notes?: string;
    lessons: Array<{
      lessonNumber: number;
      status: 'present' | 'absent' | 'leave';
      reason?: string;
    }>;
  }>;
  publishStatus?: 'draft' | 'published';
}): { updatedExceptions: number; clearedToPresent: number } {
  const db = getDb();
  const publishStatus = params.publishStatus === 'published' ? 'published' : 'draft';
  const publishedAtVal =
    publishStatus === 'published' ? new Date().toISOString().slice(0, 19).replace('T', ' ') : null;

  const deleteStmt = db.prepare(
    `DELETE FROM student_attendance
     WHERE academic_year_id = ? AND student_id = ? AND attendance_date = ? AND lesson_number = ?`
  );
  const upsertStmt = db.prepare(
    `INSERT INTO student_attendance
       (academic_year_id, student_id, attendance_date, lesson_number, status, reason, notes, publish_status, updated_by, updated_at, published_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), ?)
     ON CONFLICT(academic_year_id, student_id, attendance_date, lesson_number) DO UPDATE SET
       status = excluded.status,
       reason = excluded.reason,
       notes = excluded.notes,
       publish_status = excluded.publish_status,
       updated_by = excluded.updated_by,
       updated_at = datetime('now'),
       published_at = excluded.published_at`
  );

  let updatedExceptions = 0;
  let clearedToPresent = 0;

  db.transaction(() => {
    for (const entry of params.entries) {
      const notes = String(entry.notes ?? '').trim();
      for (const l of entry.lessons) {
        if (l.status === 'present') {
          const info = deleteStmt.run(
            params.academicYearId,
            entry.studentId,
            entry.date,
            l.lessonNumber
          );
          clearedToPresent += info.changes;
        } else {
          upsertStmt.run(
            params.academicYearId,
            entry.studentId,
            entry.date,
            l.lessonNumber,
            l.status,
            String(l.reason ?? '').trim(),
            notes,
            publishStatus,
            params.actorUsername,
            publishedAtVal
          );
          updatedExceptions++;
        }
      }
    }
  })();

  return { updatedExceptions, clearedToPresent };
}

export function listAttendanceDirectRows(
  academicYearId: number,
  filters?: {
    studentId?: number;
    classId?: number | null;
    sectionId?: number | null;
    onlyPublished?: boolean;
  }
): AttendanceDirectRow[] {
  const conditions = ['sad.academic_year_id = ?'];
  const params: Array<string | number> = [academicYearId];

  if (filters?.studentId) {
    conditions.push('sad.student_id = ?');
    params.push(filters.studentId);
  }
  if (filters?.onlyPublished) {
    conditions.push("sad.publish_status = 'published'");
  }
  if (filters?.classId) {
    conditions.push('st.class_id = ?');
    params.push(filters.classId);
  }
  if (filters?.sectionId) {
    conditions.push('st.section_id = ?');
    params.push(filters.sectionId);
  }

  return getDb()
    .prepare(
      `SELECT sad.id, sad.academic_year_id as academicYearId, sad.student_id as studentId,
              sad.full_absent_days as fullAbsentDays, sad.absent_lessons as absentLessons,
              sad.leave_days as leaveDays, sad.notes, sad.publish_status as publishStatus,
              sad.updated_by as updatedBy, sad.updated_at as updatedAt, sad.published_at as publishedAt
       FROM student_attendance_direct sad
       JOIN students st ON st.id = sad.student_id
       WHERE ${conditions.join(' AND ')}
       ORDER BY sad.student_id ASC`
    )
    .all(...params) as AttendanceDirectRow[];
}

export function upsertAttendanceDirectBatch(params: {
  academicYearId: number;
  actorUsername: string;
  entries: Array<{
    studentId: number;
    fullAbsentDays: number;
    absentLessons: number;
    leaveDays: number;
    notes?: string;
  }>;
  publishStatus?: 'draft' | 'published';
}): { upsertedCount: number; clearedCount: number } {
  const db = getDb();
  const publishStatus = params.publishStatus === 'published' ? 'published' : 'draft';
  const publishedAtVal =
    publishStatus === 'published' ? new Date().toISOString().slice(0, 19).replace('T', ' ') : null;

  const deleteStmt = db.prepare(
    `DELETE FROM student_attendance_direct
     WHERE academic_year_id = ? AND student_id = ?`
  );
  const upsertStmt = db.prepare(
    `INSERT INTO student_attendance_direct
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
       published_at = excluded.published_at`
  );

  let upsertedCount = 0;
  let clearedCount = 0;

  db.transaction(() => {
    for (const entry of params.entries) {
      const fullAbsentDays = Math.max(0, Math.min(365, Math.floor(entry.fullAbsentDays || 0)));
      const absentLessons = Math.max(0, Math.min(2000, Math.floor(entry.absentLessons || 0)));
      const leaveDays = Math.max(0, Math.min(365, Math.floor(entry.leaveDays || 0)));
      const notes = String(entry.notes ?? '').trim().slice(0, 200);

      if (fullAbsentDays === 0 && absentLessons === 0 && leaveDays === 0) {
        const info = deleteStmt.run(params.academicYearId, entry.studentId);
        clearedCount += info.changes;
      } else {
        upsertStmt.run(
          params.academicYearId,
          entry.studentId,
          fullAbsentDays,
          absentLessons,
          leaveDays,
          notes,
          publishStatus,
          params.actorUsername,
          publishedAtVal
        );
        upsertedCount++;
      }
    }
  })();

  return { upsertedCount, clearedCount };
}

export function setAttendancePublishStatus(params: {
  academicYearId: number;
  publishStatus: 'draft' | 'published';
  studentIds?: number[];
  date?: string;
  classId?: number | null;
  sectionId?: number | null;
}): number {
  const conditions = ['academic_year_id = ?'];
  const sqlParams: Array<string | number> = [params.academicYearId];

  if (params.date) {
    conditions.push('attendance_date = ?');
    sqlParams.push(params.date);
  }
  if (params.studentIds && params.studentIds.length > 0) {
    const placeholders = params.studentIds.map(() => '?').join(', ');
    conditions.push(`student_id IN (${placeholders})`);
    sqlParams.push(...params.studentIds);
  } else if (params.classId || params.sectionId) {
    const stConds: string[] = ['academic_year_id = ?'];
    const stParams: number[] = [params.academicYearId];
    if (params.classId) {
      stConds.push('class_id = ?');
      stParams.push(params.classId);
    }
    if (params.sectionId) {
      stConds.push('section_id = ?');
      stParams.push(params.sectionId);
    }
    conditions.push(
      `student_id IN (SELECT id FROM students WHERE ${stConds.join(' AND ')})`
    );
    sqlParams.push(...stParams);
  }

  const publishedAtVal =
    params.publishStatus === 'published'
      ? new Date().toISOString().slice(0, 19).replace('T', ' ')
      : null;

  const db = getDb();
  const info = db
    .prepare(
      `UPDATE student_attendance
       SET publish_status = ?,
           published_at = ?,
           updated_at = datetime('now')
       WHERE ${conditions.join(' AND ')}`
    )
    .run(params.publishStatus, publishedAtVal, ...sqlParams);

  let directChanges = 0;
  if (!params.date) {
    const directConditions = ['academic_year_id = ?'];
    const directParams: Array<string | number> = [params.academicYearId];
    if (params.studentIds && params.studentIds.length > 0) {
      const placeholders = params.studentIds.map(() => '?').join(', ');
      directConditions.push(`student_id IN (${placeholders})`);
      directParams.push(...params.studentIds);
    } else if (params.classId || params.sectionId) {
      const stConds: string[] = ['academic_year_id = ?'];
      const stParams: number[] = [params.academicYearId];
      if (params.classId) {
        stConds.push('class_id = ?');
        stParams.push(params.classId);
      }
      if (params.sectionId) {
        stConds.push('section_id = ?');
        stParams.push(params.sectionId);
      }
      directConditions.push(
        `student_id IN (SELECT id FROM students WHERE ${stConds.join(' AND ')})`
      );
      directParams.push(...stParams);
    }
    const directInfo = db
      .prepare(
        `UPDATE student_attendance_direct
         SET publish_status = ?,
             published_at = ?,
             updated_at = datetime('now')
         WHERE ${directConditions.join(' AND ')}`
      )
      .run(params.publishStatus, publishedAtVal, ...directParams);
    directChanges = directInfo.changes;
  }

  return info.changes + directChanges;
}

export function insertSyncEvent(params: {
  academicYearId?: number;
  category: SyncEventCategory;
  action: string;
  actorUsername: string;
  actorName?: string;
  actorRole?: AdminRole | 'public';
  isPublished?: boolean;
  classId?: number | null;
  examId?: number | null;
  subjectId?: number | null;
  summary: string;
}): SyncEvent {
  const db = getDb();
  const yearId = resolveAcademicYearId(params.academicYearId);
  const info = db
    .prepare(
      `INSERT INTO sync_events (
         academic_year_id, category, action, actor_username, actor_name, actor_role,
         is_published, class_id, exam_id, subject_id, summary
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      yearId,
      params.category,
      params.action,
      params.actorUsername,
      params.actorName ?? params.actorUsername,
      params.actorRole ?? 'owner',
      params.isPublished ? 1 : 0,
      params.classId ?? null,
      params.examId ?? null,
      params.subjectId ?? null,
      params.summary
    );

  const row = db
    .prepare(
      `SELECT id, academic_year_id as academicYearId, category, action,
              actor_username as actorUsername, actor_name as actorName,
              actor_role as actorRole, is_published as isPublished,
              class_id as classId, exam_id as examId, subject_id as subjectId,
              summary, created_at as createdAt
       FROM sync_events WHERE id = ?`
    )
    .get(Number(info.lastInsertRowid)) as Omit<SyncEvent, 'isPublished'> & { isPublished: number };

  return {
    ...row,
    isPublished: Boolean(row.isPublished),
  };
}

export function listSyncEvents(options?: {
  academicYearId?: number | null;
  category?: string | null;
  onlyPublished?: boolean;
  limit?: number;
}): SyncEvent[] {
  const conditions: string[] = [];
  const params: Array<string | number> = [];

  if (options?.academicYearId) {
    conditions.push('(academic_year_id = ? OR category IN (\'settings\', \'announcements\'))');
    params.push(options.academicYearId);
  }
  if (
    options?.category &&
    ['grades', 'attendance', 'students', 'structure', 'announcements', 'settings'].includes(
      options.category
    )
  ) {
    conditions.push('category = ?');
    params.push(options.category);
  }
  if (options?.onlyPublished) {
    conditions.push('is_published = 1');
  }

  const limit = Math.max(1, Math.min(100, Math.floor(options?.limit ?? 40)));
  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const rows = getDb()
    .prepare(
      `SELECT id, academic_year_id as academicYearId, category, action,
              actor_username as actorUsername, actor_name as actorName,
              actor_role as actorRole, is_published as isPublished,
              class_id as classId, exam_id as examId, subject_id as subjectId,
              summary, created_at as createdAt
       FROM sync_events
       ${whereClause}
       ORDER BY id DESC
       LIMIT ?`
    )
    .all(...params, limit) as Array<Omit<SyncEvent, 'isPublished'> & { isPublished: number }>;

  return rows.map((r) => ({
    ...r,
    isPublished: Boolean(r.isPublished),
  }));
}

export function getLatestSyncRevision(): number {
  const row = getDb()
    .prepare('SELECT COALESCE(MAX(id), 0) as rev FROM sync_events')
    .get() as { rev: number } | undefined;
  return row?.rev ?? 0;
}

export function recordValidationOverridesSqlite(
  records: Array<{
    id: string;
    academicYearId: number;
    actorUsername: string;
    actorName: string;
    actorRole: AdminRole;
    entityType: string;
    entityId: string;
    recordLabel: string;
    issueCode: string;
    issueMessage: string;
    originalValue: string;
    newValue: string;
    reason: string;
    createdAt?: string;
  }>
): void {
  if (records.length === 0) return;
  const db = getDb();
  const stmt = db.prepare(`
    INSERT OR IGNORE INTO validation_override_logs (
      id, academic_year_id, actor_username, actor_name, actor_role,
      entity_type, entity_id, record_label, issue_code, issue_message,
      original_value, new_value, reason, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const tx = db.transaction(() => {
    for (const r of records) {
      stmt.run(
        r.id,
        r.academicYearId || 1,
        r.actorUsername,
        r.actorName || r.actorUsername,
        r.actorRole,
        r.entityType,
        String(r.entityId || ''),
        r.recordLabel,
        r.issueCode,
        r.issueMessage,
        String(r.originalValue ?? ''),
        String(r.newValue ?? ''),
        r.reason,
        r.createdAt || new Date().toISOString()
      );
    }
  });
  tx();
}

export function listValidationOverridesSqlite(yearId?: number | null, limit = 200) {
  const db = getDb();
  if (yearId) {
    return db
      .prepare(
        `SELECT id, academic_year_id as academicYearId, actor_username as actorUsername,
                actor_name as actorName, actor_role as actorRole, entity_type as entityType,
                entity_id as entityId, record_label as recordLabel, issue_code as issueCode,
                issue_message as issueMessage, original_value as originalValue,
                new_value as newValue, reason, created_at as createdAt
         FROM validation_override_logs
         WHERE academic_year_id = ?
         ORDER BY created_at DESC
         LIMIT ?`
      )
      .all(yearId, limit);
  }
  return db
    .prepare(
      `SELECT id, academic_year_id as academicYearId, actor_username as actorUsername,
              actor_name as actorName, actor_role as actorRole, entity_type as entityType,
              entity_id as entityId, record_label as recordLabel, issue_code as issueCode,
              issue_message as issueMessage, original_value as originalValue,
              new_value as newValue, reason, created_at as createdAt
       FROM validation_override_logs
       ORDER BY created_at DESC
       LIMIT ?`
    )
    .all(limit);
}

export function recordImportedFileHistorySqlite(record: {
  id: string;
  academicYearId: number;
  importType: 'students' | 'grades';
  fileHash: string;
  fileName: string;
  rowCount: number;
  importedCount: number;
  importedByUsername: string;
  importedByName: string;
  createdAt?: string;
}): void {
  getDb()
    .prepare(
      `INSERT OR IGNORE INTO import_file_history (
        id, academic_year_id, import_type, file_hash, file_name,
        row_count, imported_count, imported_by_username, imported_by_name, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      record.id,
      record.academicYearId || 1,
      record.importType,
      record.fileHash,
      record.fileName,
      record.rowCount,
      record.importedCount,
      record.importedByUsername,
      record.importedByName || record.importedByUsername,
      record.createdAt || new Date().toISOString()
    );
}

export function listImportedFileHistorySqlite(
  yearId?: number | null,
  importType?: 'students' | 'grades'
) {
  const db = getDb();
  const conds: string[] = [];
  const params: Array<string | number> = [];
  if (yearId) {
    conds.push('academic_year_id = ?');
    params.push(yearId);
  }
  if (importType) {
    conds.push('import_type = ?');
    params.push(importType);
  }
  const where = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : '';
  return db
    .prepare(
      `SELECT id, academic_year_id as academicYearId, import_type as importType,
              file_hash as fileHash, file_name as fileName, row_count as rowCount,
              imported_count as importedCount, imported_by_username as importedByUsername,
              imported_by_name as importedByName, created_at as createdAt
       FROM import_file_history
       ${where}
       ORDER BY created_at DESC
       LIMIT 200`
    )
    .all(...params);
}

export function listAllYearGradesSqlite(yearId: number): GradeRecord[] {
  return getDb()
    .prepare(
      `SELECT id, academic_year_id as academicYearId, student_id as studentId,
              subject_id as subjectId, exam_id as examId, score, status,
              notes, updated_by as updatedBy, updated_at as updatedAt, published_at as publishedAt
       FROM grades
       WHERE academic_year_id = ?`
    )
    .all(yearId) as GradeRecord[];
}
