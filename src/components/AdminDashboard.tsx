// @ts-nocheck
import { useState, useEffect, useMemo, useCallback, useRef } from "react";
import { jsx as _jsx, jsxs as _jsxs, Fragment } from "react/jsx-runtime";
import { onIdTokenChanged } from "firebase/auth";
import {
  House,
  MessageSquare,
  CalendarX2,
  GraduationCap,
  Users,
  Building2,
  Settings,
  BookOpen,
  UserCog,
  CalendarRange,
  CalendarCheck2,
  LogOut,
  Cloud,
  RefreshCw,
  CloudOff,
  ShieldCheck,
  X,
  RotateCcw,
  CircleCheck,
  WifiOff,
  Activity,
  ArrowRight,
  UserCheck,
} from "lucide-react";
import {
  ADMINISTRATION_SUBSECTION_META,
  MAIN_SECTION_META,
  getVisibleMainSections,
  getVisibleAdminSubsections,
  getDefaultMainSection,
  getDefaultAdminSubsection,
  canAccessMainSection,
  canAccessAdminSubsection,
  resolveAdminNavigationTarget,
  type MainAdminSectionKey,
  type AdministrationSubSectionKey,
  type StudentsSubSectionKey,
  type GradesSubSectionKey,
} from "../lib/adminNavigation.ts";
import {
  apiFetch,
  getAdminSessionToken,
  getFirebaseIdToken,
  subscribeFirebaseIdToken,
} from "../lib/api.ts";
import {
  auth,
  googleAdminGateSignIn,
  isClientOffline,
  testFirestoreConnection,
  getGoogleDriveToken,
} from "../lib/firebase.ts";
import {
  getAcademicYearPermissions,
  resolveEffectiveSelectedYearId,
} from "../lib/academicYearRules.ts";
import {
  loadOfflineAdminSnapshot,
  pruneStaleYearsFromOfflineCaches,
  saveOfflineAdminSnapshot,
} from "../lib/offlineCache.ts";
import {
  loadBrowserRecoveryMirror,
  saveBrowserRecoveryMirror,
} from "../lib/localRecoveryVault.ts";
import {
  registerOfflineAutoSync,
  subscribeOfflineQueue,
  flushOfflineQueue,
  syncLiveNow,
} from "../lib/offlineSync.ts";
import { subscribeToExamSchedules, subscribeToWeeklySchedules } from "../lib/schedulesService.ts";
import {
  subscribeToNotifications,
  syncPushNotificationsIfPermitted,
  setupForegroundPushListener,
} from "../lib/notificationsService.ts";
import { countUnreadNotifications } from "../lib/notificationRules.ts";
import { fetchPrivateInquiries } from "../lib/inquiriesService.ts";
import { listAccountChangeRequests } from "../lib/superAppService.ts";
import { getStaffAvatarFromFirestore } from "../lib/staffAvatarService.ts";
import { subscribeToSyncMeta } from "../lib/syncMetaService.ts";
import { getLocalCacheEpoch, hasAnyStoredRoleSession } from "../lib/localDbCache.ts";
import { useRealtimeSync } from "../lib/realtimeSync.ts";
import {
  formatSyncCategoryArabic,
  formatSyncActorRoleArabic,
} from "../lib/syncLogic.ts";
import { AttendanceTab } from "./admin/AttendanceTab.tsx";
import { FocusedSubSectionBar, SubSectionHubGrid } from "./admin/FocusedSubSectionLayout.tsx";
import { GradesHubTab, GRADES_SUBTAB_META } from "./admin/GradesHubTab.tsx";
import { OperationsLogTab } from "./admin/OperationsLogTab.tsx";
import { SchedulesHubTab } from "./admin/SchedulesHubTab.tsx";
import { SettingsAndUsersTab } from "./admin/SettingsAndUsersTab.tsx";
import { StructureTab } from "./admin/StructureTab.tsx";
import { StudentsTab } from "./admin/StudentsTab.tsx";
import { TeacherSchedulesView } from "./admin/TeacherSchedulesView.tsx";
import { TeachersAndUsersTab } from "./admin/TeachersAndUsersTab.tsx";
import { AccountRequestsTab } from "./admin/AccountRequestsTab.tsx";
import { HomeFeedSection } from "./HomeFeedSection.tsx";
import { PrivateInquiryCenter } from "./PrivateInquiryCenter.tsx";
import { NotificationsCenterDrawer } from "./NotificationsCenterDrawer.tsx";
import { useAppearance } from "../lib/appearanceContext.tsx";
import { usePrintSettings } from "../lib/printSettingsContext.tsx";
import { UndoProvider } from "../lib/undoManager.tsx";
import type {
  AdminUser,
  SchoolSettings,
} from "../types/school.ts";

export interface AdminDashboardProps {
  admin: AdminUser;
  settings: SchoolSettings;
  onAdminUpdated: (next: AdminUser) => void;
  onSettingsUpdated: (next: SchoolSettings) => void;
  onPublicDataChanged: () => void;
  onLogout: () => void;
  onViewPublic: () => void;
  onFocusModeChange?: (focused: boolean) => void;
}


var MAIN_SECTION_ICONS = {
	home: House,
	attendance: CalendarX2,
	grades: GraduationCap,
	students: Users,
	schedules: CalendarRange,
	administration: Building2
};
var ADMIN_SUBSECTION_ICONS = {
	general_settings: Settings,
	school_structure: BookOpen,
	teachers_staff: GraduationCap,
	admins_permissions: UserCog,
	weekly_schedules: CalendarRange,
	exam_schedules: CalendarCheck2,
	operations_log: Activity,
	account_requests: UserCheck
};
var ADMIN_SUBSECTION_TONES = {
	general_settings: "navy",
	school_structure: "blue",
	teachers_staff: "emerald",
	admins_permissions: "gold",
	weekly_schedules: "blue",
	exam_schedules: "gold",
	operations_log: "navy",
	account_requests: "rose"
};
function AdminDashboardInner({ admin, settings, onAdminUpdated, onSettingsUpdated, onPublicDataChanged, onLogout, onViewPublic, onFocusModeChange }) {
	const { setNotificationsHandler, setAcademicYearHandler } = useAppearance();
	const { setOverrideAcademicYearId } = usePrintSettings();
	const isOwner = admin.role === "owner";
	const isTeacher = admin.role === "teacher";
	const isManager = admin.role === "owner" || admin.role === "supervisor";
	const visibleMainSections = (0, useMemo)(() => getVisibleMainSections(admin), [admin]);
	const visibleAdminSubsections = (0, useMemo)(() => getVisibleAdminSubsections(admin), [admin]);
	const [activeSection, setActiveSection] = (0, useState)(() => getDefaultMainSection(admin));
	const [homeSubTab, setHomeSubTab] = (0, useState)("feed");
	const [adminSubTab, setAdminSubTab] = (0, useState)(() => getDefaultAdminSubsection(admin));
	const [adminFocused, setAdminFocused] = (0, useState)(false);
	const [staffAvatarUrl, setStaffAvatarUrl] = (0, useState)(admin.avatarUrl ?? null);
	const [gradesSubTab, setGradesSubTab] = (0, useState)("grades");
	const [gradesFocused, setGradesFocused] = (0, useState)(false);
	const isFocusedFullScreen = activeSection === "grades" && gradesFocused || activeSection === "administration" && adminFocused && visibleAdminSubsections.length > 1;
	(0, useEffect)(() => {
		onFocusModeChange?.(isFocusedFullScreen);
	}, [isFocusedFullScreen, onFocusModeChange]);
	(0, useEffect)(() => {
		return () => {
			onFocusModeChange?.(false);
		};
	}, [onFocusModeChange]);
	(0, useEffect)(() => {
		if (!canAccessMainSection(admin, activeSection)) setActiveSection(getDefaultMainSection(admin));
		if (!canAccessAdminSubsection(admin, adminSubTab)) setAdminSubTab(getDefaultAdminSubsection(admin));
	}, [
		activeSection,
		admin,
		adminSubTab
	]);
	const [pendingAccountRequestsCount, setPendingAccountRequestsCount] = (0, useState)(0);
	const [pendingObjectionsCount, setPendingObjectionsCount] = (0, useState)(0);
	const [openInquiriesCount, setOpenInquiriesCount] = (0, useState)(0);
	const [notifications, setNotifications] = (0, useState)([]);
	const [notificationsOpen, setNotificationsOpen] = (0, useState)(false);
	const [academicYears, setAcademicYears] = (0, useState)([]);
	const [selectedYearId, setSelectedYearId] = (0, useState)(null);
	const [stats, setStats] = (0, useState)(null);
	const [alerts, setAlerts] = (0, useState)([]);
	const [auditLogs, setAuditLogs] = (0, useState)([]);
	const [students, setStudents] = (0, useState)([]);
	const [classes, setClasses] = (0, useState)([]);
	const [sections, setSections] = (0, useState)([]);
	const [subjects, setSubjects] = (0, useState)([]);
	const [exams, setExams] = (0, useState)([]);
	const [announcements, setAnnouncements] = (0, useState)([]);
	const [weeklySchedules, setWeeklySchedules] = (0, useState)([]);
	const [examSchedules, setExamSchedules] = (0, useState)([]);
	const [offlineQueueCount, setOfflineQueueCount] = (0, useState)(0);
	const [syncingQueue, setSyncingQueue] = (0, useState)(false);
	const [syncVersion, setSyncVersion] = (0, useState)(0);
	const [incomingSyncBanner, setIncomingSyncBanner] = (0, useState)(null);
	const lastLocalMutationAtRef = (0, useRef)(0);
	const [cloudState, setCloudState] = (0, useState)("checking");
	const [cloudLastSyncedAt, setCloudLastSyncedAt] = (0, useState)(null);
	const [cloudBannerMsg, setCloudBannerMsg] = (0, useState)(null);
	const [pendingCloudBackup, setPendingCloudBackup] = (0, useState)(null);
	const [pendingBrowserMirror, setPendingBrowserMirror] = (0, useState)(null);
	const [cloudActionBusy, setCloudActionBusy] = (0, useState)(false);
	const reconcileInFlightRef = (0, useRef)(false);
	const debouncedCloudPushRef = (0, useRef)(null);
	const initialCachedRestoredRef = (0, useRef)(false);
	const lastLoadedYearRef = (0, useRef)(void 0);
	const loadAll = (0, useCallback)(async (overrideYearId) => {
		const epoch = getLocalCacheEpoch();
		const targetYear = overrideYearId !== void 0 ? overrideYearId : selectedYearId;
		if (!initialCachedRestoredRef.current) {
			const cached = loadOfflineAdminSnapshot(targetYear);
			if (cached) {
				initialCachedRestoredRef.current = true;
				setAcademicYears(cached.academicYears);
				if (cached.selectedYearId && !selectedYearId) {
					lastLoadedYearRef.current = cached.selectedYearId;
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
				if (isClientOffline()) return;
			}
		}
		if (isClientOffline() && initialCachedRestoredRef.current) return;
		try {
			const yrsRes = await apiFetch("/api/admin/academic-years");
			if (epoch !== getLocalCacheEpoch()) return;
			setAcademicYears(yrsRes.academicYears);
			void pruneStaleYearsFromOfflineCaches((yrsRes.academicYears || []).map((y) => y.id));
			const requestedYear = overrideYearId !== void 0 ? overrideYearId : selectedYearId;
			const effectiveYearId = resolveEffectiveSelectedYearId(yrsRes.academicYears, requestedYear);
			if (effectiveYearId !== selectedYearId) {
				lastLoadedYearRef.current = effectiveYearId;
				setSelectedYearId(effectiveYearId);
			}
			const yearQs = effectiveYearId ? `?yearId=${effectiveYearId}` : "";
			const [ov, st, str, ann] = await Promise.all([
				apiFetch(`/api/admin/overview${yearQs}`),
				apiFetch(`/api/admin/students${yearQs}`),
				apiFetch(`/api/admin/structure${yearQs}`),
				apiFetch("/api/admin/announcements")
			]);
			if (epoch !== getLocalCacheEpoch()) return;
			setStats(ov.stats);
			setAlerts(ov.alerts);
			setAuditLogs(ov.auditLogs);
			setStudents(st.students);
			setClasses(str.classes);
			setSections(str.sections);
			setSubjects(str.subjects);
			setExams(str.exams);
			setAnnouncements(ann.announcements);
			if (hasAnyStoredRoleSession()) {
				saveOfflineAdminSnapshot({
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
					announcements: ann.announcements
				}, effectiveYearId);
			}
			if (isManager) {
				Promise.all([listAccountChangeRequests().catch(() => []), apiFetch("/api/admin/teacher-google-requests").then((r) => r.requests || []).catch(() => [])]).then(([studentReqs, staffReqs]) => {
					if (epoch !== getLocalCacheEpoch()) return;
					const studentPending = studentReqs.filter((r) => r.status === "pending").length;
					const staffPending = staffReqs.filter((r) => r.status === "pending").length;
					setPendingAccountRequestsCount(studentPending + staffPending);
				}).catch(() => {});
				apiFetch(`/api/admin/objections${yearQs}`).then((objRes) => {
					if (epoch !== getLocalCacheEpoch()) return;
					const count = (objRes.objections || []).filter((o) => o.status === "pending").length;
					setPendingObjectionsCount(count);
				}).catch(() => {});
			}
		} catch {
			if (epoch !== getLocalCacheEpoch()) return;
			const cached = loadOfflineAdminSnapshot(targetYear);
			if (cached) {
				setAcademicYears(cached.academicYears);
				if (cached.selectedYearId && !selectedYearId) setSelectedYearId(cached.selectedYearId);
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
	}, [
		isManager,
		selectedYearId
	]);
	(0, useEffect)(() => {
		if (lastLoadedYearRef.current === selectedYearId && selectedYearId !== null) return;
		lastLoadedYearRef.current = selectedYearId;
		loadAll();
	}, [selectedYearId, loadAll]);
	(0, useEffect)(() => {
		getStaffAvatarFromFirestore(admin.username).then((url) => {
			if (url) setStaffAvatarUrl(url);
		}).catch(() => {});
	}, [admin.username]);
	(0, useEffect)(() => {
		if (!isManager) return;
		const unsubAuth = onIdTokenChanged(auth, (fbUser) => {
			if (!fbUser || !fbUser.emailVerified) return;
			const epoch = getLocalCacheEpoch();
			Promise.all([
				listAccountChangeRequests().catch(() => []),
				apiFetch("/api/admin/teacher-google-requests").then((r) => r.requests || []).catch(() => [])
			]).then(([studentReqs, staffReqs]) => {
				if (epoch !== getLocalCacheEpoch()) return;
				const studentPending = studentReqs.filter((r) => r.status === "pending").length;
				const staffPending = staffReqs.filter((r) => r.status === "pending").length;
				setPendingAccountRequestsCount(studentPending + staffPending);
			}).catch(() => {});
		});
		return () => unsubAuth();
	}, [isManager]);
	(0, useEffect)(() => {
		const unsubWeekly = subscribeToWeeklySchedules(setWeeklySchedules);
		const unsubExams = subscribeToExamSchedules(setExamSchedules);
		const unsubNotifs = subscribeToNotifications({
			recipientKey: isTeacher ? admin.username : "admin",
			role: isTeacher ? "teacher" : "admin",
			targetKeys: [isTeacher ? `teacher:${admin.username}` : "admin"],
			onNotifications: setNotifications
		});
		const refreshInquiryCount = () => {
			fetchPrivateInquiries(isTeacher ? {
				kind: "teacher",
				role: "teacher",
				fullName: admin.fullName,
				username: admin.username
			} : {
				kind: "management",
				role: admin.role === "supervisor" ? "supervisor" : "owner",
				fullName: admin.fullName,
				username: admin.username
			}).then((list) => {
				setOpenInquiriesCount(list.filter((i) => i.unreadByRecipient || i.unreadForRecipient || i.status === "new").length);
			}).catch(() => {});
		};
		refreshInquiryCount();
		let prevInqTs = "";
		let prevStructTs = "";
		let prevSettingsTs = "";
		const unsubMetaInq = subscribeToSyncMeta((meta) => {
			const nextInqTs = meta.sections?.inquiries || "";
			if (nextInqTs && nextInqTs !== prevInqTs) {
				if (prevInqTs) refreshInquiryCount();
				prevInqTs = nextInqTs;
			}
			const nextStructTs = meta.sections?.structure || "";
			const nextSettingsTs = meta.sections?.settings || "";
			if ((nextStructTs && prevStructTs && nextStructTs !== prevStructTs) || (nextSettingsTs && prevSettingsTs && nextSettingsTs !== prevSettingsTs)) {
				loadAllRef.current();
			}
			if (nextStructTs) prevStructTs = nextStructTs;
			if (nextSettingsTs) prevSettingsTs = nextSettingsTs;
		});
		window.addEventListener("almuntadhar_private_inquiries_changed", refreshInquiryCount);
		return () => {
			unsubWeekly();
			unsubExams();
			unsubNotifs();
			unsubMetaInq();
			window.removeEventListener("almuntadhar_private_inquiries_changed", refreshInquiryCount);
		};
	}, [
		admin.fullName,
		admin.role,
		admin.username,
		isTeacher
	]);
	const { syncing: liveSyncing, syncNow: syncLiveNow } = useRealtimeSync({
		isAdmin: true,
		yearId: selectedYearId,
		onEvent: (0, useCallback)((event) => {
			const isRecentSelfMutation = event.actorUsername === admin.username && Date.now() - lastLocalMutationAtRef.current < 1800;
			loadAll();
			onPublicDataChanged();
			if (!isRecentSelfMutation) {
				setSyncVersion((v) => v + 1);
				setIncomingSyncBanner(event);
			}
		}, [
			admin.username,
			loadAll,
			onPublicDataChanged
		]),
		onSettingsSync: (nextSettings) => {
			onSettingsUpdated(nextSettings);
			onPublicDataChanged();
		}
	});
	const loadAllRef = (0, useRef)(loadAll);
	loadAllRef.current = loadAll;
	const onPublicDataChangedRef = (0, useRef)(onPublicDataChanged);
	onPublicDataChangedRef.current = onPublicDataChanged;
	(0, useEffect)(() => {
		const unsubQueue = subscribeOfflineQueue((count) => {
			setOfflineQueueCount(count);
		});
		registerOfflineAutoSync((synced) => {
			if (synced > 0) {
				loadAllRef.current();
				onPublicDataChangedRef.current();
			}
		});
		return () => {
			unsubQueue();
		};
	}, []);
	const saveLocalMirrorSnapshot = (0, useCallback)(async (allowDetectReset) => {
		try {
			const mirrorRes = await apiFetch("/api/admin/cloud-sync/export-mirror");
			const existingMirror = await loadBrowserRecoveryMirror();
			if (allowDetectReset && mirrorRes.isFreshBaseline && existingMirror && (!existingMirror.isFreshBaseline || existingMirror.studentCount > mirrorRes.studentCount + 1 || existingMirror.recordCount > mirrorRes.recordCount + 5)) {
				setPendingBrowserMirror(existingMirror);
				setCloudState("browser_restore_available");
				return;
			}
			await saveBrowserRecoveryMirror(mirrorRes);
			setPendingBrowserMirror(null);
		} catch {}
	}, []);
	const runCloudReconcile = (0, useCallback)(async (opts) => {
		if (reconcileInFlightRef.current) return;
		reconcileInFlightRef.current = true;
		try {
			const res = await apiFetch("/api/admin/cloud-sync/reconcile", {
				method: "POST",
				body: JSON.stringify({
					autoRestoreIfFresh: opts?.allowAutoRestore !== false,
					pushIfChanged: opts?.pushIfChanged !== false
				})
			});
			if (res.lastSyncedAt) setCloudLastSyncedAt(res.lastSyncedAt);
			if (res.status === "auto_restored") {
				setCloudState("auto_restored");
				setCloudBannerMsg(`تمت استعادة كافة بيانات المدرسة تلقائياً من سحابة Firestore (${res.restoredRecordCount ?? 0} سجل) بعد تحديث أو إعادة تشغيل الخادم.`);
				setPendingCloudBackup(null);
				setPendingBrowserMirror(null);
				await loadAll();
				setSyncVersion((v) => v + 1);
				onPublicDataChanged();
				await saveLocalMirrorSnapshot(false);
				return;
			}
			if (res.status === "cloud_newer_available" && res.cloudMeta) {
				setCloudState("cloud_restore_available");
				setPendingCloudBackup({
					backupId: res.cloudMeta.latestBackupId,
					recordCount: res.cloudMeta.recordCount
				});
				return;
			}
			if (res.status === "pushed" || res.status === "in_sync") {
				setCloudState("cloud_synced");
				setPendingCloudBackup(null);
				await saveLocalMirrorSnapshot(false);
				return;
			}
			if ((await testFirestoreConnection()).ok) {
				setCloudState("cloud_synced");
				setCloudLastSyncedAt((/* @__PURE__ */ new Date()).toISOString());
				setPendingCloudBackup(null);
				await saveLocalMirrorSnapshot(false);
				return;
			}
			setCloudState("browser_only");
			await saveLocalMirrorSnapshot(opts?.allowAutoRestore !== false);
		} catch {
			await saveLocalMirrorSnapshot(false);
		} finally {
			reconcileInFlightRef.current = false;
		}
	}, [
		loadAll,
		onPublicDataChanged,
		saveLocalMirrorSnapshot
	]);
	(0, useEffect)(() => {
		runCloudReconcile({
			allowAutoRestore: true,
			pushIfChanged: true
		});
		const unsubFb = subscribeFirebaseIdToken((token) => {
			if (token) runCloudReconcile({
				allowAutoRestore: true,
				pushIfChanged: true
			});
		});
		const onVisibilityChange = () => {
			if (document.visibilityState === "hidden") {
				const fbToken = getFirebaseIdToken();
				const sessToken = getAdminSessionToken();
				if (fbToken && sessToken) fetch("/api/admin/cloud-sync/push", {
					method: "POST",
					keepalive: true,
					credentials: "same-origin",
					headers: {
						"Content-Type": "application/json",
						Authorization: `Bearer ${sessToken}`,
						"X-Firebase-Id-Token": fbToken
					},
					body: JSON.stringify({ force: false })
				}).catch(() => {});
			}
		};
		document.addEventListener("visibilitychange", onVisibilityChange);
		return () => {
			unsubFb();
			document.removeEventListener("visibilitychange", onVisibilityChange);
			if (debouncedCloudPushRef.current) window.clearTimeout(debouncedCloudPushRef.current);
		};
	}, []);
	(0, useEffect)(() => {
		if (!isManager) return;
		const timer = window.setInterval(async () => {
			const driveToken = getGoogleDriveToken();
			if (!driveToken) return;
			try {
				const status = await apiFetch("/api/admin/data-protection/status");
				if (status.policy.enabled && status.policy.destinations.includes("google_drive") && status.policy.nextScheduledBackupAt && Date.now() >= Date.parse(status.policy.nextScheduledBackupAt)) await apiFetch("/api/admin/drive-backup/upload", {
					method: "POST",
					headers: { "X-Google-Access-Token": driveToken },
					body: JSON.stringify({})
				});
			} catch {}
		}, 3e5);
		return () => window.clearInterval(timer);
	}, [isManager]);
	const handleManualQueueSync = async () => {
		setSyncingQueue(true);
		try {
			if ((await flushOfflineQueue()).synced > 0) {
				await loadAll();
				onPublicDataChanged();
			}
		} finally {
			setSyncingQueue(false);
		}
	};
	const handleManualFullSync = async () => {
		await Promise.all([syncLiveNow(), loadAll()]);
		await runCloudReconcile({
			allowAutoRestore: false,
			pushIfChanged: true
		});
		setSyncVersion((v) => v + 1);
		onPublicDataChanged();
	};
	const handleDataChanged = async (opts) => {
		lastLocalMutationAtRef.current = Date.now();
		if (!opts?.silent) {
			await loadAll();
			onPublicDataChanged();
		}
		if (debouncedCloudPushRef.current) window.clearTimeout(debouncedCloudPushRef.current);
		debouncedCloudPushRef.current = window.setTimeout(() => {
			runCloudReconcile({
				allowAutoRestore: false,
				pushIfChanged: true
			});
		}, 5e3);
	};
	const handleEnableCloudGoogleSync = async () => {
		setCloudActionBusy(true);
		try {
			await googleAdminGateSignIn();
			await runCloudReconcile({
				allowAutoRestore: true,
				pushIfChanged: true
			});
			setCloudBannerMsg("تم تفعيل الربط الداخلي مع Google وحفظ البيانات سحابياً تلقائياً.");
		} catch {
			setCloudBannerMsg("تعذر إتمام الربط مع Google حالياً — الحفظ المحلي التلقائي لا يزال يعمل لحماية البيانات.");
		} finally {
			setCloudActionBusy(false);
		}
	};
	const handleRestoreFromCloudBanner = async () => {
		if (!pendingCloudBackup) return;
		setCloudActionBusy(true);
		try {
			const res = await apiFetch("/api/admin/cloud-sync/restore-firestore", {
				method: "POST",
				body: JSON.stringify({
					backupId: pendingCloudBackup.backupId,
					confirmed: true
				})
			});
			setPendingCloudBackup(null);
			setCloudState("auto_restored");
			setCloudBannerMsg(`تمت استعادة بيانات المدرسة من سحابة Firestore بنجاح (${res.restoredRecordCount} سجل).`);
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
			const res = await apiFetch("/api/admin/cloud-sync/restore-mirror", {
				method: "POST",
				body: JSON.stringify({
					payloadBase64: pendingBrowserMirror.payloadBase64,
					expectedChecksum: pendingBrowserMirror.checksum,
					confirmed: true
				})
			});
			setPendingBrowserMirror(null);
			setCloudState("browser_only");
			setCloudBannerMsg(`تمت استعادة البيانات المحفوظة من ذاكرة المتصفح (${res.restoredRecordCount} سجل) بنجاح.`);
			await loadAll();
			setSyncVersion((v) => v + 1);
			onPublicDataChanged();
			await runCloudReconcile({
				allowAutoRestore: false,
				pushIfChanged: true
			});
		} finally {
			setCloudActionBusy(false);
		}
	};
	const effectiveYearId = resolveEffectiveSelectedYearId(academicYears, selectedYearId);
	const selectedYearObj = academicYears.find((y) => y.id === effectiveYearId) ?? null;
	const yearPermissions = getAcademicYearPermissions({
		year: selectedYearObj,
		role: admin.role
	});
	const isArchivedTeacherView = Boolean(isTeacher && yearPermissions.isReadOnly && selectedYearObj);
	const unreadNotificationsCount = (0, useMemo)(() => countUnreadNotifications(notifications), [notifications]);
	(0, useEffect)(() => {
		setNotificationsHandler({
			unreadCount: unreadNotificationsCount,
			onOpen: () => setNotificationsOpen(true)
		});
		return () => setNotificationsHandler(null);
	}, [setNotificationsHandler, unreadNotificationsCount]);
	(0, useEffect)(() => {
		setAcademicYearHandler({
			years: academicYears,
			selectedYearId,
			onSelectYear: (id) => setSelectedYearId(id)
		});
		return () => setAcademicYearHandler(null);
	}, [setAcademicYearHandler, academicYears, selectedYearId]);
	(0, useEffect)(() => {
		setOverrideAcademicYearId(effectiveYearId);
		return () => setOverrideAcademicYearId(void 0);
	}, [effectiveYearId, setOverrideAcademicYearId]);
	const selectMainSection = (0, useCallback)((section) => {
		if (!canAccessMainSection(admin, section)) return;
		const enteringNewSection = section !== activeSection;
		setActiveSection(section);
		if (section === "home") setHomeSubTab("feed");
		if (section === "administration") {
			setAdminFocused(false);
		}
		if (section === "grades") {
			if (enteringNewSection) {
				setGradesSubTab("grades");
			}
			setGradesFocused(false);
		}
		window.scrollTo({ top: 0, behavior: "instant" });
	}, [admin, activeSection]);
	const navigateWithTarget = (0, useCallback)((target) => {
		const resolved = resolveAdminNavigationTarget(target, admin);
		if (!resolved) return;
		setActiveSection(resolved.section);
		if (resolved.section === "home") {
			setHomeSubTab(resolved.homeSub ?? "feed");
		}
		if (resolved.section === "administration") {
			if (resolved.adminSub) {
				setAdminSubTab(resolved.adminSub);
				setAdminFocused(target !== "administration" && visibleAdminSubsections.length > 1);
			} else {
				setAdminFocused(false);
			}
		}
		if (resolved.section === "grades") {
			setGradesSubTab(resolved.gradesSub ?? "grades");
			setGradesFocused(target !== "grades" && target !== "grades_hub");
		}
		window.scrollTo({ top: 0, behavior: "instant" });
	}, [admin, visibleAdminSubsections.length]);
	(0, useEffect)(() => {
		const recipientKey = isTeacher ? admin.username : "admin";
		const role = isTeacher ? "teacher" : "admin";
		syncPushNotificationsIfPermitted({
			recipientKey,
			role,
			targetKeys: [isTeacher ? `teacher:${admin.username}` : "admin"]
		});
		return setupForegroundPushListener({
			recipientKey,
			role,
			onNotificationClick: ({ navigationTarget }) => {
				if (navigationTarget) navigateWithTarget(navigationTarget);
			}
		});
	}, [
		admin.username,
		isTeacher,
		navigateWithTarget
	]);
	const sectionBadges = (0, useMemo)(() => {
		const homeTotal = unreadNotificationsCount + openInquiriesCount;
		return {
			home: homeTotal > 0 ? homeTotal : void 0,
			administration: pendingAccountRequestsCount > 0 ? pendingAccountRequestsCount : void 0,
			grades: pendingObjectionsCount > 0 ? pendingObjectionsCount : void 0
		};
	}, [
		openInquiriesCount,
		pendingAccountRequestsCount,
		pendingObjectionsCount,
		unreadNotificationsCount
	]);
	const homeFeedActor = (0, useMemo)(() => (isTeacher ? {
		kind: "teacher",
		role: "teacher",
		username: admin.username,
		fullName: admin.fullName,
		assignments: admin.assignments
	} : {
		kind: "management",
		role: admin.role === "supervisor" ? "supervisor" : "owner",
		username: admin.username,
		fullName: admin.fullName
	}), [isTeacher, admin.role, admin.username, admin.fullName, admin.assignments]);
	const settingsCurrentAdmin = (0, useMemo)(() => ({
		...admin,
		avatarUrl: staffAvatarUrl
	}), [admin, staffAvatarUrl]);
	const roleLabel = isOwner ? "المدير" : isTeacher ? "الأستاذ (مدرس مادة)" : "معاون المدير (صلاحيات مخصصة)";
	const activeSectionMeta = MAIN_SECTION_META[activeSection];
	const activeSubLabel = (0, useMemo)(() => {
		if (activeSection === "home") {
			if (homeSubTab === "communication") return isTeacher ? "التواصل والاستفسارات مع طلبتي" : "التواصل واستفسارات الطلبة";
			return isTeacher ? "نشر ومتابعة التبليغات ضمن صفوفي" : "المنشورات والتبليغات الموجهة";
		}
		if (activeSection === "administration") {
			return ADMINISTRATION_SUBSECTION_META[adminSubTab]?.label ?? "";
		}
		if (activeSection === "students") {
			return "سجلات الطلبة والملفات";
		}
		if (activeSection === "schedules") {
			return "الجدول الأسبوعي وجداول الامتحانات للصفوف المسندة";
		}
		if (activeSection === "grades") {
			if (gradesSubTab === "daily_evaluation") return "التقييم اليومي";
			if (gradesSubTab === "control") return "قسم الكونترول والباركود";
			if (gradesSubTab === "group_results") return isTeacher ? "البطاقات والقوائم" : "قوائم النتائج والبطاقات";
			if (gradesSubTab === "objections") return "مراجعة الاعتراضات";
			return isTeacher ? "الدرجات والنتائج" : "الدرجات والإعفاء والاستيراد";
		}
		return "رصد 6 دروس يومية وإنذارات الغياب";
	}, [
		activeSection,
		adminSubTab,
		gradesSubTab,
		homeSubTab,
		isTeacher
	]);
	const focusedHeaderMeta = (0, useMemo)(() => {
		if (!isFocusedFullScreen) return null;
		if (activeSection === "grades") {
			const meta = GRADES_SUBTAB_META[gradesSubTab] || GRADES_SUBTAB_META.grades;
			return {
				backLabel: "أقسام الدرجات",
				onBack: () => {
					setGradesFocused(false);
					window.scrollTo({ top: 0, behavior: "instant" });
				},
				title: meta.label,
				parentLabel: "الدرجات والتحصيل الدراسي",
				icon: meta.icon,
				tone: meta.tone,
				badge: gradesSubTab === "objections" && pendingObjectionsCount > 0 ? pendingObjectionsCount : void 0,
				backBadge: gradesSubTab !== "objections" && pendingObjectionsCount > 0 ? pendingObjectionsCount : void 0,
				testId: "grades-focused-back"
			};
		}
		const adminMeta = ADMINISTRATION_SUBSECTION_META[adminSubTab];
		if (!adminMeta) return null;
		return {
			backLabel: "أقسام الإدارة",
			onBack: () => {
				setAdminFocused(false);
				window.scrollTo({ top: 0, behavior: "instant" });
			},
			title: adminMeta.label,
			parentLabel: "الإدارة",
			icon: ADMIN_SUBSECTION_ICONS[adminSubTab] || Building2,
			tone: ADMIN_SUBSECTION_TONES[adminSubTab] || "navy",
			badge: adminSubTab === "account_requests" && pendingAccountRequestsCount > 0 ? pendingAccountRequestsCount : void 0,
			backBadge: adminSubTab !== "account_requests" && pendingAccountRequestsCount > 0 ? pendingAccountRequestsCount : void 0,
			testId: "admin-focused-back"
		};
	}, [
		activeSection,
		adminSubTab,
		gradesSubTab,
		isFocusedFullScreen,
		pendingAccountRequestsCount,
		pendingObjectionsCount
	]);
	return /* @__PURE__ */ _jsxs("div", {
		className: `${isFocusedFullScreen ? "min-h-screen" : "min-h-[calc(100vh-8rem)]"} bg-[#F8FAFC] dark:bg-[#071224] flex flex-col lg:flex-row print:block print:bg-white print:min-h-0 transition-colors`,
		children: [
			!isFocusedFullScreen && /* @__PURE__ */ _jsxs("aside", {
				className: "no-print hidden lg:flex w-[244px] bg-[#0B1F3A] text-slate-200 shrink-0 flex-col justify-between border-l border-slate-800",
				children: [/* @__PURE__ */ _jsxs("div", {
					className: "p-3 pb-6 space-y-4 overflow-y-auto",
					children: [/* @__PURE__ */ _jsxs("div", {
						className: "pb-3 border-b border-white/10 space-y-0.5",
						children: [
							/* @__PURE__ */ _jsx("p", {
								className: "text-[11px] font-bold text-[#E3B946]",
								children: roleLabel
							}),
							/* @__PURE__ */ _jsx("p", {
								className: "font-display text-sm font-bold text-white truncate",
								children: admin.fullName
							}),
							/* @__PURE__ */ _jsx("p", {
								dir: "ltr",
								className: "font-mono text-[11px] text-slate-400 truncate text-right",
								children: admin.username
							})
						]
					}), /* @__PURE__ */ _jsx("nav", {
						"aria-label": "الأقسام الرئيسية للوحة التحكم",
						className: "space-y-1",
						children: visibleMainSections.map((sec) => {
							const Icon = MAIN_SECTION_ICONS[sec.id];
							const isActive = activeSection === sec.id;
							const badge = sectionBadges[sec.id];
							return /* @__PURE__ */ _jsxs("button", {
								type: "button",
								"aria-current": isActive ? "page" : void 0,
								onClick: () => selectMainSection(sec.id),
								className: `group h-[42px] w-full flex items-center justify-between gap-2 px-2.5 rounded-lg text-[13px] font-bold transition-colors cursor-pointer text-right ${isActive ? "bg-[#1E4E8C] text-white ring-1 ring-[#C59B27]/50" : "text-slate-300 hover:bg-white/8 hover:text-white"}`,
								children: [/* @__PURE__ */ _jsxs("span", {
									className: "flex items-center gap-2.5 min-w-0",
									children: [/* @__PURE__ */ _jsx("span", {
										className: `w-7 h-7 rounded-md flex items-center justify-center shrink-0 transition-colors ${isActive ? "bg-[#C59B27] text-[#0B1F3A]" : "bg-white/8 text-slate-300 group-hover:text-white"}`,
										children: /* @__PURE__ */ _jsx(Icon, { className: "w-3.5 h-3.5" })
									}), /* @__PURE__ */ _jsx("span", {
										className: "truncate",
										children: sec.label
									})]
								}), Boolean(badge && badge > 0) && /* @__PURE__ */ _jsx("span", {
									className: "min-w-[18px] h-[18px] px-1 rounded-full bg-rose-600 text-white text-[10px] font-bold inline-flex items-center justify-center tabular-nums shrink-0",
									children: badge
								})]
							}, sec.id);
						})
					})]
				}), /* @__PURE__ */ _jsxs("div", {
					className: "p-3 border-t border-white/10 space-y-1.5",
					children: [/* @__PURE__ */ _jsx("button", {
						type: "button",
						onClick: onViewPublic,
						className: "h-[38px] w-full px-3 text-xs font-bold text-slate-200 bg-white/5 hover:bg-white/10 rounded-lg text-center cursor-pointer transition-colors",
						children: "معاينة البوابة العامة"
					}), /* @__PURE__ */ _jsxs("button", {
						type: "button",
						onClick: onLogout,
						className: "h-[38px] w-full flex items-center justify-center gap-1.5 px-3 text-xs font-bold text-red-200 bg-red-950/40 hover:bg-red-900/50 rounded-lg cursor-pointer transition-colors",
						children: [/* @__PURE__ */ _jsx(LogOut, { className: "w-3.5 h-3.5" }), /* @__PURE__ */ _jsx("span", { children: "تسجيل الخروج الآمن" })]
					})]
				})]
			}),
			/* @__PURE__ */ _jsxs("div", {
				className: "flex-1 min-w-0 flex flex-col",
				children: [
					focusedHeaderMeta && /* @__PURE__ */ _jsx(FocusedSubSectionBar, { ...focusedHeaderMeta }),
					!isFocusedFullScreen && /* @__PURE__ */ _jsxs("header", {
						className: "no-print bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-3 sm:px-5 py-2.5 flex flex-wrap items-center justify-between gap-2.5",
						children: [/* @__PURE__ */ _jsx("div", {
							className: "flex items-center gap-3 min-w-0",
							children: /* @__PURE__ */ _jsxs("div", {
								className: "min-w-0",
								children: [/* @__PURE__ */ _jsxs("p", {
									className: "text-[11px] font-semibold text-slate-500 dark:text-slate-400 truncate",
									children: [settings.schoolName, selectedYearObj ? ` · ${selectedYearObj.name}` : ""]
								}), /* @__PURE__ */ _jsxs("h1", {
									className: "font-display text-base sm:text-xl font-extrabold text-[#0B1F3A] dark:text-white truncate",
									children: [activeSectionMeta.label, activeSubLabel && /* @__PURE__ */ _jsxs(Fragment, { children: [/* @__PURE__ */ _jsx("span", {
										className: "text-slate-400 font-normal mx-1.5 text-sm",
										children: "·"
									}), /* @__PURE__ */ _jsx("span", {
										className: "text-[#1E4E8C] dark:text-[#F6E29D] text-sm sm:text-base font-bold",
										children: activeSubLabel
									})] })]
								})]
							})
						}), /* @__PURE__ */ _jsxs("div", {
							className: "flex flex-wrap items-center gap-2",
							children: [
								cloudState === "cloud_synced" || cloudState === "auto_restored" ? /* @__PURE__ */ _jsxs("button", {
									type: "button",
									disabled: liveSyncing,
									onClick: handleManualFullSync,
									title: cloudLastSyncedAt ? `متزامن سحابياً (${cloudLastSyncedAt.slice(0, 19).replace("T", " ")}) — انقر للتحديث` : "متزامن سحابياً — انقر للتحديث",
									"aria-label": "مزامنة وتحديث البيانات",
									className: "min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 bg-emerald-50 dark:bg-emerald-950/40 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 border border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200 text-xs font-bold rounded-lg transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap",
									children: [
										/* @__PURE__ */ _jsx(Cloud, { className: "w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400 shrink-0" }),
										/* @__PURE__ */ _jsx(RefreshCw, { className: `w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400 ${liveSyncing ? "animate-spin" : ""}` }),
										/* @__PURE__ */ _jsx("span", {
											className: "hidden sm:inline",
											children: liveSyncing ? "جاري المزامنة..." : "متزامن"
										})
									]
								}) : /* @__PURE__ */ _jsxs(Fragment, { children: [/* @__PURE__ */ _jsxs("button", {
									type: "button",
									disabled: cloudActionBusy,
									onClick: handleEnableCloudGoogleSync,
									"aria-label": "ربط Google السحابي",
									className: "min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 border border-slate-300 dark:border-slate-700 text-[#0B1F3A] dark:text-slate-100 text-xs font-bold rounded-lg transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap",
									children: [/* @__PURE__ */ _jsx(CloudOff, { className: "w-3.5 h-3.5 text-[#1E4E8C] dark:text-[#C59B27] shrink-0" }), /* @__PURE__ */ _jsx("span", {
										className: "hidden md:inline",
										children: cloudActionBusy ? "جاري الربط..." : "ربط السحابة"
									})]
								}), /* @__PURE__ */ _jsxs("button", {
									type: "button",
									disabled: liveSyncing,
									onClick: handleManualFullSync,
									"aria-label": "مزامنة البيانات الآن",
									className: "min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 border border-slate-300 dark:border-slate-700 text-[#0B1F3A] dark:text-slate-100 text-xs font-bold rounded-lg transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap",
									children: [/* @__PURE__ */ _jsx(RefreshCw, { className: `w-3.5 h-3.5 text-[#1E4E8C] dark:text-[#C59B27] ${liveSyncing ? "animate-spin" : ""}` }), /* @__PURE__ */ _jsx("span", {
										className: "hidden sm:inline",
										children: liveSyncing ? "مزامنة..." : "تحديث"
									})]
								})] }),
								/* @__PURE__ */ _jsx("button", {
									type: "button",
									onClick: onLogout,
									title: "تسجيل الخروج",
									"aria-label": "تسجيل الخروج",
									className: "lg:hidden min-h-[38px] inline-flex items-center gap-1.5 px-2.5 py-1.5 bg-red-50 dark:bg-red-950/40 hover:bg-red-100 dark:hover:bg-red-900/50 border border-red-200 dark:border-red-800 text-red-700 dark:text-red-300 text-xs font-bold rounded-lg cursor-pointer",
									children: /* @__PURE__ */ _jsx(LogOut, { className: "w-4 h-4" })
								})
							]
						})]
					}),
					cloudBannerMsg && /* @__PURE__ */ _jsxs("div", {
						role: "status",
						className: "no-print mx-4 sm:mx-6 lg:mx-8 mt-4 p-3.5 rounded-xl bg-emerald-50 border border-emerald-300 flex flex-wrap items-center justify-between gap-3 text-xs sm:text-sm text-emerald-950",
						children: [/* @__PURE__ */ _jsxs("div", {
							className: "flex items-center gap-2",
							children: [/* @__PURE__ */ _jsx(ShieldCheck, { className: "w-4 h-4 text-emerald-700 shrink-0" }), /* @__PURE__ */ _jsx("span", {
								className: "font-bold",
								children: cloudBannerMsg
							})]
						}), /* @__PURE__ */ _jsx("button", {
							type: "button",
							onClick: () => setCloudBannerMsg(null),
							"aria-label": "إغلاق إشعار الاستعادة",
							className: "p-1 text-emerald-700 hover:text-emerald-950 rounded cursor-pointer",
							children: /* @__PURE__ */ _jsx(X, { className: "w-4 h-4" })
						})]
					}),
					pendingCloudBackup && /* @__PURE__ */ _jsxs("div", {
						role: "alert",
						className: "no-print mx-4 sm:mx-6 lg:mx-8 mt-4 p-4 rounded-xl bg-amber-50 border border-amber-300 flex flex-wrap items-center justify-between gap-3 text-xs sm:text-sm text-amber-950",
						children: [/* @__PURE__ */ _jsxs("div", {
							className: "flex items-center gap-2.5",
							children: [/* @__PURE__ */ _jsx(Cloud, { className: "w-4 h-4 text-amber-800 shrink-0" }), /* @__PURE__ */ _jsxs("span", { children: [
								/* @__PURE__ */ _jsx("strong", { children: "تتوفر نسخة سحابية أحدث في Firestore:" }),
								" تحتوي على",
								" ",
								/* @__PURE__ */ _jsx("strong", {
									className: "tabular-nums",
									children: pendingCloudBackup.recordCount
								}),
								" سجل محفوظ."
							] })]
						}), isManager && /* @__PURE__ */ _jsxs("div", {
							className: "flex items-center gap-2",
							children: [/* @__PURE__ */ _jsxs("button", {
								type: "button",
								disabled: cloudActionBusy,
								onClick: handleRestoreFromCloudBanner,
								className: "min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white text-xs font-bold rounded-lg cursor-pointer disabled:opacity-50",
								children: [/* @__PURE__ */ _jsx(RotateCcw, { className: "w-3.5 h-3.5 text-[#C59B27]" }), /* @__PURE__ */ _jsx("span", { children: cloudActionBusy ? "جاري الاستعادة..." : "استعادة نسخة السحابة الآن" })]
							}), /* @__PURE__ */ _jsx("button", {
								type: "button",
								onClick: () => setPendingCloudBackup(null),
								className: "px-2.5 py-1.5 text-xs font-bold text-slate-600 hover:text-[#0B1F3A] cursor-pointer",
								children: "تجاهل"
							})]
						})]
					}),
					pendingBrowserMirror && !pendingCloudBackup && /* @__PURE__ */ _jsxs("div", {
						role: "alert",
						className: "no-print mx-4 sm:mx-6 lg:mx-8 mt-4 p-4 rounded-xl bg-amber-50 border-2 border-amber-400 flex flex-wrap items-center justify-between gap-3 text-xs sm:text-sm text-amber-950",
						children: [/* @__PURE__ */ _jsxs("div", {
							className: "space-y-1",
							children: [/* @__PURE__ */ _jsx("p", {
								className: "font-extrabold",
								children: "تمت إعادة ضبط خادم التشغيل بعد تحديث التطبيق — ولكن بياناتك محفوظة في متصفحك!"
							}), /* @__PURE__ */ _jsxs("p", {
								className: "text-xs",
								children: [
									"تتوفر نسخة احتياطية محلية محفوظة تلقائياً في المتصفح بتاريخ",
									" ",
									/* @__PURE__ */ _jsx("span", {
										dir: "ltr",
										className: "font-mono font-bold",
										children: pendingBrowserMirror.updatedAt.slice(0, 16).replace("T", " ")
									}),
									" ",
									"وتشمل ",
									/* @__PURE__ */ _jsx("strong", {
										className: "tabular-nums",
										children: pendingBrowserMirror.studentCount
									}),
									" طالب و",
									/* @__PURE__ */ _jsxs("strong", {
										className: "tabular-nums",
										children: [" ", pendingBrowserMirror.gradeCount]
									}),
									" درجة (",
									pendingBrowserMirror.recordCount,
									" سجل)."
								]
							})]
						}), isManager && /* @__PURE__ */ _jsxs("div", {
							className: "flex flex-wrap items-center gap-2",
							children: [/* @__PURE__ */ _jsxs("button", {
								type: "button",
								disabled: cloudActionBusy,
								onClick: handleRestoreFromBrowserMirror,
								className: "min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white text-xs font-bold rounded-lg cursor-pointer disabled:opacity-50",
								children: [/* @__PURE__ */ _jsx(RotateCcw, { className: "w-3.5 h-3.5 text-[#C59B27]" }), /* @__PURE__ */ _jsx("span", { children: cloudActionBusy ? "جاري الاستعادة..." : "استعادة بياناتي الآن" })]
							}), /* @__PURE__ */ _jsxs("button", {
								type: "button",
								disabled: cloudActionBusy,
								onClick: handleEnableCloudGoogleSync,
								className: "min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 bg-white hover:bg-slate-100 border border-slate-300 text-[#0B1F3A] text-xs font-bold rounded-lg cursor-pointer",
								children: [/* @__PURE__ */ _jsx(Cloud, { className: "w-3.5 h-3.5 text-[#1E4E8C]" }), /* @__PURE__ */ _jsx("span", { children: "ربط Google للحفظ السحابي التلقائي" })]
							})]
						})]
					}),
					incomingSyncBanner && /* @__PURE__ */ _jsxs("div", {
						role: "status",
						className: "no-print mx-4 sm:mx-6 lg:mx-8 mt-4 p-3.5 rounded-xl bg-blue-50 border border-blue-200 flex flex-wrap items-center justify-between gap-3 text-xs sm:text-sm text-[#0B1F3A]",
						children: [/* @__PURE__ */ _jsxs("div", {
							className: "flex items-center gap-2",
							children: [/* @__PURE__ */ _jsx(CircleCheck, { className: "w-4 h-4 text-[#1E4E8C] shrink-0" }), /* @__PURE__ */ _jsxs("span", { children: [
								/* @__PURE__ */ _jsxs("strong", { children: [
									"تحديث متزامن (",
									formatSyncCategoryArabic(incomingSyncBanner.category),
									"):"
								] }),
								" ",
								incomingSyncBanner.summary,
								" — بواسطة",
								" ",
								/* @__PURE__ */ _jsxs("strong", { children: [
									incomingSyncBanner.actorName || incomingSyncBanner.actorUsername,
									" (",
									formatSyncActorRoleArabic(incomingSyncBanner.actorRole),
									")"
								] })
							] })]
						}), /* @__PURE__ */ _jsx("button", {
							type: "button",
							onClick: () => setIncomingSyncBanner(null),
							"aria-label": "إغلاق إشعار المزامنة",
							className: "p-1 text-slate-500 hover:text-[#0B1F3A] rounded cursor-pointer",
							children: /* @__PURE__ */ _jsx(X, { className: "w-4 h-4" })
						})]
					}),
					offlineQueueCount > 0 && /* @__PURE__ */ _jsxs("div", {
						className: "no-print mx-4 sm:mx-6 lg:mx-8 mt-4 p-3.5 rounded-xl bg-amber-50 border border-amber-300 flex flex-wrap items-center justify-between gap-3 text-xs sm:text-sm text-amber-950",
						children: [/* @__PURE__ */ _jsxs("div", {
							className: "flex items-center gap-2",
							children: [/* @__PURE__ */ _jsx(WifiOff, { className: "w-4 h-4 text-amber-800 shrink-0" }), /* @__PURE__ */ _jsxs("span", { children: [
								"يوجد ",
								/* @__PURE__ */ _jsx("strong", {
									className: "tabular-nums",
									children: offlineQueueCount
								}),
								" عملية محفوظة محلياً دون إنترنت وبانتظار المزامنة مع الخادم."
							] })]
						}), /* @__PURE__ */ _jsxs("button", {
							type: "button",
							disabled: syncingQueue,
							onClick: handleManualQueueSync,
							className: "min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white text-xs font-bold rounded-lg cursor-pointer disabled:opacity-50",
							children: [/* @__PURE__ */ _jsx(RefreshCw, { className: `w-3.5 h-3.5 ${syncingQueue ? "animate-spin" : ""}` }), /* @__PURE__ */ _jsx("span", { children: syncingQueue ? "جاري المزامنة..." : "مزامنة الآن" })]
						})]
					}),
					isArchivedTeacherView && /* @__PURE__ */ _jsxs("div", {
						role: "status",
						"data-testid": "teacher-archived-year-banner",
						className: "no-print mx-4 sm:mx-6 lg:mx-8 mt-4 p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 flex flex-wrap items-center justify-between gap-3 text-xs sm:text-sm text-amber-950 dark:text-amber-200",
						children: [/* @__PURE__ */ _jsxs("div", {
							className: "flex items-center gap-2.5",
							children: [/* @__PURE__ */ _jsx(ShieldCheck, { className: "w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0" }), /* @__PURE__ */ _jsxs("span", { children: [
								/* @__PURE__ */ _jsxs("strong", { children: [
									"عام دراسي مؤرشف (",
									selectedYearObj?.name,
									") — للعرض فقط:"
								] }),
								" يمكنك الاطلاع على درجات وسجلات وتقييمات هذا العام، بينما الإضافة والتعديل والنشر والرد متاحة في العام الحالي فقط."
							] })]
						})]
					}),
					/* @__PURE__ */ _jsxs("main", {
						className: `${isFocusedFullScreen ? "p-2.5 sm:p-4 lg:p-5 pb-8" : "p-3 sm:p-4 lg:p-5 pb-20 lg:pb-6"} flex-1 w-full min-w-0 print:p-0`,
						children: [
							activeSection === "administration" && canAccessMainSection(admin, "administration") && (visibleAdminSubsections.length > 1 && !adminFocused ? /* @__PURE__ */ _jsx(SubSectionHubGrid, {
								title: "أقسام الإدارة",
								subtitle: "اختر قسماً فرعياً لفتحه منفرداً على كامل الشاشة",
								ariaLabel: "أقسام الإدارة",
								testIdPrefix: "admin-hub-card",
								selectedId: adminSubTab,
								onSelect: (nextId) => {
									setAdminSubTab(nextId);
									setAdminFocused(true);
									window.scrollTo({ top: 0, behavior: "instant" });
								},
								items: visibleAdminSubsections.map((sub) => ({
									id: sub.id,
									label: sub.shortLabel || sub.label,
									description: sub.description,
									icon: ADMIN_SUBSECTION_ICONS[sub.id],
									tone: ADMIN_SUBSECTION_TONES[sub.id] || "navy",
									badge: sub.id === "account_requests" && pendingAccountRequestsCount > 0 ? pendingAccountRequestsCount : void 0
								}))
							}) : /* @__PURE__ */ _jsxs("div", {
								className: "space-y-3",
								children: [
									/* @__PURE__ */ _jsxs(Fragment, { children: [
									adminSubTab === "general_settings" && canAccessAdminSubsection(admin, "general_settings") && /* @__PURE__ */ _jsx(SettingsAndUsersTab, {
										currentAdmin: settingsCurrentAdmin,
										settings,
										onAdminUpdated: (next) => {
											if (next.avatarUrl !== void 0) setStaffAvatarUrl(next.avatarUrl ?? null);
											onAdminUpdated?.(next);
										},
										onSettingsUpdated: (next) => {
											onSettingsUpdated(next);
											onPublicDataChanged();
										},
										onFullDataRestored: () => {
											handleDataChanged();
											loadAll();
										}
									}),
									adminSubTab === "operations_log" && canAccessAdminSubsection(admin, "operations_log") && /* @__PURE__ */ _jsx(OperationsLogTab, {
										admin,
										auditLogs,
										onRefresh: loadAll
									}),
									adminSubTab === "school_structure" && canAccessAdminSubsection(admin, "school_structure") && /* @__PURE__ */ _jsx(StructureTab, {
										classes,
										sections,
										subjects,
										exams,
										academicYears,
										selectedYearId,
										onSelectYear: (nextId) => {
											setSelectedYearId(nextId);
										},
										canManage: isManager || admin.permissions.manageStructure,
										onChanged: handleDataChanged
									}),
									adminSubTab === "teachers_staff" && canAccessAdminSubsection(admin, "teachers_staff") && /* @__PURE__ */ _jsx(TeachersAndUsersTab, {
										currentAdmin: admin,
										classes,
										sections,
										subjects,
										selectedYearId,
										sectionMode: "teachers"
									}),
									adminSubTab === "admins_permissions" && canAccessAdminSubsection(admin, "admins_permissions") && /* @__PURE__ */ _jsx(TeachersAndUsersTab, {
										currentAdmin: admin,
										classes,
										sections,
										subjects,
										selectedYearId,
										sectionMode: "supervisors"
									}),
									adminSubTab === "weekly_schedules" && canAccessAdminSubsection(admin, "weekly_schedules") && /* @__PURE__ */ _jsx(SchedulesHubTab, {
										currentAdmin: admin,
										classes,
										sections,
										subjects,
										exams,
										students,
										selectedYearId,
										settings,
										lockedSubTab: "weekly"
									}),
									adminSubTab === "exam_schedules" && canAccessAdminSubsection(admin, "exam_schedules") && /* @__PURE__ */ _jsx(SchedulesHubTab, {
										currentAdmin: admin,
										classes,
										sections,
										subjects,
										exams,
										students,
										selectedYearId,
										settings,
										lockedSubTab: "exams"
									}),
									adminSubTab === "account_requests" && canAccessAdminSubsection(admin, "account_requests") && /* @__PURE__ */ _jsx(AccountRequestsTab, {
										currentAdmin: admin,
										onPendingCountChanged: setPendingAccountRequestsCount
									})
								] })]
							})),
							activeSection === "students" && canAccessMainSection(admin, "students") && /* @__PURE__ */ _jsx(StudentsTab, {
								currentAdmin: admin,
								students,
								classes,
								sections,
								exams,
								selectedYearId,
								canManage: isManager || admin.permissions.manageStudents,
								onStudentDeleted: (deletedStudent) => {
									setStudents((prev) => prev.filter((s) => s.id !== deletedStudent.id));
									setStats((prev) => prev ? {
										...prev,
										totalStudents: Math.max(0, prev.totalStudents - 1)
									} : prev);
								},
								onChanged: handleDataChanged
							}),
							activeSection === "schedules" && canAccessMainSection(admin, "schedules") && isTeacher && /* @__PURE__ */ _jsx(TeacherSchedulesView, {
								currentAdmin: admin,
								classes,
								sections,
								subjects,
								selectedYearId,
								settings,
								weeklySchedules,
								examSchedules
							}),
							activeSection === "grades" && canAccessMainSection(admin, "grades") && /* @__PURE__ */ _jsx(GradesHubTab, {
								currentAdmin: admin,
								classes,
								sections,
								subjects,
								exams,
								students,
								settings,
								selectedYearId,
								selectedYear: selectedYearObj,
								isReadOnlyArchiveYear: isArchivedTeacherView,
								syncVersion,
								initialSubTab: gradesSubTab,
								pendingObjectionsCount,
								focused: gradesFocused,
								hideFocusedBar: true,
								onFocusedChange: setGradesFocused,
								onPendingObjectionsChange: setPendingObjectionsCount,
								onSubTabChange: setGradesSubTab,
								onChanged: handleDataChanged
							}),
							activeSection === "attendance" && canAccessMainSection(admin, "attendance") && /* @__PURE__ */ _jsx(AttendanceTab, {
								classes,
								sections,
								selectedYearId,
								selectedYear: selectedYearObj,
								settings,
								canEdit: isManager || admin.permissions.manageStudents,
								canPublish: isManager || admin.permissions.publishGrades,
								canConfigure: isManager || admin.permissions.manageSettings || admin.permissions.manageStudents,
								syncVersion,
								onChanged: handleDataChanged
							}),
							activeSection === "home" && canAccessMainSection(admin, "home") && (homeSubTab === "communication" ? /* @__PURE__ */ _jsxs("div", {
								className: "space-y-3",
								children: [/* @__PURE__ */ _jsxs("div", {
									className: "flex items-center justify-between gap-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl px-3.5 py-2.5 shadow-2xs",
									children: [/* @__PURE__ */ _jsxs("button", {
										type: "button",
										"data-testid": "home-communication-back",
										onClick: () => setHomeSubTab("feed"),
										className: "min-h-[42px] inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 hover:bg-[#0B1F3A] hover:text-white text-[#0B1F3A] dark:text-slate-100 border border-slate-200 dark:border-slate-700 text-xs sm:text-sm font-extrabold transition-colors cursor-pointer whitespace-nowrap",
										children: [/* @__PURE__ */ _jsx(ArrowRight, { className: "w-4 h-4 shrink-0" }), /* @__PURE__ */ _jsx("span", { children: "العودة إلى الرئيسية" })]
									}), /* @__PURE__ */ _jsxs("div", {
										className: "inline-flex items-center gap-2 text-xs sm:text-sm font-extrabold text-[#0B1F3A] dark:text-slate-100",
										children: [/* @__PURE__ */ _jsx(MessageSquare, { className: "w-4 h-4 text-[#1E4E8C] dark:text-[#C59B27]" }), /* @__PURE__ */ _jsx("span", { children: "التواصل والاستفسارات" })]
									})]
								}), /* @__PURE__ */ _jsx(PrivateInquiryCenter, {
									viewerRole: admin.role,
									viewerName: admin.fullName,
									viewerUsername: admin.username,
									viewerAssignments: admin.assignments,
									settings,
									students,
									classes,
									sections,
									subjects,
									weeklySchedules,
									readOnly: isArchivedTeacherView,
									onOpenCountChanged: setOpenInquiriesCount
								})]
							}) : /* @__PURE__ */ _jsx(HomeFeedSection, {
								actor: homeFeedActor,
								settings,
								classes,
								sections,
								weeklySchedules,
								initialAnnouncements: announcements,
								readOnly: isArchivedTeacherView,
								communicationTab: {
									label: "التواصل",
									badgeCount: openInquiriesCount,
									onOpen: () => setHomeSubTab("communication")
								}
							}))
						]
					})
				]
			}),
			!isFocusedFullScreen && /* @__PURE__ */ _jsx("nav", {
				"data-testid": "admin-bottom-nav",
				"aria-label": "شريط الأقسام الرئيسية",
				className: "no-print lg:hidden fixed bottom-0 inset-x-0 z-40 bg-white/95 dark:bg-slate-900/95 backdrop-blur border-t border-slate-200 dark:border-slate-800 shadow-[0_-4px_20px_rgba(11,31,58,0.08)] pb-safe",
				children: /* @__PURE__ */ _jsx("div", {
					className: visibleMainSections.length === 4 ? "grid grid-cols-4" : visibleMainSections.length === 3 ? "grid grid-cols-3" : visibleMainSections.length === 2 ? "grid grid-cols-2" : "grid grid-cols-5",
					children: visibleMainSections.map((sec) => {
						const Icon = MAIN_SECTION_ICONS[sec.id];
						const active = activeSection === sec.id;
						const badge = sectionBadges[sec.id] || 0;
						return /* @__PURE__ */ _jsxs("button", {
							type: "button",
							onClick: () => selectMainSection(sec.id),
							"aria-current": active ? "page" : void 0,
							className: `relative flex flex-col items-center justify-center gap-0.5 py-2 px-1 min-h-[58px] cursor-pointer transition-colors ${active ? "text-[#0B1F3A] dark:text-[#F6E29D] font-extrabold" : "text-slate-500 dark:text-slate-400 hover:text-[#1E4E8C] font-semibold"}`,
							children: [
								active && /* @__PURE__ */ _jsx("span", {
									"aria-hidden": "true",
									className: "absolute top-0 inset-x-3 h-[3px] rounded-b-full bg-[#C59B27]"
								}),
								/* @__PURE__ */ _jsxs("span", {
									className: "relative",
									children: [/* @__PURE__ */ _jsx(Icon, { className: "w-5 h-5" }), badge > 0 && /* @__PURE__ */ _jsx("span", {
										className: "absolute -top-1.5 -left-2.5 min-w-[16px] h-[16px] px-1 rounded-full bg-rose-600 text-white text-[10px] font-bold flex items-center justify-center tabular-nums",
										children: badge > 99 ? "99+" : badge
									})]
								}),
								/* @__PURE__ */ _jsx("span", {
									className: "text-[11px] leading-tight truncate max-w-full",
									children: sec.shortLabel
								})
							]
						}, sec.id);
					})
				})
			}),
			/* @__PURE__ */ _jsx(NotificationsCenterDrawer, {
				open: notificationsOpen,
				onClose: () => setNotificationsOpen(false),
				notifications,
				viewerScope: `${isTeacher ? "teacher" : "admin"}_${admin.username}`,
				viewerRole: isTeacher ? "teacher" : "admin",
				recipientKey: isTeacher ? admin.username : "admin",
				targetKeys: [isTeacher ? `teacher:${admin.username}` : "admin"],
				onNavigateTarget: (dest) => navigateWithTarget(dest.tab)
			})
		]
	});
}
export function AdminDashboard(props: AdminDashboardProps) {
	return /* @__PURE__ */ _jsx(UndoProvider, { children: /* @__PURE__ */ _jsx(AdminDashboardInner, { ...props }) });
}
