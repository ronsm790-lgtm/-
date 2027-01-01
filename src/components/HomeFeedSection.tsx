import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Download,
  Edit3,
  FileText,
  Film,
  Image as ImageIcon,
  Layers,
  MessageSquare,
  Mic,
  Paperclip,
  Plus,
  Send,
  ShieldCheck,
  Trash2,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import {
  canManageHomePost,
  canViewerSeeHomePost,
  formatAudienceSummaryArabic,
  getAllowedTeacherScopes,
  getHomePostCategoryMeta,
  HOME_POST_CATEGORIES,
  isPresetHomePostCategory,
  normalizeHomePostCategory,
  OTHER_HOME_CATEGORY,
  resolveAuthorSignature,
  SCHOOL_SIGNATURE,
  type HomeFeedViewer,
} from '../lib/announcementRules.ts';
import {
  createHomeAnnouncement,
  deleteHomeAnnouncement,
  subscribeToHomeAnnouncements,
  updateHomeAnnouncement,
  uploadHomePostFile,
  uploadHomePostVoiceNote,
  verifyAnnouncementPublishAccess,
} from '../lib/announcementsService.ts';
import { auth } from '../lib/firebase.ts';
import { mergeSilentCollection } from '../lib/realtimeListenerManager.ts';
import {
  formatFirestorePermissionErrorArabic,
  type PublishReadinessResult,
} from '../lib/pwaAuthRules.ts';
import { formatFileSizeArabic } from '../lib/voiceUtils.ts';
import type {
  AdminRole,
  Announcement,
  AnnouncementAttachment,
  AnnouncementVoiceNote,
  AudienceScopeTarget,
  AudienceTargetMode,
  HomePostCategory,
  SchoolClass,
  SchoolSettings,
  Section,
  TeacherAssignment,
  WeeklyScheduleEntry,
} from '../types/school.ts';
import { VoiceNotePlayer } from './VoiceNotePlayer.tsx';
import { VoiceNoteRecorder, type RecordedVoicePayload } from './VoiceNoteRecorder.tsx';

export type HomeFeedActor =
  | {
      kind: 'management';
      role: 'owner' | 'supervisor';
      username: string;
      fullName: string;
    }
  | {
      kind: 'teacher';
      role: 'teacher';
      username: string;
      fullName: string;
      assignments?: TeacherAssignment[];
    }
  | {
      kind: 'student';
      role: 'student';
      nationalId: string;
      fullName: string;
      classId: number;
      className: string;
      sectionId: number;
      sectionName: string;
    };

export interface HomeCommunicationTabConfig {
  label?: string;
  badgeCount?: number;
  onOpen: () => void;
}

interface HomeFeedSectionProps {
  actor: HomeFeedActor;
  settings: SchoolSettings;
  classes?: SchoolClass[];
  sections?: Section[];
  weeklySchedules?: WeeklyScheduleEntry[];
  initialAnnouncements?: Announcement[];
  readOnly?: boolean;
  communicationTab?: HomeCommunicationTabConfig;
}

function formatArabicDateTime(isoOrDate: string): string {
  const raw = String(isoOrDate || '').trim();
  if (!raw) return '';
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return raw;
  return parsed.toLocaleString('ar-IQ', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function HomeFeedSection({
  actor,
  settings,
  classes = [],
  sections = [],
  weeklySchedules = [],
  initialAnnouncements = [],
  readOnly = false,
  communicationTab,
}: HomeFeedSectionProps) {
  const canPublish = !readOnly && (actor.kind === 'management' || actor.kind === 'teacher');
  const cacheScopeKey =
    actor.kind === 'student'
      ? `student:${actor.nationalId}`
      : `staff:${actor.role}:${actor.username}`;

  const [announcements, setAnnouncements] = useState<Announcement[]>(initialAnnouncements);
  const [selectedCategoryFilter, setSelectedCategoryFilter] = useState<'all' | HomePostCategory>('all');
  const [composerOpen, setComposerOpen] = useState(canPublish);

  useEffect(() => {
    if (readOnly) {
      setComposerOpen(false);
    }
  }, [readOnly]);

  // Composer state
  const [category, setCategory] = useState<HomePostCategory>('إعلان');
  const [customCategoryText, setCustomCategoryText] = useState('');
  const [customTitle, setCustomTitle] = useState('');
  const [bodyText, setBodyText] = useState('');
  const [attachments, setAttachments] = useState<AnnouncementAttachment[]>([]);
  const [voiceNote, setVoiceNote] = useState<AnnouncementVoiceNote | null>(null);
  const [showVoiceRecorder, setShowVoiceRecorder] = useState(false);

  // Audience targeting state
  const [adminAudienceChoice, setAdminAudienceChoice] = useState<'all' | 'custom'>('all');
  const [selectedTargets, setSelectedTargets] = useState<AudienceScopeTarget[]>([]);
  const [teacherAllMyScopes, setTeacherAllMyScopes] = useState<boolean>(true);

  const [uploadingFiles, setUploadingFiles] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [publishing, setPublishing] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [formSuccess, setFormSuccess] = useState<string | null>(null);
  const [publishReadiness, setPublishReadiness] = useState<PublishReadinessResult | null>(null);

  const actorUsername = actor.kind === 'student' ? '' : actor.username;

  useEffect(() => {
    if (!canPublish || !actorUsername) {
      setPublishReadiness(null);
      return;
    }
    let active = true;
    const checkAccess = () => {
      verifyAnnouncementPublishAccess({
        role: actor.role as AdminRole,
        username: actorUsername,
      })
        .then((res) => {
          if (active) setPublishReadiness(res);
        })
        .catch(() => {
          if (active) setPublishReadiness(null);
        });
    };
    checkAccess();
    const unsubAuth = auth.onAuthStateChanged(() => {
      checkAccess();
    });
    return () => {
      active = false;
      unsubAuth();
    };
  }, [canPublish, actor.role, actorUsername]);

  // Edit / Delete inline states (no window.alert/window.confirm)
  const [editingPostId, setEditingPostId] = useState<number | null>(null);
  const [editCategory, setEditCategory] = useState<HomePostCategory>('إعلان');
  const [editCustomCategory, setEditCustomCategory] = useState('');
  const [editCustomTitle, setEditCustomTitle] = useState('');
  const [editBody, setEditBody] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const [lightboxImage, setLightboxImage] = useState<{ url: string; title: string } | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const initialAnnouncementsRef = useRef(initialAnnouncements);
  initialAnnouncementsRef.current = initialAnnouncements;

  const actorKind = actor.kind;
  const studentNationalId = actor.kind === 'student' ? actor.nationalId : '';
  const studentClassId = actor.kind === 'student' ? actor.classId : 0;
  const studentSectionId = actor.kind === 'student' ? actor.sectionId : 0;

  const roleScope = useMemo(
    () =>
      actorKind === 'student'
        ? {
            kind: 'student' as const,
            nationalId: studentNationalId,
            classId: studentClassId,
            sectionId: studentSectionId,
          }
        : actorKind === 'teacher'
          ? { kind: 'teacher' as const }
          : { kind: 'management' as const },
    [actorKind, studentNationalId, studentClassId, studentSectionId]
  );

  useEffect(() => {
    const unsub = subscribeToHomeAnnouncements(
      cacheScopeKey,
      (list) => setAnnouncements((prev) => mergeSilentCollection({ prev, next: list })),
      initialAnnouncementsRef.current,
      roleScope
    );
    return () => unsub();
  }, [cacheScopeKey, roleScope]);

  useEffect(() => {
    if (!initialAnnouncements || initialAnnouncements.length === 0) return;
    setAnnouncements((prev) => {
      const byId = new Map<number, Announcement>();
      for (const item of prev) byId.set(item.id, item);
      let changed = false;
      for (const item of initialAnnouncements) {
        const existing = byId.get(item.id);
        if (
          !existing ||
          String(item.updatedAt || item.createdAt) > String(existing.updatedAt || existing.createdAt)
        ) {
          byId.set(item.id, item);
          changed = true;
        }
      }
      if (!changed) return prev;
      return Array.from(byId.values()).sort((a, b) => {
        const dateA = String(a.createdAt || a.publishDate || '');
        const dateB = String(b.createdAt || b.publishDate || '');
        const cmp = dateB.localeCompare(dateA);
        if (cmp !== 0) return cmp;
        return Number(b.id || 0) - Number(a.id || 0);
      });
    });
  }, [initialAnnouncements]);

  const allowedTeacherScopes = useMemo(() => {
    if (actor.kind !== 'teacher') return [];
    return getAllowedTeacherScopes({
      teacherUsername: actor.username,
      assignments: actor.assignments || [],
      weeklySchedules,
      classes,
      sections,
    });
  }, [actor, weeklySchedules, classes, sections]);

  const viewerSpec = useMemo<HomeFeedViewer>(() => {
    if (actor.kind === 'management') return { kind: 'management' };
    if (actor.kind === 'teacher') {
      return {
        kind: 'teacher',
        username: actor.username,
        scopes: allowedTeacherScopes,
      };
    }
    return {
      kind: 'student',
      classId: actor.classId,
      sectionId: actor.sectionId,
    };
  }, [actor, allowedTeacherScopes]);

  const filterCategoryOptions = useMemo(() => {
    const extras: string[] = [];
    for (const post of announcements) {
      if (!canViewerSeeHomePost(viewerSpec, post)) continue;
      const cat = normalizeHomePostCategory(post.category);
      if (
        !isPresetHomePostCategory(cat) &&
        cat !== OTHER_HOME_CATEGORY &&
        !extras.includes(cat)
      ) {
        extras.push(cat);
      }
    }
    return [...HOME_POST_CATEGORIES, ...extras];
  }, [announcements, viewerSpec]);

  const visibleAnnouncements = useMemo(() => {
    return announcements.filter((post) => {
      if (!canViewerSeeHomePost(viewerSpec, post)) return false;
      if (actor.kind !== 'student' && selectedCategoryFilter !== 'all') {
        const normalizedCat = normalizeHomePostCategory(post.category);
        if (normalizedCat !== selectedCategoryFilter) return false;
      }
      return true;
    });
  }, [announcements, viewerSpec, actor.kind, selectedCategoryFilter]);

  const adminScopeChoices = useMemo(() => {
    const options: AudienceScopeTarget[] = [];
    for (const c of classes) {
      const classSections = sections.filter((s) => Number(s.classId) === Number(c.id));
      options.push({
        classId: Number(c.id),
        className: c.name,
        sectionId: null,
        sectionName: null,
      });
      for (const s of classSections) {
        options.push({
          classId: Number(c.id),
          className: c.name,
          sectionId: Number(s.id),
          sectionName: s.name,
        });
      }
    }
    return options;
  }, [classes, sections]);

  const isTargetSelected = (target: Pick<AudienceScopeTarget, 'classId' | 'sectionId'>) =>
    selectedTargets.some(
      (t) =>
        Number(t.classId) === Number(target.classId) &&
        (t.sectionId ?? null) === (target.sectionId ?? null)
    );

  const toggleTarget = (target: AudienceScopeTarget) => {
    setSelectedTargets((prev) => {
      const exists = prev.some(
        (t) =>
          Number(t.classId) === Number(target.classId) &&
          (t.sectionId ?? null) === (target.sectionId ?? null)
      );
      if (exists) {
        return prev.filter(
          (t) =>
            !(
              Number(t.classId) === Number(target.classId) &&
              (t.sectionId ?? null) === (target.sectionId ?? null)
            )
        );
      }
      return [...prev, target];
    });
  };

  const handleSelectFiles = async (e: ChangeEvent<HTMLInputElement>) => {
    const fileList = Array.from(e.target.files || []);
    if (fileList.length === 0) return;
    setFormError(null);
    setUploadingFiles(true);
    setUploadProgress(15);

    const draftPostId = `draft_${Date.now()}`;
    try {
      const uploadedList: AnnouncementAttachment[] = [];
      for (let idx = 0; idx < fileList.length; idx += 1) {
        const file = fileList[idx];
        const att = await uploadHomePostFile({
          file,
          postId: draftPostId,
          onProgress: (pct) => {
            const overall = Math.round(((idx + pct / 100) / fileList.length) * 100);
            setUploadProgress(overall);
          },
        });
        uploadedList.push(att);
      }
      setAttachments((prev) => [...prev, ...uploadedList]);
    } catch (err: any) {
      setFormError(err?.message || 'تعذر رفع أحد الملفات المرفقة.');
    } finally {
      setUploadingFiles(false);
      setUploadProgress(0);
      if (e.target) e.target.value = '';
    }
  };

  const handleVoiceAttached = async (payload: RecordedVoicePayload) => {
    setFormError(null);
    const uploadedVoice = await uploadHomePostVoiceNote({
      blob: payload.blob,
      postId: `voice_${Date.now()}`,
      fileName: payload.fileName,
      mimeType: payload.mimeType,
      durationSec: payload.durationSec,
    });
    setVoiceNote(uploadedVoice);
    setShowVoiceRecorder(false);
  };

  const signaturePreview =
    actor.kind === 'student'
      ? SCHOOL_SIGNATURE
      : resolveAuthorSignature(actor.role, actor.fullName);

  const audiencePreviewLabel = useMemo(() => {
    if (actor.kind === 'management') {
      return adminAudienceChoice === 'all'
        ? 'الجميع'
        : selectedTargets.length > 0
          ? formatAudienceSummaryArabic('multi', selectedTargets)
          : 'يرجى تحديد الصفوف/الشعب';
    }
    if (actor.kind === 'teacher') {
      if (allowedTeacherScopes.length === 0) return 'لا توجد صفوف مسندة';
      if (teacherAllMyScopes) {
        return `كل صفوف وشعب الأستاذ (${formatAudienceSummaryArabic(
          'multi',
          allowedTeacherScopes.map((s) => ({
            classId: s.classId,
            className: s.className,
            sectionId: s.sectionId,
            sectionName: s.sectionName,
          }))
        )})`;
      }
      return selectedTargets.length > 0
        ? formatAudienceSummaryArabic('multi', selectedTargets)
        : 'يرجى اختيار صف أو شعبة من قائمة صفوفك';
    }
    return '';
  }, [actor.kind, adminAudienceChoice, selectedTargets, teacherAllMyScopes, allowedTeacherScopes]);

  const handlePublish = async (e: FormEvent) => {
    e.preventDefault();
    if (!canPublish) return;
    setFormError(null);
    setFormSuccess(null);

    const audienceMode: AudienceTargetMode =
      actor.kind === 'management'
        ? adminAudienceChoice === 'all'
          ? 'all'
          : 'multi'
        : 'multi';

    setPublishing(true);
    try {
      await createHomeAnnouncement({
        cacheScopeKey,
        actor: {
          role: actor.role as AdminRole,
          username: actor.username,
          fullName: actor.fullName,
        },
        allowedTeacherScopes: actor.kind === 'teacher' ? allowedTeacherScopes : undefined,
        category,
        customCategory: category === OTHER_HOME_CATEGORY ? customCategoryText : null,
        customTitle: customTitle.trim() || null,
        body: bodyText,
        attachments,
        voiceNote,
        audienceMode,
        audienceTargets: selectedTargets,
        targetAllTeacherScopes: actor.kind === 'teacher' && teacherAllMyScopes,
      });

      setCustomCategoryText('');
      setCustomTitle('');
      setBodyText('');
      setAttachments([]);
      setVoiceNote(null);
      setShowVoiceRecorder(false);
      if (actor.kind === 'management') {
        setAdminAudienceChoice('all');
        setSelectedTargets([]);
      } else {
        setTeacherAllMyScopes(true);
        setSelectedTargets([]);
      }
      setFormSuccess('تم نشر المنشور في الصفحة الرئيسية وإشعار الفئة المستهدفة بنجاح.');
      window.setTimeout(() => setFormSuccess(null), 5000);
    } catch (err: any) {
      setFormError(
        formatFirestorePermissionErrorArabic(err, {
          action: 'نشر المنشور',
          role: actor.role,
        })
      );
    } finally {
      setPublishing(false);
    }
  };

  const handleStartEdit = (post: Announcement) => {
    setEditingPostId(post.id);
    const normalized = normalizeHomePostCategory(post.category);
    if (isPresetHomePostCategory(normalized)) {
      setEditCategory(normalized);
      setEditCustomCategory('');
    } else {
      setEditCategory(OTHER_HOME_CATEGORY);
      setEditCustomCategory(normalized);
    }
    setEditCustomTitle(post.customTitle || (post.title !== post.category ? post.title : ''));
    setEditBody(post.body || '');
  };

  const handleSaveEdit = async (post: Announcement) => {
    if (!canPublish) return;
    setSavingEdit(true);
    setFormError(null);
    try {
      await updateHomeAnnouncement({
        cacheScopeKey,
        actor: { role: actor.role, username: actor.username },
        existing: post,
        category: editCategory,
        customCategory: editCategory === OTHER_HOME_CATEGORY ? editCustomCategory : null,
        customTitle: editCustomTitle.trim() || null,
        body: editBody,
      });
      setEditingPostId(null);
    } catch (err: any) {
      setFormError(
        formatFirestorePermissionErrorArabic(err, {
          action: 'حفظ التعديلات',
          role: actor.role,
        })
      );
    } finally {
      setSavingEdit(false);
    }
  };

  const handleConfirmDelete = async (post: Announcement) => {
    if (!canPublish) return;
    setDeletingId(post.id);
    setFormError(null);
    try {
      await deleteHomeAnnouncement({
        cacheScopeKey,
        actor: { role: actor.role, username: actor.username },
        post,
      });
      setConfirmDeleteId(null);
    } catch (err: any) {
      setFormError(
        formatFirestorePermissionErrorArabic(err, {
          action: 'حذف المنشور',
          role: actor.role,
        })
      );
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="space-y-4">
      {/* Main Unified Home Header */}
      <section className="ui-panel p-3 sm:p-4">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <img
              src={settings.emblemUrl || '/assets/aistudio/school_logo_original_f35f0f97.jpg'}
              alt={settings.schoolName || SCHOOL_SIGNATURE}
              className="w-9 h-9 rounded-lg object-cover border border-[#C59B27]/60 shrink-0"
            />
            <div className="min-w-0">
              <h1 className="font-display text-base sm:text-lg font-extrabold text-[#0B1F3A] dark:text-white truncate">
                الصفحة الرئيسية
              </h1>
              <p className="text-[11px] text-slate-600 dark:text-slate-300 font-semibold truncate">
                {actor.kind === 'student'
                  ? `${actor.fullName} · ${actor.className} — شعبة ${actor.sectionName}`
                  : `${settings.schoolName || SCHOOL_SIGNATURE} · المنشورات والتبليغات (${visibleAnnouncements.length})`}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {communicationTab && (
              <button
                type="button"
                data-testid="home-communication-tab"
                onClick={communicationTab.onOpen}
                className="group ui-btn-uniform min-w-[104px] bg-slate-50 hover:bg-[#0B1F3A] text-[#0B1F3A] hover:text-white border border-slate-200 hover:border-[#0B1F3A] cursor-pointer"
              >
                <MessageSquare className="w-3.5 h-3.5 text-[#1E4E8C] group-hover:text-[#C59B27] transition-colors shrink-0" />
                <span>{communicationTab.label || 'التواصل'}</span>
                {Boolean(communicationTab.badgeCount && communicationTab.badgeCount > 0) && (
                  <span className="min-w-[18px] h-[18px] px-1 rounded bg-rose-600 text-white text-[10px] font-extrabold inline-flex items-center justify-center tabular-nums">
                    {communicationTab.badgeCount}
                  </span>
                )}
              </button>
            )}
            {canPublish && (
              <button
                type="button"
                onClick={() => setComposerOpen((v) => !v)}
                className="ui-btn-uniform min-w-[126px] bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white border border-[#0B1F3A] cursor-pointer"
              >
                {composerOpen ? (
                  <>
                    <ChevronUp className="w-3.5 h-3.5 text-[#C59B27]" />
                    <span>إخفاء النشر</span>
                  </>
                ) : (
                  <>
                    <Plus className="w-3.5 h-3.5 text-[#C59B27]" />
                    <span>منشور جديد</span>
                  </>
                )}
              </button>
            )}
          </div>
        </div>

        {/* Category Filters (Staff only — removed from Student UI so all posts appear directly by type) */}
        {actor.kind !== 'student' && (
          <div className="mt-3 pt-2.5 border-t border-slate-100 dark:border-slate-800 flex items-center gap-1.5 overflow-x-auto pb-0.5">
            <button
              type="button"
              onClick={() => setSelectedCategoryFilter('all')}
              className={`h-[34px] min-w-[78px] px-3 rounded-lg text-[11px] font-bold whitespace-nowrap border inline-flex items-center justify-center transition-colors cursor-pointer shrink-0 ${
                selectedCategoryFilter === 'all'
                  ? 'bg-[#0B1F3A] text-white border-[#0B1F3A]'
                  : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700'
              }`}
            >
              الكل
            </button>
            {filterCategoryOptions.map((cat) => {
              const active = selectedCategoryFilter === cat;
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setSelectedCategoryFilter(cat)}
                  className={`h-[34px] min-w-[78px] px-3 rounded-lg text-[11px] font-bold whitespace-nowrap border inline-flex items-center justify-center transition-colors cursor-pointer shrink-0 ${
                    active
                      ? 'bg-[#0B1F3A] text-white border-[#C59B27]'
                      : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700'
                  }`}
                >
                  {cat}
                </button>
              );
            })}
          </div>
        )}
      </section>

      {/* Admin & Teacher Publisher Panel (Hidden from Students) */}
      {canPublish && composerOpen && (
        <section
          aria-label="لوحة النشر في الصفحة الرئيسية"
          className="ui-panel overflow-hidden"
        >
          <div className="h-[3px] bg-[#C59B27]" />
          <form onSubmit={handlePublish} className="p-3 sm:p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-2.5">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-lg bg-[#0B1F3A] text-[#C59B27] flex items-center justify-center shrink-0">
                  <Send className="w-3.5 h-3.5" />
                </div>
                <div>
                  <h2 className="font-display text-sm sm:text-base font-extrabold text-[#0B1F3A]">
                    نشر مشاركة أو تبليغ جديد
                  </h2>
                  <p className="text-[11px] text-slate-500 font-semibold">
                    التوقيع المعتمد تلقائياً:{' '}
                    <span className="text-[#0B1F3A] font-extrabold">{signaturePreview}</span>
                  </p>
                </div>
              </div>

              <span
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-bold ${
                  publishReadiness && !publishReadiness.ready
                    ? 'bg-amber-50 text-amber-900 border border-amber-200'
                    : 'bg-slate-100 text-[#0B1F3A]'
                }`}
              >
                {actor.kind === 'management' ? (
                  <ShieldCheck
                    className={`w-3.5 h-3.5 ${
                      publishReadiness && !publishReadiness.ready ? 'text-amber-700' : 'text-[#1E4E8C]'
                    }`}
                  />
                ) : (
                  <UserCheck
                    className={`w-3.5 h-3.5 ${
                      publishReadiness && !publishReadiness.ready ? 'text-amber-700' : 'text-[#1E4E8C]'
                    }`}
                  />
                )}
                <span>
                  {publishReadiness && !publishReadiness.ready
                    ? 'يلزم توثيق جلسة Google'
                    : actor.kind === 'management'
                      ? 'صلاحية الإدارة'
                      : 'صلاحية الأستاذ'}
                </span>
              </span>
            </div>

            {publishReadiness && !publishReadiness.ready && publishReadiness.message && (
              <div
                role="alert"
                className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs font-bold text-amber-900"
              >
                {publishReadiness.message}
              </div>
            )}

            {formError && (
              <div
                role="alert"
                className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-bold text-rose-800 flex items-center justify-between gap-2"
              >
                <span>{formError}</span>
                <button
                  type="button"
                  onClick={() => setFormError(null)}
                  className="p-1 rounded-lg hover:bg-rose-100 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {formSuccess && (
              <div
                role="status"
                className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-bold text-emerald-800 flex items-center gap-2"
              >
                <Check className="w-4 h-4 shrink-0" />
                <span>{formSuccess}</span>
              </div>
            )}

            {/* Category + Custom Category ("أخرى") + Optional Custom Title */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label
                  htmlFor="home-post-category"
                  className="block text-xs font-extrabold text-[#0B1F3A] mb-1.5"
                >
                  تصنيف المنشور
                </label>
                <select
                  id="home-post-category"
                  value={category}
                  onChange={(e) => {
                    const next = e.target.value as HomePostCategory;
                    setCategory(next);
                    if (next !== OTHER_HOME_CATEGORY) {
                      setCustomCategoryText('');
                    }
                  }}
                  className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-slate-300 bg-white text-sm font-bold text-[#0B1F3A] focus:outline-none focus:border-[#1E4E8C]"
                >
                  {HOME_POST_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                  <option value={OTHER_HOME_CATEGORY}>{OTHER_HOME_CATEGORY}</option>
                </select>
              </div>

              {category === OTHER_HOME_CATEGORY && (
                <div>
                  <label
                    htmlFor="home-post-custom-category"
                    className="block text-xs font-extrabold text-[#0B1F3A] mb-1.5"
                  >
                    نوع المنشور المخصص *
                  </label>
                  <input
                    id="home-post-custom-category"
                    type="text"
                    value={customCategoryText}
                    onChange={(e) => setCustomCategoryText(e.target.value)}
                    maxLength={60}
                    required
                    placeholder="اكتب التصنيف المطلوب (مثال: تعليمات)"
                    className="w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-[#1E4E8C] bg-white text-sm font-bold text-[#0B1F3A] placeholder:text-slate-400 focus:outline-none"
                  />
                </div>
              )}

              <div className={category === OTHER_HOME_CATEGORY ? 'sm:col-span-1' : 'sm:col-span-2'}>
                <label
                  htmlFor="home-post-custom-title"
                  className="block text-xs font-extrabold text-[#0B1F3A] mb-1.5"
                >
                  عنوان مخصص (اختياري)
                </label>
                <input
                  id="home-post-custom-title"
                  type="text"
                  value={customTitle}
                  onChange={(e) => setCustomTitle(e.target.value)}
                  maxLength={200}
                  placeholder={`مثلاً: جدول الامتحان الشهري أو اتركه فارغاً ليظهر (${
                    category === OTHER_HOME_CATEGORY
                      ? customCategoryText.trim() || 'النوع المخصص'
                      : category
                  })`}
                  className="w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-300 bg-white text-sm font-medium text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#1E4E8C]"
                />
              </div>
            </div>

            {/* Post Body */}
            <div>
              <label className="block text-xs font-extrabold text-[#0B1F3A] mb-1.5">
                نص المنشور (يمكن النشر بمرفق أو بصمة صوتية فقط بدون نص)
              </label>
              <textarea
                rows={3}
                value={bodyText}
                onChange={(e) => setBodyText(e.target.value)}
                maxLength={5000}
                placeholder="اكتب التبليغ أو المشاركة المدرسية هنا..."
                className="w-full p-3.5 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#1E4E8C] resize-y leading-relaxed"
              />
            </div>

            {/* Scoped Audience Selection */}
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-extrabold text-[#0B1F3A]">
                  <Users className="w-4 h-4 text-[#1E4E8C]" />
                  <span>تحديد الجمهور المستهدف</span>
                </span>
                <span className="text-[11px] font-bold text-[#1E4E8C]">
                  {audiencePreviewLabel}
                </span>
              </div>

              {actor.kind === 'management' ? (
                <div className="space-y-3">
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setAdminAudienceChoice('all');
                        setSelectedTargets([]);
                      }}
                      className={`min-h-[42px] px-4 py-2 rounded-xl text-xs font-extrabold border transition-colors cursor-pointer ${
                        adminAudienceChoice === 'all'
                          ? 'bg-[#0B1F3A] text-[#C59B27] border-[#0B1F3A]'
                          : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                      }`}
                    >
                      الجميع (كافة طلبة المدرسة)
                    </button>
                    <button
                      type="button"
                      onClick={() => setAdminAudienceChoice('custom')}
                      className={`min-h-[42px] px-4 py-2 rounded-xl text-xs font-extrabold border transition-colors cursor-pointer ${
                        adminAudienceChoice === 'custom'
                          ? 'bg-[#0B1F3A] text-[#C59B27] border-[#0B1F3A]'
                          : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                      }`}
                    >
                      صفوف أو شعب محددة
                    </button>
                  </div>

                  {adminAudienceChoice === 'custom' && (
                    <div className="flex flex-wrap gap-2 pt-1 max-h-44 overflow-y-auto">
                      {adminScopeChoices.map((opt) => {
                        const active = isTargetSelected(opt);
                        const label = opt.sectionName
                          ? `${opt.className} — شعبة ${opt.sectionName}`
                          : `كل شعب ${opt.className}`;
                        return (
                          <button
                            key={`${opt.classId}:${opt.sectionId ?? 'all'}`}
                            type="button"
                            onClick={() => toggleTarget(opt)}
                            className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors cursor-pointer ${
                              active
                                ? 'bg-[#1E4E8C] text-white border-[#1E4E8C]'
                                : 'bg-white text-slate-700 border-slate-300 hover:border-[#1E4E8C]'
                            }`}
                          >
                            {label}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              ) : allowedTeacherScopes.length === 0 ? (
                <p className="text-xs font-bold text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                  لا توجد صفوف أو شعب مسندة لحسابك حالياً في الجدول أو التكليفات. تواصل مع إدارة المدرسة لإسناد صفوفك.
                </p>
              ) : (
                <div className="space-y-3">
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setTeacherAllMyScopes(true);
                        setSelectedTargets([]);
                      }}
                      className={`min-h-[42px] px-4 py-2 rounded-xl text-xs font-extrabold border transition-colors cursor-pointer ${
                        teacherAllMyScopes
                          ? 'bg-[#0B1F3A] text-[#C59B27] border-[#0B1F3A]'
                          : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                      }`}
                    >
                      كل صفوفي وشعبي المسندة
                    </button>
                    <button
                      type="button"
                      onClick={() => setTeacherAllMyScopes(false)}
                      className={`min-h-[42px] px-4 py-2 rounded-xl text-xs font-extrabold border transition-colors cursor-pointer ${
                        !teacherAllMyScopes
                          ? 'bg-[#0B1F3A] text-[#C59B27] border-[#0B1F3A]'
                          : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                      }`}
                    >
                      تحديد من صفوفي فقط
                    </button>
                  </div>

                  {!teacherAllMyScopes && (
                    <div className="flex flex-wrap gap-2 pt-1">
                      {allowedTeacherScopes.map((scope) => {
                        const target: AudienceScopeTarget = {
                          classId: scope.classId,
                          className: scope.className,
                          sectionId: scope.sectionId,
                          sectionName: scope.sectionName,
                        };
                        const active = isTargetSelected(target);
                        const label = scope.sectionName
                          ? `${scope.className} — شعبة ${scope.sectionName}`
                          : `كل شعب ${scope.className}`;
                        return (
                          <button
                            key={`${scope.classId}:${scope.sectionId ?? 'all'}`}
                            type="button"
                            onClick={() => toggleTarget(target)}
                            className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors cursor-pointer ${
                              active
                                ? 'bg-[#1E4E8C] text-white border-[#1E4E8C]'
                                : 'bg-white text-slate-700 border-slate-300 hover:border-[#1E4E8C]'
                            }`}
                          >
                            {label}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Staged Attachments Preview */}
            {attachments.length > 0 && (
              <div className="space-y-2">
                <p className="text-xs font-extrabold text-[#0B1F3A]">
                  المرفقات المضافة ({attachments.length})
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {attachments.map((att, idx) => (
                    <div
                      key={att.id || `${att.fileName}_${idx}`}
                      className="flex items-center justify-between gap-2.5 p-2.5 rounded-xl border border-slate-200 bg-slate-50"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        {att.kind === 'image' ? (
                          <img
                            src={att.url}
                            alt={att.fileName}
                            className="w-10 h-10 rounded-lg object-cover border border-slate-200 shrink-0"
                          />
                        ) : att.kind === 'video' ? (
                          <div className="w-10 h-10 rounded-lg bg-[#0B1F3A]/10 text-[#0B1F3A] flex items-center justify-center shrink-0">
                            <Film className="w-5 h-5" />
                          </div>
                        ) : (
                          <div className="w-10 h-10 rounded-lg bg-amber-50 text-amber-800 flex items-center justify-center shrink-0">
                            <FileText className="w-5 h-5" />
                          </div>
                        )}
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-[#0B1F3A] truncate">{att.fileName}</p>
                          <p className="text-[11px] text-slate-500 tabular-nums">
                            {formatFileSizeArabic(att.sizeBytes)}
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          setAttachments((prev) => prev.filter((_, i) => i !== idx))
                        }
                        aria-label={`إزالة ${att.fileName}`}
                        className="w-9 h-9 rounded-lg text-rose-600 hover:bg-rose-50 flex items-center justify-center shrink-0 cursor-pointer"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Staged Voice Note Preview */}
            {voiceNote && (
              <div className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-xl border border-[#C59B27]/50 bg-amber-50/40">
                <div className="flex-1 min-w-[220px]">
                  <p className="text-[11px] font-extrabold text-[#0B1F3A] mb-1">
                    البصمة الصوتية الجاهزة للنشر
                  </p>
                  <VoiceNotePlayer url={voiceNote.url} durationSec={voiceNote.durationSec} compact />
                </div>
                <button
                  type="button"
                  onClick={() => setVoiceNote(null)}
                  className="min-h-[40px] px-3 py-1.5 rounded-lg bg-white border border-slate-300 text-rose-700 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>حذف الصوت</span>
                </button>
              </div>
            )}

            {/* Inline Voice Recorder */}
            {showVoiceRecorder && !voiceNote && (
              <VoiceNoteRecorder
                autoStart
                confirmLabel="اعتماد البصمة الصوتية"
                onSendVoice={handleVoiceAttached}
                onCancelRecording={() => setShowVoiceRecorder(false)}
              />
            )}

            {/* Upload Progress */}
            {uploadingFiles && (
              <div className="space-y-1">
                <div className="flex justify-between text-[11px] font-bold text-[#1E4E8C] tabular-nums">
                  <span>جاري رفع المرفقات...</span>
                  <span>{uploadProgress}%</span>
                </div>
                <div className="w-full h-1.5 bg-slate-200 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-[#1E4E8C] transition-all"
                    style={{ width: `${uploadProgress}%` }}
                  />
                </div>
              </div>
            )}

            {/* Action Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
              <div className="flex flex-wrap items-center gap-2">
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  accept="image/*,video/*,.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt"
                  onChange={handleSelectFiles}
                  className="hidden"
                />
                <button
                  type="button"
                  disabled={uploadingFiles || publishing}
                  onClick={() => fileInputRef.current?.click()}
                  className="min-h-[44px] px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-[#0B1F3A] border border-slate-200 text-xs font-extrabold inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
                >
                  <Paperclip className="w-4 h-4 text-[#1E4E8C]" />
                  <span>إرفاق صور / ملفات / فيديو</span>
                </button>

                {!voiceNote && !showVoiceRecorder && (
                  <button
                    type="button"
                    disabled={publishing}
                    onClick={() => setShowVoiceRecorder(true)}
                    className="min-h-[44px] px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-amber-50 text-[#0B1F3A] border border-slate-200 hover:border-[#C59B27] text-xs font-extrabold inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
                  >
                    <Mic className="w-4 h-4 text-[#1E4E8C]" />
                    <span>تسجيل بصمة صوتية</span>
                  </button>
                )}
              </div>

              <button
                type="submit"
                disabled={
                  publishing ||
                  uploadingFiles ||
                  (actor.kind === 'teacher' && allowedTeacherScopes.length === 0)
                }
                className="min-h-[44px] px-6 py-2.5 rounded-xl bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white text-xs sm:text-sm font-extrabold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-50 shadow-xs"
              >
                <Send className="w-4 h-4 text-[#C59B27]" />
                <span>{publishing ? 'جاري النشر...' : 'نشر في الصفحة الرئيسية'}</span>
              </button>
            </div>
          </form>
        </section>
      )}

      {/* Feed Stream */}
      {visibleAnnouncements.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center space-y-2">
          <Layers className="w-10 h-10 text-slate-300 mx-auto" />
          <p className="font-display text-base font-extrabold text-[#0B1F3A]">
            لا توجد منشورات في الصفحة الرئيسية حالياً
          </p>
          <p className="text-xs text-slate-500">
            {actor.kind === 'student'
              ? 'ستظهر هنا كافة التبليغات والنشرات الموجهة لجميع الطلبة أو لصفك وشعبتك فور نشرها.'
              : 'استخدم لوحة النشر أعلاه لنشر أول تبليغ أو مشاركة موجهة للطلبة.'}
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {visibleAnnouncements.map((post) => {
            const cat = normalizeHomePostCategory(post.category);
            const catMeta = getHomePostCategoryMeta(cat);
            const displayTitle = post.customTitle?.trim() || post.title || cat;
            const authorSig =
              post.authorSignature ||
              resolveAuthorSignature((post.authorRole || 'owner') as AdminRole, post.authorFullName);
            const canEditOrDelete =
              canPublish &&
              canManageHomePost(
                { role: actor.role as AdminRole, username: actor.username },
                post
              );
            const isEditing = editingPostId === post.id;

            return (
              <article
                key={post.id}
                className="bg-white border border-slate-200 rounded-2xl shadow-xs overflow-hidden"
              >
                <div className={`h-1 ${catMeta.accentDotClass}`} />
                <div className="p-4 sm:p-5 space-y-3.5">
                  {/* Card Top Meta */}
                  <div className="flex flex-wrap items-start justify-between gap-2.5">
                    <div className="space-y-1.5 min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`inline-flex items-center px-2.5 py-0.5 rounded-md text-[11px] font-extrabold border ${catMeta.badgeClass}`}
                        >
                          {catMeta.label}
                        </span>
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md bg-slate-100 text-slate-700 text-[11px] font-bold">
                          <Users className="w-3 h-3 text-[#1E4E8C]" />
                          <span>{post.audienceSummary || 'الجميع'}</span>
                        </span>
                      </div>

                      <h3 className="font-display text-base sm:text-lg font-extrabold text-[#0B1F3A] leading-snug">
                        {displayTitle}
                      </h3>
                    </div>

                    {canEditOrDelete && !isEditing && (
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleStartEdit(post)}
                          aria-label="تعديل المنشور"
                          className="min-h-[38px] min-w-[38px] px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                          <span className="hidden sm:inline">تعديل</span>
                        </button>
                        {confirmDeleteId === post.id ? (
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              disabled={deletingId === post.id}
                              onClick={() => void handleConfirmDelete(post)}
                              className="min-h-[38px] px-2.5 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                            >
                              {deletingId === post.id ? '...' : 'تأكيد الحذف'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="min-h-[38px] px-2 py-1.5 rounded-lg bg-slate-100 text-slate-700 text-xs font-bold cursor-pointer"
                            >
                              إلغاء
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(post.id)}
                            aria-label="حذف المنشور"
                            className="min-h-[38px] min-w-[38px] px-2.5 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span className="hidden sm:inline">حذف</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Inline Edit Form */}
                  {isEditing ? (
                    <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-3">
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                        <select
                          aria-label="تصنيف المنشور عند التعديل"
                          value={editCategory}
                          onChange={(e) => {
                            const next = e.target.value as HomePostCategory;
                            setEditCategory(next);
                            if (next !== OTHER_HOME_CATEGORY) {
                              setEditCustomCategory('');
                            }
                          }}
                          className="min-h-[40px] px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-bold"
                        >
                          {HOME_POST_CATEGORIES.map((c) => (
                            <option key={c} value={c}>
                              {c}
                            </option>
                          ))}
                          <option value={OTHER_HOME_CATEGORY}>{OTHER_HOME_CATEGORY}</option>
                        </select>
                        {editCategory === OTHER_HOME_CATEGORY && (
                          <input
                            type="text"
                            aria-label="نوع المنشور المخصص"
                            value={editCustomCategory}
                            onChange={(e) => setEditCustomCategory(e.target.value)}
                            maxLength={60}
                            placeholder="اكتب نوع المنشور..."
                            className="min-h-[40px] px-3 py-1.5 rounded-lg border border-[#1E4E8C] bg-white text-xs font-bold"
                          />
                        )}
                        <input
                          type="text"
                          value={editCustomTitle}
                          onChange={(e) => setEditCustomTitle(e.target.value)}
                          placeholder="عنوان مخصص (اختياري)"
                          className={`${
                            editCategory === OTHER_HOME_CATEGORY ? 'sm:col-span-1' : 'sm:col-span-2'
                          } min-h-[40px] px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-bold`}
                        />
                      </div>
                      <textarea
                        rows={3}
                        value={editBody}
                        onChange={(e) => setEditBody(e.target.value)}
                        className="w-full p-3 rounded-lg border border-slate-300 bg-white text-xs sm:text-sm"
                      />
                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setEditingPostId(null)}
                          className="min-h-[38px] px-3 py-1.5 rounded-lg bg-white border border-slate-300 text-xs font-bold text-slate-700 cursor-pointer"
                        >
                          إلغاء
                        </button>
                        <button
                          type="button"
                          disabled={savingEdit}
                          onClick={() => void handleSaveEdit(post)}
                          className="min-h-[38px] px-4 py-1.5 rounded-lg bg-[#0B1F3A] text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                        >
                          {savingEdit ? 'جاري الحفظ...' : 'حفظ التعديلات'}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <>
                      {post.body && (
                        <p className="text-sm text-slate-800 whitespace-pre-wrap leading-relaxed">
                          {post.body}
                        </p>
                      )}

                      {post.voiceNote?.url && (
                        <div className="pt-1">
                          <VoiceNotePlayer
                            url={post.voiceNote.url}
                            durationSec={post.voiceNote.durationSec}
                          />
                        </div>
                      )}

                      {Array.isArray(post.attachments) && post.attachments.length > 0 && (
                        <div className="space-y-2.5 pt-1">
                          {/* Images */}
                          {post.attachments.some((a) => a.kind === 'image') && (
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                              {post.attachments
                                .filter((a) => a.kind === 'image')
                                .map((img, i) => (
                                  <button
                                    key={img.id || `${img.url}_${i}`}
                                    type="button"
                                    onClick={() =>
                                      setLightboxImage({ url: img.url, title: img.fileName })
                                    }
                                    className="group relative rounded-xl overflow-hidden border border-slate-200 bg-slate-100 text-right cursor-pointer"
                                  >
                                    <img
                                      src={img.url}
                                      alt={img.fileName}
                                      className="w-full max-h-72 object-cover"
                                      loading="lazy"
                                    />
                                    <span className="absolute bottom-2 left-2 px-2 py-1 rounded-md bg-[#0B1F3A]/80 text-white text-[10px] font-bold inline-flex items-center gap-1">
                                      <ImageIcon className="w-3 h-3 text-[#C59B27]" />
                                      <span>معاينة</span>
                                    </span>
                                  </button>
                                ))}
                            </div>
                          )}

                          {/* Videos */}
                          {post.attachments
                            .filter((a) => a.kind === 'video')
                            .map((vid, i) => (
                              <div
                                key={vid.id || `${vid.url}_${i}`}
                                className="rounded-xl overflow-hidden border border-slate-200 bg-black"
                              >
                                <video
                                  src={vid.url}
                                  controls
                                  playsInline
                                  preload="metadata"
                                  className="w-full max-h-80"
                                />
                              </div>
                            ))}

                          {/* Documents */}
                          {post.attachments.some((a) => a.kind === 'document') && (
                            <div className="flex flex-wrap gap-2">
                              {post.attachments
                                .filter((a) => a.kind === 'document')
                                .map((docItem, i) => (
                                  <a
                                    key={docItem.id || `${docItem.url}_${i}`}
                                    href={docItem.url}
                                    download={docItem.fileName}
                                    className="min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-[#0B1F3A] text-xs font-bold inline-flex items-center gap-2 transition-colors"
                                  >
                                    <FileText className="w-4 h-4 text-[#1E4E8C] shrink-0" />
                                    <span className="max-w-[200px] truncate">{docItem.fileName}</span>
                                    <span className="text-[11px] text-slate-500 tabular-nums">
                                      ({formatFileSizeArabic(docItem.sizeBytes)})
                                    </span>
                                    <Download className="w-3.5 h-3.5 text-[#C59B27] shrink-0" />
                                  </a>
                                ))}
                            </div>
                          )}
                        </div>
                      )}
                    </>
                  )}

                  {/* Signature & Timestamp Footer */}
                  <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-extrabold text-[#0B1F3A] inline-flex items-center gap-1.5">
                      <span className="w-1.5 h-1.5 rounded-full bg-[#C59B27]" />
                      <span>{authorSig}</span>
                    </span>
                    <span className="text-[11px] text-slate-500 font-semibold tabular-nums">
                      {formatArabicDateTime(post.createdAt || post.publishDate)}
                    </span>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Lightbox Image Preview Modal */}
      {lightboxImage && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed top-0 inset-x-0 bottom-0 pb-[env(safe-area-inset-bottom,0px))] z-50 bg-slate-950/85 flex items-center justify-center p-4"
          onClick={() => setLightboxImage(null)}
        >
          <div
            className="max-w-3xl w-full bg-white rounded-2xl overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200">
              <span className="text-xs font-extrabold text-[#0B1F3A] truncate">
                {lightboxImage.title}
              </span>
              <button
                type="button"
                onClick={() => setLightboxImage(null)}
                className="min-h-[38px] min-w-[38px] rounded-lg bg-slate-100 hover:bg-slate-200 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="bg-slate-900 flex items-center justify-center max-h-[75vh] overflow-auto">
              <img
                src={lightboxImage.url}
                alt={lightboxImage.title}
                className="max-w-full max-h-[75vh] object-contain"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
