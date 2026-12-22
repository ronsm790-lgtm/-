import { useMemo, useState } from 'react';
import {
  ClipboardList,
  FilterX,
  RefreshCw,
  Search,
  ShieldAlert,
  UserCheck,
  Clock3,
  CalendarDays,
  Target,
} from 'lucide-react';
import {
  AUDIT_CATEGORY_META,
  classifyAuditOperation,
  filterAuditLogs,
  formatAuditActionTitleArabic,
  formatAuditDateParts,
  formatAuditEntityArabic,
  formatAuditRoleArabic,
  type AuditOperationCategory,
} from '../../lib/auditRules.ts';
import type { AdminUser, AuditLog } from '../../types/school.ts';
import { SkeletonTableRows } from '../ui/Skeleton.tsx';

interface OperationsLogTabProps {
  admin: AdminUser;
  auditLogs: AuditLog[];
  loading?: boolean;
  errorMessage?: string | null;
  onRefresh: () => void;
}

const CATEGORY_OPTIONS: Array<{ id: AuditOperationCategory | 'all'; label: string }> = [
  { id: 'all', label: 'كل العمليات' },
  { id: 'add', label: 'إضافة' },
  { id: 'edit', label: 'تعديل' },
  { id: 'entry', label: 'إدخال' },
  { id: 'delete', label: 'حذف' },
  { id: 'publish', label: 'نشر' },
  { id: 'export', label: 'تصدير' },
];

const ROLE_OPTIONS = [
  { id: 'all', label: 'كل الأدوار' },
  { id: 'owner', label: 'المدير' },
  { id: 'supervisor', label: 'المعاون' },
  { id: 'teacher', label: 'المدرس' },
];

export function OperationsLogTab({
  auditLogs,
  loading = false,
  errorMessage = null,
  onRefresh,
}: OperationsLogTabProps) {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<AuditOperationCategory | 'all'>('all');
  const [role, setRole] = useState('all');
  const [dateKey, setDateKey] = useState('');

  const enrichedLogs = useMemo(
    () =>
      auditLogs.map((log) => ({
        ...log,
        resolvedCategory: log.operationType || classifyAuditOperation(log.action, log.summary),
        dateParts: formatAuditDateParts(log.createdAt),
      })),
    [auditLogs]
  );

  const filtered = useMemo(
    () => filterAuditLogs(enrichedLogs, { query, category, role, dateKey }),
    [enrichedLogs, query, category, role, dateKey]
  );

  const summaryCounts = useMemo(() => {
    const counts = { total: enrichedLogs.length, add: 0, edit: 0, entry: 0, delete: 0, publish: 0, export: 0 };
    for (const item of enrichedLogs) {
      if (item.resolvedCategory in counts) {
        counts[item.resolvedCategory as keyof typeof counts] += 1;
      }
    }
    return counts;
  }, [enrichedLogs]);

  const hasActiveFilters = Boolean(query.trim() || category !== 'all' || role !== 'all' || dateKey);

  const resetFilters = () => {
    setQuery('');
    setCategory('all');
    setRole('all');
    setDateKey('');
  };

  return (
    <div className="panel-enter space-y-4" data-testid="operations-log-panel">
      {/* Compact Header & KPI Strip */}
      <div className="ui-card p-3.5 sm:p-4 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-9 h-9 rounded-[11px] bg-[#0B1F3A] text-[#E3B946] flex items-center justify-center shrink-0">
              <ClipboardList className="w-[18px] h-[18px]" />
            </span>
            <div className="min-w-0">
              <h2 className="font-display text-sm sm:text-base font-extrabold text-[#0B1F3A] dark:text-white truncate">
                سجل التعديلات والعمليات
              </h2>
              <p className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400">
                توثيق تلقائي لكل عملية إضافة، تعديل، إدخال، حذف، نشر أو تصدير مع اليوم والتاريخ والوقت الدقيق.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onRefresh}
            disabled={loading}
            className="ui-press min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[12px] bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 border border-slate-200/80 dark:border-slate-700 text-[#0B1F3A] dark:text-slate-100 text-xs font-bold cursor-pointer disabled:opacity-60 whitespace-nowrap"
          >
            <RefreshCw className={`w-[16px] h-[16px] ${loading ? 'animate-spin' : ''}`} />
            <span>تحديث السجل</span>
          </button>
        </div>

        {/* Balanced Counters Row */}
        <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
          {[
            { label: 'الإجمالي', value: summaryCounts.total, cls: 'text-[#0B1F3A] dark:text-white bg-slate-50 dark:bg-slate-800/70' },
            { label: 'إضافة', value: summaryCounts.add, cls: 'text-emerald-800 dark:text-emerald-300 bg-emerald-50/70 dark:bg-emerald-950/30' },
            { label: 'تعديل', value: summaryCounts.edit, cls: 'text-sky-900 dark:text-sky-300 bg-sky-50/70 dark:bg-sky-950/30' },
            { label: 'إدخال', value: summaryCounts.entry, cls: 'text-indigo-800 dark:text-indigo-300 bg-indigo-50/70 dark:bg-indigo-950/30' },
            { label: 'حذف', value: summaryCounts.delete, cls: 'text-rose-800 dark:text-rose-300 bg-rose-50/70 dark:bg-rose-950/30' },
            { label: 'نشر / تصدير', value: summaryCounts.publish + summaryCounts.export, cls: 'text-amber-900 dark:text-amber-300 bg-amber-50/70 dark:bg-amber-950/30' },
          ].map((stat) => (
            <div
              key={stat.label}
              className={`rounded-[12px] border border-slate-200/60 dark:border-slate-800 px-2.5 py-2 text-center ${stat.cls}`}
            >
              <div className="text-[10.5px] font-bold opacity-80 truncate">{stat.label}</div>
              <div className="font-display text-base sm:text-lg font-extrabold tabular-nums leading-tight mt-0.5">
                {stat.value}
              </div>
            </div>
          ))}
        </div>

        {/* Unified Search & Filters Toolbar */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
          <div className="relative lg:col-span-5">
            <Search className="w-[18px] h-[18px] text-slate-400 pointer-events-none absolute right-3 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="بحث باسم المنفذ، العملية، الطالب أو التفاصيل..."
              aria-label="بحث في سجل التعديلات والعمليات"
              className="ui-input w-full pr-10 pl-3 text-xs sm:text-sm font-medium text-[#0B1F3A] dark:text-white dark:bg-slate-800/80 dark:border-slate-700"
            />
          </div>

          <div className="lg:col-span-3">
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value as AuditOperationCategory | 'all')}
              aria-label="تصفية حسب نوع العملية"
              className="ui-input w-full px-3 text-xs sm:text-sm font-semibold text-[#0B1F3A] dark:text-white dark:bg-slate-800/80 dark:border-slate-700"
            >
              {CATEGORY_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="lg:col-span-2">
            <select
              value={role}
              onChange={(e) => setRole(e.target.value)}
              aria-label="تصفية حسب الدور"
              className="ui-input w-full px-3 text-xs sm:text-sm font-semibold text-[#0B1F3A] dark:text-white dark:bg-slate-800/80 dark:border-slate-700"
            >
              {ROLE_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-1.5 lg:col-span-2">
            <input
              type="date"
              value={dateKey}
              onChange={(e) => setDateKey(e.target.value)}
              aria-label="تصفية حسب التاريخ"
              className="ui-input flex-1 min-w-0 px-2 text-xs font-semibold tabular-nums text-[#0B1F3A] dark:text-white dark:bg-slate-800/80 dark:border-slate-700"
            />
            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetFilters}
                title="مسح التصفية"
                aria-label="مسح التصفية"
                className="ui-press min-h-[42px] w-[42px] shrink-0 rounded-[12px] border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 text-slate-600 dark:text-slate-300 flex items-center justify-center cursor-pointer"
              >
                <FilterX className="w-[18px] h-[18px]" />
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Friendly Permission / Error State */}
      {errorMessage && (
        <div
          role="alert"
          className="rounded-[14px] border border-amber-200 dark:border-amber-800/80 bg-amber-50/90 dark:bg-amber-950/40 p-3.5 flex items-start gap-2.5 text-xs sm:text-sm text-amber-950 dark:text-amber-200"
        >
          <ShieldAlert className="w-[18px] h-[18px] text-amber-700 dark:text-amber-400 shrink-0 mt-0.5" />
          <span>{errorMessage}</span>
        </div>
      )}

      {/* Results Container */}
      <div className="ui-card overflow-hidden">
        {loading ? (
          <SkeletonTableRows rows={6} cols={5} />
        ) : filtered.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <ClipboardList className="w-8 h-8 text-slate-300 dark:text-slate-600 mx-auto" />
            <p className="font-display text-sm font-bold text-[#0B1F3A] dark:text-white">
              {hasActiveFilters ? 'لا توجد عمليات مطابقة للتصفية الحالية' : 'لا توجد عمليات مسجلة بعد'}
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {hasActiveFilters
                ? 'جرّب تغيير كلمة البحث أو مسح الفلاتر لعرض جميع السجلات.'
                : 'سيتم تسجيل كل عملية إضافة أو تعديل أو حذف أو إدخال درجات هنا تلقائياً.'}
            </p>
          </div>
        ) : (
          <>
            {/* Desktop & Tablet Full-Width Table (Zero Horizontal Scroll) */}
            <div className="hidden md:block">
              <table className="fit-table text-xs sm:text-[13px]" data-testid="operations-log-table">
                <thead>
                  <tr className="bg-slate-50 dark:bg-slate-800/70 border-b border-slate-200/80 dark:border-slate-700 text-[11.5px] font-extrabold text-slate-600 dark:text-slate-300">
                    <th className="py-2.5 px-2 w-[11%]">النوع</th>
                    <th className="py-2.5 px-2 w-[18%]">المنفذ والدور</th>
                    <th className="py-2.5 px-2 w-[18%]">الهدف المتأثر</th>
                    <th className="py-2.5 px-2 w-[33%]">التفاصيل والعملية</th>
                    <th className="py-2.5 px-2 w-[20%]">اليوم والتاريخ والوقت</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                  {filtered.map((log) => {
                    const cat = AUDIT_CATEGORY_META[log.resolvedCategory];
                    const dateParts = log.dateParts;
                    return (
                      <tr
                        key={log.id}
                        className="hover:bg-slate-50/75 dark:hover:bg-slate-800/40 transition-colors"
                      >
                        <td className="py-2.5 px-2">
                          <span
                            className={`inline-flex items-center justify-center px-2 py-0.5 rounded-[8px] border text-[11px] font-extrabold whitespace-nowrap ${cat.badgeClass}`}
                          >
                            {cat.label}
                          </span>
                        </td>
                        <td className="py-2.5 px-2">
                          <div className="font-bold text-[#0B1F3A] dark:text-white leading-snug">
                            {log.actorName || log.actorUsername}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 font-semibold mt-0.5">
                            {formatAuditRoleArabic(log.actorRole)}
                            {log.actorName && log.actorName !== log.actorUsername && (
                              <span dir="ltr" className="font-mono text-[10px] mr-1 opacity-75">
                                ({log.actorUsername})
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-2.5 px-2">
                          <div className="font-bold text-[#1E4E8C] dark:text-[#E3B946] leading-snug">
                            {formatAuditEntityArabic(log.entityType)}
                          </div>
                          {(log.targetLabel || log.entityId) && (
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                              {log.targetLabel || `#${log.entityId}`}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-2 text-right">
                          <div className="font-bold text-[#0B1F3A] dark:text-slate-100 leading-snug">
                            {formatAuditActionTitleArabic(log.action)}
                          </div>
                          {log.summary && (
                            <div className="text-[11.5px] text-slate-600 dark:text-slate-300 leading-relaxed mt-0.5">
                              {log.summary}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-2 tabular-nums">
                          <div className="font-bold text-[#0B1F3A] dark:text-white">
                            {dateParts.dayName}
                          </div>
                          <div dir="ltr" className="font-mono text-[11px] text-slate-600 dark:text-slate-300">
                            {dateParts.dateText}
                          </div>
                          <div className="text-[11px] font-semibold text-[#1E4E8C] dark:text-[#E3B946]">
                            {dateParts.timeText}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Compact Cards */}
            <div className="md:hidden divide-y divide-slate-100 dark:divide-slate-800/80" data-testid="operations-log-cards">
              {filtered.map((log) => {
                const cat = AUDIT_CATEGORY_META[log.resolvedCategory];
                const dateParts = log.dateParts;
                return (
                  <article key={log.id} className="p-3.5 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-display text-[13px] font-extrabold text-[#0B1F3A] dark:text-white leading-snug">
                          {formatAuditActionTitleArabic(log.action)}
                        </div>
                        {log.summary && (
                          <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed mt-0.5">
                            {log.summary}
                          </p>
                        )}
                      </div>
                      <span
                        className={`shrink-0 px-2 py-0.5 rounded-[8px] border text-[10.5px] font-extrabold ${cat.badgeClass}`}
                      >
                        {cat.label}
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-1.5 text-[11px] text-slate-600 dark:text-slate-300 bg-slate-50/80 dark:bg-slate-800/50 rounded-[10px] p-2">
                      <div className="flex items-center gap-1 min-w-0">
                        <UserCheck className="w-3.5 h-3.5 text-[#1E4E8C] dark:text-[#E3B946] shrink-0" />
                        <span className="truncate font-bold">
                          {log.actorName || log.actorUsername} ({formatAuditRoleArabic(log.actorRole)})
                        </span>
                      </div>
                      <div className="flex items-center gap-1 min-w-0">
                        <Target className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        <span className="truncate font-semibold">
                          {log.targetLabel || formatAuditEntityArabic(log.entityType)}
                        </span>
                      </div>
                      <div className="flex items-center gap-1 min-w-0 tabular-nums">
                        <CalendarDays className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        <span className="truncate">
                          {dateParts.dayName} · {dateParts.dateText}
                        </span>
                      </div>
                      <div className="flex items-center gap-1 min-w-0 tabular-nums">
                        <Clock3 className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        <span className="truncate font-semibold text-[#1E4E8C] dark:text-[#E3B946]">
                          {dateParts.timeText}
                        </span>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
