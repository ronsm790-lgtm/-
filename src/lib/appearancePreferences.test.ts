import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CHANNEL_BACKGROUND_PRESETS,
  DEFAULT_APPEARANCE_PREFERENCES,
  FONT_FAMILY_STACKS,
  FONT_SIZE_ROOT_PX,
  HOME_BACKGROUND_PRESETS,
  resolveBackgroundStyle,
  sanitizeAppearancePreferences,
} from './appearancePreferences.ts';

test('sanitizeAppearancePreferences falls back cleanly on invalid payloads', () => {
  const res = sanitizeAppearancePreferences({ fontSize: 'huge', fontFamily: 'comic', themeMode: 'sepia' });
  assert.deepEqual(res, DEFAULT_APPEARANCE_PREFERENCES);
});

test('sanitizeAppearancePreferences preserves valid system phone font, sizes, dark theme, and channel backgrounds', () => {
  const res = sanitizeAppearancePreferences({
    fontSize: 'xlarge',
    fontFamily: 'system',
    themeMode: 'dark',
    homeBackground: { presetId: 'warm_gold', customImageUrl: null },
    channelBackgrounds: {
      public_school: { presetId: 'navy_pattern', customImageUrl: null },
    },
  });
  assert.equal(res.fontSize, 'xlarge');
  assert.equal(FONT_SIZE_ROOT_PX[res.fontSize], 20);
  assert.equal(res.fontFamily, 'system');
  assert.ok(FONT_FAMILY_STACKS.system.body.includes('-apple-system'));
  assert.equal(res.themeMode, 'dark');
  assert.equal(res.homeBackground.presetId, 'warm_gold');
  assert.equal(res.channelBackgrounds.public_school.presetId, 'navy_pattern');
});

test('resolveBackgroundStyle handles custom image and presets cleanly', () => {
  const customStyle = resolveBackgroundStyle(
    { presetId: 'custom', customImageUrl: 'data:image/jpeg;base64,abc' },
    CHANNEL_BACKGROUND_PRESETS,
    'light'
  );
  assert.ok(customStyle.backgroundImage?.includes('data:image/jpeg;base64,abc'));
  assert.equal(customStyle.backgroundSize, 'cover');

  const navyStyle = resolveBackgroundStyle(
    { presetId: 'navy_pattern' },
    CHANNEL_BACKGROUND_PRESETS,
    'light'
  );
  assert.equal(navyStyle.isDarkSurface, true);

  const homeDefaultDark = resolveBackgroundStyle(
    { presetId: 'default' },
    HOME_BACKGROUND_PRESETS,
    'dark'
  );
  assert.equal(homeDefaultDark.isDarkSurface, true);
});
