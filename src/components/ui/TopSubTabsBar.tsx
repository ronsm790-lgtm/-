import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentType,
  type ReactNode,
} from 'react';
import { ArrowRight } from 'lucide-react';

export interface SubTabItem<T extends string = string> {
  id: T;
  label: string;
  icon: ComponentType<{ className?: string }>;
  badge?: number;
}

interface TopSubTabsBarProps<T extends string> {
  tabs: Array<SubTabItem<T>>;
  activeId: T | null;
  onSelect: (id: T) => void;
  ariaLabel: string;
  /** Optional compact breadcrumb & back button when viewing a deep sub-screen */
  breadcrumb?: {
    parentLabel: string;
    currentLabel: string;
    onBack: () => void;
  };
  /** Optional concise trailing action placed consistently on the same bar row */
  trailing?: ReactNode;
  stickyTopClassName?: string;
  testId?: string;
}

/**
 * Smart Sticky Horizontal Top Sub-Tabs Bar:
 * - Animated sliding active indicator
 * - Hidden scrollbars with soft edge fades on horizontal overflow
 * - Uniform 18px icons & zero Arabic label clipping
 * - Optional breadcrumb + quick back control for deep sub-screens
 */
export function TopSubTabsBar<T extends string>({
  tabs,
  activeId,
  onSelect,
  ariaLabel,
  breadcrumb,
  trailing,
  stickyTopClassName = 'top-0',
  testId,
}: TopSubTabsBarProps<T>) {
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const btnRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  const [indicator, setIndicator] = useState<{ left: number; width: number; visible: boolean }>({
    left: 0,
    width: 0,
    visible: false,
  });
  const [overflowEdges, setOverflowEdges] = useState<{ start: boolean; end: boolean }>({
    start: false,
    end: false,
  });

  const measureIndicator = useCallback(() => {
    const track = trackRef.current;
    const activeBtn = activeId ? btnRefs.current[activeId] : null;
    if (!track || !activeBtn) {
      setIndicator((prev) => (prev.visible ? { ...prev, visible: false } : prev));
      return;
    }
    const trackRect = track.getBoundingClientRect();
    const btnRect = activeBtn.getBoundingClientRect();
    setIndicator({
      left: btnRect.left - trackRect.left,
      width: btnRect.width,
      visible: true,
    });
  }, [activeId]);

  const measureOverflow = useCallback(() => {
    const el = scrollerRef.current;
    if (!el) return;
    const maxScroll = Math.max(0, el.scrollWidth - el.clientWidth);
    if (maxScroll <= 4) {
      setOverflowEdges({ start: false, end: false });
      return;
    }
    // In RTL containers, scrollLeft can be 0 at right edge and negative toward left (modern Chromium/Firefox)
    const sl = Math.abs(el.scrollLeft);
    setOverflowEdges({
      start: sl > 6,
      end: sl < maxScroll - 6,
    });
  }, []);

  useLayoutEffect(() => {
    measureIndicator();
    measureOverflow();
  }, [measureIndicator, measureOverflow, tabs.length, activeId]);

  useEffect(() => {
    const scroller = scrollerRef.current;
    const activeBtn = activeId ? btnRefs.current[activeId] : null;
    if (scroller && activeBtn && scroller.scrollWidth > scroller.clientWidth + 4) {
      activeBtn.scrollIntoView({ behavior: 'smooth', inline: 'nearest', block: 'nearest' });
    }
  }, [activeId]);

  useEffect(() => {
    const onResize = () => {
      measureIndicator();
      measureOverflow();
    };
    window.addEventListener('resize', onResize);
    const ro =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => {
            measureIndicator();
            measureOverflow();
          })
        : null;
    if (ro && scrollerRef.current) ro.observe(scrollerRef.current);
    if (ro && trackRef.current) ro.observe(trackRef.current);
    return () => {
      window.removeEventListener('resize', onResize);
      ro?.disconnect();
    };
  }, [measureIndicator, measureOverflow]);

  return (
    <div
      data-testid={testId}
      className={`no-print sticky ${stickyTopClassName} z-20 -mx-1 px-1 py-1`}
    >
      <div className="bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border border-slate-200/80 dark:border-slate-800 rounded-[16px] shadow-[0_2px_10px_-4px_rgba(11,31,58,0.08)] overflow-hidden">
        {breadcrumb && (
          <div className="px-3 py-2 border-b border-slate-100 dark:border-slate-800/80 flex items-center justify-between gap-2 bg-slate-50/70 dark:bg-slate-800/40">
            <div className="flex items-center gap-2 min-w-0">
              <button
                type="button"
                onClick={breadcrumb.onBack}
                className="ui-press min-h-[34px] inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[10px] bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-700 text-[#0B1F3A] dark:text-slate-100 hover:border-[#1E4E8C] text-xs font-bold cursor-pointer whitespace-nowrap shrink-0"
              >
                <ArrowRight className="w-[16px] h-[16px]" />
                <span>رجوع</span>
              </button>
              <nav aria-label="مسار التنقل" className="flex items-center gap-1.5 text-xs min-w-0">
                <span className="text-slate-500 dark:text-slate-400 font-semibold truncate">
                  {breadcrumb.parentLabel}
                </span>
                <span className="text-slate-300 dark:text-slate-600">/</span>
                <span className="font-extrabold text-[#0B1F3A] dark:text-[#F6E29D] truncate">
                  {breadcrumb.currentLabel}
                </span>
              </nav>
            </div>
            {trailing && <div className="shrink-0 flex items-center gap-2">{trailing}</div>}
          </div>
        )}

        <div className="flex items-center gap-2 px-1.5 sm:px-2 py-1.5">
          <div className="relative flex-1 min-w-0">
            {overflowEdges.start && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-y-0 right-0 w-7 z-10 subtabs-fade-start"
              />
            )}
            {overflowEdges.end && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-y-0 left-0 w-7 z-10 subtabs-fade-end"
              />
            )}

            <div
              ref={scrollerRef}
              onScroll={measureOverflow}
              className="overflow-x-auto no-scrollbar scroll-smooth"
            >
              <div
                ref={trackRef}
                role="tablist"
                aria-label={ariaLabel}
                className="relative inline-flex items-center gap-1 min-w-full sm:min-w-0"
              >
                {/* Sliding Active Indicator */}
                <span
                  aria-hidden="true"
                  data-testid={testId ? `${testId}-indicator` : 'top-subtabs-indicator'}
                  style={{
                    transform: `translateX(${indicator.left}px)`,
                    width: `${indicator.width}px`,
                    opacity: indicator.visible ? 1 : 0,
                  }}
                  className="pointer-events-none absolute top-0 bottom-0 left-0 rounded-[12px] bg-[#0B1F3A] dark:bg-[#1E4E8C] shadow-[0_3px_10px_-3px_rgba(11,31,58,0.35)] transition-all duration-220 ease-[cubic-bezier(0.22,1,0.36,1)]"
                />

                {tabs.map((tab) => {
                  const Icon = tab.icon;
                  const active = activeId === tab.id;
                  return (
                    <button
                      key={tab.id}
                      ref={(el) => {
                        btnRefs.current[tab.id] = el;
                      }}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => onSelect(tab.id)}
                      className={`ui-press relative z-[1] min-h-[40px] inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-[12px] text-xs font-bold whitespace-nowrap shrink-0 cursor-pointer ${
                        active
                          ? 'text-white'
                          : 'text-slate-600 dark:text-slate-300 hover:text-[#0B1F3A] dark:hover:text-white hover:bg-slate-100/80 dark:hover:bg-slate-800/70'
                      }`}
                    >
                      <Icon
                        className={`w-[18px] h-[18px] shrink-0 transition-colors ${
                          active
                            ? 'text-[#E3B946]'
                            : 'text-slate-400 dark:text-slate-400'
                        }`}
                      />
                      <span>{tab.label}</span>
                      {tab.badge !== undefined && tab.badge > 0 && (
                        <span
                          className={`min-w-[18px] h-[18px] px-1 rounded-md text-[10px] font-extrabold inline-flex items-center justify-center tabular-nums ${
                            active
                              ? 'bg-[#C59B27] text-[#0B1F3A]'
                              : 'bg-rose-600 text-white'
                          }`}
                        >
                          {tab.badge}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {!breadcrumb && trailing && (
            <div className="shrink-0 flex items-center gap-1.5 border-r border-slate-200/80 dark:border-slate-800 pr-2">
              {trailing}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
