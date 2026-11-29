import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const DATA_DIR = path.resolve(process.env.SCHOOL_DATA_DIR || path.join(process.cwd(), 'data'));
const VAULT_FILE = path.join(DATA_DIR, 'secrets.vault.enc.json');
const VAULT_KEY_FILE = path.join(DATA_DIR, '.vault.key');

fs.mkdirSync(DATA_DIR, { recursive: true });

let cachedVaultKey: Buffer | null = null;

export function getVaultKeySource(): 'env_master' | 'env_session' | 'local_keyfile' {
  if (process.env.MASTER_VAULT_KEY && process.env.MASTER_VAULT_KEY.length >= 16) return 'env_master';
  if (process.env.SESSION_SECRET && process.env.SESSION_SECRET.length >= 16) return 'env_session';
  return 'local_keyfile';
}

function getMasterVaultKey(): Buffer {
  if (cachedVaultKey) return cachedVaultKey;
  const envRaw =
    (process.env.MASTER_VAULT_KEY && process.env.MASTER_VAULT_KEY.length >= 16
      ? process.env.MASTER_VAULT_KEY
      : '') ||
    (process.env.SESSION_SECRET && process.env.SESSION_SECRET.length >= 16
      ? process.env.SESSION_SECRET
      : '');

  if (envRaw) {
    cachedVaultKey = crypto.createHash('sha256').update(envRaw, 'utf8').digest();
    return cachedVaultKey;
  }

  if (fs.existsSync(VAULT_KEY_FILE)) {
    const hex = fs.readFileSync(VAULT_KEY_FILE, 'utf8').trim();
    if (/^[a-f0-9]{64}$/i.test(hex)) {
      cachedVaultKey = Buffer.from(hex, 'hex');
      return cachedVaultKey;
    }
  }

  const generated = crypto.randomBytes(32);
  fs.writeFileSync(VAULT_KEY_FILE, generated.toString('hex'), { mode: 0o600 });
  cachedVaultKey = generated;
  return cachedVaultKey;
}

export function maskSecretValue(secret: string | undefined | null): string {
  const val = String(secret || '').trim();
  if (!val) return '';
  if (val.length <= 4) return '••••';
  return `••••${val.slice(-4)}`;
}

interface EncryptedVaultStore {
  v: 1;
  entries: Record<
    string,
    {
      iv: string;
      tag: string;
      ciphertext: string;
      updatedAt: string;
    }
  >;
}

function readVaultStore(): EncryptedVaultStore {
  if (!fs.existsSync(VAULT_FILE)) {
    return { v: 1, entries: {} };
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(VAULT_FILE, 'utf8')) as EncryptedVaultStore;
    if (parsed && parsed.v === 1 && parsed.entries && typeof parsed.entries === 'object') {
      return parsed;
    }
  } catch {
    // Do not overwrite corrupted vault silently; keep backup and return empty read
  }
  return { v: 1, entries: {} };
}

function writeVaultStore(store: EncryptedVaultStore): void {
  const tmp = `${VAULT_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(store, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, VAULT_FILE);
}

export function setEncryptedSecret(serviceId: string, secretKey: string, plaintext: string): void {
  const key = getMasterVaultKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  const store = readVaultStore();
  store.entries[`${serviceId}::${secretKey}`] = {
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    ciphertext: enc.toString('base64'),
    updatedAt: new Date().toISOString(),
  };
  writeVaultStore(store);
}

export function getEncryptedSecret(serviceId: string, secretKey: string): string | null {
  const store = readVaultStore();
  const item = store.entries[`${serviceId}::${secretKey}`];
  if (!item) return null;
  try {
    const key = getMasterVaultKey();
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      key,
      Buffer.from(item.iv, 'base64')
    );
    decipher.setAuthTag(Buffer.from(item.tag, 'base64'));
    const dec = Buffer.concat([
      decipher.update(Buffer.from(item.ciphertext, 'base64')),
      decipher.final(),
    ]);
    return dec.toString('utf8');
  } catch {
    return null;
  }
}

export function deleteServiceSecrets(serviceId: string): void {
  const store = readVaultStore();
  const prefix = `${serviceId}::`;
  let changed = false;
  for (const k of Object.keys(store.entries)) {
    if (k.startsWith(prefix)) {
      delete store.entries[k];
      changed = true;
    }
  }
  if (changed) writeVaultStore(store);
}

export function hasEncryptedSecret(serviceId: string, secretKey: string): boolean {
  const store = readVaultStore();
  return Boolean(store.entries[`${serviceId}::${secretKey}`]);
}

export interface EncryptedBackupEnvelope {
  magic: 'ALMUNTADHAR_ENC_V1';
  version: 1;
  kdf: 'PBKDF2-SHA256';
  iterations: number;
  cipher: 'aes-256-gcm';
  salt: string;
  iv: string;
  tag: string;
  payload: string;
  createdAt: string;
}

export interface BackupInnerManifest {
  version: 1;
  format: 'sqlite-gzip-v1';
  createdAt: string;
  schoolName: string;
  academicYear: string;
  sha256: string;
  recordCount: number;
  counts: Record<string, number>;
  dbGzipBase64: string;
}

export function encryptBackupBuffer(
  sqliteBuffer: Buffer,
  passphrase: string,
  meta: {
    schoolName: string;
    academicYear: string;
    recordCount: number;
    counts: Record<string, number>;
  }
): { envelopeBuffer: Buffer; sha256: string } {
  if (!passphrase || passphrase.length < 6) {
    throw new Error('يجب إدخال عبارة مرور للتشفير لا تقل عن 6 أحرف.');
  }
  const sha256 = crypto.createHash('sha256').update(sqliteBuffer).digest('hex');
  const gz = zlib.gzipSync(sqliteBuffer, { level: 6 });
  const inner: BackupInnerManifest = {
    version: 1,
    format: 'sqlite-gzip-v1',
    createdAt: new Date().toISOString(),
    schoolName: meta.schoolName,
    academicYear: meta.academicYear,
    sha256,
    recordCount: meta.recordCount,
    counts: meta.counts,
    dbGzipBase64: gz.toString('base64'),
  };

  const salt = crypto.randomBytes(16);
  const iterations = 100_000;
  const derivedKey = crypto.pbkdf2Sync(passphrase, salt, iterations, 32, 'sha256');
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', derivedKey, iv);
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(inner), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();

  const envelope: EncryptedBackupEnvelope = {
    magic: 'ALMUNTADHAR_ENC_V1',
    version: 1,
    kdf: 'PBKDF2-SHA256',
    iterations,
    cipher: 'aes-256-gcm',
    salt: salt.toString('base64'),
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    payload: ciphertext.toString('base64'),
    createdAt: inner.createdAt,
  };

  return {
    envelopeBuffer: Buffer.from(JSON.stringify(envelope), 'utf8'),
    sha256,
  };
}

export function decryptBackupBuffer(
  envelopeBuffer: Buffer,
  passphrase: string
): { manifest: Omit<BackupInnerManifest, 'dbGzipBase64'>; sqliteBuffer: Buffer } {
  let parsed: EncryptedBackupEnvelope;
  try {
    parsed = JSON.parse(envelopeBuffer.toString('utf8')) as EncryptedBackupEnvelope;
  } catch {
    throw new Error('تنسيق ملف النسخة الاحتياطية المشفرة غير صالح.');
  }

  if (
    !parsed ||
    parsed.magic !== 'ALMUNTADHAR_ENC_V1' ||
    parsed.version !== 1 ||
    !parsed.salt ||
    !parsed.iv ||
    !parsed.tag ||
    !parsed.payload
  ) {
    throw new Error('ملف النسخة الاحتياطية لا يطابق صيغة التشفير المعتمدة للمدرسة.');
  }

  if (!passphrase) {
    throw new Error('يرجى إدخال عبارة المرور لفك تشفير النسخة الاحتياطية.');
  }

  let inner: BackupInnerManifest;
  try {
    const derivedKey = crypto.pbkdf2Sync(
      passphrase,
      Buffer.from(parsed.salt, 'base64'),
      Number(parsed.iterations) || 100_000,
      32,
      'sha256'
    );
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      derivedKey,
      Buffer.from(parsed.iv, 'base64')
    );
    decipher.setAuthTag(Buffer.from(parsed.tag, 'base64'));
    const dec = Buffer.concat([
      decipher.update(Buffer.from(parsed.payload, 'base64')),
      decipher.final(),
    ]);
    inner = JSON.parse(dec.toString('utf8')) as BackupInnerManifest;
  } catch {
    throw new Error('فشل فك التشفير: عبارة المرور غير صحيحة أو أن الملف تالف.');
  }

  if (inner.format !== 'sqlite-gzip-v1' || !inner.dbGzipBase64 || !inner.sha256) {
    throw new Error('محتوى النسخة الاحتياطية المشفرة تالف أو غير متوافق.');
  }

  const sqliteBuffer = zlib.gunzipSync(Buffer.from(inner.dbGzipBase64, 'base64'));
  const actualSha = crypto.createHash('sha256').update(sqliteBuffer).digest('hex');
  if (actualSha !== inner.sha256) {
    throw new Error('فشل التحقق من البصمة الرقمية (SHA-256): الملف معدل أو تالف.');
  }

  const header = sqliteBuffer.subarray(0, 16).toString('utf8');
  if (!header.startsWith('SQLite format 3')) {
    throw new Error('البيانات المفكوكة ليست قاعدة بيانات SQLite صالحة.');
  }

  const { dbGzipBase64: _omit, ...manifest } = inner;
  return { manifest, sqliteBuffer };
}

function isPrivateIpOrHost(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host === '0.0.0.0' ||
    host === '169.254.169.254' ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return true;
  }
  // IPv4 private ranges
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (m) {
    const [a, b] = [Number(m[1]), Number(m[2])];
    if (a === 10) return true;
    if (a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 0) return true;
  }
  return false;
}

export function validateExternalServiceUrl(
  rawUrl: string,
  options?: { requireHttps?: boolean }
): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('عنوان الرابط (URL) غير صالح.');
  }
  if (options?.requireHttps && parsed.protocol !== 'https:') {
    throw new Error('يجب أن يستخدم الرابط بروتوكول HTTPS الآمن.');
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('يُسمح فقط ببروتوكول HTTP أو HTTPS.');
  }
  if (isPrivateIpOrHost(parsed.hostname)) {
    throw new Error('محظور أمنياً: لا يمكن الاتصال بعناوين الشبكة المحلية أو الداخلية.');
  }
  return parsed;
}
