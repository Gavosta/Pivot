import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AudioWaveform,
  Check,
  ChevronLeft,
  ChevronRight,
  ClipboardPaste,
  Copy,
  Crop,
  Download,
  FastForward,
  Folder,
  FolderOpen,
  HardDrive,
  Loader2,
  Maximize2,
  Pause,
  Play,
  Plus,
  Redo2,
  RefreshCw,
  Repeat,
  Rewind,
  Save,
  Scissors,
  Search,
  Server,
  SkipBack,
  SkipForward,
  Sliders,
  Square,
  Star,
  Trash2,
  Undo2,
  Upload,
  Volume2,
  VolumeX,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { Capacitor } from '@capacitor/core';
import type { FileEntry, NetworkConnection } from '../types/files';
import {
  ROOT_IDS,
  formatBytes,
  getFileBlob,
  isHiddenIniFilename,
  saveFileBytesToEntry,
  updateFileBlob,
  writeFileToSyncRootRelativePath,
} from '../services/fileStore';
import {
  type LanRemoteItem,
  browseFtpShare,
  browseSmbShare,
  browseWifiLanShare,
  deleteRemoteItem,
  downloadRemoteItemBytes,
  getLanUrlSubpath,
  uploadWifiLanFile,
} from '../services/lanWifiService';
import {
  deleteDesktopPath,
  deleteMobilePath,
  listDesktopDirectory,
  readDesktopFileBytes,
  readMobileFileBytes,
  statDesktopPaths,
  writeDesktopFileBytes,
  writeMobileFileBytes,
} from '../services/deviceSyncService';
import {
  type AudioCapabilities,
  type AudioExportFormat,
  type AudioProbeInfo,
  BITRATE_OPTIONS,
  CHANNEL_OPTIONS,
  EXPORT_FORMATS,
  SAMPLE_RATE_OPTIONS,
  type ServerAudioFile,
  WAV_DEPTH_OPTIONS,
  applyGainToBuffer,
  cloneAudioBuffer,
  computeChannelPeaks,
  convertAudioOnServer,
  createAudioContext,
  cutBufferRange,
  decodeAudioBytes,
  deleteServerAudioFile,
  encodeAudioBufferToWav,
  extractBufferRange,
  fadeBufferRegion,
  fetchAudioCapabilities,
  fetchServerAudioBytes,
  formatChannelLabel,
  formatRulerTime,
  formatTimecode,
  insertBufferAt,
  listServerAudioFiles,
  measurePeakAmplitudeFast,
  normalizeBuffer,
  probeAudioBytesOnServer,
  replaceFileExtension,
  replaceServerAudioFile,
  reverseBufferRegion,
  silenceBufferRegion,
  triggerBrowserDownload,
  trimBufferToRange,
  uploadServerAudioFile,
} from '../services/audioStudioEngine';
import {
  encodeFlacLocally,
  encodeMp3LocallyAsync,
  encodeMp4AacLocally,
  resampleAndRemixBuffer,
} from '../services/clientAudioEncoders';

export interface AuditionTabProps {
  audioFiles: FileEntry[];
  folders?: FileEntry[];
  favoriteServers?: NetworkConnection[];
  initialEntry?: FileEntry | null;
  onClearInitialEntry?: () => void;
  onNotify: (message: string) => void;
  onRefreshLibrary: () => Promise<void>;
  onLibraryEntryUpdated?: (previousId: string, updated: FileEntry) => void;
  onDeleteLibraryFile: (entry: FileEntry) => Promise<void>;
  onImportToLibrary?: (files: File[]) => Promise<FileEntry | null>;
  onRegisterDesktopAudio?: (entries: FileEntry[]) => void;
  onOpenNetwork?: () => void;
}

type TrackOrigin = 'library' | 'server' | 'remote-server' | 'local-upload' | 'direct-handle';
type SourceFilter = 'all' | 'device' | 'server';
type BottomSideTab = 'effects' | 'export';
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

interface RemoteTrackRef {
  connection: NetworkConnection;
  item: LanRemoteItem;
  subPath: string;
}

interface UnifiedTrackItem {
  key: string;
  origin: TrackOrigin;
  id: string;
  name: string;
  size: number;
  mimeType: string;
  modifiedAt: number;
  folderSegments?: string[];
  entry?: FileEntry;
  serverFile?: ServerAudioFile;
  remoteRef?: RemoteTrackRef;
  rawBytes?: Uint8Array;
  fileHandle?: FileSystemFileHandle;
  parentDirHandle?: FileSystemDirectoryHandle;
}

interface FilePickerAcceptType {
  description?: string;
  accept: Record<string, string[]>;
}

interface WindowWithFilePickers {
  showOpenFilePicker?: (opts?: {
    multiple?: boolean;
    excludeAcceptAllOption?: boolean;
    types?: FilePickerAcceptType[];
  }) => Promise<FileSystemFileHandle[]>;
  showSaveFilePicker?: (opts?: {
    suggestedName?: string;
    types?: FilePickerAcceptType[];
  }) => Promise<FileSystemFileHandle>;
  showDirectoryPicker?: (opts?: {
    mode?: 'read' | 'readwrite';
  }) => Promise<FileSystemDirectoryHandle>;
  pivotDesktop?: {
    isElectron?: boolean;
    getPathForFile?: (f: File) => string;
  };
}

const AUDIO_PICKER_TYPES: FilePickerAcceptType[] = [
  {
    description: 'Fichiers audio',
    accept: {
      'audio/*': ['.mp3', '.wav', '.flac', '.m4a', '.aac', '.ogg', '.opus', '.wma', '.aiff', '.aif'],
      'video/mp4': ['.mp4'],
    },
  },
];

function getFileExtensionLower(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot >= 0 ? name.slice(dot + 1).toLowerCase() : '';
}

function isElectronDesktopBridge(): boolean {
  if (typeof window === 'undefined') return false;
  return Boolean((window as unknown as WindowWithFilePickers).pivotDesktop?.isElectron);
}

function canUseDirectOpenFilePicker(): boolean {
  if (typeof window === 'undefined') return false;
  if (Capacitor.isNativePlatform()) return false;
  if (isElectronDesktopBridge()) return false;
  return typeof (window as unknown as WindowWithFilePickers).showOpenFilePicker === 'function';
}

async function ensureHandleReadWritePermission(
  handle: FileSystemFileHandle
): Promise<boolean> {
  const permHandle = handle as unknown as {
    queryPermission?: (opts: { mode: 'read' | 'readwrite' }) => Promise<string>;
    requestPermission?: (opts: { mode: 'read' | 'readwrite' }) => Promise<string>;
  };
  try {
    if (typeof permHandle.queryPermission === 'function') {
      const current = await permHandle.queryPermission({ mode: 'readwrite' });
      if (current === 'granted') return true;
    }
    if (typeof permHandle.requestPermission === 'function') {
      const requested = await permHandle.requestPermission({ mode: 'readwrite' });
      return requested === 'granted';
    }
    return true;
  } catch {
    return false;
  }
}

async function writeBytesToFileHandle(
  handle: FileSystemFileHandle,
  bytes: Uint8Array
): Promise<void> {
  const granted = await ensureHandleReadWritePermission(handle);
  if (!granted) {
    throw new Error('Permission d’écriture refusée sur le fichier source.');
  }
  const writable = await handle.createWritable();
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  await writable.write(copy);
  await writable.close();
}

async function ensureDirectoryReadWritePermission(
  handle: FileSystemDirectoryHandle
): Promise<boolean> {
  const permHandle = handle as unknown as {
    queryPermission?: (opts: { mode: 'read' | 'readwrite' }) => Promise<string>;
    requestPermission?: (opts: { mode: 'read' | 'readwrite' }) => Promise<string>;
  };
  try {
    if (typeof permHandle.queryPermission === 'function') {
      const current = await permHandle.queryPermission({ mode: 'readwrite' });
      if (current === 'granted') return true;
    }
    if (typeof permHandle.requestPermission === 'function') {
      const requested = await permHandle.requestPermission({ mode: 'readwrite' });
      return requested === 'granted';
    }
    return true;
  } catch {
    return false;
  }
}

function hasRealEntryBacking(entry: FileEntry): boolean {
  return Boolean(
    ((entry.source === 'desktop-device' || entry.id.startsWith('desktop-fs::')) &&
      entry.devicePath) ||
      ((entry.source === 'android-device' || entry.id.startsWith('mobile-fs::')) &&
        (entry.devicePath || entry.deviceUri)) ||
      (entry.source === 'folder-sync' && entry.syncRootId && entry.relativePath)
  );
}

function hasDirectExportTarget(item: UnifiedTrackItem): boolean {
  if (item.origin === 'server' && item.serverFile) return true;
  if (item.origin === 'remote-server' && item.remoteRef) return true;
  if (item.origin === 'direct-handle' && item.fileHandle) return true;
  if (item.origin === 'library' && item.entry && hasRealEntryBacking(item.entry)) return true;
  return false;
}

function getDirectExportPathLabel(item: UnifiedTrackItem): string {
  if (item.origin === 'library' && item.entry) {
    if (item.entry.devicePath) return item.entry.devicePath;
    if (item.entry.relativePath) return item.entry.relativePath;
    if (item.entry.deviceUri) return item.entry.deviceUri;
  }
  if (item.origin === 'direct-handle' && item.fileHandle) {
    const segs = item.folderSegments?.filter(Boolean) || [];
    return segs.length > 0 ? `${segs.join(' / ')} / ${item.name}` : item.name;
  }
  if (item.origin === 'remote-server' && item.remoteRef) {
    const prefix = item.remoteRef.subPath ? `${item.remoteRef.subPath.replace(/\/$/, '')}/` : '';
    return `${item.remoteRef.connection.name}: ${prefix}${item.name}`;
  }
  if (item.origin === 'server' && item.serverFile) {
    return `Serveur Studio / ${item.serverFile.name}`;
  }
  return '';
}

interface WebkitFsEntryLike {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
  file?: (success: (file: File) => void, error?: () => void) => void;
  createReader?: () => {
    readEntries: (success: (entries: WebkitFsEntryLike[]) => void, error?: () => void) => void;
  };
}

async function collectAudioFromDirectoryHandle(
  dirHandle: FileSystemDirectoryHandle,
  folderSegments: string[],
  out: UnifiedTrackItem[],
  depth = 0,
  maxItems = 1000
): Promise<void> {
  if (depth > 8 || out.length >= maxItems) return;
  const iterable = dirHandle as unknown as AsyncIterable<[string, FileSystemHandle]>;
  for await (const [name, handle] of iterable) {
    if (out.length >= maxItems) break;
    if (!name || name.startsWith('.') || isHiddenIniFilename(name)) continue;
    if (handle.kind === 'directory') {
      await collectAudioFromDirectoryHandle(
        handle as FileSystemDirectoryHandle,
        [...folderSegments, name],
        out,
        depth + 1,
        maxItems
      );
    } else if (handle.kind === 'file' && AUDIO_EXT_RE.test(name)) {
      try {
        const fh = handle as FileSystemFileHandle;
        const file = await fh.getFile();
        const relKey = [...folderSegments, file.name].join('/');
        out.push({
          key: `direct::${relKey}`,
          origin: 'direct-handle',
          id: `direct::${relKey}`,
          name: file.name,
          size: file.size,
          mimeType: file.type || guessAudioMimeFromName(file.name),
          modifiedAt: file.lastModified || Date.now(),
          folderSegments: folderSegments.length > 0 ? folderSegments : ['Source directe'],
          fileHandle: fh,
          parentDirHandle: dirHandle,
        });
      } catch {
        // Skip unreadable file
      }
    }
  }
}

async function collectAudioFromDesktopDirectory(
  dirPath: string,
  folderSegments: string[],
  out: FileEntry[],
  depth = 0,
  maxItems = 1000
): Promise<void> {
  if (depth > 8 || out.length >= maxItems) return;
  try {
    const listing = await listDesktopDirectory(dirPath);
    for (const item of listing.items || []) {
      if (out.length >= maxItems) break;
      if (!item.name || item.name.startsWith('.') || isHiddenIniFilename(item.name)) continue;
      if (item.isDirectory) {
        await collectAudioFromDesktopDirectory(
          item.path,
          [...folderSegments, item.name],
          out,
          depth + 1,
          maxItems
        );
      } else if (AUDIO_EXT_RE.test(item.name)) {
        const nowTs = Date.now();
        out.push({
          id: `desktop-fs::${item.path}`,
          name: item.name,
          parentId: ROOT_IDS.MUSIC,
          kind: 'audio',
          size: item.size || 0,
          mimeType: item.mimeType || guessAudioMimeFromName(item.name),
          createdAt: item.modifiedAt || nowTs,
          modifiedAt: item.modifiedAt || nowTs,
          trashed: false,
          source: 'desktop-device',
          devicePath: item.path,
          parentFolderName: folderSegments[folderSegments.length - 1] || 'PC',
          relativePath: [...folderSegments, item.name].join('/'),
        });
      }
    }
  } catch {
    // Skip inaccessible subfolder
  }
}

async function collectAudioFromWebkitEntry(
  entry: WebkitFsEntryLike,
  folderSegments: string[],
  out: Array<{ file: File; folderSegments: string[] }>,
  depth = 0,
  maxItems = 1000
): Promise<void> {
  if (depth > 8 || out.length >= maxItems) return;
  if (entry.isDirectory && entry.createReader) {
    const reader = entry.createReader();
    const children: WebkitFsEntryLike[] = [];
    while (true) {
      const batch = await new Promise<WebkitFsEntryLike[]>((resolve) => {
        reader.readEntries(
          (res) => resolve(res || []),
          () => resolve([])
        );
      });
      if (batch.length === 0) break;
      children.push(...batch);
    }
    const nextSegments = [...folderSegments, entry.name || 'Dossier'];
    for (const child of children) {
      await collectAudioFromWebkitEntry(child, nextSegments, out, depth + 1, maxItems);
    }
  } else if (entry.isFile && entry.file && AUDIO_EXT_RE.test(entry.name || '')) {
    const file = await new Promise<File | null>((resolve) => {
      entry.file!(
        (f) => resolve(f),
        () => resolve(null)
      );
    });
    if (file) {
      out.push({ file, folderSegments });
    }
  }
}

interface ActiveSession {
  item: UnifiedTrackItem;
  sourceBytes: Uint8Array;
  buffer: AudioBuffer;
  undoStack: AudioBuffer[];
  redoStack: AudioBuffer[];
  probe: AudioProbeInfo | null;
  dirty: boolean;
}

const DB_MARKS = [0, -3, -6, -12, -18];
const WAVEFORM_GREEN = '#0DF29E';
const BG_WAVE = '#050807';
const MAX_UNDO_STEPS = 12;
const STUDIO_SERVER_ID = '__studio_server__';
const AUDIO_EXT_RE = /\.(mp3|wav|flac|m4a|mp4|aac|ogg|opus|wma|aiff?|alac|webm)$/i;

const ROOT_LABELS: Record<string, string> = {
  [ROOT_IDS.MUSIC]: 'Musique',
  [ROOT_IDS.DOWNLOADS]: 'Téléchargements',
  [ROOT_IDS.DOCUMENTS]: 'Documents',
  [ROOT_IDS.VIDEOS]: 'Vidéos',
  [ROOT_IDS.DCIM]: 'Images',
  [ROOT_IDS.PRIMARY]: 'Stockage principal',
};

function normalizeTopFolderLabel(segment: string): string {
  const lower = segment.toLowerCase();
  if (lower === 'music') return 'Musique';
  if (lower === 'download' || lower === 'downloads') return 'Téléchargements';
  if (lower === 'documents' || lower === 'document') return 'Documents';
  if (lower === 'movies' || lower === 'video' || lower === 'videos') return 'Vidéos';
  if (lower === 'pictures' || lower === 'dcim') return 'Images';
  return segment;
}

function extractFolderSegmentsFromEntry(
  entry: FileEntry,
  folderById: Map<string, FileEntry>
): string[] {
  // 1. Relative path from folder-sync / imported tree
  if (entry.relativePath) {
    const clean = entry.relativePath.replace(/\\/g, '/').replace(/^\/+/, '');
    const parts = clean.split('/').filter(Boolean);
    if (parts.length > 1) {
      const dirs = parts.slice(0, -1);
      dirs[0] = normalizeTopFolderLabel(dirs[0]);
      return dirs;
    }
  }

  // 2. Real device filesystem path (Android or Windows)
  if (entry.devicePath) {
    let norm = entry.devicePath.replace(/\\/g, '/');
    norm = norm.replace(/^\/storage\/emulated\/\d+\/?/i, '');
    norm = norm.replace(/^\/sdcard\/?/i, '');
    norm = norm.replace(/^[a-zA-Z]:\/Users\/[^/]+\/?/i, '');
    norm = norm.replace(/^[a-zA-Z]:\/+/, '');
    norm = norm.replace(/^\/+/, '');
    const parts = norm.split('/').filter(Boolean);
    if (parts.length > 1) {
      const dirs = parts.slice(0, -1);
      dirs[0] = normalizeTopFolderLabel(dirs[0]);
      return dirs;
    }
  }

  // 3. Walk parentId folder chain
  const chain: string[] = [];
  let cursor = entry.parentId;
  const visited = new Set<string>();
  while (cursor && !visited.has(cursor)) {
    visited.add(cursor);
    if (ROOT_LABELS[cursor]) {
      chain.unshift(ROOT_LABELS[cursor]);
      break;
    }
    const folder = folderById.get(cursor);
    if (!folder) break;
    chain.unshift(folder.name);
    cursor = folder.parentId;
  }
  if (chain.length > 0) return chain;

  // 4. Fallback parentFolderName
  if (entry.parentFolderName && entry.parentFolderName.trim()) {
    return [normalizeTopFolderLabel(entry.parentFolderName.trim())];
  }
  return [];
}

function buildRemoteSubPathForDir(
  conn: NetworkConnection,
  currentSubPath: string,
  item: LanRemoteItem
): string {
  if (conn.protocol === 'SMB' && item.smbPath) {
    return item.smbPath.replace(/^\/+/, '');
  }
  if (conn.protocol === 'FTP' && item.ftpPath) {
    return item.ftpPath.replace(/^\/+/, '');
  }
  const relFromBase = getLanUrlSubpath(conn.host, conn.port, item.url);
  if (relFromBase) return relFromBase;
  return currentSubPath ? `${currentSubPath.replace(/\/$/, '')}/${item.name}` : item.name;
}

function getRemoteItemKey(item: LanRemoteItem): string {
  return item.smbPath || item.ftpPath || item.url || item.name;
}

function guessAudioMimeFromName(name: string): string {
  const ext = name.split('.').pop()?.toLowerCase() || '';
  if (ext === 'mp3') return 'audio/mpeg';
  if (ext === 'wav') return 'audio/wav';
  if (ext === 'flac') return 'audio/flac';
  if (ext === 'm4a' || ext === 'aac' || ext === 'mp4') return 'audio/mp4';
  if (ext === 'ogg' || ext === 'opus') return 'audio/ogg';
  if (ext === 'webm') return 'audio/webm';
  return 'audio/mpeg';
}

export function AuditionTab({
  audioFiles,
  folders = [],
  favoriteServers = [],
  initialEntry = null,
  onClearInitialEntry,
  onNotify,
  onRefreshLibrary,
  onLibraryEntryUpdated,
  onDeleteLibraryFile,
  onImportToLibrary,
  onRegisterDesktopAudio,
  onOpenNetwork,
}: AuditionTabProps) {
  // Capabilities & Server library
  const [capabilities, setCapabilities] = useState<AudioCapabilities | null>(null);
  const [serverFiles, setServerFiles] = useState<ServerAudioFile[]>([]);
  const [loadingServerList, setLoadingServerList] = useState(false);

  // Sidebar navigation & filtering
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [bottomSideTab, setBottomSideTab] = useState<BottomSideTab>('effects');
  const [deviceFolderPath, setDeviceFolderPath] = useState<string[]>([]);
  const [activeServerId, setActiveServerId] = useState<string | null>(null);
  const [serverSubPath, setServerSubPath] = useState('');
  const [remoteServerItems, setRemoteServerItems] = useState<LanRemoteItem[]>([]);
  const [loadingRemoteDir, setLoadingRemoteDir] = useState(false);
  const [remoteDirError, setRemoteDirError] = useState<string | null>(null);

  // Session state
  const [session, setSession] = useState<ActiveSession | null>(null);
  const [localImports, setLocalImports] = useState<UnifiedTrackItem[]>([]);
  const [loadingTrackKey, setLoadingTrackKey] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [busyProgress, setBusyProgress] = useState<number | null>(null);
  const [statusText, setStatusText] = useState('Arrêté');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Transport & playback (Web Audio API for exact live gain & selection playback)
  const [isPlaying, setIsPlaying] = useState(false);
  const [playheadSec, setPlayheadSec] = useState(0);
  const [loopEnabled, setLoopEnabled] = useState(false);
  const [muted, setMuted] = useState(false);
  const [monitorVolume, setMonitorVolume] = useState(0.9);
  const [liveGainDb, setLiveGainDb] = useState(0);

  // Zoom & Selection
  const [viewStartSec, setViewStartSec] = useState(0);
  const [viewEndSec, setViewEndSec] = useState(1);
  const [selStartSec, setSelStartSec] = useState<number | null>(null);
  const [selEndSec, setSelEndSec] = useState<number | null>(null);

  // DSP Effects params
  const [effectGainDb, setEffectGainDb] = useState(0);
  const normalizeTargetDb = -0.1;

  // Conversion / Export params
  const [exportFormat, setExportFormat] = useState<AudioExportFormat>('mp3');
  const [exportBitrate, setExportBitrate] = useState<number>(320);
  const [exportSampleRate, setExportSampleRate] = useState<number>(48000);
  const [exportChannels, setExportChannels] = useState<number>(2);
  const [exportWavDepth, setExportWavDepth] = useState<16 | 24 | 32>(24);
  const [saveMode, setSaveMode] = useState<AudioSaveMode>('overwrite');
  const [confirmOverwriteOpen, setConfirmOverwriteOpen] = useState(false);
  const [confirmDeleteItem, setConfirmDeleteItem] = useState<UnifiedTrackItem | null>(null);
  const [refreshingDeviceList, setRefreshingDeviceList] = useState(false);
  const [isDragOver, setIsDragOver] = useState(false);
  const [audioClipboard, setAudioClipboard] = useState<AudioBuffer | null>(null);
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    clickSec: number;
  } | null>(null);

  const [canvasSizeTick, setCanvasSizeTick] = useState(0);

  // Refs
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const linkSourceInputRef = useRef<HTMLInputElement | null>(null);
  const dragDepthRef = useRef(0);
  const waveformContainerRef = useRef<HTMLDivElement | null>(null);
  const overviewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const overviewDragRef = useRef<{
    mode: 'pan' | 'resize-start' | 'resize-end';
    startX: number;
    initStart: number;
    initEnd: number;
  } | null>(null);
  const mainCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const contextMenuRef = useRef<HTMLDivElement | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const sourceNodeRef = useRef<AudioBufferSourceNode | null>(null);
  const gainNodeRef = useRef<GainNode | null>(null);
  const masterGainNodeRef = useRef<GainNode | null>(null);
  const playStartCtxTimeRef = useRef(0);
  const playStartOffsetSecRef = useRef(0);
  const playLoopEndSecRef = useRef<number | null>(null);
  const rafRef = useRef<number | null>(null);
  const playheadRef = useRef(0);
  const mainPlayheadRef = useRef<HTMLDivElement | null>(null);
  const overviewPlayheadRef = useRef<HTMLDivElement | null>(null);
  const timecodeElRef = useRef<HTMLDivElement | null>(null);
  const sessionRef = useRef<ActiveSession | null>(null);
  const mainCanvasRectRef = useRef<DOMRect | null>(null);
  const overviewCanvasRectRef = useRef<DOMRect | null>(null);
  const mainCanvasSizeRef = useRef<{ w: number; h: number; dpr: number }>({ w: 0, h: 0, dpr: 1 });
  const overviewCanvasSizeRef = useRef<{ w: number; h: number; dpr: number }>({ w: 0, h: 0, dpr: 1 });
  const mainPeaksCacheRef = useRef<{
    buffer: AudioBuffer | null;
    start: number;
    end: number;
    plotW: number;
    lanes: Array<{ min: Float32Array; max: Float32Array }>;
  }>({ buffer: null, start: -1, end: -1, plotW: -1, lanes: [] });
  const overviewPeaksCacheRef = useRef<{
    buffer: AudioBuffer | null;
    width: number;
    lanes: Array<{ min: Float32Array; max: Float32Array }>;
  }>({ buffer: null, width: -1, lanes: [] });
  const gestureRafRef = useRef<number | null>(null);
  const viewCommitTimerRef = useRef<number | null>(null);
  const dragStateRef = useRef<{
    active: boolean;
    anchorSec: number;
    moved: boolean;
    panStartX: number;
    panInitStart: number;
    panInitEnd: number;
  }>({ active: false, anchorSec: 0, moved: false, panStartX: 0, panInitStart: 0, panInitEnd: 0 });
  const viewRangeRef = useRef({ start: 0, end: 1, duration: 0 });
  const pinchStateRef = useRef<{ dist: number; midX: number } | null>(null);

  sessionRef.current = session;
  playheadRef.current = playheadRef.current || 0;

  useEffect(() => {
    viewRangeRef.current = {
      start: viewStartSec,
      end: viewEndSec,
      duration: session?.buffer.duration ?? 0,
    };
  }, [viewStartSec, viewEndSec, session]);

  const loadServerList = useCallback(async () => {
    setLoadingServerList(true);
    try {
      const list = await listServerAudioFiles();
      setServerFiles(list);
    } finally {
      setLoadingServerList(false);
    }
  }, []);

  useEffect(() => {
    void fetchAudioCapabilities().then((caps) => setCapabilities(caps));
    void loadServerList();
  }, [loadServerList]);

  const folderById = useMemo(() => {
    const map = new Map<string, FileEntry>();
    for (const f of folders) {
      map.set(f.id, f);
    }
    return map;
  }, [folders]);

  // Combined unified track list with resolved folder segments
  const allTracks = useMemo<UnifiedTrackItem[]>(() => {
    const libItems: UnifiedTrackItem[] = audioFiles.map((entry) => ({
      key: `library::${entry.id}`,
      origin: 'library',
      id: entry.id,
      name: entry.name,
      size: entry.size,
      mimeType: entry.mimeType || 'audio/mpeg',
      modifiedAt: entry.modifiedAt,
      folderSegments: extractFolderSegmentsFromEntry(entry, folderById),
      entry,
    }));
    const srvItems: UnifiedTrackItem[] = serverFiles.map((sf) => ({
      key: `server::${sf.id}`,
      origin: 'server',
      id: sf.id,
      name: sf.name,
      size: sf.size,
      mimeType: sf.mimeType || 'audio/mpeg',
      modifiedAt: sf.modifiedAt,
      folderSegments: ['Serveur Studio'],
      serverFile: sf,
    }));
    return [...localImports, ...srvItems, ...libItems];
  }, [audioFiles, serverFiles, localImports, folderById]);

  const activeFavoriteServer = useMemo(
    () =>
      activeServerId && activeServerId !== STUDIO_SERVER_ID
        ? favoriteServers.find((c) => c.id === activeServerId) || null
        : null,
    [activeServerId, favoriteServers]
  );

  const loadRemoteServerFolder = useCallback(
    async (conn: NetworkConnection, pathToLoad: string) => {
      setLoadingRemoteDir(true);
      setRemoteDirError(null);
      try {
        let rawItems: LanRemoteItem[] = [];
        if (conn.protocol === 'SMB') {
          const res = await browseSmbShare(conn, pathToLoad);
          rawItems = res.items || [];
        } else if (conn.protocol === 'FTP') {
          rawItems = (await browseFtpShare(conn, pathToLoad)) || [];
        } else if (conn.protocol === 'Wi-Fi (LAN)' || conn.protocol === 'WebDAV') {
          rawItems =
            (await browseWifiLanShare(
              conn.host,
              conn.port,
              pathToLoad,
              conn.username,
              conn.password,
              conn.anonymous
            )) || [];
        } else {
          throw new Error(
            `Le protocole ${conn.protocol} n’est pas encore pris en charge ici. Utilisez SMB, FTP, WebDAV ou Wi-Fi (LAN).`
          );
        }

        const filtered = rawItems
          .filter((item) => {
            if (item.isDirectory) return true;
            if (isHiddenIniFilename(item.name)) return false;
            return AUDIO_EXT_RE.test(item.name);
          })
          .sort((a, b) => {
            if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
            return a.name.localeCompare(b.name, 'fr', { sensitivity: 'base' });
          });

        setRemoteServerItems(filtered);
      } catch (err) {
        setRemoteServerItems([]);
        setRemoteDirError(
          err instanceof Error ? err.message : 'Impossible d’ouvrir ce dossier serveur.'
        );
      } finally {
        setLoadingRemoteDir(false);
      }
    },
    []
  );

  const handleOpenFavoriteServer = useCallback(
    (conn: NetworkConnection) => {
      const initialPath =
        conn.protocol === 'SMB' && conn.shareName
          ? conn.shareName.replace(/^\/+|\/+$/g, '')
          : '';
      setActiveServerId(conn.id);
      setServerSubPath(initialPath);
      setSearchQuery('');
      void loadRemoteServerFolder(conn, initialPath);
    },
    [loadRemoteServerFolder]
  );

  const handleRemoteNavigateBack = useCallback(() => {
    if (!activeFavoriteServer) {
      setActiveServerId(null);
      setServerSubPath('');
      setRemoteServerItems([]);
      setRemoteDirError(null);
      return;
    }
    const clean = serverSubPath.replace(/^\/+|\/+$/g, '');
    const rootShare =
      activeFavoriteServer.protocol === 'SMB' && activeFavoriteServer.shareName
        ? activeFavoriteServer.shareName.replace(/^\/+|\/+$/g, '')
        : '';
    if (!clean || clean === rootShare) {
      setActiveServerId(null);
      setServerSubPath('');
      setRemoteServerItems([]);
      setRemoteDirError(null);
      return;
    }
    const parts = clean.split('/').filter(Boolean);
    parts.pop();
    const parentPath = parts.join('/');
    setServerSubPath(parentPath);
    void loadRemoteServerFolder(activeFavoriteServer, parentPath);
  }, [activeFavoriteServer, serverSubPath, loadRemoteServerFolder]);

  const filteredTracks = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allTracks.filter((item) => {
      if (sourceFilter === 'device' && (item.origin === 'server' || item.origin === 'remote-server')) {
        return false;
      }
      if (sourceFilter === 'server' && item.origin !== 'server') return false;
      if (q && !item.name.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [allTracks, sourceFilter, searchQuery]);

  // Folder view computation for Tous & Mobile / PC
  const deviceFolderView = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const sourceTracks = allTracks.filter((item) => {
      if (sourceFilter === 'device' && (item.origin === 'server' || item.origin === 'remote-server')) {
        return false;
      }
      if (sourceFilter === 'server') return false;
      return true;
    });

    if (q) {
      return {
        folders: [] as Array<{ name: string; count: number }>,
        tracks: sourceTracks.filter(
          (item) =>
            item.name.toLowerCase().includes(q) ||
            (item.folderSegments || []).some((s) => s.toLowerCase().includes(q))
        ),
        searching: true,
      };
    }

    const folderCounts = new Map<string, number>();
    const directTracks: UnifiedTrackItem[] = [];

    for (const item of sourceTracks) {
      const segs = item.folderSegments || [];
      if (segs.length < deviceFolderPath.length) continue;
      let matchesPrefix = true;
      for (let i = 0; i < deviceFolderPath.length; i += 1) {
        if (segs[i].toLowerCase() !== deviceFolderPath[i].toLowerCase()) {
          matchesPrefix = false;
          break;
        }
      }
      if (!matchesPrefix) continue;

      if (segs.length > deviceFolderPath.length) {
        const nextFolder = segs[deviceFolderPath.length];
        folderCounts.set(nextFolder, (folderCounts.get(nextFolder) || 0) + 1);
      } else {
        directTracks.push(item);
      }
    }

    const folderRows = Array.from(folderCounts.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => a.name.localeCompare(b.name, 'fr', { sensitivity: 'base' }));

    directTracks.sort((a, b) => a.name.localeCompare(b.name, 'fr', { sensitivity: 'base' }));

    return {
      folders: folderRows,
      tracks: directTracks,
      searching: false,
    };
  }, [allTracks, sourceFilter, searchQuery, deviceFolderPath]);

  const filteredRemoteItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return remoteServerItems;
    return remoteServerItems.filter((item) => item.name.toLowerCase().includes(q));
  }, [remoteServerItems, searchQuery]);

  const filteredFavoriteServers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return favoriteServers;
    return favoriteServers.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.host.toLowerCase().includes(q) ||
        c.protocol.toLowerCase().includes(q)
    );
  }, [favoriteServers, searchQuery]);

  const hasSelection =
    selStartSec !== null && selEndSec !== null && Math.abs(selEndSec - selStartSec) > 0.02;
  const normalizedSel = useMemo(() => {
    if (!hasSelection || selStartSec === null || selEndSec === null) return null;
    return {
      start: Math.min(selStartSec, selEndSec),
      end: Math.max(selStartSec, selEndSec),
    };
  }, [hasSelection, selStartSec, selEndSec]);

  const normalizedSelRef = useRef<{ start: number; end: number } | null>(null);
  normalizedSelRef.current = normalizedSel;
  const liveGainDbRef = useRef(0);
  liveGainDbRef.current = liveGainDb;

  const getScopedGainLinear = useCallback((timeSec: number) => {
    const gainDb = liveGainDbRef.current;
    if (Math.abs(gainDb) < 0.01) return 1;
    const sel = normalizedSelRef.current;
    if (!sel || (timeSec >= sel.start && timeSec <= sel.end)) {
      return Math.pow(10, gainDb / 20);
    }
    return 1;
  }, []);

  const updatePlayheadVisuals = useCallback((nextSec?: number) => {
    const activeSession = sessionRef.current;
    const dur = activeSession ? Math.max(0.01, activeSession.buffer.duration) : 0;
    const sec =
      nextSec !== undefined
        ? Math.max(0, dur > 0 ? Math.min(dur, nextSec) : nextSec)
        : playheadRef.current;
    playheadRef.current = sec;

    if (timecodeElRef.current) {
      timecodeElRef.current.textContent = formatTimecode(sec);
    }

    const mainEl = mainPlayheadRef.current;
    const mainCanvas = mainCanvasRef.current;
    if (mainEl && mainCanvas && activeSession) {
      const { start, end } = viewRangeRef.current;
      const span = Math.max(0.01, end - start);
      const w = mainCanvasSizeRef.current.w || mainCanvas.clientWidth;
      if (w > 0 && sec >= start - 0.0001 && sec <= end + 0.0001) {
        const plotW = Math.max(40, w - 40);
        const px = Math.max(0, Math.min(plotW, ((sec - start) / span) * plotW));
        mainEl.style.transform = `translate3d(${px}px, 0, 0)`;
        mainEl.style.opacity = '1';
      } else {
        mainEl.style.opacity = '0';
      }
    } else if (mainEl) {
      mainEl.style.opacity = '0';
    }

    const ovEl = overviewPlayheadRef.current;
    const ovCanvas = overviewCanvasRef.current;
    if (ovEl && ovCanvas && activeSession && dur > 0) {
      const w = overviewCanvasSizeRef.current.w || ovCanvas.clientWidth;
      if (w > 0) {
        const ovX = Math.max(1, Math.min(w - 1, (sec / dur) * w));
        ovEl.style.transform = `translate3d(${ovX}px, 0, 0)`;
        ovEl.style.opacity = '1';
      } else {
        ovEl.style.opacity = '0';
      }
    } else if (ovEl) {
      ovEl.style.opacity = '0';
    }
  }, []);

  const setPlayhead = useCallback(
    (sec: number, syncReact = true) => {
      updatePlayheadVisuals(sec);
      if (syncReact) {
        setPlayheadSec(playheadRef.current);
      }
    },
    [updatePlayheadVisuals]
  );

  // Stop Web Audio playback cleanly
  const stopPlaybackNode = useCallback((resetText = true) => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    const node = sourceNodeRef.current;
    if (node) {
      node.onended = null;
      try {
        node.stop();
      } catch {
        // Ignore already-stopped node
      }
      try {
        node.disconnect();
      } catch {
        // Ignore
      }
      sourceNodeRef.current = null;
    }
    setPlayheadSec(playheadRef.current);
    setIsPlaying(false);
    if (resetText) setStatusText('Arrêté');
  }, []);

  useEffect(() => {
    return () => {
      if (gestureRafRef.current !== null) {
        cancelAnimationFrame(gestureRafRef.current);
        gestureRafRef.current = null;
      }
      if (viewCommitTimerRef.current !== null) {
        window.clearTimeout(viewCommitTimerRef.current);
        viewCommitTimerRef.current = null;
      }
      stopPlaybackNode(false);
      if (audioCtxRef.current) {
        void audioCtxRef.current.close().catch(() => {});
        audioCtxRef.current = null;
      }
    };
  }, [stopPlaybackNode]);

  // Live gain & monitor volume updates (scoped to selection when active)
  useEffect(() => {
    if (gainNodeRef.current && audioCtxRef.current) {
      const ctx = audioCtxRef.current;
      const src = sourceNodeRef.current;
      let activeTime = playheadRef.current;
      if (src) {
        const elapsed = Math.max(0, ctx.currentTime - playStartCtxTimeRef.current);
        activeTime = playStartOffsetSecRef.current + elapsed;
        if (src.loop) {
          const lStart = src.loopStart;
          const lEnd = src.loopEnd || session?.buffer.duration || activeTime + 1;
          const span = Math.max(0.01, lEnd - lStart);
          if (activeTime >= lEnd) {
            activeTime = lStart + ((activeTime - lStart) % span);
          }
        }
      }
      const sel = normalizedSel;
      const linear =
        !sel || (activeTime >= sel.start && activeTime <= sel.end)
          ? Math.pow(10, liveGainDb / 20)
          : 1;
      gainNodeRef.current.gain.setTargetAtTime(linear, ctx.currentTime, 0.01);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [liveGainDb, normalizedSel]);

  useEffect(() => {
    const vol = muted ? 0 : monitorVolume;
    if (masterGainNodeRef.current && audioCtxRef.current) {
      masterGainNodeRef.current.gain.setTargetAtTime(vol, audioCtxRef.current.currentTime, 0.015);
    }
  }, [monitorVolume, muted]);

  const startPlaybackFrom = useCallback(
    async (offsetSec: number) => {
      if (!session) return;
      stopPlaybackNode(false);

      if (!audioCtxRef.current || audioCtxRef.current.state === 'closed') {
        audioCtxRef.current = createAudioContext();
      }
      const ctx = audioCtxRef.current;
      if (ctx.state === 'suspended') {
        await ctx.resume().catch(() => {});
      }

      const buf = session.buffer;
      const safeOffset = Math.max(0, Math.min(Math.max(0, buf.duration - 0.01), offsetSec));
      const src = ctx.createBufferSource();
      src.buffer = buf;

      const gainNode = ctx.createGain();
      gainNode.gain.value = getScopedGainLinear(safeOffset);

      const masterGain = ctx.createGain();
      masterGain.gain.value = muted ? 0 : monitorVolume;

      src.connect(gainNode);
      gainNode.connect(masterGain);
      masterGain.connect(ctx.destination);

      sourceNodeRef.current = src;
      gainNodeRef.current = gainNode;
      masterGainNodeRef.current = masterGain;

      const loopEnd = loopEnabled && normalizedSel ? normalizedSel.end : null;
      const loopStart = loopEnabled && normalizedSel ? normalizedSel.start : 0;

      if (loopEnabled && normalizedSel) {
        src.loop = true;
        src.loopStart = loopStart;
        src.loopEnd = normalizedSel.end;
      } else if (loopEnabled) {
        src.loop = true;
        src.loopStart = 0;
        src.loopEnd = buf.duration;
      }

      playStartCtxTimeRef.current = ctx.currentTime;
      playStartOffsetSecRef.current = safeOffset;
      playLoopEndSecRef.current = loopEnd;

      src.onended = () => {
        if (sourceNodeRef.current === src) {
          stopPlaybackNode(true);
          setPlayhead(buf.duration);
        }
      };

      src.start(0, safeOffset);
      updatePlayheadVisuals(safeOffset);
      setIsPlaying(true);
      setStatusText('Lecture');

      const tick = () => {
        if (!sourceNodeRef.current || sourceNodeRef.current !== src || !audioCtxRef.current) {
          return;
        }
        const elapsed = audioCtxRef.current.currentTime - playStartCtxTimeRef.current;
        let current = playStartOffsetSecRef.current + elapsed;
        if (src.loop) {
          const lStart = src.loopStart;
          const lEnd = src.loopEnd || buf.duration;
          const span = Math.max(0.01, lEnd - lStart);
          if (current >= lEnd) {
            current = lStart + ((current - lStart) % span);
          }
        } else if (current >= buf.duration) {
          updatePlayheadVisuals(buf.duration);
          stopPlaybackNode(true);
          return;
        }
        if (gainNodeRef.current) {
          const targetGain = getScopedGainLinear(current);
          gainNodeRef.current.gain.setTargetAtTime(
            targetGain,
            audioCtxRef.current.currentTime,
            0.008
          );
        }
        // Direct GPU-composited playhead + DOM timecode update: ZERO React re-renders during playback!
        updatePlayheadVisuals(current);
        rafRef.current = requestAnimationFrame(tick);
      };
      rafRef.current = requestAnimationFrame(tick);
    },
    [
      session,
      stopPlaybackNode,
      getScopedGainLinear,
      muted,
      monitorVolume,
      loopEnabled,
      normalizedSel,
      setPlayhead,
      updatePlayheadVisuals,
    ]
  );

  const handleTogglePlay = useCallback(() => {
    if (!session) return;
    if (isPlaying) {
      stopPlaybackNode(true);
      setStatusText('En pause');
      return;
    }
    const cur = playheadRef.current;
    const startAt =
      normalizedSel && (cur < normalizedSel.start || cur >= normalizedSel.end)
        ? normalizedSel.start
        : cur >= session.buffer.duration - 0.05
        ? 0
        : cur;
    void startPlaybackFrom(startAt);
  }, [session, isPlaying, stopPlaybackNode, startPlaybackFrom, normalizedSel]);

  const handleStop = useCallback(() => {
    stopPlaybackNode(true);
    const target = normalizedSel ? normalizedSel.start : 0;
    setPlayhead(target);
  }, [stopPlaybackNode, normalizedSel, setPlayhead]);

  // Open a track from library, server, or local upload
  const openTrackItem = useCallback(
    async (item: UnifiedTrackItem) => {
      stopPlaybackNode(false);
      setLoadingTrackKey(item.key);
      setErrorMsg(null);
      setStatusText('Chargement…');
      try {
        let bytes: Uint8Array | null = null;
        if (item.origin === 'server' && item.serverFile) {
          bytes = await fetchServerAudioBytes(item.serverFile.id);
        } else if (item.origin === 'remote-server' && item.remoteRef) {
          const downloaded = await downloadRemoteItemBytes(
            item.remoteRef.connection,
            item.remoteRef.item
          );
          bytes = downloaded.bytes;
        } else if (item.origin === 'direct-handle' && item.fileHandle) {
          const handleFile = await item.fileHandle.getFile();
          bytes = new Uint8Array(await handleFile.arrayBuffer());
        } else if (item.origin === 'local-upload' && item.rawBytes) {
          bytes = item.rawBytes;
        } else if (item.entry) {
          const isDesktopEntry =
            item.entry.source === 'desktop-device' ||
            item.entry.id.startsWith('desktop-fs::');
          const isMobileEntry =
            item.entry.source === 'android-device' ||
            item.entry.id.startsWith('mobile-fs::');
          if (isDesktopEntry && item.entry.devicePath && !Capacitor.isNativePlatform()) {
            bytes = await readDesktopFileBytes(item.entry.devicePath);
          } else if (
            isMobileEntry &&
            Capacitor.isNativePlatform() &&
            (item.entry.devicePath || item.entry.deviceUri)
          ) {
            bytes = await readMobileFileBytes({
              path: item.entry.devicePath,
              uri: item.entry.deviceUri,
            });
          } else {
            bytes = await getFileBlob(item.entry.id);
            if (!bytes && (item.entry.devicePath || item.entry.deviceUri)) {
              if (isDesktopEntry && item.entry.devicePath) {
                bytes = await readDesktopFileBytes(item.entry.devicePath);
              } else {
                bytes = await readMobileFileBytes({
                  path: item.entry.devicePath,
                  uri: item.entry.deviceUri,
                });
              }
            }
          }
        }

        if (!bytes || bytes.byteLength === 0) {
          throw new Error('Fichier audio vide ou inaccessible.');
        }

        const [buffer, probe] = await Promise.all([
          decodeAudioBytes(bytes),
          probeAudioBytesOnServer(bytes),
        ]);

        setSession({
          item,
          sourceBytes: bytes,
          buffer,
          undoStack: [],
          redoStack: [],
          probe,
          dirty: false,
        });
        setPlayheadSec(0);
        setViewStartSec(0);
        setViewEndSec(buffer.duration);
        setSelStartSec(null);
        setSelEndSec(null);
        setLiveGainDb(0);
        setEffectGainDb(0);
        setStatusText('Arrêté');

        // Pre-fill export selectors from detected source metadata
        const ext = item.name.split('.').pop()?.toLowerCase();
        if (ext === 'mp3' || ext === 'mp4' || ext === 'wav' || ext === 'flac') {
          setExportFormat(ext);
        }
        if (probe?.sampleRate) {
          const validSr = SAMPLE_RATE_OPTIONS.find((o) => o.value === probe.sampleRate);
          if (validSr) setExportSampleRate(validSr.value);
        }
        if (probe?.channels) {
          const validCh = CHANNEL_OPTIONS.find((o) => o.value === probe.channels);
          if (validCh) setExportChannels(validCh.value);
        }
        if (probe?.bitrateKbps) {
          let closest: number = BITRATE_OPTIONS[0];
          let minDiff = Math.abs(probe.bitrateKbps - closest);
          for (const b of BITRATE_OPTIONS) {
            const d = Math.abs(probe.bitrateKbps - b);
            if (d < minDiff) {
              minDiff = d;
              closest = b;
            }
          }
          setExportBitrate(closest);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Impossible de charger cette piste audio.';
        setErrorMsg(msg);
        setStatusText('Erreur');
      } finally {
        setLoadingTrackKey(null);
      }
    },
    [stopPlaybackNode]
  );

  // Auto-open a track selected from Library / Mobile / Desktop via "Audition" button
  useEffect(() => {
    if (!initialEntry) return;
    const item: UnifiedTrackItem = {
      key: `library::${initialEntry.id}`,
      origin: 'library',
      id: initialEntry.id,
      name: initialEntry.name,
      size: initialEntry.size,
      mimeType: initialEntry.mimeType || 'audio/mpeg',
      modifiedAt: initialEntry.modifiedAt,
      folderSegments: extractFolderSegmentsFromEntry(initialEntry, folderById),
      entry: initialEntry,
    };
    onClearInitialEntry?.();
    void openTrackItem(item);
  }, [initialEntry, folderById, onClearInitialEntry, openTrackItem]);

  // Import file(s) or folder from input (deduplicated; preserves original native disk paths when available)
  const handleFileImport = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const files = Array.from(e.target.files || []);
      e.target.value = '';
      if (files.length === 0) return;

      const audioSelected = files.filter((f) => AUDIO_EXT_RE.test(f.name) || f.type.startsWith('audio/'));
      const filesToProcess = audioSelected.length > 0 ? audioSelected : files;

      setErrorMsg(null);
      setStatusText('Importation…');
      try {
        // Multi-file or folder selection with Electron/desktop native disk paths
        const desktopEntries: FileEntry[] = [];
        const getPath =
          typeof window !== 'undefined'
            ? (window as unknown as WindowWithFilePickers).pivotDesktop?.getPathForFile
            : undefined;
        if (getPath && filesToProcess.length > 1) {
          for (const f of filesToProcess) {
            const p = getPath(f) || '';
            if (!p) continue;
            const rel = (f as File & { webkitRelativePath?: string }).webkitRelativePath || '';
            const parentDir = p.replace(/[\\/][^\\/]+$/, '');
            const parentFolderName = parentDir.split(/[\\/]/).filter(Boolean).pop() || 'PC';
            desktopEntries.push({
              id: `desktop-fs::${p}`,
              name: f.name,
              parentId: ROOT_IDS.MUSIC,
              kind: 'audio',
              size: f.size,
              mimeType: f.type || guessAudioMimeFromName(f.name),
              createdAt: f.lastModified || Date.now(),
              modifiedAt: f.lastModified || Date.now(),
              trashed: false,
              source: 'desktop-device',
              devicePath: p,
              parentFolderName,
              relativePath: rel || undefined,
            });
          }
          if (desktopEntries.length > 0) {
            onRegisterDesktopAudio?.(desktopEntries);
            const firstRel = desktopEntries[0].relativePath || '';
            const topSeg = firstRel.split(/[\\/]/).filter(Boolean)[0];
            if (topSeg) {
              setSourceFilter('device');
              setDeviceFolderPath([topSeg]);
            }
            const first = desktopEntries[0];
            await openTrackItem({
              key: `library::${first.id}`,
              origin: 'library',
              id: first.id,
              name: first.name,
              size: first.size,
              mimeType: first.mimeType,
              modifiedAt: first.modifiedAt,
              folderSegments: extractFolderSegmentsFromEntry(first, folderById),
              entry: first,
            });
            onNotify(
              `${desktopEntries.length} piste(s) liée(s) à leur chemin d’origine (écrasement direct activé).`
            );
            return;
          }
        }

        const file = filesToProcess[0];
        const bytes = new Uint8Array(await file.arrayBuffer());
        const normalizedName = file.name.trim().toLowerCase();
        const nativePath = getPath ? getPath(file) || '' : '';

        const bytesMatch = (candidate: Uint8Array): boolean => {
          if (candidate.byteLength !== bytes.byteLength) return false;
          if (bytes.byteLength === 0) return true;
          const step =
            bytes.byteLength > 2 * 1024 * 1024
              ? Math.max(1, Math.floor(bytes.byteLength / 65536))
              : 1;
          for (let i = 0; i < bytes.byteLength; i += step) {
            if (candidate[i] !== bytes[i]) return false;
          }
          return candidate[bytes.byteLength - 1] === bytes[bytes.byteLength - 1];
        };

        // 0. If Electron gives us the exact disk path, bind directly to that real source file!
        if (nativePath) {
          const normNative = nativePath.replace(/\\/g, '/').toLowerCase();
          const exactDesktopMatch = audioFiles.find(
            (entry) =>
              entry.devicePath &&
              entry.devicePath.replace(/\\/g, '/').toLowerCase() === normNative
          );
          if (exactDesktopMatch) {
            const reusedItem: UnifiedTrackItem = {
              key: `library::${exactDesktopMatch.id}`,
              origin: 'library',
              id: exactDesktopMatch.id,
              name: exactDesktopMatch.name,
              size: exactDesktopMatch.size,
              mimeType: exactDesktopMatch.mimeType || file.type || 'audio/mpeg',
              modifiedAt: exactDesktopMatch.modifiedAt,
              folderSegments: extractFolderSegmentsFromEntry(exactDesktopMatch, folderById),
              entry: exactDesktopMatch,
            };
            await openTrackItem({ ...reusedItem, rawBytes: bytes });
            onNotify(`Piste source ouverte : ${nativePath}`);
            return;
          }
          if (onImportToLibrary) {
            const saved = await onImportToLibrary([file]);
            if (saved) {
              const boundItem: UnifiedTrackItem = {
                key: `library::${saved.id}`,
                origin: 'library',
                id: saved.id,
                name: saved.name,
                size: saved.size,
                mimeType: saved.mimeType || file.type || 'audio/mpeg',
                modifiedAt: saved.modifiedAt,
                folderSegments: extractFolderSegmentsFromEntry(saved, folderById),
                entry: saved,
              };
              await openTrackItem({ ...boundItem, rawBytes: bytes });
              onNotify(`Piste source ouverte : ${saved.devicePath || saved.name}`);
              return;
            }
          }
        }

        // 1. Check if the exact same audio track already exists with a REAL folder/disk backing.
        let existingEntry: FileEntry | null = null;
        const nameSizeCandidates = audioFiles.filter(
          (entry) =>
            hasRealEntryBacking(entry) &&
            entry.name.trim().toLowerCase() === normalizedName &&
            (entry.size === bytes.byteLength || entry.size === file.size)
        );
        for (const candidate of nameSizeCandidates) {
          try {
            const existingBytes = await getFileBlob(candidate.id);
            if (existingBytes) {
              if (bytesMatch(existingBytes)) {
                existingEntry = candidate;
                break;
              }
            } else {
              existingEntry = candidate;
              break;
            }
          } catch {
            // Skip unreadable candidate and continue checking
          }
        }

        if (existingEntry) {
          const reusedItem: UnifiedTrackItem = {
            key: `library::${existingEntry.id}`,
            origin: 'library',
            id: existingEntry.id,
            name: existingEntry.name,
            size: existingEntry.size,
            mimeType: existingEntry.mimeType || file.type || 'audio/mpeg',
            modifiedAt: existingEntry.modifiedAt,
            folderSegments: extractFolderSegmentsFromEntry(existingEntry, folderById),
            entry: existingEntry,
          };
          await openTrackItem({ ...reusedItem, rawBytes: bytes });
          onNotify(
            `Piste source ouverte : ${
              existingEntry.devicePath || existingEntry.relativePath || existingEntry.name
            }`
          );
          return;
        }

        // 2. Check if already present in direct handles or temporary local imports
        const existingLocal = localImports.find(
          (item) =>
            item.name.trim().toLowerCase() === normalizedName &&
            item.size === bytes.byteLength &&
            (!item.rawBytes || bytesMatch(item.rawBytes))
        );
        if (existingLocal) {
          await openTrackItem({ ...existingLocal, rawBytes: bytes });
          onNotify(`Piste déjà ouverte : ${existingLocal.name}`);
          return;
        }

        // 3. Do NOT duplicate into Pivot's internal IndexedDB library when no real path exists.
        const addedLocalItems: UnifiedTrackItem[] = filesToProcess.map((f, idx) => {
          const rel = (f as File & { webkitRelativePath?: string }).webkitRelativePath || '';
          const relSegs = rel ? rel.split(/[\\/]/).filter(Boolean).slice(0, -1) : [];
          const localId = `local-${Date.now()}-${idx}`;
          return {
            key: `local::${localId}`,
            origin: 'local-upload',
            id: localId,
            name: f.name,
            size: f.size,
            mimeType: f.type || guessAudioMimeFromName(f.name),
            modifiedAt: f.lastModified || Date.now(),
            folderSegments: relSegs.length > 0 ? relSegs : ['Ouvert sans chemin'],
            rawBytes: idx === 0 ? bytes : undefined,
          };
        });
        setLocalImports((prev) => [...addedLocalItems, ...prev]);

        await openTrackItem({ ...addedLocalItems[0], rawBytes: bytes });
        onNotify(
          addedLocalItems.length > 1
            ? `${addedLocalItems.length} piste(s) ouverte(s) sans chemin d’écriture. Utilisez Chrome/Edge ou le logiciel bureau pour écraser la source directement.`
            : `Ouvert sans copie interne : ${file.name} (utilisez « Lier le fichier source… » pour écraser l’original)`
        );
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Erreur lors de l’importation.');
        setStatusText('Arrêté');
      }
    },
    [
      audioFiles,
      folderById,
      localImports,
      onImportToLibrary,
      onRegisterDesktopAudio,
      openTrackItem,
      onNotify,
    ]
  );

  // Open an audio file directly from disk via File System Access API (zero internal Pivot copy)
  const handleOpenAudioFileTrigger = useCallback(async () => {
    if (!canUseDirectOpenFilePicker()) {
      fileInputRef.current?.click();
      return;
    }
    const picker = (window as unknown as WindowWithFilePickers).showOpenFilePicker;
    if (typeof picker !== 'function') {
      fileInputRef.current?.click();
      return;
    }
    try {
      const [fileHandle] = await picker({
        multiple: false,
        types: AUDIO_PICKER_TYPES,
      });
      if (!fileHandle) return;
      await ensureHandleReadWritePermission(fileHandle);
      const file = await fileHandle.getFile();
      const handleKey = `direct::${file.name}::${file.size}::${file.lastModified}`;
      const existing = localImports.find((x) => x.key === handleKey);
      const directItem: UnifiedTrackItem = existing
        ? { ...existing, fileHandle, size: file.size, modifiedAt: file.lastModified || Date.now() }
        : {
            key: handleKey,
            origin: 'direct-handle',
            id: handleKey,
            name: file.name,
            size: file.size,
            mimeType: file.type || guessAudioMimeFromName(file.name),
            modifiedAt: file.lastModified || Date.now(),
            folderSegments: ['Source directe'],
            fileHandle,
          };
      setLocalImports((prev) => [directItem, ...prev.filter((x) => x.key !== handleKey)]);
      await openTrackItem(directItem);
      onNotify(`Source directe ouverte (aucune copie) : ${file.name}`);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return;
      }
      fileInputRef.current?.click();
    }
  }, [localImports, openTrackItem, onNotify]);

  // Open an entire audio folder keeping its original directory handle / path for direct overwrite exports
  const handleOpenAudioFolderTrigger = useCallback(async () => {
    const win = window as unknown as WindowWithFilePickers;
    if (isElectronDesktopBridge() || Capacitor.isNativePlatform() || typeof win.showDirectoryPicker !== 'function') {
      folderInputRef.current?.click();
      return;
    }
    try {
      const dirHandle = await win.showDirectoryPicker({ mode: 'readwrite' });
      if (!dirHandle) return;
      await ensureDirectoryReadWritePermission(dirHandle);
      const collected: UnifiedTrackItem[] = [];
      await collectAudioFromDirectoryHandle(dirHandle, [dirHandle.name || 'Dossier'], collected);
      if (collected.length === 0) {
        onNotify(`Aucune piste audio trouvée dans « ${dirHandle.name} ».`);
        return;
      }
      setLocalImports((prev) => {
        const seen = new Set(collected.map((c) => c.key));
        return [...collected, ...prev.filter((x) => !seen.has(x.key))];
      });
      setSourceFilter('device');
      setDeviceFolderPath([dirHandle.name || 'Dossier']);
      await openTrackItem(collected[0]);
      onNotify(
        `${collected.length} piste(s) importée(s) depuis « ${dirHandle.name} » (export direct vers le dossier source activé).`
      );
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return;
      }
      folderInputRef.current?.click();
    }
  }, [openTrackItem, onNotify]);

  // Handle drag-and-drop of folders or audio tracks keeping original source paths / handles
  const handleStudioDragEnter = useCallback((e: React.DragEvent<HTMLElement>) => {
    const types = Array.from(e.dataTransfer?.types || []);
    if (!types.some((t) => t === 'Files' || t.toLowerCase() === 'files')) return;
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current += 1;
    setIsDragOver(true);
  }, []);

  const handleStudioDragOver = useCallback((e: React.DragEvent<HTMLElement>) => {
    const types = Array.from(e.dataTransfer?.types || []);
    if (!types.some((t) => t === 'Files' || t.toLowerCase() === 'files')) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.dataTransfer) {
      e.dataTransfer.dropEffect = 'copy';
    }
    if (!isDragOver) setIsDragOver(true);
  }, [isDragOver]);

  const handleStudioDragLeave = useCallback((e: React.DragEvent<HTMLElement>) => {
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setIsDragOver(false);
    }
  }, []);

  const handleStudioDrop = useCallback(
    async (e: React.DragEvent<HTMLElement>) => {
      e.preventDefault();
      e.stopPropagation();
      dragDepthRef.current = 0;
      setIsDragOver(false);

      const dt = e.dataTransfer;
      if (!dt) return;

      // Capture ALL synchronous DataTransfer data BEFORE any await
      const rawFiles = Array.from(dt.files || []);
      const rawItems = Array.from(dt.items || []);
      const getPath =
        typeof window !== 'undefined'
          ? (window as unknown as WindowWithFilePickers).pivotDesktop?.getPathForFile
          : undefined;
      const nativePaths: string[] = [];
      if (getPath) {
        for (const f of rawFiles) {
          const p = String(getPath(f) || '').trim();
          if (p && !nativePaths.includes(p)) nativePaths.push(p);
        }
      }

      const handlePromises: Array<Promise<FileSystemHandle | null>> = [];
      const webkitEntries: WebkitFsEntryLike[] = [];
      for (const item of rawItems) {
        if (item.kind !== 'file') continue;
        const withFs = item as DataTransferItem & {
          getAsFileSystemHandle?: () => Promise<FileSystemHandle | null>;
          webkitGetAsEntry?: () => WebkitFsEntryLike | null;
        };
        if (typeof withFs.getAsFileSystemHandle === 'function') {
          try {
            handlePromises.push(withFs.getAsFileSystemHandle());
          } catch {
            // Ignore
          }
        }
        if (typeof withFs.webkitGetAsEntry === 'function') {
          const entry = withFs.webkitGetAsEntry();
          if (entry) webkitEntries.push(entry);
        }
      }

      setErrorMsg(null);
      setStatusText('Importation…');

      try {
        // Priority 1: Native desktop paths (Electron / Desktop Bridge) -> exact disk path preserved!
        if (nativePaths.length > 0) {
          const statted = await statDesktopPaths(nativePaths).catch(() => []);
          const collectedDesktop: FileEntry[] = [];
          const singleFolderNames: string[] = [];
          for (const st of statted) {
            if (st.isDirectory) {
              const folderName = st.name || st.path.split(/[\\/]/).filter(Boolean).pop() || 'Dossier';
              singleFolderNames.push(folderName);
              await collectAudioFromDesktopDirectory(st.path, [folderName], collectedDesktop);
            } else if (AUDIO_EXT_RE.test(st.name)) {
              const parentDir = st.path.replace(/[\\/][^\\/]+$/, '');
              const parentFolderName = parentDir.split(/[\\/]/).filter(Boolean).pop() || 'PC';
              const nowTs = Date.now();
              collectedDesktop.push({
                id: `desktop-fs::${st.path}`,
                name: st.name,
                parentId: ROOT_IDS.MUSIC,
                kind: 'audio',
                size: st.size || 0,
                mimeType: st.mimeType || guessAudioMimeFromName(st.name),
                createdAt: st.modifiedAt || nowTs,
                modifiedAt: st.modifiedAt || nowTs,
                trashed: false,
                source: 'desktop-device',
                devicePath: st.path,
                parentFolderName,
              });
            }
          }
          if (collectedDesktop.length > 0) {
            onRegisterDesktopAudio?.(collectedDesktop);
            if (singleFolderNames.length === 1 && statted.length === 1) {
              setSourceFilter('device');
              setDeviceFolderPath([singleFolderNames[0]]);
            }
            const first = collectedDesktop[0];
            await openTrackItem({
              key: `library::${first.id}`,
              origin: 'library',
              id: first.id,
              name: first.name,
              size: first.size,
              mimeType: first.mimeType,
              modifiedAt: first.modifiedAt,
              folderSegments: extractFolderSegmentsFromEntry(first, folderById),
              entry: first,
            });
            onNotify(
              `${collectedDesktop.length} piste(s) liée(s) au chemin d’origine (export/écrasement direct activé).`
            );
            return;
          }
        }

        // Priority 2: Chrome/Edge FileSystemHandle -> exact file & parent folder handle preserved!
        if (handlePromises.length > 0) {
          const resolvedHandles = (await Promise.all(handlePromises)).filter(
            (h): h is FileSystemHandle => Boolean(h)
          );
          const collectedHandles: UnifiedTrackItem[] = [];
          const droppedDirNames: string[] = [];
          for (const handle of resolvedHandles) {
            if (handle.kind === 'directory') {
              const dirHandle = handle as FileSystemDirectoryHandle;
              await ensureDirectoryReadWritePermission(dirHandle);
              const dName = dirHandle.name || 'Dossier';
              droppedDirNames.push(dName);
              await collectAudioFromDirectoryHandle(dirHandle, [dName], collectedHandles);
            } else if (handle.kind === 'file' && AUDIO_EXT_RE.test(handle.name)) {
              const fh = handle as FileSystemFileHandle;
              await ensureHandleReadWritePermission(fh);
              const file = await fh.getFile();
              const handleKey = `direct::${file.name}::${file.size}::${file.lastModified}`;
              collectedHandles.push({
                key: handleKey,
                origin: 'direct-handle',
                id: handleKey,
                name: file.name,
                size: file.size,
                mimeType: file.type || guessAudioMimeFromName(file.name),
                modifiedAt: file.lastModified || Date.now(),
                folderSegments: ['Source directe'],
                fileHandle: fh,
              });
            }
          }
          if (collectedHandles.length > 0) {
            setLocalImports((prev) => {
              const seen = new Set(collectedHandles.map((c) => c.key));
              return [...collectedHandles, ...prev.filter((x) => !seen.has(x.key))];
            });
            if (droppedDirNames.length === 1 && resolvedHandles.length === 1) {
              setSourceFilter('device');
              setDeviceFolderPath([droppedDirNames[0]]);
            }
            await openTrackItem(collectedHandles[0]);
            onNotify(
              `${collectedHandles.length} piste(s) liée(s) à leur dossier source (export/écrasement direct activé).`
            );
            return;
          }
        }

        // Priority 3: Fallback webkitGetAsEntry / raw files (no direct write handle)
        const fallbackFiles: Array<{ file: File; folderSegments: string[] }> = [];
        if (webkitEntries.length > 0) {
          for (const entry of webkitEntries) {
            await collectAudioFromWebkitEntry(entry, [], fallbackFiles);
          }
        } else {
          for (const f of rawFiles) {
            if (AUDIO_EXT_RE.test(f.name) || f.type.startsWith('audio/')) {
              fallbackFiles.push({ file: f, folderSegments: ['Ouvert sans chemin'] });
            }
          }
        }
        if (fallbackFiles.length === 0) {
          setStatusText('Arrêté');
          onNotify('Aucune piste audio trouvée dans cet élément.');
          return;
        }
        const firstBytes = new Uint8Array(await fallbackFiles[0].file.arrayBuffer());
        const fallbackItems: UnifiedTrackItem[] = fallbackFiles.map(({ file, folderSegments }, idx) => {
          const id = `local-${Date.now()}-${idx}`;
          return {
            key: `local::${id}`,
            origin: 'local-upload',
            id,
            name: file.name,
            size: file.size,
            mimeType: file.type || guessAudioMimeFromName(file.name),
            modifiedAt: file.lastModified || Date.now(),
            folderSegments: folderSegments.length > 0 ? folderSegments : ['Ouvert sans chemin'],
            rawBytes: idx === 0 ? firstBytes : undefined,
          };
        });
        setLocalImports((prev) => [...fallbackItems, ...prev]);
        await openTrackItem({ ...fallbackItems[0], rawBytes: firstBytes });
        onNotify(
          `${fallbackItems.length} piste(s) ouverte(s) (ce navigateur ne fournit pas de chemin d’écriture direct au glisser-déposer).`
        );
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Erreur lors du dépôt du dossier audio.');
        setStatusText('Arrêté');
      }
    },
    [folderById, onRegisterDesktopAudio, openTrackItem, onNotify]
  );

  // Link the currently open session (preserving all edits/undo/gain) directly to a real source file
  const handleLinkCurrentSessionToSource = useCallback(async () => {
    if (!session) return;
    if (isElectronDesktopBridge()) {
      linkSourceInputRef.current?.click();
      return;
    }
    const picker = (window as unknown as WindowWithFilePickers).showOpenFilePicker;
    if (typeof picker !== 'function') {
      linkSourceInputRef.current?.click();
      return;
    }
    try {
      const [fileHandle] = await picker({
        multiple: false,
        types: AUDIO_PICKER_TYPES,
      });
      if (!fileHandle) return;
      const granted = await ensureHandleReadWritePermission(fileHandle);
      if (!granted) {
        setErrorMsg('Permission d’écriture refusée sur le fichier source sélectionné.');
        return;
      }
      const file = await fileHandle.getFile();
      const handleKey = `direct::${file.name}::${file.size}::${file.lastModified}`;
      const linkedItem: UnifiedTrackItem = {
        key: handleKey,
        origin: 'direct-handle',
        id: handleKey,
        name: file.name,
        size: file.size,
        mimeType: file.type || guessAudioMimeFromName(file.name),
        modifiedAt: file.lastModified || Date.now(),
        folderSegments: ['Source directe'],
        fileHandle,
      };
      setLocalImports((prev) => [linkedItem, ...prev.filter((x) => x.key !== handleKey)]);
      setSession((prev) => (prev ? { ...prev, item: linkedItem } : prev));
      const srcExt = getFileExtensionLower(file.name);
      if (srcExt === 'mp3' || srcExt === 'mp4' || srcExt === 'wav' || srcExt === 'flac') {
        setExportFormat(srcExt);
      }
      setErrorMsg(null);
      onNotify(`Fichier source lié : ${file.name} (l’original sera écrasé directement)`);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return;
      }
      linkSourceInputRef.current?.click();
    }
  }, [session, onNotify]);

  const handleLinkSourceInputChange = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file || !session) return;
      const nativePath =
        typeof window !== 'undefined'
          ? (window as unknown as WindowWithFilePickers).pivotDesktop?.getPathForFile?.(file) || ''
          : '';
      if (!nativePath) {
        setErrorMsg(
          'Ce navigateur ne fournit pas le chemin du fichier via cette fenêtre. Utilisez Chrome/Edge en accès direct ou l’onglet « Répertoire ».'
        );
        return;
      }
      if (onImportToLibrary) {
        const saved = await onImportToLibrary([file]);
        if (saved && saved.devicePath) {
          const linkedItem: UnifiedTrackItem = {
            key: `library::${saved.id}`,
            origin: 'library',
            id: saved.id,
            name: saved.name,
            size: saved.size,
            mimeType: saved.mimeType || file.type || 'audio/mpeg',
            modifiedAt: saved.modifiedAt,
            folderSegments: extractFolderSegmentsFromEntry(saved, folderById),
            entry: saved,
          };
          setSession((prev) => (prev ? { ...prev, item: linkedItem } : prev));
          const srcExt = getFileExtensionLower(saved.name);
          if (srcExt === 'mp3' || srcExt === 'mp4' || srcExt === 'wav' || srcExt === 'flac') {
            setExportFormat(srcExt);
          }
          setErrorMsg(null);
          onNotify(`Fichier source lié : ${saved.devicePath}`);
          return;
        }
      }
      const syntheticEntry: FileEntry = {
        id: `desktop-fs::${nativePath}`,
        name: file.name,
        parentId: ROOT_IDS.MUSIC,
        kind: 'audio',
        size: file.size,
        mimeType: file.type || guessAudioMimeFromName(file.name),
        createdAt: file.lastModified || Date.now(),
        modifiedAt: file.lastModified || Date.now(),
        trashed: false,
        source: 'desktop-device',
        devicePath: nativePath,
      };
      const linkedItem: UnifiedTrackItem = {
        key: `library::${syntheticEntry.id}`,
        origin: 'library',
        id: syntheticEntry.id,
        name: syntheticEntry.name,
        size: syntheticEntry.size,
        mimeType: syntheticEntry.mimeType,
        modifiedAt: syntheticEntry.modifiedAt,
        folderSegments: extractFolderSegmentsFromEntry(syntheticEntry, folderById),
        entry: syntheticEntry,
      };
      setSession((prev) => (prev ? { ...prev, item: linkedItem } : prev));
      setErrorMsg(null);
      onNotify(`Fichier source lié : ${nativePath}`);
    },
    [session, onImportToLibrary, folderById, onNotify]
  );

  // Upload currently loaded track to server audio library
  const handleSendToServer = useCallback(async () => {
    if (!session) return;
    setBusyAction('Envoi vers le serveur…');
    setErrorMsg(null);
    try {
      const payloadBytes = session.dirty
        ? encodeAudioBufferToWav(session.buffer, 24)
        : session.sourceBytes;
      const uploadName = session.dirty
        ? replaceFileExtension(session.item.name, 'wav')
        : session.item.name;
      const created = await uploadServerAudioFile(uploadName, payloadBytes);
      await loadServerList();
      onNotify(`Envoyé sur le serveur : ${created.name}`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Échec de l’envoi vers le serveur.');
    } finally {
      setBusyAction(null);
    }
  }, [session, loadServerList, onNotify]);

  // Apply DSP edit with Undo/Redo snapshot
  const commitBufferEdit = useCallback(
    (nextBuffer: AudioBuffer, message: string) => {
      stopPlaybackNode(false);
      setSession((prev) => {
        if (!prev) return null;
        return {
          ...prev,
          buffer: nextBuffer,
          undoStack: [...prev.undoStack.slice(-(MAX_UNDO_STEPS - 1)), cloneAudioBuffer(prev.buffer)],
          redoStack: [],
          dirty: true,
        };
      });
      setViewStartSec((s) => Math.min(s, Math.max(0, nextBuffer.duration - 0.1)));
      setViewEndSec((e) => Math.min(nextBuffer.duration, e > nextBuffer.duration ? nextBuffer.duration : e));
      if (nextBuffer.duration < viewEndSec || viewEndSec <= viewStartSec) {
        setViewStartSec(0);
        setViewEndSec(nextBuffer.duration);
      }
      setPlayheadSec((p) => Math.min(p, nextBuffer.duration));
      setStatusText('Modifié');
      onNotify(message);
    },
    [stopPlaybackNode, onNotify, viewEndSec, viewStartSec]
  );

  const handleUndo = useCallback(() => {
    if (!session || session.undoStack.length === 0) return;
    stopPlaybackNode(false);
    const previous = session.undoStack[session.undoStack.length - 1];
    setSession({
      ...session,
      buffer: previous,
      undoStack: session.undoStack.slice(0, -1),
      redoStack: [...session.redoStack, cloneAudioBuffer(session.buffer)],
      dirty: session.undoStack.length > 1,
    });
    setViewStartSec(0);
    setViewEndSec(previous.duration);
    setPlayheadSec((p) => Math.min(p, previous.duration));
    setSelStartSec((s) => (s !== null ? Math.min(s, previous.duration) : null));
    setSelEndSec((e) => (e !== null ? Math.min(e, previous.duration) : null));
    setStatusText('Annulé');
    onNotify('Action annulée — état précédent restauré.');
  }, [session, stopPlaybackNode, onNotify]);

  const handleRedo = useCallback(() => {
    if (!session || session.redoStack.length === 0) return;
    stopPlaybackNode(false);
    const next = session.redoStack[session.redoStack.length - 1];
    setSession({
      ...session,
      buffer: next,
      undoStack: [...session.undoStack, cloneAudioBuffer(session.buffer)],
      redoStack: session.redoStack.slice(0, -1),
      dirty: true,
    });
    setViewStartSec(0);
    setViewEndSec(next.duration);
    setPlayheadSec((p) => Math.min(p, next.duration));
    setSelStartSec((s) => (s !== null ? Math.min(s, next.duration) : null));
    setSelEndSec((e) => (e !== null ? Math.min(e, next.duration) : null));
    setStatusText('Rétabli');
    onNotify('Action rétablie.');
  }, [session, stopPlaybackNode, onNotify]);

  const handleApplyGain = useCallback(
    (gainDb: number) => {
      if (!session || Math.abs(gainDb) < 0.01) return;
      const next = applyGainToBuffer(
        session.buffer,
        gainDb,
        normalizedSel?.start,
        normalizedSel?.end
      );
      setLiveGainDb(0);
      setEffectGainDb(0);
      const scope = normalizedSel ? 'la sélection' : 'la piste';
      commitBufferEdit(
        next,
        `Gain ${gainDb > 0 ? '+' : ''}${gainDb.toFixed(1)} dB appliqué sur ${scope}.`
      );
    },
    [session, normalizedSel, commitBufferEdit]
  );

  const handleNormalize = useCallback(() => {
    if (!session) return;
    const { buffer, appliedDb } = normalizeBuffer(
      session.buffer,
      normalizeTargetDb,
      normalizedSel?.start,
      normalizedSel?.end
    );
    commitBufferEdit(
      buffer,
      `Normalisé à ${normalizeTargetDb.toFixed(1)} dB (${appliedDb >= 0 ? '+' : ''}${appliedDb.toFixed(1)} dB).`
    );
  }, [session, normalizeTargetDb, normalizedSel, commitBufferEdit]);

  const handleSilence = useCallback(() => {
    if (!session || !normalizedSel) {
      onNotify('Sélectionnez d’abord une zone sur la forme d’onde.');
      return;
    }
    const next = silenceBufferRegion(session.buffer, normalizedSel.start, normalizedSel.end);
    commitBufferEdit(next, 'Silence appliqué sur la sélection.');
  }, [session, normalizedSel, commitBufferEdit, onNotify]);

  const handleFade = useCallback(
    (direction: 'in' | 'out') => {
      if (!session) return;
      const start = normalizedSel?.start ?? (direction === 'in' ? 0 : Math.max(0, session.buffer.duration - 2));
      const end = normalizedSel?.end ?? (direction === 'in' ? Math.min(session.buffer.duration, 2) : session.buffer.duration);
      const next = fadeBufferRegion(session.buffer, direction, start, end);
      commitBufferEdit(next, direction === 'in' ? 'Fondu d’entrée appliqué.' : 'Fondu de sortie appliqué.');
    },
    [session, normalizedSel, commitBufferEdit]
  );

  const handleReverse = useCallback(() => {
    if (!session) return;
    const next = reverseBufferRegion(session.buffer, normalizedSel?.start, normalizedSel?.end);
    commitBufferEdit(next, 'Inversion audio appliquée.');
  }, [session, normalizedSel, commitBufferEdit]);

  const handleTrim = useCallback(() => {
    if (!session || !normalizedSel) {
      onNotify('Sélectionnez la zone à conserver sur la forme d’onde.');
      return;
    }
    const next = trimBufferToRange(session.buffer, normalizedSel.start, normalizedSel.end);
    setSelStartSec(null);
    setSelEndSec(null);
    setViewStartSec(0);
    setViewEndSec(next.duration);
    setPlayheadSec(0);
    commitBufferEdit(next, 'Piste découpée selon la sélection.');
  }, [session, normalizedSel, commitBufferEdit, onNotify]);

  const handleCutSelection = useCallback(() => {
    if (!session || !normalizedSel) {
      onNotify('Sélectionnez la zone à effacer sur la forme d’onde.');
      return;
    }
    try {
      const next = cutBufferRange(session.buffer, normalizedSel.start, normalizedSel.end);
      setSelStartSec(null);
      setSelEndSec(null);
      setViewStartSec(0);
      setViewEndSec(next.duration);
      setPlayheadSec(Math.min(normalizedSel.start, next.duration));
      commitBufferEdit(next, 'Sélection supprimée de la piste.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Impossible de supprimer la sélection.');
    }
  }, [session, normalizedSel, commitBufferEdit, onNotify]);

  const handleCopySelection = useCallback(() => {
    if (!session) return;
    if (!normalizedSel) {
      onNotify('Sélectionnez d’abord un extrait à copier.');
      return;
    }
    try {
      const clip = extractBufferRange(session.buffer, normalizedSel.start, normalizedSel.end);
      setAudioClipboard(clip);
      onNotify(`Extrait copié (${formatTimecode(clip.duration)}).`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Impossible de copier la sélection.');
    }
  }, [session, normalizedSel, onNotify]);

  const handleCutToClipboard = useCallback(() => {
    if (!session) return;
    if (!normalizedSel) {
      onNotify('Sélectionnez d’abord un extrait à couper.');
      return;
    }
    try {
      const clip = extractBufferRange(session.buffer, normalizedSel.start, normalizedSel.end);
      const next = cutBufferRange(session.buffer, normalizedSel.start, normalizedSel.end);
      setAudioClipboard(clip);
      setSelStartSec(null);
      setSelEndSec(null);
      setViewStartSec(0);
      setViewEndSec(next.duration);
      setPlayheadSec(Math.min(normalizedSel.start, next.duration));
      commitBufferEdit(next, `Extrait coupé (${formatTimecode(clip.duration)}).`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Impossible de couper la sélection.');
    }
  }, [session, normalizedSel, commitBufferEdit, onNotify]);

  const handlePasteAtPlayhead = useCallback(() => {
    if (!session) return;
    if (!audioClipboard) {
      onNotify('Aucun extrait dans le presse-papiers audio.');
      return;
    }
    try {
      let base = session.buffer;
      let insertAt = playheadRef.current;
      if (normalizedSel) {
        insertAt = normalizedSel.start;
        if (normalizedSel.end - normalizedSel.start < session.buffer.duration - 0.001) {
          base = cutBufferRange(base, normalizedSel.start, normalizedSel.end);
        } else {
          // Replacing whole track with clipboard
          const nextWhole = cloneAudioBuffer(audioClipboard);
          setSelStartSec(0);
          setSelEndSec(nextWhole.duration);
          setViewStartSec(0);
          setViewEndSec(nextWhole.duration);
          setPlayhead(0);
          commitBufferEdit(nextWhole, `Extrait collé (${formatTimecode(audioClipboard.duration)}).`);
          return;
        }
      }
      const next = insertBufferAt(base, audioClipboard, insertAt);
      const pasteEnd = insertAt + audioClipboard.duration;
      setSelStartSec(insertAt);
      setSelEndSec(pasteEnd);
      setPlayhead(pasteEnd);
      commitBufferEdit(next, `Extrait collé (${formatTimecode(audioClipboard.duration)}).`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Impossible de coller l’extrait.');
    }
  }, [session, audioClipboard, normalizedSel, commitBufferEdit, onNotify, setPlayhead]);

  // Build final encoded bytes (uses ffmpeg on server for MP3/MP4/FLAC/surround/resampling, client WAV fallback)
  const buildOutputAudio = useCallback(async (): Promise<{
    bytes: Uint8Array;
    filename: string;
    mimeType: string;
    note: string | null;
  }> => {
    if (!session) throw new Error('Aucune piste chargée.');

    // If buffer was edited or live gain differs, bake it to a lossless float32 WAV before sending to ffmpeg
    const hasLiveGain = Math.abs(liveGainDb) >= 0.05;
    const preparedBuffer = hasLiveGain
      ? applyGainToBuffer(session.buffer, liveGainDb, normalizedSel?.start, normalizedSel?.end)
      : session.buffer;
    const needsBakedWav = session.dirty || hasLiveGain;

    if (capabilities?.ffmpeg) {
      try {
        // Use 16-bit PCM WAV for lossy targets (half payload size, much faster upload)
        // and 24/32-bit for lossless targets.
        const tempWavDepth: 16 | 24 | 32 =
          exportFormat === 'wav' && exportWavDepth === 32
            ? 32
            : exportFormat === 'wav' || exportFormat === 'flac'
            ? 24
            : 16;
        const inputBytes = needsBakedWav
          ? encodeAudioBufferToWav(preparedBuffer, tempWavDepth)
          : session.sourceBytes;
        const converted = await convertAudioOnServer({
          sourceBytes: inputBytes,
          filename: session.item.name,
          format: exportFormat,
          bitrateKbps: exportBitrate,
          sampleRate: exportSampleRate,
          channels: exportChannels,
          wavBitDepth: exportWavDepth,
        });
        return {
          bytes: converted.bytes,
          filename: converted.filename,
          mimeType: converted.mimeType,
          note: converted.note,
        };
      } catch (err) {
        // If server conversion fails for an invalid combo (e.g. MP3 5.1), surface it;
        // otherwise fall back seamlessly to local in-browser/on-device encoding.
        if (exportFormat === 'mp3' && exportChannels > 2) {
          throw err;
        }
      }
    }

    // Full local / offline conversion (works inside standalone Android APKs & Windows Electron)
    if (exportFormat === 'mp3') {
      setBusyProgress(0);
      const encoded = await encodeMp3LocallyAsync(
        preparedBuffer,
        exportBitrate,
        exportSampleRate,
        exportChannels,
        (pct) => setBusyProgress(pct)
      );
      return {
        bytes: encoded.bytes,
        filename: replaceFileExtension(session.item.name, 'mp3'),
        mimeType: encoded.mimeType,
        note: encoded.note,
      };
    }

    if (exportFormat === 'flac') {
      const flacDepth: 16 | 24 = exportWavDepth >= 24 ? 24 : 16;
      const encoded = encodeFlacLocally(
        preparedBuffer,
        exportSampleRate,
        exportChannels,
        flacDepth
      );
      return {
        bytes: encoded.bytes,
        filename: replaceFileExtension(session.item.name, 'flac'),
        mimeType: encoded.mimeType,
        note: encoded.note,
      };
    }

    if (exportFormat === 'mp4') {
      const encoded = await encodeMp4AacLocally(
        preparedBuffer,
        exportBitrate,
        exportSampleRate,
        exportChannels
      );
      return {
        bytes: encoded.bytes,
        filename: replaceFileExtension(session.item.name, 'mp4'),
        mimeType: encoded.mimeType,
        note: encoded.note,
      };
    }

    const resampled = resampleAndRemixBuffer(preparedBuffer, exportSampleRate, exportChannels);
    const wavBytes = encodeAudioBufferToWav(resampled, exportWavDepth);
    return {
      bytes: wavBytes,
      filename: replaceFileExtension(session.item.name, 'wav'),
      mimeType: 'audio/wav',
      note: null,
    };
  }, [
    session,
    liveGainDb,
    normalizedSel,
    capabilities,
    exportFormat,
    exportBitrate,
    exportSampleRate,
    exportChannels,
    exportWavDepth,
  ]);

  // Export / download converted audio (writes directly to original source path when available!)
  const handleExportDownload = useCallback(async () => {
    if (!session) return;
    setBusyAction('Conversion & export…');
    setErrorMsg(null);
    setStatusText('Conversion…');
    try {
      const out = await buildOutputAudio();
      triggerBrowserDownload(out.bytes, out.filename, out.mimeType);
      setStatusText('Arrêté');
      onNotify(
        out.note
          ? `Exporté : ${out.filename} (${out.note})`
          : `Exporté : ${out.filename} (${formatBytes(out.bytes.byteLength)})`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erreur lors de l’exportation.');
      setStatusText('Erreur');
    } finally {
      setBusyAction(null);
      setBusyProgress(null);
    }
  }, [session, buildOutputAudio, onNotify]);

  // Replace the source file IN PLACE (NO duplicate copy!)
  const handleReplaceSourceInPlace = useCallback(async () => {
    if (!session) return;
    stopPlaybackNode(false);
    setConfirmOverwriteOpen(false);
    setBusyAction('Remplacement du fichier source…');
    setBusyProgress(null);
    setErrorMsg(null);
    setStatusText('Enregistrement…');
    // Yield a frame so the progress overlay paints immediately before encoding starts
    await new Promise<void>((resolve) => setTimeout(resolve, 16));

    try {
      const out = await buildOutputAudio();
      const item = session.item;
      let nextItem: UnifiedTrackItem = {
        ...item,
        name: out.filename,
        size: out.bytes.byteLength,
        mimeType: out.mimeType,
        modifiedAt: Date.now(),
      };

      if (item.origin === 'server' && item.serverFile) {
        const updated = await replaceServerAudioFile(item.serverFile.id, out.filename, out.bytes);
        await loadServerList();
        nextItem = {
          ...nextItem,
          name: updated.name,
          size: updated.size,
          mimeType: updated.mimeType,
          modifiedAt: updated.modifiedAt,
          serverFile: updated,
        };
      } else if (item.origin === 'remote-server' && item.remoteRef) {
        const { connection, item: remoteItem, subPath } = item.remoteRef;
        await uploadWifiLanFile(connection, subPath, out.filename, out.bytes, out.mimeType);
        if (out.filename !== remoteItem.name) {
          await deleteRemoteItem(connection, remoteItem).catch(() => {});
        }
        if (activeFavoriteServer?.id === connection.id && serverSubPath === subPath) {
          await loadRemoteServerFolder(connection, subPath);
        }
        nextItem = {
          ...nextItem,
          remoteRef: {
            connection,
            subPath,
            item: {
              ...remoteItem,
              name: out.filename,
              size: out.bytes.byteLength,
            },
          },
        };
      } else if (item.origin === 'library' && item.entry) {
        const originalEntry = item.entry;
        const originalEntryId = originalEntry.id;
        const originalName = originalEntry.name;
        const originalDevicePath = originalEntry.devicePath;
        const originalDeviceUri = originalEntry.deviceUri;
        const isNativeAndroid = Capacitor.isNativePlatform();
        const isDesktopSource =
          (originalEntry.source === 'desktop-device' ||
            originalEntry.id.startsWith('desktop-fs::')) &&
          !isNativeAndroid &&
          Boolean(originalDevicePath);
        const isMobileSource =
          (originalEntry.source === 'android-device' ||
            originalEntry.id.startsWith('mobile-fs::')) &&
          isNativeAndroid;
        const nameChanged =
          out.filename.toLowerCase() !== originalName.toLowerCase();

        // Guard before writing so synthetic FS entries never fall through silently
        if (
          (originalEntry.id.startsWith('desktop-fs::') && !isDesktopSource) ||
          (originalEntry.id.startsWith('mobile-fs::') && !isMobileSource)
        ) {
          throw new Error(
            'Impossible d’écraser directement ce fichier externe depuis cet environnement.'
          );
        }

        let savedEntry: FileEntry = originalEntry;

        if (isDesktopSource && originalDevicePath && nameChanged) {
          // Write the converted file first, then remove the old file only after success
          const sep = originalDevicePath.includes('\\') ? '\\' : '/';
          const lastSep = Math.max(
            originalDevicePath.lastIndexOf('/'),
            originalDevicePath.lastIndexOf('\\')
          );
          const dir = lastSep >= 0 ? originalDevicePath.slice(0, lastSep) : '';
          const nextDiskPath = dir ? `${dir}${sep}${out.filename}` : out.filename;
          const targetEntry: FileEntry = {
            ...originalEntry,
            id: originalEntry.id.startsWith('desktop-fs::')
              ? `desktop-fs::${nextDiskPath}`
              : originalEntry.id,
            name: out.filename,
            mimeType: out.mimeType,
            devicePath: nextDiskPath,
          };
          const saveRes = await saveFileBytesToEntry(targetEntry, out.bytes);
          if (saveRes.saved === false) {
            throw new Error(
              saveRes.error || 'Le fichier source n’a pas pu être remplacé sur l’ordinateur.'
            );
          }
          savedEntry = saveRes.entry;
          if (nextDiskPath.toLowerCase() !== originalDevicePath.toLowerCase()) {
            await deleteDesktopPath(originalDevicePath, false).catch(() => {});
          }
        } else if (isMobileSource && nameChanged && originalDevicePath) {
          const dir = originalDevicePath.replace(/\/[^/]+$/, '');
          const written = await writeMobileFileBytes({
            dirPath: dir,
            name: out.filename,
            bytes: out.bytes,
          });
          if (written.needsAllFilesAccess) {
            throw new Error(
              'Autorisation « Accès à tous les fichiers » requise sur Android pour écraser ce fichier.'
            );
          }
          if (written.saved === false || written.error) {
            throw new Error(
              written.error || 'Android n’a pas confirmé l’enregistrement du fichier audio.'
            );
          }
          const savedPath = written.path || (dir ? `${dir}/${out.filename}` : out.filename);
          const savedUri = written.uri || originalDeviceUri;
          if (savedPath !== originalDevicePath) {
            await deleteMobilePath({
              path: originalDevicePath,
              uri: originalDeviceUri,
            }).catch(() => {});
          }
          savedEntry = {
            ...originalEntry,
            id: originalEntry.id.startsWith('mobile-fs::')
              ? `mobile-fs::${savedPath}`
              : originalEntry.id,
            name: out.filename,
            size: out.bytes.byteLength,
            mimeType: out.mimeType,
            modifiedAt: written.modifiedAt || Date.now(),
            devicePath: savedPath,
            deviceUri: savedUri,
          };
          await updateFileBlob(originalEntry.id, out.bytes, out.filename, {
            skipDeviceWrite: true,
          }).catch(() => null);
        } else {
          const isFolderSync =
            originalEntry.source === 'folder-sync' &&
            Boolean(originalEntry.syncRootId) &&
            Boolean(originalEntry.relativePath);
          const nextRelativePath =
            isFolderSync && originalEntry.relativePath && nameChanged
              ? (() => {
                  const clean = originalEntry.relativePath.replace(/\\/g, '/');
                  const lastSlash = clean.lastIndexOf('/');
                  return lastSlash >= 0
                    ? `${clean.slice(0, lastSlash)}/${out.filename}`
                    : out.filename;
                })()
              : originalEntry.relativePath;
          const targetEntry: FileEntry = {
            ...originalEntry,
            name: out.filename,
            mimeType: out.mimeType,
            relativePath: nextRelativePath,
          };
          const saveRes = await saveFileBytesToEntry(targetEntry, out.bytes, {
            previousRelativePath:
              isFolderSync && nameChanged ? originalEntry.relativePath : undefined,
          });
          if (saveRes.needsAllFilesAccess) {
            throw new Error(
              'Autorisation « Accès à tous les fichiers » requise sur Android pour écraser ce fichier.'
            );
          }
          if (saveRes.saved === false) {
            throw new Error(
              saveRes.error || 'Le fichier source n’a pas pu être remplacé.'
            );
          }
          savedEntry = saveRes.entry;
        }

        savedEntry = {
          ...savedEntry,
          name: out.filename,
          size: out.bytes.byteLength,
          mimeType: out.mimeType,
          modifiedAt: savedEntry.modifiedAt || Date.now(),
        };

        nextItem = {
          ...nextItem,
          key: `library::${savedEntry.id}`,
          id: savedEntry.id,
          entry: savedEntry,
        };
        onLibraryEntryUpdated?.(originalEntryId, savedEntry);
        await onRefreshLibrary().catch(() => {});
      } else if (item.origin === 'direct-handle' && item.fileHandle) {
        const srcExt = getFileExtensionLower(item.name);
        const outExt = getFileExtensionLower(out.filename);
        if (srcExt && outExt && srcExt !== outExt) {
          if (item.parentDirHandle) {
            const granted = await ensureDirectoryReadWritePermission(item.parentDirHandle);
            if (!granted) {
              throw new Error('Permission d’écriture refusée sur le dossier source.');
            }
            const nextHandle = await item.parentDirHandle.getFileHandle(out.filename, {
              create: true,
            });
            await writeBytesToFileHandle(nextHandle, out.bytes);
            if (out.filename.toLowerCase() !== item.name.toLowerCase()) {
              await item.parentDirHandle.removeEntry(item.name).catch(() => {});
            }
            const savedFile = await nextHandle.getFile().catch(() => null);
            nextItem = {
              ...nextItem,
              name: savedFile?.name || out.filename,
              fileHandle: nextHandle,
              modifiedAt: savedFile?.lastModified || Date.now(),
            };
            setLocalImports((prev) => prev.map((x) => (x.key === item.key ? nextItem : x)));
          } else {
            const savePicker = (window as unknown as WindowWithFilePickers).showSaveFilePicker;
            if (typeof savePicker === 'function') {
              const nextHandle = await savePicker({
                suggestedName: out.filename,
                types: AUDIO_PICKER_TYPES,
              });
              await writeBytesToFileHandle(nextHandle, out.bytes);
              const savedFile = await nextHandle.getFile();
              nextItem = {
                ...nextItem,
                name: savedFile.name,
                fileHandle: nextHandle,
                modifiedAt: savedFile.lastModified || Date.now(),
              };
              setLocalImports((prev) => prev.map((x) => (x.key === item.key ? nextItem : x)));
            } else {
              throw new Error(
                `Pour écraser directement « ${item.name} », gardez le format .${srcExt.toUpperCase()} (ou glissez son dossier parent).`
              );
            }
          }
        } else {
          await writeBytesToFileHandle(item.fileHandle, out.bytes);
          const refreshed = await item.fileHandle.getFile().catch(() => null);
          nextItem = {
            ...nextItem,
            name: refreshed?.name || item.name,
            modifiedAt: refreshed?.lastModified || Date.now(),
          };
          setLocalImports((prev) => prev.map((x) => (x.key === item.key ? nextItem : x)));
        }
      } else {
        // Local browser upload (no persistent handle): trigger download & replace session buffer
        triggerBrowserDownload(out.bytes, out.filename, out.mimeType);
        nextItem = {
          ...nextItem,
          rawBytes: out.bytes,
        };
        setLocalImports((prev) => prev.map((x) => (x.key === item.key ? nextItem : x)));
      }

      // Re-decode & probe in a guarded block so a probe hiccup never falsely reports a failed save
      let nextBuffer =
        Math.abs(liveGainDb) >= 0.05
          ? applyGainToBuffer(session.buffer, liveGainDb, normalizedSel?.start, normalizedSel?.end)
          : session.buffer;
      let nextProbe = session.probe;
      try {
        const [decoded, probed] = await Promise.all([
          decodeAudioBytes(out.bytes),
          probeAudioBytesOnServer(out.bytes),
        ]);
        nextBuffer = decoded;
        nextProbe = probed;
      } catch {
        // Keep current prepared buffer in memory; file is already saved
      }

      setSession({
        item: nextItem,
        sourceBytes: out.bytes,
        buffer: nextBuffer,
        undoStack: [],
        redoStack: [],
        probe: nextProbe,
        dirty: false,
      });

      setLiveGainDb(0);
      setEffectGainDb(0);
      setStatusText('Enregistré');
      const savedTargetPath =
        nextItem.origin === 'library'
          ? nextItem.entry?.devicePath || nextItem.entry?.relativePath || ''
          : nextItem.origin === 'direct-handle'
          ? nextItem.name
          : '';
      const targetSuffix = savedTargetPath ? ` (${savedTargetPath})` : '';
      const successMsg = out.note
        ? `Fichier source remplacé : ${out.filename}${targetSuffix} (${out.note})`
        : item.origin === 'local-upload'
        ? `Fichier modifié téléchargé : ${out.filename} (${formatBytes(out.bytes.byteLength)})`
        : nextItem.origin === 'direct-handle'
        ? `Fichier source écrasé directement : ${out.filename}`
        : nextItem.origin === 'library' && !savedTargetPath
        ? `Fichier modifié téléchargé (aucune copie interne conservée) : ${out.filename} (${formatBytes(out.bytes.byteLength)})`
        : `Fichier source écrasé : ${out.filename}${targetSuffix}`;
      onNotify(successMsg);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erreur lors du remplacement du fichier.';
      setErrorMsg(msg);
      setStatusText('Erreur');
      onNotify(`Échec du remplacement : ${msg}`);
    } finally {
      setBusyAction(null);
      setBusyProgress(null);
    }
  }, [
    session,
    liveGainDb,
    normalizedSel,
    stopPlaybackNode,
    buildOutputAudio,
    loadServerList,
    onRefreshLibrary,
    onLibraryEntryUpdated,
    onNotify,
    activeFavoriteServer,
    serverSubPath,
    loadRemoteServerFolder,
  ]);

  // Save a NEW COPY with modifications (leaves the original file untouched)
  const handleSaveCopy = useCallback(async () => {
    if (!session) return;
    setBusyAction('Création de la copie…');
    setErrorMsg(null);
    setStatusText('Enregistrement…');
    try {
      const out = await buildOutputAudio();
      const item = session.item;
      const existingNames = new Set<string>();
      for (const f of audioFiles) existingNames.add(f.name);
      for (const sf of serverFiles) existingNames.add(sf.name);
      for (const r of remoteServerItems) existingNames.add(r.name);
      existingNames.add(item.name);
      const copyFilename = buildUniqueCopyFileName(out.filename, existingNames);

      if (item.origin === 'server' && item.serverFile) {
        await uploadServerAudioFile(copyFilename, out.bytes);
        await loadServerList();
      } else if (item.origin === 'remote-server' && item.remoteRef) {
        const { connection, subPath } = item.remoteRef;
        await uploadWifiLanFile(connection, subPath, copyFilename, out.bytes, out.mimeType);
        if (activeFavoriteServer?.id === connection.id && serverSubPath === subPath) {
          await loadRemoteServerFolder(connection, subPath);
        }
      } else if (item.origin === 'library' && item.entry) {
        const entry = item.entry;
        const isDesktopEntry =
          (entry.source === 'desktop-device' || entry.id.startsWith('desktop-fs::')) &&
          !Capacitor.isNativePlatform();
        const isMobileEntry =
          (entry.source === 'android-device' || entry.id.startsWith('mobile-fs::')) &&
          Capacitor.isNativePlatform();
        if (isDesktopEntry && entry.devicePath) {
          const sep = entry.devicePath.includes('\\') ? '\\' : '/';
          const lastSep = Math.max(
            entry.devicePath.lastIndexOf('/'),
            entry.devicePath.lastIndexOf('\\')
          );
          const dir = lastSep >= 0 ? entry.devicePath.slice(0, lastSep) : '';
          const copyPath = dir ? `${dir}${sep}${copyFilename}` : copyFilename;
          await writeDesktopFileBytes(copyPath, out.bytes);
        } else if (isMobileEntry && entry.devicePath) {
          const dir = entry.devicePath.replace(/\/[^/]+$/, '');
          await writeMobileFileBytes({ dirPath: dir, name: copyFilename, bytes: out.bytes });
        } else if (
          entry.source === 'folder-sync' &&
          entry.syncRootId &&
          entry.relativePath
        ) {
          const clean = entry.relativePath.replace(/\\/g, '/');
          const lastSlash = clean.lastIndexOf('/');
          const copyRelPath =
            lastSlash >= 0 ? `${clean.slice(0, lastSlash)}/${copyFilename}` : copyFilename;
          const res = await writeFileToSyncRootRelativePath(
            entry.syncRootId,
            copyRelPath,
            out.bytes
          );
          if (!res.ok) {
            throw new Error(res.error || 'Impossible d’écrire la copie dans le dossier source.');
          }
        } else {
          triggerBrowserDownload(out.bytes, copyFilename, out.mimeType);
        }
        await onRefreshLibrary();
      } else if (item.origin === 'direct-handle') {
        if (item.parentDirHandle) {
          const granted = await ensureDirectoryReadWritePermission(item.parentDirHandle);
          if (!granted) {
            throw new Error('Permission d’écriture refusée sur le dossier source.');
          }
          const copyHandle = await item.parentDirHandle.getFileHandle(copyFilename, {
            create: true,
          });
          await writeBytesToFileHandle(copyHandle, out.bytes);
          const savedFile = await copyHandle.getFile().catch(() => null);
          const copiedItem: UnifiedTrackItem = {
            key: `direct::${[...(item.folderSegments || []), copyFilename].join('/')}`,
            origin: 'direct-handle',
            id: `direct::${[...(item.folderSegments || []), copyFilename].join('/')}`,
            name: savedFile?.name || copyFilename,
            size: savedFile?.size ?? out.bytes.byteLength,
            mimeType: out.mimeType,
            modifiedAt: savedFile?.lastModified || Date.now(),
            folderSegments: item.folderSegments,
            fileHandle: copyHandle,
            parentDirHandle: item.parentDirHandle,
          };
          setLocalImports((prev) => [copiedItem, ...prev.filter((x) => x.key !== copiedItem.key)]);
        } else {
          const savePicker = (window as unknown as WindowWithFilePickers).showSaveFilePicker;
          if (typeof savePicker === 'function') {
            const copyHandle = await savePicker({
              suggestedName: copyFilename,
              types: AUDIO_PICKER_TYPES,
            });
            await writeBytesToFileHandle(copyHandle, out.bytes);
          } else {
            triggerBrowserDownload(out.bytes, copyFilename, out.mimeType);
          }
        }
      } else {
        triggerBrowserDownload(out.bytes, copyFilename, out.mimeType);
      }

      setStatusText('Copie créée');
      onNotify(
        out.note
          ? `Copie créée : ${copyFilename} (${out.note})`
          : `Copie créée sans écraser l’original : ${copyFilename}`
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Erreur lors de la création de la copie audio.'
      );
      setStatusText('Erreur');
    } finally {
      setBusyAction(null);
      setBusyProgress(null);
    }
  }, [
    session,
    buildOutputAudio,
    audioFiles,
    serverFiles,
    remoteServerItems,
    loadServerList,
    activeFavoriteServer,
    serverSubPath,
    loadRemoteServerFolder,
    onRefreshLibrary,
    onNotify,
  ]);

  const handlePrimarySave = useCallback(() => {
    if (!session) return;
    if (saveMode === 'copy') {
      void handleSaveCopy();
    } else {
      setConfirmOverwriteOpen(true);
    }
  }, [session, saveMode, handleSaveCopy]);

  // Smart top-bar "Exporter": writes straight back to the original transferred path/folder without picking a file
  const handleDirectExport = useCallback(() => {
    if (!session) return;
    if (hasDirectExportTarget(session.item)) {
      if (saveMode === 'copy') {
        void handleSaveCopy();
      } else {
        void handleReplaceSourceInPlace();
      }
      return;
    }
    void handleExportDownload();
  }, [session, saveMode, handleSaveCopy, handleReplaceSourceInPlace, handleExportDownload]);

  // Delete an audio file
  const handleConfirmDeleteFile = useCallback(async () => {
    const target = confirmDeleteItem;
    setConfirmDeleteItem(null);
    if (!target) return;

    setBusyAction('Suppression…');
    setErrorMsg(null);
    try {
      if (target.origin === 'server' && target.serverFile) {
        await deleteServerAudioFile(target.serverFile.id);
        await loadServerList();
      } else if (target.origin === 'remote-server' && target.remoteRef) {
        await deleteRemoteItem(target.remoteRef.connection, target.remoteRef.item);
        if (
          activeFavoriteServer?.id === target.remoteRef.connection.id &&
          serverSubPath === target.remoteRef.subPath
        ) {
          await loadRemoteServerFolder(target.remoteRef.connection, target.remoteRef.subPath);
        }
      } else if (target.origin === 'library' && target.entry) {
        if (target.entry.source === 'desktop-device' && target.entry.devicePath) {
          try {
            await deleteDesktopPath(target.entry.devicePath, false);
          } catch (diskErr) {
            const stillExists = await statDesktopPaths([target.entry.devicePath]).catch(
              () => null
            );
            if (stillExists && stillExists.length > 0) {
              throw diskErr;
            }
          }
        } else if (
          target.entry.source === 'android-device' &&
          (target.entry.devicePath || target.entry.deviceUri)
        ) {
          try {
            await deleteMobilePath({ path: target.entry.devicePath, uri: target.entry.deviceUri });
          } catch {
            // If already missing on Android, continue to clean the Pivot library entry
          }
        }
        await onDeleteLibraryFile(target.entry);
      } else {
        setLocalImports((prev) => prev.filter((x) => x.key !== target.key));
      }

      if (session?.item.key === target.key) {
        stopPlaybackNode(false);
        setSession(null);
        setStatusText('Arrêté');
      }
      onNotify(
        target.origin === 'direct-handle' || target.origin === 'local-upload'
          ? `Retiré de la liste (fichier d’origine conservé) : ${target.name}`
          : `Supprimé : ${target.name}`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Impossible de supprimer ce fichier.');
    } finally {
      setBusyAction(null);
    }
  }, [
    confirmDeleteItem,
    loadServerList,
    onDeleteLibraryFile,
    session,
    stopPlaybackNode,
    onNotify,
    activeFavoriteServer,
    serverSubPath,
    loadRemoteServerFolder,
  ]);

  // Zoom controls (with optional cursor anchor)
  const handleZoomAt = useCallback(
    (factor: number, anchorOverrideSec?: number) => {
      const activeSession = sessionRef.current;
      if (!activeSession) return;
      const dur = activeSession.buffer.duration;
      const { start: curStart, end: curEnd } = viewRangeRef.current;
      const curSpan = Math.max(0.05, curEnd - curStart);
      const nextSpan = Math.max(Math.min(0.15, dur), Math.min(dur, curSpan * factor));
      const ph = playheadRef.current;
      const anchor =
        anchorOverrideSec !== undefined
          ? anchorOverrideSec
          : ph >= curStart && ph <= curEnd
          ? ph
          : curStart + curSpan / 2;
      const ratio = Math.max(0, Math.min(1, (anchor - curStart) / curSpan));
      let start = anchor - ratio * nextSpan;
      let end = start + nextSpan;
      if (start < 0) {
        start = 0;
        end = Math.min(dur, nextSpan);
      }
      if (end > dur) {
        end = dur;
        start = Math.max(0, dur - nextSpan);
      }
      viewRangeRef.current = { start, end, duration: dur };
      setViewStartSec(start);
      setViewEndSec(end);
    },
    []
  );

  const handleZoom = useCallback(
    (factor: number) => handleZoomAt(factor),
    [handleZoomAt]
  );

  const handlePan = useCallback(
    (direction: -1 | 1) => {
      if (!session) return;
      const dur = session.buffer.duration;
      const span = viewEndSec - viewStartSec;
      if (span >= dur - 0.01) return;
      const delta = span * 0.28 * direction;
      let start = viewStartSec + delta;
      let end = viewEndSec + delta;
      if (start < 0) {
        start = 0;
        end = Math.min(dur, span);
      }
      if (end > dur) {
        end = dur;
        start = Math.max(0, dur - span);
      }
      setViewStartSec(start);
      setViewEndSec(end);
    },
    [session, viewStartSec, viewEndSec]
  );

  const handleZoomFit = useCallback(() => {
    if (!session) return;
    setViewStartSec(0);
    setViewEndSec(session.buffer.duration);
  }, [session]);

  const handleZoomSelection = useCallback(() => {
    if (!session || !normalizedSel) return;
    const pad = Math.max(0.05, (normalizedSel.end - normalizedSel.start) * 0.08);
    setViewStartSec(Math.max(0, normalizedSel.start - pad));
    setViewEndSec(Math.min(session.buffer.duration, normalizedSel.end + pad));
  }, [session, normalizedSel]);

  const handleSelectAll = useCallback(() => {
    if (!session) return;
    setSelStartSec(0);
    setSelEndSec(session.buffer.duration);
  }, [session]);

  const handleClearSelection = useCallback(() => {
    setSelStartSec(null);
    setSelEndSec(null);
    setLiveGainDb(0);
    setEffectGainDb(0);
  }, []);

  const handleSetSelBoundAtPlayhead = useCallback(
    (which: 'start' | 'end') => {
      if (!session) return;
      const ph = playheadRef.current;
      if (which === 'start') {
        const end = selEndSec !== null && selEndSec > ph ? selEndSec : session.buffer.duration;
        setSelStartSec(ph);
        setSelEndSec(end);
      } else {
        const start = selStartSec !== null && selStartSec < ph ? selStartSec : 0;
        setSelStartSec(start);
        setSelEndSec(ph);
      }
    },
    [session, selStartSec, selEndSec]
  );

  // Keyboard shortcuts for editing/zooming inside Audition
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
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
      if (!session) return;
      const mod = e.ctrlKey || e.metaKey;
      if (e.code === 'Space') {
        e.preventDefault();
        handleTogglePlay();
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && normalizedSel) {
        e.preventDefault();
        handleCutSelection();
      } else if (e.key === '+' || e.key === '=') {
        e.preventDefault();
        handleZoom(0.6);
      } else if (e.key === '-' || e.key === '_') {
        e.preventDefault();
        handleZoom(1.6);
      } else if (e.key === 'Escape') {
        if (contextMenu) {
          setContextMenu(null);
        } else {
          handleClearSelection();
        }
      } else if (mod && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        handleSelectAll();
      } else if (mod && e.key.toLowerCase() === 'c') {
        if (normalizedSel) {
          e.preventDefault();
          handleCopySelection();
        }
      } else if (mod && e.key.toLowerCase() === 'x') {
        if (normalizedSel) {
          e.preventDefault();
          handleCutToClipboard();
        }
      } else if (mod && e.key.toLowerCase() === 'v') {
        if (audioClipboard) {
          e.preventDefault();
          handlePasteAtPlayhead();
        }
      } else if (mod && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault();
        handleUndo();
      } else if (
        mod &&
        (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey))
      ) {
        e.preventDefault();
        handleRedo();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    session,
    normalizedSel,
    audioClipboard,
    contextMenu,
    handleTogglePlay,
    handleCutSelection,
    handleCopySelection,
    handleCutToClipboard,
    handlePasteAtPlayhead,
    handleZoom,
    handleClearSelection,
    handleSelectAll,
    handleUndo,
    handleRedo,
  ]);

  // Dismiss context menu on outside click, resize, or page scroll
  useEffect(() => {
    if (!contextMenu) return;
    const handleOutside = (e: MouseEvent | TouchEvent) => {
      if (contextMenuRef.current && contextMenuRef.current.contains(e.target as Node)) {
        return;
      }
      setContextMenu(null);
    };
    const handleDismiss = () => setContextMenu(null);
    window.addEventListener('mousedown', handleOutside);
    window.addEventListener('touchstart', handleOutside);
    window.addEventListener('resize', handleDismiss);
    window.addEventListener('scroll', handleDismiss, true);
    return () => {
      window.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('touchstart', handleOutside);
      window.removeEventListener('resize', handleDismiss);
      window.removeEventListener('scroll', handleDismiss, true);
    };
  }, [contextMenu]);

  // Redraw waveform canvas when viewport resizes (maximize, split view, mobile rotation)
  useEffect(() => {
    const el = waveformContainerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      mainCanvasRectRef.current = null;
      overviewCanvasRectRef.current = null;
      setCanvasSizeTick((t) => t + 1);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Imperative cached Main Dual-Channel Waveform Renderer (no backing-store churn, batched fillStyle passes)
  const renderMainCanvas = useCallback(() => {
    const canvas = mainCanvasRef.current;
    const activeSession = sessionRef.current;
    if (!canvas || !activeSession) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (w <= 0 || h <= 0) return;
    const prevSize = mainCanvasSizeRef.current;
    if (prevSize.w !== w || prevSize.h !== h || prevSize.dpr !== dpr) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      mainCanvasSizeRef.current = { w, h, dpr };
      mainCanvasRectRef.current = null;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const rulerTop = 24;
    const rulerRight = 40;
    const plotW = Math.max(40, w - rulerRight);
    const plotH = Math.max(80, h - rulerTop);
    const buf = activeSession.buffer;
    const isStereo = buf.numberOfChannels >= 2;
    const laneCount = isStereo ? 2 : 1;
    const laneH = plotH / laneCount;
    const { start: vStart, end: vEnd } = viewRangeRef.current;
    const span = Math.max(0.01, vEnd - vStart);
    const sel = normalizedSelRef.current;
    const gainLinear = Math.pow(10, liveGainDbRef.current / 20);

    // Background fill
    ctx.fillStyle = BG_WAVE;
    ctx.fillRect(0, 0, w, h);

    // Top Time Ruler background
    ctx.fillStyle = '#181B1F';
    ctx.fillRect(0, 0, w, rulerTop);
    ctx.strokeStyle = '#2E343C';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, rulerTop - 0.5);
    ctx.lineTo(w, rulerTop - 0.5);
    ctx.stroke();

    // Right dB Ruler background
    ctx.fillStyle = '#14171A';
    ctx.fillRect(plotW, rulerTop, rulerRight, plotH);
    ctx.strokeStyle = '#2E343C';
    ctx.beginPath();
    ctx.moveTo(plotW + 0.5, rulerTop);
    ctx.lineTo(plotW + 0.5, h);
    ctx.stroke();

    // Time ticks
    const targetTicks = Math.max(4, Math.floor(plotW / 95));
    const rawStep = span / targetTicks;
    const niceSteps = [0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300];
    const step = niceSteps.find((s) => s >= rawStep) || 600;
    const firstTick = Math.ceil(vStart / step) * step;
    ctx.fillStyle = '#9CA3AF';
    ctx.font = '11px "JetBrains Mono", monospace';
    ctx.beginPath();
    for (let t = firstTick; t <= vEnd; t += step) {
      const tx = ((t - vStart) / span) * plotW;
      ctx.moveTo(tx, rulerTop - 6);
      ctx.lineTo(tx, rulerTop);
      ctx.fillText(formatRulerTime(t), tx + 4, 15);
    }
    ctx.strokeStyle = '#3F4650';
    ctx.stroke();

    ctx.beginPath();
    for (let t = firstTick; t <= vEnd; t += step) {
      const tx = ((t - vStart) / span) * plotW;
      ctx.moveTo(tx, rulerTop);
      ctx.lineTo(tx, h);
    }
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.045)';
    ctx.stroke();

    // Selection highlight overlay + draggable edge handles
    if (sel) {
      const sx0 = Math.max(0, ((sel.start - vStart) / span) * plotW);
      const sx1 = Math.min(plotW, ((sel.end - vStart) / span) * plotW);
      if (sx1 > sx0) {
        ctx.fillStyle = 'rgba(56, 189, 248, 0.16)';
        ctx.fillRect(sx0, rulerTop, sx1 - sx0, plotH);
        ctx.strokeStyle = '#38BDF8';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(sx0, rulerTop);
        ctx.lineTo(sx0, h);
        ctx.moveTo(sx1, rulerTop);
        ctx.lineTo(sx1, h);
        ctx.stroke();
        ctx.lineWidth = 1;

        // Top grip tabs for left/right selection boundaries
        ctx.fillStyle = '#38BDF8';
        ctx.fillRect(sx0, rulerTop, 6, 18);
        ctx.fillRect(Math.max(0, sx1 - 6), rulerTop, 6, 18);
      }
    }

    // Reuse cached un-gained peaks when only selection or liveGainDb changed
    const roundedPlotW = Math.floor(plotW);
    let mainCache = mainPeaksCacheRef.current;
    if (
      mainCache.buffer !== buf ||
      mainCache.plotW !== roundedPlotW ||
      Math.abs(mainCache.start - vStart) > 1e-6 ||
      Math.abs(mainCache.end - vEnd) > 1e-6 ||
      mainCache.lanes.length !== laneCount
    ) {
      const lanes: Array<{ min: Float32Array; max: Float32Array }> = [];
      for (let lane = 0; lane < laneCount; lane += 1) {
        lanes.push(computeChannelPeaks(buf, lane, vStart, vEnd, roundedPlotW));
      }
      mainCache = {
        buffer: buf,
        start: vStart,
        end: vEnd,
        plotW: roundedPlotW,
        lanes,
      };
      mainPeaksCacheRef.current = mainCache;
    }

    // Render each channel lane (L / R or M)
    for (let lane = 0; lane < laneCount; lane += 1) {
      const laneTop = rulerTop + lane * laneH;
      const laneMid = laneTop + laneH / 2;

      // dB horizontal guides
      for (const db of DB_MARKS) {
        const amp = Math.pow(10, db / 20);
        const yUp = laneMid - amp * (laneH * 0.46);
        const yDown = laneMid + amp * (laneH * 0.46);
        ctx.strokeStyle = db === 0 ? 'rgba(255,255,255,0.08)' : 'rgba(255,255,255,0.04)';
        ctx.beginPath();
        ctx.moveTo(0, yUp);
        ctx.lineTo(plotW, yUp);
        ctx.moveTo(0, yDown);
        ctx.lineTo(plotW, yDown);
        ctx.stroke();

        // dB labels on right ruler (skip 0 and -18 to avoid overlapping the L/R channel badge)
        if (db !== 0 && (db > -18 || laneH >= 230)) {
          ctx.fillStyle = '#8B949E';
          ctx.font = '10px "JetBrains Mono", monospace';
          ctx.fillText(`${db}`, plotW + 6, yUp + 3);
          ctx.fillText(`${db}`, plotW + 6, yDown + 3);
        }
      }

      // Zero crossing center line
      ctx.strokeStyle = 'rgba(13, 242, 158, 0.28)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, laneMid);
      ctx.lineTo(plotW, laneMid);
      ctx.stroke();

      // Waveform peaks — batched green pass + clipped red pass
      const peaks = mainCache.lanes[lane];
      const maxH = laneH * 0.46;
      const pLen = peaks.max.length;
      const clippedCols: number[] = [];

      ctx.fillStyle = WAVEFORM_GREEN;
      for (let x = 0; x < pLen; x += 1) {
        const colTime = vStart + ((x + 0.5) / pLen) * span;
        const colGain =
          !sel || (colTime >= sel.start && colTime <= sel.end) ? gainLinear : 1;
        const rawHi = peaks.max[x] * colGain;
        const rawLo = peaks.min[x] * colGain;
        if (rawHi > 1 || rawLo < -1) {
          clippedCols.push(x);
          continue;
        }
        const yTop = laneMid - Math.max(0, rawHi) * maxH;
        const yBot = laneMid + Math.max(0, -rawLo) * maxH;
        ctx.fillRect(x, yTop, 1, Math.max(1, yBot - yTop));
      }

      if (clippedCols.length > 0) {
        ctx.fillStyle = '#F43F5E';
        for (let i = 0; i < clippedCols.length; i += 1) {
          const x = clippedCols[i];
          const colTime = vStart + ((x + 0.5) / pLen) * span;
          const colGain =
            !sel || (colTime >= sel.start && colTime <= sel.end) ? gainLinear : 1;
          const rawHi = peaks.max[x] * colGain;
          const rawLo = peaks.min[x] * colGain;
          const yTop = laneMid - Math.min(1, Math.max(0, rawHi)) * maxH;
          const yBot = laneMid + Math.min(1, Math.max(0, -rawLo)) * maxH;
          ctx.fillRect(x, yTop, 1, Math.max(1, yBot - yTop));
        }
      }

      // Lane channel tag (Audition-style L / R)
      const chLabel = isStereo ? (lane === 0 ? 'L' : 'R') : 'M';
      ctx.fillStyle = '#263238';
      ctx.fillRect(plotW + 8, laneMid - 11, 24, 22);
      ctx.strokeStyle = '#38BDF8';
      ctx.lineWidth = 1;
      ctx.strokeRect(plotW + 8.5, laneMid - 10.5, 23, 21);
      ctx.fillStyle = '#E2E8F0';
      ctx.font = 'bold 11px sans-serif';
      ctx.fillText(chLabel, plotW + (chLabel === 'M' ? 15 : 16), laneMid + 4);

      // Lane separator
      if (lane === 0 && laneCount === 2) {
        ctx.strokeStyle = '#2E343C';
        ctx.beginPath();
        ctx.moveTo(0, laneTop + laneH - 0.5);
        ctx.lineTo(w, laneTop + laneH - 0.5);
        ctx.stroke();
      }
    }
  }, []);

  // Imperative cached Full-Track Overview Minimap Renderer (peaks cached across pan/zoom/selection!)
  const renderOverviewCanvas = useCallback(() => {
    const canvas = overviewCanvasRef.current;
    const activeSession = sessionRef.current;
    if (!canvas || !activeSession) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (w <= 0 || h <= 0) return;
    const prevSize = overviewCanvasSizeRef.current;
    if (prevSize.w !== w || prevSize.h !== h || prevSize.dpr !== dpr) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      overviewCanvasSizeRef.current = { w, h, dpr };
      overviewCanvasRectRef.current = null;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const buf = activeSession.buffer;
    const dur = Math.max(0.01, buf.duration);
    const isStereo = buf.numberOfChannels >= 2;
    const laneCount = isStereo ? 2 : 1;
    const railH = 6;
    const plotH = Math.max(24, h - railH);
    const laneH = plotH / laneCount;
    const gainScale = Math.pow(10, liveGainDbRef.current / 20);
    const sel = normalizedSelRef.current;
    const { start: vStart, end: vEnd } = viewRangeRef.current;

    // Cache full-track overview peaks strictly by (buffer, width)
    const roundedW = Math.floor(w);
    let ovCache = overviewPeaksCacheRef.current;
    if (
      ovCache.buffer !== buf ||
      ovCache.width !== roundedW ||
      ovCache.lanes.length !== laneCount
    ) {
      const lanes: Array<{ min: Float32Array; max: Float32Array }> = [];
      for (let lane = 0; lane < laneCount; lane += 1) {
        lanes.push(computeChannelPeaks(buf, lane, 0, dur, roundedW));
      }
      ovCache = { buffer: buf, width: roundedW, lanes };
      overviewPeaksCacheRef.current = ovCache;
    }

    // Background
    ctx.fillStyle = '#050807';
    ctx.fillRect(0, 0, w, h);

    // Draw full-track waveform peaks
    for (let lane = 0; lane < laneCount; lane += 1) {
      const laneTop = lane * laneH;
      const laneMid = laneTop + laneH / 2;
      const maxAmpPx = laneH * 0.44;
      const peaks = ovCache.lanes[lane];

      // Subtle center line
      ctx.strokeStyle = 'rgba(62, 232, 160, 0.2)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, Math.round(laneMid) + 0.5);
      ctx.lineTo(w, Math.round(laneMid) + 0.5);
      ctx.stroke();

      ctx.fillStyle = '#3EE8A0';
      const pLen = peaks.max.length;
      for (let x = 0; x < pLen; x += 1) {
        const colTime = ((x + 0.5) / pLen) * dur;
        const colGain =
          !sel || (colTime >= sel.start && colTime <= sel.end) ? gainScale : 1;
        const mn = Math.max(-1, Math.min(1, peaks.min[x] * colGain));
        const mx = Math.max(-1, Math.min(1, peaks.max[x] * colGain));
        const y0 = laneMid - mx * maxAmpPx;
        const y1 = laneMid - mn * maxAmpPx;
        ctx.fillRect(x, y0, 1, Math.max(1, y1 - y0));
      }
    }

    // Active selection overlay in overview
    if (sel) {
      const sx0 = Math.max(0, (sel.start / dur) * w);
      const sx1 = Math.min(w, (sel.end / dur) * w);
      if (sx1 > sx0) {
        ctx.fillStyle = 'rgba(226, 232, 240, 0.22)';
        ctx.fillRect(sx0, 0, Math.max(2, sx1 - sx0), plotH);
      }
    }

    // Viewport bracket window [vStart, vEnd]
    const rawX0 = (vStart / dur) * w;
    const rawX1 = (vEnd / dur) * w;
    const minBoxW = 18;
    let bx0 = Math.max(0, Math.min(w - minBoxW, rawX0));
    let bx1 = Math.max(bx0 + minBoxW, Math.min(w, rawX1));
    if (rawX1 - rawX0 >= w - 1) {
      bx0 = 0;
      bx1 = w;
    }

    // Darken areas outside visible viewport
    ctx.fillStyle = 'rgba(0, 0, 0, 0.52)';
    if (bx0 > 0) ctx.fillRect(0, 0, bx0, plotH);
    if (bx1 < w) ctx.fillRect(bx1, 0, w - bx1, plotH);

    // Bottom rail track background
    ctx.fillStyle = '#181B1F';
    ctx.fillRect(0, plotH, w, railH);

    // Bottom connecting bar of the viewport bracket
    ctx.fillStyle = '#6B7280';
    ctx.fillRect(bx0, plotH + 1, bx1 - bx0, railH - 2);

    // Subtle border around viewport window
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.55)';
    ctx.lineWidth = 1;
    ctx.strokeRect(bx0 + 0.5, 0.5, Math.max(1, bx1 - bx0 - 1), plotH - 1);

    // Left & right draggable handle pills (matching Adobe Audition look)
    const drawHandle = (hx: number) => {
      const hw = 7;
      const clampedX = Math.max(0, Math.min(w - hw, hx - hw / 2));
      ctx.fillStyle = '#9CA3AF';
      ctx.beginPath();
      ctx.roundRect(clampedX, 1, hw, plotH - 2, 3);
      ctx.fill();
      ctx.fillStyle = '#1F2937';
      ctx.fillRect(clampedX + 2.5, 6, 1, Math.max(4, plotH - 12));
      ctx.fillRect(clampedX + 4.5, 6, 1, Math.max(4, plotH - 12));
    };
    drawHandle(bx0);
    drawHandle(bx1);
  }, []);

  // rAF-coalesced direct canvas redraw (bypasses React reconciliation during pan/zoom/pinch/drag!)
  const scheduleGestureRender = useCallback(
    (commitReactViewAfterIdle = false) => {
      if (gestureRafRef.current === null) {
        gestureRafRef.current = requestAnimationFrame(() => {
          gestureRafRef.current = null;
          renderMainCanvas();
          renderOverviewCanvas();
          updatePlayheadVisuals();
        });
      }
      if (commitReactViewAfterIdle) {
        if (viewCommitTimerRef.current !== null) {
          window.clearTimeout(viewCommitTimerRef.current);
        }
        viewCommitTimerRef.current = window.setTimeout(() => {
          viewCommitTimerRef.current = null;
          const { start, end } = viewRangeRef.current;
          setViewStartSec(start);
          setViewEndSec(end);
        }, 90);
      }
    },
    [renderMainCanvas, renderOverviewCanvas, updatePlayheadVisuals]
  );

  // Redraw base canvases when session/view/selection/gain/size changes (NOT on playhead updates!)
  useEffect(() => {
    renderMainCanvas();
    renderOverviewCanvas();
    updatePlayheadVisuals();
  }, [
    session,
    viewStartSec,
    viewEndSec,
    normalizedSel,
    liveGainDb,
    canvasSizeTick,
    renderMainCanvas,
    renderOverviewCanvas,
    updatePlayheadVisuals,
  ]);

  // Sync playhead visuals whenever discrete playheadSec state changes (stop/seek/edit/track load)
  useEffect(() => {
    updatePlayheadVisuals(playheadSec);
  }, [playheadSec, session, updatePlayheadVisuals]);

  // Waveform mouse/touch selection handlers (uses cached rect when dragging for zero layout reflow)
  const clientXToTime = useCallback((clientX: number, useCachedRect = false): number => {
    const canvas = mainCanvasRef.current;
    if (!canvas || !sessionRef.current) return 0;
    const rect =
      (useCachedRect && mainCanvasRectRef.current) || canvas.getBoundingClientRect();
    if (useCachedRect && !mainCanvasRectRef.current) {
      mainCanvasRectRef.current = rect;
    }
    const plotW = Math.max(40, rect.width - 40);
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / plotW));
    const { start, end } = viewRangeRef.current;
    return start + ratio * Math.max(0.01, end - start);
  }, []);

  const dragModeRef = useRef<'new' | 'resize-start' | 'resize-end' | 'pan'>('new');
  const hasActiveSession = Boolean(session);

  // Native { passive: false } listeners for butter-smooth wheel zoom/pan on Windows
  // and 2-finger pinch-to-zoom + 2-finger pan on mobile without scrolling the page.
  useEffect(() => {
    const canvas = mainCanvasRef.current;
    if (!canvas || !hasActiveSession) return;

    const normalizeWheelPx = (e: WheelEvent, fallbackSize: number) => {
      const mul =
        e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? Math.max(200, fallbackSize) : 1;
      return { dx: e.deltaX * mul, dy: e.deltaY * mul };
    };

    const getCanvasTime = (clientX: number, useCachedRect = false) => {
      const rect =
        (useCachedRect && mainCanvasRectRef.current) || canvas.getBoundingClientRect();
      if (useCachedRect && !mainCanvasRectRef.current) {
        mainCanvasRectRef.current = rect;
      }
      const plotW = Math.max(40, rect.width - 40);
      const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / plotW));
      const { start, end } = viewRangeRef.current;
      return {
        ratio,
        plotW,
        time: start + ratio * Math.max(0.01, end - start),
      };
    };

    const applyFastViewRange = (nextStart: number, nextEnd: number) => {
      viewRangeRef.current = {
        ...viewRangeRef.current,
        start: nextStart,
        end: nextEnd,
      };
      scheduleGestureRender(true);
    };

    const onWheel = (e: WheelEvent) => {
      const { start, end, duration } = viewRangeRef.current;
      if (duration <= 0) return;
      e.preventDefault();
      setContextMenu(null);

      const { dx, dy } = normalizeWheelPx(e, canvas.clientWidth);
      const span = Math.max(0.05, end - start);

      if (e.shiftKey || Math.abs(dx) > Math.abs(dy)) {
        if (span >= duration - 0.005) return;
        const deltaRaw = Math.abs(dx) > Math.abs(dy) ? dx : dy;
        const plotW = Math.max(40, canvas.clientWidth - 40);
        const shiftSec = (deltaRaw / plotW) * span;
        let nextStart = start + shiftSec;
        let nextEnd = nextStart + span;
        if (nextStart < 0) {
          nextStart = 0;
          nextEnd = Math.min(duration, span);
        }
        if (nextEnd > duration) {
          nextEnd = duration;
          nextStart = Math.max(0, duration - span);
        }
        applyFastViewRange(nextStart, nextEnd);
      } else {
        const { ratio, time: anchor } = getCanvasTime(e.clientX, false);
        // Continuous exponential zoom curve feels smooth on trackpads, high-res wheels, and mice
        const clampedDy = Math.max(-240, Math.min(240, dy));
        const factor = Math.exp(clampedDy * 0.0022);
        const minSpan = Math.min(0.15, duration);
        const nextSpan = Math.max(minSpan, Math.min(duration, span * factor));
        let nextStart = anchor - ratio * nextSpan;
        let nextEnd = nextStart + nextSpan;
        if (nextStart < 0) {
          nextStart = 0;
          nextEnd = Math.min(duration, nextSpan);
        }
        if (nextEnd > duration) {
          nextEnd = duration;
          nextStart = Math.max(0, duration - nextSpan);
        }
        applyFastViewRange(nextStart, nextEnd);
      }
    };

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length >= 2) {
        e.preventDefault();
        dragStateRef.current.active = false;
        dragStateRef.current.moved = false;
        dragModeRef.current = 'new';
        mainCanvasRectRef.current = canvas.getBoundingClientRect();
        setContextMenu(null);
        const dx = e.touches[0].clientX - e.touches[1].clientX;
        const dy = e.touches[0].clientY - e.touches[1].clientY;
        const midX = (e.touches[0].clientX + e.touches[1].clientX) / 2;
        pinchStateRef.current = { dist: Math.max(10, Math.hypot(dx, dy)), midX };
      }
    };

    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length >= 2 && pinchStateRef.current) {
        e.preventDefault();
        dragStateRef.current.active = false;
        const { start, end, duration } = viewRangeRef.current;
        if (duration <= 0) return;

        const dx = e.touches[0].clientX - e.touches[1].clientX;
        const dy = e.touches[0].clientY - e.touches[1].clientY;
        const curDist = Math.max(10, Math.hypot(dx, dy));
        const curMidX = (e.touches[0].clientX + e.touches[1].clientX) / 2;

        const prev = pinchStateRef.current;
        const factor = Math.max(0.5, Math.min(2.0, prev.dist / curDist));
        const curSpan = Math.max(0.05, end - start);
        const minSpan = Math.min(0.15, duration);
        const nextSpan = Math.max(minSpan, Math.min(duration, curSpan * factor));

        const { ratio: prevRatio, plotW } = getCanvasTime(prev.midX, true);
        const panPx = curMidX - prev.midX;
        const anchorTime = start + prevRatio * curSpan;
        const panSec = (panPx / plotW) * nextSpan;

        let nextStart = anchorTime - prevRatio * nextSpan - panSec;
        let nextEnd = nextStart + nextSpan;
        if (nextStart < 0) {
          nextStart = 0;
          nextEnd = Math.min(duration, nextSpan);
        }
        if (nextEnd > duration) {
          nextEnd = duration;
          nextStart = Math.max(0, duration - nextSpan);
        }

        pinchStateRef.current = { dist: curDist, midX: curMidX };
        applyFastViewRange(nextStart, nextEnd);
      }
    };

    const onTouchEnd = (e: TouchEvent) => {
      if (e.touches.length < 2) {
        pinchStateRef.current = null;
        mainCanvasRectRef.current = null;
      }
    };

    canvas.addEventListener('wheel', onWheel, { passive: false });
    canvas.addEventListener('touchstart', onTouchStart, { passive: false });
    canvas.addEventListener('touchmove', onTouchMove, { passive: false });
    canvas.addEventListener('touchend', onTouchEnd);
    canvas.addEventListener('touchcancel', onTouchEnd);

    return () => {
      canvas.removeEventListener('wheel', onWheel);
      canvas.removeEventListener('touchstart', onTouchStart);
      canvas.removeEventListener('touchmove', onTouchMove);
      canvas.removeEventListener('touchend', onTouchEnd);
      canvas.removeEventListener('touchcancel', onTouchEnd);
    };
  }, [hasActiveSession, scheduleGestureRender]);

  // Native { passive: false } wheel listener on overview minimap so zooming never scrolls the page
  useEffect(() => {
    const canvas = overviewCanvasRef.current;
    if (!canvas || !hasActiveSession) return;
    const onOverviewWheel = (e: WheelEvent) => {
      const { duration, start, end } = viewRangeRef.current;
      if (duration <= 0) return;
      e.preventDefault();
      const rect = canvas.getBoundingClientRect();
      const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
      const mul = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? Math.max(200, rect.width) : 1;
      const clampedDy = Math.max(-240, Math.min(240, e.deltaY * mul));
      const factor = Math.exp(clampedDy * 0.0022);
      const curSpan = Math.max(0.05, end - start);
      const minSpan = Math.min(0.15, duration);
      const nextSpan = Math.max(minSpan, Math.min(duration, curSpan * factor));
      const anchor = ratio * duration;
      let nextStart = anchor - ratio * nextSpan;
      let nextEnd = nextStart + nextSpan;
      if (nextStart < 0) {
        nextStart = 0;
        nextEnd = Math.min(duration, nextSpan);
      }
      if (nextEnd > duration) {
        nextEnd = duration;
        nextStart = Math.max(0, duration - nextSpan);
      }
      viewRangeRef.current = { start: nextStart, end: nextEnd, duration };
      scheduleGestureRender(true);
    };
    canvas.addEventListener('wheel', onOverviewWheel, { passive: false });
    return () => canvas.removeEventListener('wheel', onOverviewWheel);
  }, [hasActiveSession, scheduleGestureRender]);

  const handleMainPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!session) return;
    if (pinchStateRef.current) return;
    const isPanGesture = e.button === 1 || (e.button === 0 && e.altKey);
    if (e.button !== 0 && !isPanGesture) return;
    if (contextMenu) setContextMenu(null);

    const canvas = mainCanvasRef.current;
    if (canvas) {
      mainCanvasRectRef.current = canvas.getBoundingClientRect();
    }

    if (isPanGesture) {
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      const { start, end } = viewRangeRef.current;
      dragModeRef.current = 'pan';
      dragStateRef.current = {
        active: true,
        anchorSec: 0,
        moved: true,
        panStartX: e.clientX,
        panInitStart: start,
        panInitEnd: end,
      };
      e.currentTarget.style.cursor = 'grabbing';
      return;
    }

    const t = clientXToTime(e.clientX, true);
    let mode: 'new' | 'resize-start' | 'resize-end' = 'new';
    let anchor = t;
    const sel = normalizedSelRef.current;
    const { start: vStart, end: vEnd } = viewRangeRef.current;

    if (canvas && sel && mainCanvasRectRef.current) {
      const rect = mainCanvasRectRef.current;
      const plotW = Math.max(40, rect.width - 40);
      const span = Math.max(0.01, vEnd - vStart);
      const startX = rect.left + ((sel.start - vStart) / span) * plotW;
      const endX = rect.left + ((sel.end - vStart) / span) * plotW;
      const distStart = Math.abs(e.clientX - startX);
      const distEnd = Math.abs(e.clientX - endX);
      if (distStart <= 14 && distStart <= distEnd) {
        mode = 'resize-start';
        anchor = sel.end;
      } else if (distEnd <= 14) {
        mode = 'resize-end';
        anchor = sel.start;
      }
    }

    e.currentTarget.setPointerCapture(e.pointerId);
    dragModeRef.current = mode;
    dragStateRef.current = {
      active: true,
      anchorSec: anchor,
      moved: mode !== 'new',
      panStartX: e.clientX,
      panInitStart: vStart,
      panInitEnd: vEnd,
    };
    if (mode === 'new') {
      updatePlayheadVisuals(t);
    }
  };

  const handleMainPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (pinchStateRef.current) {
      dragStateRef.current.active = false;
      return;
    }
    const canvas = mainCanvasRef.current;
    if (!dragStateRef.current.active || !sessionRef.current) {
      // Hover cursor hint without triggering React re-renders
      if (canvas) {
        const sel = normalizedSelRef.current;
        if (sel) {
          const rect = mainCanvasRectRef.current || canvas.getBoundingClientRect();
          const plotW = Math.max(40, rect.width - 40);
          const { start: vStart, end: vEnd } = viewRangeRef.current;
          const span = Math.max(0.01, vEnd - vStart);
          const startX = rect.left + ((sel.start - vStart) / span) * plotW;
          const endX = rect.left + ((sel.end - vStart) / span) * plotW;
          canvas.style.cursor =
            Math.abs(e.clientX - startX) <= 14 || Math.abs(e.clientX - endX) <= 14
              ? 'ew-resize'
              : 'crosshair';
        } else {
          canvas.style.cursor = 'crosshair';
        }
      }
      return;
    }

    if (dragModeRef.current === 'pan') {
      const rect = mainCanvasRectRef.current || canvas?.getBoundingClientRect();
      if (!rect) return;
      const plotW = Math.max(40, rect.width - 40);
      const { duration } = viewRangeRef.current;
      const span = Math.max(0.05, dragStateRef.current.panInitEnd - dragStateRef.current.panInitStart);
      if (span >= duration - 0.005) return;
      const deltaSec = ((dragStateRef.current.panStartX - e.clientX) / plotW) * span;
      let nextStart = dragStateRef.current.panInitStart + deltaSec;
      let nextEnd = nextStart + span;
      if (nextStart < 0) {
        nextStart = 0;
        nextEnd = Math.min(duration, span);
      }
      if (nextEnd > duration) {
        nextEnd = duration;
        nextStart = Math.max(0, duration - span);
      }
      viewRangeRef.current = { start: nextStart, end: nextEnd, duration };
      scheduleGestureRender(false);
      return;
    }

    const t = clientXToTime(e.clientX, true);
    if (dragModeRef.current === 'resize-start' || dragModeRef.current === 'resize-end') {
      normalizedSelRef.current = {
        start: Math.min(dragStateRef.current.anchorSec, t),
        end: Math.max(dragStateRef.current.anchorSec, t),
      };
      scheduleGestureRender(false);
      return;
    }
    if (Math.abs(t - dragStateRef.current.anchorSec) > 0.01) {
      dragStateRef.current.moved = true;
      normalizedSelRef.current = {
        start: Math.min(dragStateRef.current.anchorSec, t),
        end: Math.max(dragStateRef.current.anchorSec, t),
      };
      scheduleGestureRender(false);
    }
  };

  const handleMainPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!dragStateRef.current.active) return;
    const { moved, anchorSec } = dragStateRef.current;
    const mode = dragModeRef.current;
    dragStateRef.current.active = false;
    dragModeRef.current = 'new';
    mainCanvasRectRef.current = null;
    e.currentTarget.style.cursor = 'crosshair';
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore
    }
    if (pinchStateRef.current) return;
    if (mode === 'pan') {
      const { start, end } = viewRangeRef.current;
      setViewStartSec(start);
      setViewEndSec(end);
      return;
    }
    if (!moved) {
      normalizedSelRef.current = null;
      setSelStartSec(null);
      setSelEndSec(null);
      setPlayhead(anchorSec);
      if (isPlaying) {
        void startPlaybackFrom(anchorSec);
      }
    } else if (normalizedSelRef.current) {
      setSelStartSec(normalizedSelRef.current.start);
      setSelEndSec(normalizedSelRef.current.end);
      setPlayheadSec(playheadRef.current);
    }
  };

  const handleMainDoubleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!session || e.button !== 0) return;
    e.preventDefault();
    const dur = session.buffer.duration;
    setSelStartSec(0);
    setSelEndSec(dur);
    setStatusText('Piste sélectionnée');
    onNotify(`Piste complète sélectionnée (0:00.000 → ${formatTimecode(dur)}).`);
  };

  // Overview Navigation Bar pointer handlers (direct rAF rendering, zero React jank!)
  const handleOverviewPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!session || e.button !== 0) return;
    const canvas = overviewCanvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    overviewCanvasRectRef.current = rect;
    const w = Math.max(1, rect.width);
    const dur = Math.max(0.01, session.buffer.duration);
    const { start: curStart, end: curEnd } = viewRangeRef.current;
    const localX = Math.max(0, Math.min(w, e.clientX - rect.left));
    const bx0 = (curStart / dur) * w;
    const bx1 = (curEnd / dur) * w;
    const handleHit = 16;

    let mode: 'pan' | 'resize-start' | 'resize-end' = 'pan';
    let initStart = curStart;
    let initEnd = curEnd;

    if (Math.abs(localX - bx0) <= handleHit && localX <= (bx0 + bx1) / 2) {
      mode = 'resize-start';
    } else if (Math.abs(localX - bx1) <= handleHit) {
      mode = 'resize-end';
    } else if (localX < bx0 || localX > bx1) {
      // Jump window centered on click position
      const span = Math.max(Math.min(0.15, dur), curEnd - curStart);
      const clickSec = (localX / w) * dur;
      let nextStart = clickSec - span / 2;
      let nextEnd = nextStart + span;
      if (nextStart < 0) {
        nextStart = 0;
        nextEnd = Math.min(dur, span);
      }
      if (nextEnd > dur) {
        nextEnd = dur;
        nextStart = Math.max(0, dur - span);
      }
      viewRangeRef.current = { start: nextStart, end: nextEnd, duration: dur };
      scheduleGestureRender(false);
      initStart = nextStart;
      initEnd = nextEnd;
      mode = 'pan';
    }

    e.currentTarget.setPointerCapture(e.pointerId);
    overviewDragRef.current = { mode, startX: e.clientX, initStart, initEnd };
  };

  const handleOverviewPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = overviewDragRef.current;
    const canvas = overviewCanvasRef.current;
    if (!drag || !canvas || !sessionRef.current) return;
    const rect = overviewCanvasRectRef.current || canvas.getBoundingClientRect();
    const w = Math.max(1, rect.width);
    const dur = Math.max(0.01, sessionRef.current.buffer.duration);
    const minSpan = Math.min(0.15, dur);
    const deltaSec = ((e.clientX - drag.startX) / w) * dur;

    if (drag.mode === 'pan') {
      const span = Math.max(minSpan, drag.initEnd - drag.initStart);
      let nextStart = drag.initStart + deltaSec;
      let nextEnd = nextStart + span;
      if (nextStart < 0) {
        nextStart = 0;
        nextEnd = Math.min(dur, span);
      }
      if (nextEnd > dur) {
        nextEnd = dur;
        nextStart = Math.max(0, dur - span);
      }
      viewRangeRef.current = { start: nextStart, end: nextEnd, duration: dur };
    } else if (drag.mode === 'resize-start') {
      const nextStart = Math.max(0, Math.min(drag.initEnd - minSpan, drag.initStart + deltaSec));
      viewRangeRef.current = { ...viewRangeRef.current, start: nextStart };
    } else {
      const nextEnd = Math.min(dur, Math.max(drag.initStart + minSpan, drag.initEnd + deltaSec));
      viewRangeRef.current = { ...viewRangeRef.current, end: nextEnd };
    }
    scheduleGestureRender(false);
  };

  const handleOverviewPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!overviewDragRef.current) return;
    overviewDragRef.current = null;
    overviewCanvasRectRef.current = null;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore
    }
    const { start, end } = viewRangeRef.current;
    setViewStartSec(start);
    setViewEndSec(end);
  };

  const handleJumpToStart = useCallback(() => {
    const activeSession = sessionRef.current;
    if (!activeSession) return;
    const { start, end } = viewRangeRef.current;
    const span = Math.max(0.15, end - start);
    const nextEnd = Math.min(activeSession.buffer.duration, span);
    viewRangeRef.current = {
      start: 0,
      end: nextEnd,
      duration: activeSession.buffer.duration,
    };
    setViewStartSec(0);
    setViewEndSec(nextEnd);
  }, []);

  const handleJumpToEnd = useCallback(() => {
    const activeSession = sessionRef.current;
    if (!activeSession) return;
    const dur = activeSession.buffer.duration;
    const { start, end } = viewRangeRef.current;
    const span = Math.max(0.15, end - start);
    const nextStart = Math.max(0, dur - span);
    viewRangeRef.current = { start: nextStart, end: dur, duration: dur };
    setViewEndSec(dur);
    setViewStartSec(nextStart);
  }, []);

  const handleMainContextMenu = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!session) return;
    e.preventDefault();
    const clickSec = clientXToTime(e.clientX);
    const menuW = 248;
    const menuH = 440;
    const x = Math.max(8, Math.min(window.innerWidth - menuW - 8, e.clientX));
    const y = Math.max(8, Math.min(window.innerHeight - menuH - 8, e.clientY));
    setContextMenu({ x, y, clickSec });
  };

  // Real current peak dB readout (O(width) from cached pyramid, decoupled from liveGainDb!)
  const basePeakAmplitude = useMemo(() => {
    if (!session) return null;
    return measurePeakAmplitudeFast(session.buffer, normalizedSel?.start, normalizedSel?.end);
  }, [session, normalizedSel]);

  const peakReadoutDb = useMemo(() => {
    if (basePeakAmplitude === null) return null;
    if (basePeakAmplitude < 1e-6) return '-∞ dB';
    return `${(20 * Math.log10(basePeakAmplitude) + liveGainDb).toFixed(1)} dB`;
  }, [basePeakAmplitude, liveGainDb]);

  const mp3SurroundBlocked = exportFormat === 'mp3' && exportChannels > 2;

  return (
    <section
      onDragEnter={handleStudioDragEnter}
      onDragOver={handleStudioDragOver}
      onDragLeave={handleStudioDragLeave}
      onDrop={(e) => void handleStudioDrop(e)}
      className="relative w-full flex-1 flex flex-col min-h-0 overflow-hidden bg-[#111315] text-slate-200 border-t border-[#2B313A]"
    >
      {isDragOver && (
        <div className="pointer-events-none absolute inset-0 z-50 bg-[#050807]/85 backdrop-blur-sm border-2 border-dashed border-[#0DF29E] flex items-center justify-center p-6">
          <div className="text-center space-y-2 max-w-md">
            <FolderOpen className="w-10 h-10 text-[#0DF29E] mx-auto" />
            <p className="font-display text-base font-bold text-white">
              Déposez un dossier ou des pistes audio
            </p>
            <p className="text-xs text-slate-300">
              Le chemin d’origine est conservé pour exporter et écraser directement les fichiers sources sans les re-sélectionner.
            </p>
          </div>
        </div>
      )}
      {/* Studio Top Bar */}
      <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-[#1B1F24] border-b border-[#2B313A]">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-[#0DF29E]/15 text-[#0DF29E]">
            <AudioWaveform className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 min-w-0">
              <span className="font-display text-sm font-bold text-slate-100 whitespace-nowrap">
                Audition
              </span>
              {session && (
                <>
                  <span className="text-slate-600" aria-hidden="true">·</span>
                  <span className="text-xs text-slate-300 truncate max-w-[220px] sm:max-w-md font-mono">
                    {session.item.name}
                    {session.dirty ? ' *' : ''}
                  </span>
                  <span
                    className={`hidden sm:inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold whitespace-nowrap ${
                      statusText === 'Erreur'
                        ? 'bg-rose-900/60 text-rose-200'
                        : statusText === 'Enregistré' || statusText === 'Copie créée'
                        ? 'bg-emerald-900/60 text-emerald-200'
                        : statusText === 'Modifié'
                        ? 'bg-amber-900/60 text-amber-200'
                        : 'bg-[#252A31] text-slate-300'
                    }`}
                  >
                    {statusText}
                  </span>
                </>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          <button
            type="button"
            onClick={() => void handleOpenAudioFileTrigger()}
            disabled={busyAction !== null}
            className="h-8 px-2.5 rounded-md bg-[#252A31] hover:bg-[#303741] text-slate-100 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap transition-colors disabled:opacity-50"
          >
            <Upload className="w-3.5 h-3.5 text-[#38BDF8]" />
            Importer
          </button>
          <button
            type="button"
            onClick={() => void handleOpenAudioFolderTrigger()}
            disabled={busyAction !== null}
            title="Importer un dossier audio en conservant le chemin d’origine"
            className="h-8 px-2.5 rounded-md bg-[#252A31] hover:bg-[#303741] text-slate-100 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap transition-colors disabled:opacity-50"
          >
            <FolderOpen className="w-3.5 h-3.5 text-amber-400" />
            Dossier
          </button>
          {onOpenNetwork && (
            <button
              type="button"
              onClick={onOpenNetwork}
              className="h-8 px-2.5 rounded-md bg-[#252A31] hover:bg-[#303741] text-slate-100 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
            >
              <Server className="w-3.5 h-3.5 text-[#0DF29E]" />
              Serveurs LAN
            </button>
          )}
          <button
            type="button"
            onClick={() => void handleSendToServer()}
            disabled={!session || busyAction !== null}
            className="h-8 px-2.5 rounded-md bg-[#252A31] hover:bg-[#303741] text-slate-100 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap transition-colors disabled:opacity-40"
          >
            <HardDrive className="w-3.5 h-3.5 text-amber-400" />
            Vers serveur
          </button>
          <button
            type="button"
            onClick={handlePrimarySave}
            disabled={!session || busyAction !== null || mp3SurroundBlocked}
            className={`h-8 px-2.5 rounded-md text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap transition-colors disabled:opacity-40 ${
              saveMode === 'copy'
                ? 'bg-sky-600 hover:bg-sky-500'
                : 'bg-emerald-600 hover:bg-emerald-500'
            }`}
          >
            {saveMode === 'copy' ? <Copy className="w-3.5 h-3.5" /> : <Save className="w-3.5 h-3.5" />}
            {saveMode === 'copy' ? 'Créer copie' : 'Écraser source'}
          </button>
          <button
            type="button"
            onClick={handleDirectExport}
            disabled={!session || busyAction !== null || mp3SurroundBlocked}
            title={
              session && hasDirectExportTarget(session.item)
                ? `Exporter directement vers le chemin source : ${getDirectExportPathLabel(session.item)}`
                : 'Exporter / télécharger le fichier converti'
            }
            className="h-8 px-2.5 rounded-md bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap transition-colors disabled:opacity-40"
          >
            <Download className="w-3.5 h-3.5" />
            Exporter
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept="audio/*,video/mp4"
            onChange={(e) => void handleFileImport(e)}
            className="hidden"
          />
          <input
            ref={folderInputRef}
            type="file"
            accept="audio/*,video/mp4"
            multiple
            {...({ webkitdirectory: '' } as React.InputHTMLAttributes<HTMLInputElement>)}
            onChange={(e) => void handleFileImport(e)}
            className="hidden"
          />
          <input
            ref={linkSourceInputRef}
            type="file"
            accept="audio/*,video/mp4"
            onChange={(e) => void handleLinkSourceInputChange(e)}
            className="hidden"
          />
        </div>
      </div>

      {errorMsg && (
        <div className="shrink-0 px-3.5 py-2 bg-rose-950/70 border-b border-rose-800/70 text-rose-200 text-xs flex items-center justify-between gap-2">
          <span>{errorMsg}</span>
          <button
            type="button"
            onClick={() => setErrorMsg(null)}
            className="text-rose-300 hover:text-white text-xs font-semibold whitespace-nowrap"
          >
            Fermer
          </button>
        </div>
      )}

      {/* Main Studio Grid: Left Panels + Right Waveform Editor */}
      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[310px_minmax(0,1fr)] xl:grid-cols-[340px_minmax(0,1fr)]">
        {/* LEFT COLUMN */}
        <aside className="bg-[#181B1F] border-b lg:border-b-0 lg:border-r border-[#2B313A] flex flex-col min-h-0 lg:overflow-y-auto">
          {/* Top-Left: Files */}
          <div className="border-b border-[#2B313A]">
            <div className="flex items-center justify-between px-3 py-2 border-b border-[#2B313A] bg-[#1D2126]">
              <span className="text-xs font-semibold text-slate-100">Fichiers</span>
              <span className="text-[10px] font-mono text-slate-500 tabular-nums">
                {sourceFilter === 'server'
                  ? activeServerId === STUDIO_SERVER_ID
                    ? filteredTracks.length
                    : activeFavoriteServer
                    ? filteredRemoteItems.length
                    : filteredFavoriteServers.length + (serverFiles.length > 0 ? 1 : 0)
                  : deviceFolderView.folders.length + deviceFolderView.tracks.length}
              </span>
            </div>

            <div className="p-2.5 space-y-2">
              {/* Source filter segmented control */}
              <div className="grid grid-cols-3 gap-1 p-0.5 bg-[#111315] rounded-md">
                {(
                  [
                    { id: 'all', label: 'Tous' },
                    { id: 'device', label: 'Mobile / PC' },
                    { id: 'server', label: 'Serveur' },
                  ] as const
                ).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => {
                      setSourceFilter(f.id);
                      if (f.id === 'server') {
                        setDeviceFolderPath([]);
                      }
                    }}
                    className={`py-1 text-[11px] font-medium rounded whitespace-nowrap transition-colors ${
                      sourceFilter === f.id
                        ? 'bg-[#2B313A] text-white'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>

              {/* Search + Toolbar */}
              <div className="flex items-center gap-1.5">
                <div className="relative flex-1 min-w-0">
                  <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder={
                      sourceFilter === 'server' && !activeServerId
                        ? 'Filtrer les serveurs...'
                        : 'Filtrer dossiers et pistes...'
                    }
                    className="w-full h-7 pl-7 pr-2 rounded bg-[#111315] border border-[#2B313A] text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-[#38BDF8]"
                  />
                </div>
                {sourceFilter !== 'server' && (
                  <button
                    type="button"
                    onClick={() => {
                      if (refreshingDeviceList) return;
                      setRefreshingDeviceList(true);
                      void onRefreshLibrary()
                        .then(() => {
                          onNotify('Liste audio synchronisée avec l’appareil.');
                        })
                        .finally(() => {
                          setRefreshingDeviceList(false);
                        });
                    }}
                    disabled={refreshingDeviceList}
                    title="Actualiser et retirer les fichiers absents de l’appareil"
                    aria-label="Actualiser la liste audio"
                    className="h-7 w-7 shrink-0 rounded bg-[#252A31] hover:bg-[#303741] flex items-center justify-center text-slate-300 hover:text-white disabled:opacity-45"
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 ${refreshingDeviceList ? 'animate-spin' : ''}`}
                    />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void handleOpenAudioFileTrigger()}
                  title="Ouvrir un fichier audio source"
                  aria-label="Ouvrir un fichier audio source"
                  className="h-7 w-7 shrink-0 rounded bg-[#252A31] hover:bg-[#303741] flex items-center justify-center text-slate-300"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => session && setConfirmDeleteItem(session.item)}
                  disabled={!session}
                  title="Supprimer le fichier actif"
                  aria-label="Supprimer le fichier actif"
                  className="h-7 w-7 shrink-0 rounded bg-[#252A31] hover:bg-rose-900/60 flex items-center justify-center text-slate-300 hover:text-rose-300 disabled:opacity-35"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>

              {/* Folder / Server Breadcrumb Bar */}
              {sourceFilter === 'server' && activeServerId && (
                <div className="flex items-center justify-between gap-1.5 px-2 py-1 rounded bg-[#1D2126] border border-[#2B313A]">
                  <button
                    type="button"
                    onClick={handleRemoteNavigateBack}
                    className="min-w-0 flex items-center gap-1 text-[11px] font-medium text-[#38BDF8] hover:text-white truncate"
                  >
                    <ChevronLeft className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">
                      {activeServerId === STUDIO_SERVER_ID
                        ? 'Serveurs / Studio'
                        : serverSubPath
                        ? `${activeFavoriteServer?.name || 'Serveur'} / ${serverSubPath.split('/').filter(Boolean).slice(-1)[0] || ''}`
                        : `Serveurs / ${activeFavoriteServer?.name || ''}`}
                    </span>
                  </button>
                  {activeFavoriteServer && (
                    <button
                      type="button"
                      onClick={() => void loadRemoteServerFolder(activeFavoriteServer, serverSubPath)}
                      disabled={loadingRemoteDir}
                      title="Actualiser le dossier"
                      aria-label="Actualiser le dossier"
                      className="p-0.5 text-slate-400 hover:text-white disabled:opacity-40 shrink-0"
                    >
                      <RefreshCw className={`w-3 h-3 ${loadingRemoteDir ? 'animate-spin' : ''}`} />
                    </button>
                  )}
                </div>
              )}

              {sourceFilter !== 'server' && deviceFolderPath.length > 0 && !deviceFolderView.searching && (
                <div className="flex items-center gap-1 px-2 py-1 rounded bg-[#1D2126] border border-[#2B313A] overflow-x-auto">
                  <button
                    type="button"
                    onClick={() => setDeviceFolderPath((prev) => prev.slice(0, -1))}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-[#38BDF8] hover:text-white shrink-0"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                    Retour
                  </button>
                  <span className="text-slate-600 text-[10px]">/</span>
                  <div className="flex items-center gap-1 min-w-0 text-[11px] text-slate-300 truncate">
                    {deviceFolderPath.map((seg, idx) => (
                      <React.Fragment key={`${seg}-${idx}`}>
                        {idx > 0 && <span className="text-slate-600">/</span>}
                        <button
                          type="button"
                          onClick={() => setDeviceFolderPath((prev) => prev.slice(0, idx + 1))}
                          className={`truncate hover:text-white ${
                            idx === deviceFolderPath.length - 1 ? 'text-white font-semibold' : ''
                          }`}
                        >
                          {seg}
                        </button>
                      </React.Fragment>
                    ))}
                  </div>
                </div>
              )}

              {/* Compact File / Folder / Server Browser */}
              <div className="max-h-64 lg:max-h-[40vh] overflow-y-auto divide-y divide-[#23272D] bg-[#111315] rounded border border-[#23272D]">
                {sourceFilter === 'server' ? (
                  activeServerId === null ? (
                    /* Favorite Servers List */
                    filteredFavoriteServers.length === 0 && serverFiles.length === 0 ? (
                      <div className="p-3 text-center space-y-2">
                        <p className="text-xs text-slate-400">Aucun serveur favori configuré.</p>
                        {onOpenNetwork && (
                          <button
                            type="button"
                            onClick={onOpenNetwork}
                            className="h-7 px-3 rounded bg-[#252A31] hover:bg-[#303741] text-[11px] font-semibold text-[#0DF29E] inline-flex items-center gap-1.5"
                          >
                            <Server className="w-3 h-3" />
                            Configurer un serveur
                          </button>
                        )}
                      </div>
                    ) : (
                      <>
                        {filteredFavoriteServers.map((conn) => (
                          <button
                            key={conn.id}
                            type="button"
                            onClick={() => handleOpenFavoriteServer(conn)}
                            className="w-full px-2.5 py-2 text-left flex items-center gap-2 hover:bg-[#1B1F24] text-slate-200 transition-colors"
                          >
                            <div className="w-6 h-6 rounded bg-[#0DF29E]/12 text-[#0DF29E] flex items-center justify-center shrink-0">
                              <Star className="w-3 h-3" />
                            </div>
                            <div className="min-w-0 flex-1">
                              <p className="text-xs font-medium truncate">{conn.name}</p>
                              <p className="text-[10px] text-slate-500 font-mono truncate">
                                {conn.protocol} · {conn.host}:{conn.port}
                              </p>
                            </div>
                            <ChevronRight className="w-3.5 h-3.5 text-slate-600 shrink-0" />
                          </button>
                        ))}
                        {serverFiles.length > 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              setActiveServerId(STUDIO_SERVER_ID);
                              setSearchQuery('');
                              void loadServerList();
                            }}
                            className="w-full px-2.5 py-2 text-left flex items-center gap-2 hover:bg-[#1B1F24] text-slate-200 transition-colors"
                          >
                            <div className="w-6 h-6 rounded bg-amber-500/15 text-amber-400 flex items-center justify-center shrink-0">
                              <HardDrive className="w-3 h-3" />
                            </div>
                            <div className="min-w-0 flex-1">
                              <p className="text-xs font-medium truncate">Serveur Studio</p>
                              <p className="text-[10px] text-slate-500 font-mono">
                                {serverFiles.length} {serverFiles.length > 1 ? 'pistes' : 'piste'}
                              </p>
                            </div>
                            <ChevronRight className="w-3.5 h-3.5 text-slate-600 shrink-0" />
                          </button>
                        )}
                      </>
                    )
                  ) : activeServerId === STUDIO_SERVER_ID ? (
                    /* Built-in Studio Server files */
                    loadingServerList ? (
                      <p className="p-3 text-xs text-slate-500 text-center">Chargement…</p>
                    ) : filteredTracks.length === 0 ? (
                      <p className="p-3 text-xs text-slate-500 text-center">
                        Aucune piste dans le serveur studio.
                      </p>
                    ) : (
                      filteredTracks.map((item) => {
                        const active = session?.item.key === item.key;
                        const isLoading = loadingTrackKey === item.key;
                        return (
                          <button
                            key={item.key}
                            type="button"
                            onClick={() => void openTrackItem(item)}
                            className={`w-full px-2.5 py-2 text-left flex items-center gap-2 transition-colors ${
                              active
                                ? 'bg-[#1D2D3A] text-[#38BDF8]'
                                : 'hover:bg-[#1B1F24] text-slate-300'
                            }`}
                          >
                            <AudioWaveform
                              className={`w-3.5 h-3.5 shrink-0 ${
                                active ? 'text-[#0DF29E]' : 'text-slate-500'
                              }`}
                            />
                            <div className="min-w-0 flex-1">
                              <p className="text-xs font-medium truncate">{item.name}</p>
                              <p className="text-[10px] text-slate-500 font-mono tabular-nums">
                                {isLoading ? 'Décodage…' : `Studio · ${formatBytes(item.size)}`}
                              </p>
                            </div>
                          </button>
                        );
                      })
                    )
                  ) : loadingRemoteDir ? (
                    <p className="p-3 text-xs text-slate-500 text-center">
                      Connexion au dossier serveur…
                    </p>
                  ) : remoteDirError ? (
                    <div className="p-3 text-center space-y-2">
                      <p className="text-xs text-rose-300 break-words">{remoteDirError}</p>
                      {activeFavoriteServer && (
                        <button
                          type="button"
                          onClick={() =>
                            void loadRemoteServerFolder(activeFavoriteServer, serverSubPath)
                          }
                          className="h-6 px-2.5 rounded bg-[#252A31] hover:bg-[#303741] text-[11px] text-slate-200"
                        >
                          Réessayer
                        </button>
                      )}
                    </div>
                  ) : filteredRemoteItems.length === 0 ? (
                    <p className="p-3 text-xs text-slate-500 text-center">
                      Aucun dossier ni fichier audio ici.
                    </p>
                  ) : (
                    filteredRemoteItems.map((rItem) => {
                      const rKey = `remote::${activeFavoriteServer?.id}::${getRemoteItemKey(rItem)}`;
                      if (rItem.isDirectory) {
                        return (
                          <button
                            key={rKey}
                            type="button"
                            onClick={() => {
                              if (!activeFavoriteServer) return;
                              const nextPath = buildRemoteSubPathForDir(
                                activeFavoriteServer,
                                serverSubPath,
                                rItem
                              );
                              setServerSubPath(nextPath);
                              setSearchQuery('');
                              void loadRemoteServerFolder(activeFavoriteServer, nextPath);
                            }}
                            className="w-full px-2.5 py-2 text-left flex items-center gap-2 hover:bg-[#1B1F24] text-slate-200 transition-colors"
                          >
                            <Folder className="w-4 h-4 shrink-0 text-amber-400" />
                            <div className="min-w-0 flex-1">
                              <p className="text-xs font-medium truncate">{rItem.name}</p>
                              <p className="text-[10px] text-slate-500 font-mono">
                                {rItem.isShare ? 'Partage SMB' : 'Dossier serveur'}
                              </p>
                            </div>
                            <ChevronRight className="w-3.5 h-3.5 text-slate-600 shrink-0" />
                          </button>
                        );
                      }

                      const active = session?.item.key === rKey;
                      const isLoading = loadingTrackKey === rKey;
                      const trackItem: UnifiedTrackItem = {
                        key: rKey,
                        origin: 'remote-server',
                        id: getRemoteItemKey(rItem),
                        name: rItem.name,
                        size: rItem.size || 0,
                        mimeType: guessAudioMimeFromName(rItem.name),
                        modifiedAt: Date.now(),
                        remoteRef: activeFavoriteServer
                          ? {
                              connection: activeFavoriteServer,
                              item: rItem,
                              subPath: serverSubPath,
                            }
                          : undefined,
                      };
                      return (
                        <button
                          key={rKey}
                          type="button"
                          onClick={() => void openTrackItem(trackItem)}
                          className={`w-full px-2.5 py-2 text-left flex items-center gap-2 transition-colors ${
                            active
                              ? 'bg-[#1D2D3A] text-[#38BDF8]'
                              : 'hover:bg-[#1B1F24] text-slate-300'
                          }`}
                        >
                          <AudioWaveform
                            className={`w-3.5 h-3.5 shrink-0 ${
                              active ? 'text-[#0DF29E]' : 'text-slate-500'
                            }`}
                          />
                          <div className="min-w-0 flex-1">
                            <p className="text-xs font-medium truncate">{rItem.name}</p>
                            <p className="text-[10px] text-slate-500 font-mono tabular-nums">
                              {isLoading
                                ? 'Téléchargement & décodage…'
                                : `${activeFavoriteServer?.name || 'Serveur'}${
                                    rItem.size ? ` · ${formatBytes(rItem.size)}` : ''
                                  }`}
                            </p>
                          </div>
                        </button>
                      );
                    })
                  )
                ) : deviceFolderView.folders.length === 0 && deviceFolderView.tracks.length === 0 ? (
                  <p className="p-3 text-xs text-slate-500 text-center">
                    Aucune piste audio disponible.
                  </p>
                ) : (
                  <>
                    {deviceFolderView.folders.map((fld) => (
                      <button
                        key={`folder::${fld.name}`}
                        type="button"
                        onClick={() => setDeviceFolderPath((prev) => [...prev, fld.name])}
                        className="w-full px-2.5 py-2 text-left flex items-center gap-2 hover:bg-[#1B1F24] text-slate-200 transition-colors"
                      >
                        <Folder className="w-4 h-4 shrink-0 text-amber-400" />
                        <div className="min-w-0 flex-1">
                          <p className="text-xs font-medium truncate">{fld.name}</p>
                          <p className="text-[10px] text-slate-500 font-mono tabular-nums">
                            {fld.count} {fld.count > 1 ? 'pistes audio' : 'piste audio'}
                          </p>
                        </div>
                        <ChevronRight className="w-3.5 h-3.5 text-slate-600 shrink-0" />
                      </button>
                    ))}
                    {deviceFolderView.tracks.map((item) => {
                      const active = session?.item.key === item.key;
                      const isLoading = loadingTrackKey === item.key;
                      const isInternalCopy = Boolean(item.entry && !hasRealEntryBacking(item.entry));
                      const folderLabel =
                        deviceFolderView.searching &&
                        item.folderSegments &&
                        item.folderSegments.length > 0
                          ? item.folderSegments.join(' / ')
                          : item.origin === 'server'
                          ? 'Serveur'
                          : item.origin === 'direct-handle'
                          ? 'Source directe'
                          : item.origin === 'local-upload'
                          ? 'Sans chemin source'
                          : isInternalCopy
                          ? 'Copie interne'
                          : 'Appareil';
                      return (
                        <div
                          key={item.key}
                          className={`group w-full flex items-center transition-colors ${
                            active
                              ? 'bg-[#1D2D3A] text-[#38BDF8]'
                              : 'hover:bg-[#1B1F24] text-slate-300'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => void openTrackItem(item)}
                            title={
                              isInternalCopy
                                ? 'Copie stockée dans Pivot (non liée au disque). Supprimer l’original sur l’ordinateur ne la retire pas automatiquement.'
                                : item.entry?.devicePath || item.name
                            }
                            className="flex-1 min-w-0 px-2.5 py-2 text-left flex items-center gap-2"
                          >
                            <AudioWaveform
                              className={`w-3.5 h-3.5 shrink-0 ${
                                active ? 'text-[#0DF29E]' : 'text-slate-500'
                              }`}
                            />
                            <div className="min-w-0 flex-1">
                              <p className="text-xs font-medium truncate">{item.name}</p>
                              <p className="text-[10px] text-slate-500 font-mono tabular-nums truncate">
                                {isLoading
                                  ? 'Décodage…'
                                  : `${folderLabel} · ${formatBytes(item.size)}`}
                              </p>
                            </div>
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setConfirmDeleteItem(item);
                            }}
                            title={
                              isInternalCopy
                                ? 'Supprimer cette copie interne de Pivot'
                                : item.origin === 'direct-handle' || item.origin === 'local-upload'
                                ? 'Retirer de la liste'
                                : 'Supprimer cette piste'
                            }
                            aria-label={`Supprimer ${item.name}`}
                            className="mr-1.5 h-6 w-6 shrink-0 rounded flex items-center justify-center text-slate-500 hover:text-rose-300 hover:bg-rose-900/50 opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      );
                    })}
                  </>
                )}
              </div>
            </div>
          </div>

          {/* Bottom-Left: Effects & Gain | Conversion */}
          <div className="flex-1 flex flex-col min-h-0">
            <div className="flex items-center border-b border-[#2B313A] bg-[#1D2126]">
              <button
                type="button"
                onClick={() => setBottomSideTab('effects')}
                className={`flex-1 px-2.5 py-2 text-[11px] font-semibold whitespace-nowrap border-b-2 transition-colors ${
                  bottomSideTab === 'effects'
                    ? 'border-[#38BDF8] text-slate-100 bg-[#181B1F]'
                    : 'border-transparent text-slate-400 hover:text-slate-200'
                }`}
              >
                Effets & Gain
              </button>
              <button
                type="button"
                onClick={() => setBottomSideTab('export')}
                className={`flex-1 px-2.5 py-2 text-[11px] font-semibold whitespace-nowrap border-b-2 transition-colors ${
                  bottomSideTab === 'export'
                    ? 'border-[#38BDF8] text-slate-100 bg-[#181B1F]'
                    : 'border-transparent text-slate-400 hover:text-slate-200'
                }`}
              >
                Conversion
              </button>
            </div>

            <div className="p-3 overflow-y-auto flex-1 text-xs space-y-3">
              {peakReadoutDb && bottomSideTab === 'effects' && (
                <div className="flex items-center justify-between text-[11px] font-mono text-slate-400 pb-2 border-b border-[#23272D]">
                  <span className="font-sans">Niveau crête</span>
                  <span className="text-[#0DF29E] tabular-nums">{peakReadoutDb}</span>
                </div>
              )}

              {bottomSideTab === 'effects' && (
                <div className="space-y-3">
                  {/* Gain adjustment */}
                  <div className="space-y-2 pb-3 border-b border-[#23272D]">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-slate-200 flex items-center gap-1.5">
                        <Sliders className="w-3.5 h-3.5 text-[#0DF29E]" />
                        {normalizedSel ? 'Gain (sélection)' : 'Gain (piste)'}
                      </span>
                      <span className="font-mono text-xs text-[#0DF29E] tabular-nums">
                        {effectGainDb > 0 ? '+' : ''}
                        {effectGainDb.toFixed(1)} dB
                      </span>
                    </div>
                    <input
                      type="range"
                      min={-24}
                      max={24}
                      step={0.5}
                      value={effectGainDb}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        setEffectGainDb(v);
                        setLiveGainDb(v);
                      }}
                      disabled={!session}
                      className="w-full accent-[#0DF29E]"
                    />
                    <button
                      type="button"
                      disabled={!session || Math.abs(effectGainDb) < 0.05}
                      onClick={() => handleApplyGain(effectGainDb)}
                      className="w-full h-8 rounded bg-[#0DF29E] hover:bg-[#09D88C] text-[#06130E] font-semibold text-xs disabled:opacity-35 transition-colors"
                    >
                      Appliquer le gain {normalizedSel ? '(sélection)' : '(piste)'}
                    </button>
                  </div>

                  {/* Track Edit Actions */}
                  <div className="space-y-1.5">
                    <span className="font-semibold text-slate-300 block">Édition de piste</span>
                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        disabled={!session || !normalizedSel}
                        onClick={handleTrim}
                        className="h-7 px-2 rounded bg-[#252A31] hover:bg-[#303741] text-slate-200 text-[11px] font-medium inline-flex items-center justify-center gap-1 disabled:opacity-35"
                      >
                        <Scissors className="w-3 h-3" />
                        Conserver
                      </button>
                      <button
                        type="button"
                        disabled={!session || !normalizedSel}
                        onClick={handleCutSelection}
                        className="h-7 px-2 rounded bg-[#252A31] hover:bg-rose-900/60 text-slate-200 text-[11px] font-medium inline-flex items-center justify-center gap-1 disabled:opacity-35"
                      >
                        <Trash2 className="w-3 h-3" />
                        Effacer zone
                      </button>
                      <button
                        type="button"
                        disabled={!session || !normalizedSel}
                        onClick={handleSilence}
                        className="h-7 px-2 rounded bg-[#252A31] hover:bg-[#303741] text-slate-200 text-[11px] font-medium disabled:opacity-35"
                      >
                        Silence
                      </button>
                      <button
                        type="button"
                        disabled={!session}
                        onClick={handleReverse}
                        className="h-7 px-2 rounded bg-[#252A31] hover:bg-[#303741] text-slate-200 text-[11px] font-medium disabled:opacity-35"
                      >
                        Inverser
                      </button>
                      <button
                        type="button"
                        disabled={!session}
                        onClick={() => handleFade('in')}
                        className="h-7 px-2 rounded bg-[#252A31] hover:bg-[#303741] text-slate-200 text-[11px] font-medium disabled:opacity-35"
                      >
                        Fondu entrée
                      </button>
                      <button
                        type="button"
                        disabled={!session}
                        onClick={() => handleFade('out')}
                        className="h-7 px-2 rounded bg-[#252A31] hover:bg-[#303741] text-slate-200 text-[11px] font-medium disabled:opacity-35"
                      >
                        Fondu sortie
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {bottomSideTab === 'export' && (
                <div className="space-y-3">
                  <label className="block space-y-1">
                    <span className="text-[11px] font-semibold text-slate-300">Format</span>
                    <div className="grid grid-cols-2 gap-1.5">
                      {EXPORT_FORMATS.map((fmt) => (
                        <button
                          key={fmt.id}
                          type="button"
                          onClick={() => {
                            setExportFormat(fmt.id);
                            if (fmt.id === 'mp3' && exportChannels > 2) setExportChannels(2);
                          }}
                          className={`h-8 rounded text-[11px] font-semibold transition-colors ${
                            exportFormat === fmt.id
                              ? 'bg-[#38BDF8] text-[#08121B]'
                              : 'bg-[#252A31] text-slate-200 hover:bg-[#303741]'
                          }`}
                        >
                          {fmt.label}
                        </button>
                      ))}
                    </div>
                  </label>

                  {(exportFormat === 'mp3' || exportFormat === 'mp4') && (
                    <label className="block space-y-1">
                      <span className="text-[11px] font-semibold text-slate-300">
                        Débit (kbps)
                      </span>
                      <select
                        value={exportBitrate}
                        onChange={(e) => setExportBitrate(Number(e.target.value))}
                        className="w-full h-8 rounded bg-[#111315] border border-[#2B313A] px-2 text-xs font-mono text-slate-100 focus:outline-none focus:border-[#38BDF8]"
                      >
                        {BITRATE_OPTIONS.map((b) => (
                          <option key={b} value={b}>
                            {b} kbps{b === 320 ? ' (Qualité max)' : b === 192 ? ' (Standard)' : ''}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}

                  {exportFormat === 'wav' && (
                    <label className="block space-y-1">
                      <span className="text-[11px] font-semibold text-slate-300">
                        Profondeur WAV
                      </span>
                      <select
                        value={exportWavDepth}
                        onChange={(e) => setExportWavDepth(Number(e.target.value) as 16 | 24 | 32)}
                        className="w-full h-8 rounded bg-[#111315] border border-[#2B313A] px-2 text-xs font-mono text-slate-100 focus:outline-none focus:border-[#38BDF8]"
                      >
                        {WAV_DEPTH_OPTIONS.map((d) => (
                          <option key={d.value} value={d.value}>
                            {d.label}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}

                  <label className="block space-y-1">
                    <span className="text-[11px] font-semibold text-slate-300">
                      Fréquence (Hz)
                    </span>
                    <select
                      value={exportSampleRate}
                      onChange={(e) => setExportSampleRate(Number(e.target.value))}
                      className="w-full h-8 rounded bg-[#111315] border border-[#2B313A] px-2 text-xs font-mono text-slate-100 focus:outline-none focus:border-[#38BDF8]"
                    >
                      {SAMPLE_RATE_OPTIONS.map((sr) => (
                        <option key={sr.value} value={sr.value}>
                          {sr.label}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="block space-y-1">
                    <span className="text-[11px] font-semibold text-slate-300">Canaux</span>
                    <select
                      value={exportChannels}
                      onChange={(e) => setExportChannels(Number(e.target.value))}
                      className="w-full h-8 rounded bg-[#111315] border border-[#2B313A] px-2 text-xs text-slate-100 focus:outline-none focus:border-[#38BDF8]"
                    >
                      {CHANNEL_OPTIONS.map((ch) => (
                        <option
                          key={ch.value}
                          value={ch.value}
                          disabled={exportFormat === 'mp3' && ch.value > 2}
                        >
                          {ch.label}
                          {exportFormat === 'mp3' && ch.value > 2 ? ' (non MP3)' : ''}
                        </option>
                      ))}
                    </select>
                  </label>

                  {exportFormat === 'mp3' && exportSampleRate === 42000 && (
                    <p className="text-[11px] text-amber-300 leading-4">
                      Le format MP3 ajustera 42 000 Hz vers 44 100 Hz. Utilisez WAV ou FLAC pour
                      conserver 42 000 Hz exact.
                    </p>
                  )}

                  <div className="space-y-1.5 pt-1">
                    {session && hasDirectExportTarget(session.item) && (
                      <p
                        className="text-[10px] font-mono text-emerald-300/90 bg-emerald-950/40 border border-emerald-800/50 rounded px-2 py-1 truncate"
                        title={getDirectExportPathLabel(session.item)}
                      >
                        Source directe : {getDirectExportPathLabel(session.item)}
                      </p>
                    )}
                    <div className="space-y-1.5 pb-1">
                      <label
                        className={`flex items-center gap-2 px-2.5 py-2 rounded-md border text-[11px] font-semibold cursor-pointer select-none transition-colors ${
                          saveMode === 'overwrite'
                            ? 'bg-emerald-950/60 border-emerald-500/70 text-[#0DF29E]'
                            : 'bg-[#111315] border-[#2B313A] text-slate-300 hover:bg-[#1B1F24]'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={saveMode === 'overwrite'}
                          onChange={() => setSaveMode('overwrite')}
                          className="rounded border-[#3B424D] bg-[#111315] text-emerald-500 focus:ring-emerald-500"
                        />
                        <span>Modifier et écraser</span>
                      </label>
                      <label
                        className={`flex items-center gap-2 px-2.5 py-2 rounded-md border text-[11px] font-semibold cursor-pointer select-none transition-colors ${
                          saveMode === 'copy'
                            ? 'bg-sky-950/60 border-sky-500/70 text-[#38BDF8]'
                            : 'bg-[#111315] border-[#2B313A] text-slate-300 hover:bg-[#1B1F24]'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={saveMode === 'copy'}
                          onChange={() => setSaveMode('copy')}
                          className="rounded border-[#3B424D] bg-[#111315] text-sky-500 focus:ring-sky-500"
                        />
                        <span>Créer une copie</span>
                      </label>
                    </div>
                    <button
                      type="button"
                      disabled={!session || busyAction !== null || mp3SurroundBlocked}
                      onClick={handlePrimarySave}
                      className={`w-full h-9 rounded-md text-white font-semibold text-xs inline-flex items-center justify-center gap-1.5 disabled:opacity-40 transition-colors ${
                        saveMode === 'copy'
                          ? 'bg-sky-600 hover:bg-sky-500'
                          : 'bg-emerald-600 hover:bg-emerald-500'
                      }`}
                    >
                      {saveMode === 'copy' ? (
                        <Copy className="w-3.5 h-3.5" />
                      ) : (
                        <Save className="w-3.5 h-3.5" />
                      )}
                      {saveMode === 'copy'
                        ? 'Enregistrer une copie'
                        : 'Modifier et écraser la source'}
                    </button>
                    <button
                      type="button"
                      disabled={!session || busyAction !== null || mp3SurroundBlocked}
                      onClick={() => void handleExportDownload()}
                      className="w-full h-8 rounded-md bg-[#252A31] hover:bg-[#303741] border border-[#323842] text-slate-200 font-semibold text-xs inline-flex items-center justify-center gap-1.5 disabled:opacity-40 transition-colors"
                    >
                      <Download className="w-3.5 h-3.5 text-[#38BDF8]" />
                      Télécharger ({exportFormat.toUpperCase()})
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </aside>

        {/* RIGHT COLUMN: WAVEFORM EDITOR */}
        <div className="flex flex-col flex-1 min-w-0 min-h-0 bg-[#111315]">

          {/* Selection & Zoom Action Toolbar */}
          {session && (
            <div className="shrink-0 px-2.5 py-1.5 bg-[#1B1F24] border-b border-[#2B313A] flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <div className="flex flex-wrap items-center gap-1">
                <button
                  type="button"
                  onClick={() => handleSetSelBoundAtPlayhead('start')}
                  className="h-7 px-2 rounded bg-[#252A31] hover:bg-[#303741] text-slate-200 font-medium whitespace-nowrap"
                  title="Fixer le début de la sélection au curseur"
                >
                  Début [
                </button>
                <button
                  type="button"
                  onClick={() => handleSetSelBoundAtPlayhead('end')}
                  className="h-7 px-2 rounded bg-[#252A31] hover:bg-[#303741] text-slate-200 font-medium whitespace-nowrap"
                  title="Fixer la fin de la sélection au curseur"
                >
                  ] Fin
                </button>
                <button
                  type="button"
                  onClick={handleSelectAll}
                  className="h-7 px-2 rounded bg-[#252A31] hover:bg-[#303741] text-slate-200 font-medium whitespace-nowrap"
                >
                  Tout sél.
                </button>
                <button
                  type="button"
                  onClick={handleUndo}
                  disabled={!session || session.undoStack.length === 0}
                  title="Revenir en arrière (Ctrl+Z)"
                  aria-label="Revenir en arrière"
                  className="h-7 px-2 rounded bg-[#252A31] hover:bg-[#303741] text-slate-100 font-medium inline-flex items-center gap-1 whitespace-nowrap disabled:opacity-35 transition-colors"
                >
                  <Undo2 className="w-3.5 h-3.5 text-[#38BDF8]" />
                  <span>
                    Revenir{session && session.undoStack.length > 0 ? ` (${session.undoStack.length})` : ''}
                  </span>
                </button>
                {session && session.redoStack.length > 0 && (
                  <button
                    type="button"
                    onClick={handleRedo}
                    title="Rétablir (Ctrl+Y)"
                    aria-label="Rétablir"
                    className="h-7 w-7 rounded bg-[#252A31] hover:bg-[#303741] text-slate-200 inline-flex items-center justify-center"
                  >
                    <Redo2 className="w-3.5 h-3.5" />
                  </button>
                )}
                {normalizedSel && (
                  <>
                    <button
                      type="button"
                      onClick={handleClearSelection}
                      className="h-7 px-2 rounded bg-[#252A31] hover:bg-[#303741] text-slate-400 hover:text-white whitespace-nowrap"
                    >
                      Désél.
                    </button>
                    <button
                      type="button"
                      onClick={handleCutSelection}
                      className="h-7 px-2.5 rounded bg-rose-600/90 hover:bg-rose-500 text-white font-semibold inline-flex items-center gap-1 whitespace-nowrap"
                    >
                      <Trash2 className="w-3 h-3" />
                      Effacer l’extrait
                    </button>
                    <button
                      type="button"
                      onClick={handleTrim}
                      className="h-7 px-2.5 rounded bg-sky-600/90 hover:bg-sky-500 text-white font-semibold inline-flex items-center gap-1 whitespace-nowrap"
                    >
                      <Scissors className="w-3 h-3" />
                      Conserver
                    </button>
                    <button
                      type="button"
                      onClick={handleSilence}
                      className="h-7 px-2 rounded bg-[#252A31] hover:bg-[#303741] text-slate-200 font-medium whitespace-nowrap"
                    >
                      Silence
                    </button>
                  </>
                )}
              </div>

              <div className="flex items-center gap-1.5">
                {normalizedSel ? (
                  <span className="font-mono text-[#38BDF8] tabular-nums whitespace-nowrap">
                    {formatTimecode(normalizedSel.start)} → {formatTimecode(normalizedSel.end)} ({formatTimecode(normalizedSel.end - normalizedSel.start)})
                  </span>
                ) : (
                  <span className="text-slate-500 whitespace-nowrap">
                    Glissez pour sélectionner · Double-clic pour tout sélectionner · Molette / 2 doigts pour zoomer
                  </span>
                )}
              </div>
            </div>
          )}

          {/* Adobe Audition-style Overview Navigation Bar */}
          {session && (
            <div className="shrink-0 bg-[#0B0E11] border-b border-[#2B313A] px-1.5 py-1 flex items-center gap-1.5">
              <button
                type="button"
                onClick={handleJumpToStart}
                title="Aller au tout début (0:00)"
                aria-label="Aller au début de la chanson"
                className="h-11 w-6 shrink-0 rounded bg-[#181B1F] hover:bg-[#252A31] border border-[#2B313A] flex items-center justify-center text-slate-300 hover:text-white transition-colors"
              >
                <SkipBack className="w-3 h-3" />
              </button>
              <div className="relative flex-1 min-w-0 h-11 rounded border border-[#232830] overflow-hidden">
                <canvas
                  ref={overviewCanvasRef}
                  onPointerDown={handleOverviewPointerDown}
                  onPointerMove={handleOverviewPointerMove}
                  onPointerUp={handleOverviewPointerUp}
                  onPointerCancel={handleOverviewPointerUp}
                  onDoubleClick={handleZoomFit}
                  title="Glissez la fenêtre pour naviguer · Poignées pour zoomer · Double-clic pour tout afficher"
                  aria-label="Barre de navigation globale de la piste audio"
                  className="w-full h-full block cursor-grab active:cursor-grabbing touch-none select-none"
                />
                <div
                  ref={overviewPlayheadRef}
                  aria-hidden="true"
                  style={{ opacity: 0, willChange: 'transform' }}
                  className="pointer-events-none absolute top-0 left-0 bottom-[6px] w-[2px] -ml-[1px] bg-[#EF4444]"
                />
              </div>
              <button
                type="button"
                onClick={handleJumpToEnd}
                title="Aller à la toute fin de la chanson"
                aria-label="Aller à la fin de la chanson"
                className="h-11 w-6 shrink-0 rounded bg-[#181B1F] hover:bg-[#252A31] border border-[#2B313A] flex items-center justify-center text-slate-300 hover:text-white transition-colors"
              >
                <SkipForward className="w-3 h-3" />
              </button>
            </div>
          )}

          {/* Main Dual-Channel Waveform Viewport */}
          <div
            ref={waveformContainerRef}
            style={{ contain: 'layout paint' }}
            className="relative flex-1 min-h-[300px] sm:min-h-[380px] lg:min-h-0 bg-[#050807] overflow-hidden overscroll-none"
          >
            {session ? (
              <>
                <canvas
                  ref={mainCanvasRef}
                  onPointerDown={handleMainPointerDown}
                  onPointerMove={handleMainPointerMove}
                  onPointerUp={handleMainPointerUp}
                  onPointerCancel={handleMainPointerUp}
                  onDoubleClick={handleMainDoubleClick}
                  onContextMenu={handleMainContextMenu}
                  aria-label="Éditeur de forme d’onde stéréo interactif"
                  className="w-full h-full block cursor-crosshair touch-none select-none"
                />
                <div
                  ref={mainPlayheadRef}
                  aria-hidden="true"
                  style={{ opacity: 0, willChange: 'transform' }}
                  className="pointer-events-none absolute top-0 bottom-0 left-0 w-[2px] -ml-[1px] bg-[#38BDF8] z-10"
                >
                  <div className="absolute top-0 left-1/2 -translate-x-1/2 w-0 h-0 border-l-[6px] border-r-[6px] border-t-[9px] border-l-transparent border-r-transparent border-t-[#38BDF8]" />
                </div>
                {busyAction && (
                  <div className="absolute inset-0 z-30 bg-black/70 backdrop-blur-[2px] flex items-center justify-center p-4">
                    <div className="w-full max-w-xs rounded-xl border border-[#2E343C] bg-[#181B1F] px-5 py-4 shadow-2xl space-y-3 text-center">
                      <div className="flex items-center justify-center gap-2 text-slate-100 text-sm font-semibold">
                        <Loader2 className="w-4 h-4 text-[#0DF29E] animate-spin shrink-0" />
                        <span>{busyAction}</span>
                      </div>
                      {busyProgress !== null && (
                        <div className="space-y-1.5">
                          <div className="h-1.5 w-full rounded-full bg-[#252A31] overflow-hidden">
                            <div
                              className="h-full bg-[#0DF29E] transition-all duration-150"
                              style={{ width: `${Math.max(4, busyProgress)}%` }}
                            />
                          </div>
                          <p className="text-[11px] font-mono text-slate-300 tabular-nums">
                            {busyProgress}%
                          </p>
                        </div>
                      )}
                      <p className="text-[11px] text-slate-400">
                        Veuillez patienter pendant l’enregistrement du fichier audio…
                      </p>
                    </div>
                  </div>
                )}
              </>
            ) : (
              <div className="h-full min-h-[300px] lg:min-h-0 flex flex-col items-center justify-center p-6 text-center space-y-4">
                <div className="flex h-14 w-14 items-center justify-center rounded-xl bg-[#0DF29E]/12 text-[#0DF29E] border border-[#0DF29E]/25">
                  <AudioWaveform className="w-7 h-7" />
                </div>
                <div className="space-y-1">
                  <h2 className="font-display text-lg font-bold text-slate-100">
                    Studio audio prêt
                  </h2>
                  <p className="text-sm text-slate-400 max-w-md">
                    Sélectionnez une piste depuis votre mobile, votre bibliothèque ou le serveur à
                    gauche, ou importez un fichier MP3, MP4, WAV ou FLAC.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void handleOpenAudioFileTrigger()}
                  className="h-9 px-4 rounded-md bg-[#0DF29E] hover:bg-[#09D88C] text-[#06130E] text-xs font-bold inline-flex items-center gap-2 transition-colors"
                >
                  <FolderOpen className="w-4 h-4" />
                  Ouvrir un fichier audio
                </button>
              </div>
            )}
          </div>

          {/* Bottom Transport & Zoom Bar */}
          <div className="shrink-0 px-3 py-2 bg-[#1B1F24] border-t border-[#2B313A] flex flex-wrap items-center justify-between gap-3">
            {/* Big Cyan Timecode (updated directly via ref during playback for 0 re-renders) */}
            <div
              ref={timecodeElRef}
              className="font-mono text-lg font-semibold text-[#38BDF8] tabular-nums min-w-[104px]"
            >
              {formatTimecode(playheadSec)}
            </div>

            {/* Transport controls */}
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={handleStop}
                disabled={!session}
                aria-label="Arrêter"
                className="h-8 w-8 rounded hover:bg-[#2B313A] flex items-center justify-center text-slate-200 disabled:opacity-35"
              >
                <Square className="w-3.5 h-3.5 fill-current" />
              </button>
              <button
                type="button"
                onClick={handleTogglePlay}
                disabled={!session}
                aria-label={isPlaying ? 'Pause' : 'Lecture'}
                className={`h-8 w-9 rounded flex items-center justify-center transition-colors disabled:opacity-35 ${
                  isPlaying
                    ? 'bg-[#38BDF8] text-[#08121B]'
                    : 'bg-[#252A31] hover:bg-[#303741] text-white'
                }`}
              >
                {isPlaying ? (
                  <Pause className="w-4 h-4" />
                ) : (
                  <Play className="w-4 h-4 fill-current" />
                )}
              </button>
              <button
                type="button"
                disabled={!session}
                onClick={() => {
                  setPlayhead(0);
                  if (isPlaying) void startPlaybackFrom(0);
                }}
                aria-label="Retour au début"
                className="h-8 w-8 rounded hover:bg-[#2B313A] flex items-center justify-center text-slate-300 disabled:opacity-35"
              >
                <SkipBack className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                disabled={!session}
                onClick={() => {
                  const next = Math.max(0, playheadRef.current - 5);
                  setPlayhead(next);
                  if (isPlaying) void startPlaybackFrom(next);
                }}
                aria-label="Reculer de 5 secondes"
                className="h-8 w-8 rounded hover:bg-[#2B313A] flex items-center justify-center text-slate-300 disabled:opacity-35"
              >
                <Rewind className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                disabled={!session}
                onClick={() => {
                  if (!session) return;
                  const next = Math.min(session.buffer.duration, playheadRef.current + 5);
                  setPlayhead(next);
                  if (isPlaying) void startPlaybackFrom(next);
                }}
                aria-label="Avancer de 5 secondes"
                className="h-8 w-8 rounded hover:bg-[#2B313A] flex items-center justify-center text-slate-300 disabled:opacity-35"
              >
                <FastForward className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                disabled={!session}
                onClick={() => {
                  if (!session) return;
                  setPlayhead(session.buffer.duration);
                }}
                aria-label="Aller à la fin"
                className="h-8 w-8 rounded hover:bg-[#2B313A] flex items-center justify-center text-slate-300 disabled:opacity-35"
              >
                <SkipForward className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setLoopEnabled((v) => !v)}
                aria-label="Activer la boucle"
                title="Lecture en boucle"
                className={`h-8 w-8 rounded flex items-center justify-center transition-colors ${
                  loopEnabled
                    ? 'bg-[#0DF29E]/20 text-[#0DF29E]'
                    : 'hover:bg-[#2B313A] text-slate-400'
                }`}
              >
                <Repeat className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Overwrite Source Confirmation Modal */}
      {confirmOverwriteOpen &&
        session &&
        (() => {
          const targetItem = session.item;
          const targetEntry = targetItem.entry;
          const targetPath =
            targetItem.origin === 'library' && targetEntry
              ? targetEntry.devicePath ||
                targetEntry.relativePath ||
                targetEntry.deviceUri ||
                ''
              : targetItem.origin === 'direct-handle'
              ? `Source directe / ${targetItem.name}`
              : targetItem.origin === 'remote-server' && targetItem.remoteRef
              ? `${targetItem.remoteRef.connection.protocol}://${targetItem.remoteRef.connection.host}${
                  targetItem.remoteRef.subPath ? `/${targetItem.remoteRef.subPath}` : ''
                }/${targetItem.name}`
              : targetItem.origin === 'server'
              ? `Serveur Studio / ${targetItem.name}`
              : '';
          const isInternalCopyOnly =
            targetItem.origin === 'library' && !targetPath;
          const directExtMismatch =
            targetItem.origin === 'direct-handle' &&
            Boolean(getFileExtensionLower(targetItem.name)) &&
            getFileExtensionLower(targetItem.name) !== exportFormat;
          return (
            <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
              <div className="w-full max-w-md rounded-xl border border-[#2E343C] bg-[#181B1F] p-5 text-slate-100 shadow-2xl space-y-4">
                <h3 className="font-display text-base font-bold">
                  Remplacer le fichier source sans copie ?
                </h3>
                <p className="text-xs leading-5 text-slate-300">
                  Le fichier{' '}
                  <strong className="font-mono text-white">{session.item.name}</strong> sera
                  remplacé directement par la version{' '}
                  <strong className="text-[#0DF29E] uppercase">{exportFormat}</strong> (
                  {exportFormat === 'mp3' || exportFormat === 'mp4'
                    ? `${exportBitrate} kbps · `
                    : exportFormat === 'wav'
                    ? `${exportWavDepth}-bit · `
                    : ''}
                  {exportSampleRate} Hz · {formatChannelLabel(exportChannels)}).
                </p>
                {targetPath && (
                  <div className="rounded-md border border-[#2E343C] bg-[#111315] px-3 py-2 text-[11px] leading-4 text-slate-300">
                    <span className="block text-[10px] uppercase tracking-wider text-slate-500 mb-0.5">
                      Cible qui sera écrasée directement
                    </span>
                    <span className="font-mono text-emerald-300 break-all">{targetPath}</span>
                  </div>
                )}
                {directExtMismatch && (
                  <div className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-[11px] leading-4 text-amber-200 space-y-2">
                    <p>
                      Le format d’export (<strong>.{exportFormat.toUpperCase()}</strong>) diffère
                      du fichier source (
                      <strong>.{getFileExtensionLower(targetItem.name).toUpperCase()}</strong>).
                      Pour écraser directement le fichier d’origine sans changer de fichier,
                      utilisez le même format ou choisissez un emplacement lors de la confirmation.
                    </p>
                  </div>
                )}
                {(isInternalCopyOnly || session.item.origin === 'local-upload') && (
                  <div className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2.5 text-[11px] leading-4 text-amber-200 space-y-2">
                    <p>
                      {isInternalCopyOnly
                        ? 'Cette piste est une ancienne copie interne dans Pivot (sans chemin sur votre disque). Liez le fichier source sur votre appareil pour écraser l’original directement (vos modifications actuelles sont conservées).'
                        : 'Ce fichier n’est pas encore lié à son chemin source. Liez le fichier d’origine sur votre disque pour l’écraser directement sans créer de copie (vos modifications actuelles sont conservées).'}
                    </p>
                    <button
                      type="button"
                      onClick={() => void handleLinkCurrentSessionToSource()}
                      className="h-8 px-3 rounded-md bg-amber-500 hover:bg-amber-400 text-[#111315] text-[11px] font-bold inline-flex items-center gap-1.5 transition-colors"
                    >
                      <FolderOpen className="w-3.5 h-3.5" />
                      Lier le fichier source…
                    </button>
                  </div>
                )}
                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setConfirmOverwriteOpen(false)}
                    className="h-9 px-3 rounded-md bg-[#252A31] hover:bg-[#303741] text-xs font-medium text-slate-200"
                  >
                    Annuler
                  </button>
                  <button
                    type="button"
                    disabled={busyAction !== null || mp3SurroundBlocked}
                    onClick={() => void handleReplaceSourceInPlace()}
                    className="h-9 px-4 rounded-md bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-xs font-semibold text-white inline-flex items-center gap-1.5"
                  >
                    {session.item.origin === 'local-upload'
                      ? 'Télécharger la version modifiée'
                      : 'Confirmer le remplacement'}
                  </button>
                </div>
              </div>
            </div>
          );
        })()}

      {/* Delete File Confirmation Modal */}
      {confirmDeleteItem && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <div className="w-full max-w-sm rounded-xl border border-[#2E343C] bg-[#181B1F] p-5 text-slate-100 shadow-2xl space-y-4">
            <h3 className="font-display text-base font-bold">
              {confirmDeleteItem.origin === 'direct-handle' ||
              confirmDeleteItem.origin === 'local-upload'
                ? 'Retirer ce fichier de la liste ?'
                : 'Supprimer ce fichier audio ?'}
            </h3>
            <p className="text-xs leading-5 text-slate-300">
              {confirmDeleteItem.origin === 'direct-handle' ||
              confirmDeleteItem.origin === 'local-upload' ? (
                <>
                  <strong className="font-mono text-white">{confirmDeleteItem.name}</strong> sera
                  retiré de la liste du studio. Le fichier source sur votre appareil ne sera pas
                  supprimé.
                </>
              ) : confirmDeleteItem.entry && !hasRealEntryBacking(confirmDeleteItem.entry) ? (
                <>
                  <strong className="font-mono text-white">{confirmDeleteItem.name}</strong> est
                  une <strong>copie interne</strong> stockée dans Pivot (sans lien avec un fichier
                  de votre ordinateur). Elle sera supprimée uniquement de Pivot.
                </>
              ) : (
                <>
                  <strong className="font-mono text-white">{confirmDeleteItem.name}</strong> sera
                  supprimé définitivement de{' '}
                  {confirmDeleteItem.origin === 'server'
                    ? 'l’espace serveur'
                    : confirmDeleteItem.origin === 'remote-server'
                    ? `le serveur ${confirmDeleteItem.remoteRef?.connection.name || 'distant'}`
                    : 'votre bibliothèque'}.
                </>
              )}
            </p>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDeleteItem(null)}
                className="h-9 px-3 rounded-md bg-[#252A31] hover:bg-[#303741] text-xs font-medium text-slate-200"
              >
                Annuler
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmDeleteFile()}
                className="h-9 px-4 rounded-md bg-rose-600 hover:bg-rose-500 text-xs font-semibold text-white"
              >
                {confirmDeleteItem.origin === 'direct-handle' ||
                confirmDeleteItem.origin === 'local-upload'
                  ? 'Retirer'
                  : 'Supprimer'}
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Waveform Right-Click Context Menu */}
      {contextMenu && session && (
        <div
          ref={contextMenuRef}
          role="menu"
          aria-label="Actions de la forme d’onde"
          style={{ left: contextMenu.x, top: contextMenu.y }}
          className="fixed z-50 w-60 rounded-lg border border-[#2E343C] bg-[#181B1F]/98 py-1.5 text-xs text-slate-200 shadow-2xl backdrop-blur-md"
        >
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              const t = contextMenu.clickSec;
              setContextMenu(null);
              if (isPlaying) {
                stopPlaybackNode(true);
              } else {
                setPlayheadSec(t);
                void startPlaybackFrom(t);
              }
            }}
            className="w-full px-3 py-1.5 flex items-center justify-between hover:bg-[#252A31] text-left"
          >
            <span className="inline-flex items-center gap-2">
              {isPlaying ? <Pause className="w-3.5 h-3.5 text-[#38BDF8]" /> : <Play className="w-3.5 h-3.5 text-[#0DF29E]" />}
              {isPlaying ? 'Pause' : `Lire depuis ${formatTimecode(contextMenu.clickSec)}`}
            </span>
            <span className="text-[10px] text-slate-500 font-mono">Espace</span>
          </button>

          <div className="my-1 border-t border-[#262C34]" />

          <button
            type="button"
            role="menuitem"
            disabled={!normalizedSel}
            onClick={() => {
              setContextMenu(null);
              handleCopySelection();
            }}
            className="w-full px-3 py-1.5 flex items-center justify-between hover:bg-[#252A31] disabled:opacity-40 disabled:hover:bg-transparent text-left"
          >
            <span className="inline-flex items-center gap-2">
              <Copy className="w-3.5 h-3.5 text-slate-400" />
              Copier l’extrait
            </span>
            <span className="text-[10px] text-slate-500 font-mono">Ctrl+C</span>
          </button>

          <button
            type="button"
            role="menuitem"
            disabled={!normalizedSel}
            onClick={() => {
              setContextMenu(null);
              handleCutToClipboard();
            }}
            className="w-full px-3 py-1.5 flex items-center justify-between hover:bg-[#252A31] disabled:opacity-40 disabled:hover:bg-transparent text-left"
          >
            <span className="inline-flex items-center gap-2">
              <Scissors className="w-3.5 h-3.5 text-slate-400" />
              Couper l’extrait
            </span>
            <span className="text-[10px] text-slate-500 font-mono">Ctrl+X</span>
          </button>

          <button
            type="button"
            role="menuitem"
            disabled={!audioClipboard}
            onClick={() => {
              setContextMenu(null);
              handlePasteAtPlayhead();
            }}
            className="w-full px-3 py-1.5 flex items-center justify-between hover:bg-[#252A31] disabled:opacity-40 disabled:hover:bg-transparent text-left"
          >
            <span className="inline-flex items-center gap-2">
              <ClipboardPaste className="w-3.5 h-3.5 text-[#0DF29E]" />
              {audioClipboard
                ? `Coller (${formatTimecode(audioClipboard.duration)})`
                : 'Coller au curseur'}
            </span>
            <span className="text-[10px] text-slate-500 font-mono">Ctrl+V</span>
          </button>

          <button
            type="button"
            role="menuitem"
            disabled={!normalizedSel}
            onClick={() => {
              setContextMenu(null);
              handleCutSelection();
            }}
            className="w-full px-3 py-1.5 flex items-center justify-between hover:bg-rose-500/15 hover:text-rose-300 disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-slate-200 text-left"
          >
            <span className="inline-flex items-center gap-2">
              <Trash2 className="w-3.5 h-3.5 text-rose-400" />
              Supprimer l’extrait
            </span>
            <span className="text-[10px] text-slate-500 font-mono">Suppr</span>
          </button>

          <div className="my-1 border-t border-[#262C34]" />

          <button
            type="button"
            role="menuitem"
            disabled={!normalizedSel}
            onClick={() => {
              setContextMenu(null);
              handleTrim();
            }}
            className="w-full px-3 py-1.5 flex items-center justify-between hover:bg-[#252A31] disabled:opacity-40 disabled:hover:bg-transparent text-left"
          >
            <span className="inline-flex items-center gap-2">
              <Crop className="w-3.5 h-3.5 text-slate-400" />
              Conserver la sélection
            </span>
          </button>

          <button
            type="button"
            role="menuitem"
            disabled={!normalizedSel}
            onClick={() => {
              setContextMenu(null);
              handleSilence();
            }}
            className="w-full px-3 py-1.5 flex items-center justify-between hover:bg-[#252A31] disabled:opacity-40 disabled:hover:bg-transparent text-left"
          >
            <span className="inline-flex items-center gap-2">
              <VolumeX className="w-3.5 h-3.5 text-slate-400" />
              Silence
            </span>
          </button>

          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setContextMenu(null);
              handleNormalize();
            }}
            className="w-full px-3 py-1.5 flex items-center justify-between hover:bg-[#252A31] text-left"
          >
            <span className="inline-flex items-center gap-2">
              <Sliders className="w-3.5 h-3.5 text-[#38BDF8]" />
              Normaliser
            </span>
          </button>

          <div className="my-1 border-t border-[#262C34]" />

          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setContextMenu(null);
              handleSelectAll();
            }}
            className="w-full px-3 py-1.5 flex items-center justify-between hover:bg-[#252A31] text-left"
          >
            <span>Tout sélectionner</span>
            <span className="text-[10px] text-slate-500 font-mono">Ctrl+A</span>
          </button>

          <button
            type="button"
            role="menuitem"
            disabled={!normalizedSel}
            onClick={() => {
              setContextMenu(null);
              handleClearSelection();
            }}
            className="w-full px-3 py-1.5 flex items-center justify-between hover:bg-[#252A31] disabled:opacity-40 disabled:hover:bg-transparent text-left"
          >
            <span>Désélectionner</span>
            <span className="text-[10px] text-slate-500 font-mono">Échap</span>
          </button>

          <div className="my-1 border-t border-[#262C34]" />

          <button
            type="button"
            role="menuitem"
            disabled={session.undoStack.length === 0}
            onClick={() => {
              setContextMenu(null);
              handleUndo();
            }}
            className="w-full px-3 py-1.5 flex items-center justify-between hover:bg-[#252A31] disabled:opacity-40 disabled:hover:bg-transparent text-left"
          >
            <span className="inline-flex items-center gap-2">
              <Undo2 className="w-3.5 h-3.5 text-slate-400" />
              Revenir en arrière
            </span>
            <span className="text-[10px] text-slate-500 font-mono">Ctrl+Z</span>
          </button>

          <button
            type="button"
            role="menuitem"
            disabled={session.redoStack.length === 0}
            onClick={() => {
              setContextMenu(null);
              handleRedo();
            }}
            className="w-full px-3 py-1.5 flex items-center justify-between hover:bg-[#252A31] disabled:opacity-40 disabled:hover:bg-transparent text-left"
          >
            <span className="inline-flex items-center gap-2">
              <Redo2 className="w-3.5 h-3.5 text-slate-400" />
              Rétablir
            </span>
            <span className="text-[10px] text-slate-500 font-mono">Ctrl+Y</span>
          </button>

          <div className="my-1 border-t border-[#262C34]" />

          <div className="grid grid-cols-3 gap-1 px-2 pt-0.5">
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setContextMenu(null);
                handleZoomAt(0.6, contextMenu.clickSec);
              }}
              className="h-7 rounded bg-[#22272E] hover:bg-[#2E353E] inline-flex items-center justify-center gap-1 text-[11px]"
              title="Zoom avant"
            >
              <ZoomIn className="w-3 h-3" />+
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setContextMenu(null);
                handleZoomAt(1.6, contextMenu.clickSec);
              }}
              className="h-7 rounded bg-[#22272E] hover:bg-[#2E353E] inline-flex items-center justify-center gap-1 text-[11px]"
              title="Zoom arrière"
            >
              <ZoomOut className="w-3 h-3" />-
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setContextMenu(null);
                if (normalizedSel) {
                  handleZoomSelection();
                } else {
                  handleZoomFit();
                }
              }}
              className="h-7 rounded bg-[#22272E] hover:bg-[#2E353E] inline-flex items-center justify-center gap-1 text-[11px]"
              title={normalizedSel ? 'Zoom sur la sélection' : 'Afficher tout'}
            >
              <Maximize2 className="w-3 h-3" />
              {normalizedSel ? 'Sél.' : 'Tout'}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
