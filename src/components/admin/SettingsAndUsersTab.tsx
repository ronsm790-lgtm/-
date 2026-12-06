import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  CheckCircle2,
  Crown,
  DatabaseBackup,
  Download,
  FolderUp,
  HardDriveDownload,
  KeyRound,
  Link2,
  LockKeyhole,
  RotateCcw,
  ShieldCheck,
  SlidersHorizontal,
  Upload,
  UserCircle2,
} from 'lucide-react';
import { ApiError, apiDownload, apiFetch, setAdminSessionToken, setFirebaseIdToken } from '../../lib/api.ts';
import { updateStaffAvatarInFirestore } from '../../lib/staffAvatarService.ts';
import { googleAdminGateSignIn, uploadTeacherAvatarImage } from '../../lib/firebase.ts';
import type { AdminUser, SchoolSettings } from '../../types/school.ts';
import { SectionIconBadge } from './SectionIconBadge.tsx';

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

interface SettingsAndUsersTabProps {
  currentAdmin: AdminUser;
  settings: SchoolSettings;
  onAdminUpdated?: (next: AdminUser) => void;
  onSettingsUpdated: (next: SchoolSettings) => void;
  onFullDataRestored?: () => void;
}

export function SettingsAndUsersTab({
  currentAdmin,
  settings,
  onAdminUpdated,
  onSettingsUpdated,
  onFullDataRestored,
}: SettingsAndUsersTabProps) {
  const isOwner = currentAdmin.role === 'owner';
  const isTeacher = currentAdmin.role === 'teacher';
  const canEditSettings = isOwner || currentAdmin.permissions.manageSettings;

  // School settings form (auto-saved cleanly on edit)
  const [formSettings, setFormSettings] = useState<SchoolSettings>(settings);
  const [settingsAutoState, setSettingsAutoState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [uploadingEmblem, setUploadingEmblem] = useState(false);
  const lastSavedSettingsJsonRef = useRef<string>(JSON.stringify(settings));

  // Change own password & avatar
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [changingPw, setChangingPw] = useState(false);
  const [uploadingMyAvatar, setUploadingMyAvatar] = useState(false);

  // Linked Google account management (all staff: manager, supervisors, teachers)
  const [googleRebindBusy, setGoogleRebindBusy] = useState(false);
  const [pendingGoogleRebind, setPendingGoogleRebind] = useState<{
    email: string;
    uid: string;
    idToken: string;
  } | null>(null);
  const [googleRebindSecretCode, setGoogleRebindSecretCode] = useState('');

  // Owner credentials update (username + optional password)
  const [ownerCurrentPw, setOwnerCurrentPw] = useState('');
  const [ownerNewUsername, setOwnerNewUsername] = useState(currentAdmin.username);
  const [ownerNewPw, setOwnerNewPw] = useState('');
  const [savingOwnerCreds, setSavingOwnerCreds] = useState(false);

  // Owner: SQLite backups
  const [backups, setBackups] = useState<
    Array<{ filename: string; sizeBytes: number; createdAt: string }>
  >([]);
  const [restoreConfirm, setRestoreConfirm] = useState<string | null>(null);
  const [downloadingBackup, setDownloadingBackup] = useState<string | null>(null);

  // Owner: Absolute complete data save & restore from uploaded file
  const restoreFileInputRef = useRef<HTMLInputElement | null>(null);
  const [pendingRestoreUpload, setPendingRestoreUpload] = useState<{
    filename: string;
    fileBase64: string;
    passphrase: string;
    format: 'encrypted' | 'sqlite';
    recordCount: number;
    counts: Record<string, number>;
  } | null>(null);
  const [inspectingRestoreFile, setInspectingRestoreFile] = useState(false);
  const [restoringFromFile, setRestoringFromFile] = useState(false);

  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const incomingJson = JSON.stringify(settings);
    if (incomingJson !== lastSavedSettingsJsonRef.current) {
      lastSavedSettingsJsonRef.current = incomingJson;
      setFormSettings(settings);
    }
  }, [settings]);

  const loadBackups = async () => {
    if (!isOwner) return;
    try {
      const bRes = await apiFetch<{
        backups: Array<{ filename: string; sizeBytes: number; createdAt: string }>;
      }>('/api/admin/backups');
      setBackups(bRes.backups);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    loadBackups();
  }, [isOwner]);

  useEffect(() => {
    if (isTeacher || !canEditSettings) return;
    const serialized = JSON.stringify(formSettings);
    if (serialized === lastSavedSettingsJsonRef.current) return;

    const timer = window.setTimeout(async () => {
      setSettingsAutoState('saving');
      setError(null);
      try {
        const res = await apiFetch<{ settings: SchoolSettings }>('/api/admin/settings', {
          method: 'PUT',
          body: serialized,
        });
        lastSavedSettingsJsonRef.current = JSON.stringify(res.settings);
        onSettingsUpdated(res.settings);
        setSettingsAutoState('saved');
      } catch (err: any) {
        setSettingsAutoState('error');
        setError(err?.message || 'تعذر الحفظ التلقائي لإعدادات المدرسة.');
      }
    }, 650);

    return () => window.clearTimeout(timer);
  }, [formSettings, isTeacher, canEditSettings, onSettingsUpdated]);

  const handleEmblemUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setMessage(null);
    setUploadingEmblem(true);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('تعذر قراءة ملف الصورة.'));
        reader.readAsDataURL(file);
      });
      const res = await apiFetch<{ url: string; settings: SchoolSettings }>(
        '/api/admin/upload-emblem',
        {
          method: 'POST',
          body: JSON.stringify({ dataUrl }),
        }
      );
      lastSavedSettingsJsonRef.current = JSON.stringify(res.settings);
      setFormSettings(res.settings);
      onSettingsUpdated(res.settings);
      setSettingsAutoState('saved');
      setMessage('تم رفع شعار المدرسة وتحديثه في الواجهة والكشوف بنجاح.');
    } catch (err: any) {
      setError(err?.message || 'تعذر رفع صورة الشعار.');
    } finally {
      setUploadingEmblem(false);
      e.target.value = '';
    }
  };

  const handleMyAvatarUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadingMyAvatar(true);
    setMessage(null);
    setError(null);
    try {
      const url = await uploadTeacherAvatarImage(file, currentAdmin.username);
      await updateStaffAvatarInFirestore({
        username: currentAdmin.username,
        fullName: currentAdmin.fullName,
        avatarUrl: url,
      });
      onAdminUpdated?.({ ...currentAdmin, avatarUrl: url });
      setMessage('تم تحديث صورتك الشخصية بنجاح.');
    } catch (err: any) {
      setError(err?.message || 'تعذر تحديث الصورة الشخصية.');
    } finally {
      setUploadingMyAvatar(false);
    }
  };

  const handleChangePassword = async (e: FormEvent) => {
    e.preventDefault();
    setChangingPw(true);
    setMessage(null);
    setError(null);
    try {
      await apiFetch('/api/admin/change-password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      setCurrentPassword('');
      setNewPassword('');
      setMessage('تم تغيير كلمة المرور الخاصة بك بنجاح.');
    } catch (err: any) {
      setError(err?.message || 'تعذر تغيير كلمة المرور.');
    } finally {
      setChangingPw(false);
    }
  };

  const handleUpdateOwnerCredentials = async (e: FormEvent) => {
    e.preventDefault();
    if (!isOwner) return;
    setSavingOwnerCreds(true);
    setMessage(null);
    setError(null);
    try {
      const res = await apiFetch<{
        ok: boolean;
        admin: AdminUser;
        sessionToken: string;
      }>('/api/admin/owner-credentials', {
        method: 'PUT',
        body: JSON.stringify({
          currentPassword: ownerCurrentPw,
          newUsername: ownerNewUsername.trim(),
          ...(ownerNewPw ? { newPassword: ownerNewPw } : {}),
        }),
      });
      if (res.sessionToken) {
        setAdminSessionToken(res.sessionToken);
      }
      if (res.admin && onAdminUpdated) {
        onAdminUpdated(res.admin);
      }
      setOwnerCurrentPw('');
      setOwnerNewPw('');
      setMessage('تم تحديث بيانات دخول المدير وتحديث جلسة الأمان بنجاح.');
    } catch (err: any) {
      setError(err?.message || 'تعذر تحديث بيانات دخول المدير.');
    } finally {
      setSavingOwnerCreds(false);
    }
  };

  const submitMyGoogleLink = async (
    chosen: { email: string; uid: string; idToken: string },
    secretCode?: string
  ) => {
    const res = await apiFetch<{ ok: boolean; admin: AdminUser }>(
      '/api/admin/my-google-link',
      {
        method: 'PUT',
        body: JSON.stringify({
          idToken: chosen.idToken,
          googleEmail: chosen.email,
          googleUid: chosen.uid,
          ...(secretCode?.trim() ? { securityCode: secretCode.trim() } : {}),
        }),
      }
    );
    setFirebaseIdToken(chosen.idToken);
    if (res.admin && onAdminUpdated) {
      onAdminUpdated(res.admin);
    }
    setPendingGoogleRebind(null);
    setGoogleRebindSecretCode('');
    setMessage(`تم ربط حسابك بنجاح بحساب Google (${chosen.email}).`);
  };

  const handlePickAndRebindWithCodeCheck = async () => {
    setError(null);
    setMessage(null);
    setGoogleRebindBusy(true);
    let chosen: { email: string; uid: string; idToken: string } | null = null;
    try {
      const gRes = await googleAdminGateSignIn();
      chosen = { email: gRes.email, uid: gRes.uid, idToken: gRes.idToken };
      await submitMyGoogleLink(chosen);
    } catch (err: any) {
      if (err instanceof ApiError && err.data?.requiresSecretCode && chosen) {
        setPendingGoogleRebind(chosen);
      }
      const msg = String(err?.message || '');
      if (msg.includes('popup-closed-by-user')) {
        setError('تم إغلاق نافذة اختيار حساب Google قبل إتمام العملية.');
      } else {
        setError(msg || 'تعذر تغيير حساب Google المرتبط.');
      }
    } finally {
      setGoogleRebindBusy(false);
    }
  };

  const handleConfirmPendingGoogleRebind = async (e: FormEvent) => {
    e.preventDefault();
    if (!pendingGoogleRebind) return;
    setError(null);
    setMessage(null);
    setGoogleRebindBusy(true);
    try {
      await submitMyGoogleLink(pendingGoogleRebind, googleRebindSecretCode);
    } catch (err: any) {
      setError(err?.message || 'رمز الدخول الخاص غير صحيح.');
    } finally {
      setGoogleRebindBusy(false);
    }
  };

  const handleCreateBackup = async () => {
    setMessage(null);
    setError(null);
    try {
      await apiFetch('/api/admin/backups', { method: 'POST' });
      setMessage('تم إنشاء نسخة احتياطية جديدة لقاعدة البيانات.');
      await loadBackups();
    } catch (err: any) {
      setError(err?.message || 'تعذر إنشاء النسخة الاحتياطية.');
    }
  };

  const handleDownloadBackup = async (filename: string) => {
    setError(null);
    setDownloadingBackup(filename);
    try {
      await apiDownload(`/api/admin/backups/${encodeURIComponent(filename)}`, filename);
    } catch (err: any) {
      setError(err?.message || 'تعذر تنزيل ملف النسخة الاحتياطية.');
    } finally {
      setDownloadingBackup(null);
    }
  };

  const handleDownloadJsonBackup = async () => {
    setError(null);
    setDownloadingBackup('__json__');
    try {
      const dateStr = new Date().toISOString().slice(0, 10);
      await apiDownload('/api/admin/export/school-json', `نسخة-احتياطية-إعدادية-المنتظر-${dateStr}.json`);
    } catch (err: any) {
      setError(err?.message || 'تعذر تنزيل النسخة الاحتياطية الفورية بصيغة JSON.');
    } finally {
      setDownloadingBackup(null);
    }
  };

  const handleRestoreBackup = async (filename: string) => {
    setMessage(null);
    setError(null);
    try {
      await apiFetch('/api/admin/backups/restore', {
        method: 'POST',
        body: JSON.stringify({ filename }),
      });
      setRestoreConfirm(null);
      setMessage(`تمت استعادة قاعدة البيانات من النسخة (${filename}) بنجاح.`);
      onFullDataRestored?.();
    } catch (err: any) {
      setError(err?.message || 'تعذر استعادة النسخة الاحتياطية.');
    }
  };

  const handleSaveAllDataComplete = async () => {
    setMessage(null);
    setError(null);
    setDownloadingBackup('__complete__');
    try {
      const dateStr = new Date().toISOString().slice(0, 10);
      const targetName = `نسخة-شاملة-كافة-بيانات-المنتظر-${dateStr}.db`;
      await apiDownload('/api/admin/backups/export-complete', targetName);
      setMessage(`تم حفظ جميع بيانات المدرسة بالكامل في الملف (${targetName}).`);
    } catch (err: any) {
      setError(err?.message || 'تعذر حفظ جميع بيانات المدرسة في ملف شامل.');
    } finally {
      setDownloadingBackup(null);
    }
  };

  const handleSelectRestoreFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setMessage(null);
    setError(null);
    setInspectingRestoreFile(true);
    setPendingRestoreUpload(null);
    try {
      const buffer = await file.arrayBuffer();
      const fileBase64 = arrayBufferToBase64(buffer);
      const info = await apiFetch<{
        format: 'encrypted' | 'sqlite';
        filename: string;
        valid: boolean;
        recordCount: number;
        counts: Record<string, number>;
      }>('/api/admin/backups/import-inspect', {
        method: 'POST',
        body: JSON.stringify({
          filename: file.name,
          fileBase64,
        }),
      });
      setPendingRestoreUpload({
        filename: file.name,
        fileBase64,
        passphrase: '',
        format: info.format,
        recordCount: info.recordCount,
        counts: info.counts || {},
      });
    } catch (err: any) {
      setError(err?.message || 'تعذر قراءة الملف المختار. يرجى التأكد من رفع ملف نسخة شاملة صالح (.db).');
    } finally {
      setInspectingRestoreFile(false);
      e.target.value = '';
    }
  };

  const handleConfirmUploadRestore = async () => {
    if (!pendingRestoreUpload) return;
    setMessage(null);
    setError(null);
    setRestoringFromFile(true);
    try {
      const res = await apiFetch<{
        ok: boolean;
        restoredRecordCount: number;
      }>('/api/admin/backups/import-restore', {
        method: 'POST',
        body: JSON.stringify({
          filename: pendingRestoreUpload.filename,
          fileBase64: pendingRestoreUpload.fileBase64,
          passphrase: pendingRestoreUpload.passphrase || undefined,
          confirmed: true,
        }),
      });
      const restoredName = pendingRestoreUpload.filename;
      setPendingRestoreUpload(null);
      await loadBackups();
      onFullDataRestored?.();
      setMessage(
        `تمت استعادة كافة بيانات المدرسة بالكامل من الملف (${restoredName}) بنجاح (${res.restoredRecordCount} سجل)، وعادت جميع البيانات كما كانت.`
      );
    } catch (err: any) {
      setError(err?.message || 'تعذرت استعادة البيانات من الملف المرفوع.');
    } finally {
      setRestoringFromFile(false);
    }
  };

  return (
    <div className="space-y-6">
      {message && (
        <div className="flex items-center gap-2 p-3.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-900 text-sm">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{message}</span>
        </div>
      )}
      {error && (
        <div role="alert" className="p-3.5 rounded-lg bg-red-50 border border-red-200 text-red-800 text-sm">
          {error}
        </div>
      )}

      {/* Owner Only: Complete All-Data Save & Direct File Restore */}
      {isOwner && (
        <section className="bg-white border-2 border-[#1E4E8C]/25 rounded-xl p-5 space-y-4 shadow-xs">
          <div className="flex items-start gap-3">
            <SectionIconBadge icon={ShieldCheck} tone="emerald" size="lg" />
            <div className="space-y-0.5">
              <h3 className="font-display text-base font-bold text-[#0B1F3A]">
                حفظ واستعادة جميع البيانات بالكامل (ملف شامل)
              </h3>
              <p className="text-xs text-slate-600 leading-relaxed">
                يحفظ كافة بيانات المدرسة بدون استثناء (الطلبة، الدرجات، الحضور، الإعدادات، الكادر، الإعلانات، السنوات، الصفوف، والشعب) في ملف واحد مسمى يمكنك رفعه في أي وقت لإرجاع كل شيء كما كان تماماً.
              </p>
            </div>
          </div>

          <div className="flex flex-col gap-3 max-w-xl">
            <button
              type="button"
              disabled={downloadingBackup === '__complete__' || restoringFromFile}
              onClick={() => void handleSaveAllDataComplete()}
              className="group min-h-[48px] w-full inline-flex items-center justify-center gap-2.5 px-5 py-3 bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white text-sm font-extrabold rounded-xl shadow-xs transition-all cursor-pointer disabled:opacity-50"
            >
              <HardDriveDownload className="w-5 h-5 text-[#C59B27] transition-transform duration-200 group-hover:translate-y-0.5" />
              <span>
                {downloadingBackup === '__complete__'
                  ? 'جاري تجهيز وتنزيل الملف الشامل...'
                  : 'حفظ جميع البيانات في ملف مسمى (نسخة شاملة)'}
              </span>
            </button>

            <input
              ref={restoreFileInputRef}
              type="file"
              accept=".db,.almuntadhar.enc"
              onChange={(e) => void handleSelectRestoreFile(e)}
              className="sr-only"
              aria-label="اختيار ملف النسخة الشاملة للاستعادة"
            />
            <button
              type="button"
              disabled={inspectingRestoreFile || restoringFromFile}
              onClick={() => restoreFileInputRef.current?.click()}
              className="group min-h-[48px] w-full inline-flex items-center justify-center gap-2.5 px-5 py-3 bg-amber-50 hover:bg-amber-100 text-[#0B1F3A] border-2 border-[#C59B27] text-sm font-extrabold rounded-xl transition-all cursor-pointer disabled:opacity-50"
            >
              <FolderUp className="w-5 h-5 text-[#9B7514] transition-transform duration-200 group-hover:-translate-y-0.5" />
              <span>
                {inspectingRestoreFile
                  ? 'جاري فحص الملف المرفوع...'
                  : restoringFromFile
                    ? 'جاري استعادة جميع البيانات...'
                    : 'استعادة جميع البيانات من الملف المحفوظ'}
              </span>
            </button>
          </div>

          {pendingRestoreUpload && (
            <div className="p-4 rounded-xl bg-amber-50/90 border border-amber-300 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs sm:text-sm font-bold text-[#0B1F3A]">
                  الملف جاهز للاستعادة: <span dir="ltr" className="font-mono">{pendingRestoreUpload.filename}</span>
                </div>
                <span className="text-xs font-extrabold text-emerald-800 bg-emerald-100 px-2.5 py-1 rounded-md tabular-nums">
                  {pendingRestoreUpload.recordCount} سجل · {pendingRestoreUpload.counts.students ?? 0} طالب · {pendingRestoreUpload.counts.grades ?? 0} درجة
                </span>
              </div>
              <p className="text-xs text-amber-950">
                عند التأكيد سيتم استبدال البيانات الحالية بكافة البيانات المحفوظة في هذا الملف مع أخذ لقطة أمان تلقائية مسبقة.
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={restoringFromFile}
                  onClick={() => void handleConfirmUploadRestore()}
                  className="min-h-[42px] inline-flex items-center gap-2 px-4 py-2 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-extrabold rounded-lg cursor-pointer disabled:opacity-50"
                >
                  <RotateCcw className="w-4 h-4" />
                  <span>{restoringFromFile ? 'جاري الاستعادة...' : 'تأكيد استعادة كافة البيانات الآن'}</span>
                </button>
                <button
                  type="button"
                  disabled={restoringFromFile}
                  onClick={() => setPendingRestoreUpload(null)}
                  className="min-h-[42px] px-4 py-2 bg-white hover:bg-slate-100 border border-slate-300 text-slate-700 text-xs font-bold rounded-lg cursor-pointer"
                >
                  إلغاء
                </button>
              </div>
            </div>
          )}
        </section>
      )}

      {/* School Settings (Hidden for Teachers) */}
      {!isTeacher && (
        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-3">
              <SectionIconBadge icon={SlidersHorizontal} tone="blue" />
              <h3 className="font-display text-base font-bold text-[#0B1F3A]">
                إعدادات المدرسة والهوية الرسمية والكشوف
              </h3>
            </div>
            {canEditSettings && (
              <span
                role="status"
                className={`text-xs font-bold px-2.5 py-1 rounded-md ${
                  settingsAutoState === 'saving'
                    ? 'bg-slate-100 text-slate-700'
                    : settingsAutoState === 'error'
                      ? 'bg-red-50 text-red-700'
                      : 'bg-emerald-50 text-emerald-800'
                }`}
              >
                {settingsAutoState === 'saving'
                  ? 'جاري الحفظ تلقائياً...'
                  : settingsAutoState === 'error'
                    ? 'تعذر الحفظ التلقائي'
                    : 'يتم الحفظ تلقائياً'}
              </span>
            )}
          </div>
          <form onSubmit={(e) => e.preventDefault()} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">اسم المدرسة</label>
                <input
                  type="text"
                  disabled={!canEditSettings}
                  value={formSettings.schoolName}
                  onChange={(e) => setFormSettings({ ...formSettings, schoolName: e.target.value })}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">الترويسة العليا</label>
                <input
                  type="text"
                  disabled={!canEditSettings}
                  value={formSettings.republicHeader}
                  onChange={(e) =>
                    setFormSettings({ ...formSettings, republicHeader: e.target.value })
                  }
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">الوزارة</label>
                <input
                  type="text"
                  disabled={!canEditSettings}
                  value={formSettings.ministryHeader}
                  onChange={(e) =>
                    setFormSettings({ ...formSettings, ministryHeader: e.target.value })
                  }
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">المديرية العامة للتربية</label>
                <input
                  type="text"
                  disabled={!canEditSettings}
                  value={formSettings.directorate}
                  onChange={(e) => setFormSettings({ ...formSettings, directorate: e.target.value })}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">العام الدراسي</label>
                <input
                  type="text"
                  disabled={!canEditSettings}
                  value={formSettings.academicYear}
                  onChange={(e) => setFormSettings({ ...formSettings, academicYear: e.target.value })}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">بيانات الاتصال</label>
                <input
                  type="text"
                  disabled={!canEditSettings}
                  value={formSettings.contactInfo}
                  onChange={(e) => setFormSettings({ ...formSettings, contactInfo: e.target.value })}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">شعار المدرسة (رابط أو رفع من الجهاز)</label>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    dir="ltr"
                    disabled={!canEditSettings}
                    value={formSettings.emblemUrl}
                    onChange={(e) => setFormSettings({ ...formSettings, emblemUrl: e.target.value })}
                    className="flex-1 min-w-0 px-3 py-2 text-xs rounded-lg border border-slate-300 font-mono"
                  />
                  {canEditSettings && (
                    <label className="inline-flex items-center gap-1.5 px-3 py-2 bg-slate-100 hover:bg-slate-200 border border-slate-300 text-[#0B1F3A] text-xs font-bold rounded-lg cursor-pointer whitespace-nowrap shrink-0">
                      <Upload className="w-3.5 h-3.5 text-[#1E4E8C]" />
                      <span>{uploadingEmblem ? 'جاري الرفع...' : 'رفع صورة الشعار'}</span>
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp,image/svg+xml"
                        onChange={handleEmblemUpload}
                        disabled={uploadingEmblem}
                        className="sr-only"
                      />
                    </label>
                  )}
                </div>
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">إعدادات الطباعة</label>
                <input
                  type="text"
                  disabled={!canEditSettings}
                  value={formSettings.printNote}
                  onChange={(e) => setFormSettings({ ...formSettings, printNote: e.target.value })}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300"
                />
              </div>
              <div className="flex items-center gap-4">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">اللون الأساسي</label>
                  <input
                    type="color"
                    disabled={!canEditSettings}
                    value={formSettings.primaryColor}
                    onChange={(e) =>
                      setFormSettings({ ...formSettings, primaryColor: e.target.value })
                    }
                    className="w-14 h-9 rounded border border-slate-300 cursor-pointer"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">اللون الذهبي</label>
                  <input
                    type="color"
                    disabled={!canEditSettings}
                    value={formSettings.accentColor}
                    onChange={(e) =>
                      setFormSettings({ ...formSettings, accentColor: e.target.value })
                    }
                    className="w-14 h-9 rounded border border-slate-300 cursor-pointer"
                  />
                </div>
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                بث التحديثات والمزامنة المباشرة للجميع (البوابة العامة)
              </label>
              <select
                aria-label="بث التحديثات والمزامنة المباشرة للجميع"
                disabled={!canEditSettings}
                value={formSettings.publicSyncMode || 'all_updates'}
                onChange={(e) =>
                  setFormSettings({
                    ...formSettings,
                    publicSyncMode: e.target.value as 'all_updates' | 'published_only' | 'disabled',
                  })
                }
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 bg-white cursor-pointer"
              >
                <option value="all_updates">
                  الجميع يرى كافة تغييرات النتائج والغياب من المستخدمين (موصى به للمتابعة الفورية)
                </option>
                <option value="published_only">
                  إظهار التحديثات المنشورة والمعتمدة فقط في البوابة العامة
                </option>
                <option value="disabled">إخفاء سجل التحديثات عن البوابة العامة</option>
              </select>
              <p className="text-[11px] text-slate-500 mt-1">
                تظهر خلاصة التعديل واسم المستخدم والوقت فقط دون كشف درجات الطلبة السرية غير المنشورة.
              </p>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">تذييل كشوف النتائج</label>
              <textarea
                rows={2}
                disabled={!canEditSettings}
                value={formSettings.footerText}
                onChange={(e) => setFormSettings({ ...formSettings, footerText: e.target.value })}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300"
              />
            </div>

          </form>
        </section>
      )}

      {/* Personal Profile Avatar (Visible in Private Channels Header) */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          {currentAdmin.avatarUrl ? (
            <img
              src={currentAdmin.avatarUrl}
              alt={currentAdmin.fullName}
              className="w-14 h-14 rounded-full object-cover border-2 border-[#C59B27] shrink-0"
            />
          ) : (
            <SectionIconBadge icon={UserCircle2} tone="navy" size="lg" />
          )}
          <div>
            <h3 className="font-display text-base font-bold text-[#0B1F3A]">
              الصورة الشخصية في قنوات المدرسة
            </h3>
            <p className="text-xs text-slate-500">
              تظهر صورتك واسمك الحقيقي ({currentAdmin.fullName}) في رأس قنواتك الخاصة للطلبة.
            </p>
          </div>
        </div>
        <label className="min-h-[42px] inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white text-xs font-bold cursor-pointer">
          <Upload className="w-4 h-4 text-[#C59B27]" />
          <span>{uploadingMyAvatar ? 'جاري الرفع...' : 'رفع / تغيير الصورة الشخصية'}</span>
          <input
            type="file"
            accept="image/*"
            disabled={uploadingMyAvatar}
            onChange={(e) => void handleMyAvatarUpload(e)}
            className="sr-only"
          />
        </label>
      </section>

      {/* Linked Google Account Management (Required & Editable for Manager, Supervisors, Teachers) */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <SectionIconBadge icon={Link2} tone="navy" />
            <div>
              <h3 className="font-display text-base font-bold text-[#0B1F3A]">
                حساب Google المرتبط بالدخول
              </h3>
              <p className="text-xs text-slate-600 mt-0.5">
                {currentAdmin.googleEmail ? (
                  <>
                    الحساب المرتبط حالياً:{' '}
                    <strong dir="ltr" className="font-mono text-[#1E4E8C]">
                      {currentAdmin.googleEmail}
                    </strong>
                  </>
                ) : (
                  <span className="text-amber-800 font-bold">
                    لا يوجد حساب Google مرتبط بعد — يرجى ربط حسابك الآن لإتمام متطلبات الأمان.
                  </span>
                )}
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={googleRebindBusy}
            onClick={() => void handlePickAndRebindWithCodeCheck()}
            className="min-h-[42px] inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white text-xs font-bold cursor-pointer disabled:opacity-50"
          >
            <Link2 className="w-4 h-4 text-[#C59B27]" />
            <span>
              {googleRebindBusy
                ? 'جاري التحقق من Google...'
                : currentAdmin.googleEmail
                  ? 'تغيير حساب Google المرتبط'
                  : 'ربط حساب Google الآن'}
            </span>
          </button>
        </div>

        {pendingGoogleRebind && (
          <form
            onSubmit={handleConfirmPendingGoogleRebind}
            className="p-4 rounded-xl bg-amber-50 border border-amber-300 space-y-3"
          >
            <p className="text-xs font-bold text-amber-950">
              لتغيير الربط من{' '}
              <span dir="ltr" className="font-mono">{currentAdmin.googleEmail}</span> إلى{' '}
              <span dir="ltr" className="font-mono">{pendingGoogleRebind.email}</span>، يرجى إدخال رمز الدخول الخاص:
            </p>
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="relative flex-1 min-w-[220px]">
                <KeyRound className="w-4 h-4 text-amber-700 absolute right-3 top-3 pointer-events-none" />
                <input
                  type="password"
                  dir="ltr"
                  value={googleRebindSecretCode}
                  onChange={(e) => setGoogleRebindSecretCode(e.target.value)}
                  placeholder="أدخل رمز الدخول الخاص"
                  required
                  className="min-h-[42px] w-full pr-9 pl-3 py-2 text-sm font-mono rounded-lg border border-amber-400 bg-white"
                />
              </div>
              <button
                type="submit"
                disabled={googleRebindBusy}
                className="min-h-[42px] px-4 py-2 bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white text-xs font-bold rounded-lg cursor-pointer disabled:opacity-50"
              >
                {googleRebindBusy ? 'جاري التبديل...' : 'تأكيد وتغيير الحساب'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setPendingGoogleRebind(null);
                  setGoogleRebindSecretCode('');
                }}
                className="min-h-[42px] px-3 py-2 bg-white border border-slate-300 text-xs font-bold rounded-lg cursor-pointer"
              >
                إلغاء
              </button>
            </div>
          </form>
        )}
      </section>

      {/* Change Own Password */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex items-center gap-3">
          <SectionIconBadge icon={LockKeyhole} tone="indigo" />
          <h3 className="font-display text-base font-bold text-[#0B1F3A]">تغيير كلمة المرور الخاصة بحسابك</h3>
        </div>
        <form onSubmit={handleChangePassword} className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">كلمة المرور الحالية</label>
            <input
              type="password"
              dir="ltr"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              required
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300"
            />
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">
              كلمة المرور الجديدة (8+ أحرف)
            </label>
            <input
              type="password"
              dir="ltr"
              minLength={8}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              required
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300"
            />
          </div>
          <button
            type="submit"
            disabled={changingPw}
            className="px-4 py-2.5 bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white text-xs font-bold rounded-lg cursor-pointer"
          >
            {changingPw ? 'جاري التحديث...' : 'تحديث كلمة المرور'}
          </button>
        </form>
      </section>

      {/* Owner Only: Update Owner Username & Password */}
      {isOwner && (
        <section className="bg-white border border-[#C59B27]/50 rounded-xl p-5 space-y-4">
          <div className="flex items-center gap-3">
            <SectionIconBadge icon={Crown} tone="gold" />
            <div>
              <h3 className="font-display text-base font-bold text-[#0B1F3A]">
                تعديل بيانات دخول المدير (اسم المستخدم وكلمة المرور)
              </h3>
              <p className="text-xs text-slate-500">
                لا تُعرض بيانات الدخول السرية في أي موضع عام. يمكنك تغيير اسم المستخدم وكلمة المرور للمدير مباشرة من هنا.
              </p>
            </div>
          </div>
          <form onSubmit={handleUpdateOwnerCredentials} className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
            <div>
              <label htmlFor="owner-new-user" className="block text-xs font-bold text-slate-700 mb-1">
                اسم المستخدم الجديد (3+ أحرف)
              </label>
              <input
                id="owner-new-user"
                type="text"
                dir="ltr"
                minLength={3}
                value={ownerNewUsername}
                onChange={(e) => setOwnerNewUsername(e.target.value)}
                required
                className="min-h-[44px] w-full px-3 py-2 text-sm rounded-lg border border-slate-300 font-mono"
              />
            </div>
            <div>
              <label htmlFor="owner-curr-pw" className="block text-xs font-bold text-slate-700 mb-1">
                كلمة المرور الحالية للتحقق
              </label>
              <input
                id="owner-curr-pw"
                type="password"
                dir="ltr"
                value={ownerCurrentPw}
                onChange={(e) => setOwnerCurrentPw(e.target.value)}
                required
                className="min-h-[44px] w-full px-3 py-2 text-sm rounded-lg border border-slate-300"
              />
            </div>
            <div>
              <label htmlFor="owner-new-pw" className="block text-xs font-bold text-slate-700 mb-1">
                كلمة مرور جديدة (اختياري، 8+ أحرف)
              </label>
              <input
                id="owner-new-pw"
                type="password"
                dir="ltr"
                minLength={8}
                value={ownerNewPw}
                onChange={(e) => setOwnerNewPw(e.target.value)}
                placeholder="اتركه فارغاً للإبقاء على الحالية"
                className="min-h-[44px] w-full px-3 py-2 text-sm rounded-lg border border-slate-300"
              />
            </div>
            <button
              type="submit"
              disabled={savingOwnerCreds}
              className="min-h-[44px] px-4 py-2.5 bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white text-xs font-bold rounded-lg cursor-pointer disabled:opacity-50"
            >
              {savingOwnerCreds ? 'جاري التحديث...' : 'حفظ بيانات المدير'}
            </button>
          </form>
        </section>
      )}

      {/* Owner Only: Database Backups & Restore */}
      {isOwner && (
        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <SectionIconBadge icon={DatabaseBackup} tone="navy" />
              <div>
                <h3 className="font-display text-base font-bold text-[#0B1F3A]">
                  سجل النسخ الاحتياطي التلقائي واليدوي والاستعادة (SQLite)
                </h3>
                <p className="text-xs text-slate-500">
                  يقوم النظام بأخذ نسخ احتياطية تلقائية عند حفظ الدرجات أو الإعدادات الحرجة وكل 6 ساعات.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={downloadingBackup === '__json__'}
                onClick={() => void handleDownloadJsonBackup()}
                className="min-h-[44px] inline-flex items-center gap-1.5 px-3.5 py-2 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold rounded-lg cursor-pointer disabled:opacity-50"
              >
                <Download className="w-3.5 h-3.5" />
                <span>{downloadingBackup === '__json__' ? 'جاري التحميل...' : 'تنزيل نسخة احتياطية فورية'}</span>
              </button>
              <button
                type="button"
                onClick={handleCreateBackup}
                className="min-h-[44px] px-4 py-2 bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white text-xs font-bold rounded-lg cursor-pointer"
              >
                إنشاء نسخة قاعدة البيانات
              </button>
            </div>
          </div>

          {restoreConfirm && (
            <div className="p-4 rounded-lg bg-amber-50 border border-amber-300 space-y-2">
              <p className="text-sm font-bold text-amber-950">
                تأكيد استعادة قاعدة البيانات من ({restoreConfirm})؟ سيتم استبدال البيانات الحالية.
              </p>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => handleRestoreBackup(restoreConfirm)}
                  className="px-4 py-1.5 bg-red-700 text-white text-xs font-bold rounded-md cursor-pointer"
                >
                  نعم، استعادة الآن
                </button>
                <button
                  type="button"
                  onClick={() => setRestoreConfirm(null)}
                  className="px-4 py-1.5 bg-white border border-slate-300 text-xs font-bold rounded-md cursor-pointer"
                >
                  إلغاء
                </button>
              </div>
            </div>
          )}

          {backups.length === 0 ? (
            <p className="text-xs text-slate-500">لا توجد نسخ احتياطية محفوظة بعد.</p>
          ) : (
            <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
              {backups.map((b) => {
                const isAuto = b.filename.startsWith('auto-backup-');
                return (
                  <div key={b.filename} className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono font-bold text-[#0B1F3A]">{b.filename}</span>
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-bold border ${
                          isAuto
                            ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                            : 'bg-slate-100 text-slate-700 border-slate-200'
                        }`}
                      >
                        {isAuto ? 'نسخ تلقائي' : 'نسخة يدوية'}
                      </span>
                      <span className="text-slate-500 tabular-nums">
                        {(b.sizeBytes / 1024).toFixed(1)} KB · {b.createdAt.slice(0, 19)}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={downloadingBackup !== null}
                        onClick={() => handleDownloadBackup(b.filename)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 bg-slate-100 hover:bg-slate-200 rounded-md font-bold text-[#0B1F3A] cursor-pointer disabled:opacity-50"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>{downloadingBackup === b.filename ? 'جاري التنزيل...' : 'تنزيل'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setRestoreConfirm(b.filename)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 bg-amber-100 hover:bg-amber-200 rounded-md font-bold text-amber-900 cursor-pointer"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>استعادة</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
