import { useEffect } from 'react';
import { Bell, CalendarDays, Check, Image, Moon, RotateCcw, SlidersHorizontal, Sun, Type, X } from 'lucide-react';
import {
  FONT_FAMILY_STACKS,
  FONT_SIZE_LABELS,
  HOME_BACKGROUND_PRESETS,
  type FontFamilyOption,
  type FontSizeOption,
} from '../lib/appearancePreferences.ts';
import { useAppearance } from '../lib/appearanceContext.tsx';
import type { AcademicYear, Announcement, SchoolSettings } from '../types/school.ts';

interface AppearanceSidebarDrawerProps {
  settings?: SchoolSettings;
  academicYears?: AcademicYear[];
  selectedYearId?: number | null;
  onSelectYear?: (yearId: number) => void;
  announcements?: Announcement[];
}

export function AppearanceSidebarDrawer({
  settings,
  academicYears = [],
  selectedYearId = null,
  onSelectYear,
  announcements = [],
}: AppearanceSidebarDrawerProps) {
  const {
    prefs,
    drawerOpen,
    closeDrawer,
    setFontSize,
    setFontFamily,
    setThemeMode,
    setHomeBackground,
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
      className="no-print fixed top-0 inset-x-0 bottom-0 pb-[env(safe-area-inset-bottom,0px))] z-50 flex justify-start bg-slate-950/60 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="القائمة الجانبية والأدوات"
    >
      <div className="w-[340px] max-w-[90vw] h-full bg-white dark:bg-slate-900 text-[#0B1F3A] dark:text-slate-100 flex flex-col justify-between shadow-2xl border-l border-slate-200 dark:border-slate-800">
        {/* Header */}
        <div className="bg-[#0B1F3A] text-white px-5 py-4 flex items-center justify-between border-b-2 border-[#C59B27]/50">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-xl bg-[#C59B27]/20 border border-[#C59B27]/50 flex items-center justify-center text-[#C59B27] shrink-0">
              <SlidersHorizontal className="w-5 h-5" />
            </div>
            <div>
              <h2 className="font-display text-sm sm:text-base font-extrabold text-white">
                القائمة الجانبية والأدوات
              </h2>
              <p className="text-[11px] text-slate-300">
                العام الدراسي · التنبيهات · المظهر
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

        {/* Body — Academic Year, Notifications, Backgrounds, Theme, Fonts */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-6">
          {/* 1. Academic Year Selector */}
          <section className="space-y-2">
            <div className="flex items-center gap-2 text-xs font-extrabold text-[#0B1F3A] dark:text-[#E6BC4C]">
              <CalendarDays className="w-4 h-4 text-[#C59B27]" />
              <span>العام الدراسي النشط</span>
            </div>
            <select
              value={selectedYearId ? String(selectedYearId) : ''}
              onChange={(e) => {
                const val = Number(e.target.value);
                if (val && onSelectYear) {
                  onSelectYear(val);
                }
              }}
              className="w-full min-h-[44px] px-3 py-2 text-xs font-bold rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-800 dark:text-slate-100 cursor-pointer"
            >
              {academicYears.length > 0 ? (
                academicYears.map((yr) => (
                  <option key={yr.id} value={yr.id}>
                    {yr.name} {yr.isCurrent ? '(العام الحالي)' : ''}
                  </option>
                ))
              ) : (
                <option value="">{settings?.academicYear || '2025 - 2026'}</option>
              )}
            </select>
          </section>

          {/* 2. Notifications Quick Preview / Hub */}
          <section className="space-y-2">
            <div className="flex items-center gap-2 text-xs font-extrabold text-[#0B1F3A] dark:text-[#E6BC4C]">
              <Bell className="w-4 h-4 text-[#C59B27]" />
              <span>الإشعارات والتعاميم الأخيرة ({announcements.length})</span>
            </div>
            <div className="space-y-2 max-h-40 overflow-y-auto">
              {announcements.length === 0 ? (
                <p className="text-xs text-slate-500 py-2 text-center">لا توجد إشعارات جديدة حالياً.</p>
              ) : (
                announcements.slice(0, 4).map((ann, idx) => (
                  <div key={ann.id || idx} className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs space-y-1">
                    <p className="font-bold text-[#0B1F3A] dark:text-white truncate">{ann.title}</p>
                    <p className="text-[11px] text-slate-600 dark:text-slate-300 line-clamp-2">{ann.body}</p>
                  </div>
                ))
              )}
            </div>
          </section>

          {/* 3. Background / Wallpaper Picker */}
          <section className="space-y-2.5">
            <div className="flex items-center gap-2 text-xs font-extrabold text-[#0B1F3A] dark:text-[#E6BC4C]">
              <Image className="w-4 h-4 text-[#C59B27]" />
              <span>خلفية التطبيق / الصفحة الرئيسية</span>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {HOME_BACKGROUND_PRESETS.map((p) => {
                const active = prefs.homeBackground.presetId === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setHomeBackground({ presetId: p.id, customImageUrl: null })}
                    className={`min-h-[44px] px-3 py-2 rounded-xl border text-xs font-extrabold transition-all cursor-pointer flex items-center justify-between gap-1.5 ${
                      active
                        ? 'bg-[#0B1F3A] text-white border-[#C59B27] shadow-sm'
                        : 'bg-slate-50 dark:bg-slate-800 text-slate-800 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:border-[#C59B27]/60'
                    }`}
                  >
                    <span className="truncate">{p.label}</span>
                    {active && <Check className="w-3.5 h-3.5 text-[#C59B27] shrink-0" />}
                  </button>
                );
              })}
            </div>
          </section>

          {/* 4. Light / Dark Mode */}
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
                className={`min-h-[44px] flex items-center justify-center gap-2 px-3 py-2 rounded-xl border text-xs font-extrabold transition-all cursor-pointer ${
                  prefs.themeMode === 'light'
                    ? 'bg-[#0B1F3A] text-white border-[#C59B27] shadow-sm'
                    : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700'
                }`}
              >
                <Sun className="w-4 h-4" />
                <span>الوضع الفاتح</span>
              </button>
              <button
                type="button"
                onClick={() => setThemeMode('dark')}
                className={`min-h-[44px] flex items-center justify-center gap-2 px-3 py-2 rounded-xl border text-xs font-extrabold transition-all cursor-pointer ${
                  prefs.themeMode === 'dark'
                    ? 'bg-[#0B1F3A] text-white border-[#C59B27] shadow-sm'
                    : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700'
                }`}
              >
                <Moon className="w-4 h-4" />
                <span>الوضع الداكن</span>
              </button>
            </div>
          </section>

          {/* 5. Font Size */}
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
                    className={`min-h-[44px] px-3 py-2 rounded-xl border text-right transition-all cursor-pointer flex items-center justify-between gap-2 ${
                      active
                        ? 'bg-[#0B1F3A] text-white border-[#C59B27] shadow-sm'
                        : 'bg-slate-50 dark:bg-slate-800 text-slate-800 dark:text-slate-200 border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    <div>
                      <span className="block text-xs font-extrabold">{info.label}</span>
                      <span className={`block text-[10px] ${active ? 'text-[#E6BC4C]' : 'text-slate-500'}`}>
                        {info.sample}
                      </span>
                    </div>
                    {active && <Check className="w-4 h-4 text-[#C59B27] shrink-0" />}
                  </button>
                );
              })}
            </div>
          </section>

          {/* 6. Font Family */}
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
                    style={{ fontFamily: spec.body }}
                    className={`w-full min-h-[48px] px-3 py-2 rounded-xl border text-right transition-all cursor-pointer flex items-center justify-between gap-2 ${
                      active
                        ? 'bg-[#0B1F3A] text-white border-[#C59B27] shadow-sm'
                        : 'bg-slate-50 dark:bg-slate-800 text-slate-800 dark:text-slate-200 border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    <div className="min-w-0">
                      <span className="block text-xs font-extrabold truncate">{spec.label}</span>
                      <span className={`block text-[10px] truncate ${active ? 'text-[#E6BC4C]' : 'text-slate-500'}`}>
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
