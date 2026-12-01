import { useCallback, useEffect, useState } from 'react';
import { AdminDashboard } from './components/AdminDashboard.tsx';
import { AdminLogin } from './components/AdminLogin.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { Footer } from './components/Footer.tsx';
import { Navbar } from './components/Navbar.tsx';
import { PublicPortal } from './components/PublicPortal.tsx';
import { OfflineStatusPill } from './components/PwaStatusAndInstall.tsx';
import { StudentDashboard } from './components/StudentDashboard.tsx';
import { apiFetch, setAdminSessionToken, setFirebaseIdToken } from './lib/api.ts';
import {
  googleWorkspaceSignOut,
  initFirebaseIdTokenSync,
  testFirestoreConnection,
} from './lib/firebase.ts';
import { fetchPublicBootstrapFromFirestore } from './lib/firestoreService.ts';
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
  academicYear: '2025 - 2026',
  contactInfo: '',
  footerText: '',
  printNote: 'معتمد للطباعة الرسمية على ورق A4',
  emblemUrl: '/assets/aistudio/school_logo_original_f35f0f97.jpg',
  ministrySealUrl: '/src/assets/images/ministry_seal_emblem_1795173275872.jpg',
  primaryColor: '#0B1F3A',
  accentColor: '#C59B27',
  publicSyncMode: 'all_updates',
};

export default function App() {
  const [view, setView] = useState<'public' | 'login' | 'admin'>(() =>
    window.location.pathname.startsWith('/admin') ? 'login' : 'public'
  );
  const [settings, setSettings] = useState<SchoolSettings>(DEFAULT_SETTINGS);
  const [academicYears, setAcademicYears] = useState<AcademicYear[]>([]);
  const [selectedYearId, setSelectedYearId] = useState<number | null>(null);
  const [exams, setExams] = useState<Exam[]>([]);
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [admin, setAdmin] = useState<AdminUser | null>(null);
  const [studentSession, setStudentSession] = useState<StudentPersistentSession | null>(() =>
    getStoredStudentSession()
  );
  const [bootLoading, setBootLoading] = useState(true);

  const loadPublicBootstrap = useCallback(async (yearId?: number | null) => {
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
      if (data?.settings) {
        setSettings((prev) => ({ ...prev, ...data.settings }));
      }
      if (Array.isArray(data?.exams)) setExams(data.exams);
      if (Array.isArray(data?.announcements)) setAnnouncements(data.announcements);
      if (Array.isArray(data?.academicYears)) setAcademicYears(data.academicYears);
      if (data?.selectedYear) setSelectedYearId(data.selectedYear.id);
    } catch {
      try {
        const fsData = await fetchPublicBootstrapFromFirestore(yearId);
        if (fsData.settings) {
          setSettings((prev) => ({ ...prev, ...fsData.settings }));
        }
        if (fsData.exams.length > 0) setExams(fsData.exams);
        if (fsData.announcements.length > 0) setAnnouncements(fsData.announcements);
        if (fsData.academicYears.length > 0) setAcademicYears(fsData.academicYears);
        if (fsData.selectedYear) setSelectedYearId(fsData.selectedYear.id);
      } catch {
        // keep default fallback settings
      }
    }
  }, []);

  useEffect(() => {
    void testFirestoreConnection();
    const unsubToken = initFirebaseIdTokenSync();

    (async () => {
      await loadPublicBootstrap();
      try {
        const me = await apiFetch<{ authenticated: boolean; admin: AdminUser }>(
          '/api/admin/me'
        );
        if (me.authenticated && me.admin) {
          setAdmin(me.admin);
          if (window.location.pathname.startsWith('/admin')) {
            setView('admin');
          }
        }
      } catch {
        setAdmin(null);
      } finally {
        setBootLoading(false);
      }
    })();

    return () => {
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
        if (res.sessionToken) {
          setAdminSessionToken(res.sessionToken);
        }
      } catch {
        // handled by next authenticated API call if expired
      }
    }, 1000 * 60 * 30);
    return () => window.clearInterval(refreshTimer);
  }, [admin]);

  const handleSelectPublicYear = useCallback(
    async (yearId: number) => {
      setSelectedYearId(yearId);
      await loadPublicBootstrap(yearId);
    },
    [loadPublicBootstrap]
  );

  const handleNavigate = (nextView: 'public' | 'login' | 'admin', sectionId?: string) => {
    if (nextView === 'admin' && !admin) {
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
  };

  const handleLogout = async () => {
    try {
      await apiFetch('/api/admin/logout', { method: 'POST' });
    } catch {
      // ignore
    }
    setAdminSessionToken(null);
    setFirebaseIdToken(null);
    setAdmin(null);
    setView('public');
    window.history.replaceState(null, '', '/');
  };

  const handleStudentLogin = (session: StudentPersistentSession) => {
    saveStoredStudentSession(session);
    setStudentSession(session);
    setView('public');
    if (window.location.pathname !== '/') {
      window.history.replaceState(null, '', '/');
    }
  };

  const handleStudentLogout = async () => {
    clearStoredStudentSession();
    setStudentSession(null);
    try {
      await googleWorkspaceSignOut();
    } catch {
      // ignore sign-out failure when offline
    }
    setView('public');
  };

  const isStudentSuperAppActive = Boolean(studentSession) && view === 'public';

  return (
    <ErrorBoundary>
      <div
        dir="rtl"
        className="min-h-screen flex flex-col bg-[#F8FAFC] text-[#0F172A]"
      >
        <Navbar
          settings={settings}
          admin={admin}
          studentSession={studentSession}
          currentView={view}
          onNavigate={handleNavigate}
          onStudentLogout={() => void handleStudentLogout()}
        />

        {bootLoading && !isStudentSuperAppActive ? (
          <div className="flex-1 flex items-center justify-center p-12 text-sm text-slate-600">
            جاري تهيئة البوابة المدرسية...
          </div>
        ) : view === 'login' && !admin ? (
          <AdminLogin
            settings={settings}
            onSuccess={(loggedAdmin) => {
              setAdmin(loggedAdmin);
              setView('admin');
            }}
            onBack={() => handleNavigate('public')}
          />
        ) : view === 'admin' && admin ? (
          <AdminDashboard
            admin={admin}
            settings={settings}
            onAdminUpdated={setAdmin}
            onSettingsUpdated={setSettings}
            onPublicDataChanged={() => loadPublicBootstrap(selectedYearId)}
            onLogout={handleLogout}
            onViewPublic={() => handleNavigate('public')}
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

        <OfflineStatusPill />
      </div>
    </ErrorBoundary>
  );
}
