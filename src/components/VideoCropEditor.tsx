import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Crop,
  Loader2,
  Pause,
  Play,
  RotateCcw,
  Save,
  Scissors,
  X,
} from 'lucide-react';
import type { FileEntry } from '../types/files';
import { getNativeMediaUrl } from '../services/fileStore';
import {
  CROP_ASPECT_PRESETS,
  CropOverlay,
  type CropRect,
  FULL_CROP,
  computePresetCrop,
  isFullCrop,
} from './CropOverlay';

interface VideoCropEditorProps {
  entry: FileEntry;
  bytes: Uint8Array;
  previewUrl?: string;
  onCancel: () => void;
  onSaveBytes: (id: string, newBytes: Uint8Array) => Promise<void>;
  onSaved?: () => void;
}

function getSafeVideoMime(name: string, fallback?: string): string {
  const lower = name.toLowerCase();
  if (lower.endsWith('.webm')) return 'video/webm';
  if (lower.endsWith('.mov')) return 'video/quicktime';
  if (lower.endsWith('.mkv')) return 'video/x-matroska';
  if (lower.endsWith('.avi')) return 'video/x-msvideo';
  if (lower.endsWith('.m4v') || lower.endsWith('.mp4')) return 'video/mp4';
  return fallback && fallback.startsWith('video/') ? fallback : 'video/mp4';
}

function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00.0';
  const total = Math.max(0, sec);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${s < 10 ? '0' : ''}${s.toFixed(1)}`;
}

function evenDim(n: number): number {
  const rounded = Math.max(2, Math.round(n));
  return rounded % 2 === 0 ? rounded : Math.max(2, rounded - 1);
}

function getPixelCrop(crop: CropRect, videoW: number, videoH: number) {
  const rawX = Math.max(0, Math.round(crop.x * videoW));
  const rawY = Math.max(0, Math.round(crop.y * videoH));
  const rawW = evenDim(crop.w * videoW);
  const rawH = evenDim(crop.h * videoH);
  const x = Math.min(Math.max(0, rawX - (rawX % 2)), Math.max(0, videoW - 2));
  const y = Math.min(Math.max(0, rawY - (rawY % 2)), Math.max(0, videoH - 2));
  const w = evenDim(Math.min(rawW, videoW - x));
  const h = evenDim(Math.min(rawH, videoH - y));
  return { x, y, w, h };
}

export const VideoCropEditor: React.FC<VideoCropEditorProps> = ({
  entry,
  bytes,
  previewUrl,
  onCancel,
  onSaveBytes,
  onSaved,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const blobUrlRef = useRef<string>('');
  const recorderRef = useRef<MediaRecorder | null>(null);
  const cancelledClientExportRef = useRef(false);

  const [videoWidth, setVideoWidth] = useState(0);
  const [videoHeight, setVideoHeight] = useState(0);
  const [duration, setDuration] = useState(0);
  const [currentTime, setCurrentTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [videoReady, setVideoReady] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [crop, setCrop] = useState<CropRect>({ ...FULL_CROP });
  const [aspectRatio, setAspectRatio] = useState<number | null>(null);
  const [trimStart, setTrimStart] = useState(0);
  const [trimEnd, setTrimEnd] = useState(0);

  const [saving, setSaving] = useState(false);
  const [progressLabel, setProgressLabel] = useState<string | null>(null);
  const [progressPercent, setProgressPercent] = useState<number | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  const videoSrc = useMemo(() => {
    if (previewUrl) return previewUrl;
    const native = getNativeMediaUrl(entry);
    if (native) return native;
    if (bytes.byteLength > 0) {
      if (blobUrlRef.current) URL.revokeObjectURL(blobUrlRef.current);
      const url = URL.createObjectURL(
        new Blob([bytes as BlobPart], { type: getSafeVideoMime(entry.name, entry.mimeType) })
      );
      blobUrlRef.current = url;
      return url;
    }
    return '';
  }, [previewUrl, entry, bytes]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      cancelledClientExportRef.current = true;
      try {
        if (recorderRef.current && recorderRef.current.state !== 'inactive') {
          recorderRef.current.stop();
        }
      } catch {
        // Ignore
      }
      if (blobUrlRef.current) {
        URL.revokeObjectURL(blobUrlRef.current);
        blobUrlRef.current = '';
      }
    };
  }, []);

  const pixelCrop = useMemo(() => {
    if (videoWidth <= 0 || videoHeight <= 0) return null;
    return getPixelCrop(crop, videoWidth, videoHeight);
  }, [crop, videoWidth, videoHeight]);

  const hasTrim = duration > 0 && (trimStart > 0.05 || (trimEnd > 0 && trimEnd < duration - 0.05));
  const canExport = videoReady && pixelCrop !== null && (!isFullCrop(crop) || hasTrim);

  const handleLoadedMetadata = () => {
    const v = videoRef.current;
    if (!v) return;
    setVideoWidth(v.videoWidth || 0);
    setVideoHeight(v.videoHeight || 0);
    const d = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : 0;
    setDuration(d);
    setTrimStart(0);
    setTrimEnd(d);
    setVideoReady(true);
    setLoadError(null);
  };

  const togglePlay = () => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) {
      if (trimEnd > 0 && v.currentTime >= trimEnd - 0.05) {
        v.currentTime = trimStart;
      }
      void v.play().catch(() => {});
    } else {
      v.pause();
    }
  };

  const handleSelectPreset = (ratio: number | null) => {
    setAspectRatio(ratio);
    if (ratio !== null && videoWidth > 0 && videoHeight > 0) {
      setCrop(computePresetCrop(videoWidth, videoHeight, ratio));
    }
  };

  const handleReset = () => {
    setAspectRatio(null);
    setCrop({ ...FULL_CROP });
    setTrimStart(0);
    setTrimEnd(duration);
    setSaveError(null);
  };

  const handleCancelExport = () => {
    if (saving) {
      abortRef.current?.abort();
      cancelledClientExportRef.current = true;
      try {
        if (recorderRef.current && recorderRef.current.state !== 'inactive') {
          recorderRef.current.stop();
        }
      } catch {
        // Ignore
      }
      setSaving(false);
      setProgressLabel(null);
      setProgressPercent(null);
      return;
    }
    onCancel();
  };

  const resolveSourceBlob = useCallback(async (): Promise<Blob> => {
    if (bytes.byteLength > 0) {
      return new Blob([bytes as BlobPart], { type: getSafeVideoMime(entry.name, entry.mimeType) });
    }
    if (!videoSrc) {
      throw new Error('Impossible de lire les données de cette vidéo.');
    }
    const res = await fetch(videoSrc);
    if (!res.ok) {
      throw new Error('Impossible de charger le fichier vidéo source.');
    }
    return await res.blob();
  }, [bytes, entry.mimeType, entry.name, videoSrc]);

  const exportWithServerFfmpeg = useCallback(
    async (
      sourceBlob: Blob,
      px: { x: number; y: number; w: number; h: number },
      signal: AbortSignal
    ): Promise<Uint8Array> => {
      const qs = new URLSearchParams({
        name: entry.name,
        x: String(px.x),
        y: String(px.y),
        w: String(px.w),
        h: String(px.h),
      });
      if (hasTrim) {
        qs.set('start', trimStart.toFixed(3));
        qs.set('end', (trimEnd > trimStart ? trimEnd : duration).toFixed(3));
      }

      setProgressLabel('Recadrage FFmpeg en cours (avec audio)…');
      setProgressPercent(null);

      const res = await fetch(`/api/video/crop?${qs.toString()}`, {
        method: 'POST',
        headers: { 'Content-Type': sourceBlob.type || 'application/octet-stream' },
        body: sourceBlob,
        signal,
      });

      if (!res.ok) {
        let msg = 'Échec du recadrage vidéo sur le serveur.';
        try {
          const data = (await res.json()) as { error?: string };
          if (data?.error) msg = data.error;
        } catch {
          // Fallback message
        }
        throw new Error(msg);
      }

      const buf = await res.arrayBuffer();
      if (buf.byteLength === 0) {
        throw new Error('La vidéo recadrée est vide.');
      }
      return new Uint8Array(buf);
    },
    [duration, entry.name, hasTrim, trimEnd, trimStart]
  );

  const exportWithClientCanvas = useCallback(
    async (px: { x: number; y: number; w: number; h: number }): Promise<Uint8Array> => {
      if (typeof MediaRecorder === 'undefined') {
        throw new Error('Votre navigateur ne prend pas en charge l’export vidéo local.');
      }
      const sourceUrl = videoSrc;
      if (!sourceUrl) throw new Error('Source vidéo indisponible.');

      const startSec = hasTrim ? trimStart : 0;
      const endSec = hasTrim && trimEnd > startSec ? trimEnd : duration;
      const clipDuration = Math.max(0.1, endSec - startSec);

      cancelledClientExportRef.current = false;
      setProgressLabel('Encodage local de la vidéo recadrée…');
      setProgressPercent(0);

      const hiddenVideo = document.createElement('video');
      hiddenVideo.muted = true;
      hiddenVideo.playsInline = true;
      hiddenVideo.crossOrigin = 'anonymous';
      hiddenVideo.src = sourceUrl;

      await new Promise<void>((resolve, reject) => {
        const onLoaded = () => {
          cleanup();
          resolve();
        };
        const onErr = () => {
          cleanup();
          reject(new Error('Impossible de décoder cette vidéo localement.'));
        };
        const cleanup = () => {
          hiddenVideo.removeEventListener('loadedmetadata', onLoaded);
          hiddenVideo.removeEventListener('error', onErr);
        };
        hiddenVideo.addEventListener('loadedmetadata', onLoaded);
        hiddenVideo.addEventListener('error', onErr);
      });

      hiddenVideo.currentTime = startSec;
      await new Promise<void>((resolve) => {
        hiddenVideo.addEventListener('seeked', () => resolve(), { once: true });
      });

      const canvas = document.createElement('canvas');
      canvas.width = px.w;
      canvas.height = px.h;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Contexte graphique 2D indisponible.');

      const canvasStream = canvas.captureStream(30);
      const videoAny = hiddenVideo as HTMLVideoElement & {
        captureStream?: () => MediaStream;
        mozCaptureStream?: () => MediaStream;
      };
      try {
        const vStream = videoAny.captureStream?.() || videoAny.mozCaptureStream?.();
        vStream?.getAudioTracks().forEach((t) => canvasStream.addTrack(t));
      } catch {
        // Proceed silently without audio track if browser blocks capture
      }

      const preferredTypes = [
        'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
        'video/mp4',
        'video/webm;codecs=vp9,opus',
        'video/webm;codecs=vp8,opus',
        'video/webm',
      ];
      const mimeType = preferredTypes.find((t) => MediaRecorder.isTypeSupported(t)) || '';
      const recorder = new MediaRecorder(canvasStream, mimeType ? { mimeType } : undefined);
      recorderRef.current = recorder;

      const chunks: BlobPart[] = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunks.push(ev.data);
      };

      const donePromise = new Promise<Blob>((resolve, reject) => {
        recorder.onstop = () => {
          if (cancelledClientExportRef.current) {
            reject(new Error('EXPORT_CANCELLED'));
            return;
          }
          resolve(new Blob(chunks, { type: mimeType || 'video/webm' }));
        };
        recorder.onerror = () => reject(new Error('Erreur durant l’encodage vidéo local.'));
      });

      recorder.start(100);
      await hiddenVideo.play();

      await new Promise<void>((resolve) => {
        let rafId = 0;
        const step = () => {
          if (cancelledClientExportRef.current) {
            resolve();
            return;
          }
          ctx.drawImage(hiddenVideo, px.x, px.y, px.w, px.h, 0, 0, px.w, px.h);
          const pct = Math.min(100, Math.round(((hiddenVideo.currentTime - startSec) / clipDuration) * 100));
          setProgressPercent(Math.max(0, pct));
          if (hiddenVideo.ended || hiddenVideo.currentTime >= endSec - 0.03) {
            resolve();
            return;
          }
          rafId = requestAnimationFrame(step);
        };
        rafId = requestAnimationFrame(step);
        hiddenVideo.onended = () => {
          cancelAnimationFrame(rafId);
          resolve();
        };
      });

      hiddenVideo.pause();
      if (recorder.state !== 'inactive') recorder.stop();
      recorderRef.current = null;

      const blob = await donePromise;
      return new Uint8Array(await blob.arrayBuffer());
    },
    [duration, hasTrim, trimEnd, trimStart, videoSrc]
  );

  const handleSaveCrop = async () => {
    if (!pixelCrop || !canExport || saving) return;
    videoRef.current?.pause();
    setSaving(true);
    setSaveError(null);
    setProgressLabel('Préparation de la vidéo…');
    setProgressPercent(null);

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      let ffmpegOk = false;
      try {
        const capRes = await fetch('/api/video/capabilities', { signal: controller.signal });
        if (capRes.ok) {
          const cap = (await capRes.json()) as { ffmpeg?: boolean };
          ffmpegOk = Boolean(cap.ffmpeg);
        }
      } catch {
        ffmpegOk = false;
      }

      let outputBytes: Uint8Array;
      if (ffmpegOk) {
        const sourceBlob = await resolveSourceBlob();
        outputBytes = await exportWithServerFfmpeg(sourceBlob, pixelCrop, controller.signal);
      } else {
        outputBytes = await exportWithClientCanvas(pixelCrop);
      }

      setProgressLabel('Enregistrement du fichier…');
      await onSaveBytes(entry.id, outputBytes);
      onSaved?.();
    } catch (err) {
      if (err instanceof Error && (err.name === 'AbortError' || err.message === 'EXPORT_CANCELLED')) {
        // Silently cancelled by user
        return;
      }
      setSaveError(
        err instanceof Error ? err.message : 'Impossible de recadrer cette vidéo.'
      );
    } finally {
      abortRef.current = null;
      setSaving(false);
      setProgressLabel(null);
      setProgressPercent(null);
    }
  };

  return (
    <div className="flex flex-col gap-3 text-slate-100">
      {/* Header status bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/10 bg-slate-900/90 px-3.5 py-2.5">
        <div className="flex items-center gap-2 text-xs sm:text-sm font-semibold text-white">
          <Crop className="h-4 w-4 text-sky-400" />
          <span>Recadrer la vidéo</span>
          {pixelCrop && (
            <span className="rounded-md bg-white/10 px-2 py-0.5 text-[11px] font-medium text-sky-300 tabular-nums">
              {pixelCrop.w} × {pixelCrop.h} px
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {CROP_ASPECT_PRESETS.map((preset) => {
            const active =
              (preset.ratio === null && aspectRatio === null) ||
              (preset.ratio !== null && aspectRatio !== null && Math.abs(preset.ratio - aspectRatio) < 0.01);
            return (
              <button
                key={preset.label}
                type="button"
                disabled={saving || !videoReady}
                onClick={() => handleSelectPreset(preset.ratio)}
                className={`h-7 rounded-md px-2.5 text-[11px] font-medium transition-colors disabled:opacity-50 ${
                  active
                    ? 'bg-sky-600 text-white'
                    : 'bg-white/10 text-slate-200 hover:bg-white/20'
                }`}
              >
                {preset.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Video canvas with pixel-aligned CropOverlay */}
      <div className="relative flex min-h-[34vh] max-h-[56vh] items-center justify-center overflow-hidden rounded-xl bg-black p-2">
        {loadError ? (
          <div className="p-6 text-center text-sm text-rose-300">{loadError}</div>
        ) : (
          <div
            className="relative max-h-[52vh] max-w-full overflow-hidden rounded-lg shadow-xl"
            style={
              videoWidth > 0 && videoHeight > 0
                ? { aspectRatio: `${videoWidth} / ${videoHeight}` }
                : undefined
            }
          >
            <video
              ref={videoRef}
              src={videoSrc}
              playsInline
              muted
              onLoadedMetadata={handleLoadedMetadata}
              onTimeUpdate={(e) => {
                const t = e.currentTarget.currentTime;
                setCurrentTime(t);
                if (playing && trimEnd > 0 && t >= trimEnd) {
                  e.currentTarget.pause();
                  e.currentTarget.currentTime = trimStart;
                }
              }}
              onPlay={() => setPlaying(true)}
              onPause={() => setPlaying(false)}
              onError={() =>
                setLoadError('Impossible de charger cette vidéo pour le recadrage.')
              }
              className="block h-full w-full max-h-[52vh] max-w-full bg-black object-contain"
            />
            {videoReady && (
              <CropOverlay
                crop={crop}
                onChange={setCrop}
                aspectRatio={aspectRatio}
                mediaWidth={videoWidth}
                mediaHeight={videoHeight}
                disabled={saving}
              />
            )}
          </div>
        )}
        {!videoReady && !loadError && (
          <div className="absolute inset-0 flex items-center justify-center bg-black/70 text-xs text-slate-300 gap-2">
            <Loader2 className="h-4 w-4 animate-spin text-sky-400" />
            Chargement de la vidéo…
          </div>
        )}
      </div>

      {/* Playback scrubber + optional trim markers */}
      <div className="rounded-xl border border-white/10 bg-slate-900/90 px-3.5 py-2.5 space-y-2">
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            disabled={!videoReady || saving}
            onClick={togglePlay}
            aria-label={playing ? 'Pause' : 'Lecture'}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-white/10 text-white hover:bg-white/20 disabled:opacity-50"
          >
            {playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
          </button>
          <span className="w-12 text-[11px] tabular-nums text-slate-300">
            {formatTime(currentTime)}
          </span>
          <input
            type="range"
            min={0}
            max={duration || 0}
            step={0.05}
            disabled={!videoReady || saving || duration <= 0}
            value={Math.min(currentTime, duration || 0)}
            onChange={(e) => {
              const t = Number(e.target.value);
              setCurrentTime(t);
              if (videoRef.current) videoRef.current.currentTime = t;
            }}
            className="min-w-0 flex-1 accent-sky-500"
          />
          <span className="w-12 text-right text-[11px] tabular-nums text-slate-400">
            {formatTime(duration)}
          </span>
        </div>

        {duration > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-2 text-[11px] text-slate-300">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1 text-slate-400">
                <Scissors className="h-3.5 w-3.5" />
                Coupe (optionnel) :
              </span>
              <button
                type="button"
                disabled={saving}
                onClick={() => setTrimStart(Math.min(currentTime, Math.max(0, trimEnd - 0.1)))}
                className="rounded-md bg-white/10 px-2 py-1 hover:bg-white/20 tabular-nums"
              >
                Début : {formatTime(trimStart)}
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => setTrimEnd(Math.max(currentTime, Math.min(duration, trimStart + 0.1)))}
                className="rounded-md bg-white/10 px-2 py-1 hover:bg-white/20 tabular-nums"
              >
                Fin : {formatTime(trimEnd)}
              </button>
            </div>
            <span className="tabular-nums text-sky-300">
              Durée : {formatTime(Math.max(0, (trimEnd || duration) - trimStart))}
            </span>
          </div>
        )}
      </div>

      {/* Progress / Error banners */}
      {saving && progressLabel && (
        <div className="rounded-xl border border-sky-500/30 bg-sky-950/50 px-3.5 py-2.5 text-xs text-sky-200 space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-2">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-sky-400" />
              {progressLabel}
            </span>
            {progressPercent !== null && (
              <span className="tabular-nums font-semibold">{progressPercent}%</span>
            )}
          </div>
          {progressPercent !== null && (
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
              <div
                className="h-full rounded-full bg-sky-500 transition-all"
                style={{ width: `${progressPercent}%` }}
              />
            </div>
          )}
        </div>
      )}

      {saveError && (
        <p role="alert" className="rounded-xl border border-rose-500/40 bg-rose-950/50 px-3.5 py-2.5 text-xs text-rose-200">
          {saveError}
        </p>
      )}

      {/* Action footer */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
        <button
          type="button"
          disabled={saving || (!hasTrim && isFullCrop(crop))}
          onClick={handleReset}
          className="h-9 rounded-lg border border-white/15 bg-white/5 px-3 text-xs font-medium text-slate-200 hover:bg-white/15 disabled:opacity-40 flex items-center gap-1.5"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          Réinitialiser
        </button>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleCancelExport}
            className="h-9 rounded-lg border border-white/15 bg-white/5 px-3.5 text-xs font-medium text-slate-200 hover:bg-white/15 flex items-center gap-1.5"
          >
            <X className="h-3.5 w-3.5" />
            Annuler
          </button>
          <button
            type="button"
            disabled={!canExport || saving}
            onClick={() => void handleSaveCrop()}
            className="h-9 rounded-lg bg-sky-600 px-4 text-xs font-semibold text-white hover:bg-sky-500 disabled:opacity-50 flex items-center gap-1.5"
          >
            {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
            {saving ? 'Export en cours…' : 'Enregistrer'}
          </button>
        </div>
      </div>
    </div>
  );
};
