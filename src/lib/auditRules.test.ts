import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyAuditOperation,
  filterAuditLogs,
  filterStrictOperationsLogs,
  formatAuditActionTitleArabic,
  formatAuditDateParts,
  formatAuditRoleArabic,
  isStrictOperationsLogEntry,
} from './auditRules.ts';
import type { AuditLog } from '../types/school.ts';

test('classifyAuditOperation maps actions into canonical Arabic operation categories', () => {
  assert.equal(classifyAuditOperation('delete_student', 'حذف الطالب أحمد'), 'delete');
  assert.equal(classifyAuditOperation('create_student', 'إضافة طالب جديد'), 'add');
  assert.equal(classifyAuditOperation('save_grades', 'رصد درجات الشهر الأول'), 'entry');
  assert.equal(classifyAuditOperation('publish_grades', 'نشر نتائج السادس'), 'publish');
  assert.equal(classifyAuditOperation('export_report', 'تصدير كشف Excel'), 'export');
  assert.equal(classifyAuditOperation('update_settings', 'تحديث إعدادات المدرسة'), 'edit');
});

test('formatAuditDateParts extracts Arabic day, ISO date key, and exact 12-hour time', () => {
  const parts = formatAuditDateParts('2026-12-22T14:05:09.000Z');
  assert.match(parts.dateKey, /^\d{4}-\d{2}-\d{2}$/);
  assert.match(parts.timeText, /\d{1,2}:\d{2}:\d{2}\s[صم]/);
  assert.ok(parts.dayName.length > 0 && parts.dayName !== '—');
});

test('filterAuditLogs filters by category, role, dateKey, and free-text query', () => {
  const sample: AuditLog[] = [
    {
      id: 1,
      actorUsername: 'director',
      actorName: 'الأستاذ عدي عبدالكاظم',
      actorRole: 'owner',
      operationType: 'delete',
      action: 'delete_student',
      entityType: 'student',
      entityId: '101',
      targetLabel: 'أحمد علي حسن',
      summary: 'حذف الطالب أحمد علي حسن من السادس العلمي',
      createdAt: '2026-12-22T09:15:00.000Z',
    },
    {
      id: 2,
      actorUsername: 'teacher1',
      actorName: 'الأستاذ علي محمد',
      actorRole: 'teacher',
      operationType: 'entry',
      action: 'save_grades',
      entityType: 'grades',
      entityId: '50',
      targetLabel: 'الرياضيات - الشهر الأول',
      summary: 'إدخال 32 درجة',
      createdAt: '2026-12-21T11:30:00.000Z',
    },
  ];

  assert.equal(filterAuditLogs(sample, { category: 'delete' }).length, 1);
  assert.equal(filterAuditLogs(sample, { role: 'teacher' }).length, 1);
  assert.equal(filterAuditLogs(sample, { query: 'الرياضيات' }).length, 1);
  assert.equal(filterAuditLogs(sample, { dateKey: '2026-12-22' }).length, 1);
  assert.equal(formatAuditRoleArabic('owner'), 'المدير');
  assert.equal(formatAuditRoleArabic('teacher'), 'المدرس');
  assert.equal(formatAuditActionTitleArabic('student_deleted'), 'حذف طالب');
  assert.equal(formatAuditActionTitleArabic('student_created'), 'إضافة طالب');
  assert.equal(formatAuditActionTitleArabic('custom_delete_item'), 'حذف');
});

test('filterStrictOperationsLogs keeps only add, entry, edit, delete by owner, supervisor, or teacher', () => {
  const logs: AuditLog[] = [
    {
      id: 1,
      actorUsername: 'director',
      actorName: 'المدير',
      actorRole: 'owner',
      operationType: 'add',
      action: 'create_student',
      entityType: 'student',
      entityId: '1',
      summary: 'إضافة طالب',
      createdAt: '2026-12-23T08:00:00.000Z',
    },
    {
      id: 2,
      actorUsername: 'sup1',
      actorName: 'المعاون',
      actorRole: 'supervisor',
      operationType: 'edit',
      action: 'update_student',
      entityType: 'student',
      entityId: '2',
      summary: 'تعديل طالب',
      createdAt: '2026-12-23T08:10:00.000Z',
    },
    {
      id: 3,
      actorUsername: 't1',
      actorName: 'الأستاذ',
      actorRole: 'teacher',
      operationType: 'entry',
      action: 'save_grades',
      entityType: 'grades',
      entityId: '3',
      summary: 'إدخال درجات',
      createdAt: '2026-12-23T08:20:00.000Z',
    },
    {
      id: 4,
      actorUsername: 'director',
      actorName: 'المدير',
      actorRole: 'owner',
      operationType: 'delete',
      action: 'delete_student',
      entityType: 'student',
      entityId: '4',
      summary: 'حذف طالب',
      createdAt: '2026-12-23T08:30:00.000Z',
    },
    {
      id: 5,
      actorUsername: 'director',
      actorName: 'المدير',
      actorRole: 'owner',
      operationType: 'publish',
      action: 'publish_grades',
      entityType: 'grades',
      entityId: '5',
      summary: 'نشر درجات',
      createdAt: '2026-12-23T08:40:00.000Z',
    },
    {
      id: 6,
      actorUsername: 'director',
      actorName: 'المدير',
      actorRole: 'owner',
      operationType: 'export',
      action: 'export_report',
      entityType: 'report',
      entityId: '6',
      summary: 'تصدير كشف',
      createdAt: '2026-12-23T08:50:00.000Z',
    },
    {
      id: 7,
      actorUsername: 'student1',
      actorName: 'طالب',
      actorRole: 'student',
      operationType: 'add',
      action: 'create_objection',
      entityType: 'objection',
      entityId: '7',
      summary: 'إضافة اعتراض',
      createdAt: '2026-12-23T09:00:00.000Z',
    },
  ];

  const strict = filterStrictOperationsLogs(logs);
  assert.deepEqual(
    strict.map((l) => l.id),
    [1, 2, 3, 4]
  );
  assert.equal(isStrictOperationsLogEntry(logs[4]), false);
  assert.equal(isStrictOperationsLogEntry(logs[6]), false);
  assert.equal(filterStrictOperationsLogs(logs, { role: 'supervisor' }).length, 1);
  assert.equal(filterStrictOperationsLogs(logs, { category: 'entry' }).length, 1);
});

