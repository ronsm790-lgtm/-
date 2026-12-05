import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { Check, ImagePlus, Palette, RotateCcw, X } from 'lucide-react';
import type { BackgroundChoice, BackgroundPresetSpec } from '../lib/appearancePreferences.ts';

interface BackgroundPickerButtonProps {
  label?: string;
  current: BackgroundChoice;
  presets: BackgroundPresetSpec[];
  onChange: (next: BackgroundChoice) => void;
  compact?: boolean;
}

async function compressBackgroundDataUrl(file: File): Promise<string> {
  const rawDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('تعذر قراءة الصورة'));
    reader.readAsDataURL(file);
  });

  if (typeof document === 'undefined') return rawDataUrl;

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('تعذر تحميل الصورة'));
    el.src = rawDataUrl;
  });

  const maxDim = 1200;
  let width = img.naturalWidth || img.width || 900;
  let height = img.naturalHeight || img.height || 700;
  if (width > maxDim || height > maxDim) {
    if (width >= height) {
      height = Math.round((height * maxDim) / width);
      width = maxDim;
    } else {
      width = Math.round((width * maxDim) / height);
      height = maxDim;
    }
  }

  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, width);
  canvas.height = Math.max(1, height);
  const ctx = canvas.getContext('2d');
  if (!ctx) return rawDataUrl;
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', 0.78);
}

export function BackgroundPickerButton({
  label = 'تخصيص الخلفية',
  current,
  presets,
  onChange,
  compact = false,
}: BackgroundPickerButtonProps) {
  const [open, setOpen] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const handleUploadImage = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError(null);
    setUploading(true);
    try {
      const dataUrl = await compressBackgroundDataUrl(file);
      onChange({ presetId: 'custom', customImageUrl: dataUrl });
      setOpen(false);
    } catch {
      setError('تعذر حفظ الصورة المختارة. يرجى اختيار صورة أصغر حجماً.');
    } finally {
      setUploading(false);
    }
  };

  return (
    <div ref={rootRef} className="relative inline-block">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-label={label}
        aria-expanded={open}
        title={label}
        className={`inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white/95 hover:bg-slate-50 text-[#0B1F3A] font-bold shadow-xs transition-colors cursor-pointer ${
          compact ? 'min-h-[38px] px-2.5 py-1.5 text-xs' : 'min-h-[40px] px-3 py-1.5 text-xs sm:text-sm'
        }`}
      >
        <Palette className="w-4 h-4 text-[#C59B27] shrink-0" />
        <span className={compact ? 'hidden sm:inline' : ''}>{label}</span>
      </button>

      {open && (
        <div
          role="dialog"
          aria-label={label}
          className="absolute left-0 top-full mt-2 z-40 w-[275px] rounded-2xl bg-white border border-slate-200 shadow-2xl p-3.5 space-y-3 text-right text-[#0B1F3A]"
        >
          <div className="flex items-center justify-between border-b border-slate-100 pb-2">
            <span className="font-display text-xs font-extrabold text-[#0B1F3A]">
              {label}
            </span>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="إغلاق"
              className="p-1 rounded-lg text-slate-400 hover:text-[#0B1F3A] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 gap-1.5">
            {presets.map((p) => {
              const isSelected = current.presetId === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => {
                    onChange({ presetId: p.id, customImageUrl: null });
                    setOpen(false);
                  }}
                  className={`min-h-[40px] px-2.5 py-1.5 rounded-xl border flex items-center justify-between gap-2 text-xs font-bold transition-all cursor-pointer ${
                    isSelected
                      ? 'border-[#C59B27] bg-amber-50/70 text-[#0B1F3A]'
                      : 'border-slate-200 hover:border-slate-300 bg-white text-slate-700'
                  }`}
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <span
                      style={{ background: p.swatch }}
                      className="w-6 h-6 rounded-lg border border-slate-300 shrink-0"
                    />
                    <span className="truncate">{p.label}</span>
                  </span>
                  {isSelected && <Check className="w-4 h-4 text-[#C59B27] shrink-0" />}
                </button>
              );
            })}
          </div>

          <div className="pt-2 border-t border-slate-100 space-y-2">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              onChange={(e) => void handleUploadImage(e)}
              className="sr-only"
              aria-label="رفع صورة خلفية"
            />
            <button
              type="button"
              disabled={uploading}
              onClick={() => fileInputRef.current?.click()}
              className="min-h-[40px] w-full flex items-center justify-center gap-2 px-3 py-2 rounded-xl bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white text-xs font-bold cursor-pointer disabled:opacity-60"
            >
              <ImagePlus className="w-4 h-4 text-[#C59B27]" />
              <span>{uploading ? 'جاري تجهيز الصورة...' : 'اختيار صورة من الجهاز'}</span>
            </button>
            {current.presetId !== 'default' && (
              <button
                type="button"
                onClick={() => {
                  onChange({ presetId: 'default', customImageUrl: null });
                  setOpen(false);
                }}
                className="min-h-[36px] w-full flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-bold cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>العودة للخلفية الافتراضية</span>
              </button>
            )}
            {error && <p className="text-[11px] font-bold text-red-700">{error}</p>}
          </div>
        </div>
      )}
    </div>
  );
}
