/**
 * Centralized identity resolution, normalization, unified session card,
 * structured Firestore error classification, and Auth write-guard helpers
 * for بوابة إعدادية المنتظر.
 *
 * Pure module with lazy browser-side Firebase imports so every helper is
 * directly unit-testable under `node:test` without mocks or extra servers.
 */

export type PortalRole =
  | 'student'
  | 'parent'
  | 'teacher'
  | 'assistant'
  | 'principal'
  | 'admin';

export type PortalCollectionName = 'students' | 'users' | 'admins' | 'school_admins';

export type IdentityErrorKind = 'permission' | 'network' | 'auth' | 'not_found' | 'unknown';

export interface ClassifiedFirestoreError {
  kind: IdentityErrorKind;
  code: string;
  message: string;
  userMessage: string;
  collection: string;
  query?: string;
  retryable: boolean;
}

export interface UnifiedIdentityCard {
  role: PortalRole;
  collection: PortalCollectionName;
  docId: string;
  id: number | string;
  code: string;
  inquiryCode?: string;
  studentId?: number | string | null;
  nationalId?: string;
  username?: string;
  email?: string;
  fullName: string;
  classId?: number;
  className?: string;
  sectionId?: number;
  sectionName?: string;
  academicYearId?: number | null;
  isActive: boolean;
  uid?: string | null;
  resolvedAt: string;
}

export interface RawFirestoreRecord {
  id: string;
  data: Record<string, unknown>;
}

export interface IdentityFirestoreAdapter {
  getDocById(collectionName: string, docId: string): Promise<RawFirestoreRecord | null>;
  queryByField(
    collectionName: string,
    field: string,
    value: string | number
  ): Promise<RawFirestoreRecord[]>;
}

export type ResolveIdentityResult =
  | {
      status: 'found';
      identity: UnifiedIdentityCard;
      matches: UnifiedIdentityCard[];
      collection: PortalCollectionName;
    }
  | {
      status: 'not_found';
      collection: PortalCollectionName;
      normalizedId: string;
    }
  | {
      status: 'error';
      error: ClassifiedFirestoreError;
    };

export interface ResolveIdentityParams {
  role: PortalRole;
  identifier: unknown;
  yearId?: number | null;
  strictYear?: boolean;
  collections?: PortalCollectionName[];
  adapter?: IdentityFirestoreAdapter;
  persistSession?: boolean;
}

export interface AuthWriteGuardResult {
  ok: true;
  uid: string;
  email: string;
}

export interface AuthWriteGuardFailure {
  ok: false;
  code: 'unauthenticated' | 'email_unverified';
  message: string;
}

const ARABIC_INDIC_DIGIT_MAP: Record<string, string> = {
  '٠': '0',
  '١': '1',
  '٢': '2',
  '٣': '3',
  '٤': '4',
  '٥': '5',
  '٦': '6',
  '٧': '7',
  '٨': '8',
  '٩': '9',
  '۰': '0',
  '۱': '1',
  '۲': '2',
  '۳': '3',
  '۴': '4',
  '۵': '5',
  '۶': '6',
  '۷': '7',
  '۸': '8',
  '۹': '9',
};

const INVISIBLE_CHARS_RE = /[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g;

/**
 * Converts Arabic/Indic digits (٠-٩, ۰-۹) to English (0-9) and strips
 * invisible directional characters and redundant whitespace.
 */
export function normalizeId(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return '';
    return String(Math.trunc(value) === value ? value : value).trim();
  }
  const raw = String(value).replace(INVISIBLE_CHARS_RE, '');
  let converted = '';
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    converted += ARABIC_INDIC_DIGIT_MAP[ch] ?? ch;
  }
  return converted.replace(/\s+/g, ' ').trim();
}

/**
 * Normalizes an identifier specifically for compact ID/code comparisons (no inner spaces).
 */
export function normalizeCompactId(value: unknown): string {
  return normalizeId(value).replace(/\s+/g, '').replace(/^@+/, '');
}

/**
 * Parses a numeric value from a normalized identifier if it represents a safe finite integer.
 */
export function parseNumericId(normalized: string): number | null {
  const compact = normalized.replace(/\s+/g, '');
  if (!/^\d+$/.test(compact)) return null;
  const num = Number(compact);
  return Number.isSafeInteger(num) ? num : null;
}

/**
 * Returns the primary Firestore collection for a given portal role.
 */
export function getCollectionForRole(role: PortalRole): PortalCollectionName {
  if (role === 'student' || role === 'parent') return 'students';
  if (role === 'teacher') return 'users';
  return 'admins';
}

function getDefaultCollectionsForRole(role: PortalRole): PortalCollectionName[] {
  if (role === 'student' || role === 'parent') return ['students'];
  if (role === 'teacher') return ['users', 'school_admins'];
  return ['admins', 'school_admins', 'users'];
}

function extractRawErrorCode(error: unknown): string {
  if (!error || typeof error !== 'object') return '';
  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' ? code.trim().toLowerCase() : '';
}

function extractRawErrorMessage(error: unknown): string {
  if (!error) return '';
  if (error instanceof Error) return error.message || '';
  if (typeof error === 'object') {
    const msg = (error as { message?: unknown }).message;
    if (typeof msg === 'string') return msg;
  }
  return String(error);
}

/**
 * Classifies a Firestore / Firebase error into a clear Arabic user message
 * and logs `{ collection, code, message }` to `console.error` so real errors
 * are never silently disguised as "student not found".
 */
export function classifyFirestoreError(
  error: unknown,
  collectionName: string,
  options?: { log?: boolean; query?: string }
): ClassifiedFirestoreError {
  const code = extractRawErrorCode(error);
  const message = extractRawErrorMessage(error);
  const lowerMsg = message.toLowerCase();
  const status =
    error && typeof error === 'object' && typeof (error as { status?: unknown }).status === 'number'
      ? (error as { status: number }).status
      : undefined;

  let kind: IdentityErrorKind = 'unknown';
  let userMessage = `تعذر الوصول إلى البيانات في (${collectionName}). يرجى المحاولة مرة أخرى.`;
  let retryable = true;

  if (
    code === 'permission-denied' ||
    code === 'firestore/permission-denied' ||
    status === 403 ||
    lowerMsg.includes('missing or insufficient permissions') ||
    lowerMsg.includes('permission_denied') ||
    lowerMsg.includes('permission-denied')
  ) {
    kind = 'permission';
    userMessage =
      'تعذر قراءة أو حفظ البيانات بسبب صلاحيات الوصول (Permission Denied). يرجى تسجيل الدخول بحساب Google الموثق أو إعادة المحاولة.';
    retryable = true;
  } else if (
    code === 'unauthenticated' ||
    code === 'firestore/unauthenticated' ||
    code.startsWith('auth/') ||
    status === 401
  ) {
    kind = 'auth';
    userMessage = 'يرجى تسجيل الدخول بحساب Google الموثق أولاً للمتابعة.';
    retryable = false;
  } else if (
    code === 'unavailable' ||
    code === 'deadline-exceeded' ||
    code === 'resource-exhausted' ||
    code === 'cancelled' ||
    code === 'aborted' ||
    code === 'auth/network-request-failed' ||
    status === 503 ||
    status === 504 ||
    lowerMsg.includes('network') ||
    lowerMsg.includes('offline') ||
    lowerMsg.includes('failed to fetch') ||
    lowerMsg.includes('timed out') ||
    lowerMsg.includes('unavailable')
  ) {
    kind = 'network';
    userMessage =
      'تعذر الاتصال بقاعدة البيانات بسبب مشكلة في الشبكة. تحقق من الإنترنت ثم اضغط إعادة المحاولة.';
    retryable = true;
  }

  const classified: ClassifiedFirestoreError = {
    kind,
    code: code || (status ? `http_${status}` : 'unknown'),
    message,
    userMessage,
    collection: collectionName,
    ...(options?.query ? { query: options.query } : {}),
    retryable,
  };

  if (options?.log !== false) {
    console.error('[portalCore][FirestoreError]', {
      collection: classified.collection,
      ...(classified.query ? { query: classified.query } : {}),
      code: classified.code,
      kind: classified.kind,
      message: classified.message,
    });
  }

  return classified;
}

/**
 * Pure check: staff login MUST start Google Auth before reading `admins` or `users`
 * whenever there is no active Firebase Auth user (`auth.currentUser == null`).
 */
export function shouldStartGoogleAuthBeforeStaffRead(
  currentUser: { uid?: string | null; email?: string | null } | null | undefined
): boolean {
  return !currentUser || !currentUser.uid;
}

/**
 * Pure check: never display "لا يوجد سجل قيد" when a permission/network/auth error occurred.
 */
export function shouldShowNotEnrolledBanner(params: {
  yearStudentLoaded: boolean;
  enrolledInSelectedYear: boolean;
  yearStudentError: string | null | undefined;
  attendanceErrorKind?: IdentityErrorKind | null;
  gradesErrorKind?: IdentityErrorKind | null;
}): boolean {
  if (!params.yearStudentLoaded) return false;
  if (params.enrolledInSelectedYear) return false;
  if (params.yearStudentError) return false;
  if (params.attendanceErrorKind && params.attendanceErrorKind !== 'not_found') return false;
  if (params.gradesErrorKind && params.gradesErrorKind !== 'not_found') return false;
  return true;
}

const IDENTITY_MATCH_FIELDS = [
  'code',
  'inquiryCode',
  'studentId',
  'nationalId',
  'username',
  'email',
] as const;

/**
 * Checks whether a Firestore document matches the given identifier against
 * `doc.id` or any canonical identity field as BOTH string and number.
 */
export function matchesIdentityRecord(
  docId: string,
  data: Record<string, unknown>,
  rawIdentifier: unknown
): boolean {
  const norm = normalizeId(rawIdentifier);
  if (!norm) return false;
  const compact = normalizeCompactId(rawIdentifier);
  const lower = norm.toLowerCase();
  const compactLower = compact.toLowerCase();
  const numeric = parseNumericId(compact);

  const checkCandidate = (val: unknown): boolean => {
    if (val === null || val === undefined) return false;
    const valNorm = normalizeId(val);
    if (!valNorm) return false;
    const valCompact = normalizeCompactId(val);
    if (valNorm === norm || valCompact === compact) return true;
    if (valNorm.toLowerCase() === lower || valCompact.toLowerCase() === compactLower) return true;
    if (numeric !== null) {
      const valNum = parseNumericId(valCompact);
      if (valNum !== null && valNum === numeric) return true;
    }
    return false;
  };

  if (checkCandidate(docId)) return true;

  for (const field of IDENTITY_MATCH_FIELDS) {
    if (checkCandidate(data[field])) return true;
  }
  return false;
}

function readOptionalYearId(data: Record<string, unknown>): number | null {
  const raw = data.academicYearId ?? data.yearId ?? data.year;
  if (raw === null || raw === undefined || raw === '') return null;
  const num = Number(raw);
  return Number.isFinite(num) && num > 0 ? num : null;
}

function toUnifiedIdentityCard(
  role: PortalRole,
  collection: PortalCollectionName,
  rec: RawFirestoreRecord
): UnifiedIdentityCard {
  const d = rec.data || {};
  const inquiryCode = normalizeCompactId(d.inquiryCode ?? d.nationalId ?? d.code ?? rec.id);
  const nationalId = normalizeCompactId(d.nationalId ?? d.inquiryCode ?? d.code ?? '');
  const username = normalizeCompactId(d.username ?? '');
  const email = normalizeId(d.email ?? d.linkedGoogleEmail ?? d.googleEmail ?? '').toLowerCase();
  const code =
    role === 'student' || role === 'parent'
      ? inquiryCode || normalizeCompactId(rec.id)
      : username || email || inquiryCode || normalizeCompactId(rec.id);

  const studentIdRaw = d.studentId ?? d.id;
  const studentId =
    studentIdRaw !== null && studentIdRaw !== undefined && studentIdRaw !== ''
      ? typeof studentIdRaw === 'number' || typeof studentIdRaw === 'string'
        ? studentIdRaw
        : String(studentIdRaw)
      : null;

  const yearId = readOptionalYearId(d);
  const classIdNum = Number(d.classId);
  const sectionIdNum = Number(d.sectionId);

  return {
    role,
    collection,
    docId: rec.id,
    id: studentId ?? rec.id,
    code,
    ...(inquiryCode ? { inquiryCode } : {}),
    studentId,
    ...(nationalId ? { nationalId } : {}),
    ...(username ? { username } : {}),
    ...(email ? { email } : {}),
    fullName: String(d.fullName || d.name || d.displayName || code || rec.id).trim(),
    ...(Number.isFinite(classIdNum) && classIdNum > 0 ? { classId: classIdNum } : {}),
    ...(d.className ? { className: String(d.className).trim() } : {}),
    ...(Number.isFinite(sectionIdNum) && sectionIdNum > 0 ? { sectionId: sectionIdNum } : {}),
    ...(d.sectionName ? { sectionName: String(d.sectionName).trim() } : {}),
    academicYearId: yearId,
    isActive: d.isActive !== undefined ? Boolean(d.isActive) : true,
    uid: d.linkedGoogleUid ? String(d.linkedGoogleUid) : d.uid ? String(d.uid) : null,
    resolvedAt: new Date().toISOString(),
  };
}

/**
 * Selects the best identity record across academic years.
 * IMPORTANT: Never rejects a candidate solely because `year` / `academicYearId`
 * is missing or unspecified.
 */
export function pickIdentityByYear<
  T extends { academicYearId?: number | null; isActive?: boolean; id?: number | string }
>(candidates: T[], yearId?: number | null, strictYear = false): T | null {
  if (!candidates.length) return null;

  const activeFirst = [...candidates].sort((a, b) => {
    const aActive = a.isActive !== false ? 1 : 0;
    const bActive = b.isActive !== false ? 1 : 0;
    if (aActive !== bActive) return bActive - aActive;
    const aYear = a.academicYearId ?? 0;
    const bYear = b.academicYearId ?? 0;
    return bYear - aYear;
  });

  if (yearId && yearId > 0) {
    const exact = activeFirst.find((c) => Number(c.academicYearId) === Number(yearId));
    if (exact) return exact;
    // Do NOT reject records whose year/academicYearId is missing or unspecified
    const unspecifiedYear = activeFirst.find(
      (c) => c.academicYearId === null || c.academicYearId === undefined || c.academicYearId === 0
    );
    if (unspecifiedYear) return unspecifiedYear;
    if (strictYear) return null;
  }

  return activeFirst[0] ?? null;
}

async function createDefaultFirestoreAdapter(): Promise<IdentityFirestoreAdapter> {
  const [{ db, resilientGetDoc, resilientGetDocs }, firestore] = await Promise.all([
    import('../lib/firebase.ts'),
    import('firebase/firestore'),
  ]);

  return {
    async getDocById(collectionName: string, docId: string): Promise<RawFirestoreRecord | null> {
      const snap = await resilientGetDoc(firestore.doc(db, collectionName, docId));
      if (!snap || !snap.exists()) return null;
      return { id: snap.id, data: snap.data() as Record<string, unknown> };
    },
    async queryByField(
      collectionName: string,
      field: string,
      value: string | number
    ): Promise<RawFirestoreRecord[]> {
      const q = firestore.query(
        firestore.collection(db, collectionName),
        firestore.where(field, '==', value)
      );
      const snap = await resilientGetDocs(q);
      if (!snap) return [];
      const rows: RawFirestoreRecord[] = [];
      snap.forEach((d) => {
        rows.push({ id: d.id, data: d.data() as Record<string, unknown> });
      });
      return rows;
    },
  };
}

/**
 * Unified identity lookup across `students`, `users`, and `admins` (plus legacy
 * `school_admins` fallback). Never swallows permission/network errors into `not_found`.
 */
export async function resolveIdentity(
  params: ResolveIdentityParams
): Promise<ResolveIdentityResult> {
  const normalized = normalizeId(params.identifier);
  const compact = normalizeCompactId(params.identifier);
  const primaryCollection = getCollectionForRole(params.role);

  if (!normalized && !compact) {
    return { status: 'not_found', collection: primaryCollection, normalizedId: '' };
  }

  const adapter = params.adapter ?? (await createDefaultFirestoreAdapter());
  const collections = params.collections ?? getDefaultCollectionsForRole(params.role);
  const numeric = parseNumericId(compact);
  const lowerEmailOrUser = compact.toLowerCase();

  const searchValues: Array<string | number> = [];
  const pushUnique = (v: string | number) => {
    if (v === '' || v === null || v === undefined) return;
    if (!searchValues.includes(v)) searchValues.push(v);
  };
  pushUnique(compact);
  if (normalized !== compact) pushUnique(normalized);
  if (lowerEmailOrUser !== compact) pushUnique(lowerEmailOrUser);
  if (numeric !== null) pushUnique(numeric);

  const fieldsForRole =
    params.role === 'student' || params.role === 'parent'
      ? (['inquiryCode', 'nationalId', 'code', 'studentId'] as const)
      : (['username', 'email', 'code', 'nationalId', 'linkedGoogleEmail'] as const);

  const collected: UnifiedIdentityCard[] = [];
  const seenKeys = new Set<string>();
  let firstError: ClassifiedFirestoreError | null = null;
  let lastErrorCollection = primaryCollection;

  const addRecord = (col: PortalCollectionName, rec: RawFirestoreRecord) => {
    const key = `${col}/${rec.id}`;
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    if (matchesIdentityRecord(rec.id, rec.data, params.identifier)) {
      collected.push(toUnifiedIdentityCard(params.role, col, rec));
    }
  };

  for (const col of collections) {
    // 1) Direct doc ID lookup
    const docIdCandidates = [compact];
    if (lowerEmailOrUser !== compact) docIdCandidates.push(lowerEmailOrUser);
    for (const candidateId of docIdCandidates) {
      if (!candidateId) continue;
      try {
        const direct = await adapter.getDocById(col, candidateId);
        if (direct) {
          addRecord(col, direct);
        }
      } catch (err) {
        lastErrorCollection = col;
        const classified = classifyFirestoreError(err, col);
        if (!firstError || classified.kind === 'permission' || classified.kind === 'network') {
          firstError = classified;
        }
      }
    }

    // 2) Field queries (both string and numeric forms)
    for (const field of fieldsForRole) {
      for (const val of searchValues) {
        // Avoid querying email fields with numbers
        if ((field === 'email' || field === 'linkedGoogleEmail') && typeof val === 'number') {
          continue;
        }
        try {
          const rows = await adapter.queryByField(col, field, val);
          for (const rec of rows) {
            addRecord(col, rec);
          }
        } catch (err) {
          lastErrorCollection = col;
          const classified = classifyFirestoreError(err, col);
          if (!firstError || classified.kind === 'permission' || classified.kind === 'network') {
            firstError = classified;
          }
        }
      }
    }

    // Stop early if we already resolved an active match in the primary/current collection
    if (collected.length > 0) {
      const candidate = pickIdentityByYear(collected, params.yearId, params.strictYear);
      if (candidate) {
        if (params.persistSession) {
          saveUnifiedSessionCard(candidate);
        }
        return {
          status: 'found',
          identity: candidate,
          matches: collected,
          collection: candidate.collection,
        };
      }
    }
  }

  if (collected.length > 0) {
    const fallback = pickIdentityByYear(collected, params.yearId, false);
    if (fallback) {
      if (params.persistSession) {
        saveUnifiedSessionCard(fallback);
      }
      return {
        status: 'found',
        identity: fallback,
        matches: collected,
        collection: fallback.collection,
      };
    }
  }

  // Never turn permission / network / auth errors into "not_found"
  if (firstError) {
    return {
      status: 'error',
      error: {
        ...firstError,
        collection: firstError.collection || lastErrorCollection,
      },
    };
  }

  return {
    status: 'not_found',
    collection: primaryCollection,
    normalizedId: compact || normalized,
  };
}

// ---------------------------------------------------------------------------
// Unified Session Card (in-memory global state synced with localStorage)
// ---------------------------------------------------------------------------

const UNIFIED_SESSION_STORAGE_KEY = 'almuntadhar_unified_session_card_v1';
let inMemorySessionCard: UnifiedIdentityCard | null = null;
const sessionListeners = new Set<(card: UnifiedIdentityCard | null) => void>();

function getSafeStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    return null;
  }
  return null;
}

function notifySessionListeners() {
  for (const listener of sessionListeners) {
    try {
      listener(inMemorySessionCard);
    } catch {
      // ignore subscriber error
    }
  }
}

export function saveUnifiedSessionCard(card: UnifiedIdentityCard): UnifiedIdentityCard {
  inMemorySessionCard = { ...card, resolvedAt: card.resolvedAt || new Date().toISOString() };
  const storage = getSafeStorage();
  if (storage) {
    try {
      storage.setItem(UNIFIED_SESSION_STORAGE_KEY, JSON.stringify(inMemorySessionCard));
    } catch {
      // ignore quota error
    }
  }
  notifySessionListeners();
  return inMemorySessionCard;
}

export function loadUnifiedSessionCard(): UnifiedIdentityCard | null {
  if (inMemorySessionCard) return inMemorySessionCard;
  const storage = getSafeStorage();
  if (!storage) return null;
  try {
    const raw = storage.getItem(UNIFIED_SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as UnifiedIdentityCard;
    if (parsed && typeof parsed === 'object' && parsed.code && parsed.role) {
      inMemorySessionCard = parsed;
      return parsed;
    }
  } catch {
    return null;
  }
  return null;
}

export function clearUnifiedSessionCard(): void {
  inMemorySessionCard = null;
  const storage = getSafeStorage();
  if (storage) {
    try {
      storage.removeItem(UNIFIED_SESSION_STORAGE_KEY);
    } catch {
      // ignore
    }
  }
  notifySessionListeners();
}

export function subscribeUnifiedSessionCard(
  listener: (card: UnifiedIdentityCard | null) => void
): () => void {
  sessionListeners.add(listener);
  return () => {
    sessionListeners.delete(listener);
  };
}

// ---------------------------------------------------------------------------
// Firebase Auth write guard (used before Objections & Inquiries writes)
// ---------------------------------------------------------------------------

/**
 * Verifies an active Firebase Auth user exists before writing to Firestore.
 * Accepts an optional `overrideUser` for pure unit tests.
 */
export async function requireFirebaseAuthForWrite(
  actionLabel: string,
  overrideUser?: { uid?: string | null; email?: string | null; emailVerified?: boolean } | null
): Promise<AuthWriteGuardResult | AuthWriteGuardFailure> {
  let user: { uid?: string | null; email?: string | null; emailVerified?: boolean } | null =
    overrideUser !== undefined ? overrideUser : null;

  if (overrideUser === undefined) {
    const { auth, ensureAuthReady } = await import('../lib/firebase.ts');
    try {
      user = (await ensureAuthReady()) ?? auth.currentUser;
    } catch {
      user = auth.currentUser;
    }
  }

  if (!user || !user.uid) {
    return {
      ok: false,
      code: 'unauthenticated',
      message: `يلزم تسجيل الدخول بحساب Google الموثق قبل ${actionLabel}. يرجى تسجيل الدخول أولاً ثم إعادة المحاولة.`,
    };
  }

  if (user.emailVerified === false) {
    return {
      ok: false,
      code: 'email_unverified',
      message: `حساب Google الحالي غير موثق بالبريد الإلكتروني. يرجى تأكيد الحساب قبل ${actionLabel}.`,
    };
  }

  return {
    ok: true,
    uid: user.uid,
    email: String(user.email || '').trim().toLowerCase(),
  };
}

/**
 * Formats a unified Arabic error message for UI display, ensuring permission
 * and network errors never appear as "not found".
 */
export function formatErrorForRoleUI(
  error: unknown,
  collectionName: string,
  notFoundFallbackMessage: string
): { message: string; retryable: boolean; kind: IdentityErrorKind; code: string } {
  const classified = classifyFirestoreError(error, collectionName);
  if (classified.kind === 'not_found') {
    return {
      message: notFoundFallbackMessage,
      retryable: false,
      kind: 'not_found',
      code: classified.code,
    };
  }
  return {
    message: classified.userMessage,
    retryable: classified.retryable,
    kind: classified.kind,
    code: classified.code,
  };
}

// ---------------------------------------------------------------------------
// Auth-First structured error logger & academic year fallback helpers
// ---------------------------------------------------------------------------

export type AuthFirestoreOperation = 'get' | 'query' | 'update' | 'create' | 'delete';

export interface AuthFirestoreErrorLogEntry {
  collection: string;
  operation: AuthFirestoreOperation;
  code: string;
  message: string;
  kind: IdentityErrorKind;
  userMessage: string;
  retryable: boolean;
}

/**
 * Logs every login / auth Firestore failure with explicit collection name,
 * operation (`get`/`query`/`update`), `error.code`, and `error.message`.
 */
export function logAuthFirestoreError(params: {
  collection: string;
  operation: AuthFirestoreOperation;
  error: unknown;
  query?: string;
}): AuthFirestoreErrorLogEntry {
  const classified = classifyFirestoreError(params.error, params.collection, {
    log: false,
    query: params.query,
  });
  const entry: AuthFirestoreErrorLogEntry = {
    collection: params.collection,
    operation: params.operation,
    code: classified.code,
    message: classified.message,
    kind: classified.kind,
    userMessage: classified.userMessage,
    retryable: classified.retryable,
  };
  console.error('[AuthFlow][FirestoreError]', {
    collection: entry.collection,
    operation: entry.operation,
    code: entry.code,
    message: entry.message,
    ...(params.query ? { query: params.query } : {}),
  });
  return entry;
}

export interface FallbackAcademicYearShape {
  id: number;
  name: string;
  isCurrent: boolean;
  isActive: boolean;
  grade6MaxFailSubjects: number;
  grade6DecisionBonus: number;
  exemptionGeneralMinAvg: number;
  exemptionMinSubject: number;
  exemptionIndividualMin: number;
  attendanceLessonsPerDay: number;
  attendanceLessonsToDay: number;
  attendanceWarning1Days: number;
  attendanceWarning2Days: number;
  attendanceWarning3Days: number;
  createdAt: string;
}

export const DEFAULT_FALLBACK_ACADEMIC_YEAR: FallbackAcademicYearShape = {
  id: 1,
  name: '2026 - 2027',
  isCurrent: true,
  isActive: true,
  grade6MaxFailSubjects: 3,
  grade6DecisionBonus: 10,
  exemptionGeneralMinAvg: 75,
  exemptionMinSubject: 75,
  exemptionIndividualMin: 90,
  attendanceLessonsPerDay: 6,
  attendanceLessonsToDay: 4,
  attendanceWarning1Days: 7,
  attendanceWarning2Days: 14,
  attendanceWarning3Days: 21,
  createdAt: '',
};

/**
 * Ensures the sidebar academic years selector NEVER stays empty or stuck on
 * "جاري تحميل الأعوام..." if Firestore returns empty or errors.
 */
export function resolveAcademicYearsWithFallback<T extends { id: number; name: string; isCurrent?: boolean; isActive?: boolean }>(
  years: T[] | null | undefined,
  settingsYearName?: string | null
): Array<T | FallbackAcademicYearShape> {
  if (Array.isArray(years) && years.length > 0) {
    const valid = years.filter((y) => y && typeof y.name === 'string' && y.name.trim().length > 0);
    if (valid.length > 0) return valid;
  }
  const cleanName = typeof settingsYearName === 'string' ? settingsYearName.trim() : '';
  return [
    {
      ...DEFAULT_FALLBACK_ACADEMIC_YEAR,
      name: cleanName || DEFAULT_FALLBACK_ACADEMIC_YEAR.name,
    },
  ];
}

