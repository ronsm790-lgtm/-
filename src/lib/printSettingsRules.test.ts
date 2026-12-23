import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_PRINT_TYPOGRAPHY_SETTINGS,
  PRINT_FONT_PRESETS,
  PRINT_TYPOGRAPHY_LIMITS,
  buildPrintCssDeclaration,
  buildSafeCustomFontFaceCss,
  canRoleEditPrintSettings,
  resolveActivePrintSettings,
  resolvePrintFontStack,
  sanitizeCustomFontUrl,
  sanitizePrintTypographySettings,
} from './printSettingsRules.ts';

test('includes required Arabic official fonts and Word-compatible fonts with Arabic fallbacks', () => {
  const ids = PRINT_FONT_PRESETS.map((p) => p.id);
  for (const required of [
    'cairo',
    'tajawal',
    'ibm_plex_sans_arabic',
    'noto_naskh_arabic',
    'amiri',
    'traditional_arabic',
    'simplified_arabic',
    'arial',
    'times_new_roman',
  ]) {
    assert.ok(ids.includes(required as never), `Missing preset ${required}`);
  }

  const tradStack = resolvePrintFontStack({
    ...DEFAULT_PRINT_TYPOGRAPHY_SETTINGS,
    fontPresetId: 'traditional_arabic',
  });
  assert.match(tradStack, /"Traditional Arabic"/);
  assert.match(tradStack, /Noto Naskh Arabic/);

  const tnrStack = resolvePrintFontStack({
    ...DEFAULT_PRINT_TYPOGRAPHY_SETTINGS,
    fontPresetId: 'times_new_roman',
  });
  assert.match(tnrStack, /"Times New Roman"/);
  assert.match(tnrStack, /Noto Naskh Arabic/);
});

test('clamps independent text, heading, number, footer, and overallScale boundaries safely', () => {
  const clamped = sanitizePrintTypographySettings({
    headingSizePx: 99,
    textSizePx: 2,
    numberSizePx: 45,
    footerSizePx: 1,
    overallScale: 3.5,
  });

  assert.equal(clamped.headingSizePx, PRINT_TYPOGRAPHY_LIMITS.headingSizePx.max);
  assert.equal(clamped.textSizePx, PRINT_TYPOGRAPHY_LIMITS.textSizePx.min);
  assert.equal(clamped.numberSizePx, PRINT_TYPOGRAPHY_LIMITS.numberSizePx.max);
  assert.equal(clamped.footerSizePx, PRINT_TYPOGRAPHY_LIMITS.footerSizePx.min);
  assert.equal(clamped.overallScale, PRINT_TYPOGRAPHY_LIMITS.overallScale.max);
});

test('rejects unsafe custom font URLs and escapes custom @font-face cleanly', () => {
  assert.equal(sanitizeCustomFontUrl('javascript:alert(1)'), '');
  assert.equal(sanitizeCustomFontUrl('http://insecure.example/font.woff2'), '');
  assert.equal(sanitizeCustomFontUrl('https://cdn.example.com/a.woff2");body{display:none}'), '');
  assert.equal(sanitizeCustomFontUrl('data:text/html;base64,PHNjcmlwdD4='), '');

  const validHttps = sanitizeCustomFontUrl('https://cdn.school.edu/fonts/official-naskh.woff2');
  assert.equal(validHttps, 'https://cdn.school.edu/fonts/official-naskh.woff2');

  const validData = sanitizeCustomFontUrl('data:font/woff2;base64,d09GMgABAAAAAA==');
  assert.equal(validData, 'data:font/woff2;base64,d09GMgABAAAAAA==');

  const css = buildSafeCustomFontFaceCss({
    ...DEFAULT_PRINT_TYPOGRAPHY_SETTINGS,
    fontPresetId: 'custom',
    customFontName: 'My Official Font; } body {',
    customFontUrl: validData,
    customFontFormat: 'woff2',
  });
  assert.match(css, /@font-face/);
  assert.doesNotMatch(css, /body\s*\{/);
  assert.match(css, /format\("woff2"\)/);
});

test('generates isolated print CSS keeping text sizes and number sizes independent', () => {
  const css = buildPrintCssDeclaration({
    ...DEFAULT_PRINT_TYPOGRAPHY_SETTINGS,
    fontPresetId: 'ibm_plex_sans_arabic',
    headingSizePx: 20,
    textSizePx: 11,
    numberSizePx: 18,
    footerSizePx: 10,
    overallScale: 1.0,
    numberFontMode: 'mono_tabular',
  });

  assert.match(css, /--spacing:\s*4px\s*!important/);
  assert.match(css, /--print-heading-px:\s*20px/);
  assert.match(css, /--print-text-px:\s*11px/);
  assert.match(css, /--print-number-px:\s*18px/);
  assert.match(css, /--print-footer-px:\s*10px/);
  assert.match(css, /JetBrains Mono/);
  assert.match(css, /-webkit-text-size-adjust:\s*100%\s*!important/);
  assert.match(css, /@media print\s*\{[\s\S]*html\s*\{[\s\S]*font-size:\s*16px\s*!important/);
});

test('defaults print sheets strictly to Times New Roman with enlarged proportional text and numbers', () => {
  assert.equal(DEFAULT_PRINT_TYPOGRAPHY_SETTINGS.fontPresetId, 'times_new_roman');
  assert.equal(DEFAULT_PRINT_TYPOGRAPHY_SETTINGS.headingSizePx, 19);
  assert.equal(DEFAULT_PRINT_TYPOGRAPHY_SETTINGS.textSizePx, 14.5);
  assert.equal(DEFAULT_PRINT_TYPOGRAPHY_SETTINGS.numberSizePx, 16.5);
  assert.equal(DEFAULT_PRINT_TYPOGRAPHY_SETTINGS.footerSizePx, 12);

  const css = buildPrintCssDeclaration(DEFAULT_PRINT_TYPOGRAPHY_SETTINGS);
  assert.match(css, /"Times New Roman"/);
  assert.match(css, /--print-heading-px:\s*19px/);
  assert.match(css, /--print-text-px:\s*14\.5px/);
  assert.match(css, /--print-number-px:\s*16\.5px/);
  assert.match(css, /--print-footer-px:\s*12px/);
  assert.match(css, /\.font-mono\s*\{\s*font-family:\s*var\(--print-number-font-family\)\s*!important;/);
});

test('resolves per-year print settings override only when enabled, otherwise falls back to global', () => {
  const globalDoc = {
    id: 'global',
    scopeMode: 'global' as const,
    academicYearId: null,
    enabled: true,
    settings: { ...DEFAULT_PRINT_TYPOGRAPHY_SETTINGS, fontPresetId: 'amiri' as const },
    updatedByUsername: 'admin',
    updatedByName: 'المدير',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
  const disabledYearDoc = {
    id: 'year_2',
    scopeMode: 'per_year' as const,
    academicYearId: 2,
    enabled: false,
    settings: { ...DEFAULT_PRINT_TYPOGRAPHY_SETTINGS, fontPresetId: 'arial' as const },
    updatedByUsername: 'admin',
    updatedByName: 'المدير',
    updatedAt: '2026-01-02T00:00:00.000Z',
  };
  const enabledYearDoc = { ...disabledYearDoc, enabled: true };

  assert.equal(resolveActivePrintSettings(globalDoc, disabledYearDoc).settings.fontPresetId, 'amiri');
  assert.equal(resolveActivePrintSettings(globalDoc, disabledYearDoc).activeScope, 'global');
  assert.equal(resolveActivePrintSettings(globalDoc, enabledYearDoc).settings.fontPresetId, 'arial');
  assert.equal(resolveActivePrintSettings(globalDoc, enabledYearDoc).activeScope, 'per_year');
});

test('locks print settings editing strictly to owner and authorized supervisor', () => {
  assert.equal(canRoleEditPrintSettings({ role: 'owner', permissions: {} as never }), true);
  assert.equal(
    canRoleEditPrintSettings({ role: 'supervisor', permissions: { manageSettings: true } as never }),
    true
  );
  assert.equal(
    canRoleEditPrintSettings({ role: 'supervisor', permissions: { manageSettings: false } as never }),
    false
  );
  assert.equal(
    canRoleEditPrintSettings({ role: 'teacher', permissions: { manageSettings: true } as never }),
    false
  );
  assert.equal(canRoleEditPrintSettings({ role: 'student', permissions: {} }), false);
  assert.equal(canRoleEditPrintSettings(null), false);
});
