import type {
  AdminRole,
  Announcement,
  AnnouncementAttachment,
  AnnouncementVoiceNote,
  AudienceScopeTarget,
  AudienceTargetMode,
  HomePostCategory,
  SchoolClass,
  Section,
  TeacherAssignment,
  WeeklyScheduleEntry,
} from '../types/school.ts';

export const SCHOOL_SIGNATURE = 'إعدادية المنتظر';

export const HOME_POST_CATEGORIES: readonly HomePostCategory[] = [
  'مهم',
  'تنبيه',
  'تنويه',
  'عاجل',
  'إعلان',
  'عطلة رسمية',
] as const;

export const OTHER_HOME_CATEGORY = 'أخرى' as const;

const LEGACY_CATEGORY_SLUGS = new Set([
  'urgent',
  'alert',
  'important_alert',
  'official_notice',
  'admin_notice',
  'exam',
  'student_message',
  'normal',
  'announcement',
  'news',
  'activity',
  'holiday',
]);

export interface HomeCategoryMeta {
  id: HomePostCategory;
  label: string;
  badgeClass: string;
  accentDotClass: string;
}

export const HOME_CATEGORY_META: Record<HomePostCategory, HomeCategoryMeta> = {
  مهم: {
    id: 'مهم',
    label: 'مهم',
    badgeClass: 'bg-[#0B1F3A] text-[#C59B27] border-[#0B1F3A]',
    accentDotClass: 'bg-[#0B1F3A]',
  },
  تنبيه: {
    id: 'تنبيه',
    label: 'تنبيه',
    badgeClass: 'bg-amber-50 text-amber-900 border-amber-200',
    accentDotClass: 'bg-amber-600',
  },
  تنويه: {
    id: 'تنويه',
    label: 'تنويه',
    badgeClass: 'bg-sky-50 text-sky-900 border-sky-200',
    accentDotClass: 'bg-sky-600',
  },
  عاجل: {
    id: 'عاجل',
    label: 'عاجل',
    badgeClass: 'bg-rose-50 text-rose-800 border-rose-200',
    accentDotClass: 'bg-rose-600',
  },
  إعلان: {
    id: 'إعلان',
    label: 'إعلان',
    badgeClass: 'bg-slate-100 text-[#0B1F3A] border-slate-200',
    accentDotClass: 'bg-[#1E4E8C]',
  },
  'عطلة رسمية': {
    id: 'عطلة رسمية',
    label: 'عطلة رسمية',
    badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200',
    accentDotClass: 'bg-emerald-600',
  },
};

export function isPresetHomePostCategory(raw: unknown): boolean {
  const val = String(raw || '').trim();
  return (HOME_POST_CATEGORIES as readonly string[]).includes(val);
}

export function normalizeHomePostCategory(raw: unknown): HomePostCategory {
  const val = String(raw || '').trim();
  if (!val) return 'إعلان';
  if ((HOME_POST_CATEGORIES as readonly string[]).includes(val)) {
    return val as HomePostCategory;
  }
  switch (val) {
    case 'urgent':
    case 'alert':
    case 'important_alert':
      return 'عاجل';
    case 'official_notice':
    case 'admin_notice':
      return 'تنبيه';
    case 'exam':
      return 'مهم';
    case 'student_message':
    case 'normal':
      return 'تنويه';
    case 'announcement':
    case 'news':
    case 'activity':
    case 'holiday':
      return 'إعلان';
    default:
      return LEGACY_CATEGORY_SLUGS.has(val) ? 'إعلان' : val.slice(0, 60);
  }
}

export function getHomePostCategoryMeta(raw: unknown): HomeCategoryMeta {
  const normalized = normalizeHomePostCategory(raw);
  if (Object.prototype.hasOwnProperty.call(HOME_CATEGORY_META, normalized)) {
    return HOME_CATEGORY_META[normalized];
  }
  return {
    id: normalized,
    label: normalized,
    badgeClass: 'bg-indigo-50 text-indigo-900 border-indigo-200',
    accentDotClass: 'bg-indigo-600',
  };
}

export function sanitizeTargetIdSegment(raw: string): string {
  const clean = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '_');
  return clean || 'item';
}

export function resolveAuthorSignature(
  role: AdminRole | 'public' | string,
  fullName?: string | null
): string {
  const r = String(role || '').trim().toLowerCase();
  if (r === 'owner' || r === 'admin' || r === 'principal' || r === 'supervisor' || r === 'assistant' || r === 'vice_principal') {
    return SCHOOL_SIGNATURE;
  }
  if (r === 'teacher') {
    return String(fullName || '').trim() || 'أستاذ المادة';
  }
  return SCHOOL_SIGNATURE;
}

export interface TeacherScopeOption {
  classId: number;
  className: string;
  sectionId: number | null;
  sectionName: string | null;
}

export function getAllowedTeacherScopes(params: {
  teacherUsername?: string | null;
  assignments?: TeacherAssignment[];
  weeklySchedules?: WeeklyScheduleEntry[];
  classes?: Array<Pick<SchoolClass, 'id' | 'name'>>;
  sections?: Array<Pick<Section, 'id' | 'classId' | 'name'>>;
}): TeacherScopeOption[] {
  const cleanUsername = String(params.teacherUsername || '').trim().toLowerCase();
  const classNameMap = new Map<number, string>();
  for (const c of params.classes || []) {
    classNameMap.set(Number(c.id), c.name);
  }
  const sectionNameMap = new Map<number, string>();
  for (const s of params.sections || []) {
    sectionNameMap.set(Number(s.id), s.name);
  }

  const dedup = new Map<string, TeacherScopeOption>();

  const addScope = (raw: {
    classId: number;
    className?: string | null;
    sectionId?: number | null;
    sectionName?: string | null;
  }) => {
    const classId = Number(raw.classId);
    if (!Number.isFinite(classId) || classId <= 0) return;
    const sectionId =
      raw.sectionId === null || raw.sectionId === undefined || !Number.isFinite(Number(raw.sectionId))
        ? null
        : Number(raw.sectionId);
    const key = `${classId}:${sectionId ?? 'all'}`;
    if (dedup.has(key)) return;
    dedup.set(key, {
      classId,
      className: String(raw.className || classNameMap.get(classId) || `الصف ${classId}`),
      sectionId,
      sectionName:
        sectionId === null
          ? null
          : String(raw.sectionName || sectionNameMap.get(sectionId) || `شعبة ${sectionId}`),
    });
  };

  for (const a of params.assignments || []) {
    addScope({
      classId: a.classId,
      className: a.className,
      sectionId: a.sectionId ?? null,
      sectionName: a.sectionName ?? null,
    });
  }

  for (const w of params.weeklySchedules || []) {
    if (
      cleanUsername &&
      String(w.teacherUsername || '').trim().toLowerCase() !== cleanUsername
    ) {
      continue;
    }
    addScope({
      classId: w.classId,
      className: w.className,
      sectionId: w.sectionId ?? null,
      sectionName: w.sectionName ?? null,
    });
  }

  return Array.from(dedup.values()).sort((a, b) => {
    if (a.classId !== b.classId) return a.classId - b.classId;
    if (a.sectionId === null && b.sectionId !== null) return -1;
    if (a.sectionId !== null && b.sectionId === null) return 1;
    return (a.sectionName || '').localeCompare(b.sectionName || '', 'ar');
  });
}

export function isTargetCoveredByScopes(
  target: Pick<AudienceScopeTarget, 'classId' | 'sectionId'>,
  scopes: TeacherScopeOption[]
): boolean {
  const tClass = Number(target.classId);
  const tSec =
    target.sectionId === null || target.sectionId === undefined ? null : Number(target.sectionId);
  return scopes.some((s) => {
    if (Number(s.classId) !== tClass) return false;
    if (s.sectionId === null) return true;
    return tSec !== null && Number(s.sectionId) === tSec;
  });
}

export function buildAudienceTargetKeys(
  mode: AudienceTargetMode,
  targets: AudienceScopeTarget[]
): string[] {
  if (mode === 'all' || !targets || targets.length === 0) {
    return ['all'];
  }
  const keys = new Set<string>();
  for (const t of targets) {
    const classId = Number(t.classId);
    if (!Number.isFinite(classId) || classId <= 0) continue;
    if (t.sectionId !== null && t.sectionId !== undefined && Number.isFinite(Number(t.sectionId))) {
      keys.add(`section:${classId}:${Number(t.sectionId)}`);
    } else {
      keys.add(`class:${classId}`);
    }
  }
  return keys.size > 0 ? Array.from(keys) : ['all'];
}

export function formatAudienceSummaryArabic(
  mode: AudienceTargetMode,
  targets: AudienceScopeTarget[]
): string {
  if (mode === 'all' || !targets || targets.length === 0) {
    return 'الجميع';
  }
  const labels = targets.map((t) =>
    t.sectionName ? `${t.className} — شعبة ${t.sectionName}` : t.className
  );
  const unique = Array.from(new Set(labels));
  return unique.join('، ');
}

export function validateAndNormalizeHomeAudience(params: {
  role: AdminRole;
  allowedTeacherScopes?: TeacherScopeOption[];
  audienceMode: AudienceTargetMode;
  audienceTargets: AudienceScopeTarget[];
  targetAllTeacherScopes?: boolean;
}): {
  valid: boolean;
  error?: string;
  audienceMode: AudienceTargetMode;
  audienceTargets: AudienceScopeTarget[];
  audienceTargetKeys: string[];
  audienceSummary: string;
} {
  const scopes = params.allowedTeacherScopes || [];

  if (params.role === 'teacher') {
    if (params.audienceMode === 'all' && !params.targetAllTeacherScopes) {
      return {
        valid: false,
        error: 'يمكن للمدرّس النشر لصفوفه وشعبه المحددة فقط ولا يُسمح بالنشر لجميع طلبة المدرسة.',
        audienceMode: 'multi',
        audienceTargets: [],
        audienceTargetKeys: [],
        audienceSummary: '',
      };
    }

    if (scopes.length === 0) {
      return {
        valid: false,
        error: 'لا توجد صفوف أو شعب مسندة لحسابك حالياً، يرجى مراجعة إدارة المدرسة.',
        audienceMode: 'multi',
        audienceTargets: [],
        audienceTargetKeys: [],
        audienceSummary: '',
      };
    }

    const rawTargets: AudienceScopeTarget[] = params.targetAllTeacherScopes
      ? scopes.map((s) => ({
          classId: s.classId,
          className: s.className,
          sectionId: s.sectionId,
          sectionName: s.sectionName,
        }))
      : params.audienceTargets;

    if (!rawTargets || rawTargets.length === 0) {
      return {
        valid: false,
        error: 'يرجى تحديد صف أو شعبة واحدة على الأقل ضمن صفوفك المسندة.',
        audienceMode: 'multi',
        audienceTargets: [],
        audienceTargetKeys: [],
        audienceSummary: '',
      };
    }

    for (const target of rawTargets) {
      if (!isTargetCoveredByScopes(target, scopes)) {
        return {
          valid: false,
          error: 'أحد الصفوف أو الشعب المختارة غير مسند لحسابك التدريسي.',
          audienceMode: 'multi',
          audienceTargets: [],
          audienceTargetKeys: [],
          audienceSummary: '',
        };
      }
    }

    const deduped = deduplicateAudienceTargets(rawTargets);
    const normalizedMode: AudienceTargetMode =
      deduped.length > 1
        ? 'multi'
        : deduped[0]?.sectionId !== null && deduped[0]?.sectionId !== undefined
          ? 'section'
          : 'class';
    const audienceTargetKeys = buildAudienceTargetKeys(normalizedMode, deduped);
    const audienceSummary = params.targetAllTeacherScopes
      ? `جميع صفوف وشعب المدرّس (${formatAudienceSummaryArabic(normalizedMode, deduped)})`
      : formatAudienceSummaryArabic(normalizedMode, deduped);

    return {
      valid: true,
      audienceMode: normalizedMode,
      audienceTargets: deduped,
      audienceTargetKeys,
      audienceSummary,
    };
  }

  // Owner or Supervisor
  if (params.audienceMode === 'all') {
    return {
      valid: true,
      audienceMode: 'all',
      audienceTargets: [],
      audienceTargetKeys: ['all'],
      audienceSummary: 'الجميع',
    };
  }

  const deduped = deduplicateAudienceTargets(params.audienceTargets || []);
  if (deduped.length === 0) {
    return {
      valid: false,
      error: 'يرجى اختيار الصف أو الشعبة المستهدفة أو اختيار "جميع الطلاب".',
      audienceMode: params.audienceMode,
      audienceTargets: [],
      audienceTargetKeys: [],
      audienceSummary: '',
    };
  }

  const normalizedMode: AudienceTargetMode =
    deduped.length > 1
      ? 'multi'
      : deduped[0]?.sectionId !== null && deduped[0]?.sectionId !== undefined
        ? 'section'
        : 'class';

  return {
    valid: true,
    audienceMode: normalizedMode,
    audienceTargets: deduped,
    audienceTargetKeys: buildAudienceTargetKeys(normalizedMode, deduped),
    audienceSummary: formatAudienceSummaryArabic(normalizedMode, deduped),
  };
}

function deduplicateAudienceTargets(targets: AudienceScopeTarget[]): AudienceScopeTarget[] {
  const map = new Map<string, AudienceScopeTarget>();
  for (const t of targets) {
    const classId = Number(t.classId);
    if (!Number.isFinite(classId) || classId <= 0) continue;
    const sectionId =
      t.sectionId === null || t.sectionId === undefined || !Number.isFinite(Number(t.sectionId))
        ? null
        : Number(t.sectionId);
    const key = `${classId}:${sectionId ?? 'all'}`;
    if (!map.has(key)) {
      map.set(key, {
        classId,
        className: String(t.className || `الصف ${classId}`),
        sectionId,
        sectionName: sectionId === null ? null : String(t.sectionName || `شعبة ${sectionId}`),
      });
    }
  }
  return Array.from(map.values());
}

export function classifyAnnouncementAttachmentKind(
  mimeType: string,
  fileName: string
): AnnouncementAttachment['kind'] {
  const mime = String(mimeType || '').toLowerCase();
  const ext = String(fileName || '').toLowerCase().split('.').pop() || '';
  if (mime.startsWith('image/') || ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'].includes(ext)) {
    return 'image';
  }
  if (mime.startsWith('video/') || ['mp4', 'webm', 'mov', 'm4v'].includes(ext)) {
    return 'video';
  }
  return 'document';
}

export function validateHomePostInput(params: {
  category: unknown;
  customCategory?: string | null;
  customTitle?: string | null;
  body?: string | null;
  attachments?: AnnouncementAttachment[];
  voiceNote?: AnnouncementVoiceNote | null;
}): {
  valid: boolean;
  error?: string;
  category: HomePostCategory;
  customTitle: string;
  resolvedTitle: string;
  cleanBody: string;
} {
  const rawCategory = String(params.category || '').trim();
  const rawCustomCategory = String(params.customCategory || '').trim();
  const customTitle = String(params.customTitle || '').trim();
  const cleanBody = String(params.body || '').trim();
  const attachments = Array.isArray(params.attachments) ? params.attachments : [];
  const hasVoice = Boolean(params.voiceNote && params.voiceNote.url);

  if (rawCategory === OTHER_HOME_CATEGORY) {
    if (!rawCustomCategory) {
      return {
        valid: false,
        error: 'يرجى كتابة نوع المنشور المطلوب عند اختيار «أخرى».',
        category: OTHER_HOME_CATEGORY,
        customTitle,
        resolvedTitle: customTitle || OTHER_HOME_CATEGORY,
        cleanBody,
      };
    }
    if (rawCustomCategory.length > 60) {
      return {
        valid: false,
        error: 'نوع المنشور المخصص يتجاوز الحد المسموح (60 حرفاً).',
        category: rawCustomCategory.slice(0, 60),
        customTitle,
        resolvedTitle: customTitle || rawCustomCategory.slice(0, 60),
        cleanBody,
      };
    }
  }

  const category =
    rawCategory === OTHER_HOME_CATEGORY
      ? rawCustomCategory
      : normalizeHomePostCategory(rawCategory);

  if (customTitle.length > 200) {
    return {
      valid: false,
      error: 'العنوان المخصص يتجاوز الحد المسموح (200 حرف).',
      category,
      customTitle,
      resolvedTitle: customTitle.slice(0, 200),
      cleanBody,
    };
  }

  if (cleanBody.length > 5000) {
    return {
      valid: false,
      error: 'نص المنشور طويل جداً (الحد الأقصى 5000 حرف).',
      category,
      customTitle,
      resolvedTitle: customTitle || category,
      cleanBody,
    };
  }

  if (!cleanBody && attachments.length === 0 && !hasVoice) {
    return {
      valid: false,
      error: 'يرجى كتابة نص أو إرفاق صورة/ملف أو تسجيل بصمة صوتية قبل النشر.',
      category,
      customTitle,
      resolvedTitle: customTitle || category,
      cleanBody,
    };
  }

  const resolvedTitle = customTitle || category;

  return {
    valid: true,
    category,
    customTitle,
    resolvedTitle,
    cleanBody,
  };
}

export function matchesStudentAudience(
  post: Pick<Announcement, 'audienceMode' | 'audienceTargets' | 'audienceTargetKeys'>,
  student: { classId: number; sectionId: number }
): boolean {
  const mode = post.audienceMode || 'all';
  if (mode === 'all') return true;
  const keys = post.audienceTargetKeys || [];
  if (keys.includes('all')) return true;
  if (keys.includes(`class:${student.classId}`)) return true;
  if (keys.includes(`section:${student.classId}:${student.sectionId}`)) return true;

  const targets = post.audienceTargets || [];
  if (targets.length === 0 && keys.length === 0) return true;
  return targets.some((t) => {
    if (Number(t.classId) !== Number(student.classId)) return false;
    if (t.sectionId === null || t.sectionId === undefined) return true;
    return Number(t.sectionId) === Number(student.sectionId);
  });
}

export function matchesTeacherScopeAudience(
  post: Pick<
    Announcement,
    'audienceMode' | 'audienceTargets' | 'audienceTargetKeys' | 'authorUsername' | 'createdBy'
  >,
  teacherUsername: string,
  teacherScopes: TeacherScopeOption[]
): boolean {
  const cleanUser = String(teacherUsername || '').trim().toLowerCase();
  const postAuthor = String(post.authorUsername || post.createdBy || '').trim().toLowerCase();
  if (cleanUser && postAuthor && cleanUser === postAuthor) return true;

  const mode = post.audienceMode || 'all';
  if (mode === 'all') return true;

  const keys = post.audienceTargetKeys || [];
  if (keys.includes('all')) return true;

  for (const s of teacherScopes) {
    if (keys.includes(`class:${s.classId}`)) return true;
    if (s.sectionId === null) {
      if (keys.some((k) => k.startsWith(`section:${s.classId}:`))) return true;
    } else if (keys.includes(`section:${s.classId}:${s.sectionId}`)) {
      return true;
    }
  }

  const targets = post.audienceTargets || [];
  if (targets.length === 0 && keys.length === 0) return true;

  return targets.some((t) => {
    const tClass = Number(t.classId);
    const tSec =
      t.sectionId === null || t.sectionId === undefined ? null : Number(t.sectionId);
    return teacherScopes.some((s) => {
      if (Number(s.classId) !== tClass) return false;
      if (s.sectionId === null || tSec === null) return true;
      return Number(s.sectionId) === tSec;
    });
  });
}

export type HomeFeedViewer =
  | { kind: 'public' }
  | { kind: 'management' }
  | { kind: 'student'; classId: number; sectionId: number }
  | { kind: 'teacher'; username: string; scopes: TeacherScopeOption[] };

export function canViewerSeeHomePost(
  viewer: HomeFeedViewer,
  post: Pick<
    Announcement,
    'status' | 'audienceMode' | 'audienceTargets' | 'audienceTargetKeys' | 'authorUsername' | 'createdBy'
  >
): boolean {
  if (viewer.kind === 'management') {
    return true;
  }

  if (post.status !== 'published') {
    if (viewer.kind === 'teacher') {
      const postAuthor = String(post.authorUsername || post.createdBy || '').trim().toLowerCase();
      return postAuthor === viewer.username.trim().toLowerCase();
    }
    return false;
  }

  if (viewer.kind === 'public') {
    const mode = post.audienceMode || 'all';
    const keys = post.audienceTargetKeys || [];
    return mode === 'all' || keys.includes('all');
  }

  if (viewer.kind === 'student') {
    return matchesStudentAudience(post, viewer);
  }

  return matchesTeacherScopeAudience(post, viewer.username, viewer.scopes);
}

export function canManageHomePost(
  actor: { role: AdminRole | string; username: string },
  post: Pick<Announcement, 'authorUsername' | 'createdBy'>
): boolean {
  const r = String(actor.role || '').trim().toLowerCase();
  if (r === 'owner' || r === 'admin' || r === 'principal' || r === 'supervisor' || r === 'assistant' || r === 'vice_principal') {
    return true;
  }
  if (r === 'teacher') {
    const postAuthor = String(post.authorUsername || post.createdBy || '').trim().toLowerCase();
    return Boolean(postAuthor) && postAuthor === actor.username.trim().toLowerCase();
  }
  return false;
}

export function sortHomeAnnouncements(posts: Announcement[]): Announcement[] {
  return [...posts].sort((a, b) => {
    const dateA = String(a.createdAt || a.publishDate || '');
    const dateB = String(b.createdAt || b.publishDate || '');
    const cmp = dateB.localeCompare(dateA);
    if (cmp !== 0) return cmp;
    return Number(b.id || 0) - Number(a.id || 0);
  });
}

export const BROADCAST_CATEGORY_LABELS: Record<string, string> = {
  normal: 'عادي',
  announcement: 'إعلان',
  official_notice: 'تبليغ رسمي',
  important_alert: 'تنبيه هام',
  admin_notice: 'توجيه إداري',
  urgent: 'عاجل',
  exam: 'امتحان',
  activity: 'نشاط',
};


