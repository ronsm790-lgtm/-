import {
  AlignmentType,
  Document,
  ImageRun,
  Packer,
  PageOrientation,
  Paragraph,
  SectionType,
  convertMillimetersToTwip,
} from 'docx';
import { jsPDF } from 'jspdf';

export type SheetOrientation = 'portrait' | 'landscape';

export interface A4FitRect {
  pageWidthMm: number;
  pageHeightMm: number;
  widthMm: number;
  heightMm: number;
  xMm: number;
  yMm: number;
  docxWidthPx: number;
  docxHeightPx: number;
}

export interface DecodedPngInfo {
  bytes: Uint8Array;
  widthPx: number;
  heightPx: number;
}

/**
 * Decodes a `data:image/png;base64,...` Data URL into raw bytes and reads its
 * pixel dimensions directly from the PNG IHDR header (browser- & Node-safe).
 */
export function dataUrlToPngBytesAndSize(dataUrl: string): DecodedPngInfo {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx === -1) {
    throw new Error('صيغة الصورة الملتقطة غير صالحة.');
  }
  const base64 = dataUrl.slice(commaIdx + 1).trim();
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }

  // Verify PNG signature (89 50 4E 47 0D 0A 1A 0A) + IHDR header (>= 24 bytes)
  if (
    bytes.length < 24 ||
    bytes[0] !== 0x89 ||
    bytes[1] !== 0x50 ||
    bytes[2] !== 0x4e ||
    bytes[3] !== 0x47
  ) {
    throw new Error('بيانات الصورة ليست بصيغة PNG صالحة.');
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const widthPx = view.getUint32(16, false);
  const heightPx = view.getUint32(20, false);

  if (!widthPx || !heightPx) {
    throw new Error('أبعاد الصورة الملتقطة غير صالحة.');
  }

  return { bytes, widthPx, heightPx };
}

/**
 * Computes exact centered A4 fit dimensions in millimeters (for jsPDF) and
 * 96-DPI CSS pixels (for Word OOXML ImageRun) preserving aspect ratio.
 */
export function computeA4FitDimensions(
  imgWidthPx: number,
  imgHeightPx: number,
  orientation: SheetOrientation,
  marginMm = 4
): A4FitRect {
  const pageWidthMm = orientation === 'landscape' ? 297 : 210;
  const pageHeightMm = orientation === 'landscape' ? 210 : 297;
  const safeMargin = Math.max(0, Math.min(marginMm, 20));

  const availW = Math.max(10, pageWidthMm - safeMargin * 2);
  const availH = Math.max(10, pageHeightMm - safeMargin * 2);
  const scale = Math.min(availW / imgWidthPx, availH / imgHeightPx);

  const widthMm = imgWidthPx * scale;
  const heightMm = imgHeightPx * scale;
  const xMm = (pageWidthMm - widthMm) / 2;
  const yMm = (pageHeightMm - heightMm) / 2;

  const docxWidthPx = Math.max(1, Math.round((widthMm * 96) / 25.4));
  const docxHeightPx = Math.max(1, Math.round((heightMm * 96) / 25.4));

  return {
    pageWidthMm,
    pageHeightMm,
    widthMm,
    heightMm,
    xMm,
    yMm,
    docxWidthPx,
    docxHeightPx,
  };
}

/**
 * Packages one or more PNG Data URLs into a crisp multi-page A4 PDF where each
 * page contains the exact visual image fitted proportionally within A4 bounds.
 */
export function buildImagePdfBytes(
  pngDataUrls: string[],
  orientation: SheetOrientation,
  marginMm = 4
): Uint8Array {
  if (pngDataUrls.length === 0) {
    throw new Error('لا توجد صفحات صالحة لإنشاء ملف PDF.');
  }

  const doc = new jsPDF({
    orientation,
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  pngDataUrls.forEach((dataUrl, idx) => {
    if (idx > 0) {
      doc.addPage('a4', orientation);
    }
    const { widthPx, heightPx } = dataUrlToPngBytesAndSize(dataUrl);
    const fit = computeA4FitDimensions(widthPx, heightPx, orientation, marginMm);
    doc.addImage(dataUrl, 'PNG', fit.xMm, fit.yMm, fit.widthMm, fit.heightMm, undefined, 'FAST');
  });

  return new Uint8Array(doc.output('arraybuffer'));
}

/**
 * Packages one or more PNG Data URLs into a genuine OOXML Word (.docx) file
 * where each page contains one centered, full-A4 fitted PNG image so layout,
 * Arabic shaping, tables, borders, and seals render identically everywhere.
 */
export async function buildImageDocxBytes(
  pngDataUrls: string[],
  orientation: SheetOrientation,
  marginMm = 4
): Promise<Uint8Array> {
  if (pngDataUrls.length === 0) {
    throw new Error('لا توجد صفحات صالحة لإنشاء ملف Word.');
  }

  const marginTwips = convertMillimetersToTwip(Math.max(0, Math.min(marginMm, 20)));
  // Note: `docx` createPageSize automatically swaps width/height when orientation === LANDSCAPE,
  // so base A4 dimensions must always be passed as portrait (210mm x 297mm).
  const baseWidthTwips = convertMillimetersToTwip(210);
  const baseHeightTwips = convertMillimetersToTwip(297);
  const docxOrientation =
    orientation === 'landscape' ? PageOrientation.LANDSCAPE : PageOrientation.PORTRAIT;

  const sections = pngDataUrls.map((dataUrl, idx) => {
    const { bytes, widthPx, heightPx } = dataUrlToPngBytesAndSize(dataUrl);
    const fit = computeA4FitDimensions(widthPx, heightPx, orientation, marginMm);

    return {
      properties: {
        ...(idx > 0 ? { type: SectionType.NEXT_PAGE } : {}),
        page: {
          size: {
            width: baseWidthTwips,
            height: baseHeightTwips,
            orientation: docxOrientation,
          },
          margin: {
            top: marginTwips,
            right: marginTwips,
            bottom: marginTwips,
            left: marginTwips,
            header: 0,
            footer: 0,
          },
        },
      },
      children: [
        new Paragraph({
          alignment: AlignmentType.CENTER,
          spacing: { before: 0, after: 0, line: 240 },
          children: [
            new ImageRun({
              data: bytes,
              transformation: {
                width: fit.docxWidthPx,
                height: fit.docxHeightPx,
              },
              type: 'png',
            }),
          ],
        }),
      ],
    };
  });

  const doc = new Document({
    creator: 'إعدادية المنتظر للبنين',
    title: 'وثيقة نتائج رسمية مصوّرة',
    sections,
  });

  const arrayBuffer = await Packer.toArrayBuffer(doc);
  return new Uint8Array(arrayBuffer);
}
