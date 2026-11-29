import { type FormEvent, useEffect, useState } from 'react';
import { CalendarClock, CheckCircle2, Save } from 'lucide-react';
import { apiFetch } from '../../../lib/api.ts';
import {
  DESTINATION_LABELS,
  type BackupDestinationId,
  type BackupPolicy,
} from './types.ts';

interface AutoBackupSettingsSectionProps {
  policy: BackupPolicy;
  onPolicySaved: (next: BackupPolicy) => void;
  onNotify: (msg: string) => void;
  onError: (err: string) => void;
}

const ALL_DESTINATIONS: BackupDestinationId[] = [
  'local_disk',
  'google_drive',
  's3_storage',
  'firestore',
];

export function AutoBackupSettingsSection({
  policy,
  onPolicySaved,
  onNotify,
  onError,
}: AutoBackupSettingsSectionProps) {
  const [draft, setDraft] = useState<BackupPolicy>(policy);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setDraft(policy);
  }, [policy]);

  const toggleDestination = (dest: BackupDestinationId) => {
    if (dest === 'local_disk') return; // always retained as baseline
    setDraft((prev) => {
      const exists = prev.destinations.includes(dest);
      const next = exists
        ? prev.destinations.filter((d) => d !== dest)
        : [...prev.destinations, dest];
      return { ...prev, destinations: next };
    });
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    onError('');
    try {
      const res = await apiFetch<{ policy: BackupPolicy }>('/api/admin/backups/policy', {
        method: 'PUT',
        body: JSON.stringify(draft),
      });
      onPolicySaved(res.policy);
      onNotify('تم حفظ إعدادات النسخ التلقائي وتطبيق الجدولة على الخادم بنجاح.');
    } catch (err: any) {
      onError(err?.message || 'تعذر حفظ إعدادات النسخ التلقائي.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <CalendarClock className="w-5 h-5 text-[#1E4E8C]" />
          <div>
            <h3 className="font-display text-base font-extrabold text-[#0B1F3A]">
              10. إعدادات النسخ الاحتياطي التلقائي ونقاط الأمان
            </h3>
            <p className="text-xs text-slate-600">
              تحكم كامل بمواعيد النسخ التلقائي، التوزيع عبر الوجهات المستقلة، عدد النسخ المحتفظ بها، ونقاط الأمان عند تعديل البيانات.
            </p>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
        <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200">
          <span className="text-slate-500 block">آخر نسخة احتياطية ناجحة</span>
          <strong dir="ltr" className="font-mono text-emerald-700 text-right block">
            {policy.lastSuccessfulBackupAt
              ? policy.lastSuccessfulBackupAt.slice(0, 19).replace('T', ' ')
              : 'لم تُسجل بعد'}
          </strong>
        </div>
        <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200">
          <span className="text-slate-500 block">النسخة المجدولة القادمة</span>
          <strong dir="ltr" className="font-mono text-[#0B1F3A] text-right block">
            {policy.enabled && policy.nextScheduledBackupAt
              ? policy.nextScheduledBackupAt.slice(0, 19).replace('T', ' ')
              : 'متوقفة حالياً'}
          </strong>
        </div>
      </div>

      <form onSubmit={handleSubmit} className="space-y-5 text-xs">
        {/* Enable & Schedule */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 p-4 rounded-xl bg-slate-50 border border-slate-200">
          <label className="flex items-center gap-2.5 font-bold text-[#0B1F3A] cursor-pointer">
            <input
              type="checkbox"
              checked={draft.enabled}
              onChange={(e) => setDraft({ ...draft, enabled: e.target.checked })}
            />
            <span>تفعيل النسخ الاحتياطي التلقائي المجدول</span>
          </label>

          <div>
            <label className="block font-bold text-[#0B1F3A] mb-1">
              الفاصل الزمني (بالدقائق — من 15 إلى 10080)
            </label>
            <input
              type="number"
              min={15}
              max={10080}
              value={draft.intervalMinutes}
              onChange={(e) =>
                setDraft({ ...draft, intervalMinutes: Number(e.target.value || 360) })
              }
              className="min-h-[40px] w-full px-3 py-1.5 rounded-lg border border-slate-300 bg-white tabular-nums"
            />
            <span className="text-[11px] text-slate-500 mt-0.5 block">
              360 = كل 6 ساعات · 1440 = يومياً
            </span>
          </div>

          <div>
            <label className="block font-bold text-[#0B1F3A] mb-1">
              عدد النسخ التلقائية المحتفظ بها (Retention)
            </label>
            <input
              type="number"
              min={3}
              max={200}
              value={draft.retentionCount}
              onChange={(e) =>
                setDraft({ ...draft, retentionCount: Number(e.target.value || 20) })
              }
              className="min-h-[40px] w-full px-3 py-1.5 rounded-lg border border-slate-300 bg-white tabular-nums"
            />
          </div>
        </div>

        {/* Destinations & Priority */}
        <div className="p-4 rounded-xl border border-slate-200 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="font-extrabold text-[#0B1F3A]">
                وجهات الحفظ السحابي والمحلي المستقلة
              </h4>
              <p className="text-[11px] text-slate-600">
                تعمل كل وجهة بشكل مستقل تماماً: إذا تعثرت إحدى الوجهات يُسجل الخطأ وتستمر بقية الوجهات دون توقف.
              </p>
            </div>
            <label className="flex items-center gap-2 font-bold text-[#0B1F3A] cursor-pointer">
              <input
                type="checkbox"
                checked={draft.autoCloudSync}
                onChange={(e) => setDraft({ ...draft, autoCloudSync: e.target.checked })}
              />
              <span>مزامنة الوجهات السحابية تلقائياً</span>
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {ALL_DESTINATIONS.map((dest) => {
              const checked = draft.destinations.includes(dest);
              const locked = dest === 'local_disk';
              return (
                <label
                  key={dest}
                  className={`flex items-center justify-between gap-2 p-3 rounded-lg border cursor-pointer ${
                    checked
                      ? 'bg-blue-50/70 border-blue-300 text-[#0B1F3A]'
                      : 'bg-white border-slate-200 text-slate-600'
                  }`}
                >
                  <div className="flex items-center gap-2 font-bold">
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={locked}
                      onChange={() => toggleDestination(dest)}
                    />
                    <span>{DESTINATION_LABELS[dest]}</span>
                  </div>
                  {locked && (
                    <span className="text-[10px] font-bold text-emerald-700">أساسية دائماً</span>
                  )}
                </label>
              );
            })}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2">
            <div>
              <label className="block font-bold text-[#0B1F3A] mb-1">الوجهة السحابية الأساسية</label>
              <select
                value={draft.primaryCloudDestination}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    primaryCloudDestination: e.target.value as BackupPolicy['primaryCloudDestination'],
                  })
                }
                className="min-h-[40px] w-full px-3 py-1.5 rounded-lg border border-slate-300 bg-white"
              >
                <option value="google_drive">Google Drive (حساب المدير)</option>
                <option value="s3_storage">التخزين السحابي المستقل (GCS/R2/S3)</option>
                <option value="firestore">Firebase Firestore</option>
              </select>
            </div>

            <div>
              <label className="block font-bold text-[#0B1F3A] mb-1">الوجهة السحابية الاحتياطية</label>
              <select
                value={draft.secondaryCloudDestination}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    secondaryCloudDestination: e.target.value as BackupPolicy['secondaryCloudDestination'],
                  })
                }
                className="min-h-[40px] w-full px-3 py-1.5 rounded-lg border border-slate-300 bg-white"
              >
                <option value="s3_storage">التخزين السحابي المستقل (GCS/R2/S3)</option>
                <option value="firestore">Firebase Firestore</option>
                <option value="none">بدون وجهة ثانوية</option>
              </select>
            </div>

            <div>
              <label className="block font-bold text-[#0B1F3A] mb-1">اسم المجلد في Google Drive</label>
              <input
                type="text"
                value={draft.driveFolderName}
                onChange={(e) => setDraft({ ...draft, driveFolderName: e.target.value })}
                className="min-h-[40px] w-full px-3 py-1.5 rounded-lg border border-slate-300 bg-white"
              />
            </div>
          </div>
        </div>

        {/* Mutation Checkpoints & Alerts */}
        <div className="p-4 rounded-xl border border-slate-200 space-y-3 bg-slate-50/50">
          <h4 className="font-extrabold text-[#0B1F3A]">نقاط الأمان الذكية عند تعديل البيانات</h4>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <label className="flex items-center gap-2 font-bold text-[#0B1F3A] cursor-pointer">
              <input
                type="checkbox"
                checked={draft.createCheckpointsBeforeCriticalOps}
                onChange={(e) =>
                  setDraft({ ...draft, createCheckpointsBeforeCriticalOps: e.target.checked })
                }
              />
              <span>إنشاء نقطة أمان تلقائية قبل الاستعادة أو الترحيل السحابي</span>
            </label>

            <label className="flex items-center gap-2 font-bold text-[#0B1F3A] cursor-pointer">
              <input
                type="checkbox"
                checked={draft.alertOnFailure}
                onChange={(e) => setDraft({ ...draft, alertOnFailure: e.target.checked })}
              />
              <span>إرسال تنبيه إداري فوري عند فشل أي وجهة</span>
            </label>

            <label className="flex items-center gap-2 font-bold text-[#0B1F3A] cursor-pointer">
              <input
                type="checkbox"
                checked={draft.checkpointOnMutations}
                onChange={(e) => setDraft({ ...draft, checkpointOnMutations: e.target.checked })}
              />
              <span>إنشاء نسخة أمان ذكية بعد تراكم التعديلات المهمة</span>
            </label>

            <div>
              <label className="block font-bold text-[#0B1F3A] mb-1">
                عتبة التعديلات لإنشاء نقطة الأمان (عدد العمليات)
              </label>
              <input
                type="number"
                min={3}
                max={100}
                value={draft.checkpointMutationThreshold}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    checkpointMutationThreshold: Number(e.target.value || 12),
                  })
                }
                className="min-h-[38px] w-full px-3 py-1.5 rounded-lg border border-slate-300 bg-white tabular-nums"
              />
            </div>
          </div>
        </div>

        <div className="flex items-center justify-end gap-3">
          <button
            type="submit"
            disabled={saving}
            className="min-h-[42px] inline-flex items-center gap-2 px-5 py-2 bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white font-bold rounded-lg cursor-pointer disabled:opacity-50"
          >
            {saving ? <CheckCircle2 className="w-4 h-4 animate-pulse" /> : <Save className="w-4 h-4 text-[#C59B27]" />}
            <span>{saving ? 'جاري الحفظ...' : 'حفظ إعدادات النسخ التلقائي'}</span>
          </button>
        </div>
      </form>
    </section>
  );
}
