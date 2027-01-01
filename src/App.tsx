import { useCallback, useEffect, useRef, useState } from 'react';
import { AdminDashboard } from './components/AdminDashboard.tsx';
import { AdminLogin } from './components/AdminLogin.tsx';
import { AppearanceSidebarDrawer } from './components/AppearanceSidebarDrawer.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { Footer } from './components/Footer.tsx';
import { Navbar } from './components/Navbar.tsx';
import { PublicPortal } from './components/PublicPortal.tsx';
import { OfflineStatusPill } from './components/PwaStatusAndInstall.tsx';
import { StudentDashboard } from './components/StudentDashboard.tsx';
import { AppearanceProvider, useAppearance } from './lib/appearanceContext.tsx';
import { PrintSettingsProvider } from './lib/printSettingsContext.tsx';
import {
  HOME_BACKGROUND_PRESETS,
  resolveBackgroundStyle,
} from './lib/appearancePreferences.ts';
import {
  apiFetch,
  getAdminSessionToken,
  setAdminSessionToken,
  setFirebaseIdToken,
} from './lib/api.ts';
import {
  googleWorkspaceSignOut,
  initFirebaseIdTokenSync,
  isClientOffline,
  testFirestoreConnection,
} from './lib/firebase.ts';
import { fetchPublicBootstrapFromFirestore } from './lib/firestoreService.ts';
import {
  clearAllLocalRoleCaches,
  hydrateLocalDbCache,
} from './lib/localDbCache.ts';
import { resetInMemorySyncMeta, subscribeToSyncMeta } from './lib/syncMetaService.ts';
import { mergeSilentCollection, realtimeListeners } from './lib/realtimeListenerManager.ts';
import { resolveEffectiveSelectedYearId } from './lib/academicYearRules.ts';
import { resolveAcademicYearsWithFallback } from './core/portalCore.ts';
import {
  clearOfflineAdminSession,
  hasAnyCachedPortalData,
  loadOfflineAdminSession,
  loadOfflineBootstrap,
  pruneStaleYearsFromOfflineCaches,
  saveOfflineAdminSession,
  saveOfflineBootstrap,
} from './lib/offlineCache.ts';
import { registerOfflineAutoSync } from './lib/offlineSync.ts';
import {
  clearStoredStudentSession,
  getStoredStudentSession,
  saveStoredStudentSession,
} from './lib/superAppService.ts';
import type {
  AcademicYear,
  AdminUser,
  Announcement,
  Exam,
  SchoolSettings,
  StudentPersistentSession,
} from './types/school.ts';

const DEFAULT_SETTINGS: SchoolSettings = {
  schoolName: 'إعدادية المنتظر للبنين',
  republicHeader: 'جمهورية العراق',
  ministryHeader: 'وزارة التربية',
  directorate: 'المديرية العامة لتربية واسط',
  academicYear: '2026 - 2027',
  contactInfo: '',
  footerText: '',
  printNote: 'معتمد للطباعة الرسمية على ورق A4',
  emblemUrl: '/assets/aistudio/school_logo_original_f35f0f97.jpg',
  ministrySealUrl: '/src/assets/images/ministry_seal_emblem_1795173275872.jpg',
  primaryColor: '#0B1F3A',
  accentColor: '#C59B27',
  publicSyncMode: 'all_updates',
};

function AppShell() {
  const { prefs } = useAppearance();
  const [view, setView] = useState<'public' | 'login' | 'admin'>(() =>
    window.location.pathname.startsWith('/admin') ? 'login' : 'public'
  );
  const [adminFocusMode, setAdminFocusMode] = useState(false);
  const [settings, setSettings] = useState<SchoolSettings>(DEFAULT_SETTINGS);
  const [academicYears, setAcademicYears] = useState<AcademicYear[]>(
    () => resolveAcademicYearsWithFallback([], DEFAULT_SETTINGS.academicYear) as AcademicYear[]
  );
  const [selectedYearId, setSelectedYearId] = useState<number | null>(1);
  const [yearsLoading, setYearsLoading] = useState<boolean>(true);
  const [exams, setExams] = useState<Exam[]>([]);
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [admin, setAdmin] = useState<AdminUser | null>(null);
  const [studentSession, setStudentSession] = useState<StudentPersistentSession | null>(() =>
    getStoredStudentSession()
  );
  const [bootLoading, setBootLoading] = useState(true);

  const selectedYearIdRef = useRef<number | null>(null);
  const applyBootstrapPayload = useCallback(
    (data: {
      settings?: Partial<SchoolSettings>;
      academicYears?: AcademicYear[];
      selectedYear?: AcademicYear;
      exams?: Exam[];
      announcements?: Announcement[];
    }) => {
      let resolvedYearName: string | undefined;
      if (Array.isArray(data?.academicYears)) {
        const migDone =
          typeof window !== 'undefined' &&
          window.localStorage?.getItem('almuntadhar_exemption_avg_85_boot_v1') === '1';
        const normalizedYears = migDone
          ? data.academicYears
          : data.academicYears.map((y) =>
              Number(y.exemptionGeneralMinAvg) === 75
                ? { ...y, exemptionGeneralMinAvg: 85 }
                : y
            );
        if (!migDone && data.academicYears.length > 0 && typeof window !== 'undefined' && window.localStorage) {
          try {
            window.localStorage.setItem('almuntadhar_exemption_avg_85_boot_v1', '1');
          } catch {
            // ignore
          }
        }
        const safeYears = resolveAcademicYearsWithFallback(
          normalizedYears,
          data?.settings?.academicYear || DEFAULT_SETTINGS.academicYear
        ) as AcademicYear[];
        setAcademicYears(safeYears);
        if (data.academicYears.length > 0) {
          pruneStaleYearsFromOfflineCaches(data.academicYears.map((y) => y.id));
        }
        const effectiveId = resolveEffectiveSelectedYearId(
          safeYears,
          data.selectedYear?.id ?? selectedYearIdRef.current
        );
        setSelectedYearId(effectiveId);
        selectedYearIdRef.current = effectiveId;
        resolvedYearName = safeYears.find((y) => y.id === effectiveId)?.name;
      } else if (data?.selectedYear) {
        setSelectedYearId(data.selectedYear.id);
        selectedYearIdRef.current = data.selectedYear.id;
        resolvedYearName = data.selectedYear.name;
      }
      if (data?.settings || resolvedYearName) {
        setSettings((prev) => ({
          ...prev,
          ...(data?.settings ?? {}),
          ...(resolvedYearName ? { academicYear: resolvedYearName } : {}),
        }));
      }
      if (Array.isArray(data?.exams)) {
        const nextExams = data.exams;
        setExams((prev) => mergeSilentCollection({ prev, next: nextExams }));
      }
      if (Array.isArray(data?.announcements)) {
        const nextAnnouncements = data.announcements;
        setAnnouncements((prev) => mergeSilentCollection({ prev, next: nextAnnouncements }));
      }
    },
    []
  );

  const [firstOfflineEmpty, setFirstOfflineEmpty] = useState(false);

  const loadPublicBootstrap = useCallback(
    async (yearId?: number | null) => {
      const cachedBoot = loadOfflineBootstrap(yearId);
      if (cachedBoot) {
        applyBootstrapPayload(cachedBoot);
        setBootLoading(false);
        setFirstOfflineEmpty(false);
      }
      if (isClientOffline()) {
        if (!cachedBoot) {
          setAcademicYears((prev) =>
            resolveAcademicYearsWithFallback(prev, DEFAULT_SETTINGS.academicYear) as AcademicYear[]
          );
          setFirstOfflineEmpty(!hasAnyCachedPortalData());
        }
        setYearsLoading(false);
        setBootLoading(false);
        return;
      }
      setFirstOfflineEmpty(false);
      if (!cachedBoot) {
        setYearsLoading(true);
      }
      try {
        const qs = yearId ? `?yearId=${yearId}` : '';
        const data = await apiFetch<{
          settings: SchoolSettings;
          academicYears?: AcademicYear[];
          currentYear?: AcademicYear;
          selectedYear?: AcademicYear;
          exams: Exam[];
          announcements: Announcement[];
        }>(`/api/public/bootstrap${qs}`);
        applyBootstrapPayload(data);
        saveOfflineBootstrap(data, yearId);
      } catch {
        try {
          const fsData = await fetchPublicBootstrapFromFirestore(yearId);
          applyBootstrapPayload(fsData);
          if (fsData.settings || fsData.academicYears.length > 0) {
            saveOfflineBootstrap(
              {
                settings: { ...DEFAULT_SETTINGS, ...fsData.settings },
                academicYears: fsData.academicYears,
                selectedYear: fsData.selectedYear,
                exams: fsData.exams,
                announcements: fsData.announcements,
              },
              yearId
            );
          }
        } catch {
          setAcademicYears((prev) =>
            resolveAcademicYearsWithFallback(prev, DEFAULT_SETTINGS.academicYear) as AcademicYear[]
          );
        }
      } finally {
        setYearsLoading(false);
      }
    },
    [applyBootstrapPayload]
  );

  useEffect(() => {
    registerOfflineAutoSync();
    if (!isClientOffline()) {
      void testFirestoreConnection();
    }
    const unsubToken = initFirebaseIdTokenSync();

    (async () => {
      await hydrateLocalDbCache();

      const restoredStudent = getStoredStudentSession();
      if (restoredStudent) {
        setStudentSession(restoredStudent);
      }

      const currentToken = getAdminSessionToken();
      const cachedAdmin = currentToken ? loadOfflineAdminSession(currentToken) : null;
      const searchParams = new URLSearchParams(window.location.search);
      const hasSharedPubParam = searchParams.has('pub') || searchParams.has('n');

      if (cachedAdmin) {
        setAdmin(cachedAdmin);
        if (!hasSharedPubParam) {
          setView('admin');
        }
        setBootLoading(false);
      } else if (restoredStudent) {
        setBootLoading(false);
      }

      await loadPublicBootstrap();

      if (!isClientOffline()) {
        try {
          const me = await apiFetch<{ authenticated: boolean; admin: AdminUser }>(
            '/api/admin/me'
          );
          if (me.authenticated && me.admin) {
            setAdmin(me.admin);
            saveOfflineAdminSession(me.admin, currentToken || 'persistent_session');
            if (!hasSharedPubParam) {
              setView('admin');
            }
          } else if (me.authenticated === false && currentToken && !isClientOffline()) {
            clearOfflineAdminSession();
            setAdminSessionToken(null);
            setAdmin(null);
            if (window.location.pathname.startsWith('/admin')) {
              setView('login');
            }
          }
        } catch {
          // Transient error: preserve persistent cached admin session
        }
      }
      setBootLoading(false);
    })();

    const handleOnlineBootstrap = () => {
      void loadPublicBootstrap(selectedYearIdRef.current);
    };
    window.addEventListener('online', handleOnlineBootstrap);

    return () => {
      window.removeEventListener('online', handleOnlineBootstrap);
      unsubToken();
    };
  }, [loadPublicBootstrap]);

  useEffect(() => {
    const handlePopState = () => {
      const isAdminPath = window.location.pathname.startsWith('/admin');
      if (isAdminPath) {
        setView(admin ? 'admin' : 'login');
      } else {
        setView('public');
      }
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [admin]);

  useEffect(() => {
    if (!admin) return;
    const refreshTimer = window.setInterval(async () => {
      try {
        const res = await apiFetch<{ admin: AdminUser; sessionToken?: string }>(
          '/api/admin/refresh-session',
          { method: 'POST' }
        );
        const token = res.sessionToken || getAdminSessionToken();
        if (res.sessionToken) {
          setAdminSessionToken(res.sessionToken);
        }
        if (res.admin) {
          saveOfflineAdminSession(res.admin, token);
        }
      } catch {
        // persistent local session remains valid
      }
    }, 1000 * 60 * 30);
    return () => window.clearInterval(refreshTimer);
  }, [admin]);

  const handleSelectPublicYear = useCallback(
    async (yearId: number) => {
      setSelectedYearId(yearId);
      selectedYearIdRef.current = yearId;
      await loadPublicBootstrap(yearId);
    },
    [loadPublicBootstrap]
  );

  selectedYearIdRef.current = selectedYearId;
  const adminRef = useRef(admin);
  adminRef.current = admin;

  useEffect(() => {
    let lastStructureTs = '';
    let lastSettingsTs = '';
    const unsubMeta = subscribeToSyncMeta((meta) => {
      const nextStructureTs = meta.sections?.structure || '';
      const nextSettingsTs = meta.sections?.settings || '';
      const structureChanged = Boolean(lastStructureTs && nextStructureTs !== lastStructureTs);
      const settingsChanged = Boolean(lastSettingsTs && nextSettingsTs !== lastSettingsTs);
      if (nextStructureTs) lastStructureTs = nextStructureTs;
      if (nextSettingsTs) lastSettingsTs = nextSettingsTs;
      if (structureChanged || settingsChanged) {
        void loadPublicBootstrap(selectedYearIdRef.current);
      }
    });
    return () => unsubMeta();
  }, [loadPublicBootstrap]);

  const handlePublicDataChanged = useCallback(() => {
    void loadPublicBootstrap(selectedYearIdRef.current);
  }, [loadPublicBootstrap]);

  const handleAdminUpdated = useCallback((next: AdminUser) => {
    saveOfflineAdminSession(next, getAdminSessionToken());
    setAdmin(next);
  }, []);

  const handleNavigate = useCallback((nextView: 'public' | 'login' | 'admin', sectionId?: string) => {
    if (nextView === 'admin' && !adminRef.current) {
      setView('login');
    } else {
      setView(nextView);
    }
    if (nextView === 'public') {
      if (window.location.pathname !== '/') {
        window.history.pushState(null, '', '/');
      }
      if (sectionId) {
        setTimeout(() => {
          document.getElementById(sectionId)?.scrollIntoView({ behavior: 'smooth' });
        }, 60);
      }
    } else if (nextView === 'login' || nextView === 'admin') {
      if (!window.location.pathname.startsWith('/admin')) {
        window.history.pushState(null, '', '/admin');
      }
    }
  }, []);

  const handleViewPublic = useCallback(() => {
    handleNavigate('public');
  }, [handleNavigate]);

  const handleLogout = useCallback(async () => {
    realtimeListeners.disposeAll();
    clearOfflineAdminSession();
    setAdminSessionToken(null);
    setFirebaseIdToken(null);
    setAdmin(null);
    setView('public');
    window.history.replaceState(null, '', '/');
    await new Promise((resolve) => window.setTimeout(resolve, 0));
    resetInMemorySyncMeta();
    await clearAllLocalRoleCaches();
    try {
      await apiFetch('/api/admin/logout', { method: 'POST' });
    } catch {
      // ignore offline logout
    }
    try {
      await googleWorkspaceSignOut();
    } catch {
      // ignore sign-out failure when offline
    }
  }, []);

  const handleStudentLogin = (session: StudentPersistentSession) => {
    saveStoredStudentSession(session);
    setStudentSession(session);
    setView('public');
    if (window.location.pathname !== '/') {
      window.history.replaceState(null, '', '/');
    }
  };

  const handleStudentLogout = useCallback(async () => {
    realtimeListeners.disposeAll();
    clearStoredStudentSession();
    setStudentSession(null);
    setView('public');
    await new Promise((resolve) => window.setTimeout(resolve, 0));
    resetInMemorySyncMeta();
    await clearAllLocalRoleCaches();
    try {
      await googleWorkspaceSignOut();
    } catch {
      // ignore sign-out failure when offline
    }
  }, []);

  const isStudentSuperAppActive = Boolean(studentSession) && view === 'public';
  const homeBgStyle = resolveBackgroundStyle(
    prefs.homeBackground,
    HOME_BACKGROUND_PRESETS,
    prefs.themeMode
  );
  const rootBgInline =
    prefs.homeBackground.presetId !== 'default'
      ? {
          backgroundColor: homeBgStyle.backgroundColor,
          backgroundImage: homeBgStyle.backgroundImage,
          backgroundSize: homeBgStyle.backgroundSize,
          backgroundPosition: homeBgStyle.backgroundPosition,
        }
      : undefined;

  return (
    <ErrorBoundary>
      <PrintSettingsProvider academicYearId={selectedYearId}>
        <div
          dir="rtl"
          style={rootBgInline}
          className="min-h-screen flex flex-col bg-[#F8FAFC] dark:bg-[#071224] text-[#0F172A] dark:text-slate-100 transition-colors pb-[env(safe-area-inset-bottom,0px)] print:pb-0"
        >
          {!(view === 'admin' && admin && adminFocusMode) && (
            <Navbar
              settings={settings}
              admin={admin}
              studentSession={studentSession}
              currentView={view}
              onNavigate={handleNavigate}
              onStudentLogout={() => void handleStudentLogout()}
            />
          )}

          {bootLoading && !isStudentSuperAppActive ? (
            <div className="flex-1 flex items-center justify-center p-10 text-sm text-slate-500">
              جاري تهيئة البوابة المدرسية...
            </div>
          ) : view === 'login' && !admin ? (
            <AdminLogin
              settings={settings}
              onSuccess={(loggedAdmin) => {
                saveOfflineAdminSession(loggedAdmin, getAdminSessionToken());
                setAdmin(loggedAdmin);
                setView('admin');
              }}
              onBack={() => handleNavigate('public')}
            />
          ) : view === 'admin' && admin ? (
            <AdminDashboard
              admin={admin}
              settings={settings}
              onAdminUpdated={handleAdminUpdated}
              onSettingsUpdated={setSettings}
              onPublicDataChanged={handlePublicDataChanged}
              onLogout={() => {
                setAdminFocusMode(false);
                handleLogout();
              }}
              onViewPublic={() => {
                setAdminFocusMode(false);
                handleViewPublic();
              }}
              onFocusModeChange={setAdminFocusMode}
            />
          ) : isStudentSuperAppActive && studentSession ? (
            <StudentDashboard
              session={studentSession}
              settings={settings}
              exams={exams}
              academicYears={academicYears}
              selectedYearId={selectedYearId}
              announcements={announcements}
              onSelectYear={handleSelectPublicYear}
              onSessionUpdated={(next) => {
                saveStoredStudentSession(next);
                setStudentSession(next);
              }}
              onLogout={() => void handleStudentLogout()}
            />
          ) : (
            <PublicPortal
              settings={settings}
              exams={exams}
              academicYears={academicYears}
              selectedYearId={selectedYearId}
              onSelectYear={handleSelectPublicYear}
              announcements={announcements}
              onRefreshBootstrap={() => loadPublicBootstrap(selectedYearId)}
              onSettingsUpdated={setSettings}
              onGoLogin={() => handleNavigate(admin ? 'admin' : 'login')}
              onStudentLogin={handleStudentLogin}
              onAdminLogin={(loggedAdmin) => {
                saveOfflineAdminSession(loggedAdmin, getAdminSessionToken());
                setAdmin(loggedAdmin);
                setView('admin');
                if (!window.location.pathname.startsWith('/admin')) {
                  window.history.pushState(null, '', '/admin');
                }
              }}
            />
          )}

          {view !== 'admin' && !isStudentSuperAppActive && (
            <Footer
              settings={settings}
              admin={admin}
              onNavigate={handleNavigate}
            />
          )}

          <AppearanceSidebarDrawer
            settings={settings}
            academicYears={academicYears}
            selectedYearId={selectedYearId}
            yearsLoading={yearsLoading}
            onSelectYear={handleSelectPublicYear}
            announcements={announcements}
          />
          <OfflineStatusPill firstOfflineEmpty={firstOfflineEmpty} />
        </div>
      </PrintSettingsProvider>
    </ErrorBoundary>
  );
}

export default function App() {
  return (
    <AppearanceProvider>
      <AppShell />
    </AppearanceProvider>
  );
}
