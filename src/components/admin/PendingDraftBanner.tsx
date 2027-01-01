import { AlertTriangle, Loader2, RotateCcw, Send, Save } from 'lucide-react';
import { formatPendingEditsBannerText } from '../../lib/silentLocalDrafts.ts';

interface PendingDraftBannerProps {
  pendingCount: number;
  restoredFromStorage?: boolean;
  canPublish?: boolean;
  busy?: boolean;
  onSaveAndPublishNow: () => void;
  onDiscardDraft: () => void;
  primaryLabel?: string;
  secondaryLabel?: string;
  subtitle?: string;
}

export function PendingDraftBanner({
  pendingCount,
  restoredFromStorage = false,
  canPublish = true,
  busy = false,
  onSaveAndPublishNow,
  onDiscardDraft,
  primaryLabel,
  secondaryLabel = 'تجاهل المسودة',
  subtitle,
}: PendingDraftBannerProps) {
  if (pendingCount <= 0) return null;

  const title = formatPendingEditsBannerText(pendingCount);
  const resolvedPrimaryLabel = primaryLabel ?? (canPublish ? 'حفظ ونشر الآن' : 'حفظ الآن');
  const resolvedSubtitle =
    subtitle ??
    (restoredFromStorage
      ? 'تمت استعادة مسودتك المحفوظة محلياً بأمان — لم يتم إرسالها إلى السحابة بعد.'
      : 'التعديلات محفوظة في المسودة المحلية فقط دون استهلاك حصة Firestore لحين الضغط على الحفظ.');

  return (
    <div
      role="status"
      aria-live="polite"
      dir="rtl"
      data-testid="pending-draft-banner"
      className="no-print rounded-xl border-2 border-amber-400 dark:border-amber-600/80 bg-amber-50/95 dark:bg-amber-950/35 px-3 py-2.5 sm:px-4 sm:py-3 flex flex-wrap items-center justify-between gap-2.5 shadow-xs"
    >
      <div className="flex items-start gap-2.5 min-w-0 flex-1">
        <div className="w-8 h-8 rounded-lg bg-amber-100 dark:bg-amber-900/60 border border-amber-300 dark:border-amber-700 text-amber-800 dark:text-amber-300 flex items-center justify-center shrink-0 mt-0.5">
          <AlertTriangle className="w-4 h-4" />
        </div>
        <div className="min-w-0 space-y-0.5">
          <p className="text-xs sm:text-sm font-extrabold text-[#0B1F3A] dark:text-amber-100 m-0 leading-snug">
            {title}
          </p>
          <p className="text-[11px] font-medium text-amber-900/90 dark:text-amber-200/90 m-0 leading-relaxed">
            {resolvedSubtitle}
          </p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 shrink-0 w-full sm:w-auto justify-end">
        <button
          type="button"
          disabled={busy}
          onClick={onDiscardDraft}
          className="min-h-[36px] inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-bold cursor-pointer disabled:opacity-50"
        >
          <RotateCcw className="w-3.5 h-3.5 shrink-0" />
          <span>{secondaryLabel}</span>
        </button>

        <button
          type="button"
          disabled={busy}
          onClick={onSaveAndPublishNow}
          className="min-h-[36px] inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-extrabold cursor-pointer disabled:opacity-50 shadow-xs"
        >
          {busy ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
          ) : canPublish ? (
            <Send className="w-3.5 h-3.5 shrink-0" />
          ) : (
            <Save className="w-3.5 h-3.5 shrink-0" />
          )}
          <span>{busy ? 'جاري التنفيذ...' : resolvedPrimaryLabel}</span>
        </button>
      </div>
    </div>
  );
}
