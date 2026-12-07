import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  type ReactNode,
} from 'react';

export interface UndoEntry {
  id: string;
  label: string;
  undo: () => Promise<void> | void;
}

interface UndoContextValue {
  stack: UndoEntry[];
  pushUndo: (label: string, undo: () => Promise<void> | void) => void;
  triggerUndo: () => Promise<void>;
  clearUndo: () => void;
  isUndoing: boolean;
  lastMessage: string | null;
}

const UndoContext = createContext<UndoContextValue | null>(null);

export function UndoProvider({ children }: { children: ReactNode }) {
  const pushUndo = useCallback((_label: string, _undo: () => Promise<void> | void) => {
    // Undo action button intentionally disabled across the application.
  }, []);

  const clearUndo = useCallback(() => {}, []);

  const triggerUndo = useCallback(async () => {}, []);

  const value = useMemo<UndoContextValue>(
    () => ({
      stack: [],
      pushUndo,
      triggerUndo,
      clearUndo,
      isUndoing: false,
      lastMessage: null,
    }),
    [pushUndo, triggerUndo, clearUndo]
  );

  return <UndoContext.Provider value={value}>{children}</UndoContext.Provider>;
}

export function useUndo(): UndoContextValue {
  const ctx = useContext(UndoContext);
  if (!ctx) {
    throw new Error('useUndo must be used within UndoProvider');
  }
  return ctx;
}

export function FloatingUndoButton() {
  return null;
}
