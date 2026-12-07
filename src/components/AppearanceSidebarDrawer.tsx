import { useEffect } from 'react';
import { Check, Moon, RotateCcw, SlidersHorizontal, Sun, Type, X } from 'lucide-react';
import {
  FONT_FAMILY_STACKS,
  FONT_SIZE_LABELS,
  type FontFamilyOption,
  type FontSizeOption,
} from '../lib/appearancePreferences.ts';
import { useAppearance } from '../lib/appearanceContext.tsx';

export function AppearanceSidebarDrawer() {
  const {
    prefs,
    drawerOpen,
    closeDrawer,
    setFontSize,
    setFontFamily,
    setThemeMode,
    resetAppearance,
  } = useAppearance();

  useEffect(() => {
    if (!drawerOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeDrawer();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [drawerOpen, closeDrawer]);

  if (!drawerOpen) return null;

  const fontSizeKeys: FontSizeOption[] = ['small', 'normal', 'large', 'xlarge'];
  const fontFamilyKeys: FontFamilyOption[] = ['system', 'tajawal', 'cairo', 'amiri'];

  return (
    <div
      className="no-print fixed top-0 inset-x-0 bottom-[calc(4rem+env(safe-area-inset-bottom,0px))] z-50 flex justify-start bg-slate-950/60 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="إعدادات المظهر والخط"
    >
      <div className="w-[320px] max-w-[88vw] h-full bg-white dark:bg-slate-900 text-[#0B1F3A] dark:text-slate-100 flex flex-col justify-between shadow-2xl border-l border-slate-200 dark:border-slate-800">
        {/* Header */}
        <div className="bg-[#0B1F3A] text-white px-5 py-4 flex items-center justify-between border-b-2 border-[#C59B27]/50">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-xl bg-[#C59B27]/20 border border-[#C59B27]/50 flex items-center justify-center text-[#C59B27] shrink-0">
              <SlidersHorizontal className="w-5 h-5" />
            </div>
            <div>
              <h2 className="font-display text-sm sm:text-base font-extrabold text-white">
                تخصيص المظهر والخط
              </h2>
              <p className="text-[11px] text-slate-300">
                متاح لجميع المستخدمين · يُحفظ تلقائياً
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={closeDrawer}
            aria-label="إغلاق القائمة"
            className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-xl text-slate-300 hover:text-white hover:bg-white/10 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body — Strictly Font Size, Font Family, and Light/Dark Mode */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-6">
          {/* 1. Light / Dark Mode */}
          <section className="space-y-2.5">
            <div className="flex items-center gap-2 text-xs font-extrabold text-[#0B1F3A] dark:text-[#E6BC4C]">
              {prefs.themeMode === 'dark' ? (
                <Moon className="w-4 h-4 text-[#C59B27]" />
              ) : (
                <Sun className="w-4 h-4 text-[#C59B27]" />
              )}
              <span>وضع العرض (فاتح / داكن)</span>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => setThemeMode('light')}
                aria-pressed={prefs.themeMode === 'light'}
                className={`min-h-[48px] flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl border text-xs font-extrabold transition-all cursor-pointer ${
                  prefs.themeMode === 'light'
                    ? 'bg-[#0B1F3A] text-white border-[#C59B27] shadow-sm'
                    : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:border-[#C59B27]/60'
                }`}
              >
                <Sun className={`w-5 h-5 ${prefs.themeMode === 'light' ? 'text-[#C59B27]' : ''}`} />
                <span>الوضع الفاتح</span>
              </button>
              <button
                type="button"
                onClick={() => setThemeMode('dark')}
                aria-pressed={prefs.themeMode === 'dark'}
                className={`min-h-[48px] flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl border text-xs font-extrabold transition-all cursor-pointer ${
                  prefs.themeMode === 'dark'
                    ? 'bg-[#0B1F3A] text-white border-[#C59B27] shadow-sm'
                    : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:border-[#C59B27]/60'
                }`}
              >
                <Moon className={`w-5 h-5 ${prefs.themeMode === 'dark' ? 'text-[#C59B27]' : ''}`} />
                <span>الوضع الداكن</span>
              </button>
            </div>
            <p className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400 bg-amber-50/70 dark:bg-slate-800/80 border border-amber-200/80 dark:border-slate-700 rounded-xl px-3 py-2">
              ملاحظة: تبقى البطاقات، الجداول، قوائم الطلاب، والنتائج بخلفيتها الفاتحة الواضحة دائماً للحفاظ على دقة القراءة والطباعة.
            </p>
          </section>

          {/* 2. Font Size */}
          <section className="space-y-2.5">
            <div className="flex items-center gap-2 text-xs font-extrabold text-[#0B1F3A] dark:text-[#E6BC4C]">
              <Type className="w-4 h-4 text-[#C59B27]" />
              <span>حجم الخط</span>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {fontSizeKeys.map((sz) => {
                const active = prefs.fontSize === sz;
                const info = FONT_SIZE_LABELS[sz];
                return (
                  <button
                    key={sz}
                    type="button"
                    onClick={() => setFontSize(sz)}
                    aria-pressed={active}
                    className={`min-h-[48px] px-3 py-2 rounded-xl border text-right transition-all cursor-pointer flex items-center justify-between gap-2 ${
                      active
                        ? 'bg-[#0B1F3A] text-white border-[#C59B27] shadow-sm'
                        : 'bg-slate-50 dark:bg-slate-800 text-slate-800 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:border-[#C59B27]/60'
                    }`}
                  >
                    <div>
                      <span className="block text-xs font-extrabold">{info.label}</span>
                      <span className={`block text-[10px] ${active ? 'text-[#E6BC4C]' : 'text-slate-500 dark:text-slate-400'}`}>
                        {info.sample}
                      </span>
                    </div>
                    {active && <Check className="w-4 h-4 text-[#C59B27] shrink-0" />}
                  </button>
                );
              })}
            </div>
          </section>

          {/* 3. Font Family (including Device/Phone Default Font) */}
          <section className="space-y-2.5">
            <div className="flex items-center gap-2 text-xs font-extrabold text-[#0B1F3A] dark:text-[#E6BC4C]">
              <Type className="w-4 h-4 text-[#C59B27]" />
              <span>نوع الخط</span>
            </div>
            <div className="space-y-2">
              {fontFamilyKeys.map((fam) => {
                const active = prefs.fontFamily === fam;
                const spec = FONT_FAMILY_STACKS[fam];
                return (
                  <button
                    key={fam}
                    type="button"
                    onClick={() => setFontFamily(fam)}
                    aria-pressed={active}
                    style={{ fontFamily: spec.body }}
                    className={`w-full min-h-[52px] px-3.5 py-2.5 rounded-xl border text-right transition-all cursor-pointer flex items-center justify-between gap-2 ${
                      active
                        ? 'bg-[#0B1F3A] text-white border-[#C59B27] shadow-sm'
                        : 'bg-slate-50 dark:bg-slate-800 text-slate-800 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:border-[#C59B27]/60'
                    }`}
                  >
                    <div className="min-w-0">
                      <span className="block text-xs sm:text-sm font-extrabold truncate">
                        {spec.label}
                      </span>
                      <span
                        className={`block text-[11px] truncate ${
                          active ? 'text-[#E6BC4C]' : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {spec.subtitle}
                      </span>
                    </div>
                    {active && <Check className="w-4 h-4 text-[#C59B27] shrink-0" />}
                  </button>
                );
              })}
            </div>
          </section>
        </div>

        {/* Footer */}
        <div className="p-4 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/90 flex items-center gap-2">
          <button
            type="button"
            onClick={resetAppearance}
            className="min-h-[42px] flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <RotateCcw className="w-4 h-4" />
            <span>استعادة الافتراضي</span>
          </button>
          <button
            type="button"
            onClick={closeDrawer}
            className="min-h-[42px] px-5 py-2 rounded-xl bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white text-xs font-extrabold cursor-pointer"
          >
            تم
          </button>
        </div>
      </div>
      <div className="flex-1" onClick={closeDrawer} />
    </div>
  );
}
