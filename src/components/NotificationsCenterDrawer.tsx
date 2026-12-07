import { useMemo, useState } from 'react';
import { Bell, BellRing, Check, CheckCheck, X } from 'lucide-react';
import {
  APP_NOTIFICATION_CATEGORY_LABELS,
  countUnreadNotifications,
  resolveNotificationNavigationTarget,
} from '../lib/notificationRules.ts';
import {
  markAllNotificationsRead,
  markNotificationRead,
  registerPushNotificationsForUser,
} from '../lib/notificationsService.ts';
import type { AppNotification, AppNotificationNavigationTarget } from '../types/school.ts';

interface NotificationsCenterDrawerProps {
  open: boolean;
  onClose: () => void;
  notifications: AppNotification[];
  viewerScope: string;
  viewerRole: 'student' | 'teacher' | 'admin';
  recipientKey: string;
  targetKeys: string[];
  onNavigateTarget: (target: {
    tab: AppNotificationNavigationTarget;
    examId?: number;
  }) => void;
}

export function NotificationsCenterDrawer({
  open,
  onClose,
  notifications,
  viewerScope,
  viewerRole,
  recipientKey,
  targetKeys,
  onNavigateTarget,
}: NotificationsCenterDrawerProps) {
  const [filter, setFilter] = useState<'all' | 'unread'>('all');
  const [pushStatus, setPushStatus] = useState<string | null>(null);
  const [activatingPush, setActivatingPush] = useState(false);

  const unreadCount = useMemo(() => countUnreadNotifications(notifications), [notifications]);

  const filtered = useMemo(() => {
    if (filter === 'unread') return notifications.filter((n) => !n.isRead);
    return notifications;
  }, [filter, notifications]);

  if (!open) return null;

  const handleEnableBrowserAlerts = async () => {
    setActivatingPush(true);
    setPushStatus(null);
    const res = await registerPushNotificationsForUser({
      recipientKey,
      role: viewerRole,
      targetKeys,
    });
    setPushStatus(res.statusText);
    setActivatingPush(false);
  };

  const handleOpenNotification = (notif: AppNotification) => {
    const rKey = String(notif.recipientKey || '');
    const isShared =
      rKey === 'all' ||
      rKey.startsWith('class:') ||
      rKey.startsWith('section:');
    void markNotificationRead(notif.id, viewerScope, isShared);
    const dest = resolveNotificationNavigationTarget(notif, viewerRole);
    onNavigateTarget(dest);
    onClose();
  };

  return (
    <div
      className="fixed top-0 inset-x-0 bottom-[calc(4rem+env(safe-area-inset-bottom,0px))] z-50 bg-slate-900/45 flex justify-end"
      role="dialog"
      aria-modal="true"
      aria-label="مركز الإشعارات والتنبيهات"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md bg-white h-full border-r border-slate-200 flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="bg-[#0B1F3A] text-white px-4 py-3.5 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-lg bg-[#16345C] flex items-center justify-center">
              <Bell className="w-4 h-4 text-[#C59B27]" />
            </div>
            <div>
              <h3 className="font-display text-sm font-bold">مركز الإشعارات</h3>
              <p className="text-[11px] text-slate-300 tabular-nums">
                {unreadCount > 0 ? `${unreadCount} إشعار غير مقروء` : 'جميع الإشعارات مقروءة'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق مركز الإشعارات"
            className="w-9 h-9 rounded-lg hover:bg-white/10 flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Actions Bar */}
        <div className="p-3 border-b border-slate-200 bg-slate-50 space-y-2 shrink-0">
          <div className="flex items-center justify-between gap-2">
            <div className="inline-flex items-center gap-1">
              <button
                type="button"
                onClick={() => setFilter('all')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer tabular-nums ${
                  filter === 'all'
                    ? 'bg-[#0B1F3A] text-white'
                    : 'bg-white text-slate-600 border border-slate-200'
                }`}
              >
                الكل ({notifications.length})
              </button>
              <button
                type="button"
                onClick={() => setFilter('unread')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer tabular-nums ${
                  filter === 'unread'
                    ? 'bg-[#0B1F3A] text-white'
                    : 'bg-white text-slate-600 border border-slate-200'
                }`}
              >
                غير مقروء ({unreadCount})
              </button>
            </div>

            {unreadCount > 0 && (
              <button
                type="button"
                onClick={() => void markAllNotificationsRead(notifications, viewerScope)}
                className="inline-flex items-center gap-1 text-[11px] font-bold text-[#1E4E8C] hover:text-[#0B1F3A] cursor-pointer"
              >
                <CheckCheck className="w-3.5 h-3.5" />
                <span>تحديد الكل كمقروء</span>
              </button>
            )}
          </div>

          <div className="flex items-center justify-between gap-2 pt-1">
            <button
              type="button"
              disabled={activatingPush}
              onClick={() => void handleEnableBrowserAlerts()}
              className="w-full min-h-[36px] inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-[11px] font-bold text-[#0B1F3A] cursor-pointer disabled:opacity-50"
            >
              <BellRing className="w-3.5 h-3.5 text-[#C59B27]" />
              <span>{activatingPush ? 'جاري التفعيل...' : 'تفعيل تنبيهات الجهاز الفورية'}</span>
            </button>
          </div>

          {pushStatus && (
            <p className="text-[11px] text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-2.5 py-1.5 font-semibold">
              {pushStatus}
            </p>
          )}
        </div>

        {/* Notifications List */}
        <div className="flex-1 overflow-y-auto p-3 space-y-2.5">
          {filtered.length === 0 ? (
            <div className="py-12 text-center text-xs text-slate-500 bg-slate-50 border border-dashed border-slate-200 rounded-xl">
              {filter === 'unread'
                ? 'لا توجد إشعارات غير مقروءة حالياً.'
                : 'لا توجد إشعارات مسجلة في حسابك حتى الآن.'}
            </div>
          ) : (
            filtered.map((n) => (
              <button
                key={n.id}
                type="button"
                onClick={() => handleOpenNotification(n)}
                className={`w-full text-right p-3.5 rounded-xl border transition-colors cursor-pointer space-y-1.5 ${
                  n.isRead
                    ? 'bg-white border-slate-200 hover:bg-slate-50'
                    : 'bg-[#FFFDF5] border-[#E7D49A] hover:bg-[#FFF9E6]'
                }`}
              >
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="font-bold text-[#1E4E8C] flex items-center gap-1.5">
                    {!n.isRead && (
                      <span className="px-1.5 py-0.5 rounded bg-[#C59B27]/20 text-[#0B1F3A] text-[10px] font-extrabold">
                        جديد
                      </span>
                    )}
                    {APP_NOTIFICATION_CATEGORY_LABELS[n.category] || 'إشعار'}
                  </span>
                  <span className="text-slate-400 tabular-nums">
                    {n.createdAt
                      ? new Date(n.createdAt).toLocaleString('ar-IQ', {
                          month: 'short',
                          day: 'numeric',
                          hour: '2-digit',
                          minute: '2-digit',
                        })
                      : ''}
                  </span>
                </div>
                <p className="text-xs font-bold text-[#0B1F3A]">{n.title}</p>
                <p className="text-xs text-slate-600 leading-relaxed">{n.body}</p>
                <div className="flex items-center justify-between pt-1 text-[10px] text-slate-400">
                  <span>{n.createdBy}</span>
                  {n.isRead && (
                    <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold">
                      <Check className="w-3 h-3" />
                      مقروء
                    </span>
                  )}
                </div>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
