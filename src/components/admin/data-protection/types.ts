export type DataProtectionSectionKey =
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

export type IntegrationStatus =
  | 'connected'
  | 'incomplete'
  | 'auth_required'
  | 'failed'
  | 'unavailable'
  | 'not_implemented';

export type BackupDestinationId = 'local_disk' | 'google_drive' | 's3_storage' | 'firestore';

export interface IntegrationFieldDescriptor {
  key: string;
  label: string;
  type: 'text' | 'number' | 'password' | 'textarea' | 'boolean';
  secret?: boolean;
  required?: boolean;
  placeholder?: string;
  helpText?: string;
}

export interface IntegrationServiceView {
  serviceId: string;
  name: string;
  category: 'database' | 'auth' | 'storage' | 'notifications' | 'monitoring';
  purpose: string;
  billingNotice: string | null;
  instructions: string[];
  fields: IntegrationFieldDescriptor[];
  enabled: boolean;
  status: IntegrationStatus;
  config: Record<string, string | boolean>;
  secretStatus: Record<string, { configured: boolean; maskedPreview: string }>;
  projectId?: string;
  endpoint?: string;
  bucket?: string;
  lastTestedAt: string | null;
  lastSuccessAt: string | null;
  lastError: string;
  updatedAt: string | null;
}

export interface DestinationUploadOutcome {
  target: BackupDestinationId;
  ok: boolean;
  detail: string;
  error?: string;
}

export interface VerifiedBackupRecord {
  backupId: string;
  filename: string;
  source: string;
  sizeBytes: number;
  recordCount: number;
  counts: Record<string, number>;
  sha256Checksum: string;
  integrityStatus: 'verified' | 'corrupted' | 'pending' | 'failed';
  cloudTargets: string[];
  errorMessage: string;
  createdBy: string;
  createdAt: string;
  fileExists: boolean;
  destinationResults?: DestinationUploadOutcome[];
}

export interface BackupPolicy {
  enabled: boolean;
  intervalMinutes: number;
  retentionCount: number;
  autoCloudSync: boolean;
  destinations: BackupDestinationId[];
  primaryCloudDestination: 'google_drive' | 's3_storage' | 'firestore';
  secondaryCloudDestination: 's3_storage' | 'firestore' | 'none';
  createCheckpointsBeforeCriticalOps: boolean;
  checkpointOnMutations: boolean;
  checkpointMutationThreshold: number;
  alertOnFailure: boolean;
  driveFolderName: string;
  lastSuccessfulBackupAt: string | null;
  nextScheduledBackupAt: string | null;
}

export interface RecoveryHistoryEntry {
  id: number;
  backupId: string;
  filename: string;
  source: string;
  preRestoreSnapshot: string;
  outcome: 'restored' | 'rejected' | 'failed';
  recordCount: number;
  sha256Checksum: string;
  notes: string;
  actorUsername: string;
  createdAt: string;
}

export interface DriveAccountInfo {
  emailAddress: string;
  displayName: string;
  quotaLimitBytes: number;
  quotaUsageBytes: number;
}

export interface DriveFolderInfo {
  id: string;
  name: string;
  createdTime: string;
  isNew: boolean;
}

export interface DriveBackupItem {
  remoteId: string;
  name: string;
  backupId: string;
  source: string;
  folderId: string;
  folderName: string;
  sizeBytes: number;
  md5Checksum: string;
  sha256Checksum: string;
  recordCount: number;
  studentCount: number;
  gradeCount: number;
  appVersion: string;
  createdTime: string;
  verifiedMetadata: boolean;
}

export interface S3BackupItem {
  key: string;
  filename: string;
  sizeBytes: number;
  lastModified: string;
  etag: string;
}

export interface MutationJournalItem {
  id: number;
  entityType: string;
  action: string;
  entityId: string;
  actorUsername: string;
  summary: string;
  checkpointBackupId: string | null;
  createdAt: string;
}

export interface CloudObjectItem {
  id: number;
  backupId: string;
  provider: 'google_drive' | 's3_storage' | 'firestore';
  remoteId: string;
  remoteName: string;
  folderId: string;
  folderName: string;
  accountEmail: string;
  sha256Checksum: string;
  md5Checksum: string;
  sizeBytes: number;
  recordCount: number;
  verified: boolean;
  createdAt: string;
}

export interface DataProtectionStatusPayload {
  database: {
    primaryEngine: string;
    sqlitePath: string;
    dataDir: string;
    backupsDir: string;
    sizeBytes: number;
    recordCount: number;
    counts: Record<string, number>;
    guard: {
      status: 'healthy' | 'warning' | 'corrupted';
      integrityCheck: string;
      anomalyDetected: boolean;
      anomalyMessage: string | null;
      expectedMinStudents: number;
      currentStudents: number;
    };
  };
  policy: BackupPolicy;
  mutations: {
    uncheckpointedCount: number;
    recent: MutationJournalItem[];
  };
  cloudObjects: CloudObjectItem[];
  backupsSummary: {
    totalCount: number;
    verifiedCount: number;
    failedCount: number;
    latestVerified: VerifiedBackupRecord | null;
  };
  destinations: {
    localDisk: {
      enabled: boolean;
      status: string;
      backupsDir: string;
    };
    googleDrive: {
      enabled: boolean;
      status: IntegrationStatus;
      connectedEmail: string;
      folderName: string;
      folderId: string;
      lastSuccessAt: string | null;
      lastError: string;
      serverRefreshConfigured: boolean;
      driveObjectsCount: number;
    };
    s3Storage: {
      enabled: boolean;
      status: IntegrationStatus;
      providerHint: string;
      bucket: string;
      endpoint: string;
      lastSuccessAt: string | null;
      lastError: string;
      s3ObjectsCount: number;
    };
    firestore: {
      enabled: boolean;
      status: IntegrationStatus;
      databaseId: string;
      lastSuccessAt: string | null;
      lastError: string;
    };
    postgresql: {
      enabled: boolean;
      status: IntegrationStatus;
      host: string;
      lastSuccessAt: string | null;
    };
  };
  cloudPersistence?: {
    isFreshBaseline: boolean;
    lastCloudSyncedAt: string | null;
    lastCloudSyncedChecksum: string | null;
    postgresEnvConfigured: boolean;
    firebaseServiceAccountEnvConfigured: boolean;
  };
}

export interface SystemHealthPayload {
  database: {
    primaryEngine: string;
    sqlitePath: string;
    dataDir: string;
    backupsDir: string;
    sizeBytes: number;
    recordCount: number;
    counts: Record<string, number>;
    guard: {
      status: 'healthy' | 'warning' | 'corrupted';
      integrityCheck: string;
      anomalyDetected: boolean;
      anomalyMessage: string | null;
      expectedMinStudents: number;
      currentStudents: number;
    };
    postgresConfigured: boolean;
    postgresConnected: boolean;
  };
  backups: {
    totalCount: number;
    verifiedCount: number;
    failedCount: number;
    latestVerified: VerifiedBackupRecord | null;
    policy: BackupPolicy;
  };
  servicesSummary: Array<{
    serviceId: string;
    name: string;
    status: IntegrationStatus;
    enabled: boolean;
    lastSuccessAt: string | null;
  }>;
  runtime: {
    nodeVersion: string;
    uptimeSeconds: number;
    rssMb: number;
    heapUsedMb: number;
    vaultKeySource: string;
    failedLogins24h: number;
    isProduction: boolean;
  };
}

export interface GoogleAuthStatusPayload {
  firebaseProjectId: string;
  authDomain: string;
  oAuthClientId: string;
  bootstrappedOwnerEmail: string;
  requests: Array<{
    id: number;
    email: string;
    firebaseUid: string;
    displayName: string;
    status: string;
    assignedRole: string;
    linkedAdminId: number | null;
    requestedAt: string;
    reviewedBy: string | null;
    reviewedAt: string | null;
  }>;
  linkedAdmins: Array<{
    id: number;
    username: string;
    fullName: string;
    role: string;
    isActive: boolean;
    googleEmail: string | null;
  }>;
}

export interface SecurityOverviewPayload {
  posture: {
    sessionSigning: string;
    vaultKeySource: string;
    csrfOriginGuard: boolean;
    apiRateLimiting: boolean;
    loginBruteForceLockout: boolean;
    passwordHashing: string;
    backupEncryption: string;
    firestoreRulesHardened: boolean;
  };
  loginAttempts: Array<{
    id: number;
    usernameOrEmail: string;
    authMethod: 'password' | 'google';
    success: boolean;
    ipAddress: string;
    userAgent: string;
    reason: string;
    createdAt: string;
  }>;
}

export const STATUS_META: Record<IntegrationStatus, { label: string; badgeClass: string }> = {
  connected: {
    label: 'متصل ويعمل',
    badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  },
  incomplete: {
    label: 'الإعداد غير مكتمل',
    badgeClass: 'bg-amber-50 text-amber-900 border-amber-200',
  },
  auth_required: {
    label: 'يتطلب تفويضاً',
    badgeClass: 'bg-blue-50 text-blue-800 border-blue-200',
  },
  failed: {
    label: 'فشل الاتصال',
    badgeClass: 'bg-red-50 text-red-800 border-red-200',
  },
  unavailable: {
    label: 'الخدمة غير متوفرة',
    badgeClass: 'bg-slate-100 text-slate-700 border-slate-300',
  },
  not_implemented: {
    label: 'ميزة قيد التطوير',
    badgeClass: 'bg-purple-50 text-purple-800 border-purple-200',
  },
};

export const TABLE_LABELS: Record<string, string> = {
  academic_years: 'الأعوام الدراسية',
  classes: 'الصفوف الدراسية',
  sections: 'الشعب',
  students: 'الطلاب',
  subjects: 'المواد الدراسية',
  exams: 'الامتحانات',
  grades: 'سجلات الدرجات',
  student_attendance: 'سجل الغياب اليومي',
  student_attendance_direct: 'الغياب التراكمي',
  admins: 'حسابات الإدارة والمدرسين',
  announcements: 'الإعلانات',
};

export const SOURCE_LABELS: Record<string, string> = {
  manual: 'يدوي',
  auto_scheduled: 'تلقائي مجدول',
  pre_operation: 'نقطة أمان تلقائية',
  pre_migration: 'قبل الترحيل السحابي',
  pre_restore: 'قبل الاستعادة',
  device_import: 'مستورد من جهاز',
  local_snapshot: 'نسخة محلية',
  google_drive: 'Google Drive',
  s3_storage: 'تخزين سحابي S3/R2',
  firestore: 'سحابة Firestore',
  browser_mirror: 'ذاكرة المتصفح الآمنة',
};

export const DESTINATION_LABELS: Record<BackupDestinationId, string> = {
  local_disk: 'نسخة الخادم المحلية (SQLite)',
  google_drive: 'حساب Google Drive الشخصي',
  s3_storage: 'التخزين السحابي المستقل (GCS/R2/S3/B2)',
  firestore: 'سحابة Firebase Firestore',
};
