import { type ChangeEvent, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Cloud,
  FileArchive,
  FolderSearch,
  HardDrive,
  Lock,
  RotateCcw,
  Server,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import { apiFetch } from '../../../lib/api.ts';
import {
  getGoogleDriveStatus,
  googleDriveSeparateAuthSignIn,
} from '../../../lib/firebase.ts';
import {
  TABLE_LABELS,
  type DataProtectionStatusPayload,
  type DriveBackupItem,
  type S3BackupItem,
  type VerifiedBackupRecord,
} from './types.ts';

type WizardSource = 'google_drive' | 's3_storage' | 'local_snapshot' | 'device_file';

export interface RestoreCandidate {
  source: WizardSource;
  id: string;
  label: string;
  sizeBytes: number;
  createdAt: string;
  recordCount?: number;
  sha256Checksum?: string;
}

interface InspectedResult {
  filename: string;
  integrityCheck: string;
  sha256Checksum: string;
  recordCount: number;
  counts: Record<string, number>;
  format?: string;
  schoolName?: string;
  academicYear?: string;
}

interface RestoreWizardSectionProps {
  statusPayload: DataProtectionStatusPayload | null;
  localBackups: VerifiedBackupRecord[];
  preselectedDriveItem: DriveBackupItem | null;
  onClearPreselectedDriveItem: () => void;
  onRestored: () => Promise<void>;
  onGoToOverview: () => void;
  onError: (err: string) => void;
}

const WIZARD_STEPS = [
  { num: 1, label: 'مصدر النسخة' },
  { num: 2, label: 'الحساب والربط' },
  { num: 3, label: 'استعراض النسخ' },
  { num: 4, label: 'تحديد وفحص' },
  { num: 5, label: 'معاينة المحتوى' },
  { num: 6, label: 'التوافق والسلامة' },
  { num: 7, label: 'نسخة ما قبل الاستعادة' },
  { num: 8, label: 'تأكيد المدير' },
  { num: 9, label: 'تنفيذ الاستعادة' },
  { num: 10, label: 'التقرير النهائي' },
  { num: 11, label: 'العودة والتحديث' },
];

export function RestoreWizardSection({
  statusPayload,
  localBackups,
  preselectedDriveItem,
  onClearPreselectedDriveItem,
  onRestored,
  onGoToOverview,
  onError,
}: RestoreWizardSectionProps) {
  const [step, setStep] = useState<number>(1);
  const [source, setSource] = useState<WizardSource>('google_drive');
  const [busy, setBusy] = useState<string | null>(null);

  // Remote candidates
  const [driveItems, setDriveItems] = useState<DriveBackupItem[]>([]);
  const [driveEmail, setDriveEmail] = useState<string>(
    getGoogleDriveStatus().email || statusPayload?.destinations.googleDrive.connectedEmail || ''
  );
  const [s3Items, setS3Items] = useState<S3BackupItem[]>([]);

  // Device upload state
  const [deviceFilename, setDeviceFilename] = useState('');
  const [deviceBase64, setDeviceBase64] = useState('');
  const [passphrase, setPassphrase] = useState('');

  // Selected candidate + inspected verification
  const [selected, setSelected] = useState<RestoreCandidate | null>(null);
  const [inspected, setInspected] = useState<InspectedResult | null>(null);
  const [confirmed, setConfirmed] = useState(false);

  // Final report
  const [restoreReport, setRestoreReport] = useState<{
    preRestoreSnapshot: string;
    restoredRecordCount: number;
    sha256Checksum: string;
    sourceLabel: string;
    filename: string;
  } | null>(null);

  // Handle direct "فحص واستعادة" jump from Google Drive tab
  useEffect(() => {
    if (!preselectedDriveItem) return;
    setSource('google_drive');
    const cand: RestoreCandidate = {
      source: 'google_drive',
      id: preselectedDriveItem.remoteId,
      label: preselectedDriveItem.name,
      sizeBytes: preselectedDriveItem.sizeBytes,
      createdAt: preselectedDriveItem.createdTime,
      recordCount: preselectedDriveItem.recordCount,
      sha256Checksum: preselectedDriveItem.sha256Checksum,
    };
    setSelected(cand);
    setInspected(null);
    setConfirmed(false);
    setRestoreReport(null);
    setStep(4);
    onClearPreselectedDriveItem();
  }, [preselectedDriveItem, onClearPreselectedDriveItem]);

  const handleSelectSource = (nextSource: WizardSource) => {
    setSource(nextSource);
    setSelected(null);
    setInspected(null);
    setConfirmed(false);
    setRestoreReport(null);
    onError('');
    setStep(2);
  };

  // Step 2 -> 3: Connect/verify account & fetch list
  const handleConnectAndFetchList = async () => {
    setBusy('fetch_list');
    onError('');
    try {
      if (source === 'google_drive') {
        let token = getGoogleDriveStatus().token;
        if (!token && !statusPayload?.destinations.googleDrive.serverRefreshConfigured) {
          const authRes = await googleDriveSeparateAuthSignIn();
          token = authRes.accessToken;
          setDriveEmail(authRes.email);
        }
        const res = await apiFetch<{
          account: { emailAddress: string };
          backups: DriveBackupItem[];
        }>('/api/admin/drive-backup/list', {
          headers: token ? { 'X-Google-Access-Token': token } : undefined,
        });
        setDriveEmail(res.account.emailAddress);
        setDriveItems(res.backups);
        setStep(3);
      } else if (source === 's3_storage') {
        const res = await apiFetch<{ objects: S3BackupItem[] }>('/api/admin/storage/s3/list');
        setS3Items(res.objects);
        setStep(3);
      } else {
        setStep(3);
      }
    } catch (err: any) {
      onError(err?.message || 'تعذر الاتصال بمصدر النسخ الاحتياطي أو جلب القائمة.');
    } finally {
      setBusy(null);
    }
  };

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    onError('');
    try {
      const b64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          const raw = String(reader.result || '');
          const idx = raw.indexOf(',');
          resolve(idx !== -1 ? raw.slice(idx + 1) : raw);
        };
        reader.onerror = () => reject(new Error('تعذر قراءة الملف المختار.'));
        reader.readAsDataURL(file);
      });
      setDeviceFilename(file.name);
      setDeviceBase64(b64);
      setSelected({
        source: 'device_file',
        id: file.name,
        label: file.name,
        sizeBytes: file.size,
        createdAt: new Date(file.lastModified).toISOString(),
      });
      setInspected(null);
      setStep(4);
    } catch (err: any) {
      onError(err?.message || 'تعذر قراءة الملف.');
    } finally {
      e.target.value = '';
    }
  };

  // Step 4 -> 5 & 6: Download/read & inspect + verify compatibility
  const handleInspectSelected = async () => {
    if (!selected) return;
    setBusy('inspect');
    onError('');
    try {
      let info: InspectedResult;
      if (selected.source === 'google_drive') {
        let token = getGoogleDriveStatus().token;
        if (!token && !statusPayload?.destinations.googleDrive.serverRefreshConfigured) {
          const authRes = await googleDriveSeparateAuthSignIn();
          token = authRes.accessToken;
        }
        const res = await apiFetch<{ inspected: InspectedResult }>(
          '/api/admin/drive-backup/inspect',
          {
            method: 'POST',
            headers: token ? { 'X-Google-Access-Token': token } : undefined,
            body: JSON.stringify({ fileId: selected.id, passphrase }),
          }
        );
        info = res.inspected;
      } else if (selected.source === 's3_storage') {
        const res = await apiFetch<{ inspected: InspectedResult }>(
          '/api/admin/storage/s3/inspect',
          {
            method: 'POST',
            body: JSON.stringify({ key: selected.id, passphrase }),
          }
        );
        info = res.inspected;
      } else if (selected.source === 'local_snapshot') {
        info = await apiFetch<InspectedResult>('/api/admin/backups/inspect', {
          method: 'POST',
          body: JSON.stringify({ filename: selected.id }),
        });
      } else {
        info = await apiFetch<InspectedResult>('/api/admin/backups/import-inspect', {
          method: 'POST',
          body: JSON.stringify({
            filename: deviceFilename,
            fileBase64: deviceBase64,
            passphrase,
          }),
        });
      }
      setInspected(info);
      setStep(5);
    } catch (err: any) {
      onError(err?.message || 'فشل فحص النسخة الاحتياطية أو التحقق من توافقها.');
    } finally {
      setBusy(null);
    }
  };

  // Step 9: Atomic restore execution
  const handleExecuteAtomicRestore = async () => {
    if (!selected || !inspected || !confirmed) return;
    setStep(9);
    setBusy('restore');
    onError('');
    try {
      let result: {
        preRestoreSnapshot: string;
        restoredRecordCount: number;
        sha256Checksum: string;
      };
      if (selected.source === 'google_drive') {
        let token = getGoogleDriveStatus().token;
        if (!token && !statusPayload?.destinations.googleDrive.serverRefreshConfigured) {
          const authRes = await googleDriveSeparateAuthSignIn();
          token = authRes.accessToken;
        }
        result = await apiFetch('/api/admin/drive-backup/restore', {
          method: 'POST',
          headers: token ? { 'X-Google-Access-Token': token } : undefined,
          body: JSON.stringify({
            fileId: selected.id,
            passphrase,
            confirmed: true,
          }),
        });
      } else if (selected.source === 's3_storage') {
        result = await apiFetch('/api/admin/storage/s3/restore', {
          method: 'POST',
          body: JSON.stringify({
            key: selected.id,
            passphrase,
            confirmed: true,
          }),
        });
      } else if (selected.source === 'local_snapshot') {
        result = await apiFetch('/api/admin/backups/import-restore', {
          method: 'POST',
          body: JSON.stringify({
            filename: selected.id,
            confirmed: true,
          }),
        });
      } else {
        result = await apiFetch('/api/admin/backups/import-restore', {
          method: 'POST',
          body: JSON.stringify({
            filename: deviceFilename,
            fileBase64: deviceBase64,
            passphrase,
            confirmed: true,
          }),
        });
      }

      const sourceNames: Record<WizardSource, string> = {
        google_drive: 'حساب Google Drive',
        s3_storage: 'التخزين السحابي المستقل (S3/R2/GCS/B2)',
        local_snapshot: 'نسخة موثقة على الخادم',
        device_file: 'ملف محلي مرفوع من الجهاز',
      };

      setRestoreReport({
        preRestoreSnapshot: result.preRestoreSnapshot,
        restoredRecordCount: result.restoredRecordCount,
        sha256Checksum: result.sha256Checksum,
        sourceLabel: sourceNames[selected.source],
        filename: inspected.filename,
      });
      setStep(10);
      await onRestored();
    } catch (err: any) {
      setStep(8);
      onError(err?.message || 'فشلت عملية الاستعادة الآمنة. بقيت البيانات الحالية سليمة كما هي.');
    } finally {
      setBusy(null);
    }
  };

  const verifiedLocalList = localBackups.filter(
    (b) => b.integrityStatus === 'verified' && b.fileExists
  );
  const currentCounts = statusPayload?.database.counts || {};

  return (
    <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-center gap-2">
          <RotateCcw className="w-5 h-5 text-[#1E4E8C]" />
          <div>
            <h3 className="font-display text-base font-extrabold text-[#0B1F3A]">
              7. «استعادة بيانات المدرسة» — معالج الاستعادة الموجّه (11 خطوة آمنة)
            </h3>
            <p className="text-xs text-slate-600">
              يضمن فحص سلامة النسخة وتوافق الجداول وإنشاء لقطة أمان إجبارية قبل الاستعادة، ولا يستبدل البيانات الحالية دون موافقة صريحة من المدير.
            </p>
          </div>
        </div>

        {step > 1 && step < 10 && (
          <button
            type="button"
            onClick={() => {
              setStep(1);
              setSelected(null);
              setInspected(null);
              setConfirmed(false);
            }}
            className="text-xs font-bold text-[#1E4E8C] hover:text-[#0B1F3A] cursor-pointer"
          >
            البدء من جديد
          </button>
        )}
      </div>

      {/* 11-Step Progress Rail */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2 text-[11px]">
        {WIZARD_STEPS.map((st) => {
          const isDone = step > st.num;
          const isCurrent = step === st.num;
          return (
            <div
              key={st.num}
              className={`px-2.5 py-2 rounded-lg border flex items-center gap-2 font-bold ${
                isCurrent
                  ? 'bg-[#0B1F3A] text-white border-[#0B1F3A]'
                  : isDone
                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                    : 'bg-slate-50 text-slate-500 border-slate-200'
              }`}
            >
              <span
                className={`w-5 h-5 rounded flex items-center justify-center shrink-0 font-mono text-[10px] ${
                  isCurrent
                    ? 'bg-[#C59B27] text-[#0B1F3A]'
                    : isDone
                      ? 'bg-emerald-600 text-white'
                      : 'bg-slate-200 text-slate-700'
                }`}
              >
                {st.num}
              </span>
              <span className="leading-snug">{st.label}</span>
            </div>
          );
        })}
      </div>

      {/* STEP 1: Choose Source */}
      {step === 1 && (
        <div className="space-y-3">
          <h4 className="text-xs font-extrabold text-[#0B1F3A]">
            الخطوة 1: اختر مصدر النسخة الاحتياطية المطلوب استعادتها
          </h4>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <button
              type="button"
              onClick={() => handleSelectSource('google_drive')}
              className="p-4 rounded-xl border-2 border-slate-200 hover:border-[#1E4E8C] bg-slate-50/60 text-right space-y-1.5 cursor-pointer transition-colors"
            >
              <div className="flex items-center gap-2 font-extrabold text-sm text-[#0B1F3A]">
                <HardDrive className="w-4 h-4 text-[#1E4E8C]" />
                <span>الاستعادة من حساب Google Drive</span>
              </div>
              <p className="text-slate-600">
                موصى به عند تغيير الجهاز أو إعادة تشغيل الخادم: يبحث تلقائياً في مجلد نسخ المدرسة.
              </p>
            </button>

            <button
              type="button"
              onClick={() => handleSelectSource('s3_storage')}
              className="p-4 rounded-xl border-2 border-slate-200 hover:border-[#1E4E8C] bg-slate-50/60 text-right space-y-1.5 cursor-pointer transition-colors"
            >
              <div className="flex items-center gap-2 font-extrabold text-sm text-[#0B1F3A]">
                <Cloud className="w-4 h-4 text-[#1E4E8C]" />
                <span>التخزين السحابي المستقل (GCS / R2 / S3 / B2)</span>
              </div>
              <p className="text-slate-600">
                جلب النسخ المحفوظة في حاوية التخزين السحابي الخارجية وفحصها قبل الاستعادة.
              </p>
            </button>

            <button
              type="button"
              onClick={() => handleSelectSource('local_snapshot')}
              className="p-4 rounded-xl border-2 border-slate-200 hover:border-[#1E4E8C] bg-slate-50/60 text-right space-y-1.5 cursor-pointer transition-colors"
            >
              <div className="flex items-center gap-2 font-extrabold text-sm text-[#0B1F3A]">
                <Server className="w-4 h-4 text-[#1E4E8C]" />
                <span>النسخ الموثقة على الخادم ({verifiedLocalList.length})</span>
              </div>
              <p className="text-slate-600">
                التراجع الفوري إلى أي نسخة تلقائية أو نقطة أمان محفوظة في مجلد backups/.
              </p>
            </button>

            <button
              type="button"
              onClick={() => handleSelectSource('device_file')}
              className="p-4 rounded-xl border-2 border-slate-200 hover:border-[#1E4E8C] bg-slate-50/60 text-right space-y-1.5 cursor-pointer transition-colors"
            >
              <div className="flex items-center gap-2 font-extrabold text-sm text-[#0B1F3A]">
                <FileArchive className="w-4 h-4 text-[#C59B27]" />
                <span>رفع ملف من الهاتف أو الكمبيوتر (.almuntadhar.enc / .db)</span>
              </div>
              <p className="text-slate-600">
                استعادة نسخة مشفرة أو قاعدة SQLite محفوظة محلياً على جهاز المدير.
              </p>
            </button>
          </div>
        </div>
      )}

      {/* STEP 2: Verify Account / Connection */}
      {step === 2 && (
        <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/60 space-y-4 text-xs">
          <h4 className="font-extrabold text-sm text-[#0B1F3A]">
            الخطوة 2: التحقق من الحساب أو مصدر النسخة المختار
          </h4>

          {source === 'google_drive' && (
            <div className="space-y-3">
              <p className="text-slate-700">
                سيتم التحقق من تفويض حساب Google Drive الخاص بمدير المدرسة والبحث عن مجلد{' '}
                <strong>«{statusPayload?.policy.driveFolderName}»</strong> وقائمة النسخ المتوفرة بداخله.
              </p>
              {driveEmail && (
                <p className="text-emerald-800 font-bold">
                  الحساب المعروف حالياً: <span dir="ltr" className="font-mono">{driveEmail}</span>
                </p>
              )}
              <button
                type="button"
                disabled={busy === 'fetch_list'}
                onClick={() => void handleConnectAndFetchList()}
                className="min-h-[42px] inline-flex items-center gap-2 px-4 py-2 bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white font-bold rounded-lg cursor-pointer"
              >
                <FolderSearch className="w-4 h-4 text-[#C59B27]" />
                <span>
                  {busy === 'fetch_list'
                    ? 'جاري التحقق وجلب النسخ من Drive...'
                    : 'الاتصال بحساب Google واستعراض النسخ (الخطوة 3)'}
                </span>
              </button>
            </div>
          )}

          {source === 's3_storage' && (
            <div className="space-y-3">
              <p className="text-slate-700">
                سيتم الاتصال بمنفذ التخزين السحابي المُعد (
                <span dir="ltr" className="font-mono">
                  {statusPayload?.destinations.s3Storage.bucket || 'غير مُعد'}
                </span>
                ) وجلب قائمة النسخ المرفوعة.
              </p>
              <button
                type="button"
                disabled={busy === 'fetch_list'}
                onClick={() => void handleConnectAndFetchList()}
                className="min-h-[42px] inline-flex items-center gap-2 px-4 py-2 bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white font-bold rounded-lg cursor-pointer"
              >
                <Cloud className="w-4 h-4 text-[#C59B27]" />
                <span>
                  {busy === 'fetch_list'
                    ? 'جاري قراءة حاوية التخزين السحابي...'
                    : 'جلب قائمة النسخ السحابية (الخطوة 3)'}
                </span>
              </button>
            </div>
          )}

          {source === 'local_snapshot' && (
            <div className="space-y-3">
              <p className="text-slate-700">
                توجد حالياً <strong>{verifiedLocalList.length}</strong> نسخة احتياطية سليمة وموثقة ببصمة SHA-256 على الخادم.
              </p>
              <button
                type="button"
                onClick={() => setStep(3)}
                className="min-h-[40px] px-4 py-2 bg-[#0B1F3A] text-white font-bold rounded-lg cursor-pointer"
              >
                متابعة لعرض النسخ المتوفرة (الخطوة 3)
              </button>
            </div>
          )}

          {source === 'device_file' && (
            <div className="space-y-3">
              <p className="text-slate-700">
                اختر ملف <span dir="ltr" className="font-mono">.almuntadhar.enc</span> المشفر أو ملف{' '}
                <span dir="ltr" className="font-mono">.db</span> من جهازك.
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-[#0B1F3A] mb-1">
                    كلمة مرور فك التشفير (إن كان الملف مشفراً .enc)
                  </label>
                  <input
                    type="password"
                    dir="ltr"
                    value={passphrase}
                    onChange={(e) => setPassphrase(e.target.value)}
                    placeholder="اتركه فارغاً لملفات .db"
                    className="min-h-[42px] w-full px-3 py-2 rounded-lg border border-slate-300 bg-white"
                  />
                </div>
                <div className="flex items-end">
                  <label className="min-h-[42px] w-full flex items-center justify-center gap-2 px-4 py-2 bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white font-bold rounded-lg cursor-pointer">
                    <Upload className="w-4 h-4 text-[#C59B27]" />
                    <span>{deviceFilename || 'اختيار ملف النسخة من الجهاز'}</span>
                    <input type="file" accept=".enc,.db" onChange={handleFileChange} className="sr-only" />
                  </label>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* STEP 3: Browse Available Backups */}
      {step === 3 && (
        <div className="space-y-3 text-xs">
          <div className="flex items-center justify-between gap-2">
            <h4 className="font-extrabold text-sm text-[#0B1F3A]">
              الخطوة 3: استعراض النسخ الاحتياطية المتوفرة
            </h4>
            <button
              type="button"
              onClick={() => setStep(2)}
              className="text-xs font-bold text-[#1E4E8C] cursor-pointer"
            >
              إعادة جلب القائمة
            </button>
          </div>

          {source === 'google_drive' && (
            <div className="space-y-2">
              {driveItems.length === 0 ? (
                <p className="p-4 rounded-lg bg-amber-50 border border-amber-200 text-amber-900">
                  لم يُعثر على ملفات نسخ احتياطية داخل مجلد المدرسة في حساب Google Drive هذا.
                </p>
              ) : (
                driveItems.map((item) => (
                  <div
                    key={item.remoteId}
                    className="p-3.5 rounded-xl border border-slate-200 flex flex-wrap items-center justify-between gap-3 bg-slate-50/40"
                  >
                    <div className="space-y-0.5">
                      <p dir="ltr" className="font-mono font-bold text-[#0B1F3A]">
                        {item.name}
                      </p>
                      <p className="text-slate-600 tabular-nums">
                        {item.createdTime.slice(0, 19).replace('T', ' ')} · {(item.sizeBytes / 1024).toFixed(1)} KB
                        {item.recordCount > 0 ? ` · ${item.recordCount} سجل` : ''}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setSelected({
                          source: 'google_drive',
                          id: item.remoteId,
                          label: item.name,
                          sizeBytes: item.sizeBytes,
                          createdAt: item.createdTime,
                          recordCount: item.recordCount,
                          sha256Checksum: item.sha256Checksum,
                        });
                        setInspected(null);
                        setStep(4);
                      }}
                      className="px-4 py-2 bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white font-bold rounded-lg cursor-pointer"
                    >
                      تحديد للفحص (الخطوة 4)
                    </button>
                  </div>
                ))
              )}
            </div>
          )}

          {source === 's3_storage' && (
            <div className="space-y-2">
              {s3Items.length === 0 ? (
                <p className="p-4 rounded-lg bg-amber-50 border border-amber-200 text-amber-900">
                  الحاوية السحابية لا تحتوي على ملفات نسخ احتياطية حالياً.
                </p>
              ) : (
                s3Items.map((item) => (
                  <div
                    key={item.key}
                    className="p-3.5 rounded-xl border border-slate-200 flex flex-wrap items-center justify-between gap-3 bg-slate-50/40"
                  >
                    <div className="space-y-0.5">
                      <p dir="ltr" className="font-mono font-bold text-[#0B1F3A]">
                        {item.filename}
                      </p>
                      <p className="text-slate-600 tabular-nums">
                        {item.lastModified.slice(0, 19).replace('T', ' ')} · {(item.sizeBytes / 1024).toFixed(1)} KB
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setSelected({
                          source: 's3_storage',
                          id: item.key,
                          label: item.filename,
                          sizeBytes: item.sizeBytes,
                          createdAt: item.lastModified,
                        });
                        setInspected(null);
                        setStep(4);
                      }}
                      className="px-4 py-2 bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white font-bold rounded-lg cursor-pointer"
                    >
                      تحديد للفحص (الخطوة 4)
                    </button>
                  </div>
                ))
              )}
            </div>
          )}

          {source === 'local_snapshot' && (
            <div className="space-y-2">
              {verifiedLocalList.map((b) => (
                <div
                  key={b.backupId}
                  className="p-3.5 rounded-xl border border-slate-200 flex flex-wrap items-center justify-between gap-3 bg-slate-50/40"
                >
                  <div className="space-y-0.5">
                    <p dir="ltr" className="font-mono font-bold text-[#0B1F3A]">
                      {b.filename}
                    </p>
                    <p className="text-slate-600 tabular-nums">
                      {b.createdAt.slice(0, 19).replace('T', ' ')} · {(b.sizeBytes / 1024).toFixed(1)} KB ·{' '}
                      {b.recordCount} سجل
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setSelected({
                        source: 'local_snapshot',
                        id: b.filename,
                        label: b.filename,
                        sizeBytes: b.sizeBytes,
                        createdAt: b.createdAt,
                        recordCount: b.recordCount,
                        sha256Checksum: b.sha256Checksum,
                      });
                      setInspected(null);
                      setStep(4);
                    }}
                    className="px-4 py-2 bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white font-bold rounded-lg cursor-pointer"
                  >
                    تحديد للفحص (الخطوة 4)
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* STEP 4: Selected Candidate & Inspect */}
      {step === 4 && selected && (
        <div className="p-4 rounded-xl border border-slate-200 bg-slate-50 space-y-4 text-xs">
          <h4 className="font-extrabold text-sm text-[#0B1F3A]">
            الخطوة 4: فحص النسخة المحددة والتحقق من سلامتها قبل الاستعادة
          </h4>
          <div className="p-3 rounded-lg bg-white border border-slate-200 space-y-1">
            <p>
              <strong>الملف المختار:</strong>{' '}
              <span dir="ltr" className="font-mono">
                {selected.label}
              </span>
            </p>
            <p className="text-slate-600 tabular-nums">
              الحجم: {(selected.sizeBytes / 1024).toFixed(1)} KB · التاريخ: {selected.createdAt.slice(0, 19).replace('T', ' ')}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy === 'inspect'}
              onClick={() => void handleInspectSelected()}
              className="min-h-[42px] inline-flex items-center gap-2 px-5 py-2 bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white font-bold rounded-lg cursor-pointer disabled:opacity-50"
            >
              <ShieldCheck className="w-4 h-4 text-[#C59B27]" />
              <span>
                {busy === 'inspect'
                  ? 'جاري التحميل وفحص السلامة (PRAGMA integrity_check)...'
                  : 'تنزيل وفحص محتويات النسخة الآن (الخطوة 5 و 6)'}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setStep(source === 'device_file' ? 2 : 3)}
              className="min-h-[42px] px-4 py-2 bg-white border border-slate-300 text-slate-700 font-bold rounded-lg cursor-pointer"
            >
              اختيار نسخة أخرى
            </button>
          </div>
        </div>
      )}

      {/* STEPS 5, 6, 7, 8: Preview Contents + Compatibility + Pre-restore Safety + Explicit Confirmation */}
      {step >= 5 && step <= 8 && inspected && (
        <div className="space-y-4 text-xs">
          {/* Step 5: Preview & Compare */}
          <div className="p-4 rounded-xl border border-emerald-300 bg-emerald-50/50 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="font-extrabold text-sm text-emerald-950">
                الخطوة 5 و 6: معاينة المحتوى والتحقق من التوافق والسلامة
              </h4>
              <span className="px-2.5 py-0.5 rounded bg-emerald-700 text-white font-bold">
                فحص السلامة: {inspected.integrityCheck.toUpperCase()} ✓
              </span>
            </div>
            <p dir="ltr" className="font-mono text-[11px] text-slate-700 break-all">
              SHA-256: {inspected.sha256Checksum}
            </p>

            <div className="overflow-x-auto border border-emerald-200 rounded-lg bg-white">
              <table className="w-full text-xs text-center border-collapse">
                <thead className="bg-slate-100 text-[#0B1F3A]">
                  <tr>
                    <th className="p-2.5">الجدول الدراسي</th>
                    <th className="p-2.5">في النسخة المختارة للاستعادة</th>
                    <th className="p-2.5">في القاعدة الحالية الآن</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {Object.entries(inspected.counts).map(([tbl, countInBackup]) => (
                    <tr key={tbl}>
                      <td className="p-2.5 font-bold text-[#0B1F3A]">{TABLE_LABELS[tbl] || tbl}</td>
                      <td className="p-2.5 font-mono font-extrabold text-emerald-800 tabular-nums">
                        {countInBackup}
                      </td>
                      <td className="p-2.5 font-mono text-slate-600 tabular-nums">
                        {currentCounts[tbl] ?? 0}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {step === 5 && (
              <button
                type="button"
                onClick={() => setStep(7)}
                className="min-h-[40px] px-4 py-2 bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white font-bold rounded-lg cursor-pointer"
              >
                متابعة — توافق الجداول مؤكد (الخطوة 7 و 8)
              </button>
            )}
          </div>

          {/* Step 7 & 8: Pre-restore Safety Snapshot + Explicit Admin Confirmation */}
          {step >= 7 && (
            <div className="p-4 rounded-xl border-2 border-amber-300 bg-amber-50 space-y-3">
              <div className="flex items-start gap-2.5">
                <Lock className="w-5 h-5 text-amber-800 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <h4 className="font-extrabold text-sm text-amber-950">
                    الخطوة 7 و 8: ضمان لقطة الأمان المسبقة والتأكيد الصريح للاستعادة
                  </h4>
                  <p className="text-amber-900 leading-relaxed">
                    قبل أي تعديل على البيانات الحالية، سينشئ الخادم تلقائياً نسخة أمان كاملة لقاعدة البيانات الحالية باسم{' '}
                    <span dir="ltr" className="font-mono font-bold">pre-restore-*.db</span> ويمكنك الرجوع إليها في أي وقت.
                  </p>
                </div>
              </div>

              <label className="flex items-start gap-2.5 p-3 rounded-lg bg-white border border-amber-300 cursor-pointer font-bold text-[#0B1F3A]">
                <input
                  type="checkbox"
                  checked={confirmed}
                  onChange={(e) => {
                    setConfirmed(e.target.checked);
                    setStep(e.target.checked ? 8 : 7);
                  }}
                />
                <span>
                  أؤكد أنني راجعت بيانات النسخة أعلاه وأوافق على استعادة بيانات المدرسة مع حفظ لقطة أمان مسبقة للبيانات الحالية.
                </span>
              </label>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={!confirmed || busy === 'restore'}
                  onClick={() => void handleExecuteAtomicRestore()}
                  className="min-h-[42px] inline-flex items-center gap-2 px-5 py-2 bg-red-700 hover:bg-red-800 text-white font-bold rounded-lg cursor-pointer disabled:opacity-40"
                >
                  <RotateCcw className="w-4 h-4" />
                  <span>تنفيذ الاستعادة الآمنة الآن (الخطوة 9)</span>
                </button>
                <button
                  type="button"
                  onClick={() => setStep(1)}
                  className="min-h-[42px] px-4 py-2 bg-white border border-slate-300 text-slate-700 font-bold rounded-lg cursor-pointer"
                >
                  إلغاء العملية
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* STEP 9: Running Atomic Restore */}
      {step === 9 && (
        <div className="p-6 rounded-xl border border-blue-200 bg-blue-50 text-center space-y-2 text-xs">
          <AlertTriangle className="w-6 h-6 text-[#1E4E8C] mx-auto animate-pulse" />
          <p className="font-extrabold text-sm text-[#0B1F3A]">
            الخطوة 9: جاري أخذ لقطة الأمان المسبقة وتنفيذ الاستعادة الذرية والتحقق من قاعدة البيانات...
          </p>
          <p className="text-slate-600">يرجى عدم إغلاق هذه الصفحة حتى يكتمل الفحص النهائي.</p>
        </div>
      )}

      {/* STEPS 10 & 11: Final Outcome Report + Return to Dashboard */}
      {step >= 10 && restoreReport && (
        <div className="p-5 rounded-xl border-2 border-emerald-400 bg-emerald-50 space-y-4 text-xs">
          <div className="flex items-center gap-2.5 text-emerald-900">
            <CheckCircle2 className="w-6 h-6 text-emerald-700 shrink-0" />
            <div>
              <h4 className="font-extrabold text-base">
                الخطوة 10: اكتملت عملية استعادة بيانات المدرسة بنجاح وتم التحقق من سلامة القاعدة
              </h4>
              <p className="text-emerald-800">
                جميع البيانات والسجلات نشطة الآن ومتزامنة في لوحة الإدارة وبوابة النتائج.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-white p-3.5 rounded-lg border border-emerald-200">
            <div>
              <span className="text-slate-500 block">المصدر والملف المستعاد</span>
              <strong className="text-[#0B1F3A]">{restoreReport.sourceLabel}</strong>
              <span dir="ltr" className="font-mono text-[11px] block text-slate-600">
                {restoreReport.filename}
              </span>
            </div>
            <div>
              <span className="text-slate-500 block">عدد السجلات المستعادة ولقطة الأمان المسبقة</span>
              <strong className="text-emerald-700 tabular-nums block">
                {restoreReport.restoredRecordCount} سجل مستعاد وموثق
              </strong>
              <span dir="ltr" className="font-mono text-[11px] text-slate-600 block">
                لقطة ما قبل الاستعادة: {restoreReport.preRestoreSnapshot}
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              setStep(11);
              onGoToOverview();
            }}
            className="min-h-[42px] inline-flex items-center gap-2 px-5 py-2 bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white font-bold rounded-lg cursor-pointer"
          >
            <ArrowRight className="w-4 h-4 text-[#C59B27]" />
            <span>الخطوة 11: العودة إلى نظرة عامة على البيانات وتحديث الجداول</span>
          </button>
        </div>
      )}
    </section>
  );
}
