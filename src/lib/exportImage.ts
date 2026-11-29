import { getFontEmbedCSS, toPng } from 'html-to-image';
import {
  buildImageDocxBytes,
  buildImagePdfBytes,
  type SheetOrientation,
} from './imageDocumentBuilder.ts';

export type { SheetOrientation } from './imageDocumentBuilder.ts';

export interface CaptureOptions {
  pixelRatio?: number;
  backgroundColor?: string;
}

function sanitizeDownloadFilename(filename: string, defaultExt: string): string {
  const cleaned = String(filename || '')
    .trim()
    .replace(/[\\/:*?"<>|]/g, '-')
    .replace(/\s+/g, ' ');
  const base = cleaned || `وثيقة_إعدادية_المنتظر.${defaultExt}`;
  return base.toLowerCase().endsWith(`.${defaultExt.toLowerCase()}`) ? base : `${base}.${defaultExt}`;
}

function getAndroidDownloadBridge(): {
  saveBase64File?: (dataUrl: string, filename: string, mimeType: string) => void;
} | null {
  if (typeof window === 'undefined') return null;
  const bridge = (window as unknown as { AndroidDownloadBridge?: { saveBase64File?: (d: string, f: string, m: string) => void } }).AndroidDownloadBridge;
  return bridge && typeof bridge.saveBase64File === 'function' ? bridge : null;
}

export function dataUrlToUint8Array(dataUrl: string): Uint8Array {
  const commaIdx = dataUrl.indexOf(',');
  const base64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function uint8ArrayToBase64DataUrl(bytes: Uint8Array, mimeType: string): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return `data:${mimeType};base64,${btoa(binary)}`;
}

function triggerBlobDownload(bytes: Uint8Array, mimeType: string, filename: string) {
  const safeName = filename.trim() || 'ملف_المنتظر.bin';
  const bridge = getAndroidDownloadBridge();
  if (bridge?.saveBase64File) {
    bridge.saveBase64File(uint8ArrayToBase64DataUrl(bytes, mimeType), safeName, mimeType);
    return;
  }

  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy.buffer], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.style.display = 'none';
  link.href = url;
  link.download = safeName;
  document.body.appendChild(link);
  link.click();
  setTimeout(() => {
    link.remove();
    URL.revokeObjectURL(url);
  }, 15000);
}

export function downloadDataUrlAsPng(dataUrl: string, filename: string) {
  const safeName = sanitizeDownloadFilename(filename, 'png');
  const bridge = getAndroidDownloadBridge();
  if (bridge?.saveBase64File) {
    bridge.saveBase64File(dataUrl, safeName, 'image/png');
    return;
  }

  const bytes = dataUrlToUint8Array(dataUrl);
  triggerBlobDownload(bytes, 'image/png', safeName);
}

async function resolveFontConfig(sampleElement: HTMLElement): Promise<{
  fontEmbedCSS?: string;
  skipFonts: boolean;
}> {
  if (typeof document !== 'undefined' && document.fonts?.ready) {
    try {
      await document.fonts.ready;
    } catch {
      // Ignore font readiness check errors
    }
  }

  try {
    const fontEmbedCSS = await getFontEmbedCSS(sampleElement);
    return { fontEmbedCSS, skipFonts: false };
  } catch {
    return { fontEmbedCSS: '', skipFonts: true };
  }
}

async function captureWithFontConfig(
  element: HTMLElement,
  options: CaptureOptions,
  fontConfig: { fontEmbedCSS?: string; skipFonts: boolean }
): Promise<string> {
  const width = Math.max(1, element.scrollWidth, element.offsetWidth);
  const height = Math.max(1, element.scrollHeight, element.offsetHeight);

  const baseCaptureOpts = {
    pixelRatio: options.pixelRatio ?? 2.2,
    backgroundColor: options.backgroundColor ?? '#FFFFFF',
    cacheBust: false,
    width,
    height,
    style: {
      margin: '0',
      maxWidth: 'none',
      width: `${width}px`,
      height: `${height}px`,
      boxSizing: 'border-box',
    },
  };

  try {
    return await toPng(element, {
      ...baseCaptureOpts,
      skipFonts: fontConfig.skipFonts,
      ...(fontConfig.fontEmbedCSS !== undefined ? { fontEmbedCSS: fontConfig.fontEmbedCSS } : {}),
    });
  } catch {
    try {
      return await toPng(element, {
        ...baseCaptureOpts,
        skipFonts: true,
      });
    } catch {
      // Final safe fallback excluding broken cross-origin images so capture still completes
      const origin = typeof window !== 'undefined' ? window.location.origin : '';
      return toPng(element, {
        ...baseCaptureOpts,
        skipFonts: true,
        filter: (node) => {
          if (node instanceof HTMLImageElement) {
            const src = node.getAttribute('src') || '';
            if (src.startsWith('http') && origin && !src.startsWith(origin)) {
              return false;
            }
          }
          return true;
        },
      });
    }
  }
}

/**
 * Captures any printable DOM sheet as a crisp full-width PNG Data URL.
 */
export async function captureSheetToPng(
  element: HTMLElement,
  options: CaptureOptions = {}
): Promise<string> {
  const fontConfig = await resolveFontConfig(element);
  return captureWithFontConfig(element, options, fontConfig);
}

/**
 * Captures an array of printable DOM elements into high-resolution PNG Data URLs,
 * resolving Google Font embed CSS only once per batch for fast multi-page export.
 */
export async function captureElementsAsPngs(
  elements: HTMLElement[],
  options: CaptureOptions = {}
): Promise<string[]> {
  const validElements = elements.filter((el): el is HTMLElement => Boolean(el));
  if (validElements.length === 0) {
    throw new Error('لم يتم العثور على صفحات جاهزة للتصوير.');
  }

  const fontConfig = await resolveFontConfig(validElements[0]);
  const results: string[] = [];

  for (let i = 0; i < validElements.length; i++) {
    results.push(await captureWithFontConfig(validElements[i], options, fontConfig));
    if (i < validElements.length - 1) {
      await new Promise<void>((resolve) => setTimeout(resolve, 20));
    }
  }

  return results;
}

export function exportPngsAsPdf(
  pngDataUrls: string[],
  filename: string,
  orientation: SheetOrientation,
  marginMm = 4
) {
  const pdfBytes = buildImagePdfBytes(pngDataUrls, orientation, marginMm);
  const safeName = sanitizeDownloadFilename(filename, 'pdf');
  triggerBlobDownload(pdfBytes, 'application/pdf', safeName);
}

export async function exportPngsAsDocx(
  pngDataUrls: string[],
  filename: string,
  orientation: SheetOrientation,
  marginMm = 4
) {
  const docxBytes = await buildImageDocxBytes(pngDataUrls, orientation, marginMm);
  const safeName = sanitizeDownloadFilename(filename, 'docx');
  triggerBlobDownload(
    docxBytes,
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    safeName
  );
}

export async function downloadPngs(pngDataUrls: string[], baseFilename: string) {
  const cleanBase = baseFilename.replace(/\.png$/i, '');
  for (let i = 0; i < pngDataUrls.length; i++) {
    const suffix = pngDataUrls.length > 1 ? `-صفحة-${i + 1}` : '';
    downloadDataUrlAsPng(pngDataUrls[i], `${cleanBase}${suffix}.png`);
    if (i < pngDataUrls.length - 1) {
      await new Promise<void>((resolve) => setTimeout(resolve, 140));
    }
  }
}

export async function exportElementsAsPdf(
  elements: HTMLElement[],
  filename: string,
  orientation: SheetOrientation,
  options: CaptureOptions & { marginMm?: number } = {}
) {
  const pngs = await captureElementsAsPngs(elements, options);
  exportPngsAsPdf(pngs, filename, orientation, options.marginMm ?? 4);
}

export async function exportElementsAsDocx(
  elements: HTMLElement[],
  filename: string,
  orientation: SheetOrientation,
  options: CaptureOptions & { marginMm?: number } = {}
) {
  const pngs = await captureElementsAsPngs(elements, options);
  await exportPngsAsDocx(pngs, filename, orientation, options.marginMm ?? 4);
}

export async function exportElementsAsPngFiles(
  elements: HTMLElement[],
  baseFilename: string,
  options: CaptureOptions = {}
) {
  const pngs = await captureElementsAsPngs(elements, options);
  await downloadPngs(pngs, baseFilename);
}

const PRINT_STAGING_ID = 'print-image-staging';
const PRINT_STYLE_ID = 'print-image-page-style';

function cleanupPrintImageStaging() {
  if (typeof document === 'undefined') return;
  document.documentElement.removeAttribute('data-printing-images');
  document.getElementById(PRINT_STAGING_ID)?.remove();
  document.getElementById(PRINT_STYLE_ID)?.remove();
}

/**
 * Prints one or more PNG pages directly via browser print without `window.open`,
 * placing each image cleanly on its own exact A4 Portrait or Landscape sheet.
 */
export async function printPngsInBrowser(
  pngDataUrls: string[],
  orientation: SheetOrientation
): Promise<void> {
  if (typeof document === 'undefined' || pngDataUrls.length === 0) return;

  cleanupPrintImageStaging();

  const styleEl = document.createElement('style');
  styleEl.id = PRINT_STYLE_ID;
  styleEl.media = 'print';
  styleEl.textContent = `@page { size: A4 ${orientation}; margin: 0mm; }`;
  document.head.appendChild(styleEl);

  const staging = document.createElement('div');
  staging.id = PRINT_STAGING_ID;
  staging.setAttribute('data-orientation', orientation);

  const imgDecodePromises: Array<Promise<void>> = [];

  pngDataUrls.forEach((src, idx) => {
    const pageDiv = document.createElement('div');
    pageDiv.className =
      idx < pngDataUrls.length - 1 ? 'print-image-page print-image-page-break' : 'print-image-page';

    const img = document.createElement('img');
    img.src = src;
    img.alt = `صفحة طباعة ${idx + 1}`;
    pageDiv.appendChild(img);
    staging.appendChild(pageDiv);

    if (typeof img.decode === 'function') {
      imgDecodePromises.push(img.decode().catch(() => {}));
    }
  });

  document.body.appendChild(staging);
  document.documentElement.setAttribute('data-printing-images', orientation);

  await Promise.all(imgDecodePromises);
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

  let fallbackTimer: ReturnType<typeof setTimeout> | null = null;
  const finishCleanup = () => {
    if (fallbackTimer) {
      clearTimeout(fallbackTimer);
      fallbackTimer = null;
    }
    cleanupPrintImageStaging();
  };

  window.addEventListener('afterprint', finishCleanup, { once: true });
  fallbackTimer = setTimeout(finishCleanup, 60000);

  window.print();
}

export async function printElementsAsImages(
  elements: HTMLElement[],
  orientation: SheetOrientation,
  options: CaptureOptions = {}
): Promise<void> {
  const pngs = await captureElementsAsPngs(elements, options);
  await printPngsInBrowser(pngs, orientation);
}
