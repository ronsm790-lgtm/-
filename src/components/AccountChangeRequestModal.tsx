import { useState, type ChangeEvent, type FormEvent } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Clock,
  FileImage,
  ShieldAlert,
  Upload,
  X,
} from 'lucide-react';
import { submitAccountChangeRequest } from '../lib/superAppService.ts';
import type { AccountChangeRequest } from '../types/school.ts';

interface AccountChangeRequestModalProps {
  nationalId: string;
  studentName: string;
  className: string;
  sectionName: string;
  parentWhatsapp?: string;
  previousGoogleUid: string | null;
  previousGoogleEmail: string | null;
  maskedExistingEmail: string | null;
  newGoogleUid: string;
  newGoogleEmail: string;
  newGoogleDisplayName: string;
  existingPendingRequest: AccountChangeRequest | null;
  onClose: () => void;
}

export function AccountChangeRequestModal({
  nationalId,
  studentName,
  className,
  sectionName,
  parentWhatsapp = '',
  previousGoogleUid,
  previousGoogleEmail,
  maskedExistingEmail,
  newGoogleUid,
  newGoogleEmail,
  newGoogleDisplayName,
  existingPendingRequest,
  onClose,
}: AccountChangeRequestModalProps) {
  const [idFile, setIdFile] = useState<File | null>(null);
  const [idPreview, setIdPreview] = useState<string | null>(null);
  const [selfieFile, setSelfieFile] = useState<File | null>(null);
  const [selfiePreview, setSelfiePreview] = useState<string | null>(null);
  const [whatsappInput, setWhatsappInput] = useState(parentWhatsapp);
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submittedRequest, setSubmittedRequest] = useState<AccountChangeRequest | null>(
    existingPendingRequest
  );

  const handleFileSelect = (
    e: ChangeEvent<HTMLInputElement>,
    kind: 'national_id' | 'selfie'
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    const reader = new FileReader();
    reader.onload = () => {
      const url = String(reader.result || '');
      if (kind === 'national_id') {
        setIdFile(file);
        setIdPreview(url);
      } else {
        setSelfieFile(file);
        setSelfiePreview(url);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!idFile || !selfieFile) {
      setError('يرجى إرفاق صورة واضحة للبطاقة الوطنية وصورة شخصية حديثة للطالب لإتمام الطلب.');
      return;
    }

    setSubmitting(true);
    try {
      const created = await submitAccountChangeRequest({
        nationalId,
        studentName,
        className,
        sectionName,
        previousGoogleUid,
        previousGoogleEmail,
        newGoogleUid,
        newGoogleEmail,
        newGoogleDisplayName,
        parentWhatsapp: whatsappInput.trim(),
        nationalIdImageFile: idFile,
        selfieImageFile: selfieFile,
        notes: notes.trim(),
      });
      setSubmittedRequest(created);
    } catch (err: any) {
      setError(err?.message || 'تعذر إرسال طلب تغيير الحساب. يرجى المحاولة مرة أخرى.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="نموذج إثبات الهوية وتغيير حساب Google المرتبط"
      className="fixed top-0 inset-x-0 bottom-[calc(4rem+env(safe-area-inset-bottom,0px))] z-50 bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5 overflow-y-auto"
    >
      <div className="bg-white rounded-2xl border-2 border-[#C59B27]/60 shadow-2xl max-w-2xl w-full my-auto overflow-hidden">
        {/* Header */}
        <div className="bg-[#0B1F3A] text-white px-5 py-4 flex items-center justify-between gap-3 border-b-2 border-[#C59B27]">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#C59B27]/20 text-[#C59B27] flex items-center justify-center shrink-0">
              <ShieldAlert className="w-5 h-5" />
            </div>
            <div>
              <h2 className="font-display text-base sm:text-lg font-extrabold">
                تنبيه أمان: الهوية الوطنية مرتبطة بحساب Google آخر
              </h2>
              <p className="text-xs text-slate-300">
                نموذج إثبات الهوية وتغيير الحساب المرتبط — إعدادية المنتظر للبنين
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق النموذج"
            className="p-1.5 text-slate-300 hover:text-white rounded-lg cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 sm:p-6 space-y-5 max-h-[82vh] overflow-y-auto">
          {/* Student Real Name Identity Card */}
          <div className="bg-amber-50 border border-amber-300 rounded-xl p-4 space-y-2 text-xs sm:text-sm text-amber-950">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="font-extrabold">
                  رقم البطاقة الوطنية ({nationalId}) الخاص بالطالب «{studentName}» مرتبط مسبقاً بحساب Google آخر
                  {maskedExistingEmail ? ` (${maskedExistingEmail})` : ''}.
                </p>
                <p className="text-xs text-amber-900 leading-relaxed">
                  لأسباب أمنية وحماية خصوصية درجاتك، يرتبط كل طالب بحساب Google واحد فقط. إذا قمت بتغيير جهازك أو بريدك الإلكتروني، يرجى رفع المستندات الثبوتية أدناه لتحويل الطلب إلى الإدارة والموافقة على الربط بالحساب الجديد:{' '}
                  <span dir="ltr" className="font-mono font-bold text-[#0B1F3A] inline-block">
                    {newGoogleEmail}
                  </span>
                </p>
              </div>
            </div>
          </div>

          {submittedRequest ? (
            <div className="space-y-4 bg-emerald-50/80 border border-emerald-300 rounded-2xl p-5 text-center">
              <div className="w-12 h-12 rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center mx-auto">
                <Clock className="w-6 h-6" />
              </div>
              <div className="space-y-1.5">
                <h3 className="font-display text-lg font-extrabold text-[#0B1F3A]">
                  طلب تغيير الحساب قيد المراجعة لدى الإدارة
                </h3>
                <p className="text-xs sm:text-sm text-slate-700 leading-relaxed max-w-md mx-auto">
                  تم استلام طلب إثبات الهوية للطالب <strong>{studentName}</strong> ({className} — شعبة{' '}
                  {sectionName}) لربط الحساب الجديد{' '}
                  <span dir="ltr" className="font-mono font-bold text-[#1E4E8C] inline-block">
                    {submittedRequest.newGoogleEmail}
                  </span>
                  . بمجرد موافقة مدير المدرسة أو المعاونين ستتمكن من الدخول مباشرة بالحساب الجديد.
                </p>
              </div>

              <div className="inline-flex items-center gap-2 px-4 py-1.5 rounded-lg bg-amber-100 border border-amber-300 text-amber-900 text-xs font-extrabold">
                <CheckCircle2 className="w-4 h-4 text-amber-700" />
                <span>الحالة الحالية: قيد المراجعة</span>
              </div>

              <div className="pt-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="min-h-[44px] px-6 py-2.5 bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white text-sm font-bold rounded-xl cursor-pointer"
                >
                  العودة إلى واجهة البوابة
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {/* 1) National ID Photo */}
                <div className="border-2 border-dashed border-slate-300 hover:border-[#1E4E8C] rounded-xl p-4 space-y-3 bg-slate-50/70 transition-colors">
                  <div className="flex items-center gap-2 text-[#0B1F3A]">
                    <FileImage className="w-4 h-4 text-[#C59B27]" />
                    <span className="text-xs sm:text-sm font-extrabold">
                      1. صورة واضحة للبطاقة الوطنية *
                    </span>
                  </div>
                  {idPreview ? (
                    <div className="relative rounded-lg overflow-hidden border border-slate-200 bg-white">
                      <img
                        src={idPreview}
                        alt="معاينة صورة البطاقة الوطنية"
                        className="w-full h-40 object-cover"
                      />
                    </div>
                  ) : (
                    <div className="h-28 rounded-lg bg-white border border-slate-200 flex flex-col items-center justify-center text-slate-400 text-xs gap-1">
                      <Upload className="w-5 h-5" />
                      <span>اختر صورة الوجه الأمامي للبطاقة</span>
                    </div>
                  )}
                  <label className="min-h-[42px] w-full inline-flex items-center justify-center gap-2 px-3 py-2 bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white text-xs font-bold rounded-lg cursor-pointer">
                    <Upload className="w-4 h-4 text-[#C59B27]" />
                    <span>{idFile ? 'تغيير صورة البطاقة' : 'رفع صورة البطاقة الوطنية'}</span>
                    <input
                      type="file"
                      accept="image/*"
                      onChange={(e) => handleFileSelect(e, 'national_id')}
                      className="sr-only"
                    />
                  </label>
                </div>

                {/* 2) Personal Selfie Photo */}
                <div className="border-2 border-dashed border-slate-300 hover:border-[#1E4E8C] rounded-xl p-4 space-y-3 bg-slate-50/70 transition-colors">
                  <div className="flex items-center gap-2 text-[#0B1F3A]">
                    <Camera className="w-4 h-4 text-[#C59B27]" />
                    <span className="text-xs sm:text-sm font-extrabold">
                      2. صورة شخصية حديثة للطالب *
                    </span>
                  </div>
                  {selfiePreview ? (
                    <div className="relative rounded-lg overflow-hidden border border-slate-200 bg-white">
                      <img
                        src={selfiePreview}
                        alt="معاينة الصورة الشخصية"
                        className="w-full h-40 object-cover"
                      />
                    </div>
                  ) : (
                    <div className="h-28 rounded-lg bg-white border border-slate-200 flex flex-col items-center justify-center text-slate-400 text-xs gap-1">
                      <Camera className="w-5 h-5" />
                      <span>التقط أو ارفع صورة حديثة واضحة</span>
                    </div>
                  )}
                  <label className="min-h-[42px] w-full inline-flex items-center justify-center gap-2 px-3 py-2 bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white text-xs font-bold rounded-lg cursor-pointer">
                    <Camera className="w-4 h-4 text-[#C59B27]" />
                    <span>{selfieFile ? 'تغيير الصورة الشخصية' : 'رفع أو التقاط صورة شخصية'}</span>
                    <input
                      type="file"
                      accept="image/*"
                      capture="user"
                      onChange={(e) => handleFileSelect(e, 'selfie')}
                      className="sr-only"
                    />
                  </label>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="req-parent-whatsapp"
                    className="block text-xs font-bold text-[#0B1F3A] mb-1"
                  >
                    رقم واتساب ولي الأمر (اختياري للتأكيد)
                  </label>
                  <input
                    id="req-parent-whatsapp"
                    type="tel"
                    dir="ltr"
                    value={whatsappInput}
                    onChange={(e) => setWhatsappInput(e.target.value)}
                    placeholder="0770xxxxxxx"
                    className="min-h-[42px] w-full px-3 py-2 text-sm rounded-lg border border-slate-300 bg-white font-mono"
                  />
                </div>
                <div>
                  <label
                    htmlFor="req-notes"
                    className="block text-xs font-bold text-[#0B1F3A] mb-1"
                  >
                    سبب تغيير الحساب (اختياري)
                  </label>
                  <input
                    id="req-notes"
                    type="text"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="مثال: تبديل الهاتف أو فقدان الحساب القديم"
                    className="min-h-[42px] w-full px-3 py-2 text-sm rounded-lg border border-slate-300 bg-white"
                  />
                </div>
              </div>

              {error && (
                <div
                  role="alert"
                  className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-800 text-xs sm:text-sm font-semibold"
                >
                  {error}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-end gap-2.5 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={onClose}
                  className="min-h-[44px] px-4 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-100 rounded-xl cursor-pointer"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="min-h-[44px] px-6 py-2.5 bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white text-sm font-bold rounded-xl cursor-pointer disabled:opacity-60"
                >
                  {submitting ? 'جاري رفع المستندات وإرسال الطلب...' : 'إرسال طلب تغيير الحساب للإدارة'}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
