import type { ComponentType } from 'react';

export type IconBadgeTone =
  | 'navy'
  | 'blue'
  | 'emerald'
  | 'gold'
  | 'indigo'
  | 'rose'
  | 'violet'
  | 'teal';

const TONE_CLASSES: Record<IconBadgeTone, string> = {
  navy: 'bg-[#0B1F3A] text-[#E3B946] ring-1 ring-[#0B1F3A]/20',
  blue: 'bg-slate-100 text-[#0B1F3A] ring-1 ring-slate-200 dark:bg-slate-800 dark:text-[#E3B946] dark:ring-slate-700',
  emerald: 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:ring-emerald-800/70',
  gold: 'bg-amber-50 text-[#9B7514] ring-1 ring-amber-200 dark:bg-amber-950/40 dark:text-[#E3B946] dark:ring-amber-800/60',
  indigo: 'bg-slate-100 text-[#0B1F3A] ring-1 ring-slate-200 dark:bg-slate-800 dark:text-[#E3B946] dark:ring-slate-700',
  rose: 'bg-rose-50 text-rose-700 ring-1 ring-rose-200 dark:bg-rose-950/50 dark:text-rose-300 dark:ring-rose-800/70',
  violet: 'bg-slate-100 text-[#0B1F3A] ring-1 ring-slate-200 dark:bg-slate-800 dark:text-[#E3B946] dark:ring-slate-700',
  teal: 'bg-slate-100 text-[#0B1F3A] ring-1 ring-slate-200 dark:bg-slate-800 dark:text-[#E3B946] dark:ring-slate-700',
};

interface SectionIconBadgeProps {
  icon: ComponentType<{ className?: string }>;
  tone?: IconBadgeTone;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

export function SectionIconBadge({
  icon: Icon,
  tone = 'navy',
  size = 'md',
  className = '',
}: SectionIconBadgeProps) {
  const boxSize =
    size === 'sm'
      ? 'w-7 h-7 rounded-md'
      : size === 'lg'
        ? 'w-9 h-9 rounded-lg'
        : 'w-8 h-8 rounded-lg';
  const iconSize = size === 'sm' ? 'w-3.5 h-3.5' : 'w-4 h-4';

  return (
    <span
      aria-hidden="true"
      className={`inline-flex items-center justify-center shrink-0 ${boxSize} ${TONE_CLASSES[tone]} ${className}`}
    >
      <Icon className={iconSize} />
    </span>
  );
}
