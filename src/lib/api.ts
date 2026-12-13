import { resolveFilenameFromContentDisposition } from './controlGrouping.ts';
import { dispatchFirestoreApi, handleFirestoreDownload } from './firestoreBackend.ts';
import { getLocalKvSync, removeLocalKv, setLocalKv } from './localDbCache.ts';

const TOKEN_KEY = 'al_muntadhar_admin_token';

let inMemoryFirebaseIdToken: string | null = null;
const firebaseTokenListeners = new Set<(token: string | null) => void>();

export function getFirebaseIdToken(): string | null {
  return inMemoryFirebaseIdToken;
}

export function setFirebaseIdToken(token: string | null): void {
  const next = token && token.trim() ? token.trim() : null;
  const changed = next !== inMemoryFirebaseIdToken;
  inMemoryFirebaseIdToken = next;
  if (changed) {
    for (const listener of firebaseTokenListeners) {
      try {
        listener(next);
      } catch {
        // ignore listener error
      }
    }
  }
}

export function subscribeFirebaseIdToken(listener: (token: string | null) => void): () => void {
  firebaseTokenListeners.add(listener);
  return () => {
    firebaseTokenListeners.delete(listener);
  };
}

export function getAdminSessionToken(): string | null {
  try {
    return (
      window.localStorage.getItem(TOKEN_KEY) ||
      window.sessionStorage.getItem(TOKEN_KEY) ||
      getLocalKvSync<string>(TOKEN_KEY)
    );
  } catch {
    return getLocalKvSync<string>(TOKEN_KEY);
  }
}

export function setAdminSessionToken(token: string | null): void {
  try {
    if (token) {
      window.localStorage.setItem(TOKEN_KEY, token);
      window.sessionStorage.setItem(TOKEN_KEY, token);
      setLocalKv(TOKEN_KEY, token);
    } else {
      window.localStorage.removeItem(TOKEN_KEY);
      window.sessionStorage.removeItem(TOKEN_KEY);
      removeLocalKv(TOKEN_KEY);
    }
  } catch {
    if (token) {
      setLocalKv(TOKEN_KEY, token);
    } else {
      removeLocalKv(TOKEN_KEY);
    }
  }
}

export function resolveApiUrl(url: string): string {
  return url;
}

export class ApiError extends Error {
  status: number;
  data: any;

  constructor(message: string, status: number, data?: any) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.data = data;
  }
}

export function isStaticHostingApiError(err: unknown): boolean {
  return Boolean(
    err instanceof ApiError &&
      (err.data?.staticHostingFallback || err.status === 404 || err.status === 405)
  );
}

export async function apiFetch<T>(url: string, options?: RequestInit): Promise<T> {
  if (url.startsWith('/api/')) {
    return dispatchFirestoreApi<T>(url, options);
  }

  const extraHeaders: Record<string, string> = {};
  const adminTok = getAdminSessionToken();
  if (adminTok) {
    extraHeaders['X-Admin-Token'] = adminTok;
  }
  const fbTok = getFirebaseIdToken();
  if (fbTok) {
    extraHeaders['Authorization'] = `Bearer ${fbTok}`;
  }

  const res = await fetch(url, {
    credentials: 'same-origin',
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...extraHeaders,
      ...(options?.headers ?? {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(data?.error || `تعذر إتمام الطلب (رمز ${res.status})`, res.status, data);
  }
  return data as T;
}

export async function downloadBinaryFile(
  url: string,
  fallbackFilename: string,
  options?: RequestInit
): Promise<void> {
  if (url.startsWith('/api/')) {
    await handleFirestoreDownload(url, fallbackFilename, options);
    return;
  }

  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), 30000);

  try {
    const res = await fetch(url, {
      credentials: 'same-origin',
      signal: controller.signal,
      ...options,
      headers: {
        ...(options?.body ? { 'Content-Type': 'application/json' } : {}),
        ...(options?.headers ?? {}),
      },
    });

    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      throw new ApiError(errData?.error || `تعذر تنزيل الملف (رمز ${res.status})`, res.status, errData);
    }

    const blob = await res.blob();
    if (blob.size === 0) {
      throw new Error('تم استلام ملف فارغ.');
    }
    const disp = res.headers.get('content-disposition');
    const filename = resolveFilenameFromContentDisposition(disp, fallbackFilename);

    const bridge = (window as unknown as {
      AndroidDownloadBridge?: { saveBase64File?: (d: string, f: string, m: string) => void };
    }).AndroidDownloadBridge;
    if (bridge?.saveBase64File) {
      await new Promise<void>((resolve, reject) => {
        const reader = new FileReader();
        reader.onloadend = () => {
          try {
            if (typeof reader.result === 'string') {
              bridge.saveBase64File!(reader.result, filename, blob.type || 'application/octet-stream');
            }
            resolve();
          } catch (err) {
            reject(err);
          }
        };
        reader.onerror = () => reject(new Error('تعذر تحويل الملف للحفظ على الجهاز.'));
        reader.readAsDataURL(blob);
      });
      return;
    }

    const objectUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.style.display = 'none';
    a.href = objectUrl;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    window.setTimeout(() => {
      a.remove();
      URL.revokeObjectURL(objectUrl);
    }, 10000);
  } catch (err: any) {
    if (err?.name === 'AbortError') {
      throw new Error('انتهت مهلة التنزيل (30 ثانية). يرجى المحاولة مرة أخرى.');
    }
    throw err;
  } finally {
    window.clearTimeout(timeoutId);
  }
}

export async function apiDownload(url: string, fallbackFilename: string): Promise<void> {
  return downloadBinaryFile(url, fallbackFilename);
}
