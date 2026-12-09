import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Calendar,
  Captions,
  Check,
  ClipboardPaste,
  Copy,
  Disc3,
  Hash,
  ImagePlus,
  Loader2,
  Mic,
  Music,
  Pause,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Save,
  Search,
  ShieldCheck,
  Trash2,
  Type,
  Users,
} from 'lucide-react';
import type { AudioMetadata, FileEntry } from '../types/files';
import {
  formatBytes,
  formatDateRelative,
  getFileBlob,
  getNativeMediaUrl,
  renameAudioEntry,
  saveAudioMetadataBytesToEntry,
} from '../services/fileStore';
import {
  getDesktopAdminStatus,
  readDesktopFileBytes,
  readMobileFileBytes,
} from '../services/deviceSyncService';
import {
  coverBytesToDataUrl,
  createEmptyAudioMetadata,
  detectAudioCodec,
  detectImageMime,
  parseAudioMetadata,
  writeAudioMetadata,
} from '../services/audioMetadataEngine';
import { invalidateThumbnailCache } from '../services/thumbnailService';
import { FileThumbnail } from './FileThumbnail';

interface AudioEditorTabProps {
  audioFiles: FileEntry[];
  initialEntry?: FileEntry | null;
  onClearInitialEntry?: () => void;
  isDesktopApp: boolean;
  isNativeAndroid: boolean;
  allFilesAccess: boolean;
  onRequestAllFilesAccess: () => Promise<void> | void;
  onImportAudioFiles: (selectedFiles: File[]) => Promise<FileEntry | null>;
  onEntryUpdated: (updated: FileEntry, previousId?: string) => void;
  onNotify: (msg: string) => void;
}

type SaveStatus =
  | 'idle'
  | 'loading'
  | 'saving'
  | 'saved'
  | 'error'
  | 'permission_required'
  | 'readonly';

const CODEC_LABELS: Record<string, string> = {
  mp3: 'MP3',
  wav: 'WAV',
  flac: 'FLAC',
  m4a: 'M4A / AAC',
  aac: 'AAC',
  ogg: 'OGG Vorbis',
  opus: 'OPUS',
  aiff: 'AIFF',
  unknown: 'AUDIO',
};

const MAX_EDITABLE_AUDIO_BYTES = 140 * 1024 * 1024; // 140 MB
const AUDIO_TEXT_CLIPBOARD_KEY = 'pivot_audio_text_clipboard_v1';

const internalAudioClipboard: {
  coverArt: { mimeType: string; data: Uint8Array } | null;
  album: string;
  lyrics: string;
} = (() => {
  let album = '';
  let lyrics = '';
  try {
    const raw = window.localStorage.getItem(AUDIO_TEXT_CLIPBOARD_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as { album?: string; lyrics?: string };
      album = typeof parsed.album === 'string' ? parsed.album : '';
      lyrics = typeof parsed.lyrics === 'string' ? parsed.lyrics : '';
    }
  } catch {
    // Ignore storage read failure
  }
  return { coverArt: null, album, lyrics };
})();

function persistInternalAudioTextClipboard(): void {
  try {
    window.localStorage.setItem(
      AUDIO_TEXT_CLIPBOARD_KEY,
      JSON.stringify({
        album: internalAudioClipboard.album,
        lyrics: internalAudioClipboard.lyrics,
      })
    );
  } catch {
    // Ignore storage quota failure
  }
}

function buildTargetAudioFileName(currentFileName: string, titleValue: string): string {
  const cleanTitle = titleValue
    .replace(/[\\/:*?"<>|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleanTitle) return currentFileName;
  const dot = currentFileName.lastIndexOf('.');
  const ext = dot > 0 ? currentFileName.slice(dot) : '';
  if (ext && cleanTitle.toLowerCase().endsWith(ext.toLowerCase())) {
    return cleanTitle;
  }
  return `${cleanTitle}${ext}`;
}

async function normalizeCoverImageBytes(file: Blob): Promise<{
  data: Uint8Array;
  mimeType: string;
}> {
  const raw = new Uint8Array(await file.arrayBuffer());
  const detectedMime = detectImageMime(raw);
  // Keep reasonably sized JPEG/PNG directly if already under 700 KB
  if (raw.byteLength <= 700 * 1024 && (detectedMime === 'image/jpeg' || detectedMime === 'image/png')) {
    return { data: raw, mimeType: detectedMime };
  }

  // Otherwise resize & encode crisp JPEG up to 900px via canvas for universal audio tag compatibility
  try {
    const blobUrl = URL.createObjectURL(file);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Image invalide'));
        el.src = blobUrl;
      });
      const maxDim = 900;
      const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
      const w = Math.max(1, Math.round((img.width || maxDim) * scale));
      const h = Math.max(1, Math.round((img.height || maxDim) * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.drawImage(img, 0, 0, w, h);
        const outBlob = await new Promise<Blob | null>((resolve) =>
          canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.9)
        );
        if (outBlob) {
          return {
            data: new Uint8Array(await outBlob.arrayBuffer()),
            mimeType: 'image/jpeg',
          };
        }
      }
    } finally {
      URL.revokeObjectURL(blobUrl);
    }
  } catch {
    // Fallback to raw bytes if canvas resize fails
  }
  return { data: raw, mimeType: detectedMime };
}

async function writeTextToClipboardSafe(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback to execCommand below
    }
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

async function readTextFromClipboardSafe(): Promise<string | null> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.readText) {
    try {
      const txt = await navigator.clipboard.readText();
      if (typeof txt === 'string' && txt.length > 0) {
        return txt;
      }
    } catch {
      // Permission blocked or unsupported; caller falls back to internal clipboard
    }
  }
  return null;
}

async function coverToPngBlob(data: Uint8Array, mimeType: string): Promise<Blob | null> {
  const srcBlob = new Blob([new Uint8Array(data)], { type: mimeType || 'image/jpeg' });
  if (mimeType === 'image/png') return srcBlob;
  try {
    const blobUrl = URL.createObjectURL(srcBlob);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Image invalide'));
        el.src = blobUrl;
      });
      const canvas = document.createElement('canvas');
      canvas.width = img.width || 512;
      canvas.height = img.height || 512;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      return await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((b) => resolve(b), 'image/png')
      );
    } finally {
      URL.revokeObjectURL(blobUrl);
    }
  } catch {
    return null;
  }
}

function formatAudioSeconds(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const total = Math.floor(sec);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export const AudioEditorTab: React.FC<AudioEditorTabProps> = ({
  audioFiles,
  initialEntry,
  onClearInitialEntry,
  isDesktopApp,
  isNativeAndroid,
  allFilesAccess,
  onRequestAllFilesAccess,
  onImportAudioFiles,
  onEntryUpdated,
  onNotify,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedEntry, setSelectedEntry] = useState<FileEntry | null>(
    () => initialEntry || audioFiles[0] || null
  );
  const [meta, setMeta] = useState<AudioMetadata>(() =>
    createEmptyAudioMetadata('unknown', true)
  );
  const [coverPreviewUrl, setCoverPreviewUrl] = useState<string | null>(null);
  const [saveStatus, setSaveStatus] = useState<SaveStatus>('idle');
  const [saveError, setSaveError] = useState<string | null>(null);
  const [lastSavedAt, setLastSavedAt] = useState<number | null>(null);
  const [wasElevatedSave, setWasElevatedSave] = useState(false);

  const [lyricsExpanded, setLyricsExpanded] = useState(false);
  const [mobileEditingOpen, setMobileEditingOpen] = useState<boolean>(() => Boolean(initialEntry));
  const [syncFilenameWithTitle, setSyncFilenameWithTitle] = useState(true);
  const [hasCopiedCover, setHasCopiedCover] = useState(() => Boolean(internalAudioClipboard.coverArt));

  // Admin privilege controls
  const [windowsAdmin, setWindowsAdmin] = useState<{
    isElevated: boolean;
    canElevate: boolean;
  }>({ isElevated: false, canElevate: false });
  const [forceAdminMode, setForceAdminMode] = useState(true);

  // Audio player state
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioBlobUrlRef = useRef<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [audioCurrentSec, setAudioCurrentSec] = useState(0);
  const [audioDurationSec, setAudioDurationSec] = useState(0);

  // Refs for lossless debounced auto-save without race conditions
  const activeTrackIdRef = useRef<string | null>(null);
  const rawBytesRef = useRef<Uint8Array | null>(null);
  const selectedEntryRef = useRef<FileEntry | null>(selectedEntry);
  const latestMetaRef = useRef<AudioMetadata>(meta);
  const debounceTimerRef = useRef<number | null>(null);
  const saveChainRef = useRef<Promise<void>>(Promise.resolve());
  const titleEditedRef = useRef(false);
  const importAudioInputRef = useRef<HTMLInputElement | null>(null);
  const coverPickerInputRef = useRef<HTMLInputElement | null>(null);
  const lyricsTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const thumbnailRefreshTickRef = useRef(0);
  const [thumbnailBustMap, setThumbnailBustMap] = useState<Record<string, number>>({});

  useEffect(() => {
    selectedEntryRef.current = selectedEntry;
  }, [selectedEntry]);

  useEffect(() => {
    latestMetaRef.current = meta;
  }, [meta]);

  useEffect(() => {
    if (!isDesktopApp) return;
    void getDesktopAdminStatus().then((st) => {
      setWindowsAdmin({ isElevated: st.isElevated, canElevate: st.canElevate });
    });
  }, [isDesktopApp]);

  // Keep selectedEntry synced if user opened a specific track via context menu / preview
  useEffect(() => {
    if (!initialEntry) return;
    setSelectedEntry(initialEntry);
    setMobileEditingOpen(true);
    onClearInitialEntry?.();
  }, [initialEntry, onClearInitialEntry]);

  // Update cover preview data URL whenever coverArt changes
  useEffect(() => {
    if (meta.coverArt && meta.coverArt.data.byteLength > 0) {
      setCoverPreviewUrl(coverBytesToDataUrl(meta.coverArt.data, meta.coverArt.mimeType));
    } else {
      setCoverPreviewUrl(null);
    }
  }, [meta.coverArt]);

  const combinedTrackList = useMemo(() => {
    const map = new Map<string, FileEntry>();
    if (selectedEntry) {
      map.set(selectedEntry.id, selectedEntry);
    }
    for (const f of audioFiles) {
      if (!f.trashed) map.set(f.id, f);
    }
    const q = searchQuery.trim().toLowerCase();
    return Array.from(map.values())
      .filter((f) => !q || f.name.toLowerCase().includes(q))
      .sort((a, b) => b.modifiedAt - a.modifiedAt);
  }, [audioFiles, searchQuery, selectedEntry]);

  // Auto-select first track if none selected and list becomes available
  useEffect(() => {
    if (!selectedEntry && combinedTrackList.length > 0) {
      setSelectedEntry(combinedTrackList[0]);
    }
  }, [combinedTrackList, selectedEntry]);

  const stopAudioPlayback = useCallback(() => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.removeAttribute('src');
      audioRef.current.load();
    }
    if (audioBlobUrlRef.current) {
      URL.revokeObjectURL(audioBlobUrlRef.current);
      audioBlobUrlRef.current = null;
    }
    setIsPlaying(false);
    setAudioCurrentSec(0);
    setAudioDurationSec(0);
  }, []);

  const readTrackBytes = useCallback(
    async (entry: FileEntry): Promise<Uint8Array | null> => {
      if (isDesktopApp && entry.devicePath) {
        return readDesktopFileBytes(entry.devicePath);
      }
      if (isNativeAndroid && (entry.devicePath || entry.deviceUri)) {
        return readMobileFileBytes({
          path: entry.devicePath,
          uri: entry.deviceUri,
        });
      }
      const blob = await getFileBlob(entry.id);
      if (!blob) return null;
      return blob;
    },
    [isDesktopApp, isNativeAndroid]
  );

  // Load track binary & metadata whenever selectedEntry.id changes
  useEffect(() => {
    const entry = selectedEntry;
    if (!entry) {
      activeTrackIdRef.current = null;
      rawBytesRef.current = null;
      setMeta(createEmptyAudioMetadata('unknown', false));
      setSaveStatus('idle');
      stopAudioPlayback();
      return;
    }

    if (activeTrackIdRef.current === entry.id && rawBytesRef.current) {
      return;
    }

    // Cancel pending debounce from previous track
    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }

    activeTrackIdRef.current = entry.id;
    rawBytesRef.current = null;
    titleEditedRef.current = false;
    setSaveError(null);
    setLastSavedAt(null);
    setWasElevatedSave(false);
    setLyricsExpanded(false);
    stopAudioPlayback();

    let cancelled = false;
    setSaveStatus('loading');

    (async () => {
      try {
        if (entry.size > MAX_EDITABLE_AUDIO_BYTES) {
          if (cancelled) return;
          const codec = detectAudioCodec(entry.name);
          setMeta(createEmptyAudioMetadata(codec, false));
          setSaveStatus('readonly');
          setSaveError(
            `Ce fichier (${formatBytes(entry.size)}) dépasse la limite de réécriture directe en mémoire (140 Mo).`
          );
          return;
        }

        const bytes = await readTrackBytes(entry);
        if (cancelled) return;
        if (!bytes || bytes.byteLength === 0) {
          const codec = detectAudioCodec(entry.name);
          setMeta(createEmptyAudioMetadata(codec, false));
          setSaveStatus('error');
          setSaveError('Impossible de lire les données binaires de ce fichier audio.');
          return;
        }

        rawBytesRef.current = bytes;
        const parsed = parseAudioMetadata(bytes, entry.name);
        setMeta(parsed);
        latestMetaRef.current = parsed;
        if (parsed.lyrics.trim().length > 0) {
          setLyricsExpanded(true);
        }
        setSaveStatus(parsed.writable ? 'idle' : 'readonly');
        if (!parsed.writable) {
          setSaveError(
            'Ce format audio est en lecture seule (modifiez MP3, WAV, FLAC, M4A, AAC, OGG, OPUS ou AIFF).'
          );
        }
      } catch (err) {
        if (cancelled) return;
        const codec = detectAudioCodec(entry.name);
        setMeta(createEmptyAudioMetadata(codec, false));
        setSaveStatus('error');
        setSaveError(
          err instanceof Error
            ? err.message
            : 'Erreur lors de la lecture du fichier audio.'
        );
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [readTrackBytes, selectedEntry, stopAudioPlayback]);

  // Cleanup audio & timers on unmount
  useEffect(() => {
    return () => {
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
      }
      stopAudioPlayback();
    };
  }, [stopAudioPlayback]);

  const performBinarySave = useCallback(
    async (
      targetEntry: FileEntry,
      targetMeta: AudioMetadata,
      overrideForceAdmin?: boolean,
      forceRenameFromTitle = false
    ) => {
      const trackId = targetEntry.id;
      const runSave = async () => {
        if (activeTrackIdRef.current !== trackId || !rawBytesRef.current) return;
        if (!targetMeta.writable) {
          setSaveStatus('readonly');
          return;
        }

        setSaveStatus('saving');
        setSaveError(null);
        try {
          const updatedBytes = writeAudioMetadata(
            rawBytesRef.current,
            targetEntry.name,
            targetMeta
          );
          const result = await saveAudioMetadataBytesToEntry(targetEntry, updatedBytes, {
            forceAdmin: overrideForceAdmin ?? forceAdminMode,
          });

          if (result.needsAllFilesAccess) {
            setSaveStatus('permission_required');
            setSaveError(
              'Autorisation d’accès complet aux fichiers requise sur mobile pour modifier directement cette piste audio.'
            );
            return;
          }

          let finalEntry = result.entry;
          const shouldRename =
            (syncFilenameWithTitle && titleEditedRef.current) || forceRenameFromTitle;
          if (shouldRename && targetMeta.title.trim()) {
            const desiredName = buildTargetAudioFileName(
              finalEntry.name,
              targetMeta.title
            );
            if (desiredName && desiredName !== finalEntry.name) {
              try {
                const renameRes = await renameAudioEntry(finalEntry, desiredName);
                if (renameRes.needsAllFilesAccess) {
                  setSaveStatus('permission_required');
                  setSaveError(
                    'Autorisation d’accès complet requise sur mobile pour renommer le fichier audio.'
                  );
                  return;
                }
                finalEntry = renameRes.entry;
                titleEditedRef.current = false;
              } catch (renameErr) {
                onNotify(
                  renameErr instanceof Error
                    ? renameErr.message
                    : 'Tags enregistrés, mais impossible de renommer le fichier.'
                );
              }
            } else {
              titleEditedRef.current = false;
            }
          }

          if (activeTrackIdRef.current === trackId) {
            activeTrackIdRef.current = finalEntry.id;
            rawBytesRef.current = updatedBytes;
            selectedEntryRef.current = finalEntry;
            setSelectedEntry(finalEntry);
            setSaveStatus('saved');
            setLastSavedAt(Date.now());
            setWasElevatedSave(Boolean(result.elevated));
          }

          invalidateThumbnailCache(trackId);
          if (finalEntry.id !== trackId) {
            invalidateThumbnailCache(finalEntry.id);
          }
          thumbnailRefreshTickRef.current += 1;
          const nextTick = thumbnailRefreshTickRef.current;
          setThumbnailBustMap((prev) => ({ ...prev, [finalEntry.id]: nextTick }));
          onEntryUpdated(finalEntry, trackId);
        } catch (err) {
          if (activeTrackIdRef.current === trackId) {
            setSaveStatus('error');
            setSaveError(
              err instanceof Error
                ? err.message
                : 'Impossible d’enregistrer les métadonnées sur le fichier.'
            );
          }
        }
      };

      saveChainRef.current = saveChainRef.current.then(runSave, runSave);
      await saveChainRef.current;
    },
    [forceAdminMode, onEntryUpdated, onNotify, syncFilenameWithTitle]
  );

  const scheduleMetaAutoSave = useCallback(
    (nextMeta: AudioMetadata, immediate = false) => {
      setMeta(nextMeta);
      latestMetaRef.current = nextMeta;

      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }

      const entry = selectedEntryRef.current;
      if (!entry || !rawBytesRef.current || !nextMeta.writable) return;

      if (immediate) {
        void performBinarySave(entry, nextMeta);
        return;
      }

      setSaveStatus('saving');
      debounceTimerRef.current = window.setTimeout(() => {
        debounceTimerRef.current = null;
        const active = selectedEntryRef.current;
        if (!active) return;
        void performBinarySave(active, latestMetaRef.current);
      }, 550);
    },
    [performBinarySave]
  );

  const handleFieldChange = (
    field:
      | 'title'
      | 'composer'
      | 'artist'
      | 'albumArtist'
      | 'album'
      | 'genre'
      | 'year'
      | 'track'
      | 'lyrics',
    value: string
  ) => {
    if (field === 'title') {
      titleEditedRef.current = true;
    }
    const nextMeta: AudioMetadata = {
      ...latestMetaRef.current,
      [field]: value,
    };
    scheduleMetaAutoSave(nextMeta, false);
  };

  const handleSelectTrack = async (track: FileEntry) => {
    if (selectedEntry && selectedEntry.id !== track.id && debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
      await performBinarySave(selectedEntry, latestMetaRef.current);
    }
    setSelectedEntry(track);
    setMobileEditingOpen(true);
  };

  const applyCoverImageBlob = useCallback(
    async (blob: Blob, noticeText = 'Pochette mise à jour et sauvegardée dans le fichier audio.') => {
      const normalized = await normalizeCoverImageBytes(blob);
      const nextMeta: AudioMetadata = {
        ...latestMetaRef.current,
        coverArt: {
          mimeType: normalized.mimeType,
          data: normalized.data,
          dataUrl: coverBytesToDataUrl(normalized.data, normalized.mimeType),
        },
      };
      scheduleMetaAutoSave(nextMeta, true);
      onNotify(noticeText);
    },
    [onNotify, scheduleMetaAutoSave]
  );

  const handleCoverFilePicked = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      await applyCoverImageBlob(file);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Impossible de charger cette image.');
    }
  };

  const handleCopyCover = async () => {
    const cover = latestMetaRef.current.coverArt;
    if (!cover || cover.data.byteLength === 0) {
      onNotify('Aucune pochette à copier sur cette piste.');
      return;
    }
    internalAudioClipboard.coverArt = {
      mimeType: cover.mimeType,
      data: new Uint8Array(cover.data),
    };
    setHasCopiedCover(true);
    try {
      if (
        typeof navigator !== 'undefined' &&
        navigator.clipboard?.write &&
        typeof ClipboardItem !== 'undefined'
      ) {
        const pngBlob = await coverToPngBlob(cover.data, cover.mimeType);
        if (pngBlob) {
          await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngBlob })]);
        }
      }
    } catch {
      // Internal clipboard already stores exact image bytes reliably on Android/Windows
    }
    onNotify('Pochette copiée — cliquez sur « Coller » sur une autre piste ou utilisez Ctrl+V.');
  };

  const handlePasteCover = useCallback(async () => {
    if (!latestMetaRef.current.writable) return;
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.read) {
        try {
          const items = await navigator.clipboard.read();
          for (const clipItem of items) {
            const imgType = clipItem.types.find((t) => t.startsWith('image/'));
            if (imgType) {
              const blob = await clipItem.getType(imgType);
              await applyCoverImageBlob(blob, 'Pochette collée et sauvegardée.');
              return;
            }
          }
        } catch {
          // Clipboard read permission denied or no OS image -> fallback below
        }
      }

      const txt = await readTextFromClipboardSafe();
      if (txt && txt.trim().startsWith('data:image/')) {
        const res = await fetch(txt.trim());
        const blob = await res.blob();
        await applyCoverImageBlob(blob, 'Pochette collée et sauvegardée.');
        return;
      }

      if (internalAudioClipboard.coverArt && internalAudioClipboard.coverArt.data.byteLength > 0) {
        const { mimeType, data } = internalAudioClipboard.coverArt;
        const cloned = new Uint8Array(data);
        const nextMeta: AudioMetadata = {
          ...latestMetaRef.current,
          coverArt: {
            mimeType,
            data: cloned,
            dataUrl: coverBytesToDataUrl(cloned, mimeType),
          },
        };
        scheduleMetaAutoSave(nextMeta, true);
        onNotify('Pochette collée et sauvegardée.');
        return;
      }

      onNotify('Aucune image trouvée dans le presse-papiers. Copiez une image ou une pochette d’abord.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Impossible de coller cette image.');
    }
  }, [applyCoverImageBlob, onNotify, scheduleMetaAutoSave]);

  const handleCopyAlbum = async () => {
    const val = latestMetaRef.current.album || '';
    if (!val.trim()) {
      onNotify('Nom de l’album vide.');
      return;
    }
    internalAudioClipboard.album = val;
    persistInternalAudioTextClipboard();
    await writeTextToClipboardSafe(val);
    onNotify(`Album copié : « ${val} »`);
  };

  const handlePasteAlbum = async () => {
    if (!latestMetaRef.current.writable) return;
    const osText = await readTextFromClipboardSafe();
    const valueToPaste =
      osText !== null ? osText.replace(/[\r\n]+/g, ' ').trim() : internalAudioClipboard.album;
    if (!valueToPaste) {
      onNotify('Presse-papiers vide pour le nom de l’album.');
      return;
    }
    const nextMeta: AudioMetadata = {
      ...latestMetaRef.current,
      album: valueToPaste,
    };
    scheduleMetaAutoSave(nextMeta, true);
    onNotify('Nom de l’album collé et sauvegardé.');
  };

  const handleCopyLyrics = async () => {
    const val = latestMetaRef.current.lyrics || '';
    if (!val.trim()) {
      onNotify('Paroles / Lyrics vides.');
      return;
    }
    internalAudioClipboard.lyrics = val;
    persistInternalAudioTextClipboard();
    await writeTextToClipboardSafe(val);
    onNotify('Paroles copiées dans le presse-papiers.');
  };

  const handlePasteLyrics = async () => {
    if (!latestMetaRef.current.writable) return;
    const osText = await readTextFromClipboardSafe();
    const valueToPaste = osText !== null ? osText : internalAudioClipboard.lyrics;
    if (!valueToPaste) {
      onNotify('Presse-papiers vide pour les paroles.');
      return;
    }
    setLyricsExpanded(true);
    const nextMeta: AudioMetadata = {
      ...latestMetaRef.current,
      lyrics: valueToPaste,
    };
    scheduleMetaAutoSave(nextMeta, true);
    onNotify('Paroles collées et sauvegardées.');
  };

  const handleWorkspacePaste = useCallback(
    (e: React.ClipboardEvent<HTMLElement>) => {
      if (!selectedEntryRef.current || !latestMetaRef.current.writable) return;
      const items = Array.from(e.clipboardData?.items || []);
      const imgItem = items.find((item) => item.type.startsWith('image/'));
      if (imgItem) {
        const blob = imgItem.getAsFile();
        if (blob) {
          e.preventDefault();
          void applyCoverImageBlob(blob, 'Pochette collée et sauvegardée.');
        }
      }
    },
    [applyCoverImageBlob]
  );

  const handleRemoveCover = () => {
    const nextMeta: AudioMetadata = {
      ...latestMetaRef.current,
      coverArt: null,
    };
    scheduleMetaAutoSave(nextMeta, true);
    onNotify('Pochette supprimée du fichier audio.');
  };

  const handleTogglePlay = async () => {
    const el = audioRef.current;
    const entry = selectedEntry;
    if (!el || !entry) return;

    if (isPlaying) {
      el.pause();
      setIsPlaying(false);
      return;
    }

    try {
      if (!el.src || el.src === window.location.href) {
        const nativeUrl = getNativeMediaUrl(entry);
        if (nativeUrl) {
          el.src = nativeUrl;
        } else if (rawBytesRef.current) {
          const blob = new Blob([new Uint8Array(rawBytesRef.current)], {
            type: entry.mimeType || 'audio/mpeg',
          });
          const url = URL.createObjectURL(blob);
          audioBlobUrlRef.current = url;
          el.src = url;
        } else {
          onNotify('Source audio introuvable.');
          return;
        }
      }
      await el.play();
      setIsPlaying(true);
    } catch (err) {
      setIsPlaying(false);
      onNotify(err instanceof Error ? err.message : 'Lecture impossible sur cette piste.');
    }
  };

  const handleImportAudioPicked = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const selected = e.target.files;
    e.target.value = '';
    if (!selected || selected.length === 0) return;
    const imported = await onImportAudioFiles(Array.from(selected));
    if (imported) {
      setSelectedEntry(imported);
      setMobileEditingOpen(true);
    }
  };

  const codecLabel = CODEC_LABELS[meta.format] || 'AUDIO';
  const showMobileListOnly = !mobileEditingOpen;
  const targetFileNameFromTitle = selectedEntry
    ? buildTargetAudioFileName(selectedEntry.name, meta.title)
    : '';
  const displayedHeaderFileName =
    selectedEntry && syncFilenameWithTitle && titleEditedRef.current && meta.title.trim()
      ? targetFileNameFromTitle
      : selectedEntry?.name || '';
  const filenameDiffersFromTitle = Boolean(
    selectedEntry &&
      meta.writable &&
      meta.title.trim() &&
      targetFileNameFromTitle !== selectedEntry.name
  );

  return (
    <section className="pt-1 space-y-4" onPaste={handleWorkspacePaste}>
      <input
        ref={importAudioInputRef}
        type="file"
        multiple
        accept="audio/*,.mp3,.wav,.flac,.m4a,.aac,.ogg,.opus,.aiff,.aif"
        onChange={(e) => void handleImportAudioPicked(e)}
        className="hidden"
      />
      <input
        ref={coverPickerInputRef}
        type="file"
        accept="image/*"
        onChange={(e) => void handleCoverFilePicked(e)}
        className="hidden"
      />
      <audio
        ref={audioRef}
        onTimeUpdate={(e) => setAudioCurrentSec(e.currentTarget.currentTime || 0)}
        onLoadedMetadata={(e) => setAudioDurationSec(e.currentTarget.duration || 0)}
        onEnded={() => setIsPlaying(false)}
        className="hidden"
      />

      {/* Header & Admin Status Bar */}
      <div className="p-4 rounded-2xl border border-slate-200/90 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)] flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-xl bg-teal-600 text-white flex items-center justify-center shrink-0">
            <Music className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="font-display text-sm sm:text-base font-bold text-slate-900">
                Audio Edit · Éditeur Administrateur
              </h2>
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700">
                <ShieldCheck className="w-3.5 h-3.5" />
                {isDesktopApp
                  ? windowsAdmin.isElevated
                    ? 'Admin Windows actif'
                    : forceAdminMode
                    ? 'Écriture Admin auto'
                    : 'Mode standard'
                  : isNativeAndroid
                  ? allFilesAccess
                    ? 'Accès complet actif'
                    : 'Accès partiel'
                  : 'Mode local'}
              </span>
            </div>
            <p className="text-xs text-slate-500 truncate mt-0.5">
              MP3, WAV, FLAC, M4A, AAC, OGG, OPUS, AIFF — pochette &amp; tags enregistrés automatiquement dans le fichier source
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {isDesktopApp && (
            <button
              type="button"
              onClick={() => setForceAdminMode((v) => !v)}
              className={`h-9 px-3 rounded-xl border text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                forceAdminMode
                  ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              {forceAdminMode ? 'Mode Admin activé' : 'Activer Mode Admin'}
            </button>
          )}
          {isNativeAndroid && !allFilesAccess && (
            <button
              type="button"
              onClick={() => void onRequestAllFilesAccess()}
              className="h-9 px-3 rounded-xl bg-amber-600 text-white hover:bg-amber-700 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              Autoriser Admin fichiers
            </button>
          )}
          <button
            type="button"
            onClick={() => importAudioInputRef.current?.click()}
            className="h-9 px-3.5 rounded-xl bg-[#0284C7] text-white hover:bg-sky-700 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            Importer audio
          </button>
        </div>
      </div>

      {/* Responsive Split Workspace: Track List + Metadata Editor */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Track Selector Column */}
        <div
          className={`lg:col-span-5 rounded-2xl border border-slate-200/90 bg-white overflow-hidden shadow-[0_1px_2px_rgba(15,23,42,0.03)] ${
            !showMobileListOnly ? 'hidden lg:block' : 'block'
          }`}
        >
          <div className="p-3 border-b border-slate-100 space-y-2.5 bg-slate-50/70">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-semibold text-slate-700 uppercase tracking-wider">
                Pistes audio ({combinedTrackList.length})
              </p>
              <span className="text-[11px] text-slate-500">
                Pochette affichée sur chaque piste
              </span>
            </div>
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Rechercher un MP3, WAV, FLAC..."
                className="w-full h-9 pl-9 pr-3 rounded-xl border border-slate-200 bg-white text-xs sm:text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-sky-400"
              />
            </div>
          </div>

          {combinedTrackList.length === 0 ? (
            <div className="p-8 text-center space-y-3">
              <div className="w-12 h-12 mx-auto rounded-2xl bg-teal-50 text-teal-600 flex items-center justify-center">
                <Music className="w-6 h-6" />
              </div>
              <div className="space-y-1">
                <p className="text-sm font-semibold text-slate-900">
                  Aucune piste audio détectée
                </p>
                <p className="text-xs text-slate-500 max-w-xs mx-auto">
                  Importez un fichier MP3, WAV, FLAC, M4A, OGG ou OPUS, ou synchronisez vos dossiers Musique / Téléchargements.
                </p>
              </div>
              <button
                type="button"
                onClick={() => importAudioInputRef.current?.click()}
                className="h-9 px-4 rounded-xl bg-teal-600 text-white hover:bg-teal-700 text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <Plus className="w-4 h-4" />
                Choisir un fichier audio
              </button>
            </div>
          ) : (
            <div className="divide-y divide-slate-100 max-h-[68vh] overflow-y-auto">
              {combinedTrackList.map((track) => {
                const isSelected = selectedEntry?.id === track.id;
                const ext = (track.name.split('.').pop() || 'AUDIO').toUpperCase();
                const bustKey = thumbnailBustMap[track.id] || 0;
                return (
                  <button
                    key={`${track.id}-${bustKey}`}
                    type="button"
                    onClick={() => void handleSelectTrack(track)}
                    className={`w-full px-3.5 py-2.5 text-left flex items-center gap-3 transition-colors min-h-[56px] ${
                      isSelected
                        ? 'bg-sky-50/90 border-l-[3px] border-l-[#0284C7]'
                        : 'hover:bg-slate-50'
                    }`}
                  >
                    <FileThumbnail entry={track} variant="compact" />
                    <div className="min-w-0 flex-1">
                      <p
                        className={`text-xs sm:text-sm font-semibold truncate ${
                          isSelected ? 'text-[#0284C7]' : 'text-slate-900'
                        }`}
                      >
                        {track.name}
                      </p>
                      <p className="text-[11px] text-slate-500 tabular-nums truncate mt-0.5">
                        {ext} · {formatBytes(track.size)} · {formatDateRelative(track.modifiedAt)}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Metadata Tag Editor Column (Clean divider list inspired by Smart MP3 Tagger) */}
        <div
          className={`lg:col-span-7 rounded-2xl border border-slate-200/90 bg-white overflow-hidden shadow-[0_1px_2px_rgba(15,23,42,0.03)] ${
            showMobileListOnly ? 'hidden lg:block' : 'block'
          }`}
        >
          {!selectedEntry ? (
            <div className="p-10 text-center space-y-2">
              <Disc3 className="w-10 h-10 text-slate-300 mx-auto" />
              <p className="text-sm font-semibold text-slate-700">
                Sélectionnez une piste audio à éditer
              </p>
              <p className="text-xs text-slate-500">
                Tous vos ajouts et modifications sont sauvegardés automatiquement dans le fichier audio.
              </p>
            </div>
          ) : (
            <div>
              {/* Top Editor Bar (Back + Track Title + Auto-Save + Play/Pause) */}
              <div className="bg-slate-800 text-white px-3.5 sm:px-4 py-3 flex items-center justify-between gap-2.5">
                <div className="flex items-center gap-2.5 min-w-0">
                  <button
                    type="button"
                    onClick={() => setMobileEditingOpen(false)}
                    aria-label="Retour à la liste"
                    className="lg:hidden min-w-[40px] min-h-[40px] rounded-xl bg-white/10 hover:bg-white/20 flex items-center justify-center shrink-0"
                  >
                    <ArrowLeft className="w-4 h-4" />
                  </button>
                  <div className="min-w-0">
                    <p className="text-sm sm:text-base font-semibold truncate">
                      {meta.title.trim() || selectedEntry.name.replace(/\.[^.]+$/, '')}
                    </p>
                    <p className="text-[11px] text-slate-300 truncate">
                      {codecLabel} · {displayedHeaderFileName}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => void handleTogglePlay()}
                    aria-label={isPlaying ? 'Mettre en pause' : 'Écouter la piste'}
                    className="min-w-[40px] min-h-[40px] px-2.5 rounded-xl bg-white/15 hover:bg-white/25 text-white flex items-center justify-center gap-1.5 text-xs font-semibold"
                  >
                    {isPlaying ? (
                      <Pause className="w-4 h-4 fill-current" />
                    ) : (
                      <Play className="w-4 h-4 fill-current" />
                    )}
                    <span className="hidden sm:inline">
                      {isPlaying ? 'Pause' : 'Écouter'}
                    </span>
                  </button>
                  <button
                    type="button"
                    disabled={saveStatus === 'loading' || saveStatus === 'saving' || !meta.writable}
                    onClick={() =>
                      void performBinarySave(
                        selectedEntry,
                        latestMetaRef.current,
                        forceAdminMode,
                        syncFilenameWithTitle
                      )
                    }
                    className="h-10 px-3 rounded-xl bg-[#0284C7] hover:bg-sky-500 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
                  >
                    {saveStatus === 'saving' ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Save className="w-3.5 h-3.5" />
                    )}
                    <span className="hidden sm:inline">Sauver</span>
                  </button>
                </div>
              </div>

              {/* Optional Mini Playback Bar */}
              {(isPlaying || audioDurationSec > 0) && (
                <div className="px-4 py-2 bg-slate-900 text-slate-200 flex items-center gap-3 text-[11px] font-mono tabular-nums">
                  <span>{formatAudioSeconds(audioCurrentSec)}</span>
                  <input
                    type="range"
                    min={0}
                    max={Math.max(1, audioDurationSec)}
                    step={0.25}
                    value={Math.min(audioCurrentSec, audioDurationSec || 1)}
                    onChange={(e) => {
                      const next = Number(e.target.value);
                      setAudioCurrentSec(next);
                      if (audioRef.current) {
                        audioRef.current.currentTime = next;
                      }
                    }}
                    className="flex-1 accent-sky-400 h-1.5 cursor-pointer"
                  />
                  <span>{formatAudioSeconds(audioDurationSec)}</span>
                </div>
              )}

              {/* Auto-Save Status + Cover Art Card */}
              <div className="p-4 border-b border-slate-100 bg-slate-50/60 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2 min-w-0">
                    {saveStatus === 'loading' && (
                      <span className="inline-flex items-center gap-1.5 text-slate-600 font-medium">
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-600" />
                        Lecture des métadonnées binaires...
                      </span>
                    )}
                    {saveStatus === 'saving' && (
                      <span className="inline-flex items-center gap-1.5 text-sky-700 font-semibold">
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        Sauvegarde automatique dans le fichier...
                      </span>
                    )}
                    {saveStatus === 'saved' && (
                      <span className="inline-flex items-center gap-1.5 text-emerald-700 font-semibold">
                        <Check className="w-3.5 h-3.5" />
                        Enregistré automatiquement
                        {lastSavedAt ? ` à ${new Date(lastSavedAt).toLocaleTimeString('fr-FR')}` : ''}
                        {wasElevatedSave ? ' · Admin UAC' : ''}
                      </span>
                    )}
                    {saveStatus === 'idle' && (
                      <span className="inline-flex items-center gap-1.5 text-slate-500 font-medium">
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                        Sauvegarde automatique active à chaque modification
                      </span>
                    )}
                    {(saveStatus === 'error' || saveStatus === 'permission_required' || saveStatus === 'readonly') && (
                      <span className="inline-flex items-center gap-1.5 text-rose-700 font-semibold">
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                        {saveError || 'Erreur d’écriture'}
                      </span>
                    )}
                  </div>

                  {saveStatus === 'permission_required' && isNativeAndroid && (
                    <button
                      type="button"
                      onClick={() => void onRequestAllFilesAccess()}
                      className="h-8 px-3 rounded-lg bg-amber-600 text-white hover:bg-amber-700 text-xs font-semibold shrink-0"
                    >
                      Autoriser Admin Android
                    </button>
                  )}

                  {saveStatus === 'error' && (
                    <button
                      type="button"
                      onClick={() => void performBinarySave(selectedEntry, latestMetaRef.current, true)}
                      className="h-8 px-3 rounded-lg bg-rose-600 text-white hover:bg-rose-700 text-xs font-semibold flex items-center gap-1 shrink-0"
                    >
                      <RefreshCw className="w-3 h-3" />
                      Réessayer en Admin
                    </button>
                  )}
                </div>

                {/* Album Cover Art Row */}
                <div className="flex items-center gap-3.5 pt-1">
                  <button
                    type="button"
                    disabled={!meta.writable}
                    onClick={() => coverPickerInputRef.current?.click()}
                    title="Changer la pochette d'album"
                    className="relative w-20 h-20 rounded-xl border border-slate-200 bg-white shadow-xs overflow-hidden flex items-center justify-center shrink-0 group disabled:opacity-60"
                  >
                    {coverPreviewUrl ? (
                      <img
                        src={coverPreviewUrl}
                        alt={meta.album || selectedEntry.name}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div className="w-full h-full bg-gradient-to-br from-teal-500 to-sky-600 text-white flex flex-col items-center justify-center gap-1">
                        <Disc3 className="w-7 h-7" />
                        <span className="text-[9px] font-semibold uppercase tracking-wider">
                          {codecLabel}
                        </span>
                      </div>
                    )}
                    <div className="absolute inset-0 bg-slate-900/45 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center text-white">
                      <ImagePlus className="w-5 h-5" />
                    </div>
                  </button>

                  <div className="min-w-0 flex-1 space-y-2">
                    <div>
                      <p className="text-xs sm:text-sm font-semibold text-slate-900">
                        Pochette / Cover Art de la piste
                      </p>
                      <p className="text-[11px] text-slate-500 truncate">
                        {meta.coverArt
                          ? `Image intégrée (${meta.coverArt.mimeType.replace('image/', '').toUpperCase()} · ${formatBytes(meta.coverArt.data.byteLength)}) — affichée sur l’icône`
                          : 'Aucune pochette intégrée — ajoutez une image pour l’afficher sur l’icône audio'}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <button
                        type="button"
                        disabled={!meta.writable}
                        onClick={() => coverPickerInputRef.current?.click()}
                        className="h-8 px-2.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-50 text-xs font-semibold text-slate-700 flex items-center gap-1.5"
                      >
                        <ImagePlus className="w-3.5 h-3.5 text-sky-600" />
                        {meta.coverArt ? 'Changer pochette' : 'Ajouter pochette'}
                      </button>
                      {meta.coverArt && (
                        <button
                          type="button"
                          onClick={() => void handleCopyCover()}
                          title="Copier la pochette"
                          className="h-8 px-2.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 flex items-center gap-1"
                        >
                          <Copy className="w-3.5 h-3.5 text-slate-600" />
                          Copier
                        </button>
                      )}
                      {meta.writable && (
                        <button
                          type="button"
                          onClick={() => void handlePasteCover()}
                          title="Coller une pochette depuis le presse-papiers"
                          className={`h-8 px-2.5 rounded-lg border text-xs font-semibold flex items-center gap-1 ${
                            hasCopiedCover
                              ? 'border-sky-200 bg-sky-50 hover:bg-sky-100 text-sky-700'
                              : 'border-slate-200 bg-white hover:bg-slate-50 text-slate-700'
                          }`}
                        >
                          <ClipboardPaste className="w-3.5 h-3.5 text-sky-600" />
                          Coller
                        </button>
                      )}
                      {meta.coverArt && (
                        <button
                          type="button"
                          disabled={!meta.writable}
                          onClick={handleRemoveCover}
                          className="h-8 px-2.5 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 disabled:opacity-50 text-xs font-semibold text-rose-700 flex items-center gap-1"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Retirer
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </div>

              {/* Clean Divider Metadata Form (inspired by Smart MP3 Tagger) */}
              <div className="divide-y divide-slate-200/80 px-4 sm:px-5 pb-4">
                <div className="py-3.5 space-y-2">
                  <label className="flex items-center justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <span className="block text-[11px] font-medium text-slate-400">Title</span>
                      <input
                        type="text"
                        disabled={!meta.writable || saveStatus === 'loading'}
                        value={meta.title}
                        onChange={(e) => handleFieldChange('title', e.target.value)}
                        placeholder="Titre de la piste"
                        className="w-full bg-transparent text-sm sm:text-base font-medium text-slate-900 placeholder:text-slate-400 focus:outline-none mt-0.5 disabled:opacity-60"
                      />
                    </div>
                    <Type className="w-4 h-4 text-slate-500 shrink-0" />
                  </label>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <label className="inline-flex items-center gap-1.5 text-slate-500 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={syncFilenameWithTitle}
                        onChange={(e) => setSyncFilenameWithTitle(e.target.checked)}
                        className="rounded border-slate-300 text-sky-600 focus:ring-sky-500"
                      />
                      Renommer aussi le fichier audio selon le titre
                    </label>
                    {filenameDiffersFromTitle && (
                      <button
                        type="button"
                        onClick={() =>
                          void performBinarySave(
                            selectedEntry,
                            latestMetaRef.current,
                            forceAdminMode,
                            true
                          )
                        }
                        className="px-2 py-0.5 rounded-md bg-sky-50 text-sky-700 hover:bg-sky-100 font-semibold truncate max-w-full"
                      >
                        Renommer en « {targetFileNameFromTitle} »
                      </button>
                    )}
                  </div>
                </div>

                <label className="flex items-center justify-between gap-3 py-3.5">
                  <div className="min-w-0 flex-1">
                    <span className="block text-[11px] font-medium text-slate-400">Composer</span>
                    <input
                      type="text"
                      disabled={!meta.writable || saveStatus === 'loading'}
                      value={meta.composer}
                      onChange={(e) => handleFieldChange('composer', e.target.value)}
                      placeholder="Compositeur"
                      className="w-full bg-transparent text-sm sm:text-base font-medium text-slate-900 placeholder:text-slate-400 focus:outline-none mt-0.5 disabled:opacity-60"
                    />
                  </div>
                  <Pencil className="w-4 h-4 text-slate-500 shrink-0" />
                </label>

                <label className="flex items-center justify-between gap-3 py-3.5">
                  <div className="min-w-0 flex-1">
                    <span className="block text-[11px] font-medium text-slate-400">Artist</span>
                    <input
                      type="text"
                      disabled={!meta.writable || saveStatus === 'loading'}
                      value={meta.artist}
                      onChange={(e) => handleFieldChange('artist', e.target.value)}
                      placeholder="Artiste"
                      className="w-full bg-transparent text-sm sm:text-base font-medium text-slate-900 placeholder:text-slate-400 focus:outline-none mt-0.5 disabled:opacity-60"
                    />
                  </div>
                  <Mic className="w-4 h-4 text-slate-500 shrink-0" />
                </label>

                <label className="flex items-center justify-between gap-3 py-3.5">
                  <div className="min-w-0 flex-1">
                    <span className="block text-[11px] font-medium text-slate-400">Album artist</span>
                    <input
                      type="text"
                      disabled={!meta.writable || saveStatus === 'loading'}
                      value={meta.albumArtist}
                      onChange={(e) => handleFieldChange('albumArtist', e.target.value)}
                      placeholder="Artiste de l'album"
                      className="w-full bg-transparent text-sm sm:text-base font-medium text-slate-900 placeholder:text-slate-400 focus:outline-none mt-0.5 disabled:opacity-60"
                    />
                  </div>
                  <Users className="w-4 h-4 text-slate-500 shrink-0" />
                </label>

                <div className="flex items-center justify-between gap-2 py-3.5">
                  <label htmlFor="audio-album-input" className="min-w-0 flex-1">
                    <span className="block text-[11px] font-medium text-slate-400">Album</span>
                    <input
                      id="audio-album-input"
                      type="text"
                      disabled={!meta.writable || saveStatus === 'loading'}
                      value={meta.album}
                      onChange={(e) => handleFieldChange('album', e.target.value)}
                      placeholder="Nom de l'album"
                      className="w-full bg-transparent text-sm sm:text-base font-medium text-slate-900 placeholder:text-slate-400 focus:outline-none mt-0.5 disabled:opacity-60"
                    />
                  </label>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => void handleCopyAlbum()}
                      title="Copier le nom de l'album"
                      className="h-7 px-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-[11px] font-semibold text-slate-700 inline-flex items-center gap-1"
                    >
                      <Copy className="w-3 h-3" />
                      Copier
                    </button>
                    {meta.writable && (
                      <button
                        type="button"
                        onClick={() => void handlePasteAlbum()}
                        title="Coller le nom de l'album"
                        className="h-7 px-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-[11px] font-semibold text-sky-700 inline-flex items-center gap-1"
                      >
                        <ClipboardPaste className="w-3 h-3" />
                        Coller
                      </button>
                    )}
                    <Disc3 className="w-4 h-4 text-slate-500 ml-1 shrink-0" />
                  </div>
                </div>

                <label className="flex items-center justify-between gap-3 py-3.5">
                  <div className="min-w-0 flex-1">
                    <span className="block text-[11px] font-medium text-slate-400">Genre</span>
                    <input
                      type="text"
                      disabled={!meta.writable || saveStatus === 'loading'}
                      value={meta.genre}
                      onChange={(e) => handleFieldChange('genre', e.target.value)}
                      placeholder="Genre musical"
                      className="w-full bg-transparent text-sm sm:text-base font-medium text-slate-900 placeholder:text-slate-400 focus:outline-none mt-0.5 disabled:opacity-60"
                    />
                  </div>
                  <Music className="w-4 h-4 text-slate-500 shrink-0" />
                </label>

                <div className="grid grid-cols-2 gap-4 py-3.5">
                  <label className="flex items-center justify-between gap-2 min-w-0">
                    <div className="min-w-0 flex-1">
                      <span className="block text-[11px] font-medium text-slate-400">Year</span>
                      <input
                        type="text"
                        inputMode="numeric"
                        disabled={!meta.writable || saveStatus === 'loading'}
                        value={meta.year}
                        onChange={(e) => handleFieldChange('year', e.target.value)}
                        placeholder="Année"
                        className="w-full bg-transparent text-sm sm:text-base font-medium text-slate-900 placeholder:text-slate-400 tabular-nums focus:outline-none mt-0.5 disabled:opacity-60"
                      />
                    </div>
                    <Calendar className="w-4 h-4 text-slate-500 shrink-0" />
                  </label>

                  <label className="flex items-center justify-between gap-2 min-w-0 pl-4 border-l border-slate-100">
                    <div className="min-w-0 flex-1">
                      <span className="block text-[11px] font-medium text-slate-400">Track</span>
                      <input
                        type="text"
                        disabled={!meta.writable || saveStatus === 'loading'}
                        value={meta.track}
                        onChange={(e) => handleFieldChange('track', e.target.value)}
                        placeholder="ex. 1/12"
                        className="w-full bg-transparent text-sm sm:text-base font-medium text-slate-900 placeholder:text-slate-400 tabular-nums focus:outline-none mt-0.5 disabled:opacity-60"
                      />
                    </div>
                    <Hash className="w-4 h-4 text-slate-500 shrink-0" />
                  </label>
                </div>

                {/* Lyrics Row (Click to edit) */}
                <div className="py-3.5 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setLyricsExpanded((v) => {
                          const next = !v;
                          if (next) {
                            window.setTimeout(() => lyricsTextareaRef.current?.focus(), 20);
                          }
                          return next;
                        });
                      }}
                      className="min-w-0 flex-1 text-left"
                    >
                      <span className="block text-[11px] font-medium text-slate-400">Lyrics</span>
                      <span className="block text-sm sm:text-base font-medium text-slate-800 mt-0.5 truncate">
                        {meta.lyrics.trim()
                          ? `${meta.lyrics.trim().slice(0, 60)}${meta.lyrics.trim().length > 60 ? '...' : ''}`
                          : 'Click to edit'}
                      </span>
                    </button>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => void handleCopyLyrics()}
                        title="Copier les paroles"
                        className="h-7 px-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-[11px] font-semibold text-slate-700 inline-flex items-center gap-1"
                      >
                        <Copy className="w-3 h-3" />
                        Copier
                      </button>
                      {meta.writable && (
                        <button
                          type="button"
                          onClick={() => void handlePasteLyrics()}
                          title="Coller les paroles"
                          className="h-7 px-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-[11px] font-semibold text-sky-700 inline-flex items-center gap-1"
                        >
                          <ClipboardPaste className="w-3 h-3" />
                          Coller
                        </button>
                      )}
                      <Captions className="w-4 h-4 text-slate-500 ml-1 shrink-0" />
                    </div>
                  </div>

                  {lyricsExpanded && (
                    <textarea
                      ref={lyricsTextareaRef}
                      rows={5}
                      disabled={!meta.writable || saveStatus === 'loading'}
                      value={meta.lyrics}
                      onChange={(e) => handleFieldChange('lyrics', e.target.value)}
                      placeholder="Paroles / Lyrics de la chanson..."
                      className="w-full rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-xs sm:text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-sky-400 focus:bg-white disabled:opacity-60"
                    />
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
};
