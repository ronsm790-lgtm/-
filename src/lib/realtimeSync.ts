import { useCallback, useEffect, useRef, useState } from 'react';
import { apiFetch } from './api.ts';
import { mergeSyncEvents } from './syncLogic.ts';
import { subscribeToSyncMeta } from './syncMetaService.ts';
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
  const lastSectionsRef = useRef<Record<string, string>>({});
  const lastRevisionRef = useRef<number>(0);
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
        setEvents((prev) =>
          mergeSyncEvents(prev, res.events, Number.POSITIVE_INFINITY)
        );
        if (res.revision > lastRevisionRef.current && res.events.length > 0) {
          const newest = res.events[0];
          if (lastRevisionRef.current > 0) {
            onEventRef.current?.(newest);
          }
          lastRevisionRef.current = res.revision;
        }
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
    const unsubMeta = subscribeToSyncMeta((meta) => {
      const prev = lastSectionsRef.current;
      const next = meta.sections || {};
      const changedCategories: SyncEventCategory[] = [];

      if (prev.grades && next.grades && next.grades > prev.grades) {
        changedCategories.push('grades');
      }
      if (prev.attendance && next.attendance && next.attendance > prev.attendance) {
        changedCategories.push('attendance');
      }
      if (prev.announcements && next.announcements && next.announcements > prev.announcements) {
        changedCategories.push('announcements');
      }
      if (prev.settings && next.settings && next.settings > prev.settings) {
        changedCategories.push('settings');
      }
      if (prev.structure && next.structure && next.structure > prev.structure) {
        changedCategories.push('structure');
      }
      if (prev.students && next.students && next.students > prev.students) {
        changedCategories.push('students');
      }

      lastSectionsRef.current = { ...next };

      if (changedCategories.length > 0) {
        void fetchLatest(true);
        const primaryCategory = changedCategories[0];
        const nextRev = Date.now();
        setRevision(nextRev);
        onRevisionRef.current?.({
          revision: nextRev,
          academicYearId: Number(yearIdRef.current) || 1,
          category: primaryCategory,
          action: `${primaryCategory}_delta_updated`,
          isPublished: true,
        });
        if (changedCategories.includes('settings')) {
          void apiFetch<{ settings: SchoolSettings }>('/api/admin/settings')
            .then((res) => {
              if (res?.settings) {
                onSettingsRef.current?.(res.settings);
              }
            })
            .catch(() => {});
        }
      }
    });

    const handleOnline = () => {
      void fetchLatest(true);
    };
    window.addEventListener('online', handleOnline);

    return () => {
      unsubMeta();
      window.removeEventListener('online', handleOnline);
    };
  }, [fetchLatest]);

  return {
    events,
    revision,
    publicSyncMode,
    syncing,
    syncNow: () => fetchLatest(false),
  };
}
