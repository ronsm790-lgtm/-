import { useEffect, useState } from 'react';
import {
  Armchair,
  ClipboardCheck,
  FileSpreadsheet,
  GraduationCap,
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
  | 'daily_evaluation'
  | 'voice'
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
        : initialSubTab === 'voice' && !teacherArchiveReadOnly
          ? 'voice'
          : 'grades'
    : initialSubTab || (canManageControl ? 'control' : 'grades');

  const [subTab, setSubTab] = useState<GradesHubSubTab>(defaultTab);

  useEffect(() => {
    if (teacherArchiveReadOnly && subTab === 'voice') {
      setSubTab('grades');
    }
  }, [teacherArchiveReadOnly, subTab]);

  useEffect(() => {
    if (initialSubTab) {
      if (
        isTeacher &&
        ((initialSubTab !== 'grades' &&
          initialSubTab !== 'daily_evaluation' &&
          initialSubTab !== 'group_results' &&
          initialSubTab !== 'voice') ||
          (teacherArchiveReadOnly && initialSubTab === 'voice'))
      ) {
        setSubTab('grades');
      } else {
        setSubTab(initialSubTab);
      }
    }
  }, [initialSubTab, isTeacher, teacherArchiveReadOnly]);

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
      id: 'daily_evaluation',
      label: 'التقييم اليومي',
      icon: ClipboardCheck,
      visible: isTeacher || currentAdmin.role === 'owner' || currentAdmin.role === 'supervisor',
    },
    {
      id: 'voice',
      label: 'الإدخال الصوتي',
      icon: Mic,
      visible: !teacherArchiveReadOnly && (canEditGrades || isTeacher),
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
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3 sm:p-4 flex flex-col gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-9 h-9 rounded-lg bg-[#0B1F3A] text-[#C59B27] flex items-center justify-center shrink-0">
            <GraduationCap className="w-4 h-4" />
          </div>
          <h2 className="font-display text-base sm:text-lg font-extrabold text-[#0B1F3A] dark:text-white">
            منظومة الدرجات والكنترول
          </h2>
        </div>

        <div
          className="inline-flex flex-wrap items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 w-fit max-w-full"
          role="tablist"
          aria-label="أقسام منظومة الدرجات"
        >
          {visibleTabs.map((t) => {
            const Icon = t.icon;
            const active = subTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => handleSelectSubTab(t.id)}
                className={`min-h-[40px] inline-flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#0B1F3A] text-white shadow-sm'
                    : 'text-slate-700 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-700'
                }`}
              >
                <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-[#C59B27]' : 'text-slate-500 dark:text-slate-400'}`} />
                <span>{t.label}</span>
                {t.badge !== undefined && (
                  <span className="px-1.5 py-0.5 rounded-md bg-rose-600 text-white text-[10px] font-bold tabular-nums">
                    {t.badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>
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

      {subTab === 'voice' && !teacherArchiveReadOnly && (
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
