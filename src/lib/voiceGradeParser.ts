import type { Exam, Student, Subject, VoiceMatchCandidate } from '../types/school.ts';
import {
  matchIraqiExamSlot,
  normalizeArabicIndicDigits,
  normalizeArabicText,
} from './gradeRules.ts';

const RAW_ARABIC_WORD_NUMBERS: Record<string, number> = {
  'صفر': 0,
  'واحد': 1,
  'اثنان': 2,
  'اثنين': 2,
  'ثلاثة': 3,
  'ثلاث': 3,
  'اربعة': 4,
  'اربع': 4,
  'خمسة': 5,
  'خمس': 5,
  'ستة': 6,
  'ست': 6,
  'سبعة': 7,
  'سبع': 7,
  'ثمانية': 8,
  'ثمان': 8,
  'ثماني': 8,
  'تسعة': 9,
  'تسع': 9,
  'عشرة': 10,
  'عشر': 10,
  'احد عشر': 11,
  'احدعش': 11,
  'اثنا عشر': 12,
  'اثني عشر': 12,
  'اثنعش': 12,
  'ثلاثة عشر': 13,
  'ثلطعش': 13,
  'اربعة عشر': 14,
  'اربعطعش': 14,
  'خمسة عشر': 15,
  'خمسطعش': 15,
  'ستة عشر': 16,
  'سطعش': 16,
  'سبعة عشر': 17,
  'سبعطعش': 17,
  'ثمانية عشر': 18,
  'ثمنطعش': 18,
  'تسعة عشر': 19,
  'تسعطعش': 19,
  'عشرون': 20,
  'عشرين': 20,
  'ثلاثون': 30,
  'ثلاثين': 30,
  'اربعون': 40,
  'اربعين': 40,
  'خمسون': 50,
  'خمسين': 50,
  'ستون': 60,
  'ستين': 60,
  'سبعون': 70,
  'سبعين': 70,
  'ثمانون': 80,
  'ثمانين': 80,
  'تسعون': 90,
  'تسعين': 90,
  'مئة': 100,
  'ميه': 100,
  'مية': 100,
  'مائة': 100,
};

/**
 * Normalizes text for Arabic phonetic/token comparison.
 */
export function normalizeVoiceArabic(text: string): string {
  const withAsciiDigits = normalizeArabicIndicDigits(text || '');
  // Preserve decimal dots between digits, e.g. "98.5" or "98,5" -> "98.5"
  const normalizedDecimals = withAsciiDigits.replace(/(\d+)[,\،](\d+)/g, '$1.$2');

  return normalizeArabicText(normalizedDecimals)
    .replace(/[ًٌٍَُِّْـ]/g, '')
    .replace(/[,\،\-\/\:\;\!\؟\?\.()]/g, (m, offset, str) => {
      // Keep decimal point between digits
      if (m === '.' && /\d/.test(str[offset - 1] || '') && /\d/.test(str[offset + 1] || '')) {
        return '.';
      }
      return ' ';
    })
    .replace(/\s+/g, ' ')
    .trim();
}

const ARABIC_WORD_NUMBERS: Record<string, number> = {};
for (const [k, v] of Object.entries(RAW_ARABIC_WORD_NUMBERS)) {
  ARABIC_WORD_NUMBERS[normalizeVoiceArabic(k)] = v;
}

/**
 * Extracts a numeric score (0..100) from spoken Arabic transcript (either digits or word numbers).
 */
export function extractSpokenScore(rawTranscript: string): { score: number | null; remainderText: string } {
  const normalized = normalizeVoiceArabic(rawTranscript);

  // 1. Look for valid numeric scores (0..100 or 0..100.5), preferring the last valid score token in the phrase
  const digitMatches = Array.from(normalized.matchAll(/(?:^|\s)(\d+(?:\.\d+)?)(?=\s|$)/g));
  const validDigitMatches = digitMatches.filter((m) => {
    const val = parseFloat(m[1]);
    return Number.isFinite(val) && val >= 0 && val <= 100;
  });
  if (validDigitMatches.length > 0) {
    const lastMatch = validDigitMatches[validDigitMatches.length - 1];
    const token = lastMatch[1];
    const scoreVal = parseFloat(token);
    const startIdx = (lastMatch.index ?? 0) + (lastMatch[0].length - token.length);
    const remainder = `${normalized.slice(0, startIdx)} ${normalized.slice(startIdx + token.length)}`
      .replace(/\s+/g, ' ')
      .trim();
    return { score: scoreVal, remainderText: remainder };
  }

  // 2. Check compound Arabic words (e.g. "خمسة وثمانين" -> 85, "تسعين" -> 90, "مية" -> 100)
  const compoundRegex =
    /(?:^|\s+)(واحد|اثنان|اثنين|ثلاثه|ثلاث|اربعه|اربع|خمسه|خمس|سته|ست|سبعه|سبع|ثمانيه|ثمان|تسعه|تسع)\s*و?\s*(عشرين|ثلاثين|اربعين|خمسين|ستين|سبعين|ثمانين|تسعين|عشرون|ثلاثون|اربعون|خمسون|ستون|سبعون|ثمانون|تسعون)(?:\s+|$)/;
  const compoundMatch = normalized.match(compoundRegex);
  if (compoundMatch) {
    const unitWord = normalizeVoiceArabic(compoundMatch[1]);
    const tensWord = normalizeVoiceArabic(compoundMatch[2]);
    const unitVal = ARABIC_WORD_NUMBERS[unitWord] || 0;
    const tensVal = ARABIC_WORD_NUMBERS[tensWord] || 0;
    const total = tensVal + unitVal;
    const matchedSegment = compoundMatch[0].trim();
    const remainder = normalized.replace(matchedSegment, ' ').replace(/\s+/g, ' ').trim();
    return { score: total, remainderText: remainder };
  }

  // 3. Check single number words
  const sortedWords = Object.keys(ARABIC_WORD_NUMBERS).sort((a, b) => b.length - a.length);
  for (const word of sortedWords) {
    const regex = new RegExp(`(?:^|\\s+)${word}(?:\\s+|$)`);
    if (regex.test(normalized)) {
      const remainder = normalized
        .replace(new RegExp(`(?:^|\\s+)${word}(?=\\s+|$)`, 'gi'), ' ')
        .replace(/\s+/g, ' ')
        .trim();
      return { score: ARABIC_WORD_NUMBERS[word], remainderText: remainder };
    }
  }

  return { score: null, remainderText: normalized };
}

/**
 * Cleans the candidate name from spoken noise words like "درجة", "ماخذ", "الطالب", etc.
 */
export function cleanSpokenStudentName(spokenNamePart: string): string {
  const rawNoiseWords = [
    'درجة',
    'درجه',
    'درجته',
    'علامة',
    'علامه',
    'الدرجة',
    'الدرجه',
    'العلامة',
    'العلامه',
    'الطالب',
    'طالب',
    'المادة',
    'الماده',
    'مادة',
    'ماده',
    'بمادة',
    'بماده',
    'امتحان',
    'الامتحان',
    'تقييم',
    'التقييم',
    'ماخذ',
    'جايب',
    'حصل',
    'اخذ',
    'جاب',
    'سجل',
    'رصد',
    'ارصد',
    'نتيجة',
    'نتيجه',
    'النتيجة',
    'النتيجه',
    'من',
    'في',
    'عن',
    'اسمه',
    'الاسم',
  ];

  let cleaned = normalizeVoiceArabic(spokenNamePart);
  for (const noise of rawNoiseWords) {
    const normNoise = normalizeVoiceArabic(noise);
    const reg = new RegExp(`(?:^|\\s+)${normNoise}(?=\\s+|$)`, 'g');
    cleaned = cleaned.replace(reg, ' ');
  }
  return cleaned.replace(/\s+/g, ' ').trim();
}

export interface StudentMatchRankingResult<T extends { id: number; fullName: string }> {
  candidates: Array<{ student: T; confidence: number; matchReason: string }>;
  selectedStudent: T | null;
  confidence: number;
  isAmbiguous: boolean;
}

/**
 * Ranks all candidate students for a spoken Arabic name and flags ambiguous or uncertain matches.
 */
export function matchStudentCandidates<T extends { id: number; fullName: string }>(
  spokenName: string,
  students: T[]
): StudentMatchRankingResult<T> {
  const cleanSpoken = cleanSpokenStudentName(spokenName);
  if (!cleanSpoken || students.length === 0) {
    return { candidates: [], selectedStudent: null, confidence: 0, isAmbiguous: false };
  }

  const spokenTokens = cleanSpoken.split(' ').filter(Boolean);
  const scored: Array<{ student: T; confidence: number; matchReason: string }> = [];

  for (const st of students) {
    const normFullName = normalizeVoiceArabic(st.fullName);
    const candidateTokens = normFullName.split(' ').filter(Boolean);

    if (normFullName === cleanSpoken) {
      scored.push({ student: st, confidence: 1, matchReason: 'تطابق تام للاسم' });
      continue;
    }

    if (normFullName.includes(cleanSpoken) || cleanSpoken.includes(normFullName)) {
      const lengthRatio = Math.min(spokenTokens.length, candidateTokens.length) / Math.max(spokenTokens.length, candidateTokens.length);
      const confidence = Math.round((0.8 + lengthRatio * 0.16) * 100) / 100;
      scored.push({ student: st, confidence, matchReason: 'تطابق جزئي متسلسل' });
      continue;
    }

    let tokenMatches = 0;
    for (const sTok of spokenTokens) {
      if (candidateTokens.includes(sTok)) {
        tokenMatches += 1;
      } else if (sTok.length >= 3 && candidateTokens.some((ct) => ct.startsWith(sTok) || sTok.startsWith(ct))) {
        tokenMatches += 0.65;
      }
    }

    if (tokenMatches > 0) {
      const firstTokenMatch = Boolean(
        spokenTokens[0] && candidateTokens[0] && spokenTokens[0] === candidateTokens[0]
      );
      const matchScore =
        (tokenMatches / Math.max(spokenTokens.length, candidateTokens.length)) * 0.8 +
        (firstTokenMatch ? 0.15 : 0);
      if (matchScore >= 0.35) {
        scored.push({
          student: st,
          confidence: Math.round(Math.min(0.95, matchScore) * 100) / 100,
          matchReason: firstTokenMatch ? 'تطابق الاسم الأول والمقاطع' : 'تطابق مقاطع الاسم',
        });
      }
    }
  }

  scored.sort((a, b) => b.confidence - a.confidence);
  const topCandidates = scored.slice(0, 6);
  const top = topCandidates[0] ?? null;
  const second = topCandidates[1] ?? null;

  if (!top) {
    return { candidates: [], selectedStudent: null, confidence: 0, isAmbiguous: false };
  }

  const closeRunnerUp = Boolean(second && top.confidence - second.confidence < 0.14);
  const lowConfidence = top.confidence < 0.72;
  const exactDuplicateTie = Boolean(second && second.confidence === 1 && top.confidence === 1);
  const isAmbiguous = exactDuplicateTie || closeRunnerUp || lowConfidence;

  return {
    candidates: topCandidates,
    selectedStudent: top.student,
    confidence: top.confidence,
    isAmbiguous,
  };
}

/**
 * Finds best matching student based on Arabic name tokens and substring similarity.
 */
export function matchStudentBySpokenName<T extends { id: number; fullName: string }>(
  spokenName: string,
  students: T[]
): { student: T | null; confidence: number } {
  const res = matchStudentCandidates(spokenName, students);
  return {
    student: res.selectedStudent,
    confidence: res.confidence,
  };
}

const SPOKEN_SUBJECT_ALIASES: Array<{ phrase: string; targets: string[] }> = [
  { phrase: 'جرائم حزب البعث', targets: ['جرائم حزب البعث'] },
  { phrase: 'جرائم البعث', targets: ['جرائم حزب البعث'] },
  { phrase: 'الجرائم', targets: ['جرائم حزب البعث'] },
  { phrase: 'جرائم', targets: ['جرائم حزب البعث'] },
  { phrase: 'التربية الاسلامية', targets: ['التربية الإسلامية'] },
  { phrase: 'تربية اسلامية', targets: ['التربية الإسلامية'] },
  { phrase: 'الاسلامية', targets: ['التربية الإسلامية'] },
  { phrase: 'اسلامية', targets: ['التربية الإسلامية'] },
  { phrase: 'اللغة العربية', targets: ['اللغة العربية'] },
  { phrase: 'العربي', targets: ['اللغة العربية'] },
  { phrase: 'عربي', targets: ['اللغة العربية'] },
  { phrase: 'اللغة الانكليزية', targets: ['اللغة الإنكليزية'] },
  { phrase: 'الانكليزية', targets: ['اللغة الإنكليزية'] },
  { phrase: 'الانكليزي', targets: ['اللغة الإنكليزية'] },
  { phrase: 'انكليزي', targets: ['اللغة الإنكليزية'] },
  { phrase: 'اللغة الانجليزية', targets: ['اللغة الإنكليزية'] },
  { phrase: 'الانجليزية', targets: ['اللغة الإنكليزية'] },
  { phrase: 'الانجليزي', targets: ['اللغة الإنكليزية'] },
  { phrase: 'انجليزي', targets: ['اللغة الإنكليزية'] },
  { phrase: 'اللغة الكردية', targets: ['اللغة الكردية'] },
  { phrase: 'الكردية', targets: ['اللغة الكردية'] },
  { phrase: 'الكردي', targets: ['اللغة الكردية'] },
  { phrase: 'كردي', targets: ['اللغة الكردية'] },
  { phrase: 'الرياضيات', targets: ['الرياضيات'] },
  { phrase: 'رياضيات', targets: ['الرياضيات'] },
  { phrase: 'الفيزياء', targets: ['الفيزياء'] },
  { phrase: 'فيزياء', targets: ['الفيزياء'] },
  { phrase: 'الفيزيا', targets: ['الفيزياء'] },
  { phrase: 'فيزيا', targets: ['الفيزياء'] },
  { phrase: 'الكيمياء', targets: ['الكيمياء'] },
  { phrase: 'كيمياء', targets: ['الكيمياء'] },
  { phrase: 'الكيميا', targets: ['الكيمياء'] },
  { phrase: 'كيميا', targets: ['الكيمياء'] },
  { phrase: 'الاحياء', targets: ['الأحياء'] },
  { phrase: 'احياء', targets: ['الأحياء'] },
  { phrase: 'الحاسوب', targets: ['الحاسوب'] },
  { phrase: 'حاسوب', targets: ['الحاسوب'] },
  { phrase: 'حاسبات', targets: ['الحاسوب'] },
];

export function matchSpokenSubject(
  rawTranscript: string,
  subjects: Subject[],
  preferredClassId?: number | null
): { subject: Subject | null; matchedPhrase: string | null; remainderText: string } {
  const norm = normalizeVoiceArabic(rawTranscript);
  if (!norm || subjects.length === 0) {
    return { subject: null, matchedPhrase: null, remainderText: norm };
  }

  const candidateTerms: Array<{ phrase: string; subject: Subject }> = [];

  for (const sub of subjects) {
    if (sub.isActive === false) continue;
    candidateTerms.push({ phrase: normalizeVoiceArabic(sub.name), subject: sub });
  }

  for (const alias of SPOKEN_SUBJECT_ALIASES) {
    const normPhrase = normalizeVoiceArabic(alias.phrase);
    const targetSub = subjects.find((sub) => {
      if (sub.isActive === false) return false;
      if (preferredClassId && sub.classId !== null && sub.classId !== preferredClassId) return false;
      const normSub = normalizeVoiceArabic(sub.name);
      return alias.targets.some((t) => normalizeVoiceArabic(t) === normSub);
    }) ?? subjects.find((sub) => {
      if (sub.isActive === false) return false;
      const normSub = normalizeVoiceArabic(sub.name);
      return alias.targets.some((t) => normalizeVoiceArabic(t) === normSub);
    });
    if (targetSub) {
      candidateTerms.push({ phrase: normPhrase, subject: targetSub });
    }
  }

  // Prefer longest phrase first and scoped-to-class subjects over global duplicates
  candidateTerms.sort((a, b) => {
    if (b.phrase.length !== a.phrase.length) return b.phrase.length - a.phrase.length;
    const aScoped = preferredClassId && a.subject.classId === preferredClassId ? 1 : 0;
    const bScoped = preferredClassId && b.subject.classId === preferredClassId ? 1 : 0;
    return bScoped - aScoped;
  });

  for (const item of candidateTerms) {
    if (!item.phrase) continue;
    const regex = new RegExp(`(?:^|\\s)(?:ب?ماده\\s+)?(${item.phrase})(?=\\s|$)`);
    const m = norm.match(regex);
    if (m) {
      const remainderText = norm.replace(m[0], ' ').replace(/\s+/g, ' ').trim();
      return {
        subject: item.subject,
        matchedPhrase: m[1],
        remainderText,
      };
    }
  }

  return { subject: null, matchedPhrase: null, remainderText: norm };
}

const SPOKEN_EXAM_PATTERNS: Array<{ phrase: string; slot: string }> = [
  { phrase: 'الشهر الاول الفصل الثاني', slot: 'sem2Month1' },
  { phrase: 'الشهر الاول ف2', slot: 'sem2Month1' },
  { phrase: 'شهر اول فصل ثاني', slot: 'sem2Month1' },
  { phrase: 'الشهر الثالث', slot: 'sem2Month1' },
  { phrase: 'شهر ثالث', slot: 'sem2Month1' },
  { phrase: 'الشهر الثاني الفصل الثاني', slot: 'sem2Month2' },
  { phrase: 'الشهر الثاني ف2', slot: 'sem2Month2' },
  { phrase: 'شهر ثاني فصل ثاني', slot: 'sem2Month2' },
  { phrase: 'الشهر الرابع', slot: 'sem2Month2' },
  { phrase: 'شهر رابع', slot: 'sem2Month2' },
  { phrase: 'الشهر الاول الفصل الاول', slot: 'sem1Month1' },
  { phrase: 'الشهر الاول ف1', slot: 'sem1Month1' },
  { phrase: 'شهر اول فصل اول', slot: 'sem1Month1' },
  { phrase: 'الشهر الاول', slot: 'sem1Month1' },
  { phrase: 'شهر اول', slot: 'sem1Month1' },
  { phrase: 'اول شهر', slot: 'sem1Month1' },
  { phrase: 'الشهر الثاني الفصل الاول', slot: 'sem1Month2' },
  { phrase: 'الشهر الثاني ف1', slot: 'sem1Month2' },
  { phrase: 'شهر ثاني فصل اول', slot: 'sem1Month2' },
  { phrase: 'الشهر الثاني', slot: 'sem1Month2' },
  { phrase: 'شهر ثاني', slot: 'sem1Month2' },
  { phrase: 'ثاني شهر', slot: 'sem1Month2' },
  { phrase: 'سعي الفصل الاول', slot: 'sem1Average' },
  { phrase: 'السعي الاول', slot: 'sem1Average' },
  { phrase: 'سعي اول', slot: 'sem1Average' },
  { phrase: 'معدل الفصل الاول', slot: 'sem1Average' },
  { phrase: 'سعي الفصل الثاني', slot: 'sem2Average' },
  { phrase: 'السعي الثاني', slot: 'sem2Average' },
  { phrase: 'سعي ثاني', slot: 'sem2Average' },
  { phrase: 'معدل الفصل الثاني', slot: 'sem2Average' },
  { phrase: 'نصف السنه', slot: 'midyear' },
  { phrase: 'نص السنه', slot: 'midyear' },
  { phrase: 'السعي السنوي', slot: 'annualEffort' },
  { phrase: 'سعي سنوي', slot: 'annualEffort' },
  { phrase: 'الامتحان النهائي', slot: 'finalExam' },
  { phrase: 'امتحان نهائي', slot: 'finalExam' },
  { phrase: 'النهائي', slot: 'finalExam' },
  { phrase: 'نهائي', slot: 'finalExam' },
  { phrase: 'الدرجه النهائيه', slot: 'finalGrade' },
  { phrase: 'درجه نهائيه', slot: 'finalGrade' },
  { phrase: 'الدور الثاني', slot: 'secondRound' },
  { phrase: 'دور ثاني', slot: 'secondRound' },
];

export function matchSpokenExam(
  rawTranscript: string,
  exams: Exam[]
): { exam: Exam | null; matchedPhrase: string | null; remainderText: string } {
  const norm = normalizeVoiceArabic(rawTranscript);
  if (!norm || exams.length === 0) {
    return { exam: null, matchedPhrase: null, remainderText: norm };
  }

  const activeExams = exams.filter((e) => e.isActive !== false);

  // 1. Check exact/normalized exam names sorted longest first
  const byFullName = [...activeExams].sort(
    (a, b) => normalizeVoiceArabic(b.name).length - normalizeVoiceArabic(a.name).length
  );
  for (const ex of byFullName) {
    const normEx = normalizeVoiceArabic(ex.name);
    if (!normEx) continue;
    const regex = new RegExp(`(?:^|\\s)(${normEx.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})(?=\\s|$)`);
    const m = norm.match(regex);
    if (m) {
      return {
        exam: ex,
        matchedPhrase: m[1],
        remainderText: norm.replace(m[0], ' ').replace(/\s+/g, ' ').trim(),
      };
    }
  }

  // 2. Check Iraqi spoken patterns mapped to exam slot
  const sortedPatterns = [...SPOKEN_EXAM_PATTERNS].sort(
    (a, b) => b.phrase.length - a.phrase.length
  );
  for (const pat of sortedPatterns) {
    const normPat = normalizeVoiceArabic(pat.phrase);
    const regex = new RegExp(`(?:^|\\s)(?:امتحان\\s+)?(${normPat})(?=\\s|$)`);
    const m = norm.match(regex);
    if (m) {
      const targetExam = activeExams.find((e) => matchIraqiExamSlot(e.name) === pat.slot) ?? null;
      if (targetExam) {
        return {
          exam: targetExam,
          matchedPhrase: m[1],
          remainderText: norm.replace(m[0], ' ').replace(/\s+/g, ' ').trim(),
        };
      }
    }
  }

  return { exam: null, matchedPhrase: null, remainderText: norm };
}

export interface ParsedVoiceGradeCommand {
  rawTranscript: string;
  subject: Subject | null;
  subjectDetectedFromSpeech: boolean;
  exam: Exam | null;
  examDetectedFromSpeech: boolean;
  score: number | null;
  cleanedStudentQuery: string;
  candidates: VoiceMatchCandidate[];
  selectedStudent: Student | null;
  confidence: number;
  isAmbiguous: boolean;
}

/**
 * Parses full Arabic / Iraqi spoken grade entry:
 * Student Name + (optional Subject) + (optional Examination) + Score.
 * Never auto-saves; produces structured candidate selection for explicit review.
 */
export function parseVoiceGradeCommand(params: {
  rawTranscript: string;
  students: Student[];
  subjects: Subject[];
  exams: Exam[];
  defaultSubjectId?: number | null;
  defaultExamId?: number | null;
  preferredClassId?: number | null;
}): ParsedVoiceGradeCommand {
  let working = normalizeVoiceArabic(params.rawTranscript);

  // 1. Extract subject if spoken
  const subRes = matchSpokenSubject(working, params.subjects, params.preferredClassId);
  working = subRes.remainderText;
  const fallbackSubject = params.defaultSubjectId
    ? params.subjects.find((s) => s.id === params.defaultSubjectId) ?? null
    : null;
  const resolvedSubject = subRes.subject ?? fallbackSubject;

  // 2. Extract exam if spoken
  const examRes = matchSpokenExam(working, params.exams);
  working = examRes.remainderText;
  const fallbackExam = params.defaultExamId
    ? params.exams.find((e) => e.id === params.defaultExamId) ?? null
    : null;
  const resolvedExam = examRes.exam ?? fallbackExam;

  // 3. Extract score (digits or Arabic words)
  const scoreRes = extractSpokenScore(working);
  working = scoreRes.remainderText;

  // 4. Match student candidates from remaining spoken name
  const cleanedStudentQuery = cleanSpokenStudentName(working);
  const scopedPool = params.preferredClassId
    ? params.students.filter((s) => s.classId === params.preferredClassId)
    : params.students;
  const matchPool = scopedPool.length > 0 ? scopedPool : params.students;
  const ranking = matchStudentCandidates(cleanedStudentQuery, matchPool);

  return {
    rawTranscript: params.rawTranscript,
    subject: resolvedSubject,
    subjectDetectedFromSpeech: Boolean(subRes.subject),
    exam: resolvedExam,
    examDetectedFromSpeech: Boolean(examRes.exam),
    score: scoreRes.score,
    cleanedStudentQuery,
    candidates: ranking.candidates,
    selectedStudent: ranking.selectedStudent,
    confidence: ranking.confidence,
    isAmbiguous: ranking.isAmbiguous,
  };
}

export interface ParsedVoiceStudentCommand {
  fullName: string;
  inquiryCode: string | null;
  parentWhatsapp: string | null;
  classId: number | null;
  sectionId: number | null;
  isCreateOrUpdateIntent: boolean;
  confidenceWarnings: string[];
}

const SPOKEN_SECTION_LETTERS: Record<string, string> = {
  'الف': 'ا',
  'ألف': 'ا',
  'أ': 'ا',
  'ا': 'ا',
  'إ': 'ا',
  'باء': 'ب',
  'با': 'ب',
  'ب': 'ب',
  'جيم': 'ج',
  'ج': 'ج',
  'دال': 'د',
  'د': 'د',
  'هاء': 'ه',
  'ها': 'ه',
  'ه': 'ه',
  'هـ': 'ه',
  'واو': 'و',
  'و': 'و',
};

/**
 * Replaces spoken Arabic number sequences immediately following ID keywords into digits.
 */
function normalizeSpokenSingleDigitsAfterKeyword(text: string): string {
  const digitWordMap: Record<string, string> = {
    'صفر': '0',
    'واحد': '1',
    'اثنين': '2',
    'اثنان': '2',
    'تنين': '2',
    'ثلاثة': '3',
    'ثلاثه': '3',
    'ثلاث': '3',
    'اربعة': '4',
    'اربعه': '4',
    'اربع': '4',
    'خمسة': '5',
    'خمسه': '5',
    'خمس': '5',
    'ستة': '6',
    'سته': '6',
    'ست': '6',
    'سبعة': '7',
    'سبعه': '7',
    'سبع': '7',
    'ثمانية': '8',
    'ثمانيه': '8',
    'ثمان': '8',
    'تسعة': '9',
    'تسعه': '9',
    'تسع': '9',
  };

  return text.replace(
    /((?:هوية|هويه|الهوية|الهويه|بطاقته|بطاقة|رقمه|رقم\s+الاستعلام|استعلام)\s+)((?:(?:صفر|واحد|اثنين|اثنان|تنين|ثلاثة|ثلاثه|ثلاث|اربعة|اربعه|اربع|خمسة|خمسه|خمس|ستة|سته|ست|سبعة|سبعه|سبع|ثمانية|ثمانيه|ثمان|تسعة|تسعه|تسع|\d)\s*){4,14})/gi,
    (_full, prefix: string, seq: string) => {
      const tokens = seq.trim().split(/\s+/);
      const converted = tokens
        .map((t) => (/^\d+$/.test(t) ? t : digitWordMap[t] ?? ''))
        .join('');
      return converted.length >= 4 ? `${prefix}${converted} ` : _full;
    }
  );
}

/**
 * Parses an Arabic / Iraqi dictated command for adding, updating, or searching a student.
 * Examples:
 *  - "اضافة الطالب حيدر كريم علي هوية 2026990 واتساب 07701234567 السادس شعبة أ"
 *  - "سجل طالب اسمه مصطفى سعد جاسم بطاقته 2026 8841 صف رابع شعبة باء"
 */
export function parseVoiceStudentCommand(
  rawTranscript: string,
  classes: Array<{ id: number; name: string }>,
  sections: Array<{ id: number; classId: number; name: string }>
): ParsedVoiceStudentCommand {
  const confidenceWarnings: string[] = [];
  const baseAscii = normalizeArabicIndicDigits(rawTranscript || '')
    .replace(/\s+/g, ' ')
    .trim();

  // Merge spaced digit runs immediately following phone/ID labels e.g. "هوية 2026 9901" -> "هوية 20269901"
  let working = normalizeSpokenSingleDigitsAfterKeyword(baseAscii).replace(
    /((?:هوية|هويه|الهوية|الهويه|بطاقته|بطاقة|رقمه|رقم\s+الاستعلام|واتساب|موبايل|هاتف|تلفون|تلفونه)\s+)(\d+(?:\s+\d+)+)/gi,
    (_full, prefix: string, nums: string) => `${prefix}${nums.replace(/\s+/g, '')}`
  );

  // Extract phone numbers (Iraqi WhatsApp format 07xxxxxxxxx or +9647xxxxxxxxx)
  let parentWhatsapp: string | null = null;
  const phoneMatch = working.match(/(?:\+?964|0)?(7\d{9})\b/);
  if (phoneMatch) {
    parentWhatsapp = `0${phoneMatch[1]}`;
    working = working.replace(phoneMatch[0], ' ');
  }

  // Extract National ID / Inquiry Code (4..14 digits remaining)
  let inquiryCode: string | null = null;
  const idMatch = working.match(/\b(\d{4,14})\b/);
  if (idMatch) {
    inquiryCode = idMatch[1];
    working = working.replace(idMatch[0], ' ');
  }

  const normWorking = normalizeVoiceArabic(working);

  // Detect class mention (supports full name or Iraqi ordinal e.g. "رابع", "خامس", "سادس")
  let matchedClassId: number | null = null;
  const classMatchesList: Array<{ cls: { id: number; name: string }; normCls: string; trigger: string }> = [];
  for (const cls of classes) {
    const normCls = normalizeVoiceArabic(cls.name);
    const words = normCls.split(' ').filter(Boolean);
    const ordinal = words[0] || '';
    const bareOrdinal = ordinal.replace(/^ال/, '');
    if (normCls && normWorking.includes(normCls)) {
      classMatchesList.push({ cls, normCls, trigger: normCls });
    } else if (ordinal && normWorking.includes(ordinal)) {
      classMatchesList.push({ cls, normCls, trigger: ordinal });
    } else if (bareOrdinal && new RegExp(`(?:^|\\s)(?:صف\\s+)?${bareOrdinal}(?=\\s|$)`).test(normWorking)) {
      classMatchesList.push({ cls, normCls, trigger: bareOrdinal });
    }
  }
  const tokensToRemoveNormalized = new Set<string>();
  if (classMatchesList.length > 0) {
    classMatchesList.sort((a, b) => b.trigger.length - a.trigger.length);
    matchedClassId = classMatchesList[0].cls.id;
    for (const part of classMatchesList[0].normCls.split(' ')) {
      if (part) tokensToRemoveNormalized.add(part);
    }
    for (const part of classMatchesList[0].trigger.split(' ')) {
      if (part) tokensToRemoveNormalized.add(part);
    }
  }

  // Detect section mention ("شعبة أ", "شعبه الف", "بشعبة باء", etc.)
  let matchedSectionId: number | null = null;
  const candidateSections = matchedClassId
    ? sections.filter((s) => s.classId === matchedClassId)
    : sections;
  const secPhrase = normWorking.match(
    /(?:ب?شعبة|ب?شعبه|الشعبة|الشعبه)\s*(ألف|الف|باء|با|جيم|دال|هاء|ها|واو|[أاإبجدهو])/i
  );
  if (secPhrase) {
    const rawLetter = normalizeVoiceArabic(secPhrase[1]);
    const letter = SPOKEN_SECTION_LETTERS[rawLetter] ?? rawLetter;
    const hit = candidateSections.find((s) => normalizeVoiceArabic(s.name) === letter);
    if (hit) matchedSectionId = hit.id;
    tokensToRemoveNormalized.add(rawLetter);
    tokensToRemoveNormalized.add(letter);
  }

  // Strip command/dialect keywords while preserving original Arabic spelling (ى, ة)
  const noiseTokens = [
    'اضافة',
    'اضف',
    'تسجيل',
    'سجل',
    'تعديل',
    'عدل',
    'الطالب',
    'طالب',
    'اسمه',
    'اسم',
    'الاسم',
    'رقمه',
    'رقم',
    'الوطنية',
    'الوطنيه',
    'الوطني',
    'بطاقته',
    'البطاقة',
    'بطاقة',
    'بطاقه',
    'هويته',
    'هوية',
    'هويه',
    'الهوية',
    'الهويه',
    'استعلام',
    'الاستعلام',
    'واتساب',
    'الواتساب',
    'تلفونه',
    'تلفون',
    'هاتف',
    'موبايله',
    'موبايل',
    'ولي',
    'وليه',
    'الامر',
    'ابوه',
    'بالصف',
    'الصف',
    'صف',
    'السادس',
    'سادس',
    'الخامس',
    'خامس',
    'الرابع',
    'رابع',
    'العلمي',
    'علمي',
    'الادبي',
    'ادبي',
    'بشعبه',
    'بشعبة',
    'الشعبة',
    'الشعبه',
    'شعبة',
    'شعبه',
    'في',
    'من',
  ];
  for (const tok of noiseTokens) {
    tokensToRemoveNormalized.add(normalizeVoiceArabic(tok));
  }

  const rawWords = working
    .replace(/[ًٌٍَُِّْـ,\،\-\/\:\;\!\؟\?\.()]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);

  const cleanedName = rawWords
    .filter((word) => {
      const normWord = normalizeVoiceArabic(word);
      return normWord && !tokensToRemoveNormalized.has(normWord);
    })
    .join(' ')
    .trim();

  if (!cleanedName || cleanedName.length < 3) {
    confidenceWarnings.push('لم يتم التعرف على اسم الطالب بوضوح — يرجى مراجعته أو تعديله يدوياً.');
  }
  if (!inquiryCode) {
    confidenceWarnings.push('لم يُذكر رقم الهوية الوطنية في الإملاء — يرجى إدخاله في شاشة المراجعة.');
  }
  if (!matchedClassId) {
    confidenceWarnings.push('لم يُحدد الصف في الكلام — سيتم استخدام الصف الافتراضي المحدد في شاشة المراجعة.');
  }

  const hasExplicitAddAction = /(اضافة|إضافة|اضف|أضف|تسجيل|سجل|سجّل)/.test(baseAscii);

  return {
    fullName: cleanedName,
    inquiryCode,
    parentWhatsapp,
    classId: matchedClassId,
    sectionId: matchedSectionId,
    isCreateOrUpdateIntent: Boolean(inquiryCode || parentWhatsapp || hasExplicitAddAction),
    confidenceWarnings,
  };
}
