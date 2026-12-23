import { useMemo, useState } from 'react';
import {
  ClipboardList,
  Clock,
  FileEdit,
  PlusCircle,
  RefreshCw,
  Search,
  Trash2,
  UserCheck,
  X,
  PenLine,
} from 'lucide-react';
import {
  AUDIT_CATEGORY_META,
  filterStrictOperationsLogs,
  formatAuditActionTitleArabic,
  formatAuditDateParts,
  formatAuditEntityArabic,
  formatAuditRoleArabic,
  resolveStrictOperationCategory,
  type StrictOperationType,
} from '../../lib/auditRules.ts';
import type { AdminUser, AuditLog } from '../../types/school.ts';

interface OperationsLogTabProps {
  admin: AdminUser;
  auditLogs: AuditLog[];
  onRefresh: () => void | Promise<void>;
}

const ROLE_FILTER_OPTIONS: Array<{ value: 'all' | 'owner' | 'supervisor' | 'teacher'; label: string }> = [
  { value: 'all', label: 'كل الأدوار (المدير، المعاونون، الأساتذة)' },
  { value: 'owner', label: 'المدير' },
  { value: 'supervisor', label: 'المعاونون' },
  { value: 'teacher', label: 'الأساتذة / المدرسون' },
];

const TYPE_FILTER_OPTIONS: Array<{ value: 'all' | StrictOperationType; label: string }> = [
  { value: 'all', label: 'كل العمليات (إضافة، إدخال، تعديل، حذف)' },
  { value: 'add', label: 'إضافة' },
  { value: 'entry', label: 'إدخال' },
  { value: 'edit', label: 'تعديل' },
  { value: 'delete', label: 'حذف' },
];

export function OperationsLogTab({ auditLogs, onRefresh }: OperationsLogTabProps) {
  const [query, setQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState<'all' | 'owner' | 'supervisor' | 'teacher'>('all');
  const [typeFilter, setTypeFilter] = useState<'all' | StrictOperationType>('all');
  const [dateFilter, setDateFilter] = useState('');
  const [refreshing, setRefreshing] = useState(false);

  const strictAllLogs = useMemo(() => filterStrictOperationsLogs(auditLogs), [auditLogs]);

  const counts = useMemo(() => {
    const result = { total: strictAllLogs.length, add: 0, entry: 0, edit: 0, delete: 0 };
    for (const log of strictAllLogs) {
      const cat = resolveStrictOperationCategory(log);
      if (cat === 'add') result.add += 1;
      else if (cat === 'entry') result.entry += 1;
      else if (cat === 'edit') result.edit += 1;
      else if (cat === 'delete') result.delete += 1;
    }
    return result;
  }, [strictAllLogs]);

  const filteredLogs = useMemo(
    () =>
      filterStrictOperationsLogs(auditLogs, {
        query,
        role: roleFilter,
        category: typeFilter,
        dateKey: dateFilter,
      }),
    [auditLogs, dateFilter, query, roleFilter, typeFilter]
  );

  const hasFilters = Boolean(query.trim() || roleFilter !== 'all' || typeFilter !== 'all' || dateFilter);

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await onRefresh();
    } finally {
      setRefreshing(false);
    }
  };

  const resetFilters = () => {
    setQuery('');
    setRoleFilter('all');
    setTypeFilter('all');
    setDateFilter('');
  };

  return (
    <div dir="rtl" className="space-y-3">
      <div className="ui-panel space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="space-y-0.5">
            <h2 className="font-display text-sm sm:text-base font-extrabold text-[#0B1F3A] dark:text-white flex items-center gap-2">
              <ClipboardList className="w-4 h-4 text-[#1E4E8C] dark:text-[#E3B946]" />
              <span>سجل العمليات</span>
            </h2>
            <p className="text-[11px] sm:text-xs text-slate-600 dark:text-slate-400">
              يُوثّق هذا السجل عمليات الإضافة والإدخال والتعديل والحذف المنفذة من قِبل المدير أو المعاونين أو الأساتذة بالتوقيت الدقيق والنوع والتفاصيل.
            </p>
          </div>
          <button
            type="button"
            onClick={handleRefresh}
            disabled={refreshing}
            className="ui-btn-uniform bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white disabled:opacity-60"
          >
            <RefreshCw className={`text-[#E3B946] ${refreshing ? 'animate-spin' : ''}`} />
            <span>تحديث السجل</span>
          </button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
          <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-[#0B1F3A] text-white p-2.5 text-center">
            <div className="text-[11px] font-bold text-[#E3B946]">إجمالي العمليات</div>
            <div className="mt-0.5 font-display text-lg font-extrabold tabular-nums">
              {counts.total}
            </div>
          </div>
          <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 p-2.5 text-center">
            <div className="text-[11px] font-bold text-slate-600 dark:text-slate-300 flex items-center justify-center gap-1">
              <PlusCircle className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
              <span>إضافة</span>
            </div>
            <div className="mt-0.5 font-display text-lg font-extrabold text-[#0B1F3A] dark:text-white tabular-nums">
              {counts.add}
            </div>
          </div>
          <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 p-2.5 text-center">
            <div className="text-[11px] font-bold text-slate-600 dark:text-slate-300 flex items-center justify-center gap-1">
              <PenLine className="w-3.5 h-3.5 text-[#1E4E8C] dark:text-[#E3B946]" />
              <span>إدخال</span>
            </div>
            <div className="mt-0.5 font-display text-lg font-extrabold text-[#0B1F3A] dark:text-white tabular-nums">
              {counts.entry}
            </div>
          </div>
          <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 p-2.5 text-center">
            <div className="text-[11px] font-bold text-slate-600 dark:text-slate-300 flex items-center justify-center gap-1">
              <FileEdit className="w-3.5 h-3.5 text-[#C59B27]" />
              <span>تعديل</span>
            </div>
            <div className="mt-0.5 font-display text-lg font-extrabold text-[#0B1F3A] dark:text-white tabular-nums">
              {counts.edit}
            </div>
          </div>
          <div className="col-span-2 sm:col-span-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 p-2.5 text-center">
            <div className="text-[11px] font-bold text-slate-600 dark:text-slate-300 flex items-center justify-center gap-1">
              <Trash2 className="w-3.5 h-3.5 text-rose-700 dark:text-rose-400" />
              <span>حذف</span>
            </div>
            <div className="mt-0.5 font-display text-lg font-extrabold text-[#0B1F3A] dark:text-white tabular-nums">
              {counts.delete}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="بحث بالاسم أو القسم أو التفاصيل..."
              className="w-full h-[38px] pr-8 pl-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[13px] text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#1E4E8C]/20 focus:border-[#1E4E8C]"
            />
          </div>

          <select
            value={roleFilter}
            onChange={(e) => setRoleFilter(e.target.value as 'all' | 'owner' | 'supervisor' | 'teacher')}
            className="w-full"
          >
            {ROLE_FILTER_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>

          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value as 'all' | StrictOperationType)}
            className="w-full"
          >
            {TYPE_FILTER_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>

          <div className="flex items-center gap-1.5">
            <input
              type="date"
              value={dateFilter}
              onChange={(e) => setDateFilter(e.target.value)}
              className="flex-1 h-[38px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[13px] text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#1E4E8C]/20 focus:border-[#1E4E8C]"
              aria-label="تصفية حسب التاريخ"
            />
            {hasFilters && (
              <button
                type="button"
                onClick={resetFilters}
                title="مسح التصفية"
                className="h-[38px] w-[38px] inline-flex items-center justify-center rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 cursor-pointer shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-400">
          <span>
            النتائج المعروضة:{' '}
            <strong className="text-[#0B1F3A] dark:text-white tabular-nums">{filteredLogs.length}</strong>{' '}
            من <strong className="text-[#0B1F3A] dark:text-white tabular-nums">{strictAllLogs.length}</strong> عملية
          </span>
        </div>

        {filteredLogs.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 py-10 px-4 text-center space-y-2">
            <ClipboardList className="w-8 h-8 text-slate-400 mx-auto" />
            <p className="text-sm font-bold text-slate-700 dark:text-slate-200">
              لا توجد عمليات إضافة أو إدخال أو تعديل أو حذف مطابقة حالياً
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              ستظهر هنا أي عملية ينفذها المدير أو المعاونون أو الأساتذة فور تسجيلها مع الوقت الدقيق والتفاصيل.
            </p>
          </div>
        ) : (
          <>
            {/* Desktop & Tablet Table */}
            <div className="hidden md:block overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700">
              <table className="w-full border-collapse text-xs sm:text-sm">
                <thead>
                  <tr className="bg-slate-100 dark:bg-slate-800 text-[#0B1F3A] dark:text-slate-100 border-b border-slate-200 dark:border-slate-700">
                    <th className="py-3 px-3 font-extrabold text-center whitespace-nowrap">النوع</th>
                    <th className="py-3 px-3 font-extrabold text-center whitespace-nowrap">المنفذ والدور</th>
                    <th className="py-3 px-3 font-extrabold text-center whitespace-nowrap">الهدف / القسم</th>
                    <th className="py-3 px-3 font-extrabold text-center">تفاصيل العملية</th>
                    <th className="py-3 px-3 font-extrabold text-center whitespace-nowrap">اليوم والتاريخ والوقت الدقيق</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800 bg-white dark:bg-slate-900">
                  {filteredLogs.map((log, idx) => {
                    const category = resolveStrictOperationCategory(log) ?? 'edit';
                    const meta = AUDIT_CATEGORY_META[category];
                    const dateParts = formatAuditDateParts(log.createdAt);
                    const actionTitle = formatAuditActionTitleArabic(log.action);
                    const entityLabel = formatAuditEntityArabic(log.entityType);
                    const roleLabel = formatAuditRoleArabic(log.actorRole);

                    return (
                      <tr
                        key={`${log.id ?? 'log'}-${log.createdAt}-${idx}`}
                        className="hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors"
                      >
                        <td className="py-3 px-3 text-center align-middle whitespace-nowrap">
                          <span
                            className={`inline-flex items-center justify-center px-2.5 py-1 rounded-lg border text-xs font-extrabold ${meta.badgeClass}`}
                          >
                            {meta.label}
                          </span>
                        </td>
                        <td className="py-3 px-3 text-center align-middle">
                          <div className="font-bold text-[#0B1F3A] dark:text-white leading-snug">
                            {log.actorName || log.actorUsername || '—'}
                          </div>
                          <div className="mt-0.5 inline-flex items-center gap-1 text-[11px] font-bold text-slate-600 dark:text-slate-400">
                            <UserCheck className="w-3 h-3 text-[#1E4E8C] dark:text-[#E3B946]" />
                            <span>{roleLabel}</span>
                          </div>
                        </td>
                        <td className="py-3 px-3 text-center align-middle">
                          <div className="font-bold text-slate-800 dark:text-slate-100 leading-snug">
                            {entityLabel}
                          </div>
                          {log.targetLabel && (
                            <div className="mt-0.5 text-[11px] text-slate-600 dark:text-slate-400 leading-snug">
                              {log.targetLabel}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-3 text-center align-middle">
                          <div className="font-bold text-[#0B1F3A] dark:text-slate-100 leading-snug">
                            {actionTitle}
                          </div>
                          {log.summary && (
                            <div className="mt-0.5 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                              {log.summary}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-3 text-center align-middle whitespace-nowrap">
                          <div className="font-bold text-slate-800 dark:text-slate-100 text-xs">
                            {dateParts.dayName} —{' '}
                            <span dir="ltr" className="tabular-nums">
                              {dateParts.dateText}
                            </span>
                          </div>
                          <div
                            dir="ltr"
                            className="mt-0.5 inline-flex items-center gap-1 text-xs font-extrabold text-[#1E4E8C] dark:text-[#E3B946] tabular-nums"
                          >
                            <Clock className="w-3 h-3" />
                            <span>{dateParts.timeText}</span>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Cards */}
            <div className="md:hidden space-y-2.5">
              {filteredLogs.map((log, idx) => {
                const category = resolveStrictOperationCategory(log) ?? 'edit';
                const meta = AUDIT_CATEGORY_META[category];
                const dateParts = formatAuditDateParts(log.createdAt);
                const actionTitle = formatAuditActionTitleArabic(log.action);
                const entityLabel = formatAuditEntityArabic(log.entityType);
                const roleLabel = formatAuditRoleArabic(log.actorRole);

                return (
                  <article
                    key={`m-${log.id ?? 'log'}-${log.createdAt}-${idx}`}
                    className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/60 p-3 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`inline-flex items-center px-2.5 py-0.5 rounded-lg border text-xs font-extrabold ${meta.badgeClass}`}
                      >
                        {meta.label}
                      </span>
                      <span
                        dir="ltr"
                        className="inline-flex items-center gap-1 text-[11px] font-extrabold text-[#1E4E8C] dark:text-[#E3B946] tabular-nums"
                      >
                        <Clock className="w-3 h-3" />
                        <span>{dateParts.timeText}</span>
                      </span>
                    </div>

                    <div className="text-xs font-bold text-[#0B1F3A] dark:text-white leading-snug">
                      {actionTitle}
                      <span className="font-semibold text-slate-500 dark:text-slate-400">
                        {' '}
                        · {entityLabel}
                        {log.targetLabel ? ` (${log.targetLabel})` : ''}
                      </span>
                    </div>

                    {log.summary && (
                      <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed m-0">
                        {log.summary}
                      </p>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-slate-200 dark:border-slate-700 text-[11px] text-slate-600 dark:text-slate-400">
                      <span className="inline-flex items-center gap-1 font-bold text-slate-800 dark:text-slate-200">
                        <UserCheck className="w-3.5 h-3.5 text-[#1E4E8C] dark:text-[#E3B946]" />
                        <span>
                          {log.actorName || log.actorUsername || '—'} ({roleLabel})
                        </span>
                      </span>
                      <span className="font-semibold tabular-nums">
                        {dateParts.dayName} — <span dir="ltr">{dateParts.dateText}</span>
                      </span>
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
