import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ChangeEvent,
  type ComponentType,
} from 'react';
import { ChevronDown } from 'lucide-react';

export interface ActionMenuItem {
  id: string;
  label: string;
  description?: string;
  icon?: ComponentType<{ className?: string }>;
  onClick?: () => void;
  disabled?: boolean;
  tone?: 'default' | 'primary' | 'emerald' | 'amber' | 'danger';
  dividerBefore?: boolean;
  fileAccept?: string;
  onFileChange?: (e: ChangeEvent<HTMLInputElement>) => void;
}

export interface ActionMenuProps {
  label: string;
  icon?: ComponentType<{ className?: string }>;
  items: ActionMenuItem[];
  variant?: 'navy' | 'blue' | 'gold' | 'emerald' | 'emerald-soft' | 'amber-soft' | 'secondary';
  align?: 'start' | 'end';
  disabled?: boolean;
  size?: 'sm' | 'md';
  className?: string;
}

const VARIANT_CLASSES: Record<NonNullable<ActionMenuProps['variant']>, string> = {
  navy: 'bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white border border-[#0B1F3A]',
  blue: 'bg-[#1E4E8C] hover:bg-[#0B1F3A] text-white border border-[#1E4E8C]',
  gold: 'bg-[#F5E6B3] hover:bg-[#ebd796] text-[#0B1F3A] border border-[#C59B27]',
  emerald: 'bg-emerald-700 hover:bg-emerald-800 text-white border border-emerald-700',
  'emerald-soft':
    'bg-emerald-50 hover:bg-emerald-100 text-emerald-900 border border-emerald-300 dark:bg-emerald-950/45 dark:hover:bg-emerald-950/70 dark:text-emerald-200 dark:border-emerald-700',
  'amber-soft':
    'bg-amber-50 hover:bg-amber-100 text-[#0B1F3A] border border-[#C59B27]/60 dark:bg-amber-950/40 dark:hover:bg-amber-950/65 dark:text-amber-100 dark:border-[#C59B27]/50',
  secondary:
    'bg-white hover:bg-slate-100 text-[#0B1F3A] border border-slate-300 dark:bg-slate-900 dark:hover:bg-slate-800 dark:text-slate-100 dark:border-slate-700',
};

const TONE_CLASSES: Record<NonNullable<ActionMenuItem['tone']>, string> = {
  default: 'text-[#0B1F3A] hover:bg-slate-50 dark:text-slate-100 dark:hover:bg-slate-800/70',
  primary: 'text-[#1E4E8C] hover:bg-sky-50/70 dark:text-blue-300 dark:hover:bg-blue-950/45',
  emerald: 'text-emerald-800 hover:bg-emerald-50/80 dark:text-emerald-300 dark:hover:bg-emerald-950/45',
  amber: 'text-amber-900 hover:bg-amber-50/80 dark:text-amber-300 dark:hover:bg-amber-950/45',
  danger: 'text-red-700 hover:bg-red-50/80 dark:text-rose-300 dark:hover:bg-rose-950/45',
};

export function ActionMenu({
  label,
  icon: TriggerIcon,
  items,
  variant = 'navy',
  align = 'end',
  disabled = false,
  size = 'md',
  className = '',
}: ActionMenuProps) {
  const [open, setOpen] = useState(false);
  const [menuStyle, setMenuStyle] = useState<{
    top: number;
    left: number;
    width: number;
  } | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const fileInputRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const menuId = useId();

  useLayoutEffect(() => {
    if (!open) {
      setMenuStyle(null);
      return;
    }

    const updatePosition = () => {
      const triggerEl = rootRef.current;
      if (!triggerEl) return;
      const rect = triggerEl.getBoundingClientRect();
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const pad = 12;
      const maxWidth = Math.max(200, vw - pad * 2);
      const targetWidth = Math.min(maxWidth, Math.max(240, rect.width));
      const measuredMenuHeight = menuRef.current?.offsetHeight ?? 220;

      // In RTL, 'start' aligns to trigger's right edge; 'end' aligns to trigger's left edge.
      let left = align === 'start' ? rect.right - targetWidth : rect.left;
      if (left < pad) left = pad;
      if (left + targetWidth > vw - pad) left = vw - pad - targetWidth;

      let top = rect.bottom + 6;
      if (top + measuredMenuHeight > vh - pad && rect.top - measuredMenuHeight - 6 > pad) {
        top = rect.top - measuredMenuHeight - 6;
      }

      setMenuStyle({
        top: Math.max(pad, top),
        left: Math.max(pad, left),
        width: targetWidth,
      });
    };

    updatePosition();
    const raf = window.requestAnimationFrame(updatePosition);
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    return () => {
      window.cancelAnimationFrame(raf);
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
    };
  }, [open, align]);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (
        rootRef.current &&
        !rootRef.current.contains(target) &&
        (!menuRef.current || !menuRef.current.contains(target))
      ) {
        setOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
      }
    };
    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const sizeClass =
    size === 'sm'
      ? 'min-h-[38px] px-3 py-1.5 text-xs'
      : 'min-h-[44px] px-3.5 py-2 text-xs sm:text-sm';

  return (
    <div ref={rootRef} className={`relative inline-block ${className}`}>
      <button
        type="button"
        disabled={disabled}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={menuId}
        onClick={() => setOpen((prev) => !prev)}
        className={`inline-flex items-center justify-between gap-2 rounded-lg font-bold transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${sizeClass} ${VARIANT_CLASSES[variant]}`}
      >
        <span className="inline-flex items-center gap-1.5 min-w-0 truncate">
          {TriggerIcon && (
            <TriggerIcon
              className={`w-4 h-4 shrink-0 ${
                variant === 'navy' || variant === 'blue'
                  ? 'text-[#C59B27]'
                  : variant === 'emerald-soft'
                    ? 'text-emerald-700 dark:text-emerald-300'
                    : variant === 'amber-soft'
                      ? 'text-[#C59B27]'
                      : ''
              }`}
            />
          )}
          <span className="truncate">{label}</span>
        </span>
        <ChevronDown
          aria-hidden="true"
          className={`w-4 h-4 shrink-0 transition-transform ${open ? 'rotate-180' : ''}`}
        />
      </button>

      {/* Hidden file inputs remain mounted cleanly outside dropdown open state */}
      {items
        .filter((it) => Boolean(it.onFileChange))
        .map((it) => (
          <input
            key={`file-${it.id}`}
            ref={(el) => {
              fileInputRefs.current[it.id] = el;
            }}
            type="file"
            accept={it.fileAccept || '.xlsx,.xls,.csv'}
            onChange={(e) => {
              it.onFileChange?.(e);
            }}
            className="sr-only"
            tabIndex={-1}
            aria-hidden="true"
          />
        ))}

      {open && (
        <div
          ref={menuRef}
          id={menuId}
          role="menu"
          aria-label={label}
          dir="rtl"
          style={
            menuStyle
              ? {
                  position: 'fixed',
                  top: `${menuStyle.top}px`,
                  left: `${menuStyle.left}px`,
                  width: `${menuStyle.width}px`,
                }
              : {
                  position: 'fixed',
                  top: '-9999px',
                  left: '-9999px',
                  visibility: 'hidden',
                }
          }
          className="z-[120] max-h-[70vh] overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0D1E35] shadow-2xl py-1.5 text-right"
        >
          {items.map((item) => {
            const ItemIcon = item.icon;
            const tone = item.tone ?? 'default';
            return (
              <div key={item.id}>
                {item.dividerBefore && (
                  <div className="my-1 border-t border-slate-100 dark:border-slate-800" />
                )}
                <button
                  type="button"
                  role="menuitem"
                  disabled={item.disabled}
                  onClick={() => {
                    if (item.disabled) return;
                    setOpen(false);
                    if (item.onFileChange) {
                      fileInputRefs.current[item.id]?.click();
                    } else {
                      item.onClick?.();
                    }
                  }}
                  className={`w-full px-3.5 py-2.5 flex items-start gap-2.5 text-right transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${TONE_CLASSES[tone]}`}
                >
                  {ItemIcon && <ItemIcon className="w-4 h-4 shrink-0 mt-0.5 opacity-85" />}
                  <span className="flex-1 min-w-0">
                    <span className="block text-xs font-bold leading-snug">{item.label}</span>
                    {item.description && (
                      <span className="block text-[11px] font-normal text-slate-500 dark:text-slate-400 mt-0.5 leading-snug">
                        {item.description}
                      </span>
                    )}
                  </span>
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
