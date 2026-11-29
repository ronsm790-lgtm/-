export interface BrowserRecoveryMirror {
  id: 'latest';
  payloadBase64: string;
  checksum: string;
  recordCount: number;
  studentCount: number;
  gradeCount: number;
  isFreshBaseline: boolean;
  updatedAt: string;
}

const DB_NAME = 'al_muntadhar_recovery_vault_v1';
const STORE_NAME = 'snapshots';
const LATEST_KEY = 'latest';

export function shouldOverwriteBrowserMirror(
  existing: BrowserRecoveryMirror | null,
  incoming: Omit<BrowserRecoveryMirror, 'id'>
): boolean {
  if (!incoming.payloadBase64) return false;
  // Never overwrite real non-baseline school data in IndexedDB with a fresh/empty container seed!
  if (incoming.isFreshBaseline && existing && !existing.isFreshBaseline) {
    return false;
  }
  if (
    incoming.isFreshBaseline &&
    existing &&
    (existing.studentCount > incoming.studentCount + 1 ||
      existing.recordCount > incoming.recordCount + 5)
  ) {
    return false;
  }
  return true;
}

function openVaultDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof window === 'undefined' || !window.indexedDB) {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = window.indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open IndexedDB'));
  });
}

export async function loadBrowserRecoveryMirror(): Promise<BrowserRecoveryMirror | null> {
  try {
    const db = await openVaultDb();
    return await new Promise<BrowserRecoveryMirror | null>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(LATEST_KEY);
      req.onsuccess = () => {
        const res = req.result as BrowserRecoveryMirror | undefined;
        resolve(res && res.payloadBase64 ? res : null);
      };
      req.onerror = () => resolve(null);
      tx.oncomplete = () => db.close();
      tx.onerror = () => db.close();
    });
  } catch {
    return null;
  }
}

export async function saveBrowserRecoveryMirror(
  incoming: Omit<BrowserRecoveryMirror, 'id'>
): Promise<boolean> {
  try {
    const existing = await loadBrowserRecoveryMirror();
    if (!shouldOverwriteBrowserMirror(existing, incoming)) {
      return false;
    }
    if (existing && existing.checksum === incoming.checksum) {
      return false;
    }
    const db = await openVaultDb();
    return await new Promise<boolean>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const record: BrowserRecoveryMirror = {
        id: LATEST_KEY,
        ...incoming,
      };
      const req = store.put(record);
      req.onsuccess = () => resolve(true);
      req.onerror = () => resolve(false);
      tx.oncomplete = () => db.close();
      tx.onerror = () => db.close();
    });
  } catch {
    return false;
  }
}

export async function clearBrowserRecoveryMirror(): Promise<void> {
  try {
    const db = await openVaultDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(LATEST_KEY);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    });
  } catch {
    // ignore
  }
}
