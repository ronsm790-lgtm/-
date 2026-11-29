export interface ClassColorTheme {
  rowBg: string;
  rowHoverBg: string;
  cardBg: string;
  cardBorder: string;
  badgeBg: string;
  badgeText: string;
  badgeBorder: string;
  accentHex: string;
  softHex: string;
}

const CLASS_COLOR_THEMES: ClassColorTheme[] = [
  // 0: الرابع العلمي — Sky Blue (هادئ أزرق سماوي)
  {
    rowBg: 'bg-sky-50/65',
    rowHoverBg: 'hover:bg-sky-100/60',
    cardBg: 'bg-sky-50/50',
    cardBorder: 'border-sky-200',
    badgeBg: 'bg-sky-100',
    badgeText: 'text-sky-900',
    badgeBorder: 'border-sky-300',
    accentHex: '#0369A1',
    softHex: '#F0F9FF',
  },
  // 1: الخامس العلمي — Soft Emerald / Sage (أخضر زمردي هادئ)
  {
    rowBg: 'bg-emerald-50/65',
    rowHoverBg: 'hover:bg-emerald-100/60',
    cardBg: 'bg-emerald-50/50',
    cardBorder: 'border-emerald-200',
    badgeBg: 'bg-emerald-100',
    badgeText: 'text-emerald-900',
    badgeBorder: 'border-emerald-300',
    accentHex: '#047857',
    softHex: '#ECFDF5',
  },
  // 2: السادس العلمي — Soft Indigo / Violet (نيلي خافت)
  {
    rowBg: 'bg-indigo-50/65',
    rowHoverBg: 'hover:bg-indigo-100/60',
    cardBg: 'bg-indigo-50/50',
    cardBorder: 'border-indigo-200',
    badgeBg: 'bg-indigo-100',
    badgeText: 'text-indigo-950',
    badgeBorder: 'border-indigo-300',
    accentHex: '#4338CA',
    softHex: '#EEF2FF',
  },
];

export function getClassColorTheme(
  classNameOrId?: string | number | null
): ClassColorTheme {
  const raw = String(classNameOrId ?? '').trim();
  if (raw.includes('الرابع')) return CLASS_COLOR_THEMES[0];
  if (raw.includes('الخامس')) return CLASS_COLOR_THEMES[1];
  if (raw.includes('السادس')) return CLASS_COLOR_THEMES[2];

  const num = Number(classNameOrId);
  if (Number.isFinite(num) && num > 0) {
    return CLASS_COLOR_THEMES[(Math.abs(Math.floor(num)) - 1) % CLASS_COLOR_THEMES.length];
  }
  return CLASS_COLOR_THEMES[0];
}
