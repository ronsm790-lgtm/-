import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  Armchair,
  Bell,
  BookOpen,
  CalendarRange,
  CalendarX2,
  CheckCircle2,
  ChevronDown,
  ClipboardCheck,
  Home,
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
import { apiFetch } from '../lib/api.ts';
import {
  fetchAttendanceForStudentFromFirestore,
  fetchGradesForStudentFromFirestore,
} from '../lib/firestoreService.ts';
import { buildAllPublishedReportCard } from '../lib/gradeRules.ts';
import { fetchPrivateInquiries } from '../lib/inquiriesService.ts';
import { countUnreadNotifications } from '../lib/notificationRules.ts';
import {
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
import { useOnlineStatus } from '../lib/pwa.ts';
import {
  subscribeToExamSchedules,
  subscribeToWeeklySchedules,
} from '../lib/schedulesService.ts';
import { filterExamScheduleForStudent } from '../lib/scheduleRules.ts';
import { subscribeToSyncMeta } from '../lib/syncMetaService.ts';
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
  StudentPersistentSession,
  WeeklyScheduleEntry,
} from '../types/school.ts';
import { AttendanceReportCard } from './AttendanceReportCard.tsx';
import { HomeFeedSection } from './HomeFeedSection.tsx';
import { NotificationsCenterDrawer } from './NotificationsCenterDrawer.tsx';
import { AllResultsReportCard, ReportCard } from './ReportCard.tsx';
import { PrivateInquiryCenter } from './PrivateInquiryCenter.tsx';
import { StudentDailyEvaluationPanel } from './StudentDailyEvaluationPanel.tsx';
import { StudentSchedulesFullView } from './StudentSchedulesPanel.tsx';
import { BackgroundPickerButton } from './BackgroundPickerButton.tsx';
import { useAppearance } from '../lib/appearanceContext.tsx';
import {
  HOME_BACKGROUND_PRESETS,
  resolveBackgroundStyle,
} from '../lib/appearancePreferences.ts';

type StudentTabKey = 'home' | 'inquiries' | 'schedules' | 'grades' | 'attendance' | 'profile';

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
  onSelectYear,
  onSessionUpdated,
  onLogout,
}: StudentDashboardProps) {
  const { isOnline } = useOnlineStatus();
  const { prefs, setHomeBackground } = useAppearance();
  const homeBgStyle = resolveBackgroundStyle(
    prefs.homeBackground,
    HOME_BACKGROUND_PRESETS,
    prefs.themeMode
  );
  const [activeTab, setActiveTab] = useState<StudentTabKey>('home');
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

  const [loadingAttendance, setLoadingAttendance] = useState(false);
  const [attendanceReport, setAttendanceReport] = useState<PublicAttendanceReport | null>(null);
  const [attendanceMessage, setAttendanceMessage] = useState<string | null>(null);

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

  useEffect(() => {
    const unsubSeating = subscribeToStudentPublishedSeating({
      viewerRole: 'student',
      studentNationalId: session.nationalId,
      onData: (rows) => {
        const filtered = selectedYearId
          ? rows.filter((r) => r.plan.academicYearId === selectedYearId)
          : rows;
        setPublishedSeatingBanner(
          filtered[0] ? { plan: filtered[0].plan, assignment: filtered[0].assignment } : null
        );
      },
    });
    return () => unsubSeating();
  }, [selectedYearId, session.nationalId]);

  const studentTargetKeys = useMemo(
    () => [
      `student:${session.nationalId}`,
      `class:${session.classId}`,
      `section:${session.classId}:${session.sectionId}`,
      'all',
    ],
    [session.classId, session.nationalId, session.sectionId]
  );

  const unreadNotificationsCount = useMemo(
    () => countUnreadNotifications(notifications),
    [notifications]
  );

  const studentHomeActor = useMemo(
    () => ({
      kind: 'student' as const,
      role: 'student' as const,
      nationalId: session.nationalId,
      fullName: session.fullName,
      classId: session.classId,
      className: session.className,
      sectionId: session.sectionId,
      sectionName: session.sectionName,
    }),
    [
      session.classId,
      session.className,
      session.fullName,
      session.nationalId,
      session.sectionId,
      session.sectionName,
    ]
  );

  const upcomingExamsCount = useMemo(
    () =>
      filterExamScheduleForStudent(examSchedules, {
        classId: session.classId,
        sectionId: session.sectionId,
      }).filter((e) => e.status === 'scheduled').length,
    [examSchedules, session.classId, session.sectionId]
  );

  useEffect(() => {
    const unsubNotifs = subscribeToNotifications({
      recipientKey: session.nationalId,
      role: 'student',
      targetKeys: studentTargetKeys,
      onNotifications: setNotifications,
    });
    const refreshUnreadInquiries = () => {
      fetchPrivateInquiries({
        kind: 'student',
        role: 'student',
        fullName: session.fullName,
        nationalId: session.nationalId,
        classId: session.classId,
        sectionId: session.sectionId,
      })
        .then((list) => {
          setUnreadInquiriesCount(
            list.filter((i) => i.unreadByStudent || i.unreadForStudent).length
          );
        })
        .catch(() => {});
    };
    refreshUnreadInquiries();
    let lastInqTs = '';
    const unsubMetaInq = subscribeToSyncMeta((meta) => {
      const nextTs = meta.sections?.inquiries || '';
      if (nextTs && nextTs !== lastInqTs) {
        lastInqTs = nextTs;
        refreshUnreadInquiries();
      }
    });
    window.addEventListener('almuntadhar_private_inquiries_changed', refreshUnreadInquiries);

    void syncPushNotificationsIfPermitted({
      recipientKey: session.nationalId,
      role: 'student',
      targetKeys: studentTargetKeys,
    });
    const unsubForegroundPush = setupForegroundPushListener({
      recipientKey: session.nationalId,
      role: 'student',
      onNotificationClick: ({ navigationTarget }) => {
        if (
          navigationTarget === 'grades' ||
          navigationTarget === 'schedules' ||
          navigationTarget === 'attendance' ||
          navigationTarget === 'inquiries' ||
          navigationTarget === 'home'
        ) {
          setActiveTab(navigationTarget);
        }
      },
    });

    const unsubWeekly = subscribeToWeeklySchedules(setWeeklySchedules);
    const unsubExams = subscribeToExamSchedules(setExamSchedules);
    return () => {
      unsubNotifs();
      unsubForegroundPush();
      unsubMetaInq();
      window.removeEventListener('almuntadhar_private_inquiries_changed', refreshUnreadInquiries);
      unsubWeekly();
      unsubExams();
    };
  }, [
    session.classId,
    session.fullName,
    session.nationalId,
    session.sectionId,
    studentTargetKeys,
  ]);

  useEffect(() => {
    if (exams.length > 0 && !exams.some((e) => String(e.id) === specificExamChoice)) {
      setSpecificExamChoice(String(exams[0].id));
    }
  }, [exams, specificExamChoice]);

  const loadGrades = useCallback(
    async (overrideExamId?: string) => {
      const targetExamId = overrideExamId ?? selectedExamId;
      setLoadingReport(true);
      setGradesMessage(null);
      const cached = loadOfflineStudentResults(session.nationalId, selectedYearId, targetExamId);
      if (cached) {
        setObjectionNotices(cached.objectionNotices || []);
        if (cached.mode === 'all' && cached.allReport) {
          setAllReport(cached.allReport);
          setReport(null);
        } else if (cached.report) {
          setReport(cached.report);
          setAllReport(null);
          setReportExamId(cached.examId ?? (targetExamId === 'all' ? null : Number(targetExamId)));
        }
      } else {
        setReport(null);
        setAllReport(null);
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
            inquiryCode: session.nationalId,
            examId: targetExamId === 'all' ? 'all' : Number(targetExamId),
            ...(selectedYearId ? { yearId: selectedYearId } : {}),
          }),
        });
        setObjectionNotices(data.objectionNotices || []);
        if (data.mode === 'all' && data.allReport) {
          setAllReport(data.allReport);
          setReport(null);
          saveOfflineStudentResults(session.nationalId, selectedYearId, targetExamId, data);
        } else if (data.report) {
          setReport(data.report);
          setAllReport(null);
          setReportExamId(data.examId ?? (targetExamId === 'all' ? null : Number(targetExamId)));
          saveOfflineStudentResults(session.nationalId, selectedYearId, targetExamId, data);
        } else if (!cached) {
          setGradesMessage(
            data.message || 'لم تُنشر درجات معتمدة لهذا الامتحان بعد.'
          );
        }
      } catch {
        if (cached) {
          setLoadingReport(false);
          return;
        }
        try {
          const fsGrades = await fetchGradesForStudentFromFirestore(session.nationalId);
          const published = fsGrades.filter((g) => g.status === 'published' && g.score !== null);
          if (targetExamId === 'all') {
            const derivedSubjectsMap = new Map<number, { id: number; name: string }>();
            for (const g of published) {
              if (!derivedSubjectsMap.has(g.subjectId)) {
                derivedSubjectsMap.set(g.subjectId, {
                  id: g.subjectId,
                  name: g.subjectName || `مادة ${g.subjectId}`,
                });
              }
            }
            const offlineSubjects = Array.from(derivedSubjectsMap.values()).map((s, idx) => ({
              id: s.id,
              academicYearId: selectedYearId || 1,
              name: s.name,
              maxScore: 100,
              displayOrder: idx + 1,
              classId: session.classId,
              sectionId: null,
              isActive: true,
            }));
            const studentObj = {
              id: session.studentId || 1,
              academicYearId: selectedYearId || 1,
              fullName: session.fullName,
              inquiryCode: session.nationalId,
              classId: session.classId,
              className: session.className,
              sectionId: session.sectionId,
              sectionName: session.sectionName,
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
            const builtAll = buildAllPublishedReportCard({
              student: studentObj,
              className: session.className,
              sectionName: session.sectionName,
              exams,
              subjects: offlineSubjects,
              grades: gradeRecords,
              settings,
              isMinisterial: session.className.includes('السادس'),
              allowEmptyCard: true,
            });
            if (builtAll) {
              setAllReport(builtAll);
              setReport(null);
              saveOfflineStudentResults(session.nationalId, selectedYearId, targetExamId, {
                mode: 'all',
                allReport: builtAll,
              });
              return;
            }
          } else if (published.length > 0) {
            const targetExId = Number(targetExamId);
            const examGrades = published.filter((g) => g.examId === targetExId);
            const matchedExam = exams.find((e) => e.id === targetExId);
            if (examGrades.length > 0) {
              const totalScore = examGrades.reduce((s, g) => s + Number(g.score || 0), 0);
              const avg = Number((totalScore / examGrades.length).toFixed(2));
              const scoreRating = (val: number) =>
                val >= 90
                  ? 'امتياز'
                  : val >= 80
                    ? 'جيد جداً'
                    : val >= 70
                      ? 'جيد'
                      : val >= 60
                        ? 'متوسط'
                        : val >= 50
                          ? 'مقبول'
                          : 'راسب';
              const fallbackReport: PublicReportCard = {
                schoolName: settings.schoolName,
                republicHeader: settings.republicHeader,
                ministryHeader: settings.ministryHeader,
                directorate: settings.directorate,
                academicYear: settings.academicYear,
                footerText: settings.footerText,
                emblemUrl: settings.emblemUrl,
                ministrySealUrl: settings.ministrySealUrl,
                primaryColor: settings.primaryColor,
                accentColor: settings.accentColor,
                examName: matchedExam?.name || examGrades[0].examName || 'نتيجة الامتحان',
                issuedAt: new Date().toISOString(),
                student: {
                  fullName: session.fullName,
                  inquiryCode: session.nationalId,
                  className: session.className,
                  sectionName: session.sectionName,
                },
                hasNotesColumn: examGrades.some((g) => Boolean(g.notes?.trim())),
                hasMaxScoreColumn: true,
                rows: examGrades.map((g, idx) => {
                  const sc = Number(g.score ?? 0);
                  return {
                    sequence: idx + 1,
                    subjectId: g.subjectId,
                    subjectName: g.subjectName || `مادة ${g.subjectId}`,
                    maxScore: 100,
                    score: sc,
                    rating: scoreRating(sc),
                    notes: g.notes || '',
                  };
                }),
                summary: {
                  subjectCount: examGrades.length,
                  totalScore,
                  totalMaxScore: examGrades.length * 100,
                  average: avg,
                  overallRating: scoreRating(avg),
                },
              };
              setReport(fallbackReport);
              setReportExamId(targetExId);
              saveOfflineStudentResults(session.nationalId, selectedYearId, targetExamId, {
                mode: 'single',
                examId: targetExId,
                report: fallbackReport,
              });
              return;
            }
          }
          setGradesMessage('لا توجد درجات منشورة متاحة في الذاكرة المحلية حالياً.');
        } catch {
          setGradesMessage('تعذر تحميل الدرجات حالياً.');
        }
      } finally {
        setLoadingReport(false);
      }
    },
    [exams, selectedExamId, selectedYearId, session, settings]
  );

  const loadAttendance = useCallback(async () => {
    setLoadingAttendance(true);
    setAttendanceMessage(null);
    const cachedAtt = loadOfflineStudentAttendance(session.nationalId, selectedYearId);
    if (cachedAtt) {
      setAttendanceReport(cachedAtt);
    } else {
      setAttendanceReport(null);
    }
    try {
      const data = await apiFetch<{ report: PublicAttendanceReport }>('/api/public/attendance', {
        method: 'POST',
        body: JSON.stringify({
          inquiryCode: session.nationalId,
          ...(selectedYearId ? { yearId: selectedYearId } : {}),
        }),
      });
      setAttendanceReport(data.report);
      saveOfflineStudentAttendance(session.nationalId, selectedYearId, data.report);
    } catch {
      if (cachedAtt) {
        setLoadingAttendance(false);
        return;
      }
      try {
        const fsAtt = await fetchAttendanceForStudentFromFirestore(session.nationalId);
        const directDays =
          fsAtt.direct?.publishStatus === 'published' ? fsAtt.direct.fullAbsentDays : 0;
        const directLessons =
          fsAtt.direct?.publishStatus === 'published' ? fsAtt.direct.absentLessons : 0;
        if (directDays > 0 || directLessons > 0) {
          const convertedDays = Math.floor(directLessons / 4);
          setAttendanceReport({
            schoolName: settings.schoolName,
            republicHeader: settings.republicHeader,
            ministryHeader: settings.ministryHeader,
            directorate: settings.directorate,
            academicYear: settings.academicYear,
            footerText: settings.footerText,
            emblemUrl: settings.emblemUrl,
            student: {
              fullName: session.fullName,
              inquiryCode: session.nationalId,
              className: session.className,
              sectionName: session.sectionName,
            },
            config: {
              academicYearId: selectedYearId || 1,
              lessonsPerDay: 6,
              absentLessonsToFullDay: 4,
              warning1Days: 5,
              warning2Days: 10,
              warning3Days: 15,
            },
            summary: {
              studentId: session.studentId || 1,
              fullName: session.fullName,
              inquiryCode: session.nationalId,
              classId: session.classId,
              className: session.className,
              sectionId: session.sectionId,
              sectionName: session.sectionName,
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
              remainingAbsentLessons: directLessons % 4,
              totalRawAbsentLessons: directLessons,
              leaveDaysCount: fsAtt.direct?.leaveDays || 0,
              totalLeaveLessons: 0,
              warningLevel: 'none',
              warningLabel: 'سجل محفوظ محلياً',
              publishStatus: 'published',
              publishedDaysCount: directDays,
              draftDaysCount: 0,
              days: [],
            },
          });
        } else {
          setAttendanceMessage('لا توجد غيابات منشورة مسجلة عليك حالياً.');
        }
      } catch {
        setAttendanceMessage('لا توجد غيابات منشورة مسجلة عليك حالياً.');
      }
    } finally {
      setLoadingAttendance(false);
    }
  }, [selectedYearId, session, settings]);

  useEffect(() => {
    void loadGrades();
    void loadAttendance();
    let prevGradesTs = '';
    let prevAttTs = '';
    return subscribeToSyncMeta((meta) => {
      const nextGradesTs = meta.sections?.grades || '';
      const nextAttTs = meta.sections?.attendance || '';
      if (nextGradesTs && nextGradesTs !== prevGradesTs) {
        if (prevGradesTs) {
          void loadGrades();
        }
        prevGradesTs = nextGradesTs;
      }
      if (nextAttTs && nextAttTs !== prevAttTs) {
        if (prevAttTs) {
          void loadAttendance();
        }
        prevAttTs = nextAttTs;
      }
    });
  }, [loadGrades, loadAttendance]);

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
    if (!objSubjectId || !objExamId || objReason.trim().length < 4) return;
    setObjSubmitting(true);
    setObjNotice(null);
    try {
      const result = await saveWithOfflineFallback(
        '/api/public/objections',
        'POST',
        {
          yearId: selectedYearId,
          inquiryCode: session.nationalId,
          examId: Number(objExamId),
          subjectId: Number(objSubjectId),
          reason: objReason.trim(),
        },
        `إرسال اعتراض درجة للطالب: ${session.fullName}`
      );
      setObjNotice(
        result.queued
          ? 'تم حفظ اعتراضك محلياً وسيُرفع تلقائياً للإدارة فور عودة الاتصال بالإنترنت.'
          : 'تم إرسال اعتراضك للإدارة بنجاح.'
      );
      setObjReason('');
      setShowObjectionForm(false);
    } catch (err: any) {
      setObjNotice(err?.message || 'تعذر إرسال الاعتراض.');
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

  const navTabs: Array<{ key: StudentTabKey; label: string; icon: typeof BookOpen }> = [
    { key: 'home', label: 'الرئيسية', icon: Home },
    { key: 'inquiries', label: 'الاستفسارات', icon: MessageSquare },
    { key: 'attendance', label: 'الغيابات', icon: CalendarX2 },
    { key: 'grades', label: 'الدرجات', icon: BookOpen },
    { key: 'schedules', label: 'الجداول', icon: CalendarRange },
    { key: 'profile', label: 'بياناتي', icon: User },
  ];

  return (
    <main
      style={homeBgStyle.backgroundColor || homeBgStyle.backgroundImage ? homeBgStyle : undefined}
      className={`flex-1 pb-44 sm:pb-48 overflow-x-clip ${
        homeBgStyle.backgroundColor || homeBgStyle.backgroundImage
          ? ''
          : 'bg-[#F8FAFC] dark:bg-[#071224]'
      }`}
    >
      {/* Student Identity Hero Header (Real Name Only — Never shows a username) */}
      <section className="no-print bg-[#0B1F3A] text-white border-b border-[#C59B27]/50">
        <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 py-3.5 sm:py-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-11 h-11 sm:w-13 sm:h-13 rounded-2xl bg-[#132F56] border border-[#C59B27]/50 flex items-center justify-center shrink-0 overflow-hidden">
                <img
                  src={settings.emblemUrl}
                  alt={`شعار ${settings.schoolName}`}
                  className="w-full h-full object-cover"
                />
              </div>
              <div className="space-y-0.5 min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[11px] sm:text-xs font-bold text-[#C59B27]">بوابة الطالب الذكية</span>
                  <span className="text-slate-400">·</span>
                  <span className="text-[11px] sm:text-xs text-slate-300">
                    {isOnline ? 'متصل ومتزامن' : 'وضع عدم الاتصال (محفوظ محلياً)'}
                  </span>
                </div>
                <h1 className="font-display text-lg sm:text-xl font-extrabold text-white">
                  {session.fullName}
                </h1>
                <p className="text-[11px] sm:text-xs text-slate-300 tabular-nums">
                  {session.className} — شعبة {session.sectionName} · الهوية الوطنية:{' '}
                  <span dir="ltr" className="font-mono text-[#C59B27] font-bold inline-block">
                    {session.nationalId}
                  </span>
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <BackgroundPickerButton
                presets={HOME_BACKGROUND_PRESETS}
                current={prefs.homeBackground}
                onChange={setHomeBackground}
                label="خلفية الرئيسية"
                compact
              />

              <button
                type="button"
                onClick={() => setNotificationsOpen(true)}
                aria-label="إشعارات الطالب"
                className="relative min-h-[40px] inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#132F56] hover:bg-[#1E4E8C] border border-[#C59B27]/50 text-white text-xs font-bold rounded-lg transition-colors cursor-pointer whitespace-nowrap"
              >
                <Bell className="w-5 h-5 text-[#C59B27]" />
                <span>الإشعارات</span>
                {unreadNotificationsCount > 0 && (
                  <span className="px-1.5 py-0.5 rounded-md bg-rose-500 text-white text-[10px] font-extrabold tabular-nums">
                    {unreadNotificationsCount}
                  </span>
                )}
              </button>

              {academicYears.length > 0 && (
                <div className="relative">
                  <select
                    aria-label="العام الدراسي"
                    value={selectedYearId ? String(selectedYearId) : ''}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      if (val) onSelectYear(val);
                    }}
                    className="min-h-[40px] appearance-none pr-3 pl-8 py-1.5 text-xs font-bold bg-[#132F56] text-white border border-[#C59B27]/40 rounded-lg cursor-pointer"
                  >
                    {academicYears.map((yr) => (
                      <option key={yr.id} value={yr.id}>
                        {yr.name}
                      </option>
                    ))}
                  </select>
                  <ChevronDown className="w-3.5 h-3.5 text-[#C59B27] pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2" />
                </div>
              )}
            </div>
          </div>
        </div>
      </section>

      <div className="max-w-5xl mx-auto px-3 sm:px-6 lg:px-8 py-4 sm:py-5 space-y-5">
        <div className="min-w-0 space-y-5">
        {/* TAB 1: GRADES */}
        {activeTab === 'grades' && (
          <div className="space-y-5">
            {/* Grades Subsection Toggle: Official Results vs Daily Evaluation */}
            <div
              role="tablist"
              aria-label="أقسام الدرجات"
              className="no-print bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-1.5 inline-flex flex-wrap items-center gap-1.5 shadow-xs"
            >
              <button
                type="button"
                role="tab"
                aria-selected={gradesSubTab === 'official'}
                onClick={() => setGradesSubTab('official')}
                className={`min-h-[40px] inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs sm:text-sm font-extrabold transition-colors cursor-pointer ${
                  gradesSubTab === 'official'
                    ? 'bg-[#0B1F3A] text-white shadow-xs'
                    : 'text-[#0B1F3A] dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <BookOpen className="w-4 h-4 text-[#C59B27]" />
                <span>الدرجات والنتائج الرسمية</span>
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={gradesSubTab === 'daily_evaluation'}
                onClick={() => setGradesSubTab('daily_evaluation')}
                className={`min-h-[40px] inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs sm:text-sm font-extrabold transition-colors cursor-pointer ${
                  gradesSubTab === 'daily_evaluation'
                    ? 'bg-[#0B1F3A] text-white shadow-xs'
                    : 'text-[#0B1F3A] dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <ClipboardCheck className="w-4 h-4 text-[#C59B27]" />
                <span>التقييم اليومي</span>
              </button>
            </div>

            {gradesSubTab === 'daily_evaluation' ? (
              <StudentDailyEvaluationPanel
                studentNationalId={session.nationalId}
                studentName={session.fullName}
                academicYearId={selectedYearId}
                academicYearLabel={
                  academicYears.find((y) => y.id === selectedYearId)?.name ?? settings.academicYear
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
                  inquiryCode: session.nationalId,
                  examId: 'all',
                  yearId: selectedYearId,
                }}
              />
            ) : report ? (
              <ReportCard
                report={report}
                pdfParams={{
                  inquiryCode: session.nationalId,
                  examId: reportExamId ?? selectedExamId,
                  yearId: selectedYearId,
                }}
                onShowAllResults={() => setSelectedExamId('all')}
              />
            ) : (
              <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center text-sm text-slate-600">
                {gradesMessage || 'لا توجد درجات منشورة حالياً.'}
              </div>
            )}

            {examChoicesForObjection.length > 0 && (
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
            ) : (
              <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center text-sm text-slate-600">
                {attendanceMessage || 'لا توجد غيابات منشورة مسجلة عليك حالياً.'}
              </div>
            )}
          </div>
        )}

        {/* TAB 3: HOME FEED (الصفحة الرئيسية — التبليغات والمنشورات فقط) */}
        {activeTab === 'home' && (
          <div className="space-y-6">
            {publishedSeatingBanner && (
              <section className="no-print bg-[#0B1F3A] text-white rounded-2xl p-4 border border-[#C59B27]/60 flex flex-wrap items-center justify-between gap-3 shadow-xs">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-xl bg-[#C59B27] text-[#0B1F3A] flex items-center justify-center shrink-0">
                    <Armchair className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs font-extrabold text-[#C59B27]">
                      مكان جلوسك في {publishedSeatingBanner.assignment.examTitle}
                    </p>
                    <p className="text-xs sm:text-sm font-bold text-white truncate">
                      {publishedSeatingBanner.assignment.hallName} —{' '}
                      {publishedSeatingBanner.assignment.sectorName} —{' '}
                      {publishedSeatingBanner.assignment.columnName} (رحلة{' '}
                      <span className="tabular-nums">
                        {publishedSeatingBanner.assignment.benchNumber}
                      </span>{' '}
                      / مقعد{' '}
                      <span className="tabular-nums">
                        {publishedSeatingBanner.assignment.seatIndex}
                      </span>
                      )
                      {publishedSeatingBanner.assignment.examSeatNumber
                        ? ` · رقم الجلوس: ${publishedSeatingBanner.assignment.examSeatNumber}`
                        : ''}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setSchedulesSubTab('seating');
                    setActiveTab('schedules');
                  }}
                  className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-[#C59B27] hover:bg-[#b58c1f] text-[#0B1F3A] text-xs font-extrabold cursor-pointer shrink-0 whitespace-nowrap"
                >
                  <MapPin className="w-3.5 h-3.5" />
                  <span>عرض مكاني على الخريطة</span>
                </button>
              </section>
            )}
            <HomeFeedSection
              actor={studentHomeActor}
              settings={settings}
              weeklySchedules={weeklySchedules}
              initialAnnouncements={announcements}
            />
          </div>
        )}

        {/* TAB 3A: STANDALONE PRIVATE INQUIRIES (الاستفسارات) */}
        {activeTab === 'inquiries' && (
          <PrivateInquiryCenter
            viewerRole="student"
            viewerName={session.fullName}
            viewerNationalId={session.nationalId}
            viewerClassId={session.classId}
            viewerClassName={session.className}
            viewerSectionId={session.sectionId}
            viewerSectionName={session.sectionName}
            settings={settings}
            onOpenCountChanged={setUnreadInquiriesCount}
          />
        )}

        {/* TAB 3B: STUDENT FULL SCHEDULES & EXAMS */}
        {activeTab === 'schedules' && (
          <StudentSchedulesFullView
            session={session}
            selectedYearId={selectedYearId}
            settings={settings}
            weeklySchedules={weeklySchedules}
            examSchedules={examSchedules}
            initialSubTab={schedulesSubTab}
            onBackHome={() => setActiveTab('home')}
          />
        )}

        {/* TAB 4: STUDENT PROFILE & GOOGLE BINDING */}
        {activeTab === 'profile' && (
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
                  <span className="font-bold text-[#0B1F3A] mt-0.5 block">{session.fullName}</span>
                </div>
                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                  <span className="text-xs text-slate-500 block">رقم البطاقة الوطنية</span>
                  <span dir="ltr" className="font-mono font-bold text-[#1E4E8C] mt-0.5 inline-block">
                    {session.nationalId}
                  </span>
                </div>
                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                  <span className="text-xs text-slate-500 block">الصف والشعبة</span>
                  <span className="font-bold text-[#0B1F3A] mt-0.5 block">
                    {session.className} — شعبة {session.sectionName}
                  </span>
                </div>
                <div className="p-3.5 rounded-xl bg-emerald-50/70 border border-emerald-200">
                  <span className="text-xs text-emerald-800 block">حساب Google المرتبط</span>
                  <span dir="ltr" className="font-mono font-bold text-emerald-950 mt-0.5 inline-block">
                    {session.googleEmail}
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
        viewerScope={`student_${session.nationalId}`}
        viewerRole="student"
        recipientKey={session.nationalId}
        targetKeys={studentTargetKeys}
        onNavigateTarget={(dest: {
          tab: AppNotificationNavigationTarget;
          examId?: number;
        }) => {
          if (dest.tab === 'grades') {
            setActiveTab('grades');
            if (dest.examId) setSelectedExamId(String(dest.examId));
          } else if (dest.tab === 'schedules') {
            setActiveTab('schedules');
          } else if (dest.tab === 'attendance') {
            setActiveTab('attendance');
          } else if (dest.tab === 'inquiries') {
            setActiveTab('inquiries');
          } else {
            setActiveTab('home');
          }
        }}
      />

      {/* Sole Fixed Bottom Navigation Bar — Modern Global App Dock */}
      <nav
        aria-label="التنقل السفلي الثابت للطالب"
        className="no-print fixed bottom-[calc(4rem+env(safe-area-inset-bottom,0px))] inset-x-0 z-40 bg-white/95 dark:bg-[#071224]/95 backdrop-blur-md border-t border-slate-200/90 dark:border-slate-800 shadow-[0_-4px_20px_rgba(11,31,58,0.06)]"
      >
        <div className="max-w-2xl mx-auto px-1.5 py-1.5 grid grid-cols-6 gap-1">
          {navTabs.map((t) => {
            const Icon = t.icon;
            const isActive = activeTab === t.key;
            const badgeCount =
              t.key === 'home'
                ? unreadNotificationsCount
                : t.key === 'inquiries'
                  ? unreadInquiriesCount
                  : 0;
            return (
              <button
                key={t.key}
                type="button"
                onClick={() => setActiveTab(t.key)}
                className={`relative min-w-0 flex flex-col items-center justify-center min-h-[50px] py-1 px-0.5 rounded-xl transition-colors cursor-pointer ${
                  isActive
                    ? 'bg-[#0B1F3A]/6 dark:bg-white/8 text-[#0B1F3A] dark:text-white'
                    : 'text-slate-500 dark:text-slate-400 hover:text-[#0B1F3A] dark:hover:text-white hover:bg-slate-50 dark:hover:bg-slate-800/50'
                }`}
              >
                <div
                  className={`relative w-8 h-8 rounded-lg flex items-center justify-center transition-colors ${
                    isActive
                      ? 'bg-[#0B1F3A] text-[#C59B27] shadow-xs'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  <Icon className="w-4.5 h-4.5" />
                  {badgeCount > 0 && (
                    <span className="absolute -top-1.5 -right-1.5 min-w-[16px] h-[16px] px-1 rounded-md bg-rose-600 text-white text-[9px] font-extrabold flex items-center justify-center shadow-xs tabular-nums">
                      {badgeCount}
                    </span>
                  )}
                </div>
                <span
                  className={`text-[10px] sm:text-xs mt-1 truncate max-w-full transition-colors ${
                    isActive
                      ? 'font-extrabold text-[#0B1F3A] dark:text-[#F6E29D]'
                      : 'font-semibold text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {t.label}
                </span>
              </button>
            );
          })}
        </div>
      </nav>
    </main>
  );
}
