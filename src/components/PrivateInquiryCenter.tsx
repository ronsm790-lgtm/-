import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from 'react';
import {
  CheckCircle2,
  ChevronDown,
  Download,
  FileText,
  MessageSquare,
  Paperclip,
  Plus,
  RefreshCw,
  Search,
  Send,
  Users,
  X,
} from 'lucide-react';
import {
  createPrivateInquiry,
  createStaffPrivateInquiryToStudent,
  fetchEligibleInquiryTeachers,
  fetchPrivateInquiries,
  fetchPrivateInquiryThread,
  sendPrivateInquiryMessage,
  subscribeToInquiryMessages,
  subscribeToStudentInquiries,
  updatePrivateInquiryStatus,
  uploadInquiryAttachment,
} from '../lib/inquiriesService.ts';
import {
  listAllStudentsFromFirestore,
  loadSchoolStructure,
} from '../lib/firestoreStore.ts';
import {
  classifyFirestoreError,
  requireFirebaseAuthForWrite,
} from '../core/portalCore.ts';
import {
  getEligibleStudentsForStaffComposer,
  getStaffStudentClassOptions,
  getStaffStudentSectionOptions,
  getStudentsForSelectedClassAndSection,
  PRIVATE_INQUIRY_STATUS_LABELS,
  validateNewPrivateInquiryInput,
  validateStaffDirectMessageInput,
  type InquiryActor,
  type StaffEligibleStudentItem,
} from '../lib/inquiryRules.ts';
import type {
  EligibleInquiryTeacher,
  PrivateInquiryAttachment,
  PrivateInquiryMessage,
  PrivateInquiryStatus,
  PrivateInquiryThread,
  SchoolClass,
  SchoolSettings,
  Section,
  Student,
  Subject,
  TeacherAssignment,
  WeeklyScheduleEntry,
} from '../types/school.ts';

interface PrivateInquiryCenterProps {
  viewerRole: 'student' | 'teacher' | 'admin' | 'supervisor' | 'owner';
  viewerName: string;
  viewerUsername?: string;
  viewerAssignments?: TeacherAssignment[];
  viewerNationalId?: string;
  viewerClassId?: number;
  viewerClassName?: string;
  viewerSectionId?: number;
  viewerSectionName?: string;
  settings: SchoolSettings;
  students?: Student[];
  classes?: SchoolClass[];
  sections?: Section[];
  subjects?: Subject[];
  weeklySchedules?: WeeklyScheduleEntry[];
  onOpenCountChanged?: (count: number) => void;
  readOnly?: boolean;
}

export function PrivateInquiryCenter({
  viewerRole,
  viewerName,
  viewerUsername,
  viewerAssignments,
  viewerNationalId,
  viewerClassId,
  viewerClassName,
  viewerSectionId,
  viewerSectionName,
  students: studentsProp,
  classes: classesProp,
  sections: sectionsProp,
  subjects: subjectsProp,
  weeklySchedules: weeklySchedulesProp,
  onOpenCountChanged,
  readOnly = false,
}: PrivateInquiryCenterProps) {
  const isStudent = viewerRole === 'student';
  const isTeacher = viewerRole === 'teacher';

  const actor = useMemo<InquiryActor>(() => {
    if (viewerRole === 'student') {
      return {
        kind: 'student',
        role: 'student',
        fullName: viewerName,
        nationalId: viewerNationalId,
        classId: viewerClassId,
        sectionId: viewerSectionId,
      };
    }
    if (viewerRole === 'teacher') {
      return {
        kind: 'teacher',
        role: 'teacher',
        fullName: viewerName,
        username: viewerUsername,
      };
    }
    return {
      kind: 'management',
      role: viewerRole === 'supervisor' ? 'supervisor' : 'owner',
      fullName: viewerName,
      username: viewerUsername,
    };
  }, [
    viewerClassId,
    viewerName,
    viewerNationalId,
    viewerRole,
    viewerSectionId,
    viewerUsername,
  ]);

  const [inquiries, setInquiries] = useState<PrivateInquiryThread[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [selectedInquiryId, setSelectedInquiryId] = useState<string | null>(null);
  const [threadMessages, setThreadMessages] = useState<PrivateInquiryMessage[]>([]);
  const [activeThread, setActiveThread] = useState<PrivateInquiryThread | null>(null);
  const [loadingThread, setLoadingThread] = useState(false);

  // New inquiry modal / form state (Student only)
  const [showNewModal, setShowNewModal] = useState(false);
  const [recipientType, setRecipientType] = useState<'administration' | 'teacher'>('administration');
  const [eligibleTeachers, setEligibleTeachers] = useState<EligibleInquiryTeacher[]>([]);
  const [selectedTeacherKey, setSelectedTeacherKey] = useState('');
  const [selectedSubjectId, setSelectedSubjectId] = useState<number | null>(null);
  const [newTitle, setNewTitle] = useState('');
  const [newText, setNewText] = useState('');
  const [newAttachment, setNewAttachment] = useState<PrivateInquiryAttachment | null>(null);
  const [uploadingFile, setUploadingFile] = useState(false);
  const [submittingNew, setSubmittingNew] = useState(false);
  const [newFormError, setNewFormError] = useState<string | null>(null);

  // Staff direct message modal state
  const [showStaffComposeModal, setShowStaffComposeModal] = useState(false);
  const [fallbackRoster, setFallbackRoster] = useState<{
    students: Student[];
    classes: SchoolClass[];
    sections: Section[];
    subjects: Subject[];
  } | null>(null);
  const [loadingRoster, setLoadingRoster] = useState(false);
  const [selectedStaffClassId, setSelectedStaffClassId] = useState<string>('');
  const [selectedStaffSectionId, setSelectedStaffSectionId] = useState<string>('');
  const [studentSearchQuery, setStudentSearchQuery] = useState('');
  const [selectedRecipientStudent, setSelectedRecipientStudent] =
    useState<StaffEligibleStudentItem | null>(null);
  const [staffMsgTitle, setStaffMsgTitle] = useState('');
  const [staffMsgText, setStaffMsgText] = useState('');
  const [staffMsgAttachment, setStaffMsgAttachment] = useState<PrivateInquiryAttachment | null>(null);
  const [staffUploadingFile, setStaffUploadingFile] = useState(false);
  const [submittingStaffMsg, setSubmittingStaffMsg] = useState(false);
  const [staffFormError, setStaffFormError] = useState<string | null>(null);

  // Reply state
  const [replyText, setReplyText] = useState('');
  const [replyAttachment, setReplyAttachment] = useState<PrivateInquiryAttachment | null>(null);
  const [replyUploading, setReplyUploading] = useState(false);
  const [submittingReply, setSubmittingReply] = useState(false);
  const [replyError, setReplyError] = useState<string | null>(null);

  // Inbox filter status
  const [statusFilter, setStatusFilter] = useState<PrivateInquiryStatus | 'all'>('all');

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const staffFileInputRef = useRef<HTMLInputElement | null>(null);
  const replyFileInputRef = useRef<HTMLInputElement | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  const loadList = useCallback(async () => {
    try {
      const list = await fetchPrivateInquiries(actor);
      setInquiries(list);
      setError(null);
      if (isStudent) {
        const unreadCount = list.filter((i) => i.unreadByStudent || i.unreadForStudent).length;
        onOpenCountChanged?.(unreadCount);
      } else {
        const unreadCount = list.filter(
          (i) => i.unreadByRecipient || i.unreadForRecipient || i.status === 'new'
        ).length;
        onOpenCountChanged?.(unreadCount);
      }
    } catch (err: any) {
      setError(err?.message || 'تعذر تحميل قائمة الاستفسارات.');
    } finally {
      setLoading(false);
    }
  }, [actor, isStudent, onOpenCountChanged]);

  useEffect(() => {
    void loadList();
    let unsubLive: (() => void) | null = null;
    if (isStudent) {
      unsubLive = subscribeToStudentInquiries(actor, (list) => {
        setInquiries(list);
        setLoading(false);
        const unreadCount = list.filter((i) => i.unreadByStudent || i.unreadForStudent).length;
        onOpenCountChanged?.(unreadCount);
      });
    }
    const timer = window.setInterval(() => {
      void loadList();
    }, 5000);
    const onLocalChange = () => {
      void loadList();
    };
    window.addEventListener('almuntadhar_private_inquiries_changed', onLocalChange);
    return () => {
      unsubLive?.();
      window.clearInterval(timer);
      window.removeEventListener('almuntadhar_private_inquiries_changed', onLocalChange);
    };
  }, [actor, isStudent, loadList, onOpenCountChanged]);

  useEffect(() => {
    if (!isStudent) return;
    fetchEligibleInquiryTeachers(
      viewerClassId && viewerSectionId
        ? { classId: viewerClassId, sectionId: viewerSectionId }
        : undefined
    )
      .then((list) => {
        setEligibleTeachers(list);
        if (list[0]) {
          setSelectedTeacherKey((prev) => prev || list[0].teacherUsername);
          setSelectedSubjectId((prev) => prev ?? list[0].subjectId);
        }
      })
      .catch(() => {});
  }, [isStudent, viewerClassId, viewerSectionId]);

  useEffect(() => {
    if (!selectedInquiryId) {
      setActiveThread(null);
      setThreadMessages([]);
      return;
    }
    setLoadingThread(true);
    fetchPrivateInquiryThread(selectedInquiryId, actor, true)
      .then((res) => {
        setActiveThread(res.inquiry);
        setThreadMessages(res.messages);
        void loadList();
      })
      .catch((err) => {
        setError(err?.message || 'تعذر تحميل المحادثة.');
      })
      .finally(() => {
        setLoadingThread(false);
      });
    const unsubMsgs = subscribeToInquiryMessages(selectedInquiryId, (msgs) => {
      if (msgs.length > 0) {
        setThreadMessages(msgs);
      }
    });
    return () => {
      unsubMsgs();
    };
  }, [actor, loadList, selectedInquiryId]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [threadMessages]);

  useEffect(() => {
    if (isStudent || !showStaffComposeModal) return;
    const hasStudents = Array.isArray(studentsProp) && studentsProp.length > 0;
    const hasClasses = Array.isArray(classesProp) && classesProp.length > 0;
    if (hasStudents && hasClasses) return;

    let cancelled = false;
    setLoadingRoster(true);
    Promise.all([loadSchoolStructure(), listAllStudentsFromFirestore()])
      .then(([struct, loadedStudents]) => {
        if (cancelled) return;
        setFallbackRoster({
          students: loadedStudents,
          classes: struct.classes,
          sections: struct.sections,
          subjects: struct.subjects,
        });
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoadingRoster(false);
      });
    return () => {
      cancelled = true;
    };
  }, [classesProp, isStudent, showStaffComposeModal, studentsProp]);

  const effectiveStudents = useMemo(
    () => (studentsProp && studentsProp.length > 0 ? studentsProp : fallbackRoster?.students ?? []),
    [fallbackRoster?.students, studentsProp]
  );
  const effectiveClasses = useMemo(
    () => (classesProp && classesProp.length > 0 ? classesProp : fallbackRoster?.classes ?? []),
    [classesProp, fallbackRoster?.classes]
  );
  const effectiveSections = useMemo(
    () => (sectionsProp && sectionsProp.length > 0 ? sectionsProp : fallbackRoster?.sections ?? []),
    [fallbackRoster?.sections, sectionsProp]
  );
  const effectiveSubjects = useMemo(
    () => (subjectsProp && subjectsProp.length > 0 ? subjectsProp : fallbackRoster?.subjects ?? []),
    [fallbackRoster?.subjects, subjectsProp]
  );

  const eligibleStudentsForStaff = useMemo(() => {
    if (isStudent) return [];
    return getEligibleStudentsForStaffComposer({
      actor: {
        kind: actor.kind,
        username: actor.username,
        assignments: viewerAssignments,
      },
      students: effectiveStudents,
      classes: effectiveClasses,
      sections: effectiveSections,
      subjects: effectiveSubjects,
      weeklySchedules: weeklySchedulesProp,
    });
  }, [
    actor.kind,
    actor.username,
    effectiveClasses,
    effectiveSections,
    effectiveStudents,
    effectiveSubjects,
    isStudent,
    viewerAssignments,
    weeklySchedulesProp,
  ]);

  const staffClassOptions = useMemo(
    () => getStaffStudentClassOptions(eligibleStudentsForStaff, effectiveClasses),
    [effectiveClasses, eligibleStudentsForStaff]
  );

  const staffSectionOptions = useMemo(
    () => getStaffStudentSectionOptions(eligibleStudentsForStaff, selectedStaffClassId),
    [eligibleStudentsForStaff, selectedStaffClassId]
  );

  const sectionScopedStudentsForStaff = useMemo(
    () =>
      getStudentsForSelectedClassAndSection({
        eligibleStudents: eligibleStudentsForStaff,
        classId: selectedStaffClassId,
        sectionId: selectedStaffSectionId,
        searchQuery: studentSearchQuery,
      }),
    [eligibleStudentsForStaff, selectedStaffClassId, selectedStaffSectionId, studentSearchQuery]
  );

  useEffect(() => {
    if (!selectedStaffClassId) {
      setSelectedStaffSectionId('');
      setSelectedRecipientStudent(null);
      return;
    }
    if (
      selectedStaffSectionId &&
      !staffSectionOptions.some((s) => String(s.sectionId) === selectedStaffSectionId)
    ) {
      setSelectedStaffSectionId('');
      setSelectedRecipientStudent(null);
    }
  }, [selectedStaffClassId, selectedStaffSectionId, staffSectionOptions]);

  const filteredInquiries = useMemo(() => {
    return inquiries.filter((inq) => {
      if (statusFilter !== 'all' && inq.status !== statusFilter) return false;
      return true;
    });
  }, [inquiries, statusFilter]);

  const handleFileUpload = async (e: ChangeEvent<HTMLInputElement>, isReply = false) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (isReply) {
      setReplyError(null);
      setReplyUploading(true);
    } else {
      setNewFormError(null);
      setUploadingFile(true);
    }

    try {
      const att = await uploadInquiryAttachment(file);
      if (isReply) setReplyAttachment(att);
      else setNewAttachment(att);
    } catch (err: any) {
      if (isReply) setReplyError(err?.message || 'تعذر رفع المرفق.');
      else setNewFormError(err?.message || 'تعذر رفع المرفق.');
    } finally {
      if (isReply) setReplyUploading(false);
      else setUploadingFile(false);
      if (e.target) e.target.value = '';
    }
  };

  const handleCreateInquiry = async (e: FormEvent) => {
    e.preventDefault();
    setNewFormError(null);

    let targetTeacher: EligibleInquiryTeacher | undefined = undefined;
    let targetSubjectId: number | null = null;
    if (recipientType === 'teacher') {
      targetTeacher = eligibleTeachers.find(
        (t) =>
          t.teacherUsername === selectedTeacherKey &&
          (!selectedSubjectId || Number(t.subjectId) === Number(selectedSubjectId))
      );
      targetSubjectId = targetTeacher ? targetTeacher.subjectId : selectedSubjectId;
    }

    const check = validateNewPrivateInquiryInput({
      recipientType,
      teacherUsername: recipientType === 'teacher' ? selectedTeacherKey : null,
      subjectId: targetSubjectId,
      title: newTitle,
      messageText: newText,
      attachment: newAttachment,
      eligibleTeachers,
    });
    if (!check.valid) {
      setNewFormError(check.error || 'يرجى إكمال بيانات الاستفسار.');
      return;
    }

    const authGuard = await requireFirebaseAuthForWrite('إرسال الاستفسار');
    if (!authGuard.ok) {
      setNewFormError(authGuard.message);
      return;
    }

    setSubmittingNew(true);
    try {
      const res = await createPrivateInquiry({
        actor,
        studentClassName: viewerClassName,
        studentSectionName: viewerSectionName,
        recipientType,
        teacherUsername: recipientType === 'teacher' ? selectedTeacherKey : null,
        subjectId: targetSubjectId,
        title: check.cleanTitle,
        text: check.cleanText,
        attachment: newAttachment,
      });
      setShowNewModal(false);
      setNewTitle('');
      setNewText('');
      setNewAttachment(null);
      await loadList();
      setSelectedInquiryId(res.inquiry.id);
    } catch (err: any) {
      const classified = classifyFirestoreError(err, 'private_inquiries');
      setNewFormError(err?.message || classified.userMessage);
    } finally {
      setSubmittingNew(false);
    }
  };

  const handleStaffAttachmentUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setStaffFormError(null);
    setStaffUploadingFile(true);
    try {
      const att = await uploadInquiryAttachment(file);
      setStaffMsgAttachment(att);
    } catch (err: any) {
      setStaffFormError(err?.message || 'تعذر رفع المرفق.');
    } finally {
      setStaffUploadingFile(false);
      if (e.target) e.target.value = '';
    }
  };

  const handleCreateStaffDirectMessage = async (e: FormEvent) => {
    e.preventDefault();
    setStaffFormError(null);

    const check = validateStaffDirectMessageInput({
      studentNationalId: selectedRecipientStudent?.studentNationalId,
      title: staffMsgTitle,
      messageText: staffMsgText,
      attachment: staffMsgAttachment,
    });
    if (!check.valid || !selectedRecipientStudent) {
      setStaffFormError(check.error || 'يرجى اختيار الطالب وإدخال تفاصيل الرسالة.');
      return;
    }

    const authGuard = await requireFirebaseAuthForWrite('إرسال الرسالة الخاصة للطالب');
    if (!authGuard.ok) {
      setStaffFormError(authGuard.message);
      return;
    }

    setSubmittingStaffMsg(true);
    try {
      const res = await createStaffPrivateInquiryToStudent({
        actor,
        studentId: selectedRecipientStudent.studentId,
        studentNationalId: selectedRecipientStudent.studentNationalId,
        studentFullName: selectedRecipientStudent.studentFullName,
        classId: selectedRecipientStudent.classId,
        className: selectedRecipientStudent.className,
        sectionId: selectedRecipientStudent.sectionId,
        sectionName: selectedRecipientStudent.sectionName,
        subjectId: selectedRecipientStudent.subjectId,
        subjectName: selectedRecipientStudent.subjectName,
        title: check.cleanTitle,
        text: check.cleanText,
        attachment: staffMsgAttachment,
      });
      setShowStaffComposeModal(false);
      setSelectedStaffClassId('');
      setSelectedStaffSectionId('');
      setSelectedRecipientStudent(null);
      setStudentSearchQuery('');
      setStaffMsgTitle('');
      setStaffMsgText('');
      setStaffMsgAttachment(null);
      await loadList();
      setSelectedInquiryId(res.inquiry.id);
    } catch (err: any) {
      const classified = classifyFirestoreError(err, 'private_inquiries');
      setStaffFormError(err?.message || classified.userMessage);
    } finally {
      setSubmittingStaffMsg(false);
    }
  };

  const handleSendReply = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedInquiryId || (!replyText.trim() && !replyAttachment)) return;
    setReplyError(null);
    const authGuard = await requireFirebaseAuthForWrite('إرسال الرد');
    if (!authGuard.ok) {
      setReplyError(authGuard.message);
      return;
    }
    setSubmittingReply(true);

    try {
      const res = await sendPrivateInquiryMessage(selectedInquiryId, {
        actor,
        text: replyText.trim(),
        attachment: replyAttachment,
      });
      setActiveThread(res.inquiry);
      setThreadMessages((prev) => [...prev, res.message]);
      setReplyText('');
      setReplyAttachment(null);
      await loadList();
    } catch (err: any) {
      const classified = classifyFirestoreError(err, 'private_inquiry_messages');
      setReplyError(err?.message || classified.userMessage);
    } finally {
      setSubmittingReply(false);
    }
  };

  const handleStatusChange = async (nextStatus: PrivateInquiryStatus) => {
    if (!selectedInquiryId) return;
    try {
      const updated = await updatePrivateInquiryStatus(selectedInquiryId, nextStatus, actor);
      setActiveThread(updated);
      await loadList();
    } catch (err: any) {
      setError(err?.message || 'تعذر تحديث حالة الاستفسار.');
    }
  };

  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-xs overflow-hidden flex flex-col h-[calc(100dvh-13rem)] lg:h-[min(650px,calc(100dvh-11rem))]">
      {/* Header Bar */}
      <div className="bg-[#0B1F3A] text-white px-4 py-3.5 flex items-center justify-between shrink-0">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-lg bg-[#C59B27] text-[#0B1F3A] flex items-center justify-center font-bold">
            <MessageSquare className="w-5 h-5" />
          </div>
          <div>
            <h2 className="font-display text-base font-extrabold">الاستفسارات والرسائل الخاصة</h2>
            <p className="text-xs text-slate-300">
              {isStudent
                ? 'مراسلة إدارة المدرسة أو مدرسي صفك وشعبتك بشكل سري ومباشر'
                : isTeacher
                  ? 'رسائل واستفسارات الطلبة الخاصة بموادك وشعبك المسندة'
                  : 'إدارة رسائل واستفسارات الطلبة والمراسلة الخاصة حسب الصف والشعبة'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void loadList()}
            className="min-h-[38px] px-3 py-1.5 bg-white/10 hover:bg-white/20 text-white rounded-lg text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">تحديث</span>
          </button>
          {!readOnly && (isStudent ? (
            <button
              type="button"
              onClick={() => setShowNewModal(true)}
              className="min-h-[38px] px-3.5 py-1.5 bg-[#C59B27] hover:bg-[#b08821] text-[#0B1F3A] rounded-lg text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer shadow-sm transition-colors whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              <span>استفسار جديد</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                setStaffFormError(null);
                setSelectedStaffClassId('');
                setSelectedStaffSectionId('');
                setSelectedRecipientStudent(null);
                setStudentSearchQuery('');
                setShowStaffComposeModal(true);
              }}
              className="min-h-[38px] px-3.5 py-1.5 bg-[#C59B27] hover:bg-[#b08821] text-[#0B1F3A] rounded-lg text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer shadow-sm transition-colors whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              <span>رسالة خاصة لطالب</span>
            </button>
          ))}
        </div>
      </div>

      {/* Main Workspace Split */}
      <div className="flex-1 min-h-0 flex flex-col lg:flex-row">
        {/* Left / Sidebar Inbox list */}
        <div
          className={`w-full lg:w-[320px] xl:w-[360px] border-l border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 flex flex-col shrink-0 ${
            selectedInquiryId ? 'hidden lg:flex' : 'flex'
          }`}
        >
          {/* Status Filter Bar */}
          <div className="p-3 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between gap-2 shrink-0">
            <span className="text-xs font-bold text-slate-700 dark:text-slate-200 tabular-nums">
              المحادثات ({filteredInquiries.length})
            </span>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as any)}
              className="px-2.5 py-1 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 font-bold focus:outline-2 focus:outline-[#1E4E8C]/20"
            >
              <option value="all">جميع الحالات</option>
              <option value="new">جديد</option>
              <option value="in_progress">قيد المتابعة</option>
              <option value="answered">تم الرد</option>
            </select>
          </div>

          {/* List */}
          <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
            {error && (
              <div className="m-3 p-2.5 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs font-bold text-rose-700 dark:text-rose-300">
                {error}
              </div>
            )}
            {loading ? (
              <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">جاري تحميل الاستفسارات...</div>
            ) : filteredInquiries.length === 0 ? (
              <div className="p-8 text-center space-y-2">
                <p className="text-xs font-bold text-slate-600 dark:text-slate-300">لا توجد استفسارات مطابقة</p>
                <p className="text-[11px] text-slate-400">
                  {isStudent ? 'انقر على زر "استفسار جديد" لبدء محادثة خاصة.' : 'صندوق الوارد نظيف تماماً حالياً.'}
                </p>
              </div>
            ) : (
              filteredInquiries.map((inq) => {
                const isSelected = selectedInquiryId === inq.id;
                const hasUnread = isStudent
                  ? Boolean(inq.unreadByStudent || inq.unreadForStudent)
                  : Boolean(inq.unreadByRecipient || inq.unreadForRecipient);
                const statusColor =
                  inq.status === 'new'
                    ? 'bg-rose-50 text-rose-800 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-800'
                    : inq.status === 'in_progress'
                      ? 'bg-amber-50 text-amber-900 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800'
                      : 'bg-emerald-50 text-emerald-900 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800';
                const studentDisplay = inq.studentFullName || inq.studentName || 'طالب';
                const teacherDisplay = inq.teacherFullName || inq.teacherName || 'مدرس المادة';

                return (
                  <button
                    key={inq.id}
                    type="button"
                    onClick={() => setSelectedInquiryId(inq.id)}
                    className={`w-full text-right p-3.5 transition-colors cursor-pointer flex flex-col gap-1.5 ${
                      isSelected
                        ? 'bg-[#0B1F3A]/8 dark:bg-slate-800 ring-1 ring-inset ring-[#1E4E8C]/35'
                        : 'hover:bg-white dark:hover:bg-slate-800/70 bg-white/40 dark:bg-transparent'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-extrabold text-[#0B1F3A] dark:text-white truncate">{inq.title}</span>
                      <span className={`px-2 py-0.5 rounded-md text-[10px] font-bold border shrink-0 ${statusColor}`}>
                        {PRIVATE_INQUIRY_STATUS_LABELS[inq.status]}
                      </span>
                    </div>

                    <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                      <span className="truncate font-semibold">
                        {isStudent
                          ? inq.recipientType === 'administration'
                            ? 'إدارة المدرسة'
                            : `أ. ${teacherDisplay}${inq.subjectName ? ` (${inq.subjectName})` : ''}`
                          : `${studentDisplay} (${inq.className}${inq.sectionName ? ` - ${inq.sectionName}` : ''})`}
                      </span>
                      {hasUnread && (
                        <span className="px-1.5 py-0.5 rounded-md bg-rose-100 dark:bg-rose-900/50 text-rose-800 dark:text-rose-200 text-[10px] font-bold shrink-0">
                          جديد
                        </span>
                      )}
                    </div>

                    <p className="text-[11px] text-slate-400 truncate">{inq.lastMessagePreview || 'لا توجد رسائل بعد'}</p>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Right / Thread View */}
        <div
          className={`flex-1 min-h-0 flex flex-col bg-white dark:bg-slate-900 ${
            !selectedInquiryId ? 'hidden lg:flex' : 'flex'
          }`}
        >
          {selectedInquiryId ? (
            <div className="flex-1 min-h-0 flex flex-col">
              {/* Thread Top Bar */}
              <div className="p-3 sm:p-4 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-wrap items-center justify-between gap-3 shrink-0">
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => setSelectedInquiryId(null)}
                    className="lg:hidden min-h-[36px] px-2.5 py-1 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 rounded-lg text-xs font-bold"
                  >
                    ← القائمة
                  </button>
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="font-display text-sm sm:text-base font-extrabold text-[#0B1F3A] dark:text-white">
                        {activeThread?.title}
                      </h3>
                      {activeThread && (
                        <span
                          className={`px-2 py-0.5 rounded-md text-[10px] font-bold border ${
                            activeThread.status === 'new'
                              ? 'bg-rose-50 text-rose-800 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-800'
                              : activeThread.status === 'in_progress'
                                ? 'bg-amber-50 text-amber-900 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800'
                                : 'bg-emerald-50 text-emerald-900 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800'
                          }`}
                        >
                          {PRIVATE_INQUIRY_STATUS_LABELS[activeThread.status]}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {isStudent
                        ? activeThread?.recipientType === 'administration'
                          ? 'المستلم: إدارة المدرسة'
                          : `المستلم: أ. ${activeThread?.teacherFullName || activeThread?.teacherName || ''} — ${activeThread?.subjectName || ''}`
                        : `الطالب: ${activeThread?.studentFullName || activeThread?.studentName || ''} (${activeThread?.className || ''} — شعبة ${activeThread?.sectionName || ''})`}
                    </p>
                  </div>
                </div>

                {/* Staff Status Selector */}
                {!isStudent && !readOnly && activeThread && (
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold text-slate-600">تغيير الحالة:</span>
                    <select
                      value={activeThread.status}
                      onChange={(e) => void handleStatusChange(e.target.value as PrivateInquiryStatus)}
                      className="px-3 py-1.5 text-xs rounded-lg border border-slate-300 bg-white font-bold text-[#0B1F3A] focus:outline-2 focus:outline-[#1E4E8C]/20"
                    >
                      <option value="new">جديد</option>
                      <option value="in_progress">قيد المتابعة</option>
                      <option value="answered">تم الرد</option>
                    </select>
                  </div>
                )}
              </div>

              {/* Message Stream */}
              <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-3.5 bg-slate-50/50">
                {loadingThread ? (
                  <div className="p-12 text-center text-xs text-slate-500">جاري تحميل المحادثة...</div>
                ) : threadMessages.length === 0 ? (
                  <div className="p-12 text-center text-xs text-slate-400">لا توجد رسائل في هذه المحادثة.</div>
                ) : (
                  threadMessages.map((msg) => {
                    const isOutgoing = isStudent
                      ? msg.senderRole === 'student'
                      : msg.senderRole !== 'student';
                    return (
                      <div
                        key={msg.id}
                        className={`flex flex-col max-w-[85%] sm:max-w-[75%] ${
                          isOutgoing ? 'mr-auto items-end' : 'ml-auto items-start'
                        }`}
                      >
                        <div className="flex items-center gap-1.5 px-1 mb-1 text-[11px] text-slate-500">
                          <span className="font-bold">{msg.senderName}</span>
                          <span>·</span>
                          <span dir="ltr" className="tabular-nums">
                            {new Date(msg.createdAt).toLocaleTimeString('ar-IQ', {
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </span>
                        </div>

                        <div
                          className={`p-3.5 rounded-2xl text-xs sm:text-sm shadow-xs space-y-2 ${
                            isOutgoing
                              ? 'bg-[#0B1F3A] text-white rounded-tl-none'
                              : 'bg-white text-slate-900 border border-slate-200 rounded-tr-none'
                          }`}
                        >
                          {msg.text && <p className="whitespace-pre-wrap leading-relaxed">{msg.text}</p>}

                          {msg.attachment && (
                            <div className="mt-2 pt-2 border-t border-white/10">
                              {msg.attachment.kind === 'image' ? (
                                <a
                                  href={msg.attachment.url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="block rounded-lg overflow-hidden border border-white/20 max-h-56"
                                >
                                  <img
                                    src={msg.attachment.url}
                                    alt={msg.attachment.fileName}
                                    className="w-full h-full object-cover"
                                  />
                                </a>
                              ) : (
                                <a
                                  href={msg.attachment.url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className={`inline-flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-bold transition-colors ${
                                    isOutgoing ? 'bg-white/10 text-white hover:bg-white/20' : 'bg-slate-100 text-[#0B1F3A] hover:bg-slate-200'
                                  }`}
                                >
                                  <FileText className="w-4 h-4 text-[#C59B27]" />
                                  <span className="truncate">{msg.attachment.fileName}</span>
                                  <Download className="w-3.5 h-3.5 shrink-0 opacity-70" />
                                </a>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
                <div ref={messagesEndRef} />
              </div>

              {/* Composer */}
              {readOnly ? (
                <div className="p-3 border-t border-slate-200 bg-amber-50 text-amber-900 text-xs font-bold text-center shrink-0">
                  هذا العام الدراسي مؤرشف (للعرض فقط) — لا يمكن إرسال ردود أو رسائل جديدة.
                </div>
              ) : (
                <form
                  onSubmit={handleSendReply}
                  className="p-3 border-t border-slate-200 bg-white flex flex-col gap-2 shrink-0"
                >
                  {replyAttachment && (
                    <div className="flex items-center justify-between gap-2 px-3 py-1.5 bg-slate-100 rounded-lg text-xs">
                      <span className="truncate font-bold text-slate-700">مرفق: {replyAttachment.fileName}</span>
                      <button
                        type="button"
                        onClick={() => setReplyAttachment(null)}
                        className="text-slate-400 hover:text-rose-600 font-bold"
                      >
                        ✕
                      </button>
                    </div>
                  )}

                  {replyError && <p className="text-xs text-rose-600 font-bold px-1">{replyError}</p>}

                  <div className="flex items-center gap-2">
                    <input
                      type="file"
                      ref={replyFileInputRef}
                      onChange={(e) => void handleFileUpload(e, true)}
                      accept="image/*,.pdf,.doc,.docx,.xls,.xlsx,.txt"
                      className="hidden"
                    />
                    <button
                      type="button"
                      onClick={() => replyFileInputRef.current?.click()}
                      disabled={replyUploading}
                      title="إرفاق صورة أو مستند"
                      className="min-h-[40px] px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl inline-flex items-center justify-center cursor-pointer transition-colors shrink-0"
                    >
                      <Paperclip className="w-4 h-4" />
                    </button>

                    <input
                      type="text"
                      value={replyText}
                      onChange={(e) => setReplyText(e.target.value)}
                      placeholder="اكتب ردك هنا..."
                      className="flex-1 min-h-[40px] px-4 py-2 rounded-xl border border-slate-300 text-xs sm:text-sm focus:outline-2 focus:outline-[#1E4E8C]/20 bg-white"
                    />

                    <button
                      type="submit"
                      disabled={submittingReply || (!replyText.trim() && !replyAttachment)}
                      className="min-h-[40px] px-4 py-2 bg-[#0B1F3A] hover:bg-[#152e52] disabled:opacity-50 text-white rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer shadow-sm transition-colors shrink-0"
                    >
                      <span>إرسال</span>
                      <Send className="w-4 h-4 text-[#C59B27]" />
                    </button>
                  </div>
                </form>
              )}
            </div>
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center text-slate-400 space-y-2">
              <MessageSquare className="w-12 h-12 text-slate-300" />
              <p className="text-sm font-bold text-slate-700">لم يتم اختيار أي استفسار</p>
              <p className="text-xs text-slate-400">اختر محادثة من القائمة الجانبية لعرضها والتفاعل معها.</p>
            </div>
          )}
        </div>
      </div>

      {/* New Inquiry Modal (Student) */}
      {showNewModal && isStudent && (
        <div className="fixed top-0 inset-x-0 bottom-0 pb-[env(safe-area-inset-bottom,0px))] z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-lg bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[90vh]">
            <div className="bg-[#0B1F3A] text-white px-5 py-4 flex items-center justify-between">
              <h3 className="font-display text-base font-extrabold">بدء استفسار أو محادثة خاصة جديدة</h3>
              <button
                type="button"
                onClick={() => setShowNewModal(false)}
                className="text-slate-300 hover:text-white font-bold"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCreateInquiry} className="p-5 overflow-y-auto space-y-4">
              {newFormError && (
                <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs font-bold text-rose-700">
                  {newFormError}
                </div>
              )}

              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-[#0B1F3A]">جهة الاستفسار المستهدفة</label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setRecipientType('administration')}
                    className={`min-h-[42px] px-3 py-2 rounded-xl text-xs font-bold border text-center cursor-pointer transition-colors ${
                      recipientType === 'administration'
                        ? 'bg-[#0B1F3A] text-white border-[#0B1F3A]'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    إدارة المدرسة
                  </button>
                  <button
                    type="button"
                    onClick={() => setRecipientType('teacher')}
                    className={`min-h-[42px] px-3 py-2 rounded-xl text-xs font-bold border text-center cursor-pointer transition-colors ${
                      recipientType === 'teacher'
                        ? 'bg-[#0B1F3A] text-white border-[#0B1F3A]'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    أستاذ مادة محدد
                  </button>
                </div>
              </div>

              {recipientType === 'teacher' && (
                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-[#0B1F3A]">اختر أستاذ المادة</label>
                  {eligibleTeachers.length === 0 ? (
                    <p className="text-xs text-rose-600 bg-rose-50 p-2.5 rounded-lg">
                      لا توجد مواد أو أساتذة مسندين لصفك وشعبتك حالياً.
                    </p>
                  ) : (
                    <select
                      value={`${selectedTeacherKey}::${selectedSubjectId ?? ''}`}
                      onChange={(e) => {
                        const [username, subjRaw] = e.target.value.split('::');
                        setSelectedTeacherKey(username || '');
                        setSelectedSubjectId(subjRaw ? Number(subjRaw) : null);
                      }}
                      className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-300 text-xs font-bold bg-white focus:outline-2 focus:outline-[#1E4E8C]/20"
                    >
                      {eligibleTeachers.map((t) => (
                        <option
                          key={`${t.teacherUsername}::${t.subjectId}`}
                          value={`${t.teacherUsername}::${t.subjectId}`}
                        >
                          أ. {t.teacherFullName} — {t.subjectName}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              )}

              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-[#0B1F3A]">عنوان الاستفسار</label>
                <input
                  type="text"
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder="مثال: استفسار بخصوص درجة امتحان الشهر الأول في مادة الرياضيات"
                  className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-300 text-xs font-bold bg-white focus:outline-2 focus:outline-[#1E4E8C]/20"
                  required
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-[#0B1F3A]">نص الاستفسار</label>
                <textarea
                  value={newText}
                  onChange={(e) => setNewText(e.target.value)}
                  rows={4}
                  placeholder="اكتب تفاصيل استفسارك بوضوح..."
                  className="w-full p-3 rounded-xl border border-slate-300 text-xs bg-white focus:outline-2 focus:outline-[#1E4E8C]/20"
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-[#0B1F3A]">مرفق اختياري (صورة أو مستند PDF)</label>
                <input
                  type="file"
                  ref={fileInputRef}
                  onChange={(e) => void handleFileUpload(e, false)}
                  accept="image/*,.pdf,.doc,.docx"
                  className="hidden"
                />
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={uploadingFile}
                    className="min-h-[40px] px-3.5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Paperclip className="w-4 h-4 text-[#C59B27]" />
                    <span>{uploadingFile ? 'جاري الرفع...' : 'اختر ملفاً'}</span>
                  </button>
                  {newAttachment && (
                    <span className="text-xs font-bold text-emerald-700 truncate">
                      ✓ {newAttachment.fileName}
                    </span>
                  )}
                </div>
              </div>

              <div className="pt-3 border-t border-slate-100 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowNewModal(false)}
                  className="min-h-[40px] px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold cursor-pointer"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={submittingNew}
                  className="min-h-[40px] px-5 py-2 bg-[#0B1F3A] hover:bg-[#152e52] disabled:opacity-50 text-white rounded-xl text-xs font-bold cursor-pointer shadow-sm"
                >
                  {submittingNew ? 'جاري الإرسال...' : 'إرسال الاستفسار'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Staff-to-Student Private Message Modal (Step 1: Class -> Step 2: Section -> Step 3: Section Students Only) */}
      {showStaffComposeModal && !isStudent && (
        <div className="fixed top-0 inset-x-0 bottom-[calc(4rem+env(safe-area-inset-bottom,0px))] z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4">
          <div className="w-full max-w-2xl bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-700 overflow-hidden flex flex-col max-h-[92%]">
            <div className="bg-[#0B1F3A] text-white px-5 py-4 flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-[#C59B27]/20 text-[#C59B27] flex items-center justify-center">
                  <Users className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="font-display text-sm sm:text-base font-extrabold">
                    إرسال رسالة خاصة لطالب
                  </h3>
                  <p className="text-[11px] text-slate-300">
                    اختر الصف ثم الشعبة لتظهر أسماء طلبة الشعبة المختارة فقط
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowStaffComposeModal(false)}
                className="text-slate-300 hover:text-white font-bold cursor-pointer"
                aria-label="إغلاق نافذة إرسال رسالة خاصة"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form
              onSubmit={handleCreateStaffDirectMessage}
              className="p-4 sm:p-5 overflow-y-auto space-y-4 flex-1 min-h-0"
            >
              {staffFormError && (
                <div className="p-3 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 rounded-xl text-xs font-bold text-rose-700 dark:text-rose-300">
                  {staffFormError}
                </div>
              )}

              {/* Step 1: Select Class */}
              <div className="space-y-2">
                <label className="block text-xs font-bold text-[#0B1F3A] dark:text-slate-100">
                  1. اختر الصف الدراسي
                </label>
                {loadingRoster ? (
                  <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-700 text-center text-xs text-slate-500 dark:text-slate-400">
                    جاري تحميل الصفوف والشعب...
                  </div>
                ) : staffClassOptions.length === 0 ? (
                  <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-700 text-center text-xs text-slate-500 dark:text-slate-400">
                    {isTeacher
                      ? 'لا توجد صفوف مسندة لحسابك حالياً.'
                      : 'لا توجد صفوف أو طلبة متاحون حالياً.'}
                  </div>
                ) : (
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    {staffClassOptions.map((clsOpt) => {
                      const active = selectedStaffClassId === String(clsOpt.classId);
                      return (
                        <button
                          key={clsOpt.classId}
                          type="button"
                          onClick={() => {
                            setSelectedStaffClassId(String(clsOpt.classId));
                            setSelectedStaffSectionId('');
                            setSelectedRecipientStudent(null);
                            setStudentSearchQuery('');
                          }}
                          className={`min-h-[42px] px-3 py-2 rounded-xl border text-xs font-bold flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                            active
                              ? 'bg-[#0B1F3A] text-white border-[#0B1F3A] shadow-xs'
                              : 'bg-slate-50 dark:bg-slate-800 text-[#0B1F3A] dark:text-slate-100 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700'
                          }`}
                        >
                          <span className="truncate">{clsOpt.className}</span>
                          <span
                            className={`px-1.5 py-0.5 rounded-md text-[10px] font-bold tabular-nums shrink-0 ${
                              active
                                ? 'bg-white/15 text-[#F6E29D]'
                                : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700'
                            }`}
                          >
                            {clsOpt.studentCount}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Step 2: Select Section (Shown after Class selection) */}
              {selectedStaffClassId && (
                <div className="space-y-2">
                  <label className="block text-xs font-bold text-[#0B1F3A] dark:text-slate-100">
                    2. اختر الشعبة
                  </label>
                  {staffSectionOptions.length === 0 ? (
                    <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-700 text-center text-xs text-slate-500 dark:text-slate-400">
                      لا توجد شعب متاحة ضمن هذا الصف.
                    </div>
                  ) : (
                    <div className="flex flex-wrap gap-2">
                      {staffSectionOptions.map((secOpt) => {
                        const active = selectedStaffSectionId === String(secOpt.sectionId);
                        return (
                          <button
                            key={secOpt.sectionId}
                            type="button"
                            onClick={() => {
                              setSelectedStaffSectionId(String(secOpt.sectionId));
                              setSelectedRecipientStudent(null);
                              setStudentSearchQuery('');
                            }}
                            className={`min-h-[40px] px-4 py-2 rounded-xl border text-xs font-bold inline-flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap ${
                              active
                                ? 'bg-[#1E4E8C] text-white border-[#1E4E8C] shadow-xs'
                                : 'bg-white dark:bg-slate-800 text-[#0B1F3A] dark:text-slate-100 border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700'
                            }`}
                          >
                            <span>شعبة {secOpt.sectionName}</span>
                            <span
                              className={`px-1.5 py-0.5 rounded-md text-[10px] font-bold tabular-nums ${
                                active
                                  ? 'bg-white/20 text-white'
                                  : 'bg-slate-100 dark:bg-slate-900 text-slate-600 dark:text-slate-300'
                              }`}
                            >
                              {secOpt.studentCount} طالب
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {/* Step 3: Students of Chosen Section Only */}
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="text-xs font-bold text-[#0B1F3A] dark:text-slate-100">
                    3. أسماء طلبة الشعبة المختارة
                    {selectedStaffClassId && selectedStaffSectionId
                      ? ` (${sectionScopedStudentsForStaff.length})`
                      : ''}
                  </label>
                  {selectedRecipientStudent && (
                    <span className="px-2.5 py-1 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300 text-[11px] font-bold">
                      تم اختيار: {selectedRecipientStudent.studentFullName}
                    </span>
                  )}
                </div>

                {!selectedStaffClassId || !selectedStaffSectionId ? (
                  <div className="p-5 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/40 text-center text-xs font-semibold text-slate-500 dark:text-slate-400">
                    {!selectedStaffClassId
                      ? 'اختر الصف الدراسي أولاً ثم اختر الشعبة لعرض طلبة الشعبة.'
                      : 'اختر الشعبة لعرض أسماء طلبة هذه الشعبة فقط.'}
                  </div>
                ) : (
                  <>
                    <div className="relative">
                      <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="text"
                        value={studentSearchQuery}
                        onChange={(e) => setStudentSearchQuery(e.target.value)}
                        placeholder="ابحث داخل طلبة الشعبة المختارة بالاسم أو الهوية..."
                        className="w-full min-h-[40px] pr-9 pl-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-2 focus:outline-[#1E4E8C]/20"
                      />
                    </div>

                    <div className="max-h-56 overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/40 divide-y divide-slate-100 dark:divide-slate-800">
                      {sectionScopedStudentsForStaff.length === 0 ? (
                        <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
                          لا يوجد طلبة مطابقون للبحث في هذه الشعبة.
                        </div>
                      ) : (
                        sectionScopedStudentsForStaff.map((st) => {
                          const isSelected =
                            selectedRecipientStudent?.studentNationalId === st.studentNationalId;
                          return (
                            <button
                              key={st.studentNationalId}
                              type="button"
                              onClick={() => setSelectedRecipientStudent(st)}
                              className={`w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-right transition-colors cursor-pointer ${
                                isSelected
                                  ? 'bg-emerald-50 dark:bg-emerald-950/40 ring-1 ring-inset ring-emerald-500/50'
                                  : 'bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800'
                              }`}
                            >
                              <div className="min-w-0">
                                <p className="text-xs sm:text-sm font-extrabold text-[#0B1F3A] dark:text-white truncate">
                                  {st.studentFullName}
                                </p>
                                <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                                  <span dir="ltr" className="font-mono font-semibold text-slate-600 dark:text-slate-300 tabular-nums">
                                    {st.studentNationalId}
                                  </span>
                                  {st.subjectName && (
                                    <span className="px-1.5 py-0.5 rounded bg-blue-50 dark:bg-blue-950/40 text-blue-800 dark:text-blue-300 text-[10px] font-bold">
                                      {st.subjectName}
                                    </span>
                                  )}
                                  {st.linkedGoogleEmail && (
                                    <span className="text-[10px] text-emerald-700 dark:text-emerald-400 font-semibold" dir="ltr">
                                      {st.linkedGoogleEmail}
                                    </span>
                                  )}
                                </div>
                              </div>
                              {isSelected && (
                                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                              )}
                            </button>
                          );
                        })
                      )}
                    </div>
                  </>
                )}
              </div>

              {/* Message Title & Content */}
              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-[#0B1F3A] dark:text-slate-100">
                  4. عنوان الرسالة الخاصة
                </label>
                <input
                  type="text"
                  value={staffMsgTitle}
                  onChange={(e) => setStaffMsgTitle(e.target.value)}
                  placeholder="مثال: تنبيه بخصوص الواجب أو الدرجات أو الحضور"
                  className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-bold bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-2 focus:outline-[#1E4E8C]/20"
                  required
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-[#0B1F3A] dark:text-slate-100">
                  5. نص الرسالة
                </label>
                <textarea
                  value={staffMsgText}
                  onChange={(e) => setStaffMsgText(e.target.value)}
                  rows={3}
                  placeholder="اكتب مضمون الرسالة الخاصة للطالب..."
                  className="w-full p-3 rounded-xl border border-slate-300 dark:border-slate-700 text-xs bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-2 focus:outline-[#1E4E8C]/20"
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-[#0B1F3A] dark:text-slate-100">
                  مرفق اختياري (صورة أو مستند PDF)
                </label>
                <input
                  type="file"
                  ref={staffFileInputRef}
                  onChange={(e) => void handleStaffAttachmentUpload(e)}
                  accept="image/*,.pdf,.doc,.docx"
                  className="hidden"
                />
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => staffFileInputRef.current?.click()}
                    disabled={staffUploadingFile}
                    className="min-h-[38px] px-3.5 py-2 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Paperclip className="w-4 h-4 text-[#C59B27]" />
                    <span>{staffUploadingFile ? 'جاري الرفع...' : 'إرفاق ملف'}</span>
                  </button>
                  {staffMsgAttachment && (
                    <span className="text-xs font-bold text-emerald-700 dark:text-emerald-400 truncate">
                      ✓ {staffMsgAttachment.fileName}
                    </span>
                  )}
                </div>
              </div>

              <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowStaffComposeModal(false)}
                  className="min-h-[40px] px-4 py-2 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-xl text-xs font-bold cursor-pointer"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={submittingStaffMsg || !selectedRecipientStudent}
                  className="min-h-[40px] px-5 py-2 bg-[#0B1F3A] hover:bg-[#152e52] disabled:opacity-50 text-white rounded-xl text-xs font-bold cursor-pointer shadow-sm inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Send className="w-3.5 h-3.5 text-[#C59B27]" />
                  <span>{submittingStaffMsg ? 'جاري الإرسال...' : 'إرسال الرسالة الخاصة'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
