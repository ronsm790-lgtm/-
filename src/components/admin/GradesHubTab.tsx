import { useEffect, useState } from 'react';
import {
  Armchair,
  ClipboardCheck,
  FileSpreadsheet,
  Layers,
  MessageSquareWarning,
  Mic,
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
import { ExamSeatingTab } from './ExamSeatingTab.tsx';
import { GradesTab } from './GradesTab.tsx';
import { GroupResultsTab } from './GroupResultsTab.tsx';
import { ObjectionsTab } from './ObjectionsTab.tsx';
import { VoiceGradeWorkspace } from './VoiceGradeWorkspace.tsx';

export type GradesHubSubTab =
  | 'control'
  | 'grades'
  | 'voice'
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
        : initialSubTab === 'voice'
          ? 'voice'
          : 'grades'
    : initialSubTab || (canManageControl ? 'control' : 'grades');

  const [subTab, setSubTab] = useState<GradesHubSubTab>(defaultTab);

  useEffect(() => {
    if (initialSubTab) {
      if (
        isTeacher &&
        initialSubTab !== 'grades' &&
        initialSubTab !== 'voice' &&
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

  const tabs: Array<{
    id: GradesHubSubTab;
    label: string;
    icon: typeof QrCode;
    visible: boolean;
    badge?: number;
  }> = [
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
      id: 'voice',
      label: 'الإدخال الصوتي',
      icon: Mic,
      visible: canEditGrades,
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
      <div className="no-print bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-2 flex flex-wrap gap-2">
        {visibleTabs.map((tab) => {
          const Icon = tab.icon;
          const active = subTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => handleSelectSubTab(tab.id)}
              className={`min-h-[42px] inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs sm:text-sm font-bold cursor-pointer transition-colors ${
                active
                  ? 'bg-[#0B1F3A] text-white'
                  : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700'
              }`}
            >
              <Icon className={`w-4 h-4 ${active ? 'text-[#E3B946]' : 'text-[#1E4E8C] dark:text-[#E3B946]'}`} />
              <span>{tab.label}</span>
              {tab.badge !== undefined && tab.badge > 0 && (
                <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-rose-600 text-white text-[10px] font-bold flex items-center justify-center tabular-nums">
                  {tab.badge}
                </span>
              )}
            </button>
          );
        })}
      </div>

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

      {subTab === 'voice' && canEditGrades && (
        <VoiceGradeWorkspace
          currentAdmin={currentAdmin}
          classes={classes}
          sections={sections}
          subjects={subjects}
          exams={exams}
          selectedYearId={selectedYearId}
          canPublish={canPublishGrades}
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
  );
}
