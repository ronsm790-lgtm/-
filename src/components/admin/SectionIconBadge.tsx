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
  navy: 'bg-[#0B1F3A] text-[#C59B27] ring-1 ring-[#0B1F3A]/20 shadow-xs',
  blue: 'bg-sky-50 text-[#1E4E8C] ring-1 ring-sky-200/80 shadow-xs',
  emerald: 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200/80 shadow-xs',
  gold: 'bg-amber-50 text-[#9B7514] ring-1 ring-amber-200/90 shadow-xs',
  indigo: 'bg-indigo-50 text-indigo-700 ring-1 ring-indigo-200/80 shadow-xs',
  rose: 'bg-rose-50 text-rose-700 ring-1 ring-rose-200/80 shadow-xs',
  violet: 'bg-violet-50 text-violet-700 ring-1 ring-violet-200/80 shadow-xs',
  teal: 'bg-teal-50 text-teal-700 ring-1 ring-teal-200/80 shadow-xs',
};

interface SectionIconBadgeProps {
  icon: ComponentType<{ className?: string }>;
  tone?: IconBadgeTone;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

export function SectionIconBadge({
  icon: Icon,
  tone = 'blue',
  size = 'md',
  className = '',
}: SectionIconBadgeProps) {
  const boxSize =
    size === 'sm'
      ? 'w-8 h-8 rounded-lg'
      : size === 'lg'
        ? 'w-11 h-11 rounded-xl'
        : 'w-9 h-9 rounded-xl';
  const iconSize = size === 'sm' ? 'w-4 h-4' : size === 'lg' ? 'w-5 h-5' : 'w-[18px] h-[18px]';

  return (
    <span
      aria-hidden="true"
      className={`inline-flex items-center justify-center shrink-0 transition-transform duration-200 hover:scale-105 ${boxSize} ${TONE_CLASSES[tone]} ${className}`}
    >
      <Icon className={iconSize} />
    </span>
  );
}
