import { Maximize2, Minimize2 } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';

interface ResponsiveSheetFrameProps {
  children: ReactNode;
  className?: string;
}

/**
 * Automatically scales wide A4 report sheets and tables to fit narrow mobile
 * screens without causing page-level horizontal overflow, while keeping native
 * DOM measurements untouched for printing & high-res PNG/PDF/Word exports.
 */
export function ResponsiveSheetFrame({ children, className = '' }: ResponsiveSheetFrameProps) {
  const outerRef = useRef<HTMLDivElement | null>(null);
  const innerRef = useRef<HTMLDivElement | null>(null);

  const [fitToScreen, setFitToScreen] = useState(true);
  const [dims, setDims] = useState<{
    containerW: number;
    contentW: number;
    contentH: number;
  }>({ containerW: 0, contentW: 0, contentH: 0 });

  const measure = () => {
    const outer = outerRef.current;
    const inner = innerRef.current;
    if (!outer || !inner) return;
    const containerW = Math.max(0, outer.clientWidth);
    const contentW = Math.max(0, inner.scrollWidth, inner.offsetWidth);
    const contentH = Math.max(0, inner.scrollHeight, inner.offsetHeight);
    setDims((prev) =>
      prev.containerW === containerW && prev.contentW === contentW && prev.contentH === contentH
        ? prev
        : { containerW, contentW, contentH }
    );
  };

  useLayoutEffect(() => {
    measure();
  });

  useEffect(() => {
    const outer = outerRef.current;
    const inner = innerRef.current;
    if (!outer || !inner || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      measure();
    });
    ro.observe(outer);
    ro.observe(inner);
    window.addEventListener('resize', measure);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, []);

  const needsScale = dims.containerW > 0 && dims.contentW > dims.containerW + 6;
  const scale =
    fitToScreen && needsScale
      ? Math.max(0.24, Math.min(1, (dims.containerW - 4) / dims.contentW))
      : 1;
  const scaledHeight =
    scale < 0.999 && dims.contentH > 0 ? Math.ceil(dims.contentH * scale) + 4 : undefined;

  return (
    <div className={`w-full space-y-2 ${className}`}>
      {needsScale && (
        <div className="no-print flex items-center justify-between gap-2 px-1">
          <span className="text-[11px] font-bold text-slate-600 dark:text-slate-300">
            {fitToScreen
              ? `مُلاءَم للشاشة (${Math.round(scale * 100)}%) — يمكنك التكبير باللمس أو عرض ١٠٠٪`
              : 'العرض الكامل ١٠٠٪ (مرر أفقياً للاستعراض)'}
          </span>
          <button
            type="button"
            onClick={() => setFitToScreen((prev) => !prev)}
            className="min-h-[34px] inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-white border border-slate-300 text-[#0B1F3A] hover:bg-slate-50 text-[11px] font-extrabold shadow-xs cursor-pointer"
          >
            {fitToScreen ? (
              <>
                <Maximize2 className="w-3.5 h-3.5 text-[#1E4E8C]" />
                <span>الحجم الكامل ١٠٠٪</span>
              </>
            ) : (
              <>
                <Minimize2 className="w-3.5 h-3.5 text-[#C59B27]" />
                <span>ملاءمة للشاشة</span>
              </>
            )}
          </button>
        </div>
      )}

      <div
        ref={outerRef}
        className={`responsive-sheet-outer w-full ${
          !fitToScreen && needsScale ? 'overflow-x-auto pb-2' : 'overflow-hidden'
        }`}
        style={scaledHeight ? { height: `${scaledHeight}px` } : undefined}
      >
        <div
          className={`responsive-sheet-stage w-full flex ${
            scale < 0.999 ? 'justify-center' : needsScale && !fitToScreen ? 'justify-start' : 'justify-center'
          }`}
        >
          <div
            ref={innerRef}
            className="responsive-sheet-scaler w-fit"
            style={
              scale < 0.999
                ? {
                    transform: `scale(${scale})`,
                    transformOrigin: 'top center',
                  }
                : undefined
            }
          >
            {children}
          </div>
        </div>
      </div>
    </div>
  );
}
