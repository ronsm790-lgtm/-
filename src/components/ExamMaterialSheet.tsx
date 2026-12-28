import type { RefObject } from 'react';
import { buildExamMaterialSheetRows } from '../lib/scheduleRules.ts';
import type { ExamScheduleEntry, SchoolSettings } from '../types/school.ts';
import { OfficialSheetHeader, PrincipalSignature } from './ReportCard.tsx';

interface ExamMaterialSheetProps {
  sheetRef?: RefObject<HTMLDivElement | null>;
  settings: SchoolSettings;
  examTitle: string;
  className: string;
  sectionName?: string | null;
  entries: ExamScheduleEntry[];
  highlightEntryIds?: Set<string>;
}

export function ExamMaterialSheet({
  sheetRef,
  settings,
  examTitle,
  className,
  sectionName,
  entries,
  highlightEntryIds,
}: ExamMaterialSheetProps) {
  const rows = buildExamMaterialSheetRows(entries);
  const scopeText = sectionName ? `${className} — شعبة ${sectionName}` : `${className} — كل الشعب`;

  return (
    <div
      ref={sheetRef}
      dir="rtl"
      className="print-a4-root print-sheet a4-sheet mx-auto border-2 border-black p-5 print:p-3 shadow-md bg-white text-black flex flex-col"
    >
      <div className="border border-black p-5 print:p-3 flex-1 flex flex-col justify-between gap-4">
        <div className="space-y-4">
          <OfficialSheetHeader
            compact
            republicHeader={settings.republicHeader}
            ministryHeader={settings.ministryHeader}
            directorate={settings.directorate}
            schoolName={settings.schoolName}
            emblemUrl={settings.emblemUrl}
            metaItems={[
              <span key="exam" className="print-text-sm font-extrabold text-black">
                الامتحان: {examTitle || 'الامتحانات'}
              </span>,
              <span key="scope" className="print-text-sm font-bold text-black">
                {scopeText}
              </span>,
              <span key="year" className="print-text-sm font-semibold text-black">
                العام الدراسي:{' '}
                <span dir="ltr" className="print-number-sm font-bold tabular-nums whitespace-nowrap">
                  {settings.academicYear}
                </span>
              </span>,
            ]}
          />

          <div className="text-center border-b-2 border-[#0B1F3A] pb-2.5 space-y-1">
            <h3 className="print-heading font-display text-lg sm:text-xl font-extrabold text-[#0B1F3A]">
              مادة الامتحان — {examTitle || 'الامتحانات'}
            </h3>
            <p className="print-text-sm text-xs font-bold text-neutral-700">
              بيان مفصل بالمواد الدراسية والأجزاء الداخلة في الامتحان ({scopeText})
            </p>
          </div>

          <table className="w-full text-center border-collapse text-xs sm:text-sm">
            <thead>
              <tr className="bg-[#0B1F3A] text-white">
                <th className="print-text w-[34%] p-3 border border-black text-center font-extrabold">
                  المادة
                </th>
                <th className="print-text w-[66%] p-3 border border-black text-center font-extrabold">
                  المادة الداخلة في الامتحان
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 ? (
                <tr>
                  <td
                    colSpan={2}
                    className="print-text p-8 border border-black text-center text-neutral-500 font-semibold"
                  >
                    لا توجد مواد مسجلة لهذا الامتحان حالياً.
                  </td>
                </tr>
              ) : (
                rows.map((row) => {
                  const isHighlighted = Boolean(highlightEntryIds?.has(row.id));
                  return (
                    <tr key={row.id} className="odd:bg-white even:bg-slate-50/80">
                      <td
                        className={`print-text p-3 border border-black text-center font-extrabold align-middle [print-color-adjust:exact] ${
                          isHighlighted
                            ? 'bg-emerald-100 text-emerald-950'
                            : 'text-[#0B1F3A]'
                        }`}
                      >
                        {row.subjectName}
                      </td>
                      <td className="print-text p-3 border border-black text-center align-middle whitespace-pre-line leading-relaxed">
                        {row.hasDefinedMaterial ? (
                          <span className="print-text font-bold text-black">{row.examMaterial}</span>
                        ) : (
                          <span className="print-text-sm text-neutral-500 font-medium">لم تُحدد المادة بعد</span>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        <div className="pt-3 border-t border-black flex items-end justify-between gap-4">
          <div className="print-footer space-y-1 text-[11px] text-neutral-700 font-semibold">
            <p className="print-footer">{settings.footerText}</p>
            <p className="print-footer tabular-nums">
              تاريخ الإصدار: <span className="print-number-sm">{new Date().toLocaleDateString('ar-IQ')}</span>
            </p>
          </div>
          <PrincipalSignature compact />
        </div>
      </div>
    </div>
  );
}
