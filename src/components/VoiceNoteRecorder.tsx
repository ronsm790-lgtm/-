import { useEffect, useRef, useState } from 'react';
import { Mic, Send, Square, Trash2 } from 'lucide-react';
import { formatVoiceDuration, pickSupportedAudioRecorderMimeType } from '../lib/voiceUtils.ts';
import { VoiceNotePlayer } from './VoiceNotePlayer.tsx';

export interface RecordedVoicePayload {
  blob: Blob;
  mimeType: string;
  fileName: string;
  durationSec: number;
  previewUrl: string;
}

interface VoiceNoteRecorderProps {
  disabled?: boolean;
  autoStart?: boolean;
  confirmLabel?: string;
  onSendVoice: (payload: RecordedVoicePayload) => Promise<void>;
  onCancelRecording?: () => void;
}

export function VoiceNoteRecorder({
  disabled = false,
  autoStart = false,
  confirmLabel = 'إرسال البصمة',
  onSendVoice,
  onCancelRecording,
}: VoiceNoteRecorderProps) {
  const [state, setState] = useState<'idle' | 'recording' | 'preview' | 'sending'>('idle');
  const [elapsedSec, setElapsedSec] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [recorded, setRecorded] = useState<RecordedVoicePayload | null>(null);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);
  const timerRef = useRef<number | null>(null);
  const startedAtRef = useRef<number>(0);
  const autoStartedRef = useRef(false);

  const cleanupStreamAndTimer = () => {
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    recorderRef.current = null;
  };

  useEffect(() => {
    return () => {
      cleanupStreamAndTimer();
      if (recorded?.previewUrl) {
        URL.revokeObjectURL(recorded.previewUrl);
      }
    };
  }, [recorded]);

  useEffect(() => {
    if (autoStart && !autoStartedRef.current && !disabled) {
      autoStartedRef.current = true;
      void startRecording();
    }
  });

  const startRecording = async () => {
    setError(null);
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== 'function' ||
      typeof MediaRecorder === 'undefined'
    ) {
      setError('متصفحك الحالي لا يدعم التسجيل الصوتي المباشر.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      chunksRef.current = [];

      const supportedMime = pickSupportedAudioRecorderMimeType((m) =>
        MediaRecorder.isTypeSupported(m)
      );
      const recorder = supportedMime
        ? new MediaRecorder(stream, { mimeType: supportedMime })
        : new MediaRecorder(stream);
      recorderRef.current = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          chunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = () => {
        const durationSec = Math.max(1, Math.round((Date.now() - startedAtRef.current) / 1000));
        const finalMime = recorder.mimeType || supportedMime || 'audio/webm';
        const ext = finalMime.includes('mp4')
          ? 'm4a'
          : finalMime.includes('ogg')
            ? 'ogg'
            : 'webm';
        const blob = new Blob(chunksRef.current, { type: finalMime });
        cleanupStreamAndTimer();

        if (blob.size < 256) {
          setError('لم يتم التقاط صوت واضح. يرجى المحاولة مرة أخرى.');
          setState('idle');
          return;
        }

        const previewUrl = URL.createObjectURL(blob);
        setRecorded({
          blob,
          mimeType: finalMime,
          fileName: `voice_${Date.now()}.${ext}`,
          durationSec,
          previewUrl,
        });
        setState('preview');
      };

      startedAtRef.current = Date.now();
      setElapsedSec(0);
      recorder.start(250);
      setState('recording');

      timerRef.current = window.setInterval(() => {
        setElapsedSec(Math.floor((Date.now() - startedAtRef.current) / 1000));
      }, 400);
    } catch (err) {
      cleanupStreamAndTimer();
      const msg = err instanceof Error ? err.message : '';
      if (msg.toLowerCase().includes('permission') || msg.toLowerCase().includes('denied')) {
        setError('يرجى السماح بصلاحية الميكروفون من إعدادات المتصفح لتسجيل البصمة الصوتية.');
      } else {
        setError('تعذر تشغيل الميكروفون لتسجيل البصمة الصوتية.');
      }
      setState('idle');
    }
  };

  const stopRecording = () => {
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop();
    } else {
      cleanupStreamAndTimer();
      setState('idle');
    }
  };

  const discardRecording = () => {
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.onstop = null;
      recorderRef.current.stop();
    }
    cleanupStreamAndTimer();
    if (recorded?.previewUrl) {
      URL.revokeObjectURL(recorded.previewUrl);
    }
    setRecorded(null);
    setElapsedSec(0);
    setError(null);
    setState('idle');
    onCancelRecording?.();
  };

  const handleConfirmSend = async () => {
    if (!recorded) return;
    setState('sending');
    setError(null);
    try {
      await onSendVoice(recorded);
      URL.revokeObjectURL(recorded.previewUrl);
      setRecorded(null);
      setElapsedSec(0);
      setState('idle');
    } catch (err: any) {
      setError(err?.message || 'تعذر رفع البصمة الصوتية.');
      setState('preview');
    }
  };

  if (state === 'idle') {
    if (autoStart) {
      return (
        <div className="w-full rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
          <p role={error ? 'alert' : 'status'} className="text-xs font-bold text-[#0B1F3A]">
            {error || 'جاري تشغيل الميكروفون لتسجيل البصمة الصوتية...'}
          </p>
          <div className="flex items-center gap-2 shrink-0">
            {error && (
              <button
                type="button"
                disabled={disabled}
                onClick={() => void startRecording()}
                className="min-h-[36px] px-3 py-1 rounded-lg bg-[#0B1F3A] text-white text-xs font-bold cursor-pointer disabled:opacity-50"
              >
                إعادة المحاولة
              </button>
            )}
            <button
              type="button"
              onClick={discardRecording}
              className="min-h-[36px] px-3 py-1 rounded-lg bg-white border border-slate-300 text-slate-700 text-xs font-bold cursor-pointer"
            >
              إغلاق
            </button>
          </div>
        </div>
      );
    }

    return (
      <div className="inline-flex flex-col items-start gap-1">
        <button
          type="button"
          disabled={disabled}
          onClick={() => void startRecording()}
          aria-label="تسجيل بصمة صوتية"
          title="تسجيل بصمة صوتية مباشرة"
          className="min-h-[44px] min-w-[44px] px-3 py-2 inline-flex items-center justify-center gap-1.5 rounded-xl bg-slate-100 hover:bg-amber-50 text-[#0B1F3A] border border-slate-200 hover:border-[#C59B27] text-xs font-bold transition-colors cursor-pointer disabled:opacity-50"
        >
          <Mic className="w-4 h-4 text-[#1E4E8C]" />
          <span className="hidden sm:inline">بصمة صوتية</span>
        </button>
        {error && (
          <p role="alert" className="text-[11px] font-semibold text-red-700">
            {error}
          </p>
        )}
      </div>
    );
  }

  if (state === 'recording') {
    return (
      <div className="w-full rounded-xl border border-red-300 bg-red-50/90 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span className="w-3 h-3 rounded-full bg-red-600 animate-pulse shrink-0" />
          <span className="text-xs sm:text-sm font-extrabold text-red-900">
            جاري تسجيل البصمة الصوتية...
          </span>
          <span dir="ltr" className="font-mono text-xs font-extrabold text-red-800 tabular-nums">
            {formatVoiceDuration(elapsedSec)}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={discardRecording}
            className="min-h-[40px] inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-white border border-slate-300 text-slate-700 text-xs font-bold cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>إلغاء</span>
          </button>
          <button
            type="button"
            onClick={stopRecording}
            className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white text-xs font-bold cursor-pointer"
          >
            <Square className="w-3.5 h-3.5 text-[#C59B27] fill-current" />
            <span>إيقاف ومعاينة</span>
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="w-full rounded-xl border border-[#C59B27] bg-amber-50/60 p-3 space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        {recorded && (
          <div className="flex-1 min-w-[220px]">
            <VoiceNotePlayer
              url={recorded.previewUrl}
              durationSec={recorded.durationSec}
              compact
            />
          </div>
        )}
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={state === 'sending'}
            onClick={discardRecording}
            className="min-h-[42px] inline-flex items-center gap-1 px-3 py-2 rounded-lg bg-white border border-slate-300 text-red-700 text-xs font-bold cursor-pointer disabled:opacity-50"
          >
            <Trash2 className="w-4 h-4" />
            <span>حذف</span>
          </button>
          <button
            type="button"
            disabled={state === 'sending'}
            onClick={() => void handleConfirmSend()}
            className="min-h-[42px] inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#0B1F3A] hover:bg-[#1E4E8C] text-white text-xs font-bold cursor-pointer disabled:opacity-50"
          >
            <Send className="w-4 h-4 text-[#C59B27]" />
            <span>{state === 'sending' ? 'جاري الرفع...' : confirmLabel}</span>
          </button>
        </div>
      </div>
      {error && (
        <p role="alert" className="text-xs font-bold text-red-700">
          {error}
        </p>
      )}
    </div>
  );
}
