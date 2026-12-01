import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Bell,
  BookOpen,
  Calendar,
  CalendarX2,
  CheckCircle2,
  ChevronDown,
  ClipboardCheck,
  Cloud,
  CloudOff,
  FileText,
  GraduationCap,
  LayoutDashboard,
  LogOut,
  Megaphone,
  QrCode,
  RefreshCw,
  RotateCcw,
  Settings,
  ShieldCheck,
  UserCheck,
  Users,
  WifiOff,
  X,
} from 'lucide-react';
import {
  apiFetch,
  getAdminSessionToken,
  getFirebaseIdToken,
  subscribeFirebaseIdToken,
} from '../lib/api.ts';
import {
  getGoogleDriveToken,
  googleAdminGateSignIn,
  testFirestoreConnection,
} from '../lib/firebase.ts';
import {
  loadBrowserRecoveryMirror,
  saveBrowserRecoveryMirror,
  type BrowserRecoveryMirror,
} from '../lib/localRecoveryVault.ts';
import {
  flushOfflineQueue,
  registerOfflineAutoSync,
  subscribeOfflineQueue,
} from '../lib/offlineSync.ts';
import { useRealtimeSync } from '../lib/realtimeSync.ts';
import { listAccountChangeRequests } from '../lib/superAppService.ts';
import { formatSyncActorRoleArabic, formatSyncCategoryArabic } from '../lib/syncLogic.ts';
import { FloatingUndoButton, UndoProvider } from '../lib/undoManager.tsx';
import type {
  AcademicYear,
  AdminUser,
  Announcement,
  AuditLog,
  Exam,
  SchoolClass,
  SchoolSettings,
  Section,
  Student,
  Subject,
  SyncEvent,
} from '../types/school.ts';
import { AccountRequestsTab } from './admin/AccountRequestsTab.tsx';
import { AnnouncementsTab } from './admin/AnnouncementsTab.tsx';
import { AttendanceTab } from './admin/AttendanceTab.tsx';
import { ControlTab } from './admin/ControlTab.tsx';
import { GradesTab } from './admin/GradesTab.tsx';
import { GroupResultsTab } from './admin/GroupResultsTab.tsx';
import { OverviewTab } from './admin/OverviewTab.tsx';
import { SettingsAndUsersTab } from './admin/SettingsAndUsersTab.tsx';
import { StructureTab } from './admin/StructureTab.tsx';
import { StudentsTab } from './admin/StudentsTab.tsx';
import { TeacherNotificationsTab } from './admin/TeacherNotificationsTab.tsx';
import { TeachersAndUsersTab } from './admin/TeachersAndUsersTab.tsx';
import { ActionMenu } from './ui/ActionMenu.tsx';

type TabKey =
  | 'overview'
  | 'students'
  | 'grades'
  | 'control'
  | 'group_results'
  | 'account_requests'
  | 'notifications'
  | 'structure'
  | 'settings';

interface AdminDashboardProps {
  admin: AdminUser;
  settings: SchoolSettings;
  onAdminUpdated?: (next: AdminUser) => void;
  onSettingsUpdated: (next: SchoolSettings) => void;
  onPublicDataChanged: () => void;
  onLogout: () => void;
  onViewPublic: () => void;
}

function AdminDashboardInner({
  admin,
  settings,
  onAdminUpdated,
  onSettingsUpdated,
  onPublicDataChanged,
  onLogout,
  onViewPublic,
}: AdminDashboardProps) {
  const isOwner = admin.role === 'owner';
  const isTeacher = admin.role === 'teacher';
  const isManager = admin.role === 'owner' || admin.role === 'supervisor';

  const [activeTab, setActiveTab] = useState<TabKey>(() => (isTeacher ? 'grades' : 'overview'));
  const [studentsSubTab, setStudentsSubTab] = useState<'students' | 'attendance'>('students');
  const [structureSubTab, setStructureSubTab] = useState<'structure' | 'teachers'>('structure');
  const [settingsSubTab, setSettingsSubTab] = useState<'announcements' | 'settings'>('settings');
  const [pendingAccountRequestsCount, setPendingAccountRequestsCount] = useState(0);

  const [academicYears, setAcademicYears] = useState<AcademicYear[]>([]);
  const [selectedYearId, setSelectedYearId] = useState<number | null>(null);
  const [stats, setStats] = useState<any>(null);
  const [alerts, setAlerts] = useState<Array<{ level: 'warning' | 'info'; message: string }>>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [students, setStudents] = useState<Student[]>([]);
  const [classes, setClasses] = useState<SchoolClass[]>([]);
  const [sections, setSections] = useState<Section[]>([]);
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [exams, setExams] = useState<Exam[]>([]);
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);

  // Offline queue banner state
  const [offlineQueueCount, setOfflineQueueCount] = useState(0);
  const [syncingQueue, setSyncingQueue] = useState(false);

  // Real-time multi-user sync state
  const [syncVersion, setSyncVersion] = useState(0);
  const [incomingSyncBanner, setIncomingSyncBanner] = useState<SyncEvent | null>(null);
  const lastLocalMutationAtRef = useRef<number>(0);

  // Automatic Cloud Persistence & Disaster Recovery State
  const [cloudState, setCloudState] = useState<
    | 'checking'
    | 'cloud_synced'
    | 'browser_only'
    | 'auto_restored'
    | 'cloud_restore_available'
    | 'browser_restore_available'
  >('checking');
  const [cloudLastSyncedAt, setCloudLastSyncedAt] = useState<string | null>(null);
  const [cloudBannerMsg, setCloudBannerMsg] = useState<string | null>(null);
  const [pendingCloudBackup, setPendingCloudBackup] = useState<{
    backupId: string;
    recordCount: number;
  } | null>(null);
  const [pendingBrowserMirror, setPendingBrowserMirror] = useState<BrowserRecoveryMirror | null>(null);
  const [cloudActionBusy, setCloudActionBusy] = useState(false);
  const reconcileInFlightRef = useRef(false);
  const debouncedCloudPushRef = useRef<number | null>(null);

  const loadAll = useCallback(
    async (overrideYearId?: number | null) => {
      try {
        const yrsRes = await apiFetch<{
          academicYears: AcademicYear[];
          currentYear: AcademicYear;
        }>('/api/admin/academic-years');
        setAcademicYears(yrsRes.academicYears);
        const effectiveYearId =
          overrideYearId !== undefined
            ? overrideYearId
            : selectedYearId ?? yrsRes.currentYear?.id ?? yrsRes.academicYears[0]?.id ?? null;
        if (effectiveYearId && effectiveYearId !== selectedYearId) {
          setSelectedYearId(effectiveYearId);
        }

        const yearQs = effectiveYearId ? `?yearId=${effectiveYearId}` : '';
        const [ov, st, str, ann] = await Promise.all([
          apiFetch<{ stats: any; alerts: any[]; auditLogs: AuditLog[] }>(
            `/api/admin/overview${yearQs}`
          ),
          apiFetch<{ students: Student[] }>(`/api/admin/students${yearQs}`),
          apiFetch<{
            classes: SchoolClass[];
            sections: Section[];
            subjects: Subject[];
            exams: Exam[];
          }>(`/api/admin/structure${yearQs}`),
          apiFetch<{ announcements: Announcement[] }>('/api/admin/announcements'),
        ]);
        setStats(ov.stats);
        setAlerts(ov.alerts);
        setAuditLogs(ov.auditLogs);
        setStudents(st.students);
        setClasses(str.classes);
        setSections(str.sections);
        setSubjects(str.subjects);
        setExams(str.exams);
        setAnnouncements(ann.announcements);
        if (isManager) {
          listAccountChangeRequests()
            .then((reqs) => {
              setPendingAccountRequestsCount(reqs.filter((r) => r.status === 'pending').length);
            })
            .catch(() => {});
        }
      } catch {
        // handled per route
      }
    },
    [selectedYearId, isManager]
  );

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const handleIncomingAdminSyncEvent = useCallback(
    (event: SyncEvent) => {
      const isRecentSelfMutation =
        event.actorUsername === admin.username &&
        Date.now() - lastLocalMutationAtRef.current < 1800;

      void loadAll();
      onPublicDataChanged();
      if (!isRecentSelfMutation) {
        setSyncVersion((v) => v + 1);
        setIncomingSyncBanner(event);
      }
    },
    [admin.username, loadAll, onPublicDataChanged]
  );

  const { syncing: liveSyncing, syncNow: syncLiveNow } = useRealtimeSync({
    isAdmin: true,
    yearId: selectedYearId,
    onEvent: handleIncomingAdminSyncEvent,
    onSettingsSync: (nextSettings) => {
      onSettingsUpdated(nextSettings);
      onPublicDataChanged();
    },
  });

  useEffect(() => {
    const unsubQueue = subscribeOfflineQueue((count) => {
      setOfflineQueueCount(count);
    });
    registerOfflineAutoSync((synced) => {
      if (synced > 0) {
        loadAll();
        onPublicDataChanged();
      }
    });
    return () => {
      unsubQueue();
    };
  }, [loadAll, onPublicDataChanged]);

  const saveLocalMirrorSnapshot = useCallback(async (allowDetectReset: boolean) => {
    try {
      const mirrorRes = await apiFetch<{
        payloadBase64: string;
        checksum: string;
        recordCount: number;
        studentCount: number;
        gradeCount: number;
        isFreshBaseline: boolean;
        updatedAt: string;
      }>('/api/admin/cloud-sync/export-mirror');

      const existingMirror = await loadBrowserRecoveryMirror();
      if (
        allowDetectReset &&
        mirrorRes.isFreshBaseline &&
        existingMirror &&
        (!existingMirror.isFreshBaseline ||
          existingMirror.studentCount > mirrorRes.studentCount + 1 ||
          existingMirror.recordCount > mirrorRes.recordCount + 5)
      ) {
        setPendingBrowserMirror(existingMirror);
        setCloudState('browser_restore_available');
        return;
      }

      await saveBrowserRecoveryMirror(mirrorRes);
      setPendingBrowserMirror(null);
    } catch {
      // non-fatal mirror save
    }
  }, []);

  const runCloudReconcile = useCallback(
    async (opts?: { allowAutoRestore?: boolean; pushIfChanged?: boolean }) => {
      if (reconcileInFlightRef.current) return;
      reconcileInFlightRef.current = true;
      try {
        const res = await apiFetch<{
          status: 'auto_restored' | 'cloud_newer_available' | 'pushed' | 'in_sync' | 'no_auth';
          isFreshBaseline: boolean;
          localRecordCount: number;
          cloudMeta: { latestBackupId: string; recordCount: number } | null;
          restoredRecordCount?: number;
          lastSyncedAt: string | null;
        }>('/api/admin/cloud-sync/reconcile', {
          method: 'POST',
          body: JSON.stringify({
            autoRestoreIfFresh: opts?.allowAutoRestore !== false,
            pushIfChanged: opts?.pushIfChanged !== false,
          }),
        });

        if (res.lastSyncedAt) {
          setCloudLastSyncedAt(res.lastSyncedAt);
        }

        if (res.status === 'auto_restored') {
          setCloudState('auto_restored');
          setCloudBannerMsg(
            `تمت استعادة كافة بيانات المدرسة تلقائياً من سحابة Firestore (${res.restoredRecordCount ?? 0} سجل) بعد تحديث أو إعادة تشغيل الخادم.`
          );
          setPendingCloudBackup(null);
          setPendingBrowserMirror(null);
          await loadAll();
          setSyncVersion((v) => v + 1);
          onPublicDataChanged();
          await saveLocalMirrorSnapshot(false);
          return;
        }

        if (res.status === 'cloud_newer_available' && res.cloudMeta) {
          setCloudState('cloud_restore_available');
          setPendingCloudBackup({
            backupId: res.cloudMeta.latestBackupId,
            recordCount: res.cloudMeta.recordCount,
          });
          return;
        }

        if (res.status === 'pushed' || res.status === 'in_sync') {
          setCloudState('cloud_synced');
          setPendingCloudBackup(null);
          await saveLocalMirrorSnapshot(false);
          return;
        }

        // No Google OAuth gate token — verify direct Cloud Firestore database connection
        const fsHealth = await testFirestoreConnection();
        if (fsHealth.ok) {
          setCloudState('cloud_synced');
          setCloudLastSyncedAt(new Date().toISOString());
          setPendingCloudBackup(null);
          await saveLocalMirrorSnapshot(false);
          return;
        }

        setCloudState('browser_only');
        await saveLocalMirrorSnapshot(opts?.allowAutoRestore !== false);
      } catch {
        // Keep current dashboard working if cloud check has a transient failure
        await saveLocalMirrorSnapshot(false);
      } finally {
        reconcileInFlightRef.current = false;
      }
    },
    [loadAll, onPublicDataChanged, saveLocalMirrorSnapshot]
  );

  useEffect(() => {
    void runCloudReconcile({ allowAutoRestore: true, pushIfChanged: true });
    const unsubFb = subscribeFirebaseIdToken((token) => {
      if (token) {
        void runCloudReconcile({ allowAutoRestore: true, pushIfChanged: true });
      }
    });
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        const fbToken = getFirebaseIdToken();
        const sessToken = getAdminSessionToken();
        if (fbToken && sessToken) {
          void fetch('/api/admin/cloud-sync/push', {
            method: 'POST',
            keepalive: true,
            credentials: 'same-origin',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${sessToken}`,
              'X-Firebase-Id-Token': fbToken,
            },
            body: JSON.stringify({ force: false }),
          }).catch(() => {});
        }
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      unsubFb();
      document.removeEventListener('visibilitychange', onVisibilityChange);
      if (debouncedCloudPushRef.current) {
        window.clearTimeout(debouncedCloudPushRef.current);
      }
    };
  }, [runCloudReconcile]);

  // Active-session scheduled Google Drive sync when browser Drive token is authorized
  useEffect(() => {
    if (!isManager) return;
    const timer = window.setInterval(async () => {
      const driveToken = getGoogleDriveToken();
      if (!driveToken) return;
      try {
        const status = await apiFetch<{
          policy: { enabled: boolean; destinations: string[]; nextScheduledBackupAt: string | null };
        }>('/api/admin/data-protection/status');
        if (
          status.policy.enabled &&
          status.policy.destinations.includes('google_drive') &&
          status.policy.nextScheduledBackupAt &&
          Date.now() >= Date.parse(status.policy.nextScheduledBackupAt)
        ) {
          await apiFetch('/api/admin/drive-backup/upload', {
            method: 'POST',
            headers: { 'X-Google-Access-Token': driveToken },
            body: JSON.stringify({}),
          });
        }
      } catch {
        // non-blocking background session check
      }
    }, 5 * 60 * 1000);
    return () => window.clearInterval(timer);
  }, [isManager]);

  const handleManualQueueSync = async () => {
    setSyncingQueue(true);
    try {
      const res = await flushOfflineQueue();
      if (res.synced > 0) {
        await loadAll();
        onPublicDataChanged();
      }
    } finally {
      setSyncingQueue(false);
    }
  };

  const handleManualFullSync = async () => {
    await Promise.all([syncLiveNow(), loadAll()]);
    await runCloudReconcile({ allowAutoRestore: false, pushIfChanged: true });
    setSyncVersion((v) => v + 1);
    onPublicDataChanged();
  };

  const handleDataChanged = async () => {
    lastLocalMutationAtRef.current = Date.now();
    await loadAll();
    onPublicDataChanged();
    if (debouncedCloudPushRef.current) {
      window.clearTimeout(debouncedCloudPushRef.current);
    }
    debouncedCloudPushRef.current = window.setTimeout(() => {
      void runCloudReconcile({ allowAutoRestore: false, pushIfChanged: true });
    }, 5000);
  };

  const handleEnableCloudGoogleSync = async () => {
    setCloudActionBusy(true);
    try {
      await googleAdminGateSignIn();
      await runCloudReconcile({ allowAutoRestore: true, pushIfChanged: true });
      setCloudBannerMsg('تم تفعيل الربط الداخلي مع Google وحفظ البيانات سحابياً تلقائياً.');
    } catch {
      setCloudBannerMsg('تعذر إتمام الربط مع Google حالياً — الحفظ المحلي التلقائي لا يزال يعمل لحماية البيانات.');
    } finally {
      setCloudActionBusy(false);
    }
  };

  const handleRestoreFromCloudBanner = async () => {
    if (!pendingCloudBackup) return;
    setCloudActionBusy(true);
    try {
      const res = await apiFetch<{ restoredRecordCount: number }>(
        '/api/admin/cloud-sync/restore-firestore',
        {
          method: 'POST',
          body: JSON.stringify({
            backupId: pendingCloudBackup.backupId,
            confirmed: true,
          }),
        }
      );
      setPendingCloudBackup(null);
      setCloudState('auto_restored');
      setCloudBannerMsg(
        `تمت استعادة بيانات المدرسة من سحابة Firestore بنجاح (${res.restoredRecordCount} سجل).`
      );
      await loadAll();
      setSyncVersion((v) => v + 1);
      onPublicDataChanged();
      await saveLocalMirrorSnapshot(false);
    } finally {
      setCloudActionBusy(false);
    }
  };

  const handleRestoreFromBrowserMirror = async () => {
    if (!pendingBrowserMirror) return;
    setCloudActionBusy(true);
    try {
      const res = await apiFetch<{ restoredRecordCount: number }>(
        '/api/admin/cloud-sync/restore-mirror',
        {
          method: 'POST',
          body: JSON.stringify({
            payloadBase64: pendingBrowserMirror.payloadBase64,
            expectedChecksum: pendingBrowserMirror.checksum,
            confirmed: true,
          }),
        }
      );
      setPendingBrowserMirror(null);
      setCloudState('browser_only');
      setCloudBannerMsg(
        `تمت استعادة البيانات المحفوظة من ذاكرة المتصفح (${res.restoredRecordCount} سجل) بنجاح.`
      );
      await loadAll();
      setSyncVersion((v) => v + 1);
      onPublicDataChanged();
      await runCloudReconcile({ allowAutoRestore: false, pushIfChanged: true });
    } finally {
      setCloudActionBusy(false);
    }
  };

  const selectedYearObj =
    academicYears.find((y) => y.id === selectedYearId) ??
    academicYears.find((y) => y.isCurrent) ??
    academicYears[0] ??
    null;

  const navItems: Array<{
    key: TabKey;
    label: string;
    icon: typeof LayoutDashboard;
    accentClass: string;
    badge?: number;
  }> = isTeacher
    ? [
        {
          key: 'grades',
          label: 'رفع الدرجات (يدوي وجماعي)',
          icon: ClipboardCheck,
          accentClass: 'bg-sky-400/15 text-sky-300',
        },
        {
          key: 'notifications',
          label: 'التبليغات لقنواتي',
          icon: Bell,
          accentClass: 'bg-amber-400/15 text-[#C59B27]',
        },
        {
          key: 'overview',
          label: 'نظرة عامة لموادي',
          icon: LayoutDashboard,
          accentClass: 'bg-indigo-400/15 text-indigo-300',
        },
        {
          key: 'settings',
          label: 'تغيير كلمة المرور',
          icon: Settings,
          accentClass: 'bg-emerald-400/15 text-emerald-300',
        },
      ]
    : [
        {
          key: 'overview',
          label: 'نظرة عامة والنشاط',
          icon: LayoutDashboard,
          accentClass: 'bg-amber-400/15 text-[#C59B27]',
        },
        {
          key: 'students',
          label: 'الطلبة والغياب والإنذارات',
          icon: Users,
          accentClass: 'bg-indigo-400/15 text-indigo-300',
        },
        {
          key: 'grades',
          label: 'الدرجات والإعفاء والاستيراد',
          icon: ClipboardCheck,
          accentClass: 'bg-sky-400/15 text-sky-300',
        },
        {
          key: 'control',
          label: 'قسم الكونترول والباركود',
          icon: QrCode,
          accentClass: 'bg-amber-400/20 text-[#E6BC4C]',
        },
        {
          key: 'group_results',
          label: 'قوائم النتائج والبطاقات',
          icon: FileText,
          accentClass: 'bg-emerald-400/15 text-emerald-300',
        },
        {
          key: 'account_requests',
          label: 'طلبات تغيير الحسابات',
          icon: UserCheck,
          accentClass: 'bg-rose-400/15 text-rose-300',
          badge: pendingAccountRequestsCount,
        },
        {
          key: 'notifications',
          label: 'تبليغات القنوات والصفوف',
          icon: Bell,
          accentClass: 'bg-amber-400/15 text-amber-300',
        },
        {
          key: 'structure',
          label: 'الهيكل الدراسي والكادر',
          icon: BookOpen,
          accentClass: 'bg-violet-400/15 text-violet-300',
        },
        {
          key: 'settings',
          label: 'الإعلانات والإعدادات',
          icon: Settings,
          accentClass: 'bg-teal-400/15 text-teal-300',
        },
      ];

  const activeLabel = navItems.find((n) => n.key === activeTab)?.label ?? 'لوحة التحكم';
  const roleLabel = isOwner
    ? 'المدير الأساسي (إدارة كاملة)'
    : isTeacher
      ? 'الأستاذ (مدرس مادة)'
      : 'معاون المدير (إدارة كاملة)';

  const navigateWithTarget = (target: string) => {
    if (target === 'attendance') {
      if (isTeacher) return;
      setActiveTab('students');
      setStudentsSubTab('attendance');
      return;
    }
    if (target === 'structure:teachers' || target === 'teachers') {
      if (isTeacher) return;
      setActiveTab('structure');
      setStructureSubTab('teachers');
      return;
    }
    if (target === 'announcements') {
      if (isTeacher) return;
      setActiveTab('settings');
      setSettingsSubTab('announcements');
      return;
    }
    if (target === 'account_requests' && isManager) {
      setActiveTab('account_requests');
      return;
    }
    if (target === 'notifications') {
      setActiveTab('notifications');
      return;
    }
    if (
      target === 'students' ||
      target === 'structure' ||
      target === 'settings' ||
      target === 'grades' ||
      target === 'control' ||
      target === 'group_results' ||
      target === 'overview'
    ) {
      setActiveTab(target);
    }
  };

  return (
    <div className="min-h-[calc(100vh-4rem)] bg-[#F8FAFC] flex flex-col lg:flex-row print:block print:bg-white print:min-h-0">
      {/* Desktop Sidebar */}
      <aside className="no-print w-full lg:w-[275px] bg-[#0B1F3A] text-slate-200 shrink-0 flex flex-col justify-between border-b lg:border-b-0 lg:border-l border-slate-800">
        <div className="p-4 space-y-5">
          <div className="pb-4 border-b border-white/10 space-y-1">
            <p className="text-xs font-bold text-[#C59B27]">{roleLabel}</p>
            <p className="font-display text-sm font-bold text-white truncate">{admin.fullName}</p>
            <p dir="ltr" className="font-mono text-xs text-slate-400 truncate text-right">
              {admin.username}
            </p>
          </div>

          <nav
            aria-label="أقسام لوحة التحكم"
            className="flex lg:flex-col gap-1.5 overflow-x-auto lg:overflow-visible pb-2 lg:pb-0"
          >
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => setActiveTab(item.key)}
                  className={`group min-h-[44px] flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-xs sm:text-sm font-semibold whitespace-nowrap lg:whitespace-normal lg:w-full shrink-0 leading-snug transition-all duration-200 cursor-pointer text-right ${
                    isActive
                      ? 'bg-[#1E4E8C] text-white shadow-sm ring-1 ring-white/15'
                      : 'text-slate-300 hover:bg-white/8 hover:text-white'
                  }`}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <span
                      className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 transition-transform duration-200 group-hover:scale-110 group-hover:-rotate-3 ${
                        isActive ? 'bg-[#C59B27] text-[#0B1F3A] shadow-xs' : item.accentClass
                      }`}
                    >
                      <Icon className="w-4 h-4" />
                    </span>
                    <span className="truncate">{item.label}</span>
                  </span>
                  {item.badge && item.badge > 0 ? (
                    <span className="px-2 py-0.5 rounded-full bg-rose-500 text-white text-[10px] font-extrabold tabular-nums shrink-0">
                      {item.badge}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </nav>
        </div>

        <div className="hidden lg:block p-4 border-t border-white/10 space-y-2">
          <button
            type="button"
            onClick={onViewPublic}
            className="min-h-[44px] w-full px-3.5 py-2 text-xs font-bold text-slate-200 bg-white/5 hover:bg-white/10 rounded-lg text-center cursor-pointer"
          >
            معاينة البوابة العامة
          </button>
          <button
            type="button"
            onClick={onLogout}
            className="min-h-[44px] w-full flex items-center justify-center gap-2 px-3.5 py-2 text-xs font-bold text-red-200 bg-red-950/40 hover:bg-red-900/50 rounded-lg cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
            <span>تسجيل الخروج الآمن</span>
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Contextual Header */}
        <div className="no-print bg-white border-b border-slate-200 px-5 sm:px-8 py-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-xs text-slate-500">
              {settings.schoolName} / {isTeacher ? 'بوابة المدرس' : 'لوحة الإدارة'}
              {selectedYearObj ? ` · العام الدراسي ${selectedYearObj.name}` : ''}
            </p>
            <h1 className="font-display text-xl font-extrabold text-[#0B1F3A]">{activeLabel}</h1>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {academicYears.length > 0 && (
              <div className="flex items-center gap-2 bg-slate-50 border border-slate-200 rounded-lg px-3 py-1.5">
                <Calendar className="w-4 h-4 text-[#C59B27] shrink-0" />
                <label
                  htmlFor="admin-year-switch"
                  className="text-xs font-bold text-slate-600 whitespace-nowrap"
                >
                  العام الدراسي النشط:
                </label>
                <div className="relative">
                  <select
                    id="admin-year-switch"
                    aria-label="العام الدراسي النشط"
                    value={selectedYearId ? String(selectedYearId) : ''}
                    onChange={(e) => {
                      const nextId = Number(e.target.value);
                      if (nextId) {
                        setSelectedYearId(nextId);
                      }
                    }}
                    className="appearance-none pr-2 pl-6 py-1 text-xs font-extrabold text-[#0B1F3A] bg-white border border-slate-300 rounded-md cursor-pointer"
                  >
                    {academicYears.map((y) => (
                      <option key={y.id} value={y.id}>
                        {y.name} {y.isCurrent ? '(الحالي)' : ''}
                      </option>
                    ))}
                  </select>
                  <ChevronDown
                    aria-hidden="true"
                    className="w-3.5 h-3.5 text-slate-500 pointer-events-none absolute left-1.5 top-1/2 -translate-y-1/2"
                  />
                </div>
              </div>
            )}

            {cloudState === 'cloud_synced' || cloudState === 'auto_restored' ? (
              <button
                type="button"
                onClick={handleManualFullSync}
                title={
                  cloudLastSyncedAt
                    ? `المزامنة والحفظ السحابي الداخلي مفعّل (${cloudLastSyncedAt.slice(0, 19).replace('T', ' ')})`
                    : 'الحفظ السحابي الداخلي التلقائي مفعّل'
                }
                className="group min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-900 text-xs font-bold rounded-lg transition-colors cursor-pointer"
              >
                <Cloud className="w-3.5 h-3.5 text-emerald-700 shrink-0 transition-transform duration-200 group-hover:scale-110" />
                <span>الربط السحابي الداخلي: متصل</span>
              </button>
            ) : (
              <button
                type="button"
                disabled={cloudActionBusy}
                onClick={handleEnableCloudGoogleSync}
                className="group min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 bg-slate-100 hover:bg-slate-200 border border-slate-300 text-[#0B1F3A] text-xs font-bold rounded-lg transition-colors cursor-pointer disabled:opacity-60"
              >
                <CloudOff className="w-3.5 h-3.5 text-[#1E4E8C] shrink-0 transition-transform duration-200 group-hover:scale-110" />
                <span>{cloudActionBusy ? 'جاري الربط...' : 'حفظ محلي · ربط Google الداخلي'}</span>
              </button>
            )}

            <button
              type="button"
              disabled={liveSyncing}
              onClick={handleManualFullSync}
              className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 bg-slate-100 hover:bg-slate-200 border border-slate-300 text-[#0B1F3A] text-xs font-bold rounded-lg transition-colors cursor-pointer disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 text-[#1E4E8C] ${liveSyncing ? 'animate-spin' : ''}`} />
              <span>{liveSyncing ? 'جاري المزامنة...' : 'مزامنة الآن'}</span>
            </button>

            <div className="flex items-center gap-2 lg:hidden">
              <ActionMenu
                label="القائمة"
                icon={LayoutDashboard}
                variant="navy"
                size="sm"
                items={[
                  ...navItems.map((item) => ({
                    id: `nav-${item.key}`,
                    label: item.label,
                    icon: item.icon,
                    tone: activeTab === item.key ? ('primary' as const) : ('default' as const),
                    onClick: () => setActiveTab(item.key),
                  })),
                  {
                    id: 'view-public',
                    label: 'معاينة البوابة العامة',
                    dividerBefore: true,
                    onClick: onViewPublic,
                  },
                  {
                    id: 'logout',
                    label: 'تسجيل الخروج الآمن',
                    icon: LogOut,
                    tone: 'danger',
                    onClick: onLogout,
                  },
                ]}
              />
            </div>
          </div>
        </div>

        {/* Automatic Cloud Persistence / Recovery Banners */}
        {cloudBannerMsg && (
          <div
            role="status"
            className="no-print mx-4 sm:mx-6 lg:mx-8 mt-4 p-3.5 rounded-xl bg-emerald-50 border border-emerald-300 flex flex-wrap items-center justify-between gap-3 text-xs sm:text-sm text-emerald-950"
          >
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0" />
              <span className="font-bold">{cloudBannerMsg}</span>
            </div>
            <button
              type="button"
              onClick={() => setCloudBannerMsg(null)}
              aria-label="إغلاق إشعار الاستعادة"
              className="p-1 text-emerald-700 hover:text-emerald-950 rounded cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {pendingCloudBackup && (
          <div
            role="alert"
            className="no-print mx-4 sm:mx-6 lg:mx-8 mt-4 p-4 rounded-xl bg-amber-50 border border-amber-300 flex flex-wrap items-center justify-between gap-3 text-xs sm:text-sm text-amber-950"
          >
            <div className="flex items-center gap-2.5">
              <Cloud className="w-4 h-4 text-amber-800 shrink-0" />
              <span>
                <strong>تتوفر نسخة سحابية أحدث في Firestore:</strong> تحتوي على{' '}
                <strong className="tabular-nums">{pendingCloudBackup.recordCount}</strong> سجل محفوظ.
              </span>
            </div>
            {isManager && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={cloudActionBusy}
                  onClick={handleRestoreFromCloudBanner}
                  className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white text-xs font-bold rounded-lg cursor-pointer disabled:opacity-50"
                >
                  <RotateCcw className="w-3.5 h-3.5 text-[#C59B27]" />
                  <span>{cloudActionBusy ? 'جاري الاستعادة...' : 'استعادة نسخة السحابة الآن'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPendingCloudBackup(null)}
                  className="px-2.5 py-1.5 text-xs font-bold text-slate-600 hover:text-[#0B1F3A] cursor-pointer"
                >
                  تجاهل
                </button>
              </div>
            )}
          </div>
        )}

        {pendingBrowserMirror && !pendingCloudBackup && (
          <div
            role="alert"
            className="no-print mx-4 sm:mx-6 lg:mx-8 mt-4 p-4 rounded-xl bg-amber-50 border-2 border-amber-400 flex flex-wrap items-center justify-between gap-3 text-xs sm:text-sm text-amber-950"
          >
            <div className="space-y-1">
              <p className="font-extrabold">
                تمت إعادة ضبط خادم التشغيل بعد تحديث التطبيق — ولكن بياناتك محفوظة في متصفحك!
              </p>
              <p className="text-xs">
                تتوفر نسخة احتياطية محلية محفوظة تلقائياً في المتصفح بتاريخ{' '}
                <span dir="ltr" className="font-mono font-bold">
                  {pendingBrowserMirror.updatedAt.slice(0, 16).replace('T', ' ')}
                </span>{' '}
                وتشمل <strong className="tabular-nums">{pendingBrowserMirror.studentCount}</strong> طالب و
                <strong className="tabular-nums"> {pendingBrowserMirror.gradeCount}</strong> درجة (
                {pendingBrowserMirror.recordCount} سجل).
              </p>
            </div>
            {isManager && (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={cloudActionBusy}
                  onClick={handleRestoreFromBrowserMirror}
                  className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white text-xs font-bold rounded-lg cursor-pointer disabled:opacity-50"
                >
                  <RotateCcw className="w-3.5 h-3.5 text-[#C59B27]" />
                  <span>{cloudActionBusy ? 'جاري الاستعادة...' : 'استعادة بياناتي الآن'}</span>
                </button>
                <button
                  type="button"
                  disabled={cloudActionBusy}
                  onClick={handleEnableCloudGoogleSync}
                  className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 bg-white hover:bg-slate-100 border border-slate-300 text-[#0B1F3A] text-xs font-bold rounded-lg cursor-pointer"
                >
                  <Cloud className="w-3.5 h-3.5 text-[#1E4E8C]" />
                  <span>ربط Google للحفظ السحابي التلقائي</span>
                </button>
              </div>
            )}
          </div>
        )}

        {/* Real-Time Multi-User Sync Notification Banner */}
        {incomingSyncBanner && (
          <div
            role="status"
            className="no-print mx-4 sm:mx-6 lg:mx-8 mt-4 p-3.5 rounded-xl bg-blue-50 border border-blue-200 flex flex-wrap items-center justify-between gap-3 text-xs sm:text-sm text-[#0B1F3A]"
          >
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-[#1E4E8C] shrink-0" />
              <span>
                <strong>تحديث متزامن ({formatSyncCategoryArabic(incomingSyncBanner.category)}):</strong>{' '}
                {incomingSyncBanner.summary} — بواسطة{' '}
                <strong>
                  {incomingSyncBanner.actorName || incomingSyncBanner.actorUsername} (
                  {formatSyncActorRoleArabic(incomingSyncBanner.actorRole)})
                </strong>
              </span>
            </div>
            <button
              type="button"
              onClick={() => setIncomingSyncBanner(null)}
              aria-label="إغلاق إشعار المزامنة"
              className="p-1 text-slate-500 hover:text-[#0B1F3A] rounded cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Offline Sync Queue Banner */}
        {offlineQueueCount > 0 && (
          <div className="no-print mx-4 sm:mx-6 lg:mx-8 mt-4 p-3.5 rounded-xl bg-amber-50 border border-amber-300 flex flex-wrap items-center justify-between gap-3 text-xs sm:text-sm text-amber-950">
            <div className="flex items-center gap-2">
              <WifiOff className="w-4 h-4 text-amber-800 shrink-0" />
              <span>
                يوجد <strong className="tabular-nums">{offlineQueueCount}</strong> عملية محفوظة محلياً
                دون إنترنت وبانتظار المزامنة مع الخادم.
              </span>
            </div>
            <button
              type="button"
              disabled={syncingQueue}
              onClick={handleManualQueueSync}
              className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white text-xs font-bold rounded-lg cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncingQueue ? 'animate-spin' : ''}`} />
              <span>{syncingQueue ? 'جاري المزامنة...' : 'مزامنة الآن'}</span>
            </button>
          </div>
        )}

        <div className="p-4 sm:p-6 lg:p-8 flex-1 print:p-0">
          {activeTab === 'overview' && (
            <OverviewTab
              admin={admin}
              stats={stats}
              alerts={alerts}
              auditLogs={auditLogs}
              onRefresh={loadAll}
              onNavigate={navigateWithTarget}
            />
          )}

          {activeTab === 'students' && !isTeacher && (
            <div className="space-y-5">
              <div className="no-print bg-white border border-slate-200 rounded-xl p-2 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setStudentsSubTab('students')}
                  className={`group min-h-[42px] inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs sm:text-sm font-bold cursor-pointer transition-all ${
                    studentsSubTab === 'students'
                      ? 'bg-[#0B1F3A] text-white shadow-xs'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-[#0B1F3A]'
                  }`}
                >
                  <Users
                    className={`w-4 h-4 transition-transform duration-200 group-hover:scale-110 ${
                      studentsSubTab === 'students' ? 'text-[#C59B27]' : 'text-[#1E4E8C]'
                    }`}
                  />
                  <span>سجل الطلبة (إضافة واستيراد وتصدير)</span>
                </button>
                <button
                  type="button"
                  onClick={() => setStudentsSubTab('attendance')}
                  className={`group min-h-[42px] inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs sm:text-sm font-bold cursor-pointer transition-all ${
                    studentsSubTab === 'attendance'
                      ? 'bg-[#0B1F3A] text-white shadow-xs'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-[#0B1F3A]'
                  }`}
                >
                  <CalendarX2
                    className={`w-4 h-4 transition-transform duration-200 group-hover:scale-110 ${
                      studentsSubTab === 'attendance' ? 'text-[#C59B27]' : 'text-amber-700'
                    }`}
                  />
                  <span>الغياب والإنذارات (6 دروس)</span>
                </button>
              </div>

              {studentsSubTab === 'students' ? (
                <StudentsTab
                  students={students}
                  classes={classes}
                  sections={sections}
                  exams={exams}
                  selectedYearId={selectedYearId}
                  canManage={isManager || admin.permissions.manageStudents}
                  onChanged={handleDataChanged}
                />
              ) : (
                <AttendanceTab
                  classes={classes}
                  sections={sections}
                  selectedYearId={selectedYearId}
                  selectedYear={selectedYearObj}
                  settings={settings}
                  canEdit={isManager || admin.permissions.manageStudents}
                  canPublish={isManager || admin.permissions.publishGrades}
                  canConfigure={
                    isManager || admin.permissions.manageSettings || admin.permissions.manageStudents
                  }
                  syncVersion={syncVersion}
                  onChanged={handleDataChanged}
                />
              )}
            </div>
          )}

          {activeTab === 'grades' && (
            <GradesTab
              admin={admin}
              classes={classes}
              sections={sections}
              subjects={subjects}
              exams={exams}
              selectedYearId={selectedYearId}
              selectedYear={selectedYearObj}
              canEdit={isManager || isTeacher || admin.permissions.manageGrades}
              canPublish={isManager || admin.permissions.publishGrades}
              syncVersion={syncVersion}
              onChanged={handleDataChanged}
            />
          )}

          {activeTab === 'control' && !isTeacher && (
            <ControlTab
              classes={classes}
              sections={sections}
              subjects={subjects}
              exams={exams}
              selectedYearId={selectedYearId}
              canPublish={isManager || admin.permissions.publishGrades}
              onChanged={handleDataChanged}
            />
          )}

          {activeTab === 'group_results' && !isTeacher && (
            <GroupResultsTab
              classes={classes}
              sections={sections}
              subjects={subjects}
              exams={exams}
              selectedYearId={selectedYearId}
            />
          )}

          {activeTab === 'account_requests' && isManager && (
            <AccountRequestsTab
              currentAdmin={admin}
              onPendingCountChanged={setPendingAccountRequestsCount}
            />
          )}

          {activeTab === 'notifications' && (
            <TeacherNotificationsTab
              admin={admin}
              classes={classes}
              sections={sections}
              subjects={subjects}
              selectedYearId={selectedYearId}
            />
          )}

          {activeTab === 'structure' && !isTeacher && (
            <div className="space-y-5">
              {isManager && (
                <div className="no-print bg-white border border-slate-200 rounded-xl p-2 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setStructureSubTab('structure')}
                    className={`group min-h-[42px] inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs sm:text-sm font-bold cursor-pointer transition-all ${
                      structureSubTab === 'structure'
                        ? 'bg-[#0B1F3A] text-white shadow-xs'
                        : 'text-slate-600 hover:bg-slate-100 hover:text-[#0B1F3A]'
                    }`}
                  >
                    <BookOpen
                      className={`w-4 h-4 transition-transform duration-200 group-hover:scale-110 ${
                        structureSubTab === 'structure' ? 'text-[#C59B27]' : 'text-[#1E4E8C]'
                      }`}
                    />
                    <span>الصفوف والشعب والمواد والامتحانات</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setStructureSubTab('teachers')}
                    className={`group min-h-[42px] inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs sm:text-sm font-bold cursor-pointer transition-all ${
                      structureSubTab === 'teachers'
                        ? 'bg-[#0B1F3A] text-white shadow-xs'
                        : 'text-slate-600 hover:bg-slate-100 hover:text-[#0B1F3A]'
                    }`}
                  >
                    <GraduationCap
                      className={`w-4 h-4 transition-transform duration-200 group-hover:scale-110 ${
                        structureSubTab === 'teachers' ? 'text-[#C59B27]' : 'text-indigo-700'
                      }`}
                    />
                    <span>المدرسون والمعاونون والصلاحيات</span>
                  </button>
                </div>
              )}

              {isManager && structureSubTab === 'teachers' ? (
                <TeachersAndUsersTab
                  currentAdmin={admin}
                  classes={classes}
                  sections={sections}
                  subjects={subjects}
                  selectedYearId={selectedYearId}
                />
              ) : (
                <StructureTab
                  classes={classes}
                  sections={sections}
                  subjects={subjects}
                  exams={exams}
                  academicYears={academicYears}
                  selectedYearId={selectedYearId}
                  onSelectYear={(nextId) => {
                    setSelectedYearId(nextId);
                  }}
                  canManage={isManager || admin.permissions.manageStructure}
                  onChanged={handleDataChanged}
                />
              )}
            </div>
          )}

          {activeTab === 'settings' && (
            <div className="space-y-5">
              {!isTeacher && (
                <div className="no-print bg-white border border-slate-200 rounded-xl p-2 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setSettingsSubTab('settings')}
                    className={`group min-h-[42px] inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs sm:text-sm font-bold cursor-pointer transition-all ${
                      settingsSubTab === 'settings'
                        ? 'bg-[#0B1F3A] text-white shadow-xs'
                        : 'text-slate-600 hover:bg-slate-100 hover:text-[#0B1F3A]'
                    }`}
                  >
                    <Settings
                      className={`w-4 h-4 transition-transform duration-200 group-hover:rotate-45 ${
                        settingsSubTab === 'settings' ? 'text-[#C59B27]' : 'text-[#1E4E8C]'
                      }`}
                    />
                    <span>إعدادات المدرسة والحساب والنسخ الفوري</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setSettingsSubTab('announcements')}
                    className={`group min-h-[42px] inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs sm:text-sm font-bold cursor-pointer transition-all ${
                      settingsSubTab === 'announcements'
                        ? 'bg-[#0B1F3A] text-white shadow-xs'
                        : 'text-slate-600 hover:bg-slate-100 hover:text-[#0B1F3A]'
                    }`}
                  >
                    <Megaphone
                      className={`w-4 h-4 transition-transform duration-200 group-hover:scale-110 group-hover:-rotate-6 ${
                        settingsSubTab === 'announcements' ? 'text-[#C59B27]' : 'text-amber-700'
                      }`}
                    />
                    <span>الإعلانات والروابط والاعتراضات</span>
                  </button>
                </div>
              )}

              {!isTeacher && settingsSubTab === 'announcements' ? (
                <AnnouncementsTab
                  announcements={announcements}
                  classes={classes}
                  sections={sections}
                  subjects={subjects}
                  exams={exams}
                  selectedYearId={selectedYearId}
                  canManage={isManager || admin.permissions.manageAnnouncements}
                  canPublish={isManager || admin.permissions.publishGrades}
                  onChanged={handleDataChanged}
                />
              ) : (
                <SettingsAndUsersTab
                  currentAdmin={admin}
                  settings={settings}
                  onAdminUpdated={onAdminUpdated}
                  onSettingsUpdated={(next) => {
                    onSettingsUpdated(next);
                    onPublicDataChanged();
                  }}
                  onFullDataRestored={() => {
                    handleDataChanged();
                    void loadAll();
                  }}
                />
              )}
            </div>
          )}
        </div>
      </div>

      <FloatingUndoButton />
    </div>
  );
}

export function AdminDashboard(props: AdminDashboardProps) {
  return (
    <UndoProvider>
      <AdminDashboardInner {...props} />
    </UndoProvider>
  );
}
