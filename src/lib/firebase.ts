if (typeof console !== 'undefined') {
  const origWarn = console.warn;
  console.warn = (...args: any[]) => {
    const text = args.map((a) => String(a)).join(' ');
    if (text.includes('Detected an update time that is in the future')) {
      return;
    }
    origWarn.apply(console, args);
  };
}

import { initializeApp } from 'firebase/app';
import {
  browserLocalPersistence,
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  onIdTokenChanged,
  setPersistence,
  signInWithPopup,
  type User,
} from 'firebase/auth';
import {
  CACHE_SIZE_UNLIMITED,
  doc,
  enableIndexedDbPersistence,
  getDoc,
  getDocFromCache,
  getDocFromServer,
  getDocs,
  getDocsFromCache,
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  waitForPendingWrites,
  type DocumentData,
  type DocumentReference,
  type DocumentSnapshot,
  type Firestore,
  type Query,
  type QuerySnapshot,
} from 'firebase/firestore';
import {
  deleteObject,
  getDownloadURL,
  getStorage,
  ref,
  uploadBytes,
  uploadBytesResumable,
} from 'firebase/storage';
import { setFirebaseIdToken } from './api.ts';
import { formatFirebaseAuthErrorArabic } from './pwaAuthRules.ts';

export const firebaseConfig = {
  apiKey: "AIzaSyDTGSx37dSpEhqYam465e3sncRBslNqpAU",
  authDomain: "mntzr2023-56d09.firebaseapp.com",
  projectId: "mntzr2023-56d09",
  storageBucket: "mntzr2023-56d09.firebasestorage.app",
  messagingSenderId: "44927317875",
  appId: "1:44927317875:web:e2997ec6df043cf70ff706"
};

export const app = initializeApp(firebaseConfig);

function createPersistentFirestore(): Firestore {
  try {
    return initializeFirestore(app, {
      localCache: persistentLocalCache({
        tabManager: persistentMultipleTabManager(),
        cacheSizeBytes: CACHE_SIZE_UNLIMITED,
      }),
    });
  } catch {
    const fallbackDb = getFirestore(app);
    enableIndexedDbPersistence(fallbackDb).catch(() => {
      // Multi-tab or unsupported browser fallback handled gracefully
    });
    return fallbackDb;
  }
}

export function isClientOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

export function isFirestoreOfflineError(error: unknown): boolean {
  const msg = (error instanceof Error ? error.message : String(error)).toLowerCase();
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code || '').toLowerCase()
      : '';
  return (
    code === 'unavailable' ||
    msg.includes('client is offline') ||
    msg.includes('unavailable') ||
    msg.includes('failed to get document') ||
    msg.includes('network')
  );
}

export async function resilientGetDoc<T = DocumentData>(
  docRef: DocumentReference<T>
): Promise<DocumentSnapshot<T> | null> {
  if (isClientOffline()) {
    try {
      return await getDocFromCache(docRef);
    } catch {
      return null;
    }
  }
  try {
    return await getDoc(docRef);
  } catch (err) {
    if (isFirestoreOfflineError(err) || isClientOffline()) {
      try {
        return await getDocFromCache(docRef);
      } catch {
        return null;
      }
    }
    throw err;
  }
}

export async function resilientGetDocs<T = DocumentData>(
  qOrCol: Query<T>
): Promise<QuerySnapshot<T> | null> {
  if (isClientOffline()) {
    try {
      return await getDocsFromCache(qOrCol);
    } catch {
      return null;
    }
  }
  try {
    return await getDocs(qOrCol);
  } catch (err) {
    if (isFirestoreOfflineError(err) || isClientOffline()) {
      try {
        return await getDocsFromCache(qOrCol);
      } catch {
        return null;
      }
    }
    throw err;
  }
}

let pendingFirestoreWrites = 0;
const pendingWriteListeners = new Set<(count: number) => void>();

function notifyPendingFirestoreWrites() {
  pendingWriteListeners.forEach((cb) => {
    try {
      cb(pendingFirestoreWrites);
    } catch {
      // ignore listener errors
    }
  });
}

export function getFirestorePendingWriteCount(): number {
  return pendingFirestoreWrites;
}

export function subscribeFirestorePendingWrites(cb: (count: number) => void): () => void {
  pendingWriteListeners.add(cb);
  cb(pendingFirestoreWrites);
  return () => {
    pendingWriteListeners.delete(cb);
  };
}

export async function waitForFirestoreOnlineSync(): Promise<void> {
  if (isClientOffline()) return;
  try {
    await waitForPendingWrites(db);
    if (pendingFirestoreWrites > 0) {
      pendingFirestoreWrites = 0;
      notifyPendingFirestoreWrites();
    }
  } catch {
    // ignore when persistence is unavailable
  }
}

export async function firestoreCommitOfflineSafe(
  commitPromise: Promise<unknown>
): Promise<{ offlineQueued: boolean }> {
  if (isClientOffline()) {
    pendingFirestoreWrites += 1;
    notifyPendingFirestoreWrites();
    commitPromise
      .then(() => {
        pendingFirestoreWrites = Math.max(0, pendingFirestoreWrites - 1);
        notifyPendingFirestoreWrites();
      })
      .catch(() => {
        pendingFirestoreWrites = Math.max(0, pendingFirestoreWrites - 1);
        notifyPendingFirestoreWrites();
      });
    return { offlineQueued: true };
  }

  let finished = false;
  const watchOnline = Promise.race([
    commitPromise.then(() => {
      finished = true;
      return { offlineQueued: false };
    }),
    new Promise<{ offlineQueued: boolean }>((resolve) => {
      const checkOffline = () => {
        if (!finished && isClientOffline()) {
          pendingFirestoreWrites += 1;
          notifyPendingFirestoreWrites();
          commitPromise
            .finally(() => {
              pendingFirestoreWrites = Math.max(0, pendingFirestoreWrites - 1);
              notifyPendingFirestoreWrites();
            })
            .catch(() => {});
          window.removeEventListener('offline', checkOffline);
          resolve({ offlineQueued: true });
        }
      };
      if (typeof window !== 'undefined') {
        window.addEventListener('offline', checkOffline);
      }
      commitPromise.finally(() => {
        if (typeof window !== 'undefined') {
          window.removeEventListener('offline', checkOffline);
        }
      });
    }),
  ]);
  return await watchOnline;
}

export const db = createPersistentFirestore();
export const auth = getAuth(app);
const authPersistencePromise = setPersistence(auth, browserLocalPersistence).catch(() => {
  // Ignore persistence error in restricted private modes
});
export const storage = getStorage(app);

export async function ensureAuthReady(): Promise<void> {
  await authPersistencePromise;
  try {
    await auth.authStateReady();
  } catch {
    // ignore if browser restricts persistence
  }
}

function createFriendlyAuthError(error: unknown): Error & { code?: string } {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code || '')
      : '';
  const hostname = typeof window !== 'undefined' ? window.location.hostname : '';
  const online = typeof navigator !== 'undefined' ? navigator.onLine : true;
  const friendly = new Error(
    formatFirebaseAuthErrorArabic(error, { hostname, online })
  ) as Error & { code?: string };
  if (code) friendly.code = code;
  return friendly;
}

function isTransientAuthNetworkError(error: unknown): boolean {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code || '').toLowerCase()
      : '';
  const msg = (error instanceof Error ? error.message : String(error || '')).toLowerCase();
  return code === 'auth/network-request-failed' || msg.includes('network-request-failed');
}

async function signInWithPopupWithRetry(provider: GoogleAuthProvider) {
  if (isClientOffline()) {
    throw createFriendlyAuthError({ code: 'auth/network-request-failed' });
  }
  await ensureAuthReady();
  let lastErr: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      return await signInWithPopup(auth, provider);
    } catch (err) {
      lastErr = err;
      if (attempt === 0 && isTransientAuthNetworkError(err) && !isClientOffline()) {
        await new Promise((r) => setTimeout(r, 700));
        continue;
      }
      throw createFriendlyAuthError(err);
    }
  }
  throw createFriendlyAuthError(lastErr);
}

export const googleProvider = new GoogleAuthProvider();
googleProvider.addScope('https://www.googleapis.com/auth/spreadsheets');

async function compressImageFileToBlobAndDataUrl(
  file: File,
  maxDim = 1100,
  quality = 0.8
): Promise<{ blob: Blob; dataUrl: string }> {
  const rawDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('تعذر قراءة ملف الصورة المحدد.'));
    reader.readAsDataURL(file);
  });

  if (typeof document === 'undefined') {
    const fallbackBlob = new Blob([await file.arrayBuffer()], { type: file.type || 'image/jpeg' });
    return { blob: fallbackBlob, dataUrl: rawDataUrl };
  }

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('تعذر معالجة الصورة المرفوعة.'));
    el.src = rawDataUrl;
  });

  let width = img.naturalWidth || img.width || 800;
  let height = img.naturalHeight || img.height || 600;
  if (width > maxDim || height > maxDim) {
    if (width >= height) {
      height = Math.round((height * maxDim) / width);
      width = maxDim;
    } else {
      width = Math.round((width * maxDim) / height);
      height = maxDim;
    }
  }

  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, width);
  canvas.height = Math.max(1, height);
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return { blob: file, dataUrl: rawDataUrl };
  }
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

  const compressedDataUrl = canvas.toDataURL('image/jpeg', quality);
  const compressedBlob = await new Promise<Blob>((resolve) => {
    canvas.toBlob(
      (b) => resolve(b || file),
      'image/jpeg',
      quality
    );
  });
  return { blob: compressedBlob, dataUrl: compressedDataUrl };
}

export async function uploadVerificationImage(
  file: File,
  requestId: string,
  kind: 'national_id' | 'selfie'
): Promise<string> {
  let { blob, dataUrl } = await compressImageFileToBlobAndDataUrl(file, 760, 0.65);
  if (dataUrl.length > 320_000) {
    const stepped = await compressImageFileToBlobAndDataUrl(file, 560, 0.55);
    blob = stepped.blob;
    dataUrl = stepped.dataUrl;
  }
  const storageRef = ref(storage, `account_requests/${requestId}/${kind}.jpg`);
  try {
    const uploadPromise = uploadBytes(storageRef, blob, {
      contentType: 'image/jpeg',
    }).then(() => getDownloadURL(storageRef));
    const timeoutPromise = new Promise<never>((_, reject) =>
      window.setTimeout(() => reject(new Error('Storage upload timeout')), 9000)
    );
    return await Promise.race([uploadPromise, timeoutPromise]);
  } catch {
    // Resilient fallback if offline or Firebase Storage rules are restricted
    return dataUrl;
  }
}

export async function uploadTeacherAvatarImage(
  file: File,
  teacherKey: string
): Promise<string> {
  const cleanKey = String(teacherKey || 'staff')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '_');
  const { blob, dataUrl } = await compressImageFileToBlobAndDataUrl(file, 360, 0.82);
  const storageRef = ref(storage, `avatars/staff_${cleanKey}_${Date.now()}.jpg`);
  try {
    const uploadPromise = uploadBytes(storageRef, blob, {
      contentType: 'image/jpeg',
    }).then(() => getDownloadURL(storageRef));
    const timeoutPromise = new Promise<never>((_, reject) =>
      window.setTimeout(() => reject(new Error('Storage upload timeout')), 9000)
    );
    return await Promise.race([uploadPromise, timeoutPromise]);
  } catch {
    return dataUrl;
  }
}

async function blobToDataUrl(blob: Blob): Promise<string> {
  return await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('تعذر قراءة الملف المرفق.'));
    reader.readAsDataURL(blob);
  });
}

export async function uploadAnnouncementMediaFile(params: {
  fileOrBlob: File | Blob;
  postId: string;
  fileName: string;
  mimeType: string;
  kind: 'image' | 'video' | 'document' | 'voice';
  onProgress?: (percent: number) => void;
}): Promise<{
  url: string;
  storagePath: string | null;
  sizeBytes: number;
  mimeType: string;
}> {
  const maxBytes = params.kind === 'video' ? 50 * 1024 * 1024 : 25 * 1024 * 1024;
  if (params.fileOrBlob.size > maxBytes) {
    throw new Error(
      `حجم الملف كبير جداً (${(params.fileOrBlob.size / (1024 * 1024)).toFixed(1)} MB). الحد الأقصى المسموح به هو ${Math.round(maxBytes / (1024 * 1024))} MB.`
    );
  }

  let uploadBlob: Blob = params.fileOrBlob;
  let contentType = params.mimeType || params.fileOrBlob.type || 'application/octet-stream';
  let compressedDataUrl: string | null = null;

  if (params.kind === 'image' && params.fileOrBlob instanceof File) {
    try {
      const compressed = await compressImageFileToBlobAndDataUrl(params.fileOrBlob, 1400, 0.84);
      uploadBlob = compressed.blob;
      compressedDataUrl = compressed.dataUrl;
      contentType = 'image/jpeg';
    } catch {
      uploadBlob = params.fileOrBlob;
    }
  }

  const safeName = String(params.fileName || `${params.kind}_file`)
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .slice(0, 80);
  const storagePath = `announcements/${params.postId}/${safeName}`;
  const storageRef = ref(storage, storagePath);

  if (isClientOffline()) {
    if ((params.kind === 'image' || params.kind === 'voice') && uploadBlob.size <= 650 * 1024) {
      const fallbackUrl = compressedDataUrl || (await blobToDataUrl(uploadBlob));
      params.onProgress?.(100);
      return {
        url: fallbackUrl,
        storagePath: null,
        sizeBytes: uploadBlob.size,
        mimeType: contentType,
      };
    }
    throw new Error(
      'أنت غير متصل بالإنترنت حالياً؛ يمكن إرسال النصوص أو الصور الخفيفة والبصمات الصوتية القصيرة وستُزامن تلقائياً عند عودة الاتصال.'
    );
  }

  try {
    params.onProgress?.(25);
    const dataUrl = compressedDataUrl || (await blobToDataUrl(uploadBlob));
    const resp = await fetch('/api/announcements/upload', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({
        fileName: params.fileName || `${params.kind}_file`,
        mimeType: contentType,
        kind: params.kind,
        dataBase64: dataUrl,
      }),
    });
    if (resp.ok) {
      const json = (await resp.json()) as {
        url: string;
        storagePath: string | null;
        sizeBytes: number;
        mimeType: string;
      };
      params.onProgress?.(100);
      return json;
    }
  } catch {
    // Fall through to Firebase Storage or inline fallback
  }

  try {
    const url = await new Promise<string>((resolve, reject) => {
      const task = uploadBytesResumable(storageRef, uploadBlob, { contentType });
      const timeoutId = window.setTimeout(() => {
        try {
          task.cancel();
        } catch {
          // ignore
        }
        reject(new Error('Storage upload timeout'));
      }, 25000);

      task.on(
        'state_changed',
        (snapshot) => {
          if (snapshot.totalBytes > 0) {
            const pct = Math.round((snapshot.bytesTransferred / snapshot.totalBytes) * 100);
            params.onProgress?.(pct);
          }
        },
        (err) => {
          window.clearTimeout(timeoutId);
          reject(err);
        },
        async () => {
          window.clearTimeout(timeoutId);
          try {
            const dl = await getDownloadURL(task.snapshot.ref);
            params.onProgress?.(100);
            resolve(dl);
          } catch (e) {
            reject(e);
          }
        }
      );
    });

    return {
      url,
      storagePath,
      sizeBytes: uploadBlob.size,
      mimeType: contentType,
    };
  } catch (err) {
    // Graceful inline persistence fallback for images, voice notes, and light files
    if (uploadBlob.size <= 750 * 1024) {
      const fallbackUrl = compressedDataUrl || (await blobToDataUrl(uploadBlob));
      params.onProgress?.(100);
      return {
        url: fallbackUrl,
        storagePath: null,
        sizeBytes: uploadBlob.size,
        mimeType: contentType,
      };
    }
    throw new Error(
      err instanceof Error && err.message !== 'Storage upload timeout'
        ? `تعذر رفع الملف: ${err.message}`
        : 'تعذر رفع الملف الكبير حالياً (تحقق من الاتصال بالإنترنت).'
    );
  }
}

export async function deleteAnnouncementStorageFile(storagePath?: string | null): Promise<void> {
  const clean = String(storagePath || '').trim();
  if (!clean) return;
  try {
    await deleteObject(ref(storage, clean));
  } catch {
    // Ignore already-deleted or offline cleanup errors
  }
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: Array<{
      providerId?: string | null;
      email?: string | null;
    }>;
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid ?? null,
      email: auth.currentUser?.email ?? null,
      emailVerified: auth.currentUser?.emailVerified ?? null,
      isAnonymous: auth.currentUser?.isAnonymous ?? null,
      tenantId: auth.currentUser?.tenantId ?? null,
      providerInfo:
        auth.currentUser?.providerData?.map((p) => ({
          providerId: p.providerId,
          email: p.email,
        })) ?? [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error:', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export function formatFirestoreUiError(
  error: unknown,
  fallback = 'فشلت عملية الحفظ في Cloud Firestore.'
): string {
  const raw = error instanceof Error ? error.message : String(error ?? '');
  const trimmed = raw.trim();
  if (!trimmed) return fallback;

  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const parsed = JSON.parse(trimmed) as Partial<FirestoreErrorInfo>;
      if (parsed && typeof parsed.error === 'string' && parsed.error.trim()) {
        const pathLabel = parsed.path ? ` (${parsed.path})` : '';
        return `${fallback}${pathLabel}\nالسبب: ${parsed.error}`;
      }
    } catch {
      // fall through to raw message
    }
  }

  if (trimmed === fallback || trimmed.includes(fallback)) {
    return trimmed;
  }
  return `${fallback}\nالسبب: ${trimmed}`;
}

export async function testFirestoreConnection(): Promise<{
  ok: boolean;
  latencyMs: number;
  error?: string;
}> {
  const started = Date.now();
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return { ok: true, latencyMs: Date.now() - started };
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    if (msg.includes('the client is offline')) {
      console.error('يرجى التحقق من اتصال وإعدادات Firebase.');
    }
    return { ok: false, latencyMs: Date.now() - started, error: msg };
  }
}

// In-memory OAuth access token caches (never stored in localStorage or sessionStorage)
let isSigningIn = false;
let cachedAccessToken: string | null = null;
let cachedDriveAccessToken: string | null = null;
let cachedDriveEmail: string | null = null;
let cachedDriveExpiresAt = 0;

function cacheDriveToken(token: string, email: string | null | undefined) {
  cachedDriveAccessToken = token;
  cachedAccessToken = token;
  cachedDriveEmail = email || null;
  cachedDriveExpiresAt = Date.now() + 55 * 60 * 1000;
}

export function getGoogleDriveToken(): string | null {
  if (!cachedDriveAccessToken) return null;
  if (cachedDriveExpiresAt > 0 && Date.now() > cachedDriveExpiresAt) {
    cachedDriveAccessToken = null;
    cachedDriveExpiresAt = 0;
    return null;
  }
  return cachedDriveAccessToken;
}

export function getGoogleDriveStatus(): {
  token: string | null;
  email: string | null;
  expiresAt: number;
  valid: boolean;
} {
  const token = getGoogleDriveToken();
  return {
    token,
    email: token ? cachedDriveEmail : null,
    expiresAt: token ? cachedDriveExpiresAt : 0,
    valid: Boolean(token),
  };
}

export function clearGoogleDriveToken(): void {
  cachedDriveAccessToken = null;
  cachedDriveEmail = null;
  cachedDriveExpiresAt = 0;
}

export function initFirebaseIdTokenSync(onToken?: (token: string | null, user: User | null) => void) {
  return onIdTokenChanged(auth, async (user) => {
    if (!user) {
      setFirebaseIdToken(null);
      onToken?.(null, null);
      return;
    }
    try {
      const tok = await user.getIdToken();
      setFirebaseIdToken(tok);
      onToken?.(tok, user);
    } catch {
      setFirebaseIdToken(null);
      onToken?.(null, user);
    }
  });
}

export async function getFreshFirebaseIdToken(): Promise<string | null> {
  if (!auth.currentUser) return null;
  try {
    const tok = await auth.currentUser.getIdToken(true);
    setFirebaseIdToken(tok);
    return tok;
  } catch {
    return null;
  }
}

export function initGoogleWorkspaceAuth(
  onAuthSuccess?: (user: User, token: string) => void,
  onAuthUnavailable?: () => void
) {
  return onAuthStateChanged(auth, (user) => {
    if (user && cachedAccessToken) {
      onAuthSuccess?.(user, cachedAccessToken);
    } else if (!isSigningIn) {
      cachedAccessToken = null;
      onAuthUnavailable?.();
    }
  });
}

export async function googleWorkspaceSignIn(): Promise<{
  user: User;
  accessToken: string;
}> {
  try {
    isSigningIn = true;
    const result = await signInWithPopupWithRetry(googleProvider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('لم يتم الحصول على رمز الوصول إلى Google Sheets.');
    }
    cachedAccessToken = credential.accessToken;
    const idTok = await result.user.getIdToken().catch(() => null);
    if (idTok) setFirebaseIdToken(idTok);
    return { user: result.user, accessToken: cachedAccessToken };
  } finally {
    isSigningIn = false;
  }
}

export function getGoogleWorkspaceToken(): string | null {
  return cachedAccessToken;
}

export function getCurrentFirebaseGoogleEmail(): string | null {
  try {
    const email = auth.currentUser?.email;
    return email && email.trim() ? email.trim().toLowerCase() : null;
  } catch {
    return null;
  }
}

export const googleGateProvider = new GoogleAuthProvider();
googleGateProvider.setCustomParameters({ prompt: 'select_account' });

export async function googleAdminGateSignIn(): Promise<{
  idToken: string;
  email: string;
  displayName: string;
  uid: string;
}> {
  try {
    isSigningIn = true;
    const result = await signInWithPopupWithRetry(googleGateProvider);
    const idToken = await result.user.getIdToken(true);
    if (!idToken || !result.user.email) {
      throw new Error('تعذر التحقق من حساب Google الخاص بك.');
    }
    setFirebaseIdToken(idToken);
    return {
      idToken,
      email: result.user.email,
      displayName: result.user.displayName || result.user.email,
      uid: result.user.uid,
    };
  } finally {
    isSigningIn = false;
  }
}

export async function googleWorkspaceSignOut(): Promise<void> {
  await auth.signOut();
  cachedAccessToken = null;
  clearGoogleDriveToken();
  setFirebaseIdToken(null);
}

export async function googleDriveBackupSignIn(): Promise<{
  user: User;
  accessToken: string;
}> {
  const driveProvider = new GoogleAuthProvider();
  driveProvider.addScope('https://www.googleapis.com/auth/drive.file');
  driveProvider.addScope('https://www.googleapis.com/auth/spreadsheets');
  driveProvider.setCustomParameters({ prompt: 'select_account' });
  try {
    isSigningIn = true;
    const result = await signInWithPopupWithRetry(driveProvider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('لم يتم الحصول على صلاحية الوصول إلى Google Drive.');
    }
    cacheDriveToken(credential.accessToken, result.user.email);
    const idTok = await result.user.getIdToken().catch(() => null);
    if (idTok) setFirebaseIdToken(idTok);
    return { user: result.user, accessToken: credential.accessToken };
  } finally {
    isSigningIn = false;
  }
}

export async function googleDriveSeparateAuthSignIn(): Promise<{
  user: User;
  accessToken: string;
  email: string;
  expiresAt: number;
}> {
  const driveOnlyProvider = new GoogleAuthProvider();
  driveOnlyProvider.addScope('https://www.googleapis.com/auth/drive.file');
  driveOnlyProvider.setCustomParameters({ prompt: 'select_account' });
  try {
    isSigningIn = true;
    const result = await signInWithPopupWithRetry(driveOnlyProvider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('لم تُمنح صلاحية الوصول إلى مجلد النسخ الاحتياطي في Google Drive.');
    }
    cacheDriveToken(credential.accessToken, result.user.email);
    const idTok = await result.user.getIdToken().catch(() => null);
    if (idTok) setFirebaseIdToken(idTok);
    return {
      user: result.user,
      accessToken: credential.accessToken,
      email: result.user.email || '',
      expiresAt: cachedDriveExpiresAt,
    };
  } finally {
    isSigningIn = false;
  }
}

export async function uploadBackupToGoogleDrive(
  accessToken: string,
  filename: string,
  blob: Blob
): Promise<{ id: string; name: string }> {
  const metadata = {
    name: filename,
    mimeType: blob.type || 'application/octet-stream',
  };
  const form = new FormData();
  form.append(
    'metadata',
    new Blob([JSON.stringify(metadata)], { type: 'application/json' })
  );
  form.append('file', blob, filename);

  const res = await fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name',
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}` },
      body: form,
    }
  );
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err?.error?.message || 'فشل رفع النسخة الاحتياطية إلى Google Drive.');
  }
  return (await res.json()) as { id: string; name: string };
}

export async function waitForFirebaseAuthUser(timeoutMs = 1500): Promise<User | null> {
  if (auth.currentUser) return auth.currentUser;
  if (isClientOffline()) return null;
  return await new Promise<User | null>((resolve) => {
    let resolved = false;
    const timer = window.setTimeout(() => {
      if (!resolved) {
        resolved = true;
        unsub();
        resolve(auth.currentUser);
      }
    }, timeoutMs);

    const unsub = onAuthStateChanged(auth, (u) => {
      if (u && !resolved) {
        resolved = true;
        window.clearTimeout(timer);
        unsub();
        resolve(u);
      }
    });
  });
}

export function sanitizeForFirestore<T>(obj: T): T {
  if (obj === undefined) return null as unknown as T;
  if (obj === null || typeof obj !== 'object') return obj;
  if (obj instanceof Date) return obj.toISOString() as unknown as T;
  if (Array.isArray(obj)) {
    return obj.map((item) => sanitizeForFirestore(item)) as unknown as T;
  }
  const cleaned: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(obj as Record<string, unknown>)) {
    if (val !== undefined) {
      cleaned[key] = sanitizeForFirestore(val);
    } else {
      cleaned[key] = null;
    }
  }
  return cleaned as T;
}


