import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Clock,
  RefreshCw,
  ShieldAlert,
  SwitchCamera,
  UserCheck,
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

type CaptureTarget = 'national_id' | 'selfie';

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

  // Live direct camera state (NO gallery / saved file upload)
  const [activeCamera, setActiveCamera] = useState<CaptureTarget | null>(null);
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [cameraStarting, setCameraStarting] = useState(false);
  const [cameraReady, setCameraReady] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const stopCameraStream = useCallback(() => {
    const stream = streamRef.current;
    if (stream) {
      stream.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {
          // ignore stop error
        }
      });
      streamRef.current = null;
    }
    if (videoRef.current) {
      try {
        videoRef.current.srcObject = null;
      } catch {
        // ignore
      }
    }
    setCameraReady(false);
  }, []);

  const openLiveCamera = useCallback(
    async (target: CaptureTarget, desiredFacing?: 'environment' | 'user') => {
      stopCameraStream();
      setError(null);
      setCameraError(null);
      setActiveCamera(target);
      const nextFacing = desiredFacing ?? (target === 'national_id' ? 'environment' : 'user');
      setFacingMode(nextFacing);

      if (
        typeof navigator === 'undefined' ||
        !navigator.mediaDevices ||
        typeof navigator.mediaDevices.getUserMedia !== 'function'
      ) {
        setCameraError(
          'المتصفح أو الجهاز الحالي لا يدعم تشغيل الكاميرا المباشرة. يرجى فتح البوابة من متصفح يدعم الكاميرا ومنح الإذن المطلوب.'
        );
        return;
      }

      setCameraStarting(true);
      try {
        let stream: MediaStream;
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: {
              facingMode: { ideal: nextFacing },
              width: { ideal: 1280 },
              height: { ideal: 720 },
            },
            audio: false,
          });
        } catch {
          // Fallback without strict facingMode (useful on laptops/desktops with a single webcam)
          stream = await navigator.mediaDevices.getUserMedia({
            video: true,
            audio: false,
          });
        }

        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
          setCameraReady(true);
        }
      } catch (err: any) {
        const name = String(err?.name || '');
        if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
          setCameraError(
            'تم رفض إذن الكاميرا. يرجى السماح للمتصفح باستخدام الكاميرا من إعدادات الموقع ثم الضغط على إعادة المحاولة.'
          );
        } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
          setCameraError('لم يتم العثور على كاميرا متصلة بهذا الجهاز.');
        } else {
          setCameraError('تعذر تشغيل الكاميرا المباشرة حالياً. يرجى التأكد من عدم استخدامها في تطبيق آخر والمحاولة مجدداً.');
        }
      } finally {
        setCameraStarting(false);
      }
    },
    [stopCameraStream]
  );

  useEffect(() => {
    if (activeCamera && streamRef.current && videoRef.current) {
      if (videoRef.current.srcObject !== streamRef.current) {
        videoRef.current.srcObject = streamRef.current;
      }
      void videoRef.current
        .play()
        .then(() => setCameraReady(true))
        .catch(() => {});
    }
  }, [activeCamera]);

  useEffect(() => {
    return () => {
      stopCameraStream();
    };
  }, [stopCameraStream]);

  const handleCloseModal = () => {
    stopCameraStream();
    onClose();
  };

  const handleSwitchCamera = () => {
    if (!activeCamera) return;
    const toggled = facingMode === 'environment' ? 'user' : 'environment';
    void openLiveCamera(activeCamera, toggled);
  };

  const handleCaptureFrame = () => {
    if (!activeCamera) return;
    const video = videoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight) {
      setCameraError('يرجى الانتظار لحظة حتى تكتمل صورة الكاميرا المباشرة ثم الالتقاط.');
      return;
    }

    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      setCameraError('تعذر حفظ الإطار الملتقط من الكاميرا.');
      return;
    }
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

    const previewUrl = canvas.toDataURL('image/jpeg', 0.88);
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          setCameraError('تعذر إنشاء ملف الصورة الملتقطة، يرجى إعادة الالتقاط.');
          return;
        }
        const target = activeCamera;
        const fileName =
          target === 'national_id'
            ? `national_id_${Date.now()}.jpg`
            : `selfie_${Date.now()}.jpg`;
        const capturedFile = new File([blob], fileName, { type: 'image/jpeg' });

        if (target === 'national_id') {
          setIdFile(capturedFile);
          setIdPreview(previewUrl);
        } else {
          setSelfieFile(capturedFile);
          setSelfiePreview(previewUrl);
        }

        stopCameraStream();
        setActiveCamera(null);
        setCameraError(null);
        setError(null);
      },
      'image/jpeg',
      0.88
    );
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!idFile || !selfieFile) {
      setError('يرجى التقاط صورة البطاقة الوطنية وصورة شخصية مباشرة عبر الكاميرا لإرسال الطلب.');
      return;
    }

    stopCameraStream();
    setActiveCamera(null);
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
      const rawMsg = String(err?.message || '');
      if (rawMsg.startsWith('{') && rawMsg.includes('PERMISSION_DENIED')) {
        setError('تعذر حفظ الطلب حالياً، يرجى إعادة تسجيل الدخول بحساب Google الجديد ثم الإرسال.');
      } else {
        setError(rawMsg || 'تعذر إرسال طلب تغيير الحساب. يرجى المحاولة مرة أخرى.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="نموذج إثبات الهوية وتغيير حساب Google المرتبط"
      className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5 overflow-y-auto"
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
                إثبات الهوية وتغيير حساب Google المرتبط
              </h2>
              <p className="text-xs text-slate-300">
                التقاط مباشر بالكاميرا لإرسال الطلب إلى إدارة المدرسة — إعدادية المنتظر للبنين
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleCloseModal}
            aria-label="إغلاق النموذج"
            className="p-1.5 text-slate-300 hover:text-white rounded-lg cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-4 sm:p-6 space-y-5 max-h-[82vh] overflow-y-auto">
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
                  لتقديم طلب تغيير الحساب إلى{' '}
                  <span dir="ltr" className="font-mono font-bold text-[#0B1F3A] inline-block">
                    {newGoogleEmail}
                  </span>
                  ، يرجى التقاط صورة للبطاقة الوطنية وصورة شخصية حديثة مباشرة عبر الكاميرا. تُرسل الصور مباشرة للإدارة للمراجعة والموافقة أو الرفض بدون أي حجب تلقائي.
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
                  تم إرسال الطلب وهو قيد مراجعة الإدارة
                </h3>
                <p className="text-xs sm:text-sm text-slate-700 leading-relaxed max-w-md mx-auto">
                  تم استلام صور إثبات الهوية للطالب <strong>{studentName}</strong> ({className} — شعبة{' '}
                  {sectionName}) لربط الحساب الجديد{' '}
                  <span dir="ltr" className="font-mono font-bold text-[#1E4E8C] inline-block">
                    {submittedRequest.newGoogleEmail}
                  </span>
                  . ستقوم الإدارة بمراجعة الطلب والموافقة أو الرفض مباشرة.
                </p>
              </div>

              <div className="inline-flex items-center gap-2 px-4 py-1.5 rounded-lg bg-amber-100 border border-amber-300 text-amber-900 text-xs font-extrabold">
                <CheckCircle2 className="w-4 h-4 text-amber-700" />
                <span>الحالة الحالية: قيد المراجعة</span>
              </div>

              <div className="pt-2">
                <button
                  type="button"
                  onClick={handleCloseModal}
                  className="min-h-[44px] px-6 py-2.5 bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white text-sm font-bold rounded-xl cursor-pointer"
                >
                  العودة إلى واجهة البوابة
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              {/* Live Direct Camera Viewfinder (Shared active stream) */}
              {activeCamera && (
                <div
                  aria-label="نافذة الكاميرا المباشرة"
                  className="rounded-2xl border-2 border-[#0B1F3A] bg-slate-950 text-white overflow-hidden shadow-lg"
                >
                  <div className="px-4 py-2.5 bg-[#0B1F3A] flex items-center justify-between gap-2 border-b border-slate-700">
                    <div className="flex items-center gap-2 text-xs font-extrabold">
                      <Camera className="w-4 h-4 text-[#C59B27]" />
                      <span>
                        {activeCamera === 'national_id'
                          ? 'التقاط صورة البطاقة الوطنية بالكاميرا المباشرة'
                          : 'التقاط الصورة الشخصية بالكاميرا المباشرة'}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        stopCameraStream();
                        setActiveCamera(null);
                        setCameraError(null);
                      }}
                      className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-bold cursor-pointer"
                    >
                      إغلاق الكاميرا
                    </button>
                  </div>

                  {cameraError ? (
                    <div className="p-6 text-center space-y-3 bg-slate-900">
                      <p className="text-xs sm:text-sm text-amber-200 font-semibold leading-relaxed">
                        {cameraError}
                      </p>
                      <button
                        type="button"
                        onClick={() => void openLiveCamera(activeCamera, facingMode)}
                        className="min-h-[42px] inline-flex items-center gap-2 px-4 py-2 bg-[#C59B27] hover:bg-amber-500 text-[#0B1F3A] text-xs font-extrabold rounded-xl cursor-pointer"
                      >
                        <RefreshCw className="w-4 h-4" />
                        <span>إعادة محاولة فتح الكاميرا</span>
                      </button>
                    </div>
                  ) : (
                    <div className="space-y-3 p-3 bg-slate-950">
                      <div className="relative rounded-xl overflow-hidden bg-black aspect-video flex items-center justify-center">
                        <video
                          ref={videoRef}
                          autoPlay
                          playsInline
                          muted
                          onLoadedMetadata={() => setCameraReady(true)}
                          onCanPlay={() => setCameraReady(true)}
                          className={`w-full h-full object-cover ${
                            facingMode === 'user' ? '-scale-x-100' : ''
                          }`}
                        />
                        {cameraStarting && (
                          <div className="absolute inset-0 bg-slate-950/75 flex items-center justify-center text-xs font-bold text-slate-200">
                            جاري تشغيل الكاميرا المباشرة...
                          </div>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={handleSwitchCamera}
                          disabled={cameraStarting}
                          className="min-h-[42px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-bold text-slate-100 cursor-pointer disabled:opacity-50"
                        >
                          <SwitchCamera className="w-4 h-4 text-[#C59B27]" />
                          <span>تبديل الكاميرا ({facingMode === 'environment' ? 'الخلفية' : 'الأمامية'})</span>
                        </button>

                        <button
                          type="button"
                          onClick={handleCaptureFrame}
                          disabled={!cameraReady || cameraStarting}
                          className="min-h-[44px] inline-flex items-center gap-2 px-5 py-2 rounded-xl bg-[#C59B27] hover:bg-amber-400 text-[#0B1F3A] text-xs sm:text-sm font-extrabold cursor-pointer disabled:opacity-50"
                        >
                          <Camera className="w-4 h-4" />
                          <span>التقاط الصورة الآن</span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {/* 1) National ID Photo (Live Camera Only) */}
                <div className="border-2 border-dashed border-slate-300 hover:border-[#1E4E8C] rounded-xl p-4 space-y-3 bg-slate-50/70 transition-colors">
                  <div className="flex items-center justify-between gap-2 text-[#0B1F3A]">
                    <div className="flex items-center gap-2">
                      <Camera className="w-4 h-4 text-[#C59B27]" />
                      <span className="text-xs sm:text-sm font-extrabold">
                        1. تصوير البطاقة الوطنية *
                      </span>
                    </div>
                    {idFile && (
                      <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[10px] font-extrabold">
                        تم الالتقاط
                      </span>
                    )}
                  </div>
                  {idPreview ? (
                    <div className="relative rounded-lg overflow-hidden border border-slate-200 bg-white">
                      <img
                        src={idPreview}
                        alt="معاينة صورة البطاقة الوطنية الملتقطة"
                        className="w-full h-40 object-cover"
                      />
                    </div>
                  ) : (
                    <div className="h-28 rounded-lg bg-white border border-slate-200 flex flex-col items-center justify-center text-slate-500 text-xs gap-1.5 px-2 text-center">
                      <Camera className="w-5 h-5 text-[#1E4E8C]" />
                      <span>التقاط مباشر للوجه الأمامي للبطاقة عبر الكاميرا</span>
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={() => void openLiveCamera('national_id', 'environment')}
                    className="min-h-[44px] w-full inline-flex items-center justify-center gap-2 px-3 py-2 bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white text-xs font-bold rounded-lg cursor-pointer"
                  >
                    <Camera className="w-4 h-4 text-[#C59B27]" />
                    <span>{idFile ? 'إعادة تصوير البطاقة بالكاميرا' : 'فتح الكاميرا لتصوير البطاقة'}</span>
                  </button>
                </div>

                {/* 2) Personal Selfie Photo (Live Camera Only) */}
                <div className="border-2 border-dashed border-slate-300 hover:border-[#1E4E8C] rounded-xl p-4 space-y-3 bg-slate-50/70 transition-colors">
                  <div className="flex items-center justify-between gap-2 text-[#0B1F3A]">
                    <div className="flex items-center gap-2">
                      <UserCheck className="w-4 h-4 text-[#C59B27]" />
                      <span className="text-xs sm:text-sm font-extrabold">
                        2. تصوير صورة شخصية *
                      </span>
                    </div>
                    {selfieFile && (
                      <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[10px] font-extrabold">
                        تم الالتقاط
                      </span>
                    )}
                  </div>
                  {selfiePreview ? (
                    <div className="relative rounded-lg overflow-hidden border border-slate-200 bg-white">
                      <img
                        src={selfiePreview}
                        alt="معاينة الصورة الشخصية الملتقطة"
                        className="w-full h-40 object-cover"
                      />
                    </div>
                  ) : (
                    <div className="h-28 rounded-lg bg-white border border-slate-200 flex flex-col items-center justify-center text-slate-500 text-xs gap-1.5 px-2 text-center">
                      <Camera className="w-5 h-5 text-[#1E4E8C]" />
                      <span>التقاط صورة شخصية مباشرة عبر الكاميرا</span>
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={() => void openLiveCamera('selfie', 'user')}
                    className="min-h-[44px] w-full inline-flex items-center justify-center gap-2 px-3 py-2 bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white text-xs font-bold rounded-lg cursor-pointer"
                  >
                    <Camera className="w-4 h-4 text-[#C59B27]" />
                    <span>{selfieFile ? 'إعادة التقاط الصورة الشخصية' : 'فتح الكاميرا للتصوير الشخصي'}</span>
                  </button>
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
                  onClick={handleCloseModal}
                  className="min-h-[44px] px-4 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-100 rounded-xl cursor-pointer"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="min-h-[44px] px-6 py-2.5 bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white text-sm font-bold rounded-xl cursor-pointer disabled:opacity-60"
                >
                  {submitting ? 'جاري رفع الصور وإرسال الطلب...' : 'إرسال طلب تغيير الحساب للإدارة'}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
