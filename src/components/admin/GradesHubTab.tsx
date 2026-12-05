import { useEffect, useState } from 'react';
import {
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
  Section,
  Subject,
} from '../../types/school.ts';
import { ControlTab } from './ControlTab.tsx';
import { GradesTab } from './GradesTab.tsx';
import { GroupResultsTab } from './GroupResultsTab.tsx';
import { ObjectionsTab } from './ObjectionsTab.tsx';
import { SectionIconBadge } from './SectionIconBadge.tsx';
import { VoiceGradeWorkspace } from './VoiceGradeWorkspace.tsx';

export type GradesHubSubTab = 'control' | 'grades' | 'voice' | 'group_results' | 'objections';

interface GradesHubTabProps {
  currentAdmin: AdminUser;
  classes: SchoolClass[];
  sections: Section[];
  subjects: Subject[];
  exams: Exam[];
  selectedYearId: number | null;
  selectedYear: AcademicYear | null;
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
  selectedYearId,
  selectedYear,
  syncVersion = 0,
  initialSubTab,
  pendingObjectionsCount = 0,
  onPendingObjectionsChange,
  onSubTabChange,
  onChanged,
}: GradesHubTabProps) {
  const isTeacher = currentAdmin.role === 'teacher';
  const canEditGrades = currentAdmin.role === 'owner' || currentAdmin.permissions.manageGrades;
  const canPublishGrades = currentAdmin.role === 'owner' || currentAdmin.permissions.publishGrades;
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
    ? initialSubTab === 'voice'
      ? 'voice'
      : 'grades'
    : initialSubTab || (canManageControl ? 'control' : 'grades');

  const [subTab, setSubTab] = useState<GradesHubSubTab>(defaultTab);

  useEffect(() => {
    if (initialSubTab) {
      if (isTeacher && initialSubTab !== 'grades' && initialSubTab !== 'voice') {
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
      visible: canEditGrades || isTeacher,
    },
    {
      id: 'group_results',
      label: 'قوائم الطلاب والبطاقات',
      icon: Layers,
      visible: !isTeacher,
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
      <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <SectionIconBadge icon={GraduationCap} tone="navy" />
          <div>
            <h2 className="font-display text-lg font-bold text-[#0B1F3A]">
              منظومة الدرجات الشاملة والكنترول
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              إدارة موحدة للكنترول الورقي والباركود، رصد الدرجات اليدوي والصوتي، قوائم النتائج، والاعتراضات.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="أقسام منظومة الدرجات">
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
                className={`min-h-[42px] inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-bold border transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#0B1F3A] text-white border-[#0B1F3A]'
                    : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                }`}
              >
                <Icon className={`w-4 h-4 sm:w-5 sm:h-5 ${active ? 'text-[#C59B27]' : 'text-slate-600'}`} />
                <span>{t.label}</span>
                {t.badge !== undefined && (
                  <span className="px-1.5 py-0.5 rounded bg-rose-600 text-white text-[10px] font-bold tabular-nums">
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

      {subTab === 'voice' && (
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

      {subTab === 'group_results' && !isTeacher && (
        <GroupResultsTab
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
