import type { ComponentType } from 'react';
import { ArrowRight, ChevronLeft } from 'lucide-react';
import { SectionIconBadge, type IconBadgeTone } from './SectionIconBadge.tsx';

export interface SubSectionHubItem<T extends string = string> {
  id: T;
  label: string;
  description?: string;
  icon: ComponentType<{ className?: string }>;
  tone?: IconBadgeTone;
  badge?: number;
  highlight?: boolean;
}

interface SubSectionHubGridProps<T extends string> {
  title: string;
  subtitle?: string;
  items: SubSectionHubItem<T>[];
  selectedId?: T | null;
  onSelect: (id: T) => void;
  ariaLabel?: string;
  testIdPrefix?: string;
}

function getHubGridColumns(count: number): string {
  if (count <= 2) return 'grid-cols-1 sm:grid-cols-2';
  if (count === 3) return 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3';
  if (count === 4) return 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-4';
  if (count === 5) return 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3';
  if (count === 8) return 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4';
  return 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4';
}

/**
 * Clean directory grid of sub-section cards for Grades and Administration.
 * Selecting a card launches that sub-section in focused full-screen mode.
 */
export function SubSectionHubGrid<T extends string>({
  title,
  subtitle,
  items,
  selectedId,
  onSelect,
  ariaLabel,
  testIdPrefix,
}: SubSectionHubGridProps<T>) {
  const gridCols = getHubGridColumns(items.length);

  return (
    <section
      aria-label={ariaLabel || title}
      className="w-full max-w-6xl mx-auto space-y-4 sm:space-y-5"
    >
      <div className="flex flex-wrap items-end justify-between gap-2 px-0.5">
        <div className="space-y-0.5">
          <h2 className="font-display text-lg sm:text-xl font-extrabold text-[#0B1F3A] dark:text-white">
            {title}
          </h2>
          {subtitle && (
            <p className="text-xs sm:text-[13px] font-medium text-slate-500 dark:text-slate-400">
              {subtitle}
            </p>
          )}
        </div>
        <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400 tabular-nums">
          {items.length} {items.length === 1 ? 'قسم' : items.length === 2 ? 'قسمان' : 'أقسام'}
        </span>
      </div>

      <div className={`grid ${gridCols} gap-2.5 sm:gap-3.5`}>
        {items.map((item) => {
          const isLastActive = selectedId === item.id;
          const isHighlighted = Boolean(item.highlight);
          return (
            <button
              key={item.id}
              type="button"
              data-testid={testIdPrefix ? `${testIdPrefix}-${item.id}` : undefined}
              onClick={() => onSelect(item.id)}
              className={`group relative w-full text-right rounded-2xl border p-3.5 sm:p-4 transition-all cursor-pointer flex items-start gap-3 shadow-2xs hover:shadow-md hover:-translate-y-0.5 active:translate-y-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E4E8C] ${
                isHighlighted
                  ? 'bg-gradient-to-l from-[#0B1F3A] to-[#163661] text-white border-[#C59B27]/60 shadow-sm'
                  : isLastActive
                    ? 'bg-white dark:bg-slate-900 border-[#1E4E8C]/50 dark:border-[#C59B27]/60 ring-1 ring-[#1E4E8C]/15 dark:ring-[#C59B27]/25'
                    : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:border-[#1E4E8C]/40 dark:hover:border-[#C59B27]/40'
              }`}
            >
              <SectionIconBadge
                icon={item.icon}
                tone={isHighlighted ? 'gold' : item.tone || 'navy'}
                size="lg"
                className={
                  isHighlighted
                    ? '!bg-[#C59B27] !text-[#0B1F3A] !ring-[#E3B946]/40'
                    : 'transition-transform group-hover:scale-105'
                }
              />

              <div className="flex-1 min-w-0 space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={`font-display text-sm sm:text-[15px] font-extrabold leading-snug truncate ${
                      isHighlighted
                        ? 'text-white'
                        : 'text-[#0B1F3A] dark:text-white group-hover:text-[#1E4E8C] dark:group-hover:text-[#F6E29D]'
                    }`}
                  >
                    {item.label}
                  </span>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {item.badge !== undefined && item.badge > 0 && (
                      <span className="min-w-[20px] h-5 px-1.5 rounded-full bg-rose-600 text-white text-[10px] font-bold inline-flex items-center justify-center tabular-nums leading-none">
                        {item.badge > 99 ? '99+' : item.badge}
                      </span>
                    )}
                    <ChevronLeft
                      className={`w-4 h-4 transition-transform group-hover:-translate-x-0.5 ${
                        isHighlighted
                          ? 'text-[#E3B946]'
                          : 'text-slate-400 dark:text-slate-500 group-hover:text-[#1E4E8C] dark:group-hover:text-[#E3B946]'
                      }`}
                    />
                  </div>
                </div>

                {item.description && (
                  <p
                    className={`text-[11.5px] sm:text-xs leading-relaxed line-clamp-2 ${
                      isHighlighted
                        ? 'text-slate-200/90'
                        : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {item.description}
                  </p>
                )}
              </div>
            </button>
          );
        })}
      </div>
    </section>
  );
}

interface FocusedSubSectionBarProps {
  backLabel: string;
  onBack: () => void;
  title: string;
  parentLabel?: string;
  icon: ComponentType<{ className?: string }>;
  tone?: IconBadgeTone;
  badge?: number;
  backBadge?: number;
  testId?: string;
}

/**
 * Sticky full-screen top bar rendered when a single sub-section is open,
 * providing a clear button to return to the sub-sections hub and switch.
 */
export function FocusedSubSectionBar({
  backLabel,
  onBack,
  title,
  parentLabel,
  icon,
  tone = 'navy',
  badge,
  backBadge,
  testId,
}: FocusedSubSectionBarProps) {
  return (
    <header className="no-print sticky top-0 z-30 w-full bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-b border-slate-200 dark:border-slate-800 shadow-[0_1px_4px_rgba(11,31,58,0.06)] pt-[env(safe-area-inset-top,0px)]">
      <div className="w-full h-[54px] px-2.5 sm:px-4 lg:px-5 flex items-center justify-between gap-2.5">
        <div className="flex items-center gap-2 sm:gap-3 min-w-0">
          <button
            type="button"
            data-testid={testId}
            onClick={onBack}
            className="h-[36px] inline-flex items-center gap-1.5 px-2.5 sm:px-3.5 rounded-xl bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white border border-[#C59B27]/40 text-xs sm:text-[13px] font-extrabold transition-colors cursor-pointer whitespace-nowrap shrink-0 shadow-2xs"
          >
            <ArrowRight className="w-4 h-4 text-[#E3B946] shrink-0" />
            <span>{backLabel}</span>
            {backBadge !== undefined && backBadge > 0 && (
              <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-rose-500 text-white text-[10px] font-bold inline-flex items-center justify-center tabular-nums leading-none">
                {backBadge > 99 ? '99+' : backBadge}
              </span>
            )}
          </button>

          <span
            aria-hidden="true"
            className="h-5 w-px bg-slate-200 dark:bg-slate-700 shrink-0"
          />

          <div className="flex items-center gap-2 min-w-0">
            <SectionIconBadge icon={icon} tone={tone} size="sm" />
            <div className="min-w-0 flex flex-col leading-tight">
              {parentLabel && (
                <span className="hidden sm:block text-[10.5px] font-semibold text-slate-500 dark:text-slate-400 truncate">
                  {parentLabel}
                </span>
              )}
              <h1 className="font-display text-[13.5px] sm:text-[15px] font-extrabold text-[#0B1F3A] dark:text-white truncate">
                {title}
              </h1>
            </div>
          </div>
        </div>

        {badge !== undefined && badge > 0 && (
          <span className="min-w-[22px] h-[22px] px-2 rounded-full bg-rose-600 text-white text-[11px] font-bold inline-flex items-center justify-center tabular-nums shrink-0 leading-none">
            {badge > 99 ? '99+' : badge}
          </span>
        )}
      </div>
    </header>
  );
}
