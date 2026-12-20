import {
  collection,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import { getAdminSessionToken, getFirebaseIdToken } from './api.ts';
import { app, auth, db, firestoreCommitOfflineSafe, isClientOffline, resilientGetDocs } from './firebase.ts';
import {
  getLocalCacheEpoch,
  getSectionSyncCursor,
  hasAnyStoredRoleSession,
  setSectionSyncCursor,
} from './localDbCache.ts';
import {
  loadOfflineScopedData,
  saveOfflineScopedData,
} from './offlineCache.ts';
import {
  collectDeletedIdsSince,
  mergeDeltaRecords,
  shouldSyncSection,
} from './smartSyncEngine.ts';
import {
  bumpSyncMetaSection,
  fetchSyncMetaFromFirestore,
  subscribeToSyncMeta,
} from './syncMetaService.ts';
import {
  buildBroadcastNotificationDraft,
  buildGradeNotificationDraft,
  buildObjectionNotificationDraft,
  GENERIC_NOTIFICATION_PLACEHOLDER_BODY,
  GENERIC_PUSH_PLACEHOLDER_BODY,
  getGenericNotificationTitle,
} from './notificationRules.ts';
import type {
  AppNotification,
  AppNotificationNavigationTarget,
  BroadcastCategory,
  GradeStatus,
  ObjectionStatus,
} from '../types/school.ts';

const LOCAL_NOTIFS_KEY = 'almuntadhar_notifications_local_v1';
const LOCAL_READ_IDS_KEY = 'almuntadhar_notifications_read_ids_v1';
const LOCAL_NOTIFS_EVENT = 'almuntadhar_notifications_changed';
const WS_NOTIFS_EVENT = 'almuntadhar_ws_notifications';
const FCM_VAPID_KEY =
  'BKeLWOuJ6rEleTLK4PKxa4nBdXn-FFmaNOQCcS8bVqE8vmc9RE_0PBD46F4wiSeeNf8uWEIrppTOTVxcYLzQtQw';

const shownBrowserNotificationIds = new Set<string>();

function buildNotificationApiHeaders(): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  const adminTok = getAdminSessionToken();
  if (adminTok) {
    headers['X-Admin-Token'] = adminTok;
  }
  const fbTok = getFirebaseIdToken();
  if (fbTok) {
    headers['Authorization'] = `Bearer ${fbTok}`;
  }
  return headers;
}

function markBrowserNotificationShown(id: string): boolean {
  if (!id) return true;
  if (shownBrowserNotificationIds.has(id)) return false;
  shownBrowserNotificationIds.add(id);
  if (shownBrowserNotificationIds.size > 300) {
    const oldest = shownBrowserNotificationIds.values().next().value;
    if (oldest) shownBrowserNotificationIds.delete(oldest);
  }
  return true;
}

export async function showLocalBrowserNotificationIfGranted(params: {
  id?: string;
  title?: string;
  body?: string;
  category?: string;
  navigationTarget?: AppNotificationNavigationTarget | string;
}): Promise<void> {
  if (typeof window === 'undefined' || !('Notification' in window)) return;
  if (Notification.permission !== 'granted') return;
  const tag = String(params.id || `ntf_${Date.now()}`);
  if (!markBrowserNotificationShown(tag)) return;

  const safeTitle = getGenericNotificationTitle({
    category: (params.category || 'announcement') as AppNotification['category'],
    navigationTarget: (params.navigationTarget || 'home') as AppNotificationNavigationTarget,
  });

  const options: NotificationOptions = {
    body: GENERIC_PUSH_PLACEHOLDER_BODY,
    icon: '/icon-192.png',
    badge: '/favicon.png',
    dir: 'rtl',
    lang: 'ar',
    tag,
    data: {
      url: '/',
      navigationTarget: params.navigationTarget || 'home',
      notificationId: tag,
    },
  };

  try {
    if ('serviceWorker' in navigator) {
      const reg =
        (await navigator.serviceWorker.getRegistration('/firebase-messaging-sw.js').catch(() => undefined)) ||
        (await navigator.serviceWorker.getRegistration('/sw.js').catch(() => undefined));
      if (reg && typeof reg.showNotification === 'function') {
        await reg.showNotification(safeTitle, options);
        return;
      }
    }
    new Notification(safeTitle, options);
  } catch {
    // non-blocking notification fallback
  }
}

function readLocalNotifications(): AppNotification[] {
  if (typeof window === 'undefined') return [];
  return loadOfflineScopedData<AppNotification[]>(LOCAL_NOTIFS_KEY) ?? [];
}

function writeLocalNotifications(list: AppNotification[]): void {
  if (typeof window === 'undefined') return;
  const sorted = [...list].sort((a, b) =>
    (b.createdAt || '').localeCompare(a.createdAt || '')
  );
  saveOfflineScopedData(LOCAL_NOTIFS_KEY, sorted);
  window.dispatchEvent(new CustomEvent(LOCAL_NOTIFS_EVENT));
}

function upsertLocalNotifications(items: AppNotification[]): void {
  if (!items || items.length === 0) return;
  const existing = readLocalNotifications();
  const byId = new Map<string, AppNotification>();
  for (const it of existing) byId.set(it.id, it);
  for (const it of items) byId.set(it.id, it);
  writeLocalNotifications(Array.from(byId.values()));
}

function readLocalReadIds(viewerScope: string): Set<string> {
  if (typeof window === 'undefined') return new Set();
  const stored = loadOfflineScopedData<string[]>(`${LOCAL_READ_IDS_KEY}:${viewerScope}`);
  return Array.isArray(stored) ? new Set(stored.map(String)) : new Set();
}

function writeLocalReadIds(viewerScope: string, ids: Set<string>): void {
  if (typeof window === 'undefined') return;
  saveOfflineScopedData(`${LOCAL_READ_IDS_KEY}:${viewerScope}`, Array.from(ids));
  window.dispatchEvent(new CustomEvent(LOCAL_NOTIFS_EVENT));
}

function matchesNotificationForViewer(
  n: AppNotification,
  viewer: {
    recipientKey: string;
    role: 'student' | 'teacher' | 'admin';
    targetKeys?: string[];
  }
): boolean {
  if (viewer.role === 'admin') {
    if (n.recipientRole === 'admin') return true;
    if (n.recipientKey === 'admin' || n.recipientKey === viewer.recipientKey) return true;
    return false;
  }

  if (viewer.role === 'teacher') {
    return (
      n.recipientRole === 'teacher' &&
      (n.recipientKey === viewer.recipientKey || n.recipientKey === 'all_teachers')
    );
  }

  // Student
  if (n.recipientRole !== 'student') return false;
  if (n.recipientKey === viewer.recipientKey) return true;
  if (n.recipientKey === 'all') return true;
  if (n.targetKeys && n.targetKeys.includes('all')) return true;
  if (viewer.targetKeys && viewer.targetKeys.length > 0 && n.targetKeys) {
    return n.targetKeys.some((k) => viewer.targetKeys!.includes(k));
  }
  return false;
}

export function subscribeToNotifications(params: {
  recipientKey: string;
  role: 'student' | 'teacher' | 'admin';
  targetKeys?: string[];
  onNotifications: (items: AppNotification[]) => void;
}): Unsubscribe {
  let disposed = false;
  const viewerScope = `${params.role}_${params.recipientKey || 'anon'}`;

  const emitMerged = () => {
    const localItems = readLocalNotifications();
    const readSet = readLocalReadIds(viewerScope);

    const filtered = localItems
      .filter((n) => matchesNotificationForViewer(n, params))
      .map((n) => ({
        ...n,
        isRead: Boolean(n.isRead || readSet.has(n.id)),
      }))
      .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));

    params.onNotifications(filtered);
  };

  emitMerged();

  const onLocalEvent = () => emitMerged();
  const onWsNotifications = (ev: Event) => {
    const items = (ev as CustomEvent<AppNotification[]>).detail;
    if (!Array.isArray(items) || items.length === 0) return;
    upsertLocalNotifications(items);
    if (typeof document !== 'undefined' && document.visibilityState !== 'visible') {
      for (const item of items) {
        if (matchesNotificationForViewer(item, params)) {
          void showLocalBrowserNotificationIfGranted({
            id: item.id,
            category: item.category,
            navigationTarget: item.navigationTarget,
          });
        }
      }
    }
  };

  if (typeof window !== 'undefined') {
    window.addEventListener(LOCAL_NOTIFS_EVENT, onLocalEvent);
    window.addEventListener(WS_NOTIFS_EVENT, onWsNotifications as EventListener);
  }

  let syncing = false;
  const runDeltaSync = async () => {
    if (disposed || syncing || isClientOffline() || !auth.currentUser) return;
    const epoch = getLocalCacheEpoch();
    syncing = true;
    try {
      const meta = await fetchSyncMetaFromFirestore(1500).catch(() => null);
      if (!meta || disposed || epoch !== getLocalCacheEpoch()) return;
      const remoteUpdatedAt = meta.sections?.notifications || '';
      const localCursor = getSectionSyncCursor('notifications', viewerScope);
      const localList = readLocalNotifications();

      if (
        !shouldSyncSection({
          remoteUpdatedAt,
          localCursor,
          hasLocalData: localList.length > 0 && Boolean(localCursor),
        })
      ) {
        return;
      }

      const q =
        localCursor && localList.length > 0
          ? query(collection(db, 'notifications'), where('createdAt', '>', localCursor))
          : collection(db, 'notifications');

      const snap = await resilientGetDocs(q).catch(() => null);
      if (!snap || disposed || epoch !== getLocalCacheEpoch() || !hasAnyStoredRoleSession()) return;

      const delta: AppNotification[] = [];
      snap.forEach((d) => {
        const item = { id: d.id, ...(d.data() as Omit<AppNotification, 'id'>) };
        if (matchesNotificationForViewer(item, params)) {
          delta.push(item);
        }
      });

      const merged = mergeDeltaRecords({
        localItems: localList,
        deltaItems: delta,
        deletedIds: collectDeletedIdsSince(meta.tombstones?.notifications, localCursor),
        getId: (n) => n.id,
        sortFn: (a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''),
      });
      writeLocalNotifications(merged);
      setSectionSyncCursor(
        'notifications',
        remoteUpdatedAt || new Date().toISOString(),
        viewerScope,
        epoch
      );
    } finally {
      syncing = false;
    }
  };

  let unsubLive: Unsubscribe | null = null;
  if (!isClientOffline() && auth.currentUser) {
    unsubLive = onSnapshot(
      query(collection(db, 'notifications'), orderBy('createdAt', 'desc'), limit(200)),
      (snap) => {
        if (disposed) return;
        if (snap.metadata.fromCache && snap.empty) return;
        const incoming: AppNotification[] = [];
        snap.forEach((d) => {
          const item = { id: d.id, ...(d.data() as Omit<AppNotification, 'id'>) };
          if (matchesNotificationForViewer(item, params)) {
            incoming.push(item);
          }
        });
        if (incoming.length > 0) {
          upsertLocalNotifications(incoming);
        }
      },
      () => {
        // fallback cleanly to sync_meta delta sync
      }
    );
  }

  void runDeltaSync();
  const unsubMeta = subscribeToSyncMeta(() => {
    void runDeltaSync();
  });

  return () => {
    disposed = true;
    if (typeof window !== 'undefined') {
      window.removeEventListener(LOCAL_NOTIFS_EVENT, onLocalEvent);
      window.removeEventListener(WS_NOTIFS_EVENT, onWsNotifications as EventListener);
    }
    unsubLive?.();
    unsubMeta();
  };
}

export async function markNotificationRead(
  notificationId: string,
  viewerScope: string,
  isSharedBroadcast = false
): Promise<void> {
  const readSet = readLocalReadIds(viewerScope);
  readSet.add(notificationId);
  writeLocalReadIds(viewerScope, readSet);

  const localList = readLocalNotifications().map((n) =>
    n.id === notificationId ? { ...n, isRead: true } : n
  );
  writeLocalNotifications(localList);

  if (typeof window !== 'undefined') {
    try {
      await fetch('/api/notifications/read', {
        method: 'POST',
        headers: buildNotificationApiHeaders(),
        credentials: 'include',
        body: JSON.stringify({
          ids: [notificationId],
          viewerScope,
          markPersonal: !isSharedBroadcast,
        }),
      });
    } catch {
      // ignore offline
    }
  }

  if (!isSharedBroadcast && auth.currentUser) {
    try {
      await firestoreCommitOfflineSafe(
        updateDoc(doc(db, 'notifications', notificationId), { isRead: true })
      );
      bumpSyncMetaSection('notifications');
    } catch {
      // ignore if doc lives only in local mirror
    }
  }
}

export async function markAllNotificationsRead(
  notifications: AppNotification[],
  viewerScope: string
): Promise<void> {
  const unread = notifications.filter((n) => !n.isRead);
  if (unread.length === 0) return;

  const readSet = readLocalReadIds(viewerScope);
  for (const n of unread) readSet.add(n.id);
  writeLocalReadIds(viewerScope, readSet);

  const unreadIds = new Set(unread.map((u) => u.id));
  const localList = readLocalNotifications().map((n) =>
    unreadIds.has(n.id) ? { ...n, isRead: true } : n
  );
  writeLocalNotifications(localList);

  if (auth.currentUser) {
    try {
      const batch = writeBatch(db);
      let count = 0;
      for (const n of unread) {
        const rKey = String(n.recipientKey || '');
        if (rKey !== 'all' && !rKey.startsWith('class:') && !rKey.startsWith('section:')) {
          batch.set(doc(db, 'notifications', n.id), { isRead: true }, { merge: true });
          count += 1;
        }
      }
      if (count > 0) {
        await firestoreCommitOfflineSafe(batch.commit());
        bumpSyncMetaSection('notifications');
      }
    } catch {
      // non-blocking
    }
  }
}

export async function emitAppNotification(
  draft: Omit<AppNotification, 'id' | 'createdAt'>
): Promise<AppNotification> {
  const id = `ntf_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const item: AppNotification = {
    id,
    ...draft,
    createdAt: new Date().toISOString(),
  };

  upsertLocalNotifications([item]);

  if (auth.currentUser) {
    try {
      await firestoreCommitOfflineSafe(setDoc(doc(db, 'notifications', id), item));
      bumpSyncMetaSection('notifications');
    } catch {
      // Keep local delivery intact if remote write fails
    }
  }

  return item;
}

export async function emitStudentGradeNotifications(params: {
  actorName: string;
  action: 'saved' | 'published' | 'calculated';
  items: Array<{
    studentNationalId: string;
    studentName: string;
    subjectId: number;
    subjectName: string;
    examId: number;
    examName: string;
    score: number | null;
    status: GradeStatus;
  }>;
}): Promise<void> {
  if (!params.items || params.items.length === 0) return;
  const now = new Date().toISOString();
  const created: AppNotification[] = [];

  for (const row of params.items) {
    const draft = buildGradeNotificationDraft({
      ...row,
      actorName: params.actorName,
      action: params.action,
    });
    if (!draft) continue;
    const id = `ntf_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    created.push({
      id,
      ...draft,
      createdAt: now,
    });
  }

  if (created.length === 0) return;
  upsertLocalNotifications(created);

  if (auth.currentUser) {
    try {
      // Chunk batches cleanly under Firestore 500-op limit
      for (let i = 0; i < created.length; i += 200) {
        const chunk = created.slice(i, i + 200);
        const batch = writeBatch(db);
        for (const item of chunk) {
          batch.set(doc(db, 'notifications', item.id), item);
        }
        await firestoreCommitOfflineSafe(batch.commit());
      }
      bumpSyncMetaSection('notifications');
    } catch {
      // non-blocking
    }
  }
}

export async function emitObjectionResolutionNotification(params: {
  studentNationalId: string;
  studentName: string;
  objectionId: number;
  subjectId: number;
  subjectName: string;
  examId: number;
  examName: string;
  status: ObjectionStatus;
  correctedScore: number | null;
  adminNote: string;
  isPublished: boolean;
  actorName: string;
}): Promise<void> {
  const draft = buildObjectionNotificationDraft(params);
  if (!draft) return;
  await emitAppNotification(draft);
}

export async function emitTargetedBroadcastNotifications(params: {
  title: string;
  body: string;
  category?: BroadcastCategory;
  targetKeys: string[];
  audienceSummary: string;
  actorName: string;
  channelId?: string;
}): Promise<void> {
  const draft = buildBroadcastNotificationDraft(params);
  await emitAppNotification(draft);
}

async function ensureFirebaseMessagingRegistration(): Promise<ServiceWorkerRegistration | undefined> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
    return undefined;
  }
  const existing = await navigator.serviceWorker
    .getRegistration('/firebase-messaging-sw.js')
    .catch(() => undefined);
  if (existing) {
    void existing.update().catch(() => {});
    return existing;
  }
  const registered = await navigator.serviceWorker
    .register('/firebase-messaging-sw.js')
    .catch(() => undefined);
  return registered;
}

async function syncFcmTokenToServer(params: {
  token: string;
  recipientKey: string;
  role: 'student' | 'teacher' | 'admin';
  targetKeys: string[];
}): Promise<void> {
  if (typeof window === 'undefined') return;
  try {
    await fetch('/api/notifications/fcm-token', {
      method: 'POST',
      headers: buildNotificationApiHeaders(),
      credentials: 'include',
      body: JSON.stringify({
        token: params.token,
        recipientKey: params.recipientKey,
        role: params.role,
        targetKeys: params.targetKeys,
      }),
    });
  } catch {
    // ignore offline sync error
  }
}

async function acquireAndPersistPushToken(params: {
  recipientKey: string;
  role: 'student' | 'teacher' | 'admin';
  targetKeys: string[];
}): Promise<{ hasRealFcmToken: boolean; token: string }> {
  let token = `web_notif_${params.role}_${params.recipientKey}`;
  let hasRealFcmToken = false;

  try {
    const messagingMod = await import('firebase/messaging');
    const supported = await messagingMod.isSupported().catch(() => false);
    if (supported) {
      const messaging = messagingMod.getMessaging(app);
      const reg = await ensureFirebaseMessagingRegistration();
      const fcmTok = await messagingMod
        .getToken(messaging, {
          ...(reg ? { serviceWorkerRegistration: reg } : {}),
          vapidKey: FCM_VAPID_KEY,
        })
        .catch(() => null);
      if (fcmTok) {
        token = fcmTok;
        hasRealFcmToken = true;
      }
    }
  } catch {
    // Standard browser Web Notification fallback remains enabled
  }

  await syncFcmTokenToServer({
    token,
    recipientKey: params.recipientKey,
    role: params.role,
    targetKeys: params.targetKeys,
  });

  if (auth.currentUser) {
    const docId = `tok_${auth.currentUser.uid.slice(0, 40)}_${params.role}`;
    await firestoreCommitOfflineSafe(
      setDoc(
        doc(db, 'fcm_tokens', docId),
        {
          id: docId,
          uid: auth.currentUser.uid,
          token,
          recipientKey: params.recipientKey,
          role: params.role,
          targetKeys: params.targetKeys,
          updatedAt: new Date().toISOString(),
        },
        { merge: true }
      )
    ).catch(() => {});
  }

  return { hasRealFcmToken, token };
}

export async function registerPushNotificationsForUser(params: {
  recipientKey: string;
  role: 'student' | 'teacher' | 'admin';
  targetKeys: string[];
}): Promise<{ ok: boolean; statusText: string }> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return { ok: false, statusText: 'المتصفح الحالي لا يدعم تنبيهات Push.' };
  }
  try {
    const permission = await Notification.requestPermission();
    if (permission !== 'granted') {
      return { ok: false, statusText: 'لم يتم منح إذن عرض الإشعارات في المتصفح.' };
    }

    const { hasRealFcmToken } = await acquireAndPersistPushToken(params);
    return {
      ok: true,
      statusText: hasRealFcmToken
        ? 'تم تفعيل الإشعارات الخارجية وتسجيل جهازك (FCM Token) لاستلام التنبيهات حتى عند إغلاق التطبيق.'
        : 'تم منح إذن إشعارات المتصفح وتفعيل التنبيهات المحلية على هذا الجهاز.',
    };
  } catch {
    return { ok: false, statusText: 'تعذر تفعيل خدمة التنبيهات حالياً.' };
  }
}

export async function syncPushNotificationsIfPermitted(params: {
  recipientKey: string;
  role: 'student' | 'teacher' | 'admin';
  targetKeys: string[];
}): Promise<void> {
  if (typeof window === 'undefined' || !('Notification' in window)) return;
  if (Notification.permission !== 'granted') return;
  if (!params.recipientKey) return;
  await acquireAndPersistPushToken(params).catch(() => {});
}

export function setupForegroundPushListener(params: {
  recipientKey: string;
  role: 'student' | 'teacher' | 'admin';
  onIncoming?: (item: { title: string; body: string; navigationTarget?: AppNotificationNavigationTarget }) => void;
  onNotificationClick?: (payload: {
    navigationTarget?: AppNotificationNavigationTarget;
    notificationId?: string;
    url?: string;
  }) => void;
}): () => void {
  if (typeof window === 'undefined') return () => {};
  let disposed = false;
  let unsubOnMessage: (() => void) | null = null;

  void (async () => {
    try {
      const messagingMod = await import('firebase/messaging');
      const supported = await messagingMod.isSupported().catch(() => false);
      if (!supported || disposed) return;
      const messaging = messagingMod.getMessaging(app);
      unsubOnMessage = messagingMod.onMessage(messaging, (payload) => {
        const data = (payload.data || {}) as Record<string, string>;
        const category = (data.category || 'announcement') as AppNotification['category'];
        const notificationId = String(data.notificationId || data.tag || `fcm_${Date.now()}`);
        const navigationTarget = (data.navigationTarget || 'home') as AppNotificationNavigationTarget;
        const genericTitle = getGenericNotificationTitle({ category, navigationTarget });

        upsertLocalNotifications([
          {
            id: notificationId,
            recipientKey: params.recipientKey,
            recipientRole: params.role,
            category,
            title: genericTitle,
            body: GENERIC_NOTIFICATION_PLACEHOLDER_BODY,
            isRead: false,
            navigationTarget,
            createdBy: 'النظام المدرسي',
            createdAt: new Date().toISOString(),
          },
        ]);

        void showLocalBrowserNotificationIfGranted({
          id: notificationId,
          category,
          navigationTarget,
        });

        params.onIncoming?.({
          title: genericTitle,
          body: GENERIC_PUSH_PLACEHOLDER_BODY,
          navigationTarget,
        });
      });
    } catch {
      // ignore if FCM messaging unsupported
    }
  })();

  const onSwMessage = (event: MessageEvent) => {
    const payload = event.data as {
      type?: string;
      navigationTarget?: AppNotificationNavigationTarget;
      notificationId?: string;
      url?: string;
    } | null;
    if (payload?.type === 'FCM_NOTIFICATION_CLICK') {
      params.onNotificationClick?.({
        navigationTarget: payload.navigationTarget,
        notificationId: payload.notificationId,
        url: payload.url,
      });
    }
  };

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('message', onSwMessage);
  }

  return () => {
    disposed = true;
    unsubOnMessage?.();
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.removeEventListener('message', onSwMessage);
    }
  };
}
