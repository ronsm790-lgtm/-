import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  BookOpen,
  CalendarX2,
  CheckCircle2,
  ChevronDown,
  Clock,
  Download,
  Link2,
  MessageSquareWarning,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  UserCheck,
  X,
} from 'lucide-react';
import { apiFetch } from '../lib/api.ts';
import { triggerAppDownload } from '../lib/appDownload.ts';
import {
  fetchAttendanceForStudentFromFirestore,
  fetchGradesForStudentFromFirestore,
  getStudentFromFirestore,
} from '../lib/firestoreService.ts';
import { useRealtimeSync } from '../lib/realtimeSync.ts';
import {
  filterPublicSyncEvents,
  formatSyncActorRoleArabic,
  formatSyncCategoryArabic,
  formatSyncTimestampArabic,
  shouldAutoRefreshPublicInquiry,
} from '../lib/syncLogic.ts';
import type {
  AcademicYear,
  AllPublishedReportCard,
  Announcement,
  Exam,
  PublicAttendanceReport,
  PublicObjectionNoticeItem,
  PublicReportCard,
  PublishLink,
  SchoolSettings,
  SyncEvent,
  SyncEventCategory,
} from '../types/school.ts';
import { AttendanceReportCard } from './AttendanceReportCard.tsx';
import { AllResultsReportCard, ReportCard } from './ReportCard.tsx';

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
}

export function PublicPortal({
  settings,
  exams,
  academicYears = [],
  selectedYearId = null,
  onSelectYear,
  onRefreshBootstrap,
  onSettingsUpdated,
}: PublicPortalProps) {
  const [inquiryMode, setInquiryMode] = useState<'grades' | 'attendance'>('grades');
  const [inquiryCode, setInquiryCode] = useState('');
  const [examId, setExamId] = useState<string>('all');
  const [activeLink, setActiveLink] = useState<PublishLink | null>(null);
  const [linkNotice, setLinkNotice] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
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
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const [syncCategoryFilter, setSyncCategoryFilter] = useState<SyncEventCategory | 'all'>('all');

  // Student Grade Objection Form State
  const [showObjectionForm, setShowObjectionForm] = useState(false);
  const [objExamId, setObjExamId] = useState<string>('');
  const [objSubjectId, setObjSubjectId] = useState<string>('');
  const [objReason, setObjReason] = useState('');
  const [objSubmitting, setObjSubmitting] = useState(false);
  const [objSuccess, setObjSuccess] = useState<string | null>(null);
  const [objError, setObjError] = useState<string | null>(null);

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

  const selectedValue = examId || 'all';

  const runInquiry = async (codeRaw: string, targetExamValue: string) => {
    setError(null);
    setReport(null);
    setReportExamId(null);
    setAllReport(null);
    setAttendanceReport(null);
    setRegisteredStudentInfo(null);
    setObjectionNotices([]);
    setShowObjectionForm(false);
    setObjSuccess(null);
    setObjError(null);

    const code = codeRaw.trim();
    if (!code) {
      setError('يرجى إدخال رقم الهوية الوطنية الخاص بالطالب.');
      return;
    }
    if (!targetExamValue) {
      setError('يرجى اختيار نوع الامتحان المطلوب.');
      return;
    }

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
      } else if (data.report) {
        setReport(data.report);
        setReportExamId(data.examId ?? (isAll ? null : Number(targetExamValue)));
      } else {
        setError('لا توجد نتائج منشورة مطابقة للبيانات المدخلة.');
      }
    } catch (err: any) {
      // Fallback: check Cloud Firestore directly in case of transient API failure
      try {
        const fsStudent = await getStudentFromFirestore(code);
        if (fsStudent) {
          const fsGrades = await fetchGradesForStudentFromFirestore(fsStudent.inquiryCode);
          const published = fsGrades.filter((g) => g.status === 'published' && g.score !== null);
          if (published.length > 0 && !isAll) {
            const targetExId = Number(targetExamValue);
            const matchedExam = exams.find((e) => e.id === targetExId);
            const examGrades = published.filter((g) => g.examId === targetExId);
            if (examGrades.length > 0 && matchedExam) {
              const totalScore = examGrades.reduce((sum, g) => sum + Number(g.score || 0), 0);
              const avg = Number((totalScore / examGrades.length).toFixed(2));
              const scoreRating = (val: number) =>
                val >= 90 ? 'امتياز' : val >= 80 ? 'جيد جداً' : val >= 70 ? 'جيد' : val >= 60 ? 'متوسط' : val >= 50 ? 'مقبول' : 'راسب';
              setReport({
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
                examName: matchedExam.name,
                issuedAt: new Date().toISOString(),
                student: {
                  fullName: fsStudent.fullName,
                  inquiryCode: fsStudent.inquiryCode,
                  className: fsStudent.className || 'السادس العلمي',
                  sectionName: fsStudent.sectionName || 'أ',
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
              });
              setReportExamId(targetExId);
              return;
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
      } catch {
        // Ignore Firestore fallback error and show original API message
      }
      setError(err?.message || 'تعذر الاستعلام عن النتيجة.');
    } finally {
      setLoading(false);
    }
  };

  const runAttendanceInquiry = async (codeRaw: string) => {
    setError(null);
    setReport(null);
    setReportExamId(null);
    setAllReport(null);
    setAttendanceReport(null);
    setRegisteredStudentInfo(null);
    setObjectionNotices([]);
    setShowObjectionForm(false);

    const code = codeRaw.trim();
    if (!code) {
      setError('يرجى إدخال رقم الهوية الوطنية الخاص بالطالب.');
      return;
    }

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
    } catch (err: any) {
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
            setAttendanceReport({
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
                warning1Days: 5,
                warning2Days: 10,
                warning3Days: 15,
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
            });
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
      } catch {
        // fallback ignored
      }
      setError(err?.message || 'تعذر الاستعلام عن سجل الغيابات.');
    } finally {
      setLoading(false);
    }
  };

  const silentRefreshActiveInquiry = useCallback(async () => {
    const code = inquiryCode.trim();
    if (!code) return;

    try {
      if (attendanceReport) {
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
        setSyncNotice('تمت مزامنة أحدث تحديثات الغيابات والإنذارات تلقائياً.');
      } else if (report || allReport) {
        const isAll = allReport !== null || selectedValue === 'all';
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
        setObjectionNotices(data.objectionNotices || []);
        setResultYearId(data.yearId ?? selectedYearId ?? null);
        if (data.mode === 'all' && data.allReport) {
          setAllReport(data.allReport);
          setReport(null);
        } else if (data.report) {
          setReport(data.report);
          setAllReport(null);
          setReportExamId(data.examId ?? (isAll ? null : Number(selectedValue)));
        }
        setSyncNotice('تمت مزامنة أحدث تحديثات النتائج والدرجات تلقائياً.');
      }
    } catch {
      // If all published grades were withdrawn, reload inquiry normally to show empty notice
      if (report || allReport) {
        setReport(null);
        setAllReport(null);
        setError('تم سحب أو تعديل النتائج المنشورة مؤخراً من قبل الإدارة.');
      }
    }
  }, [activeLink, allReport, attendanceReport, inquiryCode, report, selectedValue, selectedYearId]);

  const silentRefreshRef = useRef(silentRefreshActiveInquiry);
  silentRefreshRef.current = silentRefreshActiveInquiry;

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
      return allReport.exams.map((ex) => ({
        examId: ex.examId,
        examName: ex.examName,
        subjects: ex.rows.map((r) => ({
          subjectId: r.subjectId,
          subjectName: r.subjectName,
          score: r.score,
        })),
      }));
    }
    if (report && reportExamId) {
      return [
        {
          examId: reportExamId,
          examName: report.examName,
          subjects: report.rows.map((r) => ({
            subjectId: r.subjectId,
            subjectName: r.subjectName,
            score: r.score,
          })),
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
          inquiryCode: inquiryCode.trim(),
          examId: targetExam,
          subjectId: targetSubject,
          reason: trimmedReason,
        }),
      });
      setObjSuccess('تم استلام اعتراضك بنجاح وسيتم تدقيقه من قبل الإدارة واللجنة الامتحانية.');
      setObjReason('');
      setShowObjectionForm(false);
    } catch (err: any) {
      setObjError(err?.message || 'تعذر إرسال الاعتراض.');
    } finally {
      setObjSubmitting(false);
    }
  };

  return (
    <main id="top" className="flex-1 bg-[#F8FAFC]">
      {/* Dignified Institutional Hero + Student Results Inquiry */}
      <section className="no-print relative bg-[#0B1F3A] text-white overflow-hidden border-b-4 border-[#C59B27]">
        <div className="absolute inset-0">
          <img
            src="/src/assets/images/hero_campus_arch_1795173276646.jpg"
            alt={`مبنى ${settings.schoolName}`}
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover opacity-25"
          />
          <div className="absolute inset-0 bg-gradient-to-b from-[#0B1F3A]/90 via-[#0B1F3A]/85 to-[#0B1F3A]/95" />
        </div>

        <div className="relative max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12 lg:py-20">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-stretch">
            {/* Institutional Identity & Summary */}
            <div className="lg:col-span-6 flex flex-col justify-center space-y-6">
              <div className="flex items-center gap-4">
                <div className="w-20 h-20 sm:w-24 sm:h-24 rounded-full overflow-hidden shrink-0 drop-shadow-md">
                  <img
                    src={settings.emblemUrl}
                    alt={`شعار ${settings.schoolName}`}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover scale-[1.06]"
                  />
                </div>
                <div className="space-y-1">
                  <p className="text-xs sm:text-sm font-semibold text-[#C59B27]">
                    {settings.republicHeader} · {settings.ministryHeader}
                  </p>
                  <p className="text-xs sm:text-sm text-slate-200 font-medium">
                    {settings.directorate}
                  </p>
                </div>
              </div>

              <div className="space-y-3">
                <h1 className="font-display text-3xl sm:text-4xl lg:text-5xl font-extrabold leading-tight text-white [text-wrap:balance]">
                  {settings.schoolName}
                </h1>
                <p className="text-base sm:text-lg text-slate-200 leading-relaxed max-w-xl">
                  المنصة الإلكترونية الرسمية لإعلان النتائج المدرسية وكشوف الدرجات الفردية المعتمدة للعام الدراسي{' '}
                  <span
                    className="font-bold text-[#C59B27] tabular-nums whitespace-nowrap inline-block"
                    dir="ltr"
                  >
                    {settings.academicYear}
                  </span>
                  .
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-6 pt-2 text-xs sm:text-sm text-slate-300">
                <span className="inline-flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-[#C59B27]" />
                  كشف فردي سري ومعتمد
                </span>
                <span aria-hidden="true" className="text-slate-500">
                  ·
                </span>
                <span className="inline-flex items-center gap-2">
                  <BookOpen className="w-4 h-4 text-[#C59B27]" />
                  طباعة وتصدير PDF بدقة A4
                </span>
              </div>

              <div className="pt-2 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => triggerAppDownload()}
                  className="group inline-flex items-center gap-2.5 px-4 sm:px-5 py-2.5 bg-[#C59B27] hover:bg-[#d6ab35] text-[#0B1F3A] font-display text-sm sm:text-base font-extrabold rounded-xl shadow-md transition-all cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
                >
                  <img
                    src="/assets/app-icon.png"
                    alt="أيقونة التطبيق"
                    className="w-7 h-7 rounded-full object-cover ring-2 ring-[#0B1F3A]/20 shadow-xs shrink-0"
                  />
                  <Download className="w-4 h-4 shrink-0 transition-transform group-hover:translate-y-0.5" />
                  <span>تنزيل التطبيق</span>
                </button>
                <span className="text-xs text-slate-300">
                  تطبيق أندرويد رسمي (APK)
                </span>
              </div>
            </div>

            {/* Primary Focal Anchor: Student Results Inquiry Card */}
            <div id="results-portal" className="lg:col-span-6 flex items-center">
              <div className="w-full bg-white text-[#0F172A] rounded-2xl border border-slate-200 shadow-lg p-6 sm:p-8 space-y-5">
                <div className="border-b border-slate-100 pb-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="font-display text-xl sm:text-2xl font-extrabold text-[#0B1F3A]">
                      {inquiryMode === 'attendance'
                        ? 'استعلام الطالب عن الغيابات والإنذارات'
                        : 'بوابة النتائج المدرسية'}
                    </h2>
                  </div>
                  <div
                    role="tablist"
                    aria-label="نوع الاستعلام"
                    className="grid grid-cols-2 gap-2 p-1 bg-slate-100 rounded-xl"
                  >
                    <button
                      type="button"
                      role="tab"
                      aria-selected={inquiryMode === 'grades'}
                      onClick={() => {
                        setInquiryMode('grades');
                        setError(null);
                      }}
                      className={`min-h-[40px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs sm:text-sm font-bold transition-colors cursor-pointer ${
                        inquiryMode === 'grades'
                          ? 'bg-[#0B1F3A] text-white shadow-xs'
                          : 'text-slate-700 hover:bg-white/70'
                      }`}
                    >
                      <BookOpen className="w-4 h-4 text-[#C59B27]" />
                      <span>النتائج والدرجات</span>
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={inquiryMode === 'attendance'}
                      onClick={() => {
                        setInquiryMode('attendance');
                        setError(null);
                      }}
                      className={`min-h-[40px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs sm:text-sm font-bold transition-colors cursor-pointer ${
                        inquiryMode === 'attendance'
                          ? 'bg-[#0B1F3A] text-white shadow-xs'
                          : 'text-slate-700 hover:bg-white/70'
                      }`}
                    >
                      <CalendarX2 className="w-4 h-4 text-[#C59B27]" />
                      <span>سجل الغيابات والإنذارات</span>
                    </button>
                  </div>
                  <p className="text-sm text-slate-600">
                    {inquiryMode === 'attendance'
                      ? 'أدخل رقم الهوية الوطنية للاطلاع على عدد أيام ودروس الغياب، التواريخ والأسباب، الإجازات، وموقف الإنذارات.'
                      : 'اختر العام الدراسي أولاً ثم أدخل رقم الهوية الوطنية واختر نوع الامتحان للاطلاع على نتيجتك.'}
                  </p>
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

                <form onSubmit={handleInquiry} className="space-y-4">
                  {/* Academic Year ALWAYS First above National ID */}
                  <div className="space-y-1.5">
                    <label
                      htmlFor="academic-year-select"
                      className="block text-sm font-bold text-[#0B1F3A]"
                    >
                      العام الدراسي
                    </label>
                    <div className="relative">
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
                        className="w-full min-h-[44px] appearance-none pr-4 pl-10 py-2.5 text-sm sm:text-base font-semibold rounded-lg border border-slate-300 bg-white focus:border-[#1E4E8C] focus:outline-2 focus:outline-[#1E4E8C]/20 cursor-pointer"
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
                      <ChevronDown
                        aria-hidden="true"
                        className="w-4 h-4 text-slate-500 pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2"
                      />
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label
                      htmlFor="inquiry-code"
                      className="block text-sm font-bold text-[#0B1F3A]"
                    >
                      رقم الهوية الوطنية
                    </label>
                    <input
                      id="inquiry-code"
                      type="text"
                      inputMode="numeric"
                      value={inquiryCode}
                      onChange={(e) => setInquiryCode(e.target.value)}
                      placeholder="أدخل رقم الهوية الوطنية (حتى 12 رقماً)"
                      className="w-full min-h-[44px] px-4 py-3 text-base rounded-lg border border-slate-300 focus:border-[#1E4E8C] focus:outline-2 focus:outline-[#1E4E8C]/20 tracking-wider tabular-nums font-mono"
                      required
                    />
                  </div>

                  {inquiryMode === 'grades' && (
                    <div className="space-y-1.5">
                      <label
                        htmlFor="exam-select"
                        className="block text-sm font-bold text-[#0B1F3A]"
                      >
                        نوع الامتحان
                      </label>
                      <div className="relative">
                        <select
                          id="exam-select"
                          value={selectedValue}
                          onChange={(e) => setExamId(e.target.value)}
                          className="w-full min-h-[44px] appearance-none pr-4 pl-10 py-3 text-base rounded-lg border border-slate-300 bg-white focus:border-[#1E4E8C] focus:outline-2 focus:outline-[#1E4E8C]/20 cursor-pointer"
                          required
                        >
                          <option value="all">عرض كل النتائج</option>
                          {exams.map((ex) => (
                            <option key={ex.id} value={ex.id}>
                              {ex.name}
                            </option>
                          ))}
                        </select>
                        <ChevronDown
                          aria-hidden="true"
                          className="w-4 h-4 text-slate-500 pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2"
                        />
                      </div>
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full min-h-[48px] flex items-center justify-center gap-2 px-6 py-3.5 bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white font-bold text-base rounded-lg transition-colors cursor-pointer disabled:opacity-60"
                  >
                    <Search className="w-5 h-5 text-[#C59B27]" />
                    <span>
                      {loading
                        ? 'جاري البحث...'
                        : inquiryMode === 'attendance'
                          ? 'عرض سجل الغيابات والإنذارات'
                          : 'عرض النتيجة'}
                    </span>
                  </button>
                </form>

                {error && (
                  <div
                    role="alert"
                    className="flex items-start gap-3 p-4 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-sm"
                  >
                    <AlertCircle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
                    <p className="leading-relaxed">{error}</p>
                  </div>
                )}

                <p className="text-xs text-slate-500 pt-1">
                  ملاحظة: لا تظهر في البوابة العامة إلا الدرجات المعتمدة والمنشورة رسمياً، ولا تُعرض أي مسودات أو امتحانات قيد المراجعة.
                </p>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Published Objection Results Notice (Rendered OUTSIDE the report card) */}
      {(report || allReport) && objectionNotices.length > 0 && (
        <section
          aria-label="نتائج الاعتراضات"
          className="no-print max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 pt-6"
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

      {/* Registered Student Verification Card (no published grades yet) */}
      {registeredStudentInfo && !report && !allReport && !attendanceReport && (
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
                    رقم الهوية: <span className="font-mono text-[#1E4E8C]">{registeredStudentInfo.inquiryCode}</span> ·{' '}
                    {registeredStudentInfo.className} — شعبة {registeredStudentInfo.sectionName}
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
              <p className="leading-relaxed font-medium">{registeredStudentInfo.message}</p>
            </div>
          </div>
        </section>
      )}

      {/* Rendered Individual Report Card */}
      {report && (
        <section className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 py-6 sm:py-8 print:p-0 print:m-0 print:max-w-none">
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
            onReset={() => {
              setReport(null);
              setReportExamId(null);
              setAllReport(null);
              setObjectionNotices([]);
              setError(null);
            }}
          />
        </section>
      )}

      {allReport && (
        <section className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 py-6 sm:py-8 print:p-0 print:m-0 print:max-w-none">
          <AllResultsReportCard
            allReport={allReport}
            pdfParams={{
              inquiryCode: inquiryCode.trim(),
              examId: 'all',
              yearId: resultYearId ?? selectedYearId,
            }}
            onReset={() => {
              setReport(null);
              setReportExamId(null);
              setAllReport(null);
              setAttendanceReport(null);
              setObjectionNotices([]);
              setError(null);
            }}
          />
        </section>
      )}

      {attendanceReport && (
        <section className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 py-6 sm:py-8 print:p-0 print:m-0 print:max-w-none">
          <AttendanceReportCard
            report={attendanceReport}
            onSwitchToGrades={() => {
              setInquiryMode('grades');
              void runInquiry(inquiryCode, selectedValue);
            }}
            onReset={() => {
              setAttendanceReport(null);
              setError(null);
            }}
          />
        </section>
      )}

      {/* Grade Objection Submission Card (Outside Report Card) */}
      {(report || allReport) && publishedExamChoices.length > 0 && (
        <section
          aria-label="تقديم اعتراض على درجة"
          className="no-print max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 pb-10"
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

      {/* Auto-sync confirmation notice when open student card refreshed */}
      {syncNotice && (
        <div className="no-print max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 pt-4">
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

    </main>
  );
}
