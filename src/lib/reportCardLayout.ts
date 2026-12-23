export interface AllResultsCardLayout {
  subjectCount: number;
  isMinisterial: boolean;
  targetHeightPx: number;
  rowHeightPx: number;
  logoSizePx: number;
  summaryBarHeightPx: number;
  signatureGapPx: number;
  subjectFontPx: number;
  numFontPx: number;
  numLgFontPx: number;
  numSmFontPx: number;
  thFontPx: number;
  thSubjectFontPx: number;
  thSubFontPx: number;
  noteFontPx: number;
  summaryFontPx: number;
  metaLabelFontPx: number;
  metaValueFontPx: number;
  footerFontPx: number;
  cellPadYPx: number;
  theadPadYPx: number;
  estimatedTotalHeightPx: number;
}

export const A4_LANDSCAPE_TARGET_HEIGHT_PX = 768;
export const A4_LANDSCAPE_MIN_ROW_HEIGHT_PX = 24;
export const A4_LANDSCAPE_MAX_ROW_HEIGHT_PX = 50;

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * Computes flexible, proportional row height and typography metrics for the
 * A4 landscape comprehensive report card (AllResultsReportSheet) based strictly
 * on the number of subjects and ministerial status.
 *
 * Keeps the footer tightly anchored below the grades summary with zero dead gap
 * while scaling rows up generously for fewer subjects (e.g. 9 for Grade 6) and
 * tightening smoothly for more subjects (e.g. 11 for Grades 4/5, 12-14+).
 */
export function computeAllResultsCardLayout(
  subjectCount: number,
  isMinisterial: boolean
): AllResultsCardLayout {
  const n = Math.max(1, Math.round(Number.isFinite(subjectCount) ? subjectCount : 1));

  const logoSizePx = n <= 9 ? 70 : n <= 11 ? 64 : n <= 13 ? 58 : 52;
  const headerEstPx = n <= 9 ? 108 : n <= 11 ? 103 : n <= 13 ? 98 : 92;
  const metaEstPx = n <= 9 ? 43 : 41;
  const theadEstPx = n <= 9 ? 60 : n <= 11 ? 56 : 52;
  const theadPadYPx = n <= 9 ? 5 : n <= 11 ? 4 : 3;

  const summaryBarHeightPx = isMinisterial
    ? n <= 9
      ? 36
      : n <= 11
        ? 32
        : 28
    : n <= 9
      ? 34
      : n <= 11
        ? 30
        : n <= 13
          ? 27
          : 25;

  const summaryBlockEstPx = isMinisterial
    ? summaryBarHeightPx + 4
    : summaryBarHeightPx * 2 + 8;

  const signatureGapPx = n <= 9 ? 14 : n <= 11 ? 10 : 8;
  const footerEstPx = n <= 9 ? 72 : n <= 11 ? 68 : 64;

  // Outer border/padding (24) + inner border/padding (19) + flex gap (8) + inner stack gaps (18)
  const structuralChromePx = 69;

  const fixedChromePx =
    structuralChromePx +
    headerEstPx +
    metaEstPx +
    theadEstPx +
    summaryBlockEstPx +
    footerEstPx;

  const rawRowHeight = (A4_LANDSCAPE_TARGET_HEIGHT_PX - fixedChromePx) / n;
  const rowHeightPx = round1(
    clamp(rawRowHeight, A4_LANDSCAPE_MIN_ROW_HEIGHT_PX, A4_LANDSCAPE_MAX_ROW_HEIGHT_PX)
  );

  const cellPadYPx = n <= 9 ? 5 : n <= 11 ? 4 : n <= 13 ? 3 : 2;

  const subjectFontPx = n <= 9 ? 16.5 : n <= 11 ? 15.5 : n <= 13 ? 14.5 : 13.5;
  const numFontPx = n <= 9 ? 17 : n <= 11 ? 16 : n <= 13 ? 15 : 14;
  const numLgFontPx = n <= 9 ? 18.5 : n <= 11 ? 17.5 : n <= 13 ? 16 : 15;
  const numSmFontPx = n <= 9 ? 14 : n <= 11 ? 13 : n <= 13 ? 12 : 11.5;
  const thFontPx = n <= 9 ? 14.5 : n <= 11 ? 13.5 : 13;
  const thSubjectFontPx = n <= 9 ? 16 : n <= 11 ? 15 : 14;
  const thSubFontPx = n <= 9 ? 12.2 : n <= 11 ? 11.8 : 11.2;
  const noteFontPx = n <= 9 ? 13.5 : n <= 11 ? 12.5 : 11.5;
  const summaryFontPx = n <= 9 ? 15 : n <= 11 ? 14 : 13;
  const metaLabelFontPx = n <= 9 ? 11.5 : 11;
  const metaValueFontPx = n <= 9 ? 15 : n <= 11 ? 14 : 13.5;
  const footerFontPx = n <= 9 ? 12 : 11.5;

  const estimatedTotalHeightPx = Math.round(fixedChromePx + rowHeightPx * n);

  return {
    subjectCount: n,
    isMinisterial,
    targetHeightPx: A4_LANDSCAPE_TARGET_HEIGHT_PX,
    rowHeightPx,
    logoSizePx,
    summaryBarHeightPx,
    signatureGapPx,
    subjectFontPx,
    numFontPx,
    numLgFontPx,
    numSmFontPx,
    thFontPx,
    thSubjectFontPx,
    thSubFontPx,
    noteFontPx,
    summaryFontPx,
    metaLabelFontPx,
    metaValueFontPx,
    footerFontPx,
    cellPadYPx,
    theadPadYPx,
    estimatedTotalHeightPx,
  };
}
