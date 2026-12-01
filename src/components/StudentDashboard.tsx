import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  Bell,
  BookOpen,
  CalendarX2,
  CheckCircle2,
  ChevronDown,
  LogOut,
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
import { useOnlineStatus } from '../lib/pwa.ts';
import {
  listTeacherChannelNotifications,
  saveStoredStudentSession,
  updateStudentParentWhatsapp,
} from '../lib/superAppService.ts';
import type {
  AcademicYear,
  AllPublishedReportCard,
  Announcement,
  Exam,
  PublicAttendanceReport,
  PublicObjectionNoticeItem,
  PublicReportCard,
  SchoolSettings,
  StudentPersistentSession,
  TeacherChannelNotification,
} from '../types/school.ts';
import { AttendanceReportCard } from './AttendanceReportCard.tsx';
import { PWAInstallTrigger } from './PwaStatusAndInstall.tsx';
import { AllResultsReportCard, ReportCard } from './ReportCard.tsx';

type StudentTabKey = 'notices' | 'grades' | 'attendance' | 'profile';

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
  const [activeTab, setActiveTab] = useState<StudentTabKey>('grades');
  const [selectedExamId, setSelectedExamId] = useState<string>('all');

  const [loadingReport, setLoadingReport] = useState(false);
  const [report, setReport] = useState<PublicReportCard | null>(null);
  const [reportExamId, setReportExamId] = useState<number | null>(null);
  const [allReport, setAllReport] = useState<AllPublishedReportCard | null>(null);
  const [objectionNotices, setObjectionNotices] = useState<PublicObjectionNoticeItem[]>([]);
  const [gradesMessage, setGradesMessage] = useState<string | null>(null);

  const [loadingAttendance, setLoadingAttendance] = useState(false);
  const [attendanceReport, setAttendanceReport] = useState<PublicAttendanceReport | null>(null);
  const [attendanceMessage, setAttendanceMessage] = useState<string | null>(null);

  const [teacherNotices, setTeacherNotices] = useState<TeacherChannelNotification[]>([]);
  const [loadingNotices, setLoadingNotices] = useState(false);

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

  const loadGrades = useCallback(async () => {
    setLoadingReport(true);
    setGradesMessage(null);
    setReport(null);
    setAllReport(null);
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
          examId: selectedExamId === 'all' ? 'all' : Number(selectedExamId),
          ...(selectedYearId ? { yearId: selectedYearId } : {}),
        }),
      });
      setObjectionNotices(data.objectionNotices || []);
      if (data.mode === 'all' && data.allReport) {
        setAllReport(data.allReport);
      } else if (data.report) {
        setReport(data.report);
        setReportExamId(data.examId ?? (selectedExamId === 'all' ? null : Number(selectedExamId)));
      } else {
        setGradesMessage(
          data.message || 'لم تُنشر درجات معتمدة لهذا الامتحان بعد.'
        );
      }
    } catch {
      try {
        const fsGrades = await fetchGradesForStudentFromFirestore(session.nationalId);
        const published = fsGrades.filter((g) => g.status === 'published' && g.score !== null);
        if (published.length > 0) {
          const targetExId =
            selectedExamId === 'all' ? published[0].examId : Number(selectedExamId);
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
            });
            setReportExamId(targetExId);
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
  }, [exams, selectedExamId, selectedYearId, session, settings]);

  const loadAttendance = useCallback(async () => {
    setLoadingAttendance(true);
    setAttendanceMessage(null);
    setAttendanceReport(null);
    try {
      const data = await apiFetch<{ report: PublicAttendanceReport }>('/api/public/attendance', {
        method: 'POST',
        body: JSON.stringify({
          inquiryCode: session.nationalId,
          ...(selectedYearId ? { yearId: selectedYearId } : {}),
        }),
      });
      setAttendanceReport(data.report);
    } catch {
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

  const loadTeacherNotices = useCallback(async () => {
    setLoadingNotices(true);
    try {
      const items = await listTeacherChannelNotifications({
        studentClassId: session.classId,
        studentSectionId: session.sectionId,
      });
      setTeacherNotices(items);
    } finally {
      setLoadingNotices(false);
    }
  }, [session.classId, session.sectionId]);

  useEffect(() => {
    void loadGrades();
    void loadAttendance();
    void loadTeacherNotices();
  }, [loadGrades, loadAttendance, loadTeacherNotices]);

  const handleSaveWhatsapp = async (e: FormEvent) => {
    e.preventDefault();
    setSavingWhatsapp(true);
    setProfileMessage(null);
    try {
      await updateStudentParentWhatsapp(session.nationalId, whatsappInput);
      const nextSession = { ...session, parentWhatsapp: whatsappInput.trim() };
      saveStoredStudentSession(nextSession);
      onSessionUpdated(nextSession);
      setProfileMessage('تم حفظ رقم واتساب ولي الأمر بنجاح وسيُزامن تلقائياً.');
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
      await apiFetch('/api/public/objections', {
        method: 'POST',
        body: JSON.stringify({
          yearId: selectedYearId,
          inquiryCode: session.nationalId,
          examId: Number(objExamId),
          subjectId: Number(objSubjectId),
          reason: objReason.trim(),
        }),
      });
      setObjNotice('تم إرسال اعتراضك للإدارة بنجاح.');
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
        subjects: ex.rows,
      }))
    : report && reportExamId
      ? [{ examId: reportExamId, examName: report.examName, subjects: report.rows }]
      : [];

  const navTabs: Array<{ key: StudentTabKey; label: string; icon: typeof BookOpen }> = [
    { key: 'grades', label: 'الدرجات والنتائج', icon: BookOpen },
    { key: 'attendance', label: 'الغيابات والإنذارات', icon: CalendarX2 },
    { key: 'notices', label: 'التبليغات والإعلانات', icon: Bell },
    { key: 'profile', label: 'بياناتي والحساب', icon: User },
  ];

  return (
    <main className="flex-1 bg-[#F8FAFC] pb-24 md:pb-10">
      {/* Student Identity Hero Header (Real Name Only — Never shows a username) */}
      <section className="no-print bg-[#0B1F3A] text-white border-b-4 border-[#C59B27]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3.5">
              <div className="w-14 h-14 rounded-2xl bg-[#132F56] border border-[#C59B27]/50 flex items-center justify-center shrink-0 overflow-hidden">
                <img
                  src={settings.emblemUrl}
                  alt={`شعار ${settings.schoolName}`}
                  className="w-full h-full object-cover"
                />
              </div>
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-bold text-[#C59B27]">بوابة الطالب الذكية</span>
                  <span className="text-slate-400">·</span>
                  <span className="text-xs text-slate-300">
                    {isOnline ? 'متصل ومتزامن' : 'وضع عدم الاتصال (محفوظ محلياً)'}
                  </span>
                </div>
                <h1 className="font-display text-xl sm:text-2xl font-extrabold text-white">
                  {session.fullName}
                </h1>
                <p className="text-xs sm:text-sm text-slate-300 tabular-nums">
                  {session.className} — شعبة {session.sectionName} · الهوية الوطنية:{' '}
                  <span dir="ltr" className="font-mono text-[#C59B27] font-bold inline-block">
                    {session.nationalId}
                  </span>
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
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

              <button
                type="button"
                onClick={onLogout}
                className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 bg-red-950/60 hover:bg-red-900/70 text-red-100 border border-red-400/30 text-xs font-bold rounded-lg cursor-pointer"
              >
                <LogOut className="w-4 h-4" />
                <span>تسجيل الخروج</span>
              </button>
            </div>
          </div>

          {/* Desktop Navigation Tabs */}
          <nav
            aria-label="أقسام الطالب"
            className="hidden md:flex items-center gap-2 mt-6 pt-4 border-t border-white/10"
          >
            {navTabs.map((t) => {
              const Icon = t.icon;
              const isActive = activeTab === t.key;
              return (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => setActiveTab(t.key)}
                  className={`min-h-[42px] inline-flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-bold transition-colors cursor-pointer ${
                    isActive
                      ? 'bg-[#C59B27] text-[#0B1F3A] shadow-xs'
                      : 'text-slate-200 hover:bg-white/10'
                  }`}
                >
                  <Icon className="w-4 h-4" />
                  <span>{t.label}</span>
                </button>
              );
            })}
          </nav>
        </div>
      </section>

      <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 py-6 space-y-6">
        {/* TAB 1: GRADES */}
        {activeTab === 'grades' && (
          <div className="space-y-5">
            <div className="no-print bg-white border border-slate-200 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3 shadow-xs">
              <div className="flex flex-wrap items-center gap-2.5">
                <label htmlFor="student-exam-filter" className="text-xs sm:text-sm font-bold text-[#0B1F3A]">
                  عرض نتيجة:
                </label>
                <select
                  id="student-exam-filter"
                  value={selectedExamId}
                  onChange={(e) => setSelectedExamId(e.target.value)}
                  className="min-h-[42px] px-3 py-2 text-xs sm:text-sm font-bold rounded-lg border border-slate-300 bg-white cursor-pointer"
                >
                  <option value="all">جميع النتائج المنشورة</option>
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
                className="min-h-[42px] inline-flex items-center gap-1.5 px-4 py-2 bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white text-xs font-bold rounded-lg cursor-pointer disabled:opacity-60"
              >
                <RefreshCw className={`w-3.5 h-3.5 text-[#C59B27] ${loadingReport ? 'animate-spin' : ''}`} />
                <span>تحديث النتائج</span>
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
                        ).map((s) => (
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

        {/* TAB 3: NOTICES & SCHOOL ANNOUNCEMENTS */}
        {activeTab === 'notices' && (
          <div className="space-y-6">
            <section className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4 shadow-xs">
              <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
                <div>
                  <h2 className="font-display text-base sm:text-lg font-extrabold text-[#0B1F3A]">
                    تبليغات المدرسين لشعبتك ({session.className} — شعبة {session.sectionName})
                  </h2>
                  <p className="text-xs text-slate-500">
                    التبليغات والواجبات الموجهة من مدرسي المواد لصفك وشعبتك.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void loadTeacherNotices()}
                  className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-xs font-bold rounded-lg cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loadingNotices ? 'animate-spin' : ''}`} />
                  <span>تحديث</span>
                </button>
              </div>

              {teacherNotices.length === 0 ? (
                <div className="p-6 text-center text-xs sm:text-sm text-slate-500 border border-dashed border-slate-200 rounded-xl">
                  لا توجد تبليغات موجهة من المدرسين لصفك وشعبتك حالياً.
                </div>
              ) : (
                <div className="space-y-3">
                  {teacherNotices.map((n) => (
                    <article
                      key={n.id}
                      className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h3 className="font-display text-sm sm:text-base font-extrabold text-[#0B1F3A]">
                          {n.title}
                        </h3>
                        <span className="text-[11px] font-bold px-2.5 py-1 rounded-md bg-[#0B1F3A] text-[#C59B27]">
                          {n.subjectName || 'تبليغ عام'} · {n.senderName}
                        </span>
                      </div>
                      <p className="text-xs sm:text-sm text-slate-700 leading-relaxed whitespace-pre-line">
                        {n.body}
                      </p>
                      <p className="text-[11px] text-slate-400 tabular-nums" dir="ltr">
                        {n.createdAt.slice(0, 16).replace('T', ' ')}
                      </p>
                    </article>
                  ))}
                </div>
              )}
            </section>

            <section className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4 shadow-xs">
              <h2 className="font-display text-base sm:text-lg font-extrabold text-[#0B1F3A] border-b border-slate-100 pb-3">
                الإعلانات والتوجيهات الرسمية لإدارة المدرسة
              </h2>
              {announcements.length === 0 ? (
                <p className="text-xs sm:text-sm text-slate-500 text-center py-4">
                  لا توجد إعلانات إدارية منشورة حالياً.
                </p>
              ) : (
                <div className="space-y-3">
                  {announcements.map((ann) => (
                    <article
                      key={ann.id}
                      className="p-4 rounded-xl bg-amber-50/40 border border-amber-200 space-y-1.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h3 className="font-display text-sm font-extrabold text-[#0B1F3A]">
                          {ann.title}
                        </h3>
                        <span className="text-[11px] text-slate-500 tabular-nums">
                          {ann.publishDate}
                        </span>
                      </div>
                      <p className="text-xs sm:text-sm text-slate-700 leading-relaxed whitespace-pre-line">
                        {ann.body}
                      </p>
                    </article>
                  ))}
                </div>
              )}
            </section>
          </div>
        )}

        {/* TAB 4: STUDENT PROFILE & GOOGLE BINDING */}
        {activeTab === 'profile' && (
          <div className="space-y-5">
            <PWAInstallTrigger variant="card" />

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

      {/* Thumb-Friendly Mobile Bottom Navigation Bar */}
      <nav
        aria-label="التنقل السفلي للطالب"
        className="no-print md:hidden fixed bottom-0 inset-x-0 z-40 bg-white/95 backdrop-blur-md border-t border-slate-200 shadow-lg pb-safe"
      >
        <div className="grid grid-cols-4 h-16">
          {navTabs.map((t) => {
            const Icon = t.icon;
            const isActive = activeTab === t.key;
            return (
              <button
                key={t.key}
                type="button"
                onClick={() => setActiveTab(t.key)}
                className={`flex flex-col items-center justify-center gap-1 text-[11px] font-bold transition-colors cursor-pointer ${
                  isActive ? 'text-[#0B1F3A] bg-amber-50/70' : 'text-slate-500'
                }`}
              >
                <Icon className={`w-5 h-5 ${isActive ? 'text-[#C59B27]' : 'text-slate-400'}`} />
                <span className="truncate max-w-[90%]">{t.label.split(' ')[0]}</span>
              </button>
            );
          })}
        </div>
      </nav>
    </main>
  );
}
