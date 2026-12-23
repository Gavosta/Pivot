import React, { useEffect, useRef, useState } from 'react';
import { FileVideo, Image as ImageIcon, Music, Volume2, VolumeX } from 'lucide-react';
import type { FileEntry } from '../types/files';
import { formatBytes, getNativeMediaUrl } from '../services/fileStore';

interface HoldPreviewOverlayProps {
  entry: FileEntry;
  bytes: Uint8Array;
  onClose: () => void;
}

function formatDuration(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const total = Math.floor(sec);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}

export const HoldPreviewOverlay: React.FC<HoldPreviewOverlayProps> = ({
  entry,
  bytes,
  onClose,
}) => {
  const [objectUrl, setObjectUrl] = useState<string>('');
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const mediaRef = useRef<HTMLVideoElement | HTMLAudioElement | null>(null);

  const [mediaError, setMediaError] = useState(false);

  useEffect(() => {
    setMediaError(false);
    const nativeUrl = getNativeMediaUrl(entry);
    if (nativeUrl && (bytes.byteLength === 0 || entry.kind === 'video' || entry.kind === 'audio')) {
      setObjectUrl(nativeUrl);
      return;
    }
    if (bytes.byteLength === 0) {
      setObjectUrl('');
      return;
    }
    const fallbackMime =
      entry.kind === 'image'
        ? 'image/png'
        : entry.kind === 'video'
        ? 'video/mp4'
        : 'audio/wav';
    const blob = new Blob([bytes as BlobPart], { type: entry.mimeType || fallbackMime });
    const url = URL.createObjectURL(blob);
    setObjectUrl(url);
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [entry, bytes]);

  // Close automatically when the user lifts their finger or releases pointer anywhere
  useEffect(() => {
    const handleRelease = () => {
      onClose();
    };
    window.addEventListener('pointerup', handleRelease);
    window.addEventListener('pointercancel', handleRelease);
    window.addEventListener('touchend', handleRelease);
    window.addEventListener('touchcancel', handleRelease);
    window.addEventListener('blur', handleRelease);
    return () => {
      window.removeEventListener('pointerup', handleRelease);
      window.removeEventListener('pointercancel', handleRelease);
      window.removeEventListener('touchend', handleRelease);
      window.removeEventListener('touchcancel', handleRelease);
      window.removeEventListener('blur', handleRelease);
    };
  }, [onClose]);

  const handleLoadedMetadata = (el: HTMLVideoElement | HTMLAudioElement) => {
    const dur = el.duration;
    setDuration(Number.isFinite(dur) ? dur : 0);
    // For longer tracks/videos, start the excerpt slightly in (15% capped at 8s)
    if (Number.isFinite(dur) && dur > 15) {
      el.currentTime = Math.min(8, dur * 0.15);
    }
    el.muted = false;
    el.play()
      .then(() => {
        setIsPlaying(true);
        setIsMuted(false);
      })
      .catch(() => {
        // Fallback to muted playback if browser requires direct gesture for audio
        el.muted = true;
        setIsMuted(true);
        el.play()
          .then(() => setIsPlaying(true))
          .catch(() => setIsPlaying(false));
      });
  };

  const progress = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;

  return (
    <div
      onContextMenu={(e) => e.preventDefault()}
      className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-md flex items-center justify-center p-4 sm:p-6 select-none touch-none"
      style={{ WebkitTouchCallout: 'none' }}
    >
      <div className="w-full max-w-lg bg-white rounded-3xl shadow-2xl overflow-hidden border border-white/20 animate-[fadeIn_140ms_ease-out]">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 px-5 py-3.5 bg-slate-900 text-white">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-white/10 flex items-center justify-center shrink-0">
              {entry.kind === 'image' && <ImageIcon className="w-5 h-5 text-sky-300" />}
              {entry.kind === 'video' && <FileVideo className="w-5 h-5 text-rose-300" />}
              {entry.kind === 'audio' && <Music className="w-5 h-5 text-teal-300" />}
            </div>
            <div className="min-w-0">
              <p className="text-sm font-semibold truncate">{entry.name}</p>
              <p className="text-[11px] text-slate-300 tabular-nums">
                {entry.kind === 'image'
                  ? 'Aperçu photo'
                  : entry.kind === 'video'
                  ? 'Extrait vidéo'
                  : 'Extrait audio'}{' '}
                · {formatBytes(entry.size)}
              </p>
            </div>
          </div>

          {(entry.kind === 'video' || entry.kind === 'audio') && (
            <div className="flex items-center gap-1.5 text-xs text-slate-300 shrink-0">
              {isMuted ? (
                <VolumeX className="w-4 h-4 text-amber-300" />
              ) : (
                <Volume2 className="w-4 h-4 text-emerald-300" />
              )}
            </div>
          )}
        </div>

        {/* Enlarged Content */}
        <div className="p-4 sm:p-5 bg-slate-950 flex flex-col items-center justify-center">
          {entry.kind === 'image' && objectUrl && (
            <img
              src={objectUrl}
              alt={entry.name}
              draggable={false}
              className="w-full max-h-[65vh] object-contain rounded-2xl bg-slate-900 shadow-lg"
            />
          )}

          {entry.kind === 'video' && objectUrl && (
            <div className="w-full space-y-3">
              <div className="relative w-full rounded-2xl overflow-hidden bg-black">
                {mediaError ? (
                  <div className="py-12 px-4 text-center text-xs text-slate-300">
                    Aperçu rapide impossible pour ce codec vidéo. Touchez le fichier pour ouvrir le lecteur cinéma complet.
                  </div>
                ) : (
                  <video
                    ref={(el) => {
                      mediaRef.current = el;
                    }}
                    src={objectUrl}
                    playsInline
                    loop
                    onError={() => setMediaError(true)}
                    onLoadedMetadata={(e) => handleLoadedMetadata(e.currentTarget)}
                    onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
                    className="w-full max-h-[60vh] object-contain bg-black"
                  />
                )}
              </div>
              <div className="space-y-1.5 px-1">
                <div className="h-1.5 w-full rounded-full bg-white/15 overflow-hidden">
                  <div
                    className="h-full bg-[#26A6DF] rounded-full transition-[width] duration-100"
                    style={{ width: `${progress}%` }}
                  />
                </div>
                <div className="flex items-center justify-between text-[11px] text-slate-300 tabular-nums">
                  <span>{formatDuration(currentTime)}</span>
                  <span>
                    {mediaError
                      ? 'Codec non pris en charge en aperçu rapide'
                      : isMuted
                      ? 'Son coupé automatiquement'
                      : 'Lecture en cours'}
                  </span>
                  <span>{formatDuration(duration)}</span>
                </div>
              </div>
            </div>
          )}

          {entry.kind === 'audio' && objectUrl && (
            <div className="w-full py-6 px-4 rounded-2xl bg-gradient-to-br from-slate-900 via-slate-800 to-teal-950 border border-white/10 space-y-6">
              <audio
                ref={(el) => {
                  mediaRef.current = el;
                }}
                src={objectUrl}
                loop
                onLoadedMetadata={(e) => handleLoadedMetadata(e.currentTarget)}
                onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
              />

              <div className="flex items-center justify-center gap-2 h-24">
                {[38, 65, 92, 54, 86, 100, 72, 48, 88, 60, 42, 76, 52].map(
                  (heightPct, idx) => (
                    <div
                      key={idx}
                      className={`w-2 rounded-full bg-gradient-to-t from-[#26A6DF] to-teal-300 transition-all duration-150 ${
                        isPlaying ? 'animate-pulse' : 'opacity-45'
                      }`}
                      style={{
                        height: `${isPlaying ? heightPct : 24}%`,
                        animationDelay: `${idx * 75}ms`,
                      }}
                    />
                  )
                )}
              </div>

              <div className="space-y-2">
                <div className="h-1.5 w-full rounded-full bg-white/15 overflow-hidden">
                  <div
                    className="h-full bg-teal-400 rounded-full transition-[width] duration-100"
                    style={{ width: `${progress}%` }}
                  />
                </div>
                <div className="flex items-center justify-between text-xs text-slate-300 tabular-nums">
                  <span>{formatDuration(currentTime)}</span>
                  <span>{isPlaying ? 'Extrait en lecture' : 'Chargement audio...'}</span>
                  <span>{formatDuration(duration)}</span>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer Instruction */}
        <div className="px-5 py-2.5 bg-slate-900/95 border-t border-white/10 text-center">
          <p className="text-xs text-slate-300 font-medium">
            Relâchez le doigt pour fermer l’extrait
          </p>
        </div>
      </div>
    </div>
  );
};
