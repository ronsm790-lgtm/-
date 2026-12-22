import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';

export type ToastTone = 'success' | 'info' | 'warning' | 'error';

export interface ToastItem {
  id: number;
  tone: ToastTone;
  title?: string;
  message: string;
  durationMs: number;
}

interface ToastContextValue {
  showToast: (params: {
    tone: ToastTone;
    message: string;
    title?: string;
    durationMs?: number;
  }) => void;
  success: (message: string, title?: string) => void;
  info: (message: string, title?: string) => void;
  warning: (message: string, title?: string) => void;
  error: (message: string, title?: string) => void;
  dismissToast: (id: number) => void;
}

const noop = () => {};
const ToastContext = createContext<ToastContextValue>({
  showToast: noop,
  success: noop,
  info: noop,
  warning: noop,
  error: noop,
  dismissToast: noop,
});

/**
 * Translates technical Firestore / network errors into calm, clear Arabic user messages
 * without crashing or exposing internal permission stack traces.
 */
export function formatFriendlyPortalError(raw: unknown, fallback = 'تعذر إتمام العملية، يرجى المحاولة مجدداً.'): string {
  const message =
    typeof raw === 'string'
      ? raw
      : raw instanceof Error
        ? raw.message
        : raw && typeof raw === 'object' && 'message' in raw
          ? String((raw as { message?: unknown }).message || '')
          : '';
  const lower = message.toLowerCase();

  if (
    lower.includes('missing or insufficient permissions') ||
    lower.includes('permission-denied') ||
    lower.includes('permission denied')
  ) {
    return 'لا تتوفر صلاحية كافية للوصول إلى هذا السجل أو تعديله في الوقت الحالي. يرجى التأكد من حساب الدخول أو مراجعة مدير المدرسة.';
  }
  if (lower.includes('network') || lower.includes('failed to fetch') || lower.includes('offline')) {
    return 'الاتصال بالشبكة غير متوفر حالياً. تم الحفاظ على الواجهة ويمكنك المحاولة فور عودة الإنترنت.';
  }
  if (lower.includes('unavailable') || lower.includes('deadline-exceeded')) {
    return 'الخادم مشغول مؤقتاً، يرجى إعادة المحاولة بعد لحظات.';
  }
  if (lower.includes('unauthenticated')) {
    return 'انتهت جلسة الدخول، يرجى إعادة تسجيل الدخول للمتابعة.';
  }
  return message.trim() || fallback;
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const nextIdRef = useRef(1);
  const timersRef = useRef<Map<number, number>>(new Map());

  const dismissToast = useCallback((id: number) => {
    const timer = timersRef.current.get(id);
    if (timer) {
      window.clearTimeout(timer);
      timersRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const showToast = useCallback(
    (params: { tone: ToastTone; message: string; title?: string; durationMs?: number }) => {
      const id = nextIdRef.current++;
      const durationMs = params.durationMs ?? (params.tone === 'error' ? 5200 : 3400);
      const safeMessage =
        params.tone === 'error'
          ? formatFriendlyPortalError(params.message)
          : params.message;

      setToasts((prev) => {
        // Deduplicate rapid identical messages
        const withoutDup = prev.filter(
          (item) => !(item.message === safeMessage && item.tone === params.tone)
        );
        return [...withoutDup.slice(-3), { id, tone: params.tone, title: params.title, message: safeMessage, durationMs }];
      });

      const timer = window.setTimeout(() => {
        dismissToast(id);
      }, durationMs);
      timersRef.current.set(id, timer);
    },
    [dismissToast]
  );

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      timers.forEach((timer) => window.clearTimeout(timer));
      timers.clear();
    };
  }, []);

  // Global listener so decoupled helpers can emit sleek toasts
  useEffect(() => {
    const onGlobalToast = (ev: Event) => {
      const detail = (ev as CustomEvent<{ tone?: ToastTone; message?: string; title?: string }>).detail;
      if (!detail?.message) return;
      showToast({
        tone: detail.tone || 'info',
        message: detail.message,
        title: detail.title,
      });
    };
    window.addEventListener('almuntadhar_toast', onGlobalToast);
    return () => window.removeEventListener('almuntadhar_toast', onGlobalToast);
  }, [showToast]);

  const value = useMemo<ToastContextValue>(
    () => ({
      showToast,
      success: (message, title) => showToast({ tone: 'success', message, title }),
      info: (message, title) => showToast({ tone: 'info', message, title }),
      warning: (message, title) => showToast({ tone: 'warning', message, title }),
      error: (message, title) => showToast({ tone: 'error', message, title }),
      dismissToast,
    }),
    [showToast, dismissToast]
  );

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div
        aria-live="polite"
        aria-label="الإشعارات السريعة"
        className="no-print fixed top-3 inset-x-3 sm:inset-x-auto sm:left-4 z-[90] flex flex-col gap-2 pointer-events-none sm:w-[380px] max-w-[calc(100vw-24px)]"
      >
        {toasts.map((toast) => {
          const styles: Record<ToastTone, { box: string; icon: string; Icon: typeof Info }> = {
            success: {
              box: 'bg-white dark:bg-slate-900 border-emerald-200 dark:border-emerald-800/80 text-slate-900 dark:text-slate-100',
              icon: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300',
              Icon: CheckCircle2,
            },
            info: {
              box: 'bg-white dark:bg-slate-900 border-sky-200 dark:border-sky-800/80 text-slate-900 dark:text-slate-100',
              icon: 'bg-sky-50 text-[#1E4E8C] dark:bg-sky-950/60 dark:text-sky-300',
              Icon: Info,
            },
            warning: {
              box: 'bg-white dark:bg-slate-900 border-amber-200 dark:border-amber-800/80 text-slate-900 dark:text-slate-100',
              icon: 'bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300',
              Icon: AlertTriangle,
            },
            error: {
              box: 'bg-white dark:bg-slate-900 border-rose-200 dark:border-rose-800/80 text-slate-900 dark:text-slate-100',
              icon: 'bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300',
              Icon: XCircle,
            },
          };
          const s = styles[toast.tone];
          const Icon = s.Icon;
          return (
            <div
              key={toast.id}
              role={toast.tone === 'error' ? 'alert' : 'status'}
              data-testid={`portal-toast-${toast.tone}`}
              className={`toast-enter pointer-events-auto flex items-start gap-2.5 p-3 rounded-[14px] border shadow-[0_10px_28px_-10px_rgba(11,31,58,0.18)] ${s.box}`}
            >
              <span className={`w-8 h-8 rounded-[10px] flex items-center justify-center shrink-0 ${s.icon}`}>
                <Icon className="w-[18px] h-[18px]" />
              </span>
              <div className="flex-1 min-w-0 pt-0.5 text-right">
                {toast.title && (
                  <p className="font-display text-xs font-extrabold leading-snug mb-0.5">
                    {toast.title}
                  </p>
                )}
                <p className="text-xs font-semibold leading-relaxed text-slate-700 dark:text-slate-300 break-words">
                  {toast.message}
                </p>
              </div>
              <button
                type="button"
                aria-label="إغلاق الإشعار"
                onClick={() => dismissToast(toast.id)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  return useContext(ToastContext);
}

export function emitGlobalToast(params: { tone: ToastTone; message: string; title?: string }) {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent('almuntadhar_toast', { detail: params }));
}
