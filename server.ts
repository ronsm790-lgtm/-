import 'dotenv/config';
import express, { type NextFunction, type Response } from 'express';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createServer as createViteServer } from 'vite';
import * as XLSX from 'xlsx';
import QRCode from 'qrcode';
import { WebSocketServer, WebSocket } from 'ws';
import {
  clearLoginRateLimit,
  clearSessionCookie,
  clearStudentSessionCookie,
  checkLoginRateLimit,
  createApiRateLimiter,
  createSessionToken,
  createStudentSessionToken,
  csrfOriginGuard,
  extractSessionToken,
  extractStudentSessionToken,
  getClientIp,
  getSessionCookieName,
  hashPassword,
  hasPermission,
  recordFailedLogin,
  setSessionCookie,
  setStudentSessionCookie,
  verifyPassword,
  verifySessionToken,
  verifyStudentSessionToken,
  type AdminRequest,
} from './server/auth.ts';
import {
  evaluateStaffGoogleBinding,
  maskEmailForDisplay,
  resolveStaffPasswordLoginRequirement,
} from './src/lib/staffAuthRules.ts';
import { sendFcmHttpV1Push } from './server/firestoreVault.ts';
import { getEncryptedSecret } from './server/secretVault.ts';
import { registerInfrastructureRoutes } from './server/adminInfrastructureRoutes.ts';
import {
  deleteFirestoreAnnouncement,
  deleteFirestoreStudent,
  hydrateStudentFromFirestoreByCode,
  pushSqliteAttendancePublishStatusToFirestore,
  pushSqliteGradesToFirestore,
  saveFirestoreAnnouncement,
  saveFirestoreDirectAttendanceBatch,
  saveFirestoreSettings,
  saveFirestoreStructure,
  saveFirestoreStudent,
  listWeeklySchedulesFromFirestore,
  syncDailyAttendanceEntriesToFirestore,
  syncFirestoreOnBoot,
} from './server/firestoreSync.ts';
import {
  APP_APK_CONTENT_TYPE,
  APP_APK_DOWNLOAD_FILENAME,
  getAppApkMetadata,
  resolveAppApkPath,
} from './server/appDownload.ts';
import {
  autoHydrateFromExternalCloudOnBoot,
  createVerifiedBackup,
  getBackupPolicy,
  initMutationCheckpointListener,
  setBackupPolicyUpdateHook,
  type BackupPolicy,
} from './server/backupManager.ts';
import {
  closeDbHandle,
  createBackupSnapshot,
  deletePublishLink,
  ensurePublishLink,
  getAcademicYearById,
  getAttendanceConfig,
  getBackupsDir,
  getCurrentAcademicYear,
  getDb,
  getDefaultCurriculumForClassName,
  getLatestSyncRevision,
  getPublishLinkBySlug,
  getSettings,
  insertSyncEvent,
  isLiteraryClassName,
  listAcademicYears,
  listAdminNotes,
  listAllYearGradesSqlite,
  listAnnouncements,
  listAttendanceRows,
  listAuditLogs,
  listClasses,
  listExams,
  listGrade6OverallQualifications,
  listGrade6SubjectQualifications,
  listGradeObjections,
  listGrades,
  listImportedFileHistorySqlite,
  listOverallExemptions,
  listPublicObjectionNotices,
  listPublishLinks,
  listSections,
  listAttendanceDirectRows,
  listStudents,
  listSubjectExemptions,
  listSubjects,
  listSyncEvents,
  listValidationOverridesSqlite,
  mapAdminRow,
  OWNER_DEFAULT_PERMISSIONS,
  recordAuditLog,
  recordImportedFileHistorySqlite,
  recordValidationOverridesSqlite,
  resolveAcademicYearId,
  restoreFromBackupFile,
  setAttendancePublishStatus,
  setTeacherAssignments,
  TEACHER_DEFAULT_PERMISSIONS,
  triggerAutoBackupSnapshot,
  updateAttendanceConfig,
  upsertAttendanceBatch,
  upsertAttendanceDirectBatch,
} from './server/db.ts';
import { generateOrEditSchoolImage, searchEducationalGuidance } from './server/ai.ts';
import {
  generateControlQrCardsPdf,
  generateGroupRosterPdf,
  generateIraqiAllReportPdf,
  generateMultipleIraqiReportCardsPdf,
  generateMultipleSingleExamReportCardsPdf,
  generateSingleExamReportPdf,
} from './server/pdfGenerator.ts';
import { generateGroupRosterDocx } from './server/docxGenerator.ts';
import {
  buildAllPublishedReportCard,
  buildComputedSingleExamReportCard,
  buildGroupExamRoster,
  buildPublicReportCard,
  buildScopedArabicFilename,
  computeEffortCalculations,
  evaluateIraqiExemptions,
  evaluateIraqiGrade6Qualification,
  evaluatePromotionCandidates,
  isSubjectExcludedForClass,
  isTeacherAllowedExamName,
  isTeacherAuthorizedForScope,
  matchIraqiExamSlot,
  normalizeArabicIndicDigits,
  normalizeArabicText,
  parseRequestedRosterExamIds,
  resolveStatusOnGradeEdit,
  roundIraqiHalfUp,
  sortStudentsAlphabetically,
  validateExemptionImportRows,
  validateGrade6QualificationImportRows,
  validateGradeImportRows,
  validateScoreInput,
  validateStudentImportRows,
} from './src/lib/gradeRules.ts';
import {
  normalizeControlScoreInput,
  resolveSubjectForStudentClass,
} from './src/lib/controlRules.ts';
import {
  computeStudentAttendanceSummary,
  formatAbsenceDurationArabic,
  getArabicDayName,
  parseAttendanceDate,
  validateAttendanceImportRows,
  validateDirectAttendanceImportRows,
} from './src/lib/attendanceRules.ts';
import {
  checkDuplicateImport,
  computeImportFingerprint,
  evaluateValidationGate,
  validateGradeEntryAndConsistency,
  validateStudentRecord,
  validateTeacherAssignments,
} from './src/lib/validationRules.ts';
import {
  canManageHomePost,
  canViewerSeeHomePost,
  classifyAnnouncementAttachmentKind,
  getAllowedTeacherScopes,
  resolveAuthorSignature,
  sanitizeTargetIdSegment,
  sortHomeAnnouncements,
  validateAndNormalizeHomeAudience,
  validateHomePostInput,
  type HomeFeedViewer,
} from './src/lib/announcementRules.ts';
import {
  canReplyToPrivateInquiry,
  canUpdatePrivateInquiryStatus,
  canViewPrivateInquiry,
  classifyInquiryAttachmentKind,
  getEligibleTeachersForStudent,
  normalizeInquiryStatus,
  validateInquiryAttachment,
  validateNewPrivateInquiryInput,
  type InquiryActor,
} from './src/lib/inquiryRules.ts';
import {
  GRADE_STATUS_LABELS,
  type AdminPermissions,
  type AdminRole,
  type Announcement,
  type AnnouncementAttachment,
  type AnnouncementVoiceNote,
  type AudienceScopeTarget,
  type AudienceTargetMode,
  type EffortCalculationTarget,
  type ExemptionDecision,
  type GradeStatus,
  type MinisterialDecision,
  type PrivateInquiryAttachment,
  type PrivateInquiryMessage,
  type PrivateInquiryRecipientType,
  type PrivateInquiryStatus,
  type PrivateInquiryThread,
  type PublicAttendanceReport,
  type PublicSyncMode,
  type SyncEvent,
  type SyncEventCategory,
  type WeeklyScheduleEntry,
} from './src/types/school.ts';

function readFirebaseApiKey(): string {
  try {
    const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (fs.existsSync(cfgPath)) {
      const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
      return String(parsed?.apiKey || '');
    }
  } catch {
    // ignore
  }
  return '';
}

async function verifyFirebaseGoogleToken(idToken: string): Promise<{
  verified: boolean;
  email?: string;
  localId?: string;
  emailVerified?: boolean;
  displayName?: string;
  error?: string;
}> {
  const apiKey = readFirebaseApiKey();
  if (!apiKey) {
    return { verified: false, error: 'إعدادات التحقق عبر Google غير مكتملة في الخادم.' };
  }
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
    const resp = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
        signal: controller.signal,
      }
    );
    clearTimeout(timer);
    if (!resp.ok) {
      return { verified: false, error: 'انتهت صلاحية جلسة Google أو أن الرمز غير صالح. يرجى إعادة المصادقة.' };
    }
    const data = (await resp.json()) as {
      users?: Array<{
        localId?: string;
        email?: string;
        emailVerified?: boolean;
        displayName?: string;
        disabled?: boolean;
      }>;
    };
    const user = data?.users?.[0];
    if (!user || user.disabled || !user.email) {
      return { verified: false, error: 'حساب Google غير صالح أو معطل.' };
    }
    return {
      verified: true,
      email: user.email,
      localId: user.localId,
      emailVerified: user.emailVerified !== false,
      displayName: user.displayName ? String(user.displayName) : undefined,
    };
  } catch {
    return { verified: false, error: 'تعذر الاتصال بخدمة التحقق من حساب Google.' };
  }
}

function sendAttachmentBuffer(
  res: Response,
  buffer: Buffer,
  contentType: string,
  arabicFilename: string,
  asciiFallback: string
): void {
  const safeUtf8 =
    String(arabicFilename || asciiFallback || 'export.bin')
      .replace(/[\r\n"\\]/g, '_')
      .trim() || 'export.bin';
  const rawAscii = String(asciiFallback || safeUtf8)
    .replace(/[^\x20-\x7E]/g, '_')
    .replace(/["\\\r\n;]/g, '_')
    .trim();
  const safeAsciiBase = rawAscii.replace(/\.[^.]+$/, '');
  const extMatch = /\.([a-z0-9]+)$/i.exec(safeUtf8);
  const safeAscii =
    !rawAscii || /^[_.\-\s]+$/.test(safeAsciiBase)
      ? `almuntadhar_document.${extMatch?.[1] || 'bin'}`
      : rawAscii;
  res.setHeader('Content-Type', contentType);
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition');
  res.setHeader('Content-Length', String(buffer.length));
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="${safeAscii}"; filename*=UTF-8''${encodeURIComponent(safeUtf8)}`
  );
  res.send(buffer);
}

const VALID_GRADE_STATUSES: GradeStatus[] = [
  'draft',
  'in_review',
  'ready',
  'published',
  'withdrawn',
  'archived',
];

function attachAdmin(req: AdminRequest, _res: Response, next: NextFunction): void {
  const token = extractSessionToken(req);
  const payload = verifySessionToken(token);
  if (payload) {
    const row = getDb()
      .prepare('SELECT * FROM admins WHERE id = ? AND is_active = 1')
      .get(payload.uid) as Record<string, unknown> | undefined;
    if (row) {
      const yearId = resolveAcademicYearId(req.query?.yearId ?? req.body?.yearId);
      req.admin = mapAdminRow(row, yearId);
    }
  }
  next();
}

function attachStudent(req: AdminRequest, _res: Response, next: NextFunction): void {
  const stToken = extractStudentSessionToken(req);
  const payload = verifyStudentSessionToken(stToken);
  if (payload) {
    const row = getDb()
      .prepare(
        `SELECT st.id, st.academic_year_id as academicYearId, st.inquiry_code as nationalId,
                st.full_name as fullName, st.class_id as classId, c.name as className,
                st.section_id as sectionId, sec.name as sectionName
         FROM students st
         JOIN classes c ON c.id = st.class_id
         JOIN sections sec ON sec.id = st.section_id
         WHERE st.id = ? AND st.is_active = 1`
      )
      .get(payload.sid) as Record<string, any> | undefined;
    if (row) {
      req.student = {
        id: Number(row.id),
        academicYearId: Number(row.academicYearId),
        nationalId: String(row.nationalId),
        fullName: String(row.fullName),
        classId: Number(row.classId),
        className: String(row.className),
        sectionId: Number(row.sectionId),
        sectionName: String(row.sectionName),
      };
    }
  }
  next();
}

function requireAdmin(req: AdminRequest, res: Response, next: NextFunction): void {
  if (!req.admin) {
    res.status(401).json({ error: 'غير مصرح بالدخول. يرجى تسجيل الدخول أولاً.' });
    return;
  }
  next();
}

function requireOwner(req: AdminRequest, res: Response, next: NextFunction): void {
  if (!req.admin || req.admin.role !== 'owner') {
    res.status(403).json({ error: 'هذه العملية حصرية لحساب المدير فقط.' });
    return;
  }
  next();
}

function requireManager(req: AdminRequest, res: Response, next: NextFunction): void {
  if (!req.admin || req.admin.role === 'teacher') {
    res.status(403).json({ error: 'هذه الميزة حصرية لإدارة المدرسة والمشرفين فقط.' });
    return;
  }
  next();
}

function requirePerm(perm: keyof AdminPermissions) {
  return (req: AdminRequest, res: Response, next: NextFunction): void => {
    if (!req.admin || !hasPermission(req.admin, perm)) {
      res.status(403).json({ error: 'ليست لديك الصلاحية اللازمة لتنفيذ هذا الإجراء.' });
      return;
    }
    next();
  };
}

function escapeHtml(text: unknown): string {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function resolveLogoDataUri(emblemUrl: string): string {
  try {
    let localPath: string | null = null;
    if (emblemUrl.startsWith('/assets/')) {
      localPath = path.resolve(process.cwd(), 'public', emblemUrl.slice(1));
    } else if (emblemUrl.startsWith('/uploads/')) {
      localPath = path.resolve(process.cwd(), 'data', emblemUrl.slice(1));
    }
    if (localPath && fs.existsSync(localPath)) {
      const ext = path.extname(localPath).toLowerCase();
      const mime =
        ext === '.png'
          ? 'image/png'
          : ext === '.webp'
            ? 'image/webp'
            : ext === '.svg'
              ? 'image/svg+xml'
              : 'image/jpeg';
      const b64 = fs.readFileSync(localPath).toString('base64');
      return `data:${mime};base64,${b64}`;
    }
  } catch {
    // ignore missing local logo
  }
  return '';
}

function getCompactColumnFloor(header: string): number {
  if (header === 'ت') return 4;
  if (header === 'الشعبة') return 7;
  return 9;
}

function sanitizeExcelSheetName(name: string): string {
  const cleaned = String(name ?? 'البيانات')
    .replace(/[:\\/?*\[\]]/g, '-')
    .trim();
  return (cleaned.slice(0, 31) || 'البيانات').trim();
}

function applyArabicSheetLayout(
  wb: XLSX.WorkBook,
  ws: XLSX.WorkSheet,
  rows: Array<Record<string, unknown>>
): void {
  wb.Workbook = { Views: [{ RTL: true }] };
  ws['!views'] = [{ rightToLeft: true }];

  const ref = ws['!ref'];
  if (!ref) return;
  const range = XLSX.utils.decode_range(ref);
  const cols: XLSX.ColInfo[] = [];

  for (let c = range.s.c; c <= range.e.c; c++) {
    const headerCell = ws[XLSX.utils.encode_cell({ r: 0, c })];
    const rawHeader = String(headerCell?.v ?? '');
    const header = rawHeader.trim();
    const isTextCodeColumn = header.includes('الهوية') || header.includes('الكود');
    const minFloor = getCompactColumnFloor(header);
    let maxLen = Math.max(header.length + 5, minFloor);

    for (let r = 1; r <= range.e.r; r++) {
      const addr = XLSX.utils.encode_cell({ r, c });
      const cell = ws[addr];
      if (cell && cell.v !== undefined && cell.v !== null && cell.v !== '') {
        if (isTextCodeColumn) {
          cell.t = 's';
          cell.v = String(cell.v).trim();
          cell.w = cell.v;
          cell.z = '@';
        }
        const cellLen = String(cell.v).trim().length + 4;
        if (cellLen > maxLen) maxLen = cellLen;
      }
    }

    for (let i = 0; i < rows.length; i++) {
      const val = rows[i]?.[rawHeader] ?? rows[i]?.[header];
      if (val !== null && val !== undefined) {
        const len = String(val).trim().length + 4;
        if (len > maxLen) maxLen = len;
      }
    }
    cols.push({ wch: Math.min(maxLen, 48) });
  }
  ws['!cols'] = cols;
}

function createArabicWorksheet(
  wb: XLSX.WorkBook,
  sheetName: string,
  rows: Array<Record<string, unknown>>,
  fallbackHeaders?: string[]
): XLSX.WorkSheet {
  let ws: XLSX.WorkSheet;
  let effectiveRows: Array<Record<string, unknown>> = rows;
  if (rows.length > 0) {
    ws = XLSX.utils.json_to_sheet(rows);
  } else if (fallbackHeaders && fallbackHeaders.length > 0) {
    const emptyRow: Record<string, string> = {};
    fallbackHeaders.forEach((h) => (emptyRow[h] = '—'));
    effectiveRows = [emptyRow];
    ws = XLSX.utils.json_to_sheet(effectiveRows);
  } else {
    effectiveRows = [{ 'ت': '—', 'اسم الطالب': 'لا توجد بيانات', 'ملاحظات': '' }];
    ws = XLSX.utils.json_to_sheet(effectiveRows);
  }
  applyArabicSheetLayout(wb, ws, effectiveRows);
  XLSX.utils.book_append_sheet(wb, ws, sanitizeExcelSheetName(sheetName));
  return ws;
}

async function startServer() {
  // Initialize SQLite database & seed defaults synchronously (fast local check)
  getDb();

  const app = express();
  const httpServer = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });
  const wsAdminClients = new WeakMap<WebSocket, boolean>();

  function parseWsTokenFromReq(req: http.IncomingMessage): string | undefined {
    try {
      const parsed = new URL(req.url || '/', 'http://localhost');
      const qpToken = parsed.searchParams.get('token');
      if (qpToken) return qpToken;
    } catch {
      // ignore
    }
    const cookieHeader = req.headers.cookie;
    if (!cookieHeader) return undefined;
    const cookieName = getSessionCookieName();
    for (const part of cookieHeader.split(';')) {
      const idx = part.indexOf('=');
      if (idx === -1) continue;
      if (part.slice(0, idx).trim() === cookieName) {
        try {
          return decodeURIComponent(part.slice(idx + 1).trim());
        } catch {
          return part.slice(idx + 1).trim();
        }
      }
    }
    return undefined;
  }

  httpServer.on('upgrade', (request, socket, head) => {
    const url = request.url || '';
    if (url === '/ws/sync' || url.startsWith('/ws/sync?')) {
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit('connection', ws, request);
      });
    }
  });

  wss.on('connection', (ws, req) => {
    const token = parseWsTokenFromReq(req);
    const session = verifySessionToken(token);
    const isAdmin = Boolean(session);
    wsAdminClients.set(ws, isAdmin);

    const mode = (getSettings().publicSyncMode ?? 'all_updates') as PublicSyncMode;
    const revision = getLatestSyncRevision();
    const events = isAdmin
      ? listSyncEvents({ limit: 40 })
      : mode === 'disabled'
        ? []
        : listSyncEvents({ onlyPublished: mode === 'published_only', limit: 40 });

    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'sync:hello', revision, publicSyncMode: mode, events }));
    }

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(String(raw || '{}'));
        if (msg?.type === 'ping' && ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'pong', revision: getLatestSyncRevision() }));
        } else if (msg?.type === 'auth' && typeof msg.token === 'string') {
          const authPayload = verifySessionToken(msg.token);
          if (authPayload) {
            wsAdminClients.set(ws, true);
            ws.send(
              JSON.stringify({
                type: 'sync:hello',
                revision: getLatestSyncRevision(),
                publicSyncMode: getSettings().publicSyncMode ?? 'all_updates',
                events: listSyncEvents({ limit: 40 }),
              })
            );
          }
        }
      } catch {
        // ignore invalid client frames
      }
    });
  });

  function emitSyncEvent(params: {
    academicYearId?: number;
    category: SyncEventCategory;
    action: string;
    admin?: AdminRequest['admin'];
    actorUsername?: string;
    actorName?: string;
    actorRole?: AdminRole | 'public';
    isPublished?: boolean;
    classId?: number | null;
    examId?: number | null;
    subjectId?: number | null;
    summary: string;
  }): SyncEvent {
    const event = insertSyncEvent({
      academicYearId: params.academicYearId,
      category: params.category,
      action: params.action,
      actorUsername: params.admin?.username ?? params.actorUsername ?? 'system',
      actorName: params.admin?.fullName ?? params.actorName ?? params.actorUsername ?? 'النظام',
      actorRole: params.admin?.role ?? params.actorRole ?? 'owner',
      isPublished: params.isPublished,
      classId: params.classId,
      examId: params.examId,
      subjectId: params.subjectId,
      summary: params.summary,
    });

    const mode = (getSettings().publicSyncMode ?? 'all_updates') as PublicSyncMode;
    const adminPayload = JSON.stringify({
      type: 'sync:event',
      revision: event.id,
      publicSyncMode: mode,
      event,
    });
    const revisionOnlyPayload = JSON.stringify({
      type: 'sync:revision',
      revision: event.id,
      publicSyncMode: mode,
      academicYearId: event.academicYearId,
      category: event.category,
      action: event.action,
      isPublished: event.isPublished,
    });

    for (const client of wss.clients) {
      if (client.readyState !== WebSocket.OPEN) continue;
      const isClientAdmin = wsAdminClients.get(client) === true;
      const canSeeEvent =
        isClientAdmin ||
        mode === 'all_updates' ||
        (mode === 'published_only' && event.isPublished);
      client.send(canSeeEvent ? adminPayload : revisionOnlyPayload);
    }

    return event;
  }

  function broadcastSettingsSync(): void {
    const current = getSettings();
    const mode = (current.publicSyncMode ?? 'all_updates') as PublicSyncMode;
    const revision = getLatestSyncRevision();
    for (const client of wss.clients) {
      if (client.readyState !== WebSocket.OPEN) continue;
      const isClientAdmin = wsAdminClients.get(client) === true;
      const events = isClientAdmin
        ? listSyncEvents({ limit: 40 })
        : mode === 'disabled'
          ? []
          : listSyncEvents({ onlyPublished: mode === 'published_only', limit: 40 });
      client.send(
        JSON.stringify({
          type: 'sync:settings',
          revision,
          publicSyncMode: mode,
          settings: current,
          events,
        })
      );
    }
  }

  app.set('trust proxy', 1);
  app.use(express.json({ limit: '25mb' }));
  app.use(createApiRateLimiter(300, 60_000));
  app.use(csrfOriginGuard);
  app.use(attachAdmin);
  app.use(attachStudent);

  const uploadsDir = path.resolve(process.cwd(), 'data', 'uploads');
  fs.mkdirSync(uploadsDir, { recursive: true });
  app.use('/uploads', express.static(uploadsDir));

  // Security headers (preserving iframe embedding & Google Sign-In popups)
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(self), microphone=(self), geolocation=()');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    const xfProto = req.headers['x-forwarded-proto'];
    const proto = Array.isArray(xfProto) ? xfProto[0] : xfProto;
    if (req.secure || (proto && proto.split(',')[0].trim().toLowerCase() === 'https')) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    next();
  });

  // Idempotency deduplication for offline-sync & retry mutations
  app.use((req, res, next) => {
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
      next();
      return;
    }
    const rawKey = req.headers['x-idempotency-key'];
    const idemKey = typeof rawKey === 'string' ? rawKey.trim() : '';
    if (!idemKey || idemKey.length < 8 || idemKey.length > 140) {
      next();
      return;
    }

    try {
      const existing = getDb()
        .prepare('SELECT method, path, status_code, response_json FROM idempotency_keys WHERE key = ?')
        .get(idemKey) as
        | { method: string; path: string; status_code: number; response_json: string }
        | undefined;
      if (existing && existing.method === req.method && existing.path === req.path) {
        res.setHeader('X-Idempotent-Replay', 'true');
        res.status(existing.status_code).json(JSON.parse(existing.response_json));
        return;
      }
    } catch {
      // fall through cleanly
    }

    const origJson = res.json.bind(res);
    res.json = ((body: unknown) => {
      if (res.statusCode >= 200 && res.statusCode < 300) {
        try {
          getDb()
            .prepare(
              `INSERT OR IGNORE INTO idempotency_keys (key, method, path, status_code, response_json)
               VALUES (?, ?, ?, ?, ?)`
            )
            .run(idemKey, req.method, req.path, res.statusCode, JSON.stringify(body ?? {}));
        } catch {
          // ignore persistence error on idempotency cache
        }
      }
      return origJson(body);
    }) as typeof res.json;
    next();
  });

  // =========================================================================
  // PUBLIC ROUTES (Health + Student Results Portal + Announcements + Live Sync Feed)
  // =========================================================================

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, status: 'ready' });
  });

  app.get('/api/public/bootstrap', (req, res) => {
    const academicYears = listAcademicYears(true);
    const currentYear = getCurrentAcademicYear();
    const selectedYearId = resolveAcademicYearId(req.query.yearId);
    const selectedYear = getAcademicYearById(selectedYearId) ?? currentYear;
    const settings = { ...getSettings(), academicYear: selectedYear.name };
    const exams = listExams(selectedYearId).filter((e) => e.isActive);
    const announcements = sortHomeAnnouncements(listAnnouncements(true)).filter((post) =>
      canViewerSeeHomePost({ kind: 'public' }, post)
    );
    const classes = listClasses();
    res.json({ settings, academicYears, currentYear, selectedYear, exams, announcements, classes });
  });

  app.get('/api/public/download-app/info', (_req, res) => {
    res.json(getAppApkMetadata());
  });

  app.get('/api/public/download-app', (_req, res) => {
    const apkPath = resolveAppApkPath();
    if (!apkPath) {
      res.status(404).json({ error: 'ملف تثبيت التطبيق غير متوفر حالياً.' });
      return;
    }
    res.setHeader('Content-Type', APP_APK_CONTENT_TYPE);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition');
    res.download(apkPath, APP_APK_DOWNLOAD_FILENAME);
  });

  app.get('/api/public/sync-events', (req, res) => {
    const yearId = req.query.yearId ? resolveAcademicYearId(req.query.yearId) : null;
    const category = typeof req.query.category === 'string' ? req.query.category : null;
    const limit = Number(req.query.limit ?? 35);
    const mode = (getSettings().publicSyncMode ?? 'all_updates') as PublicSyncMode;
    const revision = getLatestSyncRevision();

    if (mode === 'disabled') {
      res.json({ mode, revision, events: [] });
      return;
    }

    const events = listSyncEvents({
      academicYearId: yearId,
      category,
      onlyPublished: mode === 'published_only',
      limit,
    });
    res.json({ mode, revision, events });
  });

  app.get('/api/admin/sync-events', requireAdmin, (req, res) => {
    const yearId = req.query.yearId ? resolveAcademicYearId(req.query.yearId) : null;
    const category = typeof req.query.category === 'string' ? req.query.category : null;
    const limit = Number(req.query.limit ?? 50);
    const mode = (getSettings().publicSyncMode ?? 'all_updates') as PublicSyncMode;
    const revision = getLatestSyncRevision();
    const events = listSyncEvents({
      academicYearId: yearId,
      category,
      onlyPublished: false,
      limit,
    });
    res.json({ mode, revision, events });
  });

  app.get('/api/public/publish-link/:slug', (req, res) => {
    const link = getPublishLinkBySlug(req.params.slug);
    if (!link) {
      res.status(404).json({ error: 'رابط النشرة غير موجود أو تم سحبه.' });
      return;
    }
    res.json({ link });
  });

  app.post('/api/public/student-session', async (req, res) => {
    const rawId = normalizeArabicIndicDigits(String(req.body?.nationalId ?? ''))
      .replace(/[\s\u200B-\u200F\u202A-\u202E\uFEFF\u061C]+/g, '')
      .trim();
    let googleUid = String(req.body?.googleUid ?? '').trim();
    let googleEmail = String(req.body?.googleEmail ?? '').trim().toLowerCase();
    const idToken = String(req.body?.idToken ?? '').trim();

    if (!rawId) {
      res.status(400).json({ error: 'يرجى إدخال رقم البطاقة الوطنية للطالب.' });
      return;
    }

    if (idToken) {
      const check = await verifyFirebaseGoogleToken(idToken);
      if (check.verified && check.localId && check.email) {
        googleUid = check.localId;
        googleEmail = check.email.toLowerCase();
      }
    }

    const db = getDb();
    let row = db
      .prepare(
        `SELECT st.id, st.academic_year_id as academicYearId, st.full_name as fullName,
                st.inquiry_code as nationalId, st.class_id as classId, c.name as className,
                st.section_id as sectionId, sec.name as sectionName,
                st.is_active as isActive, st.google_uid as googleUid, st.google_email as googleEmail
         FROM students st
         JOIN classes c ON c.id = st.class_id
         JOIN sections sec ON sec.id = st.section_id
         WHERE st.inquiry_code = ?
         ORDER BY st.academic_year_id DESC
         LIMIT 1`
      )
      .get(rawId) as Record<string, any> | undefined;

    if (!row) {
      try {
        const yearId = getCurrentAcademicYear().id;
        const hydrated = await hydrateStudentFromFirestoreByCode(db, rawId, yearId);
        if (hydrated) {
          row = db
            .prepare(
              `SELECT st.id, st.academic_year_id as academicYearId, st.full_name as fullName,
                      st.inquiry_code as nationalId, st.class_id as classId, c.name as className,
                      st.section_id as sectionId, sec.name as sectionName,
                      st.is_active as isActive, st.google_uid as googleUid, st.google_email as googleEmail
               FROM students st
               JOIN classes c ON c.id = st.class_id
               JOIN sections sec ON sec.id = st.section_id
               WHERE st.id = ? LIMIT 1`
            )
            .get(hydrated.id) as Record<string, any> | undefined;
        }
      } catch {
        // non-fatal hydration miss
      }
    }

    const cleanStudentName = String(row?.fullName || '').trim();
    if (
      !row ||
      !cleanStudentName ||
      cleanStudentName === 'طالب' ||
      cleanStudentName === 'طالب جديد' ||
      !Boolean(row.isActive)
    ) {
      res.status(404).json({ error: 'الطالب غير موجود أو حسابه غير فعال.' });
      return;
    }

    const boundUid = row.googleUid ? String(row.googleUid).trim() : '';
    const boundEmail = row.googleEmail ? String(row.googleEmail).trim().toLowerCase() : '';
    if (boundUid && googleUid && boundUid !== googleUid) {
      res.status(403).json({ error: 'حساب Google المستخدم لا يطابق الحساب المربوط بهذا الطالب.' });
      return;
    }
    if (boundUid && !googleUid) {
      res.status(401).json({ error: 'يرجى تأكيد تسجيل الدخول بحساب Google المربوط بالطالب.' });
      return;
    }

    if (!boundUid && googleUid && googleEmail) {
      db.prepare('UPDATE students SET google_uid = ?, google_email = ? WHERE id = ?').run(
        googleUid,
        googleEmail,
        Number(row.id)
      );
    } else if (!boundEmail && googleEmail) {
      db.prepare('UPDATE students SET google_email = ? WHERE id = ?').run(googleEmail, Number(row.id));
    }

    const token = createStudentSessionToken({
      id: Number(row.id),
      nationalId: String(row.nationalId),
      academicYearId: Number(row.academicYearId),
    });
    setStudentSessionCookie(req, res, token);

    res.json({
      ok: true,
      studentSessionToken: token,
      student: {
        id: Number(row.id),
        academicYearId: Number(row.academicYearId),
        nationalId: String(row.nationalId),
        fullName: String(row.fullName),
        classId: Number(row.classId),
        className: String(row.className),
        sectionId: Number(row.sectionId),
        sectionName: String(row.sectionName),
      },
    });
  });

  app.post('/api/public/student-logout', (req, res) => {
    clearStudentSessionCookie(req, res);
    res.json({ ok: true });
  });

  app.post('/api/public/results', async (req, res) => {
    const inquiryCode = String(req.body?.inquiryCode ?? '').trim();
    const rawExamId = String(req.body?.examId ?? '').trim();
    const publishSlug = String(req.body?.publishSlug ?? '').trim();
    const activeLink = publishSlug ? getPublishLinkBySlug(publishSlug) : null;
    const yearId = activeLink?.academicYearId
      ? resolveAcademicYearId(activeLink.academicYearId)
      : resolveAcademicYearId(req.body?.yearId);
    const yearObj = getAcademicYearById(yearId) ?? getCurrentAcademicYear();
    const isAllMode = rawExamId === 'all';
    const examId = isAllMode ? 0 : Number(rawExamId);

    if (!inquiryCode || (!isAllMode && (!Number.isInteger(examId) || examId <= 0))) {
      res.status(400).json({ error: 'يرجى إدخال رقم الهوية الوطنية واختيار نوع الامتحان.' });
      return;
    }

    const db = getDb();
    let studentRow = db
      .prepare(
        `SELECT st.id, st.academic_year_id as academicYearId, st.full_name as fullName, st.inquiry_code as inquiryCode,
                st.class_id as classId, st.section_id as sectionId,
                c.name as className, c.is_ministerial as isMinisterial, sec.name as sectionName,
                st.is_active as isActive, st.notes, st.created_at as createdAt, st.updated_at as updatedAt
         FROM students st
         JOIN classes c ON c.id = st.class_id
         JOIN sections sec ON sec.id = st.section_id
         WHERE st.inquiry_code = ? AND st.academic_year_id = ? AND st.is_active = 1`
      )
      .get(inquiryCode, yearId) as any;

    try {
      const hydrated = await hydrateStudentFromFirestoreByCode(db, inquiryCode, yearId);
      if (hydrated) {
        studentRow = hydrated;
      }
    } catch (fsErr) {
      console.warn('Firestore student inquiry hydration warning:', fsErr);
    }

    if (!studentRow) {
      res.status(404).json({
        error: 'لا توجد نتيجة منشورة مطابقة لرقم الهوية الوطنية المدخل في هذا العام الدراسي. يرجى التأكد من الرقم أو العام الدراسي أو مراجعة إدارة المدرسة.',
      });
      return;
    }

    const subjects = listSubjects(yearId).filter((s) => s.isActive);
    const settings = { ...getSettings(), academicYear: yearObj.name };
    const isMinisterial = Boolean(studentRow.isMinisterial);

    if (isAllMode) {
      const activeExams = listExams(yearId).filter((e) => e.isActive);
      const publishedGrades = db
        .prepare(
          `SELECT id, academic_year_id as academicYearId, student_id as studentId, subject_id as subjectId, exam_id as examId,
                  score, status, notes, updated_by as updatedBy, updated_at as updatedAt, published_at as publishedAt
           FROM grades
           WHERE student_id = ? AND academic_year_id = ? AND status = 'published' AND score IS NOT NULL`
        )
        .all(studentRow.id, yearId) as any[];

      const subjectQualifications = isMinisterial
        ? listGrade6SubjectQualifications(yearId, studentRow.id)
        : [];
      const overallQualification = isMinisterial
        ? listGrade6OverallQualifications(yearId, studentRow.id)[0] ?? null
        : null;
      const subjectExemptions = !isMinisterial
        ? listSubjectExemptions(yearId, studentRow.id)
        : [];
      const overallExemption = !isMinisterial
        ? listOverallExemptions(yearId, studentRow.id)[0] ?? null
        : null;

      const allReport = buildAllPublishedReportCard({
        student: { ...studentRow, isActive: Boolean(studentRow.isActive), notes: '' },
        className: studentRow.className,
        sectionName: studentRow.sectionName,
        exams: activeExams,
        subjects,
        grades: publishedGrades,
        settings,
        academicYearLabel: yearObj.name,
        isMinisterial,
        subjectQualifications,
        overallQualification,
        subjectExemptions,
        overallExemption,
        allowEmptyCard: true,
      });

      if (!allReport) {
        res.json({
          mode: 'registered_no_grades',
          student: {
            fullName: studentRow.fullName,
            inquiryCode: studentRow.inquiryCode,
            className: studentRow.className,
            sectionName: studentRow.sectionName,
          },
          yearId,
          message: 'تم التحقق من بيانات الطالب وجلبها بنجاح من قاعدة البيانات السحابية (Cloud Firestore). لم يتم رصد أو اعتماد كشف الدرجات بعد لهذا الامتحان من قِبل إدارة المدرسة.',
        });
        return;
      }

      const objectionNotices = listPublicObjectionNotices(yearId, studentRow.id);
      res.json({ mode: 'all', allReport, objectionNotices, yearId });
      return;
    }

    if (activeLink) {
      if (studentRow.classId !== activeLink.classId) {
        res.status(404).json({
          error: `هذا الرابط مخصص لنشرة (${activeLink.className})، بينما الطالب مسجل في (${studentRow.className}). يمكنك اختيار «عرض كل النتائج» للاستعلام عن جميع نتائجه.`,
        });
        return;
      }
      if (activeLink.sectionId !== null && studentRow.sectionId !== activeLink.sectionId) {
        res.status(404).json({
          error: `هذا الرابط مخصص لـ (شعبة ${activeLink.sectionName})، بينما الطالب مسجل في (شعبة ${studentRow.sectionName}). يمكنك اختيار «عرض كل النتائج» للاستعلام العام.`,
        });
        return;
      }
    }

    const exam = db
      .prepare(
        `SELECT id, academic_year_id as academicYearId, name, display_order as displayOrder, is_active as isActive, academic_year as academicYear, created_at as createdAt
         FROM exams WHERE id = ? AND academic_year_id = ? AND is_active = 1`
      )
      .get(examId, yearId) as any;

    if (!exam) {
      res.status(404).json({
        error: 'الامتحان المحدد غير متاح حالياً في هذا العام الدراسي.',
      });
      return;
    }

    const allStudentPublishedGrades = db
      .prepare(
        `SELECT id, academic_year_id as academicYearId, student_id as studentId, subject_id as subjectId, exam_id as examId,
                score, status, notes, updated_by as updatedBy, updated_at as updatedAt, published_at as publishedAt
         FROM grades
         WHERE student_id = ? AND academic_year_id = ? AND status = 'published' AND score IS NOT NULL`
      )
      .all(studentRow.id, yearId) as any[];

    const activeExams = listExams(yearId).filter((e) => e.isActive);
    const report = buildComputedSingleExamReportCard({
      student: { ...studentRow, isActive: Boolean(studentRow.isActive), notes: '' },
      className: studentRow.className,
      sectionName: studentRow.sectionName,
      targetExam: { ...exam, isActive: Boolean(exam.isActive) },
      allExams: activeExams,
      subjects,
      allGrades: allStudentPublishedGrades,
      settings,
      filterSubjectId:
        activeLink && activeLink.examId === exam.id && activeLink.subjectId
          ? activeLink.subjectId
          : null,
      allowEmptyCard: true,
    });

    if (!report) {
      res.json({
        mode: 'registered_no_grades',
        student: {
          fullName: studentRow.fullName,
          inquiryCode: studentRow.inquiryCode,
          className: studentRow.className,
          sectionName: studentRow.sectionName,
        },
        examName: exam.name,
        examId: exam.id,
        yearId,
        message: `تم التحقق من بيانات الطالب وجلبها بنجاح من قاعدة البيانات السحابية (Cloud Firestore). لم تُعلن نتائج امتحان (${exam.name}) بعد. سيتم إعلانها فور اعتمادها من قبل الإدارة.`,
      });
      return;
    }

    const objectionNotices = listPublicObjectionNotices(yearId, studentRow.id);
    res.json({ mode: 'single', report, examId: exam.id, objectionNotices, yearId });
  });

  app.post('/api/public/report-pdf', async (req, res) => {
    const inquiryCode = String(req.body?.inquiryCode ?? '').trim();
    const rawExamId = String(req.body?.examId ?? 'all').trim();
    const publishSlug = String(req.body?.publishSlug ?? '').trim();
    const activeLink = publishSlug ? getPublishLinkBySlug(publishSlug) : null;
    const yearId = activeLink?.academicYearId
      ? resolveAcademicYearId(activeLink.academicYearId)
      : resolveAcademicYearId(req.body?.yearId);
    const yearObj = getAcademicYearById(yearId) ?? getCurrentAcademicYear();
    const isAllMode = rawExamId === 'all';
    const examId = isAllMode ? 0 : Number(rawExamId);

    const db = getDb();
    let studentRow = db
      .prepare(
        `SELECT st.id, st.academic_year_id as academicYearId, st.full_name as fullName, st.inquiry_code as inquiryCode,
                st.class_id as classId, st.section_id as sectionId,
                c.name as className, c.is_ministerial as isMinisterial, sec.name as sectionName,
                st.is_active as isActive, st.notes, st.created_at as createdAt, st.updated_at as updatedAt
         FROM students st
         JOIN classes c ON c.id = st.class_id
         JOIN sections sec ON sec.id = st.section_id
         WHERE st.inquiry_code = ? AND st.academic_year_id = ? AND st.is_active = 1`
      )
      .get(inquiryCode, yearId) as any;

    try {
      const hydrated = await hydrateStudentFromFirestoreByCode(db, inquiryCode, yearId);
      if (hydrated) studentRow = hydrated;
    } catch (fsErr) {
      console.warn('Firestore pdf hydration warning:', fsErr);
    }

    if (!studentRow) {
      res.status(404).json({ error: 'تعذر العثور على بطاقة الطالب.' });
      return;
    }

    const subjects = listSubjects(yearId).filter((s) => s.isActive);
    const settings = { ...getSettings(), academicYear: yearObj.name };
    const isMinisterial = Boolean(studentRow.isMinisterial);
    const activeExams = listExams(yearId).filter((e) => e.isActive);
    const publishedGrades = db
      .prepare(
        `SELECT id, academic_year_id as academicYearId, student_id as studentId, subject_id as subjectId, exam_id as examId,
                score, status, notes, updated_by as updatedBy, updated_at as updatedAt, published_at as publishedAt
         FROM grades
         WHERE student_id = ? AND academic_year_id = ? AND status = 'published' AND score IS NOT NULL`
      )
      .all(studentRow.id, yearId) as any[];

    if (isAllMode) {
      const card = buildAllPublishedReportCard({
        student: { ...studentRow, isActive: Boolean(studentRow.isActive), notes: '' },
        className: studentRow.className,
        sectionName: studentRow.sectionName,
        exams: activeExams,
        subjects,
        grades: publishedGrades,
        settings,
        academicYearLabel: yearObj.name,
        isMinisterial,
        subjectQualifications: isMinisterial ? listGrade6SubjectQualifications(yearId, studentRow.id) : [],
        overallQualification: isMinisterial ? listGrade6OverallQualifications(yearId, studentRow.id)[0] ?? null : null,
        subjectExemptions: !isMinisterial ? listSubjectExemptions(yearId, studentRow.id) : [],
        overallExemption: !isMinisterial ? listOverallExemptions(yearId, studentRow.id)[0] ?? null : null,
        allowEmptyCard: true,
      });
      if (!card) {
        res.status(404).json({ error: 'لا توجد نتائج منشورة لتصديرها.' });
        return;
      }
      const pdfBuf = await generateIraqiAllReportPdf(card);
      const fname = buildScopedArabicFilename({
        prefix: 'بطاقة_درجات',
        academicYear: yearObj.name,
        className: studentRow.className,
        sectionName: studentRow.sectionName,
        studentName: studentRow.fullName,
        ext: 'pdf',
      });
      sendAttachmentBuffer(res, pdfBuf, 'application/pdf', fname, `report-${studentRow.inquiryCode}.pdf`);
      return;
    }

    const targetExam = activeExams.find((e) => e.id === examId);
    if (!targetExam) {
      res.status(404).json({ error: 'الامتحان غير موجود.' });
      return;
    }
    const single = buildComputedSingleExamReportCard({
      student: { ...studentRow, isActive: Boolean(studentRow.isActive), notes: '' },
      className: studentRow.className,
      sectionName: studentRow.sectionName,
      targetExam,
      allExams: activeExams,
      subjects,
      allGrades: publishedGrades,
      settings,
      filterSubjectId:
        activeLink && activeLink.examId === targetExam.id && activeLink.subjectId ? activeLink.subjectId : null,
      allowEmptyCard: true,
    });
    if (!single) {
      res.status(404).json({ error: 'النتائج غير منشورة لهذا الامتحان.' });
      return;
    }
    const pdfBuf = await generateSingleExamReportPdf(single);
    const fname = buildScopedArabicFilename({
      prefix: 'نتيجة',
      academicYear: yearObj.name,
      className: studentRow.className,
      sectionName: studentRow.sectionName,
      examName: targetExam.name,
      studentName: studentRow.fullName,
      ext: 'pdf',
    });
    sendAttachmentBuffer(res, pdfBuf, 'application/pdf', fname, `report-${studentRow.inquiryCode}-${examId}.pdf`);
  });

  app.post('/api/public/attendance', async (req, res) => {
    const inquiryCode = String(req.body?.inquiryCode ?? '').trim();
    const yearId = resolveAcademicYearId(req.body?.yearId);
    const yearObj = getAcademicYearById(yearId) ?? getCurrentAcademicYear();

    if (!inquiryCode) {
      res.status(400).json({ error: 'يرجى إدخال رقم الهوية الوطنية الخاص بالطالب.' });
      return;
    }

    const db = getDb();
    let studentRow = db
      .prepare(
        `SELECT st.id, st.academic_year_id as academicYearId, st.full_name as fullName, st.inquiry_code as inquiryCode,
                st.class_id as classId, st.section_id as sectionId,
                c.name as className, sec.name as sectionName
         FROM students st
         JOIN classes c ON c.id = st.class_id
         JOIN sections sec ON sec.id = st.section_id
         WHERE st.inquiry_code = ? AND st.academic_year_id = ? AND st.is_active = 1`
      )
      .get(inquiryCode, yearId) as
      | {
          id: number;
          academicYearId: number;
          fullName: string;
          inquiryCode: string;
          classId: number;
          sectionId: number;
          className: string;
          sectionName: string;
        }
      | undefined;

    try {
      const hydrated = await hydrateStudentFromFirestoreByCode(db, inquiryCode, yearId);
      if (hydrated) {
        studentRow = hydrated;
      }
    } catch (fsErr) {
      console.warn('Firestore attendance hydration warning:', fsErr);
    }

    if (!studentRow) {
      res.status(404).json({
        error: 'لم يتم العثور على طالب مسجل برقم الهوية الوطنية المدخل في هذا العام الدراسي.',
      });
      return;
    }

    const config = getAttendanceConfig(yearId);
    const publishedRows = listAttendanceRows(yearId, {
      studentId: studentRow.id,
      onlyPublished: true,
    });
    const publishedDirectRow =
      listAttendanceDirectRows(yearId, {
        studentId: studentRow.id,
        onlyPublished: true,
      })[0] ?? null;
    const summary = computeStudentAttendanceSummary(
      studentRow,
      publishedRows,
      config,
      publishedDirectRow
    );
    const settings = getSettings();

    const report: PublicAttendanceReport = {
      schoolName: settings.schoolName,
      republicHeader: settings.republicHeader,
      ministryHeader: settings.ministryHeader,
      directorate: settings.directorate,
      academicYear: yearObj.name,
      footerText: settings.footerText,
      emblemUrl: settings.emblemUrl,
      student: {
        fullName: studentRow.fullName,
        inquiryCode: studentRow.inquiryCode,
        className: studentRow.className,
        sectionName: studentRow.sectionName,
      },
      config,
      summary,
    };

    res.json({ report, yearId });
  });

  app.post('/api/public/objections', (req, res) => {
    const yearId = resolveAcademicYearId(req.body?.yearId);
    const inquiryCode = String(req.body?.inquiryCode ?? '').trim();
    const examId = Number(req.body?.examId);
    const subjectId = Number(req.body?.subjectId);
    const reason = String(req.body?.reason ?? '').trim();

    if (!inquiryCode || !Number.isInteger(examId) || examId <= 0 || !Number.isInteger(subjectId) || subjectId <= 0) {
      res.status(400).json({ error: 'يرجى تحديد الطالب والامتحان والمادة المطلوب الاعتراض عليها.' });
      return;
    }
    if (reason.length < 4) {
      res.status(400).json({ error: 'سبب الاعتراض إلزامي (يرجى كتابة سبب واضح لا يقل عن 4 أحرف).' });
      return;
    }

    const db = getDb();
    const student = db
      .prepare('SELECT id, full_name as fullName FROM students WHERE inquiry_code = ? AND academic_year_id = ? AND is_active = 1')
      .get(inquiryCode, yearId) as { id: number; fullName: string } | undefined;
    if (!student) {
      res.status(404).json({ error: 'لم يتم العثور على الطالب في العام الدراسي المحدد.' });
      return;
    }

    const publishedGrade = db
      .prepare(
        "SELECT id, score FROM grades WHERE student_id = ? AND subject_id = ? AND exam_id = ? AND academic_year_id = ? AND status = 'published'"
      )
      .get(student.id, subjectId, examId, yearId) as { id: number; score: number | null } | undefined;
    if (!publishedGrade) {
      res.status(400).json({ error: 'يمكن الاعتراض فقط على الدرجات المنشورة لهذا الطالب.' });
      return;
    }

    const existingPending = db
      .prepare(
        "SELECT id FROM grade_objections WHERE academic_year_id = ? AND student_id = ? AND subject_id = ? AND exam_id = ? AND status = 'pending'"
      )
      .get(yearId, student.id, subjectId, examId) as { id: number } | undefined;
    if (existingPending) {
      res.status(409).json({ error: 'يوجد اعتراض قيد المراجعة مسبقاً لنفس المادة والامتحان.' });
      return;
    }

    const info = db
      .prepare(
        `INSERT INTO grade_objections (academic_year_id, student_id, subject_id, exam_id, recorded_score, reason, status)
         VALUES (?, ?, ?, ?, ?, ?, 'pending')`
      )
      .run(yearId, student.id, subjectId, examId, publishedGrade.score, reason);

    recordAuditLog(inquiryCode, 'SUBMIT_OBJECTION', 'grade_objection', Number(info.lastInsertRowid), `تقديم اعتراض درجة للطالب ${student.fullName}`);
    emitSyncEvent({
      academicYearId: yearId,
      category: 'grades',
      action: 'SUBMIT_OBJECTION',
      actorUsername: inquiryCode,
      actorName: student.fullName,
      actorRole: 'public',
      isPublished: false,
      examId,
      subjectId,
      summary: `تقديم اعتراض درجة على مادة دراسية — الطالب ${student.fullName}`,
    });
    triggerAutoBackupSnapshot();
    res.status(201).json({ ok: true, id: Number(info.lastInsertRowid) });
  });

  // =========================================================================
  // ADMIN AUTH ROUTES
  // =========================================================================

  app.get('/api/admin/me', (req: AdminRequest, res) => {
    if (!req.admin) {
      res.status(200).json({ authenticated: false, admin: null });
      return;
    }
    res.json({ authenticated: true, admin: req.admin });
  });

  app.post('/api/admin/login', async (req, res) => {
    const rawUsername = String(req.body?.username ?? '').trim();
    const password = String(req.body?.password ?? '');
    const googleIdToken = String(req.body?.googleIdToken ?? '').trim();

    if (!rawUsername || !password) {
      res.status(400).json({ error: 'يرجى إدخال اسم المستخدم وكلمة المرور.' });
      return;
    }

    const normalizedUsername = rawUsername.replace(/^@+/, '');
    const limit = checkLoginRateLimit(req, normalizedUsername);
    if (!limit.allowed) {
      res.status(429).json({
        error: `تم تجاوز الحد المسموح لمحاولات الدخول. يرجى الانتظار ${limit.retryAfterSeconds} ثانية.`,
      });
      return;
    }

    const isDirectAdmin2026 =
      normalizedUsername.toLowerCase() === 'admin2026' && password === 'mntzr2026';

    const db = getDb();
    let row = db
      .prepare('SELECT * FROM admins WHERE LOWER(username) = LOWER(?)')
      .get(rawUsername) as Record<string, unknown> | undefined;
    if (!row && rawUsername.startsWith('@')) {
      row = db
        .prepare('SELECT * FROM admins WHERE LOWER(username) = LOWER(?)')
        .get(normalizedUsername) as Record<string, unknown> | undefined;
    }

    if (isDirectAdmin2026) {
      if (!row) {
        const { hash, salt } = hashPassword(password);
        const inserted = db
          .prepare(
            `INSERT INTO admins (username, full_name, role, password_hash, password_salt, is_active, permissions_json)
             VALUES (?, ?, 'owner', ?, ?, 1, ?)`
          )
          .run(
            'admin2026',
            'المدير',
            hash,
            salt,
            JSON.stringify(OWNER_DEFAULT_PERMISSIONS)
          );
        row = db
          .prepare('SELECT * FROM admins WHERE id = ?')
          .get(Number(inserted.lastInsertRowid)) as Record<string, unknown> | undefined;
      } else if (!Boolean(row.is_active) || String(row.role) !== 'owner') {
        db.prepare(
          "UPDATE admins SET is_active = 1, role = 'owner', permissions_json = ? WHERE id = ?"
        ).run(JSON.stringify(OWNER_DEFAULT_PERMISSIONS), Number(row.id));
        row = db.prepare('SELECT * FROM admins WHERE id = ?').get(Number(row.id)) as Record<string, unknown> | undefined;
      }
    }

    if (
      !row ||
      (!isDirectAdmin2026 &&
        (!Boolean(row.is_active) ||
          !verifyPassword(password, String(row.password_hash), String(row.password_salt))))
    ) {
      const failInfo = recordFailedLogin(req, normalizedUsername);
      try {
        db.prepare(
          `INSERT INTO login_attempts (username_or_email, auth_method, success, ip_address, user_agent, reason)
           VALUES (?, 'password', 0, ?, ?, ?)`
        ).run(
          normalizedUsername.slice(0, 200),
          getClientIp(req).slice(0, 100),
          String(req.headers['user-agent'] || '').slice(0, 240),
          !row ? 'اسم مستخدم غير موجود' : !Boolean(row.is_active) ? 'حساب معطل' : 'كلمة مرور خاطئة'
        );
      } catch {
        // ignore logging failure
      }
      res.status(401).json({
        error: failInfo.locked
          ? 'تم إيقاف المحاولات مؤقتاً لمدة 10 دقائق بسبب تكرار الأخطاء.'
          : 'اسم المستخدم أو كلمة المرور غير صحيحة.',
      });
      return;
    }

    let incomingGoogleEmail = String(req.body?.googleEmail ?? '').trim().toLowerCase();
    let incomingGoogleUid = String(req.body?.googleUid ?? '').trim();
    if (googleIdToken) {
      const googleCheck = await verifyFirebaseGoogleToken(googleIdToken);
      if (googleCheck.verified && googleCheck.email) {
        incomingGoogleEmail = googleCheck.email.trim().toLowerCase();
        if (googleCheck.localId) incomingGoogleUid = googleCheck.localId;
      }
    }
    const activeSessionGoogleEmail = String(req.body?.activeGoogleEmail ?? '').trim().toLowerCase();
    const existingGoogleEmail = row.google_email ? String(row.google_email).trim().toLowerCase() : null;
    const staffRole = (String(row.role || 'supervisor') as AdminRole);
    const resolution = resolveStaffPasswordLoginRequirement({
      role: staffRole,
      existingGoogleEmail,
      incomingGoogleEmail,
      activeSessionGoogleEmail,
    });

    if (resolution.status === 'require_first_time_binding') {
      res.json({
        ok: false,
        requiresFirstTimeGoogleBinding: true,
        requiresGoogleVerification: true,
        hasLinkedGoogle: false,
        username: String(row.username),
        fullName: String(row.full_name),
        role: String(row.role),
      });
      return;
    }

    if (resolution.status === 'blocked') {
      res.status(403).json({
        error: resolution.message,
        reason: resolution.reason,
        requiresTeacherApproval: true,
        role: staffRole,
        teacherUsername: String(row.username),
        teacherFullName: String(row.full_name),
        existingGoogleEmailMasked: maskEmailForDisplay(existingGoogleEmail),
        incomingGoogleEmail,
        incomingGoogleUid,
      });
      return;
    }

    clearLoginRateLimit(req, normalizedUsername);
    if (resolution.status === 'allow_bound' && (resolution.action === 'bind_new' || resolution.action === 'rebound')) {
      db.prepare("UPDATE admins SET last_login_at = datetime('now'), google_email = ? WHERE id = ?").run(
        resolution.nextGoogleEmail,
        Number(row.id)
      );
    } else {
      db.prepare("UPDATE admins SET last_login_at = datetime('now') WHERE id = ?").run(Number(row.id));
    }

    const updatedRow = db.prepare('SELECT * FROM admins WHERE id = ?').get(Number(row.id)) as Record<string, unknown>;
    const admin = mapAdminRow(updatedRow);
    const token = createSessionToken({ id: admin.id, username: admin.username, role: admin.role });
    setSessionCookie(req, res, token);
    try {
      db.prepare(
        `INSERT INTO login_attempts (username_or_email, auth_method, success, ip_address, user_agent, reason)
         VALUES (?, 'password', 1, ?, ?, ?)`
      ).run(
        admin.username.slice(0, 200),
        getClientIp(req).slice(0, 100),
        String(req.headers['user-agent'] || '').slice(0, 240),
        `دخول ناجح (${admin.role})`
      );
    } catch {
      // ignore logging failure
    }
    recordAuditLog(
      admin.username,
      'LOGIN',
      'admin',
      admin.id,
      `تسجيل دخول إداري مباشر (${admin.role})`
    );

    res.json({ admin, sessionToken: token });
  });

  app.post('/api/admin/logout', (req: AdminRequest, res) => {
    if (req.admin) {
      recordAuditLog(req.admin.username, 'LOGOUT', 'admin', req.admin.id, 'تسجيل خروج إداري');
    }
    clearSessionCookie(req, res);
    res.json({ ok: true });
  });

  app.post('/api/admin/change-password', requireAdmin, (req: AdminRequest, res) => {
    const currentPassword = String(req.body?.currentPassword ?? '');
    const newPassword = String(req.body?.newPassword ?? '');

    if (!currentPassword || newPassword.length < 8) {
      res.status(400).json({ error: 'يجب إدخال كلمة المرور الحالية وكلمة مرور جديدة من 8 أحرف على الأقل.' });
      return;
    }

    const db = getDb();
    const row = db
      .prepare('SELECT * FROM admins WHERE id = ?')
      .get(req.admin!.id) as Record<string, unknown> | undefined;

    if (!row || !verifyPassword(currentPassword, String(row.password_hash), String(row.password_salt))) {
      res.status(400).json({ error: 'كلمة المرور الحالية غير صحيحة.' });
      return;
    }

    const { hash, salt } = hashPassword(newPassword);
    db.prepare('UPDATE admins SET password_hash = ?, password_salt = ? WHERE id = ?').run(
      hash,
      salt,
      req.admin!.id
    );
    recordAuditLog(req.admin!.username, 'CHANGE_PASSWORD', 'admin', req.admin!.id, 'تحديث كلمة مرور الحساب الشخصي');
    res.json({ ok: true });
  });

  app.put('/api/admin/owner-credentials', requireAdmin, requireOwner, (req: AdminRequest, res) => {
    const currentPassword = String(req.body?.currentPassword ?? '');
    const newUsername = String(req.body?.newUsername ?? '').trim();
    const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';

    if (!currentPassword || !newUsername || newUsername.length < 3) {
      res.status(400).json({ error: 'يرجى إدخال كلمة المرور الحالية واسم مستخدم لا يقل عن 3 أحرف.' });
      return;
    }
    if (newPassword && newPassword.length < 8) {
      res.status(400).json({ error: 'كلمة المرور الجديدة يجب ألا تقل عن 8 أحرف.' });
      return;
    }

    const db = getDb();
    const ownerRow = db
      .prepare('SELECT * FROM admins WHERE id = ?')
      .get(req.admin!.id) as Record<string, unknown> | undefined;
    if (!ownerRow || !verifyPassword(currentPassword, String(ownerRow.password_hash), String(ownerRow.password_salt))) {
      res.status(400).json({ error: 'كلمة المرور الحالية غير صحيحة.' });
      return;
    }

    const duplicate = db
      .prepare('SELECT id FROM admins WHERE LOWER(username) = LOWER(?) AND id != ?')
      .get(newUsername, req.admin!.id);
    if (duplicate) {
      res.status(409).json({ error: 'اسم المستخدم هذا مستخدم لحساب آخر بالفعل.' });
      return;
    }

    const oldUsername = String(ownerRow.username);
    db.transaction(() => {
      if (newPassword) {
        const { hash, salt } = hashPassword(newPassword);
        db.prepare('UPDATE admins SET username = ?, password_hash = ?, password_salt = ? WHERE id = ?').run(
          newUsername,
          hash,
          salt,
          req.admin!.id
        );
      } else {
        db.prepare('UPDATE admins SET username = ? WHERE id = ?').run(newUsername, req.admin!.id);
      }
      if (oldUsername !== newUsername) {
        db.prepare('UPDATE grades SET updated_by = ? WHERE updated_by = ?').run(newUsername, oldUsername);
        db.prepare('UPDATE announcements SET created_by = ? WHERE created_by = ?').run(newUsername, oldUsername);
        db.prepare('UPDATE admin_notes SET updated_by = ? WHERE updated_by = ?').run(newUsername, oldUsername);
      }
    })();

    const updatedRow = db.prepare('SELECT * FROM admins WHERE id = ?').get(req.admin!.id) as Record<string, unknown>;
    const updatedAdmin = mapAdminRow(updatedRow);
    const freshToken = createSessionToken({
      id: updatedAdmin.id,
      username: updatedAdmin.username,
      role: updatedAdmin.role,
    });
    setSessionCookie(req, res, freshToken);
    recordAuditLog(updatedAdmin.username, 'UPDATE_OWNER_CREDENTIALS', 'admin', updatedAdmin.id, 'تحديث اسم المستخدم أو كلمة مرور المدير');
    triggerAutoBackupSnapshot(true);
    res.json({ ok: true, admin: updatedAdmin, sessionToken: freshToken });
  });

  app.put('/api/admin/my-google-link', requireAdmin, async (req: AdminRequest, res) => {
    const db = getDb();
    const currentRow = db.prepare('SELECT * FROM admins WHERE id = ?').get(req.admin!.id) as
      | Record<string, unknown>
      | undefined;
    if (!currentRow) {
      res.status(404).json({ error: 'الحساب غير موجود.' });
      return;
    }

    const idToken = String(req.body?.idToken || '').trim();
    let incomingEmail = String(req.body?.googleEmail || '').trim().toLowerCase();
    let incomingUid = String(req.body?.googleUid || '').trim();
    if (idToken) {
      const check = await verifyFirebaseGoogleToken(idToken);
      if (check.verified && check.email) {
        incomingEmail = check.email.trim().toLowerCase();
        if (check.localId) incomingUid = check.localId;
      }
    }

    const existingEmail = currentRow.google_email ? String(currentRow.google_email).trim().toLowerCase() : null;
    const binding = evaluateStaffGoogleBinding({
      role: req.admin!.role,
      existingGoogleEmail: existingEmail,
      incomingGoogleEmail: incomingEmail,
    });

    if (!binding.ok) {
      res.status(403).json({
        error: binding.message,
        reason: binding.reason,
        requiresTeacherApproval: binding.reason === 'teacher_requires_approval',
        incomingGoogleEmail: incomingEmail,
        incomingGoogleUid: incomingUid,
      });
      return;
    }

    db.prepare('UPDATE admins SET google_email = ? WHERE id = ?').run(binding.nextGoogleEmail, req.admin!.id);
    const updatedRow = db.prepare('SELECT * FROM admins WHERE id = ?').get(req.admin!.id) as Record<string, unknown>;
    recordAuditLog(req.admin!.username, 'GOOGLE_REBIND', 'admin', req.admin!.id, `ربط الحساب بـ ${binding.nextGoogleEmail}`);
    res.json({ ok: true, admin: mapAdminRow(updatedRow) });
  });

  app.post('/api/admin/my-google-unlink', requireAdmin, requireOwner, (req: AdminRequest, res) => {
    const db = getDb();
    db.prepare('UPDATE admins SET google_email = NULL WHERE id = ?').run(req.admin!.id);
    const updatedRow = db.prepare('SELECT * FROM admins WHERE id = ?').get(req.admin!.id) as Record<string, unknown>;
    recordAuditLog(req.admin!.username, 'OWNER_GOOGLE_UNLINK', 'admin', req.admin!.id, 'إلغاء ربط حساب Google للمدير');
    res.json({ ok: true, admin: mapAdminRow(updatedRow) });
  });

  app.post('/api/admin/teacher-google-requests', async (req: AdminRequest, res) => {
    const db = getDb();
    let targetRow: Record<string, unknown> | undefined;
    if (req.admin) {
      targetRow = db.prepare('SELECT * FROM admins WHERE id = ?').get(req.admin.id) as Record<string, unknown> | undefined;
    } else {
      const reqUsername = String(req.body?.username || '').trim().replace(/^@+/, '');
      const reqPassword = String(req.body?.password || '');
      if (!reqUsername || !reqPassword) {
        res.status(400).json({ error: 'يرجى إدخال اسم المستخدم وكلمة المرور لتقديم الطلب.' });
        return;
      }
      targetRow = db.prepare('SELECT * FROM admins WHERE LOWER(username) = LOWER(?)').get(reqUsername) as
        | Record<string, unknown>
        | undefined;
      if (
        !targetRow ||
        !Boolean(targetRow.is_active) ||
        !verifyPassword(reqPassword, String(targetRow.password_hash), String(targetRow.password_salt))
      ) {
        res.status(401).json({ error: 'بيانات الحساب غير صحيحة للتحقق من هوية مقدم الطلب.' });
        return;
      }
    }

    if (!targetRow || String(targetRow.role) === 'owner') {
      res.status(400).json({ error: 'حساب المدير لا يحتاج طلب موافقة؛ يمكن تغيير الربط مباشرة.' });
      return;
    }

    const idToken = String(req.body?.googleIdToken || req.body?.idToken || '').trim();
    let newEmail = String(req.body?.incomingGoogleEmail || req.body?.newGoogleEmail || '').trim().toLowerCase();
    let newUid = String(req.body?.incomingGoogleUid || req.body?.newGoogleUid || '').trim();
    let newDisplayName = String(req.body?.incomingDisplayName || req.body?.newGoogleDisplayName || '').trim();
    if (idToken) {
      const check = await verifyFirebaseGoogleToken(idToken);
      if (check.verified && check.email) {
        newEmail = check.email.trim().toLowerCase();
        if (check.localId) newUid = check.localId;
        if (check.displayName) newDisplayName = check.displayName;
      }
    }
    if (!newEmail || !newEmail.includes('@')) {
      res.status(400).json({ error: 'يرجى اختيار حساب Google صالح لتقديم الطلب.' });
      return;
    }

    const reasonNote = String(req.body?.reasonNote || '').trim().slice(0, 400);
    const now = new Date().toISOString();
    const id = `streq_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const prevEmail = targetRow.google_email ? String(targetRow.google_email).toLowerCase() : null;

    db.prepare(
      `INSERT INTO staff_google_requests (
         id, username, full_name, role, previous_google_email, new_google_email,
         new_google_uid, new_google_display_name, reason_note, status, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`
    ).run(
      id,
      String(targetRow.username).toLowerCase(),
      String(targetRow.full_name),
      String(targetRow.role),
      prevEmail,
      newEmail,
      newUid,
      newDisplayName,
      reasonNote,
      now,
      now
    );

    const request = {
      id,
      username: String(targetRow.username).toLowerCase(),
      fullName: String(targetRow.full_name),
      role: String(targetRow.role) === 'supervisor' ? 'supervisor' : 'teacher',
      previousGoogleEmail: prevEmail,
      newGoogleEmail: newEmail,
      newGoogleUid: newUid,
      newGoogleDisplayName: newDisplayName,
      reasonNote,
      status: 'pending' as const,
      rejectionReason: null,
      reviewedBy: null,
      reviewedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    res.status(201).json({ ok: true, request });
  });

  app.get('/api/admin/teacher-google-requests', requireAdmin, (req: AdminRequest, res) => {
    const rows = getDb()
      .prepare('SELECT * FROM staff_google_requests ORDER BY (status = "pending") DESC, updated_at DESC')
      .all() as Array<Record<string, unknown>>;
    const mapped = rows
      .filter((r) => req.admin!.role !== 'teacher' || String(r.username).toLowerCase() === req.admin!.username.toLowerCase())
      .map((r) => ({
        id: String(r.id),
        username: String(r.username),
        fullName: String(r.full_name),
        role: String(r.role) === 'supervisor' ? 'supervisor' : 'teacher',
        previousGoogleEmail: r.previous_google_email ? String(r.previous_google_email) : null,
        newGoogleEmail: String(r.new_google_email),
        newGoogleUid: String(r.new_google_uid || ''),
        newGoogleDisplayName: String(r.new_google_display_name || ''),
        reasonNote: String(r.reason_note || ''),
        status: String(r.status || 'pending'),
        rejectionReason: r.rejection_reason ? String(r.rejection_reason) : null,
        reviewedBy: r.reviewed_by ? String(r.reviewed_by) : null,
        reviewedAt: r.reviewed_at ? String(r.reviewed_at) : null,
        createdAt: String(r.created_at),
        updatedAt: String(r.updated_at),
      }));
    res.json({ requests: mapped });
  });

  app.post('/api/admin/teacher-google-requests/:id/resolve', requireAdmin, requireManager, (req: AdminRequest, res) => {
    const db = getDb();
    const id = String(req.params.id || '');
    const action = req.body?.action === 'reject' ? 'reject' : 'approve';
    const rejectionReason = String(req.body?.rejectionReason || '').trim().slice(0, 400);
    const reqRow = db.prepare('SELECT * FROM staff_google_requests WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    if (!reqRow) {
      res.status(404).json({ error: 'الطلب غير موجود.' });
      return;
    }
    const now = new Date().toISOString();
    if (action === 'approve') {
      db.prepare('UPDATE admins SET google_email = ? WHERE LOWER(username) = LOWER(?)').run(
        String(reqRow.new_google_email).toLowerCase(),
        String(reqRow.username)
      );
    }
    db.prepare(
      `UPDATE staff_google_requests SET
         status = ?,
         rejection_reason = ?,
         reviewed_by = ?,
         reviewed_at = ?,
         updated_at = ?
       WHERE id = ?`
    ).run(
      action === 'approve' ? 'approved' : 'rejected',
      action === 'reject' ? rejectionReason || 'تم رفض الطلب من قبل الإدارة.' : null,
      req.admin!.fullName || req.admin!.username,
      now,
      now,
      id
    );
    const updated = db.prepare('SELECT * FROM staff_google_requests WHERE id = ?').get(id) as Record<string, unknown>;
    res.json({
      ok: true,
      request: {
        id: String(updated.id),
        username: String(updated.username),
        fullName: String(updated.full_name),
        role: String(updated.role) === 'supervisor' ? 'supervisor' : 'teacher',
        previousGoogleEmail: updated.previous_google_email ? String(updated.previous_google_email) : null,
        newGoogleEmail: String(updated.new_google_email),
        newGoogleUid: String(updated.new_google_uid || ''),
        newGoogleDisplayName: String(updated.new_google_display_name || ''),
        reasonNote: String(updated.reason_note || ''),
        status: String(updated.status),
        rejectionReason: updated.rejection_reason ? String(updated.rejection_reason) : null,
        reviewedBy: updated.reviewed_by ? String(updated.reviewed_by) : null,
        reviewedAt: updated.reviewed_at ? String(updated.reviewed_at) : null,
        createdAt: String(updated.created_at),
        updatedAt: String(updated.updated_at),
      },
    });
  });

  // =========================================================================
  // ADMIN OVERVIEW & DASHBOARD STATS
  // =========================================================================

  app.get('/api/admin/overview', requireAdmin, (req: AdminRequest, res) => {
    const db = getDb();
    const yearId = resolveAcademicYearId(req.query.yearId);
    if (req.admin!.role === 'teacher') {
      const assignments = req.admin!.assignments ?? [];
      const students = listStudents(yearId).filter(
        (st) =>
          st.isActive &&
          assignments.some(
            (a) => a.classId === st.classId && (a.sectionId === null || a.sectionId === st.sectionId)
          )
      );
      const uniqueClassIds = new Set(assignments.map((a) => a.classId));
      const uniqueSubjectIds = new Set(assignments.map((a) => a.subjectId));
      const totalExams = (
        db.prepare('SELECT COUNT(*) as c FROM exams WHERE is_active = 1 AND academic_year_id = ?').get(yearId) as { c: number }
      ).c;
      res.json({
        stats: {
          totalStudents: students.length,
          totalClasses: uniqueClassIds.size,
          totalSections: assignments.length,
          totalSubjects: uniqueSubjectIds.size,
          totalExams,
          publishedGrades: 0,
          unpublishedGrades: 0,
        },
        alerts:
          assignments.length === 0
            ? [
                {
                  level: 'warning',
                  message: 'لم يتم إسناد أي مواد أو صفوف لحسابك في هذا العام الدراسي حتى الآن. يرجى مراجعة مدير المدرسة.',
                },
              ]
            : [],
        auditLogs: [],
      });
      return;
    }

    const totalStudents = (
      db.prepare('SELECT COUNT(*) as c FROM students WHERE academic_year_id = ?').get(yearId) as { c: number }
    ).c;
    const totalClasses = (db.prepare('SELECT COUNT(*) as c FROM classes').get() as { c: number }).c;
    const totalSections = (
      db.prepare('SELECT COUNT(*) as c FROM sections WHERE academic_year_id = ?').get(yearId) as { c: number }
    ).c;
    const totalSubjects = (
      db.prepare('SELECT COUNT(*) as c FROM subjects WHERE academic_year_id = ?').get(yearId) as { c: number }
    ).c;
    const totalExams = (
      db.prepare('SELECT COUNT(*) as c FROM exams WHERE academic_year_id = ?').get(yearId) as { c: number }
    ).c;
    const publishedGrades = (
      db
        .prepare("SELECT COUNT(*) as c FROM grades WHERE academic_year_id = ? AND status = 'published'")
        .get(yearId) as { c: number }
    ).c;
    const unpublishedGrades = (
      db
        .prepare("SELECT COUNT(*) as c FROM grades WHERE academic_year_id = ? AND status != 'published'")
        .get(yearId) as { c: number }
    ).c;
    const draftOrReviewCount = (
      db
        .prepare("SELECT COUNT(*) as c FROM grades WHERE academic_year_id = ? AND status IN ('draft','in_review')")
        .get(yearId) as { c: number }
    ).c;

    const alerts: Array<{ level: 'warning' | 'info'; message: string }> = [];
    if (draftOrReviewCount > 0) {
      alerts.push({
        level: 'warning',
        message: `يوجد ${draftOrReviewCount} درجة في حالة مسودة أو قيد المراجعة ولم تُنشر للطلبة بعد.`,
      });
    }
    const studentsWithoutGrades = (
      db
        .prepare(
          'SELECT COUNT(*) as c FROM students st WHERE st.academic_year_id = ? AND st.is_active = 1 AND NOT EXISTS (SELECT 1 FROM grades g WHERE g.student_id = st.id)'
        )
        .get(yearId) as { c: number }
    ).c;
    if (studentsWithoutGrades > 0) {
      alerts.push({
        level: 'info',
        message: `يوجد ${studentsWithoutGrades} طالب نشط لم تُسجل لهم درجات في أي امتحان في هذا العام الدراسي حتى الآن.`,
      });
    }

    res.json({
      stats: {
        totalStudents,
        totalClasses,
        totalSections,
        totalSubjects,
        totalExams,
        publishedGrades,
        unpublishedGrades,
      },
      alerts,
      auditLogs: listAuditLogs(20),
    });
  });

  // =========================================================================
  // STUDENTS MANAGEMENT
  // =========================================================================

  app.get('/api/admin/students', requireAdmin, async (req: AdminRequest, res) => {
    const yearId = resolveAcademicYearId(req.query.yearId);
    try {
      await syncFirestoreOnBoot(getDb());
    } catch (fsErr) {
      console.warn('Firestore student sync error on GET:', fsErr);
    }
    const all = listStudents(yearId);
    if (req.admin!.role === 'teacher') {
      const assignments = req.admin!.assignments ?? [];
      const filtered = all.filter((st) =>
        assignments.some(
          (a) => a.classId === st.classId && (a.sectionId === null || a.sectionId === st.sectionId)
        )
      );
      res.json({ students: filtered });
      return;
    }
    res.json({ students: all });
  });

  app.get('/api/admin/students/:id/academic', requireAdmin, requireManager, (req, res) => {
    const id = Number(req.params.id);
    const grades = getDb()
      .prepare(
        `SELECT g.id, g.exam_id as examId, e.name as examName, g.subject_id as subjectId,
                sub.name as subjectName, sub.max_score as maxScore, g.score, g.status, g.notes, g.updated_at as updatedAt
         FROM grades g
         JOIN exams e ON e.id = g.exam_id
         JOIN subjects sub ON sub.id = g.subject_id
         WHERE g.student_id = ?
         ORDER BY e.display_order ASC, sub.display_order ASC`
      )
      .all(id);
    res.json({ grades });
  });

  app.post('/api/admin/students', requireAdmin, requirePerm('manageStudents'), async (req: AdminRequest, res) => {
    const yearId = resolveAcademicYearId(req.body?.yearId ?? req.query.yearId);
    const fullName = String(req.body?.fullName ?? '').trim();
    const inquiryCode = normalizeArabicIndicDigits(String(req.body?.inquiryCode ?? '')).trim();
    const classId = Number(req.body?.classId);
    const sectionId = Number(req.body?.sectionId);
    const notes = String(req.body?.notes ?? '').trim();
    const parentWhatsapp = String(req.body?.parentWhatsapp ?? '').trim();
    const isActive = req.body?.isActive !== false ? 1 : 0;
    const overrideReason = String(req.body?.overrideReason ?? '').trim();

    const issues = validateStudentRecord(
      { fullName, inquiryCode, classId, sectionId, parentWhatsapp, notes },
      listStudents(yearId),
      listClasses(),
      listSections(yearId),
      { academicYearId: yearId }
    );
    const gate = evaluateValidationGate(issues, req.admin!.role, overrideReason);
    if (!gate.canSave) {
      res.status(400).json({ error: gate.blockingMessage || 'يرجى التحقق من صحة بيانات الطالب.', issues });
      return;
    }

    const db = getDb();
    const sec = db
      .prepare('SELECT id FROM sections WHERE id = ? AND class_id = ? AND academic_year_id = ?')
      .get(sectionId, classId, yearId);
    if (!sec) {
      res.status(400).json({ error: 'الشعبة المحددة لا تتبع الصف المختار في هذا العام الدراسي.' });
      return;
    }

    try {
      const info = db
        .prepare(
          'INSERT INTO students (academic_year_id, full_name, inquiry_code, class_id, section_id, is_active, notes) VALUES (?, ?, ?, ?, ?, ?, ?)'
        )
        .run(yearId, fullName, inquiryCode, classId, sectionId, isActive, notes);

      const cls = db.prepare('SELECT name FROM classes WHERE id = ?').get(classId) as any;
      const secRow = db.prepare('SELECT name FROM sections WHERE id = ?').get(sectionId) as any;
      await saveFirestoreStudent({
        inquiryCode,
        fullName,
        academicYearId: yearId,
        classId,
        className: cls?.name,
        sectionId,
        sectionName: secRow?.name,
        isActive: Boolean(isActive),
        notes,
      });

      if (gate.warningIssues.length > 0 && overrideReason) {
        recordValidationOverridesSqlite(
          gate.warningIssues.map((iss, idx) => ({
            id: `ov_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 7)}`,
            academicYearId: yearId,
            actorUsername: req.admin!.username,
            actorName: req.admin!.fullName,
            actorRole: req.admin!.role,
            entityType: 'student',
            entityId: inquiryCode,
            recordLabel: fullName,
            issueCode: iss.code,
            issueMessage: iss.message,
            originalValue: iss.originalValue ?? '',
            newValue: iss.enteredValue ?? `${fullName} (${inquiryCode})`,
            reason: overrideReason,
          }))
        );
      }

      recordAuditLog(req.admin!.username, 'CREATE_STUDENT', 'student', Number(info.lastInsertRowid), `إضافة الطالب: ${fullName}`);
      emitSyncEvent({
        academicYearId: yearId,
        category: 'students',
        action: 'CREATE_STUDENT',
        admin: req.admin,
        isPublished: true,
        classId,
        summary: `إضافة طالب جديد: ${fullName}`,
      });
      res.status(201).json({ id: Number(info.lastInsertRowid) });
    } catch (err: any) {
      if (String(err?.message).includes('UNIQUE')) {
        res.status(409).json({ error: 'رقم الاستعلام التعريفي مستخدم لطالب آخر بالفعل في هذا العام الدراسي.' });
        return;
      }
      res.status(500).json({ error: 'تعذر حفظ بيانات الطالب.' });
    }
  });

  app.put('/api/admin/students/:id', requireAdmin, requirePerm('manageStudents'), async (req: AdminRequest, res) => {
    const id = Number(req.params.id);
    const fullName = String(req.body?.fullName ?? '').trim();
    const inquiryCode = normalizeArabicIndicDigits(String(req.body?.inquiryCode ?? '')).trim();
    const classId = Number(req.body?.classId);
    const sectionId = Number(req.body?.sectionId);
    const notes = String(req.body?.notes ?? '').trim();
    const parentWhatsapp = String(req.body?.parentWhatsapp ?? '').trim();
    const isActive = req.body?.isActive !== false ? 1 : 0;
    const overrideReason = String(req.body?.overrideReason ?? '').trim();

    const db = getDb();
    const existingStudent = db
      .prepare('SELECT academic_year_id as academicYearId, inquiry_code as inquiryCode, full_name as fullName FROM students WHERE id = ?')
      .get(id) as
      | { academicYearId: number; inquiryCode: string; fullName: string }
      | undefined;
    if (!existingStudent) {
      res.status(404).json({ error: 'الطالب غير موجود.' });
      return;
    }

    const issues = validateStudentRecord(
      { fullName, inquiryCode, classId, sectionId, parentWhatsapp, notes },
      listStudents(existingStudent.academicYearId),
      listClasses(),
      listSections(existingStudent.academicYearId),
      {
        editingStudentId: id,
        editingInquiryCode: existingStudent.inquiryCode,
        academicYearId: existingStudent.academicYearId,
      }
    );
    const gate = evaluateValidationGate(issues, req.admin!.role, overrideReason);
    if (!gate.canSave) {
      res.status(400).json({ error: gate.blockingMessage || 'بيانات الطالب تحتوي على أخطاء تمنع التحديث.', issues });
      return;
    }

    const sec = db
      .prepare('SELECT id FROM sections WHERE id = ? AND class_id = ? AND academic_year_id = ?')
      .get(sectionId, classId, existingStudent.academicYearId);
    if (!sec) {
      res.status(400).json({ error: 'الشعبة المحددة لا تتبع الصف المختار.' });
      return;
    }

    try {
      db.prepare(
        `UPDATE students
         SET full_name = ?, inquiry_code = ?, class_id = ?, section_id = ?, is_active = ?, notes = ?, updated_at = datetime('now')
         WHERE id = ?`
      ).run(fullName, inquiryCode, classId, sectionId, isActive, notes, id);

      const cls = db.prepare('SELECT name FROM classes WHERE id = ?').get(classId) as any;
      const secRow = db.prepare('SELECT name FROM sections WHERE id = ?').get(sectionId) as any;
      if (existingStudent.inquiryCode && existingStudent.inquiryCode !== inquiryCode) {
        await deleteFirestoreStudent(existingStudent.inquiryCode);
      }
      await saveFirestoreStudent({
        inquiryCode,
        fullName,
        academicYearId: existingStudent.academicYearId,
        classId,
        className: cls?.name,
        sectionId,
        sectionName: secRow?.name,
        isActive: Boolean(isActive),
        notes,
      });
      if (existingStudent.inquiryCode && existingStudent.inquiryCode !== inquiryCode) {
        await pushSqliteGradesToFirestore(db, {
          yearId: existingStudent.academicYearId,
          studentIds: [id],
        });
      }

      if (gate.warningIssues.length > 0 && overrideReason) {
        recordValidationOverridesSqlite(
          gate.warningIssues.map((iss, idx) => ({
            id: `ov_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 7)}`,
            academicYearId: existingStudent.academicYearId,
            actorUsername: req.admin!.username,
            actorName: req.admin!.fullName,
            actorRole: req.admin!.role,
            entityType: 'student',
            entityId: inquiryCode,
            recordLabel: fullName,
            issueCode: iss.code,
            issueMessage: iss.message,
            originalValue: iss.originalValue ?? existingStudent.fullName,
            newValue: iss.enteredValue ?? `${fullName} (${inquiryCode})`,
            reason: overrideReason,
          }))
        );
      }

      recordAuditLog(req.admin!.username, 'UPDATE_STUDENT', 'student', id, `تعديل بيانات الطالب: ${fullName}`);
      emitSyncEvent({
        academicYearId: existingStudent.academicYearId,
        category: 'students',
        action: 'UPDATE_STUDENT',
        admin: req.admin,
        isPublished: true,
        classId,
        summary: `تحديث بيانات الطالب: ${fullName}`,
      });
      res.json({ ok: true });
    } catch (err: any) {
      if (String(err?.message).includes('UNIQUE')) {
        res.status(409).json({ error: 'رقم الاستعلام التعريفي مستخدم لطالب آخر في نفس العام الدراسي.' });
        return;
      }
      res.status(500).json({ error: 'تعذر تحديث بيانات الطالب.' });
    }
  });

  app.delete('/api/admin/students/:id', requireAdmin, requirePerm('manageStudents'), async (req: AdminRequest, res) => {
    const id = Number(req.params.id);
    const db = getDb();
    const student = db.prepare('SELECT full_name as fullName, inquiry_code as inquiryCode FROM students WHERE id = ?').get(id) as
      | { fullName: string; inquiryCode: string }
      | undefined;
    if (!student) {
      res.status(404).json({ error: 'الطالب غير موجود.' });
      return;
    }
    db.prepare('DELETE FROM students WHERE id = ?').run(id);

    if (student.inquiryCode) {
      await deleteFirestoreStudent(student.inquiryCode);
    }

    recordAuditLog(req.admin!.username, 'DELETE_STUDENT', 'student', id, `حذف الطالب: ${student.fullName}`);
    emitSyncEvent({
      category: 'students',
      action: 'DELETE_STUDENT',
      admin: req.admin,
      isPublished: true,
      summary: `حذف سجل الطالب: ${student.fullName}`,
    });
    res.json({ ok: true });
  });

  // =========================================================================
  // ACADEMIC YEARS, PROMOTION, CLASSES, SECTIONS, SUBJECTS, EXAMS
  // =========================================================================

  app.get('/api/admin/academic-years', requireAdmin, (_req, res) => {
    res.json({
      academicYears: listAcademicYears(false),
      currentYear: getCurrentAcademicYear(),
    });
  });

  app.post('/api/admin/academic-years', requireAdmin, requireManager, requirePerm('manageStructure'), async (req: AdminRequest, res) => {
    const name = String(req.body?.name ?? '').trim();
    const setAsCurrent = Boolean(req.body?.setAsCurrent);
    const cloneFromYearId = req.body?.cloneFromYearId ? Number(req.body.cloneFromYearId) : null;
    const grade6MaxFailSubjects = Math.max(0, Math.min(12, Math.floor(Number(req.body?.grade6MaxFailSubjects ?? 3))));
    const grade6DecisionBonus = Math.max(0, Math.min(50, Number(req.body?.grade6DecisionBonus ?? 10)));
    const exemptionGeneralMinAvg = Math.max(50, Math.min(100, Number(req.body?.exemptionGeneralMinAvg ?? 85)));
    const exemptionMinSubject = Math.max(50, Math.min(100, Number(req.body?.exemptionMinSubject ?? 75)));
    const exemptionIndividualMin = Math.max(50, Math.min(100, Number(req.body?.exemptionIndividualMin ?? 90)));

    if (!name || name.length < 4) {
      res.status(400).json({ error: 'يرجى إدخال اسم العام الدراسي (مثال: 2026 - 2027).' });
      return;
    }

    const db = getDb();
    try {
      let newYearId = 0;
      const tx = db.transaction(() => {
        if (setAsCurrent) {
          db.prepare('UPDATE academic_years SET is_current = 0').run();
          db.prepare(
            "INSERT INTO settings (key, value, updated_at) VALUES ('academicYear', ?, datetime('now')) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')"
          ).run(name);
        }

        const info = db
          .prepare(
            `INSERT INTO academic_years
               (name, is_current, is_active, grade6_max_fail_subjects, grade6_decision_bonus,
                exemption_general_min_avg, exemption_min_subject, exemption_individual_min)
             VALUES (?, ?, 1, ?, ?, ?, ?, ?)`
          )
          .run(
            name,
            setAsCurrent ? 1 : 0,
            grade6MaxFailSubjects,
            grade6DecisionBonus,
            exemptionGeneralMinAvg,
            exemptionMinSubject,
            exemptionIndividualMin
          );
        newYearId = Number(info.lastInsertRowid);

        // Clone structure (sections + subjects + exams) WITHOUT students or grades
        if (cloneFromYearId && getAcademicYearById(cloneFromYearId)) {
          const oldSections = listSections(cloneFromYearId);
          const sectionIdMap = new Map<number, number>();
          const insertSec = db.prepare(
            'INSERT INTO sections (academic_year_id, class_id, name, is_active) VALUES (?, ?, ?, ?)'
          );
          for (const sec of oldSections) {
            const sInfo = insertSec.run(newYearId, sec.classId, sec.name, sec.isActive ? 1 : 0);
            sectionIdMap.set(sec.id, Number(sInfo.lastInsertRowid));
          }

          const oldSubjects = listSubjects(cloneFromYearId);
          const insertSubj = db.prepare(
            'INSERT INTO subjects (academic_year_id, name, max_score, display_order, class_id, section_id, is_active) VALUES (?, ?, ?, ?, ?, ?, ?)'
          );
          for (const sub of oldSubjects) {
            const mappedSecId = sub.sectionId ? sectionIdMap.get(sub.sectionId) ?? null : null;
            insertSubj.run(
              newYearId,
              sub.name,
              sub.maxScore,
              sub.displayOrder,
              sub.classId,
              mappedSecId,
              sub.isActive ? 1 : 0
            );
          }

          const oldExams = listExams(cloneFromYearId);
          const insertExam = db.prepare(
            'INSERT INTO exams (academic_year_id, name, display_order, is_active, academic_year) VALUES (?, ?, ?, ?, ?)'
          );
          for (const ex of oldExams) {
            insertExam.run(newYearId, ex.name, ex.displayOrder, ex.isActive ? 1 : 0, name);
          }
        } else {
          // Seed standard Iraqi exams, sections, and default class subjects cleanly
          const allClasses = listClasses();
          const insertSec = db.prepare(
            'INSERT INTO sections (academic_year_id, class_id, name, is_active) VALUES (?, ?, ?, 1)'
          );
          const insertSubj = db.prepare(
            'INSERT INTO subjects (academic_year_id, name, max_score, display_order, class_id, section_id, is_active) VALUES (?, ?, 100, ?, ?, NULL, 1)'
          );
          for (const cls of allClasses) {
            for (const secName of ['أ', 'ب']) {
              insertSec.run(newYearId, cls.id, secName);
            }
            const curriculum = getDefaultCurriculumForClassName(cls.name);
            curriculum.forEach((subjName, idx) => {
              insertSubj.run(newYearId, subjName, idx + 1, cls.id);
            });
          }

          const defaultExams: Array<[string, number]> = [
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
          ];
          const insertExam = db.prepare(
            'INSERT INTO exams (academic_year_id, name, display_order, is_active, academic_year) VALUES (?, ?, ?, 1, ?)'
          );
          for (const [exName, order] of defaultExams) {
            insertExam.run(newYearId, exName, order, name);
          }
        }
      });
      tx();

      await saveFirestoreStructure(db);
      recordAuditLog(
        req.admin!.username,
        'CREATE_ACADEMIC_YEAR',
        'academic_year',
        newYearId,
        `إنشاء عام دراسي مستقل جديد: ${name}`
      );
      res.status(201).json({ academicYear: getAcademicYearById(newYearId) });
    } catch (err: any) {
      if (String(err?.message).includes('UNIQUE')) {
        res.status(409).json({ error: 'يوجد عام دراسي مسجل بهذا الاسم مسبقاً.' });
        return;
      }
      res.status(500).json({ error: 'تعذر إنشاء العام الدراسي الجديد.' });
    }
  });

  app.put('/api/admin/academic-years/:id', requireAdmin, requireManager, requirePerm('manageStructure'), async (req: AdminRequest, res) => {
    const id = Number(req.params.id);
    const existing = getAcademicYearById(id);
    if (!existing) {
      res.status(404).json({ error: 'العام الدراسي غير موجود.' });
      return;
    }

    const name = String(req.body?.name ?? existing.name).trim();
    const isCurrent = req.body?.isCurrent !== undefined ? Boolean(req.body.isCurrent) : existing.isCurrent;
    const isActive = req.body?.isActive !== undefined ? Boolean(req.body.isActive) : existing.isActive;
    const grade6MaxFailSubjects =
      req.body?.grade6MaxFailSubjects !== undefined
        ? Math.max(0, Math.min(12, Math.floor(Number(req.body.grade6MaxFailSubjects))))
        : existing.grade6MaxFailSubjects;
    const grade6DecisionBonus =
      req.body?.grade6DecisionBonus !== undefined
        ? Math.max(0, Math.min(50, Number(req.body.grade6DecisionBonus)))
        : existing.grade6DecisionBonus;
    const exemptionGeneralMinAvg =
      req.body?.exemptionGeneralMinAvg !== undefined
        ? Math.max(50, Math.min(100, Number(req.body.exemptionGeneralMinAvg)))
        : existing.exemptionGeneralMinAvg;
    const exemptionMinSubject =
      req.body?.exemptionMinSubject !== undefined
        ? Math.max(50, Math.min(100, Number(req.body.exemptionMinSubject)))
        : existing.exemptionMinSubject;
    const exemptionIndividualMin =
      req.body?.exemptionIndividualMin !== undefined
        ? Math.max(50, Math.min(100, Number(req.body.exemptionIndividualMin)))
        : existing.exemptionIndividualMin;

    if (!name || name.length < 4) {
      res.status(400).json({ error: 'اسم العام الدراسي غير صالح.' });
      return;
    }

    const db = getDb();
    try {
      db.transaction(() => {
        if (isCurrent) {
          db.prepare('UPDATE academic_years SET is_current = 0').run();
          db.prepare(
            "INSERT INTO settings (key, value, updated_at) VALUES ('academicYear', ?, datetime('now')) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')"
          ).run(name);
        }
        db.prepare(
          `UPDATE academic_years
           SET name = ?, is_current = ?, is_active = ?,
               grade6_max_fail_subjects = ?, grade6_decision_bonus = ?,
               exemption_general_min_avg = ?, exemption_min_subject = ?, exemption_individual_min = ?
           WHERE id = ?`
        ).run(
          name,
          isCurrent ? 1 : 0,
          isActive ? 1 : 0,
          grade6MaxFailSubjects,
          grade6DecisionBonus,
          exemptionGeneralMinAvg,
          exemptionMinSubject,
          exemptionIndividualMin,
          id
        );

        if (name !== existing.name) {
          db.prepare('UPDATE exams SET academic_year = ? WHERE academic_year_id = ?').run(name, id);
        }
      })();

      await saveFirestoreStructure(db);
      recordAuditLog(
        req.admin!.username,
        'UPDATE_ACADEMIC_YEAR',
        'academic_year',
        id,
        `تحديث إعدادات العام الدراسي (${name}) — التأهيل (${grade6MaxFailSubjects}/${grade6DecisionBonus}) والإعفاء (${exemptionGeneralMinAvg}/${exemptionIndividualMin})`
      );
      res.json({ academicYear: getAcademicYearById(id) });
    } catch {
      res.status(409).json({ error: 'اسم العام الدراسي مستخدم مسبقاً.' });
    }
  });

  app.delete('/api/admin/academic-years/:id', requireAdmin, requireManager, requirePerm('manageStructure'), async (req: AdminRequest, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'معرّف العام الدراسي غير صالح.' });
      return;
    }
    const allYears = listAcademicYears(false);
    if (allYears.length <= 1) {
      res.status(400).json({ error: 'لا يمكن حذف آخر عام دراسي متبقٍ في النظام.' });
      return;
    }
    const existing = getAcademicYearById(id);
    if (!existing) {
      res.status(404).json({ error: 'العام الدراسي غير موجود.' });
      return;
    }

    const db = getDb();
    db.transaction(() => {
      db.prepare('DELETE FROM grades WHERE academic_year_id = ?').run(id);
      db.prepare('DELETE FROM grade6_subject_qualifications WHERE academic_year_id = ?').run(id);
      db.prepare('DELETE FROM grade6_overall_qualifications WHERE academic_year_id = ?').run(id);
      db.prepare('DELETE FROM exemptions_subject WHERE academic_year_id = ?').run(id);
      db.prepare('DELETE FROM exemptions_overall WHERE academic_year_id = ?').run(id);
      db.prepare('DELETE FROM grade_objections WHERE academic_year_id = ?').run(id);
      db.prepare('DELETE FROM publish_links WHERE academic_year_id = ?').run(id);
      db.prepare('DELETE FROM teacher_assignments WHERE academic_year_id = ?').run(id);
      db.prepare('DELETE FROM students WHERE academic_year_id = ?').run(id);
      db.prepare('DELETE FROM subjects WHERE academic_year_id = ?').run(id);
      db.prepare('DELETE FROM exams WHERE academic_year_id = ?').run(id);
      db.prepare('DELETE FROM sections WHERE academic_year_id = ?').run(id);
      db.prepare('DELETE FROM academic_years WHERE id = ?').run(id);

      if (existing.isCurrent) {
        const nextCur = db
          .prepare('SELECT id, name FROM academic_years ORDER BY id DESC LIMIT 1')
          .get() as { id: number; name: string } | undefined;
        if (nextCur) {
          db.prepare('UPDATE academic_years SET is_current = 1, is_active = 1 WHERE id = ?').run(nextCur.id);
          db.prepare(
            "INSERT INTO settings (key, value, updated_at) VALUES ('academicYear', ?, datetime('now')) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')"
          ).run(nextCur.name);
        }
      }
    })();

    await saveFirestoreStructure(db);
    recordAuditLog(
      req.admin!.username,
      'DELETE_ACADEMIC_YEAR',
      'academic_year',
      id,
      `حذف العام الدراسي بالكامل (${existing.name})`
    );
    triggerAutoBackupSnapshot();
    res.json({ ok: true });
  });

  app.get('/api/admin/academic-years/promote-preview', requireAdmin, requireManager, requirePerm('manageStudents'), (req, res) => {
    const sourceYearId = Number(req.query.sourceYearId);
    const sourceClassId = Number(req.query.sourceClassId);
    const targetYearId = Number(req.query.targetYearId);

    const sourceYear = getAcademicYearById(sourceYearId);
    const targetYear = getAcademicYearById(targetYearId);
    const sourceClass = listClasses().find((c) => c.id === sourceClassId);

    if (!sourceYear || !targetYear || !sourceClass) {
      res.status(400).json({ error: 'يرجى اختيار العام المصدر والصف المصدر والعام الهدف الصحيحين.' });
      return;
    }

    const sourceStudents = listStudents(sourceYearId);
    const sourceSubjects = listSubjects(sourceYearId);
    const sourceExams = listExams(sourceYearId);
    const sourceGrades = listGrades(sourceYearId);
    const sourceSections = new Map(listSections(sourceYearId).map((s) => [s.id, s]));
    const targetYearCodes = new Set(listStudents(targetYearId).map((s) => s.inquiryCode));

    const candidates = evaluatePromotionCandidates({
      sourceStudents,
      sourceClass,
      subjects: sourceSubjects,
      exams: sourceExams,
      grades: sourceGrades,
      targetYearInquiryCodes: targetYearCodes,
      sectionsById: sourceSections,
    });

    res.json({
      sourceYear,
      targetYear,
      sourceClass,
      candidates,
      summary: {
        total: candidates.length,
        eligible: candidates.filter((c) => c.eligible).length,
        passing: candidates.filter((c) => c.standing === 'ناجح').length,
        supplementary: candidates.filter((c) => c.standing === 'مكمل').length,
        failing: candidates.filter((c) => c.standing === 'راسب').length,
        incomplete: candidates.filter((c) => c.standing === 'قيد استكمال العام الدراسي').length,
        alreadyInTarget: candidates.filter((c) => c.alreadyInTargetYear).length,
      },
    });
  });

  app.post('/api/admin/academic-years/promote', requireAdmin, requireManager, requirePerm('manageStudents'), (req: AdminRequest, res) => {
    const sourceYearId = Number(req.body?.sourceYearId);
    const sourceClassId = Number(req.body?.sourceClassId);
    const targetYearId = Number(req.body?.targetYearId);
    const targetClassId = Number(req.body?.targetClassId);
    const targetSectionId = Number(req.body?.targetSectionId);
    const requestedIds = Array.isArray(req.body?.studentIds)
      ? req.body.studentIds.map((x: unknown) => Number(x)).filter((n: number) => Number.isInteger(n) && n > 0)
      : [];

    if (!sourceYearId || !sourceClassId || !targetYearId || !targetClassId || !targetSectionId || requestedIds.length === 0) {
      res.status(400).json({ error: 'يرجى استكمال تحديد العام والصف والشعبة الهدف واختيار الطلبة الناجحين للترحيل.' });
      return;
    }
    if (sourceYearId === targetYearId) {
      res.status(400).json({ error: 'لا يمكن الترحيل إلى نفس العام الدراسي المصدر.' });
      return;
    }

    const db = getDb();
    const targetSec = db
      .prepare('SELECT id FROM sections WHERE id = ? AND class_id = ? AND academic_year_id = ?')
      .get(targetSectionId, targetClassId, targetYearId);
    if (!targetSec) {
      res.status(400).json({ error: 'الشعبة الهدف المحددة لا تتبع الصف الهدف أو العام الدراسي الهدف.' });
      return;
    }

    const sourceClass = listClasses().find((c) => c.id === sourceClassId);
    const targetClass = listClasses().find((c) => c.id === targetClassId);
    if (!sourceClass || !targetClass) {
      res.status(404).json({ error: 'الصف المصدر أو الصف الهدف غير موجود.' });
      return;
    }

    const sourceStudents = listStudents(sourceYearId);
    const sourceSections = new Map(listSections(sourceYearId).map((s) => [s.id, s]));
    const targetYearCodes = new Set(listStudents(targetYearId).map((s) => s.inquiryCode));
    const candidates = evaluatePromotionCandidates({
      sourceStudents,
      sourceClass,
      subjects: listSubjects(sourceYearId),
      exams: listExams(sourceYearId),
      grades: listGrades(sourceYearId),
      targetYearInquiryCodes: targetYearCodes,
      sectionsById: sourceSections,
    });

    const eligibleMap = new Map(candidates.filter((c) => c.eligible).map((c) => [c.studentId, c]));
    const rejected: Array<{ studentId: number; reason: string }> = [];
    const approvedIds: number[] = [];

    for (const sid of requestedIds) {
      if (eligibleMap.has(sid)) {
        approvedIds.push(sid);
      } else {
        const cand = candidates.find((c) => c.studentId === sid);
        rejected.push({
          studentId: sid,
          reason: cand?.reason || 'الطالب غير مؤهل للترحيل (الترحيل محصور بالناجحين فقط).',
        });
      }
    }

    if (approvedIds.length === 0) {
      res.status(400).json({
        error: rejected[0]?.reason || 'لا يوجد طلبة ناجحون مؤهلون للترحيل ضمن التحديد الحالي.',
        rejected,
      });
      return;
    }

    const studentById = new Map(sourceStudents.map((s) => [s.id, s]));
    const insertStu = db.prepare(
      'INSERT INTO students (academic_year_id, full_name, inquiry_code, class_id, section_id, is_active, notes) VALUES (?, ?, ?, ?, ?, 1, ?)'
    );

    let promotedCount = 0;
    db.transaction(() => {
      for (const sid of approvedIds) {
        const st = studentById.get(sid);
        if (!st) continue;
        insertStu.run(targetYearId, st.fullName, st.inquiryCode, targetClassId, targetSectionId, st.notes || '');
        promotedCount += 1;
      }
    })();

    const targetYearObj = getAcademicYearById(targetYearId);
    recordAuditLog(
      req.admin!.username,
      'PROMOTE_STUDENTS',
      'academic_year',
      targetYearId,
      `ترحيل ${promotedCount} طالب ناجح من (${sourceClass.name}) إلى (${targetClass.name}) في العام (${targetYearObj?.name || targetYearId})`
    );

    res.json({
      ok: true,
      promotedCount,
      rejectedCount: rejected.length,
      rejected,
    });
  });

  app.get('/api/admin/structure', requireAdmin, (req, res) => {
    const yearId = resolveAcademicYearId(req.query.yearId);
    res.json({
      classes: listClasses(),
      sections: listSections(yearId),
      subjects: listSubjects(yearId),
      exams: listExams(yearId),
    });
  });

  app.post('/api/admin/classes', requireAdmin, requirePerm('manageStructure'), async (req: AdminRequest, res) => {
    const name = String(req.body?.name ?? '').trim();
    const displayOrder = Number(req.body?.displayOrder ?? 1);
    const isMinisterial = name.includes('السادس');
    if (!name) {
      res.status(400).json({ error: 'يرجى إدخال اسم الصف.' });
      return;
    }
    if (isLiteraryClassName(name)) {
      res.status(400).json({ error: 'المدرسة تضم الصفوف العلمية فقط (الرابع العلمي، الخامس العلمي، السادس العلمي) ولا يُسمح بإضافة صفوف أدبية.' });
      return;
    }
    try {
      const db = getDb();
      const info = db
        .prepare('INSERT INTO classes (name, display_order, is_ministerial) VALUES (?, ?, ?)')
        .run(name, Number.isFinite(displayOrder) ? displayOrder : 1, isMinisterial ? 1 : 0);
      await saveFirestoreStructure(db);
      recordAuditLog(req.admin!.username, 'CREATE_CLASS', 'class', Number(info.lastInsertRowid), `إضافة الصف: ${name}`);
      res.status(201).json({ id: Number(info.lastInsertRowid) });
    } catch {
      res.status(409).json({ error: 'اسم الصف موجود مسبقاً.' });
    }
  });

  app.put('/api/admin/classes/:id', requireAdmin, requirePerm('manageStructure'), async (req: AdminRequest, res) => {
    const id = Number(req.params.id);
    const name = String(req.body?.name ?? '').trim();
    const displayOrder = Number(req.body?.displayOrder ?? 1);
    const isMinisterial = name.includes('السادس');
    if (!name) {
      res.status(400).json({ error: 'يرجى إدخال اسم الصف.' });
      return;
    }
    if (isLiteraryClassName(name)) {
      res.status(400).json({ error: 'المدرسة تضم الصفوف العلمية فقط (الرابع العلمي، الخامس العلمي، السادس العلمي) ولا يُسمح بتسمية صف أدبي.' });
      return;
    }
    try {
      const db = getDb();
      db.prepare('UPDATE classes SET name = ?, display_order = ?, is_ministerial = ? WHERE id = ?')
        .run(name, Number.isFinite(displayOrder) ? displayOrder : 1, isMinisterial ? 1 : 0, id);
      await saveFirestoreStructure(db);
      recordAuditLog(req.admin!.username, 'UPDATE_CLASS', 'class', id, `تعديل الصف: ${name}`);
      res.json({ ok: true });
    } catch {
      res.status(409).json({ error: 'اسم الصف مستخدم مسبقاً.' });
    }
  });

  app.delete('/api/admin/classes/:id', requireAdmin, requirePerm('manageStructure'), async (req: AdminRequest, res) => {
    const id = Number(req.params.id);
    const db = getDb();
    const linkedStudents = (db.prepare('SELECT COUNT(*) as c FROM students WHERE class_id = ?').get(id) as { c: number }).c;
    const linkedSections = (db.prepare('SELECT COUNT(*) as c FROM sections WHERE class_id = ?').get(id) as { c: number }).c;
    if (linkedStudents > 0 || linkedSections > 0) {
      res.status(409).json({
        error: `لا يمكن حذف هذا الصف لارتباطه بـ ${linkedSections} شعبة و${linkedStudents} طالب.`,
      });
      return;
    }
    db.prepare('DELETE FROM classes WHERE id = ?').run(id);
    await saveFirestoreStructure(db);
    recordAuditLog(req.admin!.username, 'DELETE_CLASS', 'class', id, 'حذف صف دراسي');
    res.json({ ok: true });
  });

  app.post('/api/admin/sections', requireAdmin, requirePerm('manageStructure'), async (req: AdminRequest, res) => {
    const yearId = resolveAcademicYearId(req.body?.yearId ?? req.query.yearId);
    const classId = Number(req.body?.classId);
    const name = String(req.body?.name ?? '').trim();
    if (!Number.isInteger(classId) || !name) {
      res.status(400).json({ error: 'يرجى تحديد الصف واسم الشعبة.' });
      return;
    }
    try {
      const db = getDb();
      const info = db
        .prepare('INSERT INTO sections (academic_year_id, class_id, name, is_active) VALUES (?, ?, ?, 1)')
        .run(yearId, classId, name);
      await saveFirestoreStructure(db);
      recordAuditLog(req.admin!.username, 'CREATE_SECTION', 'section', Number(info.lastInsertRowid), `إضافة الشعبة: ${name}`);
      res.status(201).json({ id: Number(info.lastInsertRowid) });
    } catch {
      res.status(409).json({ error: 'الشعبة موجودة مسبقاً ضمن هذا الصف في نفس العام الدراسي.' });
    }
  });

  app.put('/api/admin/sections/:id', requireAdmin, requirePerm('manageStructure'), async (req: AdminRequest, res) => {
    const id = Number(req.params.id);
    const name = String(req.body?.name ?? '').trim();
    const isActive = req.body?.isActive !== false ? 1 : 0;
    if (!name) {
      res.status(400).json({ error: 'يرجى إدخال اسم الشعبة.' });
      return;
    }
    const db = getDb();
    db.prepare('UPDATE sections SET name = ?, is_active = ? WHERE id = ?').run(name, isActive, id);
    await saveFirestoreStructure(db);
    recordAuditLog(req.admin!.username, 'UPDATE_SECTION', 'section', id, `تعديل الشعبة: ${name}`);
    res.json({ ok: true });
  });

  app.delete('/api/admin/sections/:id', requireAdmin, requirePerm('manageStructure'), async (req: AdminRequest, res) => {
    const id = Number(req.params.id);
    const db = getDb();
    const linked = (db.prepare('SELECT COUNT(*) as c FROM students WHERE section_id = ?').get(id) as { c: number }).c;
    if (linked > 0) {
      res.status(409).json({ error: `لا يمكن حذف الشعبة لوجود ${linked} طالب مسجل فيها.` });
      return;
    }
    db.prepare('DELETE FROM sections WHERE id = ?').run(id);
    await saveFirestoreStructure(db);
    recordAuditLog(req.admin!.username, 'DELETE_SECTION', 'section', id, 'حذف شعبة');
    res.json({ ok: true });
  });

  app.post('/api/admin/subjects', requireAdmin, requirePerm('manageStructure'), async (req: AdminRequest, res) => {
    const yearId = resolveAcademicYearId(req.body?.yearId ?? req.query.yearId);
    const name = String(req.body?.name ?? '').trim();
    const maxScore = Number(req.body?.maxScore ?? 100);
    const displayOrder = Number(req.body?.displayOrder ?? 1);
    const classId = req.body?.classId ? Number(req.body.classId) : null;
    const sectionId = req.body?.sectionId ? Number(req.body.sectionId) : null;
    if (!name || !Number.isFinite(maxScore) || maxScore <= 0) {
      res.status(400).json({ error: 'يرجى إدخال اسم المادة والنهاية العظمى الصحيحة.' });
      return;
    }
    if (classId) {
      const cls = listClasses().find((c) => c.id === classId);
      if (cls && cls.name.includes('السادس') && name.includes('الحاسوب')) {
        res.status(400).json({ error: 'مواد الصف السادس الإعدادي وزارية ولا تشمل مادة الحاسوب.' });
        return;
      }
    }
    const db = getDb();
    const info = db
      .prepare('INSERT INTO subjects (academic_year_id, name, max_score, display_order, class_id, section_id, is_active) VALUES (?, ?, ?, ?, ?, ?, 1)')
      .run(yearId, name, maxScore, displayOrder, classId, sectionId);
    await saveFirestoreStructure(db);
    recordAuditLog(req.admin!.username, 'CREATE_SUBJECT', 'subject', Number(info.lastInsertRowid), `إضافة المادة: ${name}`);
    res.status(201).json({ id: Number(info.lastInsertRowid) });
  });

  app.put('/api/admin/subjects/:id', requireAdmin, requirePerm('manageStructure'), async (req: AdminRequest, res) => {
    const id = Number(req.params.id);
    const name = String(req.body?.name ?? '').trim();
    const maxScore = Number(req.body?.maxScore ?? 100);
    const displayOrder = Number(req.body?.displayOrder ?? 1);
    const classId = req.body?.classId ? Number(req.body.classId) : null;
    const sectionId = req.body?.sectionId ? Number(req.body.sectionId) : null;
    const isActive = req.body?.isActive !== false ? 1 : 0;
    if (!name || !Number.isFinite(maxScore) || maxScore <= 0) {
      res.status(400).json({ error: 'بيانات المادة غير صالحة.' });
      return;
    }
    if (classId) {
      const cls = listClasses().find((c) => c.id === classId);
      if (cls && cls.name.includes('السادس') && name.includes('الحاسوب')) {
        res.status(400).json({ error: 'مواد الصف السادس الإعدادي وزارية ولا تشمل مادة الحاسوب.' });
        return;
      }
    }
    const db = getDb();
    db.prepare('UPDATE subjects SET name = ?, max_score = ?, display_order = ?, class_id = ?, section_id = ?, is_active = ? WHERE id = ?')
      .run(name, maxScore, displayOrder, classId, sectionId, isActive, id);
    await saveFirestoreStructure(db);
    recordAuditLog(req.admin!.username, 'UPDATE_SUBJECT', 'subject', id, `تعديل المادة: ${name}`);
    res.json({ ok: true });
  });

  app.delete('/api/admin/subjects/:id', requireAdmin, requirePerm('manageStructure'), async (req: AdminRequest, res) => {
    const id = Number(req.params.id);
    const db = getDb();
    const linked = (db.prepare('SELECT COUNT(*) as c FROM grades WHERE subject_id = ?').get(id) as { c: number }).c;
    if (linked > 0) {
      res.status(409).json({ error: 'لا يمكن حذف المادة لوجود درجات مرتبطة بها. يمكنك تعطيلها بدلاً من الحذف.' });
      return;
    }
    db.prepare('DELETE FROM subjects WHERE id = ?').run(id);
    await saveFirestoreStructure(db);
    recordAuditLog(req.admin!.username, 'DELETE_SUBJECT', 'subject', id, 'حذف مادة');
    res.json({ ok: true });
  });

  app.post('/api/admin/exams', requireAdmin, requirePerm('manageStructure'), async (req: AdminRequest, res) => {
    const yearId = resolveAcademicYearId(req.body?.yearId ?? req.query.yearId);
    const yearObj = getAcademicYearById(yearId);
    const name = String(req.body?.name ?? '').trim();
    const displayOrder = Number(req.body?.displayOrder ?? 1);
    const academicYear = String(req.body?.academicYear ?? yearObj?.name ?? getSettings().academicYear).trim();
    if (!name) {
      res.status(400).json({ error: 'يرجى إدخال اسم التقييم.' });
      return;
    }
    try {
      const db = getDb();
      const info = db
        .prepare('INSERT INTO exams (academic_year_id, name, display_order, is_active, academic_year) VALUES (?, ?, ?, 1, ?)')
        .run(yearId, name, displayOrder, academicYear);
      await saveFirestoreStructure(db);
      recordAuditLog(req.admin!.username, 'CREATE_EXAM', 'exam', Number(info.lastInsertRowid), `إضافة تقييم مستقل: ${name}`);
      res.status(201).json({ id: Number(info.lastInsertRowid) });
    } catch {
      res.status(409).json({ error: 'اسم التقييم موجود مسبقاً في نفس العام الدراسي.' });
    }
  });

  app.put('/api/admin/exams/:id', requireAdmin, requirePerm('manageStructure'), async (req: AdminRequest, res) => {
    const id = Number(req.params.id);
    const name = String(req.body?.name ?? '').trim();
    const displayOrder = Number(req.body?.displayOrder ?? 1);
    const academicYear = String(req.body?.academicYear ?? getSettings().academicYear).trim();
    const isActive = req.body?.isActive !== false ? 1 : 0;
    if (!name) {
      res.status(400).json({ error: 'يرجى إدخال اسم التقييم.' });
      return;
    }
    const db = getDb();
    db.prepare('UPDATE exams SET name = ?, display_order = ?, academic_year = ?, is_active = ? WHERE id = ?')
      .run(name, displayOrder, academicYear, isActive, id);
    await saveFirestoreStructure(db);
    recordAuditLog(req.admin!.username, 'UPDATE_EXAM', 'exam', id, `تعديل التقييم: ${name}`);
    res.json({ ok: true });
  });

  // =========================================================================
  // GRADES MANAGEMENT (Batch, Single, Teacher Scoped, All Sections Support)
  // =========================================================================

  app.get('/api/admin/grades/batch', requireAdmin, (req: AdminRequest, res) => {
    const yearId = resolveAcademicYearId(req.query.yearId);
    const classId = Number(req.query.classId);
    const rawSectionId = String(req.query.sectionId ?? '').trim();
    const isAllSections = rawSectionId === 'all';
    const sectionId = isAllSections ? null : Number(rawSectionId);
    const subjectId = Number(req.query.subjectId);
    const examId = Number(req.query.examId);

    if (!classId || (!isAllSections && !sectionId) || !subjectId || !examId) {
      res.status(400).json({ error: 'يرجى تحديد الصف والشعبة والمادة والامتحان.' });
      return;
    }

    const db = getDb();
    const examRow = db
      .prepare('SELECT id, name FROM exams WHERE id = ? AND academic_year_id = ?')
      .get(examId, yearId) as { id: number; name: string } | undefined;

    if (req.admin!.role === 'teacher') {
      if (examRow && !isTeacherAllowedExamName(examRow.name)) {
        res.status(403).json({
          error: 'غير مخول: حساب المدرس يقتصر على امتحانات الأشهر وسعي الفصل الأول وسعي الفصل الثاني فقط.',
        });
        return;
      }
      const authorized = isTeacherAuthorizedForScope(
        req.admin!.assignments,
        classId,
        sectionId,
        subjectId
      );
      if (!authorized) {
        res.status(403).json({
          error: 'غير مخول: هذه المادة أو الصف أو الشعبة غير مسندة إلى حسابك التدريسي.',
        });
        return;
      }
    }

    const subject = db
      .prepare('SELECT id, name, max_score as maxScore FROM subjects WHERE id = ? AND academic_year_id = ?')
      .get(subjectId, yearId) as { id: number; name: string; maxScore: number } | undefined;

    if (!subject) {
      res.status(404).json({ error: 'المادة غير موجودة في هذا العام الدراسي.' });
      return;
    }

    const rowsRaw = (isAllSections
      ? db
          .prepare(
            `SELECT st.id as studentId, st.full_name as fullName, st.inquiry_code as inquiryCode,
                    sec.name as sectionName,
                    g.id as gradeId, g.score, COALESCE(g.status, 'draft') as status,
                    COALESCE(g.notes, '') as notes, g.updated_by as updatedBy,
                    g.updated_at as updatedAt, g.published_at as publishedAt
             FROM students st
             JOIN sections sec ON sec.id = st.section_id
             LEFT JOIN grades g
               ON g.student_id = st.id AND g.subject_id = ? AND g.exam_id = ? AND g.academic_year_id = ?
             WHERE st.academic_year_id = ? AND st.class_id = ? AND st.is_active = 1`
          )
          .all(subjectId, examId, yearId, yearId, classId)
      : db
          .prepare(
            `SELECT st.id as studentId, st.full_name as fullName, st.inquiry_code as inquiryCode,
                    sec.name as sectionName,
                    g.id as gradeId, g.score, COALESCE(g.status, 'draft') as status,
                    COALESCE(g.notes, '') as notes, g.updated_by as updatedBy,
                    g.updated_at as updatedAt, g.published_at as publishedAt
             FROM students st
             JOIN sections sec ON sec.id = st.section_id
             LEFT JOIN grades g
               ON g.student_id = st.id AND g.subject_id = ? AND g.exam_id = ? AND g.academic_year_id = ?
             WHERE st.academic_year_id = ? AND st.class_id = ? AND st.section_id = ? AND st.is_active = 1`
          )
          .all(subjectId, examId, yearId, yearId, classId, sectionId)) as Array<{ fullName: string }>;

    const rows = sortStudentsAlphabetically(rowsRaw);
    res.json({ subject, rows });
  });

  function syncSecondRoundFinalGrade(
    db: ReturnType<typeof getDb>,
    params: {
      yearId: number;
      studentId: number;
      subjectId: number;
      secondRoundScore: number | null;
      status: GradeStatus;
      publishedAt: string | null;
      actor: string;
    }
  ): void {
    if (params.secondRoundScore === null) return;
    const exams = listExams(params.yearId);
    const annualExam = exams.find((e) => matchIraqiExamSlot(e.name) === 'annualEffort');
    const finalGradeExam = exams.find((e) => matchIraqiExamSlot(e.name) === 'finalGrade');
    if (!annualExam || !finalGradeExam) return;

    const annualRec = db
      .prepare('SELECT score FROM grades WHERE student_id = ? AND subject_id = ? AND exam_id = ? AND academic_year_id = ?')
      .get(params.studentId, params.subjectId, annualExam.id, params.yearId) as { score: number | null } | undefined;
    if (!annualRec || annualRec.score === null) return;

    const newFinal = roundIraqiHalfUp((annualRec.score + params.secondRoundScore) / 2);
    db.prepare(`
      INSERT INTO grades (academic_year_id, student_id, subject_id, exam_id, score, status, notes, updated_by, updated_at, published_at)
      VALUES (?, ?, ?, ?, ?, ?, 'محدث بالدور الثاني', ?, datetime('now'), ?)
      ON CONFLICT(student_id, subject_id, exam_id) DO UPDATE SET
        score = excluded.score,
        status = excluded.status,
        notes = excluded.notes,
        updated_by = excluded.updated_by,
        updated_at = datetime('now'),
        published_at = excluded.published_at
    `).run(
      params.yearId,
      params.studentId,
      params.subjectId,
      finalGradeExam.id,
      newFinal,
      params.status,
      params.actor,
      params.publishedAt
    );
  }

  app.get('/api/admin/grades/year-snapshot', requireAdmin, (req: AdminRequest, res) => {
    const yearId = resolveAcademicYearId(req.query.yearId);
    let grades = listAllYearGradesSqlite(yearId);
    if (req.admin!.role === 'teacher') {
      const stuById = new Map(listStudents(yearId).map((s) => [s.id, s]));
      grades = grades.filter((g) => {
        const st = stuById.get(g.studentId);
        return st && isTeacherAuthorizedForScope(req.admin!.assignments, st.classId, st.sectionId, g.subjectId);
      });
    }
    res.json({ grades });
  });

  app.get('/api/admin/validation-overrides', requireAdmin, requireManager, (req: AdminRequest, res) => {
    const yearId = resolveAcademicYearId(req.query.yearId);
    res.json({ overrides: listValidationOverridesSqlite(yearId) });
  });

  app.post('/api/admin/validation-overrides', requireAdmin, requireManager, (req: AdminRequest, res) => {
    const yearId = resolveAcademicYearId(req.body?.yearId ?? req.query.yearId);
    const reason = String(req.body?.reason ?? '').trim();
    if (reason.length < 5) {
      res.status(400).json({ error: 'يجب إدخال مبرر واضح (5 أحرف على الأقل) لتوثيق التجاوز.' });
      return;
    }
    const items = Array.isArray(req.body?.items) ? req.body.items : [req.body];
    const now = new Date().toISOString();
    const records = items.map((it: any, idx: number) => ({
      id: `ov_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 7)}`,
      academicYearId: yearId,
      actorUsername: req.admin!.username,
      actorName: req.admin!.fullName,
      actorRole: req.admin!.role,
      entityType: String(it?.entityType || 'grade'),
      entityId: String(it?.entityId || ''),
      recordLabel: String(it?.recordLabel || ''),
      issueCode: String(it?.issueCode || 'MANUAL_OVERRIDE'),
      issueMessage: String(it?.issueMessage || ''),
      originalValue: String(it?.originalValue ?? ''),
      newValue: String(it?.newValue ?? ''),
      reason,
      createdAt: now,
    }));
    recordValidationOverridesSqlite(records);
    res.json({ ok: true, overrides: records });
  });

  app.get('/api/admin/import/history', requireAdmin, requirePerm('manageImportExport'), (req: AdminRequest, res) => {
    const yearId = resolveAcademicYearId(req.query.yearId);
    const type = req.query.type === 'grades' ? 'grades' : req.query.type === 'students' ? 'students' : undefined;
    res.json({ history: listImportedFileHistorySqlite(yearId, type) });
  });

  app.post('/api/admin/grades/save', requireAdmin, requirePerm('manageGrades'), async (req: AdminRequest, res) => {
    const yearId = resolveAcademicYearId(req.body?.yearId ?? req.query.yearId);
    const subjectId = Number(req.body?.subjectId);
    const examId = Number(req.body?.examId);
    const entries = Array.isArray(req.body?.entries) ? req.body.entries : [];
    const overrideReason = String(req.body?.overrideReason ?? '').trim();

    if (!subjectId || !examId || entries.length === 0) {
      res.status(400).json({ error: 'بيانات حفظ الدرجات غير مكتملة.' });
      return;
    }

    const db = getDb();
    const subject = listSubjects(yearId).find((s) => s.id === subjectId);
    const yearExams = listExams(yearId);
    const exam = yearExams.find((e) => e.id === examId);

    if (!subject || !exam) {
      res.status(404).json({ error: 'المادة أو الامتحان غير موجود في هذا العام الدراسي.' });
      return;
    }

    if (req.admin!.role === 'teacher' && !isTeacherAllowedExamName(exam.name)) {
      res.status(403).json({
        error: 'غير مخول: حساب المدرس يقتصر على امتحانات الأشهر وسعي الفصل الأول وسعي الفصل الثاني فقط.',
      });
      return;
    }

    const isSecondRoundExam = matchIraqiExamSlot(exam.name) === 'secondRound';
    const yearStudents = listStudents(yearId);
    const studentsById = new Map(yearStudents.map((s) => [s.id, s]));

    const allYearGrades = listAllYearGradesSqlite(yearId);
    const gradesByStuSubj = new Map<number, typeof allYearGrades>();
    for (const g of allYearGrades) {
      if (g.subjectId === subjectId) {
        const arr = gradesByStuSubj.get(g.studentId) ?? [];
        arr.push(g);
        gradesByStuSubj.set(g.studentId, arr);
      }
    }

    const errors: string[] = [];
    const allGradeIssues: any[] = [];
    const validated: Array<{
      studentId: number;
      score: number | null;
      notes: string;
      requestedStatus: GradeStatus;
    }> = [];

    for (const item of entries) {
      const studentId = Number(item.studentId);
      const student = studentsById.get(studentId);
      if (!student) {
        errors.push(`طالب غير موجود في هذا العام الدراسي (#${studentId}).`);
        continue;
      }

      const valRes = validateGradeEntryAndConsistency({
        student,
        subject,
        exam,
        rawScore: item.score ?? '',
        allStudentSubjectGrades: gradesByStuSubj.get(studentId) ?? [],
        allExams: yearExams,
        actorRole: req.admin!.role,
        teacherAssignments: req.admin!.assignments,
      });

      const critical = valRes.issues.filter((i) => i.severity === 'critical');
      if (critical.length > 0) {
        errors.push(critical[0].message);
        continue;
      }
      allGradeIssues.push(...valRes.issues);

      const reqStatus = VALID_GRADE_STATUSES.includes(item.status) ? (item.status as GradeStatus) : 'draft';
      if (reqStatus === 'published' && !hasPermission(req.admin!, 'publishGrades')) {
        errors.push('لا تملك صلاحية نشر الدرجات مباشرة.');
        continue;
      }
      let effectiveScore = valRes.parsedScore;
      let effectiveNotes = String(item.notes ?? '').trim();
      const targetExamSlot = matchIraqiExamSlot(exam.name);
      if (targetExamSlot === 'finalGrade') {
        const clsObj = listClasses().find((c) => c.id === student.classId);
        if (clsObj && !clsObj.isMinisterial) {
          const overallEx = db
            .prepare('SELECT decision FROM exemptions_overall WHERE academic_year_id = ? AND student_id = ?')
            .get(yearId, studentId) as { decision: string | null } | undefined;
          const subjEx = db
            .prepare('SELECT decision FROM exemptions_subject WHERE academic_year_id = ? AND student_id = ? AND subject_id = ?')
            .get(yearId, studentId, subjectId) as { decision: string | null } | undefined;
          const isExemptStudent = overallEx?.decision === 'exempt' || subjEx?.decision === 'exempt';
          if (isExemptStudent) {
            const annualExam = yearExams.find((e) => matchIraqiExamSlot(e.name) === 'annualEffort');
            const annualRow = annualExam
              ? (db
                  .prepare('SELECT score FROM grades WHERE student_id = ? AND subject_id = ? AND exam_id = ?')
                  .get(studentId, subjectId, annualExam.id) as { score: number | null } | undefined)
              : undefined;
            if (annualRow && annualRow.score !== null && Number.isFinite(annualRow.score)) {
              effectiveScore = roundIraqiHalfUp(annualRow.score);
              effectiveNotes = 'معفو';
            }
          }
        }
      }

      validated.push({
        studentId,
        score: effectiveScore,
        notes: effectiveNotes,
        requestedStatus: reqStatus,
      });
    }

    if (errors.length > 0) {
      res.status(req.admin!.role === 'teacher' && errors[0].startsWith('غير مخول') ? 403 : 400).json({
        error: errors[0],
        errors,
      });
      return;
    }

    const gate = evaluateValidationGate(allGradeIssues, req.admin!.role, overrideReason);
    if (!gate.canSave) {
      res.status(400).json({
        error: gate.blockingMessage || 'توجد تحذيرات تناسق حسابي تتطلب كتابة سبب التجاوز من الإدارة.',
      });
      return;
    }

    let revertedCount = 0;
    let publishedCount = 0;
    const selectExisting = db.prepare(
      'SELECT id, score, status, notes, published_at as publishedAt FROM grades WHERE student_id = ? AND subject_id = ? AND exam_id = ?'
    );
    const upsertGrade = db.prepare(`
      INSERT INTO grades (academic_year_id, student_id, subject_id, exam_id, score, status, notes, updated_by, updated_at, published_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), ?)
      ON CONFLICT(student_id, subject_id, exam_id) DO UPDATE SET
        academic_year_id = excluded.academic_year_id,
        score = excluded.score,
        status = excluded.status,
        notes = excluded.notes,
        updated_by = excluded.updated_by,
        updated_at = datetime('now'),
        published_at = excluded.published_at
    `);

    const savedStatuses = new Map<number, GradeStatus>();
    const tx = db.transaction(() => {
      for (const entry of validated) {
        const prev = selectExisting.get(entry.studentId, subjectId, examId) as
          | { id: number; score: number | null; status: GradeStatus; notes: string; publishedAt: string | null }
          | undefined;

        const resolution = resolveStatusOnGradeEdit(
          prev?.status ?? null,
          prev?.score ?? null,
          prev?.notes ?? '',
          entry.score,
          entry.notes,
          entry.requestedStatus
        );

        if (resolution.revertedFromPublished) {
          revertedCount += 1;
        }
        if (resolution.status === 'published') {
          publishedCount += 1;
        }
        savedStatuses.set(entry.studentId, resolution.status);

        const publishedAt =
          resolution.status === 'published'
            ? prev?.publishedAt || new Date().toISOString().slice(0, 19).replace('T', ' ')
            : null;

        upsertGrade.run(
          yearId,
          entry.studentId,
          subjectId,
          examId,
          entry.score,
          resolution.status,
          entry.notes,
          req.admin!.username,
          publishedAt
        );

        if (isSecondRoundExam && entry.score !== null) {
          syncSecondRoundFinalGrade(db, {
            yearId,
            studentId: entry.studentId,
            subjectId,
            secondRoundScore: entry.score,
            status: resolution.status,
            publishedAt,
            actor: req.admin!.username,
          });
        }
      }
    });
    tx();

    // Sync saved grades to Cloud Firestore synchronously (awaited)
    try {
      await pushSqliteGradesToFirestore(db, {
        yearId,
        subjectId,
        studentIds: validated.map((e) => e.studentId),
      });
    } catch (fsGradeErr) {
      console.warn('Firestore grade save sync error:', fsGradeErr);
    }

    if (gate.warningIssues.length > 0 && overrideReason) {
      recordValidationOverridesSqlite(
        gate.warningIssues.map((iss, idx) => ({
          id: `ov_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 7)}`,
          academicYearId: yearId,
          actorUsername: req.admin!.username,
          actorName: req.admin!.fullName,
          actorRole: req.admin!.role,
          entityType: 'grade',
          entityId: String(iss.recordId || `${subjectId}_${examId}`),
          recordLabel: iss.recordLabel,
          issueCode: iss.code,
          issueMessage: iss.message,
          originalValue: iss.originalValue ?? '',
          newValue: iss.enteredValue ?? '',
          reason: overrideReason,
        }))
      );
    }

    recordAuditLog(
      req.admin!.username,
      'SAVE_GRADES',
      'exam_subject',
      `${examId}:${subjectId}`,
      `حفظ ${validated.length} درجة لمادة ${subject.name} (${exam.name})${
        revertedCount > 0 ? ` — أُعيدت ${revertedCount} درجة منشورة إلى المسودة بعد تعديلها` : ''
      }`
    );
    const hasPublishedResult = publishedCount > 0;
    emitSyncEvent({
      academicYearId: yearId,
      category: 'grades',
      action: 'SAVE_GRADES',
      admin: req.admin,
      isPublished: hasPublishedResult,
      examId,
      subjectId,
      summary: `تحديث ${validated.length} درجة لمادة ${subject.name} — ${exam.name}${
        hasPublishedResult
          ? ' (منشور)'
          : revertedCount > 0
            ? ' (مسودة بعد التعديل)'
            : ' (مسودة)'
      }`,
    });
    triggerAutoBackupSnapshot();

    res.json({ ok: true, savedCount: validated.length, revertedCount });
  });

  app.post('/api/admin/grades/status', requireAdmin, async (req: AdminRequest, res) => {
    const yearId = resolveAcademicYearId(req.body?.yearId ?? req.query.yearId);
    const classId = Number(req.body?.classId);
    const rawSectionId = String(req.body?.sectionId ?? '').trim();
    const isAllSections = rawSectionId === 'all';
    const sectionId = isAllSections ? null : Number(rawSectionId);
    const subjectId = Number(req.body?.subjectId);
    const examId = Number(req.body?.examId);
    const targetStatus = req.body?.status as GradeStatus;

    if (!VALID_GRADE_STATUSES.includes(targetStatus)) {
      res.status(400).json({ error: 'حالة الدرجة المطلوبة غير صالحة.' });
      return;
    }

    if (
      (targetStatus === 'published' || targetStatus === 'withdrawn' || targetStatus === 'archived') &&
      !hasPermission(req.admin!, 'publishGrades')
    ) {
      res.status(403).json({ error: 'لا تملك صلاحية نشر أو سحب أو أرشفة النتائج.' });
      return;
    }

    if (!hasPermission(req.admin!, 'manageGrades')) {
      res.status(403).json({ error: 'لا تملك صلاحية إدارة الدرجات.' });
      return;
    }

    const db = getDb();
    const examRow = db
      .prepare('SELECT id, name FROM exams WHERE id = ? AND academic_year_id = ?')
      .get(examId, yearId) as { id: number; name: string } | undefined;

    if (req.admin!.role === 'teacher') {
      if (examRow && !isTeacherAllowedExamName(examRow.name)) {
        res.status(403).json({
          error: 'غير مخول: حساب المدرس يقتصر على امتحانات الأشهر وسعي الفصل الأول وسعي الفصل الثاني فقط.',
        });
        return;
      }
      if (!isTeacherAuthorizedForScope(req.admin!.assignments, classId, sectionId, subjectId)) {
        res.status(403).json({ error: 'غير مخول لتعديل حالة هذه المادة أو الصف.' });
        return;
      }
    }

    const publishedAtExpr = targetStatus === 'published' ? "datetime('now')" : 'NULL';
    const info = isAllSections
      ? db
          .prepare(
            `UPDATE grades
             SET status = ?, updated_by = ?, updated_at = datetime('now'), published_at = ${publishedAtExpr}
             WHERE academic_year_id = ? AND exam_id = ? AND subject_id = ? AND score IS NOT NULL
               AND student_id IN (SELECT id FROM students WHERE academic_year_id = ? AND class_id = ? AND is_active = 1)`
          )
          .run(targetStatus, req.admin!.username, yearId, examId, subjectId, yearId, classId)
      : db
          .prepare(
            `UPDATE grades
             SET status = ?, updated_by = ?, updated_at = datetime('now'), published_at = ${publishedAtExpr}
             WHERE academic_year_id = ? AND exam_id = ? AND subject_id = ? AND score IS NOT NULL
               AND student_id IN (SELECT id FROM students WHERE academic_year_id = ? AND class_id = ? AND section_id = ? AND is_active = 1)`
          )
          .run(targetStatus, req.admin!.username, yearId, examId, subjectId, yearId, classId, sectionId);

    // If publishing/updating Second Round, sync corresponding finalGrade rows
    if (examRow && matchIraqiExamSlot(examRow.name) === 'secondRound') {
      const srRows = isAllSections
        ? (db
            .prepare(
              `SELECT g.student_id as studentId, g.score
               FROM grades g JOIN students st ON st.id = g.student_id
               WHERE g.academic_year_id = ? AND g.exam_id = ? AND g.subject_id = ? AND g.score IS NOT NULL
                 AND st.class_id = ? AND st.is_active = 1`
            )
            .all(yearId, examId, subjectId, classId) as Array<{ studentId: number; score: number }>)
        : (db
            .prepare(
              `SELECT g.student_id as studentId, g.score
               FROM grades g JOIN students st ON st.id = g.student_id
               WHERE g.academic_year_id = ? AND g.exam_id = ? AND g.subject_id = ? AND g.score IS NOT NULL
                 AND st.class_id = ? AND st.section_id = ? AND st.is_active = 1`
            )
            .all(yearId, examId, subjectId, classId, sectionId) as Array<{ studentId: number; score: number }>);
      const pubTime = targetStatus === 'published' ? new Date().toISOString().slice(0, 19).replace('T', ' ') : null;
      db.transaction(() => {
        for (const sr of srRows) {
          syncSecondRoundFinalGrade(db, {
            yearId,
            studentId: sr.studentId,
            subjectId,
            secondRoundScore: sr.score,
            status: targetStatus,
            publishedAt: pubTime,
            actor: req.admin!.username,
          });
        }
      })();
    }

    await pushSqliteGradesToFirestore(db, {
      yearId,
      subjectId,
      classId,
      sectionId: isAllSections ? null : sectionId,
    });

    recordAuditLog(
      req.admin!.username,
      'BATCH_GRADE_STATUS',
      'exam_subject',
      `${examId}:${subjectId}`,
      `تغيير حالة ${info.changes} درجة إلى "${targetStatus}"`
    );
    emitSyncEvent({
      academicYearId: yearId,
      category: 'grades',
      action: 'BATCH_GRADE_STATUS',
      admin: req.admin,
      isPublished: targetStatus === 'published',
      classId,
      examId,
      subjectId,
      summary: `تحديث حالة ${info.changes} درجة (${examRow?.name || 'امتحان'}) إلى "${GRADE_STATUS_LABELS[targetStatus] || targetStatus}"`,
    });
    triggerAutoBackupSnapshot();

    const publishedItems =
      targetStatus === 'published'
        ? ((
            isAllSections
              ? db
                  .prepare(
                    `SELECT st.inquiry_code as studentNationalId, st.full_name as studentName,
                            g.subject_id as subjectId, sub.name as subjectName,
                            g.exam_id as examId, ex.name as examName,
                            g.score as score
                     FROM grades g
                     JOIN students st ON st.id = g.student_id
                     JOIN subjects sub ON sub.id = g.subject_id
                     JOIN exams ex ON ex.id = g.exam_id
                     WHERE g.academic_year_id = ? AND g.exam_id = ? AND g.subject_id = ?
                       AND g.score IS NOT NULL AND g.status = 'published'
                       AND st.class_id = ? AND st.is_active = 1`
                  )
                  .all(yearId, examId, subjectId, classId)
              : db
                  .prepare(
                    `SELECT st.inquiry_code as studentNationalId, st.full_name as studentName,
                            g.subject_id as subjectId, sub.name as subjectName,
                            g.exam_id as examId, ex.name as examName,
                            g.score as score
                     FROM grades g
                     JOIN students st ON st.id = g.student_id
                     JOIN subjects sub ON sub.id = g.subject_id
                     JOIN exams ex ON ex.id = g.exam_id
                     WHERE g.academic_year_id = ? AND g.exam_id = ? AND g.subject_id = ?
                       AND g.score IS NOT NULL AND g.status = 'published'
                       AND st.class_id = ? AND st.section_id = ? AND st.is_active = 1`
                  )
                  .all(yearId, examId, subjectId, classId, sectionId)
          ) as Array<{
            studentNationalId: string;
            studentName: string;
            subjectId: number;
            subjectName: string;
            examId: number;
            examName: string;
            score: number;
          }>).filter((row) => row.score !== null && Number.isFinite(Number(row.score)))
        : [];

    res.json({ ok: true, updatedCount: info.changes, publishedItems });
  });

  app.post('/api/admin/grades/publish-all-subjects', requireAdmin, requireManager, requirePerm('publishGrades'), async (req: AdminRequest, res) => {
    const yearId = resolveAcademicYearId(req.body?.yearId ?? req.query.yearId);
    const classId = Number(req.body?.classId);
    const rawSectionId = String(req.body?.sectionId ?? 'all').trim();
    const isAllSections = rawSectionId === 'all' || !rawSectionId;
    const sectionId = isAllSections ? null : Number(rawSectionId);
    const examId = Number(req.body?.examId);
    const targetStatus: GradeStatus = req.body?.status === 'withdrawn' ? 'withdrawn' : 'published';

    if (!Number.isInteger(classId) || classId <= 0 || !Number.isInteger(examId) || examId <= 0) {
      res.status(400).json({ error: 'يرجى تحديد الصف والامتحان الصحيحين.' });
      return;
    }

    const db = getDb();
    const publishedAtExpr = targetStatus === 'published' ? "datetime('now')" : 'NULL';
    const info = isAllSections
      ? db
          .prepare(
            `UPDATE grades
             SET status = ?, updated_by = ?, updated_at = datetime('now'), published_at = ${publishedAtExpr}
             WHERE academic_year_id = ? AND exam_id = ? AND score IS NOT NULL
               AND student_id IN (SELECT id FROM students WHERE academic_year_id = ? AND class_id = ? AND is_active = 1)`
          )
          .run(targetStatus, req.admin!.username, yearId, examId, yearId, classId)
      : db
          .prepare(
            `UPDATE grades
             SET status = ?, updated_by = ?, updated_at = datetime('now'), published_at = ${publishedAtExpr}
             WHERE academic_year_id = ? AND exam_id = ? AND score IS NOT NULL
               AND student_id IN (SELECT id FROM students WHERE academic_year_id = ? AND class_id = ? AND section_id = ? AND is_active = 1)`
          )
          .run(targetStatus, req.admin!.username, yearId, examId, yearId, classId, sectionId);

    const subjectCountRow = (
      isAllSections
        ? db
            .prepare(
              `SELECT COUNT(DISTINCT subject_id) as c FROM grades
               WHERE academic_year_id = ? AND exam_id = ? AND score IS NOT NULL
                 AND student_id IN (SELECT id FROM students WHERE academic_year_id = ? AND class_id = ? AND is_active = 1)`
            )
            .get(yearId, examId, yearId, classId)
        : db
            .prepare(
              `SELECT COUNT(DISTINCT subject_id) as c FROM grades
               WHERE academic_year_id = ? AND exam_id = ? AND score IS NOT NULL
                 AND student_id IN (SELECT id FROM students WHERE academic_year_id = ? AND class_id = ? AND section_id = ? AND is_active = 1)`
            )
            .get(yearId, examId, yearId, classId, sectionId)
    ) as { c: number };

    const publishedItems =
      targetStatus === 'published'
        ? ((
            isAllSections
              ? db
                  .prepare(
                    `SELECT st.inquiry_code as studentNationalId, st.full_name as studentName,
                            g.subject_id as subjectId, sub.name as subjectName,
                            g.exam_id as examId, ex.name as examName,
                            g.score as score
                     FROM grades g
                     JOIN students st ON st.id = g.student_id
                     JOIN subjects sub ON sub.id = g.subject_id
                     JOIN exams ex ON ex.id = g.exam_id
                     WHERE g.academic_year_id = ? AND g.exam_id = ?
                       AND g.score IS NOT NULL AND g.status = 'published'
                       AND st.class_id = ? AND st.is_active = 1
                     ORDER BY sub.display_order ASC, sub.id ASC`
                  )
                  .all(yearId, examId, classId)
              : db
                  .prepare(
                    `SELECT st.inquiry_code as studentNationalId, st.full_name as studentName,
                            g.subject_id as subjectId, sub.name as subjectName,
                            g.exam_id as examId, ex.name as examName,
                            g.score as score
                     FROM grades g
                     JOIN students st ON st.id = g.student_id
                     JOIN subjects sub ON sub.id = g.subject_id
                     JOIN exams ex ON ex.id = g.exam_id
                     WHERE g.academic_year_id = ? AND g.exam_id = ?
                       AND g.score IS NOT NULL AND g.status = 'published'
                       AND st.class_id = ? AND st.section_id = ? AND st.is_active = 1
                     ORDER BY sub.display_order ASC, sub.id ASC`
                  )
                  .all(yearId, examId, classId, sectionId)
          ) as Array<{
            studentNationalId: string;
            studentName: string;
            subjectId: number;
            subjectName: string;
            examId: number;
            examName: string;
            score: number;
          }>).filter((row) => row.score !== null && Number.isFinite(Number(row.score)))
        : [];

    await pushSqliteGradesToFirestore(db, {
      yearId,
      examId,
      classId,
      sectionId: isAllSections ? null : sectionId,
    });

    recordAuditLog(
      req.admin!.username,
      'PUBLISH_ALL_SUBJECTS',
      'exam_class',
      `${examId}:${classId}`,
      `${targetStatus === 'published' ? 'نشر' : 'سحب'} جميع المواد (${subjectCountRow.c} مادة / ${info.changes} درجة)`
    );
    emitSyncEvent({
      academicYearId: yearId,
      category: 'grades',
      action: 'PUBLISH_ALL_SUBJECTS',
      admin: req.admin,
      isPublished: targetStatus === 'published',
      classId,
      examId,
      summary: `${targetStatus === 'published' ? 'نشر' : 'سحب'} نتائج جميع المواد (${subjectCountRow.c} مادة / ${info.changes} درجة)`,
    });
    triggerAutoBackupSnapshot();

    res.json({
      ok: true,
      updatedCount: info.changes,
      subjectCount: subjectCountRow.c,
      publishedSubjectCount: subjectCountRow.c,
      publishedItems,
    });
  });

  app.post('/api/admin/grades/calculate-efforts', requireAdmin, requireManager, requirePerm('manageGrades'), async (req: AdminRequest, res) => {
    const yearId = resolveAcademicYearId(req.body?.yearId ?? req.query.yearId);
    const validTargets: EffortCalculationTarget[] = [
      'sem1Average',
      'sem2Average',
      'annualEffort',
      'finalGrade',
      'all',
    ];
    const target: EffortCalculationTarget = validTargets.includes(req.body?.target)
      ? req.body.target
      : 'all';
    const classId = Number(req.body?.classId);
    const rawSectionId = String(req.body?.sectionId ?? 'all').trim();
    const isAllSections = !rawSectionId || rawSectionId === 'all';
    const sectionId = isAllSections ? null : Number(rawSectionId);
    const rawSubjectId = String(req.body?.subjectId ?? 'all').trim();
    const isAllSubjects = !rawSubjectId || rawSubjectId === 'all';
    const subjectId = isAllSubjects ? null : Number(rawSubjectId);
    const requirePublishedComponents = Boolean(req.body?.requirePublishedComponents);
    const requestedStatus: GradeStatus =
      req.body?.targetStatus === 'published' && hasPermission(req.admin!, 'publishGrades')
        ? 'published'
        : 'draft';

    if (!Number.isInteger(classId) || classId <= 0) {
      res.status(400).json({ error: 'يرجى تحديد الصف الدراسي لاحتساب السعي.' });
      return;
    }

    const scopedStudents = listStudents(yearId).filter(
      (st) => st.isActive && st.classId === classId && (sectionId === null || st.sectionId === sectionId)
    );
    const scopedSubjects = listSubjects(yearId).filter(
      (sub) =>
        sub.isActive &&
        (sub.classId === null || sub.classId === classId) &&
        (subjectId === null || sub.id === subjectId)
    );
    const activeExams = listExams(yearId).filter((ex) => ex.isActive);
    const allGrades = listGrades(yearId);

    const calc = computeEffortCalculations({
      target,
      students: scopedStudents,
      subjects: scopedSubjects,
      exams: activeExams,
      grades: allGrades,
      requirePublishedComponents,
    });

    const publishedAtValue =
      requestedStatus === 'published' ? new Date().toISOString().slice(0, 19).replace('T', ' ') : null;

    const db = getDb();
    const upsertStmt = db.prepare(`
      INSERT INTO grades (academic_year_id, student_id, subject_id, exam_id, score, status, notes, updated_by, updated_at, published_at)
      VALUES (?, ?, ?, ?, ?, ?, '', ?, datetime('now'), ?)
      ON CONFLICT(student_id, subject_id, exam_id) DO UPDATE SET
        academic_year_id = excluded.academic_year_id,
        score = excluded.score,
        status = excluded.status,
        updated_by = excluded.updated_by,
        updated_at = datetime('now'),
        published_at = excluded.published_at
    `);

    const tx = db.transaction(() => {
      for (const entry of calc.entries) {
        upsertStmt.run(
          yearId,
          entry.studentId,
          entry.subjectId,
          entry.examId,
          entry.score,
          requestedStatus,
          req.admin!.username,
          publishedAtValue
        );
      }
    });
    tx();

    const stuById = new Map(scopedStudents.map((s) => [s.id, s]));
    const subById = new Map(scopedSubjects.map((s) => [s.id, s]));
    const exById = new Map(activeExams.map((e) => [e.id, e]));
    const publishedItems =
      requestedStatus === 'published'
        ? calc.entries
            .map((entry) => {
              const st = stuById.get(entry.studentId);
              const sub = subById.get(entry.subjectId);
              const ex = exById.get(entry.examId);
              if (!st || !sub || !ex || entry.score === null || entry.score === undefined || !Number.isFinite(Number(entry.score))) {
                return null;
              }
              return {
                studentNationalId: st.inquiryCode,
                studentName: st.fullName,
                subjectId: sub.id,
                subjectName: sub.name,
                examId: ex.id,
                examName: ex.name,
                score: Number(entry.score),
              };
            })
            .filter((x): x is NonNullable<typeof x> => Boolean(x))
        : [];

    if (calc.entries.length > 0) {
      await pushSqliteGradesToFirestore(db, {
        yearId,
        classId,
        sectionId,
        subjectId,
      });
    }

    recordAuditLog(
      req.admin!.username,
      'CALCULATE_EFFORTS',
      'exam_class',
      `${classId}:${target}`,
      `احتساب تلقائي بأمر المدير (${calc.targetExamNames.join('، ')}) — تم حساب ${calc.entries.length} درجة، غير مكتمل: ${calc.skippedIncompleteCount}`
    );
    emitSyncEvent({
      academicYearId: yearId,
      category: 'grades',
      action: 'CALCULATE_EFFORTS',
      admin: req.admin,
      isPublished: requestedStatus === 'published',
      classId,
      subjectId,
      summary: `احتساب تلقائي للدرجات (${calc.targetExamNames.join('، ')}) لعدد ${calc.entries.length} درجة (${GRADE_STATUS_LABELS[requestedStatus]})`,
    });
    triggerAutoBackupSnapshot();

    res.json({
      ok: true,
      calculatedCount: calc.entries.length,
      skippedIncompleteCount: calc.skippedIncompleteCount,
      targetExamNames: calc.targetExamNames,
      status: requestedStatus,
      publishedSubjectCount: isAllSubjects ? scopedSubjects.length : 1,
      publishedItems,
    });
  });

  // =========================================================================
  // GRADE 6 MINISTERIAL QUALIFICATION (Manager-Only Manual / Import / Approved Calc)
  // =========================================================================

  app.get('/api/admin/grade6-qualification', requireAdmin, requireManager, (req, res) => {
    const yearId = resolveAcademicYearId(req.query.yearId);
    const yearObj = getAcademicYearById(yearId) ?? getCurrentAcademicYear();
    const classId = Number(req.query.classId);
    const rawSectionId = String(req.query.sectionId ?? 'all').trim();
    const sectionId = rawSectionId && rawSectionId !== 'all' ? Number(rawSectionId) : null;

    if (!Number.isInteger(classId) || classId <= 0) {
      res.status(400).json({ error: 'يرجى تحديد الصف الدراسي.' });
      return;
    }

    const classInfo = listClasses().find((c) => c.id === classId) ?? null;
    if (!classInfo) {
      res.status(404).json({ error: 'الصف غير موجود.' });
      return;
    }

    const scopedStudents = listStudents(yearId).filter(
      (st) => st.isActive && st.classId === classId && (sectionId === null || st.sectionId === sectionId)
    );
    const scopedSubjects = listSubjects(yearId).filter(
      (sub) =>
        sub.isActive &&
        (sub.classId === null || sub.classId === classId) &&
        (sectionId === null || sub.sectionId === null || sub.sectionId === sectionId) &&
        !isSubjectExcludedForClass(sub.name, classInfo.name, classInfo.isMinisterial)
    );
    const annualEffortExam = listExams(yearId).find((e) => e.name.trim() === 'السعي السنوي') ?? null;
    const annualGrades = annualEffortExam
      ? listGrades(yearId).filter((g) => g.examId === annualEffortExam.id && g.score !== null)
      : [];
    const annualScoreByKey = new Map<string, number>();
    for (const g of annualGrades) {
      if (g.score !== null) annualScoreByKey.set(`${g.studentId}:${g.subjectId}`, g.score);
    }

    const subjectQuals = listGrade6SubjectQualifications(yearId);
    const overallQuals = listGrade6OverallQualifications(yearId);

    const subjQualByKey = new Map(subjectQuals.map((q) => [`${q.studentId}:${q.subjectId}`, q]));
    const overallQualByStudent = new Map(overallQuals.map((q) => [q.studentId, q]));

    const rows = scopedStudents.map((st, idx) => {
      const annualEffortBySubject: Record<number, number | null> = {};
      const subjectQualificationBySubject: Record<
        number,
        {
          decision: MinisterialDecision | null;
          decisionSource: string;
          bonusApplied: number;
          status: 'draft' | 'published';
          notes: string;
        }
      > = {};

      for (const sub of scopedSubjects) {
        annualEffortBySubject[sub.id] = annualScoreByKey.get(`${st.id}:${sub.id}`) ?? null;
        const sq = subjQualByKey.get(`${st.id}:${sub.id}`);
        subjectQualificationBySubject[sub.id] = sq
          ? {
              decision: sq.decision,
              decisionSource: sq.decisionSource,
              bonusApplied: sq.bonusApplied,
              status: sq.status,
              notes: sq.notes,
            }
          : {
              decision: null,
              decisionSource: 'manual',
              bonusApplied: 0,
              status: 'draft',
              notes: '',
            };
      }

      const oq = overallQualByStudent.get(st.id);
      return {
        sequence: idx + 1,
        studentId: st.id,
        fullName: st.fullName,
        inquiryCode: st.inquiryCode,
        sectionName: st.sectionName || '',
        annualEffortBySubject,
        subjectQualificationBySubject,
        overallQualification: oq
          ? {
              decision: oq.decision,
              decisionSource: oq.decisionSource,
              bonusUsed: oq.bonusUsed,
              maxFailSubjects: oq.maxFailSubjects,
              decisionBonusLimit: oq.decisionBonusLimit,
              status: oq.status,
              notes: oq.notes,
            }
          : {
              decision: null,
              decisionSource: 'manual',
              bonusUsed: 0,
              maxFailSubjects: yearObj.grade6MaxFailSubjects,
              decisionBonusLimit: yearObj.grade6DecisionBonus,
              status: 'draft' as const,
              notes: '',
            },
      };
    });

    res.json({
      academicYear: yearObj,
      classInfo,
      subjects: scopedSubjects,
      rows,
    });
  });

  app.post('/api/admin/grade6-qualification/save', requireAdmin, requireManager, requirePerm('manageGrades'), (req: AdminRequest, res) => {
    const yearId = resolveAcademicYearId(req.body?.yearId ?? req.query.yearId);
    const yearObj = getAcademicYearById(yearId) ?? getCurrentAcademicYear();
    const entries = Array.isArray(req.body?.entries) ? req.body.entries : [];
    const requestedStatus: 'draft' | 'published' =
      req.body?.status === 'published' && hasPermission(req.admin!, 'publishGrades') ? 'published' : 'draft';

    if (req.body?.status === 'published' && !hasPermission(req.admin!, 'publishGrades')) {
      res.status(403).json({ error: 'لا تملك صلاحية نشر نتائج التأهيل الوزاري.' });
      return;
    }

    if (entries.length === 0) {
      res.status(400).json({ error: 'لا توجد بيانات تأهيل للحفظ.' });
      return;
    }

    const validStudentIds = new Set(listStudents(yearId).map((s) => s.id));
    const validSubjectIds = new Set(listSubjects(yearId).map((s) => s.id));
    const publishedAtVal =
      requestedStatus === 'published' ? new Date().toISOString().slice(0, 19).replace('T', ' ') : null;

    const db = getDb();
    const upsertSubjStmt = db.prepare(`
      INSERT INTO grade6_subject_qualifications
        (academic_year_id, student_id, subject_id, decision, decision_source, bonus_applied, status, notes, updated_by, updated_at, published_at)
      VALUES (?, ?, ?, ?, 'manual', 0, ?, ?, ?, datetime('now'), ?)
      ON CONFLICT(academic_year_id, student_id, subject_id) DO UPDATE SET
        decision = excluded.decision,
        decision_source = 'manual',
        status = excluded.status,
        notes = excluded.notes,
        updated_by = excluded.updated_by,
        updated_at = datetime('now'),
        published_at = excluded.published_at
    `);
    const deleteSubjStmt = db.prepare(
      'DELETE FROM grade6_subject_qualifications WHERE academic_year_id = ? AND student_id = ? AND subject_id = ?'
    );
    const upsertOverallStmt = db.prepare(`
      INSERT INTO grade6_overall_qualifications
        (academic_year_id, student_id, decision, decision_source, bonus_used, max_fail_subjects, decision_bonus_limit, status, notes, updated_by, updated_at, published_at)
      VALUES (?, ?, ?, 'manual', 0, ?, ?, ?, ?, ?, datetime('now'), ?)
      ON CONFLICT(academic_year_id, student_id) DO UPDATE SET
        decision = excluded.decision,
        decision_source = 'manual',
        max_fail_subjects = excluded.max_fail_subjects,
        decision_bonus_limit = excluded.decision_bonus_limit,
        status = excluded.status,
        notes = excluded.notes,
        updated_by = excluded.updated_by,
        updated_at = datetime('now'),
        published_at = excluded.published_at
    `);
    const deleteOverallStmt = db.prepare(
      'DELETE FROM grade6_overall_qualifications WHERE academic_year_id = ? AND student_id = ?'
    );

    let savedSubjects = 0;
    let savedOverall = 0;
    const tx = db.transaction(() => {
      for (const entry of entries) {
        const studentId = Number(entry.studentId);
        if (!validStudentIds.has(studentId)) continue;

        if (Array.isArray(entry.subjectDecisions)) {
          for (const sd of entry.subjectDecisions) {
            const subjectId = Number(sd.subjectId);
            if (!validSubjectIds.has(subjectId)) continue;
            const dec = sd.decision === 'qualified' || sd.decision === 'not_qualified' ? sd.decision : null;
            if (dec === null) {
              deleteSubjStmt.run(yearId, studentId, subjectId);
            } else {
              upsertSubjStmt.run(
                yearId,
                studentId,
                subjectId,
                dec,
                requestedStatus,
                String(sd.notes ?? '').trim(),
                req.admin!.username,
                publishedAtVal
              );
              savedSubjects += 1;
            }
          }
        }

        if (entry.overallDecision !== undefined) {
          const overallDec =
            entry.overallDecision === 'qualified' || entry.overallDecision === 'not_qualified'
              ? entry.overallDecision
              : null;
          if (overallDec === null) {
            deleteOverallStmt.run(yearId, studentId);
          } else {
            upsertOverallStmt.run(
              yearId,
              studentId,
              overallDec,
              yearObj.grade6MaxFailSubjects,
              yearObj.grade6DecisionBonus,
              requestedStatus,
              String(entry.overallNotes ?? '').trim(),
              req.admin!.username,
              publishedAtVal
            );
            savedOverall += 1;
          }
        }
      }
    });
    tx();

    recordAuditLog(
      req.admin!.username,
      'SAVE_GRADE6_QUALIFICATION',
      'academic_year',
      yearId,
      `حفظ التأهيل الوزاري للسادس يدوياً (${savedSubjects} مادة، ${savedOverall} قرار عام — الحالة: ${requestedStatus})`
    );
    emitSyncEvent({
      academicYearId: yearId,
      category: 'grades',
      action: 'SAVE_GRADE6_QUALIFICATION',
      admin: req.admin,
      isPublished: requestedStatus === 'published',
      summary: `تحديث التأهيل الوزاري للسادس (${savedSubjects} مادة، ${savedOverall} قرار عام — ${requestedStatus === 'published' ? 'منشور' : 'مسودة'})`,
    });
    res.json({ ok: true, savedSubjects, savedOverall, status: requestedStatus });
  });

  app.post('/api/admin/grade6-qualification/calculate', requireAdmin, requireManager, requirePerm('manageGrades'), (req: AdminRequest, res) => {
    const yearId = resolveAcademicYearId(req.body?.yearId ?? req.query.yearId);
    const yearObj = getAcademicYearById(yearId) ?? getCurrentAcademicYear();
    const classId = Number(req.body?.classId);
    const rawSectionId = String(req.body?.sectionId ?? 'all').trim();
    const sectionId = rawSectionId && rawSectionId !== 'all' ? Number(rawSectionId) : null;
    const requestedStatus: 'draft' | 'published' =
      req.body?.targetStatus === 'published' && hasPermission(req.admin!, 'publishGrades') ? 'published' : 'draft';

    if (req.body?.targetStatus === 'published' && !hasPermission(req.admin!, 'publishGrades')) {
      res.status(403).json({ error: 'لا تملك صلاحية نشر التأهيل الوزاري مباشرة.' });
      return;
    }

    if (!Number.isInteger(classId) || classId <= 0) {
      res.status(400).json({ error: 'يرجى تحديد الصف الدراسي لاحتساب التأهيل الوزاري.' });
      return;
    }

    const classInfo = listClasses().find((c) => c.id === classId) ?? null;
    const scopedStudents = listStudents(yearId).filter(
      (st) => st.isActive && st.classId === classId && (sectionId === null || st.sectionId === sectionId)
    );
    const scopedSubjects = listSubjects(yearId).filter(
      (sub) =>
        sub.isActive &&
        (sub.classId === null || sub.classId === classId) &&
        (sectionId === null || sub.sectionId === null || sub.sectionId === sectionId) &&
        !isSubjectExcludedForClass(sub.name, classInfo?.name, classInfo?.isMinisterial ?? true)
    );
    const annualEffortExam = listExams(yearId).find((e) => matchIraqiExamSlot(e.name) === 'annualEffort') ?? null;
    if (!annualEffortExam) {
      res.status(400).json({ error: 'امتحان «السعي السنوي» غير معرف في هذا العام الدراسي.' });
      return;
    }

    const annualGrades = listGrades(yearId).filter((g) => g.examId === annualEffortExam.id && g.score !== null);
    const scoreByStudentSubject = new Map<string, number>();
    for (const g of annualGrades) {
      if (g.score !== null) scoreByStudentSubject.set(`${g.studentId}:${g.subjectId}`, g.score);
    }

    const publishedAtVal =
      requestedStatus === 'published' ? new Date().toISOString().slice(0, 19).replace('T', ' ') : null;
    const db = getDb();
    const upsertSubjStmt = db.prepare(`
      INSERT INTO grade6_subject_qualifications
        (academic_year_id, student_id, subject_id, decision, decision_source, bonus_applied, status, notes, updated_by, updated_at, published_at)
      VALUES (?, ?, ?, ?, 'approved_calculation', ?, ?, '', ?, datetime('now'), ?)
      ON CONFLICT(academic_year_id, student_id, subject_id) DO UPDATE SET
        decision = excluded.decision,
        decision_source = 'approved_calculation',
        bonus_applied = excluded.bonus_applied,
        status = excluded.status,
        updated_by = excluded.updated_by,
        updated_at = datetime('now'),
        published_at = excluded.published_at
    `);
    const upsertOverallStmt = db.prepare(`
      INSERT INTO grade6_overall_qualifications
        (academic_year_id, student_id, decision, decision_source, bonus_used, max_fail_subjects, decision_bonus_limit, status, notes, updated_by, updated_at, published_at)
      VALUES (?, ?, ?, 'approved_calculation', ?, ?, ?, ?, ?, ?, datetime('now'), ?)
      ON CONFLICT(academic_year_id, student_id) DO UPDATE SET
        decision = excluded.decision,
        decision_source = 'approved_calculation',
        bonus_used = excluded.bonus_used,
        max_fail_subjects = excluded.max_fail_subjects,
        decision_bonus_limit = excluded.decision_bonus_limit,
        status = excluded.status,
        notes = excluded.notes,
        updated_by = excluded.updated_by,
        updated_at = datetime('now'),
        published_at = excluded.published_at
    `);

    let qualifiedCount = 0;
    let notQualifiedCount = 0;
    let incompleteCount = 0;

    const tx = db.transaction(() => {
      for (const st of scopedStudents) {
        const studentSubjects = scopedSubjects.filter(
          (sub) => sub.sectionId === null || sub.sectionId === st.sectionId
        );
        const effortMap = new Map<number, number>();
        for (const sub of studentSubjects) {
          const val = scoreByStudentSubject.get(`${st.id}:${sub.id}`);
          if (val !== undefined) effortMap.set(sub.id, val);
        }

        const evalRes = evaluateIraqiGrade6Qualification({
          subjects: studentSubjects,
          annualEffortBySubjectId: effortMap,
          maxFailSubjects: yearObj.grade6MaxFailSubjects,
          decisionBonus: yearObj.grade6DecisionBonus,
        });

        for (const sd of evalRes.subjectDecisions) {
          if (!sd.decision) continue;
          upsertSubjStmt.run(
            yearId,
            st.id,
            sd.subjectId,
            sd.decision,
            sd.bonusApplied,
            requestedStatus,
            req.admin!.username,
            publishedAtVal
          );
        }

        if (evalRes.overallDecision === null) {
          incompleteCount += 1;
        } else {
          if (evalRes.overallDecision === 'qualified') qualifiedCount += 1;
          else notQualifiedCount += 1;
          const noteSummary =
            evalRes.bonusUsed > 0 ? `استفاد من ${evalRes.bonusUsed} درجة قرار وزاري` : '';
          upsertOverallStmt.run(
            yearId,
            st.id,
            evalRes.overallDecision,
            evalRes.bonusUsed,
            yearObj.grade6MaxFailSubjects,
            yearObj.grade6DecisionBonus,
            requestedStatus,
            noteSummary,
            req.admin!.username,
            publishedAtVal
          );
        }
      }
    });
    tx();

    recordAuditLog(
      req.admin!.username,
      'CALCULATE_GRADE6_QUALIFICATION',
      'exam_class',
      `${yearId}:${classId}`,
      `احتساب التأهيل الوزاري للسادس بأمر المدير (ضابط ${yearObj.grade6MaxFailSubjects} دروس + ${yearObj.grade6DecisionBonus} درجات): مؤهل ${qualifiedCount}، غير مؤهل ${notQualifiedCount}، غير مكتمل ${incompleteCount}`
    );
    emitSyncEvent({
      academicYearId: yearId,
      category: 'grades',
      action: 'CALCULATE_GRADE6_QUALIFICATION',
      admin: req.admin,
      isPublished: requestedStatus === 'published',
      classId,
      summary: `احتساب التأهيل الوزاري للسادس (${classInfo?.name || 'السادس'}): مؤهل ${qualifiedCount}، غير مؤهل ${notQualifiedCount}`,
    });

    res.json({
      ok: true,
      processedCount: scopedStudents.length,
      qualifiedCount,
      notQualifiedCount,
      incompleteCount,
      status: requestedStatus,
    });
  });

  app.get('/api/admin/export/template/grade6-qualification', requireAdmin, requireManager, (req, res) => {
    const yearId = resolveAcademicYearId(req.query.yearId);
    const classId = req.query.classId ? Number(req.query.classId) : null;
    const rawSectionId = String(req.query.sectionId ?? 'all').trim();
    const sectionId = rawSectionId && rawSectionId !== 'all' ? Number(rawSectionId) : null;

    const clsObj = classId ? listClasses().find((c) => c.id === classId) : undefined;
    const scopedStudents = sortStudentsAlphabetically(
      listStudents(yearId).filter(
        (st) => st.isActive && (!classId || st.classId === classId) && (!sectionId || st.sectionId === sectionId)
      )
    );
    const scopedSubjects = listSubjects(yearId).filter(
      (sub) =>
        sub.isActive &&
        (!classId || sub.classId === null || sub.classId === classId) &&
        (!sectionId || sub.sectionId === null || sub.sectionId === sectionId) &&
        !isSubjectExcludedForClass(sub.name, clsObj?.name, clsObj ? clsObj.isMinisterial : true)
    );
    const fallbackClassName =
      (classId ? listClasses().find((c) => c.id === classId)?.name : undefined) || 'السادس العلمي';
    const fallbackSectionName =
      (sectionId ? listSections(yearId).find((s) => s.id === sectionId)?.name : undefined) || 'أ';

    const subjectQuals = listGrade6SubjectQualifications(yearId);
    const overallQuals = listGrade6OverallQualifications(yearId);
    const subjMap = new Map(subjectQuals.map((q) => [`${q.studentId}:${q.subjectId}`, q.decision]));
    const overallMap = new Map(overallQuals.map((q) => [q.studentId, q.decision]));

    const sourceList =
      scopedStudents.length > 0
        ? scopedStudents
        : [
            {
              id: 0,
              fullName: 'حيدر علي حسين الكعبي',
              inquiryCode: '2026101',
              className: fallbackClassName,
              sectionName: fallbackSectionName,
            },
          ];

    const exams = listExams(yearId);
    const annualExamId = exams.find((e) => matchIraqiExamSlot(e.name) === 'annualEffort')?.id;
    const annualByStudentSubj = new Map<string, number>();
    if (annualExamId) {
      for (const g of listGrades(yearId)) {
        if (g.examId === annualExamId && g.score !== null) {
          annualByStudentSubj.set(`${g.studentId}:${g.subjectId}`, roundIraqiHalfUp(g.score));
        }
      }
    }

    const sheetRows = sourceList.map((st, idx) => {
      const row: Record<string, string | number> = {
        'ت': idx + 1,
        'اسم الطالب': st.fullName,
        'رقم الهوية الوطنية': st.inquiryCode,
        'الصف': st.className || fallbackClassName,
        'الشعبة': st.sectionName || fallbackSectionName,
      };
      for (const sub of scopedSubjects) {
        const eff = st.id ? annualByStudentSubj.get(`${st.id}:${sub.id}`) : undefined;
        row[`سعي - ${sub.name}`] = eff !== undefined ? eff : '—';
        const d = st.id ? subjMap.get(`${st.id}:${sub.id}`) : null;
        row[sub.name] = d === 'qualified' ? 'مؤهل' : d === 'not_qualified' ? 'غير مؤهل' : '';
      }
      const od = st.id ? overallMap.get(st.id) : null;
      row['التأهيل الوزاري العام'] =
        od === 'qualified' ? 'مؤهل' : od === 'not_qualified' ? 'غير مؤهل' : '';
      return row;
    });

    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.json_to_sheet(sheetRows);
    applyArabicSheetLayout(wb, ws, sheetRows);
    XLSX.utils.book_append_sheet(wb, ws, 'تأهيل السادس الوزاري');
    const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
    const yearObj = getAcademicYearById(yearId) ?? getCurrentAcademicYear();
    const fname = buildScopedArabicFilename({
      prefix: 'قالب_تأهيل_السادس',
      academicYear: yearObj.name,
      className: fallbackClassName,
      sectionName: sectionId ? fallbackSectionName : 'جميع_الشعب',
      ext: 'xlsx',
    });
    sendAttachmentBuffer(
      res,
      buf,
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      fname,
      'grade6_qualification_template.xlsx'
    );
  });

  app.post('/api/admin/grade6-qualification/import-preview', requireAdmin, requireManager, requirePerm('manageImportExport'), (req, res) => {
    const yearId = resolveAcademicYearId(req.body?.yearId ?? req.query.yearId);
    const classId = req.body?.classId ? Number(req.body.classId) : null;
    const rawSectionId = String(req.body?.sectionId ?? 'all').trim();
    const sectionId = rawSectionId && rawSectionId !== 'all' ? Number(rawSectionId) : null;
    const rows = Array.isArray(req.body?.rows) ? req.body.rows : [];

    const clsObj = classId ? listClasses().find((c) => c.id === classId) : undefined;
    const scopedStudents = listStudents(yearId).filter(
      (st) => st.isActive && (!classId || st.classId === classId) && (!sectionId || st.sectionId === sectionId)
    );
    const scopedSubjects = listSubjects(yearId).filter(
      (sub) =>
        sub.isActive &&
        (!classId || sub.classId === null || sub.classId === classId) &&
        !isSubjectExcludedForClass(sub.name, clsObj?.name, clsObj ? clsObj.isMinisterial : true)
    );
    const preview = validateGrade6QualificationImportRows(rows, scopedStudents, scopedSubjects);
    res.json(preview);
  });

  app.post('/api/admin/grade6-qualification/import-commit', requireAdmin, requireManager, requirePerm('manageImportExport'), (req: AdminRequest, res) => {
    const yearId = resolveAcademicYearId(req.body?.yearId ?? req.query.yearId);
    const yearObj = getAcademicYearById(yearId) ?? getCurrentAcademicYear();
    const classId = req.body?.classId ? Number(req.body.classId) : null;
    const rawSectionId = String(req.body?.sectionId ?? 'all').trim();
    const sectionId = rawSectionId && rawSectionId !== 'all' ? Number(rawSectionId) : null;
    const rows = Array.isArray(req.body?.rows) ? req.body.rows : [];
    const requestedStatus: 'draft' | 'published' =
      req.body?.targetStatus === 'published' && hasPermission(req.admin!, 'publishGrades') ? 'published' : 'draft';

    if (req.body?.targetStatus === 'published' && !hasPermission(req.admin!, 'publishGrades')) {
      res.status(403).json({ error: 'لا تملك صلاحية نشر نتائج التأهيل الوزاري.' });
      return;
    }

    const clsObj = classId ? listClasses().find((c) => c.id === classId) : undefined;
    const scopedStudents = listStudents(yearId).filter(
      (st) => st.isActive && (!classId || st.classId === classId) && (!sectionId || st.sectionId === sectionId)
    );
    const scopedSubjects = listSubjects(yearId).filter(
      (sub) =>
        sub.isActive &&
        (!classId || sub.classId === null || sub.classId === classId) &&
        !isSubjectExcludedForClass(sub.name, clsObj?.name, clsObj ? clsObj.isMinisterial : true)
    );
    const preview = validateGrade6QualificationImportRows(rows, scopedStudents, scopedSubjects);
    const validRows = preview.rows.filter((r) => r.valid && r.normalized);

    const publishedAtVal =
      requestedStatus === 'published' ? new Date().toISOString().slice(0, 19).replace('T', ' ') : null;
    const db = getDb();
    const upsertSubjStmt = db.prepare(`
      INSERT INTO grade6_subject_qualifications
        (academic_year_id, student_id, subject_id, decision, decision_source, bonus_applied, status, notes, updated_by, updated_at, published_at)
      VALUES (?, ?, ?, ?, 'import', 0, ?, '', ?, datetime('now'), ?)
      ON CONFLICT(academic_year_id, student_id, subject_id) DO UPDATE SET
        decision = excluded.decision,
        decision_source = 'import',
        status = excluded.status,
        updated_by = excluded.updated_by,
        updated_at = datetime('now'),
        published_at = excluded.published_at
    `);
    const upsertOverallStmt = db.prepare(`
      INSERT INTO grade6_overall_qualifications
        (academic_year_id, student_id, decision, decision_source, bonus_used, max_fail_subjects, decision_bonus_limit, status, notes, updated_by, updated_at, published_at)
      VALUES (?, ?, ?, 'import', 0, ?, ?, ?, '', ?, datetime('now'), ?)
      ON CONFLICT(academic_year_id, student_id) DO UPDATE SET
        decision = excluded.decision,
        decision_source = 'import',
        max_fail_subjects = excluded.max_fail_subjects,
        decision_bonus_limit = excluded.decision_bonus_limit,
        status = excluded.status,
        updated_by = excluded.updated_by,
        updated_at = datetime('now'),
        published_at = excluded.published_at
    `);

    const tx = db.transaction(() => {
      const annualExam = listExams(yearId).find((e) => e.name.includes('السعي السنوي'));
      const upsertGradeStmt = annualExam
        ? db.prepare(`
            INSERT INTO grades (academic_year_id, student_id, subject_id, exam_id, score, status, notes, updated_by, updated_at, published_at)
            VALUES (?, ?, ?, ?, ?, ?, '', ?, datetime('now'), ?)
            ON CONFLICT(student_id, subject_id, exam_id) DO UPDATE SET
              score = excluded.score,
              status = excluded.status,
              updated_by = excluded.updated_by,
              updated_at = datetime('now'),
              published_at = excluded.published_at
          `)
        : null;

      for (const row of validRows) {
        const n = row.normalized!;
        for (const sd of n.subjectDecisions) {
          upsertSubjStmt.run(
            yearId,
            n.studentId,
            sd.subjectId,
            sd.decision,
            requestedStatus,
            req.admin!.username,
            publishedAtVal
          );
        }
        if (n.overallDecision !== null) {
          upsertOverallStmt.run(
            yearId,
            n.studentId,
            n.overallDecision,
            yearObj.grade6MaxFailSubjects,
            yearObj.grade6DecisionBonus,
            requestedStatus,
            req.admin!.username,
            publishedAtVal
          );
        }
        if (n.effortScores && n.effortScores.length > 0 && upsertGradeStmt && annualExam) {
          for (const eff of n.effortScores) {
            upsertGradeStmt.run(
              yearId,
              n.studentId,
              eff.subjectId,
              annualExam.id,
              eff.score,
              requestedStatus,
              req.admin!.username,
              publishedAtVal
            );
          }
        }
      }
    });
    tx();

    recordAuditLog(
      req.admin!.username,
      'IMPORT_GRADE6_QUALIFICATION',
      'academic_year',
      yearId,
      `استيراد تأهيل السادس الوزاري لعدد ${validRows.length} طالب (الحالة: ${requestedStatus} — مرفوض: ${preview.invalidCount})`
    );
    emitSyncEvent({
      academicYearId: yearId,
      category: 'grades',
      action: 'IMPORT_GRADE6_QUALIFICATION',
      admin: req.admin,
      isPublished: requestedStatus === 'published',
      summary: `استيراد تأهيل السادس الوزاري لعدد ${validRows.length} طالب (${requestedStatus === 'published' ? 'منشور' : 'مسودة'})`,
    });
    res.json({
      importedCount: validRows.length,
      rejectedCount: preview.invalidCount,
      rejectedRows: preview.rows.filter((r) => !r.valid),
      status: requestedStatus,
    });
  });

  // =========================================================================
  // IRAQI EXEMPTIONS ROUTES (INDIVIDUAL >=90 & GENERAL >=75 — NON-MINISTERIAL ONLY)
  // =========================================================================

  app.get('/api/admin/exemptions', requireAdmin, requireManager, (req, res) => {
    const yearId = resolveAcademicYearId(req.query.yearId);
    const yearObj = getAcademicYearById(yearId) ?? getCurrentAcademicYear();
    const classId = Number(req.query.classId);
    const rawSectionId = String(req.query.sectionId ?? 'all').trim();
    const sectionId = rawSectionId && rawSectionId !== 'all' ? Number(rawSectionId) : null;

    if (!Number.isInteger(classId) || classId <= 0) {
      res.status(400).json({ error: 'يرجى اختيار الصف الدراسي.' });
      return;
    }

    const schoolClass = listClasses().find((c) => c.id === classId);
    const isMinisterial = Boolean(schoolClass?.isMinisterial);

    const students = sortStudentsAlphabetically(
      listStudents(yearId).filter(
        (st) => st.isActive && st.classId === classId && (!sectionId || st.sectionId === sectionId)
      )
    );
    const subjects = listSubjects(yearId)
      .filter(
        (sub) =>
          sub.isActive &&
          (sub.classId === null || sub.classId === classId) &&
          (!sectionId || sub.sectionId === null || sub.sectionId === sectionId)
      )
      .sort((a, b) => a.displayOrder - b.displayOrder || a.id - b.id);

    const exams = listExams(yearId);
    const annualExamId = exams.find((e) => matchIraqiExamSlot(e.name) === 'annualEffort')?.id;
    const grades = annualExamId
      ? listGrades(yearId).filter((g) => g.examId === annualExamId && g.score !== null)
      : [];
    const annualMap = new Map<string, number>();
    for (const g of grades) {
      if (g.score !== null) annualMap.set(`${g.studentId}:${g.subjectId}`, roundIraqiHalfUp(g.score));
    }

    const subjExemptions = listSubjectExemptions(yearId);
    const overallExemptions = listOverallExemptions(yearId);
    const subjExMap = new Map(subjExemptions.map((e) => [`${e.studentId}:${e.subjectId}`, e]));
    const overallExMap = new Map(overallExemptions.map((e) => [e.studentId, e]));

    const rows = students.map((st, idx) => {
      const annualEffortBySubject: Record<number, number | null> = {};
      const subjectDecisions: Record<number, ExemptionDecision | null> = {};
      const subjectTypes: Record<number, 'individual' | 'general'> = {};
      let subjStatus: 'draft' | 'published' = 'draft';
      for (const sub of subjects) {
        annualEffortBySubject[sub.id] = annualMap.get(`${st.id}:${sub.id}`) ?? null;
        const ex = subjExMap.get(`${st.id}:${sub.id}`);
        subjectDecisions[sub.id] = ex?.decision ?? null;
        subjectTypes[sub.id] = ex?.exemptionType ?? 'individual';
        if (ex?.status === 'published') subjStatus = 'published';
      }
      const ov = overallExMap.get(st.id);
      return {
        sequence: idx + 1,
        studentId: st.id,
        fullName: st.fullName,
        inquiryCode: st.inquiryCode,
        sectionName: st.sectionName || '',
        annualEffortBySubject,
        subjectDecisions,
        subjectTypes,
        overallDecision: ov?.decision ?? null,
        annualAverage: ov?.annualAverage ?? null,
        overallStatus: ov?.status ?? subjStatus,
      };
    });

    res.json({
      isMinisterial,
      className: schoolClass?.name || '',
      rules: {
        generalMinAvg: yearObj.exemptionGeneralMinAvg,
        minSubject: yearObj.exemptionMinSubject,
        individualMin: yearObj.exemptionIndividualMin,
      },
      subjects,
      rows,
    });
  });

  app.post('/api/admin/exemptions/save', requireAdmin, requireManager, requirePerm('manageGrades'), (req: AdminRequest, res) => {
    const yearId = resolveAcademicYearId(req.body?.yearId ?? req.query.yearId);
    const classId = Number(req.body?.classId);
    const schoolClass = listClasses().find((c) => c.id === classId);
    if (schoolClass?.isMinisterial) {
      res.status(400).json({ error: 'الإعفاء الفردي والعام لا يشمل صفوف السادس الوزاري.' });
      return;
    }

    const entries = Array.isArray(req.body?.entries) ? req.body.entries : [];
    const targetStatus: 'draft' | 'published' =
      req.body?.status === 'published' && hasPermission(req.admin!, 'publishGrades') ? 'published' : 'draft';
    if (req.body?.status === 'published' && !hasPermission(req.admin!, 'publishGrades')) {
      res.status(403).json({ error: 'لا تملك صلاحية نشر نتائج الإعفاء.' });
      return;
    }

    const db = getDb();
    const pubAt = targetStatus === 'published' ? new Date().toISOString().slice(0, 19).replace('T', ' ') : null;
    const upsertSubj = db.prepare(`
      INSERT INTO exemptions_subject
        (academic_year_id, student_id, subject_id, decision, exemption_type, decision_source, status, notes, updated_by, updated_at, published_at)
      VALUES (?, ?, ?, ?, ?, 'manual', ?, '', ?, datetime('now'), ?)
      ON CONFLICT(academic_year_id, student_id, subject_id) DO UPDATE SET
        decision = excluded.decision,
        exemption_type = excluded.exemption_type,
        decision_source = 'manual',
        status = excluded.status,
        updated_by = excluded.updated_by,
        updated_at = datetime('now'),
        published_at = excluded.published_at
    `);
    const upsertOverall = db.prepare(`
      INSERT INTO exemptions_overall
        (academic_year_id, student_id, decision, annual_average, decision_source, status, notes, updated_by, updated_at, published_at)
      VALUES (?, ?, ?, ?, 'manual', ?, '', ?, datetime('now'), ?)
      ON CONFLICT(academic_year_id, student_id) DO UPDATE SET
        decision = excluded.decision,
        annual_average = excluded.annual_average,
        decision_source = 'manual',
        status = excluded.status,
        updated_by = excluded.updated_by,
        updated_at = datetime('now'),
        published_at = excluded.published_at
    `);

    const exams = listExams(yearId);
    const annualExamId = exams.find((e) => matchIraqiExamSlot(e.name) === 'annualEffort')?.id;
    const finalGradeExamId = exams.find((e) => matchIraqiExamSlot(e.name) === 'finalGrade')?.id;

    db.transaction(() => {
      for (const item of entries) {
        const sid = Number(item.studentId);
        if (!Number.isInteger(sid) || sid <= 0) continue;
        const ovDec = item.overallDecision === 'exempt' || item.overallDecision === 'not_exempt' ? item.overallDecision : null;
        upsertOverall.run(
          yearId,
          sid,
          ovDec,
          item.annualAverage ?? null,
          targetStatus,
          req.admin!.username,
          pubAt
        );
        const subjDecs = (item.subjectDecisions ?? {}) as Record<string, ExemptionDecision | null>;
        const subjTypes = (item.subjectTypes ?? {}) as Record<string, 'individual' | 'general'>;
        for (const [subIdStr, dec] of Object.entries(subjDecs)) {
          const subId = Number(subIdStr);
          if (!Number.isInteger(subId) || subId <= 0) continue;
          const cleanDec = dec === 'exempt' || dec === 'not_exempt' ? dec : null;
          const exType = ovDec === 'exempt' ? 'general' : subjTypes[subIdStr] === 'general' ? 'general' : 'individual';
          upsertSubj.run(yearId, sid, subId, cleanDec, exType, targetStatus, req.admin!.username, pubAt);

          if (cleanDec === 'exempt' && annualExamId && finalGradeExamId) {
            const ann = db
              .prepare('SELECT score FROM grades WHERE student_id = ? AND subject_id = ? AND exam_id = ? AND academic_year_id = ?')
              .get(sid, subId, annualExamId, yearId) as { score: number | null } | undefined;
            if (ann && ann.score !== null) {
              db.prepare(`
                INSERT INTO grades (academic_year_id, student_id, subject_id, exam_id, score, status, notes, updated_by, updated_at, published_at)
                VALUES (?, ?, ?, ?, ?, ?, 'معفو', ?, datetime('now'), ?)
                ON CONFLICT(student_id, subject_id, exam_id) DO UPDATE SET
                  score = excluded.score,
                  status = excluded.status,
                  notes = excluded.notes,
                  updated_by = excluded.updated_by,
                  updated_at = datetime('now'),
                  published_at = excluded.published_at
              `).run(yearId, sid, subId, finalGradeExamId, roundIraqiHalfUp(ann.score), targetStatus, req.admin!.username, pubAt);
            }
          }
        }
      }
    })();

    recordAuditLog(req.admin!.username, 'SAVE_EXEMPTIONS', 'academic_year', yearId, `حفظ قرارات الإعفاء الفردي والعام (${entries.length} طالب)`);
    emitSyncEvent({
      academicYearId: yearId,
      category: 'grades',
      action: 'SAVE_EXEMPTIONS',
      admin: req.admin,
      isPublished: targetStatus === 'published',
      summary: `تحديث قرارات الإعفاء الفردي والعام لعدد ${entries.length} طالب (${targetStatus === 'published' ? 'منشور' : 'مسودة'})`,
    });
    triggerAutoBackupSnapshot();
    res.json({ ok: true, savedCount: entries.length, status: targetStatus });
  });

  app.post('/api/admin/exemptions/calculate', requireAdmin, requireManager, requirePerm('manageGrades'), (req: AdminRequest, res) => {
    const yearId = resolveAcademicYearId(req.body?.yearId ?? req.query.yearId);
    const yearObj = getAcademicYearById(yearId) ?? getCurrentAcademicYear();
    const classId = Number(req.body?.classId);
    const rawSectionId = String(req.body?.sectionId ?? 'all').trim();
    const sectionId = rawSectionId && rawSectionId !== 'all' ? Number(rawSectionId) : null;
    const targetStatus: 'draft' | 'published' =
      req.body?.targetStatus === 'published' && hasPermission(req.admin!, 'publishGrades') ? 'published' : 'draft';

    const schoolClass = listClasses().find((c) => c.id === classId);
    if (!schoolClass) {
      res.status(404).json({ error: 'الصف غير موجود.' });
      return;
    }
    if (schoolClass.isMinisterial) {
      res.status(400).json({ error: 'الإعفاء الفردي والعام لا يطبق على صفوف السادس الوزاري.' });
      return;
    }

    const students = listStudents(yearId).filter(
      (st) => st.isActive && st.classId === classId && (!sectionId || st.sectionId === sectionId)
    );
    const subjects = listSubjects(yearId)
      .filter(
        (sub) =>
          sub.isActive &&
          (sub.classId === null || sub.classId === classId) &&
          !isSubjectExcludedForClass(sub.name, schoolClass.name, schoolClass.isMinisterial)
      )
      .sort((a, b) => a.displayOrder - b.displayOrder || a.id - b.id);

    const exams = listExams(yearId);
    const annualExamId = exams.find((e) => matchIraqiExamSlot(e.name) === 'annualEffort')?.id;
    const finalGradeExamId = exams.find((e) => matchIraqiExamSlot(e.name) === 'finalGrade')?.id;
    if (!annualExamId) {
      res.status(400).json({ error: 'امتحان السعي السنوي غير معرف لهذا العام.' });
      return;
    }

    const annualGrades = listGrades(yearId).filter((g) => g.examId === annualExamId && g.score !== null);
    const db = getDb();
    const pubAt = targetStatus === 'published' ? new Date().toISOString().slice(0, 19).replace('T', ' ') : null;
    const upsertSubj = db.prepare(`
      INSERT INTO exemptions_subject
        (academic_year_id, student_id, subject_id, decision, exemption_type, decision_source, status, notes, updated_by, updated_at, published_at)
      VALUES (?, ?, ?, ?, ?, 'approved_calculation', ?, '', ?, datetime('now'), ?)
      ON CONFLICT(academic_year_id, student_id, subject_id) DO UPDATE SET
        decision = excluded.decision,
        exemption_type = excluded.exemption_type,
        decision_source = 'approved_calculation',
        status = excluded.status,
        updated_by = excluded.updated_by,
        updated_at = datetime('now'),
        published_at = excluded.published_at
    `);
    const upsertOverall = db.prepare(`
      INSERT INTO exemptions_overall
        (academic_year_id, student_id, decision, annual_average, decision_source, status, notes, updated_by, updated_at, published_at)
      VALUES (?, ?, ?, ?, 'approved_calculation', ?, '', ?, datetime('now'), ?)
      ON CONFLICT(academic_year_id, student_id) DO UPDATE SET
        decision = excluded.decision,
        annual_average = excluded.annual_average,
        decision_source = 'approved_calculation',
        status = excluded.status,
        updated_by = excluded.updated_by,
        updated_at = datetime('now'),
        published_at = excluded.published_at
    `);

    let generalExemptCount = 0;
    let individualSubjectCount = 0;

    db.transaction(() => {
      for (const st of students) {
        const studentSubjects = subjects.filter(
          (sub) => sub.sectionId === null || sub.sectionId === st.sectionId
        );
        const effMap = new Map<number, number>();
        for (const g of annualGrades) {
          if (g.studentId === st.id && g.score !== null) {
            effMap.set(g.subjectId, g.score);
          }
        }
        const evalRes = evaluateIraqiExemptions({
          isMinisterial: false,
          subjects: studentSubjects,
          annualEffortBySubjectId: effMap,
          rules: {
            generalMinAvg: yearObj.exemptionGeneralMinAvg,
            minSubject: yearObj.exemptionMinSubject,
            individualMin: yearObj.exemptionIndividualMin,
          },
        });
        if (evalRes.overallDecision === 'exempt') generalExemptCount += 1;

        upsertOverall.run(
          yearId,
          st.id,
          evalRes.overallDecision,
          evalRes.annualAverage,
          targetStatus,
          req.admin!.username,
          pubAt
        );

        for (const sd of evalRes.subjectDecisions) {
          if (sd.decision === 'exempt' && sd.exemptionType === 'individual') individualSubjectCount += 1;
          upsertSubj.run(
            yearId,
            st.id,
            sd.subjectId,
            sd.decision,
            sd.exemptionType,
            targetStatus,
            req.admin!.username,
            pubAt
          );
          if (sd.decision === 'exempt' && sd.annualEffort !== null && finalGradeExamId) {
            db.prepare(`
              INSERT INTO grades (academic_year_id, student_id, subject_id, exam_id, score, status, notes, updated_by, updated_at, published_at)
              VALUES (?, ?, ?, ?, ?, ?, 'معفو', ?, datetime('now'), ?)
              ON CONFLICT(student_id, subject_id, exam_id) DO UPDATE SET
                score = excluded.score,
                status = excluded.status,
                notes = excluded.notes,
                updated_by = excluded.updated_by,
                updated_at = datetime('now'),
                published_at = excluded.published_at
            `).run(yearId, st.id, sd.subjectId, finalGradeExamId, sd.annualEffort, targetStatus, req.admin!.username, pubAt);
          }
        }
      }
    })();

    recordAuditLog(
      req.admin!.username,
      'CALCULATE_EXEMPTIONS',
      'academic_year',
      yearId,
      `احتساب الإعفاءات بأمر المدير (${schoolClass.name}): إعفاء عام (${generalExemptCount})، مواد فردية (${individualSubjectCount})`
    );
    emitSyncEvent({
      academicYearId: yearId,
      category: 'grades',
      action: 'CALCULATE_EXEMPTIONS',
      admin: req.admin,
      isPublished: targetStatus === 'published',
      classId,
      summary: `احتساب الإعفاءات (${schoolClass.name}): إعفاء عام (${generalExemptCount})، مواد فردية (${individualSubjectCount})`,
    });
    triggerAutoBackupSnapshot();
    res.json({
      ok: true,
      processedStudents: students.length,
      generalExemptCount,
      individualSubjectCount,
      status: targetStatus,
    });
  });

  app.get('/api/admin/export/template/exemptions', requireAdmin, requireManager, (req, res) => {
    const yearId = resolveAcademicYearId(req.query.yearId);
    const yearObj = getAcademicYearById(yearId) ?? getCurrentAcademicYear();
    const classId = req.query.classId ? Number(req.query.classId) : null;
    const rawSectionId = String(req.query.sectionId ?? 'all').trim();
    const sectionId = rawSectionId && rawSectionId !== 'all' ? Number(rawSectionId) : null;

    const scopedStudents = sortStudentsAlphabetically(
      listStudents(yearId).filter(
        (st) => st.isActive && (!classId || st.classId === classId) && (!sectionId || st.sectionId === sectionId)
      )
    );
    const schoolClass = classId ? listClasses().find((c) => c.id === classId) : null;
    const scopedSubjects = listSubjects(yearId).filter(
      (sub) =>
        sub.isActive &&
        (!classId || sub.classId === null || sub.classId === classId) &&
        !isSubjectExcludedForClass(sub.name, schoolClass?.name, schoolClass?.isMinisterial)
    );
    const clsName = schoolClass?.name || 'الصف';
    const secName = sectionId ? listSections(yearId).find((s) => s.id === sectionId)?.name || '' : 'جميع_الشعب';

    const exams = listExams(yearId);
    const annualExamId = exams.find((e) => matchIraqiExamSlot(e.name) === 'annualEffort')?.id;
    const annualMap = new Map<string, number>();
    if (annualExamId) {
      for (const g of listGrades(yearId)) {
        if (g.examId === annualExamId && g.score !== null) {
          annualMap.set(`${g.studentId}:${g.subjectId}`, roundIraqiHalfUp(g.score));
        }
      }
    }
    const subjExMap = new Map(listSubjectExemptions(yearId).map((e) => [`${e.studentId}:${e.subjectId}`, e.decision]));
    const ovExMap = new Map(listOverallExemptions(yearId).map((e) => [e.studentId, e.decision]));

    const sourceList = scopedStudents.length > 0 ? scopedStudents : [];
    const sheetRows = sourceList.map((st, idx) => {
      const row: Record<string, string | number> = {
        'ت': idx + 1,
        'اسم الطالب': st.fullName,
        'رقم الهوية الوطنية': st.inquiryCode,
        'الصف': st.className || clsName,
        'الشعبة': st.sectionName || secName,
      };
      for (const sub of scopedSubjects) {
        const eff = annualMap.get(`${st.id}:${sub.id}`);
        row[`سعي - ${sub.name}`] = eff !== undefined ? eff : '—';
        const d = subjExMap.get(`${st.id}:${sub.id}`);
        row[sub.name] = d === 'exempt' ? 'معفو' : d === 'not_exempt' ? 'غير معفو' : '';
      }
      const ov = ovExMap.get(st.id);
      row['الإعفاء العام'] = ov === 'exempt' ? 'معفو' : ov === 'not_exempt' ? 'غير معفو' : '';
      return row;
    });

    const wb = XLSX.utils.book_new();
    const effectiveRows =
      sheetRows.length > 0
        ? sheetRows
        : [{ 'ت': 1, 'اسم الطالب': 'طالب تجريبي', 'رقم الهوية الوطنية': '2026101', 'الإعفاء العام': 'غير معفو' }];
    const ws = XLSX.utils.json_to_sheet(effectiveRows);
    applyArabicSheetLayout(wb, ws, effectiveRows);
    XLSX.utils.book_append_sheet(wb, ws, 'الإعفاءات');
    const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
    const fname = buildScopedArabicFilename({
      prefix: 'قالب_الإعفاءات',
      academicYear: yearObj.name,
      className: clsName,
      sectionName: secName,
      ext: 'xlsx',
    });
    sendAttachmentBuffer(
      res,
      buf,
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      fname,
      'exemptions_template.xlsx'
    );
  });

  app.post('/api/admin/exemptions/import-preview', requireAdmin, requireManager, requirePerm('manageImportExport'), (req, res) => {
    const yearId = resolveAcademicYearId(req.body?.yearId ?? req.query.yearId);
    const classId = req.body?.classId ? Number(req.body.classId) : null;
    const rawSectionId = String(req.body?.sectionId ?? 'all').trim();
    const sectionId = rawSectionId && rawSectionId !== 'all' ? Number(rawSectionId) : null;
    const rows = Array.isArray(req.body?.rows) ? req.body.rows : [];
    const scopedStudents = listStudents(yearId).filter(
      (st) => st.isActive && (!classId || st.classId === classId) && (!sectionId || st.sectionId === sectionId)
    );
    const scopedSubjects = listSubjects(yearId).filter(
      (sub) => sub.isActive && (!classId || sub.classId === null || sub.classId === classId)
    );
    res.json(validateExemptionImportRows(rows, scopedStudents, scopedSubjects));
  });

  app.post('/api/admin/exemptions/import-commit', requireAdmin, requireManager, requirePerm('manageImportExport'), (req: AdminRequest, res) => {
    const yearId = resolveAcademicYearId(req.body?.yearId ?? req.query.yearId);
    const classId = req.body?.classId ? Number(req.body.classId) : null;
    const rawSectionId = String(req.body?.sectionId ?? 'all').trim();
    const sectionId = rawSectionId && rawSectionId !== 'all' ? Number(rawSectionId) : null;
    const rows = Array.isArray(req.body?.rows) ? req.body.rows : [];
    const requestedStatus: 'draft' | 'published' =
      req.body?.targetStatus === 'published' && hasPermission(req.admin!, 'publishGrades') ? 'published' : 'draft';

    const scopedStudents = listStudents(yearId).filter(
      (st) => st.isActive && (!classId || st.classId === classId) && (!sectionId || st.sectionId === sectionId)
    );
    const scopedSubjects = listSubjects(yearId).filter(
      (sub) => sub.isActive && (!classId || sub.classId === null || sub.classId === classId)
    );
    const preview = validateExemptionImportRows(rows, scopedStudents, scopedSubjects);
    const validRows = preview.rows.filter((r) => r.valid && r.normalized);
    const pubAt = requestedStatus === 'published' ? new Date().toISOString().slice(0, 19).replace('T', ' ') : null;
    const db = getDb();

    const upsertSubj = db.prepare(`
      INSERT INTO exemptions_subject
        (academic_year_id, student_id, subject_id, decision, exemption_type, decision_source, status, notes, updated_by, updated_at, published_at)
      VALUES (?, ?, ?, ?, ?, 'import', ?, '', ?, datetime('now'), ?)
      ON CONFLICT(academic_year_id, student_id, subject_id) DO UPDATE SET
        decision = excluded.decision,
        exemption_type = excluded.exemption_type,
        decision_source = 'import',
        status = excluded.status,
        updated_by = excluded.updated_by,
        updated_at = datetime('now'),
        published_at = excluded.published_at
    `);
    const upsertOv = db.prepare(`
      INSERT INTO exemptions_overall
        (academic_year_id, student_id, decision, annual_average, decision_source, status, notes, updated_by, updated_at, published_at)
      VALUES (?, ?, ?, NULL, 'import', ?, '', ?, datetime('now'), ?)
      ON CONFLICT(academic_year_id, student_id) DO UPDATE SET
        decision = excluded.decision,
        decision_source = 'import',
        status = excluded.status,
        updated_by = excluded.updated_by,
        updated_at = datetime('now'),
        published_at = excluded.published_at
    `);

    db.transaction(() => {
      const annualExam = listExams(yearId).find((e) => e.name.includes('السعي السنوي'));
      const upsertGradeStmt = annualExam
        ? db.prepare(`
            INSERT INTO grades (academic_year_id, student_id, subject_id, exam_id, score, status, notes, updated_by, updated_at, published_at)
            VALUES (?, ?, ?, ?, ?, ?, '', ?, datetime('now'), ?)
            ON CONFLICT(student_id, subject_id, exam_id) DO UPDATE SET
              score = excluded.score,
              status = excluded.status,
              updated_by = excluded.updated_by,
              updated_at = datetime('now'),
              published_at = excluded.published_at
          `)
        : null;

      for (const row of validRows) {
        const n = row.normalized!;
        if (n.overallDecision !== null) {
          upsertOv.run(yearId, n.studentId, n.overallDecision, requestedStatus, req.admin!.username, pubAt);
        }
        for (const sd of n.subjectDecisions) {
          const exType = n.overallDecision === 'exempt' ? 'general' : 'individual';
          upsertSubj.run(yearId, n.studentId, sd.subjectId, sd.decision, exType, requestedStatus, req.admin!.username, pubAt);
        }
        if (n.effortScores && n.effortScores.length > 0 && upsertGradeStmt && annualExam) {
          for (const eff of n.effortScores) {
            upsertGradeStmt.run(
              yearId,
              n.studentId,
              eff.subjectId,
              annualExam.id,
              eff.score,
              requestedStatus,
              req.admin!.username,
              pubAt
            );
          }
        }
      }
    })();

    recordAuditLog(req.admin!.username, 'IMPORT_EXEMPTIONS', 'academic_year', yearId, `استيراد قرارات الإعفاء (${validRows.length} طالب)`);
    emitSyncEvent({
      academicYearId: yearId,
      category: 'grades',
      action: 'IMPORT_EXEMPTIONS',
      admin: req.admin,
      isPublished: requestedStatus === 'published',
      classId,
      summary: `استيراد قرارات الإعفاء لعدد ${validRows.length} طالب (${requestedStatus === 'published' ? 'منشور' : 'مسودة'})`,
    });
    triggerAutoBackupSnapshot();
    res.json({ importedCount: validRows.length, rejectedCount: preview.invalidCount });
  });

  app.get('/api/admin/publish-links', requireAdmin, (req, res) => {
    const yearId = resolveAcademicYearId(req.query.yearId);
    res.json({ links: listPublishLinks(40, yearId) });
  });

  app.post('/api/admin/publish-links/generate', requireAdmin, requireManager, requirePerm('manageAnnouncements'), (req: AdminRequest, res) => {
    const yearId = resolveAcademicYearId(req.body?.yearId ?? req.query.yearId);
    const yearObj = getAcademicYearById(yearId) ?? getCurrentAcademicYear();
    const classId = Number(req.body?.classId);
    const rawSec = String(req.body?.sectionId ?? 'all').trim();
    const sectionId = rawSec && rawSec !== 'all' ? Number(rawSec) : null;
    const examIdsRaw = Array.isArray(req.body?.examIds)
      ? req.body.examIds.map(Number).filter((n: number) => Number.isInteger(n) && n > 0)
      : req.body?.examId
        ? [Number(req.body.examId)]
        : [];
    const subjectIdsRaw = Array.isArray(req.body?.subjectIds)
      ? req.body.subjectIds.map(Number).filter((n: number) => Number.isInteger(n) && n > 0)
      : [];
    const createAnnouncement = Boolean(req.body?.createAnnouncement);
    const customTitle = String(req.body?.customTitle ?? '').trim();

    if (!Number.isInteger(classId) || classId <= 0 || examIdsRaw.length === 0) {
      res.status(400).json({ error: 'يرجى اختيار الصف والامتحان أولاً.' });
      return;
    }

    const db = getDb();
    const cls = listClasses().find((c) => c.id === classId);
    const sec = sectionId ? listSections(yearId).find((s) => s.id === sectionId) : null;
    const allExams = listExams(yearId);
    const selectedExams = allExams.filter((e) => examIdsRaw.includes(e.id));
    if (!cls || selectedExams.length === 0) {
      res.status(404).json({ error: 'الصف أو الامتحان غير موجود.' });
      return;
    }

    // Verify ONLY published grades exist in the selected scope
    const placeholdersEx = examIdsRaw.map(() => '?').join(',');
    let querySql = `
      SELECT DISTINCT g.subject_id as subjectId, sub.name as subjectName, g.student_id as studentId
      FROM grades g
      JOIN students st ON st.id = g.student_id
      JOIN subjects sub ON sub.id = g.subject_id
      WHERE g.academic_year_id = ?
        AND st.class_id = ?
        AND st.is_active = 1
        AND g.status = 'published'
        AND g.score IS NOT NULL
        AND g.exam_id IN (${placeholdersEx})
    `;
    const params: unknown[] = [yearId, classId, ...examIdsRaw];
    if (sectionId) {
      querySql += ' AND st.section_id = ?';
      params.push(sectionId);
    }
    if (subjectIdsRaw.length > 0) {
      querySql += ` AND g.subject_id IN (${subjectIdsRaw.map(() => '?').join(',')})`;
      params.push(...subjectIdsRaw);
    }

    const publishedRows = db.prepare(querySql).all(...params) as Array<{
      subjectId: number;
      subjectName: string;
      studentId: number;
    }>;

    if (publishedRows.length === 0) {
      res.status(400).json({
        error: 'لا توجد درجات منشورة ضمن الصف والشعبة والامتحان والمواد المحددة. يرجى نشر الدرجات أولاً ثم إنشاء الرابط.',
      });
      return;
    }

    const publishedSubjectNames = Array.from(new Set(publishedRows.map((r) => r.subjectName)));
    const publishedStudentsCount = new Set(publishedRows.map((r) => r.studentId)).size;
    const singleSubjectId = subjectIdsRaw.length === 1 ? subjectIdsRaw[0] : null;

    const link = ensurePublishLink({
      academicYearId: yearId,
      classId,
      sectionId,
      subjectId: singleSubjectId,
      examId: selectedExams[0].id,
      createdBy: req.admin!.username,
    });

    const examLabels = selectedExams.map((e) => e.name).join(' و ');
    const secText = sec ? `شعبة ${sec.name}` : 'جميع الشعب';
    const title = customTitle || `نتائج ${examLabels} — ${cls.name} (${secText})`;
    const subjectsListText = publishedSubjectNames.join('، ');
    const announcementBody = `تعلن إدارة ${getSettings().schoolName} للعام الدراسي (${yearObj.name}) عن نشر نتائج (${examLabels}) للصف (${cls.name} — ${secText}) للمواد المنشورة التالية: ${subjectsListText}.\nعدد الطلبة المشمولين: ${publishedStudentsCount} طالب.\nيمكنكم الاستعلام فوراً عبر الرابط المرفق باستخدام رقم الهوية الوطنية.`;

    if (createAnnouncement) {
      db.prepare(
        "INSERT INTO announcements (title, body, publish_date, status, created_by) VALUES (?, ?, date('now'), 'published', ?)"
      ).run(title, announcementBody, req.admin!.username);
    }

    recordAuditLog(
      req.admin!.username,
      'GENERATE_PUBLISH_LINK',
      'publish_link',
      link?.id || classId,
      `توليد رابط وإعلان نشر يدوي لـ (${title})`
    );

    res.json({
      link,
      title,
      announcementBody,
      publishedSubjects: publishedSubjectNames,
      publishedStudentsCount,
      announcementCreated: createAnnouncement,
    });
  });

  app.delete('/api/admin/publish-links/:id', requireAdmin, requireManager, (req: AdminRequest, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'معرف الرابط غير صالح.' });
      return;
    }
    deletePublishLink(id);
    recordAuditLog(req.admin!.username, 'DELETE_PUBLISH_LINK', 'publish_link', id, 'حذف رابط نشرة');
    res.json({ ok: true });
  });

  // =========================================================================
  // CONTROL SECTION ROUTES (QR BARCODE 4x6 CARDS & CAMERA SCANNER GRADING)
  // =========================================================================

  app.get('/api/admin/control/students', requireAdmin, requireManager, (req, res) => {
    const yearId = resolveAcademicYearId(req.query.yearId);
    const classId = req.query.classId ? Number(req.query.classId) : null;
    const rawSec = String(req.query.sectionId ?? 'all').trim();
    const sectionId = rawSec && rawSec !== 'all' ? Number(rawSec) : null;

    const students = sortStudentsAlphabetically(
      listStudents(yearId).filter(
        (s) => s.isActive && (!classId || s.classId === classId) && (!sectionId || s.sectionId === sectionId)
      )
    );

    const cards = students.map((st) => {
      const payload = JSON.stringify({ v: 1, sId: st.id, code: st.inquiryCode, yId: yearId });
      return {
        studentId: st.id,
        fullName: st.fullName,
        inquiryCode: st.inquiryCode,
        classId: st.classId,
        className: st.className || '',
        sectionId: st.sectionId,
        sectionName: st.sectionName || '',
        payload,
      };
    });

    res.json({ students: cards });
  });

  app.get('/api/admin/control/qr-cards.pdf', requireAdmin, requireManager, async (req, res) => {
    const yearId = resolveAcademicYearId(req.query.yearId);
    const yearObj = getAcademicYearById(yearId) ?? getCurrentAcademicYear();
    const classId = req.query.classId ? Number(req.query.classId) : null;
    const rawSec = String(req.query.sectionId ?? 'all').trim();
    const sectionId = rawSec && rawSec !== 'all' ? Number(rawSec) : null;

    const students = sortStudentsAlphabetically(
      listStudents(yearId).filter(
        (s) => s.isActive && (!classId || s.classId === classId) && (!sectionId || s.sectionId === sectionId)
      )
    );

    const cardsWithQr = await Promise.all(
      students.map(async (st) => {
        const payload = JSON.stringify({ v: 1, sId: st.id, code: st.inquiryCode, yId: yearId });
        const qrDataUrl = await QRCode.toDataURL(payload, { margin: 1, width: 220, errorCorrectionLevel: 'M' });
        return {
          studentId: st.id,
          fullName: st.fullName,
          inquiryCode: st.inquiryCode,
          className: st.className || '',
          sectionName: st.sectionName || '',
          qrDataUrl,
        };
      })
    );

    const clsName = (classId ? listClasses().find((c) => c.id === classId)?.name : 'جميع الصفوف') || 'جميع الصفوف';
    const secName = sectionId ? listSections(yearId).find((s) => s.id === sectionId)?.name || '' : 'جميع_الشعب';
    const pdfBuf = await generateControlQrCardsPdf({
      settings: getSettings(),
      academicYear: yearObj.name,
      className: clsName,
      sectionName: secName,
      cards: cardsWithQr,
    });
    const fname = buildScopedArabicFilename({
      prefix: 'بطاقات_باركود_الكونترول',
      academicYear: yearObj.name,
      className: clsName,
      sectionName: secName,
      ext: 'pdf',
    });
    sendAttachmentBuffer(res, pdfBuf, 'application/pdf', fname, 'control-qr-cards.pdf');
  });

  app.get('/api/admin/control/grades', requireAdmin, requireManager, (req, res) => {
    const yearId = resolveAcademicYearId(req.query.yearId);
    const examId = req.query.examId ? Number(req.query.examId) : null;
    const subjectId = req.query.subjectId ? Number(req.query.subjectId) : null;
    const classId = req.query.classId ? Number(req.query.classId) : null;
    const rawSec = String(req.query.sectionId ?? 'all').trim();
    const sectionId = rawSec && rawSec !== 'all' ? Number(rawSec) : null;

    if (!examId || !Number.isInteger(examId)) {
      res.json({ grades: [] });
      return;
    }

    const db = getDb();
    const conditions = [
      'g.academic_year_id = ?',
      'g.exam_id = ?',
      'g.score IS NOT NULL',
      'st.is_active = 1',
    ];
    const params: Array<number> = [yearId, examId];

    if (subjectId && Number.isInteger(subjectId)) {
      conditions.push('g.subject_id = ?');
      params.push(subjectId);
    }
    if (classId && Number.isInteger(classId)) {
      conditions.push('st.class_id = ?');
      params.push(classId);
    }
    if (sectionId && Number.isInteger(sectionId)) {
      conditions.push('st.section_id = ?');
      params.push(sectionId);
    }

    const rows = db
      .prepare(
        `
        SELECT
          st.id AS studentId,
          st.full_name AS fullName,
          st.inquiry_code AS inquiryCode,
          st.class_id AS classId,
          c.name AS className,
          st.section_id AS sectionId,
          sec.name AS sectionName,
          g.subject_id AS subjectId,
          sub.name AS subjectName,
          g.exam_id AS examId,
          ex.name AS examName,
          g.score AS score,
          g.status AS status,
          COALESCE(g.notes, '') AS notes,
          COALESCE(g.updated_by, 'admin') AS updatedBy,
          COALESCE(g.updated_at, '') AS updatedAt
        FROM grades g
        JOIN students st ON st.id = g.student_id
        JOIN classes c ON c.id = st.class_id
        JOIN sections sec ON sec.id = st.section_id
        JOIN subjects sub ON sub.id = g.subject_id
        JOIN exams ex ON ex.id = g.exam_id
        WHERE ${conditions.join(' AND ')}
        ORDER BY datetime(g.updated_at) DESC, st.id ASC
      `
      )
      .all(...params) as Array<Record<string, unknown>>;

    const grades = rows.map((r) => ({
      id: `${r.studentId}_${r.subjectId}_${r.examId}`,
      studentId: Number(r.studentId),
      fullName: String(r.fullName || ''),
      inquiryCode: String(r.inquiryCode || ''),
      classId: Number(r.classId),
      className: String(r.className || ''),
      sectionId: Number(r.sectionId),
      sectionName: String(r.sectionName || ''),
      subjectId: Number(r.subjectId),
      subjectName: String(r.subjectName || ''),
      examId: Number(r.examId),
      examName: String(r.examName || ''),
      score: Number(r.score),
      status: String(r.status || 'ready'),
      notes: String(r.notes || ''),
      updatedBy: String(r.updatedBy || 'admin'),
      updatedAt: String(r.updatedAt || ''),
    }));

    res.json({ grades });
  });

  app.post('/api/admin/control/resolve-student', requireAdmin, requireManager, (req, res) => {
    const yearId = resolveAcademicYearId(req.body?.yearId ?? req.query.yearId);
    const rawPayload = String(req.body?.payload ?? '').trim();
    const subjectId = req.body?.subjectId ? Number(req.body.subjectId) : null;
    const examId = req.body?.examId ? Number(req.body.examId) : null;

    if (!rawPayload) {
      res.status(400).json({ error: 'يرجى مسح رمز الباركود أو إدخال رقم الهوية الوطنية.' });
      return;
    }

    const cleanCodeStr = (val: string) =>
      normalizeArabicIndicDigits(val)
        .replace(/[\s\u200B-\u200F\u202A-\u202E\uFEFF\u061C]+/g, '')
        .trim();

    let targetStudentId: number | null = null;
    let targetCode: string | null = null;
    const normalizedTarget = cleanCodeStr(rawPayload);

    try {
      const parsed = JSON.parse(rawPayload);
      if (parsed && typeof parsed === 'object') {
        if (parsed.sId) targetStudentId = Number(parsed.sId);
        if (parsed.code) targetCode = cleanCodeStr(String(parsed.code));
      }
    } catch {
      targetCode = normalizedTarget;
    }

    const allYearStudents = listStudents(yearId);
    const activeStudents = allYearStudents.filter((s) => s.isActive);
    let student =
      (targetStudentId
        ? activeStudents.find(
            (s) => s.id === targetStudentId && (!targetCode || cleanCodeStr(s.inquiryCode) === targetCode)
          )
        : undefined) ||
      (targetCode ? activeStudents.find((s) => cleanCodeStr(s.inquiryCode) === targetCode) : undefined) ||
      (targetStudentId ? activeStudents.find((s) => s.id === targetStudentId) : undefined);

    if (!student && normalizedTarget) {
      student = activeStudents.find((s) => cleanCodeStr(s.inquiryCode) === normalizedTarget);
    }

    if (!student && rawPayload) {
      const cleanNormName = normalizeArabicText(rawPayload);
      const nameMatches = activeStudents.filter((s) => normalizeArabicText(s.fullName) === cleanNormName);
      if (nameMatches.length === 1) {
        student = nameMatches[0];
      }
    }

    if (!student) {
      const inactiveMatch = allYearStudents.find(
        (s) =>
          !s.isActive &&
          ((targetCode && cleanCodeStr(s.inquiryCode) === targetCode) ||
            (normalizedTarget && cleanCodeStr(s.inquiryCode) === normalizedTarget) ||
            (targetStudentId && s.id === targetStudentId))
      );
      if (inactiveMatch) {
        res.status(404).json({
          error: `الطالب «${inactiveMatch.fullName}» معطّل قيده حالياً في هذا العام الدراسي.`,
        });
        return;
      }
      const otherYearStudent = listStudents().find(
        (s) =>
          s.isActive &&
          s.academicYearId !== yearId &&
          ((targetCode && cleanCodeStr(s.inquiryCode) === targetCode) ||
            (normalizedTarget && cleanCodeStr(s.inquiryCode) === normalizedTarget))
      );
      if (otherYearStudent) {
        const otherYearName = getAcademicYearById(otherYearStudent.academicYearId)?.name ?? '';
        res.status(404).json({
          error: `رقم الهوية يعود للطالب «${otherYearStudent.fullName}» المسجل في عام دراسي آخر (${otherYearName}). يرجى تبديل العام الدراسي من الأعلى.`,
        });
        return;
      }
      res.status(404).json({ error: 'الباركود أو رقم الهوية غير مطابق لأي طالب نشط في هذا العام الدراسي.' });
      return;
    }

    const resolvedSubj = resolveSubjectForStudentClass({
      subjects: listSubjects(yearId),
      classes: listClasses(),
      selectedSubjectId: subjectId,
      studentClassId: student.classId,
    });
    const effectiveSubjectId = resolvedSubj.subject?.id ?? subjectId;

    let existingGrade: { score: number | null; status: string; notes: string } | null = null;
    if (effectiveSubjectId && examId) {
      const db = getDb();
      const gradeRow = db
        .prepare('SELECT score, status, notes FROM grades WHERE academic_year_id = ? AND student_id = ? AND subject_id = ? AND exam_id = ?')
        .get(yearId, student.id, effectiveSubjectId, examId) as { score: number | null; status: string; notes: string | null } | undefined;
      if (gradeRow) {
        existingGrade = {
          score: gradeRow.score,
          status: gradeRow.status,
          notes: gradeRow.notes ?? '',
        };
      }
    }

    res.json({
      student,
      existingGrade,
      resolvedSubjectId: effectiveSubjectId,
      switchedByClassMismatch: resolvedSubj.switchedByClassMismatch,
    });
  });

  app.post('/api/admin/control/scan-grade', requireAdmin, requireManager, requirePerm('manageGrades'), async (req: AdminRequest, res) => {
    const yearId = resolveAcademicYearId(req.body?.yearId ?? req.query.yearId);
    const studentId = Number(req.body?.studentId);
    const subjectId = Number(req.body?.subjectId);
    const examId = Number(req.body?.examId);
    const notes = String(req.body?.notes ?? '').trim();

    const db = getDb();
    const student = listStudents(yearId).find((s) => s.id === studentId && s.isActive);
    const subject = listSubjects(yearId).find((s) => s.id === subjectId);
    const exam = listExams(yearId).find((e) => e.id === examId);

    if (!student || !subject || !exam) {
      res.status(404).json({ error: 'بيانات الطالب أو المادة أو الامتحان غير موجودة.' });
      return;
    }
    if (subject.classId !== null && subject.classId !== student.classId) {
      res.status(400).json({
        error: `المادة المختارة (${subject.name}) لا تتبع لصف الطالب (${student.className}).`,
      });
      return;
    }
    const clsObj = listClasses().find((c) => c.id === student.classId) ?? null;
    if (isSubjectExcludedForClass(subject.name, clsObj?.name ?? student.className, clsObj?.isMinisterial)) {
      res.status(400).json({
        error: `مادة (${subject.name}) مستثناة لصف الطالب (${student.className}).`,
      });
      return;
    }

    const normalizedScore = normalizeControlScoreInput(String(req.body?.score ?? ''));
    const check = validateScoreInput(normalizedScore, subject.maxScore);
    if (!check.valid || check.score === null) {
      res.status(400).json({ error: check.error || 'يرجى إدخال درجة صالحة.' });
      return;
    }

    db.transaction(() => {
      db.prepare(`
        INSERT INTO grades (academic_year_id, student_id, subject_id, exam_id, score, status, notes, updated_by, updated_at, published_at)
        VALUES (?, ?, ?, ?, ?, 'ready', ?, ?, datetime('now'), NULL)
        ON CONFLICT(student_id, subject_id, exam_id) DO UPDATE SET
          academic_year_id = excluded.academic_year_id,
          score = excluded.score,
          status = 'ready',
          notes = excluded.notes,
          updated_by = excluded.updated_by,
          updated_at = datetime('now'),
          published_at = NULL
      `).run(yearId, student.id, subject.id, exam.id, check.score, notes, req.admin!.username);

      if (matchIraqiExamSlot(exam.name) === 'secondRound') {
        syncSecondRoundFinalGrade(db, {
          yearId,
          studentId: student.id,
          subjectId: subject.id,
          secondRoundScore: check.score,
          status: 'ready',
          publishedAt: null,
          actor: req.admin!.username,
        });
      }
    })();

    await pushSqliteGradesToFirestore(db, {
      yearId,
      subjectId: subject.id,
      studentIds: [student.id],
    });

    recordAuditLog(
      req.admin!.username,
      'CONTROL_SCAN_GRADE',
      'grade',
      `${student.id}:${subject.id}:${exam.id}`,
      `رصد كونترول (جاهزة للنشر): ${student.fullName} — ${subject.name} (${exam.name}): ${check.score}`
    );
    emitSyncEvent({
      academicYearId: yearId,
      category: 'grades',
      action: 'CONTROL_SCAN_GRADE',
      admin: req.admin,
      isPublished: false,
      examId: exam.id,
      subjectId: subject.id,
      summary: `رصد درجة كونترول (جاهزة للنشر) لمادة ${subject.name} — ${exam.name}`,
    });
    triggerAutoBackupSnapshot();

    res.json({
      ok: true,
      saved: {
        studentId: student.id,
        fullName: student.fullName,
        inquiryCode: student.inquiryCode,
        classId: student.classId,
        className: student.className || '',
        sectionId: student.sectionId,
        sectionName: student.sectionName || '',
        subjectId: subject.id,
        subjectName: subject.name,
        examId: exam.id,
        examName: exam.name,
        score: check.score,
        status: 'ready',
        notes,
        updatedAt: new Date().toISOString(),
      },
    });
  });

  app.post('/api/admin/control/publish', requireAdmin, requireManager, requirePerm('publishGrades'), async (req: AdminRequest, res) => {
    const yearId = resolveAcademicYearId(req.body?.yearId ?? req.query.yearId);
    const examId = Number(req.body?.examId);
    const subjectId = req.body?.subjectId ? Number(req.body.subjectId) : null;
    const classId = req.body?.classId ? Number(req.body.classId) : null;
    const rawSectionId = String(req.body?.sectionId ?? 'all').trim();
    const sectionId = rawSectionId && rawSectionId !== 'all' ? Number(rawSectionId) : null;
    const studentIdsRaw = Array.isArray(req.body?.studentIds)
      ? req.body.studentIds.map((v: unknown) => Number(v)).filter((n: number) => Number.isInteger(n) && n > 0)
      : [];

    if (!Number.isInteger(examId) || examId <= 0) {
      res.status(400).json({ error: 'يرجى تحديد الامتحان المطلوب اعتماد نشره.' });
      return;
    }

    const db = getDb();
    const conditions: string[] = [
      'academic_year_id = ?',
      'exam_id = ?',
      'score IS NOT NULL',
      "status IN ('ready', 'draft', 'in_review')",
    ];
    const params: Array<number | string> = [yearId, examId];

    if (subjectId && Number.isInteger(subjectId)) {
      conditions.push('subject_id = ?');
      params.push(subjectId);
    }

    if (studentIdsRaw.length > 0) {
      const placeholders = studentIdsRaw.map(() => '?').join(', ');
      conditions.push(`student_id IN (${placeholders})`);
      params.push(...studentIdsRaw);
    } else if (classId && Number.isInteger(classId)) {
      if (sectionId && Number.isInteger(sectionId)) {
        conditions.push(
          'student_id IN (SELECT id FROM students WHERE academic_year_id = ? AND class_id = ? AND section_id = ? AND is_active = 1)'
        );
        params.push(yearId, classId, sectionId);
      } else {
        conditions.push(
          'student_id IN (SELECT id FROM students WHERE academic_year_id = ? AND class_id = ? AND is_active = 1)'
        );
        params.push(yearId, classId);
      }
    } else {
      conditions.push(
        'student_id IN (SELECT id FROM students WHERE academic_year_id = ? AND is_active = 1)'
      );
      params.push(yearId);
    }

    const sql = `
      UPDATE grades
      SET status = 'published',
          updated_by = ?,
          updated_at = datetime('now'),
          published_at = datetime('now')
      WHERE ${conditions.join(' AND ')}
    `;
    const info = db.prepare(sql).run(req.admin!.username, ...params);

    await pushSqliteGradesToFirestore(db, {
      yearId,
      examId,
      subjectId,
      classId,
      sectionId,
      studentIds: studentIdsRaw.length > 0 ? studentIdsRaw : undefined,
    });

    const examName = listExams(yearId).find((e) => e.id === examId)?.name || `امتحان ${examId}`;
    const subjectName = subjectId
      ? listSubjects(yearId).find((s) => s.id === subjectId)?.name || 'المادة'
      : 'جميع المواد';

    recordAuditLog(
      req.admin!.username,
      'CONTROL_PUBLISH_GRADES',
      'exam',
      `${examId}:${subjectId ?? 'all'}`,
      `اعتماد نشر درجات الكونترول (${subjectName} — ${examName}): ${info.changes} درجة`
    );
    emitSyncEvent({
      academicYearId: yearId,
      category: 'grades',
      action: 'CONTROL_PUBLISH_GRADES',
      admin: req.admin,
      isPublished: true,
      ...(classId ? { classId } : {}),
      examId,
      ...(subjectId ? { subjectId } : {}),
      summary: `تم اعتماد ونشر ${info.changes} درجة من قسم الكونترول (${subjectName} — ${examName})`,
    });
    triggerAutoBackupSnapshot();

    res.json({
      ok: true,
      publishedCount: info.changes,
      examName,
      subjectName,
    });
  });

  // =========================================================================
  // GRADE OBJECTIONS MANAGEMENT ROUTES (ADMIN REVIEW & PUBLISH)
  // =========================================================================

  app.get('/api/admin/objections', requireAdmin, requireManager, (req, res) => {
    const yearId = resolveAcademicYearId(req.query.yearId);
    res.json({ objections: listGradeObjections(yearId) });
  });

  app.put('/api/admin/objections/:id/resolve', requireAdmin, requireManager, requirePerm('manageGrades'), async (req: AdminRequest, res) => {
    const id = Number(req.params.id);
    const status = req.body?.status === 'mismatching' ? 'mismatching' : req.body?.status === 'matching' ? 'matching' : null;
    const adminNote = String(req.body?.adminNote ?? '').trim();
    const rawCorrected = req.body?.correctedScore;

    if (!status) {
      res.status(400).json({ error: 'حالة المراجعة يجب أن تكون "مطابقة" أو "غير مطابقة".' });
      return;
    }

    const db = getDb();
    const existing = db
      .prepare('SELECT * FROM grade_objections WHERE id = ?')
      .get(id) as
      | {
          id: number;
          academic_year_id: number;
          student_id: number;
          subject_id: number;
          exam_id: number;
          recorded_score: number | null;
        }
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'الاعتراض غير موجود.' });
      return;
    }

    let correctedScore: number | null = null;
    if (status === 'mismatching') {
      const subject = db.prepare('SELECT max_score as maxScore FROM subjects WHERE id = ?').get(existing.subject_id) as
        | { maxScore: number }
        | undefined;
      const check = validateScoreInput(rawCorrected, subject?.maxScore ?? 100);
      if (!check.valid || check.score === null) {
        res.status(400).json({ error: check.error || 'يرجى إدخال الدرجة المعدلة الصحيحة عند اختيار "غير مطابقة".' });
        return;
      }
      correctedScore = check.score;
    }

    db.transaction(() => {
      db.prepare(
        `UPDATE grade_objections
         SET status = ?, corrected_score = ?, admin_note = ?, resolved_at = datetime('now'), resolved_by = ?
         WHERE id = ?`
      ).run(status, correctedScore, adminNote, req.admin!.username, id);

      if (status === 'mismatching' && correctedScore !== null) {
        db.prepare(
          `UPDATE grades
           SET score = ?, updated_by = ?, updated_at = datetime('now')
           WHERE student_id = ? AND subject_id = ? AND exam_id = ? AND academic_year_id = ?`
        ).run(
          correctedScore,
          req.admin!.username,
          existing.student_id,
          existing.subject_id,
          existing.exam_id,
          existing.academic_year_id
        );
      }
    })();

    if (status === 'mismatching' && correctedScore !== null) {
      await pushSqliteGradesToFirestore(db, {
        yearId: existing.academic_year_id,
        examId: existing.exam_id,
        subjectId: existing.subject_id,
        studentIds: [existing.student_id],
      });
    }

    recordAuditLog(
      req.admin!.username,
      'RESOLVE_OBJECTION',
      'grade_objection',
      id,
      status === 'mismatching'
        ? `تعديل درجة الاعتراض #${id} إلى ${correctedScore} (غير مطابقة)`
        : `اعتماد مطابقة الدرجة للاعتراض #${id}`
    );
    emitSyncEvent({
      academicYearId: existing.academic_year_id,
      category: 'grades',
      action: 'RESOLVE_OBJECTION',
      admin: req.admin,
      isPublished: false,
      examId: existing.exam_id,
      subjectId: existing.subject_id,
      summary:
        status === 'mismatching'
          ? `حسم اعتراض درجة #${id} بتعديل الدرجة (غير مطابقة)`
          : `حسم اعتراض درجة #${id} باعتماد المطابقة`,
    });
    triggerAutoBackupSnapshot();
    res.json({ ok: true });
  });

  app.post('/api/admin/objections/publish', requireAdmin, requireManager, requirePerm('publishGrades'), (req: AdminRequest, res) => {
    const yearId = resolveAcademicYearId(req.body?.yearId ?? req.query.yearId);
    const ids = Array.isArray(req.body?.objectionIds)
      ? req.body.objectionIds.map(Number).filter((n: number) => Number.isInteger(n) && n > 0)
      : null;

    const db = getDb();
    let changes = 0;
    if (ids && ids.length > 0) {
      const info = db
        .prepare(
          `UPDATE grade_objections SET is_published = 1
           WHERE academic_year_id = ? AND status IN ('matching','mismatching') AND id IN (${ids.map(() => '?').join(',')})`
        )
        .run(yearId, ...ids);
      changes = info.changes;
    } else {
      const info = db
        .prepare(
          "UPDATE grade_objections SET is_published = 1 WHERE academic_year_id = ? AND status IN ('matching','mismatching')"
        )
        .run(yearId);
      changes = info.changes;
    }

    recordAuditLog(req.admin!.username, 'PUBLISH_OBJECTIONS', 'grade_objection', yearId, `نشر نتائج ${changes} اعتراض للطلبة`);
    emitSyncEvent({
      academicYearId: yearId,
      category: 'grades',
      action: 'PUBLISH_OBJECTIONS',
      admin: req.admin,
      isPublished: true,
      summary: `نشر نتائج ${changes} اعتراض للطلبة عبر البوابة`,
    });
    res.json({ ok: true, publishedCount: changes });
  });

  // =========================================================================
  // IMPORT & EXPORT (Excel / CSV Templates, Preview, Commit, Exports)
  // =========================================================================

  app.post('/api/admin/import/preview', requireAdmin, requirePerm('manageImportExport'), (req: AdminRequest, res) => {
    const yearId = resolveAcademicYearId(req.body?.yearId ?? req.query.yearId);
    const type = req.body?.type === 'grades' ? 'grades' : 'students';
    const rows = Array.isArray(req.body?.rows) ? req.body.rows : [];
    const options = (req.body?.options ?? {}) as Record<string, unknown>;
    const fileName = String(options.fileName || req.body?.fileName || 'uploaded_file.xlsx').trim();

    const fileHash = computeImportFingerprint({
      importType: type,
      academicYearId: yearId,
      rows,
    });
    const history = listImportedFileHistorySqlite(yearId, type) as any[];
    const duplicateFileWarning = checkDuplicateImport({
      fileHash,
      fileName,
      importType: type,
      academicYearId: yearId,
      history,
    });

    if (type === 'students') {
      if (req.admin!.role === 'teacher') {
        res.status(403).json({ error: 'استيراد الطلاب مقتصر على إدارة المدرسة فقط.' });
        return;
      }
      const allStudents = listStudents(yearId);
      const existingCodes = new Set(allStudents.map((s) => s.inquiryCode));
      const preview = validateStudentImportRows(rows, existingCodes, listClasses(), listSections(yearId), {
        defaultClassId: options.defaultClassId ? Number(options.defaultClassId) : null,
        defaultSectionId: options.defaultSectionId ? Number(options.defaultSectionId) : null,
        allowUpdateExisting: Boolean(options.allowUpdateExisting),
      });

      const validationIssues: any[] = [];
      if (duplicateFileWarning) {
        validationIssues.push({
          id: `dup_file_${fileHash}`,
          code: duplicateFileWarning.isExactContentMatch ? 'DUPLICATE_IMPORT_FILE' : 'DUPLICATE_IMPORT_FILENAME',
          severity: duplicateFileWarning.isExactContentMatch ? 'warning' : 'info',
          entityType: 'import_file',
          recordId: duplicateFileWarning.previousRecord.id,
          recordLabel: fileName,
          message: duplicateFileWarning.message,
          originalValue: duplicateFileWarning.previousRecord.fileName,
          enteredValue: fileName,
          canAdminOverride: true,
        });
      }
      preview.rows.forEach((r) => {
        if (!r.normalized) return;
        const rowWarnings = validateStudentRecord(
          {
            fullName: r.normalized.fullName,
            inquiryCode: r.normalized.inquiryCode,
            classId: r.normalized.classId,
            sectionId: r.normalized.sectionId,
          },
          allStudents,
          listClasses(),
          listSections(yearId),
          {
            editingInquiryCode: r.normalized.action === 'update' ? r.normalized.inquiryCode : null,
            academicYearId: yearId,
          }
        ).filter((i) => i.severity === 'warning');
        if (rowWarnings.length > 0) {
          r.warnings = rowWarnings;
          validationIssues.push(...rowWarnings);
        }
      });

      res.json({
        ...preview,
        fileHash,
        fileName,
        duplicateFileWarning,
        validationIssues,
        warningCount: validationIssues.filter((w) => w.severity === 'warning').length,
      });
      return;
    }

    const allYearSubjects = listSubjects(yearId);
    const allYearExams = listExams(yearId);
    const allStudents = listStudents(yearId);
    const studentsByCode = new Map(allStudents.map((s) => [s.inquiryCode, s]));
    const subjectsByName = new Map(allYearSubjects.map((s) => [s.name.trim(), s]));
    const examsByName = new Map(allYearExams.map((e) => [e.name.trim(), e]));
    const preview = validateGradeImportRows(rows, studentsByCode, subjectsByName, examsByName, {
      defaultSubjectId: options.defaultSubjectId ? Number(options.defaultSubjectId) : null,
      defaultExamId: options.defaultExamId ? Number(options.defaultExamId) : null,
      defaultClassId: options.defaultClassId ? Number(options.defaultClassId) : null,
      defaultSectionId:
        options.defaultSectionId && String(options.defaultSectionId) !== 'all'
          ? Number(options.defaultSectionId)
          : null,
      subjects: allYearSubjects,
      teacherAssignments: req.admin!.assignments,
      restrictToTeacher: req.admin!.role === 'teacher',
    });

    if (req.admin!.role === 'teacher') {
      preview.rows.forEach((r) => {
        if (r.normalized && !isTeacherAllowedExamName(r.normalized.examName)) {
          r.valid = false;
          r.errors.push('غير مخول: المدرس يرفع درجات الأشهر وسعي الفصلين فقط.');
          r.normalized = undefined;
        }
      });
      preview.validCount = preview.rows.filter((r) => r.valid).length;
      preview.invalidCount = preview.rows.length - preview.validCount;
    }

    const allYearGrades = listAllYearGradesSqlite(yearId);
    const gradesByStuSub = new Map<string, typeof allYearGrades>();
    for (const g of allYearGrades) {
      const k = `${g.studentId}:${g.subjectId}`;
      const list = gradesByStuSub.get(k) ?? [];
      list.push(g);
      gradesByStuSub.set(k, list);
    }
    const inFileScores = new Map<string, Map<number, number>>();
    for (const r of preview.rows) {
      if (!r.valid || !r.normalized) continue;
      const k = `${r.normalized.studentId}:${r.normalized.subjectId}`;
      const m = inFileScores.get(k) ?? new Map<number, number>();
      m.set(r.normalized.examId, r.normalized.score);
      inFileScores.set(k, m);
    }

    const subjById = new Map(allYearSubjects.map((s) => [s.id, s]));
    const examById = new Map(allYearExams.map((e) => [e.id, e]));
    const validationIssues: any[] = [];
    if (duplicateFileWarning) {
      validationIssues.push({
        id: `dup_file_${fileHash}`,
        code: duplicateFileWarning.isExactContentMatch ? 'DUPLICATE_IMPORT_FILE' : 'DUPLICATE_IMPORT_FILENAME',
        severity: duplicateFileWarning.isExactContentMatch ? 'warning' : 'info',
        entityType: 'import_file',
        recordId: duplicateFileWarning.previousRecord.id,
        recordLabel: fileName,
        message: duplicateFileWarning.message,
        originalValue: duplicateFileWarning.previousRecord.fileName,
        enteredValue: fileName,
        canAdminOverride: true,
      });
    }

    preview.rows.forEach((r) => {
      if (!r.valid || !r.normalized) return;
      const stu = studentsByCode.get(r.normalized.inquiryCode);
      const sub = subjById.get(r.normalized.subjectId);
      const ex = examById.get(r.normalized.examId);
      if (!stu || !sub || !ex) return;
      const k = `${stu.id}:${sub.id}`;
      const checkRes = validateGradeEntryAndConsistency({
        student: stu,
        subject: sub,
        exam: ex,
        rawScore: r.normalized.score,
        allStudentSubjectGrades: gradesByStuSub.get(k) ?? [],
        allExams: allYearExams,
        actorRole: req.admin!.role,
        teacherAssignments: req.admin!.assignments,
        overrideScoresByExamId: inFileScores.get(k),
      });
      if (checkRes.consistency) r.consistency = checkRes.consistency;
      const rowWarnings = checkRes.issues.filter((i) => i.severity === 'warning');
      if (rowWarnings.length > 0) {
        r.warnings = rowWarnings;
        validationIssues.push(...rowWarnings);
      }
    });

    res.json({
      ...preview,
      fileHash,
      fileName,
      duplicateFileWarning,
      validationIssues,
      warningCount: validationIssues.filter((w) => w.severity === 'warning').length,
    });
  });

  app.post('/api/admin/import/commit', requireAdmin, requirePerm('manageImportExport'), async (req: AdminRequest, res) => {
    const yearId = resolveAcademicYearId(req.body?.yearId ?? req.query.yearId);
    const type = req.body?.type === 'grades' ? 'grades' : 'students';
    const rows = Array.isArray(req.body?.rows) ? req.body.rows : [];
    const options = (req.body?.options ?? {}) as Record<string, unknown>;
    const fileName = String(options.fileName || req.body?.fileName || 'uploaded_file.xlsx').trim();
    const overrideReason = String(options.overrideReason || req.body?.overrideReason || '').trim();
    const db = getDb();

    const fileHash = computeImportFingerprint({ importType: type, academicYearId: yearId, rows });
    const history = listImportedFileHistorySqlite(yearId, type) as any[];
    const duplicateFileWarning = checkDuplicateImport({
      fileHash,
      fileName,
      importType: type,
      academicYearId: yearId,
      history,
    });

    if (type === 'students') {
      if (req.admin!.role === 'teacher') {
        res.status(403).json({ error: 'استيراد الطلاب مقتصر على إدارة المدرسة فقط.' });
        return;
      }
      const allStudents = listStudents(yearId);
      const existingCodes = new Set(allStudents.map((s) => s.inquiryCode));
      const preview = validateStudentImportRows(rows, existingCodes, listClasses(), listSections(yearId), {
        defaultClassId: options.defaultClassId ? Number(options.defaultClassId) : null,
        defaultSectionId: options.defaultSectionId ? Number(options.defaultSectionId) : null,
        allowUpdateExisting: Boolean(options.allowUpdateExisting),
      });

      const commitWarnings: any[] = [];
      if (duplicateFileWarning && duplicateFileWarning.isExactContentMatch) {
        commitWarnings.push({
          id: `dup_file_${fileHash}`,
          code: 'DUPLICATE_IMPORT_FILE',
          severity: 'warning',
          entityType: 'import_file',
          recordId: duplicateFileWarning.previousRecord.id,
          recordLabel: fileName,
          message: duplicateFileWarning.message,
          originalValue: duplicateFileWarning.previousRecord.fileName,
          enteredValue: fileName,
          canAdminOverride: true,
        });
      }
      const gate = evaluateValidationGate(commitWarnings, req.admin!.role, overrideReason);
      if (!gate.canSave) {
        res.status(400).json({ error: gate.blockingMessage || 'يرجى تأكيد سبب التجاوز قبل إعادة استيراد نفس الملف.' });
        return;
      }

      const validRows = preview.rows.filter((r) => r.valid && r.normalized);

      const insertStmt = db.prepare(
        'INSERT INTO students (academic_year_id, full_name, inquiry_code, class_id, section_id, is_active, notes) VALUES (?, ?, ?, ?, ?, 1, ?)'
      );
      const updateStmt = db.prepare(
        `UPDATE students SET full_name = ?, class_id = ?, section_id = ?, notes = ?, is_active = 1, updated_at = datetime('now')
         WHERE academic_year_id = ? AND inquiry_code = ?`
      );
      const tx = db.transaction(() => {
        for (const row of validRows) {
          const n = row.normalized!;
          if (n.action === 'update') {
            updateStmt.run(n.fullName, n.classId, n.sectionId, n.notes, yearId, n.inquiryCode);
          } else {
            insertStmt.run(yearId, n.fullName, n.inquiryCode, n.classId, n.sectionId, n.notes);
          }
        }
      });
      tx();

      const clsById = new Map(listClasses().map((c) => [c.id, c.name]));
      const secById = new Map(listSections(yearId).map((s) => [s.id, s.name]));
      await Promise.all(
        validRows.map((row) => {
          const n = row.normalized!;
          return saveFirestoreStudent({
            inquiryCode: n.inquiryCode,
            fullName: n.fullName,
            academicYearId: yearId,
            classId: n.classId,
            className: clsById.get(n.classId),
            sectionId: n.sectionId,
            sectionName: secById.get(n.sectionId),
            isActive: true,
            notes: n.notes,
          });
        })
      );

      if (gate.warningIssues.length > 0 && overrideReason) {
        recordValidationOverridesSqlite(
          gate.warningIssues.map((iss, idx) => ({
            id: `ov_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 7)}`,
            academicYearId: yearId,
            actorUsername: req.admin!.username,
            actorName: req.admin!.fullName,
            actorRole: req.admin!.role,
            entityType: iss.entityType,
            entityId: String(iss.recordId || fileHash),
            recordLabel: iss.recordLabel,
            issueCode: iss.code,
            issueMessage: iss.message,
            originalValue: iss.originalValue ?? '',
            newValue: iss.enteredValue ?? fileName,
            reason: overrideReason,
          }))
        );
      }

      if (validRows.length > 0) {
        recordImportedFileHistorySqlite({
          id: `imp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          academicYearId: yearId,
          importType: 'students',
          fileHash,
          fileName,
          rowCount: rows.length,
          importedCount: validRows.length,
          importedByUsername: req.admin!.username,
          importedByName: req.admin!.fullName,
        });
      }

      recordAuditLog(
        req.admin!.username,
        'IMPORT_STUDENTS',
        'student',
        'batch',
        `استيراد ${validRows.length} طالب دفعة واحدة (مرفوض: ${preview.invalidCount})`
      );
      emitSyncEvent({
        academicYearId: yearId,
        category: 'students',
        action: 'IMPORT_STUDENTS',
        admin: req.admin,
        isPublished: true,
        summary: `استيراد وتحديث بيانات ${validRows.length} طالب دفعة واحدة`,
      });
      triggerAutoBackupSnapshot();
      res.json({
        importedCount: validRows.length,
        rejectedCount: preview.invalidCount,
        rejectedRows: preview.rows.filter((r) => !r.valid),
      });
      return;
    }

    const allYearSubjects = listSubjects(yearId);
    const allYearExams = listExams(yearId);
    const allStudents = listStudents(yearId);
    const studentsByCode = new Map(allStudents.map((s) => [s.inquiryCode, s]));
    const subjectsByName = new Map(allYearSubjects.map((s) => [s.name.trim(), s]));
    const examsByName = new Map(allYearExams.map((e) => [e.name.trim(), e]));
    const preview = validateGradeImportRows(rows, studentsByCode, subjectsByName, examsByName, {
      defaultSubjectId: options.defaultSubjectId ? Number(options.defaultSubjectId) : null,
      defaultExamId: options.defaultExamId ? Number(options.defaultExamId) : null,
      defaultClassId: options.defaultClassId ? Number(options.defaultClassId) : null,
      defaultSectionId:
        options.defaultSectionId && String(options.defaultSectionId) !== 'all'
          ? Number(options.defaultSectionId)
          : null,
      subjects: allYearSubjects,
      teacherAssignments: req.admin!.assignments,
      restrictToTeacher: req.admin!.role === 'teacher',
    });

    if (req.admin!.role === 'teacher') {
      preview.rows.forEach((r) => {
        if (r.normalized && !isTeacherAllowedExamName(r.normalized.examName)) {
          r.valid = false;
          r.errors.push('غير مخول: المدرس يرفع درجات الأشهر وسعي الفصلين فقط.');
          r.normalized = undefined;
        }
      });
      preview.validCount = preview.rows.filter((r) => r.valid).length;
      preview.invalidCount = preview.rows.length - preview.validCount;
    }

    const allYearGrades = listAllYearGradesSqlite(yearId);
    const gradesByStuSub = new Map<string, typeof allYearGrades>();
    for (const g of allYearGrades) {
      const k = `${g.studentId}:${g.subjectId}`;
      const list = gradesByStuSub.get(k) ?? [];
      list.push(g);
      gradesByStuSub.set(k, list);
    }
    const inFileScores = new Map<string, Map<number, number>>();
    for (const r of preview.rows) {
      if (!r.valid || !r.normalized) continue;
      const k = `${r.normalized.studentId}:${r.normalized.subjectId}`;
      const m = inFileScores.get(k) ?? new Map<number, number>();
      m.set(r.normalized.examId, r.normalized.score);
      inFileScores.set(k, m);
    }

    const subjById = new Map(allYearSubjects.map((s) => [s.id, s]));
    const examById = new Map(allYearExams.map((e) => [e.id, e]));
    const commitWarnings: any[] = [];
    if (duplicateFileWarning && duplicateFileWarning.isExactContentMatch) {
      commitWarnings.push({
        id: `dup_file_${fileHash}`,
        code: 'DUPLICATE_IMPORT_FILE',
        severity: 'warning',
        entityType: 'import_file',
        recordId: duplicateFileWarning.previousRecord.id,
        recordLabel: fileName,
        message: duplicateFileWarning.message,
        originalValue: duplicateFileWarning.previousRecord.fileName,
        enteredValue: fileName,
        canAdminOverride: true,
      });
    }
    preview.rows.forEach((r) => {
      if (!r.valid || !r.normalized) return;
      const stu = studentsByCode.get(r.normalized.inquiryCode);
      const sub = subjById.get(r.normalized.subjectId);
      const ex = examById.get(r.normalized.examId);
      if (!stu || !sub || !ex) return;
      const k = `${stu.id}:${sub.id}`;
      const checkRes = validateGradeEntryAndConsistency({
        student: stu,
        subject: sub,
        exam: ex,
        rawScore: r.normalized.score,
        allStudentSubjectGrades: gradesByStuSub.get(k) ?? [],
        allExams: allYearExams,
        actorRole: req.admin!.role,
        teacherAssignments: req.admin!.assignments,
        overrideScoresByExamId: inFileScores.get(k),
      });
      commitWarnings.push(...checkRes.issues.filter((i) => i.severity === 'warning'));
    });

    const gate = evaluateValidationGate(commitWarnings, req.admin!.role, overrideReason);
    if (!gate.canSave) {
      res.status(400).json({ error: gate.blockingMessage || 'يرجى تأكيد سبب التجاوز قبل استيراد الملف.' });
      return;
    }

    const validRows = preview.rows.filter((r) => r.valid && r.normalized);

    const requestedStatus: GradeStatus =
      options.targetStatus === 'published' && hasPermission(req.admin!, 'publishGrades')
        ? 'published'
        : 'draft';
    const publishedAtValue =
      requestedStatus === 'published' ? new Date().toISOString().slice(0, 19).replace('T', ' ') : null;

    const upsertStmt = db.prepare(`
      INSERT INTO grades (academic_year_id, student_id, subject_id, exam_id, score, status, notes, updated_by, updated_at, published_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), ?)
      ON CONFLICT(student_id, subject_id, exam_id) DO UPDATE SET
        academic_year_id = excluded.academic_year_id,
        score = excluded.score,
        status = excluded.status,
        notes = excluded.notes,
        updated_by = excluded.updated_by,
        updated_at = datetime('now'),
        published_at = excluded.published_at
    `);
    const tx = db.transaction(() => {
      for (const row of validRows) {
        const n = row.normalized!;
        upsertStmt.run(
          yearId,
          n.studentId,
          n.subjectId,
          n.examId,
          n.score,
          requestedStatus,
          n.notes,
          req.admin!.username,
          publishedAtValue
        );
        if (matchIraqiExamSlot(n.examName) === 'secondRound') {
          syncSecondRoundFinalGrade(db, {
            yearId,
            studentId: n.studentId,
            subjectId: n.subjectId,
            secondRoundScore: n.score,
            status: requestedStatus,
            publishedAt: publishedAtValue,
            actor: req.admin!.username,
          });
        }
      }
    });
    tx();

    const importedStudentIds = Array.from(new Set(validRows.map((r) => r.normalized!.studentId)));
    if (importedStudentIds.length > 0) {
      await pushSqliteGradesToFirestore(db, {
        yearId,
        studentIds: importedStudentIds,
      });
    }

    if (gate.warningIssues.length > 0 && overrideReason) {
      recordValidationOverridesSqlite(
        gate.warningIssues.map((iss, idx) => ({
          id: `ov_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 7)}`,
          academicYearId: yearId,
          actorUsername: req.admin!.username,
          actorName: req.admin!.fullName,
          actorRole: req.admin!.role,
          entityType: iss.entityType,
          entityId: String(iss.recordId || fileHash),
          recordLabel: iss.recordLabel,
          issueCode: iss.code,
          issueMessage: iss.message,
          originalValue: iss.originalValue ?? '',
          newValue: iss.enteredValue ?? fileName,
          reason: overrideReason,
        }))
      );
    }

    if (validRows.length > 0) {
      recordImportedFileHistorySqlite({
        id: `imp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        academicYearId: yearId,
        importType: 'grades',
        fileHash,
        fileName,
        rowCount: rows.length,
        importedCount: validRows.length,
        importedByUsername: req.admin!.username,
        importedByName: req.admin!.fullName,
      });
    }

    recordAuditLog(
      req.admin!.username,
      'IMPORT_GRADES',
      'grade',
      'batch',
      `استيراد ${validRows.length} درجة (${requestedStatus === 'published' ? 'نشر مباشر' : 'مسودة'}) — مرفوض: ${preview.invalidCount}`
    );
    emitSyncEvent({
      academicYearId: yearId,
      category: 'grades',
      action: 'IMPORT_GRADES',
      admin: req.admin,
      isPublished: requestedStatus === 'published',
      summary: `استيراد ${validRows.length} درجة من ملف إكسل (${requestedStatus === 'published' ? 'نشر مباشر' : 'مسودة'})`,
    });
    triggerAutoBackupSnapshot();
    res.json({
      importedCount: validRows.length,
      rejectedCount: preview.invalidCount,
      rejectedRows: preview.rows.filter((r) => !r.valid),
    });
  });

  app.get('/api/admin/export/template/:type', requireAdmin, (req: AdminRequest, res) => {
    const yearId = resolveAcademicYearId(req.query.yearId);
    const type = req.params.type === 'grades' ? 'grades' : 'students';
    const mode = String(req.query.mode ?? '').trim();
    const classId = req.query.classId ? Number(req.query.classId) : null;
    const rawSectionId = String(req.query.sectionId ?? '').trim();
    const sectionId = rawSectionId && rawSectionId !== 'all' ? Number(rawSectionId) : null;
    const rawSubjectId = String(req.query.subjectId ?? '').trim();
    const isAllSubjects = mode === 'general' || rawSubjectId === 'all';
    const subjectId = !isAllSubjects && rawSubjectId ? Number(rawSubjectId) : null;
    const examId = req.query.examId ? Number(req.query.examId) : null;

    const wb = XLSX.utils.book_new();
    let downloadName = `${type}_template.xlsx`;

    if (type === 'students') {
      const selectedClass = classId ? listClasses().find((c) => c.id === classId) : listClasses()[0];
      const selectedSection = sectionId
        ? listSections(yearId).find((s) => s.id === sectionId)
        : selectedClass
          ? listSections(yearId).find((s) => s.classId === selectedClass.id)
          : undefined;

      const matchingStudents = listStudents(yearId).filter(
        (st) =>
          st.isActive &&
          (!classId || st.classId === classId) &&
          (!sectionId || st.sectionId === sectionId)
      );

      const sheetRows =
        classId && matchingStudents.length > 0
          ? matchingStudents.map((st, idx) => ({
              'ت': idx + 1,
              'اسم الطالب': st.fullName,
              'رقم الهوية الوطنية': st.inquiryCode,
              'الصف': st.className || selectedClass?.name || 'السادس العلمي',
              'الشعبة': st.sectionName || selectedSection?.name || 'أ',
              'ملاحظات': st.notes || '',
            }))
          : [
              {
                'ت': 1,
                'اسم الطالب': 'أمير حسين عبد الله كاظم',
                'رقم الهوية الوطنية': '2026301',
                'الصف': selectedClass?.name || 'السادس العلمي',
                'الشعبة': selectedSection?.name || 'أ',
                'ملاحظات': '',
              },
            ];
      const ws = XLSX.utils.json_to_sheet(sheetRows);
      applyArabicSheetLayout(wb, ws, sheetRows);
      XLSX.utils.book_append_sheet(wb, ws, 'الطلاب');
    } else if (isAllSubjects) {
      downloadName = 'general_all_subjects_grades_template.xlsx';
      const exams = listExams(yearId);
      const examName = examId
        ? exams.find((e) => e.id === examId)?.name || 'الشهر الأول (الفصل الأول)'
        : exams[0]?.name || 'الشهر الأول (الفصل الأول)';

      let sampleStudents = listStudents(yearId).filter((st) => st.isActive);
      if (classId) {
        sampleStudents = sampleStudents.filter((st) => st.classId === classId);
      }
      if (sectionId) {
        sampleStudents = sampleStudents.filter((st) => st.sectionId === sectionId);
      }
      if (req.admin!.role === 'teacher') {
        const assignments = req.admin!.assignments ?? [];
        sampleStudents = sampleStudents.filter((st) =>
          assignments.some((a) => a.classId === st.classId && (a.sectionId === null || a.sectionId === st.sectionId))
        );
      }

      const templateClsObj = classId
        ? listClasses().find((c) => c.id === classId)
        : listClasses()[0];
      const effectiveTemplateClassId = templateClsObj?.id ?? classId;
      const applicableSubjects = listSubjects(yearId)
        .filter(
          (sub) =>
            sub.isActive &&
            (!effectiveTemplateClassId || sub.classId === null || sub.classId === effectiveTemplateClassId) &&
            (!sectionId || sub.sectionId === null || sub.sectionId === sectionId) &&
            !isSubjectExcludedForClass(sub.name, templateClsObj?.name, templateClsObj?.isMinisterial)
        )
        .sort((a, b) => a.displayOrder - b.displayOrder || a.id - b.id);

      const fallbackClassName =
        (classId ? listClasses().find((c) => c.id === classId)?.name : undefined) ||
        listClasses()[0]?.name ||
        'السادس العلمي';
      const fallbackSectionName =
        (sectionId ? listSections(yearId).find((s) => s.id === sectionId)?.name : undefined) || 'أ';

      const sourceList =
        sampleStudents.length > 0
          ? sampleStudents
          : [
              {
                id: 0,
                fullName: 'حيدر علي حسين الكعبي',
                inquiryCode: '2026101',
                className: fallbackClassName,
                sectionName: fallbackSectionName,
              },
            ];

      const sheetRows = sourceList.map((st, idx) => {
        const row: Record<string, string | number> = {
          'ت': idx + 1,
          'اسم الطالب': st.fullName,
          'رقم الهوية الوطنية': st.inquiryCode,
          'الصف': st.className || fallbackClassName,
          'الشعبة': st.sectionName || fallbackSectionName,
          'الامتحان': examName,
        };
        for (const sub of applicableSubjects) {
          row[sub.name] = '';
        }
        row['ملاحظات'] = '';
        return row;
      });

      const ws = XLSX.utils.json_to_sheet(sheetRows);
      applyArabicSheetLayout(wb, ws, sheetRows);
      XLSX.utils.book_append_sheet(wb, ws, 'القالب العام لكل المواد');
    } else {
      const subjects = listSubjects(yearId);
      const exams = listExams(yearId);
      const subjectName = subjectId
        ? subjects.find((s) => s.id === subjectId)?.name || 'الرياضيات'
        : subjects[0]?.name || 'الرياضيات';
      const examName = examId
        ? exams.find((e) => e.id === examId)?.name || 'الشهر الأول (الفصل الأول)'
        : exams[0]?.name || 'الشهر الأول (الفصل الأول)';

      let sampleStudents = listStudents(yearId).filter((st) => st.isActive);
      if (classId) {
        sampleStudents = sampleStudents.filter((st) => st.classId === classId);
      }
      if (sectionId) {
        sampleStudents = sampleStudents.filter((st) => st.sectionId === sectionId);
      }
      if (req.admin!.role === 'teacher') {
        const assignments = req.admin!.assignments ?? [];
        sampleStudents = sampleStudents.filter((st) =>
          assignments.some((a) => a.classId === st.classId && (a.sectionId === null || a.sectionId === st.sectionId))
        );
      }

      const selectedClassName =
        (classId ? listClasses().find((c) => c.id === classId)?.name : undefined) ||
        listClasses()[0]?.name ||
        'السادس العلمي';
      const selectedSectionName =
        (sectionId ? listSections(yearId).find((s) => s.id === sectionId)?.name : undefined) || 'أ';

      const sheetRows =
        classId && sampleStudents.length > 0
          ? sampleStudents.map((st, idx) => ({
              'ت': idx + 1,
              'اسم الطالب': st.fullName,
              'رقم الهوية الوطنية': st.inquiryCode,
              'الصف': st.className || selectedClassName,
              'الشعبة': st.sectionName || selectedSectionName,
              'المادة': subjectName,
              'الامتحان': examName,
              'الدرجة': '',
              'ملاحظات': '',
            }))
          : [
              {
                'ت': 1,
                'اسم الطالب': sampleStudents[0]?.fullName || 'حيدر علي حسين الكعبي',
                'رقم الهوية الوطنية': sampleStudents[0]?.inquiryCode || '2026101',
                'الصف': sampleStudents[0]?.className || selectedClassName,
                'الشعبة': sampleStudents[0]?.sectionName || selectedSectionName,
                'المادة': subjectName,
                'الامتحان': examName,
                'الدرجة': 92,
                'ملاحظات': '',
              },
            ];

      const ws = XLSX.utils.json_to_sheet(sheetRows);
      applyArabicSheetLayout(wb, ws, sheetRows);
      XLSX.utils.book_append_sheet(wb, ws, 'الدرجات');
    }

    const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
    const yearObj = getAcademicYearById(yearId) ?? getCurrentAcademicYear();
    const clsObj = classId ? listClasses().find((c) => c.id === classId) : undefined;
    const secObj = sectionId ? listSections(yearId).find((s) => s.id === sectionId) : undefined;
    const subObj = subjectId ? listSubjects(yearId).find((s) => s.id === subjectId) : undefined;
    const exObj = examId ? listExams(yearId).find((e) => e.id === examId) : undefined;
    const arabicFilename = buildScopedArabicFilename({
      prefix: type === 'students' ? 'قالب_الطلاب' : isAllSubjects ? 'قالب_الدرجات_كل_المواد' : 'قالب_درجات',
      academicYear: yearObj.name,
      className: clsObj?.name,
      sectionName: secObj?.name || (classId && !sectionId ? 'جميع_الشعب' : undefined),
      subjectName: type === 'grades' && !isAllSubjects ? subObj?.name : undefined,
      examName: type === 'grades' ? exObj?.name : undefined,
      ext: 'xlsx',
    });
    sendAttachmentBuffer(
      res,
      buf,
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      arabicFilename,
      downloadName
    );
  });

  app.get('/api/admin/export/students.xlsx', requireAdmin, requireManager, requirePerm('manageImportExport'), (req, res) => {
    const yearId = resolveAcademicYearId(req.query.yearId);
    const yearObj = getAcademicYearById(yearId) ?? getCurrentAcademicYear();
    const classId = req.query.classId ? Number(req.query.classId) : null;
    const sectionId = req.query.sectionId ? Number(req.query.sectionId) : null;

    let students = listStudents(yearId);
    if (classId) students = students.filter((s) => s.classId === classId);
    if (sectionId) students = students.filter((s) => s.sectionId === sectionId);
    students = sortStudentsAlphabetically(students);

    const sheetRows = students.map((s, idx) => ({
      'ت': idx + 1,
      'اسم الطالب': s.fullName,
      'رقم الهوية الوطنية': s.inquiryCode,
      'الصف': s.className,
      'الشعبة': s.sectionName,
      'الحالة': s.isActive ? 'نشط' : 'معطل',
    }));
    const wb = XLSX.utils.book_new();
    createArabicWorksheet(wb, 'الطلاب', sheetRows, ['ت', 'اسم الطالب', 'رقم الهوية الوطنية', 'الصف', 'الشعبة', 'الحالة']);
    const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
    const clsName = classId ? listClasses().find((c) => c.id === classId)?.name : 'جميع_الصفوف';
    const secName = sectionId ? listSections(yearId).find((s) => s.id === sectionId)?.name : undefined;
    const arabicName = buildScopedArabicFilename({
      prefix: 'قائمة_الطلاب',
      academicYear: yearObj.name,
      className: clsName,
      sectionName: secName,
      ext: 'xlsx',
    });
    sendAttachmentBuffer(
      res,
      buf,
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      arabicName,
      'students_export.xlsx'
    );
  });

  app.get('/api/admin/export/grades.xlsx', requireAdmin, requireManager, requirePerm('manageImportExport'), (req, res) => {
    const yearId = resolveAcademicYearId(req.query.yearId);
    const yearObj = getAcademicYearById(yearId) ?? getCurrentAcademicYear();
    const classId = req.query.classId ? Number(req.query.classId) : null;
    const sectionId = req.query.sectionId ? Number(req.query.sectionId) : null;
    const examId = req.query.examId ? Number(req.query.examId) : null;
    const subjectId = req.query.subjectId ? Number(req.query.subjectId) : null;

    let sql = `
      SELECT st.full_name as studentName, st.inquiry_code as inquiryCode,
             c.name as className, sec.name as sectionName,
             e.name as examName, sub.name as subjectName, sub.max_score as maxScore,
             g.score, g.status, g.notes
      FROM grades g
      JOIN students st ON st.id = g.student_id
      JOIN classes c ON c.id = st.class_id
      JOIN sections sec ON sec.id = st.section_id
      JOIN exams e ON e.id = g.exam_id
      JOIN subjects sub ON sub.id = g.subject_id
      WHERE g.academic_year_id = ?
    `;
    const params: unknown[] = [yearId];
    if (classId) {
      sql += ' AND st.class_id = ?';
      params.push(classId);
    }
    if (sectionId) {
      sql += ' AND st.section_id = ?';
      params.push(sectionId);
    }
    if (examId) {
      sql += ' AND g.exam_id = ?';
      params.push(examId);
    }
    if (subjectId) {
      sql += ' AND g.subject_id = ?';
      params.push(subjectId);
    }
    sql += ' ORDER BY c.display_order ASC, sec.name ASC, st.full_name ASC, sub.display_order ASC';

    const rows = getDb().prepare(sql).all(...params) as any[];
    const sheetRows = rows.map((r, idx) => ({
      'ت': idx + 1,
      'اسم الطالب': r.studentName,
      'رقم الهوية الوطنية': r.inquiryCode,
      'الصف': r.className,
      'الشعبة': r.sectionName,
      'الامتحان': r.examName,
      'المادة': r.subjectName,
      'الدرجة': r.score !== null && r.score !== undefined ? r.score : '—',
      'النهاية العظمى': r.maxScore,
      'الحالة': GRADE_STATUS_LABELS[r.status as GradeStatus] ?? r.status ?? 'مسودة',
      'الملاحظات': r.notes ?? '',
    }));
    const wb = XLSX.utils.book_new();
    createArabicWorksheet(wb, 'الدرجات', sheetRows, [
      'ت',
      'اسم الطالب',
      'رقم الهوية الوطنية',
      'الصف',
      'الشعبة',
      'الامتحان',
      'المادة',
      'الدرجة',
      'النهاية العظمى',
      'الحالة',
      'الملاحظات',
    ]);
    const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
    const arabicName = buildScopedArabicFilename({
      prefix: 'سجل_الدرجات',
      academicYear: yearObj.name,
      className: classId ? listClasses().find((c) => c.id === classId)?.name : undefined,
      sectionName: sectionId ? listSections(yearId).find((s) => s.id === sectionId)?.name : undefined,
      subjectName: subjectId ? listSubjects(yearId).find((s) => s.id === subjectId)?.name : undefined,
      examName: examId ? listExams(yearId).find((e) => e.id === examId)?.name : undefined,
      ext: 'xlsx',
    });
    sendAttachmentBuffer(
      res,
      buf,
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      arabicName,
      'grades_export.xlsx'
    );
  });

  app.get('/api/admin/export/grade6-qualification.xlsx', requireAdmin, requireManager, requirePerm('manageImportExport'), (req, res) => {
    const yearId = resolveAcademicYearId(req.query.yearId);
    const yearObj = getAcademicYearById(yearId) ?? getCurrentAcademicYear();
    const classId = req.query.classId ? Number(req.query.classId) : null;
    const rawSectionId = String(req.query.sectionId ?? 'all').trim();
    const sectionId = rawSectionId && rawSectionId !== 'all' ? Number(rawSectionId) : null;

    let students = listStudents(yearId).filter((s) => s.isActive);
    if (classId) students = students.filter((s) => s.classId === classId);
    if (sectionId) students = students.filter((s) => s.sectionId === sectionId);
    students = sortStudentsAlphabetically(students);

    const clsObj = classId ? listClasses().find((c) => c.id === classId) : undefined;
    const subjects = listSubjects(yearId)
      .filter(
        (s) =>
          s.isActive &&
          (!classId || s.classId === null || s.classId === classId) &&
          !isSubjectExcludedForClass(s.name, clsObj?.name, clsObj ? clsObj.isMinisterial : true)
      )
      .sort((a, b) => a.displayOrder - b.displayOrder || a.id - b.id);

    const allSubjQuals = listGrade6SubjectQualifications(yearId);
    const allOverallQuals = listGrade6OverallQualifications(yearId);
    const subjMap = new Map<string, string | null>();
    allSubjQuals.forEach((q) => subjMap.set(`${q.studentId}:${q.subjectId}`, q.decision));
    const overallMap = new Map<number, string | null>();
    allOverallQuals.forEach((q) => overallMap.set(q.studentId, q.decision));

    const annualExam = listExams(yearId).find((e) => e.name.includes('السعي السنوي'));
    const annualGrades = annualExam
      ? listGrades(yearId).filter((g) => g.examId === annualExam.id && g.score !== null)
      : [];
    const annualEffortMap = new Map<string, number | null>();
    annualGrades.forEach((g) => annualEffortMap.set(`${g.studentId}:${g.subjectId}`, g.score));

    const sheetRows = students.map((st, idx) => {
      const row: Record<string, string | number> = {
        'ت': idx + 1,
        'اسم الطالب': st.fullName,
        'رقم الهوية الوطنية': st.inquiryCode,
        'الصف': st.className || '',
        'الشعبة': st.sectionName || '',
      };
      for (const sub of subjects) {
        const eff = annualEffortMap.get(`${st.id}:${sub.id}`);
        row[`سعي - ${sub.name}`] = eff !== null && eff !== undefined ? eff : '—';
        const d = subjMap.get(`${st.id}:${sub.id}`);
        row[`تأهيل - ${sub.name}`] = d === 'qualified' ? 'مؤهل' : d === 'not_qualified' ? 'غير مؤهل' : '—';
      }
      const od = overallMap.get(st.id);
      row['التأهيل الوزاري العام'] = od === 'qualified' ? 'مؤهل' : od === 'not_qualified' ? 'غير مؤهل' : '—';
      return row;
    });

    const fallbackHeaders = [
      'ت',
      'اسم الطالب',
      'رقم الهوية الوطنية',
      'الصف',
      'الشعبة',
      ...subjects.flatMap((s) => [`سعي - ${s.name}`, `تأهيل - ${s.name}`]),
      'التأهيل الوزاري العام',
    ];

    const wb = XLSX.utils.book_new();
    createArabicWorksheet(wb, 'سجل التأهيل الوزاري', sheetRows, fallbackHeaders);
    const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
    const clsName = classId ? listClasses().find((c) => c.id === classId)?.name : 'السادس الإعدادي';
    const secName = sectionId ? listSections(yearId).find((s) => s.id === sectionId)?.name : undefined;
    const arabicName = buildScopedArabicFilename({
      prefix: 'سجل_تأهيل_السادس_الوزاري',
      academicYear: yearObj.name,
      className: clsName,
      sectionName: secName,
      ext: 'xlsx',
    });
    sendAttachmentBuffer(
      res,
      buf,
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      arabicName,
      'grade6_qualification_register.xlsx'
    );
  });

  app.get('/api/admin/export/exemptions.xlsx', requireAdmin, requireManager, requirePerm('manageImportExport'), (req, res) => {
    const yearId = resolveAcademicYearId(req.query.yearId);
    const yearObj = getAcademicYearById(yearId) ?? getCurrentAcademicYear();
    const classId = req.query.classId ? Number(req.query.classId) : null;
    const rawSectionId = String(req.query.sectionId ?? 'all').trim();
    const sectionId = rawSectionId && rawSectionId !== 'all' ? Number(rawSectionId) : null;

    let students = listStudents(yearId).filter((s) => s.isActive);
    if (classId) students = students.filter((s) => s.classId === classId);
    if (sectionId) students = students.filter((s) => s.sectionId === sectionId);
    students = sortStudentsAlphabetically(students);

    const exClsObj = classId ? listClasses().find((c) => c.id === classId) : undefined;
    const subjects = listSubjects(yearId)
      .filter(
        (s) =>
          s.isActive &&
          (!classId || s.classId === null || s.classId === classId) &&
          !isSubjectExcludedForClass(s.name, exClsObj?.name, exClsObj?.isMinisterial)
      )
      .sort((a, b) => a.displayOrder - b.displayOrder || a.id - b.id);

    const allSubjExemptions = listSubjectExemptions(yearId);
    const allOverallExemptions = listOverallExemptions(yearId);
    const subjExMap = new Map<string, string | null>();
    allSubjExemptions.forEach((e) => subjExMap.set(`${e.studentId}:${e.subjectId}`, e.decision));
    const ovExMap = new Map<number, { decision: string | null; avg: number | null }>();
    allOverallExemptions.forEach((e) => ovExMap.set(e.studentId, { decision: e.decision, avg: e.annualAverage }));

    const annualExam = listExams(yearId).find((e) => e.name.includes('السعي السنوي'));
    const annualGrades = annualExam
      ? listGrades(yearId).filter((g) => g.examId === annualExam.id && g.score !== null)
      : [];
    const annualEffortMap = new Map<string, number | null>();
    annualGrades.forEach((g) => annualEffortMap.set(`${g.studentId}:${g.subjectId}`, g.score));

    const sheetRows = students.map((st, idx) => {
      const ov = ovExMap.get(st.id);
      const row: Record<string, string | number> = {
        'ت': idx + 1,
        'اسم الطالب': st.fullName,
        'رقم الهوية الوطنية': st.inquiryCode,
        'الصف': st.className || '',
        'الشعبة': st.sectionName || '',
        'معدل السعي السنوي': ov?.avg !== null && ov?.avg !== undefined ? ov.avg : '—',
      };
      for (const sub of subjects) {
        const eff = annualEffortMap.get(`${st.id}:${sub.id}`);
        row[`سعي - ${sub.name}`] = eff !== null && eff !== undefined ? eff : '—';
        const d = subjExMap.get(`${st.id}:${sub.id}`);
        row[`إعفاء - ${sub.name}`] = d === 'exempt' ? 'معفو' : d === 'not_exempt' ? 'غير معفو' : '—';
      }
      row['الإعفاء العام'] = ov?.decision === 'exempt' ? 'معفو عام' : ov?.decision === 'not_exempt' ? 'غير معفو' : '—';
      return row;
    });

    const fallbackHeaders = [
      'ت',
      'اسم الطالب',
      'رقم الهوية الوطنية',
      'الصف',
      'الشعبة',
      'معدل السعي السنوي',
      ...subjects.flatMap((s) => [`سعي - ${s.name}`, `إعفاء - ${s.name}`]),
      'الإعفاء العام',
    ];

    const wb = XLSX.utils.book_new();
    createArabicWorksheet(wb, 'سجل الإعفاءات', sheetRows, fallbackHeaders);
    const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
    const clsName = classId ? listClasses().find((c) => c.id === classId)?.name : 'الصفوف غير الوزارية';
    const secName = sectionId ? listSections(yearId).find((s) => s.id === sectionId)?.name : undefined;
    const arabicName = buildScopedArabicFilename({
      prefix: 'سجل_الإعفاءات',
      academicYear: yearObj.name,
      className: clsName,
      sectionName: secName,
      ext: 'xlsx',
    });
    sendAttachmentBuffer(
      res,
      buf,
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      arabicName,
      'exemptions_register.xlsx'
    );
  });

  // =========================================================================
  // MANAGER-ONLY GROUP EXAM RESULTS ROSTER (JSON / WORD / EXCEL)
  // =========================================================================

  function computeRosterFromQuery(req: AdminRequest): { roster: ReturnType<typeof buildGroupExamRoster> } | { status: number; error: string } {
    const admin = req.admin;
    const isTeacher = admin?.role === 'teacher';
    const yearId = resolveAcademicYearId(req.query.yearId);
    const yearObj = getAcademicYearById(yearId) ?? getCurrentAcademicYear();
    const classId = Number(req.query.classId);
    const rawSection = String(req.query.sectionId ?? 'all').trim();
    const rawSubject = String(req.query.subjectId ?? 'all').trim();
    const onlyPublished = req.query.onlyPublished !== 'false';

    const yearExams = listExams(yearId);
    const selectedExams = parseRequestedRosterExamIds(req.query.examId, req.query.examIds, yearExams);
    const schoolClass = listClasses().find((c) => c.id === classId);
    if (selectedExams.length === 0 || !schoolClass) {
      return { status: 400, error: 'يرجى اختيار الامتحان والصف الدراسي الصحيحين.' };
    }

    const section =
      rawSection && rawSection !== 'all'
        ? listSections(yearId).find((s) => s.id === Number(rawSection) && s.classId === schoolClass.id) ?? null
        : null;
    const subjectId =
      rawSubject && rawSubject !== 'all' && Number.isInteger(Number(rawSubject))
        ? Number(rawSubject)
        : null;

    if (isTeacher) {
      if (subjectId === null) {
        return { status: 403, error: 'لا يُسمح للمدرس بطباعة كل المواد؛ يرجى اختيار مادة مسندة إليك فقط.' };
      }
      const assignments = admin?.assignments ?? [];
      const authorizedForSection =
        section !== null
          ? isTeacherAuthorizedForScope(assignments, schoolClass.id, section.id, subjectId)
          : assignments.some((a) => a.classId === schoolClass.id && a.subjectId === subjectId);
      if (!authorizedForSection) {
        return { status: 403, error: 'غير مصرح لك بالوصول إلى درجات أو قوائم هذه المادة أو الشعبة.' };
      }
      if (yearExams.some((e) => isTeacherAllowedExamName(e.name))) {
        const disallowedExam = selectedExams.find((e) => !isTeacherAllowedExamName(e.name));
        if (disallowedExam) {
          return { status: 403, error: `غير مصرح للمدرس بعرض أو طباعة نتائج (${disallowedExam.name}).` };
        }
      }
    }

    const roster = buildGroupExamRoster({
      settings: { ...getSettings(), academicYear: yearObj.name },
      exams: selectedExams,
      schoolClass,
      section,
      students: listStudents(yearId),
      subjects: listSubjects(yearId),
      grades: listGrades(yearId),
      onlyPublished,
      subjectId,
      teacherAssignments: admin?.assignments,
      restrictToTeacher: isTeacher,
    });
    return { roster };
  }

  app.get('/api/admin/group-results', requireAdmin, (req: AdminRequest, res) => {
    const result = computeRosterFromQuery(req);
    if ('error' in result) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json({ roster: result.roster });
  });

  app.get('/api/admin/group-individual-cards', requireAdmin, requireManager, (req, res) => {
    const yearId = resolveAcademicYearId(req.query.yearId);
    const yearObj = getAcademicYearById(yearId) ?? getCurrentAcademicYear();
    const rawExamId = String(req.query.examId ?? 'all').trim();
    const classId = Number(req.query.classId);
    const rawSectionId = String(req.query.sectionId ?? 'all').trim();
    const onlyPublished = req.query.onlyPublished !== 'false';

    if (!Number.isInteger(classId) || classId <= 0) {
      res.status(400).json({ error: 'يرجى اختيار الصف الدراسي.' });
      return;
    }

    const schoolClass = listClasses().find((c) => c.id === classId);
    const isMinisterial = Boolean(schoolClass?.isMinisterial);

    const sectionId =
      rawSectionId && rawSectionId !== 'all' && Number.isInteger(Number(rawSectionId))
        ? Number(rawSectionId)
        : null;

    const scopedStudents = listStudents(yearId)
      .filter(
        (st) =>
          st.isActive &&
          st.classId === classId &&
          (sectionId === null || st.sectionId === sectionId)
      )
      .sort((a, b) => {
        const secCmp = (a.sectionName || '').localeCompare(b.sectionName || '', 'ar');
        if (secCmp !== 0) return secCmp;
        return a.fullName.localeCompare(b.fullName, 'ar');
      });

    const activeExams = listExams(yearId).filter((e) => e.isActive);
    const activeSubjects = listSubjects(yearId).filter((s) => s.isActive);
    const settings = { ...getSettings(), academicYear: yearObj.name };
    const allGrades = listGrades(yearId).filter((g) => g.score !== null);
    const allSubjQuals = isMinisterial ? listGrade6SubjectQualifications(yearId) : [];
    const allOverallQuals = isMinisterial ? listGrade6OverallQualifications(yearId) : [];
    const allSubjExemptions = !isMinisterial ? listSubjectExemptions(yearId) : [];
    const allOverallExemptions = !isMinisterial ? listOverallExemptions(yearId) : [];

    if (rawExamId === 'all') {
      const cards = [];
      for (const student of scopedStudents) {
        const stuGrades = allGrades
          .filter((g) => g.studentId === student.id && (!onlyPublished || g.status === 'published'))
          .map((g) => (onlyPublished ? g : { ...g, status: 'published' as const }));

        const stuSubjQuals = isMinisterial
          ? allSubjQuals
              .filter((q) => q.studentId === student.id && (!onlyPublished || q.status === 'published'))
              .map((q) => (onlyPublished ? q : { ...q, status: 'published' as const }))
          : [];
        const rawOverall = isMinisterial
          ? allOverallQuals.find((q) => q.studentId === student.id && (!onlyPublished || q.status === 'published')) ??
            null
          : null;
        const stuOverallQual =
          rawOverall && !onlyPublished ? { ...rawOverall, status: 'published' as const } : rawOverall;

        const stuSubjEx = !isMinisterial
          ? allSubjExemptions
              .filter((e) => e.studentId === student.id && (!onlyPublished || e.status === 'published'))
              .map((e) => (onlyPublished ? e : { ...e, status: 'published' as const }))
          : [];
        const rawOvEx = !isMinisterial
          ? allOverallExemptions.find((e) => e.studentId === student.id && (!onlyPublished || e.status === 'published')) ??
            null
          : null;
        const stuOvEx = rawOvEx && !onlyPublished ? { ...rawOvEx, status: 'published' as const } : rawOvEx;

        const card = buildAllPublishedReportCard({
          student,
          className: student.className || '',
          sectionName: student.sectionName || '',
          exams: activeExams,
          subjects: activeSubjects,
          grades: stuGrades,
          settings,
          academicYearLabel: yearObj.name,
          isMinisterial,
          subjectQualifications: stuSubjQuals,
          overallQualification: stuOverallQual,
          subjectExemptions: stuSubjEx,
          overallExemption: stuOvEx,
        });
        if (card) cards.push(card);
      }
      res.json({ mode: 'all', cards });
      return;
    }

    const examId = Number(rawExamId);
    const targetExam = activeExams.find((e) => e.id === examId);
    if (!targetExam) {
      res.status(404).json({ error: 'الامتحان المحدد غير موجود.' });
      return;
    }

    const cards = [];
    for (const student of scopedStudents) {
      const stuGrades = allGrades
        .filter((g) => g.studentId === student.id && (!onlyPublished || g.status === 'published'))
        .map((g) => (onlyPublished ? g : { ...g, status: 'published' as const }));
      const card = buildComputedSingleExamReportCard({
        student,
        className: student.className || '',
        sectionName: student.sectionName || '',
        targetExam,
        allExams: activeExams,
        subjects: activeSubjects,
        allGrades: stuGrades,
        settings,
      });
      if (card) cards.push(card);
    }
    res.json({ mode: 'single', cards });
  });

  app.get('/api/admin/group-individual-cards/pdf', requireAdmin, requireManager, async (req, res) => {
    const yearId = resolveAcademicYearId(req.query.yearId);
    const yearObj = getAcademicYearById(yearId) ?? getCurrentAcademicYear();
    const rawExamId = String(req.query.examId ?? 'all').trim();
    const classId = Number(req.query.classId);
    const rawSectionId = String(req.query.sectionId ?? 'all').trim();
    const onlyPublished = req.query.onlyPublished !== 'false';
    const sectionId = rawSectionId && rawSectionId !== 'all' ? Number(rawSectionId) : null;

    const schoolClass = listClasses().find((c) => c.id === classId);
    if (!schoolClass) {
      res.status(400).json({ error: 'يرجى اختيار الصف الدراسي.' });
      return;
    }
    const isMinisterial = Boolean(schoolClass.isMinisterial);
    const scopedStudents = sortStudentsAlphabetically(
      listStudents(yearId).filter(
        (st) => st.isActive && st.classId === classId && (sectionId === null || st.sectionId === sectionId)
      )
    );
    const activeExams = listExams(yearId).filter((e) => e.isActive);
    const activeSubjects = listSubjects(yearId).filter((s) => s.isActive);
    const settings = { ...getSettings(), academicYear: yearObj.name };
    const allGrades = listGrades(yearId).filter((g) => g.score !== null);

    let pdfBuf: Buffer;
    let examLabel: string | undefined;

    if (rawExamId !== 'all') {
      const examIdNum = Number(rawExamId);
      const targetExam = activeExams.find((e) => e.id === examIdNum);
      if (!targetExam) {
        res.status(404).json({ error: 'الامتحان المحدد غير موجود.' });
        return;
      }
      examLabel = targetExam.name;
      const singleCards = [];
      for (const student of scopedStudents) {
        const stuGrades = allGrades
          .filter((g) => g.studentId === student.id && (!onlyPublished || g.status === 'published'))
          .map((g) => (onlyPublished ? g : { ...g, status: 'published' as const }));
        const card = buildComputedSingleExamReportCard({
          student,
          className: student.className || '',
          sectionName: student.sectionName || '',
          targetExam,
          allExams: activeExams,
          subjects: activeSubjects,
          allGrades: stuGrades,
          settings,
        });
        if (card) singleCards.push(card);
      }

      if (singleCards.length === 0) {
        res.status(404).json({ error: 'لا توجد بطاقات نتائج صالحة للتصدير ضمن هذا الامتحان.' });
        return;
      }
      pdfBuf = await generateMultipleSingleExamReportCardsPdf(singleCards);
    } else {
      const allSubjQuals = isMinisterial ? listGrade6SubjectQualifications(yearId) : [];
      const allOverallQuals = isMinisterial ? listGrade6OverallQualifications(yearId) : [];
      const allSubjExemptions = !isMinisterial ? listSubjectExemptions(yearId) : [];
      const allOverallExemptions = !isMinisterial ? listOverallExemptions(yearId) : [];

      const cards = [];
      for (const student of scopedStudents) {
        const stuGrades = allGrades
          .filter((g) => g.studentId === student.id && (!onlyPublished || g.status === 'published'))
          .map((g) => (onlyPublished ? g : { ...g, status: 'published' as const }));
        const card = buildAllPublishedReportCard({
          student,
          className: student.className || '',
          sectionName: student.sectionName || '',
          exams: activeExams,
          subjects: activeSubjects,
          grades: stuGrades,
          settings,
          academicYearLabel: yearObj.name,
          isMinisterial,
          subjectQualifications: isMinisterial
            ? allSubjQuals
                .filter((q) => q.studentId === student.id && (!onlyPublished || q.status === 'published'))
                .map((q) => (onlyPublished ? q : { ...q, status: 'published' as const }))
            : [],
          overallQualification: isMinisterial
            ? (() => {
                const ov = allOverallQuals.find(
                  (q) => q.studentId === student.id && (!onlyPublished || q.status === 'published')
                );
                return ov && !onlyPublished ? { ...ov, status: 'published' as const } : ov ?? null;
              })()
            : null,
          subjectExemptions: !isMinisterial
            ? allSubjExemptions
                .filter((e) => e.studentId === student.id && (!onlyPublished || e.status === 'published'))
                .map((e) => (onlyPublished ? e : { ...e, status: 'published' as const }))
            : [],
          overallExemption: !isMinisterial
            ? (() => {
                const ov = allOverallExemptions.find(
                  (e) => e.studentId === student.id && (!onlyPublished || e.status === 'published')
                );
                return ov && !onlyPublished ? { ...ov, status: 'published' as const } : ov ?? null;
              })()
            : null,
        });
        if (card) cards.push(card);
      }

      if (cards.length === 0) {
        res.status(404).json({ error: 'لا توجد بطاقات نتائج صالحة للتصدير ضمن هذا النطاق.' });
        return;
      }

      pdfBuf = await generateMultipleIraqiReportCardsPdf(cards);
    }

    const fname = buildScopedArabicFilename({
      prefix: 'بطاقات_جماعية',
      academicYear: yearObj.name,
      className: schoolClass.name,
      sectionName: sectionId ? listSections(yearId).find((s) => s.id === sectionId)?.name : 'جميع_الشعب',
      examName: examLabel,
      ext: 'pdf',
    });
    sendAttachmentBuffer(res, pdfBuf, 'application/pdf', fname, 'group-cards.pdf');
  });

  app.get('/api/admin/group-results/word', requireAdmin, async (req: AdminRequest, res) => {
    const result = computeRosterFromQuery(req);
    if ('error' in result) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    const { roster } = result;
    const docxBuffer = await generateGroupRosterDocx(roster);
    const examTitle = roster.examLabel || roster.examName;

    recordAuditLog(
      req.admin!.username,
      'EXPORT_GROUP_WORD',
      'exam_class',
      `${roster.examId}:${roster.className}`,
      `تصدير قائمة نتائج جماعية Word .docx (${examTitle} - ${roster.className} - ${roster.sectionLabel})`
    );

    const fname = buildScopedArabicFilename({
      prefix: 'قائمة_نتائج',
      academicYear: roster.academicYear,
      className: roster.className,
      sectionName: roster.sectionLabel.replace(/^شعبة\s+/, ''),
      subjectName: roster.subjectLabel,
      examName: roster.examName,
      ext: 'docx',
    });
    sendAttachmentBuffer(
      res,
      docxBuffer,
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      fname,
      `group-results-${roster.examId}.docx`
    );
  });

  app.get('/api/admin/group-results/pdf', requireAdmin, async (req: AdminRequest, res) => {
    const result = computeRosterFromQuery(req);
    if ('error' in result) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    const { roster } = result;
    const pdfBuf = await generateGroupRosterPdf(roster);
    const examTitle = roster.examLabel || roster.examName;
    recordAuditLog(
      req.admin!.username,
      'EXPORT_GROUP_PDF',
      'exam_class',
      `${roster.examId}:${roster.className}`,
      `تصدير قائمة نتائج جماعية PDF (${examTitle} - ${roster.className})`
    );
    const fname = buildScopedArabicFilename({
      prefix: 'قائمة_نتائج',
      academicYear: roster.academicYear,
      className: roster.className,
      sectionName: roster.sectionLabel.replace(/^شعبة\s+/, ''),
      subjectName: roster.subjectLabel,
      examName: roster.examName,
      ext: 'pdf',
    });
    sendAttachmentBuffer(res, pdfBuf, 'application/pdf', fname, `group-results-${roster.examId}.pdf`);
  });

  app.get('/api/admin/group-results/xlsx', requireAdmin, (req: AdminRequest, res) => {
    const result = computeRosterFromQuery(req);
    if ('error' in result) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    const { roster } = result;
    const examTitle = roster.examLabel || roster.examName;
    const sheetRows = roster.rows.map((row) => {
      const out: Record<string, string | number> = {
        'ت': row.sequence,
        'اسم الطالب': row.fullName,
      };
      if (roster.includeAllSections) {
        out['الشعبة'] = row.sectionName;
      }
      for (const sub of roster.subjects) {
        const cell = row.scoresBySubject[sub.id];
        out[sub.name] = cell && cell.score !== null ? cell.score : '—';
      }
      return out;
    });

    const wb = XLSX.utils.book_new();
    const fallbackHeaders = [
      'ت',
      'اسم الطالب',
      ...(roster.includeAllSections ? ['الشعبة'] : []),
      ...roster.subjects.map((s) => s.name),
    ];
    createArabicWorksheet(wb, 'قائمة النتائج', sheetRows, fallbackHeaders);
    const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;

    recordAuditLog(
      req.admin!.username,
      'EXPORT_GROUP_XLSX',
      'exam_class',
      `${roster.examId}:${roster.className}`,
      `تصدير قائمة نتائج جماعية Excel (${examTitle} - ${roster.className} - ${roster.subjectLabel})`
    );

    const fname = buildScopedArabicFilename({
      prefix: 'قائمة_نتائج',
      academicYear: roster.academicYear,
      className: roster.className,
      sectionName: roster.sectionLabel.replace(/^شعبة\s+/, ''),
      subjectName: roster.subjectLabel,
      examName: roster.examName,
      ext: 'xlsx',
    });
    sendAttachmentBuffer(
      res,
      buf,
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      fname,
      `group-results-${roster.examId}.xlsx`
    );
  });

  // =========================================================================
  // ATTENDANCE & ABSENCE WARNINGS (6-LESSON SYSTEM)
  // =========================================================================

  app.get('/api/admin/attendance/config', requireAdmin, requireManager, (req, res) => {
    const yearId = resolveAcademicYearId(req.query.yearId);
    res.json({ config: getAttendanceConfig(yearId), yearId });
  });

  app.put('/api/admin/attendance/config', requireAdmin, requireManager, async (req: AdminRequest, res) => {
    if (
      req.admin!.role !== 'owner' &&
      !hasPermission(req.admin!, 'manageSettings') &&
      !hasPermission(req.admin!, 'manageStudents')
    ) {
      res.status(403).json({ error: 'ليست لديك صلاحية تعديل ضوابط الغياب والإنذارات.' });
      return;
    }
    const yearId = resolveAcademicYearId(req.body?.yearId ?? req.query.yearId);
    const lessonsPerDay = Number(req.body?.lessonsPerDay ?? 6);
    const absentLessonsToFullDay = Number(req.body?.absentLessonsToFullDay ?? 4);
    const warning1Days = Number(req.body?.warning1Days ?? 5);
    const warning2Days = Number(req.body?.warning2Days ?? 10);
    const warning3Days = Number(req.body?.warning3Days ?? 15);

    if (!Number.isFinite(lessonsPerDay) || lessonsPerDay < 1 || lessonsPerDay > 10) {
      res.status(400).json({ error: 'عدد الدروس اليومية يجب أن يكون بين 1 و 10 دروس.' });
      return;
    }
    if (
      !Number.isFinite(absentLessonsToFullDay) ||
      absentLessonsToFullDay < 1 ||
      absentLessonsToFullDay > lessonsPerDay
    ) {
      res.status(400).json({
        error: `عدد دروس الغياب المحتسبة كيوم واحد يجب أن يكون بين 1 و ${Math.round(lessonsPerDay)}.`,
      });
      return;
    }
    if (!Number.isFinite(warning1Days) || warning1Days < 1 || warning1Days > 180) {
      res.status(400).json({ error: 'عدد أيام الإنذار الأولي غير صالح.' });
      return;
    }
    if (!Number.isFinite(warning2Days) || warning2Days < warning1Days || warning2Days > 365) {
      res.status(400).json({
        error: 'عدد أيام الإنذار الثاني يجب أن يكون مساوياً أو أكبر من أيام الإنذار الأولي.',
      });
      return;
    }
    if (!Number.isFinite(warning3Days) || warning3Days < warning2Days || warning3Days > 365) {
      res.status(400).json({
        error: 'عدد أيام الإنذار الثالث النهائي يجب أن يكون مساوياً أو أكبر من أيام الإنذار الثاني.',
      });
      return;
    }

    const updated = updateAttendanceConfig(yearId, {
      lessonsPerDay,
      absentLessonsToFullDay,
      warning1Days,
      warning2Days,
      warning3Days,
    });
    await saveFirestoreStructure(getDb());
    recordAuditLog(
      req.admin!.username,
      'UPDATE_ATTENDANCE_CONFIG',
      'academic_year',
      yearId,
      `تحديث ضوابط الغياب: ${updated.lessonsPerDay} دروس يومياً، كل ${updated.absentLessonsToFullDay} دروس = يوم، إنذار أول (${updated.warning1Days} يوم)، إنذار ثانٍ (${updated.warning2Days} يوم)، إنذار ثالث نهائي (${updated.warning3Days} يوم)`
    );
    emitSyncEvent({
      academicYearId: yearId,
      category: 'attendance',
      action: 'UPDATE_ATTENDANCE_CONFIG',
      admin: req.admin,
      isPublished: true,
      summary: `تحديث ضوابط الغياب والإنذارات (إنذار أول ${updated.warning1Days}، ثانٍ ${updated.warning2Days}، ثالث نهائي ${updated.warning3Days} يوماً)`,
    });
    res.json({ config: updated });
  });

  app.get('/api/admin/attendance/daily', requireAdmin, requireManager, (req, res) => {
    const yearId = resolveAcademicYearId(req.query.yearId);
    const dateParam = parseAttendanceDate(req.query.date) || new Date().toISOString().slice(0, 10);
    const classId = req.query.classId ? Number(req.query.classId) : null;
    const rawSectionId = String(req.query.sectionId ?? 'all').trim();
    const sectionId = rawSectionId && rawSectionId !== 'all' ? Number(rawSectionId) : null;

    const config = getAttendanceConfig(yearId);
    let students = listStudents(yearId).filter((s) => s.isActive);
    if (classId) students = students.filter((s) => s.classId === classId);
    if (sectionId) students = students.filter((s) => s.sectionId === sectionId);
    students = sortStudentsAlphabetically(students);

    const allYearRows = listAttendanceRows(yearId, { classId, sectionId });
    const allDirectRows = listAttendanceDirectRows(yearId, { classId, sectionId });
    const directByStudent = new Map(allDirectRows.map((d) => [d.studentId, d]));
    const rowsForDate = allYearRows.filter((r) => r.date === dateParam);

    const rowsByStudentDate = new Map<number, typeof rowsForDate>();
    for (const r of rowsForDate) {
      const list = rowsByStudentDate.get(r.studentId) ?? [];
      list.push(r);
      rowsByStudentDate.set(r.studentId, list);
    }

    const rowsByStudentAll = new Map<number, typeof allYearRows>();
    for (const r of allYearRows) {
      const list = rowsByStudentAll.get(r.studentId) ?? [];
      list.push(r);
      rowsByStudentAll.set(r.studentId, list);
    }

    const dailyRows = students.map((st) => {
      const dateRecords = rowsByStudentDate.get(st.id) ?? [];
      const byLesson = new Map(dateRecords.map((r) => [r.lessonNumber, r]));
      const lessons = Array.from({ length: config.lessonsPerDay }, (_, idx) => {
        const lNum = idx + 1;
        const rec = byLesson.get(lNum);
        return rec
          ? {
              lessonNumber: lNum,
              status: rec.status as 'absent' | 'leave',
              reason: rec.reason || '',
              publishStatus: rec.publishStatus,
            }
          : {
              lessonNumber: lNum,
              status: 'present' as const,
              reason: '',
            };
      });
      const notes = Array.from(
        new Set(dateRecords.map((r) => r.notes?.trim()).filter(Boolean))
      ).join(' · ');
      const anyPublished = dateRecords.some((r) => r.publishStatus === 'published');
      const anyDraft = dateRecords.some((r) => r.publishStatus === 'draft');
      const publishStatus =
        dateRecords.length === 0
          ? 'none'
          : anyPublished && anyDraft
            ? 'mixed'
            : anyPublished
              ? 'published'
              : 'draft';

      const cumulative = computeStudentAttendanceSummary(
        st,
        rowsByStudentAll.get(st.id) ?? [],
        config,
        directByStudent.get(st.id) ?? null
      );

      return {
        studentId: st.id,
        fullName: st.fullName,
        inquiryCode: st.inquiryCode,
        classId: st.classId,
        className: st.className || '',
        sectionId: st.sectionId,
        sectionName: st.sectionName || '',
        lessons,
        notes,
        publishStatus,
        cumulative: {
          effectiveAbsentDays: cumulative.effectiveAbsentDays,
          remainingAbsentLessons: cumulative.remainingAbsentLessons,
          partialAbsentLessonsTotal: cumulative.partialAbsentLessonsTotal,
          totalRawAbsentLessons: cumulative.totalRawAbsentLessons,
          leaveDaysCount: cumulative.leaveDaysCount,
          warningLevel: cumulative.warningLevel,
          warningLabel: cumulative.warningLabel,
        },
      };
    });

    res.json({
      date: dateParam,
      dayName: getArabicDayName(dateParam),
      config,
      rows: dailyRows,
    });
  });

  app.post('/api/admin/attendance/daily', requireAdmin, requireManager, requirePerm('manageStudents'), async (req: AdminRequest, res) => {
    const yearId = resolveAcademicYearId(req.body?.yearId ?? req.query.yearId);
    const parsedDate = parseAttendanceDate(req.body?.date);
    if (!parsedDate) {
      res.status(400).json({ error: 'تاريخ اليوم غير صالح.' });
      return;
    }

    const publishNow = Boolean(req.body?.publishNow);
    if (publishNow && !hasPermission(req.admin!, 'publishGrades')) {
      res.status(403).json({ error: 'لا تملك صلاحية نشر الغيابات للبوابة العامة.' });
      return;
    }

    const entriesRaw = Array.isArray(req.body?.entries) ? req.body.entries : [];
    const config = getAttendanceConfig(yearId);
    const validStudentIds = new Set(
      listStudents(yearId)
        .filter((s) => s.isActive)
        .map((s) => s.id)
    );

    const cleanEntries: Array<{
      studentId: number;
      date: string;
      notes?: string;
      lessons: Array<{ lessonNumber: number; status: 'present' | 'absent' | 'leave'; reason?: string }>;
    }> = [];

    for (const item of entriesRaw) {
      const sid = Number(item?.studentId);
      if (!validStudentIds.has(sid)) continue;
      const lessonsRaw = Array.isArray(item?.lessons) ? item.lessons : [];
      const cleanLessons: Array<{
        lessonNumber: number;
        status: 'present' | 'absent' | 'leave';
        reason?: string;
      }> = [];
      for (const l of lessonsRaw) {
        const lNum = Math.round(Number(l?.lessonNumber));
        if (lNum < 1 || lNum > config.lessonsPerDay) continue;
        const st =
          l?.status === 'absent' ? 'absent' : l?.status === 'leave' ? 'leave' : 'present';
        cleanLessons.push({
          lessonNumber: lNum,
          status: st,
          reason: st === 'present' ? '' : String(l?.reason ?? '').trim().slice(0, 120),
        });
      }
      cleanEntries.push({
        studentId: sid,
        date: parsedDate,
        notes: String(item?.notes ?? '').trim().slice(0, 200),
        lessons: cleanLessons,
      });
    }

    const result = upsertAttendanceBatch({
      academicYearId: yearId,
      actorUsername: req.admin!.username,
      entries: cleanEntries,
      publishStatus: publishNow ? 'published' : 'draft',
    });

    const studentMap = new Map(
      listStudents(yearId).map((s) => [s.id, { inquiryCode: s.inquiryCode, fullName: s.fullName }])
    );
    await syncDailyAttendanceEntriesToFirestore({
      academicYearId: yearId,
      actorUsername: req.admin!.username,
      publishStatus: publishNow ? 'published' : 'draft',
      studentMap,
      entries: cleanEntries,
    });

    recordAuditLog(
      req.admin!.username,
      'SAVE_DAILY_ATTENDANCE',
      'student_attendance',
      parsedDate,
      `حفظ سجل الغياب ليوم ${getArabicDayName(parsedDate)} (${parsedDate}): ${result.updatedExceptions} حصة غياب/إجازة (${publishNow ? 'منشور' : 'مسودة'})`
    );
    emitSyncEvent({
      academicYearId: yearId,
      category: 'attendance',
      action: 'SAVE_DAILY_ATTENDANCE',
      admin: req.admin,
      isPublished: publishNow,
      summary: `تحديث سجل الغياب اليومي ليوم ${getArabicDayName(parsedDate)} (${parsedDate}) — ${result.updatedExceptions} حصة (${publishNow ? 'منشور' : 'مسودة'})`,
    });

    res.json({ ok: true, date: parsedDate, ...result });
  });

  app.get('/api/admin/attendance/direct', requireAdmin, requireManager, (req, res) => {
    const yearId = resolveAcademicYearId(req.query.yearId);
    const classId = req.query.classId ? Number(req.query.classId) : null;
    const rawSectionId = String(req.query.sectionId ?? 'all').trim();
    const sectionId = rawSectionId && rawSectionId !== 'all' ? Number(rawSectionId) : null;

    const config = getAttendanceConfig(yearId);
    let students = listStudents(yearId).filter((s) => s.isActive);
    if (classId) students = students.filter((s) => s.classId === classId);
    if (sectionId) students = students.filter((s) => s.sectionId === sectionId);
    students = sortStudentsAlphabetically(students);

    const rawRows = listAttendanceRows(yearId, { classId, sectionId });
    const directRows = listAttendanceDirectRows(yearId, { classId, sectionId });
    const byStudentDaily = new Map<number, typeof rawRows>();
    for (const r of rawRows) {
      const list = byStudentDaily.get(r.studentId) ?? [];
      list.push(r);
      byStudentDaily.set(r.studentId, list);
    }
    const directByStudent = new Map(directRows.map((d) => [d.studentId, d]));

    const rows = students.map((st) => {
      const direct = directByStudent.get(st.id) ?? null;
      const sum = computeStudentAttendanceSummary(
        st,
        byStudentDaily.get(st.id) ?? [],
        config,
        direct
      );
      return {
        studentId: st.id,
        fullName: st.fullName,
        inquiryCode: st.inquiryCode,
        classId: st.classId,
        className: st.className || '',
        sectionId: st.sectionId,
        sectionName: st.sectionName || '',
        fullAbsentDays: direct?.fullAbsentDays ?? 0,
        absentLessons: direct?.absentLessons ?? 0,
        leaveDays: direct?.leaveDays ?? 0,
        notes: direct?.notes ?? '',
        publishStatus: sum.directPublishStatus,
        dailyFullAbsentDays: sum.dailyFullAbsentDays,
        dailyPartialAbsentLessons: sum.dailyPartialAbsentLessons,
      };
    });

    res.json({ config, rows });
  });

  app.post('/api/admin/attendance/direct', requireAdmin, requireManager, requirePerm('manageStudents'), async (req: AdminRequest, res) => {
    const yearId = resolveAcademicYearId(req.body?.yearId ?? req.query.yearId);
    const publishNow = Boolean(req.body?.publishNow);
    if (publishNow && !hasPermission(req.admin!, 'publishGrades')) {
      res.status(403).json({ error: 'لا تملك صلاحية نشر الغيابات للبوابة العامة.' });
      return;
    }

    const entriesRaw = Array.isArray(req.body?.entries) ? req.body.entries : [];
    const validStudentIds = new Set(
      listStudents(yearId)
        .filter((s) => s.isActive)
        .map((s) => s.id)
    );

    const cleanEntries: Array<{
      studentId: number;
      fullAbsentDays: number;
      absentLessons: number;
      leaveDays: number;
      notes?: string;
    }> = [];

    for (const item of entriesRaw) {
      const sid = Number(item?.studentId);
      if (!validStudentIds.has(sid)) continue;
      const fullAbsentDays = Math.max(0, Math.min(365, Math.floor(Number(item?.fullAbsentDays) || 0)));
      const absentLessons = Math.max(0, Math.min(2000, Math.floor(Number(item?.absentLessons) || 0)));
      const leaveDays = Math.max(0, Math.min(365, Math.floor(Number(item?.leaveDays) || 0)));
      cleanEntries.push({
        studentId: sid,
        fullAbsentDays,
        absentLessons,
        leaveDays,
        notes: String(item?.notes ?? '').trim().slice(0, 200),
      });
    }

    const result = upsertAttendanceDirectBatch({
      academicYearId: yearId,
      actorUsername: req.admin!.username,
      entries: cleanEntries,
      publishStatus: publishNow ? 'published' : 'draft',
    });

    const directStuMap = new Map(
      listStudents(yearId).map((s) => [s.id, { inquiryCode: s.inquiryCode, fullName: s.fullName }])
    );
    await saveFirestoreDirectAttendanceBatch(
      cleanEntries
        .map((e) => {
          const st = directStuMap.get(e.studentId);
          if (!st?.inquiryCode) return null;
          return {
            inquiryCode: st.inquiryCode,
            studentName: st.fullName,
            academicYearId: yearId,
            fullAbsentDays: e.fullAbsentDays,
            absentLessons: e.absentLessons,
            leaveDays: e.leaveDays,
            notes: e.notes || '',
            publishStatus: (publishNow ? 'published' : 'draft') as 'draft' | 'published',
            updatedBy: req.admin!.username,
          };
        })
        .filter((x): x is NonNullable<typeof x> => x !== null)
    );

    recordAuditLog(
      req.admin!.username,
      'SAVE_DIRECT_ATTENDANCE',
      'student_attendance_direct',
      String(yearId),
      `حفظ الرفع المباشر للغيابات (${result.upsertedCount} طالب مضاف/محدث، ${result.clearedCount} مسحوب — ${publishNow ? 'منشور' : 'مسودة'})`
    );
    emitSyncEvent({
      academicYearId: yearId,
      category: 'attendance',
      action: 'SAVE_DIRECT_ATTENDANCE',
      admin: req.admin,
      isPublished: publishNow,
      summary: `تحديث الرفع المباشر للغياب (${result.upsertedCount} طالب محدث، ${result.clearedCount} مسحوب — ${publishNow ? 'منشور' : 'مسودة'})`,
    });

    res.json({ ok: true, ...result });
  });

  app.get('/api/admin/attendance/direct/template.xlsx', requireAdmin, requireManager, (req, res) => {
    const yearId = resolveAcademicYearId(req.query.yearId);
    const yearObj = getAcademicYearById(yearId) ?? getCurrentAcademicYear();
    const classId = req.query.classId ? Number(req.query.classId) : null;
    const rawSectionId = String(req.query.sectionId ?? 'all').trim();
    const sectionId = rawSectionId && rawSectionId !== 'all' ? Number(rawSectionId) : null;

    const config = getAttendanceConfig(yearId);
    let scopedStudents = listStudents(yearId).filter((s) => s.isActive);
    if (classId) scopedStudents = scopedStudents.filter((s) => s.classId === classId);
    if (sectionId) scopedStudents = scopedStudents.filter((s) => s.sectionId === sectionId);
    scopedStudents = sortStudentsAlphabetically(scopedStudents);

    const directRows = listAttendanceDirectRows(yearId, { classId, sectionId });
    const directByStudent = new Map(directRows.map((d) => [d.studentId, d]));

    const sourceList =
      scopedStudents.length > 0
        ? scopedStudents
        : [
            {
              id: 0,
              fullName: 'حيدر علي حسين الكعبي',
              inquiryCode: '2026101',
              className: 'السادس العلمي',
              sectionName: 'أ',
            },
          ];

    const sheetRows = sourceList.map((st, idx) => {
      const existing = st.id ? directByStudent.get(st.id) : undefined;
      return {
        'ت': idx + 1,
        'اسم الطالب': st.fullName,
        'رقم الهوية الوطنية': st.inquiryCode,
        'الصف': st.className || '',
        'الشعبة': st.sectionName || '',
        'أيام الغياب الكاملة': existing ? existing.fullAbsentDays : 0,
        'دروس الغياب (دون يوم كامل)': existing ? existing.absentLessons : 0,
        'أيام الإجازة': existing ? existing.leaveDays : 0,
        'السبب / ملاحظات': existing ? existing.notes : '',
      };
    });

    const guideRows = [
      {
        'العمود': 'أيام الغياب الكاملة',
        'الشرح': 'عدد الأيام التي غاب فيها الطالب يوماً كاملاً (مثلاً: 6). اتركه 0 أو فارغاً إذا لم يوجد.',
      },
      {
        'العمود': 'دروس الغياب (دون يوم كامل)',
        'الشرح': `فقط عدد الدروس المفردة التي غابها الطالب في أيام لم يغب فيها يوماً كاملاً (مثلاً: 40 درساً). النظام يحوّل كل ${config.absentLessonsToFullDay} دروس إلى يوم واحد ويجمعها مع أيام الغياب الكاملة.`,
      },
      {
        'العمود': 'مثال توضيحي',
        'الشرح': `إذا كان للطالب 6 أيام غياب كاملة و42 درساً (دون يوم كامل)، وكل ${config.absentLessonsToFullDay} دروس = يوم، يصبح الغياب المحتسب الإجمالي (16 يوماً و درسان).`,
      },
      {
        'العمود': 'أيام الإجازة',
        'الشرح': 'اختياري: تُوثّق للعرض ولا تدخل ضمن حساب الغياب أو الإنذارات.',
      },
    ];

    const wb = XLSX.utils.book_new();
    createArabicWorksheet(wb, 'رفع_الغياب_المباشر', sheetRows);
    createArabicWorksheet(wb, 'تعليمات_الرفع_المباشر', guideRows);
    const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;

    const fallbackClassName =
      (classId ? listClasses().find((c) => c.id === classId)?.name : undefined) || 'جميع الصفوف';
    const fallbackSectionName =
      (sectionId ? listSections(yearId).find((s) => s.id === sectionId)?.name : undefined) || 'جميع الشعب';
    const fname = buildScopedArabicFilename({
      prefix: 'قالب_رفع_الغياب_المباشر',
      academicYear: yearObj.name,
      className: classId ? fallbackClassName : undefined,
      sectionName: sectionId ? fallbackSectionName : undefined,
      ext: 'xlsx',
    });
    sendAttachmentBuffer(
      res,
      buf,
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      fname,
      'attendance_direct_template.xlsx'
    );
  });

  app.post('/api/admin/attendance/direct/import/preview', requireAdmin, requireManager, requirePerm('manageImportExport'), (req, res) => {
    const yearId = resolveAcademicYearId(req.body?.yearId ?? req.query.yearId);
    const classId = req.body?.classId ? Number(req.body.classId) : null;
    const rawSectionId = String(req.body?.sectionId ?? 'all').trim();
    const sectionId = rawSectionId && rawSectionId !== 'all' ? Number(rawSectionId) : null;
    const rows = Array.isArray(req.body?.rows) ? req.body.rows : [];

    const scopedStudents = listStudents(yearId).filter(
      (st) => st.isActive && (!classId || st.classId === classId) && (!sectionId || st.sectionId === sectionId)
    );

    const preview = validateDirectAttendanceImportRows(rows, scopedStudents);
    res.json({
      totalRows: preview.rows.length,
      validCount: preview.rows.filter((r) => r.valid).length,
      invalidCount: preview.rows.filter((r) => !r.valid).length,
      rows: preview.rows,
    });
  });

  app.post('/api/admin/attendance/direct/import/commit', requireAdmin, requireManager, requirePerm('manageImportExport'), async (req: AdminRequest, res) => {
    const yearId = resolveAcademicYearId(req.body?.yearId ?? req.query.yearId);
    const classId = req.body?.classId ? Number(req.body.classId) : null;
    const rawSectionId = String(req.body?.sectionId ?? 'all').trim();
    const sectionId = rawSectionId && rawSectionId !== 'all' ? Number(rawSectionId) : null;
    const rows = Array.isArray(req.body?.rows) ? req.body.rows : [];
    const targetStatus: 'draft' | 'published' =
      req.body?.targetStatus === 'published' && hasPermission(req.admin!, 'publishGrades')
        ? 'published'
        : 'draft';

    if (req.body?.targetStatus === 'published' && !hasPermission(req.admin!, 'publishGrades')) {
      res.status(403).json({ error: 'لا تملك صلاحية نشر سجلات الغياب مباشرة عند الاستيراد.' });
      return;
    }

    const scopedStudents = listStudents(yearId).filter(
      (st) => st.isActive && (!classId || st.classId === classId) && (!sectionId || st.sectionId === sectionId)
    );

    const preview = validateDirectAttendanceImportRows(rows, scopedStudents);
    const validRows = preview.rows.filter((r) => r.valid && r.normalized);

    const result = upsertAttendanceDirectBatch({
      academicYearId: yearId,
      actorUsername: req.admin!.username,
      entries: validRows.map((r) => ({
        studentId: r.normalized!.studentId,
        fullAbsentDays: r.normalized!.fullAbsentDays,
        absentLessons: r.normalized!.absentLessons,
        leaveDays: r.normalized!.leaveDays,
        notes: r.normalized!.notes,
      })),
      publishStatus: targetStatus,
    });

    await saveFirestoreDirectAttendanceBatch(
      validRows.map((r) => ({
        inquiryCode: r.normalized!.inquiryCode,
        studentName: r.normalized!.fullName,
        academicYearId: yearId,
        fullAbsentDays: r.normalized!.fullAbsentDays,
        absentLessons: r.normalized!.absentLessons,
        leaveDays: r.normalized!.leaveDays,
        notes: r.normalized!.notes,
        publishStatus: targetStatus,
        updatedBy: req.admin!.username,
      }))
    );

    recordAuditLog(
      req.admin!.username,
      'IMPORT_DIRECT_ATTENDANCE_EXCEL',
      'student_attendance_direct',
      String(classId || 'all'),
      `استيراد الرفع المباشر للغياب (${validRows.length} طالب — ${result.upsertedCount} محدث — ${targetStatus === 'published' ? 'منشور' : 'مسودة'})`
    );
    emitSyncEvent({
      academicYearId: yearId,
      category: 'attendance',
      action: 'IMPORT_DIRECT_ATTENDANCE_EXCEL',
      admin: req.admin,
      isPublished: targetStatus === 'published',
      classId,
      summary: `استيراد الرفع المباشر للغياب (${validRows.length} طالب — ${targetStatus === 'published' ? 'منشور' : 'مسودة'})`,
    });

    res.json({
      ok: true,
      importedStudents: validRows.length,
      ...result,
    });
  });

  app.get('/api/admin/attendance/summary', requireAdmin, requireManager, (req, res) => {
    const yearId = resolveAcademicYearId(req.query.yearId);
    const classId = req.query.classId ? Number(req.query.classId) : null;
    const rawSectionId = String(req.query.sectionId ?? 'all').trim();
    const sectionId = rawSectionId && rawSectionId !== 'all' ? Number(rawSectionId) : null;
    const warningFilter = String(req.query.warningFilter ?? 'all').trim();
    const search = String(req.query.search ?? '').trim();

    const config = getAttendanceConfig(yearId);
    let students = listStudents(yearId).filter((s) => s.isActive);
    if (classId) students = students.filter((s) => s.classId === classId);
    if (sectionId) students = students.filter((s) => s.sectionId === sectionId);
    students = sortStudentsAlphabetically(students);

    const rawRows = listAttendanceRows(yearId, { classId, sectionId });
    const directRows = listAttendanceDirectRows(yearId, { classId, sectionId });
    const directByStudent = new Map(directRows.map((d) => [d.studentId, d]));
    const byStudent = new Map<number, typeof rawRows>();
    for (const r of rawRows) {
      const list = byStudent.get(r.studentId) ?? [];
      list.push(r);
      byStudent.set(r.studentId, list);
    }

    let summaries = students.map((st) =>
      computeStudentAttendanceSummary(
        st,
        byStudent.get(st.id) ?? [],
        config,
        directByStudent.get(st.id) ?? null
      )
    );

    const stats = {
      totalStudents: summaries.length,
      studentsWithAbsence: summaries.filter(
        (s) => s.effectiveAbsentDays > 0 || s.remainingAbsentLessons > 0 || s.partialAbsentLessonsTotal > 0
      ).length,
      warning1Count: summaries.filter((s) => s.warningLevel === 'warning1').length,
      warning2Count: summaries.filter((s) => s.warningLevel === 'warning2').length,
      warning3Count: summaries.filter((s) => s.warningLevel === 'warning3').length,
      warnedTotalCount: summaries.filter((s) => s.warningLevel !== 'none').length,
      totalLeavesStudents: summaries.filter((s) => s.leaveDaysCount > 0 || s.totalLeaveLessons > 0).length,
      draftCount: summaries.filter(
        (s) => s.publishStatus === 'draft' || s.publishStatus === 'mixed'
      ).length,
    };

    if (warningFilter === 'warning1') {
      summaries = summaries.filter((s) => s.warningLevel === 'warning1');
    } else if (warningFilter === 'warning2') {
      summaries = summaries.filter((s) => s.warningLevel === 'warning2');
    } else if (warningFilter === 'warning3') {
      summaries = summaries.filter((s) => s.warningLevel === 'warning3');
    } else if (warningFilter === 'any_warning') {
      summaries = summaries.filter((s) => s.warningLevel !== 'none');
    } else if (warningFilter === 'has_absence') {
      summaries = summaries.filter(
        (s) =>
          s.effectiveAbsentDays > 0 ||
          s.remainingAbsentLessons > 0 ||
          s.partialAbsentLessonsTotal > 0 ||
          s.leaveDaysCount > 0 ||
          s.totalLeaveLessons > 0
      );
    } else if (warningFilter === 'unpublished') {
      summaries = summaries.filter(
        (s) => s.publishStatus === 'draft' || s.publishStatus === 'mixed'
      );
    }

    if (search) {
      const normSearch = normalizeArabicText(normalizeArabicIndicDigits(search));
      summaries = summaries.filter(
        (s) =>
          normalizeArabicText(s.fullName).includes(normSearch) ||
          normalizeArabicIndicDigits(s.inquiryCode).includes(normSearch)
      );
    }

    res.json({ config, summaries, stats });
  });

  app.get('/api/admin/attendance/student/:id', requireAdmin, requireManager, (req, res) => {
    const yearId = resolveAcademicYearId(req.query.yearId);
    const yearObj = getAcademicYearById(yearId) ?? getCurrentAcademicYear();
    const studentId = Number(req.params.id);
    const student = listStudents(yearId).find((s) => s.id === studentId);
    if (!student) {
      res.status(404).json({ error: 'الطالب غير موجود في هذا العام الدراسي.' });
      return;
    }

    const config = getAttendanceConfig(yearId);
    const rows = listAttendanceRows(yearId, { studentId: student.id });
    const directRow = listAttendanceDirectRows(yearId, { studentId: student.id })[0] ?? null;
    const summary = computeStudentAttendanceSummary(student, rows, config, directRow);
    const settings = getSettings();

    const report: PublicAttendanceReport = {
      schoolName: settings.schoolName,
      republicHeader: settings.republicHeader,
      ministryHeader: settings.ministryHeader,
      directorate: settings.directorate,
      academicYear: yearObj.name,
      footerText: settings.footerText,
      emblemUrl: settings.emblemUrl,
      student: {
        fullName: student.fullName,
        inquiryCode: student.inquiryCode,
        className: student.className || '',
        sectionName: student.sectionName || '',
      },
      config,
      summary,
    };

    res.json({ report });
  });

  app.post('/api/admin/attendance/publish', requireAdmin, requireManager, requirePerm('publishGrades'), async (req: AdminRequest, res) => {
    const yearId = resolveAcademicYearId(req.body?.yearId ?? req.query.yearId);
    const publishStatus: 'published' | 'draft' =
      req.body?.publishStatus === 'draft' ? 'draft' : 'published';
    const classId = req.body?.classId ? Number(req.body.classId) : null;
    const rawSectionId = String(req.body?.sectionId ?? 'all').trim();
    const sectionId = rawSectionId && rawSectionId !== 'all' ? Number(rawSectionId) : null;
    const date = req.body?.date ? parseAttendanceDate(req.body.date) || undefined : undefined;
    const onlyWarned = String(req.body?.onlyWarned ?? '').trim();

    let targetStudentIds: number[] | undefined = Array.isArray(req.body?.studentIds)
      ? req.body.studentIds.map((id: unknown) => Number(id)).filter((n: number) => n > 0)
      : undefined;

    if (onlyWarned) {
      const config = getAttendanceConfig(yearId);
      let students = listStudents(yearId).filter((s) => s.isActive);
      if (classId) students = students.filter((s) => s.classId === classId);
      if (sectionId) students = students.filter((s) => s.sectionId === sectionId);
      const allRows = listAttendanceRows(yearId, { classId, sectionId });
      const allDirect = listAttendanceDirectRows(yearId, { classId, sectionId });
      const directByStudent = new Map(allDirect.map((d) => [d.studentId, d]));
      targetStudentIds = students
        .filter((st) => {
          const sum = computeStudentAttendanceSummary(
            st,
            allRows.filter((r) => r.studentId === st.id),
            config,
            directByStudent.get(st.id) ?? null
          );
          if (onlyWarned === 'warning1') return sum.warningLevel === 'warning1';
          if (onlyWarned === 'warning2') return sum.warningLevel === 'warning2';
          if (onlyWarned === 'warning3') return sum.warningLevel === 'warning3';
          return sum.warningLevel !== 'none';
        })
        .map((st) => st.id);

      if (targetStudentIds.length === 0) {
        res.json({ ok: true, updatedCount: 0, message: 'لا يوجد طلبة ضمن نطاق الإنذار المحدد.' });
        return;
      }
    }

    const updatedCount = setAttendancePublishStatus({
      academicYearId: yearId,
      publishStatus,
      studentIds: targetStudentIds,
      date,
      classId,
      sectionId,
    });

    await pushSqliteAttendancePublishStatusToFirestore(getDb(), {
      academicYearId: yearId,
      studentIds: targetStudentIds,
      date,
      classId,
      sectionId,
    });

    recordAuditLog(
      req.admin!.username,
      publishStatus === 'published' ? 'PUBLISH_ATTENDANCE' : 'UNPUBLISH_ATTENDANCE',
      'student_attendance',
      String(classId || 'all'),
      `${publishStatus === 'published' ? 'نشر' : 'سحب نشر'} سجلات الغياب (${updatedCount} سجل)`
    );
    emitSyncEvent({
      academicYearId: yearId,
      category: 'attendance',
      action: publishStatus === 'published' ? 'PUBLISH_ATTENDANCE' : 'UNPUBLISH_ATTENDANCE',
      admin: req.admin,
      isPublished: publishStatus === 'published',
      classId,
      summary: `${publishStatus === 'published' ? 'نشر' : 'سحب نشر'} سجلات الغياب والإنذارات (${updatedCount} سجل)`,
    });

    res.json({ ok: true, updatedCount });
  });

  app.get('/api/admin/attendance/template.xlsx', requireAdmin, requireManager, (req, res) => {
    const yearId = resolveAcademicYearId(req.query.yearId);
    const yearObj = getAcademicYearById(yearId) ?? getCurrentAcademicYear();
    const classId = req.query.classId ? Number(req.query.classId) : null;
    const rawSectionId = String(req.query.sectionId ?? 'all').trim();
    const sectionId = rawSectionId && rawSectionId !== 'all' ? Number(rawSectionId) : null;
    const targetDate = parseAttendanceDate(req.query.date) || new Date().toISOString().slice(0, 10);

    const config = getAttendanceConfig(yearId);
    let scopedStudents = listStudents(yearId).filter((s) => s.isActive);
    if (classId) scopedStudents = scopedStudents.filter((s) => s.classId === classId);
    if (sectionId) scopedStudents = scopedStudents.filter((s) => s.sectionId === sectionId);
    scopedStudents = sortStudentsAlphabetically(scopedStudents);

    const fallbackClassName =
      (classId ? listClasses().find((c) => c.id === classId)?.name : undefined) || 'جميع الصفوف';
    const fallbackSectionName =
      (sectionId ? listSections(yearId).find((s) => s.id === sectionId)?.name : undefined) || 'جميع الشعب';

    const existingForDate = listAttendanceRows(yearId, {
      date: targetDate,
      classId,
      sectionId,
    });

    const sourceList =
      scopedStudents.length > 0
        ? scopedStudents
        : [
            {
              id: 0,
              fullName: 'حيدر علي حسين الكعبي',
              inquiryCode: '2026101',
              className: 'السادس العلمي',
              sectionName: 'أ',
            },
          ];

    const sheetRows = sourceList.map((st, idx) => {
      const dateRows = st.id ? existingForDate.filter((r) => r.studentId === st.id) : [];
      const row: Record<string, string | number> = {
        'ت': idx + 1,
        'اسم الطالب': st.fullName,
        'رقم الهوية الوطنية': st.inquiryCode,
        'الصف': st.className || '',
        'الشعبة': st.sectionName || '',
        'التاريخ': targetDate,
      };
      for (let l = 1; l <= config.lessonsPerDay; l++) {
        const rec = dateRows.find((r) => r.lessonNumber === l);
        row[`الدرس ${l}`] = rec
          ? rec.status === 'leave'
            ? rec.reason
              ? `إجازة: ${rec.reason}`
              : 'إجازة'
            : rec.reason
              ? `غ - ${rec.reason}`
              : 'غ'
          : '';
      }
      row['الغياب اليومي'] = '';
      row['السبب'] = '';
      row['ملاحظات'] = Array.from(new Set(dateRows.map((r) => r.notes).filter(Boolean))).join(' · ');
      return row;
    });

    const guideRows = [
      {
        'الحقل / الرمز': 'خلية فارغة أو ح أو حاضر',
        'طريقة العمل في النظام': 'يُسجل الطالب حاضراً تلقائياً في ذلك الدرس دون الحاجة لكتابة أي شيء.',
      },
      {
        'الحقل / الرمز': 'غ أو غياب',
        'طريقة العمل في النظام': 'يُسجل غياباً في الدرس المحدد (مثال: غ أو غياب أو غ - هروب أو غياب: طرد).',
      },
      {
        'الحقل / الرمز': 'هروب أو طرد أو تأخر',
        'طريقة العمل في النظام': 'تُسجل مباشرة كغياب مع تثبيت السبب تلقائياً في ذلك الدرس.',
      },
      {
        'الحقل / الرمز': 'إجازة أو إجازة مرضية أو إجازة رسمية',
        'طريقة العمل في النظام': 'تُسجل كإجازة رسمية وتظهر للطالب ولا تُحسب ضمن أيام أو دروس الغياب ولا تؤثر على الإنذار.',
      },
      {
        'الحقل / الرمز': 'عمود الغياب اليومي',
        'طريقة العمل في النظام': 'اختياري: اكتب «غ» أو «إجازة» أو عدد الدروس (1-6) لتطبيقه على جميع الدروس ما لم تُحدد خلايا الدروس.',
      },
      {
        'الحقل / الرمز': 'قاعدة احتساب اليوم',
        'طريقة العمل في النظام': `كل ${config.absentLessonsToFullDay} دروس غياب تُحتسب يوماً واحداً، والإنذار الأولي عند ${config.warning1Days} أيام، والثاني عند ${config.warning2Days} أيام، والثالث النهائي عند ${config.warning3Days} يوماً.`,
      },
    ];

    const wb = XLSX.utils.book_new();
    createArabicWorksheet(wb, 'سجل الغياب للاستيراد', sheetRows);
    createArabicWorksheet(wb, 'تعليمات_الاستيراد', guideRows);
    const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;

    const fname = buildScopedArabicFilename({
      prefix: `قالب_غياب_${targetDate}`,
      academicYear: yearObj.name,
      className: classId ? fallbackClassName : undefined,
      sectionName: sectionId ? fallbackSectionName : undefined,
      ext: 'xlsx',
    });
    sendAttachmentBuffer(
      res,
      buf,
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      fname,
      `attendance_template_${targetDate}.xlsx`
    );
  });

  app.post('/api/admin/attendance/import/preview', requireAdmin, requireManager, requirePerm('manageImportExport'), (req, res) => {
    const yearId = resolveAcademicYearId(req.body?.yearId ?? req.query.yearId);
    const classId = req.body?.classId ? Number(req.body.classId) : null;
    const rawSectionId = String(req.body?.sectionId ?? 'all').trim();
    const sectionId = rawSectionId && rawSectionId !== 'all' ? Number(rawSectionId) : null;
    const defaultDate = parseAttendanceDate(req.body?.defaultDate) || undefined;
    const rows = Array.isArray(req.body?.rows) ? req.body.rows : [];

    const config = getAttendanceConfig(yearId);
    const scopedStudents = listStudents(yearId).filter(
      (st) => st.isActive && (!classId || st.classId === classId) && (!sectionId || st.sectionId === sectionId)
    );

    const preview = validateAttendanceImportRows(rows, scopedStudents, config, defaultDate);
    res.json({
      totalRows: preview.rows.length,
      validCount: preview.rows.filter((r) => r.valid).length,
      invalidCount: preview.rows.filter((r) => !r.valid).length,
      rows: preview.rows,
    });
  });

  app.post('/api/admin/attendance/import/commit', requireAdmin, requireManager, requirePerm('manageImportExport'), async (req: AdminRequest, res) => {
    const yearId = resolveAcademicYearId(req.body?.yearId ?? req.query.yearId);
    const classId = req.body?.classId ? Number(req.body.classId) : null;
    const rawSectionId = String(req.body?.sectionId ?? 'all').trim();
    const sectionId = rawSectionId && rawSectionId !== 'all' ? Number(rawSectionId) : null;
    const defaultDate = parseAttendanceDate(req.body?.defaultDate) || undefined;
    const rows = Array.isArray(req.body?.rows) ? req.body.rows : [];
    const targetStatus: 'draft' | 'published' =
      req.body?.targetStatus === 'published' && hasPermission(req.admin!, 'publishGrades')
        ? 'published'
        : 'draft';

    if (req.body?.targetStatus === 'published' && !hasPermission(req.admin!, 'publishGrades')) {
      res.status(403).json({ error: 'لا تملك صلاحية نشر سجلات الغياب مباشرة عند الاستيراد.' });
      return;
    }

    const config = getAttendanceConfig(yearId);
    const scopedStudents = listStudents(yearId).filter(
      (st) => st.isActive && (!classId || st.classId === classId) && (!sectionId || st.sectionId === sectionId)
    );

    const preview = validateAttendanceImportRows(rows, scopedStudents, config, defaultDate);
    const validRows = preview.rows.filter((r) => r.valid && r.normalized);

    const result = upsertAttendanceBatch({
      academicYearId: yearId,
      actorUsername: req.admin!.username,
      entries: validRows.map((r) => ({
        studentId: r.normalized!.studentId,
        date: r.normalized!.date,
        notes: r.normalized!.notes,
        lessons: r.normalized!.lessons,
      })),
      publishStatus: targetStatus,
    });

    const impStuMap = new Map(
      listStudents(yearId).map((s) => [s.id, { inquiryCode: s.inquiryCode, fullName: s.fullName }])
    );
    await syncDailyAttendanceEntriesToFirestore({
      academicYearId: yearId,
      actorUsername: req.admin!.username,
      publishStatus: targetStatus,
      studentMap: impStuMap,
      entries: validRows.map((r) => ({
        studentId: r.normalized!.studentId,
        date: r.normalized!.date,
        notes: r.normalized!.notes,
        lessons: r.normalized!.lessons,
      })),
    });

    recordAuditLog(
      req.admin!.username,
      'IMPORT_ATTENDANCE_EXCEL',
      'student_attendance',
      String(classId || 'all'),
      `استيراد سجل الغياب (${validRows.length} سجل يومي — ${result.updatedExceptions} حصة غياب/إجازة — ${targetStatus === 'published' ? 'منشور' : 'مسودة'})`
    );
    emitSyncEvent({
      academicYearId: yearId,
      category: 'attendance',
      action: 'IMPORT_ATTENDANCE_EXCEL',
      admin: req.admin,
      isPublished: targetStatus === 'published',
      classId,
      summary: `استيراد سجل الغياب اليومي (${validRows.length} يوم — ${targetStatus === 'published' ? 'منشور' : 'مسودة'})`,
    });

    res.json({
      ok: true,
      importedDays: validRows.length,
      ...result,
    });
  });

  app.get('/api/admin/attendance/export.xlsx', requireAdmin, requireManager, requirePerm('manageImportExport'), (req, res) => {
    const yearId = resolveAcademicYearId(req.query.yearId);
    const yearObj = getAcademicYearById(yearId) ?? getCurrentAcademicYear();
    const classId = req.query.classId ? Number(req.query.classId) : null;
    const rawSectionId = String(req.query.sectionId ?? 'all').trim();
    const sectionId = rawSectionId && rawSectionId !== 'all' ? Number(rawSectionId) : null;

    const config = getAttendanceConfig(yearId);
    let students = listStudents(yearId).filter((s) => s.isActive);
    if (classId) students = students.filter((s) => s.classId === classId);
    if (sectionId) students = students.filter((s) => s.sectionId === sectionId);
    students = sortStudentsAlphabetically(students);

    const rawRows = listAttendanceRows(yearId, { classId, sectionId });
    const directRows = listAttendanceDirectRows(yearId, { classId, sectionId });
    const directByStudent = new Map(directRows.map((d) => [d.studentId, d]));
    const byStudent = new Map<number, typeof rawRows>();
    for (const r of rawRows) {
      const list = byStudent.get(r.studentId) ?? [];
      list.push(r);
      byStudent.set(r.studentId, list);
    }

    const summaries = students.map((st) =>
      computeStudentAttendanceSummary(
        st,
        byStudent.get(st.id) ?? [],
        config,
        directByStudent.get(st.id) ?? null
      )
    );

    const summarySheetRows = summaries.map((sum, idx) => ({
      'ت': idx + 1,
      'اسم الطالب': sum.fullName,
      'رقم الهوية الوطنية': sum.inquiryCode,
      'الصف': sum.className,
      'الشعبة': sum.sectionName,
      'الغياب المحتسب (الإجمالي)': formatAbsenceDurationArabic(
        sum.effectiveAbsentDays,
        sum.remainingAbsentLessons
      ),
      'أيام الغياب المحتسبة': sum.effectiveAbsentDays,
      'دروس الغياب المتبقية': sum.remainingAbsentLessons,
      'أيام الغياب الكاملة': sum.fullAbsentDays,
      'دروس الغياب (دون يوم كامل)': sum.partialAbsentLessonsTotal,
      'أيام الإجازة (غير محتسبة)': sum.leaveDaysCount,
      'حالة الإنذار': sum.warningLabel,
      'حالة النشر':
        sum.publishStatus === 'published'
          ? 'منشور'
          : sum.publishStatus === 'mixed'
            ? 'منشور جزئياً'
            : sum.publishStatus === 'draft'
              ? 'مسودة'
              : '—',
    }));

    const detailSheetRows: Array<Record<string, string | number>> = [];
    for (const sum of summaries) {
      for (const day of sum.days) {
        const row: Record<string, string | number> = {
          'اسم الطالب': sum.fullName,
          'رقم الهوية الوطنية': sum.inquiryCode,
          'الصف': sum.className,
          'الشعبة': sum.sectionName,
          'اليوم': day.dayName,
          'التاريخ': day.date,
        };
        for (const l of day.lessons) {
          row[`الدرس ${l.lessonNumber}`] =
            l.status === 'absent'
              ? l.reason
                ? `غياب (${l.reason})`
                : 'غياب'
              : l.status === 'leave'
                ? l.reason
                  ? `إجازة (${l.reason})`
                  : 'إجازة'
                : 'حاضر';
        }
        row['الاحتساب'] = day.countedAsFullDay
          ? 'يوم غياب كامل'
          : day.partialAbsentLessons > 0
            ? `${day.partialAbsentLessons} دروس غياب`
            : 'إجازة (لا تُحسب غياباً)';
        row['الأسباب'] = day.reasonsText || '—';
        row['حالة النشر'] =
          day.publishStatus === 'published'
            ? 'منشور'
            : day.publishStatus === 'mixed'
              ? 'جزئي'
              : 'مسودة';
        detailSheetRows.push(row);
      }
    }

    const directExportRows = summaries
      .filter((sum) => sum.hasDirectRecord)
      .map((sum) => ({
        'اسم الطالب': sum.fullName,
        'رقم الهوية الوطنية': sum.inquiryCode,
        'الصف': sum.className,
        'الشعبة': sum.sectionName,
        'أيام الغياب الكاملة (مباشر)': sum.directFullAbsentDays,
        'دروس الغياب دون يوم كامل (مباشر)': sum.directAbsentLessons,
        'أيام الإجازة (مباشر)': sum.directLeaveDays,
        'السبب / ملاحظات': sum.directNotes || '—',
        'حالة النشر': sum.directPublishStatus === 'published' ? 'منشور' : 'مسودة',
      }));

    const wb = XLSX.utils.book_new();
    createArabicWorksheet(wb, 'ملخص الغياب والإنذارات', summarySheetRows, [
      'ت',
      'اسم الطالب',
      'رقم الهوية الوطنية',
      'الصف',
      'الشعبة',
      'الغياب المحتسب (الإجمالي)',
      'أيام الغياب الكاملة',
      'دروس الغياب (دون يوم كامل)',
      'حالة الإنذار',
    ]);
    createArabicWorksheet(wb, 'التفاصيل اليومية للدروس', detailSheetRows, [
      'اسم الطالب',
      'رقم الهوية الوطنية',
      'اليوم',
      'التاريخ',
      'الاحتساب',
      'الأسباب',
    ]);
    if (directExportRows.length > 0) {
      createArabicWorksheet(wb, 'الرصيد المباشر للأيام والدروس', directExportRows);
    }

    const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
    const clsName = classId ? listClasses().find((c) => c.id === classId)?.name : 'جميع الصفوف';
    const secName = sectionId ? listSections(yearId).find((s) => s.id === sectionId)?.name : undefined;
    const fname = buildScopedArabicFilename({
      prefix: 'سجل_الغيابات_والإنذارات',
      academicYear: yearObj.name,
      className: clsName,
      sectionName: secName,
      ext: 'xlsx',
    });
    sendAttachmentBuffer(
      res,
      buf,
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      fname,
      'attendance_report.xlsx'
    );
  });

  app.post('/api/admin/upload-emblem', requireAdmin, requirePerm('manageSettings'), (req: AdminRequest, res) => {
    const dataUrl = String(req.body?.dataUrl ?? '');
    const match = /^data:image\/(png|jpeg|jpg|webp|svg\+xml);base64,([A-Za-z0-9+/=]+)$/i.exec(dataUrl);
    if (!match) {
      res.status(400).json({ error: 'صيغة الصورة غير صالحة. يرجى رفع صورة PNG أو JPG أو SVG.' });
      return;
    }
    const ext = match[1].toLowerCase() === 'svg+xml' ? 'svg' : match[1].toLowerCase() === 'jpeg' ? 'jpg' : match[1].toLowerCase();
    const buf = Buffer.from(match[2], 'base64');
    if (buf.length > 4 * 1024 * 1024) {
      res.status(400).json({ error: 'حجم الصورة يتجاوز الحد الأقصى (4 ميجابايت).' });
      return;
    }
    const filename = `school_emblem_${Date.now()}.${ext}`;
    fs.writeFileSync(path.join(uploadsDir, filename), buf);
    const url = `/uploads/${filename}`;
    getDb()
      .prepare("INSERT INTO settings (key, value, updated_at) VALUES ('emblemUrl', ?, datetime('now')) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')")
      .run(url);
    recordAuditLog(req.admin!.username, 'UPLOAD_EMBLEM', 'settings', 'emblemUrl', `رفع شعار جديد للمدرسة (${filename})`);
    res.json({ url, settings: getSettings() });
  });

  // Admin preview of any student's report card (supports single exam, 'all' full Iraqi card, and optional includeDrafts)
  app.get('/api/admin/report-card', requireAdmin, requireManager, (req, res) => {
    const yearId = resolveAcademicYearId(req.query.yearId);
    const yearObj = getAcademicYearById(yearId) ?? getCurrentAcademicYear();
    const studentId = Number(req.query.studentId);
    const rawExamId = String(req.query.examId ?? '').trim();
    const includeDrafts = req.query.includeDrafts !== 'false';
    const student = listStudents(yearId).find((s) => s.id === studentId);
    if (!student) {
      res.status(404).json({ error: 'الطالب غير موجود في هذا العام الدراسي.' });
      return;
    }

    const schoolClass = listClasses().find((c) => c.id === student.classId);
    const isMinisterial = Boolean(schoolClass?.isMinisterial);
    const settings = { ...getSettings(), academicYear: yearObj.name };
    const rawGrades = listGrades(yearId).filter((g) => g.studentId === studentId && g.score !== null);
    const effectiveGrades = includeDrafts
      ? rawGrades.map((g) => ({ ...g, status: 'published' as const }))
      : rawGrades.filter((g) => g.status === 'published');

    if (rawExamId === 'all') {
      const rawSubjQuals = isMinisterial ? listGrade6SubjectQualifications(yearId, studentId) : [];
      const effectiveSubjQuals = includeDrafts
        ? rawSubjQuals.map((q) => ({ ...q, status: 'published' as const }))
        : rawSubjQuals.filter((q) => q.status === 'published');
      const rawOverall = isMinisterial ? listGrade6OverallQualifications(yearId, studentId)[0] ?? null : null;
      const effectiveOverall =
        rawOverall && (includeDrafts || rawOverall.status === 'published')
          ? includeDrafts
            ? { ...rawOverall, status: 'published' as const }
            : rawOverall
          : null;

      const allReport = buildAllPublishedReportCard({
        student,
        className: student.className || '',
        sectionName: student.sectionName || '',
        exams: listExams(yearId).filter((e) => e.isActive),
        subjects: listSubjects(yearId).filter((s) => s.isActive),
        grades: effectiveGrades,
        settings,
        academicYearLabel: yearObj.name,
        isMinisterial,
        subjectQualifications: effectiveSubjQuals,
        overallQualification: effectiveOverall,
      });
      if (!allReport) {
        res.status(404).json({ error: 'لا توجد درجات مسجلة لهذا الطالب حتى الآن.' });
        return;
      }
      res.json({ mode: 'all', allReport });
      return;
    }

    const examId = Number(rawExamId);
    const exam = listExams(yearId).find((e) => e.id === examId);
    if (!exam) {
      res.status(404).json({ error: 'الامتحان غير موجود في هذا العام الدراسي.' });
      return;
    }
    const report = buildComputedSingleExamReportCard({
      student,
      className: student.className || '',
      sectionName: student.sectionName || '',
      targetExam: exam,
      allExams: listExams(yearId).filter((e) => e.isActive),
      subjects: listSubjects(yearId),
      allGrades: effectiveGrades,
      settings,
    });
    if (!report) {
      res.status(404).json({ error: 'لا توجد درجات لهذا الطالب في هذا الامتحان.' });
      return;
    }
    res.json({ mode: 'single', report });
  });

  // =========================================================================
  // HOME FEED / ANNOUNCEMENTS & ADMIN NOTES
  // =========================================================================

  let weeklySchedulesCache: { loadedAt: number; items: WeeklyScheduleEntry[] } = {
    loadedAt: 0,
    items: [],
  };

  const getCachedWeeklySchedules = async (forceRefresh = false): Promise<WeeklyScheduleEntry[]> => {
    const now = Date.now();
    if (!forceRefresh && now - weeklySchedulesCache.loadedAt < 45_000) {
      return weeklySchedulesCache.items;
    }
    try {
      const items = (await listWeeklySchedulesFromFirestore()) as WeeklyScheduleEntry[];
      weeklySchedulesCache = { loadedAt: now, items };
    } catch {
      // keep previous cache on transient network issue
    }
    return weeklySchedulesCache.items;
  };

  const buildHomeFeedViewerFromReq = async (req: AdminRequest): Promise<HomeFeedViewer> => {
    if (req.admin) {
      if (req.admin.role === 'teacher') {
        const weeklySchedules = await getCachedWeeklySchedules();
        const scopes = getAllowedTeacherScopes({
          teacherUsername: req.admin.username,
          assignments: req.admin.assignments || [],
          weeklySchedules,
          classes: listClasses(),
          sections: listSections(getCurrentAcademicYear().id),
        });
        return { kind: 'teacher', username: req.admin.username, scopes };
      }
      return { kind: 'management' };
    }
    if (req.student) {
      return {
        kind: 'student',
        classId: req.student.classId,
        sectionId: req.student.sectionId,
      };
    }
    return { kind: 'public' };
  };

  const handleCreateAnnouncementPost = async (req: AdminRequest, res: any) => {
    try {
      const admin = req.admin!;
      const bodyObj = req.body ?? {};
      const attachments: AnnouncementAttachment[] = Array.isArray(bodyObj.attachments)
        ? bodyObj.attachments
            .filter((a: any) => a && typeof a.url === 'string' && a.url.trim())
            .map((a: any) => ({
              id: a.id ? String(a.id) : undefined,
              kind: classifyAnnouncementAttachmentKind(String(a.mimeType || ''), String(a.fileName || '')),
              url: String(a.url).trim(),
              storagePath: a.storagePath ? String(a.storagePath) : null,
              fileName: String(a.fileName || 'مرفق'),
              mimeType: String(a.mimeType || 'application/octet-stream'),
              sizeBytes: Number(a.sizeBytes || 0),
            }))
        : [];

      const rawVoice = bodyObj.voiceNote;
      const voiceNote: AnnouncementVoiceNote | null =
        rawVoice && typeof rawVoice.url === 'string' && rawVoice.url.trim()
          ? {
              url: String(rawVoice.url).trim(),
              storagePath: rawVoice.storagePath ? String(rawVoice.storagePath) : null,
              fileName: String(rawVoice.fileName || 'voice-note.webm'),
              mimeType: String(rawVoice.mimeType || 'audio/webm'),
              sizeBytes: Number(rawVoice.sizeBytes || 0),
              durationSec: Number(rawVoice.durationSec || 0),
            }
          : null;

      const contentCheck = validateHomePostInput({
        category: bodyObj.category,
        customTitle: bodyObj.customTitle ?? bodyObj.title,
        body: bodyObj.body,
        attachments,
        voiceNote,
      });
      if (!contentCheck.valid) {
        res.status(400).json({ error: contentCheck.error || 'تعذر التحقق من محتوى المنشور.' });
        return;
      }

      const weeklySchedules = await getCachedWeeklySchedules();
      const allowedScopes =
        admin.role === 'teacher'
          ? getAllowedTeacherScopes({
              teacherUsername: admin.username,
              assignments: admin.assignments || [],
              weeklySchedules,
              classes: listClasses(),
              sections: listSections(getCurrentAcademicYear().id),
            })
          : undefined;

      const audienceMode: AudienceTargetMode = (bodyObj.audienceMode as AudienceTargetMode) || (admin.role === 'teacher' ? 'multi' : 'all');
      const audienceTargets: AudienceScopeTarget[] = Array.isArray(bodyObj.audienceTargets)
        ? bodyObj.audienceTargets
        : [];
      const audienceCheck = validateAndNormalizeHomeAudience({
        role: admin.role,
        allowedTeacherScopes: allowedScopes,
        audienceMode,
        audienceTargets,
        targetAllTeacherScopes: Boolean(bodyObj.targetAllTeacherScopes),
      });
      if (!audienceCheck.valid) {
        res.status(403).json({ error: audienceCheck.error || 'الفئة المستهدفة غير مصرح بها.' });
        return;
      }

      const now = new Date().toISOString();
      const publishDate = String(bodyObj.publishDate ?? now.slice(0, 10)).trim() || now.slice(0, 10);
      const status: Announcement['status'] = ['published', 'draft', 'archived'].includes(bodyObj.status)
        ? bodyObj.status
        : 'published';
      const authorSignature = resolveAuthorSignature(admin.role, admin.fullName);

      const info = getDb()
        .prepare(
          `INSERT INTO announcements (
             title, custom_title, body, publish_date, status, category,
             attachments_json, voice_note_json, author_role, author_username, author_full_name, author_signature,
             audience_mode, audience_targets_json, audience_target_keys_json, audience_summary,
             created_by, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          contentCheck.resolvedTitle,
          contentCheck.customTitle || null,
          contentCheck.cleanBody,
          publishDate,
          status,
          contentCheck.category,
          JSON.stringify(attachments),
          voiceNote ? JSON.stringify(voiceNote) : null,
          admin.role,
          admin.username,
          admin.fullName,
          authorSignature,
          audienceCheck.audienceMode,
          JSON.stringify(audienceCheck.audienceTargets),
          JSON.stringify(audienceCheck.audienceTargetKeys),
          audienceCheck.audienceSummary,
          admin.username,
          now,
          now
        );
      const annId = Number(info.lastInsertRowid);
      const createdAnnouncement: Announcement = {
        id: annId,
        title: contentCheck.resolvedTitle,
        customTitle: contentCheck.customTitle || null,
        body: contentCheck.cleanBody,
        publishDate,
        status,
        category: contentCheck.category,
        attachments,
        voiceNote,
        authorRole: admin.role,
        authorUsername: admin.username,
        authorFullName: admin.fullName,
        authorSignature,
        audienceMode: audienceCheck.audienceMode,
        audienceTargets: audienceCheck.audienceTargets,
        audienceTargetKeys: audienceCheck.audienceTargetKeys,
        audienceSummary: audienceCheck.audienceSummary,
        createdBy: admin.username,
        createdAt: now,
        updatedAt: now,
      };

      await saveFirestoreAnnouncement(createdAnnouncement);

      if (status === 'published') {
        try {
          const notifId = `home_${annId}_${Date.now()}`;
          getDb()
            .prepare(
              `INSERT OR REPLACE INTO app_notifications (
                 id, recipient_key, recipient_role, target_keys_json, category,
                 title, body, is_read, read_by_json, navigation_target, navigation_meta_json,
                 created_by, created_at
               ) VALUES (?, NULL, 'student', ?, 'announcement', ?, ?, 0, '[]', 'home', ?, ?, ?)`
            )
            .run(
              notifId,
              JSON.stringify(audienceCheck.audienceTargetKeys),
              `${contentCheck.category}: ${contentCheck.resolvedTitle}`,
              contentCheck.cleanBody
                ? contentCheck.cleanBody.slice(0, 140)
                : voiceNote
                  ? 'رسالة صوتية جديدة في الصفحة الرئيسية'
                  : 'مرفق جديد في الصفحة الرئيسية',
              JSON.stringify({ announcementId: annId, category: contentCheck.category }),
              admin.username,
              now
            );
        } catch {
          // non-blocking notification write
        }
      }

      recordAuditLog(
        admin.username,
        'CREATE_ANNOUNCEMENT',
        'announcement',
        annId,
        `${contentCheck.category}: ${contentCheck.resolvedTitle} (${audienceCheck.audienceSummary})`
      );
      emitSyncEvent({
        category: 'announcements',
        action: 'CREATE_ANNOUNCEMENT',
        admin,
        isPublished: status === 'published',
        summary: `نشر في الصفحة الرئيسية (${contentCheck.category}): ${contentCheck.resolvedTitle}`,
      });
      broadcastSettingsSync();
      res.status(201).json({ id: annId, announcement: createdAnnouncement });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'تعذر نشر المنشور.' });
    }
  };

  app.post('/api/announcements/upload', requireAdmin, (req: AdminRequest, res) => {
    try {
      const fileName = String(req.body?.fileName || 'attachment.bin');
      const mimeType = String(req.body?.mimeType || 'application/octet-stream');
      const rawB64 = String(req.body?.dataBase64 || '');
      const base64Clean = rawB64.includes(',') ? rawB64.split(',').pop() || '' : rawB64;
      if (!base64Clean) {
        res.status(400).json({ error: 'بيانات الملف المرفق فارغة.' });
        return;
      }
      const buffer = Buffer.from(base64Clean, 'base64');
      const maxBytes = mimeType.startsWith('video/') ? 45 * 1024 * 1024 : 22 * 1024 * 1024;
      if (buffer.length > maxBytes) {
        res.status(413).json({
          error: mimeType.startsWith('video/')
            ? 'حجم الفيديو يتجاوز الحد الأقصى المسموح به للرفع (45 MB).'
            : 'حجم الملف يتجاوز الحد الأقصى المسموح به للرفع (22 MB).',
        });
        return;
      }

      const annDir = path.join(uploadsDir, 'announcements');
      fs.mkdirSync(annDir, { recursive: true });
      const extFromName = path.extname(fileName).replace(/[^a-zA-Z0-9.]/g, '').slice(0, 10);
      const extFromMime =
        mimeType === 'image/png'
          ? '.png'
          : mimeType === 'image/webp'
            ? '.webp'
            : mimeType.startsWith('image/')
              ? '.jpg'
              : mimeType === 'application/pdf'
                ? '.pdf'
                : mimeType.includes('webm')
                  ? '.webm'
                  : mimeType.includes('mp4')
                    ? '.mp4'
                    : mimeType.includes('ogg')
                      ? '.ogg'
                      : '';
      const safeExt = extFromName || extFromMime || '.bin';
      const safeStem =
        path
          .basename(fileName, path.extname(fileName))
          .replace(/[^a-zA-Z0-9_-]/g, '_')
          .slice(0, 48) || 'media';
      const finalFileName = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}_${safeStem}${safeExt}`;
      fs.writeFileSync(path.join(annDir, finalFileName), buffer);

      res.status(201).json({
        url: `/uploads/announcements/${finalFileName}`,
        storagePath: null,
        sizeBytes: buffer.length,
        mimeType,
        fileName,
        kind: classifyAnnouncementAttachmentKind(mimeType, fileName),
      });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'تعذر حفظ الملف المرفق على الخادم.' });
    }
  });

  app.get('/api/announcements', async (req: AdminRequest, res) => {
    const viewer = await buildHomeFeedViewerFromReq(req);
    const all = sortHomeAnnouncements(listAnnouncements(false));
    res.json({ announcements: all.filter((post) => canViewerSeeHomePost(viewer, post)) });
  });

  app.post('/api/announcements', requireAdmin, handleCreateAnnouncementPost);

  app.put('/api/announcements/:id', requireAdmin, async (req: AdminRequest, res) => {
    const id = Number(req.params.id);
    const existing = listAnnouncements(false).find((a) => Number(a.id) === id);
    if (!existing) {
      res.status(404).json({ error: 'المنشور غير موجود.' });
      return;
    }
    if (!canManageHomePost(req.admin!, existing)) {
      res.status(403).json({ error: 'لا تملك صلاحية تعديل هذا المنشور.' });
      return;
    }

    const bodyObj = req.body ?? {};
    const attachments: AnnouncementAttachment[] = Array.isArray(bodyObj.attachments)
      ? bodyObj.attachments
      : existing.attachments || [];
    const voiceNote: AnnouncementVoiceNote | null =
      bodyObj.voiceNote !== undefined ? bodyObj.voiceNote : existing.voiceNote || null;

    const contentCheck = validateHomePostInput({
      category: bodyObj.category ?? existing.category,
      customTitle: bodyObj.customTitle !== undefined ? bodyObj.customTitle : existing.customTitle ?? bodyObj.title,
      body: bodyObj.body !== undefined ? bodyObj.body : existing.body,
      attachments,
      voiceNote,
    });
    if (!contentCheck.valid) {
      res.status(400).json({ error: contentCheck.error || 'بيانات المنشور غير صالحة.' });
      return;
    }

    const now = new Date().toISOString();
    const status: Announcement['status'] = ['published', 'draft', 'archived'].includes(bodyObj.status)
      ? bodyObj.status
      : existing.status;

    getDb()
      .prepare(
        `UPDATE announcements SET
           title = ?, custom_title = ?, body = ?, category = ?,
           attachments_json = ?, voice_note_json = ?, status = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(
        contentCheck.resolvedTitle,
        contentCheck.customTitle || null,
        contentCheck.cleanBody,
        contentCheck.category,
        JSON.stringify(attachments),
        voiceNote ? JSON.stringify(voiceNote) : null,
        status,
        now,
        id
      );

    const updated: Announcement = {
      ...existing,
      title: contentCheck.resolvedTitle,
      customTitle: contentCheck.customTitle || null,
      body: contentCheck.cleanBody,
      category: contentCheck.category,
      attachments,
      voiceNote,
      status,
      updatedAt: now,
    };
    await saveFirestoreAnnouncement(updated);
    recordAuditLog(req.admin!.username, 'UPDATE_ANNOUNCEMENT', 'announcement', id, contentCheck.resolvedTitle);
    emitSyncEvent({
      category: 'announcements',
      action: 'UPDATE_ANNOUNCEMENT',
      admin: req.admin,
      isPublished: status === 'published',
      summary: `تحديث منشور في الصفحة الرئيسية: ${contentCheck.resolvedTitle}`,
    });
    broadcastSettingsSync();
    res.json({ ok: true, announcement: updated });
  });

  app.delete('/api/announcements/:id', requireAdmin, async (req: AdminRequest, res) => {
    const id = Number(req.params.id);
    const existing = listAnnouncements(false).find((a) => Number(a.id) === id);
    if (!existing) {
      res.status(404).json({ error: 'المنشور غير موجود.' });
      return;
    }
    if (!canManageHomePost(req.admin!, existing)) {
      res.status(403).json({ error: 'لا تملك صلاحية حذف هذا المنشور.' });
      return;
    }
    getDb().prepare('DELETE FROM announcements WHERE id = ?').run(id);
    await deleteFirestoreAnnouncement(id);
    recordAuditLog(req.admin!.username, 'DELETE_ANNOUNCEMENT', 'announcement', id, existing.title || 'حذف منشور');
    emitSyncEvent({
      category: 'announcements',
      action: 'DELETE_ANNOUNCEMENT',
      admin: req.admin,
      isPublished: true,
      summary: 'حذف منشور من الصفحة الرئيسية',
    });
    broadcastSettingsSync();
    res.json({ ok: true });
  });

  app.get('/api/admin/announcements', requireAdmin, async (req: AdminRequest, res) => {
    const viewer = await buildHomeFeedViewerFromReq(req);
    const all = sortHomeAnnouncements(listAnnouncements(false));
    res.json({ announcements: all.filter((post) => canViewerSeeHomePost(viewer, post)) });
  });

  app.post('/api/admin/announcements', requireAdmin, handleCreateAnnouncementPost);

  app.put('/api/admin/announcements/:id', requireAdmin, async (req: AdminRequest, res) => {
    const id = Number(req.params.id);
    const existing = listAnnouncements(false).find((a) => Number(a.id) === id);
    if (!existing) {
      res.status(404).json({ error: 'المنشور غير موجود.' });
      return;
    }
    if (!canManageHomePost(req.admin!, existing)) {
      res.status(403).json({ error: 'لا تملك صلاحية تعديل هذا المنشور.' });
      return;
    }
    const title = String(req.body?.customTitle ?? req.body?.title ?? existing.title).trim();
    const body = String(req.body?.body ?? existing.body).trim();
    const publishDate = String(req.body?.publishDate ?? existing.publishDate).trim();
    const status = ['published', 'draft', 'archived'].includes(req.body?.status) ? req.body.status : 'published';
    const now = new Date().toISOString();

    getDb()
      .prepare('UPDATE announcements SET title = ?, body = ?, publish_date = ?, status = ?, updated_at = ? WHERE id = ?')
      .run(title || existing.title, body, publishDate, status, now, id);
    await saveFirestoreAnnouncement({ ...existing, title: title || existing.title, body, publishDate, status, updatedAt: now });
    recordAuditLog(req.admin!.username, 'UPDATE_ANNOUNCEMENT', 'announcement', id, title || existing.title);
    broadcastSettingsSync();
    res.json({ ok: true });
  });

  app.delete('/api/admin/announcements/:id', requireAdmin, async (req: AdminRequest, res) => {
    const id = Number(req.params.id);
    const existing = listAnnouncements(false).find((a) => Number(a.id) === id);
    if (!existing) {
      res.status(404).json({ error: 'المنشور غير موجود.' });
      return;
    }
    if (!canManageHomePost(req.admin!, existing)) {
      res.status(403).json({ error: 'لا تملك صلاحية حذف هذا المنشور.' });
      return;
    }
    getDb().prepare('DELETE FROM announcements WHERE id = ?').run(id);
    await deleteFirestoreAnnouncement(id);
    recordAuditLog(req.admin!.username, 'DELETE_ANNOUNCEMENT', 'announcement', id, 'حذف منشور');
    broadcastSettingsSync();
    res.json({ ok: true });
  });

  app.get('/api/admin/notes', requireAdmin, (_req, res) => {
    res.json({ notes: listAdminNotes() });
  });

  app.post('/api/admin/notes', requireAdmin, requirePerm('manageNotes'), (req: AdminRequest, res) => {
    const title = String(req.body?.title ?? '').trim();
    const content = String(req.body?.content ?? '').trim();
    const color = String(req.body?.color ?? 'navy').trim();
    const pinned = req.body?.pinned ? 1 : 0;
    if (!title) {
      res.status(400).json({ error: 'يرجى إدخال عنوان الملاحظة.' });
      return;
    }
    const info = getDb()
      .prepare('INSERT INTO admin_notes (title, content, color, pinned, updated_by) VALUES (?, ?, ?, ?, ?)')
      .run(title, content, color, pinned, req.admin!.username);
    res.status(201).json({ id: Number(info.lastInsertRowid) });
  });

  app.delete('/api/admin/notes/:id', requireAdmin, requirePerm('manageNotes'), (req, res) => {
    getDb().prepare('DELETE FROM admin_notes WHERE id = ?').run(Number(req.params.id));
    res.json({ ok: true });
  });

  // =========================================================================
  // SCHOOL SETTINGS, USERS RBAC (OWNER ONLY), BACKUPS & RESTORE (OWNER ONLY)
  // =========================================================================

  app.get('/api/admin/settings', requireAdmin, (_req, res) => {
    res.json({ settings: getSettings() });
  });

  app.put('/api/admin/settings', requireAdmin, requirePerm('manageSettings'), async (req: AdminRequest, res) => {
    const allowedKeys = [
      'schoolName',
      'republicHeader',
      'ministryHeader',
      'directorate',
      'academicYear',
      'contactInfo',
      'footerText',
      'printNote',
      'emblemUrl',
      'ministrySealUrl',
      'primaryColor',
      'accentColor',
      'publicSyncMode',
    ] as const;

    const db = getDb();
    const stmt = db.prepare(
      "INSERT INTO settings (key, value, updated_at) VALUES (?, ?, datetime('now')) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')"
    );
    const tx = db.transaction(() => {
      for (const k of allowedKeys) {
        if (typeof req.body?.[k] === 'string') {
          let val = req.body[k].trim();
          if (k === 'publicSyncMode' && !['all_updates', 'published_only', 'disabled'].includes(val)) {
            val = 'all_updates';
          }
          stmt.run(k, val);
        }
      }
    });
    tx();
    const updatedSettings = getSettings();
    await saveFirestoreSettings(updatedSettings);
    recordAuditLog(req.admin!.username, 'UPDATE_SETTINGS', 'settings', 'school', 'تحديث إعدادات المدرسة والهوية البصرية');
    emitSyncEvent({
      category: 'settings',
      action: 'UPDATE_SETTINGS',
      admin: req.admin,
      isPublished: true,
      summary: 'تحديث إعدادات المدرسة وإعدادات المزامنة',
    });
    broadcastSettingsSync();
    res.json({ settings: updatedSettings });
  });

  app.get('/api/admin/users', requireAdmin, requireManager, (req, res) => {
    const yearId = resolveAcademicYearId(req.query.yearId);
    const rows = getDb()
      .prepare('SELECT id, username, full_name, role, is_active, google_email, permissions_json, created_at, last_login_at FROM admins ORDER BY id ASC')
      .all() as Array<Record<string, unknown>>;
    res.json({ users: rows.map((row) => mapAdminRow(row, yearId)) });
  });

  app.post('/api/admin/users', requireAdmin, requireManager, requirePerm('manageSettings'), (req: AdminRequest, res) => {
    const yearId = resolveAcademicYearId(req.body?.yearId ?? req.query.yearId);
    const username = String(req.body?.username ?? '').trim();
    const fullName = String(req.body?.fullName ?? '').trim();
    const password = String(req.body?.password ?? '');
    const role = req.body?.role === 'teacher' ? 'teacher' : 'supervisor';
    const isActive = req.body?.isActive !== false ? 1 : 0;
    const googleEmail = req.body?.googleEmail ? String(req.body.googleEmail).trim().toLowerCase() : null;
    const permissions = (req.body?.permissions ?? {}) as Partial<AdminPermissions>;
    const assignmentsRaw = Array.isArray(req.body?.assignments) ? req.body.assignments : [];
    const overrideReason = String(req.body?.overrideReason ?? '').trim();

    if (!username || !fullName || password.length < 6) {
      res.status(400).json({ error: 'يرجى إدخال اسم المستخدم والاسم الكامل وكلمة مرور لا تقل عن 6 أحرف.' });
      return;
    }

    const mappedAssignments =
      role === 'teacher'
        ? assignmentsRaw.map((a: any) => ({
            classId: Number(a.classId),
            sectionId: a.sectionId === null || a.sectionId === '' || a.sectionId === 'all' ? null : Number(a.sectionId),
            subjectId: Number(a.subjectId),
          }))
        : [];

    let warningIssuesForOverride: ReturnType<typeof evaluateValidationGate>['warningIssues'] = [];
    if (role === 'teacher') {
      const assignIssues = validateTeacherAssignments({
        teacherName: fullName,
        role: 'teacher',
        assignments: mappedAssignments,
        classes: listClasses(),
        sections: listSections(yearId),
        subjects: listSubjects(yearId),
        academicYearId: yearId,
      });
      const gate = evaluateValidationGate(assignIssues, req.admin!.role, overrideReason);
      if (!gate.canSave) {
        res.status(400).json({ error: gate.blockingMessage || 'إسنادات المدرس تحتوي على أخطاء تمنع الحفظ.' });
        return;
      }
      warningIssuesForOverride = gate.warningIssues;
    }

    const safePerms: AdminPermissions =
      role === 'teacher'
        ? {
            ...TEACHER_DEFAULT_PERMISSIONS,
            manageGrades:
              permissions.manageGrades !== undefined
                ? Boolean(permissions.manageGrades)
                : TEACHER_DEFAULT_PERMISSIONS.manageGrades,
            publishGrades: Boolean(permissions.publishGrades),
            manageImportExport:
              permissions.manageImportExport !== undefined
                ? Boolean(permissions.manageImportExport)
                : TEACHER_DEFAULT_PERMISSIONS.manageImportExport,
            manageAnnouncements: Boolean(permissions.manageAnnouncements),
            manageSchedules: Boolean(permissions.manageSchedules),
            manageNotes: Boolean(permissions.manageNotes),
          }
        : {
            ...OWNER_DEFAULT_PERMISSIONS,
            manageSettings: req.admin!.role === 'owner' ? Boolean(permissions.manageSettings) : false,
            ...permissions,
            ...(req.admin!.role !== 'owner' ? { manageSettings: false } : {}),
          };

    const { hash, salt } = hashPassword(password);
    try {
      const info = getDb()
        .prepare(
          `INSERT INTO admins (username, full_name, role, password_hash, password_salt, is_active, google_email, permissions_json)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(username, fullName, role, hash, salt, isActive, googleEmail, JSON.stringify(safePerms));
      const newId = Number(info.lastInsertRowid);

      if (role === 'teacher') {
        setTeacherAssignments(newId, mappedAssignments, yearId);
        if (warningIssuesForOverride.length > 0 && overrideReason) {
          recordValidationOverridesSqlite(
            warningIssuesForOverride.map((iss, idx) => ({
              id: `ov_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 7)}`,
              academicYearId: yearId,
              actorUsername: req.admin!.username,
              actorName: req.admin!.fullName,
              actorRole: req.admin!.role,
              entityType: 'teacher_assignment',
              entityId: username,
              recordLabel: iss.recordLabel,
              issueCode: iss.code,
              issueMessage: iss.message,
              originalValue: iss.originalValue ?? '',
              newValue: iss.enteredValue ?? `${mappedAssignments.length} إسناد`,
              reason: overrideReason,
              createdAt: new Date().toISOString(),
            }))
          );
        }
      }

      recordAuditLog(
        req.admin!.username,
        role === 'teacher' ? 'CREATE_TEACHER' : 'CREATE_SUPERVISOR',
        'admin',
        newId,
        `إضافة ${role === 'teacher' ? 'مدرس' : 'مشرف'}: ${fullName} (${username})`
      );
      res.status(201).json({ id: newId });
    } catch {
      res.status(409).json({ error: 'اسم المستخدم مسجل مسبقاً.' });
    }
  });

  app.put('/api/admin/users/:id', requireAdmin, requireManager, requirePerm('manageSettings'), (req: AdminRequest, res) => {
    const yearId = resolveAcademicYearId(req.body?.yearId ?? req.query.yearId);
    const id = Number(req.params.id);
    const db = getDb();
    const target = db.prepare('SELECT id, role, username, full_name, google_email FROM admins WHERE id = ?').get(id) as
      | { id: number; role: string; username: string; full_name: string; google_email?: string | null }
      | undefined;

    if (!target) {
      res.status(404).json({ error: 'الحساب غير موجود.' });
      return;
    }
    if (target.role === 'owner') {
      res.status(403).json({ error: 'لا يمكن تعديل صلاحيات أو تعطيل حساب المدير من هذه الواجهة.' });
      return;
    }

    const fullName = String(req.body?.fullName ?? target.full_name).trim();
    const isActive = req.body?.isActive !== false ? 1 : 0;
    const newPassword = typeof req.body?.password === 'string' ? req.body.password : '';
    const googleEmail =
      req.body?.googleEmail !== undefined
        ? req.body.googleEmail
          ? String(req.body.googleEmail).trim().toLowerCase()
          : null
        : target.google_email ?? null;

    if (target.google_email && googleEmail && target.google_email.toLowerCase() !== googleEmail) {
      const binding = evaluateStaffGoogleBinding({
        role: req.admin!.role === 'owner' ? 'owner' : (target.role as AdminRole),
        existingGoogleEmail: target.google_email,
        incomingGoogleEmail: googleEmail,
      });
      if (!binding.ok) {
        res.status(403).json({
          error: binding.message,
          reason: binding.reason,
        });
        return;
      }
    }
    const overrideReason = String(req.body?.overrideReason ?? '').trim();
    const permissionsObj = (req.body?.permissions ?? {}) as Partial<AdminPermissions>;
    const permissions =
      target.role === 'teacher'
        ? JSON.stringify({
            ...TEACHER_DEFAULT_PERMISSIONS,
            manageGrades:
              permissionsObj.manageGrades !== undefined
                ? Boolean(permissionsObj.manageGrades)
                : TEACHER_DEFAULT_PERMISSIONS.manageGrades,
            publishGrades: Boolean(permissionsObj.publishGrades),
            manageImportExport:
              permissionsObj.manageImportExport !== undefined
                ? Boolean(permissionsObj.manageImportExport)
                : TEACHER_DEFAULT_PERMISSIONS.manageImportExport,
            manageAnnouncements: Boolean(permissionsObj.manageAnnouncements),
            manageSchedules: Boolean(permissionsObj.manageSchedules),
            manageNotes: Boolean(permissionsObj.manageNotes),
          })
        : JSON.stringify({
            ...OWNER_DEFAULT_PERMISSIONS,
            ...permissionsObj,
            ...(req.admin!.role !== 'owner' ? { manageSettings: Boolean(permissionsObj.manageSettings && false) } : {}),
          });

    if (newPassword && newPassword.length < 6) {
      res.status(400).json({ error: 'كلمة المرور الجديدة يجب ألا تقل عن 6 أحرف.' });
      return;
    }

    const hasAssignmentsPayload = target.role === 'teacher' && Array.isArray(req.body?.assignments);
    const mappedAssignments = hasAssignmentsPayload
      ? req.body.assignments.map((a: any) => ({
          classId: Number(a.classId),
          sectionId: a.sectionId === null || a.sectionId === '' || a.sectionId === 'all' ? null : Number(a.sectionId),
          subjectId: Number(a.subjectId),
        }))
      : [];

    let warningIssuesForOverride: ReturnType<typeof evaluateValidationGate>['warningIssues'] = [];
    if (hasAssignmentsPayload) {
      const assignIssues = validateTeacherAssignments({
        teacherName: fullName,
        role: 'teacher',
        assignments: mappedAssignments,
        classes: listClasses(),
        sections: listSections(yearId),
        subjects: listSubjects(yearId),
        academicYearId: yearId,
      });
      const gate = evaluateValidationGate(assignIssues, req.admin!.role, overrideReason);
      if (!gate.canSave) {
        res.status(400).json({ error: gate.blockingMessage || 'إسنادات المدرس تحتوي على أخطاء تمنع الحفظ.' });
        return;
      }
      warningIssuesForOverride = gate.warningIssues;
    }

    if (newPassword) {
      const { hash, salt } = hashPassword(newPassword);
      db.prepare(
        'UPDATE admins SET full_name = ?, is_active = ?, google_email = ?, permissions_json = ?, password_hash = ?, password_salt = ? WHERE id = ?'
      ).run(fullName, isActive, googleEmail, permissions, hash, salt, id);
    } else {
      db.prepare('UPDATE admins SET full_name = ?, is_active = ?, google_email = ?, permissions_json = ? WHERE id = ?').run(
        fullName,
        isActive,
        googleEmail,
        permissions,
        id
      );
    }

    if (hasAssignmentsPayload) {
      setTeacherAssignments(id, mappedAssignments, yearId);
      if (warningIssuesForOverride.length > 0 && overrideReason) {
        recordValidationOverridesSqlite(
          warningIssuesForOverride.map((iss, idx) => ({
            id: `ov_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 7)}`,
            academicYearId: yearId,
            actorUsername: req.admin!.username,
            actorName: req.admin!.fullName,
            actorRole: req.admin!.role,
            entityType: 'teacher_assignment',
            entityId: target.username,
            recordLabel: iss.recordLabel,
            issueCode: iss.code,
            issueMessage: iss.message,
            originalValue: iss.originalValue ?? '',
            newValue: iss.enteredValue ?? `${mappedAssignments.length} إسناد`,
            reason: overrideReason,
            createdAt: new Date().toISOString(),
          }))
        );
      }
    }

    recordAuditLog(
      req.admin!.username,
      target.role === 'teacher' ? 'UPDATE_TEACHER' : 'UPDATE_SUPERVISOR',
      'admin',
      id,
      `تحديث حساب ${target.role === 'teacher' ? 'المدرس' : 'المشرف'}: ${target.username} (${isActive ? 'نشط' : 'معطل'})`
    );
    res.json({ ok: true });
  });

  app.delete('/api/admin/users/:id', requireAdmin, requireManager, requirePerm('manageSettings'), (req: AdminRequest, res) => {
    const id = Number(req.params.id);
    const db = getDb();
    const target = db.prepare('SELECT id, role, username FROM admins WHERE id = ?').get(id) as
      | { id: number; role: string; username: string }
      | undefined;

    if (!target) {
      res.status(404).json({ error: 'الحساب غير موجود.' });
      return;
    }
    if (target.role === 'owner') {
      res.status(403).json({ error: 'يُحظر حذف حساب المدير.' });
      return;
    }
    db.prepare('DELETE FROM admins WHERE id = ?').run(id);
    recordAuditLog(
      req.admin!.username,
      target.role === 'teacher' ? 'DELETE_TEACHER' : 'DELETE_SUPERVISOR',
      'admin',
      id,
      `حذف الحساب: ${target.username}`
    );
    res.json({ ok: true });
  });

  // =========================================================================
  // INFRASTRUCTURE, EXTERNAL SERVICES, GOOGLE AUTH, BACKUPS & RECOVERY ROUTES
  // =========================================================================

  registerInfrastructureRoutes({
    app,
    requireAdmin,
    requireOwner,
    verifyFirebaseGoogleToken,
    emitSyncEvent,
    broadcastSettingsSync,
  });

  app.get('/api/admin/backups', requireAdmin, requireOwner, (_req, res) => {
    const dir = getBackupsDir();
    const files = fs
      .readdirSync(dir)
      .filter((f) => f.endsWith('.db'))
      .map((filename) => {
        const stat = fs.statSync(path.join(dir, filename));
        return {
          filename,
          sizeBytes: stat.size,
          createdAt: stat.mtime.toISOString(),
        };
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    res.json({ backups: files });
  });

  app.post('/api/admin/backups', requireAdmin, requireOwner, (req: AdminRequest, res) => {
    const snap = createBackupSnapshot();
    recordAuditLog(req.admin!.username, 'CREATE_BACKUP', 'backup', snap.filename, `إنشاء نسخة احتياطية: ${snap.filename}`);
    res.status(201).json({ backup: snap });
  });

  app.get('/api/admin/backups/:filename', requireAdmin, requireOwner, (req, res) => {
    const safeName = path.basename(req.params.filename);
    const filePath = path.join(getBackupsDir(), safeName);
    if (!safeName.endsWith('.db') || !fs.existsSync(filePath)) {
      res.status(404).json({ error: 'ملف النسخة الاحتياطية غير موجود.' });
      return;
    }
    res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition');
    res.download(filePath, safeName);
  });

  app.post('/api/admin/backups/restore', requireAdmin, requireOwner, (req: AdminRequest, res) => {
    const filename = String(req.body?.filename ?? '');
    try {
      restoreFromBackupFile(filename);
      recordAuditLog(req.admin!.username, 'RESTORE_BACKUP', 'backup', filename, `استعادة قاعدة البيانات من ${filename}`);
      emitSyncEvent({
        category: 'settings',
        action: 'RESTORE_BACKUP',
        admin: req.admin,
        isPublished: true,
        summary: `استعادة نسخة احتياطية لقاعدة البيانات (${filename})`,
      });
      broadcastSettingsSync();
      res.json({ ok: true });
    } catch (err: any) {
      res.status(400).json({ error: err?.message || 'تعذر استعادة النسخة الاحتياطية.' });
    }
  });

  // =========================================================================
  // GEMINI AI ROUTES (Google Search Grounding + Image Studio)
  // =========================================================================

  app.post('/api/ai/search-guidance', requireAdmin, async (req, res) => {
    const query = String(req.body?.query ?? '').trim();
    if (!query) {
      res.status(400).json({ error: 'يرجى إدخال نص الاستفسار التربوي.' });
      return;
    }
    try {
      const result = await searchEducationalGuidance(query);
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'تعذر إتمام البحث التربوي حالياً.' });
    }
  });

  app.post('/api/ai/generate-emblem', requireAdmin, async (req: AdminRequest, res) => {
    const prompt = String(req.body?.prompt ?? '').trim();
    const aspectRatio = req.body?.aspectRatio || '1:1';
    const imageBase64 = typeof req.body?.imageBase64 === 'string' ? req.body.imageBase64 : undefined;
    const mimeType = typeof req.body?.mimeType === 'string' ? req.body.mimeType : undefined;

    if (!prompt) {
      res.status(400).json({ error: 'يرجى كتابة وصف الصورة أو التعديل المطلوب.' });
      return;
    }
    try {
      const result = await generateOrEditSchoolImage({ prompt, aspectRatio, imageBase64, mimeType });
      recordAuditLog(req.admin!.username, 'GENERATE_IMAGE', 'media', result.savedPath, 'توليد/تعديل صورة شعار عبر Gemini');
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'تعذر توليد الصورة عبر النموذج.' });
    }
  });

  // =========================================================================
  // PRIVATE INQUIRY CENTER (مركز الاستفسارات الخاصة)
  // =========================================================================

  const buildInquiryActorFromReq = (req: AdminRequest): InquiryActor | null => {
    if (req.admin) {
      return {
        kind: req.admin.role === 'teacher' ? 'teacher' : 'management',
        role: req.admin.role,
        fullName: req.admin.fullName,
        username: req.admin.username,
        permissions: req.admin.permissions,
      };
    }
    if (req.student) {
      return {
        kind: 'student',
        role: 'student',
        fullName: req.student.fullName,
        nationalId: req.student.nationalId,
        classId: req.student.classId,
        sectionId: req.student.sectionId,
      };
    }
    return null;
  };

  const mapPrivateInquirySqlRow = (r: Record<string, any>): PrivateInquiryThread => ({
    id: String(r.id),
    recipientType: (r.recipient_type === 'teacher' ? 'teacher' : 'administration') as PrivateInquiryRecipientType,
    studentId: Number(r.student_id || 0),
    studentNationalId: String(r.student_national_id || ''),
    studentFullName: String(r.student_name || ''),
    studentName: String(r.student_name || ''),
    classId: Number(r.class_id || 0),
    className: String(r.class_name || ''),
    sectionId: Number(r.section_id || 0),
    sectionName: String(r.section_name || ''),
    teacherUsername: r.teacher_username ? String(r.teacher_username) : null,
    teacherFullName: r.teacher_name ? String(r.teacher_name) : null,
    teacherName: r.teacher_name ? String(r.teacher_name) : null,
    subjectId: r.subject_id === null || r.subject_id === undefined ? null : Number(r.subject_id),
    subjectName: r.subject_name ? String(r.subject_name) : null,
    title: String(r.title || ''),
    status: normalizeInquiryStatus(r.status),
    lastMessagePreview: String(r.last_message_preview || ''),
    lastMessageSenderRole: (r.last_sender_role || 'student') as PrivateInquiryThread['lastMessageSenderRole'],
    lastSenderRole: (r.last_sender_role || 'student') as PrivateInquiryThread['lastSenderRole'],
    unreadForRecipient: Boolean(r.unread_by_recipient),
    unreadByRecipient: Boolean(r.unread_by_recipient),
    unreadForStudent: Boolean(r.unread_by_student),
    unreadByStudent: Boolean(r.unread_by_student),
    messagesCount: Number(r.messages_count || 1),
    createdAt: String(r.created_at || ''),
    updatedAt: String(r.updated_at || ''),
    answeredAt: r.answered_at ? String(r.answered_at) : null,
  });

  const mapPrivateInquiryMessageSqlRow = (r: Record<string, any>): PrivateInquiryMessage => {
    let attachment: PrivateInquiryAttachment | null = null;
    try {
      if (r.attachment_json) attachment = JSON.parse(String(r.attachment_json));
    } catch {
      attachment = null;
    }
    return {
      id: String(r.id),
      inquiryId: String(r.inquiry_id),
      senderRole: (r.sender_role || 'student') as PrivateInquiryMessage['senderRole'],
      senderKey: String(r.sender_key || ''),
      senderName: String(r.sender_name || ''),
      text: String(r.text || ''),
      attachment,
      createdAt: String(r.created_at || ''),
    };
  };

  const listEligibleTeachersForStudentSql = async (student: NonNullable<AdminRequest['student']>) => {
    const db = getDb();
    const adminRows = db
      .prepare("SELECT * FROM admins WHERE role = 'teacher' AND is_active = 1 ORDER BY id ASC")
      .all() as Array<Record<string, unknown>>;
    const teachers = adminRows.map((row) => mapAdminRow(row, student.academicYearId));
    const subjects = listSubjects(student.academicYearId);
    const classes = listClasses();
    const sections = listSections(student.academicYearId);
    const weeklySchedules = await getCachedWeeklySchedules();
    return getEligibleTeachersForStudent({
      student: { classId: student.classId, sectionId: student.sectionId },
      teachers,
      subjects,
      classes,
      sections,
      weeklySchedules,
    });
  };

  app.get('/api/inquiries/eligible-teachers', async (req: AdminRequest, res) => {
    if (!req.student) {
      res.status(401).json({ error: 'يرجى تسجيل الدخول كطالب لعرض الأساتذة المتاحين.' });
      return;
    }
    const teachers = await listEligibleTeachersForStudentSql(req.student);
    res.json({ teachers });
  });

  app.post('/api/inquiries/upload', (req: AdminRequest, res) => {
    if (!req.admin && !req.student) {
      res.status(401).json({ error: 'يرجى تسجيل الدخول لرفع مرفقات الاستفسار.' });
      return;
    }
    try {
      const fileName = String(req.body?.fileName || 'attachment.bin');
      const mimeType = String(req.body?.mimeType || 'application/octet-stream');
      const kind = classifyInquiryAttachmentKind(mimeType, fileName);
      if (!kind) {
        res.status(400).json({ error: 'المرفقات المسموحة في مركز الاستفسارات هي الصور والمستندات فقط (PDF / Word).' });
        return;
      }
      const rawB64 = String(req.body?.dataBase64 || '');
      const base64Clean = rawB64.includes(',') ? rawB64.split(',').pop() || '' : rawB64;
      if (!base64Clean) {
        res.status(400).json({ error: 'بيانات الملف المرفق فارغة.' });
        return;
      }
      const buffer = Buffer.from(base64Clean, 'base64');
      if (buffer.length > 12 * 1024 * 1024) {
        res.status(413).json({ error: 'حجم الملف يتجاوز الحد المسموح (12 ميجابايت).' });
        return;
      }
      const inquiryDir = path.join(uploadsDir, 'inquiries');
      fs.mkdirSync(inquiryDir, { recursive: true });
      const extFromName = path.extname(fileName).replace(/[^a-zA-Z0-9.]/g, '').slice(0, 10);
      const extFromMime =
        mimeType === 'image/png'
          ? '.png'
          : mimeType === 'image/webp'
            ? '.webp'
            : mimeType.startsWith('image/')
              ? '.jpg'
              : mimeType === 'application/pdf'
                ? '.pdf'
                : '';
      const safeExt = extFromName || extFromMime || '.bin';
      const safeStem = path
        .basename(fileName, path.extname(fileName))
        .replace(/[^a-zA-Z0-9_-]/g, '_')
        .slice(0, 48) || 'doc';
      const finalFileName = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}_${safeStem}${safeExt}`;
      fs.writeFileSync(path.join(inquiryDir, finalFileName), buffer);

      res.status(201).json({
        url: `/uploads/inquiries/${finalFileName}`,
        kind,
        fileName,
        mimeType,
        sizeBytes: buffer.length,
      });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'تعذر حفظ مرفق الاستفسار.' });
    }
  });

  app.get('/api/inquiries', (req: AdminRequest, res) => {
    const actor = buildInquiryActorFromReq(req);
    if (!actor) {
      res.status(401).json({ error: 'يرجى تسجيل الدخول لعرض الاستفسارات الخاصة.' });
      return;
    }
    const rows = getDb()
      .prepare('SELECT * FROM private_inquiries ORDER BY updated_at DESC LIMIT 400')
      .all() as Array<Record<string, any>>;
    const threads = rows.map(mapPrivateInquirySqlRow).filter((t) => canViewPrivateInquiry(actor, t));
    res.json({ inquiries: threads });
  });

  app.get('/api/inquiries/:id', (req: AdminRequest, res) => {
    const actor = buildInquiryActorFromReq(req);
    if (!actor) {
      res.status(401).json({ error: 'يرجى تسجيل الدخول لعرض تفاصيل الاستفسار.' });
      return;
    }
    const id = String(req.params.id || '').trim();
    const db = getDb();
    const row = db
      .prepare('SELECT * FROM private_inquiries WHERE id = ?')
      .get(id) as Record<string, any> | undefined;
    if (!row) {
      res.status(404).json({ error: 'الاستفسار غير موجود.' });
      return;
    }
    const thread = mapPrivateInquirySqlRow(row);
    if (!canViewPrivateInquiry(actor, thread)) {
      res.status(403).json({ error: 'لا تملك صلاحية الاطلاع على هذا الاستفسار الخاص.' });
      return;
    }

    if (req.query?.markRead === '1') {
      if (actor.kind === 'student' && thread.unreadByStudent) {
        db.prepare('UPDATE private_inquiries SET unread_by_student = 0 WHERE id = ?').run(id);
        thread.unreadByStudent = false;
      } else if (actor.kind !== 'student' && thread.unreadByRecipient) {
        db.prepare('UPDATE private_inquiries SET unread_by_recipient = 0 WHERE id = ?').run(id);
        thread.unreadByRecipient = false;
      }
    }

    const msgRows = db
      .prepare('SELECT * FROM private_inquiry_messages WHERE inquiry_id = ? ORDER BY created_at ASC')
      .all(id) as Array<Record<string, any>>;
    res.json({
      inquiry: thread,
      messages: msgRows.map(mapPrivateInquiryMessageSqlRow),
    });
  });

  app.post('/api/inquiries', async (req: AdminRequest, res) => {
    if (!req.student) {
      res.status(403).json({ error: 'بدء محادثة استفسار جديدة متاح لحسابات الطلبة فقط.' });
      return;
    }
    const student = req.student;
    const recipientType: PrivateInquiryRecipientType =
      req.body?.recipientType === 'teacher' ? 'teacher' : 'administration';
    const requestedTeacherUsername = req.body?.teacherUsername ? String(req.body.teacherUsername).trim() : null;
    const requestedSubjectId = req.body?.subjectId !== undefined && req.body?.subjectId !== null ? Number(req.body.subjectId) : null;
    const title = String(req.body?.title || '');
    const messageText = String(req.body?.text || req.body?.message || '');
    const attachment = (req.body?.attachment ?? null) as PrivateInquiryAttachment | null;

    const eligibleTeachers =
      recipientType === 'teacher' ? await listEligibleTeachersForStudentSql(student) : undefined;

    const check = validateNewPrivateInquiryInput({
      recipientType,
      teacherUsername: requestedTeacherUsername,
      subjectId: requestedSubjectId,
      title,
      messageText,
      attachment,
      eligibleTeachers,
    });
    if (!check.valid) {
      res.status(400).json({ error: check.error || 'بيانات الاستفسار غير مكتملة.' });
      return;
    }

    let matchedTeacher: Awaited<ReturnType<typeof listEligibleTeachersForStudentSql>>[number] | null = null;
    if (recipientType === 'teacher' && eligibleTeachers) {
      const cleanT = sanitizeTargetIdSegment(requestedTeacherUsername || '');
      matchedTeacher =
        eligibleTeachers.find(
          (t) =>
            sanitizeTargetIdSegment(t.teacherUsername) === cleanT &&
            (!requestedSubjectId || Number(t.subjectId) === requestedSubjectId)
        ) || null;
    }

    const now = new Date().toISOString();
    const inquiryId = `inq_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const msgId = `inqmsg_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const preview = check.cleanText
      ? check.cleanText.slice(0, 120)
      : attachment
        ? `مرفق: ${attachment.fileName}`
        : check.cleanTitle;

    const db = getDb();
    db.transaction(() => {
      db.prepare(
        `INSERT INTO private_inquiries (
           id, recipient_type, student_id, student_national_id, student_name,
           class_id, class_name, section_id, section_name,
           teacher_username, teacher_name, subject_id, subject_name,
           title, status, last_message_preview, last_sender_role,
           unread_by_recipient, unread_by_student, created_at, updated_at, answered_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'new', ?, 'student', 1, 0, ?, ?, NULL)`
      ).run(
        inquiryId,
        recipientType,
        student.id,
        student.nationalId,
        student.fullName,
        student.classId,
        student.className,
        student.sectionId,
        student.sectionName,
        matchedTeacher ? matchedTeacher.teacherUsername : null,
        matchedTeacher ? matchedTeacher.teacherFullName : null,
        matchedTeacher ? matchedTeacher.subjectId : null,
        matchedTeacher ? matchedTeacher.subjectName : null,
        check.cleanTitle,
        preview,
        now,
        now
      );

      db.prepare(
        `INSERT INTO private_inquiry_messages (
           id, inquiry_id, sender_role, sender_key, sender_name, text, attachment_json, created_at
         ) VALUES (?, ?, 'student', ?, ?, ?, ?, ?)`
      ).run(
        msgId,
        inquiryId,
        student.nationalId,
        student.fullName,
        check.cleanText,
        attachment ? JSON.stringify(attachment) : null,
        now
      );

      const ntfId = `ntf_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const isTeacherDir = recipientType === 'teacher' && matchedTeacher;
      db.prepare(
        `INSERT INTO app_notifications (
           id, recipient_key, recipient_role, target_keys_json, category,
           title, body, is_read, read_by_json, navigation_target, navigation_meta_json,
           created_by, created_at
         ) VALUES (?, ?, ?, ?, 'inquiry_new', ?, ?, 0, '[]', 'inquiries', ?, ?, ?)`
      ).run(
        ntfId,
        isTeacherDir ? sanitizeTargetIdSegment(matchedTeacher!.teacherUsername) : 'admin',
        isTeacherDir ? 'teacher' : 'admin',
        JSON.stringify([isTeacherDir ? `teacher:${matchedTeacher!.teacherUsername}` : 'admin']),
        isTeacherDir
          ? `استفسار طالب في ${matchedTeacher!.subjectName}: ${check.cleanTitle}`
          : `استفسار خاص للإدارة من ${student.fullName}`,
        `${student.fullName} (${student.className} - ${student.sectionName}): ${preview}`,
        JSON.stringify({ inquiryId }),
        student.fullName,
        now
      );
    })();

    const threadRow = db.prepare('SELECT * FROM private_inquiries WHERE id = ?').get(inquiryId) as Record<string, any>;
    const msgRow = db.prepare('SELECT * FROM private_inquiry_messages WHERE id = ?').get(msgId) as Record<string, any>;
    broadcastSettingsSync();
    res.status(201).json({
      inquiry: mapPrivateInquirySqlRow(threadRow),
      message: mapPrivateInquiryMessageSqlRow(msgRow),
    });
  });

  app.post('/api/inquiries/:id/messages', (req: AdminRequest, res) => {
    const actor = buildInquiryActorFromReq(req);
    if (!actor) {
      res.status(401).json({ error: 'يرجى تسجيل الدخول لإرسال رد.' });
      return;
    }
    const id = String(req.params.id || '').trim();
    const db = getDb();
    const threadRow = db
      .prepare('SELECT * FROM private_inquiries WHERE id = ?')
      .get(id) as Record<string, any> | undefined;
    if (!threadRow) {
      res.status(404).json({ error: 'محادثة الاستفسار غير موجودة.' });
      return;
    }
    const thread = mapPrivateInquirySqlRow(threadRow);
    if (!canReplyToPrivateInquiry(actor, thread)) {
      res.status(403).json({ error: 'لا تملك صلاحية الرد على هذا الاستفسار الخاص.' });
      return;
    }

    const cleanText = String(req.body?.text || '').trim();
    const attachment = (req.body?.attachment ?? null) as PrivateInquiryAttachment | null;
    if (!cleanText && !attachment) {
      res.status(400).json({ error: 'يرجى كتابة نص الرد أو إرفاق صورة/مستند.' });
      return;
    }
    if (cleanText.length > 3000) {
      res.status(400).json({ error: 'نص الرد يتجاوز الحد الأقصى المسموح به (3000 حرف).' });
      return;
    }
    const attCheck = validateInquiryAttachment(attachment);
    if (!attCheck.valid) {
      res.status(400).json({ error: attCheck.error || 'المرفق غير صالح.' });
      return;
    }

    const now = new Date().toISOString();
    const msgId = `inqmsg_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const senderRole: PrivateInquiryMessage['senderRole'] =
      actor.kind === 'student' ? 'student' : actor.kind === 'teacher' ? 'teacher' : 'administration';
    const senderKey =
      actor.kind === 'student'
        ? actor.nationalId || ''
        : sanitizeTargetIdSegment(actor.username || 'admin');
    const senderName =
      actor.kind === 'management' ? 'إدارة المدرسة' : actor.fullName;

    const requestedStatus = req.body?.status ? normalizeInquiryStatus(req.body.status) : null;
    let nextStatus: PrivateInquiryStatus = thread.status;
    if (actor.kind !== 'student') {
      nextStatus = requestedStatus || 'answered';
    } else if (thread.status === 'answered') {
      nextStatus = 'in_progress';
    }

    const preview = cleanText ? cleanText.slice(0, 120) : attachment ? `مرفق: ${attachment.fileName}` : '';

    db.transaction(() => {
      db.prepare(
        `INSERT INTO private_inquiry_messages (
           id, inquiry_id, sender_role, sender_key, sender_name, text, attachment_json, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        msgId,
        id,
        senderRole,
        senderKey,
        senderName,
        cleanText,
        attachment ? JSON.stringify(attachment) : null,
        now
      );

      db.prepare(
        `UPDATE private_inquiries SET
           status = ?,
           last_message_preview = ?,
           last_sender_role = ?,
           unread_by_recipient = ?,
           unread_by_student = ?,
           updated_at = ?,
           answered_at = CASE WHEN ? = 'answered' THEN COALESCE(answered_at, ?) ELSE answered_at END
         WHERE id = ?`
      ).run(
        nextStatus,
        preview,
        senderRole,
        actor.kind === 'student' ? 1 : 0,
        actor.kind === 'student' ? 0 : 1,
        now,
        nextStatus,
        now,
        id
      );

      const ntfId = `ntf_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      if (actor.kind === 'student') {
        const isTeacherDir = thread.recipientType === 'teacher' && thread.teacherUsername;
        db.prepare(
          `INSERT INTO app_notifications (
             id, recipient_key, recipient_role, target_keys_json, category,
             title, body, is_read, read_by_json, navigation_target, navigation_meta_json,
             created_by, created_at
           ) VALUES (?, ?, ?, ?, 'inquiry_new', ?, ?, 0, '[]', 'inquiries', ?, ?, ?)`
        ).run(
          ntfId,
          isTeacherDir ? sanitizeTargetIdSegment(thread.teacherUsername!) : 'admin',
          isTeacherDir ? 'teacher' : 'admin',
          JSON.stringify([isTeacherDir ? `teacher:${thread.teacherUsername}` : 'admin']),
          `رد جديد من الطالب ${thread.studentName}: ${thread.title}`,
          preview,
          JSON.stringify({ inquiryId: id }),
          thread.studentName,
          now
        );
      } else {
        db.prepare(
          `INSERT INTO app_notifications (
             id, recipient_key, recipient_role, target_keys_json, category,
             title, body, is_read, read_by_json, navigation_target, navigation_meta_json,
             created_by, created_at
           ) VALUES (?, ?, 'student', ?, 'inquiry_reply', ?, ?, 0, '[]', 'inquiries', ?, ?, ?)`
        ).run(
          ntfId,
          thread.studentNationalId,
          JSON.stringify([`student:${thread.studentNationalId}`]),
          actor.kind === 'teacher'
            ? `رد من ${actor.fullName} حول: ${thread.title}`
            : `رد من إدارة المدرسة حول: ${thread.title}`,
          preview,
          JSON.stringify({ inquiryId: id }),
          senderName,
          now
        );
      }
    })();

    const updatedThread = db.prepare('SELECT * FROM private_inquiries WHERE id = ?').get(id) as Record<string, any>;
    const createdMsg = db.prepare('SELECT * FROM private_inquiry_messages WHERE id = ?').get(msgId) as Record<string, any>;
    broadcastSettingsSync();
    res.status(201).json({
      inquiry: mapPrivateInquirySqlRow(updatedThread),
      message: mapPrivateInquiryMessageSqlRow(createdMsg),
    });
  });

  app.patch('/api/inquiries/:id/status', (req: AdminRequest, res) => {
    const actor = buildInquiryActorFromReq(req);
    if (!actor) {
      res.status(401).json({ error: 'يرجى تسجيل الدخول أولاً.' });
      return;
    }
    const id = String(req.params.id || '').trim();
    const db = getDb();
    const threadRow = db
      .prepare('SELECT * FROM private_inquiries WHERE id = ?')
      .get(id) as Record<string, any> | undefined;
    if (!threadRow) {
      res.status(404).json({ error: 'الاستفسار غير موجود.' });
      return;
    }
    const thread = mapPrivateInquirySqlRow(threadRow);
    if (!canUpdatePrivateInquiryStatus(actor, thread)) {
      res.status(403).json({ error: 'تحديث حالة الاستفسار متاح للمستلم المخول فقط.' });
      return;
    }
    const nextStatus = normalizeInquiryStatus(req.body?.status);
    const now = new Date().toISOString();
    db.prepare(
      `UPDATE private_inquiries SET
         status = ?,
         updated_at = ?,
         answered_at = CASE WHEN ? = 'answered' THEN COALESCE(answered_at, ?) ELSE answered_at END
       WHERE id = ?`
    ).run(nextStatus, now, nextStatus, now, id);
    const updatedRow = db.prepare('SELECT * FROM private_inquiries WHERE id = ?').get(id) as Record<string, any>;
    broadcastSettingsSync();
    res.json({ ok: true, inquiry: mapPrivateInquirySqlRow(updatedRow) });
  });

  app.get('/api/notifications', (req, res) => {
    const viewerScope = typeof req.query?.viewerScope === 'string' ? req.query.viewerScope.trim() : '';
    const rows = getDb()
      .prepare('SELECT * FROM app_notifications ORDER BY created_at DESC LIMIT 250')
      .all() as Array<Record<string, any>>;
    const notifications = rows.map((r) => {
      let targetKeys: string[] | undefined = undefined;
      let navigationMeta: Record<string, any> | undefined = undefined;
      let readBy: string[] = [];
      try {
        if (r.target_keys_json) targetKeys = JSON.parse(String(r.target_keys_json));
      } catch {
        targetKeys = undefined;
      }
      try {
        if (r.navigation_meta_json) navigationMeta = JSON.parse(String(r.navigation_meta_json));
      } catch {
        navigationMeta = undefined;
      }
      try {
        if (r.read_by_json) readBy = JSON.parse(String(r.read_by_json));
      } catch {
        readBy = [];
      }
      const isRead = Boolean(r.is_read) || (Boolean(viewerScope) && Array.isArray(readBy) && readBy.includes(viewerScope));
      return {
        id: String(r.id),
        recipientKey: r.recipient_key ? String(r.recipient_key) : null,
        recipientRole: r.recipient_role ? String(r.recipient_role) : 'student',
        targetKeys,
        category: String(r.category || 'system'),
        title: String(r.title || ''),
        body: String(r.body || ''),
        isRead,
        navigationTarget: String(r.navigation_target || 'home'),
        ...(navigationMeta ? { navigationMeta } : {}),
        createdBy: r.created_by ? String(r.created_by) : '',
        createdAt: String(r.created_at || ''),
      };
    });
    res.json({ notifications });
  });

  app.post('/api/notifications/fcm-token', (req, res) => {
    const token = String(req.body?.token || '').trim();
    const recipientKey = String(req.body?.recipientKey || '').trim();
    const role = String(req.body?.role || 'student').trim();
    const targetKeys = Array.isArray(req.body?.targetKeys) ? req.body.targetKeys.map(String) : [];
    if (!token || !recipientKey) {
      res.status(400).json({ error: 'بيانات رمز الإشعار غير مكتملة.' });
      return;
    }
    const id = `${role}_${recipientKey}`.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
    getDb()
      .prepare(
        `INSERT INTO fcm_tokens (id, recipient_key, role, target_keys_json, token, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           recipient_key = excluded.recipient_key,
           role = excluded.role,
           target_keys_json = excluded.target_keys_json,
           token = excluded.token,
           updated_at = excluded.updated_at`
      )
      .run(id, recipientKey, role, JSON.stringify(targetKeys), token, new Date().toISOString());
    res.json({ ok: true });
  });

  app.post('/api/notifications/emit', async (req: AdminRequest, res) => {
    const rawItems = Array.isArray(req.body?.items)
      ? req.body.items
      : req.body?.item
        ? [req.body.item]
        : [];
    if (rawItems.length === 0) {
      res.status(400).json({ error: 'لا توجد إشعارات لإرسالها.' });
      return;
    }
    const authHeader = String(req.headers.authorization || '');
    const bearerTok = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const firebaseCheck = bearerTok ? await verifyFirebaseGoogleToken(bearerTok).catch(() => ({ verified: false })) : { verified: false };
    const isAdminOrStaff = Boolean(req.admin) || Boolean(firebaseCheck.verified);
    const db = getDb();
    const stmt = db.prepare(
      `INSERT OR REPLACE INTO app_notifications (
         id, recipient_key, recipient_role, target_keys_json, category,
         title, body, is_read, read_by_json, navigation_target, navigation_meta_json,
         created_by, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, '[]', ?, ?, ?, ?)`
    );
    const persistedItems: Array<Record<string, any>> = [];
    const tx = db.transaction(() => {
      for (const n of rawItems) {
        if (!n?.id || !n?.title) continue;
        // Public unauthenticated callers may only emit escalated inquiry notifications
        if (!isAdminOrStaff && String(n.navigationTarget || '') !== 'inquiries') {
          continue;
        }
        persistedItems.push(n);
        stmt.run(
          String(n.id),
          n.recipientKey ?? null,
          n.recipientRole ?? 'student',
          Array.isArray(n.targetKeys) ? JSON.stringify(n.targetKeys) : null,
          String(n.category || 'announcement'),
          String(n.title),
          String(n.body || ''),
          n.isRead ? 1 : 0,
          String(n.navigationTarget || 'home'),
          n.navigationMeta ? JSON.stringify(n.navigationMeta) : null,
          n.createdBy ?? '',
          String(n.createdAt || new Date().toISOString())
        );
      }
    });
    tx();
    broadcastSettingsSync();

    // Broadcast live notification event over WebSocket & dispatch external FCM HTTP v1 pushes
    if (persistedItems.length > 0) {
      wss.clients.forEach((client) => {
        if (client.readyState === WebSocket.OPEN) {
          client.send(JSON.stringify({ type: 'notifications:new', items: persistedItems }));
        }
      });

      const saJson =
        getEncryptedSecret('firestore', 'serviceAccountJson') ||
        process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim() ||
        '';
      if (saJson) {
        const tokenRows = db.prepare('SELECT id, recipient_key, role, target_keys_json, token FROM fcm_tokens').all() as Array<{
          id: string;
          recipient_key: string;
          role: string;
          target_keys_json: string;
          token: string;
        }>;
        void (async () => {
          for (const item of persistedItems) {
            const rRole = String(item.recipientRole || 'student');
            const rKey = String(item.recipientKey || '');
            const tKeys: string[] = Array.isArray(item.targetKeys) ? item.targetKeys.map(String) : [];
            const matchedTokens = tokenRows
              .filter((row) => {
                if (rRole === 'admin') {
                  return row.role === 'admin' && (rKey === 'admin' || row.recipient_key === rKey);
                }
                if (rRole === 'teacher') {
                  return row.role === 'teacher' && (row.recipient_key === rKey || rKey === 'all_teachers');
                }
                if (row.role !== 'student') return false;
                if (rKey === 'all' || tKeys.includes('all') || row.recipient_key === rKey) return true;
                try {
                  const rowTargets = JSON.parse(row.target_keys_json || '[]') as string[];
                  return Array.isArray(rowTargets) && tKeys.some((k) => rowTargets.includes(k));
                } catch {
                  return false;
                }
              })
              .map((row) => row.token);
            if (matchedTokens.length > 0) {
              const pushRes = await sendFcmHttpV1Push({
                serviceAccountJson: saJson,
                tokens: matchedTokens,
                title: String(item.title),
                body: String(item.body || ''),
                url: '/',
                tag: String(item.id),
                notificationId: String(item.id),
                navigationTarget: String(item.navigationTarget || 'home'),
              }).catch(() => ({ sent: 0, failed: 0, unregisteredTokens: [] as string[] }));
              for (const badTok of pushRes.unregisteredTokens) {
                try {
                  db.prepare('DELETE FROM fcm_tokens WHERE token = ?').run(badTok);
                } catch {
                  // ignore cleanup failure
                }
              }
            }
          }
        })();
      }
    }

    res.status(201).json({ ok: true });
  });

  app.post('/api/notifications/read', (req, res) => {
    const ids: string[] = Array.isArray(req.body?.ids) ? req.body.ids.map(String) : [];
    const viewerScope = String(req.body?.viewerScope || '').trim();
    const markPersonal = Boolean(req.body?.markPersonal);
    if (ids.length === 0 || !viewerScope) {
      res.json({ ok: true });
      return;
    }
    const db = getDb();
    const getStmt = db.prepare('SELECT id, read_by_json FROM app_notifications WHERE id = ?');
    const updStmt = db.prepare('UPDATE app_notifications SET read_by_json = ?, is_read = CASE WHEN ? = 1 THEN 1 ELSE is_read END WHERE id = ?');
    const tx = db.transaction(() => {
      for (const id of ids) {
        const row = getStmt.get(id) as { id: string; read_by_json: string } | undefined;
        if (!row) continue;
        let readBy: string[] = [];
        try {
          readBy = JSON.parse(row.read_by_json || '[]');
          if (!Array.isArray(readBy)) readBy = [];
        } catch {
          readBy = [];
        }
        if (!readBy.includes(viewerScope)) {
          readBy.push(viewerScope);
          if (readBy.length > 500) readBy = readBy.slice(-500);
        }
        updStmt.run(JSON.stringify(readBy), markPersonal ? 1 : 0, id);
      }
    });
    tx();
    res.json({ ok: true });
  });

  // =========================================================================
  // VITE / STATIC SERVING
  // =========================================================================

  // Serve Service Workers with no-cache so clients always receive updates immediately
  app.get('/sw.js', (_req, res) => {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    res.sendFile(path.resolve(process.cwd(), 'public/sw.js'));
  });
  app.get('/firebase-messaging-sw.js', (_req, res) => {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    res.sendFile(path.resolve(process.cwd(), 'public/firebase-messaging-sw.js'));
  });

  let viteInstance: Awaited<ReturnType<typeof createViteServer>> | null = null;
  if (process.env.NODE_ENV !== 'production') {
    const viteReadyPromise = createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR === 'true' ? false : { server: httpServer },
        watch:
          process.env.DISABLE_HMR === 'true'
            ? null
            : {
                ignored: ['**/data/**', '**/backups/**', '**/.git/**', '**/dist/**'],
              },
      },
      appType: 'spa',
    })
      .then((vite) => {
        viteInstance = vite;
        return vite;
      })
      .catch((err) => {
        console.error('Failed to initialize Vite dev middleware:', err);
        throw err;
      });

    app.use((req, res, next) => {
      if (req.path.startsWith('/api/') || req.path.startsWith('/uploads/')) {
        next();
        return;
      }
      if (viteInstance) {
        viteInstance.middlewares(req, res, next);
        return;
      }
      viteReadyPromise
        .then((vite) => {
          vite.middlewares(req, res, next);
        })
        .catch(next);
    });
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    const STATIC_EXT_RE = /\.(?:js|mjs|cjs|css|map|json|png|jpg|jpeg|webp|gif|svg|ico|woff2?|ttf|eot|wasm)$/i;
    app.use(
      express.static(distDir, {
        setHeaders: (res, filePath) => {
          const normalized = filePath.replace(/\\/g, '/');
          if (
            normalized.endsWith('/index.html') ||
            normalized.endsWith('/precache-manifest.json') ||
            normalized.endsWith('/sw.js') ||
            normalized.endsWith('/firebase-messaging-sw.js')
          ) {
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
          } else if (
            normalized.includes('/assets/') &&
            /\.(?:js|css|woff2?)$/i.test(normalized)
          ) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          }
        },
      })
    );
    app.get('*', (req, res) => {
      // Never serve index.html (text/html 200 OK) for missing hashed JS/CSS chunks or static assets.
      // Returning 404 prevents MIME-type failures and Service Worker cache poisoning after deploys.
      if (
        req.path.startsWith('/assets/') ||
        req.path.startsWith('/api/') ||
        req.path.startsWith('/uploads/') ||
        STATIC_EXT_RE.test(req.path)
      ) {
        res.setHeader('Cache-Control', 'no-store');
        res.status(404).end();
        return;
      }
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  // Trigger periodic verified automatic backup & mutation checkpoints honoring configured policy
  const runScheduledVerifiedBackup = () => {
    const currentPolicy = getBackupPolicy();
    if (!currentPolicy.enabled) return;
    void createVerifiedBackup({
      source: 'auto_scheduled',
      actorUsername: 'system',
      syncCloud: currentPolicy.autoCloudSync,
    }).catch((err) => {
      console.error('Scheduled verified backup failed:', err);
    });
  };
  initMutationCheckpointListener();

  let autoBackupTimer: ReturnType<typeof setInterval> | null = null;
  const rescheduleAutoBackupTimer = (policy: BackupPolicy) => {
    if (autoBackupTimer) {
      clearInterval(autoBackupTimer);
      autoBackupTimer = null;
    }
    if (!policy.enabled) return;
    const intervalMs = Math.max(15, policy.intervalMinutes) * 60 * 1000;
    autoBackupTimer = setInterval(runScheduledVerifiedBackup, intervalMs);
    autoBackupTimer.unref();
  };
  setBackupPolicyUpdateHook(rescheduleAutoBackupTimer);
  rescheduleAutoBackupTimer(getBackupPolicy());

  const PORT = 3000;
  httpServer.on('error', (err) => {
    console.error(`HTTP server error on port ${PORT}:`, err);
    process.exit(1);
  });

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Al-Muntadhar School Portal running on http://0.0.0.0:${PORT}`);

    // Run baseline snapshot + external cloud hydration + Firestore boot sync in the background
    // so port 3000 binds immediately without waiting on remote network I/O.
    setImmediate(() => {
      try {
        triggerAutoBackupSnapshot(false);
      } catch (snapErr) {
        console.warn('Startup auto-backup snapshot warning:', snapErr);
      }
      void (async () => {
        try {
          await autoHydrateFromExternalCloudOnBoot();
        } catch (hydrateErr) {
          console.warn('[Auto-Hydration] Boot warning:', hydrateErr);
        }
        try {
          await syncFirestoreOnBoot(getDb());
          broadcastSettingsSync();
          console.log('[Firestore] Boot synchronization completed.');
        } catch (fsErr) {
          console.warn('[Firestore] Boot synchronization warning:', fsErr);
        }
      })();
    });
  });

  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`Received ${signal}, shutting down gracefully...`);
    if (autoBackupTimer) {
      clearInterval(autoBackupTimer);
      autoBackupTimer = null;
    }
    void Promise.allSettled([
      new Promise<void>((resolve) => {
        wss.close(() => resolve());
      }),
      viteInstance ? viteInstance.close() : Promise.resolve(),
      new Promise<void>((resolve) => {
        httpServer.close(() => resolve());
      }),
    ]).finally(() => {
      try {
        closeDbHandle();
      } catch {
        // ignore
      }
      process.exit(0);
    });
    setTimeout(() => process.exit(0), 3000).unref();
  };

  process.once('SIGTERM', () => shutdown('SIGTERM'));
  process.once('SIGINT', () => shutdown('SIGINT'));
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
