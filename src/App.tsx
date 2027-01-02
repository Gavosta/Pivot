import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRightLeft,
  ArrowUpDown,
  AudioWaveform,
  Calculator,
  CheckSquare,
  ChevronRight,
  ClipboardPaste,
  Cloud,
  Copy,
  Download,
  DownloadCloud,
  ExternalLink,
  FilePlus2,
  FileText,
  FileVideo,
  Folder,
  FolderInput,
  FolderOpen,
  FolderPlus,
  Grid2x2,
  HardDrive,
  Home,
  Image as ImageIcon,
  KeyRound,
  List,
  LogOut,
  Music,
  Package,
  Pencil,
  PenTool,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Scissors,
  Server,
  Smartphone,
  Square,
  Trash2,
  Upload,
  Wifi,
  X,
} from 'lucide-react';
import type {
  CloudAccount,
  CloudProviderId,
  DesktopDriveInfo,
  DesktopFsItem,
  DesktopUserFolder,
  DeviceStorageStats,
  ExplorerTab,
  FileEntry,
  GoogleDriveDocItem,
  InstalledAppEntry,
  NetworkConnection,
  SavedSignature,
  SortDirection,
  SortField,
  SyncRootRecord,
} from './types/files';
import {
  ROOT_IDS,
  copyEntriesToDestination,
  createFolder,
  deleteNetworkConnection,
  deleteSignatureProfile,
  detectKindFromFilename,
  downloadOrShareFile,
  formatBytes,
  formatBytesPrecise,
  formatSizeCompactMbGb,
  formatSizeMbAndGb,
  formatDateRelative,
  getFileBlob,
  getNativeMediaUrl,
  isCrucialDeviceOrSystemFile,
  isHiddenIniFilename,
  joinDesktopFsPath,
  type MoveDestination,
  listAllFiles,
  listExistingBlobIds,
  listNetworkConnections,
  listSavedSignatures,
  mapDeviceDirPathToPivotRoot,
  moveEntriesToDestination,
  permanentlyDeleteMultipleFiles,
  purgeInternalBlobCopies,
  removeEntriesByIds,
  removeSyncedEntriesByDevicePaths,
  renameFileEntry,
  restoreFileEntry,
  saveBytesToDestination,
  saveFileBytesToEntry,
  saveNetworkConnection,
  saveNewFile,
  saveSignatureProfile,
  updateFileBlob,
} from './services/fileStore';
import {
  checkAndroidFilesExist,
  copyDesktopPaths,
  copyToDesktopDragStaging,
  calculateDesktopFolderSizes,
  createDesktopDragStagingFolder,
  createDesktopFolder,
  createMobileFolder,
  deleteDesktopPath,
  deleteMobilePath,
  getDesktopDragStagingRoot,
  getDesktopFileStreamUrl,
  getLinkedWebFolders,
  getMobileStorageRoots,
  getNativeStorageStatus,
  getRealStorageStats,
  isNativeAndroidDevice,
  launchAndroidApp,
  launchDesktopApp,
  linkAndSyncWebDeviceFolder,
  linkAndroidSafFolder,
  listDesktopDirectory,
  listDesktopDrives,
  listDesktopSharedFolders,
  listDesktopUserFolders,
  listInstalledDesktopApps,
  listMobileDirectoryContents,
  type MobileFolderListing,
  moveDesktopPaths,
  readDesktopFileBytes,
  readMobileFileBytes,
  renameDesktopPath,
  renameMobilePath,
  statDesktopPaths,
  subscribeToDeviceChanges,
  syncAndroidDevice,
  syncLinkedWebFolders,
  transferMobilePath,
  uninstallAndroidApp,
  unlinkWebFolder,
  writeDesktopDragStagingFile,
  writeDesktopFileBytes,
  writeMobileFileBytes,
} from './services/deviceSyncService';
import {
  dropExternalToDesktopDir,
  dropExternalToPivotFolder,
  extractExternalDropPayload,
  isExternalFileDrag,
  isNativeOutboundDragActive,
  PIVOT_INTERNAL_DRAG_MIME,
  setNativeOutboundDragActive,
} from './services/externalDropService';
import {
  type DeviceStorageRoot,
  PivotDeviceSync,
  type SafTreeRoot,
  type ScannedDeviceFile,
} from './services/pivotDevicePlugin';
import { createBlankDocumentPdf } from './services/pdfTemplates';
import { htmlToDocxBytes, parseWordDocumentToHtml } from './services/docEngine';
import {
  type GoogleSessionUser,
  createGoogleDoc,
  downloadDriveWordFile,
  getGoogleAccessToken,
  googleLogout,
  initGoogleAuth,
  listGoogleDriveDocuments,
  loadGoogleDocContent,
  saveGoogleDocContent,
  setGoogleSession,
  uploadDocxToGoogleDrive,
} from './services/googleWorkspace';
import {
  createCloudFolder,
  deleteCloudAccount,
  getCloudProviderMeta,
  deleteCloudRemoteItem,
  listCloudAccounts,
  listCloudFolder,
  saveCloudAccount,
  uploadCloudFile,
} from './services/cloudStorageService';
import { CxHeroHeader } from './components/CxHeroHeader';
import { AudioEditorTab } from './components/AudioEditorTab';
import { CleanerModal } from './components/CleanerModal';
import { WindowsDeepUninstallModal } from './components/WindowsDeepUninstallModal';
import { PdfEditorModal } from './components/PdfEditorModal';
import { DocEditorModal, type DocEditorTarget } from './components/DocEditorModal';
import { FilePreviewModal } from './components/FilePreviewModal';
import { FileThumbnail } from './components/FileThumbnail';
import { NetworkModal } from './components/NetworkModal';
import { TailscaleTab } from './components/TailscaleTab';
import { AuditionTab } from './components/AuditionTab';
import {
  type RemoteEditPayload,
  type RemotePreviewPayload,
  WifiLanBrowserModal,
} from './components/WifiLanBrowserModal';
import { CloudConnectModal } from './components/CloudConnectModal';
import {
  CloudBrowserModal,
  type CloudPreviewPayload,
} from './components/CloudBrowserModal';
import { MoveFilesModal } from './components/MoveFilesModal';
import { TransferProgressOverlay } from './components/TransferProgressOverlay';
import {
  TransferConflictModal,
  type TransferConflictItem,
  type TransferConflictRequest,
  type TransferConflictResolution,
} from './components/TransferConflictModal';
import { HoldPreviewOverlay } from './components/HoldPreviewOverlay';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AppUpdateModal } from './components/AppUpdateModal';
import {
  type UpdateCheckResult,
  checkForAppUpdate,
} from './services/appUpdateService';
import { invalidateThumbnailCache } from './services/thumbnailService';
import {
  type DiscoveredLanHost,
  type LanRemoteItem,
  type LanScanProgress,
  browseWifiLanShare,
  createRemoteFolder,
  deleteRemoteItem,
  ensureLanFolderPath,
  getWifiStatus,
  isElectronDesktop,
  probeDesktopBridgeAvailability,
  probeLanEndpoint,
  scanLocalWifiNetwork,
  startWifiShareServer,
  transferDeviceEntryToServer,
  uploadWifiLanFile,
} from './services/lanWifiService';
import {
  hasActiveTransfers,
  startBackgroundTransfer,
} from './services/transferManager';
import {
  restorePersistentStateIfNeeded,
  schedulePersistentBackup,
} from './services/persistenceBackupService';

type BrowseView =
  | { kind: 'home' }
  | { kind: 'folder'; folderId: string; title: string }
  | { kind: 'desktop_drive'; rootPath: string; title: string }
  | { kind: 'mobile_folder'; title: string }
  | {
      kind: 'category';
      category:
        | 'images'
        | 'audio'
        | 'videos'
        | 'documents'
        | 'downloads'
        | 'recent'
        | 'apps'
        | 'trash'
        | 'google_docs';
      title: string;
    };

interface AppNavigationSnapshot {
  activeTab: ExplorerTab;
  browseView: BrowseView;
  desktopDrive?: DesktopDriveInfo;
  desktopPath?: string;
  mobileFolder?: {
    dirPath?: string;
    safTreeUri?: string;
    documentId?: string;
    rootLabel: string;
  };
}

function getNavigationKey(snapshot: AppNavigationSnapshot): string {
  return JSON.stringify([
    snapshot.activeTab,
    snapshot.browseView,
    snapshot.desktopDrive?.rootPath,
    snapshot.desktopPath,
    snapshot.mobileFolder?.dirPath,
    snapshot.mobileFolder?.safTreeUri,
    snapshot.mobileFolder?.documentId,
  ]);
}

interface PromptDialogState {
  title: string;
  placeholder: string;
  initialValue: string;
  confirmLabel: string;
  onConfirm: (val: string) => Promise<void>;
}

export default function App() {
  const [activeTab, setActiveTab] = useState<ExplorerTab>('local');
  const [browseView, setBrowseView] = useState<BrowseView>({ kind: 'home' });
  const navigationStacksRef = useRef<{
    back: AppNavigationSnapshot[];
    forward: AppNavigationSnapshot[];
    current: AppNavigationSnapshot | null;
    replaying: boolean;
  }>({ back: [], forward: [], current: null, replaying: false });
  const [editingAudioEntry, setEditingAudioEntry] = useState<FileEntry | null>(null);
  const [editingAudioEntries, setEditingAudioEntries] = useState<FileEntry[]>([]);
  const [auditionEntry, setAuditionEntry] = useState<FileEntry | null>(null);
  const handleClearEditingAudioEntry = useCallback(() => setEditingAudioEntry(null), []);
  const handleClearEditingAudioEntries = useCallback(() => setEditingAudioEntries([]), []);
  const handleClearAuditionEntry = useCallback(() => setAuditionEntry(null), []);
  const [importedDesktopAudio, setImportedDesktopAudio] = useState<FileEntry[]>(() => {
    try {
      const raw = localStorage.getItem('pivot_imported_desktop_audio_v1');
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed)
        ? parsed.filter(
            (item): item is FileEntry =>
              Boolean(item && typeof item.id === 'string' && typeof item.name === 'string')
          )
        : [];
    } catch {
      return [];
    }
  });
  const importedDesktopAudioRef = useRef<FileEntry[]>(importedDesktopAudio);
  useEffect(() => {
    importedDesktopAudioRef.current = importedDesktopAudio;
    try {
      localStorage.setItem(
        'pivot_imported_desktop_audio_v1',
        JSON.stringify(importedDesktopAudio)
      );
    } catch {
      // Ignore storage quota errors
    }
  }, [importedDesktopAudio]);
  useEffect(() => {
    const handleDeletedDevicePaths = (event: Event) => {
      const detail = (
        event as CustomEvent<{
          paths?: string[];
          uris?: string[];
          isDirectory?: boolean;
        }>
      ).detail;
      const normPaths = (detail?.paths || [])
        .map((p) => String(p || '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase())
        .filter(Boolean);
      const uriSet = new Set((detail?.uris || []).filter(Boolean));
      const isDir = Boolean(detail?.isDirectory);
      if (normPaths.length === 0 && uriSet.size === 0) return;
      const pathSet = new Set(normPaths);
      setImportedDesktopAudio((previous) => {
        if (previous.length === 0) return previous;
        const next = previous.filter((entry) => {
          if (entry.deviceUri && uriSet.has(entry.deviceUri)) return false;
          if (entry.devicePath) {
            const norm = entry.devicePath
              .replace(/\\/g, '/')
              .replace(/\/+$/, '')
              .toLowerCase();
            if (pathSet.has(norm)) return false;
            if (isDir && normPaths.some((dir) => norm.startsWith(`${dir}/`))) {
              return false;
            }
          }
          return true;
        });
        return next.length === previous.length ? previous : next;
      });
      setFiles((previous) => {
        if (previous.length === 0) return previous;
        const next = previous.filter((entry) => {
          if (entry.isSystem) return true;
          if (entry.deviceUri && uriSet.has(entry.deviceUri)) return false;
          if (entry.devicePath) {
            const norm = entry.devicePath
              .replace(/\\/g, '/')
              .replace(/\/+$/, '')
              .toLowerCase();
            if (pathSet.has(norm)) return false;
            if (isDir && normPaths.some((dir) => norm.startsWith(`${dir}/`))) {
              return false;
            }
          }
          return true;
        });
        return next.length === previous.length ? previous : next;
      });
    };
    window.addEventListener('pivot:device-paths-deleted', handleDeletedDevicePaths);
    return () => {
      window.removeEventListener('pivot:device-paths-deleted', handleDeletedDevicePaths);
    };
  }, []);
  const [files, setFiles] = useState<FileEntry[]>([]);
  const [unavailableRecentIds, setUnavailableRecentIds] = useState<Set<string>>(() => new Set());
  const RECENT_MAX_AGE_MS = 60 * 24 * 60 * 60 * 1000;
  const RECENT_ACTIVITY_STORAGE_KEY = 'pivot_recent_activity_v1';
  const [recentActivityMap, setRecentActivityMap] = useState<Record<string, number>>(() => {
    try {
      const raw = localStorage.getItem(RECENT_ACTIVITY_STORAGE_KEY);
      if (!raw) return {};
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      const cutoff = Date.now() - RECENT_MAX_AGE_MS;
      const cleaned: Record<string, number> = {};
      for (const [k, v] of Object.entries(parsed)) {
        if (typeof v === 'number' && Number.isFinite(v) && v >= cutoff) {
          cleaned[k] = v;
        }
      }
      return cleaned;
    } catch {
      return {};
    }
  });
  const [localBlobIds, setLocalBlobIds] = useState<Set<string> | null>(null);
  const lastVerifiedRecentKeyRef = useRef<string>('');
  const [signatures, setSignatures] = useState<SavedSignature[]>([]);
  const [networks, setNetworks] = useState<NetworkConnection[]>([]);
  const [loading, setLoading] = useState(true);

  const recordRecentActivity = useCallback(
    (
      target: Pick<FileEntry, 'id' | 'devicePath' | 'deviceUri'>,
      timestamp = Date.now()
    ) => {
      if (!target) return;
      setRecentActivityMap((prev) => {
        const cutoff = Date.now() - RECENT_MAX_AGE_MS;
        const next: Record<string, number> = {};
        for (const [k, v] of Object.entries(prev)) {
          if (v >= cutoff) next[k] = v;
        }
        if (target.id) next[target.id] = timestamp;
        if (target.devicePath) next[`path::${target.devicePath}`] = timestamp;
        if (target.deviceUri) next[`uri::${target.deviceUri}`] = timestamp;
        try {
          localStorage.setItem(RECENT_ACTIVITY_STORAGE_KEY, JSON.stringify(next));
        } catch {
          // Ignore storage quota errors
        }
        return next;
      });
    },
    [RECENT_MAX_AGE_MS]
  );

  const getRecentTimestamp = useCallback(
    (f: Pick<FileEntry, 'id' | 'modifiedAt' | 'devicePath' | 'deviceUri'>): number => {
      let latest = Number.isFinite(f.modifiedAt) ? f.modifiedAt : 0;
      const byId = recentActivityMap[f.id];
      if (typeof byId === 'number' && byId > latest) latest = byId;
      if (f.devicePath) {
        const byPath = recentActivityMap[`path::${f.devicePath}`];
        if (typeof byPath === 'number' && byPath > latest) latest = byPath;
      }
      if (f.deviceUri) {
        const byUri = recentActivityMap[`uri::${f.deviceUri}`];
        if (typeof byUri === 'number' && byUri > latest) latest = byUri;
      }
      return latest;
    },
    [recentActivityMap]
  );

  const markEntriesUnavailable = useCallback((ids: string[]) => {
    if (ids.length === 0) return;
    setUnavailableRecentIds((prev) => {
      let changed = false;
      const next = new Set(prev);
      for (const id of ids) {
        if (!next.has(id)) {
          next.add(id);
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, []);

  const [searchQuery, setSearchQuery] = useState('');
  const [sortField, setSortField] = useState<SortField>(() => {
    try {
      const saved = localStorage.getItem('pivot_ui_sort_field_v1');
      if (saved === 'name' || saved === 'modifiedAt' || saved === 'size' || saved === 'kind') {
        return saved;
      }
    } catch {
      // Ignore
    }
    return 'modifiedAt';
  });
  const [sortDir, setSortDir] = useState<SortDirection>(() => {
    try {
      const saved = localStorage.getItem('pivot_ui_sort_dir_v1');
      if (saved === 'asc' || saved === 'desc') return saved;
    } catch {
      // Ignore
    }
    return 'desc';
  });
  const [viewMode, setViewMode] = useState<'list' | 'grid'>(() => {
    try {
      const saved = localStorage.getItem('pivot_ui_view_mode_v2');
      if (saved === 'list' || saved === 'grid') return saved;
    } catch {
      // Ignore
    }
    return 'list';
  });
  const [photoFolderFilter, setPhotoFolderFilter] = useState<string>('ALL');
  const [clearImagesConfirmOpen, setClearImagesConfirmOpen] = useState(false);
  const [isClearingDesktopImages, setIsClearingDesktopImages] = useState(false);

  const [cleanerOpen, setCleanerOpen] = useState(false);
  const [deepUninstallApp, setDeepUninstallApp] = useState<InstalledAppEntry | null>(null);
  const [networkModalOpen, setNetworkModalOpen] = useState(false);
  const [networkInitialProtocol, setNetworkInitialProtocol] =
    useState<NetworkConnection['protocol']>('Wi-Fi (LAN)');
  const [networkInitialHost, setNetworkInitialHost] = useState('');
  const [networkInitialName, setNetworkInitialName] = useState('');
  const [activeLanBrowser, setActiveLanBrowser] =
    useState<NetworkConnection | null>(null);
  const [updateModalOpen, setUpdateModalOpen] = useState(false);
  const [updateModalAutoStart, setUpdateModalAutoStart] = useState(false);
  const [updateCheckResult, setUpdateCheckResult] = useState<UpdateCheckResult | null>(null);
  const [remoteEditSession, setRemoteEditSession] = useState<{
    syntheticId: string;
    connection: NetworkConnection;
    subPath: string;
    itemName: string;
    mimeType: string;
    item?: LanRemoteItem;
  } | null>(null);
  const [cloudAccounts, setCloudAccounts] = useState<CloudAccount[]>(() =>
    listCloudAccounts()
  );
  const [cloudConnectOpen, setCloudConnectOpen] = useState(false);
  const [cloudConnectProvider, setCloudConnectProvider] =
    useState<CloudProviderId>('google-drive');
  const [cloudReconnectAccount, setCloudReconnectAccount] =
    useState<CloudAccount | null>(null);
  const [activeCloudBrowser, setActiveCloudBrowser] =
    useState<CloudAccount | null>(null);
  const [promptDialog, setPromptDialog] = useState<PromptDialogState | null>(null);
  const [promptInput, setPromptInput] = useState('');
  const promptInputRef = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    if (!promptDialog) return;
    const t = window.setTimeout(() => {
      try {
        const el = promptInputRef.current;
        if (el) {
          el.focus({ preventScroll: true });
          const len = el.value.length;
          el.setSelectionRange?.(len, len);
        }
      } catch {
        // Ignore focus errors on WebView
      }
    }, 60);
    return () => window.clearTimeout(t);
  }, [promptDialog]);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [transferConflictRequest, setTransferConflictRequest] =
    useState<TransferConflictRequest | null>(null);
  const transferConflictResolverRef = useRef<
    ((resolution: TransferConflictResolution) => void) | null
  >(null);
  const handleCloudAccountRefreshRef = useRef<((updated: CloudAccount) => void) | undefined>(
    undefined
  );

  const resolveTransferConflict = useCallback((resolution: TransferConflictResolution) => {
    const resolver = transferConflictResolverRef.current;
    transferConflictResolverRef.current = null;
    setTransferConflictRequest(null);
    resolver?.(resolution);
  }, []);

  const promptTransferConflict = useCallback(
    (request: TransferConflictRequest): Promise<TransferConflictResolution> =>
      new Promise((resolve) => {
        if (transferConflictResolverRef.current) {
          transferConflictResolverRef.current('cancel');
        }
        transferConflictResolverRef.current = resolve;
        setTransferConflictRequest(request);
      }),
    []
  );

  const askConflictActionIfNeeded = useCallback(
    async (params: {
      items: Array<{ name: string; isDirectory?: boolean; id?: string; sourcePath?: string }>;
      destination:
        | { kind: 'pivot-folder'; folderId: string; label: string }
        | { kind: 'desktop-path'; dirPath: string; label: string }
        | { kind: 'android-path'; dirPath: string; label: string }
        | { kind: 'lan-server'; connection: NetworkConnection; subPath: string; label: string }
        | { kind: 'cloud-account'; account: CloudAccount; folderPathOrId: string; label: string };
      mode: 'copy' | 'move';
    }): Promise<{
      resolution: 'overwrite' | 'keep-both' | 'skip' | 'proceed' | 'cancel';
      conflictNames: Set<string>;
    }> => {
      const { items, destination, mode } = params;
      if (items.length === 0) return { resolution: 'proceed', conflictNames: new Set() };

      const existingLower = new Map<string, boolean>();
      try {
        if (destination.kind === 'pivot-folder') {
          const sourceIds = new Set(items.map((it) => it.id).filter(Boolean));
          for (const f of files) {
            if (!f.trashed && f.parentId === destination.folderId && !sourceIds.has(f.id)) {
              existingLower.set(f.name.toLowerCase(), f.kind === 'folder');
            }
          }
        } else if (destination.kind === 'desktop-path') {
          const listing = await listDesktopDirectory(destination.dirPath).catch(() => null);
          for (const ent of listing?.items || []) {
            existingLower.set(ent.name.toLowerCase(), Boolean(ent.isDirectory));
          }
        } else if (destination.kind === 'android-path' && isNativeAndroidDevice()) {
          const listing = await listMobileDirectoryContents({
            dirPath: destination.dirPath,
          }).catch(() => null);
          for (const d of listing?.directories || []) {
            existingLower.set(d.name.toLowerCase(), true);
          }
          for (const f of listing?.files || []) {
            existingLower.set(f.name.toLowerCase(), false);
          }
        } else if (destination.kind === 'lan-server') {
          const listing = await browseWifiLanShare(
            destination.connection.host,
            destination.connection.port || 8765,
            destination.subPath,
            destination.connection.username,
            destination.connection.password,
            destination.connection.anonymous
          ).catch(() => null);
          for (const ent of listing || []) {
            existingLower.set(ent.name.toLowerCase(), Boolean(ent.isDirectory));
          }
        } else if (destination.kind === 'cloud-account') {
          const listing = await listCloudFolder(
            destination.account,
            destination.folderPathOrId,
            handleCloudAccountRefreshRef.current
          ).catch(() => null);
          for (const ent of listing || []) {
            existingLower.set(ent.name.toLowerCase(), Boolean(ent.isDirectory));
          }
        }
      } catch {
        return { resolution: 'proceed', conflictNames: new Set() };
      }

      if (existingLower.size === 0) return { resolution: 'proceed', conflictNames: new Set() };

      const conflicts: TransferConflictItem[] = [];
      const seen = new Set<string>();
      for (const item of items) {
        const lower = item.name.toLowerCase();
        if (!existingLower.has(lower) || seen.has(lower)) continue;

        // Ignore moving an item into its exact same directory on disk
        if (
          mode === 'move' &&
          item.sourcePath &&
          (destination.kind === 'desktop-path' || destination.kind === 'android-path')
        ) {
          const normSrcParent = item.sourcePath
            .replace(/\\/g, '/')
            .replace(/\/+$/, '')
            .replace(/\/[^/]+$/, '')
            .toLowerCase();
          const normDest = destination.dirPath.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
          if (normSrcParent === normDest) continue;
        }

        seen.add(lower);
        conflicts.push({
          name: item.name,
          isDirectory: item.isDirectory ?? existingLower.get(lower),
        });
      }

      if (conflicts.length === 0) return { resolution: 'proceed', conflictNames: new Set() };

      const resolution = await promptTransferConflict({
        conflicts,
        destinationLabel: destination.label,
        mode,
        totalCount: items.length,
      });
      return { resolution, conflictNames: seen };
    },
    [files, promptTransferConflict]
  );

  // Mobile device sync, multi-selection & installed apps state
  const [storageStats, setStorageStats] = useState<DeviceStorageStats | null>(null);
  const [installedApps, setInstalledApps] = useState<InstalledAppEntry[]>([]);
  const [showSystemApps, setShowSystemApps] = useState(false);
  const [isSyncingDevice, setIsSyncingDevice] = useState(false);
  const syncInFlightRef = useRef(false);
  const lastSilentSyncAtRef = useRef<number>(0);
  const autoStoragePromptedRef = useRef(false);
  const pendingSyncOptsRef = useRef<{
    requestPermission?: boolean;
    openAllFilesSettings?: boolean;
    silent?: boolean;
    forceDesktopRefresh?: boolean;
  } | null>(null);
  const [deviceAccessStatus, setDeviceAccessStatus] = useState<{
    granted: boolean;
    hasAllMedia: boolean;
    allFilesAccess: boolean;
    persistedTrees: number;
  } | null>(null);
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [desktopSelectionMode, setDesktopSelectionMode] = useState(false);
  const [selectedDesktopPaths, setSelectedDesktopPaths] = useState<Set<string>>(new Set());
  const lastDesktopSelectedIndexRef = useRef<number | null>(null);
  const lastPivotSelectedIndexRef = useRef<number | null>(null);
  const [mobileSelectionMode, setMobileSelectionMode] = useState(false);
  const [selectedMobileKeys, setSelectedMobileKeys] = useState<Set<string>>(new Set());
  const [clipboardState, setClipboardState] = useState<
    | { mode: 'copy' | 'cut'; sourceKind: 'desktop'; paths: string[]; items: DesktopFsItem[] }
    | { mode: 'copy' | 'cut'; sourceKind: 'pivot'; entries: FileEntry[] }
    | { mode: 'copy' | 'cut'; sourceKind: 'mobile'; entries: FileEntry[]; safTreeUri?: string }
    | null
  >(null);
  const [dragPayload, setDragPayload] = useState<
    | { sourceKind: 'desktop'; paths: string[] }
    | { sourceKind: 'pivot'; ids: string[] }
    | { sourceKind: 'mobile'; entries: FileEntry[]; safTreeUri?: string }
    | null
  >(null);
  const [dropTargetKey, setDropTargetKey] = useState<string | null>(null);
  const [externalFileDrag, setExternalFileDrag] = useState(false);
  const dragPayloadRef = useRef(dragPayload);
  useEffect(() => {
    dragPayloadRef.current = dragPayload;
  }, [dragPayload]);

  const filesRef = useRef<FileEntry[]>(files);
  useEffect(() => {
    filesRef.current = files;
  }, [files]);

  const stagedPivotDragPathsRef = useRef<
    Map<string, { path: string; fingerprint: string }>
  >(new Map());
  const stagingInFlightRef = useRef<Map<string, Promise<string[]>>>(new Map());
  const dragStagingRootRef = useRef<string>('');
  const hoverPrestageTimerRef = useRef<number | null>(null);
  const internalDropHandledRef = useRef(false);

  const sanitizeWinDragName = useCallback((rawName: string): string => {
    const cleaned = String(rawName || 'element')
      .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
      .replace(/[. ]+$/, '')
      .trim();
    return cleaned || 'element';
  }, []);

  const getPivotEntryFingerprint = useCallback((entryId: string): string => {
    const all = filesRef.current;
    const byId = new Map(all.map((f) => [f.id, f]));
    const visited = new Set<string>();
    const walk = (id: string): string => {
      if (visited.has(id)) return id;
      visited.add(id);
      const ent = byId.get(id);
      if (!ent || ent.trashed) return '';
      if (ent.kind !== 'folder') {
        return `${ent.id}:${ent.name}:${ent.modifiedAt}:${ent.size}:${ent.devicePath || ''}`;
      }
      const children = all
        .filter((f) => !f.trashed && f.parentId === ent.id)
        .sort((a, b) => a.id.localeCompare(b.id));
      return `${ent.id}:${ent.name}:${ent.modifiedAt}[${children.map((c) => walk(c.id)).join(',')}]`;
    };
    return walk(entryId);
  }, []);

  const resolveImmediateDiskPathsForPivot = useCallback(
    (ids: string[]): string[] | null => {
      if (!isElectronDesktop() || ids.length === 0) return null;
      const byId = new Map(filesRef.current.map((f) => [f.id, f]));
      const out: string[] = [];
      for (const id of ids) {
        const entry = byId.get(id);
        if (!entry || entry.trashed || entry.isSystem) continue;
        if (
          entry.source === 'desktop-device' &&
          entry.devicePath &&
          entry.kind !== 'folder'
        ) {
          if (!out.includes(entry.devicePath)) out.push(entry.devicePath);
          continue;
        }
        const fp = getPivotEntryFingerprint(id);
        const cached = stagedPivotDragPathsRef.current.get(id);
        if (!cached || cached.fingerprint !== fp) {
          return null;
        }
        if (!out.includes(cached.path)) out.push(cached.path);
      }
      return out.length > 0 ? out : null;
    },
    [getPivotEntryFingerprint]
  );

  const prestagePivotEntriesForDrag = useCallback(
    async (ids: string[]): Promise<string[]> => {
      if (!isElectronDesktop() || ids.length === 0) return [];
      const cleanIds = Array.from(new Set(ids)).filter(Boolean);
      const immediate = resolveImmediateDiskPathsForPivot(cleanIds);
      if (immediate) return immediate;

      const key = [...cleanIds].sort().join('|');
      const existing = stagingInFlightRef.current.get(key);
      if (existing) return existing;

      const task = (async () => {
        try {
          const all = filesRef.current;
          const byId = new Map(all.map((f) => [f.id, f]));
          const rootStaging =
            dragStagingRootRef.current || (await getDesktopDragStagingRoot());
          dragStagingRootRef.current = rootStaging;

          const uncachedIds: string[] = [];
          const resultPaths: string[] = [];
          for (const id of cleanIds) {
            const ent = byId.get(id);
            if (!ent || ent.trashed || ent.isSystem) continue;
            if (
              ent.source === 'desktop-device' &&
              ent.devicePath &&
              ent.kind !== 'folder'
            ) {
              if (!resultPaths.includes(ent.devicePath)) {
                resultPaths.push(ent.devicePath);
              }
              continue;
            }
            const fp = getPivotEntryFingerprint(id);
            const cached = stagedPivotDragPathsRef.current.get(id);
            if (cached && cached.fingerprint === fp) {
              if (!resultPaths.includes(cached.path)) {
                resultPaths.push(cached.path);
              }
              continue;
            }
            uncachedIds.push(id);
          }

          if (uncachedIds.length === 0) return resultPaths;

          const batchDir = joinDesktopFsPath(
            rootStaging,
            `b-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
          );
          await createDesktopDragStagingFolder(batchDir);

          const dedupSiblingName = (
            rawName: string,
            used: Set<string>,
            isDir: boolean
          ): string => {
            const safe = sanitizeWinDragName(rawName);
            if (!used.has(safe.toLowerCase())) {
              used.add(safe.toLowerCase());
              return safe;
            }
            const dot = !isDir ? safe.lastIndexOf('.') : -1;
            const stem = dot > 0 ? safe.slice(0, dot) : safe;
            const ext = dot > 0 ? safe.slice(dot) : '';
            let n = 2;
            while (n < 500) {
              const cand = `${stem} (${n})${ext}`;
              if (!used.has(cand.toLowerCase())) {
                used.add(cand.toLowerCase());
                return cand;
              }
              n += 1;
            }
            return `${stem}-${Date.now()}${ext}`;
          };

          const stageRecursive = async (
            entry: FileEntry,
            targetDir: string,
            usedNames: Set<string>,
            visited = new Set<string>()
          ): Promise<string | null> => {
            if (visited.has(entry.id)) return null;
            visited.add(entry.id);
            const targetName = dedupSiblingName(
              entry.name,
              usedNames,
              entry.kind === 'folder'
            );
            const targetPath = joinDesktopFsPath(targetDir, targetName);
            if (entry.kind === 'folder') {
              await createDesktopDragStagingFolder(targetPath);
              const children = all.filter(
                (f) => !f.trashed && f.parentId === entry.id
              );
              const childUsed = new Set<string>();
              for (const child of children) {
                await stageRecursive(child, targetPath, childUsed, visited);
              }
              return targetPath;
            }
            if (entry.source === 'desktop-device' && entry.devicePath) {
              if (targetName === sanitizeWinDragName(entry.name)) {
                await copyToDesktopDragStaging([entry.devicePath], targetDir);
                return joinDesktopFsPath(
                  targetDir,
                  entry.devicePath.split(/[\\/]+/).filter(Boolean).pop() || targetName
                );
              }
              const bytes = await readDesktopFileBytes(entry.devicePath);
              await writeDesktopDragStagingFile(targetPath, bytes);
              return targetPath;
            }
            const bytes = await getFileBlob(entry.id);
            await writeDesktopDragStagingFile(
              targetPath,
              bytes ?? new Uint8Array(0)
            );
            return targetPath;
          };

          const rootUsed = new Set<string>();
          for (const id of uncachedIds) {
            const ent = byId.get(id);
            if (!ent) continue;
            const fp = getPivotEntryFingerprint(id);
            const stagedPath = await stageRecursive(ent, batchDir, rootUsed);
            if (stagedPath) {
              stagedPivotDragPathsRef.current.set(id, {
                path: stagedPath,
                fingerprint: fp,
              });
              if (!resultPaths.includes(stagedPath)) {
                resultPaths.push(stagedPath);
              }
            }
          }
          return resultPaths;
        } catch {
          return [];
        } finally {
          stagingInFlightRef.current.delete(key);
        }
      })();

      stagingInFlightRef.current.set(key, task);
      return task;
    },
    [getPivotEntryFingerprint, resolveImmediateDiskPathsForPivot, sanitizeWinDragName]
  );

  useEffect(() => {
    if (!isElectronDesktop() || selectedIds.size === 0 || selectedIds.size > 40) {
      return;
    }
    const ids = Array.from(selectedIds);
    const timer = window.setTimeout(() => {
      void prestagePivotEntriesForDrag(ids);
    }, 25);
    return () => window.clearTimeout(timer);
  }, [prestagePivotEntriesForDrag, selectedIds]);

  const handlePointerDownForPivotDrag = useCallback(
    (entry: FileEntry) => {
      if (!isElectronDesktop() || entry.isSystem || entry.trashed) return;
      const ids =
        selectedIds.has(entry.id) && selectedIds.size > 0
          ? Array.from(selectedIds)
          : [entry.id];
      void prestagePivotEntriesForDrag(ids);
    },
    [prestagePivotEntriesForDrag, selectedIds]
  );

  const handleMouseEnterForPivotDrag = useCallback(
    (entry: FileEntry) => {
      if (!isElectronDesktop() || entry.isSystem || entry.trashed) return;
      if (hoverPrestageTimerRef.current !== null) {
        window.clearTimeout(hoverPrestageTimerRef.current);
      }
      hoverPrestageTimerRef.current = window.setTimeout(() => {
        hoverPrestageTimerRef.current = null;
        void prestagePivotEntriesForDrag([entry.id]);
      }, 40);
    },
    [prestagePivotEntriesForDrag]
  );

  const beginInternalDrag = useCallback(
    (
      e: React.DragEvent,
      payload:
        | { sourceKind: 'desktop'; paths: string[] }
        | { sourceKind: 'pivot'; ids: string[] }
        | { sourceKind: 'mobile'; entries: FileEntry[]; safTreeUri?: string },
      _nativeDiskPaths?: string[]
    ) => {
      internalDropHandledRef.current = false;
      dragPayloadRef.current = payload;
      setNativeOutboundDragActive(false);
      try {
        e.dataTransfer.effectAllowed = 'copyMove';
        e.dataTransfer.setData(PIVOT_INTERNAL_DRAG_MIME, '1');
        e.dataTransfer.setData(
          'text/plain',
          payload.sourceKind === 'desktop'
            ? payload.paths.join('\n')
            : payload.sourceKind === 'pivot'
            ? payload.ids.join('\n')
            : payload.entries.map((entry) => entry.devicePath || entry.name).join('\n')
        );
      } catch {
        // Ignore dataTransfer write restriction
      }

      // Keep HTML5 drag-and-drop active inside Pivot so dropping onto sibling folders
      // (both Windows Electron and Android) works reliably instead of being hijacked by
      // Electron's blocking OLE startDrag session.
      requestAnimationFrame(() => {
        if (dragPayloadRef.current === payload) {
          setDragPayload(payload);
        }
      });
    },
    []
  );

  const endInternalDrag = useCallback(() => {
    setNativeOutboundDragActive(false);
    dragPayloadRef.current = null;
    setDragPayload(null);
    setDropTargetKey(null);
  }, []);
  const [contextMenuState, setContextMenuState] = useState<{
    x: number;
    y: number;
    target:
      | { kind: 'desktop-item'; item: DesktopFsItem; items: DesktopFsItem[] }
      | { kind: 'desktop-bg' }
      | { kind: 'pivot-item'; entry: FileEntry; entries: FileEntry[] }
      | { kind: 'pivot-bg'; folderId: string }
      | {
          kind: 'mobile-item';
          itemKey: string;
          entry: FileEntry;
          isDirectory: boolean;
          safTreeUri?: string;
          rawDir?: { name: string; path?: string; uri?: string; documentId?: string };
          rawFile?: ScannedDeviceFile;
        };
  } | null>(null);
  const [moveModalItems, setMoveModalItems] = useState<FileEntry[] | null>(null);
  const [moveModalDefaultTab, setMoveModalDefaultTab] = useState<
    'mobile' | 'pivot' | 'servers' | 'desktop' | undefined
  >(undefined);
  const [moveModalDefaultMode, setMoveModalDefaultMode] = useState<'copy' | 'move'>('copy');

  // Automatic Local Wi-Fi (LAN) scan state
  const [lanScanning, setLanScanning] = useState(false);
  const [lanScanProgress, setLanScanProgress] = useState<LanScanProgress | null>(null);
  const [discoveredLanHosts, setDiscoveredLanHosts] = useState<DiscoveredLanHost[]>([]);
  const [savedReachability, setSavedReachability] = useState<
    Record<string, { checking: boolean; reachable: boolean | null; latencyMs?: number }>
  >({});
  const lanScanAbortRef = useRef<AbortController | null>(null);
  const networksRef = useRef<NetworkConnection[]>([]);

  // Google Workspace Auth & Drive Docs state (Option 2: OAuth 2.0 / Code / Bearer — zero Firebase)
  const [googleUser, setGoogleUser] = useState<GoogleSessionUser | null>(null);
  const [googleToken, setGoogleToken] = useState<string | null>(null);
  const [needsGoogleAuth, setNeedsGoogleAuth] = useState(true);
  const [isLoggingInGoogle, setIsLoggingInGoogle] = useState(false);
  const [quickGoogleTokenInput, setQuickGoogleTokenInput] = useState('');
  const [googleDocs, setGoogleDocs] = useState<GoogleDriveDocItem[]>([]);
  const [loadingGoogleDocs, setLoadingGoogleDocs] = useState(false);
  const [googleError, setGoogleError] = useState<string | null>(null);

  const [activePdf, setActivePdf] = useState<{
    entry: FileEntry;
    bytes: Uint8Array;
  } | null>(null);

  const [activeDoc, setActiveDoc] = useState<{
    target: DocEditorTarget;
    initialHtml: string;
  } | null>(null);

  const [activePreview, setActivePreview] = useState<{
    entry: FileEntry;
    bytes: Uint8Array;
    previewUrl?: string;
  } | null>(null);

  const [holdPreview, setHoldPreview] = useState<{
    entry: FileEntry;
    bytes: Uint8Array;
  } | null>(null);

  // Mobile full folder browser (BIBLIOTHÈQUE -> Dossiers du mobile)
  const [mobileRoots, setMobileRoots] = useState<{
    roots: DeviceStorageRoot[];
    safTrees: SafTreeRoot[];
    allFilesAccess: boolean;
  }>({ roots: [], safTrees: [], allFilesAccess: false });
  const [mobileFolderState, setMobileFolderState] = useState<{
    rootLabel: string;
    safTreeUri?: string;
    documentId?: string;
    listing: MobileFolderListing;
    loading: boolean;
    error: string | null;
  } | null>(null);
  const [calculatedDesktopFolderSizes, setCalculatedDesktopFolderSizes] =
    useState<Set<string>>(() => new Set());
  const [desktopFolderSizeCache, setDesktopFolderSizeCache] =
    useState<Record<string, number>>({});
  const desktopFolderSizeCacheRef = useRef<Record<string, number>>({});
  const desktopSizeCalcGenRef = useRef(0);
  const [calculatingDesktopFolderSizes, setCalculatingDesktopFolderSizes] =
    useState(false);
  const [desktopSearchQuery, setDesktopSearchQuery] = useState('');
  const [mobileNavStack, setMobileNavStack] = useState<
    Array<{ dirPath?: string; safTreeUri?: string; documentId?: string; rootLabel: string }>
  >([]);
  const [mobileSearchQuery, setMobileSearchQuery] = useState('');
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [mobileFolderSizeCache, setMobileFolderSizeCache] = useState<Record<string, number>>({});
  const mobileFolderSizeCacheRef = useRef<Record<string, number>>({});
  const mobileSizeCalcGenRef = useRef(0);
  const [calculatingMobileFolderSizes, setCalculatingMobileFolderSizes] = useState(false);
  const [mobileFolderEditSession, setMobileFolderEditSession] = useState<{
    syntheticId: string;
    path?: string;
    uri?: string;
    name: string;
    mimeType: string;
    dirPath: string;
    safTreeUri?: string;
    documentId?: string;
  } | null>(null);

  // Desktop (Windows/Electron) hard drives & real filesystem browser state
  const [desktopDrives, setDesktopDrives] = useState<DesktopDriveInfo[]>([]);
  const [desktopUserFolders, setDesktopUserFolders] = useState<DesktopUserFolder[]>([]);
  const [desktopSharedFolders, setDesktopSharedFolders] = useState<DesktopUserFolder[]>([]);
  const [desktopSharedFoldersError, setDesktopSharedFoldersError] = useState<string | null>(null);
  const [linkedWebFolders, setLinkedWebFolders] = useState<SyncRootRecord[]>([]);
  const [loadingDesktopDrives, setLoadingDesktopDrives] = useState(false);
  const [desktopDriveState, setDesktopDriveState] = useState<{
    drive: DesktopDriveInfo;
    currentPath: string;
    parentPath: string | null;
    items: DesktopFsItem[];
    loading: boolean;
    error: string | null;
  } | null>(null);
  const desktopDriveStateRef = useRef(desktopDriveState);
  useEffect(() => {
    desktopDriveStateRef.current = desktopDriveState;
  }, [desktopDriveState]);
  useEffect(() => {
    const snapshot: AppNavigationSnapshot = {
      activeTab,
      browseView,
      ...(browseView.kind === 'desktop_drive' && desktopDriveState
        ? {
            desktopDrive: desktopDriveState.drive,
            desktopPath: desktopDriveState.currentPath,
          }
        : {}),
      ...(browseView.kind === 'mobile_folder' && mobileFolderState
        ? {
            mobileFolder: {
              dirPath: mobileFolderState.safTreeUri
                ? undefined
                : mobileFolderState.listing.currentPath,
              safTreeUri: mobileFolderState.safTreeUri,
              documentId: mobileFolderState.documentId,
              rootLabel: mobileFolderState.rootLabel,
            },
          }
        : {}),
    };
    const navigation = navigationStacksRef.current;
    if (!navigation.current) {
      navigation.current = snapshot;
    } else if (getNavigationKey(navigation.current) !== getNavigationKey(snapshot)) {
      if (!navigation.replaying) {
        navigation.back.push(navigation.current);
        navigation.back = navigation.back.slice(-50);
        navigation.forward = [];
      }
      navigation.current = snapshot;
    }
  }, [activeTab, browseView, desktopDriveState, mobileFolderState]);
  const [desktopEditSession, setDesktopEditSession] = useState<{
    syntheticId: string;
    filePath: string;
    name: string;
    mimeType: string;
    dirPath: string;
  } | null>(null);

  const holdTimerRef = useRef<number | null>(null);
  const holdStartPosRef = useRef<{ x: number; y: number } | null>(null);
  const holdTriggeredRef = useRef(false);
  const preloadedHoldBytesRef = useRef<{ id: string; bytes: Uint8Array } | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const desktopFileInputRef = useRef<HTMLInputElement | null>(null);
  const mobileFolderInputRef = useRef<HTMLInputElement | null>(null);

  const lastFilesDigestRef = useRef('');
  const lastSigsDigestRef = useRef('');
  const lastNetsDigestRef = useRef('');
  const lastStatsDigestRef = useRef('');

  const [visibleLimit, setVisibleLimit] = useState(60);
  const loadMoreSentinelRef = useRef<HTMLDivElement | null>(null);

  const notify = useCallback((msg: string) => {
    setStatusMessage(msg);
    setTimeout(() => setStatusMessage(null), 3200);
  }, []);

  const openAppUpdateDialog = useCallback((autoStart = false) => {
    setUpdateModalAutoStart(autoStart);
    setUpdateModalOpen(true);
  }, []);

  const refreshData = useCallback(async () => {
    const [allFiles, existingBlobIds, allSigs, allNets] = await Promise.all([
      listAllFiles(),
      listExistingBlobIds(),
      listSavedSignatures(),
      listNetworkConnections(),
    ]);
    setLocalBlobIds(existingBlobIds);
    const liveFileIds = new Set(allFiles.map((f) => f.id));
    setUnavailableRecentIds((prev) => {
      if (prev.size === 0) return prev;
      let changed = false;
      const next = new Set<string>();
      for (const id of prev) {
        if (liveFileIds.has(id)) next.add(id);
        else changed = true;
      }
      return changed ? next : prev;
    });

    let maxMod = 0;
    let totalSize = 0;
    let trashedCount = 0;
    let idChecksum = 0;
    for (let i = 0; i < allFiles.length; i += 1) {
      const f = allFiles[i];
      if (f.modifiedAt > maxMod) maxMod = f.modifiedAt;
      totalSize += f.size;
      if (f.trashed) trashedCount += 1;
      for (let j = 0; j < f.id.length; j += 1) {
        idChecksum = (idChecksum * 31 + f.id.charCodeAt(j)) | 0;
      }
      for (let j = 0; j < f.name.length; j += 1) {
        idChecksum = (idChecksum * 31 + f.name.charCodeAt(j)) | 0;
      }
    }
    const filesDigest = `${allFiles.length}:${trashedCount}:${maxMod}:${totalSize}:${idChecksum}`;
    if (filesDigest !== lastFilesDigestRef.current) {
      lastFilesDigestRef.current = filesDigest;
      setFiles(allFiles);
    }

    const sigsDigest = allSigs.map((s) => `${s.id}:${s.createdAt}`).join('|');
    if (sigsDigest !== lastSigsDigestRef.current) {
      lastSigsDigestRef.current = sigsDigest;
      setSignatures(allSigs);
    }

    const netsDigest = allNets
      .map(
        (n) =>
          `${n.id}:${n.name}:${n.protocol}:${n.host}:${n.port}:${n.username || ''}:${Boolean(n.anonymous)}:${n.shareName || ''}:${n.connected}:${n.lastSyncedAt}`
      )
      .join('|');
    if (netsDigest !== lastNetsDigestRef.current) {
      lastNetsDigestRef.current = netsDigest;
      setNetworks(allNets);
    }

    const [stats, drivesList, userFoldersList, desktopAppsList, webRoots, mRoots] = await Promise.all([
      getRealStorageStats(allFiles),
      isElectronDesktop()
        ? listDesktopDrives().catch(() => [] as DesktopDriveInfo[])
        : Promise.resolve([] as DesktopDriveInfo[]),
      isElectronDesktop()
        ? listDesktopUserFolders().catch(() => [] as DesktopUserFolder[])
        : Promise.resolve([] as DesktopUserFolder[]),
      isElectronDesktop()
        ? listInstalledDesktopApps().catch(() => [] as InstalledAppEntry[])
        : Promise.resolve([] as InstalledAppEntry[]),
      !isElectronDesktop() && !isNativeAndroidDevice()
        ? getLinkedWebFolders().catch(() => [] as SyncRootRecord[])
        : Promise.resolve([] as SyncRootRecord[]),
      isNativeAndroidDevice()
        ? getMobileStorageRoots().catch(() => ({
            roots: [] as DeviceStorageRoot[],
            safTrees: [] as SafTreeRoot[],
            allFilesAccess: false,
            persistedTrees: 0,
          }))
        : Promise.resolve({
            roots: [] as DeviceStorageRoot[],
            safTrees: [] as SafTreeRoot[],
            allFilesAccess: false,
            persistedTrees: 0,
          }),
    ]);
    if (isElectronDesktop()) {
      setDesktopDrives(drivesList);
      setDesktopUserFolders(userFoldersList);
      if (desktopAppsList.length > 0) {
        setInstalledApps(desktopAppsList);
      }
    } else if (!isNativeAndroidDevice()) {
      setLinkedWebFolders(webRoots);
    } else {
      setMobileRoots({
        roots: mRoots.roots,
        safTrees: mRoots.safTrees,
        allFilesAccess: mRoots.allFilesAccess,
      });
    }
    setCloudAccounts(listCloudAccounts());
    const statsDigest = `${stats.source}:${stats.totalBytes}:${stats.freeBytes}`;
    if (statsDigest !== lastStatsDigestRef.current) {
      lastStatsDigestRef.current = statsDigest;
      setStorageStats(stats);
    }
    setLoading(false);
  }, []);

  const runDeviceSync = useCallback(
    async (opts: {
      requestPermission?: boolean;
      openAllFilesSettings?: boolean;
      silent?: boolean;
      forceDesktopRefresh?: boolean;
    } = {}) => {
      if (syncInFlightRef.current) {
        pendingSyncOptsRef.current = {
          requestPermission:
            Boolean(pendingSyncOptsRef.current?.requestPermission) ||
            Boolean(opts.requestPermission),
          openAllFilesSettings:
            Boolean(pendingSyncOptsRef.current?.openAllFilesSettings) ||
            Boolean(opts.openAllFilesSettings),
          forceDesktopRefresh:
            Boolean(pendingSyncOptsRef.current?.forceDesktopRefresh) ||
            Boolean(opts.forceDesktopRefresh),
          silent:
            pendingSyncOptsRef.current?.silent === false || opts.silent === false
              ? false
              : opts.silent ?? true,
        };
        return;
      }

      syncInFlightRef.current = true;
      setIsSyncingDevice(true);
      try {
        if (isNativeAndroidDevice()) {
          const summary = await syncAndroidDevice({
            requestPermission: opts.requestPermission,
            openAllFilesSettings: opts.openAllFilesSettings,
          });
          setInstalledApps(summary.apps);
          setDeviceAccessStatus({
            granted: summary.granted,
            hasAllMedia: summary.hasAllMedia,
            allFilesAccess: summary.allFilesAccess,
            persistedTrees: summary.persistedTrees,
          });
          if (summary.storageStats) {
            setStorageStats(summary.storageStats);
          }
          lastVerifiedRecentKeyRef.current = '';
          await refreshData();
          if (!opts.silent) {
            notify(summary.message);
          }
        } else if (isElectronDesktop()) {
          const [summary, winApps] = await Promise.all([
            syncAndroidDevice({ forceDesktopRefresh: opts.forceDesktopRefresh }),
            listInstalledDesktopApps().catch(() => [] as InstalledAppEntry[]),
          ]);
          if (winApps.length > 0) {
            setInstalledApps(winApps);
          }
          if (summary.storageStats) {
            setStorageStats(summary.storageStats);
          }
          const currentImportedAudio = importedDesktopAudioRef.current;
          const desktopAudioPaths = currentImportedAudio
            .map((entry) => entry.devicePath)
            .filter((p): p is string => Boolean(p) && !/^mtp:\/\//i.test(p!));
          if (desktopAudioPaths.length > 0) {
            try {
              const existingItems = await statDesktopPaths(desktopAudioPaths);
              const existingNormSet = new Set(
                existingItems.map((it) =>
                  it.path.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
                )
              );
              const checkedNormSet = new Set(
                desktopAudioPaths.map((p) =>
                  p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
                )
              );
              setImportedDesktopAudio((previous) => {
                const next = previous.filter((entry) => {
                  if (!entry.devicePath) return true;
                  const norm = entry.devicePath
                    .replace(/\\/g, '/')
                    .replace(/\/+$/, '')
                    .toLowerCase();
                  if (!checkedNormSet.has(norm)) return true;
                  return existingNormSet.has(norm);
                });
                return next.length === previous.length ? previous : next;
              });
            } catch {
              // Ignore transient stat errors
            }
          }
          lastVerifiedRecentKeyRef.current = '';
          await refreshData();
          if (!opts.silent) {
            notify(summary.message);
          }
        } else {
          const webRes = await syncLinkedWebFolders();
          await refreshData();
          if (!opts.silent) {
            if (webRes.syncedRoots > 0) {
              notify(`${webRes.filesSynced} fichier(s) synchronisé(s) avec le dossier local.`);
            } else {
              try {
                const linked = await linkAndSyncWebDeviceFolder();
                await refreshData();
                if (linked.linked) {
                  notify(`${linked.filesSynced} fichier(s) synchronisé(s) depuis ${linked.folderName}.`);
                }
              } catch (err) {
                if (err instanceof Error && err.name !== 'AbortError') {
                  notify(err.message);
                }
              }
            }
          }
        }
      } finally {
        syncInFlightRef.current = false;
        setIsSyncingDevice(false);
        const queued = pendingSyncOptsRef.current;
        if (queued) {
          pendingSyncOptsRef.current = null;
          void runDeviceSync(queued);
        }
      }
    },
    [notify, refreshData]
  );

  useEffect(() => {
    if (isNativeAndroidDevice() || isElectronDesktop()) {
      void startWifiShareServer(8765).catch(() => {});
    } else {
      void probeDesktopBridgeAvailability().then((available) => {
        if (available) {
          void startWifiShareServer(8765).catch(() => {});
          void refreshData();
        }
      });
    }

    restorePersistentStateIfNeeded()
      .catch(() => false)
      .then(async (restored) => {
        if (restored) {
          try {
            const rf = localStorage.getItem('pivot_ui_sort_field_v1');
            if (rf === 'name' || rf === 'modifiedAt' || rf === 'size' || rf === 'kind') {
              setSortField(rf);
            }
            const rd = localStorage.getItem('pivot_ui_sort_dir_v1');
            if (rd === 'asc' || rd === 'desc') setSortDir(rd);
            const rv = localStorage.getItem('pivot_ui_view_mode_v2');
            if (rv === 'list' || rv === 'grid') setViewMode(rv);
          } catch {
            // Ignore
          }
        }
        await purgeInternalBlobCopies().catch(() => 0);
        return refreshData();
      })
      .then(async () => {
        if (isNativeAndroidDevice() && !autoStoragePromptedRef.current) {
        let alreadyPrompted = false;
        try {
          alreadyPrompted = sessionStorage.getItem('pivot_auto_storage_prompted') === '1';
        } catch {
          alreadyPrompted = false;
        }
        autoStoragePromptedRef.current = true;
        if (!alreadyPrompted) {
          try {
            sessionStorage.setItem('pivot_auto_storage_prompted', '1');
          } catch {
            // Ignore sessionStorage errors
          }
          const st = await getNativeStorageStatus();
          runDeviceSync({
            requestPermission: true,
            openAllFilesSettings: Boolean(st && !st.allFilesAccess),
            silent: true,
          });
          return;
        }
      }
      runDeviceSync({
        requestPermission: isNativeAndroidDevice(),
        silent: true,
      });
      lastSilentSyncAtRef.current = Date.now();
    });

    let cleanupSub: (() => void) | null = null;
    subscribeToDeviceChanges(() => {
      lastSilentSyncAtRef.current = Date.now();
      runDeviceSync({ silent: true });
    }).then((unsub) => {
      cleanupSub = unsub;
    });

    const handleVisibilityOrFocus = () => {
      if (document.visibilityState === 'visible') {
        const nowTs = Date.now();
        if (nowTs - lastSilentSyncAtRef.current < 2_500) return;
        lastSilentSyncAtRef.current = nowTs;
        runDeviceSync({ silent: true, forceDesktopRefresh: true });
      }
    };
    window.addEventListener('focus', handleVisibilityOrFocus);
    document.addEventListener('visibilitychange', handleVisibilityOrFocus);
    return () => {
      cleanupSub?.();
      window.removeEventListener('focus', handleVisibilityOrFocus);
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
    };
  }, [refreshData, runDeviceSync]);

  const lastLocalTabDriveRefreshRef = useRef(0);
  useEffect(() => {
    if (activeTab === 'audition' || activeTab === 'audio_edit') {
      const nowTs = Date.now();
      if (nowTs - lastSilentSyncAtRef.current >= 2_500) {
        lastSilentSyncAtRef.current = nowTs;
        void runDeviceSync({ silent: true, forceDesktopRefresh: true });
      }
      return;
    }
    if (activeTab !== 'library' || !isElectronDesktop()) return;
    const nowTs = Date.now();
    if (nowTs - lastLocalTabDriveRefreshRef.current < 4_000) return;
    lastLocalTabDriveRefreshRef.current = nowTs;
    let cancelled = false;
    void listDesktopDrives(true)
      .then((drv) => {
        if (!cancelled) setDesktopDrives(drv);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [activeTab, runDeviceSync]);

  useEffect(() => {
    try {
      localStorage.setItem('pivot_ui_sort_field_v1', sortField);
      localStorage.setItem('pivot_ui_sort_dir_v1', sortDir);
      localStorage.setItem('pivot_ui_view_mode_v2', viewMode);
      schedulePersistentBackup(1400);
    } catch {
      // Ignore storage error
    }
  }, [sortField, sortDir, viewMode]);

  useEffect(() => {
    let cancelled = false;
    let lastCheckedAt = Date.now();
    const runSilentCheck = (force = false) => {
      checkForAppUpdate({ force })
        .then((res) => {
          if (!cancelled) {
            setUpdateCheckResult(res);
          }
        })
        .catch(() => {
          // Ignore silent update check errors when offline
        });
    };
    runSilentCheck(false);
    const onResumeCheck = () => {
      if (document.visibilityState === 'hidden') return;
      const now = Date.now();
      if (now - lastCheckedAt < 10 * 60 * 1000) return;
      lastCheckedAt = now;
      runSilentCheck(true);
    };
    window.addEventListener('focus', onResumeCheck);
    document.addEventListener('visibilitychange', onResumeCheck);
    return () => {
      cancelled = true;
      window.removeEventListener('focus', onResumeCheck);
      document.removeEventListener('visibilitychange', onResumeCheck);
    };
  }, []);

  useEffect(() => {
    networksRef.current = networks;
  }, [networks]);

  const runLocalWifiScan = useCallback(async () => {
    lanScanAbortRef.current?.abort();
    const ctrl = new AbortController();
    lanScanAbortRef.current = ctrl;

    setLanScanning(true);
    setDiscoveredLanHosts([]);

    if (!isNativeAndroidDevice() && !isElectronDesktop()) {
      const ok = await probeDesktopBridgeAvailability();
      if (ok && !ctrl.signal.aborted) {
        void startWifiShareServer(8765).catch(() => {});
      }
    }

    const currentNetworks =
      networksRef.current.length > 0
        ? networksRef.current
        : await listNetworkConnections();
    const lanSaved = currentNetworks.filter(
      (n) =>
        n.protocol === 'Wi-Fi (LAN)' ||
        n.protocol === 'WebDAV' ||
        n.protocol === 'SMB' ||
        n.protocol === 'FTP' ||
        n.protocol === 'SFTP'
    );
    if (lanSaved.length > 0) {
      setSavedReachability((prev) => {
        const next = { ...prev };
        for (const conn of lanSaved) {
          next[conn.id] = { checking: true, reachable: prev[conn.id]?.reachable ?? null };
        }
        return next;
      });

      Promise.all(
        lanSaved.map(async (conn) => {
          const hit = await probeLanEndpoint(
            conn.host,
            conn.port,
            1200,
            ctrl.signal,
            conn.protocol
          );
          if (!ctrl.signal.aborted) {
            setSavedReachability((prev) => ({
              ...prev,
              [conn.id]: {
                checking: false,
                reachable: Boolean(hit),
                latencyMs: hit?.latencyMs,
              },
            }));
          }
        })
      );
    }

    try {
      await scanLocalWifiNetwork({
        savedConnections: currentNetworks,
        signal: ctrl.signal,
        onProgress: (progress) => {
          if (!ctrl.signal.aborted) {
            setLanScanProgress(progress);
          }
        },
        onFound: (foundHost) => {
          if (!ctrl.signal.aborted) {
            setDiscoveredLanHosts((prev) => {
              let base = prev;
              if (foundHost.shareAvailable !== false) {
                base = prev.filter((item) => item.id !== `${foundHost.host}:0`);
              } else if (
                prev.some(
                  (item) =>
                    item.host === foundHost.host && item.shareAvailable !== false
                )
              ) {
                return prev;
              }
              const idx = base.findIndex((item) => item.id === foundHost.id);
              if (idx >= 0) {
                const next = [...base];
                next[idx] = foundHost;
                return next;
              }
              return [...base, foundHost];
            });
          }
        },
      });
    } finally {
      if (!ctrl.signal.aborted) {
        setLanScanning(false);
      }
    }
  }, []);

  useEffect(() => {
    if (isNativeAndroidDevice() || isElectronDesktop()) {
      void startWifiShareServer(8765).catch(() => {});
    }
    return () => {
      lanScanAbortRef.current?.abort();
    };
  }, []);

  const lastAutoLanScanAtRef = useRef(0);

  useEffect(() => {
    const isNetworkHome = activeTab === 'network' && browseView.kind === 'home';
    if (isNetworkHome && (isNativeAndroidDevice() || isElectronDesktop())) {
      void startWifiShareServer(8765).catch(() => {});
    }
  }, [activeTab, browseView.kind]);

  useEffect(() => {
    const unsubscribe = initGoogleAuth(
      (user, token) => {
        setGoogleUser(user);
        setGoogleToken(token);
        setNeedsGoogleAuth(false);
      },
      () => {
        setNeedsGoogleAuth(true);
      }
    );

    return () => unsubscribe();
  }, []);

  const loadDriveDocs = useCallback(async (token: string) => {
    setLoadingGoogleDocs(true);
    setGoogleError(null);
    try {
      const items = await listGoogleDriveDocuments(token);
      setGoogleDocs(items);
    } catch (err) {
      setGoogleError(
        err instanceof Error
          ? err.message
          : 'Impossible de charger les documents Google.'
      );
    } finally {
      setLoadingGoogleDocs(false);
    }
  }, []);

  const handleQuickGoogleTokenConnect = async (rawToken: string): Promise<boolean> => {
    const clean = rawToken.trim();
    if (!clean) {
      setGoogleError('Collez un jeton d’accès OAuth Google valide.');
      return false;
    }
    setIsLoggingInGoogle(true);
    setGoogleError(null);
    try {
      const session = await setGoogleSession(clean);
      setGoogleUser(session.user);
      setGoogleToken(session.accessToken);
      setNeedsGoogleAuth(false);
      setQuickGoogleTokenInput('');
      await loadDriveDocs(session.accessToken);
      notify('Connecté à Google Docs & Drive.');
      return true;
    } catch (err) {
      setGoogleError(
        err instanceof Error ? err.message : 'Jeton Google invalide ou expiré.'
      );
      return false;
    } finally {
      setIsLoggingInGoogle(false);
    }
  };

  const handleGoogleLogout = async () => {
    await googleLogout();
    setGoogleUser(null);
    setGoogleToken(null);
    setGoogleDocs([]);
    setNeedsGoogleAuth(true);
    notify('Déconnecté de Google.');
  };

  const currentFolderIdForActions = useMemo(() => {
    if (browseView.kind === 'folder') return browseView.folderId;
    if (browseView.kind === 'category' && browseView.category === 'apps') {
      return ROOT_IDS.APPS;
    }
    return ROOT_IDS.DOCUMENTS;
  }, [browseView]);

  const clearSelection = useCallback(() => {
    setSelectionMode(false);
    setSelectedIds(new Set());
    setDesktopSelectionMode(false);
    setSelectedDesktopPaths(new Set());
    setMobileSelectionMode(false);
    setSelectedMobileKeys(new Set());
    lastDesktopSelectedIndexRef.current = null;
    lastPivotSelectedIndexRef.current = null;
  }, []);

  const isSelectableAudioEntry = useCallback((entry: FileEntry | null | undefined): entry is FileEntry => {
    if (!entry || entry.trashed || entry.kind === 'folder') return false;
    if (entry.kind === 'audio') return true;
    if (detectKindFromFilename(entry.name, entry.mimeType) === 'audio') return true;
    return /\.(mp3|wav|flac|m4a|aac|ogg|opus|wma|aiff?|alac)$/i.test(entry.name);
  }, []);

  const openAudioEntriesInEditor = useCallback(
    (entries: FileEntry[]) => {
      const seen = new Set<string>();
      const audioOnly: FileEntry[] = [];
      for (const entry of entries) {
        if (!isSelectableAudioEntry(entry) || seen.has(entry.id)) continue;
        seen.add(entry.id);
        audioOnly.push(entry);
      }
      if (audioOnly.length === 0) return;
      clearSelection();
      if (audioOnly.length === 1) {
        setEditingAudioEntries([]);
        setEditingAudioEntry(audioOnly[0]);
      } else {
        setEditingAudioEntry(null);
        setEditingAudioEntries(audioOnly);
      }
      setActiveTab('audio_edit');
      setBrowseView({ kind: 'home' });
    },
    [clearSelection, isSelectableAudioEntry]
  );

  const openAudioEntryInAudition = useCallback(
    (entry: FileEntry) => {
      if (!isSelectableAudioEntry(entry)) return;
      clearSelection();
      const normalized: FileEntry =
        entry.id.startsWith('mobile-fs::') && !entry.source
          ? { ...entry, source: 'android-device' }
          : entry;
      setAuditionEntry(normalized);
      setActiveTab('audition');
      setBrowseView({ kind: 'home' });
    },
    [clearSelection, isSelectableAudioEntry]
  );

  useEffect(() => {
    clearSelection();
    setContextMenuState(null);
    setPhotoFolderFilter('ALL');
  }, [activeTab, browseView, searchQuery, clearSelection]);

  const toggleSelectItem = useCallback((id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const toggleDesktopSelect = useCallback(
    (pathStr: string, index?: number, orderedPaths?: string[], shiftKey = false) => {
      setDesktopSelectionMode(true);
      setSelectedDesktopPaths((prev) => {
        const next = new Set(prev);
        if (
          shiftKey &&
          typeof index === 'number' &&
          orderedPaths &&
          lastDesktopSelectedIndexRef.current !== null
        ) {
          const start = Math.min(lastDesktopSelectedIndexRef.current, index);
          const end = Math.max(lastDesktopSelectedIndexRef.current, index);
          for (let i = start; i <= end; i += 1) {
            if (orderedPaths[i]) next.add(orderedPaths[i]);
          }
          return next;
        }
        if (next.has(pathStr)) next.delete(pathStr);
        else next.add(pathStr);
        if (typeof index === 'number') lastDesktopSelectedIndexRef.current = index;
        return next;
      });
    },
    []
  );

  const toggleMobileSelect = useCallback((key: string) => {
    setMobileSelectionMode(true);
    setSelectedMobileKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  const handleOpenFile = useCallback(async (entry: FileEntry) => {
    try {
      if (entry.kind === 'folder') {
        setBrowseView({ kind: 'folder', folderId: entry.id, title: entry.name });
        return;
      }
      const isMediaEntry =
        entry.kind === 'image' || entry.kind === 'video' || entry.kind === 'audio';
      const nativeUrl = getNativeMediaUrl(entry);
      // Fast-path: stream media directly without loading gigabytes into RAM (prevents OOM crashes during transfers)
      if (nativeUrl && (entry.kind === 'video' || entry.kind === 'audio' || (entry.kind === 'image' && entry.size > 8 * 1024 * 1024))) {
        recordRecentActivity(entry);
        setActivePreview({ entry, bytes: new Uint8Array(0), previewUrl: nativeUrl });
        return;
      }

      const transferInProgress = hasActiveTransfers();
      let bytes = await getFileBlob(entry.id).catch(() => null);
      if (!bytes && entry.source === 'desktop-device' && entry.devicePath && isElectronDesktop() && !transferInProgress) {
        try {
          const existing = await statDesktopPaths([entry.devicePath]);
          if (existing.length === 0) {
            markEntriesUnavailable([entry.id]);
            await removeSyncedEntriesByDevicePaths({
              paths: [entry.devicePath],
              source: 'desktop-device',
            }).catch(() => {});
            void refreshData();
            notify('Ce fichier n’est plus disponible sur l’appareil.');
            return;
          }
        } catch {
          // Ignore transient stat errors
        }
      } else if (!bytes && entry.source === 'android-device' && isNativeAndroidDevice() && !transferInProgress) {
        try {
          const missingIds = await checkAndroidFilesExist([
            { id: entry.id, path: entry.devicePath, uri: entry.deviceUri },
          ]);
          if (missingIds.includes(entry.id)) {
            markEntriesUnavailable([entry.id]);
            await removeEntriesByIds([entry.id]).catch(() => {});
            void refreshData();
            notify('Ce fichier n’est plus disponible sur l’appareil.');
            return;
          }
        } catch {
          // Ignore transient check errors
        }
      }
      if (!bytes && nativeUrl && isMediaEntry) {
        bytes = new Uint8Array(0);
      }
      if (!bytes) {
        if (transferInProgress) {
          notify('Ce fichier est en cours de transfert ou temporairement occupé. Réessayez dans un instant.');
          return;
        }
        markEntriesUnavailable([entry.id]);
        if (!entry.isSystem) {
          await removeEntriesByIds([entry.id]).catch(() => {});
          void refreshData();
        }
        notify('Ce fichier n’est plus disponible sur l’appareil.');
        return;
      }
      recordRecentActivity(entry);
      if (entry.kind === 'pdf') {
        setActivePdf({ entry, bytes });
      } else if (entry.kind === 'word') {
        const html = await parseWordDocumentToHtml(bytes, entry.name);
        setActiveDoc({
          target: {
            source: 'local',
            fileId: entry.id,
            name: entry.name,
            parentId: entry.parentId || ROOT_IDS.DOCUMENTS,
          },
          initialHtml: html,
        });
      } else {
        setActivePreview({ entry, bytes, previewUrl: nativeUrl || undefined });
      }
    } catch (err) {
      console.error('handleOpenFile failed:', err);
      notify(
        err instanceof Error
          ? err.message
          : 'Impossible d’ouvrir ce fichier pour le moment.'
      );
    }
  }, [markEntriesUnavailable, notify, recordRecentActivity, refreshData]);

  const clearHoldTimer = useCallback(() => {
    if (holdTimerRef.current !== null) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    holdStartPosRef.current = null;
  }, []);

  const isHoldPreviewable = (entry: FileEntry) =>
    entry.kind === 'image' || entry.kind === 'video' || entry.kind === 'audio';

  const getMediaHoldProps = useCallback(
    (entry: FileEntry) => {
      if (!isHoldPreviewable(entry) || selectionMode) {
        return {};
      }
      return {
        onContextMenu: (e: React.MouseEvent) => {
          if (e.button === 2) return;
          e.preventDefault();
        },
        onPointerDown: (e: React.PointerEvent) => {
          if (e.pointerType === 'mouse') return;
          clearHoldTimer();
          holdTriggeredRef.current = false;
          holdStartPosRef.current = { x: e.clientX, y: e.clientY };
          preloadedHoldBytesRef.current = null;
          const nativeMediaUrl = getNativeMediaUrl(entry);
          const shouldPreloadBlob =
            !nativeMediaUrl &&
            entry.size <= 12 * 1024 * 1024 &&
            !hasActiveTransfers();

          if (shouldPreloadBlob) {
            getFileBlob(entry.id)
              .then((b) => {
                if (b) preloadedHoldBytesRef.current = { id: entry.id, bytes: b };
              })
              .catch(() => {});
          }

          holdTimerRef.current = window.setTimeout(async () => {
            holdTimerRef.current = null;
            holdTriggeredRef.current = true;
            try {
              if (nativeMediaUrl) {
                setHoldPreview({ entry, bytes: new Uint8Array(0) });
                return;
              }
              const cached =
                preloadedHoldBytesRef.current?.id === entry.id
                  ? preloadedHoldBytesRef.current.bytes
                  : entry.size <= 25 * 1024 * 1024
                  ? await getFileBlob(entry.id).catch(() => null)
                  : null;
              if (cached) {
                setHoldPreview({ entry, bytes: cached });
              }
            } catch {
              // Ignore hold preview failure
            }
          }, 320);
        },
        onPointerMove: (e: React.PointerEvent) => {
          if (!holdStartPosRef.current) return;
          const dist = Math.hypot(
            e.clientX - holdStartPosRef.current.x,
            e.clientY - holdStartPosRef.current.y
          );
          if (dist > 10) {
            clearHoldTimer();
          }
        },
        onPointerUp: () => {
          clearHoldTimer();
        },
        onPointerCancel: () => {
          clearHoldTimer();
        },
      };
    },
    [clearHoldTimer, selectionMode]
  );

  const handleItemClick = useCallback(
    (
      entry: FileEntry,
      e?: React.MouseEvent,
      index?: number,
      orderedIds?: string[]
    ) => {
      if (holdTriggeredRef.current) {
        holdTriggeredRef.current = false;
        return;
      }
      if ((e?.ctrlKey || e?.metaKey || e?.shiftKey) && !entry.isSystem) {
        setSelectionMode(true);
        if (
          e.shiftKey &&
          typeof index === 'number' &&
          orderedIds &&
          lastPivotSelectedIndexRef.current !== null
        ) {
          const start = Math.min(lastPivotSelectedIndexRef.current, index);
          const end = Math.max(lastPivotSelectedIndexRef.current, index);
          const selectableSet = new Set(
            files.filter((i) => !i.isSystem).map((i) => i.id)
          );
          setSelectedIds((prev) => {
            const next = new Set(prev);
            for (let i = start; i <= end; i += 1) {
              const id = orderedIds[i];
              if (id && selectableSet.has(id)) next.add(id);
            }
            return next;
          });
        } else {
          toggleSelectItem(entry.id);
          if (typeof index === 'number') {
            lastPivotSelectedIndexRef.current = index;
          }
        }
        return;
      }
      if (selectionMode) {
        if (!entry.isSystem) {
          if (
            e?.shiftKey &&
            typeof index === 'number' &&
            orderedIds &&
            lastPivotSelectedIndexRef.current !== null
          ) {
            const start = Math.min(lastPivotSelectedIndexRef.current, index);
            const end = Math.max(lastPivotSelectedIndexRef.current, index);
            const selectableSet = new Set(
              files.filter((i) => !i.isSystem).map((i) => i.id)
            );
            setSelectedIds((prev) => {
              const next = new Set(prev);
              for (let i = start; i <= end; i += 1) {
                const id = orderedIds[i];
                if (id && selectableSet.has(id)) next.add(id);
              }
              return next;
            });
          } else {
            toggleSelectItem(entry.id);
            if (typeof index === 'number') {
              lastPivotSelectedIndexRef.current = index;
            }
          }
        }
        return;
      }
      handleOpenFile(entry);
    },
    [files, handleOpenFile, selectionMode, toggleSelectItem]
  );

  const handleOpenGoogleDriveItem = async (item: GoogleDriveDocItem) => {
    const token = googleToken || getGoogleAccessToken();
    if (!token) {
      setNeedsGoogleAuth(true);
      return;
    }
    try {
      notify(`Ouverture de ${item.name}...`);
      if (item.kind === 'google-doc') {
        const docData = await loadGoogleDocContent(item.id, token);
        setActiveDoc({
          target: {
            source: 'google-doc',
            documentId: item.id,
            name: docData.title,
          },
          initialHtml: docData.html,
        });
      } else {
        const bytes = await downloadDriveWordFile(item.id, token);
        const html = await parseWordDocumentToHtml(bytes, item.name);
        const savedCopy = await saveNewFile({
          name: item.name,
          parentId: ROOT_IDS.DOCUMENTS,
          mimeType: item.mimeType,
          kind: 'word',
          data: bytes,
        });
        await refreshData();
        setActiveDoc({
          target: {
            source: 'local',
            fileId: savedCopy.id,
            name: savedCopy.name,
            parentId: ROOT_IDS.DOCUMENTS,
          },
          initialHtml: html,
        });
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erreur d’ouverture Google Docs.');
    }
  };

  const handleImportFilesChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const selected = e.target.files;
    if (!selected || selected.length === 0) return;
    let count = 0;
    for (const file of Array.from(selected)) {
      const buf = await file.arrayBuffer();
      await saveNewFile({
        name: file.name,
        parentId: currentFolderIdForActions,
        mimeType: file.type,
        data: new Uint8Array(buf),
      });
      count += 1;
    }
    e.target.value = '';
    await refreshData();
    notify(`${count} fichier${count > 1 ? 's' : ''} importé${count > 1 ? 's' : ''}.`);
  };

  const handleCreateBlankPdf = () => {
    setPromptInput('Nouveau_Document.pdf');
    setPromptDialog({
      title: 'Créer un nouveau PDF',
      placeholder: 'Nom du document (ex. Attestation.pdf)',
      initialValue: 'Nouveau_Document.pdf',
      confirmLabel: 'Créer et ouvrir',
      onConfirm: async (val) => {
        const clean = val.trim() || 'Nouveau_Document';
        const fileName = clean.toLowerCase().endsWith('.pdf') ? clean : `${clean}.pdf`;
        const bytes = await createBlankDocumentPdf(fileName.replace(/\.pdf$/i, ''));
        const created = await saveNewFile({
          name: fileName,
          parentId: currentFolderIdForActions,
          mimeType: 'application/pdf',
          kind: 'pdf',
          data: bytes,
        });
        await refreshData();
        setActivePdf({ entry: created, bytes });
      },
    });
  };

  const handleCreateBlankWordDoc = () => {
    setPromptInput('Nouveau_Document.docx');
    setPromptDialog({
      title: 'Créer un document Word (.docx)',
      placeholder: 'Nom du document (ex. Note.docx)',
      initialValue: 'Nouveau_Document.docx',
      confirmLabel: 'Créer et éditer',
      onConfirm: async (val) => {
        const clean = val.trim() || 'Nouveau_Document';
        const fileName = clean.toLowerCase().endsWith('.docx') ? clean : `${clean}.docx`;
        const title = fileName.replace(/\.docx$/i, '');
        const initialHtml = `<h1>${title}</h1><p>Commencez à rédiger votre document ici...</p>`;
        const bytes = await htmlToDocxBytes(initialHtml);
        const created = await saveNewFile({
          name: fileName,
          parentId: currentFolderIdForActions,
          mimeType:
            'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          kind: 'word',
          data: bytes,
        });
        await refreshData();
        setActiveDoc({
          target: {
            source: 'local',
            fileId: created.id,
            name: created.name,
            parentId: currentFolderIdForActions,
          },
          initialHtml,
        });
      },
    });
  };

  const handleCreateNewGoogleDoc = () => {
    setPromptInput('Document Pivot');
    setPromptDialog({
      title: 'Nouveau document Google Docs',
      placeholder: 'Titre du Google Doc',
      initialValue: 'Document Pivot',
      confirmLabel: 'Créer sur Google Docs',
      onConfirm: async (val) => {
        const activeTok = getGoogleAccessToken() || googleToken;
        if (!activeTok) {
          setNeedsGoogleAuth(true);
          setActiveTab('local');
          setBrowseView({
            kind: 'category',
            category: 'google_docs',
            title: 'Google Docs',
          });
          notify('Connectez votre compte Google pour créer un Google Doc.');
          return;
        }
        const initialHtml = `<h1>${val.trim() || 'Document Pivot'}</h1><p>Créé depuis Pivot.</p>`;
        const created = await createGoogleDoc(val.trim(), initialHtml, activeTok);
        await loadDriveDocs(activeTok);
        setActiveDoc({
          target: {
            source: 'google-doc',
            documentId: created.documentId,
            name: created.title,
          },
          initialHtml,
        });
      },
    });
  };

  const handleCreateFolder = () => {
    setPromptInput('Nouveau dossier');
    setPromptDialog({
      title: 'Nouveau dossier',
      placeholder: 'Nom du dossier',
      initialValue: 'Nouveau dossier',
      confirmLabel: 'Créer',
      onConfirm: async (val) => {
        const targetParent =
          browseView.kind === 'folder' ? browseView.folderId : ROOT_IDS.PRIMARY;
        await createFolder(val, targetParent);
        await refreshData();
        notify('Dossier créé.');
      },
    });
  };

  const handleRenameEntry = (entry: FileEntry) => {
    const currentName = entry.name || '';
    setPromptInput(currentName);
    setPromptDialog({
      title: 'Renommer l’élément',
      placeholder: 'Nouveau nom',
      initialValue: currentName,
      confirmLabel: 'Renommer',
      onConfirm: async (val) => {
        const clean = val
          .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ')
          .replace(/\s+/g, ' ')
          .trim()
          .replace(/\.+$/g, '')
          .trim();
        if (!clean || clean === '.' || clean === '..') {
          notify('Nom de fichier invalide.');
          return;
        }
        if (clean === entry.name) return;
        if (activePreview?.entry.id === entry.id) {
          setActivePreview(null);
        }
        if (holdPreview?.entry.id === entry.id) {
          setHoldPreview(null);
        }
        try {
          const updated = await renameFileEntry(entry.id, clean);
          if (!updated) {
            notify('Élément introuvable pour le renommage.');
            return;
          }
          recordRecentActivity(updated);
          await refreshData();
          notify('Élément renommé.');
        } catch (err) {
          notify(
            err instanceof Error && err.message
              ? err.message
              : 'Impossible de renommer cet élément.'
          );
        }
      },
    });
  };

  const handleDirectDelete = useCallback(
    async (ids: string[], options: { forceAdmin?: boolean } = {}) => {
      if (ids.length === 0) return;
      const desktopFsIds = ids.filter((id) => id.startsWith('desktop-fs::'));
      const normalIds = ids.filter((id) => !id.startsWith('desktop-fs::'));

      let deletedTotal = 0;
      let needsAllFilesAccess = false;
      let deviceSyncFailures = 0;
      const deleteErrors: string[] = [];
      const deletedDesktopIds = new Set<string>();

      for (const dId of desktopFsIds) {
        const rawPath = dId.slice('desktop-fs::'.length);
        if (!rawPath) continue;
        try {
          await deleteDesktopPath(rawPath, false, options);
          deletedTotal += 1;
          deletedDesktopIds.add(dId);
        } catch (err) {
          deviceSyncFailures += 1;
          if (err instanceof Error && err.message) deleteErrors.push(err.message);
        }
      }

      if (deletedDesktopIds.size > 0) {
        setImportedDesktopAudio((previous) =>
          previous.filter((entry) => !deletedDesktopIds.has(entry.id))
        );
      }

      if (normalIds.length > 0) {
        const res = await permanentlyDeleteMultipleFiles(normalIds, {
          syncToDevice: true,
        });
        deletedTotal += res.deletedCount;
        deviceSyncFailures += res.deviceSyncFailures;
        needsAllFilesAccess = res.needsAllFilesAccess;
      }

      clearSelection();
      await refreshData();
      if (needsAllFilesAccess && isNativeAndroidDevice()) {
        notify(
          'Activez « Autoriser l’accès pour gérer tous les fichiers » une seule fois pour supprimer sans confirmation.'
        );
        void runDeviceSync({ requestPermission: true, openAllFilesSettings: true });
      } else if (deviceSyncFailures > 0) {
        notify(
          `${deletedTotal} supprimé(s) (${deviceSyncFailures} échec(s)). ${
            deleteErrors[0] || 'Vérifiez les droits d’accès au fichier.'
          }`
        );
      } else {
        notify(`${deletedTotal} élément(s) supprimé(s).`);
      }
    },
    [clearSelection, notify, refreshData, runDeviceSync]
  );

  const desktopImageEntries = useMemo(
    () =>
      files.filter(
        (entry) =>
          entry.id.startsWith('desktop-fs::') &&
          !entry.trashed &&
          entry.kind === 'image' &&
          !isCrucialDeviceOrSystemFile(entry)
      ),
    [files]
  );

  const handleClearDesktopImages = useCallback(async () => {
    if (desktopImageEntries.length === 0 || isClearingDesktopImages) return;
    setIsClearingDesktopImages(true);
    setClearImagesConfirmOpen(false);

    let movedToTrash = 0;
    let failed = 0;
    let firstError = '';
    try {
      for (const entry of desktopImageEntries) {
        const path = entry.id.slice('desktop-fs::'.length);
        if (!path) continue;
        try {
          await deleteDesktopPath(path, false, { forceAdmin: true });
          movedToTrash += 1;
        } catch (err) {
          failed += 1;
          if (!firstError && err instanceof Error) firstError = err.message;
        }
      }

      await refreshData();
      if (failed > 0) {
        notify(
          `${movedToTrash} image(s) déplacée(s) vers la Corbeille Windows; ${failed} échec(s). ${
            firstError || ''
          }`
        );
      } else {
        notify(`${movedToTrash} image(s) déplacée(s) vers la Corbeille Windows.`);
      }
    } finally {
      setIsClearingDesktopImages(false);
    }
  }, [deleteDesktopPath, desktopImageEntries, isClearingDesktopImages, notify, refreshData]);

  const handleCloudAccountRefresh = useCallback((updated: CloudAccount) => {
    const next = saveCloudAccount(updated);
    setCloudAccounts(next);
    setActiveCloudBrowser((prev) =>
      prev && prev.id === updated.id ? updated : prev
    );
  }, []);
  handleCloudAccountRefreshRef.current = handleCloudAccountRefresh;

  const handleOpenMoveModal = useCallback(
    (
      items: FileEntry[],
      preferredTab?: 'mobile' | 'pivot' | 'servers' | 'desktop',
      preferredMode: 'copy' | 'move' = 'copy'
    ) => {
      const movable = items.filter((item) => !item.isSystem && !item.trashed);
      if (movable.length === 0) return;
      if (isElectronDesktop()) {
        void listDesktopDrives(true)
          .then((drv) => setDesktopDrives(drv))
          .catch(() => {});
      }
      setMoveModalDefaultTab(preferredTab);
      setMoveModalDefaultMode(preferredMode);
      setMoveModalItems(movable);
    },
    []
  );

  const prepareAudioEntriesForDrag = useCallback(
    (entries: FileEntry[]) => {
      if (!isElectronDesktop()) return;
      const pivotIds = entries
        .filter(
          (entry) =>
            !(entry.source === 'desktop-device' && entry.devicePath) &&
            filesRef.current.some((file) => file.id === entry.id)
        )
        .map((entry) => entry.id);
      if (pivotIds.length > 0) {
        void prestagePivotEntriesForDrag(pivotIds);
      }
    },
    [prestagePivotEntriesForDrag]
  );

  const startAudioEntriesDrag = useCallback(
    (event: React.DragEvent, entries: FileEntry[]) => {
      if (!isElectronDesktop() || !window.pivotDesktop?.startNativeDrag) return;
      const nativePaths = entries
        .filter((entry) => entry.source === 'desktop-device' && entry.devicePath)
        .map((entry) => entry.devicePath!)
        .filter((path) => !/^mtp:\/\//i.test(path));
      const pivotIds = entries
        .filter(
          (entry) =>
            !(entry.source === 'desktop-device' && entry.devicePath) &&
            filesRef.current.some((file) => file.id === entry.id)
        )
        .map((entry) => entry.id);
      const stagedPaths =
        pivotIds.length > 0 ? resolveImmediateDiskPathsForPivot(pivotIds) : [];
      if (stagedPaths) nativePaths.push(...stagedPaths);
      const uniquePaths = Array.from(new Set(nativePaths));
      if (uniquePaths.length === 0) return;

      event.preventDefault();
      event.dataTransfer.effectAllowed = 'copy';
      setNativeOutboundDragActive(true);
      const started = window.pivotDesktop.startNativeDrag(uniquePaths);
      if (!started) {
        setNativeOutboundDragActive(false);
        notify('Impossible de préparer le glisser-déposer des pistes audio.');
      }
    },
    [notify, resolveImmediateDiskPathsForPivot]
  );

  const handleConfirmMove = useCallback(
    async (destination: MoveDestination): Promise<string | void> => {
      if (!moveModalItems || moveModalItems.length === 0) return;
      const itemsSnapshot = [...moveModalItems];
      const hasMobileFs = itemsSnapshot.some(
        (i) => i.id.startsWith('mobile-fs::') || i.id.startsWith('mobile-dir::')
      );
      const hasDesktopFs = itemsSnapshot.some((i) => i.id.startsWith('desktop-fs::'));
      const currentFilesSnapshot = [...files];
      const mobileFolderSnapshot = mobileFolderState;
      const desktopDriveSnapshot = desktopDriveState;

      const effectiveMode: 'copy' | 'move' =
        destination.mode ??
        (destination.kind === 'lan-server' || destination.kind === 'cloud-account'
          ? destination.deleteSource
            ? 'move'
            : 'copy'
          : moveModalDefaultMode);
      const shouldDeleteSource = effectiveMode === 'move';

      const destLabel =
        destination.kind === 'lan-server'
          ? destination.connection.name
          : destination.kind === 'cloud-account'
          ? destination.account.name
          : destination.kind === 'android-path'
          ? destination.folderName
          : destination.kind === 'desktop-path'
          ? destination.driveLabel
          : files.find((f) => f.id === destination.folderId)?.name || 'dossier Pivot';

      const conflictCheck = await askConflictActionIfNeeded({
        items: itemsSnapshot.map((it) => ({
          name: it.name,
          isDirectory: it.kind === 'folder',
          id: it.id,
          sourcePath:
            it.devicePath ||
            (it.id.startsWith('desktop-fs::') ? it.id.slice('desktop-fs::'.length) : undefined),
        })),
        destination:
          destination.kind === 'lan-server'
            ? {
                kind: 'lan-server',
                connection: destination.connection,
                subPath: destination.subPath,
                label: destLabel,
              }
            : destination.kind === 'cloud-account'
            ? {
                kind: 'cloud-account',
                account: destination.account,
                folderPathOrId: destination.folderPathOrId,
                label: destLabel,
              }
            : destination.kind === 'android-path'
            ? { kind: 'android-path', dirPath: destination.dirPath, label: destLabel }
            : destination.kind === 'desktop-path'
            ? { kind: 'desktop-path', dirPath: destination.dirPath, label: destLabel }
            : { kind: 'pivot-folder', folderId: destination.folderId, label: destLabel },
        mode: effectiveMode,
      });
      if (conflictCheck.resolution === 'cancel') return;
      const resolvedConflictAction: 'overwrite' | 'keep-both' | 'skip' | undefined =
        conflictCheck.resolution === 'proceed' ? undefined : conflictCheck.resolution;
      const filteredItemsSnapshot =
        resolvedConflictAction === 'skip'
          ? itemsSnapshot.filter((it) => !conflictCheck.conflictNames.has(it.name.toLowerCase()))
          : itemsSnapshot;
      if (filteredItemsSnapshot.length === 0) {
        notify('Transfert annulé : tous les éléments existaient déjà.');
        return;
      }

      const transferTitle =
        filteredItemsSnapshot.length === 1
          ? `${shouldDeleteSource ? 'Déplacement' : 'Copie'} de « ${filteredItemsSnapshot[0].name} »`
          : `${shouldDeleteSource ? 'Déplacement' : 'Copie'} de ${filteredItemsSnapshot.length} éléments`;

      clearSelection();

      const { taskId } = startBackgroundTransfer({
        title: transferTitle,
        destinationLabel: destLabel,
        totalItems: Math.max(1, filteredItemsSnapshot.length),
        run: async (reporter) => {
          let movedCount = 0;
          let failedCount = 0;
          let needsAllFilesAccess = false;
          let lastErrorMessage: string | null = null;

          const countDesktopTree = async (
            dirPath: string,
            isDir: boolean,
            size: number
          ): Promise<{ items: number; bytes: number }> => {
            if (!isDir) return { items: 1, bytes: size || 0 };
            const listing = await listDesktopDirectory(dirPath).catch(() => ({
              items: [] as DesktopFsItem[],
            }));
            let itemsSum = 1;
            let bytesSum = 0;
            for (const ch of listing.items || []) {
              const sub = await countDesktopTree(ch.path, ch.isDirectory, ch.size);
              itemsSum += sub.items;
              bytesSum += sub.bytes;
            }
            return { items: itemsSum, bytes: bytesSum };
          };

          const countMobileDirTree = async (
            entry: FileEntry
          ): Promise<{ items: number; bytes: number }> => {
            if (entry.kind !== 'folder') return { items: 1, bytes: entry.size || 0 };
            const rawKey = entry.id.slice('mobile-dir::'.length);
            const isSaf = Boolean(
              (entry.deviceUri && entry.deviceUri.startsWith('content://')) ||
                entry.safTreeUri ||
                mobileFolderSnapshot?.safTreeUri
            );
            const listing = await listMobileDirectoryContents({
              dirPath: isSaf ? undefined : entry.devicePath || rawKey,
              safTreeUri: entry.safTreeUri || mobileFolderSnapshot?.safTreeUri,
              documentId: entry.documentId || (isSaf ? rawKey : undefined),
            }).catch(() => ({ directories: [], files: [] }));
            let itemsSum = 1;
            let bytesSum = 0;
            for (const subDir of listing.directories || []) {
              const sub = await countMobileDirTree({
                id: `mobile-dir::${subDir.path || subDir.documentId}`,
                name: subDir.name,
                parentId: null,
                kind: 'folder',
                size: 0,
                mimeType: 'inode/directory',
                createdAt: Date.now(),
                modifiedAt: Date.now(),
                trashed: false,
                devicePath: subDir.path,
                deviceUri: subDir.uri,
                safTreeUri:
                  subDir.safTreeUri ||
                  entry.safTreeUri ||
                  mobileFolderSnapshot?.safTreeUri,
                documentId: subDir.documentId,
              });
              itemsSum += sub.items;
              bytesSum += sub.bytes;
            }
            for (const f of listing.files || []) {
              itemsSum += 1;
              bytesSum += f.size || 0;
            }
            return { items: itemsSum, bytes: bytesSum };
          };

          const countPivotEntryTree = (
            entry: FileEntry
          ): { items: number; bytes: number } => {
            if (entry.kind !== 'folder') return { items: 1, bytes: entry.size || 0 };
            const children = currentFilesSnapshot.filter(
              (f) => !f.trashed && f.parentId === entry.id
            );
            let itemsSum = 1;
            let bytesSum = 0;
            for (const ch of children) {
              const sub = countPivotEntryTree(ch);
              itemsSum += sub.items;
              bytesSum += sub.bytes;
            }
            return { items: itemsSum, bytes: bytesSum };
          };

          const countSingleItem = async (
            item: FileEntry
          ): Promise<{ items: number; bytes: number }> => {
            if (item.id.startsWith('desktop-fs::')) {
              const p = item.devicePath || item.id.slice('desktop-fs::'.length);
              return countDesktopTree(p, item.kind === 'folder', item.size);
            }
            if (item.id.startsWith('mobile-dir::')) {
              return countMobileDirTree(item);
            }
            if (item.id.startsWith('mobile-fs::')) {
              return { items: 1, bytes: item.size || 0 };
            }
            return countPivotEntryTree(item);
          };

          const preCounts = new Map<string, { items: number; bytes: number }>();
          try {
            let totalItemsCount = 0;
            let totalBytesCount = 0;
            for (const item of itemsSnapshot) {
              const c = await countSingleItem(item);
              preCounts.set(item.id, c);
              totalItemsCount += c.items;
              totalBytesCount += c.bytes;
            }
            reporter.setTotals(Math.max(1, totalItemsCount), totalBytesCount);
          } catch {
            // Keep baseline totals
          }

          const importDesktopFsRecursiveToPivotOrAndroid = async (
            srcPath: string,
            name: string,
            isDirectory: boolean,
            mimeType: string,
            dest: MoveDestination
          ) => {
            if (isDirectory) {
              reporter.setCurrentItem(name);
              let nextDest = dest;
              if (dest.kind === 'pivot-folder') {
                const createdFolder = await createFolder(name, dest.folderId);
                nextDest = {
                  kind: 'pivot-folder',
                  folderId: createdFolder.id,
                  mode: effectiveMode,
                };
              } else if (dest.kind === 'android-path' && isNativeAndroidDevice()) {
                const created = await PivotDeviceSync.createDeviceDirectory({
                  parentPath: dest.dirPath,
                  name,
                });
                nextDest = {
                  kind: 'android-path',
                  dirPath: created.path || `${dest.dirPath.replace(/\/+$/, '')}/${name}`,
                  folderName: name,
                  pivotParentId: dest.pivotParentId,
                  mode: effectiveMode,
                };
              }
              const listing = await listDesktopDirectory(srcPath);
              for (const child of listing.items) {
                await importDesktopFsRecursiveToPivotOrAndroid(
                  child.path,
                  child.name,
                  child.isDirectory,
                  child.mimeType,
                  nextDest
                );
              }
              if (shouldDeleteSource) {
                await deleteDesktopPath(srcPath, true);
              }
              reporter.advance({ items: 1, bytes: 0, currentItemName: name });
              return;
            }
            reporter.setCurrentItem(name);
            const bytes = await readDesktopFileBytes(srcPath);
            await saveBytesToDestination({
              name,
              bytes,
              mimeType,
              destination: dest,
            });
            if (shouldDeleteSource) {
              await deleteDesktopPath(srcPath, false);
            }
            reporter.advance({
              items: 1,
              bytes: bytes.byteLength,
              currentItemName: name,
            });
          };

          const importMobileEntryRecursiveToPivotOrDesktop = async (
            entry: FileEntry,
            dest: MoveDestination
          ) => {
            if (entry.kind === 'folder') {
              reporter.setCurrentItem(entry.name);
              let nextDest = dest;
              if (dest.kind === 'pivot-folder') {
                const createdFolder = await createFolder(entry.name, dest.folderId);
                nextDest = {
                  kind: 'pivot-folder',
                  folderId: createdFolder.id,
                  mode: effectiveMode,
                };
              } else if (dest.kind === 'desktop-path') {
                const nextDir = joinDesktopFsPath(dest.dirPath, entry.name);
                await createDesktopFolder(nextDir);
                nextDest = {
                  kind: 'desktop-path',
                  dirPath: nextDir,
                  driveLabel: entry.name,
                  mode: effectiveMode,
                };
              }
              const rawKey = entry.id.startsWith('mobile-dir::')
                ? entry.id.slice('mobile-dir::'.length)
                : '';
              const dirPath = entry.devicePath;
              const safUri = entry.deviceUri;
              const isSaf = Boolean(
                (safUri && safUri.startsWith('content://')) ||
                  entry.safTreeUri ||
                  mobileFolderSnapshot?.safTreeUri
              );
              const listing = await listMobileDirectoryContents({
                dirPath: isSaf ? undefined : dirPath || rawKey,
                safTreeUri: entry.safTreeUri || mobileFolderSnapshot?.safTreeUri,
                documentId: entry.documentId || (isSaf ? rawKey : undefined),
              });
              for (const subDir of listing.directories) {
                await importMobileEntryRecursiveToPivotOrDesktop(
                  {
                    id: `mobile-dir::${subDir.path || subDir.documentId}`,
                    name: subDir.name,
                    parentId: null,
                    kind: 'folder',
                    size: 0,
                    mimeType: 'inode/directory',
                    createdAt: Date.now(),
                    modifiedAt: Date.now(),
                    trashed: false,
                    devicePath: subDir.path,
                    deviceUri: subDir.uri,
                    safTreeUri:
                      subDir.safTreeUri ||
                      entry.safTreeUri ||
                      mobileFolderSnapshot?.safTreeUri,
                    documentId: subDir.documentId,
                  },
                  nextDest
                );
              }
              for (const f of listing.files) {
                await importMobileEntryRecursiveToPivotOrDesktop(
                  {
                    id: `mobile-fs::${f.path || f.uri}`,
                    name: f.name,
                    parentId: null,
                    kind: detectKindFromFilename(f.name, f.mimeType),
                    size: f.size,
                    mimeType: f.mimeType,
                    createdAt: f.modifiedAt,
                    modifiedAt: f.modifiedAt,
                    trashed: false,
                    devicePath: f.path,
                    deviceUri: f.uri,
                  },
                  nextDest
                );
              }
              if (shouldDeleteSource && (entry.devicePath || entry.deviceUri)) {
                const delRes = await deleteMobilePath({
                  path: entry.devicePath,
                  uri: entry.deviceUri,
                });
                if (delRes.needsAllFilesAccess) needsAllFilesAccess = true;
              }
              reporter.advance({
                items: 1,
                bytes: 0,
                currentItemName: entry.name,
              });
              return;
            }
            reporter.setCurrentItem(entry.name);
            const bytes = await readMobileFileBytes({
              path: entry.devicePath,
              uri: entry.deviceUri,
            });
            await saveBytesToDestination({
              name: entry.name,
              bytes,
              mimeType: entry.mimeType,
              destination: dest,
            });
            if (shouldDeleteSource && (entry.devicePath || entry.deviceUri)) {
              const delRes = await deleteMobilePath({
                path: entry.devicePath,
                uri: entry.deviceUri,
              });
              if (delRes.needsAllFilesAccess) needsAllFilesAccess = true;
            }
            reporter.advance({
              items: 1,
              bytes: bytes.byteLength,
              currentItemName: entry.name,
            });
          };

          if (
            destination.kind === 'lan-server' ||
            destination.kind === 'cloud-account'
          ) {
            const resolveRemoteUploadName = async (
              targetSubPathOrFolderId: string,
              desiredName: string
            ): Promise<string> => {
              if (!resolvedConflictAction || resolvedConflictAction === 'skip') {
                return desiredName;
              }
              const pickUniqueRemoteName = (existing: Set<string>, name: string): string => {
                if (!existing.has(name.toLowerCase())) return name;
                const dot = name.lastIndexOf('.');
                const stem = dot > 0 ? name.slice(0, dot) : name;
                const ext = dot > 0 ? name.slice(dot) : '';
                for (let i = 1; i < 500; i += 1) {
                  const candidate = `${stem} (${i})${ext}`;
                  if (!existing.has(candidate.toLowerCase())) return candidate;
                }
                return `${stem}_${Date.now()}${ext}`;
              };
              if (destination.kind === 'lan-server') {
                if (resolvedConflictAction !== 'keep-both') return desiredName;
                const listing = await browseWifiLanShare(
                  destination.connection.host,
                  destination.connection.port || 8765,
                  targetSubPathOrFolderId,
                  destination.connection.username,
                  destination.connection.password,
                  destination.connection.anonymous
                ).catch(() => []);
                const existing = new Set(listing.map((ent) => ent.name.toLowerCase()));
                return pickUniqueRemoteName(existing, desiredName);
              }
              const listing = await listCloudFolder(
                destination.account,
                targetSubPathOrFolderId,
                handleCloudAccountRefresh
              ).catch(() => []);
              if (resolvedConflictAction === 'overwrite') {
                const matching = listing.filter(
                  (ent) => !ent.isDirectory && ent.name.toLowerCase() === desiredName.toLowerCase()
                );
                for (const existingItem of matching) {
                  await deleteCloudRemoteItem(
                    destination.account,
                    existingItem,
                    handleCloudAccountRefresh
                  ).catch(() => {});
                }
                return desiredName;
              }
              const existing = new Set(listing.map((ent) => ent.name.toLowerCase()));
              return pickUniqueRemoteName(existing, desiredName);
            };

            const uploadSingleFileToServerOrCloud = async (
              item: FileEntry,
              targetSubPathOrFolderId: string
            ): Promise<number> => {
              const targetFileName = await resolveRemoteUploadName(
                targetSubPathOrFolderId,
                item.name
              );
              const uploadItem =
                targetFileName === item.name ? item : { ...item, name: targetFileName };
              reporter.setCurrentItem(targetFileName);
              if (item.id.startsWith('desktop-fs::')) {
                const desktopPath =
                  item.devicePath || item.id.slice('desktop-fs::'.length);
                let byteLen = item.size || 0;
                if (destination.kind === 'lan-server') {
                  await transferDeviceEntryToServer({
                    entry: { ...uploadItem, devicePath: desktopPath },
                    connection: destination.connection,
                    subPath: targetSubPathOrFolderId,
                  });
                } else {
                  const bytes = await readDesktopFileBytes(desktopPath);
                  byteLen = bytes.byteLength;
                  await uploadCloudFile(
                    destination.account,
                    targetSubPathOrFolderId,
                    targetFileName,
                    bytes,
                    item.mimeType || 'application/octet-stream',
                    handleCloudAccountRefresh
                  );
                }
                if (shouldDeleteSource) {
                  await deleteDesktopPath(desktopPath, false);
                }
                return byteLen;
              }

              if (item.id.startsWith('mobile-fs::')) {
                let byteLen = item.size || 0;
                if (destination.kind === 'lan-server') {
                  await transferDeviceEntryToServer({
                    entry: uploadItem,
                    connection: destination.connection,
                    subPath: targetSubPathOrFolderId,
                  });
                } else {
                  const bytes = await readMobileFileBytes({
                    path: item.devicePath,
                    uri: item.deviceUri,
                  });
                  byteLen = bytes.byteLength;
                  await uploadCloudFile(
                    destination.account,
                    targetSubPathOrFolderId,
                    targetFileName,
                    bytes,
                    item.mimeType || 'application/octet-stream',
                    handleCloudAccountRefresh
                  );
                }
                if (shouldDeleteSource) {
                  const delRes = await deleteMobilePath({
                    path: item.devicePath,
                    uri: item.deviceUri,
                  });
                  if (delRes.needsAllFilesAccess) {
                    needsAllFilesAccess = true;
                  }
                }
                return byteLen;
              }

              // Standard Pivot / synced FileEntry
              let byteLen = item.size || 0;
              if (destination.kind === 'lan-server') {
                await transferDeviceEntryToServer({
                  entry: uploadItem,
                  connection: destination.connection,
                  subPath: targetSubPathOrFolderId,
                });
              } else {
                let bytes: Uint8Array | null = null;
                if (
                  item.source === 'android-device' &&
                  (item.devicePath || item.deviceUri)
                ) {
                  bytes = await readMobileFileBytes({
                    path: item.devicePath,
                    uri: item.deviceUri,
                  });
                } else {
                  bytes = await getFileBlob(item.id);
                }
                if (!bytes) {
                  throw new Error(`Contenu introuvable pour ${item.name}`);
                }
                byteLen = bytes.byteLength;
                await uploadCloudFile(
                  destination.account,
                  targetSubPathOrFolderId,
                  targetFileName,
                  bytes,
                  item.mimeType || 'application/octet-stream',
                  handleCloudAccountRefresh
                );
              }

              if (shouldDeleteSource) {
                const delRes = await permanentlyDeleteMultipleFiles([item.id], {
                  syncToDevice: true,
                });
                if (delRes.needsAllFilesAccess) {
                  needsAllFilesAccess = true;
                }
              }
              return byteLen;
            };

            const ensureRemoteSubdir = async (
              targetSubPathOrFolderId: string,
              folderName: string
            ): Promise<string> => {
              if (destination.kind === 'lan-server') {
                return ensureLanFolderPath(
                  destination.connection,
                  targetSubPathOrFolderId,
                  folderName
                );
              }
              let childTarget = targetSubPathOrFolderId;
              await createCloudFolder(
                destination.account,
                targetSubPathOrFolderId,
                folderName,
                handleCloudAccountRefresh
              ).catch(() => {});
              if (
                destination.account.provider === 'google-drive' ||
                destination.account.provider === 'onedrive'
              ) {
                const listed = await listCloudFolder(
                  destination.account,
                  targetSubPathOrFolderId,
                  handleCloudAccountRefresh
                ).catch(() => []);
                const found = listed.find(
                  (c) =>
                    c.isDirectory &&
                    c.name.toLowerCase() === folderName.toLowerCase()
                );
                if (found) {
                  childTarget = found.path;
                }
              } else {
                const cleanParent = targetSubPathOrFolderId.replace(/^\/+|\/+$/g, '');
                childTarget = cleanParent
                  ? `${cleanParent}/${folderName}`
                  : folderName;
              }
              return childTarget;
            };

            const uploadEntryRecursive = async (
              item: FileEntry,
              targetSubPathOrFolderId: string
            ) => {
              if (item.kind !== 'folder') {
                const uploadedBytes = await uploadSingleFileToServerOrCloud(
                  item,
                  targetSubPathOrFolderId
                );
                movedCount += 1;
                reporter.advance({
                  items: 1,
                  bytes: uploadedBytes,
                  currentItemName: item.name,
                });
                return;
              }

              reporter.setCurrentItem(item.name);
              const childTarget = await ensureRemoteSubdir(
                targetSubPathOrFolderId,
                item.name
              );

              if (item.id.startsWith('desktop-fs::')) {
                const desktopDirPath = item.id.slice('desktop-fs::'.length);
                const listing = await listDesktopDirectory(desktopDirPath);
                for (const child of listing.items) {
                  const childEntry: FileEntry = {
                    id: `desktop-fs::${child.path}`,
                    name: child.name,
                    parentId: null,
                    kind: child.isDirectory
                      ? 'folder'
                      : detectKindFromFilename(child.name, child.mimeType),
                    size: child.size,
                    mimeType: child.mimeType,
                    createdAt: child.modifiedAt,
                    modifiedAt: child.modifiedAt,
                    trashed: false,
                    devicePath: child.path,
                  };
                  await uploadEntryRecursive(childEntry, childTarget);
                }
                if (shouldDeleteSource) {
                  await deleteDesktopPath(desktopDirPath, true);
                }
                movedCount += 1;
                reporter.advance({ items: 1, bytes: 0, currentItemName: item.name });
                return;
              }

              if (item.id.startsWith('mobile-dir::')) {
                const rawKey = item.id.slice('mobile-dir::'.length);
                const isSaf = Boolean(
                  (item.deviceUri && item.deviceUri.startsWith('content://')) ||
                    item.safTreeUri ||
                    mobileFolderSnapshot?.safTreeUri
                );
                const listing = await listMobileDirectoryContents({
                  dirPath: isSaf ? undefined : item.devicePath || rawKey,
                  safTreeUri:
                    item.safTreeUri || mobileFolderSnapshot?.safTreeUri,
                  documentId: item.documentId || (isSaf ? rawKey : undefined),
                });
                for (const subDir of listing.directories) {
                  await uploadEntryRecursive(
                    {
                      id: `mobile-dir::${subDir.path || subDir.documentId}`,
                      name: subDir.name,
                      parentId: null,
                      kind: 'folder',
                      size: 0,
                      mimeType: 'inode/directory',
                      createdAt: Date.now(),
                      modifiedAt: Date.now(),
                      trashed: false,
                      devicePath: subDir.path,
                      deviceUri: subDir.uri,
                      safTreeUri:
                        subDir.safTreeUri ||
                        item.safTreeUri ||
                        mobileFolderSnapshot?.safTreeUri,
                      documentId: subDir.documentId,
                    },
                    childTarget
                  );
                }
                for (const f of listing.files) {
                  await uploadEntryRecursive(
                    {
                      id: `mobile-fs::${f.path || f.uri}`,
                      name: f.name,
                      parentId: null,
                      kind: detectKindFromFilename(f.name, f.mimeType),
                      size: f.size,
                      mimeType: f.mimeType,
                      createdAt: f.modifiedAt,
                      modifiedAt: f.modifiedAt,
                      trashed: false,
                      devicePath: f.path,
                      deviceUri: f.uri,
                    },
                    childTarget
                  );
                }
                if (shouldDeleteSource && (item.devicePath || item.deviceUri)) {
                  const delRes = await deleteMobilePath({
                    path: item.devicePath,
                    uri: item.deviceUri,
                  });
                  if (delRes.needsAllFilesAccess) needsAllFilesAccess = true;
                }
                movedCount += 1;
                reporter.advance({ items: 1, bytes: 0, currentItemName: item.name });
                return;
              }

              const children = currentFilesSnapshot.filter(
                (f) => !f.trashed && f.parentId === item.id
              );
              for (const child of children) {
                await uploadEntryRecursive(child, childTarget);
              }

              if (shouldDeleteSource) {
                await permanentlyDeleteMultipleFiles([item.id], {
                  syncToDevice: true,
                });
              }
              movedCount += 1;
              reporter.advance({ items: 1, bytes: 0, currentItemName: item.name });
            };

            for (const item of filteredItemsSnapshot) {
              try {
                const initialTarget =
                  destination.kind === 'lan-server'
                    ? destination.subPath
                    : destination.folderPathOrId;
                await uploadEntryRecursive(item, initialTarget);
              } catch (err) {
                if (!lastErrorMessage && err instanceof Error && err.message) {
                  lastErrorMessage = err.message;
                }
                failedCount += 1;
              }
            }
          } else {
            const standardIds = itemsSnapshot
              .filter(
                (i) =>
                  !i.id.startsWith('mobile-fs::') &&
                  !i.id.startsWith('mobile-dir::') &&
                  !i.id.startsWith('desktop-fs::')
              )
              .map((i) => i.id);

            if (standardIds.length > 0) {
              const handleEntryProgress = ({
                items = 0,
                bytes,
                currentName,
              }: {
                items?: number;
                bytes?: number;
                currentName?: string;
              }) => {
                if (items <= 0) {
                  if (currentName) reporter.setCurrentItem(currentName);
                  return;
                }
                reporter.advance({
                  items,
                  bytes: bytes || 0,
                  currentItemName: currentName,
                });
              };
              if (effectiveMode === 'copy') {
                const res = await copyEntriesToDestination(
                  standardIds,
                  destination,
                  handleEntryProgress,
                  resolvedConflictAction
                );
                movedCount += res.copiedCount;
                failedCount += res.failedCount;
                if (res.needsAllFilesAccess) {
                  needsAllFilesAccess = true;
                }
              } else {
                const res = await moveEntriesToDestination(
                  standardIds,
                  destination,
                  handleEntryProgress,
                  resolvedConflictAction
                );
                movedCount += res.movedCount;
                failedCount += res.failedCount;
                if (res.needsAllFilesAccess) {
                  needsAllFilesAccess = true;
                }
              }
            }

            const desktopFsItems = filteredItemsSnapshot.filter((i) =>
              i.id.startsWith('desktop-fs::')
            );
            if (desktopFsItems.length > 0 && destination.kind === 'desktop-path') {
              try {
                reporter.setCurrentItem(desktopFsItems[0].name);
                const fromPaths = desktopFsItems.map((i) =>
                  i.id.slice('desktop-fs::'.length)
                );
                const res =
                  effectiveMode === 'copy'
                    ? await copyDesktopPaths(fromPaths, destination.dirPath, resolvedConflictAction)
                    : await moveDesktopPaths(fromPaths, destination.dirPath, resolvedConflictAction);
                movedCount += res.processedCount;
                failedCount += res.skippedCount;
                if (res.errors.length > 0 && !lastErrorMessage) {
                  lastErrorMessage = res.errors[0];
                }
                let batchItems = 0;
                let batchBytes = 0;
                for (const dItem of desktopFsItems) {
                  const pc = preCounts.get(dItem.id);
                  batchItems += pc?.items ?? 1;
                  batchBytes += pc?.bytes ?? dItem.size ?? 0;
                }
                reporter.advance({
                  items: batchItems,
                  bytes: batchBytes,
                  currentItemName: desktopFsItems[desktopFsItems.length - 1].name,
                });
              } catch (err) {
                if (!lastErrorMessage && err instanceof Error && err.message) {
                  lastErrorMessage = err.message;
                }
                failedCount += desktopFsItems.length;
              }
            } else {
              for (const item of desktopFsItems) {
                try {
                  const desktopPath = item.id.slice('desktop-fs::'.length);
                  await importDesktopFsRecursiveToPivotOrAndroid(
                    desktopPath,
                    item.name,
                    item.kind === 'folder',
                    item.mimeType,
                    destination
                  );
                  movedCount += 1;
                } catch (err) {
                  if (!lastErrorMessage && err instanceof Error && err.message) {
                    lastErrorMessage = err.message;
                  }
                  failedCount += 1;
                }
              }
            }

            const mobileFsItems = filteredItemsSnapshot.filter(
              (i) => i.id.startsWith('mobile-fs::') || i.id.startsWith('mobile-dir::')
            );
            for (const item of mobileFsItems) {
              try {
                if (destination.kind === 'android-path' && isNativeAndroidDevice()) {
                  reporter.setCurrentItem(item.name);
                  let reportedItems = 0;
                  let reportedBytes = 0;
                  const res = await transferMobilePath({
                    sourcePath: item.devicePath,
                    sourceUri: item.deviceUri,
                    safTreeUri:
                      item.safTreeUri || mobileFolderSnapshot?.safTreeUri,
                    documentId:
                      item.documentId ||
                      (item.id.startsWith('mobile-dir::')
                        ? item.id.slice('mobile-dir::'.length)
                        : undefined),
                    targetDirPath: destination.dirPath,
                    name: item.name,
                    mode: effectiveMode,
                    isDirectory: item.kind === 'folder',
                    conflictAction: resolvedConflictAction,
                    onProgress: ({ items, bytes, currentName }) => {
                      const incItems = items ?? 1;
                      const incBytes = bytes ?? 0;
                      reportedItems += incItems;
                      reportedBytes += incBytes;
                      reporter.advance({
                        items: incItems,
                        bytes: incBytes,
                        currentItemName: currentName || item.name,
                      });
                    },
                  });
                  if (res.ok) {
                    const expected = preCounts.get(item.id);
                    const remItems = Math.max(
                      0,
                      (expected?.items ?? 1) - reportedItems
                    );
                    const remBytes = Math.max(
                      0,
                      (expected?.bytes ?? item.size ?? 0) - reportedBytes
                    );
                    if (remItems > 0 || remBytes > 0) {
                      reporter.advance({
                        items: remItems,
                        bytes: remBytes,
                        currentItemName: item.name,
                      });
                    }
                    movedCount += 1;
                  } else {
                    if (res.needsAllFilesAccess) needsAllFilesAccess = true;
                    if (res.error && !lastErrorMessage) {
                      lastErrorMessage = res.error;
                    }
                    failedCount += 1;
                  }
                } else {
                  await importMobileEntryRecursiveToPivotOrDesktop(item, destination);
                  movedCount += 1;
                }
              } catch (err) {
                if (!lastErrorMessage && err instanceof Error && err.message) {
                  lastErrorMessage = err.message;
                }
                failedCount += 1;
              }
            }
          }

          await refreshData();

          if (hasMobileFs && mobileFolderSnapshot) {
            try {
              const updatedListing = await listMobileDirectoryContents({
                dirPath: mobileFolderSnapshot.listing.currentPath,
                safTreeUri: mobileFolderSnapshot.safTreeUri,
                documentId: mobileFolderSnapshot.documentId,
              });
              setMobileFolderState((prev) =>
                prev
                  ? {
                      ...prev,
                      listing: {
                        ...updatedListing,
                        directories: updatedListing.directories.filter(
                          (d) => !d.name.startsWith('.')
                        ),
                        files: (updatedListing.files || []).filter(
                          (f) => !isHiddenIniFilename(f.name)
                        ),
                      },
                    }
                  : null
              );
            } catch {
              // Ignore refresh error
            }
          }

          if (
            (hasDesktopFs || destination.kind === 'desktop-path') &&
            desktopDriveSnapshot
          ) {
            try {
              const listing = await listDesktopDirectory(
                desktopDriveSnapshot.currentPath
              );
              setDesktopDriveState((prev) =>
                prev
                  ? {
                      ...prev,
                      items: listing.items,
                      parentPath: listing.parentPath,
                    }
                  : null
              );
            } catch {
              // Ignore refresh error
            }
          }

          if (needsAllFilesAccess && isNativeAndroidDevice()) {
            const msg =
              'Autorisez « Accès pour gérer tous les fichiers » pour déplacer les fichiers sur tout le mobile.';
            notify(msg);
            void runDeviceSync({ requestPermission: true, openAllFilesSettings: true });
            throw new Error(msg);
          }

          if (failedCount > 0 && movedCount === 0) {
            const msg = lastErrorMessage || 'Impossible de transférer vers cet emplacement.';
            notify(msg);
            throw new Error(msg);
          }

          if (failedCount > 0) {
            const msg = `${movedCount} transféré(s), ${failedCount} non transféré(s).`;
            notify(msg);
            return msg;
          }

          const isServerTransfer =
            destination.kind === 'lan-server' || destination.kind === 'cloud-account';
          const summary =
            movedCount === 1
              ? isServerTransfer
                ? shouldDeleteSource
                  ? 'Élément déplacé.'
                  : 'Élément copié.'
                : effectiveMode === 'copy'
                ? 'Élément copié.'
                : 'Élément déplacé.'
              : isServerTransfer
              ? shouldDeleteSource
                ? `${movedCount} éléments déplacés.`
                : `${movedCount} éléments copiés.`
              : effectiveMode === 'copy'
              ? `${movedCount} éléments copiés.`
              : `${movedCount} éléments déplacés.`;
          notify(summary);
          return summary;
        },
      });

      return taskId;
    },
    [
      askConflictActionIfNeeded,
      clearSelection,
      desktopDriveState,
      files,
      handleCloudAccountRefresh,
      mobileFolderState,
      moveModalItems,
      notify,
      refreshData,
      runDeviceSync,
    ]
  );

  const handleRenameNetworkConnection = (conn: NetworkConnection) => {
    setPromptInput(conn.name);
    setPromptDialog({
      title: 'Renommer la connexion réseau',
      placeholder: 'Nom de l’appareil ou serveur',
      initialValue: conn.name,
      confirmLabel: 'Renommer',
      onConfirm: async (val) => {
        const clean = val.trim();
        if (!clean) return;
        const updatedConn = {
          ...conn,
          name: clean,
        };
        await saveNetworkConnection(updatedConn);
        setActiveLanBrowser((prev) =>
          prev && prev.id === conn.id ? updatedConn : prev
        );
        await refreshData();
        notify(`Connexion renommée en « ${clean} ».`);
      },
    });
  };

  const joinDesktopPath = useCallback((dirPath: string, name: string) => {
    const cleanName = name.replace(/[\\/]+/g, '_').trim();
    if (/^mtp:\/\//i.test(dirPath)) {
      const base = dirPath.replace(/\/+$/, '');
      return `${base}/${encodeURIComponent(cleanName)}`;
    }
    const useBackslash = dirPath.includes('\\') || /^[a-zA-Z]:/.test(dirPath);
    const sep = useBackslash ? '\\' : '/';
    const base = dirPath.replace(/[\\/]+$/, '');
    if (/^[a-zA-Z]:$/.test(base)) {
      return `${base}\\${cleanName}`;
    }
    return `${base || ''}${sep}${cleanName}`;
  }, []);

  const refreshDesktopDrivesList = useCallback(async () => {
    if (!isElectronDesktop()) {
      const ok = await probeDesktopBridgeAvailability();
      if (!ok) return;
    }
    setLoadingDesktopDrives(true);
    try {
      const [drives, folders, shares] = await Promise.all([
        listDesktopDrives(true),
        listDesktopUserFolders().catch(() => [] as DesktopUserFolder[]),
        listDesktopSharedFolders()
          .then((items) => ({ items, error: null }))
          .catch((err) => ({
            items: [] as DesktopUserFolder[],
            error:
              err instanceof Error
                ? err.message
                : 'Impossible de charger les dossiers partagés Windows.',
          })),
      ]);
      setDesktopDrives(drives);
      setDesktopUserFolders(folders);
      setDesktopSharedFolders(shares.items);
      setDesktopSharedFoldersError(shares.error);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erreur lecture des disques.');
    } finally {
      setLoadingDesktopDrives(false);
    }
  }, [notify]);

  useEffect(() => {
    if (!isElectronDesktop()) return;
    let active = true;
    listDesktopSharedFolders()
      .then((folders) => {
        if (!active) return;
        setDesktopSharedFolders(folders);
        setDesktopSharedFoldersError(null);
      })
      .catch((err) => {
        if (!active) return;
        setDesktopSharedFoldersError(
          err instanceof Error
            ? err.message
            : 'Impossible de charger les dossiers partagés Windows.'
        );
      });
    return () => {
      active = false;
    };
  }, []);

  const normalizeDesktopSizeKey = useCallback((rawPath: string) => {
    return rawPath.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
  }, []);

  useEffect(() => {
    desktopFolderSizeCacheRef.current = desktopFolderSizeCache;
  }, [desktopFolderSizeCache]);

  const runDesktopFolderSizeCalculation = useCallback(
    async (
      targetDrive: DesktopDriveInfo,
      targetPath: string,
      targetItems: DesktopFsItem[],
      options?: { force?: boolean; silent?: boolean }
    ) => {
      if (targetDrive.isMtp || targetDrive.driveType === 'mobile-usb') return;
      const force = Boolean(options?.force);
      const silent = Boolean(options?.silent);
      const allFolders = targetItems.filter((item) => item.isDirectory);
      if (allFolders.length === 0) {
        if (!silent) notify('Aucun dossier à mesurer dans cet emplacement.');
        return;
      }

      const foldersToMeasure = force
        ? allFolders
        : allFolders.filter(
            (item) =>
              desktopFolderSizeCacheRef.current[normalizeDesktopSizeKey(item.path)] ===
              undefined
          );
      if (foldersToMeasure.length === 0) return;

      const myGen = desktopSizeCalcGenRef.current + 1;
      desktopSizeCalcGenRef.current = myGen;
      setCalculatingDesktopFolderSizes(true);

      try {
        const results = await calculateDesktopFolderSizes(
          foldersToMeasure.map((item) => item.path)
        );
        if (desktopSizeCalcGenRef.current !== myGen) return;

        const cachePatch: Record<string, number> = {};
        const directMeasuredKeys = new Set<string>();
        const sizesByNormPath = new Map<string, number>();

        for (const result of results) {
          if (typeof result.size === 'number') {
            const norm = normalizeDesktopSizeKey(result.path);
            cachePatch[norm] = result.size;
            sizesByNormPath.set(norm, result.size);
            directMeasuredKeys.add(norm);
          }
          if (Array.isArray(result.subfolders)) {
            for (const sub of result.subfolders) {
              if (typeof sub.size === 'number' && sub.path) {
                cachePatch[normalizeDesktopSizeKey(sub.path)] = sub.size;
              }
            }
          }
        }

        const nextCache = { ...desktopFolderSizeCacheRef.current, ...cachePatch };
        desktopFolderSizeCacheRef.current = nextCache;
        setDesktopFolderSizeCache(nextCache);

        setDesktopDriveState((current) => {
          if (
            !current ||
            current.currentPath !== targetPath ||
            current.drive.rootPath !== targetDrive.rootPath
          ) {
            return current;
          }
          return {
            ...current,
            items: current.items.map((item) => {
              const norm = normalizeDesktopSizeKey(item.path);
              const size = sizesByNormPath.get(norm) ?? nextCache[norm];
              return item.isDirectory && size !== undefined ? { ...item, size } : item;
            }),
          };
        });
        setCalculatedDesktopFolderSizes((previous) => {
          const next = new Set(previous);
          for (const key of directMeasuredKeys) next.add(key);
          for (const item of targetItems) {
            if (item.isDirectory && nextCache[normalizeDesktopSizeKey(item.path)] !== undefined) {
              next.add(normalizeDesktopSizeKey(item.path));
            }
          }
          return next;
        });

        if (!silent) {
          const failedCount = results.length - sizesByNormPath.size;
          if (failedCount > 0) {
            const firstError = results.find((result) => result.error)?.error;
            notify(
              `${sizesByNormPath.size} dossier(s) mesuré(s), ${failedCount} inaccessible(s).${
                firstError ? ` ${firstError}` : ''
              }`
            );
          } else {
            notify(`Taille totale calculée pour ${sizesByNormPath.size} dossier(s) et leurs sous-dossiers.`);
          }
        }
      } catch (err) {
        if (!silent) {
          notify(
            err instanceof Error
              ? err.message
              : 'Impossible de calculer les tailles des dossiers.'
          );
        }
      } finally {
        if (desktopSizeCalcGenRef.current === myGen) {
          setCalculatingDesktopFolderSizes(false);
        }
      }
    },
    [normalizeDesktopSizeKey, notify]
  );

  const openDesktopDrivePath = useCallback(
    async (
      drive: DesktopDriveInfo,
      targetPath: string,
      options?: { forceRefreshSizes?: boolean }
    ) => {
      const isMtpDrive = Boolean(drive.isMtp || drive.driveType === 'mobile-usb');
      desktopSizeCalcGenRef.current += 1;
      setCalculatingDesktopFolderSizes(false);
      if (options?.forceRefreshSizes) {
        const normTarget = normalizeDesktopSizeKey(targetPath);
        setDesktopFolderSizeCache((prev) => {
          const next: Record<string, number> = {};
          for (const [k, v] of Object.entries(prev)) {
            const isSameOrDesc = k === normTarget || k.startsWith(`${normTarget}/`);
            const isAnc = normTarget.startsWith(`${k}/`);
            if (!isSameOrDesc && !isAnc) next[k] = v;
          }
          desktopFolderSizeCacheRef.current = next;
          return next;
        });
      }
      setBrowseView({
        kind: 'desktop_drive',
        rootPath: drive.rootPath,
        title: isMtpDrive ? drive.label : `${drive.label} (${drive.letter})`,
      });
      setDesktopDriveState((prev) => ({
        drive,
        currentPath: targetPath,
        parentPath: prev?.drive.rootPath === drive.rootPath ? prev.parentPath : null,
        items: prev?.currentPath === targetPath ? prev.items : [],
        loading: true,
        error: null,
      }));
      try {
        const listing = await listDesktopDirectory(targetPath);
        const cache = desktopFolderSizeCacheRef.current;
        const hydratedItems = listing.items.map((item) => {
          if (!item.isDirectory) return item;
          const cachedSize = cache[normalizeDesktopSizeKey(item.path)];
          return cachedSize !== undefined ? { ...item, size: cachedSize } : item;
        });
        setCalculatedDesktopFolderSizes(
          new Set(
            hydratedItems
              .filter(
                (item) =>
                  item.isDirectory &&
                  cache[normalizeDesktopSizeKey(item.path)] !== undefined
              )
              .map((item) => normalizeDesktopSizeKey(item.path))
          )
        );
        setDesktopDriveState({
          drive,
          currentPath: listing.path,
          parentPath: listing.parentPath,
          items: hydratedItems,
          loading: false,
          error: null,
        });
        if (!isMtpDrive) {
          void runDesktopFolderSizeCalculation(drive, listing.path, hydratedItems, {
            force: Boolean(options?.forceRefreshSizes),
            silent: true,
          });
        }
      } catch (err) {
        setDesktopDriveState({
          drive,
          currentPath: targetPath,
          parentPath: null,
          items: [],
          loading: false,
          error: err instanceof Error ? err.message : 'Dossier inaccessible.',
        });
      }
    },
    [normalizeDesktopSizeKey, runDesktopFolderSizeCalculation]
  );

  const handleCalculateDesktopFolderSizes = useCallback(async () => {
    if (!desktopDriveState || calculatingDesktopFolderSizes) return;
    await runDesktopFolderSizeCalculation(
      desktopDriveState.drive,
      desktopDriveState.currentPath,
      desktopDriveState.items,
      { force: true, silent: false }
    );
  }, [calculatingDesktopFolderSizes, desktopDriveState, runDesktopFolderSizeCalculation]);

  const handleOpenDesktopFsItem = useCallback(
    async (item: DesktopFsItem) => {
      if (!desktopDriveState) return;
      if (item.isDirectory) {
        await openDesktopDrivePath(desktopDriveState.drive, item.path);
        return;
      }
      try {
        const kind = detectKindFromFilename(item.name, item.mimeType);
        const syntheticId = `desktop-fs::${item.path}`;
        const nowTs = Date.now();
        const syntheticEntry: FileEntry = {
          id: syntheticId,
          name: item.name,
          parentId: ROOT_IDS.DOCUMENTS,
          kind,
          size: item.size,
          mimeType: item.mimeType || 'application/octet-stream',
          createdAt: item.modifiedAt || nowTs,
          modifiedAt: item.modifiedAt || nowTs,
          trashed: false,
          source: 'desktop-device',
          devicePath: item.path,
        };
        setDesktopEditSession({
          syntheticId,
          filePath: item.path,
          name: item.name,
          mimeType: item.mimeType || 'application/octet-stream',
          dirPath: desktopDriveState.currentPath,
        });
        recordRecentActivity(syntheticEntry);
        if (kind === 'image' || kind === 'video' || kind === 'audio') {
          setActivePreview({
            entry: syntheticEntry,
            bytes: new Uint8Array(0),
            previewUrl: getDesktopFileStreamUrl(item.path, item.modifiedAt || nowTs),
          });
          return;
        }
        const bytes = await readDesktopFileBytes(item.path);
        if (kind === 'pdf') {
          setActivePdf({ entry: syntheticEntry, bytes });
        } else if (kind === 'word') {
          const html = await parseWordDocumentToHtml(bytes, item.name);
          setActiveDoc({
            target: {
              source: 'local',
              fileId: syntheticId,
              name: item.name,
              parentId: ROOT_IDS.DOCUMENTS,
            },
            initialHtml: html,
          });
        } else {
          setActivePreview({ entry: syntheticEntry, bytes });
        }
      } catch (err) {
        notify(err instanceof Error ? err.message : 'Impossible d’ouvrir ce fichier.');
      }
    },
    [desktopDriveState, notify, openDesktopDrivePath, recordRecentActivity]
  );

  const handleDesktopImportChange = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const selected = e.target.files;
      if (!selected || selected.length === 0 || !desktopDriveState) return;
      let count = 0;
      try {
        for (const file of Array.from(selected)) {
          const buf = new Uint8Array(await file.arrayBuffer());
          const destPath = joinDesktopPath(desktopDriveState.currentPath, file.name);
          await writeDesktopFileBytes(destPath, buf);
          count += 1;
        }
        await openDesktopDrivePath(desktopDriveState.drive, desktopDriveState.currentPath);
        await refreshData();
        const driveTargetLabel =
          desktopDriveState.drive.isMtp ||
          desktopDriveState.drive.driveType === 'mobile-usb'
            ? desktopDriveState.drive.label
            : desktopDriveState.drive.letter;
        notify(
          `${count} fichier${count > 1 ? 's' : ''} enregistré${count > 1 ? 's' : ''} sur ${driveTargetLabel}.`
        );
      } catch (err) {
        notify(err instanceof Error ? err.message : 'Erreur d’écriture sur le disque.');
      } finally {
        e.target.value = '';
      }
    },
    [desktopDriveState, joinDesktopPath, notify, openDesktopDrivePath, refreshData]
  );

  const handleCreateDesktopFolder = useCallback(() => {
    if (!desktopDriveState) return;
    const driveTargetLabel =
      desktopDriveState.drive.isMtp ||
      desktopDriveState.drive.driveType === 'mobile-usb'
        ? desktopDriveState.drive.label
        : desktopDriveState.drive.letter;
    setPromptInput('Nouveau dossier');
    setPromptDialog({
      title: `Nouveau dossier sur ${driveTargetLabel}`,
      placeholder: 'Nom du dossier',
      initialValue: 'Nouveau dossier',
      confirmLabel: 'Créer',
      onConfirm: async (val) => {
        const clean = val.trim();
        if (!clean || !desktopDriveState) return;
        await createDesktopFolder(joinDesktopPath(desktopDriveState.currentPath, clean));
        await openDesktopDrivePath(desktopDriveState.drive, desktopDriveState.currentPath);
        notify('Dossier créé.');
      },
    });
  }, [desktopDriveState, joinDesktopPath, notify, openDesktopDrivePath]);

  const handleCreateDesktopBlankPdf = useCallback(() => {
    if (!desktopDriveState) return;
    const driveTargetLabel =
      desktopDriveState.drive.isMtp ||
      desktopDriveState.drive.driveType === 'mobile-usb'
        ? desktopDriveState.drive.label
        : desktopDriveState.drive.letter;
    setPromptInput('Nouveau_Document.pdf');
    setPromptDialog({
      title: `Nouveau PDF sur ${driveTargetLabel}`,
      placeholder: 'Nom du document (ex. Contrat.pdf)',
      initialValue: 'Nouveau_Document.pdf',
      confirmLabel: 'Créer et ouvrir',
      onConfirm: async (val) => {
        if (!desktopDriveState) return;
        const clean = val.trim() || 'Nouveau_Document';
        const fileName = clean.toLowerCase().endsWith('.pdf') ? clean : `${clean}.pdf`;
        const bytes = await createBlankDocumentPdf(fileName.replace(/\.pdf$/i, ''));
        const filePath = joinDesktopPath(desktopDriveState.currentPath, fileName);
        await writeDesktopFileBytes(filePath, bytes);
        await openDesktopDrivePath(desktopDriveState.drive, desktopDriveState.currentPath);
        const syntheticId = `desktop-fs::${filePath}`;
        setDesktopEditSession({
          syntheticId,
          filePath,
          name: fileName,
          mimeType: 'application/pdf',
          dirPath: desktopDriveState.currentPath,
        });
        setActivePdf({
          entry: {
            id: syntheticId,
            name: fileName,
            parentId: ROOT_IDS.DOCUMENTS,
            kind: 'pdf',
            size: bytes.byteLength,
            mimeType: 'application/pdf',
            createdAt: Date.now(),
            modifiedAt: Date.now(),
            trashed: false,
          },
          bytes,
        });
      },
    });
  }, [desktopDriveState, joinDesktopPath, openDesktopDrivePath]);

  const handleCreateDesktopBlankWord = useCallback(() => {
    if (!desktopDriveState) return;
    const driveTargetLabel =
      desktopDriveState.drive.isMtp ||
      desktopDriveState.drive.driveType === 'mobile-usb'
        ? desktopDriveState.drive.label
        : desktopDriveState.drive.letter;
    setPromptInput('Nouveau_Document.docx');
    setPromptDialog({
      title: `Nouveau document Word sur ${driveTargetLabel}`,
      placeholder: 'Nom du document (ex. Note.docx)',
      initialValue: 'Nouveau_Document.docx',
      confirmLabel: 'Créer et éditer',
      onConfirm: async (val) => {
        if (!desktopDriveState) return;
        const clean = val.trim() || 'Nouveau_Document';
        const fileName = clean.toLowerCase().endsWith('.docx') ? clean : `${clean}.docx`;
        const title = fileName.replace(/\.docx$/i, '');
        const initialHtml = `<h1>${title}</h1><p>Commencez à rédiger votre document ici...</p>`;
        const bytes = await htmlToDocxBytes(initialHtml);
        const filePath = joinDesktopPath(desktopDriveState.currentPath, fileName);
        await writeDesktopFileBytes(filePath, bytes);
        await openDesktopDrivePath(desktopDriveState.drive, desktopDriveState.currentPath);
        const syntheticId = `desktop-fs::${filePath}`;
        const mimeType =
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
        setDesktopEditSession({
          syntheticId,
          filePath,
          name: fileName,
          mimeType,
          dirPath: desktopDriveState.currentPath,
        });
        setActiveDoc({
          target: {
            source: 'local',
            fileId: syntheticId,
            name: fileName,
            parentId: ROOT_IDS.DOCUMENTS,
          },
          initialHtml,
        });
      },
    });
  }, [desktopDriveState, joinDesktopPath, openDesktopDrivePath]);

  const handleRenameDesktopItem = useCallback(
    (item: DesktopFsItem) => {
      if (!desktopDriveState) return;
      setPromptInput(item.name);
      setPromptDialog({
        title: 'Renommer sur le disque',
        placeholder: 'Nouveau nom',
        initialValue: item.name,
        confirmLabel: 'Renommer',
        onConfirm: async (val) => {
          const clean = val
            .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ')
            .replace(/\s+/g, ' ')
            .trim()
            .replace(/\.+$/g, '')
            .trim();
          if (!desktopDriveState || !clean || clean === '.' || clean === '..') {
            if (desktopDriveState) notify('Nom de fichier invalide.');
            return;
          }
          if (clean === item.name) return;
          if (activePreview?.entry.devicePath === item.path) {
            setActivePreview(null);
          }
          if (holdPreview?.entry.devicePath === item.path) {
            setHoldPreview(null);
          }
          const isMtp = /^mtp:\/\//i.test(item.path);
          const parentDir = isMtp
            ? desktopDriveState.currentPath
            : item.path.replace(/[\\/][^\\/]+$/, '') || desktopDriveState.currentPath;
          const destPath = joinDesktopPath(parentDir, clean);
          try {
            await renameDesktopPath(item.path, destPath);
            await openDesktopDrivePath(desktopDriveState.drive, desktopDriveState.currentPath);
            notify('Élément renommé.');
          } catch (err) {
            notify(
              err instanceof Error && err.message
                ? err.message
                : 'Impossible de renommer cet élément.'
            );
          }
        },
      });
    },
    [activePreview, desktopDriveState, holdPreview, joinDesktopPath, notify, openDesktopDrivePath]
  );

  const handleDeleteDesktopItem = useCallback(
    async (item: DesktopFsItem) => {
      if (!desktopDriveState) return;
      try {
        await deleteDesktopPath(item.path, item.isDirectory);
        await openDesktopDrivePath(desktopDriveState.drive, desktopDriveState.currentPath);
        await refreshData();
        const isMtpItem = Boolean(
          desktopDriveState.drive.isMtp ||
            desktopDriveState.drive.driveType === 'mobile-usb' ||
            /^mtp:\/\//i.test(item.path)
        );
        notify(
          isMtpItem
            ? `« ${item.name} » supprimé du mobile USB.`
            : `« ${item.name} » déplacé vers la Corbeille Windows.`
        );
      } catch (err) {
        notify(err instanceof Error ? err.message : 'Erreur lors de la suppression.');
      }
    },
    [desktopDriveState, notify, openDesktopDrivePath, refreshData]
  );

  const openMobileFolderPath = useCallback(
    async (options: {
      dirPath?: string;
      safTreeUri?: string;
      documentId?: string;
      rootLabel: string;
      pushHistory?: boolean;
    }) => {
      if (options.pushHistory !== false && mobileFolderState) {
        const sameTarget =
          (options.safTreeUri
            ? mobileFolderState.safTreeUri === options.safTreeUri &&
              mobileFolderState.documentId === options.documentId
            : mobileFolderState.listing.currentPath === options.dirPath) &&
          !mobileFolderState.loading;
        if (!sameTarget && (mobileFolderState.listing.currentPath || mobileFolderState.safTreeUri)) {
          setMobileNavStack((prev) => [
            ...prev.slice(-24),
            {
              dirPath: mobileFolderState.safTreeUri
                ? undefined
                : mobileFolderState.listing.currentPath,
              safTreeUri: mobileFolderState.safTreeUri,
              documentId: mobileFolderState.documentId,
              rootLabel: mobileFolderState.rootLabel,
            },
          ]);
        }
      }
      setMobileSearchQuery('');
      setMobileSidebarOpen(false);
      setBrowseView({
        kind: 'mobile_folder',
        title: options.rootLabel,
      });
      setMobileFolderState((prev) => ({
        rootLabel: options.rootLabel,
        safTreeUri: options.safTreeUri,
        documentId: options.documentId,
        listing: prev?.listing || {
          rootPath: options.dirPath || '',
          currentPath: options.dirPath || '',
          parentPath: '',
          allFilesAccess: mobileRoots.allFilesAccess,
          directories: [],
          files: [],
        },
        loading: true,
        error: null,
      }));
      try {
        const listing = await listMobileDirectoryContents({
          dirPath: options.dirPath,
          safTreeUri: options.safTreeUri,
          documentId: options.documentId,
        });
        setMobileFolderState({
          rootLabel: options.rootLabel,
          safTreeUri: options.safTreeUri,
          documentId: options.documentId,
          listing: {
            ...listing,
            directories: listing.directories.filter((d) => !d.name.startsWith('.')),
            files: (listing.files || []).filter((f) => !isHiddenIniFilename(f.name)),
          },
          loading: false,
          error: null,
        });
      } catch (err) {
        setMobileFolderState((prev) => ({
          rootLabel: options.rootLabel,
          safTreeUri: options.safTreeUri,
          documentId: options.documentId,
          listing: prev?.listing || {
            rootPath: '',
            currentPath: options.dirPath || '',
            parentPath: '',
            allFilesAccess: false,
            directories: [],
            files: [],
          },
          loading: false,
          error: err instanceof Error ? err.message : 'Dossier inaccessible.',
        }));
      }
    },
    [mobileFolderState, mobileRoots.allFilesAccess]
  );

  const handleOpenMobileFolderFile = useCallback(
    async (f: ScannedDeviceFile) => {
      if (!mobileFolderState) return;
      try {
        const kind = detectKindFromFilename(f.name, f.mimeType);
        const syntheticId = `mobile-fs::${f.path || f.uri}`;
        const nowTs = Date.now();
        const syntheticEntry: FileEntry = {
          id: syntheticId,
          name: f.name,
          parentId: ROOT_IDS.DOCUMENTS,
          kind,
          size: f.size,
          mimeType: f.mimeType || 'application/octet-stream',
          createdAt: f.modifiedAt || nowTs,
          modifiedAt: f.modifiedAt || nowTs,
          trashed: false,
          devicePath: f.path,
          deviceUri: f.uri,
          parentFolderName: f.parentFolder,
        };
        setMobileFolderEditSession({
          syntheticId,
          path: f.path,
          uri: f.uri,
          name: f.name,
          mimeType: f.mimeType || 'application/octet-stream',
          dirPath: mobileFolderState.listing.currentPath,
          safTreeUri: mobileFolderState.safTreeUri,
          documentId: mobileFolderState.documentId,
        });
        recordRecentActivity(syntheticEntry);
        const nativeUrl = getNativeMediaUrl(syntheticEntry);
        if (nativeUrl && (kind === 'image' || kind === 'video' || kind === 'audio')) {
          setActivePreview({
            entry: syntheticEntry,
            bytes: new Uint8Array(0),
            previewUrl: nativeUrl,
          });
          return;
        }
        const bytes = await readMobileFileBytes({ path: f.path, uri: f.uri });
        if (kind === 'pdf') {
          setActivePdf({ entry: syntheticEntry, bytes });
        } else if (kind === 'word') {
          const html = await parseWordDocumentToHtml(bytes, f.name);
          setActiveDoc({
            target: {
              source: 'local',
              fileId: syntheticId,
              name: f.name,
              parentId: ROOT_IDS.DOCUMENTS,
            },
            initialHtml: html,
          });
        } else {
          setActivePreview({ entry: syntheticEntry, bytes });
        }
      } catch (err) {
        notify(err instanceof Error ? err.message : 'Impossible d’ouvrir ce fichier.');
      }
    },
    [mobileFolderState, notify, recordRecentActivity]
  );

  const handleMobileFolderImportChange = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const selected = e.target.files;
      if (!selected || selected.length === 0 || !mobileFolderState) return;
      let count = 0;
      try {
        for (const file of Array.from(selected)) {
          const buf = new Uint8Array(await file.arrayBuffer());
          await writeMobileFileBytes({
            dirPath: mobileFolderState.listing.currentPath,
            name: file.name,
            bytes: buf,
          });
          count += 1;
        }
        await openMobileFolderPath({
          dirPath: mobileFolderState.listing.currentPath,
          safTreeUri: mobileFolderState.safTreeUri,
          documentId: mobileFolderState.documentId,
          rootLabel: mobileFolderState.rootLabel,
        });
        notify(`${count} fichier${count > 1 ? 's' : ''} enregistré${count > 1 ? 's' : ''}.`);
      } catch (err) {
        notify(err instanceof Error ? err.message : 'Erreur d’écriture sur le mobile.');
      } finally {
        e.target.value = '';
      }
    },
    [mobileFolderState, notify, openMobileFolderPath]
  );

  const handleCreateMobileSubFolder = useCallback(() => {
    if (!mobileFolderState) return;
    setPromptInput('Nouveau dossier');
    setPromptDialog({
      title: 'Nouveau dossier sur le mobile',
      placeholder: 'Nom du dossier',
      initialValue: 'Nouveau dossier',
      confirmLabel: 'Créer',
      onConfirm: async (val) => {
        const clean = val.trim();
        if (!clean || !mobileFolderState) return;
        await createMobileFolder(mobileFolderState.listing.currentPath, clean);
        await openMobileFolderPath({
          dirPath: mobileFolderState.listing.currentPath,
          safTreeUri: mobileFolderState.safTreeUri,
          documentId: mobileFolderState.documentId,
          rootLabel: mobileFolderState.rootLabel,
        });
        notify('Dossier créé sur le mobile.');
      },
    });
  }, [mobileFolderState, notify, openMobileFolderPath]);

  const normalizeMobileSizeKey = useCallback((rawPath: string) => {
    return rawPath.trim().replace(/\\/g, '/').replace(/\/+$/, '');
  }, []);

  const handleCalculateMobileFolderSizes = useCallback(async () => {
    if (!mobileFolderState || calculatingMobileFolderSizes) return;
    const dirs = mobileFolderState.listing.directories;
    if (dirs.length === 0) {
      notify('Aucun dossier à mesurer dans cet emplacement.');
      return;
    }
    const currentPath = mobileFolderState.listing.currentPath;
    const myGen = mobileSizeCalcGenRef.current + 1;
    mobileSizeCalcGenRef.current = myGen;
    setCalculatingMobileFolderSizes(true);

    const measureDirRecursive = async (
      target: { path?: string; safTreeUri?: string; documentId?: string },
      visited: Set<string>,
      depth: number,
      budget: { remaining: number }
    ): Promise<number> => {
      if (depth > 8 || budget.remaining <= 0) return 0;
      const visitKey = target.safTreeUri
        ? `saf::${target.safTreeUri}::${target.documentId || ''}`
        : normalizeMobileSizeKey(target.path || '');
      if (!visitKey || visited.has(visitKey)) return 0;
      visited.add(visitKey);
      budget.remaining -= 1;

      const listing = await listMobileDirectoryContents({
        dirPath: target.safTreeUri ? undefined : target.path,
        safTreeUri: target.safTreeUri,
        documentId: target.documentId,
      });
      if (mobileSizeCalcGenRef.current !== myGen) return 0;

      let total = 0;
      for (const f of listing.files || []) {
        if (Number.isFinite(f.size) && f.size > 0) {
          total += f.size;
        }
      }
      for (const sub of listing.directories || []) {
        if (budget.remaining <= 0 || mobileSizeCalcGenRef.current !== myGen) break;
        const subKey = sub.safTreeUri
          ? `saf::${sub.safTreeUri}::${sub.documentId || ''}`
          : normalizeMobileSizeKey(sub.path || '');
        if (!subKey || visited.has(subKey)) continue;
        const subSize = await measureDirRecursive(
          {
            path: sub.path,
            safTreeUri: sub.safTreeUri || target.safTreeUri,
            documentId: sub.documentId,
          },
          visited,
          depth + 1,
          budget
        );
        total += subSize;
      }
      return total;
    };

    try {
      const nextCache: Record<string, number> = { ...mobileFolderSizeCacheRef.current };
      let measuredCount = 0;
      for (const dir of dirs) {
        if (mobileSizeCalcGenRef.current !== myGen) return;
        const key = dir.safTreeUri
          ? `saf::${dir.safTreeUri}::${dir.documentId || ''}`
          : normalizeMobileSizeKey(dir.path || dir.documentId || '');
        if (!key) continue;
        try {
          const size = await measureDirRecursive(
            {
              path: dir.path,
              safTreeUri: dir.safTreeUri || mobileFolderState.safTreeUri,
              documentId: dir.documentId,
            },
            new Set<string>(),
            0,
            { remaining: 120 }
          );
          if (mobileSizeCalcGenRef.current !== myGen) return;
          nextCache[key] = size;
          measuredCount += 1;
        } catch {
          // Ignore inaccessible subfolders (e.g. Android/data without SAF)
        }
      }
      if (mobileSizeCalcGenRef.current !== myGen) return;
      mobileFolderSizeCacheRef.current = nextCache;
      setMobileFolderSizeCache(nextCache);
      if (measuredCount > 0) {
        notify(
          `Taille calculée pour ${measuredCount} dossier${measuredCount > 1 ? 's' : ''}.`
        );
      } else {
        notify('Impossible de mesurer les dossiers de cet emplacement.');
      }
    } finally {
      if (mobileSizeCalcGenRef.current === myGen) {
        setCalculatingMobileFolderSizes(false);
      }
    }
    void currentPath;
  }, [calculatingMobileFolderSizes, mobileFolderState, normalizeMobileSizeKey, notify]);

  const handleCreateMobileBlankPdf = useCallback(() => {
    if (!mobileFolderState || mobileFolderState.safTreeUri) return;
    setPromptInput('Nouveau_Document.pdf');
    setPromptDialog({
      title: `Nouveau PDF dans ${mobileFolderState.rootLabel}`,
      placeholder: 'Nom du document (ex. Contrat.pdf)',
      initialValue: 'Nouveau_Document.pdf',
      confirmLabel: 'Créer et ouvrir',
      onConfirm: async (val) => {
        if (!mobileFolderState || mobileFolderState.safTreeUri) return;
        const clean = val.trim() || 'Nouveau_Document';
        const fileName = clean.toLowerCase().endsWith('.pdf') ? clean : `${clean}.pdf`;
        const bytes = await createBlankDocumentPdf(fileName.replace(/\.pdf$/i, ''));
        const written = await writeMobileFileBytes({
          dirPath: mobileFolderState.listing.currentPath,
          name: fileName,
          bytes,
        });
        await openMobileFolderPath({
          dirPath: mobileFolderState.listing.currentPath,
          safTreeUri: mobileFolderState.safTreeUri,
          documentId: mobileFolderState.documentId,
          rootLabel: mobileFolderState.rootLabel,
          pushHistory: false,
        });
        const syntheticId = `mobile-fs::${written.path || written.uri || fileName}`;
        setMobileFolderEditSession({
          syntheticId,
          path: written.path,
          uri: written.uri,
          name: fileName,
          mimeType: 'application/pdf',
          dirPath: mobileFolderState.listing.currentPath,
          safTreeUri: mobileFolderState.safTreeUri,
          documentId: mobileFolderState.documentId,
        });
        setActivePdf({
          entry: {
            id: syntheticId,
            name: fileName,
            parentId: ROOT_IDS.DOCUMENTS,
            kind: 'pdf',
            size: bytes.byteLength,
            mimeType: 'application/pdf',
            createdAt: Date.now(),
            modifiedAt: Date.now(),
            trashed: false,
            devicePath: written.path,
            deviceUri: written.uri,
          },
          bytes,
        });
      },
    });
  }, [mobileFolderState, openMobileFolderPath]);

  const handleCreateMobileBlankWord = useCallback(() => {
    if (!mobileFolderState || mobileFolderState.safTreeUri) return;
    setPromptInput('Nouveau_Document.docx');
    setPromptDialog({
      title: `Nouveau document Word dans ${mobileFolderState.rootLabel}`,
      placeholder: 'Nom du document (ex. Note.docx)',
      initialValue: 'Nouveau_Document.docx',
      confirmLabel: 'Créer et éditer',
      onConfirm: async (val) => {
        if (!mobileFolderState || mobileFolderState.safTreeUri) return;
        const clean = val.trim() || 'Nouveau_Document';
        const fileName = clean.toLowerCase().endsWith('.docx') ? clean : `${clean}.docx`;
        const title = fileName.replace(/\.docx$/i, '');
        const initialHtml = `<h1>${title}</h1><p>Commencez à rédiger votre document ici...</p>`;
        const bytes = await htmlToDocxBytes(initialHtml);
        const written = await writeMobileFileBytes({
          dirPath: mobileFolderState.listing.currentPath,
          name: fileName,
          bytes,
        });
        await openMobileFolderPath({
          dirPath: mobileFolderState.listing.currentPath,
          safTreeUri: mobileFolderState.safTreeUri,
          documentId: mobileFolderState.documentId,
          rootLabel: mobileFolderState.rootLabel,
          pushHistory: false,
        });
        const syntheticId = `mobile-fs::${written.path || written.uri || fileName}`;
        const mimeType =
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
        setMobileFolderEditSession({
          syntheticId,
          path: written.path,
          uri: written.uri,
          name: fileName,
          mimeType,
          dirPath: mobileFolderState.listing.currentPath,
          safTreeUri: mobileFolderState.safTreeUri,
          documentId: mobileFolderState.documentId,
        });
        setActiveDoc({
          target: {
            source: 'local',
            fileId: syntheticId,
            name: fileName,
            parentId: ROOT_IDS.DOCUMENTS,
          },
          initialHtml,
        });
      },
    });
  }, [mobileFolderState, openMobileFolderPath]);

  const handleRenameMobileFolderItem = useCallback(
    (item: { name: string; path?: string; uri?: string }) => {
      if (!mobileFolderState) return;
      setPromptInput(item.name);
      setPromptDialog({
        title: 'Renommer sur le mobile',
        placeholder: 'Nouveau nom',
        initialValue: item.name,
        confirmLabel: 'Renommer',
        onConfirm: async (val) => {
          const clean = val
            .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ')
            .replace(/\s+/g, ' ')
            .trim()
            .replace(/\.+$/g, '')
            .trim();
          if (!mobileFolderState || !clean || clean === '.' || clean === '..') {
            if (mobileFolderState) notify('Nom de fichier invalide.');
            return;
          }
          if (clean === item.name) return;
          if (
            (item.path && activePreview?.entry.devicePath === item.path) ||
            (item.uri && activePreview?.entry.deviceUri === item.uri)
          ) {
            setActivePreview(null);
          }
          if (
            (item.path && holdPreview?.entry.devicePath === item.path) ||
            (item.uri && holdPreview?.entry.deviceUri === item.uri)
          ) {
            setHoldPreview(null);
          }
          try {
            const res = await renameMobilePath({
              path: item.path,
              uri: item.uri,
              newName: clean,
            });
            if (!res?.renamed) {
              notify(
                res?.needsAllFilesAccess
                  ? 'Autorisez la gestion de tous les fichiers pour renommer cet élément.'
                  : 'Impossible de renommer cet élément sur le mobile.'
              );
              return;
            }
            await openMobileFolderPath({
              dirPath: mobileFolderState.listing.currentPath,
              safTreeUri: mobileFolderState.safTreeUri,
              documentId: mobileFolderState.documentId,
              rootLabel: mobileFolderState.rootLabel,
            });
            notify('Élément renommé.');
          } catch (err) {
            notify(
              err instanceof Error && err.message
                ? err.message
                : 'Impossible de renommer cet élément sur le mobile.'
            );
          }
        },
      });
    },
    [activePreview, holdPreview, mobileFolderState, notify, openMobileFolderPath]
  );

  const handleDeleteMobileFolderItem = useCallback(
    async (item: { name: string; path?: string; uri?: string }) => {
      if (!mobileFolderState) return;
      try {
        const res = await deleteMobilePath({ path: item.path, uri: item.uri });
        if (res.needsAllFilesAccess) {
          notify('Autorisez la gestion de tous les fichiers pour supprimer.');
          void runDeviceSync({ requestPermission: true, openAllFilesSettings: true });
          return;
        }
        await openMobileFolderPath({
          dirPath: mobileFolderState.listing.currentPath,
          safTreeUri: mobileFolderState.safTreeUri,
          documentId: mobileFolderState.documentId,
          rootLabel: mobileFolderState.rootLabel,
        });
        await refreshData();
        notify(`« ${item.name} » supprimé.`);
      } catch (err) {
        notify(err instanceof Error ? err.message : 'Suppression impossible.');
      }
    },
    [mobileFolderState, notify, openMobileFolderPath, refreshData, runDeviceSync]
  );

  const handleEditRemoteFile = useCallback(
    async (payload: RemoteEditPayload) => {
      const syntheticId = `remote-edit::${Date.now()}::${payload.item.name}`;
      const kind = detectKindFromFilename(payload.item.name, payload.mimeType);
      const nowTs = Date.now();
      const syntheticEntry: FileEntry = {
        id: syntheticId,
        name: payload.item.name,
        parentId: ROOT_IDS.DOWNLOADS,
        kind,
        size: payload.bytes.byteLength,
        mimeType: payload.mimeType || 'application/octet-stream',
        createdAt: nowTs,
        modifiedAt: nowTs,
        trashed: false,
      };
      setRemoteEditSession({
        syntheticId,
        connection: payload.connection,
        subPath: payload.subPath,
        itemName: payload.item.name,
        mimeType: payload.mimeType || 'application/octet-stream',
        item: payload.item,
      });
      if (kind === 'pdf') {
        setActivePdf({ entry: syntheticEntry, bytes: payload.bytes });
      } else if (kind === 'word') {
        const html = await parseWordDocumentToHtml(payload.bytes, payload.item.name);
        setActiveDoc({
          target: {
            source: 'local',
            fileId: syntheticId,
            name: payload.item.name,
            parentId: ROOT_IDS.DOWNLOADS,
          },
          initialHtml: html,
        });
      } else {
        setActivePreview({ entry: syntheticEntry, bytes: payload.bytes });
      }
    },
    []
  );

  const handlePreviewRemoteFile = useCallback(
    async (payload: RemotePreviewPayload) => {
      const syntheticId = `remote-view::${Date.now()}::${payload.item.name}`;
      const kind = detectKindFromFilename(payload.item.name, payload.mimeType);
      const nowTs = Date.now();
      const rawBytes = payload.bytes || new Uint8Array(0);
      const syntheticEntry: FileEntry = {
        id: syntheticId,
        name: payload.item.name,
        parentId: ROOT_IDS.DOWNLOADS,
        kind,
        size: payload.item.size ?? rawBytes.byteLength,
        mimeType: payload.mimeType || 'application/octet-stream',
        createdAt: nowTs,
        modifiedAt: nowTs,
        trashed: false,
      };
      setRemoteEditSession({
        syntheticId,
        connection: payload.connection,
        subPath: payload.subPath,
        itemName: payload.item.name,
        mimeType: payload.mimeType || 'application/octet-stream',
        item: payload.item,
      });
      if (kind === 'pdf' && rawBytes.byteLength > 0) {
        setActivePdf({ entry: syntheticEntry, bytes: rawBytes });
      } else if (kind === 'word' && rawBytes.byteLength > 0) {
        const html = await parseWordDocumentToHtml(rawBytes, payload.item.name);
        setActiveDoc({
          target: {
            source: 'local',
            fileId: syntheticId,
            name: payload.item.name,
            parentId: ROOT_IDS.DOWNLOADS,
          },
          initialHtml: html,
        });
      } else {
        setActivePreview({
          entry: syntheticEntry,
          bytes: rawBytes,
          previewUrl: payload.previewUrl,
        });
      }
    },
    []
  );

  const handlePreviewCloudFile = useCallback(
    async (payload: CloudPreviewPayload) => {
      const syntheticId = `cloud-view::${Date.now()}::${payload.fileName}`;
      const kind = detectKindFromFilename(payload.fileName, payload.mimeType);
      const nowTs = Date.now();
      const syntheticEntry: FileEntry = {
        id: syntheticId,
        name: payload.fileName,
        parentId: ROOT_IDS.DOWNLOADS,
        kind,
        size: payload.bytes.byteLength,
        mimeType: payload.mimeType || 'application/octet-stream',
        createdAt: nowTs,
        modifiedAt: nowTs,
        trashed: false,
      };
      if (kind === 'pdf') {
        setActivePdf({ entry: syntheticEntry, bytes: payload.bytes });
      } else if (kind === 'word') {
        const html = await parseWordDocumentToHtml(payload.bytes, payload.fileName);
        setActiveDoc({
          target: {
            source: 'local',
            fileId: syntheticId,
            name: payload.fileName,
            parentId: ROOT_IDS.DOCUMENTS,
          },
          initialHtml: html,
        });
      } else {
        setActivePreview({ entry: syntheticEntry, bytes: payload.bytes });
      }
    },
    []
  );

  const validSyncRootIds = useMemo(
    () => new Set(linkedWebFolders.map((r) => r.id)),
    [linkedWebFolders]
  );

  const isRecentEntryAvailable = useCallback(
    (f: FileEntry): boolean => {
      if (unavailableRecentIds.has(f.id)) return false;
      const effectiveTs = getRecentTimestamp(f);
      if (effectiveTs <= 0 || Date.now() - effectiveTs > RECENT_MAX_AGE_MS) {
        return false;
      }
      const isDesktopEntry =
        f.source === 'desktop-device' || f.id.startsWith('desktop-fs::');
      if (isDesktopEntry) {
        return isElectronDesktop() && Boolean(f.devicePath);
      }
      const isAndroidEntry =
        f.source === 'android-device' || f.id.startsWith('mobile-fs::');
      if (isAndroidEntry) {
        return isNativeAndroidDevice() && Boolean(f.devicePath || f.deviceUri);
      }
      if (f.source === 'folder-sync') {
        return Boolean(f.syncRootId && validSyncRootIds.has(f.syncRootId));
      }
      if (f.source === 'local' || !f.source) {
        if (localBlobIds !== null && !localBlobIds.has(f.id)) {
          return false;
        }
      }
      return true;
    },
    [RECENT_MAX_AGE_MS, getRecentTimestamp, localBlobIds, unavailableRecentIds, validSyncRootIds]
  );

  const { folderChildCountMap, folderTotalSizeMap, categoryStats, recentPreviewItems } = useMemo(() => {
    const childCounts = new Map<string, number>();
    const childrenByParent = new Map<string, FileEntry[]>();
    const stats = {
      primaryCount: 0,
      downloadsCount: 0,
      imagesCount: 0,
      imagesBytes: 0,
      audioCount: 0,
      audioBytes: 0,
      videosCount: 0,
      videosBytes: 0,
      documentsCount: 0,
      documentsBytes: 0,
      appsCount: 0,
      trashCount: 0,
      trashBytes: 0,
      recentCount: 0,
    };
    const previewCandidates: FileEntry[] = [];

    for (const f of files) {
      if (f.kind !== 'folder' && isHiddenIniFilename(f.name)) continue;
      if (f.trashed) {
        stats.trashCount += 1;
        stats.trashBytes += f.size;
        continue;
      }

      if (f.parentId) {
        childCounts.set(f.parentId, (childCounts.get(f.parentId) || 0) + 1);
        const list = childrenByParent.get(f.parentId);
        if (list) list.push(f);
        else childrenByParent.set(f.parentId, [f]);
      }
      if (f.parentId === ROOT_IDS.PRIMARY) stats.primaryCount += 1;
      if (f.parentId === ROOT_IDS.DOWNLOADS) stats.downloadsCount += 1;

      if (f.kind === 'folder') continue;
      if (isCrucialDeviceOrSystemFile(f)) continue;

      if (isRecentEntryAvailable(f)) {
        stats.recentCount += 1;
        previewCandidates.push(f);
      }

      if (f.kind === 'image' || detectKindFromFilename(f.name, f.mimeType) === 'image') {
        stats.imagesCount += 1;
        stats.imagesBytes += f.size;
      } else if (f.kind === 'audio') {
        stats.audioCount += 1;
        stats.audioBytes += f.size;
      } else if (f.kind === 'video') {
        stats.videosCount += 1;
        stats.videosBytes += f.size;
      } else if (f.kind === 'pdf' || f.kind === 'word' || f.kind === 'document') {
        stats.documentsCount += 1;
        stats.documentsBytes += f.size;
      } else if (f.kind === 'apk') {
        stats.appsCount += 1;
      }
    }

    const totalSizes = new Map<string, number>();
    const activeVis = new Set<string>();
    const computeFolderBytes = (folderId: string): number => {
      const memo = totalSizes.get(folderId);
      if (memo !== undefined) return memo;
      if (activeVis.has(folderId)) return 0;
      activeVis.add(folderId);
      let sum = 0;
      const children = childrenByParent.get(folderId);
      if (children) {
        for (const child of children) {
          if (child.kind === 'folder') {
            sum += computeFolderBytes(child.id);
          } else if (Number.isFinite(child.size) && child.size > 0) {
            sum += child.size;
          }
        }
      }
      activeVis.delete(folderId);
      totalSizes.set(folderId, sum);
      return sum;
    };
    for (const f of files) {
      if (!f.trashed && f.kind === 'folder') {
        computeFolderBytes(f.id);
      }
    }

    previewCandidates.sort((a, b) => getRecentTimestamp(b) - getRecentTimestamp(a));

    return {
      folderChildCountMap: childCounts,
      folderTotalSizeMap: totalSizes,
      categoryStats: stats,
      recentPreviewItems: previewCandidates.slice(0, 80),
    };
  }, [files, getRecentTimestamp, isRecentEntryAvailable]);

  // Verify existence of recent and audio device files on Windows & Android so unavailable files disappear automatically
  useEffect(() => {
    const isViewingAudio = activeTab === 'audition' || activeTab === 'audio_edit';
    const isViewingRecents =
      activeTab === 'local' ||
      (browseView.kind === 'category' && browseView.category === 'recent');
    if (!isViewingRecents && !isViewingAudio) return;
    if (!isElectronDesktop() && !isNativeAndroidDevice()) return;

    const candidates = isViewingAudio
      ? files.filter(
          (f) =>
            !f.trashed &&
            f.kind === 'audio' &&
            !isHiddenIniFilename(f.name) &&
            !isCrucialDeviceOrSystemFile(f) &&
            isRecentEntryAvailable(f)
        )
      : files
          .filter(
            (f) =>
              !f.trashed &&
              f.kind !== 'folder' &&
              !isHiddenIniFilename(f.name) &&
              !isCrucialDeviceOrSystemFile(f) &&
              isRecentEntryAvailable(f)
          )
          .sort((a, b) => getRecentTimestamp(b) - getRecentTimestamp(a))
          .slice(0, 150);

    if (candidates.length === 0) return;

    const verifyKey = `${isViewingAudio ? 'audio' : 'recent'}::${candidates
      .map((c) => `${c.id}:${c.modifiedAt}:${c.devicePath || ''}`)
      .join('|')}`;
    if (verifyKey === lastVerifiedRecentKeyRef.current) return;

    let cancelled = false;
    const timer = window.setTimeout(async () => {
      if (cancelled) return;
      lastVerifiedRecentKeyRef.current = verifyKey;

      if (isElectronDesktop()) {
        const desktopCandidates = candidates.filter(
          (f) =>
            (f.source === 'desktop-device' || f.id.startsWith('desktop-fs::')) &&
            Boolean(f.devicePath) &&
            !/^mtp:\/\//i.test(f.devicePath!)
        );
        const paths = desktopCandidates.map((f) => f.devicePath!);
        if (paths.length === 0) return;
        try {
          const existingItems = await statDesktopPaths(paths);
          if (cancelled) return;
          const existingNormSet = new Set(
            existingItems.map((it) =>
              it.path.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
            )
          );
          const missingEntries = desktopCandidates.filter((f) => {
            const norm = (f.devicePath || '')
              .replace(/\\/g, '/')
              .replace(/\/+$/, '')
              .toLowerCase();
            return norm && !existingNormSet.has(norm);
          });
          if (missingEntries.length > 0) {
            markEntriesUnavailable(missingEntries.map((m) => m.id));
            await removeSyncedEntriesByDevicePaths({
              paths: missingEntries
                .map((m) => m.devicePath)
                .filter((p): p is string => Boolean(p)),
              source: 'desktop-device',
            }).catch(() => {});
            if (!cancelled) void refreshData();
          }
        } catch {
          // Ignore transient stat error
        }
      } else if (isNativeAndroidDevice()) {
        const androidCandidates = candidates.filter(
          (f) =>
            (f.source === 'android-device' || f.id.startsWith('mobile-fs::')) &&
            Boolean(f.devicePath || f.deviceUri)
        );
        if (androidCandidates.length === 0) return;
        const missingIds = await checkAndroidFilesExist(
          androidCandidates.map((f) => ({
            id: f.id,
            path: f.devicePath,
            uri: f.deviceUri,
          }))
        );
        if (cancelled || missingIds.length === 0) return;
        markEntriesUnavailable(missingIds);
        await removeEntriesByIds(missingIds).catch(() => {});
        if (!cancelled) void refreshData();
      }
    }, 180);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [activeTab, browseView, files, isRecentEntryAvailable, markEntriesUnavailable, refreshData]);

  const { photoFolderCounts, folderNameById } = useMemo(() => {
    const idNameMap = new Map<string, string>();
    for (const f of files) {
      if (f.kind === 'folder') {
        idNameMap.set(f.id, f.name);
      }
    }
    const counts = new Map<string, number>();
    for (const f of files) {
      if (
        f.trashed ||
        f.kind === 'folder' ||
        isCrucialDeviceOrSystemFile(f) ||
        !(f.kind === 'image' || detectKindFromFilename(f.name, f.mimeType) === 'image')
      ) {
        continue;
      }
      const folderLabel =
        f.parentFolderName ||
        (f.parentId && idNameMap.get(f.parentId)) ||
        (f.parentId === ROOT_IDS.DOWNLOADS
          ? 'Téléchargements'
          : f.parentId === ROOT_IDS.DCIM
          ? 'Photos'
          : 'Pivot');
      const trimmedLabel = folderLabel.trim();
      if (!trimmedLabel || trimmedLabel.startsWith('.') || trimmedLabel === '0') {
        continue;
      }
      counts.set(trimmedLabel, (counts.get(trimmedLabel) || 0) + 1);
    }
    const sorted = Array.from(counts.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'fr'));
    return { photoFolderCounts: sorted, folderNameById: idNameMap };
  }, [files]);

  // Filtered and sorted items for current view or search query
  const displayedItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    let list: FileEntry[] = [];

    if (q) {
      list = files.filter(
        (f) =>
          !f.trashed &&
          f.name.toLowerCase().includes(q) &&
          (f.kind === 'folder' || (!isCrucialDeviceOrSystemFile(f) && !isHiddenIniFilename(f.name)))
      );
    } else if (browseView.kind === 'folder') {
      if (browseView.folderId === ROOT_IDS.DCIM) {
        list = files.filter((f) => {
          if (f.trashed) return false;
          if (f.kind === 'folder') return f.parentId === ROOT_IDS.DCIM;
          if (isCrucialDeviceOrSystemFile(f)) return false;
          return (
            f.parentId === ROOT_IDS.DCIM ||
            f.kind === 'image' ||
            detectKindFromFilename(f.name, f.mimeType) === 'image'
          );
        });
      } else {
        list = files.filter(
          (f) =>
            !f.trashed &&
            f.parentId === browseView.folderId &&
            (f.kind === 'folder' || !isHiddenIniFilename(f.name))
        );
      }
    } else if (browseView.kind === 'home' && activeTab === 'library' && !isElectronDesktop()) {
      list = files.filter(
        (f) =>
          !f.trashed &&
          f.parentId === ROOT_IDS.PRIMARY &&
          (f.kind === 'folder' || !isHiddenIniFilename(f.name))
      );
    } else if (browseView.kind === 'category') {
      const cat = browseView.category;
      if (cat === 'trash') {
        list = files.filter(
          (f) => f.trashed && (f.kind === 'folder' || !isHiddenIniFilename(f.name))
        );
      } else if (cat === 'images') {
        const activePhotoFilter =
          photoFolderFilter !== 'ALL' &&
          !photoFolderFilter.startsWith('.') &&
          photoFolderFilter !== '0'
            ? photoFolderFilter
            : 'ALL';
        list = files.filter((f) => {
          if (
            f.trashed ||
            f.kind === 'folder' ||
            isCrucialDeviceOrSystemFile(f) ||
            !(f.kind === 'image' || detectKindFromFilename(f.name, f.mimeType) === 'image')
          ) {
            return false;
          }
          if (activePhotoFilter === 'ALL') return true;
          const folderLabel =
            f.parentFolderName ||
            (f.parentId && folderNameById.get(f.parentId)) ||
            (f.parentId === ROOT_IDS.DOWNLOADS
              ? 'Téléchargements'
              : f.parentId === ROOT_IDS.DCIM
              ? 'Photos'
              : 'Pivot');
          return folderLabel === activePhotoFilter;
        });
      } else if (cat === 'audio') {
        list = files.filter((f) => !f.trashed && f.kind === 'audio' && !isCrucialDeviceOrSystemFile(f));
      } else if (cat === 'videos') {
        list = files.filter((f) => !f.trashed && f.kind === 'video' && !isCrucialDeviceOrSystemFile(f));
      } else if (cat === 'documents') {
        list = files.filter(
          (f) =>
            !f.trashed &&
            (f.kind === 'pdf' || f.kind === 'word' || f.kind === 'document') &&
            !isCrucialDeviceOrSystemFile(f)
        );
      } else if (cat === 'downloads') {
        list = files.filter(
          (f) =>
            !f.trashed &&
            f.parentId === ROOT_IDS.DOWNLOADS &&
            (f.kind === 'folder' || !isCrucialDeviceOrSystemFile(f))
        );
      } else if (cat === 'apps') {
        list = files.filter(
          (f) =>
            !f.trashed &&
            (f.kind === 'apk' ||
              (isElectronDesktop() && /\.(exe|msi|msix|appx)$/i.test(f.name)))
        );
      } else if (cat === 'recent') {
        list = files
          .filter(
            (f) =>
              !f.trashed &&
              f.kind !== 'folder' &&
              !isHiddenIniFilename(f.name) &&
              !isCrucialDeviceOrSystemFile(f) &&
              isRecentEntryAvailable(f)
          )
          .sort((a, b) => getRecentTimestamp(b) - getRecentTimestamp(a))
          .slice(0, 150);
      }
    }

    const isRecentCategoryView =
      browseView.kind === 'category' && browseView.category === 'recent';

    return [...list].sort((a, b) => {
      if (a.kind === 'folder' && b.kind !== 'folder') return -1;
      if (a.kind !== 'folder' && b.kind === 'folder') return 1;

      const factor = sortDir === 'asc' ? 1 : -1;
      if (sortField === 'name') return a.name.localeCompare(b.name, 'fr') * factor;
      if (sortField === 'size') return (a.size - b.size) * factor;
      if (sortField === 'kind') return a.kind.localeCompare(b.kind) * factor;
      if (isRecentCategoryView) {
        return (getRecentTimestamp(a) - getRecentTimestamp(b)) * factor;
      }
      return (a.modifiedAt - b.modifiedAt) * factor;
    });
  }, [files, activeTab, browseView, searchQuery, sortField, sortDir, photoFolderFilter, folderNameById, getRecentTimestamp, isRecentEntryAvailable]);

  useEffect(() => {
    setVisibleLimit(60);
  }, [activeTab, browseView, searchQuery, sortField, sortDir, photoFolderFilter]);

  const visibleItems = useMemo(
    () => displayedItems.slice(0, visibleLimit),
    [displayedItems, visibleLimit]
  );

  useEffect(() => {
    const sentinel = loadMoreSentinelRef.current;
    if (!sentinel || visibleLimit >= displayedItems.length) return;
    if (typeof IntersectionObserver === 'undefined') return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisibleLimit((prev) => Math.min(displayedItems.length, prev + 60));
        }
      },
      { rootMargin: '320px' }
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [visibleLimit, displayedItems.length]);

  const breadcrumbs = useMemo(() => {
    if (browseView.kind === 'home' && activeTab === 'library' && !isElectronDesktop()) {
      return [{ id: ROOT_IDS.PRIMARY, name: 'Stockage principal' }];
    }
    if (browseView.kind !== 'folder') return [];
    const trail: Array<{ id: string; name: string }> = [];
    let currentId: string | null = browseView.folderId;
    const map = new Map(files.map((f) => [f.id, f]));

    while (currentId) {
      if (currentId === ROOT_IDS.PRIMARY) {
        trail.unshift({ id: ROOT_IDS.PRIMARY, name: 'Stockage principal' });
        break;
      }
      const found = map.get(currentId);
      if (!found) break;
      trail.unshift({ id: found.id, name: found.name });
      currentId = found.parentId;
    }
    return trail;
  }, [activeTab, browseView, files]);

  const toggleSort = (field: SortField) => {
    if (sortField === field) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortField(field);
      setSortDir(field === 'name' ? 'asc' : 'desc');
    }
  };

  const libraryNetworkEntries = useMemo<NetworkConnection[]>(() => {
    const seen = new Set(
      networks.map((n) => `${n.host.trim().toLowerCase()}:${n.port}`)
    );
    const discoveredExtras: NetworkConnection[] = discoveredLanHosts
      .filter((item) => item.shareAvailable !== false)
      .filter((item) => !seen.has(`${item.host.trim().toLowerCase()}:${item.port}`))
      .map((item) => {
        const rawName = (item.name || item.host).trim();
        const displayName =
          item.protocol === 'SMB' && !/\(smb\)/i.test(rawName)
            ? `${rawName} (SMB)`
            : rawName;
        return {
          id: `discovered-${item.id}`,
          name: displayName,
          protocol: item.protocol,
          host: item.host,
          port: item.port,
          username: 'anonymous',
          anonymous: true,
          connected: true,
          lastSyncedAt: Date.now(),
        };
      });
    return [...networks, ...discoveredExtras];
  }, [discoveredLanHosts, networks]);

  const isLibraryExplorerDefault =
    activeTab === 'library' && browseView.kind === 'home' && !isElectronDesktop();
  const isExploring =
    Boolean(searchQuery.trim()) || browseView.kind !== 'home' || isLibraryExplorerDefault;
  const isGoogleDocsView =
    !searchQuery.trim() &&
    browseView.kind === 'category' &&
    browseView.category === 'google_docs';
  const isDesktopDriveView =
    !searchQuery.trim() && browseView.kind === 'desktop_drive' && Boolean(desktopDriveState);
  const isMobileFolderView =
    !searchQuery.trim() && browseView.kind === 'mobile_folder' && Boolean(mobileFolderState);

  const sortedDesktopItems = useMemo(() => {
    if (!desktopDriveState) return [];
    const factor = sortDir === 'asc' ? 1 : -1;
    return desktopDriveState.items
      .filter((item) => item.isDirectory || !isHiddenIniFilename(item.name))
      .sort((a, b) => {
        if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
        if (sortField === 'name') return a.name.localeCompare(b.name, 'fr') * factor;
        if (sortField === 'size') return (a.size - b.size) * factor;
        return (a.modifiedAt - b.modifiedAt) * factor;
      });
  }, [desktopDriveState, sortField, sortDir]);
  const visibleDesktopItems = useMemo(() => {
    const query = desktopSearchQuery.trim().toLocaleLowerCase('fr');
    if (!query) return sortedDesktopItems;
    return sortedDesktopItems.filter((item) =>
      item.name.toLocaleLowerCase('fr').includes(query)
    );
  }, [desktopSearchQuery, sortedDesktopItems]);

  const desktopItemToEntry = useCallback((item: DesktopFsItem): FileEntry => {
    return {
      id: `desktop-fs::${item.path}`,
      name: item.name,
      parentId: null,
      kind: item.isDirectory
        ? 'folder'
        : detectKindFromFilename(item.name, item.mimeType),
      size: item.size,
      mimeType: item.mimeType,
      createdAt: item.modifiedAt,
      modifiedAt: item.modifiedAt,
      trashed: false,
      source: 'desktop-device',
      devicePath: item.path,
    };
  }, []);

  const handleCopyOrCutDesktopItems = useCallback(
    (items: DesktopFsItem[], mode: 'copy' | 'cut') => {
      if (items.length === 0) return;
      setClipboardState({
        mode,
        sourceKind: 'desktop',
        paths: items.map((i) => i.path),
        items,
      });
      notify(
        `${items.length} élément${items.length > 1 ? 's' : ''} ${
          mode === 'cut' ? 'coupé(s)' : 'copié(s)'
        } — Ctrl+V pour coller.`
      );
    },
    [notify]
  );

  const handleCopyOrCutPivotItems = useCallback(
    (entries: FileEntry[], mode: 'copy' | 'cut') => {
      const valid = entries.filter((e) => !e.isSystem && !e.trashed);
      if (valid.length === 0) return;
      setClipboardState({
        mode,
        sourceKind: 'pivot',
        entries: valid,
      });
      notify(
        `${valid.length} élément${valid.length > 1 ? 's' : ''} ${
          mode === 'cut' ? 'coupé(s)' : 'copié(s)'
        } — Ctrl+V pour coller.`
      );
    },
    [notify]
  );

  const handleCopyOrCutMobileItems = useCallback(
    (entries: FileEntry[], mode: 'copy' | 'cut', safTreeUri?: string) => {
      if (entries.length === 0) return;
      setClipboardState({
        mode,
        sourceKind: 'mobile',
        entries,
        safTreeUri,
      });
      notify(
        `${entries.length} élément${entries.length > 1 ? 's' : ''} ${
          mode === 'cut' ? 'coupé(s) — touchez « Coller » dans le dossier cible.' : 'copié(s) — touchez « Coller » dans le dossier cible.'
        }`
      );
    },
    [notify]
  );

  const isMobilePathSelfOrDescendant = useCallback(
    (srcPath: string | undefined, targetDirPath: string | undefined): boolean => {
      if (!srcPath || !targetDirPath) return false;
      const s = srcPath.replace(/\/+$/, '');
      const t = targetDirPath.replace(/\/+$/, '');
      if (!s || !t) return false;
      return t === s || t.startsWith(`${s}/`);
    },
    []
  );

  const desktopBreadcrumbs = useMemo(() => {
    if (!desktopDriveState) return [] as Array<{ label: string; path: string }>;
    const rootRaw = desktopDriveState.drive.rootPath || '';
    const currentRaw = desktopDriveState.currentPath || '';
    const isMtp = /^mtp:\/\//i.test(currentRaw) || /^mtp:\/\//i.test(rootRaw);
    if (isMtp) {
      const normRoot = rootRaw.replace(/\/+$/, '');
      const normCurr = currentRaw.replace(/\/+$/, '');
      const crumbs: Array<{ label: string; path: string }> = [
        {
          label: desktopDriveState.drive.label || desktopDriveState.drive.letter || 'Mobile USB',
          path: normRoot ? `${normRoot}/` : rootRaw,
        },
      ];
      if (!normCurr || normCurr.toLowerCase() === normRoot.toLowerCase()) {
        return crumbs;
      }
      let remainder = normCurr;
      if (normRoot && normCurr.toLowerCase().startsWith(normRoot.toLowerCase())) {
        remainder = normCurr.slice(normRoot.length).replace(/^\/+/, '');
      }
      const parts = remainder.split('/').filter(Boolean);
      let acc = normRoot;
      for (const part of parts) {
        acc = `${acc}/${part}`;
        let decoded = part;
        try {
          decoded = decodeURIComponent(part);
        } catch {
          // Keep raw segment
        }
        crumbs.push({ label: decoded, path: acc });
      }
      return crumbs;
    }

    const sep = currentRaw.includes('\\') || rootRaw.includes('\\') ? '\\' : '/';
    const normRoot = rootRaw.replace(/[\\/]+$/, '');
    const normCurr = currentRaw.replace(/[\\/]+$/, '');
    const crumbs: Array<{ label: string; path: string }> = [
      {
        label: desktopDriveState.drive.letter || rootRaw || '/',
        path: rootRaw || (sep === '/' ? '/' : `${normRoot}\\`),
      },
    ];
    if (!normCurr || normCurr.toLowerCase() === normRoot.toLowerCase()) {
      return crumbs;
    }
    let remainder = normCurr;
    if (normRoot && normCurr.toLowerCase().startsWith(normRoot.toLowerCase())) {
      remainder = normCurr.slice(normRoot.length).replace(/^[\\/]+/, '');
    }
    const parts = remainder.split(/[\\/]+/).filter(Boolean);
    let acc = normRoot;
    for (const part of parts) {
      acc = acc ? `${acc}${sep}${part}` : `${sep}${part}`;
      crumbs.push({ label: part, path: acc });
    }
    return crumbs;
  }, [desktopDriveState]);

  const activeMobileRoot = useMemo(() => {
    const fallbackRoot: DeviceStorageRoot = {
      id: 'primary',
      label: 'Stockage interne',
      path: '/storage/emulated/0',
      kind: 'internal',
      totalBytes: storageStats?.totalBytes || 0,
      freeBytes: storageStats?.freeBytes || 0,
    };
    const currPath = mobileFolderState?.listing.currentPath || '';
    if (currPath && mobileRoots.roots.length > 0) {
      const matched = mobileRoots.roots
        .slice()
        .sort((a, b) => b.path.length - a.path.length)
        .find((r) => currPath.startsWith(r.path));
      if (matched) return matched;
    }
    return mobileRoots.roots[0] || fallbackRoot;
  }, [mobileFolderState?.listing.currentPath, mobileRoots.roots, storageStats]);

  const mobileQuickAccessFolders = useMemo(() => {
    const base = (activeMobileRoot.path || '/storage/emulated/0').replace(/\/+$/, '');
    return [
      { key: 'music', label: 'Musique', path: `${base}/Music` },
      { key: 'download', label: 'Téléchargements', path: `${base}/Download` },
      { key: 'documents', label: 'Documents', path: `${base}/Documents` },
      { key: 'pictures', label: 'Images', path: `${base}/Pictures` },
      { key: 'movies', label: 'Vidéos', path: `${base}/Movies` },
      { key: 'dcim', label: 'Appareil photo', path: `${base}/DCIM` },
    ];
  }, [activeMobileRoot.path]);

  const mobileBreadcrumbs = useMemo(() => {
    if (!mobileFolderState) return [] as Array<{ label: string; path: string }>;
    if (mobileFolderState.safTreeUri) {
      return [
        {
          label: mobileFolderState.rootLabel || 'Dossier SAF',
          path: mobileFolderState.listing.currentPath || '',
        },
      ];
    }
    const normRoot = (activeMobileRoot.path || '/storage/emulated/0').replace(/\/+$/, '');
    const normCurr = (mobileFolderState.listing.currentPath || normRoot).replace(/\/+$/, '');
    const crumbs: Array<{ label: string; path: string }> = [
      {
        label: activeMobileRoot.label || 'Stockage interne',
        path: normRoot,
      },
    ];
    if (!normCurr || normCurr === normRoot) return crumbs;
    let remainder = normCurr;
    if (normRoot && normCurr.startsWith(normRoot)) {
      remainder = normCurr.slice(normRoot.length).replace(/^\/+/, '');
    } else {
      remainder = normCurr.replace(/^\/+/, '');
    }
    const parts = remainder.split('/').filter(Boolean);
    let acc = normRoot && normCurr.startsWith(normRoot) ? normRoot : '';
    for (const part of parts) {
      acc = acc ? `${acc}/${part}` : `/${part}`;
      crumbs.push({ label: part, path: acc });
    }
    return crumbs;
  }, [activeMobileRoot.label, activeMobileRoot.path, mobileFolderState]);

  const sortedMobileDirectories = useMemo(() => {
    if (!mobileFolderState) return [];
    const factor = sortDir === 'asc' ? 1 : -1;
    return [...mobileFolderState.listing.directories].sort((a, b) => {
      if (sortField === 'size') {
        const keyA = a.safTreeUri
          ? `saf::${a.safTreeUri}::${a.documentId || ''}`
          : normalizeMobileSizeKey(a.path || a.documentId || '');
        const keyB = b.safTreeUri
          ? `saf::${b.safTreeUri}::${b.documentId || ''}`
          : normalizeMobileSizeKey(b.path || b.documentId || '');
        const sizeA = mobileFolderSizeCache[keyA] ?? -1;
        const sizeB = mobileFolderSizeCache[keyB] ?? -1;
        if (sizeA !== sizeB) return (sizeA - sizeB) * factor;
      }
      return a.name.localeCompare(b.name, 'fr') * factor;
    });
  }, [mobileFolderSizeCache, mobileFolderState, normalizeMobileSizeKey, sortDir, sortField]);

  const sortedMobileFiles = useMemo(() => {
    if (!mobileFolderState) return [];
    const factor = sortDir === 'asc' ? 1 : -1;
    return [...mobileFolderState.listing.files].sort((a, b) => {
      if (sortField === 'name') return a.name.localeCompare(b.name, 'fr') * factor;
      if (sortField === 'size') return (a.size - b.size) * factor;
      return ((a.modifiedAt || 0) - (b.modifiedAt || 0)) * factor;
    });
  }, [mobileFolderState, sortDir, sortField]);

  const visibleMobileDirectories = useMemo(() => {
    const q = mobileSearchQuery.trim().toLocaleLowerCase('fr');
    if (!q) return sortedMobileDirectories;
    return sortedMobileDirectories.filter((d) => d.name.toLocaleLowerCase('fr').includes(q));
  }, [mobileSearchQuery, sortedMobileDirectories]);

  const visibleMobileFiles = useMemo(() => {
    const q = mobileSearchQuery.trim().toLocaleLowerCase('fr');
    if (!q) return sortedMobileFiles;
    return sortedMobileFiles.filter((f) => f.name.toLocaleLowerCase('fr').includes(q));
  }, [mobileSearchQuery, sortedMobileFiles]);

  const isDesktopPathSelfOrDescendant = useCallback(
    (srcPath: string, targetDirPath: string): boolean => {
      const isMtp = /^mtp:\/\//i.test(srcPath) || /^mtp:\/\//i.test(targetDirPath);
      if (isMtp) {
        const normMtp = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
        const s = normMtp(srcPath);
        const t = normMtp(targetDirPath);
        if (!s || !t) return false;
        return t === s || t.startsWith(`${s}/`);
      }
      const norm = (p: string) => p.replace(/[\\/]+/g, '\\').replace(/\\+$/, '').toLowerCase();
      const s = norm(srcPath);
      const t = norm(targetDirPath);
      if (!s || !t) return false;
      return t === s || t.startsWith(`${s}\\`);
    },
    []
  );

  const isPivotFolderSelfOrDescendant = useCallback(
    (srcId: string, targetFolderId: string): boolean => {
      if (srcId === targetFolderId) return true;
      const byId = new Map(files.map((f) => [f.id, f]));
      let cur: string | null = targetFolderId;
      const seen = new Set<string>();
      while (cur && !seen.has(cur)) {
        if (cur === srcId) return true;
        seen.add(cur);
        cur = byId.get(cur)?.parentId ?? null;
      }
      return false;
    },
    [files]
  );

  const openContextMenu = useCallback(
    (
      e: React.MouseEvent,
      target: NonNullable<typeof contextMenuState>['target']
    ) => {
      e.preventDefault();
      e.stopPropagation();
      const menuW = 244;
      const menuH = 336;
      const vw = typeof window !== 'undefined' ? window.innerWidth : 1200;
      const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
      const x = Math.max(8, Math.min(e.clientX, vw - menuW - 8));
      const y = Math.max(8, Math.min(e.clientY, vh - menuH - 8));
      setContextMenuState({ x, y, target });
    },
    []
  );

  useEffect(() => {
    if (!contextMenuState) return;
    const closeIfOutside = (ev: Event) => {
      const el = ev.target as HTMLElement | null;
      if (el && el.closest('[data-pivot-context-menu="true"]')) return;
      setContextMenuState(null);
    };
    const closeOnScroll = () => setContextMenuState(null);
    window.addEventListener('pointerdown', closeIfOutside, true);
    window.addEventListener('scroll', closeOnScroll, true);
    return () => {
      window.removeEventListener('pointerdown', closeIfOutside, true);
      window.removeEventListener('scroll', closeOnScroll, true);
    };
  }, [contextMenuState]);

  const handlePasteClipboard = useCallback(
    async (
      overrideTarget?:
        | { kind: 'desktop'; dirPath: string; driveLabel?: string }
        | { kind: 'pivot'; folderId: string }
        | { kind: 'mobile'; dirPath: string; folderName?: string }
    ) => {
      if (!clipboardState) return;
      const clipSnapshot = clipboardState;
      const isCut = clipSnapshot.mode === 'cut';

      const mobileTargetDir =
        overrideTarget?.kind === 'mobile'
          ? overrideTarget.dirPath
          : isMobileFolderView && mobileFolderState && !mobileFolderState.safTreeUri
          ? mobileFolderState.listing.currentPath
          : null;

      if (
        mobileTargetDir &&
        (overrideTarget?.kind === 'mobile' || clipSnapshot.sourceKind === 'mobile')
      ) {
        const targetFolderName =
          overrideTarget?.kind === 'mobile' && overrideTarget.folderName
            ? overrideTarget.folderName
            : mobileTargetDir.split('/').filter(Boolean).pop() || 'dossier mobile';
        if (isCut) setClipboardState(null);

        const mobileEntries =
          clipSnapshot.sourceKind === 'mobile'
            ? clipSnapshot.entries
            : clipSnapshot.sourceKind === 'pivot'
            ? clipSnapshot.entries
            : [];
        if (mobileEntries.length === 0) {
          notify('Sélectionnez un fichier mobile ou Pivot pour coller ici.');
          return;
        }
        const mobileConflictCheck = await askConflictActionIfNeeded({
          items: mobileEntries.map((entry) => ({
            name: entry.name,
            isDirectory: entry.kind === 'folder',
            id: entry.id,
            sourcePath: entry.devicePath,
          })),
          destination: {
            kind: 'android-path',
            dirPath: mobileTargetDir,
            label: targetFolderName,
          },
          mode: isCut ? 'move' : 'copy',
        });
        if (mobileConflictCheck.resolution === 'cancel') return;
        const mobileConflictAction: 'overwrite' | 'keep-both' | 'skip' | undefined =
          mobileConflictCheck.resolution === 'proceed'
            ? undefined
            : mobileConflictCheck.resolution;
        if (isCut) setClipboardState(null);

        const activeMobileSnap = mobileFolderState;
        startBackgroundTransfer({
          title:
            mobileEntries.length === 1
              ? `${isCut ? 'Déplacement' : 'Copie'} de « ${mobileEntries[0].name} »`
              : `${isCut ? 'Déplacement' : 'Copie'} de ${mobileEntries.length} éléments`,
          destinationLabel: targetFolderName,
          totalItems: Math.max(1, mobileEntries.length),
          run: async (reporter) => {
            let processed = 0;
            let needsAllFiles = false;
            let lastErr: string | null = null;
            for (const entry of mobileEntries) {
              if (
                mobileConflictAction === 'skip' &&
                mobileConflictCheck.conflictNames.has(entry.name.toLowerCase())
              ) {
                reporter.advance({ items: 1, bytes: 0, currentItemName: entry.name });
                continue;
              }
              if (
                entry.kind === 'folder' &&
                isMobilePathSelfOrDescendant(entry.devicePath, mobileTargetDir)
              ) {
                lastErr = `Impossible de transférer « ${entry.name} » dans lui-même.`;
                reporter.advance({ items: 1, bytes: 0, currentItemName: entry.name });
                continue;
              }
              reporter.setCurrentItem(entry.name);
              if (
                entry.id.startsWith('mobile-fs::') ||
                entry.id.startsWith('mobile-dir::')
              ) {
                const res = await transferMobilePath({
                  sourcePath: entry.devicePath,
                  sourceUri: entry.deviceUri,
                  safTreeUri:
                    entry.safTreeUri ||
                    (clipSnapshot.sourceKind === 'mobile'
                      ? clipSnapshot.safTreeUri
                      : undefined) ||
                    activeMobileSnap?.safTreeUri,
                  documentId:
                    entry.documentId ||
                    (entry.id.startsWith('mobile-dir::')
                      ? entry.id.slice('mobile-dir::'.length)
                      : undefined),
                  targetDirPath: mobileTargetDir,
                  name: entry.name,
                  mode: isCut ? 'move' : 'copy',
                  isDirectory: entry.kind === 'folder',
                  conflictAction: mobileConflictAction,
                });
                if (res.ok) {
                  processed += 1;
                } else {
                  if (res.needsAllFilesAccess) needsAllFiles = true;
                  if (res.error && !lastErr) lastErr = res.error;
                }
              } else {
                const dest: MoveDestination = {
                  kind: 'android-path',
                  dirPath: mobileTargetDir,
                  folderName: targetFolderName,
                  pivotParentId: mapDeviceDirPathToPivotRoot(mobileTargetDir, entry.kind),
                  mode: isCut ? 'move' : 'copy',
                };
                const res = isCut
                  ? await moveEntriesToDestination([entry.id], dest, undefined, mobileConflictAction)
                  : await copyEntriesToDestination([entry.id], dest, undefined, mobileConflictAction);
                processed += isCut
                  ? (res as { movedCount: number }).movedCount
                  : (res as { copiedCount: number }).copiedCount;
                if (res.needsAllFilesAccess) needsAllFiles = true;
              }
              reporter.advance({
                items: 1,
                bytes: entry.size || 0,
                currentItemName: entry.name,
              });
            }
            if (activeMobileSnap) {
              await openMobileFolderPath({
                dirPath: activeMobileSnap.listing.currentPath,
                safTreeUri: activeMobileSnap.safTreeUri,
                documentId: activeMobileSnap.documentId,
                rootLabel: activeMobileSnap.rootLabel,
                pushHistory: false,
              });
            }
            await refreshData();
            if (needsAllFiles && isNativeAndroidDevice()) {
              const msg =
                'Autorisez « Accès tous les fichiers » pour transférer sur le mobile.';
              notify(msg);
              void runDeviceSync({ requestPermission: true, openAllFilesSettings: true });
              throw new Error(msg);
            }
            if (processed === 0 && lastErr) {
              notify(lastErr);
              throw new Error(lastErr);
            }
            if (processed === 0) {
              const msg = 'Impossible de transférer vers ce dossier.';
              notify(msg);
              throw new Error(msg);
            }
            const summary = `${processed} élément${processed > 1 ? 's' : ''} ${
              isCut ? 'déplacé(s)' : 'copié(s)'
            } vers « ${targetFolderName} ».`;
            notify(summary);
            return summary;
          },
        });
        return;
      }

      const desktopTargetDir =
        overrideTarget?.kind === 'desktop'
          ? overrideTarget.dirPath
          : isDesktopDriveView && desktopDriveState
          ? desktopDriveState.currentPath
          : null;

      if (desktopTargetDir) {
        const targetDrive = desktopDriveState?.drive ?? desktopDrives[0];
        const destLabel =
          overrideTarget?.kind === 'desktop' && overrideTarget.driveLabel
            ? overrideTarget.driveLabel
            : desktopTargetDir.split(/[\\/]+/).filter(Boolean).pop() ||
              targetDrive?.letter ||
              'Disque PC';
        if (isCut) setClipboardState(null);

        const countSnapshot =
          clipSnapshot.sourceKind === 'desktop'
            ? clipSnapshot.paths.length
            : clipSnapshot.entries.length;
        if (clipSnapshot.sourceKind === 'mobile') {
          notify('Impossible de coller des éléments mobile directement sur un disque PC.');
          return;
        }
        const title =
          countSnapshot === 1
            ? `${isCut ? 'Déplacement' : 'Copie'} de « ${
                clipSnapshot.sourceKind === 'desktop'
                  ? clipSnapshot.items[0]?.name || 'élément'
                  : clipSnapshot.entries[0]?.name || 'élément'
              } »`
            : `${isCut ? 'Déplacement' : 'Copie'} de ${countSnapshot} éléments`;

        const activeCurrentPath = desktopDriveState?.currentPath;

        startBackgroundTransfer({
          title,
          destinationLabel: destLabel,
          totalItems: Math.max(1, countSnapshot),
          run: async (reporter) => {
            if (clipSnapshot.sourceKind === 'desktop') {
              const validPaths = clipSnapshot.paths.filter(
                (p) => !isDesktopPathSelfOrDescendant(p, desktopTargetDir)
              );
              if (validPaths.length === 0) {
                throw new Error('Impossible de coller un dossier dans lui-même.');
              }
              const countTree = async (
                p: string,
                isDir: boolean,
                size: number
              ): Promise<{ items: number; bytes: number }> => {
                if (!isDir) return { items: 1, bytes: size || 0 };
                const listing = await listDesktopDirectory(p).catch(() => ({
                  items: [] as DesktopFsItem[],
                }));
                let items = 1;
                let bytes = 0;
                for (const ch of listing.items || []) {
                  const sub = await countTree(ch.path, ch.isDirectory, ch.size);
                  items += sub.items;
                  bytes += sub.bytes;
                }
                return { items, bytes };
              };
              const counts = new Map<string, { items: number; bytes: number }>();
              let totalItems = 0;
              let totalBytes = 0;
              for (const item of clipSnapshot.items) {
                if (!validPaths.includes(item.path)) continue;
                const c = await countTree(item.path, item.isDirectory, item.size);
                counts.set(item.path, c);
                totalItems += c.items;
                totalBytes += c.bytes;
              }
              reporter.setTotals(Math.max(1, totalItems), totalBytes);

              const desktopConflictCheck = await askConflictActionIfNeeded({
                items: validPaths.map((p) => {
                  const meta = clipSnapshot.items.find((it) => it.path === p);
                  return {
                    name: p.split(/[\\/]+/).filter(Boolean).pop() || p,
                    isDirectory: meta?.isDirectory,
                    sourcePath: p,
                  };
                }),
                destination: {
                  kind: 'desktop-path',
                  dirPath: desktopTargetDir,
                  label: destLabel,
                },
                mode: isCut ? 'move' : 'copy',
              });
              if (desktopConflictCheck.resolution === 'cancel') {
                return 'Transfert annulé.';
              }
              const desktopConflictAction: 'overwrite' | 'keep-both' | 'skip' | undefined =
                desktopConflictCheck.resolution === 'proceed'
                  ? undefined
                  : desktopConflictCheck.resolution;

              let processed = 0;
              const errors: string[] = [];
              for (const p of validPaths) {
                const name = p.split(/[\\/]+/).filter(Boolean).pop() || p;
                reporter.setCurrentItem(name);
                const res = isCut
                  ? await moveDesktopPaths([p], desktopTargetDir, desktopConflictAction)
                  : await copyDesktopPaths([p], desktopTargetDir, desktopConflictAction);
                processed += res.processedCount;
                if (res.errors.length > 0) errors.push(...res.errors);
                const c = counts.get(p) ?? { items: 1, bytes: 0 };
                reporter.advance({ items: c.items, bytes: c.bytes, currentItemName: name });
              }
              if (targetDrive && activeCurrentPath) {
                await openDesktopDrivePath(targetDrive, activeCurrentPath);
              }
              await refreshData();
              if (errors.length > 0 && processed === 0) {
                throw new Error(errors[0]);
              }
              const summary = `${processed} élément${processed > 1 ? 's' : ''} ${
                isCut ? 'déplacé(s)' : 'collé(s)'
              }.`;
              notify(summary);
              return summary;
            } else {
              const ids = clipSnapshot.entries.map((e) => e.id);
              const desktopConflictCheck = await askConflictActionIfNeeded({
                items: clipSnapshot.entries.map((e) => ({
                  name: e.name,
                  isDirectory: e.kind === 'folder',
                  id: e.id,
                  sourcePath: e.devicePath,
                })),
                destination: {
                  kind: 'desktop-path',
                  dirPath: desktopTargetDir,
                  label: destLabel,
                },
                mode: isCut ? 'move' : 'copy',
              });
              if (desktopConflictCheck.resolution === 'cancel') {
                return 'Transfert annulé.';
              }
              const desktopConflictAction: 'overwrite' | 'keep-both' | 'skip' | undefined =
                desktopConflictCheck.resolution === 'proceed'
                  ? undefined
                  : desktopConflictCheck.resolution;

              const dest: MoveDestination = {
                kind: 'desktop-path',
                dirPath: desktopTargetDir,
                driveLabel: destLabel,
                mode: isCut ? 'move' : 'copy',
              };
              let processed = 0;
              for (const entry of clipSnapshot.entries) {
                reporter.setCurrentItem(entry.name);
                const res = isCut
                  ? await moveEntriesToDestination([entry.id], dest, undefined, desktopConflictAction)
                  : await copyEntriesToDestination([entry.id], dest, undefined, desktopConflictAction);
                processed += isCut
                  ? (res as { movedCount: number }).movedCount
                  : (res as { copiedCount: number }).copiedCount;
                reporter.advance({
                  items: 1,
                  bytes: entry.size || 0,
                  currentItemName: entry.name,
                });
              }
              if (ids.length > 0 && targetDrive && activeCurrentPath) {
                await openDesktopDrivePath(targetDrive, activeCurrentPath);
              }
              await refreshData();
              const summary = `${processed} élément${processed > 1 ? 's' : ''} ${
                isCut ? 'déplacé(s)' : 'collé(s)'
              }.`;
              notify(summary);
              return summary;
            }
          },
        });
        return;
      }

      const pivotTargetFolderId =
        overrideTarget?.kind === 'pivot'
          ? overrideTarget.folderId
          : browseView.kind === 'folder'
          ? browseView.folderId
          : null;

      if (pivotTargetFolderId) {
        if (clipSnapshot.sourceKind === 'mobile') {
          notify('Utilisez « Déplacer vers... » pour transférer depuis le mobile vers Pivot.');
          return;
        }
        if (isCut) setClipboardState(null);
        const targetFolderName =
          files.find((f) => f.id === pivotTargetFolderId)?.name || 'dossier Pivot';
        const countSnapshot =
          clipSnapshot.sourceKind === 'desktop'
            ? clipSnapshot.paths.length
            : clipSnapshot.entries.length;
        const title =
          countSnapshot === 1
            ? `${isCut ? 'Déplacement' : 'Copie'} de « ${
                clipSnapshot.sourceKind === 'desktop'
                  ? clipSnapshot.items[0]?.name || 'élément'
                  : clipSnapshot.entries[0]?.name || 'élément'
              } »`
            : `${isCut ? 'Déplacement' : 'Copie'} de ${countSnapshot} éléments`;

        startBackgroundTransfer({
          title,
          destinationLabel: targetFolderName,
          totalItems: Math.max(1, countSnapshot),
          run: async (reporter) => {
            if (clipSnapshot.sourceKind === 'pivot') {
              const validEntries = clipSnapshot.entries.filter(
                (e) =>
                  e.kind !== 'folder' ||
                  !isPivotFolderSelfOrDescendant(e.id, pivotTargetFolderId)
              );
              if (validEntries.length === 0) {
                throw new Error('Impossible de coller un dossier dans lui-même.');
              }
              const pivotConflictCheck = await askConflictActionIfNeeded({
                items: validEntries.map((entry) => ({
                  name: entry.name,
                  isDirectory: entry.kind === 'folder',
                  id: entry.id,
                })),
                destination: {
                  kind: 'pivot-folder',
                  folderId: pivotTargetFolderId,
                  label: targetFolderName,
                },
                mode: isCut ? 'move' : 'copy',
              });
              if (pivotConflictCheck.resolution === 'cancel') {
                return 'Transfert annulé.';
              }
              const pivotConflictAction: 'overwrite' | 'keep-both' | 'skip' | undefined =
                pivotConflictCheck.resolution === 'proceed'
                  ? undefined
                  : pivotConflictCheck.resolution;

              const dest: MoveDestination = {
                kind: 'pivot-folder',
                folderId: pivotTargetFolderId,
                mode: isCut ? 'move' : 'copy',
              };
              let processed = 0;
              for (const entry of validEntries) {
                reporter.setCurrentItem(entry.name);
                const res = isCut
                  ? await moveEntriesToDestination([entry.id], dest, undefined, pivotConflictAction)
                  : await copyEntriesToDestination([entry.id], dest, undefined, pivotConflictAction);
                processed += isCut
                  ? (res as { movedCount: number }).movedCount
                  : (res as { copiedCount: number }).copiedCount;
                reporter.advance({
                  items: 1,
                  bytes: entry.size || 0,
                  currentItemName: entry.name,
                });
              }
              await refreshData();
              const summary = `${processed} élément${processed > 1 ? 's' : ''} ${
                isCut ? 'déplacé(s)' : 'collé(s)'
              }.`;
              notify(summary);
              return summary;
            } else {
              const importDesktopPathToPivot = async (
                srcPath: string,
                name: string,
                isDir: boolean,
                mimeType: string,
                parentFolderId: string
              ) => {
                if (isDir) {
                  reporter.setCurrentItem(name);
                  const created = await createFolder(name, parentFolderId);
                  const listing = await listDesktopDirectory(srcPath);
                  for (const child of listing.items) {
                    await importDesktopPathToPivot(
                      child.path,
                      child.name,
                      child.isDirectory,
                      child.mimeType,
                      created.id
                    );
                  }
                  reporter.advance({ items: 1, bytes: 0, currentItemName: name });
                  return;
                }
                // Zero-copy policy: never copy disk files into Pivot's internal storage or delete the source.
                reporter.advance({ items: 1, bytes: 0, currentItemName: name });
              };

              let processed = 0;
              for (const item of clipSnapshot.items) {
                await importDesktopPathToPivot(
                  item.path,
                  item.name,
                  item.isDirectory,
                  item.mimeType,
                  pivotTargetFolderId
                );
                processed += 1;
              }
              await refreshData();
              const summary =
                'Mode sans copie actif : aucun fichier PC n’a été dupliqué ni supprimé.';
              notify(summary);
              return summary;
            }
          },
        });
      }
    },
    [
      askConflictActionIfNeeded,
      browseView,
      clipboardState,
      desktopDriveState,
      desktopDrives,
      files,
      isDesktopDriveView,
      isDesktopPathSelfOrDescendant,
      isMobileFolderView,
      isMobilePathSelfOrDescendant,
      isPivotFolderSelfOrDescendant,
      mobileFolderState,
      notify,
      openDesktopDrivePath,
      openMobileFolderPath,
      refreshData,
      runDeviceSync,
    ]
  );

  const handleBatchDeleteDesktop = useCallback(
    async (paths: string[]) => {
      if (paths.length === 0 || !desktopDriveState) return;
      const byPath = new Map(desktopDriveState.items.map((i) => [i.path, i]));
      let deleted = 0;
      for (const p of paths) {
        const item = byPath.get(p);
        if (!item) continue;
        try {
          await deleteDesktopPath(item.path, item.isDirectory);
          deleted += 1;
        } catch {
          // Ignore individual failures
        }
      }
      clearSelection();
      await openDesktopDrivePath(desktopDriveState.drive, desktopDriveState.currentPath);
      await refreshData();
      notify(`${deleted} élément${deleted > 1 ? 's' : ''} déplacé${deleted > 1 ? 's' : ''} vers la Corbeille Windows.`);
    },
    [clearSelection, desktopDriveState, notify, openDesktopDrivePath, refreshData]
  );

  const handleBatchDeleteMobile = useCallback(
    async (keys: string[]) => {
      if (keys.length === 0 || !mobileFolderState) return;
      let deleted = 0;
      let needsAllFiles = false;
      for (const key of keys) {
        if (key.startsWith('mobile-dir::')) {
          const dirKey = key.slice('mobile-dir::'.length);
          const dir = mobileFolderState.listing.directories.find(
            (d) => (d.path || d.documentId) === dirKey
          );
          if (!dir) continue;
          const res = await deleteMobilePath({ path: dir.path, uri: dir.uri }).catch(() => ({
            deleted: false,
            needsAllFilesAccess: false,
          }));
          if (res.deleted) deleted += 1;
          if (res.needsAllFilesAccess) needsAllFiles = true;
        } else if (key.startsWith('mobile-fs::')) {
          const fileKey = key.slice('mobile-fs::'.length);
          const file = mobileFolderState.listing.files.find(
            (f) => (f.path || f.uri) === fileKey
          );
          if (!file) continue;
          const res = await deleteMobilePath({ path: file.path, uri: file.uri }).catch(() => ({
            deleted: false,
            needsAllFilesAccess: false,
          }));
          if (res.deleted) deleted += 1;
          if (res.needsAllFilesAccess) needsAllFiles = true;
        }
      }
      clearSelection();
      await openMobileFolderPath({
        dirPath: mobileFolderState.listing.currentPath,
        safTreeUri: mobileFolderState.safTreeUri,
        documentId: mobileFolderState.documentId,
        rootLabel: mobileFolderState.rootLabel,
        pushHistory: false,
      });
      await refreshData();
      if (needsAllFiles && isNativeAndroidDevice()) {
        notify('Autorisez « Accès tous les fichiers » pour supprimer librement.');
        void runDeviceSync({ requestPermission: true, openAllFilesSettings: true });
      } else {
        notify(`${deleted} élément${deleted > 1 ? 's' : ''} supprimé${deleted > 1 ? 's' : ''}.`);
      }
    },
    [clearSelection, mobileFolderState, notify, openMobileFolderPath, refreshData, runDeviceSync]
  );

  const handleDesktopDropToTarget = useCallback(
    async (targetDirPath: string, copyInsteadOfMove: boolean) => {
      internalDropHandledRef.current = true;
      setNativeOutboundDragActive(false);
      const activeDrag = dragPayloadRef.current ?? dragPayload;
      dragPayloadRef.current = null;
      setDragPayload(null);
      setDropTargetKey(null);
      if (!activeDrag || activeDrag.sourceKind !== 'desktop' || !desktopDriveState) {
        return;
      }
      const validPaths = activeDrag.paths.filter(
        (p) => !isDesktopPathSelfOrDescendant(p, targetDirPath)
      );
      const itemsSnapshot = desktopDriveState.items;
      const activeDrive = desktopDriveState.drive;
      const activeCurrentPath = desktopDriveState.currentPath;
      if (validPaths.length === 0) return;

      clearSelection();
      const destLabel =
        targetDirPath.split(/[\\/]+/).filter(Boolean).pop() || targetDirPath;
      const title =
        validPaths.length === 1
          ? `${copyInsteadOfMove ? 'Copie' : 'Déplacement'} de « ${
              validPaths[0].split(/[\\/]+/).filter(Boolean).pop() || validPaths[0]
            } »`
          : `${copyInsteadOfMove ? 'Copie' : 'Déplacement'} de ${validPaths.length} éléments`;

      const dropConflictCheck = await askConflictActionIfNeeded({
        items: validPaths.map((p) => {
          const meta = itemsSnapshot.find((i) => i.path === p);
          return {
            name: p.split(/[\\/]+/).filter(Boolean).pop() || p,
            isDirectory: meta?.isDirectory,
            sourcePath: p,
          };
        }),
        destination: {
          kind: 'desktop-path',
          dirPath: targetDirPath,
          label: destLabel,
        },
        mode: copyInsteadOfMove ? 'copy' : 'move',
      });
      if (dropConflictCheck.resolution === 'cancel') return;
      const dropConflictAction: 'overwrite' | 'keep-both' | 'skip' | undefined =
        dropConflictCheck.resolution === 'proceed' ? undefined : dropConflictCheck.resolution;

      startBackgroundTransfer({
        title,
        destinationLabel: destLabel,
        totalItems: Math.max(1, validPaths.length),
        run: async (reporter) => {
          const itemMap = new Map(itemsSnapshot.map((i) => [i.path, i]));
          const countTree = async (
            p: string,
            isDir: boolean,
            size: number
          ): Promise<{ items: number; bytes: number }> => {
            if (!isDir) return { items: 1, bytes: size || 0 };
            const listing = await listDesktopDirectory(p).catch(() => ({
              items: [] as DesktopFsItem[],
            }));
            let items = 1;
            let bytes = 0;
            for (const ch of listing.items || []) {
              const sub = await countTree(ch.path, ch.isDirectory, ch.size);
              items += sub.items;
              bytes += sub.bytes;
            }
            return { items, bytes };
          };
          const counts = new Map<string, { items: number; bytes: number }>();
          let totalItems = 0;
          let totalBytes = 0;
          for (const p of validPaths) {
            const meta = itemMap.get(p);
            const c = await countTree(p, meta?.isDirectory ?? true, meta?.size ?? 0);
            counts.set(p, c);
            totalItems += c.items;
            totalBytes += c.bytes;
          }
          reporter.setTotals(Math.max(1, totalItems), totalBytes);

          let processed = 0;
          const errors: string[] = [];
          for (const p of validPaths) {
            const name = p.split(/[\\/]+/).filter(Boolean).pop() || p;
            reporter.setCurrentItem(name);
            const res = copyInsteadOfMove
              ? await copyDesktopPaths([p], targetDirPath, dropConflictAction)
              : await moveDesktopPaths([p], targetDirPath, dropConflictAction);
            processed += res.processedCount;
            if (res.errors.length > 0) errors.push(...res.errors);
            const c = counts.get(p) ?? { items: 1, bytes: 0 };
            reporter.advance({ items: c.items, bytes: c.bytes, currentItemName: name });
          }

          await openDesktopDrivePath(activeDrive, activeCurrentPath);
          await refreshData();
          if (errors.length > 0 && processed === 0) {
            notify(errors[0]);
            throw new Error(errors[0]);
          }
          const summary = `${processed} élément${processed > 1 ? 's' : ''} ${
            copyInsteadOfMove ? 'copié(s)' : 'déplacé(s)'
          }.`;
          notify(summary);
          return summary;
        },
      });
    },
    [
      askConflictActionIfNeeded,
      clearSelection,
      desktopDriveState,
      dragPayload,
      isDesktopPathSelfOrDescendant,
      notify,
      openDesktopDrivePath,
      refreshData,
    ]
  );

  const handleMobileDropToTarget = useCallback(
    async (
      targetDirPath: string,
      targetFolderName: string,
      copyInsteadOfMove: boolean
    ) => {
      internalDropHandledRef.current = true;
      setNativeOutboundDragActive(false);
      const activeDrag = dragPayloadRef.current ?? dragPayload;
      dragPayloadRef.current = null;
      setDragPayload(null);
      setDropTargetKey(null);
      if (!activeDrag || activeDrag.sourceKind !== 'mobile' || !mobileFolderState) {
        return;
      }
      const validEntries = activeDrag.entries.filter(
        (entry) =>
          entry.kind !== 'folder' ||
          !isMobilePathSelfOrDescendant(entry.devicePath, targetDirPath)
      );
      if (validEntries.length === 0) return;

      const mobileDropConflict = await askConflictActionIfNeeded({
        items: validEntries.map((entry) => ({
          name: entry.name,
          isDirectory: entry.kind === 'folder',
          id: entry.id,
          sourcePath: entry.devicePath,
        })),
        destination: {
          kind: 'android-path',
          dirPath: targetDirPath,
          label: targetFolderName,
        },
        mode: copyInsteadOfMove ? 'copy' : 'move',
      });
      if (mobileDropConflict.resolution === 'cancel') return;
      const mobileDropConflictAction: 'overwrite' | 'keep-both' | 'skip' | undefined =
        mobileDropConflict.resolution === 'proceed' ? undefined : mobileDropConflict.resolution;

      const activeMobileSnap = mobileFolderState;
      clearSelection();
      startBackgroundTransfer({
        title:
          validEntries.length === 1
            ? `${copyInsteadOfMove ? 'Copie' : 'Déplacement'} de « ${validEntries[0].name} »`
            : `${copyInsteadOfMove ? 'Copie' : 'Déplacement'} de ${validEntries.length} éléments`,
        destinationLabel: targetFolderName,
        totalItems: Math.max(1, validEntries.length),
        run: async (reporter) => {
          let processed = 0;
          let needsAllFiles = false;
          let lastErr: string | null = null;
          for (const entry of validEntries) {
            if (
              mobileDropConflictAction === 'skip' &&
              mobileDropConflict.conflictNames.has(entry.name.toLowerCase())
            ) {
              reporter.advance({ items: 1, bytes: 0, currentItemName: entry.name });
              continue;
            }
            reporter.setCurrentItem(entry.name);
            const res = await transferMobilePath({
              sourcePath: entry.devicePath,
              sourceUri: entry.deviceUri,
              safTreeUri: entry.safTreeUri || activeDrag.safTreeUri || activeMobileSnap.safTreeUri,
              documentId:
                entry.documentId ||
                (entry.id.startsWith('mobile-dir::')
                  ? entry.id.slice('mobile-dir::'.length)
                  : undefined),
              targetDirPath,
              name: entry.name,
              mode: copyInsteadOfMove ? 'copy' : 'move',
              isDirectory: entry.kind === 'folder',
              conflictAction: mobileDropConflictAction,
            });
            if (res.ok) {
              processed += 1;
            } else {
              if (res.needsAllFilesAccess) needsAllFiles = true;
              if (res.error && !lastErr) lastErr = res.error;
            }
            reporter.advance({
              items: 1,
              bytes: entry.size || 0,
              currentItemName: entry.name,
            });
          }
          await openMobileFolderPath({
            dirPath: activeMobileSnap.listing.currentPath,
            safTreeUri: activeMobileSnap.safTreeUri,
            documentId: activeMobileSnap.documentId,
            rootLabel: activeMobileSnap.rootLabel,
            pushHistory: false,
          });
          await refreshData();
          if (needsAllFiles && isNativeAndroidDevice()) {
            const msg = 'Autorisez « Accès tous les fichiers » pour transférer ici.';
            notify(msg);
            void runDeviceSync({ requestPermission: true, openAllFilesSettings: true });
            throw new Error(msg);
          }
          if (processed === 0 && lastErr) {
            notify(lastErr);
            throw new Error(lastErr);
          }
          const summary = `${processed} élément${processed > 1 ? 's' : ''} ${
            copyInsteadOfMove ? 'copié(s)' : 'déplacé(s)'
          } vers « ${targetFolderName} ».`;
          notify(summary);
          return summary;
        },
      });
    },
    [
      askConflictActionIfNeeded,
      clearSelection,
      dragPayload,
      isMobilePathSelfOrDescendant,
      mobileFolderState,
      notify,
      openMobileFolderPath,
      refreshData,
      runDeviceSync,
    ]
  );

  const handleDesktopDropToPivotTarget = useCallback(
    async (targetFolderId: string, copyInsteadOfMove: boolean, folderName?: string) => {
      internalDropHandledRef.current = true;
      setNativeOutboundDragActive(false);
      const activeDrag = dragPayloadRef.current ?? dragPayload;
      dragPayloadRef.current = null;
      setDragPayload(null);
      setDropTargetKey(null);
      if (!activeDrag || activeDrag.sourceKind !== 'desktop' || !desktopDriveState) {
        return;
      }
      const pathsSnapshot = [...activeDrag.paths];
      if (pathsSnapshot.length === 0) return;
      const itemsSnapshot = [...desktopDriveState.items];
      const activeDrive = desktopDriveState.drive;
      const activeCurrentPath = desktopDriveState.currentPath;
      clearSelection();

      const destLabel = folderName || 'Stockage principal Pivot';
      const firstName =
        pathsSnapshot[0].split(/[\\/]+/).filter(Boolean).pop() || pathsSnapshot[0];

      startBackgroundTransfer({
        title:
          pathsSnapshot.length === 1
            ? `${copyInsteadOfMove ? 'Copie' : 'Déplacement'} de « ${firstName} »`
            : `${copyInsteadOfMove ? 'Copie' : 'Déplacement'} de ${pathsSnapshot.length} éléments`,
        destinationLabel: destLabel,
        totalItems: Math.max(1, pathsSnapshot.length),
        run: async (reporter) => {
          const itemMap = new Map(itemsSnapshot.map((i) => [i.path, i]));
          const importNode = async (
            srcPath: string,
            name: string,
            isDir: boolean,
            mimeType: string,
            parentId: string
          ) => {
            if (isDir) {
              reporter.setCurrentItem(name);
              const created = await createFolder(name, parentId);
              const listing = await listDesktopDirectory(srcPath);
              for (const child of listing.items) {
                await importNode(
                  child.path,
                  child.name,
                  child.isDirectory,
                  child.mimeType,
                  created.id
                );
              }
              reporter.advance({ items: 1, bytes: 0, currentItemName: name });
              return;
            }
            // Zero-copy policy: never copy disk files into Pivot's internal storage or delete the source.
            reporter.advance({ items: 1, bytes: 0, currentItemName: name });
          };

          let processed = 0;
          for (const p of pathsSnapshot) {
            const meta = itemMap.get(p);
            const name = meta?.name || p.split(/[\\/]+/).filter(Boolean).pop() || p;
            await importNode(
              p,
              name,
              meta?.isDirectory ?? false,
              meta?.mimeType || 'application/octet-stream',
              targetFolderId
            );
            processed += 1;
          }

          await openDesktopDrivePath(activeDrive, activeCurrentPath);
          await refreshData();
          const summary = `${processed} élément${processed > 1 ? 's' : ''} ${
            copyInsteadOfMove ? 'copié(s)' : 'déplacé(s)'
          } vers « ${destLabel} ».`;
          notify(summary);
          return summary;
        },
      });
    },
    [clearSelection, desktopDriveState, dragPayload, notify, openDesktopDrivePath, refreshData]
  );

  const handlePivotDropToTarget = useCallback(
    async (targetFolderId: string, copyInsteadOfMove: boolean) => {
      internalDropHandledRef.current = true;
      setNativeOutboundDragActive(false);
      const activeDrag = dragPayloadRef.current ?? dragPayload;
      dragPayloadRef.current = null;
      setDragPayload(null);
      setDropTargetKey(null);
      if (!activeDrag || activeDrag.sourceKind !== 'pivot') {
        return;
      }
      const ids = activeDrag.ids.filter(
        (id) => !isPivotFolderSelfOrDescendant(id, targetFolderId)
      );
      const filesSnapshot = [...files];
      if (ids.length === 0) return;

      clearSelection();
      const targetName =
        filesSnapshot.find((f) => f.id === targetFolderId)?.name || 'dossier Pivot';
      const title =
        ids.length === 1
          ? `${copyInsteadOfMove ? 'Copie' : 'Déplacement'} de « ${
              filesSnapshot.find((f) => f.id === ids[0])?.name || 'élément'
            } »`
          : `${copyInsteadOfMove ? 'Copie' : 'Déplacement'} de ${ids.length} éléments`;

      const pivotDropConflict = await askConflictActionIfNeeded({
        items: ids
          .map((id) => filesSnapshot.find((f) => f.id === id))
          .filter((f): f is FileEntry => Boolean(f))
          .map((f) => ({ name: f.name, isDirectory: f.kind === 'folder', id: f.id })),
        destination: {
          kind: 'pivot-folder',
          folderId: targetFolderId,
          label: targetName,
        },
        mode: copyInsteadOfMove ? 'copy' : 'move',
      });
      if (pivotDropConflict.resolution === 'cancel') return;
      const pivotDropConflictAction: 'overwrite' | 'keep-both' | 'skip' | undefined =
        pivotDropConflict.resolution === 'proceed' ? undefined : pivotDropConflict.resolution;

      startBackgroundTransfer({
        title,
        destinationLabel: targetName,
        totalItems: Math.max(1, ids.length),
        run: async (reporter) => {
          const countTree = (entry: FileEntry): { items: number; bytes: number } => {
            if (entry.kind !== 'folder') return { items: 1, bytes: entry.size || 0 };
            const children = filesSnapshot.filter(
              (f) => !f.trashed && f.parentId === entry.id
            );
            let items = 1;
            let bytes = 0;
            for (const ch of children) {
              const sub = countTree(ch);
              items += sub.items;
              bytes += sub.bytes;
            }
            return { items, bytes };
          };
          const byId = new Map(filesSnapshot.map((f) => [f.id, f]));
          const counts = new Map<string, { items: number; bytes: number }>();
          let totalItems = 0;
          let totalBytes = 0;
          for (const id of ids) {
            const entry = byId.get(id);
            const c = entry ? countTree(entry) : { items: 1, bytes: 0 };
            counts.set(id, c);
            totalItems += c.items;
            totalBytes += c.bytes;
          }
          reporter.setTotals(Math.max(1, totalItems), totalBytes);

          const dest: MoveDestination = {
            kind: 'pivot-folder',
            folderId: targetFolderId,
            mode: copyInsteadOfMove ? 'copy' : 'move',
          };
          let count = 0;
          for (const id of ids) {
            const entry = byId.get(id);
            const name = entry?.name || 'élément';
            reporter.setCurrentItem(name);
            const res = copyInsteadOfMove
              ? await copyEntriesToDestination([id], dest, undefined, pivotDropConflictAction)
              : await moveEntriesToDestination([id], dest, undefined, pivotDropConflictAction);
            count += copyInsteadOfMove
              ? (res as { copiedCount: number }).copiedCount
              : (res as { movedCount: number }).movedCount;
            const c = counts.get(id) ?? { items: 1, bytes: 0 };
            reporter.advance({ items: c.items, bytes: c.bytes, currentItemName: name });
          }

          await refreshData();
          const summary = `${count} élément${count > 1 ? 's' : ''} ${
            copyInsteadOfMove ? 'copié(s)' : 'déplacé(s)'
          }.`;
          notify(summary);
          return summary;
        },
      });
    },
    [
      askConflictActionIfNeeded,
      clearSelection,
      dragPayload,
      files,
      isPivotFolderSelfOrDescendant,
      notify,
      refreshData,
    ]
  );

  const handlePivotDropToDesktopTarget = useCallback(
    async (targetDirPath: string, copyInsteadOfMove: boolean, driveLabel?: string) => {
      internalDropHandledRef.current = true;
      setNativeOutboundDragActive(false);
      const activeDrag = dragPayloadRef.current ?? dragPayload;
      dragPayloadRef.current = null;
      setDragPayload(null);
      setDropTargetKey(null);
      if (!activeDrag || activeDrag.sourceKind !== 'pivot') {
        return;
      }
      const ids = [...activeDrag.ids];
      const filesSnapshot = [...files];
      if (ids.length === 0) return;

      clearSelection();
      const destLabel =
        driveLabel || targetDirPath.split(/[\\/]+/).filter(Boolean).pop() || targetDirPath;
      const byId = new Map(filesSnapshot.map((f) => [f.id, f]));
      const title =
        ids.length === 1
          ? `${copyInsteadOfMove ? 'Copie' : 'Déplacement'} de « ${
              byId.get(ids[0])?.name || 'élément'
            } »`
          : `${copyInsteadOfMove ? 'Copie' : 'Déplacement'} de ${ids.length} éléments`;

      const pivotToDesktopConflict = await askConflictActionIfNeeded({
        items: ids
          .map((id) => byId.get(id))
          .filter((f): f is FileEntry => Boolean(f))
          .map((f) => ({
            name: f.name,
            isDirectory: f.kind === 'folder',
            id: f.id,
            sourcePath: f.devicePath,
          })),
        destination: {
          kind: 'desktop-path',
          dirPath: targetDirPath,
          label: destLabel,
        },
        mode: copyInsteadOfMove ? 'copy' : 'move',
      });
      if (pivotToDesktopConflict.resolution === 'cancel') return;
      const pivotToDesktopConflictAction: 'overwrite' | 'keep-both' | 'skip' | undefined =
        pivotToDesktopConflict.resolution === 'proceed'
          ? undefined
          : pivotToDesktopConflict.resolution;

      startBackgroundTransfer({
        title,
        destinationLabel: destLabel,
        totalItems: Math.max(1, ids.length),
        run: async (reporter) => {
          const dest: MoveDestination = {
            kind: 'desktop-path',
            dirPath: targetDirPath,
            driveLabel: destLabel,
            mode: copyInsteadOfMove ? 'copy' : 'move',
          };
          let processed = 0;
          for (const id of ids) {
            const entry = byId.get(id);
            const name = entry?.name || 'élément';
            reporter.setCurrentItem(name);
            const res = copyInsteadOfMove
              ? await copyEntriesToDestination([id], dest, undefined, pivotToDesktopConflictAction)
              : await moveEntriesToDestination([id], dest, undefined, pivotToDesktopConflictAction);
            processed += copyInsteadOfMove
              ? (res as { copiedCount: number }).copiedCount
              : (res as { movedCount: number }).movedCount;
            reporter.advance({
              items: 1,
              bytes: entry?.size || 0,
              currentItemName: name,
            });
          }
          await refreshData();
          const summary = `${processed} élément${processed > 1 ? 's' : ''} ${
            copyInsteadOfMove ? 'copié(s)' : 'déplacé(s)'
          } vers « ${destLabel} ».`;
          notify(summary);
          return summary;
        },
      });
    },
    [askConflictActionIfNeeded, clearSelection, dragPayload, files, notify, refreshData]
  );

  // Global external OS file/folder drag tracking + native outbound drag cleanup + prevent unintended drop navigation
  useEffect(() => {
    let dragDepth = 0;

    const clearAllDragState = () => {
      dragDepth = 0;
      setNativeOutboundDragActive(false);
      dragPayloadRef.current = null;
      setDragPayload(null);
      setExternalFileDrag(false);
      setDropTargetKey(null);
    };

    const handleWindowDragEnter = (e: DragEvent) => {
      if (!isExternalFileDrag(e, Boolean(dragPayloadRef.current))) return;
      dragDepth += 1;
      setExternalFileDrag(true);
    };

    const handleWindowDragOver = (e: DragEvent) => {
      if (!isExternalFileDrag(e, Boolean(dragPayloadRef.current))) return;
      e.preventDefault();
      if (e.dataTransfer) {
        e.dataTransfer.dropEffect = 'copy';
      }
      setExternalFileDrag(true);
    };

    const handleWindowDragLeave = (e: DragEvent) => {
      if (!isExternalFileDrag(e, Boolean(dragPayloadRef.current))) return;
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0 || e.relatedTarget === null) {
        dragDepth = 0;
        setExternalFileDrag(false);
        setDropTargetKey(null);
      }
    };

    const handleWindowDragEnd = () => {
      clearAllDragState();
    };

    const handleWindowMouseMove = (e: MouseEvent) => {
      if (e.buttons === 0 && (dragPayloadRef.current || isNativeOutboundDragActive())) {
        clearAllDragState();
      }
    };

    const handleWindowDrop = (e: DragEvent) => {
      dragDepth = 0;
      const isExt = isExternalFileDrag(e, Boolean(dragPayloadRef.current));
      // Defer UI state clear until after bubble-phase React onDrop handlers finish reading event state
      setTimeout(() => {
        setExternalFileDrag(false);
        setDropTargetKey(null);
        setNativeOutboundDragActive(false);
        if (!isExt) {
          dragPayloadRef.current = null;
          setDragPayload(null);
        }
      }, 0);
    };

    const handleWindowDropFallback = (e: DragEvent) => {
      if (
        e.defaultPrevented ||
        !isExternalFileDrag(e, Boolean(dragPayloadRef.current))
      ) {
        return;
      }
      e.preventDefault();
      void extractExternalDropPayload(e.dataTransfer)
        .then((drop) => {
          if (!drop) return;
          dropExternalToPivotFolder({
            drop,
            targetFolderId: ROOT_IDS.PRIMARY,
            destinationLabel: 'Stockage principal',
            onRefresh: refreshData,
            onNotify: notify,
          });
        })
        .catch((err) => {
          notify(
            err instanceof Error
              ? err.message
              : 'Impossible d’importer les éléments déposés dans Pivot.'
          );
        });
    };

    const unsubNativeDragEnded =
      typeof window !== 'undefined' && window.pivotDesktop?.onNativeDragEnded
        ? window.pivotDesktop.onNativeDragEnded(() => {
            clearAllDragState();
            if (!internalDropHandledRef.current && desktopDriveStateRef.current) {
              const snap = desktopDriveStateRef.current;
              window.setTimeout(() => {
                void openDesktopDrivePath(snap.drive, snap.currentPath);
                void refreshData();
              }, 220);
            }
          })
        : () => {};

    window.addEventListener('dragenter', handleWindowDragEnter);
    window.addEventListener('dragover', handleWindowDragOver);
    window.addEventListener('dragleave', handleWindowDragLeave);
    window.addEventListener('dragend', handleWindowDragEnd);
    window.addEventListener('mousemove', handleWindowMouseMove);
    window.addEventListener('drop', handleWindowDrop, true);
    window.addEventListener('drop', handleWindowDropFallback);
    return () => {
      unsubNativeDragEnded();
      window.removeEventListener('dragenter', handleWindowDragEnter);
      window.removeEventListener('dragover', handleWindowDragOver);
      window.removeEventListener('dragleave', handleWindowDragLeave);
      window.removeEventListener('dragend', handleWindowDragEnd);
      window.removeEventListener('mousemove', handleWindowMouseMove);
      window.removeEventListener('drop', handleWindowDrop, true);
      window.removeEventListener('drop', handleWindowDropFallback);
    };
  }, [notify, openDesktopDrivePath, refreshData]);

  const handleExternalDropToDesktopDir = useCallback(
    async (e: React.DragEvent, targetDirPath: string, driveLabel?: string) => {
      e.preventDefault();
      e.stopPropagation();
      setExternalFileDrag(false);
      setDropTargetKey(null);
      const drop = await extractExternalDropPayload(e.dataTransfer);
      if (!drop) return;
      const activeDrive = desktopDriveState?.drive;
      const activePath = desktopDriveState?.currentPath;
      dropExternalToDesktopDir({
        drop,
        targetDirPath,
        destinationLabel: driveLabel,
        onRefresh: async () => {
          if (activeDrive && activePath) {
            await openDesktopDrivePath(activeDrive, activePath);
          }
          await refreshData();
        },
        onNotify: notify,
      });
    },
    [desktopDriveState, notify, openDesktopDrivePath, refreshData]
  );

  const handleExternalDropToPivotFolder = useCallback(
    async (e: React.DragEvent, targetFolderId: string, folderName?: string) => {
      e.preventDefault();
      e.stopPropagation();
      setExternalFileDrag(false);
      setDropTargetKey(null);
      const drop = await extractExternalDropPayload(e.dataTransfer);
      if (!drop) return;
      dropExternalToPivotFolder({
        drop,
        targetFolderId,
        destinationLabel: folderName,
        onRefresh: refreshData,
        onNotify: notify,
      });
    },
    [notify, refreshData]
  );

  useEffect(() => {
    const handleMouseNavigation = (event: MouseEvent) => {
      if (event.button !== 3 && event.button !== 4) return;
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        (target.isContentEditable ||
          target.closest('input, textarea, select, [contenteditable="true"]'))
      ) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();

      const navigation = navigationStacksRef.current;
      const source = event.button === 3 ? navigation.back : navigation.forward;
      const destination = event.button === 3 ? navigation.forward : navigation.back;
      const next = source.pop();
      if (!next) return;
      if (navigation.current) destination.push(navigation.current);
      navigation.current = next;
      navigation.replaying = true;
      window.setTimeout(() => {
        navigation.replaying = false;
      }, 500);
      setActiveTab(next.activeTab);
      setBrowseView(next.browseView);
      if (next.desktopDrive && next.desktopPath) {
        void openDesktopDrivePath(next.desktopDrive, next.desktopPath);
      } else if (next.mobileFolder) {
        void openMobileFolderPath({ ...next.mobileFolder, pushHistory: false });
      }
    };

    window.addEventListener('auxclick', handleMouseNavigation);
    return () => {
      window.removeEventListener('auxclick', handleMouseNavigation);
    };
  }, [openDesktopDrivePath, openMobileFolderPath]);

  // Global keyboard shortcuts (Ctrl+C, Ctrl+X, Ctrl+V, Ctrl+A, Escape, Delete) for Desktop, Mobile & Pivot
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
      if (
        activePdf ||
        activeDoc ||
        activePreview ||
        moveModalItems ||
        promptDialog ||
        activeLanBrowser ||
        activeCloudBrowser ||
        cleanerOpen ||
        networkModalOpen ||
        cloudConnectOpen ||
        updateModalOpen
      ) {
        return;
      }

      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();

      if (e.key === 'Escape') {
        if (contextMenuState) {
          setContextMenuState(null);
          e.preventDefault();
        } else if (
          selectedDesktopPaths.size > 0 ||
          selectedIds.size > 0 ||
          selectedMobileKeys.size > 0
        ) {
          clearSelection();
          e.preventDefault();
        } else if (clipboardState) {
          setClipboardState(null);
          notify('Presse-papiers vidé.');
          e.preventDefault();
        }
        return;
      }

      if (mod && key === 'a') {
        if (isDesktopDriveView && sortedDesktopItems.length > 0) {
          e.preventDefault();
          setDesktopSelectionMode(true);
          setSelectedDesktopPaths(new Set(sortedDesktopItems.map((i) => i.path)));
        } else if (isMobileFolderView && mobileFolderState) {
          e.preventDefault();
          setMobileSelectionMode(true);
          const keys = [
            ...mobileFolderState.listing.directories.map(
              (d) => `mobile-dir::${d.path || d.documentId}`
            ),
            ...mobileFolderState.listing.files.map(
              (f) => `mobile-fs::${f.path || f.uri}`
            ),
          ];
          setSelectedMobileKeys(new Set(keys));
        } else if (isExploring && displayedItems.some((i) => !i.isSystem)) {
          e.preventDefault();
          setSelectionMode(true);
          setSelectedIds(
            new Set(displayedItems.filter((i) => !i.isSystem).map((i) => i.id))
          );
        }
        return;
      }

      if (mod && (key === 'c' || key === 'x')) {
        if (activeTab === 'audio_edit' || activeTab === 'audition') return;
        const mode = key === 'x' ? 'cut' : 'copy';
        if (isDesktopDriveView && desktopDriveState && selectedDesktopPaths.size > 0) {
          e.preventDefault();
          const chosen = sortedDesktopItems.filter((i) =>
            selectedDesktopPaths.has(i.path)
          );
          handleCopyOrCutDesktopItems(chosen, mode);
        } else if ((isExploring || browseView.kind === 'home') && selectedIds.size > 0) {
          e.preventDefault();
          const chosen = files.filter((f) => selectedIds.has(f.id));
          handleCopyOrCutPivotItems(chosen, mode);
        }
        return;
      }

      if (mod && key === 'v') {
        if (activeTab === 'audio_edit' || activeTab === 'audition') return;
        if (clipboardState && (isDesktopDriveView || browseView.kind === 'folder')) {
          e.preventDefault();
          void handlePasteClipboard();
        }
        return;
      }

      if (e.key === 'F5') {
        if (isDesktopDriveView && desktopDriveState) {
          e.preventDefault();
          void openDesktopDrivePath(desktopDriveState.drive, desktopDriveState.currentPath);
          return;
        }
        if (isElectronDesktop() && activeTab === 'library' && browseView.kind === 'home') {
          e.preventDefault();
          void refreshDesktopDrivesList();
          return;
        }
      }

      if (e.key === 'F2' && isDesktopDriveView && selectedDesktopPaths.size === 1) {
        const selectedItem = sortedDesktopItems.find((item) =>
          selectedDesktopPaths.has(item.path)
        );
        if (selectedItem) {
          e.preventDefault();
          handleRenameDesktopItem(selectedItem);
          return;
        }
      }

      if (e.key === 'Backspace' || (e.altKey && e.key === 'ArrowLeft')) {
        if (isDesktopDriveView && desktopDriveState) {
          e.preventDefault();
          if (desktopDriveState.parentPath) {
            void openDesktopDrivePath(desktopDriveState.drive, desktopDriveState.parentPath);
          } else {
            setBrowseView({ kind: 'home' });
          }
          return;
        }
      }

      if (e.key === 'Delete') {
        if (isDesktopDriveView && selectedDesktopPaths.size > 0) {
          e.preventDefault();
          void handleBatchDeleteDesktop(Array.from(selectedDesktopPaths));
        } else if (isMobileFolderView && selectedMobileKeys.size > 0) {
          e.preventDefault();
          void handleBatchDeleteMobile(Array.from(selectedMobileKeys));
        } else if ((isExploring || browseView.kind === 'home') && selectedIds.size > 0) {
          e.preventDefault();
          void handleDirectDelete(Array.from(selectedIds));
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    activeCloudBrowser,
    activeDoc,
    activeLanBrowser,
    activePdf,
    activePreview,
    activeTab,
    browseView.kind,
    cleanerOpen,
    clearSelection,
    clipboardState,
    cloudConnectOpen,
    contextMenuState,
    desktopDriveState,
    displayedItems,
    files,
    handleBatchDeleteDesktop,
    handleBatchDeleteMobile,
    handleCopyOrCutDesktopItems,
    handleCopyOrCutPivotItems,
    handleDirectDelete,
    handlePasteClipboard,
    handleRenameDesktopItem,
    isDesktopDriveView,
    isExploring,
    isMobileFolderView,
    mobileFolderState,
    moveModalItems,
    networkModalOpen,
    notify,
    openDesktopDrivePath,
    promptDialog,
    refreshDesktopDrivesList,
    selectedDesktopPaths,
    selectedIds,
    selectedMobileKeys,
    sortedDesktopItems,
    updateModalOpen,
  ]);

  return (
    <div
      className={`min-h-[100dvh] bg-[#F8FAFC] text-slate-900 flex flex-col ${
        activeTab === 'audition' ? 'lg:h-[100dvh] lg:overflow-hidden' : ''
      }`}
    >
      <div
        aria-hidden="true"
        className="fixed top-0 inset-x-0 h-[env(safe-area-inset-top,0px)] bg-[#F8FAFC]/95 backdrop-blur-md z-30 pointer-events-none"
      />
      {externalFileDrag && (
        <div
          role="status"
          aria-live="polite"
          className="fixed top-[calc(0.75rem+env(safe-area-inset-top,0px))] inset-x-3 z-[110] flex justify-center pointer-events-none"
        >
          <div className="rounded-full bg-sky-700 px-4 py-2 text-xs font-semibold text-white shadow-lg">
            Déposez ici pour importer dans Pivot, ou sur un dossier pour le choisir
          </div>
        </div>
      )}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        onChange={handleImportFilesChange}
        className="hidden"
      />
      <input
        ref={desktopFileInputRef}
        type="file"
        multiple
        onChange={handleDesktopImportChange}
        className="hidden"
      />
      <input
        ref={mobileFolderInputRef}
        type="file"
        multiple
        onChange={handleMobileFolderImportChange}
        className="hidden"
      />

      <CxHeroHeader
        files={files}
        storageStats={storageStats}
        searchQuery={searchQuery}
        onSearchChange={(q) => setSearchQuery(q)}
        onOpenCleaner={() => setCleanerOpen(true)}
        onCreateBlankPdf={
          isDesktopDriveView && desktopDriveState
            ? handleCreateDesktopBlankPdf
            : isMobileFolderView && mobileFolderState && !mobileFolderState.safTreeUri
            ? handleCreateMobileBlankPdf
            : handleCreateBlankPdf
        }
        onCreateBlankDoc={
          isDesktopDriveView && desktopDriveState
            ? handleCreateDesktopBlankWord
            : isMobileFolderView && mobileFolderState && !mobileFolderState.safTreeUri
            ? handleCreateMobileBlankWord
            : handleCreateBlankWordDoc
        }
        onImportFiles={() =>
          isDesktopDriveView && desktopDriveState
            ? desktopFileInputRef.current?.click()
            : isMobileFolderView && mobileFolderState && !mobileFolderState.safTreeUri
            ? mobileFolderInputRef.current?.click()
            : fileInputRef.current?.click()
        }
        onImportFolder={
          !isDesktopDriveView
            ? () => mobileFolderInputRef.current?.click()
            : undefined
        }
        onCreateFolder={
          isDesktopDriveView && desktopDriveState
            ? handleCreateDesktopFolder
            : isMobileFolderView && mobileFolderState && !mobileFolderState.safTreeUri
            ? handleCreateMobileSubFolder
            : handleCreateFolder
        }
        onConnectNetwork={() => {
          setNetworkInitialProtocol('Wi-Fi (LAN)');
          setNetworkInitialHost('');
          setNetworkInitialName('');
          setNetworkModalOpen(true);
        }}
        isDesktopApp={isElectronDesktop()}
        activeTab={activeTab}
        desktopDrives={desktopDrives}
        desktopUserFolders={desktopUserFolders}
        desktopSharedFolders={desktopSharedFolders}
        desktopSharedFoldersError={desktopSharedFoldersError}
        showDesktopLibraryPanel={browseView.kind === 'home'}
        loadingDesktopDrives={loadingDesktopDrives || loading}
        onRefreshDesktopDrives={() => void refreshDesktopDrivesList()}
        onOpenDesktopFolder={(folder) => {
          const targetDrive = desktopDrives.find((drive) =>
            folder.path.toLowerCase().startsWith(drive.rootPath.toLowerCase())
          );
          if (targetDrive) void openDesktopDrivePath(targetDrive, folder.path);
        }}
        onOpenDesktopSharedFolder={(folder) => {
          const targetDrive = desktopDrives.find((drive) =>
            folder.path.toLowerCase().startsWith(drive.rootPath.toLowerCase())
          );
          if (targetDrive) {
            void openDesktopDrivePath(targetDrive, folder.path);
          } else {
            notify(`Lecteur Windows introuvable pour « ${folder.label} ».`);
          }
        }}
        onOpenDesktopDrive={(drive) => void openDesktopDrivePath(drive, drive.rootPath)}
      />

      {updateCheckResult?.hasUpdate && (
        <div className="bg-emerald-50 border-b border-emerald-200 px-4 py-2.5">
          <div className="w-full flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <DownloadCloud className="w-4 h-4 text-emerald-700 shrink-0" />
              <p className="text-xs sm:text-sm font-medium text-emerald-950 truncate">
                {updateCheckResult.updateKind === 'win-desktop'
                  ? `Mise à jour Windows disponible (${updateCheckResult.latestVersionLabel}) — installation automatique (.EXE).`
                  : updateCheckResult.updateKind === 'ota-android'
                  ? `Mise à jour disponible (${updateCheckResult.latestVersionLabel}) — installation directe sans APK.`
                  : `Mise à jour disponible (${updateCheckResult.latestVersionLabel}) — application directe en 1 clic.`}
              </p>
            </div>
            <button
              type="button"
              onClick={() => openAppUpdateDialog(true)}
              className="h-8 px-3.5 rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 text-xs font-semibold shrink-0 transition-colors"
            >
              Mettre à jour maintenant
            </button>
          </div>
        </div>
      )}

      {/* Primary navigation */}
      <nav className="sticky top-[env(safe-area-inset-top,0px)] z-20 bg-white/95 backdrop-blur-md border-b border-slate-200/80 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
        <div
          className={`w-full grid ${
            isElectronDesktop() ? 'grid-cols-6' : 'grid-cols-3 md:grid-cols-6'
          }`}
        >
          {(
            [
              { id: 'local', label: 'Récents', icon: RotateCcw },
              {
                id: 'library',
                label: isElectronDesktop() ? 'Répertoire' : 'Bibliothèque',
                icon: FolderOpen,
              },
              { id: 'audio_edit', label: 'Audio Edit', icon: Music },
              { id: 'network', label: 'Réseau', icon: Wifi },
              { id: 'tailscale', label: 'Tailscale', icon: Cloud },
              { id: 'audition', label: 'Audition', icon: AudioWaveform },
            ] as const
          )
            .map((tab) => {
            const active = activeTab === tab.id;
            const Icon = tab.icon;
            return (
              <button
                key={tab.id}
                type="button"
                aria-current={active ? 'page' : undefined}
                onClick={() => {
                  setActiveTab(tab.id);
                  setBrowseView({ kind: 'home' });
                  setSearchQuery('');
                  if (tab.id === 'library') {
                    setViewMode('list');
                    if (isElectronDesktop()) {
                      const defaultFolder =
                        desktopUserFolders.find((folder) => folder.key === 'documents') ??
                        desktopUserFolders[0];
                      const targetDrive = defaultFolder
                        ? desktopDrives.find((drive) =>
                            defaultFolder.path
                              .toLowerCase()
                              .startsWith(drive.rootPath.toLowerCase())
                          )
                        : undefined;
                      if (defaultFolder && targetDrive) {
                        void openDesktopDrivePath(targetDrive, defaultFolder.path);
                      } else if (desktopDrives[0]) {
                        void openDesktopDrivePath(
                          desktopDrives[0],
                          desktopDrives[0].rootPath
                        );
                      }
                    } else if (isNativeAndroidDevice()) {
                      const primaryRoot = mobileRoots.roots[0];
                      const baseRoot = primaryRoot?.path || '/storage/emulated/0';
                      setMobileNavStack([]);
                      void openMobileFolderPath({
                        dirPath: baseRoot,
                        rootLabel: primaryRoot?.label || 'Stockage interne',
                        pushHistory: false,
                      });
                    } else {
                      setBrowseView({ kind: 'home' });
                    }
                  }
                }}
                className={`relative min-h-12 px-1.5 sm:px-3 flex flex-col sm:flex-row items-center justify-center gap-1 sm:gap-2 text-[10px] sm:text-sm font-display font-semibold transition-colors ${
                  active
                    ? 'text-sky-700 bg-sky-50/70'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
                }`}
              >
                <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-sky-600' : 'text-slate-400'}`} />
                <span className="truncate">{tab.label}</span>
                {active && (
                  <span className="absolute bottom-0 inset-x-3 h-[2.5px] bg-sky-600 rounded-t-full" />
                )}
              </button>
            );
          })}
        </div>
      </nav>

      {/* Main Content Area */}
      <main
        className={
          activeTab === 'audition'
            ? 'flex-1 w-full min-h-0 flex flex-col p-0'
            : `flex-1 w-full px-3 sm:px-5 lg:px-6 py-4 sm:py-5 ${
                selectedIds.size > 0 ||
                selectedDesktopPaths.size > 0 ||
                selectedMobileKeys.size > 0
                  ? 'pb-44 sm:pb-28'
                  : 'pb-20'
              }`
        }
      >
        {loading ? (
          <div className="py-16 text-center text-sm text-slate-500">
            Initialisation du stockage et des documents Pivot...
          </div>
        ) : isGoogleDocsView ? (
          /* GOOGLE DOCS & GOOGLE DRIVE BROWSER */
          <section className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2 min-w-0">
                <button
                  type="button"
                  onClick={() => setBrowseView({ kind: 'home' })}
                  aria-label="Retour"
                  className="min-w-[44px] min-h-[44px] -ml-2 flex items-center justify-center rounded-xl text-slate-700 hover:bg-slate-100"
                >
                  <ArrowLeft className="w-5 h-5" />
                </button>
                <div>
                  <h2 className="text-base sm:text-lg font-semibold text-slate-900">
                    Google Docs &amp; Drive
                  </h2>
                  <p className="text-xs text-slate-500">
                    {googleUser
                      ? `Connecté : ${googleUser.email || googleUser.displayName}`
                      : 'Connectez votre compte Google pour lire, éditer et sauvegarder vos documents'}
                  </p>
                </div>
              </div>

              {!needsGoogleAuth && googleToken && (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleCreateNewGoogleDoc}
                    className="h-10 px-3.5 rounded-xl bg-blue-600 text-white text-xs sm:text-sm font-semibold hover:bg-blue-700 flex items-center gap-1.5"
                  >
                    <Plus className="w-4 h-4" />
                    Nouveau Google Doc
                  </button>
                  <button
                    type="button"
                    onClick={() => loadDriveDocs(googleToken)}
                    aria-label="Actualiser"
                    className="min-w-[40px] h-10 rounded-xl border border-slate-200 text-slate-700 hover:bg-slate-50 flex items-center justify-center"
                  >
                    <RefreshCw className={`w-4 h-4 ${loadingGoogleDocs ? 'animate-spin' : ''}`} />
                  </button>
                  <button
                    type="button"
                    onClick={handleGoogleLogout}
                    aria-label="Se déconnecter"
                    className="min-w-[40px] h-10 px-3 rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-50 flex items-center gap-1.5 text-xs font-medium"
                  >
                    <LogOut className="w-4 h-4" />
                    <span className="hidden sm:inline">Déconnexion</span>
                  </button>
                </div>
              )}
            </div>

            {needsGoogleAuth || !googleToken ? (
              <div className="py-8 px-6 rounded-2xl border border-slate-200 bg-slate-50/70 text-center space-y-5 max-w-lg mx-auto">
                <div className="w-16 h-16 rounded-full bg-blue-100 text-blue-600 flex items-center justify-center mx-auto">
                  <Cloud className="w-8 h-8" />
                </div>
                <div className="space-y-1.5">
                  <h3 className="text-base font-semibold text-slate-900">
                    Accéder à vos Google Docs et fichiers Drive
                  </h3>
                  <p className="text-xs sm:text-sm text-slate-600">
                    Ouvrez la page de connexion Google pour lire, modifier et sauvegarder vos documents.
                  </p>
                </div>

                {googleError && (
                  <p className="text-xs text-rose-600 bg-rose-50 border border-rose-200 rounded-xl p-3">
                    {googleError}
                  </p>
                )}

                <div className="space-y-3 text-left">
                  <div className="flex flex-col sm:flex-row gap-2">
                    <div className="relative flex-1">
                      <KeyRound className="w-4 h-4 text-slate-400 absolute left-3 top-3.5" />
                      <input
                        type="password"
                        value={quickGoogleTokenInput}
                        onChange={(e) => setQuickGoogleTokenInput(e.target.value)}
                        placeholder="Coller un jeton d'accès OAuth Google..."
                        className="w-full h-11 pl-9 pr-3 rounded-xl border border-slate-300 bg-white text-xs font-mono focus:outline-none focus:ring-2 focus:ring-blue-500"
                      />
                    </div>
                    <button
                      type="button"
                      disabled={isLoggingInGoogle || !quickGoogleTokenInput.trim()}
                      onClick={() => handleQuickGoogleTokenConnect(quickGoogleTokenInput)}
                      className="h-11 px-4 rounded-xl bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 disabled:opacity-50 shrink-0"
                    >
                      {isLoggingInGoogle ? 'Connexion...' : 'Connecter'}
                    </button>
                  </div>
                </div>
              </div>
            ) : loadingGoogleDocs ? (
              <div className="py-16 text-center text-sm text-slate-500">
                Chargement de vos documents Google Docs et Word...
              </div>
            ) : googleError ? (
              <div className="p-5 rounded-2xl bg-rose-50 border border-rose-200 text-sm text-rose-700">
                {googleError}
              </div>
            ) : googleDocs.length === 0 ? (
              <div className="py-14 text-center rounded-2xl border border-slate-200 bg-slate-50 space-y-3">
                <p className="text-sm font-medium text-slate-700">
                  Aucun Google Doc ou fichier Word trouvé sur ce compte Drive.
                </p>
                <button
                  type="button"
                  onClick={handleCreateNewGoogleDoc}
                  className="h-10 px-4 rounded-xl bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700"
                >
                  Créer votre premier Google Doc
                </button>
              </div>
            ) : (
              <div className="divide-y divide-slate-100 border border-slate-100 rounded-2xl bg-white overflow-hidden">
                {googleDocs.map((doc) => (
                  <button
                    key={doc.id}
                    type="button"
                    onClick={() => handleOpenGoogleDriveItem(doc)}
                    className="w-full flex items-center justify-between gap-3 px-4 py-3.5 hover:bg-slate-50 transition-colors text-left min-h-[62px]"
                  >
                    <div className="flex items-center gap-3.5 min-w-0">
                      <div className="w-10 h-10 rounded-xl bg-blue-100 text-blue-700 flex items-center justify-center shrink-0">
                        <FileText className="w-5 h-5" />
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-slate-900 truncate">
                          {doc.name}
                        </p>
                        <p className="text-xs text-slate-500 tabular-nums mt-0.5">
                          {doc.kind === 'google-doc' ? 'Google Docs' : 'Microsoft Word'}
                          {doc.modifiedTime
                            ? ` · Modifié le ${new Date(doc.modifiedTime).toLocaleDateString('fr-FR')}`
                            : ''}
                        </p>
                      </div>
                    </div>
                    <span className="text-xs font-semibold text-blue-600 shrink-0">
                      Éditer
                    </span>
                  </button>
                ))}
              </div>
            )}
          </section>
        ) : isDesktopDriveView && desktopDriveState ? (
          /* WINDOWS PC HARD DRIVE FILE BROWSER */
          <div className="flex flex-col lg:flex-row gap-4 items-start">
          <aside className="w-full lg:w-56 shrink-0 rounded-2xl border border-slate-200 bg-white p-3 grid grid-cols-2 lg:grid-cols-1 gap-1">
            <button
              type="button"
              onClick={() => setBrowseView({ kind: 'home' })}
              className="col-span-2 lg:col-span-1 min-w-0 flex items-center gap-2 rounded-lg px-2 py-2 text-left text-xs font-medium text-slate-700 hover:bg-sky-50 hover:text-sky-800"
            >
              <Home className="w-4 h-4 shrink-0 text-slate-500" />
              <span>Accueil</span>
            </button>
            <button
              type="button"
              onClick={() =>
                setBrowseView({
                  kind: 'category',
                  category: 'images',
                  title: 'Images et captures',
                })
              }
              className="col-span-2 lg:col-span-1 min-w-0 flex items-center gap-2 rounded-lg px-2 py-2 text-left text-xs font-medium text-slate-700 hover:bg-sky-50 hover:text-sky-800"
            >
              <ImageIcon className="w-4 h-4 shrink-0 text-violet-500" />
              <span>Galerie</span>
            </button>
            <div className="col-span-2 lg:col-span-1 border-t border-slate-100 my-1" />
            <p className="col-span-2 lg:col-span-1 px-2 py-1 text-[11px] font-bold uppercase tracking-wide text-slate-500">
              Accès rapide
            </p>
            {desktopUserFolders.map((folder) => (
              <button
                key={folder.key}
                type="button"
                onClick={() => {
                  const targetDrive = desktopDrives.find((drive) =>
                    folder.path.toLowerCase().startsWith(drive.rootPath.toLowerCase())
                  );
                  if (targetDrive) void openDesktopDrivePath(targetDrive, folder.path);
                }}
                className={`min-w-0 flex items-center gap-2 rounded-lg px-2 py-2 text-left text-xs hover:bg-sky-50 hover:text-sky-800 ${
                  desktopDriveState.currentPath.toLowerCase() === folder.path.toLowerCase()
                    ? 'bg-sky-50 font-semibold text-sky-800'
                    : 'text-slate-700'
                }`}
              >
                <FolderOpen className="w-4 h-4 shrink-0 text-sky-600" />
                <span className="truncate">{folder.label}</span>
              </button>
            ))}
            {desktopSharedFolders.length > 0 && (
              <>
                <p className="col-span-2 lg:col-span-1 px-2 pt-3 pb-1 text-[11px] font-bold uppercase tracking-wide text-slate-500">
                  Dossiers partagés
                </p>
                {desktopSharedFolders.map((folder) => (
                  <button
                    key={`shared-${folder.key}`}
                    type="button"
                    onClick={() => {
                      const targetDrive = desktopDrives.find((drive) =>
                        folder.path
                          .toLowerCase()
                          .startsWith(drive.rootPath.toLowerCase())
                      );
                      if (targetDrive) void openDesktopDrivePath(targetDrive, folder.path);
                    }}
                    className={`min-w-0 flex items-center gap-2 rounded-lg px-2 py-2 text-left text-xs hover:bg-sky-50 hover:text-sky-800 ${
                      desktopDriveState.currentPath.toLowerCase() === folder.path.toLowerCase()
                        ? 'bg-sky-50 font-semibold text-sky-800'
                        : 'text-slate-700'
                    }`}
                  >
                    <FolderOpen className="w-4 h-4 shrink-0 text-emerald-600" />
                    <span className="truncate">{folder.label}</span>
                  </button>
                ))}
              </>
            )}
            <p className="col-span-2 lg:col-span-1 px-2 pt-3 pb-1 text-[11px] font-bold uppercase tracking-wide text-slate-500">
              Ce PC
            </p>
            {desktopDrives
              .filter((drive) => !drive.isMtp && drive.driveType !== 'mobile-usb')
              .map((drive) => (
              <button
                key={drive.rootPath}
                type="button"
                onClick={() => void openDesktopDrivePath(drive, drive.rootPath)}
                className={`min-w-0 flex items-center gap-2 rounded-lg px-2 py-2 text-left text-xs hover:bg-sky-50 ${
                  drive.rootPath === desktopDriveState.drive.rootPath
                    ? 'bg-sky-50 font-semibold text-sky-800'
                    : 'text-slate-700'
                }`}
              >
                <HardDrive className="w-4 h-4 shrink-0 text-slate-500" />
                <span className="truncate">
                  {drive.label} {drive.letter ? `(${drive.letter})` : ''}
                </span>
              </button>
              ))}
            {networks.length > 0 && (
              <>
                <p className="col-span-2 lg:col-span-1 px-2 pt-3 pb-1 text-[11px] font-bold uppercase tracking-wide text-slate-500">
                  Réseau
                </p>
                {networks.map((connection) => (
                  <button
                    key={connection.id}
                    type="button"
                    onClick={() => setActiveLanBrowser(connection)}
                    className="min-w-0 flex items-center gap-2 rounded-lg px-2 py-2 text-left text-xs text-slate-700 hover:bg-sky-50 hover:text-sky-800"
                  >
                    <Server className="w-4 h-4 shrink-0 text-indigo-600" />
                    <span className="truncate">{connection.name}</span>
                  </button>
                ))}
              </>
            )}
          </aside>
          <section
            onContextMenu={(e) => {
              openContextMenu(e, { kind: 'desktop-bg' });
            }}
            onDragOver={(e) => {
              const activeDrag = dragPayloadRef.current ?? dragPayload;
              if (isExternalFileDrag(e, Boolean(activeDrag))) {
                e.preventDefault();
                e.dataTransfer.dropEffect = 'copy';
                if (dropTargetKey !== 'desktop-current-bg') {
                  setDropTargetKey('desktop-current-bg');
                }
              } else if (activeDrag?.sourceKind === 'pivot') {
                e.preventDefault();
                e.dataTransfer.dropEffect =
                  e.ctrlKey || e.metaKey || e.altKey ? 'copy' : 'move';
                if (dropTargetKey !== 'desktop-current-bg') {
                  setDropTargetKey('desktop-current-bg');
                }
              }
            }}
            onDragLeave={(e) => {
              if (
                dropTargetKey === 'desktop-current-bg' &&
                !e.currentTarget.contains(e.relatedTarget as Node | null)
              ) {
                setDropTargetKey(null);
              }
            }}
            onDrop={(e) => {
              const activeDrag = dragPayloadRef.current ?? dragPayload;
              if (isExternalFileDrag(e, Boolean(activeDrag))) {
                const currentFolderLabel =
                  desktopBreadcrumbs[desktopBreadcrumbs.length - 1]?.label ||
                  (desktopDriveState.drive.isMtp ||
                  desktopDriveState.drive.driveType === 'mobile-usb'
                    ? desktopDriveState.drive.label
                    : desktopDriveState.drive.letter);
                void handleExternalDropToDesktopDir(
                  e,
                  desktopDriveState.currentPath,
                  currentFolderLabel
                );
              } else if (activeDrag?.sourceKind === 'pivot') {
                e.preventDefault();
                e.stopPropagation();
                void handlePivotDropToDesktopTarget(
                  desktopDriveState.currentPath,
                  e.ctrlKey || e.metaKey || e.altKey,
                  desktopBreadcrumbs[desktopBreadcrumbs.length - 1]?.label || 'Dossier Windows'
                );
              }
            }}
            className={`min-w-0 flex-1 space-y-4 min-h-[55vh] rounded-2xl transition-all ${
              dropTargetKey === 'desktop-current-bg'
                ? 'ring-2 ring-sky-500 ring-offset-4 bg-sky-50/40'
                : ''
            }`}
          >
            <div className="space-y-3 pb-3 border-b border-slate-200/80">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <button
                    type="button"
                    onClick={() => {
                      if (desktopDriveState.parentPath) {
                        void openDesktopDrivePath(
                          desktopDriveState.drive,
                          desktopDriveState.parentPath
                        );
                      } else {
                        setBrowseView({ kind: 'home' });
                      }
                    }}
                    onDragOver={(e) => {
                      if (!desktopDriveState.parentPath) return;
                      const activeDrag = dragPayloadRef.current ?? dragPayload;
                      if (isExternalFileDrag(e, Boolean(activeDrag))) {
                        e.preventDefault();
                        e.stopPropagation();
                        e.dataTransfer.dropEffect = 'copy';
                        setDropTargetKey('desktop-parent');
                        return;
                      }
                      if (
                        activeDrag?.sourceKind === 'desktop' &&
                        !activeDrag.paths.some((p) =>
                          isDesktopPathSelfOrDescendant(p, desktopDriveState.parentPath!)
                        )
                      ) {
                        e.preventDefault();
                        e.stopPropagation();
                        e.dataTransfer.dropEffect =
                          e.ctrlKey || e.metaKey || e.altKey ? 'copy' : 'move';
                        setDropTargetKey('desktop-parent');
                      }
                    }}
                    onDragLeave={(e) => {
                      if (
                        dropTargetKey === 'desktop-parent' &&
                        !e.currentTarget.contains(e.relatedTarget as Node | null)
                      ) {
                        setDropTargetKey(null);
                      }
                    }}
                    onDrop={(e) => {
                      if (!desktopDriveState.parentPath) return;
                      const activeDrag = dragPayloadRef.current ?? dragPayload;
                      if (isExternalFileDrag(e, Boolean(activeDrag))) {
                        void handleExternalDropToDesktopDir(e, desktopDriveState.parentPath);
                        return;
                      }
                      if (activeDrag?.sourceKind === 'desktop') {
                        e.preventDefault();
                        e.stopPropagation();
                        void handleDesktopDropToTarget(
                          desktopDriveState.parentPath,
                          e.ctrlKey || e.metaKey || e.altKey
                        );
                      }
                    }}
                    aria-label="Retour"
                    title={
                      desktopDriveState.parentPath
                        ? 'Retour (ou déposer ici pour remonter au dossier parent)'
                        : 'Retour à l’accueil'
                    }
                    className={`min-w-[44px] min-h-[44px] -ml-1.5 flex items-center justify-center rounded-xl border transition-colors shrink-0 ${
                      dropTargetKey === 'desktop-parent'
                        ? 'bg-sky-100 border-sky-500 text-sky-800 ring-2 ring-sky-400'
                        : 'bg-white border-slate-200/80 text-slate-700 hover:bg-slate-50 shadow-[0_1px_2px_rgba(15,23,42,0.03)]'
                    }`}
                  >
                    <ArrowLeft className="w-5 h-5" />
                  </button>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 min-w-0">
                      <h2 className="font-display text-base sm:text-lg font-bold text-slate-900 truncate">
                        {desktopDriveState.drive.isMtp ||
                        desktopDriveState.drive.driveType === 'mobile-usb'
                          ? desktopDriveState.drive.label
                          : `${desktopDriveState.drive.label} (${desktopDriveState.drive.letter})`}
                      </h2>
                      <span className="text-xs font-medium text-slate-500 tabular-nums shrink-0">
                        · {desktopDriveState.drive.mediaKind} · {visibleDesktopItems.length}
                        {desktopSearchQuery.trim() && ` / ${sortedDesktopItems.length}`} élément
                        {visibleDesktopItems.length > 1 ? 's' : ''}
                      </span>
                    </div>
                    <div className="flex items-center gap-1 text-xs font-mono text-slate-500 overflow-x-auto no-scrollbar mt-0.5">
                      {desktopBreadcrumbs.map((crumb, cIdx) => {
                        const crumbKey = `desktop-crumb::${crumb.path}`;
                        const isCrumbDrop = dropTargetKey === crumbKey;
                        const activeDragForCrumb = dragPayloadRef.current ?? dragPayload;
                        const canDropInternal =
                          activeDragForCrumb?.sourceKind === 'desktop' &&
                          crumb.path.replace(/[\\/]+$/, '').toLowerCase() !==
                            desktopDriveState.currentPath.replace(/[\\/]+$/, '').toLowerCase() &&
                          !activeDragForCrumb.paths.some((p) =>
                            isDesktopPathSelfOrDescendant(p, crumb.path)
                          );
                        return (
                          <React.Fragment key={crumb.path}>
                            {cIdx > 0 && <span className="text-slate-300">/</span>}
                            <button
                              type="button"
                              onClick={() =>
                                void openDesktopDrivePath(desktopDriveState.drive, crumb.path)
                              }
                              onDragOver={(e) => {
                                const activeDrag = dragPayloadRef.current ?? dragPayload;
                                if (isExternalFileDrag(e, Boolean(activeDrag))) {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  e.dataTransfer.dropEffect = 'copy';
                                  setDropTargetKey(crumbKey);
                                  return;
                                }
                                const canDropNow =
                                  activeDrag?.sourceKind === 'desktop' &&
                                  crumb.path.replace(/[\\/]+$/, '').toLowerCase() !==
                                    desktopDriveState.currentPath
                                      .replace(/[\\/]+$/, '')
                                      .toLowerCase() &&
                                  !activeDrag.paths.some((p) =>
                                    isDesktopPathSelfOrDescendant(p, crumb.path)
                                  );
                                if (canDropNow) {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  e.dataTransfer.dropEffect =
                                    e.ctrlKey || e.metaKey || e.altKey ? 'copy' : 'move';
                                  setDropTargetKey(crumbKey);
                                }
                              }}
                              onDragLeave={(e) => {
                                if (
                                  dropTargetKey === crumbKey &&
                                  !e.currentTarget.contains(e.relatedTarget as Node | null)
                                ) {
                                  setDropTargetKey(null);
                                }
                              }}
                              onDrop={(e) => {
                                const activeDrag = dragPayloadRef.current ?? dragPayload;
                                if (isExternalFileDrag(e, Boolean(activeDrag))) {
                                  void handleExternalDropToDesktopDir(e, crumb.path, crumb.label);
                                  return;
                                }
                                if (
                                  activeDrag?.sourceKind === 'desktop' &&
                                  (canDropInternal ||
                                    (crumb.path.replace(/[\\/]+$/, '').toLowerCase() !==
                                      desktopDriveState.currentPath
                                        .replace(/[\\/]+$/, '')
                                        .toLowerCase() &&
                                      !activeDrag.paths.some((p) =>
                                        isDesktopPathSelfOrDescendant(p, crumb.path)
                                      )))
                                ) {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  void handleDesktopDropToTarget(
                                    crumb.path,
                                    e.ctrlKey || e.metaKey || e.altKey
                                  );
                                }
                              }}
                              className={`whitespace-nowrap rounded px-1 transition-colors ${
                                isCrumbDrop
                                  ? 'bg-sky-100 text-sky-800 font-semibold ring-1 ring-sky-400'
                                  : cIdx === desktopBreadcrumbs.length - 1
                                  ? 'text-slate-800 font-semibold'
                                  : 'hover:text-sky-600'
                              }`}
                            >
                              {crumb.label}
                            </button>
                          </React.Fragment>
                        );
                      })}
                      {visibleDesktopItems.length > 0 && (() => {
                        let dirTotal = 0;
                        let measuredDirs = 0;
                        let totalDirs = 0;
                        for (const entry of visibleDesktopItems) {
                          if (entry.isDirectory) {
                            totalDirs += 1;
                            const norm = normalizeDesktopSizeKey(entry.path);
                            const cached = desktopFolderSizeCache[norm];
                            if (cached !== undefined) {
                              dirTotal += cached;
                              measuredDirs += 1;
                            }
                          } else if (Number.isFinite(entry.size) && entry.size > 0) {
                            dirTotal += entry.size;
                          }
                        }
                        return (
                          <span
                            title={`${formatSizeMbAndGb(dirTotal)} · ${dirTotal.toLocaleString('fr-FR')} octets`}
                            className="text-sky-700 font-semibold shrink-0 pl-1.5 font-sans tabular-nums"
                          >
                            · Total : {formatSizeMbAndGb(dirTotal)}
                            {totalDirs > 0 && measuredDirs < totalDirs
                              ? ` (${measuredDirs}/${totalDirs})`
                              : ''}
                          </span>
                        );
                      })()}
                      {desktopDriveState.drive.totalBytes > 0 && (
                        <span className="text-slate-400 shrink-0 pl-1.5 font-sans">
                          · Restant : {formatBytes(desktopDriveState.drive.freeBytes)}
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex items-center p-1 bg-slate-200/70 rounded-xl shrink-0">
                  <button
                    type="button"
                    onClick={() => setViewMode('grid')}
                    aria-label="Vue icônes"
                    className={`h-8 px-2.5 rounded-lg text-xs font-medium flex items-center gap-1 transition-all whitespace-nowrap ${
                      viewMode === 'grid'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <Grid2x2 className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Icônes</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewMode('list')}
                    aria-label="Vue liste"
                    className={`h-8 px-2.5 rounded-lg text-xs font-medium flex items-center gap-1 transition-all whitespace-nowrap ${
                      viewMode === 'list'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <List className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Liste</span>
                  </button>
                </div>
              </div>

              <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5">
                <button
                  type="button"
                  onClick={() => desktopFileInputRef.current?.click()}
                  className="h-9 px-3.5 rounded-xl bg-sky-600 text-white text-xs font-semibold hover:bg-sky-700 flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 shadow-xs"
                >
                  <Upload className="w-3.5 h-3.5" />
                  Importer ici
                </button>
                <button
                  type="button"
                  onClick={handleCreateDesktopBlankWord}
                  className="h-9 px-3.5 rounded-xl bg-white border border-blue-200/80 text-blue-700 hover:bg-blue-50 text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
                >
                  <FilePlus2 className="w-3.5 h-3.5" />
                  Nouveau Doc
                </button>
                <button
                  type="button"
                  onClick={handleCreateDesktopBlankPdf}
                  className="h-9 px-3.5 rounded-xl bg-white border border-rose-200/80 text-rose-700 hover:bg-rose-50 text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
                >
                  <FilePlus2 className="w-3.5 h-3.5" />
                  Nouveau PDF
                </button>
                <button
                  type="button"
                  onClick={handleCreateDesktopFolder}
                  className="h-9 px-3 rounded-xl bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
                >
                  <FolderPlus className="w-3.5 h-3.5" />
                  Dossier
                </button>
                {visibleDesktopItems.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      if (desktopSelectionMode) {
                        clearSelection();
                      } else {
                        setDesktopSelectionMode(true);
                      }
                    }}
                    className={`h-9 px-3 rounded-xl border text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
                      desktopSelectionMode
                        ? 'bg-sky-600 border-sky-600 text-white'
                        : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <CheckSquare className="w-3.5 h-3.5" />
                    {desktopSelectionMode ? 'Terminer' : 'Sélectionner'}
                  </button>
                )}
                {desktopSelectionMode && (
                  <button
                    type="button"
                    onClick={() => {
                      if (selectedDesktopPaths.size >= visibleDesktopItems.length) {
                        setSelectedDesktopPaths(new Set());
                      } else {
                        setSelectedDesktopPaths(new Set(visibleDesktopItems.map((i) => i.path)));
                      }
                    }}
                    className="h-9 px-3 rounded-xl bg-slate-200/80 text-slate-800 hover:bg-slate-200 text-xs font-medium whitespace-nowrap shrink-0"
                  >
                    {selectedDesktopPaths.size >= visibleDesktopItems.length
                      ? 'Tout désél.'
                      : 'Tout sél.'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void handleCalculateDesktopFolderSizes()}
                  disabled={
                    calculatingDesktopFolderSizes ||
                    desktopDriveState.loading ||
                    !visibleDesktopItems.some((item) => item.isDirectory) ||
                    Boolean(desktopDriveState.drive.isMtp) ||
                    desktopDriveState.drive.driveType === 'mobile-usb'
                  }
                  title={
                    desktopDriveState.drive.isMtp ||
                    desktopDriveState.drive.driveType === 'mobile-usb'
                      ? 'Le calcul des tailles est disponible pour les dossiers Windows.'
                      : 'Calculer la taille réelle de chaque dossier affiché'
                  }
                  className="h-9 px-3 rounded-xl bg-white border border-sky-200 text-sky-700 hover:bg-sky-50 disabled:opacity-50 text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
                >
                  <Calculator
                    className={`w-3.5 h-3.5 ${
                      calculatingDesktopFolderSizes ? 'animate-pulse' : ''
                    }`}
                  />
                  {calculatingDesktopFolderSizes ? 'Calcul des tailles…' : 'Calculer tailles'}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void openDesktopDrivePath(
                      desktopDriveState.drive,
                      desktopDriveState.currentPath,
                      { forceRefreshSizes: true }
                    )
                  }
                  className="h-9 px-3 rounded-xl bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${desktopDriveState.loading ? 'animate-spin' : ''}`} />
                  Actualiser
                </button>
                <button
                  type="button"
                  onClick={() =>
                    toggleSort(sortField === 'modifiedAt' ? 'name' : 'modifiedAt')
                  }
                  className="h-9 px-3 rounded-xl bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  <ArrowUpDown className="w-3.5 h-3.5" />
                  {sortField === 'name' ? 'Nom' : 'Date'}
                </button>
              </div>

              <label className="relative block mt-2.5">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 pointer-events-none" />
                <input
                  type="search"
                  value={desktopSearchQuery}
                  onChange={(e) => setDesktopSearchQuery(e.target.value)}
                  placeholder="Rechercher dans ce dossier Windows…"
                  aria-label="Rechercher dans le dossier Windows"
                  className="w-full h-10 pl-9 pr-10 rounded-xl border border-slate-200 bg-white text-sm text-slate-800 placeholder:text-slate-400 shadow-sm focus:outline-none focus:ring-2 focus:ring-sky-500/30 focus:border-sky-400"
                />
                {desktopSearchQuery && (
                  <button
                    type="button"
                    onClick={() => setDesktopSearchQuery('')}
                    aria-label="Effacer la recherche"
                    className="absolute right-2 top-1/2 -translate-y-1/2 w-7 h-7 rounded-lg flex items-center justify-center text-slate-500 hover:bg-slate-100"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </label>

              {(dragPayload?.sourceKind === 'desktop' || externalFileDrag) && (
                <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar px-3 py-2 rounded-xl bg-sky-50/90 border border-dashed border-sky-300 text-xs">
                  <span className="font-semibold text-sky-900 shrink-0 pr-1">
                    {externalFileDrag ? 'Importer vers :' : 'Déposer vers :'}
                  </span>
                  {desktopUserFolders.map((uf) => {
                    const dKey = `desktop-quick::${uf.path}`;
                    const isOver = dropTargetKey === dKey;
                    const isSameFolder =
                      uf.path.replace(/[\\/]+$/, '').toLowerCase() ===
                      desktopDriveState.currentPath.replace(/[\\/]+$/, '').toLowerCase();
                    if (isSameFolder) return null;
                    return (
                      <div
                        key={uf.key}
                        onDragOver={(e) => {
                          const activeDrag = dragPayloadRef.current ?? dragPayload;
                          if (isExternalFileDrag(e, Boolean(activeDrag))) {
                            e.preventDefault();
                            e.stopPropagation();
                            e.dataTransfer.dropEffect = 'copy';
                            setDropTargetKey(dKey);
                            return;
                          }
                          const canDropNow =
                            activeDrag?.sourceKind === 'desktop' &&
                            !activeDrag.paths.some((p) =>
                              isDesktopPathSelfOrDescendant(p, uf.path)
                            );
                          if (canDropNow) {
                            e.preventDefault();
                            e.stopPropagation();
                            e.dataTransfer.dropEffect =
                              e.ctrlKey || e.metaKey || e.altKey ? 'copy' : 'move';
                            setDropTargetKey(dKey);
                          }
                        }}
                        onDragLeave={(e) => {
                          if (
                            dropTargetKey === dKey &&
                            !e.currentTarget.contains(e.relatedTarget as Node | null)
                          ) {
                            setDropTargetKey(null);
                          }
                        }}
                        onDrop={(e) => {
                          const activeDrag = dragPayloadRef.current ?? dragPayload;
                          if (isExternalFileDrag(e, Boolean(activeDrag))) {
                            void handleExternalDropToDesktopDir(e, uf.path, uf.label);
                            return;
                          }
                          if (
                            activeDrag?.sourceKind === 'desktop' &&
                            !activeDrag.paths.some((p) =>
                              isDesktopPathSelfOrDescendant(p, uf.path)
                            )
                          ) {
                            e.preventDefault();
                            e.stopPropagation();
                            void handleDesktopDropToTarget(
                              uf.path,
                              e.ctrlKey || e.metaKey || e.altKey
                            );
                          }
                        }}
                        className={`h-7 px-2.5 rounded-lg border flex items-center gap-1 shrink-0 transition-colors ${
                          isOver
                            ? 'bg-sky-600 text-white border-sky-600 font-semibold'
                            : 'bg-white text-slate-700 border-sky-200'
                        }`}
                      >
                        <Folder className="w-3 h-3" />
                        <span>{uf.label}</span>
                      </div>
                    );
                  })}
                  {desktopDrives.map((drv) => {
                    const dKey = `desktop-drive-drop::${drv.rootPath}`;
                    const isOver = dropTargetKey === dKey;
                    const isSameFolder =
                      drv.rootPath.replace(/[\\/]+$/, '').toLowerCase() ===
                      desktopDriveState.currentPath.replace(/[\\/]+$/, '').toLowerCase();
                    if (isSameFolder) return null;
                    return (
                      <div
                        key={drv.rootPath}
                        onDragOver={(e) => {
                          const activeDrag = dragPayloadRef.current ?? dragPayload;
                          if (isExternalFileDrag(e, Boolean(activeDrag))) {
                            e.preventDefault();
                            e.stopPropagation();
                            e.dataTransfer.dropEffect = 'copy';
                            setDropTargetKey(dKey);
                            return;
                          }
                          const canDropNow =
                            activeDrag?.sourceKind === 'desktop' &&
                            !activeDrag.paths.some((p) =>
                              isDesktopPathSelfOrDescendant(p, drv.rootPath)
                            );
                          if (canDropNow) {
                            e.preventDefault();
                            e.stopPropagation();
                            e.dataTransfer.dropEffect =
                              e.ctrlKey || e.metaKey || e.altKey ? 'copy' : 'move';
                            setDropTargetKey(dKey);
                          }
                        }}
                        onDragLeave={(e) => {
                          if (
                            dropTargetKey === dKey &&
                            !e.currentTarget.contains(e.relatedTarget as Node | null)
                          ) {
                            setDropTargetKey(null);
                          }
                        }}
                        onDrop={(e) => {
                          const activeDrag = dragPayloadRef.current ?? dragPayload;
                          if (isExternalFileDrag(e, Boolean(activeDrag))) {
                            const drvLabel =
                              drv.isMtp || drv.driveType === 'mobile-usb'
                                ? drv.label
                                : `${drv.label} (${drv.letter})`;
                            void handleExternalDropToDesktopDir(
                              e,
                              drv.rootPath,
                              drvLabel
                            );
                            return;
                          }
                          if (
                            activeDrag?.sourceKind === 'desktop' &&
                            !activeDrag.paths.some((p) =>
                              isDesktopPathSelfOrDescendant(p, drv.rootPath)
                            )
                          ) {
                            e.preventDefault();
                            e.stopPropagation();
                            void handleDesktopDropToTarget(
                              drv.rootPath,
                              e.ctrlKey || e.metaKey || e.altKey
                            );
                          }
                        }}
                        className={`h-7 px-2.5 rounded-lg border flex items-center gap-1 shrink-0 transition-colors ${
                          isOver
                            ? 'bg-sky-600 text-white border-sky-600 font-semibold'
                            : 'bg-white text-slate-700 border-sky-200'
                        }`}
                      >
                        {drv.isMtp || drv.driveType === 'mobile-usb' ? (
                          <Smartphone className="w-3 h-3" />
                        ) : (
                          <HardDrive className="w-3 h-3" />
                        )}
                        <span>{drv.isMtp ? drv.label : drv.letter}</span>
                      </div>
                    );
                  })}
                  {[
                    { id: ROOT_IDS.PRIMARY, label: 'Stockage principal Pivot' },
                    { id: ROOT_IDS.DOWNLOADS, label: 'Téléchargements Pivot' },
                  ].map((pTarget) => {
                    const pKey = `desktop-to-pivot::${pTarget.id}`;
                    const isOver = dropTargetKey === pKey;
                    return (
                      <div
                        key={pTarget.id}
                        onDragOver={(e) => {
                          const activeDrag = dragPayloadRef.current ?? dragPayload;
                          if (isExternalFileDrag(e, Boolean(activeDrag))) {
                            e.preventDefault();
                            e.stopPropagation();
                            e.dataTransfer.dropEffect = 'copy';
                            setDropTargetKey(pKey);
                            return;
                          }
                          if (activeDrag?.sourceKind === 'desktop') {
                            e.preventDefault();
                            e.stopPropagation();
                            e.dataTransfer.dropEffect =
                              e.ctrlKey || e.metaKey || e.altKey ? 'copy' : 'move';
                            setDropTargetKey(pKey);
                          }
                        }}
                        onDragLeave={(e) => {
                          if (
                            dropTargetKey === pKey &&
                            !e.currentTarget.contains(e.relatedTarget as Node | null)
                          ) {
                            setDropTargetKey(null);
                          }
                        }}
                        onDrop={(e) => {
                          const activeDrag = dragPayloadRef.current ?? dragPayload;
                          if (isExternalFileDrag(e, Boolean(activeDrag))) {
                            void handleExternalDropToPivotFolder(e, pTarget.id, pTarget.label);
                            return;
                          }
                          if (activeDrag?.sourceKind === 'desktop') {
                            e.preventDefault();
                            e.stopPropagation();
                            void handleDesktopDropToPivotTarget(
                              pTarget.id,
                              e.ctrlKey || e.metaKey || e.altKey,
                              pTarget.label
                            );
                          }
                        }}
                        className={`h-7 px-2.5 rounded-lg border flex items-center gap-1 shrink-0 transition-colors ${
                          isOver
                            ? 'bg-amber-600 text-white border-amber-600 font-semibold'
                            : 'bg-amber-50/80 text-amber-900 border-amber-300'
                        }`}
                      >
                        <Smartphone className="w-3 h-3" />
                        <span>{pTarget.label}</span>
                      </div>
                    );
                  })}
                  <span className="text-[11px] text-sky-700 shrink-0 pl-1">
                    {externalFileDrag
                      ? 'ou déposez directement dans un sous-dossier ci-dessous'
                      : '(Ctrl + glisser pour copier)'}
                  </span>
                </div>
              )}

              {clipboardState && (
                <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-sky-50 border border-sky-200 text-xs text-sky-900">
                  <span className="truncate font-medium">
                    Presse-papiers ({clipboardState.mode === 'cut' ? 'Couper' : 'Copier'}) :{' '}
                    {clipboardState.sourceKind === 'desktop'
                      ? clipboardState.paths.length
                      : clipboardState.entries.length}{' '}
                    élément(s) prêt(s)
                  </span>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => void handlePasteClipboard()}
                      className="h-7 px-2.5 rounded-lg bg-sky-600 text-white font-semibold hover:bg-sky-700 flex items-center gap-1"
                    >
                      <ClipboardPaste className="w-3.5 h-3.5" />
                      Coller ici (Ctrl+V)
                    </button>
                    <button
                      type="button"
                      onClick={() => setClipboardState(null)}
                      className="h-7 px-2 rounded-lg bg-white border border-sky-200 text-slate-600 hover:bg-slate-50"
                    >
                      Vider
                    </button>
                  </div>
                </div>
              )}
            </div>

            {desktopDriveState.loading ? (
              <div className="py-16 text-center text-sm text-slate-500">
                Lecture de{' '}
                {desktopDriveState.drive.isMtp ||
                desktopDriveState.drive.driveType === 'mobile-usb'
                  ? desktopDriveState.drive.label
                  : `disque ${desktopDriveState.drive.letter}`}
                ...
              </div>
            ) : desktopDriveState.error ? (
              <div className="p-5 rounded-2xl bg-rose-50 border border-rose-200 text-sm text-rose-700 space-y-2">
                <p className="font-semibold">Dossier inaccessible</p>
                <p className="text-xs">{desktopDriveState.error}</p>
              </div>
            ) : sortedDesktopItems.length === 0 ? (
              <div className="py-14 px-4 text-center rounded-2xl border border-slate-200 bg-slate-50 space-y-2">
                <FolderOpen className="w-10 h-10 text-slate-300 mx-auto" />
                <p className="text-sm font-medium text-slate-700">Ce dossier est vide</p>
                <p className="text-xs text-slate-500 max-w-md mx-auto">
                  {desktopDriveState.drive.isMtp || desktopDriveState.drive.driveType === 'mobile-usb'
                    ? 'Si votre téléphone vient d’être branché en USB, déverrouillez son écran et activez le transfert de fichiers (MTP), puis cliquez sur Actualiser.'
                    : 'Clic droit pour coller ou créer un nouveau dossier.'}
                </p>
              </div>
            ) : visibleDesktopItems.length === 0 ? (
              <div className="py-12 px-4 text-center rounded-2xl border border-slate-200 bg-white space-y-2">
                <Search className="w-8 h-8 text-slate-300 mx-auto" />
                <p className="text-sm font-medium text-slate-700">Aucun résultat</p>
                <p className="text-xs text-slate-500">
                  Aucun élément ne correspond à « {desktopSearchQuery} » dans ce dossier.
                </p>
              </div>
            ) : viewMode === 'list' ? (
              <div className="divide-y divide-slate-100 border border-slate-200/90 rounded-xl bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden">
                <div className="hidden sm:flex items-center gap-2.5 px-3 py-2 bg-slate-50/90 border-b border-slate-200/80 text-[11px] font-semibold text-slate-500">
                  <span className="w-8 shrink-0" />
                  <span className="flex-1 min-w-0">Nom</span>
                  <span className="w-36 shrink-0">Modifié le</span>
                  <span className="w-24 shrink-0 text-right">Taille</span>
                  <span className="w-36 shrink-0 text-right">Actions</span>
                </div>
                {visibleDesktopItems.map((item, idx) => {
                  const previewEntry = desktopItemToEntry(item);
                  const orderedDesktopPaths = visibleDesktopItems.map((i) => i.path);
                  const isSelected = selectedDesktopPaths.has(item.path);
                  const dropKey = `desktop::${item.path}`;
                  const isDropTarget = item.isDirectory && dropTargetKey === dropKey;
                  return (
                    <div
                      key={item.path}
                      draggable
                      onDragStart={(e) => {
                        const paths =
                          selectedDesktopPaths.has(item.path) && selectedDesktopPaths.size > 0
                            ? Array.from(selectedDesktopPaths)
                            : [item.path];
                        beginInternalDrag(e, { sourceKind: 'desktop', paths }, paths);
                      }}
                      onDragEnd={endInternalDrag}
                      onDragOver={(e) => {
                        if (!item.isDirectory) return;
                        const activeDrag = dragPayloadRef.current ?? dragPayload;
                        if (isExternalFileDrag(e, Boolean(activeDrag))) {
                          e.preventDefault();
                          e.stopPropagation();
                          e.dataTransfer.dropEffect = 'copy';
                          setDropTargetKey(dropKey);
                          return;
                        }
                        if (
                          activeDrag?.sourceKind === 'desktop' &&
                          !activeDrag.paths.some((p) =>
                            isDesktopPathSelfOrDescendant(p, item.path)
                          )
                        ) {
                          e.preventDefault();
                          e.stopPropagation();
                          e.dataTransfer.dropEffect =
                            e.ctrlKey || e.metaKey || e.altKey ? 'copy' : 'move';
                          setDropTargetKey(dropKey);
                        } else if (activeDrag?.sourceKind === 'pivot') {
                          e.preventDefault();
                          e.stopPropagation();
                          e.dataTransfer.dropEffect =
                            e.ctrlKey || e.metaKey || e.altKey ? 'copy' : 'move';
                          setDropTargetKey(dropKey);
                        }
                      }}
                      onDragLeave={(e) => {
                        if (
                          dropTargetKey === dropKey &&
                          !e.currentTarget.contains(e.relatedTarget as Node | null)
                        ) {
                          setDropTargetKey(null);
                        }
                      }}
                      onDrop={(e) => {
                        if (!item.isDirectory) return;
                        const activeDrag = dragPayloadRef.current ?? dragPayload;
                        if (isExternalFileDrag(e, Boolean(activeDrag))) {
                          void handleExternalDropToDesktopDir(e, item.path, item.name);
                          return;
                        }
                        if (activeDrag?.sourceKind === 'desktop') {
                          e.preventDefault();
                          e.stopPropagation();
                          void handleDesktopDropToTarget(
                            item.path,
                            e.ctrlKey || e.metaKey || e.altKey
                          );
                        } else if (activeDrag?.sourceKind === 'pivot') {
                          e.preventDefault();
                          e.stopPropagation();
                          void handlePivotDropToDesktopTarget(
                            item.path,
                            e.ctrlKey || e.metaKey || e.altKey,
                            item.name
                          );
                        }
                      }}
                      onContextMenu={(e) => {
                        const chosen =
                          selectedDesktopPaths.has(item.path) && selectedDesktopPaths.size > 0
                            ? sortedDesktopItems.filter((i) =>
                                selectedDesktopPaths.has(i.path)
                              )
                            : [item];
                        if (!selectedDesktopPaths.has(item.path)) {
                          setSelectedDesktopPaths(new Set([item.path]));
                        }
                        openContextMenu(e, {
                          kind: 'desktop-item',
                          item,
                          items: chosen,
                        });
                      }}
                      className={`group flex items-center justify-between gap-2.5 px-3 py-2 min-h-[52px] transition-colors ${
                        isDropTarget
                          ? 'bg-sky-100/90 ring-2 ring-inset ring-sky-500'
                          : isSelected
                          ? 'bg-sky-50/70'
                          : 'hover:bg-slate-50/80'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleDesktopSelect(
                            item.path,
                            idx,
                            orderedDesktopPaths,
                            e.shiftKey
                          );
                        }}
                        aria-label={isSelected ? 'Désélectionner' : 'Sélectionner'}
                        className={`min-w-[32px] min-h-[32px] flex items-center justify-center rounded-lg shrink-0 transition-opacity ${
                          isSelected
                            ? 'text-sky-600 opacity-100'
                            : desktopSelectionMode || selectedDesktopPaths.size > 0
                            ? 'text-slate-400 hover:text-sky-600 opacity-100'
                            : 'text-slate-300 group-hover:text-slate-500 hover:!text-sky-600'
                        }`}
                      >
                        {isSelected ? (
                          <CheckSquare className="w-4 h-4" />
                        ) : (
                          <Square className="w-4 h-4" />
                        )}
                      </button>
                      <div
                        role="button"
                        tabIndex={0}
                        onClick={(e) => {
                          if (
                            e.ctrlKey ||
                            e.metaKey ||
                            e.shiftKey ||
                            desktopSelectionMode
                          ) {
                            e.preventDefault();
                            toggleDesktopSelect(
                              item.path,
                              idx,
                              orderedDesktopPaths,
                              e.shiftKey
                            );
                            return;
                          }
                          void handleOpenDesktopFsItem(item);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            void handleOpenDesktopFsItem(item);
                          }
                        }}
                        className="flex items-center gap-2.5 flex-1 min-w-0 text-left cursor-grab active:cursor-grabbing select-none"
                      >
                        <FileThumbnail entry={previewEntry} variant="compact" />
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-medium text-slate-900 truncate">
                            {item.name}
                          </p>
                          <p className="sm:hidden text-xs text-slate-500 tabular-nums mt-0.5 truncate">
                            {item.isDirectory ? (
                              (() => {
                                const norm = normalizeDesktopSizeKey(item.path);
                                const cached = desktopFolderSizeCache[norm];
                                const known = cached !== undefined || calculatedDesktopFolderSizes.has(norm);
                                const displaySize = cached !== undefined ? cached : item.size;
                                return known ? (
                                  <span
                                    title={`${formatSizeMbAndGb(displaySize)} · ${displaySize.toLocaleString('fr-FR')} octets`}
                                    className="inline-flex px-1.5 py-0.5 rounded-md bg-sky-50 text-sky-800 font-semibold"
                                  >
                                    {formatSizeCompactMbGb(displaySize)}
                                  </span>
                                ) : calculatingDesktopFolderSizes ? (
                                  'Calcul…'
                                ) : (
                                  'Dossier'
                                );
                              })()
                            ) : (
                              formatSizeCompactMbGb(item.size)
                            )}
                            <span className="mx-1.5">·</span>
                            {formatDateRelative(item.modifiedAt)}
                          </p>
                        </div>
                      </div>

                      <span className="hidden sm:block w-36 shrink-0 text-xs text-slate-500 tabular-nums truncate">
                        {formatDateRelative(item.modifiedAt)}
                      </span>
                      <span className="hidden sm:block w-44 shrink-0 text-right text-xs text-slate-500 tabular-nums">
                        {item.isDirectory ? (
                          (() => {
                            const norm = normalizeDesktopSizeKey(item.path);
                            const cached = desktopFolderSizeCache[norm];
                            const known = cached !== undefined || calculatedDesktopFolderSizes.has(norm);
                            const displaySize = cached !== undefined ? cached : item.size;
                            return known ? (
                              <span
                                title={`${formatSizeMbAndGb(displaySize)} · ${displaySize.toLocaleString('fr-FR')} octets`}
                                className="inline-flex px-1.5 py-0.5 rounded-md bg-sky-50 text-sky-800 font-semibold whitespace-nowrap"
                              >
                                {formatSizeMbAndGb(displaySize)}
                              </span>
                            ) : calculatingDesktopFolderSizes ? (
                              <span className="text-sky-600">Calcul…</span>
                            ) : (
                              <span className="text-slate-400">—</span>
                            );
                          })()
                        ) : (
                          formatSizeCompactMbGb(item.size)
                        )}
                      </span>
                      {!desktopSelectionMode && (
                        <div className="flex items-center gap-1 shrink-0 sm:w-36 sm:justify-end">
                          {previewEntry.kind === 'pdf' && (
                            <button
                              type="button"
                              onClick={() => void handleOpenDesktopFsItem(item)}
                              className="h-9 px-3 rounded-lg bg-sky-50 text-sky-700 hover:bg-sky-100 text-xs font-semibold flex items-center gap-1.5"
                            >
                              <PenTool className="w-3.5 h-3.5" />
                              <span className="hidden sm:inline">Lire / Signer</span>
                            </button>
                          )}
                          {previewEntry.kind === 'word' && (
                            <button
                              type="button"
                              onClick={() => void handleOpenDesktopFsItem(item)}
                              className="h-9 px-3 rounded-lg bg-blue-50 text-blue-700 hover:bg-blue-100 text-xs font-semibold flex items-center gap-1.5"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                              <span className="hidden sm:inline">Lire / Éditer</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleOpenMoveModal([previewEntry], undefined, 'copy')}
                            aria-label="Copier"
                            title="Copier"
                            className="min-w-[38px] min-h-[38px] flex items-center justify-center rounded-lg text-emerald-600 hover:bg-emerald-50"
                          >
                            <Copy className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleOpenMoveModal([previewEntry], undefined, 'move')}
                            aria-label="Déplacer"
                            title="Déplacer"
                            className="min-w-[38px] min-h-[38px] flex items-center justify-center rounded-lg text-sky-600 hover:bg-sky-50"
                          >
                            <FolderInput className="w-4 h-4" />
                          </button>
                          {!item.isDirectory && (
                            <button
                              type="button"
                              onClick={async () => {
                                const b = await readDesktopFileBytes(item.path);
                                await downloadOrShareFile(previewEntry, b);
                              }}
                              aria-label="Copier ou télécharger"
                              className="min-w-[38px] min-h-[38px] hidden sm:flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
                            >
                              <Download className="w-4 h-4" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleRenameDesktopItem(item)}
                            aria-label="Renommer"
                            className="min-w-[38px] min-h-[38px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
                          >
                            <Pencil className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDeleteDesktopItem(item)}
                            aria-label="Supprimer"
                            className="min-w-[38px] min-h-[38px] flex items-center justify-center rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 gap-2.5">
                {visibleDesktopItems.map((item, idx) => {
                  const previewEntry = desktopItemToEntry(item);
                  const orderedDesktopPaths = visibleDesktopItems.map((i) => i.path);
                  const isSelected = selectedDesktopPaths.has(item.path);
                  const dropKey = `desktop::${item.path}`;
                  const isDropTarget = item.isDirectory && dropTargetKey === dropKey;
                  return (
                    <div
                      key={item.path}
                      draggable
                      onDragStart={(e) => {
                        const paths =
                          selectedDesktopPaths.has(item.path) && selectedDesktopPaths.size > 0
                            ? Array.from(selectedDesktopPaths)
                            : [item.path];
                        beginInternalDrag(e, { sourceKind: 'desktop', paths }, paths);
                      }}
                      onDragEnd={endInternalDrag}
                      onDragOver={(e) => {
                        if (!item.isDirectory) return;
                        const activeDrag = dragPayloadRef.current ?? dragPayload;
                        if (isExternalFileDrag(e, Boolean(activeDrag))) {
                          e.preventDefault();
                          e.stopPropagation();
                          e.dataTransfer.dropEffect = 'copy';
                          setDropTargetKey(dropKey);
                          return;
                        }
                        if (
                          activeDrag?.sourceKind === 'desktop' &&
                          !activeDrag.paths.some((p) =>
                            isDesktopPathSelfOrDescendant(p, item.path)
                          )
                        ) {
                          e.preventDefault();
                          e.stopPropagation();
                          e.dataTransfer.dropEffect =
                            e.ctrlKey || e.metaKey || e.altKey ? 'copy' : 'move';
                          setDropTargetKey(dropKey);
                        } else if (activeDrag?.sourceKind === 'pivot') {
                          e.preventDefault();
                          e.stopPropagation();
                          e.dataTransfer.dropEffect =
                            e.ctrlKey || e.metaKey || e.altKey ? 'copy' : 'move';
                          setDropTargetKey(dropKey);
                        }
                      }}
                      onDragLeave={(e) => {
                        if (
                          dropTargetKey === dropKey &&
                          !e.currentTarget.contains(e.relatedTarget as Node | null)
                        ) {
                          setDropTargetKey(null);
                        }
                      }}
                      onDrop={(e) => {
                        if (!item.isDirectory) return;
                        const activeDrag = dragPayloadRef.current ?? dragPayload;
                        if (isExternalFileDrag(e, Boolean(activeDrag))) {
                          void handleExternalDropToDesktopDir(e, item.path, item.name);
                          return;
                        }
                        if (activeDrag?.sourceKind === 'desktop') {
                          e.preventDefault();
                          e.stopPropagation();
                          void handleDesktopDropToTarget(
                            item.path,
                            e.ctrlKey || e.metaKey || e.altKey
                          );
                        } else if (activeDrag?.sourceKind === 'pivot') {
                          e.preventDefault();
                          e.stopPropagation();
                          void handlePivotDropToDesktopTarget(
                            item.path,
                            e.ctrlKey || e.metaKey || e.altKey,
                            item.name
                          );
                        }
                      }}
                      onContextMenu={(e) => {
                        const chosen =
                          selectedDesktopPaths.has(item.path) && selectedDesktopPaths.size > 0
                            ? sortedDesktopItems.filter((i) =>
                                selectedDesktopPaths.has(i.path)
                              )
                            : [item];
                        if (!selectedDesktopPaths.has(item.path)) {
                          setSelectedDesktopPaths(new Set([item.path]));
                        }
                        openContextMenu(e, {
                          kind: 'desktop-item',
                          item,
                          items: chosen,
                        });
                      }}
                      className={`group relative rounded-xl border transition-all flex flex-col overflow-hidden ${
                        isDropTarget
                          ? 'border-sky-600 ring-2 ring-sky-500 bg-sky-50'
                          : isSelected
                          ? 'border-sky-500 ring-2 ring-sky-500/30 bg-sky-50/30'
                          : 'border-slate-200/80 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)] hover:border-sky-300 hover:shadow-sm'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleDesktopSelect(
                            item.path,
                            idx,
                            orderedDesktopPaths,
                            e.shiftKey
                          );
                        }}
                        aria-label={isSelected ? 'Désélectionner' : 'Sélectionner'}
                        className={`absolute top-2 left-2 z-10 w-6 h-6 rounded-md bg-white/95 shadow-sm border flex items-center justify-center transition-opacity ${
                          isSelected
                            ? 'border-sky-500 opacity-100'
                            : desktopSelectionMode || selectedDesktopPaths.size > 0
                            ? 'border-slate-200 opacity-100'
                            : 'border-slate-200 opacity-0 group-hover:opacity-100 focus:opacity-100'
                        }`}
                      >
                        {isSelected ? (
                          <CheckSquare className="w-3.5 h-3.5 text-sky-600" />
                        ) : (
                          <Square className="w-3.5 h-3.5 text-slate-400" />
                        )}
                      </button>
                      <div
                        role="button"
                        tabIndex={0}
                        onClick={(e) => {
                          if (
                            e.ctrlKey ||
                            e.metaKey ||
                            e.shiftKey ||
                            desktopSelectionMode
                          ) {
                            e.preventDefault();
                            toggleDesktopSelect(
                              item.path,
                              idx,
                              orderedDesktopPaths,
                              e.shiftKey
                            );
                            return;
                          }
                          void handleOpenDesktopFsItem(item);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            void handleOpenDesktopFsItem(item);
                          }
                        }}
                        className="p-2 pb-1.5 text-left flex flex-col gap-1.5 flex-1 cursor-grab active:cursor-grabbing select-none"
                      >
                        <FileThumbnail entry={previewEntry} variant="tile" />
                        <div className="min-w-0 px-0.5">
                          <p className="text-xs font-medium text-slate-900 truncate">
                            {item.name}
                          </p>
                          <p className="text-[10px] text-slate-500 tabular-nums mt-0.5 truncate">
                            {item.isDirectory ? (
                              (() => {
                                const norm = normalizeDesktopSizeKey(item.path);
                                const cached = desktopFolderSizeCache[norm];
                                const known = cached !== undefined || calculatedDesktopFolderSizes.has(norm);
                                const displaySize = cached !== undefined ? cached : item.size;
                                return known ? (
                                  <span
                                    title={`${formatSizeMbAndGb(displaySize)} · ${displaySize.toLocaleString('fr-FR')} octets`}
                                    className="inline-flex px-1.5 py-0.5 rounded-md bg-sky-50 text-sky-800 font-semibold"
                                  >
                                    {formatSizeCompactMbGb(displaySize)}
                                  </span>
                                ) : calculatingDesktopFolderSizes ? (
                                  'Calcul…'
                                ) : (
                                  'Dossier'
                                );
                              })()
                            ) : (
                              formatSizeCompactMbGb(item.size)
                            )}
                          </p>
                        </div>
                      </div>
                      {!desktopSelectionMode && (
                        <div className="flex items-center justify-end gap-0.5 px-1.5 pb-1.5 pt-0.5 border-t border-slate-50">
                          <button
                            type="button"
                            onClick={() => handleOpenMoveModal([previewEntry], undefined, 'copy')}
                            aria-label="Copier"
                            title="Copier"
                            className="min-w-[28px] min-h-[28px] flex items-center justify-center rounded-md text-emerald-600 hover:bg-emerald-50"
                          >
                            <Copy className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleOpenMoveModal([previewEntry], undefined, 'move')}
                            aria-label="Déplacer"
                            title="Déplacer"
                            className="min-w-[28px] min-h-[28px] flex items-center justify-center rounded-md text-sky-600 hover:bg-sky-50"
                          >
                            <FolderInput className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleRenameDesktopItem(item)}
                            aria-label="Renommer"
                            className="min-w-[28px] min-h-[28px] flex items-center justify-center rounded-md text-slate-500 hover:bg-slate-100"
                          >
                            <Pencil className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDeleteDesktopItem(item)}
                            aria-label="Supprimer"
                            className="min-w-[28px] min-h-[28px] flex items-center justify-center rounded-md text-slate-400 hover:text-rose-600 hover:bg-rose-50"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>
          </div>
        ) : isMobileFolderView && mobileFolderState ? (
          /* MOBILE UNRESTRICTED FOLDER BROWSER (MATCHES WINDOWS DESKTOP EXPLORER LAYOUT) */
          <div className="flex flex-col lg:flex-row gap-4 items-start">
            <div className="w-full lg:w-56 shrink-0 space-y-2">
              <aside className="w-full rounded-2xl border border-slate-200 bg-white p-3 grid grid-cols-2 lg:grid-cols-1 gap-1">
                <button
                  type="button"
                  onClick={() => setBrowseView({ kind: 'home' })}
                  className="col-span-2 lg:col-span-1 min-w-0 min-h-[40px] lg:min-h-0 flex items-center gap-2 rounded-lg px-2 py-2 text-left text-xs font-medium text-slate-700 hover:bg-sky-50 hover:text-sky-800"
                >
                  <Home className="w-4 h-4 shrink-0 text-slate-500" />
                  <span>Accueil</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setBrowseView({
                      kind: 'category',
                      category: 'images',
                      title: 'Images et captures',
                    })
                  }
                  className="col-span-2 lg:col-span-1 min-w-0 min-h-[40px] lg:min-h-0 flex items-center gap-2 rounded-lg px-2 py-2 text-left text-xs font-medium text-slate-700 hover:bg-sky-50 hover:text-sky-800"
                >
                  <ImageIcon className="w-4 h-4 shrink-0 text-violet-500" />
                  <span>Galerie</span>
                </button>

                <div className="col-span-2 lg:col-span-1 border-t border-slate-100 my-1" />
                <p className="col-span-2 lg:col-span-1 px-2 py-1 text-[11px] font-semibold tracking-wide text-slate-500">
                  Accès rapide
                </p>
                {mobileQuickAccessFolders.map((folder) => {
                  const isActive =
                    !mobileFolderState.safTreeUri &&
                    mobileFolderState.listing.currentPath.replace(/\/+$/, '') ===
                      folder.path.replace(/\/+$/, '');
                  return (
                    <button
                      key={folder.key}
                      type="button"
                      onClick={() => {
                        if (folder.key === 'pictures') {
                          setSearchQuery('');
                          setPhotoFolderFilter('ALL');
                          setBrowseView({
                            kind: 'category',
                            category: 'images',
                            title: 'Images',
                          });
                          return;
                        }
                        void openMobileFolderPath({
                          dirPath: folder.path,
                          rootLabel: activeMobileRoot.label || 'Stockage interne',
                        });
                      }}
                      className={`min-w-0 min-h-[40px] lg:min-h-0 flex items-center gap-2 rounded-lg px-2 py-2 text-left text-xs hover:bg-sky-50 hover:text-sky-800 ${
                        isActive
                          ? 'bg-sky-50 font-semibold text-sky-800'
                          : 'text-slate-700'
                      }`}
                    >
                      <FolderOpen className="w-4 h-4 shrink-0 text-sky-600" />
                      <span className="truncate">{folder.label}</span>
                    </button>
                  );
                })}

                <p className="col-span-2 lg:col-span-1 px-2 pt-3 pb-1 text-[11px] font-semibold tracking-wide text-slate-500">
                  Dossiers autorisés
                </p>
                {mobileRoots.safTrees.map((tree) => {
                  const isActive = mobileFolderState.safTreeUri === tree.uri;
                  return (
                    <button
                      key={tree.uri}
                      type="button"
                      onClick={() => {
                        setMobileNavStack([]);
                        void openMobileFolderPath({
                          safTreeUri: tree.uri,
                          documentId: tree.documentId,
                          rootLabel: tree.label,
                          pushHistory: false,
                        });
                      }}
                      className={`min-w-0 min-h-[40px] lg:min-h-0 flex items-center gap-2 rounded-lg px-2 py-2 text-left text-xs hover:bg-sky-50 hover:text-sky-800 ${
                        isActive
                          ? 'bg-sky-50 font-semibold text-sky-800'
                          : 'text-slate-700'
                      }`}
                    >
                      <FolderOpen className="w-4 h-4 shrink-0 text-emerald-600" />
                      <span className="truncate">{tree.label}</span>
                    </button>
                  );
                })}
                <button
                  type="button"
                  onClick={async () => {
                    const summary = await linkAndroidSafFolder();
                    await refreshData();
                    notify(summary.message);
                  }}
                  className="col-span-2 lg:col-span-1 min-w-0 min-h-[40px] lg:min-h-0 flex items-center gap-2 rounded-lg px-2 py-2 text-left text-xs text-emerald-700 hover:bg-emerald-50"
                >
                  <FolderPlus className="w-4 h-4 shrink-0 text-emerald-600" />
                  <span className="truncate">Android/data (SAF)</span>
                </button>

                <p className="col-span-2 lg:col-span-1 px-2 pt-3 pb-1 text-[11px] font-semibold tracking-wide text-slate-500">
                  Stockage mobile
                </p>
                {(mobileRoots.roots.length > 0
                  ? mobileRoots.roots
                  : [activeMobileRoot]
                ).map((root) => {
                  const isActive =
                    !mobileFolderState.safTreeUri &&
                    mobileFolderState.listing.currentPath.startsWith(root.path);
                  return (
                    <button
                      key={root.id}
                      type="button"
                      onClick={() => {
                        setMobileNavStack([]);
                        void openMobileFolderPath({
                          dirPath: root.path,
                          rootLabel: root.label,
                          pushHistory: false,
                        });
                      }}
                      className={`min-w-0 min-h-[40px] lg:min-h-0 flex items-center gap-2 rounded-lg px-2 py-2 text-left text-xs hover:bg-sky-50 ${
                        isActive
                          ? 'bg-sky-50 font-semibold text-sky-800'
                          : 'text-slate-700'
                      }`}
                    >
                      <Smartphone className="w-4 h-4 shrink-0 text-slate-500" />
                      <span className="truncate flex-1">{root.label}</span>
                    </button>
                  );
                })}

                <p className="col-span-2 lg:col-span-1 px-2 pt-3 pb-1 text-[11px] font-bold uppercase tracking-wide text-slate-500">
                  Réseau
                </p>
                {libraryNetworkEntries.length > 0 ? (
                  libraryNetworkEntries.map((connection) => (
                    <button
                      key={connection.id}
                      type="button"
                      onClick={() => setActiveLanBrowser(connection)}
                      className="col-span-2 lg:col-span-1 min-w-0 min-h-[40px] lg:min-h-0 flex items-center gap-2 rounded-lg px-2 py-2 text-left text-xs text-slate-700 hover:bg-sky-50 hover:text-sky-800"
                    >
                      <Server className="w-4 h-4 shrink-0 text-indigo-600" />
                      <span className="truncate">{connection.name}</span>
                    </button>
                  ))
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setNetworkInitialProtocol('SMB');
                      setNetworkInitialHost('');
                      setNetworkInitialName('');
                      setNetworkModalOpen(true);
                    }}
                    className="col-span-2 lg:col-span-1 min-w-0 min-h-[40px] lg:min-h-0 flex items-center gap-2 rounded-lg px-2 py-2 text-left text-xs text-slate-600 hover:bg-sky-50 hover:text-sky-800"
                  >
                    <Server className="w-4 h-4 shrink-0 text-indigo-600" />
                    <span className="truncate">
                      {lanScanning ? 'Recherche sur le réseau...' : 'Connecter un PC (SMB)'}
                    </span>
                  </button>
                )}
              </aside>
            </div>

            <section className="min-w-0 flex-1 space-y-4 min-h-[55vh] rounded-2xl w-full">
              <div className="space-y-3 pb-3 border-b border-slate-200/80">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <button
                      type="button"
                      onClick={() => {
                        if (mobileNavStack.length > 0) {
                          const prevLoc = mobileNavStack[mobileNavStack.length - 1];
                          setMobileNavStack((prev) => prev.slice(0, -1));
                          void openMobileFolderPath({
                            ...prevLoc,
                            pushHistory: false,
                          });
                        } else if (
                          mobileFolderState.listing.parentPath &&
                          mobileFolderState.listing.parentPath !==
                            mobileFolderState.listing.currentPath
                        ) {
                          void openMobileFolderPath({
                            dirPath: mobileFolderState.listing.parentPath,
                            rootLabel: mobileFolderState.rootLabel,
                            pushHistory: false,
                          });
                        } else {
                          setMobileNavStack([]);
                          setBrowseView({ kind: 'home' });
                        }
                      }}
                      aria-label="Retour"
                      title="Retour au dossier parent"
                      className="min-w-[44px] min-h-[44px] -ml-1.5 flex items-center justify-center rounded-xl bg-white border border-slate-200/80 text-slate-700 hover:bg-slate-50 shadow-[0_1px_2px_rgba(15,23,42,0.03)] transition-colors shrink-0"
                    >
                      <ArrowLeft className="w-5 h-5" />
                    </button>
                    <div className="min-w-0">
                      {(() => {
                        const visibleTotalCount =
                          visibleMobileDirectories.length + visibleMobileFiles.length;
                        const allTotalCount =
                          sortedMobileDirectories.length + sortedMobileFiles.length;
                        let dirTotalBytes = 0;
                        let measuredDirs = 0;
                        for (const d of visibleMobileDirectories) {
                          const dKey = d.safTreeUri
                            ? `saf::${d.safTreeUri}::${d.documentId || ''}`
                            : normalizeMobileSizeKey(d.path || d.documentId || '');
                          const cached = mobileFolderSizeCache[dKey];
                          if (cached !== undefined) {
                            dirTotalBytes += cached;
                            measuredDirs += 1;
                          }
                        }
                        for (const f of visibleMobileFiles) {
                          if (Number.isFinite(f.size) && f.size > 0) {
                            dirTotalBytes += f.size;
                          }
                        }
                        const freeBytes =
                          activeMobileRoot.freeBytes || storageStats?.freeBytes || 0;
                        return (
                          <>
                            <div className="flex items-center gap-2 min-w-0">
                              <h2 className="font-display text-base sm:text-lg font-bold text-slate-900 truncate">
                                {mobileFolderState.rootLabel}
                              </h2>
                              <span className="text-xs font-medium text-slate-500 tabular-nums shrink-0">
                                · {mobileFolderState.safTreeUri ? 'SAF' : 'Mobile'} ·{' '}
                                {visibleTotalCount}
                                {mobileSearchQuery.trim() && ` / ${allTotalCount}`} élément
                                {visibleTotalCount > 1 ? 's' : ''}
                              </span>
                            </div>
                            <div className="flex items-center gap-1 text-xs font-mono text-slate-500 overflow-x-auto no-scrollbar mt-0.5">
                              {mobileBreadcrumbs.map((crumb, cIdx) => (
                                <React.Fragment key={`${crumb.path}-${cIdx}`}>
                                  {cIdx > 0 && <span className="text-slate-300">/</span>}
                                  <button
                                    type="button"
                                    onClick={() => {
                                      if (mobileFolderState.safTreeUri || !crumb.path) return;
                                      void openMobileFolderPath({
                                        dirPath: crumb.path,
                                        rootLabel: activeMobileRoot.label || mobileFolderState.rootLabel,
                                      });
                                    }}
                                    className={`whitespace-nowrap rounded px-1 transition-colors ${
                                      cIdx === mobileBreadcrumbs.length - 1
                                        ? 'text-slate-800 font-semibold'
                                        : 'hover:text-sky-600'
                                    }`}
                                  >
                                    {crumb.label}
                                  </button>
                                </React.Fragment>
                              ))}
                              {visibleTotalCount > 0 && (
                                <span
                                  title={`${formatSizeMbAndGb(dirTotalBytes)} · ${dirTotalBytes.toLocaleString('fr-FR')} octets`}
                                  className="text-sky-700 font-semibold shrink-0 pl-1.5 font-sans tabular-nums"
                                >
                                  · Total : {formatSizeMbAndGb(dirTotalBytes)}
                                  {visibleMobileDirectories.length > 0 &&
                                  measuredDirs < visibleMobileDirectories.length
                                    ? ` (${measuredDirs}/${visibleMobileDirectories.length})`
                                    : ''}
                                </span>
                              )}
                              {freeBytes > 0 && (
                                <span className="text-slate-400 shrink-0 pl-1.5 font-sans tabular-nums">
                                  · Restant : {formatBytes(freeBytes)}
                                </span>
                              )}
                            </div>
                          </>
                        );
                      })()}
                    </div>
                  </div>

                  <div className="flex items-center p-1 bg-slate-200/70 rounded-xl shrink-0">
                    <button
                      type="button"
                      onClick={() => setViewMode('grid')}
                      aria-label="Vue icônes"
                      className={`h-8 px-2.5 rounded-lg text-xs font-medium flex items-center gap-1 transition-all whitespace-nowrap ${
                        viewMode === 'grid'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <Grid2x2 className="w-3.5 h-3.5" />
                      <span className="hidden sm:inline">Icônes</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setViewMode('list')}
                      aria-label="Vue liste"
                      className={`h-8 px-2.5 rounded-lg text-xs font-medium flex items-center gap-1 transition-all whitespace-nowrap ${
                        viewMode === 'list'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <List className="w-3.5 h-3.5" />
                      <span className="hidden sm:inline">Liste</span>
                    </button>
                  </div>
                </div>

                {mobileRoots.roots.length > 1 && (
                  <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                    {mobileRoots.roots.map((r) => (
                      <button
                        key={r.id}
                        type="button"
                        onClick={() => {
                          setMobileNavStack([]);
                          void openMobileFolderPath({
                            dirPath: r.path,
                            rootLabel: r.label,
                            pushHistory: false,
                          });
                        }}
                        className={`h-8 px-3 rounded-lg border text-xs font-semibold whitespace-nowrap shrink-0 ${
                          !mobileFolderState.safTreeUri &&
                          mobileFolderState.listing.currentPath.startsWith(r.path)
                            ? 'bg-sky-600 border-sky-600 text-white'
                            : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        {r.label}
                      </button>
                    ))}
                  </div>
                )}

                <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5">
                  {!mobileFolderState.safTreeUri && (
                    <>
                      <button
                        type="button"
                        onClick={() => mobileFolderInputRef.current?.click()}
                        className="h-9 px-3.5 rounded-xl bg-sky-600 text-white text-xs font-semibold hover:bg-sky-700 flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 shadow-xs"
                      >
                        <Upload className="w-3.5 h-3.5" />
                        Importer ici
                      </button>
                      <button
                        type="button"
                        onClick={handleCreateMobileBlankWord}
                        className="h-9 px-3.5 rounded-xl bg-white border border-blue-200/80 text-blue-700 hover:bg-blue-50 text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
                      >
                        <FilePlus2 className="w-3.5 h-3.5" />
                        Nouveau Doc
                      </button>
                      <button
                        type="button"
                        onClick={handleCreateMobileBlankPdf}
                        className="h-9 px-3.5 rounded-xl bg-white border border-rose-200/80 text-rose-700 hover:bg-rose-50 text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
                      >
                        <FilePlus2 className="w-3.5 h-3.5" />
                        Nouveau PDF
                      </button>
                      <button
                        type="button"
                        onClick={handleCreateMobileSubFolder}
                        className="h-9 px-3.5 rounded-xl bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
                      >
                        <FolderPlus className="w-3.5 h-3.5" />
                        Dossier
                      </button>
                    </>
                  )}
                  {(visibleMobileDirectories.length > 0 || visibleMobileFiles.length > 0) && (
                    <button
                      type="button"
                      onClick={() => {
                        if (mobileSelectionMode) {
                          clearSelection();
                        } else {
                          setMobileSelectionMode(true);
                        }
                      }}
                      className={`h-9 px-3 rounded-xl border text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
                        mobileSelectionMode
                          ? 'bg-sky-600 border-sky-600 text-white'
                          : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <CheckSquare className="w-3.5 h-3.5" />
                      {mobileSelectionMode ? 'Terminer' : 'Sélectionner'}
                    </button>
                  )}
                  {mobileSelectionMode && (
                    <button
                      type="button"
                      onClick={() => {
                        const allKeys = [
                          ...visibleMobileDirectories.map(
                            (d) => `mobile-dir::${d.path || d.documentId}`
                          ),
                          ...visibleMobileFiles.map(
                            (f) => `mobile-fs::${f.path || f.uri}`
                          ),
                        ];
                        if (selectedMobileKeys.size >= allKeys.length) {
                          setSelectedMobileKeys(new Set());
                        } else {
                          setSelectedMobileKeys(new Set(allKeys));
                        }
                      }}
                      className="h-9 px-3 rounded-xl bg-slate-200/80 text-slate-800 hover:bg-slate-200 text-xs font-medium whitespace-nowrap shrink-0"
                    >
                      {selectedMobileKeys.size >=
                      visibleMobileDirectories.length + visibleMobileFiles.length
                        ? 'Tout désél.'
                        : 'Tout sél.'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void handleCalculateMobileFolderSizes()}
                    disabled={
                      calculatingMobileFolderSizes ||
                      mobileFolderState.loading ||
                      visibleMobileDirectories.length === 0
                    }
                    title="Calculer la taille réelle de chaque dossier affiché"
                    className="h-9 px-3 rounded-xl bg-white border border-sky-200 text-sky-700 hover:bg-sky-50 disabled:opacity-50 text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
                  >
                    <Calculator
                      className={`w-3.5 h-3.5 ${
                        calculatingMobileFolderSizes ? 'animate-pulse' : ''
                      }`}
                    />
                    {calculatingMobileFolderSizes ? 'Calcul des tailles…' : 'Calculer tailles'}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void openMobileFolderPath({
                        dirPath: mobileFolderState.listing.currentPath,
                        safTreeUri: mobileFolderState.safTreeUri,
                        documentId: mobileFolderState.documentId,
                        rootLabel: mobileFolderState.rootLabel,
                        pushHistory: false,
                      })
                    }
                    className="h-9 px-3 rounded-xl bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 ${mobileFolderState.loading ? 'animate-spin' : ''}`}
                    />
                    Actualiser
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      toggleSort(
                        sortField === 'modifiedAt'
                          ? 'name'
                          : sortField === 'name'
                          ? 'size'
                          : 'modifiedAt'
                      )
                    }
                    className="h-9 px-3 rounded-xl bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0"
                  >
                    <ArrowUpDown className="w-3.5 h-3.5" />
                    {sortField === 'name' ? 'Nom' : sortField === 'size' ? 'Taille' : 'Date'}
                  </button>
                  {isNativeAndroidDevice() && !mobileFolderState.listing.allFilesAccess && (
                    <button
                      type="button"
                      onClick={() =>
                        void runDeviceSync({
                          requestPermission: true,
                          openAllFilesSettings: true,
                        })
                      }
                      className="h-9 px-3 rounded-xl bg-amber-50 border border-amber-300 text-amber-900 hover:bg-amber-100 text-xs font-semibold whitespace-nowrap shrink-0"
                    >
                      Autoriser tous les fichiers Android
                    </button>
                  )}
                </div>

                <label className="relative block mt-2.5">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 pointer-events-none" />
                  <input
                    type="search"
                    value={mobileSearchQuery}
                    onChange={(e) => setMobileSearchQuery(e.target.value)}
                    placeholder="Rechercher dans ce dossier mobile…"
                    aria-label="Rechercher dans le dossier mobile"
                    className="w-full h-10 pl-9 pr-10 rounded-xl border border-slate-200 bg-white text-sm text-slate-800 placeholder:text-slate-400 shadow-sm focus:outline-none focus:ring-2 focus:ring-sky-500/30 focus:border-sky-400"
                  />
                  {mobileSearchQuery && (
                    <button
                      type="button"
                      onClick={() => setMobileSearchQuery('')}
                      aria-label="Effacer la recherche"
                      className="absolute right-2 top-1/2 -translate-y-1/2 w-7 h-7 rounded-lg flex items-center justify-center text-slate-500 hover:bg-slate-100"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                </label>

                {clipboardState &&
                  (clipboardState.sourceKind === 'mobile' ||
                    clipboardState.sourceKind === 'pivot') &&
                  !mobileFolderState.safTreeUri && (
                    <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-sky-50 border border-sky-200 text-xs text-sky-900">
                      <span className="truncate font-medium">
                        Presse-papiers ({clipboardState.mode === 'cut' ? 'Couper' : 'Copier'}) :{' '}
                        {clipboardState.entries.length} élément(s) prêt(s)
                      </span>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() =>
                            void handlePasteClipboard({
                              kind: 'mobile',
                              dirPath: mobileFolderState.listing.currentPath,
                              folderName: mobileFolderState.rootLabel,
                            })
                          }
                          className="h-7 px-2.5 rounded-lg bg-sky-600 text-white font-semibold hover:bg-sky-700 flex items-center gap-1"
                        >
                          <ClipboardPaste className="w-3.5 h-3.5" />
                          Coller ici
                        </button>
                        <button
                          type="button"
                          onClick={() => setClipboardState(null)}
                          className="h-7 px-2 rounded-lg bg-white border border-sky-200 text-slate-600 hover:bg-slate-50"
                        >
                          Vider
                        </button>
                      </div>
                    </div>
                  )}
              </div>

              {mobileFolderState.loading ? (
                <div className="py-16 text-center text-sm text-slate-500">
                  Lecture des dossiers du mobile...
                </div>
              ) : mobileFolderState.error ? (
                <div className="p-5 rounded-2xl bg-rose-50 border border-rose-200 text-sm text-rose-700 space-y-2">
                  <p className="font-semibold">Dossier protégé par Android</p>
                  <p className="text-xs">{mobileFolderState.error}</p>
                </div>
              ) : sortedMobileDirectories.length === 0 && sortedMobileFiles.length === 0 ? (
                <div className="py-14 px-4 text-center rounded-2xl border border-slate-200 bg-slate-50 space-y-2">
                  <FolderOpen className="w-10 h-10 text-slate-300 mx-auto" />
                  <p className="text-sm font-medium text-slate-700">Ce dossier est vide</p>
                  <p className="text-xs text-slate-500 max-w-md mx-auto">
                    Importez un fichier, créez un nouveau document PDF/Word ou ajoutez un sous-dossier.
                  </p>
                </div>
              ) : visibleMobileDirectories.length === 0 && visibleMobileFiles.length === 0 ? (
                <div className="py-12 px-4 text-center rounded-2xl border border-slate-200 bg-white space-y-2">
                  <Search className="w-8 h-8 text-slate-300 mx-auto" />
                  <p className="text-sm font-medium text-slate-700">Aucun résultat</p>
                  <p className="text-xs text-slate-500">
                    Aucun élément ne correspond à « {mobileSearchQuery} » dans ce dossier.
                  </p>
                </div>
              ) : viewMode === 'list' ? (
                <div className="divide-y divide-slate-100 border border-slate-200/90 rounded-xl bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden">
                  <div className="hidden sm:flex items-center gap-2.5 px-3 py-2 bg-slate-50/90 border-b border-slate-200/80 text-[11px] font-semibold text-slate-500">
                    <span className="w-8 shrink-0" />
                    <span className="flex-1 min-w-0">Nom</span>
                    <span className="w-36 shrink-0">Modifié le</span>
                    <span className="w-36 shrink-0 text-right">Taille</span>
                    <span className="w-56 shrink-0 text-right">Actions</span>
                  </div>
                  {visibleMobileDirectories.map((dir) => {
                    const dirKey = `mobile-dir::${dir.path || dir.documentId}`;
                    const sizeKey = dir.safTreeUri
                      ? `saf::${dir.safTreeUri}::${dir.documentId || ''}`
                      : normalizeMobileSizeKey(dir.path || dir.documentId || '');
                    const cachedSize = mobileFolderSizeCache[sizeKey];
                    const isSelected = selectedMobileKeys.has(dirKey);
                    const dirEntry: FileEntry = {
                      id: dirKey,
                      name: dir.name,
                      parentId: null,
                      kind: 'folder',
                      size: cachedSize ?? 0,
                      mimeType: 'inode/directory',
                      createdAt: Date.now(),
                      modifiedAt: Date.now(),
                      trashed: false,
                      devicePath: dir.path,
                      deviceUri: dir.uri,
                      safTreeUri: dir.safTreeUri || mobileFolderState.safTreeUri,
                      documentId: dir.documentId,
                    };
                    const mobileDropKey = `mobile::${dir.path || dir.documentId || dir.name}`;
                    const isMobileDropTarget = Boolean(
                      dir.path && !dir.safTreeUri && dropTargetKey === mobileDropKey
                    );
                    return (
                      <div
                        key={dir.path || dir.documentId || dir.name}
                        draggable={Boolean(dir.path && !dir.safTreeUri)}
                        onDragStart={(e) => {
                          if (!dir.path || dir.safTreeUri) return;
                          beginInternalDrag(e, {
                            sourceKind: 'mobile',
                            entries: [dirEntry],
                            safTreeUri: dir.safTreeUri || mobileFolderState.safTreeUri,
                          });
                        }}
                        onDragEnd={endInternalDrag}
                        onDragOver={(e) => {
                          if (!dir.path || dir.safTreeUri) return;
                          const activeDrag = dragPayloadRef.current ?? dragPayload;
                          if (
                            activeDrag?.sourceKind === 'mobile' &&
                            !activeDrag.entries.some(
                              (ent) =>
                                ent.kind === 'folder' &&
                                isMobilePathSelfOrDescendant(ent.devicePath, dir.path)
                            )
                          ) {
                            e.preventDefault();
                            e.stopPropagation();
                            e.dataTransfer.dropEffect =
                              e.ctrlKey || e.metaKey || e.altKey ? 'copy' : 'move';
                            setDropTargetKey(mobileDropKey);
                          }
                        }}
                        onDragLeave={(e) => {
                          if (
                            dropTargetKey === mobileDropKey &&
                            !e.currentTarget.contains(e.relatedTarget as Node | null)
                          ) {
                            setDropTargetKey(null);
                          }
                        }}
                        onDrop={(e) => {
                          if (!dir.path || dir.safTreeUri) return;
                          const activeDrag = dragPayloadRef.current ?? dragPayload;
                          if (activeDrag?.sourceKind === 'mobile') {
                            e.preventDefault();
                            e.stopPropagation();
                            void handleMobileDropToTarget(
                              dir.path,
                              dir.name,
                              e.ctrlKey || e.metaKey || e.altKey
                            );
                          }
                        }}
                        onContextMenu={(e) => {
                          if (!selectedMobileKeys.has(dirKey)) {
                            setSelectedMobileKeys(new Set([dirKey]));
                          }
                          openContextMenu(e, {
                            kind: 'mobile-item',
                            itemKey: dirKey,
                            entry: dirEntry,
                            isDirectory: true,
                            safTreeUri: dir.safTreeUri,
                            rawDir: {
                              name: dir.name,
                              path: dir.path,
                              uri: dir.uri,
                              documentId: dir.documentId,
                            },
                          });
                        }}
                        className={`group flex items-center justify-between gap-2.5 px-3 py-2 min-h-[56px] sm:min-h-[52px] transition-colors ${
                          isMobileDropTarget
                            ? 'bg-sky-100/90 ring-2 ring-inset ring-sky-500'
                            : isSelected
                            ? 'bg-sky-50/70'
                            : 'hover:bg-slate-50/80'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleMobileSelect(dirKey);
                          }}
                          aria-label={isSelected ? 'Désélectionner' : 'Sélectionner'}
                          className={`min-w-[36px] min-h-[36px] sm:min-w-[32px] sm:min-h-[32px] flex items-center justify-center rounded-lg shrink-0 transition-opacity ${
                            isSelected
                              ? 'text-sky-600 opacity-100'
                              : mobileSelectionMode || selectedMobileKeys.size > 0
                              ? 'text-slate-400 hover:text-sky-600 opacity-100'
                              : 'text-slate-300 group-hover:text-slate-500 hover:!text-sky-600'
                          }`}
                        >
                          {isSelected ? (
                            <CheckSquare className="w-4 h-4" />
                          ) : (
                            <Square className="w-4 h-4" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            if (e.ctrlKey || e.metaKey || e.shiftKey || mobileSelectionMode) {
                              e.preventDefault();
                              toggleMobileSelect(dirKey);
                              return;
                            }
                            void openMobileFolderPath({
                              dirPath: dir.safTreeUri ? undefined : dir.path,
                              safTreeUri: dir.safTreeUri,
                              documentId: dir.documentId,
                              rootLabel: mobileFolderState.rootLabel,
                            });
                          }}
                          className="flex items-center gap-2.5 flex-1 min-w-0 text-left"
                        >
                          <FileThumbnail entry={dirEntry} variant="compact" />
                          <div className="min-w-0 flex-1">
                            <p className="text-sm font-medium text-slate-900 truncate">
                              {dir.name}
                            </p>
                            <p className="sm:hidden text-xs text-slate-500 tabular-nums mt-0.5 truncate">
                              {cachedSize !== undefined
                                ? formatSizeCompactMbGb(cachedSize)
                                : calculatingMobileFolderSizes
                                ? 'Calcul…'
                                : `${dir.childDirCount} doss. · ${dir.fileCount} fich.`}
                            </p>
                          </div>
                        </button>
                        <span className="hidden sm:block w-36 shrink-0 text-xs text-slate-400 tabular-nums truncate">
                          {dir.childDirCount} doss. · {dir.fileCount} fich.
                        </span>
                        <span className="hidden sm:block w-36 shrink-0 text-right text-xs text-slate-500 tabular-nums">
                          {cachedSize !== undefined ? (
                            <span
                              title={`${formatSizeMbAndGb(cachedSize)} · ${cachedSize.toLocaleString('fr-FR')} octets`}
                              className="text-sky-800 font-semibold whitespace-nowrap"
                            >
                              {formatSizeMbAndGb(cachedSize)}
                            </span>
                          ) : calculatingMobileFolderSizes ? (
                            <span className="text-sky-600">Calcul…</span>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </span>
                        {!mobileSelectionMode && (
                          <div className="flex items-center gap-0.5 sm:gap-1 shrink-0 sm:w-56 sm:justify-end">
                            <button
                              type="button"
                              onClick={() => handleOpenMoveModal([dirEntry], undefined, 'copy')}
                              aria-label="Copier"
                              title="Copier"
                              className="min-w-[38px] min-h-[38px] flex items-center justify-center rounded-lg text-emerald-600 hover:bg-emerald-50"
                            >
                              <Copy className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleOpenMoveModal([dirEntry], undefined, 'move')}
                              aria-label="Déplacer"
                              title="Déplacer"
                              className="min-w-[38px] min-h-[38px] flex items-center justify-center rounded-lg text-sky-600 hover:bg-sky-50"
                            >
                              <FolderInput className="w-4 h-4" />
                            </button>
                            {!dir.safTreeUri && (
                              <>
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleRenameMobileFolderItem({
                                      name: dir.name,
                                      path: dir.path,
                                      uri: dir.uri,
                                    })
                                  }
                                  aria-label="Renommer"
                                  className="min-w-[38px] min-h-[38px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
                                >
                                  <Pencil className="w-4 h-4" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    void handleDeleteMobileFolderItem({
                                      name: dir.name,
                                      path: dir.path,
                                      uri: dir.uri,
                                    })
                                  }
                                  aria-label="Supprimer"
                                  className="min-w-[38px] min-h-[38px] flex items-center justify-center rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              </>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                  {visibleMobileFiles.map((file) => {
                    const fileKey = `mobile-fs::${file.path || file.uri}`;
                    const isSelected = selectedMobileKeys.has(fileKey);
                    const fileEntry: FileEntry = {
                      id: fileKey,
                      name: file.name,
                      parentId: ROOT_IDS.DOCUMENTS,
                      kind: detectKindFromFilename(file.name, file.mimeType),
                      size: file.size,
                      mimeType: file.mimeType,
                      createdAt: file.modifiedAt,
                      modifiedAt: file.modifiedAt,
                      trashed: false,
                      devicePath: file.path,
                      deviceUri: file.uri,
                      parentFolderName: file.parentFolder,
                    };
                    return (
                      <div
                        key={file.id}
                        draggable={Boolean(file.path || file.uri)}
                        onDragStart={(e) => {
                          const dragEntries: FileEntry[] =
                            selectedMobileKeys.has(fileKey) && selectedMobileKeys.size > 1
                              ? visibleMobileFiles
                                  .filter((f) =>
                                    selectedMobileKeys.has(`mobile-fs::${f.path || f.uri}`)
                                  )
                                  .map((f) => ({
                                    id: `mobile-fs::${f.path || f.uri}`,
                                    name: f.name,
                                    parentId: ROOT_IDS.DOCUMENTS,
                                    kind: detectKindFromFilename(f.name, f.mimeType),
                                    size: f.size,
                                    mimeType: f.mimeType,
                                    createdAt: f.modifiedAt,
                                    modifiedAt: f.modifiedAt,
                                    trashed: false,
                                    devicePath: f.path,
                                    deviceUri: f.uri,
                                    parentFolderName: f.parentFolder,
                                  }))
                              : [fileEntry];
                          beginInternalDrag(e, {
                            sourceKind: 'mobile',
                            entries: dragEntries,
                            safTreeUri: mobileFolderState.safTreeUri,
                          });
                        }}
                        onDragEnd={endInternalDrag}
                        onContextMenu={(e) => {
                          if (!selectedMobileKeys.has(fileKey)) {
                            setSelectedMobileKeys(new Set([fileKey]));
                          }
                          openContextMenu(e, {
                            kind: 'mobile-item',
                            itemKey: fileKey,
                            entry: fileEntry,
                            isDirectory: false,
                            rawFile: file,
                          });
                        }}
                        className={`group flex items-center justify-between gap-2.5 px-3 py-2 min-h-[56px] sm:min-h-[52px] transition-colors ${
                          isSelected ? 'bg-sky-50/70' : 'hover:bg-slate-50/80'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleMobileSelect(fileKey);
                          }}
                          aria-label={isSelected ? 'Désélectionner' : 'Sélectionner'}
                          className={`min-w-[36px] min-h-[36px] sm:min-w-[32px] sm:min-h-[32px] flex items-center justify-center rounded-lg shrink-0 transition-opacity ${
                            isSelected
                              ? 'text-sky-600 opacity-100'
                              : mobileSelectionMode || selectedMobileKeys.size > 0
                              ? 'text-slate-400 hover:text-sky-600 opacity-100'
                              : 'text-slate-300 group-hover:text-slate-500 hover:!text-sky-600'
                          }`}
                        >
                          {isSelected ? (
                            <CheckSquare className="w-4 h-4" />
                          ) : (
                            <Square className="w-4 h-4" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            if (e.ctrlKey || e.metaKey || e.shiftKey || mobileSelectionMode) {
                              e.preventDefault();
                              toggleMobileSelect(fileKey);
                              return;
                            }
                            void handleOpenMobileFolderFile(file);
                          }}
                          className="flex items-center gap-2.5 flex-1 min-w-0 text-left"
                        >
                          <FileThumbnail entry={fileEntry} variant="compact" />
                          <div className="min-w-0 flex-1">
                            <p className="text-sm font-medium text-slate-900 truncate">
                              {file.name}
                            </p>
                            <p className="sm:hidden text-xs text-slate-500 tabular-nums mt-0.5 truncate">
                              {formatSizeCompactMbGb(file.size)} ·{' '}
                              {formatDateRelative(file.modifiedAt)}
                            </p>
                          </div>
                        </button>
                        <span className="hidden sm:block w-36 shrink-0 text-xs text-slate-500 tabular-nums truncate">
                          {formatDateRelative(file.modifiedAt)}
                        </span>
                        <span className="hidden sm:block w-36 shrink-0 text-right text-xs text-slate-500 tabular-nums">
                          {formatSizeCompactMbGb(file.size)}
                        </span>
                        {!mobileSelectionMode && (
                          <div className="flex items-center gap-0.5 sm:gap-1 shrink-0 sm:w-56 sm:justify-end">
                            {fileEntry.kind === 'pdf' && (
                              <button
                                type="button"
                                onClick={() => void handleOpenMobileFolderFile(file)}
                                aria-label="Lire ou signer le PDF"
                                className="hidden md:flex h-9 px-2.5 rounded-lg bg-sky-50 text-sky-700 hover:bg-sky-100 text-xs font-semibold items-center gap-1.5 whitespace-nowrap"
                              >
                                <PenTool className="w-3.5 h-3.5" />
                                <span>Signer</span>
                              </button>
                            )}
                            {fileEntry.kind === 'word' && (
                              <button
                                type="button"
                                onClick={() => void handleOpenMobileFolderFile(file)}
                                aria-label="Lire ou éditer le document"
                                className="hidden md:flex h-9 px-2.5 rounded-lg bg-blue-50 text-blue-700 hover:bg-blue-100 text-xs font-semibold items-center gap-1.5 whitespace-nowrap"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                                <span>Éditer</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => handleOpenMoveModal([fileEntry], undefined, 'copy')}
                              aria-label="Copier"
                              title="Copier"
                              className="min-w-[38px] min-h-[38px] flex items-center justify-center rounded-lg text-emerald-600 hover:bg-emerald-50"
                            >
                              <Copy className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleOpenMoveModal([fileEntry], undefined, 'move')}
                              aria-label="Déplacer"
                              title="Déplacer"
                              className="min-w-[38px] min-h-[38px] flex items-center justify-center rounded-lg text-sky-600 hover:bg-sky-50"
                            >
                              <FolderInput className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={async () => {
                                const b = await readMobileFileBytes({
                                  path: file.path,
                                  uri: file.uri,
                                });
                                await downloadOrShareFile(fileEntry, b);
                              }}
                              aria-label="Partager ou télécharger"
                              title="Partager ou télécharger"
                              className="min-w-[38px] min-h-[38px] hidden sm:flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
                            >
                              <Download className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                handleRenameMobileFolderItem({
                                  name: file.name,
                                  path: file.path,
                                  uri: file.uri,
                                })
                              }
                              aria-label="Renommer"
                              className="min-w-[38px] min-h-[38px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
                            >
                              <Pencil className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                void handleDeleteMobileFolderItem({
                                  name: file.name,
                                  path: file.path,
                                  uri: file.uri,
                                })
                              }
                              aria-label="Supprimer"
                              className="min-w-[38px] min-h-[38px] flex items-center justify-center rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5 gap-2.5">
                  {visibleMobileDirectories.map((dir) => {
                    const dirKey = `mobile-dir::${dir.path || dir.documentId}`;
                    const sizeKey = dir.safTreeUri
                      ? `saf::${dir.safTreeUri}::${dir.documentId || ''}`
                      : normalizeMobileSizeKey(dir.path || dir.documentId || '');
                    const cachedSize = mobileFolderSizeCache[sizeKey];
                    const isSelected = selectedMobileKeys.has(dirKey);
                    const dirEntry: FileEntry = {
                      id: dirKey,
                      name: dir.name,
                      parentId: null,
                      kind: 'folder',
                      size: cachedSize ?? 0,
                      mimeType: 'inode/directory',
                      createdAt: Date.now(),
                      modifiedAt: Date.now(),
                      trashed: false,
                      devicePath: dir.path,
                      deviceUri: dir.uri,
                      safTreeUri: dir.safTreeUri || mobileFolderState.safTreeUri,
                      documentId: dir.documentId,
                    };
                    const mobileDropKey = `mobile::${dir.path || dir.documentId || dir.name}`;
                    const isMobileDropTarget = Boolean(
                      dir.path && !dir.safTreeUri && dropTargetKey === mobileDropKey
                    );
                    return (
                      <div
                        key={dir.path || dir.documentId || dir.name}
                        draggable={Boolean(dir.path && !dir.safTreeUri)}
                        onDragStart={(e) => {
                          if (!dir.path || dir.safTreeUri) return;
                          beginInternalDrag(e, {
                            sourceKind: 'mobile',
                            entries: [dirEntry],
                            safTreeUri: dir.safTreeUri || mobileFolderState.safTreeUri,
                          });
                        }}
                        onDragEnd={endInternalDrag}
                        onDragOver={(e) => {
                          if (!dir.path || dir.safTreeUri) return;
                          const activeDrag = dragPayloadRef.current ?? dragPayload;
                          if (
                            activeDrag?.sourceKind === 'mobile' &&
                            !activeDrag.entries.some(
                              (ent) =>
                                ent.kind === 'folder' &&
                                isMobilePathSelfOrDescendant(ent.devicePath, dir.path)
                            )
                          ) {
                            e.preventDefault();
                            e.stopPropagation();
                            e.dataTransfer.dropEffect =
                              e.ctrlKey || e.metaKey || e.altKey ? 'copy' : 'move';
                            setDropTargetKey(mobileDropKey);
                          }
                        }}
                        onDragLeave={(e) => {
                          if (
                            dropTargetKey === mobileDropKey &&
                            !e.currentTarget.contains(e.relatedTarget as Node | null)
                          ) {
                            setDropTargetKey(null);
                          }
                        }}
                        onDrop={(e) => {
                          if (!dir.path || dir.safTreeUri) return;
                          const activeDrag = dragPayloadRef.current ?? dragPayload;
                          if (activeDrag?.sourceKind === 'mobile') {
                            e.preventDefault();
                            e.stopPropagation();
                            void handleMobileDropToTarget(
                              dir.path,
                              dir.name,
                              e.ctrlKey || e.metaKey || e.altKey
                            );
                          }
                        }}
                        onContextMenu={(e) => {
                          if (!selectedMobileKeys.has(dirKey)) {
                            setSelectedMobileKeys(new Set([dirKey]));
                          }
                          openContextMenu(e, {
                            kind: 'mobile-item',
                            itemKey: dirKey,
                            entry: dirEntry,
                            isDirectory: true,
                            safTreeUri: dir.safTreeUri,
                            rawDir: {
                              name: dir.name,
                              path: dir.path,
                              uri: dir.uri,
                              documentId: dir.documentId,
                            },
                          });
                        }}
                        className={`group relative rounded-xl border transition-all flex flex-col overflow-hidden ${
                          isMobileDropTarget
                            ? 'border-sky-600 ring-2 ring-sky-500 bg-sky-50'
                            : isSelected
                            ? 'border-sky-500 ring-2 ring-sky-500/30 bg-sky-50/30'
                            : 'border-slate-200/80 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)] hover:border-sky-300 hover:shadow-sm'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleMobileSelect(dirKey);
                          }}
                          aria-label={isSelected ? 'Désélectionner' : 'Sélectionner'}
                          className={`absolute top-2 left-2 z-10 w-6 h-6 rounded-md bg-white/95 shadow-sm border flex items-center justify-center transition-opacity ${
                            isSelected
                              ? 'border-sky-500 opacity-100'
                              : mobileSelectionMode || selectedMobileKeys.size > 0
                              ? 'border-slate-200 opacity-100'
                              : 'border-slate-200 opacity-0 group-hover:opacity-100 focus:opacity-100'
                          }`}
                        >
                          {isSelected ? (
                            <CheckSquare className="w-3.5 h-3.5 text-sky-600" />
                          ) : (
                            <Square className="w-3.5 h-3.5 text-slate-400" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            if (e.ctrlKey || e.metaKey || e.shiftKey || mobileSelectionMode) {
                              e.preventDefault();
                              toggleMobileSelect(dirKey);
                              return;
                            }
                            void openMobileFolderPath({
                              dirPath: dir.safTreeUri ? undefined : dir.path,
                              safTreeUri: dir.safTreeUri,
                              documentId: dir.documentId,
                              rootLabel: mobileFolderState.rootLabel,
                            });
                          }}
                          className="p-2 pb-1.5 text-left flex flex-col gap-1.5 flex-1"
                        >
                          <FileThumbnail entry={dirEntry} variant="tile" />
                          <div className="min-w-0 px-0.5">
                            <p className="text-xs font-medium text-slate-900 truncate">
                              {dir.name}
                            </p>
                            <p className="text-[10px] text-slate-500 tabular-nums mt-0.5 truncate">
                              {cachedSize !== undefined
                                ? `${formatSizeCompactMbGb(cachedSize)}`
                                : calculatingMobileFolderSizes
                                ? 'Calcul…'
                                : `${dir.childDirCount + dir.fileCount} élément${
                                    dir.childDirCount + dir.fileCount > 1 ? 's' : ''
                                  }`}
                            </p>
                          </div>
                        </button>
                        {!mobileSelectionMode && (
                          <div className="flex items-center justify-end gap-0.5 px-1.5 pb-1.5 pt-0.5 border-t border-slate-50">
                            <button
                              type="button"
                              onClick={() => handleOpenMoveModal([dirEntry], undefined, 'copy')}
                              aria-label="Copier"
                              title="Copier"
                              className="min-w-[28px] min-h-[28px] flex items-center justify-center rounded-md text-emerald-600 hover:bg-emerald-50"
                            >
                              <Copy className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleOpenMoveModal([dirEntry], undefined, 'move')}
                              aria-label="Déplacer"
                              title="Déplacer"
                              className="min-w-[28px] min-h-[28px] flex items-center justify-center rounded-md text-sky-600 hover:bg-sky-50"
                            >
                              <FolderInput className="w-3 h-3" />
                            </button>
                            {!dir.safTreeUri && (
                              <>
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleRenameMobileFolderItem({
                                      name: dir.name,
                                      path: dir.path,
                                      uri: dir.uri,
                                    })
                                  }
                                  aria-label="Renommer"
                                  className="min-w-[28px] min-h-[28px] flex items-center justify-center rounded-md text-slate-500 hover:bg-slate-100"
                                >
                                  <Pencil className="w-3 h-3" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    void handleDeleteMobileFolderItem({
                                      name: dir.name,
                                      path: dir.path,
                                      uri: dir.uri,
                                    })
                                  }
                                  aria-label="Supprimer"
                                  className="min-w-[28px] min-h-[28px] flex items-center justify-center rounded-md text-slate-400 hover:text-rose-600 hover:bg-rose-50"
                                >
                                  <Trash2 className="w-3 h-3" />
                                </button>
                              </>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                  {visibleMobileFiles.map((file) => {
                    const fileKey = `mobile-fs::${file.path || file.uri}`;
                    const isSelected = selectedMobileKeys.has(fileKey);
                    const fileEntry: FileEntry = {
                      id: fileKey,
                      name: file.name,
                      parentId: ROOT_IDS.DOCUMENTS,
                      kind: detectKindFromFilename(file.name, file.mimeType),
                      size: file.size,
                      mimeType: file.mimeType,
                      createdAt: file.modifiedAt,
                      modifiedAt: file.modifiedAt,
                      trashed: false,
                      devicePath: file.path,
                      deviceUri: file.uri,
                      parentFolderName: file.parentFolder,
                    };
                    return (
                      <div
                        key={file.id}
                        draggable={Boolean(file.path || file.uri)}
                        onDragStart={(e) => {
                          const dragEntries: FileEntry[] =
                            selectedMobileKeys.has(fileKey) && selectedMobileKeys.size > 1
                              ? visibleMobileFiles
                                  .filter((f) =>
                                    selectedMobileKeys.has(`mobile-fs::${f.path || f.uri}`)
                                  )
                                  .map((f) => ({
                                    id: `mobile-fs::${f.path || f.uri}`,
                                    name: f.name,
                                    parentId: ROOT_IDS.DOCUMENTS,
                                    kind: detectKindFromFilename(f.name, f.mimeType),
                                    size: f.size,
                                    mimeType: f.mimeType,
                                    createdAt: f.modifiedAt,
                                    modifiedAt: f.modifiedAt,
                                    trashed: false,
                                    devicePath: f.path,
                                    deviceUri: f.uri,
                                    parentFolderName: f.parentFolder,
                                  }))
                              : [fileEntry];
                          beginInternalDrag(e, {
                            sourceKind: 'mobile',
                            entries: dragEntries,
                            safTreeUri: mobileFolderState.safTreeUri,
                          });
                        }}
                        onDragEnd={endInternalDrag}
                        onContextMenu={(e) => {
                          if (!selectedMobileKeys.has(fileKey)) {
                            setSelectedMobileKeys(new Set([fileKey]));
                          }
                          openContextMenu(e, {
                            kind: 'mobile-item',
                            itemKey: fileKey,
                            entry: fileEntry,
                            isDirectory: false,
                            rawFile: file,
                          });
                        }}
                        className={`group relative rounded-xl border transition-all flex flex-col overflow-hidden ${
                          isSelected
                            ? 'border-sky-500 ring-2 ring-sky-500/30 bg-sky-50/30'
                            : 'border-slate-200/80 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)] hover:border-sky-300 hover:shadow-sm'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleMobileSelect(fileKey);
                          }}
                          aria-label={isSelected ? 'Désélectionner' : 'Sélectionner'}
                          className={`absolute top-2 left-2 z-10 w-6 h-6 rounded-md bg-white/95 shadow-sm border flex items-center justify-center transition-opacity ${
                            isSelected
                              ? 'border-sky-500 opacity-100'
                              : mobileSelectionMode || selectedMobileKeys.size > 0
                              ? 'border-slate-200 opacity-100'
                              : 'border-slate-200 opacity-0 group-hover:opacity-100 focus:opacity-100'
                          }`}
                        >
                          {isSelected ? (
                            <CheckSquare className="w-3.5 h-3.5 text-sky-600" />
                          ) : (
                            <Square className="w-3.5 h-3.5 text-slate-400" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            if (e.ctrlKey || e.metaKey || e.shiftKey || mobileSelectionMode) {
                              e.preventDefault();
                              toggleMobileSelect(fileKey);
                              return;
                            }
                            void handleOpenMobileFolderFile(file);
                          }}
                          className="p-2 pb-1.5 text-left flex flex-col gap-1.5 flex-1"
                        >
                          <FileThumbnail entry={fileEntry} variant="tile" />
                          <div className="min-w-0 px-0.5">
                            <p className="text-xs font-medium text-slate-900 truncate">
                              {file.name}
                            </p>
                            <p className="text-[10px] text-slate-500 tabular-nums mt-0.5 truncate">
                              {formatSizeCompactMbGb(file.size)}
                            </p>
                          </div>
                        </button>
                        {!mobileSelectionMode && (
                          <div className="flex items-center justify-end gap-0.5 px-1.5 pb-1.5 pt-0.5 border-t border-slate-50">
                            <button
                              type="button"
                              onClick={() => handleOpenMoveModal([fileEntry], undefined, 'copy')}
                              aria-label="Copier"
                              title="Copier"
                              className="min-w-[28px] min-h-[28px] flex items-center justify-center rounded-md text-emerald-600 hover:bg-emerald-50"
                            >
                              <Copy className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleOpenMoveModal([fileEntry], undefined, 'move')}
                              aria-label="Déplacer"
                              title="Déplacer"
                              className="min-w-[28px] min-h-[28px] flex items-center justify-center rounded-md text-sky-600 hover:bg-sky-50"
                            >
                              <FolderInput className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                void handleDeleteMobileFolderItem({
                                  name: file.name,
                                  path: file.path,
                                  uri: file.uri,
                                })
                              }
                              aria-label="Supprimer"
                              className="min-w-[28px] min-h-[28px] flex items-center justify-center rounded-md text-slate-400 hover:text-rose-600 hover:bg-rose-50"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </div>
        ) : isExploring ? (
          <div className="flex flex-col lg:flex-row gap-4 items-start">
          <aside
            className={`w-full ${
              isLibraryExplorerDefault && !searchQuery.trim() ? '' : 'lg:w-56'
            } shrink-0 rounded-2xl border border-slate-200 bg-white p-3 grid grid-cols-2 lg:grid-cols-1 gap-1`}
          >
            <p className="col-span-2 lg:col-span-1 px-2 py-1 text-[11px] font-bold uppercase tracking-wide text-slate-500">
              Accès rapide
            </p>
            {[
              { id: ROOT_IDS.MUSIC, label: 'Musique' },
              { id: ROOT_IDS.DOWNLOADS, label: 'Téléchargements' },
              { id: ROOT_IDS.DOCUMENTS, label: 'Documents' },
              { id: ROOT_IDS.DCIM, label: 'Images' },
              { id: ROOT_IDS.VIDEOS, label: 'Vidéos' },
            ].map((folder) => {
              const isActive =
                !searchQuery.trim() &&
                (folder.id === ROOT_IDS.DCIM
                  ? (browseView.kind === 'category' && browseView.category === 'images') ||
                    (browseView.kind === 'folder' && browseView.folderId === ROOT_IDS.DCIM)
                  : browseView.kind === 'folder' && browseView.folderId === folder.id);
              return (
                <button
                  key={folder.id}
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    if (folder.id === ROOT_IDS.DCIM) {
                      setPhotoFolderFilter('ALL');
                      setBrowseView({
                        kind: 'category',
                        category: 'images',
                        title: 'Images',
                      });
                      return;
                    }
                    setBrowseView({
                      kind: 'folder',
                      folderId: folder.id,
                      title: folder.label,
                    });
                  }}
                  className={`min-w-0 min-h-[40px] lg:min-h-0 flex items-center gap-2 rounded-lg px-2 py-2 text-left text-xs hover:bg-sky-50 hover:text-sky-800 ${
                    isActive ? 'bg-sky-50 font-semibold text-sky-800' : 'text-slate-700'
                  }`}
                >
                  <FolderOpen className="w-4 h-4 shrink-0 text-sky-600" />
                  <span className="truncate">{folder.label}</span>
                </button>
              );
            })}

            <p className="col-span-2 lg:col-span-1 px-2 pt-3 pb-1 text-[11px] font-bold uppercase tracking-wide text-slate-500">
              Outils &amp; catégories
            </p>
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                setBrowseView({
                  kind: 'category',
                  category: 'documents',
                  title: 'Documents (PDF & Word)',
                });
              }}
              className={`min-w-0 min-h-[40px] lg:min-h-0 flex items-center gap-2 rounded-lg px-2 py-2 text-left text-xs hover:bg-sky-50 hover:text-sky-800 ${
                browseView.kind === 'category' && browseView.category === 'documents'
                  ? 'bg-sky-50 font-semibold text-sky-800'
                  : 'text-slate-700'
              }`}
            >
              <FileText className="w-4 h-4 shrink-0 text-indigo-600" />
              <span className="truncate">PDF &amp; Word</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                setBrowseView({
                  kind: 'category',
                  category: 'google_docs',
                  title: 'Google Docs & Drive',
                });
              }}
              className="min-w-0 min-h-[40px] lg:min-h-0 flex items-center gap-2 rounded-lg px-2 py-2 text-left text-xs text-slate-700 hover:bg-sky-50 hover:text-sky-800"
            >
              <Cloud className="w-4 h-4 shrink-0 text-blue-600" />
              <span className="truncate">Google Docs</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                setBrowseView({
                  kind: 'category',
                  category: 'apps',
                  title: 'Applications',
                });
                if (isElectronDesktop() && installedApps.length === 0) {
                  void listInstalledDesktopApps(true)
                    .then((apps) => setInstalledApps(apps))
                    .catch(() => {});
                }
              }}
              className={`min-w-0 min-h-[40px] lg:min-h-0 flex items-center gap-2 rounded-lg px-2 py-2 text-left text-xs hover:bg-sky-50 hover:text-sky-800 ${
                browseView.kind === 'category' && browseView.category === 'apps'
                  ? 'bg-sky-50 font-semibold text-sky-800'
                  : 'text-slate-700'
              }`}
            >
              <Package className="w-4 h-4 shrink-0 text-lime-600" />
              <span className="truncate">Applications</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                setBrowseView({
                  kind: 'category',
                  category: 'trash',
                  title: 'Corbeille',
                });
              }}
              className={`min-w-0 min-h-[40px] lg:min-h-0 flex items-center gap-2 rounded-lg px-2 py-2 text-left text-xs hover:bg-sky-50 hover:text-sky-800 ${
                browseView.kind === 'category' && browseView.category === 'trash'
                  ? 'bg-sky-50 font-semibold text-sky-800'
                  : 'text-slate-700'
              }`}
            >
              <Trash2 className="w-4 h-4 shrink-0 text-slate-500" />
              <span className="truncate">Corbeille</span>
            </button>

            {isNativeAndroidDevice() && (
              <>
                <p className="col-span-2 lg:col-span-1 px-2 pt-3 pb-1 text-[11px] font-bold uppercase tracking-wide text-slate-500">
                  Stockage mobile
                </p>
                {(mobileRoots.roots.length > 0
                  ? mobileRoots.roots
                  : [
                      {
                        id: 'primary',
                        label: 'Stockage interne',
                        path: '/storage/emulated/0',
                        kind: 'internal' as const,
                        totalBytes: 0,
                        freeBytes: 0,
                      },
                    ]
                ).map((root) => (
                  <button
                    key={root.id}
                    type="button"
                    onClick={() => {
                      setMobileNavStack([]);
                      void openMobileFolderPath({
                        dirPath: root.path,
                        rootLabel: root.label,
                        pushHistory: false,
                      });
                    }}
                    className="col-span-2 lg:col-span-1 min-w-0 min-h-[40px] lg:min-h-0 flex items-center gap-2 rounded-lg px-2 py-2 text-left text-xs text-slate-700 hover:bg-sky-50 hover:text-sky-800"
                  >
                    <Smartphone className="w-4 h-4 shrink-0 text-amber-600" />
                    <span className="truncate">{root.label}</span>
                  </button>
                ))}
                {mobileRoots.safTrees.map((tree) => (
                  <button
                    key={tree.uri}
                    type="button"
                    onClick={() => {
                      setMobileNavStack([]);
                      void openMobileFolderPath({
                        safTreeUri: tree.uri,
                        documentId: tree.documentId,
                        rootLabel: tree.label,
                        pushHistory: false,
                      });
                    }}
                    className="col-span-2 lg:col-span-1 min-w-0 min-h-[40px] lg:min-h-0 flex items-center gap-2 rounded-lg px-2 py-2 text-left text-xs text-slate-700 hover:bg-sky-50 hover:text-sky-800"
                  >
                    <FolderOpen className="w-4 h-4 shrink-0 text-emerald-600" />
                    <span className="truncate">{tree.label}</span>
                  </button>
                ))}
              </>
            )}

            <p className="col-span-2 lg:col-span-1 px-2 pt-3 pb-1 text-[11px] font-bold uppercase tracking-wide text-slate-500">
              Réseau
            </p>
            {libraryNetworkEntries.length > 0 ? (
              libraryNetworkEntries.map((connection) => (
                <button
                  key={connection.id}
                  type="button"
                  onClick={() => setActiveLanBrowser(connection)}
                  className="col-span-2 lg:col-span-1 min-w-0 min-h-[40px] lg:min-h-0 flex items-center gap-2 rounded-lg px-2 py-2 text-left text-xs text-slate-700 hover:bg-sky-50 hover:text-sky-800"
                >
                  <Server className="w-4 h-4 shrink-0 text-indigo-600" />
                  <span className="truncate">{connection.name}</span>
                </button>
              ))
            ) : (
              <button
                type="button"
                onClick={() => {
                  setNetworkInitialProtocol('SMB');
                  setNetworkInitialHost('');
                  setNetworkInitialName('');
                  setNetworkModalOpen(true);
                }}
                className="col-span-2 lg:col-span-1 min-w-0 min-h-[40px] lg:min-h-0 flex items-center gap-2 rounded-lg px-2 py-2 text-left text-xs text-slate-600 hover:bg-sky-50 hover:text-sky-800"
              >
                <Server className="w-4 h-4 shrink-0 text-indigo-600" />
                <span className="truncate">
                  {lanScanning ? 'Recherche sur le réseau...' : 'Connecter un PC (SMB)'}
                </span>
              </button>
            )}
          </aside>

          {!(isLibraryExplorerDefault && !searchQuery.trim()) && (
          <section
            onDragOver={(e) => {
              const activeDrag = dragPayloadRef.current ?? dragPayload;
              if (!isExternalFileDrag(e, Boolean(activeDrag))) return;
              if (
                browseView.kind === 'category' &&
                (browseView.category === 'trash' ||
                  browseView.category === 'apps' ||
                  browseView.category === 'google_docs')
              ) {
                return;
              }
              const fallbackTargetId =
                browseView.kind === 'folder' ? browseView.folderId : ROOT_IDS.PRIMARY;
              if (!fallbackTargetId) return;
              e.preventDefault();
              e.dataTransfer.dropEffect = 'copy';
              if (dropTargetKey !== 'pivot-current-bg') {
                setDropTargetKey('pivot-current-bg');
              }
            }}
            onDragLeave={(e) => {
              if (
                dropTargetKey === 'pivot-current-bg' &&
                !e.currentTarget.contains(e.relatedTarget as Node | null)
              ) {
                setDropTargetKey(null);
              }
            }}
            onDrop={(e) => {
              const activeDrag = dragPayloadRef.current ?? dragPayload;
              if (!isExternalFileDrag(e, Boolean(activeDrag))) return;
              if (
                browseView.kind === 'category' &&
                (browseView.category === 'trash' ||
                  browseView.category === 'apps' ||
                  browseView.category === 'google_docs')
              ) {
                return;
              }
              const targetFolderId =
                browseView.kind === 'folder' ? browseView.folderId : ROOT_IDS.PRIMARY;
              const label =
                browseView.kind === 'folder' ? browseView.title : 'Stockage principal';
              void handleExternalDropToPivotFolder(e, targetFolderId, label);
            }}
            className={`min-w-0 flex-1 w-full space-y-4 min-h-[55vh] rounded-2xl transition-all ${
              dropTargetKey === 'pivot-current-bg'
                ? 'ring-2 ring-sky-500 ring-offset-4 bg-sky-50/40'
                : ''
            }`}
          >
            {/* Folder / Category Navigation & Action Bar */}
            <div className="space-y-3 pb-3 border-b border-slate-200/80">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <button
                    type="button"
                    onClick={() => {
                      if (searchQuery.trim()) {
                        setSearchQuery('');
                        return;
                      }
                      if (browseView.kind === 'folder' && breadcrumbs.length > 1) {
                        const parent = breadcrumbs[breadcrumbs.length - 2];
                        setBrowseView({
                          kind: 'folder',
                          folderId: parent.id,
                          title: parent.name,
                        });
                      } else {
                        setBrowseView({ kind: 'home' });
                      }
                    }}
                    onDragOver={(e) => {
                      if (browseView.kind !== 'folder' || breadcrumbs.length <= 1) return;
                      const parent = breadcrumbs[breadcrumbs.length - 2];
                      const activeDrag = dragPayloadRef.current ?? dragPayload;
                      if (isExternalFileDrag(e, Boolean(activeDrag))) {
                        e.preventDefault();
                        e.stopPropagation();
                        e.dataTransfer.dropEffect = 'copy';
                        setDropTargetKey('pivot-parent');
                        return;
                      }
                      if (
                        activeDrag?.sourceKind === 'pivot' &&
                        !activeDrag.ids.some((id) =>
                          isPivotFolderSelfOrDescendant(id, parent.id)
                        )
                      ) {
                        e.preventDefault();
                        e.stopPropagation();
                        e.dataTransfer.dropEffect =
                          e.ctrlKey || e.metaKey || e.altKey ? 'copy' : 'move';
                        setDropTargetKey('pivot-parent');
                      }
                    }}
                    onDragLeave={(e) => {
                      if (
                        dropTargetKey === 'pivot-parent' &&
                        !e.currentTarget.contains(e.relatedTarget as Node | null)
                      ) {
                        setDropTargetKey(null);
                      }
                    }}
                    onDrop={(e) => {
                      if (browseView.kind !== 'folder' || breadcrumbs.length <= 1) return;
                      const parent = breadcrumbs[breadcrumbs.length - 2];
                      const activeDrag = dragPayloadRef.current ?? dragPayload;
                      if (isExternalFileDrag(e, Boolean(activeDrag))) {
                        void handleExternalDropToPivotFolder(e, parent.id, parent.name);
                        return;
                      }
                      if (
                        activeDrag?.sourceKind === 'pivot' &&
                        !activeDrag.ids.some((id) =>
                          isPivotFolderSelfOrDescendant(id, parent.id)
                        )
                      ) {
                        e.preventDefault();
                        e.stopPropagation();
                        void handlePivotDropToTarget(
                          parent.id,
                          e.ctrlKey || e.metaKey || e.altKey
                        );
                      }
                    }}
                    aria-label="Retour"
                    className={`min-w-[44px] min-h-[44px] -ml-1.5 flex items-center justify-center rounded-xl border transition-colors shrink-0 ${
                      dropTargetKey === 'pivot-parent'
                        ? 'bg-sky-100 border-sky-500 text-sky-800 ring-2 ring-sky-400'
                        : 'bg-white border-slate-200/80 text-slate-700 hover:bg-slate-50 shadow-[0_1px_2px_rgba(15,23,42,0.03)]'
                    }`}
                  >
                    <ArrowLeft className="w-5 h-5" />
                  </button>

                  <div className="min-w-0">
                    <div className="flex items-baseline gap-2 min-w-0">
                      <h2 className="font-display text-base sm:text-lg font-bold text-slate-900 truncate">
                        {searchQuery.trim()
                          ? `Résultats pour « ${searchQuery} »`
                          : browseView.kind !== 'home'
                          ? browseView.title
                          : 'Stockage principal'}
                      </h2>
                      <span className="text-xs font-medium text-slate-500 tabular-nums shrink-0">
                        · {displayedItems.length} élément{displayedItems.length > 1 ? 's' : ''}
                      </span>
                    </div>
                    {!searchQuery.trim() && breadcrumbs.length > 0 && (
                      <div className="flex items-center gap-1.5 text-xs font-mono text-slate-500 overflow-x-auto no-scrollbar mt-0.5">
                        <button
                          type="button"
                          onClick={() => {
                            setActiveTab('local');
                            setBrowseView({ kind: 'home' });
                          }}
                          className="hover:text-sky-600 whitespace-nowrap"
                        >
                          Accueil
                        </button>
                        {breadcrumbs.map((crumb) => {
                          const crumbKey = `pivot-crumb::${crumb.id}`;
                          const isCrumbDrop = dropTargetKey === crumbKey;
                          const currentViewFolderId =
                            browseView.kind === 'folder' ? browseView.folderId : null;
                          return (
                            <React.Fragment key={crumb.id}>
                              <span className="text-slate-300">/</span>
                              <button
                                type="button"
                                onClick={() =>
                                  setBrowseView({
                                    kind: 'folder',
                                    folderId: crumb.id,
                                    title: crumb.name,
                                  })
                                }
                                onDragOver={(e) => {
                                  const activeDrag = dragPayloadRef.current ?? dragPayload;
                                  if (isExternalFileDrag(e, Boolean(activeDrag))) {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    e.dataTransfer.dropEffect = 'copy';
                                    setDropTargetKey(crumbKey);
                                    return;
                                  }
                                  if (
                                    activeDrag?.sourceKind === 'pivot' &&
                                    crumb.id !== currentViewFolderId &&
                                    !activeDrag.ids.some((id) =>
                                      isPivotFolderSelfOrDescendant(id, crumb.id)
                                    )
                                  ) {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    e.dataTransfer.dropEffect =
                                      e.ctrlKey || e.metaKey || e.altKey ? 'copy' : 'move';
                                    setDropTargetKey(crumbKey);
                                  }
                                }}
                                onDragLeave={(e) => {
                                  if (
                                    dropTargetKey === crumbKey &&
                                    !e.currentTarget.contains(e.relatedTarget as Node | null)
                                  ) {
                                    setDropTargetKey(null);
                                  }
                                }}
                                onDrop={(e) => {
                                  const activeDrag = dragPayloadRef.current ?? dragPayload;
                                  if (isExternalFileDrag(e, Boolean(activeDrag))) {
                                    void handleExternalDropToPivotFolder(e, crumb.id, crumb.name);
                                    return;
                                  }
                                  if (
                                    activeDrag?.sourceKind === 'pivot' &&
                                    crumb.id !== currentViewFolderId &&
                                    !activeDrag.ids.some((id) =>
                                      isPivotFolderSelfOrDescendant(id, crumb.id)
                                    )
                                  ) {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    void handlePivotDropToTarget(
                                      crumb.id,
                                      e.ctrlKey || e.metaKey || e.altKey
                                    );
                                  }
                                }}
                                className={`whitespace-nowrap rounded px-1 ${
                                  isCrumbDrop
                                    ? 'bg-sky-100 text-sky-800 font-semibold ring-1 ring-sky-400'
                                    : crumb.id === currentViewFolderId
                                    ? 'text-slate-800 font-semibold'
                                    : 'hover:text-sky-600'
                                }`}
                              >
                                {crumb.name}
                              </button>
                            </React.Fragment>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>

                {/* Compact View Mode Switcher */}
                <div className="flex items-center p-1 bg-slate-200/70 rounded-xl shrink-0">
                  <button
                    type="button"
                    onClick={() => setViewMode('grid')}
                    aria-label="Vue icônes"
                    className={`h-8 px-2.5 rounded-lg text-xs font-medium flex items-center gap-1 transition-all whitespace-nowrap ${
                      viewMode === 'grid'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <Grid2x2 className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Icônes</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewMode('list')}
                    aria-label="Vue liste"
                    className={`h-8 px-2.5 rounded-lg text-xs font-medium flex items-center gap-1 transition-all whitespace-nowrap ${
                      viewMode === 'list'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <List className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Liste</span>
                  </button>
                </div>
              </div>

              {/* Single-line Horizontal Scrollable Toolbar Actions */}
              <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5">
                {activeTab !== 'local' && (
                  <>
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="h-9 px-3.5 rounded-xl bg-sky-600 text-white text-xs font-semibold hover:bg-sky-700 flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 shadow-xs"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      Importer ici
                    </button>
                    <button
                      type="button"
                      onClick={handleCreateBlankWordDoc}
                      className="h-9 px-3.5 rounded-xl bg-white border border-blue-200/80 text-blue-700 hover:bg-blue-50 text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
                    >
                      <FilePlus2 className="w-3.5 h-3.5" />
                      Nouveau Doc
                    </button>
                    <button
                      type="button"
                      onClick={handleCreateBlankPdf}
                      className="h-9 px-3.5 rounded-xl bg-white border border-rose-200/80 text-rose-700 hover:bg-rose-50 text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
                    >
                      <FilePlus2 className="w-3.5 h-3.5" />
                      Nouveau PDF
                    </button>
                    {(browseView.kind === 'folder' || isLibraryExplorerDefault) && (
                      <button
                        type="button"
                        onClick={handleCreateFolder}
                        className="h-9 px-3 rounded-xl bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
                      >
                        <FolderPlus className="w-3.5 h-3.5" />
                        Dossier
                      </button>
                    )}
                    {!isNativeAndroidDevice() &&
                      !isElectronDesktop() &&
                      ((browseView.kind === 'folder' && browseView.folderId === ROOT_IDS.PRIMARY) ||
                        isLibraryExplorerDefault) && (
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              const res = await linkAndSyncWebDeviceFolder();
                              await refreshData();
                              if (res.linked) {
                                notify(`${res.folderName} connecté (${res.filesSynced} fichiers).`);
                              }
                            } catch (err) {
                              if (err instanceof Error && err.name !== 'AbortError') {
                                notify(err.message);
                              }
                            }
                          }}
                          className="h-9 px-3 rounded-xl bg-white border border-sky-200 text-sky-700 hover:bg-sky-50 text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
                        >
                          <FolderOpen className="w-3.5 h-3.5" />
                          Connecter dossier
                        </button>
                      )}
                  </>
                )}

                {displayedItems.some((i) => !i.isSystem) && (
                  <button
                    type="button"
                    onClick={() => {
                      if (selectionMode) {
                        clearSelection();
                      } else {
                        setSelectionMode(true);
                      }
                    }}
                    className={`h-9 px-3 rounded-xl border text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
                      selectionMode
                        ? 'bg-sky-600 border-sky-600 text-white'
                        : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <CheckSquare className="w-3.5 h-3.5" />
                    {selectionMode ? 'Terminer' : 'Sélectionner'}
                  </button>
                )}

                {selectionMode && (
                  <button
                    type="button"
                    onClick={() => {
                      const selectable = displayedItems.filter((i) => !i.isSystem).map((i) => i.id);
                      if (selectedIds.size >= selectable.length) {
                        setSelectedIds(new Set());
                      } else {
                        setSelectedIds(new Set(selectable));
                      }
                    }}
                    className="h-9 px-3 rounded-xl bg-slate-200/80 text-slate-800 hover:bg-slate-200 text-xs font-medium whitespace-nowrap shrink-0"
                  >
                    {selectedIds.size >= displayedItems.filter((i) => !i.isSystem).length
                      ? 'Tout désél.'
                      : 'Tout sél.'}
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => void refreshData()}
                  className="h-9 px-3 rounded-xl bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Actualiser
                </button>

                <button
                  type="button"
                  onClick={() =>
                    toggleSort(sortField === 'modifiedAt' ? 'name' : 'modifiedAt')
                  }
                  aria-label="Trier"
                  className="h-9 px-3 rounded-xl bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  <ArrowUpDown className="w-3.5 h-3.5" />
                  {sortField === 'name' ? 'Nom' : 'Date'}
                </button>
              </div>

              <label className="relative block mt-2.5">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 pointer-events-none" />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Rechercher dans ce dossier…"
                  aria-label="Rechercher dans ce dossier"
                  className="w-full h-10 pl-9 pr-10 rounded-xl border border-slate-200 bg-white text-sm text-slate-800 placeholder:text-slate-400 shadow-sm focus:outline-none focus:ring-2 focus:ring-sky-500/30 focus:border-sky-400"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    aria-label="Effacer la recherche"
                    className="absolute right-2 top-1/2 -translate-y-1/2 w-7 h-7 rounded-lg flex items-center justify-center text-slate-500 hover:bg-slate-100"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </label>

              {/* Unified Photo Album Filter Bar when browsing Photos */}
              {browseView.kind === 'category' &&
                browseView.category === 'images' &&
                !searchQuery.trim() &&
                photoFolderCounts.length > 0 && (
                  <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pt-1">
                    <button
                      type="button"
                      onClick={() => setPhotoFolderFilter('ALL')}
                      className={`h-8 px-3 rounded-lg border text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                        photoFolderFilter === 'ALL'
                          ? 'bg-purple-600 border-purple-600 text-white'
                          : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      Toutes ({categoryStats.imagesCount})
                    </button>
                    {photoFolderCounts.map((folder) => {
                      const active = photoFolderFilter === folder.name;
                      return (
                        <button
                          key={folder.name}
                          type="button"
                          onClick={() => setPhotoFolderFilter(folder.name)}
                          className={`h-8 px-3 rounded-lg border text-xs font-medium whitespace-nowrap shrink-0 transition-colors tabular-nums ${
                            active
                              ? 'bg-purple-600 border-purple-600 text-white font-semibold'
                              : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          {folder.name} · {folder.count}
                        </button>
                      );
                    })}
                  </div>
                )}

              {(browseView.kind !== 'category' ||
                (browseView.category !== 'trash' &&
                  browseView.category !== 'apps' &&
                  browseView.category !== 'google_docs')) &&
                (dragPayload?.sourceKind === 'pivot' || externalFileDrag) && (
                  <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar px-3 py-2 rounded-xl bg-sky-50/90 border border-dashed border-sky-300 text-xs">
                    <span className="font-semibold text-sky-900 shrink-0 pr-1">
                      {externalFileDrag ? 'Importer vers :' : 'Déposer vers :'}
                    </span>
                    {[
                      { id: ROOT_IDS.PRIMARY, label: 'Stockage principal' },
                      { id: ROOT_IDS.DOWNLOADS, label: 'Téléchargements' },
                    ].map((pTarget) => {
                      if (browseView.kind === 'folder' && browseView.folderId === pTarget.id) {
                        return null;
                      }
                      const pKey = `pivot-quick::${pTarget.id}`;
                      const isOver = dropTargetKey === pKey;
                      return (
                        <div
                          key={pTarget.id}
                          onDragOver={(e) => {
                            const activeDrag = dragPayloadRef.current ?? dragPayload;
                            if (isExternalFileDrag(e, Boolean(activeDrag))) {
                              e.preventDefault();
                              e.stopPropagation();
                              e.dataTransfer.dropEffect = 'copy';
                              setDropTargetKey(pKey);
                              return;
                            }
                            if (
                              activeDrag?.sourceKind === 'pivot' &&
                              !activeDrag.ids.some((id) =>
                                isPivotFolderSelfOrDescendant(id, pTarget.id)
                              )
                            ) {
                              e.preventDefault();
                              e.stopPropagation();
                              e.dataTransfer.dropEffect =
                                e.ctrlKey || e.metaKey || e.altKey ? 'copy' : 'move';
                              setDropTargetKey(pKey);
                            }
                          }}
                          onDragLeave={(e) => {
                            if (
                              dropTargetKey === pKey &&
                              !e.currentTarget.contains(e.relatedTarget as Node | null)
                            ) {
                              setDropTargetKey(null);
                            }
                          }}
                          onDrop={(e) => {
                            const activeDrag = dragPayloadRef.current ?? dragPayload;
                            if (isExternalFileDrag(e, Boolean(activeDrag))) {
                              void handleExternalDropToPivotFolder(e, pTarget.id, pTarget.label);
                              return;
                            }
                            if (
                              activeDrag?.sourceKind === 'pivot' &&
                              !activeDrag.ids.some((id) =>
                                isPivotFolderSelfOrDescendant(id, pTarget.id)
                              )
                            ) {
                              e.preventDefault();
                              e.stopPropagation();
                              void handlePivotDropToTarget(
                                pTarget.id,
                                e.ctrlKey || e.metaKey || e.altKey
                              );
                            }
                          }}
                          className={`h-7 px-2.5 rounded-lg border flex items-center gap-1 shrink-0 transition-colors ${
                            isOver
                              ? 'bg-sky-600 text-white border-sky-600 font-semibold'
                              : 'bg-white text-slate-700 border-sky-200'
                          }`}
                        >
                          <Folder className="w-3 h-3" />
                          <span>{pTarget.label}</span>
                        </div>
                      );
                    })}
                    {isElectronDesktop() &&
                      desktopUserFolders.map((uf) => {
                        const dKey = `pivot-quick-uf::${uf.path}`;
                        const isOver = dropTargetKey === dKey;
                        return (
                          <div
                            key={uf.key}
                            onDragOver={(e) => {
                              const activeDrag = dragPayloadRef.current ?? dragPayload;
                              if (isExternalFileDrag(e, Boolean(activeDrag))) {
                                e.preventDefault();
                                e.stopPropagation();
                                e.dataTransfer.dropEffect = 'copy';
                                setDropTargetKey(dKey);
                                return;
                              }
                              if (activeDrag?.sourceKind === 'pivot') {
                                e.preventDefault();
                                e.stopPropagation();
                                e.dataTransfer.dropEffect =
                                  e.ctrlKey || e.metaKey || e.altKey ? 'copy' : 'move';
                                setDropTargetKey(dKey);
                              }
                            }}
                            onDragLeave={(e) => {
                              if (
                                dropTargetKey === dKey &&
                                !e.currentTarget.contains(e.relatedTarget as Node | null)
                              ) {
                                setDropTargetKey(null);
                              }
                            }}
                            onDrop={(e) => {
                              const activeDrag = dragPayloadRef.current ?? dragPayload;
                              if (isExternalFileDrag(e, Boolean(activeDrag))) {
                                void handleExternalDropToDesktopDir(e, uf.path, uf.label);
                                return;
                              }
                              if (activeDrag?.sourceKind === 'pivot') {
                                e.preventDefault();
                                e.stopPropagation();
                                void handlePivotDropToDesktopTarget(
                                  uf.path,
                                  e.ctrlKey || e.metaKey || e.altKey,
                                  uf.label
                                );
                              }
                            }}
                            className={`h-7 px-2.5 rounded-lg border flex items-center gap-1 shrink-0 transition-colors ${
                              isOver
                                ? 'bg-amber-600 text-white border-amber-600 font-semibold'
                                : 'bg-amber-50/80 text-amber-900 border-amber-200'
                            }`}
                          >
                            <Folder className="w-3 h-3" />
                            <span>{uf.label}</span>
                          </div>
                        );
                      })}
                    {isElectronDesktop() &&
                      desktopDrives.map((drv) => {
                        const dKey = `pivot-quick-drv::${drv.rootPath}`;
                        const isOver = dropTargetKey === dKey;
                        const isMtpDrive = Boolean(
                          drv.isMtp || drv.driveType === 'mobile-usb'
                        );
                        const drvDisplayLabel = isMtpDrive
                          ? drv.label
                          : `${drv.label} (${drv.letter})`;
                        return (
                          <div
                            key={drv.rootPath}
                            onDragOver={(e) => {
                              const activeDrag = dragPayloadRef.current ?? dragPayload;
                              if (isExternalFileDrag(e, Boolean(activeDrag))) {
                                e.preventDefault();
                                e.stopPropagation();
                                e.dataTransfer.dropEffect = 'copy';
                                setDropTargetKey(dKey);
                                return;
                              }
                              if (activeDrag?.sourceKind === 'pivot') {
                                e.preventDefault();
                                e.stopPropagation();
                                e.dataTransfer.dropEffect =
                                  e.ctrlKey || e.metaKey || e.altKey ? 'copy' : 'move';
                                setDropTargetKey(dKey);
                              }
                            }}
                            onDragLeave={(e) => {
                              if (
                                dropTargetKey === dKey &&
                                !e.currentTarget.contains(e.relatedTarget as Node | null)
                              ) {
                                setDropTargetKey(null);
                              }
                            }}
                            onDrop={(e) => {
                              const activeDrag = dragPayloadRef.current ?? dragPayload;
                              if (isExternalFileDrag(e, Boolean(activeDrag))) {
                                void handleExternalDropToDesktopDir(
                                  e,
                                  drv.rootPath,
                                  drvDisplayLabel
                                );
                                return;
                              }
                              if (activeDrag?.sourceKind === 'pivot') {
                                e.preventDefault();
                                e.stopPropagation();
                                void handlePivotDropToDesktopTarget(
                                  drv.rootPath,
                                  e.ctrlKey || e.metaKey || e.altKey,
                                  drvDisplayLabel
                                );
                              }
                            }}
                            className={`h-7 px-2.5 rounded-lg border flex items-center gap-1 shrink-0 transition-colors ${
                              isOver
                                ? 'bg-sky-600 text-white border-sky-600 font-semibold'
                                : isMtpDrive
                                ? 'bg-emerald-50 text-emerald-900 border-emerald-200'
                                : 'bg-white text-slate-700 border-sky-200'
                            }`}
                          >
                            {isMtpDrive ? (
                              <Smartphone className="w-3 h-3" />
                            ) : (
                              <HardDrive className="w-3 h-3" />
                            )}
                            <span>{isMtpDrive ? drv.label : drv.letter}</span>
                          </div>
                        );
                      })}
                    <span className="text-[11px] text-sky-700 shrink-0 pl-1">
                      {externalFileDrag
                        ? 'ou déposez dans un dossier ci-dessous'
                        : '(Ctrl + glisser pour copier)'}
                    </span>
                  </div>
                )}

              {clipboardState && browseView.kind === 'folder' && (
                <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-sky-50 border border-sky-200 text-xs text-sky-900">
                  <span className="truncate font-medium">
                    Presse-papiers ({clipboardState.mode === 'cut' ? 'Couper' : 'Copier'}) :{' '}
                    {clipboardState.sourceKind === 'desktop'
                      ? clipboardState.paths.length
                      : clipboardState.entries.length}{' '}
                    élément(s) prêt(s)
                  </span>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => void handlePasteClipboard()}
                      className="h-7 px-2.5 rounded-lg bg-sky-600 text-white font-semibold hover:bg-sky-700 flex items-center gap-1"
                    >
                      <ClipboardPaste className="w-3.5 h-3.5" />
                      Coller ici (Ctrl+V)
                    </button>
                    <button
                      type="button"
                      onClick={() => setClipboardState(null)}
                      className="h-7 px-2 rounded-lg bg-white border border-sky-200 text-slate-600 hover:bg-slate-50"
                    >
                      Vider
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Directory controls live in the left sidebar and action toolbar above */}

            {/* File List or Grid */}
            {displayedItems.length === 0 ? (
              !(browseView.kind === 'category' && browseView.category === 'apps') && (
                <div className="py-16 text-center space-y-3 bg-slate-50 rounded-2xl border border-slate-100 px-4">
                  <FolderOpen className="w-10 h-10 text-slate-300 mx-auto" />
                  <p className="text-sm font-medium text-slate-700">
                    Aucun fichier ici pour le moment
                  </p>
                  <p className="text-xs text-slate-500 max-w-md mx-auto">
                    {isNativeAndroidDevice()
                      ? 'Vos photos, vidéos et documents apparaissent automatiquement dès que l’accès au stockage est autorisé.'
                      : isElectronDesktop()
                      ? 'Les fichiers de votre PC (Bureau, Documents, Téléchargements, Images, Vidéos, Musique) se synchronisent automatiquement ou via le bouton Actualiser.'
                      : 'Importez vos fichiers ou ouvrez l’application Pivot pour accéder automatiquement à tout le stockage de l’appareil.'}
                  </p>
                  <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
                    {activeTab !== 'local' && (
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        className="h-9 px-4 rounded-xl bg-sky-600 text-white text-xs font-semibold hover:bg-sky-700"
                      >
                        Importer
                      </button>
                    )}
                    {isNativeAndroidDevice() && (!deviceAccessStatus?.hasAllMedia || deviceAccessStatus?.persistedTrees === 0) && (
                      <>
                        {!deviceAccessStatus?.hasAllMedia && (
                          <button
                            type="button"
                            onClick={() => runDeviceSync({ requestPermission: true })}
                            className="h-9 px-4 rounded-xl border border-slate-200 bg-white text-slate-700 text-xs font-medium hover:bg-slate-50"
                          >
                            Autoriser photos &amp; audio
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={async () => {
                            setIsSyncingDevice(true);
                            try {
                              const summary = await linkAndroidSafFolder();
                              setInstalledApps(summary.apps);
                              setDeviceAccessStatus({
                                granted: summary.granted,
                                hasAllMedia: summary.hasAllMedia,
                                allFilesAccess: summary.allFilesAccess,
                                persistedTrees: summary.persistedTrees,
                              });
                              await refreshData();
                              notify(summary.message);
                            } catch (err) {
                              if (err instanceof Error) notify(err.message);
                            } finally {
                              setIsSyncingDevice(false);
                            }
                          }}
                          className="h-9 px-4 rounded-xl border border-sky-200 bg-sky-50 text-sky-800 text-xs font-semibold hover:bg-sky-100"
                        >
                          Lier dossier Documents / Téléchargements
                        </button>
                      </>
                    )}
                  </div>
                </div>
              )
            ) : viewMode === 'list' ? (
              <div
                onContextMenu={(e) => {
                  if (browseView.kind === 'folder') {
                    openContextMenu(e, { kind: 'pivot-bg', folderId: browseView.folderId });
                  }
                }}
                className="divide-y divide-slate-100 border border-slate-200/90 rounded-xl bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden"
              >
                <div className="hidden sm:flex items-center gap-2.5 px-3 py-2 bg-slate-50/90 border-b border-slate-200/80 text-[11px] font-semibold text-slate-500">
                  <span className="w-8 shrink-0" />
                  <span className="flex-1 min-w-0">Nom</span>
                  <span className="w-36 shrink-0">Modifié le</span>
                  <span className="w-28 shrink-0 text-right">Taille</span>
                  <span className="w-44 shrink-0 text-right">Actions</span>
                </div>
                {visibleItems.map((item, idx) => {
                  const childCount =
                    item.kind === 'folder' ? folderChildCountMap.get(item.id) ?? 0 : 0;
                  const folderTotalSize =
                    item.kind === 'folder' ? folderTotalSizeMap.get(item.id) ?? 0 : 0;
                  const isSelected = selectedIds.has(item.id);
                  const orderedIds = visibleItems.map((v) => v.id);
                  const dropKey = `pivot::${item.id}`;
                  const isDropTarget =
                    item.kind === 'folder' && !item.trashed && dropTargetKey === dropKey;
                  return (
                    <div
                      key={item.id}
                      draggable={!item.isSystem && !item.trashed}
                      onMouseEnter={() => handleMouseEnterForPivotDrag(item)}
                      onPointerDown={(e) => {
                        if (e.button === 0) handlePointerDownForPivotDrag(item);
                      }}
                      onDragStart={(e) => {
                        if (item.isSystem || item.trashed) return;
                        const ids =
                          selectedIds.has(item.id) && selectedIds.size > 0
                            ? Array.from(selectedIds)
                            : [item.id];
                        beginInternalDrag(
                          e,
                          { sourceKind: 'pivot', ids },
                          resolveImmediateDiskPathsForPivot(ids) ?? undefined
                        );
                      }}
                      onDragEnd={endInternalDrag}
                      onDragOver={(e) => {
                        if (item.kind !== 'folder' || item.trashed) return;
                        const activeDrag = dragPayloadRef.current ?? dragPayload;
                        if (isExternalFileDrag(e, Boolean(activeDrag))) {
                          e.preventDefault();
                          e.stopPropagation();
                          e.dataTransfer.dropEffect = 'copy';
                          setDropTargetKey(dropKey);
                          return;
                        }
                        if (
                          activeDrag?.sourceKind === 'pivot' &&
                          !activeDrag.ids.some((id) =>
                            isPivotFolderSelfOrDescendant(id, item.id)
                          )
                        ) {
                          e.preventDefault();
                          e.stopPropagation();
                          e.dataTransfer.dropEffect =
                            e.ctrlKey || e.metaKey || e.altKey ? 'copy' : 'move';
                          setDropTargetKey(dropKey);
                        }
                      }}
                      onDragLeave={(e) => {
                        if (
                          dropTargetKey === dropKey &&
                          !e.currentTarget.contains(e.relatedTarget as Node | null)
                        ) {
                          setDropTargetKey(null);
                        }
                      }}
                      onDrop={(e) => {
                        if (item.kind !== 'folder' || item.trashed) return;
                        const activeDrag = dragPayloadRef.current ?? dragPayload;
                        if (isExternalFileDrag(e, Boolean(activeDrag))) {
                          void handleExternalDropToPivotFolder(e, item.id, item.name);
                          return;
                        }
                        if (activeDrag?.sourceKind === 'pivot') {
                          e.preventDefault();
                          e.stopPropagation();
                          void handlePivotDropToTarget(
                            item.id,
                            e.ctrlKey || e.metaKey || e.altKey
                          );
                        }
                      }}
                      onContextMenu={(e) => {
                        if (item.isSystem) return;
                        const chosen =
                          selectedIds.has(item.id) && selectedIds.size > 0
                            ? files.filter((f) => selectedIds.has(f.id) && !f.isSystem)
                            : [item];
                        if (!selectedIds.has(item.id)) {
                          setSelectedIds(new Set([item.id]));
                        }
                        openContextMenu(e, {
                          kind: 'pivot-item',
                          entry: item,
                          entries: chosen.length > 0 ? chosen : [item],
                        });
                      }}
                      className={`group flex items-center justify-between gap-2.5 px-3 py-2 transition-colors min-h-[52px] ${
                        isDropTarget
                          ? 'bg-sky-100/90 ring-2 ring-inset ring-sky-500'
                          : isSelected
                          ? 'bg-sky-50/70'
                          : 'hover:bg-slate-50/80'
                      }`}
                    >
                      {!item.isSystem && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleItemClick(item, { ...e, ctrlKey: true }, idx, orderedIds);
                          }}
                          aria-label={isSelected ? 'Désélectionner' : 'Sélectionner'}
                          className={`min-w-[32px] min-h-[32px] flex items-center justify-center rounded-lg shrink-0 transition-opacity ${
                            isSelected
                              ? 'text-sky-600 opacity-100'
                              : selectionMode || selectedIds.size > 0
                              ? 'text-slate-400 hover:text-sky-600 opacity-100'
                              : 'text-slate-300 group-hover:text-slate-500 hover:!text-sky-600'
                          }`}
                        >
                          {isSelected ? (
                            <CheckSquare className="w-4 h-4" />
                          ) : (
                            <Square className="w-4 h-4" />
                          )}
                        </button>
                      )}
                      <div
                        role="button"
                        tabIndex={0}
                        onClick={(e) => handleItemClick(item, e, idx, orderedIds)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            handleItemClick(item, undefined, idx, orderedIds);
                          }
                        }}
                        {...getMediaHoldProps(item)}
                        style={isHoldPreviewable(item) ? { WebkitTouchCallout: 'none' } : undefined}
                        className={`flex items-center gap-2.5 flex-1 min-w-0 text-left select-none ${
                          !item.isSystem && !item.trashed
                            ? 'cursor-grab active:cursor-grabbing'
                            : 'cursor-pointer'
                        }`}
                      >
                        <FileThumbnail entry={item} variant="compact" />
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-medium text-slate-900 truncate">
                            {item.name}
                          </p>
                          <p className="sm:hidden text-xs text-slate-500 tabular-nums mt-0.5 truncate">
                            {item.kind === 'folder'
                              ? `${childCount} élément${childCount > 1 ? 's' : ''} · ${formatSizeMbAndGb(folderTotalSize)}`
                              : formatSizeCompactMbGb(item.size)}
                            <span className="mx-1.5">·</span>
                            {formatDateRelative(item.modifiedAt)}
                          </p>
                        </div>
                      </div>

                      <span className="hidden sm:block w-36 shrink-0 text-xs text-slate-500 tabular-nums truncate">
                        {formatDateRelative(item.modifiedAt)}
                      </span>
                      <span className="hidden sm:block w-28 shrink-0 text-right text-xs text-slate-500 tabular-nums whitespace-nowrap">
                        {item.kind === 'folder'
                          ? folderTotalSize > 0
                            ? formatSizeCompactMbGb(folderTotalSize)
                            : '—'
                          : formatSizeCompactMbGb(item.size)}
                      </span>

                      {/* Row Actions */}
                      {!selectionMode && (
                        <div className="flex items-center gap-1 shrink-0 sm:w-44 sm:justify-end">
                          {item.kind === 'pdf' && !item.trashed && (
                            <button
                              type="button"
                              onClick={() => handleOpenFile(item)}
                              className="h-9 px-3 rounded-lg bg-sky-50 text-sky-700 hover:bg-sky-100 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
                            >
                              <PenTool className="w-3.5 h-3.5" />
                              <span className="hidden sm:inline">Lire / Signer</span>
                            </button>
                          )}

                          {item.kind === 'word' && !item.trashed && (
                            <button
                              type="button"
                              onClick={() => handleOpenFile(item)}
                              className="h-9 px-3 rounded-lg bg-blue-50 text-blue-700 hover:bg-blue-100 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                              <span className="hidden sm:inline">Lire / Éditer</span>
                            </button>
                          )}

                          {item.trashed ? (
                            <>
                              <button
                                type="button"
                                onClick={async () => {
                                  await restoreFileEntry(item.id);
                                  await refreshData();
                                  notify('Fichier restauré.');
                                }}
                                aria-label="Restaurer"
                                className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg text-emerald-600 hover:bg-emerald-50"
                              >
                                <RotateCcw className="w-4 h-4" />
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleDirectDelete([item.id])}
                                aria-label="Supprimer définitivement"
                                className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg text-rose-600 hover:bg-rose-50"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </>
                          ) : (
                            <>
                              {item.kind !== 'folder' && (
                                <button
                                  type="button"
                                  onClick={async () => {
                                    let b = await getFileBlob(item.id);
                                    if (!b && getNativeMediaUrl(item)) {
                                      b = new Uint8Array(0);
                                    }
                                    if (b) await downloadOrShareFile(item, b);
                                  }}
                                  aria-label="Télécharger ou partager"
                                  className="min-w-[40px] min-h-[40px] hidden sm:flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
                                >
                                  <Download className="w-4 h-4" />
                                </button>
                              )}
                              {!item.isSystem && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => handleOpenMoveModal([item], undefined, 'copy')}
                                    aria-label="Copier"
                                    title="Copier"
                                    className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg text-emerald-600 hover:bg-emerald-50"
                                  >
                                    <Copy className="w-4 h-4" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleOpenMoveModal([item], undefined, 'move')}
                                    aria-label="Déplacer"
                                    title="Déplacer"
                                    className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg text-sky-600 hover:bg-sky-50"
                                  >
                                    <FolderInput className="w-4 h-4" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleRenameEntry(item)}
                                    aria-label="Renommer"
                                    className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
                                  >
                                    <Pencil className="w-4 h-4" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => void handleDirectDelete([item.id])}
                                    aria-label="Supprimer"
                                    className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50"
                                  >
                                    <Trash2 className="w-4 h-4" />
                                  </button>
                                </>
                              )}
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            ) : (
              <div
                onContextMenu={(e) => {
                  if (browseView.kind === 'folder') {
                    openContextMenu(e, { kind: 'pivot-bg', folderId: browseView.folderId });
                  }
                }}
                className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 gap-2.5"
              >
                {visibleItems.map((item, idx) => {
                  const childCount =
                    item.kind === 'folder' ? folderChildCountMap.get(item.id) ?? 0 : 0;
                  const folderTotalSize =
                    item.kind === 'folder' ? folderTotalSizeMap.get(item.id) ?? 0 : 0;
                  const isSelected = selectedIds.has(item.id);
                  const orderedIds = visibleItems.map((v) => v.id);
                  const dropKey = `pivot::${item.id}`;
                  const isDropTarget =
                    item.kind === 'folder' && !item.trashed && dropTargetKey === dropKey;
                  return (
                    <div
                      key={item.id}
                      draggable={!item.isSystem && !item.trashed}
                      onMouseEnter={() => handleMouseEnterForPivotDrag(item)}
                      onPointerDown={(e) => {
                        if (e.button === 0) handlePointerDownForPivotDrag(item);
                      }}
                      onDragStart={(e) => {
                        if (item.isSystem || item.trashed) return;
                        const ids =
                          selectedIds.has(item.id) && selectedIds.size > 0
                            ? Array.from(selectedIds)
                            : [item.id];
                        beginInternalDrag(
                          e,
                          { sourceKind: 'pivot', ids },
                          resolveImmediateDiskPathsForPivot(ids) ?? undefined
                        );
                      }}
                      onDragEnd={endInternalDrag}
                      onDragOver={(e) => {
                        if (item.kind !== 'folder' || item.trashed) return;
                        const activeDrag = dragPayloadRef.current ?? dragPayload;
                        if (isExternalFileDrag(e, Boolean(activeDrag))) {
                          e.preventDefault();
                          e.stopPropagation();
                          e.dataTransfer.dropEffect = 'copy';
                          setDropTargetKey(dropKey);
                          return;
                        }
                        if (
                          activeDrag?.sourceKind === 'pivot' &&
                          !activeDrag.ids.some((id) =>
                            isPivotFolderSelfOrDescendant(id, item.id)
                          )
                        ) {
                          e.preventDefault();
                          e.stopPropagation();
                          e.dataTransfer.dropEffect =
                            e.ctrlKey || e.metaKey || e.altKey ? 'copy' : 'move';
                          setDropTargetKey(dropKey);
                        }
                      }}
                      onDragLeave={(e) => {
                        if (
                          dropTargetKey === dropKey &&
                          !e.currentTarget.contains(e.relatedTarget as Node | null)
                        ) {
                          setDropTargetKey(null);
                        }
                      }}
                      onDrop={(e) => {
                        if (item.kind !== 'folder' || item.trashed) return;
                        const activeDrag = dragPayloadRef.current ?? dragPayload;
                        if (isExternalFileDrag(e, Boolean(activeDrag))) {
                          void handleExternalDropToPivotFolder(e, item.id, item.name);
                          return;
                        }
                        if (activeDrag?.sourceKind === 'pivot') {
                          e.preventDefault();
                          e.stopPropagation();
                          void handlePivotDropToTarget(
                            item.id,
                            e.ctrlKey || e.metaKey || e.altKey
                          );
                        }
                      }}
                      onContextMenu={(e) => {
                        if (item.isSystem) return;
                        const chosen =
                          selectedIds.has(item.id) && selectedIds.size > 0
                            ? files.filter((f) => selectedIds.has(f.id) && !f.isSystem)
                            : [item];
                        if (!selectedIds.has(item.id)) {
                          setSelectedIds(new Set([item.id]));
                        }
                        openContextMenu(e, {
                          kind: 'pivot-item',
                          entry: item,
                          entries: chosen.length > 0 ? chosen : [item],
                        });
                      }}
                      className={`group relative rounded-xl border transition-all flex flex-col overflow-hidden ${
                        isDropTarget
                          ? 'border-sky-600 ring-2 ring-sky-500 bg-sky-50'
                          : isSelected
                          ? 'border-sky-500 ring-2 ring-sky-500/30 bg-sky-50/30'
                          : 'border-slate-200/80 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)] hover:border-sky-300 hover:shadow-sm'
                      }`}
                    >
                      {!item.isSystem && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleItemClick(item, { ...e, ctrlKey: true }, idx, orderedIds);
                          }}
                          aria-label={isSelected ? 'Désélectionner' : 'Sélectionner'}
                          className={`absolute top-2 left-2 z-10 w-6 h-6 rounded-md bg-white/95 shadow-sm border flex items-center justify-center transition-opacity ${
                            isSelected
                              ? 'border-sky-500 opacity-100'
                              : selectionMode || selectedIds.size > 0
                              ? 'border-slate-200 opacity-100'
                              : 'border-slate-200 opacity-0 group-hover:opacity-100 focus:opacity-100'
                          }`}
                        >
                          {isSelected ? (
                            <CheckSquare className="w-3.5 h-3.5 text-sky-600" />
                          ) : (
                            <Square className="w-3.5 h-3.5 text-slate-400" />
                          )}
                        </button>
                      )}

                      <div
                        role="button"
                        tabIndex={0}
                        onClick={(e) => handleItemClick(item, e, idx, orderedIds)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            handleItemClick(item, undefined, idx, orderedIds);
                          }
                        }}
                        {...getMediaHoldProps(item)}
                        style={isHoldPreviewable(item) ? { WebkitTouchCallout: 'none' } : undefined}
                        className={`p-2 pb-1.5 text-left flex flex-col gap-1.5 flex-1 select-none ${
                          !item.isSystem && !item.trashed
                            ? 'cursor-grab active:cursor-grabbing'
                            : 'cursor-pointer'
                        }`}
                      >
                        <FileThumbnail entry={item} variant="tile" />
                        <div className="min-w-0 px-0.5">
                          <p className="text-xs font-medium text-slate-900 truncate">
                            {item.name}
                          </p>
                          <p className="text-[10px] text-slate-500 tabular-nums mt-0.5 truncate">
                            {item.kind === 'folder'
                              ? `${childCount} élément${childCount > 1 ? 's' : ''} · ${formatSizeCompactMbGb(folderTotalSize)}`
                              : formatSizeCompactMbGb(item.size)}
                            <span className="mx-1">·</span>
                            {formatDateRelative(item.modifiedAt)}
                          </p>
                        </div>
                      </div>

                      {!item.isSystem && !selectionMode && (
                        <div className="flex items-center justify-end gap-0.5 px-1.5 pb-1.5 pt-0.5 border-t border-slate-50">
                          {item.trashed ? (
                            <>
                              <button
                                type="button"
                                onClick={async () => {
                                  await restoreFileEntry(item.id);
                                  await refreshData();
                                  notify('Fichier restauré.');
                                }}
                                aria-label="Restaurer"
                                className="min-w-[28px] min-h-[28px] flex items-center justify-center rounded-md text-emerald-600 hover:bg-emerald-50"
                              >
                                <RotateCcw className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleDirectDelete([item.id])}
                                aria-label="Supprimer définitivement"
                                className="min-w-[28px] min-h-[28px] flex items-center justify-center rounded-md text-rose-600 hover:bg-rose-50"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            </>
                          ) : (
                            <>
                              {item.kind !== 'folder' && (
                                <button
                                  type="button"
                                  onClick={async () => {
                                    let b = await getFileBlob(item.id);
                                    if (!b && getNativeMediaUrl(item)) {
                                      b = new Uint8Array(0);
                                    }
                                    if (b) await downloadOrShareFile(item, b);
                                  }}
                                  aria-label="Télécharger"
                                  className="min-w-[28px] min-h-[28px] flex items-center justify-center rounded-md text-slate-500 hover:bg-slate-100"
                                >
                                  <Download className="w-3 h-3" />
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => handleOpenMoveModal([item], undefined, 'copy')}
                                aria-label="Copier"
                                title="Copier"
                                className="min-w-[28px] min-h-[28px] flex items-center justify-center rounded-md text-emerald-600 hover:bg-emerald-50"
                              >
                                <Copy className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleOpenMoveModal([item], undefined, 'move')}
                                aria-label="Déplacer"
                                title="Déplacer"
                                className="min-w-[28px] min-h-[28px] flex items-center justify-center rounded-md text-sky-600 hover:bg-sky-50"
                              >
                                <FolderInput className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleRenameEntry(item)}
                                aria-label="Renommer"
                                className="min-w-[28px] min-h-[28px] flex items-center justify-center rounded-md text-slate-500 hover:bg-slate-100"
                              >
                                <Pencil className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleDirectDelete([item.id])}
                                aria-label="Supprimer"
                                className="min-w-[28px] min-h-[28px] flex items-center justify-center rounded-md text-slate-400 hover:text-rose-600 hover:bg-rose-50"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {visibleLimit < displayedItems.length && (
              <div
                ref={loadMoreSentinelRef}
                className="flex flex-col items-center justify-center gap-2 py-4"
              >
                <button
                  type="button"
                  onClick={() =>
                    setVisibleLimit((prev) => Math.min(displayedItems.length, prev + 60))
                  }
                  className="h-9 px-4 rounded-xl bg-white border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 shadow-xs tabular-nums"
                >
                  Afficher plus ({displayedItems.length - visibleItems.length} restants)
                </button>
              </div>
            )}

            {/* Installed Applications Panel (Windows Desktop & Android Mobile) */}
            {browseView.kind === 'category' && browseView.category === 'apps' && (
              <div className="pt-4 border-t border-slate-100 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900">
                      {isElectronDesktop()
                        ? `Applications installées sur le PC (${installedApps.filter((a) => showSystemApps || !a.isSystem).length})`
                        : `Applications installées sur le mobile (${installedApps.filter((a) => showSystemApps || !a.isSystem).length})`}
                    </h3>
                    <p className="text-xs text-slate-500">
                      Ouvrez ou désinstallez les applications directement depuis votre appareil.
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    {isElectronDesktop() && (
                      <button
                        type="button"
                        onClick={async () => {
                          const refreshed = await listInstalledDesktopApps(true).catch(
                            () => [] as InstalledAppEntry[]
                          );
                          setInstalledApps(refreshed);
                          notify(`${refreshed.length} application(s) Windows détectée(s).`);
                        }}
                        className="h-9 px-3 rounded-xl border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 flex items-center gap-1.5"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        Actualiser
                      </button>
                    )}
                    {installedApps.some((a) => a.isSystem) && (
                      <button
                        type="button"
                        onClick={() => setShowSystemApps((v) => !v)}
                        className="h-9 px-3 rounded-xl border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50"
                      >
                        {showSystemApps ? 'Masquer système' : 'Inclure système'}
                      </button>
                    )}
                  </div>
                </div>

                {installedApps.length === 0 ? (
                  <div className="p-5 rounded-2xl bg-slate-50 border border-slate-200 text-xs sm:text-sm text-slate-600 space-y-2">
                    <p className="font-medium text-slate-800">
                      {isNativeAndroidDevice()
                        ? 'Aucune application détectée pour le moment.'
                        : isElectronDesktop()
                        ? 'Aucune application Windows détectée pour le moment — cliquez sur Actualiser.'
                        : 'La liste complète des applications installées est disponible dans Pivot Android et Pivot Windows.'}
                    </p>
                    <p className="text-xs text-slate-500">
                      {isNativeAndroidDevice()
                        ? 'Les applications installées sur ce téléphone sont détectées et mises à jour automatiquement.'
                        : isElectronDesktop()
                        ? 'Pivot détecte automatiquement vos logiciels Windows (.exe, Microsoft Store et programmes installés) pour les lancer ou les désinstaller.'
                        : 'Les fichiers installateurs présents dans vos dossiers synchronisés apparaissent ci-dessus.'}
                    </p>
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100 border border-slate-200 rounded-2xl bg-white overflow-hidden">
                    {installedApps
                      .filter((a) => showSystemApps || !a.isSystem)
                      .map((app) => (
                        <div
                          key={app.packageName}
                          className="flex items-center justify-between gap-2.5 px-3 py-2.5 hover:bg-slate-50/70"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <div className="w-8 h-8 rounded-lg bg-lime-100 text-lime-700 flex items-center justify-center shrink-0">
                              <Package className="w-4 h-4" />
                            </div>
                            <div className="min-w-0">
                              <p className="text-sm font-medium text-slate-900 truncate">
                                {app.name}
                              </p>
                              <p className="text-xs text-slate-500 font-mono truncate">
                                {app.publisher
                                  ? `${app.publisher}${app.versionName ? ` · v${app.versionName}` : ''}`
                                  : `${app.packageName} · v${app.versionName || '1.0'}`}
                                {app.size > 0 ? ` · ${formatBytes(app.size)}` : ''}
                              </p>
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            {app.canLaunch && (
                              <button
                                type="button"
                                onClick={async () => {
                                  try {
                                    if (isElectronDesktop()) {
                                      await launchDesktopApp(app);
                                      notify(`Lancement de ${app.name}...`);
                                    } else {
                                      await launchAndroidApp(app.packageName);
                                    }
                                  } catch (err) {
                                    notify(
                                      err instanceof Error
                                        ? err.message
                                        : `Impossible d'ouvrir ${app.name}.`
                                    );
                                  }
                                }}
                                className="h-9 px-3 rounded-lg bg-sky-50 text-sky-700 hover:bg-sky-100 text-xs font-semibold flex items-center gap-1"
                              >
                                <ExternalLink className="w-3.5 h-3.5" />
                                Ouvrir
                              </button>
                            )}
                            {(isNativeAndroidDevice() || isElectronDesktop() || app.uninstallString) && (
                              <button
                                type="button"
                                onClick={async () => {
                                  if (isElectronDesktop()) {
                                    setDeepUninstallApp(app);
                                    return;
                                  }
                                  try {
                                    await uninstallAndroidApp(app.packageName);
                                    notify(`Désinstallation demandée pour ${app.name}.`);
                                  } catch (err) {
                                    notify(
                                      err instanceof Error
                                        ? err.message
                                        : `Impossible de désinstaller ${app.name}.`
                                    );
                                  }
                                }}
                                className="h-9 px-3 rounded-lg bg-rose-50 text-rose-700 hover:bg-rose-100 text-xs font-semibold flex items-center gap-1"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                                <span className="hidden sm:inline">Désinstaller</span>
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                  </div>
                )}
              </div>
            )}
          </section>
          )}
          </div>
        ) : activeTab === 'local' ? (
          /* RÉCENTS TAB — Aperçus récents uniquement */
          <section className="space-y-4">
            <div className="pt-1 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="font-display text-sm sm:text-base font-bold text-slate-900">
                    Aperçus récents ({recentPreviewItems.length})
                  </h2>
                  <p className="text-[11px] text-slate-500">
                    Ouverts ou modifiés au cours des 60 derniers jours
                  </p>
                </div>
                <div className="flex items-center gap-3">
                  {recentPreviewItems.length > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        setBrowseView({
                          kind: 'category',
                          category: 'recent',
                          title: 'Fichiers récents',
                        })
                      }
                      className="text-xs font-semibold text-sky-600 hover:text-sky-700"
                    >
                      Tout voir
                    </button>
                  )}
                  {selectionMode && recentPreviewItems.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        const selectableIds = recentPreviewItems
                          .filter((i) => !i.isSystem)
                          .map((i) => i.id);
                        const allSelected =
                          selectableIds.length > 0 &&
                          selectableIds.every((id) => selectedIds.has(id));
                        if (allSelected) {
                          setSelectedIds(new Set());
                        } else {
                          setSelectedIds(new Set(selectableIds));
                        }
                      }}
                      className="text-xs font-semibold text-slate-600 hover:text-slate-900"
                    >
                      {recentPreviewItems.filter((i) => !i.isSystem).every((i) => selectedIds.has(i.id))
                        ? 'Tout désél.'
                        : 'Tout sél.'}
                    </button>
                  )}
                  {categoryStats.recentCount > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        if (selectionMode) clearSelection();
                        else setSelectionMode(true);
                      }}
                      className={`text-xs font-semibold flex items-center gap-1 ${
                        selectionMode ? 'text-sky-700' : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <CheckSquare className="w-3.5 h-3.5" />
                      {selectionMode ? 'Terminer' : 'Sélectionner'}
                    </button>
                  )}
                </div>
              </div>

              {recentPreviewItems.length === 0 ? (
                <div className="py-12 px-4 rounded-2xl border border-dashed border-slate-200 bg-white text-center space-y-2">
                  <p className="text-sm font-medium text-slate-700">
                    Aucun fichier récent (60 derniers jours)
                  </p>
                  <p className="text-xs text-slate-500 max-w-md mx-auto">
                    {isElectronDesktop()
                      ? 'Les photos, vidéos, musiques, PDF et Word de votre PC (Bureau, Documents, Téléchargements, Images, Vidéos, Musique) apparaissent ici automatiquement.'
                      : 'Les ajouts et modifications sur votre mobile (photos, vidéos, musiques, PDF et Word) apparaissent ici automatiquement.'}
                  </p>
                </div>
              ) : (
                <div className="rounded-2xl border border-slate-200 bg-white p-3">
                  <div className="grid grid-cols-4 sm:grid-cols-5 md:grid-cols-8 gap-2">
                    {recentPreviewItems.map((docItem) => {
                    const idx = recentPreviewItems.findIndex((entry) => entry.id === docItem.id);
                    const isSelected = selectedIds.has(docItem.id);
                    const orderedRecentIds = recentPreviewItems.map((r) => r.id);
                    return (
                      <div
                        key={docItem.id}
                        draggable={!docItem.isSystem && !docItem.trashed}
                        onMouseEnter={() => handleMouseEnterForPivotDrag(docItem)}
                        onPointerDown={(e) => {
                          if (e.button === 0) handlePointerDownForPivotDrag(docItem);
                        }}
                        onDragStart={(e) => {
                          if (docItem.isSystem || docItem.trashed) return;
                          const ids =
                            selectedIds.has(docItem.id) && selectedIds.size > 0
                              ? Array.from(selectedIds)
                              : [docItem.id];
                          beginInternalDrag(
                            e,
                            { sourceKind: 'pivot', ids },
                            resolveImmediateDiskPathsForPivot(ids) ?? undefined
                          );
                        }}
                        onDragEnd={endInternalDrag}
                        onContextMenu={(e) => {
                          if (docItem.isSystem) return;
                          const chosen =
                            selectedIds.has(docItem.id) && selectedIds.size > 0
                              ? files.filter((f) => selectedIds.has(f.id) && !f.isSystem)
                              : [docItem];
                          if (!selectedIds.has(docItem.id)) {
                            setSelectedIds(new Set([docItem.id]));
                          }
                          openContextMenu(e, {
                            kind: 'pivot-item',
                            entry: docItem,
                            entries: chosen.length > 0 ? chosen : [docItem],
                          });
                        }}
                        className={`group relative rounded-xl border bg-white transition-all flex flex-col ${
                          isSelected
                            ? 'border-sky-500 ring-2 ring-sky-500/30 bg-sky-50/30'
                            : 'border-slate-200/80 shadow-[0_1px_2px_rgba(15,23,42,0.03)] hover:border-sky-300 hover:shadow-sm'
                        }`}
                      >
                        {!docItem.isSystem && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleItemClick(
                                docItem,
                                { ...e, ctrlKey: true },
                                idx,
                                orderedRecentIds
                              );
                            }}
                            aria-label={isSelected ? 'Désélectionner' : 'Sélectionner'}
                            className={`absolute top-1.5 left-1.5 z-10 w-5 h-5 rounded bg-white/95 shadow-sm border flex items-center justify-center transition-opacity ${
                              isSelected
                                ? 'border-sky-500 opacity-100'
                                : selectionMode || selectedIds.size > 0
                                ? 'border-slate-200 opacity-100'
                                : 'border-slate-200 opacity-0 group-hover:opacity-100 focus:opacity-100'
                            }`}
                          >
                            {isSelected ? (
                              <CheckSquare className="w-3 h-3 text-sky-600" />
                            ) : (
                              <Square className="w-3 h-3 text-slate-400" />
                            )}
                          </button>
                        )}
                        <div
                          role="button"
                          tabIndex={0}
                          onClick={(e) => handleItemClick(docItem, e, idx, orderedRecentIds)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              handleItemClick(docItem, undefined, idx, orderedRecentIds);
                            }
                          }}
                          {...getMediaHoldProps(docItem)}
                          style={isHoldPreviewable(docItem) ? { WebkitTouchCallout: 'none' } : undefined}
                          className={`p-1.5 text-left flex flex-col gap-1.5 flex-1 select-none ${
                            !docItem.isSystem && !docItem.trashed
                              ? 'cursor-grab active:cursor-grabbing'
                              : 'cursor-pointer'
                          }`}
                        >
                          <FileThumbnail entry={docItem} variant="mini-tile" />
                          <div className="min-w-0 px-0.5">
                            <p className="text-[10px] font-semibold text-slate-900 truncate">
                              {docItem.name}
                            </p>
                            <p className="text-[9px] text-slate-500 tabular-nums truncate mt-0.5">
                              {formatBytes(docItem.size)} · {formatDateRelative(docItem.modifiedAt)}
                            </p>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                  </div>
                </div>
              )}
            </div>
          </section>
        ) : activeTab === 'library' ? (
          /* BIBLIOTHÈQUE TAB */
          <section className="pt-1 space-y-5">
            {/* Direct Unrestricted Mobile Folders Section */}
            <div className="p-4 rounded-2xl border border-amber-200/80 bg-gradient-to-br from-amber-50/80 to-white space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-9 h-9 rounded-xl bg-amber-500 text-white flex items-center justify-center shrink-0">
                    <FolderOpen className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <h2 className="font-display text-sm sm:text-base font-bold text-slate-900 truncate">
                      {isElectronDesktop() && !isNativeAndroidDevice()
                        ? 'Dossiers de l’ordinateur (accès complet)'
                        : 'Dossiers du mobile (accès complet)'}
                    </h2>
                    <p className="text-xs text-slate-600 truncate">
                      {isElectronDesktop() && !isNativeAndroidDevice()
                        ? 'Tous vos dossiers Windows (Bureau, Documents, Téléchargements, Images, Vidéos, Musique) et disques durs'
                        : 'Tous les dossiers et sous-dossiers de l’appareil sans exception'}
                    </p>
                  </div>
                </div>
                {isNativeAndroidDevice() && !mobileRoots.allFilesAccess && (
                  <button
                    type="button"
                    onClick={() =>
                      void runDeviceSync({
                        requestPermission: true,
                        openAllFilesSettings: true,
                      })
                    }
                    className="h-8 px-3 rounded-lg bg-amber-600 text-white hover:bg-amber-700 text-xs font-semibold shrink-0"
                  >
                    Autoriser tout
                  </button>
                )}
                {!isNativeAndroidDevice() && isElectronDesktop() && (
                  <button
                    type="button"
                    disabled={isSyncingDevice}
                    onClick={() =>
                      void runDeviceSync({ silent: false, forceDesktopRefresh: true })
                    }
                    className="h-8 px-3 rounded-lg bg-sky-600 text-white hover:bg-sky-700 disabled:opacity-60 text-xs font-semibold flex items-center gap-1.5 shrink-0"
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 ${isSyncingDevice ? 'animate-spin' : ''}`}
                    />
                    Synchroniser l’ordinateur
                  </button>
                )}
              </div>

              {isNativeAndroidDevice() ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2">
                  {(mobileRoots.roots.length > 0
                    ? mobileRoots.roots
                    : [
                        {
                          id: 'primary',
                          label: 'Stockage interne (Tous les dossiers)',
                          path: '/storage/emulated/0',
                          kind: 'internal' as const,
                          totalBytes: 0,
                          freeBytes: 0,
                        },
                      ]
                  ).map((root) => (
                    <button
                      key={root.id}
                      type="button"
                      onClick={() => {
                        setMobileNavStack([]);
                        void openMobileFolderPath({
                          dirPath: root.path,
                          rootLabel: root.label,
                          pushHistory: false,
                        });
                      }}
                      className="rounded-xl bg-white border border-amber-200/90 hover:border-amber-400 hover:shadow-xs p-3 text-left flex items-center gap-2.5 transition-all"
                    >
                      <Smartphone className="w-5 h-5 text-amber-600 shrink-0" />
                      <div className="min-w-0">
                        <p className="text-xs sm:text-sm font-semibold text-slate-900 truncate">
                          {root.label}
                        </p>
                        <p className="text-[11px] font-mono text-slate-500 truncate">
                          {root.path}
                        </p>
                      </div>
                    </button>
                  ))}

                  {mobileRoots.safTrees.map((tree) => (
                    <button
                      key={tree.uri}
                      type="button"
                      onClick={() => {
                        setMobileNavStack([]);
                        void openMobileFolderPath({
                          safTreeUri: tree.uri,
                          documentId: tree.documentId,
                          rootLabel: tree.label,
                          pushHistory: false,
                        });
                      }}
                      className="rounded-xl bg-white border border-sky-200 hover:border-sky-400 hover:shadow-xs p-3 text-left flex items-center gap-2.5 transition-all"
                    >
                      <FolderOpen className="w-5 h-5 text-sky-600 shrink-0" />
                      <div className="min-w-0">
                        <p className="text-xs sm:text-sm font-semibold text-slate-900 truncate">
                          {tree.label}
                        </p>
                        <p className="text-[11px] text-slate-500 truncate">
                          Dossier SAF autorisé
                        </p>
                      </div>
                    </button>
                  ))}

                  <button
                    type="button"
                    onClick={async () => {
                      const summary = await linkAndroidSafFolder();
                      await refreshData();
                      notify(summary.message);
                    }}
                    className="rounded-xl bg-amber-50/70 border border-dashed border-amber-300 hover:bg-amber-100/60 p-3 text-left flex items-center gap-2.5 transition-all"
                  >
                    <Plus className="w-5 h-5 text-amber-700 shrink-0" />
                    <div className="min-w-0">
                      <p className="text-xs sm:text-sm font-semibold text-amber-950 truncate">
                        Ajouter un dossier système
                      </p>
                      <p className="text-[11px] text-amber-800/80 truncate">
                        Android/data, carte SD ou OTG
                      </p>
                    </div>
                  </button>
                </div>
              ) : isElectronDesktop() ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2">
                  {desktopDrives
                    .filter((drive) => Boolean(drive.isMtp || drive.driveType === 'mobile-usb'))
                    .map((drive) => {
                      const libDrvDropKey = `lib-drv::${drive.rootPath}`;
                      const driveTitle = drive.label;
                      return (
                        <button
                          key={drive.rootPath}
                          type="button"
                          onClick={() => void openDesktopDrivePath(drive, drive.rootPath)}
                          onDragOver={(e) => {
                            const activeDrag = dragPayloadRef.current ?? dragPayload;
                            if (isExternalFileDrag(e, Boolean(activeDrag))) {
                              e.preventDefault();
                              e.stopPropagation();
                              e.dataTransfer.dropEffect = 'copy';
                              setDropTargetKey(libDrvDropKey);
                              return;
                            }
                            if (activeDrag?.sourceKind === 'pivot') {
                              e.preventDefault();
                              e.stopPropagation();
                              e.dataTransfer.dropEffect =
                                e.ctrlKey || e.metaKey || e.altKey ? 'copy' : 'move';
                              setDropTargetKey(libDrvDropKey);
                            }
                          }}
                          onDragLeave={(e) => {
                            if (
                              dropTargetKey === libDrvDropKey &&
                              !e.currentTarget.contains(e.relatedTarget as Node | null)
                            ) {
                              setDropTargetKey(null);
                            }
                          }}
                          onDrop={(e) => {
                            const activeDrag = dragPayloadRef.current ?? dragPayload;
                            if (isExternalFileDrag(e, Boolean(activeDrag))) {
                              void handleExternalDropToDesktopDir(
                                e,
                                drive.rootPath,
                                driveTitle
                              );
                              return;
                            }
                            if (activeDrag?.sourceKind === 'pivot') {
                              e.preventDefault();
                              e.stopPropagation();
                              void handlePivotDropToDesktopTarget(
                                drive.rootPath,
                                e.ctrlKey || e.metaKey || e.altKey,
                                driveTitle
                              );
                            }
                          }}
                          className={`rounded-xl border p-3 text-left flex items-center gap-2.5 transition-all ${
                            dropTargetKey === libDrvDropKey
                              ? 'bg-sky-50 border-sky-500 ring-2 ring-sky-400'
                              : 'bg-emerald-50/60 border-emerald-300 hover:border-emerald-500 hover:shadow-xs'
                          }`}
                        >
                          <Smartphone className="w-5 h-5 text-emerald-600 shrink-0" />
                          <div className="min-w-0">
                            <p className="text-xs sm:text-sm font-semibold text-slate-900 truncate">
                              {driveTitle}
                            </p>
                            <p className="text-[11px] font-mono text-emerald-800/80 truncate">
                              {drive.note || 'Mobile USB (MTP)'}
                            </p>
                          </div>
                        </button>
                      );
                    })}
                  {discoveredLanHosts
                    .filter(
                      (item) =>
                        item.shareAvailable !== false &&
                        (item.deviceType === 'mobile' || item.protocol === 'Wi-Fi (LAN)')
                    )
                    .map((item) => {
                      const savedMatch = networks.find(
                        (n) =>
                          n.host.toLowerCase() === item.host.toLowerCase() &&
                          n.port === item.port
                      );
                      const conn: NetworkConnection = savedMatch || {
                        id: `discovered-${item.id}`,
                        name: item.name,
                        protocol: item.protocol,
                        host: item.host,
                        port: item.port,
                        username: 'anonymous',
                        anonymous: true,
                        connected: true,
                        lastSyncedAt: Date.now(),
                      };
                      return (
                        <button
                          key={`lib-wifi-${item.id}`}
                          type="button"
                          onClick={() => setActiveLanBrowser(conn)}
                          className="rounded-xl border p-3 text-left flex items-center gap-2.5 transition-all bg-emerald-50/40 border-emerald-200 hover:border-emerald-400 hover:shadow-xs"
                        >
                          <Wifi className="w-5 h-5 text-emerald-600 shrink-0" />
                          <div className="min-w-0">
                            <p className="text-xs sm:text-sm font-semibold text-slate-900 truncate">
                              {conn.name}
                            </p>
                            <p className="text-[11px] font-mono text-emerald-800/80 truncate">
                              Mobile Wi-Fi · {item.host}:{item.port}
                            </p>
                          </div>
                        </button>
                      );
                    })}
                  {desktopUserFolders.map((uf) => {
                    const targetDrive =
                      desktopDrives.find((d) =>
                        uf.path.toLowerCase().startsWith(d.rootPath.toLowerCase())
                      ) ||
                      desktopDrives[0] || {
                        letter: uf.path.slice(0, 2) || 'C:',
                        rootPath: uf.path.slice(0, 3) || 'C:\\',
                        label: 'Disque local',
                        driveType: 'fixed',
                        mediaKind: 'SSD/HDD',
                        fileSystem: 'NTFS',
                        totalBytes: 0,
                        freeBytes: 0,
                        usedBytes: 0,
                      };
                    const libUfDropKey = `lib-uf::${uf.path}`;
                    return (
                      <button
                        key={uf.key}
                        type="button"
                        onClick={() => void openDesktopDrivePath(targetDrive, uf.path)}
                        onDragOver={(e) => {
                          const activeDrag = dragPayloadRef.current ?? dragPayload;
                          if (isExternalFileDrag(e, Boolean(activeDrag))) {
                            e.preventDefault();
                            e.stopPropagation();
                            e.dataTransfer.dropEffect = 'copy';
                            setDropTargetKey(libUfDropKey);
                            return;
                          }
                          if (activeDrag?.sourceKind === 'pivot') {
                            e.preventDefault();
                            e.stopPropagation();
                            e.dataTransfer.dropEffect =
                              e.ctrlKey || e.metaKey || e.altKey ? 'copy' : 'move';
                            setDropTargetKey(libUfDropKey);
                          }
                        }}
                        onDragLeave={(e) => {
                          if (
                            dropTargetKey === libUfDropKey &&
                            !e.currentTarget.contains(e.relatedTarget as Node | null)
                          ) {
                            setDropTargetKey(null);
                          }
                        }}
                        onDrop={(e) => {
                          const activeDrag = dragPayloadRef.current ?? dragPayload;
                          if (isExternalFileDrag(e, Boolean(activeDrag))) {
                            void handleExternalDropToDesktopDir(e, uf.path, uf.label);
                            return;
                          }
                          if (activeDrag?.sourceKind === 'pivot') {
                            e.preventDefault();
                            e.stopPropagation();
                            void handlePivotDropToDesktopTarget(
                              uf.path,
                              e.ctrlKey || e.metaKey || e.altKey,
                              uf.label
                            );
                          }
                        }}
                        className={`rounded-xl border p-3 text-left flex items-center gap-2.5 transition-all ${
                          dropTargetKey === libUfDropKey
                            ? 'bg-sky-50 border-sky-500 ring-2 ring-sky-400'
                            : 'bg-white border-amber-200/90 hover:border-amber-400 hover:shadow-xs'
                        }`}
                      >
                        <Folder className="w-5 h-5 text-amber-600 shrink-0" />
                        <div className="min-w-0">
                          <p className="text-xs sm:text-sm font-semibold text-slate-900 truncate">
                            {uf.label}
                          </p>
                          <p className="text-[11px] font-mono text-slate-500 truncate">
                            {uf.path}
                          </p>
                        </div>
                      </button>
                    );
                  })}
                  {desktopDrives
                    .filter((drive) => !drive.isMtp && drive.driveType !== 'mobile-usb')
                    .map((drive) => {
                      const libDrvDropKey = `lib-drv::${drive.rootPath}`;
                      const driveTitle = `${drive.label} (${drive.letter})`;
                      return (
                        <button
                          key={drive.rootPath}
                          type="button"
                          onClick={() => void openDesktopDrivePath(drive, drive.rootPath)}
                          onDragOver={(e) => {
                            const activeDrag = dragPayloadRef.current ?? dragPayload;
                            if (isExternalFileDrag(e, Boolean(activeDrag))) {
                              e.preventDefault();
                              e.stopPropagation();
                              e.dataTransfer.dropEffect = 'copy';
                              setDropTargetKey(libDrvDropKey);
                              return;
                            }
                            if (activeDrag?.sourceKind === 'pivot') {
                              e.preventDefault();
                              e.stopPropagation();
                              e.dataTransfer.dropEffect =
                                e.ctrlKey || e.metaKey || e.altKey ? 'copy' : 'move';
                              setDropTargetKey(libDrvDropKey);
                            }
                          }}
                          onDragLeave={(e) => {
                            if (
                              dropTargetKey === libDrvDropKey &&
                              !e.currentTarget.contains(e.relatedTarget as Node | null)
                            ) {
                              setDropTargetKey(null);
                            }
                          }}
                          onDrop={(e) => {
                            const activeDrag = dragPayloadRef.current ?? dragPayload;
                            if (isExternalFileDrag(e, Boolean(activeDrag))) {
                              void handleExternalDropToDesktopDir(
                                e,
                                drive.rootPath,
                                driveTitle
                              );
                              return;
                            }
                            if (activeDrag?.sourceKind === 'pivot') {
                              e.preventDefault();
                              e.stopPropagation();
                              void handlePivotDropToDesktopTarget(
                                drive.rootPath,
                                e.ctrlKey || e.metaKey || e.altKey,
                                driveTitle
                              );
                            }
                          }}
                          className={`rounded-xl border p-3 text-left flex items-center gap-2.5 transition-all ${
                            dropTargetKey === libDrvDropKey
                              ? 'bg-sky-50 border-sky-500 ring-2 ring-sky-400'
                              : 'bg-white border-sky-200 hover:border-sky-400 hover:shadow-xs'
                          }`}
                        >
                          <HardDrive className="w-5 h-5 text-sky-600 shrink-0" />
                          <div className="min-w-0">
                            <p className="text-xs sm:text-sm font-semibold text-slate-900 truncate">
                              {driveTitle}
                            </p>
                            <p className="text-[11px] font-mono text-slate-500 truncate">
                              {`${drive.rootPath} · ${formatBytes(drive.freeBytes)} libre`}
                            </p>
                          </div>
                        </button>
                      );
                    })}
                  <button
                    type="button"
                    onClick={() =>
                      setBrowseView({
                        kind: 'folder',
                        folderId: ROOT_IDS.PRIMARY,
                        title: 'Stockage principal',
                      })
                    }
                    onDragOver={(e) => {
                      const activeDrag = dragPayloadRef.current ?? dragPayload;
                      if (isExternalFileDrag(e, Boolean(activeDrag))) {
                        e.preventDefault();
                        e.stopPropagation();
                        e.dataTransfer.dropEffect = 'copy';
                        setDropTargetKey('lib-primary');
                        return;
                      }
                      if (activeDrag?.sourceKind === 'pivot') {
                        e.preventDefault();
                        e.stopPropagation();
                        e.dataTransfer.dropEffect =
                          e.ctrlKey || e.metaKey || e.altKey ? 'copy' : 'move';
                        setDropTargetKey('lib-primary');
                      }
                    }}
                    onDragLeave={(e) => {
                      if (
                        dropTargetKey === 'lib-primary' &&
                        !e.currentTarget.contains(e.relatedTarget as Node | null)
                      ) {
                        setDropTargetKey(null);
                      }
                    }}
                    onDrop={(e) => {
                      const activeDrag = dragPayloadRef.current ?? dragPayload;
                      if (isExternalFileDrag(e, Boolean(activeDrag))) {
                        void handleExternalDropToPivotFolder(
                          e,
                          ROOT_IDS.PRIMARY,
                          'Stockage principal'
                        );
                        return;
                      }
                      if (activeDrag?.sourceKind === 'pivot') {
                        e.preventDefault();
                        e.stopPropagation();
                        void handlePivotDropToTarget(
                          ROOT_IDS.PRIMARY,
                          e.ctrlKey || e.metaKey || e.altKey
                        );
                      }
                    }}
                    className={`rounded-xl border p-3 text-left flex items-center gap-2.5 transition-all ${
                      dropTargetKey === 'lib-primary'
                        ? 'bg-sky-50 border-sky-500 ring-2 ring-sky-400'
                        : 'bg-white border-slate-200 hover:border-sky-300'
                    }`}
                  >
                    <FolderOpen className="w-5 h-5 text-slate-600 shrink-0" />
                    <div className="min-w-0">
                      <p className="text-xs sm:text-sm font-semibold text-slate-900 truncate">
                        Stockage principal Pivot
                      </p>
                      <p className="text-[11px] text-slate-500 truncate">
                        Dossiers synchronisés &amp; locaux
                      </p>
                    </div>
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      setBrowseView({
                        kind: 'folder',
                        folderId: ROOT_IDS.PRIMARY,
                        title: 'Stockage principal',
                      })
                    }
                    className="rounded-xl bg-white border border-amber-200/90 hover:border-amber-400 p-3 text-left flex items-center gap-2.5"
                  >
                    <Smartphone className="w-5 h-5 text-amber-600 shrink-0" />
                    <div className="min-w-0">
                      <p className="text-xs sm:text-sm font-semibold text-slate-900 truncate">
                        Stockage principal &amp; sous-dossiers
                      </p>
                      <p className="text-[11px] text-slate-500 truncate">
                        Ouvrez sur mobile Android ou PC Windows pour synchroniser 100 % des dossiers
                      </p>
                    </div>
                  </button>
                </div>
              )}
            </div>

            <div className="space-y-4">
              <section className="space-y-2">
                <h3 className="px-1 text-[11px] font-bold uppercase tracking-[0.12em] text-slate-500">
                  Médias
                </h3>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              <div className="flex items-stretch gap-1.5">
              <button
                type="button"
                onClick={() =>
                  setBrowseView({
                    kind: 'category',
                    category: 'images',
                    title: 'Images',
                  })
                }
                className="group min-w-0 flex-1 rounded-xl bg-white border border-slate-200/80 shadow-[0_1px_2px_rgba(15,23,42,0.03)] hover:border-purple-300/90 hover:shadow-sm active:scale-[0.98] transition-all p-3 text-left flex items-center gap-2.5"
              >
                <div className="w-9 h-9 rounded-lg bg-purple-600 text-white flex items-center justify-center shadow-xs group-hover:scale-105 transition-transform shrink-0">
                  <ImageIcon className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <p className="font-display text-xs sm:text-sm font-semibold text-slate-900 truncate">
                    Images
                  </p>
                  <p className="text-[11px] text-slate-500 tabular-nums mt-0.5 truncate">
                    {categoryStats.imagesCount} fichier{categoryStats.imagesCount > 1 ? 's' : ''} · {formatBytes(categoryStats.imagesBytes)}
                  </p>
                </div>
              </button>
              {isElectronDesktop() && desktopImageEntries.length > 0 && (
                <button
                  type="button"
                  disabled={isClearingDesktopImages}
                  onClick={() => setClearImagesConfirmOpen(true)}
                  aria-label={`Déplacer ${desktopImageEntries.length} image(s) vers la Corbeille Windows`}
                  title="Déplacer les images de l’ordinateur vers la Corbeille Windows"
                  className="w-11 shrink-0 rounded-xl border border-rose-200 bg-white text-rose-600 hover:bg-rose-50 hover:border-rose-300 disabled:opacity-50 flex items-center justify-center transition-colors"
                >
                  {isClearingDesktopImages ? (
                    <RefreshCw className="h-4 w-4 animate-spin" />
                  ) : (
                    <Trash2 className="h-4 w-4" />
                  )}
                </button>
              )}
              </div>

              <button
                type="button"
                onClick={() =>
                  setBrowseView({
                    kind: 'category',
                    category: 'audio',
                    title: 'Audio',
                  })
                }
                className="group rounded-xl bg-white border border-slate-200/80 shadow-[0_1px_2px_rgba(15,23,42,0.03)] hover:border-teal-300/90 hover:shadow-sm active:scale-[0.98] transition-all p-3 text-left flex items-center gap-2.5"
              >
                <div className="w-9 h-9 rounded-lg bg-teal-600 text-white flex items-center justify-center shadow-xs group-hover:scale-105 transition-transform shrink-0">
                  <Music className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <p className="font-display text-xs sm:text-sm font-semibold text-slate-900 truncate">
                    Audio
                  </p>
                  <p className="text-[11px] text-slate-500 tabular-nums mt-0.5 truncate">
                    {categoryStats.audioCount} piste{categoryStats.audioCount > 1 ? 's' : ''} · {formatBytes(categoryStats.audioBytes)}
                  </p>
                </div>
              </button>

              <button
                type="button"
                onClick={() =>
                  setBrowseView({
                    kind: 'category',
                    category: 'videos',
                    title: 'Vidéos',
                  })
                }
                className="group rounded-xl bg-white border border-slate-200/80 shadow-[0_1px_2px_rgba(15,23,42,0.03)] hover:border-rose-300/90 hover:shadow-sm active:scale-[0.98] transition-all p-3 text-left flex items-center gap-2.5"
              >
                <div className="w-9 h-9 rounded-lg bg-rose-600 text-white flex items-center justify-center shadow-xs group-hover:scale-105 transition-transform shrink-0">
                  <FileVideo className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <p className="font-display text-xs sm:text-sm font-semibold text-slate-900 truncate">
                    Vidéos
                  </p>
                  <p className="text-[11px] text-slate-500 tabular-nums mt-0.5 truncate">
                    {categoryStats.videosCount} vidéo{categoryStats.videosCount > 1 ? 's' : ''} · {formatBytes(categoryStats.videosBytes)}
                  </p>
                </div>
              </button>
                </div>
              </section>

              <section className="space-y-2">
                <h3 className="px-1 text-[11px] font-bold uppercase tracking-[0.12em] text-slate-500">
                  Documents et outils
                </h3>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              <button
                type="button"
                onClick={() =>
                  setBrowseView({
                    kind: 'category',
                    category: 'documents',
                    title: 'Documents (PDF & Word)',
                  })
                }
                className="group rounded-xl bg-white border border-slate-200/80 shadow-[0_1px_2px_rgba(15,23,42,0.03)] hover:border-indigo-300/90 hover:shadow-sm active:scale-[0.98] transition-all p-3 text-left flex items-center gap-2.5"
              >
                <div className="w-9 h-9 rounded-lg bg-indigo-600 text-white flex items-center justify-center shadow-xs group-hover:scale-105 transition-transform shrink-0">
                  <FileText className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <p className="font-display text-xs sm:text-sm font-semibold text-slate-900 truncate">
                    Documents
                  </p>
                  <p className="text-[11px] text-slate-500 tabular-nums mt-0.5 truncate">
                    {categoryStats.documentsCount} PDF/Word · {formatBytes(categoryStats.documentsBytes)}
                  </p>
                </div>
              </button>

              <button
                type="button"
                onClick={() =>
                  setBrowseView({
                    kind: 'category',
                    category: 'google_docs',
                    title: 'Google Docs & Drive',
                  })
                }
                className="group rounded-xl bg-white border border-slate-200/80 shadow-[0_1px_2px_rgba(15,23,42,0.03)] hover:border-blue-300/90 hover:shadow-sm active:scale-[0.98] transition-all p-3 text-left flex items-center gap-2.5"
              >
                <div className="w-9 h-9 rounded-lg bg-blue-600 text-white flex items-center justify-center shadow-xs group-hover:scale-105 transition-transform shrink-0">
                  <Cloud className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <p className="font-display text-xs sm:text-sm font-semibold text-slate-900 truncate">
                    Google Docs
                  </p>
                  <p className="text-[11px] text-slate-500 truncate mt-0.5">
                    {googleUser ? googleUser.email || 'Compte connecté' : 'Drive & Docs'}
                  </p>
                </div>
              </button>

              <button
                type="button"
                onClick={() => {
                  if (isElectronDesktop()) {
                    const dlFolder = desktopUserFolders.find((uf) => uf.key === 'downloads');
                    if (dlFolder) {
                      const targetDrive =
                        desktopDrives.find((d) =>
                          dlFolder.path.toLowerCase().startsWith(d.rootPath.toLowerCase())
                        ) ||
                        desktopDrives[0] || {
                          letter: dlFolder.path.slice(0, 2) || 'C:',
                          rootPath: dlFolder.path.slice(0, 3) || 'C:\\',
                          label: 'Disque local',
                          driveType: 'fixed',
                          mediaKind: 'SSD/HDD',
                          fileSystem: 'NTFS',
                          totalBytes: 0,
                          freeBytes: 0,
                          usedBytes: 0,
                        };
                      void openDesktopDrivePath(targetDrive, dlFolder.path);
                      return;
                    }
                  }
                  if (isNativeAndroidDevice()) {
                    const baseRoot = mobileRoots.roots[0]?.path || '/storage/emulated/0';
                    setMobileNavStack([]);
                    void openMobileFolderPath({
                      dirPath: `${baseRoot}/Download`,
                      rootLabel: 'Téléchargements',
                      pushHistory: false,
                    });
                    return;
                  }
                  setBrowseView({
                    kind: 'folder',
                    folderId: ROOT_IDS.DOWNLOADS,
                    title: 'Téléchargements',
                  });
                }}
                className="group rounded-xl bg-white border border-slate-200/80 shadow-[0_1px_2px_rgba(15,23,42,0.03)] hover:border-sky-300/90 hover:shadow-sm active:scale-[0.98] transition-all p-3 text-left flex items-center gap-2.5"
              >
                <div className="w-9 h-9 rounded-lg bg-sky-600 text-white flex items-center justify-center shadow-xs group-hover:scale-105 transition-transform shrink-0">
                  <Download className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <p className="font-display text-xs sm:text-sm font-semibold text-slate-900 truncate">
                    Téléchargements
                  </p>
                  <p className="text-[11px] text-slate-500 tabular-nums mt-0.5 truncate">
                    {isElectronDesktop() || isNativeAndroidDevice()
                      ? 'Dossier de l’appareil'
                      : `${categoryStats.downloadsCount} fichier${categoryStats.downloadsCount > 1 ? 's' : ''}`}
                  </p>
                </div>
              </button>

              <button
                type="button"
                onClick={() => {
                  setBrowseView({
                    kind: 'category',
                    category: 'apps',
                    title: 'Applications',
                  });
                  if (isElectronDesktop() && installedApps.length === 0) {
                    void listInstalledDesktopApps(true)
                      .then((apps) => setInstalledApps(apps))
                      .catch(() => {});
                  }
                }}
                className="group rounded-xl bg-white border border-slate-200/80 shadow-[0_1px_2px_rgba(15,23,42,0.03)] hover:border-lime-300/90 hover:shadow-sm active:scale-[0.98] transition-all p-3 text-left flex items-center gap-2.5"
              >
                <div className="w-9 h-9 rounded-lg bg-lime-600 text-white flex items-center justify-center shadow-xs group-hover:scale-105 transition-transform shrink-0">
                  <Package className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <p className="font-display text-xs sm:text-sm font-semibold text-slate-900 truncate">
                    Applications
                  </p>
                  <p className="text-[11px] text-slate-500 tabular-nums mt-0.5 truncate">
                    {installedApps.length > 0
                      ? `${installedApps.filter((a) => !a.isSystem).length} installées`
                      : isElectronDesktop()
                      ? 'Logiciels Windows'
                      : `${categoryStats.appsCount} APK`}
                  </p>
                </div>
              </button>
                </div>
              </section>

              <section className="space-y-2">
                <h3 className="px-1 text-[11px] font-bold uppercase tracking-[0.12em] text-slate-500">
                  Réseau
                </h3>
                <div className="rounded-2xl border border-slate-200 bg-white p-2 space-y-1">
                  {libraryNetworkEntries.length > 0 ? (
                    libraryNetworkEntries.map((connection) => (
                      <button
                        key={connection.id}
                        type="button"
                        onClick={() => setActiveLanBrowser(connection)}
                        className="w-full min-w-0 min-h-[40px] flex items-center gap-2 rounded-lg px-2 py-2 text-left text-xs text-slate-700 hover:bg-sky-50 hover:text-sky-800"
                      >
                        <Server className="w-4 h-4 shrink-0 text-indigo-600" />
                        <span className="truncate">{connection.name}</span>
                      </button>
                    ))
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setNetworkInitialProtocol('SMB');
                        setNetworkInitialHost('');
                        setNetworkInitialName('');
                        setNetworkModalOpen(true);
                      }}
                      className="w-full min-w-0 min-h-[40px] flex items-center gap-2 rounded-lg px-2 py-2 text-left text-xs text-slate-600 hover:bg-sky-50 hover:text-sky-800"
                    >
                      <Server className="w-4 h-4 shrink-0 text-indigo-600" />
                      <span className="truncate">
                        {lanScanning ? 'Recherche sur le réseau...' : 'Connecter un PC (SMB)'}
                      </span>
                    </button>
                  )}
                </div>
              </section>
            </div>
          </section>
        ) : activeTab === 'audio_edit' ? (
          /* AUDIO EDIT TAB */
          <AudioEditorTab
            audioFiles={(() => {
              const baseAudio = files.filter(
                (f) => !f.trashed && f.kind === 'audio' && !isCrucialDeviceOrSystemFile(f)
              );
              if (importedDesktopAudio.length === 0) return baseAudio;
              const seenIds = new Set(baseAudio.map((f) => f.id));
              const seenPaths = new Set(
                baseAudio
                  .map((f) => f.devicePath?.replace(/\\/g, '/').toLowerCase())
                  .filter((p): p is string => Boolean(p))
              );
              const extras = importedDesktopAudio.filter((f) => {
                if (f.trashed || isCrucialDeviceOrSystemFile(f)) return false;
                if (seenIds.has(f.id)) return false;
                const normPath = f.devicePath?.replace(/\\/g, '/').toLowerCase();
                if (normPath && seenPaths.has(normPath)) return false;
                return true;
              });
              return [...extras, ...baseAudio];
            })()}
            audioFolders={files.filter(
              (entry) =>
                !entry.trashed &&
                entry.kind === 'folder' &&
                entry.parentId !== null &&
                !entry.isSystem &&
                !isCrucialDeviceOrSystemFile(entry)
            )}
            initialEntry={editingAudioEntry}
            initialEntries={editingAudioEntries}
            onClearInitialEntry={handleClearEditingAudioEntry}
            onClearInitialEntries={handleClearEditingAudioEntries}
            isDesktopApp={isElectronDesktop()}
            isNativeAndroid={isNativeAndroidDevice()}
            allFilesAccess={Boolean(mobileRoots.allFilesAccess || deviceAccessStatus?.allFilesAccess)}
            onRequestAllFilesAccess={async () => {
              await runDeviceSync({
                requestPermission: true,
                openAllFilesSettings: true,
                silent: false,
              });
            }}
            onImportAudioFiles={async (selectedFiles) => {
              let lastSaved: FileEntry | null = null;
              const isDesktop =
                isElectronDesktop() || (await probeDesktopBridgeAvailability());
              const importedDesktopBatch: FileEntry[] = [];
              let savedToIdb = false;

              for (const file of selectedFiles) {
                if (isDesktop) {
                  const nativePath =
                    typeof window !== 'undefined'
                      ? window.pivotDesktop?.getPathForFile?.(file) || ''
                      : '';
                  if (nativePath) {
                    const normNative = nativePath.replace(/\\/g, '/').toLowerCase();
                    const existingIndexed = filesRef.current.find(
                      (f) =>
                        !f.trashed &&
                        f.devicePath &&
                        f.devicePath.replace(/\\/g, '/').toLowerCase() === normNative
                    );
                    if (existingIndexed) {
                      lastSaved =
                        existingIndexed.kind === 'audio'
                          ? existingIndexed
                          : { ...existingIndexed, kind: 'audio' };
                      importedDesktopBatch.push(lastSaved);
                      continue;
                    }

                    const statted = await statDesktopPaths([nativePath]).catch(() => []);
                    const info = statted[0];
                    const nowTs = Date.now();
                    const parentDir = nativePath.replace(/[\\/][^\\/]+$/, '');
                    const parentFolderName =
                      parentDir.split(/[\\/]/).filter(Boolean).pop() || parentDir;
                    const desktopEntry: FileEntry = {
                      id: `desktop-fs::${nativePath}`,
                      name: info?.name || file.name,
                      parentId: ROOT_IDS.MUSIC,
                      kind: 'audio',
                      size: info?.size ?? file.size,
                      mimeType: info?.mimeType || file.type || 'audio/mpeg',
                      createdAt: info?.modifiedAt || file.lastModified || nowTs,
                      modifiedAt: info?.modifiedAt || file.lastModified || nowTs,
                      trashed: false,
                      source: 'desktop-device',
                      devicePath: nativePath,
                      parentFolderName,
                    };
                    importedDesktopBatch.push(desktopEntry);
                    lastSaved = desktopEntry;
                    continue;
                  }

                  const buf = new Uint8Array(await file.arrayBuffer());
                  const musicFolder =
                    desktopUserFolders.find((uf) => uf.key === 'music') ||
                    desktopUserFolders[0];
                  if (musicFolder?.path) {
                    const destPath = joinDesktopFsPath(musicFolder.path, file.name);
                    await writeDesktopFileBytes(destPath, buf);
                    const nowTs = Date.now();
                    const desktopEntry: FileEntry = {
                      id: `desktop-fs::${destPath}`,
                      name: file.name,
                      parentId: ROOT_IDS.MUSIC,
                      kind: 'audio',
                      size: buf.byteLength,
                      mimeType: file.type || 'audio/mpeg',
                      createdAt: file.lastModified || nowTs,
                      modifiedAt: nowTs,
                      trashed: false,
                      source: 'desktop-device',
                      devicePath: destPath,
                      parentFolderName: musicFolder.label || 'Musique',
                    };
                    importedDesktopBatch.push(desktopEntry);
                    lastSaved = desktopEntry;
                    continue;
                  }

                  notify(
                    `Mode sans copie actif : « ${file.name} » n’a pas été copié dans Pivot (aucun dossier disque disponible).`
                  );
                  continue;
                }

                notify(
                  `Mode sans copie actif : ouvrez « ${file.name} » depuis un dossier lié ou le bureau PC pour éviter toute copie interne.`
                );
              }

              if (importedDesktopBatch.length > 0) {
                setImportedDesktopAudio((prev) => {
                  const next = [...prev];
                  for (const item of importedDesktopBatch) {
                    const normPath = item.devicePath?.replace(/\\/g, '/').toLowerCase();
                    const idx = next.findIndex(
                      (existing) =>
                        existing.id === item.id ||
                        (normPath &&
                          existing.devicePath?.replace(/\\/g, '/').toLowerCase() ===
                            normPath)
                    );
                    if (idx >= 0) {
                      next[idx] = item;
                    } else {
                      next.unshift(item);
                    }
                  }
                  return next;
                });
              }

              if (savedToIdb) {
                await refreshData();
              }

              if (lastSaved) {
                notify(
                  selectedFiles.length > 1
                    ? `${selectedFiles.length} pistes audio importées.`
                    : `« ${lastSaved.name} » prêt pour l’édition.`
                );
              }
              return lastSaved;
            }}
            onDesktopAudioDiscovered={(entries) => {
              setImportedDesktopAudio((previous) => {
                const next = [...previous];
                for (const entry of entries) {
                  const normalizedPath = entry.devicePath?.replace(/\\/g, '/').toLowerCase();
                  const existingIndex = next.findIndex(
                    (item) =>
                      item.id === entry.id ||
                      (normalizedPath &&
                        item.devicePath?.replace(/\\/g, '/').toLowerCase() ===
                          normalizedPath)
                  );
                  if (existingIndex >= 0) next[existingIndex] = entry;
                  else next.unshift(entry);
                }
                return next;
              });
            }}
            onEntryUpdated={(updated, previousId) => {
              const targetId = previousId || updated.id;
              const oldDesktopPath = targetId.startsWith('desktop-fs::')
                ? targetId.slice('desktop-fs::'.length)
                : updated.devicePath;
              const normOldPath = oldDesktopPath?.replace(/\\/g, '/').toLowerCase();
              const normNewPath = updated.devicePath?.replace(/\\/g, '/').toLowerCase();

              setFiles((prev) => {
                const exists = prev.some(
                  (f) => f.id === targetId || f.id === updated.id
                );
                if (!exists) return prev;
                return prev.map((f) =>
                  f.id === targetId || f.id === updated.id ? updated : f
                );
              });
              setImportedDesktopAudio((prev) => {
                let changed = false;
                const next = prev.map((f) => {
                  const normFPath = f.devicePath?.replace(/\\/g, '/').toLowerCase();
                  if (
                    f.id === targetId ||
                    f.id === updated.id ||
                    (normOldPath && normFPath === normOldPath) ||
                    (normNewPath && normFPath === normNewPath)
                  ) {
                    changed = true;
                    return updated;
                  }
                  return f;
                });
                return changed ? next : prev;
              });
              setDesktopDriveState((prev) => {
                if (!prev) return prev;
                if (!oldDesktopPath) return prev;
                let changed = false;
                const nextItems = prev.items.map((it) => {
                  if (it.path === oldDesktopPath || it.path === updated.devicePath) {
                    changed = true;
                    return {
                      ...it,
                      name: updated.name,
                      path: updated.devicePath || it.path,
                      size: updated.size,
                      modifiedAt: updated.modifiedAt,
                    };
                  }
                  return it;
                });
                return changed ? { ...prev, items: nextItems } : prev;
              });
              setEditingAudioEntry((prev) =>
                prev && (prev.id === targetId || prev.id === updated.id)
                  ? updated
                  : prev
              );
              setEditingAudioEntries((prev) =>
                prev.length === 0
                  ? prev
                  : prev.map((item) =>
                      item.id === targetId || item.id === updated.id ? updated : item
                    )
              );
            }}
            onMoveEntries={(entries) => handleOpenMoveModal(entries, undefined, 'move')}
            onDeleteEntries={(entries) => {
              void handleDirectDelete(
                entries.map((entry) => entry.id),
                { forceAdmin: isElectronDesktop() }
              );
            }}
            onPrepareEntriesForDrag={prepareAudioEntriesForDrag}
            onStartEntriesDrag={startAudioEntriesDrag}
            onNotify={notify}
          />
        ) : activeTab === 'network' ? (
          /* RÉSEAU TAB */
          <section className="space-y-6 pt-1">
            {/* Wi-Fi & Local Server Shortcuts */}
            <div className="grid grid-cols-2 gap-2.5 pb-1">
              <button
                type="button"
                onClick={() => {
                  lanScanAbortRef.current?.abort();
                  setLanScanning(false);
                  setNetworkInitialProtocol('Wi-Fi (LAN)');
                  setNetworkInitialHost('');
                  setNetworkInitialName('');
                  setNetworkModalOpen(true);
                }}
                className="group rounded-xl bg-white border border-slate-200/80 shadow-[0_1px_2px_rgba(15,23,42,0.03)] hover:border-sky-300 hover:shadow-sm active:scale-[0.98] transition-all p-3 text-left flex items-center gap-2.5"
              >
                <div className="w-9 h-9 rounded-lg bg-sky-600 text-white flex items-center justify-center shadow-xs group-hover:scale-105 transition-transform shrink-0">
                  <Wifi className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <p className="font-display text-xs sm:text-sm font-semibold text-slate-900 truncate">
                    Réseau Wi-Fi
                  </p>
                  <p className="text-[11px] text-slate-500 truncate">Partage local</p>
                </div>
              </button>

              <button
                type="button"
                onClick={() => {
                  lanScanAbortRef.current?.abort();
                  setLanScanning(false);
                  setNetworkInitialProtocol('SMB');
                  setNetworkInitialHost('');
                  setNetworkInitialName('');
                  setNetworkModalOpen(true);
                }}
                className="group rounded-xl bg-white border border-slate-200/80 shadow-[0_1px_2px_rgba(15,23,42,0.03)] hover:border-indigo-300 hover:shadow-sm active:scale-[0.98] transition-all p-3 text-left flex items-center gap-2.5"
              >
                <div className="w-9 h-9 rounded-lg bg-indigo-600 text-white flex items-center justify-center shadow-xs group-hover:scale-105 transition-transform shrink-0">
                  <Server className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <p className="font-display text-xs sm:text-sm font-semibold text-slate-900 truncate">
                    SMB / FTP
                  </p>
                  <p className="text-[11px] text-slate-500 truncate">PC, Mac &amp; NAS</p>
                </div>
              </button>
            </div>

            <div className="rounded-2xl border border-indigo-100 bg-indigo-50/50 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">
                    Services Cloud ({cloudAccounts.length})
                  </h3>
                  <p className="text-xs text-slate-500">
                    Google Drive, OneDrive, Dropbox, Nextcloud, WebDAV — transferts entre serveurs et Cloud.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setCloudReconnectAccount(null);
                    setCloudConnectProvider('google-drive');
                    setCloudConnectOpen(true);
                  }}
                  className="h-9 px-3 rounded-xl bg-indigo-600 text-white hover:bg-indigo-700 text-xs font-semibold flex items-center gap-1.5"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Ajouter un Cloud
                </button>
              </div>
              {cloudAccounts.length > 0 && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                  {cloudAccounts.map((account) => {
                    const meta = getCloudProviderMeta(account.provider);
                    return (
                      <div
                        key={account.id}
                        className="p-3 rounded-xl border border-slate-200 bg-white flex items-center justify-between gap-2.5"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div
                            className="w-9 h-9 rounded-lg text-white flex items-center justify-center shrink-0"
                            style={{ backgroundColor: meta.color }}
                          >
                            <Cloud className="w-4 h-4" />
                          </div>
                          <div className="min-w-0">
                            <p className="text-sm font-semibold text-slate-900 truncate">
                              {account.name}
                            </p>
                            <p className="text-xs text-slate-500 truncate">
                              {meta.label}{account.email ? ` · ${account.email}` : ''}
                            </p>
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => setActiveCloudBrowser(account)}
                            className="h-9 px-3 rounded-lg bg-indigo-50 text-indigo-700 hover:bg-indigo-100 text-xs font-semibold"
                          >
                            Parcourir
                          </button>
                          <button
                            type="button"
                            onClick={() => setCloudAccounts(deleteCloudAccount(account.id))}
                            aria-label="Supprimer le compte Cloud"
                            className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  Appareils Wi-Fi &amp; emplacements réseau
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Statut : {getWifiStatus().connectionType}
                  {lanScanProgress?.localIp ? ` · IP locale ${lanScanProgress.localIp}` : ''}
                  {' '}— Détection mDNS, UPnP, NetBIOS &amp; scan Wi-Fi local (Pivot, PC/Mac SMB, FTP, WebDAV).
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    if (lanScanning) {
                      lanScanAbortRef.current?.abort();
                      setLanScanning(false);
                    } else {
                      runLocalWifiScan();
                    }
                  }}
                  className="h-10 px-3.5 rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 text-xs sm:text-sm font-medium flex items-center gap-1.5"
                >
                  <RefreshCw className={`w-4 h-4 ${lanScanning ? 'animate-spin text-sky-600' : ''}`} />
                  {lanScanning ? 'Arrêter' : 'Rechercher'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    lanScanAbortRef.current?.abort();
                    setLanScanning(false);
                    setNetworkInitialProtocol('Wi-Fi (LAN)');
                    setNetworkInitialHost('');
                    setNetworkInitialName('');
                    setNetworkModalOpen(true);
                  }}
                  className="h-10 px-3.5 rounded-xl bg-sky-600 text-white hover:bg-sky-700 text-xs sm:text-sm font-medium flex items-center gap-1.5"
                >
                  <Plus className="w-4 h-4" />
                  Connecter via Wi-Fi
                </button>
              </div>
            </div>

            {/* Automatic Local Wi-Fi Discovery Panel */}
            <div className="p-4 rounded-2xl border border-sky-100 bg-sky-50/60 space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-8 h-8 rounded-lg bg-sky-100 text-sky-600 flex items-center justify-center shrink-0">
                    <Wifi className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-slate-900">
                      {lanScanning
                        ? 'Recherche des appareils sur votre Wi-Fi...'
                        : discoveredLanHosts.some((item) => item.shareAvailable !== false)
                        ? `${discoveredLanHosts.filter((item) => item.shareAvailable !== false).length} service(s) actif(s) · ${discoveredLanHosts.filter((item) => item.deviceType === 'mobile').length} mobile(s) détecté(s)`
                        : discoveredLanHosts.some((item) => item.deviceType === 'mobile')
                        ? `${discoveredLanHosts.filter((item) => item.deviceType === 'mobile').length} mobile(s) détecté(s) · aucun partage actif`
                        : lanScanProgress !== null
                        ? 'Scan réseau local terminé'
                        : 'Recherche réseau local en attente'}
                    </p>
                    <p className="text-xs text-slate-600 truncate">
                      {lanScanProgress
                        ? `${lanScanProgress.subnet ? `Sous-réseau ${lanScanProgress.subnet}.x · ` : ''}${lanScanProgress.scanned}/${lanScanProgress.total} adresses vérifiées`
                        : 'Cliquez sur « Rechercher » pour scanner vos appareils et serveurs de fichiers Wi-Fi.'}
                    </p>
                  </div>
                </div>
                {lanScanning && lanScanProgress && lanScanProgress.total > 0 && (
                  <span className="text-xs font-mono font-semibold text-sky-700 tabular-nums shrink-0">
                    {Math.round((lanScanProgress.scanned / lanScanProgress.total) * 100)}%
                  </span>
                )}
              </div>

              {lanScanning && lanScanProgress && lanScanProgress.total > 0 && (
                <div className="h-1.5 w-full rounded-full bg-sky-100 overflow-hidden">
                  <div
                    className="h-full bg-sky-500 transition-all duration-200"
                    style={{
                      width: `${Math.min(
                        100,
                        Math.round((lanScanProgress.scanned / lanScanProgress.total) * 100)
                      )}%`,
                    }}
                  />
                </div>
              )}

              {discoveredLanHosts.some(
                (item) => item.shareAvailable !== false || item.deviceType === 'mobile'
              ) ? (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                  {discoveredLanHosts
                    .filter(
                      (item) => item.shareAvailable !== false || item.deviceType === 'mobile'
                    )
                    .sort((a, b) => {
                      const aPassiveMobile = a.shareAvailable === false ? 1 : 0;
                      const bPassiveMobile = b.shareAvailable === false ? 1 : 0;
                      if (aPassiveMobile !== bPassiveMobile) {
                        return aPassiveMobile - bPassiveMobile;
                      }
                      return a.latencyMs - b.latencyMs;
                    })
                    .map((item) => {
                    const isMobileDevice = item.deviceType === 'mobile';
                    const isPassiveMobile =
                      item.shareAvailable === false && isMobileDevice;
                    const savedMatch = networks.find(
                      (n) =>
                        n.host.toLowerCase() === item.host.toLowerCase() &&
                        n.port === item.port
                    );
                    const displayName = savedMatch?.name || item.name;
                    const tempConn: NetworkConnection = savedMatch || {
                      id: `discovered-${item.id}`,
                      name: item.name,
                      protocol: item.protocol,
                      host: item.host,
                      port: isPassiveMobile ? 8765 : item.port,
                      username: 'anonymous',
                      anonymous: true,
                      connected: true,
                      lastSyncedAt: Date.now(),
                    };
                    return (
                      <div
                        key={item.id}
                        className={`px-2.5 py-2 rounded-xl bg-white border flex items-center justify-between gap-2 ${
                          isMobileDevice
                            ? 'border-emerald-200/80'
                            : 'border-sky-200/80'
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0 flex-1">
                          <div
                            className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                              isMobileDevice
                                ? 'bg-emerald-50 text-emerald-600'
                                : 'bg-sky-50 text-sky-600'
                            }`}
                          >
                            {isMobileDevice ? (
                              <Smartphone className="w-3.5 h-3.5" />
                            ) : (
                              <Wifi className="w-3.5 h-3.5" />
                            )}
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <p className="text-xs sm:text-[13px] font-semibold text-slate-900 truncate leading-tight">
                                {displayName}
                              </p>
                              {isMobileDevice ? (
                                <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 text-[9.5px] font-semibold shrink-0 leading-none">
                                  Mobile Wi-Fi
                                </span>
                              ) : null}
                            </div>
                            <p className="text-[11px] font-mono text-slate-500 truncate leading-tight mt-0.5">
                              {isPassiveMobile
                                ? `${item.host} · ${item.hint || 'Mobile détecté, partage de fichiers inactif'}`
                                : `${item.protocol} · ${item.host}:${item.port} · ${item.latencyMs} ms`}
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          {isPassiveMobile ? (
                            <button
                              type="button"
                              onClick={() => {
                                setNetworkInitialProtocol('Wi-Fi (LAN)');
                                setNetworkInitialHost(item.host);
                                setNetworkInitialName(item.name);
                                setNetworkModalOpen(true);
                              }}
                              className="h-7 px-2.5 rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 text-[11px] font-semibold"
                            >
                              Configurer
                            </button>
                          ) : (
                            <>
                              <button
                                type="button"
                                onClick={() => setActiveLanBrowser(tempConn)}
                                className="h-7 px-2.5 rounded-lg bg-sky-600 text-white hover:bg-sky-700 text-[11px] font-semibold"
                              >
                                Parcourir
                              </button>
                              {!savedMatch && (
                                <button
                                  type="button"
                                  onClick={async () => {
                                    await saveNetworkConnection({
                                      ...tempConn,
                                      id: `net-${crypto.randomUUID()}`,
                                    });
                                    await refreshData();
                                    notify(`${item.name} enregistré dans Réseau`);
                                  }}
                                  className="h-7 px-2 rounded-lg bg-slate-100 text-slate-700 hover:bg-slate-200 text-[11px] font-medium"
                                >
                                  Enregistrer
                                </button>
                              )}
                            </>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : !lanScanning ? (
                <p className="text-xs text-slate-600">
                  {lanScanProgress?.permissionDenied
                    ? 'Autorisez la permission « Réseau local » pour Pivot dans Paramètres > Applications > Pivot > Autorisations afin de détecter les PC et NAS sur votre Wi-Fi.'
                    : lanScanProgress?.mixedContentRestricted
                    ? 'Dans un navigateur HTTPS, seuls les appareils HTTPS/localhost répondent ; ouvrez l’application Android Pivot pour détecter automatiquement tous les téléphones, PC et NAS sur votre Wi-Fi.'
                    : lanScanProgress === null
                    ? 'Appuyez sur « Rechercher » pour analyser votre Wi-Fi et afficher vos PC, NAS et mobiles disponibles.'
                    : isElectronDesktop()
                    ? `Aucun serveur de fichiers détecté sur le sous-réseau ${lanScanProgress?.subnet ? `${lanScanProgress.subnet}.x` : 'local'} (IP PC : ${lanScanProgress?.localIp || 'non détectée'}). Vérifiez que le profil réseau Windows est en « Réseau privé », que le pare-feu Windows autorise Pivot, et ouvrez Pivot ou un partage Wi-Fi / FTP / SMB sur votre mobile ou NAS.`
                    : 'Aucun serveur de fichiers détecté pour le moment. Ouvrez Pivot sur votre autre appareil ou activez le partage Wi-Fi / FTP / WebDAV sur votre PC ou NAS.'}
                </p>
              ) : null}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
              {networks.map((conn) => {
                const live = savedReachability[conn.id];
                return (
                <div
                  key={conn.id}
                  className="px-2.5 py-2 rounded-xl border border-slate-200 bg-white flex items-center justify-between gap-2"
                >
                  <div className="flex items-center gap-2 min-w-0 flex-1">
                    <div className="w-7 h-7 rounded-lg bg-sky-50 text-sky-600 flex items-center justify-center shrink-0">
                      {conn.protocol === 'Wi-Fi (LAN)' || conn.connected ? (
                        <Wifi className="w-3.5 h-3.5" />
                      ) : (
                        <Server className="w-3.5 h-3.5" />
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <p className="text-xs sm:text-[13px] font-semibold text-slate-900 truncate leading-tight">
                          {conn.name}
                        </p>
                        {live && (
                          <span
                            className={`text-[10px] font-medium shrink-0 leading-none ${
                              live.checking
                                ? 'text-slate-400'
                                : live.reachable
                                ? 'text-emerald-600'
                                : 'text-slate-400'
                            }`}
                          >
                            {live.checking
                              ? '· ...'
                              : live.reachable
                              ? `· ${live.latencyMs ?? 1} ms`
                              : '· Hors ligne'}
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-slate-500 font-mono truncate leading-tight mt-0.5">
                        {conn.protocol} · {conn.host}:{conn.port}
                        {conn.anonymous ? ' · Anonyme' : ''}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => setActiveLanBrowser(conn)}
                      className="h-7 px-2.5 rounded-lg bg-sky-50 text-sky-700 hover:bg-sky-100 text-[11px] font-semibold transition-colors"
                    >
                      Parcourir
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await saveNetworkConnection({
                          ...conn,
                          connected: !conn.connected,
                          lastSyncedAt: Date.now(),
                        });
                        await refreshData();
                        notify(
                          !conn.connected
                            ? `Connecté à ${conn.name}`
                            : `Déconnecté de ${conn.name}`
                        );
                      }}
                      className={`h-7 px-2 rounded-lg text-[11px] font-medium transition-colors ${
                        conn.connected
                          ? 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                          : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                      }`}
                    >
                      {conn.connected ? 'Connecté' : 'Connecter'}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRenameNetworkConnection(conn)}
                      aria-label="Renommer le serveur"
                      title="Renommer"
                      className="w-7 h-7 flex items-center justify-center rounded-lg text-slate-500 hover:text-sky-700 hover:bg-sky-50"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await deleteNetworkConnection(conn.id);
                        await refreshData();
                      }}
                      aria-label="Supprimer serveur"
                      className="w-7 h-7 flex items-center justify-center rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
                );
              })}
            </div>
          </section>
        ) : activeTab === 'audition' ? (
          <AuditionTab
            audioFiles={(() => {
              const baseAudio = files.filter(
                (f) => !f.trashed && f.kind === 'audio' && !isCrucialDeviceOrSystemFile(f)
              );
              if (importedDesktopAudio.length === 0) return baseAudio;
              const seenIds = new Set(baseAudio.map((f) => f.id));
              const seenPaths = new Set(
                baseAudio
                  .map((f) => f.devicePath?.replace(/\\/g, '/').toLowerCase())
                  .filter((p): p is string => Boolean(p))
              );
              const extras = importedDesktopAudio.filter((f) => {
                if (f.trashed || isCrucialDeviceOrSystemFile(f)) return false;
                if (seenIds.has(f.id)) return false;
                const normPath = f.devicePath?.replace(/\\/g, '/').toLowerCase();
                if (normPath && seenPaths.has(normPath)) return false;
                return true;
              });
              return [...extras, ...baseAudio];
            })()}
            folders={files.filter((f) => !f.trashed && f.kind === 'folder')}
            favoriteServers={networks}
            initialEntry={auditionEntry}
            onClearInitialEntry={handleClearAuditionEntry}
            onNotify={notify}
            onRefreshLibrary={async () => {
              await runDeviceSync({ silent: true, forceDesktopRefresh: true });
            }}
            onRegisterDesktopAudio={(entries) => {
              if (!entries || entries.length === 0) return;
              setImportedDesktopAudio((previous) => {
                const seen = new Set(
                  entries.map((e) =>
                    (e.devicePath || e.id).replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
                  )
                );
                return [
                  ...entries,
                  ...previous.filter(
                    (p) =>
                      !seen.has(
                        (p.devicePath || p.id).replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
                      )
                  ),
                ];
              });
            }}
            onLibraryEntryUpdated={(previousId, updated) => {
              const normUpdatedPath = updated.devicePath?.replace(/\\/g, '/').toLowerCase();
              setImportedDesktopAudio((previous) => {
                let changed = false;
                const next = previous.map((entry) => {
                  const normEntryPath = entry.devicePath?.replace(/\\/g, '/').toLowerCase();
                  const matches =
                    entry.id === previousId ||
                    entry.id === updated.id ||
                    (Boolean(normUpdatedPath) && normEntryPath === normUpdatedPath);
                  if (!matches) return entry;
                  changed = true;
                  return { ...entry, ...updated };
                });
                return changed ? next : previous;
              });
              const currentDrive = desktopDriveStateRef.current;
              if (currentDrive && updated.devicePath) {
                const normDir = currentDrive.currentPath
                  .replace(/\\/g, '/')
                  .replace(/\/+$/, '')
                  .toLowerCase();
                const normFile = updated.devicePath.replace(/\\/g, '/').toLowerCase();
                const lastSlash = normFile.lastIndexOf('/');
                const parentDir = lastSlash >= 0 ? normFile.slice(0, lastSlash) : '';
                if (normDir && parentDir === normDir) {
                  const refreshPath = currentDrive.currentPath;
                  void listDesktopDirectory(refreshPath)
                    .then((listing) => {
                      setDesktopDriveState((prev) =>
                        prev &&
                        prev.currentPath.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase() ===
                          normDir
                          ? {
                              ...prev,
                              currentPath: listing.path,
                              parentPath: listing.parentPath,
                              items: listing.items,
                              loading: false,
                              error: null,
                            }
                          : prev
                      );
                    })
                    .catch(() => {});
                }
              }
            }}
            onDeleteLibraryFile={async (entry) => {
              await permanentlyDeleteMultipleFiles([entry.id], { syncToDevice: true });
              const normTargetPath = entry.devicePath
                ?.replace(/\\/g, '/')
                .replace(/\/+$/, '')
                .toLowerCase();
              setImportedDesktopAudio((previous) =>
                previous.filter((p) => {
                  if (p.id === entry.id) return false;
                  if (normTargetPath && p.devicePath) {
                    const normP = p.devicePath
                      .replace(/\\/g, '/')
                      .replace(/\/+$/, '')
                      .toLowerCase();
                    if (normP === normTargetPath) return false;
                  }
                  return true;
                })
              );
              await refreshData();
            }}
            onImportToLibrary={async (selectedFiles) => {
              let lastSaved: FileEntry | null = null;
              let didCreateNew = false;
              const isDesktop =
                isElectronDesktop() || (await probeDesktopBridgeAvailability());
              const importedDesktopBatch: FileEntry[] = [];
              const hasRealBacking = (f: FileEntry) =>
                Boolean(
                  (f.source === 'desktop-device' && f.devicePath) ||
                    (f.id.startsWith('desktop-fs::') && f.devicePath) ||
                    (f.source === 'android-device' && (f.devicePath || f.deviceUri)) ||
                    (f.id.startsWith('mobile-fs::') && (f.devicePath || f.deviceUri)) ||
                    (f.source === 'folder-sync' && f.syncRootId && f.relativePath)
                );

              for (const file of selectedFiles) {
                if (isDesktop) {
                  const nativePath =
                    typeof window !== 'undefined'
                      ? window.pivotDesktop?.getPathForFile?.(file) || ''
                      : '';
                  if (nativePath) {
                    const normNative = nativePath.replace(/\\/g, '/').toLowerCase();
                    const existingIndexed =
                      filesRef.current.find(
                        (f) =>
                          !f.trashed &&
                          f.devicePath &&
                          f.devicePath.replace(/\\/g, '/').toLowerCase() === normNative
                      ) ||
                      importedDesktopAudioRef.current.find(
                        (f) =>
                          !f.trashed &&
                          f.devicePath &&
                          f.devicePath.replace(/\\/g, '/').toLowerCase() === normNative
                      );
                    if (existingIndexed) {
                      lastSaved =
                        existingIndexed.kind === 'audio'
                          ? existingIndexed
                          : { ...existingIndexed, kind: 'audio' };
                      importedDesktopBatch.push(lastSaved);
                      continue;
                    }

                    const statted = await statDesktopPaths([nativePath]).catch(() => []);
                    const info = statted[0];
                    const nowTs = Date.now();
                    const parentDir = nativePath.replace(/[\\/][^\\/]+$/, '');
                    const parentFolderName =
                      parentDir.split(/[\\/]/).filter(Boolean).pop() || parentDir;
                    const desktopEntry: FileEntry = {
                      id: `desktop-fs::${nativePath}`,
                      name: info?.name || file.name,
                      parentId: ROOT_IDS.MUSIC,
                      kind: 'audio',
                      size: info?.size ?? file.size,
                      mimeType: info?.mimeType || file.type || 'audio/mpeg',
                      createdAt: info?.modifiedAt || file.lastModified || nowTs,
                      modifiedAt: info?.modifiedAt || file.lastModified || nowTs,
                      trashed: false,
                      source: 'desktop-device',
                      devicePath: nativePath,
                      parentFolderName,
                    };
                    importedDesktopBatch.push(desktopEntry);
                    lastSaved = desktopEntry;
                    continue;
                  }
                }

                const buf = new Uint8Array(await file.arrayBuffer());
                const normName = file.name.trim().toLowerCase();
                const candidates = [
                  ...importedDesktopAudioRef.current,
                  ...filesRef.current,
                ]
                  .filter(
                    (f) =>
                      !f.trashed &&
                      f.kind === 'audio' &&
                      f.name.trim().toLowerCase() === normName &&
                      f.size === buf.byteLength
                  )
                  .sort((a, b) => Number(hasRealBacking(b)) - Number(hasRealBacking(a)));

                let matched: FileEntry | null = null;
                for (const candidate of candidates) {
                  const existingBytes = await getFileBlob(candidate.id).catch(() => null);
                  if (!existingBytes) {
                    if (hasRealBacking(candidate)) {
                      matched = candidate;
                      break;
                    }
                    continue;
                  }
                  if (existingBytes.byteLength === buf.byteLength) {
                    const step =
                      buf.byteLength > 2 * 1024 * 1024
                        ? Math.max(1, Math.floor(buf.byteLength / 65536))
                        : 1;
                    let same =
                      buf.byteLength === 0 ||
                      existingBytes[buf.byteLength - 1] === buf[buf.byteLength - 1];
                    for (let i = 0; same && i < buf.byteLength; i += step) {
                      if (existingBytes[i] !== buf[i]) same = false;
                    }
                    if (same) {
                      matched = candidate;
                      break;
                    }
                  }
                }
                if (matched) {
                  lastSaved = matched;
                  continue;
                }
                // Zero-copy policy: never store an internal copy in Pivot's IndexedDB.
                notify(
                  `Mode sans copie actif : « ${file.name} » est ouvert sans copie interne.`
                );
                continue;
              }
              if (importedDesktopBatch.length > 0) {
                setImportedDesktopAudio((previous) => {
                  const seen = new Set(
                    importedDesktopBatch.map((e) =>
                      (e.devicePath || e.id).replace(/\\/g, '/').toLowerCase()
                    )
                  );
                  return [
                    ...importedDesktopBatch,
                    ...previous.filter(
                      (p) => !seen.has((p.devicePath || p.id).replace(/\\/g, '/').toLowerCase())
                    ),
                  ];
                });
              }
              if (didCreateNew) {
                await refreshData();
              }
              return lastSaved;
            }}
            onOpenNetwork={() => {
              setActiveTab('network');
              setBrowseView({ kind: 'home' });
            }}
          />
        ) : (
          <TailscaleTab onNotify={notify} />
        )}
      </main>

      {/* Modals */}
      {cleanerOpen && (
        <CleanerModal
          files={files}
          installedApps={installedApps}
          onRefreshInstalledApps={async () => {
            if (isElectronDesktop()) {
              const refreshed = await listInstalledDesktopApps(true).catch(
                () => [] as InstalledAppEntry[]
              );
              setInstalledApps(refreshed);
              return refreshed;
            }
            return installedApps;
          }}
          onClose={() => setCleanerOpen(false)}
          onCleaned={async () => {
            await refreshData();
            void runDeviceSync({ silent: true, forceDesktopRefresh: true });
          }}
          onRequestAllFilesAccess={async () => {
            await runDeviceSync({ requestPermission: true, openAllFilesSettings: true });
          }}
        />
      )}

      {deepUninstallApp && (
        <WindowsDeepUninstallModal
          app={deepUninstallApp}
          onClose={() => setDeepUninstallApp(null)}
          onUninstalled={async (message) => {
            if (message) notify(message);
            try {
              const refreshed = await listInstalledDesktopApps(true);
              setInstalledApps(refreshed);
            } catch {
              // Ignore refresh errors
            }
          }}
        />
      )}

      {networkModalOpen && (
        <NetworkModal
          initialProtocol={networkInitialProtocol}
          initialHost={networkInitialHost}
          initialName={networkInitialName}
          initialDiscoveredHosts={discoveredLanHosts}
          initialLocalIp={lanScanProgress?.localIp ?? null}
          initialScanComplete={
            lanScanProgress !== null &&
            lanScanProgress.scanned >= lanScanProgress.total &&
            !lanScanning
          }
          savedConnections={networks}
          onClose={() => setNetworkModalOpen(false)}
          onAddConnection={async (conn) => {
            await saveNetworkConnection(conn);
            await refreshData();
            notify(`${conn.name} ajouté.`);
            if (
              conn.protocol === 'Wi-Fi (LAN)' ||
              conn.protocol === 'WebDAV' ||
              conn.protocol === 'FTP' ||
              conn.protocol === 'SMB'
            ) {
              setActiveLanBrowser(conn);
            }
          }}
        />
      )}

      {activeLanBrowser && (
        <WifiLanBrowserModal
          connection={activeLanBrowser}
          allMobileFiles={files}
          allConnections={networks}
          discoveredLanHosts={discoveredLanHosts}
          lanScanning={lanScanning}
          onRefreshLanDiscovery={() => {
            lastAutoLanScanAtRef.current = Date.now();
            void runLocalWifiScan();
          }}
          cloudAccounts={cloudAccounts}
          onCloudAccountUpdated={(updated) => {
            const next = saveCloudAccount(updated);
            setCloudAccounts(next);
          }}
          onClose={() => setActiveLanBrowser(null)}
          onUpdateConnection={async (updated) => {
            let finalConn = updated;
            if (updated.id.startsWith('discovered-')) {
              const existingSaved = networks.find(
                (n) =>
                  n.host === updated.host &&
                  n.port === updated.port &&
                  n.protocol === updated.protocol
              );
              finalConn = {
                ...updated,
                id: existingSaved?.id || `net-${crypto.randomUUID()}`,
              };
            }
            setActiveLanBrowser(finalConn);
            await saveNetworkConnection(finalConn);
            await refreshData();
          }}
          onImportRemoteFile={async (name, bytes, mimeType) => {
            await saveNewFile({
              name,
              parentId: ROOT_IDS.DOWNLOADS,
              mimeType,
              data: bytes,
            });
            await refreshData();
            notify(`${name} téléchargé depuis le réseau Wi-Fi (aucune copie interne conservée).`);
          }}
          onEditRemoteFile={handleEditRemoteFile}
          onPreviewRemoteFile={handlePreviewRemoteFile}
          onMobileFilesChanged={refreshData}
          onRequestAllFilesAccess={async () => {
            await runDeviceSync({ requestPermission: true, openAllFilesSettings: true });
          }}
        />
      )}

      {cloudConnectOpen && (
        <CloudConnectModal
          initialProvider={cloudConnectProvider}
          reconnectAccount={cloudReconnectAccount}
          existingGoogleToken={googleToken}
          existingGoogleEmail={googleUser?.email || null}
          onClose={() => {
            setCloudConnectOpen(false);
            setCloudReconnectAccount(null);
          }}
          onSaveAccount={(acc) => {
            const next = saveCloudAccount(acc);
            setCloudAccounts(next);
            setCloudConnectOpen(false);
            setCloudReconnectAccount(null);
            setActiveCloudBrowser(acc);
            notify(`${acc.name} connecté.`);
          }}
        />
      )}

      {activeCloudBrowser && (
        <CloudBrowserModal
          account={activeCloudBrowser}
          allConnections={networks}
          allCloudAccounts={cloudAccounts}
          allMobileFiles={files}
          onClose={() => setActiveCloudBrowser(null)}
          onAccountUpdated={(updated) => {
            const next = saveCloudAccount(updated);
            setCloudAccounts(next);
            setActiveCloudBrowser(updated);
          }}
          onRequestReconnect={(acc) => {
            setCloudReconnectAccount(acc);
            setCloudConnectProvider(acc.provider);
            setCloudConnectOpen(true);
          }}
          onImportRemoteFile={async (name, bytes, mimeType) => {
            await saveNewFile({
              name,
              parentId: ROOT_IDS.DOWNLOADS,
              mimeType,
              data: bytes,
            });
            await refreshData();
            notify(`${name} téléchargé (aucune copie interne conservée).`);
          }}
          onMobileFilesChanged={refreshData}
          onRequestAllFilesAccess={async () => {
            await runDeviceSync({ requestPermission: true, openAllFilesSettings: true });
          }}
          onPreviewCloudFile={handlePreviewCloudFile}
        />
      )}

      {updateModalOpen && (
        <AppUpdateModal
          initialCheckResult={updateCheckResult}
          autoStart={updateModalAutoStart}
          onUpdateStateChange={(res) => setUpdateCheckResult(res)}
          onClose={() => {
            setUpdateModalOpen(false);
            setUpdateModalAutoStart(false);
          }}
        />
      )}

      {holdPreview && (
        <ErrorBoundary
          compact
          title="Aperçu rapide interrompu"
          onDismiss={() => setHoldPreview(null)}
        >
          <HoldPreviewOverlay
            entry={holdPreview.entry}
            bytes={holdPreview.bytes}
            onClose={() => {
              setHoldPreview(null);
              window.setTimeout(() => {
                holdTriggeredRef.current = false;
              }, 60);
            }}
          />
        </ErrorBoundary>
      )}

      {activePreview && (
        <ErrorBoundary
          compact
          title="Impossible de lire ce fichier"
          onDismiss={() => setActivePreview(null)}
        >
          <FilePreviewModal
            entry={activePreview.entry}
            bytes={activePreview.bytes}
            previewUrl={activePreview.previewUrl}
          onClose={() => {
            if (remoteEditSession?.syntheticId === activePreview.entry.id) {
              setRemoteEditSession(null);
            }
            if (desktopEditSession?.syntheticId === activePreview.entry.id) {
              setDesktopEditSession(null);
            }
            if (mobileFolderEditSession?.syntheticId === activePreview.entry.id) {
              setMobileFolderEditSession(null);
            }
            setActivePreview(null);
          }}
          onDownload={downloadOrShareFile}
          onDelete={
            activePreview.entry.id.startsWith('cloud-view::')
              ? undefined
              : async () => {
                  const id = activePreview.entry.id;
                  if (remoteEditSession?.syntheticId === id && remoteEditSession.item) {
                    await deleteRemoteItem(
                      remoteEditSession.connection,
                      remoteEditSession.item
                    );
                    notify(`« ${activePreview.entry.name} » supprimé du serveur.`);
                    return;
                  }
                  if (desktopEditSession?.syntheticId === id) {
                    await deleteDesktopPath(desktopEditSession.filePath, false);
                    if (
                      desktopDriveState &&
                      desktopDriveState.currentPath === desktopEditSession.dirPath
                    ) {
                      void openDesktopDrivePath(
                        desktopDriveState.drive,
                        desktopDriveState.currentPath
                      );
                    }
                    await refreshData();
                    notify(`« ${activePreview.entry.name} » supprimé.`);
                    return;
                  }
                  if (mobileFolderEditSession?.syntheticId === id) {
                    await handleDeleteMobileFolderItem({
                      name: mobileFolderEditSession.name,
                      path: mobileFolderEditSession.path,
                      uri: mobileFolderEditSession.uri,
                    });
                    return;
                  }
                  await handleDirectDelete([id]);
                }
          }
          onSaveBytes={
            activePreview.entry.id.startsWith('cloud-view::')
              ? undefined
              : async (id, newBytes) => {
            if (desktopEditSession && id === desktopEditSession.syntheticId) {
              await writeDesktopFileBytes(desktopEditSession.filePath, newBytes);
              const nowTs = Date.now();
              const updatedEntry: FileEntry = {
                ...activePreview.entry,
                size: newBytes.byteLength,
                modifiedAt: nowTs,
              };
              invalidateThumbnailCache(id);
              recordRecentActivity(updatedEntry);
              setActivePreview({
                entry: updatedEntry,
                bytes: newBytes,
                previewUrl: undefined,
              });
              if (desktopDriveState && desktopDriveState.currentPath === desktopEditSession.dirPath) {
                void openDesktopDrivePath(desktopDriveState.drive, desktopDriveState.currentPath);
              }
              notify(`Modifications enregistrées sur ${desktopEditSession.name}.`);
              return;
            }
            if (mobileFolderEditSession && id === mobileFolderEditSession.syntheticId) {
              const written = await writeMobileFileBytes({
                path: mobileFolderEditSession.path,
                uri: mobileFolderEditSession.uri,
                dirPath: mobileFolderEditSession.dirPath,
                name: mobileFolderEditSession.name,
                bytes: newBytes,
                overwriteOnly: true,
              });
              if (written && (written.saved === false || written.needsAllFilesAccess)) {
                throw new Error(
                  written.needsAllFilesAccess
                    ? 'Autorisation « Tous les fichiers » requise pour modifier le fichier source.'
                    : written.error || 'Impossible de modifier le fichier source sur cet appareil.'
                );
              }
              const updatedEntry: FileEntry = {
                ...activePreview.entry,
                devicePath: written?.path || mobileFolderEditSession.path,
                deviceUri: written?.uri || mobileFolderEditSession.uri,
                size: newBytes.byteLength,
                modifiedAt: written?.modifiedAt || Date.now(),
              };
              invalidateThumbnailCache(id);
              recordRecentActivity(updatedEntry);
              setActivePreview({
                entry: updatedEntry,
                bytes: newBytes,
                previewUrl: undefined,
              });
              if (mobileFolderState) {
                void openMobileFolderPath({
                  dirPath: mobileFolderState.listing.currentPath,
                  safTreeUri: mobileFolderState.safTreeUri,
                  documentId: mobileFolderState.documentId,
                  rootLabel: mobileFolderState.rootLabel,
                });
              }
              notify(`Modifications enregistrées sur ${mobileFolderEditSession.name}.`);
              return;
            }
            if (remoteEditSession && id === remoteEditSession.syntheticId) {
              await uploadWifiLanFile(
                remoteEditSession.connection,
                remoteEditSession.subPath,
                remoteEditSession.itemName,
                newBytes,
                remoteEditSession.mimeType
              );
              const updatedEntry: FileEntry = {
                ...activePreview.entry,
                size: newBytes.byteLength,
                modifiedAt: Date.now(),
              };
              invalidateThumbnailCache(id);
              setActivePreview({
                entry: updatedEntry,
                bytes: newBytes,
                previewUrl: undefined,
              });
              notify(`Modifications enregistrées sur ${remoteEditSession.connection.name}.`);
              return;
            }
            if (
              id === activePreview.entry.id &&
              (activePreview.entry.source === 'android-device' ||
                activePreview.entry.source === 'desktop-device' ||
                activePreview.entry.source === 'folder-sync')
            ) {
              const saved = await saveFileBytesToEntry(activePreview.entry, newBytes);
              if (saved.needsAllFilesAccess) {
                throw new Error(
                  'Autorisation d’accès complet aux fichiers requise pour modifier le fichier source.'
                );
              }
              if (saved.saved === false) {
                throw new Error(
                  saved.error || 'Impossible de modifier le fichier source sur cet appareil.'
                );
              }
              invalidateThumbnailCache(id);
              setActivePreview({
                entry: saved.entry,
                bytes: newBytes,
                previewUrl: undefined,
              });
              recordRecentActivity(saved.entry);
              await refreshData();
              notify(`Modifications enregistrées sur ${saved.entry.name}.`);
              return;
            }
            const updated = await updateFileBlob(id, newBytes);
            invalidateThumbnailCache(id);
            recordRecentActivity(updated || activePreview.entry);
            await refreshData();
            if (updated) {
              setActivePreview({ entry: updated, bytes: newBytes, previewUrl: undefined });
            }
                }
          }
          />
        </ErrorBoundary>
      )}

      {activePdf && (
        <PdfEditorModal
          entry={activePdf.entry}
          initialBytes={activePdf.bytes}
          savedSignatures={signatures}
          onClose={() => {
            if (remoteEditSession?.syntheticId === activePdf.entry.id) {
              setRemoteEditSession(null);
            }
            if (desktopEditSession?.syntheticId === activePdf.entry.id) {
              setDesktopEditSession(null);
            }
            if (mobileFolderEditSession?.syntheticId === activePdf.entry.id) {
              setMobileFolderEditSession(null);
            }
            setActivePdf(null);
          }}
          onDelete={
            activePdf.entry.id.startsWith('cloud-view::')
              ? undefined
              : async () => {
                  const id = activePdf.entry.id;
                  if (remoteEditSession?.syntheticId === id && remoteEditSession.item) {
                    await deleteRemoteItem(
                      remoteEditSession.connection,
                      remoteEditSession.item
                    );
                    notify(`« ${activePdf.entry.name} » supprimé du serveur.`);
                    return;
                  }
                  if (desktopEditSession?.syntheticId === id) {
                    await deleteDesktopPath(desktopEditSession.filePath, false);
                    if (
                      desktopDriveState &&
                      desktopDriveState.currentPath === desktopEditSession.dirPath
                    ) {
                      void openDesktopDrivePath(
                        desktopDriveState.drive,
                        desktopDriveState.currentPath
                      );
                    }
                    await refreshData();
                    notify(`« ${activePdf.entry.name} » supprimé.`);
                    return;
                  }
                  if (mobileFolderEditSession?.syntheticId === id) {
                    await handleDeleteMobileFolderItem({
                      name: mobileFolderEditSession.name,
                      path: mobileFolderEditSession.path,
                      uri: mobileFolderEditSession.uri,
                    });
                    return;
                  }
                  await handleDirectDelete([id]);
                }
          }
          onOverwritePdf={async (id, updatedBytes) => {
            if (desktopEditSession && id === desktopEditSession.syntheticId) {
              await writeDesktopFileBytes(desktopEditSession.filePath, updatedBytes);
              const updatedEntry: FileEntry = {
                ...activePdf.entry,
                size: updatedBytes.byteLength,
                modifiedAt: Date.now(),
              };
              invalidateThumbnailCache(id);
              recordRecentActivity(updatedEntry);
              setActivePdf({ entry: updatedEntry, bytes: updatedBytes });
              if (desktopDriveState && desktopDriveState.currentPath === desktopEditSession.dirPath) {
                void openDesktopDrivePath(desktopDriveState.drive, desktopDriveState.currentPath);
              }
              notify(`PDF enregistré directement sur le disque.`);
              return;
            }
            if (mobileFolderEditSession && id === mobileFolderEditSession.syntheticId) {
              const written = await writeMobileFileBytes({
                path: mobileFolderEditSession.path,
                uri: mobileFolderEditSession.uri,
                dirPath: mobileFolderEditSession.dirPath,
                name: mobileFolderEditSession.name,
                bytes: updatedBytes,
                overwriteOnly: true,
              });
              if (written && (written.saved === false || written.needsAllFilesAccess)) {
                throw new Error(
                  written.needsAllFilesAccess
                    ? 'Autorisation « Tous les fichiers » requise pour modifier le PDF source.'
                    : written.error || 'Impossible de modifier le PDF source sur cet appareil.'
                );
              }
              const updatedEntry: FileEntry = {
                ...activePdf.entry,
                devicePath: written?.path || mobileFolderEditSession.path,
                deviceUri: written?.uri || mobileFolderEditSession.uri,
                size: updatedBytes.byteLength,
                modifiedAt: written?.modifiedAt || Date.now(),
              };
              invalidateThumbnailCache(id);
              recordRecentActivity(updatedEntry);
              setActivePdf({ entry: updatedEntry, bytes: updatedBytes });
              if (mobileFolderState) {
                void openMobileFolderPath({
                  dirPath: mobileFolderState.listing.currentPath,
                  safTreeUri: mobileFolderState.safTreeUri,
                  documentId: mobileFolderState.documentId,
                  rootLabel: mobileFolderState.rootLabel,
                });
              }
              notify(`PDF enregistré directement sur le mobile.`);
              return;
            }
            if (remoteEditSession && id === remoteEditSession.syntheticId) {
              await uploadWifiLanFile(
                remoteEditSession.connection,
                remoteEditSession.subPath,
                remoteEditSession.itemName,
                updatedBytes,
                'application/pdf'
              );
              const updatedEntry: FileEntry = {
                ...activePdf.entry,
                size: updatedBytes.byteLength,
                modifiedAt: Date.now(),
              };
              invalidateThumbnailCache(id);
              setActivePdf({ entry: updatedEntry, bytes: updatedBytes });
              notify(`PDF enregistré sur ${remoteEditSession.connection.name}.`);
              return;
            }
            if (
              id === activePdf.entry.id &&
              (activePdf.entry.source === 'android-device' ||
                activePdf.entry.source === 'desktop-device' ||
                activePdf.entry.source === 'folder-sync')
            ) {
              const saved = await saveFileBytesToEntry(activePdf.entry, updatedBytes);
              if (saved.needsAllFilesAccess) {
                throw new Error(
                  'Autorisation d’accès complet aux fichiers requise pour modifier le PDF source.'
                );
              }
              if (saved.saved === false) {
                throw new Error(
                  saved.error || 'Impossible de modifier le PDF source sur cet appareil.'
                );
              }
              invalidateThumbnailCache(id);
              recordRecentActivity(saved.entry);
              await refreshData();
              setActivePdf({ entry: saved.entry, bytes: updatedBytes });
              notify(`PDF enregistré directement sur ${saved.entry.name}.`);
              return;
            }
            const updated = await updateFileBlob(id, updatedBytes);
            invalidateThumbnailCache(id);
            recordRecentActivity(updated || activePdf.entry);
            await refreshData();
            if (updated) {
              setActivePdf({ entry: updated, bytes: updatedBytes });
            }
          }}
          onSaveAsNewPdf={async (name, parentId, bytes) => {
            const created = await saveNewFile({
              name,
              parentId,
              mimeType: 'application/pdf',
              kind: 'pdf',
              data: bytes,
            });
            await refreshData();
            setActivePdf({ entry: created, bytes });
          }}
          onExportPdf={async (name, bytes) => {
            await downloadOrShareFile({ ...activePdf.entry, name }, bytes);
          }}
          onSaveSignatureProfile={async (sig) => {
            await saveSignatureProfile(sig);
            await refreshData();
          }}
          onDeleteSignatureProfile={async (id) => {
            await deleteSignatureProfile(id);
            await refreshData();
          }}
        />
      )}

      {activeDoc && (
        <DocEditorModal
          target={activeDoc.target}
          initialHtml={activeDoc.initialHtml}
          hasGoogleToken={Boolean(googleToken || getGoogleAccessToken())}
          onClose={() => {
            if (
              activeDoc.target.source === 'local' &&
              remoteEditSession?.syntheticId === activeDoc.target.fileId
            ) {
              setRemoteEditSession(null);
            }
            if (
              activeDoc.target.source === 'local' &&
              desktopEditSession?.syntheticId === activeDoc.target.fileId
            ) {
              setDesktopEditSession(null);
            }
            if (
              activeDoc.target.source === 'local' &&
              mobileFolderEditSession?.syntheticId === activeDoc.target.fileId
            ) {
              setMobileFolderEditSession(null);
            }
            setActiveDoc(null);
          }}
          onDelete={
            activeDoc.target.source !== 'local' ||
            activeDoc.target.fileId.startsWith('cloud-view::')
              ? undefined
              : async () => {
                  const id =
                    activeDoc.target.source === 'local' ? activeDoc.target.fileId : '';
                  if (!id) return;
                  if (remoteEditSession?.syntheticId === id && remoteEditSession.item) {
                    await deleteRemoteItem(
                      remoteEditSession.connection,
                      remoteEditSession.item
                    );
                    notify(`« ${activeDoc.target.name} » supprimé du serveur.`);
                    return;
                  }
                  if (desktopEditSession?.syntheticId === id) {
                    await deleteDesktopPath(desktopEditSession.filePath, false);
                    if (
                      desktopDriveState &&
                      desktopDriveState.currentPath === desktopEditSession.dirPath
                    ) {
                      void openDesktopDrivePath(
                        desktopDriveState.drive,
                        desktopDriveState.currentPath
                      );
                    }
                    await refreshData();
                    notify(`« ${activeDoc.target.name} » supprimé.`);
                    return;
                  }
                  if (mobileFolderEditSession?.syntheticId === id) {
                    await handleDeleteMobileFolderItem({
                      name: mobileFolderEditSession.name,
                      path: mobileFolderEditSession.path,
                      uri: mobileFolderEditSession.uri,
                    });
                    return;
                  }
                  await handleDirectDelete([id]);
                }
          }
          onRequestGoogleSignIn={async () => {
            setActiveDoc(null);
            setActiveTab('local');
            setBrowseView({
              kind: 'category',
              category: 'google_docs',
              title: 'Google Docs',
            });
            notify('Connectez votre compte Google dans Google Docs.');
            return false;
          }}
          onSaveLocalDocx={async (fileId, name, parentId, bytes) => {
            if (fileId && desktopEditSession && fileId === desktopEditSession.syntheticId) {
              await writeDesktopFileBytes(desktopEditSession.filePath, bytes);
              invalidateThumbnailCache(fileId);
              recordRecentActivity({ id: fileId, devicePath: desktopEditSession.filePath });
              if (desktopDriveState && desktopDriveState.currentPath === desktopEditSession.dirPath) {
                void openDesktopDrivePath(desktopDriveState.drive, desktopDriveState.currentPath);
              }
              notify(`Document enregistré sur le disque.`);
              return;
            }
            if (fileId && mobileFolderEditSession && fileId === mobileFolderEditSession.syntheticId) {
              const written = await writeMobileFileBytes({
                path: mobileFolderEditSession.path,
                uri: mobileFolderEditSession.uri,
                dirPath: mobileFolderEditSession.dirPath,
                name: mobileFolderEditSession.name,
                bytes,
                overwriteOnly: true,
              });
              if (written && (written.saved === false || written.needsAllFilesAccess)) {
                throw new Error(
                  written.needsAllFilesAccess
                    ? 'Autorisation « Tous les fichiers » requise pour modifier le document source.'
                    : written.error || 'Impossible de modifier le document source sur cet appareil.'
                );
              }
              invalidateThumbnailCache(fileId);
              recordRecentActivity({
                id: fileId,
                devicePath: written?.path || mobileFolderEditSession.path,
                deviceUri: written?.uri || mobileFolderEditSession.uri,
              });
              if (mobileFolderState) {
                void openMobileFolderPath({
                  dirPath: mobileFolderState.listing.currentPath,
                  safTreeUri: mobileFolderState.safTreeUri,
                  documentId: mobileFolderState.documentId,
                  rootLabel: mobileFolderState.rootLabel,
                });
              }
              notify(`Document enregistré directement sur le mobile.`);
              return;
            }
            if (fileId && remoteEditSession && fileId === remoteEditSession.syntheticId) {
              await uploadWifiLanFile(
                remoteEditSession.connection,
                remoteEditSession.subPath,
                remoteEditSession.itemName,
                bytes,
                'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
              );
              invalidateThumbnailCache(fileId);
              notify(`Document enregistré sur ${remoteEditSession.connection.name}.`);
              return;
            }
            if (fileId) {
              const updated = await updateFileBlob(fileId, bytes, name);
              invalidateThumbnailCache(fileId);
              recordRecentActivity(updated || { id: fileId });
              await refreshData();
              if (updated) {
                setActiveDoc((prev) =>
                  prev
                    ? {
                        ...prev,
                        target: {
                          source: 'local',
                          fileId: updated.id,
                          name: updated.name,
                          parentId: updated.parentId || ROOT_IDS.DOCUMENTS,
                        },
                      }
                    : null
                );
              }
            } else {
              const created = await saveNewFile({
                name,
                parentId,
                mimeType:
                  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
                kind: 'word',
                data: bytes,
              });
              await refreshData();
              return created.id;
            }
          }}
          onSaveGoogleDoc={async (documentId, html) => {
            const tok = googleToken || getGoogleAccessToken();
            if (!tok) throw new Error('Connexion Google requise.');
            await saveGoogleDocContent(documentId, html, tok);
            await loadDriveDocs(tok);
          }}
          onUploadToGoogleDrive={async (title, docxBytes) => {
            const tok = googleToken || getGoogleAccessToken();
            if (!tok) throw new Error('Connexion Google requise.');
            await uploadDocxToGoogleDrive(title, docxBytes, tok);
            await loadDriveDocs(tok);
          }}
          onExportDocx={async (name, bytes) => {
            await downloadOrShareFile(
              {
                id: 'export-docx',
                name,
                parentId: ROOT_IDS.DOCUMENTS,
                kind: 'word',
                size: bytes.byteLength,
                mimeType:
                  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
                createdAt: Date.now(),
                modifiedAt: Date.now(),
                trashed: false,
              },
              bytes
            );
          }}
        />
      )}

      {clearImagesConfirmOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/55 p-0 backdrop-blur-sm sm:items-center sm:p-4"
          role="presentation"
        >
          <div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="clear-desktop-images-title"
            className="w-full space-y-4 rounded-t-3xl bg-white p-5 shadow-2xl sm:max-w-md sm:rounded-2xl"
          >
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-rose-50 text-rose-600">
                <Trash2 className="h-5 w-5" />
              </div>
              <div>
                <h3 id="clear-desktop-images-title" className="text-base font-semibold text-slate-900">
                  Vider Images de l’ordinateur ?
                </h3>
                <p className="mt-1 text-sm leading-5 text-slate-600">
                  {desktopImageEntries.length} fichier(s) image seront déplacés vers la
                  Corbeille Windows. Les images du stockage Pivot ne seront pas touchées.
                  Windows peut demander une autorisation administrateur si nécessaire.
                </p>
              </div>
            </div>
            <div className="flex gap-2.5">
              <button
                type="button"
                onClick={() => setClearImagesConfirmOpen(false)}
                className="h-11 flex-1 rounded-xl border border-slate-200 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                Annuler
              </button>
              <button
                type="button"
                onClick={() => void handleClearDesktopImages()}
                disabled={isClearingDesktopImages}
                className="h-11 flex-1 rounded-xl bg-rose-600 text-sm font-semibold text-white hover:bg-rose-700 disabled:opacity-60"
              >
                Déplacer vers la Corbeille
              </button>
            </div>
          </div>
        </div>
      )}

      {promptDialog && (
        <div className="fixed inset-0 z-50 bg-slate-950/55 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="w-full sm:max-w-sm bg-white rounded-t-3xl sm:rounded-2xl shadow-2xl p-5 space-y-4">
            <h3 className="text-base font-semibold text-slate-900">
              {promptDialog.title}
            </h3>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                const fn = promptDialog.onConfirm;
                const val = promptInput;
                if (typeof document !== 'undefined') {
                  (document.activeElement as HTMLElement | null)?.blur?.();
                }
                setPromptDialog(null);
                try {
                  await fn(val);
                } catch (err) {
                  notify(
                    err instanceof Error && err.message
                      ? err.message
                      : 'Opération impossible.'
                  );
                }
              }}
              className="space-y-4"
            >
              <input
                ref={promptInputRef}
                type="text"
                enterKeyHint="done"
                autoComplete="off"
                autoCorrect="off"
                spellCheck={false}
                value={promptInput}
                onChange={(e) => setPromptInput(e.target.value)}
                placeholder={promptDialog.placeholder}
                className="w-full h-11 px-3.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-sky-500"
              />
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setPromptDialog(null)}
                  className="flex-1 h-11 rounded-xl border border-slate-200 text-slate-700 text-sm font-medium hover:bg-slate-50"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  className="flex-1 h-11 rounded-xl bg-sky-600 text-white text-sm font-semibold hover:bg-sky-700"
                >
                  {promptDialog.confirmLabel}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {moveModalItems && moveModalItems.length > 0 && (
        <MoveFilesModal
          itemsToMove={moveModalItems}
          allFiles={files}
          networks={networks}
          discoveredLanHosts={discoveredLanHosts}
          lanScanning={lanScanning}
          onRefreshLanDiscovery={() => {
            lastAutoLanScanAtRef.current = Date.now();
            void runLocalWifiScan();
          }}
          cloudAccounts={cloudAccounts}
          defaultTab={moveModalDefaultTab}
          defaultMode={moveModalDefaultMode}
          defaultDeleteSource={moveModalDefaultMode === 'move'}
          initialDesktopPath={desktopDriveState?.currentPath}
          initialMobilePath={
            !mobileFolderState?.safTreeUri
              ? mobileFolderState?.listing.currentPath
              : undefined
          }
          confirmVerb={moveModalDefaultMode === 'move' ? 'Déplacer' : 'Copier'}
          allowDeleteSourceToggle={true}
          onCloudAccountUpdated={handleCloudAccountRefresh}
          onClose={() => {
            setMoveModalItems(null);
            setMoveModalDefaultTab(undefined);
            setMoveModalDefaultMode('copy');
          }}
          onConfirmMove={handleConfirmMove}
          onRequestAllFilesAccess={async () => {
            await runDeviceSync({ requestPermission: true, openAllFilesSettings: true });
          }}
          onFolderCreated={refreshData}
        />
      )}

      {selectedIds.size > 0 && (
        <div className="fixed bottom-[max(0.75rem,env(safe-area-inset-bottom))] sm:bottom-4 left-1/2 -translate-x-1/2 z-40 w-[calc(100%-1rem)] sm:w-[calc(100%-2rem)] max-w-2xl bg-slate-900/95 backdrop-blur-md text-white rounded-2xl shadow-2xl border border-white/10 p-3 sm:px-4 sm:py-3 space-y-2.5">
          <div className="flex items-center justify-between gap-2 pb-2 border-b border-white/10">
            <p className="text-xs sm:text-sm font-semibold tabular-nums truncate">
              {selectedIds.size} élément{selectedIds.size > 1 ? 's' : ''} sélectionné
              {selectedIds.size > 1 ? 's' : ''}
            </p>
            <div className="flex items-center gap-1.5 shrink-0">
              {isElectronDesktop() && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      const chosen = files.filter((f) => selectedIds.has(f.id));
                      handleCopyOrCutPivotItems(chosen, 'copy');
                    }}
                    title="Copier dans le presse-papiers"
                    className="h-8 px-2.5 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-medium flex items-center gap-1 whitespace-nowrap transition-colors"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Presse-papiers</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const chosen = files.filter((f) => selectedIds.has(f.id));
                      handleCopyOrCutPivotItems(chosen, 'cut');
                    }}
                    title="Couper dans le presse-papiers"
                    className="h-8 px-2.5 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-medium flex items-center gap-1 whitespace-nowrap transition-colors"
                  >
                    <Scissors className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Couper</span>
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={clearSelection}
                className="h-8 px-3 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-medium whitespace-nowrap transition-colors"
              >
                Annuler
              </button>
            </div>
          </div>
          <div className="grid grid-cols-2 sm:flex sm:flex-wrap sm:items-center sm:justify-end gap-2 w-full">
            {(() => {
              const selectedAudioEntries = files.filter(
                (f) =>
                  selectedIds.has(f.id) &&
                  isSelectableAudioEntry(f) &&
                  !isCrucialDeviceOrSystemFile(f)
              );
              if (selectedAudioEntries.length === 0) return null;
              return (
                <>
                  <button
                    type="button"
                    onClick={() => openAudioEntriesInEditor(selectedAudioEntries)}
                    className="h-10 sm:h-9 px-3 rounded-xl bg-teal-600 hover:bg-teal-500 active:scale-[0.98] text-white text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap transition-all"
                  >
                    <Music className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      Audio Edit
                      {selectedAudioEntries.length > 1 ? ` (${selectedAudioEntries.length})` : ''}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => openAudioEntryInAudition(selectedAudioEntries[0])}
                    className="h-10 sm:h-9 px-3 rounded-xl bg-[#0B3B2B] hover:bg-[#0F4E39] border border-[#0DF29E]/40 active:scale-[0.98] text-[#0DF29E] text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap transition-all"
                  >
                    <AudioWaveform className="w-3.5 h-3.5 shrink-0" />
                    <span>Audition</span>
                  </button>
                </>
              );
            })()}
            <button
              type="button"
              onClick={() => {
                const chosen = files.filter((f) => selectedIds.has(f.id));
                handleOpenMoveModal(chosen, undefined, 'copy');
              }}
              className="h-10 sm:h-9 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 active:scale-[0.98] text-white text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap transition-all"
            >
              <Copy className="w-3.5 h-3.5 shrink-0" />
              <span>Copier</span>
            </button>
            <button
              type="button"
              onClick={() => {
                const chosen = files.filter((f) => selectedIds.has(f.id));
                handleOpenMoveModal(chosen, undefined, 'move');
              }}
              className="h-10 sm:h-9 px-3 rounded-xl bg-sky-600 hover:bg-sky-500 active:scale-[0.98] text-white text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap transition-all"
            >
              <FolderInput className="w-3.5 h-3.5 shrink-0" />
              <span>Déplacer</span>
            </button>
            <button
              type="button"
              onClick={() => {
                const chosen = files.filter((f) => selectedIds.has(f.id));
                handleOpenMoveModal(chosen, 'servers', 'copy');
              }}
              className="h-10 sm:h-9 px-3 rounded-xl bg-indigo-600 hover:bg-indigo-500 active:scale-[0.98] text-white text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap transition-all"
            >
              <Server className="w-3.5 h-3.5 shrink-0" />
              <span>Serveur / Cloud</span>
            </button>
            {(() => {
              if (selectedIds.size !== 1) return null;
              const singleEntry = files.find((f) => selectedIds.has(f.id));
              if (!singleEntry || singleEntry.isSystem || singleEntry.trashed) return null;
              return (
                <button
                  type="button"
                  onClick={() => {
                    clearSelection();
                    handleRenameEntry(singleEntry);
                  }}
                  className="col-span-2 sm:col-span-1 h-10 sm:h-9 px-3 rounded-xl bg-amber-600 hover:bg-amber-500 active:scale-[0.98] text-white text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap transition-all"
                >
                  <Pencil className="w-3.5 h-3.5 shrink-0" />
                  <span>Renommer</span>
                </button>
              );
            })()}
            <button
              type="button"
              onClick={() => void handleDirectDelete(Array.from(selectedIds))}
              className="h-10 sm:h-9 px-3 rounded-xl bg-rose-600 hover:bg-rose-500 active:scale-[0.98] text-white text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap transition-all"
            >
              <Trash2 className="w-3.5 h-3.5 shrink-0" />
              <span>Supprimer</span>
            </button>
          </div>
        </div>
      )}

      {isDesktopDriveView && desktopDriveState && selectedDesktopPaths.size > 0 && (
        <div className="fixed bottom-[max(0.75rem,env(safe-area-inset-bottom))] sm:bottom-4 left-1/2 -translate-x-1/2 z-40 w-[calc(100%-1rem)] sm:w-[calc(100%-2rem)] max-w-3xl bg-slate-900/95 backdrop-blur-md text-white rounded-2xl shadow-2xl border border-white/10 p-3 sm:px-4 sm:py-3 space-y-2.5">
          <div className="flex items-center justify-between gap-2 pb-2 border-b border-white/10">
            <p className="text-xs sm:text-sm font-semibold tabular-nums truncate">
              {selectedDesktopPaths.size} sélectionné{selectedDesktopPaths.size > 1 ? 's' : ''}
            </p>
            <button
              type="button"
              onClick={clearSelection}
              className="h-8 px-3 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-medium whitespace-nowrap shrink-0 transition-colors"
            >
              Annuler
            </button>
          </div>
          <div className="grid grid-cols-2 sm:flex sm:flex-wrap sm:items-center sm:justify-end gap-2 w-full">
            {(() => {
              const chosenAudio = sortedDesktopItems
                .filter(
                  (i) =>
                    selectedDesktopPaths.has(i.path) &&
                    !i.isDirectory &&
                    (detectKindFromFilename(i.name, i.mimeType) === 'audio' ||
                      /\.(mp3|wav|flac|m4a|aac|ogg|opus|wma|aiff?|alac)$/i.test(i.name))
                )
                .map(desktopItemToEntry);
              if (chosenAudio.length === 0) return null;
              return (
                <>
                  <button
                    type="button"
                    onClick={() => openAudioEntriesInEditor(chosenAudio)}
                    className="h-10 sm:h-9 px-3 rounded-xl bg-teal-600 hover:bg-teal-500 active:scale-[0.98] text-white text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap transition-all"
                  >
                    <Music className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      Audio Edit
                      {chosenAudio.length > 1 ? ` (${chosenAudio.length})` : ''}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => openAudioEntryInAudition(chosenAudio[0])}
                    className="h-10 sm:h-9 px-3 rounded-xl bg-[#0B3B2B] hover:bg-[#0F4E39] border border-[#0DF29E]/40 active:scale-[0.98] text-[#0DF29E] text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap transition-all"
                  >
                    <AudioWaveform className="w-3.5 h-3.5 shrink-0" />
                    <span>Audition</span>
                  </button>
                </>
              );
            })()}
            <button
              type="button"
              onClick={() => {
                const chosen = sortedDesktopItems.filter((i) =>
                  selectedDesktopPaths.has(i.path)
                );
                handleCopyOrCutDesktopItems(chosen, 'copy');
              }}
              className="h-10 sm:h-9 px-3 rounded-xl bg-white/10 hover:bg-white/20 active:scale-[0.98] text-white text-xs font-medium flex items-center justify-center gap-1.5 whitespace-nowrap transition-all"
            >
              <Copy className="w-3.5 h-3.5 shrink-0" />
              <span>Copier</span>
            </button>
            <button
              type="button"
              onClick={() => {
                const chosen = sortedDesktopItems.filter((i) =>
                  selectedDesktopPaths.has(i.path)
                );
                handleCopyOrCutDesktopItems(chosen, 'cut');
              }}
              className="h-10 sm:h-9 px-3 rounded-xl bg-white/10 hover:bg-white/20 active:scale-[0.98] text-white text-xs font-medium flex items-center justify-center gap-1.5 whitespace-nowrap transition-all"
            >
              <Scissors className="w-3.5 h-3.5 shrink-0" />
              <span>Couper</span>
            </button>
            <button
              type="button"
              onClick={() => {
                const chosen = sortedDesktopItems
                  .filter((i) => selectedDesktopPaths.has(i.path))
                  .map(desktopItemToEntry);
                handleOpenMoveModal(chosen, undefined, 'copy');
              }}
              className="h-10 sm:h-9 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 active:scale-[0.98] text-white text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap transition-all"
            >
              <Copy className="w-3.5 h-3.5 shrink-0" />
              <span>Copier vers...</span>
            </button>
            <button
              type="button"
              onClick={() => {
                const chosen = sortedDesktopItems
                  .filter((i) => selectedDesktopPaths.has(i.path))
                  .map(desktopItemToEntry);
                handleOpenMoveModal(chosen, undefined, 'move');
              }}
              className="h-10 sm:h-9 px-3 rounded-xl bg-sky-600 hover:bg-sky-500 active:scale-[0.98] text-white text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap transition-all"
            >
              <FolderInput className="w-3.5 h-3.5 shrink-0" />
              <span>Déplacer vers...</span>
            </button>
            <button
              type="button"
              onClick={() => {
                const chosen = sortedDesktopItems
                  .filter((i) => selectedDesktopPaths.has(i.path))
                  .map(desktopItemToEntry);
                handleOpenMoveModal(chosen, 'servers', 'copy');
              }}
              className="h-10 sm:h-9 px-3 rounded-xl bg-indigo-600 hover:bg-indigo-500 active:scale-[0.98] text-white text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap transition-all"
            >
              <Server className="w-3.5 h-3.5 shrink-0" />
              <span>Serveur / Cloud</span>
            </button>
            {(() => {
              if (selectedDesktopPaths.size !== 1) return null;
              const singleDesktopItem = sortedDesktopItems.find((i) =>
                selectedDesktopPaths.has(i.path)
              );
              if (!singleDesktopItem) return null;
              return (
                <button
                  type="button"
                  onClick={() => {
                    clearSelection();
                    handleRenameDesktopItem(singleDesktopItem);
                  }}
                  className="col-span-2 sm:col-span-1 h-10 sm:h-9 px-3 rounded-xl bg-amber-600 hover:bg-amber-500 active:scale-[0.98] text-white text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap transition-all"
                >
                  <Pencil className="w-3.5 h-3.5 shrink-0" />
                  <span>Renommer</span>
                </button>
              );
            })()}
            <button
              type="button"
              onClick={() =>
                void handleBatchDeleteDesktop(Array.from(selectedDesktopPaths))
              }
              className="h-10 sm:h-9 px-3 rounded-xl bg-rose-600 hover:bg-rose-500 active:scale-[0.98] text-white text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap transition-all"
            >
              <Trash2 className="w-3.5 h-3.5 shrink-0" />
              <span>Supprimer</span>
            </button>
          </div>
        </div>
      )}

      {isMobileFolderView && mobileFolderState && selectedMobileKeys.size > 0 && (() => {
        const buildChosenMobileEntries = () => {
          const chosen: FileEntry[] = [];
          for (const key of selectedMobileKeys) {
            if (key.startsWith('mobile-dir::')) {
              const dirKey = key.slice('mobile-dir::'.length);
              const dir = mobileFolderState.listing.directories.find(
                (d) => (d.path || d.documentId) === dirKey
              );
              if (dir) {
                chosen.push({
                  id: key,
                  name: dir.name,
                  parentId: null,
                  kind: 'folder',
                  size: 0,
                  mimeType: 'inode/directory',
                  createdAt: Date.now(),
                  modifiedAt: Date.now(),
                  trashed: false,
                  devicePath: dir.path,
                  deviceUri: dir.uri,
                  safTreeUri: dir.safTreeUri || mobileFolderState.safTreeUri,
                  documentId: dir.documentId,
                });
              }
            } else if (key.startsWith('mobile-fs::')) {
              const fileKey = key.slice('mobile-fs::'.length);
              const file = mobileFolderState.listing.files.find(
                (f) => (f.path || f.uri) === fileKey
              );
              if (file) {
                chosen.push({
                  id: key,
                  name: file.name,
                  parentId: ROOT_IDS.DOCUMENTS,
                  kind: detectKindFromFilename(file.name, file.mimeType),
                  size: file.size,
                  mimeType: file.mimeType,
                  createdAt: file.modifiedAt,
                  modifiedAt: file.modifiedAt,
                  trashed: false,
                  devicePath: file.path,
                  deviceUri: file.uri,
                  parentFolderName: file.parentFolder,
                });
              }
            }
          }
          return chosen;
        };
        return (
        <div className="fixed bottom-[max(0.75rem,env(safe-area-inset-bottom))] sm:bottom-4 left-1/2 -translate-x-1/2 z-40 w-[calc(100%-1rem)] sm:w-[calc(100%-2rem)] max-w-2xl bg-slate-900/95 backdrop-blur-md text-white rounded-2xl shadow-2xl border border-white/10 p-3 sm:px-4 sm:py-3 space-y-2.5">
          <div className="flex items-center justify-between gap-2 pb-2 border-b border-white/10">
            <p className="text-xs sm:text-sm font-semibold tabular-nums truncate">
              {selectedMobileKeys.size} élément{selectedMobileKeys.size > 1 ? 's' : ''} sélectionné
              {selectedMobileKeys.size > 1 ? 's' : ''}
            </p>
            <button
              type="button"
              onClick={clearSelection}
              className="h-8 px-3 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-medium whitespace-nowrap shrink-0 transition-colors"
            >
              Annuler
            </button>
          </div>
          <div className="grid grid-cols-2 sm:flex sm:flex-wrap sm:items-center sm:justify-end gap-2 w-full">
            {(() => {
              const chosenAudio = buildChosenMobileEntries().filter((entry) =>
                isSelectableAudioEntry(entry)
              );
              if (chosenAudio.length === 0) return null;
              return (
                <>
                  <button
                    type="button"
                    onClick={() => openAudioEntriesInEditor(chosenAudio)}
                    className="h-10 sm:h-9 px-3 rounded-xl bg-teal-600 hover:bg-teal-500 active:scale-[0.98] text-white text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap transition-all"
                  >
                    <Music className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      Audio Edit
                      {chosenAudio.length > 1 ? ` (${chosenAudio.length})` : ''}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => openAudioEntryInAudition(chosenAudio[0])}
                    className="h-10 sm:h-9 px-3 rounded-xl bg-[#0B3B2B] hover:bg-[#0F4E39] border border-[#0DF29E]/40 active:scale-[0.98] text-[#0DF29E] text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap transition-all"
                  >
                    <AudioWaveform className="w-3.5 h-3.5 shrink-0" />
                    <span>Audition</span>
                  </button>
                </>
              );
            })()}
            <button
              type="button"
              onClick={() => {
                handleCopyOrCutMobileItems(
                  buildChosenMobileEntries(),
                  'cut',
                  mobileFolderState.safTreeUri
                );
                clearSelection();
              }}
              className="h-10 sm:h-9 px-3 rounded-xl bg-white/10 hover:bg-white/20 active:scale-[0.98] text-white text-xs font-medium flex items-center justify-center gap-1.5 whitespace-nowrap transition-all"
            >
              <Scissors className="w-3.5 h-3.5 shrink-0" />
              <span>Couper</span>
            </button>
            <button
              type="button"
              onClick={() =>
                handleOpenMoveModal(buildChosenMobileEntries(), undefined, 'copy')
              }
              className="h-10 sm:h-9 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 active:scale-[0.98] text-white text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap transition-all"
            >
              <Copy className="w-3.5 h-3.5 shrink-0" />
              <span>Copier</span>
            </button>
            <button
              type="button"
              onClick={() =>
                handleOpenMoveModal(buildChosenMobileEntries(), undefined, 'move')
              }
              className="h-10 sm:h-9 px-3 rounded-xl bg-sky-600 hover:bg-sky-500 active:scale-[0.98] text-white text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap transition-all"
            >
              <FolderInput className="w-3.5 h-3.5 shrink-0" />
              <span>Déplacer</span>
            </button>
            <button
              type="button"
              onClick={() =>
                handleOpenMoveModal(buildChosenMobileEntries(), 'servers', 'copy')
              }
              className="h-10 sm:h-9 px-3 rounded-xl bg-indigo-600 hover:bg-indigo-500 active:scale-[0.98] text-white text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap transition-all"
            >
              <Server className="w-3.5 h-3.5 shrink-0" />
              <span>Serveur / Cloud</span>
            </button>
            {(() => {
              if (selectedMobileKeys.size !== 1 || mobileFolderState.safTreeUri) return null;
              const singleMobileEntry = buildChosenMobileEntries()[0];
              if (!singleMobileEntry) return null;
              return (
                <button
                  type="button"
                  onClick={() => {
                    clearSelection();
                    handleRenameMobileFolderItem({
                      name: singleMobileEntry.name || '',
                      path: singleMobileEntry.devicePath,
                      uri: singleMobileEntry.deviceUri,
                    });
                  }}
                  className="col-span-2 sm:col-span-1 h-10 sm:h-9 px-3 rounded-xl bg-amber-600 hover:bg-amber-500 active:scale-[0.98] text-white text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap transition-all"
                >
                  <Pencil className="w-3.5 h-3.5 shrink-0" />
                  <span>Renommer</span>
                </button>
              );
            })()}
            <button
              type="button"
              onClick={() =>
                void handleBatchDeleteMobile(Array.from(selectedMobileKeys))
              }
              className="h-10 sm:h-9 px-3 rounded-xl bg-rose-600 hover:bg-rose-500 active:scale-[0.98] text-white text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap transition-all"
            >
              <Trash2 className="w-3.5 h-3.5 shrink-0" />
              <span>Supprimer</span>
            </button>
          </div>
        </div>
        );
      })()}

      {contextMenuState && (
        <div
          data-pivot-context-menu="true"
          style={{ left: contextMenuState.x, top: contextMenuState.y }}
          className="fixed z-[70] w-60 rounded-2xl bg-white/98 backdrop-blur-md border border-slate-200/90 shadow-2xl py-1.5 text-xs text-slate-800 select-none"
        >
          {contextMenuState.target.kind === 'desktop-item' && (() => {
            const { item, items } = contextMenuState.target;
            const single = items.length === 1;
            const labelCount = items.length > 1 ? ` (${items.length})` : '';
            return (
              <>
                <div className="px-3 py-1.5 border-b border-slate-100 text-[11px] font-semibold text-slate-500 truncate">
                  {single ? item.name : `${items.length} éléments sélectionnés`}
                </div>
                {single && (
                  <button
                    type="button"
                    onClick={() => {
                      setContextMenuState(null);
                      void handleOpenDesktopFsItem(item);
                    }}
                    className="w-full px-3 py-2 text-left hover:bg-sky-50 hover:text-sky-700 flex items-center gap-2.5 font-medium"
                  >
                    <ExternalLink className="w-3.5 h-3.5 text-slate-500" />
                    <span>Ouvrir</span>
                  </button>
                )}
                {(() => {
                  const audioItems = items.filter(
                    (it) =>
                      !it.isDirectory &&
                      detectKindFromFilename(it.name, it.mimeType) === 'audio'
                  );
                  if (audioItems.length === 0) return null;
                  return (
                    <button
                      type="button"
                      onClick={() => {
                        setContextMenuState(null);
                        openAudioEntriesInEditor(audioItems.map(desktopItemToEntry));
                      }}
                      className="w-full px-3 py-2 text-left hover:bg-teal-50 hover:text-teal-700 flex items-center gap-2.5 font-semibold text-teal-700"
                    >
                      <Music className="w-3.5 h-3.5" />
                      <span>
                        Éditer tags audio
                        {audioItems.length > 1 ? ` (${audioItems.length})` : ''}
                      </span>
                    </button>
                  );
                })()}
                <button
                  type="button"
                  onClick={() => {
                    setContextMenuState(null);
                    handleCopyOrCutDesktopItems(items, 'copy');
                  }}
                  className="w-full px-3 py-2 text-left hover:bg-sky-50 hover:text-sky-700 flex items-center gap-2.5 font-medium"
                >
                  <Copy className="w-3.5 h-3.5 text-slate-500" />
                  <span>Copier{labelCount}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setContextMenuState(null);
                    handleCopyOrCutDesktopItems(items, 'cut');
                  }}
                  className="w-full px-3 py-2 text-left hover:bg-sky-50 hover:text-sky-700 flex items-center gap-2.5 font-medium"
                >
                  <Scissors className="w-3.5 h-3.5 text-slate-500" />
                  <span>Couper / Déplacer{labelCount}</span>
                </button>
                {single && item.isDirectory && clipboardState && (
                  <button
                    type="button"
                    onClick={() => {
                      setContextMenuState(null);
                      void handlePasteClipboard({
                        kind: 'desktop',
                        dirPath: item.path,
                        driveLabel: item.name,
                      });
                    }}
                    className="w-full px-3 py-2 text-left hover:bg-sky-50 hover:text-sky-700 flex items-center gap-2.5 font-medium"
                  >
                    <ClipboardPaste className="w-3.5 h-3.5 text-sky-600" />
                    <span className="truncate">Coller dans « {item.name} »</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setContextMenuState(null);
                    handleOpenMoveModal(items.map(desktopItemToEntry), undefined, 'copy');
                  }}
                  className="w-full px-3 py-2 text-left hover:bg-emerald-50 hover:text-emerald-700 flex items-center gap-2.5 font-medium"
                >
                  <Copy className="w-3.5 h-3.5 text-emerald-600" />
                  <span>Copier vers...</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setContextMenuState(null);
                    handleOpenMoveModal(items.map(desktopItemToEntry), undefined, 'move');
                  }}
                  className="w-full px-3 py-2 text-left hover:bg-sky-50 hover:text-sky-700 flex items-center gap-2.5 font-medium"
                >
                  <FolderInput className="w-3.5 h-3.5 text-sky-600" />
                  <span>Déplacer vers...</span>
                </button>
                {single && (
                  <button
                    type="button"
                    onClick={() => {
                      setContextMenuState(null);
                      handleRenameDesktopItem(item);
                    }}
                    className="w-full px-3 py-2 text-left hover:bg-slate-100 flex items-center gap-2.5 font-medium"
                  >
                    <Pencil className="w-3.5 h-3.5 text-slate-500" />
                    <span>Renommer</span>
                  </button>
                )}
                <div className="my-1 border-t border-slate-100" />
                <button
                  type="button"
                  onClick={() => {
                    setContextMenuState(null);
                    void handleBatchDeleteDesktop(items.map((i) => i.path));
                  }}
                  className="w-full px-3 py-2 text-left text-rose-600 hover:bg-rose-50 flex items-center gap-2.5 font-semibold"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Supprimer{labelCount}</span>
                </button>
              </>
            );
          })()}

          {contextMenuState.target.kind === 'desktop-bg' && desktopDriveState && (
            <>
              {clipboardState && (
                <button
                  type="button"
                  onClick={() => {
                    setContextMenuState(null);
                    void handlePasteClipboard();
                  }}
                  className="w-full px-3 py-2 text-left hover:bg-sky-50 hover:text-sky-700 flex items-center gap-2.5 font-semibold text-sky-700"
                >
                  <ClipboardPaste className="w-3.5 h-3.5" />
                  <span>Coller ici</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setContextMenuState(null);
                  handleCreateDesktopFolder();
                }}
                className="w-full px-3 py-2 text-left hover:bg-slate-100 flex items-center gap-2.5 font-medium"
              >
                <FolderPlus className="w-3.5 h-3.5 text-slate-500" />
                <span>Nouveau dossier</span>
              </button>
              {sortedDesktopItems.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setContextMenuState(null);
                    setDesktopSelectionMode(true);
                    setSelectedDesktopPaths(new Set(sortedDesktopItems.map((i) => i.path)));
                  }}
                  className="w-full px-3 py-2 text-left hover:bg-slate-100 flex items-center gap-2.5 font-medium"
                >
                  <CheckSquare className="w-3.5 h-3.5 text-slate-500" />
                  <span>Tout sélectionner</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setContextMenuState(null);
                  void openDesktopDrivePath(
                    desktopDriveState.drive,
                    desktopDriveState.currentPath
                  );
                }}
                className="w-full px-3 py-2 text-left hover:bg-slate-100 flex items-center gap-2.5 font-medium"
              >
                <RefreshCw className="w-3.5 h-3.5 text-slate-500" />
                <span>Actualiser</span>
              </button>
            </>
          )}

          {contextMenuState.target.kind === 'pivot-item' && (() => {
            const { entry, entries } = contextMenuState.target;
            const single = entries.length === 1;
            const labelCount = entries.length > 1 ? ` (${entries.length})` : '';
            return (
              <>
                <div className="px-3 py-1.5 border-b border-slate-100 text-[11px] font-semibold text-slate-500 truncate">
                  {single ? entry.name : `${entries.length} éléments sélectionnés`}
                </div>
                {entry.trashed ? (
                  <>
                    <button
                      type="button"
                      onClick={async () => {
                        setContextMenuState(null);
                        for (const item of entries) await restoreFileEntry(item.id);
                        clearSelection();
                        await refreshData();
                        notify('Restauré.');
                      }}
                      className="w-full px-3 py-2 text-left text-emerald-700 hover:bg-emerald-50 flex items-center gap-2.5 font-semibold"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Restaurer{labelCount}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setContextMenuState(null);
                        void handleDirectDelete(entries.map((e) => e.id));
                      }}
                      className="w-full px-3 py-2 text-left text-rose-600 hover:bg-rose-50 flex items-center gap-2.5 font-semibold"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Supprimer définitivement{labelCount}</span>
                    </button>
                  </>
                ) : (
                  <>
                    {single && (
                      <button
                        type="button"
                        onClick={() => {
                          setContextMenuState(null);
                          void handleOpenFile(entry);
                        }}
                        className="w-full px-3 py-2 text-left hover:bg-sky-50 hover:text-sky-700 flex items-center gap-2.5 font-medium"
                      >
                        <ExternalLink className="w-3.5 h-3.5 text-slate-500" />
                        <span>Ouvrir</span>
                      </button>
                    )}
                    {(() => {
                      const audioEntries = entries.filter(
                        (it) => !it.trashed && it.kind === 'audio'
                      );
                      if (audioEntries.length === 0) return null;
                      return (
                        <button
                          type="button"
                          onClick={() => {
                            setContextMenuState(null);
                            openAudioEntriesInEditor(audioEntries);
                          }}
                          className="w-full px-3 py-2 text-left hover:bg-teal-50 hover:text-teal-700 flex items-center gap-2.5 font-semibold text-teal-700"
                        >
                          <Music className="w-3.5 h-3.5" />
                          <span>
                            Éditer tags audio
                            {audioEntries.length > 1 ? ` (${audioEntries.length})` : ''}
                          </span>
                        </button>
                      );
                    })()}
                    <button
                      type="button"
                      onClick={() => {
                        setContextMenuState(null);
                        handleCopyOrCutPivotItems(entries, 'copy');
                      }}
                      className="w-full px-3 py-2 text-left hover:bg-sky-50 hover:text-sky-700 flex items-center gap-2.5 font-medium"
                    >
                      <Copy className="w-3.5 h-3.5 text-slate-500" />
                      <span>Copier{labelCount}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setContextMenuState(null);
                        handleCopyOrCutPivotItems(entries, 'cut');
                      }}
                      className="w-full px-3 py-2 text-left hover:bg-sky-50 hover:text-sky-700 flex items-center gap-2.5 font-medium"
                    >
                      <Scissors className="w-3.5 h-3.5 text-slate-500" />
                      <span>Couper / Déplacer{labelCount}</span>
                    </button>
                    {single && entry.kind === 'folder' && clipboardState && (
                      <button
                        type="button"
                        onClick={() => {
                          setContextMenuState(null);
                          void handlePasteClipboard({ kind: 'pivot', folderId: entry.id });
                        }}
                        className="w-full px-3 py-2 text-left hover:bg-sky-50 hover:text-sky-700 flex items-center gap-2.5 font-medium"
                      >
                        <ClipboardPaste className="w-3.5 h-3.5 text-sky-600" />
                        <span className="truncate">Coller dans « {entry.name} »</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setContextMenuState(null);
                        handleOpenMoveModal(entries, undefined, 'copy');
                      }}
                      className="w-full px-3 py-2 text-left hover:bg-emerald-50 hover:text-emerald-700 flex items-center gap-2.5 font-medium"
                    >
                      <Copy className="w-3.5 h-3.5 text-emerald-600" />
                      <span>Copier vers...</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setContextMenuState(null);
                        handleOpenMoveModal(entries, undefined, 'move');
                      }}
                      className="w-full px-3 py-2 text-left hover:bg-sky-50 hover:text-sky-700 flex items-center gap-2.5 font-medium"
                    >
                      <FolderInput className="w-3.5 h-3.5 text-sky-600" />
                      <span>Déplacer vers...</span>
                    </button>
                    {single && (
                      <button
                        type="button"
                        onClick={() => {
                          setContextMenuState(null);
                          handleRenameEntry(entry);
                        }}
                        className="w-full px-3 py-2 text-left hover:bg-slate-100 flex items-center gap-2.5 font-medium"
                      >
                        <Pencil className="w-3.5 h-3.5 text-slate-500" />
                        <span>Renommer</span>
                      </button>
                    )}
                    <div className="my-1 border-t border-slate-100" />
                    <button
                      type="button"
                      onClick={() => {
                        setContextMenuState(null);
                        void handleDirectDelete(entries.map((e) => e.id));
                      }}
                      className="w-full px-3 py-2 text-left text-rose-600 hover:bg-rose-50 flex items-center gap-2.5 font-semibold"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Supprimer{labelCount}</span>
                    </button>
                  </>
                )}
              </>
            );
          })()}

          {contextMenuState.target.kind === 'pivot-bg' && (
            <>
              {clipboardState && (
                <button
                  type="button"
                  onClick={() => {
                    const folderId =
                      contextMenuState.target.kind === 'pivot-bg'
                        ? contextMenuState.target.folderId
                        : '';
                    setContextMenuState(null);
                    if (folderId) void handlePasteClipboard({ kind: 'pivot', folderId });
                  }}
                  className="w-full px-3 py-2 text-left hover:bg-sky-50 hover:text-sky-700 flex items-center gap-2.5 font-semibold text-sky-700"
                >
                  <ClipboardPaste className="w-3.5 h-3.5" />
                  <span>Coller ici</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setContextMenuState(null);
                  handleCreateFolder();
                }}
                className="w-full px-3 py-2 text-left hover:bg-slate-100 flex items-center gap-2.5 font-medium"
              >
                <FolderPlus className="w-3.5 h-3.5 text-slate-500" />
                <span>Nouveau dossier</span>
              </button>
              {displayedItems.some((i) => !i.isSystem) && (
                <button
                  type="button"
                  onClick={() => {
                    setContextMenuState(null);
                    setSelectionMode(true);
                    setSelectedIds(
                      new Set(displayedItems.filter((i) => !i.isSystem).map((i) => i.id))
                    );
                  }}
                  className="w-full px-3 py-2 text-left hover:bg-slate-100 flex items-center gap-2.5 font-medium"
                >
                  <CheckSquare className="w-3.5 h-3.5 text-slate-500" />
                  <span>Tout sélectionner</span>
                </button>
              )}
            </>
          )}

          {contextMenuState.target.kind === 'mobile-item' && (() => {
            const { entry, isDirectory, safTreeUri, rawDir, rawFile } = contextMenuState.target;
            return (
              <>
                <div className="px-3 py-1.5 border-b border-slate-100 text-[11px] font-semibold text-slate-500 truncate">
                  {entry.name}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setContextMenuState(null);
                    if (isDirectory && rawDir && mobileFolderState) {
                      void openMobileFolderPath({
                        dirPath: safTreeUri ? undefined : rawDir.path,
                        safTreeUri,
                        documentId: rawDir.documentId,
                        rootLabel: mobileFolderState.rootLabel,
                      });
                    } else if (rawFile) {
                      void handleOpenMobileFolderFile(rawFile);
                    }
                  }}
                  className="w-full px-3 py-2 text-left hover:bg-sky-50 hover:text-sky-700 flex items-center gap-2.5 font-medium"
                >
                  <ExternalLink className="w-3.5 h-3.5 text-slate-500" />
                  <span>Ouvrir</span>
                </button>
                {!isDirectory && isSelectableAudioEntry(entry) && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setContextMenuState(null);
                        setEditingAudioEntry(entry);
                        setActiveTab('audio_edit');
                        setBrowseView({ kind: 'home' });
                      }}
                      className="w-full px-3 py-2 text-left hover:bg-teal-50 hover:text-teal-700 flex items-center gap-2.5 font-semibold text-teal-700"
                    >
                      <Music className="w-3.5 h-3.5" />
                      <span>Audio Edit</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setContextMenuState(null);
                        openAudioEntryInAudition(entry);
                      }}
                      className="w-full px-3 py-2 text-left hover:bg-emerald-50 hover:text-emerald-700 flex items-center gap-2.5 font-semibold text-emerald-700"
                    >
                      <AudioWaveform className="w-3.5 h-3.5" />
                      <span>Audition</span>
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setContextMenuState(null);
                    handleCopyOrCutMobileItems([entry], 'copy', safTreeUri);
                  }}
                  className="w-full px-3 py-2 text-left hover:bg-sky-50 hover:text-sky-700 flex items-center gap-2.5 font-medium"
                >
                  <Copy className="w-3.5 h-3.5 text-slate-500" />
                  <span>Copier</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setContextMenuState(null);
                    handleCopyOrCutMobileItems([entry], 'cut', safTreeUri);
                  }}
                  className="w-full px-3 py-2 text-left hover:bg-sky-50 hover:text-sky-700 flex items-center gap-2.5 font-medium"
                >
                  <Scissors className="w-3.5 h-3.5 text-slate-500" />
                  <span>Couper / Déplacer</span>
                </button>
                {isDirectory &&
                  !safTreeUri &&
                  entry.devicePath &&
                  clipboardState &&
                  (clipboardState.sourceKind === 'mobile' ||
                    clipboardState.sourceKind === 'pivot') && (
                    <button
                      type="button"
                      onClick={() => {
                        setContextMenuState(null);
                        void handlePasteClipboard({
                          kind: 'mobile',
                          dirPath: entry.devicePath!,
                          folderName: entry.name,
                        });
                      }}
                      className="w-full px-3 py-2 text-left hover:bg-sky-50 hover:text-sky-700 flex items-center gap-2.5 font-medium"
                    >
                      <ClipboardPaste className="w-3.5 h-3.5 text-sky-600" />
                      <span className="truncate">Coller dans « {entry.name} »</span>
                    </button>
                  )}
                <button
                  type="button"
                  onClick={() => {
                    setContextMenuState(null);
                    handleOpenMoveModal([entry], undefined, 'copy');
                  }}
                  className="w-full px-3 py-2 text-left hover:bg-emerald-50 hover:text-emerald-700 flex items-center gap-2.5 font-medium"
                >
                  <Copy className="w-3.5 h-3.5 text-emerald-600" />
                  <span>Copier vers...</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setContextMenuState(null);
                    handleOpenMoveModal([entry], undefined, 'move');
                  }}
                  className="w-full px-3 py-2 text-left hover:bg-sky-50 hover:text-sky-700 flex items-center gap-2.5 font-medium"
                >
                  <FolderInput className="w-3.5 h-3.5 text-sky-600" />
                  <span>Déplacer vers...</span>
                </button>
                {!safTreeUri && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setContextMenuState(null);
                        handleRenameMobileFolderItem({
                          name: entry.name,
                          path: entry.devicePath,
                          uri: entry.deviceUri,
                        });
                      }}
                      className="w-full px-3 py-2 text-left hover:bg-slate-100 flex items-center gap-2.5 font-medium"
                    >
                      <Pencil className="w-3.5 h-3.5 text-slate-500" />
                      <span>Renommer</span>
                    </button>
                    <div className="my-1 border-t border-slate-100" />
                    <button
                      type="button"
                      onClick={() => {
                        setContextMenuState(null);
                        if (selectedMobileKeys.size > 1) {
                          void handleBatchDeleteMobile(Array.from(selectedMobileKeys));
                        } else {
                          void handleDeleteMobileFolderItem({
                            name: entry.name,
                            path: entry.devicePath,
                            uri: entry.deviceUri,
                          });
                        }
                      }}
                      className="w-full px-3 py-2 text-left text-rose-600 hover:bg-rose-50 flex items-center gap-2.5 font-semibold"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>
                        Supprimer
                        {selectedMobileKeys.size > 1 ? ` (${selectedMobileKeys.size})` : ''}
                      </span>
                    </button>
                  </>
                )}
              </>
            );
          })()}
        </div>
      )}

      <TransferConflictModal
        request={transferConflictRequest}
        onResolve={resolveTransferConflict}
      />

      <TransferProgressOverlay />

      {statusMessage && (
        <div
          className={`fixed left-1/2 -translate-x-1/2 z-50 bg-slate-900 text-white text-xs sm:text-sm font-medium px-4 py-2.5 rounded-xl shadow-xl max-w-[calc(100%-2rem)] text-center ${
            selectedIds.size > 0 ||
            selectedDesktopPaths.size > 0 ||
            selectedMobileKeys.size > 0
              ? 'bottom-44 sm:bottom-24'
              : 'bottom-5'
          }`}
        >
          {statusMessage}
        </div>
      )}
    </div>
  );
}
