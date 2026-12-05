import { useEffect, useMemo, useRef, useState } from 'react';
import { Pause, Play, Volume2 } from 'lucide-react';
import { formatVoiceDuration } from '../lib/voiceUtils.ts';

interface VoiceNotePlayerProps {
  url: string;
  durationSec?: number | null;
  compact?: boolean;
}

const SPEED_OPTIONS = [1, 1.5, 2] as const;

// Static decorative waveform heights that look crisp and consistent per voice note
const WAVE_BARS = [35, 62, 48, 84, 52, 74, 40, 90, 65, 44, 78, 56, 68, 42, 82, 50, 64, 38, 72, 46];

export function VoiceNotePlayer({ url, durationSec, compact = false }: VoiceNotePlayerProps) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState<number>(durationSec || 0);
  const [speedIndex, setSpeedIndex] = useState(0);
  const [audioError, setAudioError] = useState(false);

  const speed = SPEED_OPTIONS[speedIndex];

  useEffect(() => {
    setPlaying(false);
    setCurrentTime(0);
    setDuration(durationSec || 0);
    setAudioError(false);
  }, [url, durationSec]);

  useEffect(() => {
    const el = audioRef.current;
    if (!el) return;
    el.playbackRate = speed;
  }, [speed]);

  const togglePlay = async () => {
    const el = audioRef.current;
    if (!el) return;
    if (playing) {
      el.pause();
      setPlaying(false);
      return;
    }
    try {
      await el.play();
      setPlaying(true);
    } catch {
      setAudioError(true);
      setPlaying(false);
    }
  };

  const progressRatio = useMemo(() => {
    if (!duration || duration <= 0) return 0;
    return Math.min(1, Math.max(0, currentTime / duration));
  }, [currentTime, duration]);

  const handleSeek = (nextRatio: number) => {
    const el = audioRef.current;
    if (!el || !duration || duration <= 0) return;
    const target = Math.max(0, Math.min(duration, nextRatio * duration));
    el.currentTime = target;
    setCurrentTime(target);
  };

  return (
    <div
      className={`rounded-2xl border border-[#0B1F3A]/15 bg-[#F8FAFC] ${
        compact ? 'px-3 py-2' : 'px-3.5 py-2.5'
      } flex items-center gap-3 max-w-sm`}
    >
      <audio
        ref={audioRef}
        src={url}
        preload="metadata"
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration;
          if (Number.isFinite(d) && d > 0) {
            setDuration(d);
          }
        }}
        onTimeUpdate={(e) => {
          setCurrentTime(e.currentTarget.currentTime);
        }}
        onEnded={() => {
          setPlaying(false);
          setCurrentTime(0);
        }}
        onError={() => {
          setAudioError(true);
          setPlaying(false);
        }}
      />

      <button
        type="button"
        onClick={() => void togglePlay()}
        disabled={audioError}
        aria-label={playing ? 'إيقاف البصمة الصوتية' : 'تشغيل البصمة الصوتية'}
        className="w-11 h-11 rounded-full bg-[#0B1F3A] hover:bg-[#1E4E8C] text-[#C59B27] flex items-center justify-center shrink-0 transition-colors cursor-pointer disabled:opacity-40"
      >
        {playing ? <Pause className="w-5 h-5 fill-current" /> : <Play className="w-5 h-5 fill-current" />}
      </button>

      <div className="flex-1 min-w-0 space-y-1.5">
        <div
          role="slider"
          aria-label="شريط التقدم الصوتي"
          aria-valuemin={0}
          aria-valuemax={Math.round(duration || 0)}
          aria-valuenow={Math.round(currentTime)}
          tabIndex={0}
          onClick={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            // Account for RTL layout: allow seeking left-to-right or right-to-left cleanly
            const clickX = e.clientX - rect.left;
            const ratio = Math.min(1, Math.max(0, clickX / Math.max(1, rect.width)));
            handleSeek(ratio);
          }}
          className="h-7 flex items-center gap-[3px] cursor-pointer select-none"
          dir="ltr"
        >
          {WAVE_BARS.map((heightPct, idx) => {
            const barRatio = (idx + 1) / WAVE_BARS.length;
            const active = barRatio <= progressRatio;
            return (
              <span
                key={idx}
                style={{ height: `${heightPct}%` }}
                className={`flex-1 rounded-full transition-colors ${
                  active ? 'bg-[#C59B27]' : 'bg-[#0B1F3A]/20'
                }`}
              />
            );
          })}
        </div>

        <div className="flex items-center justify-between text-[11px] font-bold text-slate-600 tabular-nums">
          <span className="inline-flex items-center gap-1" dir="ltr">
            <Volume2 className="w-3.5 h-3.5 text-[#1E4E8C]" />
            <span>
              {formatVoiceDuration(playing || currentTime > 0 ? currentTime : duration)}
              {duration > 0 ? ` / ${formatVoiceDuration(duration)}` : ''}
            </span>
          </span>

          <button
            type="button"
            onClick={() => setSpeedIndex((idx) => (idx + 1) % SPEED_OPTIONS.length)}
            className="px-2 py-0.5 rounded-md bg-white border border-slate-200 text-[#0B1F3A] hover:border-[#C59B27] cursor-pointer text-[10px] font-extrabold"
          >
            {speed}x
          </button>
        </div>

        {audioError && (
          <p className="text-[11px] font-semibold text-red-700">
            تعذر تشغيل الملف الصوتي على هذا المتصفح.
          </p>
        )}
      </div>
    </div>
  );
}
