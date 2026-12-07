import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowRight,
  Bell,
  BookOpen,
  Building2,
  Calendar,
  CalendarCheck2,
  CalendarRange,
  CalendarX2,
  CheckCircle2,
  ChevronDown,
  Cloud,
  CloudOff,
  GraduationCap,
  Home,
  LogOut,
  MessageSquare,
  RefreshCw,
  RotateCcw,
  Settings,
  ShieldCheck,
  UserCog,
  Users,
  WifiOff,
  X,
} from 'lucide-react';
import {
  ADMINISTRATION_SUBSECTION_META,
  canAccessAdminSubsection,
  canAccessMainSection,
  getDefaultAdminSubsection,
  getDefaultMainSection,
  getVisibleAdminSubsections,
  getVisibleMainSections,
  MAIN_SECTION_META,
  resolveAdminNavigationTarget,
  type AdministrationSubSectionKey,
  type MainAdminSectionKey,
} from '../lib/adminNavigation.ts';
import {
  apiFetch,
  getAdminSessionToken,
  getFirebaseIdToken,
  subscribeFirebaseIdToken,
} from '../lib/api.ts';
import { getStaffAvatarFromFirestore } from '../lib/staffAvatarService.ts';
import {
  getGoogleDriveToken,
  googleAdminGateSignIn,
  testFirestoreConnection,
} from '../lib/firebase.ts';
import { fetchPrivateInquiries } from '../lib/inquiriesService.ts';
import {
  loadBrowserRecoveryMirror,
  saveBrowserRecoveryMirror,
  type BrowserRecoveryMirror,
} from '../lib/localRecoveryVault.ts';
import { countUnreadNotifications } from '../lib/notificationRules.ts';
import {
  setupForegroundPushListener,
  subscribeToNotifications,
  syncPushNotificationsIfPermitted,
} from '../lib/notificationsService.ts';
import {
  loadOfflineAdminSnapshot,
  saveOfflineAdminSnapshot,
} from '../lib/offlineCache.ts';
import {
  flushOfflineQueue,
  registerOfflineAutoSync,
  subscribeOfflineQueue,
} from '../lib/offlineSync.ts';
import { useRealtimeSync } from '../lib/realtimeSync.ts';
import { subscribeToWeeklySchedules } from '../lib/schedulesService.ts';
import { listAccountChangeRequests } from '../lib/superAppService.ts';
import { formatSyncActorRoleArabic, formatSyncCategoryArabic } from '../lib/syncLogic.ts';
import { UndoProvider } from '../lib/undoManager.tsx';
import type {
  AcademicYear,
  AdminUser,
  Announcement,
  AppNotification,
  AppNotificationNavigationTarget,
  AuditLog,
  Exam,
  SchoolClass,
  SchoolSettings,
  Section,
  StaffGoogleChangeRequest,
  Student,
  Subject,
  SyncEvent,
  WeeklyScheduleEntry,
} from '../types/school.ts';
import { HomeFeedSection } from './HomeFeedSection.tsx';
import { NotificationsCenterDrawer } from './NotificationsCenterDrawer.tsx';
import { NazirAssistant } from './NazirAssistant.tsx';
import { PrivateInquiryCenter } from './PrivateInquiryCenter.tsx';
import { mapAdminToNazirRole } from '../lib/nazirRules.ts';
import { AttendanceTab } from './admin/AttendanceTab.tsx';
import { GradesHubTab, type GradesHubSubTab } from './admin/GradesHubTab.tsx';
import { OverviewTab } from './admin/OverviewTab.tsx';
import { SchedulesHubTab } from './admin/SchedulesHubTab.tsx';
import { SettingsAndUsersTab } from './admin/SettingsAndUsersTab.tsx';
import { StructureTab } from './admin/StructureTab.tsx';
import { StudentsTab } from './admin/StudentsTab.tsx';
import { TeachersAndUsersTab } from './admin/TeachersAndUsersTab.tsx';

interface AdminDashboardProps {
  admin: AdminUser;
  settings: SchoolSettings;
  onAdminUpdated?: (next: AdminUser) => void;
  onSettingsUpdated: (next: SchoolSettings) => void;
  onPublicDataChanged: () => void;
  onLogout: () => void;
  onViewPublic: () => void;
}

const MAIN_SECTION_ICONS: Record<MainAdminSectionKey, typeof Building2> = {
  home: Home,
  inquiries: MessageSquare,
  attendance: CalendarX2,
  grades: GraduationCap,
  students: Users,
  administration: Building2,
};

const ADMIN_SUBSECTION_ICONS: Record<AdministrationSubSectionKey, typeof Settings> = {
  general_settings: Settings,
  school_structure: BookOpen,
  teachers_staff: GraduationCap,
  admins_permissions: UserCog,
  weekly_schedules: CalendarRange,
  exam_schedules: CalendarCheck2,
};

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

  const visibleMainSections = useMemo(() => getVisibleMainSections(admin), [admin]);
  const visibleAdminSubsections = useMemo(() => getVisibleAdminSubsections(admin), [admin]);

  const [activeSection, setActiveSection] = useState<MainAdminSectionKey>(() =>
    getDefaultMainSection(admin)
  );
  const [adminSubTab, setAdminSubTab] = useState<AdministrationSubSectionKey>(() =>
    getDefaultAdminSubsection(admin)
  );
  const [showOverviewSummary, setShowOverviewSummary] = useState(false);

  const [staffAvatarUrl, setStaffAvatarUrl] = useState<string | null>(admin.avatarUrl ?? null);
  const [studentsSubTab, setStudentsSubTab] = useState<'list' | 'voice' | 'requests'>('list');
  const [gradesSubTab, setGradesSubTab] = useState<GradesHubSubTab>(
    isTeacher ? 'grades' : 'control'
  );

  // Enforce RBAC if admin role/permissions change during session
  useEffect(() => {
    if (!canAccessMainSection(admin, activeSection)) {
      setActiveSection(getDefaultMainSection(admin));
    }
    if (!canAccessAdminSubsection(admin, adminSubTab)) {
      setAdminSubTab(getDefaultAdminSubsection(admin));
    }
  }, [activeSection, admin, adminSubTab]);

  const [pendingAccountRequestsCount, setPendingAccountRequestsCount] = useState(0);
  const [pendingObjectionsCount, setPendingObjectionsCount] = useState(0);
  const [openInquiriesCount, setOpenInquiriesCount] = useState(0);

  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [notificationsOpen, setNotificationsOpen] = useState(false);

  const [academicYears, setAcademicYears] = useState<AcademicYear[]>([]);
  const [selectedYearId, setSelectedYearId] = useState<number | null>(null);
  const [stats, setStats] = useState<{
    totalStudents: number;
    totalClasses: number;
    totalSections: number;
    totalSubjects: number;
    totalExams: number;
    publishedGrades: number;
    unpublishedGrades: number;
  } | null>(null);
  const [alerts, setAlerts] = useState<Array<{ level: 'warning' | 'info'; message: string }>>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [students, setStudents] = useState<Student[]>([]);
  const [classes, setClasses] = useState<SchoolClass[]>([]);
  const [sections, setSections] = useState<Section[]>([]);
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [exams, setExams] = useState<Exam[]>([]);
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [weeklySchedules, setWeeklySchedules] = useState<WeeklyScheduleEntry[]>([]);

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
      const targetHint = overrideYearId !== undefined ? overrideYearId : selectedYearId;
      const cached = loadOfflineAdminSnapshot(targetHint);
      if (cached && students.length === 0 && classes.length === 0) {
        setAcademicYears(cached.academicYears);
        if (cached.selectedYearId && !selectedYearId) {
          setSelectedYearId(cached.selectedYearId);
        }
        setStats(cached.stats);
        setAlerts(cached.alerts);
        setAuditLogs(cached.auditLogs);
        setStudents(cached.students);
        setClasses(cached.classes);
        setSections(cached.sections);
        setSubjects(cached.subjects);
        setExams(cached.exams);
        setAnnouncements(cached.announcements);
      }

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
          apiFetch<{ stats: typeof stats; alerts: typeof alerts; auditLogs: AuditLog[] }>(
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

        saveOfflineAdminSnapshot(
          {
            academicYears: yrsRes.academicYears,
            selectedYearId: effectiveYearId,
            stats: ov.stats,
            alerts: ov.alerts,
            auditLogs: ov.auditLogs,
            students: st.students,
            classes: str.classes,
            sections: str.sections,
            subjects: str.subjects,
            exams: str.exams,
            announcements: ann.announcements,
          },
          effectiveYearId
        );

        if (isManager) {
          Promise.all([
            listAccountChangeRequests().catch(() => []),
            apiFetch<{ requests: StaffGoogleChangeRequest[] }>('/api/admin/teacher-google-requests')
              .then((r) => r.requests || [])
              .catch(() => [] as StaffGoogleChangeRequest[]),
          ])
            .then(([studentReqs, staffReqs]) => {
              const studentPending = studentReqs.filter((r) => r.status === 'pending').length;
              const staffPending = staffReqs.filter((r) => r.status === 'pending').length;
              setPendingAccountRequestsCount(studentPending + staffPending);
            })
            .catch(() => {});
          apiFetch<{ objections: Array<{ status: string }> }>(
            `/api/admin/objections${yearQs}`
          )
            .then((objRes) => {
              const count = (objRes.objections || []).filter((o) => o.status === 'pending').length;
              setPendingObjectionsCount(count);
            })
            .catch(() => {});
        }
      } catch {
        if (cached) {
          setAcademicYears(cached.academicYears);
          if (cached.selectedYearId && !selectedYearId) {
            setSelectedYearId(cached.selectedYearId);
          }
          setStats(cached.stats);
          setAlerts(cached.alerts);
          setAuditLogs(cached.auditLogs);
          setStudents(cached.students);
          setClasses(cached.classes);
          setSections(cached.sections);
          setSubjects(cached.subjects);
          setExams(cached.exams);
          setAnnouncements(cached.announcements);
        }
      }
    },
    [classes.length, isManager, selectedYearId, students.length]
  );

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  useEffect(() => {
    getStaffAvatarFromFirestore(admin.username)
      .then((url) => {
        if (url) setStaffAvatarUrl(url);
      })
      .catch(() => {});
  }, [admin.username]);

  useEffect(() => {
    const unsubWeekly = subscribeToWeeklySchedules(setWeeklySchedules);
    const unsubNotifs = subscribeToNotifications({
      recipientKey: isTeacher ? admin.username : 'admin',
      role: isTeacher ? 'teacher' : 'admin',
      targetKeys: [isTeacher ? `teacher:${admin.username}` : 'admin'],
      onNotifications: setNotifications,
    });
    const refreshInquiryCount = () => {
      fetchPrivateInquiries(
        isTeacher
          ? { kind: 'teacher', role: 'teacher', fullName: admin.fullName, username: admin.username }
          : {
              kind: 'management',
              role: admin.role === 'supervisor' ? 'supervisor' : 'owner',
              fullName: admin.fullName,
              username: admin.username,
            }
      )
        .then((list) => {
          setOpenInquiriesCount(
            list.filter((i) => i.unreadByRecipient || i.unreadForRecipient || i.status === 'new').length
          );
        })
        .catch(() => {});
    };
    refreshInquiryCount();
    const inqTimer = window.setInterval(refreshInquiryCount, 10000);
    window.addEventListener('almuntadhar_private_inquiries_changed', refreshInquiryCount);

    return () => {
      unsubWeekly();
      unsubNotifs();
      window.clearInterval(inqTimer);
      window.removeEventListener('almuntadhar_private_inquiries_changed', refreshInquiryCount);
    };
  }, [admin.fullName, admin.role, admin.username, isTeacher]);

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

  const unreadNotificationsCount = useMemo(
    () => countUnreadNotifications(notifications),
    [notifications]
  );

  const selectMainSection = useCallback(
    (section: MainAdminSectionKey) => {
      if (!canAccessMainSection(admin, section)) return;
      setActiveSection(section);
      if (section === 'administration') {
        setShowOverviewSummary(false);
      }
    },
    [admin]
  );

  const navigateWithTarget = useCallback(
    (target: string | AppNotificationNavigationTarget) => {
      const resolved = resolveAdminNavigationTarget(target, admin);
      if (!resolved) return;

      setActiveSection(resolved.section);
      if (resolved.section === 'administration') {
        if (resolved.adminSub) {
          setAdminSubTab(resolved.adminSub);
        }
        setShowOverviewSummary(Boolean(resolved.showOverviewSummary));
      } else {
        setShowOverviewSummary(false);
      }

      if (resolved.studentsSub) {
        setStudentsSubTab(resolved.studentsSub);
      }
      if (resolved.gradesSub) {
        setGradesSubTab(resolved.gradesSub);
      }
    },
    [admin]
  );

  useEffect(() => {
    const recipientKey = isTeacher ? admin.username : 'admin';
    const role: 'teacher' | 'admin' = isTeacher ? 'teacher' : 'admin';
    const targetKeys = [isTeacher ? `teacher:${admin.username}` : 'admin'];

    void syncPushNotificationsIfPermitted({
      recipientKey,
      role,
      targetKeys,
    });

    return setupForegroundPushListener({
      recipientKey,
      role,
      onNotificationClick: ({ navigationTarget }) => {
        if (navigationTarget) {
          navigateWithTarget(navigationTarget);
        }
      },
    });
  }, [admin.username, isTeacher, navigateWithTarget]);

  const sectionBadges: Partial<Record<MainAdminSectionKey, number>> = useMemo(
    () => ({
      home: unreadNotificationsCount > 0 ? unreadNotificationsCount : undefined,
      inquiries: openInquiriesCount > 0 ? openInquiriesCount : undefined,
      students: pendingAccountRequestsCount > 0 ? pendingAccountRequestsCount : undefined,
      grades: pendingObjectionsCount > 0 ? pendingObjectionsCount : undefined,
    }),
    [openInquiriesCount, pendingAccountRequestsCount, pendingObjectionsCount, unreadNotificationsCount]
  );

  const roleLabel = isOwner
    ? 'المدير'
    : isTeacher
      ? 'الأستاذ (مدرس مادة)'
      : 'معاون المدير (صلاحيات مخصصة)';

  const activeSectionMeta = MAIN_SECTION_META[activeSection];
  const activeSubLabel = useMemo(() => {
    if (activeSection === 'home') {
      return isTeacher ? 'نشر ومتابعة التبليغات ضمن صفوفي' : 'المنشورات والتبليغات الموجهة';
    }
    if (activeSection === 'inquiries') {
      return isTeacher ? 'رسائل واستفسارات طلبتي' : 'رسائل واستفسارات الطلبة للإدارة';
    }
    if (activeSection === 'administration') {
      if (showOverviewSummary) return 'ملخص النظام وسجل العمليات';
      return ADMINISTRATION_SUBSECTION_META[adminSubTab]?.label ?? '';
    }
    if (activeSection === 'students') {
      if (studentsSubTab === 'voice') return 'الإدخال الصوتي للطلبة';
      if (studentsSubTab === 'requests') return 'طلبات تغيير الحسابات';
      return 'سجلات الطلبة والملفات';
    }
    if (activeSection === 'grades') {
      if (gradesSubTab === 'voice') return 'الإدخال الصوتي للدرجات';
      if (gradesSubTab === 'control') return 'قسم الكونترول والباركود';
      if (gradesSubTab === 'group_results') return 'قوائم النتائج والبطاقات';
      if (gradesSubTab === 'objections') return 'مراجعة الاعتراضات';
      return 'الدرجات والإعفاء والاستيراد';
    }
    return 'رصد 6 دروس يومية وإنذارات الغياب';
  }, [activeSection, adminSubTab, gradesSubTab, isTeacher, showOverviewSummary, studentsSubTab]);

  const nazirRole = mapAdminToNazirRole(admin.role);

  const nazirTeacherData = useMemo(() => {
    if (!isTeacher) return undefined;
    const assignments = admin.assignments || [];
    const assignedScopesSummary = assignments.map((a) => {
      const cName = classes.find((c) => c.id === a.classId)?.name || `صف ${a.classId}`;
      const sName =
        a.sectionId !== null && a.sectionId !== undefined
          ? sections.find((s) => s.id === a.sectionId)?.name || `شعبة ${a.sectionId}`
          : 'كل الشعب';
      const subName = subjects.find((s) => s.id === a.subjectId)?.name || `مادة ${a.subjectId}`;
      return `${subName} (${cName} - ${sName})`;
    });
    const scopedStudents = students.filter((st) =>
      assignments.some(
        (a) =>
          a.classId === st.classId &&
          (a.sectionId === null || a.sectionId === undefined || a.sectionId === st.sectionId)
      )
    );
    return {
      fullName: admin.fullName,
      assignments,
      assignedScopesSummary,
      assignedStudentsCount: scopedStudents.length,
      weeklySlotsCount: assignments.length,
      openInquiriesCount,
      unreadNotificationsCount,
      validationWarningsCount: alerts.filter((a) => a.level === 'warning').length,
      upcomingTeacherExams: [],
    };
  }, [
    isTeacher,
    admin.assignments,
    admin.fullName,
    classes,
    sections,
    subjects,
    students,
    openInquiriesCount,
    unreadNotificationsCount,
    alerts,
  ]);

  const nazirAdminData = useMemo(() => {
    if (isTeacher) return undefined;
    return {
      fullName: admin.fullName,
      role: (admin.role === 'owner' ? 'owner' : 'supervisor') as 'owner' | 'supervisor',
      permissions: admin.permissions,
      studentsCount: stats?.totalStudents ?? students.length,
      teachersCount: 0,
      pendingObjectionsCount,
      openInquiriesCount,
      pendingAccountRequestsCount,
      unreadNotificationsCount,
      validationAlertsSummary: {
        totalWarnings: alerts.length,
        criticalCount: alerts.filter((a) => a.level === 'warning').length,
        sampleIssues: alerts.slice(0, 5).map((a) => a.message),
      },
      recentAnnouncementsTitles: announcements
        .filter((a) => a.status === 'published')
        .slice(0, 5)
        .map((a) => a.title),
    };
  }, [
    isTeacher,
    admin.fullName,
    admin.role,
    admin.permissions,
    stats?.totalStudents,
    students.length,
    pendingObjectionsCount,
    openInquiriesCount,
    pendingAccountRequestsCount,
    unreadNotificationsCount,
    alerts,
    announcements,
  ]);

  return (
    <div className="min-h-[calc(100vh-8rem)] bg-[#F8FAFC] dark:bg-[#071224] flex flex-col lg:flex-row print:block print:bg-white print:min-h-0 transition-colors">
      {/* Desktop Fixed Primary Navigation Sidebar (5 Independent Main Sections) */}
      <aside className="no-print hidden lg:flex w-[272px] bg-[#0B1F3A] text-slate-200 shrink-0 flex-col justify-between border-l border-slate-800">
        <div className="p-4 pb-8 space-y-5 overflow-y-auto">
          <div className="pb-4 border-b border-white/10 space-y-1">
            <p className="text-xs font-bold text-[#C59B27]">{roleLabel}</p>
            <p className="font-display text-sm font-bold text-white truncate">{admin.fullName}</p>
            <p dir="ltr" className="font-mono text-xs text-slate-400 truncate text-right">
              {admin.username}
            </p>
          </div>

          <nav aria-label="الأقسام الرئيسية للوحة التحكم" className="space-y-1.5">
            {visibleMainSections.map((sec) => {
              const Icon = MAIN_SECTION_ICONS[sec.id];
              const isActive = activeSection === sec.id;
              const badge = sectionBadges[sec.id];
              return (
                <button
                  key={sec.id}
                  type="button"
                  data-nazir-target={`admin-section-${sec.id}`}
                  aria-current={isActive ? 'page' : undefined}
                  onClick={() => selectMainSection(sec.id)}
                  className={`group min-h-[48px] w-full flex items-center justify-between gap-2.5 px-3 py-2.5 rounded-xl text-sm font-bold transition-all cursor-pointer text-right ${
                    isActive
                      ? 'bg-[#1E4E8C] text-white shadow-sm ring-1 ring-[#C59B27]/50'
                      : 'text-slate-300 hover:bg-white/8 hover:text-white'
                  }`}
                >
                  <span className="flex items-center gap-3 min-w-0">
                    <span
                      className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 transition-colors ${
                        isActive
                          ? 'bg-[#C59B27] text-[#0B1F3A]'
                          : 'bg-white/8 text-slate-300 group-hover:text-white'
                      }`}
                    >
                      <Icon className="w-4 h-4" />
                    </span>
                    <span className="truncate">{sec.label}</span>
                  </span>
                  {Boolean(badge && badge > 0) && (
                    <span className="px-1.5 py-0.5 rounded-full bg-rose-500 text-white text-[10px] font-extrabold tabular-nums shrink-0">
                      {badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        <div className="p-4 border-t border-white/10 space-y-2">
          <button
            type="button"
            onClick={onViewPublic}
            className="min-h-[42px] w-full px-3.5 py-2 text-xs font-bold text-slate-200 bg-white/5 hover:bg-white/10 rounded-lg text-center cursor-pointer"
          >
            معاينة البوابة العامة
          </button>
          <button
            type="button"
            onClick={onLogout}
            className="min-h-[42px] w-full flex items-center justify-center gap-2 px-3.5 py-2 text-xs font-bold text-red-200 bg-red-950/40 hover:bg-red-900/50 rounded-lg cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
            <span>تسجيل الخروج الآمن</span>
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Contextual Header */}
        <header className="no-print bg-white border-b border-slate-200 px-4 sm:px-8 py-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            {activeSection !== 'administration' && canAccessMainSection(admin, 'administration') && (
              <button
                type="button"
                onClick={() => selectMainSection('administration')}
                aria-label="العودة إلى قسم الإدارة"
                className="min-h-[38px] inline-flex items-center gap-1.5 px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-[#0B1F3A] text-xs font-bold rounded-lg transition-colors cursor-pointer shrink-0"
              >
                <ArrowRight className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">الإدارة</span>
              </button>
            )}
            <div className="min-w-0">
              <p className="text-xs text-slate-500 truncate">
                {settings.schoolName}
                <span aria-hidden="true"> / </span>
                {activeSectionMeta.label}
                {selectedYearObj ? ` · ${selectedYearObj.name}` : ''}
              </p>
              <h1 className="font-display text-base sm:text-xl font-extrabold text-[#0B1F3A] truncate">
                {activeSectionMeta.label}
                <span className="text-slate-400 font-normal mx-1.5 text-sm">·</span>
                <span className="text-[#1E4E8C] text-sm sm:text-base font-bold">{activeSubLabel}</span>
              </h1>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 sm:gap-2.5">
            {academicYears.length > 0 && (
              <div className="flex items-center gap-1.5 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5">
                <Calendar className="w-4 h-4 text-[#C59B27] shrink-0" />
                <label
                  htmlFor="admin-year-switch"
                  className="hidden sm:inline text-xs font-bold text-slate-600 whitespace-nowrap"
                >
                  العام:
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
                aria-label="حالة الربط السحابي"
                className="min-h-[38px] inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-900 text-xs font-bold rounded-lg transition-colors cursor-pointer"
              >
                <Cloud className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                <span className="hidden md:inline">الربط السحابي: متصل</span>
              </button>
            ) : (
              <button
                type="button"
                disabled={cloudActionBusy}
                onClick={handleEnableCloudGoogleSync}
                aria-label="ربط Google السحابي"
                className="min-h-[38px] inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 bg-slate-100 hover:bg-slate-200 border border-slate-300 text-[#0B1F3A] text-xs font-bold rounded-lg transition-colors cursor-pointer disabled:opacity-60"
              >
                <CloudOff className="w-3.5 h-3.5 text-[#1E4E8C] shrink-0" />
                <span className="hidden md:inline">
                  {cloudActionBusy ? 'جاري الربط...' : 'ربط Google السحابي'}
                </span>
              </button>
            )}

            <button
              type="button"
              disabled={liveSyncing}
              onClick={handleManualFullSync}
              aria-label="مزامنة البيانات الآن"
              className="min-h-[38px] inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 bg-slate-100 hover:bg-slate-200 border border-slate-300 text-[#0B1F3A] text-xs font-bold rounded-lg transition-colors cursor-pointer disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 text-[#1E4E8C] ${liveSyncing ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">{liveSyncing ? 'مزامنة...' : 'مزامنة'}</span>
            </button>

            <button
              type="button"
              data-nazir-target="admin-notifications-btn"
              onClick={() => setNotificationsOpen(true)}
              aria-label="مركز الإشعارات والتنبيهات"
              className="relative min-h-[38px] inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white text-xs font-bold rounded-lg transition-colors cursor-pointer"
            >
              <Bell className="w-4 h-4 text-[#C59B27]" />
              <span className="hidden sm:inline">الإشعارات</span>
              {unreadNotificationsCount > 0 && (
                <span className="px-1.5 py-0.5 rounded-full bg-rose-500 text-white text-[10px] font-extrabold tabular-nums">
                  {unreadNotificationsCount}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={onLogout}
              title="تسجيل الخروج"
              aria-label="تسجيل الخروج"
              className="lg:hidden min-h-[38px] inline-flex items-center gap-1.5 px-2.5 py-1.5 bg-red-50 hover:bg-red-100 border border-red-200 text-red-700 text-xs font-bold rounded-lg cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </header>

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

        {/* Dedicated Main Page Content */}
        <main className="p-4 sm:p-6 lg:p-8 flex-1 print:p-0 pb-44 lg:pb-16">
          {/* =============================================================== */}
          {/* SECTION 1: ADMINISTRATION (6 Dedicated Subsections)             */}
          {/* =============================================================== */}
          {activeSection === 'administration' && canAccessMainSection(admin, 'administration') && (
            <div className="space-y-5">
              <section className="no-print bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-4 shadow-xs">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="font-display text-base sm:text-lg font-extrabold text-[#0B1F3A]">
                      {isTeacher ? 'جدولي وإعدادات الحساب' : 'لوحة الإدارة والتنظيم المدرسي'}
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {isTeacher
                        ? 'استعراض الجداول الأسبوعية والامتحانية الخاصة بك وتحديث بيانات حسابك.'
                        : 'إدارة الإعدادات العامة والهيكل الدراسي والكادر والمعاونين والجداول الأسبوعية والامتحانية من قسم واحد منظم.'}
                    </p>
                  </div>

                  <button
                    type="button"
                    data-nazir-target="admin-overview-btn"
                    onClick={() => setShowOverviewSummary((v) => !v)}
                    aria-pressed={showOverviewSummary}
                    className={`min-h-[40px] inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold transition-colors cursor-pointer ${
                      showOverviewSummary
                        ? 'bg-[#C59B27] text-[#0B1F3A]'
                        : 'bg-slate-100 hover:bg-slate-200 text-[#0B1F3A]'
                    }`}
                  >
                    <Activity className="w-4 h-4" />
                    <span>
                      {showOverviewSummary
                        ? 'العودة لأقسام الإدارة'
                        : 'ملخص النظام وسجل العمليات'}
                    </span>
                  </button>
                </div>

                {/* 6 Administration Subsections Navigation (Visible ONLY inside Administration) */}
                <div
                  role="tablist"
                  aria-label="أقسام الإدارة الفرعية"
                  className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-2 pt-2 border-t border-slate-100"
                >
                  {visibleAdminSubsections.map((sub) => {
                    const SubIcon = ADMIN_SUBSECTION_ICONS[sub.id];
                    const isSubActive = !showOverviewSummary && adminSubTab === sub.id;
                    return (
                      <button
                        key={sub.id}
                        type="button"
                        role="tab"
                        aria-selected={isSubActive}
                        onClick={() => {
                          setAdminSubTab(sub.id);
                          setShowOverviewSummary(false);
                        }}
                        className={`min-h-[50px] flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-right transition-all cursor-pointer border ${
                          isSubActive
                            ? 'bg-[#0B1F3A] text-white border-[#0B1F3A] shadow-xs'
                            : 'bg-slate-50 hover:bg-slate-100 text-[#0B1F3A] border-slate-200'
                        }`}
                      >
                        <span
                          className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                            isSubActive
                              ? 'bg-[#C59B27] text-[#0B1F3A]'
                              : 'bg-white text-[#1E4E8C] border border-slate-200'
                          }`}
                        >
                          <SubIcon className="w-4 h-4" />
                        </span>
                        <span className="text-xs font-bold leading-snug line-clamp-2">
                          {sub.label}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </section>

              {showOverviewSummary ? (
                <OverviewTab
                  admin={admin}
                  stats={stats}
                  alerts={alerts}
                  auditLogs={auditLogs}
                  onRefresh={loadAll}
                  onNavigate={navigateWithTarget}
                />
              ) : (
                <>
                  {adminSubTab === 'general_settings' &&
                    canAccessAdminSubsection(admin, 'general_settings') && (
                      <SettingsAndUsersTab
                        currentAdmin={{ ...admin, avatarUrl: staffAvatarUrl }}
                        settings={settings}
                        onAdminUpdated={(next) => {
                          if (next.avatarUrl !== undefined) {
                            setStaffAvatarUrl(next.avatarUrl ?? null);
                          }
                          onAdminUpdated?.(next);
                        }}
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

                  {adminSubTab === 'school_structure' &&
                    canAccessAdminSubsection(admin, 'school_structure') && (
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

                  {adminSubTab === 'teachers_staff' &&
                    canAccessAdminSubsection(admin, 'teachers_staff') && (
                      <TeachersAndUsersTab
                        currentAdmin={admin}
                        classes={classes}
                        sections={sections}
                        subjects={subjects}
                        selectedYearId={selectedYearId}
                        sectionMode="teachers"
                      />
                    )}

                  {adminSubTab === 'admins_permissions' &&
                    canAccessAdminSubsection(admin, 'admins_permissions') && (
                      <TeachersAndUsersTab
                        currentAdmin={admin}
                        classes={classes}
                        sections={sections}
                        subjects={subjects}
                        selectedYearId={selectedYearId}
                        sectionMode="supervisors"
                      />
                    )}

                  {adminSubTab === 'weekly_schedules' &&
                    canAccessAdminSubsection(admin, 'weekly_schedules') && (
                      <SchedulesHubTab
                        currentAdmin={admin}
                        classes={classes}
                        sections={sections}
                        subjects={subjects}
                        exams={exams}
                        selectedYearId={selectedYearId}
                        settings={settings}
                        lockedSubTab="weekly"
                      />
                    )}

                  {adminSubTab === 'exam_schedules' &&
                    canAccessAdminSubsection(admin, 'exam_schedules') && (
                      <SchedulesHubTab
                        currentAdmin={admin}
                        classes={classes}
                        sections={sections}
                        subjects={subjects}
                        exams={exams}
                        selectedYearId={selectedYearId}
                        settings={settings}
                        lockedSubTab="exams"
                      />
                    )}
                </>
              )}
            </div>
          )}

          {/* =============================================================== */}
          {/* SECTION 2: STUDENTS                                             */}
          {/* =============================================================== */}
          {activeSection === 'students' && canAccessMainSection(admin, 'students') && (
            <StudentsTab
              currentAdmin={admin}
              students={students}
              classes={classes}
              sections={sections}
              exams={exams}
              selectedYearId={selectedYearId}
              canManage={isManager || admin.permissions.manageStudents}
              initialSubTab={studentsSubTab}
              pendingAccountRequestsCount={pendingAccountRequestsCount}
              onPendingAccountRequestsChange={setPendingAccountRequestsCount}
              onChanged={handleDataChanged}
            />
          )}

          {/* =============================================================== */}
          {/* SECTION 3: GRADES AND ACADEMIC ACHIEVEMENT                      */}
          {/* =============================================================== */}
          {activeSection === 'grades' && canAccessMainSection(admin, 'grades') && (
            <GradesHubTab
              currentAdmin={admin}
              classes={classes}
              sections={sections}
              subjects={subjects}
              exams={exams}
              selectedYearId={selectedYearId}
              selectedYear={selectedYearObj}
              syncVersion={syncVersion}
              initialSubTab={gradesSubTab}
              pendingObjectionsCount={pendingObjectionsCount}
              onPendingObjectionsChange={setPendingObjectionsCount}
              onSubTabChange={setGradesSubTab}
              onChanged={handleDataChanged}
            />
          )}

          {/* =============================================================== */}
          {/* SECTION 4: ATTENDANCE (INDEPENDENT MAIN SECTION)                */}
          {/* =============================================================== */}
          {activeSection === 'attendance' && canAccessMainSection(admin, 'attendance') && (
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

          {/* =============================================================== */}
          {/* SECTION 5: HOME FEED (الصفحة الرئيسية)                        */}
          {/* =============================================================== */}
          {activeSection === 'home' && canAccessMainSection(admin, 'home') && (
            <HomeFeedSection
              actor={
                isTeacher
                  ? {
                      kind: 'teacher',
                      role: 'teacher',
                      username: admin.username,
                      fullName: admin.fullName,
                      assignments: admin.assignments,
                    }
                  : {
                      kind: 'management',
                      role: (admin.role === 'supervisor' ? 'supervisor' : 'owner') as 'owner' | 'supervisor',
                      username: admin.username,
                      fullName: admin.fullName,
                    }
              }
              settings={settings}
              classes={classes}
              sections={sections}
              weeklySchedules={weeklySchedules}
              initialAnnouncements={announcements}
            />
          )}

          {/* =============================================================== */}
          {/* SECTION 6: PRIVATE INQUIRIES (الاستفسارات)                     */}
          {/* =============================================================== */}
          {activeSection === 'inquiries' && canAccessMainSection(admin, 'inquiries') && (
            <PrivateInquiryCenter
              viewerRole={admin.role}
              viewerName={admin.fullName}
              viewerUsername={admin.username}
              viewerAssignments={admin.assignments}
              settings={settings}
              students={students}
              classes={classes}
              sections={sections}
              subjects={subjects}
              weeklySchedules={weeklySchedules}
              onOpenCountChanged={setOpenInquiriesCount}
            />
          )}
        </main>
      </div>

      {/* Mobile & Tablet Fixed Bottom Dock — Exactly the RBAC-Permitted Main Sections */}
      <nav
        aria-label="شريط الأقسام الرئيسية"
        className="no-print lg:hidden fixed bottom-[calc(4rem+env(safe-area-inset-bottom,0px))] inset-x-0 z-40 bg-white dark:bg-[#071224] border-t border-slate-200/90 dark:border-slate-800 shadow-[0_-4px_20px_rgba(11,31,58,0.06)]"
      >
        <div className="max-w-2xl mx-auto px-1 py-1.5 flex items-center justify-around gap-0.5">
          {visibleMainSections.map((sec) => {
            const Icon = MAIN_SECTION_ICONS[sec.id];
            const isTabActive = activeSection === sec.id;
            const badge = sectionBadges[sec.id];
            return (
              <button
                key={sec.id}
                type="button"
                aria-current={isTabActive ? 'page' : undefined}
                onClick={() => selectMainSection(sec.id)}
                className={`relative min-w-0 flex flex-col items-center justify-center flex-1 min-h-[52px] py-1 px-0.5 rounded-xl transition-all duration-200 cursor-pointer ${
                  isTabActive
                    ? 'text-[#0B1F3A]'
                    : 'text-slate-500 hover:text-[#0B1F3A] hover:bg-slate-50'
                }`}
              >
                <div
                  className={`relative w-9 h-9 rounded-xl flex items-center justify-center transition-all duration-200 ${
                    isTabActive
                      ? 'bg-[#0B1F3A] text-[#C59B27] shadow-md shadow-slate-900/20 scale-105 ring-2 ring-[#C59B27]/40'
                      : 'bg-slate-100 text-slate-700'
                  }`}
                >
                  <Icon className="w-4.5 h-4.5" />
                  {Boolean(badge && badge > 0) && (
                    <span className="absolute -top-1 -right-1 min-w-[16px] h-[16px] px-1 rounded-full bg-rose-600 text-white text-[9px] font-extrabold flex items-center justify-center shadow-sm tabular-nums">
                      {badge}
                    </span>
                  )}
                </div>
                <span
                  className={`text-[10px] sm:text-xs mt-1 truncate max-w-full transition-colors ${
                    isTabActive ? 'font-extrabold text-[#0B1F3A]' : 'font-semibold text-slate-600'
                  }`}
                >
                  {sec.shortLabel}
                </span>
                {isTabActive && <span className="w-4 h-0.5 rounded-full bg-[#C59B27] mt-0.5" />}
              </button>
            );
          })}
        </div>
      </nav>

      <NotificationsCenterDrawer
        open={notificationsOpen}
        onClose={() => setNotificationsOpen(false)}
        notifications={notifications}
        viewerScope={`${isTeacher ? 'teacher' : 'admin'}_${admin.username}`}
        viewerRole={isTeacher ? 'teacher' : 'admin'}
        recipientKey={isTeacher ? admin.username : 'admin'}
        targetKeys={[isTeacher ? `teacher:${admin.username}` : 'admin']}
        onNavigateTarget={(dest) => navigateWithTarget(dest.tab)}
      />

      <NazirAssistant
        mobileAboveNav={true}
        role={nazirRole}
        identityKey={admin.username}
        schoolName={settings.schoolName}
        academicYear={selectedYearObj?.name || settings.academicYear}
        activeTab={activeSection}
        subTab={
          activeSection === 'students'
            ? studentsSubTab
            : activeSection === 'grades'
              ? gradesSubTab
              : activeSection === 'administration'
                ? adminSubTab
                : undefined
        }
        contextPayload={{
          role: nazirRole,
          schoolName: settings.schoolName,
          academicYear: selectedYearObj?.name || settings.academicYear,
          currentPage: `${activeSection}:${activeSubLabel}`,
          teacherData: nazirTeacherData,
          adminData: nazirAdminData,
        }}
        quickActions={
          visibleMainSections.map((s) => ({
            label: s.shortLabel,
            target: s.id,
          }))
        }
        onNavigate={(target) => {
          if (
            target === 'home' ||
            target === 'inquiries' ||
            target === 'administration' ||
            target === 'students' ||
            target === 'grades' ||
            target === 'attendance'
          ) {
            selectMainSection(target);
          }
        }}
      />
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
