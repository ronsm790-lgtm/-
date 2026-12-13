import test from 'node:test';
import assert from 'node:assert/strict';
import {
  HOME_POST_CATEGORIES,
  OTHER_HOME_CATEGORY,
  SCHOOL_SIGNATURE,
  canManageHomePost,
  canViewerSeeHomePost,
  getAllowedTeacherScopes,
  getHomePostCategoryMeta,
  normalizeHomePostCategory,
  resolveAuthorSignature,
  validateAndNormalizeHomeAudience,
  validateHomePostInput,
} from './announcementRules.ts';

const classes = [
  { id: 1, name: 'الرابع العلمي' },
  { id: 2, name: 'الخامس العلمي' },
  { id: 3, name: 'السادس العلمي' },
];

const sections = [
  { id: 10, classId: 1, name: 'أ' },
  { id: 11, classId: 1, name: 'ب' },
  { id: 30, classId: 3, name: 'أ' },
  { id: 31, classId: 3, name: 'ب' },
];

test('categories, optional custom title, and flexible text/file/voice combinations validate accurately', () => {
  assert.deepEqual(HOME_POST_CATEGORIES, ['مهم', 'تنبيه', 'تنويه', 'عاجل', 'إعلان', 'عطلة رسمية']);
  assert.equal(OTHER_HOME_CATEGORY, 'أخرى');
  assert.equal(normalizeHomePostCategory('عاجل'), 'عاجل');
  assert.equal(normalizeHomePostCategory('urgent'), 'عاجل');
  assert.equal(normalizeHomePostCategory('holiday'), 'إعلان');
  assert.equal(normalizeHomePostCategory('تعليمات خاصة'), 'تعليمات خاصة');

  // Empty "أخرى" custom category rejected
  const missingCustomCat = validateHomePostInput({
    category: 'أخرى',
    customCategory: '   ',
    body: 'يرجى الانتباه',
  });
  assert.equal(missingCustomCat.valid, false);

  // Valid "أخرى" custom category preserved as category + fallback title
  const validCustomCat = validateHomePostInput({
    category: 'أخرى',
    customCategory: 'تعليمات خاصة',
    customTitle: '',
    body: 'إحضار الهوية المدرسية',
  });
  assert.equal(validCustomCat.valid, true);
  assert.equal(validCustomCat.category, 'تعليمات خاصة');
  assert.equal(validCustomCat.resolvedTitle, 'تعليمات خاصة');
  assert.equal(getHomePostCategoryMeta('تعليمات خاصة').label, 'تعليمات خاصة');

  // Empty post rejected
  const emptyCheck = validateHomePostInput({ category: 'تنبيه', customTitle: '', body: '' });
  assert.equal(emptyCheck.valid, false);

  // Text only (with default category title fallback)
  const textOnly = validateHomePostInput({ category: 'مهم', customTitle: '', body: 'يرجى الالتزام بالزي المدرسي' });
  assert.equal(textOnly.valid, true);
  assert.equal(textOnly.resolvedTitle, 'مهم');

  // Attachment only (no body text, custom title used)
  const fileOnly = validateHomePostInput({
    category: 'إعلان',
    customTitle: 'جدول المراجعة',
    body: '',
    attachments: [
      {
        id: 'att1',
        kind: 'document',
        url: 'https://example.com/file.pdf',
        fileName: 'plan.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 2048,
      },
    ],
  });
  assert.equal(fileOnly.valid, true);
  assert.equal(fileOnly.resolvedTitle, 'جدول المراجعة');

  // Voice note only
  const voiceOnly = validateHomePostInput({
    category: 'تنويه',
    body: '',
    voiceNote: {
      url: 'https://example.com/voice.webm',
      fileName: 'voice.webm',
      mimeType: 'audio/webm',
      sizeBytes: 4096,
      durationSec: 12,
    },
  });
  assert.equal(voiceOnly.valid, true);
  assert.equal(voiceOnly.resolvedTitle, 'تنويه');
});

test('author signature enforces school name for management and real fullName for teachers', () => {
  assert.equal(resolveAuthorSignature('owner', 'أحمد جاسم'), SCHOOL_SIGNATURE);
  assert.equal(resolveAuthorSignature('supervisor', 'علي كريم'), SCHOOL_SIGNATURE);
  assert.equal(resolveAuthorSignature('teacher', 'الأستاذ حسن طالب'), 'الأستاذ حسن طالب');
});

test('teacher scopes merge assignments + weekly schedules and reject school-wide all broadcasts', () => {
  const scopes = getAllowedTeacherScopes({
    teacherUsername: 't_hassan',
    assignments: [{ classId: 1, sectionId: 10, subjectId: 5 }],
    weeklySchedules: [
      {
        id: 'w1',
        academicYearId: 1,
        classId: 3,
        className: 'السادس العلمي',
        sectionId: 31,
        sectionName: 'ب',
        dayOfWeek: 'sunday',
        periodNumber: 1,
        startTime: '08:00',
        endTime: '08:45',
        subjectId: 5,
        subjectName: 'الرياضيات',
        teacherUsername: 't_hassan',
        teacherName: 'حسن طالب',
        isPublished: true,
        updatedBy: 'admin',
        createdAt: '2026-12-01',
        updatedAt: '2026-12-01',
      },
      {
        id: 'w2',
        academicYearId: 1,
        classId: 2,
        className: 'الخامس العلمي',
        sectionId: null,
        sectionName: null,
        dayOfWeek: 'monday',
        periodNumber: 2,
        startTime: '08:50',
        endTime: '09:35',
        subjectId: 6,
        subjectName: 'الفيزياء',
        teacherUsername: 'other_teacher',
        teacherName: 'غيره',
        isPublished: true,
        updatedBy: 'admin',
        createdAt: '2026-12-01',
        updatedAt: '2026-12-01',
      },
    ],
    classes,
    sections,
  });

  assert.equal(scopes.length, 2);
  assert.equal(scopes[0].classId, 1);
  assert.equal(scopes[0].sectionId, 10);
  assert.equal(scopes[1].classId, 3);
  assert.equal(scopes[1].sectionId, 31);

  // Teacher CANNOT broadcast to school-wide 'all'
  const blockedAll = validateAndNormalizeHomeAudience({
    role: 'teacher',
    allowedTeacherScopes: scopes,
    audienceMode: 'all',
    audienceTargets: [],
  });
  assert.equal(blockedAll.valid, false);

  // Teacher CANNOT target an unassigned class/section
  const blockedForeign = validateAndNormalizeHomeAudience({
    role: 'teacher',
    allowedTeacherScopes: scopes,
    audienceMode: 'section',
    audienceTargets: [{ classId: 2, className: 'الخامس العلمي', sectionId: null, sectionName: null }],
  });
  assert.equal(blockedForeign.valid, false);

  // Teacher CAN target all of their own assigned scopes without leaking 'all'
  const teacherOwnAll = validateAndNormalizeHomeAudience({
    role: 'teacher',
    allowedTeacherScopes: scopes,
    audienceMode: 'multi',
    audienceTargets: [],
    targetAllTeacherScopes: true,
  });
  assert.equal(teacherOwnAll.valid, true);
  assert.equal(teacherOwnAll.audienceTargetKeys.includes('all'), false);
  assert.deepEqual(teacherOwnAll.audienceTargetKeys, ['section:1:10', 'section:3:31']);

  // Owner CAN target school-wide 'all'
  const adminAll = validateAndNormalizeHomeAudience({
    role: 'owner',
    audienceMode: 'all',
    audienceTargets: [],
  });
  assert.equal(adminAll.valid, true);
  assert.deepEqual(adminAll.audienceTargetKeys, ['all']);
});

test('home feed visibility and manage permissions enforce targeting isolation', () => {
  const publicPost = {
    status: 'published' as const,
    audienceMode: 'all' as const,
    audienceTargets: [],
    audienceTargetKeys: ['all'],
    authorUsername: 'admin2026',
    createdBy: 'admin2026',
  };

  const scopedPost6B = {
    status: 'published' as const,
    audienceMode: 'section' as const,
    audienceTargets: [{ classId: 3, className: 'السادس العلمي', sectionId: 31, sectionName: 'ب' }],
    audienceTargetKeys: ['section:3:31'],
    authorUsername: 't_hassan',
    createdBy: 't_hassan',
  };

  // Student 6A sees public post, NOT 6B post; Student 6B sees both
  assert.equal(canViewerSeeHomePost({ kind: 'student', classId: 3, sectionId: 30 }, publicPost), true);
  assert.equal(canViewerSeeHomePost({ kind: 'student', classId: 3, sectionId: 30 }, scopedPost6B), false);
  assert.equal(canViewerSeeHomePost({ kind: 'student', classId: 3, sectionId: 31 }, scopedPost6B), true);

  // Public sees only school-wide published posts
  assert.equal(canViewerSeeHomePost({ kind: 'public' }, publicPost), true);
  assert.equal(canViewerSeeHomePost({ kind: 'public' }, scopedPost6B), false);

  // Teacher manages own post only, owner manages all
  assert.equal(canManageHomePost({ role: 'teacher', username: 't_hassan' }, scopedPost6B), true);
  assert.equal(canManageHomePost({ role: 'teacher', username: 'other_teacher' }, scopedPost6B), false);
  assert.equal(canManageHomePost({ role: 'owner', username: 'admin2026' }, scopedPost6B), true);
});
