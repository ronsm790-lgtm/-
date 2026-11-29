import test from 'node:test';
import assert from 'node:assert/strict';
import {
  groupControlEntriesByClassAndSection,
  resolveFilenameFromContentDisposition,
} from './controlGrouping';

test('groupControlEntriesByClassAndSection sorts scientific classes, sections, and student names أ -> ي', () => {
  const entries = [
    { fullName: 'ياسر كريم', className: 'السادس العلمي', sectionName: 'ب', score: 90 },
    { fullName: 'أحمد علي', className: 'الرابع العلمي', sectionName: 'ب', score: 85 },
    { fullName: 'زيد حسن', className: 'الرابع العلمي', sectionName: 'أ', score: 92 },
    { fullName: 'باسم محمد', className: 'الرابع العلمي', sectionName: 'أ', score: 88 },
    { fullName: 'حيدر جاسم', className: 'الخامس العلمي', sectionName: 'أ', score: 95 },
  ];

  const grouped = groupControlEntriesByClassAndSection(entries);

  assert.equal(grouped.length, 4);
  assert.deepEqual(
    grouped.map((g) => `${g.className}:${g.sectionName}`),
    ['الرابع العلمي:أ', 'الرابع العلمي:ب', 'الخامس العلمي:أ', 'السادس العلمي:ب']
  );
  assert.deepEqual(
    grouped[0].items.map((item) => item.fullName),
    ['باسم محمد', 'زيد حسن']
  );
});

test('resolveFilenameFromContentDisposition prioritizes RFC 5987 UTF-8 Arabic filename over underscore masks', () => {
  const arabic = 'بطاقة-درجات-علي-حسن.pdf';
  const header = `attachment; filename="__________.pdf"; filename*=UTF-8''${encodeURIComponent(arabic)}`;
  assert.equal(resolveFilenameFromContentDisposition(header, 'fallback.pdf'), arabic);
});

test('resolveFilenameFromContentDisposition ignores underscore-only ASCII filename and falls back to descriptive name', () => {
  const header = 'attachment; filename="_____.xlsx"';
  assert.equal(
    resolveFilenameFromContentDisposition(header, 'سجل-الدرجات.xlsx'),
    'سجل-الدرجات.xlsx'
  );
});

test('resolveFilenameFromContentDisposition accepts clean non-mask plain filename when UTF-8 header absent', () => {
  const header = 'attachment; filename="almuntadhar-report.pdf"';
  assert.equal(
    resolveFilenameFromContentDisposition(header, 'fallback.pdf'),
    'almuntadhar-report.pdf'
  );
});
