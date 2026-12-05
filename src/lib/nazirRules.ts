import {
  evaluateIraqiExemptions,
  roundIraqiHalfUp,
  type IraqiExemptionRuleConfig,
} from './gradeRules.ts';
import type {
  AdminPermissions,
  AdminRole,
  IraqiCardRow,
  Subject,
  TeacherAssignment,
} from '../types/school.ts';

export type NazirAllowedRole = 'student' | 'teacher' | 'owner' | 'supervisor';

export const DEFAULT_IRAQI_EXEMPTION_RULES: IraqiExemptionRuleConfig = {
  individualMin: 90,
  minSubject: 75,
  generalMinAvg: 75,
};

export function isNazirAllowedRole(role: unknown): role is NazirAllowedRole {
  return (
    role === 'student' ||
    role === 'teacher' ||
    role === 'owner' ||
    role === 'supervisor'
  );
}

export function mapAdminToNazirRole(role: AdminRole): 'teacher' | 'owner' | 'supervisor' {
  if (role === 'owner') return 'owner';
  if (role === 'supervisor') return 'supervisor';
  return 'teacher';
}

export interface NazirSubjectExemptionDetail {
  subjectId: number;
  subjectName: string;
  annualEffort: number | null;
  derivedFromSemesters: boolean;
  sem1Average: number | null;
  midyear: number | null;
  sem2Average: number | null;
  individualQualified: boolean | null;
  marksNeededForIndividual: number | null;
  minSem2NeededForIndividual: number | null;
  impossibleIndividualViaSem2Only: boolean;
  maxPossibleAnnualEffortIfSem2Is100: number | null;
  meetsGeneralSubjectFloor: boolean | null;
  marksNeededForGeneralFloor: number | null;
  minSem2NeededForGeneralFloor: number | null;
  isExplicitlyExemptInCard: boolean;
}

export interface NazirStudentExemptionAnalysis {
  isMinisterial: boolean;
  rules: IraqiExemptionRuleConfig;
  subjectCount: number;
  completedSubjectsCount: number;
  missingAnnualEffortSubjects: string[];
  incomplete: boolean;
  currentAnnualTotal: number | null;
  currentAnnualAverage: number | null;
  requiredGeneralTotal: number;
  generalExemptionStatus:
    | 'ministerial_not_applicable'
    | 'qualified'
    | 'not_qualified'
    | 'incomplete';
  totalMarksNeededForGeneralAvg: number | null;
  sumOfSubjectFloorDeficits: number | null;
  minimumTotalMarksNeededForGeneral: number | null;
  individualExemptSubjects: string[];
  closestToIndividualSubject: {
    subjectName: string;
    annualEffort: number;
    marksNeeded: number;
  } | null;
  subjects: NazirSubjectExemptionDetail[];
  summaryArabic: string;
}

function minSem2NeededForTargetAnnual(
  sem1Average: number,
  midyear: number,
  targetRoundedAnnual: number
): number {
  // roundIraqiHalfUp((sem1 + mid + sem2) / 3) >= target <=> (sem1 + mid + sem2) / 3 >= target - 0.5
  const thresholdSum = 3 * (targetRoundedAnnual - 0.5);
  return Math.max(0, Math.ceil(thresholdSum - sem1Average - midyear - 1e-9));
}

export function computeStudentExemptionNeeds(params: {
  iraqiRows: IraqiCardRow[];
  isMinisterial: boolean;
  rules?: IraqiExemptionRuleConfig;
}): NazirStudentExemptionAnalysis {
  const rules: IraqiExemptionRuleConfig = {
    individualMin: Number.isFinite(params.rules?.individualMin)
      ? Number(params.rules?.individualMin)
      : DEFAULT_IRAQI_EXEMPTION_RULES.individualMin,
    minSubject: Number.isFinite(params.rules?.minSubject)
      ? Number(params.rules?.minSubject)
      : DEFAULT_IRAQI_EXEMPTION_RULES.minSubject,
    generalMinAvg: Number.isFinite(params.rules?.generalMinAvg)
      ? Number(params.rules?.generalMinAvg)
      : DEFAULT_IRAQI_EXEMPTION_RULES.generalMinAvg,
  };

  const rows = params.iraqiRows || [];
  const requiredGeneralTotal = Math.ceil(rules.generalMinAvg * rows.length - 1e-9);

  if (params.isMinisterial) {
    return {
      isMinisterial: true,
      rules,
      subjectCount: rows.length,
      completedSubjectsCount: 0,
      missingAnnualEffortSubjects: [],
      incomplete: false,
      currentAnnualTotal: null,
      currentAnnualAverage: null,
      requiredGeneralTotal: 0,
      generalExemptionStatus: 'ministerial_not_applicable',
      totalMarksNeededForGeneralAvg: null,
      sumOfSubjectFloorDeficits: null,
      minimumTotalMarksNeededForGeneral: null,
      individualExemptSubjects: [],
      closestToIndividualSubject: null,
      subjects: [],
      summaryArabic:
        'الصف السادس الإعدادي مرحلة وزارية لا يُطبق فيها نظام الإعفاء العام أو الفردي، بل يعتمد على نظام التأهل للامتحان الوزاري.',
    };
  }

  if (rows.length === 0) {
    return {
      isMinisterial: false,
      rules,
      subjectCount: 0,
      completedSubjectsCount: 0,
      missingAnnualEffortSubjects: [],
      incomplete: true,
      currentAnnualTotal: null,
      currentAnnualAverage: null,
      requiredGeneralTotal: 0,
      generalExemptionStatus: 'incomplete',
      totalMarksNeededForGeneralAvg: null,
      sumOfSubjectFloorDeficits: null,
      minimumTotalMarksNeededForGeneral: null,
      individualExemptSubjects: [],
      closestToIndividualSubject: null,
      subjects: [],
      summaryArabic:
        'لا توجد درجات منشورة كافية حتى الآن لحساب الإعفاء العام أو الفردي.',
    };
  }

  const annualEffortBySubjectId = new Map<number, number>();
  const subjectsList: Subject[] = rows.map((r, idx) => ({
    id: r.subjectId,
    academicYearId: 1,
    name: r.subjectName,
    maxScore: 100,
    displayOrder: idx + 1,
    classId: null,
    sectionId: null,
    isActive: true,
  }));

  const subjectDetails: NazirSubjectExemptionDetail[] = [];
  const missingAnnualEffortSubjects: string[] = [];

  for (const row of rows) {
    let effort = row.annualEffort;
    let derivedFromSemesters = false;
    if (
      effort === null &&
      row.sem1Average !== null &&
      row.midyear !== null &&
      row.sem2Average !== null
    ) {
      effort = roundIraqiHalfUp((row.sem1Average + row.midyear + row.sem2Average) / 3);
      derivedFromSemesters = true;
    }

    if (effort !== null && Number.isFinite(effort)) {
      effort = roundIraqiHalfUp(effort);
      annualEffortBySubjectId.set(row.subjectId, effort);
    } else {
      missingAnnualEffortSubjects.push(row.subjectName);
    }

    const canProjectSem2 =
      effort === null && row.sem1Average !== null && row.midyear !== null;

    const minSem2Indiv = canProjectSem2
      ? minSem2NeededForTargetAnnual(
          row.sem1Average as number,
          row.midyear as number,
          rules.individualMin
        )
      : null;

    const minSem2Floor = canProjectSem2
      ? minSem2NeededForTargetAnnual(
          row.sem1Average as number,
          row.midyear as number,
          rules.minSubject
        )
      : null;

    const maxPossibleAnnual = canProjectSem2
      ? roundIraqiHalfUp(((row.sem1Average as number) + (row.midyear as number) + 100) / 3)
      : null;

    const marksNeededForIndiv =
      effort !== null ? Math.max(0, rules.individualMin - effort) : null;
    const marksNeededForFloor =
      effort !== null ? Math.max(0, rules.minSubject - effort) : null;

    subjectDetails.push({
      subjectId: row.subjectId,
      subjectName: row.subjectName,
      annualEffort: effort,
      derivedFromSemesters,
      sem1Average: row.sem1Average,
      midyear: row.midyear,
      sem2Average: row.sem2Average,
      individualQualified:
        effort !== null
          ? effort >= rules.individualMin || Boolean(row.isIndividualExempt)
          : null,
      marksNeededForIndividual: marksNeededForIndiv,
      minSem2NeededForIndividual: minSem2Indiv,
      impossibleIndividualViaSem2Only: minSem2Indiv !== null ? minSem2Indiv > 100 : false,
      maxPossibleAnnualEffortIfSem2Is100: maxPossibleAnnual,
      meetsGeneralSubjectFloor: effort !== null ? effort >= rules.minSubject : null,
      marksNeededForGeneralFloor: marksNeededForFloor,
      minSem2NeededForGeneralFloor: minSem2Floor,
      isExplicitlyExemptInCard: Boolean(row.isIndividualExempt || row.isGeneralExempt),
    });
  }

  const officialEval = evaluateIraqiExemptions({
    isMinisterial: false,
    subjects: subjectsList,
    annualEffortBySubjectId,
    rules,
  });

  const completedEfforts = subjectDetails.filter(
    (s): s is NazirSubjectExemptionDetail & { annualEffort: number } =>
      s.annualEffort !== null
  );

  const currentAnnualTotal =
    completedEfforts.length > 0
      ? completedEfforts.reduce((acc, s) => acc + s.annualEffort, 0)
      : null;
  const currentAnnualAverage =
    completedEfforts.length > 0
      ? Math.round(((currentAnnualTotal as number) / completedEfforts.length) * 100) / 100
      : null;

  const individualExemptSubjects = subjectDetails
    .filter((s) => s.individualQualified === true)
    .map((s) => s.subjectName);

  const nearIndivCandidates = subjectDetails
    .filter(
      (s): s is NazirSubjectExemptionDetail & { annualEffort: number; marksNeededForIndividual: number } =>
        s.annualEffort !== null &&
        s.marksNeededForIndividual !== null &&
        s.marksNeededForIndividual > 0
    )
    .sort((a, b) => a.marksNeededForIndividual - b.marksNeededForIndividual);

  const closestToIndividualSubject =
    nearIndivCandidates.length > 0
      ? {
          subjectName: nearIndivCandidates[0].subjectName,
          annualEffort: nearIndivCandidates[0].annualEffort,
          marksNeeded: nearIndivCandidates[0].marksNeededForIndividual,
        }
      : null;

  if (officialEval.incomplete) {
    const projectedCount = subjectDetails.filter(
      (s) => s.minSem2NeededForIndividual !== null
    ).length;
    const summaryParts: string[] = [
      `اكتمل السعي السنوي في ${completedEfforts.length} من أصل ${rows.length} مادة.`,
      `المواد التي لم تكتمل درجات سعيها السنوي بعد: ${missingAnnualEffortSubjects.join('، ')}.`,
    ];
    if (projectedCount > 0) {
      summaryParts.push(
        `تم احتساب درجة الفصل الثاني المطلوبة للوصول إلى الإعفاء الفردي (${rules.individualMin}) أو حد الإعفاء العام (${rules.minSubject}) لكل مادة تتوفر فيها درجات الفصل الأول ونصف السنة.`
      );
    }
    return {
      isMinisterial: false,
      rules,
      subjectCount: rows.length,
      completedSubjectsCount: completedEfforts.length,
      missingAnnualEffortSubjects,
      incomplete: true,
      currentAnnualTotal,
      currentAnnualAverage,
      requiredGeneralTotal,
      generalExemptionStatus: 'incomplete',
      totalMarksNeededForGeneralAvg: null,
      sumOfSubjectFloorDeficits: null,
      minimumTotalMarksNeededForGeneral: null,
      individualExemptSubjects,
      closestToIndividualSubject,
      subjects: subjectDetails,
      summaryArabic: summaryParts.join(' '),
    };
  }

  const totalAnnual = currentAnnualTotal ?? 0;
  const totalDeficitForAvg = Math.max(0, requiredGeneralTotal - totalAnnual);
  const floorDeficitSum = subjectDetails.reduce(
    (acc, s) => acc + (s.marksNeededForGeneralFloor ?? 0),
    0
  );
  const minimumTotalMarksNeededForGeneral = Math.max(totalDeficitForAvg, floorDeficitSum);

  const isGeneralQualified = officialEval.overallDecision === 'exempt';

  let summaryArabic = '';
  if (isGeneralQualified) {
    summaryArabic = `مبارك! أنت مؤهل للإعفاء العام بمعدل سعي سنوي (${officialEval.annualAverage}) وتجاوز جميع المواد للحد الأدنى (${rules.minSubject}).`;
  } else {
    const belowFloor = subjectDetails
      .filter((s) => (s.marksNeededForGeneralFloor ?? 0) > 0)
      .map((s) => `${s.subjectName} (ناقص ${s.marksNeededForGeneralFloor})`);
    const floorMsg =
      belowFloor.length > 0
        ? ` المواد الأقل من الحد الأدنى (${rules.minSubject}): ${belowFloor.join('، ')}.`
        : '';
    summaryArabic = `معدلك السنوي الحالي هو ${officialEval.annualAverage} والمجموع ${totalAnnual} من أصل ${requiredGeneralTotal} المطلوب لمعدل (${rules.generalMinAvg}). تحتاج ما مجموعه ${minimumTotalMarksNeededForGeneral} درجة إضافية في السعي السنوي لاستيفاء شروط الإعفاء العام.${floorMsg}`;
  }

  return {
    isMinisterial: false,
    rules,
    subjectCount: rows.length,
    completedSubjectsCount: completedEfforts.length,
    missingAnnualEffortSubjects: [],
    incomplete: false,
    currentAnnualTotal: totalAnnual,
    currentAnnualAverage: officialEval.annualAverage,
    requiredGeneralTotal,
    generalExemptionStatus: isGeneralQualified ? 'qualified' : 'not_qualified',
    totalMarksNeededForGeneralAvg: totalDeficitForAvg,
    sumOfSubjectFloorDeficits: floorDeficitSum,
    minimumTotalMarksNeededForGeneral,
    individualExemptSubjects,
    closestToIndividualSubject,
    subjects: subjectDetails,
    summaryArabic,
  };
}

export interface NazirSanitizedContext {
  role: NazirAllowedRole;
  schoolName: string;
  academicYear: string;
  currentPage: string;
  student?: {
    fullName: string;
    className: string;
    sectionName: string;
    publishedExamsCount: number;
    latestStanding?: string;
    effectiveAbsentDays?: number;
    warningLabel?: string;
    unreadNotificationsCount: number;
    upcomingExamsCount: number;
    exemptionAnalysis?: NazirStudentExemptionAnalysis;
    subjectSnapshots: Array<{
      subjectName: string;
      sem1Average: number | null;
      midyear: number | null;
      sem2Average: number | null;
      annualEffort: number | null;
      finalGrade: number | null;
      isIndividualExempt?: boolean;
      isGeneralExempt?: boolean;
    }>;
    upcomingScheduleItems: Array<{
      examName: string;
      subjectName: string;
      examDate: string;
      dayName: string;
      status: string;
    }>;
  };
  teacher?: {
    fullName: string;
    assignedScopesCount: number;
    assignedScopesSummary: string[];
    assignedStudentsCount: number;
    weeklySlotsCount: number;
    openInquiriesCount: number;
    unreadNotificationsCount: number;
    validationWarningsCount: number;
    upcomingTeacherExams: Array<{
      examName: string;
      subjectName: string;
      className: string;
      examDate: string;
      status: string;
    }>;
  };
  admin?: {
    fullName: string;
    role: 'owner' | 'supervisor';
    permissions: Partial<AdminPermissions>;
    studentsCount?: number;
    teachersCount?: number;
    pendingObjectionsCount?: number;
    openInquiriesCount?: number;
    pendingAccountRequestsCount?: number;
    unreadNotificationsCount: number;
    validationAlertsSummary?: {
      totalWarnings: number;
      criticalCount: number;
      sampleIssues: string[];
    };
    recentAnnouncementsTitles?: string[];
  };
}

export function sanitizeNazirContext(params: {
  role: unknown;
  schoolName: string;
  academicYear: string;
  currentPage: string;
  studentData?: {
    fullName: string;
    className: string;
    sectionName: string;
    publishedExamsCount: number;
    latestStanding?: string;
    effectiveAbsentDays?: number;
    warningLabel?: string;
    unreadNotificationsCount: number;
    upcomingExamsCount: number;
    iraqiRows?: IraqiCardRow[];
    isMinisterial?: boolean;
    upcomingScheduleItems?: Array<{
      examName: string;
      subjectName: string;
      examDate: string;
      dayName: string;
      status: string;
    }>;
  };
  teacherData?: {
    fullName: string;
    assignments: TeacherAssignment[];
    assignedScopesSummary: string[];
    assignedStudentsCount: number;
    weeklySlotsCount: number;
    openInquiriesCount: number;
    unreadNotificationsCount: number;
    validationWarningsCount: number;
    upcomingTeacherExams?: Array<{
      examName: string;
      subjectName: string;
      className: string;
      examDate: string;
      status: string;
    }>;
  };
  adminData?: {
    fullName: string;
    role: 'owner' | 'supervisor';
    permissions: AdminPermissions;
    studentsCount: number;
    teachersCount: number;
    pendingObjectionsCount: number;
    openInquiriesCount: number;
    pendingAccountRequestsCount: number;
    unreadNotificationsCount: number;
    validationAlertsSummary?: {
      totalWarnings: number;
      criticalCount: number;
      sampleIssues: string[];
    };
    recentAnnouncementsTitles?: string[];
  };
}): NazirSanitizedContext | null {
  if (!isNazirAllowedRole(params.role)) {
    return null;
  }

  const base = {
    role: params.role,
    schoolName: String(params.schoolName || '').slice(0, 120),
    academicYear: String(params.academicYear || '').slice(0, 40),
    currentPage: String(params.currentPage || '').slice(0, 80),
  };

  if (params.role === 'student' && params.studentData) {
    const rows = (params.studentData.iraqiRows || []).slice(0, 18);
    const exemptionAnalysis = computeStudentExemptionNeeds({
      iraqiRows: rows,
      isMinisterial: Boolean(params.studentData.isMinisterial),
    });

    return {
      ...base,
      student: {
        fullName: params.studentData.fullName,
        className: params.studentData.className,
        sectionName: params.studentData.sectionName,
        publishedExamsCount: params.studentData.publishedExamsCount,
        latestStanding: params.studentData.latestStanding,
        effectiveAbsentDays: params.studentData.effectiveAbsentDays,
        warningLabel: params.studentData.warningLabel,
        unreadNotificationsCount: params.studentData.unreadNotificationsCount,
        upcomingExamsCount: params.studentData.upcomingExamsCount,
        exemptionAnalysis,
        subjectSnapshots: rows.map((r) => ({
          subjectName: r.subjectName,
          sem1Average: r.sem1Average,
          midyear: r.midyear,
          sem2Average: r.sem2Average,
          annualEffort: r.annualEffort,
          finalGrade: r.finalGrade,
          isIndividualExempt: r.isIndividualExempt,
          isGeneralExempt: r.isGeneralExempt,
        })),
        upcomingScheduleItems: (params.studentData.upcomingScheduleItems || []).slice(0, 10),
      },
    };
  }

  if (params.role === 'teacher' && params.teacherData) {
    return {
      ...base,
      teacher: {
        fullName: params.teacherData.fullName,
        assignedScopesCount: params.teacherData.assignments.length,
        assignedScopesSummary: params.teacherData.assignedScopesSummary.slice(0, 16),
        assignedStudentsCount: params.teacherData.assignedStudentsCount,
        weeklySlotsCount: params.teacherData.weeklySlotsCount,
        openInquiriesCount: params.teacherData.openInquiriesCount,
        unreadNotificationsCount: params.teacherData.unreadNotificationsCount,
        validationWarningsCount: params.teacherData.validationWarningsCount,
        upcomingTeacherExams: (params.teacherData.upcomingTeacherExams || []).slice(0, 10),
      },
    };
  }

  if ((params.role === 'owner' || params.role === 'supervisor') && params.adminData) {
    const p = params.adminData.permissions;
    const isOwner = params.role === 'owner';
    return {
      ...base,
      admin: {
        fullName: params.adminData.fullName,
        role: params.role,
        permissions: {
          manageStudents: isOwner || Boolean(p.manageStudents),
          manageGrades: isOwner || Boolean(p.manageGrades),
          publishGrades: isOwner || Boolean(p.publishGrades),
          manageAnnouncements: isOwner || Boolean(p.manageAnnouncements),
          manageStructure: isOwner || Boolean(p.manageStructure),
          manageSettings: isOwner || Boolean(p.manageSettings),
          manageSchedules: isOwner || Boolean(p.manageSchedules),
        },
        studentsCount:
          isOwner || p.manageStudents || p.manageGrades
            ? params.adminData.studentsCount
            : undefined,
        teachersCount: isOwner || p.manageStructure ? params.adminData.teachersCount : undefined,
        pendingObjectionsCount:
          isOwner || p.manageGrades ? params.adminData.pendingObjectionsCount : undefined,
        openInquiriesCount:
          isOwner || p.manageAnnouncements || p.manageStudents
            ? params.adminData.openInquiriesCount
            : undefined,
        pendingAccountRequestsCount:
          isOwner || p.manageStudents ? params.adminData.pendingAccountRequestsCount : undefined,
        unreadNotificationsCount: params.adminData.unreadNotificationsCount,
        validationAlertsSummary:
          isOwner || p.manageStudents || p.manageGrades
            ? params.adminData.validationAlertsSummary
            : undefined,
        recentAnnouncementsTitles: (params.adminData.recentAnnouncementsTitles || []).slice(0, 5),
      },
    };
  }

  return base;
}

export interface NazirPageGuidance {
  pageLabel: string;
  contextualTip: string;
  suggestedPrompts: string[];
  targetSelectors: string[];
}

export function getNazirPageGuidance(params: {
  role: NazirAllowedRole;
  activeTab: string;
  subTab?: string;
}): NazirPageGuidance {
  const { role, activeTab, subTab } = params;

  if (role === 'student') {
    if (activeTab === 'grades') {
      return {
        pageLabel: 'الدرجات والنتائج والإعفاءات',
        contextualTip:
          'أكدر أحسب لك شكد تحتاج درجات للإعفاء العام أو الفردي بدقة من درجاتك المنشورة!',
        suggestedPrompts: [
          'كم درجة أحتاج للإعفاء العام والفردي؟',
          'لخّص لي موادي القريبة من الإعفاء الفردي',
          'كيف يُحسب السعي السنوي في المدرسة؟',
          'أين أرفع اعتراضاً على درجة؟',
        ],
        targetSelectors: [
          '[data-nazir-target="student-grades-summary"]',
          '[data-nazir-target="student-tab-grades"]',
        ],
      };
    }
    if (activeTab === 'schedules') {
      return {
        pageLabel: 'الجداول الأسبوعية والامتحانية',
        contextualTip:
          'هنا تشوف جدول حصصك ومواعيد الامتحانات القادمة، وأي تأجيل يوصلك فوراً.',
        suggestedPrompts: [
          'شنو امتحاناتي القادمة؟',
          'هل عندي امتحان مؤجل أو معدل؟',
          'كم درجة أحتاج للإعفاء العام والفردي؟',
        ],
        targetSelectors: ['[data-nazir-target="student-tab-schedules"]'],
      };
    }
    if (activeTab === 'attendance') {
      return {
        pageLabel: 'الغيابات والإنذارات',
        contextualTip:
          'أتابع وياك عدد أيام غيابك وتنبيهات الدوام حتى تحافظ على استحقاقك الدراسي.',
        suggestedPrompts: [
          'شكد عدد أيام غيابي المنشورة وهل عندي إنذار؟',
          'كم درجة أحتاج للإعفاء العام والفردي؟',
          'كيف أتواصل مع الإدارة بخصوص إجازة مرضية؟',
        ],
        targetSelectors: ['[data-nazir-target="student-tab-attendance"]'],
      };
    }
    return {
      pageLabel: 'الصفحة الرئيسية والاستفسارات',
      contextualTip:
        'هلا بيك! أني نظير، اسألني عن درجاتك، شكد باقي لك للإعفاء، جدولك، أو أي تبليغ واستفسار.',
      suggestedPrompts: [
        'كم درجة أحتاج للإعفاء العام والفردي؟',
        'شنو وضع درجاتي وغياباتي حالياً؟',
        'هل عندي امتحانات قادمة أو إشعارات غير مقروءة؟',
        'كيف أراسل أستاذي أو الإدارة؟',
      ],
      targetSelectors: [
        '[data-nazir-target="student-tab-home"]',
        '[data-nazir-target="student-tab-inquiries"]',
        '[data-nazir-target="student-tab-grades"]',
        '[data-nazir-target="student-notifications-btn"]',
      ],
    };
  }

  if (role === 'teacher') {
    if (activeTab === 'grades') {
      return {
        pageLabel: 'إدخال الدرجات والنتائج',
        contextualTip:
          'أساعدك بمراجعة شعبك المخصّصة، كشف أخطاء الرصد، أو استخدام الإدخال الصوتي للدرجات.',
        suggestedPrompts: [
          'ما هي الصفوف والمواد المخصصة لي حالياً؟',
          'كيف أستخدم الإدخال الصوتي للدرجات؟',
          'هل توجد تنبيهات تدقيق أو ملاحظات ضمن نطاقي؟',
        ],
        targetSelectors: ['[data-nazir-target="admin-section-grades"]'],
      };
    }
    if (activeTab === 'home') {
      return {
        pageLabel: 'الصفحة الرئيسية والتبليغات',
        contextualTip:
          'تقدر تنشر منشورات وتبليغات مع صور أو ملفات أو بصمة صوتية مباشرة لصفوفك وشُعبك المسندة.',
        suggestedPrompts: [
          'ما هي الصفوف والشعب المسندة لي حالياً؟',
          'هل عندي امتحانات قادمة لموادي؟',
          'كم استفسار مفتوح لدي حالياً؟',
        ],
        targetSelectors: ['[data-nazir-target="admin-section-home"]'],
      };
    }
    if (activeTab === 'inquiries') {
      return {
        pageLabel: 'الاستفسارات الخاصة مع الطلبة',
        contextualTip:
          'تقدر تتابع استفسارات طلبتك وترد عليهم برسائل أو صور أو مستندات بشكل خاص.',
        suggestedPrompts: [
          'كم استفسار مفتوح لدي حالياً؟',
          'ما هي الصفوف والشعب المسندة لي حالياً؟',
          'هل عندي امتحانات قادمة لموادي؟',
        ],
        targetSelectors: ['[data-nazir-target="admin-section-inquiries"]'],
      };
    }
    return {
      pageLabel: 'لوحة المدرّس',
      contextualTip:
        'أهلاً أستاذ! أني نظير، أساعدك بمتابعة صفوفك، جدولك، طلابك، والاستفسارات المفتوحة.',
      suggestedPrompts: [
        'أعطني ملخص صفوفي وطلابي وجدولي',
        'هل توجد امتحانات قادمة لموادي؟',
        'كم عدد الاستفسارات المفتوحة لدي؟',
      ],
      targetSelectors: [
        '[data-nazir-target="admin-section-home"]',
        '[data-nazir-target="admin-section-inquiries"]',
        '[data-nazir-target="admin-section-grades"]',
      ],
    };
  }

  // Owner / Supervisor
  if (activeTab === 'home') {
    return {
      pageLabel: 'الصفحة الرئيسية والتبليغات',
      contextualTip:
        'انشر التبليغات والمنشورات لجميع الطلبة أو لصفوف وشعب محددة بتوقيع «إعدادية المنتظر».',
      suggestedPrompts: [
        'أعطني ملخصاً شاملاً لحالة المدرسة والتنبيهات الآن',
        'ما هو عدد الاستفسارات والاعتراضات المفتوحة؟',
      ],
      targetSelectors: ['[data-nazir-target="admin-section-home"]'],
    };
  }

  if (activeTab === 'inquiries') {
    return {
      pageLabel: 'الاستفسارات الخاصة للإدارة',
      contextualTip:
        'تابع استفسارات الطلبة الموجهة لإدارة المدرسة وأرسل الردود والمرفقات مباشرة.',
      suggestedPrompts: [
        'ما هو عدد الاستفسارات والاعتراضات المفتوحة؟',
        'أعطني ملخصاً شاملاً لحالة المدرسة والتنبيهات الآن',
      ],
      targetSelectors: ['[data-nazir-target="admin-section-inquiries"]'],
    };
  }
  if (activeTab === 'students') {
    return {
      pageLabel: subTab === 'voice' ? 'تسجيل الطلاب بالصوت' : 'إدارة شؤون الطلبة',
      contextualTip:
        'أساعدك برصد التكرارات بالأسماء أو الهويات، طلبات تعديل الحسابات، والإدخال الصوتي.',
      suggestedPrompts: [
        'هل توجد تنبيهات جودة بيانات أو تكرارات حالياً؟',
        'كم طلب تعديل حساب أو استفسار مفتوح الآن؟',
        'كيف أراجع سجل تجاوزات التحذيرات؟',
      ],
      targetSelectors: ['[data-nazir-target="admin-section-students"]'],
    };
  }

  if (activeTab === 'grades') {
    return {
      pageLabel: 'الدرجات والكونترول والإعفاءات',
      contextualTip:
        'أراجع وياك الاعتراضات المعلقة، فروقات السعي السنوي، وحالة نشر النتائج.',
      suggestedPrompts: [
        'ما ملخص الاعتراضات المعلقة وتنبيهات الدرجات؟',
        'تذكير سريع بضوابط الإعفاء العام والفردي المطبقة',
        'كيف أتحقق من تناسق درجات الشهرين والسعي؟',
      ],
      targetSelectors: ['[data-nazir-target="admin-section-grades"]'],
    };
  }

  return {
    pageLabel: 'الإدارة العامة والتقارير',
    contextualTip:
      'مرحباً بالإدارة! أعرض لك ملخص النظام، التنبيهات، الاعتراضات، وتنبيهات جودة البيانات.',
    suggestedPrompts: [
      'أعطني ملخصاً شاملاً لحالة المدرسة والتنبيهات الآن',
      'هل توجد أخطاء بيانات أو تعارضات تستدعي الانتباه؟',
      'ما هو عدد الاستفسارات والاعتراضات المفتوحة؟',
    ],
    targetSelectors: [
      '[data-nazir-target="admin-overview-btn"]',
      '[data-nazir-target="admin-notifications-btn"]',
    ],
  };
}
