import type { AdminUser, SchoolSettings } from '../types/school.ts';

interface FooterProps {
  settings: SchoolSettings;
  admin: AdminUser | null;
  onNavigate: (view: 'public' | 'login' | 'admin', sectionId?: string) => void;
}

export function Footer({ settings }: FooterProps) {
  return (
    <footer className="no-print bg-[#0B1F3A] text-slate-300 border-t-2 border-[#C59B27]">
      <div className="w-full max-w-[1600px] mx-auto px-3 sm:px-5 py-2.5 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2 text-center sm:text-right">
          <span className="font-display font-bold text-white">{settings.schoolName}</span>
          <span className="text-slate-500">·</span>
          <span className="text-slate-300">{settings.directorate}</span>
        </div>
        <p className="text-slate-400 text-[11px] sm:text-xs text-center sm:text-left">
          © {new Date().getFullYear()} · العام الدراسي{' '}
          <span dir="ltr" className="inline-block whitespace-nowrap tabular-nums text-[#C59B27] font-bold">
            {settings.academicYear}
          </span>
        </p>
      </div>
    </footer>
  );
}
