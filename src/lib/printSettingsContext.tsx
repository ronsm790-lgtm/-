import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  DEFAULT_PRINT_TYPOGRAPHY_SETTINGS,
  buildPrintCssDeclaration,
  resolveActivePrintSettings,
} from './printSettingsRules.ts';
import {
  readCachedPrintSettings,
  subscribeToPrintTypographySettings,
} from './printSettingsService.ts';
import type {
  PrintSettingsScopeMode,
  PrintTypographyDoc,
  PrintTypographySettings,
} from '../types/school.ts';

const PRINT_TYPOGRAPHY_STYLE_ID = 'almuntadhar-print-typography-css';

interface PrintSettingsContextValue {
  effectiveSettings: PrintTypographySettings;
  activeScope: PrintSettingsScopeMode;
  globalDoc: PrintTypographyDoc | null;
  yearDoc: PrintTypographyDoc | null;
  academicYearId: number | null;
  setOverrideAcademicYearId: (yearId: number | null | undefined) => void;
}

const PrintSettingsContext = createContext<PrintSettingsContextValue>({
  effectiveSettings: DEFAULT_PRINT_TYPOGRAPHY_SETTINGS,
  activeScope: 'global',
  globalDoc: null,
  yearDoc: null,
  academicYearId: null,
  setOverrideAcademicYearId: () => {},
});

function upsertPrintTypographyStyleElement(cssText: string): void {
  if (typeof document === 'undefined') return;
  let el = document.getElementById(PRINT_TYPOGRAPHY_STYLE_ID) as HTMLStyleElement | null;
  if (!el) {
    el = document.createElement('style');
    el.id = PRINT_TYPOGRAPHY_STYLE_ID;
    document.head.appendChild(el);
  }
  if (el.textContent !== cssText) {
    el.textContent = cssText;
  }
}

export function PrintSettingsProvider({
  academicYearId,
  children,
}: {
  academicYearId: number | null;
  children: ReactNode;
}) {
  const [overrideYearId, setOverrideAcademicYearId] = useState<number | null | undefined>(undefined);
  const resolvedYearId = overrideYearId !== undefined ? overrideYearId : academicYearId;

  const [state, setState] = useState<{
    globalDoc: PrintTypographyDoc | null;
    yearDoc: PrintTypographyDoc | null;
    effective: ReturnType<typeof resolveActivePrintSettings>;
  }>(() => readCachedPrintSettings(resolvedYearId));

  useEffect(() => {
    return subscribeToPrintTypographySettings(resolvedYearId, (next) => {
      setState(next);
    });
  }, [resolvedYearId]);

  useEffect(() => {
    const css = buildPrintCssDeclaration(state.effective.settings);
    upsertPrintTypographyStyleElement(css);
  }, [state.effective.settings]);

  const value = useMemo<PrintSettingsContextValue>(
    () => ({
      effectiveSettings: state.effective.settings,
      activeScope: state.effective.activeScope,
      globalDoc: state.globalDoc,
      yearDoc: state.yearDoc,
      academicYearId: resolvedYearId,
      setOverrideAcademicYearId,
    }),
    [resolvedYearId, state]
  );

  return <PrintSettingsContext.Provider value={value}>{children}</PrintSettingsContext.Provider>;
}

export function usePrintSettings(): PrintSettingsContextValue {
  return useContext(PrintSettingsContext);
}
