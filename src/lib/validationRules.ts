import type {
  AdminRole,
  AdminUser,
  DuplicateImportFileWarning,
  Exam,
  ExamScheduleEntry,
  GradeConsistencyComparison,
  GradeRecord,
  ImportedFileRecord,
  SchoolClass,
  Section,
  Student,
  Subject,
  TeacherAssignment,
  ValidationIssue,
  WeeklyScheduleEntry,
} from '../types/school.ts';
import {
  isSubjectExcludedForClass,
  isTeacherAllowedExamName,
  isTeacherAuthorizedForScope,
  matchIraqiExamSlot,
  normalizeArabicIndicDigits,
  normalizeArabicText,
  roundIraqiHalfUp,
  validateScoreInput,
} from './gradeRules.ts';
import {
  DAY_OF_WEEK_LABELS,
  detectExamScheduleConflicts,
  detectWeeklyPublishConflicts,
  resolveEligibleTeachersForSubject,
} from './scheduleRules.ts';

export function normalizeStudentNameForComparison(name: string): string {
  return normalizeArabicText(normalizeArabicIndicDigits(name || ''))
    .replace(/[^\u0600-\u06FFa-zA-Z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export function normalizePhoneForComparison(phone: string): string {
  const digits = normalizeArabicIndicDigits(phone || '').replace(/[^\d+]/g, '');
  return digits;
}

export interface StudentValidationInput {
  fullName: string;
  inquiryCode: string;
  classId: number | null;
  sectionId: number | null;
  parentWhatsapp?: string;
  isActive?: boolean;
  notes?: string;
}

export function validateStudentRecord(
  input: StudentValidationInput,
  existingStudents: Student[],
  classes: SchoolClass[],
  sections: Section[],
  options: {
    editingStudentId?: number | null;
    editingInquiryCode?: string | null;
    academicYearId?: number | null;
  } = {}
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const fullName = String(input.fullName || '').trim();
  const inquiryCode = normalizeArabicIndicDigits(input.inquiryCode || '').trim();
  const whatsapp = normalizePhoneForComparison(input.parentWhatsapp || '');
  const recordLabel = fullName || inquiryCode || 'سجل طالب جديد';

  if (!fullName || fullName.length < 3) {
    issues.push({
      id: 'stu_name_missing',
      code: 'STUDENT_NAME_REQUIRED',
      severity: 'critical',
      entityType: 'student',
      field: 'fullName',
      recordId: options.editingStudentId ?? null,
      recordLabel,
      message: 'اسم الطالب الكامل مطلوب ويجب ألا يقل عن 3 أحرف.',
      enteredValue: fullName,
      canAdminOverride: false,
    });
  } else {
    const words = fullName.split(/\s+/).filter(Boolean);
    if (words.length < 2) {
      issues.push({
        id: 'stu_name_short_words',
        code: 'STUDENT_NAME_INCOMPLETE',
        severity: 'warning',
        entityType: 'student',
        field: 'fullName',
        recordId: options.editingStudentId ?? null,
        recordLabel,
        message: `الاسم "${fullName}" يتكون من كلمة واحدة فقط؛ يُفضل إدخال الاسم الثلاثي أو الرباعي لتفادي التشابه.`,
        enteredValue: fullName,
        canAdminOverride: true,
      });
    }
  }

  if (!inquiryCode) {
    issues.push({
      id: 'stu_code_missing',
      code: 'STUDENT_ID_REQUIRED',
      severity: 'critical',
      entityType: 'student',
      field: 'inquiryCode',
      recordId: options.editingStudentId ?? null,
      recordLabel,
      message: 'رقم الهوية الوطنية / رقم الاستعلام مطلوب.',
      enteredValue: inquiryCode,
      canAdminOverride: false,
    });
  } else if (/\s/.test(inquiryCode) || inquiryCode.length < 4) {
    issues.push({
      id: 'stu_code_format',
      code: 'STUDENT_ID_FORMAT',
      severity: 'warning',
      entityType: 'student',
      field: 'inquiryCode',
      recordId: options.editingStudentId ?? null,
      recordLabel,
      message: `رقم الهوية الوطنية "${inquiryCode}" قصير أو يحتوي على فراغات غير معتادة.`,
      enteredValue: inquiryCode,
      canAdminOverride: true,
    });
  }

  const cls = input.classId ? classes.find((c) => c.id === input.classId) : undefined;
  const sec = input.sectionId ? sections.find((s) => s.id === input.sectionId) : undefined;

  if (!cls) {
    issues.push({
      id: 'stu_class_invalid',
      code: 'STUDENT_CLASS_REQUIRED',
      severity: 'critical',
      entityType: 'student',
      field: 'classId',
      recordId: options.editingStudentId ?? null,
      recordLabel,
      message: 'يرجى تحديد صف دراسي صالح للطالب.',
      enteredValue: String(input.classId ?? ''),
      canAdminOverride: false,
    });
  }

  if (!sec) {
    issues.push({
      id: 'stu_section_invalid',
      code: 'STUDENT_SECTION_REQUIRED',
      severity: 'critical',
      entityType: 'student',
      field: 'sectionId',
      recordId: options.editingStudentId ?? null,
      recordLabel,
      message: 'يرجى تحديد شعبة دراسية صالحة للطالب.',
      enteredValue: String(input.sectionId ?? ''),
      canAdminOverride: false,
    });
  } else if (cls && sec.classId !== cls.id) {
    issues.push({
      id: 'stu_section_mismatch',
      code: 'STUDENT_SECTION_CLASS_MISMATCH',
      severity: 'critical',
      entityType: 'student',
      field: 'sectionId',
      recordId: options.editingStudentId ?? null,
      recordLabel,
      message: `الشعبة "${sec.name}" لا تنتمي إلى الصف "${cls.name}".`,
      enteredValue: `${cls.name} / ${sec.name}`,
      canAdminOverride: false,
    });
  }

  if (whatsapp && (whatsapp.replace(/\D/g, '').length < 10 || whatsapp.replace(/\D/g, '').length > 15)) {
    issues.push({
      id: 'stu_whatsapp_invalid',
      code: 'STUDENT_WHATSAPP_FORMAT',
      severity: 'warning',
      entityType: 'student',
      field: 'parentWhatsapp',
      recordId: options.editingStudentId ?? null,
      recordLabel,
      message: `رقم واتساب ولي الأمر "${whatsapp}" يبدو غير مكتمل (الطول المعتاد 10–15 رقماً).`,
      enteredValue: whatsapp,
      canAdminOverride: true,
    });
  }

  const scopedExisting = existingStudents.filter((s) => {
    if (options.academicYearId && s.academicYearId !== options.academicYearId) return false;
    if (options.editingStudentId !== undefined && options.editingStudentId !== null && s.id === options.editingStudentId) {
      return false;
    }
    if (options.editingInquiryCode && s.inquiryCode === options.editingInquiryCode) {
      return false;
    }
    return true;
  });

  if (inquiryCode) {
    const dupId = scopedExisting.find(
      (s) => normalizeArabicIndicDigits(s.inquiryCode) === inquiryCode
    );
    if (dupId) {
      issues.push({
        id: `stu_dup_id_${dupId.id}`,
        code: 'DUPLICATE_NATIONAL_ID',
        severity: 'critical',
        entityType: 'student',
        field: 'inquiryCode',
        recordId: dupId.id,
        recordLabel,
        message: `رقم الهوية الوطنية "${inquiryCode}" مسجل مسبقاً للطالب "${dupId.fullName}" (${dupId.className || ''} - ${dupId.sectionName || ''}).`,
        originalValue: `${dupId.fullName} (${dupId.inquiryCode})`,
        enteredValue: inquiryCode,
        canAdminOverride: false,
      });
    }
  }

  const normName = normalizeStudentNameForComparison(fullName);
  if (normName && fullName.length >= 3) {
    const dupNames = scopedExisting.filter(
      (s) => normalizeStudentNameForComparison(s.fullName) === normName
    );
    if (dupNames.length > 0) {
      const firstMatch = dupNames[0];
      const sameClassAndSection = dupNames.some(
        (d) => d.classId === input.classId && d.sectionId === input.sectionId
      );
      issues.push({
        id: `stu_dup_name_${firstMatch.id}`,
        code: sameClassAndSection ? 'DUPLICATE_STUDENT_RECORD' : 'DUPLICATE_STUDENT_NAME',
        severity: 'warning',
        entityType: 'student',
        field: 'fullName',
        recordId: firstMatch.id,
        recordLabel,
        message: sameClassAndSection
          ? `تطابق كامل في الاسم والصف والشعبة مع سجل الطالب "${firstMatch.fullName}" (رقم الهوية: ${firstMatch.inquiryCode}). يرجى التحقق قبل الحفظ.`
          : `يوجد طالب مسجل بنفس الاسم "${firstMatch.fullName}" في ${firstMatch.className || 'صف آخر'} ${firstMatch.sectionName ? `شعبة ${firstMatch.sectionName}` : ''} (رقم الهوية: ${firstMatch.inquiryCode}).`,
        originalValue: `${firstMatch.fullName} (${firstMatch.inquiryCode})`,
        enteredValue: `${fullName} (${inquiryCode || 'بدون هوية'})`,
        canAdminOverride: true,
      });
    }
  }

  return issues;
}

/**
 * Deterministic canonical fingerprint for imported spreadsheets (independent of JS runtime).
 */
export function computeImportFingerprint(params: {
  importType: 'students' | 'grades';
  academicYearId: number;
  rows: Record<string, unknown>[];
}): string {
  const canonicalRows = params.rows.map((row) => {
    const keys = Object.keys(row).sort();
    const clean: Record<string, string> = {};
    for (const k of keys) {
      const val = normalizeArabicIndicDigits(row[k] ?? '').replace(/\s+/g, ' ').trim();
      if (val !== '') {
        clean[k.trim()] = val;
      }
    }
    return clean;
  });

  const payload = JSON.stringify({
    t: params.importType,
    y: params.academicYearId,
    r: canonicalRows,
  });

  // Dual 32-bit FNV-1a hashes combined into a collision-resistant 16-char hex digest
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < payload.length; i += 1) {
    const c = payload.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c + ((i + 1) & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  const hex1 = (h1 >>> 0).toString(16).padStart(8, '0');
  const hex2 = (h2 >>> 0).toString(16).padStart(8, '0');
  return `${params.importType}_y${params.academicYearId}_${params.rows.length}_${hex1}${hex2}`;
}

export function checkDuplicateImport(params: {
  fileHash: string;
  fileName: string;
  importType: 'students' | 'grades';
  academicYearId: number;
  history: ImportedFileRecord[];
}): DuplicateImportFileWarning | null {
  const scoped = params.history
    .filter((h) => h.importType === params.importType && h.academicYearId === params.academicYearId)
    .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));

  const exact = scoped.find((h) => h.fileHash === params.fileHash);
  if (exact) {
    const when = exact.createdAt ? exact.createdAt.slice(0, 16).replace('T', ' ') : 'سابقاً';
    return {
      fileHash: params.fileHash,
      fileName: params.fileName,
      isExactContentMatch: true,
      previousRecord: exact,
      message: `تنبيه تكرار ملف: نفس بيانات هذا الملف ("${exact.fileName}") تم استيرادها مسبقاً بتاريخ ${when} بواسطة "${exact.importedByName || exact.importedByUsername}" (${exact.importedCount} سجل).`,
    };
  }

  const cleanName = params.fileName.trim().toLowerCase();
  if (cleanName) {
    const sameName = scoped.find((h) => h.fileName.trim().toLowerCase() === cleanName);
    if (sameName) {
      const when = sameName.createdAt ? sameName.createdAt.slice(0, 16).replace('T', ' ') : 'سابقاً';
      return {
        fileHash: params.fileHash,
        fileName: params.fileName,
        isExactContentMatch: false,
        previousRecord: sameName,
        message: `ملاحظة: سبق رفع ملف بنفس الاسم ("${sameName.fileName}") بتاريخ ${when} بواسطة "${sameName.importedByName || sameName.importedByUsername}"، لكن المحتوى مختلف عن الملف السابق.`,
      };
    }
  }

  return null;
}

/**
 * Deterministic Grade Consistency Checker using exact Iraqi Ministry formulas from gradeRules.ts.
 * Supports:
 * 1) Direct derived exam checks (sem1Average, sem2Average, annualEffort, finalGrade)
 * 2) Reverse component checks (editing Month 1/2, Midyear, or Final Exam when derived average is already recorded)
 */
export function checkGradeConsistency(params: {
  examName: string;
  enteredScore: number | null;
  allStudentSubjectGrades: GradeRecord[];
  allExams: Exam[];
  overrideScoresByExamId?: Map<number, number>;
}): GradeConsistencyComparison | null {
  if (params.enteredScore === null || !Number.isFinite(params.enteredScore)) {
    return null;
  }

  const targetSlot = matchIraqiExamSlot(params.examName);
  if (!targetSlot) return null;

  const examNameBySlot = new Map<string, string>();
  const slotByExamId = new Map<number, string>();
  for (const ex of params.allExams) {
    const slot = matchIraqiExamSlot(ex.name);
    if (slot) {
      slotByExamId.set(ex.id, slot);
      if (!examNameBySlot.has(slot)) {
        examNameBySlot.set(slot, ex.name);
      }
    }
  }

  const scoreBySlot = new Map<string, number>();
  for (const g of params.allStudentSubjectGrades) {
    if (g.score === null || !Number.isFinite(g.score)) continue;
    const slot = slotByExamId.get(g.examId);
    if (slot) scoreBySlot.set(slot, g.score);
  }
  if (params.overrideScoresByExamId) {
    for (const [eid, sc] of params.overrideScoresByExamId.entries()) {
      const slot = slotByExamId.get(eid);
      if (slot && Number.isFinite(sc)) {
        scoreBySlot.set(slot, sc);
      }
    }
  }
  // Apply candidate entered score to its slot
  scoreBySlot.set(targetSlot, params.enteredScore);

  const labelOf = (slot: string, fallback: string) => examNameBySlot.get(slot) || fallback;

  // 1) Forward check: entering a calculated slot directly
  if (targetSlot === 'sem1Average') {
    const m1 = scoreBySlot.get('sem1Month1');
    const m2 = scoreBySlot.get('sem1Month2');
    if (m1 !== undefined && m2 !== undefined) {
      const calculatedScore = roundIraqiHalfUp((m1 + m2) / 2);
      const difference = Math.round((params.enteredScore - calculatedScore) * 100) / 100;
      return {
        targetSlot,
        targetExamName: params.examName,
        direction: 'derived_check',
        formulaLabel: 'معدل الفصل الأول = (الشهر الأول + الشهر الثاني) ÷ 2',
        components: [
          { label: labelOf('sem1Month1', 'الشهر الأول (ف1)'), slot: 'sem1Month1', score: m1 },
          { label: labelOf('sem1Month2', 'الشهر الثاني (ف1)'), slot: 'sem1Month2', score: m2 },
        ],
        calculatedScore,
        enteredScore: params.enteredScore,
        difference,
        absDifference: Math.abs(difference),
        isConsistent: difference === 0,
      };
    }
  }

  if (targetSlot === 'sem2Average') {
    const m1 = scoreBySlot.get('sem2Month1');
    const m2 = scoreBySlot.get('sem2Month2');
    if (m1 !== undefined && m2 !== undefined) {
      const calculatedScore = roundIraqiHalfUp((m1 + m2) / 2);
      const difference = Math.round((params.enteredScore - calculatedScore) * 100) / 100;
      return {
        targetSlot,
        targetExamName: params.examName,
        direction: 'derived_check',
        formulaLabel: 'معدل الفصل الثاني = (الشهر الأول ف2 + الشهر الثاني ف2) ÷ 2',
        components: [
          { label: labelOf('sem2Month1', 'الشهر الأول (ف2)'), slot: 'sem2Month1', score: m1 },
          { label: labelOf('sem2Month2', 'الشهر الثاني (ف2)'), slot: 'sem2Month2', score: m2 },
        ],
        calculatedScore,
        enteredScore: params.enteredScore,
        difference,
        absDifference: Math.abs(difference),
        isConsistent: difference === 0,
      };
    }
  }

  if (targetSlot === 'annualEffort') {
    const s1 = scoreBySlot.get('sem1Average');
    const mid = scoreBySlot.get('midyear');
    const s2 = scoreBySlot.get('sem2Average');
    if (s1 !== undefined && mid !== undefined && s2 !== undefined) {
      const calculatedScore = roundIraqiHalfUp((s1 + mid + s2) / 3);
      const difference = Math.round((params.enteredScore - calculatedScore) * 100) / 100;
      return {
        targetSlot,
        targetExamName: params.examName,
        direction: 'derived_check',
        formulaLabel: 'السعي السنوي = (سعي الفصل الأول + نصف السنة + سعي الفصل الثاني) ÷ 3',
        components: [
          { label: labelOf('sem1Average', 'سعي الفصل الأول'), slot: 'sem1Average', score: s1 },
          { label: labelOf('midyear', 'نصف السنة'), slot: 'midyear', score: mid },
          { label: labelOf('sem2Average', 'سعي الفصل الثاني'), slot: 'sem2Average', score: s2 },
        ],
        calculatedScore,
        enteredScore: params.enteredScore,
        difference,
        absDifference: Math.abs(difference),
        isConsistent: difference === 0,
      };
    }
  }

  if (targetSlot === 'finalGrade') {
    const annual = scoreBySlot.get('annualEffort');
    const finalEx = scoreBySlot.get('finalExam');
    if (annual !== undefined && finalEx !== undefined) {
      const calculatedScore = roundIraqiHalfUp((annual + finalEx) / 2);
      const difference = Math.round((params.enteredScore - calculatedScore) * 100) / 100;
      return {
        targetSlot,
        targetExamName: params.examName,
        direction: 'derived_check',
        formulaLabel: 'الدرجة النهائية = (السعي السنوي + الامتحان النهائي) ÷ 2',
        components: [
          { label: labelOf('annualEffort', 'السعي السنوي'), slot: 'annualEffort', score: annual },
          { label: labelOf('finalExam', 'الامتحان النهائي'), slot: 'finalExam', score: finalEx },
        ],
        calculatedScore,
        enteredScore: params.enteredScore,
        difference,
        absDifference: Math.abs(difference),
        isConsistent: difference === 0,
      };
    }
  }

  // 2) Reverse impact check: editing a component while derived grade already exists
  if (targetSlot === 'sem1Month1' || targetSlot === 'sem1Month2') {
    const m1 = scoreBySlot.get('sem1Month1');
    const m2 = scoreBySlot.get('sem1Month2');
    const recordedS1 = scoreBySlot.get('sem1Average');
    if (m1 !== undefined && m2 !== undefined && recordedS1 !== undefined) {
      const calculatedScore = roundIraqiHalfUp((m1 + m2) / 2);
      const difference = Math.round((recordedS1 - calculatedScore) * 100) / 100;
      return {
        targetSlot: 'sem1Average',
        targetExamName: labelOf('sem1Average', 'سعي الفصل الأول'),
        direction: 'component_impact',
        formulaLabel: 'سعي الفصل الأول المسجل مقارنةً بمتوسط الشهرين',
        components: [
          { label: labelOf('sem1Month1', 'الشهر الأول (ف1)'), slot: 'sem1Month1', score: m1 },
          { label: labelOf('sem1Month2', 'الشهر الثاني (ف1)'), slot: 'sem1Month2', score: m2 },
        ],
        calculatedScore,
        enteredScore: recordedS1,
        difference,
        absDifference: Math.abs(difference),
        isConsistent: difference === 0,
      };
    }
  }

  if (targetSlot === 'sem2Month1' || targetSlot === 'sem2Month2') {
    const m1 = scoreBySlot.get('sem2Month1');
    const m2 = scoreBySlot.get('sem2Month2');
    const recordedS2 = scoreBySlot.get('sem2Average');
    if (m1 !== undefined && m2 !== undefined && recordedS2 !== undefined) {
      const calculatedScore = roundIraqiHalfUp((m1 + m2) / 2);
      const difference = Math.round((recordedS2 - calculatedScore) * 100) / 100;
      return {
        targetSlot: 'sem2Average',
        targetExamName: labelOf('sem2Average', 'سعي الفصل الثاني'),
        direction: 'component_impact',
        formulaLabel: 'سعي الفصل الثاني المسجل مقارنةً بمتوسط الشهرين',
        components: [
          { label: labelOf('sem2Month1', 'الشهر الأول (ف2)'), slot: 'sem2Month1', score: m1 },
          { label: labelOf('sem2Month2', 'الشهر الثاني (ف2)'), slot: 'sem2Month2', score: m2 },
        ],
        calculatedScore,
        enteredScore: recordedS2,
        difference,
        absDifference: Math.abs(difference),
        isConsistent: difference === 0,
      };
    }
  }

  if (targetSlot === 'midyear') {
    const s1 = scoreBySlot.get('sem1Average');
    const mid = scoreBySlot.get('midyear');
    const s2 = scoreBySlot.get('sem2Average');
    const recordedAnnual = scoreBySlot.get('annualEffort');
    if (s1 !== undefined && mid !== undefined && s2 !== undefined && recordedAnnual !== undefined) {
      const calculatedScore = roundIraqiHalfUp((s1 + mid + s2) / 3);
      const difference = Math.round((recordedAnnual - calculatedScore) * 100) / 100;
      return {
        targetSlot: 'annualEffort',
        targetExamName: labelOf('annualEffort', 'السعي السنوي'),
        direction: 'component_impact',
        formulaLabel: 'السعي السنوي المسجل مقارنةً بـ (سعي1 + نصف السنة + سعي2) ÷ 3',
        components: [
          { label: labelOf('sem1Average', 'سعي الفصل الأول'), slot: 'sem1Average', score: s1 },
          { label: labelOf('midyear', 'نصف السنة'), slot: 'midyear', score: mid },
          { label: labelOf('sem2Average', 'سعي الفصل الثاني'), slot: 'sem2Average', score: s2 },
        ],
        calculatedScore,
        enteredScore: recordedAnnual,
        difference,
        absDifference: Math.abs(difference),
        isConsistent: difference === 0,
      };
    }
  }

  if (targetSlot === 'finalExam') {
    const annual = scoreBySlot.get('annualEffort');
    const finalEx = scoreBySlot.get('finalExam');
    const recordedFinal = scoreBySlot.get('finalGrade');
    if (annual !== undefined && finalEx !== undefined && recordedFinal !== undefined) {
      const calculatedScore = roundIraqiHalfUp((annual + finalEx) / 2);
      const difference = Math.round((recordedFinal - calculatedScore) * 100) / 100;
      return {
        targetSlot: 'finalGrade',
        targetExamName: labelOf('finalGrade', 'الدرجة النهائية'),
        direction: 'component_impact',
        formulaLabel: 'الدرجة النهائية المسجلة مقارنةً بـ (السعي السنوي + الامتحان النهائي) ÷ 2',
        components: [
          { label: labelOf('annualEffort', 'السعي السنوي'), slot: 'annualEffort', score: annual },
          { label: labelOf('finalExam', 'الامتحان النهائي'), slot: 'finalExam', score: finalEx },
        ],
        calculatedScore,
        enteredScore: recordedFinal,
        difference,
        absDifference: Math.abs(difference),
        isConsistent: difference === 0,
      };
    }
  }

  return null;
}

export function validateGradeEntryAndConsistency(params: {
  student: Student;
  subject: Subject;
  exam: Exam;
  rawScore: unknown;
  allStudentSubjectGrades: GradeRecord[];
  allExams: Exam[];
  actorRole: AdminRole;
  teacherAssignments?: TeacherAssignment[];
  overrideScoresByExamId?: Map<number, number>;
}): {
  issues: ValidationIssue[];
  consistency: GradeConsistencyComparison | null;
  parsedScore: number | null;
} {
  const issues: ValidationIssue[] = [];
  const recordLabel = `${params.student.fullName} — ${params.subject.name} (${params.exam.name})`;

  if (isSubjectExcludedForClass(params.subject.name, params.student.className)) {
    issues.push({
      id: `grade_excl_${params.student.id}_${params.subject.id}`,
      code: 'SUBJECT_EXCLUDED_FOR_CLASS',
      severity: 'critical',
      entityType: 'grade',
      field: 'subjectId',
      recordId: `${params.student.id}:${params.subject.id}:${params.exam.id}`,
      recordLabel,
      message: `المادة "${params.subject.name}" مستثناة وزارياً من صف الطالب (${params.student.className || 'السادس'}).`,
      canAdminOverride: false,
    });
  }

  if (params.actorRole === 'teacher') {
    if (
      !isTeacherAuthorizedForScope(
        params.teacherAssignments,
        params.student.classId,
        params.student.sectionId,
        params.subject.id
      )
    ) {
      issues.push({
        id: `grade_perm_scope_${params.student.id}_${params.subject.id}`,
        code: 'TEACHER_UNAUTHORIZED_SCOPE',
        severity: 'critical',
        entityType: 'grade',
        field: 'subjectId',
        recordId: `${params.student.id}:${params.subject.id}:${params.exam.id}`,
        recordLabel,
        message: `غير مخول: ليس لديك إسناد رسمي لمادة "${params.subject.name}" في ${params.student.className || ''} ${params.student.sectionName || ''}.`,
        canAdminOverride: false,
      });
    }

    if (!isTeacherAllowedExamName(params.exam.name)) {
      issues.push({
        id: `grade_perm_exam_${params.student.id}_${params.exam.id}`,
        code: 'TEACHER_UNAUTHORIZED_EXAM',
        severity: 'critical',
        entityType: 'grade',
        field: 'examId',
        recordId: `${params.student.id}:${params.subject.id}:${params.exam.id}`,
        recordLabel,
        message: `غير مخول: صلاحية المدرس تقتصر على امتحانات الأشهر وسعي الفصلين ولا تشمل "${params.exam.name}".`,
        canAdminOverride: false,
      });
    }
  }

  const scoreCheck = validateScoreInput(params.rawScore, params.subject.maxScore);
  if (!scoreCheck.valid) {
    issues.push({
      id: `grade_range_${params.student.id}_${params.subject.id}_${params.exam.id}`,
      code: 'GRADE_OUT_OF_RANGE',
      severity: 'critical',
      entityType: 'grade',
      field: 'score',
      recordId: `${params.student.id}:${params.subject.id}:${params.exam.id}`,
      recordLabel,
      message: scoreCheck.error || 'الدرجة خارج النطاق المسموح.',
      enteredValue: String(params.rawScore ?? ''),
      canAdminOverride: false,
    });
    return { issues, consistency: null, parsedScore: null };
  }

  const consistency = checkGradeConsistency({
    examName: params.exam.name,
    enteredScore: scoreCheck.score,
    allStudentSubjectGrades: params.allStudentSubjectGrades,
    allExams: params.allExams,
    overrideScoresByExamId: params.overrideScoresByExamId,
  });

  if (consistency && !consistency.isConsistent) {
    const msg =
      consistency.direction === 'derived_check'
        ? `تباين حسابي في (${consistency.targetExamName}): القيمة المحسوبة وفق القاعدة المعتمدة هي ${consistency.calculatedScore} بينما القيمة المدخلة هي ${consistency.enteredScore} (الفرق: ${consistency.absDifference}).`
        : `تعديل هذه الدرجة يُحدث فرقاً مع (${consistency.targetExamName}) المسجل حالياً: المحسوبة ${consistency.calculatedScore}، المسجلة ${consistency.enteredScore} (الفرق: ${consistency.absDifference}).`;

    issues.push({
      id: `grade_consistency_${params.student.id}_${params.subject.id}_${params.exam.id}`,
      code: 'GRADE_CONSISTENCY_MISMATCH',
      severity: 'warning',
      entityType: 'grade',
      field: 'score',
      recordId: `${params.student.id}:${params.subject.id}:${params.exam.id}`,
      recordLabel,
      message: msg,
      originalValue: String(consistency.calculatedScore),
      enteredValue: String(consistency.enteredScore),
      canAdminOverride: true,
    });
  }

  return {
    issues,
    consistency,
    parsedScore: scoreCheck.score,
  };
}

export function validateTeacherAssignments(params: {
  teacherName?: string;
  role: AdminRole;
  assignments: TeacherAssignment[];
  classes: SchoolClass[];
  sections: Section[];
  subjects: Subject[];
  academicYearId?: number | null;
}): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  if (params.role !== 'teacher') return issues;

  const label = params.teacherName || 'حساب المدرس';
  if (!params.assignments || params.assignments.length === 0) {
    issues.push({
      id: 'teacher_no_assignments',
      code: 'TEACHER_ASSIGNMENTS_EMPTY',
      severity: 'critical',
      entityType: 'teacher_assignment',
      recordLabel: label,
      message: 'يجب إسناد مادة وصف وشعبة واحدة على الأقل لحساب المدرس.',
      canAdminOverride: false,
    });
    return issues;
  }

  const classMap = new Map(params.classes.map((c) => [c.id, c]));
  const sectionMap = new Map(params.sections.map((s) => [s.id, s]));
  const subjectMap = new Map(params.subjects.map((s) => [s.id, s]));
  const seenKeys = new Set<string>();

  params.assignments.forEach((a, idx) => {
    const cls = classMap.get(a.classId);
    const sec = a.sectionId !== null && a.sectionId !== undefined ? sectionMap.get(a.sectionId) : null;
    const sub = subjectMap.get(a.subjectId);
    const itemLabel = `${label} — ${sub?.name || `مادة #${a.subjectId}`} / ${cls?.name || `صف #${a.classId}`}${sec ? ` (${sec.name})` : ''}`;

    const dupKey = `${a.classId}:${a.sectionId ?? 'all'}:${a.subjectId}`;
    if (seenKeys.has(dupKey)) {
      issues.push({
        id: `assign_dup_${idx}_${dupKey}`,
        code: 'DUPLICATE_TEACHER_ASSIGNMENT',
        severity: 'warning',
        entityType: 'teacher_assignment',
        recordLabel: itemLabel,
        message: `إسناد مكرر لنفس الصف والشعبة والمادة: ${itemLabel}.`,
        canAdminOverride: true,
      });
    }
    seenKeys.add(dupKey);

    if (!cls) {
      issues.push({
        id: `assign_bad_cls_${idx}`,
        code: 'ASSIGNMENT_CLASS_MISSING',
        severity: 'critical',
        entityType: 'teacher_assignment',
        recordLabel: itemLabel,
        message: `الصف رقم (${a.classId}) غير موجود في هيكل المدرسة.`,
        canAdminOverride: false,
      });
    }

    if (a.sectionId !== null && a.sectionId !== undefined) {
      if (!sec) {
        issues.push({
          id: `assign_bad_sec_${idx}`,
          code: 'ASSIGNMENT_SECTION_MISSING',
          severity: 'critical',
          entityType: 'teacher_assignment',
          recordLabel: itemLabel,
          message: `الشعبة رقم (${a.sectionId}) غير موجودة في العام الدراسي الحالي.`,
          canAdminOverride: false,
        });
      } else if (cls && sec.classId !== cls.id) {
        issues.push({
          id: `assign_sec_mismatch_${idx}`,
          code: 'ASSIGNMENT_SECTION_CLASS_MISMATCH',
          severity: 'critical',
          entityType: 'teacher_assignment',
          recordLabel: itemLabel,
          message: `الشعبة "${sec.name}" لا تنتمي إلى الصف "${cls.name}".`,
          canAdminOverride: false,
        });
      } else if (sec.isActive === false) {
        issues.push({
          id: `assign_sec_inactive_${idx}`,
          code: 'ASSIGNMENT_SECTION_INACTIVE',
          severity: 'warning',
          entityType: 'teacher_assignment',
          recordLabel: itemLabel,
          message: `الشعبة "${sec.name}" في الصف "${cls?.name || ''}" معطلة حالياً.`,
          canAdminOverride: true,
        });
      }
    }

    if (!sub) {
      issues.push({
        id: `assign_bad_sub_${idx}`,
        code: 'ASSIGNMENT_SUBJECT_MISSING',
        severity: 'critical',
        entityType: 'teacher_assignment',
        recordLabel: itemLabel,
        message: `المادة رقم (${a.subjectId}) غير موجودة في المواد الفعّالة.`,
        canAdminOverride: false,
      });
    } else {
      if (sub.isActive === false) {
        issues.push({
          id: `assign_sub_inactive_${idx}`,
          code: 'ASSIGNMENT_SUBJECT_INACTIVE',
          severity: 'warning',
          entityType: 'teacher_assignment',
          recordLabel: itemLabel,
          message: `المادة "${sub.name}" معطلة في هذا العام الدراسي.`,
          canAdminOverride: true,
        });
      }
      if (params.academicYearId && sub.academicYearId !== params.academicYearId) {
        issues.push({
          id: `assign_sub_year_${idx}`,
          code: 'ASSIGNMENT_SUBJECT_YEAR_MISMATCH',
          severity: 'warning',
          entityType: 'teacher_assignment',
          recordLabel: itemLabel,
          message: `المادة "${sub.name}" تابعة لعام دراسي مختلف عن العام المحدد.`,
          canAdminOverride: true,
        });
      }
      if (sub.classId !== null && cls && sub.classId !== cls.id) {
        issues.push({
          id: `assign_sub_cls_${idx}`,
          code: 'ASSIGNMENT_SUBJECT_CLASS_MISMATCH',
          severity: 'critical',
          entityType: 'teacher_assignment',
          recordLabel: itemLabel,
          message: `المادة "${sub.name}" مخصصة لصف آخر ولا تدرّس في الصف "${cls.name}".`,
          canAdminOverride: false,
        });
      }
      if (cls && isSubjectExcludedForClass(sub.name, cls.name, cls.isMinisterial)) {
        issues.push({
          id: `assign_sub_excluded_${idx}`,
          code: 'ASSIGNMENT_MINISTERIAL_EXCLUSION',
          severity: 'critical',
          entityType: 'teacher_assignment',
          recordLabel: itemLabel,
          message: `المادة "${sub.name}" مستثناة وزارياً من منهج الصف "${cls.name}".`,
          canAdminOverride: false,
        });
      }
    }
  });

  return issues;
}

export function auditTeacherAndScheduleIntegrity(params: {
  users: AdminUser[];
  classes: SchoolClass[];
  sections: Section[];
  subjects: Subject[];
  weeklyEntries: WeeklyScheduleEntry[];
  examEntries: ExamScheduleEntry[];
  academicYearId: number;
}): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const activeTeachers = params.users.filter((u) => u.role === 'teacher' && u.isActive !== false);
  const teacherByUsername = new Map(activeTeachers.map((t) => [t.username, t]));
  const classMap = new Map(params.classes.map((c) => [c.id, c]));

  // 1) Audit every active teacher's subject/class/section assignments
  for (const teacher of activeTeachers) {
    const teacherIssues = validateTeacherAssignments({
      teacherName: teacher.fullName,
      role: 'teacher',
      assignments: teacher.assignments ?? [],
      classes: params.classes,
      sections: params.sections,
      subjects: params.subjects,
      academicYearId: params.academicYearId,
    });
    issues.push(...teacherIssues);
  }

  // 2) Weekly teacher timetable collisions across all classes/sections
  const yearWeekly = params.weeklyEntries.filter((w) => w.academicYearId === params.academicYearId);
  const weeklyCollisions = detectWeeklyPublishConflicts(yearWeekly, yearWeekly);
  for (const col of weeklyCollisions) {
    issues.push({
      id: `sched_weekly_collision_${col.slotA.id}_${col.slotB.id}`,
      code: 'WEEKLY_TEACHER_CONFLICT',
      severity: 'critical',
      entityType: 'weekly_schedule',
      recordId: col.slotA.id,
      recordLabel: `${col.slotA.teacherName || col.slotA.teacherUsername} — ${DAY_OF_WEEK_LABELS[col.slotA.dayOfWeek]} الحصة ${col.slotA.periodNumber}`,
      message: `تعارض جدول أسبوعي للمدرس "${col.slotA.teacherName || col.slotA.teacherUsername}" يوم ${DAY_OF_WEEK_LABELS[col.slotA.dayOfWeek]} الحصة ${col.slotA.periodNumber} بين (${col.slotA.className}${col.slotA.sectionName ? ` ${col.slotA.sectionName}` : ''}) و (${col.slotB.className}${col.slotB.sectionName ? ` ${col.slotB.sectionName}` : ''}).`,
      canAdminOverride: false,
    });
  }

  // 3) Weekly slot assignment validity (teacher assigned to that subject/class/section?)
  for (const slot of yearWeekly) {
    const cls = classMap.get(slot.classId);
    if (cls && isSubjectExcludedForClass(slot.subjectName, cls.name, cls.isMinisterial)) {
      issues.push({
        id: `sched_weekly_excl_${slot.id}`,
        code: 'WEEKLY_EXCLUDED_SUBJECT',
        severity: 'critical',
        entityType: 'weekly_schedule',
        recordId: slot.id,
        recordLabel: `${slot.className} — ${slot.subjectName}`,
        message: `الحصة (${DAY_OF_WEEK_LABELS[slot.dayOfWeek]} ح${slot.periodNumber}) تتضمن مادة مستثناة (${slot.subjectName}) لصف ${slot.className}.`,
        canAdminOverride: false,
      });
    }

    if (slot.teacherUsername) {
      const teacher = teacherByUsername.get(slot.teacherUsername);
      if (!teacher) {
        issues.push({
          id: `sched_weekly_teacher_missing_${slot.id}`,
          code: 'WEEKLY_TEACHER_INACTIVE_OR_MISSING',
          severity: 'warning',
          entityType: 'weekly_schedule',
          recordId: slot.id,
          recordLabel: `${slot.className} ${slot.sectionName || ''} — ${slot.subjectName}`,
          message: `المدرس المسند (${slot.teacherName || slot.teacherUsername}) في حصة ${DAY_OF_WEEK_LABELS[slot.dayOfWeek]} الحصة ${slot.periodNumber} غير فعّال أو محذوف.`,
          canAdminOverride: true,
        });
      } else {
        const eligible = resolveEligibleTeachersForSubject([teacher], {
          classId: slot.classId,
          sectionId: slot.sectionId,
          subjectId: slot.subjectId,
        });
        if (eligible.status === 'none') {
          issues.push({
            id: `sched_weekly_unassigned_${slot.id}`,
            code: 'WEEKLY_TEACHER_ASSIGNMENT_MISMATCH',
            severity: 'warning',
            entityType: 'weekly_schedule',
            recordId: slot.id,
            recordLabel: `${teacher.fullName} — ${slot.subjectName} (${slot.className})`,
            message: `الحصة (${DAY_OF_WEEK_LABELS[slot.dayOfWeek]} ح${slot.periodNumber}) تسند "${slot.subjectName}" للمدرس "${teacher.fullName}" لكنه غير مسند لهذه المادة/الصف في صلاحيات المدرسين.`,
            canAdminOverride: true,
          });
        }
      }
    } else {
      issues.push({
        id: `sched_weekly_no_teacher_${slot.id}`,
        code: 'WEEKLY_SLOT_NO_TEACHER',
        severity: 'info',
        entityType: 'weekly_schedule',
        recordId: slot.id,
        recordLabel: `${slot.className} ${slot.sectionName || ''} — ${DAY_OF_WEEK_LABELS[slot.dayOfWeek]} ح${slot.periodNumber}`,
        message: `الحصة (${slot.subjectName}) يوم ${DAY_OF_WEEK_LABELS[slot.dayOfWeek]} الحصة ${slot.periodNumber} في ${slot.className}${slot.sectionName ? ` شعبة ${slot.sectionName}` : ''} بدون مدرس محدد.`,
        canAdminOverride: true,
      });
    }
  }

  // 4) Exam schedule collisions
  const yearExams = params.examEntries.filter(
    (e) => e.academicYearId === params.academicYearId && !e.isArchived
  );
  const examCollisions = detectExamScheduleConflicts(yearExams);
  examCollisions.forEach((col, idx) => {
    issues.push({
      id: `sched_exam_collision_${idx}_${col.entryA.examDate}`,
      code: 'EXAM_SCHEDULE_CONFLICT',
      severity: 'critical',
      entityType: 'exam_schedule',
      recordId: `${col.entryA.examDate}_${idx}`,
      recordLabel: `${col.entryA.subjectName} / ${col.entryB.subjectName} (${col.entryA.examDate})`,
      message: col.reason,
      canAdminOverride: false,
    });
  });

  return issues;
}

export interface ValidationGateResult {
  canSave: boolean;
  hasCritical: boolean;
  hasWarnings: boolean;
  requiresOverrideReason: boolean;
  canAdminOverride: boolean;
  criticalIssues: ValidationIssue[];
  warningIssues: ValidationIssue[];
  infoIssues: ValidationIssue[];
  blockingMessage: string | null;
}

export function evaluateValidationGate(
  issues: ValidationIssue[],
  actorRole: AdminRole,
  overrideReason?: string
): ValidationGateResult {
  const criticalIssues = issues.filter((i) => i.severity === 'critical');
  const warningIssues = issues.filter((i) => i.severity === 'warning');
  const infoIssues = issues.filter((i) => i.severity === 'info');

  const canAdminOverride = actorRole === 'owner' || actorRole === 'supervisor';
  const hasCritical = criticalIssues.length > 0;
  const hasWarnings = warningIssues.length > 0;
  const trimmedReason = String(overrideReason || '').trim();
  const reasonProvided = trimmedReason.length >= 5;

  if (hasCritical) {
    return {
      canSave: false,
      hasCritical: true,
      hasWarnings,
      requiresOverrideReason: false,
      canAdminOverride,
      criticalIssues,
      warningIssues,
      infoIssues,
      blockingMessage: criticalIssues[0].message,
    };
  }

  if (hasWarnings) {
    if (!canAdminOverride) {
      return {
        canSave: false,
        hasCritical: false,
        hasWarnings: true,
        requiresOverrideReason: true,
        canAdminOverride: false,
        criticalIssues,
        warningIssues,
        infoIssues,
        blockingMessage:
          'توجد تحذيرات غير حرجة تتطلب مراجعة أو تجاوزاً موثقاً من إدارة المدرسة قبل الحفظ.',
      };
    }

    if (!reasonProvided) {
      return {
        canSave: false,
        hasCritical: false,
        hasWarnings: true,
        requiresOverrideReason: true,
        canAdminOverride: true,
        criticalIssues,
        warningIssues,
        infoIssues,
        blockingMessage:
          'يرجى كتابة سبب واضح (5 أحرف على الأقل) لتجاوز التحذيرات غير الحرجة وتوثيقه في سجل التدقيق.',
      };
    }
  }

  return {
    canSave: true,
    hasCritical: false,
    hasWarnings,
    requiresOverrideReason: hasWarnings,
    canAdminOverride,
    criticalIssues,
    warningIssues,
    infoIssues,
    blockingMessage: null,
  };
}
