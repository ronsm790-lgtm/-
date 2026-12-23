import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  DEFAULT_PRINT_TYPOGRAPHY_SETTINGS,
  buildPrintCssDeclaration,
} from './printSettingsRules.ts';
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

  useEffect(() => {
    const css = buildPrintCssDeclaration(DEFAULT_PRINT_TYPOGRAPHY_SETTINGS);
    upsertPrintTypographyStyleElement(css);
  }, []);

  const value = useMemo<PrintSettingsContextValue>(
    () => ({
      effectiveSettings: DEFAULT_PRINT_TYPOGRAPHY_SETTINGS,
      activeScope: 'global',
      globalDoc: null,
      yearDoc: null,
      academicYearId: resolvedYearId,
      setOverrideAcademicYearId,
    }),
    [resolvedYearId]
  );

  return <PrintSettingsContext.Provider value={value}>{children}</PrintSettingsContext.Provider>;
}

export function usePrintSettings(): PrintSettingsContextValue {
  return useContext(PrintSettingsContext);
}
