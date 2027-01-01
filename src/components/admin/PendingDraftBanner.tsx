import { AlertTriangle } from 'lucide-react';
import {
  formatPendingEditsBannerText,
  resolvePendingDraftGuidance,
  type PendingDraftDomain,
} from '../../lib/silentLocalDrafts.ts';

interface PendingDraftBannerProps {
  pendingCount: number;
  restoredFromStorage?: boolean;
  canPublish?: boolean;
  domain?: PendingDraftDomain;
  subtitle?: string;
  /** Deprecated optional props retained for caller compatibility; banner renders zero buttons. */
  busy?: boolean;
  onSaveAndPublishNow?: () => void;
  onDiscardDraft?: () => void;
  primaryLabel?: string;
  secondaryLabel?: string;
}

export function PendingDraftBanner({
  pendingCount,
  restoredFromStorage = false,
  canPublish = true,
  domain = 'grades',
  subtitle,
}: PendingDraftBannerProps) {
  if (pendingCount <= 0) return null;

  const title = formatPendingEditsBannerText(pendingCount);
  const resolvedSubtitle =
    subtitle ??
    resolvePendingDraftGuidance({
      domain,
      canPublish,
      restoredFromStorage,
    });

  return (
    <div
      role="status"
      aria-live="polite"
      dir="rtl"
      data-testid="pending-draft-banner"
      className="no-print rounded-xl border-2 border-amber-400 dark:border-amber-600/80 bg-amber-50/95 dark:bg-amber-950/35 px-3 py-2.5 sm:px-4 sm:py-3 flex items-start gap-2.5 shadow-xs"
    >
      <div className="w-8 h-8 rounded-lg bg-amber-100 dark:bg-amber-900/60 border border-amber-300 dark:border-amber-700 text-amber-800 dark:text-amber-300 flex items-center justify-center shrink-0 mt-0.5">
        <AlertTriangle className="w-4 h-4" />
      </div>
      <div className="min-w-0 flex-1 space-y-0.5">
        <p className="text-xs sm:text-sm font-extrabold text-[#0B1F3A] dark:text-amber-100 m-0 leading-snug">
          {title}
        </p>
        <p className="text-[11px] sm:text-xs font-medium text-amber-900/90 dark:text-amber-200/90 m-0 leading-relaxed">
          {resolvedSubtitle}
        </p>
      </div>
    </div>
  );
}
