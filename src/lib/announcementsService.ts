import {
  collection,
  deleteDoc,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  setDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import {
  auth,
  db,
  deleteAnnouncementStorageFile,
  firestoreCommitOfflineSafe,
  isClientOffline,
  isFirestoreOfflineError,
  resilientGetDoc,
  uploadAnnouncementMediaFile,
} from './firebase.ts';
import {
  evaluateAnnouncementPublishReadiness,
  formatFirestorePermissionErrorArabic,
  type PublishReadinessResult,
} from './pwaAuthRules.ts';
import {
  GENERIC_NOTIFICATION_PLACEHOLDER_BODY,
  getGenericNotificationTitle,
} from './notificationRules.ts';
import { emitAppNotification } from './notificationsService.ts';
import {
  loadOfflineHomeAnnouncements,
  saveOfflineHomeAnnouncements,
} from './offlineCache.ts';
import {
  getLocalCacheEpoch,
  getLocalKvSync,
  setLocalKv,
  setSectionSyncCursor,
} from './localDbCache.ts';
import { filterAnnouncementsForRoleScope } from './smartSyncEngine.ts';
import { bumpSyncMetaSection } from './syncMetaService.ts';
import {
  areValuesStructurallyEqual,
  executeOptimisticMutation,
  realtimeListeners,
} from './realtimeListenerManager.ts';
import {
  canManageHomePost,
  classifyAnnouncementAttachmentKind,
  normalizeHomePostCategory,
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

export interface HomeAnnouncementsRoleScope {
  kind: 'management' | 'teacher' | 'student' | 'parent';
  nationalId?: string;
  classId?: number;
  sectionId?: number;
}

function readDeletedAnnouncementIds(): Set<number> {
  if (typeof window === 'undefined') return new Set();
  const fromKv = getLocalKvSync<number[]>(DELETED_ANNOUNCEMENTS_KEY);
  if (Array.isArray(fromKv)) {
    return new Set(fromKv.map(Number));
  }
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
  const prev = readDeletedAnnouncementIds();
  prev.add(id);
  const fullList = Array.from(prev);
  setLocalKv(DELETED_ANNOUNCEMENTS_KEY, fullList);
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
    category: normalizeHomePostCategory(data.category),
    attachments,
    voiceNote,
    authorRole,
    authorUsername: data.authorUsername ? String(data.authorUsername) : String(data.createdBy || 'admin'),
    authorFullName: data.authorFullName ? String(data.authorFullName) : undefined,
    authorSignature: data.authorSignature
      ? String(data.authorSignature)
      : resolveAuthorSignature(authorRole, data.authorFullName ? String(data.authorFullName) : null),
    authorUid: data.authorUid ? String(data.authorUid) : null,
    audienceMode: (data.audienceMode ? String(data.audienceMode) : 'all') as AudienceTargetMode,
    audienceTargets,
    audienceTargetKeys: audienceTargetKeys.length > 0 ? audienceTargetKeys : ['all'],
    audienceSummary: data.audienceSummary ? String(data.audienceSummary) : 'الجميع',
    createdBy: String(data.createdBy || 'admin'),
    createdAt: String(data.createdAt || ''),
    updatedAt: data.updatedAt ? String(data.updatedAt) : undefined,
  };
}

function applyScopeFilterIfNeeded(
  items: Announcement[],
  roleScope?: HomeAnnouncementsRoleScope
): Announcement[] {
  if (!roleScope) return items;
  if (roleScope.kind === 'student' || roleScope.kind === 'parent') {
    return filterAnnouncementsForRoleScope(items, {
      role: roleScope.kind,
      student: {
        inquiryCode: roleScope.nationalId,
        classId: roleScope.classId,
        sectionId: roleScope.sectionId,
      },
    });
  }
  return items;
}

export function subscribeToHomeAnnouncements(
  scopeCacheKey: string,
  onData: (items: Announcement[]) => void,
  initialSeed: Announcement[] = [],
  roleScope?: HomeAnnouncementsRoleScope
): Unsubscribe {
  let disposed = false;
  let hasAuthoritativeRemote = false;
  let latestRemoteList: Announcement[] = [];
  let lastEmitted: Announcement[] | null = null;

  const deliverIfChanged = (nextList: Announcement[]) => {
    if (disposed) return;
    if (lastEmitted && areValuesStructurallyEqual(lastEmitted, nextList)) {
      return;
    }
    lastEmitted = nextList;
    onData(nextList);
  };

  const emitCombined = () => {
    const deletedIds = readDeletedAnnouncementIds();
    if (hasAuthoritativeRemote) {
      const filteredRemote = applyScopeFilterIfNeeded(latestRemoteList, roleScope).filter(
        (item) => !deletedIds.has(item.id)
      );
      deliverIfChanged(sortHomeAnnouncements(filteredRemote));
      return;
    }

    const cached = loadOfflineHomeAnnouncements(scopeCacheKey) ?? [];
    const byId = new Map<number, Announcement>();

    for (const item of applyScopeFilterIfNeeded(initialSeed, roleScope)) {
      if (!deletedIds.has(item.id)) byId.set(item.id, item);
    }
    for (const item of applyScopeFilterIfNeeded(cached, roleScope)) {
      if (!deletedIds.has(item.id)) {
        const prev = byId.get(item.id);
        if (!prev || String(item.updatedAt || item.createdAt) >= String(prev.updatedAt || prev.createdAt)) {
          byId.set(item.id, item);
        }
      }
    }

    deliverIfChanged(sortHomeAnnouncements(Array.from(byId.values())));
  };

  emitCombined();
  const onLocalEvent = () => emitCombined();
  if (typeof window !== 'undefined') {
    window.addEventListener(HOME_ANNOUNCEMENTS_EVENT, onLocalEvent);
  }

  const isPublicOrStudentScope =
    roleScope?.kind === 'student' || roleScope?.kind === 'parent';
  const channelKey = isPublicOrStudentScope
    ? 'announcements:published:100'
    : 'announcements:staff:100';

  const unsubLiveAnnouncements = realtimeListeners.subscribe<{
    items: Announcement[];
    authoritative: boolean;
  }>({
    key: channelKey,
    attach: ({ onData: pushRemote, onError }) => {
      const q = isPublicOrStudentScope
        ? query(collection(db, 'announcements'), where('status', '==', 'published'), limit(100))
        : query(collection(db, 'announcements'), orderBy('createdAt', 'desc'), limit(100));
      return onSnapshot(
        q,
        (snap) => {
          if (snap.metadata.fromCache && snap.empty) return;
          const remoteItems: Announcement[] = [];
          snap.forEach((d) => {
            remoteItems.push(normalizeFirestoreAnnouncement(d.id, d.data() as Record<string, unknown>));
          });
          pushRemote({
            items: sortHomeAnnouncements(remoteItems),
            authoritative: !snap.metadata.fromCache && snap.size < 100,
          });
        },
        (err) => onError(err)
      );
    },
    onData: ({ items, authoritative }) => {
      if (disposed) return;
      const epoch = getLocalCacheEpoch();
      const localDeleted = readDeletedAnnouncementIds();
      const scoped = sortHomeAnnouncements(
        applyScopeFilterIfNeeded(
          items.filter((item) => !localDeleted.has(item.id)),
          roleScope
        )
      );
      if (authoritative) {
        hasAuthoritativeRemote = true;
      }
      latestRemoteList = scoped;
      saveOfflineHomeAnnouncements(scopeCacheKey, scoped);
      setSectionSyncCursor('announcements', new Date().toISOString(), scopeCacheKey, epoch);
      emitCombined();
    },
    onError: () => {
      // Keep cached + offline persisted data intact on transient snapshot error
    },
  });

  return () => {
    disposed = true;
    if (typeof window !== 'undefined') {
      window.removeEventListener(HOME_ANNOUNCEMENTS_EVENT, onLocalEvent);
    }
    unsubLiveAnnouncements();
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

const BOOTSTRAPPED_OWNER_EMAIL = 'ronsm799@gmail.com';

export async function verifyAnnouncementPublishAccess(actor: {
  role: AdminRole;
  username: string;
}): Promise<PublishReadinessResult> {
  if (isClientOffline()) {
    return evaluateAnnouncementPublishReadiness({
      role: actor.role,
      username: actor.username,
      offline: true,
    });
  }

  try {
    await auth.authStateReady();
  } catch {
    // ignore authStateReady error
  }

  const fbUser = auth.currentUser;
  const email = (fbUser?.email || '').trim().toLowerCase();
  const isBootstrappedOwner = Boolean(fbUser?.emailVerified && email === BOOTSTRAPPED_OWNER_EMAIL);
  const cleanUsername = String(actor.username || '').trim().toLowerCase();

  let adminDoc: { active?: boolean; role?: string | null } | null = null;
  let staffDoc: { role?: string | null; isActive?: boolean; linkedGoogleUid?: string | null } | null = null;

  if (fbUser?.uid && fbUser.emailVerified && !isBootstrappedOwner) {
    const [adminSnap, staffSnap] = await Promise.all([
      resilientGetDoc(doc(db, 'admins', fbUser.uid)).catch(() => null),
      cleanUsername ? resilientGetDoc(doc(db, 'users', `staff_${cleanUsername}`)).catch(() => null) : Promise.resolve(null),
    ]);
    if (adminSnap?.exists()) {
      const d = adminSnap.data() as Record<string, unknown>;
      adminDoc = {
        active: d.active === true,
        role: d.role ? String(d.role) : null,
      };
    }
    if (staffSnap?.exists()) {
      const d = staffSnap.data() as Record<string, unknown>;
      staffDoc = {
        role: d.role ? String(d.role) : null,
        isActive: d.isActive !== false,
        linkedGoogleUid: d.linkedGoogleUid ? String(d.linkedGoogleUid) : null,
      };
    }
  }

  return evaluateAnnouncementPublishReadiness({
    role: actor.role,
    username: cleanUsername,
    authUid: fbUser?.uid || null,
    emailVerified: Boolean(fbUser?.emailVerified),
    isBootstrappedOwner,
    adminDoc,
    staffDoc,
    offline: false,
  });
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
  customCategory?: string | null;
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
    customCategory: params.customCategory,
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
  const cleanUsername = String(params.actor.username || '').trim().toLowerCase();
  const currentUid = auth.currentUser?.uid || null;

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
    authorUsername: cleanUsername || params.actor.username,
    authorFullName: params.actor.fullName,
    authorSignature,
    ...(currentUid ? { authorUid: currentUid } : {}),
    audienceMode: audienceCheck.audienceMode,
    audienceTargets: audienceCheck.audienceTargets,
    audienceTargetKeys: audienceCheck.audienceTargetKeys,
    audienceSummary: audienceCheck.audienceSummary,
    createdBy: cleanUsername || params.actor.username,
    createdAt: now,
    updatedAt: now,
  };

  await executeOptimisticMutation<Announcement[], void>({
    snapshotPrev: () => loadOfflineHomeAnnouncements(params.cacheScopeKey) ?? [],
    applyOptimistic: () => {
      const existingCache = loadOfflineHomeAnnouncements(params.cacheScopeKey) ?? [];
      saveOfflineHomeAnnouncements(
        params.cacheScopeKey,
        sortHomeAnnouncements([entry, ...existingCache.filter((item) => item.id !== entry.id)])
      );
      dispatchAnnouncementsUpdated();
    },
    commit: async () => {
      const publishAccess = await verifyAnnouncementPublishAccess(params.actor);
      if (!publishAccess.ready) {
        throw new Error(
          publishAccess.message ||
            'تعذر التحقق من صلاحية النشر الحالية لحسابك. يرجى إعادة تسجيل الدخول بحساب Google المرتبط.'
        );
      }
      try {
        await firestoreCommitOfflineSafe(setDoc(doc(db, 'announcements', String(id)), entry));
      } catch (err) {
        throw new Error(
          formatFirestorePermissionErrorArabic(err, {
            action: 'نشر الإعلان',
            role: params.actor.role,
          })
        );
      }
    },
    rollback: (prevCache) => {
      saveOfflineHomeAnnouncements(params.cacheScopeKey, prevCache);
      dispatchAnnouncementsUpdated();
    },
    shouldPreserveOnError: (err) => isFirestoreOfflineError(err),
  });

  void bumpSyncMetaSection('announcements');

  // Emit targeted in-app notification pointing directly to 'home' (generic title only, no content details)
  void emitAppNotification({
    recipientKey: audienceCheck.audienceTargetKeys[0] || 'all',
    recipientRole: 'student',
    targetKeys: audienceCheck.audienceTargetKeys,
    category: 'announcement',
    isRead: false,
    title: getGenericNotificationTitle({ category: 'announcement', navigationTarget: 'home' }),
    body: GENERIC_NOTIFICATION_PLACEHOLDER_BODY,
    navigationTarget: 'home',
    navigationMeta: {
      announcementId: id,
      category: contentCheck.category,
    },
    createdBy: params.actor.username,
  }).catch(() => {});

  return entry;
}

export async function updateHomeAnnouncement(params: {
  cacheScopeKey: string;
  actor: { role: AdminRole; username: string };
  existing: Announcement;
  category: HomePostCategory;
  customCategory?: string | null;
  customTitle?: string | null;
  body?: string | null;
}): Promise<Announcement> {
  if (!canManageHomePost(params.actor, params.existing)) {
    throw new Error('لا تملك صلاحية تعديل هذا المنشور.');
  }

  const contentCheck = validateHomePostInput({
    category: params.category,
    customCategory: params.customCategory,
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

  await executeOptimisticMutation<Announcement[], void>({
    snapshotPrev: () => loadOfflineHomeAnnouncements(params.cacheScopeKey) ?? [],
    applyOptimistic: () => {
      const existingCache = loadOfflineHomeAnnouncements(params.cacheScopeKey) ?? [];
      saveOfflineHomeAnnouncements(
        params.cacheScopeKey,
        sortHomeAnnouncements([updated, ...existingCache.filter((item) => item.id !== updated.id)])
      );
      dispatchAnnouncementsUpdated();
    },
    commit: async () => {
      const publishAccess = await verifyAnnouncementPublishAccess(params.actor);
      if (!publishAccess.ready) {
        throw new Error(
          publishAccess.message ||
            'تعذر التحقق من صلاحية التعديل الحالية لحسابك. يرجى إعادة تسجيل الدخول بحساب Google المرتبط.'
        );
      }
      try {
        await firestoreCommitOfflineSafe(
          setDoc(doc(db, 'announcements', String(updated.id)), updated, { merge: true })
        );
      } catch (err) {
        throw new Error(
          formatFirestorePermissionErrorArabic(err, {
            action: 'تعديل الإعلان',
            role: params.actor.role,
          })
        );
      }
    },
    rollback: (prevCache) => {
      saveOfflineHomeAnnouncements(params.cacheScopeKey, prevCache);
      dispatchAnnouncementsUpdated();
    },
    shouldPreserveOnError: (err) => isFirestoreOfflineError(err),
  });

  void bumpSyncMetaSection('announcements');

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

  await executeOptimisticMutation<{ cache: Announcement[]; deleted: number[] }, void>({
    snapshotPrev: () => ({
      cache: loadOfflineHomeAnnouncements(params.cacheScopeKey) ?? [],
      deleted: Array.from(readDeletedAnnouncementIds()),
    }),
    applyOptimistic: () => {
      addDeletedAnnouncementId(params.post.id);
      const existingCache = loadOfflineHomeAnnouncements(params.cacheScopeKey) ?? [];
      saveOfflineHomeAnnouncements(
        params.cacheScopeKey,
        existingCache.filter((item) => item.id !== params.post.id)
      );
      dispatchAnnouncementsUpdated();
    },
    commit: async () => {
      const publishAccess = await verifyAnnouncementPublishAccess(params.actor);
      if (!publishAccess.ready) {
        throw new Error(
          publishAccess.message ||
            'تعذر التحقق من صلاحية الحذف الحالية لحسابك. يرجى إعادة تسجيل الدخول بحساب Google المرتبط.'
        );
      }
      try {
        await firestoreCommitOfflineSafe(deleteDoc(doc(db, 'announcements', String(params.post.id))));
      } catch (err) {
        throw new Error(
          formatFirestorePermissionErrorArabic(err, {
            action: 'حذف الإعلان',
            role: params.actor.role,
          })
        );
      }
    },
    rollback: (prev) => {
      setLocalKv(DELETED_ANNOUNCEMENTS_KEY, prev.deleted);
      saveOfflineHomeAnnouncements(params.cacheScopeKey, prev.cache);
      dispatchAnnouncementsUpdated();
    },
    shouldPreserveOnError: (err) => isFirestoreOfflineError(err),
  });

  void bumpSyncMetaSection('announcements', [String(params.post.id)]);

  for (const att of params.post.attachments || []) {
    if (att.storagePath) {
      void deleteAnnouncementStorageFile(att.storagePath);
    }
  }
  if (params.post.voiceNote?.storagePath) {
    void deleteAnnouncementStorageFile(params.post.voiceNote.storagePath);
  }
}
