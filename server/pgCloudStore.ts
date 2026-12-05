import { Pool, type PoolConfig } from 'pg';
import type Database from 'better-sqlite3';

export interface PostgresConnectionSettings {
  host?: string;
  port?: number;
  database?: string;
  user?: string;
  password?: string;
  ssl?: boolean;
  connectionString?: string;
}

function buildPgPoolConfig(cfg: PostgresConnectionSettings): PoolConfig {
  const connStr = cfg.connectionString?.trim();
  if (connStr) {
    return {
      connectionString: connStr,
      ssl: cfg.ssl !== false ? { rejectUnauthorized: false } : false,
      max: 5,
      connectionTimeoutMillis: 10_000,
    };
  }
  if (!cfg.host || !cfg.database || !cfg.user) {
    throw new Error('بيانات الاتصال بقاعدة PostgreSQL غير مكتملة (المضيف، القاعدة، المستخدم).');
  }
  return {
    host: cfg.host.trim(),
    port: Number(cfg.port) || 5432,
    database: cfg.database.trim(),
    user: cfg.user.trim(),
    password: cfg.password || '',
    ssl: cfg.ssl !== false ? { rejectUnauthorized: false } : false,
    max: 5,
    connectionTimeoutMillis: 10_000,
  };
}

export async function testPostgresConnection(cfg: PostgresConnectionSettings): Promise<{
  ok: boolean;
  version: string;
  database: string;
  serverTime: string;
  tableCount: number;
  latencyMs: number;
}> {
  const started = Date.now();
  const pool = new Pool(buildPgPoolConfig(cfg));
  try {
    const client = await pool.connect();
    try {
      const infoRes = await client.query(
        'SELECT version() AS version, current_database() AS db, NOW()::text AS server_time'
      );
      const tblRes = await client.query(
        "SELECT COUNT(*)::int AS cnt FROM information_schema.tables WHERE table_schema = 'public'"
      );
      const row = infoRes.rows[0] || {};
      return {
        ok: true,
        version: String(row.version || '').split(',')[0] || 'PostgreSQL',
        database: String(row.db || cfg.database || ''),
        serverTime: String(row.server_time || ''),
        tableCount: Number(tblRes.rows[0]?.cnt || 0),
        latencyMs: Date.now() - started,
      };
    } finally {
      client.release();
    }
  } finally {
    await pool.end().catch(() => {});
  }
}

export async function migrateSqliteToPostgres(
  sqliteDb: Database.Database,
  cfg: PostgresConnectionSettings
): Promise<{
  ok: boolean;
  migratedTables: number;
  totalRowsMigrated: number;
  counts: Record<string, number>;
}> {
  const pool = new Pool(buildPgPoolConfig(cfg));
  try {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      await client.query(`
        CREATE TABLE IF NOT EXISTS school_cloud_snapshots (
          id TEXT PRIMARY KEY,
          school_name TEXT NOT NULL,
          academic_year TEXT NOT NULL,
          total_records INTEGER NOT NULL,
          checksum TEXT NOT NULL,
          sqlite_gz_base64 TEXT NULL,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        ALTER TABLE school_cloud_snapshots ADD COLUMN IF NOT EXISTS sqlite_gz_base64 TEXT NULL;

        CREATE TABLE IF NOT EXISTS academic_years (
          id INTEGER PRIMARY KEY,
          name TEXT NOT NULL UNIQUE,
          is_current INTEGER NOT NULL DEFAULT 0,
          is_active INTEGER NOT NULL DEFAULT 1,
          grade6_max_fail_subjects INTEGER NOT NULL DEFAULT 3,
          grade6_decision_bonus INTEGER NOT NULL DEFAULT 10,
          exemption_general_min_avg DOUBLE PRECISION NOT NULL DEFAULT 75,
          exemption_min_subject DOUBLE PRECISION NOT NULL DEFAULT 75,
          exemption_individual_min DOUBLE PRECISION NOT NULL DEFAULT 90,
          attendance_lessons_per_day INTEGER NOT NULL DEFAULT 6,
          attendance_lessons_to_day INTEGER NOT NULL DEFAULT 4,
          attendance_warning1_days INTEGER NOT NULL DEFAULT 5,
          attendance_warning2_days INTEGER NOT NULL DEFAULT 10,
          attendance_warning3_days INTEGER NOT NULL DEFAULT 15,
          created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS classes (
          id INTEGER PRIMARY KEY,
          name TEXT NOT NULL UNIQUE,
          display_order INTEGER NOT NULL DEFAULT 1,
          is_ministerial INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS sections (
          id INTEGER PRIMARY KEY,
          academic_year_id INTEGER NOT NULL,
          class_id INTEGER NOT NULL,
          name TEXT NOT NULL,
          is_active INTEGER NOT NULL DEFAULT 1,
          created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS students (
          id INTEGER PRIMARY KEY,
          academic_year_id INTEGER NOT NULL,
          full_name TEXT NOT NULL,
          inquiry_code TEXT NOT NULL,
          class_id INTEGER NOT NULL,
          section_id INTEGER NOT NULL,
          is_active INTEGER NOT NULL DEFAULT 1,
          notes TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS subjects (
          id INTEGER PRIMARY KEY,
          academic_year_id INTEGER NOT NULL,
          name TEXT NOT NULL,
          max_score DOUBLE PRECISION NOT NULL DEFAULT 100,
          display_order INTEGER NOT NULL DEFAULT 1,
          class_id INTEGER NULL,
          section_id INTEGER NULL,
          is_active INTEGER NOT NULL DEFAULT 1
        );

        CREATE TABLE IF NOT EXISTS exams (
          id INTEGER PRIMARY KEY,
          academic_year_id INTEGER NOT NULL,
          name TEXT NOT NULL,
          display_order INTEGER NOT NULL DEFAULT 1,
          is_active INTEGER NOT NULL DEFAULT 1,
          academic_year TEXT NOT NULL,
          created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS grades (
          id INTEGER PRIMARY KEY,
          academic_year_id INTEGER NOT NULL,
          student_id INTEGER NOT NULL,
          subject_id INTEGER NOT NULL,
          exam_id INTEGER NOT NULL,
          score DOUBLE PRECISION NULL,
          status TEXT NOT NULL,
          notes TEXT NOT NULL DEFAULT '',
          updated_by TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          published_at TEXT NULL
        );

        CREATE TABLE IF NOT EXISTS student_attendance (
          id INTEGER PRIMARY KEY,
          academic_year_id INTEGER NOT NULL,
          student_id INTEGER NOT NULL,
          attendance_date TEXT NOT NULL,
          lesson_number INTEGER NOT NULL,
          status TEXT NOT NULL,
          reason TEXT NOT NULL DEFAULT '',
          notes TEXT NOT NULL DEFAULT '',
          publish_status TEXT NOT NULL DEFAULT 'draft',
          updated_by TEXT NOT NULL DEFAULT '',
          updated_at TEXT NOT NULL,
          published_at TEXT NULL
        );

        CREATE TABLE IF NOT EXISTS student_attendance_direct (
          id INTEGER PRIMARY KEY,
          academic_year_id INTEGER NOT NULL,
          student_id INTEGER NOT NULL,
          full_absent_days INTEGER NOT NULL DEFAULT 0,
          absent_lessons INTEGER NOT NULL DEFAULT 0,
          leave_days INTEGER NOT NULL DEFAULT 0,
          notes TEXT NOT NULL DEFAULT '',
          publish_status TEXT NOT NULL DEFAULT 'draft',
          updated_by TEXT NOT NULL DEFAULT '',
          updated_at TEXT NOT NULL,
          published_at TEXT NULL
        );

        CREATE TABLE IF NOT EXISTS settings (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS announcements (
          id INTEGER PRIMARY KEY,
          title TEXT NOT NULL,
          custom_title TEXT NULL,
          body TEXT NOT NULL DEFAULT '',
          publish_date TEXT NOT NULL,
          status TEXT NOT NULL,
          category TEXT NULL,
          attachments_json TEXT NULL,
          voice_note_json TEXT NULL,
          author_role TEXT NULL,
          author_username TEXT NULL,
          author_full_name TEXT NULL,
          author_signature TEXT NULL,
          audience_mode TEXT NULL,
          audience_targets_json TEXT NULL,
          audience_target_keys_json TEXT NULL,
          audience_summary TEXT NULL,
          created_by TEXT NOT NULL,
          created_at TEXT NOT NULL,
          updated_at TEXT NULL
        );

        CREATE TABLE IF NOT EXISTS admins (
          id INTEGER PRIMARY KEY,
          username TEXT NOT NULL UNIQUE,
          full_name TEXT NOT NULL,
          role TEXT NOT NULL,
          password_hash TEXT NOT NULL,
          password_salt TEXT NOT NULL,
          is_active INTEGER NOT NULL DEFAULT 1,
          google_email TEXT NULL,
          permissions_json TEXT NOT NULL DEFAULT '{}',
          created_at TEXT NOT NULL,
          last_login_at TEXT NULL
        );
      `);

      const tablesToSync: Array<{ name: string; pk: string }> = [
        { name: 'academic_years', pk: 'id' },
        { name: 'classes', pk: 'id' },
        { name: 'sections', pk: 'id' },
        { name: 'students', pk: 'id' },
        { name: 'subjects', pk: 'id' },
        { name: 'exams', pk: 'id' },
        { name: 'grades', pk: 'id' },
        { name: 'student_attendance', pk: 'id' },
        { name: 'student_attendance_direct', pk: 'id' },
        { name: 'settings', pk: 'key' },
        { name: 'announcements', pk: 'id' },
        { name: 'admins', pk: 'id' },
      ];

      const counts: Record<string, number> = {};
      let totalRowsMigrated = 0;

      for (const tbl of tablesToSync) {
        const rows = sqliteDb.prepare(`SELECT * FROM ${tbl.name}`).all() as Array<
          Record<string, unknown>
        >;
        counts[tbl.name] = rows.length;
        if (rows.length === 0) continue;

        const cols = Object.keys(rows[0]);
        const colList = cols.map((c) => `"${c}"`).join(', ');
        const placeholders = cols.map((_, idx) => `$${idx + 1}`).join(', ');
        const updateSet = cols
          .filter((c) => c !== tbl.pk)
          .map((c) => `"${c}" = EXCLUDED."${c}"`)
          .join(', ');

        const sql = `
          INSERT INTO "${tbl.name}" (${colList})
          VALUES (${placeholders})
          ON CONFLICT ("${tbl.pk}") DO UPDATE SET ${updateSet}
        `;

        for (const row of rows) {
          const vals = cols.map((c) => row[c] ?? null);
          await client.query(sql, vals);
          totalRowsMigrated++;
        }
      }

      await client.query('COMMIT');
      return {
        ok: true,
        migratedTables: tablesToSync.length,
        totalRowsMigrated,
        counts,
      };
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  } finally {
    await pool.end().catch(() => {});
  }
}

export async function mirrorCompactSqliteSnapshotToPostgres(params: {
  cfg: PostgresConnectionSettings;
  schoolName: string;
  academicYear: string;
  totalRecords: number;
  checksum: string;
  sqliteGzBase64: string;
}): Promise<{ ok: boolean; checksum: string }> {
  const pool = new Pool(buildPgPoolConfig(params.cfg));
  try {
    const client = await pool.connect();
    try {
      await client.query(`
        CREATE TABLE IF NOT EXISTS school_cloud_snapshots (
          id TEXT PRIMARY KEY,
          school_name TEXT NOT NULL,
          academic_year TEXT NOT NULL,
          total_records INTEGER NOT NULL,
          checksum TEXT NOT NULL,
          sqlite_gz_base64 TEXT NULL,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        ALTER TABLE school_cloud_snapshots ADD COLUMN IF NOT EXISTS sqlite_gz_base64 TEXT NULL;
      `);
      await client.query(
        `
          INSERT INTO school_cloud_snapshots
            (id, school_name, academic_year, total_records, checksum, sqlite_gz_base64, updated_at)
          VALUES ('latest', $1, $2, $3, $4, $5, NOW())
          ON CONFLICT (id) DO UPDATE SET
            school_name = EXCLUDED.school_name,
            academic_year = EXCLUDED.academic_year,
            total_records = EXCLUDED.total_records,
            checksum = EXCLUDED.checksum,
            sqlite_gz_base64 = EXCLUDED.sqlite_gz_base64,
            updated_at = NOW()
        `,
        [
          params.schoolName,
          params.academicYear,
          params.totalRecords,
          params.checksum,
          params.sqliteGzBase64,
        ]
      );
      return { ok: true, checksum: params.checksum };
    } finally {
      client.release();
    }
  } finally {
    await pool.end().catch(() => {});
  }
}

export async function fetchLatestSqliteSnapshotFromPostgres(
  cfg: PostgresConnectionSettings
): Promise<{
  checksum: string;
  totalRecords: number;
  sqliteGzBase64: string;
  updatedAt: string;
} | null> {
  const pool = new Pool(buildPgPoolConfig(cfg));
  try {
    const client = await pool.connect();
    try {
      const tblCheck = await client.query(
        "SELECT to_regclass('public.school_cloud_snapshots') AS tbl"
      );
      if (!tblCheck.rows[0]?.tbl) return null;
      const res = await client.query(
        "SELECT checksum, total_records, sqlite_gz_base64, updated_at::text FROM school_cloud_snapshots WHERE id = 'latest' LIMIT 1"
      );
      const row = res.rows[0] as
        | {
            checksum?: string;
            total_records?: number;
            sqlite_gz_base64?: string | null;
            updated_at?: string;
          }
        | undefined;
      if (!row?.sqlite_gz_base64) return null;
      return {
        checksum: String(row.checksum || ''),
        totalRecords: Number(row.total_records || 0),
        sqliteGzBase64: String(row.sqlite_gz_base64),
        updatedAt: String(row.updated_at || ''),
      };
    } finally {
      client.release();
    }
  } finally {
    await pool.end().catch(() => {});
  }
}
