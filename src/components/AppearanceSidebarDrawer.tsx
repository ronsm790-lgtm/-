import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import {
  Bell,
  CalendarDays,
  Check,
  ImagePlus,
  Moon,
  Palette,
  RotateCcw,
  SlidersHorizontal,
  Sun,
  Type,
  X,
} from 'lucide-react';
import {
  FONT_FAMILY_STACKS,
  FONT_SIZE_LABELS,
  HOME_BACKGROUND_PRESETS,
  type FontFamilyOption,
  type FontSizeOption,
} from '../lib/appearancePreferences.ts';
import { useAppearance } from '../lib/appearanceContext.tsx';
import {
  isAcademicYearArchived,
  resolveEffectiveSelectedYearId,
} from '../lib/academicYearRules.ts';
import type { AcademicYear, Announcement, SchoolSettings } from '../types/school.ts';

interface AppearanceSidebarDrawerProps {
  settings?: SchoolSettings;
  academicYears?: AcademicYear[];
  selectedYearId?: number | null;
  yearsLoading?: boolean;
  onSelectYear?: (yearId: number) => void;
  announcements?: Announcement[];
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

export function AppearanceSidebarDrawer({
  settings,
  academicYears = [],
  selectedYearId = null,
  yearsLoading = false,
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
    notificationsHandler,
    academicYearHandler,
  } = useAppearance();

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [uploadingBg, setUploadingBg] = useState(false);
  const [bgError, setBgError] = useState<string | null>(null);
  const [publicNotifsOpen, setPublicNotifsOpen] = useState(false);

  useEffect(() => {
    if (!drawerOpen && !publicNotifsOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (publicNotifsOpen) setPublicNotifsOpen(false);
        else closeDrawer();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [drawerOpen, publicNotifsOpen, closeDrawer]);

  if (!drawerOpen && !publicNotifsOpen) return null;

  const effectiveYears =
    academicYearHandler && academicYearHandler.years.length > 0
      ? academicYearHandler.years
      : academicYears;
  const rawSelectedYearId = academicYearHandler
    ? academicYearHandler.selectedYearId
    : selectedYearId;
  const effectiveSelectedYearId = resolveEffectiveSelectedYearId(
    effectiveYears,
    rawSelectedYearId
  );
  const effectiveSelectedYearObj =
    effectiveYears.find((y) => y.id === effectiveSelectedYearId) ?? null;
  const isSelectedYearArchived = isAcademicYearArchived(effectiveSelectedYearObj);
  const effectiveOnSelectYear = academicYearHandler
    ? academicYearHandler.onSelectYear
    : onSelectYear;

  const handleUploadImage = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBgError(null);
    setUploadingBg(true);
    try {
      const dataUrl = await compressBackgroundDataUrl(file);
      setHomeBackground({ presetId: 'custom', customImageUrl: dataUrl });
    } catch {
      setBgError('تعذر حفظ الصورة المختارة. يرجى اختيار صورة أصغر حجماً.');
    } finally {
      setUploadingBg(false);
    }
  };

  const fontSizeKeys: FontSizeOption[] = ['small', 'normal', 'large', 'xlarge'];
  const fontFamilyKeys: FontFamilyOption[] = ['system', 'tajawal', 'cairo', 'amiri'];

  return (
    <>
      {drawerOpen && (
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
                العام الدراسي · الإشعارات · الخلفية والمظهر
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

        {/* Body — Notifications, Academic Year, Backgrounds, Theme, Fonts */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-6">
          {/* 1. Notifications Button (Opens Dedicated Notifications Page) */}
          <section className="space-y-2">
            <button
              type="button"
              data-testid="sidebar-notifications-btn"
              onClick={() => {
                if (notificationsHandler) {
                  const openFn = notificationsHandler.onOpen;
                  closeDrawer();
                  openFn();
                } else {
                  closeDrawer();
                  setPublicNotifsOpen(true);
                }
              }}
              className="w-full min-h-[48px] flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white border border-[#C59B27]/50 text-xs font-extrabold shadow-xs transition-colors cursor-pointer"
            >
              <span className="flex items-center gap-2">
                <Bell className="w-4 h-4 text-[#C59B27]" />
                <span>الإشعارات</span>
              </span>
              {notificationsHandler ? (
                notificationsHandler.unreadCount > 0 ? (
                  <span className="px-2 py-0.5 rounded-md bg-rose-500 text-white text-[10px] font-extrabold tabular-nums">
                    {notificationsHandler.unreadCount} جديد
                  </span>
                ) : (
                  <span className="text-[10px] text-slate-300 font-semibold">عرض الكل</span>
                )
              ) : announcements.length > 0 ? (
                <span className="px-2 py-0.5 rounded-md bg-[#C59B27] text-[#0B1F3A] text-[10px] font-extrabold tabular-nums">
                  {announcements.length}
                </span>
              ) : (
                <span className="text-[10px] text-slate-300 font-semibold">عرض</span>
              )}
            </button>
          </section>

          {/* 2. Academic Year Selector */}
          <section className="space-y-2">
            <label
              htmlFor="sidebar-academic-year-select"
              className="flex items-center gap-2 text-xs font-extrabold text-[#0B1F3A] dark:text-[#E6BC4C]"
            >
              <CalendarDays className="w-4 h-4 text-[#C59B27]" />
              <span>العام الدراسي</span>
            </label>
            <select
              id="sidebar-academic-year-select"
              data-testid="sidebar-academic-year-select"
              value={effectiveSelectedYearId ? String(effectiveSelectedYearId) : ''}
              onChange={(e) => {
                const val = Number(e.target.value);
                if (val && effectiveOnSelectYear) {
                  effectiveOnSelectYear(val);
                }
              }}
              className="w-full min-h-[44px] px-3 py-2 text-xs font-bold rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-800 dark:text-slate-100 cursor-pointer"
            >
              {effectiveYears.length > 0 ? (
                effectiveYears.map((yr) => (
                  <option key={yr.id} value={yr.id}>
                    {yr.name} {yr.isCurrent ? '(العام الحالي)' : '(أرشيف - للعرض فقط)'}
                  </option>
                ))
              ) : (
                <option value="1">
                  {yearsLoading ? 'جاري تحميل الأعوام...' : (settings?.academicYear || '2026 - 2027')}
                </option>
              )}
            </select>
            {isSelectedYearArchived && (
              <p className="text-[11px] font-bold text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 rounded-lg px-2.5 py-1.5">
                هذا العام مؤرشف (للعرض فقط).
              </p>
            )}
          </section>

          {/* 3. Background / Wallpaper Picker (Presets + Custom Upload) */}
          <section className="space-y-2.5">
            <div className="flex items-center gap-2 text-xs font-extrabold text-[#0B1F3A] dark:text-[#E6BC4C]">
              <Palette className="w-4 h-4 text-[#C59B27]" />
              <span>خلفية الصفحة الرئيسية</span>
            </div>
            <div className="grid grid-cols-1 gap-1.5">
              {HOME_BACKGROUND_PRESETS.map((p) => {
                const active = prefs.homeBackground.presetId === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setHomeBackground({ presetId: p.id, customImageUrl: null })}
                    className={`min-h-[42px] px-3 py-2 rounded-xl border text-xs font-extrabold transition-all cursor-pointer flex items-center justify-between gap-2 ${
                      active
                        ? 'bg-[#0B1F3A] text-white border-[#C59B27] shadow-sm'
                        : 'bg-slate-50 dark:bg-slate-800 text-slate-800 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:border-[#C59B27]/60'
                    }`}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <span
                        style={{ background: p.swatch }}
                        className="w-5 h-5 rounded-md border border-slate-300 shrink-0"
                      />
                      <span className="truncate">{p.label}</span>
                    </span>
                    {active && <Check className="w-4 h-4 text-[#C59B27] shrink-0" />}
                  </button>
                );
              })}
            </div>

            <div className="space-y-1.5 pt-1">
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
                disabled={uploadingBg}
                onClick={() => fileInputRef.current?.click()}
                className="min-h-[40px] w-full flex items-center justify-center gap-2 px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-[#0B1F3A] dark:text-white border border-slate-300 dark:border-slate-700 text-xs font-bold cursor-pointer disabled:opacity-60"
              >
                <ImagePlus className="w-4 h-4 text-[#C59B27]" />
                <span>{uploadingBg ? 'جاري تجهيز الصورة...' : 'اختيار صورة خلفية من الجهاز'}</span>
              </button>
              {prefs.homeBackground.presetId !== 'default' && (
                <button
                  type="button"
                  onClick={() => setHomeBackground({ presetId: 'default', customImageUrl: null })}
                  className="min-h-[36px] w-full flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 hover:bg-slate-100 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 text-[11px] font-bold cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>العودة للخلفية الافتراضية</span>
                </button>
              )}
              {bgError && <p className="text-[11px] font-bold text-red-700">{bgError}</p>}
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
      )}

      {publicNotifsOpen && (
        <div
          className="no-print fixed top-0 inset-x-0 bottom-0 pb-[env(safe-area-inset-bottom,0px))] z-50 bg-slate-900/50 backdrop-blur-xs flex justify-end"
          role="dialog"
          aria-modal="true"
          aria-label="صفحة الإشعارات"
          onClick={() => setPublicNotifsOpen(false)}
        >
          <div
            className="w-full max-w-md bg-white dark:bg-slate-900 h-full border-r border-slate-200 dark:border-slate-800 flex flex-col shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="bg-[#0B1F3A] text-white px-4 py-3.5 flex items-center justify-between gap-2 border-b-2 border-[#C59B27]/50 shrink-0">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-lg bg-[#16345C] flex items-center justify-center">
                  <Bell className="w-4 h-4 text-[#C59B27]" />
                </div>
                <div>
                  <h3 className="font-display text-sm font-bold">صفحة الإشعارات والتبليغات</h3>
                  <p className="text-[11px] text-slate-300 tabular-nums">
                    {announcements.length > 0 ? `${announcements.length} إشعار منشور` : 'لا توجد إشعارات'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPublicNotifsOpen(false)}
                aria-label="إغلاق صفحة الإشعارات"
                className="w-9 h-9 rounded-lg hover:bg-white/10 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-3">
              {announcements.length === 0 ? (
                <div className="py-16 text-center space-y-2 text-slate-500">
                  <Bell className="w-10 h-10 mx-auto text-slate-300" />
                  <p className="text-sm font-bold">لا توجد إشعارات منشورة حالياً</p>
                </div>
              ) : (
                announcements.map((ann, idx) => (
                  <div
                    key={ann.id || idx}
                    className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <p className="font-bold text-sm text-[#0B1F3A] dark:text-white">{ann.title}</p>
                      {ann.publishDate && (
                        <span className="text-[11px] text-slate-500 tabular-nums shrink-0">
                          {ann.publishDate}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed whitespace-pre-line">
                      {ann.body}
                    </p>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
