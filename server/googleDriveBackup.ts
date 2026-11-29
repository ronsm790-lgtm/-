import crypto from 'node:crypto';
import fs from 'node:fs';
import { getDb } from './db.ts';
import { getEncryptedSecret } from './secretVault.ts';

export const DEFAULT_DRIVE_BACKUP_FOLDER = 'إعدادية المنتظر للبنين - النسخ الاحتياطية';
export const SCHOOL_PORTAL_VERSION = '2.0.0-almuntadhar';

export interface DriveAccountInfo {
  emailAddress: string;
  displayName: string;
  quotaLimitBytes: number;
  quotaUsageBytes: number;
}

export interface DriveFolderInfo {
  id: string;
  name: string;
  createdTime: string;
  isNew: boolean;
}

export interface DriveBackupFileItem {
  remoteId: string;
  name: string;
  backupId: string;
  source: string;
  folderId: string;
  folderName: string;
  sizeBytes: number;
  md5Checksum: string;
  sha256Checksum: string;
  recordCount: number;
  studentCount: number;
  gradeCount: number;
  appVersion: string;
  createdTime: string;
  verifiedMetadata: boolean;
}

export function escapeDriveQueryLiteral(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

export function buildDriveBackupFilename(params: {
  backupId: string;
  createdAt?: Date;
}): string {
  const d = params.createdAt || new Date();
  const iso = d.toISOString();
  const datePart = iso.slice(0, 10);
  const timePart = iso.slice(11, 19).replace(/:/g, '-');
  const cleanId = params.backupId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32) || 'bk';
  return `AlMuntadhar-Backup_${datePart}_${timePart}_${cleanId}.db`;
}

export function parseDriveBackupFileRecord(
  file: Record<string, any>,
  folderId = '',
  folderName = ''
): DriveBackupFileItem {
  const props = (file.appProperties && typeof file.appProperties === 'object' ? file.appProperties : {}) as Record<
    string,
    string
  >;
  const name = String(file.name || 'backup.db');
  const fallbackId = `drv_${String(file.id || '').slice(0, 12)}`;
  const backupId = String(props.almuntadharBackupId || props.backupId || fallbackId);
  const sha256 = String(props.sha256 || '');
  const md5Checksum = String(file.md5Checksum || '');
  const sizeBytes = Number(file.size || 0);
  const recordCount = Number(props.recordCount || 0);
  const studentCount = Number(props.studentCount || 0);
  const gradeCount = Number(props.gradeCount || 0);
  const appVersion = String(props.appVersion || SCHOOL_PORTAL_VERSION);
  const source = String(props.source || 'google_drive');

  return {
    remoteId: String(file.id || ''),
    name,
    backupId,
    source,
    folderId: folderId || (Array.isArray(file.parents) && file.parents[0] ? String(file.parents[0]) : ''),
    folderName,
    sizeBytes,
    md5Checksum,
    sha256Checksum: sha256,
    recordCount,
    studentCount,
    gradeCount,
    appVersion,
    createdTime: String(file.createdTime || file.modifiedTime || new Date().toISOString()),
    verifiedMetadata: Boolean(md5Checksum || sha256),
  };
}

async function driveFetch(
  url: string,
  accessToken: string,
  init?: RequestInit & { timeoutMs?: number }
): Promise<globalThis.Response> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), init?.timeoutMs || 25_000);
  try {
    return await fetch(url, {
      ...init,
      headers: {
        Authorization: `Bearer ${accessToken}`,
        ...(init?.headers || {}),
      },
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timeout);
  }
}

export async function refreshGoogleDriveTokenFromVault(): Promise<{
  accessToken: string;
  expiresIn: number;
} | null> {
  const clientId = getEncryptedSecret('google_drive', 'oauthClientId') || process.env.GOOGLE_DRIVE_CLIENT_ID;
  const clientSecret =
    getEncryptedSecret('google_drive', 'oauthClientSecret') || process.env.GOOGLE_DRIVE_CLIENT_SECRET;
  const refreshToken =
    getEncryptedSecret('google_drive', 'oauthRefreshToken') || process.env.GOOGLE_DRIVE_REFRESH_TOKEN;

  if (!clientId || !clientSecret || !refreshToken) {
    return null;
  }

  const body = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    refresh_token: refreshToken,
    grant_type: 'refresh_token',
  });

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);
  try {
    const resp = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
      signal: controller.signal,
    });
    if (!resp.ok) {
      throw new Error(`فشل تجديد رمز Google Drive من الخادم (HTTP ${resp.status}).`);
    }
    const json = (await resp.json()) as { access_token?: string; expires_in?: number };
    if (!json.access_token) {
      throw new Error('لم يُعد خادم Google رمز وصول صالحاً.');
    }
    return {
      accessToken: json.access_token,
      expiresIn: Number(json.expires_in || 3600),
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function resolveDriveAccessToken(explicitToken?: string): Promise<{
  accessToken: string;
  source: 'browser_oauth' | 'server_refresh_token';
}> {
  const clean = String(explicitToken || '').trim();
  if (clean) {
    return { accessToken: clean, source: 'browser_oauth' };
  }
  const refreshed = await refreshGoogleDriveTokenFromVault();
  if (refreshed?.accessToken) {
    return { accessToken: refreshed.accessToken, source: 'server_refresh_token' };
  }
  throw new Error(
    'يتطلب الوصول إلى Google Drive تفويض حساب Google أولاً عبر زر «ربط حساب Google للنسخ الاحتياطي».'
  );
}

export async function fetchGoogleDriveAccountInfo(accessToken: string): Promise<DriveAccountInfo> {
  const resp = await driveFetch(
    'https://www.googleapis.com/drive/v3/about?fields=user(emailAddress,displayName),storageQuota(limit,usage)',
    accessToken
  );
  if (resp.status === 401 || resp.status === 403) {
    throw new Error('انتهت صلاحية تفويض Google Drive أو لم تُمنح صلاحية الملفات (drive.file). يرجى إعادة الربط.');
  }
  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    throw new Error(`تعذر قراءة معلومات حساب Google Drive (رمز ${resp.status}): ${errText.slice(0, 140)}`);
  }
  const data = (await resp.json()) as {
    user?: { emailAddress?: string; displayName?: string };
    storageQuota?: { limit?: string; usage?: string };
  };
  return {
    emailAddress: String(data.user?.emailAddress || ''),
    displayName: String(data.user?.displayName || data.user?.emailAddress || ''),
    quotaLimitBytes: Number(data.storageQuota?.limit || 0),
    quotaUsageBytes: Number(data.storageQuota?.usage || 0),
  };
}

export async function findExistingSchoolDriveFolders(
  accessToken: string,
  folderName = DEFAULT_DRIVE_BACKUP_FOLDER
): Promise<Array<{ id: string; name: string; createdTime: string }>> {
  const escapedName = escapeDriveQueryLiteral(folderName.trim() || DEFAULT_DRIVE_BACKUP_FOLDER);
  const q = [
    "mimeType = 'application/vnd.google-apps.folder'",
    'trashed = false',
    `(appProperties has { key='almuntadharSchoolFolder' and value='true' } or name = '${escapedName}')`,
  ].join(' and ');

  const url = `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(
    q
  )}&orderBy=createdTime desc&fields=files(id,name,createdTime,appProperties)&pageSize=20`;
  const resp = await driveFetch(url, accessToken);
  if (!resp.ok) {
    const err = await resp.json().catch(() => ({}));
    throw new Error(err?.error?.message || `تعذر البحث عن مجلد النسخ الاحتياطية في Google Drive (رمز ${resp.status}).`);
  }
  const body = (await resp.json()) as { files?: Array<{ id: string; name: string; createdTime?: string }> };
  return (body.files || []).map((f) => ({
    id: String(f.id),
    name: String(f.name || folderName),
    createdTime: String(f.createdTime || ''),
  }));
}

export async function findOrCreateSchoolDriveFolder(
  accessToken: string,
  folderName = DEFAULT_DRIVE_BACKUP_FOLDER
): Promise<DriveFolderInfo> {
  const cleanName = folderName.trim() || DEFAULT_DRIVE_BACKUP_FOLDER;
  const existing = await findExistingSchoolDriveFolders(accessToken, cleanName);
  if (existing.length > 0) {
    return {
      id: existing[0].id,
      name: existing[0].name,
      createdTime: existing[0].createdTime,
      isNew: false,
    };
  }

  const createResp = await driveFetch(
    'https://www.googleapis.com/drive/v3/files?fields=id,name,createdTime',
    accessToken,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: cleanName,
        mimeType: 'application/vnd.google-apps.folder',
        description: 'مجلد النسخ الاحتياطية الموثقة لمدرسة إعدادية المنتظر للبنين',
        appProperties: {
          almuntadharSchoolFolder: 'true',
          app: 'almuntadhar-portal',
        },
      }),
    }
  );
  if (!createResp.ok) {
    const err = await createResp.json().catch(() => ({}));
    throw new Error(err?.error?.message || 'تعذر إنشاء مجلد النسخ الاحتياطية في Google Drive.');
  }
  const created = (await createResp.json()) as { id: string; name: string; createdTime?: string };
  return {
    id: String(created.id),
    name: String(created.name || cleanName),
    createdTime: String(created.createdTime || new Date().toISOString()),
    isNew: true,
  };
}

export async function listGoogleDriveBackups(
  accessToken: string,
  folderName = DEFAULT_DRIVE_BACKUP_FOLDER
): Promise<{
  account: DriveAccountInfo;
  folders: Array<{ id: string; name: string; createdTime: string }>;
  primaryFolder: DriveFolderInfo | null;
  backups: DriveBackupFileItem[];
}> {
  const account = await fetchGoogleDriveAccountInfo(accessToken);
  const folders = await findExistingSchoolDriveFolders(accessToken, folderName);
  const primaryFolder =
    folders.length > 0
      ? { id: folders[0].id, name: folders[0].name, createdTime: folders[0].createdTime, isNew: false }
      : null;

  const folderNameMap = new Map(folders.map((f) => [f.id, f.name]));
  const queries: string[] = [
    "trashed = false and mimeType != 'application/vnd.google-apps.folder' and appProperties has { key='almuntadharBackupId' }",
  ];
  if (folders.length > 0) {
    const parentOr = folders
      .slice(0, 5)
      .map((f) => `'${escapeDriveQueryLiteral(f.id)}' in parents`)
      .join(' or ');
    queries.push(`trashed = false and mimeType != 'application/vnd.google-apps.folder' and (${parentOr})`);
  }

  const byId = new Map<string, DriveBackupFileItem>();
  for (const q of queries) {
    const url = `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(
      q
    )}&orderBy=createdTime desc&pageSize=100&fields=files(id,name,size,md5Checksum,createdTime,modifiedTime,parents,appProperties)`;
    const resp = await driveFetch(url, accessToken);
    if (!resp.ok) continue;
    const data = (await resp.json()) as { files?: Array<Record<string, any>> };
    for (const raw of data.files || []) {
      const parentId = Array.isArray(raw.parents) && raw.parents[0] ? String(raw.parents[0]) : '';
      const parsed = parseDriveBackupFileRecord(raw, parentId, folderNameMap.get(parentId) || folderName);
      if (parsed.remoteId && (parsed.name.endsWith('.db') || parsed.name.endsWith('.enc') || raw.appProperties?.almuntadharBackupId)) {
        byId.set(parsed.remoteId, parsed);
      }
    }
  }

  const backups = Array.from(byId.values()).sort((a, b) => b.createdTime.localeCompare(a.createdTime));

  // Reconcile rediscovered backups into cloud_backup_objects cleanly
  try {
    const db = getDb();
    const upsert = db.prepare(`
      INSERT INTO cloud_backup_objects
        (backup_id, provider, remote_id, remote_name, folder_id, folder_name, account_email, sha256_checksum, md5_checksum, size_bytes, record_count, verified, metadata_json, created_at)
      VALUES (?, 'google_drive', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(provider, remote_id) DO UPDATE SET
        remote_name = excluded.remote_name,
        folder_id = excluded.folder_id,
        folder_name = excluded.folder_name,
        account_email = excluded.account_email,
        sha256_checksum = CASE WHEN excluded.sha256_checksum != '' THEN excluded.sha256_checksum ELSE cloud_backup_objects.sha256_checksum END,
        md5_checksum = CASE WHEN excluded.md5_checksum != '' THEN excluded.md5_checksum ELSE cloud_backup_objects.md5_checksum END,
        size_bytes = excluded.size_bytes,
        record_count = CASE WHEN excluded.record_count > 0 THEN excluded.record_count ELSE cloud_backup_objects.record_count END
    `);
    for (const b of backups) {
      upsert.run(
        b.backupId,
        b.remoteId,
        b.name,
        b.folderId,
        b.folderName,
        account.emailAddress,
        b.sha256Checksum,
        b.md5Checksum,
        b.sizeBytes,
        b.recordCount,
        b.verifiedMetadata ? 1 : 0,
        JSON.stringify({
          studentCount: b.studentCount,
          gradeCount: b.gradeCount,
          appVersion: b.appVersion,
          source: b.source,
        }),
        b.createdTime
      );
    }
  } catch {
    // non-fatal metadata sync
  }

  return { account, folders, primaryFolder, backups };
}

export async function uploadVerifiedFileToGoogleDrive(params: {
  accessToken: string;
  folderName: string;
  localFilePath: string;
  backupId: string;
  source: string;
  schoolName: string;
  sha256Checksum: string;
  recordCount: number;
  studentCount: number;
  gradeCount: number;
}): Promise<{
  account: DriveAccountInfo;
  folder: DriveFolderInfo;
  remoteFile: DriveBackupFileItem;
}> {
  const fileBuffer = fs.readFileSync(params.localFilePath);
  const expectedMd5 = crypto.createHash('md5').update(fileBuffer).digest('hex');
  const expectedSha256 =
    params.sha256Checksum || crypto.createHash('sha256').update(fileBuffer).digest('hex');

  const account = await fetchGoogleDriveAccountInfo(params.accessToken);
  const folder = await findOrCreateSchoolDriveFolder(params.accessToken, params.folderName);
  const driveFilename = buildDriveBackupFilename({ backupId: params.backupId });

  const boundary = `almuntadhar_${crypto.randomBytes(12).toString('hex')}`;
  const metadata = {
    name: driveFilename,
    parents: [folder.id],
    mimeType: 'application/x-sqlite3',
    description: `${params.schoolName} | ID:${params.backupId} | Records:${params.recordCount} | SHA256:${expectedSha256}`,
    appProperties: {
      almuntadharBackupId: params.backupId,
      schoolName: params.schoolName.slice(0, 100),
      source: params.source.slice(0, 40),
      sha256: expectedSha256,
      recordCount: String(params.recordCount),
      studentCount: String(params.studentCount),
      gradeCount: String(params.gradeCount),
      appVersion: SCHOOL_PORTAL_VERSION,
    },
  };

  const part1 = Buffer.from(
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(
      metadata
    )}\r\n--${boundary}\r\nContent-Type: application/x-sqlite3\r\n\r\n`,
    'utf8'
  );
  const part2 = Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8');
  const multipartBody = Buffer.concat([part1, fileBuffer, part2]);

  const resp = await driveFetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,size,md5Checksum,createdTime,parents,appProperties',
    params.accessToken,
    {
      method: 'POST',
      headers: {
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body: new Uint8Array(multipartBody),
      timeoutMs: 60_000,
    }
  );

  if (!resp.ok) {
    const err = await resp.json().catch(() => ({}));
    throw new Error(err?.error?.message || `فشل رفع النسخة الاحتياطية إلى Google Drive (رمز ${resp.status}).`);
  }

  const uploadedRaw = (await resp.json()) as Record<string, any>;
  const remoteSize = Number(uploadedRaw.size || 0);
  const remoteMd5 = String(uploadedRaw.md5Checksum || '');

  if (remoteSize !== fileBuffer.length || (remoteMd5 && remoteMd5 !== expectedMd5)) {
    throw new Error(
      `فشل التحقق من النسخة المرفوعة على Google Drive (عدم تطابق الحجم أو بصمة MD5: متوقع ${expectedMd5} والمُستلم ${remoteMd5}).`
    );
  }

  const remoteFile = parseDriveBackupFileRecord(uploadedRaw, folder.id, folder.name);
  remoteFile.sha256Checksum = expectedSha256;

  try {
    getDb()
      .prepare(`
        INSERT INTO cloud_backup_objects
          (backup_id, provider, remote_id, remote_name, folder_id, folder_name, account_email, sha256_checksum, md5_checksum, size_bytes, record_count, verified, metadata_json, created_at)
        VALUES (?, 'google_drive', ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
        ON CONFLICT(provider, remote_id) DO UPDATE SET
          remote_name = excluded.remote_name,
          verified = 1,
          sha256_checksum = excluded.sha256_checksum,
          md5_checksum = excluded.md5_checksum,
          size_bytes = excluded.size_bytes,
          record_count = excluded.record_count
      `)
      .run(
        params.backupId,
        remoteFile.remoteId,
        remoteFile.name,
        folder.id,
        folder.name,
        account.emailAddress,
        expectedSha256,
        remoteMd5 || expectedMd5,
        fileBuffer.length,
        params.recordCount,
        JSON.stringify({
          studentCount: params.studentCount,
          gradeCount: params.gradeCount,
          appVersion: SCHOOL_PORTAL_VERSION,
          source: params.source,
        }),
        remoteFile.createdTime
      );
  } catch {
    // non-fatal
  }

  return { account, folder, remoteFile };
}

export async function downloadGoogleDriveBackupBuffer(params: {
  accessToken: string;
  fileId: string;
}): Promise<{
  buffer: Buffer;
  metadata: DriveBackupFileItem;
}> {
  const safeId = encodeURIComponent(params.fileId.trim());
  const metaResp = await driveFetch(
    `https://www.googleapis.com/drive/v3/files/${safeId}?fields=id,name,size,md5Checksum,createdTime,parents,appProperties`,
    params.accessToken
  );
  if (!metaResp.ok) {
    const err = await metaResp.json().catch(() => ({}));
    throw new Error(err?.error?.message || `تعذر قراءة بيانات النسخة من Google Drive (رمز ${metaResp.status}).`);
  }
  const metaRaw = (await metaResp.json()) as Record<string, any>;
  const metadata = parseDriveBackupFileRecord(metaRaw);

  const dlResp = await driveFetch(
    `https://www.googleapis.com/drive/v3/files/${safeId}?alt=media`,
    params.accessToken,
    { timeoutMs: 60_000 }
  );
  if (!dlResp.ok) {
    throw new Error(`تعذر تنزيل ملف النسخة من Google Drive (رمز ${dlResp.status}).`);
  }
  const buffer = Buffer.from(await dlResp.arrayBuffer());
  const actualMd5 = crypto.createHash('md5').update(buffer).digest('hex');
  const actualSha256 = crypto.createHash('sha256').update(buffer).digest('hex');

  if (metadata.md5Checksum && metadata.md5Checksum !== actualMd5) {
    throw new Error('ملف النسخة المنزّل من Google Drive غير مطابق لبصمة MD5 المخزنة وقد يكون تالفاً.');
  }
  if (metadata.sha256Checksum && metadata.sha256Checksum !== actualSha256) {
    throw new Error('ملف النسخة المنزّل من Google Drive غير مطابق لبصمة SHA-256 الموثقة.');
  }

  metadata.sha256Checksum = actualSha256;
  metadata.sizeBytes = buffer.length;
  return { buffer, metadata };
}
