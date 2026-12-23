import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import {
  AlertTriangle,
  Captions,
  Download,
  ExternalLink,
  Languages,
  Loader2,
  Maximize,
  Minimize,
  Pause,
  PictureInPicture2,
  Play,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Settings2,
  SlidersHorizontal,
  Upload,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { FileEntry } from '../types/files';
import { formatBytes, getNativeMediaUrl } from '../services/fileStore';
import { openFileWithExternalProgram, openVideoWithNativePlayer } from '../services/deviceSyncService';
import { PivotDeviceSync } from '../services/pivotDevicePlugin';

const LATEST_APK_RELEASE_URL = 'https://github.com/Gavosta/Pivot/releases/latest';

interface VideoAudioTrack {
  index: number;
  audioPos: number;
  codec: string;
  language: string;
  title: string;
  channels: number;
}

interface VideoSubtitleTrack {
  index: number;
  subPos: number;
  codec: string;
  language: string;
  title: string;
  isText: boolean;
}

interface VideoProbeInfo {
  container: string;
  duration: number | null;
  size: number;
  bitrateKbps: number | null;
  videoCodec: string;
  profile: string;
  pixFmt: string;
  bitDepth: number;
  isHdr: boolean;
  width: number | null;
  height: number | null;
  fps: number | null;
  audioTracks: VideoAudioTrack[];
  subtitleTracks: VideoSubtitleTrack[];
  canDirectPlay: boolean;
  canRemux: boolean;
  needsTranscode: boolean;
}

type QualityOption = 'original' | '1080p' | '720p' | '480p';
type PlaybackEngine = 'native' | 'desktop-ffmpeg' | 'server-ffmpeg';
type StreamMode = 'auto' | 'remux' | 'transcode';

interface VideoPlayerModalProps {
  entry: FileEntry;
  bytes: Uint8Array;
  previewUrl?: string;
  onDownload: (entry: FileEntry, bytes: Uint8Array) => void;
  onClose?: () => void;
}

const FORCE_TRANSCODE_EXT_RE = /\.(mkv|avi|wmv|flv|f4v|ts|m2ts|mts|mpg|mpeg|vob|ogv|3gp|divx|asf|rmvb|h265|hevc)$/i;
const MAX_SERVER_UPLOAD_BYTES = 1024 * 1024 * 1024 * 2; // 2 GiB (matches server.ts)

async function parseJsonResponse<T>(res: Response, fallbackError: string): Promise<T> {
  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  if (!contentType.includes('application/json')) {
    throw new Error(fallbackError);
  }
  const text = await res.text();
  if (!text || text.trimStart().startsWith('<')) {
    throw new Error(fallbackError);
  }
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error(fallbackError);
  }
}

function formatTimecode(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${m}:${String(s).padStart(2, '0')}`;
}

function srtToWebVtt(srtText: string): string {
  const normalized = srtText.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
  if (normalized.startsWith('WEBVTT')) return normalized;
  const converted = normalized.replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2');
  return `WEBVTT\n\n${converted}\n`;
}

function formatCodecLabel(codec: string): string {
  const c = codec.toLowerCase();
  if (c === 'hevc' || c === 'h265') return 'H.265';
  if (c === 'h264' || c === 'avc1') return 'H.264';
  if (c === 'mpeg4') return 'MPEG-4';
  if (c === 'vp9') return 'VP9';
  if (c === 'av1') return 'AV1';
  return c.toUpperCase();
}

function formatContainerLabel(name: string, probeContainer?: string): string {
  const extMatch = name.match(/\.([a-z0-9]+)$/i);
  if (extMatch) return extMatch[1].toUpperCase();
  if (probeContainer) return probeContainer.split(',')[0].toUpperCase();
  return 'VIDEO';
}

function formatTrackLabel(track: { title?: string; language?: string; codec?: string }, idx: number): string {
  const parts: string[] = [];
  if (track.title) parts.push(track.title);
  if (track.language && track.language.toLowerCase() !== 'und') {
    parts.push(track.language.toUpperCase());
  }
  if (track.codec) parts.push(track.codec.toUpperCase());
  return parts.length > 0 ? parts.join(' · ') : `Piste ${idx + 1}`;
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

export const VideoPlayerModal: React.FC<VideoPlayerModalProps> = ({
  entry,
  bytes,
  previewUrl,
  onDownload,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const controlsTimerRef = useRef<number | null>(null);
  const uploadXhrRef = useRef<XMLHttpRequest | null>(null);
  const serverSessionIdRef = useRef<string | null>(null);
  const localBlobUrlRef = useRef<string>('');
  const localSubUrlRef = useRef<string>('');
  const subtitleInputRef = useRef<HTMLInputElement | null>(null);
  const pendingAutoPlayRef = useRef(true);

  const isNativeAndroid = useMemo(() => Capacitor.isNativePlatform(), []);
  const isNativeLibVlcPreferred = useMemo(
    () =>
      isNativeAndroid &&
      Boolean(entry.devicePath || entry.deviceUri) &&
      (FORCE_TRANSCODE_EXT_RE.test(entry.name) ||
        entry.mimeType === 'video/x-matroska' ||
        entry.mimeType === 'video/x-msvideo'),
    [entry.devicePath, entry.deviceUri, entry.mimeType, entry.name, isNativeAndroid]
  );
  const nativeLibvlcMissingRef = useRef(false);
  const nativeLibvlcErrorRef = useRef<string | null>(null);
  const isDesktopBridgeFile =
    (entry.source === 'desktop-device' || entry.id.startsWith('desktop-fs::')) &&
    Boolean(entry.devicePath);
  const exceedsServerUploadLimit =
    !isDesktopBridgeFile && Math.max(entry.size || 0, bytes.byteLength || 0) > MAX_SERVER_UPLOAD_BYTES;

  const shouldPreferTranscode = useMemo(
    () =>
      !isNativeAndroid &&
      !exceedsServerUploadLimit &&
      (FORCE_TRANSCODE_EXT_RE.test(entry.name) ||
        entry.mimeType === 'video/x-matroska' ||
        entry.mimeType === 'video/x-msvideo'),
    [entry.mimeType, entry.name, exceedsServerUploadLimit, isNativeAndroid]
  );

  const [engine, setEngine] = useState<PlaybackEngine>(shouldPreferTranscode ? 'server-ffmpeg' : 'native');
  const [streamMode, setStreamMode] = useState<StreamMode>('auto');
  const [quality, setQuality] = useState<QualityOption>('original');
  const [audioTrackPos, setAudioTrackPos] = useState(0);
  const [selectedSubPos, setSelectedSubPos] = useState<number | 'local' | null>(null);
  const [localSubUrl, setLocalSubUrl] = useState<string>('');
  const [localSubLabel, setLocalSubLabel] = useState<string>('');

  const [serverSessionId, setServerSessionId] = useState<string | null>(null);
  const [probe, setProbe] = useState<VideoProbeInfo | null>(null);
  const [streamSrc, setStreamSrc] = useState<string>('');
  const [seekOffsetSec, setSeekOffsetSec] = useState(0);

  const [loadingStage, setLoadingStage] = useState<'idle' | 'probing' | 'uploading' | 'buffering' | 'error'>('idle');
  const [uploadPercent, setUploadPercent] = useState(0);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [ffmpegAvailable, setFfmpegAvailable] = useState<boolean | null>(null);
  const [nativeLibvlcLaunched, setNativeLibvlcLaunched] = useState(false);
  const [nativeLibvlcMissing, setNativeLibvlcMissing] = useState(false);

  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [nativeDuration, setNativeDuration] = useState(0);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [videoFit, setVideoFit] = useState<'contain' | 'cover'>('contain');
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [showControls, setShowControls] = useState(true);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [externalLaunchMsg, setExternalLaunchMsg] = useState<string | null>(null);
  const [seekingPreview, setSeekingPreview] = useState<number | null>(null);

  const totalDuration = useMemo(() => {
    if (probe?.duration && Number.isFinite(probe.duration) && probe.duration > 0) {
      return probe.duration;
    }
    if (Number.isFinite(nativeDuration) && nativeDuration > 0) {
      return nativeDuration;
    }
    return 0;
  }, [probe?.duration, nativeDuration]);

  const displayedTime = useMemo(() => {
    if (seekingPreview !== null) return seekingPreview;
    if (engine === 'native') return currentTime;
    return Math.min(totalDuration > 0 ? totalDuration : Number.MAX_SAFE_INTEGER, seekOffsetSec + currentTime);
  }, [seekingPreview, engine, currentTime, seekOffsetSec, totalDuration]);

  const nativeDirectUrl = useMemo(() => {
    if (previewUrl) return previewUrl;
    const native = getNativeMediaUrl(entry);
    if (native) return native;
    if (bytes.byteLength > 0) {
      if (localBlobUrlRef.current) URL.revokeObjectURL(localBlobUrlRef.current);
      const url = URL.createObjectURL(
        new Blob([bytes as BlobPart], { type: getSafeVideoMime(entry.name, entry.mimeType) })
      );
      localBlobUrlRef.current = url;
      return url;
    }
    return '';
  }, [previewUrl, entry, bytes]);

  const cleanupServerSession = useCallback((idToDelete?: string | null) => {
    const id = idToDelete ?? serverSessionIdRef.current;
    if (id) {
      serverSessionIdRef.current = null;
      void fetch(`/api/video/sessions/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        keepalive: true,
      }).catch(() => {});
    }
  }, []);

  useEffect(() => {
    return () => {
      if (controlsTimerRef.current) window.clearTimeout(controlsTimerRef.current);
      if (uploadXhrRef.current) {
        uploadXhrRef.current.abort();
        uploadXhrRef.current = null;
      }
      cleanupServerSession();
      if (localBlobUrlRef.current) {
        URL.revokeObjectURL(localBlobUrlRef.current);
        localBlobUrlRef.current = '';
      }
      if (localSubUrlRef.current) {
        URL.revokeObjectURL(localSubUrlRef.current);
        localSubUrlRef.current = '';
      }
    };
  }, [cleanupServerSession]);

  const buildDesktopStreamUrl = useCallback(
    (start: number, audio: number, q: QualityOption, mode: StreamMode) => {
      if (!entry.devicePath) return '';
      const params = new URLSearchParams({
        path: entry.devicePath,
        start: start > 0 ? start.toFixed(2) : '0',
        audio: String(audio),
        quality: q,
        mode: mode === 'auto' ? (probe?.canRemux && q === 'original' ? 'remux' : 'transcode') : mode,
      });
      return `/__pivot_desktop/video/stream?${params.toString()}`;
    },
    [entry.devicePath, probe?.canRemux]
  );

  const buildServerStreamUrl = useCallback(
    (sessionId: string, start: number, audio: number, q: QualityOption, mode: StreamMode) => {
      const params = new URLSearchParams({
        start: start > 0 ? start.toFixed(2) : '0',
        audio: String(audio),
        quality: q,
        mode,
      });
      return `/api/video/sessions/${encodeURIComponent(sessionId)}/stream?${params.toString()}`;
    },
    []
  );

  const startTranscodeEngine = useCallback(
    async (forceMode?: StreamMode) => {
      setErrorMessage(null);
      setExternalLaunchMsg(null);
      const effectiveMode = forceMode ?? streamMode;
      if (forceMode) setStreamMode(forceMode);

      if (uploadXhrRef.current) {
        uploadXhrRef.current.abort();
        uploadXhrRef.current = null;
      }

      // 1) Zero-upload path when running inside Electron desktop bridge
      if (isDesktopBridgeFile && entry.devicePath) {
        setLoadingStage('probing');
        try {
          const capRes = await fetch('/__pivot_desktop/video/capabilities');
          if (capRes.ok) {
            const caps = await parseJsonResponse<{ ffmpeg?: boolean; ffprobe?: boolean }>(
              capRes,
              'Moteur vidéo local indisponible.'
            );
            if (caps.ffmpeg && caps.ffprobe) {
              setFfmpegAvailable(true);
              const probeRes = await fetch(
                `/__pivot_desktop/video/probe?path=${encodeURIComponent(entry.devicePath)}`
              );
              if (probeRes.ok) {
                const probeData = await parseJsonResponse<VideoProbeInfo>(
                  probeRes,
                  'Analyse vidéo locale invalide.'
                );
                setProbe(probeData);
                setEngine('desktop-ffmpeg');
                setSeekOffsetSec(0);
                setCurrentTime(0);
                const resolvedMode =
                  effectiveMode === 'auto'
                    ? probeData.canRemux && quality === 'original'
                      ? 'remux'
                      : 'transcode'
                    : effectiveMode;
                const params = new URLSearchParams({
                  path: entry.devicePath,
                  start: '0',
                  audio: String(audioTrackPos),
                  quality,
                  mode: resolvedMode,
                });
                setStreamSrc(`/__pivot_desktop/video/stream?${params.toString()}`);
                setLoadingStage('buffering');
                return;
              }
              const errJson = await probeRes.json().catch(() => ({})) as { error?: string };
              setLoadingStage('error');
              setErrorMessage(
                errJson.error ||
                  'Impossible d’analyser ce fichier vidéo avec FFprobe sur cet ordinateur. Ouvrez-le avec VLC.'
              );
              return;
            } else {
              setFfmpegAvailable(false);
              setLoadingStage('error');
              setErrorMessage(
                'Le décodeur vidéo local (FFmpeg) est absent de cette version bureau. Mettez à jour Pivot Windows pour lire les MKV/H.265/10-bit/AC3/DTS directement, ou ouvrez la vidéo avec VLC.'
              );
              return;
            }
          }
        } catch (desktopErr) {
          setLoadingStage('error');
          setErrorMessage(
            desktopErr instanceof Error
              ? desktopErr.message
              : 'Impossible d’accéder au moteur vidéo local sur Windows. Mettez à jour Pivot Windows ou ouvrez la vidéo avec VLC.'
          );
          return;
        }
      }

      // 2) Reuse existing server session if already uploaded
      if (serverSessionIdRef.current) {
        setEngine('server-ffmpeg');
        setSeekOffsetSec(0);
        setCurrentTime(0);
        setStreamSrc(
          buildServerStreamUrl(serverSessionIdRef.current, 0, audioTrackPos, quality, effectiveMode)
        );
        setLoadingStage('buffering');
        return;
      }

      // 0) Embedded native Android LibVLC player (zero-copy 7+ GB MKV/H.265/10-bit/AC3/DTS/TrueHD)
      if (isNativeAndroid && (entry.devicePath || entry.deviceUri) && !nativeLibvlcMissingRef.current) {
        const res = await openVideoWithNativePlayer({
          filePath: entry.devicePath,
          fileUri: entry.deviceUri,
          title: entry.name,
          mimeType: getSafeVideoMime(entry.name, entry.mimeType),
        });
        if (res.opened) {
          setNativeLibvlcLaunched(true);
          setNativeLibvlcMissing(false);
          nativeLibvlcErrorRef.current = null;
          setLoadingStage('idle');
          setErrorMessage(null);
          return;
        }
        if (res.reason === 'unimplemented') {
          nativeLibvlcMissingRef.current = true;
          setNativeLibvlcMissing(true);
        } else if (res.reason === 'error' && res.message) {
          nativeLibvlcErrorRef.current = res.message;
        }
      }

      // 3) Guard oversized files before probing/uploading to the web server (2 GiB cap)
      const knownFileSize = Math.max(entry.size || 0, bytes.byteLength || 0);
      if (knownFileSize > MAX_SERVER_UPLOAD_BYTES) {
        setFfmpegAvailable(false);
        setLoadingStage('error');
        setErrorMessage(
          isNativeAndroid
            ? nativeLibvlcErrorRef.current
              ? `Le lecteur intégré LibVLC a échoué : ${nativeLibvlcErrorRef.current}`
              : `Ce fichier (${formatBytes(knownFileSize)}) utilise un codec non pris en charge par le lecteur web Android (ex. AC3/DTS/10-bit). Installez la dernière version APK de Pivot (la mise à jour OTA seule ne suffit pas) pour activer LibVLC, ou ouvrez-le avec VLC.`
            : `Fichier trop volumineux (${formatBytes(knownFileSize)}) pour le transcodage serveur (limite 2 Go). Ouvrez-le avec VLC ou l’application bureau Pivot.`
        );
        return;
      }

      // 4) Server FFmpeg session (supports MKV, AVI, H.265, 10-bit -> H.264 8-bit yuv420p + AAC)
      const unavailableMsg = isNativeAndroid
        ? 'Ce format vidéo (MKV/H.265/audio AC3 ou DTS) nécessite le lecteur intégré LibVLC. Mettez à jour l’APK Pivot ou ouvrez la vidéo avec VLC.'
        : 'Le décodeur universel (MKV/H.265/10-bit) n’est pas disponible sur cet appareil. Utilisez le bouton « Ouvrir en externe (VLC) ».';

      setLoadingStage('probing');
      try {
        const capRes = await fetch('/api/video/capabilities');
        if (!capRes.ok) {
          setFfmpegAvailable(false);
          throw new Error(unavailableMsg);
        }
        let caps: { ffmpeg?: boolean; ffprobe?: boolean };
        try {
          caps = await parseJsonResponse<{ ffmpeg?: boolean; ffprobe?: boolean }>(
            capRes,
            unavailableMsg
          );
        } catch {
          setFfmpegAvailable(false);
          throw new Error(unavailableMsg);
        }
        const hasServerFfmpeg = Boolean(caps.ffmpeg && caps.ffprobe);
        setFfmpegAvailable(hasServerFfmpeg);
        if (!hasServerFfmpeg) {
          throw new Error(unavailableMsg);
        }

        // Prepare binary payload without duplicating full Uint8Array
        let payload: Blob;
        if (bytes.byteLength > 0) {
          payload = new Blob([bytes as BlobPart], {
            type: getSafeVideoMime(entry.name, entry.mimeType),
          });
        } else if (nativeDirectUrl) {
          const fetchRes = await fetch(nativeDirectUrl);
          if (!fetchRes.ok) {
            throw new Error('Impossible de lire le fichier vidéo source.');
          }
          payload = await fetchRes.blob();
          if (payload.size > MAX_SERVER_UPLOAD_BYTES) {
            throw new Error(
              `Fichier trop volumineux (${formatBytes(payload.size)}) pour le transcodage serveur (limite 2 Go). Ouvrez-le avec VLC.`
            );
          }
        } else {
          throw new Error('Source vidéo introuvable.');
        }

        setLoadingStage('uploading');
        setUploadPercent(0);

        const sessionResp = await new Promise<{
          sessionId: string;
          probe: VideoProbeInfo;
        }>((resolve, reject) => {
          const xhr = new XMLHttpRequest();
          uploadXhrRef.current = xhr;
          xhr.open('POST', `/api/video/sessions?name=${encodeURIComponent(entry.name)}`);
          xhr.setRequestHeader('Content-Type', 'application/octet-stream');
          xhr.upload.onprogress = (ev) => {
            if (ev.lengthComputable && ev.total > 0) {
              setUploadPercent(Math.min(99, Math.round((ev.loaded / ev.total) * 100)));
            }
          };
          xhr.onload = () => {
            uploadXhrRef.current = null;
            if (xhr.status >= 200 && xhr.status < 300) {
              try {
                const raw = xhr.responseText || '';
                if (!raw || raw.trimStart().startsWith('<')) {
                  reject(new Error(unavailableMsg));
                  return;
                }
                resolve(JSON.parse(raw));
              } catch {
                reject(new Error('Réponse invalide du moteur vidéo.'));
              }
            } else {
              let msg = 'Erreur lors de la préparation de la vidéo.';
              try {
                const raw = xhr.responseText || '';
                if (raw && !raw.trimStart().startsWith('<')) {
                  const body = JSON.parse(raw) as { error?: string };
                  if (body.error) msg = body.error;
                }
              } catch {
                // Keep default message
              }
              reject(new Error(msg));
            }
          };
          xhr.onerror = () => {
            uploadXhrRef.current = null;
            reject(new Error('Connexion interrompue pendant la préparation vidéo.'));
          };
          xhr.onabort = () => {
            uploadXhrRef.current = null;
            reject(new Error('__ABORTED__'));
          };
          xhr.send(payload);
        });

        serverSessionIdRef.current = sessionResp.sessionId;
        setServerSessionId(sessionResp.sessionId);
        setProbe(sessionResp.probe);
        setEngine('server-ffmpeg');
        setSeekOffsetSec(0);
        setCurrentTime(0);
        setUploadPercent(100);
        setStreamSrc(
          buildServerStreamUrl(
            sessionResp.sessionId,
            0,
            audioTrackPos,
            quality,
            effectiveMode
          )
        );
        setLoadingStage('buffering');
      } catch (err) {
        if (err instanceof Error && err.message === '__ABORTED__') return;
        setLoadingStage('error');
        setErrorMessage(
          err instanceof Error
            ? err.message
            : 'Impossible de lire ce format vidéo dans le lecteur intégré.'
        );
      }
    },
    [
      audioTrackPos,
      buildServerStreamUrl,
      bytes,
      entry.devicePath,
      entry.mimeType,
      entry.name,
      entry.size,
      isDesktopBridgeFile,
      isNativeAndroid,
      nativeDirectUrl,
      quality,
      streamMode,
    ]
  );

  // Initial source selection
  useEffect(() => {
    setProbe(null);
    setServerSessionId(null);
    setSeekOffsetSec(0);
    setCurrentTime(0);
    setNativeDuration(0);
    setErrorMessage(null);
    setAudioTrackPos(0);
    setSelectedSubPos(null);
    setNativeLibvlcLaunched(false);
    setNativeLibvlcMissing(false);
    nativeLibvlcMissingRef.current = false;
    nativeLibvlcErrorRef.current = null;
    pendingAutoPlayRef.current = true;

    if (isNativeLibVlcPreferred) {
      void (async () => {
        const res = await openVideoWithNativePlayer({
          filePath: entry.devicePath,
          fileUri: entry.deviceUri,
          title: entry.name,
          mimeType: getSafeVideoMime(entry.name, entry.mimeType),
        });
        if (res.opened) {
          setNativeLibvlcLaunched(true);
          setLoadingStage('idle');
          return;
        }
        if (res.reason === 'unimplemented') {
          nativeLibvlcMissingRef.current = true;
          setNativeLibvlcMissing(true);
        } else if (res.reason === 'error' && res.message) {
          nativeLibvlcErrorRef.current = res.message;
        }
        if (nativeDirectUrl) {
          setEngine('native');
          setStreamSrc(nativeDirectUrl);
          setLoadingStage('buffering');
        } else {
          void startTranscodeEngine('auto');
        }
      })();
      return;
    }

    if (shouldPreferTranscode) {
      void startTranscodeEngine('auto');
    } else if (nativeDirectUrl) {
      setEngine('native');
      setStreamSrc(nativeDirectUrl);
      setLoadingStage('buffering');
    } else {
      void startTranscodeEngine('auto');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entry.id]);

  // Auto-hide controls after inactivity while playing
  const pokeControls = useCallback(() => {
    setShowControls(true);
    if (controlsTimerRef.current) window.clearTimeout(controlsTimerRef.current);
    controlsTimerRef.current = window.setTimeout(() => {
      if (playing && !settingsOpen) {
        setShowControls(false);
      }
    }, 2800);
  }, [playing, settingsOpen]);

  useEffect(() => {
    if (!playing || settingsOpen) {
      setShowControls(true);
      if (controlsTimerRef.current) window.clearTimeout(controlsTimerRef.current);
    } else {
      pokeControls();
    }
  }, [playing, settingsOpen, pokeControls]);

  const applyStreamReload = useCallback(
    (nextStart: number, nextAudio: number, nextQuality: QualityOption, nextMode: StreamMode) => {
      const clampedStart =
        totalDuration > 0 ? Math.max(0, Math.min(totalDuration - 0.5, nextStart)) : Math.max(0, nextStart);
      pendingAutoPlayRef.current = true;
      setSeekOffsetSec(clampedStart);
      setCurrentTime(0);
      setLoadingStage('buffering');
      if (engine === 'desktop-ffmpeg') {
        setStreamSrc(buildDesktopStreamUrl(clampedStart, nextAudio, nextQuality, nextMode));
      } else if (engine === 'server-ffmpeg' && serverSessionIdRef.current) {
        setStreamSrc(
          buildServerStreamUrl(serverSessionIdRef.current, clampedStart, nextAudio, nextQuality, nextMode)
        );
      }
    },
    [buildDesktopStreamUrl, buildServerStreamUrl, engine, totalDuration]
  );

  const handleTogglePlay = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) {
      void v.play().catch(() => {});
    } else {
      v.pause();
    }
    pokeControls();
  }, [pokeControls]);

  const handleSeekTo = useCallback(
    (targetSec: number) => {
      const v = videoRef.current;
      const clamped =
        totalDuration > 0 ? Math.max(0, Math.min(totalDuration, targetSec)) : Math.max(0, targetSec);
      if (engine === 'native' && v) {
        v.currentTime = clamped;
        setCurrentTime(clamped);
      } else if (engine === 'desktop-ffmpeg' || engine === 'server-ffmpeg') {
        applyStreamReload(clamped, audioTrackPos, quality, streamMode);
      }
      setSeekingPreview(null);
      pokeControls();
    },
    [applyStreamReload, audioTrackPos, engine, pokeControls, quality, streamMode, totalDuration]
  );

  const handleSkip = useCallback(
    (deltaSec: number) => {
      const base = engine === 'native' ? currentTime : seekOffsetSec + currentTime;
      handleSeekTo(base + deltaSec);
    },
    [currentTime, engine, handleSeekTo, seekOffsetSec]
  );

  const handleVolumeChange = useCallback((nextVol: number) => {
    const clamped = Math.max(0, Math.min(1, nextVol));
    setVolume(clamped);
    setMuted(clamped === 0);
    if (videoRef.current) {
      videoRef.current.volume = clamped;
      videoRef.current.muted = clamped === 0;
    }
  }, []);

  const handleToggleMute = useCallback(() => {
    const v = videoRef.current;
    const nextMuted = !muted;
    setMuted(nextMuted);
    if (v) v.muted = nextMuted;
  }, [muted]);

  const handleChangeSpeed = useCallback((rate: number) => {
    setPlaybackRate(rate);
    if (videoRef.current) videoRef.current.playbackRate = rate;
  }, []);

  const handleToggleFullscreen = useCallback(async () => {
    const el = containerRef.current;
    if (!el) return;
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await el.requestFullscreen();
      }
    } catch {
      const v = videoRef.current as (HTMLVideoElement & { webkitEnterFullscreen?: () => void }) | null;
      v?.webkitEnterFullscreen?.();
    }
  }, []);

  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const handleTogglePiP = useCallback(async () => {
    const v = videoRef.current as
      | (HTMLVideoElement & {
          requestPictureInPicture?: () => Promise<unknown>;
        })
      | null;
    if (!v) return;
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else {
        await v.requestPictureInPicture?.();
      }
    } catch {
      // Unsupported browser or denied
    }
  }, []);

  const handleOpenExternal = useCallback(async () => {
    setExternalLaunchMsg(null);
    try {
      const res = await openFileWithExternalProgram({
        fileName: entry.name,
        bytes,
        filePath: entry.devicePath,
        fileUri: entry.deviceUri,
        mimeType: getSafeVideoMime(entry.name, entry.mimeType),
        action: 'openWith',
        chooserTitle: 'Ouvrir la vidéo (VLC / Lecteur externe)',
      });
      if (res.mode === 'unsupported') {
        setExternalLaunchMsg('Téléchargez la vidéo pour l’ouvrir avec VLC ou MPV.');
      } else if (res.mode === 'desktop-open-with' || res.mode === 'desktop-open') {
        setExternalLaunchMsg('Lecteur externe ouvert.');
      } else if (res.mode === 'android') {
        setExternalLaunchMsg('Sélecteur vidéo Android ouvert.');
      }
    } catch {
      setExternalLaunchMsg('Impossible d’ouvrir le lecteur externe.');
    }
  }, [bytes, entry.devicePath, entry.deviceUri, entry.mimeType, entry.name]);

  const handleOpenApkReleases = useCallback(async () => {
    if (isNativeAndroid && PivotDeviceSync.openExternalUri) {
      try {
        await PivotDeviceSync.openExternalUri({ url: LATEST_APK_RELEASE_URL });
        return;
      } catch {
        // Fall through to anchor click
      }
    }
    const a = document.createElement('a');
    a.href = LATEST_APK_RELEASE_URL;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    document.body.appendChild(a);
    a.click();
    a.remove();
  }, [isNativeAndroid]);

  const handleLocalSubtitleUpload = useCallback(
    async (event: React.ChangeEvent<HTMLInputElement>) => {
      const file = event.target.files?.[0];
      event.target.value = '';
      if (!file) return;
      try {
        const rawText = await file.text();
        const vtt = srtToWebVtt(rawText);
        if (localSubUrlRef.current) URL.revokeObjectURL(localSubUrlRef.current);
        const url = URL.createObjectURL(new Blob([vtt], { type: 'text/vtt;charset=utf-8' }));
        localSubUrlRef.current = url;
        setLocalSubUrl(url);
        setLocalSubLabel(file.name);
        setSelectedSubPos('local');
        setSettingsOpen(false);
      } catch {
        setErrorMessage('Impossible de lire le fichier de sous-titres (.srt / .vtt).');
      }
    },
    []
  );

  const activeSubtitleUrl = useMemo(() => {
    if (selectedSubPos === 'local') return localSubUrl;
    if (typeof selectedSubPos !== 'number') return '';
    if (engine === 'desktop-ffmpeg' && entry.devicePath) {
      return `/__pivot_desktop/video/subtitles?path=${encodeURIComponent(
        entry.devicePath
      )}&subPos=${selectedSubPos}`;
    }
    if (engine === 'server-ffmpeg' && serverSessionId) {
      return `/api/video/sessions/${encodeURIComponent(serverSessionId)}/subtitles/${selectedSubPos}`;
    }
    return '';
  }, [engine, entry.devicePath, localSubUrl, selectedSubPos, serverSessionId]);

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.code === 'Space' || e.key.toLowerCase() === 'k') {
        e.preventDefault();
        handleTogglePlay();
      } else if (e.key === 'ArrowLeft' || e.key.toLowerCase() === 'j') {
        e.preventDefault();
        handleSkip(-10);
      } else if (e.key === 'ArrowRight' || e.key.toLowerCase() === 'l') {
        e.preventDefault();
        handleSkip(10);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        handleVolumeChange(volume + 0.1);
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        handleVolumeChange(volume - 0.1);
      } else if (e.key.toLowerCase() === 'm') {
        e.preventDefault();
        handleToggleMute();
      } else if (e.key.toLowerCase() === 'f') {
        e.preventDefault();
        void handleToggleFullscreen();
      } else if (e.key.toLowerCase() === 'c') {
        e.preventDefault();
        setVideoFit((prev) => (prev === 'contain' ? 'cover' : 'contain'));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    handleSkip,
    handleToggleFullscreen,
    handleToggleMute,
    handleTogglePlay,
    handleVolumeChange,
    volume,
  ]);

  const specItems = useMemo(() => {
    const items: string[] = [formatContainerLabel(entry.name, probe?.container)];
    if (probe?.videoCodec) items.push(formatCodecLabel(probe.videoCodec));
    if (probe?.bitDepth) items.push(`${probe.bitDepth}-bit`);
    if (probe?.isHdr) items.push('HDR');
    if (probe?.width && probe?.height) items.push(`${probe.width}×${probe.height}`);
    if (probe?.fps) items.push(`${probe.fps} fps`);
    if (!probe && entry.size > 0) items.push(formatBytes(entry.size));
    return items;
  }, [entry.name, entry.size, probe]);

  const engineModeLabel =
    engine === 'native'
      ? 'Lecture directe'
      : streamMode === 'remux' || (streamMode === 'auto' && probe?.canRemux && quality === 'original')
      ? 'Remux rapide'
      : 'Transcodage H.264 8-bit';

  const progressPercent = totalDuration > 0 ? Math.min(100, Math.max(0, (displayedTime / totalDuration) * 100)) : 0;
  const textSubtitleTracks = useMemo(
    () => (probe?.subtitleTracks || []).filter((t) => t.isText),
    [probe?.subtitleTracks]
  );

  return (
    <div className="space-y-3">
      {/* Main Cinema Stage */}
      <div
        ref={containerRef}
        onMouseMove={pokeControls}
        onTouchStart={pokeControls}
        className={`relative w-full overflow-hidden rounded-2xl bg-black shadow-2xl ring-1 ring-white/10 select-none ${
          isFullscreen
            ? 'flex items-center justify-center h-screen rounded-none'
            : loadingStage === 'error'
            ? 'min-h-[250px] max-h-[68vh] flex items-center justify-center'
            : 'aspect-video min-h-[220px] max-h-[68vh]'
        }`}
      >
        {streamSrc && loadingStage !== 'error' && (
          <video
            ref={videoRef}
            key={streamSrc}
            src={streamSrc}
            playsInline
            autoPlay={pendingAutoPlayRef.current}
            preload="auto"
            onClick={handleTogglePlay}
            onDoubleClick={() => void handleToggleFullscreen()}
            onLoadedMetadata={(e) => {
              const v = e.currentTarget;
              v.volume = volume;
              v.muted = muted;
              v.playbackRate = playbackRate;
              if (engine === 'native' && Number.isFinite(v.duration) && v.duration > 0) {
                setNativeDuration(v.duration);
              }
              setLoadingStage('idle');
            }}
            onCanPlay={() => {
              setLoadingStage('idle');
              if (pendingAutoPlayRef.current) {
                void videoRef.current?.play().catch(() => {});
              }
            }}
            onWaiting={() => setLoadingStage('buffering')}
            onPlaying={() => {
              setPlaying(true);
              setLoadingStage('idle');
            }}
            onPause={() => setPlaying(false)}
            onEnded={() => setPlaying(false)}
            onTimeUpdate={(e) => {
              setCurrentTime(e.currentTarget.currentTime);
            }}
            onError={() => {
              if (engine === 'native') {
                // Seamless fallback to universal FFmpeg engine for H.265 / 10-bit / MKV / AVI / AC3
                void startTranscodeEngine('transcode');
              } else if (streamMode !== 'transcode') {
                // Retry with full H.264 8-bit transcode if remux failed
                setStreamMode('transcode');
                applyStreamReload(seekOffsetSec, audioTrackPos, quality, 'transcode');
              } else {
                setLoadingStage('error');
                setErrorMessage(
                  'Le flux vidéo n’a pas pu être décodé. Essayez le mode externe (VLC) ou une qualité inférieure.'
                );
              }
            }}
            className={`w-full h-full cursor-pointer transition-transform duration-200 ${
              videoFit === 'cover' ? 'object-cover' : 'object-contain'
            }`}
          >
            {activeSubtitleUrl && (
              <track
                key={activeSubtitleUrl}
                kind="subtitles"
                src={activeSubtitleUrl}
                srcLang="fr"
                label={selectedSubPos === 'local' ? localSubLabel : 'Sous-titres'}
                default
              />
            )}
          </video>
        )}

        {/* Loading / Preparing Overlay */}
        {(loadingStage === 'probing' || loadingStage === 'uploading' || loadingStage === 'buffering') && (
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center bg-black/55 backdrop-blur-[2px] px-4 text-center">
            <Loader2 className="w-8 h-8 text-sky-400 animate-spin mb-2.5" />
            <p className="text-sm font-semibold text-white">
              {loadingStage === 'probing'
                ? 'Analyse du conteneur et des codecs…'
                : loadingStage === 'uploading'
                ? `Préparation du flux haute compatibilité… ${uploadPercent}%`
                : 'Chargement du flux vidéo…'}
            </p>
            {loadingStage === 'uploading' && (
              <div className="w-56 max-w-[80%] h-1.5 rounded-full bg-white/20 overflow-hidden mt-3">
                <div
                  className="h-full w-full bg-sky-400 transition-transform duration-150 ease-out"
                  style={{
                    transform: `scaleX(${Math.max(0.03, uploadPercent / 100)})`,
                    transformOrigin: 'left',
                  }}
                />
              </div>
            )}
            <p className="text-xs text-slate-300 mt-2">
              Supporte MKV · MP4 · AVI · H.264 · H.265 · 8-bit &amp; 10-bit
            </p>
          </div>
        )}

        {/* Embedded Native LibVLC Launched State */}
        {nativeLibvlcLaunched && loadingStage !== 'error' && (
          <div className="relative z-20 w-full flex flex-col items-center justify-center bg-slate-950/95 px-5 py-8 text-center gap-3">
            <div className="w-12 h-12 rounded-full bg-sky-600/20 ring-1 ring-sky-500/40 flex items-center justify-center text-sky-400">
              <Play className="w-6 h-6 fill-sky-400 translate-x-0.5" />
            </div>
            <p className="text-sm font-semibold text-white">
              Lecteur vidéo Pivot ouvert
            </p>
            <p className="text-xs text-slate-400 max-w-sm">
              Lecture matérielle/logicielle directe (MKV, H.265, 10-bit, audio AC3/DTS &amp; sous-titres).
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => void startTranscodeEngine('auto')}
                className="h-9 px-3.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap"
              >
                <Play className="w-3.5 h-3.5 fill-white" />
                Lire à nouveau
              </button>
              <button
                type="button"
                onClick={() => void handleOpenExternal()}
                className="h-9 px-3.5 rounded-lg bg-white/15 hover:bg-white/25 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                Ouvrir en externe (VLC)
              </button>
            </div>
          </div>
        )}

        {/* Error Overlay */}
        {loadingStage === 'error' && (
          <div className="relative z-20 w-full flex flex-col items-center justify-center bg-slate-950/95 px-5 py-6 text-center gap-3">
            <AlertTriangle className="w-8 h-8 text-amber-400 shrink-0" />
            <p className="text-sm font-semibold text-white max-w-md leading-snug">
              {errorMessage || 'Lecture impossible dans le navigateur.'}
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              {isNativeAndroid && (entry.devicePath || entry.deviceUri) && !nativeLibvlcMissing && (
                <button
                  type="button"
                  onClick={() => void startTranscodeEngine('auto')}
                  className="h-9 px-3.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap"
                >
                  <Play className="w-3.5 h-3.5 fill-white" />
                  Lire dans Pivot
                </button>
              )}
              {isNativeAndroid && nativeLibvlcMissing && (
                <button
                  type="button"
                  onClick={() => void handleOpenApkReleases()}
                  className="h-9 px-3.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5" />
                  Télécharger l’APK (LibVLC)
                </button>
              )}
              <button
                type="button"
                onClick={() => void handleOpenExternal()}
                className={`h-9 px-3.5 rounded-lg text-white text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                  isNativeAndroid
                    ? 'bg-white/15 hover:bg-white/25'
                    : 'bg-sky-600 hover:bg-sky-500'
                }`}
              >
                <ExternalLink className="w-3.5 h-3.5" />
                Ouvrir en externe (VLC)
              </button>
              {ffmpegAvailable !== false && !exceedsServerUploadLimit ? (
                <button
                  type="button"
                  onClick={() => void startTranscodeEngine('transcode')}
                  className="h-9 px-3.5 rounded-lg bg-white/15 hover:bg-white/25 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Forcer H.264 8-bit
                </button>
              ) : nativeDirectUrl ? (
                <button
                  type="button"
                  onClick={() => {
                    setErrorMessage(null);
                    setEngine('native');
                    setStreamSrc(nativeDirectUrl);
                    setLoadingStage('buffering');
                  }}
                  className="h-9 px-3.5 rounded-lg bg-white/15 hover:bg-white/25 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Réessayer
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => onDownload(entry, bytes)}
                className="h-9 px-3.5 rounded-lg bg-white/10 hover:bg-white/20 text-slate-200 text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                Télécharger
              </button>
            </div>
          </div>
        )}

        {/* Center Play Indicator when paused */}
        {!playing && !nativeLibvlcLaunched && loadingStage === 'idle' && streamSrc && (
          <button
            type="button"
            onClick={handleTogglePlay}
            aria-label="Lire la vidéo"
            className="absolute inset-0 m-auto w-16 h-16 rounded-full bg-white/20 hover:bg-white/30 backdrop-blur-md text-white flex items-center justify-center transition-transform active:scale-95 ring-1 ring-white/30"
          >
            <Play className="w-7 h-7 fill-white translate-x-0.5" />
          </button>
        )}

        {/* Controls HUD */}
        {loadingStage !== 'error' && !nativeLibvlcLaunched && (
        <div
          className={`absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 via-black/55 to-transparent px-3 sm:px-4 pt-10 pb-3 transition-opacity duration-200 ${
            showControls || !playing || settingsOpen ? 'opacity-100' : 'opacity-0 pointer-events-none'
          }`}
        >
          {/* Timeline scrubber */}
          <div className="flex items-center gap-2.5 mb-2">
            <span className="text-[11px] font-medium text-white/90 tabular-nums shrink-0 w-11 text-right">
              {formatTimecode(displayedTime)}
            </span>
            <input
              type="range"
              min={0}
              max={totalDuration > 0 ? totalDuration : 100}
              step={0.1}
              value={totalDuration > 0 ? Math.min(totalDuration, displayedTime) : 0}
              disabled={totalDuration <= 0}
              aria-label="Position de lecture"
              onChange={(e) => setSeekingPreview(Number(e.target.value))}
              onMouseUp={(e) => handleSeekTo(Number(e.currentTarget.value))}
              onTouchEnd={(e) => handleSeekTo(Number(e.currentTarget.value))}
              onKeyUp={(e) => handleSeekTo(Number(e.currentTarget.value))}
              style={{ '--pivot-progress': `${progressPercent}%` } as React.CSSProperties}
              className="pivot-cinema-range flex-1 min-w-0"
            />
            <span className="text-[11px] font-medium text-white/75 tabular-nums shrink-0 w-11">
              {totalDuration > 0 ? formatTimecode(totalDuration) : '--:--'}
            </span>
          </div>

          {/* Action Row */}
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1 sm:gap-1.5 min-w-0">
              <button
                type="button"
                onClick={handleTogglePlay}
                aria-label={playing ? 'Pause' : 'Lecture'}
                className="w-9 h-9 rounded-lg text-white hover:bg-white/15 flex items-center justify-center transition-colors shrink-0"
              >
                {playing ? <Pause className="w-4 h-4 fill-white" /> : <Play className="w-4 h-4 fill-white" />}
              </button>
              <button
                type="button"
                onClick={() => handleSkip(-10)}
                aria-label="Reculer de 10 secondes"
                title="-10 s"
                className="w-8 h-8 rounded-lg text-white/90 hover:bg-white/15 flex items-center justify-center transition-colors shrink-0"
              >
                <RotateCcw className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => handleSkip(10)}
                aria-label="Avancer de 10 secondes"
                title="+10 s"
                className="w-8 h-8 rounded-lg text-white/90 hover:bg-white/15 flex items-center justify-center transition-colors shrink-0"
              >
                <RotateCw className="w-4 h-4" />
              </button>

              <div className="hidden sm:flex items-center gap-1.5 pl-1">
                <button
                  type="button"
                  onClick={handleToggleMute}
                  aria-label={muted ? 'Activer le son' : 'Couper le son'}
                  className="w-8 h-8 rounded-lg text-white/90 hover:bg-white/15 flex items-center justify-center transition-colors"
                >
                  {muted || volume === 0 ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
                </button>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={muted ? 0 : volume}
                  aria-label="Volume"
                  onChange={(e) => handleVolumeChange(Number(e.target.value))}
                  style={{ '--pivot-progress': `${(muted ? 0 : volume) * 100}%` } as React.CSSProperties}
                  className="pivot-cinema-range w-20"
                />
              </div>
            </div>

            <div className="flex items-center gap-1 shrink-0 relative">
              <button
                type="button"
                onClick={() => subtitleInputRef.current?.click()}
                aria-label="Charger des sous-titres SRT ou VTT"
                title="Ajouter sous-titres (.srt / .vtt)"
                className={`w-8 h-8 rounded-lg flex items-center justify-center transition-colors ${
                  selectedSubPos !== null ? 'bg-sky-500/80 text-white' : 'text-white/90 hover:bg-white/15'
                }`}
              >
                <Captions className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setSettingsOpen((prev) => !prev)}
                aria-label="Réglages vidéo"
                title="Réglages vidéo"
                className={`w-8 h-8 rounded-lg flex items-center justify-center transition-colors ${
                  settingsOpen ? 'bg-white/25 text-white' : 'text-white/90 hover:bg-white/15'
                }`}
              >
                <Settings2 className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => void handleTogglePiP()}
                aria-label="Image dans l'image"
                title="Picture-in-Picture"
                className="hidden sm:flex w-8 h-8 rounded-lg text-white/90 hover:bg-white/15 items-center justify-center transition-colors"
              >
                <PictureInPicture2 className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => void handleToggleFullscreen()}
                aria-label={isFullscreen ? 'Quitter le plein écran' : 'Plein écran'}
                title="Plein écran (F)"
                className="w-8 h-8 rounded-lg text-white/90 hover:bg-white/15 flex items-center justify-center transition-colors"
              >
                {isFullscreen ? <Minimize className="w-4 h-4" /> : <Maximize className="w-4 h-4" />}
              </button>

              {/* Floating settings drawer */}
              {settingsOpen && (
                <div className="absolute right-0 bottom-11 w-64 rounded-xl bg-slate-950/95 backdrop-blur-md border border-white/15 p-3 shadow-2xl text-xs text-slate-100 space-y-3 z-30">
                  <div className="space-y-1.5">
                    <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-400">
                      <SlidersHorizontal className="w-3.5 h-3.5" />
                      Vitesse
                    </div>
                    <div className="grid grid-cols-6 gap-1">
                      {[0.5, 0.75, 1, 1.25, 1.5, 2].map((r) => (
                        <button
                          key={r}
                          type="button"
                          onClick={() => handleChangeSpeed(r)}
                          className={`h-7 rounded-md font-medium tabular-nums transition-colors ${
                            playbackRate === r
                              ? 'bg-sky-600 text-white'
                              : 'bg-white/8 text-slate-200 hover:bg-white/15'
                          }`}
                        >
                          {r}×
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <div className="text-[11px] font-semibold text-slate-400">Qualité</div>
                    <div className="grid grid-cols-4 gap-1">
                      {(['original', '1080p', '720p', '480p'] as QualityOption[]).map((q) => (
                        <button
                          key={q}
                          type="button"
                          onClick={() => {
                            setQuality(q);
                            if (engine === 'native' && q !== 'original') {
                              void startTranscodeEngine('transcode');
                            } else if (engine !== 'native') {
                              applyStreamReload(
                                seekOffsetSec + currentTime,
                                audioTrackPos,
                                q,
                                q === 'original' ? streamMode : 'transcode'
                              );
                            }
                          }}
                          className={`h-7 rounded-md font-medium transition-colors ${
                            quality === q
                              ? 'bg-sky-600 text-white'
                              : 'bg-white/8 text-slate-200 hover:bg-white/15'
                          }`}
                        >
                          {q === 'original' ? 'Auto' : q}
                        </button>
                      ))}
                    </div>
                  </div>

                  {probe && probe.audioTracks.length > 1 && (
                    <div className="space-y-1.5">
                      <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-400">
                        <Languages className="w-3.5 h-3.5" />
                        Piste audio
                      </div>
                      <select
                        value={audioTrackPos}
                        onChange={(e) => {
                          const nextPos = Number(e.target.value);
                          setAudioTrackPos(nextPos);
                          applyStreamReload(seekOffsetSec + currentTime, nextPos, quality, streamMode);
                        }}
                        className="w-full h-8 rounded-lg bg-white/10 border border-white/15 px-2 text-xs text-white focus:outline-none"
                      >
                        {probe.audioTracks.map((tr) => (
                          <option key={tr.audioPos} value={tr.audioPos} className="bg-slate-900">
                            {formatTrackLabel(tr, tr.audioPos)}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  <div className="space-y-1.5">
                    <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-400">
                      <Captions className="w-3.5 h-3.5" />
                      Sous-titres
                    </div>
                    <div className="flex flex-col gap-1">
                      <button
                        type="button"
                        onClick={() => setSelectedSubPos(null)}
                        className={`h-7 px-2 rounded-md text-left transition-colors ${
                          selectedSubPos === null ? 'bg-sky-600 text-white' : 'bg-white/8 hover:bg-white/15'
                        }`}
                      >
                        Désactivés
                      </button>
                      {textSubtitleTracks.map((tr) => (
                        <button
                          key={tr.subPos}
                          type="button"
                          onClick={() => setSelectedSubPos(tr.subPos)}
                          className={`h-7 px-2 rounded-md text-left truncate transition-colors ${
                            selectedSubPos === tr.subPos ? 'bg-sky-600 text-white' : 'bg-white/8 hover:bg-white/15'
                          }`}
                        >
                          {formatTrackLabel(tr, tr.subPos)}
                        </button>
                      ))}
                      {localSubUrl && (
                        <button
                          type="button"
                          onClick={() => setSelectedSubPos('local')}
                          className={`h-7 px-2 rounded-md text-left truncate transition-colors ${
                            selectedSubPos === 'local' ? 'bg-sky-600 text-white' : 'bg-white/8 hover:bg-white/15'
                          }`}
                        >
                          {localSubLabel || 'Sous-titre importé'}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => subtitleInputRef.current?.click()}
                        className="h-7 px-2 rounded-md bg-white/8 hover:bg-white/15 text-sky-300 flex items-center gap-1.5"
                      >
                        <Upload className="w-3 h-3" />
                        Importer (.srt / .vtt)
                      </button>
                    </div>
                  </div>

                  <div className="pt-1 border-t border-white/10 flex items-center justify-between gap-2">
                    <span className="text-[11px] text-slate-400">Cadrage</span>
                    <button
                      type="button"
                      onClick={() => setVideoFit((p) => (p === 'contain' ? 'cover' : 'contain'))}
                      className="h-7 px-2.5 rounded-md bg-white/10 hover:bg-white/20 text-[11px] font-medium"
                    >
                      {videoFit === 'contain' ? 'Ajuster' : 'Remplir'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
        )}

        <input
          ref={subtitleInputRef}
          type="file"
          accept=".srt,.vtt,text/vtt"
          onChange={(e) => void handleLocalSubtitleUpload(e)}
          className="hidden"
        />
      </div>

      {/* Minimal unboxed cinema metadata bar + compatible mode toggle */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-1">
        <div className="min-w-0 space-y-0.5">
          <p className="text-xs font-medium text-slate-200 tabular-nums truncate">
            {specItems.join(' · ')}
          </p>
          <p className="text-[11px] text-slate-400">
            {nativeLibvlcLaunched
              ? 'Lecteur intégré LibVLC'
              : engineModeLabel}
            {!isNativeAndroid && ffmpegAvailable === false ? ' · Décodeur serveur absent' : ''}
            {isNativeAndroid && nativeLibvlcMissing ? ' · Mise à jour APK requise pour LibVLC' : ''}
            {externalLaunchMsg ? ` · ${externalLaunchMsg}` : ''}
          </p>
        </div>

        {loadingStage !== 'error' && !nativeLibvlcLaunched && (
          <div className="flex items-center gap-2 shrink-0 flex-wrap">
            {engine === 'native' ? (
              !exceedsServerUploadLimit && (
                <button
                  type="button"
                  onClick={() => void startTranscodeEngine('transcode')}
                  className="h-8 px-3 rounded-lg bg-white/10 hover:bg-white/18 text-slate-100 text-xs font-medium transition-colors whitespace-nowrap shrink-0"
                >
                  Mode compatible (H.264 8-bit)
                </button>
              )
            ) : (
              <button
                type="button"
                onClick={() => {
                  setStreamMode('transcode');
                  applyStreamReload(seekOffsetSec + currentTime, audioTrackPos, quality, 'transcode');
                }}
                className="h-8 px-3 rounded-lg bg-white/10 hover:bg-white/18 text-slate-100 text-xs font-medium transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Relancer H.264 8-bit
              </button>
            )}
            <button
              type="button"
              onClick={() => void handleOpenExternal()}
              className="h-8 px-3 rounded-lg bg-sky-600/90 hover:bg-sky-500 text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              Ouvrir en externe (VLC)
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
