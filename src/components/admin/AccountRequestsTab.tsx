import { useCallback, useEffect, useState } from 'react';
import { onIdTokenChanged } from 'firebase/auth';
import {
  CheckCircle2,
  Clock,
  ExternalLink,
  GraduationCap,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import { apiFetch } from '../../lib/api.ts';
import { auth, googleAdminGateSignIn } from '../../lib/firebase.ts';
import { formatArabicRequestStatus, isSafeImageSource } from '../../lib/pwaAuthRules.ts';
import {
  approveAccountChangeRequest,
  getAccountRequestsAccessState,
  listAccountChangeRequests,
  rejectAccountChangeRequest,
  type AccountRequestsAccessState,
} from '../../lib/superAppService.ts';
import type {
  AccountChangeRequest,
  AccountChangeRequestStatus,
  AdminUser,
  StaffGoogleChangeRequest,
} from '../../types/school.ts';
import { SectionIconBadge } from './SectionIconBadge.tsx';

interface AccountRequestsTabProps {
  currentAdmin: AdminUser;
  onPendingCountChanged?: (count: number) => void;
}

export function AccountRequestsTab({
  currentAdmin,
  onPendingCountChanged,
}: AccountRequestsTabProps) {
  const [sectionTab, setSectionTab] = useState<'students' | 'staff'>('students');
  const [accessState, setAccessState] = useState<'checking' | AccountRequestsAccessState>('checking');
  const [activatingGoogle, setActivatingGoogle] = useState(false);
  const [requests, setRequests] = useState<AccountChangeRequest[]>([]);
  const [staffRequests, setStaffRequests] = useState<StaffGoogleChangeRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<'all' | AccountChangeRequestStatus>('pending');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [zoomImageUrl, setZoomImageUrl] = useState<string | null>(null);
  const [rejectionReasons, setRejectionReasons] = useState<Record<string, string>>({});
  const [staffRejectionReasons, setStaffRejectionReasons] = useState<Record<string, string>>({});

  const loadRequests = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const currentAccess = await getAccountRequestsAccessState();
      setAccessState(currentAccess);
      const [studentList, staffRes] = await Promise.all([
        currentAccess === 'ready' ? listAccountChangeRequests() : Promise.resolve([]),
        apiFetch<{ requests: StaffGoogleChangeRequest[] }>('/api/admin/teacher-google-requests').catch(
          () => ({ requests: [] })
        ),
      ]);
      const staffList = Array.isArray(staffRes.requests) ? staffRes.requests : [];
      setRequests(studentList);
      setStaffRequests(staffList);
      const pendingStudentCount = studentList.filter((r) => r.status === 'pending').length;
      const pendingStaffCount = staffList.filter((r) => r.status === 'pending').length;
      onPendingCountChanged?.(pendingStudentCount + pendingStaffCount);
    } catch (err: any) {
      setError(err?.message || 'تعذر تحميل طلبات تغيير الحسابات.');
    } finally {
      setLoading(false);
    }
  }, [onPendingCountChanged]);

  useEffect(() => {
    void loadRequests();
    const unsub = onIdTokenChanged(auth, () => {
      void loadRequests();
    });
    return () => unsub();
  }, [loadRequests]);

  const handleActivateGoogleSession = async () => {
    setActivatingGoogle(true);
    setError(null);
    setMessage(null);
    try {
      await googleAdminGateSignIn();
      await loadRequests();
    } catch (err: any) {
      const msg = String(err?.message || '');
      if (!msg.includes('popup-closed-by-user')) {
        setError(msg || 'تعذر التحقق من حساب Google الإداري.');
      }
    } finally {
      setActivatingGoogle(false);
    }
  };

  const handleApproveStudent = async (req: AccountChangeRequest) => {
    setBusyId(req.id);
    setMessage(null);
    setError(null);
    try {
      await approveAccountChangeRequest(req.id, currentAdmin.username);
      setMessage(
        `تمت الموافقة وتحديث ربط حساب الطالب «${req.studentName}» إلى (${req.newGoogleEmail}) بنجاح.`
      );
      await loadRequests();
    } catch (err: any) {
      setError(err?.message || 'تعذر تنفيذ الموافقة على الطلب.');
    } finally {
      setBusyId(null);
    }
  };

  const handleRejectStudent = async (req: AccountChangeRequest) => {
    setBusyId(req.id);
    setMessage(null);
    setError(null);
    try {
      const reason = rejectionReasons[req.id] || 'لم تستوفِ المستندات المرفوعة شروط المطابقة.';
      await rejectAccountChangeRequest(req.id, currentAdmin.username, reason);
      setMessage(`تم رفض طلب الطالب «${req.studentName}» مع تثبيت سبب الرفض.`);
      await loadRequests();
    } catch (err: any) {
      setError(err?.message || 'تعذر رفض الطلب.');
    } finally {
      setBusyId(null);
    }
  };

  const handleResolveStaff = async (req: StaffGoogleChangeRequest, action: 'approve' | 'reject') => {
    setBusyId(req.id);
    setMessage(null);
    setError(null);
    try {
      const reason =
        action === 'reject'
          ? staffRejectionReasons[req.id] || 'تم رفض طلب التغيير من قبل الإدارة.'
          : '';
      await apiFetch(`/api/admin/teacher-google-requests/${encodeURIComponent(req.id)}/resolve`, {
        method: 'POST',
        body: JSON.stringify({
          action,
          ...(reason ? { rejectionReason: reason } : {}),
        }),
      });
      setMessage(
        action === 'approve'
          ? `تمت الموافقة على تغيير حساب ${req.fullName} إلى (${req.newGoogleEmail}) بنجاح.`
          : `تم رفض طلب تغيير حساب ${req.fullName}.`
      );
      await loadRequests();
    } catch (err: any) {
      setError(err?.message || 'تعذر معالجة طلب المدرس/المعاون.');
    } finally {
      setBusyId(null);
    }
  };

  const pendingStudentCount = requests.filter((r) => r.status === 'pending').length;
  const pendingStaffCount = staffRequests.filter((r) => r.status === 'pending').length;

  const visibleStudentRequests =
    filter === 'all' ? requests : requests.filter((r) => r.status === filter);
  const visibleStaffRequests =
    filter === 'all' ? staffRequests : staffRequests.filter((r) => r.status === filter);

  return (
    <div className="space-y-5">
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <SectionIconBadge icon={ShieldAlert} tone="gold" />
            <div>
              <h2 className="font-display text-base sm:text-lg font-extrabold text-[#0B1F3A]">
                مراجعة طلبات تغيير حسابات Google
              </h2>
              <p className="text-xs text-slate-500">
                تدقيق طلبات الطلبة عبر المستمسكات الرسمية وطلبات المدرسين والمعاونين المقدمة للإدارة.
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={loading}
            onClick={() => void loadRequests()}
            className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-xs font-bold rounded-lg cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>تحديث</span>
          </button>
        </div>

        {/* Request Category Sub-tabs: Students vs Staff/Teachers */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setSectionTab('students')}
              className={`min-h-[40px] inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-extrabold cursor-pointer transition-colors ${
                sectionTab === 'students'
                  ? 'bg-[#0B1F3A] text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              <GraduationCap className="w-4 h-4 text-[#C59B27]" />
              <span>طلبات الطلبة</span>
              {pendingStudentCount > 0 && (
                <span className="px-1.5 py-0.5 rounded bg-amber-400 text-[#0B1F3A] text-[10px] font-black tabular-nums">
                  {pendingStudentCount}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setSectionTab('staff')}
              className={`min-h-[40px] inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-extrabold cursor-pointer transition-colors ${
                sectionTab === 'staff'
                  ? 'bg-[#0B1F3A] text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              <Users className="w-4 h-4 text-[#C59B27]" />
              <span>طلبات المدرسين والمعاونين</span>
              {pendingStaffCount > 0 && (
                <span className="px-1.5 py-0.5 rounded bg-amber-400 text-[#0B1F3A] text-[10px] font-black tabular-nums">
                  {pendingStaffCount}
                </span>
              )}
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {(['pending', 'approved', 'rejected', 'all'] as const).map((statusKey) => {
              const currentSource = sectionTab === 'students' ? requests : staffRequests;
              const pendingLen =
                sectionTab === 'students' ? pendingStudentCount : pendingStaffCount;
              return (
                <button
                  key={statusKey}
                  type="button"
                  onClick={() => setFilter(statusKey)}
                  className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer transition-colors ${
                    filter === statusKey
                      ? 'bg-[#1E4E8C] text-white'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  {statusKey === 'pending'
                    ? `قيد المراجعة (${pendingLen})`
                    : statusKey === 'approved'
                      ? 'الموافق عليها'
                      : statusKey === 'rejected'
                        ? 'المرفوضة'
                        : `الكل (${currentSource.length})`}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {message && (
        <div
          role="status"
          className="flex items-center gap-2 p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs sm:text-sm font-bold"
        >
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{message}</span>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-red-800 text-xs sm:text-sm font-bold"
        >
          {error}
        </div>
      )}

      {loading ? (
        <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-500">
          جاري تحميل طلبات تغيير الحسابات...
        </div>
      ) : sectionTab === 'staff' ? (
        visibleStaffRequests.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-500">
            لا توجد طلبات مدرسين أو معاونين مطابقة للتصفية الحالية.
          </div>
        ) : (
          <div className="space-y-4">
            {visibleStaffRequests.map((req) => {
              const isPending = req.status === 'pending';
              const isBusy = busyId === req.id;
              return (
                <article
                  key={req.id}
                  className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4 shadow-xs"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-3">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="font-display text-base font-extrabold text-[#0B1F3A]">
                          {req.fullName}
                        </h3>
                        <span className="px-2 py-0.5 rounded bg-blue-50 text-[#1E4E8C] border border-blue-200 text-[11px] font-bold">
                          {req.role === 'teacher' ? 'مدرس' : 'معاون'}
                        </span>
                        <span
                          className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md text-[11px] font-bold ${
                            req.status === 'approved'
                              ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                              : req.status === 'rejected'
                                ? 'bg-red-50 text-red-800 border border-red-200'
                                : 'bg-amber-50 text-amber-900 border border-amber-300'
                          }`}
                        >
                          {req.status === 'pending' && <Clock className="w-3 h-3" />}
                          {req.status === 'approved' && <ShieldCheck className="w-3 h-3" />}
                          {req.status === 'rejected' && <XCircle className="w-3 h-3" />}
                          <span>{formatArabicRequestStatus(req.status)}</span>
                        </span>
                      </div>
                      <p className="text-xs text-slate-500">
                        اسم المستخدم:{' '}
                        <span dir="ltr" className="font-mono font-bold text-[#0B1F3A]">
                          @{req.username}
                        </span>
                      </p>
                    </div>

                    <span dir="ltr" className="text-[11px] font-mono text-slate-400">
                      {req.createdAt.slice(0, 16).replace('T', ' ')}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs bg-slate-50 border border-slate-200 rounded-xl p-3.5">
                    <div>
                      <span className="text-slate-500 block">الحساب السابق المرتبط:</span>
                      <span dir="ltr" className="font-mono font-bold text-slate-700 inline-block mt-0.5">
                        {req.previousGoogleEmail || 'غير مرتبط'}
                      </span>
                    </div>
                    <div>
                      <span className="text-emerald-800 font-bold block">الحساب الجديد المطلوب:</span>
                      <span dir="ltr" className="font-mono font-bold text-emerald-950 inline-block mt-0.5">
                        {req.newGoogleEmail}
                      </span>
                    </div>
                    {req.reasonNote && (
                      <div className="md:col-span-2">
                        <span className="text-slate-500 block">سبب الطلب:</span>
                        <span className="font-semibold text-slate-800 block mt-0.5">{req.reasonNote}</span>
                      </div>
                    )}
                  </div>

                  {isPending ? (
                    <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
                      <input
                        type="text"
                        value={staffRejectionReasons[req.id] || ''}
                        onChange={(e) =>
                          setStaffRejectionReasons((prev) => ({ ...prev, [req.id]: e.target.value }))
                        }
                        placeholder="سبب الرفض (عند الرفض فقط - اختياري)..."
                        className="min-h-[40px] flex-1 min-w-[220px] px-3 py-2 text-xs rounded-lg border border-slate-300"
                      />
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleResolveStaff(req, 'reject')}
                          className="min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 bg-red-50 hover:bg-red-100 text-red-800 border border-red-200 text-xs font-bold rounded-lg cursor-pointer disabled:opacity-50"
                        >
                          <XCircle className="w-4 h-4" />
                          <span>رفض الطلب</span>
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleResolveStaff(req, 'approve')}
                          className="min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold rounded-lg cursor-pointer disabled:opacity-50"
                        >
                          <CheckCircle2 className="w-4 h-4" />
                          <span>{isBusy ? 'جاري التنفيذ...' : 'موافقة وتحديث ربط الحساب'}</span>
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="pt-2 border-t border-slate-100 text-xs text-slate-500 flex flex-wrap items-center justify-between gap-2">
                      <span>
                        تمت المراجعة بواسطة: <strong className="text-[#0B1F3A]">{req.reviewedBy || 'الإدارة'}</strong>
                      </span>
                      {req.rejectionReason && (
                        <span className="text-red-700 font-semibold">سبب الرفض: {req.rejectionReason}</span>
                      )}
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )
      ) : accessState !== 'ready' ? (
        <div className="bg-amber-50/70 border border-amber-200 rounded-2xl p-6 text-center space-y-3">
          <p className="font-display text-sm sm:text-base font-extrabold text-[#0B1F3A]">
            {accessState === 'unauthenticated'
              ? 'مراجعة مستمسكات الطلبة تتطلب تأكيد جلسة Google الإدارية'
              : 'الحساب المسجّل في Google حالياً غير مخول لعرض طلبات تغيير حسابات الطلبة'}
          </p>
          <p className="text-xs sm:text-sm text-slate-600 max-w-md mx-auto leading-relaxed">
            {accessState === 'unauthenticated'
              ? 'اضغط على الزر أدناه لتأكيد الدخول بحساب Google المعتمد للإدارة وعرض طلبات تغيير حسابات الطلبة ومستنداتهم الرسمية.'
              : 'يرجى التبديل إلى حساب Google الإداري المعتمد للمدير أو المخول لعرض طلبات الطلبة والموافقة عليها.'}
          </p>
          <button
            type="button"
            disabled={activatingGoogle}
            onClick={() => void handleActivateGoogleSession()}
            className="min-h-[42px] inline-flex items-center gap-2 px-5 py-2.5 bg-[#0B1F3A] hover:bg-[#132f57] text-white text-xs sm:text-sm font-extrabold rounded-xl cursor-pointer disabled:opacity-60"
          >
            <ShieldCheck className="w-4 h-4 text-[#C59B27]" />
            <span>
              {activatingGoogle
                ? 'جاري فتح التحقق...'
                : accessState === 'unauthenticated'
                  ? 'تفعيل جلسة Google للمراجعة'
                  : 'تبديل حساب Google الإداري'}
            </span>
          </button>
        </div>
      ) : visibleStudentRequests.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-500">
          لا توجد طلبات طلبة مطابقة للتصفية الحالية.
        </div>
      ) : (
        <div className="space-y-4">
          {visibleStudentRequests.map((req) => {
            const rawIdUrl = req.nationalIdImageUrl || (req as any).idCardPhotoUrl || '';
            const rawSelfieUrl = req.selfieImageUrl || (req as any).selfiePhotoUrl || '';
            const displayNotes = req.notes || (req as any).reasonNote || '';
            const safeIdUrl = isSafeImageSource(rawIdUrl) ? rawIdUrl : null;
            const safeSelfieUrl = isSafeImageSource(rawSelfieUrl) ? rawSelfieUrl : null;
            const isPending = req.status === 'pending';
            const isBusy = busyId === req.id;

            return (
              <article
                key={req.id}
                className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4 shadow-xs"
              >
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-3">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="font-display text-base font-extrabold text-[#0B1F3A]">
                        {req.studentName}
                      </h3>
                      <span
                        className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md text-[11px] font-bold ${
                          req.status === 'approved'
                            ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                            : req.status === 'rejected'
                              ? 'bg-red-50 text-red-800 border border-red-200'
                              : 'bg-amber-50 text-amber-900 border border-amber-300'
                        }`}
                      >
                        {req.status === 'pending' && <Clock className="w-3 h-3" />}
                        {req.status === 'approved' && <ShieldCheck className="w-3 h-3" />}
                        {req.status === 'rejected' && <XCircle className="w-3 h-3" />}
                        <span>{formatArabicRequestStatus(req.status)}</span>
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 tabular-nums">
                      رقم البطاقة الوطنية:{' '}
                      <span dir="ltr" className="font-mono font-bold text-[#1E4E8C] inline-block">
                        {req.nationalId}
                      </span>{' '}
                      · {req.className} — شعبة {req.sectionName}
                    </p>
                  </div>

                  <span dir="ltr" className="text-[11px] font-mono text-slate-400">
                    {req.createdAt.slice(0, 16).replace('T', ' ')}
                  </span>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs bg-slate-50 border border-slate-200 rounded-xl p-3.5">
                  <div>
                    <span className="text-slate-500 block">الحساب القديم المرتبط:</span>
                    <span dir="ltr" className="font-mono font-bold text-slate-700 inline-block mt-0.5">
                      {req.previousGoogleEmail || 'غير محدد'}
                    </span>
                  </div>
                  <div>
                    <span className="text-emerald-800 font-bold block">الحساب الجديد المطلوب ربطه:</span>
                    <span dir="ltr" className="font-mono font-bold text-emerald-950 inline-block mt-0.5">
                      {req.newGoogleEmail}
                    </span>
                  </div>
                  {req.parentWhatsapp && (
                    <div>
                      <span className="text-slate-500 block">رقم واتساب ولي الأمر:</span>
                      <span dir="ltr" className="font-mono font-bold text-[#0B1F3A] inline-block mt-0.5">
                        {req.parentWhatsapp}
                      </span>
                    </div>
                  )}
                  {displayNotes && (
                    <div>
                      <span className="text-slate-500 block">ملاحظات الطالب:</span>
                      <span className="font-semibold text-slate-800 block mt-0.5">{displayNotes}</span>
                    </div>
                  )}
                </div>

                {/* Side-by-Side Proof Documents */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <p className="text-xs font-bold text-[#0B1F3A]">صورة البطاقة الوطنية المرفقة:</p>
                    {safeIdUrl ? (
                      <button
                        type="button"
                        onClick={() => setZoomImageUrl(safeIdUrl)}
                        className="group relative block w-full rounded-xl overflow-hidden border border-slate-200 bg-slate-100 cursor-pointer"
                      >
                        <img
                          src={safeIdUrl}
                          alt={`البطاقة الوطنية للطالب ${req.studentName}`}
                          className="w-full h-48 object-cover group-hover:scale-[1.02] transition-transform"
                        />
                        <span className="absolute bottom-2 left-2 inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-slate-950/75 text-white text-[11px] font-bold">
                          <ExternalLink className="w-3 h-3" />
                          <span>تكبير للمطابقة</span>
                        </span>
                      </button>
                    ) : (
                      <div className="h-32 rounded-xl bg-slate-100 flex items-center justify-center text-xs text-slate-500">
                        صورة البطاقة غير متاحة
                      </div>
                    )}
                  </div>

                  <div className="space-y-1.5">
                    <p className="text-xs font-bold text-[#0B1F3A]">الصورة الشخصية الحديثة:</p>
                    {safeSelfieUrl ? (
                      <button
                        type="button"
                        onClick={() => setZoomImageUrl(safeSelfieUrl)}
                        className="group relative block w-full rounded-xl overflow-hidden border border-slate-200 bg-slate-100 cursor-pointer"
                      >
                        <img
                          src={safeSelfieUrl}
                          alt={`الصورة الشخصية للطالب ${req.studentName}`}
                          className="w-full h-48 object-cover group-hover:scale-[1.02] transition-transform"
                        />
                        <span className="absolute bottom-2 left-2 inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-slate-950/75 text-white text-[11px] font-bold">
                          <ExternalLink className="w-3 h-3" />
                          <span>تكبير للمطابقة</span>
                        </span>
                      </button>
                    ) : (
                      <div className="h-32 rounded-xl bg-slate-100 flex items-center justify-center text-xs text-slate-500">
                        الصورة الشخصية غير متاحة
                      </div>
                    )}
                  </div>
                </div>

                {isPending ? (
                  <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
                    <input
                      type="text"
                      value={rejectionReasons[req.id] || ''}
                      onChange={(e) =>
                        setRejectionReasons((prev) => ({ ...prev, [req.id]: e.target.value }))
                      }
                      placeholder="سبب الرفض (عند الرفض فقط - اختياري)..."
                      className="min-h-[40px] flex-1 min-w-[220px] px-3 py-2 text-xs rounded-lg border border-slate-300"
                    />
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleRejectStudent(req)}
                        className="min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 bg-red-50 hover:bg-red-100 text-red-800 border border-red-200 text-xs font-bold rounded-lg cursor-pointer disabled:opacity-50"
                      >
                        <XCircle className="w-4 h-4" />
                        <span>رفض الطلب</span>
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleApproveStudent(req)}
                        className="min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold rounded-lg cursor-pointer disabled:opacity-50"
                      >
                        <CheckCircle2 className="w-4 h-4" />
                        <span>
                          {isBusy ? 'جاري التحديث...' : 'موافقة وتحديث ربط الحساب الجديد'}
                        </span>
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="pt-2 border-t border-slate-100 text-xs text-slate-500 flex flex-wrap items-center justify-between gap-2">
                    <span>
                      تمت المراجعة بواسطة: <strong className="text-[#0B1F3A]">{req.reviewedBy || 'الإدارة'}</strong>
                    </span>
                    {req.rejectionReason && (
                      <span className="text-red-700 font-semibold">
                        سبب الرفض: {req.rejectionReason}
                      </span>
                    )}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}

      {zoomImageUrl && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={() => setZoomImageUrl(null)}
          className="fixed top-0 inset-x-0 bottom-[calc(4rem+env(safe-area-inset-bottom,0px))] z-50 bg-slate-950/85 flex items-center justify-center p-4"
        >
          <div className="relative max-w-3xl w-full bg-white rounded-2xl overflow-hidden shadow-2xl">
            <button
              type="button"
              onClick={() => setZoomImageUrl(null)}
              aria-label="إغلاق المعاينة"
              className="absolute top-3 left-3 p-2 bg-slate-950/70 text-white rounded-full cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
            <img src={zoomImageUrl} alt="معاينة الوثيقة" className="w-full max-h-[85vh] object-contain bg-slate-900" />
          </div>
        </div>
      )}
    </div>
  );
}
