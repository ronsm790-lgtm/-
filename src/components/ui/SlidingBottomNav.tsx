import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ComponentType } from 'react';

export interface BottomNavTabItem<T extends string = string> {
  id: T;
  label: string;
  icon: ComponentType<{ className?: string }>;
  badge?: number;
}

interface SlidingBottomNavProps<T extends string> {
  items: Array<BottomNavTabItem<T>>;
  activeId: T;
  onSelect: (id: T) => void;
  ariaLabel: string;
  className?: string;
  testId?: string;
}

/**
 * Unified mobile bottom navigation dock with smooth sliding active indicator,
 * consistent 18px-20px icon sizing, and zero clipped Arabic labels.
 */
export function SlidingBottomNav<T extends string>({
  items,
  activeId,
  onSelect,
  ariaLabel,
  className = '',
  testId,
}: SlidingBottomNavProps<T>) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const btnRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const [indicator, setIndicator] = useState<{ left: number; width: number; visible: boolean }>({
    left: 0,
    width: 0,
    visible: false,
  });

  const measure = useCallback(() => {
    const container = containerRef.current;
    const activeBtn = btnRefs.current[activeId];
    if (!container || !activeBtn) {
      setIndicator((prev) => (prev.visible ? { ...prev, visible: false } : prev));
      return;
    }
    const cRect = container.getBoundingClientRect();
    const bRect = activeBtn.getBoundingClientRect();
    setIndicator({
      left: bRect.left - cRect.left,
      width: bRect.width,
      visible: true,
    });
  }, [activeId]);

  useLayoutEffect(() => {
    measure();
  }, [measure, items.length, activeId]);

  useEffect(() => {
    window.addEventListener('resize', measure);
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    if (ro && containerRef.current) ro.observe(containerRef.current);
    return () => {
      window.removeEventListener('resize', measure);
      ro?.disconnect();
    };
  }, [measure]);

  return (
    <nav
      aria-label={ariaLabel}
      data-testid={testId}
      className={`no-print fixed bottom-0 pb-[env(safe-area-inset-bottom,0px)] inset-x-0 z-40 bg-white/95 dark:bg-[#071224]/95 backdrop-blur-md border-t border-slate-200/80 dark:border-slate-800 shadow-[0_-6px_24px_-10px_rgba(11,31,58,0.12)] ${className}`}
    >
      <div
        ref={containerRef}
        className="relative max-w-2xl mx-auto px-1.5 py-1.5 flex items-center justify-around gap-0.5"
      >
        {/* Sliding Top Accent + Pill */}
        <span
          aria-hidden="true"
          data-testid={testId ? `${testId}-indicator` : 'bottom-nav-indicator'}
          style={{
            transform: `translateX(${indicator.left}px)`,
            width: `${indicator.width}px`,
            opacity: indicator.visible ? 1 : 0,
          }}
          className="pointer-events-none absolute top-1.5 bottom-1.5 left-0 rounded-[14px] bg-[#0B1F3A]/[0.06] dark:bg-white/[0.08] transition-all duration-240 ease-[cubic-bezier(0.22,1,0.36,1)]"
        >
          <span className="block mx-auto -mt-1.5 h-[3px] w-8 rounded-b-full bg-[#C59B27]" />
        </span>

        {items.map((item) => {
          const Icon = item.icon;
          const isActive = activeId === item.id;
          return (
            <button
              key={item.id}
              ref={(el) => {
                btnRefs.current[item.id] = el;
              }}
              type="button"
              aria-current={isActive ? 'page' : undefined}
              onClick={() => onSelect(item.id)}
              className={`ui-press relative z-[1] min-w-0 flex-1 flex flex-col items-center justify-center min-h-[54px] py-1 px-0.5 rounded-[14px] cursor-pointer ${
                isActive
                  ? 'text-[#0B1F3A] dark:text-[#F6E29D]'
                  : 'text-slate-500 dark:text-slate-400 hover:text-[#0B1F3A] dark:hover:text-white'
              }`}
            >
              <span
                className={`relative w-8 h-8 rounded-[10px] flex items-center justify-center transition-all duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                  isActive
                    ? 'bg-[#0B1F3A] dark:bg-[#C59B27] text-[#E3B946] dark:text-[#0B1F3A] shadow-[0_2px_8px_-2px_rgba(11,31,58,0.35)] -translate-y-0.5'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                <Icon className="w-[18px] h-[18px] shrink-0" />
                {Boolean(item.badge && item.badge > 0) && (
                  <span className="absolute -top-1 -right-1.5 min-w-[16px] h-[16px] px-1 rounded-md bg-rose-600 text-white text-[9px] font-extrabold flex items-center justify-center shadow-xs tabular-nums">
                    {item.badge}
                  </span>
                )}
              </span>
              <span
                className={`text-[10.5px] sm:text-xs leading-tight mt-0.5 whitespace-nowrap transition-colors ${
                  isActive ? 'font-extrabold' : 'font-semibold'
                }`}
              >
                {item.label}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
