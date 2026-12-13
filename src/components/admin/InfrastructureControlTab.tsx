import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ChangeEvent,
  type FormEvent,
} from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  CalendarClock,
  CheckCircle2,
  FileJson,
  ClipboardList,
  Cloud,
  CloudUpload,
  Database,
  Download,
  FileArchive,
  HardDrive,
  History,
  KeyRound,
  LayoutGrid,
  Lock,
  PlugZap,
  RefreshCw,
  RotateCcw,
  ScrollText,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Trash2,
  Upload,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { apiDownload, apiFetch, downloadBinaryFile, getFirebaseIdToken } from '../../lib/api.ts';
import {
  getGoogleDriveStatus,
  getGoogleWorkspaceToken,
  googleAdminGateSignIn,
  googleDriveBackupSignIn,
} from '../../lib/firebase.ts';
import {
  loadBrowserRecoveryMirror,
  type BrowserRecoveryMirror,
} from '../../lib/localRecoveryVault.ts';
import {
  discardOfflineMutation,
  flushOfflineQueue,
  getLastCloudSyncAt,
  listOfflineQueue,
  retryOfflineMutation,
  subscribeOfflineQueue,
  type OfflineMutationItem,
} from '../../lib/offlineSync.ts';
import type { AdminUser, AuditLog } from '../../types/school.ts';
import { AutoBackupSettingsSection } from './data-protection/AutoBackupSettingsSection.tsx';
import { GoogleDriveBackupSection } from './data-protection/GoogleDriveBackupSection.tsx';
import { RestoreWizardSection } from './data-protection/RestoreWizardSection.tsx';
import {
  DESTINATION_LABELS,
  SOURCE_LABELS,
  STATUS_META,
  TABLE_LABELS,
  type BackupDestinationId,
  type BackupPolicy,
  type DataProtectionStatusPayload,
  type DriveBackupItem,
  type GoogleAuthStatusPayload,
  type IntegrationServiceView,
  type RecoveryHistoryEntry,
  type S3BackupItem,
  type SecurityOverviewPayload,
  type SystemHealthPayload,
  type VerifiedBackupRecord,
} from './data-protection/types.ts';

type InfraSectionKey =
  | 'overview'
  | 'db'
  | 'cloud_backups'
  | 'google_drive'
  | 'cloud_storage'
  | 'local_backups'
  | 'recovery'
  | 'backup_history'
  | 'recovery_history'
  | 'auto_settings'
  | 'accounts_services'
  | 'sync_protection';

interface InfrastructureControlTabProps {
  currentAdmin: AdminUser;
  onDataRestored?: () => void;
}

const SECTIONS: Array<{ key: InfraSectionKey; label: string; icon: typeof Database; ownerOnly?: boolean }> = [
  { key: 'overview', label: '1. نظرة عامة على البيانات', icon: LayoutGrid },
  { key: 'db', label: '2. قاعدة البيانات الأساسية', icon: Database, ownerOnly: true },
  { key: 'cloud_backups', label: '3. النسخ الاحتياطي السحابي', icon: CloudUpload, ownerOnly: true },
  { key: 'google_drive', label: '4. النسخ الاحتياطي إلى Google Drive', icon: HardDrive, ownerOnly: true },
  { key: 'cloud_storage', label: '5. منافذ التخزين السحابي الإضافية', icon: Cloud, ownerOnly: true },
  { key: 'local_backups', label: '6. النسخ المحلي (الهاتف / الكمبيوتر)', icon: Smartphone, ownerOnly: true },
  { key: 'recovery', label: '7. استعادة البيانات (معالج موجّه)', icon: RotateCcw, ownerOnly: true },
  { key: 'backup_history', label: '8. سجل النسخ الاحتياطية', icon: FileArchive, ownerOnly: true },
  { key: 'recovery_history', label: '9. سجل عمليات الاستعادة', icon: History, ownerOnly: true },
  { key: 'auto_settings', label: '10. إعدادات النسخ التلقائي', icon: CalendarClock, ownerOnly: true },
  { key: 'accounts_services', label: '11. ربط وإدارة الحسابات والخدمات', icon: PlugZap, ownerOnly: true },
  { key: 'sync_protection', label: '12. حالة المزامنة والحماية', icon: ShieldCheck },
];

export function InfrastructureControlTab({
  currentAdmin,
  onDataRestored,
}: InfrastructureControlTabProps) {
  const isOwner = currentAdmin.role === 'owner';
  const [activeSection, setActiveSection] = useState<InfraSectionKey>('overview');
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Unified data states
  const [dpStatus, setDpStatus] = useState<DataProtectionStatusPayload | null>(null);
  const [health, setHealth] = useState<SystemHealthPayload | null>(null);
  const [services, setServices] = useState<IntegrationServiceView[]>([]);
  const [selectedServiceId, setSelectedServiceId] = useState<string | null>(null);
  const [serviceForm, setServiceForm] = useState<Record<string, string | boolean>>({});
  const [disconnectConfirmId, setDisconnectConfirmId] = useState<string | null>(null);

  const [googleAuth, setGoogleAuth] = useState<GoogleAuthStatusPayload | null>(null);
  const [approveLinkSelection, setApproveLinkSelection] = useState<Record<number, number>>({});
  const [manualLinkAdminId, setManualLinkAdminId] = useState<string>('');
  const [manualLinkEmail, setManualLinkEmail] = useState<string>('');

  const [backups, setBackups] = useState<VerifiedBackupRecord[]>([]);
  const [lastBackupReport, setLastBackupReport] = useState<VerifiedBackupRecord | null>(null);
  const [policy, setPolicy] = useState<BackupPolicy>({
    enabled: true,
    intervalMinutes: 360,
    retentionCount: 20,
    autoCloudSync: true,
    destinations: ['local_disk', 'google_drive', 'firestore'],
    primaryCloudDestination: 'google_drive',
    secondaryCloudDestination: 's3_storage',
    createCheckpointsBeforeCriticalOps: true,
    checkpointOnMutations: true,
    checkpointMutationThreshold: 12,
    alertOnFailure: true,
    driveFolderName: 'إعدادية المنتظر للبنين - النسخ الاحتياطية',
    lastSuccessfulBackupAt: null,
    nextScheduledBackupAt: null,
  });
  const [recoveryHistory, setRecoveryHistory] = useState<RecoveryHistoryEntry[]>([]);

  // Secondary S3/R2/GCS/B2 remote objects
  const [s3RemoteObjects, setS3RemoteObjects] = useState<S3BackupItem[]>([]);
  const [preselectedDriveItem, setPreselectedDriveItem] = useState<DriveBackupItem | null>(null);

  // Firestore cloud snapshot recovery & Browser IndexedDB mirror
  const [firestoreBackups, setFirestoreBackups] = useState<
    Array<{
      backupId: string;
      filename: string;
      checksum: string;
      recordCount: number;
      sizeBytes: number;
      academicYear: string;
      authorUid: string;
      createdAt: string;
    }>
  >([]);
  const [firestoreMeta, setFirestoreMeta] = useState<{
    latestBackupId: string;
    latestChecksum: string;
    recordCount: number;
    updatedByUid: string;
    updateTime: string | null;
  } | null>(null);
  const [browserMirror, setBrowserMirror] = useState<BrowserRecoveryMirror | null>(null);

  // Encrypted local export & inspect
  const [exportPassphrase, setExportPassphrase] = useState('');
  const [exportPassphraseConfirm, setExportPassphraseConfirm] = useState('');
  const [uploadedFilename, setUploadedFilename] = useState('');
  const [uploadedBase64, setUploadedBase64] = useState('');
  const [uploadPassphrase, setUploadPassphrase] = useState('');
  const [inspectedPreview, setInspectedPreview] = useState<{
    filename: string;
    encrypted: boolean;
    recordCount: number;
    counts: Record<string, number>;
    sha256Checksum: string;
    sizeBytes: number;
    integrityCheck: string;
  } | null>(null);

  // Offline sync queue
  const [offlineItems, setOfflineItems] = useState<OfflineMutationItem[]>([]);
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine !== false : true
  );

  // Security & Audit
  const [securityOverview, setSecurityOverview] = useState<SecurityOverviewPayload | null>(null);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [auditSearch, setAuditSearch] = useState('');

  const refreshOfflineList = useCallback(async () => {
    const items = await listOfflineQueue();
    setOfflineItems(items);
  }, []);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [dpRes, healthRes, auditRes] = await Promise.allSettled([
        apiFetch<DataProtectionStatusPayload>('/api/admin/data-protection/status'),
        apiFetch<SystemHealthPayload>('/api/admin/system/health'),
        apiFetch<{ auditLogs: AuditLog[] }>('/api/admin/audit-logs?limit=150'),
      ]);

      const errors: string[] = [];
      if (dpRes.status === 'fulfilled') {
        setDpStatus(dpRes.value);
        setPolicy(dpRes.value.policy);
      } else {
        errors.push(dpRes.reason?.message || 'تعذر تحميل حالة حماية البيانات');
      }

      if (healthRes.status === 'fulfilled') setHealth(healthRes.value);
      else errors.push(healthRes.reason?.message || 'تعذر تحميل حالة النظام');

      if (auditRes.status === 'fulfilled') setAuditLogs(auditRes.value.auditLogs);

      if (isOwner) {
        const [intRes, bkRes, recRes, gaRes, secRes] = await Promise.allSettled([
          apiFetch<{ services: IntegrationServiceView[] }>('/api/admin/integrations'),
          apiFetch<{ backups: VerifiedBackupRecord[]; policy: BackupPolicy }>('/api/admin/backups/v2'),
          apiFetch<{ history: RecoveryHistoryEntry[] }>('/api/admin/recovery/history'),
          apiFetch<GoogleAuthStatusPayload>('/api/admin/google-auth/status'),
          apiFetch<SecurityOverviewPayload>('/api/admin/security/overview'),
        ]);
        if (intRes.status === 'fulfilled') setServices(intRes.value.services);
        else errors.push(intRes.reason?.message || 'تعذر تحميل الحسابات والخدمات');

        if (bkRes.status === 'fulfilled') {
          setBackups(bkRes.value.backups);
          setPolicy(bkRes.value.policy);
        } else errors.push(bkRes.reason?.message || 'تعذر تحميل سجل النسخ الاحتياطية');

        if (recRes.status === 'fulfilled') setRecoveryHistory(recRes.value.history);
        else errors.push(recRes.reason?.message || 'تعذر تحميل سجل الاستعادة');

        if (gaRes.status === 'fulfilled') setGoogleAuth(gaRes.value);
        else errors.push(gaRes.reason?.message || 'تعذر تحميل حالة مصادقة Google');

        if (secRes.status === 'fulfilled') setSecurityOverview(secRes.value);
        else errors.push(secRes.reason?.message || 'تعذر تحميل تقارير الأمان');
      }

      if (errors.length > 0) {
        setError(errors.join(' | '));
      }
      await refreshOfflineList();
      const localMirror = await loadBrowserRecoveryMirror();
      setBrowserMirror(localMirror);
      if (getFirebaseIdToken()) {
        try {
          const fsList = await apiFetch<{
            meta: typeof firestoreMeta;
            backups: typeof firestoreBackups;
          }>('/api/admin/cloud-sync/firestore-backups');
          setFirestoreMeta(fsList.meta);
          setFirestoreBackups(fsList.backups);
        } catch {
          // non-blocking if Firestore list unavailable
        }
      }
    } catch (err: any) {
      setError(err?.message || 'تعذر تحميل مركز حماية البيانات.');
    } finally {
      setLoading(false);
    }
  }, [isOwner, refreshOfflineList]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    const unsub = subscribeOfflineQueue(() => {
      void refreshOfflineList();
    });
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      unsub();
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [refreshOfflineList]);

  const selectedService = useMemo(
    () => services.find((s) => s.serviceId === selectedServiceId) || null,
    [services, selectedServiceId]
  );

  const openServicePage = (svc: IntegrationServiceView) => {
    const draft: Record<string, string | boolean> = {};
    for (const f of svc.fields) {
      if (f.secret) {
        draft[f.key] = '';
      } else if (f.type === 'boolean') {
        draft[f.key] = Boolean(svc.config?.[f.key]);
      } else {
        draft[f.key] = String(svc.config?.[f.key] ?? '');
      }
    }
    setServiceForm(draft);
    setDisconnectConfirmId(null);
    setSelectedServiceId(svc.serviceId);
    setMessage(null);
    setError(null);
  };

  const handleSaveService = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedService) return;
    setBusyAction('save_service');
    setError(null);
    setMessage(null);
    try {
      const payload: Record<string, unknown> = {};
      for (const f of selectedService.fields) {
        const val = serviceForm[f.key];
        if (f.secret) {
          if (typeof val === 'string' && val.trim().length > 0) {
            payload[f.key] = val.trim();
          }
        } else {
          payload[f.key] = val;
        }
      }
      const res = await apiFetch<{ service: IntegrationServiceView }>(
        `/api/admin/integrations/${selectedService.serviceId}`,
        {
          method: 'PUT',
          body: JSON.stringify(payload),
        }
      );
      setServices((prev) =>
        prev.map((s) => (s.serviceId === res.service.serviceId ? res.service : s))
      );
      setMessage(`تم حفظ إعدادات "${res.service.name}" بأمان على الخادم.`);
      await loadAll();
    } catch (err: any) {
      setError(err?.message || 'تعذر حفظ إعدادات الخدمة.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleTestService = async (svcId: string) => {
    setBusyAction(`test_${svcId}`);
    setError(null);
    setMessage(null);
    try {
      const googleToken = getGoogleDriveStatus().token || getGoogleWorkspaceToken();
      const res = await apiFetch<{
        ok: boolean;
        message: string;
        latencyMs: number;
        service: IntegrationServiceView;
      }>(`/api/admin/integrations/${svcId}/test`, {
        method: 'POST',
        headers: googleToken ? { 'X-Google-Access-Token': googleToken } : undefined,
        body: JSON.stringify({}),
      });
      setServices((prev) =>
        prev.map((s) => (s.serviceId === res.service.serviceId ? res.service : s))
      );
      if (res.ok) {
        setMessage(`${res.message} (${res.latencyMs}ms)`);
      } else {
        setError(res.message);
      }
      await loadAll();
    } catch (err: any) {
      setError(err?.message || 'تعذر إجراء اختبار الاتصال.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleConnectGoogleOAuthForService = async () => {
    setBusyAction('google_oauth_popup');
    setError(null);
    try {
      const { user } = await googleDriveBackupSignIn();
      setMessage(
        `تم منح تفويض Google للحساب (${user.email}) — يمكنك الآن الضغط على "اختبار الاتصال الفعلي".`
      );
    } catch (err: any) {
      setError(err?.message || 'تعذر تفويض Google Drive / Sheets.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleDisconnectService = async (svcId: string) => {
    setBusyAction('disconnect_service');
    setError(null);
    setMessage(null);
    try {
      const res = await apiFetch<{ service: IntegrationServiceView }>(
        `/api/admin/integrations/${svcId}/disconnect`,
        { method: 'POST', body: JSON.stringify({}) }
      );
      setServices((prev) =>
        prev.map((s) => (s.serviceId === res.service.serviceId ? res.service : s))
      );
      setDisconnectConfirmId(null);
      setServiceForm({});
      setMessage(
        svcId === 'google_drive'
          ? 'تم فصل حساب Google Drive من البوابة بأمان دون حذف أي ملفات نسخ احتياطية من Drive.'
          : `تم فصل الخدمة "${res.service.name}" وحذف مفاتيحها السرية من الخزنة المشفرة.`
      );
      await loadAll();
    } catch (err: any) {
      setError(err?.message || 'تعذر فصل الخدمة.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleIntegrityCheck = async () => {
    setBusyAction('integrity');
    setError(null);
    setMessage(null);
    try {
      const res = await apiFetch<{
        guard: SystemHealthPayload['database']['guard'];
        fileCheck: { valid: boolean; integrityCheck: string; recordCount: number; sha256Checksum: string };
      }>('/api/admin/database/integrity-check', { method: 'POST', body: '{}' });
      setMessage(
        `فحص السلامة مكتمل: ${res.fileCheck.integrityCheck.toUpperCase()} — إجمالي السجلات: ${res.fileCheck.recordCount} — SHA-256: ${res.fileCheck.sha256Checksum.slice(0, 16)}...`
      );
      await loadAll();
    } catch (err: any) {
      setError(err?.message || 'تعذر إجراء فحص السلامة.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleMigratePostgres = async () => {
    setBusyAction('migrate_pg');
    setError(null);
    setMessage(null);
    try {
      const res = await apiFetch<{
        migratedTables: number;
        totalRowsMigrated: number;
        preBackup: { filename: string };
      }>('/api/admin/database/migrate-postgres', { method: 'POST', body: '{}' });
      setMessage(
        `تم ترحيل ${res.totalRowsMigrated} سجل عبر ${res.migratedTables} جدول إلى PostgreSQL السحابي بنجاح (نسخة الأمان المسبقة: ${res.preBackup.filename}).`
      );
      await loadAll();
    } catch (err: any) {
      setError(err?.message || 'تعذر الترحيل إلى PostgreSQL.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleCreateVerifiedBackup = async (destinations?: BackupDestinationId[]) => {
    setBusyAction('create_backup');
    setError(null);
    setMessage(null);
    try {
      const driveToken = getGoogleDriveStatus().token;
      const res = await apiFetch<{ backup: VerifiedBackupRecord }>('/api/admin/backups/v2/create', {
        method: 'POST',
        headers: driveToken ? { 'X-Google-Access-Token': driveToken } : undefined,
        body: JSON.stringify({ syncCloud: true, destinations }),
      });
      setLastBackupReport(res.backup);
      setMessage(
        `تم إنشاء النسخة الموثقة ${res.backup.filename} (${res.backup.recordCount} سجل، SHA-256: ${res.backup.sha256Checksum.slice(0, 14)}...). الوجهات الناجحة: ${res.backup.cloudTargets
          .map((t) => DESTINATION_LABELS[t as BackupDestinationId] || t)
          .join('، ')}`
      );
      await loadAll();
    } catch (err: any) {
      setError(err?.message || 'فشل إنشاء النسخة الاحتياطية.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleCloudSyncBackup = async (
    filename: string,
    target: 'firestore' | 's3_storage' | 'google_drive'
  ) => {
    setBusyAction(`cloud_${filename}_${target}`);
    setError(null);
    setMessage(null);
    try {
      const driveToken = target === 'google_drive' ? getGoogleDriveStatus().token : null;
      await apiFetch(`/api/admin/backups/cloud-sync/${encodeURIComponent(filename)}`, {
        method: 'POST',
        headers: driveToken ? { 'X-Google-Access-Token': driveToken } : undefined,
        body: JSON.stringify({ target }),
      });
      const targetName =
        target === 'google_drive'
          ? 'Google Drive'
          : target === 's3_storage'
            ? 'التخزين السحابي المستقل (S3/R2)'
            : 'Firestore';
      setMessage(`تم رفع النسخة (${filename}) والتحقق منها في ${targetName} بنجاح.`);
      await loadAll();
    } catch (err: any) {
      setError(err?.message || 'تعذر رفع النسخة إلى الوجهة السحابية.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleListS3Backups = async () => {
    setBusyAction('list_s3');
    setError(null);
    try {
      const res = await apiFetch<{ objects: S3BackupItem[] }>('/api/admin/storage/s3/list');
      setS3RemoteObjects(res.objects);
      setMessage(`تم فحص حاوية التخزين السحابي: يتوفر ${res.objects.length} ملف نسخة احتياطية.`);
    } catch (err: any) {
      setError(err?.message || 'تعذر قراءة قائمة النسخ من التخزين السحابي.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleFetchFirestoreBackups = async () => {
    setBusyAction('list_firestore');
    setError(null);
    setMessage(null);
    try {
      const res = await apiFetch<{
        meta: typeof firestoreMeta;
        backups: typeof firestoreBackups;
      }>('/api/admin/cloud-sync/firestore-backups');
      setFirestoreMeta(res.meta);
      setFirestoreBackups(res.backups);
      setMessage(`تم فحص سحابة Firestore: يتوفر ${res.backups.length} نسخة سحابية جاهزة للاستعادة.`);
    } catch (err: any) {
      setError(err?.message || 'تعذر جلب النسخ السحابية من Firestore. تأكد من تسجيل الدخول بحساب Google المعتمد.');
    } finally {
      setBusyAction(null);
    }
  };

  const handlePushFirestoreNow = async () => {
    setBusyAction('push_firestore');
    setError(null);
    setMessage(null);
    try {
      const res = await apiFetch<{
        backupId?: string;
        recordCount: number;
        checksum: string;
      }>('/api/admin/cloud-sync/push', {
        method: 'POST',
        body: JSON.stringify({ force: true }),
      });
      setMessage(`تم حفظ أحدث نسخة من كافة بيانات المدرسة في سحابة Firestore (${res.recordCount} سجل).`);
      await loadAll();
    } catch (err: any) {
      setError(err?.message || 'تعذر رفع النسخة إلى سحابة Firestore.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleRestoreFirestoreBackup = async (backupId: string) => {
    setBusyAction(`restore_fs_${backupId}`);
    setError(null);
    setMessage(null);
    try {
      const res = await apiFetch<{
        preRestoreSnapshot: string;
        restoredRecordCount: number;
      }>('/api/admin/cloud-sync/restore-firestore', {
        method: 'POST',
        body: JSON.stringify({ backupId, confirmed: true }),
      });
      setMessage(
        `تمت استعادة البيانات من سحابة Firestore (${res.restoredRecordCount} سجل). لقطة أمان مسبقة: ${res.preRestoreSnapshot}`
      );
      await loadAll();
      onDataRestored?.();
    } catch (err: any) {
      setError(err?.message || 'فشلت الاستعادة من سحابة Firestore.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleConnectGoogleForFirestore = async () => {
    setBusyAction('connect_google_fs');
    setError(null);
    setMessage(null);
    try {
      const res = await googleAdminGateSignIn();
      setMessage(`تم تفعيل جلسة Google (${res.email}) — يمكنك الآن الحفظ والاستعادة التلقائية من Firestore.`);
      await handlePushFirestoreNow();
    } catch (err: any) {
      setError(err?.message || 'تعذر ربط حساب Google في هذه الجلسة.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleExportEncrypted = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setMessage(null);
    if (exportPassphrase.length < 8) {
      setError('يجب أن تتكون كلمة مرور التشفير من 8 أحرف على الأقل.');
      return;
    }
    if (exportPassphrase !== exportPassphraseConfirm) {
      setError('كلمتا مرور التشفير غير متطابقتين.');
      return;
    }
    setBusyAction('export_enc');
    try {
      await downloadBinaryFile(
        '/api/admin/backups/export-encrypted',
        `almuntadhar-encrypted-${new Date().toISOString().slice(0, 10)}.almuntadhar.enc`,
        {
          method: 'POST',
          body: JSON.stringify({ passphrase: exportPassphrase }),
        }
      );
      setExportPassphrase('');
      setExportPassphraseConfirm('');
      setMessage('تم تشفير وتنزيل ملف النسخة الاحتياطية (.almuntadhar.enc) إلى جهازك بنجاح.');
    } catch (err: any) {
      setError(err?.message || 'تعذر تصدير النسخة المشفرة.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleDownloadSchoolJson = async () => {
    setBusyAction('download_json');
    setError(null);
    setMessage(null);
    try {
      await downloadBinaryFile(
        '/api/admin/export/school-json',
        `almuntadhar_school_backup_${new Date().toISOString().slice(0, 10)}.json`
      );
      setMessage('تم تنزيل النسخة الاحتياطية الفورية (JSON) إلى جهازك بنجاح.');
      await loadAll();
    } catch (err: any) {
      setError(err?.message || 'تعذر تنزيل ملف JSON.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleUploadLocalFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setInspectedPreview(null);
    try {
      const b64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          const res = String(reader.result || '');
          const commaIdx = res.indexOf(',');
          resolve(commaIdx !== -1 ? res.slice(commaIdx + 1) : res);
        };
        reader.onerror = () => reject(new Error('تعذر قراءة الملف.'));
        reader.readAsDataURL(file);
      });
      setUploadedFilename(file.name);
      setUploadedBase64(b64);
    } catch (err: any) {
      setError(err?.message || 'تعذر قراءة الملف المختار.');
    } finally {
      e.target.value = '';
    }
  };

  const handleInspectUploadedFile = async () => {
    if (!uploadedBase64) return;
    setBusyAction('inspect_upload');
    setError(null);
    setMessage(null);
    try {
      const info = await apiFetch<NonNullable<typeof inspectedPreview>>(
        '/api/admin/backups/import-inspect',
        {
          method: 'POST',
          body: JSON.stringify({
            filename: uploadedFilename,
            fileBase64: uploadedBase64,
            passphrase: uploadPassphrase,
          }),
        }
      );
      setInspectedPreview(info);
      setMessage(`تم فحص الملف (${info.filename}) بنجاح وهو جاهز للاستعادة الآمنة.`);
    } catch (err: any) {
      setInspectedPreview(null);
      setError(err?.message || 'تعذر التحقق من صحة الملف المرفوع.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleRestoreUploadedFile = async () => {
    if (!uploadedBase64 || !inspectedPreview) return;
    setBusyAction('restore_upload');
    setError(null);
    setMessage(null);
    try {
      const res = await apiFetch<{
        preRestoreSnapshot: string;
        restoredRecordCount: number;
      }>('/api/admin/backups/import-restore', {
        method: 'POST',
        body: JSON.stringify({
          filename: uploadedFilename,
          fileBase64: uploadedBase64,
          passphrase: uploadPassphrase,
          confirmed: true,
        }),
      });
      setMessage(
        `تمت الاستعادة بنجاح (${res.restoredRecordCount} سجل). لقطة الأمان المسبقة: ${res.preRestoreSnapshot}.`
      );
      setInspectedPreview(null);
      setUploadedBase64('');
      setUploadedFilename('');
      setUploadPassphrase('');
      await loadAll();
      onDataRestored?.();
    } catch (err: any) {
      setError(err?.message || 'فشلت استعادة الملف.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleApproveGoogleRequest = async (requestId: number) => {
    const linkedAdminId = approveLinkSelection[requestId] || googleAuth?.linkedAdmins?.[0]?.id;
    if (!linkedAdminId) return;
    setBusyAction(`approve_${requestId}`);
    setError(null);
    try {
      await apiFetch('/api/admin/google-auth/approve', {
        method: 'POST',
        body: JSON.stringify({ requestId, linkedAdminId }),
      });
      setMessage('تمت الموافقة على دخول حساب Google وربطه بالصلاحيات المحددة.');
      await loadAll();
    } catch (err: any) {
      setError(err?.message || 'تعذر اعتماد طلب الدخول.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleRevokeGoogle = async (opts: { adminId?: number; requestId?: number }) => {
    setBusyAction('revoke_google');
    setError(null);
    try {
      await apiFetch('/api/admin/google-auth/revoke', {
        method: 'POST',
        body: JSON.stringify(opts),
      });
      setMessage('تم تحديث صلاحية دخول Google بنجاح.');
      await loadAll();
    } catch (err: any) {
      setError(err?.message || 'تعذر تحديث صلاحية Google.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleManualLinkGoogle = async (e: FormEvent) => {
    e.preventDefault();
    if (!manualLinkAdminId) return;
    setBusyAction('link_google');
    setError(null);
    try {
      await apiFetch('/api/admin/google-auth/link', {
        method: 'PUT',
        body: JSON.stringify({
          adminId: Number(manualLinkAdminId),
          googleEmail: manualLinkEmail.trim(),
        }),
      });
      setManualLinkEmail('');
      setMessage('تم تحديث ربط بريد Google للحساب الإداري.');
      await loadAll();
    } catch (err: any) {
      setError(err?.message || 'تعذر ربط بريد Google.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleFlushOffline = async () => {
    setBusyAction('flush_offline');
    setError(null);
    try {
      const res = await flushOfflineQueue();
      setMessage(
        `نتيجة المزامنة: تمت مزامنة ${res.synced} عملية، متبقي ${res.remaining} (تعارضات: ${res.conflicts}، أخطاء: ${res.failed}).`
      );
      await refreshOfflineList();
      if (res.synced > 0) onDataRestored?.();
    } finally {
      setBusyAction(null);
    }
  };

  const filteredAuditLogs = useMemo(() => {
    const q = auditSearch.trim().toLowerCase();
    if (!q) return auditLogs;
    return auditLogs.filter(
      (l) =>
        l.actorUsername.toLowerCase().includes(q) ||
        l.action.toLowerCase().includes(q) ||
        l.summary.toLowerCase().includes(q) ||
        l.entityType.toLowerCase().includes(q)
    );
  }, [auditLogs, auditSearch]);

  const s3Service = services.find((s) => s.serviceId === 's3_storage');
  const fsService = services.find((s) => s.serviceId === 'firestore');

  return (
    <div className="space-y-6">
      {/* Top Unified Center Banner */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-6 h-6 text-[#C59B27]" />
            <h2 className="font-display text-lg font-extrabold text-[#0B1F3A]">
              مركز حماية البيانات والنسخ الاحتياطي والاستعادة
            </h2>
          </div>
          <p className="text-xs text-slate-600">
            منصة موحدة لإدارة قاعدة بيانات المدرسة، النسخ الاحتياطي في Google Drive والتخزين السحابي والمحلي، ومعالج الاستعادة الموجه.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isOwner && (
            <>
              <button
                type="button"
                disabled={busyAction === 'create_backup'}
                onClick={() => void handleCreateVerifiedBackup()}
                className="min-h-[40px] inline-flex items-center gap-2 px-4 py-2 bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white text-xs font-bold rounded-lg cursor-pointer disabled:opacity-50"
              >
                <CloudUpload className="w-4 h-4 text-[#C59B27]" />
                <span>{busyAction === 'create_backup' ? 'جاري النسخ...' : 'نسخة احتياطية موثقة الآن'}</span>
              </button>
              <button
                type="button"
                disabled={busyAction === 'download_json'}
                onClick={() => void handleDownloadSchoolJson()}
                className="min-h-[40px] inline-flex items-center gap-2 px-4 py-2 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold rounded-lg cursor-pointer disabled:opacity-50"
              >
                <FileJson className="w-4 h-4 text-[#C59B27]" />
                <span>{busyAction === 'download_json' ? 'جاري التحميل...' : 'تنزيل نسخة احتياطية فورية (JSON)'}</span>
              </button>
            </>
          )}
          <button
            type="button"
            disabled={loading}
            onClick={() => void loadAll()}
            className="min-h-[40px] inline-flex items-center gap-2 px-4 py-2 bg-slate-100 hover:bg-slate-200 border border-slate-300 text-[#0B1F3A] text-xs font-bold rounded-lg cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-4 h-4 text-[#1E4E8C] ${loading ? 'animate-spin' : ''}`} />
            <span>تحديث الحالة</span>
          </button>
        </div>
      </div>

      {message && (
        <div
          role="status"
          className="flex items-start gap-2.5 p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-950 text-xs sm:text-sm font-medium"
        >
          <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
          <span>{message}</span>
        </div>
      )}
      {error && (
        <div
          role="alert"
          className="flex items-start gap-2.5 p-3.5 rounded-xl bg-red-50 border border-red-200 text-red-900 text-xs sm:text-sm font-medium"
        >
          <ShieldAlert className="w-4 h-4 text-red-700 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {/* Database Guard Warning if triggered */}
      {health && (health.database.guard.status !== 'healthy' || health.database.guard.anomalyDetected) && (
        <div
          role="alert"
          className="p-4 rounded-xl bg-red-50 border-2 border-red-400 text-red-950 flex items-start gap-3"
        >
          <AlertTriangle className="w-5 h-5 text-red-700 shrink-0 mt-0.5" />
          <div className="space-y-1 text-xs sm:text-sm">
            <p className="font-extrabold">تنبيه حماية قاعدة البيانات من الاستبدال أو الفقدان</p>
            <p>{health.database.guard.anomalyMessage || 'تم اكتشاف خلل في سلامة قاعدة البيانات.'}</p>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* 12-Section Unified Navigation Rail */}
        <nav
          aria-label="أقسام مركز حماية البيانات والنسخ الاحتياطي والاستعادة"
          className="xl:col-span-3 bg-white border border-slate-200 rounded-xl p-2.5 flex xl:flex-col gap-1 overflow-x-auto xl:overflow-visible"
        >
          {SECTIONS.map((sec) => {
            if (!isOwner && sec.ownerOnly) return null;
            const Icon = sec.icon;
            const active = activeSection === sec.key;
            return (
              <button
                key={sec.key}
                type="button"
                onClick={() => {
                  setActiveSection(sec.key);
                  setSelectedServiceId(null);
                  setError(null);
                  setMessage(null);
                }}
                className={`min-h-[42px] flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-bold whitespace-nowrap xl:whitespace-normal text-right transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#0B1F3A] text-white'
                    : 'text-slate-700 hover:bg-slate-100 hover:text-[#0B1F3A]'
                }`}
              >
                <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-[#C59B27]' : 'text-[#1E4E8C]'}`} />
                <span>{sec.label}</span>
              </button>
            );
          })}
        </nav>

        {/* Active Section Body */}
        <div className="xl:col-span-9 space-y-6">
          {/* ============================================================== */}
          {/* 1. نظرة عامة على البيانات                                       */}
          {/* ============================================================== */}
          {activeSection === 'overview' && (
            <div className="space-y-6">
              <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="font-display text-base font-extrabold text-[#0B1F3A]">
                      1. نظرة عامة على البيانات ومستوى الحماية الحالي
                    </h3>
                    <p className="text-xs text-slate-600">
                      ملخص فوري لحالة قاعدة بيانات المدرسة الرسمية ومنافذ النسخ الاحتياطي وتغييرات البيانات الأخيرة.
                    </p>
                  </div>
                  <span
                    className={`px-3 py-1 rounded-md border text-xs font-bold ${
                      dpStatus?.database.guard.status === 'healthy'
                        ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                        : 'bg-red-50 text-red-800 border-red-200'
                    }`}
                  >
                    {dpStatus?.database.guard.status === 'healthy'
                      ? 'القاعدة الأساسية سليمة ومحمية ✓'
                      : 'تحتاج فحصاً فورياً'}
                  </span>
                </div>

                {/* Top 4 Protection Metrics */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                  <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 space-y-1">
                    <span className="text-slate-500 block">الطلاب والدرجات</span>
                    <strong className="text-base font-extrabold text-[#0B1F3A] tabular-nums block">
                      {dpStatus?.database.counts.students ?? 0} طالب ·{' '}
                      {dpStatus?.database.counts.grades ?? 0} درجة
                    </strong>
                    <span className="text-[11px] text-slate-500">
                      إجمالي السجلات: {dpStatus?.database.recordCount ?? 0}
                    </span>
                  </div>

                  <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 space-y-1">
                    <span className="text-slate-500 block">النسخ الموثقة السليمة</span>
                    <strong className="text-base font-extrabold text-emerald-700 tabular-nums block">
                      {dpStatus?.backupsSummary.verifiedCount ?? 0} من{' '}
                      {dpStatus?.backupsSummary.totalCount ?? 0}
                    </strong>
                    <span className="text-[11px] text-slate-500">مفحوصة بـ SHA-256</span>
                  </div>

                  <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 space-y-1">
                    <span className="text-slate-500 block">تغييرات بانتظار نقطة أمان</span>
                    <strong className="text-base font-extrabold text-[#1E4E8C] tabular-nums block">
                      {dpStatus?.mutations.uncheckpointedCount ?? 0} تغيير
                    </strong>
                    <span className="text-[11px] text-slate-500">
                      نقطة تلقائية عند {policy.checkpointMutationThreshold} تغيير
                    </span>
                  </div>

                  <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 space-y-1">
                    <span className="text-slate-500 block">النسخ التلقائي القادم</span>
                    <strong dir="ltr" className="font-mono text-xs text-[#0B1F3A] block text-right">
                      {policy.enabled && policy.nextScheduledBackupAt
                        ? policy.nextScheduledBackupAt.slice(0, 16).replace('T', ' ')
                        : 'متوقف'}
                    </strong>
                    <span className="text-[11px] text-slate-500">
                      كل {policy.intervalMinutes} دقيقة
                    </span>
                  </div>
                </div>

                {/* Destinations Readiness Grid */}
                {dpStatus && (
                  <div className="space-y-2.5">
                    <h4 className="text-xs font-extrabold text-[#0B1F3A]">
                      جاهزية أماكن الحفظ والنسخ الاحتياطي (تعمل كل وجهة باستقلالية تامة):
                    </h4>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                      <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/50 flex items-center justify-between gap-3">
                        <div>
                          <p className="font-extrabold text-[#0B1F3A]">حساب Google Drive للمدير</p>
                          <p className="text-[11px] text-slate-600">
                            {dpStatus.destinations.googleDrive.connectedEmail
                              ? `مرتبط: ${dpStatus.destinations.googleDrive.connectedEmail}`
                              : 'اضغط لربط حساب Google Drive الشخصي'}
                          </p>
                        </div>
                        {isOwner && (
                          <button
                            type="button"
                            onClick={() => setActiveSection('google_drive')}
                            className="px-3 py-1.5 bg-[#0B1F3A] text-white font-bold rounded-lg cursor-pointer shrink-0"
                          >
                            إدارة Drive
                          </button>
                        )}
                      </div>

                      <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/50 flex items-center justify-between gap-3">
                        <div>
                          <p className="font-extrabold text-[#0B1F3A]">
                            التخزين السحابي المستقل ({dpStatus.destinations.s3Storage.providerHint})
                          </p>
                          <p className="text-[11px] text-slate-600">
                            {dpStatus.destinations.s3Storage.bucket
                              ? `الحاوية: ${dpStatus.destinations.s3Storage.bucket}`
                              : 'اختياري: GCS / Cloudflare R2 / Backblaze B2 / S3'}
                          </p>
                        </div>
                        {isOwner && (
                          <button
                            type="button"
                            onClick={() => setActiveSection('cloud_storage')}
                            className="px-3 py-1.5 bg-slate-200 hover:bg-slate-300 text-[#0B1F3A] font-bold rounded-lg cursor-pointer shrink-0"
                          >
                            عرض المنافذ
                          </button>
                        )}
                      </div>

                      <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/50 flex items-center justify-between gap-3">
                        <div>
                          <p className="font-extrabold text-[#0B1F3A]">سحابة Firebase Firestore</p>
                          <p className="text-[11px] text-slate-600">
                            {dpStatus.destinations.firestore.status === 'connected'
                              ? 'متصلة ومهيأة لمزامنة اللقطات السحابية'
                              : 'بحاجة لاختبار أو استكمال'}
                          </p>
                        </div>
                        <span
                          className={`px-2.5 py-0.5 rounded border font-bold text-[11px] ${
                            STATUS_META[dpStatus.destinations.firestore.status].badgeClass
                          }`}
                        >
                          {STATUS_META[dpStatus.destinations.firestore.status].label}
                        </span>
                      </div>

                      <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/50 flex items-center justify-between gap-3">
                        <div>
                          <p className="font-extrabold text-[#0B1F3A]">نسخة مشفرة على الجهاز (.enc)</p>
                          <p className="text-[11px] text-slate-600">
                            تنزيل مباشر على الهاتف أو الكمبيوتر محمي بكلمة مرور AES-256
                          </p>
                        </div>
                        {isOwner && (
                          <button
                            type="button"
                            onClick={() => setActiveSection('local_backups')}
                            className="px-3 py-1.5 bg-slate-200 hover:bg-slate-300 text-[#0B1F3A] font-bold rounded-lg cursor-pointer shrink-0"
                          >
                            تنزيل محلي
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                )}

                {isOwner && (
                  <div className="flex flex-wrap gap-2.5 pt-2 border-t border-slate-200">
                    <button
                      type="button"
                      onClick={() => setActiveSection('recovery')}
                      className="min-h-[40px] inline-flex items-center gap-2 px-4 py-2 bg-[#1E4E8C] hover:bg-[#0B1F3A] text-white text-xs font-bold rounded-lg cursor-pointer"
                    >
                      <RotateCcw className="w-4 h-4 text-[#C59B27]" />
                      <span>فتح معالج «استعادة بيانات المدرسة» (11 خطوة)</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveSection('accounts_services')}
                      className="min-h-[40px] inline-flex items-center gap-2 px-4 py-2 bg-slate-100 hover:bg-slate-200 border border-slate-300 text-[#0B1F3A] text-xs font-bold rounded-lg cursor-pointer"
                    >
                      <PlugZap className="w-4 h-4 text-[#1E4E8C]" />
                      <span>إدارة الحسابات ومنافذ التخزين</span>
                    </button>
                  </div>
                )}
              </section>

              {/* Anti-Reset Cloud Persistence Guide & Controls */}
              <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h4 className="font-display text-sm font-extrabold text-[#0B1F3A]">
                      الحماية الدائمة ضد مسح البيانات عند تحديث التطبيق أو إعادة تشغيله
                    </h4>
                    <p className="text-xs text-slate-600 mt-0.5">
                      لأن قرص حاوية الخادم يُعاد تهيئته عند كل تحديث للكود، تم تفعيل ٣ طبقات حفظ تلقائي لحماية بيانات المدرسة بشكل دائم:
                    </p>
                  </div>
                  {isOwner && (
                    <div className="flex flex-wrap gap-2">
                      {getFirebaseIdToken() ? (
                        <button
                          type="button"
                          disabled={busyAction === 'push_firestore'}
                          onClick={() => void handlePushFirestoreNow()}
                          className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white text-xs font-bold rounded-lg cursor-pointer disabled:opacity-50"
                        >
                          <CloudUpload className="w-4 h-4 text-[#C59B27]" />
                          <span>
                            {busyAction === 'push_firestore'
                              ? 'جاري الحفظ...'
                              : 'حفظ في سحابة Firestore الآن'}
                          </span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={busyAction === 'connect_google_fs'}
                          onClick={() => void handleConnectGoogleForFirestore()}
                          className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white text-xs font-bold rounded-lg cursor-pointer disabled:opacity-50"
                        >
                          <Cloud className="w-4 h-4 text-[#C59B27]" />
                          <span>
                            {busyAction === 'connect_google_fs'
                              ? 'جاري الربط...'
                              : 'ربط Google لتفعيل الحفظ السحابي التلقائي'}
                          </span>
                        </button>
                      )}
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                  <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 space-y-1.5">
                    <p className="font-extrabold text-[#0B1F3A]">
                      ١. المزامنة السحابية التلقائية (Firestore)
                    </p>
                    <p className="text-slate-600 leading-relaxed">
                      عند الدخول بحساب Google المعتمد، تُرفع تعديلاتك تلقائياً إلى سحابة Firebase Firestore، وتُستعاد تلقائياً فور فتح لوحة التحكم بعد أي تحديث.
                    </p>
                    <p className="text-[11px] font-bold text-emerald-700">
                      {getFirebaseIdToken()
                        ? 'جلسة Google نشطة — الحفظ والاسترجاع التلقائي مفعل ✓'
                        : dpStatus?.cloudPersistence?.lastCloudSyncedAt
                          ? `آخر مزامنة سحابية: ${dpStatus.cloudPersistence.lastCloudSyncedAt.slice(0, 16).replace('T', ' ')}`
                          : 'سجّل الدخول بحساب Google لتفعيل الرفع السحابي التلقائي'}
                    </p>
                  </div>

                  <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 space-y-1.5">
                    <p className="font-extrabold text-[#0B1F3A]">
                      ٢. مرآة الأمان في متصفحك (IndexedDB)
                    </p>
                    <p className="text-slate-600 leading-relaxed">
                      تُحفظ نسخة مضغوطة تلقائياً داخل ذاكرة متصفح الإدارة حتى بدون تسجيل Google؛ وعند إعادة ضبط الخادم يظهر زر استعادة فورية.
                    </p>
                    <p className="text-[11px] font-bold text-[#1E4E8C]">
                      {browserMirror
                        ? `محفوظ حالياً: ${browserMirror.studentCount} طالب · ${browserMirror.gradeCount} درجة`
                        : 'يُحدّث تلقائياً مع كل عملية حفظ'}
                    </p>
                  </div>

                  <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 space-y-1.5">
                    <p className="font-extrabold text-[#0B1F3A]">
                      ٣. قاعدة دائمة خارجية / Google Drive
                    </p>
                    <p className="text-slate-600 leading-relaxed">
                      عند إضافة متغير <span dir="ltr" className="font-mono">DATABASE_URL</span> (PostgreSQL) أو <span dir="ltr" className="font-mono">FIREBASE_SERVICE_ACCOUNT_JSON</span> في أسرار الخادم، تُستعاد البيانات تلقائياً عند التشغيل حتى قبل فتح لوحة الإدارة.
                    </p>
                    <p className="text-[11px] font-bold text-slate-700">
                      {dpStatus?.cloudPersistence?.postgresEnvConfigured
                        ? 'DATABASE_URL مهيأ في البيئة ✓'
                        : dpStatus?.cloudPersistence?.firebaseServiceAccountEnvConfigured
                          ? 'Service Account مهيأ في البيئة ✓'
                          : 'اختياري للتشغيل السحابي ٢٤/٧ للطلاب'}
                    </p>
                  </div>
                </div>
              </section>

              {/* Recent Important Change Journal */}
              {dpStatus && (
                <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
                  <div className="flex items-center gap-2">
                    <ClipboardList className="w-4 h-4 text-[#1E4E8C]" />
                    <h4 className="font-display text-sm font-extrabold text-[#0B1F3A]">
                      سجل التغييرات المهمة ونقاط الحماية الذكية (Mutation Journal)
                    </h4>
                  </div>
                  {dpStatus.mutations.recent.length === 0 ? (
                    <p className="text-xs text-slate-500">
                      لا توجد تغييرات بيانات مسجلة حديثاً. كل إضافة أو تعديل طالب أو درجة يُسجل هنا تلقائياً.
                    </p>
                  ) : (
                    <div className="overflow-x-auto border border-slate-200 rounded-xl max-h-[300px]">
                      <table className="w-full text-xs text-center border-collapse">
                        <thead className="bg-slate-100 text-[#0B1F3A] sticky top-0">
                          <tr>
                            <th className="p-2.5 text-center">الوقت</th>
                            <th className="p-2.5 text-center">العملية</th>
                            <th className="p-2.5 text-center">الوصف</th>
                            <th className="p-2.5 text-center">حالة نقطة الأمان</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {dpStatus.mutations.recent.map((m) => (
                            <tr key={m.id}>
                              <td dir="ltr" className="p-2.5 font-mono text-slate-500 whitespace-nowrap text-center">
                                {m.createdAt}
                              </td>
                              <td dir="ltr" className="p-2.5 font-mono text-[#1E4E8C] text-center">
                                {m.action}
                              </td>
                              <td className="p-2.5 text-slate-700">{m.summary}</td>
                              <td className="p-2.5">
                                {m.checkpointBackupId ? (
                                  <span className="text-emerald-700 font-bold">
                                    مشمول في {m.checkpointBackupId}
                                  </span>
                                ) : (
                                  <span className="text-amber-700 font-bold">بانتظار النسخة القادمة</span>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </section>
              )}
            </div>
          )}

          {/* ============================================================== */}
          {/* 2. قاعدة البيانات الأساسية                                      */}
          {/* ============================================================== */}
          {activeSection === 'db' && health && (
            <div className="space-y-6">
              <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="font-display text-base font-extrabold text-[#0B1F3A]">
                      2. قاعدة البيانات الأساسية (المصدر الوحيد المعتمد للحقيقة — SQLite WAL)
                    </h3>
                    <p className="text-xs text-slate-500">
                      تُحفظ جميع البيانات في قاعدة واحدة معتمدة ومعزولة عن ملفات البناء، مع حارس يمنع استبدالها بقاعدة فارغة.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={busyAction === 'integrity'}
                    onClick={handleIntegrityCheck}
                    className="min-h-[42px] inline-flex items-center gap-2 px-4 py-2 bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white text-xs font-bold rounded-lg cursor-pointer disabled:opacity-50"
                  >
                    <ShieldCheck className="w-4 h-4 text-[#C59B27]" />
                    <span>{busyAction === 'integrity' ? 'جاري الفحص...' : 'تشغيل فحص سلامة القاعدة الآن'}</span>
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                  <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 space-y-1">
                    <p className="text-slate-500">حالة السلامة (Integrity Check)</p>
                    <p
                      className={`font-extrabold text-sm ${
                        health.database.guard.status === 'healthy' ? 'text-emerald-700' : 'text-red-700'
                      }`}
                    >
                      {health.database.guard.status === 'healthy'
                        ? `سليمة (${health.database.guard.integrityCheck})`
                        : 'تحتاج مراجعة'}
                    </p>
                  </div>
                  <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 space-y-1">
                    <p className="text-slate-500">الحجم وإجمالي السجلات</p>
                    <p className="font-extrabold text-sm text-[#0B1F3A] tabular-nums">
                      {(health.database.sizeBytes / 1024).toFixed(1)} KB ({health.database.recordCount} سجل)
                    </p>
                  </div>
                  <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 space-y-1">
                    <p className="text-slate-500">مسار القاعدة الدائم</p>
                    <p dir="ltr" className="font-mono text-[11px] text-slate-700 break-all">
                      {health.database.sqlitePath}
                    </p>
                  </div>
                </div>

                <div>
                  <h4 className="text-xs font-extrabold text-[#0B1F3A] mb-2.5">
                    أعداد السجلات الفعلية المحفوظة في الجداول:
                  </h4>
                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2.5 text-xs">
                    {Object.entries(health.database.counts).map(([tbl, cnt]) => (
                      <div
                        key={tbl}
                        className="flex items-center justify-between p-2.5 rounded-lg border border-slate-200 bg-white"
                      >
                        <span className="text-slate-700 font-semibold">{TABLE_LABELS[tbl] || tbl}</span>
                        <span className="font-mono font-extrabold text-[#0B1F3A] tabular-nums">{cnt}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </section>

              {/* Optional Cloud PostgreSQL Mirror / Migration */}
              <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 className="font-display text-sm font-extrabold text-[#0B1F3A]">
                      النسخ والترحيل إلى PostgreSQL السحابي الدائم (اختياري)
                    </h4>
                    <p className="text-xs text-slate-600">
                      مفيد عند الرغبة في الاحتفاظ بمطابقة علائقية دائمة على Neon أو Supabase أو Cloud SQL خارج حاوية التشغيل.
                    </p>
                  </div>
                  <span
                    className={`px-2.5 py-0.5 rounded-md border text-[11px] font-bold ${
                      health.database.postgresConnected
                        ? STATUS_META.connected.badgeClass
                        : STATUS_META.incomplete.badgeClass
                    }`}
                  >
                    {health.database.postgresConnected ? 'متصل وجاهز' : 'بانتظار الإعداد'}
                  </span>
                </div>

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const pg = services.find((s) => s.serviceId === 'postgresql');
                      if (pg) {
                        setActiveSection('accounts_services');
                        openServicePage(pg);
                      }
                    }}
                    className="min-h-[38px] px-3.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-[#0B1F3A] text-xs font-bold rounded-lg cursor-pointer"
                  >
                    ضبط واختبار اتصال PostgreSQL
                  </button>
                  <button
                    type="button"
                    disabled={!health.database.postgresConfigured || busyAction === 'migrate_pg'}
                    onClick={handleMigratePostgres}
                    className="min-h-[38px] px-3.5 py-1.5 bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white text-xs font-bold rounded-lg cursor-pointer disabled:opacity-50"
                  >
                    {busyAction === 'migrate_pg'
                      ? 'جاري الترحيل...'
                      : 'ترحيل كافة السجلات إلى PostgreSQL الآن'}
                  </button>
                </div>
              </section>
            </div>
          )}

          {/* ============================================================== */}
          {/* 3. النسخ الاحتياطي السحابي                                      */}
          {/* ============================================================== */}
          {activeSection === 'cloud_backups' && (
            <div className="space-y-6">
              {/* Firestore Cloud Snapshots Panel */}
              <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="font-display text-base font-extrabold text-[#0B1F3A]">
                      لقطات سحابة Firebase Firestore الدائمة (تبقى محفوظة بعد أي تحديث)
                    </h3>
                    <p className="text-xs text-slate-600">
                      تُحفظ هذه اللقطات في سحابة Firebase الخاصة بالمدرسة ولا تتأثر بتحديث أو إعادة تشغيل التطبيق.
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={busyAction === 'list_firestore'}
                      onClick={() => void handleFetchFirestoreBackups()}
                      className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-slate-100 hover:bg-slate-200 border border-slate-300 text-[#0B1F3A] text-xs font-bold rounded-lg cursor-pointer disabled:opacity-50"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${busyAction === 'list_firestore' ? 'animate-spin' : ''}`} />
                      <span>جلب قائمة السحابة</span>
                    </button>
                    <button
                      type="button"
                      disabled={busyAction === 'push_firestore'}
                      onClick={() => void handlePushFirestoreNow()}
                      className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white text-xs font-bold rounded-lg cursor-pointer disabled:opacity-50"
                    >
                      <CloudUpload className="w-4 h-4 text-[#C59B27]" />
                      <span>{busyAction === 'push_firestore' ? 'جاري الرفع...' : 'حفظ نسخة في Firestore الآن'}</span>
                    </button>
                  </div>
                </div>

                {!getFirebaseIdToken() && (
                  <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-950">
                    <span>
                      لتصفح أو استعادة لقطات Firestore السحابية مباشرة، يرجى تأكيد جلسة حساب Google المعتمد.
                    </span>
                    <button
                      type="button"
                      disabled={busyAction === 'connect_google_fs'}
                      onClick={() => void handleConnectGoogleForFirestore()}
                      className="px-3.5 py-1.5 bg-[#0B1F3A] text-white font-bold rounded-lg cursor-pointer"
                    >
                      تفعيل جلسة Google الآن
                    </button>
                  </div>
                )}

                {firestoreBackups.length > 0 && (
                  <div className="space-y-2 text-xs">
                    {firestoreBackups.slice(0, 8).map((fb) => {
                      const isLatest = firestoreMeta?.latestBackupId === fb.backupId;
                      return (
                        <div
                          key={fb.backupId}
                          className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/60 flex flex-wrap items-center justify-between gap-3"
                        >
                          <div className="space-y-0.5">
                            <div className="flex flex-wrap items-center gap-2">
                              <span dir="ltr" className="font-mono font-bold text-[#0B1F3A]">
                                {fb.filename}
                              </span>
                              {isLatest && (
                                <span className="px-2 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-800 font-bold text-[11px]">
                                  الأحدث في السحابة
                                </span>
                              )}
                            </div>
                            <p className="text-[11px] text-slate-600">
                              {fb.recordCount} سجل · {(fb.sizeBytes / 1024).toFixed(1)} KB · العام: {fb.academicYear || '—'} ·{' '}
                              <span dir="ltr" className="font-mono">
                                {fb.createdAt ? fb.createdAt.slice(0, 19).replace('T', ' ') : ''}
                              </span>
                            </p>
                          </div>
                          <button
                            type="button"
                            disabled={busyAction === `restore_fs_${fb.backupId}`}
                            onClick={() => void handleRestoreFirestoreBackup(fb.backupId)}
                            className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#1E4E8C] hover:bg-[#0B1F3A] text-white font-bold rounded-lg cursor-pointer disabled:opacity-50"
                          >
                            <RotateCcw className="w-3.5 h-3.5 text-[#C59B27]" />
                            <span>
                              {busyAction === `restore_fs_${fb.backupId}`
                                ? 'جاري الاستعادة...'
                                : 'استعادة هذه النسخة'}
                            </span>
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>

              <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="font-display text-base font-extrabold text-[#0B1F3A]">
                      3. النسخ الاحتياطي السحابي متعدد الوجهات (SHA-256 Verified)
                    </h3>
                    <p className="text-xs text-slate-600">
                      ينشئ نسخة موثقة ومفحوصة ثم يرفعها لكل وجهة مفعّلة على حدة؛ إذا فشلت وجهة لا تعطل بقية الوجهات.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={busyAction === 'create_backup'}
                    onClick={() => void handleCreateVerifiedBackup()}
                    className="min-h-[42px] inline-flex items-center gap-2 px-4 py-2 bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white text-xs font-bold rounded-lg cursor-pointer disabled:opacity-50"
                  >
                    <CloudUpload className="w-4 h-4 text-[#C59B27]" />
                    <span>
                      {busyAction === 'create_backup'
                        ? 'جاري الإنشاء والتحقق والرفع...'
                        : 'إنشاء نسخة موثقة ومزامنتها لجميع الوجهات'}
                    </span>
                  </button>
                </div>

              {lastBackupReport?.destinationResults && (
                <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5 text-xs">
                  <p className="font-extrabold text-[#0B1F3A]">
                    نتيجة تنفيذ آخر نسخة احتياطية عبر الوجهات المستقلة:
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {lastBackupReport.destinationResults.map((dr) => (
                      <div
                        key={dr.target}
                        className={`p-3 rounded-lg border ${
                          dr.ok
                            ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                            : 'bg-amber-50 border-amber-200 text-amber-950'
                        }`}
                      >
                        <p className="font-bold">
                          {DESTINATION_LABELS[dr.target] || dr.target}:{' '}
                          {dr.ok ? 'نجح ✓' : 'تعذر — لم يؤثر على الوجهات الأخرى'}
                        </p>
                        <p dir="ltr" className="font-mono text-[11px] truncate mt-0.5 text-right">
                          {dr.ok ? dr.detail : dr.error}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="space-y-2.5">
                {backups.slice(0, 12).map((b) => (
                  <div
                    key={b.backupId}
                    className="p-4 rounded-xl border border-slate-200 space-y-2 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span dir="ltr" className="font-mono font-extrabold text-[#0B1F3A]">
                          {b.filename}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded border font-bold ${
                            b.integrityStatus === 'verified'
                              ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                              : 'bg-red-50 text-red-800 border-red-200'
                          }`}
                        >
                          {b.integrityStatus === 'verified' ? 'سلامة موثقة' : b.integrityStatus}
                        </span>
                        <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-semibold">
                          {SOURCE_LABELS[b.source] || b.source}
                        </span>
                      </div>
                      <span className="text-slate-500 tabular-nums">
                        {(b.sizeBytes / 1024).toFixed(1)} KB · {b.recordCount} سجل
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                      <span className="text-slate-600">
                        الوجهات: {b.cloudTargets.map((t) => DESTINATION_LABELS[t as BackupDestinationId] || t).join('، ')}
                      </span>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={busyAction === `cloud_${b.filename}_google_drive`}
                          onClick={() => void handleCloudSyncBackup(b.filename, 'google_drive')}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 font-bold rounded-md cursor-pointer"
                        >
                          <HardDrive className="w-3.5 h-3.5" />
                          <span>رفع إلى Drive</span>
                        </button>
                        <button
                          type="button"
                          disabled={busyAction === `cloud_${b.filename}_s3_storage`}
                          onClick={() => void handleCloudSyncBackup(b.filename, 's3_storage')}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-amber-50 hover:bg-amber-100 text-amber-900 font-bold rounded-md cursor-pointer"
                        >
                          <Cloud className="w-3.5 h-3.5" />
                          <span>رفع إلى S3/R2</span>
                        </button>
                        <button
                          type="button"
                          disabled={busyAction === `cloud_${b.filename}_firestore`}
                          onClick={() => void handleCloudSyncBackup(b.filename, 'firestore')}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-blue-50 hover:bg-blue-100 text-[#1E4E8C] font-bold rounded-md cursor-pointer"
                        >
                          <CloudUpload className="w-3.5 h-3.5" />
                          <span>رفع إلى Firestore</span>
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </section>
            </div>
          )}

          {/* ============================================================== */}
          {/* 4. النسخ الاحتياطي إلى حساب Google Drive                      */}
          {/* ============================================================== */}
          {activeSection === 'google_drive' && (
            <GoogleDriveBackupSection
              statusPayload={dpStatus}
              onRefreshStatus={loadAll}
              onStartDriveRestore={(item) => {
                setPreselectedDriveItem(item);
                setActiveSection('recovery');
              }}
              onNotify={(msg) => setMessage(msg)}
              onError={(err) => setError(err || null)}
            />
          )}

          {/* ============================================================== */}
          {/* 5. منافذ التخزين السحابي الإضافية                              */}
          {/* ============================================================== */}
          {activeSection === 'cloud_storage' && (
            <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="font-display text-base font-extrabold text-[#0B1F3A]">
                    5. منافذ التخزين السحابي الإضافية (GCS / Cloudflare R2 / S3 / Backblaze B2 & Firestore)
                  </h3>
                  <p className="text-xs text-slate-600">
                    وجهات مستقلة عن حساب Google Drive الشخصي لضمان عدم وجود نقطة فشل واحدة (No Single Point of Failure).
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                {/* Secondary Object Storage */}
                <div className="p-4 rounded-xl border border-slate-200 space-y-3 bg-slate-50/40">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h4 className="font-extrabold text-sm text-[#0B1F3A]">
                        التخزين السحابي المستقل ({String(s3Service?.config?.providerHint || 'GCS / R2 / S3 / B2')})
                      </h4>
                      <p className="text-slate-600 mt-1">
                        يدعم Google Cloud Storage (HMAC) و Cloudflare R2 و Backblaze B2 و Amazon S3 بتوقيع AWS SigV4 والتحقق من ETag MD5.
                      </p>
                    </div>
                    <span
                      className={`px-2.5 py-0.5 rounded border font-bold shrink-0 ${
                        STATUS_META[s3Service?.status || 'incomplete'].badgeClass
                      }`}
                    >
                      {STATUS_META[s3Service?.status || 'incomplete'].label}
                    </span>
                  </div>

                  {s3Service?.billingNotice && (
                    <p className="p-2.5 rounded bg-amber-50 border border-amber-200 text-amber-950 text-[11px]">
                      {s3Service.billingNotice}
                    </p>
                  )}

                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        if (s3Service) {
                          setActiveSection('accounts_services');
                          openServicePage(s3Service);
                        }
                      }}
                      className="px-3.5 py-2 bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white font-bold rounded-lg cursor-pointer"
                    >
                      إعداد المفاتيح واختبار المنفذ
                    </button>
                    <button
                      type="button"
                      disabled={busyAction === 'list_s3'}
                      onClick={() => void handleListS3Backups()}
                      className="px-3.5 py-2 bg-white hover:bg-slate-100 border border-slate-300 text-[#0B1F3A] font-bold rounded-lg cursor-pointer"
                    >
                      {busyAction === 'list_s3' ? 'جاري الجلب...' : 'عرض النسخ المرفوعة'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveSection('recovery')}
                      className="px-3.5 py-2 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-800 font-bold rounded-lg cursor-pointer"
                    >
                      استعادة من S3/R2
                    </button>
                  </div>
                </div>

                {/* Firestore Snapshots */}
                <div className="p-4 rounded-xl border border-slate-200 space-y-3 bg-slate-50/40">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h4 className="font-extrabold text-sm text-[#0B1F3A]">
                        سحابة Firebase Firestore (لقطات الطوارئ والملاحظات)
                      </h4>
                      <p className="text-slate-600 mt-1">
                        مرتبطة بالمشروع السحابي للمدرسة لحفظ لقطات النسخ المضغوطة (GZip + SHA-256) ومزامنتها عبر الأجهزة.
                      </p>
                    </div>
                    <span
                      className={`px-2.5 py-0.5 rounded border font-bold shrink-0 ${
                        STATUS_META[fsService?.status || 'incomplete'].badgeClass
                      }`}
                    >
                      {STATUS_META[fsService?.status || 'incomplete'].label}
                    </span>
                  </div>

                  {fsService?.billingNotice && (
                    <p className="p-2.5 rounded bg-amber-50 border border-amber-200 text-amber-950 text-[11px]">
                      {fsService.billingNotice}
                    </p>
                  )}

                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        if (fsService) {
                          setActiveSection('accounts_services');
                          openServicePage(fsService);
                        }
                      }}
                      className="px-3.5 py-2 bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white font-bold rounded-lg cursor-pointer"
                    >
                      إعداد واختبار Firestore
                    </button>
                  </div>
                </div>
              </div>

              {s3RemoteObjects.length > 0 && (
                <div className="space-y-2 text-xs">
                  <h4 className="font-extrabold text-[#0B1F3A]">
                    الملفات المكتشفة في التخزين السحابي الإضافي ({s3RemoteObjects.length}):
                  </h4>
                  <div className="space-y-2">
                    {s3RemoteObjects.map((obj) => (
                      <div
                        key={obj.key}
                        className="p-3 rounded-lg border border-slate-200 flex flex-wrap items-center justify-between gap-2"
                      >
                        <div>
                          <p dir="ltr" className="font-mono font-bold text-[#0B1F3A]">
                            {obj.key}
                          </p>
                          <p className="text-slate-500">
                            {(obj.sizeBytes / 1024).toFixed(1)} KB · {obj.lastModified}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setActiveSection('recovery')}
                          className="px-3 py-1.5 bg-[#0B1F3A] text-white font-bold rounded-md cursor-pointer"
                        >
                          استعادة عبر المعالج
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </section>
          )}

          {/* ============================================================== */}
          {/* 6. النسخ الاحتياطي المحلي على الهاتف أو الكمبيوتر                */}
          {/* ============================================================== */}
          {activeSection === 'local_backups' && (
            <div className="space-y-6">
              <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
                <div className="flex items-center gap-2">
                  <Lock className="w-5 h-5 text-[#C59B27]" />
                  <div>
                    <h3 className="font-display text-base font-extrabold text-[#0B1F3A]">
                      6. النسخ الاحتياطي المحلي المشفر على الهاتف أو الكمبيوتر (AES-256-GCM + PBKDF2)
                    </h3>
                    <p className="text-xs text-slate-600">
                      ملف واحد مضغوط ومشفر بكلمة مرور لا تُحفظ على الخادم؛ احتفظ به في هاتفك أو ذاكرة خارجية للطوارئ القصوى.
                    </p>
                  </div>
                </div>

                <div className="p-3.5 rounded-xl bg-blue-50/70 border border-blue-200 text-xs text-slate-700 leading-relaxed">
                  <strong>ملاحظة لمستخدمي تطبيق Android والهاتف:</strong> عند الضغط على تنزيل، يُحفظ الملف في مجلد التنزيلات (<span dir="ltr" className="font-mono">Downloads</span>) باسم ينتهي بـ <span dir="ltr" className="font-mono">.almuntadhar.enc</span>. احتفظ بكلمة المرور في مكان آمن لأنها مطلوبة عند فك التشفير والاستعادة.
                </div>

                <form
                  onSubmit={handleExportEncrypted}
                  className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end text-xs"
                >
                  <div>
                    <label className="block font-bold text-[#0B1F3A] mb-1">
                      كلمة مرور التشفير (8+ أحرف)
                    </label>
                    <input
                      type="password"
                      dir="ltr"
                      minLength={8}
                      required
                      value={exportPassphrase}
                      onChange={(e) => setExportPassphrase(e.target.value)}
                      placeholder="••••••••"
                      className="min-h-[42px] w-full px-3 py-2 rounded-lg border border-slate-300"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-[#0B1F3A] mb-1">
                      تأكيد كلمة مرور التشفير
                    </label>
                    <input
                      type="password"
                      dir="ltr"
                      minLength={8}
                      required
                      value={exportPassphraseConfirm}
                      onChange={(e) => setExportPassphraseConfirm(e.target.value)}
                      placeholder="••••••••"
                      className="min-h-[42px] w-full px-3 py-2 rounded-lg border border-slate-300"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={busyAction === 'export_enc'}
                    className="min-h-[42px] inline-flex items-center justify-center gap-2 px-4 py-2 bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white font-bold rounded-lg cursor-pointer"
                  >
                    <Download className="w-4 h-4 text-[#C59B27]" />
                    <span>
                      {busyAction === 'export_enc'
                        ? 'جاري التشفير...'
                        : 'تنزيل النسخة المشفرة (.almuntadhar.enc)'}
                    </span>
                  </button>
                </form>
              </section>

              <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
                <div className="flex items-center gap-2">
                  <Upload className="w-5 h-5 text-[#1E4E8C]" />
                  <div>
                    <h4 className="font-display text-sm font-extrabold text-[#0B1F3A]">
                      فحص سريع أو استعادة مباشرة لملف نسخة محلي (.enc أو .db)
                    </h4>
                    <p className="text-xs text-slate-600">
                      يمكنك هنا فحص الملف قبل استعادته أو استخدام معالج الاستعادة الموجّه من القسم (7).
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end text-xs">
                  <div>
                    <label className="block font-bold text-[#0B1F3A] mb-1">اختر ملف النسخة الاحتياطية</label>
                    <label className="min-h-[42px] flex items-center justify-center gap-2 px-3 py-2 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-lg cursor-pointer font-bold text-[#0B1F3A]">
                      <Upload className="w-4 h-4 text-[#1E4E8C]" />
                      <span className="truncate">{uploadedFilename || 'رفع .almuntadhar.enc أو .db'}</span>
                      <input
                        type="file"
                        accept=".enc,.db"
                        onChange={handleUploadLocalFile}
                        className="sr-only"
                      />
                    </label>
                  </div>
                  <div>
                    <label className="block font-bold text-[#0B1F3A] mb-1">
                      كلمة مرور فك التشفير (لملفات .enc)
                    </label>
                    <input
                      type="password"
                      dir="ltr"
                      value={uploadPassphrase}
                      onChange={(e) => setUploadPassphrase(e.target.value)}
                      placeholder="اتركه فارغاً لملفات .db"
                      className="min-h-[42px] w-full px-3 py-2 rounded-lg border border-slate-300"
                    />
                  </div>
                  <button
                    type="button"
                    disabled={!uploadedBase64 || busyAction === 'inspect_upload'}
                    onClick={handleInspectUploadedFile}
                    className="min-h-[42px] px-4 py-2 bg-[#1E4E8C] hover:bg-[#0B1F3A] text-white font-bold rounded-lg cursor-pointer disabled:opacity-50"
                  >
                    فحص ومعاينة المحتوى
                  </button>
                </div>

                {inspectedPreview && (
                  <div className="p-4 rounded-xl bg-emerald-50/70 border border-emerald-300 space-y-3 text-xs">
                    <p className="font-extrabold text-emerald-950">
                      الملف جاهز وسليم ({inspectedPreview.filename}) — {inspectedPreview.recordCount} سجل
                    </p>
                    <p dir="ltr" className="font-mono text-[11px] text-slate-700">
                      SHA-256: {inspectedPreview.sha256Checksum} · Integrity: {inspectedPreview.integrityCheck}
                    </p>
                    <button
                      type="button"
                      disabled={busyAction === 'restore_upload'}
                      onClick={handleRestoreUploadedFile}
                      className="px-4 py-2 bg-red-700 hover:bg-red-800 text-white font-bold rounded-lg cursor-pointer"
                    >
                      {busyAction === 'restore_upload'
                        ? 'جاري الاستعادة الآمنة...'
                        : 'تأكيد استعادة هذه النسخة (مع حفظ لقطة أمان حالية)'}
                    </button>
                  </div>
                )}
              </section>
            </div>
          )}

          {/* ============================================================== */}
          {/* 7. استعادة البيانات (معالج موجّه من 11 خطوة)                  */}
          {/* ============================================================== */}
          {activeSection === 'recovery' && (
            <RestoreWizardSection
              statusPayload={dpStatus}
              localBackups={backups}
              preselectedDriveItem={preselectedDriveItem}
              onClearPreselectedDriveItem={() => setPreselectedDriveItem(null)}
              onRestored={async () => {
                await loadAll();
                onDataRestored?.();
              }}
              onGoToOverview={() => setActiveSection('overview')}
              onError={(err) => setError(err || null)}
            />
          )}

          {/* ============================================================== */}
          {/* 8. سجل النسخ الاحتياطية                                        */}
          {/* ============================================================== */}
          {activeSection === 'backup_history' && (
            <div className="space-y-6">
              <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="font-display text-base font-extrabold text-[#0B1F3A]">
                      8. سجل النسخ الاحتياطية الموثقة ({backups.length})
                    </h3>
                    <p className="text-xs text-slate-600">
                      يعرض جميع النسخ اليدوية والمجدولة ونقاط الأمان مع بصمات التحقق وحالة التوزيع السحابي.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={busyAction === 'create_backup'}
                    onClick={() => void handleCreateVerifiedBackup()}
                    className="min-h-[38px] px-3.5 py-1.5 bg-[#0B1F3A] text-white text-xs font-bold rounded-lg cursor-pointer"
                  >
                    إنشاء نسخة جديدة
                  </button>
                </div>

                <div className="space-y-2.5 text-xs">
                  {backups.map((b) => (
                    <div
                      key={b.backupId}
                      className="p-3.5 rounded-xl border border-slate-200 space-y-1.5 bg-slate-50/40"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span dir="ltr" className="font-mono font-extrabold text-[#0B1F3A]">
                            {b.filename}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded border font-bold ${
                              b.integrityStatus === 'verified'
                                ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                : 'bg-red-50 text-red-800 border-red-200'
                            }`}
                          >
                            {b.integrityStatus === 'verified' ? 'سليمة وموثقة' : b.integrityStatus}
                          </span>
                          <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-semibold">
                            {SOURCE_LABELS[b.source] || b.source}
                          </span>
                        </div>
                        <span className="text-slate-500 tabular-nums">
                          {(b.sizeBytes / 1024).toFixed(1)} KB · {b.recordCount} سجل ·{' '}
                          {b.createdAt.slice(0, 19).replace('T', ' ')}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600">
                        <span dir="ltr" className="font-mono">
                          SHA-256: {b.sha256Checksum ? `${b.sha256Checksum.slice(0, 22)}...` : '—'}
                        </span>
                        <div className="flex items-center gap-2">
                          <span>بواسطة: {b.createdBy}</span>
                          {b.fileExists && (
                            <button
                              type="button"
                              onClick={() =>
                                void apiDownload(
                                  `/api/admin/backups/${encodeURIComponent(b.filename)}`,
                                  b.filename
                                )
                              }
                              className="inline-flex items-center gap-1 px-2.5 py-1 bg-white border border-slate-300 text-[#0B1F3A] font-bold rounded cursor-pointer"
                            >
                              <Download className="w-3 h-3" />
                              <span>تنزيل</span>
                            </button>
                          )}
                        </div>
                      </div>
                      {b.errorMessage && (
                        <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded p-2">
                          ملاحظة جزئية: {b.errorMessage}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              </section>

              {dpStatus && dpStatus.cloudObjects.length > 0 && (
                <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
                  <h4 className="font-display text-sm font-extrabold text-[#0B1F3A]">
                    سجل النسخ المؤكدة في التخزين السحابي ({dpStatus.cloudObjects.length})
                  </h4>
                  <div className="overflow-x-auto border border-slate-200 rounded-xl">
                    <table className="w-full text-xs text-center border-collapse">
                      <thead className="bg-slate-100 text-[#0B1F3A]">
                        <tr>
                          <th className="p-2.5">المزود</th>
                          <th className="p-2.5">اسم الملف السحابي</th>
                          <th className="p-2.5">المجلد / الحساب</th>
                          <th className="p-2.5">السجلات / الحجم</th>
                          <th className="p-2.5">الوقت</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {dpStatus.cloudObjects.map((o) => (
                          <tr key={o.id}>
                            <td className="p-2.5 font-bold">
                              {DESTINATION_LABELS[o.provider as BackupDestinationId] || o.provider}
                            </td>
                            <td dir="ltr" className="p-2.5 font-mono text-center">
                              {o.remoteName}
                            </td>
                            <td className="p-2.5 text-slate-600">
                              {o.folderName || '—'} {o.accountEmail ? `(${o.accountEmail})` : ''}
                            </td>
                            <td className="p-2.5 tabular-nums">
                              {o.recordCount} سجل · {(o.sizeBytes / 1024).toFixed(1)} KB
                            </td>
                            <td dir="ltr" className="p-2.5 font-mono text-slate-500 text-center">
                              {o.createdAt.slice(0, 19).replace('T', ' ')}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>
              )}
            </div>
          )}

          {/* ============================================================== */}
          {/* 9. سجل عمليات الاستعادة                                        */}
          {/* ============================================================== */}
          {activeSection === 'recovery_history' && (
            <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <History className="w-5 h-5 text-[#1E4E8C]" />
                  <div>
                    <h3 className="font-display text-base font-extrabold text-[#0B1F3A]">
                      9. سجل عمليات الاستعادة والتعافي ({recoveryHistory.length})
                    </h3>
                    <p className="text-xs text-slate-600">
                      توثيق كامل لكل عملية استعادة تمت أو رُفضت، بما في ذلك لقطة ما قبل الاستعادة واسم المنفذ.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveSection('recovery')}
                  className="px-3.5 py-2 bg-[#0B1F3A] text-white text-xs font-bold rounded-lg cursor-pointer"
                >
                  بدء استعادة جديدة
                </button>
              </div>

              {recoveryHistory.length === 0 ? (
                <p className="text-xs text-slate-500 p-4 rounded-lg bg-slate-50 border border-slate-200">
                  لم تُجرَ أي عمليات استعادة حتى الآن.
                </p>
              ) : (
                <div className="overflow-x-auto border border-slate-200 rounded-xl">
                  <table className="w-full text-xs text-center border-collapse">
                    <thead className="bg-slate-100 text-[#0B1F3A]">
                      <tr>
                        <th className="p-2.5">النتيجة</th>
                        <th className="p-2.5">المصدر</th>
                        <th className="p-2.5">ملف النسخة</th>
                        <th className="p-2.5">لقطة ما قبل الاستعادة</th>
                        <th className="p-2.5">السجلات</th>
                        <th className="p-2.5">المنفذ</th>
                        <th className="p-2.5">الوقت</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {recoveryHistory.map((h) => (
                        <tr key={h.id}>
                          <td className="p-2.5 font-bold">
                            <span
                              className={
                                h.outcome === 'restored' ? 'text-emerald-700' : 'text-red-700'
                              }
                            >
                              {h.outcome === 'restored' ? 'نجحت' : h.outcome}
                            </span>
                          </td>
                          <td className="p-2.5">{SOURCE_LABELS[h.source] || h.source}</td>
                          <td dir="ltr" className="p-2.5 font-mono text-center">
                            {h.filename}
                          </td>
                          <td dir="ltr" className="p-2.5 font-mono text-slate-600 text-center">
                            {h.preRestoreSnapshot || '—'}
                          </td>
                          <td className="p-2.5 tabular-nums">{h.recordCount}</td>
                          <td className="p-2.5">{h.actorUsername}</td>
                          <td dir="ltr" className="p-2.5 font-mono text-slate-500 text-center">
                            {h.createdAt}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          )}

          {/* ============================================================== */}
          {/* 10. إعدادات النسخ التلقائي                                     */}
          {/* ============================================================== */}
          {activeSection === 'auto_settings' && (
            <AutoBackupSettingsSection
              policy={policy}
              onPolicySaved={(next) => {
                setPolicy(next);
                void loadAll();
              }}
              onNotify={(msg) => setMessage(msg)}
              onError={(err) => setError(err || null)}
            />
          )}

          {/* ============================================================== */}
          {/* 11. ربط وإدارة الحسابات والخدمات («إدارة الحسابات ومنافذ التخزين») */}
          {/* ============================================================== */}
          {activeSection === 'accounts_services' && !selectedService && (
            <div className="space-y-6">
              <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-5">
                <div>
                  <h3 className="font-display text-base font-extrabold text-[#0B1F3A]">
                    11. إدارة الحسابات ومنافذ التخزين والخدمات الخارجية ({services.length} خدمات)
                  </h3>
                  <p className="text-xs text-slate-600 mt-1">
                    اربط أو حدّث أو اختبر أو افصل أي حساب تخزين أو قاعدة بيانات سحابية أو خدمة تنبيهات من هنا بشكل مستقل.
                  </p>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {services.map((svc) => {
                    const st = STATUS_META[svc.status] || STATUS_META.incomplete;
                    return (
                      <div
                        key={svc.serviceId}
                        className="border border-slate-200 rounded-xl p-4 flex flex-col justify-between gap-3 bg-slate-50/40"
                      >
                        <div className="space-y-2">
                          <div className="flex items-start justify-between gap-2">
                            <h4 className="font-bold text-sm text-[#0B1F3A]">{svc.name}</h4>
                            <span
                              className={`px-2 py-0.5 rounded-md border text-[11px] font-bold shrink-0 ${st.badgeClass}`}
                            >
                              {st.label}
                            </span>
                          </div>
                          <p className="text-xs text-slate-600 leading-relaxed">{svc.purpose}</p>
                          {svc.lastSuccessAt && (
                            <p className="text-[11px] text-emerald-700 font-mono">
                              آخر اتصال ناجح: {svc.lastSuccessAt.slice(0, 19).replace('T', ' ')}
                            </p>
                          )}
                          {svc.lastError && svc.status !== 'connected' && (
                            <p className="text-[11px] text-red-700 bg-red-50 border border-red-100 rounded p-2">
                              آخر ملاحظة: {svc.lastError}
                            </p>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-200/70">
                          <button
                            type="button"
                            onClick={() => openServicePage(svc)}
                            className="min-h-[38px] px-3.5 py-1.5 bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white text-xs font-bold rounded-lg cursor-pointer"
                          >
                            إدارة الإعدادات
                          </button>
                          <button
                            type="button"
                            disabled={busyAction === `test_${svc.serviceId}`}
                            onClick={() => void handleTestService(svc.serviceId)}
                            className="min-h-[38px] px-3.5 py-1.5 bg-white hover:bg-slate-100 border border-slate-300 text-[#0B1F3A] text-xs font-bold rounded-lg cursor-pointer disabled:opacity-50"
                          >
                            {busyAction === `test_${svc.serviceId}` ? 'جاري الاختبار...' : 'اختبار الاتصال'}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>

              {/* Google Sign-In RBAC Access Management */}
              {googleAuth && (
                <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-5">
                  <div className="flex items-center gap-2">
                    <KeyRound className="w-5 h-5 text-[#1E4E8C]" />
                    <div>
                      <h4 className="font-display text-sm font-extrabold text-[#0B1F3A]">
                        إدارة مصادقة تسجيل الدخول عبر Google والتحكم بالوصول (RBAC)
                      </h4>
                      <p className="text-xs text-slate-600">
                        تخصيص حسابات المدراء والمشرفين المسموح لها بالدخول عبر زر Google، ومراجعة طلبات الدخول غير المخولة.
                      </p>
                    </div>
                  </div>

                  <form
                    onSubmit={handleManualLinkGoogle}
                    className="p-4 rounded-xl bg-slate-50 border border-slate-200 grid grid-cols-1 sm:grid-cols-3 gap-3 items-end text-xs"
                  >
                    <div>
                      <label className="block font-bold text-[#0B1F3A] mb-1">الحساب الإداري</label>
                      <select
                        value={manualLinkAdminId}
                        onChange={(e) => setManualLinkAdminId(e.target.value)}
                        required
                        className="min-h-[42px] w-full px-3 py-2 rounded-lg border border-slate-300 bg-white"
                      >
                        <option value="">اختر حساباً إدارياً...</option>
                        {googleAuth.linkedAdmins.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.fullName} ({a.username} - {a.role})
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block font-bold text-[#0B1F3A] mb-1">بريد Google المراد ربطه</label>
                      <input
                        type="email"
                        dir="ltr"
                        value={manualLinkEmail}
                        onChange={(e) => setManualLinkEmail(e.target.value)}
                        placeholder="admin@gmail.com"
                        required
                        className="min-h-[42px] w-full px-3 py-2 font-mono rounded-lg border border-slate-300 bg-white"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={busyAction === 'link_google'}
                      className="min-h-[42px] px-4 py-2 bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white font-bold rounded-lg cursor-pointer"
                    >
                      ربط بريد الدخول
                    </button>
                  </form>

                  <div className="overflow-x-auto border border-slate-200 rounded-xl">
                    <table className="w-full text-xs text-center border-collapse">
                      <thead className="bg-slate-100 text-[#0B1F3A]">
                        <tr>
                          <th className="p-2.5">الاسم</th>
                          <th className="p-2.5">المستخدم</th>
                          <th className="p-2.5">الدور</th>
                          <th className="p-2.5">بريد Google للدخول</th>
                          <th className="p-2.5">إجراء</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {googleAuth.linkedAdmins.map((adm) => (
                          <tr key={adm.id}>
                            <td className="p-2.5 font-bold text-[#0B1F3A]">{adm.fullName}</td>
                            <td dir="ltr" className="p-2.5 font-mono text-slate-600 text-center">
                              {adm.username}
                            </td>
                            <td className="p-2.5">{adm.role}</td>
                            <td dir="ltr" className="p-2.5 font-mono text-center">
                              {adm.googleEmail ? (
                                <span className="text-emerald-700 font-bold">{adm.googleEmail}</span>
                              ) : (
                                <span className="text-slate-400">غير مرتبط</span>
                              )}
                            </td>
                            <td className="p-2.5">
                              {adm.googleEmail && (
                                <button
                                  type="button"
                                  onClick={() => void handleRevokeGoogle({ adminId: adm.id })}
                                  className="px-2.5 py-1 bg-red-50 hover:bg-red-100 text-red-700 rounded font-bold cursor-pointer"
                                >
                                  فك الارتباط
                                </button>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {googleAuth.requests.filter((r) => r.status === 'pending').length > 0 && (
                    <div className="space-y-2 text-xs">
                      <h5 className="font-extrabold text-[#0B1F3A]">
                        طلبات دخول Google المعلقة بانتظار المراجعة:
                      </h5>
                      {googleAuth.requests
                        .filter((r) => r.status === 'pending')
                        .map((r) => (
                          <div
                            key={r.id}
                            className="p-3 rounded-xl border border-amber-200 bg-amber-50/50 flex flex-wrap items-center justify-between gap-2"
                          >
                            <div>
                              <span dir="ltr" className="font-mono font-bold text-[#0B1F3A]">
                                {r.email}
                              </span>
                              <span className="mr-2 text-slate-500">({r.requestedAt})</span>
                            </div>
                            <div className="flex flex-wrap items-center gap-2">
                              <select
                                aria-label={`ربط ${r.email}`}
                                value={approveLinkSelection[r.id] || googleAuth.linkedAdmins[0]?.id || ''}
                                onChange={(e) =>
                                  setApproveLinkSelection({
                                    ...approveLinkSelection,
                                    [r.id]: Number(e.target.value),
                                  })
                                }
                                className="px-2.5 py-1.5 border border-slate-300 rounded-md bg-white"
                              >
                                {googleAuth.linkedAdmins.map((a) => (
                                  <option key={a.id} value={a.id}>
                                    {a.fullName} ({a.role})
                                  </option>
                                ))}
                              </select>
                              <button
                                type="button"
                                onClick={() => void handleApproveGoogleRequest(r.id)}
                                className="px-3 py-1.5 bg-emerald-700 text-white font-bold rounded-md cursor-pointer"
                              >
                                موافقة وربط
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleRevokeGoogle({ requestId: r.id })}
                                className="px-3 py-1.5 bg-red-600 text-white font-bold rounded-md cursor-pointer"
                              >
                                رفض
                              </button>
                            </div>
                          </div>
                        ))}
                    </div>
                  )}
                </section>
              )}
            </div>
          )}

          {/* Dedicated Per-Service Configuration Page */}
          {activeSection === 'accounts_services' && selectedService && (
            <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-200">
                <div className="space-y-1">
                  <button
                    type="button"
                    onClick={() => setSelectedServiceId(null)}
                    className="inline-flex items-center gap-1 text-xs font-bold text-[#1E4E8C] hover:text-[#0B1F3A] cursor-pointer mb-1"
                  >
                    <ArrowRight className="w-3.5 h-3.5" />
                    <span>العودة إلى قائمة الحسابات والخدمات</span>
                  </button>
                  <h3 className="font-display text-lg font-extrabold text-[#0B1F3A]">
                    {selectedService.name}
                  </h3>
                  <p className="text-xs text-slate-600">{selectedService.purpose}</p>
                </div>
                <span
                  className={`px-3 py-1 rounded-md border text-xs font-bold ${
                    STATUS_META[selectedService.status].badgeClass
                  }`}
                >
                  {STATUS_META[selectedService.status].label}
                </span>
              </div>

              {selectedService.billingNotice && (
                <div className="p-3.5 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-950">
                  <strong>إفصاح التكلفة والفوترة:</strong> {selectedService.billingNotice}
                </div>
              )}

              <div className="p-4 rounded-xl bg-blue-50/60 border border-blue-200 space-y-2">
                <h4 className="text-xs font-extrabold text-[#0B1F3A]">خطوات الإعداد والربط:</h4>
                <ol className="list-decimal list-inside space-y-1 text-xs text-slate-700">
                  {selectedService.instructions.map((step, i) => (
                    <li key={i}>{step}</li>
                  ))}
                </ol>
                {(selectedService.serviceId === 'google_drive' ||
                  selectedService.serviceId === 'google_sheets') && (
                  <div className="pt-2">
                    <button
                      type="button"
                      disabled={busyAction === 'google_oauth_popup'}
                      onClick={handleConnectGoogleOAuthForService}
                      className="min-h-[38px] px-3.5 py-1.5 bg-[#1E4E8C] hover:bg-[#0B1F3A] text-white text-xs font-bold rounded-lg cursor-pointer"
                    >
                      تفويض حساب Google الآن
                    </button>
                  </div>
                )}
              </div>

              <form onSubmit={handleSaveService} className="space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {selectedService.fields.map((f) => {
                    const secretInfo = selectedService.secretStatus?.[f.key];
                    if (f.type === 'boolean') {
                      return (
                        <label
                          key={f.key}
                          className="md:col-span-2 flex items-center gap-2.5 p-3 rounded-lg border border-slate-200 bg-slate-50 cursor-pointer text-xs font-bold text-[#0B1F3A]"
                        >
                          <input
                            type="checkbox"
                            checked={Boolean(serviceForm[f.key])}
                            onChange={(e) =>
                              setServiceForm({ ...serviceForm, [f.key]: e.target.checked })
                            }
                          />
                          <span>{f.label}</span>
                        </label>
                      );
                    }
                    if (f.type === 'textarea') {
                      return (
                        <div key={f.key} className="md:col-span-2 space-y-1">
                          <label className="block text-xs font-bold text-[#0B1F3A]">
                            {f.label}
                            {secretInfo?.configured && (
                              <span className="mr-2 text-[11px] text-emerald-700 font-mono">
                                (محفوظ مشفراً: {secretInfo.maskedPreview})
                              </span>
                            )}
                          </label>
                          <textarea
                            rows={3}
                            dir="ltr"
                            value={String(serviceForm[f.key] ?? '')}
                            onChange={(e) =>
                              setServiceForm({ ...serviceForm, [f.key]: e.target.value })
                            }
                            placeholder={
                              secretInfo?.configured
                                ? 'اتركه فارغاً للإبقاء على القيمة المشفرة الحالية أو أدخل قيمة جديدة'
                                : f.placeholder
                            }
                            className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-300"
                          />
                        </div>
                      );
                    }
                    return (
                      <div key={f.key} className="space-y-1">
                        <label className="block text-xs font-bold text-[#0B1F3A]">
                          {f.label}
                          {f.secret && secretInfo?.configured && (
                            <span className="mr-2 text-[11px] text-emerald-700 font-mono">
                              (محفوظ: {secretInfo.maskedPreview})
                            </span>
                          )}
                        </label>
                        <input
                          type={f.type === 'password' ? 'password' : f.type === 'number' ? 'number' : 'text'}
                          dir="ltr"
                          value={String(serviceForm[f.key] ?? '')}
                          onChange={(e) =>
                            setServiceForm({ ...serviceForm, [f.key]: e.target.value })
                          }
                          placeholder={
                            f.secret && secretInfo?.configured
                              ? 'محفوظ مشفر — اتركه فارغاً للإبقاء عليه'
                              : f.placeholder
                          }
                          className="min-h-[42px] w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-300"
                        />
                      </div>
                    );
                  })}
                </div>

                {disconnectConfirmId === selectedService.serviceId && (
                  <div className="p-4 rounded-xl bg-red-50 border border-red-300 space-y-2.5 text-xs">
                    <p className="font-bold text-red-900">
                      هل أنت متأكد من فصل ({selectedService.name})؟
                      {selectedService.serviceId === 'google_drive'
                        ? ' سيتم إيقاف الارتباط فقط ولن تُحذف أي ملفات نسخ احتياطية محفوظة في Google Drive.'
                        : ' سيتم مسح المفاتيح السرية الخاصة بها من الخادم بأمان.'}
                    </p>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        disabled={busyAction === 'disconnect_service'}
                        onClick={() => void handleDisconnectService(selectedService.serviceId)}
                        className="px-4 py-2 bg-red-700 text-white font-bold rounded-lg cursor-pointer"
                      >
                        تأكيد الفصل
                      </button>
                      <button
                        type="button"
                        onClick={() => setDisconnectConfirmId(null)}
                        className="px-4 py-2 bg-white border border-slate-300 text-slate-700 font-bold rounded-lg cursor-pointer"
                      >
                        إلغاء
                      </button>
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-200">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="submit"
                      disabled={busyAction === 'save_service'}
                      className="min-h-[42px] px-4 py-2 bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white text-xs font-bold rounded-lg cursor-pointer disabled:opacity-50"
                    >
                      {busyAction === 'save_service' ? 'جاري الحفظ...' : 'حفظ الإعدادات'}
                    </button>
                    <button
                      type="button"
                      disabled={busyAction === `test_${selectedService.serviceId}`}
                      onClick={() => void handleTestService(selectedService.serviceId)}
                      className="min-h-[42px] px-4 py-2 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold rounded-lg cursor-pointer disabled:opacity-50"
                    >
                      {busyAction === `test_${selectedService.serviceId}`
                        ? 'جاري الاختبار...'
                        : 'اختبار الاتصال الفعلي'}
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => setDisconnectConfirmId(selectedService.serviceId)}
                    className="min-h-[42px] px-4 py-2 bg-red-50 hover:bg-red-100 border border-red-200 text-red-700 text-xs font-bold rounded-lg cursor-pointer"
                  >
                    فصل الحساب أو الخدمة
                  </button>
                </div>
              </form>
            </section>
          )}

          {/* ============================================================== */}
          {/* 12. حالة المزامنة والحماية والأمان والتدقيق                   */}
          {/* ============================================================== */}
          {activeSection === 'sync_protection' && (
            <div className="space-y-6">
              {/* Offline Sync & Queue */}
              <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="font-display text-base font-extrabold text-[#0B1F3A]">
                      12. حالة المزامنة والحماية (Online/Offline + الأمان + السجلات)
                    </h3>
                    <p className="text-xs text-slate-600">
                      مراقبة اتصال الشبكة، طابور العمليات دون اتصال، دروع الأمان، وصحة الخادم.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={busyAction === 'flush_offline' || offlineItems.length === 0}
                    onClick={handleFlushOffline}
                    className="min-h-[40px] inline-flex items-center gap-2 px-4 py-2 bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white text-xs font-bold rounded-lg cursor-pointer disabled:opacity-50"
                  >
                    <RefreshCw className={`w-4 h-4 ${busyAction === 'flush_offline' ? 'animate-spin' : ''}`} />
                    <span>مزامنة الطابور المحلي</span>
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                  <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 flex items-center gap-2.5">
                    {isOnline ? (
                      <Wifi className="w-4 h-4 text-emerald-700" />
                    ) : (
                      <WifiOff className="w-4 h-4 text-amber-700" />
                    )}
                    <div>
                      <span className="text-slate-500 block">حالة اتصال المتصفح</span>
                      <strong className={isOnline ? 'text-emerald-700' : 'text-amber-800'}>
                        {isOnline ? 'متصل بالشبكة (Online)' : 'دون اتصال (Offline)'}
                      </strong>
                    </div>
                  </div>
                  <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                    <span className="text-slate-500 block">عمليات محلية معلقة</span>
                    <strong className="text-sm text-[#0B1F3A] tabular-nums">{offlineItems.length} عملية</strong>
                  </div>
                  <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                    <span className="text-slate-500 block">آخر مزامنة للجلسة</span>
                    <strong dir="ltr" className="font-mono text-slate-700">
                      {getLastCloudSyncAt() ? getLastCloudSyncAt()!.slice(0, 19).replace('T', ' ') : 'الكل متزامن'}
                    </strong>
                  </div>
                </div>

                {offlineItems.length > 0 && (
                  <div className="space-y-2 text-xs">
                    {offlineItems.map((item) => (
                      <div
                        key={item.id ?? item.operationId}
                        className="p-3 rounded-xl border border-amber-200 bg-amber-50/60 flex flex-wrap items-center justify-between gap-2"
                      >
                        <div>
                          <span className="font-bold text-[#0B1F3A]">{item.label}</span>
                          {item.lastError && <p className="text-red-700 text-[11px]">{item.lastError}</p>}
                        </div>
                        {typeof item.id === 'number' && (
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => void retryOfflineMutation(item.id!).then(refreshOfflineList)}
                              className="px-3 py-1 bg-[#0B1F3A] text-white font-bold rounded cursor-pointer"
                            >
                              إعادة
                            </button>
                            <button
                              type="button"
                              onClick={() => void discardOfflineMutation(item.id!).then(refreshOfflineList)}
                              className="inline-flex items-center gap-1 px-3 py-1 bg-white border border-red-300 text-red-700 font-bold rounded cursor-pointer"
                            >
                              <Trash2 className="w-3 h-3" />
                              <span>حذف</span>
                            </button>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {/* Runtime Health */}
              {health && (
                <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
                  <div className="flex items-center gap-2">
                    <Activity className="w-4 h-4 text-[#1E4E8C]" />
                    <h4 className="font-display text-sm font-extrabold text-[#0B1F3A]">
                      صحة الخادم وبيئة التشغيل
                    </h4>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                    <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                      <span className="text-slate-500 block">Node.js</span>
                      <strong dir="ltr" className="font-mono text-[#0B1F3A]">
                        {health.runtime.nodeVersion}
                      </strong>
                    </div>
                    <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                      <span className="text-slate-500 block">مدة التشغيل</span>
                      <strong className="text-[#0B1F3A] tabular-nums">
                        {Math.floor(health.runtime.uptimeSeconds / 60)} دقيقة
                      </strong>
                    </div>
                    <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                      <span className="text-slate-500 block">الذاكرة (RSS / Heap)</span>
                      <strong className="text-[#0B1F3A] tabular-nums">
                        {health.runtime.rssMb} / {health.runtime.heapUsedMb} MB
                      </strong>
                    </div>
                    <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                      <span className="text-slate-500 block">محاولات دخول فاشلة (24 س)</span>
                      <strong className={health.runtime.failedLogins24h > 5 ? 'text-red-700' : 'text-emerald-700'}>
                        {health.runtime.failedLogins24h}
                      </strong>
                    </div>
                  </div>
                </section>
              )}

              {/* Security Posture */}
              {securityOverview && (
                <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
                  <div className="flex items-center gap-2">
                    <Shield className="w-4 h-4 text-[#1E4E8C]" />
                    <h4 className="font-display text-sm font-extrabold text-[#0B1F3A]">
                      درع الأمان والتشفير وحماية الجلسات
                    </h4>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                    <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                      <span className="text-slate-500 block">خزنة الأسرار السحابية</span>
                      <strong className="text-emerald-700">
                        AES-256-GCM ({securityOverview.posture.vaultKeySource})
                      </strong>
                    </div>
                    <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                      <span className="text-slate-500 block">حماية الجلسات والطلبات</span>
                      <strong className="text-emerald-700">CSRF Guard + Rate Limit + HttpOnly</strong>
                    </div>
                    <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                      <span className="text-slate-500 block">تشفير النسخ المحلية</span>
                      <strong dir="ltr" className="font-mono text-[#0B1F3A]">
                        {securityOverview.posture.backupEncryption}
                      </strong>
                    </div>
                  </div>
                </section>
              )}

              {/* Audit Logs */}
              <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <ScrollText className="w-4 h-4 text-[#1E4E8C]" />
                    <h4 className="font-display text-sm font-extrabold text-[#0B1F3A]">
                      سجلات التدقيق والمراقبة الأمنية
                    </h4>
                  </div>
                  <input
                    type="search"
                    value={auditSearch}
                    onChange={(e) => setAuditSearch(e.target.value)}
                    placeholder="بحث بالمستخدم أو الإجراء..."
                    className="min-h-[38px] w-full sm:w-64 px-3 py-1.5 text-xs rounded-lg border border-slate-300"
                  />
                </div>
                <div className="overflow-x-auto max-h-[380px] border border-slate-200 rounded-xl">
                  <table className="w-full text-xs text-center border-collapse">
                    <thead className="bg-slate-100 text-[#0B1F3A] sticky top-0">
                      <tr>
                        <th className="p-2.5">الوقت</th>
                        <th className="p-2.5">المنفذ</th>
                        <th className="p-2.5">الإجراء</th>
                        <th className="p-2.5">التفاصيل</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredAuditLogs.map((log) => (
                        <tr key={log.id}>
                          <td dir="ltr" className="p-2.5 font-mono text-slate-500 whitespace-nowrap text-center">
                            {log.createdAt}
                          </td>
                          <td dir="ltr" className="p-2.5 font-mono font-bold text-[#0B1F3A] text-center">
                            {log.actorUsername}
                          </td>
                          <td dir="ltr" className="p-2.5 font-mono text-[#1E4E8C] text-center">
                            {log.action}
                          </td>
                          <td className="p-2.5 text-slate-700 text-center">{log.summary}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
