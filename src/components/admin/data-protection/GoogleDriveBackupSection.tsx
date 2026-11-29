import { useState } from 'react';
import {
  CheckCircle2,
  CloudUpload,
  FolderSearch,
  HardDrive,
  Info,
  Link2,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Unlink,
} from 'lucide-react';
import { apiFetch } from '../../../lib/api.ts';
import {
  clearGoogleDriveToken,
  getGoogleDriveStatus,
  googleDriveSeparateAuthSignIn,
} from '../../../lib/firebase.ts';
import {
  STATUS_META,
  type DataProtectionStatusPayload,
  type DriveAccountInfo,
  type DriveBackupItem,
  type DriveFolderInfo,
} from './types.ts';

interface GoogleDriveBackupSectionProps {
  statusPayload: DataProtectionStatusPayload | null;
  onRefreshStatus: () => Promise<void>;
  onStartDriveRestore: (item: DriveBackupItem) => void;
  onNotify: (msg: string) => void;
  onError: (err: string) => void;
}

export function GoogleDriveBackupSection({
  statusPayload,
  onRefreshStatus,
  onStartDriveRestore,
  onNotify,
  onError,
}: GoogleDriveBackupSectionProps) {
  const [busy, setBusy] = useState<string | null>(null);
  const [driveAccount, setDriveAccount] = useState<DriveAccountInfo | null>(null);
  const [driveFolder, setDriveFolder] = useState<DriveFolderInfo | null>(null);
  const [driveBackups, setDriveBackups] = useState<DriveBackupItem[]>([]);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);

  const sessionDrive = getGoogleDriveStatus();
  const driveDest = statusPayload?.destinations.googleDrive;
  const effectiveEmail =
    driveAccount?.emailAddress || sessionDrive.email || driveDest?.connectedEmail || '';
  const effectiveFolderName =
    driveFolder?.name || driveDest?.folderName || statusPayload?.policy.driveFolderName || '';
  const effectiveFolderId = driveFolder?.id || driveDest?.folderId || '';

  const handleConnectDrive = async () => {
    setBusy('connect');
    onError('');
    try {
      const authRes = await googleDriveSeparateAuthSignIn();
      const res = await apiFetch<{
        account: DriveAccountInfo;
        folder: DriveFolderInfo;
        backups: DriveBackupItem[];
      }>('/api/admin/drive-backup/connect', {
        method: 'POST',
        headers: { 'X-Google-Access-Token': authRes.accessToken },
        body: JSON.stringify({
          folderName: statusPayload?.policy.driveFolderName,
        }),
      });
      setDriveAccount(res.account);
      setDriveFolder(res.folder);
      setDriveBackups(res.backups);
      onNotify(
        `تم ربط حساب Google Drive (${res.account.emailAddress}) ومجلد "${res.folder.name}". ${
          res.backups.length > 0
            ? `تم اكتشاف ${res.backups.length} نسخة احتياطية سابقة وجاهزة للاستعادة.`
            : 'المجلد جاهز لاستقبال النسخ الاحتياطية.'
        }`
      );
      await onRefreshStatus();
    } catch (err: any) {
      onError(err?.message || 'تعذر ربط حساب Google للنسخ الاحتياطي.');
    } finally {
      setBusy(null);
    }
  };

  const handleDiscoverBackups = async () => {
    setBusy('discover');
    onError('');
    try {
      let token = getGoogleDriveStatus().token;
      if (!token && !driveDest?.serverRefreshConfigured) {
        const authRes = await googleDriveSeparateAuthSignIn();
        token = authRes.accessToken;
      }
      const res = await apiFetch<{
        account: DriveAccountInfo;
        primaryFolder: DriveFolderInfo | null;
        backups: DriveBackupItem[];
      }>('/api/admin/drive-backup/list', {
        headers: token ? { 'X-Google-Access-Token': token } : undefined,
      });
      setDriveAccount(res.account);
      if (res.primaryFolder) setDriveFolder(res.primaryFolder);
      setDriveBackups(res.backups);
      onNotify(
        res.backups.length > 0
          ? `تم العثور على ${res.backups.length} نسخة احتياطية موثقة في حساب ${res.account.emailAddress}.`
          : `تم فحص حساب ${res.account.emailAddress} بنجاح — لا توجد نسخ سابقة بعد.`
      );
      await onRefreshStatus();
    } catch (err: any) {
      onError(err?.message || 'تعذر فحص النسخ الاحتياطية في Google Drive.');
    } finally {
      setBusy(null);
    }
  };

  const handleUploadNow = async () => {
    setBusy('upload');
    onError('');
    try {
      let token = getGoogleDriveStatus().token;
      if (!token && !driveDest?.serverRefreshConfigured) {
        const authRes = await googleDriveSeparateAuthSignIn();
        token = authRes.accessToken;
      }
      const res = await apiFetch<{ backup?: { filename: string; recordCount: number }; detail?: string }>(
        '/api/admin/drive-backup/upload',
        {
          method: 'POST',
          headers: token ? { 'X-Google-Access-Token': token } : undefined,
          body: JSON.stringify({}),
        }
      );
      onNotify(
        `تم رفع نسخة احتياطية موثقة إلى Google Drive (${res.detail || res.backup?.filename || 'تم التحقق'}).`
      );
      await handleDiscoverBackups();
    } catch (err: any) {
      onError(err?.message || 'فشل رفع النسخة الاحتياطية إلى Google Drive.');
    } finally {
      setBusy(null);
    }
  };

  const handleSafeDisconnect = async () => {
    setBusy('disconnect');
    onError('');
    try {
      await apiFetch('/api/admin/integrations/google_drive/disconnect', {
        method: 'POST',
        body: JSON.stringify({}),
      });
      clearGoogleDriveToken();
      setDriveAccount(null);
      setDriveFolder(null);
      setConfirmDisconnect(false);
      onNotify(
        'تم فصل حساب Google للنسخ الاحتياطي بأمان. لم يتم حذف أي نسخة احتياطية محفوظة داخل Google Drive.'
      );
      await onRefreshStatus();
    } catch (err: any) {
      onError(err?.message || 'تعذر فصل حساب Google Drive.');
    } finally {
      setBusy(null);
    }
  };

  const stMeta = STATUS_META[driveDest?.status || 'auth_required'] || STATUS_META.auth_required;

  return (
    <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <HardDrive className="w-5 h-5 text-[#1E4E8C]" />
            <h3 className="font-display text-base font-extrabold text-[#0B1F3A]">
              4. النسخ الاحتياطي إلى حساب Google Drive الشخصي للمدير
            </h3>
          </div>
          <p className="text-xs text-slate-600 leading-relaxed max-w-3xl">
            يتم حفظ نسخة قاعدة البيانات الموثقة داخل مجلد خاص في حساب Google Drive التابع للمدير باسم{' '}
            <strong className="text-[#0B1F3A]">«{effectiveFolderName}»</strong>، مع التحقق من بصمة MD5 وحجم الملف بعد كل رفع وإمكانية إعادة الاكتشاف والاستعادة لاحقاً عند تغيير الجهاز.
          </p>
        </div>

        <span className={`px-3 py-1 rounded-md border text-xs font-bold shrink-0 ${stMeta.badgeClass}`}>
          {stMeta.label}
        </span>
      </div>

      {/* Clear distinction between Google Sign-In and Drive Backup Authorization */}
      <div className="p-4 rounded-xl bg-blue-50/70 border border-blue-200 flex items-start gap-3 text-xs text-[#0B1F3A]">
        <Info className="w-4 h-4 text-[#1E4E8C] shrink-0 mt-0.5" />
        <div className="space-y-1 leading-relaxed">
          <p className="font-extrabold">
            تمييز مهم بين تسجيل الدخول وصلاحية النسخ الاحتياطي:
          </p>
          <p className="text-slate-700">
            <strong>تسجيل الدخول بحساب Google</strong> مخصص فقط للتحقق من هوية المدير والمشرفين عند فتح البوابة. أما زر{' '}
            <strong>«ربط حساب Google للنسخ الاحتياطي»</strong> هنا فيطلب صلاحية ملفات التطبيق فقط (
            <span dir="ltr" className="font-mono">drive.file</span>
            ) لإنشاء مجلد نسخ المدرسة وحفظ واستعادة ملفاتها دون الوصول إلى بقية ملفاتك الشخصية في Drive.
          </p>
        </div>
      </div>

      {/* Connection Status Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
        <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 space-y-1">
          <span className="text-slate-500 block">حساب Google المرتبط</span>
          <strong dir="ltr" className="font-mono text-[#0B1F3A] block truncate text-right">
            {effectiveEmail || 'غير مرتبط بعد'}
          </strong>
          <span className="text-[11px] text-slate-500 block">
            {sessionDrive.valid
              ? 'تفويض الجلسة نشط الآن'
              : driveDest?.serverRefreshConfigured
                ? 'مفعل بالتجديد الخلفي التلقائي 24/7'
                : 'يلزم تفويض المتصفح عند الرفع أو الفحص'}
          </span>
        </div>

        <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 space-y-1">
          <span className="text-slate-500 block">مجلد النسخ في Drive</span>
          <strong className="text-[#0B1F3A] block truncate">{effectiveFolderName}</strong>
          {effectiveFolderId && (
            <span dir="ltr" className="font-mono text-[10px] text-slate-500 block truncate text-right">
              ID: {effectiveFolderId}
            </span>
          )}
        </div>

        <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 space-y-1">
          <span className="text-slate-500 block">آخر رفع ناجح إلى Drive</span>
          <strong dir="ltr" className="font-mono text-emerald-700 block text-right">
            {driveDest?.lastSuccessAt
              ? driveDest.lastSuccessAt.slice(0, 19).replace('T', ' ')
              : 'لم يُرفع بعد'}
          </strong>
          <span className="text-[11px] text-slate-500 block">
            النسخ المكتشفة: {Math.max(driveBackups.length, driveDest?.driveObjectsCount || 0)}
          </span>
        </div>

        <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 space-y-1">
          <span className="text-slate-500 block">النسخ المجدول القادم</span>
          <strong dir="ltr" className="font-mono text-[#0B1F3A] block text-right">
            {statusPayload?.policy.enabled && statusPayload?.policy.nextScheduledBackupAt
              ? statusPayload.policy.nextScheduledBackupAt.slice(0, 16).replace('T', ' ')
              : 'معطل'}
          </strong>
          <span className="text-[11px] text-slate-500 block">
            {driveDest?.serverRefreshConfigured
              ? 'رفع خلفي آلي على مدار الساعة'
              : 'تلقائي أثناء جلسة المدير + عند نقاط الأمان'}
          </span>
        </div>
      </div>

      {/* Primary Action Buttons */}
      <div className="flex flex-wrap items-center gap-2.5">
        <button
          type="button"
          disabled={busy !== null}
          onClick={() => void handleConnectDrive()}
          className="min-h-[42px] inline-flex items-center gap-2 px-4 py-2 bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white text-xs font-bold rounded-lg cursor-pointer disabled:opacity-50"
        >
          <Link2 className="w-4 h-4 text-[#C59B27]" />
          <span>
            {busy === 'connect'
              ? 'جاري ربط الحساب وفحص المجلد...'
              : effectiveEmail
                ? 'إعادة ربط أو تغيير حساب Google للنسخ'
                : 'ربط حساب Google للنسخ الاحتياطي'}
          </span>
        </button>

        <button
          type="button"
          disabled={busy !== null}
          onClick={() => void handleUploadNow()}
          className="min-h-[42px] inline-flex items-center gap-2 px-4 py-2 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold rounded-lg cursor-pointer disabled:opacity-50"
        >
          <CloudUpload className="w-4 h-4" />
          <span>
            {busy === 'upload' ? 'جاري الرفع والتحقق...' : 'رفع نسخة احتياطية موثقة إلى Drive الآن'}
          </span>
        </button>

        <button
          type="button"
          disabled={busy !== null}
          onClick={() => void handleDiscoverBackups()}
          className="min-h-[42px] inline-flex items-center gap-2 px-4 py-2 bg-slate-100 hover:bg-slate-200 border border-slate-300 text-[#0B1F3A] text-xs font-bold rounded-lg cursor-pointer disabled:opacity-50"
        >
          <FolderSearch className={`w-4 h-4 text-[#1E4E8C] ${busy === 'discover' ? 'animate-pulse' : ''}`} />
          <span>فحص واستكشاف النسخ الموجودة في Drive</span>
        </button>

        {(effectiveEmail || driveDest?.enabled) && !confirmDisconnect && (
          <button
            type="button"
            disabled={busy !== null}
            onClick={() => setConfirmDisconnect(true)}
            className="min-h-[42px] inline-flex items-center gap-1.5 px-3.5 py-2 bg-red-50 hover:bg-red-100 border border-red-200 text-red-700 text-xs font-bold rounded-lg cursor-pointer"
          >
            <Unlink className="w-3.5 h-3.5" />
            <span>فصل الحساب بأمان</span>
          </button>
        )}
      </div>

      {confirmDisconnect && (
        <div className="p-4 rounded-xl bg-amber-50 border border-amber-300 space-y-2.5 text-xs">
          <p className="font-extrabold text-amber-950">
            تأكيد فصل حساب Google للنسخ الاحتياطي بأمان
          </p>
          <p className="text-amber-900">
            سيتم فقط إيقاف التفويض وإزالة بيانات الجلسة من البوابة. لن يتم حذف مجلد المدرسة أو أي نسخة احتياطية محفوظة داخل حساب Google Drive الخاص بك، ويمكنك إعادة ربط الحساب واستعادة النسخ لاحقاً في أي وقت.
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy === 'disconnect'}
              onClick={() => void handleSafeDisconnect()}
              className="px-4 py-2 bg-red-700 hover:bg-red-800 text-white font-bold rounded-lg cursor-pointer"
            >
              تأكيد الفصل الآمن
            </button>
            <button
              type="button"
              onClick={() => setConfirmDisconnect(false)}
              className="px-4 py-2 bg-white border border-slate-300 text-slate-700 font-bold rounded-lg cursor-pointer"
            >
              إلغاء
            </button>
          </div>
        </div>
      )}

      {driveDest?.lastError && driveDest.status !== 'connected' && (
        <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">
          <strong>ملاحظة آخر محاولة:</strong> {driveDest.lastError}
        </div>
      )}

      {/* Discovered / Uploaded Drive Backups Table */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h4 className="text-xs font-extrabold text-[#0B1F3A]">
            النسخ الاحتياطية المتوفرة في Google Drive ({driveBackups.length})
          </h4>
          {driveAccount && (
            <span className="text-[11px] text-slate-500">
              مساحة Drive المستخدمة:{' '}
              {(driveAccount.quotaUsageBytes / (1024 * 1024 * 1024)).toFixed(2)} GB من{' '}
              {driveAccount.quotaLimitBytes
                ? `${(driveAccount.quotaLimitBytes / (1024 * 1024 * 1024)).toFixed(0)} GB`
                : 'غير محدودة'}
            </span>
          )}
        </div>

        {driveBackups.length === 0 ? (
          <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-600 flex items-center justify-between gap-3">
            <span>
              اضغط <strong>«ربط حساب Google للنسخ الاحتياطي»</strong> أو{' '}
              <strong>«فحص واستكشاف النسخ الموجودة في Drive»</strong> لعرض جميع النسخ المحفوظة في مجلد المدرسة على Drive.
            </span>
            <RefreshCw className="w-4 h-4 text-slate-400 shrink-0" />
          </div>
        ) : (
          <div className="space-y-2">
            {driveBackups.map((item) => (
              <div
                key={item.remoteId}
                className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/50 flex flex-wrap items-center justify-between gap-3 text-xs"
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span dir="ltr" className="font-mono font-extrabold text-[#0B1F3A] truncate">
                      {item.name}
                    </span>
                    {item.verifiedMetadata && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200 font-bold text-[11px]">
                        <CheckCircle2 className="w-3 h-3" />
                        موثق (Checksum)
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-600">
                    <span>
                      التاريخ: <span className="font-mono">{item.createdTime.slice(0, 19).replace('T', ' ')}</span>
                    </span>
                    <span className="tabular-nums">
                      الحجم: {(item.sizeBytes / 1024).toFixed(1)} KB
                    </span>
                    {item.recordCount > 0 && (
                      <span className="tabular-nums">
                        السجلات: {item.recordCount} (طلاب: {item.studentCount} · درجات: {item.gradeCount})
                      </span>
                    )}
                    {item.md5Checksum && (
                      <span dir="ltr" className="font-mono">
                        MD5: {item.md5Checksum.slice(0, 12)}...
                      </span>
                    )}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => onStartDriveRestore(item)}
                  className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white text-xs font-bold rounded-lg cursor-pointer shrink-0"
                >
                  <RotateCcw className="w-3.5 h-3.5 text-[#C59B27]" />
                  <span>فحص واستعادة</span>
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Optional 24/7 Server Refresh Token Guidance */}
      <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-700 flex items-start gap-2.5">
        <ShieldCheck className="w-4 h-4 text-[#1E4E8C] shrink-0 mt-0.5" />
        <div>
          <strong>النسخ التلقائي المستقل على الخادم (24/7):</strong> عند استخدام الربط الفوري من المتصفح تتم المزامنة تلقائياً طوال جلسة عمل الإدارة وعند الضغط على الرفع الفوري. أما للرفع التلقائي إلى Google Drive حتى عند إغلاق جميع المتصفحات، أضف بيانات{' '}
          <span dir="ltr" className="font-mono">OAuth Refresh Token</span> في تبويب{' '}
          <strong>«ربط وإدارة الحسابات والخدمات» &gt; Google Drive</strong>.
        </div>
      </div>
    </section>
  );
}
