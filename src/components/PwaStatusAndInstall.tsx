import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  PlusSquare,
  Share,
  Smartphone,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { subscribeOfflineQueue, subscribeSyncPhase, type SyncPhase } from '../lib/offlineSync.ts';
import { formatOfflineSyncStatusMessage } from '../lib/offlineRules.ts';
import { hasAnyCachedPortalData } from '../lib/offlineCache.ts';
import { useOnlineStatus, usePWAInstall } from '../lib/pwa.ts';

export function OfflineStatusPill({ firstOfflineEmpty }: { firstOfflineEmpty?: boolean }) {
  const { isOnline, justReconnected } = useOnlineStatus();
  const [pendingCount, setPendingCount] = useState(0);
  const [syncPhase, setSyncPhase] = useState<SyncPhase>('idle');

  useEffect(() => {
    const unsubQ = subscribeOfflineQueue((count) => {
      setPendingCount(count);
    });
    const unsubPhase = subscribeSyncPhase((phase) => {
      setSyncPhase(phase);
    });
    return () => {
      unsubQ();
      unsubPhase();
    };
  }, []);

  const isEmptyOffline = !isOnline && (firstOfflineEmpty ?? !hasAnyCachedPortalData());
  const message = formatOfflineSyncStatusMessage({
    isOnline,
    pendingCount,
    syncPhase,
    firstOfflineEmpty: isEmptyOffline,
    justReconnected,
  });

  if (!message) return null;

  const isSynced = isOnline && pendingCount === 0 && (syncPhase === 'synced' || justReconnected);
  const isError = isOnline && syncPhase === 'error' && pendingCount === 0;

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="offline-status-pill"
      className={`no-print fixed bottom-16 lg:bottom-16 left-4 z-50 flex items-center gap-2.5 px-4 py-2.5 rounded-full shadow-lg border text-xs font-bold transition-all max-w-[calc(100vw-2rem)] ${
        !isOnline
          ? 'bg-[#0B1F3A] text-amber-200 border-[#C59B27]/70'
          : isError
            ? 'bg-rose-950 text-rose-100 border-rose-500/60'
            : pendingCount > 0 || syncPhase === 'syncing'
              ? 'bg-[#132F56] text-amber-100 border-[#C59B27]/60'
              : isSynced
                ? 'bg-emerald-900 text-emerald-50 border-emerald-500/60'
                : 'bg-[#0B1F3A] text-white border-[#C59B27]/50'
      }`}
    >
      {!isOnline ? (
        <WifiOff className="w-4 h-4 text-[#C59B27] shrink-0" />
      ) : isSynced ? (
        <CheckCircle2 className="w-4 h-4 text-emerald-300 shrink-0" />
      ) : (
        <Wifi className={`w-4 h-4 text-[#C59B27] shrink-0 ${syncPhase === 'syncing' || pendingCount > 0 ? 'animate-pulse' : ''}`} />
      )}
      <span className="truncate">{message}</span>
    </div>
  );
}

interface PWAInstallTriggerProps {
  variant?: 'card' | 'button';
}

export function PWAInstallTrigger({ variant = 'button' }: PWAInstallTriggerProps) {
  const { isInstalled, isIOS, isInstallable, install } = usePWAInstall();
  const [showIosGuide, setShowIosGuide] = useState(false);

  if (isInstalled) {
    return variant === 'card' ? (
      <div className="flex items-center gap-2.5 p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs font-bold">
        <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
        <span>التطبيق مثبت ويعمل بوضع التطبيق المستقل على جهازك</span>
      </div>
    ) : null;
  }

  const handleClick = async () => {
    if (isInstallable) {
      await install();
    } else {
      setShowIosGuide(true);
    }
  };

  return (
    <>
      {variant === 'card' ? (
        <div className="bg-gradient-to-l from-[#0B1F3A] to-[#132F56] text-white rounded-2xl p-4 sm:p-5 border border-[#C59B27]/50 shadow-sm flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="w-11 h-11 rounded-xl bg-[#C59B27]/20 border border-[#C59B27]/50 flex items-center justify-center shrink-0">
              <Smartphone className="w-5 h-5 text-[#C59B27]" />
            </div>
            <div className="space-y-1">
              <p className="font-display text-sm font-extrabold text-white">
                تثبيت البوابة كتطبيق على الشاشة الرئيسية
              </p>
              <p className="text-xs text-slate-300 leading-relaxed">
                أضف بوابة إعدادية المنتظر كتطبيق مستقل على أندرويد أو آيفون أو الحاسوب للعمل السريع حتى بدون إنترنت.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void handleClick()}
            className="min-h-[44px] inline-flex items-center gap-2 px-4 py-2 bg-[#C59B27] hover:bg-[#D4AD3B] text-[#0B1F3A] text-xs font-extrabold rounded-xl cursor-pointer transition-colors shrink-0"
          >
            <PlusSquare className="w-4 h-4" />
            <span>{isIOS ? 'طريقة التثبيت على iOS' : 'تثبيت على الشاشة الرئيسية'}</span>
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => void handleClick()}
          className="min-h-[40px] inline-flex items-center gap-2 px-3.5 py-2 bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white text-xs font-bold rounded-lg border border-[#C59B27]/50 cursor-pointer transition-colors"
        >
          <PlusSquare className="w-4 h-4 text-[#C59B27]" />
          <span>تثبيت على الشاشة الرئيسية</span>
        </button>
      )}

      {showIosGuide && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="إرشادات تثبيت التطبيق على الهاتف والحاسوب"
          className="fixed top-0 inset-x-0 bottom-0 pb-[env(safe-area-inset-bottom,0px)] z-50 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="bg-white rounded-2xl border border-slate-200 max-w-md w-full p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-[#0B1F3A] text-[#C59B27] flex items-center justify-center">
                  <Smartphone className="w-5 h-5" />
                </div>
                <h3 className="font-display text-base font-extrabold text-[#0B1F3A]">
                  تثبيت التطبيق على الشاشة الرئيسية
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowIosGuide(false)}
                aria-label="إغلاق النافذة"
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3 text-xs sm:text-sm text-slate-700 leading-relaxed">
              {isIOS ? (
                <div className="space-y-2.5 bg-slate-50 border border-slate-200 rounded-xl p-4">
                  <p className="font-bold text-[#0B1F3A]">لأجهزة الآيفون والآيباد (متصفح Safari):</p>
                  <ol className="list-decimal list-inside space-y-2">
                    <li>
                      اضغط على زر المشاركة{' '}
                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 bg-white border border-slate-300 rounded font-bold text-[#1E4E8C]">
                        <Share className="w-3.5 h-3.5" /> مشاركة
                      </span>{' '}
                      في أسفل متصفح Safari.
                    </li>
                    <li>
                      مرر للأسفل واختر <strong>«إضافة إلى الصفحة الرئيسية» (Add to Home Screen)</strong>.
                    </li>
                    <li>
                      اضغط <strong>«إضافة»</strong> ليظهر التطبيق بأيقونته الرسمية على شاشة هاتفك.
                    </li>
                  </ol>
                </div>
              ) : (
                <div className="space-y-2.5 bg-slate-50 border border-slate-200 rounded-xl p-4">
                  <p className="font-bold text-[#0B1F3A]">لأجهزة أندرويد والكمبيوتر (Chrome / Edge):</p>
                  <ol className="list-decimal list-inside space-y-2">
                    <li>افتح قائمة المتصفح (⋮) في أعلى الشاشة.</li>
                    <li>
                      اختر <strong>«إضافة إلى الشاشة الرئيسية»</strong> أو <strong>«تثبيت التطبيق» (Install App)</strong>.
                    </li>
                    <li>أكّد التثبيت للوصول المباشر وتصفح البيانات حتى عند انقطاع الإنترنت.</li>
                  </ol>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => setShowIosGuide(false)}
              className="w-full min-h-[44px] bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white text-sm font-bold rounded-xl cursor-pointer"
            >
              فهمت، إغلاق
            </button>
          </div>
        </div>
      )}
    </>
  );
}
