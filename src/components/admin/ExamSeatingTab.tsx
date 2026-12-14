import { useEffect, useMemo, useState } from 'react';
import {
  Armchair,
  Building2,
  Map as MapIcon,
  Printer,
  Users,
} from 'lucide-react';
import {
  buildHallSeatingStats,
  EXAM_SEATING_EXAM_KIND_LABELS,
  EXAM_SEATING_EXAM_SHORT_LABELS,
} from '../../lib/examSeatingRules.ts';
import {
  buildExamSeatingPlanId,
  createInitialExamSeatingPlan,
  subscribeToExamHallTemplates,
  subscribeToExamSeatAssignments,
  subscribeToExamSeatingPlans,
} from '../../lib/examSeatingService.ts';
import type {
  AdminUser,
  ExamHallTemplate,
  ExamSeatAssignment,
  ExamSeatingExamKind,
  ExamSeatingPlan,
  SchoolClass,
  SchoolSettings,
  Section,
  Student,
} from '../../types/school.ts';
import { ExamHallDesigner } from './ExamHallDesigner.tsx';
import { ExamHallMapView, type ExamHallMapHeaderInfo } from './ExamHallMapView.tsx';
import { ExamSeatingDistributor } from './ExamSeatingDistributor.tsx';
import { ExamSeatingPrintCenter } from './ExamSeatingPrintCenter.tsx';

type SeatingWorkspaceTab = 'distributor' | 'maps' | 'designer' | 'print';

interface ExamSeatingTabProps {
  currentAdmin: AdminUser;
  classes: SchoolClass[];
  sections: Section[];
  students: Student[];
  selectedYearId: number | null;
  settings: SchoolSettings;
}

export function ExamSeatingTab({
  currentAdmin,
  classes,
  sections,
  students,
  selectedYearId,
  settings,
}: ExamSeatingTabProps) {
  const effectiveYearId = selectedYearId ?? 1;
  const isManager = currentAdmin.role === 'owner' || currentAdmin.role === 'supervisor';
  const canManage = isManager || Boolean(currentAdmin.permissions?.manageSchedules);

  const [workspaceTab, setWorkspaceTab] = useState<SeatingWorkspaceTab>('distributor');
  const [examKind, setExamKind] = useState<ExamSeatingExamKind>('midyear');

  const [hallTemplates, setHallTemplates] = useState<ExamHallTemplate[]>([]);
  const [plans, setPlans] = useState<ExamSeatingPlan[]>([]);
  const [allAssignments, setAllAssignments] = useState<ExamSeatAssignment[]>([]);

  useEffect(() => {
    const u1 = subscribeToExamHallTemplates(setHallTemplates);
    const u2 = subscribeToExamSeatingPlans(setPlans);
    const u3 = subscribeToExamSeatAssignments(setAllAssignments);
    return () => {
      u1();
      u2();
      u3();
    };
  }, []);

  const targetPlanId = buildExamSeatingPlanId(effectiveYearId, examKind);

  const activePlan = useMemo(() => {
    const existing = plans.find((p) => p.id === targetPlanId);
    if (existing) return existing;
    return createInitialExamSeatingPlan({
      academicYearId: effectiveYearId,
      examKind,
      classes,
      halls: hallTemplates,
      actor: currentAdmin,
      nowIso: '1970-01-01T00:00:00.000Z',
    });
  }, [classes, currentAdmin, effectiveYearId, examKind, hallTemplates, plans, targetPlanId]);

  const activePlanAssignments = useMemo(
    () => allAssignments.filter((a) => a.planId === activePlan.id),
    [activePlan.id, allAssignments]
  );

  const participatingHalls = useMemo(
    () =>
      activePlan.participatingHallIds
        .map((id) => activePlan.hallSnapshots[id])
        .filter((h): h is ExamHallTemplate => Boolean(h)),
    [activePlan.hallSnapshots, activePlan.participatingHallIds]
  );

  const mapHeader = useMemo<ExamHallMapHeaderInfo>(
    () => ({
      schoolName: settings.schoolName,
      emblemUrl: settings.emblemUrl,
      examTitle: EXAM_SEATING_EXAM_SHORT_LABELS[examKind] || activePlan.examTitle,
      academicYear: settings.academicYear,
    }),
    [activePlan.examTitle, examKind, settings.academicYear, settings.emblemUrl, settings.schoolName]
  );

  const tabs: Array<{
    id: SeatingWorkspaceTab;
    label: string;
    icon: typeof Users;
  }> = [
    { id: 'distributor', label: 'التوزيع وأرقام الجلوس', icon: Users },
    { id: 'maps', label: 'خرائط القاعات', icon: MapIcon },
    { id: 'designer', label: 'مصمم القاعات', icon: Building2 },
    { id: 'print', label: 'طباعة الخرائط والكشوف', icon: Printer },
  ];

  return (
    <div className="space-y-4">
      {/* Header & Workspace Switcher */}
      <section className="no-print bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-3 shadow-xs">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-11 h-11 rounded-xl bg-[#0B1F3A] text-[#C59B27] flex items-center justify-center shrink-0">
            <Armchair className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h2 className="font-display text-base sm:text-lg font-extrabold text-[#0B1F3A] dark:text-white truncate">
              نظام إدارة وتوزيع أماكن الجلوس الامتحانية
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              نصف السنة (الرابع، الخامس، السادس) والامتحان النهائي (الرابع والخامس فقط).
            </p>
          </div>
        </div>

        <div
          role="tablist"
          aria-label="أقسام نظام أماكن الجلوس"
          className="inline-flex flex-wrap items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
        >
          {tabs.map((t) => {
            const Icon = t.icon;
            const active = workspaceTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setWorkspaceTab(t.id)}
                className={`min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-extrabold cursor-pointer transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-[#0B1F3A] text-white shadow-xs'
                    : 'text-[#0B1F3A] dark:text-slate-200 hover:bg-white dark:hover:bg-slate-700'
                }`}
              >
                <Icon className={`w-3.5 h-3.5 ${active ? 'text-[#C59B27]' : ''}`} />
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>
      </section>

      {workspaceTab === 'distributor' && (
        <ExamSeatingDistributor
          currentAdmin={currentAdmin}
          canManage={canManage}
          effectiveYearId={effectiveYearId}
          examKind={examKind}
          onChangeExamKind={setExamKind}
          classes={classes}
          sections={sections}
          students={students}
          hallTemplates={hallTemplates}
          activePlan={activePlan}
          planAssignments={activePlanAssignments}
        />
      )}

      {workspaceTab === 'designer' && (
        <ExamHallDesigner
          currentAdmin={currentAdmin}
          halls={hallTemplates}
          canManage={canManage}
        />
      )}

      {workspaceTab === 'maps' && (
        <div className="space-y-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex flex-wrap p-1 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 gap-1">
              {(['midyear', 'final'] as ExamSeatingExamKind[]).map((kind) => (
                <button
                  key={kind}
                  type="button"
                  onClick={() => setExamKind(kind)}
                  className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-extrabold cursor-pointer ${
                    examKind === kind
                      ? 'bg-[#0B1F3A] text-white'
                      : 'text-[#0B1F3A] dark:text-slate-200 hover:bg-white'
                  }`}
                >
                  {EXAM_SEATING_EXAM_KIND_LABELS[kind]}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => setWorkspaceTab('print')}
              className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-[#C59B27] hover:bg-[#b58c1f] text-[#0B1F3A] text-xs font-extrabold cursor-pointer"
            >
              <Printer className="w-4 h-4" />
              <span>طباعة الخرائط (قطاعين / صفحة A4)</span>
            </button>
          </div>

          {participatingHalls.length === 0 ? (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-8 text-center text-xs sm:text-sm font-bold text-slate-500">
              لا توجد قاعات مرتبطة بهذا الامتحان بعد. أضف القاعات من تبويب «التوزيع وأرقام الجلوس».
            </div>
          ) : (
            participatingHalls.map((hall) => {
              const hallAssignments = activePlanAssignments.filter((a) => a.hallId === hall.id);
              const stats = buildHallSeatingStats(hall, hallAssignments);
              return (
                <section
                  key={hall.id}
                  className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 space-y-3 shadow-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100 dark:border-slate-800">
                    <div>
                      <h3 className="font-display text-base font-extrabold text-[#0B1F3A] dark:text-white">
                        {hall.name} {hall.code ? `(${hall.code})` : ''}
                      </h3>
                      <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                        الموزعون: {stats.occupiedSeats} / {stats.totalSeats} (الشاغر:{' '}
                        {stats.vacantSeats})
                        {stats.byClass.length > 0
                          ? ` — ${stats.byClass.map((bc) => `${bc.className}: ${bc.count}`).join(' | ')}`
                          : ''}
                      </p>
                    </div>
                  </div>
                  <ExamHallMapView
                    hall={hall}
                    mode="admin_seating"
                    assignments={hallAssignments}
                    mapHeader={mapHeader}
                  />
                </section>
              );
            })
          )}
        </div>
      )}

      {workspaceTab === 'print' && (
        <div className="space-y-4">
          <div className="no-print bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-3 flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex flex-wrap p-1 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 gap-1">
              {(['midyear', 'final'] as ExamSeatingExamKind[]).map((kind) => (
                <button
                  key={kind}
                  type="button"
                  onClick={() => setExamKind(kind)}
                  className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-extrabold cursor-pointer ${
                    examKind === kind
                      ? 'bg-[#0B1F3A] text-white'
                      : 'text-[#0B1F3A] dark:text-slate-200 hover:bg-white'
                  }`}
                >
                  {EXAM_SEATING_EXAM_KIND_LABELS[kind]}
                </button>
              ))}
            </div>
          </div>

          <ExamSeatingPrintCenter
            plan={activePlan}
            assignments={activePlanAssignments}
            settings={settings}
          />
        </div>
      )}
    </div>
  );
}
