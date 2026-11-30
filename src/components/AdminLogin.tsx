import { useState, type FormEvent } from 'react';
import {
  ArrowRight,
  Clock,
  Eye,
  EyeOff,
  Lock,
  ShieldCheck,
  User,
} from 'lucide-react';
import {
  ApiError,
  apiFetch,
  isStaticHostingApiError,
  setAdminSessionToken,
  setFirebaseIdToken,
} from '../lib/api.ts';
import { googleAdminGateSignIn } from '../lib/firebase.ts';
import type { AdminUser, SchoolSettings } from '../types/school.ts';

interface AdminLoginProps {
  settings: SchoolSettings;
  onSuccess: (admin: AdminUser) => void;
  onBack: () => void;
}

export function AdminLogin({ settings, onSuccess, onBack }: AdminLoginProps) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [pendingNotice, setPendingNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setPendingNotice(null);
    setLoading(true);
    try {
      const data = await apiFetch<{ admin: AdminUser; sessionToken?: string }>(
        '/api/admin/login',
        {
          method: 'POST',
          body: JSON.stringify({
            username: username.trim(),
            password,
          }),
        }
      );
      if (data.sessionToken) {
        setAdminSessionToken(data.sessionToken);
      }
      onSuccess(data.admin);
    } catch (err: any) {
      if (isStaticHostingApiError(err)) {
        setError(
          'خادم لوحة الإدارة الخلفي (/api) غير متصل على الاستضافة الثابتة في Netlify. يرجى ربط عنوان الخادم الخلفي عبر المتغير VITE_API_BASE_URL أو فتح رابط الخادم الكامل للنظام.'
        );
      } else {
        setError(err?.message || 'تعذر تسجيل الدخول.');
      }
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setError(null);
    setPendingNotice(null);
    setGoogleLoading(true);
    try {
      const { idToken } = await googleAdminGateSignIn();
      const data = await apiFetch<{ admin: AdminUser; sessionToken?: string }>(
        '/api/admin/login-google',
        {
          method: 'POST',
          body: JSON.stringify({ idToken }),
        }
      );
      if (data.sessionToken) {
        setAdminSessionToken(data.sessionToken);
      }
      setFirebaseIdToken(idToken);
      onSuccess(data.admin);
    } catch (err: any) {
      if (err instanceof ApiError && err.data?.pendingApproval) {
        setPendingNotice(err.message);
      } else if (isStaticHostingApiError(err)) {
        setError(
          'تم التحقق من حساب Google، لكن خادم لوحة الإدارة الخلفي (/api) غير متصل على هذه الاستضافة الثابتة. يرجى ضبط المتغير VITE_API_BASE_URL أو فتح رابط الخادم الكامل.'
        );
      } else {
        setError(err?.message || 'تعذر إتمام تسجيل الدخول باستخدام حساب Google.');
      }
    } finally {
      setGoogleLoading(false);
    }
  };

  return (
    <main className="min-h-[calc(100vh-4rem)] bg-[#0B1F3A] flex items-center justify-center p-4 sm:p-6">
      <div className="w-full max-w-md bg-white rounded-2xl border border-slate-200 shadow-xl p-6 sm:p-8 space-y-6">
        <div className="flex flex-col items-center text-center space-y-3 pb-4 border-b border-slate-100">
          <div className="w-16 h-16 rounded-full overflow-hidden shrink-0 border-2 border-[#C59B27]/40 shadow-xs">
            <img
              src={settings.emblemUrl}
              alt={`شعار ${settings.schoolName}`}
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover scale-[1.06]"
            />
          </div>
          <div className="space-y-1">
            <h1 className="font-display text-xl font-extrabold text-[#0B1F3A]">
              تسجيل دخول الإدارة والمدرسين
            </h1>
            <p className="text-xs text-slate-500">
              {settings.schoolName} — لوحة الإدارة والتحكم المدرسي
            </p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-1.5">
            <label htmlFor="admin-username" className="block text-sm font-bold text-[#0B1F3A]">
              اسم المستخدم
            </label>
            <div className="relative">
              <input
                id="admin-username"
                type="text"
                autoComplete="username"
                dir="ltr"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="أدخل اسم المستخدم"
                className="w-full min-h-[44px] px-4 py-2.5 pr-10 text-sm rounded-lg border border-slate-300 focus:border-[#1E4E8C] focus:outline-2 focus:outline-[#1E4E8C]/20 bg-white"
                required
              />
              <span className="absolute inset-y-0 right-0 px-3 flex items-center pointer-events-none text-slate-400">
                <User className="w-4 h-4" />
              </span>
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="admin-password" className="block text-sm font-bold text-[#0B1F3A]">
              كلمة المرور
            </label>
            <div className="relative">
              <input
                id="admin-password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                dir="ltr"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full min-h-[44px] px-4 py-2.5 pl-11 pr-10 text-sm rounded-lg border border-slate-300 focus:border-[#1E4E8C] focus:outline-2 focus:outline-[#1E4E8C]/20 bg-white"
                required
              />
              <span className="absolute inset-y-0 right-0 px-3 flex items-center pointer-events-none text-slate-400">
                <Lock className="w-4 h-4" />
              </span>
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}
                className="absolute inset-y-0 left-0 px-3 flex items-center text-slate-500 hover:text-[#0B1F3A] cursor-pointer"
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          {pendingNotice && (
            <div
              role="status"
              className="p-3 rounded-lg bg-amber-50 border border-amber-300 text-amber-950 text-xs sm:text-sm font-medium flex items-start gap-2"
            >
              <Clock className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
              <span>{pendingNotice}</span>
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-800 text-xs sm:text-sm font-medium"
            >
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={loading || googleLoading}
            className="w-full min-h-[44px] flex items-center justify-center gap-2 py-3 bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white font-bold text-sm rounded-lg transition-colors cursor-pointer disabled:opacity-50 shadow-xs"
          >
            <Lock className="w-4 h-4 text-[#C59B27]" />
            <span>{loading ? 'جاري التحقق...' : 'دخول إلى لوحة التحكم'}</span>
          </button>
        </form>

        <div className="relative flex items-center py-0.5">
          <div className="flex-grow border-t border-slate-200" />
          <span className="mx-3 shrink text-xs font-semibold text-slate-400">أو عبر حساب Google المعتمد</span>
          <div className="flex-grow border-t border-slate-200" />
        </div>

        <button
          type="button"
          disabled={loading || googleLoading}
          onClick={handleGoogleSignIn}
          className="w-full min-h-[44px] flex items-center justify-center gap-3 py-2.5 px-4 bg-white hover:bg-slate-50 border border-slate-300 text-[#0B1F3A] font-bold text-sm rounded-lg transition-colors cursor-pointer disabled:opacity-50 shadow-xs"
        >
          <svg className="w-4 h-4 shrink-0" viewBox="0 0 48 48" aria-hidden="true">
            <path
              fill="#EA4335"
              d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
            />
            <path
              fill="#4285F4"
              d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
            />
            <path
              fill="#FBBC05"
              d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
            />
            <path
              fill="#34A853"
              d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
            />
          </svg>
          <span>{googleLoading ? 'جاري التحقق من Google...' : 'المتابعة باستخدام Google'}</span>
        </button>

        <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 min-h-[44px] font-semibold text-[#1E4E8C] hover:text-[#0B1F3A] cursor-pointer"
          >
            <ArrowRight className="w-3.5 h-3.5" />
            <span>العودة لبوابة النتائج</span>
          </button>
          <span className="inline-flex items-center gap-1 text-slate-400">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
            نظام محمي
          </span>
        </div>
      </div>
    </main>
  );
}
