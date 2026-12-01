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
  doc,
  enableIndexedDbPersistence,
  getDocFromServer,
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  type Firestore,
} from 'firebase/firestore';
import { getDownloadURL, getStorage, ref, uploadBytes } from 'firebase/storage';
import { setFirebaseIdToken } from './api.ts';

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

export const db = createPersistentFirestore();
export const auth = getAuth(app);
setPersistence(auth, browserLocalPersistence).catch(() => {
  // Ignore persistence error in restricted private modes
});
export const storage = getStorage(app);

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
  const { blob, dataUrl } = await compressImageFileToBlobAndDataUrl(file);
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
    const result = await signInWithPopup(auth, googleProvider);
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
    const result = await signInWithPopup(auth, googleGateProvider);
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
    const result = await signInWithPopup(auth, driveProvider);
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
    const result = await signInWithPopup(auth, driveOnlyProvider);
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
