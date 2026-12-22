import { useEffect, useState } from 'react';
import {
  Armchair,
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
import { TopSubTabsBar, type SubTabItem } from '../ui/TopSubTabsBar.tsx';
import { ControlTab } from './ControlTab.tsx';
import { DailyEvaluationTab } from './DailyEvaluationTab.tsx';
import { ExamSeatingTab } from './ExamSeatingTab.tsx';
import { GradesTab } from './GradesTab.tsx';
import { GroupResultsTab } from './GroupResultsTab.tsx';
import { ObjectionsTab } from './ObjectionsTab.tsx';

export type GradesHubSubTab =
  | 'control'
  | 'grades'
  | 'daily_evaluation'
  | 'group_results'
  | 'exam_seating'
  | 'objections';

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
  onPendingObjectionsChange?: (count: number) => void;
  onSubTabChange?: (sub: GradesHubSubTab) => void;
  onChanged: () => void;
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
    : initialSubTab || (canManageControl ? 'control' : 'grades');

  const [subTab, setSubTab] = useState<GradesHubSubTab>(defaultTab);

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
  };

  const tabs: Array<SubTabItem<GradesHubSubTab> & { visible: boolean }> = [
    {
      id: 'control',
      label: 'الكنترول',
      icon: QrCode,
      visible: canManageControl,
    },
    {
      id: 'grades',
      label: 'الدرجات',
      icon: FileSpreadsheet,
      visible: true,
    },
    {
      id: 'daily_evaluation',
      label: 'التقييم اليومي',
      icon: ClipboardCheck,
      visible: isTeacher || currentAdmin.role === 'owner' || currentAdmin.role === 'supervisor',
    },
    {
      id: 'group_results',
      label: isTeacher ? 'قوائم النتائج والطباعة' : 'قوائم الطلاب والبطاقات',
      icon: Layers,
      visible: true,
    },
    {
      id: 'exam_seating',
      label: 'أماكن الجلوس',
      icon: Armchair,
      visible: !isTeacher && Boolean(settings),
    },
    {
      id: 'objections',
      label: 'الاعتراضات',
      icon: MessageSquareWarning,
      visible: canViewObjections,
      badge: pendingObjectionsCount > 0 ? pendingObjectionsCount : undefined,
    },
  ];

  const visibleTabs = tabs.filter((t) => t.visible);

  return (
    <div className="space-y-4">
      <TopSubTabsBar
        tabs={visibleTabs}
        activeId={subTab}
        onSelect={handleSelectSubTab}
        ariaLabel="أقسام منظومة الدرجات"
        testId="grades-subtabs-bar"
      />

      <div key={subTab} className="panel-enter">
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

        {subTab === 'exam_seating' && !isTeacher && settings && (
          <ExamSeatingTab
            currentAdmin={currentAdmin}
            classes={classes}
            sections={sections}
            students={students}
            selectedYearId={selectedYearId}
            settings={settings}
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
    </div>
  );
}
