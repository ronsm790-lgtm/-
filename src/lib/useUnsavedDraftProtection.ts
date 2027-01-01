import { useEffect, useRef } from 'react';

/**
 * Protects pending local edits from accidental loss without ever triggering
 * Firestore / network writes automatically:
 * 1) Prompts the user on page close or refresh (`beforeunload`) when pending drafts exist.
 * 2) Immediately flushes the draft into local IndexedDB + localStorage when the
 *    tab goes to the background (`visibilitychange` / `pagehide`).
 */
export function useUnsavedDraftProtection(params: {
  hasPendingDrafts: boolean;
  onFlushLocalDraft: () => void;
}): void {
  const { hasPendingDrafts, onFlushLocalDraft } = params;
  const flushRef = useRef(onFlushLocalDraft);
  const pendingRef = useRef(hasPendingDrafts);

  flushRef.current = onFlushLocalDraft;
  pendingRef.current = hasPendingDrafts;

  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden' && pendingRef.current) {
        flushRef.current();
      }
    };

    const handlePageHide = () => {
      if (pendingRef.current) {
        flushRef.current();
      }
    };

    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (!pendingRef.current) return;
      flushRef.current();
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
