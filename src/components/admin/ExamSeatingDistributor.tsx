import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  CheckCircle2,
  Eye,
  EyeOff,
  Hash,
  Info,
  Plus,
  RefreshCw,
  Save,
  Search,
  Sparkles,
  Trash2,
  UserCheck,
  Users,
} from 'lucide-react';
import {
  assignExamSeatNumbersAuto,
  autoDistributeStudentsToHalls,
  buildHallSeatingStats,
  checkDuplicateExamSeatNumber,
  clearClassAssignments,
  cloneHallTemplate,
  computeHallCapacity,
  EXAM_SEATING_EXAM_KIND_LABELS,
  filterEligibleClassesForExamSeating,
  filterEligibleStudentsForExamSeating,
  placeOrMoveStudentToSeat,
  sortAssignmentsBySpatialOrder,
  validateAssignmentsForPlan,
} from '../../lib/examSeatingRules.ts';
import {
  commitPlanAndAssignments,
  setExamSeatingPlanPublishStatus,
} from '../../lib/examSeatingService.ts';
import { formatFirestoreUiError } from '../../lib/firebase.ts';
import type {
  AdminUser,
  ExamHallSeatSlot,
  ExamHallTemplate,
  ExamSeatAssignment,
  ExamSeatingDistributionStrategy,
  ExamSeatingExamKind,
  ExamSeatingPlan,
  SchoolClass,
  Section,
  Student,
} from '../../types/school.ts';
import { ExamHallMapView } from './ExamHallMapView.tsx';

interface ExamSeatingDistributorProps {
  currentAdmin: AdminUser;
  canManage: boolean;
  effectiveYearId: number;
  examKind: ExamSeatingExamKind;
  onChangeExamKind: (kind: ExamSeatingExamKind) => void;
  classes: SchoolClass[];
  sections: Section[];
  students: Student[];
  hallTemplates: ExamHallTemplate[];
  activePlan: ExamSeatingPlan;
  planAssignments: ExamSeatAssignment[];
}

export function ExamSeatingDistributor({
  currentAdmin,
  canManage,
  effectiveYearId,
  examKind,
  onChangeExamKind,
  classes,
  sections,
  students,
  hallTemplates,
  activePlan,
  planAssignments,
}: ExamSeatingDistributorProps) {
  const [selectedStudentId, setSelectedStudentId] = useState<number | null>(null);
  const [seatNumberEditDrafts, setSeatNumberEditDrafts] = useState<Record<number, string>>({});

  // Working draft state synchronized cleanly when switching plan/exam or receiving fresh non-dirty updates
  const [draftPlan, setDraftPlan] = useState<ExamSeatingPlan>(() => activePlan);
  const [draftAssignments, setDraftAssignments] = useState<ExamSeatAssignment[]>(() => planAssignments);
  const [hasDirtyDraft, setHasDirtyDraft] = useState(false);
  const [lastSyncedPlanId, setLastSyncedPlanId] = useState<string>(activePlan.id);
  const [syncedPlanSig, setSyncedPlanSig] = useState<string>(
    `${activePlan.id}:${activePlan.updatedAt}:${activePlan.participatingHallIds.join(',')}:${planAssignments.length}`
  );

  const incomingSig = `${activePlan.id}:${activePlan.updatedAt}:${activePlan.participatingHallIds.join(',')}:${planAssignments.length}`;
  if (activePlan.id !== lastSyncedPlanId) {
    setLastSyncedPlanId(activePlan.id);
    setSyncedPlanSig(incomingSig);
    setDraftPlan(activePlan);
    setDraftAssignments(planAssignments);
    setHasDirtyDraft(false);
    setSelectedStudentId(null);
    setSeatNumberEditDrafts({});
  } else if (!hasDirtyDraft && incomingSig !== syncedPlanSig) {
    setSyncedPlanSig(incomingSig);
    setDraftPlan(activePlan);
    setDraftAssignments(planAssignments);
  }

  const [strategy, setStrategy] = useState<ExamSeatingDistributionStrategy>('sequential_by_class');
  const [fillMode, setFillMode] = useState<'fill_vacant_only' | 'redistribute_all'>('fill_vacant_only');
  const [targetClassId, setTargetClassId] = useState<number | null>(null);
  const [targetHallIds, setTargetHallIds] = useState<string[]>([]);
  const [activeHallId, setActiveHallId] = useState<string>(
    activePlan.participatingHallIds[0] ?? hallTemplates[0]?.id ?? ''
  );
  const [studentFilterClassId, setStudentFilterClassId] = useState<string>('all');
  const [studentFilterSectionId, setStudentFilterSectionId] = useState<string>('all');
  const [studentListFilterMode, setStudentListFilterMode] = useState<'unseated' | 'all'>('unseated');
  const [studentSearch, setStudentSearch] = useState('');
  const [addHallTemplateId, setAddHallTemplateId] = useState<string>(hallTemplates[0]?.id ?? '');
  const [tableSearch, setTableSearch] = useState('');

  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const eligibleClasses = useMemo(
    () => filterEligibleClassesForExamSeating(classes, examKind),
    [classes, examKind]
  );

  const resolvedTargetClassId = useMemo(() => {
    if (eligibleClasses.length === 0) return null;
    if (targetClassId !== null && eligibleClasses.some((c) => c.id === targetClassId)) {
      return targetClassId;
    }
    return eligibleClasses[0].id;
  }, [eligibleClasses, targetClassId]);

  const selectedTargetClass = useMemo(
    () => eligibleClasses.find((c) => c.id === resolvedTargetClassId) ?? null,
    [eligibleClasses, resolvedTargetClassId]
  );

  const eligibleStudents = useMemo(
    () => filterEligibleStudentsForExamSeating(students, classes, examKind, effectiveYearId),
    [classes, effectiveYearId, examKind, students]
  );

  const assignmentByStudentId = useMemo(() => {
    const m = new Map<number, ExamSeatAssignment>();
    for (const a of draftAssignments) m.set(a.studentId, a);
    return m;
  }, [draftAssignments]);

  const unseatedStudents = useMemo(
    () => eligibleStudents.filter((s) => !assignmentByStudentId.has(s.id)),
    [assignmentByStudentId, eligibleStudents]
  );

  const participatingHalls = useMemo(
    () =>
      draftPlan.participatingHallIds
        .map((id) => draftPlan.hallSnapshots[id])
        .filter((h): h is ExamHallTemplate => Boolean(h)),
    [draftPlan]
  );

  const totalCapacity = useMemo(
    () => participatingHalls.reduce((acc, h) => acc + computeHallCapacity(h).seatsCount, 0),
    [participatingHalls]
  );

  const validationIssues = useMemo(
    () => validateAssignmentsForPlan(draftPlan, draftAssignments),
    [draftAssignments, draftPlan]
  );

  const resolvedActiveHallId =
    participatingHalls.some((h) => h.id === activeHallId)
      ? activeHallId
      : participatingHalls[0]?.id ?? '';
  const activeHall = resolvedActiveHallId
    ? draftPlan.hallSnapshots[resolvedActiveHallId] ?? null
    : null;

  const activeHallAssignments = useMemo(
    () => draftAssignments.filter((a) => a.hallId === resolvedActiveHallId),
    [draftAssignments, resolvedActiveHallId]
  );

  const activeHallStats = useMemo(
    () => (activeHall ? buildHallSeatingStats(activeHall, activeHallAssignments) : null),
    [activeHall, activeHallAssignments]
  );

  const filteredSectionsForPicker = useMemo(() => {
    const eligibleClassIds = new Set(eligibleClasses.map((c) => c.id));
    return sections.filter(
      (s) =>
        s.isActive !== false &&
        eligibleClassIds.has(s.classId) &&
        (studentFilterClassId === 'all' || s.classId === Number(studentFilterClassId))
    );
  }, [eligibleClasses, sections, studentFilterClassId]);

  const filteredRosterStudents = useMemo(() => {
    const q = studentSearch.trim().toLowerCase();
    return eligibleStudents
      .filter((s) => {
        if (studentListFilterMode === 'unseated' && assignmentByStudentId.has(s.id)) return false;
        if (studentFilterClassId !== 'all' && s.classId !== Number(studentFilterClassId)) return false;
        if (studentFilterSectionId !== 'all' && s.sectionId !== Number(studentFilterSectionId)) return false;
        if (q) {
          return (
            s.fullName.toLowerCase().includes(q) ||
            s.inquiryCode.toLowerCase().includes(q)
          );
        }
        return true;
      })
      .sort((a, b) => a.fullName.localeCompare(b.fullName, 'ar'));
  }, [
    assignmentByStudentId,
    eligibleStudents,
    studentFilterClassId,
    studentFilterSectionId,
    studentListFilterMode,
    studentSearch,
  ]);

  const sortedDraftAssignments = useMemo(() => {
    const ordered = sortAssignmentsBySpatialOrder(
      draftAssignments,
      draftPlan.participatingHallIds,
      draftPlan.hallSnapshots
    );
    const q = tableSearch.trim().toLowerCase();
    if (!q) return ordered;
    return ordered.filter(
      (a) =>
        a.studentFullName.toLowerCase().includes(q) ||
        a.hallName.toLowerCase().includes(q) ||
        a.className.toLowerCase().includes(q) ||
        a.examSeatNumber.toLowerCase().includes(q)
    );
  }, [draftAssignments, draftPlan.hallSnapshots, draftPlan.participatingHallIds, tableSearch]);

  const handleAddHallToPlan = () => {
    setError(null);
    setMessage(null);
    const tpl =
      hallTemplates.find((h) => h.id === addHallTemplateId) ??
      hallTemplates.find((h) => !draftPlan.participatingHallIds.includes(h.id));
    if (!tpl) {
      setError('جميع القاعات المصممة مضافة بالفعل إلى هذا الامتحان، أو قم بتصميم قاعة جديدة أولاً.');
      return;
    }
    if (draftPlan.participatingHallIds.includes(tpl.id)) {
      setError(`القاعة (${tpl.name}) مشاركة بالفعل في هذا الامتحان.`);
      return;
    }
    setDraftPlan((prev) => ({
      ...prev,
      participatingHallIds: [...prev.participatingHallIds, tpl.id],
      hallSnapshots: {
        ...prev.hallSnapshots,
        [tpl.id]: cloneHallTemplate(tpl),
      },
    }));
    setHasDirtyDraft(true);
    setActiveHallId(tpl.id);
    setMessage(`تمت إضافة (${tpl.name}) إلى خطة توزيع ${EXAM_SEATING_EXAM_KIND_LABELS[examKind]}.`);
  };

  const handleSyncHallFromTemplate = (hallId: string) => {
    const tpl = hallTemplates.find((h) => h.id === hallId);
    if (!tpl) return;
    setDraftPlan((prev) => ({
      ...prev,
      hallSnapshots: {
        ...prev.hallSnapshots,
        [hallId]: cloneHallTemplate(tpl),
      },
    }));
    setHasDirtyDraft(true);
    setMessage(`تم تحديث مخطط (${tpl.name}) من مصمم القاعات داخل هذه الخطة.`);
  };

  const handleRemoveHallFromPlan = (hallId: string) => {
    setDraftPlan((prev) => {
      const nextSnapshots = { ...prev.hallSnapshots };
      delete nextSnapshots[hallId];
      return {
        ...prev,
        participatingHallIds: prev.participatingHallIds.filter((id) => id !== hallId),
        hallSnapshots: nextSnapshots,
      };
    });
    setDraftAssignments((prev) => prev.filter((a) => a.hallId !== hallId));
    setHasDirtyDraft(true);
    setMessage('تم استبعاد القاعة وإزالة توزيع طلبتها من المسودة.');
  };

  const handleSelectTargetClass = (classId: number) => {
    setTargetClassId(classId);
    setStudentFilterClassId(String(classId));
    setStudentFilterSectionId('all');
    setError(null);
    setMessage(null);
  };

  const handleToggleTargetHall = (hallId: string) => {
    setTargetHallIds((prev) =>
      prev.includes(hallId) ? prev.filter((id) => id !== hallId) : [...prev, hallId]
    );
  };

  const handleAutoDistribute = () => {
    setError(null);
    setMessage(null);
    if (participatingHalls.length === 0) {
      setError('يرجى إضافة قاعة واحدة على الأقل إلى خطة هذا الامتحان قبل التوزيع.');
      return;
    }
    if (resolvedTargetClassId === null || !selectedTargetClass) {
      setError('يرجى اختيار الصف المطلوب توزيعه أولاً.');
      return;
    }
    const classStudents = eligibleStudents.filter((s) => s.classId === resolvedTargetClassId);
    if (classStudents.length === 0) {
      setError(`لا يوجد طلبة مسجلون في (${selectedTargetClass.name}) حالياً.`);
      return;
    }
    const scopedHalls = targetHallIds.filter((id) =>
      draftPlan.participatingHallIds.includes(id)
    );
    const result = autoDistributeStudentsToHalls({
      plan: draftPlan,
      students,
      classes,
      existingAssignments: draftAssignments,
      strategy,
      fillMode,
      targetClassId: resolvedTargetClassId,
      targetHallIds: scopedHalls.length > 0 ? scopedHalls : null,
      autoAssignSeatNumbers: true,
      actorUsername: currentAdmin.username,
    });
    setDraftAssignments(result.assignments);
    setHasDirtyDraft(true);
    setSeatNumberEditDrafts({});
    if (scopedHalls.length > 0) {
      setActiveHallId(scopedHalls[0]);
    }
    const classSeatedCount = result.assignments.filter(
      (a) => a.classId === resolvedTargetClassId
    ).length;
    if (result.unplacedStudents.length > 0) {
      setMessage(
        `تم توزيع ${classSeatedCount} من طلبة (${selectedTargetClass.name}) مع الحفاظ على مقاعد باقي الصفوف، وبقي ${result.unplacedStudents.length} طالباً غير موزع لامتلاء السعة المتاحة.`
      );
    } else {
      setMessage(
        `تم توزيع جميع طلبة (${selectedTargetClass.name}) (${classSeatedCount} طالباً) بشكل منفصل على نفس خرائط القاعات الموحدة وتوليد أرقام جلوسهم بنجاح.`
      );
    }
  };

  const handleClearTargetClass = () => {
    if (resolvedTargetClassId === null || !selectedTargetClass) return;
    setError(null);
    setMessage(null);
    const next = clearClassAssignments(draftAssignments, resolvedTargetClassId);
    setDraftAssignments(next);
    setHasDirtyDraft(true);
    setSeatNumberEditDrafts({});
    setMessage(
      `تم تفريغ مقاعد (${selectedTargetClass.name}) فقط مع بقاء توزيع جميع الصفوف الأخرى كما هو.`
    );
  };

  const handleAutoGenerateSeatNumbers = (preserveManual: boolean) => {
    setError(null);
    setMessage(null);
    if (draftAssignments.length === 0) {
      setError('قم بتوزيع الطلبة في القاعات أولاً ثم ولّد أرقام الجلوس.');
      return;
    }
    const updated = assignExamSeatNumbersAuto({
      assignments: draftAssignments,
      hallOrderIds: draftPlan.participatingHallIds,
      hallSnapshots: draftPlan.hallSnapshots,
      config: draftPlan.seatNumberConfig,
      preserveManual,
      actorUsername: currentAdmin.username,
    });
    setDraftAssignments(updated);
    setHasDirtyDraft(true);
    setSeatNumberEditDrafts({});
    setMessage(
      preserveManual
        ? 'تم تحديث أرقام الجلوس التسلسلية مع الحفاظ على الأرقام المعدلة يدوياً.'
        : 'تمت إعادة ترقيم أرقام الجلوس لجميع الطلبة وفق التسلسل المحدد.'
    );
  };

  const handleSeatClick = (slot: ExamHallSeatSlot, occupant?: ExamSeatAssignment) => {
    setError(null);
    setMessage(null);
    if (!canManage) return;

    if (selectedStudentId === null) {
      if (occupant) {
        setSelectedStudentId(occupant.studentId);
        setMessage(
          `تم تحديد الطالب (${occupant.studentFullName}) — اضغط الآن على أي موضع في أي سرة لنقله أو التبديل معه.`
        );
      } else {
        setError('اختر طالباً من القائمة أولاً ثم اضغط على خانة شاغرة داخل السرة لتسكينه.');
      }
      return;
    }

    const st = eligibleStudents.find((s) => s.id === selectedStudentId);
    if (!st) {
      setSelectedStudentId(null);
      return;
    }

    const res = placeOrMoveStudentToSeat({
      plan: draftPlan,
      assignments: draftAssignments,
      student: st,
      targetSlot: slot,
      classes,
      swapIfOccupied: true,
      actorUsername: currentAdmin.username,
    });
    if (!res.ok) {
      setError(res.error || 'تعذر تنفيذ حركة التوزيع.');
      return;
    }
    setDraftAssignments(res.assignments);
    setHasDirtyDraft(true);
    setSelectedStudentId(null);
    setMessage(
      occupant
        ? `تم نقل/تبديل (${st.fullName}) إلى ${slot.hallName} — ${slot.sectorName} — ${slot.columnName}.`
        : `تم توزيع (${st.fullName}) في ${slot.hallName} — ${slot.sectorName} — ${slot.columnName}.`
    );
  };

  const handleUnassignSeat = (assignment: ExamSeatAssignment) => {
    if (!canManage) return;
    setDraftAssignments((prev) => prev.filter((a) => a.studentId !== assignment.studentId));
    setHasDirtyDraft(true);
    setMessage(`تم إزالة (${assignment.studentFullName}) من التوزيع الحالي.`);
  };

  const handleCommitManualSeatNumber = (studentId: number, rawValue: string) => {
    const clean = rawValue.trim();
    if (!clean) {
      setError('لا يمكن ترك رقم الجلوس الامتحاني فارغاً.');
      return;
    }
    const dup = checkDuplicateExamSeatNumber(draftAssignments, studentId, clean);
    if (dup.duplicate) {
      setError(
        `رقم الجلوس (${clean}) مستخدم بالفعل للطالب (${dup.conflictStudentName}). يرجى اختيار رقم غير مكرر.`
      );
      return;
    }
    setError(null);
    setDraftAssignments((prev) =>
      prev.map((a) =>
        a.studentId === studentId
          ? {
              ...a,
              examSeatNumber: clean,
              isManualSeatNumber: true,
              updatedBy: currentAdmin.username,
              updatedAt: new Date().toISOString(),
            }
          : a
      )
    );
    setHasDirtyDraft(true);
    setSeatNumberEditDrafts((prev) => {
      const next = { ...prev };
      delete next[studentId];
      return next;
    });
  };

  const handleSaveAll = async () => {
    setError(null);
    setMessage(null);
    if (validationIssues.some((i) => i.code === 'duplicate_exam_seat_number' || i.code === 'duplicate_seat_slot')) {
      setError('يرجى معالجة تعارضات التوزيع أو أرقام الجلوس المكررة قبل الحفظ.');
      return;
    }
    setSaving(true);
    try {
      const res = await commitPlanAndAssignments({
        plan: draftPlan,
        nextAssignments: draftAssignments,
        previousAssignments: planAssignments,
        actor: currentAdmin,
      });
      setDraftPlan(res.plan);
      setDraftAssignments(res.assignments);
      setSyncedPlanSig(`${res.plan.id}:${res.plan.updatedAt}:${res.plan.participatingHallIds.join(',')}:${res.assignments.length}`);
      setHasDirtyDraft(false);
      setMessage(`تم حفظ خطة الجلوس وتثبيت توزيع ${res.assignments.length} طالباً في قاعدة البيانات بنجاح.`);
    } catch (err: any) {
      setError(formatFirestoreUiError(err, 'تعذر حفظ خطة الجلوس.'));
    } finally {
      setSaving(false);
    }
  };

  const handleTogglePublish = async (nextPublish: boolean) => {
    setError(null);
    setMessage(null);
    if (nextPublish && validationIssues.length > 0) {
      setError(`لا يمكن النشر قبل معالجة التنبيه: ${validationIssues[0].message}`);
      return;
    }
    setSaving(true);
    try {
      const res = await setExamSeatingPlanPublishStatus({
        plan: draftPlan,
        assignments: draftAssignments,
        nextStatus: nextPublish ? 'published' : 'draft',
        actor: currentAdmin,
      });
      setDraftPlan(res.plan);
      setDraftAssignments(res.assignments);
      setSyncedPlanSig(`${res.plan.id}:${res.plan.updatedAt}:${res.plan.participatingHallIds.join(',')}:${res.assignments.length}`);
      setHasDirtyDraft(false);
      setMessage(
        nextPublish
          ? 'تم نشر أماكن الجلوس للطلبة بنجاح (يظهر للطلبة فقط ولا يظهر لولي الأمر).'
          : 'تم إيقاف نشر أماكن الجلوس مؤقتاً وإرجاعها لحالة المسودة.'
      );
    } catch (err: any) {
      setError(formatFirestoreUiError(err, 'تعذر تغيير حالة النشر.'));
    } finally {
      setSaving(false);
    }
  };

  const selectedStudentObj =
    selectedStudentId !== null
      ? eligibleStudents.find((s) => s.id === selectedStudentId) ?? null
      : null;

  return (
    <div className="space-y-4">
      {/* Scope & Exam Selector Banner */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 space-y-3 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex flex-wrap p-1 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 gap-1">
            {(['midyear', 'final'] as ExamSeatingExamKind[]).map((kind) => {
              const active = examKind === kind;
              return (
                <button
                  key={kind}
                  type="button"
                  onClick={() => onChangeExamKind(kind)}
                  className={`min-h-[38px] px-3.5 py-1.5 rounded-lg text-xs font-extrabold cursor-pointer transition-colors ${
                    active
                      ? 'bg-[#0B1F3A] text-white shadow-xs'
                      : 'text-[#0B1F3A] dark:text-slate-200 hover:bg-white dark:hover:bg-slate-700'
                  }`}
                >
                  {EXAM_SEATING_EXAM_KIND_LABELS[kind]}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`px-3 py-1.5 rounded-lg text-xs font-extrabold border ${
                draftPlan.status === 'published'
                  ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                  : 'bg-amber-50 border-amber-300 text-amber-950'
              }`}
            >
              {draftPlan.status === 'published' ? 'منشور للطلبة' : 'مسودة قيد الإعداد'}
            </span>

            {canManage && (
              <>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleSaveAll()}
                  className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white text-xs font-extrabold cursor-pointer disabled:opacity-60 whitespace-nowrap"
                >
                  <Save className="w-3.5 h-3.5 text-[#C59B27]" />
                  <span>{saving ? 'جاري الحفظ...' : 'حفظ التوزيع'}</span>
                </button>

                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleTogglePublish(draftPlan.status !== 'published')}
                  className={`min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-extrabold cursor-pointer disabled:opacity-60 whitespace-nowrap ${
                    draftPlan.status === 'published'
                      ? 'bg-slate-200 hover:bg-slate-300 text-[#0B1F3A]'
                      : 'bg-[#C59B27] hover:bg-[#b58c1f] text-[#0B1F3A]'
                  }`}
                >
                  {draftPlan.status === 'published' ? (
                    <>
                      <EyeOff className="w-3.5 h-3.5" />
                      <span>إيقاف النشر</span>
                    </>
                  ) : (
                    <>
                      <Eye className="w-3.5 h-3.5" />
                      <span>نشر أماكن الجلوس للطلبة</span>
                    </>
                  )}
                </button>
              </>
            )}
          </div>
        </div>

        {/* Scope Info + KPIs */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 pt-2 border-t border-slate-100 dark:border-slate-800 text-xs">
          <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700">
            <span className="text-slate-500 dark:text-slate-400 block text-[11px]">الصفوف المشمولة</span>
            <strong className="text-[#0B1F3A] dark:text-white font-extrabold mt-0.5 block">
              {eligibleClasses.map((c) => c.name).join('، ') || 'لا توجد صفوف'}
            </strong>
          </div>
          <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700">
            <span className="text-slate-500 dark:text-slate-400 block text-[11px]">إجمالي الطلبة</span>
            <strong className="text-[#0B1F3A] dark:text-white text-base font-extrabold tabular-nums">
              {eligibleStudents.length}
            </strong>
          </div>
          <div className="p-2.5 rounded-xl bg-sky-50 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-900">
            <span className="text-sky-800 dark:text-sky-300 block text-[11px]">الموزعون</span>
            <strong className="text-[#1E4E8C] dark:text-sky-200 text-base font-extrabold tabular-nums">
              {draftAssignments.length}
            </strong>
          </div>
          <div className="p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900">
            <span className="text-amber-800 dark:text-amber-300 block text-[11px]">غير موزعين</span>
            <strong className="text-amber-950 dark:text-amber-200 text-base font-extrabold tabular-nums">
              {unseatedStudents.length}
            </strong>
          </div>
          <div className="p-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900">
            <span className="text-emerald-800 dark:text-emerald-300 block text-[11px]">سعة القاعات / الشاغر</span>
            <strong className="text-emerald-950 dark:text-emerald-200 text-base font-extrabold tabular-nums">
              {totalCapacity} / {Math.max(0, totalCapacity - draftAssignments.length)}
            </strong>
          </div>
        </div>
      </section>

      {message && (
        <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs sm:text-sm font-bold flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{message}</span>
        </div>
      )}
      {error && (
        <div role="alert" className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs sm:text-sm font-bold whitespace-pre-line">
          {error}
        </div>
      )}
      {validationIssues.length > 0 && (
        <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-300 text-amber-950 text-xs space-y-1">
          <p className="font-extrabold flex items-center gap-1.5">
            <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
            <span>تنبيهات التحقق من التوزيع ({validationIssues.length}):</span>
          </p>
          {validationIssues.slice(0, 4).map((iss, idx) => (
            <p key={idx} className="pr-5 font-semibold">
              • {iss.message}
            </p>
          ))}
        </div>
      )}

      {/* Participating Halls & Auto-Distribution + Seat Numbers Controls */}
      {canManage && (
        <section className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          {/* Participating Halls Manager */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-3 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-display text-sm font-extrabold text-[#0B1F3A] dark:text-white">
                القاعات المشاركة في هذا الامتحان ({participatingHalls.length})
              </h3>
              <div className="flex items-center gap-1.5">
                <select
                  aria-label="اختيار قاعة لإضافتها للامتحان"
                  value={addHallTemplateId}
                  onChange={(e) => setAddHallTemplateId(e.target.value)}
                  className="min-h-[36px] px-2.5 py-1 text-xs font-bold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                >
                  {hallTemplates.length === 0 && <option value="">لا توجد قاعات مصممة</option>}
                  {hallTemplates.map((h) => (
                    <option key={h.id} value={h.id}>
                      {h.name} (السعة: {computeHallCapacity(h).seatsCount} طالب)
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={handleAddHallToPlan}
                  disabled={hallTemplates.length === 0}
                  className="min-h-[36px] inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#0B1F3A] text-white text-xs font-bold cursor-pointer disabled:opacity-50 whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5 text-[#C59B27]" />
                  <span>إضافة قاعة</span>
                </button>
              </div>
            </div>

            {participatingHalls.length === 0 ? (
              <p className="text-xs text-slate-500 p-3 rounded-xl bg-slate-50 dark:bg-slate-800">
                لم يتم ربط أي قاعة بهذا الامتحان بعد. أضف القاعات أعلاه أو صمّم قاعات جديدة من تبويب «مصمم القاعات».
              </p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {participatingHalls.map((h) => {
                  const hAssigned = draftAssignments.filter((a) => a.hallId === h.id).length;
                  const hCap = computeHallCapacity(h).seatsCount;
                  const active = h.id === resolvedActiveHallId;
                  return (
                    <div
                      key={h.id}
                      className={`inline-flex items-center gap-1.5 p-1.5 rounded-xl border ${
                        active
                          ? 'bg-[#0B1F3A]/5 dark:bg-slate-800 border-[#0B1F3A] dark:border-[#C59B27]'
                          : 'bg-slate-50 dark:bg-slate-800/60 border-slate-200 dark:border-slate-700'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => setActiveHallId(h.id)}
                        className="px-2 py-1 text-xs font-extrabold text-[#0B1F3A] dark:text-white cursor-pointer"
                      >
                        {h.name}{' '}
                        <span className="text-[10px] font-mono tabular-nums text-[#1E4E8C] dark:text-[#C59B27]">
                          ({hAssigned}/{hCap})
                        </span>
                      </button>
                      <button
                        type="button"
                        title="تحديث مخطط القاعة من المصمم"
                        onClick={() => handleSyncHallFromTemplate(h.id)}
                        className="p-1 rounded hover:bg-white text-slate-600 cursor-pointer"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        title="إزالة القاعة من الامتحان"
                        onClick={() => handleRemoveHallFromPlan(h.id)}
                        className="p-1 rounded hover:bg-rose-100 text-rose-600 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Separate Per-Class Auto Distribution & Seat Number Sequence */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-3 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-display text-sm font-extrabold text-[#0B1F3A] dark:text-white">
                  توزيع كل صف بشكل منفصل على خرائط القاعات
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  اختر الصف ليتم توزيعه منفصلاً دون المساس بمقاعد الصفوف الأخرى على نفس القاعات.
                </p>
              </div>
              {selectedTargetClass &&
                draftAssignments.some((a) => a.classId === selectedTargetClass.id) && (
                  <button
                    type="button"
                    onClick={handleClearTargetClass}
                    className="min-h-[32px] inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-[11px] font-bold cursor-pointer whitespace-nowrap"
                  >
                    <Trash2 className="w-3 h-3" />
                    <span>تفريغ مقاعد {selectedTargetClass.name}</span>
                  </button>
                )}
            </div>

            {/* Per-Class Grade Selector Pills */}
            <div className="flex flex-wrap items-center gap-2">
              {eligibleClasses.map((cls) => {
                const totalInClass = eligibleStudents.filter((s) => s.classId === cls.id).length;
                const seatedInClass = draftAssignments.filter((a) => a.classId === cls.id).length;
                const active = resolvedTargetClassId === cls.id;
                return (
                  <button
                    key={cls.id}
                    type="button"
                    onClick={() => handleSelectTargetClass(cls.id)}
                    className={`min-h-[38px] inline-flex items-center gap-2 px-3 py-1.5 rounded-xl border text-xs font-extrabold cursor-pointer transition-colors ${
                      active
                        ? 'bg-[#0B1F3A] text-white border-[#0B1F3A] shadow-xs'
                        : 'bg-slate-50 dark:bg-slate-800 text-[#0B1F3A] dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    <span>{cls.name}</span>
                    <span
                      className={`px-1.5 py-0.5 rounded text-[10px] font-mono tabular-nums ${
                        active
                          ? 'bg-[#C59B27] text-[#0B1F3A]'
                          : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {seatedInClass}/{totalInClass}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Optional Target Halls Scope for the Selected Class */}
            {participatingHalls.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 pt-1">
                <span className="text-[10px] font-bold text-slate-500 dark:text-slate-400">
                  القاعات المستهدفة لـ ({selectedTargetClass?.name || 'الصف'}):
                </span>
                <button
                  type="button"
                  onClick={() => setTargetHallIds([])}
                  className={`px-2 py-1 rounded-lg border text-[11px] font-bold cursor-pointer ${
                    targetHallIds.length === 0
                      ? 'bg-[#0B1F3A] text-white border-[#0B1F3A]'
                      : 'bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                  }`}
                >
                  جميع القاعات
                </button>
                {participatingHalls.map((h) => {
                  const chosen = targetHallIds.includes(h.id);
                  return (
                    <button
                      key={h.id}
                      type="button"
                      onClick={() => handleToggleTargetHall(h.id)}
                      className={`px-2 py-1 rounded-lg border text-[11px] font-bold cursor-pointer ${
                        chosen
                          ? 'bg-[#C59B27] text-[#0B1F3A] border-[#C59B27]'
                          : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {h.name}
                    </button>
                  );
                })}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <div>
                <label className="block text-[10px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                  ترتيب طلبة الصف
                </label>
                <select
                  value={strategy}
                  onChange={(e) => setStrategy(e.target.value as ExamSeatingDistributionStrategy)}
                  className="min-h-[36px] w-full px-2.5 py-1 text-xs font-bold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                >
                  <option value="sequential_by_class">حسب الشعب ثم أبجدياً</option>
                  <option value="alphabetical_all">أبجدي موحد لطلبة الصف</option>
                  <option value="alternate_classes">التناوب بين شعب الصف</option>
                </select>
              </div>

              <div>
                <label className="block text-[10px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                  نطاق التوزيع
                </label>
                <select
                  value={fillMode}
                  onChange={(e) =>
                    setFillMode(e.target.value as 'fill_vacant_only' | 'redistribute_all')
                  }
                  className="min-h-[36px] w-full px-2.5 py-1 text-xs font-bold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                >
                  <option value="fill_vacant_only">ملء الشواغر فقط</option>
                  <option value="redistribute_all">إعادة توزيع هذا الصف</option>
                </select>
              </div>

              <div className="flex items-end">
                <button
                  type="button"
                  onClick={handleAutoDistribute}
                  className="min-h-[36px] w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white text-xs font-extrabold cursor-pointer whitespace-nowrap"
                >
                  <Sparkles className="w-3.5 h-3.5 text-[#C59B27]" />
                  <span>توزيع {selectedTargetClass?.name || 'الصف'}</span>
                </button>
              </div>
            </div>

            {/* Seat Number Config */}
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <div>
                <label className="block text-[10px] font-bold text-slate-500 mb-1">بادئة الرقم</label>
                <input
                  type="text"
                  value={draftPlan.seatNumberConfig.prefix}
                  onChange={(e) => {
                    setHasDirtyDraft(true);
                    setDraftPlan((p) => ({
                      ...p,
                      seatNumberConfig: { ...p.seatNumberConfig, prefix: e.target.value },
                    }));
                  }}
                  placeholder="مثال: م-"
                  className="min-h-[34px] w-full px-2 py-1 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-slate-500 mb-1">البداية من</label>
                <input
                  type="number"
                  value={draftPlan.seatNumberConfig.startNumber}
                  onChange={(e) => {
                    setHasDirtyDraft(true);
                    setDraftPlan((p) => ({
                      ...p,
                      seatNumberConfig: {
                        ...p.seatNumberConfig,
                        startNumber: Number(e.target.value) || 1,
                      },
                    }));
                  }}
                  className="min-h-[34px] w-full px-2 py-1 text-xs font-mono font-bold text-center rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 tabular-nums"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-slate-500 mb-1">الزيادة</label>
                <input
                  type="number"
                  min={1}
                  value={draftPlan.seatNumberConfig.step}
                  onChange={(e) => {
                    setHasDirtyDraft(true);
                    setDraftPlan((p) => ({
                      ...p,
                      seatNumberConfig: {
                        ...p.seatNumberConfig,
                        step: Math.max(1, Number(e.target.value) || 1),
                      },
                    }));
                  }}
                  className="min-h-[34px] w-full px-2 py-1 text-xs font-mono font-bold text-center rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 tabular-nums"
                />
              </div>
              <div className="col-span-2 flex items-end gap-1.5">
                <button
                  type="button"
                  onClick={() => handleAutoGenerateSeatNumbers(true)}
                  className="min-h-[34px] flex-1 inline-flex items-center justify-center gap-1 px-2.5 py-1 rounded-lg bg-[#C59B27] hover:bg-[#b58c1f] text-[#0B1F3A] text-xs font-extrabold cursor-pointer whitespace-nowrap"
                >
                  <Hash className="w-3.5 h-3.5" />
                  <span>ترقيم تلقائي</span>
                </button>
                <button
                  type="button"
                  title="إعادة ترقيم الكل متجاوزاً التعديلات اليدوية"
                  onClick={() => handleAutoGenerateSeatNumbers(false)}
                  className="min-h-[34px] px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-bold text-slate-700 dark:text-slate-200 cursor-pointer whitespace-nowrap"
                >
                  ترقيم الكل
                </button>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Interactive Split Workspace: Student Selector + Live Hall Map */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Left/Right Student Roster Picker */}
        <div className="lg:col-span-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-3.5 space-y-3 shadow-xs flex flex-col max-h-[700px]">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-display text-sm font-extrabold text-[#0B1F3A] dark:text-white flex items-center gap-1.5">
              <Users className="w-4 h-4 text-[#C59B27]" />
              <span>قائمة الطلبة ({filteredRosterStudents.length})</span>
            </h3>
            <div className="inline-flex p-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
              <button
                type="button"
                onClick={() => setStudentListFilterMode('unseated')}
                className={`px-2 py-1 rounded-md text-[11px] font-bold cursor-pointer ${
                  studentListFilterMode === 'unseated'
                    ? 'bg-[#0B1F3A] text-white'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                غير موزعين ({unseatedStudents.length})
              </button>
              <button
                type="button"
                onClick={() => setStudentListFilterMode('all')}
                className={`px-2 py-1 rounded-md text-[11px] font-bold cursor-pointer ${
                  studentListFilterMode === 'all'
                    ? 'bg-[#0B1F3A] text-white'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                الكل
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <select
              aria-label="تصفية حسب الصف"
              value={studentFilterClassId}
              onChange={(e) => {
                setStudentFilterClassId(e.target.value);
                setStudentFilterSectionId('all');
              }}
              className="min-h-[36px] px-2 py-1 text-xs font-bold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            >
              <option value="all">كل الصفوف المشمولة</option>
              {eligibleClasses.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>

            <select
              aria-label="تصفية حسب الشعبة"
              value={studentFilterSectionId}
              onChange={(e) => setStudentFilterSectionId(e.target.value)}
              className="min-h-[36px] px-2 py-1 text-xs font-bold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            >
              <option value="all">كل الشعب</option>
              {filteredSectionsForPicker.map((s) => {
                const clsName =
                  studentFilterClassId === 'all'
                    ? eligibleClasses.find((c) => c.id === s.classId)?.name
                    : undefined;
                return (
                  <option key={s.id} value={s.id}>
                    {clsName ? `${clsName} — شعبة ${s.name}` : `شعبة ${s.name}`}
                  </option>
                );
              })}
            </select>
          </div>

          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-2.5" />
            <input
              type="text"
              value={studentSearch}
              onChange={(e) => setStudentSearch(e.target.value)}
              placeholder="بحث بالاسم أو الهوية الوطنية..."
              className="min-h-[36px] w-full pr-8 pl-2.5 py-1 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            />
          </div>

          {selectedStudentObj && (
            <div className="p-2.5 rounded-xl bg-[#0B1F3A] text-white text-xs flex items-center justify-between gap-2">
              <div className="min-w-0">
                <span className="text-[10px] text-[#C59B27] font-bold block">الطالب المحدد للتسكين/النقل:</span>
                <strong className="truncate block">{selectedStudentObj.fullName}</strong>
              </div>
              <button
                type="button"
                onClick={() => setSelectedStudentId(null)}
                className="px-2 py-1 rounded bg-white/15 hover:bg-white/25 text-[10px] font-bold cursor-pointer shrink-0"
              >
                إلغاء
              </button>
            </div>
          )}

          <div className="flex-1 overflow-y-auto space-y-1.5 pr-0.5">
            {filteredRosterStudents.length === 0 ? (
              <div className="p-4 text-center text-xs text-slate-500">
                لا يوجد طلبة مطابقون للتصفية الحالية.
              </div>
            ) : (
              filteredRosterStudents.map((st) => {
                const seated = assignmentByStudentId.get(st.id);
                const isSelected = selectedStudentId === st.id;
                return (
                  <button
                    key={st.id}
                    type="button"
                    onClick={() => setSelectedStudentId(isSelected ? null : st.id)}
                    className={`w-full text-right p-2.5 rounded-xl border transition-colors cursor-pointer flex items-center justify-between gap-2 ${
                      isSelected
                        ? 'bg-[#0B1F3A] text-white border-[#C59B27]'
                        : seated
                          ? 'bg-sky-50/70 dark:bg-sky-950/25 border-sky-200 dark:border-sky-900 text-[#0B1F3A] dark:text-slate-100 hover:bg-sky-100'
                          : 'bg-slate-50 dark:bg-slate-800/60 border-slate-200 dark:border-slate-700 text-[#0B1F3A] dark:text-slate-100 hover:bg-slate-100'
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-extrabold truncate">{st.fullName}</p>
                      <p
                        className={`text-[10px] ${
                          isSelected ? 'text-amber-100' : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {st.className} — شعبة {st.sectionName}
                      </p>
                    </div>
                    {seated ? (
                      <span className="shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white/90 text-[#0B1F3A] text-[10px] font-bold tabular-nums">
                        <UserCheck className="w-3 h-3 text-emerald-700" />
                        <span>{seated.hallName}</span>
                      </span>
                    ) : (
                      <span className="shrink-0 text-[10px] font-bold text-amber-700 dark:text-amber-400">
                        شاغر
                      </span>
                    )}
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Interactive Hall Visual Seating Map */}
        <div className="lg:col-span-8 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-3 shadow-xs">
          {!activeHall ? (
            <div className="p-10 text-center space-y-2 text-slate-500 text-xs sm:text-sm">
              <Info className="w-6 h-6 mx-auto text-[#C59B27]" />
              <p className="font-bold">اختر أو أضف قاعة لعرض خريطتها التفاعلية وتسكين الطلبة.</p>
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100 dark:border-slate-800">
                <div>
                  <h3 className="font-display text-sm sm:text-base font-extrabold text-[#0B1F3A] dark:text-white">
                    خريطة {activeHall.name}
                  </h3>
                  {activeHallStats && (
                    <p className="text-[11px] font-bold text-slate-500 dark:text-slate-400 tabular-nums">
                      المشغول: {activeHallStats.occupiedSeats} · الشاغر: {activeHallStats.vacantSeats} ·
                      الإجمالي: {activeHallStats.totalSeats}{' '}
                      {activeHallStats.byClass.length > 0
                        ? `(${activeHallStats.byClass
                            .map((bc) => `${bc.className}: ${bc.count}`)
                            .join(' | ')})`
                        : ''}
                    </p>
                  )}
                </div>

                {participatingHalls.length > 1 && (
                  <div className="flex flex-wrap items-center gap-1">
                    {participatingHalls.map((h) => (
                      <button
                        key={h.id}
                        type="button"
                        onClick={() => setActiveHallId(h.id)}
                        className={`px-2.5 py-1 rounded-lg text-xs font-extrabold cursor-pointer ${
                          h.id === activeHall.id
                            ? 'bg-[#0B1F3A] text-white'
                            : 'bg-slate-100 dark:bg-slate-800 text-[#0B1F3A] dark:text-slate-200'
                        }`}
                      >
                        {h.name}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <ExamHallMapView
                hall={activeHall}
                mode="admin_seating"
                assignments={activeHallAssignments}
                selectedStudentId={selectedStudentId}
                onSeatClick={handleSeatClick}
                onUnassignSeat={canManage ? handleUnassignSeat : undefined}
              />
            </>
          )}
        </div>
      </section>

      {/* Complete Assigned Students Table with Editable Seat Numbers */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 space-y-3 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="font-display text-sm sm:text-base font-extrabold text-[#0B1F3A] dark:text-white">
            سجل أماكن وأرقام الجلوس ({sortedDraftAssignments.length})
          </h3>
          <div className="relative w-full sm:w-72">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-3" />
            <input
              type="text"
              value={tableSearch}
              onChange={(e) => setTableSearch(e.target.value)}
              placeholder="بحث بالاسم، القاعة، رقم الجلوس..."
              className="min-h-[38px] w-full pr-8 pl-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            />
          </div>
        </div>

        <div className="overflow-x-auto border border-slate-200 dark:border-slate-700 rounded-xl">
          <table className="w-full text-xs text-center border-collapse min-w-[720px]">
            <thead>
              <tr className="bg-[#0B1F3A] text-white">
                <th className="p-2.5 w-10">ت</th>
                <th className="p-2.5">الاسم الكامل</th>
                <th className="p-2.5">الصف</th>
                <th className="p-2.5">الشعبة</th>
                <th className="p-2.5">القاعة</th>
                <th className="p-2.5">القطاع</th>
                <th className="p-2.5">السرة</th>
                <th className="p-2.5 w-36">الرقم الامتحاني</th>
                {canManage && <th className="p-2.5 w-24">إجراء</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {sortedDraftAssignments.length === 0 ? (
                <tr>
                  <td colSpan={canManage ? 9 : 8} className="p-6 text-slate-500">
                    لا توجد بيانات توزيع بعد. اختر طالباً ثم سرة أو استخدم التوزيع التلقائي.
                  </td>
                </tr>
              ) : (
                sortedDraftAssignments.map((row, idx) => {
                  const editVal = seatNumberEditDrafts[row.studentId] ?? row.examSeatNumber;
                  return (
                    <tr key={row.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                      <td className="p-2 font-bold tabular-nums">{idx + 1}</td>
                      <td className="p-2 font-extrabold text-[#0B1F3A] dark:text-white text-right">
                        {row.studentFullName}
                      </td>
                      <td className="p-2">{row.className}</td>
                      <td className="p-2">{row.sectionName}</td>
                      <td className="p-2 font-bold">{row.hallName}</td>
                      <td className="p-2">{row.sectorName}</td>
                      <td className="p-2 font-semibold">{row.columnName}</td>
                      <td className="p-2">
                        {canManage ? (
                          <div className="flex items-center gap-1 justify-center">
                            <input
                              type="text"
                              value={editVal}
                              onChange={(e) =>
                                setSeatNumberEditDrafts((prev) => ({
                                  ...prev,
                                  [row.studentId]: e.target.value,
                                }))
                              }
                              onBlur={() => {
                                if (
                                  seatNumberEditDrafts[row.studentId] !== undefined &&
                                  seatNumberEditDrafts[row.studentId] !== row.examSeatNumber
                                ) {
                                  handleCommitManualSeatNumber(
                                    row.studentId,
                                    seatNumberEditDrafts[row.studentId]
                                  );
                                }
                              }}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  handleCommitManualSeatNumber(row.studentId, editVal);
                                }
                              }}
                              className="min-h-[30px] w-24 px-2 py-0.5 text-center font-mono font-extrabold rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 tabular-nums"
                            />
                          </div>
                        ) : (
                          <span className="font-mono font-extrabold tabular-nums">
                            {row.examSeatNumber || '—'}
                          </span>
                        )}
                      </td>
                      {canManage && (
                        <td className="p-2">
                          <div className="flex items-center justify-center gap-1">
                            <button
                              type="button"
                              title="اختيار لنقله"
                              onClick={() => {
                                setSelectedStudentId(row.studentId);
                                setActiveHallId(row.hallId);
                              }}
                              className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 text-[#1E4E8C] dark:text-[#C59B27] cursor-pointer"
                            >
                              <ArrowLeftRight className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              title="إزالة من السرة"
                              onClick={() => handleUnassignSeat(row)}
                              className="p-1.5 rounded-lg border border-rose-200 hover:bg-rose-50 text-rose-600 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
