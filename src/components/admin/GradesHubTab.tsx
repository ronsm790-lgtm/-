import { useEffect, useState } from 'react';
import {
  ClipboardCheck,
  FileSpreadsheet,
  Layers,
  MessageSquareWarning,
  QrCode,
} from 'lucide-react';
import type {
  AcademicYear,
  AdminUser,
  Exam,
  SchoolClass,
  SchoolSettings,
  Section,
  Student,
  Subject,
} from '../../types/school.ts';
import { ControlTab } from './ControlTab.tsx';
import { DailyEvaluationTab } from './DailyEvaluationTab.tsx';
import { GradesTab } from './GradesTab.tsx';
import { GroupResultsTab } from './GroupResultsTab.tsx';
import { ObjectionsTab } from './ObjectionsTab.tsx';
import {
  FocusedSubSectionBar,
  SubSectionHubGrid,
  type SubSectionHubItem,
} from './FocusedSubSectionLayout.tsx';
import type { IconBadgeTone } from './SectionIconBadge.tsx';

export type GradesHubSubTab =
  | 'control'
  | 'grades'
  | 'daily_evaluation'
  | 'group_results'
  | 'objections';

export interface GradesSubTabMeta {
  id: GradesHubSubTab;
  label: string;
  description: string;
  icon: typeof QrCode;
  tone: IconBadgeTone;
}

export const GRADES_SUBTAB_META: Record<GradesHubSubTab, GradesSubTabMeta> = {
  grades: {
    id: 'grades',
    label: 'الدرجات والنتائج',
    description: 'رصد الدرجات اليدوي وExcel، السعي، الإعفاء، الدرجة النهائية، والنشر',
    icon: FileSpreadsheet,
    tone: 'navy',
  },
  control: {
    id: 'control',
    label: 'الكنترول',
    description: 'مسح الباركود، رصد امتحانات نصف السنة والنهائي، ونشر النتائج',
    icon: QrCode,
    tone: 'blue',
  },
  daily_evaluation: {
    id: 'daily_evaluation',
    label: 'التقييم اليومي',
    description: 'إدارة التحاضير والمعايير العامة واحتساب الخلاصة الشهرية',
    icon: ClipboardCheck,
    tone: 'emerald',
  },
  group_results: {
    id: 'group_results',
    label: 'البطاقات والقوائم',
    description: 'عرض وطباعة بطاقات الدرجات وقوائم النتائج الجماعية للصفوف',
    icon: Layers,
    tone: 'gold',
  },
  objections: {
    id: 'objections',
    label: 'الاعتراضات',
    description: 'مراجعة اعتراضات الطلبة على الدرجات ومعالجتها وإشعارهم بالنتيجة',
    icon: MessageSquareWarning,
    tone: 'rose',
  },
};

interface GradesHubTabProps {
  currentAdmin: AdminUser;
  classes: SchoolClass[];
  sections: Section[];
  subjects: Subject[];
  exams: Exam[];
  students?: Student[];
  settings?: SchoolSettings;
  selectedYearId: number | null;
  selectedYear: AcademicYear | null;
  isReadOnlyArchiveYear?: boolean;
  syncVersion?: number;
  initialSubTab?: GradesHubSubTab;
  pendingObjectionsCount?: number;
  focused?: boolean;
  hideFocusedBar?: boolean;
  onFocusedChange?: (focused: boolean) => void;
  onPendingObjectionsChange?: (count: number) => void;
  onSubTabChange?: (sub: GradesHubSubTab) => void;
  onChanged: (opts?: { silent?: boolean }) => void;
}

export function GradesHubTab({
  currentAdmin,
  classes,
  sections,
  subjects,
  exams,
  students = [],
  settings,
  selectedYearId,
  selectedYear,
  isReadOnlyArchiveYear = false,
  syncVersion = 0,
  initialSubTab,
  pendingObjectionsCount = 0,
  focused,
  hideFocusedBar = false,
  onFocusedChange,
  onPendingObjectionsChange,
  onSubTabChange,
  onChanged,
}: GradesHubTabProps) {
  const isTeacher = currentAdmin.role === 'teacher';
  const teacherArchiveReadOnly = isTeacher && Boolean(isReadOnlyArchiveYear);
  const canEditGrades =
    !teacherArchiveReadOnly &&
    (currentAdmin.role === 'owner' || currentAdmin.permissions.manageGrades);
  const canPublishGrades =
    !teacherArchiveReadOnly &&
    (currentAdmin.role === 'owner' || currentAdmin.permissions.publishGrades);
  const canManageControl =
    !isTeacher &&
    (currentAdmin.role === 'owner' ||
      currentAdmin.permissions.publishGrades ||
      currentAdmin.permissions.manageGrades ||
      currentAdmin.permissions.manageStructure);
  const canViewObjections =
    !isTeacher &&
    (currentAdmin.role === 'owner' ||
      currentAdmin.permissions.manageAnnouncements ||
      currentAdmin.permissions.manageGrades);

  const defaultTab: GradesHubSubTab = isTeacher
    ? initialSubTab === 'daily_evaluation'
      ? 'daily_evaluation'
      : initialSubTab === 'group_results'
        ? 'group_results'
        : 'grades'
    : initialSubTab || 'grades';

  const [subTab, setSubTab] = useState<GradesHubSubTab>(defaultTab);
  const [internalFocused, setInternalFocused] = useState<boolean>(false);
  const isFocused = focused !== undefined ? focused : internalFocused;

  const setFocused = (next: boolean) => {
    if (onFocusedChange) {
      onFocusedChange(next);
    } else {
      setInternalFocused(next);
    }
  };

  useEffect(() => {
    if (initialSubTab) {
      if (
        isTeacher &&
        initialSubTab !== 'grades' &&
        initialSubTab !== 'daily_evaluation' &&
        initialSubTab !== 'group_results'
      ) {
        setSubTab('grades');
      } else {
        setSubTab(initialSubTab);
      }
    }
  }, [initialSubTab, isTeacher]);

  const handleSelectSubTab = (next: GradesHubSubTab) => {
    setSubTab(next);
    onSubTabChange?.(next);
    setFocused(true);
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  };

  const tabs: Array<SubSectionHubItem<GradesHubSubTab> & { visible: boolean }> = [
    {
      ...GRADES_SUBTAB_META.grades,
      visible: true,
      highlight: true,
    },
    {
      ...GRADES_SUBTAB_META.control,
      visible: canManageControl,
    },
    {
      ...GRADES_SUBTAB_META.daily_evaluation,
      visible: isTeacher || currentAdmin.role === 'owner' || currentAdmin.role === 'supervisor',
    },
    {
      ...GRADES_SUBTAB_META.group_results,
      visible: true,
    },
    {
      ...GRADES_SUBTAB_META.objections,
      visible: canViewObjections,
      badge: pendingObjectionsCount > 0 ? pendingObjectionsCount : undefined,
    },
  ];

  const visibleTabs = tabs.filter((t) => t.visible);

  if (!isFocused) {
    return (
      <SubSectionHubGrid
        title="أقسام الدرجات والتحصيل الدراسي"
        subtitle="اختر قسماً فرعياً لفتحه منفرداً على كامل الشاشة"
        ariaLabel="أقسام الدرجات"
        testIdPrefix="grades-hub-card"
        items={visibleTabs}
        selectedId={subTab}
        onSelect={handleSelectSubTab}
      />
    );
  }

  const activeMeta = GRADES_SUBTAB_META[subTab] || GRADES_SUBTAB_META.grades;
  const activeBadge =
    subTab === 'objections' && pendingObjectionsCount > 0
      ? pendingObjectionsCount
      : undefined;

  return (
    <div className="space-y-3">
      {!hideFocusedBar && (
        <FocusedSubSectionBar
          backLabel="أقسام الدرجات"
          onBack={() => {
            setFocused(false);
            window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
          }}
          title={activeMeta.label}
          parentLabel="الدرجات والتحصيل الدراسي"
          icon={activeMeta.icon}
          tone={activeMeta.tone}
          badge={activeBadge}
          backBadge={subTab !== 'objections' ? pendingObjectionsCount : undefined}
          testId="grades-focused-back"
        />
      )}

      {subTab === 'control' && canManageControl && (
        <ControlTab
          classes={classes}
          sections={sections}
          subjects={subjects}
          exams={exams}
          selectedYearId={selectedYearId}
          canPublish={canPublishGrades}
          onChanged={onChanged}
        />
      )}

      {subTab === 'grades' && (
        <GradesTab
          admin={currentAdmin}
          classes={classes}
          sections={sections}
          subjects={subjects}
          exams={exams}
          students={students}
          settings={settings}
          selectedYearId={selectedYearId}
          selectedYear={selectedYear}
          canEdit={canEditGrades}
          canPublish={canPublishGrades}
          syncVersion={syncVersion}
          onChanged={onChanged}
        />
      )}

      {subTab === 'daily_evaluation' && (
        <DailyEvaluationTab
          currentAdmin={currentAdmin}
          classes={classes}
          sections={sections}
          subjects={subjects}
          students={students}
          selectedYearId={selectedYearId}
          selectedYearLabel={selectedYear?.name}
          readOnly={teacherArchiveReadOnly}
        />
      )}

      {subTab === 'group_results' && (
        <GroupResultsTab
          currentAdmin={currentAdmin}
          selectedYearId={selectedYearId}
          classes={classes}
          sections={sections}
          subjects={subjects}
          exams={exams}
        />
      )}

      {subTab === 'objections' && canViewObjections && (
        <ObjectionsTab
          currentAdmin={currentAdmin}
          selectedYearId={selectedYearId}
          canManage={canEditGrades || currentAdmin.permissions.manageAnnouncements}
          canPublish={canPublishGrades}
          onChanged={onChanged}
          onPendingCountChanged={onPendingObjectionsChange}
        />
      )}
    </div>
  );
}
