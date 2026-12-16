import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import {
  applyAppearanceToDocument,
  DEFAULT_APPEARANCE_PREFERENCES,
  loadAppearancePreferences,
  saveAppearancePreferences,
  type AppearancePreferences,
  type BackgroundChoice,
  type FontFamilyOption,
  type FontSizeOption,
  type ThemeMode,
} from './appearancePreferences.ts';
import type { AcademicYear } from '../types/school.ts';

export interface SidebarNotificationsHandler {
  unreadCount: number;
  onOpen: () => void;
}

export interface SidebarAcademicYearHandler {
  years: AcademicYear[];
  selectedYearId: number | null;
  onSelectYear: (yearId: number) => void;
}

interface AppearanceContextValue {
  prefs: AppearancePreferences;
  drawerOpen: boolean;
  openDrawer: () => void;
  closeDrawer: () => void;
  toggleDrawer: () => void;
  setFontSize: (size: FontSizeOption) => void;
  setFontFamily: (family: FontFamilyOption) => void;
  setThemeMode: (mode: ThemeMode) => void;
  setHomeBackground: (bg: BackgroundChoice) => void;
  setChannelBackground: (channelId: string, bg: BackgroundChoice) => void;
  resetAppearance: () => void;
  notificationsHandler: SidebarNotificationsHandler | null;
  setNotificationsHandler: (handler: SidebarNotificationsHandler | null) => void;
  academicYearHandler: SidebarAcademicYearHandler | null;
  setAcademicYearHandler: (handler: SidebarAcademicYearHandler | null) => void;
}

const AppearanceContext = createContext<AppearanceContextValue | null>(null);

export function AppearanceProvider({ children }: { children: ReactNode }) {
  const [prefs, setPrefs] = useState<AppearancePreferences>(() => loadAppearancePreferences());
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [notificationsHandler, setNotificationsHandler] =
    useState<SidebarNotificationsHandler | null>(null);
  const [academicYearHandler, setAcademicYearHandler] =
    useState<SidebarAcademicYearHandler | null>(null);

  useEffect(() => {
    applyAppearanceToDocument(prefs);
    saveAppearancePreferences(prefs);
  }, [prefs]);

  const setFontSize = useCallback((fontSize: FontSizeOption) => {
    setPrefs((prev) => ({ ...prev, fontSize }));
  }, []);

  const setFontFamily = useCallback((fontFamily: FontFamilyOption) => {
    setPrefs((prev) => ({ ...prev, fontFamily }));
  }, []);

  const setThemeMode = useCallback((themeMode: ThemeMode) => {
    setPrefs((prev) => ({ ...prev, themeMode }));
  }, []);

  const setHomeBackground = useCallback((homeBackground: BackgroundChoice) => {
    setPrefs((prev) => ({ ...prev, homeBackground }));
  }, []);

  const setChannelBackground = useCallback((channelId: string, bg: BackgroundChoice) => {
    setPrefs((prev) => ({
      ...prev,
      channelBackgrounds: {
        ...prev.channelBackgrounds,
        [channelId]: bg,
      },
    }));
  }, []);

  const resetAppearance = useCallback(() => {
    setPrefs({
      ...DEFAULT_APPEARANCE_PREFERENCES,
      homeBackground: { ...DEFAULT_APPEARANCE_PREFERENCES.homeBackground },
      channelBackgrounds: {},
    });
  }, []);

  return (
    <AppearanceContext.Provider
      value={{
        prefs,
        drawerOpen,
        openDrawer: () => setDrawerOpen(true),
        closeDrawer: () => setDrawerOpen(false),
        toggleDrawer: () => setDrawerOpen((prev) => !prev),
        setFontSize,
        setFontFamily,
        setThemeMode,
        setHomeBackground,
        setChannelBackground,
        resetAppearance,
        notificationsHandler,
        setNotificationsHandler,
        academicYearHandler,
        setAcademicYearHandler,
      }}
    >
      {children}
    </AppearanceContext.Provider>
  );
}

const FALLBACK_APPEARANCE_VALUE: AppearanceContextValue = {
  prefs: DEFAULT_APPEARANCE_PREFERENCES,
  drawerOpen: false,
  openDrawer: () => {},
  closeDrawer: () => {},
  toggleDrawer: () => {},
  setFontSize: () => {},
  setFontFamily: () => {},
  setThemeMode: () => {},
  setHomeBackground: () => {},
  setChannelBackground: () => {},
  resetAppearance: () => {},
  notificationsHandler: null,
  setNotificationsHandler: () => {},
  academicYearHandler: null,
  setAcademicYearHandler: () => {},
};

export function useAppearance(): AppearanceContextValue {
  const ctx = useContext(AppearanceContext);
  return ctx || FALLBACK_APPEARANCE_VALUE;
}
