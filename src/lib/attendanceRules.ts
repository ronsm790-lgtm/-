import { normalizeArabicIndicDigits, normalizeArabicText } from './gradeRules.ts';
import type {
  AttendanceConfig,
  AttendanceDayDetail,
  AttendanceDirectRow,
  AttendanceImportNormalizedRow,
  AttendanceLessonEntry,
  AttendanceLessonStatus,
  AttendanceRawRow,
  AttendanceWarningLevel,
  DirectAttendanceImportNormalizedRow,
  ImportRowPreview,
  PublicAttendanceReport,
  SchoolSettings,
  Student,
  StudentAttendanceSummary,
} from '../types/school.ts';

const ARABIC_WEEKDAYS = [
  'الأحد',
  'الاثنين',
  'الثلاثاء',
  'الأربعاء',
  'الخميس',
  'الجمعة',
  'السبت',
] as const;

export const ATTENDANCE_REASON_PRESETS = [
  'هروب',
  'طرد',
  'بدون عذر',
  'تأخر',
  'إجازة مرضية',
  'إجازة رسمية',
  'مراجعة صحية',
] as const;

export function getArabicDayName(dateStr: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateStr || '').trim());
  if (!m) return '';
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (
    dt.getUTCFullYear() !== y ||
    dt.getUTCMonth() !== mo - 1 ||
    dt.getUTCDate() !== d
  ) {
    return '';
  }
  return ARABIC_WEEKDAYS[dt.getUTCDay()] ?? '';
}

export function parseAttendanceDate(raw: unknown): string | null {
  if (raw === null || raw === undefined) return null;

  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 20000 && raw < 80000) {
    // Excel serial date (days since 1899-12-30)
    const utcMs = Math.round((raw - 25569) * 86400 * 1000);
    const dt = new Date(utcMs);
    const y = dt.getUTCFullYear();
    const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
    const d = String(dt.getUTCDate()).padStart(2, '0');
    return getArabicDayName(`${y}-${m}-${d}`) ? `${y}-${m}-${d}` : null;
  }

  const normalized = normalizeArabicIndicDigits(String(raw)).trim();
  if (!normalized) return null;

  // YYYY-MM-DD or YYYY/M/D
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(normalized);
  if (m) {
    const iso = `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
    return getArabicDayName(iso) ? iso : null;
  }

  // DD/MM/YYYY or DD-MM-YYYY
  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(normalized);
  if (m) {
    const iso = `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
    return getArabicDayName(iso) ? iso : null;
  }

  // Pure numeric Excel serial in string
  if (/^\d{5}$/.test(normalized)) {
    const serial = Number(normalized);
    if (serial > 20000 && serial < 80000) {
      return parseAttendanceDate(serial);
    }
  }

  return null;
}

export function normalizeAttendanceConfig(
  partial?: Partial<AttendanceConfig> & { academicYearId?: number }
): AttendanceConfig {
  const lessonsPerDay = Math.max(
    1,
    Math.min(10, Math.round(Number(partial?.lessonsPerDay) || 6))
  );
  const absentLessonsToFullDay = Math.max(
    1,
    Math.min(lessonsPerDay, Math.round(Number(partial?.absentLessonsToFullDay) || 4))
  );
  const warning1Days = 7;
  const warning2Days = 14;
  const warning3Days = 21;
  return {
    academicYearId: Number(partial?.academicYearId) || 1,
    lessonsPerDay,
    absentLessonsToFullDay,
    warning1Days,
    warning2Days,
    warning3Days,
  };
}

export function getWarningLabel(
  level: AttendanceWarningLevel,
  config: AttendanceConfig
): string {
  if (level === 'warning3') {
    return `إنذار ثالث نهائي (${config.warning3Days}+ يوم)`;
  }
  if (level === 'warning2') {
    return `إنذار ثانٍ (${config.warning2Days}+ يوم)`;
  }
  if (level === 'warning1') {
    return `إنذار أولي (${config.warning1Days}+ يوم)`;
  }
  return 'ملتزم بالدوام';
}

export function formatAbsenceDurationArabic(
  effectiveDays: number,
  remainingLessons: number
): string {
  if (effectiveDays === 0 && remainingLessons === 0) return 'لا يوجد غياب';
  const parts: string[] = [];
  if (effectiveDays > 0) {
    parts.push(
      effectiveDays === 1
        ? 'يوم واحد'
        : effectiveDays === 2
          ? 'يومان'
          : effectiveDays <= 10
            ? `${effectiveDays} أيام`
            : `${effectiveDays} يوماً`
    );
  }
  if (remainingLessons > 0) {
    parts.push(
      remainingLessons === 1
        ? 'درس واحد'
        : remainingLessons === 2
          ? 'درسان'
          : remainingLessons <= 10
            ? `${remainingLessons} دروس`
            : `${remainingLessons} درساً`
    );
  }
  return parts.join(' و ');
}

export function computeCombinedAbsenceTotals(params: {
  dailyFullAbsentDays: number;
  dailyPartialAbsentLessons: number;
  directFullAbsentDays: number;
  directAbsentLessons: number;
  config: AttendanceConfig;
}): {
  fullAbsentDays: number;
  partialAbsentLessonsTotal: number;
  convertedDaysFromLessons: number;
  effectiveAbsentDays: number;
  remainingAbsentLessons: number;
  warningLevel: AttendanceWarningLevel;
  warningLabel: string;
} {
  const config = normalizeAttendanceConfig(params.config);
  const fullAbsentDays =
    Math.max(0, Math.floor(params.dailyFullAbsentDays || 0)) +
    Math.max(0, Math.floor(params.directFullAbsentDays || 0));
  const partialAbsentLessonsTotal =
    Math.max(0, Math.floor(params.dailyPartialAbsentLessons || 0)) +
    Math.max(0, Math.floor(params.directAbsentLessons || 0));
  const convertedDaysFromLessons = Math.floor(
    partialAbsentLessonsTotal / config.absentLessonsToFullDay
  );
  const remainingAbsentLessons =
    partialAbsentLessonsTotal % config.absentLessonsToFullDay;
  const effectiveAbsentDays = fullAbsentDays + convertedDaysFromLessons;

  let warningLevel: AttendanceWarningLevel = 'none';
  if (effectiveAbsentDays >= config.warning3Days) {
    warningLevel = 'warning3';
  } else if (effectiveAbsentDays >= config.warning2Days) {
    warningLevel = 'warning2';
  } else if (effectiveAbsentDays >= config.warning1Days) {
    warningLevel = 'warning1';
  }

  return {
    fullAbsentDays,
    partialAbsentLessonsTotal,
    convertedDaysFromLessons,
    effectiveAbsentDays,
    remainingAbsentLessons,
    warningLevel,
    warningLabel: getWarningLabel(warningLevel, config),
  };
}

export function computeStudentAttendanceSummary(
  student: Pick<
    Student,
    'id' | 'fullName' | 'inquiryCode' | 'classId' | 'className' | 'sectionId' | 'sectionName'
  >,
  rawRows: AttendanceRawRow[],
  configInput: AttendanceConfig,
  directRow?: AttendanceDirectRow | null
): StudentAttendanceSummary {
  const config = normalizeAttendanceConfig(configInput);
  const byDate = new Map<string, AttendanceRawRow[]>();

  for (const row of rawRows) {
    if (row.studentId !== student.id) continue;
    if (row.lessonNumber < 1 || row.lessonNumber > config.lessonsPerDay) continue;
    const list = byDate.get(row.date) ?? [];
    list.push(row);
    byDate.set(row.date, list);
  }

  let fullAbsentDays = 0;
  let totalPartialAbsentLessons = 0;
  let totalRawAbsentLessons = 0;
  let leaveDaysCount = 0;
  let totalLeaveLessons = 0;
  let publishedDaysCount = 0;
  let draftDaysCount = 0;

  const days: AttendanceDayDetail[] = [];

  const sortedDates = Array.from(byDate.keys()).sort((a, b) => b.localeCompare(a));

  for (const date of sortedDates) {
    const dateRows = byDate.get(date) ?? [];
    const lessonMap = new Map<number, AttendanceRawRow>();
    for (const r of dateRows) {
      lessonMap.set(r.lessonNumber, r);
    }

    const lessons: AttendanceLessonEntry[] = [];
    let absentLessonCount = 0;
    let leaveLessonCount = 0;
    const reasonsSet = new Set<string>();
    const notesSet = new Set<string>();
    let hasPublished = false;
    let hasDraft = false;

    for (let l = 1; l <= config.lessonsPerDay; l++) {
      const rec = lessonMap.get(l);
      if (!rec) {
        lessons.push({ lessonNumber: l, status: 'present', reason: '' });
      } else {
        lessons.push({
          lessonNumber: l,
          status: rec.status,
          reason: rec.reason || '',
          publishStatus: rec.publishStatus,
        });
        if (rec.status === 'absent') absentLessonCount++;
        if (rec.status === 'leave') leaveLessonCount++;
        if (rec.reason?.trim()) reasonsSet.add(rec.reason.trim());
        if (rec.notes?.trim()) notesSet.add(rec.notes.trim());
        if (rec.publishStatus === 'published') hasPublished = true;
        else hasDraft = true;
      }
    }

    if (absentLessonCount === 0 && leaveLessonCount === 0) continue;

    const countedAsFullDay = absentLessonCount >= config.absentLessonsToFullDay;
    const partialAbsentLessons = countedAsFullDay ? 0 : absentLessonCount;

    if (countedAsFullDay) {
      fullAbsentDays += 1;
    } else if (absentLessonCount > 0) {
      totalPartialAbsentLessons += absentLessonCount;
    }
    totalRawAbsentLessons += absentLessonCount;

    if (leaveLessonCount > 0) {
      totalLeaveLessons += leaveLessonCount;
      if (absentLessonCount === 0) {
        leaveDaysCount += 1;
      }
    }

    const publishStatus: 'published' | 'draft' | 'mixed' =
      hasPublished && hasDraft ? 'mixed' : hasPublished ? 'published' : 'draft';
    if (publishStatus === 'published') publishedDaysCount++;
    else draftDaysCount++;

    const dayType: AttendanceDayDetail['dayType'] =
      countedAsFullDay
        ? 'full_absent'
        : absentLessonCount > 0 && leaveLessonCount > 0
          ? 'mixed'
          : absentLessonCount > 0
            ? 'partial_absent'
            : 'leave';

    days.push({
      date,
      dayName: getArabicDayName(date),
      lessons,
      absentLessonCount,
      leaveLessonCount,
      countedAsFullDay,
      partialAbsentLessons,
      dayType,
      reasonsText: Array.from(reasonsSet).join(' · '),
      notes: Array.from(notesSet).join(' · '),
      publishStatus,
    });
  }

  const directFullAbsentDays = Math.max(0, Math.floor(Number(directRow?.fullAbsentDays) || 0));
  const directAbsentLessons = Math.max(0, Math.floor(Number(directRow?.absentLessons) || 0));
  const directLeaveDays = Math.max(0, Math.floor(Number(directRow?.leaveDays) || 0));
  const directNotes = String(directRow?.notes ?? '').trim();
  const hasDirectRecord =
    directFullAbsentDays > 0 || directAbsentLessons > 0 || directLeaveDays > 0;
  const directPublishStatus: StudentAttendanceSummary['directPublishStatus'] = hasDirectRecord
    ? directRow?.publishStatus === 'published'
      ? 'published'
      : 'draft'
    : 'none';

  const combined = computeCombinedAbsenceTotals({
    dailyFullAbsentDays: fullAbsentDays,
    dailyPartialAbsentLessons: totalPartialAbsentLessons,
    directFullAbsentDays,
    directAbsentLessons,
    config,
  });

  const totalPublishedItems =
    publishedDaysCount + (hasDirectRecord && directPublishStatus === 'published' ? 1 : 0);
  const totalDraftItems =
    draftDaysCount + (hasDirectRecord && directPublishStatus === 'draft' ? 1 : 0);

  const publishStatus: StudentAttendanceSummary['publishStatus'] =
    totalPublishedItems === 0 && totalDraftItems === 0
      ? 'none'
      : totalPublishedItems > 0 && totalDraftItems > 0
        ? 'mixed'
        : totalPublishedItems > 0
          ? 'published'
          : 'draft';

  return {
    studentId: student.id,
    fullName: student.fullName,
    inquiryCode: student.inquiryCode,
    classId: student.classId,
    className: student.className || '',
    sectionId: student.sectionId,
    sectionName: student.sectionName || '',
    dailyFullAbsentDays: fullAbsentDays,
    dailyPartialAbsentLessons: totalPartialAbsentLessons,
    directFullAbsentDays,
    directAbsentLessons,
    directLeaveDays,
    directNotes,
    directPublishStatus,
    hasDirectRecord,
    fullAbsentDays: combined.fullAbsentDays,
    partialAbsentLessonsTotal: combined.partialAbsentLessonsTotal,
    convertedDaysFromLessons: combined.convertedDaysFromLessons,
    effectiveAbsentDays: combined.effectiveAbsentDays,
    remainingAbsentLessons: combined.remainingAbsentLessons,
    totalRawAbsentLessons: totalRawAbsentLessons + directAbsentLessons,
    leaveDaysCount: leaveDaysCount + directLeaveDays,
    totalLeaveLessons,
    warningLevel: combined.warningLevel,
    warningLabel: combined.warningLabel,
    publishStatus,
    publishedDaysCount,
    draftDaysCount,
    days,
  };
}

export function buildPublicAttendanceReport(params: {
  settings: Pick<
    SchoolSettings,
    'schoolName' | 'republicHeader' | 'ministryHeader' | 'directorate' | 'footerText' | 'emblemUrl'
  >;
  academicYear: string;
  student: Pick<Student, 'fullName' | 'inquiryCode' | 'className' | 'sectionName'>;
  config: AttendanceConfig;
  summary: StudentAttendanceSummary;
}): PublicAttendanceReport {
  const { settings, academicYear, student, config, summary } = params;
  return {
    schoolName: settings.schoolName,
    republicHeader: settings.republicHeader,
    ministryHeader: settings.ministryHeader,
    directorate: settings.directorate,
    academicYear,
    footerText: settings.footerText,
    emblemUrl: settings.emblemUrl,
    student: {
      fullName: student.fullName,
      inquiryCode: student.inquiryCode,
      className: student.className || '',
      sectionName: student.sectionName || '',
    },
    config,
    summary,
  };
}

export function parseAttendanceToken(
  rawCell: unknown,
  fallbackReason = ''
): { valid: boolean; status: AttendanceLessonStatus; reason: string; error?: string } {
  const rawStr = String(rawCell ?? '').trim();
  if (!rawStr || rawStr === '-' || rawStr === '—' || rawStr === '0') {
    return { valid: true, status: 'present', reason: '' };
  }

  const norm = normalizeArabicText(normalizeArabicIndicDigits(rawStr)).toLowerCase();

  // Explicit present tokens
  if (
    norm === 'ح' ||
    norm === 'حاضر' ||
    norm === 'حضور' ||
    norm === 'present' ||
    norm === 'p'
  ) {
    return { valid: true, status: 'present', reason: '' };
  }

  // Excused leave tokens
  const leavePrefixes = ['اجازه', 'اجازة', 'مرضيه', 'مرضية', 'رسميه', 'رسمية', 'اذن', 'مجاز', 'ج', 'م', 'leave', 'excused'];
  for (const kw of leavePrefixes) {
    if (norm === kw || norm.startsWith(`${kw} `) || norm.startsWith(`${kw}:`) || norm.startsWith(`${kw}-`)) {
      const specificReason =
        rawStr.includes(':') || rawStr.includes('-')
          ? rawStr.split(/[:\-]/).slice(1).join('-').trim()
          : norm.includes('مرض')
            ? 'إجازة مرضية'
            : norm.includes('رسم')
              ? 'إجازة رسمية'
              : fallbackReason;
      return { valid: true, status: 'leave', reason: specificReason || fallbackReason };
    }
  }

  // Known direct absence reason keywords (e.g., typing "هروب" or "طرد" directly in a lesson cell)
  if (
    norm === 'هروب' ||
    norm.startsWith('هروب ') ||
    norm === 'طرد' ||
    norm.startsWith('طرد ') ||
    norm === 'تاخر' ||
    norm === 'متاخر' ||
    norm === 'متأخر'
  ) {
    return { valid: true, status: 'absent', reason: rawStr };
  }

  // Absence tokens: "غ", "غياب", "غائب", "غ - هروب", "غياب: طرد", "غياب (هروب)"
  const absentMatch =
    /^(?:غياب|غائب|absent|غ\.|غ|a|x)(?:\s*(?:[:\-/(]|\s)\s*(.+?)\)?\s*)?$/i.exec(
      normalizeArabicText(rawStr)
    );
  if (absentMatch) {
    // Extract original non-normalized suffix for readable Arabic reason if present
    const origSuffixMatch =
      /^(?:غياب|غائب|absent|غ\.|غ|a|x)\s*(?:[:\-/(]|\s)\s*(.+?)\)?\s*$/i.exec(rawStr);
    const extractedReason = origSuffixMatch?.[1]?.trim() || fallbackReason;
    return { valid: true, status: 'absent', reason: extractedReason };
  }

  return {
    valid: false,
    status: 'present',
    reason: '',
    error: `قيمة غير معروفة ("${rawStr}") — اكتب «غ» أو «غياب» أو «إجازة» أو «هروب/طرد» أو اتركه فارغاً للحضور.`,
  };
}

function findColumnValue(raw: Record<string, unknown>, candidates: string[]): unknown {
  const keys = Object.keys(raw);
  for (const c of candidates) {
    const nc = normalizeArabicText(c);
    const hit = keys.find((k) => normalizeArabicText(k) === nc);
    if (hit !== undefined) return raw[hit];
  }
  return undefined;
}

export function validateAttendanceImportRows(
  rawRows: Array<Record<string, unknown>>,
  students: Student[],
  configInput: AttendanceConfig,
  defaultDate?: string
): { rows: ImportRowPreview<AttendanceImportNormalizedRow>[] } {
  const config = normalizeAttendanceConfig(configInput);
  const byCode = new Map<string, Student>();
  const byName = new Map<string, Student>();

  for (const st of students) {
    if (!st.isActive) continue;
    byCode.set(normalizeArabicIndicDigits(st.inquiryCode).trim(), st);
    byName.set(normalizeArabicText(st.fullName), st);
  }

  const parsedDefaultDate = defaultDate ? parseAttendanceDate(defaultDate) : null;
  const results: ImportRowPreview<AttendanceImportNormalizedRow>[] = [];

  rawRows.forEach((rawObj, idx) => {
    const rowNumber = idx + 2;
    const strRaw: Record<string, string> = {};
    for (const [k, v] of Object.entries(rawObj)) {
      strRaw[k] = String(v ?? '').trim();
    }

    const errors: string[] = [];
    const codeRaw = normalizeArabicIndicDigits(
      String(
        findColumnValue(rawObj, ['رقم الهوية الوطنية', 'رقم الهوية', 'الهوية', 'كود الاستعلام', 'inquiryCode']) ?? ''
      )
    ).trim();
    const nameRaw = String(
      findColumnValue(rawObj, ['اسم الطالب', 'الاسم الكامل', 'الاسم', 'fullName']) ?? ''
    ).trim();

    let student: Student | undefined;
    if (codeRaw) {
      student = byCode.get(codeRaw);
    }
    if (!student && nameRaw) {
      student = byName.get(normalizeArabicText(nameRaw));
    }
    if (!student) {
      errors.push('لم يتم العثور على الطالب بهذا الرقم أو الاسم في النطاق المحدد.');
    }

    const dateVal = findColumnValue(rawObj, ['التاريخ', 'تاريخ الغياب', 'اليوم', 'date']);
    const resolvedDate =
      dateVal !== undefined && String(dateVal).trim() !== ''
        ? parseAttendanceDate(dateVal)
        : parsedDefaultDate;

    if (!resolvedDate) {
      errors.push('التاريخ غير صالح أو مفقود (استخدم صيغة YYYY-MM-DD مثل 2026-11-23).');
    }

    const rowReason = String(
      findColumnValue(rawObj, ['السبب', 'سبب الغياب', 'reason']) ?? ''
    ).trim();
    const rowNotes = String(
      findColumnValue(rawObj, ['ملاحظات', 'ملاحظة', 'notes']) ?? ''
    ).trim();

    // Check whole-day column ("الغياب اليومي" / "الحالة" / "الغياب")
    const wholeDayRaw = findColumnValue(rawObj, ['الغياب اليومي', 'الحالة', 'الغياب', 'status']);
    const wholeDayStr = String(wholeDayRaw ?? '').trim();

    // Check lesson columns (1..lessonsPerDay)
    const lessons: Array<{ lessonNumber: number; status: AttendanceLessonStatus; reason: string }> = [];
    let anyExplicitLessonMark = false;

    for (let l = 1; l <= config.lessonsPerDay; l++) {
      const cellVal = findColumnValue(rawObj, [
        `الدرس ${l}`,
        `درس ${l}`,
        `الحصة ${l}`,
        `حصة ${l}`,
        `د${l}`,
        `L${l}`,
      ]);
      const cellStr = String(cellVal ?? '').trim();
      if (cellStr) anyExplicitLessonMark = true;
      const parsed = parseAttendanceToken(cellVal, rowReason);
      if (!parsed.valid && parsed.error) {
        errors.push(`الدرس ${l}: ${parsed.error}`);
      }
      lessons.push({
        lessonNumber: l,
        status: parsed.status,
        reason: parsed.reason,
      });
    }

    // If wholeDay column was filled and no per-lesson mark overrode everything
    if (wholeDayStr) {
      const numericWhole = normalizeArabicIndicDigits(wholeDayStr);
      if (/^[1-9]$/.test(numericWhole) && Number(numericWhole) <= config.lessonsPerDay) {
        const count = Number(numericWhole);
        if (!anyExplicitLessonMark) {
          for (let l = 0; l < config.lessonsPerDay; l++) {
            lessons[l] = {
              lessonNumber: l + 1,
              status: l < count ? 'absent' : 'present',
              reason: l < count ? rowReason : '',
            };
          }
        }
      } else {
        const parsedWhole = parseAttendanceToken(wholeDayStr, rowReason);
        if (!parsedWhole.valid && parsedWhole.error) {
          errors.push(`الغياب اليومي: ${parsedWhole.error}`);
        } else if (!anyExplicitLessonMark && parsedWhole.status !== 'present') {
          for (let l = 0; l < config.lessonsPerDay; l++) {
            lessons[l] = {
              lessonNumber: l + 1,
              status: parsedWhole.status,
              reason: parsedWhole.reason || rowReason,
            };
          }
        }
      }
    }

    const valid = errors.length === 0 && Boolean(student) && Boolean(resolvedDate);

    results.push({
      rowNumber,
      raw: strRaw,
      valid,
      errors,
      ...(valid && student && resolvedDate
        ? {
            normalized: {
              studentId: student.id,
              inquiryCode: student.inquiryCode,
              fullName: student.fullName,
              date: resolvedDate,
              dayName: getArabicDayName(resolvedDate),
              lessons,
              notes: rowNotes,
            },
          }
        : {}),
    });
  });

  return { rows: results };
}

function parseNonNegativeIntCell(
  raw: unknown,
  fieldLabel: string,
  maxValue: number,
  errors: string[]
): number {
  const s = normalizeArabicIndicDigits(String(raw ?? '')).trim();
  if (!s || s === '-' || s === '—') return 0;
  if (!/^\d+$/.test(s)) {
    errors.push(`${fieldLabel}: يجب أن يكون عدداً صحيحاً غير سالب (القيمة الحالية: "${String(raw ?? '').trim()}").`);
    return 0;
  }
  const n = Number(s);
  if (!Number.isSafeInteger(n) || n < 0 || n > maxValue) {
    errors.push(`${fieldLabel}: القيمة (${n}) خارج النطاق المسموح (0 - ${maxValue}).`);
    return 0;
  }
  return n;
}

export function validateDirectAttendanceImportRows(
  rawRows: Array<Record<string, unknown>>,
  students: Student[]
): { rows: ImportRowPreview<DirectAttendanceImportNormalizedRow>[] } {
  const byCode = new Map<string, Student>();
  const byName = new Map<string, Student>();

  for (const st of students) {
    if (!st.isActive) continue;
    byCode.set(normalizeArabicIndicDigits(st.inquiryCode).trim(), st);
    byName.set(normalizeArabicText(st.fullName), st);
  }

  const results: ImportRowPreview<DirectAttendanceImportNormalizedRow>[] = [];

  rawRows.forEach((rawObj, idx) => {
    const rowNumber = idx + 2;
    const strRaw: Record<string, string> = {};
    for (const [k, v] of Object.entries(rawObj)) {
      strRaw[k] = String(v ?? '').trim();
    }

    const errors: string[] = [];
    const codeRaw = normalizeArabicIndicDigits(
      String(
        findColumnValue(rawObj, ['رقم الهوية الوطنية', 'رقم الهوية', 'الهوية', 'كود الاستعلام', 'inquiryCode']) ?? ''
      )
    ).trim();
    const nameRaw = String(
      findColumnValue(rawObj, ['اسم الطالب', 'الاسم الكامل', 'الاسم', 'fullName']) ?? ''
    ).trim();

    let student: Student | undefined;
    if (codeRaw) {
      student = byCode.get(codeRaw);
    }
    if (!student && nameRaw) {
      student = byName.get(normalizeArabicText(nameRaw));
    }
    if (!student) {
      errors.push('لم يتم العثور على الطالب بهذا الرقم أو الاسم في النطاق المحدد.');
    }

    const fullDaysVal = findColumnValue(rawObj, [
      'أيام الغياب الكاملة',
      'ايام الغياب الكاملة',
      'أيام الغياب',
      'ايام الغياب',
      'عدد أيام الغياب',
      'عدد ايام الغياب',
      'غياب يوم كامل',
      'الأيام',
      'أيام',
      'fullAbsentDays',
      'days',
    ]);
    const lessonsVal = findColumnValue(rawObj, [
      'دروس الغياب (دون يوم كامل)',
      'دروس الغياب دون يوم كامل',
      'دروس الغياب',
      'عدد دروس الغياب',
      'عدد الدروس',
      'الدروس',
      'دروس',
      'absentLessons',
      'lessons',
    ]);
    const leaveDaysVal = findColumnValue(rawObj, [
      'أيام الإجازة',
      'ايام الاجازة',
      'الإجازات',
      'عدد أيام الإجازة',
      'إجازة',
      'leaveDays',
      'leaves',
    ]);
    const notesVal = findColumnValue(rawObj, [
      'السبب / ملاحظات',
      'السبب',
      'سبب الغياب',
      'ملاحظات',
      'ملاحظة',
      'notes',
      'reason',
    ]);

    const fullAbsentDays = parseNonNegativeIntCell(fullDaysVal, 'أيام الغياب الكاملة', 365, errors);
    const absentLessons = parseNonNegativeIntCell(lessonsVal, 'دروس الغياب', 2000, errors);
    const leaveDays = parseNonNegativeIntCell(leaveDaysVal, 'أيام الإجازة', 365, errors);
    const notes = String(notesVal ?? '').trim().slice(0, 200);

    const valid = errors.length === 0 && Boolean(student);

    results.push({
      rowNumber,
      raw: strRaw,
      valid,
      errors,
      ...(valid && student
        ? {
            normalized: {
              studentId: student.id,
              inquiryCode: student.inquiryCode,
              fullName: student.fullName,
              fullAbsentDays,
              absentLessons,
              leaveDays,
              notes,
            },
          }
        : {}),
    });
  });

  return { rows: results };
}

export interface StrictAttendanceScopeResult {
  classId: string;
  sectionId: string;
  hasValidScope: boolean;
}

/**
 * Resolves a concrete class + section scope for Attendance views.
 * Never permits empty classId or sectionId='all'; always snaps to the first
 * available class and its first section when the current selection is missing or invalid.
 */
export function resolveStrictAttendanceScope(
  classes: Array<{ id: number }>,
  sections: Array<{ id: number; classId: number }>,
  currentClassId: string,
  currentSectionId: string
): StrictAttendanceScopeResult {
  const validClass =
    classes.find((c) => String(c.id) === String(currentClassId || '').trim()) ??
    classes[0] ??
    null;

  if (!validClass) {
    return { classId: '', sectionId: '', hasValidScope: false };
  }

  const classIdStr = String(validClass.id);
  const classSections = sections.filter((s) => s.classId === validClass.id);
  const rawSec = String(currentSectionId || '').trim();
  const validSection =
    rawSec && rawSec !== 'all'
      ? classSections.find((s) => String(s.id) === rawSec) ?? classSections[0] ?? null
      : classSections[0] ?? null;

  if (!validSection) {
    return { classId: classIdStr, sectionId: '', hasValidScope: false };
  }

  return {
    classId: classIdStr,
    sectionId: String(validSection.id),
    hasValidScope: true,
  };
}
