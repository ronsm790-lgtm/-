import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'almuntadhar-dp-test-'));
const tempDataDir = path.join(tempRoot, 'data');
const tempBackupsDir = path.join(tempRoot, 'backups');

process.env.SCHOOL_DATA_DIR = tempDataDir;
process.env.SCHOOL_BACKUPS_DIR = tempBackupsDir;

let dbMod: typeof import('./db.ts');
let driveMod: typeof import('./googleDriveBackup.ts');
let intMod: typeof import('./integrations.ts');
let bkMod: typeof import('./backupManager.ts');
let fsVaultMod: typeof import('./firestoreVault.ts');
let browserVaultMod: typeof import('../src/lib/localRecoveryVault.ts');

before(async () => {
  dbMod = await import('./db.ts');
  driveMod = await import('./googleDriveBackup.ts');
  intMod = await import('./integrations.ts');
  bkMod = await import('./backupManager.ts');
  fsVaultMod = await import('./firestoreVault.ts');
  browserVaultMod = await import('../src/lib/localRecoveryVault.ts');
  dbMod.getDb();
});

after(() => {
  try {
    dbMod?.closeDbHandle();
  } catch {
    // ignore
  }
  fs.rmSync(tempRoot, { recursive: true, force: true });
});

test('escapeDriveQueryLiteral, buildDriveBackupFilename & parseDriveBackupFileRecord handle metadata cleanly', () => {
  assert.equal(driveMod.escapeDriveQueryLiteral("school's \\ folder"), "school\\'s \\\\ folder");

  const fname = driveMod.buildDriveBackupFilename({
    backupId: 'bk_12345_abc',
    createdAt: new Date('2026-11-25T10:15:30.000Z'),
  });
  assert.equal(fname, 'AlMuntadhar-Backup_2026-11-25_10-15-30_bk_12345_abc.db');

  const parsed = driveMod.parseDriveBackupFileRecord(
    {
      id: 'drvFile999',
      name: fname,
      size: '245760',
      md5Checksum: 'abcdef0123456789',
      createdTime: '2026-11-25T10:15:35.000Z',
      parents: ['folder_abc'],
      appProperties: {
        almuntadharBackupId: 'bk_12345_abc',
        sha256: 'deadbeef',
        recordCount: '197',
        studentCount: '16',
        gradeCount: '87',
        source: 'manual',
      },
    },
    'folder_abc',
    'إعدادية المنتظر للبنين - النسخ الاحتياطية'
  );

  assert.equal(parsed.remoteId, 'drvFile999');
  assert.equal(parsed.backupId, 'bk_12345_abc');
  assert.equal(parsed.recordCount, 197);
  assert.equal(parsed.studentCount, 16);
  assert.equal(parsed.gradeCount, 87);
  assert.equal(parsed.verifiedMetadata, true);
});

test('parseS3ListObjectsXml parses and sorts remote backup objects accurately', () => {
  const xml = `
    <ListBucketResult>
      <Contents>
        <Key>school-backups/</Key>
        <Size>0</Size>
      </Contents>
      <Contents>
        <Key>school-backups/auto-backup-old.db</Key>
        <LastModified>2026-11-20T08:00:00.000Z</LastModified>
        <ETag>&quot;11111111111111111111111111111111&quot;</ETag>
        <Size>102400</Size>
      </Contents>
      <Contents>
        <Key>school-backups/school-backup-new.db</Key>
        <LastModified>2026-11-25T09:00:00.000Z</LastModified>
        <ETag>&quot;22222222222222222222222222222222&quot;</ETag>
        <Size>204800</Size>
      </Contents>
    </ListBucketResult>
  `;
  const items = intMod.parseS3ListObjectsXml(xml);
  assert.equal(items.length, 2);
  assert.equal(items[0].filename, 'school-backup-new.db');
  assert.equal(items[0].etag, '22222222222222222222222222222222');
  assert.equal(items[1].sizeBytes, 102400);
});

test('normalizeBackupPolicy & computeNextScheduledBackupAt clamp bounds and honor disabled schedules', () => {
  const p = bkMod.normalizeBackupPolicy({
    enabled: true,
    intervalMinutes: 5, // below min 15
    retentionCount: 1, // below min 3
    destinations: ['google_drive'], // must retain local_disk automatically
    checkpointMutationThreshold: 2, // below min 3
  });
  assert.equal(p.intervalMinutes, 15);
  assert.equal(p.retentionCount, 3);
  assert.equal(p.checkpointMutationThreshold, 3);
  assert.ok(p.destinations.includes('local_disk'));
  assert.ok(p.destinations.includes('google_drive'));

  assert.equal(bkMod.computeNextScheduledBackupAt(false, 60), null);
  const nextIso = bkMod.computeNextScheduledBackupAt(true, 60, '2026-11-25T10:00:00.000Z');
  assert.equal(nextIso, '2026-11-25T11:00:00.000Z');
});

test('verifySqliteFileIntegrity rejects incompatible schemas without core school tables', () => {
  const foreignDbPath = path.join(tempBackupsDir, 'foreign-incompatible.db');
  const foreign = new Database(foreignDbPath);
  foreign.exec('CREATE TABLE unrelated_items (id INTEGER PRIMARY KEY, title TEXT);');
  foreign.close();

  const check = bkMod.verifySqliteFileIntegrity(foreignDbPath);
  assert.equal(check.valid, false);
  assert.equal(check.integrityCheck, 'incompatible_schema');
  assert.match(check.error || '', /students|grades|admins/);
});

test('multi-destination backup succeeds locally even if a remote destination fails, and checkpoints mutation_journal', async () => {
  const db = dbMod.getDb();

  // Trigger a student/grade mutation audit entry so mutation_journal receives an uncheckpointed row
  dbMod.recordAuditLog('admin2023', 'ADD_STUDENT', 'student', '999', 'إضافة طالب تجريبي لاختبار نقاط الأمان');
  const beforeRow = db
    .prepare('SELECT COUNT(*) as c FROM mutation_journal WHERE checkpoint_backup_id IS NULL')
    .get() as { c: number };
  assert.ok(beforeRow.c >= 1);

  // Configure S3 with an unroutable invalid endpoint to simulate independent destination failure
  db.prepare(
    "UPDATE integration_configs SET enabled = 1, status = 'connected', config_json = ? WHERE service_id = 's3_storage'"
  ).run(
    JSON.stringify({
      endpoint: 'https://127.0.0.1:1',
      region: 'auto',
      bucket: 'test-bucket',
    })
  );

  // Save invalid/dummy HMAC keys directly via saveIntegrationConfig (bypass localhost guard? validateExternalServiceUrl blocks loopback!)
  // Instead, use a reserved non-existent host with .invalid TLD so signedS3Request fails without external network access.
  intMod.saveIntegrationConfig(
    's3_storage',
    {
      enabled: true,
      endpoint: 'https://nonexistent.example.invalid',
      region: 'auto',
      bucket: 'school-test-bucket',
      accessKeyId: 'TESTKEY123456',
      secretAccessKey: 'TESTSECRET123456',
    },
    'admin2023'
  );

  const backup = await bkMod.createVerifiedBackup({
    source: 'manual',
    actorUsername: 'admin2023',
    syncCloud: true,
    destinations: ['local_disk', 's3_storage'],
  });

  assert.equal(backup.integrityStatus, 'verified');
  assert.ok(backup.cloudTargets.includes('local_disk'));
  assert.ok(!backup.cloudTargets.includes('s3_storage'));
  assert.ok(backup.destinationResults?.some((d) => d.target === 'local_disk' && d.ok));
  assert.ok(backup.destinationResults?.some((d) => d.target === 's3_storage' && !d.ok));

  // Confirm mutation_journal entries were checkpointed
  const afterRow = db
    .prepare('SELECT COUNT(*) as c FROM mutation_journal WHERE checkpoint_backup_id IS NULL')
    .get() as { c: number };
  assert.equal(afterRow.c, 0);
});

test('encrypted local export, inspectBackupBuffer, and safe restore with pre-restore snapshot work end-to-end', () => {
  const exported = bkMod.exportEncryptedLocalBackup({
    passphrase: 'StrongSchoolPassword2026',
    actorUsername: 'admin2023',
  });
  assert.ok(exported.filename.endsWith('.almuntadhar.enc'));
  assert.ok(exported.buffer.length > 100);

  // Wrong passphrase fails loudly
  assert.throws(() => {
    bkMod.inspectBackupBuffer({
      buffer: exported.buffer,
      filename: exported.filename,
      passphrase: 'WrongPassword',
    });
  });

  // Right passphrase verifies integrity & counts
  const inspected = bkMod.inspectBackupBuffer({
    buffer: exported.buffer,
    filename: exported.filename,
    passphrase: 'StrongSchoolPassword2026',
  });
  assert.equal(inspected.valid, true);
  assert.equal(inspected.integrityCheck, 'ok');
  assert.equal(inspected.format, 'encrypted');
  assert.ok(inspected.counts.classes >= 1);

  // Safe restore creates pre-restore snapshot and writes recovery_history
  const restored = bkMod.safeRestoreBackupFromDiskOrUpload({
    rawBuffer: exported.buffer,
    filename: exported.filename,
    passphrase: 'StrongSchoolPassword2026',
    actorUsername: 'admin2023',
    source: 'device_import',
  });
  assert.equal(restored.ok, true);
  assert.ok(restored.preRestoreSnapshot.startsWith('pre-restore-'));
  const history = bkMod.listRecoveryHistory(5);
  assert.ok(history.some((h) => h.outcome === 'restored' && h.preRestoreSnapshot === restored.preRestoreSnapshot));
});

test('disconnectIntegrationService for google_drive clears email & secrets while preserving folderLabel and driveFolderId', () => {
  const db = dbMod.getDb();
  intMod.saveIntegrationConfig(
    'google_drive',
    {
      enabled: true,
      folderLabel: 'إعدادية المنتظر للبنين - النسخ الاحتياطية',
      connectedGoogleEmail: 'ronsm799@gmail.com',
      driveFolderId: 'drv_folder_xyz',
      oauthRefreshToken: '1//secret_refresh_token',
    },
    'admin2023'
  );
  db.prepare("UPDATE integration_configs SET status = 'connected' WHERE service_id = 'google_drive'").run();

  const afterDisconnect = intMod.disconnectIntegrationService('google_drive', 'admin2023');
  assert.equal(afterDisconnect.enabled, false);
  assert.equal(afterDisconnect.status, 'auth_required');
  assert.equal(afterDisconnect.config.folderLabel, 'إعدادية المنتظر للبنين - النسخ الاحتياطية');
  assert.equal(afterDisconnect.config.driveFolderId, 'drv_folder_xyz');
  assert.equal(afterDisconnect.config.connectedGoogleEmail, undefined);
  assert.equal(afterDisconnect.secretStatus.oauthRefreshToken?.configured, false);
});

test('extractFirebaseUidFromIdToken extracts UID cleanly and rejects malformed tokens', () => {
  const header = Buffer.from(JSON.stringify({ alg: 'RS256' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({ user_id: 'uid_abc_123', email: 'ronsm799@gmail.com' })).toString('base64url');
  assert.equal(fsVaultMod.extractFirebaseUidFromIdToken(`${header}.${payload}.sig`), 'uid_abc_123');
  assert.equal(fsVaultMod.extractFirebaseUidFromIdToken('invalid'), null);
  assert.equal(fsVaultMod.extractFirebaseUidFromIdToken(''), null);
});

test('decideCloudReconcileAction prevents blank baseline resets from overwriting cloud data and syncs mutations cleanly', () => {
  const cloudMeta = {
    latestBackupId: 'cloud_999',
    latestChecksum: 'cloud_sha_aaa',
    recordCount: 150,
    updatedByUid: 'uid_abc_123',
    updateTime: '2026-11-27T10:00:00Z',
  };

  // Fresh container after update + cloud snapshot exists => auto-restore cloud!
  assert.equal(
    bkMod.decideCloudReconcileAction({
      isFreshBaseline: true,
      localRecordCount: 60,
      localChecksum: 'seed_sha',
      lastSyncedChecksum: null,
      cloudMeta,
      autoRestoreIfFresh: true,
      pushIfChanged: true,
    }),
    'auto_restore_cloud'
  );

  // Fresh container when autoRestoreIfFresh=false => notify cloud_newer_available
  assert.equal(
    bkMod.decideCloudReconcileAction({
      isFreshBaseline: true,
      localRecordCount: 60,
      localChecksum: 'seed_sha',
      lastSyncedChecksum: null,
      cloudMeta,
      autoRestoreIfFresh: false,
      pushIfChanged: true,
    }),
    'cloud_newer_available'
  );

  // Matching checksum => in_sync
  assert.equal(
    bkMod.decideCloudReconcileAction({
      isFreshBaseline: false,
      localRecordCount: 150,
      localChecksum: 'cloud_sha_aaa',
      lastSyncedChecksum: 'cloud_sha_aaa',
      cloudMeta,
      autoRestoreIfFresh: true,
      pushIfChanged: true,
    }),
    'in_sync'
  );

  // Mutated local DB with prior sync => push_local_to_cloud
  assert.equal(
    bkMod.decideCloudReconcileAction({
      isFreshBaseline: false,
      localRecordCount: 155,
      localChecksum: 'new_local_sha',
      lastSyncedChecksum: 'cloud_sha_aaa',
      cloudMeta,
      autoRestoreIfFresh: true,
      pushIfChanged: true,
    }),
    'push_local_to_cloud'
  );

  // First-time local mutations when no cloud snapshot exists => push_local_to_cloud
  assert.equal(
    bkMod.decideCloudReconcileAction({
      isFreshBaseline: false,
      localRecordCount: 80,
      localChecksum: 'new_local_sha',
      lastSyncedChecksum: null,
      cloudMeta: null,
      autoRestoreIfFresh: true,
      pushIfChanged: true,
    }),
    'push_local_to_cloud'
  );
});

test('createCleanCompactedSnapshotBuffer, exportCompactDatabaseMirrorBase64 & restoreCompactDatabaseMirrorBase64 round-trip cleanly', () => {
  const db = dbMod.getDb();
  // Because previous tests triggered recordAuditLog, isFreshBaselineDatabase must be false
  assert.equal(dbMod.isFreshBaselineDatabase(db), false);

  const buf = dbMod.createCleanCompactedSnapshotBuffer();
  assert.ok(buf.length > 4096);
  assert.equal(buf.subarray(0, 15).toString('utf8'), 'SQLite format 3');

  const mirror = bkMod.exportCompactDatabaseMirrorBase64();
  assert.ok(mirror.payloadBase64.length > 100);
  assert.equal(mirror.checksum.length, 64);
  assert.equal(mirror.isFreshBaseline, false);

  // Tampered checksum must fail
  assert.throws(() => {
    bkMod.restoreCompactDatabaseMirrorBase64({
      payloadBase64: mirror.payloadBase64,
      expectedChecksum: '0'.repeat(64),
      actorUsername: 'admin2023',
    });
  });

  // Valid round-trip restore succeeds
  const restored = bkMod.restoreCompactDatabaseMirrorBase64({
    payloadBase64: mirror.payloadBase64,
    expectedChecksum: mirror.checksum,
    actorUsername: 'admin2023',
  });
  assert.equal(restored.ok, true);
  assert.ok(restored.restoredRecordCount > 0);
});

test('shouldOverwriteBrowserMirror never overwrites real user data with a fresh baseline container seed', () => {
  const realSavedMirror = {
    id: 'latest' as const,
    payloadBase64: 'AAA',
    checksum: 'sha_real',
    recordCount: 180,
    studentCount: 16,
    gradeCount: 87,
    isFreshBaseline: false,
    updatedAt: '2026-11-27T10:00:00Z',
  };

  const baselineIncoming = {
    payloadBase64: 'BBB',
    checksum: 'sha_seed',
    recordCount: 60,
    studentCount: 6,
    gradeCount: 12,
    isFreshBaseline: true,
    updatedAt: '2026-11-27T12:00:00Z',
  };

  assert.equal(browserVaultMod.shouldOverwriteBrowserMirror(realSavedMirror, baselineIncoming), false);
  assert.equal(
    browserVaultMod.shouldOverwriteBrowserMirror(realSavedMirror, {
      ...baselineIncoming,
      isFreshBaseline: false,
      studentCount: 17,
      recordCount: 190,
    }),
    true
  );
});

test('removeLiteraryClassesMigration removes literary classes and dependencies while preserving scientific classes and students', () => {
  const db = dbMod.getDb();
  const initialClasses = dbMod.listClasses();
  assert.deepEqual(
    initialClasses.map((c) => c.name),
    ['الرابع العلمي', 'الخامس العلمي', 'السادس العلمي']
  );
  assert.deepEqual(
    initialClasses.map((c) => c.displayOrder),
    [1, 2, 3]
  );

  // Inject legacy literary classes + section + subject + student + grade + publish_link directly via SQL
  const litClassId = Number(
    db
      .prepare("INSERT INTO classes (name, display_order, is_ministerial) VALUES ('السادس الأدبي', 6, 1)")
      .run().lastInsertRowid
  );
  const litSectionId = Number(
    db
      .prepare("INSERT INTO sections (academic_year_id, class_id, name, is_active) VALUES (1, ?, 'أ', 1)")
      .run(litClassId).lastInsertRowid
  );
  const litSubjectId = Number(
    db
      .prepare("INSERT INTO subjects (academic_year_id, name, max_score, display_order, class_id, is_active) VALUES (1, 'التاريخ', 100, 1, ?, 1)")
      .run(litClassId).lastInsertRowid
  );
  const litStudentId = Number(
    db
      .prepare("INSERT INTO students (academic_year_id, full_name, inquiry_code, class_id, section_id) VALUES (1, 'طالب أدبي تجريبي', '999999', ?, ?)")
      .run(litClassId, litSectionId).lastInsertRowid
  );
  db.prepare(
    "INSERT INTO grades (academic_year_id, student_id, subject_id, exam_id, score, status, updated_by) VALUES (1, ?, ?, 1, 77, 'draft', 'admin2023')"
  ).run(litStudentId, litSubjectId);
  db.prepare(
    "INSERT INTO publish_links (academic_year_id, slug, title, class_id, section_id, subject_id, exam_id, created_by) VALUES (1, 'lit-test-slug', 'test', ?, ?, ?, 1, 'admin2023')"
  ).run(litClassId, litSectionId, litSubjectId);

  const beforeScientificCount = dbMod.listStudents(1).filter((s) => !dbMod.isLiteraryClassName(s.className || '')).length;
  const cleanup = dbMod.removeLiteraryClassesMigration(db);
  assert.equal(cleanup.removedClasses, 1);
  assert.equal(cleanup.removedStudents, 1);

  const remainingClasses = dbMod.listClasses();
  assert.deepEqual(
    remainingClasses.map((c) => c.name),
    ['الرابع العلمي', 'الخامس العلمي', 'السادس العلمي']
  );
  const afterScientificCount = dbMod.listStudents(1).length;
  assert.equal(afterScientificCount, beforeScientificCount);
  assert.equal((db.prepare('SELECT COUNT(*) as c FROM students WHERE id = ?').get(litStudentId) as { c: number }).c, 0);
  assert.equal((db.prepare('SELECT COUNT(*) as c FROM subjects WHERE id = ?').get(litSubjectId) as { c: number }).c, 0);
  assert.equal((db.prepare('SELECT COUNT(*) as c FROM sections WHERE id = ?').get(litSectionId) as { c: number }).c, 0);
});
