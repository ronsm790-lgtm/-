import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  decryptBackupBuffer,
  encryptBackupBuffer,
  maskSecretValue,
  validateExternalServiceUrl,
} from './secretVault.ts';

test('maskSecretValue masks secrets safely without leaking prefix', () => {
  assert.equal(maskSecretValue(''), '');
  assert.equal(maskSecretValue('abc'), '••••');
  assert.equal(maskSecretValue('sk_live_9876543210'), '••••3210');
});

test('validateExternalServiceUrl rejects SSRF localhost, metadata IP, and insecure HTTP when HTTPS required', () => {
  assert.throws(() => validateExternalServiceUrl('http://127.0.0.1:8080/hook'));
  assert.throws(() => validateExternalServiceUrl('https://169.254.169.254/latest/meta-data'));
  assert.throws(() => validateExternalServiceUrl('https://10.0.0.5/api'));
  assert.throws(() => validateExternalServiceUrl('http://hooks.example.com/abc', { requireHttps: true }));
  const ok = validateExternalServiceUrl('https://r2.example.com/bucket', { requireHttps: true });
  assert.equal(ok.hostname, 'r2.example.com');
});

test('encryptBackupBuffer & decryptBackupBuffer round-trip verified SQLite DB and reject wrong passphrase or tampered payload', () => {
  const dbPath = path.resolve(process.cwd(), 'data', 'school.db');
  assert.equal(fs.existsSync(dbPath), true);
  const rawDb = fs.readFileSync(dbPath);

  const { envelopeBuffer, sha256 } = encryptBackupBuffer(rawDb, 'StrongSchoolPass#2026', {
    schoolName: 'إعدادية المنتظر للبنين',
    academicYear: '2026 - 2027',
    recordCount: 382,
    counts: { students: 16, grades: 87 },
  });

  const restored = decryptBackupBuffer(envelopeBuffer, 'StrongSchoolPass#2026');
  assert.equal(restored.manifest.sha256, sha256);
  assert.equal(restored.manifest.recordCount, 382);
  assert.equal(Buffer.compare(restored.sqliteBuffer, rawDb), 0);

  // Reject wrong passphrase
  assert.throws(() => decryptBackupBuffer(envelopeBuffer, 'WrongPassphrase999'));

  // Reject tampered payload
  const parsed = JSON.parse(envelopeBuffer.toString('utf8'));
  parsed.payload = `${parsed.payload.slice(0, -4)}AAAA`;
  assert.throws(() =>
    decryptBackupBuffer(Buffer.from(JSON.stringify(parsed), 'utf8'), 'StrongSchoolPass#2026')
  );
});

test('exportCompleteSchoolArchive -> inspectUploadedBackup -> safeRestoreBackupFromDiskOrUpload restores all data cleanly', async () => {
  const backupMod = await import('./backupManager.ts');
  const dbMod = await import('./db.ts');

  const db = dbMod.getDb();
  const initialClasses = (db.prepare('SELECT COUNT(*) as c FROM classes').get() as { c: number }).c;
  const initialStudents = (db.prepare('SELECT COUNT(*) as c FROM students').get() as { c: number }).c;

  // Export complete snapshot BEFORE adding temporary test record
  const exported = backupMod.exportCompleteSchoolArchive('test_owner');
  assert.ok(exported.arabicFilename.startsWith('نسخة-شاملة-كافة-بيانات-المنتظر-'));
  assert.ok(exported.arabicFilename.endsWith('.db'));
  assert.ok(exported.buffer.subarray(0, 16).toString('utf8').startsWith('SQLite format 3'));

  const inspect = backupMod.inspectUploadedBackup({
    fileBase64: exported.buffer.toString('base64'),
    filename: exported.arabicFilename,
  });
  assert.equal(inspect.valid, true);
  assert.equal(inspect.format, 'sqlite');
  assert.equal(inspect.counts.classes, initialClasses);
  assert.equal(inspect.counts.students, initialStudents);

  // Mutate active DB temporarily (insert a synthetic setting & temporary student), then restore
  const clsRow = db.prepare('SELECT id FROM classes ORDER BY id ASC LIMIT 1').get() as { id: number };
  const secRow = db.prepare('SELECT id FROM sections WHERE class_id = ? LIMIT 1').get(clsRow.id) as { id: number };
  db.prepare(
    "INSERT INTO students (academic_year_id, full_name, inquiry_code, class_id, section_id, is_active, notes) VALUES (1, 'طالب مؤقت للاختبار', '999888777', ?, ?, 1, '')"
  ).run(clsRow.id, secRow.id);
  const mutatedCount = (db.prepare('SELECT COUNT(*) as c FROM students').get() as { c: number }).c;
  assert.equal(mutatedCount, initialStudents + 1);

  const restored = backupMod.safeRestoreBackupFromDiskOrUpload({
    fileBase64: exported.buffer.toString('base64'),
    filename: exported.arabicFilename,
    actorUsername: 'test_owner',
    source: 'device_import',
  });
  assert.equal(restored.ok, true);

  const restoredDb = dbMod.getDb();
  const finalStudents = (restoredDb.prepare('SELECT COUNT(*) as c FROM students').get() as { c: number }).c;
  const finalClasses = (restoredDb.prepare('SELECT COUNT(*) as c FROM classes').get() as { c: number }).c;
  assert.equal(finalStudents, initialStudents);
  assert.equal(finalClasses, initialClasses);
});

