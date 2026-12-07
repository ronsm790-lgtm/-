import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

export interface FirebaseRuntimeConfig {
  projectId: string;
  apiKey: string;
  authDomain: string;
  storageBucket: string;
  appId: string;
  oAuthClientId: string;
  firestoreDatabaseId: string;
}

export function readFirebaseConfig(): FirebaseRuntimeConfig {
  const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  let parsed: Record<string, string> = {};
  try {
    if (fs.existsSync(cfgPath)) {
      parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    }
  } catch {
    // ignore
  }
  return {
    projectId: String(parsed.projectId || ''),
    apiKey: String(parsed.apiKey || ''),
    authDomain: String(parsed.authDomain || ''),
    storageBucket: String(parsed.storageBucket || ''),
    appId: String(parsed.appId || ''),
    oAuthClientId: String(parsed.oAuthClientId || ''),
    firestoreDatabaseId:
      String(parsed.firestoreDatabaseId || '') ||
      'ai-studio-9f7eefd9-7087-44d3-93db-f50047e91a33',
  };
}

interface ServiceAccountJson {
  client_email: string;
  private_key: string;
  project_id?: string;
  token_uri?: string;
}

export async function getServiceAccountAccessTokenForScopes(
  saJsonText: string,
  scopes: string[]
): Promise<string> {
  const sa = JSON.parse(saJsonText) as ServiceAccountJson;
  if (!sa.client_email || !sa.private_key) {
    throw new Error('ملف Service Account JSON غير مكتمل (يفتقر إلى client_email أو private_key).');
  }
  const now = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
  const claim = Buffer.from(
    JSON.stringify({
      iss: sa.client_email,
      scope: scopes.join(' '),
      aud: sa.token_uri || 'https://oauth2.googleapis.com/token',
      iat: now,
      exp: now + 3600,
    })
  ).toString('base64url');

  const signer = crypto.createSign('RSA-SHA256');
  signer.update(`${header}.${claim}`);
  const signature = signer.sign(sa.private_key).toString('base64url');
  const assertion = `${header}.${claim}.${signature}`;

  const resp = await fetch(sa.token_uri || 'https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }).toString(),
  });
  const data = (await resp.json().catch(() => ({}))) as {
    access_token?: string;
    error_description?: string;
  };
  if (!resp.ok || !data.access_token) {
    throw new Error(data.error_description || 'تعذر مصادقة Service Account مع Google OAuth2.');
  }
  return data.access_token;
}

export async function getServiceAccountAccessToken(saJsonText: string): Promise<string> {
  return getServiceAccountAccessTokenForScopes(saJsonText, [
    'https://www.googleapis.com/auth/datastore',
  ]);
}

export async function testFirestoreRestConnection(opts?: {
  databaseId?: string;
  firebaseIdToken?: string;
  serviceAccountJson?: string;
}): Promise<{
  ok: boolean;
  projectId: string;
  databaseId: string;
  authMode: 'service_account' | 'firebase_user' | 'public_probe';
  latencyMs: number;
  note: string;
}> {
  const cfg = readFirebaseConfig();
  if (!cfg.projectId || !cfg.apiKey) {
    throw new Error('ملف إعدادات Firebase غير موجود أو غير مكتمل.');
  }
  const databaseId = opts?.databaseId?.trim() || cfg.firestoreDatabaseId;
  const started = Date.now();
  let bearer = '';
  let authMode: 'service_account' | 'firebase_user' | 'public_probe' = 'public_probe';

  if (opts?.serviceAccountJson) {
    bearer = await getServiceAccountAccessToken(opts.serviceAccountJson);
    authMode = 'service_account';
  } else if (opts?.firebaseIdToken) {
    bearer = opts.firebaseIdToken;
    authMode = 'firebase_user';
  }

  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    cfg.projectId
  )}/databases/${encodeURIComponent(databaseId)}/documents/test/connection?key=${encodeURIComponent(
    cfg.apiKey
  )}`;

  const resp = await fetch(url, {
    headers: bearer ? { Authorization: `Bearer ${bearer}` } : undefined,
  });

  const latencyMs = Date.now() - started;
  if (resp.status === 200) {
    return {
      ok: true,
      projectId: cfg.projectId,
      databaseId,
      authMode,
      latencyMs,
      note: 'الاتصال بقاعدة Firestore السحابية نشط ويستجيب بنجاح.',
    };
  }
  const bodyText = await resp.text();
  if (resp.status === 404 && bodyText.includes('Document') && bodyText.includes('not found')) {
    // Database exists and rules permitted the get probe
    return {
      ok: true,
      projectId: cfg.projectId,
      databaseId,
      authMode,
      latencyMs,
      note: 'قاعدة Firestore متصلة وتستجيب لقواعد الأمان بنجاح.',
    };
  }
  throw new Error(`فشل الاتصال بـ Firestore (رمز ${resp.status}).`);
}

function toFirestoreValue(val: string | number | boolean): Record<string, unknown> {
  if (typeof val === 'number') {
    return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val };
  }
  if (typeof val === 'boolean') return { booleanValue: val };
  return { stringValue: val };
}

function fromFirestoreValue(field: Record<string, unknown> | undefined): string | number | boolean | null {
  if (!field) return null;
  if (typeof field.stringValue === 'string') return field.stringValue;
  if (field.integerValue !== undefined) return Number(field.integerValue);
  if (field.doubleValue !== undefined) return Number(field.doubleValue);
  if (typeof field.booleanValue === 'boolean') return field.booleanValue;
  if (typeof field.timestampValue === 'string') return field.timestampValue;
  return null;
}

export function extractFirebaseUidFromIdToken(idToken?: string): string | null {
  const tok = String(idToken || '').trim();
  if (!tok) return null;
  const parts = tok.split('.');
  if (parts.length < 2) return null;
  try {
    const json = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as {
      user_id?: string;
      sub?: string;
    };
    const uid = String(json.user_id || json.sub || '').trim();
    return uid || null;
  } catch {
    return null;
  }
}

async function resolveFirestoreAuthBearer(opts: {
  firebaseIdToken?: string;
  serviceAccountJson?: string;
  authorUid?: string;
}): Promise<{ bearer: string; uid: string }> {
  if (opts.serviceAccountJson) {
    const bearer = await getServiceAccountAccessToken(opts.serviceAccountJson);
    return { bearer, uid: opts.authorUid?.trim() || 'server-service-account' };
  }
  if (opts.firebaseIdToken) {
    const extracted = extractFirebaseUidFromIdToken(opts.firebaseIdToken);
    const uid = opts.authorUid?.trim() || extracted || '';
    if (!uid) {
      throw new Error('تعذر قراءة معرف المستخدم (UID) من رمز Firebase.');
    }
    return { bearer: opts.firebaseIdToken, uid };
  }
  throw new Error('يتطلب الوصول إلى Firestore تسجيل الدخول بحساب Google المعتمد أو إعداد Service Account.');
}

export interface CloudSchoolMetaRecord {
  latestBackupId: string;
  latestChecksum: string;
  recordCount: number;
  updatedByUid: string;
  updateTime: string | null;
}

export interface FirestoreBackupListItem {
  backupId: string;
  filename: string;
  checksum: string;
  recordCount: number;
  sizeBytes: number;
  academicYear: string;
  authorUid: string;
  createdAt: string;
}

export async function getCloudSchoolMetaFromFirestore(opts: {
  firebaseIdToken?: string;
  serviceAccountJson?: string;
  databaseId?: string;
}): Promise<CloudSchoolMetaRecord | null> {
  const cfg = readFirebaseConfig();
  if (!cfg.projectId) {
    throw new Error('معرف مشروع Firebase غير متوفر.');
  }
  const databaseId = opts.databaseId?.trim() || cfg.firestoreDatabaseId;
  const { bearer } = await resolveFirestoreAuthBearer(opts);

  const metaUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    cfg.projectId
  )}/databases/${encodeURIComponent(databaseId)}/documents/schoolMeta/latest?key=${encodeURIComponent(
    cfg.apiKey
  )}`;

  const resp = await fetch(metaUrl, {
    headers: { Authorization: `Bearer ${bearer}` },
  });

  if (resp.status === 404) {
    return null;
  }
  if (!resp.ok) {
    const err = (await resp.json().catch(() => ({}))) as { error?: { message?: string } };
    throw new Error(err?.error?.message || `تعذر قراءة بيانات المزامنة من Firestore (رمز ${resp.status}).`);
  }

  const docJson = (await resp.json()) as {
    fields?: Record<string, Record<string, unknown>>;
    updateTime?: string;
  };
  const f = docJson.fields || {};
  const latestBackupId = String(fromFirestoreValue(f.latestBackupId) || '');
  if (!latestBackupId) return null;

  return {
    latestBackupId,
    latestChecksum: String(fromFirestoreValue(f.latestChecksum) || ''),
    recordCount: Number(fromFirestoreValue(f.recordCount) || 0),
    updatedByUid: String(fromFirestoreValue(f.updatedByUid) || ''),
    updateTime: docJson.updateTime || null,
  };
}

export async function listCloudBackupsFromFirestore(opts: {
  firebaseIdToken?: string;
  serviceAccountJson?: string;
  databaseId?: string;
  pageSize?: number;
}): Promise<FirestoreBackupListItem[]> {
  const cfg = readFirebaseConfig();
  if (!cfg.projectId) {
    throw new Error('معرف مشروع Firebase غير متوفر.');
  }
  const databaseId = opts.databaseId?.trim() || cfg.firestoreDatabaseId;
  const { bearer } = await resolveFirestoreAuthBearer(opts);

  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    cfg.projectId
  )}/databases/${encodeURIComponent(databaseId)}/documents/cloudBackups?pageSize=${Math.min(
    50,
    Math.max(1, opts.pageSize || 25)
  )}&key=${encodeURIComponent(cfg.apiKey)}`;

  const resp = await fetch(url, {
    headers: { Authorization: `Bearer ${bearer}` },
  });
  if (resp.status === 404) {
    return [];
  }
  if (!resp.ok) {
    const err = (await resp.json().catch(() => ({}))) as { error?: { message?: string } };
    throw new Error(err?.error?.message || `تعذر جلب قائمة النسخ من Firestore (رمز ${resp.status}).`);
  }

  const data = (await resp.json()) as {
    documents?: Array<{
      name?: string;
      createTime?: string;
      updateTime?: string;
      fields?: Record<string, Record<string, unknown>>;
    }>;
  };
  const docs = Array.isArray(data.documents) ? data.documents : [];
  return docs
    .map((d) => {
      const f = d.fields || {};
      return {
        backupId: String(fromFirestoreValue(f.backupId) || d.name?.split('/').pop() || ''),
        filename: String(fromFirestoreValue(f.filename) || 'cloud-backup.db'),
        checksum: String(fromFirestoreValue(f.checksum) || ''),
        recordCount: Number(fromFirestoreValue(f.recordCount) || 0),
        sizeBytes: Number(fromFirestoreValue(f.sizeBytes) || 0),
        academicYear: String(fromFirestoreValue(f.academicYear) || ''),
        authorUid: String(fromFirestoreValue(f.authorUid) || ''),
        createdAt: String(d.createTime || d.updateTime || ''),
      };
    })
    .filter((item) => item.backupId.length > 0 && item.sizeBytes > 0)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function downloadCloudBackupFromFirestore(opts: {
  backupId: string;
  firebaseIdToken?: string;
  serviceAccountJson?: string;
  databaseId?: string;
}): Promise<{
  backupId: string;
  filename: string;
  checksum: string;
  recordCount: number;
  sizeBytes: number;
  academicYear: string;
  buffer: Buffer;
}> {
  const cfg = readFirebaseConfig();
  if (!cfg.projectId) {
    throw new Error('معرف مشروع Firebase غير متوفر.');
  }
  const safeDocId = opts.backupId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
  if (!safeDocId) {
    throw new Error('معرف النسخة السحابية غير صالح.');
  }
  const databaseId = opts.databaseId?.trim() || cfg.firestoreDatabaseId;
  const { bearer } = await resolveFirestoreAuthBearer(opts);

  const docUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    cfg.projectId
  )}/databases/${encodeURIComponent(databaseId)}/documents/cloudBackups/${encodeURIComponent(
    safeDocId
  )}?key=${encodeURIComponent(cfg.apiKey)}`;

  const resp = await fetch(docUrl, {
    headers: { Authorization: `Bearer ${bearer}` },
  });
  if (!resp.ok) {
    const err = (await resp.json().catch(() => ({}))) as { error?: { message?: string } };
    throw new Error(err?.error?.message || `تعذر تنزيل النسخة السحابية من Firestore (رمز ${resp.status}).`);
  }

  const docJson = (await resp.json()) as { fields?: Record<string, Record<string, unknown>> };
  const f = docJson.fields || {};
  const b64 = String(fromFirestoreValue(f.encryptedPayload) || '');
  const checksum = String(fromFirestoreValue(f.checksum) || '');
  const filename = String(fromFirestoreValue(f.filename) || `${safeDocId}.db`);
  const recordCount = Number(fromFirestoreValue(f.recordCount) || 0);
  const sizeBytes = Number(fromFirestoreValue(f.sizeBytes) || 0);
  const academicYear = String(fromFirestoreValue(f.academicYear) || '');

  if (!b64) {
    throw new Error('النسخة السحابية في Firestore لا تحتوي على بيانات قاعدة البيانات.');
  }

  const compressedBuf = Buffer.from(b64, 'base64');
  let rawBuf: Buffer;
  try {
    rawBuf = zlib.gunzipSync(compressedBuf);
  } catch {
    // Support uncompressed fallback if ever stored raw
    rawBuf = compressedBuf;
  }

  const computedSha = crypto.createHash('sha256').update(rawBuf).digest('hex');
  if (checksum && computedSha !== checksum) {
    throw new Error('فشل التحقق من تطابق البصمة الرقمية (SHA-256) للنسخة السحابية.');
  }

  return {
    backupId: safeDocId,
    filename,
    checksum: computedSha,
    recordCount,
    sizeBytes: rawBuf.length || sizeBytes,
    academicYear,
    buffer: rawBuf,
  };
}

export async function uploadCloudSnapshotToFirestore(params: {
  backupId: string;
  filename: string;
  checksum: string;
  recordCount: number;
  sizeBytes: number;
  academicYear: string;
  encryptedPayloadBase64: string;
  authorUid?: string;
  firebaseIdToken?: string;
  serviceAccountJson?: string;
  databaseId?: string;
}): Promise<{ ok: boolean; documentPath: string }> {
  const cfg = readFirebaseConfig();
  if (!cfg.projectId) {
    throw new Error('معرف مشروع Firebase غير متوفر.');
  }
  const databaseId = params.databaseId?.trim() || cfg.firestoreDatabaseId;
  const { bearer, uid } = await resolveFirestoreAuthBearer({
    firebaseIdToken: params.firebaseIdToken,
    serviceAccountJson: params.serviceAccountJson,
    authorUid: params.authorUid,
  });

  if (params.encryptedPayloadBase64.length > 780_000) {
    throw new Error(
      'حجم النسخة المضغوطة يتجاوز حد مستند Firestore الواحد (800KB). يرجى استخدام Amazon S3 / Cloudflare R2 أو Google Drive للنسخ كبيرة الحجم.'
    );
  }

  const safeDocId = params.backupId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
  const docUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    cfg.projectId
  )}/databases/${encodeURIComponent(databaseId)}/documents/cloudBackups/${encodeURIComponent(
    safeDocId
  )}?key=${encodeURIComponent(cfg.apiKey)}`;

  const payload = {
    fields: {
      backupId: toFirestoreValue(safeDocId),
      filename: toFirestoreValue(params.filename.slice(0, 200)),
      checksum: toFirestoreValue(params.checksum),
      recordCount: toFirestoreValue(params.recordCount),
      sizeBytes: toFirestoreValue(params.sizeBytes),
      academicYear: toFirestoreValue(params.academicYear.slice(0, 50)),
      encryptedPayload: toFirestoreValue(params.encryptedPayloadBase64),
      authorUid: toFirestoreValue(uid),
    },
  };

  const resp = await fetch(docUrl, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${bearer}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });

  if (!resp.ok) {
    const err = (await resp.json().catch(() => ({}))) as { error?: { message?: string } };
    throw new Error(err?.error?.message || `فشل حفظ النسخة السحابية في Firestore (رمز ${resp.status}).`);
  }

  // Update schoolMeta/latest pointer
  const metaUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    cfg.projectId
  )}/databases/${encodeURIComponent(databaseId)}/documents/schoolMeta/latest?key=${encodeURIComponent(
    cfg.apiKey
  )}`;
  const metaResp = await fetch(metaUrl, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${bearer}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      fields: {
        latestBackupId: toFirestoreValue(safeDocId),
        latestChecksum: toFirestoreValue(params.checksum),
        recordCount: toFirestoreValue(params.recordCount),
        updatedByUid: toFirestoreValue(uid),
      },
    }),
  });
  if (!metaResp.ok) {
    const err = (await metaResp.json().catch(() => ({}))) as { error?: { message?: string } };
    console.warn('Firestore schoolMeta/latest update warning:', err?.error?.message || metaResp.status);
  }

  return {
    ok: true,
    documentPath: `projects/${cfg.projectId}/databases/${databaseId}/documents/cloudBackups/${safeDocId}`,
  };
}

export async function sendFcmHttpV1Push(params: {
  serviceAccountJson: string;
  tokens: string[];
  title: string;
  body: string;
  url?: string;
  tag?: string;
  notificationId?: string;
  navigationTarget?: string;
}): Promise<{ sent: number; failed: number; unregisteredTokens: string[] }> {
  const realTokens = Array.from(
    new Set(
      params.tokens
        .map((t) => String(t || '').trim())
        .filter((t) => t.length > 20 && !t.startsWith('web_notif_'))
    )
  );
  if (realTokens.length === 0) {
    return { sent: 0, failed: 0, unregisteredTokens: [] };
  }

  let projectId = readFirebaseConfig().projectId;
  try {
    const parsedSa = JSON.parse(params.serviceAccountJson) as ServiceAccountJson;
    if (parsedSa.project_id) {
      projectId = parsedSa.project_id;
    }
  } catch {
    return { sent: 0, failed: realTokens.length, unregisteredTokens: [] };
  }
  if (!projectId) {
    return { sent: 0, failed: realTokens.length, unregisteredTokens: [] };
  }

  const accessToken = await getServiceAccountAccessTokenForScopes(params.serviceAccountJson, [
    'https://www.googleapis.com/auth/firebase.messaging',
  ]);

  let sent = 0;
  let failed = 0;
  const unregisteredTokens: string[] = [];
  const fcmUrl = `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/messages:send`;

  for (const token of realTokens) {
    try {
      const resp = await fetch(fcmUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          message: {
            token,
            notification: {
              title: params.title,
              body: params.body,
            },
            data: {
              title: params.title,
              body: params.body,
              url: params.url || '/',
              tag: params.tag || params.notificationId || 'almuntadhar_push',
              navigationTarget: params.navigationTarget || 'home',
              notificationId: params.notificationId || '',
            },
            webpush: {
              headers: {
                Urgency: 'high',
              },
              notification: {
                title: params.title,
                body: params.body,
                icon: '/icon-192.png',
                badge: '/favicon.png',
                dir: 'rtl',
                lang: 'ar',
              },
              fcm_options: {
                link: params.url || '/',
              },
            },
          },
        }),
      });
      if (resp.ok) {
        sent += 1;
      } else {
        failed += 1;
        const errJson = (await resp.json().catch(() => ({}))) as {
          error?: { status?: string; details?: Array<{ errorCode?: string }> };
        };
        const isUnregistered =
          errJson?.error?.status === 'NOT_FOUND' ||
          errJson?.error?.details?.some((d) => d.errorCode === 'UNREGISTERED');
        if (isUnregistered) {
          unregisteredTokens.push(token);
        }
      }
    } catch {
      failed += 1;
    }
  }

  return { sent, failed, unregisteredTokens };
}

