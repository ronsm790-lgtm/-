import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  BookOpenCheck,
  CheckCircle2,
  GraduationCap,
  History,
  Layers,
  Pencil,
  Plus,
  Search,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Upload,
  UserCheck,
  UserPlus,
  UserX,
  X,
} from 'lucide-react';
import { canDeleteTeacherAccount } from '../../lib/adminNavigation.ts';
import { apiFetch } from '../../lib/api.ts';
import {
  deduplicateTeacherAssignments,
  expandMultiClassSubjectSectionAssignments,
  normalizeTeacherPermissions,
  summarizeTeacherAssignments,
  TEACHER_PERMISSION_KEYS,
  TEACHER_PERMISSION_LABELS,
} from '../../lib/assignmentRules.ts';
import {
  getStaffAvatarFromFirestore,
  updateStaffAvatarInFirestore,
} from '../../lib/staffAvatarService.ts';
import { getClassColorTheme } from '../../lib/classColors.ts';
import { uploadTeacherAvatarImage } from '../../lib/firebase.ts';
import {
  runPortalDiagnostics,
  type PortalDiagnosticsReport,
} from '../../lib/portalDiagnostics.ts';
import { syncStaffUserToFirestoreUsers } from '../../lib/superAppService.ts';
import { evaluateValidationGate, validateTeacherAssignments } from '../../lib/validationRules.ts';
import type {
  AdminPermissions,
  AdminUser,
  SchoolClass,
  Section,
  Subject,
  TeacherAssignment,
} from '../../types/school.ts';
import { SectionIconBadge } from './SectionIconBadge.tsx';
import {
  ValidationFeedbackPanel,
  ValidationOverrideAuditModal,
} from './ValidationFeedbackPanel.tsx';

interface TeachersAndUsersTabProps {
  currentAdmin: AdminUser;
  classes: SchoolClass[];
  sections: Section[];
  subjects: Subject[];
  selectedYearId?: number | null;
  sectionMode?: 'teachers' | 'supervisors' | 'all';
}

const PERMISSION_LABELS: Record<keyof AdminPermissions, string> = {
  manageStudents: 'إدارة الطلاب والغياب',
  manageStructure: 'إدارة الصفوف والشعب والمواد',
  manageGrades: 'إدخال وتعديل الدرجات',
  publishGrades: 'نشر وسحب النتائج',
  manageImportExport: 'الاستيراد والتصدير',
  manageAnnouncements: 'إدارة الإعلانات والتبليغات',
  manageSettings: 'تعديل إعدادات المدرسة والصلاحيات',
  manageNotes: 'إدارة المفكرة الإدارية',
  manageSchedules: 'إدارة الجداول الأسبوعية والامتحانات',
  deleteTeachers: 'حذف حسابات الأساتذة والمدرسين',
};

const FULL_SUPERVISOR_PERMS: AdminPermissions = {
  manageStudents: true,
  manageStructure: true,
  manageGrades: true,
  publishGrades: true,
  manageImportExport: true,
  manageAnnouncements: true,
  manageSettings: true,
  manageNotes: true,
  manageSchedules: true,
  deleteTeachers: true,
};

export function TeachersAndUsersTab({
  currentAdmin,
  classes,
  sections,
  subjects,
  selectedYearId = null,
  sectionMode = 'all',
}: TeachersAndUsersTabProps) {
  const isManager = currentAdmin.role === 'owner' || currentAdmin.role === 'supervisor';
  const showTeachers = sectionMode === 'all' || sectionMode === 'teachers';
  const showSupervisors = sectionMode === 'all' || sectionMode === 'supervisors';

  const [users, setUsers] = useState<AdminUser[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [teacherSearch, setTeacherSearch] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [deletingUserId, setDeletingUserId] = useState<number | null>(null);
  const [diagRunning, setDiagRunning] = useState(false);
  const [diagReport, setDiagReport] = useState<PortalDiagnosticsReport | null>(null);

  // Teacher create/edit state with integrated multi-class/subject/section assignments & permissions
  const teacherFormRef = useRef<HTMLFormElement | null>(null);
  const [teacherFormOpen, setTeacherFormOpen] = useState<boolean>(false);
  const [editingTeacher, setEditingTeacher] = useState<AdminUser | null>(null);
  const [tUsername, setTUsername] = useState('');
  const [tFullName, setTFullName] = useState('');
  const [tPassword, setTPassword] = useState('');
  const [tGoogleEmail, setTGoogleEmail] = useState('');
  const [tAvatarUrl, setTAvatarUrl] = useState<string>('');
  const [uploadingTAvatar, setUploadingTAvatar] = useState(false);
  const [tIsActive, setTIsActive] = useState(true);
  const [tPermissions, setTPermissions] = useState<AdminPermissions>(() =>
    normalizeTeacherPermissions({})
  );
  const [tAssignments, setTAssignments] = useState<TeacherAssignment[]>([]);
  const [teacherOverrideReason, setTeacherOverrideReason] = useState('');
  const [showAuditModal, setShowAuditModal] = useState(false);
  const [showAllTeacherDiagnostics, setShowAllTeacherDiagnostics] = useState(false);

  // Multi-select assignment builder inside Add/Edit Teacher
  const [pickClassIds, setPickClassIds] = useState<number[]>(() =>
    classes[0] ? [classes[0].id] : []
  );
  const [pickSubjectIds, setPickSubjectIds] = useState<number[]>([]);
  const [pickSectionIds, setPickSectionIds] = useState<Array<number | null>>([null]);

  // Supervisor create/edit state
  const supervisorFormRef = useRef<HTMLFormElement | null>(null);
  const [editingSupervisor, setEditingSupervisor] = useState<AdminUser | null>(null);
  const [supUsername, setSupUsername] = useState('');
  const [supFullName, setSupFullName] = useState('');
  const [supPassword, setSupPassword] = useState('');
  const [supGoogleEmail, setSupGoogleEmail] = useState('');
  const [supIsActive, setSupIsActive] = useState(true);
  const [supPerms, setSupPerms] = useState<AdminPermissions>({ ...FULL_SUPERVISOR_PERMS });

  useEffect(() => {
    if (classes.length > 0 && pickClassIds.length === 0) {
      setPickClassIds([classes[0].id]);
    }
  }, [classes, pickClassIds.length]);

  const loadUsers = async () => {
    if (!isManager) return;
    setLoading(true);
    try {
      const qs = selectedYearId ? `?yearId=${selectedYearId}` : '';
      const res = await apiFetch<{ users: AdminUser[] }>(`/api/admin/users${qs}`);
      setUsers(res.users);
    } catch (err: any) {
      setError(err?.message || 'تعذر تحميل قائمة الحسابات.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadUsers();
  }, [isManager, selectedYearId]);

  const resetTeacherForm = (keepOpen = false) => {
    setEditingTeacher(null);
    setTeacherFormOpen(keepOpen);
    setTUsername('');
    setTFullName('');
    setTPassword('');
    setTGoogleEmail('');
    setTAvatarUrl('');
    setTIsActive(true);
    setTPermissions(normalizeTeacherPermissions({}));
    setTAssignments([]);
    setTeacherOverrideReason('');
    setPickClassIds(classes[0] ? [classes[0].id] : []);
    setPickSubjectIds([]);
    setPickSectionIds([null]);
  };

  const openNewTeacherForm = () => {
    setError(null);
    setMessage(null);
    resetTeacherForm(true);
    setTimeout(() => {
      teacherFormRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 50);
  };

  const startEditTeacher = (teacher: AdminUser) => {
    setError(null);
    setMessage(null);
    setEditingTeacher(teacher);
    setTeacherFormOpen(true);
    setTUsername(teacher.username);
    setTFullName(teacher.fullName);
    setTPassword('');
    setTGoogleEmail(teacher.googleEmail || '');
    setTAvatarUrl(teacher.avatarUrl || '');
    getStaffAvatarFromFirestore(teacher.username)
      .then((url) => {
        if (url) setTAvatarUrl(url);
      })
      .catch(() => {});
    setTIsActive(teacher.isActive);
    setTPermissions(normalizeTeacherPermissions(teacher.permissions));
    setTAssignments(deduplicateTeacherAssignments(teacher.assignments ?? []));
    setTeacherOverrideReason('');
    const existingClassIds = Array.from(
      new Set((teacher.assignments ?? []).map((a) => a.classId))
    );
    setPickClassIds(existingClassIds.length > 0 ? existingClassIds : classes[0] ? [classes[0].id] : []);
    setPickSubjectIds([]);
    setPickSectionIds([null]);
    setTimeout(() => {
      teacherFormRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 50);
  };

  const teacherFormValidation = useMemo(() => {
    const issues = validateTeacherAssignments({
      teacherName: tFullName.trim() || tUsername.trim() || 'حساب المدرس',
      role: 'teacher',
      assignments: tAssignments,
      classes,
      sections,
      subjects,
      academicYearId: selectedYearId ?? undefined,
    });
    const gate = evaluateValidationGate(issues, currentAdmin.role, teacherOverrideReason);
    return { issues, gate };
  }, [
    classes,
    currentAdmin.role,
    sections,
    selectedYearId,
    subjects,
    tAssignments,
    tFullName,
    tUsername,
    teacherOverrideReason,
  ]);

  const allTeachersAssignmentIssues = useMemo(() => {
    const list = users.filter((u) => u.role === 'teacher');
    return list.flatMap((t) =>
      validateTeacherAssignments({
        teacherName: t.fullName || t.username,
        role: 'teacher',
        assignments: t.assignments ?? [],
        classes,
        sections,
        subjects,
        academicYearId: selectedYearId ?? undefined,
      })
    );
  }, [classes, sections, selectedYearId, subjects, users]);

  const availableSubjectsForPickedClasses = useMemo(() => {
    const classSet = new Set(pickClassIds);
    return subjects.filter(
      (sub) =>
        sub.isActive &&
        (sub.classId === null || (classSet.size > 0 && classSet.has(sub.classId)))
    );
  }, [pickClassIds, subjects]);

  const availableSectionsForPickedClasses = useMemo(() => {
    const classSet = new Set(pickClassIds);
    return sections.filter((sec) => classSet.has(sec.classId));
  }, [pickClassIds, sections]);

  const toggleClassPick = (clsId: number) => {
    setPickClassIds((prev) => {
      const next = prev.includes(clsId) ? prev.filter((id) => id !== clsId) : [...prev, clsId];
      // Prune subjects/sections that no longer belong to any selected class
      const nextSet = new Set(next);
      setPickSubjectIds((subs) =>
        subs.filter((sid) => {
          const s = subjects.find((item) => item.id === sid);
          return s && (s.classId === null || nextSet.has(s.classId));
        })
      );
      setPickSectionIds((secs) => {
        if (secs.includes(null)) return [null];
        const kept = secs.filter((secId) => {
          const sec = sections.find((item) => item.id === secId);
          return sec && nextSet.has(sec.classId);
        });
        return kept.length > 0 ? kept : [null];
      });
      return next;
    });
  };

  const toggleSubjectPick = (subId: number) => {
    setPickSubjectIds((prev) =>
      prev.includes(subId) ? prev.filter((id) => id !== subId) : [...prev, subId]
    );
  };

  const toggleSectionPick = (secId: number | null) => {
    if (secId === null) {
      setPickSectionIds([null]);
      return;
    }
    setPickSectionIds((prev) => {
      const withoutAll = prev.filter((id) => id !== null) as number[];
      const next = withoutAll.includes(secId)
        ? withoutAll.filter((id) => id !== secId)
        : [...withoutAll, secId];
      return next.length === 0 ? [null] : next;
    });
  };

  const handleApplyBatchToTeacher = () => {
    setError(null);
    if (pickClassIds.length === 0 || pickSubjectIds.length === 0) {
      setError('يرجى تحديد صف دراسي واحد ومادة واحدة على الأقل لإضافتها إلى إسنادات المدرس.');
      return;
    }
    const generated = expandMultiClassSubjectSectionAssignments({
      classIds: pickClassIds,
      subjectIds: pickSubjectIds,
      sectionIds: pickSectionIds,
      classes,
      sections,
      subjects,
    });
    if (generated.length === 0) {
      setError('لم تتطابق المواد المحددة مع الصفوف المختارة. تأكد من اختيار مادة لكل صف.');
      return;
    }
    setTAssignments((prev) => deduplicateTeacherAssignments([...prev, ...generated]));
    setPickSubjectIds([]);
    setPickSectionIds([null]);
  };

  const handleRemoveTeacherAssignment = (indexToRemove: number) => {
    setTAssignments((prev) => prev.filter((_, idx) => idx !== indexToRemove));
  };

  const handleToggleTeacherPermission = (permKey: keyof AdminPermissions) => {
    setTPermissions((prev) => ({
      ...prev,
      [permKey]: !prev[permKey],
    }));
  };

  const handleSaveTeacher = async (e: FormEvent) => {
    e.preventDefault();
    setMessage(null);
    setError(null);

    const dedupedAssignments = deduplicateTeacherAssignments(tAssignments).map((a) => ({
      subjectId: Number(a.subjectId),
      classId: Number(a.classId),
      sectionId: a.sectionId === null ? null : Number(a.sectionId),
    }));

    if (dedupedAssignments.length === 0) {
      setError('يرجى إسناد مادة وصف وشعبة واحدة على الأقل للمدرس قبل الحفظ.');
      return;
    }

    if (!teacherFormValidation.gate.canSave) {
      setError(
        teacherFormValidation.gate.blockingMessage ||
          'يرجى تصحيح أخطاء الإسناد أو توثيق سبب التجاوز قبل الحفظ.'
      );
      return;
    }

    if (!editingTeacher && tPassword.length < 6) {
      setError('كلمة مرور المدرس يجب ألا تقل عن 6 أحرف.');
      return;
    }
    if (editingTeacher && tPassword && tPassword.length < 6) {
      setError('كلمة المرور الجديدة يجب ألا تقل عن 6 أحرف.');
      return;
    }

    const normalizedPerms = normalizeTeacherPermissions(tPermissions);
    const trimmedOverrideReason = teacherOverrideReason.trim();

    setSaving(true);
    try {
      const cleanGoogleEmail = tGoogleEmail.trim().toLowerCase() || null;
      const cleanAvatarUrl = tAvatarUrl.trim() || null;
      if (editingTeacher) {
        await apiFetch(`/api/admin/users/${editingTeacher.id}`, {
          method: 'PUT',
          body: JSON.stringify({
            ...(selectedYearId ? { yearId: selectedYearId } : {}),
            fullName: tFullName.trim(),
            isActive: tIsActive,
            googleEmail: cleanGoogleEmail,
            ...(tPassword ? { password: tPassword } : {}),
            permissions: normalizedPerms,
            assignments: dedupedAssignments,
            ...(trimmedOverrideReason ? { overrideReason: trimmedOverrideReason } : {}),
          }),
        });
        await syncStaffUserToFirestoreUsers({
          username: editingTeacher.username,
          fullName: tFullName.trim(),
          role: 'teacher',
          isActive: tIsActive,
          googleEmail: cleanGoogleEmail,
        });
        await updateStaffAvatarInFirestore({
          username: editingTeacher.username,
          fullName: tFullName.trim(),
          avatarUrl: cleanAvatarUrl,
        });
        setMessage(`تم تحديث حساب المدرس (${tFullName.trim()}) وإسناداته وصلاحياته بنجاح.`);
      } else {
        await apiFetch('/api/admin/users', {
          method: 'POST',
          body: JSON.stringify({
            ...(selectedYearId ? { yearId: selectedYearId } : {}),
            username: tUsername.trim(),
            fullName: tFullName.trim(),
            password: tPassword,
            googleEmail: cleanGoogleEmail,
            role: 'teacher',
            isActive: tIsActive,
            permissions: normalizedPerms,
            assignments: dedupedAssignments,
            ...(trimmedOverrideReason ? { overrideReason: trimmedOverrideReason } : {}),
          }),
        });
        await syncStaffUserToFirestoreUsers({
          username: tUsername.trim(),
          fullName: tFullName.trim(),
          role: 'teacher',
          isActive: tIsActive,
          googleEmail: cleanGoogleEmail,
        });
        await updateStaffAvatarInFirestore({
          username: tUsername.trim(),
          fullName: tFullName.trim(),
          avatarUrl: cleanAvatarUrl,
        });
        setMessage(`تم إنشاء حساب المدرس (${tFullName.trim()}) وإسناد مواده وصفوفه بنجاح.`);
      }
      resetTeacherForm(false);
      await loadUsers();
    } catch (err: any) {
      setError(err?.message || 'تعذر حفظ بيانات المدرس.');
    } finally {
      setSaving(false);
    }
  };

  const handleTeacherAvatarSelect = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadingTAvatar(true);
    setError(null);
    try {
      const url = await uploadTeacherAvatarImage(file, tUsername || 'teacher');
      setTAvatarUrl(url);
    } catch (err: any) {
      setError(err?.message || 'تعذر رفع صورة الأستاذ.');
    } finally {
      setUploadingTAvatar(false);
    }
  };

  const handleToggleUserActive = async (u: AdminUser) => {
    setError(null);
    setMessage(null);
    try {
      await apiFetch(`/api/admin/users/${u.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          ...(selectedYearId ? { yearId: selectedYearId } : {}),
          fullName: u.fullName,
          isActive: !u.isActive,
          googleEmail: u.googleEmail ?? null,
          permissions: u.permissions,
          ...(u.role === 'teacher' ? { assignments: u.assignments ?? [] } : {}),
        }),
      });
      await syncStaffUserToFirestoreUsers({
        username: u.username,
        fullName: u.fullName,
        role: u.role,
        isActive: !u.isActive,
        googleEmail: u.googleEmail ?? null,
      }).catch(() => {});
      setMessage(
        `${!u.isActive ? 'تم تنشيط' : 'تم تعطيل'} حساب ${u.role === 'teacher' ? 'المدرس' : 'المعاون'} (${u.fullName}).`
      );
      await loadUsers();
    } catch (err: any) {
      setError(err?.message || 'تعذر تحديث حالة الحساب.');
    }
  };

  const canManageSettings =
    currentAdmin.role === 'owner' ||
    (currentAdmin.role === 'supervisor' && Boolean(currentAdmin.permissions?.manageSettings));
  const canDeleteTeacher = canDeleteTeacherAccount(currentAdmin);

  const handleDeleteUser = async (u: AdminUser) => {
    if (deletingUserId !== null) return;
    setError(null);
    setMessage(null);
    setDeletingUserId(u.id);
    try {
      await apiFetch(`/api/admin/users/${u.id}`, { method: 'DELETE' });
      if (editingTeacher?.id === u.id) resetTeacherForm(false);
      if (editingSupervisor?.id === u.id) resetSupervisorForm();
      setConfirmDeleteId(null);
      setMessage(`تم حذف حساب ${u.role === 'teacher' ? 'المدرس' : 'المعاون'} (${u.fullName}) بنجاح.`);
      await loadUsers();
    } catch (err: any) {
      setError(err?.message || 'تعذر حذف الحساب.');
    } finally {
      setDeletingUserId(null);
    }
  };

  const resetSupervisorForm = () => {
    setEditingSupervisor(null);
    setSupUsername('');
    setSupFullName('');
    setSupPassword('');
    setSupGoogleEmail('');
    setSupIsActive(true);
    setSupPerms({ ...FULL_SUPERVISOR_PERMS });
  };

  const startEditSupervisor = (u: AdminUser) => {
    setError(null);
    setMessage(null);
    setEditingSupervisor(u);
    setSupUsername(u.username);
    setSupFullName(u.fullName);
    setSupPassword('');
    setSupGoogleEmail(u.googleEmail || '');
    setSupIsActive(u.isActive);
    setSupPerms({ ...FULL_SUPERVISOR_PERMS, ...u.permissions });
    setTimeout(() => {
      supervisorFormRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 50);
  };

  const handleSaveSupervisor = async (e: FormEvent) => {
    e.preventDefault();
    setMessage(null);
    setError(null);
    if (!editingSupervisor && supPassword.length < 6) {
      setError('كلمة مرور المعاون يجب ألا تقل عن 6 أحرف.');
      return;
    }
    if (editingSupervisor && supPassword && supPassword.length < 6) {
      setError('كلمة المرور الجديدة يجب ألا تقل عن 6 أحرف.');
      return;
    }

    setSaving(true);
    try {
      const cleanGoogleEmail = supGoogleEmail.trim().toLowerCase() || null;
      if (editingSupervisor) {
        await apiFetch(`/api/admin/users/${editingSupervisor.id}`, {
          method: 'PUT',
          body: JSON.stringify({
            fullName: supFullName.trim(),
            isActive: supIsActive,
            googleEmail: cleanGoogleEmail,
            ...(supPassword ? { password: supPassword } : {}),
            permissions: supPerms,
          }),
        });
        await syncStaffUserToFirestoreUsers({
          username: editingSupervisor.username,
          fullName: supFullName.trim(),
          role: 'supervisor',
          isActive: supIsActive,
          googleEmail: cleanGoogleEmail,
        });
        setMessage(`تم تحديث حساب وصلاحيات المعاون (${supFullName.trim()}) بنجاح.`);
      } else {
        await apiFetch('/api/admin/users', {
          method: 'POST',
          body: JSON.stringify({
            username: supUsername.trim(),
            fullName: supFullName.trim(),
            password: supPassword,
            googleEmail: cleanGoogleEmail,
            role: 'supervisor',
            isActive: supIsActive,
            permissions: supPerms,
          }),
        });
        await syncStaffUserToFirestoreUsers({
          username: supUsername.trim(),
          fullName: supFullName.trim(),
          role: 'supervisor',
          isActive: supIsActive,
          googleEmail: cleanGoogleEmail,
        });
        setMessage(`تم إنشاء حساب المعاون الإداري (${supFullName.trim()}) بنجاح.`);
      }
      resetSupervisorForm();
      await loadUsers();
    } catch (err: any) {
      setError(err?.message || 'تعذر حفظ بيانات المعاون / المشرف.');
    } finally {
      setSaving(false);
    }
  };

  if (!isManager) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-600">
        إدارة حسابات المدرسين والمعاونين متاحة للإدارة (المدير والمعاونين) فقط.
      </div>
    );
  }

  const teachers = users.filter((u) => u.role === 'teacher');
  const supervisorsAndOwner = users.filter((u) => u.role !== 'teacher');

  const filteredTeachers = useMemo(() => {
    const q = teacherSearch.trim().toLowerCase();
    if (!q) return teachers;
    return teachers.filter((t) => {
      const asgText = (t.assignments ?? [])
        .map((a) => `${a.subjectName || ''} ${a.className || ''} ${a.sectionName || ''}`)
        .join(' ');
      return `${t.fullName} ${t.username} ${asgText}`.toLowerCase().includes(q);
    });
  }, [teacherSearch, teachers]);

  const formatAssignmentLabel = (a: TeacherAssignment) => {
    const subj = a.subjectName || subjects.find((s) => s.id === a.subjectId)?.name || 'مادة';
    const cls = a.className || classes.find((c) => c.id === a.classId)?.name || 'صف';
    const sec =
      a.sectionId === null
        ? 'كل الشعب'
        : `شعبة ${a.sectionName || sections.find((s) => s.id === a.sectionId)?.name || ''}`;
    return `${subj} · ${cls} (${sec})`;
  };

  return (
    <div className="space-y-6">
      {message && (
        <div role="status" className="flex items-center gap-2 p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs sm:text-sm font-bold">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{message}</span>
        </div>
      )}
      {error && (
        <div role="alert" className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs sm:text-sm font-bold">
          {error}
        </div>
      )}

      {currentAdmin.role === 'owner' && (
        <div className="bg-white border border-slate-200 rounded-xl p-3.5 sm:p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs sm:text-sm font-bold text-[#0B1F3A]">
              <ShieldCheck className="w-4 h-4 text-[#1E4E8C] shrink-0" />
              <span>فحص الشبكة والصلاحيات (للمدير)</span>
            </div>
            <button
              type="button"
              disabled={diagRunning}
              onClick={async () => {
                setDiagRunning(true);
                try {
                  const report = await runPortalDiagnostics({
                    username: currentAdmin.username,
                    role: currentAdmin.role,
                  });
                  setDiagReport(report);
                } finally {
                  setDiagRunning(false);
                }
              }}
              className="min-h-[38px] px-4 py-1.5 rounded-lg bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white text-xs font-bold cursor-pointer disabled:opacity-50"
            >
              {diagRunning ? 'جاري الفحص...' : 'تشغيل الفحص السريع'}
            </button>
          </div>
          {diagReport && (
            <div
              className={`rounded-lg border p-3 text-xs space-y-2 ${
                diagReport.category === 'ok'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
                  : 'bg-amber-50 border-amber-200 text-amber-950'
              }`}
            >
              <p className="font-extrabold">{diagReport.headline}</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                {diagReport.checks.map((c) => (
                  <div
                    key={c.id}
                    className="flex items-start justify-between gap-2 bg-white/80 border border-slate-200 rounded-md px-2.5 py-1.5"
                  >
                    <div className="min-w-0">
                      <p className="font-bold text-[#0B1F3A]">{c.label}</p>
                      <p className="text-[11px] text-slate-600 break-words">{c.detail}</p>
                    </div>
                    <span
                      className={`shrink-0 font-extrabold text-[11px] ${
                        c.status === 'pass'
                          ? 'text-emerald-700'
                          : c.status === 'warn'
                            ? 'text-amber-700'
                            : 'text-rose-700'
                      }`}
                    >
                      {c.status === 'pass' ? 'سليم' : c.status === 'warn' ? 'تنبيه' : 'خطأ'}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* ===================================================================== */}
      {/* TEACHERS & STAFF SUBSECTION (With Integrated Multi-Assignments)       */}
      {/* ===================================================================== */}
      {showTeachers && (
        <section className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
            <div className="flex items-center gap-3">
              <SectionIconBadge icon={GraduationCap} tone="navy" />
              <div>
                <h3 className="font-display text-base font-bold text-[#0B1F3A]">
                  المدرسون والكادر التعليمي وإسناد المواد والصفوف
                </h3>
                <p className="text-xs text-slate-500">
                  إضافة وتعديل المدرسين مع إسناد عدة مواد وصفوف وشعب وتحديد الصلاحيات مباشرة في واجهة واحدة.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setShowAuditModal(true)}
                className="min-h-[42px] inline-flex items-center gap-1.5 px-3.5 py-2 bg-slate-100 hover:bg-slate-200 text-[#0B1F3A] text-xs font-bold rounded-xl cursor-pointer transition-colors"
              >
                <History className="w-4 h-4 text-[#1E4E8C]" />
                <span>سجل التجاوزات التدقيقي</span>
              </button>
              {canManageSettings && !teacherFormOpen && (
                <button
                  type="button"
                  onClick={openNewTeacherForm}
                  className="min-h-[42px] inline-flex items-center gap-2 px-4 py-2 bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white text-xs sm:text-sm font-bold rounded-xl cursor-pointer transition-colors"
                >
                  <UserPlus className="w-4 h-4 text-[#C59B27]" />
                  <span>إضافة مدرس جديد</span>
                </button>
              )}
            </div>
          </div>

          {/* KPI Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
              <span className="text-slate-500 block">إجمالي المدرسين</span>
              <strong className="text-lg font-extrabold text-[#0B1F3A] tabular-nums">
                {teachers.length}
              </strong>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
              <span className="text-slate-500 block">المدرسون النشطون</span>
              <strong className="text-lg font-extrabold text-emerald-700 tabular-nums">
                {teachers.filter((t) => t.isActive).length}
              </strong>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
              <span className="text-slate-500 block">إجمالي الإسنادات النشطة</span>
              <strong className="text-lg font-extrabold text-[#1E4E8C] tabular-nums">
                {teachers.reduce((sum, t) => sum + (t.assignments?.length ?? 0), 0)}
              </strong>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
              <span className="text-slate-500 block">بحاجة لإسناد</span>
              <strong className="text-lg font-extrabold text-amber-700 tabular-nums">
                {teachers.filter((t) => (t.assignments?.length ?? 0) === 0).length}
              </strong>
            </div>
          </div>

          {/* System-wide Teacher Assignment Integrity Diagnostics */}
          {allTeachersAssignmentIssues.length > 0 && (
            <div className="rounded-xl border border-amber-300 bg-amber-50/70 p-3.5 space-y-2 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-extrabold text-[#0B1F3A]">
                  <ShieldAlert className="w-4 h-4 text-amber-600 shrink-0" />
                  <span>
                    تنبيهات سلامة إسناد المدرسين: تم رصد ({allTeachersAssignmentIssues.length}) ملاحظة في إسنادات الكادر
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setShowAllTeacherDiagnostics((prev) => !prev)}
                  className="px-3 py-1 rounded-lg bg-white border border-amber-300 text-amber-900 font-bold text-[11px] hover:bg-amber-100 cursor-pointer"
                >
                  {showAllTeacherDiagnostics ? 'إخفاء التفاصيل' : 'عرض التفاصيل'}
                </button>
              </div>
              {showAllTeacherDiagnostics && (
                <div className="space-y-1.5 pt-1">
                  {allTeachersAssignmentIssues.map((iss, i) => (
                    <div
                      key={`${iss.id}_${i}`}
                      className={`rounded-lg px-3 py-2 border flex items-start gap-2 ${
                        iss.severity === 'critical'
                          ? 'bg-rose-50 border-rose-200 text-rose-900'
                          : 'bg-white border-amber-200 text-amber-950'
                      }`}
                    >
                      <span className="font-extrabold shrink-0">
                        {iss.severity === 'critical' ? '[حرج]' : '[تحذير]'}
                      </span>
                      <div className="min-w-0">
                        <strong className="block text-[#0B1F3A]">{iss.recordLabel}</strong>
                        <p>{iss.message}</p>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Integrated Add / Edit Teacher Form */}
          {(teacherFormOpen || editingTeacher) && (
            <form
              ref={teacherFormRef}
              onSubmit={handleSaveTeacher}
              className="border-2 border-[#1E4E8C]/25 rounded-xl p-4 sm:p-5 space-y-5 bg-slate-50/60"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
                <h4 className="text-sm sm:text-base font-extrabold text-[#0B1F3A] flex items-center gap-2">
                  <BookOpenCheck className="w-4 h-4 text-[#1E4E8C]" />
                  <span>
                    {editingTeacher
                      ? `تعديل بيانات وإسنادات المدرس: ${editingTeacher.fullName}`
                      : 'إضافة مدرس جديد مع تحديد الصفوف والمواد والشعب'}
                  </span>
                </h4>
                <button
                  type="button"
                  onClick={() => resetTeacherForm(false)}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-white border border-slate-200 text-xs font-bold text-slate-600 hover:text-slate-900 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                  <span>إغلاق النموذج</span>
                </button>
              </div>

              {/* Account Credentials & Avatar */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div>
                  <label htmlFor="teacher-username" className="block text-xs font-bold text-slate-700 mb-1">
                    اسم المستخدم للدخول
                  </label>
                  <input
                    id="teacher-username"
                    type="text"
                    dir="ltr"
                    disabled={Boolean(editingTeacher)}
                    value={tUsername}
                    onChange={(e) => setTUsername(e.target.value)}
                    placeholder="مثال: bio_teacher"
                    required
                    className="min-h-[42px] w-full px-3 py-2 text-sm rounded-lg border border-slate-300 bg-white disabled:bg-slate-100"
                  />
                </div>

                <div>
                  <label htmlFor="teacher-fullname" className="block text-xs font-bold text-slate-700 mb-1">
                    الاسم الكامل للمدرس
                  </label>
                  <input
                    id="teacher-fullname"
                    type="text"
                    value={tFullName}
                    onChange={(e) => setTFullName(e.target.value)}
                    placeholder="مثال: الأستاذ علي حسن محمد"
                    required
                    className="min-h-[42px] w-full px-3 py-2 text-sm rounded-lg border border-slate-300 bg-white"
                  />
                </div>

                <div>
                  <label htmlFor="teacher-password" className="block text-xs font-bold text-slate-700 mb-1">
                    {editingTeacher ? 'كلمة مرور جديدة (اختياري)' : 'كلمة المرور (6+ أحرف)'}
                  </label>
                  <input
                    id="teacher-password"
                    type="password"
                    dir="ltr"
                    minLength={editingTeacher ? undefined : 6}
                    required={!editingTeacher}
                    value={tPassword}
                    onChange={(e) => setTPassword(e.target.value)}
                    placeholder="••••••"
                    className="min-h-[42px] w-full px-3 py-2 text-sm rounded-lg border border-slate-300 bg-white"
                  />
                </div>

                <div>
                  <label htmlFor="teacher-google" className="block text-xs font-bold text-slate-700 mb-1">
                    بريد Google المرتبط (اختياري)
                  </label>
                  <input
                    id="teacher-google"
                    type="email"
                    dir="ltr"
                    value={tGoogleEmail}
                    onChange={(e) => setTGoogleEmail(e.target.value)}
                    placeholder="teacher@gmail.com"
                    className="min-h-[42px] w-full px-3 py-2 text-sm rounded-lg border border-slate-300 bg-white"
                  />
                </div>

                <div className="sm:col-span-2 lg:col-span-4 flex flex-wrap items-center gap-3 pt-1">
                  {tAvatarUrl ? (
                    <img
                      src={tAvatarUrl}
                      alt="صورة الأستاذ"
                      className="w-11 h-11 rounded-full object-cover border border-[#C59B27]"
                    />
                  ) : null}
                  <label className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-white border border-slate-300 hover:bg-slate-100 text-xs font-bold text-[#0B1F3A] cursor-pointer">
                    <Upload className="w-3.5 h-3.5 text-[#1E4E8C]" />
                    <span>{uploadingTAvatar ? 'جاري رفع الصورة...' : 'رفع صورة الأستاذ الشخصية (لقنواته)'}</span>
                    <input
                      type="file"
                      accept="image/*"
                      disabled={uploadingTAvatar}
                      onChange={(e) => void handleTeacherAvatarSelect(e)}
                      className="sr-only"
                    />
                  </label>
                  {tAvatarUrl && (
                    <button
                      type="button"
                      onClick={() => setTAvatarUrl('')}
                      className="text-xs font-bold text-rose-700 hover:underline cursor-pointer"
                    >
                      إزالة الصورة
                    </button>
                  )}
                </div>
              </div>

              {/* Integrated Multi-Class / Multi-Subject / Multi-Section Assignment Picker */}
              <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
                  <div className="flex items-center gap-2 text-xs sm:text-sm font-extrabold text-[#0B1F3A]">
                    <Layers className="w-4 h-4 text-[#C59B27]" />
                    <span>إسناد الصفوف والمواد والشعب (اختيار متعدد دفعة واحدة)</span>
                  </div>
                  <span className="text-[11px] font-bold text-[#1E4E8C] tabular-nums">
                    الإسنادات المختارة: {tAssignments.length}
                  </span>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                  {/* 1. Multi-Class Picker */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-slate-700">1. حدد صفاً أو عدة صفوف</span>
                      <button
                        type="button"
                        onClick={() =>
                          setPickClassIds(
                            pickClassIds.length === classes.length ? [] : classes.map((c) => c.id)
                          )
                        }
                        className="text-[11px] font-bold text-[#1E4E8C] hover:underline cursor-pointer"
                      >
                        {pickClassIds.length === classes.length ? 'إلغاء الكل' : 'تحديد الكل'}
                      </button>
                    </div>
                    <div className="max-h-44 overflow-y-auto border border-slate-200 rounded-lg p-2 space-y-1 bg-slate-50">
                      {classes.map((c) => {
                        const checked = pickClassIds.includes(c.id);
                        const theme = getClassColorTheme(c.name);
                        return (
                          <label
                            key={c.id}
                            className={`flex items-center gap-2 px-2.5 py-1.5 rounded-md text-xs font-bold cursor-pointer border transition-colors ${
                              checked
                                ? `${theme.badgeBg} ${theme.badgeText} ${theme.badgeBorder}`
                                : 'bg-white border-transparent hover:bg-slate-100 text-slate-700'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleClassPick(c.id)}
                            />
                            <span>{c.name}</span>
                          </label>
                        );
                      })}
                    </div>
                  </div>

                  {/* 2. Multi-Subject Picker */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-slate-700">2. حدد مادة أو عدة مواد</span>
                      {availableSubjectsForPickedClasses.length > 0 && (
                        <button
                          type="button"
                          onClick={() =>
                            setPickSubjectIds(
                              pickSubjectIds.length === availableSubjectsForPickedClasses.length
                                ? []
                                : availableSubjectsForPickedClasses.map((s) => s.id)
                            )
                          }
                          className="text-[11px] font-bold text-[#1E4E8C] hover:underline cursor-pointer"
                        >
                          {pickSubjectIds.length === availableSubjectsForPickedClasses.length
                            ? 'إلغاء الكل'
                            : 'تحديد الكل'}
                        </button>
                      )}
                    </div>
                    <div className="max-h-44 overflow-y-auto border border-slate-200 rounded-lg p-2 space-y-1 bg-slate-50">
                      {pickClassIds.length === 0 ? (
                        <p className="text-[11px] text-slate-500 p-2">اختر صفاً واحداً على الأقل أولاً.</p>
                      ) : availableSubjectsForPickedClasses.length === 0 ? (
                        <p className="text-[11px] text-slate-500 p-2">لا توجد مواد معرفة للصفوف المختارة.</p>
                      ) : (
                        availableSubjectsForPickedClasses.map((sub) => {
                          const clsLabel =
                            sub.classId !== null
                              ? classes.find((c) => c.id === sub.classId)?.name
                              : 'عامة';
                          return (
                            <label
                              key={sub.id}
                              className="flex items-center justify-between gap-2 px-2 py-1.5 rounded-md bg-white hover:bg-slate-100 text-xs font-semibold text-slate-700 cursor-pointer"
                            >
                              <span className="flex items-center gap-2 min-w-0">
                                <input
                                  type="checkbox"
                                  checked={pickSubjectIds.includes(sub.id)}
                                  onChange={() => toggleSubjectPick(sub.id)}
                                />
                                <span className="truncate font-bold text-[#0B1F3A]">{sub.name}</span>
                              </span>
                              {clsLabel && (
                                <span className="text-[10px] font-bold text-slate-500 shrink-0">
                                  {clsLabel}
                                </span>
                              )}
                            </label>
                          );
                        })
                      )}
                    </div>
                  </div>

                  {/* 3. Multi-Section Picker */}
                  <div className="space-y-2">
                    <span className="text-xs font-bold text-slate-700 block">
                      3. حدد الشعبة أو الشعب
                    </span>
                    <div className="max-h-44 overflow-y-auto border border-slate-200 rounded-lg p-2 space-y-1 bg-slate-50">
                      <label className="flex items-center gap-2 px-2 py-1.5 rounded-md bg-white text-xs font-extrabold text-[#0B1F3A] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={pickSectionIds.includes(null)}
                          onChange={() => toggleSectionPick(null)}
                        />
                        <span>جميع شعب كل صف محدد</span>
                      </label>
                      {availableSectionsForPickedClasses.map((sec) => {
                        const clsLabel = classes.find((c) => c.id === sec.classId)?.name;
                        const checked =
                          !pickSectionIds.includes(null) && pickSectionIds.includes(sec.id);
                        return (
                          <label
                            key={sec.id}
                            className="flex items-center justify-between gap-2 px-2 py-1.5 rounded-md bg-white hover:bg-slate-100 text-xs font-semibold text-slate-700 cursor-pointer"
                          >
                            <span className="flex items-center gap-2">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleSectionPick(sec.id)}
                              />
                              <span>شعبة {sec.name}</span>
                            </span>
                            {pickClassIds.length > 1 && clsLabel && (
                              <span className="text-[10px] text-slate-500">{clsLabel}</span>
                            )}
                          </label>
                        );
                      })}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <p className="text-[11px] font-semibold text-[#1E4E8C]">
                    ترتبط هذه الإسنادات تلقائياً بجدول الحصص، الاستفسارات الخاصة، وصلاحية رصد الدرجات ونشر التبليغات.
                  </p>
                  <button
                    type="button"
                    onClick={handleApplyBatchToTeacher}
                    className="min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 bg-[#1E4E8C] hover:bg-[#0B1F3A] text-white text-xs font-bold rounded-lg cursor-pointer transition-colors"
                  >
                    <Plus className="w-4 h-4 text-[#C59B27]" />
                    <span>إضافة الإسنادات المحددة</span>
                  </button>
                </div>

                {/* Active Assigned Items for this Teacher */}
                <div className="border-t border-slate-100 pt-3 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-extrabold text-[#0B1F3A]">
                      الإسنادات المعتمدة لهذا المدرس ({tAssignments.length})
                    </span>
                    {tAssignments.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setTAssignments([])}
                        className="text-[11px] font-bold text-rose-700 hover:underline cursor-pointer"
                      >
                        مسح الكل
                      </button>
                    )}
                  </div>
                  {tAssignments.length === 0 ? (
                    <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-3">
                      لم تتم إضافة إسنادات بعد — حدد الصفوف والمواد والشعب أعلاه ثم اضغط «إضافة الإسنادات المحددة».
                    </p>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                      {tAssignments.map((a, idx) => {
                        const subName =
                          a.subjectName || subjects.find((s) => s.id === a.subjectId)?.name || 'مادة';
                        const clsName =
                          a.className || classes.find((c) => c.id === a.classId)?.name || 'صف';
                        const secLabel =
                          a.sectionId === null
                            ? 'كل الشعب'
                            : `شعبة ${a.sectionName || sections.find((s) => s.id === a.sectionId)?.name || ''}`;
                        return (
                          <div
                            key={`${a.classId}_${a.subjectId}_${a.sectionId ?? 'all'}_${idx}`}
                            className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg border border-slate-200 bg-slate-50 text-xs"
                          >
                            <div className="min-w-0">
                              <p className="font-bold text-[#0B1F3A] truncate">{subName}</p>
                              <p className="text-[11px] text-slate-600 truncate">
                                {clsName} · {secLabel}
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={() => handleRemoveTeacherAssignment(idx)}
                              aria-label={`حذف إسناد ${subName}`}
                              className="p-1.5 text-rose-600 hover:bg-rose-50 rounded-md cursor-pointer shrink-0"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>

              {/* Integrated Granular Permissions for Teacher */}
              <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs sm:text-sm font-extrabold text-[#0B1F3A]">
                    <ShieldCheck className="w-4 h-4 text-emerald-700" />
                    <span>صلاحيات المدرس المقيدة بإسناداته</span>
                  </div>
                  <label className="inline-flex items-center gap-2 text-xs font-bold text-[#0B1F3A] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={tIsActive}
                      onChange={(e) => setTIsActive(e.target.checked)}
                    />
                    <span>حساب نشط (مسموح له بالدخول)</span>
                  </label>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                  {TEACHER_PERMISSION_KEYS.map((permKey) => (
                    <label
                      key={permKey}
                      className="flex items-center gap-2.5 p-2.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-bold text-[#0B1F3A] cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={Boolean(tPermissions[permKey])}
                        onChange={() => handleToggleTeacherPermission(permKey)}
                      />
                      <span>{TEACHER_PERMISSION_LABELS[permKey] || permKey}</span>
                    </label>
                  ))}
                </div>
              </div>

              <ValidationFeedbackPanel
                issues={teacherFormValidation.issues}
                actorRole={currentAdmin.role}
                overrideReason={teacherOverrideReason}
                onOverrideReasonChange={setTeacherOverrideReason}
                title="التحقق الذكي من إسنادات المدرس"
                compact
              />

              <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => resetTeacherForm(false)}
                  className="min-h-[42px] px-4 py-2 text-xs font-bold text-slate-600 bg-white border border-slate-300 hover:bg-slate-100 rounded-xl cursor-pointer"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={saving || !teacherFormValidation.gate.canSave}
                  className="min-h-[42px] inline-flex items-center gap-2 px-5 py-2 bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white text-xs sm:text-sm font-bold rounded-xl cursor-pointer disabled:opacity-50"
                >
                  <UserPlus className="w-4 h-4 text-[#C59B27]" />
                  <span>
                    {saving
                      ? 'جاري الحفظ...'
                      : editingTeacher
                        ? 'حفظ تعديلات المدرس والإسنادات'
                        : 'إنشاء حساب المدرس بالإسنادات'}
                  </span>
                </button>
              </div>
            </form>
          )}

          {/* Search Teachers */}
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={teacherSearch}
              onChange={(e) => setTeacherSearch(e.target.value)}
              placeholder="بحث باسم المدرس أو اسم المستخدم أو المادة أو الصف..."
              className="w-full min-h-[42px] pr-9 pl-3 py-2 text-xs sm:text-sm bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#1E4E8C]"
            />
          </div>

          {/* Teachers List */}
          {loading && teachers.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500">جاري تحميل قائمة المدرسين...</div>
          ) : filteredTeachers.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500 border border-dashed border-slate-200 rounded-xl">
              {teachers.length === 0
                ? 'لا يوجد مدرسون مسجلون حتى الآن. اضغط «إضافة مدرس جديد» للبدء.'
                : 'لا توجد نتائج مطابقة للبحث.'}
            </div>
          ) : (
            <div className="divide-y divide-slate-200 border border-slate-200 rounded-xl overflow-hidden">
              {filteredTeachers.map((t) => {
                const summary = summarizeTeacherAssignments(
                  t.assignments ?? [],
                  classes,
                  sections,
                  subjects
                );
                return (
                  <div
                    key={t.id}
                    className={`p-4 flex flex-wrap items-start justify-between gap-4 ${
                      t.isActive ? 'bg-white' : 'bg-slate-50/90'
                    }`}
                  >
                    <div className="space-y-2 min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-bold text-sm sm:text-base text-[#0B1F3A]">{t.fullName}</span>
                        <span
                          dir="ltr"
                          className="font-mono text-xs font-semibold text-[#1E4E8C] bg-slate-100 px-2 py-0.5 rounded"
                        >
                          {t.username}
                        </span>
                        <span
                          className={`text-[11px] font-bold px-2 py-0.5 rounded ${
                            t.isActive
                              ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                              : 'bg-rose-50 text-rose-700 border border-rose-200'
                          }`}
                        >
                          {t.isActive ? 'نشط' : 'معطل'}
                        </span>
                        <span className="text-[11px] font-bold text-slate-600 tabular-nums">
                          {summary.subjectCount} مادة · {summary.classCount} صف · {(t.assignments ?? []).length} إسناد
                        </span>
                        {t.permissions.publishGrades && (
                          <span className="text-[11px] font-bold px-2 py-0.5 rounded bg-amber-50 text-amber-900 border border-amber-200">
                            نشر مباشر
                          </span>
                        )}
                        {t.permissions.manageSchedules && (
                          <span className="text-[11px] font-bold px-2 py-0.5 rounded bg-sky-50 text-sky-900 border border-sky-200">
                            إدارة الجدول
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap gap-1.5">
                        {(t.assignments ?? []).map((a, idx) => (
                          <span
                            key={`${t.id}-${idx}`}
                            className="inline-flex items-center px-2.5 py-1 rounded-md bg-slate-100 border border-slate-200 text-xs font-semibold text-[#0B1F3A]"
                          >
                            {formatAssignmentLabel(a)}
                          </span>
                        ))}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {canManageSettings && (
                        <>
                          <button
                            type="button"
                            onClick={() => handleToggleUserActive(t)}
                            className={`min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-lg cursor-pointer border ${
                              t.isActive
                                ? 'bg-amber-50 hover:bg-amber-100 text-amber-900 border-amber-200'
                                : 'bg-emerald-50 hover:bg-emerald-100 text-emerald-900 border-emerald-200'
                            }`}
                          >
                            {t.isActive ? <UserX className="w-3.5 h-3.5" /> : <UserCheck className="w-3.5 h-3.5" />}
                            <span>{t.isActive ? 'تعطيل' : 'تنشيط'}</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => startEditTeacher(t)}
                            aria-label={`تعديل المدرس ${t.fullName}`}
                            className="min-h-[38px] inline-flex items-center gap-1 px-3.5 py-1.5 text-xs font-bold bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white rounded-lg cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5 text-[#C59B27]" />
                            <span>تعديل الإسنادات والبيانات</span>
                          </button>
                        </>
                      )}

                      {canDeleteTeacher && (
                        confirmDeleteId === t.id ? (
                          <div className="flex items-center gap-1.5 bg-rose-50 border border-rose-200 rounded-lg px-2.5 py-1">
                            <button
                              type="button"
                              disabled={deletingUserId === t.id}
                              onClick={() => void handleDeleteUser(t)}
                              className="min-h-[30px] px-2.5 py-1 bg-rose-700 hover:bg-rose-800 text-white text-[11px] font-bold rounded cursor-pointer disabled:opacity-60"
                            >
                              {deletingUserId === t.id ? 'جاري الحذف...' : 'تأكيد الحذف'}
                            </button>
                            <button
                              type="button"
                              disabled={deletingUserId === t.id}
                              onClick={() => setConfirmDeleteId(null)}
                              className="min-h-[30px] px-2.5 py-1 bg-white border border-slate-300 text-slate-700 text-[11px] font-bold rounded cursor-pointer disabled:opacity-60"
                            >
                              إلغاء
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(t.id)}
                            aria-label={`حذف حساب المدرس ${t.fullName}`}
                            className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-lg cursor-pointer transition-colors"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>حذف الحساب</span>
                          </button>
                        )
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* ===================================================================== */}
      {/* ADMINISTRATORS & PERMISSIONS SUBSECTION                               */}
      {/* ===================================================================== */}
      {showSupervisors && (
        <section className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
            <div className="flex items-center gap-3">
              <SectionIconBadge icon={ShieldCheck} tone="gold" />
              <div>
                <h3 className="font-display text-base font-bold text-[#0B1F3A]">
                  المعاونون والإدارة والصلاحيات
                </h3>
                <p className="text-xs text-slate-500">
                  إنشاء وتعديل حسابات المعاونين والمشرفين الإداريين والتحكم الدقيق بصلاحيات كل قسم.
                </p>
              </div>
            </div>
            <span className="text-xs font-bold text-slate-600 bg-slate-100 px-3 py-1.5 rounded-lg tabular-nums">
              عدد حسابات الإدارة: {supervisorsAndOwner.length}
            </span>
          </div>

          <form
            ref={supervisorFormRef}
            onSubmit={handleSaveSupervisor}
            className="border border-slate-200 rounded-xl p-4 space-y-4 bg-slate-50/50"
          >
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-sm font-bold text-[#0B1F3A]">
                {editingSupervisor
                  ? `تعديل صلاحيات وبيانات: ${editingSupervisor.fullName}`
                  : 'إضافة معاون مدير / مشرف إداري جديد'}
              </h4>
              {editingSupervisor && (
                <button
                  type="button"
                  onClick={resetSupervisorForm}
                  className="inline-flex items-center gap-1 text-xs font-bold text-slate-600 hover:text-slate-900 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                  <span>إلغاء التعديل</span>
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <input
                type="text"
                dir="ltr"
                disabled={Boolean(editingSupervisor)}
                value={supUsername}
                onChange={(e) => setSupUsername(e.target.value)}
                placeholder="اسم المستخدم (مثال: assistant1)"
                required
                className="min-h-[42px] px-3 py-2 text-sm rounded-lg border border-slate-300 bg-white disabled:bg-slate-100"
              />
              <input
                type="text"
                value={supFullName}
                onChange={(e) => setSupFullName(e.target.value)}
                placeholder="الاسم الكامل للمعاون"
                required
                className="min-h-[42px] px-3 py-2 text-sm rounded-lg border border-slate-300 bg-white"
              />
              <input
                type="password"
                dir="ltr"
                minLength={editingSupervisor ? undefined : 6}
                value={supPassword}
                onChange={(e) => setSupPassword(e.target.value)}
                placeholder={
                  editingSupervisor ? 'كلمة مرور جديدة (اختياري)' : 'كلمة مرور أولية (6+ أحرف)'
                }
                required={!editingSupervisor}
                className="min-h-[42px] px-3 py-2 text-sm rounded-lg border border-slate-300 bg-white"
              />
              <input
                type="email"
                dir="ltr"
                value={supGoogleEmail}
                onChange={(e) => setSupGoogleEmail(e.target.value)}
                placeholder="بريد Google المرتبط (اختياري)"
                className="min-h-[42px] px-3 py-2 text-sm rounded-lg border border-slate-300 bg-white"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 text-xs">
              {(Object.keys(PERMISSION_LABELS) as Array<keyof AdminPermissions>).map((key) => {
                const disabledSettingsPerm =
                  key === 'manageSettings' && currentAdmin.role !== 'owner';
                return (
                  <label
                    key={key}
                    className={`flex items-center gap-2 p-2.5 rounded-lg border border-slate-200 bg-white cursor-pointer font-semibold text-slate-700 ${
                      disabledSettingsPerm ? 'opacity-60 cursor-not-allowed' : 'hover:bg-slate-50'
                    }`}
                  >
                    <input
                      type="checkbox"
                      disabled={disabledSettingsPerm}
                      checked={Boolean(supPerms[key])}
                      onChange={(e) => setSupPerms({ ...supPerms, [key]: e.target.checked })}
                    />
                    <span>{PERMISSION_LABELS[key]}</span>
                  </label>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <label className="inline-flex items-center gap-2 text-xs font-bold text-[#0B1F3A] cursor-pointer">
                <input
                  type="checkbox"
                  checked={supIsActive}
                  onChange={(e) => setSupIsActive(e.target.checked)}
                />
                <span>حساب نشط (مسموح له بالدخول)</span>
              </label>

              <button
                type="submit"
                disabled={saving}
                className="min-h-[42px] inline-flex items-center gap-2 px-5 py-2 bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white text-xs sm:text-sm font-bold rounded-xl cursor-pointer disabled:opacity-50"
              >
                <UserPlus className="w-4 h-4 text-[#C59B27]" />
                <span>
                  {saving
                    ? 'جاري الحفظ...'
                    : editingSupervisor
                      ? 'حفظ تعديلات المعاون والصلاحيات'
                      : 'إنشاء حساب المعاون الإداري'}
                </span>
              </button>
            </div>
          </form>

          <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
            {supervisorsAndOwner.map((u) => {
              const activePermLabels = (Object.keys(PERMISSION_LABELS) as Array<keyof AdminPermissions>)
                .filter((k) =>
                  k === 'deleteTeachers'
                    ? canDeleteTeacherAccount(u)
                    : Boolean(u.permissions?.[k])
                )
                .map((k) => PERMISSION_LABELS[k]);
              return (
                <div
                  key={u.id}
                  className="px-4 py-3.5 flex flex-wrap items-start justify-between gap-3 text-sm bg-white"
                >
                  <div className="space-y-1.5 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-[#0B1F3A]">{u.fullName}</span>
                      <span dir="ltr" className="font-mono text-xs text-[#1E4E8C] bg-slate-100 px-2 py-0.5 rounded">
                        {u.username}
                      </span>
                      <span className="text-xs font-semibold text-slate-600">
                        {u.role === 'owner' ? 'المدير' : 'معاون / مشرف إداري'}
                      </span>
                      <span
                        className={`text-[11px] font-bold px-2 py-0.5 rounded ${
                          u.isActive
                            ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                            : 'bg-rose-50 text-rose-700 border border-rose-200'
                        }`}
                      >
                        {u.isActive ? 'نشط' : 'معطل'}
                      </span>
                    </div>
                    {u.role !== 'owner' && (
                      <div className="flex flex-wrap gap-1.5">
                        {activePermLabels.length === 0 ? (
                          <span className="text-[11px] text-amber-700">بدون صلاحيات مفعّلة</span>
                        ) : (
                          activePermLabels.map((lbl) => (
                            <span
                              key={lbl}
                              className="px-2 py-0.5 rounded bg-slate-100 border border-slate-200 text-[11px] font-semibold text-slate-700"
                            >
                              {lbl}
                            </span>
                          ))
                        )}
                      </div>
                    )}
                  </div>
                  {u.role !== 'owner' && (
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => startEditSupervisor(u)}
                        className="min-h-[36px] inline-flex items-center gap-1 px-3 py-1.5 text-xs font-bold bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white rounded-lg cursor-pointer"
                      >
                        <Pencil className="w-3.5 h-3.5 text-[#C59B27]" />
                        <span>تعديل الصلاحيات</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleToggleUserActive(u)}
                        className="min-h-[36px] px-3 py-1.5 text-xs font-bold bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
                      >
                        {u.isActive ? 'تعطيل' : 'تنشيط'}
                      </button>
                      {confirmDeleteId === u.id ? (
                        <div className="flex items-center gap-1 bg-rose-50 border border-rose-200 rounded-lg px-2 py-1">
                          <button
                            type="button"
                            onClick={() => void handleDeleteUser(u)}
                            className="px-2 py-0.5 bg-rose-700 text-white text-[11px] font-bold rounded cursor-pointer"
                          >
                            حذف
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="px-2 py-0.5 bg-white border border-slate-300 text-slate-700 text-[11px] font-bold rounded cursor-pointer"
                          >
                            إلغاء
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(u.id)}
                          aria-label={`حذف المشرف ${u.username}`}
                          className="min-h-[36px] p-1.5 text-rose-600 hover:bg-rose-50 rounded-lg cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}
      <ValidationOverrideAuditModal
        isOpen={showAuditModal}
        onClose={() => setShowAuditModal(false)}
        selectedYearId={selectedYearId}
        filterEntityType="teacher_assignment"
      />
    </div>
  );
}
