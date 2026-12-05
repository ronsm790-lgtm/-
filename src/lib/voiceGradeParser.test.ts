import assert from 'node:assert/strict';
import test from 'node:test';
import type { Exam, Student, Subject } from '../types/school.ts';
import {
  extractSpokenScore,
  matchStudentBySpokenName,
  matchStudentCandidates,
  parseVoiceGradeCommand,
  parseVoiceStudentCommand,
} from './voiceGradeParser.ts';

test('extractSpokenScore extracts Arabic-Indic digits and Latin decimals without confusing National IDs', () => {
  const res1 = extractSpokenScore('الطالب حيدر علي حسين ٩٥');
  assert.equal(res1.score, 95);
  assert.equal(res1.remainderText.includes('حيدر'), true);

  const res2 = extractSpokenScore('مصطفى كريم 87.5');
  assert.equal(res2.score, 87.5);
  assert.equal(res2.remainderText.includes('مصطفي'), true);

  const res3 = extractSpokenScore('احمد خمسة وثمانين');
  assert.equal(res3.score, 85);
});

test('matchStudentBySpokenName finds student reliably across Arabic variants and flags ambiguous matches', () => {
  const students = [
    { id: 1, fullName: 'حيدر علي حسين الكعبي' },
    { id: 2, fullName: 'مصطفى كريم جاسم الموسوي' },
    { id: 3, fullName: 'علي رضا حسن التميمي' },
    { id: 4, fullName: 'علي رضا قاسم المعموري' },
  ];
  const hit = matchStudentBySpokenName('درجة الطالب حيدر علي حسين', students);
  assert.equal(hit.student?.id, 1);
  assert.ok(hit.confidence >= 0.72);

  const ambiguous = matchStudentCandidates('علي رضا', students);
  assert.equal(ambiguous.candidates.length >= 2, true);
  assert.equal(ambiguous.isAmbiguous, true);
});

test('parseVoiceStudentCommand extracts name, national ID (including spoken/spaced digits), WhatsApp, class and Iraqi section names', () => {
  const classes = [
    { id: 1, name: 'الرابع العلمي' },
    { id: 2, name: 'الخامس العلمي' },
    { id: 3, name: 'السادس العلمي' },
  ];
  const sections = [
    { id: 10, classId: 3, name: 'أ' },
    { id: 11, classId: 3, name: 'ب' },
    { id: 12, classId: 1, name: 'أ' },
  ];

  const cmd = parseVoiceStudentCommand(
    'اضافة الطالب زيد كريم هاشم هوية 2026955 واتساب 07701234567 السادس شعبة باء',
    classes,
    sections
  );

  assert.equal(cmd.fullName, 'زيد كريم هاشم');
  assert.equal(cmd.inquiryCode, '2026955');
  assert.equal(cmd.parentWhatsapp, '07701234567');
  assert.equal(cmd.classId, 3);
  assert.equal(cmd.sectionId, 11);
  assert.equal(cmd.isCreateOrUpdateIntent, true);

  const spokenDigitsCmd = parseVoiceStudentCommand(
    'سجل طالب اسمه مهند طارق علي هوية اثنين صفر اثنين ستة تسعة واحد رابع شعبة ألف',
    classes,
    sections
  );
  assert.equal(spokenDigitsCmd.fullName, 'مهند طارق علي');
  assert.equal(spokenDigitsCmd.inquiryCode, '202691');
  assert.equal(spokenDigitsCmd.classId, 1);
  assert.equal(spokenDigitsCmd.sectionId, 12);

  const searchOnly = parseVoiceStudentCommand('مصطفى كريم', classes, sections);
  assert.equal(searchOnly.isCreateOrUpdateIntent, false);
  assert.equal(searchOnly.fullName, 'مصطفى كريم');
});

test('parseVoiceGradeCommand extracts student, spoken subject, spoken exam, and score accurately', () => {
  const students: Student[] = [
    { id: 1, academicYearId: 1, fullName: 'علي كريم جاسم', inquiryCode: '202601', classId: 1, sectionId: 10, isActive: true, notes: '', createdAt: '', updatedAt: '' },
    { id: 2, academicYearId: 1, fullName: 'حسن محمد عباس', inquiryCode: '202602', classId: 1, sectionId: 10, isActive: true, notes: '', createdAt: '', updatedAt: '' },
  ];
  const subjects: Subject[] = [
    { id: 10, academicYearId: 1, name: 'الرياضيات', maxScore: 100, displayOrder: 1, classId: 1, sectionId: null, isActive: true },
    { id: 11, academicYearId: 1, name: 'اللغة الإنكليزية', maxScore: 100, displayOrder: 2, classId: 1, sectionId: null, isActive: true },
  ];
  const exams: Exam[] = [
    { id: 100, academicYearId: 1, name: 'الشهر الأول (الفصل الأول)', displayOrder: 1, isActive: true, academicYear: '2025 - 2026', createdAt: '' },
    { id: 101, academicYearId: 1, name: 'نصف السنة', displayOrder: 4, isActive: true, academicYear: '2025 - 2026', createdAt: '' },
  ];

  const parsed = parseVoiceGradeCommand({
    rawTranscript: 'الطالب علي كريم جاسم رياضيات نصف السنة 88',
    students,
    subjects,
    exams,
    preferredClassId: 1,
  });

  assert.equal(parsed.selectedStudent?.id, 1);
  assert.equal(parsed.subject?.id, 10);
  assert.equal(parsed.subjectDetectedFromSpeech, true);
  assert.equal(parsed.exam?.id, 101);
  assert.equal(parsed.examDetectedFromSpeech, true);
  assert.equal(parsed.score, 88);
  assert.equal(parsed.isAmbiguous, false);

  const aliasParsed = parseVoiceGradeCommand({
    rawTranscript: 'حسن محمد انكليزي شهر اول خمسة وتسعين',
    students,
    subjects,
    exams,
    preferredClassId: 1,
  });
  assert.equal(aliasParsed.selectedStudent?.id, 2);
  assert.equal(aliasParsed.subject?.id, 11);
  assert.equal(aliasParsed.exam?.id, 100);
  assert.equal(aliasParsed.score, 95);
});

