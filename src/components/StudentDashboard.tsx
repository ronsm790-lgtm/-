import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  Archive,
  Armchair,
  ArrowRight,
  BookOpen,
  CalendarRange,
  CalendarX2,
  CheckCircle2,
  ClipboardCheck,
  Home,
  Info,
  LogOut,
  MapPin,
  MessageSquare,
  MessageSquareWarning,
  Phone,
  RefreshCw,
  Send,
  ShieldCheck,
  User,
} from 'lucide-react';
import {
  getAcademicYearPermissions,
  resolveEffectiveSelectedYearId,
  resolveStudentProfileForYear,
} from '../lib/academicYearRules.ts';
import { apiFetch } from '../lib/api.ts';
import {
  fetchAttendanceForStudentFromFirestore,
  fetchGradesForStudentFromFirestore,
  getStudentFromFirestore,
  subscribeToStudentAttendance,
  subscribeToStudentPublishedGrades,
} from '../lib/firestoreService.ts';
import { isClientOffline } from '../lib/firebase.ts';
import { getSingleStudentFromFirestore, loadSchoolStructure } from '../lib/firestoreStore.ts';
import {
  classifyFirestoreError,
  normalizeCompactId,
  requireFirebaseAuthForWrite,
  saveUnifiedSessionCard,
  shouldShowNotEnrolledBanner,
  type IdentityErrorKind,
} from '../core/portalCore.ts';
import {
  buildAllPublishedReportCard,
  buildComputedSingleExamReportCard,
} from '../lib/gradeRules.ts';
import {
  subscribeToStudentInquiries,
} from '../lib/inquiriesService.ts';
import { countUnreadNotifications } from '../lib/notificationRules.ts';
import {
  registerPushNotificationsForUser,
  setupForegroundPushListener,
  subscribeToNotifications,
  syncPushNotificationsIfPermitted,
} from '../lib/notificationsService.ts';
import {
  loadOfflineStudentAttendance,
  loadOfflineStudentResults,
  saveOfflineStudentAttendance,
  saveOfflineStudentResults,
} from '../lib/offlineCache.ts';
import { saveWithOfflineFallback } from '../lib/offlineSync.ts';
import {
  subscribeToExamSchedules,
  subscribeToWeeklySchedules,
} from '../lib/schedulesService.ts';
import { filterExamScheduleForStudent } from '../lib/scheduleRules.ts';
import { areValuesStructurallyEqual } from '../lib/realtimeListenerManager.ts';
import {
  saveStoredStudentSession,
  updateStudentParentWhatsapp,
} from '../lib/superAppService.ts';
import { subscribeToStudentPublishedSeating } from '../lib/examSeatingService.ts';
import type {
  AcademicYear,
  AllPublishedReportCard,
  Announcement,
  AppNotification,
  AppNotificationNavigationTarget,
  Exam,
  ExamSeatAssignment,
  ExamSeatingPlan,
  ExamScheduleEntry,
  PublicAttendanceReport,
  PublicObjectionNoticeItem,
  PublicReportCard,
  SchoolSettings,
  Student,
  StudentPersistentSession,
  Subject,
  WeeklyScheduleEntry,
} from '../types/school.ts';
import { AttendanceReportCard } from './AttendanceReportCard.tsx';
import { HomeFeedSection } from './HomeFeedSection.tsx';
import { NotificationsCenterDrawer } from './NotificationsCenterDrawer.tsx';
import { AllResultsReportCard, ReportCard } from './ReportCard.tsx';
import { PrivateInquiryCenter } from './PrivateInquiryCenter.tsx';
import { StudentDailyEvaluationPanel } from './StudentDailyEvaluationPanel.tsx';
import { StudentSchedulesFullView } from './StudentSchedulesPanel.tsx';
import { UnifiedSubTabs } from './ui/UnifiedSubTabs.tsx';
import { useAppearance } from '../lib/appearanceContext.tsx';
import {
  HOME_BACKGROUND_PRESETS,
  resolveBackgroundStyle,
} from '../lib/appearancePreferences.ts';

type StudentTabKey = 'home' | 'schedules' | 'grades' | 'attendance' | 'profile';

interface StudentDashboardProps {
  session: StudentPersistentSession;
  settings: SchoolSettings;
  exams: Exam[];
  academicYears: AcademicYear[];
  selectedYearId: number | null;
  announcements: Announcement[];
  onSelectYear: (yearId: number) => void;
  onSessionUpdated: (next: StudentPersistentSession) => void;
  onLogout: () => void;
}

export function StudentDashboard({
  session,
  settings,
  exams,
  academicYears,
  selectedYearId,
  announcements,
  onSelectYear: _onSelectYear,
  onSessionUpdated,
  onLogout,
}: StudentDashboardProps) {
  const { prefs, setNotificationsHandler } = useAppearance();
  const homeBgStyle = resolveBackgroundStyle(
    prefs.homeBackground,
    HOME_BACKGROUND_PRESETS,
    prefs.themeMode
  );
  const [activeTab, setActiveTab] = useState<StudentTabKey>('home');
  const [homeSubTab, setHomeSubTab] = useState<'feed' | 'communication'>('feed');
  const [gradesSubTab, setGradesSubTab] = useState<'official' | 'daily_evaluation'>('official');
  const [schedulesSubTab, setSchedulesSubTab] = useState<'weekly' | 'exams' | 'seating'>('weekly');
  const [publishedSeatingBanner, setPublishedSeatingBanner] = useState<{
    plan: ExamSeatingPlan;
    assignment: ExamSeatAssignment;
  } | null>(null);
  const [selectedExamId, setSelectedExamId] = useState<string>('all');
  const [specificExamChoice, setSpecificExamChoice] = useState<string>(() =>
    exams[0] ? String(exams[0].id) : ''
  );

  const [loadingReport, setLoadingReport] = useState(false);
  const [report, setReport] = useState<PublicReportCard | null>(null);
  const [reportExamId, setReportExamId] = useState<number | null>(null);
  const [allReport, setAllReport] = useState<AllPublishedReportCard | null>(null);
  const [objectionNotices, setObjectionNotices] = useState<PublicObjectionNoticeItem[]>([]);
  const [gradesMessage, setGradesMessage] = useState<string | null>(null);
  const [gradesErrorRetryable, setGradesErrorRetryable] = useState(false);
  const [gradesErrorKind, setGradesErrorKind] = useState<IdentityErrorKind | null>(null);

  const [loadingAttendance, setLoadingAttendance] = useState(false);
  const [attendanceReport, setAttendanceReport] = useState<PublicAttendanceReport | null>(null);
  const [attendanceMessage, setAttendanceMessage] = useState<string | null>(null);
  const [attendanceErrorRetryable, setAttendanceErrorRetryable] = useState(false);
  const [attendanceErrorKind, setAttendanceErrorKind] = useState<IdentityErrorKind | null>(null);

  // Parent WhatsApp update on profile tab
  const [whatsappInput, setWhatsappInput] = useState(session.parentWhatsapp || '');
  const [savingWhatsapp, setSavingWhatsapp] = useState(false);
  const [profileMessage, setProfileMessage] = useState<string | null>(null);

  // Grade objection form
  const [showObjectionForm, setShowObjectionForm] = useState(false);
  const [objSubjectId, setObjSubjectId] = useState('');
  const [objExamId, setObjExamId] = useState('');
  const [objReason, setObjReason] = useState('');
  const [objSubmitting, setObjSubmitting] = useState(false);
  const [objNotice, setObjNotice] = useState<string | null>(null);

  // Notifications Center & Unread Inquiries Count
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [unreadInquiriesCount, setUnreadInquiriesCount] = useState(0);

  // Weekly & Exam Schedules State
  const [weeklySchedules, setWeeklySchedules] = useState<WeeklyScheduleEntry[]>([]);
  const [examSchedules, setExamSchedules] = useState<ExamScheduleEntry[]>([]);

  // Per-year resolved student enrollment record so grade/section changes cleanly per selected academic year
  const effectiveSelectedYearId = useMemo(
    () => resolveEffectiveSelectedYearId(academicYears, selectedYearId),
    [academicYears, selectedYearId]
  );
  const selectedYearObj = useMemo(
    () => academicYears.find((y) => y.id === effectiveSelectedYearId) ?? null,
    [academicYears, effectiveSelectedYearId]
  );
  const yearPermissions = useMemo(
    () => getAcademicYearPermissions({ year: selectedYearObj, role: 'student' }),
    [selectedYearObj]
  );

  const [yearStudentRecord, setYearStudentRecord] = useState<Student | null>(null);
  const [yearStudentLoaded, setYearStudentLoaded] = useState<boolean>(false);
  const [yearStudentError, setYearStudentError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    if (!session.nationalId || !effectiveSelectedYearId) {
      setYearStudentRecord(null);
      setYearStudentLoaded(false);
      setYearStudentError(null);
      return;
    }
    setYearStudentLoaded(false);
    setYearStudentError(null);
    getSingleStudentFromFirestore(session.nationalId, effectiveSelectedYearId)
      .then((rec) => {
        if (!active) return;
        setYearStudentRecord(rec);
        setYearStudentLoaded(true);
      })
      .catch((err) => {
        if (!active) return;
        const classified = classifyFirestoreError(err, 'students');
        setYearStudentError(classified.userMessage);
        setYearStudentLoaded(true);
      });
    return () => {
      active = false;
    };
  }, [effectiveSelectedYearId, session.nationalId]);

  const resolvedProfile = useMemo(
    () =>
      resolveStudentProfileForYear(
        session,
        yearStudentRecord,
        effectiveSelectedYearId,
        yearStudentLoaded && !yearStudentError
      ),
    [session, yearStudentRecord, effectiveSelectedYearId, yearStudentLoaded, yearStudentError]
  );
  const effectiveSession = resolvedProfile.effectiveSession;

  useEffect(() => {
    if (!effectiveSession.nationalId) return;
    saveUnifiedSessionCard({
      role: 'student',
      collection: 'students',
      docId: effectiveSession.nationalId,
      id: effectiveSession.studentId ?? effectiveSession.nationalId,
      code: effectiveSession.nationalId,
      inquiryCode: effectiveSession.nationalId,
      studentId: effectiveSession.studentId ?? null,
      nationalId: effectiveSession.nationalId,
      email: effectiveSession.googleEmail,
      fullName: effectiveSession.fullName,
      classId: effectiveSession.classId,
      className: effectiveSession.className,
      sectionId: effectiveSession.sectionId,
      sectionName: effectiveSession.sectionName,
      academicYearId: effectiveSelectedYearId,
      isActive: true,
      uid: effectiveSession.googleUid ?? null,
      resolvedAt: new Date().toISOString(),
    });
  }, [effectiveSelectedYearId, effectiveSession]);

  // When switching to an archived year, lock UI exclusively to official grades & attendance
  useEffect(() => {
    if (yearPermissions.isArchived) {
      if (
        !yearPermissions.allowedStudentTabs.includes(activeTab)
      ) {
        setActiveTab('grades');
      }
      if (gradesSubTab !== 'official') {
        setGradesSubTab('official');
      }
      if (homeSubTab !== 'feed') {
        setHomeSubTab('feed');
      }
      setShowObjectionForm(false);
    }
  }, [yearPermissions.isArchived, yearPermissions.allowedStudentTabs, activeTab, gradesSubTab, homeSubTab]);

  useEffect(() => {
    const unsubSeating = subscribeToStudentPublishedSeating({
      viewerRole: 'student',
      studentNationalId: effectiveSession.nationalId,
      onData: (rows) => {
        const filtered = effectiveSelectedYearId
          ? rows.filter((r) => r.plan.academicYearId === effectiveSelectedYearId)
          : rows;
        setPublishedSeatingBanner(
          filtered[0] ? { plan: filtered[0].plan, assignment: filtered[0].assignment } : null
        );
      },
    });
    return () => unsubSeating();
  }, [effectiveSelectedYearId, effectiveSession.nationalId]);

  const studentTargetKeys = useMemo(
    () => [
      `student:${effectiveSession.nationalId}`,
      ...(effectiveSession.classId ? [`class:${effectiveSession.classId}`] : []),
      ...(effectiveSession.classId && effectiveSession.sectionId
        ? [`section:${effectiveSession.classId}:${effectiveSession.sectionId}`]
        : []),
      'all',
    ],
    [effectiveSession.classId, effectiveSession.nationalId, effectiveSession.sectionId]
  );

  const unreadNotificationsCount = useMemo(
    () => countUnreadNotifications(notifications),
    [notifications]
  );

  useEffect(() => {
    setNotificationsHandler({
      unreadCount: unreadNotificationsCount,
      onOpen: () => setNotificationsOpen(true),
    });
    return () => setNotificationsHandler(null);
  }, [setNotificationsHandler, unreadNotificationsCount]);

  const studentHomeActor = useMemo(
    () => ({
      kind: 'student' as const,
      role: 'student' as const,
      nationalId: effectiveSession.nationalId,
      fullName: effectiveSession.fullName,
      classId: effectiveSession.classId,
      className: effectiveSession.className,
      sectionId: effectiveSession.sectionId,
      sectionName: effectiveSession.sectionName,
    }),
    [
      effectiveSession.classId,
      effectiveSession.className,
      effectiveSession.fullName,
      effectiveSession.nationalId,
      effectiveSession.sectionId,
      effectiveSession.sectionName,
    ]
  );

  const upcomingExamsCount = useMemo(
    () =>
      effectiveSession.classId
        ? filterExamScheduleForStudent(examSchedules, {
            classId: effectiveSession.classId,
            sectionId: effectiveSession.sectionId,
          }).filter((e) => e.status === 'scheduled').length
        : 0,
    [examSchedules, effectiveSession.classId, effectiveSession.sectionId]
  );

  useEffect(() => {
    const unsubNotifs = subscribeToNotifications({
      recipientKey: effectiveSession.nationalId,
      role: 'student',
      targetKeys: studentTargetKeys,
      onNotifications: setNotifications,
    });
    const studentInqActor = {
      kind: 'student' as const,
      role: 'student' as const,
      fullName: effectiveSession.fullName,
      nationalId: effectiveSession.nationalId,
      classId: effectiveSession.classId,
      sectionId: effectiveSession.sectionId,
    };
    let unsubLiveInq: (() => void) | null = null;
    if (!yearPermissions.isArchived && resolvedProfile.enrolledInSelectedYear) {
      unsubLiveInq = subscribeToStudentInquiries(studentInqActor, (list) => {
        setUnreadInquiriesCount(
          list.filter((i) => i.unreadByStudent || i.unreadForStudent).length
        );
      });
    } else {
      setUnreadInquiriesCount(0);
    }

    void registerPushNotificationsForUser({
      recipientKey: effectiveSession.nationalId,
      role: 'student',
      targetKeys: studentTargetKeys,
    });
    const unsubForegroundPush = setupForegroundPushListener({
      recipientKey: effectiveSession.nationalId,
      role: 'student',
      onNotificationClick: ({ navigationTarget }) => {
        if (yearPermissions.isArchived) {
          if (navigationTarget === 'grades' || navigationTarget === 'attendance') {
            setActiveTab(navigationTarget);
          } else {
            setActiveTab('grades');
          }
          return;
        }
        if (navigationTarget === 'inquiries' || navigationTarget === 'support') {
          setActiveTab('home');
          setHomeSubTab('communication');
        } else if (
          navigationTarget === 'grades' ||
          navigationTarget === 'schedules' ||
          navigationTarget === 'attendance' ||
          navigationTarget === 'home'
        ) {
          setActiveTab(navigationTarget);
          if (navigationTarget === 'home') {
            setHomeSubTab('feed');
          }
        }
      },
    });

    const unsubWeekly = subscribeToWeeklySchedules(setWeeklySchedules, {
      yearId: effectiveSelectedYearId,
    });
    const unsubExams = subscribeToExamSchedules(setExamSchedules, {
      yearId: effectiveSelectedYearId,
    });
    return () => {
      unsubNotifs();
      unsubForegroundPush();
      unsubLiveInq?.();
      unsubWeekly();
      unsubExams();
    };
  }, [
    effectiveSelectedYearId,
    effectiveSession.classId,
    effectiveSession.fullName,
    effectiveSession.nationalId,
    effectiveSession.sectionId,
    resolvedProfile.enrolledInSelectedYear,
    studentTargetKeys,
    yearPermissions.isArchived,
  ]);

  useEffect(() => {
    if (exams.length > 0 && !exams.some((e) => String(e.id) === specificExamChoice)) {
      setSpecificExamChoice(String(exams[0].id));
    }
  }, [exams, specificExamChoice]);

  const reportRef = useRef(report);
  reportRef.current = report;
  const allReportRef = useRef(allReport);
  allReportRef.current = allReport;
  const attendanceReportRef = useRef(attendanceReport);
  attendanceReportRef.current = attendanceReport;
  const objectionNoticesRef = useRef(objectionNotices);
  objectionNoticesRef.current = objectionNotices;
  const selectedExamIdRef = useRef(selectedExamId);
  selectedExamIdRef.current = selectedExamId;
  const schoolStructureRef = useRef<Awaited<ReturnType<typeof loadSchoolStructure>> | null>(null);

  const buildLiveGradesReportFromFirestore = useCallback(
    (
      fsGrades: Awaited<ReturnType<typeof fetchGradesForStudentFromFirestore>>,
      targetExamId: string,
      structure: Awaited<ReturnType<typeof loadSchoolStructure>> | null
    ) => {
      const published = fsGrades.filter((g) => g.status === 'published' && g.score !== null);
      if (published.length === 0) return { allReport: null, report: null };

      const currentStructYearId =
        structure?.years?.find((y) => y.isCurrent)?.id || structure?.years?.[0]?.id || 0;
      const effectiveYearId = effectiveSelectedYearId || currentStructYearId;
      const rawSubjects = structure?.subjects ?? [];
      const matchingYearSubjects = rawSubjects.filter(
        (s) =>
          s.isActive &&
          (effectiveYearId ? s.academicYearId === effectiveYearId : true) &&
          (s.classId == null || Number(s.classId) === Number(effectiveSession.classId)) &&
          (s.sectionId == null || Number(s.sectionId) === Number(effectiveSession.sectionId))
      );
      const baseSubjects =
        matchingYearSubjects.length > 0
          ? matchingYearSubjects
          : rawSubjects.filter(
              (s) =>
                s.isActive &&
                (s.classId == null || Number(s.classId) === Number(effectiveSession.classId)) &&
                (s.sectionId == null || Number(s.sectionId) === Number(effectiveSession.sectionId))
            );

      const mergedSubjectsMap = new Map<number, Subject>();
      for (const s of baseSubjects) {
        mergedSubjectsMap.set(s.id, s);
      }
      for (const g of published) {
        if (!mergedSubjectsMap.has(g.subjectId)) {
          mergedSubjectsMap.set(g.subjectId, {
            id: g.subjectId,
            academicYearId: effectiveYearId,
            name: g.subjectName || `مادة ${g.subjectId}`,
            maxScore: 100,
            displayOrder: mergedSubjectsMap.size + 1,
            classId: effectiveSession.classId,
            sectionId: null,
            isActive: true,
          });
        }
      }
      const offlineSubjects = Array.from(mergedSubjectsMap.values());
      const matchedClassObj = structure?.classes?.find(
        (c) => Number(c.id) === Number(effectiveSession.classId)
      );
      const isMinisterial = Boolean(
        matchedClassObj?.isMinisterial || effectiveSession.className.includes('السادس')
      );
      const studentObj: Student = {
        id: effectiveSession.studentId || 1,
        academicYearId: effectiveYearId,
        fullName: effectiveSession.fullName,
        inquiryCode: effectiveSession.nationalId,
        classId: effectiveSession.classId,
        className: effectiveSession.className,
        sectionId: effectiveSession.sectionId,
        sectionName: effectiveSession.sectionName,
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

      if (targetExamId === 'all') {
        const builtAll = buildAllPublishedReportCard({
          student: studentObj,
          className: effectiveSession.className,
          sectionName: effectiveSession.sectionName,
          exams,
          subjects: offlineSubjects,
          grades: gradeRecords,
          settings,
          academicYearLabel: selectedYearObj?.name || settings.academicYear,
          isMinisterial,
          allowEmptyCard: true,
        });
        return { allReport: builtAll, report: null };
      }

      const targetExId = Number(targetExamId);
      const matchedExam = exams.find((e) => e.id === targetExId) ?? exams[0];
      if (!matchedExam) return { allReport: null, report: null };
      const builtSingle = buildComputedSingleExamReportCard({
        student: studentObj,
        className: effectiveSession.className,
        sectionName: effectiveSession.sectionName,
        targetExam: matchedExam,
        allExams: exams,
        subjects: offlineSubjects,
        allGrades: gradeRecords,
        settings,
        allowEmptyCard: true,
        isMinisterial,
      });
      return { allReport: null, report: builtSingle, matchedExamId: matchedExam.id };
    },
    [
      effectiveSelectedYearId,
      effectiveSession.classId,
      effectiveSession.className,
      effectiveSession.fullName,
      effectiveSession.nationalId,
      effectiveSession.sectionId,
      effectiveSession.sectionName,
      effectiveSession.studentId,
      exams,
      selectedYearObj?.name,
      settings,
    ]
  );

  const buildLiveAttendanceReportFromFirestore = useCallback(
    (
      fsAtt: Awaited<ReturnType<typeof fetchAttendanceForStudentFromFirestore>>,
      lookupCode: string,
      fsStudent?: Student | null
    ): PublicAttendanceReport | null => {
      const directDays =
        fsAtt.direct?.publishStatus === 'published' ? fsAtt.direct.fullAbsentDays : 0;
      const directLessons =
        fsAtt.direct?.publishStatus === 'published' ? fsAtt.direct.absentLessons : 0;
      const publishedDaily = (fsAtt.dailyLessons || []).filter(
        (l) => l.publishStatus === 'published'
      );

      if (directDays === 0 && directLessons === 0 && publishedDaily.length === 0) {
        return null;
      }

      const convertedDays = Math.floor(directLessons / 4);
      const remainingLessons = directLessons % 4;
      const totalEffective = directDays + convertedDays;
      return {
        schoolName: settings.schoolName,
        republicHeader: settings.republicHeader,
        ministryHeader: settings.ministryHeader,
        directorate: settings.directorate,
        academicYear: selectedYearObj?.name || settings.academicYear,
        footerText: settings.footerText,
        emblemUrl: settings.emblemUrl,
        student: {
          fullName: fsStudent?.fullName || effectiveSession.fullName,
          inquiryCode: lookupCode,
          className: fsStudent?.className || effectiveSession.className,
          sectionName: fsStudent?.sectionName || effectiveSession.sectionName,
        },
        config: {
          academicYearId: effectiveSelectedYearId || 1,
          lessonsPerDay: 6,
          absentLessonsToFullDay: 4,
          warning1Days: 7,
          warning2Days: 14,
          warning3Days: 21,
        },
        summary: {
          studentId: fsStudent?.id || effectiveSession.studentId || 1,
          fullName: fsStudent?.fullName || effectiveSession.fullName,
          inquiryCode: lookupCode,
          classId: fsStudent?.classId ?? effectiveSession.classId,
          className: fsStudent?.className || effectiveSession.className,
          sectionId: fsStudent?.sectionId ?? effectiveSession.sectionId,
          sectionName: fsStudent?.sectionName || effectiveSession.sectionName,
          dailyFullAbsentDays: 0,
          dailyPartialAbsentLessons: publishedDaily.length,
          directFullAbsentDays: directDays,
          directAbsentLessons: directLessons,
          directLeaveDays: fsAtt.direct?.leaveDays || 0,
          directNotes: fsAtt.direct?.notes || '',
          directPublishStatus: 'published',
          hasDirectRecord: Boolean(fsAtt.direct),
          fullAbsentDays: directDays,
          partialAbsentLessonsTotal: directLessons + publishedDaily.length,
          convertedDaysFromLessons: convertedDays,
          effectiveAbsentDays: totalEffective,
          remainingAbsentLessons: remainingLessons,
          totalRawAbsentLessons: directLessons + publishedDaily.length,
          leaveDaysCount: fsAtt.direct?.leaveDays || 0,
          totalLeaveLessons: 0,
          warningLevel: 'none',
          warningLabel: 'سجل الغيابات',
          publishStatus: 'published',
          publishedDaysCount: directDays,
          draftDaysCount: 0,
          days: [],
        },
      };
    },
    [effectiveSelectedYearId, effectiveSession, selectedYearObj?.name, settings]
  );

  const loadGrades = useCallback(
    async (overrideExamId?: string, opts?: { silent?: boolean }) => {
      const targetExamId = overrideExamId ?? selectedExamId;
      const silent = Boolean(opts?.silent);
      const cached = loadOfflineStudentResults(
        effectiveSession.nationalId,
        effectiveSelectedYearId,
        targetExamId
      );
      const hasVisible = Boolean(cached || reportRef.current || allReportRef.current);
      if (!silent && !hasVisible) {
        setLoadingReport(true);
      }
      if (!silent) {
        setGradesMessage(null);
        setGradesErrorRetryable(false);
        setGradesErrorKind(null);
      }
      if (yearStudentLoaded && !yearStudentError && !resolvedProfile.enrolledInSelectedYear) {
        setReport(null);
        setAllReport(null);
        setObjectionNotices([]);
        setGradesMessage('لا يوجد تسجيل أو درجات لك في هذا العام الدراسي.');
        setLoadingReport(false);
        return;
      }
      if (cached && !silent) {
        if (!areValuesStructurallyEqual(objectionNoticesRef.current, cached.objectionNotices || [])) {
          setObjectionNotices(cached.objectionNotices || []);
        }
        if (cached.mode === 'all' && cached.allReport) {
          if (!areValuesStructurallyEqual(allReportRef.current, cached.allReport)) {
            setAllReport(cached.allReport);
          }
          if (reportRef.current !== null) setReport(null);
        } else if (cached.report) {
          if (!areValuesStructurallyEqual(reportRef.current, cached.report)) {
            setReport(cached.report);
          }
          if (allReportRef.current !== null) setAllReport(null);
          setReportExamId(cached.examId ?? (targetExamId === 'all' ? null : Number(targetExamId)));
        }
      }

      if (isClientOffline()) {
        if (!cached && !reportRef.current && !allReportRef.current) {
          setGradesMessage('وضع عدم الاتصال - بانتظار أول اتصال بالإنترنت لمزامنة البيانات');
        }
        setLoadingReport(false);
        return;
      }

      try {
        const data = await apiFetch<{
          mode?: 'single' | 'all' | 'registered_no_grades';
          report?: PublicReportCard;
          examId?: number;
          allReport?: AllPublishedReportCard;
          objectionNotices?: PublicObjectionNoticeItem[];
          message?: string;
        }>('/api/public/results', {
          method: 'POST',
          body: JSON.stringify({
            inquiryCode: effectiveSession.nationalId,
            examId: targetExamId === 'all' ? 'all' : Number(targetExamId),
            ...(effectiveSelectedYearId ? { yearId: effectiveSelectedYearId } : {}),
          }),
        });
        const nextNotices = data.objectionNotices || [];
        if (!areValuesStructurallyEqual(objectionNoticesRef.current, nextNotices)) {
          setObjectionNotices(nextNotices);
        }
        if (data.mode === 'all' && data.allReport) {
          if (!areValuesStructurallyEqual(allReportRef.current, data.allReport)) {
            setAllReport(data.allReport);
          }
          if (reportRef.current !== null) setReport(null);
          setGradesMessage(null);
          saveOfflineStudentResults(
            effectiveSession.nationalId,
            effectiveSelectedYearId,
            targetExamId,
            data
          );
        } else if (data.report) {
          if (!areValuesStructurallyEqual(reportRef.current, data.report)) {
            setReport(data.report);
          }
          if (allReportRef.current !== null) setAllReport(null);
          setGradesMessage(null);
          setReportExamId(data.examId ?? (targetExamId === 'all' ? null : Number(targetExamId)));
          saveOfflineStudentResults(
            effectiveSession.nationalId,
            effectiveSelectedYearId,
            targetExamId,
            data
          );
        } else {
          if (allReportRef.current !== null) setAllReport(null);
          if (reportRef.current !== null) setReport(null);
          setGradesMessage(
            data.message || 'لم تُنشر درجات معتمدة لهذا الامتحان بعد.'
          );
        }
      } catch (apiErr) {
        if (cached || silent) {
          setLoadingReport(false);
          return;
        }
        classifyFirestoreError(apiErr, 'grades');
        try {
          const [fsGrades, structure] = await Promise.all([
            fetchGradesForStudentFromFirestore(
              effectiveSession.nationalId,
              effectiveSelectedYearId
            ),
            schoolStructureRef.current
              ? Promise.resolve(schoolStructureRef.current)
              : loadSchoolStructure()
                  .then((st) => {
                    schoolStructureRef.current = st;
                    return st;
                  })
                  .catch(() => null),
          ]);
          const built = buildLiveGradesReportFromFirestore(fsGrades, targetExamId, structure);
          if (built.allReport) {
            if (!areValuesStructurallyEqual(allReportRef.current, built.allReport)) {
              setAllReport(built.allReport);
            }
            if (reportRef.current !== null) setReport(null);
            saveOfflineStudentResults(
              effectiveSession.nationalId,
              effectiveSelectedYearId,
              targetExamId,
              { mode: 'all', allReport: built.allReport }
            );
            return;
          }
          if (built.report) {
            if (!areValuesStructurallyEqual(reportRef.current, built.report)) {
              setReport(built.report);
            }
            if (allReportRef.current !== null) setAllReport(null);
            setReportExamId(built.matchedExamId ?? Number(targetExamId));
            saveOfflineStudentResults(
              effectiveSession.nationalId,
              effectiveSelectedYearId,
              targetExamId,
              { mode: 'single', examId: built.matchedExamId, report: built.report }
            );
            return;
          }
          setGradesMessage('لا توجد درجات منشورة متاحة لهذا العام الدراسي.');
          setGradesErrorRetryable(false);
          setGradesErrorKind('not_found');
        } catch (fsErr) {
          const classified = classifyFirestoreError(fsErr, 'grades', {
            query: `collection('grades').where('inquiryCode', '==', '${effectiveSession.nationalId}')`,
          });
          setGradesMessage(classified.userMessage);
          setGradesErrorRetryable(classified.retryable);
          setGradesErrorKind(classified.kind);
        }
      } finally {
        setLoadingReport(false);
      }
    },
    [
      buildLiveGradesReportFromFirestore,
      effectiveSelectedYearId,
      effectiveSession.nationalId,
      resolvedProfile.enrolledInSelectedYear,
      selectedExamId,
      yearStudentError,
      yearStudentLoaded,
    ]
  );

  const loadAttendance = useCallback(
    async (opts?: { silent?: boolean }) => {
      const silent = Boolean(opts?.silent);
      const code = normalizeCompactId(effectiveSession.nationalId || session.nationalId);
      if (!code) {
        setAttendanceReport(null);
        setAttendanceMessage('يرجى التحقق من رقم الهوية الوطنية للطالب.');
        setLoadingAttendance(false);
        return;
      }

      const cachedAtt = loadOfflineStudentAttendance(code, effectiveSelectedYearId);
      const hasVisible = Boolean(cachedAtt || attendanceReportRef.current);
      if (!silent && !hasVisible) {
        setLoadingAttendance(true);
      }
      if (!silent) {
        setAttendanceMessage(null);
        setAttendanceErrorRetryable(false);
        setAttendanceErrorKind(null);
      }
      if (cachedAtt && !silent) {
        if (!areValuesStructurallyEqual(attendanceReportRef.current, cachedAtt)) {
          setAttendanceReport(cachedAtt);
        }
      }

      if (isClientOffline()) {
        if (!cachedAtt && !attendanceReportRef.current) {
          setAttendanceMessage('وضع عدم الاتصال - بانتظار أول اتصال بالإنترنت لمزامنة البيانات');
        }
        setLoadingAttendance(false);
        return;
      }

      try {
        const data = await apiFetch<{ report: PublicAttendanceReport; yearId?: number }>(
          '/api/public/attendance',
          {
            method: 'POST',
            body: JSON.stringify({
              inquiryCode: code,
              ...(effectiveSelectedYearId ? { yearId: effectiveSelectedYearId } : {}),
            }),
          }
        );
        if (!areValuesStructurallyEqual(attendanceReportRef.current, data.report)) {
          setAttendanceReport(data.report);
        }
        setAttendanceMessage(null);
        saveOfflineStudentAttendance(
          code,
          data.yearId ?? effectiveSelectedYearId,
          data.report
        );
      } catch (apiErr: any) {
        if (cachedAtt || silent) {
          setLoadingAttendance(false);
          return;
        }
        const apiClassified = classifyFirestoreError(
          apiErr,
          String(apiErr?.data?.collection || 'attendance'),
          {
            query:
              typeof apiErr?.data?.query === 'string'
                ? apiErr.data.query
                : `/api/public/attendance (${code}, y${effectiveSelectedYearId ?? 'any'})`,
          }
        );
        try {
          const fsStudent = await getStudentFromFirestore(code);
          const lookupCode = normalizeCompactId(fsStudent?.inquiryCode || code);
          const fsAtt = await fetchAttendanceForStudentFromFirestore(lookupCode);
          const fallbackReport = buildLiveAttendanceReportFromFirestore(fsAtt, lookupCode, fsStudent);
          if (fallbackReport) {
            if (!areValuesStructurallyEqual(attendanceReportRef.current, fallbackReport)) {
              setAttendanceReport(fallbackReport);
            }
            saveOfflineStudentAttendance(code, effectiveSelectedYearId, fallbackReport);
          } else {
            setAttendanceMessage('لا توجد غيابات مسجلة لهذا الطالب');
            setAttendanceErrorRetryable(false);
            setAttendanceErrorKind('not_found');
          }
        } catch (fsErr) {
          const fsClassified = classifyFirestoreError(fsErr, 'attendance', {
            query: `collection('attendance').where('inquiryCode', '==', '${code}')`,
          });
          const preferred =
            fsClassified.kind === 'permission' || fsClassified.kind === 'auth'
              ? fsClassified
              : apiClassified.kind !== 'unknown'
                ? apiClassified
                : fsClassified;
          setAttendanceMessage(preferred.userMessage);
          setAttendanceErrorRetryable(preferred.retryable);
          setAttendanceErrorKind(preferred.kind);
        }
      } finally {
        setLoadingAttendance(false);
      }
    },
    [
      buildLiveAttendanceReportFromFirestore,
      effectiveSelectedYearId,
      effectiveSession.nationalId,
      session.nationalId,
    ]
  );

  const loadGradesRef = useRef(loadGrades);
  loadGradesRef.current = loadGrades;
  const loadAttendanceRef = useRef(loadAttendance);
  loadAttendanceRef.current = loadAttendance;
  const buildLiveGradesRef = useRef(buildLiveGradesReportFromFirestore);
  buildLiveGradesRef.current = buildLiveGradesReportFromFirestore;
  const buildLiveAttendanceRef = useRef(buildLiveAttendanceReportFromFirestore);
  buildLiveAttendanceRef.current = buildLiveAttendanceReportFromFirestore;

  useEffect(() => {
    void loadGrades();
  }, [loadGrades]);

  useEffect(() => {
    void loadAttendance();
  }, [loadAttendance]);

  useEffect(() => {
    const code = normalizeCompactId(effectiveSession.nationalId || session.nationalId);
    if (!code) return;

    if (!schoolStructureRef.current) {
      void loadSchoolStructure()
        .then((st) => {
          schoolStructureRef.current = st;
        })
        .catch(() => {});
    }

    let seenInitialGrades = false;
    let seenInitialAttendance = false;

    const unsubGrades = subscribeToStudentPublishedGrades(
      code,
      effectiveSelectedYearId,
      (fsGrades) => {
        const wasInitial = !seenInitialGrades;
        seenInitialGrades = true;
        if (yearStudentLoaded && !yearStudentError && !resolvedProfile.enrolledInSelectedYear) {
          return;
        }
        const targetExam = selectedExamIdRef.current;
        const built = buildLiveGradesRef.current(
          fsGrades,
          targetExam,
          schoolStructureRef.current
        );
        if (built.allReport) {
          if (!areValuesStructurallyEqual(allReportRef.current, built.allReport)) {
            setAllReport(built.allReport);
            setReport(null);
            setGradesMessage(null);
            saveOfflineStudentResults(code, effectiveSelectedYearId, targetExam, {
              mode: 'all',
              allReport: built.allReport,
            });
          }
        } else if (built.report) {
          if (!areValuesStructurallyEqual(reportRef.current, built.report)) {
            setReport(built.report);
            setAllReport(null);
            setGradesMessage(null);
            setReportExamId(built.matchedExamId ?? Number(targetExam));
            saveOfflineStudentResults(code, effectiveSelectedYearId, targetExam, {
              mode: 'single',
              examId: built.matchedExamId,
              report: built.report,
            });
          }
        } else if (!wasInitial) {
          setAllReport(null);
          setReport(null);
          setGradesMessage('لم تُنشر درجات معتمدة لهذا الامتحان بعد.');
        }

        if (!wasInitial) {
          void loadGradesRef.current(targetExam, { silent: true });
        }
      }
    );

    const unsubAtt = subscribeToStudentAttendance(
      code,
      effectiveSelectedYearId,
      (fsAtt) => {
        const wasInitial = !seenInitialAttendance;
        seenInitialAttendance = true;
        const builtAtt = buildLiveAttendanceRef.current(fsAtt, code);
        if (builtAtt) {
          if (!areValuesStructurallyEqual(attendanceReportRef.current, builtAtt)) {
            setAttendanceReport(builtAtt);
            setAttendanceMessage(null);
            saveOfflineStudentAttendance(code, effectiveSelectedYearId, builtAtt);
          }
        } else if (!wasInitial) {
          setAttendanceReport(null);
          setAttendanceMessage('لا توجد غيابات مسجلة لهذا الطالب');
        }
        if (!wasInitial) {
          void loadAttendanceRef.current({ silent: true });
        }
      }
    );

    return () => {
      unsubGrades();
      unsubAtt();
    };
  }, [
    effectiveSelectedYearId,
    effectiveSession.nationalId,
    resolvedProfile.enrolledInSelectedYear,
    session.nationalId,
    yearStudentError,
    yearStudentLoaded,
  ]);

  const handleSaveWhatsapp = async (e: FormEvent) => {
    e.preventDefault();
    setSavingWhatsapp(true);
    setProfileMessage(null);
    try {
      const res = await updateStudentParentWhatsapp(session.nationalId, whatsappInput);
      const nextSession = { ...session, parentWhatsapp: whatsappInput.trim() };
      saveStoredStudentSession(nextSession);
      onSessionUpdated(nextSession);
      setProfileMessage(
        res.offlineQueued
          ? 'تم حفظ رقم واتساب ولي الأمر محلياً وسيُزامن تلقائياً فور عودة الإنترنت.'
          : 'تم حفظ رقم واتساب ولي الأمر بنجاح.'
      );
    } catch {
      setProfileMessage('تعذر تحديث رقم الواتساب حالياً.');
    } finally {
      setSavingWhatsapp(false);
    }
  };

  const handleSubmitObjection = async (e: FormEvent) => {
    e.preventDefault();
    if (!yearPermissions.canSubmitObjection || !objSubjectId || !objExamId || objReason.trim().length < 4) return;
    setObjNotice(null);
    const authGuard = await requireFirebaseAuthForWrite('إرسال اعتراض على الدرجة');
    if (!authGuard.ok) {
      setObjNotice(authGuard.message);
      return;
    }
    setObjSubmitting(true);
    try {
      const result = await saveWithOfflineFallback(
        '/api/public/objections',
        'POST',
        {
          yearId: effectiveSelectedYearId,
          inquiryCode: effectiveSession.nationalId,
          examId: Number(objExamId),
          subjectId: Number(objSubjectId),
          reason: objReason.trim(),
        },
        `إرسال اعتراض درجة للطالب: ${effectiveSession.fullName}`
      );
      setObjNotice(
        result.queued
          ? 'تم حفظ اعتراضك محلياً وسيُرفع تلقائياً للإدارة فور عودة الاتصال بالإنترنت.'
          : 'تم إرسال اعتراضك للإدارة بنجاح.'
      );
      setObjReason('');
      setShowObjectionForm(false);
    } catch (err: any) {
      const classified = classifyFirestoreError(err, 'objections');
      setObjNotice(err?.message || classified.userMessage);
    } finally {
      setObjSubmitting(false);
    }
  };

  const examChoicesForObjection = allReport
    ? allReport.exams.map((ex) => ({
        examId: ex.examId,
        examName: ex.examName,
        subjects: ex.rows.filter((r) => r.score !== null),
      }))
    : report && reportExamId
      ? [
          {
            examId: reportExamId,
            examName: report.examName,
            subjects: report.rows.filter((r) => r.score !== null),
          },
        ]
      : [];

  const allNavTabs: Array<{ key: StudentTabKey; label: string; icon: typeof BookOpen }> = [
    { key: 'home', label: 'الرئيسية', icon: Home },
    { key: 'attendance', label: 'الغيابات', icon: CalendarX2 },
    { key: 'grades', label: 'الدرجات', icon: BookOpen },
    { key: 'schedules', label: 'الجداول', icon: CalendarRange },
    { key: 'profile', label: 'بياناتي', icon: User },
  ];
  const navTabs = allNavTabs.filter((t) =>
    yearPermissions.allowedStudentTabs.includes(t.key)
  );

  return (
    <main
      style={homeBgStyle.backgroundColor || homeBgStyle.backgroundImage ? homeBgStyle : undefined}
      className={`flex-1 pb-24 overflow-x-clip ${
        homeBgStyle.backgroundColor || homeBgStyle.backgroundImage
          ? ''
          : 'bg-[#F8FAFC] dark:bg-[#071224]'
      }`}
    >
      <div className="w-full max-w-[1600px] mx-auto px-3 sm:px-5 py-3 sm:py-4 space-y-3">
        {yearPermissions.isArchived && (
          <div
            role="status"
            data-testid="student-archived-year-banner"
            className="no-print bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 rounded-2xl p-3.5 sm:p-4 flex items-start gap-3 text-xs sm:text-sm text-amber-950 dark:text-amber-200 shadow-xs"
          >
            <Archive className="w-5 h-5 text-amber-700 dark:text-amber-400 shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <p className="font-extrabold">
                العام الدراسي ({selectedYearObj?.name || 'المحدد'}) مؤرشف — وضع العرض فقط
              </p>
              <p className="text-xs opacity-90">
                في الأعوام السابقة المؤرشفة تقتصر الصلاحيات على استعراض الدرجات الرسمية وسجل الغيابات فقط بدون إمكانية إرسال اعتراضات أو استفسارات أو تعديلات.
              </p>
            </div>
          </div>
        )}

        {activeTab !== 'attendance' &&
          !loadingAttendance &&
          !loadingReport &&
          shouldShowNotEnrolledBanner({
            yearStudentLoaded,
            enrolledInSelectedYear: resolvedProfile.enrolledInSelectedYear,
            yearStudentError,
            attendanceErrorKind,
            gradesErrorKind,
          }) && (
          <div
            role="status"
            data-testid="student-not-enrolled-year-banner"
            className="no-print bg-slate-100 dark:bg-slate-800/80 border border-slate-300 dark:border-slate-700 rounded-2xl p-3.5 sm:p-4 flex items-start gap-3 text-xs sm:text-sm text-slate-800 dark:text-slate-200"
          >
            <Info className="w-5 h-5 text-[#1E4E8C] dark:text-[#C59B27] shrink-0 mt-0.5" />
            <div>
              <p className="font-extrabold">
                لا يوجد سجل قيد لطالب برقم هويتك في العام الدراسي ({selectedYearObj?.name || 'المختار'}).
              </p>
              <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                بيانات كل عام دراسي مستقلة؛ اختر عاماً دراسياً مسجلاً به من القائمة الجانبية لعرض صفك ونتائجك الخاصة بذلك العام.
              </p>
            </div>
          </div>
        )}

        <div className="min-w-0 space-y-5">
        {/* TAB 1: GRADES */}
        {activeTab === 'grades' && (
          <div className="space-y-3">
            <UnifiedSubTabs
              ariaLabel="أقسام الدرجات"
              activeId={gradesSubTab}
              onChange={setGradesSubTab}
              items={[
                { id: 'official', label: 'الدرجات والنتائج الرسمية', icon: BookOpen },
                ...(yearPermissions.canViewDailyEvaluation
                  ? [{ id: 'daily_evaluation' as const, label: 'التقييم اليومي', icon: ClipboardCheck }]
                  : []),
              ]}
            />

            {yearPermissions.canViewDailyEvaluation && gradesSubTab === 'daily_evaluation' ? (
              <StudentDailyEvaluationPanel
                studentNationalId={effectiveSession.nationalId}
                studentName={effectiveSession.fullName}
                academicYearId={effectiveSelectedYearId}
                academicYearLabel={
                  selectedYearObj?.name ?? settings.academicYear
                }
                viewerMode="student"
              />
            ) : (
              <>
            <div className="no-print bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-3 sm:p-4 flex flex-wrap items-center justify-between gap-3 shadow-xs">
              <div className="flex flex-wrap items-center gap-2.5">
                <div className="inline-flex items-center p-1 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 gap-1">
                  <button
                    type="button"
                    disabled={loadingReport}
                    onClick={() => {
                      setSelectedExamId('all');
                      void loadGrades('all');
                    }}
                    className={`min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs sm:text-sm font-extrabold rounded-lg transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap ${
                      selectedExamId === 'all'
                        ? 'bg-[#0B1F3A] text-white shadow-xs'
                        : 'text-[#0B1F3A] dark:text-slate-200 hover:bg-white/70 dark:hover:bg-slate-700'
                    }`}
                  >
                    <BookOpen className="w-4 h-4 text-[#C59B27]" />
                    <span>كل النتائج</span>
                  </button>

                  <button
                    type="button"
                    disabled={loadingReport || exams.length === 0}
                    onClick={() => {
                      const target = specificExamChoice || (exams[0] ? String(exams[0].id) : '');
                      if (!target) return;
                      setSelectedExamId(target);
                      void loadGrades(target);
                    }}
                    className={`min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs sm:text-sm font-extrabold rounded-lg transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap ${
                      selectedExamId !== 'all'
                        ? 'bg-[#0B1F3A] text-white shadow-xs'
                        : 'text-[#0B1F3A] dark:text-slate-200 hover:bg-white/70 dark:hover:bg-slate-700'
                    }`}
                  >
                    <CheckCircle2 className="w-4 h-4 text-[#C59B27]" />
                    <span>امتحان محدد</span>
                  </button>
                </div>

                <select
                  id="student-exam-filter"
                  aria-label="تحديد الامتحان"
                  value={specificExamChoice}
                  onChange={(e) => {
                    const val = e.target.value;
                    setSpecificExamChoice(val);
                    setSelectedExamId(val);
                    void loadGrades(val);
                  }}
                  className="min-h-[40px] px-3 py-1.5 text-xs sm:text-sm font-bold rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-[#0B1F3A] dark:text-slate-100 cursor-pointer"
                >
                  {exams.map((ex) => (
                    <option key={ex.id} value={ex.id}>
                      {ex.name}
                    </option>
                  ))}
                </select>
              </div>

              <button
                type="button"
                disabled={loadingReport}
                onClick={() => void loadGrades()}
                className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-[#0B1F3A] dark:text-slate-100 text-xs font-bold rounded-xl cursor-pointer disabled:opacity-60 whitespace-nowrap"
              >
                <RefreshCw className={`w-3.5 h-3.5 text-[#1E4E8C] dark:text-[#C59B27] ${loadingReport ? 'animate-spin' : ''}`} />
                <span>تحديث</span>
              </button>
            </div>

            {objectionNotices.length > 0 && (
              <div className="no-print bg-white border border-amber-300 rounded-xl p-4 space-y-2">
                <p className="font-display text-sm font-extrabold text-[#0B1F3A]">
                  نتائج الاعتراضات المعلنة:
                </p>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                  {objectionNotices.map((n) => (
                    <div key={n.id} className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs space-y-1">
                      <p className="font-bold text-[#0B1F3A]">
                        {n.subjectName} — {n.examName} ({n.status === 'mismatching' ? 'تم التعديل' : 'مطابقة'})
                      </p>
                      {n.adminNote && <p className="text-slate-700">{n.adminNote}</p>}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {loadingReport ? (
              <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center text-sm text-slate-600">
                جاري تحميل كشف الدرجات...
              </div>
            ) : allReport ? (
              <AllResultsReportCard
                allReport={allReport}
                pdfParams={{
                  inquiryCode: effectiveSession.nationalId,
                  examId: 'all',
                  yearId: effectiveSelectedYearId,
                }}
              />
            ) : report ? (
              <ReportCard
                report={report}
                pdfParams={{
                  inquiryCode: effectiveSession.nationalId,
                  examId: reportExamId ?? selectedExamId,
                  yearId: effectiveSelectedYearId,
                }}
                onShowAllResults={() => setSelectedExamId('all')}
              />
            ) : (
              <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center text-sm text-slate-600 space-y-3">
                <p>{gradesMessage || 'لا توجد درجات منشورة حالياً.'}</p>
                {gradesErrorRetryable && (
                  <button
                    type="button"
                    onClick={() => void loadGrades()}
                    className="inline-flex items-center gap-1.5 min-h-[40px] px-4 py-2 rounded-lg bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white text-xs font-bold cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5 text-[#C59B27]" />
                    <span>إعادة المحاولة</span>
                  </button>
                )}
              </div>
            )}

            {yearPermissions.canSubmitObjection && examChoicesForObjection.length > 0 && (
              <div className="no-print bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="font-display text-sm font-extrabold text-[#0B1F3A]">
                      الاعتراض على درجة منشورة
                    </h3>
                    <p className="text-xs text-slate-500">
                      يمكنك رفع اعتراض إلكتروني ليصل مباشرة إلى اللجنة الامتحانية.
                    </p>
                  </div>
                  {!showObjectionForm && (
                    <button
                      type="button"
                      onClick={() => {
                        const first = examChoicesForObjection[0];
                        setObjExamId(String(first.examId));
                        setObjSubjectId(first.subjects[0] ? String(first.subjects[0].subjectId) : '');
                        setShowObjectionForm(true);
                      }}
                      className="min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 bg-amber-50 hover:bg-amber-100 border border-amber-300 text-[#0B1F3A] text-xs font-bold rounded-lg cursor-pointer"
                    >
                      <MessageSquareWarning className="w-4 h-4 text-amber-700" />
                      <span>تقديم اعتراض</span>
                    </button>
                  )}
                </div>

                {objNotice && (
                  <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs font-semibold">
                    {objNotice}
                  </div>
                )}

                {showObjectionForm && (
                  <form onSubmit={handleSubmitObjection} className="space-y-3 pt-2 border-t border-slate-100">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <select
                        aria-label="الامتحان"
                        value={objExamId}
                        onChange={(e) => {
                          setObjExamId(e.target.value);
                          const match = examChoicesForObjection.find(
                            (ex) => String(ex.examId) === e.target.value
                          );
                          setObjSubjectId(
                            match?.subjects[0] ? String(match.subjects[0].subjectId) : ''
                          );
                        }}
                        className="min-h-[42px] px-3 py-2 text-xs font-bold rounded-lg border border-slate-300 bg-white"
                      >
                        {examChoicesForObjection.map((ex) => (
                          <option key={ex.examId} value={ex.examId}>
                            {ex.examName}
                          </option>
                        ))}
                      </select>
                      <select
                        aria-label="المادة"
                        value={objSubjectId}
                        onChange={(e) => setObjSubjectId(e.target.value)}
                        className="min-h-[42px] px-3 py-2 text-xs font-bold rounded-lg border border-slate-300 bg-white"
                      >
                        {(
                          examChoicesForObjection.find((ex) => String(ex.examId) === objExamId)
                            ?.subjects || []
                        )
                          .filter((s) => s.score !== null)
                          .map((s) => (
                            <option key={s.subjectId} value={s.subjectId}>
                              {s.subjectName} ({s.score})
                            </option>
                          ))}
                      </select>
                    </div>
                    <textarea
                      rows={2}
                      value={objReason}
                      onChange={(e) => setObjReason(e.target.value)}
                      placeholder="اكتب سبب الاعتراض..."
                      required
                      className="w-full px-3 py-2 text-xs sm:text-sm rounded-lg border border-slate-300"
                    />
                    <div className="flex items-center gap-2">
                      <button
                        type="submit"
                        disabled={objSubmitting}
                        className="min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 bg-[#0B1F3A] text-white text-xs font-bold rounded-lg cursor-pointer"
                      >
                        <Send className="w-3.5 h-3.5 text-[#C59B27]" />
                        <span>{objSubmitting ? 'جاري الإرسال...' : 'إرسال الاعتراض'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowObjectionForm(false)}
                        className="min-h-[40px] px-3 py-2 text-xs font-semibold text-slate-600 cursor-pointer"
                      >
                        إلغاء
                      </button>
                    </div>
                  </form>
                )}
              </div>
            )}
              </>
            )}
          </div>
        )}

        {/* TAB 2: ATTENDANCE & WARNINGS */}
        {activeTab === 'attendance' && (
          <div className="space-y-4">
            {loadingAttendance ? (
              <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center text-sm text-slate-600">
                جاري تحميل سجل الغيابات والإنذارات...
              </div>
            ) : attendanceReport ? (
              <AttendanceReportCard
                report={attendanceReport}
                onSwitchToGrades={() => setActiveTab('grades')}
              />
            ) : attendanceErrorKind && attendanceErrorKind !== 'not_found' ? (
              <div
                role="alert"
                data-testid="student-attendance-permission-alert"
                className="bg-amber-50 border border-amber-300 rounded-2xl p-6 text-center text-sm text-amber-950 space-y-3"
              >
                <p className="font-bold">{attendanceMessage || 'تعذر تحميل سجل الغيابات حالياً.'}</p>
                {attendanceErrorRetryable && (
                  <button
                    type="button"
                    onClick={() => void loadAttendance()}
                    className="inline-flex items-center gap-1.5 min-h-[40px] px-4 py-2 rounded-lg bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white text-xs font-bold cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5 text-[#C59B27]" />
                    <span>إعادة المحاولة</span>
                  </button>
                )}
              </div>
            ) : (
              <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center text-sm text-slate-600 space-y-3">
                <p>{attendanceMessage || 'لا توجد غيابات مسجلة لهذا الطالب'}</p>
              </div>
            )}
          </div>
        )}

        {/* TAB 3: HOME FEED & COMMUNICATION SUB-TAB (الصفحة الرئيسية + التواصل) */}
        {activeTab === 'home' && !yearPermissions.isArchived && (
          homeSubTab === 'communication' ? (
            <div className="space-y-3">
              <div className="ui-panel flex items-center justify-between gap-2">
                <button
                  type="button"
                  data-testid="home-communication-back"
                  onClick={() => setHomeSubTab('feed')}
                  className="ui-btn-uniform bg-slate-50 dark:bg-slate-800 hover:bg-[#0B1F3A] hover:text-white text-[#0B1F3A] dark:text-slate-100 border border-slate-200 dark:border-slate-700"
                >
                  <ArrowRight />
                  <span>العودة إلى الرئيسية</span>
                </button>
                <div className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-extrabold text-[#0B1F3A] dark:text-slate-100">
                  <MessageSquare className="w-4 h-4 text-[#1E4E8C] dark:text-[#E3B946]" />
                  <span>التواصل والاستفسارات</span>
                </div>
              </div>
              <PrivateInquiryCenter
                viewerRole="student"
                viewerName={effectiveSession.fullName}
                viewerNationalId={effectiveSession.nationalId}
                viewerClassId={effectiveSession.classId}
                viewerClassName={effectiveSession.className}
                viewerSectionId={effectiveSession.sectionId}
                viewerSectionName={effectiveSession.sectionName}
                settings={settings}
                onOpenCountChanged={setUnreadInquiriesCount}
              />
            </div>
          ) : (
            <div className="space-y-6">
              <HomeFeedSection
                actor={studentHomeActor}
                settings={settings}
                weeklySchedules={weeklySchedules}
                initialAnnouncements={announcements}
                communicationTab={{
                  label: 'التواصل',
                  badgeCount: unreadInquiriesCount,
                  onOpen: () => setHomeSubTab('communication'),
                }}
              />
            </div>
          )
        )}

        {/* TAB 3B: STUDENT FULL SCHEDULES & EXAMS */}
        {activeTab === 'schedules' && !yearPermissions.isArchived && (
          <StudentSchedulesFullView
            session={effectiveSession}
            selectedYearId={effectiveSelectedYearId}
            settings={settings}
            weeklySchedules={weeklySchedules}
            examSchedules={examSchedules}
            initialSubTab={schedulesSubTab}
            onBackHome={() => setActiveTab('home')}
          />
        )}

        {/* TAB 4: STUDENT PROFILE & GOOGLE BINDING */}
        {activeTab === 'profile' && !yearPermissions.isArchived && (
          <div className="space-y-5">
            <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-5 shadow-xs">
              <div className="flex items-center gap-3 border-b border-slate-100 pb-4">
                <div className="w-11 h-11 rounded-xl bg-[#0B1F3A] text-[#C59B27] flex items-center justify-center shrink-0">
                  <ShieldCheck className="w-6 h-6" />
                </div>
                <div>
                  <h2 className="font-display text-base sm:text-lg font-extrabold text-[#0B1F3A]">
                    بطاقة الطالب وحساب Google المرتبط
                  </h2>
                  <p className="text-xs text-slate-500">
                    جلستك محفوظة تلقائياً كطبيق هاتف ولن يُطلب منك تسجيل الدخول إلا عند تسجيل الخروج يدوياً.
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                  <span className="text-xs text-slate-500 block">الاسم الكامل للطالب</span>
                  <span className="font-bold text-[#0B1F3A] mt-0.5 block">{effectiveSession.fullName}</span>
                </div>
                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                  <span className="text-xs text-slate-500 block">رقم البطاقة الوطنية</span>
                  <span dir="ltr" className="font-mono font-bold text-[#1E4E8C] mt-0.5 inline-block">
                    {effectiveSession.nationalId}
                  </span>
                </div>
                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                  <span className="text-xs text-slate-500 block">الصف والشعبة ({selectedYearObj?.name || ''})</span>
                  <span className="font-bold text-[#0B1F3A] mt-0.5 block">
                    {yearStudentError
                      ? yearStudentError
                      : resolvedProfile.enrolledInSelectedYear
                        ? `${effectiveSession.className} — شعبة ${effectiveSession.sectionName}`
                        : 'غير مسجل في هذا العام الدراسي'}
                  </span>
                </div>
                <div className="p-3.5 rounded-xl bg-emerald-50/70 border border-emerald-200">
                  <span className="text-xs text-emerald-800 block">حساب Google المرتبط</span>
                  <span dir="ltr" className="font-mono font-bold text-emerald-950 mt-0.5 inline-block">
                    {effectiveSession.googleEmail}
                  </span>
                </div>
              </div>

              <form onSubmit={handleSaveWhatsapp} className="pt-3 border-t border-slate-100 space-y-3">
                <label
                  htmlFor="student-parent-whatsapp"
                  className="block text-xs sm:text-sm font-bold text-[#0B1F3A]"
                >
                  رقم واتساب ولي الأمر (لتلقي التبليغات العاجلة)
                </label>
                <div className="flex flex-wrap items-center gap-2.5">
                  <div className="relative flex-1 min-w-[220px]">
                    <Phone className="w-4 h-4 text-slate-400 absolute right-3 top-3.5" />
                    <input
                      id="student-parent-whatsapp"
                      type="tel"
                      dir="ltr"
                      value={whatsappInput}
                      onChange={(e) => setWhatsappInput(e.target.value)}
                      placeholder="0770xxxxxxx"
                      className="min-h-[44px] w-full pr-9 pl-3 py-2 text-sm rounded-xl border border-slate-300 font-mono"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={savingWhatsapp}
                    className="min-h-[44px] px-5 py-2 bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white text-xs sm:text-sm font-bold rounded-xl cursor-pointer disabled:opacity-60"
                  >
                    {savingWhatsapp ? 'جاري الحفظ...' : 'حفظ رقم ولي الأمر'}
                  </button>
                </div>
                {profileMessage && (
                  <p className="text-xs font-bold text-emerald-800 flex items-center gap-1.5">
                    <CheckCircle2 className="w-4 h-4" />
                    <span>{profileMessage}</span>
                  </p>
                )}
              </form>

              <div className="pt-3 border-t border-slate-100 flex justify-end">
                <button
                  type="button"
                  onClick={onLogout}
                  className="min-h-[44px] inline-flex items-center gap-2 px-5 py-2 bg-red-50 hover:bg-red-100 text-red-800 border border-red-200 text-sm font-bold rounded-xl cursor-pointer"
                >
                  <LogOut className="w-4 h-4" />
                  <span>تسجيل الخروج من الحساب</span>
                </button>
              </div>
            </div>
          </div>
        )}
        </div>
      </div>

      <NotificationsCenterDrawer
        open={notificationsOpen}
        onClose={() => setNotificationsOpen(false)}
        notifications={notifications}
        viewerScope={`student_${effectiveSession.nationalId}`}
        viewerRole="student"
        recipientKey={effectiveSession.nationalId}
        targetKeys={studentTargetKeys}
        onNavigateTarget={(dest: {
          tab: AppNotificationNavigationTarget;
          examId?: number;
        }) => {
          if (yearPermissions.isArchived) {
            if (dest.tab === 'attendance') {
              setActiveTab('attendance');
            } else {
              setActiveTab('grades');
              if (dest.examId) setSelectedExamId(String(dest.examId));
            }
            return;
          }
          if (dest.tab === 'grades') {
            setActiveTab('grades');
            if (dest.examId) setSelectedExamId(String(dest.examId));
          } else if (dest.tab === 'schedules') {
            setActiveTab('schedules');
          } else if (dest.tab === 'attendance') {
            setActiveTab('attendance');
          } else if (dest.tab === 'inquiries') {
            setActiveTab('home');
            setHomeSubTab('communication');
          } else {
            setActiveTab('home');
            setHomeSubTab('feed');
          }
        }}
      />

      {/* Sole Fixed Bottom Navigation Bar */}
      <nav
        data-testid="student-bottom-nav"
        aria-label="التنقل السفلي الثابت للطالب"
        className="no-print fixed bottom-0 inset-x-0 z-40 bg-white/95 dark:bg-slate-900/95 backdrop-blur border-t border-slate-200 dark:border-slate-800 shadow-[0_-4px_20px_rgba(11,31,58,0.08)] pb-safe"
      >
        <div className="w-full max-w-[1600px] mx-auto grid grid-cols-5">
          {navTabs.map((t) => {
            const Icon = t.icon;
            const active = activeTab === t.key;
            const badgeCount =
              t.key === 'home' ? unreadNotificationsCount + unreadInquiriesCount : 0;
            return (
              <button
                key={t.key}
                type="button"
                onClick={() => {
                  setActiveTab(t.key);
                  if (t.key === 'home') {
                    setHomeSubTab('feed');
                  }
                }}
                aria-current={active ? 'page' : undefined}
                className={`relative flex flex-col items-center justify-center gap-0.5 py-1.5 px-1 min-h-[54px] cursor-pointer transition-colors ${
                  active
                    ? 'text-[#0B1F3A] dark:text-[#E3B946] font-extrabold'
                    : 'text-slate-500 dark:text-slate-400 hover:text-[#1E4E8C] dark:hover:text-slate-200 font-semibold'
                }`}
              >
                {active && (
                  <span
                    aria-hidden="true"
                    className="absolute top-0 inset-x-3 h-[3px] rounded-b-full bg-[#C59B27]"
                  />
                )}
                <span className="relative">
                  <Icon className="w-[18px] h-[18px]" />
                  {badgeCount > 0 && (
                    <span className="absolute -top-1.5 -left-2.5 min-w-[16px] h-[16px] px-1 rounded-full bg-rose-600 text-white text-[10px] font-bold flex items-center justify-center tabular-nums">
                      {badgeCount > 99 ? '99+' : badgeCount}
                    </span>
                  )}
                </span>
                <span className="text-[11px] leading-tight truncate max-w-full">{t.label}</span>
              </button>
            );
          })}
        </div>
      </nav>
    </main>
  );
}
