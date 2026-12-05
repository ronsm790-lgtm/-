import { doc, setDoc } from 'firebase/firestore';
import { auth, db, firestoreCommitOfflineSafe, resilientGetDoc } from './firebase.ts';

function sanitizeStaffDocKey(raw: string): string {
  const clean = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '_');
  return clean || 'staff';
}

export async function getStaffAvatarFromFirestore(username: string): Promise<string | null> {
  const cleanKey = sanitizeStaffDocKey(username);
  if (!cleanKey) return null;
  try {
    const snap = await resilientGetDoc(doc(db, 'users', `staff_${cleanKey}`));
    if (snap && snap.exists()) {
      const avatarUrl = snap.data()?.avatarUrl;
      if (typeof avatarUrl === 'string' && avatarUrl.trim()) {
        return avatarUrl.trim();
      }
    }
  } catch {
    // Non-fatal if offline or not linked to Firebase Auth
  }
  return null;
}

export async function updateStaffAvatarInFirestore(params: {
  username: string;
  fullName: string;
  avatarUrl: string | null;
}): Promise<void> {
  const cleanKey = sanitizeStaffDocKey(params.username);
  if (!cleanKey) return;
  const now = new Date().toISOString();

  if (auth.currentUser) {
    await firestoreCommitOfflineSafe(
      setDoc(
        doc(db, 'users', `staff_${cleanKey}`),
        {
          id: `staff_${cleanKey}`,
          username: params.username.trim().toLowerCase(),
          fullName: params.fullName.trim(),
          avatarUrl: params.avatarUrl || null,
          updatedAt: now,
        },
        { merge: true }
      )
    ).catch(() => {});
  }
}
