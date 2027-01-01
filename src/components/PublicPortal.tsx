import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  ArrowRight,
  BookOpen,
  Briefcase,
  CalendarX2,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Eye,
  EyeOff,
  GraduationCap,
  Link2,
  Lock,
  LogOut,
  MessageSquareWarning,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  User,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import {
  ApiError,
  apiFetch,
  setAdminSessionToken,
  setFirebaseIdToken,
} from '../lib/api.ts';
import {
  auth,
  ensureAuthReady,
  googleAdminGateSignIn,
} from '../lib/firebase.ts';
import {
  fetchAttendanceForStudentFromFirestore,
  fetchGradesForStudentFromFirestore,
  getStudentFromFirestore,
  subscribeToStudentAttendance,
  subscribeToStudentPublishedGrades,
} from '../lib/firestoreService.ts';
import { areValuesStructurallyEqual } from '../lib/realtimeListenerManager.ts';
import { loadSchoolStructure } from '../lib/firestoreStore.ts';
import { formatFirebaseAuthErrorArabic } from '../lib/pwaAuthRules.ts';
import {
  classifyFirestoreError,
  clearUnifiedSessionCard,
  logAuthFirestoreError,
  normalizeCompactId,
  requireFirebaseAuthForWrite,
  saveUnifiedSessionCard,
  shouldStartGoogleAuthBeforeStaffRead,
} from '../core/portalCore.ts';
import {
  buildAllPublishedReportCard,
  buildComputedSingleExamReportCard,
} from '../lib/gradeRules.ts';
import {
  clearAllLocalRoleCaches,
  clearStoredParentSession,
  getSectionSyncCursor,
  getStoredParentSession,
  saveStoredParentSession,
  setSectionSyncCursor,
} from '../lib/localDbCache.ts';
import {
  isClientOffline as isPortalOffline,
} from '../lib/firebase.ts';
import { shouldSyncSection } from '../lib/smartSyncEngine.ts';
import { fetchSyncMetaFromFirestore, resetInMemorySyncMeta } from '../lib/syncMetaService.ts';
import {
  loadOfflineStudentAttendance,
  loadOfflineStudentResults,
  saveOfflineStudentAttendance,
  saveOfflineStudentResults,
} from '../lib/offlineCache.ts';
import { useRealtimeSync } from '../lib/realtimeSync.ts';
import { normalizeNationalIdInput } from '../lib/pwaAuthRules.ts';
import { authenticateOrVerifyStudentGoogle } from '../lib/superAppService.ts';
import {
  filterPublicSyncEvents,
  shouldAutoRefreshPublicInquiry,
} from '../lib/syncLogic.ts';
import type {
  AcademicYear,
  AccountChangeRequest,
  AdminUser,
  AllPublishedReportCard,
  Announcement,
  Exam,
  PortalEntryRole,
  PublicAttendanceReport,
  PublicObjectionNoticeItem,
  PublicReportCard,
  PublishLink,
  SchoolSettings,
  Student,
  StudentPersistentSession,
  Subject,
  SyncEvent,
  SyncEventCategory,
} from '../types/school.ts';
import { AccountChangeRequestModal } from './AccountChangeRequestModal.tsx';
import { AttendanceReportCard } from './AttendanceReportCard.tsx';
import { AllResultsReportCard, ReportCard } from './ReportCard.tsx';
import { SchoolInquiryBot } from './SchoolInquiryBot.tsx';
import { StudentDailyEvaluationPanel } from './StudentDailyEvaluationPanel.tsx';
import { useAppearance } from '../lib/appearanceContext.tsx';
import {
  HOME_BACKGROUND_PRESETS,
  resolveBackgroundStyle,
} from '../lib/appearancePreferences.ts';

interface PublicPortalProps {
  settings: SchoolSettings;
  exams: Exam[];
  academicYears?: AcademicYear[];
  selectedYearId?: number | null;
  onSelectYear?: (yearId: number) => void;
  announcements?: Announcement[];
  onRefreshBootstrap?: () => void;
  onSettingsUpdated?: (next: SchoolSettings) => void;
  onGoLogin: () => void;
  onStudentLogin?: (session: StudentPersistentSession) => void;
  onAdminLogin?: (admin: AdminUser) => void;
}

export function PublicPortal({
  settings,
  exams,
  academicYears = [],
  selectedYearId = null,
  onSelectYear,
  announcements = [],
  onRefreshBootstrap,
  onSettingsUpdated,
  onStudentLogin,
  onAdminLogin,
}: PublicPortalProps) {
  const { prefs } = useAppearance();
  const homeBgStyle = resolveBackgroundStyle(
    prefs.homeBackground,
    HOME_BACKGROUND_PRESETS,
    prefs.themeMode
  );

  const [entryRole, setEntryRole] = useState<PortalEntryRole>(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('pub') || params.get('n') ? 'parent' : 'student';
  });

  // Student Google login & verification mismatch state
  const [studentNationalId, setStudentNationalId] = useState('');
  const [studentAuthBusy, setStudentAuthBusy] = useState(false);
  const [studentAuthError, setStudentAuthError] = useState<string | null>(null);
  const [mismatchContext, setMismatchContext] = useState<{
    nationalId: string;
    studentName: string;
    className: string;
    sectionName: string;
    parentWhatsapp: string;
    previousGoogleUid: string | null;
    previousGoogleEmail: string | null;
    maskedExistingEmail: string | null;
    newGoogleUid: string;
    newGoogleEmail: string;
    newGoogleDisplayName: string;
    existingPendingRequest: AccountChangeRequest | null;
  } | null>(null);

  // Staff (Admin & Teacher) unified login + mandatory Google linking state
  const [staffUsername, setStaffUsername] = useState('');
  const [staffPassword, setStaffPassword] = useState('');
  const [showStaffPassword, setShowStaffPassword] = useState(false);
  const [pendingStaffGoogle, setPendingStaffGoogle] = useState<{
    email: string;
    uid: string;
    idToken: string;
  } | null>(null);
  const [firstTimeGoogleStep, setFirstTimeGoogleStep] = useState<{
    username: string;
    fullName: string;
    role?: string;
  } | null>(null);
  const [staffBusy, setStaffBusy] = useState(false);
  const [staffError, setStaffError] = useState<string | null>(null);
  const [staffNotice, setStaffNotice] = useState<string | null>(null);

  // Parent Direct Inquiry state (no account/Google needed)
  const [inquiryMode, setInquiryMode] = useState<'grades' | 'attendance'>('grades');
  const [parentGradesSubTab, setParentGradesSubTab] = useState<'official' | 'daily_evaluation'>('official');
  const [inquiryCode, setInquiryCode] = useState('');
  const [examId, setExamId] = useState<string>('all');
  const [specificExamId, setSpecificExamId] = useState<string>(() =>
    exams[0] ? String(exams[0].id) : ''
  );
  const [activeLink, setActiveLink] = useState<PublishLink | null>(null);
  const [linkNotice, setLinkNotice] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorRetryable, setErrorRetryable] = useState(false);
  const lastRetryActionRef = useRef<(() => void) | null>(null);
  const [report, setReport] = useState<PublicReportCard | null>(null);
  const [reportExamId, setReportExamId] = useState<number | null>(null);
  const [allReport, setAllReport] = useState<AllPublishedReportCard | null>(null);
  const [attendanceReport, setAttendanceReport] = useState<PublicAttendanceReport | null>(null);
  const [registeredStudentInfo, setRegisteredStudentInfo] = useState<{
    fullName: string;
    inquiryCode: string;
    className: string;
    sectionName: string;
    examName?: string;
    message: string;
  } | null>(null);
  const [objectionNotices, setObjectionNotices] = useState<PublicObjectionNoticeItem[]>([]);
  const [resultYearId, setResultYearId] = useState<number | null>(null);
  const [parentSessionActive, setParentSessionActive] = useState<boolean>(false);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const [syncCategoryFilter] = useState<SyncEventCategory | 'all'>('all');

  // Student Grade Objection Form State
  const [showObjectionForm, setShowObjectionForm] = useState(false);
  const [objExamId, setObjExamId] = useState<string>('');
  const [objSubjectId, setObjSubjectId] = useState<string>('');
  const [objReason, setObjReason] = useState('');
  const [objSubmitting, setObjSubmitting] = useState(false);
  const [objSuccess, setObjSuccess] = useState<string | null>(null);
  const [objError, setObjError] = useState<string | null>(null);

  const handleStudentGoogleLogin = async (e: FormEvent) => {
    e.preventDefault();
    setStudentAuthError(null);
    const cleanId = normalizeNationalIdInput(studentNationalId);
    if (!cleanId) {
      setStudentAuthError('يرجى إدخال رقم البطاقة الوطنية الخاص بك.');
      return;
    }

    setStudentAuthBusy(true);
    try {
      const gRes = await googleAdminGateSignIn();
      await ensureAuthReady();
      if (!auth.currentUser) {
        setStudentAuthError('لم تكتمل جلسة Google بنجاح. يرجى إعادة المحاولة.');
        return;
      }
      await auth.currentUser.getIdToken(true).catch(() => {});
      const result = await authenticateOrVerifyStudentGoogle({
        nationalId: cleanId,
        googleUid: auth.currentUser.uid || gRes.uid,
        googleEmail: String(auth.currentUser.email || gRes.email || '').trim().toLowerCase(),
        googleDisplayName: gRes.displayName,
      });

      if (result.status === 'not_found' || result.status === 'inactive') {
        setStudentAuthError(result.message);
        return;
      }

      if (result.status === 'mismatch_requires_verification') {
        setMismatchContext({
          nationalId: result.nationalId,
          studentName: result.studentName,
          className: result.className,
          sectionName: result.sectionName,
          parentWhatsapp: result.parentWhatsapp,
          previousGoogleUid: result.previousGoogleUid,
          previousGoogleEmail: result.previousGoogleEmail,
          maskedExistingEmail: result.maskedExistingEmail,
          newGoogleUid: gRes.uid,
          newGoogleEmail: gRes.email,
          newGoogleDisplayName: gRes.displayName,
          existingPendingRequest: result.existingPendingRequest,
        });
        return;
      }

      onStudentLogin?.(result.session);
    } catch (err: any) {
      logAuthFirestoreError({
        collection: 'students',
        operation: 'query',
        error: err,
        query: `student_google_login:${cleanId}`,
      });
      const msg = String(err?.message || '');
      if (msg.includes('CONFIGURATION_NOT_FOUND')) {
        setStudentAuthError(
          'يرجى تفعيل مزود تسجيل الدخول بـ Google في إعدادات Firebase Authentication للمشروع أولاً.'
        );
      } else if (msg.includes('popup-closed-by-user')) {
        setStudentAuthError('تم إغلاق نافذة اختيار حساب Google قبل إتمام التحقق.');
      } else {
        setStudentAuthError(msg || 'تعذر إتمام تسجيل الدخول بحساب Google.');
      }
    } finally {
      setStudentAuthBusy(false);
    }
  };

  const completeStaffPasswordAndGoogleLogin = async (
    gAuth: { email: string; uid: string; idToken: string }
  ) => {
    const data = await apiFetch<{ ok?: boolean; admin?: AdminUser; sessionToken?: string }>(
      '/api/admin/login',
      {
        method: 'POST',
        body: JSON.stringify({
          username: staffUsername.trim(),
          password: staffPassword,
          googleIdToken: gAuth.idToken,
          googleEmail: gAuth.email,
          googleUid: gAuth.uid,
        }),
      }
    );

    if (!data.admin) return;
    if (entryRole === 'teacher' && data.admin.role !== 'teacher') {
      setStaffError('هذا الحساب تابع للإدارة، يرجى اختيار صفة «الإدارة».');
      return;
    }
    if (entryRole === 'admin' && data.admin.role === 'teacher') {
      setStaffError('هذا الحساب خاص بالأستاذ (المدرس)، يرجى اختيار صفة «الأستاذ».');
      return;
    }

    if (data.sessionToken) {
      setAdminSessionToken(data.sessionToken);
    }
    setFirebaseIdToken(gAuth.idToken);
    onAdminLogin?.(data.admin);
  };

  const runGoogleSelectAndCompleteStaffLogin = async () => {
    setStaffError(null);
    setStaffNotice(null);
    setStaffBusy(true);
    try {
      const gRes = await googleAdminGateSignIn();
      await ensureAuthReady();
      const activeUser = auth.currentUser;
      if (!activeUser) {
        setStaffError('لم تكتمل جلسة Google بنجاح. يرجى إعادة المحاولة.');
        return;
      }
      const freshToken = (await activeUser.getIdToken(true).catch(() => gRes.idToken)) || gRes.idToken;
      const chosen = {
        email: String(activeUser.email || gRes.email || '').trim().toLowerCase(),
        uid: activeUser.uid || gRes.uid,
        idToken: freshToken,
      };
      setPendingStaffGoogle(chosen);
      await completeStaffPasswordAndGoogleLogin(chosen);
    } catch (err: any) {
      logAuthFirestoreError({
        collection: String(err?.data?.collection || 'school_admins'),
        operation: 'get',
        error: err,
        query: typeof err?.data?.query === 'string' ? err.data.query : 'staff_google_select_login',
      });
      const msg = String(err?.message || '');
      const code = String(err?.code || '').toLowerCase();
      if (
        code === 'auth/popup-closed-by-user' ||
        code === 'auth/popup-blocked' ||
        msg.includes('popup-closed-by-user') ||
        msg.includes('popup-blocked')
      ) {
        setStaffNotice(
          'اضغط على زر «عرض حسابات Google والمتابعة بالربط» أدناه لاختيار حساب Google وإتمام التسجيل.'
        );
      } else if (code.startsWith('auth/') || msg.includes('auth/')) {
        setStaffError(
          formatFirebaseAuthErrorArabic(err, {
            hostname: typeof window !== 'undefined' ? window.location.hostname : '',
            online: typeof navigator !== 'undefined' ? navigator.onLine : true,
          })
        );
      } else {
        setStaffError(msg || 'تعذر التحقق من حساب Google.');
      }
    } finally {
      setStaffBusy(false);
    }
  };

  const handleStaffPasswordLogin = async (e: FormEvent) => {
    e.preventDefault();
    setStaffError(null);
    setStaffNotice(null);
    const trimmedUser = staffUsername.trim();
    if (!trimmedUser || !staffPassword) {
      setStaffError('يرجى إدخال اسم المستخدم وكلمة المرور.');
      return;
    }
    setStaffBusy(true);
    try {
      // Never read `admins` / `users` / `school_admins` before an active Firebase Auth session exists.
      let currentUser = auth.currentUser;
      if (!currentUser) {
        try {
          await ensureAuthReady();
          currentUser = auth.currentUser;
        } catch {
          currentUser = auth.currentUser;
        }
      }

      if (shouldStartGoogleAuthBeforeStaffRead(currentUser)) {
        setFirstTimeGoogleStep({
          username: trimmedUser,
          fullName: trimmedUser,
          role: entryRole,
        });
        setStaffNotice(
          'يرجى تسجيل أو ربط حساب Google أولاً لإنشاء جلسة موثقة، ثم سيتم التحقق من بياناتك وصلاحية دورك داخل البوابة.'
        );
        const gRes = await googleAdminGateSignIn();
        await ensureAuthReady();
        const activeUser = auth.currentUser;
        if (!activeUser) {
          setStaffError('لم تكتمل جلسة Google بنجاح. يرجى إعادة المحاولة.');
          return;
        }
        const freshToken = (await activeUser.getIdToken(true).catch(() => gRes.idToken)) || gRes.idToken;
        const chosen = {
          email: String(activeUser.email || gRes.email || '').trim().toLowerCase(),
          uid: activeUser.uid || gRes.uid,
          idToken: freshToken,
        };
        setPendingStaffGoogle(chosen);
        setFirstTimeGoogleStep(null);
        setStaffNotice(null);
        await completeStaffPasswordAndGoogleLogin(chosen);
        return;
      }

      const idToken = await currentUser!.getIdToken(true);
      const chosen = {
        email: String(currentUser!.email || '').trim().toLowerCase(),
        uid: currentUser!.uid,
        idToken,
      };
      setPendingStaffGoogle(chosen);
      await completeStaffPasswordAndGoogleLogin(chosen);
    } catch (err: any) {
      setStaffNotice(null);
      logAuthFirestoreError({
        collection: String(err?.data?.collection || 'school_admins'),
        operation: 'get',
        error: err,
        query: typeof err?.data?.query === 'string' ? err.data.query : `staff_password_login:${trimmedUser}`,
      });
      const msg = String(err?.message || '');
      const code = String(err?.code || '').toLowerCase();
      if (
        code === 'auth/popup-closed-by-user' ||
        code === 'auth/popup-blocked' ||
        msg.includes('popup-closed-by-user') ||
        msg.includes('popup-blocked')
      ) {
        setFirstTimeGoogleStep({
          username: trimmedUser,
          fullName: trimmedUser,
          role: entryRole,
        });
        setStaffNotice(
          'اضغط على زر «عرض حسابات Google والمتابعة بالربط» أدناه لإتمام تسجيل دخول Google أولاً قبل التحقق من صلاحية الحساب.'
        );
      } else if (code.startsWith('auth/') || msg.includes('auth/')) {
        setStaffError(
          formatFirebaseAuthErrorArabic(err, {
            hostname: typeof window !== 'undefined' ? window.location.hostname : '',
            online: typeof navigator !== 'undefined' ? navigator.onLine : true,
          })
        );
      } else if (err instanceof ApiError && err.data?.errorKind === 'permission') {
        const classified = classifyFirestoreError(err, String(err.data?.collection || 'admins'), {
          log: false,
          query: typeof err.data?.query === 'string' ? err.data.query : undefined,
        });
        setStaffError(err.message || classified.userMessage);
      } else {
        setStaffError(msg || 'اسم المستخدم أو كلمة المرور غير صحيحة.');
      }
    } finally {
      setStaffBusy(false);
    }
  };

  const handleStaffGoogleDirectLogin = async () => {
    setStaffError(null);
    setStaffNotice(null);
    setStaffBusy(true);
    try {
      const gRes = await googleAdminGateSignIn();
      await ensureAuthReady();
      const activeUser = auth.currentUser;
      if (!activeUser) {
        setStaffError('لم تكتمل جلسة Google بنجاح. يرجى إعادة المحاولة.');
        return;
      }
      const idToken = (await activeUser.getIdToken(true).catch(() => gRes.idToken)) || gRes.idToken;
      const data = await apiFetch<{ admin: AdminUser; sessionToken?: string }>(
        '/api/admin/login-google',
        {
          method: 'POST',
          body: JSON.stringify({ idToken }),
        }
      );
      if (data.sessionToken) {
        setAdminSessionToken(data.sessionToken);
      }
      setFirebaseIdToken(idToken);
      onAdminLogin?.(data.admin);
    } catch (err: any) {
      logAuthFirestoreError({
        collection: String(err?.data?.collection || 'school_admins'),
        operation: 'query',
        error: err,
        query: typeof err?.data?.query === 'string' ? err.data.query : 'staff_google_direct_login',
      });
      if (err instanceof ApiError && err.data?.pendingApproval) {
        setStaffNotice(err.message);
      } else {
        const msg = String(err?.message || '');
        const code = String(err?.code || '').toLowerCase();
        if (code === 'auth/configuration-not-found' || msg.includes('CONFIGURATION_NOT_FOUND')) {
          setStaffError(
            'يرجى تفعيل Google Sign-In في Firebase Authentication أو الدخول باسم المستخدم وكلمة المرور.'
          );
        } else if (code.startsWith('auth/') || msg.includes('auth/')) {
          setStaffError(
            formatFirebaseAuthErrorArabic(err, {
              hostname: typeof window !== 'undefined' ? window.location.hostname : '',
              online: typeof navigator !== 'undefined' ? navigator.onLine : true,
            })
          );
        } else {
          setStaffError(msg || 'تعذر تسجيل الدخول عبر Google.');
        }
      }
    } finally {
      setStaffBusy(false);
    }
  };

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const slug = (params.get('pub') || params.get('n') || '').trim();
    if (!slug) return;

    (async () => {
      try {
        const res = await apiFetch<{ link: PublishLink }>(
          `/api/public/publish-link/${encodeURIComponent(slug)}`
        );
        if (res.link) {
          setActiveLink(res.link);
          setExamId(String(res.link.examId));
          setSpecificExamId(String(res.link.examId));
          if (res.link.academicYearId && onSelectYear) {
            onSelectYear(res.link.academicYearId);
          }
          setLinkNotice(null);
        }
      } catch (err: any) {
        setLinkNotice(
          err?.message || 'رابط النشرة المحددة غير متاح، يمكنك الاستعلام بشكل اعتيادي أدناه.'
        );
      }
    })();
  }, []);

  useEffect(() => {
    if (exams.length > 0 && !exams.some((e) => String(e.id) === specificExamId)) {
      setSpecificExamId(String(exams[0].id));
    }
  }, [exams, specificExamId]);

  const selectedValue = examId || 'all';

  const runInquiry = async (codeRaw: string, targetExamValue: string) => {
    setError(null);
    setErrorRetryable(false);
    setReport(null);
    setReportExamId(null);
    setAllReport(null);
    setAttendanceReport(null);
    setRegisteredStudentInfo(null);
    setObjectionNotices([]);
    setShowObjectionForm(false);
    setObjSuccess(null);
    setObjError(null);

    const code = normalizeCompactId(codeRaw);
    if (!code) {
      setError('يرجى إدخال رقم الهوية الوطنية الخاص بالطالب.');
      return;
    }
    if (!targetExamValue) {
      setError('يرجى اختيار نوع الامتحان المطلوب.');
      return;
    }
    lastRetryActionRef.current = () => {
      void runInquiry(code, targetExamValue);
    };

    const isAll = targetExamValue === 'all';
    const usePublishSlug =
      !isAll && activeLink && String(activeLink.examId) === targetExamValue
        ? activeLink.slug
        : undefined;

    setLoading(true);
    try {
      const data = await apiFetch<{
        mode?: 'single' | 'all' | 'registered_no_grades';
        report?: PublicReportCard;
        examId?: number;
        examName?: string;
        allReport?: AllPublishedReportCard;
        student?: {
          fullName: string;
          inquiryCode: string;
          className: string;
          sectionName: string;
        };
        message?: string;
        objectionNotices?: PublicObjectionNoticeItem[];
        yearId?: number;
      }>('/api/public/results', {
        method: 'POST',
        body: JSON.stringify({
          inquiryCode: code,
          examId: isAll ? 'all' : Number(targetExamValue),
          ...(selectedYearId ? { yearId: selectedYearId } : {}),
          ...(usePublishSlug ? { publishSlug: usePublishSlug } : {}),
        }),
      });
      setObjectionNotices(data.objectionNotices || []);
      setResultYearId(data.yearId ?? selectedYearId ?? null);

      if (data.mode === 'all' && data.allReport) {
        setAllReport(data.allReport);
        saveOfflineStudentResults(code, data.yearId ?? selectedYearId, targetExamValue, data);
        saveStoredParentSession({
          inquiryCode: code,
          studentName: data.allReport.student.fullName,
          className: data.allReport.student.className,
          sectionName: data.allReport.student.sectionName,
          mode: 'grades',
          examId: 'all',
          yearId: data.yearId ?? selectedYearId ?? null,
          savedAt: new Date().toISOString(),
          persistent: true,
        });
        saveUnifiedSessionCard({
          role: 'parent',
          collection: 'students',
          docId: code,
          id: data.allReport.student.inquiryCode || code,
          code: data.allReport.student.inquiryCode || code,
          inquiryCode: data.allReport.student.inquiryCode || code,
          nationalId: data.allReport.student.inquiryCode || code,
          fullName: data.allReport.student.fullName,
          className: data.allReport.student.className,
          sectionName: data.allReport.student.sectionName,
          academicYearId: data.yearId ?? selectedYearId ?? null,
          isActive: true,
          resolvedAt: new Date().toISOString(),
        });
        void fetchSyncMetaFromFirestore().then((meta) => {
          const ts = meta.sections.grades || meta.updatedAt || new Date().toISOString();
          setSectionSyncCursor('grades', ts, `parent:${code}`);
        });
        setParentSessionActive(true);
      } else if (data.mode === 'registered_no_grades' && data.student) {
        setRegisteredStudentInfo({
          fullName: data.student.fullName,
          inquiryCode: data.student.inquiryCode,
          className: data.student.className,
          sectionName: data.student.sectionName,
          examName: data.examName,
          message:
            data.message ||
            'تم التحقق من تسجيل الطالب في Cloud Firestore، ولم تُنشر درجات لهذا الامتحان بعد.',
        });
        saveStoredParentSession({
          inquiryCode: code,
          studentName: data.student.fullName,
          className: data.student.className,
          sectionName: data.student.sectionName,
          mode: 'grades',
          examId: isAll ? 'all' : targetExamValue,
          yearId: data.yearId ?? selectedYearId ?? null,
          savedAt: new Date().toISOString(),
          persistent: true,
        });
        setParentSessionActive(true);
      } else if (data.report) {
        const resolvedExamId = data.examId ?? (isAll ? null : Number(targetExamValue));
        setReport(data.report);
        setReportExamId(resolvedExamId);
        saveOfflineStudentResults(code, data.yearId ?? selectedYearId, targetExamValue, data);
        saveStoredParentSession({
          inquiryCode: code,
          studentName: data.report.student.fullName,
          className: data.report.student.className,
          sectionName: data.report.student.sectionName,
          mode: 'grades',
          examId: isAll ? 'all' : targetExamValue,
          yearId: data.yearId ?? selectedYearId ?? null,
          savedAt: new Date().toISOString(),
          persistent: true,
        });
        void fetchSyncMetaFromFirestore().then((meta) => {
          const ts = meta.sections.grades || meta.updatedAt || new Date().toISOString();
          setSectionSyncCursor('grades', ts, `parent:${code}`);
        });
        setParentSessionActive(true);
      } else {
        setError('لا توجد نتائج منشورة مطابقة للبيانات المدخلة.');
      }
    } catch (err: any) {
      const cached = loadOfflineStudentResults(code, selectedYearId, targetExamValue);
      if (cached) {
        setObjectionNotices(cached.objectionNotices || []);
        if (cached.mode === 'all' && cached.allReport) {
          setAllReport(cached.allReport);
          setParentSessionActive(true);
          setLoading(false);
          return;
        }
        if (cached.report) {
          setReport(cached.report);
          setReportExamId(cached.examId ?? (isAll ? null : Number(targetExamValue)));
          setParentSessionActive(true);
          setLoading(false);
          return;
        }
      }
      // Fallback: check Cloud Firestore directly in case of transient API failure
      try {
        const fsStudent = await getStudentFromFirestore(code);
        if (fsStudent) {
          const [fsGrades, structure] = await Promise.all([
            fetchGradesForStudentFromFirestore(fsStudent.inquiryCode, selectedYearId),
            loadSchoolStructure().catch(() => null),
          ]);
          const published = fsGrades.filter((g) => g.status === 'published' && g.score !== null);
          const currentStructYearId =
            structure?.years?.find((y) => y.isCurrent)?.id || structure?.years?.[0]?.id || 0;
          const effectiveYearId = selectedYearId || fsStudent.academicYearId || currentStructYearId;
          const rawSubjects = structure?.subjects ?? [];
          const matchingYearSubjects = rawSubjects.filter(
            (s) =>
              s.isActive &&
              (effectiveYearId ? s.academicYearId === effectiveYearId : true) &&
              (s.classId == null || Number(s.classId) === Number(fsStudent.classId)) &&
              (s.sectionId == null || Number(s.sectionId) === Number(fsStudent.sectionId))
          );
          const baseSubjects =
            matchingYearSubjects.length > 0
              ? matchingYearSubjects
              : rawSubjects.filter(
                  (s) =>
                    s.isActive &&
                    (s.classId == null || Number(s.classId) === Number(fsStudent.classId)) &&
                    (s.sectionId == null || Number(s.sectionId) === Number(fsStudent.sectionId))
                );
          const mergedSubjectsMap = new Map<number, Subject>();
          for (const s of baseSubjects) mergedSubjectsMap.set(s.id, s);
          for (const g of published) {
            if (!mergedSubjectsMap.has(g.subjectId)) {
              mergedSubjectsMap.set(g.subjectId, {
                id: g.subjectId,
                academicYearId: effectiveYearId,
                name: g.subjectName || `مادة ${g.subjectId}`,
                maxScore: 100,
                displayOrder: mergedSubjectsMap.size + 1,
                classId: fsStudent.classId || null,
                sectionId: null,
                isActive: true,
              });
            }
          }
          const offlineSubjects = Array.from(mergedSubjectsMap.values());
          const clsName = fsStudent.className || 'السادس العلمي';
          const secName = fsStudent.sectionName || 'أ';
          const matchedClassObj = structure?.classes?.find(
            (c) => Number(c.id) === Number(fsStudent.classId)
          );
          const isMinisterial = Boolean(
            matchedClassObj?.isMinisterial || clsName.includes('السادس')
          );
          const studentObj: Student = {
            id: fsStudent.id || 1,
            academicYearId: effectiveYearId,
            fullName: fsStudent.fullName,
            inquiryCode: fsStudent.inquiryCode,
            classId: fsStudent.classId || 0,
            className: clsName,
            sectionId: fsStudent.sectionId || 0,
            sectionName: secName,
            isActive: true,
            notes: '',
            createdAt: '',
            updatedAt: '',
          };
          const gradeRecords = published.map((g, idx) => ({
            id: idx + 1,
            studentId: studentObj.id,
            subjectId: g.subjectId,
            examId: g.examId,
            score: g.score,
            status: 'published' as const,
            notes: g.notes || '',
            updatedBy: g.updatedBy || 'system',
            updatedAt: g.updatedAt || '',
            publishedAt: g.publishedAt || null,
          }));

          if (isAll) {
            const builtAll = buildAllPublishedReportCard({
              student: studentObj,
              className: clsName,
              sectionName: secName,
              exams,
              subjects: offlineSubjects,
              grades: gradeRecords,
              settings,
              academicYearLabel: settings.academicYear,
              isMinisterial,
              allowEmptyCard: true,
            });
            if (builtAll) {
              setAllReport(builtAll);
              setReport(null);
              saveOfflineStudentResults(code, selectedYearId, targetExamValue, {
                mode: 'all',
                allReport: builtAll,
              });
              saveStoredParentSession({
                inquiryCode: code,
                studentName: fsStudent.fullName,
                className: fsStudent.className || '',
                sectionName: fsStudent.sectionName || '',
                mode: 'grades',
                examId: 'all',
                yearId: selectedYearId ?? null,
                savedAt: new Date().toISOString(),
                persistent: true,
              });
              setParentSessionActive(true);
              return;
            }
          } else {
            const targetExId = Number(targetExamValue);
            const matchedExam = exams.find((e) => e.id === targetExId) ?? exams[0];
            if (matchedExam) {
              const builtSingle = buildComputedSingleExamReportCard({
                student: studentObj,
                className: clsName,
                sectionName: secName,
                targetExam: matchedExam,
                allExams: exams,
                subjects: offlineSubjects,
                allGrades: gradeRecords,
                settings,
                allowEmptyCard: true,
                isMinisterial,
              });
              if (builtSingle) {
                setReport(builtSingle);
                setReportExamId(matchedExam.id);
                saveOfflineStudentResults(code, selectedYearId, targetExamValue, {
                  mode: 'single',
                  examId: matchedExam.id,
                  report: builtSingle,
                });
                saveStoredParentSession({
                  inquiryCode: code,
                  studentName: fsStudent.fullName,
                  className: fsStudent.className || '',
                  sectionName: fsStudent.sectionName || '',
                  mode: 'grades',
                  examId: targetExamValue,
                  yearId: selectedYearId ?? null,
                  savedAt: new Date().toISOString(),
                  persistent: true,
                });
                setParentSessionActive(true);
                return;
              }
            }
          }
          setRegisteredStudentInfo({
            fullName: fsStudent.fullName,
            inquiryCode: fsStudent.inquiryCode,
            className: fsStudent.className || '',
            sectionName: fsStudent.sectionName || '',
            message:
              'تم التحقق من بيانات الطالب مباشرة من Cloud Firestore. لم تُنشر نتائج معتمدة لهذا الامتحان بعد.',
          });
          return;
        }
      } catch (fsErr) {
        const fsClassified = classifyFirestoreError(fsErr, 'students');
        if (fsClassified.kind === 'permission' || fsClassified.kind === 'network' || fsClassified.kind === 'auth') {
          setError(fsClassified.userMessage);
          setErrorRetryable(fsClassified.retryable);
          return;
        }
      }
      const apiErrKind = err?.data?.errorKind;
      if (apiErrKind === 'not_found' || err?.status === 404) {
        setError(err?.message || 'لا يوجد طالب مسجل بهذا الرقم في السجلات.');
        setErrorRetryable(false);
      } else {
        const classified = classifyFirestoreError(err, 'students');
        setError(err?.message || classified.userMessage);
        setErrorRetryable(classified.retryable);
      }
    } finally {
      setLoading(false);
    }
  };

  const runAttendanceInquiry = async (codeRaw: string) => {
    setError(null);
    setErrorRetryable(false);
    setReport(null);
    setReportExamId(null);
    setAllReport(null);
    setAttendanceReport(null);
    setRegisteredStudentInfo(null);
    setObjectionNotices([]);
    setShowObjectionForm(false);

    const code = normalizeCompactId(codeRaw);
    if (!code) {
      setError('يرجى إدخال رقم الهوية الوطنية الخاص بالطالب.');
      return;
    }
    lastRetryActionRef.current = () => {
      void runAttendanceInquiry(code);
    };

    setLoading(true);
    try {
      const data = await apiFetch<{
        report: PublicAttendanceReport;
        yearId?: number;
      }>('/api/public/attendance', {
        method: 'POST',
        body: JSON.stringify({
          inquiryCode: code,
          ...(selectedYearId ? { yearId: selectedYearId } : {}),
        }),
      });
      setAttendanceReport(data.report);
      setResultYearId(data.yearId ?? selectedYearId ?? null);
      saveOfflineStudentAttendance(code, data.yearId ?? selectedYearId, data.report);
      saveStoredParentSession({
        inquiryCode: code,
        studentName: data.report.student.fullName,
        className: data.report.student.className,
        sectionName: data.report.student.sectionName,
        mode: 'attendance',
        yearId: data.yearId ?? selectedYearId ?? null,
        savedAt: new Date().toISOString(),
        persistent: true,
      });
      void fetchSyncMetaFromFirestore().then((meta) => {
        const ts = meta.sections.attendance || meta.updatedAt || new Date().toISOString();
        setSectionSyncCursor('attendance', ts, `parent:${code}`);
      });
      setParentSessionActive(true);
    } catch (err: any) {
      const cachedAtt = loadOfflineStudentAttendance(code, selectedYearId);
      if (cachedAtt) {
        setAttendanceReport(cachedAtt);
        setResultYearId(selectedYearId ?? null);
        setParentSessionActive(true);
        setLoading(false);
        return;
      }
      try {
        const fsStudent = await getStudentFromFirestore(code);
        if (fsStudent) {
          const fsAtt = await fetchAttendanceForStudentFromFirestore(fsStudent.inquiryCode);
          const directDays = fsAtt.direct?.publishStatus === 'published' ? fsAtt.direct.fullAbsentDays : 0;
          const directLessons = fsAtt.direct?.publishStatus === 'published' ? fsAtt.direct.absentLessons : 0;
          const publishedDaily = (fsAtt.dailyLessons || []).filter((l) => l.publishStatus === 'published');
          if (directDays > 0 || directLessons > 0 || publishedDaily.length > 0) {
            const convertedDays = Math.floor(directLessons / 4);
            const remainingLessons = directLessons % 4;
            const fallbackAtt: PublicAttendanceReport = {
              schoolName: settings.schoolName,
              republicHeader: settings.republicHeader,
              ministryHeader: settings.ministryHeader,
              directorate: settings.directorate,
              academicYear: settings.academicYear,
              footerText: settings.footerText,
              emblemUrl: settings.emblemUrl,
              student: {
                fullName: fsStudent.fullName,
                inquiryCode: fsStudent.inquiryCode,
                className: fsStudent.className || '',
                sectionName: fsStudent.sectionName || '',
              },
              config: {
                academicYearId: selectedYearId || 1,
                lessonsPerDay: 6,
                absentLessonsToFullDay: 4,
                warning1Days: 7,
                warning2Days: 14,
                warning3Days: 21,
              },
              summary: {
                studentId: fsStudent.id,
                fullName: fsStudent.fullName,
                inquiryCode: fsStudent.inquiryCode,
                classId: fsStudent.classId,
                className: fsStudent.className || '',
                sectionId: fsStudent.sectionId,
                sectionName: fsStudent.sectionName || '',
                dailyFullAbsentDays: 0,
                dailyPartialAbsentLessons: 0,
                directFullAbsentDays: directDays,
                directAbsentLessons: directLessons,
                directLeaveDays: fsAtt.direct?.leaveDays || 0,
                directNotes: fsAtt.direct?.notes || '',
                directPublishStatus: 'published',
                hasDirectRecord: Boolean(fsAtt.direct),
                fullAbsentDays: directDays,
                partialAbsentLessonsTotal: directLessons,
                convertedDaysFromLessons: convertedDays,
                effectiveAbsentDays: directDays + convertedDays,
                remainingAbsentLessons: remainingLessons,
                totalRawAbsentLessons: publishedDaily.filter((l) => l.status === 'absent').length + directLessons,
                leaveDaysCount: fsAtt.direct?.leaveDays || 0,
                totalLeaveLessons: publishedDaily.filter((l) => l.status === 'leave').length,
                warningLevel: 'none',
                warningLabel: 'منضبط (مزامنة Firestore)',
                publishStatus: 'published',
                publishedDaysCount: directDays,
                draftDaysCount: 0,
                days: [],
              },
            };
            setAttendanceReport(fallbackAtt);
            saveOfflineStudentAttendance(code, selectedYearId, fallbackAtt);
            saveStoredParentSession({
              inquiryCode: code,
              studentName: fsStudent.fullName,
              className: fsStudent.className || '',
              sectionName: fsStudent.sectionName || '',
              mode: 'attendance',
              yearId: selectedYearId ?? null,
              savedAt: new Date().toISOString(),
              persistent: true,
            });
            setParentSessionActive(true);
            return;
          }
          setRegisteredStudentInfo({
            fullName: fsStudent.fullName,
            inquiryCode: fsStudent.inquiryCode,
            className: fsStudent.className || '',
            sectionName: fsStudent.sectionName || '',
            message:
              'الطالب مسجل في قاعدة بيانات Cloud Firestore ولا توجد غيابات منشورة مسجلة عليه حالياً.',
          });
          return;
        }
      } catch (fsErr) {
        const fsClassified = classifyFirestoreError(fsErr, 'students');
        if (fsClassified.kind === 'permission' || fsClassified.kind === 'network' || fsClassified.kind === 'auth') {
          setError(fsClassified.userMessage);
          setErrorRetryable(fsClassified.retryable);
          return;
        }
      }
      const apiErrKind = err?.data?.errorKind;
      if (apiErrKind === 'not_found' || err?.status === 404) {
        setError(err?.message || 'لا يوجد طالب مسجل برقم الهوية الوطنية المدخل.');
        setErrorRetryable(false);
      } else {
        const classified = classifyFirestoreError(err, 'students');
        setError(err?.message || classified.userMessage);
        setErrorRetryable(classified.retryable);
      }
    } finally {
      setLoading(false);
    }
  };

  const parentBootRestoredRef = useRef(false);
  useEffect(() => {
    if (parentBootRestoredRef.current) return;
    const params = new URLSearchParams(window.location.search);
    if (params.get('pub') || params.get('n')) return;
    const savedParent = getStoredParentSession();
    if (!savedParent || !savedParent.inquiryCode) return;
    parentBootRestoredRef.current = true;

    setEntryRole('parent');
    setInquiryCode(savedParent.inquiryCode);
    setInquiryMode(savedParent.mode || 'grades');
    const restoredExam = savedParent.examId || 'all';
    setExamId(restoredExam);
    if (restoredExam !== 'all') {
      setSpecificExamId(restoredExam);
    }
    setParentSessionActive(true);
    if (savedParent.yearId && onSelectYear && savedParent.yearId !== selectedYearId) {
      onSelectYear(savedParent.yearId);
    }

    if (savedParent.mode === 'attendance') {
      const cachedAtt =
        loadOfflineStudentAttendance(
          savedParent.inquiryCode,
          savedParent.yearId ?? selectedYearId
        ) ??
        loadOfflineStudentAttendance(savedParent.inquiryCode, savedParent.yearId) ??
        loadOfflineStudentAttendance(savedParent.inquiryCode, null);
      if (cachedAtt) {
        setAttendanceReport(cachedAtt);
        setResultYearId(savedParent.yearId ?? selectedYearId ?? null);
      }
      if (isPortalOffline() && cachedAtt) return;
      void fetchSyncMetaFromFirestore().then((meta) => {
        const localCur = getSectionSyncCursor('attendance', `parent:${savedParent.inquiryCode}`);
        const hasLocal = Boolean(cachedAtt);
        const changed =
          !hasLocal ||
          !localCur ||
          shouldSyncSection({ remoteUpdatedAt: meta.sections.attendance, localCursor: localCur, hasLocalData: hasLocal }) ||
          shouldSyncSection({ remoteUpdatedAt: meta.sections.students, localCursor: localCur, hasLocalData: hasLocal });
        if (changed) {
          void runAttendanceInquiry(savedParent.inquiryCode);
        }
      });
    } else {
      const cachedRes =
        loadOfflineStudentResults(
          savedParent.inquiryCode,
          savedParent.yearId ?? selectedYearId,
          restoredExam
        ) ??
        loadOfflineStudentResults(savedParent.inquiryCode, savedParent.yearId, restoredExam) ??
        loadOfflineStudentResults(savedParent.inquiryCode, null, restoredExam);
      if (cachedRes) {
        setObjectionNotices(cachedRes.objectionNotices || []);
        setResultYearId(savedParent.yearId ?? selectedYearId ?? null);
        if (cachedRes.mode === 'all' && cachedRes.allReport) {
          setAllReport(cachedRes.allReport);
        } else if (cachedRes.report) {
          setReport(cachedRes.report);
          setReportExamId(cachedRes.examId ?? (restoredExam === 'all' ? null : Number(restoredExam)));
        }
      }
      if (isPortalOffline() && cachedRes) return;
      void fetchSyncMetaFromFirestore().then((meta) => {
        const localCur = getSectionSyncCursor('grades', `parent:${savedParent.inquiryCode}`);
        const hasLocal = Boolean(cachedRes);
        const changed =
          !hasLocal ||
          !localCur ||
          shouldSyncSection({ remoteUpdatedAt: meta.sections.grades, localCursor: localCur, hasLocalData: hasLocal }) ||
          shouldSyncSection({ remoteUpdatedAt: meta.sections.students, localCursor: localCur, hasLocalData: hasLocal }) ||
          shouldSyncSection({ remoteUpdatedAt: meta.sections.structure, localCursor: localCur, hasLocalData: hasLocal }) ||
          shouldSyncSection({ remoteUpdatedAt: meta.sections.settings, localCursor: localCur, hasLocalData: hasLocal });
        if (changed) {
          void runInquiry(savedParent.inquiryCode, restoredExam);
        }
      });
    }
  }, [onSelectYear, selectedYearId]);

  const handleParentLogout = async () => {
    clearStoredParentSession();
    clearUnifiedSessionCard();
    setParentSessionActive(false);
    setInquiryCode('');
    setReport(null);
    setReportExamId(null);
    setAllReport(null);
    setAttendanceReport(null);
    setRegisteredStudentInfo(null);
    setParentGradesSubTab('official');
    setObjectionNotices([]);
    setShowObjectionForm(false);
    setSyncNotice(null);
    setError(null);
    setErrorRetryable(false);
    await new Promise((resolve) => window.setTimeout(resolve, 0));
    resetInMemorySyncMeta();
    await clearAllLocalRoleCaches();
  };

  const reportRef = useRef(report);
  reportRef.current = report;
  const allReportRef = useRef(allReport);
  allReportRef.current = allReport;
  const attendanceReportRef = useRef(attendanceReport);
  attendanceReportRef.current = attendanceReport;
  const objectionNoticesRef = useRef(objectionNotices);
  objectionNoticesRef.current = objectionNotices;

  const silentRefreshActiveInquiry = useCallback(async () => {
    const code = inquiryCode.trim();
    if (!code) return;

    try {
      if (attendanceReportRef.current || inquiryMode === 'attendance') {
        const data = await apiFetch<{
          report: PublicAttendanceReport;
          yearId?: number;
        }>('/api/public/attendance', {
          method: 'POST',
          body: JSON.stringify({
            inquiryCode: code,
            ...(selectedYearId ? { yearId: selectedYearId } : {}),
          }),
        });
        const changed = !areValuesStructurallyEqual(attendanceReportRef.current, data.report);
        if (changed) {
          setAttendanceReport(data.report);
          setResultYearId(data.yearId ?? selectedYearId ?? null);
          saveOfflineStudentAttendance(code, data.yearId ?? selectedYearId, data.report);
          setSyncNotice('تمت مزامنة أحدث تحديثات الغيابات والإنذارات تلقائياً.');
        }
      } else if (reportRef.current || allReportRef.current || parentSessionActive) {
        const isAll = allReportRef.current !== null || selectedValue === 'all';
        const usePublishSlug =
          !isAll && activeLink && String(activeLink.examId) === selectedValue
            ? activeLink.slug
            : undefined;
        const data = await apiFetch<{
          mode?: 'single' | 'all';
          report?: PublicReportCard;
          examId?: number;
          allReport?: AllPublishedReportCard;
          objectionNotices?: PublicObjectionNoticeItem[];
          yearId?: number;
        }>('/api/public/results', {
          method: 'POST',
          body: JSON.stringify({
            inquiryCode: code,
            examId: isAll ? 'all' : Number(selectedValue),
            ...(selectedYearId ? { yearId: selectedYearId } : {}),
            ...(usePublishSlug ? { publishSlug: usePublishSlug } : {}),
          }),
        });
        let changed = false;
        const nextNotices = data.objectionNotices || [];
        if (!areValuesStructurallyEqual(objectionNoticesRef.current, nextNotices)) {
          setObjectionNotices(nextNotices);
          changed = true;
        }
        setResultYearId(data.yearId ?? selectedYearId ?? null);
        if (data.mode === 'all' && data.allReport) {
          if (!areValuesStructurallyEqual(allReportRef.current, data.allReport)) {
            setAllReport(data.allReport);
            changed = true;
          }
          if (reportRef.current !== null) setReport(null);
          saveOfflineStudentResults(code, data.yearId ?? selectedYearId, 'all', data);
        } else if (data.report) {
          if (!areValuesStructurallyEqual(reportRef.current, data.report)) {
            setReport(data.report);
            changed = true;
          }
          if (allReportRef.current !== null) setAllReport(null);
          setReportExamId(data.examId ?? (isAll ? null : Number(selectedValue)));
          saveOfflineStudentResults(
            code,
            data.yearId ?? selectedYearId,
            isAll ? 'all' : String(selectedValue),
            data
          );
        }
        if (changed) {
          setSyncNotice('تمت مزامنة أحدث تحديثات النتائج والدرجات تلقائياً.');
        }
      }
    } catch {
      // If all published grades were withdrawn, reload inquiry normally to show empty notice
      if (reportRef.current || allReportRef.current) {
        setReport(null);
        setAllReport(null);
        setError('تم سحب أو تعديل النتائج المنشورة مؤخراً من قبل الإدارة.');
      }
    }
  }, [activeLink, inquiryCode, inquiryMode, parentSessionActive, selectedValue, selectedYearId]);

  const silentRefreshRef = useRef(silentRefreshActiveInquiry);
  silentRefreshRef.current = silentRefreshActiveInquiry;

  // Direct Firestore real-time listeners for active parent inquiry (grades or attendance)
  useEffect(() => {
    const code = normalizeCompactId(inquiryCode);
    if (!parentSessionActive || !code) return;
    const activeYear = resultYearId ?? selectedYearId ?? null;

    let seenInitialGrades = false;
    let seenInitialAttendance = false;

    const unsubGrades =
      inquiryMode === 'grades'
        ? subscribeToStudentPublishedGrades(code, activeYear, () => {
            if (!seenInitialGrades) {
              seenInitialGrades = true;
              if (!reportRef.current && !allReportRef.current) {
                void silentRefreshRef.current();
              }
              return;
            }
            void silentRefreshRef.current();
          })
        : () => {};

    const unsubAtt =
      inquiryMode === 'attendance'
        ? subscribeToStudentAttendance(code, activeYear, () => {
            if (!seenInitialAttendance) {
              seenInitialAttendance = true;
              if (!attendanceReportRef.current) {
                void silentRefreshRef.current();
              }
              return;
            }
            void silentRefreshRef.current();
          })
        : () => {};

    return () => {
      unsubGrades();
      unsubAtt();
    };
  }, [inquiryCode, inquiryMode, parentSessionActive, resultYearId, selectedYearId]);

  const handleIncomingSyncSignal = useCallback(
    (signal: Pick<SyncEvent, 'academicYearId' | 'category' | 'action' | 'isPublished' | 'examId'>) => {
      if (
        signal.category === 'announcements' ||
        signal.category === 'settings' ||
        signal.category === 'structure'
      ) {
        onRefreshBootstrap?.();
      }
      const hasActiveReport = Boolean(report || allReport || attendanceReport);
      const activeTab: 'grades' | 'attendance' = attendanceReport ? 'attendance' : inquiryMode;
      if (
        shouldAutoRefreshPublicInquiry(signal, {
          activeTab,
          hasActiveReport,
          activeYearId: resultYearId ?? selectedYearId ?? null,
        })
      ) {
        void silentRefreshRef.current();
      }
    },
    [allReport, attendanceReport, inquiryMode, onRefreshBootstrap, report, resultYearId, selectedYearId]
  );

  const {
    events: syncEvents,
    publicSyncMode,
    syncing,
    syncNow,
  } = useRealtimeSync({
    isAdmin: false,
    yearId: selectedYearId,
    onEvent: handleIncomingSyncSignal,
    onRevisionChange: (rev) =>
      handleIncomingSyncSignal({
        academicYearId: rev.academicYearId,
        category: rev.category,
        action: rev.action,
        isPublished: rev.isPublished,
        examId: null,
      }),
    onSettingsSync: (nextSettings) => {
      onSettingsUpdated?.(nextSettings);
      onRefreshBootstrap?.();
    },
  });

  const effectivePublicSyncMode = publicSyncMode || settings.publicSyncMode || 'all_updates';
  const visibleSyncEvents = useMemo(
    () => filterPublicSyncEvents(syncEvents, effectivePublicSyncMode, syncCategoryFilter),
    [effectivePublicSyncMode, syncCategoryFilter, syncEvents]
  );

  const handleManualPublicSync = async () => {
    await syncNow();
    if (report || allReport || attendanceReport) {
      await silentRefreshActiveInquiry();
    }
  };

  const handleInquiry = async (e: FormEvent) => {
    e.preventDefault();
    setSyncNotice(null);
    if (inquiryMode === 'attendance') {
      await runAttendanceInquiry(inquiryCode);
    } else {
      await runInquiry(inquiryCode, selectedValue);
    }
  };

  const handleClearPublishLink = () => {
    setActiveLink(null);
    setLinkNotice(null);
    setExamId('all');
    if (window.location.search) {
      window.history.replaceState(null, '', '/');
    }
  };

  const publishedExamChoices = useMemo(() => {
    if (allReport) {
      return allReport.exams
        .map((ex) => ({
          examId: ex.examId,
          examName: ex.examName,
          subjects: ex.rows
            .filter((r) => r.score !== null)
            .map((r) => ({
              subjectId: r.subjectId,
              subjectName: r.subjectName,
              score: r.score,
            })),
        }))
        .filter((ex) => ex.subjects.length > 0);
    }
    if (report && reportExamId) {
      const scoredSubjects = report.rows
        .filter((r) => r.score !== null)
        .map((r) => ({
          subjectId: r.subjectId,
          subjectName: r.subjectName,
          score: r.score,
        }));
      if (scoredSubjects.length === 0) return [];
      return [
        {
          examId: reportExamId,
          examName: report.examName,
          subjects: scoredSubjects,
        },
      ];
    }
    return [];
  }, [allReport, report, reportExamId]);

  const activeObjExam = useMemo(
    () =>
      publishedExamChoices.find((e) => String(e.examId) === objExamId) ??
      publishedExamChoices[0] ??
      null,
    [publishedExamChoices, objExamId]
  );

  const handleOpenObjectionForm = () => {
    const firstExam = publishedExamChoices[0];
    setObjExamId(firstExam ? String(firstExam.examId) : '');
    setObjSubjectId(firstExam?.subjects[0] ? String(firstExam.subjects[0].subjectId) : '');
    setObjReason('');
    setObjError(null);
    setObjSuccess(null);
    setShowObjectionForm(true);
  };

  const handleSubmitObjection = async (e: FormEvent) => {
    e.preventDefault();
    setObjError(null);
    setObjSuccess(null);

    const authGuard = await requireFirebaseAuthForWrite('إرسال اعتراض على الدرجة');
    if (!authGuard.ok) {
      setObjError(authGuard.message);
      return;
    }

    const targetExam = activeObjExam?.examId;
    const targetSubject = Number(objSubjectId || activeObjExam?.subjects[0]?.subjectId);
    const trimmedReason = objReason.trim();
    if (!targetExam || !targetSubject) {
      setObjError('يرجى تحديد الامتحان والمادة الدراسية.');
      return;
    }
    if (trimmedReason.length < 4) {
      setObjError('يرجى كتابة سبب واضح للاعتراض (4 أحرف على الأقل).');
      return;
    }

    setObjSubmitting(true);
    try {
      await apiFetch('/api/public/objections', {
        method: 'POST',
        body: JSON.stringify({
          yearId: resultYearId ?? selectedYearId,
          inquiryCode: normalizeCompactId(inquiryCode),
          examId: targetExam,
          subjectId: targetSubject,
          reason: trimmedReason,
        }),
      });
      setObjSuccess('تم استلام اعتراضك بنجاح وسيتم تدقيقه من قبل الإدارة واللجنة الامتحانية.');
      setObjReason('');
      setShowObjectionForm(false);
    } catch (err: any) {
      if (err?.status === 401 || err?.data?.errorKind === 'auth') {
        setObjError(err?.message || 'يلزم تسجيل الدخول بحساب Google الموثق قبل إرسال الاعتراض.');
      } else {
        const classified = classifyFirestoreError(err, 'objections');
        setObjError(err?.message || classified.userMessage);
      }
    } finally {
      setObjSubmitting(false);
    }
  };

  const hasResultPanel = Boolean(
    report ||
      allReport ||
      attendanceReport ||
      registeredStudentInfo ||
      error ||
      (inquiryMode === 'grades' &&
        parentGradesSubTab === 'daily_evaluation' &&
        inquiryCode.trim().length > 0)
  );

  return (
    <main
      id="top"
      style={homeBgStyle.backgroundColor || homeBgStyle.backgroundImage ? homeBgStyle : undefined}
      className={`flex-1 flex flex-col overflow-x-clip ${
        hasResultPanel ? 'pb-14' : 'pb-4'
      } ${
        homeBgStyle.backgroundColor || homeBgStyle.backgroundImage
          ? ''
          : 'bg-[#F8FAFC] dark:bg-[#071224]'
      }`}
    >
      {/* Compact Institutional Header & Unified 4-Role Login Portal */}
      <section
        className={`no-print relative bg-[#0B1F3A] text-white border-b border-[#C59B27]/50 ${
          hasResultPanel ? '' : 'flex-1 flex flex-col justify-center pb-28 sm:pb-14'
        }`}
      >
        <div className="relative max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3.5 min-w-0">
              <div className="w-14 h-14 sm:w-16 sm:h-16 rounded-full overflow-hidden shrink-0 border-2 border-[#C59B27]/60 shadow-sm">
                <img
                  src={settings.emblemUrl}
                  alt={`شعار ${settings.schoolName}`}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover scale-[1.06]"
                />
              </div>
              <div className="min-w-0 space-y-0.5">
                <p className="text-[11px] sm:text-xs font-semibold text-[#C59B27] truncate">
                  {settings.republicHeader} · {settings.ministryHeader}
                </p>
                <h1 className="font-display text-xl sm:text-2xl lg:text-3xl font-extrabold text-white truncate">
                  {settings.schoolName}
                </h1>
                <p className="text-[11px] sm:text-xs text-slate-300">
                  {settings.directorate} · العام الدراسي{' '}
                  <span dir="ltr" className="font-bold text-[#C59B27] tabular-nums">
                    {settings.academicYear}
                  </span>
                </p>
              </div>
            </div>

          </div>

          {/* Focal Unified 4-Role Entry Card */}
          <div id="results-portal" className="max-w-2xl mx-auto w-full">
            <div className="w-full bg-white dark:bg-slate-900 text-[#0F172A] dark:text-slate-100 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-lg p-5 sm:p-6 space-y-4">
              {/* 4-Role Selector */}
              <div className="space-y-2 border-b border-slate-100 dark:border-slate-800 pb-3.5">
                <div
                  role="tablist"
                  aria-label="تحديد صفة المستخدم"
                  className="ui-subtab-bar grid-cols-2 sm:grid-cols-4"
                >
                  {(
                    [
                      { key: 'student', label: 'الطالب', icon: GraduationCap },
                      { key: 'parent', label: 'ولي الأمر', icon: Users },
                      { key: 'teacher', label: 'الأستاذ', icon: Briefcase },
                      { key: 'admin', label: 'الإدارة', icon: ShieldCheck },
                    ] as const
                  ).map((item) => {
                    const Icon = item.icon;
                    const isActive = entryRole === item.key;
                    return (
                      <button
                        key={item.key}
                        type="button"
                        role="tab"
                        aria-selected={isActive}
                        data-active={isActive ? 'true' : 'false'}
                        onClick={() => {
                          setEntryRole(item.key);
                          setError(null);
                          setStudentAuthError(null);
                          setStaffError(null);
                          setStaffNotice(null);
                          setFirstTimeGoogleStep(null);
                          setPendingStaffGoogle(null);
                        }}
                        className="ui-subtab-btn"
                      >
                        <Icon className="w-3.5 h-3.5 shrink-0" />
                        <span>{item.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* ROLE 1: STUDENT (National ID + Single Google Account Binding + Persistent Session) */}
              {entryRole === 'student' && (
                <div className="space-y-4">
                  <h2 className="font-display text-lg font-extrabold text-[#0B1F3A] dark:text-white">
                    دخول الطالب
                  </h2>

                  <form onSubmit={handleStudentGoogleLogin} className="space-y-3.5">
                    <div className="space-y-1.5">
                      <label
                        htmlFor="student-national-id"
                        className="block text-sm font-bold text-[#0B1F3A]"
                      >
                        رقم البطاقة الوطنية للطالب
                      </label>
                        <input
                          id="student-national-id"
                          type="text"
                          inputMode="numeric"
                          value={studentNationalId}
                          onChange={(e) => setStudentNationalId(e.target.value)}
                          placeholder="أدخل رقم البطاقة الوطنية"
                          className="w-full min-h-[46px] px-4 py-3 text-base rounded-xl border border-slate-300 focus:border-[#1E4E8C] focus:outline-2 focus:outline-[#1E4E8C]/20 tracking-wider tabular-nums font-mono placeholder:tracking-normal placeholder:font-sans"
                          required
                        />
                      </div>

                      {studentAuthError && (
                        <div
                          role="alert"
                          className="flex items-start gap-2.5 p-3.5 rounded-xl bg-red-50 border border-red-200 text-red-800 text-xs sm:text-sm font-semibold"
                        >
                          <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                          <span>{studentAuthError}</span>
                        </div>
                      )}

                      <button
                        type="submit"
                        disabled={studentAuthBusy}
                        className="w-full min-h-[48px] flex items-center justify-center gap-2.5 px-5 py-3 bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white font-bold text-sm sm:text-base rounded-xl transition-colors cursor-pointer disabled:opacity-60 shadow-xs"
                      >
                        <svg className="w-4 h-4 shrink-0" viewBox="0 0 48 48" aria-hidden="true">
                          <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
                          <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
                          <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
                          <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
                        </svg>
                        <span>
                          {studentAuthBusy
                            ? 'جاري التحقق من الهوية وحساب Google...'
                            : 'الدخول وربط حساب Google الخاص بالطالب'}
                        </span>
                      </button>
                    </form>

                    <div className="p-3 rounded-xl bg-amber-50/70 border border-amber-200 text-[11px] sm:text-xs text-amber-950 leading-relaxed">
                      <strong>تنبيه أمان:</strong> رقم البطاقة الوطنية يرتبط بحساب Google واحد فقط. إذا حاولت الدخول بحساب جديد سيتم تحويلك تلقائياً لنموذج إثبات الهوية لمراجعة الإدارة.
                    </div>
                  </div>
                )}

                {/* ROLE 2: PARENT DIRECT INQUIRY (No Account / No Google Sign-In) */}
                {entryRole === 'parent' && (
                  <div className="space-y-4">
                    <div className="space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h2 className="font-display text-lg font-extrabold text-[#0B1F3A]">
                          {inquiryMode === 'attendance'
                            ? 'استعلام ولي الأمر: الغيابات والإنذارات'
                            : 'استعلام ولي الأمر'}
                        </h2>
                        {(parentSessionActive || report || allReport || attendanceReport || registeredStudentInfo) && (
                          <button
                            type="button"
                            onClick={() => void handleParentLogout()}
                            className="inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 rounded-lg bg-red-50 hover:bg-red-100 border border-red-200 text-red-700 text-xs font-extrabold transition-colors cursor-pointer"
                          >
                            <LogOut className="w-3.5 h-3.5" />
                            <span>تسجيل الخروج</span>
                          </button>
                        )}
                      </div>
                      <div
                        role="tablist"
                        aria-label="نوع الاستعلام"
                        className="ui-subtab-bar grid-cols-2"
                      >
                        <button
                          type="button"
                          role="tab"
                          aria-selected={inquiryMode === 'grades'}
                          data-active={inquiryMode === 'grades' ? 'true' : 'false'}
                          onClick={() => {
                            setInquiryMode('grades');
                            setError(null);
                          }}
                          className="ui-subtab-btn"
                        >
                          <BookOpen className="w-3.5 h-3.5 shrink-0" />
                          <span>كشف الدرجات</span>
                        </button>
                        <button
                          type="button"
                          role="tab"
                          aria-selected={inquiryMode === 'attendance'}
                          data-active={inquiryMode === 'attendance' ? 'true' : 'false'}
                          onClick={() => {
                            setInquiryMode('attendance');
                            setError(null);
                          }}
                          className="ui-subtab-btn"
                        >
                          <CalendarX2 className="w-3.5 h-3.5 shrink-0" />
                          <span>الغيابات والإنذارات</span>
                        </button>
                      </div>
                    </div>

                    {activeLink && (
                      <div className="flex items-start justify-between gap-2 bg-[#0B1F3A] text-white rounded-xl p-3.5 text-xs sm:text-sm border border-[#C59B27]/50">
                        <div className="flex items-start gap-2.5">
                          <Link2 className="w-4 h-4 text-[#C59B27] shrink-0 mt-0.5" />
                          <div className="space-y-0.5">
                            <p className="font-bold text-[#C59B27]">رابط نشر مخصص</p>
                            <p className="text-slate-100 font-semibold leading-snug">
                              {activeLink.title}
                            </p>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={handleClearPublishLink}
                          title="العودة للاستعلام العام"
                          aria-label="العودة للاستعلام العام"
                          className="p-1.5 text-slate-300 hover:text-white rounded cursor-pointer shrink-0"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                    )}

                    {linkNotice && (
                      <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-xs">
                        {linkNotice}
                      </div>
                    )}

                    <form onSubmit={handleInquiry} className="space-y-3.5">
                      <div className="space-y-1">
                        <label
                          htmlFor="academic-year-select"
                          className="block text-xs sm:text-sm font-bold text-[#0B1F3A]"
                        >
                          العام الدراسي
                        </label>
                        <select
                          id="academic-year-select"
                          value={selectedYearId ? String(selectedYearId) : ''}
                          onChange={(e) => {
                            const val = Number(e.target.value);
                            if (val && onSelectYear) {
                              setReport(null);
                              setAllReport(null);
                              setAttendanceReport(null);
                              setRegisteredStudentInfo(null);
                              setObjectionNotices([]);
                              setError(null);
                              onSelectYear(val);
                            }
                          }}
                          className="w-full"
                        >
                          {academicYears.length > 0 ? (
                            academicYears.map((yr) => (
                              <option key={yr.id} value={yr.id}>
                                {yr.name} {yr.isCurrent ? '(العام الحالي)' : ''}
                              </option>
                            ))
                          ) : (
                            <option value="">{settings.academicYear}</option>
                          )}
                        </select>
                      </div>

                      <div className="space-y-1">
                        <label
                          htmlFor="inquiry-code"
                          className="block text-xs sm:text-sm font-bold text-[#0B1F3A]"
                        >
                          رقم البطاقة الوطنية
                        </label>
                        <input
                          id="inquiry-code"
                          type="text"
                          inputMode="numeric"
                          value={inquiryCode}
                          onChange={(e) => setInquiryCode(e.target.value)}
                          placeholder="أدخل رقم البطاقة الوطنية"
                          className="w-full min-h-[44px] px-4 py-2.5 text-base rounded-lg border border-slate-300 focus:border-[#1E4E8C] tracking-wider tabular-nums font-mono placeholder:tracking-normal placeholder:font-sans"
                          required
                        />
                      </div>

                      {inquiryMode === 'grades' ? (
                        <div className="space-y-3">
                          <div className="space-y-1">
                            <label
                              htmlFor="exam-select"
                              className="block text-xs sm:text-sm font-bold text-[#0B1F3A]"
                            >
                              تحديد امتحان معين أو سعي (لخيار الامتحان المحدد)
                            </label>
                            <select
                              id="exam-select"
                              value={specificExamId}
                              onChange={(e) => {
                                setSpecificExamId(e.target.value);
                                setExamId(e.target.value);
                              }}
                              className="w-full"
                            >
                              {exams.map((ex) => (
                                <option key={ex.id} value={ex.id}>
                                  {ex.name}
                                </option>
                              ))}
                            </select>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                            <button
                              type="button"
                              disabled={loading}
                              onClick={() => {
                                setSyncNotice(null);
                                setParentGradesSubTab('official');
                                setExamId('all');
                                void runInquiry(inquiryCode, 'all');
                              }}
                              className="w-full min-h-[46px] flex items-center justify-center gap-2 px-4 py-3 bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white font-bold text-xs sm:text-sm rounded-xl transition-colors cursor-pointer disabled:opacity-60"
                            >
                              <Search className="w-4 h-4 text-[#C59B27]" />
                              <span>{loading && examId === 'all' ? 'جاري التحميل...' : 'عرض كل النتائج'}</span>
                            </button>

                            <button
                              type="button"
                              disabled={loading || !specificExamId}
                              onClick={() => {
                                setSyncNotice(null);
                                setParentGradesSubTab('official');
                                const target = specificExamId || (exams[0] ? String(exams[0].id) : '');
                                if (target) {
                                  setExamId(target);
                                  void runInquiry(inquiryCode, target);
                                }
                              }}
                              className="w-full min-h-[46px] flex items-center justify-center gap-2 px-4 py-3 bg-[#C59B27] hover:bg-[#b58c1f] text-[#0B1F3A] font-extrabold text-xs sm:text-sm rounded-xl transition-colors cursor-pointer disabled:opacity-60"
                            >
                              <BookOpen className="w-4 h-4" />
                              <span>
                                {loading && examId !== 'all' ? 'جاري التحميل...' : 'عرض نتيجة امتحان محدد'}
                              </span>
                            </button>
                          </div>

                          <button
                            type="button"
                            disabled={!inquiryCode.trim()}
                            onClick={() => {
                              setError(null);
                              setAttendanceReport(null);
                              setReport(null);
                              setAllReport(null);
                              setRegisteredStudentInfo(null);
                              setInquiryMode('grades');
                              setParentGradesSubTab('daily_evaluation');
                            }}
                            className="w-full min-h-[44px] flex items-center justify-center gap-2 px-4 py-2.5 bg-slate-100 hover:bg-slate-200 border border-slate-300 text-[#0B1F3A] font-extrabold text-xs sm:text-sm rounded-xl transition-colors cursor-pointer disabled:opacity-50"
                          >
                            <ClipboardCheck className="w-4 h-4 text-[#C59B27]" />
                            <span>عرض التقييم اليومي للطالب</span>
                          </button>
                        </div>
                      ) : (
                        <button
                          type="submit"
                          disabled={loading}
                          className="w-full min-h-[46px] flex items-center justify-center gap-2 px-6 py-3 bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white font-bold text-sm sm:text-base rounded-xl transition-colors cursor-pointer disabled:opacity-60"
                        >
                          <Search className="w-5 h-5 text-[#C59B27]" />
                          <span>{loading ? 'جاري الاستعلام...' : 'عرض سجل الغيابات والإنذارات'}</span>
                        </button>
                      )}
                    </form>

                    {error && (
                      <div
                        role="alert"
                        className="flex flex-wrap items-start justify-between gap-2.5 p-3.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-xs sm:text-sm"
                      >
                        <div className="flex items-start gap-2.5 min-w-0 flex-1">
                          <AlertCircle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                          <p className="leading-relaxed">{error}</p>
                        </div>
                        {errorRetryable && lastRetryActionRef.current && (
                          <button
                            type="button"
                            onClick={() => lastRetryActionRef.current?.()}
                            className="inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 rounded-lg bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white text-xs font-bold cursor-pointer shrink-0"
                          >
                            <RefreshCw className="w-3.5 h-3.5 text-[#C59B27]" />
                            <span>إعادة المحاولة</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {/* ROLES 3 & 4: TEACHER & MANAGEMENT (ADMIN + ASSISTANTS FULL ACCESS) */}
                {(entryRole === 'teacher' || entryRole === 'admin') && (
                  <div className="space-y-4">
                    <h2 className="font-display text-lg font-extrabold text-[#0B1F3A]">
                      {entryRole === 'admin' ? 'دخول الإدارة' : 'دخول الأستاذ'}
                    </h2>

                    <form onSubmit={handleStaffPasswordLogin} className="space-y-3.5">
                      <div className="space-y-1">
                        <label
                          htmlFor="portal-staff-username"
                          className="block text-xs sm:text-sm font-bold text-[#0B1F3A]"
                        >
                          اسم المستخدم
                        </label>
                        <div className="relative">
                          <input
                            id="portal-staff-username"
                            type="text"
                            autoComplete="username"
                            dir="ltr"
                            value={staffUsername}
                            onChange={(e) => {
                              setStaffUsername(e.target.value);
                              setFirstTimeGoogleStep(null);
                              setPendingStaffGoogle(null);
                            }}
                            placeholder="username"
                            className="w-full min-h-[44px] px-4 py-2 pr-10 text-sm rounded-lg border border-slate-300 focus:border-[#1E4E8C] bg-white"
                            required
                          />
                          <span className="absolute inset-y-0 right-0 px-3 flex items-center pointer-events-none text-slate-400">
                            <User className="w-4 h-4" />
                          </span>
                        </div>
                      </div>

                      <div className="space-y-1">
                        <label
                          htmlFor="portal-staff-password"
                          className="block text-xs sm:text-sm font-bold text-[#0B1F3A]"
                        >
                          كلمة المرور
                        </label>
                        <div className="relative">
                          <input
                            id="portal-staff-password"
                            type={showStaffPassword ? 'text' : 'password'}
                            autoComplete="current-password"
                            dir="ltr"
                            value={staffPassword}
                            onChange={(e) => {
                              setStaffPassword(e.target.value);
                              setFirstTimeGoogleStep(null);
                            }}
                            placeholder="••••••••"
                            className="w-full min-h-[44px] px-4 py-2 pl-11 pr-10 text-sm rounded-lg border border-slate-300 focus:border-[#1E4E8C] bg-white"
                            required
                          />
                          <span className="absolute inset-y-0 right-0 px-3 flex items-center pointer-events-none text-slate-400">
                            <Lock className="w-4 h-4" />
                          </span>
                          <button
                            type="button"
                            onClick={() => setShowStaffPassword((p) => !p)}
                            aria-label={showStaffPassword ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}
                            className="absolute inset-y-0 left-0 px-3 flex items-center text-slate-500 hover:text-[#0B1F3A] cursor-pointer"
                          >
                            {showStaffPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                          </button>
                        </div>
                      </div>

                      {firstTimeGoogleStep && (
                        <div className="p-3.5 rounded-xl bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800 space-y-2.5">
                          <div className="space-y-1">
                            <p className="text-xs font-extrabold text-[#0B1F3A] dark:text-white">
                              ربط حساب Google (مطلوب عند أول تسجيل دخول فقط)
                            </p>
                            <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
                              مرحباً <strong className="text-[#0B1F3A] dark:text-white">{firstTimeGoogleStep.fullName}</strong>، لإتمام تسجيل الدخول لأول مرة يرجى اختيار حساب Google الخاص بك للمتابعة والربط الدائم.
                            </p>
                          </div>
                          <button
                            type="button"
                            disabled={staffBusy}
                            onClick={() => void runGoogleSelectAndCompleteStaffLogin()}
                            className="w-full min-h-[44px] flex items-center justify-center gap-2.5 py-2.5 px-4 bg-[#1E4E8C] hover:bg-[#0B1F3A] text-white font-bold text-xs sm:text-sm rounded-xl whitespace-nowrap cursor-pointer disabled:opacity-50"
                          >
                            <svg className="w-4 h-4 shrink-0 bg-white rounded-md p-0.5" viewBox="0 0 48 48" aria-hidden="true">
                              <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
                              <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
                              <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
                              <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
                            </svg>
                            <span>عرض حسابات Google والمتابعة بالربط</span>
                          </button>
                        </div>
                      )}

                      {staffNotice && (
                        <div className="p-3 rounded-lg bg-amber-50 border border-amber-300 text-amber-950 text-xs font-semibold">
                          {staffNotice}
                        </div>
                      )}

                      {staffError && (
                        <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-800 text-xs font-semibold">
                          {staffError}
                        </div>
                      )}

                      <button
                        type="submit"
                        disabled={staffBusy}
                        className="w-full min-h-[44px] flex items-center justify-center gap-2 py-2.5 bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white font-bold text-sm rounded-xl cursor-pointer disabled:opacity-50"
                      >
                        <Lock className="w-4 h-4 text-[#C59B27]" />
                        <span>
                          {staffBusy ? 'جاري التحقق...' : 'تسجيل الدخول'}
                        </span>
                      </button>
                      <p className="text-[11px] text-slate-500 text-center">
                        عند التسجيل لأول مرة فقط يُطلب ربط الحساب بحساب Google الخاص بك.
                      </p>
                    </form>

                    <div className="relative flex items-center py-0.5">
                      <div className="flex-grow border-t border-slate-200" />
                      <span className="mx-3 shrink text-xs font-semibold text-slate-400">
                        أو الدخول المباشر بحساب Google المربوط
                      </span>
                      <div className="flex-grow border-t border-slate-200" />
                    </div>

                    <button
                      type="button"
                      disabled={staffBusy}
                      onClick={() => void handleStaffGoogleDirectLogin()}
                      className="w-full min-h-[44px] flex items-center justify-center gap-2.5 py-2.5 px-4 bg-white hover:bg-slate-50 border border-slate-300 text-[#0B1F3A] font-bold text-xs sm:text-sm rounded-xl cursor-pointer disabled:opacity-50"
                    >
                      <svg className="w-4 h-4 shrink-0" viewBox="0 0 48 48" aria-hidden="true">
                        <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
                        <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
                        <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
                        <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
                      </svg>
                      <span>الدخول المباشر بحساب Google المربوط</span>
                    </button>
                  </div>
                )}
              </div>
          </div>
        </div>
      </section>

      {mismatchContext && (
        <AccountChangeRequestModal
          {...mismatchContext}
          onClose={() => setMismatchContext(null)}
        />
      )}

      {/* Full-Screen Parent Result / Absence / Daily Evaluation Workspace */}
      {entryRole === 'parent' &&
        (report ||
          allReport ||
          attendanceReport ||
          registeredStudentInfo ||
          (inquiryMode === 'grades' &&
            parentGradesSubTab === 'daily_evaluation' &&
            inquiryCode.trim().length > 0)) && (() => {
          const activeStudentName =
            report?.student.fullName ||
            allReport?.student.fullName ||
            attendanceReport?.student.fullName ||
            registeredStudentInfo?.fullName ||
            `طالب (${inquiryCode.trim()})`;
          const activeClassSection = report?.student
            ? `${report.student.className} — شعبة ${report.student.sectionName}`
            : allReport?.student
              ? `${allReport.student.className} — شعبة ${allReport.student.sectionName}`
              : attendanceReport?.student
                ? `${attendanceReport.student.className} — شعبة ${attendanceReport.student.sectionName}`
                : registeredStudentInfo
                  ? `${registeredStudentInfo.className} — شعبة ${registeredStudentInfo.sectionName}`
                  : '';
          const activeYearName =
            academicYears.find((y) => y.id === (resultYearId ?? selectedYearId))?.name ??
            settings.academicYear;

          const closeParentFullscreen = () => {
            setReport(null);
            setReportExamId(null);
            setAllReport(null);
            setAttendanceReport(null);
            setRegisteredStudentInfo(null);
            setParentGradesSubTab('official');
            setObjectionNotices([]);
            setShowObjectionForm(false);
            setSyncNotice(null);
            setError(null);
          };

          return (
            <div
              role="dialog"
              aria-modal="true"
              aria-label="عرض نتائج وغيابات الطالب بملء الشاشة"
              className="fixed inset-0 z-50 overflow-y-auto bg-[#F8FAFC] dark:bg-[#071224] print:static print:inset-auto print:overflow-visible print:bg-white"
            >
              {/* Sticky Full-Screen Bar */}
              <header className="no-print sticky top-0 z-30 bg-[#0B1F3A] text-white border-b border-[#C59B27]/50 shadow-md">
                <div className="w-full max-w-[1600px] mx-auto px-3 sm:px-5 py-2 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <button
                      type="button"
                      onClick={closeParentFullscreen}
                      className="ui-btn-uniform bg-white/10 hover:bg-white/20 text-white border border-white/15 cursor-pointer shrink-0"
                    >
                      <ArrowRight className="w-3.5 h-3.5 text-[#C59B27]" />
                      <span>عودة للاستعلام</span>
                    </button>
                    <div className="min-w-0">
                      <h2 className="font-display text-sm sm:text-base font-extrabold text-white truncate">
                        {activeStudentName}
                      </h2>
                      <p className="text-[11px] text-slate-300 truncate tabular-nums">
                        {activeClassSection ? `${activeClassSection} · ` : ''}
                        <span className="font-mono text-[#F6E29D]">{inquiryCode.trim()}</span> ·{' '}
                        {activeYearName}
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-3 sm:flex items-center gap-1.5 w-full sm:w-auto">
                    <button
                      type="button"
                      disabled={loading}
                      onClick={() => {
                        setInquiryMode('grades');
                        setParentGradesSubTab('official');
                        if (!report && !allReport && inquiryCode.trim()) {
                          void runInquiry(inquiryCode, selectedValue);
                        }
                      }}
                      className={`ui-btn-uniform sm:min-w-[116px] cursor-pointer ${
                        !attendanceReport && parentGradesSubTab === 'official'
                          ? 'bg-[#C59B27] text-[#0B1F3A] border border-[#C59B27]'
                          : 'bg-white/10 hover:bg-white/20 text-white border border-white/15'
                      }`}
                    >
                      <BookOpen className="w-3.5 h-3.5" />
                      <span>كشف الدرجات</span>
                    </button>

                    <button
                      type="button"
                      disabled={loading || !inquiryCode.trim()}
                      onClick={() => {
                        setAttendanceReport(null);
                        setInquiryMode('grades');
                        setParentGradesSubTab('daily_evaluation');
                      }}
                      className={`ui-btn-uniform sm:min-w-[116px] cursor-pointer ${
                        !attendanceReport && parentGradesSubTab === 'daily_evaluation'
                          ? 'bg-[#C59B27] text-[#0B1F3A] border border-[#C59B27]'
                          : 'bg-white/10 hover:bg-white/20 text-white border border-white/15'
                      }`}
                    >
                      <ClipboardCheck className="w-3.5 h-3.5" />
                      <span>التقييم اليومي</span>
                    </button>

                    <button
                      type="button"
                      disabled={loading || !inquiryCode.trim()}
                      onClick={() => {
                        setInquiryMode('attendance');
                        setParentGradesSubTab('official');
                        void runAttendanceInquiry(inquiryCode);
                      }}
                      className={`ui-btn-uniform sm:min-w-[116px] cursor-pointer ${
                        Boolean(attendanceReport)
                          ? 'bg-[#C59B27] text-[#0B1F3A] border border-[#C59B27]'
                          : 'bg-white/10 hover:bg-white/20 text-white border border-white/15'
                      }`}
                    >
                      <CalendarX2 className="w-3.5 h-3.5" />
                      <span>الغيابات</span>
                    </button>

                    {parentSessionActive && (
                      <button
                        type="button"
                        onClick={() => void handleParentLogout()}
                        className="ui-btn-uniform col-span-3 sm:col-span-1 bg-rose-500/20 hover:bg-rose-500/35 border border-rose-300/30 text-rose-100 cursor-pointer"
                        title="تسجيل الخروج"
                      >
                        <LogOut className="w-3.5 h-3.5" />
                        <span>خروج</span>
                      </button>
                    )}
                  </div>
                </div>
              </header>

              <div className="min-h-[calc(100vh-64px)] pb-12 print:pb-0">
                {/* Auto-sync notice inside full-screen view */}
                {syncNotice && (
                  <div className="no-print w-full max-w-[1600px] mx-auto px-3 sm:px-5 pt-4">
                    <div
                      role="status"
                      className="flex items-center justify-between gap-3 p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs sm:text-sm"
                    >
                      <div className="flex items-center gap-2">
                        <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                        <span className="font-semibold">{syncNotice}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setSyncNotice(null)}
                        aria-label="إغلاق الإشعار"
                        className="p-1 text-emerald-700 hover:text-emerald-950 rounded cursor-pointer"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                )}

                {error && (
                  <div className="no-print w-full max-w-[1600px] mx-auto px-3 sm:px-5 pt-4">
                    <div
                      role="alert"
                      className="flex flex-wrap items-start justify-between gap-2.5 p-3.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-xs sm:text-sm"
                    >
                      <div className="flex items-start gap-2.5 min-w-0 flex-1">
                        <AlertCircle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                        <p className="leading-relaxed">{error}</p>
                      </div>
                      {errorRetryable && lastRetryActionRef.current && (
                        <button
                          type="button"
                          onClick={() => lastRetryActionRef.current?.()}
                          className="inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 rounded-lg bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white text-xs font-bold cursor-pointer shrink-0"
                        >
                          <RefreshCw className="w-3.5 h-3.5 text-[#C59B27]" />
                          <span>إعادة المحاولة</span>
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {/* Published Objection Results Notice */}
                {(report || allReport) && objectionNotices.length > 0 && (
                  <section
                    aria-label="نتائج الاعتراضات"
                    className="no-print w-full max-w-[1600px] mx-auto px-3 sm:px-5 pt-5"
                  >
                    <div className="bg-white border border-amber-300 rounded-xl p-4 sm:p-5 shadow-xs space-y-3">
                      <div className="flex items-center gap-2 text-[#0B1F3A]">
                        <MessageSquareWarning className="w-5 h-5 text-amber-600 shrink-0" />
                        <h3 className="font-display text-base sm:text-lg font-extrabold">
                          نتائج الاعتراضات المعلنة
                        </h3>
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        {objectionNotices.map((notice) => {
                          const isChanged = notice.status === 'mismatching';
                          return (
                            <div
                              key={notice.id}
                              className={`rounded-lg border p-3.5 text-sm space-y-1.5 ${
                                isChanged
                                  ? 'bg-amber-50/70 border-amber-300 text-amber-950'
                                  : 'bg-slate-50 border-slate-200 text-slate-800'
                              }`}
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2 font-bold">
                                <span>
                                  {notice.subjectName} — {notice.examName}
                                </span>
                                <span
                                  className={isChanged ? 'text-amber-800' : 'text-emerald-800'}
                                >
                                  {isChanged ? 'غير مطابقة (تم التعديل)' : 'مطابقة'}
                                </span>
                              </div>
                              <div className="text-xs text-slate-700 flex flex-wrap items-center gap-3 tabular-nums">
                                <span>الدرجة السابقة: {notice.recordedScore ?? '—'}</span>
                                {isChanged && notice.correctedScore !== null && (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <span className="font-bold text-amber-900">
                                      الدرجة المعدلة: {notice.correctedScore}
                                    </span>
                                  </>
                                )}
                              </div>
                              {notice.adminNote && (
                                <p className="text-xs text-slate-600">ملاحظة اللجنة: {notice.adminNote}</p>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </section>
                )}

                {/* Parent Daily Evaluation View */}
                {inquiryMode === 'grades' &&
                  parentGradesSubTab === 'daily_evaluation' &&
                  inquiryCode.trim().length > 0 && (
                    <section
                      id="parent-grades-section"
                      className="w-full max-w-[1600px] mx-auto px-3 sm:px-5 py-5 sm:py-6"
                    >
                      <StudentDailyEvaluationPanel
                        studentNationalId={inquiryCode.trim()}
                        studentName={
                          report?.student.fullName ||
                          allReport?.student.fullName ||
                          registeredStudentInfo?.fullName
                        }
                        academicYearId={resultYearId ?? selectedYearId}
                        academicYearLabel={activeYearName}
                        viewerMode="parent"
                      />
                    </section>
                  )}

                {/* Registered Student Verification Card (no published grades yet) */}
                {parentGradesSubTab === 'official' &&
                  registeredStudentInfo &&
                  !report &&
                  !allReport &&
                  !attendanceReport && (
                    <section
                      aria-label="بطاقة التحقق من تسجيل الطالب"
                      className="no-print max-w-4xl mx-auto px-3 sm:px-6 lg:px-8 py-6 sm:py-8"
                    >
                      <div className="bg-white border-2 border-[#C59B27]/60 rounded-2xl p-6 shadow-md space-y-4">
                        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-4">
                          <div className="flex items-center gap-3">
                            <div className="w-11 h-11 rounded-xl bg-[#0B1F3A] text-[#C59B27] flex items-center justify-center shrink-0">
                              <UserCheck className="w-6 h-6" />
                            </div>
                            <div>
                              <h3 className="font-display text-lg font-extrabold text-[#0B1F3A]">
                                {registeredStudentInfo.fullName}
                              </h3>
                              <p className="text-xs sm:text-sm text-slate-600 font-semibold tabular-nums">
                                رقم الهوية:{' '}
                                <span className="font-mono text-[#1E4E8C]">
                                  {registeredStudentInfo.inquiryCode}
                                </span>{' '}
                                · {registeredStudentInfo.className} — شعبة{' '}
                                {registeredStudentInfo.sectionName}
                              </p>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => setRegisteredStudentInfo(null)}
                            aria-label="إغلاق البطاقة"
                            className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg cursor-pointer"
                          >
                            <X className="w-5 h-5" />
                          </button>
                        </div>
                        <div className="flex items-start gap-2.5 p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-950 text-sm">
                          <Clock className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
                          <p className="leading-relaxed font-medium">
                            {registeredStudentInfo.message}
                          </p>
                        </div>
                      </div>
                    </section>
                  )}

                {/* Rendered Individual Report Card */}
                {parentGradesSubTab === 'official' && report && (
                  <section className="w-full max-w-[1600px] mx-auto px-3 sm:px-5 py-5 sm:py-6 print:p-0 print:m-0 print:max-w-none">
                    <ReportCard
                      report={report}
                      pdfParams={{
                        inquiryCode: inquiryCode.trim(),
                        examId: reportExamId ?? selectedValue,
                        yearId: resultYearId ?? selectedYearId,
                        publishSlug: activeLink?.slug,
                      }}
                      onShowAllResults={() => {
                        setExamId('all');
                        void runInquiry(inquiryCode, 'all');
                      }}
                      onReset={closeParentFullscreen}
                    />
                  </section>
                )}

                {parentGradesSubTab === 'official' && allReport && (
                  <section className="w-full max-w-[1600px] mx-auto px-3 sm:px-5 py-5 sm:py-6 print:p-0 print:m-0 print:max-w-none">
                    <AllResultsReportCard
                      allReport={allReport}
                      pdfParams={{
                        inquiryCode: inquiryCode.trim(),
                        examId: 'all',
                        yearId: resultYearId ?? selectedYearId,
                      }}
                      onReset={closeParentFullscreen}
                    />
                  </section>
                )}

                {attendanceReport && (
                  <section className="w-full max-w-[1600px] mx-auto px-3 sm:px-5 py-5 sm:py-6 print:p-0 print:m-0 print:max-w-none">
                    <AttendanceReportCard
                      report={attendanceReport}
                      onSwitchToGrades={() => {
                        setInquiryMode('grades');
                        setParentGradesSubTab('official');
                        void runInquiry(inquiryCode, selectedValue);
                      }}
                      onReset={closeParentFullscreen}
                    />
                  </section>
                )}

                {/* Grade Objection Submission Card */}
                {(report || allReport) &&
                  parentGradesSubTab === 'official' &&
                  publishedExamChoices.length > 0 && (
                    <section
                      aria-label="تقديم اعتراض على درجة"
                      className="no-print w-full max-w-[1600px] mx-auto px-3 sm:px-5 pb-10"
                    >
                      <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 shadow-xs space-y-4">
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <div className="space-y-0.5">
                            <h3 className="font-display text-base font-extrabold text-[#0B1F3A]">
                              تقديم اعتراض على درجة
                            </h3>
                            <p className="text-xs text-slate-600">
                              في حال وجود ملاحظة على درجة مادة منشورة يمكنك إرسال طلب اعتراض للمراجعة الرسمية.
                            </p>
                          </div>
                          {!showObjectionForm && (
                            <button
                              type="button"
                              onClick={handleOpenObjectionForm}
                              className="inline-flex items-center gap-2 min-h-[44px] px-4 py-2 text-xs sm:text-sm font-bold text-[#0B1F3A] bg-amber-50 hover:bg-amber-100 border border-amber-300 rounded-lg transition-colors cursor-pointer"
                            >
                              <MessageSquareWarning className="w-4 h-4 text-amber-700" />
                              <span>تقديم اعتراض على درجة</span>
                            </button>
                          )}
                        </div>

                        {objSuccess && (
                          <div
                            role="status"
                            className="flex items-start gap-2.5 p-3.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-900 text-sm"
                          >
                            <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
                            <span>{objSuccess}</span>
                          </div>
                        )}

                        {showObjectionForm && (
                          <form
                            onSubmit={handleSubmitObjection}
                            className="space-y-4 pt-3 border-t border-slate-100"
                          >
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                              <div className="space-y-1">
                                <label
                                  htmlFor="objection-exam-select"
                                  className="block text-xs font-bold text-slate-700"
                                >
                                  الامتحان المنشور
                                </label>
                                <select
                                  id="objection-exam-select"
                                  value={String(activeObjExam?.examId ?? '')}
                                  onChange={(e) => {
                                    const nextId = e.target.value;
                                    setObjExamId(nextId);
                                    const found = publishedExamChoices.find(
                                      (ex) => String(ex.examId) === nextId
                                    );
                                    setObjSubjectId(
                                      found?.subjects[0] ? String(found.subjects[0].subjectId) : ''
                                    );
                                  }}
                                  className="w-full min-h-[44px] px-3 py-2 text-sm rounded-lg border border-slate-300 bg-white"
                                >
                                  {publishedExamChoices.map((ex) => (
                                    <option key={ex.examId} value={ex.examId}>
                                      {ex.examName}
                                    </option>
                                  ))}
                                </select>
                              </div>

                              <div className="space-y-1">
                                <label
                                  htmlFor="objection-subject-select"
                                  className="block text-xs font-bold text-slate-700"
                                >
                                  المادة الدراسية
                                </label>
                                <select
                                  id="objection-subject-select"
                                  value={objSubjectId}
                                  onChange={(e) => setObjSubjectId(e.target.value)}
                                  className="w-full min-h-[44px] px-3 py-2 text-sm rounded-lg border border-slate-300 bg-white"
                                >
                                  {(activeObjExam?.subjects || []).map((subj) => (
                                    <option key={subj.subjectId} value={subj.subjectId}>
                                      {subj.subjectName} (الدرجة المرصودة: {subj.score})
                                    </option>
                                  ))}
                                </select>
                              </div>
                            </div>

                            <div className="space-y-1">
                              <label
                                htmlFor="objection-reason"
                                className="block text-xs font-bold text-slate-700"
                              >
                                سبب الاعتراض (إلزامي)
                              </label>
                              <textarea
                                id="objection-reason"
                                rows={3}
                                value={objReason}
                                onChange={(e) => setObjReason(e.target.value)}
                                placeholder="اذكر سبب الاعتراض بوضوح (مثال: عدم تطابق جمع الدفتر أو غياب غير مبرر)..."
                                className="w-full px-3 py-2.5 text-sm rounded-lg border border-slate-300 focus:border-[#1E4E8C] focus:outline-none"
                                required
                              />
                            </div>

                            {objError && (
                              <div
                                role="alert"
                                className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-800 text-xs sm:text-sm"
                              >
                                {objError}
                              </div>
                            )}

                            <div className="flex flex-wrap items-center gap-2">
                              <button
                                type="submit"
                                disabled={objSubmitting}
                                className="inline-flex items-center gap-2 min-h-[44px] px-5 py-2 text-sm font-bold text-white bg-[#0B1F3A] hover:bg-[#1E4E8C] rounded-lg cursor-pointer disabled:opacity-60"
                              >
                                <Send className="w-4 h-4 text-[#C59B27]" />
                                <span>{objSubmitting ? 'جاري الإرسال...' : 'إرسال الاعتراض'}</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => setShowObjectionForm(false)}
                                className="min-h-[44px] px-4 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-100 rounded-lg cursor-pointer"
                              >
                                إلغاء
                              </button>
                            </div>
                          </form>
                        )}
                      </div>
                    </section>
                  )}
              </div>
            </div>
          );
        })()}

      <SchoolInquiryBot
        senderRole={entryRole === 'parent' ? 'parent' : 'guest'}
        context={{
          schoolName: settings.schoolName,
          academicYear:
            academicYears.find((y) => y.id === selectedYearId)?.name || settings.academicYear,
          publishedAnnouncementsCount: announcements.filter(
            (a) => a.status === 'published' && (!a.audienceMode || a.audienceMode === 'all')
          ).length,
          latestAnnouncementTitle: announcements.find(
            (a) => a.status === 'published' && (!a.audienceMode || a.audienceMode === 'all')
          )?.title,
        }}
      />
    </main>
  );
}
