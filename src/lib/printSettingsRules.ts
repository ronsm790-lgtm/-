import type {
  AdminRole,
  AdminUser,
  PrintCustomFontFormat,
  PrintFontPresetId,
  PrintNumberFontMode,
  PrintSettingsScopeMode,
  PrintTypographyDoc,
  PrintTypographySettings,
} from '../types/school.ts';

export interface PrintFontPresetSpec {
  id: Exclude<PrintFontPresetId, 'custom'>;
  label: string;
  category: 'arabic' | 'word';
  categoryLabel: string;
  description: string;
  cssStack: string;
}

export const PRINT_FONT_PRESETS: PrintFontPresetSpec[] = [
  {
    id: 'cairo',
    label: 'Cairo (القاهرة — رسمي حديث)',
    category: 'arabic',
    categoryLabel: 'خطوط عربية رسمية',
    description: 'خط عربي واضح وعصري وممتاز للجداول والبطاقات المدرسية.',
    cssStack: '"Cairo", "Tajawal", sans-serif',
  },
  {
    id: 'tajawal',
    label: 'Tajawal (تجوّل — معتمد ومتزن)',
    category: 'arabic',
    categoryLabel: 'خطوط عربية رسمية',
    description: 'خط أنيق ومتوازن للكتب الرسمية وكشوف الغياب والدرجات.',
    cssStack: '"Tajawal", "Cairo", sans-serif',
  },
  {
    id: 'ibm_plex_sans_arabic',
    label: 'IBM Plex Sans Arabic (هندسي دقيق)',
    category: 'arabic',
    categoryLabel: 'خطوط عربية رسمية',
    description: 'تباعد ممتاز بين الحروف والأرقام في الجداول الكثيفة.',
    cssStack: '"IBM Plex Sans Arabic", "Cairo", sans-serif',
  },
  {
    id: 'noto_naskh_arabic',
    label: 'Noto Naskh Arabic (نسخ رسمي)',
    category: 'arabic',
    categoryLabel: 'خطوط عربية رسمية',
    description: 'يحاكي خط النسخ الورقي الرسمي في الكتب الوزارية والشهادات.',
    cssStack: '"Noto Naskh Arabic", "Amiri", serif',
  },
  {
    id: 'amiri',
    label: 'Amiri (أميري — كلاسيكي)',
    category: 'arabic',
    categoryLabel: 'خطوط عربية رسمية',
    description: 'خط نسخ عربي تقليدي مناسب للشهادات والترويسات الرسمية.',
    cssStack: '"Amiri", "Noto Naskh Arabic", serif',
  },
  {
    id: 'traditional_arabic',
    label: 'Traditional Arabic (خط الوورد التقليدي)',
    category: 'word',
    categoryLabel: 'خطوط الوورد الشائعة',
    description: 'يستخدم خط الوورد المحلي إن توفر مع بديل Noto Naskh Arabic الآمن.',
    cssStack: '"Traditional Arabic", "Noto Naskh Arabic", "Amiri", serif',
  },
  {
    id: 'simplified_arabic',
    label: 'Simplified Arabic (الوورد المبسط)',
    category: 'word',
    categoryLabel: 'خطوط الوورد الشائعة',
    description: 'يستخدم Simplified Arabic إن توفر مع بديل IBM Plex Sans Arabic الآمن.',
    cssStack: '"Simplified Arabic", "IBM Plex Sans Arabic", "Cairo", sans-serif',
  },
  {
    id: 'arial',
    label: 'Arial (قياسي متوافق مع الوورد)',
    category: 'word',
    categoryLabel: 'خطوط الوورد الشائعة',
    description: 'يحاكي خط Arial القياسي مع بديل Cairo الواضح للعربية.',
    cssStack: 'Arial, "Cairo", "Tajawal", sans-serif',
  },
  {
    id: 'times_new_roman',
    label: 'Times New Roman (رسمي متوافق مع الوورد)',
    category: 'word',
    categoryLabel: 'خطوط الوورد الشائعة',
    description: 'يحاكي Times New Roman للأرقام والنصوص مع بديل Noto Naskh Arabic.',
    cssStack: '"Times New Roman", Times, "Noto Naskh Arabic", "Amiri", serif',
  },
];

export const PRINT_TYPOGRAPHY_LIMITS = {
  headingSizePx: { min: 12, max: 28, default: 19, step: 0.5 },
  textSizePx: { min: 9, max: 20, default: 14.5, step: 0.5 },
  numberSizePx: { min: 10, max: 26, default: 16.5, step: 0.5 },
  footerSizePx: { min: 8, max: 16, default: 12, step: 0.5 },
  overallScale: { min: 0.85, max: 1.2, default: 1.0, step: 0.01 },
} as const;

export const DEFAULT_PRINT_TYPOGRAPHY_SETTINGS: PrintTypographySettings = {
  fontPresetId: 'times_new_roman',
  customFontName: '',
  customFontUrl: '',
  customFontFormat: 'woff2',
  headingSizePx: PRINT_TYPOGRAPHY_LIMITS.headingSizePx.default,
  textSizePx: PRINT_TYPOGRAPHY_LIMITS.textSizePx.default,
  numberSizePx: PRINT_TYPOGRAPHY_LIMITS.numberSizePx.default,
  footerSizePx: PRINT_TYPOGRAPHY_LIMITS.footerSizePx.default,
  overallScale: PRINT_TYPOGRAPHY_LIMITS.overallScale.default,
  numberFontMode: 'inherit_print',
};

const VALID_PRESETS = new Set<PrintFontPresetId>([
  'cairo',
  'tajawal',
  'ibm_plex_sans_arabic',
  'noto_naskh_arabic',
  'amiri',
  'traditional_arabic',
  'simplified_arabic',
  'arial',
  'times_new_roman',
  'custom',
]);

const VALID_CUSTOM_FORMATS = new Set<PrintCustomFontFormat>(['woff2', 'ttf', 'otf']);
const VALID_NUMBER_MODES = new Set<PrintNumberFontMode>([
  'inherit_print',
  'tabular_sans',
  'mono_tabular',
]);

function clampStep(value: unknown, min: number, max: number, fallback: number, precision = 1): number {
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num)) return fallback;
  const clamped = Math.min(max, Math.max(min, num));
  const factor = Math.pow(10, precision);
  return Math.round(clamped * factor) / factor;
}

export function sanitizeCustomFontName(raw: unknown): string {
  const cleaned = String(raw ?? '')
    .replace(/[^a-zA-Z0-9\u0600-\u06FF _-]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 64);
  return cleaned || 'SchoolCustomPrintFont';
}

export function inferCustomFontFormatFromNameOrUrl(
  fileNameOrUrl: string,
  fallback: PrintCustomFontFormat = 'woff2'
): PrintCustomFontFormat {
  const lower = String(fileNameOrUrl || '').toLowerCase();
  if (lower.includes('.ttf') || lower.includes('font/ttf') || lower.includes('x-font-ttf')) {
    return 'ttf';
  }
  if (lower.includes('.otf') || lower.includes('font/otf') || lower.includes('font-sfnt')) {
    return 'otf';
  }
  if (lower.includes('.woff2') || lower.includes('font/woff2')) {
    return 'woff2';
  }
  return fallback;
}

export function sanitizeCustomFontUrl(raw: unknown): string {
  const value = String(raw ?? '').trim();
  if (!value) return '';
  if (value.length > 2_000_000) return '';

  const lower = value.toLowerCase();
  if (lower.startsWith('data:')) {
    const allowedDataPrefix =
      /^data:(?:font\/(?:woff2|woff|ttf|otf|sfnt)|application\/(?:font-woff2|font-woff|x-font-woff|x-font-ttf|font-sfnt|octet-stream));base64,[A-Za-z0-9+/=]+$/i;
    return allowedDataPrefix.test(value) ? value : '';
  }

  // Reject any CSS/HTML injection characters or whitespace on URLs
  if (/[\s"'`\\(){};<>]/.test(value)) return '';

  if (lower.startsWith('/')) {
    return /^\/[a-zA-Z0-9_./-]+$/.test(value) ? value : '';
  }

  if (lower.startsWith('https://')) {
    try {
      const parsed = new URL(value);
      if (parsed.protocol !== 'https:') return '';
      return parsed.toString();
    } catch {
      return '';
    }
  }

  return '';
}

export function sanitizePrintTypographySettings(
  input?: Partial<PrintTypographySettings> | null
): PrintTypographySettings {
  const raw = input && typeof input === 'object' ? input : {};
  const presetCandidate = raw.fontPresetId as PrintFontPresetId;
  const fontPresetId: PrintFontPresetId = VALID_PRESETS.has(presetCandidate)
    ? presetCandidate
    : DEFAULT_PRINT_TYPOGRAPHY_SETTINGS.fontPresetId;

  const customFontUrl = sanitizeCustomFontUrl(raw.customFontUrl);
  const customFontName = raw.customFontName ? sanitizeCustomFontName(raw.customFontName) : '';
  const formatCandidate = raw.customFontFormat as PrintCustomFontFormat;
  const customFontFormat: PrintCustomFontFormat = VALID_CUSTOM_FORMATS.has(formatCandidate)
    ? formatCandidate
    : inferCustomFontFormatFromNameOrUrl(customFontUrl, 'woff2');

  const numberModeCandidate = raw.numberFontMode as PrintNumberFontMode;
  const numberFontMode: PrintNumberFontMode = VALID_NUMBER_MODES.has(numberModeCandidate)
    ? numberModeCandidate
    : DEFAULT_PRINT_TYPOGRAPHY_SETTINGS.numberFontMode;

  return {
    fontPresetId: fontPresetId === 'custom' && !customFontUrl ? 'times_new_roman' : fontPresetId,
    customFontName,
    customFontUrl,
    customFontFormat,
    headingSizePx: clampStep(
      raw.headingSizePx,
      PRINT_TYPOGRAPHY_LIMITS.headingSizePx.min,
      PRINT_TYPOGRAPHY_LIMITS.headingSizePx.max,
      PRINT_TYPOGRAPHY_LIMITS.headingSizePx.default,
      1
    ),
    textSizePx: clampStep(
      raw.textSizePx,
      PRINT_TYPOGRAPHY_LIMITS.textSizePx.min,
      PRINT_TYPOGRAPHY_LIMITS.textSizePx.max,
      PRINT_TYPOGRAPHY_LIMITS.textSizePx.default,
      1
    ),
    numberSizePx: clampStep(
      raw.numberSizePx,
      PRINT_TYPOGRAPHY_LIMITS.numberSizePx.min,
      PRINT_TYPOGRAPHY_LIMITS.numberSizePx.max,
      PRINT_TYPOGRAPHY_LIMITS.numberSizePx.default,
      1
    ),
    footerSizePx: clampStep(
      raw.footerSizePx,
      PRINT_TYPOGRAPHY_LIMITS.footerSizePx.min,
      PRINT_TYPOGRAPHY_LIMITS.footerSizePx.max,
      PRINT_TYPOGRAPHY_LIMITS.footerSizePx.default,
      1
    ),
    overallScale: clampStep(
      raw.overallScale,
      PRINT_TYPOGRAPHY_LIMITS.overallScale.min,
      PRINT_TYPOGRAPHY_LIMITS.overallScale.max,
      PRINT_TYPOGRAPHY_LIMITS.overallScale.default,
      2
    ),
    numberFontMode,
  };
}

export function sanitizePrintTypographyDoc(
  raw: unknown,
  fallbackId = 'global'
): PrintTypographyDoc {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const id =
    typeof obj.id === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(obj.id) ? obj.id : fallbackId;
  const scopeMode: PrintSettingsScopeMode =
    obj.scopeMode === 'per_year' || id.startsWith('year_') ? 'per_year' : 'global';
  const academicYearId =
    typeof obj.academicYearId === 'number' && Number.isFinite(obj.academicYearId)
      ? obj.academicYearId
      : null;
  const enabled = scopeMode === 'global' ? true : Boolean(obj.enabled);

  return {
    id,
    scopeMode,
    academicYearId,
    enabled,
    settings: sanitizePrintTypographySettings(
      (obj.settings as Partial<PrintTypographySettings>) ?? undefined
    ),
    updatedByUsername:
      typeof obj.updatedByUsername === 'string' ? obj.updatedByUsername.trim().slice(0, 80) : '',
    updatedByName:
      typeof obj.updatedByName === 'string' ? obj.updatedByName.trim().slice(0, 120) : '',
    updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt : '',
  };
}

export function resolveActivePrintSettings(
  globalDoc: PrintTypographyDoc | null | undefined,
  yearDoc: PrintTypographyDoc | null | undefined
): {
  settings: PrintTypographySettings;
  activeScope: PrintSettingsScopeMode;
  sourceDoc: PrintTypographyDoc | null;
} {
  if (yearDoc && yearDoc.enabled) {
    return {
      settings: sanitizePrintTypographySettings(yearDoc.settings),
      activeScope: 'per_year',
      sourceDoc: yearDoc,
    };
  }
  if (globalDoc) {
    return {
      settings: sanitizePrintTypographySettings(globalDoc.settings),
      activeScope: 'global',
      sourceDoc: globalDoc,
    };
  }
  return {
    settings: { ...DEFAULT_PRINT_TYPOGRAPHY_SETTINGS },
    activeScope: 'global',
    sourceDoc: null,
  };
}

export function resolvePrintFontStack(settings: PrintTypographySettings): string {
  const safe = sanitizePrintTypographySettings(settings);
  if (safe.fontPresetId === 'custom' && safe.customFontUrl) {
    const family = sanitizeCustomFontName(safe.customFontName);
    return `"${family}", "Cairo", "Tajawal", sans-serif`;
  }
  const preset = PRINT_FONT_PRESETS.find((p) => p.id === safe.fontPresetId);
  return preset ? preset.cssStack : PRINT_FONT_PRESETS[0].cssStack;
}

export function resolvePrintNumberFontStack(settings: PrintTypographySettings): string {
  const safe = sanitizePrintTypographySettings(settings);
  if (safe.numberFontMode === 'mono_tabular') {
    return '"JetBrains Mono", "Cairo", monospace';
  }
  if (safe.numberFontMode === 'tabular_sans') {
    return '"Cairo", "Tajawal", Arial, sans-serif';
  }
  return resolvePrintFontStack(safe);
}

export function buildSafeCustomFontFaceCss(settings: PrintTypographySettings): string {
  if (settings.fontPresetId !== 'custom') return '';
  const url = sanitizeCustomFontUrl(settings.customFontUrl);
  if (!url) return '';
  const family = sanitizeCustomFontName(settings.customFontName);
  const format = VALID_CUSTOM_FORMATS.has(settings.customFontFormat)
    ? settings.customFontFormat
    : inferCustomFontFormatFromNameOrUrl(url, 'woff2');
  const formatCss =
    format === 'ttf' ? 'truetype' : format === 'otf' ? 'opentype' : 'woff2';

  return `@font-face {
  font-family: "${family}";
  src: url("${url}") format("${formatCss}");
  font-weight: 100 900;
  font-style: normal;
  font-display: swap;
}`;
}

export const PRINT_SCOPE_SELECTOR =
  '.print-a4-root, .a4-sheet, .a4-portrait-sheet, .a4-landscape-sheet, .print-sheet, .group-print-sheet';

function r(px: number): string {
  return `${Math.round(px * 10) / 10}px`;
}

/**
 * Generates strict, pixel-locked CSS for all printable A4 containers.
 * Completely isolates printed documents from user UI appearance settings (`html { font-size }`,
 * `--font-body`, `--font-display`) and OS/mobile font zoom, while maintaining independent
 * scaling between headings, texts, numbers/grades, and footers.
 */
export function buildPrintCssDeclaration(rawSettings: PrintTypographySettings): string {
  const settings = sanitizePrintTypographySettings(rawSettings);
  const fontStack = resolvePrintFontStack(settings);
  const numberStack = resolvePrintNumberFontStack(settings);
  const customFace = buildSafeCustomFontFaceCss(settings);
  const s = settings.overallScale;

  const headingPx = settings.headingSizePx * s;
  const subheadingPx = Math.max(10, settings.headingSizePx * 0.86) * s;
  const textPx = settings.textSizePx * s;
  const textSmPx = Math.max(8, settings.textSizePx * 0.88) * s;
  const textXsPx = Math.max(7.5, settings.textSizePx * 0.8) * s;
  const textLgPx = Math.max(10, settings.textSizePx * 1.08) * s;
  const numberPx = settings.numberSizePx * s;
  const numberSmPx = Math.max(8.5, settings.numberSizePx * 0.84) * s;
  const numberLgPx = settings.numberSizePx * 1.32 * s;
  const footerPx = settings.footerSizePx * s;

  const headingScale = Math.round((headingPx / 16) * 1000) / 1000;
  const textScale = Math.round((textPx / 12.5) * 1000) / 1000;
  const numberScale = Math.round((numberPx / 14) * 1000) / 1000;
  const footerScale = Math.round((footerPx / 11) * 1000) / 1000;

  return `${customFace ? `${customFace}\n` : ''}
:is(${PRINT_SCOPE_SELECTOR}) {
  --spacing: 4px !important;
  --font-body: ${fontStack};
  --font-display: ${fontStack};
  --font-formal: ${fontStack};
  --font-mono: ${numberStack};
  --print-font-family: ${fontStack};
  --print-number-font-family: ${numberStack};
  --print-heading-px: ${r(headingPx)};
  --print-subheading-px: ${r(subheadingPx)};
  --print-text-px: ${r(textPx)};
  --print-text-sm-px: ${r(textSmPx)};
  --print-text-xs-px: ${r(textXsPx)};
  --print-text-lg-px: ${r(textLgPx)};
  --print-number-px: ${r(numberPx)};
  --print-number-sm-px: ${r(numberSmPx)};
  --print-number-lg-px: ${r(numberLgPx)};
  --print-footer-px: ${r(footerPx)};
  --print-heading-scale: ${headingScale};
  --print-text-scale: ${textScale};
  --print-number-scale: ${numberScale};
  --print-footer-scale: ${footerScale};
  font-family: var(--print-font-family) !important;
  font-size: var(--print-text-px) !important;
  -webkit-text-size-adjust: 100% !important;
  text-size-adjust: 100% !important;
}

:is(${PRINT_SCOPE_SELECTOR}) *:not(.print-number):not(.print-number-sm):not(.print-number-lg):not(.print-dense-number):not(.print-dense-number-sm):not(.font-mono) {
  font-family: var(--print-font-family) !important;
}

:is(${PRINT_SCOPE_SELECTOR}) .font-mono {
  font-family: var(--print-number-font-family) !important;
}

:is(${PRINT_SCOPE_SELECTOR}) * {
  -webkit-text-size-adjust: 100% !important;
  text-size-adjust: 100% !important;
}

:is(${PRINT_SCOPE_SELECTOR}):not(.print-dense-sheet) h1,
:is(${PRINT_SCOPE_SELECTOR}):not(.print-dense-sheet) h2,
:is(${PRINT_SCOPE_SELECTOR}) .print-heading {
  font-size: var(--print-heading-px) !important;
  font-family: var(--print-font-family) !important;
}

:is(${PRINT_SCOPE_SELECTOR}):not(.print-dense-sheet) h3,
:is(${PRINT_SCOPE_SELECTOR}):not(.print-dense-sheet) h4,
:is(${PRINT_SCOPE_SELECTOR}) .print-subheading {
  font-size: var(--print-subheading-px) !important;
  font-family: var(--print-font-family) !important;
}

/* Neutralize Tailwind rem-based typography inside standard A4 sheets so UI fontSize (14-20px) never leaks */
:is(${PRINT_SCOPE_SELECTOR}):not(.print-dense-sheet) .text-xs {
  font-size: var(--print-text-sm-px);
}
:is(${PRINT_SCOPE_SELECTOR}):not(.print-dense-sheet) .text-sm {
  font-size: var(--print-text-px);
}
:is(${PRINT_SCOPE_SELECTOR}):not(.print-dense-sheet) .text-base {
  font-size: var(--print-text-lg-px);
}
:is(${PRINT_SCOPE_SELECTOR}):not(.print-dense-sheet) .text-lg {
  font-size: var(--print-subheading-px);
}
:is(${PRINT_SCOPE_SELECTOR}):not(.print-dense-sheet) .text-xl {
  font-size: var(--print-heading-px);
}
:is(${PRINT_SCOPE_SELECTOR}):not(.print-dense-sheet) .text-2xl {
  font-size: var(--print-number-lg-px);
}

/* Explicit semantic print typography hooks (highest precision, independent text vs numbers) */
:is(${PRINT_SCOPE_SELECTOR}) .print-text {
  font-size: var(--print-text-px) !important;
}
:is(${PRINT_SCOPE_SELECTOR}) .print-text-sm {
  font-size: var(--print-text-sm-px) !important;
}
:is(${PRINT_SCOPE_SELECTOR}) .print-text-xs {
  font-size: var(--print-text-xs-px) !important;
}
:is(${PRINT_SCOPE_SELECTOR}) .print-text-lg {
  font-size: var(--print-text-lg-px) !important;
}
:is(${PRINT_SCOPE_SELECTOR}) .print-number {
  font-size: var(--print-number-px) !important;
  font-family: var(--print-number-font-family) !important;
  font-variant-numeric: tabular-nums !important;
}
:is(${PRINT_SCOPE_SELECTOR}) .print-number-sm {
  font-size: var(--print-number-sm-px) !important;
  font-family: var(--print-number-font-family) !important;
  font-variant-numeric: tabular-nums !important;
}
:is(${PRINT_SCOPE_SELECTOR}) .print-number-lg {
  font-size: var(--print-number-lg-px) !important;
  font-family: var(--print-number-font-family) !important;
  font-variant-numeric: tabular-nums !important;
}
:is(${PRINT_SCOPE_SELECTOR}) .print-footer {
  font-size: var(--print-footer-px) !important;
}

/* Dense fixed-pagination rosters (50-row grades, 32-row attendance, 4x5 QR cards, seating maps) */
:is(${PRINT_SCOPE_SELECTOR}) .print-dense-heading {
  font-size: calc(11px * var(--print-heading-scale)) !important;
  font-family: var(--print-font-family) !important;
}
:is(${PRINT_SCOPE_SELECTOR}) .print-dense-text {
  font-size: calc(9.5px * var(--print-text-scale)) !important;
  font-family: var(--print-font-family) !important;
}
:is(${PRINT_SCOPE_SELECTOR}) .print-dense-text-xs {
  font-size: calc(8px * var(--print-text-scale)) !important;
  font-family: var(--print-font-family) !important;
}
:is(${PRINT_SCOPE_SELECTOR}) .print-dense-number {
  font-size: calc(10.2px * var(--print-number-scale)) !important;
  font-family: var(--print-number-font-family) !important;
  font-variant-numeric: tabular-nums !important;
}
:is(${PRINT_SCOPE_SELECTOR}) .print-dense-number-sm {
  font-size: calc(8.6px * var(--print-number-scale)) !important;
  font-family: var(--print-number-font-family) !important;
  font-variant-numeric: tabular-nums !important;
}
:is(${PRINT_SCOPE_SELECTOR}) .print-dense-footer {
  font-size: calc(9.5px * var(--print-footer-scale)) !important;
  font-family: var(--print-font-family) !important;
}

@media print {
  html {
    font-size: 16px !important;
    -webkit-text-size-adjust: 100% !important;
    text-size-adjust: 100% !important;
  }
}`;
}

export function canRoleEditPrintSettings(
  admin?: Pick<AdminUser, 'role' | 'permissions'> | { role?: AdminRole | string; permissions?: Partial<AdminUser['permissions']> } | null
): boolean {
  if (!admin) return false;
  if (admin.role === 'owner') return true;
  if (admin.role === 'supervisor') {
    return Boolean(admin.permissions?.manageSettings);
  }
  return false;
}
