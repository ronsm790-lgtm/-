import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import Database from 'better-sqlite3';
import {
  closeDbHandle,
  createBackupSnapshot,
  createCleanCompactedSnapshotBuffer,
  getBackupsDir,
  getCurrentAcademicYear,
  getDb,
  getDbPath,
  getSettings,
  getSystemSetting,
  isFreshBaselineDatabase,
  recordAuditLog,
  refreshDatabaseGuardState,
  setCriticalMutationHook,
  setSystemSetting,
} from './db.ts';
import {
  downloadCloudBackupFromFirestore,
  extractFirebaseUidFromIdToken,
  getCloudSchoolMetaFromFirestore,
  listCloudBackupsFromFirestore,
  uploadCloudSnapshotToFirestore,
  type CloudSchoolMetaRecord,
  type FirestoreBackupListItem,
} from './firestoreVault.ts';
import {
  DEFAULT_DRIVE_BACKUP_FOLDER,
  refreshGoogleDriveTokenFromVault,
  SCHOOL_PORTAL_VERSION,
  uploadVerifiedFileToGoogleDrive,
} from './googleDriveBackup.ts';
import {
  dispatchAdminAlert,
  listIntegrationServices,
  uploadBackupToConfiguredS3,
} from './integrations.ts';
import {
  fetchLatestSqliteSnapshotFromPostgres,
  mirrorCompactSqliteSnapshotToPostgres,
} from './pgCloudStore.ts';
import {
  decryptBackupBuffer,
  encryptBackupBuffer,
  getEncryptedSecret,
} from './secretVault.ts';

export type BackupDestinationId = 'local_disk' | 'google_drive' | 's3_storage' | 'firestore';

export interface BackupPolicy {
  enabled: boolean;
  intervalMinutes: number;
  retentionCount: number;
  autoCloudSync: boolean;
  destinations: BackupDestinationId[];
  primaryCloudDestination: 'google_drive' | 's3_storage' | 'firestore';
  secondaryCloudDestination: 's3_storage' | 'firestore' | 'none';
  createCheckpointsBeforeCriticalOps: boolean;
  checkpointOnMutations: boolean;
  checkpointMutationThreshold: number;
  alertOnFailure: boolean;
  driveFolderName: string;
  lastSuccessfulBackupAt: string | null;
  nextScheduledBackupAt: string | null;
}

export interface DestinationUploadOutcome {
  target: BackupDestinationId;
  ok: boolean;
  detail: string;
  error?: string;
}

export interface BackupRecordView {
  backupId: string;
  filename: string;
  source: string;
  sizeBytes: number;
  recordCount: number;
  counts: Record<string, number>;
  sha256Checksum: string;
  integrityStatus: 'verified' | 'corrupted' | 'pending' | 'failed';
  cloudTargets: string[];
  errorMessage: string;
  createdBy: string;
  createdAt: string;
  fileExists: boolean;
  destinationResults?: DestinationUploadOutcome[];
}

export interface RecoveryHistoryEntry {
  id: number;
  backupId: string;
  filename: string;
  source: string;
  preRestoreSnapshot: string;
  outcome: 'restored' | 'rejected' | 'failed';
  recordCount: number;
  sha256Checksum: string;
  notes: string;
  actorUsername: string;
  createdAt: string;
}

const REQUIRED_SCHEMA_TABLES = [
  'academic_years',
  'classes',
  'sections',
  'students',
  'subjects',
  'exams',
  'grades',
  'admins',
  'settings',
];

const CORE_COUNT_TABLES = [
  'academic_years',
  'classes',
  'sections',
  'students',
  'subjects',
  'exams',
  'grades',
  'student_attendance',
  'student_attendance_direct',
  'admins',
  'announcements',
];

export function collectCountsFromSqlite(db: Database.Database): {
  recordCount: number;
  counts: Record<string, number>;
} {
  const counts: Record<string, number> = {};
  let recordCount = 0;
  for (const tbl of CORE_COUNT_TABLES) {
    try {
      const row = db.prepare(`SELECT COUNT(*) as c FROM ${tbl}`).get() as { c: number } | undefined;
      const c = Number(row?.c || 0);
      counts[tbl] = c;
      recordCount += c;
    } catch {
      counts[tbl] = 0;
    }
  }
  return { recordCount, counts };
}

export function verifySqliteFileIntegrity(filePath: string): {
  valid: boolean;
  integrityCheck: string;
  sha256Checksum: string;
  sizeBytes: number;
  recordCount: number;
  counts: Record<string, number>;
  error?: string;
} {
  if (!fs.existsSync(filePath)) {
    return {
      valid: false,
      integrityCheck: 'missing',
      sha256Checksum: '',
      sizeBytes: 0,
      recordCount: 0,
      counts: {},
      error: 'ملف النسخة الاحتياطية غير موجود.',
    };
  }
  const buf = fs.readFileSync(filePath);
  const sha256Checksum = crypto.createHash('sha256').update(buf).digest('hex');
  const sizeBytes = buf.length;
  if (!buf.subarray(0, 16).toString('utf8').startsWith('SQLite format 3')) {
    return {
      valid: false,
      integrityCheck: 'invalid_header',
      sha256Checksum,
      sizeBytes,
      recordCount: 0,
      counts: {},
      error: 'الملف لا يطابق ترويسة SQLite format 3.',
    };
  }

  let roDb: Database.Database | null = null;
  try {
    roDb = new Database(filePath, { readonly: true });
    const row = roDb.prepare('PRAGMA integrity_check(1)').get() as
      | { integrity_check?: string }
      | undefined;
    const integrityCheck = String(row?.integrity_check || 'unknown');
    if (integrityCheck.toLowerCase() !== 'ok') {
      return {
        valid: false,
        integrityCheck,
        sha256Checksum,
        sizeBytes,
        recordCount: 0,
        counts: {},
        error: `فشل فحص سلامة القاعدة: ${integrityCheck}`,
      };
    }
    const { recordCount, counts } = collectCountsFromSqlite(roDb);
    const tablesRows = roDb
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
      .all() as Array<{ name: string }>;
    const existingTables = new Set(tablesRows.map((t) => String(t.name)));
    const missingTables = REQUIRED_SCHEMA_TABLES.filter((t) => !existingTables.has(t));
    if (missingTables.length > 0) {
      return {
        valid: false,
        integrityCheck: 'incompatible_schema',
        sha256Checksum,
        sizeBytes,
        recordCount,
        counts,
        error: `ملف قاعدة البيانات لا يحتوي على الجداول الأساسية المطلوبة (${missingTables.join(', ')}).`,
      };
    }

    return {
      valid: true,
      integrityCheck,
      sha256Checksum,
      sizeBytes,
      recordCount,
      counts,
    };
  } catch (err: any) {
    return {
      valid: false,
      integrityCheck: 'error',
      sha256Checksum,
      sizeBytes,
      recordCount: 0,
      counts: {},
      error: String(err?.message || 'تعذر قراءة ملف النسخة الاحتياطية.'),
    };
  } finally {
    try {
      roDb?.close();
    } catch {
      // ignore
    }
  }
}

export function computeNextScheduledBackupAt(
  enabled: boolean,
  intervalMinutes: number,
  referenceIso?: string | null
): string | null {
  if (!enabled) return null;
  const baseMs = referenceIso ? Date.parse(referenceIso.includes('T') ? referenceIso : `${referenceIso.replace(' ', 'T')}Z`) : Date.now();
  const safeBase = Number.isFinite(baseMs) ? baseMs : Date.now();
  return new Date(safeBase + intervalMinutes * 60 * 1000).toISOString();
}

export function normalizeBackupPolicy(parsed: Partial<BackupPolicy> = {}): BackupPolicy {
  const intervalMinutes = Math.max(15, Math.min(10080, Math.round(Number(parsed.intervalMinutes || 360))));
  const retentionCount = Math.max(3, Math.min(200, Math.round(Number(parsed.retentionCount || 20))));
  const validDestSet = new Set<BackupDestinationId>(['local_disk', 'google_drive', 's3_storage', 'firestore']);
  const destinations: BackupDestinationId[] = Array.isArray(parsed.destinations)
    ? Array.from(new Set(parsed.destinations.filter((d): d is BackupDestinationId => validDestSet.has(d))))
    : ['local_disk', 'google_drive', 'firestore'];
  if (!destinations.includes('local_disk')) destinations.unshift('local_disk');

  const enabled = parsed.enabled !== false;
  return {
    enabled,
    intervalMinutes,
    retentionCount,
    autoCloudSync: parsed.autoCloudSync !== false,
    destinations,
    primaryCloudDestination:
      parsed.primaryCloudDestination === 's3_storage' || parsed.primaryCloudDestination === 'firestore'
        ? parsed.primaryCloudDestination
        : 'google_drive',
    secondaryCloudDestination:
      parsed.secondaryCloudDestination === 'firestore' || parsed.secondaryCloudDestination === 'none'
        ? parsed.secondaryCloudDestination
        : 's3_storage',
    createCheckpointsBeforeCriticalOps: parsed.createCheckpointsBeforeCriticalOps !== false,
    checkpointOnMutations: parsed.checkpointOnMutations !== false,
    checkpointMutationThreshold: Math.max(
      3,
      Math.min(100, Math.round(Number(parsed.checkpointMutationThreshold || 12)))
    ),
    alertOnFailure: parsed.alertOnFailure !== false,
    driveFolderName: String(parsed.driveFolderName || DEFAULT_DRIVE_BACKUP_FOLDER).trim() || DEFAULT_DRIVE_BACKUP_FOLDER,
    lastSuccessfulBackupAt: parsed.lastSuccessfulBackupAt || null,
    nextScheduledBackupAt: parsed.nextScheduledBackupAt || null,
  };
}

let policyUpdateHook: ((policy: BackupPolicy) => void) | null = null;
export function setBackupPolicyUpdateHook(fn: (policy: BackupPolicy) => void): void {
  policyUpdateHook = fn;
}

export function getBackupPolicy(): BackupPolicy {
  const db = getDb();
  const row = db.prepare("SELECT value FROM settings WHERE key = 'backup_policy_json'").get() as
    | { value?: string }
    | undefined;
  let base = normalizeBackupPolicy({});
  if (row?.value) {
    try {
      base = normalizeBackupPolicy(JSON.parse(row.value) as Partial<BackupPolicy>);
    } catch {
      base = normalizeBackupPolicy({});
    }
  }
  const latestOk = db
    .prepare("SELECT created_at FROM backup_records WHERE integrity_status = 'verified' ORDER BY id DESC LIMIT 1")
    .get() as { created_at?: string } | undefined;
  const lastAt = latestOk?.created_at || base.lastSuccessfulBackupAt;
  return {
    ...base,
    lastSuccessfulBackupAt: lastAt || null,
    nextScheduledBackupAt: computeNextScheduledBackupAt(base.enabled, base.intervalMinutes, lastAt),
  };
}

export function saveBackupPolicy(input: Partial<BackupPolicy>, actorUsername: string): BackupPolicy {
  const current = getBackupPolicy();
  const next = normalizeBackupPolicy({ ...current, ...input });
  getDb()
    .prepare(
      "INSERT INTO settings (key, value, updated_at) VALUES ('backup_policy_json', ?, datetime('now')) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')"
    )
    .run(JSON.stringify(next));
  recordAuditLog(
    actorUsername,
    'UPDATE_BACKUP_POLICY',
    'backup_policy',
    'default',
    `تحديث سياسة النسخ الاحتياطي (كل ${next.intervalMinutes} دقيقة، الاحتفاظ بـ ${next.retentionCount} نسخة، الوجهات: ${next.destinations.join(', ')})`
  );
  const refreshed = getBackupPolicy();
  policyUpdateHook?.(refreshed);
  return refreshed;
}

export function listVerifiedBackups(): BackupRecordView[] {
  const dir = getBackupsDir();
  const db = getDb();
  const dbRows = db
    .prepare('SELECT * FROM backup_records ORDER BY id DESC LIMIT 100')
    .all() as Array<Record<string, unknown>>;
  const byFilename = new Map<string, Record<string, unknown>>(
    dbRows.map((r) => [String(r.filename), r])
  );

  const diskFiles = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.db'))
    .map((filename) => {
      const fullPath = path.join(dir, filename);
      const stat = fs.statSync(fullPath);
      return { filename, sizeBytes: stat.size, mtime: stat.mtime.toISOString(), fullPath };
    })
    .sort((a, b) => b.mtime.localeCompare(a.mtime));

  const seen = new Set<string>();
  const results: BackupRecordView[] = [];

  for (const f of diskFiles) {
    seen.add(f.filename);
    const meta = byFilename.get(f.filename);
    if (meta) {
      let counts: Record<string, number> = {};
      let cloudTargets: string[] = [];
      try {
        counts = JSON.parse(String(meta.counts_json || '{}'));
      } catch {
        counts = {};
      }
      try {
        cloudTargets = JSON.parse(String(meta.cloud_targets_json || '[]'));
      } catch {
        cloudTargets = [];
      }
      results.push({
        backupId: String(meta.backup_id),
        filename: f.filename,
        source: String(meta.source || 'manual'),
        sizeBytes: f.sizeBytes,
        recordCount: Number(meta.record_count || 0),
        counts,
        sha256Checksum: String(meta.sha256_checksum || ''),
        integrityStatus: (meta.integrity_status as BackupRecordView['integrityStatus']) || 'verified',
        cloudTargets,
        errorMessage: String(meta.error_message || ''),
        createdBy: String(meta.created_by || 'system'),
        createdAt: String(meta.created_at || f.mtime),
        fileExists: true,
      });
    } else {
      // Backfill integrity verification for legacy snapshot files once
      const check = verifySqliteFileIntegrity(f.fullPath);
      const backupId = `bk_${crypto.createHash('md5').update(f.filename).digest('hex').slice(0, 12)}`;
      const source = f.filename.startsWith('auto-backup-')
        ? 'auto_scheduled'
        : f.filename.startsWith('pre-')
          ? 'pre_operation'
          : 'manual';
      db.prepare(`
        INSERT OR IGNORE INTO backup_records
          (backup_id, filename, source, size_bytes, record_count, counts_json, sha256_checksum, integrity_status, cloud_targets_json, error_message, created_by, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'system', ?)
      `).run(
        backupId,
        f.filename,
        source,
        check.sizeBytes,
        check.recordCount,
        JSON.stringify(check.counts),
        check.sha256Checksum,
        check.valid ? 'verified' : 'corrupted',
        JSON.stringify(['local_disk']),
        check.error || '',
        f.mtime
      );
      results.push({
        backupId,
        filename: f.filename,
        source,
        sizeBytes: check.sizeBytes,
        recordCount: check.recordCount,
        counts: check.counts,
        sha256Checksum: check.sha256Checksum,
        integrityStatus: check.valid ? 'verified' : 'corrupted',
        cloudTargets: ['local_disk'],
        errorMessage: check.error || '',
        createdBy: 'system',
        createdAt: f.mtime,
        fileExists: true,
      });
    }
  }

  // Also include failed/cloud-only records from DB
  for (const r of dbRows) {
    const fn = String(r.filename);
    if (seen.has(fn)) continue;
    let counts: Record<string, number> = {};
    let cloudTargets: string[] = [];
    try {
      counts = JSON.parse(String(r.counts_json || '{}'));
    } catch {
      counts = {};
    }
    try {
      cloudTargets = JSON.parse(String(r.cloud_targets_json || '[]'));
    } catch {
      cloudTargets = [];
    }
    results.push({
      backupId: String(r.backup_id),
      filename: fn,
      source: String(r.source || 'manual'),
      sizeBytes: Number(r.size_bytes || 0),
      recordCount: Number(r.record_count || 0),
      counts,
      sha256Checksum: String(r.sha256_checksum || ''),
      integrityStatus: (r.integrity_status as BackupRecordView['integrityStatus']) || 'failed',
      cloudTargets,
      errorMessage: String(r.error_message || ''),
      createdBy: String(r.created_by || 'system'),
      createdAt: String(r.created_at),
      fileExists: false,
    });
  }

  return results;
}

export async function createVerifiedBackup(params: {
  source: 'manual' | 'auto_scheduled' | 'pre_operation' | 'pre_restore' | 'pre_migration';
  actorUsername: string;
  firebaseIdToken?: string;
  firebaseUid?: string;
  googleAccessToken?: string;
  syncCloud?: boolean;
  destinations?: BackupDestinationId[];
}): Promise<BackupRecordView> {
  const prefixMap: Record<typeof params.source, string> = {
    manual: 'school-backup',
    auto_scheduled: 'auto-backup',
    pre_operation: 'pre-op-backup',
    pre_restore: 'pre-restore-backup',
    pre_migration: 'pre-migration-backup',
  };
  const backupId = `bk_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const db = getDb();

  try {
    const snap = createBackupSnapshot(prefixMap[params.source]);
    const fullPath = path.join(getBackupsDir(), snap.filename);
    const check = verifySqliteFileIntegrity(fullPath);

    if (!check.valid) {
      db.prepare(`
        INSERT INTO backup_records
          (backup_id, filename, source, size_bytes, record_count, counts_json, sha256_checksum, integrity_status, cloud_targets_json, error_message, created_by)
        VALUES (?, ?, ?, ?, 0, '{}', ?, 'corrupted', '[]', ?, ?)
      `).run(
        backupId,
        snap.filename,
        params.source,
        check.sizeBytes,
        check.sha256Checksum,
        check.error || 'فشل التحقق من سلامة النسخة الاحتياطية.',
        params.actorUsername
      );
      await dispatchAdminAlert(
        'فشل التحقق من سلامة النسخة الاحتياطية',
        `فشل التحقق من النسخة (${snap.filename}): ${check.error || 'ملف غير صالح'}`
      );
      throw new Error(check.error || 'فشل التحقق من سلامة النسخة الاحتياطية بعد إنشائها.');
    }

    const cloudTargets: string[] = ['local_disk'];
    const destinationResults: DestinationUploadOutcome[] = [
      { target: 'local_disk', ok: true, detail: snap.filename },
    ];
    const destErrors: string[] = [];

    const policy = getBackupPolicy();
    const activeDestinations = new Set<BackupDestinationId>(
      params.destinations && params.destinations.length > 0 ? params.destinations : policy.destinations
    );

    if (params.syncCloud !== false && policy.autoCloudSync) {
      const svcs = listIntegrationServices();

      // 1. Google Drive destination (using passed browser OAuth token or optional server refresh token)
      if (activeDestinations.has('google_drive')) {
        let driveToken = params.googleAccessToken?.trim() || '';
        if (!driveToken) {
          try {
            const refreshed = await refreshGoogleDriveTokenFromVault();
            if (refreshed?.accessToken) driveToken = refreshed.accessToken;
          } catch (refreshErr: any) {
            destErrors.push(`Google Drive: ${refreshErr?.message || 'فشل تجديد الرمز'}`);
          }
        }
        if (driveToken) {
          try {
            const driveRes = await uploadVerifiedFileToGoogleDrive({
              accessToken: driveToken,
              folderName: policy.driveFolderName,
              localFilePath: fullPath,
              backupId,
              source: params.source,
              schoolName: getSettings().schoolName,
              sha256Checksum: check.sha256Checksum,
              recordCount: check.recordCount,
              studentCount: Number(check.counts.students || 0),
              gradeCount: Number(check.counts.grades || 0),
            });
            cloudTargets.push('google_drive');
            destinationResults.push({
              target: 'google_drive',
              ok: true,
              detail: `${driveRes.folder.name}/${driveRes.remoteFile.name}`,
            });
            db.prepare(`
              UPDATE integration_configs
              SET enabled = 1, status = 'connected', last_success_at = datetime('now'), last_error = ''
              WHERE service_id = 'google_drive'
            `).run();
          } catch (driveErr: any) {
            const msg = String(driveErr?.message || 'فشل الرفع إلى Google Drive');
            destErrors.push(`Google Drive: ${msg}`);
            destinationResults.push({ target: 'google_drive', ok: false, detail: '', error: msg });
            db.prepare("UPDATE integration_configs SET last_error = ? WHERE service_id = 'google_drive'").run(
              msg.slice(0, 350)
            );
          }
        } else {
          const driveSvc = svcs.find((s) => s.serviceId === 'google_drive');
          if (driveSvc?.enabled) {
            destinationResults.push({
              target: 'google_drive',
              ok: false,
              detail: '',
              error: 'بانتظار تفويض Google Drive من المتصفح أو Refresh Token للخادم',
            });
          }
        }
      }

      // 2. Secondary Object Storage (S3 / R2 / GCS / B2) — runs independently even if Google Drive failed!
      const s3 = svcs.find((s) => s.serviceId === 's3_storage' && s.enabled);
      if (activeDestinations.has('s3_storage') && s3) {
        try {
          const buf = fs.readFileSync(fullPath);
          const s3Res = await uploadBackupToConfiguredS3(snap.filename, buf);
          cloudTargets.push('s3_storage');
          destinationResults.push({
            target: 's3_storage',
            ok: true,
            detail: `${s3Res.bucket}/${s3Res.key}`,
          });
          try {
            db.prepare(`
              INSERT INTO cloud_backup_objects
                (backup_id, provider, remote_id, remote_name, folder_name, sha256_checksum, md5_checksum, size_bytes, record_count, verified)
              VALUES (?, 's3_storage', ?, ?, ?, ?, ?, ?, ?, 1)
              ON CONFLICT(provider, remote_id) DO UPDATE SET verified = 1, size_bytes = excluded.size_bytes
            `).run(
              backupId,
              s3Res.key,
              snap.filename,
              s3Res.bucket,
              check.sha256Checksum,
              s3Res.etag,
              check.sizeBytes,
              check.recordCount
            );
          } catch {
            // non-fatal
          }
        } catch (s3Err: any) {
          const msg = String(s3Err?.message || 'فشل الرفع إلى التخزين السحابي S3/R2');
          destErrors.push(`S3/R2: ${msg}`);
          destinationResults.push({ target: 's3_storage', ok: false, detail: '', error: msg });
        }
      }

      // 3. Firestore cloud snapshot — runs independently!
      const fsSvc = svcs.find((s) => s.serviceId === 'firestore' && s.enabled);
      const saJson = getEncryptedSecret('firestore', 'serviceAccountJson') || undefined;
      if (activeDestinations.has('firestore') && fsSvc && (saJson || params.firebaseIdToken)) {
        try {
          const compactBuf = createCleanCompactedSnapshotBuffer();
          const compactSha = crypto.createHash('sha256').update(compactBuf).digest('hex');
          const gzBase64 = zlib.gzipSync(compactBuf, { level: 9 }).toString('base64');
          const resolvedUid =
            params.firebaseUid ||
            extractFirebaseUidFromIdToken(params.firebaseIdToken) ||
            'server-service-account';
          if (gzBase64.length <= 780_000) {
            const fsRes = await uploadCloudSnapshotToFirestore({
              backupId,
              filename: snap.filename,
              checksum: compactSha,
              recordCount: check.recordCount,
              sizeBytes: compactBuf.length,
              academicYear: getCurrentAcademicYear().name,
              encryptedPayloadBase64: gzBase64,
              authorUid: resolvedUid,
              firebaseIdToken: params.firebaseIdToken,
              serviceAccountJson: saJson,
              databaseId: String(fsSvc.config.databaseId || ''),
            });
            setSystemSetting('last_cloud_synced_checksum', compactSha, db);
            setSystemSetting('last_cloud_synced_at', new Date().toISOString(), db);
            db.prepare(
              "UPDATE integration_configs SET enabled = 1, status = 'connected', last_success_at = datetime('now'), last_error = '' WHERE service_id = 'firestore'"
            ).run();
            cloudTargets.push('firestore');
            destinationResults.push({
              target: 'firestore',
              ok: true,
              detail: fsRes.documentPath,
            });
          } else {
            destinationResults.push({
              target: 'firestore',
              ok: false,
              detail: '',
              error: 'حجم اللقطة يتجاوز حد وثيقة Firestore (1MB)',
            });
          }
        } catch (fsErr: any) {
          const msg = String(fsErr?.message || 'فشل المزامنة مع Firestore');
          destErrors.push(`Firestore: ${msg}`);
          destinationResults.push({ target: 'firestore', ok: false, detail: '', error: msg });
        }
      }
    }

    db.prepare(`
      INSERT INTO backup_records
        (backup_id, filename, source, size_bytes, record_count, counts_json, sha256_checksum, integrity_status, cloud_targets_json, error_message, created_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'verified', ?, ?, ?)
    `).run(
      backupId,
      snap.filename,
      params.source,
      check.sizeBytes,
      check.recordCount,
      JSON.stringify(check.counts),
      check.sha256Checksum,
      JSON.stringify(cloudTargets),
      destErrors.join(' | ').slice(0, 400),
      params.actorUsername
    );

    // Mark journal entries as checkpointed
    try {
      db.prepare('UPDATE mutation_journal SET checkpoint_backup_id = ? WHERE checkpoint_backup_id IS NULL').run(
        backupId
      );
    } catch {
      // ignore
    }

    if (destErrors.length > 0 && policy.alertOnFailure) {
      void dispatchAdminAlert('تنبيه جزئي في النسخ السحابي', destErrors.join(' | '));
    }

    // Enforce retention policy for auto backups
    if (params.source === 'auto_scheduled') {
      const autoFiles = fs
        .readdirSync(getBackupsDir())
        .filter((f) => f.startsWith('auto-backup-') && f.endsWith('.db'))
        .map((f) => ({ name: f, mtime: fs.statSync(path.join(getBackupsDir(), f)).mtimeMs }))
        .sort((a, b) => b.mtime - a.mtime);
      for (const stale of autoFiles.slice(policy.retentionCount)) {
        try {
          fs.unlinkSync(path.join(getBackupsDir(), stale.name));
        } catch {
          // ignore
        }
      }
    }

    const savedRecord = listVerifiedBackups().find((b) => b.backupId === backupId)!;
    return { ...savedRecord, destinationResults };
  } catch (err: any) {
    const msg = String(err?.message || 'فشل إنشاء النسخة الاحتياطية.');
    try {
      db.prepare(`
        INSERT OR IGNORE INTO backup_records
          (backup_id, filename, source, size_bytes, record_count, counts_json, sha256_checksum, integrity_status, cloud_targets_json, error_message, created_by)
        VALUES (?, ?, ?, 0, 0, '{}', '', 'failed', '[]', ?, ?)
      `).run(backupId, `${prefixMap[params.source]}-failed.db`, params.source, msg.slice(0, 400), params.actorUsername);
      if (getBackupPolicy().alertOnFailure) {
        await dispatchAdminAlert('فشل النسخ الاحتياطي', msg);
      }
    } catch {
      // ignore
    }
    throw err;
  }
}

export async function syncExistingBackupToCloud(params: {
  filename: string;
  target: 's3_storage' | 'firestore' | 'google_drive';
  actorUsername: string;
  firebaseIdToken?: string;
  firebaseUid?: string;
  googleAccessToken?: string;
}): Promise<{ ok: boolean; target: string; detail: string }> {
  const safeName = path.basename(params.filename);
  const fullPath = path.join(getBackupsDir(), safeName);
  const check = verifySqliteFileIntegrity(fullPath);
  if (!check.valid) {
    throw new Error(check.error || 'النسخة الاحتياطية غير صالحة أو تالفة.');
  }

  const db = getDb();
  const row = db
    .prepare('SELECT backup_id, source, cloud_targets_json FROM backup_records WHERE filename = ?')
    .get(safeName) as { backup_id?: string; source?: string; cloud_targets_json?: string } | undefined;
  const backupId =
    row?.backup_id || `bk_${crypto.createHash('md5').update(safeName).digest('hex').slice(0, 12)}`;

  let detail = '';
  if (params.target === 'google_drive') {
    let driveToken = params.googleAccessToken?.trim() || '';
    if (!driveToken) {
      const refreshed = await refreshGoogleDriveTokenFromVault();
      if (refreshed?.accessToken) driveToken = refreshed.accessToken;
    }
    if (!driveToken) {
      throw new Error('يرجى ربط حساب Google Drive أولاً لمنح صلاحية الرفع.');
    }
    const driveRes = await uploadVerifiedFileToGoogleDrive({
      accessToken: driveToken,
      folderName: getBackupPolicy().driveFolderName,
      localFilePath: fullPath,
      backupId,
      source: row?.source || 'manual',
      schoolName: getSettings().schoolName,
      sha256Checksum: check.sha256Checksum,
      recordCount: check.recordCount,
      studentCount: Number(check.counts.students || 0),
      gradeCount: Number(check.counts.grades || 0),
    });
    detail = `${driveRes.folder.name}/${driveRes.remoteFile.name}`;
  } else if (params.target === 's3_storage') {
    const res = await uploadBackupToConfiguredS3(safeName, fs.readFileSync(fullPath));
    detail = `${res.bucket}/${res.key}`;
  } else {
    const fsSvc = listIntegrationServices().find((s) => s.serviceId === 'firestore');
    const saJson = getEncryptedSecret('firestore', 'serviceAccountJson') || undefined;
    const gzBase64 = zlib.gzipSync(fs.readFileSync(fullPath), { level: 9 }).toString('base64');
    const resolvedUid =
      params.firebaseUid ||
      extractFirebaseUidFromIdToken(params.firebaseIdToken) ||
      'server-service-account';
    const res = await uploadCloudSnapshotToFirestore({
      backupId,
      filename: safeName,
      checksum: check.sha256Checksum,
      recordCount: check.recordCount,
      sizeBytes: check.sizeBytes,
      academicYear: getCurrentAcademicYear().name,
      encryptedPayloadBase64: gzBase64,
      authorUid: resolvedUid,
      firebaseIdToken: params.firebaseIdToken,
      serviceAccountJson: saJson,
      databaseId: String(fsSvc?.config.databaseId || ''),
    });
    setSystemSetting('last_cloud_synced_checksum', check.sha256Checksum, db);
    setSystemSetting('last_cloud_synced_at', new Date().toISOString(), db);
    db.prepare(
      "UPDATE integration_configs SET enabled = 1, status = 'connected', last_success_at = datetime('now'), last_error = '' WHERE service_id = 'firestore'"
    ).run();
    detail = res.documentPath;
  }

  let targets: string[] = ['local_disk'];
  try {
    targets = JSON.parse(row?.cloud_targets_json || '["local_disk"]');
  } catch {
    targets = ['local_disk'];
  }
  if (!targets.includes(params.target)) targets.push(params.target);
  db.prepare('UPDATE backup_records SET cloud_targets_json = ? WHERE filename = ?').run(
    JSON.stringify(targets),
    safeName
  );
  recordAuditLog(
    params.actorUsername,
    'CLOUD_SYNC_BACKUP',
    'backup',
    safeName,
    `مزامنة النسخة الاحتياطية (${safeName}) إلى ${params.target}`
  );

  return { ok: true, target: params.target, detail };
}

let lastMutationCheckpointAt = 0;
let checkpointInProgress = false;
let pgMirrorTimer: ReturnType<typeof setTimeout> | null = null;

function scheduleExternalEnvCloudMirror(): void {
  const dbUrl = process.env.DATABASE_URL?.trim();
  const saJson =
    getEncryptedSecret('firestore', 'serviceAccountJson') ||
    process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
  if (!dbUrl && !saJson) return;

  if (pgMirrorTimer) clearTimeout(pgMirrorTimer);
  pgMirrorTimer = setTimeout(() => {
    void (async () => {
      try {
        if (dbUrl) {
          const mirror = exportCompactDatabaseMirrorBase64();
          await mirrorCompactSqliteSnapshotToPostgres({
            cfg: { connectionString: dbUrl, ssl: true },
            schoolName: getSettings().schoolName,
            academicYear: getCurrentAcademicYear().name,
            totalRecords: mirror.recordCount,
            checksum: mirror.checksum,
            sqliteGzBase64: mirror.payloadBase64,
          });
        }
        if (saJson) {
          await syncDatabaseToFirestoreNow({
            serviceAccountJson: saJson,
            actorUsername: 'system_auto',
            force: false,
          });
        }
      } catch (err: any) {
        console.warn('Background external cloud mirror warning:', err?.message || err);
      }
    })();
  }, 5000);
  pgMirrorTimer.unref?.();
}

export function initMutationCheckpointListener(): void {
  setCriticalMutationHook((actorUsername) => {
    scheduleExternalEnvCloudMirror();
    if (checkpointInProgress) return;
    try {
      const policy = getBackupPolicy();
      if (!policy.enabled || !policy.checkpointOnMutations) return;
      const now = Date.now();
      if (now - lastMutationCheckpointAt < 5 * 60 * 1000) return;
      const row = getDb()
        .prepare('SELECT COUNT(*) as c FROM mutation_journal WHERE checkpoint_backup_id IS NULL')
        .get() as { c: number } | undefined;
      if (Number(row?.c || 0) >= policy.checkpointMutationThreshold) {
        checkpointInProgress = true;
        lastMutationCheckpointAt = now;
        void createVerifiedBackup({
          source: 'pre_operation',
          actorUsername: actorUsername || 'system',
          syncCloud: true,
        })
          .catch(() => {
            // handled inside createVerifiedBackup
          })
          .finally(() => {
            checkpointInProgress = false;
          });
      }
    } catch {
      // ignore
    }
  });
}

export async function autoHydrateFromExternalCloudOnBoot(): Promise<{
  restored: boolean;
  source?: 'postgresql' | 'firestore';
  recordCount?: number;
}> {
  try {
    const db = getDb();
    if (!isFreshBaselineDatabase(db)) {
      return { restored: false };
    }

    const dbUrl = process.env.DATABASE_URL?.trim();
    if (dbUrl) {
      try {
        const pgSnap = await fetchLatestSqliteSnapshotFromPostgres({
          connectionString: dbUrl,
          ssl: true,
        });
        if (pgSnap && pgSnap.sqliteGzBase64) {
          const res = restoreCompactDatabaseMirrorBase64({
            payloadBase64: pgSnap.sqliteGzBase64,
            expectedChecksum: pgSnap.checksum || undefined,
            actorUsername: 'system_boot',
          });
          console.log(
            `[Auto-Hydration] Restored ${res.restoredRecordCount} school records from PostgreSQL DATABASE_URL.`
          );
          return {
            restored: true,
            source: 'postgresql',
            recordCount: res.restoredRecordCount,
          };
        }
      } catch (err: any) {
        console.warn('[Auto-Hydration] PostgreSQL boot check failed:', err?.message || err);
      }
    }

    const saJson =
      getEncryptedSecret('firestore', 'serviceAccountJson') ||
      process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
    if (saJson) {
      try {
        const res = await reconcileWithFirestoreCloud({
          serviceAccountJson: saJson,
          actorUsername: 'system_boot',
          autoRestoreIfFresh: true,
          pushIfChanged: false,
        });
        if (res.status === 'auto_restored') {
          console.log(
            `[Auto-Hydration] Restored ${res.restoredRecordCount ?? 0} school records from Firestore.`
          );
          return {
            restored: true,
            source: 'firestore',
            recordCount: res.restoredRecordCount,
          };
        }
      } catch (err: any) {
        console.warn('[Auto-Hydration] Firestore boot check failed:', err?.message || err);
      }
    }

    return { restored: false };
  } catch {
    return { restored: false };
  }
}

export function inspectBackupBuffer(params: {
  buffer: Buffer;
  filename: string;
  passphrase?: string;
}): {
  format: 'encrypted' | 'sqlite';
  filename: string;
  valid: boolean;
  integrityCheck: string;
  sha256Checksum: string;
  sizeBytes: number;
  recordCount: number;
  counts: Record<string, number>;
  createdAt: string;
  schoolName?: string;
  academicYear?: string;
  appVersion?: string;
} {
  if (params.buffer.length < 32) {
    throw new Error('حجم ملف النسخة الاحتياطية صغير جداً أو تالف.');
  }

  let sqliteBuffer: Buffer;
  let format: 'encrypted' | 'sqlite' = 'sqlite';
  let createdAt = new Date().toISOString();
  let schoolName: string | undefined;
  let academicYear: string | undefined;

  if (params.buffer.subarray(0, 16).toString('utf8').startsWith('SQLite format 3')) {
    sqliteBuffer = params.buffer;
  } else {
    format = 'encrypted';
    const dec = decryptBackupBuffer(params.buffer, params.passphrase || '');
    sqliteBuffer = dec.sqliteBuffer;
    createdAt = dec.manifest.createdAt;
    schoolName = dec.manifest.schoolName;
    academicYear = dec.manifest.academicYear;
  }

  const tmpPath = path.join(getBackupsDir(), `.inspect-${Date.now()}-${crypto.randomBytes(3).toString('hex')}.db`);
  try {
    fs.writeFileSync(tmpPath, sqliteBuffer);
    const check = verifySqliteFileIntegrity(tmpPath);
    if (!check.valid) {
      throw new Error(check.error || 'ملف قاعدة البيانات تالف أو غير متوافق.');
    }
    return {
      format,
      filename: path.basename(params.filename || 'remote-backup'),
      valid: true,
      integrityCheck: check.integrityCheck,
      sha256Checksum: check.sha256Checksum,
      sizeBytes: check.sizeBytes,
      recordCount: check.recordCount,
      counts: check.counts,
      createdAt,
      schoolName,
      academicYear,
      appVersion: SCHOOL_PORTAL_VERSION,
    };
  } finally {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      // ignore
    }
  }
}

export function exportEncryptedLocalBackup(params: {
  passphrase: string;
  actorUsername: string;
}): { filename: string; buffer: Buffer; sha256: string; recordCount: number } {
  const db = getDb();
  db.pragma('wal_checkpoint(FULL)');
  const sqliteBuf = fs.readFileSync(getDbPath());
  const { recordCount, counts } = collectCountsFromSqlite(db);
  const settings = getSettings();
  const year = getCurrentAcademicYear();

  const { envelopeBuffer, sha256 } = encryptBackupBuffer(sqliteBuf, params.passphrase, {
    schoolName: settings.schoolName,
    academicYear: year.name,
    recordCount,
    counts,
  });

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const filename = `almuntadhar-encrypted-backup-${stamp}.almuntadhar.enc`;
  recordAuditLog(
    params.actorUsername,
    'EXPORT_ENCRYPTED_BACKUP',
    'backup',
    filename,
    `تصدير نسخة احتياطية مشفرة للجهاز (${recordCount} سجل)`
  );
  return { filename, buffer: envelopeBuffer, sha256, recordCount };
}

export function inspectUploadedBackup(params: {
  fileBase64: string;
  filename: string;
  passphrase?: string;
}): {
  format: 'encrypted' | 'sqlite';
  filename: string;
  valid: boolean;
  integrityCheck: string;
  sha256Checksum: string;
  recordCount: number;
  counts: Record<string, number>;
  createdAt: string;
  schoolName?: string;
  academicYear?: string;
} {
  const rawBuffer = Buffer.from(params.fileBase64, 'base64');
  if (rawBuffer.length < 32) {
    throw new Error('حجم الملف المرفوع صغير جداً أو تالف.');
  }

  let sqliteBuffer: Buffer;
  let format: 'encrypted' | 'sqlite' = 'sqlite';
  let createdAt = new Date().toISOString();
  let schoolName: string | undefined;
  let academicYear: string | undefined;

  if (rawBuffer.subarray(0, 16).toString('utf8').startsWith('SQLite format 3')) {
    sqliteBuffer = rawBuffer;
  } else {
    format = 'encrypted';
    const dec = decryptBackupBuffer(rawBuffer, params.passphrase || '');
    sqliteBuffer = dec.sqliteBuffer;
    createdAt = dec.manifest.createdAt;
    schoolName = dec.manifest.schoolName;
    academicYear = dec.manifest.academicYear;
  }

  const tmpPath = path.join(getBackupsDir(), `.inspect-${Date.now()}-${crypto.randomBytes(3).toString('hex')}.db`);
  try {
    fs.writeFileSync(tmpPath, sqliteBuffer);
    const check = verifySqliteFileIntegrity(tmpPath);
    if (!check.valid) {
      throw new Error(check.error || 'ملف قاعدة البيانات تالف أو غير متوافق.');
    }
    return {
      format,
      filename: path.basename(params.filename || 'uploaded-backup'),
      valid: true,
      integrityCheck: check.integrityCheck,
      sha256Checksum: check.sha256Checksum,
      recordCount: check.recordCount,
      counts: check.counts,
      createdAt,
      schoolName,
      academicYear,
    };
  } finally {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      // ignore
    }
  }
}

export function safeRestoreBackupFromDiskOrUpload(params: {
  filename?: string;
  fileBase64?: string;
  rawBuffer?: Buffer;
  passphrase?: string;
  actorUsername: string;
  source: 'local_snapshot' | 'device_import' | 'google_drive' | 's3_storage' | 'firestore' | 'browser_mirror';
}): {
  ok: boolean;
  preRestoreSnapshot: string;
  restoredRecordCount: number;
  sha256Checksum: string;
} {
  let targetFilePath = '';
  let tempFileToCleanup: string | null = null;
  let displayFilename = params.filename || 'uploaded-backup.db';

  try {
    const incomingBuf = params.rawBuffer || (params.fileBase64 ? Buffer.from(params.fileBase64, 'base64') : null);
    if (incomingBuf) {
      let sqliteBuffer: Buffer;
      if (incomingBuf.subarray(0, 16).toString('utf8').startsWith('SQLite format 3')) {
        sqliteBuffer = incomingBuf;
      } else {
        const dec = decryptBackupBuffer(incomingBuf, params.passphrase || '');
        sqliteBuffer = dec.sqliteBuffer;
      }
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      const safeOrig = path.basename(params.filename || 'remote').replace(/[^a-zA-Z0-9._-]/g, '_');
      displayFilename = `restored-${params.source}-${stamp}-${safeOrig}.db`;
      targetFilePath = path.join(getBackupsDir(), displayFilename);
      fs.writeFileSync(targetFilePath, sqliteBuffer);
    } else {
      const safeName = path.basename(String(params.filename || ''));
      if (!safeName.endsWith('.db') || safeName.includes('..')) {
        throw new Error('اسم ملف النسخة الاحتياطية غير صالح.');
      }
      displayFilename = safeName;
      targetFilePath = path.join(getBackupsDir(), safeName);
    }

    // Step 1: Validate target backup integrity BEFORE touching active DB
    const check = verifySqliteFileIntegrity(targetFilePath);
    if (!check.valid) {
      try {
        getDb()
          .prepare(`
            INSERT INTO recovery_history
              (backup_id, filename, source, pre_restore_snapshot, outcome, record_count, sha256_checksum, notes, actor_username)
            VALUES (?, ?, ?, '', 'rejected', 0, ?, ?, ?)
          `)
          .run(
            `rec_${Date.now()}`,
            displayFilename,
            params.source,
            check.sha256Checksum,
            check.error || 'تم رفض النسخة لعدم اجتياز فحص السلامة.',
            params.actorUsername
          );
      } catch {
        // ignore if current DB unavailable
      }
      throw new Error(check.error || 'تم رفض ملف الاستعادة لأنه تالف أو غير صالح.');
    }

    // Step 2: Create mandatory pre-restore snapshot of current DB
    let preRestoreSnapshot = '';
    try {
      const preSnap = createBackupSnapshot('pre-restore');
      preRestoreSnapshot = preSnap.filename;
    } catch {
      preRestoreSnapshot = 'unavailable-before-restore';
    }

    // Step 3: Close active DB, replace atomically, clean WAL/SHM, reopen and verify
    closeDbHandle();
    const dbPath = getDbPath();
    fs.copyFileSync(targetFilePath, dbPath);
    for (const suffix of ['-wal', '-shm']) {
      const walPath = `${dbPath}${suffix}`;
      if (fs.existsSync(walPath)) fs.unlinkSync(walPath);
    }

    const reopened = getDb();
    setSystemSetting('local_user_mutated_v1', '1', reopened);
    const guard = refreshDatabaseGuardState(reopened);
    if (guard.status === 'corrupted') {
      throw new Error('فشل التحقق من قاعدة البيانات بعد الاستعادة.');
    }

    reopened
      .prepare(`
        INSERT INTO recovery_history
          (backup_id, filename, source, pre_restore_snapshot, outcome, record_count, sha256_checksum, notes, actor_username)
        VALUES (?, ?, ?, ?, 'restored', ?, ?, ?, ?)
      `)
      .run(
        `rec_${Date.now()}`,
        displayFilename,
        params.source,
        preRestoreSnapshot,
        check.recordCount,
        check.sha256Checksum,
        `تمت الاستعادة بنجاح (${check.recordCount} سجل) مع أخذ لقطة أمان مسبقة (${preRestoreSnapshot})`,
        params.actorUsername
      );

    recordAuditLog(
      params.actorUsername,
      'RESTORE_BACKUP',
      'backup',
      displayFilename,
      `استعادة قاعدة البيانات من ${displayFilename} (لقطة مسبقة: ${preRestoreSnapshot})`
    );

    return {
      ok: true,
      preRestoreSnapshot,
      restoredRecordCount: check.recordCount,
      sha256Checksum: check.sha256Checksum,
    };
  } finally {
    if (tempFileToCleanup && fs.existsSync(tempFileToCleanup)) {
      fs.unlinkSync(tempFileToCleanup);
    }
  }
}

export function listRecoveryHistory(limit = 40): RecoveryHistoryEntry[] {
  return getDb()
    .prepare(`
      SELECT id, backup_id as backupId, filename, source,
             pre_restore_snapshot as preRestoreSnapshot, outcome,
             record_count as recordCount, sha256_checksum as sha256Checksum,
             notes, actor_username as actorUsername, created_at as createdAt
      FROM recovery_history
      ORDER BY id DESC
      LIMIT ?
    `)
    .all(limit) as RecoveryHistoryEntry[];
}

export type CloudReconcileDecision =
  | 'auto_restore_cloud'
  | 'cloud_newer_available'
  | 'push_local_to_cloud'
  | 'in_sync';

export interface DecideCloudReconcileInput {
  isFreshBaseline: boolean;
  localRecordCount: number;
  localChecksum: string;
  lastSyncedChecksum: string | null;
  cloudMeta: CloudSchoolMetaRecord | null;
  autoRestoreIfFresh: boolean;
  pushIfChanged: boolean;
}

export function decideCloudReconcileAction(
  input: DecideCloudReconcileInput
): CloudReconcileDecision {
  const {
    isFreshBaseline,
    localRecordCount,
    localChecksum,
    lastSyncedChecksum,
    cloudMeta,
    autoRestoreIfFresh,
    pushIfChanged,
  } = input;

  if (cloudMeta && cloudMeta.latestBackupId) {
    if (isFreshBaseline) {
      return autoRestoreIfFresh ? 'auto_restore_cloud' : 'cloud_newer_available';
    }
    if (cloudMeta.latestChecksum && cloudMeta.latestChecksum === localChecksum) {
      return 'in_sync';
    }
    if (lastSyncedChecksum && lastSyncedChecksum === localChecksum) {
      return 'in_sync';
    }
    if (!lastSyncedChecksum && cloudMeta.recordCount > localRecordCount + 3) {
      return 'cloud_newer_available';
    }
    return pushIfChanged ? 'push_local_to_cloud' : 'in_sync';
  }

  if (!isFreshBaseline && pushIfChanged) {
    return 'push_local_to_cloud';
  }
  return 'in_sync';
}

function resolveFirestoreServiceCredentials(): {
  serviceAccountJson?: string;
  databaseId: string;
} {
  const fsSvc = listIntegrationServices().find((s) => s.serviceId === 'firestore');
  const saJson =
    getEncryptedSecret('firestore', 'serviceAccountJson') ||
    process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim() ||
    undefined;
  return {
    serviceAccountJson: saJson,
    databaseId: String(fsSvc?.config.databaseId || ''),
  };
}

export function exportCompactDatabaseMirrorBase64(): {
  payloadBase64: string;
  checksum: string;
  recordCount: number;
  studentCount: number;
  gradeCount: number;
  isFreshBaseline: boolean;
  updatedAt: string;
} {
  const db = getDb();
  const compactBuf = createCleanCompactedSnapshotBuffer();
  const checksum = crypto.createHash('sha256').update(compactBuf).digest('hex');
  const gzBase64 = zlib.gzipSync(compactBuf, { level: 9 }).toString('base64');
  const { recordCount, counts } = collectCountsFromSqlite(db);
  return {
    payloadBase64: gzBase64,
    checksum,
    recordCount,
    studentCount: Number(counts.students || 0),
    gradeCount: Number(counts.grades || 0),
    isFreshBaseline: isFreshBaselineDatabase(db),
    updatedAt: new Date().toISOString(),
  };
}

export function restoreCompactDatabaseMirrorBase64(params: {
  payloadBase64: string;
  expectedChecksum?: string;
  actorUsername: string;
}): {
  ok: boolean;
  preRestoreSnapshot: string;
  restoredRecordCount: number;
  sha256Checksum: string;
} {
  const compressedBuf = Buffer.from(params.payloadBase64, 'base64');
  if (compressedBuf.length < 32) {
    throw new Error('لقطة الاستعادة المحلية غير مكتملة أو تالفة.');
  }
  let sqliteBuffer: Buffer;
  try {
    sqliteBuffer = zlib.gunzipSync(compressedBuf);
  } catch {
    sqliteBuffer = compressedBuf;
  }
  const actualSha = crypto.createHash('sha256').update(sqliteBuffer).digest('hex');
  if (params.expectedChecksum && actualSha !== params.expectedChecksum) {
    throw new Error('فشل التحقق من البصمة الرقمية (SHA-256) للنسخة المحفوظة في المتصفح.');
  }
  const result = safeRestoreBackupFromDiskOrUpload({
    rawBuffer: sqliteBuffer,
    filename: `browser-mirror-${new Date().toISOString().replace(/[:.]/g, '-')}.db`,
    actorUsername: params.actorUsername,
    source: 'browser_mirror',
  });
  return result;
}

export async function syncDatabaseToFirestoreNow(params: {
  firebaseIdToken?: string;
  firebaseUid?: string;
  serviceAccountJson?: string;
  actorUsername: string;
  force?: boolean;
}): Promise<{
  ok: boolean;
  skipped?: boolean;
  backupId?: string;
  checksum: string;
  recordCount: number;
  documentPath?: string;
}> {
  const db = getDb();
  const { serviceAccountJson, databaseId } = resolveFirestoreServiceCredentials();
  const effectiveSa = params.serviceAccountJson || serviceAccountJson;
  if (!effectiveSa && !params.firebaseIdToken) {
    throw new Error('يتطلب الحفظ السحابي تسجيل الدخول بحساب Google المعتمد أو إعداد Service Account.');
  }

  const compactBuf = createCleanCompactedSnapshotBuffer();
  const checksum = crypto.createHash('sha256').update(compactBuf).digest('hex');
  const { recordCount } = collectCountsFromSqlite(db);
  const lastChecksum = getSystemSetting('last_cloud_synced_checksum', db);

  if (!params.force && lastChecksum && lastChecksum === checksum) {
    return { ok: true, skipped: true, checksum, recordCount };
  }

  const gzBase64 = zlib.gzipSync(compactBuf, { level: 9 }).toString('base64');
  if (gzBase64.length > 780_000) {
    throw new Error(
      'حجم قاعدة البيانات المضغوطة يتجاوز حد مستند Firestore الواحد (800KB). يرجى استخدام Google Drive أو Amazon S3 / R2.'
    );
  }

  const backupId = `cloud_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const filename = `school-cloud-${new Date().toISOString().replace(/[:.]/g, '-')}.db`;
  const uid =
    params.firebaseUid ||
    extractFirebaseUidFromIdToken(params.firebaseIdToken) ||
    'server-service-account';

  const res = await uploadCloudSnapshotToFirestore({
    backupId,
    filename,
    checksum,
    recordCount,
    sizeBytes: compactBuf.length,
    academicYear: getCurrentAcademicYear().name,
    encryptedPayloadBase64: gzBase64,
    authorUid: uid,
    firebaseIdToken: params.firebaseIdToken,
    serviceAccountJson: effectiveSa,
    databaseId,
  });

  const nowIso = new Date().toISOString();
  setSystemSetting('last_cloud_synced_checksum', checksum, db);
  setSystemSetting('last_cloud_synced_at', nowIso, db);
  setSystemSetting('local_user_mutated_v1', '1', db);
  db.prepare(
    "UPDATE integration_configs SET enabled = 1, status = 'connected', last_success_at = datetime('now'), last_error = '' WHERE service_id = 'firestore'"
  ).run();

  return {
    ok: true,
    skipped: false,
    backupId,
    checksum,
    recordCount,
    documentPath: res.documentPath,
  };
}

export async function listFirestoreCloudBackups(params: {
  firebaseIdToken?: string;
  serviceAccountJson?: string;
}): Promise<{
  meta: CloudSchoolMetaRecord | null;
  backups: FirestoreBackupListItem[];
}> {
  const { serviceAccountJson, databaseId } = resolveFirestoreServiceCredentials();
  const effectiveSa = params.serviceAccountJson || serviceAccountJson;
  const [meta, backups] = await Promise.all([
    getCloudSchoolMetaFromFirestore({
      firebaseIdToken: params.firebaseIdToken,
      serviceAccountJson: effectiveSa,
      databaseId,
    }),
    listCloudBackupsFromFirestore({
      firebaseIdToken: params.firebaseIdToken,
      serviceAccountJson: effectiveSa,
      databaseId,
    }),
  ]);
  return { meta, backups };
}

export async function restoreFromFirestoreBackupId(params: {
  backupId: string;
  firebaseIdToken?: string;
  serviceAccountJson?: string;
  actorUsername: string;
}): Promise<{
  ok: boolean;
  backupId: string;
  preRestoreSnapshot: string;
  restoredRecordCount: number;
  sha256Checksum: string;
}> {
  const { serviceAccountJson, databaseId } = resolveFirestoreServiceCredentials();
  const effectiveSa = params.serviceAccountJson || serviceAccountJson;
  const dl = await downloadCloudBackupFromFirestore({
    backupId: params.backupId,
    firebaseIdToken: params.firebaseIdToken,
    serviceAccountJson: effectiveSa,
    databaseId,
  });

  const restoreRes = safeRestoreBackupFromDiskOrUpload({
    rawBuffer: dl.buffer,
    filename: dl.filename,
    actorUsername: params.actorUsername,
    source: 'firestore',
  });

  const reopened = getDb();
  setSystemSetting('last_cloud_synced_checksum', restoreRes.sha256Checksum, reopened);
  setSystemSetting('last_cloud_synced_at', new Date().toISOString(), reopened);
  reopened
    .prepare(
      "UPDATE integration_configs SET enabled = 1, status = 'connected', last_success_at = datetime('now'), last_error = '' WHERE service_id = 'firestore'"
    )
    .run();

  return {
    ...restoreRes,
    backupId: dl.backupId,
  };
}

export async function reconcileWithFirestoreCloud(params: {
  firebaseIdToken?: string;
  firebaseUid?: string;
  serviceAccountJson?: string;
  actorUsername: string;
  autoRestoreIfFresh?: boolean;
  pushIfChanged?: boolean;
}): Promise<{
  status: 'auto_restored' | 'cloud_newer_available' | 'pushed' | 'in_sync' | 'no_auth';
  isFreshBaseline: boolean;
  localRecordCount: number;
  cloudMeta: CloudSchoolMetaRecord | null;
  restoredRecordCount?: number;
  pushedBackupId?: string;
  lastSyncedAt: string | null;
}> {
  const db = getDb();
  const isFresh = isFreshBaselineDatabase(db);
  const { recordCount } = collectCountsFromSqlite(db);
  const lastSyncedAt = getSystemSetting('last_cloud_synced_at', db);
  const { serviceAccountJson, databaseId } = resolveFirestoreServiceCredentials();
  const effectiveSa = params.serviceAccountJson || serviceAccountJson;

  if (!effectiveSa && !params.firebaseIdToken) {
    return {
      status: 'no_auth',
      isFreshBaseline: isFresh,
      localRecordCount: recordCount,
      cloudMeta: null,
      lastSyncedAt,
    };
  }

  const cloudMeta = await getCloudSchoolMetaFromFirestore({
    firebaseIdToken: params.firebaseIdToken,
    serviceAccountJson: effectiveSa,
    databaseId,
  });

  const compactBuf = createCleanCompactedSnapshotBuffer();
  const localChecksum = crypto.createHash('sha256').update(compactBuf).digest('hex');
  const lastSyncedChecksum = getSystemSetting('last_cloud_synced_checksum', db);

  const decision = decideCloudReconcileAction({
    isFreshBaseline: isFresh,
    localRecordCount: recordCount,
    localChecksum,
    lastSyncedChecksum,
    cloudMeta,
    autoRestoreIfFresh: params.autoRestoreIfFresh !== false,
    pushIfChanged: params.pushIfChanged !== false,
  });

  if (decision === 'auto_restore_cloud' && cloudMeta) {
    const restored = await restoreFromFirestoreBackupId({
      backupId: cloudMeta.latestBackupId,
      firebaseIdToken: params.firebaseIdToken,
      serviceAccountJson: effectiveSa,
      actorUsername: params.actorUsername,
    });
    return {
      status: 'auto_restored',
      isFreshBaseline: false,
      localRecordCount: restored.restoredRecordCount,
      cloudMeta,
      restoredRecordCount: restored.restoredRecordCount,
      lastSyncedAt: new Date().toISOString(),
    };
  }

  if (decision === 'cloud_newer_available') {
    return {
      status: 'cloud_newer_available',
      isFreshBaseline: isFresh,
      localRecordCount: recordCount,
      cloudMeta,
      lastSyncedAt,
    };
  }

  if (decision === 'push_local_to_cloud') {
    const pushed = await syncDatabaseToFirestoreNow({
      firebaseIdToken: params.firebaseIdToken,
      firebaseUid: params.firebaseUid,
      serviceAccountJson: effectiveSa,
      actorUsername: params.actorUsername,
      force: true,
    });
    return {
      status: pushed.skipped ? 'in_sync' : 'pushed',
      isFreshBaseline: false,
      localRecordCount: pushed.recordCount,
      cloudMeta: {
        latestBackupId: pushed.backupId || cloudMeta?.latestBackupId || '',
        latestChecksum: pushed.checksum,
        recordCount: pushed.recordCount,
        updatedByUid:
          params.firebaseUid ||
          extractFirebaseUidFromIdToken(params.firebaseIdToken) ||
          'server-service-account',
        updateTime: new Date().toISOString(),
      },
      pushedBackupId: pushed.backupId,
      lastSyncedAt: new Date().toISOString(),
    };
  }

  // Already in sync; record checksum locally if missing
  if (cloudMeta?.latestChecksum && !lastSyncedChecksum) {
    setSystemSetting('last_cloud_synced_checksum', cloudMeta.latestChecksum, db);
    setSystemSetting('last_cloud_synced_at', new Date().toISOString(), db);
  }
  return {
    status: 'in_sync',
    isFreshBaseline: isFresh,
    localRecordCount: recordCount,
    cloudMeta,
    lastSyncedAt: getSystemSetting('last_cloud_synced_at', db) || lastSyncedAt,
  };
}

export function exportCompleteSchoolArchive(actorUsername: string): {
  filename: string;
  arabicFilename: string;
  buffer: Buffer;
  sha256Checksum: string;
  recordCount: number;
  counts: Record<string, number>;
} {
  const db = getDb();
  const buffer = createCleanCompactedSnapshotBuffer();
  const sha256Checksum = crypto.createHash('sha256').update(buffer).digest('hex');
  const { recordCount, counts } = collectCountsFromSqlite(db);
  const dateStr = new Date().toISOString().slice(0, 10);
  const filename = `almuntadhar_complete_backup_${dateStr}.db`;
  const arabicFilename = `نسخة-شاملة-كافة-بيانات-المنتظر-${dateStr}.db`;

  recordAuditLog(
    actorUsername,
    'EXPORT_COMPLETE_BACKUP',
    'backup',
    arabicFilename,
    `حفظ جميع بيانات المدرسة بشكل كامل ومطلق في ملف مسمى (${recordCount} سجل)`
  );

  return {
    filename,
    arabicFilename,
    buffer,
    sha256Checksum,
    recordCount,
    counts,
  };
}

