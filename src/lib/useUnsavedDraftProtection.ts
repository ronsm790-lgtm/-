import { useEffect, useRef } from 'react';

/**
 * Protects pending local edits from accidental loss:
 * 1) Immediately flushes the draft into local IndexedDB + localStorage when the
 *    tab goes to the background or unloads (`visibilitychange` / `pagehide` / `beforeunload`).
 * 2) When `onAutoBatchFlush` is provided AND online AND pending edits exist,
 *    triggers a single deduplicated atomic `writeBatch` save on leave so
 *    forgotten edits are preserved without wasting Firestore quota.
 * 3) Prompts the user on page close or refresh (`beforeunload`) when pending drafts exist.
 */
export function useUnsavedDraftProtection(params: {
  hasPendingDrafts: boolean;
  onFlushLocalDraft: () => void;
  onAutoBatchFlush?: () => void;
}): void {
  const { hasPendingDrafts, onFlushLocalDraft, onAutoBatchFlush } = params;
  const flushRef = useRef(onFlushLocalDraft);
  const autoBatchFlushRef = useRef(onAutoBatchFlush);
  const pendingRef = useRef(hasPendingDrafts);
  const flushedThisLeaveRef = useRef(false);

  flushRef.current = onFlushLocalDraft;
  autoBatchFlushRef.current = onAutoBatchFlush;
  pendingRef.current = hasPendingDrafts;

  useEffect(() => {
    const runLeaveProtection = () => {
      if (!pendingRef.current) return;
      flushRef.current();
      const online = typeof navigator === 'undefined' || navigator.onLine !== false;
      if (online && autoBatchFlushRef.current && !flushedThisLeaveRef.current) {
        flushedThisLeaveRef.current = true;
        autoBatchFlushRef.current();
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        flushedThisLeaveRef.current = false;
        return;
      }
      if (document.visibilityState === 'hidden') {
        runLeaveProtection();
      }
    };

    const handlePageHide = () => {
      runLeaveProtection();
    };

    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (!pendingRef.current) return;
      runLeaveProtection();
      e.preventDefault();
      e.returnValue = '';
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('beforeunload', handleBeforeUnload);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, []);
}
