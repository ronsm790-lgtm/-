import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  FileText,
  Globe2,
  Hash,
  Heading,
  Lock,
  Minus,
  Plus,
  Printer,
  RotateCcw,
  Save,
  ShieldCheck,
  Sparkles,
  Trash2,
  Type,
  Upload,
} from 'lucide-react';
import { usePrintSettings } from '../../lib/printSettingsContext.tsx';
import {
  DEFAULT_PRINT_TYPOGRAPHY_SETTINGS,
  PRINT_FONT_PRESETS,
  PRINT_SCOPE_SELECTOR,
  PRINT_TYPOGRAPHY_LIMITS,
  buildPrintCssDeclaration,
  canRoleEditPrintSettings,
  inferCustomFontFormatFromNameOrUrl,
  sanitizeCustomFontName,
  sanitizeCustomFontUrl,
  sanitizePrintTypographySettings,
} from '../../lib/printSettingsRules.ts';
import {
  clearYearPrintTypographyOverride,
  fetchPrintSettingsOnce,
  savePrintTypographySettings,
  uploadCustomPrintFontFile,
} from '../../lib/printSettingsService.ts';
import type {
  AcademicYear,
  AdminUser,
  PrintCustomFontFormat,
  PrintNumberFontMode,
  PrintSettingsScopeMode,
  PrintTypographyDoc,
  PrintTypographySettings,
  SchoolSettings,
} from '../../types/school.ts';
import { OfficialSheetHeader, PrincipalSignature } from '../ReportCard.tsx';
import { SectionIconBadge } from './SectionIconBadge.tsx';

interface PrintSettingsTabProps {
  admin: AdminUser;
  settings: SchoolSettings;
  academicYears: AcademicYear[];
  selectedYearId: number | null;
}

type PreviewSampleKind = 'grades' | 'attendance';

interface SizeSliderSpec {
  key: 'headingSizePx' | 'textSizePx' | 'numberSizePx' | 'footerSizePx';
  label: string;
  hint: string;
  min: number;
  max: number;
  step: number;
}

const SIZE_SLIDERS: SizeSliderSpec[] = [
  {
    key: 'headingSizePx',
    label: 'حجم العناوين الرئيسية والفرعية',
    hint: 'ينطبق على عناوين الكشوف واسم المدرسة وترويسة القاعات',
    min: PRINT_TYPOGRAPHY_LIMITS.headingSizePx.min,
    max: PRINT_TYPOGRAPHY_LIMITS.headingSizePx.max,
    step: PRINT_TYPOGRAPHY_LIMITS.headingSizePx.step,
  },
  {
    key: 'textSizePx',
    label: 'حجم النصوص والعبارات والأسماء',
    hint: 'ينطبق على أسماء الطلبة والمواد وعناوين الأعمدة والملاحظات',
    min: PRINT_TYPOGRAPHY_LIMITS.textSizePx.min,
    max: PRINT_TYPOGRAPHY_LIMITS.textSizePx.max,
    step: PRINT_TYPOGRAPHY_LIMITS.textSizePx.step,
  },
  {
    key: 'numberSizePx',
    label: 'حجم الأرقام والدرجات والهويات',
    hint: 'يتحكم بشكل مستقل بأرقام الدرجات والهوية والمعدلات وإحصاءات الغياب',
    min: PRINT_TYPOGRAPHY_LIMITS.numberSizePx.min,
    max: PRINT_TYPOGRAPHY_LIMITS.numberSizePx.max,
    step: PRINT_TYPOGRAPHY_LIMITS.numberSizePx.step,
  },
  {
    key: 'footerSizePx',
    label: 'حجم التذييل والتوقيع والتاريخ',
    hint: 'ينطبق على أسطر التذييل وتوقيع مدير المدرسة وتاريخ الطباعة',
    min: PRINT_TYPOGRAPHY_LIMITS.footerSizePx.min,
    max: PRINT_TYPOGRAPHY_LIMITS.footerSizePx.max,
    step: PRINT_TYPOGRAPHY_LIMITS.footerSizePx.step,
  },
];

export function PrintSettingsTab({
  admin,
  settings,
  academicYears,
  selectedYearId,
}: PrintSettingsTabProps) {
  const canEdit = canRoleEditPrintSettings(admin);
  const { globalDoc: liveGlobalDoc, effectiveSettings, activeScope } = usePrintSettings();

  const defaultTargetYearId = useMemo(() => {
    if (typeof selectedYearId === 'number' && academicYears.some((y) => y.id === selectedYearId)) {
      return selectedYearId;
    }
    return academicYears.find((y) => y.isCurrent)?.id ?? academicYears[0]?.id ?? null;
  }, [academicYears, selectedYearId]);

  const [scopeMode, setScopeMode] = useState<PrintSettingsScopeMode>('global');
  const [targetYearId, setTargetYearId] = useState<number | null>(defaultTargetYearId);
  const [yearOverrideEnabled, setYearOverrideEnabled] = useState<boolean>(false);
  const [loadedGlobalDoc, setLoadedGlobalDoc] = useState<PrintTypographyDoc | null>(liveGlobalDoc);
  const [loadedYearDoc, setLoadedYearDoc] = useState<PrintTypographyDoc | null>(null);

  const [draftSettings, setDraftSettings] = useState<PrintTypographySettings>(() =>
    sanitizePrintTypographySettings(effectiveSettings)
  );
  const [customUrlInput, setCustomUrlInput] = useState<string>(
    effectiveSettings.customFontUrl || ''
  );
  const [previewKind, setPreviewKind] = useState<PreviewSampleKind>('grades');

  const [loadingScope, setLoadingScope] = useState(false);
  const [saving, setSaving] = useState(false);
  const [uploadingFont, setUploadingFont] = useState(false);
  const [clearingYear, setClearingYear] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const fontFileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (defaultTargetYearId !== null && targetYearId === null) {
      setTargetYearId(defaultTargetYearId);
    }
  }, [defaultTargetYearId, targetYearId]);

  useEffect(() => {
    let active = true;
    setLoadingScope(true);
    fetchPrintSettingsOnce(scopeMode === 'per_year' ? targetYearId : defaultTargetYearId)
      .then((res) => {
        if (!active) return;
        setLoadedGlobalDoc(res.globalDoc);
        setLoadedYearDoc(res.yearDoc);
        if (scopeMode === 'per_year') {
          if (res.yearDoc) {
            setYearOverrideEnabled(res.yearDoc.enabled);
            setDraftSettings(sanitizePrintTypographySettings(res.yearDoc.settings));
            setCustomUrlInput(res.yearDoc.settings.customFontUrl || '');
          } else {
            const base = res.globalDoc?.settings ?? DEFAULT_PRINT_TYPOGRAPHY_SETTINGS;
            setYearOverrideEnabled(true);
            setDraftSettings(sanitizePrintTypographySettings(base));
            setCustomUrlInput(base.customFontUrl || '');
          }
        } else {
          const base = res.globalDoc?.settings ?? DEFAULT_PRINT_TYPOGRAPHY_SETTINGS;
          setDraftSettings(sanitizePrintTypographySettings(base));
          setCustomUrlInput(base.customFontUrl || '');
        }
      })
      .catch(() => {
        // Fallback smoothly to context values
      })
      .finally(() => {
        if (active) setLoadingScope(false);
      });

    return () => {
      active = false;
    };
  }, [defaultTargetYearId, scopeMode, targetYearId]);

  const arabicPresets = useMemo(
    () => PRINT_FONT_PRESETS.filter((p) => p.category === 'arabic'),
    []
  );
  const wordPresets = useMemo(
    () => PRINT_FONT_PRESETS.filter((p) => p.category === 'word'),
    []
  );

  const scopedPreviewCss = useMemo(() => {
    const raw = buildPrintCssDeclaration(draftSettings);
    return raw
      .replaceAll(PRINT_SCOPE_SELECTOR, '.print-settings-live-preview')
      .replace(/@media print[\s\S]*$/, '');
  }, [draftSettings]);

  const selectedYearName = useMemo(() => {
    if (targetYearId === null) return '';
    return academicYears.find((y) => y.id === targetYearId)?.name ?? '';
  }, [academicYears, targetYearId]);

  const updateNumericField = (
    key: 'headingSizePx' | 'textSizePx' | 'numberSizePx' | 'footerSizePx' | 'overallScale',
    nextVal: number
  ) => {
    setDraftSettings((prev) =>
      sanitizePrintTypographySettings({
        ...prev,
        [key]: nextVal,
      })
    );
  };

  const handleUploadCustomFont = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMessage(null);
    setStatusMessage(null);
    setUploadingFont(true);
    try {
      const uploaded = await uploadCustomPrintFontFile({ file, admin });
      setCustomUrlInput(uploaded.fontUrl);
      setDraftSettings((prev) =>
        sanitizePrintTypographySettings({
          ...prev,
          fontPresetId: 'custom',
          customFontName: uploaded.fontName,
          customFontUrl: uploaded.fontUrl,
          customFontFormat: uploaded.fontFormat,
        })
      );
      setStatusMessage(
        `تم تجهيز الخط المخصص (${uploaded.fontName}). اضغط "حفظ وتطبيق على جميع الأجهزة" لاعتماده في الطباعة.`
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'تعذر تحميل ملف الخط المخصص.');
    } finally {
      setUploadingFont(false);
      e.target.value = '';
    }
  };

  const handleApplyCustomUrl = () => {
    setErrorMessage(null);
    setStatusMessage(null);
    const cleaned = sanitizeCustomFontUrl(customUrlInput);
    if (!cleaned) {
      setErrorMessage(
        'الرابط غير صالح أو غير آمن. استخدم رابط HTTPS مباشر لملف (woff2 / ttf / otf) أو ارفع ملف خط من الجهاز.'
      );
      return;
    }
    const inferredFormat = inferCustomFontFormatFromNameOrUrl(
      cleaned,
      draftSettings.customFontFormat
    );
    setDraftSettings((prev) =>
      sanitizePrintTypographySettings({
        ...prev,
        fontPresetId: 'custom',
        customFontName: prev.customFontName
          ? sanitizeCustomFontName(prev.customFontName)
          : 'SchoolCustomPrintFont',
        customFontUrl: cleaned,
        customFontFormat: inferredFormat,
      })
    );
    setStatusMessage('تم التحقق من رابط الخط المخصص وتطبيقه في المعاينة.');
  };

  const handleSave = async () => {
    setErrorMessage(null);
    setStatusMessage(null);

    if (draftSettings.fontPresetId === 'custom' && !sanitizeCustomFontUrl(draftSettings.customFontUrl)) {
      setErrorMessage('يرجى رفع ملف خط أو إدخال رابط HTTPS صالح قبل تفعيل خيار الخط المخصص.');
      return;
    }

    setSaving(true);
    try {
      const saved = await savePrintTypographySettings({
        scopeMode,
        academicYearId: scopeMode === 'per_year' ? targetYearId : null,
        enabled: scopeMode === 'global' ? true : yearOverrideEnabled,
        settings: draftSettings,
        admin,
      });
      if (scopeMode === 'global') {
        setLoadedGlobalDoc(saved);
      } else {
        setLoadedYearDoc(saved);
      }
      setStatusMessage(
        scopeMode === 'global'
          ? 'تم حفظ إعدادات الطباعة الموحدة في Firestore وتطبيقها تلقائياً على جميع الأجهزة والمتصفحات.'
          : `تم حفظ إعدادات الطباعة للعام الدراسي (${selectedYearName || targetYearId}) ومزامنتها سحابياً.`
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'تعذر حفظ إعدادات الطباعة.');
    } finally {
      setSaving(false);
    }
  };

  const handleResetDefaults = () => {
    setErrorMessage(null);
    setDraftSettings({ ...DEFAULT_PRINT_TYPOGRAPHY_SETTINGS });
    setCustomUrlInput('');
    setStatusMessage(
      'تم استرجاع القيم الافتراضية في المعاينة. اضغط "حفظ وتطبيق" لاعتمادها على جميع الأجهزة.'
    );
  };

  const handleCopyFromGlobal = () => {
    setErrorMessage(null);
    const base = loadedGlobalDoc?.settings ?? DEFAULT_PRINT_TYPOGRAPHY_SETTINGS;
    setDraftSettings(sanitizePrintTypographySettings(base));
    setCustomUrlInput(base.customFontUrl || '');
    setStatusMessage('تم نسخ إعدادات النظام العام كنقطة بداية لهذا العام الدراسي.');
  };

  const handleClearYearOverride = async () => {
    if (targetYearId === null) return;
    setErrorMessage(null);
    setStatusMessage(null);
    setClearingYear(true);
    try {
      await clearYearPrintTypographyOverride({ academicYearId: targetYearId, admin });
      setLoadedYearDoc(null);
      setYearOverrideEnabled(false);
      const base = loadedGlobalDoc?.settings ?? DEFAULT_PRINT_TYPOGRAPHY_SETTINGS;
      setDraftSettings(sanitizePrintTypographySettings(base));
      setCustomUrlInput(base.customFontUrl || '');
      setStatusMessage(
        `تم إلغاء تخصيص العام الدراسي (${selectedYearName || targetYearId})، وسيعتمد الآن على الإعداد الموحد.`
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'تعذر إلغاء تخصيص العام الدراسي.');
    } finally {
      setClearingYear(false);
    }
  };

  if (!canEdit) {
    return (
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-8 text-center space-y-3">
        <div className="w-12 h-12 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 flex items-center justify-center mx-auto">
          <Lock className="w-6 h-6" />
        </div>
        <h3 className="font-display text-base font-extrabold text-[#0B1F3A] dark:text-white">
          الوصول مقيد بإدارة المدرسة فقط
        </h3>
        <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 max-w-md mx-auto">
          تعديل خطوط وأحجام الطباعة الرسمية (A4) محصور بحساب المدير أو المعاون المخوّل بصلاحية إدارة الإعدادات.
        </p>
      </section>
    );
  }

  return (
    <div dir="rtl" className="space-y-5">
      {/* Header Section */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4 shadow-xs">
        <div className="flex items-start gap-3">
          <SectionIconBadge icon={Printer} tone="navy" size="lg" />
          <div className="space-y-1">
            <h2 className="font-display text-base sm:text-lg font-extrabold text-[#0B1F3A] dark:text-white">
              إعدادات الطباعة والخطوط الموحدة (A4)
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              تُطبّق هذه الإعدادات تلقائياً على جميع الأجهزة والمتصفحات في بطاقات الدرجات، كشوف الغياب، الجداول، وخرائط القاعات — بمعزل تام عن إعدادات مظهر أو تكبير جهاز المستخدم.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <div className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold text-[#0B1F3A] dark:text-slate-200 flex items-center gap-1.5">
            <ShieldCheck className="w-4 h-4 text-[#C59B27]" />
            <span>
              المطبّق حالياً:{' '}
              {activeScope === 'per_year' ? 'مخصص للعام الدراسي' : 'إعداد عام موحد'}
            </span>
          </div>
        </div>
      </section>

      {/* Feedback Alerts */}
      {statusMessage && (
        <div
          role="status"
          className="rounded-xl border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 px-4 py-3 text-xs sm:text-sm font-bold text-emerald-900 dark:text-emerald-200 flex items-center gap-2"
        >
          <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-700 dark:text-emerald-400" />
          <span>{statusMessage}</span>
        </div>
      )}

      {errorMessage && (
        <div
          role="alert"
          className="rounded-xl border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 px-4 py-3 text-xs sm:text-sm font-bold text-rose-900 dark:text-rose-200 flex items-center gap-2"
        >
          <AlertTriangle className="w-4 h-4 shrink-0 text-rose-700 dark:text-rose-400" />
          <span>{errorMessage}</span>
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* Controls Column */}
        <div className="xl:col-span-6 space-y-4">
          {/* 1. Scope & Sync Selector */}
          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 space-y-3.5 shadow-xs">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Globe2 className="w-4 h-4 text-[#1E4E8C] dark:text-[#C59B27]" />
                <h3 className="font-display text-sm font-extrabold text-[#0B1F3A] dark:text-white">
                  1. نطاق تطبيق الإعدادات والمزامنة السحابية
                </h3>
              </div>
              {loadingScope && (
                <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                  جاري التحميل...
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => {
                  setStatusMessage(null);
                  setErrorMessage(null);
                  setScopeMode('global');
                }}
                className={`p-3 rounded-xl border text-right transition-colors cursor-pointer ${
                  scopeMode === 'global'
                    ? 'border-[#0B1F3A] bg-[#0B1F3A] text-white'
                    : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 text-[#0B1F3A] dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <p className="text-xs font-extrabold">إعداد عام موحد (لكل الأعوام)</p>
                <p
                  className={`text-[11px] mt-0.5 ${
                    scopeMode === 'global' ? 'text-slate-300' : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  يُطبق تلقائياً على جميع الأعوام الدراسية ما لم يُخصص عام بعينه
                </p>
              </button>

              <button
                type="button"
                onClick={() => {
                  setStatusMessage(null);
                  setErrorMessage(null);
                  setScopeMode('per_year');
                }}
                className={`p-3 rounded-xl border text-right transition-colors cursor-pointer ${
                  scopeMode === 'per_year'
                    ? 'border-[#0B1F3A] bg-[#0B1F3A] text-white'
                    : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 text-[#0B1F3A] dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <p className="text-xs font-extrabold">تخصيص حسب العام الدراسي</p>
                <p
                  className={`text-[11px] mt-0.5 ${
                    scopeMode === 'per_year'
                      ? 'text-slate-300'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  إعداد مستقل لطباعة عام دراسي محدد دون المساس ببقية الأعوام
                </p>
              </button>
            </div>

            {scopeMode === 'per_year' && (
              <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
                  <div>
                    <label
                      htmlFor="print-year-select"
                      className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1"
                    >
                      اختر العام الدراسي المستهدف
                    </label>
                    <select
                      id="print-year-select"
                      value={targetYearId ?? ''}
                      onChange={(e) => setTargetYearId(e.target.value ? Number(e.target.value) : null)}
                      className="w-full min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-bold text-[#0B1F3A] dark:text-white"
                    >
                      {academicYears.map((y) => (
                        <option key={y.id} value={y.id}>
                          {y.name} {y.isCurrent ? '(الحالي)' : ''}
                        </option>
                      ))}
                    </select>
                  </div>

                  <label className="min-h-[38px] flex items-center gap-2 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={yearOverrideEnabled}
                      onChange={(e) => setYearOverrideEnabled(e.target.checked)}
                      className="w-4 h-4 accent-[#0B1F3A]"
                    />
                    <span className="text-xs font-bold text-[#0B1F3A] dark:text-slate-100">
                      تفعيل التخصيص لهذا العام
                    </span>
                  </label>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleCopyFromGlobal}
                    className="min-h-[34px] inline-flex items-center gap-1.5 px-3 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-[11px] font-bold text-[#0B1F3A] dark:text-slate-200 cursor-pointer"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    <span>استيراد من الإعداد العام</span>
                  </button>

                  {loadedYearDoc && (
                    <button
                      type="button"
                      disabled={clearingYear}
                      onClick={() => void handleClearYearOverride()}
                      className="min-h-[34px] inline-flex items-center gap-1.5 px-3 py-1 rounded-lg border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/30 hover:bg-rose-100 text-[11px] font-bold text-rose-700 dark:text-rose-300 cursor-pointer disabled:opacity-50"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>
                        {clearingYear ? 'جاري الإلغاء...' : 'حذف التخصيص والعودة للموحد'}
                      </span>
                    </button>
                  )}
                </div>
              </div>
            )}
          </section>

          {/* 2. Font Family Selection */}
          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 space-y-4 shadow-xs">
            <div className="flex items-center gap-2">
              <Type className="w-4 h-4 text-[#1E4E8C] dark:text-[#C59B27]" />
              <h3 className="font-display text-sm font-extrabold text-[#0B1F3A] dark:text-white">
                2. نوع خط الطباعة الرسمي (خطوط عربية وخطوط الوورد)
              </h3>
            </div>

            {/* Official Arabic Web Fonts */}
            <div className="space-y-2">
              <p className="text-[11px] font-extrabold text-slate-500 dark:text-slate-400">
                أولاً: خطوط عربية رسمية مضمّنة (تعمل بنفس الدقة على كل الأجهزة)
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {arabicPresets.map((preset) => {
                  const active = draftSettings.fontPresetId === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() =>
                        setDraftSettings((prev) =>
                          sanitizePrintTypographySettings({
                            ...prev,
                            fontPresetId: preset.id,
                          })
                        )
                      }
                      className={`p-3 rounded-xl border text-right transition-colors cursor-pointer space-y-1 ${
                        active
                          ? 'border-[#0B1F3A] bg-[#0B1F3A] text-white'
                          : 'border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/50 hover:bg-slate-100 dark:hover:bg-slate-800 text-[#0B1F3A] dark:text-slate-100'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span
                          style={{ fontFamily: preset.cssStack }}
                          className="text-xs sm:text-[13px] font-extrabold"
                        >
                          {preset.label}
                        </span>
                      </div>
                      <p
                        style={{ fontFamily: preset.cssStack }}
                        className={`text-[11px] leading-snug ${
                          active ? 'text-slate-200' : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        نموذج: إعدادية المنتظر للبنين ١٢٣٤٥
                      </p>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Word-Compatible Fonts */}
            <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <p className="text-[11px] font-extrabold text-slate-500 dark:text-slate-400">
                ثانياً: خطوط الوورد الشائعة (مع خط بديل آمن تلقائياً عند عدم توفرها محلياً)
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {wordPresets.map((preset) => {
                  const active = draftSettings.fontPresetId === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() =>
                        setDraftSettings((prev) =>
                          sanitizePrintTypographySettings({
                            ...prev,
                            fontPresetId: preset.id,
                          })
                        )
                      }
                      className={`p-3 rounded-xl border text-right transition-colors cursor-pointer space-y-1 ${
                        active
                          ? 'border-[#0B1F3A] bg-[#0B1F3A] text-white'
                          : 'border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/50 hover:bg-slate-100 dark:hover:bg-slate-800 text-[#0B1F3A] dark:text-slate-100'
                      }`}
                    >
                      <span
                        style={{ fontFamily: preset.cssStack }}
                        className="block text-xs sm:text-[13px] font-extrabold"
                      >
                        {preset.label}
                      </span>
                      <p
                        className={`text-[10.5px] leading-snug ${
                          active ? 'text-slate-300' : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {preset.description}
                      </p>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Custom Uploaded / Linked Font */}
            <div className="space-y-3 pt-2 border-t border-slate-100 dark:border-slate-800">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-xs font-extrabold text-[#0B1F3A] dark:text-white">
                    ثالثاً: خط مخصص (رفع ملف WOFF2 / TTF / OTF أو رابط HTTPS)
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    الملفات حتى 500 KB تُضمّن مباشرة لضمان عمل تصدير PNG و PDF بلا انقطاع.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setDraftSettings((prev) => ({
                      ...prev,
                      fontPresetId: 'custom',
                    }))
                  }
                  className={`min-h-[32px] px-3 py-1 rounded-lg border text-xs font-bold cursor-pointer ${
                    draftSettings.fontPresetId === 'custom'
                      ? 'border-[#0B1F3A] bg-[#0B1F3A] text-[#C59B27]'
                      : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-[#0B1F3A] dark:text-slate-200'
                  }`}
                >
                  {draftSettings.fontPresetId === 'custom' ? 'مفعّل حالياً' : 'استخدام خط مخصص'}
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
                <div className="sm:col-span-5">
                  <label
                    htmlFor="custom-font-name"
                    className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1"
                  >
                    اسم الخط المخصص
                  </label>
                  <input
                    id="custom-font-name"
                    type="text"
                    value={draftSettings.customFontName}
                    onChange={(e) =>
                      setDraftSettings((prev) => ({
                        ...prev,
                        customFontName: e.target.value,
                      }))
                    }
                    placeholder="مثال: AlMuntadharOfficial"
                    className="w-full min-h-[36px] px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-bold text-[#0B1F3A] dark:text-white"
                  />
                </div>

                <div className="sm:col-span-3">
                  <label
                    htmlFor="custom-font-format"
                    className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1"
                  >
                    الصيغة
                  </label>
                  <select
                    id="custom-font-format"
                    value={draftSettings.customFontFormat}
                    onChange={(e) =>
                      setDraftSettings((prev) => ({
                        ...prev,
                        customFontFormat: e.target.value as PrintCustomFontFormat,
                      }))
                    }
                    className="w-full min-h-[36px] px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-bold text-[#0B1F3A] dark:text-white"
                  >
                    <option value="woff2">WOFF2</option>
                    <option value="ttf">TTF</option>
                    <option value="otf">OTF</option>
                  </select>
                </div>

                <div className="sm:col-span-4">
                  <input
                    ref={fontFileInputRef}
                    type="file"
                    accept=".woff2,.ttf,.otf"
                    className="hidden"
                    onChange={(e) => void handleUploadCustomFont(e)}
                  />
                  <button
                    type="button"
                    disabled={uploadingFont}
                    onClick={() => fontFileInputRef.current?.click()}
                    className="w-full min-h-[36px] inline-flex items-center justify-center gap-1.5 px-3 py-1 rounded-lg border border-[#0B1F3A] dark:border-slate-600 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 text-xs font-extrabold text-[#0B1F3A] dark:text-white cursor-pointer disabled:opacity-50"
                  >
                    <Upload className="w-3.5 h-3.5 text-[#1E4E8C] dark:text-[#C59B27]" />
                    <span>{uploadingFont ? 'جاري الرفع...' : 'رفع ملف خط'}</span>
                  </button>
                </div>
              </div>

              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="url"
                  dir="ltr"
                  aria-label="رابط ملف الخط المخصص HTTPS"
                  value={customUrlInput}
                  onChange={(e) => setCustomUrlInput(e.target.value)}
                  placeholder="https://example.com/fonts/official.woff2"
                  className="flex-1 min-h-[36px] px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-mono text-[#0B1F3A] dark:text-white"
                />
                <button
                  type="button"
                  onClick={handleApplyCustomUrl}
                  className="min-h-[36px] px-3 py-1 rounded-lg bg-[#1E4E8C] hover:bg-[#0B1F3A] text-white text-xs font-bold cursor-pointer whitespace-nowrap"
                >
                  ربط الرابط ومعاينة
                </button>
              </div>
            </div>
          </section>

          {/* 3. Independent Size & Density Controls */}
          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 space-y-4 shadow-xs">
            <div className="flex items-center gap-2">
              <Heading className="w-4 h-4 text-[#1E4E8C] dark:text-[#C59B27]" />
              <h3 className="font-display text-sm font-extrabold text-[#0B1F3A] dark:text-white">
                3. التحكم المستقل بأحجام العناوين والنصوص والأرقام
              </h3>
            </div>

            <div className="space-y-3">
              {SIZE_SLIDERS.map((spec) => {
                const value = draftSettings[spec.key];
                return (
                  <div
                    key={spec.key}
                    className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 space-y-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="text-xs font-extrabold text-[#0B1F3A] dark:text-white">
                          {spec.label}
                        </p>
                        <p className="text-[10.5px] text-slate-500 dark:text-slate-400">
                          {spec.hint}
                        </p>
                      </div>

                      <div className="inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-1.5 py-1">
                        <button
                          type="button"
                          aria-label={`تصغير ${spec.label}`}
                          disabled={value <= spec.min}
                          onClick={() => updateNumericField(spec.key, value - spec.step)}
                          className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-[#0B1F3A] dark:text-slate-200 disabled:opacity-40 cursor-pointer"
                        >
                          <Minus className="w-3.5 h-3.5" />
                        </button>
                        <span
                          dir="ltr"
                          className="min-w-[54px] text-center font-mono text-xs font-extrabold tabular-nums text-[#0B1F3A] dark:text-[#C59B27]"
                        >
                          {value} px
                        </span>
                        <button
                          type="button"
                          aria-label={`تكبير ${spec.label}`}
                          disabled={value >= spec.max}
                          onClick={() => updateNumericField(spec.key, value + spec.step)}
                          className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-[#0B1F3A] dark:text-slate-200 disabled:opacity-40 cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    <input
                      type="range"
                      aria-label={spec.label}
                      min={spec.min}
                      max={spec.max}
                      step={spec.step}
                      value={value}
                      onChange={(e) => updateNumericField(spec.key, Number(e.target.value))}
                      className="w-full accent-[#0B1F3A] cursor-pointer"
                    />
                  </div>
                );
              })}

              {/* Overall Scale */}
              <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-extrabold text-[#0B1F3A] dark:text-white">
                      المقياس العام المتناسق للورقة
                    </p>
                    <p className="text-[10.5px] text-slate-500 dark:text-slate-400">
                      مضاعف عام (85% إلى 120%) لضبط الكثافة دون المساس بأبعاد الورقة A4
                    </p>
                  </div>
                  <div className="inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-1.5 py-1">
                    <button
                      type="button"
                      aria-label="تصغير المقياس العام"
                      disabled={draftSettings.overallScale <= PRINT_TYPOGRAPHY_LIMITS.overallScale.min}
                      onClick={() =>
                        updateNumericField(
                          'overallScale',
                          draftSettings.overallScale - PRINT_TYPOGRAPHY_LIMITS.overallScale.step
                        )
                      }
                      className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-[#0B1F3A] dark:text-slate-200 disabled:opacity-40 cursor-pointer"
                    >
                      <Minus className="w-3.5 h-3.5" />
                    </button>
                    <span
                      dir="ltr"
                      className="min-w-[54px] text-center font-mono text-xs font-extrabold tabular-nums text-[#0B1F3A] dark:text-[#C59B27]"
                    >
                      {Math.round(draftSettings.overallScale * 100)}%
                    </span>
                    <button
                      type="button"
                      aria-label="تكبير المقياس العام"
                      disabled={draftSettings.overallScale >= PRINT_TYPOGRAPHY_LIMITS.overallScale.max}
                      onClick={() =>
                        updateNumericField(
                          'overallScale',
                          draftSettings.overallScale + PRINT_TYPOGRAPHY_LIMITS.overallScale.step
                        )
                      }
                      className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-[#0B1F3A] dark:text-slate-200 disabled:opacity-40 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
                <input
                  type="range"
                  aria-label="المقياس العام للورقة"
                  min={PRINT_TYPOGRAPHY_LIMITS.overallScale.min}
                  max={PRINT_TYPOGRAPHY_LIMITS.overallScale.max}
                  step={PRINT_TYPOGRAPHY_LIMITS.overallScale.step}
                  value={draftSettings.overallScale}
                  onChange={(e) => updateNumericField('overallScale', Number(e.target.value))}
                  className="w-full accent-[#0B1F3A] cursor-pointer"
                />
              </div>

              {/* Number Font Mode */}
              <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-2">
                <div className="flex items-center gap-1.5">
                  <Hash className="w-3.5 h-3.5 text-[#1E4E8C] dark:text-[#C59B27]" />
                  <p className="text-xs font-extrabold text-[#0B1F3A] dark:text-white">
                    نمط عرض الأرقام في الجداول والدرجات
                  </p>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {(
                    [
                      { id: 'inherit_print', label: 'مطابق لخط الورقة' },
                      { id: 'tabular_sans', label: 'قياسي متساوي الأعمدة' },
                      { id: 'mono_tabular', label: 'رقمي أحادي (Mono)' },
                    ] as Array<{ id: PrintNumberFontMode; label: string }>
                  ).map((mode) => {
                    const active = draftSettings.numberFontMode === mode.id;
                    return (
                      <button
                        key={mode.id}
                        type="button"
                        onClick={() =>
                          setDraftSettings((prev) => ({
                            ...prev,
                            numberFontMode: mode.id,
                          }))
                        }
                        className={`min-h-[38px] px-2.5 py-1.5 rounded-xl border text-xs font-bold cursor-pointer transition-colors ${
                          active
                            ? 'border-[#0B1F3A] bg-[#0B1F3A] text-white'
                            : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 text-[#0B1F3A] dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                        }`}
                      >
                        {mode.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Save & Reset Actions */}
            <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2.5">
              <button
                type="button"
                onClick={handleResetDefaults}
                className="min-h-[42px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-xs font-bold text-[#0B1F3A] dark:text-slate-200 cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" />
                <span>استعادة الافتراضي</span>
              </button>

              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSave()}
                className="min-h-[42px] inline-flex items-center gap-2 px-5 py-2 rounded-xl bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white text-xs sm:text-sm font-extrabold shadow-xs cursor-pointer disabled:opacity-50"
              >
                <Save className="w-4 h-4 text-[#C59B27]" />
                <span>{saving ? 'جاري الحفظ والمزامنة...' : 'حفظ وتطبيق على جميع الأجهزة'}</span>
              </button>
            </div>
          </section>
        </div>

        {/* Live Isolated A4 Preview Column */}
        <div className="xl:col-span-6 space-y-3 xl:sticky xl:top-4">
          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-3 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-[#C59B27]" />
                <h3 className="font-display text-sm font-extrabold text-[#0B1F3A] dark:text-white">
                  معاينة حية وفورية لورقة A4 المعزولة
                </h3>
              </div>

              <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 p-0.5 bg-slate-50 dark:bg-slate-800">
                <button
                  type="button"
                  onClick={() => setPreviewKind('grades')}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-bold cursor-pointer ${
                    previewKind === 'grades'
                      ? 'bg-[#0B1F3A] text-white'
                      : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  نموذج الدرجات
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewKind('attendance')}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-bold cursor-pointer ${
                    previewKind === 'attendance'
                      ? 'bg-[#0B1F3A] text-white'
                      : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  نموذج الغياب
                </button>
              </div>
            </div>

            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              أي تعديل على الخط أو حجم النصوص أو الأرقام ينعكس فوراً داخل هذه الورقة دون التأثر بتكبير المتصفح أو إعدادات مظهر المستخدم.
            </p>

            {/* Scoped CSS strictly isolated to the live preview box */}
            <style>{scopedPreviewCss}</style>

            <div className="rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-950 p-3 overflow-x-auto">
              <div
                dir="rtl"
                data-print-preview-root="true"
                className="print-settings-live-preview print-a4-root bg-white text-black border-2 border-black p-4 mx-auto min-w-[460px] shadow-sm space-y-3"
              >
                <OfficialSheetHeader
                  compact
                  republicHeader={settings.republicHeader || 'جمهورية العراق'}
                  ministryHeader={settings.ministryHeader || 'وزارة التربية'}
                  directorate={settings.directorate || 'المديرية العامة للتربية'}
                  schoolName={settings.schoolName || 'إعدادية المنتظر للبنين'}
                  emblemUrl={settings.emblemUrl || ''}
                  metaItems={[
                    <span key="t" className="print-text-sm font-extrabold text-[#0B1F3A]">
                      {previewKind === 'grades' ? 'بطاقة الدرجات الرسمية' : 'كشف الغياب التفصيلي'}
                    </span>,
                    <span key="e" className="print-text-sm font-bold text-black">
                      امتحانات نصف السنة — الدور الأول
                    </span>,
                    <span key="y" className="print-text-sm font-bold text-black">
                      العام الدراسي:{' '}
                      <span dir="ltr" className="print-number-sm tabular-nums font-extrabold">
                        {selectedYearName || settings.academicYear || '2026-2027'}
                      </span>
                    </span>,
                  ]}
                />

                <div className="text-center border-b border-black pb-2">
                  <h4 className="print-heading font-extrabold text-black">
                    {previewKind === 'grades'
                      ? 'استمارة نتائج الطالب — السادس العلمي'
                      : 'خلاصة سجل الغياب والإجازات المعتمد'}
                  </h4>
                </div>

                {/* Student Meta */}
                <div className="grid grid-cols-3 gap-2 border border-black p-2 bg-slate-50">
                  <div>
                    <span className="print-text-xs text-neutral-600 block">اسم الطالب</span>
                    <span className="print-text font-extrabold text-black">
                      علي محمد حسن الكاظمي
                    </span>
                  </div>
                  <div>
                    <span className="print-text-xs text-neutral-600 block">الصف والشعبة</span>
                    <span className="print-text font-bold text-black">السادس العلمي — أ</span>
                  </div>
                  <div>
                    <span className="print-text-xs text-neutral-600 block">الرقم الإحصائي / الهوية</span>
                    <span dir="ltr" className="print-number font-extrabold tabular-nums text-black">
                      2026041852
                    </span>
                  </div>
                </div>

                {previewKind === 'grades' ? (
                  <table className="w-full border-collapse text-center">
                    <thead>
                      <tr className="bg-[#0B1F3A] text-white">
                        <th className="print-text-sm border border-black p-1.5 text-right">المادة الدراسية</th>
                        <th className="print-text-sm border border-black p-1.5 w-20">الفصل الأول</th>
                        <th className="print-text-sm border border-black p-1.5 w-20">نصف السنة</th>
                        <th className="print-text-sm border border-black p-1.5 w-24">الدرجة النهائية</th>
                      </tr>
                    </thead>
                    <tbody>
                      {[
                        { name: 'التربية الإسلامية والقرآن الكريم', t1: 96, mid: 94, fin: 95 },
                        { name: 'اللغة العربية', t1: 88, mid: 84, fin: 86 },
                        { name: 'الرياضيات', t1: 79, mid: 47, fin: 63 },
                        { name: 'الفيزياء', t1: 92, mid: 90, fin: 91 },
                      ].map((row) => (
                        <tr key={row.name} className="odd:bg-white even:bg-slate-50">
                          <td className="print-text border border-black p-1.5 text-right font-bold text-black">
                            {row.name}
                          </td>
                          <td className="print-number border border-black p-1.5 font-extrabold tabular-nums text-black">
                            {row.t1}
                          </td>
                          <td
                            className={`print-number border border-black p-1.5 font-extrabold tabular-nums ${
                              row.mid < 50 ? 'text-[#DC2626]' : 'text-black'
                            }`}
                          >
                            {row.mid}
                          </td>
                          <td className="print-number-lg border border-black p-1.5 font-extrabold tabular-nums text-black">
                            {row.fin}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : (
                  <div className="space-y-2.5">
                    <div className="grid grid-cols-4 gap-1.5">
                      {[
                        { label: 'الغياب المحتسب', val: '4' },
                        { label: 'أيام كاملة', val: '3' },
                        { label: 'دروس الغياب', val: '6' },
                        { label: 'الإجازات', val: '2' },
                      ].map((item) => (
                        <div
                          key={item.label}
                          className="border border-black px-2 py-1.5 flex items-center justify-between gap-1 bg-white"
                        >
                          <span className="print-text-xs font-bold text-black">{item.label}</span>
                          <span className="print-number-lg font-extrabold tabular-nums text-black">
                            {item.val}
                          </span>
                        </div>
                      ))}
                    </div>

                    <table className="w-full border-collapse text-center">
                      <thead>
                        <tr className="bg-[#0B1F3A] text-white">
                          <th className="print-text-sm border border-black p-1.5">ت</th>
                          <th className="print-text-sm border border-black p-1.5">التاريخ</th>
                          <th className="print-text-sm border border-black p-1.5">الحالة</th>
                          <th className="print-text-sm border border-black p-1.5">المجموع المحتسب</th>
                        </tr>
                      </thead>
                      <tbody>
                        <tr>
                          <td className="print-number-sm border border-black p-1.5 tabular-nums">1</td>
                          <td dir="ltr" className="print-number border border-black p-1.5 tabular-nums">
                            2026-10-14
                          </td>
                          <td className="print-text border border-black p-1.5 font-bold">غياب يوم كامل</td>
                          <td className="print-number border border-black p-1.5 font-extrabold tabular-nums">
                            1.0
                          </td>
                        </tr>
                        <tr>
                          <td className="print-number-sm border border-black p-1.5 tabular-nums">2</td>
                          <td dir="ltr" className="print-number border border-black p-1.5 tabular-nums">
                            2026-11-02
                          </td>
                          <td className="print-text border border-black p-1.5 font-bold">درسان</td>
                          <td className="print-number border border-black p-1.5 font-extrabold tabular-nums">
                            0.5
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                )}

                <div className="pt-2 border-t border-black flex items-end justify-between gap-4">
                  <div className="print-footer text-neutral-700 font-semibold space-y-0.5">
                    <p className="print-footer">
                      {settings.footerText || 'وثيقة مدرسية رسمية صادرة عن إدارة المدرسة'}
                    </p>
                    <p className="print-footer tabular-nums">
                      تاريخ المعاينة:{' '}
                      <span className="print-number-sm">
                        {new Date().toLocaleDateString('ar-IQ')}
                      </span>
                    </p>
                  </div>
                  <PrincipalSignature compact />
                </div>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 px-3 py-2 flex items-center gap-2 text-[11px] font-semibold text-slate-600 dark:text-slate-300">
              <FileText className="w-4 h-4 text-[#1E4E8C] dark:text-[#C59B27] shrink-0" />
              <span>
                ينطبق هذا التنسيق أيضاً عند الطباعة المباشرة (Ctrl+P) وعند التصدير بصيغ PDF و PNG و Word.
              </span>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
