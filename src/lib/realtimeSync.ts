import { useCallback, useEffect, useRef, useState } from 'react';
import { apiFetch, getAdminSessionToken } from './api.ts';
import { mergeSyncEvents } from './syncLogic.ts';
import type {
  PublicSyncMode,
  SchoolSettings,
  SyncEvent,
  SyncEventCategory,
} from '../types/school.ts';

export interface RevisionNotification {
  revision: number;
  academicYearId: number;
  category: SyncEventCategory;
  action: string;
  isPublished: boolean;
}

export interface UseRealtimeSyncOptions {
  isAdmin?: boolean;
  yearId?: number | null;
  onEvent?: (event: SyncEvent) => void;
  onRevisionChange?: (info: RevisionNotification) => void;
  onSettingsSync?: (settings: SchoolSettings) => void;
}

export function useRealtimeSync({
  isAdmin = false,
  yearId = null,
  onEvent,
  onRevisionChange,
  onSettingsSync,
}: UseRealtimeSyncOptions) {
  const [events, setEvents] = useState<SyncEvent[]>([]);
  const [revision, setRevision] = useState<number>(0);
  const [publicSyncMode, setPublicSyncMode] = useState<PublicSyncMode>('all_updates');
  const [syncing, setSyncing] = useState(false);

  const onEventRef = useRef(onEvent);
  const onRevisionRef = useRef(onRevisionChange);
  const onSettingsRef = useRef(onSettingsSync);
  const yearIdRef = useRef(yearId);
  onEventRef.current = onEvent;
  onRevisionRef.current = onRevisionChange;
  onSettingsRef.current = onSettingsSync;
  yearIdRef.current = yearId;

  const fetchLatest = useCallback(
    async (silent = false) => {
      if (!silent) setSyncing(true);
      try {
        const qs = new URLSearchParams();
        if (yearId) qs.set('yearId', String(yearId));
        qs.set('limit', isAdmin ? '50' : '35');
        const endpoint = isAdmin
          ? `/api/admin/sync-events?${qs.toString()}`
          : `/api/public/sync-events?${qs.toString()}`;
        const res = await apiFetch<{
          mode: PublicSyncMode;
          revision: number;
          events: SyncEvent[];
        }>(endpoint);
        setPublicSyncMode(res.mode);
        setRevision(res.revision);
        setEvents(res.events);
      } catch {
        // ignore transient network errors
      } finally {
        if (!silent) setSyncing(false);
      }
    },
    [isAdmin, yearId]
  );

  useEffect(() => {
    void fetchLatest(true);
  }, [fetchLatest]);

  useEffect(() => {
    let closedByCleanup = false;
    let ws: WebSocket | null = null;
    let reconnectTimer: number | null = null;
    let attempt = 0;

    const connect = () => {
      if (closedByCleanup) return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        return;
      }
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const token = isAdmin ? getAdminSessionToken() : null;
      const qs = token ? `?token=${encodeURIComponent(token)}` : '';
      const wsUrl = `${protocol}//${window.location.host}/ws/sync${qs}`;

      try {
        ws = new WebSocket(wsUrl);
      } catch {
        scheduleReconnect();
        return;
      }

      ws.onopen = () => {
        attempt = 0;
        if (isAdmin) {
          const latestToken = getAdminSessionToken();
          if (latestToken && ws?.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'auth', token: latestToken }));
          }
        }
      };

      ws.onmessage = (msgEvent) => {
        try {
          const data = JSON.parse(String(msgEvent.data || '{}'));
          if (data.publicSyncMode) {
            setPublicSyncMode(data.publicSyncMode as PublicSyncMode);
          }
          if (typeof data.revision === 'number') {
            setRevision(data.revision);
          }

          const activeYear = yearIdRef.current;
          const matchesYear = (ev: SyncEvent) =>
            !activeYear ||
            ev.academicYearId === activeYear ||
            ev.category === 'settings' ||
            ev.category === 'announcements';

          if (data.type === 'sync:hello' && Array.isArray(data.events)) {
            const scoped = (data.events as SyncEvent[]).filter(matchesYear);
            setEvents(scoped);
          } else if (data.type === 'sync:event' && data.event) {
            const incoming = data.event as SyncEvent;
            if (matchesYear(incoming)) {
              setEvents((prev) => mergeSyncEvents(prev, [incoming], 50));
            }
            onEventRef.current?.(incoming);
          } else if (data.type === 'sync:revision') {
            onRevisionRef.current?.({
              revision: Number(data.revision) || 0,
              academicYearId: Number(data.academicYearId) || 1,
              category: data.category as SyncEventCategory,
              action: String(data.action || ''),
              isPublished: Boolean(data.isPublished),
            });
          } else if (data.type === 'sync:settings') {
            if (Array.isArray(data.events)) {
              setEvents((data.events as SyncEvent[]).filter(matchesYear));
            }
            if (data.settings) {
              onSettingsRef.current?.(data.settings as SchoolSettings);
            }
          } else if (data.type === 'notifications:new' && Array.isArray(data.items)) {
            if (typeof window !== 'undefined') {
              window.dispatchEvent(
                new CustomEvent('almuntadhar_ws_notifications', {
                  detail: data.items,
                })
              );
            }
          }
        } catch {
          // ignore malformed WS messages
        }
      };

      ws.onclose = () => {
        if (!closedByCleanup && (typeof navigator === 'undefined' || navigator.onLine !== false)) {
          scheduleReconnect();
        }
      };

      ws.onerror = () => {
        ws?.close();
      };
    };

    const scheduleReconnect = () => {
      if (closedByCleanup) return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      attempt += 1;
      const delayMs = Math.min(15000, 1000 * Math.pow(2, Math.min(attempt - 1, 4)));
      reconnectTimer = window.setTimeout(() => {
        void fetchLatest(true);
        connect();
      }, delayMs);
    };

    const handleOnline = () => {
      if (closedByCleanup) return;
      attempt = 0;
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      void fetchLatest(true);
      connect();
    };

    const handleOffline = () => {
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      if (ws) {
        try {
          ws.close();
        } catch {
          // ignore
        }
      }
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    connect();

    return () => {
      closedByCleanup = true;
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
      }
      if (ws) {
        ws.onopen = null;
        ws.onmessage = null;
        ws.onclose = null;
        ws.onerror = null;
        ws.close();
      }
    };
  }, [isAdmin, fetchLatest]);

  return {
    events,
    revision,
    publicSyncMode,
    syncing,
    syncNow: () => fetchLatest(false),
  };
}
