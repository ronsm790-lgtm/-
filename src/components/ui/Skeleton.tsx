interface SkeletonBlockProps {
  className?: string;
}

export function SkeletonBlock({ className = 'h-4 w-full rounded-lg' }: SkeletonBlockProps) {
  return <div aria-hidden="true" className={`skeleton-shimmer ${className}`} />;
}

export function SkeletonKpiGrid({ count = 4 }: { count?: number }) {
  return (
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3" aria-busy="true" aria-label="جاري التحميل">
      {Array.from({ length: count }).map((_, i) => (
        <div
          key={i}
          className="ui-card p-3.5 sm:p-4 space-y-2.5"
        >
          <div className="flex items-center justify-between gap-2">
            <SkeletonBlock className="h-3.5 w-20 rounded-md" />
            <SkeletonBlock className="h-8 w-8 rounded-[10px] shrink-0" />
          </div>
          <SkeletonBlock className="h-7 w-14 rounded-lg" />
        </div>
      ))}
    </div>
  );
}

export function SkeletonTableRows({ rows = 6, cols = 5 }: { rows?: number; cols?: number }) {
  return (
    <div className="p-3 sm:p-4 space-y-2.5" aria-busy="true" aria-label="جاري تحميل البيانات">
      <div className="grid gap-2 pb-2 border-b border-slate-100 dark:border-slate-800" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
        {Array.from({ length: cols }).map((_, c) => (
          <SkeletonBlock key={c} className="h-4 w-3/4 mx-auto rounded-md" />
        ))}
      </div>
      {Array.from({ length: rows }).map((_, r) => (
        <div
          key={r}
          className="grid gap-2 py-2 border-b border-slate-50 dark:border-slate-800/60 last:border-b-0 items-center"
          style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}
        >
          {Array.from({ length: cols }).map((_, c) => (
            <SkeletonBlock
              key={c}
              className={`h-4 mx-auto rounded-md ${c === 1 ? 'w-11/12' : 'w-2/3'}`}
            />
          ))}
        </div>
      ))}
    </div>
  );
}

export function SkeletonCardList({ count = 4 }: { count?: number }) {
  return (
    <div className="space-y-2.5 p-3" aria-busy="true" aria-label="جاري التحميل">
      {Array.from({ length: count }).map((_, i) => (
        <div
          key={i}
          className="rounded-[14px] border border-slate-200/70 dark:border-slate-800 p-3.5 space-y-2"
        >
          <div className="flex items-center justify-between gap-2">
            <SkeletonBlock className="h-4 w-1/2 rounded-md" />
            <SkeletonBlock className="h-5 w-16 rounded-md" />
          </div>
          <SkeletonBlock className="h-3.5 w-3/4 rounded-md" />
          <div className="flex items-center gap-2 pt-1">
            <SkeletonBlock className="h-3.5 w-24 rounded-md" />
            <SkeletonBlock className="h-3.5 w-20 rounded-md" />
          </div>
        </div>
      ))}
    </div>
  );
}
