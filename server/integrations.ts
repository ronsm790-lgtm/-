import crypto from 'node:crypto';
import net from 'node:net';
import tls from 'node:tls';
import { getDb } from './db.ts';
import { readFirebaseConfig, testFirestoreRestConnection } from './firestoreVault.ts';
import { testPostgresConnection } from './pgCloudStore.ts';
import {
  deleteServiceSecrets,
  getEncryptedSecret,
  hasEncryptedSecret,
  maskSecretValue,
  setEncryptedSecret,
  validateExternalServiceUrl,
} from './secretVault.ts';

export type IntegrationServiceId =
  | 'firestore'
  | 'firebase_auth'
  | 'postgresql'
  | 'google_drive'
  | 's3_storage'
  | 'google_sheets'
  | 'email_smtp'
  | 'monitoring_webhook';

export type IntegrationStatus =
  | 'connected'
  | 'incomplete'
  | 'auth_required'
  | 'failed'
  | 'unavailable'
  | 'not_implemented';

export interface IntegrationFieldDescriptor {
  key: string;
  label: string;
  type: 'text' | 'number' | 'password' | 'textarea' | 'boolean';
  secret?: boolean;
  required?: boolean;
  placeholder?: string;
  helpText?: string;
}

export interface IntegrationDescriptor {
  serviceId: IntegrationServiceId;
  name: string;
  category: 'database' | 'auth' | 'storage' | 'notifications' | 'monitoring';
  purpose: string;
  billingNotice: string | null;
  instructions: string[];
  fields: IntegrationFieldDescriptor[];
}

export interface IntegrationServiceView extends IntegrationDescriptor {
  enabled: boolean;
  status: IntegrationStatus;
  config: Record<string, string | boolean>;
  secretStatus: Record<string, { configured: boolean; maskedPreview: string }>;
  projectId?: string;
  endpoint?: string;
  bucket?: string;
  lastTestedAt: string | null;
  lastSuccessAt: string | null;
  lastError: string;
  updatedAt: string | null;
}

const SERVICE_CATALOG: IntegrationDescriptor[] = [
  {
    serviceId: 'firestore',
    name: 'Firebase Firestore (قاعدة البيانات والمزامنة السحابية)',
    category: 'database',
    purpose: 'تخزين ومزامنة الإعلانات والملاحظات وإعدادات المدرسة ونسخ الطوارئ المشفرة سحابياً عبر الأجهزة.',
    billingNotice: 'متاح ضمن الباقة المجانية (Spark) بحدود استخدام يومية؛ الترقية إلى Blaze تتطلب بطاقة دفع ولا تُفعّل تلقائياً.',
    instructions: [
      'تم ربط المشروع تلقائياً بمعرف المشروع gen-lang-client-0956753409 وقاعدة البيانات السحابية المخصصة.',
      'تتم المزامنة الآمنة فورياً عند دخول المدير بحساب Google المعتمد.',
      'اختياري: للرفع السحابي التلقائي من الخادم على مدار الساعة دون متصفح مفتوح، أضف ملف Service Account JSON (يتطلب مشروع Google Cloud مملوكاً بصلاحية datastore.user).',
    ],
    fields: [
      { key: 'databaseId', label: 'معرف قاعدة Firestore', type: 'text', required: true, placeholder: 'ai-studio-9f7eefd9-7087-44d3-93db-f50047e91a33' },
      { key: 'autoSnapshotSync', label: 'مزامنة اللقطات المشفرة تلقائياً عند النسخ الاحتياطي', type: 'boolean' },
      { key: 'serviceAccountJson', label: 'ملف Service Account JSON (اختياري للخادم)', type: 'textarea', secret: true, placeholder: '{"type":"service_account",...}' },
    ],
  },
  {
    serviceId: 'firebase_auth',
    name: 'Firebase Authentication و تسجيل الدخول عبر Google',
    category: 'auth',
    purpose: 'التحقق من هوية المدراء والمشرفين عبر زر المتابعة باستخدام Google وتطبيق صلاحيات الوصول.',
    billingNotice: 'مصادقة Google مجانية بالكامل في Firebase Authentication.',
    instructions: [
      'يستخدم النظام إعدادات OAuth Client و Identity Toolkit المربوطة بالمشروع.',
      'يمكنك إدارة الحسابات المخولة وقبول أو رفض طلبات الدخول من قسم إعدادات مصادقة Google.',
      'أضف نطاق الاستضافة الفعلي في Firebase Console -> Authentication -> Settings -> Authorized domains عند النشر على نطاق مخصص.',
    ],
    fields: [
      { key: 'allowedDomains', label: 'نطاقات البريد المسموح بها تلقائياً (اختياري، مفصولة بفاصلة)', type: 'text', placeholder: 'gmail.com' },
      { key: 'requireAdminApproval', label: 'اشتراط موافقة المالك لأي حساب Google جديد', type: 'boolean' },
    ],
  },
  {
    serviceId: 'postgresql',
    name: 'PostgreSQL / Cloud SQL / Neon / Supabase (قاعدة علائقية دائمة)',
    category: 'database',
    purpose: 'تشغيل وحفظ جميع جداول الطلاب والدرجات والغياب والحسابات في قاعدة بيانات PostgreSQL سحابية دائمة مستقلة عن الحاوية.',
    billingNotice: 'تتوفر باقات مجانية في Neon و Supabase؛ أما Google Cloud SQL فيتطلب تفعيل الفوترة. لن يتم تفعيل أي مورد مدفوع تلقائياً.',
    instructions: [
      'أنشئ قاعدة PostgreSQL في مزود سحابي دائم (مثل Neon أو Supabase أو Cloud SQL).',
      'أدخل بيانات الاتصال أو رابط Connection URI واضغط «اختبار الاتصال».',
      'بعد نجاح الاختبار يمكنك ترحيل جميع بيانات SQLite الحالية بضغطة زر دون فقدان أي سجل.',
    ],
    fields: [
      { key: 'connectionString', label: 'رابط الاتصال المباشر (اختياري بدلاً من الحقول المنفصلة)', type: 'password', secret: true, placeholder: 'postgresql://user:pass@host:5432/dbname?sslmode=require' },
      { key: 'host', label: 'عنوان الخادم (Host)', type: 'text', placeholder: 'db.example.neon.tech' },
      { key: 'port', label: 'المنفذ (Port)', type: 'number', placeholder: '5432' },
      { key: 'database', label: 'اسم قاعدة البيانات', type: 'text', placeholder: 'almuntadhar_school' },
      { key: 'user', label: 'اسم المستخدم', type: 'text', placeholder: 'postgres' },
      { key: 'password', label: 'كلمة المرور السرية', type: 'password', secret: true, placeholder: '••••••••' },
      { key: 'ssl', label: 'استخدام اتصال SSL مشفر', type: 'boolean' },
    ],
  },
  {
    serviceId: 's3_storage',
    name: 'التخزين السحابي المستقل (GCS / Cloudflare R2 / Amazon S3 / Backblaze B2)',
    category: 'storage',
    purpose: 'حفظ نسخ احتياطية مستقلة ومشفرة في حاوية تخزين سحابية خارجية (Google Cloud Storage عبر مفاتيح HMAC، أو Cloudflare R2، أو Backblaze B2، أو Amazon S3) مقاومة لفقدان الخادم.',
    billingNotice: 'تقدم Cloudflare R2 و Backblaze B2 باقات مجانية (10GB)؛ بينما Google Cloud Storage و AWS S3 قد يتطلبان تفعيل الفوترة بعد الباقة المجانية. تُخزن المفاتيح مشفرة على الخادم فقط.',
    instructions: [
      'أنشئ حاوية خاصة (Private Bucket) في Google Cloud Storage (مع تفعيل Interoperability HMAC Keys) أو Cloudflare R2 أو Backblaze B2 أو Amazon S3.',
      'أنشئ مفتاح API بصلاحية القراءة والكتابة على هذه الحاوية فقط.',
      'أدخل Endpoint (مثل https://storage.googleapis.com لـ GCS) والمنطقة واسم الحاوية والمفاتيح ثم اضغط «اختبار الاتصال».',
    ],
    fields: [
      { key: 'providerHint', label: 'اسم المزود (Cloudflare R2 / GCS / S3 / B2)', type: 'text', placeholder: 'Cloudflare R2' },
      { key: 'endpoint', label: 'نقطة النهاية (S3 Endpoint URL)', type: 'text', required: true, placeholder: 'https://<accountid>.r2.cloudflarestorage.com أو https://storage.googleapis.com' },
      { key: 'region', label: 'المنطقة (Region)', type: 'text', required: true, placeholder: 'auto أو us-east-1' },
      { key: 'bucket', label: 'اسم الحاوية (Bucket Name)', type: 'text', required: true, placeholder: 'almuntadhar-backups' },
      { key: 'prefix', label: 'المجلد البادئ (Prefix)', type: 'text', placeholder: 'school-backups/' },
      { key: 'accessKeyId', label: 'Access Key ID', type: 'password', secret: true, required: true, placeholder: 'AKIA... أو GOOG...' },
      { key: 'secretAccessKey', label: 'Secret Access Key', type: 'password', secret: true, required: true, placeholder: '••••••••' },
    ],
  },
  {
    serviceId: 'google_drive',
    name: 'Google Drive (مخزن النسخ الاحتياطي الشخصي للمدير)',
    category: 'storage',
    purpose: 'رفع النسخ الاحتياطية الموثقة لقاعدة البيانات تلقائياً إلى مجلد مخصص في حساب Google Drive الشخصي لمدير المدرسة واستعادتها عند تغيير الجهاز أو إعادة التثبيت.',
    billingNotice: 'مجاني باستخدام مساحة Google Drive الخاصة بحساب المدير (15GB مجاناً).',
    instructions: [
      'اضغط «ربط حساب Google للنسخ الاحتياطي» لمنح صلاحية drive.file بشكل مستقل عن تسجيل الدخول.',
      'يتم حفظ النسخ في مجلد المدرسة المخصص دون حذف النسخ السابقة عند فصل الحساب.',
      'اختياري (للرفع الآلي على مدار 24 ساعة حتى عند إغلاق المتصفح): أدخل OAuth Refresh Token لخادم المدرسة.',
    ],
    fields: [
      { key: 'folderLabel', label: 'اسم مجلد النسخ في Google Drive', type: 'text', placeholder: 'إعدادية المنتظر للبنين - النسخ الاحتياطية' },
      { key: 'connectedGoogleEmail', label: 'حساب Google المرتبط حالياً', type: 'text', placeholder: 'يُملأ تلقائياً عند الربط' },
      { key: 'driveFolderId', label: 'معرف مجلد Drive المكتشف (اختياري)', type: 'text', placeholder: 'يُكتشف تلقائياً' },
      { key: 'oauthClientId', label: 'OAuth Client ID للجدولة الخلفية (اختياري)', type: 'password', secret: true, placeholder: 'xxxx.apps.googleusercontent.com' },
      { key: 'oauthClientSecret', label: 'OAuth Client Secret للجدولة الخلفية (اختياري)', type: 'password', secret: true, placeholder: 'GOCSPX-...' },
      { key: 'oauthRefreshToken', label: 'OAuth Refresh Token للجدولة الخلفية (اختياري)', type: 'password', secret: true, placeholder: '1//...' },
    ],
  },
  {
    serviceId: 'google_sheets',
    name: 'Google Sheets (مزامنة قوائم الطلبة)',
    category: 'storage',
    purpose: 'تصدير وقراءة جداول بيانات الطلبة مباشرة عبر Google Sheets API.',
    billingNotice: 'مجاني عبر حساب Google Workspace / Gmail الشخصي.',
    instructions: [
      'يعتمد على مصادقة OAuth من جانب المتصفح بنطاق spreadsheets.',
      'لا تُخزن رموز OAuth في المتصفح وتنتهي تلقائياً عند تسجيل الخروج.',
    ],
    fields: [
      { key: 'defaultSpreadsheetId', label: 'معرف الجدول الافتراضي (Spreadsheet ID)', type: 'text', placeholder: '1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms' },
    ],
  },
  {
    serviceId: 'email_smtp',
    name: 'خدمة إشعارات البريد الإلكتروني (Resend / SMTP)',
    category: 'notifications',
    purpose: 'إرسال تنبيهات فورية إلى إدارة المدرسة عند فشل النسخ الاحتياطي أو حدوث محاولات دخول مريبة.',
    billingNotice: 'توفر خدمة Resend خطة مجانية (حتى 3000 رسالة شهرياً) دون بطاقة؛ أو استخدم خادم SMTP الخاص بك.',
    instructions: [
      'اختر المزود (Resend API أو خادم SMTP مباشر).',
      'أدخل مفتاح Resend API أو بيانات خادم SMTP وبريد المستلم الإداري ثم اضغط اختبار الاتصال.',
    ],
    fields: [
      { key: 'provider', label: 'نوع المزود (resend أو smtp)', type: 'text', placeholder: 'resend' },
      { key: 'fromEmail', label: 'بريد المرسل (From)', type: 'text', placeholder: 'alerts@school.edu.iq' },
      { key: 'alertEmail', label: 'بريد استلام تنبيهات الإدارة', type: 'text', required: true, placeholder: 'ronsm799@gmail.com' },
      { key: 'resendApiKey', label: 'مفتاح Resend API Key', type: 'password', secret: true, placeholder: 're_...' },
      { key: 'smtpHost', label: 'مضيف SMTP (عند اختيار smtp)', type: 'text', placeholder: 'smtp.gmail.com' },
      { key: 'smtpPort', label: 'منفذ SMTP', type: 'number', placeholder: '465' },
    ],
  },
  {
    serviceId: 'monitoring_webhook',
    name: 'خدمة المراقبة والسجلات الخارجية (Monitoring Webhook)',
    category: 'monitoring',
    purpose: 'إرسال تنبيهات صحة النظام، فشل النسخ الاحتياطي، ومحاولات استعادة الكوارث إلى منصة مراقبة خارجية (Discord / Slack / Webhook).',
    billingNotice: 'مجاني عبر Webhooks القياسية.',
    instructions: [
      'أنشئ Incoming Webhook في نظام المراقبة أو قناة الإدارة الخاصة بك.',
      'أدخل رابط HTTPS الخارجي واضغط «اختبار الاتصال» لإرسال نبضة تحقق فورية.',
    ],
    fields: [
      { key: 'webhookUrl', label: 'رابط Webhook الآمن (HTTPS)', type: 'password', secret: true, required: true, placeholder: 'https://hooks.example.com/services/...' },
      { key: 'notifyOnBackupFail', label: 'تنبيه عند فشل النسخ الاحتياطي', type: 'boolean' },
      { key: 'notifyOnSecurityAlert', label: 'تنبيه عند محاولات الدخول المرفوضة', type: 'boolean' },
    ],
  },
];

function ensureDefaultIntegrationRows(): void {
  const db = getDb();
  const stmt = db.prepare(`
    INSERT OR IGNORE INTO integration_configs (service_id, enabled, status, config_json)
    VALUES (?, ?, ?, ?)
  `);
  const fbCfg = readFirebaseConfig();
  stmt.run(
    'firestore',
    fbCfg.projectId ? 1 : 0,
    fbCfg.projectId ? 'connected' : 'incomplete',
    JSON.stringify({ databaseId: fbCfg.firestoreDatabaseId, autoSnapshotSync: true })
  );
  stmt.run(
    'firebase_auth',
    fbCfg.apiKey ? 1 : 0,
    fbCfg.apiKey ? 'connected' : 'incomplete',
    JSON.stringify({ allowedDomains: 'gmail.com', requireAdminApproval: true })
  );
  stmt.run(
    'postgresql',
    process.env.DATABASE_URL || process.env.PGHOST ? 1 : 0,
    process.env.DATABASE_URL || process.env.PGHOST ? 'incomplete' : 'incomplete',
    JSON.stringify({
      host: process.env.PGHOST || '',
      port: process.env.PGPORT || '5432',
      database: process.env.PGDATABASE || '',
      user: process.env.PGUSER || '',
      ssl: true,
    })
  );
  stmt.run('s3_storage', 0, 'incomplete', JSON.stringify({ providerHint: 'Cloudflare R2', region: 'auto', prefix: 'school-backups/' }));
  stmt.run('google_drive', 0, 'auth_required', JSON.stringify({ folderLabel: 'إعدادية المنتظر للبنين - النسخ الاحتياطية' }));
  stmt.run('google_sheets', 0, 'auth_required', JSON.stringify({ defaultSpreadsheetId: '' }));
  stmt.run(
    'email_smtp',
    0,
    'incomplete',
    JSON.stringify({ provider: 'resend', alertEmail: 'ronsm799@gmail.com', smtpPort: '465' })
  );
  stmt.run(
    'monitoring_webhook',
    0,
    'incomplete',
    JSON.stringify({ notifyOnBackupFail: true, notifyOnSecurityAlert: true })
  );
}

export function listIntegrationServices(): IntegrationServiceView[] {
  ensureDefaultIntegrationRows();
  const db = getDb();
  const rows = db
    .prepare('SELECT * FROM integration_configs')
    .all() as Array<Record<string, unknown>>;
  const rowById = new Map(rows.map((r) => [String(r.service_id), r]));
  const fbCfg = readFirebaseConfig();

  return SERVICE_CATALOG.map((desc) => {
    const row = rowById.get(desc.serviceId);
    let config: Record<string, string | boolean> = {};
    try {
      config = row?.config_json ? JSON.parse(String(row.config_json)) : {};
    } catch {
      config = {};
    }

    const secretStatus: Record<string, { configured: boolean; maskedPreview: string }> = {};
    for (const f of desc.fields) {
      if (f.secret) {
        const val = getEncryptedSecret(desc.serviceId, f.key);
        secretStatus[f.key] = {
          configured: Boolean(val),
          maskedPreview: val ? maskSecretValue(val) : '',
        };
      }
    }

    // Check env overrides for PostgreSQL
    if (desc.serviceId === 'postgresql' && process.env.PGPASSWORD && !secretStatus.password?.configured) {
      secretStatus.password = { configured: true, maskedPreview: '••••(env)' };
    }
    if (desc.serviceId === 'postgresql' && process.env.DATABASE_URL && !secretStatus.connectionString?.configured) {
      secretStatus.connectionString = { configured: true, maskedPreview: '••••(env)' };
    }

    return {
      ...desc,
      enabled: Boolean(row?.enabled),
      status: (row?.status as IntegrationStatus) || 'incomplete',
      config,
      secretStatus,
      projectId:
        desc.serviceId === 'firestore' || desc.serviceId === 'firebase_auth'
          ? fbCfg.projectId
          : undefined,
      endpoint:
        desc.serviceId === 'postgresql'
          ? String(config.host || '')
          : desc.serviceId === 's3_storage'
            ? String(config.endpoint || '')
            : desc.serviceId === 'firestore'
              ? `firestore.googleapis.com (${config.databaseId || fbCfg.firestoreDatabaseId})`
              : undefined,
      bucket:
        desc.serviceId === 's3_storage'
          ? String(config.bucket || '')
          : desc.serviceId === 'firestore'
            ? fbCfg.storageBucket
            : undefined,
      lastTestedAt: row?.last_tested_at ? String(row.last_tested_at) : null,
      lastSuccessAt: row?.last_success_at ? String(row.last_success_at) : null,
      lastError: String(row?.last_error || ''),
      updatedAt: row?.updated_at ? String(row.updated_at) : null,
    };
  });
}

export function saveIntegrationConfig(
  serviceId: IntegrationServiceId,
  body: Record<string, unknown> & {
    enabled?: boolean;
    config?: Record<string, unknown>;
    secrets?: Record<string, string>;
  },
  actorUsername: string
): IntegrationServiceView {
  ensureDefaultIntegrationRows();
  const desc = SERVICE_CATALOG.find((s) => s.serviceId === serviceId);
  if (!desc) {
    throw new Error('الخدمة الخارجية المطلوبة غير معروفة.');
  }

  const db = getDb();
  const existing = db
    .prepare('SELECT * FROM integration_configs WHERE service_id = ?')
    .get(serviceId) as Record<string, unknown> | undefined;
  let currentCfg: Record<string, string | boolean> = {};
  try {
    currentCfg = existing?.config_json ? JSON.parse(String(existing.config_json)) : {};
  } catch {
    currentCfg = {};
  }

  const configSource: Record<string, unknown> =
    body.config && typeof body.config === 'object' ? body.config : body;

  const nextCfg: Record<string, string | boolean> = { ...currentCfg };
  for (const field of desc.fields) {
    if (field.secret) {
      const incomingSecret =
        body.secrets?.[field.key] ?? body.config?.[field.key] ?? body[field.key];
      if (typeof incomingSecret === 'string' && incomingSecret.trim().length > 0) {
        if (field.key === 'webhookUrl') {
          validateExternalServiceUrl(incomingSecret, { requireHttps: true });
        }
        setEncryptedSecret(serviceId, field.key, incomingSecret.trim());
      }
      continue;
    }

    if (configSource && Object.prototype.hasOwnProperty.call(configSource, field.key)) {
      const val = configSource[field.key];
      if (field.type === 'boolean') {
        nextCfg[field.key] = Boolean(val);
      } else {
        const strVal = String(val ?? '').trim();
        if (field.key === 'endpoint' && strVal) {
          validateExternalServiceUrl(strVal);
        }
        nextCfg[field.key] = strVal;
      }
    }
  }

  const enabled = body.enabled !== undefined ? (body.enabled ? 1 : 0) : Number(existing?.enabled ?? 1);
  db.prepare(`
    UPDATE integration_configs
    SET enabled = ?, config_json = ?, updated_by = ?, updated_at = datetime('now')
    WHERE service_id = ?
  `).run(enabled, JSON.stringify(nextCfg), actorUsername, serviceId);

  return listIntegrationServices().find((s) => s.serviceId === serviceId)!;
}

export function disconnectIntegrationService(
  serviceId: IntegrationServiceId,
  actorUsername: string
): IntegrationServiceView {
  ensureDefaultIntegrationRows();
  const desc = SERVICE_CATALOG.find((s) => s.serviceId === serviceId);
  if (!desc) throw new Error('الخدمة غير موجودة.');

  deleteServiceSecrets(serviceId);
  const nextStatus: IntegrationStatus =
    serviceId === 'google_drive' || serviceId === 'google_sheets' ? 'auth_required' : 'incomplete';

  let nextConfigJson = '{}';
  if (serviceId === 'google_drive') {
    const existingRow = getDb()
      .prepare('SELECT config_json FROM integration_configs WHERE service_id = ?')
      .get(serviceId) as { config_json?: string } | undefined;
    try {
      const prevCfg = existingRow?.config_json ? JSON.parse(String(existingRow.config_json)) : {};
      nextConfigJson = JSON.stringify({
        folderLabel: prevCfg.folderLabel || 'إعدادية المنتظر للبنين - النسخ الاحتياطية',
        driveFolderId: prevCfg.driveFolderId || '',
      });
    } catch {
      nextConfigJson = JSON.stringify({ folderLabel: 'إعدادية المنتظر للبنين - النسخ الاحتياطية' });
    }
  }

  getDb()
    .prepare(`
      UPDATE integration_configs
      SET enabled = 0, status = ?, config_json = ?, last_error = '', updated_by = ?, updated_at = datetime('now')
      WHERE service_id = ?
    `)
    .run(nextStatus, nextConfigJson, actorUsername, serviceId);

  return listIntegrationServices().find((s) => s.serviceId === serviceId)!;
}

function sha256Hex(data: string | Buffer): string {
  return crypto.createHash('sha256').update(data).digest('hex');
}

function hmacSha256(key: Buffer | string, data: string): Buffer {
  return crypto.createHmac('sha256', key).update(data, 'utf8').digest();
}

function getSigV4Key(secretKey: string, dateStamp: string, region: string, service: string): Buffer {
  const kDate = hmacSha256(`AWS4${secretKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, region);
  const kService = hmacSha256(kRegion, service);
  return hmacSha256(kService, 'aws4_request');
}

async function signedS3Request(params: {
  method: 'GET' | 'PUT';
  endpoint: string;
  region: string;
  bucket: string;
  objectKey?: string;
  queryString?: string;
  accessKeyId: string;
  secretAccessKey: string;
  body?: Buffer;
  contentType?: string;
}): Promise<globalThis.Response> {
  const baseUrl = validateExternalServiceUrl(params.endpoint);
  const host = baseUrl.host;
  const region = params.region.trim() || 'us-east-1';
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const cleanKey = params.objectKey ? `/${params.objectKey.replace(/^\/+/, '')}` : '';
  const canonicalUri = `/${encodeURIComponent(params.bucket).replace(/%2F/g, '/')}${cleanKey
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/')}`;
  const canonicalQuery = params.queryString || '';
  const payloadHash = sha256Hex(params.body ?? '');

  const headersMap: Record<string, string> = {
    host,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
  };
  if (params.contentType) {
    headersMap['content-type'] = params.contentType;
  }

  const sortedKeys = Object.keys(headersMap).sort();
  const canonicalHeaders = sortedKeys.map((k) => `${k}:${headersMap[k]}\n`).join('');
  const signedHeaders = sortedKeys.join(';');
  const canonicalRequest = [
    params.method,
    canonicalUri,
    canonicalQuery,
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');

  const credentialScope = `${dateStamp}/${region}/s3/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join('\n');

  const signingKey = getSigV4Key(params.secretAccessKey, dateStamp, region, 's3');
  const signature = crypto.createHmac('sha256', signingKey).update(stringToSign, 'utf8').digest('hex');
  const authHeader = `AWS4-HMAC-SHA256 Credential=${params.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

  const targetUrl = `${baseUrl.origin}${canonicalUri}${canonicalQuery ? `?${canonicalQuery}` : ''}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    return await fetch(targetUrl, {
      method: params.method,
      headers: {
        ...headersMap,
        Authorization: authHeader,
      },
      body: params.body ? new Uint8Array(params.body) : undefined,
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

export function getPostgresConfigFromVault() {
  const svc = listIntegrationServices().find((s) => s.serviceId === 'postgresql');
  const cfg = svc?.config || {};
  const connectionString =
    getEncryptedSecret('postgresql', 'connectionString') || process.env.DATABASE_URL || '';
  const password = getEncryptedSecret('postgresql', 'password') || process.env.PGPASSWORD || '';
  return {
    enabled: Boolean(svc?.enabled),
    connectionString: connectionString || undefined,
    host: String(cfg.host || process.env.PGHOST || ''),
    port: Number(cfg.port || process.env.PGPORT || 5432),
    database: String(cfg.database || process.env.PGDATABASE || ''),
    user: String(cfg.user || process.env.PGUSER || ''),
    password,
    ssl: cfg.ssl !== false,
  };
}

export interface S3RemoteBackupItem {
  key: string;
  filename: string;
  sizeBytes: number;
  lastModified: string;
  etag: string;
}

function decodeXmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

export function parseS3ListObjectsXml(xmlText: string): S3RemoteBackupItem[] {
  const items: S3RemoteBackupItem[] = [];
  const blocks = xmlText.match(/<Contents>[\s\S]*?<\/Contents>/g) || [];
  for (const blk of blocks) {
    const keyMatch = blk.match(/<Key>([\s\S]*?)<\/Key>/);
    const sizeMatch = blk.match(/<Size>(\d+)<\/Size>/);
    const modMatch = blk.match(/<LastModified>([\s\S]*?)<\/LastModified>/);
    const etagMatch = blk.match(/<ETag>([\s\S]*?)<\/ETag>/);
    const rawKey = keyMatch ? decodeXmlEntities(keyMatch[1].trim()) : '';
    if (!rawKey || rawKey.endsWith('/')) continue;
    const filename = rawKey.split('/').pop() || rawKey;
    items.push({
      key: rawKey,
      filename,
      sizeBytes: sizeMatch ? Number(sizeMatch[1]) : 0,
      lastModified: modMatch ? modMatch[1].trim() : '',
      etag: etagMatch ? decodeXmlEntities(etagMatch[1].trim()).replace(/^"+|"+$/g, '') : '',
    });
  }
  return items.sort((a, b) => b.lastModified.localeCompare(a.lastModified));
}

function getValidatedS3Credentials() {
  const svc = listIntegrationServices().find((s) => s.serviceId === 's3_storage');
  if (!svc || !svc.enabled) {
    throw new Error('منفذ التخزين السحابي الإضافي (S3 / R2 / GCS / B2) غير مفعل حالياً.');
  }
  const endpoint = String(svc.config.endpoint || '');
  const region = String(svc.config.region || 'auto');
  const bucket = String(svc.config.bucket || '');
  const prefix = String(svc.config.prefix || 'school-backups/').replace(/^\/+|\/+$/g, '');
  const accessKeyId = getEncryptedSecret('s3_storage', 'accessKeyId') || '';
  const secretAccessKey = getEncryptedSecret('s3_storage', 'secretAccessKey') || '';

  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) {
    throw new Error('إعدادات التخزين السحابي الإضافي غير مكتملة.');
  }
  return { endpoint, region, bucket, prefix, accessKeyId, secretAccessKey };
}

export async function uploadBackupToConfiguredS3(
  filename: string,
  buffer: Buffer
): Promise<{ ok: boolean; bucket: string; key: string; etag: string }> {
  const { endpoint, region, bucket, prefix, accessKeyId, secretAccessKey } = getValidatedS3Credentials();
  const key = prefix ? `${prefix}/${filename}` : filename;
  const localMd5 = crypto.createHash('md5').update(buffer).digest('hex');

  const resp = await signedS3Request({
    method: 'PUT',
    endpoint,
    region,
    bucket,
    objectKey: key,
    accessKeyId,
    secretAccessKey,
    body: buffer,
    contentType: 'application/octet-stream',
  });
  if (!resp.ok) {
    throw new Error(`فشل رفع النسخة إلى التخزين السحابي (رمز ${resp.status}).`);
  }
  const rawEtag = String(resp.headers.get('etag') || '').replace(/^"+|"+$/g, '').toLowerCase();
  if (rawEtag && /^[a-f0-9]{32}$/.test(rawEtag) && rawEtag !== localMd5.toLowerCase()) {
    throw new Error('فشل التحقق من بصمة ETag بعد الرفع إلى التخزين السحابي.');
  }
  return { ok: true, bucket, key, etag: rawEtag || localMd5 };
}

export async function listConfiguredS3Backups(): Promise<{
  bucket: string;
  prefix: string;
  objects: S3RemoteBackupItem[];
}> {
  const { endpoint, region, bucket, prefix, accessKeyId, secretAccessKey } = getValidatedS3Credentials();
  const qsParams = new URLSearchParams({ 'list-type': '2', 'max-keys': '100' });
  if (prefix) qsParams.set('prefix', `${prefix}/`);
  // Sort keys alphabetically for canonical query string signing
  const sortedEntries = Array.from(qsParams.entries()).sort(([a], [b]) => a.localeCompare(b));
  const canonicalQuery = sortedEntries
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join('&');

  const resp = await signedS3Request({
    method: 'GET',
    endpoint,
    region,
    bucket,
    queryString: canonicalQuery,
    accessKeyId,
    secretAccessKey,
  });
  if (!resp.ok) {
    throw new Error(`تعذر قراءة قائمة النسخ من التخزين السحابي (رمز ${resp.status}).`);
  }
  const xmlText = await resp.text();
  const objects = parseS3ListObjectsXml(xmlText).filter(
    (item) => item.filename.endsWith('.db') || item.filename.endsWith('.almuntadhar.enc')
  );
  return { bucket, prefix, objects };
}

export async function downloadBackupFromConfiguredS3(objectKey: string): Promise<Buffer> {
  const cleanKey = String(objectKey || '').replace(/^\/+/, '');
  if (!cleanKey || cleanKey.includes('..')) {
    throw new Error('مفتاح الملف السحابي غير صالح.');
  }
  const { endpoint, region, bucket, accessKeyId, secretAccessKey } = getValidatedS3Credentials();
  const resp = await signedS3Request({
    method: 'GET',
    endpoint,
    region,
    bucket,
    objectKey: cleanKey,
    accessKeyId,
    secretAccessKey,
  });
  if (!resp.ok) {
    throw new Error(`تعذر تنزيل النسخة من التخزين السحابي (رمز ${resp.status}).`);
  }
  return Buffer.from(await resp.arrayBuffer());
}

function testTcpConnection(host: string, port: number, useTls: boolean): Promise<void> {
  return new Promise((resolve, reject) => {
    const socket = useTls
      ? tls.connect({ host, port, timeout: 7000 })
      : net.createConnection({ host, port, timeout: 7000 });
    const done = (err?: Error) => {
      try {
        socket.destroy();
      } catch {
        // ignore
      }
      if (err) reject(err);
      else resolve();
    };
    socket.once('connect', () => done());
    socket.once('secureConnect', () => done());
    socket.once('timeout', () => done(new Error('انتهت مهلة الاتصال بخادم SMTP.')));
    socket.once('error', (err) => done(err));
  });
}

export async function testIntegrationService(
  serviceId: IntegrationServiceId,
  ctx?: {
    firebaseIdToken?: string;
    googleAccessToken?: string;
  }
): Promise<{
  ok: boolean;
  message: string;
  latencyMs: number;
  service: IntegrationServiceView;
  details: Record<string, unknown>;
}> {
  ensureDefaultIntegrationRows();
  const startedAt = Date.now();
  const db = getDb();
  const svc = listIntegrationServices().find((s) => s.serviceId === serviceId);
  if (!svc) throw new Error('الخدمة المطلوبة غير موجودة.');

  let nextStatus: IntegrationStatus = 'failed';
  let lastError = '';
  let details: Record<string, unknown> = {};
  let success = false;

  try {
    if (serviceId === 'firestore') {
      const saJson = getEncryptedSecret('firestore', 'serviceAccountJson') || undefined;
      const res = await testFirestoreRestConnection({
        databaseId: String(svc.config.databaseId || ''),
        firebaseIdToken: ctx?.firebaseIdToken,
        serviceAccountJson: saJson,
      });
      success = true;
      nextStatus = 'connected';
      details = res;
    } else if (serviceId === 'firebase_auth') {
      const fbCfg = readFirebaseConfig();
      if (!fbCfg.apiKey || !fbCfg.projectId) {
        nextStatus = 'incomplete';
        throw new Error('ملف firebase-applet-config.json غير مكتمل.');
      }
      const resp = await fetch(
        `https://www.googleapis.com/identitytoolkit/v3/relyingparty/getProjectConfig?key=${encodeURIComponent(
          fbCfg.apiKey
        )}`
      );
      if (!resp.ok) {
        nextStatus = 'failed';
        throw new Error(`تعذر التحقق من خدمة Firebase Auth (رمز ${resp.status}).`);
      }
      const cfgBody = (await resp.json().catch(() => ({}))) as { authorizedDomains?: string[] };
      success = true;
      nextStatus = 'connected';
      details = {
        projectId: fbCfg.projectId,
        authorizedDomainsCount: cfgBody.authorizedDomains?.length || 0,
      };
    } else if (serviceId === 'postgresql') {
      const pgCfg = getPostgresConfigFromVault();
      if (!pgCfg.connectionString && (!pgCfg.host || !pgCfg.database || !pgCfg.user)) {
        nextStatus = 'incomplete';
        throw new Error('يرجى إدخال رابط الاتصال أو بيانات المضيف واسم القاعدة والمستخدم أولاً.');
      }
      const res = await testPostgresConnection(pgCfg);
      success = true;
      nextStatus = 'connected';
      details = res;
    } else if (serviceId === 's3_storage') {
      const endpoint = String(svc.config.endpoint || '');
      const region = String(svc.config.region || 'auto');
      const bucket = String(svc.config.bucket || '');
      const accessKeyId = getEncryptedSecret('s3_storage', 'accessKeyId') || '';
      const secretAccessKey = getEncryptedSecret('s3_storage', 'secretAccessKey') || '';
      if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) {
        nextStatus = 'incomplete';
        throw new Error('إعدادات التخزين السحابي (Endpoint / Bucket / Access Keys) غير مكتملة.');
      }
      const resp = await signedS3Request({
        method: 'GET',
        endpoint,
        region,
        bucket,
        queryString: 'list-type=2&max-keys=1',
        accessKeyId,
        secretAccessKey,
      });
      if (!resp.ok) {
        nextStatus = resp.status === 403 || resp.status === 401 ? 'auth_required' : 'failed';
        throw new Error(`رفض خادم التخزين الاتصال (HTTP ${resp.status}). تأكد من الصلاحيات واسم الـ Bucket.`);
      }
      success = true;
      nextStatus = 'connected';
      details = { bucket, region, endpoint };
    } else if (serviceId === 'google_drive') {
      if (!ctx?.googleAccessToken) {
        nextStatus = 'auth_required';
        throw new Error('يرجى تسجيل الدخول عبر Google Drive من تبويب Google لإصدار رمز OAuth صالح للاختبار.');
      }
      const resp = await fetch(
        'https://www.googleapis.com/drive/v3/about?fields=user(emailAddress,displayName),storageQuota(limit,usage)',
        { headers: { Authorization: `Bearer ${ctx.googleAccessToken}` } }
      );
      if (!resp.ok) {
        nextStatus = 'auth_required';
        throw new Error('رمز الوصول إلى Google Drive منتهي الصلاحية أو يفتقر لصلاحية Drive.');
      }
      const about = (await resp.json()) as { user?: { emailAddress?: string } };
      success = true;
      nextStatus = 'connected';
      details = { userEmail: about.user?.emailAddress || 'connected' };
    } else if (serviceId === 'google_sheets') {
      if (!ctx?.googleAccessToken) {
        nextStatus = 'auth_required';
        throw new Error('يرجى تسجيل الدخول بحساب Google لمنح صلاحية Google Sheets API.');
      }
      const resp = await fetch(
        `https://www.googleapis.com/oauth2/v1/tokeninfo?access_token=${encodeURIComponent(
          ctx.googleAccessToken
        )}`
      );
      if (!resp.ok) {
        nextStatus = 'auth_required';
        throw new Error('رمز OAuth منتهي الصلاحية. يرجى إعادة ربط حساب Google.');
      }
      const info = (await resp.json()) as { scope?: string };
      if (!String(info.scope || '').includes('spreadsheets')) {
        nextStatus = 'auth_required';
        throw new Error('الرمز الحالي لا يتضمن صلاحية Google Sheets.');
      }
      success = true;
      nextStatus = 'connected';
      details = { verifiedScope: 'spreadsheets' };
    } else if (serviceId === 'email_smtp') {
      const provider = String(svc.config.provider || 'resend').toLowerCase();
      if (provider === 'smtp') {
        const host = String(svc.config.smtpHost || '');
        const port = Number(svc.config.smtpPort || 465);
        if (!host) {
          nextStatus = 'incomplete';
          throw new Error('يرجى إدخال عنوان خادم SMTP أولاً.');
        }
        await testTcpConnection(host, port, port === 465);
        success = true;
        nextStatus = 'connected';
        details = { provider: 'smtp', host, port };
      } else {
        const apiKey = getEncryptedSecret('email_smtp', 'resendApiKey');
        if (!apiKey) {
          nextStatus = 'incomplete';
          throw new Error('يرجى إدخال مفتاح Resend API Key أولاً.');
        }
        const resp = await fetch('https://api.resend.com/domains', {
          headers: { Authorization: `Bearer ${apiKey}` },
        });
        if (!resp.ok) {
          nextStatus = resp.status === 401 || resp.status === 403 ? 'auth_required' : 'failed';
          throw new Error(`فشل التحقق من مفتاح Resend API (رمز ${resp.status}).`);
        }
        success = true;
        nextStatus = 'connected';
        details = { provider: 'resend' };
      }
    } else if (serviceId === 'monitoring_webhook') {
      const webhookUrl = getEncryptedSecret('monitoring_webhook', 'webhookUrl');
      if (!webhookUrl) {
        nextStatus = 'incomplete';
        throw new Error('يرجى إدخال رابط Webhook أولاً.');
      }
      const parsed = validateExternalServiceUrl(webhookUrl, { requireHttps: true });
      const resp = await fetch(parsed.toString(), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          event: 'almuntadhar_health_test',
          timestamp: new Date().toISOString(),
          message: 'اختبار اتصال المراقبة من بوابة إعدادية المنتظر للبنين',
        }),
      });
      if (!resp.ok) {
        nextStatus = 'failed';
        throw new Error(`استجاب Webhook بالرمز ${resp.status}.`);
      }
      success = true;
      nextStatus = 'connected';
      details = { host: parsed.host, httpStatus: resp.status };
    }
  } catch (err: any) {
    lastError = String(err?.message || 'فشل اختبار الاتصال.');
  }

  db.prepare(`
    UPDATE integration_configs
    SET status = ?,
        enabled = CASE WHEN ? = 1 THEN 1 ELSE enabled END,
        last_tested_at = datetime('now'),
        last_success_at = CASE WHEN ? = 1 THEN datetime('now') ELSE last_success_at END,
        last_error = ?
    WHERE service_id = ?
  `).run(nextStatus, success ? 1 : 0, success ? 1 : 0, lastError.slice(0, 400), serviceId);

  const updated = listIntegrationServices().find((s) => s.serviceId === serviceId)!;
  return {
    ok: success,
    message: success
      ? `تم الاتصال بخدمة (${updated.name}) بنجاح والتحقق من جاهزيتها.`
      : lastError || 'فشل اختبار الاتصال بالخدمة.',
    latencyMs: Date.now() - startedAt,
    service: updated,
    details,
  };
}

export async function dispatchAdminAlert(subject: string, message: string): Promise<void> {
  const services = listIntegrationServices();
  const webhookSvc = services.find((s) => s.serviceId === 'monitoring_webhook' && s.enabled);
  if (webhookSvc) {
    const url = getEncryptedSecret('monitoring_webhook', 'webhookUrl');
    if (url) {
      try {
        const parsed = validateExternalServiceUrl(url, { requireHttps: true });
        await fetch(parsed.toString(), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            source: 'almuntadhar-school-portal',
            subject,
            message,
            timestamp: new Date().toISOString(),
          }),
        });
      } catch {
        // never fail main operation on alert dispatch error
      }
    }
  }

  const emailSvc = services.find((s) => s.serviceId === 'email_smtp' && s.enabled);
  if (emailSvc && String(emailSvc.config.provider || 'resend') === 'resend') {
    const apiKey = getEncryptedSecret('email_smtp', 'resendApiKey');
    const to = String(emailSvc.config.alertEmail || '');
    const from = String(emailSvc.config.fromEmail || 'onboarding@resend.dev');
    if (apiKey && to) {
      try {
        await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            from,
            to: [to],
            subject: `[إعدادية المنتظر] ${subject}`,
            text: message,
          }),
        });
      } catch {
        // ignore alert error
      }
    }
  }
}
