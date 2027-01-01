import { deleteDoc, doc, onSnapshot, setDoc } from 'firebase/firestore';
import { getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import { ApiError } from './apiError.ts';
import { auth, db, isClientOffline, resilientGetDoc, storage } from './firebase.ts';
import { realtimeListeners } from './realtimeListenerManager.ts';
import {
  DEFAULT_PRINT_TYPOGRAPHY_SETTINGS,
  canRoleEditPrintSettings,
  inferCustomFontFormatFromNameOrUrl,
  resolveActivePrintSettings,
  sanitizeCustomFontName,
  sanitizePrintTypographyDoc,
  sanitizePrintTypographySettings,
} from './printSettingsRules.ts';
import type {
  AdminUser,
  PrintCustomFontFormat,
  PrintSettingsScopeMode,
  PrintTypographyDoc,
  PrintTypographySettings,
} from '../types/school.ts';

export const PRINT_SETTINGS_COLLECTION = 'print_settings';
export const PRINT_SETTINGS_GLOBAL_DOC_ID = 'global';
const LOCAL_CACHE_KEY = 'almuntadhar_print_settings_v1';

interface PrintSettingsLocalCache {
  global: PrintTypographyDoc | null;
  years: Record<string, PrintTypographyDoc>;
}

function readLocalCache(): PrintSettingsLocalCache {
  if (typeof window === 'undefined') return { global: null, years: {} };
  try {
    const raw = window.localStorage.getItem(LOCAL_CACHE_KEY);
    if (!raw) return { global: null, years: {} };
    const parsed = JSON.parse(raw) as Partial<PrintSettingsLocalCache>;
    const global = parsed.global ? sanitizePrintTypographyDoc(parsed.global, 'global') : null;
    const years: Record<string, PrintTypographyDoc> = {};
    if (parsed.years && typeof parsed.years === 'object') {
      for (const [k, v] of Object.entries(parsed.years)) {
        if (v) years[k] = sanitizePrintTypographyDoc(v, k);
      }
    }
    return { global, years };
  } catch {
    return { global: null, years: {} };
  }
}

function writeLocalCache(cache: PrintSettingsLocalCache): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LOCAL_CACHE_KEY, JSON.stringify(cache));
  } catch {
    // ignore quota errors
  }
}

export function getPrintYearDocId(yearId: number): string {
  return `year_${Math.trunc(yearId)}`;
}

export function readCachedPrintSettings(academicYearId: number | null): {
  globalDoc: PrintTypographyDoc | null;
  yearDoc: PrintTypographyDoc | null;
  effective: ReturnType<typeof resolveActivePrintSettings>;
} {
  const cache = readLocalCache();
  const yearKey =
    typeof academicYearId === 'number' && Number.isFinite(academicYearId)
      ? getPrintYearDocId(academicYearId)
      : null;
  const globalDoc = cache.global;
  const yearDoc = yearKey ? cache.years[yearKey] ?? null : null;
  return {
    globalDoc,
    yearDoc,
    effective: resolveActivePrintSettings(globalDoc, yearDoc),
  };
}

export async function fetchPrintSettingsOnce(academicYearId: number | null): Promise<{
  globalDoc: PrintTypographyDoc | null;
  yearDoc: PrintTypographyDoc | null;
  effective: ReturnType<typeof resolveActivePrintSettings>;
}> {
  const cached = readCachedPrintSettings(academicYearId);
  if (isClientOffline()) return cached;

  const yearDocId =
    typeof academicYearId === 'number' && Number.isFinite(academicYearId)
      ? getPrintYearDocId(academicYearId)
      : null;

  const [gSnap, ySnap] = await Promise.all([
    resilientGetDoc(doc(db, PRINT_SETTINGS_COLLECTION, PRINT_SETTINGS_GLOBAL_DOC_ID)).catch(() => null),
    yearDocId
      ? resilientGetDoc(doc(db, PRINT_SETTINGS_COLLECTION, yearDocId)).catch(() => null)
      : Promise.resolve(null),
  ]);

  const cache = readLocalCache();
  let globalDoc = cached.globalDoc;
  let yearDoc = cached.yearDoc;

  if (gSnap?.exists()) {
    globalDoc = sanitizePrintTypographyDoc(gSnap.data(), PRINT_SETTINGS_GLOBAL_DOC_ID);
    cache.global = globalDoc;
  }
  if (yearDocId && ySnap) {
    if (ySnap.exists()) {
      yearDoc = sanitizePrintTypographyDoc(ySnap.data(), yearDocId);
      cache.years[yearDocId] = yearDoc;
    } else {
      yearDoc = null;
      delete cache.years[yearDocId];
    }
  }
  writeLocalCache(cache);

  return {
    globalDoc,
    yearDoc,
    effective: resolveActivePrintSettings(globalDoc, yearDoc),
  };
}

export function subscribeToPrintTypographySettings(
  academicYearId: number | null,
  onUpdate: (state: {
    globalDoc: PrintTypographyDoc | null;
    yearDoc: PrintTypographyDoc | null;
    effective: ReturnType<typeof resolveActivePrintSettings>;
  }) => void
): () => void {
  const initial = readCachedPrintSettings(academicYearId);
  onUpdate(initial);

  let currentGlobal: PrintTypographyDoc | null = initial.globalDoc;
  let currentYear: PrintTypographyDoc | null = initial.yearDoc;

  const emit = () => {
    const cache = readLocalCache();
    cache.global = currentGlobal;
    if (typeof academicYearId === 'number' && Number.isFinite(academicYearId)) {
      const yKey = getPrintYearDocId(academicYearId);
      if (currentYear) cache.years[yKey] = currentYear;
      else delete cache.years[yKey];
    }
    writeLocalCache(cache);
    onUpdate({
      globalDoc: currentGlobal,
      yearDoc: currentYear,
      effective: resolveActivePrintSettings(currentGlobal, currentYear),
    });
  };

  const unsubGlobal = realtimeListeners.subscribe<PrintTypographyDoc | null>({
    key: `print_settings:${PRINT_SETTINGS_GLOBAL_DOC_ID}`,
    attach: ({ onData, onError }) =>
      onSnapshot(
        doc(db, PRINT_SETTINGS_COLLECTION, PRINT_SETTINGS_GLOBAL_DOC_ID),
        (snap) => {
          onData(
            snap.exists()
              ? sanitizePrintTypographyDoc(snap.data(), PRINT_SETTINGS_GLOBAL_DOC_ID)
              : null
          );
        },
        (err) => onError(err)
      ),
    onData: (nextGlobal) => {
      currentGlobal = nextGlobal;
      emit();
    },
    onError: () => {
      // Keep cached fallback on transient network listener failure
    },
  });

  let unsubYear: (() => void) | null = null;
  if (typeof academicYearId === 'number' && Number.isFinite(academicYearId)) {
    const yearDocId = getPrintYearDocId(academicYearId);
    unsubYear = realtimeListeners.subscribe<PrintTypographyDoc | null>({
      key: `print_settings:${yearDocId}`,
      attach: ({ onData, onError }) =>
        onSnapshot(
          doc(db, PRINT_SETTINGS_COLLECTION, yearDocId),
          (snap) => {
            onData(snap.exists() ? sanitizePrintTypographyDoc(snap.data(), yearDocId) : null);
          },
          (err) => onError(err)
        ),
      onData: (nextYear) => {
        currentYear = nextYear;
        emit();
      },
      onError: () => {
        // Keep cached fallback
      },
    });
  }

  // Also refresh cleanly when other tabs mutate localStorage cache
  const handleStorage = (e: StorageEvent) => {
    if (e.key === LOCAL_CACHE_KEY) {
      const latest = readCachedPrintSettings(academicYearId);
      currentGlobal = latest.globalDoc;
      currentYear = latest.yearDoc;
      onUpdate(latest);
    }
  };
  if (typeof window !== 'undefined') {
    window.addEventListener('storage', handleStorage);
  }

  return () => {
    unsubGlobal();
    unsubYear?.();
    if (typeof window !== 'undefined') {
      window.removeEventListener('storage', handleStorage);
    }
  };
}

export async function savePrintTypographySettings(params: {
  scopeMode: PrintSettingsScopeMode;
  academicYearId: number | null;
  enabled: boolean;
  settings: Partial<PrintTypographySettings>;
  admin: AdminUser | null;
}): Promise<PrintTypographyDoc> {
  if (!canRoleEditPrintSettings(params.admin)) {
    throw new ApiError('تعديل إعدادات الطباعة والخطوط محصور بإدارة المدرسة والمخولين فقط.', 403);
  }

  if (params.scopeMode === 'per_year' && (typeof params.academicYearId !== 'number' || !Number.isFinite(params.academicYearId))) {
    throw new ApiError('يرجى اختيار عام دراسي صالح لحفظ الإعدادات الخاصة به.', 400);
  }

  const docId =
    params.scopeMode === 'per_year' && params.academicYearId !== null
      ? getPrintYearDocId(params.academicYearId)
      : PRINT_SETTINGS_GLOBAL_DOC_ID;

  const actorUsername = String(params.admin?.username || 'admin').trim().toLowerCase();
  const actorName = String(params.admin?.fullName || actorUsername).trim();

  const record: PrintTypographyDoc = {
    id: docId,
    scopeMode: params.scopeMode,
    academicYearId: params.scopeMode === 'per_year' ? params.academicYearId : null,
    enabled: params.scopeMode === 'global' ? true : Boolean(params.enabled),
    settings: sanitizePrintTypographySettings(params.settings),
    updatedByUsername: actorUsername,
    updatedByName: actorName,
    updatedAt: new Date().toISOString(),
  };

  // Update local cache immediately for instant feedback
  const cache = readLocalCache();
  if (params.scopeMode === 'global') {
    cache.global = record;
  } else {
    cache.years[docId] = record;
  }
  writeLocalCache(cache);

  // Also ensure users/staff_<username> doc has current UID if signed in cleanly
  if (auth.currentUser && auth.currentUser.emailVerified && actorUsername) {
    await setDoc(
      doc(db, 'users', `staff_${actorUsername}`),
      {
        id: `staff_${actorUsername}`,
        role: params.admin?.role === 'owner' ? 'admin' : 'assistant',
        fullName: actorName,
        username: actorUsername,
        isActive: true,
        linkedGoogleUid: auth.currentUser.uid,
        linkedGoogleEmail: (auth.currentUser.email || '').trim().toLowerCase(),
        updatedAt: record.updatedAt,
      },
      { merge: true }
    ).catch(() => {});
  }

  await setDoc(doc(db, PRINT_SETTINGS_COLLECTION, docId), record);
  return record;
}

export async function clearYearPrintTypographyOverride(params: {
  academicYearId: number;
  admin: AdminUser | null;
}): Promise<void> {
  if (!canRoleEditPrintSettings(params.admin)) {
    throw new ApiError('تعديل إعدادات الطباعة والخطوط محصور بإدارة المدرسة والمخولين فقط.', 403);
  }
  const docId = getPrintYearDocId(params.academicYearId);
  const cache = readLocalCache();
  delete cache.years[docId];
  writeLocalCache(cache);
  await deleteDoc(doc(db, PRINT_SETTINGS_COLLECTION, docId)).catch(() => {});
}

export async function uploadCustomPrintFontFile(params: {
  file: File;
  admin: AdminUser | null;
}): Promise<{
  fontName: string;
  fontUrl: string;
  fontFormat: PrintCustomFontFormat;
}> {
  if (!canRoleEditPrintSettings(params.admin)) {
    throw new ApiError('رفع الخطوط المخصصة محصور بإدارة المدرسة والمخولين فقط.', 403);
  }

  const file = params.file;
  const lowerName = file.name.toLowerCase();
  if (!lowerName.endsWith('.woff2') && !lowerName.endsWith('.ttf') && !lowerName.endsWith('.otf')) {
    throw new ApiError('يُسمح فقط برفع ملفات الخطوط بصيغة WOFF2 أو TTF أو OTF.', 400);
  }

  const maxBytes = 4 * 1024 * 1024;
  if (file.size > maxBytes) {
    throw new ApiError('حجم ملف الخط يتجاوز الحد الأقصى المسموح به (4 MB).', 400);
  }

  const baseName = file.name.replace(/\.(woff2|ttf|otf)$/i, '');
  const fontName = sanitizeCustomFontName(baseName);
  const fontFormat = inferCustomFontFormatFromNameOrUrl(file.name, 'woff2');

  // Prefer inline base64 data URL for fonts <= 500 KB so Firestore stores them directly
  // and `html-to-image` (PNG/PDF/Word capture) embeds the custom font with zero CORS issues.
  if (file.size <= 500 * 1024) {
    const rawDataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('تعذر قراءة ملف الخط المحدد.'));
      reader.readAsDataURL(file);
    });
    const mime =
      fontFormat === 'ttf'
        ? 'font/ttf'
        : fontFormat === 'otf'
          ? 'font/otf'
          : 'font/woff2';
    const commaIdx = rawDataUrl.indexOf(',');
    const normalizedDataUrl =
      commaIdx >= 0 ? `data:${mime};base64,${rawDataUrl.slice(commaIdx + 1)}` : rawDataUrl;

    return {
      fontName,
      fontUrl: normalizedDataUrl,
      fontFormat,
    };
  }

  // Larger font files (> 500 KB up to 4 MB) upload to Firebase Storage
  const safeFile = file.name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 60);
  const storageRef = ref(storage, `fonts/print/${Date.now()}_${safeFile}`);
  const contentType =
    fontFormat === 'ttf'
      ? 'font/ttf'
      : fontFormat === 'otf'
        ? 'font/otf'
        : 'font/woff2';

  await uploadBytes(storageRef, file, { contentType });
  const fontUrl = await getDownloadURL(storageRef);

  return {
    fontName,
    fontUrl,
    fontFormat,
  };
}

export { DEFAULT_PRINT_TYPOGRAPHY_SETTINGS };
