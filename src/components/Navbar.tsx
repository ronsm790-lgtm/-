import { useEffect, useState } from 'react';
import { LogOut, Menu, RefreshCw, ShieldCheck, SlidersHorizontal, User, WifiOff } from 'lucide-react';
import { useAppearance } from '../lib/appearanceContext.tsx';
import { subscribeOfflineQueue } from '../lib/offlineSync.ts';
import { useOnlineStatus } from '../lib/pwa.ts';
import type { AdminUser, SchoolSettings, StudentPersistentSession } from '../types/school.ts';

interface NavbarProps {
  settings: SchoolSettings;
  admin: AdminUser | null;
  studentSession?: StudentPersistentSession | null;
  currentView: 'public' | 'login' | 'admin';
  onNavigate: (view: 'public' | 'login' | 'admin', sectionId?: string) => void;
  onStudentLogout?: () => void;
}

export function Navbar({
  settings,
  admin,
  studentSession,
  currentView,
  onNavigate,
  onStudentLogout,
}: NavbarProps) {
  const { openDrawer, notificationsHandler } = useAppearance();
  const { isOnline } = useOnlineStatus();
  const [pendingSyncCount, setPendingSyncCount] = useState(0);

  useEffect(() => {
    return subscribeOfflineQueue((count) => {
      setPendingSyncCount(count);
    });
  }, []);

  const handleLink = (view: 'public' | 'login' | 'admin', sectionId?: string) => {
    onNavigate(view, sectionId);
  };

  const isStudentMode = Boolean(studentSession) && currentView === 'public';

  return (
    <header className="no-print sticky top-0 z-40 bg-white/95 dark:bg-slate-900/95 backdrop-blur-sm border-b border-slate-200 dark:border-slate-800 transition-colors">
      <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-2 sm:gap-6">
        {/* Zone 1: Universal Appearance Sidebar Button (For ALL Roles) + School Crest */}
        <div className="flex items-center gap-2 sm:gap-3 min-w-0">
          <button
            type="button"
            onClick={openDrawer}
            data-testid="universal-appearance-sidebar-btn"
            aria-label="القائمة الجانبية والأدوات"
            title="القائمة الجانبية (الإشعارات، العام الدراسي، الخلفية، والمظهر)"
            className="relative min-h-[42px] min-w-[42px] inline-flex items-center justify-center gap-1.5 px-2.5 rounded-xl bg-[#0B1F3A] hover:bg-[#1E4E8C] text-[#C59B27] border border-[#C59B27]/40 shadow-xs transition-all cursor-pointer shrink-0"
          >
            <Menu className="w-5 h-5" />
            <SlidersHorizontal className="w-4 h-4 hidden sm:block text-white/90" />
            {notificationsHandler && notificationsHandler.unreadCount > 0 && (
              <span className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-600 text-white text-[10px] font-extrabold flex items-center justify-center shadow-xs tabular-nums">
                {notificationsHandler.unreadCount}
              </span>
            )}
          </button>

          <a
            href="#top"
            onClick={(e) => {
              e.preventDefault();
              handleLink('public', 'top');
            }}
            className="flex items-center gap-2 sm:gap-3 min-w-0 group focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E4E8C] rounded-md"
          >
            <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-full overflow-hidden shrink-0 flex items-center justify-center border border-[#C59B27]/40">
              <img
                src={settings.emblemUrl}
                alt={`شعار ${settings.schoolName}`}
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover scale-[1.06]"
              />
            </div>
            <span className="font-display font-bold text-sm sm:text-lg text-[#0B1F3A] dark:text-white truncate group-hover:text-[#1E4E8C] dark:group-hover:text-[#E6BC4C] transition-colors">
              {settings.schoolName}
            </span>
          </a>
        </div>

        {/* Zone 2: Student Info Chip when signed in */}
        {isStudentMode && (
          <div className="hidden md:flex items-center gap-2 px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-bold text-[#0B1F3A] dark:text-slate-100">
            <User className="w-4 h-4 text-[#1E4E8C] dark:text-[#C59B27]" />
            <span>{studentSession?.fullName}</span>
            <span className="text-slate-400">·</span>
            <span className="text-slate-600 dark:text-slate-300">
              {studentSession?.className} — شعبة {studentSession?.sectionName}
            </span>
          </div>
        )}

        {/* Zone 3: Connectivity + Active Session CTA */}
        <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
          <div
            role="status"
            aria-label={isOnline ? 'حالة الاتصال: متصل' : 'حالة الاتصال: غير متصل'}
            data-testid="connectivity-indicator"
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold border whitespace-nowrap shrink-0 transition-colors ${
              isOnline
                ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                : 'bg-amber-50 text-amber-900 border-amber-300'
            }`}
          >
            {isOnline ? (
              <>
                <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" />
                <span className="hidden xs:inline sm:inline">متصل</span>
              </>
            ) : (
              <>
                <WifiOff className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                <span>غير متصل</span>
              </>
            )}
            {pendingSyncCount > 0 && (
              <span className="inline-flex items-center gap-1 px-1.5 py-0.2 rounded-full bg-[#0B1F3A] text-[#C59B27] text-[10px] font-extrabold tabular-nums">
                <RefreshCw className="w-2.5 h-2.5" />
                {pendingSyncCount}
              </span>
            )}
          </div>

          {isStudentMode ? (
            <button
              type="button"
              onClick={() => onStudentLogout?.()}
              aria-label="تسجيل الخروج"
              className="min-h-[38px] inline-flex items-center gap-1.5 px-3 sm:px-3.5 py-1.5 text-xs sm:text-sm font-bold text-red-700 bg-red-50 hover:bg-red-100 border border-red-200 rounded-xl transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
              <span className="hidden sm:inline">تسجيل الخروج</span>
              <span className="sm:hidden">خروج</span>
            </button>
          ) : admin ? (
            <button
              type="button"
              onClick={() => handleLink('admin')}
              className="group min-h-[38px] inline-flex items-center gap-1.5 px-3 sm:px-4 py-1.5 sm:py-2 text-xs sm:text-sm font-bold text-white bg-[#0B1F3A] hover:bg-[#1E4E8C] rounded-xl border border-[#C59B27]/30 transition-all whitespace-nowrap shrink-0 cursor-pointer"
            >
              <ShieldCheck className="w-4 h-4 sm:w-5 sm:h-5 text-[#C59B27] transition-transform duration-200 group-hover:scale-110" />
              <span>لوحة الإدارة</span>
            </button>
          ) : null}
        </div>
      </div>
    </header>
  );
}
