import { Router, type Response } from 'express';
import fs from 'node:fs';
import {
  checkLoginRateLimit,
  clearLoginRateLimit,
  createSessionToken,
  getClientIp,
  recordFailedLogin,
  setSessionCookie,
  type AdminRequest,
} from './auth.ts';
import {
  collectCountsFromSqlite,
  createVerifiedBackup,
  exportCompactDatabaseMirrorBase64,
  exportCompleteSchoolArchive,
  exportEncryptedLocalBackup,
  getBackupPolicy,
  inspectBackupBuffer,
  inspectUploadedBackup,
  listFirestoreCloudBackups,
  listRecoveryHistory,
  listVerifiedBackups,
  reconcileWithFirestoreCloud,
  restoreCompactDatabaseMirrorBase64,
  restoreFromFirestoreBackupId,
  safeRestoreBackupFromDiskOrUpload,
  saveBackupPolicy,
  syncDatabaseToFirestoreNow,
  syncExistingBackupToCloud,
  verifySqliteFileIntegrity,
  type BackupDestinationId,
} from './backupManager.ts';
import {
  getBackupsDir,
  getDataDir,
  getDb,
  getDbPath,
  getSystemSetting,
  isFreshBaselineDatabase,
  listAuditLogs,
  mapAdminRow,
  recordAuditLog,
  refreshDatabaseGuardState,
} from './db.ts';
import { readFirebaseConfig } from './firestoreVault.ts';
import {
  downloadGoogleDriveBackupBuffer,
  fetchGoogleDriveAccountInfo,
  findOrCreateSchoolDriveFolder,
  listGoogleDriveBackups,
  resolveDriveAccessToken,
} from './googleDriveBackup.ts';
import {
  disconnectIntegrationService,
  dispatchAdminAlert,
  downloadBackupFromConfiguredS3,
  getPostgresConfigFromVault,
  listConfiguredS3Backups,
  listIntegrationServices,
  saveIntegrationConfig,
  testIntegrationService,
  type IntegrationServiceId,
} from './integrations.ts';
import { migrateSqliteToPostgres } from './pgCloudStore.ts';
import { getEncryptedSecret, getVaultKeySource } from './secretVault.ts';

function recordLoginAttemptRow(params: {
  usernameOrEmail: string;
  authMethod: 'password' | 'google';
  success: boolean;
  req: AdminRequest;
  reason: string;
}): void {
  try {
    getDb()
      .prepare(`
        INSERT INTO login_attempts (username_or_email, auth_method, success, ip_address, user_agent, reason)
        VALUES (?, ?, ?, ?, ?, ?)
      `)
      .run(
        params.usernameOrEmail.slice(0, 200),
        params.authMethod,
        params.success ? 1 : 0,
        getClientIp(params.req).slice(0, 100),
        String(params.req.headers['user-agent'] || '').slice(0, 240),
        params.reason.slice(0, 300)
      );
  } catch {
    // ignore logging failure
  }
}

export function registerInfrastructureRoutes(params: {
  app: Router;
  requireAdmin: (req: AdminRequest, res: Response, next: () => void) => void;
  requireOwner: (req: AdminRequest, res: Response, next: () => void) => void;
  verifyFirebaseGoogleToken: (idToken: string) => Promise<{
    verified: boolean;
    email?: string;
    localId?: string;
    emailVerified?: boolean;
    displayName?: string;
    error?: string;
  }>;
  emitSyncEvent: (ev: any) => void;
  broadcastSettingsSync: () => void;
}): void {
  const {
    app,
    requireAdmin,
    requireOwner,
    verifyFirebaseGoogleToken,
    emitSyncEvent,
    broadcastSettingsSync,
  } = params;

  const BOOTSTRAPPED_OWNER_EMAIL = (process.env.OWNER_GOOGLE_EMAIL || 'ronsm799@gmail.com')
    .trim()
    .toLowerCase();

  // =========================================================================
  // GOOGLE SIGN-IN & ACCESS CONTROL + SESSION REFRESH
  // =========================================================================

  app.post('/api/admin/login-google', async (req: AdminRequest, res) => {
    const idToken = String(req.body?.idToken ?? '').trim();
    if (!idToken) {
      res.status(400).json({ error: 'رمز المصادقة من Google مفقود.' });
      return;
    }

    const limit = checkLoginRateLimit(req, 'google_oauth');
    if (!limit.allowed) {
      res.status(429).json({
        error: `تم تجاوز الحد المسموح لمحاولات الدخول. يرجى الانتظار ${limit.retryAfterSeconds} ثانية.`,
      });
      return;
    }

    const googleCheck = await verifyFirebaseGoogleToken(idToken);
    if (!googleCheck.verified || !googleCheck.email) {
      recordFailedLogin(req, 'google_oauth');
      recordLoginAttemptRow({
        usernameOrEmail: 'google_unknown',
        authMethod: 'google',
        success: false,
        req,
        reason: googleCheck.error || 'فشل التحقق من رمز Google',
      });
      res.status(401).json({ error: googleCheck.error || 'تعذر التحقق من حساب Google.' });
      return;
    }

    if (googleCheck.emailVerified === false) {
      recordLoginAttemptRow({
        usernameOrEmail: googleCheck.email,
        authMethod: 'google',
        success: false,
        req,
        reason: 'البريد الإلكتروني غير موثق (email_verified=false)',
      });
      res.status(403).json({ error: 'يجب توثيق البريد الإلكتروني في حساب Google قبل تسجيل الدخول.' });
      return;
    }

    const email = googleCheck.email.trim().toLowerCase();
    const db = getDb();

    // 1. Direct match by linked google_email on an active admin account
    let adminRow = db
      .prepare('SELECT * FROM admins WHERE LOWER(google_email) = LOWER(?)')
      .get(email) as Record<string, unknown> | undefined;

    // 2. If bootstrapped owner email hasn't been linked yet, link automatically to the primary owner account ONLY
    if (!adminRow && email === BOOTSTRAPPED_OWNER_EMAIL) {
      const ownerRow = db
        .prepare("SELECT * FROM admins WHERE role = 'owner' AND is_active = 1 ORDER BY id ASC LIMIT 1")
        .get() as Record<string, unknown> | undefined;
      if (ownerRow && !ownerRow.google_email) {
        db.prepare('UPDATE admins SET google_email = ? WHERE id = ?').run(email, Number(ownerRow.id));
        adminRow = db.prepare('SELECT * FROM admins WHERE id = ?').get(Number(ownerRow.id)) as Record<
          string,
          unknown
        >;
      }
    }

    if (!adminRow) {
      // Check if an approved Google access request exists
      const reqRow = db
        .prepare('SELECT * FROM google_access_requests WHERE LOWER(email) = LOWER(?)')
        .get(email) as Record<string, unknown> | undefined;

      if (reqRow && reqRow.status === 'approved' && reqRow.linked_admin_id) {
        adminRow = db
          .prepare('SELECT * FROM admins WHERE id = ?')
          .get(Number(reqRow.linked_admin_id)) as Record<string, unknown> | undefined;
      } else {
        // Record pending access request without granting access!
        db.prepare(`
          INSERT INTO google_access_requests (email, firebase_uid, display_name, status)
          VALUES (?, ?, ?, 'pending')
          ON CONFLICT(email) DO UPDATE SET
            firebase_uid = excluded.firebase_uid,
            display_name = CASE WHEN excluded.display_name != '' THEN excluded.display_name ELSE google_access_requests.display_name END
        `).run(email, googleCheck.localId || '', googleCheck.displayName || '');

        recordLoginAttemptRow({
          usernameOrEmail: email,
          authMethod: 'google',
          success: false,
          req,
          reason: 'حساب Google غير مخول إدارياً (بانتظار موافقة المالك)',
        });
        recordAuditLog(
          email,
          'GOOGLE_LOGIN_DENIED',
          'auth',
          email,
          `رفض دخول حساب Google غير مخول: ${email}`
        );
        void dispatchAdminAlert(
          'محاولة دخول عبر حساب Google غير مخول',
          `حاول الحساب (${email}) تسجيل الدخول إلى لوحة الإدارة وتم منعه وإدراجه في قائمة المراجعة.`
        );

        res.status(403).json({
          error:
            'حساب Google هذا غير مخول للدخول إلى لوحة الإدارة. تم إرسال طلب مراجعة إلى مدير المدرسة للموافقة وتحديد الصلاحيات.',
          pendingApproval: true,
        });
        return;
      }
    }

    if (!adminRow || !Boolean(adminRow.is_active)) {
      recordLoginAttemptRow({
        usernameOrEmail: email,
        authMethod: 'google',
        success: false,
        req,
        reason: 'الحساب الإداري معطل',
      });
      res.status(403).json({ error: 'تم تعطيل هذا الحساب الإداري من قبل الإدارة.' });
      return;
    }

    clearLoginRateLimit(req, 'google_oauth');
    db.prepare("UPDATE admins SET last_login_at = datetime('now') WHERE id = ?").run(Number(adminRow.id));
    const admin = mapAdminRow(adminRow);
    const token = createSessionToken({ id: admin.id, username: admin.username, role: admin.role });
    setSessionCookie(req, res, token);

    recordLoginAttemptRow({
      usernameOrEmail: email,
      authMethod: 'google',
      success: true,
      req,
      reason: `دخول ناجح عبر Google (${admin.role})`,
    });
    recordAuditLog(admin.username, 'LOGIN_GOOGLE', 'admin', admin.id, `تسجيل دخول عبر Google (${email})`);

    res.json({ admin, sessionToken: token });
  });

  app.post('/api/admin/refresh-session', requireAdmin, (req: AdminRequest, res) => {
    const admin = req.admin!;
    const sessionToken = createSessionToken({
      id: admin.id,
      username: admin.username,
      role: admin.role,
    });
    setSessionCookie(req, res, sessionToken);
    res.json({ admin, sessionToken });
  });

  app.get('/api/admin/google-auth/status', requireAdmin, requireOwner, (_req, res) => {
    const db = getDb();
    const fbCfg = readFirebaseConfig();
    const requests = db
      .prepare('SELECT * FROM google_access_requests ORDER BY id DESC LIMIT 100')
      .all() as Array<Record<string, unknown>>;
    const linkedAdmins = db
      .prepare(
        'SELECT id, username, full_name as fullName, role, is_active as isActive, google_email as googleEmail FROM admins ORDER BY id ASC'
      )
      .all() as Array<Record<string, unknown>>;
    res.json({
      firebaseProjectId: fbCfg.projectId,
      authDomain: fbCfg.authDomain,
      oAuthClientId: fbCfg.oAuthClientId,
      bootstrappedOwnerEmail: BOOTSTRAPPED_OWNER_EMAIL,
      requests: requests.map((r) => ({
        id: Number(r.id),
        email: String(r.email),
        firebaseUid: String(r.firebase_uid || ''),
        displayName: String(r.display_name || ''),
        status: String(r.status),
        assignedRole: String(r.assigned_role),
        linkedAdminId: r.linked_admin_id ? Number(r.linked_admin_id) : null,
        requestedAt: String(r.requested_at),
        reviewedBy: r.reviewed_by ? String(r.reviewed_by) : null,
        reviewedAt: r.reviewed_at ? String(r.reviewed_at) : null,
      })),
      linkedAdmins: linkedAdmins.map((a) => ({ ...a, isActive: Boolean(a.isActive) })),
    });
  });

  app.post('/api/admin/google-auth/approve', requireAdmin, requireOwner, (req: AdminRequest, res) => {
    const requestId = Number(req.body?.requestId);
    const linkedAdminId = Number(req.body?.linkedAdminId);
    const db = getDb();

    const reqRow = db
      .prepare('SELECT * FROM google_access_requests WHERE id = ?')
      .get(requestId) as { id: number; email: string } | undefined;
    const targetAdmin = db
      .prepare('SELECT id, username, role FROM admins WHERE id = ?')
      .get(linkedAdminId) as { id: number; username: string; role: string } | undefined;

    if (!reqRow || !targetAdmin) {
      res.status(400).json({ error: 'طلب Google أو الحساب الإداري المرتبط غير موجود.' });
      return;
    }

    db.transaction(() => {
      db.prepare('UPDATE admins SET google_email = ? WHERE id = ?').run(reqRow.email.toLowerCase(), targetAdmin.id);
      db.prepare(
        "UPDATE google_access_requests SET status = 'approved', assigned_role = ?, linked_admin_id = ?, reviewed_by = ?, reviewed_at = datetime('now') WHERE id = ?"
      ).run(targetAdmin.role, targetAdmin.id, req.admin!.username, reqRow.id);
    })();

    recordAuditLog(
      req.admin!.username,
      'APPROVE_GOOGLE_ACCESS',
      'admin',
      targetAdmin.id,
      `اعتماد دخول Google (${reqRow.email}) وربطه بحساب (${targetAdmin.username})`
    );
    res.json({ ok: true });
  });

  app.post('/api/admin/google-auth/revoke', requireAdmin, requireOwner, (req: AdminRequest, res) => {
    const adminId = Number(req.body?.adminId);
    const requestId = Number(req.body?.requestId);
    const db = getDb();

    if (adminId) {
      const target = db.prepare('SELECT id, username, role, google_email FROM admins WHERE id = ?').get(adminId) as
        | { id: number; username: string; role: string; google_email?: string }
        | undefined;
      if (!target) {
        res.status(404).json({ error: 'الحساب غير موجود.' });
        return;
      }
      db.prepare('UPDATE admins SET google_email = NULL WHERE id = ?').run(adminId);
      if (target.google_email) {
        db.prepare(
          "UPDATE google_access_requests SET status = 'revoked', reviewed_by = ?, reviewed_at = datetime('now') WHERE LOWER(email) = LOWER(?)"
        ).run(req.admin!.username, target.google_email);
      }
      recordAuditLog(
        req.admin!.username,
        'REVOKE_GOOGLE_ACCESS',
        'admin',
        adminId,
        `إلغاء ربط حساب Google عن (${target.username})`
      );
    } else if (requestId) {
      db.prepare(
        "UPDATE google_access_requests SET status = 'rejected', reviewed_by = ?, reviewed_at = datetime('now') WHERE id = ?"
      ).run(req.admin!.username, requestId);
    }

    res.json({ ok: true });
  });

  app.put('/api/admin/google-auth/link', requireAdmin, requireOwner, (req: AdminRequest, res) => {
    const adminId = Number(req.body?.adminId);
    const googleEmail = String(req.body?.googleEmail ?? '').trim().toLowerCase();
    if (!adminId || (googleEmail && !googleEmail.includes('@'))) {
      res.status(400).json({ error: 'يرجى تحديد الحساب الإداري وبريد Google صحيح.' });
      return;
    }
    const db = getDb();
    const target = db.prepare('SELECT id, username FROM admins WHERE id = ?').get(adminId) as
      | { id: number; username: string }
      | undefined;
    if (!target) {
      res.status(404).json({ error: 'الحساب الإداري غير موجود.' });
      return;
    }
    db.prepare('UPDATE admins SET google_email = ? WHERE id = ?').run(googleEmail || null, adminId);
    recordAuditLog(
      req.admin!.username,
      'LINK_GOOGLE_EMAIL',
      'admin',
      adminId,
      googleEmail ? `ربط بريد Google (${googleEmail}) بالحساب ${target.username}` : `فصل بريد Google عن ${target.username}`
    );
    res.json({ ok: true });
  });

  // =========================================================================
  // SYSTEM HEALTH, DATABASE MANAGEMENT & POSTGRESQL MIGRATION
  // =========================================================================

  app.get('/api/admin/system/health', requireAdmin, (_req, res) => {
    const db = getDb();
    const guard = refreshDatabaseGuardState(db);
    const { recordCount, counts } = collectCountsFromSqlite(db);
    const dbStat = fs.existsSync(getDbPath()) ? fs.statSync(getDbPath()) : null;
    const backups = listVerifiedBackups();
    const latestVerifiedBackup = backups.find((b) => b.integrityStatus === 'verified') || null;
    const services = listIntegrationServices();
    const pgConfig = getPostgresConfigFromVault();
    const mem = process.memoryUsage();
    const failedLogins24h = (
      db
        .prepare("SELECT COUNT(*) as c FROM login_attempts WHERE success = 0 AND created_at >= datetime('now', '-1 day')")
        .get() as { c: number }
    ).c;

    res.json({
      database: {
        primaryEngine: 'sqlite',
        sqlitePath: getDbPath(),
        dataDir: getDataDir(),
        backupsDir: getBackupsDir(),
        sizeBytes: dbStat?.size || 0,
        recordCount,
        counts,
        guard,
        postgresConfigured: Boolean(pgConfig.connectionString || (pgConfig.host && pgConfig.database)),
        postgresConnected: services.find((s) => s.serviceId === 'postgresql')?.status === 'connected',
      },
      backups: {
        totalCount: backups.length,
        verifiedCount: backups.filter((b) => b.integrityStatus === 'verified').length,
        failedCount: backups.filter((b) => b.integrityStatus === 'failed' || b.integrityStatus === 'corrupted').length,
        latestVerified: latestVerifiedBackup,
        policy: getBackupPolicy(),
      },
      servicesSummary: services.map((s) => ({
        serviceId: s.serviceId,
        name: s.name,
        status: s.status,
        enabled: s.enabled,
        lastSuccessAt: s.lastSuccessAt,
      })),
      runtime: {
        nodeVersion: process.version,
        uptimeSeconds: Math.floor(process.uptime()),
        rssMb: Math.round(mem.rss / 1024 / 1024),
        heapUsedMb: Math.round(mem.heapUsed / 1024 / 1024),
        vaultKeySource: getVaultKeySource(),
        failedLogins24h,
        isProduction: process.env.NODE_ENV === 'production',
      },
    });
  });

  app.post('/api/admin/database/integrity-check', requireAdmin, requireOwner, (req: AdminRequest, res) => {
    const db = getDb();
    db.pragma('wal_checkpoint(FULL)');
    const guard = refreshDatabaseGuardState(db);
    const fileCheck = verifySqliteFileIntegrity(getDbPath());
    recordAuditLog(
      req.admin!.username,
      'DB_INTEGRITY_CHECK',
      'database',
      'school.db',
      `فحص سلامة قاعدة البيانات: ${fileCheck.integrityCheck} (${fileCheck.recordCount} سجل)`
    );
    res.json({ guard, fileCheck });
  });

  app.post('/api/admin/database/migrate-postgres', requireAdmin, requireOwner, async (req: AdminRequest, res) => {
    const pgCfg = getPostgresConfigFromVault();
    if (!pgCfg.connectionString && (!pgCfg.host || !pgCfg.database || !pgCfg.user)) {
      res.status(400).json({ error: 'يرجى إعداد بيانات اتصال PostgreSQL واختبارها أولاً.' });
      return;
    }

    try {
      // Create mandatory verified backup before migration
      const preBackup = await createVerifiedBackup({
        source: 'pre_migration',
        actorUsername: req.admin!.username,
        syncCloud: false,
      });

      const result = await migrateSqliteToPostgres(getDb(), pgCfg);
      getDb()
        .prepare(
          "UPDATE integration_configs SET status = 'connected', enabled = 1, last_success_at = datetime('now'), last_error = '' WHERE service_id = 'postgresql'"
        )
        .run();

      recordAuditLog(
        req.admin!.username,
        'MIGRATE_TO_POSTGRES',
        'database',
        'postgresql',
        `ترحيل ${result.totalRowsMigrated} سجل عبر ${result.migratedTables} جدول إلى PostgreSQL (نسخة الأمان: ${preBackup.filename})`
      );
      res.json({ ...result, preBackup });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'فشل ترحيل البيانات إلى PostgreSQL.' });
    }
  });

  // =========================================================================
  // EXTERNAL SERVICES & INTEGRATIONS
  // =========================================================================

  app.get('/api/admin/integrations', requireAdmin, requireOwner, (_req, res) => {
    res.json({ services: listIntegrationServices() });
  });

  app.put('/api/admin/integrations/:serviceId', requireAdmin, requireOwner, (req: AdminRequest, res) => {
    try {
      const service = saveIntegrationConfig(
        req.params.serviceId as IntegrationServiceId,
        req.body || {},
        req.admin!.username
      );
      recordAuditLog(
        req.admin!.username,
        'UPDATE_INTEGRATION',
        'integration',
        req.params.serviceId,
        `تحديث إعدادات الخدمة الخارجية: ${service.name}`
      );
      res.json({ service });
    } catch (err: any) {
      res.status(400).json({ error: err?.message || 'تعذر حفظ إعدادات الخدمة.' });
    }
  });

  app.post('/api/admin/integrations/:serviceId/test', requireAdmin, requireOwner, async (req: AdminRequest, res) => {
    try {
      const firebaseIdToken = String(req.headers['x-firebase-id-token'] || req.body?.firebaseIdToken || '').trim() || undefined;
      const googleAccessToken = String(req.headers['x-google-access-token'] || req.body?.googleAccessToken || '').trim() || undefined;
      const result = await testIntegrationService(req.params.serviceId as IntegrationServiceId, {
        firebaseIdToken,
        googleAccessToken,
      });
      recordAuditLog(
        req.admin!.username,
        'TEST_INTEGRATION',
        'integration',
        req.params.serviceId,
        `اختبار اتصال ${result.service.name}: ${result.service.status}`
      );
      res.json(result);
    } catch (err: any) {
      res.status(400).json({ error: err?.message || 'فشل اختبار الاتصال بالخدمة.' });
    }
  });

  app.post('/api/admin/integrations/:serviceId/disconnect', requireAdmin, requireOwner, (req: AdminRequest, res) => {
    try {
      const service = disconnectIntegrationService(
        req.params.serviceId as IntegrationServiceId,
        req.admin!.username
      );
      recordAuditLog(
        req.admin!.username,
        'DISCONNECT_INTEGRATION',
        'integration',
        req.params.serviceId,
        `فصل الخدمة الخارجية وحذف مفاتيحها: ${service.name}`
      );
      res.json({ service });
    } catch (err: any) {
      res.status(400).json({ error: err?.message || 'تعذر فصل الخدمة.' });
    }
  });

  // =========================================================================
  // VERIFIED BACKUPS, ENCRYPTED LOCAL BACKUPS & DISASTER RECOVERY
  // =========================================================================

  app.get('/api/admin/backups/v2', requireAdmin, requireOwner, (_req, res) => {
    res.json({
      backups: listVerifiedBackups(),
      policy: getBackupPolicy(),
    });
  });

  app.post('/api/admin/backups/v2/create', requireAdmin, requireOwner, async (req: AdminRequest, res) => {
    try {
      const firebaseIdToken = String(req.headers['x-firebase-id-token'] || req.body?.firebaseIdToken || '').trim() || undefined;
      const firebaseUid = String(req.body?.firebaseUid || '').trim() || undefined;
      const googleAccessToken =
        String(req.headers['x-google-access-token'] || req.body?.googleAccessToken || '').trim() || undefined;
      const destinations = Array.isArray(req.body?.destinations)
        ? (req.body.destinations.filter((d: unknown): d is BackupDestinationId =>
            ['local_disk', 'google_drive', 's3_storage', 'firestore'].includes(String(d))
          ) as BackupDestinationId[])
        : undefined;
      const backup = await createVerifiedBackup({
        source: 'manual',
        actorUsername: req.admin!.username,
        firebaseIdToken,
        firebaseUid,
        googleAccessToken,
        syncCloud: req.body?.syncCloud !== false,
        destinations,
      });
      recordAuditLog(
        req.admin!.username,
        'CREATE_VERIFIED_BACKUP',
        'backup',
        backup.filename,
        `إنشاء نسخة احتياطية موثقة (${backup.recordCount} سجل، SHA256: ${backup.sha256Checksum.slice(0, 12)})`
      );
      res.status(201).json({ backup });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'تعذر إنشاء النسخة الاحتياطية.' });
    }
  });

  app.put('/api/admin/backups/policy', requireAdmin, requireOwner, (req: AdminRequest, res) => {
    const policy = saveBackupPolicy(req.body || {}, req.admin!.username);
    res.json({ policy });
  });

  app.post('/api/admin/backups/inspect', requireAdmin, requireOwner, (req, res) => {
    const filename = String(req.body?.filename || '').trim();
    const safeName = filename.split(/[\\/]/).pop() || '';
    const check = verifySqliteFileIntegrity(`${getBackupsDir()}/${safeName}`);
    if (!check.valid) {
      res.status(400).json({ error: check.error || 'النسخة غير صالحة.' });
      return;
    }
    res.json({ filename: safeName, ...check });
  });

  app.post('/api/admin/backups/cloud-sync/:filename', requireAdmin, requireOwner, async (req: AdminRequest, res) => {
    const rawTarget = String(req.body?.target || 'firestore');
    const target: 's3_storage' | 'firestore' | 'google_drive' =
      rawTarget === 's3_storage' ? 's3_storage' : rawTarget === 'google_drive' ? 'google_drive' : 'firestore';
    const firebaseIdToken = String(req.headers['x-firebase-id-token'] || req.body?.firebaseIdToken || '').trim() || undefined;
    const firebaseUid = String(req.body?.firebaseUid || '').trim() || undefined;
    const googleAccessToken =
      String(req.headers['x-google-access-token'] || req.body?.googleAccessToken || '').trim() || undefined;
    try {
      const result = await syncExistingBackupToCloud({
        filename: req.params.filename,
        target,
        actorUsername: req.admin!.username,
        firebaseIdToken,
        firebaseUid,
        googleAccessToken,
      });
      res.json(result);
    } catch (err: any) {
      res.status(400).json({ error: err?.message || 'فشل رفع النسخة إلى السحابة.' });
    }
  });

  app.get('/api/admin/backups/export-complete', requireAdmin, requireOwner, (req: AdminRequest, res) => {
    try {
      const exported = exportCompleteSchoolArchive(req.admin!.username);
      res.setHeader('Content-Type', 'application/vnd.sqlite3');
      res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${exported.filename}"; filename*=UTF-8''${encodeURIComponent(exported.arabicFilename)}`
      );
      res.setHeader('Cache-Control', 'no-store');
      res.send(exported.buffer);
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'تعذر حفظ النسخة الشاملة لجميع البيانات.' });
    }
  });

  app.post('/api/admin/backups/export-encrypted', requireAdmin, requireOwner, (req: AdminRequest, res) => {
    const passphrase = String(req.body?.passphrase ?? '');
    try {
      const exported = exportEncryptedLocalBackup({
        passphrase,
        actorUsername: req.admin!.username,
      });
      const arabicName = `نسخة-احتياطية-مشفرة-المنتظر-${new Date().toISOString().slice(0, 10)}.almuntadhar.enc`;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${exported.filename}"; filename*=UTF-8''${encodeURIComponent(arabicName)}`
      );
      res.setHeader('Cache-Control', 'no-store');
      res.send(exported.buffer);
    } catch (err: any) {
      res.status(400).json({ error: err?.message || 'تعذر تصدير النسخة المشفرة.' });
    }
  });

  app.post('/api/admin/backups/import-inspect', requireAdmin, requireOwner, (req, res) => {
    try {
      const info = inspectUploadedBackup({
        fileBase64: String(req.body?.fileBase64 || ''),
        filename: String(req.body?.filename || 'backup'),
        passphrase: String(req.body?.passphrase || ''),
      });
      res.json(info);
    } catch (err: any) {
      res.status(400).json({ error: err?.message || 'ملف النسخة الاحتياطية غير صالح.' });
    }
  });

  app.post('/api/admin/backups/import-restore', requireAdmin, requireOwner, (req: AdminRequest, res) => {
    if (req.body?.confirmed === false) {
      res.status(400).json({ error: 'يجب تأكيد عملية الاستعادة قبل استبدال قاعدة البيانات.' });
      return;
    }
    try {
      const result = safeRestoreBackupFromDiskOrUpload({
        filename: req.body?.filename,
        fileBase64: req.body?.fileBase64,
        passphrase: req.body?.passphrase,
        actorUsername: req.admin!.username,
        source: req.body?.fileBase64 ? 'device_import' : 'local_snapshot',
      });
      emitSyncEvent({
        category: 'settings',
        action: 'SAFE_RESTORE_BACKUP',
        admin: req.admin,
        isPublished: true,
        summary: `استعادة آمنة لقاعدة البيانات (${result.restoredRecordCount} سجل)`,
      });
      broadcastSettingsSync();
      res.json(result);
    } catch (err: any) {
      res.status(400).json({ error: err?.message || 'تعذرت عملية الاستعادة الآمنة.' });
    }
  });

  app.get('/api/admin/export/school-json', requireAdmin, requireOwner, (req: AdminRequest, res) => {
    try {
      const db = getDb();
      const academicYears = db.prepare('SELECT * FROM academic_years').all();
      const classes = db.prepare('SELECT * FROM classes').all();
      const sections = db.prepare('SELECT * FROM sections').all();
      const subjects = db.prepare('SELECT * FROM subjects').all();
      const exams = db.prepare('SELECT * FROM exams').all();
      const students = db.prepare('SELECT * FROM students').all();
      const grades = db.prepare('SELECT * FROM grades').all();
      const attendance = db.prepare('SELECT * FROM student_attendance').all();
      const cumulativeAttendance = db.prepare('SELECT * FROM student_attendance_direct').all();
      const announcements = db.prepare('SELECT * FROM announcements').all();
      const auditLogs = db.prepare('SELECT * FROM audit_logs ORDER BY id DESC LIMIT 500').all();
      const settings = db.prepare('SELECT * FROM settings').all();

      const exportData = {
        schoolName: 'إعدادية المنتظر للبنين',
        exportedAt: new Date().toISOString(),
        exportedBy: req.admin!.username,
        version: '2.0',
        counts: {
          academicYears: academicYears.length,
          classes: classes.length,
          sections: sections.length,
          subjects: subjects.length,
          exams: exams.length,
          students: students.length,
          grades: grades.length,
          studentAttendance: attendance.length,
          studentAttendanceDirect: cumulativeAttendance.length,
          announcements: announcements.length,
        },
        data: {
          academicYears,
          classes,
          sections,
          subjects,
          exams,
          students,
          grades,
          attendance,
          cumulativeAttendance,
          announcements,
          auditLogs,
          settings,
        },
      };

      const jsonStr = JSON.stringify(exportData, null, 2);
      const dateStr = new Date().toISOString().slice(0, 10);
      const filename = `almuntadhar_school_backup_${dateStr}.json`;
      const arabicName = `نسخة-احتياطية-إعدادية-المنتظر-${dateStr}.json`;

      recordAuditLog(
        req.admin!.username,
        'EXPORT_SCHOOL_JSON',
        'backup',
        filename,
        `تنزيل نسخة احتياطية فورية بصيغة JSON (${students.length} طالب، ${grades.length} درجة)`
      );

      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${filename}"; filename*=UTF-8''${encodeURIComponent(arabicName)}`
      );
      res.setHeader('Cache-Control', 'no-store');
      res.send(jsonStr);
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'تعذر تصدير بيانات المدرسة بصيغة JSON.' });
    }
  });

  app.get('/api/admin/recovery/history', requireAdmin, requireOwner, (_req, res) => {
    res.json({ history: listRecoveryHistory(60) });
  });

  // =========================================================================
  // UNIFIED DATA PROTECTION CENTER, GOOGLE DRIVE & SECONDARY CLOUD RECOVERY
  // =========================================================================

  app.get('/api/admin/data-protection/status', requireAdmin, (_req, res) => {
    const db = getDb();
    const guard = refreshDatabaseGuardState(db);
    const { recordCount, counts } = collectCountsFromSqlite(db);
    const dbStat = fs.existsSync(getDbPath()) ? fs.statSync(getDbPath()) : null;
    const policy = getBackupPolicy();
    const backups = listVerifiedBackups();
    const services = listIntegrationServices();

    const uncheckpointedRow = db
      .prepare('SELECT COUNT(*) as c FROM mutation_journal WHERE checkpoint_backup_id IS NULL')
      .get() as { c: number } | undefined;

    const recentMutations = db
      .prepare(`
        SELECT id, entity_type as entityType, action, entity_id as entityId,
               actor_username as actorUsername, summary,
               checkpoint_backup_id as checkpointBackupId, created_at as createdAt
        FROM mutation_journal
        ORDER BY id DESC
        LIMIT 30
      `)
      .all() as Array<Record<string, unknown>>;

    const cloudObjects = db
      .prepare(`
        SELECT id, backup_id as backupId, provider, remote_id as remoteId,
               remote_name as remoteName, folder_id as folderId, folder_name as folderName,
               account_email as accountEmail, sha256_checksum as sha256Checksum,
               md5_checksum as md5Checksum, size_bytes as sizeBytes,
               record_count as recordCount, verified, created_at as createdAt
        FROM cloud_backup_objects
        ORDER BY id DESC
        LIMIT 80
      `)
      .all() as Array<Record<string, unknown>>;

    const driveSvc = services.find((s) => s.serviceId === 'google_drive');
    const s3Svc = services.find((s) => s.serviceId === 's3_storage');
    const fsSvc = services.find((s) => s.serviceId === 'firestore');
    const pgSvc = services.find((s) => s.serviceId === 'postgresql');

    const serverDriveRefreshConfigured = Boolean(
      (getEncryptedSecret('google_drive', 'oauthClientId') || process.env.GOOGLE_DRIVE_CLIENT_ID) &&
        (getEncryptedSecret('google_drive', 'oauthClientSecret') || process.env.GOOGLE_DRIVE_CLIENT_SECRET) &&
        (getEncryptedSecret('google_drive', 'oauthRefreshToken') || process.env.GOOGLE_DRIVE_REFRESH_TOKEN)
    );

    res.json({
      database: {
        primaryEngine: 'sqlite',
        sqlitePath: getDbPath(),
        dataDir: getDataDir(),
        backupsDir: getBackupsDir(),
        sizeBytes: dbStat?.size || 0,
        recordCount,
        counts,
        guard,
      },
      policy,
      mutations: {
        uncheckpointedCount: Number(uncheckpointedRow?.c || 0),
        recent: recentMutations,
      },
      cloudObjects: cloudObjects.map((o) => ({ ...o, verified: Boolean(o.verified) })),
      backupsSummary: {
        totalCount: backups.length,
        verifiedCount: backups.filter((b) => b.integrityStatus === 'verified').length,
        failedCount: backups.filter((b) => b.integrityStatus === 'failed' || b.integrityStatus === 'corrupted').length,
        latestVerified: backups.find((b) => b.integrityStatus === 'verified') || null,
      },
      destinations: {
        localDisk: {
          enabled: true,
          status: guard.status === 'healthy' ? 'connected' : 'warning',
          backupsDir: getBackupsDir(),
        },
        googleDrive: {
          enabled: Boolean(driveSvc?.enabled),
          status: driveSvc?.status || 'auth_required',
          connectedEmail: String(driveSvc?.config?.connectedGoogleEmail || ''),
          folderName: String(driveSvc?.config?.folderLabel || policy.driveFolderName),
          folderId: String(driveSvc?.config?.driveFolderId || ''),
          lastSuccessAt: driveSvc?.lastSuccessAt || null,
          lastError: driveSvc?.lastError || '',
          serverRefreshConfigured: serverDriveRefreshConfigured,
          driveObjectsCount: cloudObjects.filter((o) => o.provider === 'google_drive').length,
        },
        s3Storage: {
          enabled: Boolean(s3Svc?.enabled),
          status: s3Svc?.status || 'incomplete',
          providerHint: String(s3Svc?.config?.providerHint || 'S3 / R2 / GCS / B2'),
          bucket: String(s3Svc?.config?.bucket || ''),
          endpoint: String(s3Svc?.config?.endpoint || ''),
          lastSuccessAt: s3Svc?.lastSuccessAt || null,
          lastError: s3Svc?.lastError || '',
          s3ObjectsCount: cloudObjects.filter((o) => o.provider === 's3_storage').length,
        },
        firestore: {
          enabled: Boolean(fsSvc?.enabled),
          status: fsSvc?.status || 'incomplete',
          databaseId: String(fsSvc?.config?.databaseId || ''),
          lastSuccessAt: fsSvc?.lastSuccessAt || null,
          lastError: fsSvc?.lastError || '',
        },
        postgresql: {
          enabled: Boolean(pgSvc?.enabled),
          status: pgSvc?.status || 'incomplete',
          host: String(pgSvc?.config?.host || ''),
          lastSuccessAt: pgSvc?.lastSuccessAt || null,
        },
      },
      cloudPersistence: {
        isFreshBaseline: isFreshBaselineDatabase(db),
        lastCloudSyncedAt: getSystemSetting('last_cloud_synced_at', db),
        lastCloudSyncedChecksum: getSystemSetting('last_cloud_synced_checksum', db),
        postgresEnvConfigured: Boolean(process.env.DATABASE_URL?.trim()),
        firebaseServiceAccountEnvConfigured: Boolean(process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim()),
      },
    });
  });

  // =========================================================================
  // AUTOMATIC CLOUD PERSISTENCE (FIRESTORE SYNC/AUTO-RESTORE + BROWSER MIRROR)
  // =========================================================================

  app.post('/api/admin/cloud-sync/reconcile', requireAdmin, async (req: AdminRequest, res) => {
    try {
      const firebaseIdToken =
        String(req.headers['x-firebase-id-token'] || req.body?.firebaseIdToken || '').trim() ||
        undefined;
      const firebaseUid = String(req.body?.firebaseUid || '').trim() || undefined;
      const result = await reconcileWithFirestoreCloud({
        firebaseIdToken,
        firebaseUid,
        actorUsername: req.admin!.username,
        autoRestoreIfFresh: req.body?.autoRestoreIfFresh !== false,
        pushIfChanged: req.body?.pushIfChanged !== false,
      });
      if (result.status === 'auto_restored') {
        emitSyncEvent({
          category: 'settings',
          action: 'AUTO_RESTORE_FIRESTORE',
          admin: req.admin,
          isPublished: true,
          summary: `استعادة تلقائية لبيانات المدرسة من سحابة Firestore (${result.restoredRecordCount ?? 0} سجل)`,
        });
        broadcastSettingsSync();
      }
      res.json(result);
    } catch (err: any) {
      res.status(400).json({ error: err?.message || 'تعذر إجراء المزامنة السحابية مع Firestore.' });
    }
  });

  app.post('/api/admin/cloud-sync/push', requireAdmin, async (req: AdminRequest, res) => {
    try {
      const firebaseIdToken =
        String(req.headers['x-firebase-id-token'] || req.body?.firebaseIdToken || '').trim() ||
        undefined;
      const firebaseUid = String(req.body?.firebaseUid || '').trim() || undefined;
      const result = await syncDatabaseToFirestoreNow({
        firebaseIdToken,
        firebaseUid,
        actorUsername: req.admin!.username,
        force: req.body?.force !== false,
      });
      if (!result.skipped) {
        recordAuditLog(
          req.admin!.username,
          'CLOUD_SYNC_PUSH',
          'backup',
          result.backupId || 'firestore',
          `رفع لقطة سحابية فورية إلى Firestore (${result.recordCount} سجل)`
        );
      }
      res.json(result);
    } catch (err: any) {
      res.status(400).json({ error: err?.message || 'تعذر حفظ النسخة في سحابة Firestore.' });
    }
  });

  app.get('/api/admin/cloud-sync/firestore-backups', requireAdmin, async (req: AdminRequest, res) => {
    try {
      const firebaseIdToken =
        String(req.headers['x-firebase-id-token'] || req.query?.firebaseIdToken || '').trim() ||
        undefined;
      const data = await listFirestoreCloudBackups({ firebaseIdToken });
      res.json(data);
    } catch (err: any) {
      res.status(400).json({ error: err?.message || 'تعذر قراءة النسخ السحابية من Firestore.' });
    }
  });

  app.post('/api/admin/cloud-sync/restore-firestore', requireAdmin, requireOwner, async (req: AdminRequest, res) => {
    try {
      if (req.body?.confirmed !== true) {
        res.status(400).json({ error: 'يجب تأكيد الاستعادة الصريحة من السحابة قبل الاستبدال.' });
        return;
      }
      const backupId = String(req.body?.backupId || '').trim();
      if (!backupId) {
        res.status(400).json({ error: 'يرجى تحديد معرف النسخة السحابية.' });
        return;
      }
      const firebaseIdToken =
        String(req.headers['x-firebase-id-token'] || req.body?.firebaseIdToken || '').trim() ||
        undefined;
      const result = await restoreFromFirestoreBackupId({
        backupId,
        firebaseIdToken,
        actorUsername: req.admin!.username,
      });
      emitSyncEvent({
        category: 'settings',
        action: 'SAFE_RESTORE_FIRESTORE',
        admin: req.admin,
        isPublished: true,
        summary: `استعادة آمنة لبيانات المدرسة من سحابة Firestore (${result.restoredRecordCount} سجل)`,
      });
      broadcastSettingsSync();
      res.json(result);
    } catch (err: any) {
      res.status(400).json({ error: err?.message || 'فشلت الاستعادة من سحابة Firestore.' });
    }
  });

  app.get('/api/admin/cloud-sync/export-mirror', requireAdmin, (_req, res) => {
    try {
      const mirror = exportCompactDatabaseMirrorBase64();
      res.json(mirror);
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'تعذر إنشاء لقطة الحفظ المحلية.' });
    }
  });

  app.post('/api/admin/cloud-sync/restore-mirror', requireAdmin, requireOwner, (req: AdminRequest, res) => {
    try {
      if (req.body?.confirmed !== true) {
        res.status(400).json({ error: 'يجب تأكيد استعادة نسخة المتصفح الاحتياطية.' });
        return;
      }
      const payloadBase64 = String(req.body?.payloadBase64 || '').trim();
      if (!payloadBase64) {
        res.status(400).json({ error: 'بيانات النسخة المحفوظة في المتصفح مفقودة.' });
        return;
      }
      const result = restoreCompactDatabaseMirrorBase64({
        payloadBase64,
        expectedChecksum: req.body?.expectedChecksum ? String(req.body.expectedChecksum) : undefined,
        actorUsername: req.admin!.username,
      });
      emitSyncEvent({
        category: 'settings',
        action: 'SAFE_RESTORE_BROWSER_MIRROR',
        admin: req.admin,
        isPublished: true,
        summary: `استعادة فورية لبيانات المدرسة من ذاكرة المتصفح (${result.restoredRecordCount} سجل)`,
      });
      broadcastSettingsSync();
      res.json(result);
    } catch (err: any) {
      res.status(400).json({ error: err?.message || 'تعذرت الاستعادة من نسخة المتصفح.' });
    }
  });

  app.post('/api/admin/drive-backup/connect', requireAdmin, requireOwner, async (req: AdminRequest, res) => {
    try {
      const explicitToken = String(req.headers['x-google-access-token'] || req.body?.googleAccessToken || '').trim();
      const { accessToken } = await resolveDriveAccessToken(explicitToken);
      const account = await fetchGoogleDriveAccountInfo(accessToken);
      const folderName = String(req.body?.folderName || getBackupPolicy().driveFolderName).trim();
      const folder = await findOrCreateSchoolDriveFolder(accessToken, folderName);
      const discovery = await listGoogleDriveBackups(accessToken, folder.name);

      const db = getDb();
      const existingRow = db
        .prepare("SELECT config_json FROM integration_configs WHERE service_id = 'google_drive'")
        .get() as { config_json?: string } | undefined;
      let prevCfg: Record<string, unknown> = {};
      try {
        prevCfg = existingRow?.config_json ? JSON.parse(String(existingRow.config_json)) : {};
      } catch {
        prevCfg = {};
      }
      const nextCfg = {
        ...prevCfg,
        folderLabel: folder.name,
        connectedGoogleEmail: account.emailAddress,
        driveFolderId: folder.id,
      };
      db.prepare(`
        UPDATE integration_configs
        SET enabled = 1,
            status = 'connected',
            config_json = ?,
            last_tested_at = datetime('now'),
            last_success_at = datetime('now'),
            last_error = '',
            updated_by = ?,
            updated_at = datetime('now')
        WHERE service_id = 'google_drive'
      `).run(JSON.stringify(nextCfg), req.admin!.username);

      recordAuditLog(
        req.admin!.username,
        'CONNECT_GOOGLE_DRIVE',
        'google_drive',
        folder.id,
        `ربط حساب Google Drive (${account.emailAddress}) ومجلد "${folder.name}" (تم اكتشاف ${discovery.backups.length} نسخة سابقة)`
      );

      res.json({
        account,
        folder,
        folders: discovery.folders,
        backups: discovery.backups,
      });
    } catch (err: any) {
      res.status(400).json({ error: err?.message || 'تعذر ربط حساب Google Drive للنسخ الاحتياطي.' });
    }
  });

  app.get('/api/admin/drive-backup/list', requireAdmin, requireOwner, async (req: AdminRequest, res) => {
    try {
      const explicitToken = String(req.headers['x-google-access-token'] || req.query?.googleAccessToken || '').trim();
      const { accessToken } = await resolveDriveAccessToken(explicitToken);
      const folderName = getBackupPolicy().driveFolderName;
      const discovery = await listGoogleDriveBackups(accessToken, folderName);

      const db = getDb();
      const existingRow = db
        .prepare("SELECT config_json FROM integration_configs WHERE service_id = 'google_drive'")
        .get() as { config_json?: string } | undefined;
      let prevCfg: Record<string, unknown> = {};
      try {
        prevCfg = existingRow?.config_json ? JSON.parse(String(existingRow.config_json)) : {};
      } catch {
        prevCfg = {};
      }
      const nextCfg = {
        ...prevCfg,
        folderLabel: discovery.primaryFolder?.name || String(prevCfg.folderLabel || folderName),
        connectedGoogleEmail: discovery.account.emailAddress || String(prevCfg.connectedGoogleEmail || ''),
        driveFolderId: discovery.primaryFolder?.id || String(prevCfg.driveFolderId || ''),
      };
      db.prepare(`
        UPDATE integration_configs
        SET enabled = 1,
            status = 'connected',
            config_json = ?,
            last_success_at = datetime('now'),
            last_error = ''
        WHERE service_id = 'google_drive'
      `).run(JSON.stringify(nextCfg));

      res.json(discovery);
    } catch (err: any) {
      res.status(400).json({ error: err?.message || 'تعذر قراءة النسخ الاحتياطية من Google Drive.' });
    }
  });

  app.post('/api/admin/drive-backup/upload', requireAdmin, requireOwner, async (req: AdminRequest, res) => {
    try {
      const explicitToken = String(req.headers['x-google-access-token'] || req.body?.googleAccessToken || '').trim();
      const { accessToken } = await resolveDriveAccessToken(explicitToken);
      const requestedFilename = String(req.body?.filename || '').trim();

      if (requestedFilename) {
        const result = await syncExistingBackupToCloud({
          filename: requestedFilename,
          target: 'google_drive',
          actorUsername: req.admin!.username,
          googleAccessToken: accessToken,
        });
        res.json(result);
        return;
      }

      const backup = await createVerifiedBackup({
        source: 'manual',
        actorUsername: req.admin!.username,
        googleAccessToken: accessToken,
        syncCloud: true,
        destinations: ['local_disk', 'google_drive'],
      });

      const driveOutcome = backup.destinationResults?.find((d) => d.target === 'google_drive');
      if (!driveOutcome?.ok) {
        throw new Error(driveOutcome?.error || 'فشل رفع النسخة الاحتياطية إلى Google Drive.');
      }

      recordAuditLog(
        req.admin!.username,
        'UPLOAD_GOOGLE_DRIVE_BACKUP',
        'google_drive',
        backup.filename,
        `رفع نسخة موثقة إلى Google Drive (${driveOutcome.detail}، ${backup.recordCount} سجل)`
      );
      res.status(201).json({ backup, detail: driveOutcome.detail });
    } catch (err: any) {
      res.status(400).json({ error: err?.message || 'فشل رفع النسخة إلى Google Drive.' });
    }
  });

  app.post('/api/admin/drive-backup/inspect', requireAdmin, requireOwner, async (req: AdminRequest, res) => {
    try {
      const fileId = String(req.body?.fileId || '').trim();
      if (!fileId) {
        res.status(400).json({ error: 'يرجى تحديد ملف النسخة في Google Drive.' });
        return;
      }
      const explicitToken = String(req.headers['x-google-access-token'] || req.body?.googleAccessToken || '').trim();
      const { accessToken } = await resolveDriveAccessToken(explicitToken);
      const { buffer, metadata } = await downloadGoogleDriveBackupBuffer({ accessToken, fileId });
      const inspected = inspectBackupBuffer({
        buffer,
        filename: metadata.name,
        passphrase: String(req.body?.passphrase || ''),
      });
      res.json({ metadata, inspected });
    } catch (err: any) {
      res.status(400).json({ error: err?.message || 'تعذر تنزيل وفحص النسخة من Google Drive.' });
    }
  });

  app.post('/api/admin/drive-backup/restore', requireAdmin, requireOwner, async (req: AdminRequest, res) => {
    try {
      if (req.body?.confirmed !== true) {
        res.status(400).json({ error: 'يجب تأكيد عملية الاستعادة الصريحة قبل استبدال البيانات الحالية.' });
        return;
      }
      const fileId = String(req.body?.fileId || '').trim();
      if (!fileId) {
        res.status(400).json({ error: 'يرجى تحديد النسخة المطلوب استعادتها من Google Drive.' });
        return;
      }
      const explicitToken = String(req.headers['x-google-access-token'] || req.body?.googleAccessToken || '').trim();
      const { accessToken } = await resolveDriveAccessToken(explicitToken);
      const { buffer, metadata } = await downloadGoogleDriveBackupBuffer({ accessToken, fileId });
      const result = safeRestoreBackupFromDiskOrUpload({
        rawBuffer: buffer,
        filename: metadata.name,
        passphrase: String(req.body?.passphrase || ''),
        actorUsername: req.admin!.username,
        source: 'google_drive',
      });
      emitSyncEvent({
        category: 'settings',
        action: 'SAFE_RESTORE_GOOGLE_DRIVE',
        admin: req.admin,
        isPublished: true,
        summary: `استعادة آمنة لبيانات المدرسة من Google Drive (${result.restoredRecordCount} سجل)`,
      });
      broadcastSettingsSync();
      res.json({ ...result, metadata });
    } catch (err: any) {
      res.status(400).json({ error: err?.message || 'فشلت عملية الاستعادة من Google Drive.' });
    }
  });

  app.get('/api/admin/storage/s3/list', requireAdmin, requireOwner, async (_req, res) => {
    try {
      const data = await listConfiguredS3Backups();
      res.json(data);
    } catch (err: any) {
      res.status(400).json({ error: err?.message || 'تعذر قراءة قائمة النسخ من التخزين السحابي.' });
    }
  });

  app.post('/api/admin/storage/s3/inspect', requireAdmin, requireOwner, async (req, res) => {
    try {
      const key = String(req.body?.key || '').trim();
      if (!key) {
        res.status(400).json({ error: 'يرجى تحديد مسار الملف في التخزين السحابي.' });
        return;
      }
      const buffer = await downloadBackupFromConfiguredS3(key);
      const inspected = inspectBackupBuffer({
        buffer,
        filename: key.split('/').pop() || 's3-backup.db',
        passphrase: String(req.body?.passphrase || ''),
      });
      res.json({ key, inspected });
    } catch (err: any) {
      res.status(400).json({ error: err?.message || 'تعذر تنزيل وفحص النسخة من التخزين السحابي.' });
    }
  });

  app.post('/api/admin/storage/s3/restore', requireAdmin, requireOwner, async (req: AdminRequest, res) => {
    try {
      if (req.body?.confirmed !== true) {
        res.status(400).json({ error: 'يجب تأكيد الاستعادة الصريحة قبل استبدال بيانات المدرسة.' });
        return;
      }
      const key = String(req.body?.key || '').trim();
      if (!key) {
        res.status(400).json({ error: 'يرجى تحديد ملف النسخة السحابية المطلوب استعادتها.' });
        return;
      }
      const buffer = await downloadBackupFromConfiguredS3(key);
      const filename = key.split('/').pop() || 's3-backup.db';
      const result = safeRestoreBackupFromDiskOrUpload({
        rawBuffer: buffer,
        filename,
        passphrase: String(req.body?.passphrase || ''),
        actorUsername: req.admin!.username,
        source: 's3_storage',
      });
      emitSyncEvent({
        category: 'settings',
        action: 'SAFE_RESTORE_S3_STORAGE',
        admin: req.admin,
        isPublished: true,
        summary: `استعادة آمنة لبيانات المدرسة من التخزين السحابي (${result.restoredRecordCount} سجل)`,
      });
      broadcastSettingsSync();
      res.json({ ...result, key });
    } catch (err: any) {
      res.status(400).json({ error: err?.message || 'فشلت عملية الاستعادة من التخزين السحابي.' });
    }
  });

  // =========================================================================
  // SECURITY MONITORING & FULL AUDIT LOGS
  // =========================================================================

  app.get('/api/admin/security/overview', requireAdmin, requireOwner, (_req, res) => {
    const db = getDb();
    const attempts = db
      .prepare(`
        SELECT id, username_or_email as usernameOrEmail, auth_method as authMethod,
               success, ip_address as ipAddress, user_agent as userAgent,
               reason, created_at as createdAt
        FROM login_attempts
        ORDER BY id DESC
        LIMIT 80
      `)
      .all() as Array<Record<string, unknown>>;
    res.json({
      posture: {
        sessionSigning: process.env.SESSION_SECRET ? 'env_configured' : 'ephemeral_runtime',
        vaultKeySource: getVaultKeySource(),
        csrfOriginGuard: true,
        apiRateLimiting: true,
        loginBruteForceLockout: true,
        passwordHashing: 'scrypt (N=16384, r=8, p=1) + random salt',
        backupEncryption: 'AES-256-GCM + PBKDF2-SHA256 (100k iterations)',
        firestoreRulesHardened: true,
      },
      loginAttempts: attempts.map((a) => ({ ...a, success: Boolean(a.success) })),
    });
  });

  app.get('/api/admin/audit-logs', requireAdmin, (req, res) => {
    const limit = Math.max(10, Math.min(200, Number(req.query.limit || 100)));
    res.json({ auditLogs: listAuditLogs(limit) });
  });
}
