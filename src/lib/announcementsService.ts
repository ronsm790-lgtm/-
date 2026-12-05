import {
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  setDoc,
  type Unsubscribe,
} from 'firebase/firestore';
import {
  db,
  deleteAnnouncementStorageFile,
  firestoreCommitOfflineSafe,
  uploadAnnouncementMediaFile,
} from './firebase.ts';
import { emitAppNotification } from './notificationsService.ts';
import {
  loadOfflineHomeAnnouncements,
  saveOfflineHomeAnnouncements,
} from './offlineCache.ts';
import {
  canManageHomePost,
  classifyAnnouncementAttachmentKind,
  resolveAuthorSignature,
  sortHomeAnnouncements,
  validateAndNormalizeHomeAudience,
  validateHomePostInput,
  type TeacherScopeOption,
} from './announcementRules.ts';
import type {
  AdminRole,
  Announcement,
  AnnouncementAttachment,
  AnnouncementVoiceNote,
  AudienceScopeTarget,
  AudienceTargetMode,
  HomePostCategory,
} from '../types/school.ts';

const HOME_ANNOUNCEMENTS_EVENT = 'almuntadhar_home_announcements_changed';
const DELETED_ANNOUNCEMENTS_KEY = 'almuntadhar_home_announcements_deleted_v1';

function readDeletedAnnouncementIds(): Set<number> {
  if (typeof window === 'undefined') return new Set();
  try {
    const raw = window.localStorage.getItem(DELETED_ANNOUNCEMENTS_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? new Set(parsed.map(Number)) : new Set();
  } catch {
    return new Set();
  }
}

function addDeletedAnnouncementId(id: number): void {
  if (typeof window === 'undefined') return;
  try {
    const prev = readDeletedAnnouncementIds();
    prev.add(id);
    window.localStorage.setItem(
      DELETED_ANNOUNCEMENTS_KEY,
      JSON.stringify(Array.from(prev).slice(-200))
    );
  } catch {
    // ignore storage quota
  }
}

function dispatchAnnouncementsUpdated(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(HOME_ANNOUNCEMENTS_EVENT));
  }
}

function normalizeFirestoreAnnouncement(
  idKey: string,
  data: Record<string, unknown>
): Announcement {
  const numericId = Number(data.id || idKey) || Date.now();
  const attachments = Array.isArray(data.attachments)
    ? (data.attachments as AnnouncementAttachment[])
    : [];
  const voiceNote =
    data.voiceNote && typeof data.voiceNote === 'object'
      ? (data.voiceNote as AnnouncementVoiceNote)
      : null;
  const audienceTargets = Array.isArray(data.audienceTargets)
    ? (data.audienceTargets as AudienceScopeTarget[])
    : [];
  const audienceTargetKeys = Array.isArray(data.audienceTargetKeys)
    ? (data.audienceTargetKeys as string[])
    : ['all'];
  const authorRole = (data.authorRole ? String(data.authorRole) : 'owner') as AdminRole;

  return {
    id: numericId,
    title: String(data.title || '').trim(),
    customTitle: data.customTitle ? String(data.customTitle).trim() : null,
    body: String(data.body || '').trim(),
    publishDate: String(data.publishDate || ''),
    status: (data.status ? String(data.status) : 'published') as Announcement['status'],
    category: (data.category ? String(data.category) : 'إعلان') as HomePostCategory,
    attachments,
    voiceNote,
    authorRole,
    authorUsername: data.authorUsername ? String(data.authorUsername) : String(data.createdBy || 'admin'),
    authorFullName: data.authorFullName ? String(data.authorFullName) : undefined,
    authorSignature: data.authorSignature
      ? String(data.authorSignature)
      : resolveAuthorSignature(authorRole, data.authorFullName ? String(data.authorFullName) : null),
    audienceMode: (data.audienceMode ? String(data.audienceMode) : 'all') as AudienceTargetMode,
    audienceTargets,
    audienceTargetKeys: audienceTargetKeys.length > 0 ? audienceTargetKeys : ['all'],
    audienceSummary: data.audienceSummary ? String(data.audienceSummary) : 'الجميع',
    createdBy: String(data.createdBy || 'admin'),
    createdAt: String(data.createdAt || ''),
    updatedAt: data.updatedAt ? String(data.updatedAt) : undefined,
  };
}

export function subscribeToHomeAnnouncements(
  scopeCacheKey: string,
  onData: (items: Announcement[]) => void,
  initialSeed: Announcement[] = []
): Unsubscribe {
  let remoteItems: Announcement[] = [];
  let hasRemoteSnapshot = false;

  const emitMerged = () => {
    const cached = loadOfflineHomeAnnouncements(scopeCacheKey) ?? [];
    const deletedIds = readDeletedAnnouncementIds();
    const byId = new Map<number, Announcement>();

    for (const item of initialSeed) {
      if (!deletedIds.has(item.id)) byId.set(item.id, item);
    }
    for (const item of cached) {
      if (!deletedIds.has(item.id)) byId.set(item.id, item);
    }
    if (hasRemoteSnapshot) {
      for (const item of remoteItems) {
        if (!deletedIds.has(item.id)) {
          const prev = byId.get(item.id);
          if (!prev || String(item.updatedAt || item.createdAt) >= String(prev.updatedAt || prev.createdAt)) {
            byId.set(item.id, item);
          }
        }
      }
    }

    onData(sortHomeAnnouncements(Array.from(byId.values())));
  };

  emitMerged();
  const onLocalEvent = () => emitMerged();
  if (typeof window !== 'undefined') {
    window.addEventListener(HOME_ANNOUNCEMENTS_EVENT, onLocalEvent);
  }

  let unsubSnap: (() => void) | null = null;
  try {
    unsubSnap = onSnapshot(
      collection(db, 'announcements'),
      (snap) => {
        const list: Announcement[] = [];
        snap.forEach((d) => {
          list.push(normalizeFirestoreAnnouncement(d.id, d.data() as Record<string, unknown>));
        });
        remoteItems = list;
        hasRemoteSnapshot = true;
        saveOfflineHomeAnnouncements(scopeCacheKey, sortHomeAnnouncements(list));
        emitMerged();
      },
      () => {
        emitMerged();
      }
    );
  } catch {
    // offline cache fallback already emitted
  }

  return () => {
    if (typeof window !== 'undefined') {
      window.removeEventListener(HOME_ANNOUNCEMENTS_EVENT, onLocalEvent);
    }
    unsubSnap?.();
  };
}

export async function uploadHomePostFile(params: {
  file: File;
  postId: string;
  onProgress?: (percent: number) => void;
}): Promise<AnnouncementAttachment> {
  const kind = classifyAnnouncementAttachmentKind(params.file.type || '', params.file.name);
  const uploaded = await uploadAnnouncementMediaFile({
    fileOrBlob: params.file,
    postId: params.postId,
    fileName: params.file.name,
    mimeType: params.file.type || 'application/octet-stream',
    kind,
    onProgress: params.onProgress,
  });
  return {
    id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    kind,
    url: uploaded.url,
    storagePath: uploaded.storagePath,
    fileName: params.file.name,
    mimeType: uploaded.mimeType,
    sizeBytes: uploaded.sizeBytes,
  };
}

export async function uploadHomePostVoiceNote(params: {
  blob: Blob;
  postId: string;
  fileName: string;
  mimeType: string;
  durationSec: number;
  onProgress?: (percent: number) => void;
}): Promise<AnnouncementVoiceNote> {
  const uploaded = await uploadAnnouncementMediaFile({
    fileOrBlob: params.blob,
    postId: params.postId,
    fileName: params.fileName,
    mimeType: params.mimeType,
    kind: 'voice',
    onProgress: params.onProgress,
  });
  return {
    url: uploaded.url,
    storagePath: uploaded.storagePath,
    fileName: params.fileName,
    mimeType: uploaded.mimeType,
    sizeBytes: uploaded.sizeBytes,
    durationSec: params.durationSec,
  };
}

export async function createHomeAnnouncement(params: {
  cacheScopeKey: string;
  actor: {
    role: AdminRole;
    username: string;
    fullName: string;
  };
  allowedTeacherScopes?: TeacherScopeOption[];
  category: HomePostCategory;
  customTitle?: string | null;
  body?: string | null;
  attachments?: AnnouncementAttachment[];
  voiceNote?: AnnouncementVoiceNote | null;
  audienceMode: AudienceTargetMode;
  audienceTargets: AudienceScopeTarget[];
  targetAllTeacherScopes?: boolean;
}): Promise<Announcement> {
  const attachments = Array.isArray(params.attachments) ? params.attachments : [];
  const voiceNote = params.voiceNote || null;

  const contentCheck = validateHomePostInput({
    category: params.category,
    customTitle: params.customTitle,
    body: params.body,
    attachments,
    voiceNote,
  });
  if (!contentCheck.valid) {
    throw new Error(contentCheck.error || 'تعذر التحقق من محتوى المنشور.');
  }

  const audienceCheck = validateAndNormalizeHomeAudience({
    role: params.actor.role,
    allowedTeacherScopes: params.allowedTeacherScopes,
    audienceMode: params.audienceMode,
    audienceTargets: params.audienceTargets,
    targetAllTeacherScopes: params.targetAllTeacherScopes,
  });
  if (!audienceCheck.valid) {
    throw new Error(audienceCheck.error || 'الفئة المستهدفة غير صرح بها.');
  }

  const now = new Date().toISOString();
  const id = Date.now();
  const authorSignature = resolveAuthorSignature(params.actor.role, params.actor.fullName);

  const entry: Announcement = {
    id,
    title: contentCheck.resolvedTitle,
    customTitle: contentCheck.customTitle || null,
    body: contentCheck.cleanBody,
    publishDate: now.slice(0, 10),
    status: 'published',
    category: contentCheck.category,
    attachments,
    voiceNote,
    authorRole: params.actor.role,
    authorUsername: params.actor.username,
    authorFullName: params.actor.fullName,
    authorSignature,
    audienceMode: audienceCheck.audienceMode,
    audienceTargets: audienceCheck.audienceTargets,
    audienceTargetKeys: audienceCheck.audienceTargetKeys,
    audienceSummary: audienceCheck.audienceSummary,
    createdBy: params.actor.username,
    createdAt: now,
    updatedAt: now,
  };

  // Update offline cache optimistically so UI renders instantly
  const existingCache = loadOfflineHomeAnnouncements(params.cacheScopeKey) ?? [];
  saveOfflineHomeAnnouncements(
    params.cacheScopeKey,
    sortHomeAnnouncements([entry, ...existingCache.filter((item) => item.id !== entry.id)])
  );
  dispatchAnnouncementsUpdated();

  await firestoreCommitOfflineSafe(setDoc(doc(db, 'announcements', String(id)), entry));

  // Best-effort SQLite server mirror when local Express session exists
  try {
    const adminToken =
      window.localStorage.getItem('al_muntadhar_admin_token') ||
      window.sessionStorage.getItem('al_muntadhar_admin_token');
    if (adminToken) {
      await fetch('/api/announcements', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Admin-Token': adminToken,
        },
        body: JSON.stringify(entry),
      }).catch(() => {});
    }
  } catch {
    // non-blocking mirror
  }

  // Emit targeted in-app notification pointing directly to 'home'
  try {
    await emitAppNotification({
      recipientKey: audienceCheck.audienceTargetKeys[0] || 'all',
      recipientRole: 'student',
      targetKeys: audienceCheck.audienceTargetKeys,
      category: 'announcement',
      isRead: false,
      title: `${contentCheck.category}: ${contentCheck.resolvedTitle}`,
      body: contentCheck.cleanBody
        ? contentCheck.cleanBody.slice(0, 140)
        : voiceNote
          ? 'بصمة صوتية جديدة في الصفحة الرئيسية'
          : 'مرفق جديد في الصفحة الرئيسية',
      navigationTarget: 'home',
      navigationMeta: {
        announcementId: id,
        category: contentCheck.category,
      },
      createdBy: params.actor.username,
    });
  } catch {
    // non-blocking notification
  }

  return entry;
}

export async function updateHomeAnnouncement(params: {
  cacheScopeKey: string;
  actor: { role: AdminRole; username: string };
  existing: Announcement;
  category: HomePostCategory;
  customTitle?: string | null;
  body?: string | null;
}): Promise<Announcement> {
  if (!canManageHomePost(params.actor, params.existing)) {
    throw new Error('لا تملك صلاحية تعديل هذا المنشور.');
  }

  const contentCheck = validateHomePostInput({
    category: params.category,
    customTitle: params.customTitle,
    body: params.body,
    attachments: params.existing.attachments || [],
    voiceNote: params.existing.voiceNote || null,
  });
  if (!contentCheck.valid) {
    throw new Error(contentCheck.error || 'تعذر تحديث المنشور.');
  }

  const now = new Date().toISOString();
  const updated: Announcement = {
    ...params.existing,
    title: contentCheck.resolvedTitle,
    customTitle: contentCheck.customTitle || null,
    body: contentCheck.cleanBody,
    category: contentCheck.category,
    updatedAt: now,
  };

  const existingCache = loadOfflineHomeAnnouncements(params.cacheScopeKey) ?? [];
  saveOfflineHomeAnnouncements(
    params.cacheScopeKey,
    sortHomeAnnouncements([updated, ...existingCache.filter((item) => item.id !== updated.id)])
  );
  dispatchAnnouncementsUpdated();

  await firestoreCommitOfflineSafe(
    setDoc(doc(db, 'announcements', String(updated.id)), updated, { merge: true })
  );

  try {
    const adminToken =
      window.localStorage.getItem('al_muntadhar_admin_token') ||
      window.sessionStorage.getItem('al_muntadhar_admin_token');
    if (adminToken) {
      await fetch(`/api/announcements/${encodeURIComponent(String(updated.id))}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'X-Admin-Token': adminToken,
        },
        body: JSON.stringify(updated),
      }).catch(() => {});
    }
  } catch {
    // non-blocking mirror
  }

  return updated;
}

export async function deleteHomeAnnouncement(params: {
  cacheScopeKey: string;
  actor: { role: AdminRole; username: string };
  post: Announcement;
}): Promise<void> {
  if (!canManageHomePost(params.actor, params.post)) {
    throw new Error('لا تملك صلاحية حذف هذا المنشور.');
  }

  addDeletedAnnouncementId(params.post.id);
  const existingCache = loadOfflineHomeAnnouncements(params.cacheScopeKey) ?? [];
  saveOfflineHomeAnnouncements(
    params.cacheScopeKey,
    existingCache.filter((item) => item.id !== params.post.id)
  );
  dispatchAnnouncementsUpdated();

  await firestoreCommitOfflineSafe(deleteDoc(doc(db, 'announcements', String(params.post.id))));

  for (const att of params.post.attachments || []) {
    if (att.storagePath) {
      void deleteAnnouncementStorageFile(att.storagePath);
    }
  }
  if (params.post.voiceNote?.storagePath) {
    void deleteAnnouncementStorageFile(params.post.voiceNote.storagePath);
  }

  try {
    const adminToken =
      window.localStorage.getItem('al_muntadhar_admin_token') ||
      window.sessionStorage.getItem('al_muntadhar_admin_token');
    if (adminToken) {
      await fetch(`/api/announcements/${encodeURIComponent(String(params.post.id))}`, {
        method: 'DELETE',
        headers: {
          'X-Admin-Token': adminToken,
        },
      }).catch(() => {});
    }
  } catch {
    // non-blocking mirror
  }
}
