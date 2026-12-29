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
  Folder,
  Hash,
  ImagePlus,
  Layers,
  Loader2,
  Mic,
  Music,
  FolderInput,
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
  X,
} from 'lucide-react';
import type { AudioMetadata, DesktopUserFolder, FileEntry } from '../types/files';
import {
  formatBytes,
  formatDateRelative,
  getFileBlob,
  getNativeMediaUrl,
  hasRealDiskBacking,
  ROOT_IDS,
  renameAudioEntry,
  saveFileBytesToEntry,
  saveNewFile,
  base64ToUint8,
  uint8ToBase64,
} from '../services/fileStore';
import { PivotDeviceSync } from '../services/pivotDevicePlugin';
import {
  listDesktopSharedFolders,
  scanDesktopSharedAudioFolder,
} from '../services/deviceSyncService';
import {
  getDesktopAdminStatus,
  readDesktopFileBytes,
  readMobileFileBytes,
  writeDesktopFileBytes,
  writeMobileFileBytes,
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
import {
  BATCH_EDITABLE_FIELDS,
  BatchAudioMetadataEditor,
  type BatchEditableField,
  type BatchFieldSnapshot,
  type BatchTrackStatus,
} from './BatchAudioMetadataEditor';

function createInitialBatchFields(): Record<BatchEditableField, BatchFieldSnapshot> {
  return {
    album: { commonValue: '', mixed: false, value: '', touched: false, cleared: false },
    artist: { commonValue: '', mixed: false, value: '', touched: false, cleared: false },
    albumArtist: { commonValue: '', mixed: false, value: '', touched: false, cleared: false },
    year: { commonValue: '', mixed: false, value: '', touched: false, cleared: false },
    composer: { commonValue: '', mixed: false, value: '', touched: false, cleared: false },
  };
}

interface AudioEditorTabProps {
  audioFiles: FileEntry[];
  audioFolders: FileEntry[];
  initialEntry?: FileEntry | null;
  initialEntries?: FileEntry[];
  onClearInitialEntry?: () => void;
  onClearInitialEntries?: () => void;
  isDesktopApp: boolean;
  isNativeAndroid: boolean;
  allFilesAccess: boolean;
  onRequestAllFilesAccess: () => Promise<void> | void;
  onImportAudioFiles: (selectedFiles: File[]) => Promise<FileEntry | null>;
  onDesktopAudioDiscovered: (entries: FileEntry[]) => void;
  onEntryUpdated: (updated: FileEntry, previousId?: string) => void;
  onMoveEntries: (entries: FileEntry[]) => void;
  onDeleteEntries: (entries: FileEntry[]) => void;
  onPrepareEntriesForDrag: (entries: FileEntry[]) => void;
  onStartEntriesDrag: (event: React.DragEvent, entries: FileEntry[]) => void;
  onNotify: (msg: string) => void;
}

type SaveStatus =
  | 'idle'
  | 'loading'
  | 'dirty'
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
const ANDROID_AUDIO_FOLDER_PREFIX = 'android-audio-folder::';
const DESKTOP_AUDIO_FOLDER_PREFIX = 'desktop-audio-folder::';

function getAndroidStorageRoot(path: string): string {
  const normalized = path.replace(/\\/g, '/');
  const emulatedRoot = normalized.match(/^\/storage\/emulated\/[^/]+/i)?.[0];
  if (emulatedRoot) return emulatedRoot;
  const volumeRoot = normalized.match(/^\/storage\/[^/]+/i)?.[0];
  if (volumeRoot) return volumeRoot;
  return normalized.match(/^\/sdcard/i)?.[0] || '';
}

function getDevicePathParent(path?: string): string {
  const normalized = path?.replace(/\\/g, '/').replace(/\/+$/, '') || '';
  const separator = normalized.lastIndexOf('/');
  return separator > 0 ? normalized.slice(0, separator) : '';
}

interface CopiedAudioCover {
  mimeType: string;
  data: Uint8Array;
  dataUrl: string;
  sourceTrackId: string;
  sourceName: string;
}

let sharedCopiedAudioCover: CopiedAudioCover | null = null;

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

type AudioSaveMode = 'overwrite' | 'copy';

function buildUniqueCopyFileName(baseName: string, existingNames: Set<string>): string {
  const dot = baseName.lastIndexOf('.');
  const stem = dot > 0 ? baseName.slice(0, dot) : baseName;
  const ext = dot > 0 ? baseName.slice(dot) : '';
  const lowerExisting = new Set(Array.from(existingNames).map((n) => n.toLowerCase()));
  let candidate = `${stem} (copie)${ext}`;
  let idx = 2;
  while (lowerExisting.has(candidate.toLowerCase())) {
    candidate = `${stem} (copie ${idx})${ext}`;
    idx += 1;
  }
  return candidate;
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

function isEntryInSharedDesktopFolder(
  entry: FileEntry,
  sharedFolders: DesktopUserFolder[]
): boolean {
  const isAutomaticallyScannedDesktopEntry =
    entry.id.startsWith('win-') ||
    (entry.source === 'desktop-device' && !entry.id.startsWith('desktop-fs::'));
  if (!isAutomaticallyScannedDesktopEntry) return true;
  const rawPath = entry.devicePath || '';
  if (!rawPath) return false;
  const normalizedPath = rawPath.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
  return sharedFolders.some((folder) => {
    const rootPath = folder.path.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
    return normalizedPath === rootPath || normalizedPath.startsWith(`${rootPath}/`);
  });
}

export const AudioEditorTab: React.FC<AudioEditorTabProps> = ({
  audioFiles,
  audioFolders,
  initialEntry,
  initialEntries,
  onClearInitialEntry,
  onClearInitialEntries,
  isDesktopApp,
  isNativeAndroid,
  allFilesAccess,
  onRequestAllFilesAccess,
  onImportAudioFiles,
  onDesktopAudioDiscovered,
  onEntryUpdated,
  onMoveEntries,
  onDeleteEntries,
  onPrepareEntriesForDrag,
  onStartEntriesDrag,
  onNotify,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [currentFolderId, setCurrentFolderId] = useState<string | null>(null);
  const [sessionExtraEntries, setSessionExtraEntries] = useState<FileEntry[]>([]);
  const [selectedTrackIds, setSelectedTrackIds] = useState<Set<string>>(() => new Set());
  const [selectedEntry, setSelectedEntry] = useState<FileEntry | null>(
    () => initialEntry || initialEntries?.[0] || audioFiles[0] || null
  );
  const [meta, setMeta] = useState<AudioMetadata>(() =>
    createEmptyAudioMetadata('unknown', true)
  );
  const [coverPreviewUrl, setCoverPreviewUrl] = useState<string | null>(null);
  const [saveStatus, setSaveStatus] = useState<SaveStatus>('idle');
  const [saveError, setSaveError] = useState<string | null>(null);
  const [lastSavedAt, setLastSavedAt] = useState<number | null>(null);
  const [wasElevatedSave, setWasElevatedSave] = useState(false);

  const [mobileEditingOpen, setMobileEditingOpen] = useState<boolean>(() =>
    Boolean(initialEntry || (initialEntries && initialEntries.length > 0))
  );
  const [batchEditDismissed, setBatchEditDismissed] = useState(false);
  const [batchFields, setBatchFields] = useState<Record<BatchEditableField, BatchFieldSnapshot>>(
    () => createInitialBatchFields()
  );
  const [batchLoadingProgress, setBatchLoadingProgress] = useState<{
    done: number;
    total: number;
  } | null>(null);
  const [batchSavingProgress, setBatchSavingProgress] = useState<{
    done: number;
    total: number;
  } | null>(null);
  const [batchTrackStatuses, setBatchTrackStatuses] = useState<
    Record<string, { status: BatchTrackStatus; message?: string }>
  >({});
  const [batchSummaryMessage, setBatchSummaryMessage] = useState<string | null>(null);
  const [batchSummaryKind, setBatchSummaryKind] = useState<
    'success' | 'warning' | 'error' | null
  >(null);
  const [batchNeedsAllFilesAccess, setBatchNeedsAllFilesAccess] = useState(false);
  const batchLoadSeqRef = useRef(0);
  const batchSelectionKeyRef = useRef('');
  const [syncFilenameWithTitle, setSyncFilenameWithTitle] = useState(true);
  const [saveMode, setSaveMode] = useState<AudioSaveMode>('overwrite');
  const saveModeRef = useRef<AudioSaveMode>('overwrite');
  saveModeRef.current = saveMode;
  const [copiedCover, setCopiedCover] = useState<CopiedAudioCover | null>(
    () => sharedCopiedAudioCover
  );
  const [applyCoverModalOpen, setApplyCoverModalOpen] = useState(false);
  const [applyCoverSearch, setApplyCoverSearch] = useState('');
  const [applyCoverTargetIds, setApplyCoverTargetIds] = useState<Set<string>>(() => new Set());
  const [applyingCoverProgress, setApplyingCoverProgress] = useState<{
    done: number;
    total: number;
  } | null>(null);
  const [sharedFoldersOpen, setSharedFoldersOpen] = useState(false);
  const [sharedFolders, setSharedFolders] = useState<DesktopUserFolder[]>([]);
  const [sharedFoldersLoading, setSharedFoldersLoading] = useState(false);
  const [sharedFoldersError, setSharedFoldersError] = useState<string | null>(null);
  const [scanningSharedFolder, setScanningSharedFolder] = useState<string | null>(null);

  // Admin privilege controls (off by default: direct fast write first, automatic UAC fallback only on EACCES/EPERM)
  const [windowsAdmin, setWindowsAdmin] = useState<{
    isElevated: boolean;
    canElevate: boolean;
  }>({ isElevated: false, canElevate: false });
  const forceAdminMode = false;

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
  const composingFieldRef = useRef<string | null>(null);
  const focusedFieldRef = useRef<string | null>(null);
  const isSavingRef = useRef(false);
  const fieldInputRefs = useRef<
    Partial<
      Record<
        | 'title'
        | 'composer'
        | 'artist'
        | 'albumArtist'
        | 'album'
        | 'genre'
        | 'year'
        | 'track'
        | 'lyrics',
        HTMLInputElement | HTMLTextAreaElement | null
      >
    >
  >({});
  const importAudioInputRef = useRef<HTMLInputElement | null>(null);
  const coverPickerInputRef = useRef<HTMLInputElement | null>(null);
  const lyricsTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const thumbnailRefreshTickRef = useRef(0);
  const [thumbnailBustMap, setThumbnailBustMap] = useState<Record<string, number>>({});
  const [isImportingAudio, setIsImportingAudio] = useState(false);
  const [isDragOverAudio, setIsDragOverAudio] = useState(false);
  const dragOverDepthRef = useRef(0);
  const trackSelectionAnchorRef = useRef<string | null>(null);

  const syncDomInputsFromMeta = useCallback((sourceMeta: AudioMetadata) => {
    const fields = [
      'title',
      'composer',
      'artist',
      'albumArtist',
      'album',
      'genre',
      'year',
      'track',
      'lyrics',
    ] as const;
    for (const field of fields) {
      const el = fieldInputRefs.current[field];
      if (el) {
        const nextVal = sourceMeta[field] || '';
        if (el.value !== nextVal) {
          el.value = nextVal;
        }
      }
    }
  }, []);

  const readLiveDomMeta = useCallback((): AudioMetadata => {
    const base = latestMetaRef.current;
    const fields = [
      'title',
      'composer',
      'artist',
      'albumArtist',
      'album',
      'genre',
      'year',
      'track',
      'lyrics',
    ] as const;
    let changed = false;
    const next: AudioMetadata = { ...base };
    for (const field of fields) {
      const el = fieldInputRefs.current[field];
      if (el && el.value !== next[field]) {
        next[field] = el.value;
        changed = true;
        if (field === 'title') {
          titleEditedRef.current = true;
        }
      }
    }
    if (changed) {
      latestMetaRef.current = next;
      return next;
    }
    return base;
  }, []);

  useEffect(() => {
    selectedEntryRef.current = selectedEntry;
  }, [selectedEntry]);

  useEffect(() => {
    latestMetaRef.current = meta;
  }, [meta]);

  useEffect(() => {
    if (!isDesktopApp) return;
    let active = true;
    listDesktopSharedFolders()
      .then((folders) => {
        if (active) setSharedFolders(folders);
      })
      .catch((err) => {
        if (active) {
          setSharedFoldersError(
            err instanceof Error
              ? err.message
              : 'Impossible de charger les dossiers Windows partagés.'
          );
        }
      });
    return () => {
      active = false;
    };
  }, [isDesktopApp]);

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
    setSelectedTrackIds(new Set([initialEntry.id]));
    setBatchEditDismissed(true);
    setMobileEditingOpen(true);
    onClearInitialEntry?.();
  }, [initialEntry, onClearInitialEntry]);

  // Accept multiple tracks sent from Recent or any folder view
  useEffect(() => {
    if (!initialEntries || initialEntries.length === 0) return;
    const uniqueMap = new Map<string, FileEntry>();
    for (const entry of initialEntries) {
      if (entry && !entry.trashed && entry.kind === 'audio') {
        uniqueMap.set(entry.id, entry);
      }
    }
    const validTracks = Array.from(uniqueMap.values());
    if (validTracks.length === 0) {
      onClearInitialEntries?.();
      return;
    }
    setSessionExtraEntries((prev) => {
      const next = new Map<string, FileEntry>();
      for (const item of prev) next.set(item.id, item);
      for (const item of validTracks) next.set(item.id, item);
      return Array.from(next.values());
    });
    setSelectedTrackIds(new Set(validTracks.map((t) => t.id)));
    setSelectedEntry(validTracks[0]);
    setBatchEditDismissed(validTracks.length < 2);
    setMobileEditingOpen(true);
    onClearInitialEntries?.();
  }, [initialEntries, onClearInitialEntries]);

  // Update cover preview data URL whenever coverArt changes
  useEffect(() => {
    if (meta.coverArt && meta.coverArt.data.byteLength > 0) {
      setCoverPreviewUrl(coverBytesToDataUrl(meta.coverArt.data, meta.coverArt.mimeType));
    } else {
      setCoverPreviewUrl(null);
    }
  }, [meta.coverArt]);

  const androidAudioFolders = useMemo(() => {
    if (!isNativeAndroid) return [];
    const folders = new Map<string, FileEntry>();
    for (const track of audioFiles) {
      if (track.source !== 'android-device' || !track.devicePath) continue;
      const rootPath = getAndroidStorageRoot(track.devicePath);
      const directoryPath = getDevicePathParent(track.devicePath);
      if (!rootPath || !directoryPath.startsWith(`${rootPath}/`)) continue;

      const relativePath = directoryPath.slice(rootPath.length).replace(/^\/+/, '');
      const segments = relativePath.split('/').filter(Boolean);
      let parentId: string = ROOT_IDS.MUSIC;
      let folderPath = rootPath;
      for (const segment of segments) {
        folderPath = `${folderPath}/${segment}`;
        const id = `${ANDROID_AUDIO_FOLDER_PREFIX}${folderPath}`;
        const existing = folders.get(id);
        if (existing) {
          existing.modifiedAt = Math.max(existing.modifiedAt, track.modifiedAt);
        } else {
          folders.set(id, {
            id,
            name: segment,
            parentId,
            kind: 'folder',
            size: 0,
            mimeType: 'inode/directory',
            createdAt: track.createdAt,
            modifiedAt: track.modifiedAt,
            trashed: false,
            source: 'android-device',
            devicePath: folderPath,
            parentFolderName: folderPath.slice(0, folderPath.lastIndexOf('/')).split('/').pop(),
          });
        }
        parentId = id;
      }
    }
    return Array.from(folders.values());
  }, [audioFiles, isNativeAndroid]);

  const desktopSharedAudioTree = useMemo(() => {
    const folders = new Map<string, FileEntry>();
    const files = new Map<string, FileEntry>();
    if (!isDesktopApp) return { folders: [], files };

    const normalizePath = (path: string) => path.replace(/\\/g, '/').replace(/\/+$/, '');
    const getFolderId = (path: string) =>
      `${DESKTOP_AUDIO_FOLDER_PREFIX}${normalizePath(path).toLowerCase()}`;

    for (const track of audioFiles) {
      if (track.source !== 'desktop-device' || !track.devicePath || track.trashed) continue;

      const trackPath = normalizePath(track.devicePath);
      const share = sharedFolders
        .map((folder) => ({ folder, path: normalizePath(folder.path) }))
        .filter(
          ({ path }) =>
            trackPath.toLowerCase() === path.toLowerCase() ||
            trackPath.toLowerCase().startsWith(`${path.toLowerCase()}/`)
        )
        .sort((a, b) => b.path.length - a.path.length)[0];
      if (!share) continue;

      const relativePath = trackPath.slice(share.path.length).replace(/^\/+/, '');
      const directorySegments = relativePath.split('/').filter(Boolean).slice(0, -1);
      let folderPath = share.path;
      let parentId: string = ROOT_IDS.MUSIC;

      for (const segment of directorySegments) {
        folderPath = `${folderPath}/${segment}`;
        const id = getFolderId(folderPath);
        const existing = folders.get(id);
        if (existing) {
          existing.modifiedAt = Math.max(existing.modifiedAt, track.modifiedAt);
        } else {
          const parentPath = folderPath.slice(0, folderPath.lastIndexOf('/'));
          folders.set(id, {
            id,
            name: segment,
            parentId,
            kind: 'folder',
            size: 0,
            mimeType: 'inode/directory',
            createdAt: track.createdAt,
            modifiedAt: track.modifiedAt,
            trashed: false,
            source: 'desktop-device',
            devicePath: folderPath,
            parentFolderName: parentPath.split('/').pop(),
          });
        }
        parentId = id;
      }

      files.set(track.id, { ...track, parentId });
    }

    return { folders: Array.from(folders.values()), files };
  }, [audioFiles, isDesktopApp, sharedFolders]);

  const allSelectableEntries = useMemo(() => {
    const map = new Map<string, FileEntry>();
    if (selectedEntry && isEntryInSharedDesktopFolder(selectedEntry, sharedFolders)) {
      map.set(selectedEntry.id, selectedEntry);
    }
    for (const f of audioFiles) {
      if (!f.trashed && isEntryInSharedDesktopFolder(f, sharedFolders)) {
        map.set(f.id, desktopSharedAudioTree.files.get(f.id) || f);
      }
    }
    // Always retain tracks explicitly sent from Recent or a non-shared folder
    for (const extra of sessionExtraEntries) {
      if (!extra.trashed) {
        map.set(extra.id, desktopSharedAudioTree.files.get(extra.id) || extra);
      }
    }
    for (const folder of audioFolders) {
      if (!folder.trashed) map.set(folder.id, folder);
    }
    for (const folder of androidAudioFolders) {
      map.set(folder.id, folder);
    }
    for (const folder of desktopSharedAudioTree.folders) {
      map.set(folder.id, folder);
    }
    return Array.from(map.values()).sort((a, b) => b.modifiedAt - a.modifiedAt);
  }, [
    audioFiles,
    audioFolders,
    androidAudioFolders,
    desktopSharedAudioTree,
    selectedEntry,
    sessionExtraEntries,
    sharedFolders,
  ]);

  const combinedTrackList = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const currentFolder = currentFolderId
      ? allSelectableEntries.find((entry) => entry.id === currentFolderId)
      : null;
    return allSelectableEntries.filter((entry) => {
      if (q && !entry.name.toLowerCase().includes(q)) return false;
      if (!currentFolder) {
        if (entry.kind === 'folder') return entry.parentId === ROOT_IDS.MUSIC;
        if (entry.source === 'android-device' && entry.devicePath) {
          return getDevicePathParent(entry.devicePath) === getAndroidStorageRoot(entry.devicePath);
        }
        return entry.parentId === ROOT_IDS.MUSIC;
      }
      if (currentFolder.id.startsWith(ANDROID_AUDIO_FOLDER_PREFIX)) {
        if (entry.kind === 'folder') return entry.parentId === currentFolder.id;
        if (entry.source === 'android-device' && entry.devicePath) {
          return getDevicePathParent(entry.devicePath) === currentFolder.devicePath;
        }
        return entry.parentId === currentFolder.id;
      }
      return entry.parentId === currentFolder.id;
    });
  }, [allSelectableEntries, searchQuery, currentFolderId]);

  const selectedFolderPaths = useMemo(
    () =>
      allSelectableEntries
        .filter(
          (entry) =>
            entry.kind === 'folder' &&
            entry.id.startsWith(ANDROID_AUDIO_FOLDER_PREFIX) &&
            selectedTrackIds.has(entry.id) &&
            Boolean(entry.devicePath)
        )
        .map((entry) => entry.devicePath!.replace(/\/+$/, '')),
    [allSelectableEntries, selectedTrackIds]
  );
  const selectedDesktopFolderPaths = useMemo(
    () =>
      allSelectableEntries
        .filter(
          (entry) =>
            entry.kind === 'folder' &&
            entry.id.startsWith(DESKTOP_AUDIO_FOLDER_PREFIX) &&
            selectedTrackIds.has(entry.id) &&
            Boolean(entry.devicePath)
        )
        .map((entry) => entry.devicePath!.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()),
    [allSelectableEntries, selectedTrackIds]
  );
  const selectedPivotDescendantFolderIds = useMemo(() => {
    const roots = allSelectableEntries
      .filter(
        (entry) =>
          entry.kind === 'folder' &&
          !entry.id.startsWith(ANDROID_AUDIO_FOLDER_PREFIX) &&
          !entry.id.startsWith(DESKTOP_AUDIO_FOLDER_PREFIX) &&
          selectedTrackIds.has(entry.id)
      )
      .map((entry) => entry.id);
    if (roots.length === 0) return new Set<string>();
    const childrenByParent = new Map<string, string[]>();
    for (const folder of audioFolders) {
      if (folder.trashed || !folder.parentId) continue;
      const list = childrenByParent.get(folder.parentId) || [];
      list.push(folder.id);
      childrenByParent.set(folder.parentId, list);
    }
    const result = new Set<string>(roots);
    const queue = [...roots];
    while (queue.length > 0) {
      const id = queue.shift()!;
      for (const childId of childrenByParent.get(id) || []) {
        if (!result.has(childId)) {
          result.add(childId);
          queue.push(childId);
        }
      }
    }
    return result;
  }, [allSelectableEntries, audioFolders, selectedTrackIds]);
  const isEntrySelected = useCallback(
    (entry: FileEntry) =>
      selectedTrackIds.has(entry.id) ||
      (entry.source === 'android-device' &&
        Boolean(entry.devicePath) &&
        selectedFolderPaths.some((path) => entry.devicePath!.startsWith(`${path}/`))) ||
      (entry.source === 'desktop-device' &&
        Boolean(entry.devicePath) &&
        selectedDesktopFolderPaths.some((path) =>
          entry.devicePath!.replace(/\\/g, '/').toLowerCase().startsWith(`${path}/`)
        )) ||
      (entry.kind !== 'folder' &&
        Boolean(entry.parentId) &&
        selectedPivotDescendantFolderIds.has(entry.parentId!)),
    [
      selectedTrackIds,
      selectedFolderPaths,
      selectedDesktopFolderPaths,
      selectedPivotDescendantFolderIds,
    ]
  );
  const selectedEntries = useMemo(() => {
    const selected = new Map<string, FileEntry>();
    for (const entry of allSelectableEntries) {
      if (
        selectedTrackIds.has(entry.id) &&
        !entry.id.startsWith(ANDROID_AUDIO_FOLDER_PREFIX) &&
        !entry.id.startsWith(DESKTOP_AUDIO_FOLDER_PREFIX)
      ) {
        selected.set(entry.id, entry);
      }
    }
    for (const entry of audioFiles) {
      if (entry.trashed) continue;
      if (selectedFolderPaths.some((path) => entry.devicePath?.startsWith(`${path}/`))) {
        selected.set(entry.id, entry);
      } else if (
        entry.source === 'desktop-device' &&
        entry.devicePath &&
        selectedDesktopFolderPaths.some((path) =>
          entry.devicePath!.replace(/\\/g, '/').toLowerCase().startsWith(`${path}/`)
        )
      ) {
        selected.set(entry.id, entry);
      } else if (entry.parentId && selectedPivotDescendantFolderIds.has(entry.parentId)) {
        selected.set(entry.id, entry);
      }
    }
    return Array.from(selected.values());
  }, [
    allSelectableEntries,
    audioFiles,
    selectedFolderPaths,
    selectedDesktopFolderPaths,
    selectedPivotDescendantFolderIds,
    selectedTrackIds,
  ]);
  const selectedAudioTracks = useMemo(() => {
    const map = new Map<string, FileEntry>();
    for (const entry of selectedEntries) {
      if (entry.kind === 'audio' && !entry.trashed) {
        map.set(entry.id, entry);
      }
    }
    for (const extra of sessionExtraEntries) {
      if (selectedTrackIds.has(extra.id) && extra.kind === 'audio' && !extra.trashed) {
        map.set(extra.id, extra);
      }
    }
    return Array.from(map.values());
  }, [selectedEntries, sessionExtraEntries, selectedTrackIds]);
  const batchModeActive = selectedAudioTracks.length >= 2 && !batchEditDismissed;
  const visibleSelectedCount = combinedTrackList.filter(isEntrySelected).length;
  const currentFolder = currentFolderId
    ? allSelectableEntries.find((entry) => entry.id === currentFolderId) || null
    : null;
  const folderBreadcrumbs = useMemo(() => {
    const foldersById = new Map(
      allSelectableEntries
        .filter((entry) => entry.kind === 'folder')
        .map((entry) => [entry.id, entry])
    );
    const breadcrumbs: FileEntry[] = [];
    const seen = new Set<string>();
    let folder = currentFolder;
    while (folder && !seen.has(folder.id)) {
      seen.add(folder.id);
      breadcrumbs.unshift(folder);
      folder = folder.parentId ? foldersById.get(folder.parentId) || null : null;
    }
    return breadcrumbs;
  }, [allSelectableEntries, currentFolder]);

  useEffect(() => {
    const availableIds = new Set(allSelectableEntries.map((entry) => entry.id));
    setSelectedTrackIds((previous) => {
      const next = new Set(Array.from(previous).filter((id) => availableIds.has(id)));
      return next.size === previous.size ? previous : next;
    });
  }, [allSelectableEntries]);

  // Auto-select first track if none selected and list becomes available
  useEffect(() => {
    if (!selectedEntry && combinedTrackList.length > 0) {
      setSelectedEntry(combinedTrackList[0]);
    }
  }, [combinedTrackList, selectedEntry]);

  useEffect(() => {
    if (!selectedEntry) return;
    // Never yank the active track away while the user is editing, composing, saving, or when bytes are loaded
    if (
      isSavingRef.current ||
      debounceTimerRef.current !== null ||
      composingFieldRef.current !== null ||
      focusedFieldRef.current !== null ||
      (activeTrackIdRef.current === selectedEntry.id && rawBytesRef.current !== null)
    ) {
      return;
    }
    if (!allSelectableEntries.some((entry) => entry.id === selectedEntry.id)) {
      setSelectedEntry(allSelectableEntries[0] || null);
    }
  }, [allSelectableEntries, selectedEntry]);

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
      const empty = createEmptyAudioMetadata('unknown', false);
      latestMetaRef.current = empty;
      setMeta(empty);
      syncDomInputsFromMeta(empty);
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
    composingFieldRef.current = null;
    focusedFieldRef.current = null;
    setSaveError(null);
    setLastSavedAt(null);
    setWasElevatedSave(false);
    stopAudioPlayback();

    let cancelled = false;
    setSaveStatus('loading');

    (async () => {
      try {
        if (entry.size > MAX_EDITABLE_AUDIO_BYTES) {
          if (cancelled) return;
          const codec = detectAudioCodec(entry.name);
          const empty = createEmptyAudioMetadata(codec, false);
          latestMetaRef.current = empty;
          setMeta(empty);
          syncDomInputsFromMeta(empty);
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
          const empty = createEmptyAudioMetadata(codec, false);
          latestMetaRef.current = empty;
          setMeta(empty);
          syncDomInputsFromMeta(empty);
          setSaveStatus('error');
          setSaveError('Impossible de lire les données binaires de ce fichier audio.');
          return;
        }

        rawBytesRef.current = bytes;
        const parsed = parseAudioMetadata(bytes, entry.name);
        latestMetaRef.current = parsed;
        setMeta(parsed);
        syncDomInputsFromMeta(parsed);
        setSaveStatus(parsed.writable ? 'idle' : 'readonly');
        if (!parsed.writable) {
          setSaveError(
            'Ce format audio est en lecture seule (modifiez MP3, WAV, FLAC, M4A, AAC, OGG, OPUS ou AIFF).'
          );
        }
      } catch (err) {
        if (cancelled) return;
        const codec = detectAudioCodec(entry.name);
        const empty = createEmptyAudioMetadata(codec, false);
        latestMetaRef.current = empty;
        setMeta(empty);
        syncDomInputsFromMeta(empty);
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
  }, [readTrackBytes, selectedEntry, stopAudioPlayback, syncDomInputsFromMeta]);

  const performBinarySave = useCallback(
    async (
      targetEntry: FileEntry,
      targetMeta: AudioMetadata,
      overrideForceAdmin?: boolean,
      forceRenameFromTitle = false,
      notifyOnSuccess = false,
      explicitMode?: AudioSaveMode
    ) => {
      const mode: AudioSaveMode = explicitMode ?? saveModeRef.current;
      const trackId = targetEntry.id;
      let savedTrackId = trackId;
      const runSave = async () => {
        if (activeTrackIdRef.current !== trackId || !rawBytesRef.current) return;
        if (!targetMeta.writable) {
          setSaveStatus('readonly');
          return;
        }

        isSavingRef.current = true;
        setSaveStatus('saving');
        setSaveError(null);
        try {
          if (
            mode === 'overwrite' &&
            isDesktopApp &&
            audioRef.current?.src &&
            !audioRef.current.src.startsWith('blob:')
          ) {
            stopAudioPlayback();
          }
          const updatedBytes = writeAudioMetadata(
            rawBytesRef.current,
            targetEntry.name,
            targetMeta
          );

          if (mode === 'copy') {
            const existingNames = new Set<string>();
            for (const f of audioFiles) existingNames.add(f.name);
            for (const f of sessionExtraEntries) existingNames.add(f.name);
            const baseForCopy =
              syncFilenameWithTitle && titleEditedRef.current && targetMeta.title.trim()
                ? buildTargetAudioFileName(targetEntry.name, targetMeta.title)
                : targetEntry.name;
            const copyName = buildUniqueCopyFileName(baseForCopy, existingNames);
            const nowTs = Date.now();
            let copyEntry: FileEntry;

            if (targetEntry.source === 'desktop-device' && targetEntry.devicePath) {
              const sep = targetEntry.devicePath.includes('\\') ? '\\' : '/';
              const lastSep = Math.max(
                targetEntry.devicePath.lastIndexOf('/'),
                targetEntry.devicePath.lastIndexOf('\\')
              );
              const dir = lastSep >= 0 ? targetEntry.devicePath.slice(0, lastSep) : '';
              const copyPath = dir ? `${dir}${sep}${copyName}` : copyName;
              await writeDesktopFileBytes(copyPath, updatedBytes, {
                forceAdmin: overrideForceAdmin ?? forceAdminMode,
              });
              copyEntry = {
                ...targetEntry,
                id: `desktop-fs::${copyPath}`,
                name: copyName,
                size: updatedBytes.byteLength,
                createdAt: nowTs,
                modifiedAt: nowTs,
                devicePath: copyPath,
                deviceUri: undefined,
              };
              onDesktopAudioDiscovered([copyEntry]);
            } else if (targetEntry.source === 'android-device' && targetEntry.devicePath) {
              const dir = targetEntry.devicePath.replace(/\/[^/]+$/, '');
              const written = await writeMobileFileBytes({
                dirPath: dir,
                name: copyName,
                bytes: updatedBytes,
              });
              copyEntry = {
                ...targetEntry,
                id: `mobile-fs::${written.path || `${dir}/${copyName}`}`,
                name: copyName,
                size: written.size || updatedBytes.byteLength,
                createdAt: nowTs,
                modifiedAt: written.modifiedAt || nowTs,
                devicePath: written.path || `${dir}/${copyName}`,
                deviceUri: written.uri || undefined,
              };
              onDesktopAudioDiscovered([copyEntry]);
            } else {
              const saved = await saveNewFile({
                name: copyName,
                parentId: targetEntry.parentId || ROOT_IDS.MUSIC,
                mimeType: targetEntry.mimeType || 'audio/mpeg',
                kind: 'audio',
                data: updatedBytes,
              });
              if (!hasRealDiskBacking(saved)) {
                titleEditedRef.current = false;
                if (activeTrackIdRef.current === trackId) {
                  setSaveStatus('saved');
                  setLastSavedAt(Date.now());
                  setWasElevatedSave(false);
                }
                if (notifyOnSuccess) {
                  onNotify(`Copie téléchargée (aucune copie interne conservée) : ${saved.name}`);
                }
                return;
              }
              copyEntry = saved;
            }

            setSessionExtraEntries((prev) => [
              copyEntry,
              ...prev.filter((item) => item.id !== copyEntry.id),
            ]);
            titleEditedRef.current = false;

            if (activeTrackIdRef.current === trackId) {
              setSaveStatus('saved');
              setLastSavedAt(Date.now());
              setWasElevatedSave(false);
            }
            if (notifyOnSuccess) {
              onNotify(`Copie créée avec vos modifications : ${copyEntry.name}`);
            }
            return;
          }

          const result = await saveFileBytesToEntry(targetEntry, updatedBytes, {
            forceAdmin: overrideForceAdmin ?? forceAdminMode,
          });

          if (result.needsAllFilesAccess) {
            setSaveStatus('permission_required');
            setSaveError(
              'Autorisation d’accès complet aux fichiers requise sur mobile pour modifier directement cette piste audio.'
            );
            return;
          }
          if (result.saved === false) {
            throw new Error(result.error || 'Android n’a pas pu enregistrer ce fichier audio.');
          }

          let finalEntry = result.entry;
          // Defer automatic filename rename while Title input is focused so mobile IME/clipboard never gets disrupted
          const isEditingTitleNow = focusedFieldRef.current === 'title' && !forceRenameFromTitle && !notifyOnSuccess;
          const shouldRename =
            !isEditingTitleNow &&
            ((syncFilenameWithTitle && titleEditedRef.current) || forceRenameFromTitle);
          if (shouldRename && targetMeta.title.trim()) {
            const desiredName = buildTargetAudioFileName(
              finalEntry.name,
              targetMeta.title
            );
            if (desiredName && desiredName !== finalEntry.name) {
              try {
                const renameRes = await renameAudioEntry(finalEntry, desiredName);
                if (renameRes.needsAllFilesAccess) {
                  if (activeTrackIdRef.current === trackId) {
                    rawBytesRef.current = updatedBytes;
                    selectedEntryRef.current = finalEntry;
                    setSelectedEntry(finalEntry);
                    setSaveStatus('permission_required');
                    setSaveError(
                      'Tags enregistrés, mais l’autorisation d’accès complet est requise sur mobile pour renommer le fichier audio.'
                    );
                  }
                  onEntryUpdated(finalEntry, trackId);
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
            savedTrackId = finalEntry.id;
            activeTrackIdRef.current = finalEntry.id;
            rawBytesRef.current = updatedBytes;
            selectedEntryRef.current = finalEntry;
            setSelectedEntry(finalEntry);
            setSaveStatus('saved');
            setLastSavedAt(Date.now());
            setWasElevatedSave(Boolean(result.elevated));
          }

          if (finalEntry.id !== trackId) {
            setSessionExtraEntries((prev) =>
              prev.map((item) => (item.id === trackId ? finalEntry : item))
            );
            setSelectedTrackIds((prev) => {
              if (!prev.has(trackId)) return prev;
              const next = new Set(prev);
              next.delete(trackId);
              next.add(finalEntry.id);
              return next;
            });
          } else {
            setSessionExtraEntries((prev) =>
              prev.some((item) => item.id === trackId)
                ? prev.map((item) => (item.id === trackId ? finalEntry : item))
                : prev
            );
          }

          invalidateThumbnailCache(trackId);
          if (finalEntry.id !== trackId) {
            invalidateThumbnailCache(finalEntry.id);
          }
          thumbnailRefreshTickRef.current += 1;
          const nextTick = thumbnailRefreshTickRef.current;
          setThumbnailBustMap((prev) => ({ ...prev, [finalEntry.id]: nextTick }));
          onEntryUpdated(finalEntry, trackId);
          if (notifyOnSuccess) {
            onNotify('Métadonnées audio enregistrées dans le fichier.');
          }
        } catch (err) {
          if (activeTrackIdRef.current === trackId) {
            setSaveStatus('error');
            setSaveError(
              err instanceof Error
                ? err.message
                : 'Impossible d’enregistrer les métadonnées sur le fichier.'
            );
          }
        } finally {
          isSavingRef.current = false;
        }
      };

      saveChainRef.current = saveChainRef.current.then(runSave, runSave);
      await saveChainRef.current;

      if (
        mode === 'overwrite' &&
        activeTrackIdRef.current === savedTrackId &&
        latestMetaRef.current !== targetMeta &&
        debounceTimerRef.current === null &&
        composingFieldRef.current === null &&
        selectedEntryRef.current &&
        rawBytesRef.current
      ) {
        const queuedMeta = latestMetaRef.current;
        const queuedEntry = selectedEntryRef.current;
        void performBinarySave(queuedEntry, queuedMeta, overrideForceAdmin, false, false, 'overwrite');
      }
    },
    [
      audioFiles,
      forceAdminMode,
      isDesktopApp,
      onDesktopAudioDiscovered,
      onEntryUpdated,
      onNotify,
      sessionExtraEntries,
      stopAudioPlayback,
      syncFilenameWithTitle,
    ]
  );

  // Flush any pending debounced edits if component unmounts (only in overwrite mode)
  useEffect(() => {
    return () => {
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
        if (
          saveModeRef.current === 'overwrite' &&
          selectedEntryRef.current &&
          rawBytesRef.current &&
          latestMetaRef.current.writable
        ) {
          void performBinarySave(
            selectedEntryRef.current,
            readLiveDomMeta(),
            undefined,
            false,
            false,
            'overwrite'
          );
        }
      }
      stopAudioPlayback();
    };
  }, [performBinarySave, readLiveDomMeta, stopAudioPlayback]);

  const scheduleMetaAutoSave = useCallback(
    (nextMeta: AudioMetadata, immediate = false) => {
      // Always update ref synchronously before React renders so rapid paste/composition events never see stale data
      latestMetaRef.current = nextMeta;
      setMeta(nextMeta);

      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }

      const entry = selectedEntryRef.current;
      if (!entry || !rawBytesRef.current || !nextMeta.writable) return;

      // In copy mode, never overwrite the original source automatically
      if (saveModeRef.current === 'copy') {
        setSaveStatus('dirty');
        return;
      }

      if (immediate) {
        void performBinarySave(entry, nextMeta, undefined, false, false, 'overwrite');
        return;
      }

      setSaveStatus('dirty');
      // Wait for active IME composition (e.g. Samsung One UI Keyboard Clipboard) before triggering disk I/O
      if (composingFieldRef.current !== null) {
        return;
      }

      debounceTimerRef.current = window.setTimeout(() => {
        debounceTimerRef.current = null;
        if (composingFieldRef.current !== null) return;
        const active = selectedEntryRef.current;
        if (!active || saveModeRef.current === 'copy') return;
        const liveMeta = readLiveDomMeta();
        setMeta(liveMeta);
        void performBinarySave(active, liveMeta, undefined, false, false, 'overwrite');
      }, 750);
    },
    [performBinarySave, readLiveDomMeta]
  );

  const handleManualSave = useCallback(async () => {
    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    const entry = selectedEntryRef.current;
    if (!entry) return;
    const liveMeta = readLiveDomMeta();
    setMeta(liveMeta);
    await performBinarySave(
      entry,
      liveMeta,
      forceAdminMode,
      false,
      true,
      saveModeRef.current
    );
  }, [forceAdminMode, performBinarySave, readLiveDomMeta]);

  type EditableMetadataField =
    | 'title'
    | 'composer'
    | 'artist'
    | 'albumArtist'
    | 'album'
    | 'genre'
    | 'year'
    | 'track'
    | 'lyrics';

  const readSystemClipboardText = useCallback(async (): Promise<string> => {
    let clipText = '';
    try {
      const electronText = window.pivotDesktop?.readClipboardText?.();
      if (typeof electronText === 'string' && electronText.length > 0) {
        clipText = electronText;
      }
    } catch {
      // Ignore Electron clipboard fallback error
    }
    if (!clipText && isNativeAndroid) {
      try {
        const nativeClip = await PivotDeviceSync.readClipboard();
        clipText = nativeClip.text || '';
      } catch {
        // Continue with Web Clipboard API fallback
      }
    }
    if (!clipText && typeof navigator !== 'undefined' && navigator.clipboard?.readText) {
      try {
        clipText = await navigator.clipboard.readText();
      } catch {
        clipText = '';
      }
    }
    return clipText;
  }, [isNativeAndroid]);

  const setFieldValueProgrammatically = useCallback(
    (field: EditableMetadataField, nextVal: string) => {
      const el = fieldInputRefs.current[field];
      if (el && el.value !== nextVal) {
        el.value = nextVal;
      }
      if (field === 'title' && nextVal !== latestMetaRef.current.title) {
        titleEditedRef.current = true;
      }
      const nextMeta: AudioMetadata = {
        ...latestMetaRef.current,
        [field]: nextVal,
      };
      scheduleMetaAutoSave(nextMeta, false);
    },
    [scheduleMetaAutoSave]
  );

  const handleFieldChange = (field: EditableMetadataField, value: string) => {
    if (field === 'title' && value !== latestMetaRef.current.title) {
      titleEditedRef.current = true;
    }
    const nextMeta: AudioMetadata = {
      ...latestMetaRef.current,
      [field]: value,
    };
    scheduleMetaAutoSave(nextMeta, false);
  };

  const handleFieldPaste = (
    field: EditableMetadataField,
    e: React.ClipboardEvent<HTMLInputElement | HTMLTextAreaElement>
  ) => {
    // Isolate from workspace image paste handler; let native uncontrolled paste proceed untouched
    e.stopPropagation();
    const el = e.currentTarget;
    window.setTimeout(() => {
      if (!el.isConnected) return;
      const actualVal = el.value;
      if (actualVal !== latestMetaRef.current[field]) {
        handleFieldChange(field, actualVal);
      }
    }, 0);
  };

  const handlePasteTextIntoField = useCallback(
    async (field: EditableMetadataField, label: string) => {
      if (!latestMetaRef.current.writable || saveStatus === 'loading') return;
      const clipText = await readSystemClipboardText();
      if (!clipText) {
        fieldInputRefs.current[field]?.focus();
        onNotify(`Presse-papiers vide ou inaccessible pour ${label}.`);
        return;
      }
      const cleaned =
        field === 'lyrics'
          ? clipText
          : clipText.replace(/\r\n|\r|\n/g, ' ').replace(/\s{2,}/g, ' ').trim();
      if (!cleaned) {
        onNotify(`Presse-papiers vide pour ${label}.`);
        return;
      }
      setFieldValueProgrammatically(field, cleaned);
      onNotify(`Collé dans ${label} — sauvegarde en cours.`);
    },
    [onNotify, readSystemClipboardText, saveStatus, setFieldValueProgrammatically]
  );

  const handleFieldFocus = (field: EditableMetadataField) => {
    focusedFieldRef.current = field;
  };

  const handleFieldBlur = (field: EditableMetadataField) => {
    if (focusedFieldRef.current === field) {
      focusedFieldRef.current = null;
    }
    if (composingFieldRef.current === field) {
      composingFieldRef.current = null;
    }
    const entry = selectedEntryRef.current;
    const liveMeta = readLiveDomMeta();
    if (
      !entry ||
      !rawBytesRef.current ||
      !liveMeta.writable ||
      saveModeRef.current === 'copy'
    ) {
      return;
    }
    const needsPendingSave = debounceTimerRef.current !== null || liveMeta !== meta;
    const needsTitleRename =
      field === 'title' &&
      syncFilenameWithTitle &&
      titleEditedRef.current &&
      Boolean(liveMeta.title.trim()) &&
      buildTargetAudioFileName(entry.name, liveMeta.title) !== entry.name;

    if (needsPendingSave || needsTitleRename) {
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      setMeta(liveMeta);
      void performBinarySave(
        entry,
        liveMeta,
        undefined,
        false,
        false,
        'overwrite'
      );
    }
  };

  const handleFieldCompositionStart = (field: EditableMetadataField) => {
    composingFieldRef.current = field;
  };

  const handleFieldCompositionEnd = (
    field: EditableMetadataField,
    e: React.CompositionEvent<HTMLInputElement | HTMLTextAreaElement>
  ) => {
    if (composingFieldRef.current === field) {
      composingFieldRef.current = null;
    }
    const committed = e.currentTarget.value;
    if (committed !== latestMetaRef.current[field]) {
      handleFieldChange(field, committed);
    } else if (
      saveModeRef.current === 'overwrite' &&
      selectedEntryRef.current &&
      rawBytesRef.current &&
      latestMetaRef.current.writable &&
      saveStatus === 'dirty'
    ) {
      scheduleMetaAutoSave(latestMetaRef.current, false);
    }
  };

  const handlePasteLyricsFromClipboard = useCallback(async () => {
    if (!latestMetaRef.current.writable || saveStatus === 'loading') return;
    const clipText = await readSystemClipboardText();
    if (!clipText) {
      lyricsTextareaRef.current?.focus();
      onNotify(
        'Presse-papiers vide ou accès bloqué — faites un appui long ou Ctrl+V dans la zone Lyrics.'
      );
      return;
    }

    const ta = lyricsTextareaRef.current;
    const currentVal = ta ? ta.value : latestMetaRef.current.lyrics || '';
    let nextVal = clipText;
    let nextCursor = clipText.length;
    if (ta && document.activeElement === ta && typeof ta.selectionStart === 'number') {
      const start = ta.selectionStart;
      const end = typeof ta.selectionEnd === 'number' ? ta.selectionEnd : start;
      nextVal = currentVal.slice(0, start) + clipText + currentVal.slice(end);
      nextCursor = start + clipText.length;
    } else if (currentVal.trim().length > 0) {
      nextVal = `${currentVal.replace(/\s+$/, '')}\n${clipText}`;
      nextCursor = nextVal.length;
    }

    setFieldValueProgrammatically('lyrics', nextVal);
    window.requestAnimationFrame(() => {
      if (lyricsTextareaRef.current) {
        lyricsTextareaRef.current.focus();
        try {
          lyricsTextareaRef.current.setSelectionRange(nextCursor, nextCursor);
        } catch {
          // Ignore selection error
        }
      }
    });
    onNotify('Paroles (Lyrics) collées — sauvegarde en cours.');
  }, [onNotify, readSystemClipboardText, saveStatus, setFieldValueProgrammatically]);

  // Re-enable batch edit mode automatically whenever user selects 2+ audio tracks
  const prevSelectedAudioCountRef = useRef(0);
  useEffect(() => {
    const count = selectedAudioTracks.length;
    if (count >= 2 && prevSelectedAudioCountRef.current < 2) {
      setBatchEditDismissed(false);
    } else if (count < 2) {
      setBatchEditDismissed(false);
    }
    prevSelectedAudioCountRef.current = count;
  }, [selectedAudioTracks.length]);

  // Inspect existing tags for the 5 batch fields across all selected audio tracks
  const selectedAudioSelectionKey = useMemo(
    () =>
      selectedAudioTracks
        .map((t) => t.id)
        .sort()
        .join('|'),
    [selectedAudioTracks]
  );

  const selectedAudioTracksRef = useRef<FileEntry[]>(selectedAudioTracks);
  selectedAudioTracksRef.current = selectedAudioTracks;
  const readTrackBytesRef = useRef(readTrackBytes);
  readTrackBytesRef.current = readTrackBytes;

  useEffect(() => {
    if (!batchModeActive || selectedAudioTracksRef.current.length < 2) {
      batchLoadSeqRef.current += 1;
      batchSelectionKeyRef.current = '';
      setBatchLoadingProgress(null);
      return;
    }
    if (batchSelectionKeyRef.current === selectedAudioSelectionKey) return;
    batchSelectionKeyRef.current = selectedAudioSelectionKey;

    const seq = batchLoadSeqRef.current + 1;
    batchLoadSeqRef.current = seq;
    let cancelled = false;

    const tracksSnapshot = [...selectedAudioTracksRef.current];
    setBatchFields(createInitialBatchFields());
    setBatchSummaryMessage(null);
    setBatchSummaryKind(null);
    setBatchNeedsAllFilesAccess(false);
    setBatchTrackStatuses(
      Object.fromEntries(tracksSnapshot.map((t) => [t.id, { status: 'pending' as BatchTrackStatus }]))
    );
    setBatchLoadingProgress({ done: 0, total: tracksSnapshot.length });

    void (async () => {
      const parsedList: AudioMetadata[] = [];
      const nextStatuses: Record<string, { status: BatchTrackStatus; message?: string }> = {};

      try {
        for (let i = 0; i < tracksSnapshot.length; i += 1) {
          if (cancelled || batchLoadSeqRef.current !== seq) return;
          const track = tracksSnapshot[i];
          try {
            if (track.size > MAX_EDITABLE_AUDIO_BYTES) {
              nextStatuses[track.id] = { status: 'readonly', message: '> 140 Mo' };
            } else {
              const bytes =
                selectedEntryRef.current?.id === track.id && rawBytesRef.current
                  ? rawBytesRef.current
                  : await readTrackBytesRef.current(track);
              if (cancelled || batchLoadSeqRef.current !== seq) return;
              if (!bytes || bytes.byteLength === 0) {
                nextStatuses[track.id] = { status: 'error', message: 'Lecture impossible' };
              } else {
                const parsed = parseAudioMetadata(bytes, track.name);
                if (!parsed.writable) {
                  nextStatuses[track.id] = { status: 'readonly', message: 'Format lecture seule' };
                } else {
                  parsedList.push(parsed);
                  nextStatuses[track.id] = { status: 'pending' };
                }
              }
            }
          } catch {
            nextStatuses[track.id] = { status: 'error', message: 'Erreur de lecture' };
          }
          if (cancelled || batchLoadSeqRef.current !== seq) return;
          setBatchLoadingProgress({ done: i + 1, total: tracksSnapshot.length });
        }

        if (cancelled || batchLoadSeqRef.current !== seq) return;
        setBatchFields((prev) => {
          const computed = createInitialBatchFields();
          for (const field of BATCH_EDITABLE_FIELDS) {
            const firstVal = parsedList.length > 0 ? (parsedList[0][field] || '').trim() : '';
            const allMatch =
              parsedList.length > 0 &&
              parsedList.every((m) => (m[field] || '').trim() === firstVal);
            const commonValue = allMatch ? firstVal : '';
            const mixed = parsedList.length > 0 && !allMatch;
            const existing = prev[field];

            if (existing.touched || existing.cleared) {
              computed[field] = {
                ...existing,
                commonValue,
                mixed,
              };
            } else {
              computed[field] = {
                commonValue,
                mixed,
                value: commonValue,
                touched: false,
                cleared: false,
              };
            }
          }
          return computed;
        });
        setBatchTrackStatuses(nextStatuses);
      } finally {
        if (batchLoadSeqRef.current === seq) {
          setBatchLoadingProgress(null);
        }
      }
    })();

    return () => {
      cancelled = true;
      if (batchLoadSeqRef.current === seq) {
        batchSelectionKeyRef.current = '';
      }
    };
  }, [batchModeActive, selectedAudioSelectionKey]);

  const handleBatchFieldChange = (field: BatchEditableField, value: string) => {
    setBatchSummaryMessage(null);
    setBatchSummaryKind(null);
    setBatchFields((prev) => ({
      ...prev,
      [field]: {
        ...prev[field],
        value,
        touched: true,
        cleared: false,
      },
    }));
  };

  const handleBatchFieldClear = (field: BatchEditableField) => {
    setBatchSummaryMessage(null);
    setBatchSummaryKind(null);
    setBatchFields((prev) => ({
      ...prev,
      [field]: {
        ...prev[field],
        value: '',
        touched: false,
        cleared: true,
      },
    }));
  };

  const handleBatchFieldRevert = (field: BatchEditableField) => {
    setBatchFields((prev) => ({
      ...prev,
      [field]: {
        ...prev[field],
        value: prev[field].commonValue,
        touched: false,
        cleared: false,
      },
    }));
  };

  const handleRemoveTrackFromBatch = (trackId: string) => {
    setSelectedTrackIds((prev) => {
      const next = new Set(prev);
      next.delete(trackId);
      return next;
    });
    setSessionExtraEntries((prev) => prev.filter((item) => item.id !== trackId));
  };

  const handleClearBatchSelection = () => {
    batchSelectionKeyRef.current = '';
    setSelectedTrackIds(new Set());
    setBatchEditDismissed(false);
    setBatchSummaryMessage(null);
    setBatchSummaryKind(null);
  };

  const handleApplyBatchMetadata = async () => {
    if (batchSavingProgress || selectedAudioTracks.length === 0) return;
    const fieldsToWrite = BATCH_EDITABLE_FIELDS.filter(
      (f) => batchFields[f].touched || batchFields[f].cleared
    );
    if (fieldsToWrite.length === 0) return;

    if (batchLoadingProgress) {
      batchLoadSeqRef.current += 1;
      setBatchLoadingProgress(null);
    }

    const targets = [...selectedAudioTracks];
    const finalTrackIds = targets.map((t) => t.id);
    setBatchSavingProgress({ done: 0, total: targets.length });
    setBatchSummaryMessage(null);
    setBatchSummaryKind(null);
    setBatchNeedsAllFilesAccess(false);

    let savedCount = 0;
    let skippedCount = 0;
    let errorCount = 0;
    let permissionBlocked = false;

    for (let i = 0; i < targets.length; i += 1) {
      const track = targets[i];
      setBatchTrackStatuses((prev) => ({
        ...prev,
        [track.id]: { status: 'saving' },
      }));

      try {
        if (track.size > MAX_EDITABLE_AUDIO_BYTES) {
          skippedCount += 1;
          setBatchTrackStatuses((prev) => ({
            ...prev,
            [track.id]: { status: 'readonly', message: '> 140 Mo' },
          }));
          setBatchSavingProgress({ done: i + 1, total: targets.length });
          continue;
        }

        const raw =
          selectedEntryRef.current?.id === track.id && rawBytesRef.current
            ? rawBytesRef.current
            : await readTrackBytes(track);

        if (!raw || raw.byteLength === 0) {
          errorCount += 1;
          setBatchTrackStatuses((prev) => ({
            ...prev,
            [track.id]: { status: 'error', message: 'Lecture impossible' },
          }));
          setBatchSavingProgress({ done: i + 1, total: targets.length });
          continue;
        }

        const parsed = parseAudioMetadata(raw, track.name);
        if (!parsed.writable) {
          skippedCount += 1;
          setBatchTrackStatuses((prev) => ({
            ...prev,
            [track.id]: { status: 'readonly', message: 'Format lecture seule' },
          }));
          setBatchSavingProgress({ done: i + 1, total: targets.length });
          continue;
        }

        const updatedMeta: AudioMetadata = { ...parsed };
        for (const field of fieldsToWrite) {
          updatedMeta[field] = batchFields[field].cleared ? '' : batchFields[field].value;
        }

        const updatedBytes = writeAudioMetadata(raw, track.name, updatedMeta);
        const saveRes = await saveFileBytesToEntry(track, updatedBytes, {
          forceAdmin: forceAdminMode,
        });

        if (saveRes.needsAllFilesAccess) {
          permissionBlocked = true;
          setBatchNeedsAllFilesAccess(true);
          setBatchTrackStatuses((prev) => ({
            ...prev,
            [track.id]: { status: 'error', message: 'Autorisation requise' },
          }));
          break;
        }

        if (saveRes.saved === false) {
          errorCount += 1;
          setBatchTrackStatuses((prev) => ({
            ...prev,
            [track.id]: { status: 'error', message: saveRes.error || 'Échec d’écriture' },
          }));
          setBatchSavingProgress({ done: i + 1, total: targets.length });
          continue;
        }

        if (selectedEntryRef.current?.id === track.id) {
          rawBytesRef.current = updatedBytes;
          latestMetaRef.current = updatedMeta;
          setMeta(updatedMeta);
          syncDomInputsFromMeta(updatedMeta);
          selectedEntryRef.current = saveRes.entry;
          setSelectedEntry(saveRes.entry);
          setSaveStatus('saved');
          setLastSavedAt(Date.now());
        }

        setSessionExtraEntries((prev) =>
          prev.map((item) => (item.id === track.id ? saveRes.entry : item))
        );
        if (saveRes.entry.id !== track.id) {
          finalTrackIds[i] = saveRes.entry.id;
          setSelectedTrackIds((prev) => {
            if (!prev.has(track.id)) return prev;
            const next = new Set(prev);
            next.delete(track.id);
            next.add(saveRes.entry.id);
            return next;
          });
        }

        invalidateThumbnailCache(track.id);
        if (saveRes.entry.id !== track.id) {
          invalidateThumbnailCache(saveRes.entry.id);
        }
        thumbnailRefreshTickRef.current += 1;
        const tick = thumbnailRefreshTickRef.current;
        setThumbnailBustMap((prev) => ({ ...prev, [saveRes.entry.id]: tick }));
        onEntryUpdated(saveRes.entry, track.id);

        savedCount += 1;
        setBatchTrackStatuses((prev) => ({
          ...prev,
          [track.id]: { status: 'saved' },
        }));
      } catch (err) {
        errorCount += 1;
        setBatchTrackStatuses((prev) => ({
          ...prev,
          [track.id]: {
            status: 'error',
            message: err instanceof Error ? err.message : 'Erreur d’écriture',
          },
        }));
      }

      setBatchSavingProgress({ done: i + 1, total: targets.length });
    }

    setBatchSavingProgress(null);

    if (permissionBlocked) {
      const msg =
        'Autorisation d’accès complet aux fichiers requise sur mobile pour modifier ces pistes.';
      setBatchSummaryMessage(msg);
      setBatchSummaryKind('warning');
      onNotify(msg);
      return;
    }

    if (savedCount > 0) {
      batchSelectionKeyRef.current = [...finalTrackIds].sort().join('|');
      setBatchFields((prev) => {
        const next = { ...prev };
        for (const field of fieldsToWrite) {
          const appliedVal = prev[field].cleared ? '' : prev[field].value;
          next[field] = {
            commonValue: appliedVal,
            mixed: false,
            value: appliedVal,
            touched: false,
            cleared: false,
          };
        }
        return next;
      });
    }

    if (errorCount > 0 || skippedCount > 0) {
      const msg = `${savedCount} piste(s) enregistrée(s), ${skippedCount} ignorée(s), ${errorCount} erreur(s).`;
      setBatchSummaryMessage(msg);
      setBatchSummaryKind(savedCount > 0 ? 'warning' : 'error');
      onNotify(msg);
    } else {
      const msg = `Tags appliqués sur ${savedCount} piste${savedCount > 1 ? 's' : ''} audio.`;
      setBatchSummaryMessage(msg);
      setBatchSummaryKind('success');
      onNotify(msg);
    }
  };

  const handleSelectTrack = async (track: FileEntry) => {
    if (
      saveModeRef.current === 'overwrite' &&
      selectedEntry &&
      selectedEntry.id !== track.id &&
      debounceTimerRef.current !== null
    ) {
      window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
      await performBinarySave(selectedEntry, latestMetaRef.current, undefined, false, false, 'overwrite');
    }
    setSelectedEntry(track);
    setMobileEditingOpen(true);
  };

  const handleTrackRowClick = (
    track: FileEntry,
    event: React.MouseEvent<HTMLButtonElement>
  ) => {
    if (track.kind === 'folder') {
      setCurrentFolderId(track.id);
      setSearchQuery('');
      return;
    }
    void handleSelectTrack(track);
    if (event.shiftKey) {
      const anchorIndex = combinedTrackList.findIndex(
        (item) => item.id === trackSelectionAnchorRef.current
      );
      const trackIndex = combinedTrackList.findIndex((item) => item.id === track.id);
      if (anchorIndex >= 0 && trackIndex >= 0) {
        const [start, end] = [anchorIndex, trackIndex].sort((a, b) => a - b);
        setSelectedTrackIds(
          new Set(combinedTrackList.slice(start, end + 1).map((item) => item.id))
        );
      } else {
        setSelectedTrackIds(new Set([track.id]));
      }
      setBatchEditDismissed(false);
      return;
    }

    if (event.ctrlKey || event.metaKey) {
      setSelectedTrackIds((previous) => {
        const next = new Set(previous);
        if (next.has(track.id)) next.delete(track.id);
        else next.add(track.id);
        return next;
      });
      setBatchEditDismissed(false);
      trackSelectionAnchorRef.current = track.id;
      return;
    }

    setSelectedTrackIds(new Set([track.id]));
    setBatchEditDismissed(true);
    trackSelectionAnchorRef.current = track.id;
  };

  const toggleTrackSelection = (track: FileEntry) => {
    setSelectedTrackIds((previous) => {
      const next = new Set(previous);
      const virtualFolder = track.id.startsWith(ANDROID_AUDIO_FOLDER_PREFIX);
      const folderPath = track.devicePath?.replace(/\/+$/, '');
      const selectedAncestors = virtualFolder && folderPath
        ? selectedFolderPaths.filter((path) => folderPath.startsWith(`${path}/`))
        : [];

      if (virtualFolder && selectedAncestors.length > 0 && !next.has(track.id)) {
        for (const ancestorPath of selectedAncestors) {
          const ancestor = allSelectableEntries.find(
            (entry) => entry.devicePath?.replace(/\/+$/, '') === ancestorPath
          );
          if (ancestor) next.delete(ancestor.id);
          for (const entry of audioFiles) {
            const path = entry.devicePath || '';
            if (
              path.startsWith(`${ancestorPath}/`) &&
              !path.startsWith(`${folderPath}/`)
            ) {
              next.add(entry.id);
            }
          }
        }
      } else if (next.has(track.id)) {
        next.delete(track.id);
      } else if (virtualFolder && folderPath) {
        next.add(track.id);
        for (const entry of allSelectableEntries) {
          if (
            entry.kind === 'folder' &&
            entry.id.startsWith(ANDROID_AUDIO_FOLDER_PREFIX) &&
            entry.devicePath?.startsWith(`${folderPath}/`)
          ) {
            next.delete(entry.id);
          }
        }
        for (const entry of audioFiles) {
          if (entry.devicePath?.startsWith(`${folderPath}/`)) next.delete(entry.id);
        }
      } else {
        const selectedAncestorsForTrack = selectedFolderPaths.filter((path) =>
          track.devicePath?.startsWith(`${path}/`)
        );
        if (selectedAncestorsForTrack.length > 0) {
          for (const ancestorPath of selectedAncestorsForTrack) {
            const ancestor = allSelectableEntries.find(
              (entry) => entry.devicePath?.replace(/\/+$/, '') === ancestorPath
            );
            if (ancestor) next.delete(ancestor.id);
            for (const entry of audioFiles) {
              if (entry.devicePath?.startsWith(`${ancestorPath}/`) && entry.id !== track.id) {
                next.add(entry.id);
              }
            }
          }
          next.delete(track.id);
        } else if (next.has(track.id)) {
          next.delete(track.id);
        } else {
          next.add(track.id);
        }
      }
      return next;
    });
    trackSelectionAnchorRef.current = track.id;
  };

  const handleSelectAllTracks = () => {
    const shouldDeselect = visibleSelectedCount === combinedTrackList.length;
    setSelectedTrackIds((previous) => {
      const next = new Set(previous);
      if (shouldDeselect) {
        const currentFolder = currentFolderId
          ? allSelectableEntries.find((entry) => entry.id === currentFolderId)
          : null;
        const folderPath = currentFolder?.devicePath?.replace(/\/+$/, '');
        if (folderPath) {
          for (const path of selectedFolderPaths) {
            if (path === folderPath || folderPath.startsWith(`${path}/`)) {
              const ancestor = allSelectableEntries.find(
                (entry) => entry.devicePath?.replace(/\/+$/, '') === path
              );
              if (ancestor) next.delete(ancestor.id);
              if (path !== folderPath) {
                for (const entry of audioFiles) {
                  if (
                    entry.devicePath?.startsWith(`${path}/`) &&
                    !entry.devicePath.startsWith(`${folderPath}/`)
                  ) {
                    next.add(entry.id);
                  }
                }
              }
            }
          }
        } else if (!searchQuery.trim()) {
          next.clear();
        }
      }
      for (const entry of combinedTrackList) {
        if (shouldDeselect) next.delete(entry.id);
        else next.add(entry.id);
      }
      return next;
    });
    trackSelectionAnchorRef.current = shouldDeselect
      ? null
      : combinedTrackList[0]?.id || null;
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

  const applyCoverFromImageUrl = useCallback(
    async (value: string): Promise<boolean> => {
      const candidate = value.trim().replace(/^<|>$/g, '');
      if (!/^https?:\/\//i.test(candidate)) return false;
      try {
        const response = await fetch(candidate);
        if (!response.ok) return false;
        const image = await response.blob();
        if (!image.type.startsWith('image/')) return false;
        await applyCoverImageBlob(image, 'Pochette du lien mise à jour et sauvegardée.');
        return true;
      } catch {
        return false;
      }
    },
    [applyCoverImageBlob]
  );

  const handlePasteCoverFromClipboard = async () => {
    if (!latestMetaRef.current.writable) return;
    try {
      if (isNativeAndroid) {
        try {
          const nativeClip = await PivotDeviceSync.readClipboard();
          if (nativeClip.dataBase64) {
            const clipBytes = base64ToUint8(nativeClip.dataBase64);
            const imageBuffer = new ArrayBuffer(clipBytes.byteLength);
            new Uint8Array(imageBuffer).set(clipBytes);
            await applyCoverImageBlob(
              new Blob([imageBuffer], {
                type: nativeClip.mimeType || 'image/jpeg',
              }),
              'Pochette collée et sauvegardée.'
            );
            return;
          }
          if (nativeClip.text && await applyCoverFromImageUrl(nativeClip.text)) return;
        } catch {
          // Try the Web Clipboard API if the Android clipboard item is unavailable.
        }
      }
      const clipboardItems = await navigator.clipboard?.read?.();
      if (!clipboardItems) {
        onNotify('Collez une image ou un lien d’image avec Ctrl+V dans l’éditeur audio.');
        return;
      }
      for (const item of clipboardItems) {
        const imageType = item.types.find((type) => type.startsWith('image/'));
        if (!imageType) continue;
        const image = await item.getType(imageType);
        await applyCoverImageBlob(image, 'Pochette collée et sauvegardée.');
        return;
      }
      const text = await navigator.clipboard?.readText?.();
      if (text && await applyCoverFromImageUrl(text)) return;
      onNotify('Aucune image ou lien d’image trouvé dans le presse-papiers.');
    } catch (err) {
      onNotify(
        err instanceof Error
          ? `Impossible de lire l’image du presse-papiers : ${err.message}`
          : 'Impossible de lire l’image du presse-papiers. Utilisez Ctrl+V dans l’éditeur audio.'
      );
    }
  };

  const handleCopyCover = async () => {
    const cover = latestMetaRef.current.coverArt;
    const current = selectedEntryRef.current;
    if (!cover || cover.data.byteLength === 0 || !current) {
      onNotify('Aucune pochette à copier sur cette piste.');
      return;
    }
    const cloned = new Uint8Array(cover.data);
    const nextCopied: CopiedAudioCover = {
      mimeType: cover.mimeType,
      data: cloned,
      dataUrl: coverBytesToDataUrl(cloned, cover.mimeType),
      sourceTrackId: current.id,
      sourceName: current.name,
    };
    sharedCopiedAudioCover = nextCopied;
    setCopiedCover(nextCopied);
    let copiedToSystemClipboard = false;
    let clipboardError = '';
    try {
      if (isNativeAndroid) {
        const pngBlob = await coverToPngBlob(cloned, cover.mimeType);
        if (pngBlob) {
          try {
            await PivotDeviceSync.writeClipboardImage({
              dataBase64: uint8ToBase64(new Uint8Array(await pngBlob.arrayBuffer())),
              mimeType: 'image/png',
            });
            copiedToSystemClipboard = true;
          } catch (err) {
            clipboardError = err instanceof Error ? err.message : 'Presse-papiers Android indisponible.';
          }
        }
      }
      if (
        !copiedToSystemClipboard &&
        typeof navigator !== 'undefined' &&
        navigator.clipboard?.write &&
        typeof ClipboardItem !== 'undefined'
      ) {
        const pngBlob = await coverToPngBlob(cloned, cover.mimeType);
        if (pngBlob) {
          await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngBlob })]);
          copiedToSystemClipboard = true;
        }
      }
    } catch (err) {
      clipboardError = err instanceof Error ? err.message : 'Presse-papiers indisponible.';
    }
    onNotify(
      copiedToSystemClipboard
        ? 'Pochette copiée dans le presse-papiers.'
        : clipboardError
        ? `Pochette conservée dans Pivot, copie du presse-papiers impossible : ${clipboardError}`
        : 'Pochette copiée dans Pivot — appliquez-la sur une autre piste ou plusieurs pistes.'
    );
  };

  const handleApplyCopiedCoverToCurrent = () => {
    if (!copiedCover || !latestMetaRef.current.writable) return;
    const cloned = new Uint8Array(copiedCover.data);
    const nextMeta: AudioMetadata = {
      ...latestMetaRef.current,
      coverArt: {
        mimeType: copiedCover.mimeType,
        data: cloned,
        dataUrl: coverBytesToDataUrl(cloned, copiedCover.mimeType),
      },
    };
    scheduleMetaAutoSave(nextMeta, true);
    onNotify('Pochette appliquée et enregistrée sur cette piste.');
  };

  const handleOpenApplyCoverModal = () => {
    if (!copiedCover) return;
    setApplyCoverSearch('');
    setApplyCoverTargetIds(new Set());
    setApplyCoverModalOpen(true);
  };

  const handleConfirmApplyCoverToTracks = async () => {
    if (!copiedCover || applyCoverTargetIds.size === 0 || applyingCoverProgress) return;
    const targets = allTrackCandidates.filter((t) => applyCoverTargetIds.has(t.id));
    if (targets.length === 0) return;

    setApplyingCoverProgress({ done: 0, total: targets.length });
    let appliedCount = 0;
    let skippedCount = 0;
    let needsPermission = false;

    for (let i = 0; i < targets.length; i += 1) {
      const track = targets[i];
      try {
        if (track.size > MAX_EDITABLE_AUDIO_BYTES) {
          skippedCount += 1;
          setApplyingCoverProgress({ done: i + 1, total: targets.length });
          continue;
        }
        const raw =
          selectedEntryRef.current?.id === track.id && rawBytesRef.current
            ? rawBytesRef.current
            : await readTrackBytes(track);
        if (!raw || raw.byteLength === 0) {
          skippedCount += 1;
          setApplyingCoverProgress({ done: i + 1, total: targets.length });
          continue;
        }
        const parsed = parseAudioMetadata(raw, track.name);
        if (!parsed.writable) {
          skippedCount += 1;
          setApplyingCoverProgress({ done: i + 1, total: targets.length });
          continue;
        }
        const cloned = new Uint8Array(copiedCover.data);
        const updatedMeta: AudioMetadata = {
          ...parsed,
          coverArt: {
            mimeType: copiedCover.mimeType,
            data: cloned,
            dataUrl: coverBytesToDataUrl(cloned, copiedCover.mimeType),
          },
        };
        const updatedBytes = writeAudioMetadata(raw, track.name, updatedMeta);
        const saveRes = await saveFileBytesToEntry(track, updatedBytes, {
          forceAdmin: forceAdminMode,
        });
        if (saveRes.needsAllFilesAccess) {
          needsPermission = true;
          break;
        }
        if (saveRes.saved === false) {
          skippedCount += 1;
          setApplyingCoverProgress({ done: i + 1, total: targets.length });
          continue;
        }

        if (selectedEntryRef.current?.id === track.id) {
          rawBytesRef.current = updatedBytes;
          setMeta(updatedMeta);
          latestMetaRef.current = updatedMeta;
          selectedEntryRef.current = saveRes.entry;
          setSelectedEntry(saveRes.entry);
          setSaveStatus('saved');
          setLastSavedAt(Date.now());
        }

        invalidateThumbnailCache(track.id);
        if (saveRes.entry.id !== track.id) {
          invalidateThumbnailCache(saveRes.entry.id);
        }
        thumbnailRefreshTickRef.current += 1;
        const tick = thumbnailRefreshTickRef.current;
        setThumbnailBustMap((prev) => ({ ...prev, [saveRes.entry.id]: tick }));
        onEntryUpdated(saveRes.entry, track.id);
        appliedCount += 1;
      } catch {
        skippedCount += 1;
      }
      setApplyingCoverProgress({ done: i + 1, total: targets.length });
    }

    setApplyingCoverProgress(null);
    setApplyCoverModalOpen(false);
    if (needsPermission) {
      onNotify(
        'Autorisation d’accès complet aux fichiers requise sur mobile pour modifier ces pistes.'
      );
      return;
    }
    if (skippedCount > 0) {
      onNotify(
        `Pochette appliquée sur ${appliedCount} piste(s) (${skippedCount} ignorée(s) / lecture seule).`
      );
    } else {
      onNotify(`Pochette appliquée sur ${appliedCount} piste(s) audio.`);
    }
  };

  const handleClearCopiedCover = () => {
    sharedCopiedAudioCover = null;
    setCopiedCover(null);
  };

  const handleWorkspacePaste = useCallback(
    (e: React.ClipboardEvent<HTMLElement>) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (!selectedEntryRef.current || !latestMetaRef.current.writable) return;
      const items = Array.from(e.clipboardData?.items || []);
      const imgItem = items.find((item) => item.type.startsWith('image/'));
      if (imgItem) {
        const blob = imgItem.getAsFile();
        if (blob) {
          e.preventDefault();
          void applyCoverImageBlob(blob, 'Pochette collée et sauvegardée.');
        }
        return;
      }
      const html = e.clipboardData?.getData('text/html') || '';
      const imageSource = html.match(/<img[^>]+src=["']([^"']+)["']/i)?.[1];
      const text = e.clipboardData?.getData('text/plain') || '';
      const imageUrl = imageSource || text;
      if (/^https?:\/\//i.test(imageUrl.trim())) {
        e.preventDefault();
        void applyCoverFromImageUrl(imageUrl).then((applied) => {
          if (!applied) {
            onNotify('Lien d’image inaccessible. Utilisez un lien direct vers une image ou choisissez un fichier.');
          }
        });
      }
    },
    [applyCoverFromImageUrl, applyCoverImageBlob, onNotify]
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
        if (rawBytesRef.current) {
          const lowerName = entry.name.toLowerCase();
          const guessedMime =
            lowerName.endsWith('.flac') ? 'audio/flac'
              : lowerName.endsWith('.m4a') || lowerName.endsWith('.aac') ? 'audio/mp4'
              : lowerName.endsWith('.ogg') ? 'audio/ogg'
              : lowerName.endsWith('.opus') ? 'audio/opus'
              : lowerName.endsWith('.wav') ? 'audio/wav'
              : lowerName.endsWith('.aiff') || lowerName.endsWith('.aif') ? 'audio/aiff'
              : 'audio/mpeg';
          const blob = new Blob([new Uint8Array(rawBytesRef.current)], {
            type: entry.mimeType?.startsWith('audio/') ? entry.mimeType : guessedMime,
          });
          const url = URL.createObjectURL(blob);
          audioBlobUrlRef.current = url;
          el.src = url;
        } else {
          const nativeUrl = getNativeMediaUrl(entry);
          if (nativeUrl) {
            el.src = nativeUrl;
          } else {
            onNotify('Source audio introuvable.');
            return;
          }
        }
      }
      await el.play();
      setIsPlaying(true);
    } catch (err) {
      setIsPlaying(false);
      onNotify(err instanceof Error ? err.message : 'Lecture impossible sur cette piste.');
    }
  };

  const handleAudioError = async () => {
    const el = audioRef.current;
    if (
      el &&
      isNativeAndroid &&
      rawBytesRef.current &&
      el.src &&
      !el.src.startsWith('blob:')
    ) {
      const blob = new Blob([new Uint8Array(rawBytesRef.current)], {
        type: selectedEntryRef.current?.mimeType || 'audio/mpeg',
      });
      const fallbackUrl = URL.createObjectURL(blob);
      audioBlobUrlRef.current = fallbackUrl;
      el.src = fallbackUrl;
      try {
        await el.play();
        setIsPlaying(true);
        return;
      } catch {
        URL.revokeObjectURL(fallbackUrl);
        audioBlobUrlRef.current = null;
      }
    }
    setIsPlaying(false);
    onNotify('Impossible de lire ou de déplacer la lecture sur cette piste audio.');
  };

  const importSelectedAudioFiles = useCallback(
    async (pickedFiles: File[]) => {
      if (pickedFiles.length === 0) return;
      setIsImportingAudio(true);
      try {
        const imported = await onImportAudioFiles(pickedFiles);
        if (imported) {
          if (selectedEntryRef.current?.id === imported.id && saveStatus === 'error') {
            activeTrackIdRef.current = null;
          }
          setSelectedEntry(imported);
          setMobileEditingOpen(true);
        }
      } catch (err) {
        onNotify(
          err instanceof Error
            ? err.message
            : 'Impossible d’importer cette piste audio.'
        );
      } finally {
        setIsImportingAudio(false);
      }
    },
    [onImportAudioFiles, onNotify, saveStatus]
  );

  const handleImportAudioPicked = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const pickedFiles = Array.from(e.target.files || []);
    e.target.value = '';
    if (pickedFiles.length === 0) return;
    await importSelectedAudioFiles(pickedFiles);
  };

  const isSupportedAudioFile = (file: File): boolean => {
    if (file.type && file.type.startsWith('audio/')) return true;
    return /\.(mp3|wav|wave|flac|m4a|m4b|aac|ogg|oga|opus|aiff?|wma|midi?|amr)$/i.test(
      file.name || ''
    );
  };

  const handleOpenSharedFolders = async () => {
    setSharedFoldersOpen(true);
    setSharedFoldersLoading(true);
    setSharedFoldersError(null);
    try {
      setSharedFolders(await listDesktopSharedFolders());
    } catch (err) {
      setSharedFoldersError(
        err instanceof Error
          ? err.message
          : 'Impossible de charger les dossiers Windows partagés.'
      );
    } finally {
      setSharedFoldersLoading(false);
    }
  };

  const handleScanSharedFolder = async (folder: DesktopUserFolder) => {
    if (scanningSharedFolder) return;
    setScanningSharedFolder(folder.path);
    setSharedFoldersError(null);
    try {
      const result = await scanDesktopSharedAudioFolder(folder.path);
      if (result.files.length > 0) onDesktopAudioDiscovered(result.files);
      onNotify(
        result.files.length > 0
          ? `${result.files.length} piste(s) audio détectée(s) dans « ${folder.label} ».`
          : `Aucune piste audio trouvée dans « ${folder.label} ».`
      );
    } catch (err) {
      setSharedFoldersError(
        err instanceof Error ? err.message : 'Erreur pendant le scan du dossier partagé.'
      );
    } finally {
      setScanningSharedFolder(null);
    }
  };

  const handleAudioWorkspaceDragEnter = (e: React.DragEvent<HTMLElement>) => {
    const types = Array.from(e.dataTransfer?.types || []);
    if (!types.includes('Files')) return;
    e.preventDefault();
    dragOverDepthRef.current += 1;
    setIsDragOverAudio(true);
  };

  const handleAudioWorkspaceDragOver = (e: React.DragEvent<HTMLElement>) => {
    const types = Array.from(e.dataTransfer?.types || []);
    if (!types.includes('Files')) return;
    e.preventDefault();
    if (e.dataTransfer) {
      e.dataTransfer.dropEffect = 'copy';
    }
    setIsDragOverAudio(true);
  };

  const handleAudioWorkspaceDragLeave = (e: React.DragEvent<HTMLElement>) => {
    const types = Array.from(e.dataTransfer?.types || []);
    if (!types.includes('Files')) return;
    dragOverDepthRef.current = Math.max(0, dragOverDepthRef.current - 1);
    if (dragOverDepthRef.current === 0) {
      setIsDragOverAudio(false);
    }
  };

  const handleAudioWorkspaceDrop = (e: React.DragEvent<HTMLElement>) => {
    dragOverDepthRef.current = 0;
    setIsDragOverAudio(false);
    const dropped = Array.from(e.dataTransfer?.files || []);
    if (dropped.length === 0) return;
    const audioOnly = dropped.filter(isSupportedAudioFile);
    if (audioOnly.length === 0) return;
    e.preventDefault();
    e.stopPropagation();
    void importSelectedAudioFiles(audioOnly);
  };

  const allTrackCandidates = useMemo(() => {
    const map = new Map<string, FileEntry>();
    if (selectedEntry) map.set(selectedEntry.id, selectedEntry);
    for (const f of audioFiles) {
      if (!f.trashed) map.set(f.id, f);
    }
    for (const extra of sessionExtraEntries) {
      if (!extra.trashed && extra.kind === 'audio') map.set(extra.id, extra);
    }
    return Array.from(map.values()).sort((a, b) => b.modifiedAt - a.modifiedAt);
  }, [audioFiles, selectedEntry, sessionExtraEntries]);

  const applyCoverModalTracks = useMemo(() => {
    const q = applyCoverSearch.trim().toLowerCase();
    return allTrackCandidates.filter(
      (t) =>
        t.id !== copiedCover?.sourceTrackId &&
        (!q || t.name.toLowerCase().includes(q))
    );
  }, [allTrackCandidates, applyCoverSearch, copiedCover?.sourceTrackId]);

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
    <section
      className={`pt-1 space-y-4 rounded-2xl transition-colors ${
        isDragOverAudio ? 'ring-2 ring-sky-400 bg-sky-50/40' : ''
      }`}
      onPaste={handleWorkspacePaste}
      onDragEnter={handleAudioWorkspaceDragEnter}
      onDragOver={handleAudioWorkspaceDragOver}
      onDragLeave={handleAudioWorkspaceDragLeave}
      onDrop={handleAudioWorkspaceDrop}
    >
      <input
        ref={importAudioInputRef}
        type="file"
        multiple
        accept="audio/*,.mp3,.wav,.wave,.flac,.m4a,.m4b,.aac,.ogg,.oga,.opus,.aiff,.aif,.wma"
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
        onLoadedMetadata={(e) => {
          const duration = e.currentTarget.duration;
          setAudioDurationSec(Number.isFinite(duration) ? duration : 0);
        }}
        onDurationChange={(e) => {
          const duration = e.currentTarget.duration;
          if (Number.isFinite(duration)) setAudioDurationSec(duration);
        }}
        onPlaying={() => setIsPlaying(true)}
        onPlay={() => setIsPlaying(true)}
        onPause={() => setIsPlaying(false)}
        onEnded={() => setIsPlaying(false)}
        onError={() => void handleAudioError()}
        preload="metadata"
        playsInline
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
                      : 'Élévation automatique si nécessaire'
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
          {isDesktopApp && (
            <button
              type="button"
              disabled={isImportingAudio || sharedFoldersLoading}
              onClick={() => void handleOpenSharedFolders()}
              className="h-9 px-3 rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-60 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
            >
              {sharedFoldersLoading ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Folder className="w-4 h-4" />
              )}
              Dossiers partagés
            </button>
          )}
          <button
            type="button"
            disabled={isImportingAudio}
            onClick={() => importAudioInputRef.current?.click()}
            className="h-9 px-3.5 rounded-xl bg-[#0284C7] text-white hover:bg-sky-700 disabled:opacity-60 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
          >
            {isImportingAudio ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Plus className="w-4 h-4" />
            )}
            {isImportingAudio ? 'Importation...' : 'Importer audio'}
          </button>
        </div>
      </div>

      {isDragOverAudio && (
        <div className="p-4 rounded-2xl border-2 border-dashed border-sky-400 bg-sky-50 text-sky-900 text-xs sm:text-sm font-semibold flex items-center justify-center gap-2">
          <Music className="w-4 h-4 text-sky-600" />
          Déposez vos pistes audio ici pour les importer et les éditer
        </div>
      )}

      {/* Responsive Split Workspace: Track List + Metadata Editor */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Track Selector Column */}
        <div
          className={`lg:col-span-5 rounded-2xl border border-slate-200/90 bg-white overflow-hidden shadow-[0_1px_2px_rgba(15,23,42,0.03)] ${
            !showMobileListOnly ? 'hidden lg:block' : 'block'
          }`}
        >
          <div className="p-3 border-b border-slate-100 space-y-2.5 bg-slate-50/70">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-semibold text-slate-700 uppercase tracking-wider">
                Pistes audio et dossiers ({combinedTrackList.length})
              </p>
              <div className="flex items-center gap-2">
                <span className="text-[11px] text-slate-500">
                  {selectedEntries.length > 0
                    ? `${selectedEntries.length} sélectionné${selectedEntries.length > 1 ? 's' : ''}`
                    : 'Pochette affichée sur chaque piste'}
                </span>
                {combinedTrackList.length > 0 && (
                  <button
                    type="button"
                    onClick={handleSelectAllTracks}
                    className="text-[11px] font-semibold text-sky-700 hover:text-sky-900 whitespace-nowrap"
                  >
                    {visibleSelectedCount === combinedTrackList.length
                      ? 'Tout désélectionner'
                      : 'Tout sélectionner'}
                  </button>
                )}
              </div>
            </div>
            {selectedEntries.length > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                {selectedAudioTracks.length >= 2 && (
                  <button
                    type="button"
                    onClick={() => {
                      setBatchEditDismissed(false);
                      setMobileEditingOpen(true);
                    }}
                    className="h-8 px-3 rounded-lg bg-teal-600 text-white hover:bg-teal-700 text-xs font-semibold inline-flex items-center gap-1.5"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    Éditer tags ({selectedAudioTracks.length})
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onMoveEntries(selectedEntries)}
                  className="h-8 px-3 rounded-lg bg-sky-600 text-white hover:bg-sky-700 text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <FolderInput className="w-3.5 h-3.5" />
                  Déplacer vers…
                </button>
                <button
                  type="button"
                  onClick={() => onDeleteEntries(selectedEntries)}
                  className="h-8 px-3 rounded-lg bg-rose-600 text-white hover:bg-rose-700 text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Supprimer
                </button>
                <button
                  type="button"
                  onClick={handleClearBatchSelection}
                  className="h-8 px-2.5 rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 text-xs font-medium"
                >
                  Effacer
                </button>
                <span className="text-[11px] text-slate-500">
                  Ctrl/Cmd ou Maj pour sélectionner plusieurs éléments
                </span>
              </div>
            )}
            {currentFolder && (
              <nav
                aria-label="Emplacement dans Musique"
                className="flex items-center gap-1 overflow-x-auto text-[11px] text-slate-500"
              >
                <button
                  type="button"
                  onClick={() => setCurrentFolderId(null)}
                  className="shrink-0 font-semibold text-sky-700 hover:text-sky-900"
                >
                  Musique
                </button>
                {folderBreadcrumbs.map((folder) => (
                  <React.Fragment key={folder.id}>
                    <span aria-hidden="true">/</span>
                    <button
                      type="button"
                      onClick={() => setCurrentFolderId(folder.id)}
                      className={`shrink-0 ${
                        folder.id === currentFolder.id
                          ? 'font-semibold text-slate-800'
                          : 'text-sky-700 hover:text-sky-900'
                      }`}
                      aria-current={folder.id === currentFolder.id ? 'page' : undefined}
                    >
                      {folder.name}
                    </button>
                  </React.Fragment>
                ))}
              </nav>
            )}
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
                  {currentFolder ? 'Aucune piste audio dans ce dossier' : 'Aucune piste audio détectée'}
                </p>
                <p className="text-xs text-slate-500 max-w-xs mx-auto">
                  {currentFolder
                    ? 'Choisissez un autre dossier ou ajoutez des pistes audio.'
                    : isDesktopApp
                      ? 'Ouvrez « Dossiers partagés » pour rechercher les pistes dans les dossiers Windows activés pour le partage.'
                      : 'Importez un fichier MP3, WAV, FLAC, M4A, OGG ou OPUS, ou synchronisez vos dossiers Musique / Téléchargements.'}
                </p>
              </div>
              <button
                type="button"
                disabled={isImportingAudio}
                onClick={() =>
                  isDesktopApp
                    ? void handleOpenSharedFolders()
                    : importAudioInputRef.current?.click()
                }
                className="h-9 px-4 rounded-xl bg-teal-600 text-white hover:bg-teal-700 disabled:opacity-60 text-xs font-semibold inline-flex items-center gap-1.5"
              >
                {isImportingAudio ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Plus className="w-4 h-4" />
                )}
                {isImportingAudio
                  ? 'Importation...'
                  : isDesktopApp
                    ? 'Choisir un dossier partagé'
                    : 'Choisir un fichier audio'}
              </button>
            </div>
          ) : (
            <div className="divide-y divide-slate-100 max-h-[68vh] overflow-y-auto">
              {combinedTrackList.map((track) => {
                const isFolder = track.kind === 'folder';
                const isSelected = !isFolder && selectedEntry?.id === track.id;
                const isTrackChecked = isEntrySelected(track);
                const ext = (track.name.split('.').pop() || 'AUDIO').toUpperCase();
                const bustKey = thumbnailBustMap[track.id] || 0;
                return (
                  <div
                    key={`${track.id}-${bustKey}`}
                    className={`w-full px-3.5 py-2.5 flex items-center gap-3 transition-colors min-h-[56px] ${
                      isSelected || isTrackChecked
                        ? 'bg-sky-50/90 border-l-[3px] border-l-[#0284C7]'
                        : 'hover:bg-slate-50'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={isTrackChecked}
                      aria-label={`Sélectionner ${isFolder ? 'le dossier' : 'la piste'} ${track.name}`}
                      onChange={() => toggleTrackSelection(track)}
                      className="w-4 h-4 shrink-0 rounded border-slate-300 text-sky-600 focus:ring-sky-500"
                    />
                    <button
                      type="button"
                      draggable={isDesktopApp}
                      onClick={(event) => handleTrackRowClick(track, event)}
                      onPointerDown={() => {
                        const entries = isTrackChecked ? selectedEntries : [track];
                        onPrepareEntriesForDrag(entries);
                      }}
                      onDragStart={(event) => {
                        const entries = isTrackChecked ? selectedEntries : [track];
                        onStartEntriesDrag(event, entries);
                      }}
                      className="min-w-0 flex-1 text-left flex items-center gap-3 cursor-pointer select-none"
                    >
                      {isFolder ? (
                        <div className="w-12 h-12 shrink-0 rounded-xl border border-amber-200 bg-amber-50 text-amber-700 flex items-center justify-center">
                          <Folder className="w-5 h-5" />
                        </div>
                      ) : (
                        <FileThumbnail entry={track} variant="compact" />
                      )}
                      <div className="min-w-0 flex-1">
                        <p
                          className={`text-xs sm:text-sm font-semibold truncate ${
                            isSelected ? 'text-[#0284C7]' : 'text-slate-900'
                          }`}
                        >
                          {track.name}
                        </p>
                        <p className="text-[11px] text-slate-500 tabular-nums truncate mt-0.5">
                          {isFolder
                            ? 'Dossier'
                            : `${ext} · ${formatBytes(track.size)} · ${formatDateRelative(track.modifiedAt)}`}
                        </p>
                      </div>
                    </button>
                  </div>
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
          {batchModeActive ? (
            <BatchAudioMetadataEditor
              tracks={selectedAudioTracks}
              fields={batchFields}
              loadingProgress={batchLoadingProgress}
              savingProgress={batchSavingProgress}
              trackStatuses={batchTrackStatuses}
              summaryMessage={batchSummaryMessage}
              summaryKind={batchSummaryKind}
              needsAllFilesAccess={batchNeedsAllFilesAccess}
              isNativeAndroid={isNativeAndroid}
              onRequestAllFilesAccess={onRequestAllFilesAccess}
              onFieldChange={handleBatchFieldChange}
              onFieldClear={handleBatchFieldClear}
              onFieldRevert={handleBatchFieldRevert}
              onApply={() => void handleApplyBatchMetadata()}
              onRemoveTrack={handleRemoveTrackFromBatch}
              onClearSelection={handleClearBatchSelection}
              onSwitchToSingle={() => setBatchEditDismissed(true)}
              onBackMobile={() => setMobileEditingOpen(false)}
            />
          ) : !selectedEntry ? (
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
                    onClick={() => void handleManualSave()}
                    className={`h-10 px-3 rounded-xl disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap ${
                      saveMode === 'copy'
                        ? 'bg-[#0284C7] hover:bg-sky-500'
                        : 'bg-emerald-600 hover:bg-emerald-500'
                    }`}
                  >
                    {saveStatus === 'saving' ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Save className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {saveMode === 'copy'
                        ? 'Créer copie'
                        : saveStatus === 'dirty'
                        ? 'Enregistrer'
                        : 'Sauver'}
                    </span>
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

              {/* Save Mode + Auto-Save Status + Cover Art Card */}
              <div className="p-4 border-b border-slate-100 bg-slate-50/60 space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <label
                    className={`flex items-center gap-2.5 px-3 py-2 rounded-xl border text-xs font-semibold cursor-pointer select-none transition-colors ${
                      saveMode === 'overwrite'
                        ? 'bg-emerald-50 border-emerald-400 text-emerald-900'
                        : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={saveMode === 'overwrite'}
                      onChange={() => setSaveMode('overwrite')}
                      className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                    />
                    <span className="truncate">Modifier et écraser</span>
                  </label>
                  <label
                    className={`flex items-center gap-2.5 px-3 py-2 rounded-xl border text-xs font-semibold cursor-pointer select-none transition-colors ${
                      saveMode === 'copy'
                        ? 'bg-sky-50 border-sky-400 text-sky-900'
                        : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={saveMode === 'copy'}
                      onChange={() => {
                        if (debounceTimerRef.current !== null) {
                          window.clearTimeout(debounceTimerRef.current);
                          debounceTimerRef.current = null;
                        }
                        setSaveMode('copy');
                      }}
                      className="rounded border-slate-300 text-sky-600 focus:ring-sky-500"
                    />
                    <span className="truncate">Créer une copie</span>
                  </label>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 text-xs min-h-[24px]">
                  <div className="flex items-center gap-2 min-w-0">
                    {saveStatus === 'loading' && (
                      <span className="inline-flex items-center gap-1.5 text-slate-600 font-medium">
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-600" />
                        Lecture des métadonnées binaires...
                      </span>
                    )}
                    {saveStatus === 'dirty' && (
                      <span className="inline-flex items-center gap-1.5 text-amber-700 font-semibold">
                        {saveMode === 'copy' ? (
                          <>
                            <Copy className="w-3.5 h-3.5" />
                            Modifications prêtes — cliquez sur « Créer copie »
                          </>
                        ) : (
                          <>
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            Modifications en attente d’enregistrement...
                          </>
                        )}
                      </span>
                    )}
                    {saveStatus === 'saving' && (
                      <span className="inline-flex items-center gap-1.5 text-sky-700 font-semibold">
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        {saveMode === 'copy'
                          ? 'Création de la copie audio...'
                          : 'Sauvegarde dans le fichier...'}
                      </span>
                    )}
                    {saveStatus === 'saved' && (
                      <span className="inline-flex items-center gap-1.5 text-emerald-700 font-semibold">
                        <Check className="w-3.5 h-3.5" />
                        {saveMode === 'copy' ? 'Copie enregistrée' : 'Enregistré'}
                        {lastSavedAt ? ` à ${new Date(lastSavedAt).toLocaleTimeString('fr-FR')}` : ''}
                        {wasElevatedSave ? ' · Admin UAC' : ''}
                      </span>
                    )}
                    {saveStatus === 'idle' && (
                      <span className="inline-flex items-center gap-1.5 text-slate-500 font-medium">
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                        {saveMode === 'copy'
                          ? 'Mode copie — le fichier source ne sera pas modifié'
                          : 'Sauvegarde directe dans le fichier source'}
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
                      onClick={() =>
                        void performBinarySave(
                          selectedEntry,
                          latestMetaRef.current,
                          forceAdminMode,
                          false,
                          true,
                          saveMode
                        )
                      }
                      className="h-8 px-3 rounded-lg bg-rose-600 text-white hover:bg-rose-700 text-xs font-semibold flex items-center gap-1 shrink-0"
                    >
                      <RefreshCw className="w-3 h-3" />
                      Réessayer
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
                      <button
                        type="button"
                        disabled={!meta.writable}
                        onClick={() => void handlePasteCoverFromClipboard()}
                        className="h-8 px-2.5 rounded-lg border border-sky-200 bg-sky-50 hover:bg-sky-100 disabled:opacity-50 text-xs font-semibold text-sky-700 flex items-center gap-1.5"
                      >
                        <ClipboardPaste className="w-3.5 h-3.5" />
                        Coller image
                      </button>
                      {meta.coverArt && (
                        <button
                          type="button"
                          onClick={() => void handleCopyCover()}
                          title="Copier cette pochette pour l'appliquer à d'autres pistes"
                          className="h-8 px-2.5 rounded-lg border border-sky-200 bg-sky-50 hover:bg-sky-100 text-xs font-semibold text-sky-700 flex items-center gap-1"
                        >
                          <Copy className="w-3.5 h-3.5" />
                          Copier pochette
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

                {copiedCover && (
                  <div className="rounded-xl border border-sky-200 bg-sky-50/80 px-3 py-2 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <img
                        src={copiedCover.dataUrl}
                        alt={copiedCover.sourceName}
                        className="w-8 h-8 rounded-lg object-cover border border-sky-200 shrink-0"
                      />
                      <div className="min-w-0">
                        <p className="text-[11px] font-semibold text-sky-950 truncate">
                          Pochette copiée · prête à appliquer
                        </p>
                        <p className="text-[10.5px] text-sky-700 truncate">
                          Source : {copiedCover.sourceName}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
                      {meta.writable && selectedEntry.id !== copiedCover.sourceTrackId && (
                        <button
                          type="button"
                          onClick={handleApplyCopiedCoverToCurrent}
                          className="h-7 px-2.5 rounded-lg bg-[#0284C7] hover:bg-sky-700 text-white text-[11px] font-semibold"
                        >
                          Appliquer sur cette piste
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={handleOpenApplyCoverModal}
                        className="h-7 px-2.5 rounded-lg border border-sky-300 bg-white hover:bg-sky-100 text-sky-800 text-[11px] font-semibold inline-flex items-center gap-1"
                      >
                        <Layers className="w-3 h-3" />
                        Appliquer à d’autres pistes
                      </button>
                      <button
                        type="button"
                        onClick={handleClearCopiedCover}
                        aria-label="Effacer la pochette copiée"
                        className="w-7 h-7 rounded-lg text-slate-500 hover:text-slate-700 hover:bg-sky-100 flex items-center justify-center"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* Clean Divider Metadata Form (inspired by Smart MP3 Tagger) */}
              <div className="divide-y divide-slate-200/80 px-4 sm:px-5 pb-4">
                {(saveStatus === 'error' || saveStatus === 'permission_required') && (
                  <div className="py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-rose-700 font-semibold">
                    <span className="inline-flex items-center gap-1.5 min-w-0">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                      <span>{saveError || 'Erreur d’écriture dans le fichier audio.'}</span>
                    </span>
                    {saveStatus === 'error' && (
                      <button
                        type="button"
                        onClick={() =>
                          void performBinarySave(
                            selectedEntry,
                            latestMetaRef.current,
                            forceAdminMode,
                            false,
                            true,
                            saveMode
                          )
                        }
                        className="h-7 px-2.5 rounded-lg bg-rose-600 text-white hover:bg-rose-700 text-[11px] font-semibold inline-flex items-center gap-1 shrink-0"
                      >
                        <RefreshCw className="w-3 h-3" />
                        Réessayer
                      </button>
                    )}
                  </div>
                )}

                <div className="py-3.5 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <span className="block text-[11px] font-medium text-slate-400">Title</span>
                      <input
                        ref={(el) => {
                          fieldInputRefs.current.title = el;
                        }}
                        type="text"
                        autoComplete="off"
                        disabled={!meta.writable || saveStatus === 'loading'}
                        defaultValue={meta.title}
                        onFocus={() => handleFieldFocus('title')}
                        onBlur={() => handleFieldBlur('title')}
                        onCompositionStart={() => handleFieldCompositionStart('title')}
                        onCompositionEnd={(e) => handleFieldCompositionEnd('title', e)}
                        onPaste={(e) => handleFieldPaste('title', e)}
                        onInput={(e) => handleFieldChange('title', e.currentTarget.value)}
                        placeholder="Titre de la piste"
                        className="w-full bg-transparent text-sm sm:text-base font-medium text-slate-900 placeholder:text-slate-400 focus:outline-none mt-0.5 disabled:opacity-60"
                      />
                    </div>
                    <button
                      type="button"
                      disabled={!meta.writable || saveStatus === 'loading'}
                      onClick={() => void handlePasteTextIntoField('title', 'Title')}
                      title="Coller dans Title"
                      aria-label="Coller dans Title"
                      className="w-8 h-8 rounded-lg border border-sky-200 bg-sky-50 hover:bg-sky-100 disabled:opacity-40 text-sky-700 flex items-center justify-center shrink-0"
                    >
                      <ClipboardPaste className="w-3.5 h-3.5" />
                    </button>
                    <Type className="w-4 h-4 text-slate-400 shrink-0" />
                  </div>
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
                    {filenameDiffersFromTitle && saveMode === 'overwrite' && (
                      <button
                        type="button"
                        onClick={() => {
                          const liveMeta = readLiveDomMeta();
                          setMeta(liveMeta);
                          void performBinarySave(
                            selectedEntry,
                            liveMeta,
                            forceAdminMode,
                            true,
                            true,
                            'overwrite'
                          );
                        }}
                        className="px-2 py-0.5 rounded-md bg-sky-50 text-sky-700 hover:bg-sky-100 font-semibold truncate max-w-full"
                      >
                        Renommer en « {targetFileNameFromTitle} »
                      </button>
                    )}
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 py-3.5">
                  <div className="min-w-0 flex-1">
                    <span className="block text-[11px] font-medium text-slate-400">Composer</span>
                    <input
                      ref={(el) => {
                        fieldInputRefs.current.composer = el;
                      }}
                      type="text"
                      autoComplete="off"
                      disabled={!meta.writable || saveStatus === 'loading'}
                      defaultValue={meta.composer}
                      onFocus={() => handleFieldFocus('composer')}
                      onBlur={() => handleFieldBlur('composer')}
                      onCompositionStart={() => handleFieldCompositionStart('composer')}
                      onCompositionEnd={(e) => handleFieldCompositionEnd('composer', e)}
                      onPaste={(e) => handleFieldPaste('composer', e)}
                      onInput={(e) => handleFieldChange('composer', e.currentTarget.value)}
                      placeholder="Compositeur"
                      className="w-full bg-transparent text-sm sm:text-base font-medium text-slate-900 placeholder:text-slate-400 focus:outline-none mt-0.5 disabled:opacity-60"
                    />
                  </div>
                  <button
                    type="button"
                    disabled={!meta.writable || saveStatus === 'loading'}
                    onClick={() => void handlePasteTextIntoField('composer', 'Composer')}
                    title="Coller dans Composer"
                    aria-label="Coller dans Composer"
                    className="w-8 h-8 rounded-lg border border-sky-200 bg-sky-50 hover:bg-sky-100 disabled:opacity-40 text-sky-700 flex items-center justify-center shrink-0"
                  >
                    <ClipboardPaste className="w-3.5 h-3.5" />
                  </button>
                  <Pencil className="w-4 h-4 text-slate-400 shrink-0" />
                </div>

                <div className="flex items-center justify-between gap-2 py-3.5">
                  <div className="min-w-0 flex-1">
                    <span className="block text-[11px] font-medium text-slate-400">Artist</span>
                    <input
                      ref={(el) => {
                        fieldInputRefs.current.artist = el;
                      }}
                      type="text"
                      autoComplete="off"
                      disabled={!meta.writable || saveStatus === 'loading'}
                      defaultValue={meta.artist}
                      onFocus={() => handleFieldFocus('artist')}
                      onBlur={() => handleFieldBlur('artist')}
                      onCompositionStart={() => handleFieldCompositionStart('artist')}
                      onCompositionEnd={(e) => handleFieldCompositionEnd('artist', e)}
                      onPaste={(e) => handleFieldPaste('artist', e)}
                      onInput={(e) => handleFieldChange('artist', e.currentTarget.value)}
                      placeholder="Artiste"
                      className="w-full bg-transparent text-sm sm:text-base font-medium text-slate-900 placeholder:text-slate-400 focus:outline-none mt-0.5 disabled:opacity-60"
                    />
                  </div>
                  <button
                    type="button"
                    disabled={!meta.writable || saveStatus === 'loading'}
                    onClick={() => void handlePasteTextIntoField('artist', 'Artist')}
                    title="Coller dans Artist"
                    aria-label="Coller dans Artist"
                    className="w-8 h-8 rounded-lg border border-sky-200 bg-sky-50 hover:bg-sky-100 disabled:opacity-40 text-sky-700 flex items-center justify-center shrink-0"
                  >
                    <ClipboardPaste className="w-3.5 h-3.5" />
                  </button>
                  <Mic className="w-4 h-4 text-slate-400 shrink-0" />
                </div>

                <div className="flex items-center justify-between gap-2 py-3.5">
                  <div className="min-w-0 flex-1">
                    <span className="block text-[11px] font-medium text-slate-400">Album artist</span>
                    <input
                      ref={(el) => {
                        fieldInputRefs.current.albumArtist = el;
                      }}
                      type="text"
                      autoComplete="off"
                      disabled={!meta.writable || saveStatus === 'loading'}
                      defaultValue={meta.albumArtist}
                      onFocus={() => handleFieldFocus('albumArtist')}
                      onBlur={() => handleFieldBlur('albumArtist')}
                      onCompositionStart={() => handleFieldCompositionStart('albumArtist')}
                      onCompositionEnd={(e) => handleFieldCompositionEnd('albumArtist', e)}
                      onPaste={(e) => handleFieldPaste('albumArtist', e)}
                      onInput={(e) => handleFieldChange('albumArtist', e.currentTarget.value)}
                      placeholder="Artiste de l'album"
                      className="w-full bg-transparent text-sm sm:text-base font-medium text-slate-900 placeholder:text-slate-400 focus:outline-none mt-0.5 disabled:opacity-60"
                    />
                  </div>
                  <button
                    type="button"
                    disabled={!meta.writable || saveStatus === 'loading'}
                    onClick={() => void handlePasteTextIntoField('albumArtist', 'Album artist')}
                    title="Coller dans Album artist"
                    aria-label="Coller dans Album artist"
                    className="w-8 h-8 rounded-lg border border-sky-200 bg-sky-50 hover:bg-sky-100 disabled:opacity-40 text-sky-700 flex items-center justify-center shrink-0"
                  >
                    <ClipboardPaste className="w-3.5 h-3.5" />
                  </button>
                  <Users className="w-4 h-4 text-slate-400 shrink-0" />
                </div>

                <div className="flex items-center justify-between gap-2 py-3.5">
                  <div className="min-w-0 flex-1">
                    <span className="block text-[11px] font-medium text-slate-400">Album</span>
                    <input
                      ref={(el) => {
                        fieldInputRefs.current.album = el;
                      }}
                      type="text"
                      autoComplete="off"
                      disabled={!meta.writable || saveStatus === 'loading'}
                      defaultValue={meta.album}
                      onFocus={() => handleFieldFocus('album')}
                      onBlur={() => handleFieldBlur('album')}
                      onCompositionStart={() => handleFieldCompositionStart('album')}
                      onCompositionEnd={(e) => handleFieldCompositionEnd('album', e)}
                      onPaste={(e) => handleFieldPaste('album', e)}
                      onInput={(e) => handleFieldChange('album', e.currentTarget.value)}
                      placeholder="Nom de l'album"
                      className="w-full bg-transparent text-sm sm:text-base font-medium text-slate-900 placeholder:text-slate-400 focus:outline-none mt-0.5 disabled:opacity-60"
                    />
                  </div>
                  <button
                    type="button"
                    disabled={!meta.writable || saveStatus === 'loading'}
                    onClick={() => void handlePasteTextIntoField('album', 'Album')}
                    title="Coller dans Album"
                    aria-label="Coller dans Album"
                    className="w-8 h-8 rounded-lg border border-sky-200 bg-sky-50 hover:bg-sky-100 disabled:opacity-40 text-sky-700 flex items-center justify-center shrink-0"
                  >
                    <ClipboardPaste className="w-3.5 h-3.5" />
                  </button>
                  <Disc3 className="w-4 h-4 text-slate-400 shrink-0" />
                </div>

                <div className="flex items-center justify-between gap-2 py-3.5">
                  <div className="min-w-0 flex-1">
                    <span className="block text-[11px] font-medium text-slate-400">Genre</span>
                    <input
                      ref={(el) => {
                        fieldInputRefs.current.genre = el;
                      }}
                      type="text"
                      autoComplete="off"
                      disabled={!meta.writable || saveStatus === 'loading'}
                      defaultValue={meta.genre}
                      onFocus={() => handleFieldFocus('genre')}
                      onBlur={() => handleFieldBlur('genre')}
                      onCompositionStart={() => handleFieldCompositionStart('genre')}
                      onCompositionEnd={(e) => handleFieldCompositionEnd('genre', e)}
                      onPaste={(e) => handleFieldPaste('genre', e)}
                      onInput={(e) => handleFieldChange('genre', e.currentTarget.value)}
                      placeholder="Genre musical"
                      className="w-full bg-transparent text-sm sm:text-base font-medium text-slate-900 placeholder:text-slate-400 focus:outline-none mt-0.5 disabled:opacity-60"
                    />
                  </div>
                  <button
                    type="button"
                    disabled={!meta.writable || saveStatus === 'loading'}
                    onClick={() => void handlePasteTextIntoField('genre', 'Genre')}
                    title="Coller dans Genre"
                    aria-label="Coller dans Genre"
                    className="w-8 h-8 rounded-lg border border-sky-200 bg-sky-50 hover:bg-sky-100 disabled:opacity-40 text-sky-700 flex items-center justify-center shrink-0"
                  >
                    <ClipboardPaste className="w-3.5 h-3.5" />
                  </button>
                  <Music className="w-4 h-4 text-slate-400 shrink-0" />
                </div>

                <div className="grid grid-cols-2 gap-4 py-3.5">
                  <div className="flex items-center justify-between gap-1.5 min-w-0">
                    <div className="min-w-0 flex-1">
                      <span className="block text-[11px] font-medium text-slate-400">Year</span>
                      <input
                        ref={(el) => {
                          fieldInputRefs.current.year = el;
                        }}
                        type="text"
                        inputMode="numeric"
                        autoComplete="off"
                        spellCheck={false}
                        disabled={!meta.writable || saveStatus === 'loading'}
                        defaultValue={meta.year}
                        onFocus={() => handleFieldFocus('year')}
                        onBlur={() => handleFieldBlur('year')}
                        onCompositionStart={() => handleFieldCompositionStart('year')}
                        onCompositionEnd={(e) => handleFieldCompositionEnd('year', e)}
                        onPaste={(e) => handleFieldPaste('year', e)}
                        onInput={(e) => handleFieldChange('year', e.currentTarget.value)}
                        placeholder="Année"
                        className="w-full bg-transparent text-sm sm:text-base font-medium text-slate-900 placeholder:text-slate-400 tabular-nums focus:outline-none mt-0.5 disabled:opacity-60"
                      />
                    </div>
                    <button
                      type="button"
                      disabled={!meta.writable || saveStatus === 'loading'}
                      onClick={() => void handlePasteTextIntoField('year', 'Year')}
                      title="Coller dans Year"
                      aria-label="Coller dans Year"
                      className="w-7 h-7 rounded-lg border border-sky-200 bg-sky-50 hover:bg-sky-100 disabled:opacity-40 text-sky-700 flex items-center justify-center shrink-0"
                    >
                      <ClipboardPaste className="w-3 h-3" />
                    </button>
                    <Calendar className="w-4 h-4 text-slate-400 shrink-0" />
                  </div>

                  <div className="flex items-center justify-between gap-1.5 min-w-0 pl-4 border-l border-slate-100">
                    <div className="min-w-0 flex-1">
                      <span className="block text-[11px] font-medium text-slate-400">Track</span>
                      <input
                        ref={(el) => {
                          fieldInputRefs.current.track = el;
                        }}
                        type="text"
                        autoComplete="off"
                        spellCheck={false}
                        disabled={!meta.writable || saveStatus === 'loading'}
                        defaultValue={meta.track}
                        onFocus={() => handleFieldFocus('track')}
                        onBlur={() => handleFieldBlur('track')}
                        onCompositionStart={() => handleFieldCompositionStart('track')}
                        onCompositionEnd={(e) => handleFieldCompositionEnd('track', e)}
                        onPaste={(e) => handleFieldPaste('track', e)}
                        onInput={(e) => handleFieldChange('track', e.currentTarget.value)}
                        placeholder="ex. 1/12"
                        className="w-full bg-transparent text-sm sm:text-base font-medium text-slate-900 placeholder:text-slate-400 tabular-nums focus:outline-none mt-0.5 disabled:opacity-60"
                      />
                    </div>
                    <button
                      type="button"
                      disabled={!meta.writable || saveStatus === 'loading'}
                      onClick={() => void handlePasteTextIntoField('track', 'Track')}
                      title="Coller dans Track"
                      aria-label="Coller dans Track"
                      className="w-7 h-7 rounded-lg border border-sky-200 bg-sky-50 hover:bg-sky-100 disabled:opacity-40 text-sky-700 flex items-center justify-center shrink-0"
                    >
                      <ClipboardPaste className="w-3 h-3" />
                    </button>
                    <Hash className="w-4 h-4 text-slate-400 shrink-0" />
                  </div>
                </div>

                {/* Lyrics Row (Always directly editable & pasteable from browser/OS clipboard) */}
                <div className="py-3.5 space-y-2">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-1.5">
                      <Captions className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                      <span className="text-[11px] font-medium text-slate-500">Lyrics / Paroles</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={!meta.writable || saveStatus === 'loading'}
                        onClick={() => void handlePasteLyricsFromClipboard()}
                        className="h-7 px-2.5 rounded-lg border border-sky-200 bg-sky-50 hover:bg-sky-100 disabled:opacity-50 text-[11px] font-semibold text-sky-700 inline-flex items-center gap-1"
                      >
                        <ClipboardPaste className="w-3 h-3" />
                        Coller
                      </button>
                      {meta.lyrics.length > 0 && (
                        <>
                          <button
                            type="button"
                            onClick={() => void (async () => {
                              try {
                                const text = lyricsTextareaRef.current?.value ?? meta.lyrics;
                                if (isNativeAndroid) {
                                  await PivotDeviceSync.writeClipboardText({ text });
                                } else if (navigator.clipboard?.writeText) {
                                  await navigator.clipboard.writeText(text);
                                } else {
                                  throw new Error('Presse-papiers indisponible.');
                                }
                                onNotify('Paroles copiées.');
                              } catch (err) {
                                onNotify(err instanceof Error ? err.message : 'Impossible de copier les paroles.');
                              }
                            })()}
                            className="h-7 px-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-[11px] font-semibold text-slate-600 inline-flex items-center gap-1"
                          >
                            <Copy className="w-3 h-3" />
                            Copier
                          </button>
                          <button
                            type="button"
                            disabled={!meta.writable || saveStatus === 'loading'}
                            onClick={() => setFieldValueProgrammatically('lyrics', '')}
                            className="h-7 px-2 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 disabled:opacity-50 text-[11px] font-semibold text-rose-700 inline-flex items-center gap-1"
                          >
                            <Trash2 className="w-3 h-3" />
                            Effacer
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                  <textarea
                    ref={(el) => {
                      lyricsTextareaRef.current = el;
                      fieldInputRefs.current.lyrics = el;
                    }}
                    rows={6}
                    disabled={!meta.writable || saveStatus === 'loading'}
                    defaultValue={meta.lyrics}
                    onFocus={() => handleFieldFocus('lyrics')}
                    onBlur={() => handleFieldBlur('lyrics')}
                    onCompositionStart={() => handleFieldCompositionStart('lyrics')}
                    onCompositionEnd={(e) => handleFieldCompositionEnd('lyrics', e)}
                    onPaste={(e) => handleFieldPaste('lyrics', e)}
                    onInput={(e) => handleFieldChange('lyrics', e.currentTarget.value)}
                    placeholder="Coller ou saisir les paroles / lyrics de la chanson..."
                    className="w-full rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-xs sm:text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-sky-400 focus:bg-white disabled:opacity-60 resize-y select-text"
                  />
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Multi-Track Cover Art Apply Modal */}
      {sharedFoldersOpen && (
        <div
          className="fixed inset-0 z-[70] flex items-end justify-center bg-slate-950/55 p-0 backdrop-blur-sm sm:items-center sm:p-4"
          role="presentation"
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="shared-audio-folders-title"
            className="w-full space-y-4 rounded-t-3xl bg-white p-5 shadow-2xl sm:max-w-lg sm:rounded-2xl"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 id="shared-audio-folders-title" className="text-base font-semibold text-slate-900">
                  Dossiers Windows partagés
                </h3>
                <p className="mt-1 text-sm text-slate-600">
                  Pivot affiche ici uniquement les dossiers activés pour le partage. Choisissez-en un
                  pour rechercher les pistes audio qu’il contient.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSharedFoldersOpen(false)}
                aria-label="Fermer"
                className="rounded-lg p-2 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {sharedFoldersLoading ? (
              <div className="flex items-center justify-center gap-2 py-8 text-sm text-slate-500">
                <Loader2 className="h-4 w-4 animate-spin" />
                Recherche des partages Windows…
              </div>
            ) : sharedFoldersError ? (
              <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-700">
                {sharedFoldersError}
              </p>
            ) : sharedFolders.length === 0 ? (
              <p className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-600">
                Aucun dossier partagé détecté. Activez le partage Windows sur un dossier contenant
                vos pistes audio, puis réessayez.
              </p>
            ) : (
              <div className="max-h-[55vh] space-y-2 overflow-y-auto">
                {sharedFolders.map((folder) => {
                  const scanning = scanningSharedFolder === folder.path;
                  return (
                    <button
                      key={`${folder.key}:${folder.path}`}
                      type="button"
                      disabled={Boolean(scanningSharedFolder)}
                      onClick={() => void handleScanSharedFolder(folder)}
                      className="flex w-full items-center gap-3 rounded-xl border border-slate-200 p-3 text-left hover:border-sky-300 hover:bg-sky-50/60 disabled:cursor-wait disabled:opacity-70"
                    >
                      {scanning ? (
                        <Loader2 className="h-5 w-5 shrink-0 animate-spin text-sky-600" />
                      ) : (
                        <Folder className="h-5 w-5 shrink-0 text-sky-600" />
                      )}
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-semibold text-slate-900">
                          {folder.label}
                        </span>
                        <span className="block truncate text-xs text-slate-500">{folder.path}</span>
                      </span>
                      <span className="text-xs font-semibold text-sky-700">
                        {scanning ? 'Scan…' : 'Rechercher'}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}

            <div className="flex justify-end border-t border-slate-100 pt-3">
              <button
                type="button"
                onClick={() => setSharedFoldersOpen(false)}
                className="h-9 rounded-xl border border-slate-200 px-4 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                Fermer
              </button>
            </div>
          </div>
        </div>
      )}

      {applyCoverModalOpen && copiedCover && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-[1px] flex items-center justify-center p-3 sm:p-4"
          onClick={() => {
            if (!applyingCoverProgress) setApplyCoverModalOpen(false);
          }}
        >
          <div
            className="w-full max-w-lg rounded-2xl bg-white border border-slate-200 shadow-2xl overflow-hidden flex flex-col max-h-[85vh]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between gap-3 bg-slate-50">
              <div className="flex items-center gap-2.5 min-w-0">
                <img
                  src={copiedCover.dataUrl}
                  alt={copiedCover.sourceName}
                  className="w-9 h-9 rounded-lg object-cover border border-slate-200 shrink-0"
                />
                <div className="min-w-0">
                  <h3 className="text-sm font-bold text-slate-900 truncate">
                    Appliquer la pochette à d’autres pistes
                  </h3>
                  <p className="text-[11px] text-slate-500 truncate">
                    Copiée depuis : {copiedCover.sourceName}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={Boolean(applyingCoverProgress)}
                onClick={() => setApplyCoverModalOpen(false)}
                className="w-8 h-8 rounded-lg text-slate-500 hover:bg-slate-200/70 flex items-center justify-center shrink-0 disabled:opacity-50"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3 border-b border-slate-100 space-y-2">
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  value={applyCoverSearch}
                  onChange={(e) => setApplyCoverSearch(e.target.value)}
                  placeholder="Filtrer les pistes audio..."
                  className="w-full h-9 pl-9 pr-3 rounded-xl border border-slate-200 bg-slate-50 text-xs sm:text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-sky-400 focus:bg-white"
                />
              </div>
              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-500">
                  {applyCoverTargetIds.size} piste(s) sélectionnée(s)
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      setApplyCoverTargetIds(new Set(applyCoverModalTracks.map((t) => t.id)))
                    }
                    className="text-sky-700 hover:underline font-semibold"
                  >
                    Tout sélectionner
                  </button>
                  {applyCoverTargetIds.size > 0 && (
                    <button
                      type="button"
                      onClick={() => setApplyCoverTargetIds(new Set())}
                      className="text-slate-500 hover:underline font-medium"
                    >
                      Désélectionner
                    </button>
                  )}
                </div>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
              {applyCoverModalTracks.length === 0 ? (
                <p className="p-6 text-center text-xs text-slate-500">
                  Aucune autre piste audio disponible.
                </p>
              ) : (
                applyCoverModalTracks.map((track) => {
                  const checked = applyCoverTargetIds.has(track.id);
                  return (
                    <label
                      key={track.id}
                      className={`px-3.5 py-2.5 flex items-center gap-3 cursor-pointer transition-colors ${
                        checked ? 'bg-sky-50/70' : 'hover:bg-slate-50'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={Boolean(applyingCoverProgress)}
                        onChange={(e) => {
                          setApplyCoverTargetIds((prev) => {
                            const next = new Set(prev);
                            if (e.target.checked) next.add(track.id);
                            else next.delete(track.id);
                            return next;
                          });
                        }}
                        className="rounded border-slate-300 text-sky-600 focus:ring-sky-500 shrink-0"
                      />
                      <FileThumbnail entry={track} variant="compact" />
                      <div className="min-w-0 flex-1">
                        <p className="text-xs sm:text-sm font-semibold text-slate-900 truncate">
                          {track.name}
                        </p>
                        <p className="text-[11px] text-slate-500 truncate">
                          {formatBytes(track.size)} · {formatDateRelative(track.modifiedAt)}
                        </p>
                      </div>
                    </label>
                  );
                })
              )}
            </div>

            <div className="px-4 py-3 border-t border-slate-100 bg-slate-50 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={Boolean(applyingCoverProgress)}
                onClick={() => setApplyCoverModalOpen(false)}
                className="h-9 px-3.5 rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 text-xs font-semibold disabled:opacity-50"
              >
                Annuler
              </button>
              <button
                type="button"
                disabled={applyCoverTargetIds.size === 0 || Boolean(applyingCoverProgress)}
                onClick={() => void handleConfirmApplyCoverToTracks()}
                className="h-9 px-4 rounded-xl bg-[#0284C7] hover:bg-sky-700 text-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50"
              >
                {applyingCoverProgress ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    Application {applyingCoverProgress.done}/{applyingCoverProgress.total}...
                  </>
                ) : (
                  <>
                    <Check className="w-3.5 h-3.5" />
                    Appliquer ({applyCoverTargetIds.size})
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
