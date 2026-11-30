import { Download, ShieldCheck } from 'lucide-react';
import { triggerAppDownload } from '../lib/appDownload.ts';
import type { AdminUser, SchoolSettings } from '../types/school.ts';

interface FooterProps {
  settings: SchoolSettings;
  admin: AdminUser | null;
  onNavigate: (view: 'public' | 'login' | 'admin', sectionId?: string) => void;
}

export function Footer({ settings, admin, onNavigate }: FooterProps) {
  return (
    <footer className="no-print bg-[#0B1F3A] text-slate-200 border-t-4 border-[#C59B27]">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-10 pb-8 border-b border-white/10">
          {/* Institutional Identity */}
          <div className="space-y-3">
            <div className="flex items-center gap-3">
              <div className="w-12 h-12 rounded-full overflow-hidden shrink-0">
                <img
                  src={settings.emblemUrl}
                  alt={`شعار ${settings.schoolName}`}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover scale-[1.06]"
                />
              </div>
              <div>
                <p className="text-xs text-[#C59B27] font-semibold">
                  {settings.republicHeader} · {settings.ministryHeader}
                </p>
                <h3 className="font-display text-lg font-bold text-white">
                  {settings.schoolName}
                </h3>
              </div>
            </div>
            <p className="text-sm text-slate-300 leading-relaxed">
              {settings.directorate}
            </p>
            {settings.contactInfo && (
              <p className="text-xs text-slate-400">{settings.contactInfo}</p>
            )}
          </div>

          {/* Portal Links */}
          <div className="space-y-3 md:justify-self-end">
            <h4 className="font-display text-sm font-bold text-[#C59B27]">
              روابط البوابة المدرسية
            </h4>
            <ul className="space-y-2.5 text-sm">
              <li>
                <a
                  href="#results-portal"
                  onClick={(e) => {
                    e.preventDefault();
                    onNavigate('public', 'results-portal');
                  }}
                  className="text-slate-300 hover:text-white transition-colors"
                >
                  بوابة النتائج المدرسية (واجهة الطالب)
                </a>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => onNavigate(admin ? 'admin' : 'login')}
                  className="inline-flex items-center gap-1.5 text-slate-300 hover:text-white transition-colors cursor-pointer"
                >
                  <ShieldCheck className="w-4 h-4 text-[#C59B27]" />
                  <span>{admin ? 'الانتقال إلى لوحة التحكم' : 'تسجيل دخول الإدارة والمشرفين'}</span>
                </button>
              </li>
              <li className="pt-1">
                <button
                  type="button"
                  onClick={() => triggerAppDownload()}
                  className="group inline-flex items-center gap-2.5 px-3.5 py-2 rounded-xl bg-white/10 hover:bg-[#C59B27] text-white hover:text-[#0B1F3A] font-bold text-xs sm:text-sm transition-all duration-200 cursor-pointer shadow-xs border border-white/15 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#C59B27]"
                  title="تنزيل تطبيق أندرويد الرسمي (APK)"
                >
                  <img
                    src="/assets/app-icon.png"
                    alt="أيقونة التطبيق"
                    className="w-5 h-5 rounded-full object-cover ring-1 ring-white/30 shrink-0"
                  />
                  <Download className="w-4 h-4 transition-transform group-hover:translate-y-0.5" />
                  <span>تنزيل تطبيق المدرسة (APK)</span>
                </button>
              </li>
            </ul>
          </div>
        </div>

        <div className="pt-6 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-slate-400">
          <p>
            © {new Date().getFullYear()} {settings.schoolName} — العام الدراسي{' '}
            <span dir="ltr" className="inline-block whitespace-nowrap tabular-nums">
              {settings.academicYear}
            </span>
          </p>
          <p>{settings.printNote}</p>
        </div>
      </div>
    </footer>
  );
}
