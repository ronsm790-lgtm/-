import { useState, type FormEvent } from 'react';
import {
  ArrowRight,
  Clock,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  ShieldCheck,
  User,
} from 'lucide-react';
import {
  ApiError,
  apiFetch,
  setAdminSessionToken,
  setFirebaseIdToken,
} from '../lib/api.ts';
import {
  getCurrentFirebaseGoogleEmail,
  googleAdminGateSignIn,
} from '../lib/firebase.ts';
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
  const [pendingGoogle, setPendingGoogle] = useState<{
    email: string;
    uid: string;
    idToken: string;
  } | null>(null);
  const [requiresRebindCode, setRequiresRebindCode] = useState(false);
  const [rebindSecretCode, setRebindSecretCode] = useState('');
  const [firstTimeGoogleStep, setFirstTimeGoogleStep] = useState<{
    username: string;
    fullName: string;
    role?: string;
  } | null>(null);
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [pendingNotice, setPendingNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const completePasswordAndGoogleLogin = async (
    gAuth: { email: string; uid: string; idToken: string },
    secretCode?: string
  ) => {
    const data = await apiFetch<{
      ok: boolean;
      admin?: AdminUser;
      sessionToken?: string;
    }>('/api/admin/login', {
      method: 'POST',
      body: JSON.stringify({
        username: username.trim(),
        password,
        googleIdToken: gAuth.idToken,
        googleEmail: gAuth.email,
        googleUid: gAuth.uid,
        ...(secretCode?.trim() ? { securityCode: secretCode.trim() } : {}),
      }),
    });
    if (data.sessionToken) {
      setAdminSessionToken(data.sessionToken);
    }
    setFirebaseIdToken(gAuth.idToken);
    if (data.admin) {
      onSuccess(data.admin);
    }
  };

  const runGoogleSelectAndComplete = async () => {
    setError(null);
    setPendingNotice(null);
    setLoading(true);
    try {
      const gRes = await googleAdminGateSignIn();
      const chosen = { email: gRes.email, uid: gRes.uid, idToken: gRes.idToken };
      setPendingGoogle(chosen);
      setRequiresRebindCode(false);
      setRebindSecretCode('');
      await completePasswordAndGoogleLogin(chosen);
    } catch (err: any) {
      if (err instanceof ApiError && err.data?.requiresSecretCode) {
        setRequiresRebindCode(true);
        setError(err.message || 'هذا الحساب مرتبط بحساب Google آخر. يرجى إدخال رمز الدخول الخاص أدناه لتغيير الربط.');
        setLoading(false);
        return;
      }
      const msg = String(err?.message || '');
      if (msg.includes('popup-closed-by-user') || msg.includes('popup-blocked')) {
        setPendingNotice(
          'اضغط على زر «عرض حسابات Google والمتابعة بالربط» أدناه لاختيار حساب Google وإتمام التسجيل.'
        );
      } else {
        setError(msg || 'تعذر التحقق من حساب Google.');
      }
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setPendingNotice(null);
    setLoading(true);
    try {
      if (requiresRebindCode) {
        if (pendingGoogle) {
          await completePasswordAndGoogleLogin(pendingGoogle, rebindSecretCode);
          return;
        }
        const activeEmail = getCurrentFirebaseGoogleEmail();
        if (activeEmail) {
          const data = await apiFetch<{
            ok: boolean;
            admin?: AdminUser;
            sessionToken?: string;
          }>('/api/admin/login', {
            method: 'POST',
            body: JSON.stringify({
              username: username.trim(),
              password,
              activeGoogleEmail: activeEmail,
              securityCode: rebindSecretCode.trim(),
            }),
          });
          if (data.sessionToken) setAdminSessionToken(data.sessionToken);
          if (data.admin) onSuccess(data.admin);
          return;
        }
      }

      const activeGoogleEmail = getCurrentFirebaseGoogleEmail();
      const preCheck = await apiFetch<{
        ok: boolean;
        requiresFirstTimeGoogleBinding?: boolean;
        requiresGoogleVerification?: boolean;
        hasLinkedGoogle?: boolean;
        username?: string;
        fullName?: string;
        role?: string;
        admin?: AdminUser;
        sessionToken?: string;
      }>('/api/admin/login', {
        method: 'POST',
        body: JSON.stringify({
          username: username.trim(),
          password,
          ...(activeGoogleEmail ? { activeGoogleEmail } : {}),
        }),
      });

      if (preCheck.ok && preCheck.admin) {
        if (preCheck.sessionToken) {
          setAdminSessionToken(preCheck.sessionToken);
        }
        onSuccess(preCheck.admin);
        return;
      }

      if (preCheck.requiresFirstTimeGoogleBinding || preCheck.requiresGoogleVerification) {
        setFirstTimeGoogleStep({
          username: preCheck.username || username.trim(),
          fullName: preCheck.fullName || username.trim(),
          role: preCheck.role,
        });
        setPendingNotice(
          'عند التسجيل لأول مرة يجب ربط حسابك بحساب Google — يرجى اختيار حساب Google الخاص بك للمتابعة.'
        );
        const gRes = await googleAdminGateSignIn();
        const chosen = { email: gRes.email, uid: gRes.uid, idToken: gRes.idToken };
        setPendingGoogle(chosen);
        setPendingNotice(null);
        await completePasswordAndGoogleLogin(chosen);
      }
    } catch (err: any) {
      setPendingNotice(null);
      if (err instanceof ApiError && err.data?.requiresSecretCode) {
        setRequiresRebindCode(true);
        setError(err.message || 'هذا الحساب مرتبط بحساب Google آخر. يرجى إدخال رمز الدخول الخاص أدناه لتغيير الربط.');
        setLoading(false);
        return;
      }
      const msg = String(err?.message || '');
      if (msg.includes('popup-closed-by-user') || msg.includes('popup-blocked')) {
        setPendingNotice(
          'اضغط على زر «عرض حسابات Google والمتابعة بالربط» أدناه لاختيار حساب Google وإتمام أول تسجيل دخول.'
        );
      } else {
        setError(msg || 'تعذر تسجيل الدخول.');
      }
    } finally {
      setLoading(false);
    }
  };

  const handlePickDifferentGoogle = async () => {
    await runGoogleSelectAndComplete();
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
              {settings.schoolName} — يرتبط الحساب بحساب Google عند التسجيل لأول مرة فقط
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
                onChange={(e) => {
                  setUsername(e.target.value);
                  setRequiresRebindCode(false);
                  setFirstTimeGoogleStep(null);
                  setPendingGoogle(null);
                  setRebindSecretCode('');
                }}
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
                onChange={(e) => {
                  setPassword(e.target.value);
                  setFirstTimeGoogleStep(null);
                }}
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

          {firstTimeGoogleStep && !requiresRebindCode && (
            <div className="p-3.5 rounded-xl bg-blue-50 border border-blue-200 space-y-2.5">
              <div className="space-y-1">
                <p className="text-xs font-extrabold text-[#0B1F3A]">
                  ربط حساب Google (مطلوب عند أول تسجيل دخول فقط)
                </p>
                <p className="text-[11px] text-slate-600 leading-relaxed">
                  مرحباً <strong className="text-[#0B1F3A]">{firstTimeGoogleStep.fullName}</strong>، لإتمام تسجيل الدخول لأول مرة يرجى اختيار حساب Google الخاص بك للمتابعة والربط الدائم.
                </p>
              </div>
              <button
                type="button"
                disabled={loading}
                onClick={() => void runGoogleSelectAndComplete()}
                className="w-full min-h-[44px] flex items-center justify-center gap-2.5 py-2.5 px-4 bg-[#1E4E8C] hover:bg-[#0B1F3A] text-white font-bold text-xs sm:text-sm rounded-lg cursor-pointer disabled:opacity-50"
              >
                <svg className="w-4 h-4 shrink-0 bg-white rounded-full p-0.5" viewBox="0 0 48 48" aria-hidden="true">
                  <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
                  <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
                  <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
                  <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
                </svg>
                <span>عرض حسابات Google والمتابعة بالربط</span>
              </button>
            </div>
          )}

          {requiresRebindCode && (
            <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-300 space-y-2.5">
              {pendingGoogle && (
                <div className="flex items-center justify-between gap-2 text-xs text-amber-950">
                  <span>
                    الحساب المختار: <strong dir="ltr" className="font-mono">{pendingGoogle.email}</strong>
                  </span>
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => void handlePickDifferentGoogle()}
                    className="font-extrabold text-[#1E4E8C] hover:underline cursor-pointer"
                  >
                    تغيير حساب Google
                  </button>
                </div>
              )}
              <div className="space-y-1">
                <label
                  htmlFor="admin-rebind-secret-code"
                  className="block text-xs font-extrabold text-[#0B1F3A]"
                >
                  رمز الدخول الخاص لتغيير الحساب المرتبط
                </label>
                <div className="relative">
                  <input
                    id="admin-rebind-secret-code"
                    type="password"
                    dir="ltr"
                    value={rebindSecretCode}
                    onChange={(e) => setRebindSecretCode(e.target.value)}
                    placeholder="أدخل رمز الدخول الخاص"
                    className="w-full min-h-[42px] px-3 py-2 pr-9 text-sm font-mono rounded-lg border border-amber-400 bg-white focus:border-[#0B1F3A]"
                    required
                  />
                  <KeyRound className="w-4 h-4 text-amber-700 absolute right-3 top-3 pointer-events-none" />
                </div>
              </div>
            </div>
          )}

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
            <span>
              {loading
                ? 'جاري التحقق...'
                : requiresRebindCode
                  ? 'تأكيد الرمز وتغيير الربط والدخول'
                  : 'تسجيل الدخول'}
            </span>
          </button>
        </form>

        <div className="relative flex items-center py-0.5">
          <div className="flex-grow border-t border-slate-200" />
          <span className="mx-3 shrink text-xs font-semibold text-slate-400">أو عبر حساب Google المربوط مسبقاً</span>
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
          <span>{googleLoading ? 'جاري التحقق من Google...' : 'الدخول المباشر بحساب Google المربوط'}</span>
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
