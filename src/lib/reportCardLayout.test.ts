import assert from 'node:assert/strict';
import test from 'node:test';
import {
  A4_LANDSCAPE_MAX_ROW_HEIGHT_PX,
  A4_LANDSCAPE_MIN_ROW_HEIGHT_PX,
  A4_LANDSCAPE_TARGET_HEIGHT_PX,
  computeAllResultsCardLayout,
} from './reportCardLayout.ts';

test('Grade 6 ministerial (9 subjects) expands rows and fonts generously to fill A4 landscape', () => {
  const g6 = computeAllResultsCardLayout(9, true);
  assert.equal(g6.subjectCount, 9);
  assert.ok(g6.rowHeightPx >= 40 && g6.rowHeightPx <= 46, `expected ~42px row height, got ${g6.rowHeightPx}`);
  assert.ok(g6.estimatedTotalHeightPx <= 776 && g6.estimatedTotalHeightPx >= 755);
  assert.equal(g6.logoSizePx, 70);
  assert.equal(g6.subjectFontPx, 16.5);
  assert.equal(g6.numLgFontPx, 18.5);
});

test('Grades 4 and 5 (11 subjects) balance rows and fonts tightly to fit A4 landscape with zero gap', () => {
  const g4 = computeAllResultsCardLayout(11, false);
  const g6 = computeAllResultsCardLayout(9, true);
  assert.ok(g4.rowHeightPx < g6.rowHeightPx, '11-subject rows should be shorter than 9-subject rows');
  assert.ok(g4.rowHeightPx >= 31 && g4.rowHeightPx <= 35, `expected ~33px row height, got ${g4.rowHeightPx}`);
  assert.ok(g4.estimatedTotalHeightPx <= 776 && g4.estimatedTotalHeightPx >= 755);
  assert.ok(g4.subjectFontPx < g6.subjectFontPx);
});

test('card row height decreases monotonically as subject count rises from 9 to 15', () => {
  const r9 = computeAllResultsCardLayout(9, false).rowHeightPx;
  const r10 = computeAllResultsCardLayout(10, false).rowHeightPx;
  const r11 = computeAllResultsCardLayout(11, false).rowHeightPx;
  const r12 = computeAllResultsCardLayout(12, false).rowHeightPx;
  const r13 = computeAllResultsCardLayout(13, false).rowHeightPx;
  const r15 = computeAllResultsCardLayout(15, false).rowHeightPx;
  assert.ok(r9 > r10 && r10 > r11 && r11 > r12 && r12 > r13 && r13 > r15);
  assert.ok(r13 >= A4_LANDSCAPE_MIN_ROW_HEIGHT_PX);
  assert.ok(r15 >= A4_LANDSCAPE_MIN_ROW_HEIGHT_PX);
});

test('extreme subject counts clamp safely without collapsing or overstretching', () => {
  const tiny = computeAllResultsCardLayout(4, false);
  assert.equal(tiny.rowHeightPx, A4_LANDSCAPE_MAX_ROW_HEIGHT_PX);
  assert.ok(tiny.estimatedTotalHeightPx < A4_LANDSCAPE_TARGET_HEIGHT_PX);

  const huge = computeAllResultsCardLayout(22, false);
  assert.equal(huge.rowHeightPx, A4_LANDSCAPE_MIN_ROW_HEIGHT_PX);
  assert.ok(huge.estimatedTotalHeightPx > A4_LANDSCAPE_TARGET_HEIGHT_PX);
});
