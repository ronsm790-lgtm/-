import type { ComponentType } from 'react';

export interface UnifiedSubTabItem<T extends string = string> {
  id: T;
  label: string;
  icon?: ComponentType<{ className?: string }>;
  badge?: number;
}

interface UnifiedSubTabsProps<T extends string> {
  items: UnifiedSubTabItem<T>[];
  activeId: T;
  onChange: (id: T) => void;
  ariaLabel?: string;
  title?: string;
  metaText?: string;
  className?: string;
  embedded?: boolean;
  compact?: boolean;
}

function getResponsiveGridClass(count: number): string {
  if (count <= 1) return 'grid-cols-1 sm:grid-cols-2 md:max-w-xs';
  if (count === 2) return 'grid-cols-2';
  if (count === 3) return 'grid-cols-3';
  if (count === 4) return 'grid-cols-2 sm:grid-cols-4';
  if (count === 5) return 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-5';
  if (count === 6) return 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-6';
  if (count === 8) return 'grid-cols-2 sm:grid-cols-4';
  return 'grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-7';
}

/**
 * Renders a unified grid of equal-width, fixed-height sub-section buttons
 * adhering to the school Navy / White / Gray / Gold institutional palette.
 */
export function UnifiedSubTabs<T extends string>({
  items,
  activeId,
  onChange,
  ariaLabel,
  title,
  metaText,
  className = '',
  embedded = false,
  compact = false,
}: UnifiedSubTabsProps<T>) {
  const gridClass = getResponsiveGridClass(items.length);

  const buttonsGrid = (
    <div
      role="tablist"
      aria-label={ariaLabel || title || 'الأقسام الفرعية'}
      className={`grid ${gridClass} ${compact ? 'gap-1' : 'gap-1.5'} w-full`}
    >
      {items.map((item) => {
        const Icon = item.icon;
        const active = item.id === activeId;
        return (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={active}
            data-active={active ? 'true' : 'false'}
            onClick={() => onChange(item.id)}
            className={`ui-subtab-btn ${
              compact ? '!h-[32px] !min-h-[32px] !max-h-[32px] !px-2 !gap-1 !text-[11px]' : ''
            }`}
          >
            {Icon && (
              <Icon
                className={`ui-subtab-icon ${compact ? '!w-3 !h-3' : ''}`}
              />
            )}
            <span className="ui-subtab-label">{item.label}</span>
            {item.badge !== undefined && item.badge > 0 && (
              <span className="min-w-[15px] h-[15px] px-1 rounded-full bg-rose-600 text-white text-[9.5px] font-bold inline-flex items-center justify-center tabular-nums shrink-0 leading-none">
                {item.badge}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );

  if (embedded) {
    return <div className={className}>{buttonsGrid}</div>;
  }

  return (
    <div className={`no-print ui-subtab-bar ${compact ? '!p-1 space-y-1' : 'space-y-2'} ${className}`}>
      {(title || metaText) && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-1">
          {title && (
            <h3 className="font-display text-xs sm:text-[13px] font-extrabold text-[#0B1F3A] dark:text-white m-0">
              {title}
            </h3>
          )}
          {metaText && (
            <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 tabular-nums">
              {metaText}
            </span>
          )}
        </div>
      )}
      {buttonsGrid}
    </div>
  );
}
