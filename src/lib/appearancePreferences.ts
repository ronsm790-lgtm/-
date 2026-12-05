export type FontSizeOption = 'small' | 'normal' | 'large' | 'xlarge';
export type FontFamilyOption = 'system' | 'tajawal' | 'cairo' | 'amiri';
export type ThemeMode = 'light' | 'dark';

export interface BackgroundChoice {
  presetId: string;
  customImageUrl?: string | null;
}

export interface AppearancePreferences {
  fontSize: FontSizeOption;
  fontFamily: FontFamilyOption;
  themeMode: ThemeMode;
  homeBackground: BackgroundChoice;
  channelBackgrounds: Record<string, BackgroundChoice>;
}

export const APPEARANCE_STORAGE_KEY = 'almuntadhar_appearance_prefs_v1';

export const FONT_SIZE_ROOT_PX: Record<FontSizeOption, number> = {
  small: 14,
  normal: 16,
  large: 18,
  xlarge: 20,
};

export const FONT_SIZE_LABELS: Record<FontSizeOption, { label: string; sample: string }> = {
  small: { label: 'صغير', sample: '١٤ px' },
  normal: { label: 'عادي', sample: '١٦ px' },
  large: { label: 'كبير', sample: '١٨ px' },
  xlarge: { label: 'كبير جداً', sample: '٢٠ px' },
};

export const FONT_FAMILY_STACKS: Record<FontFamilyOption, { body: string; display: string; label: string; subtitle: string }> = {
  system: {
    body: 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
    display: 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
    label: 'خط الهاتف الافتراضي',
    subtitle: 'يعتمد تلقائياً على خط نظام جهازك',
  },
  tajawal: {
    body: '"Tajawal", system-ui, sans-serif',
    display: '"Cairo", "Tajawal", system-ui, sans-serif',
    label: 'خط تجوّل (Tajawal)',
    subtitle: 'خط عربي عصري واضح للقراءة',
  },
  cairo: {
    body: '"Cairo", "Tajawal", system-ui, sans-serif',
    display: '"Cairo", system-ui, sans-serif',
    label: 'خط القاهرة (Cairo)',
    subtitle: 'خط هندسي متوازن للعناوين والجداول',
  },
  amiri: {
    body: '"Amiri", "Cairo", Georgia, serif',
    display: '"Amiri", "Cairo", serif',
    label: 'خط أميري الكلاسيكي (Amiri)',
    subtitle: 'طابع رسمي وتراثي أصيل',
  },
};

export interface BackgroundPresetSpec {
  id: string;
  label: string;
  swatch: string;
  backgroundColor: string;
  backgroundImage?: string;
}

export const HOME_BACKGROUND_PRESETS: BackgroundPresetSpec[] = [
  {
    id: 'default',
    label: 'الافتراضي الرسمي',
    swatch: 'linear-gradient(135deg, #F8FAFC 0%, #EEF2F7 100%)',
    backgroundColor: '#F8FAFC',
  },
  {
    id: 'navy_aura',
    label: 'تدرج كحلي هادئ',
    swatch: 'linear-gradient(135deg, #E2E8F0 0%, #DBEAFE 55%, #F8FAFC 100%)',
    backgroundColor: '#EFF6FF',
    backgroundImage: 'linear-gradient(160deg, #E0ECFF 0%, #F8FAFC 52%, #F1F5F9 100%)',
  },
  {
    id: 'warm_gold',
    label: 'دفء ذهبي كلاسيكي',
    swatch: 'linear-gradient(135deg, #FEF9E7 0%, #FBF3D5 50%, #F8FAFC 100%)',
    backgroundColor: '#FFFBEB',
    backgroundImage: 'linear-gradient(155deg, #FEF3C7 0%, #FFFDF5 55%, #F8FAFC 100%)',
  },
  {
    id: 'emerald_calm',
    label: 'أخضر زمردي هادئ',
    swatch: 'linear-gradient(135deg, #ECFDF5 0%, #E0F2FE 100%)',
    backgroundColor: '#ECFDF5',
    backgroundImage: 'linear-gradient(150deg, #D1FAE5 0%, #F0FDF4 50%, #F8FAFC 100%)',
  },
  {
    id: 'geometric_dots',
    label: 'نقش هندسي خفيف',
    swatch: 'radial-gradient(#CBD5E1 1.5px, #F8FAFC 1.5px)',
    backgroundColor: '#F8FAFC',
    backgroundImage: 'radial-gradient(rgba(11, 31, 58, 0.11) 1.2px, transparent 1.2px)',
  },
];

export const CHANNEL_BACKGROUND_PRESETS: BackgroundPresetSpec[] = [
  {
    id: 'default',
    label: 'الافتراضي الفاتح',
    swatch: '#F1F5F9',
    backgroundColor: '#F1F5F9',
  },
  {
    id: 'telegram_sand',
    label: 'كريمي دافئ (مريح للعين)',
    swatch: 'linear-gradient(135deg, #FBF6EA 0%, #F3EAD3 100%)',
    backgroundColor: '#FBF6EA',
    backgroundImage:
      'radial-gradient(rgba(197, 155, 39, 0.15) 1px, transparent 1px), linear-gradient(160deg, #FDF9EE 0%, #F4ECDA 100%)',
  },
  {
    id: 'sky_waves',
    label: 'سماوي صافي',
    swatch: 'linear-gradient(135deg, #E0F2FE 0%, #EFF6FF 100%)',
    backgroundColor: '#E8F3FE',
    backgroundImage: 'linear-gradient(160deg, #DBEAFE 0%, #EFF6FF 55%, #F8FAFC 100%)',
  },
  {
    id: 'sage_calm',
    label: 'أخضر طبيعي ناعم',
    swatch: 'linear-gradient(135deg, #DCFCE7 0%, #ECFDF5 100%)',
    backgroundColor: '#E9F8EE',
    backgroundImage: 'linear-gradient(155deg, #D1FAE5 0%, #ECFDF5 60%, #F0FDF4 100%)',
  },
  {
    id: 'navy_pattern',
    label: 'كحلي ليلي ملكي',
    swatch: 'linear-gradient(135deg, #0B1F3A 0%, #1E3A5F 100%)',
    backgroundColor: '#0F2544',
    backgroundImage:
      'radial-gradient(rgba(197, 155, 39, 0.18) 1px, transparent 1px), linear-gradient(150deg, #0B1F3A 0%, #15325B 100%)',
  },
];

export const DEFAULT_APPEARANCE_PREFERENCES: AppearancePreferences = {
  fontSize: 'normal',
  fontFamily: 'tajawal',
  themeMode: 'light',
  homeBackground: { presetId: 'default', customImageUrl: null },
  channelBackgrounds: {},
};

export function sanitizeAppearancePreferences(raw: unknown): AppearancePreferences {
  if (!raw || typeof raw !== 'object') {
    return {
      ...DEFAULT_APPEARANCE_PREFERENCES,
      homeBackground: { ...DEFAULT_APPEARANCE_PREFERENCES.homeBackground },
      channelBackgrounds: {},
    };
  }
  const obj = raw as Record<string, unknown>;
  const fontSize: FontSizeOption =
    obj.fontSize === 'small' || obj.fontSize === 'normal' || obj.fontSize === 'large' || obj.fontSize === 'xlarge'
      ? obj.fontSize
      : 'normal';

  const fontFamily: FontFamilyOption =
    obj.fontFamily === 'system' || obj.fontFamily === 'tajawal' || obj.fontFamily === 'cairo' || obj.fontFamily === 'amiri'
      ? obj.fontFamily
      : 'tajawal';

  const themeMode: ThemeMode = obj.themeMode === 'dark' ? 'dark' : 'light';

  const rawHome = obj.homeBackground as Record<string, unknown> | undefined;
  const homeBackground: BackgroundChoice = {
    presetId: typeof rawHome?.presetId === 'string' && rawHome.presetId ? rawHome.presetId : 'default',
    customImageUrl: typeof rawHome?.customImageUrl === 'string' ? rawHome.customImageUrl : null,
  };

  const channelBackgrounds: Record<string, BackgroundChoice> = {};
  if (obj.channelBackgrounds && typeof obj.channelBackgrounds === 'object') {
    for (const [key, val] of Object.entries(obj.channelBackgrounds as Record<string, unknown>)) {
      if (val && typeof val === 'object') {
        const vObj = val as Record<string, unknown>;
        channelBackgrounds[key] = {
          presetId: typeof vObj.presetId === 'string' && vObj.presetId ? vObj.presetId : 'default',
          customImageUrl: typeof vObj.customImageUrl === 'string' ? vObj.customImageUrl : null,
        };
      }
    }
  }

  return {
    fontSize,
    fontFamily,
    themeMode,
    homeBackground,
    channelBackgrounds,
  };
}

export function loadAppearancePreferences(): AppearancePreferences {
  if (typeof window === 'undefined') {
    return sanitizeAppearancePreferences(null);
  }
  try {
    const raw = window.localStorage.getItem(APPEARANCE_STORAGE_KEY);
    if (!raw) return sanitizeAppearancePreferences(null);
    return sanitizeAppearancePreferences(JSON.parse(raw));
  } catch {
    return sanitizeAppearancePreferences(null);
  }
}

export function saveAppearancePreferences(prefs: AppearancePreferences): AppearancePreferences {
  const sanitized = sanitizeAppearancePreferences(prefs);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(APPEARANCE_STORAGE_KEY, JSON.stringify(sanitized));
    } catch {
      // ignore storage quota errors
    }
  }
  return sanitized;
}

export function applyAppearanceToDocument(prefs: AppearancePreferences): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  const px = FONT_SIZE_ROOT_PX[prefs.fontSize] || 16;
  const stack = FONT_FAMILY_STACKS[prefs.fontFamily] || FONT_FAMILY_STACKS.tajawal;

  root.style.fontSize = `${px}px`;
  root.style.setProperty('--font-body', stack.body);
  root.style.setProperty('--font-display', stack.display);
  root.dataset.fontFamily = prefs.fontFamily;
  root.dataset.fontSize = prefs.fontSize;

  if (prefs.themeMode === 'dark') {
    root.classList.add('dark');
  } else {
    root.classList.remove('dark');
  }
}

export function resolveBackgroundStyle(
  choice: BackgroundChoice | undefined,
  presets: BackgroundPresetSpec[],
  themeMode: ThemeMode = 'light'
): {
  backgroundColor?: string;
  backgroundImage?: string;
  backgroundSize?: string;
  backgroundPosition?: string;
  isDarkSurface: boolean;
} {
  if (choice?.presetId === 'custom' && choice.customImageUrl) {
    return {
      backgroundColor: '#0F172A',
      backgroundImage: `linear-gradient(rgba(11, 31, 58, 0.14), rgba(11, 31, 58, 0.14)), url("${choice.customImageUrl}")`,
      backgroundSize: 'cover',
      backgroundPosition: 'center',
      isDarkSurface: false,
    };
  }

  const preset = presets.find((p) => p.id === (choice?.presetId || 'default')) || presets[0];
  if (!preset) {
    return { isDarkSurface: themeMode === 'dark' };
  }

  if (preset.id === 'default' && themeMode === 'dark') {
    return {
      isDarkSurface: true,
    };
  }

  const isPattern = preset.id === 'geometric_dots' || preset.id === 'telegram_sand' || preset.id === 'navy_pattern';
  return {
    backgroundColor: preset.backgroundColor,
    ...(preset.backgroundImage ? { backgroundImage: preset.backgroundImage } : {}),
    ...(isPattern ? { backgroundSize: preset.id === 'geometric_dots' ? '18px 18px' : '22px 22px, cover' } : {}),
    isDarkSurface: preset.id === 'navy_pattern',
  };
}
