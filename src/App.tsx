import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowUpDown,
  CheckSquare,
  Clock,
  Cloud,
  Download,
  DownloadCloud,
  ExternalLink,
  FilePlus2,
  FileText,
  FileVideo,
  FolderInput,
  FolderOpen,
  FolderPlus,
  Grid2x2,
  HardDrive,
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
  Server,
  Smartphone,
  Square,
  Trash2,
  Upload,
  Wifi,
} from 'lucide-react';
import type {
  CloudAccount,
  CloudProviderId,
  DeviceStorageStats,
  ExplorerTab,
  FileEntry,
  GoogleDriveDocItem,
  InstalledAppEntry,
  NetworkConnection,
  SavedSignature,
  SortDirection,
  SortField,
} from './types/files';
import {
  ROOT_IDS,
  cleanStorageItems,
  createFolder,
  deleteNetworkConnection,
  deleteSignatureProfile,
  downloadOrShareFile,
  formatBytes,
  formatDateRelative,
  getFileBlob,
  getNativeMediaUrl,
  listAllFiles,
  listNetworkConnections,
  listSavedSignatures,
  permanentlyDeleteMultipleFiles,
  renameFileEntry,
  restoreFileEntry,
  saveNetworkConnection,
  saveNewFile,
  saveSignatureProfile,
  trashMultipleFiles,
  updateFileBlob,
} from './services/fileStore';
import {
  getRealStorageStats,
  isNativeAndroidDevice,
  launchAndroidApp,
  linkAndSyncWebDeviceFolder,
  linkAndroidSafFolder,
  subscribeToDeviceChanges,
  syncAndroidDevice,
  syncLinkedWebFolders,
  uninstallAndroidApp,
} from './services/deviceSyncService';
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
  deleteCloudAccount,
  getCloudProviderMeta,
  listCloudAccounts,
  saveCloudAccount,
} from './services/cloudStorageService';
import { CxHeroHeader } from './components/CxHeroHeader';
import { CleanerModal } from './components/CleanerModal';
import { PdfEditorModal } from './components/PdfEditorModal';
import { DocEditorModal, type DocEditorTarget } from './components/DocEditorModal';
import { FilePreviewModal } from './components/FilePreviewModal';
import { FileThumbnail } from './components/FileThumbnail';
import { NetworkModal } from './components/NetworkModal';
import { WifiLanBrowserModal } from './components/WifiLanBrowserModal';
import { CloudConnectModal } from './components/CloudConnectModal';
import { CloudBrowserModal } from './components/CloudBrowserModal';
import { AppUpdateModal } from './components/AppUpdateModal';
import { HoldPreviewOverlay } from './components/HoldPreviewOverlay';
import { MoveFilesModal, type MoveSourcePayload } from './components/MoveFilesModal';
import {
  type UpdateCheckResult,
  checkForAppUpdate,
} from './services/appUpdateService';
import {
  type DiscoveredLanHost,
  type LanScanProgress,
  getWifiShareStatus,
  getWifiStatus,
  probeLanEndpoint,
  scanLocalWifiNetwork,
  startWifiShareServer,
  stopWifiShareServer,
} from './services/lanWifiService';
import type { WifiShareStatusResult } from './services/pivotDevicePlugin';

type BrowseView =
  | { kind: 'home' }
  | { kind: 'folder'; folderId: string; title: string }
  | {
      kind: 'category';
      category:
        | 'images'
        | 'audio'
        | 'videos'
        | 'documents'
        | 'recent'
        | 'apps'
        | 'trash'
        | 'google_docs';
      title: string;
    };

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
  const [files, setFiles] = useState<FileEntry[]>([]);
  const [signatures, setSignatures] = useState<SavedSignature[]>([]);
  const [networks, setNetworks] = useState<NetworkConnection[]>([]);
  const [loading, setLoading] = useState(true);

  const [searchQuery, setSearchQuery] = useState('');
  const [sortField, setSortField] = useState<SortField>('modifiedAt');
  const [sortDir, setSortDir] = useState<SortDirection>('desc');
  const [viewMode, setViewMode] = useState<'list' | 'grid'>('grid');
  const [photoFolderFilter, setPhotoFolderFilter] = useState<string>('ALL');

  const [cleanerOpen, setCleanerOpen] = useState(false);
  const [networkModalOpen, setNetworkModalOpen] = useState(false);
  const [networkInitialProtocol, setNetworkInitialProtocol] =
    useState<NetworkConnection['protocol']>('Wi-Fi (LAN)');
  const [activeLanBrowser, setActiveLanBrowser] =
    useState<NetworkConnection | null>(null);
  const [updateModalState, setUpdateModalState] = useState<{
    open: boolean;
    autoStart: boolean;
  }>({ open: false, autoStart: false });
  const [updateCheckResult, setUpdateCheckResult] = useState<UpdateCheckResult | null>(null);
  const [promptDialog, setPromptDialog] = useState<PromptDialogState | null>(null);
  const [promptInput, setPromptInput] = useState('');
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  // Mobile device sync, multi-selection & installed apps state
  const [storageStats, setStorageStats] = useState<DeviceStorageStats | null>(null);
  const [installedApps, setInstalledApps] = useState<InstalledAppEntry[]>([]);
  const [showSystemApps, setShowSystemApps] = useState(false);
  const [isSyncingDevice, setIsSyncingDevice] = useState(false);
  const syncInFlightRef = useRef(false);
  const pendingSyncOptsRef = useRef<{
    requestPermission?: boolean;
    openAllFilesSettings?: boolean;
    silent?: boolean;
  } | null>(null);
  const [deviceAccessStatus, setDeviceAccessStatus] = useState<{
    granted: boolean;
    hasAllMedia: boolean;
    allFilesAccess: boolean;
    persistedTrees: number;
  } | null>(null);
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [confirmDeleteModal, setConfirmDeleteModal] = useState<{
    ids: string[];
    fromTrash: boolean;
  } | null>(null);
  const [moveModalSource, setMoveModalSource] = useState<MoveSourcePayload | null>(null);

  // Automatic Local Wi-Fi (LAN) scan & device share state
  const [lanScanning, setLanScanning] = useState(false);
  const [lanScanProgress, setLanScanProgress] = useState<LanScanProgress | null>(null);
  const [discoveredLanHosts, setDiscoveredLanHosts] = useState<DiscoveredLanHost[]>([]);
  const [savedReachability, setSavedReachability] = useState<
    Record<string, { checking: boolean; reachable: boolean | null; latencyMs?: number }>
  >({});
  const [wifiShareStatus, setWifiShareStatus] = useState<WifiShareStatusResult | null>(null);
  const [togglingWifiShare, setTogglingWifiShare] = useState(false);
  const lanScanAbortRef = useRef<AbortController | null>(null);
  const networksRef = useRef<NetworkConnection[]>([]);

  // Cloud Services (OneDrive, Google Drive, Nextcloud, Dropbox, kDrive, pCloud, Koofr, WebDAV)
  const [cloudAccounts, setCloudAccounts] = useState<CloudAccount[]>(() =>
    listCloudAccounts()
  );
  const [cloudConnectTarget, setCloudConnectTarget] = useState<{
    provider: CloudProviderId;
    reconnectAccount?: CloudAccount;
  } | null>(null);
  const [activeCloudBrowser, setActiveCloudBrowser] =
    useState<CloudAccount | null>(null);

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
  } | null>(null);

  const [holdPreview, setHoldPreview] = useState<{
    entry: FileEntry;
    bytes: Uint8Array;
  } | null>(null);

  const holdTimerRef = useRef<number | null>(null);
  const holdStartPosRef = useRef<{ x: number; y: number } | null>(null);
  const holdTriggeredRef = useRef(false);
  const preloadedHoldBytesRef = useRef<{ id: string; bytes: Uint8Array } | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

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

  const refreshData = useCallback(async () => {
    const [allFiles, allSigs, allNets] = await Promise.all([
      listAllFiles(),
      listSavedSignatures(),
      listNetworkConnections(),
    ]);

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
      .map((n) => `${n.id}:${n.connected}:${n.lastSyncedAt}:${n.host}:${n.port}`)
      .join('|');
    if (netsDigest !== lastNetsDigestRef.current) {
      lastNetsDigestRef.current = netsDigest;
      setNetworks(allNets);
    }

    const stats = await getRealStorageStats(allFiles);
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
    } = {}) => {
      if (syncInFlightRef.current) {
        pendingSyncOptsRef.current = {
          requestPermission:
            Boolean(pendingSyncOptsRef.current?.requestPermission) ||
            Boolean(opts.requestPermission),
          openAllFilesSettings:
            Boolean(pendingSyncOptsRef.current?.openAllFilesSettings) ||
            Boolean(opts.openAllFilesSettings),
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
    refreshData().then(() => {
      runDeviceSync({
        requestPermission: isNativeAndroidDevice(),
        silent: true,
      });
    });

    let cleanupSub: (() => void) | null = null;
    subscribeToDeviceChanges(() => {
      runDeviceSync({ silent: true });
    }).then((unsub) => {
      cleanupSub = unsub;
    });

    const handleVisibilityOrFocus = () => {
      if (document.visibilityState === 'visible') {
        runDeviceSync({ silent: true });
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

  useEffect(() => {
    let cancelled = false;
    checkForAppUpdate()
      .then((res) => {
        if (!cancelled) {
          setUpdateCheckResult(res);
        }
      })
      .catch(() => {
        // Ignore silent update check errors when offline
      });
    return () => {
      cancelled = true;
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

    const currentNetworks =
      networksRef.current.length > 0
        ? networksRef.current
        : await listNetworkConnections();
    const lanSaved = currentNetworks.filter(
      (n) => n.protocol === 'Wi-Fi (LAN)' || n.protocol === 'WebDAV'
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
          const hit = await probeLanEndpoint(conn.host, conn.port, 1200, ctrl.signal);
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
            setDiscoveredLanHosts((prev) =>
              prev.some((item) => item.id === foundHost.id) ? prev : [...prev, foundHost]
            );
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
    if (activeTab === 'network' && browseView.kind === 'home') {
      setCloudAccounts(listCloudAccounts());
      if (isNativeAndroidDevice()) {
        getWifiShareStatus().then(async (status) => {
          if (status?.running) {
            setWifiShareStatus(status);
          } else {
            const started = await startWifiShareServer(8765);
            setWifiShareStatus(started);
          }
        });
      }
    } else {
      lanScanAbortRef.current?.abort();
      setLanScanning(false);
    }
    return () => {
      lanScanAbortRef.current?.abort();
    };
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

    if (!getGoogleAccessToken()) {
      const savedGoogleAcc = listCloudAccounts().find(
        (acc) => acc.provider === 'google-drive' && Boolean(acc.accessToken)
      );
      if (savedGoogleAcc?.accessToken) {
        setGoogleSession(savedGoogleAcc.accessToken, {
          email: savedGoogleAcc.email || savedGoogleAcc.name,
          displayName: savedGoogleAcc.name,
        }).catch(() => {
          // Ignore invalid cached token until user connects
        });
      }
    }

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

      const existingAcc = listCloudAccounts().find(
        (acc) => acc.provider === 'google-drive'
      );
      const nextAcc: CloudAccount = {
        id: existingAcc?.id || `cloud-${crypto.randomUUID()}`,
        provider: 'google-drive',
        name:
          existingAcc?.name ||
          (session.user.displayName
            ? `Google Drive · ${session.user.displayName}`
            : 'Google Drive'),
        accessToken: session.accessToken,
        email: session.user.email || existingAcc?.email,
        createdAt: existingAcc?.createdAt || Date.now(),
        lastSyncedAt: Date.now(),
      };
      setCloudAccounts(saveCloudAccount(nextAcc));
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
  }, []);

  useEffect(() => {
    clearSelection();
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

  const handleOpenFile = useCallback(async (entry: FileEntry) => {
    if (entry.kind === 'folder') {
      setBrowseView({ kind: 'folder', folderId: entry.id, title: entry.name });
      return;
    }
    let bytes = await getFileBlob(entry.id);
    if (
      !bytes &&
      getNativeMediaUrl(entry) &&
      (entry.kind === 'image' || entry.kind === 'video' || entry.kind === 'audio')
    ) {
      bytes = new Uint8Array(0);
    }
    if (!bytes) {
      notify('Contenu du fichier introuvable sur l’appareil.');
      return;
    }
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
      setActivePreview({ entry, bytes });
    }
  }, [notify]);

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
        onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
        onPointerDown: (e: React.PointerEvent) => {
          if (e.pointerType === 'mouse' && e.button !== 0) return;
          clearHoldTimer();
          holdTriggeredRef.current = false;
          holdStartPosRef.current = { x: e.clientX, y: e.clientY };
          preloadedHoldBytesRef.current = null;

          getFileBlob(entry.id).then((b) => {
            if (b) preloadedHoldBytesRef.current = { id: entry.id, bytes: b };
          });

          holdTimerRef.current = window.setTimeout(async () => {
            holdTimerRef.current = null;
            holdTriggeredRef.current = true;
            let cached =
              preloadedHoldBytesRef.current?.id === entry.id
                ? preloadedHoldBytesRef.current.bytes
                : await getFileBlob(entry.id);
            if (!cached && getNativeMediaUrl(entry)) {
              cached = new Uint8Array(0);
            }
            if (cached) {
              setHoldPreview({ entry, bytes: cached });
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
    (entry: FileEntry) => {
      if (holdTriggeredRef.current) {
        holdTriggeredRef.current = false;
        return;
      }
      if (selectionMode) {
        if (!entry.isSystem) {
          toggleSelectItem(entry.id);
        }
        return;
      }
      handleOpenFile(entry);
    },
    [handleOpenFile, selectionMode, toggleSelectItem]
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
          setCloudConnectTarget({ provider: 'google-drive' });
          notify('Connectez votre compte Google Drive (jeton Bearer, code ou OAuth).');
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
    setPromptInput(entry.name);
    setPromptDialog({
      title: 'Renommer l’élément',
      placeholder: 'Nouveau nom',
      initialValue: entry.name,
      confirmLabel: 'Renommer',
      onConfirm: async (val) => {
        await renameFileEntry(entry.id, val);
        await refreshData();
        notify('Élément renommé.');
      },
    });
  };

  const { folderChildCountMap, categoryStats, recentPreviewItems } = useMemo(() => {
    const childCounts = new Map<string, number>();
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
      if (f.trashed) {
        stats.trashCount += 1;
        stats.trashBytes += f.size;
        continue;
      }

      if (f.parentId) {
        childCounts.set(f.parentId, (childCounts.get(f.parentId) || 0) + 1);
      }
      if (f.parentId === ROOT_IDS.PRIMARY) stats.primaryCount += 1;
      if (f.parentId === ROOT_IDS.DOWNLOADS) stats.downloadsCount += 1;

      if (f.kind === 'folder') continue;
      stats.recentCount += 1;

      if (f.kind === 'image') {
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

      if (
        f.kind === 'pdf' ||
        f.kind === 'word' ||
        f.kind === 'image' ||
        f.kind === 'video' ||
        f.kind === 'audio'
      ) {
        previewCandidates.push(f);
      }
    }

    previewCandidates.sort((a, b) => b.modifiedAt - a.modifiedAt);

    return {
      folderChildCountMap: childCounts,
      categoryStats: stats,
      recentPreviewItems: previewCandidates.slice(0, 12),
    };
  }, [files]);

  const { photoFolderCounts, folderNameById } = useMemo(() => {
    const idNameMap = new Map<string, string>();
    for (const f of files) {
      if (f.kind === 'folder') {
        idNameMap.set(f.id, f.name);
      }
    }
    const counts = new Map<string, number>();
    for (const f of files) {
      if (f.trashed || f.kind !== 'image') continue;
      const folderLabel =
        f.parentFolderName ||
        (f.parentId && idNameMap.get(f.parentId)) ||
        (f.parentId === ROOT_IDS.DOWNLOADS
          ? 'Téléchargements'
          : f.parentId === ROOT_IDS.DCIM
          ? 'Photos'
          : 'Pivot');
      counts.set(folderLabel, (counts.get(folderLabel) || 0) + 1);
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
      list = files.filter((f) => !f.trashed && f.name.toLowerCase().includes(q));
    } else if (browseView.kind === 'folder') {
      list = files.filter((f) => !f.trashed && f.parentId === browseView.folderId);
    } else if (browseView.kind === 'category') {
      const cat = browseView.category;
      if (cat === 'trash') {
        list = files.filter((f) => f.trashed);
      } else if (cat === 'images') {
        list = files.filter((f) => {
          if (f.trashed || f.kind !== 'image') return false;
          if (photoFolderFilter === 'ALL') return true;
          const folderLabel =
            f.parentFolderName ||
            (f.parentId && folderNameById.get(f.parentId)) ||
            (f.parentId === ROOT_IDS.DOWNLOADS
              ? 'Téléchargements'
              : f.parentId === ROOT_IDS.DCIM
              ? 'Photos'
              : 'Pivot');
          return folderLabel === photoFolderFilter;
        });
      } else if (cat === 'audio') {
        list = files.filter((f) => !f.trashed && f.kind === 'audio');
      } else if (cat === 'videos') {
        list = files.filter((f) => !f.trashed && f.kind === 'video');
      } else if (cat === 'documents') {
        list = files.filter(
          (f) =>
            !f.trashed &&
            (f.kind === 'pdf' || f.kind === 'word' || f.kind === 'document')
        );
      } else if (cat === 'apps') {
        list = files.filter((f) => !f.trashed && f.kind === 'apk');
      } else if (cat === 'recent') {
        list = files
          .filter((f) => !f.trashed && f.kind !== 'folder')
          .sort((a, b) => b.modifiedAt - a.modifiedAt)
          .slice(0, 20);
      }
    }

    return [...list].sort((a, b) => {
      if (a.kind === 'folder' && b.kind !== 'folder') return -1;
      if (a.kind !== 'folder' && b.kind === 'folder') return 1;

      const factor = sortDir === 'asc' ? 1 : -1;
      if (sortField === 'name') return a.name.localeCompare(b.name, 'fr') * factor;
      if (sortField === 'size') return (a.size - b.size) * factor;
      if (sortField === 'kind') return a.kind.localeCompare(b.kind) * factor;
      return (a.modifiedAt - b.modifiedAt) * factor;
    });
  }, [files, browseView, searchQuery, sortField, sortDir, photoFolderFilter, folderNameById]);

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
  }, [browseView, files]);

  const toggleSort = (field: SortField) => {
    if (sortField === field) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortField(field);
      setSortDir(field === 'name' ? 'asc' : 'desc');
    }
  };

  const isExploring = Boolean(searchQuery.trim()) || browseView.kind !== 'home';
  const isGoogleDocsView =
    !searchQuery.trim() &&
    browseView.kind === 'category' &&
    browseView.category === 'google_docs';

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-slate-900 flex flex-col">
      <div
        aria-hidden="true"
        className="fixed top-0 inset-x-0 h-[env(safe-area-inset-top,0px)] bg-[#F8FAFC]/95 backdrop-blur-md z-30 pointer-events-none"
      />
      <input
        ref={fileInputRef}
        type="file"
        multiple
        onChange={handleImportFilesChange}
        className="hidden"
      />

      <CxHeroHeader
        files={files}
        signatures={signatures}
        storageStats={storageStats}
        searchQuery={searchQuery}
        onSearchChange={(q) => setSearchQuery(q)}
        onOpenCleaner={() => setCleanerOpen(true)}
        onCreateBlankPdf={handleCreateBlankPdf}
        onCreateBlankDoc={handleCreateBlankWordDoc}
        onImportFiles={() => fileInputRef.current?.click()}
        onCreateFolder={handleCreateFolder}
        onOpenAppUpdate={() => setUpdateModalState({ open: true, autoStart: false })}
        hasUpdateAvailable={Boolean(updateCheckResult?.hasUpdate)}
      />

      {updateCheckResult?.hasUpdate && (
        <div className="bg-emerald-50 border-b border-emerald-200 px-4 py-2.5">
          <div className="max-w-6xl mx-auto flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <DownloadCloud className="w-4 h-4 text-emerald-700 shrink-0" />
              <p className="text-xs sm:text-sm font-medium text-emerald-950 truncate">
                Mise à jour disponible ({updateCheckResult.latestVersionLabel}) — sans retélécharger l’application.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setUpdateModalState({ open: true, autoStart: true })}
              className="h-8 px-3.5 rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 text-xs font-semibold shrink-0 transition-colors"
            >
              Mettre à jour maintenant
            </button>
          </div>
        </div>
      )}

      {/* Primary 3-Tab Navigation (LOCAL / BIBLIOTHÈQUE / RÉSEAU) */}
      <nav className="sticky top-[env(safe-area-inset-top,0px)] z-20 bg-white/95 backdrop-blur-md border-b border-slate-200/80 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
        <div className="max-w-6xl mx-auto grid grid-cols-3">
          {(
            [
              { id: 'local', label: 'LOCAL' },
              { id: 'library', label: 'BIBLIOTHÈQUE' },
              { id: 'network', label: 'RÉSEAU' },
            ] as const
          ).map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setActiveTab(tab.id);
                  setBrowseView({ kind: 'home' });
                  setSearchQuery('');
                }}
                className={`relative h-12 text-xs sm:text-sm font-semibold tracking-wider transition-colors whitespace-nowrap ${
                  active ? 'text-[#0284C7]' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab.label}
                {active && (
                  <span className="absolute bottom-0 left-6 right-6 sm:left-12 sm:right-12 h-[3px] bg-[#0284C7] rounded-t-full" />
                )}
              </button>
            );
          })}
        </div>
      </nav>

      {/* Main Content Area */}
      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-6 pb-20">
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
                  <button
                    type="button"
                    onClick={() => setCloudConnectTarget({ provider: 'google-drive' })}
                    className="w-full h-11 px-4 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold flex items-center justify-center gap-2 shadow-sm transition-colors"
                  >
                    <ExternalLink className="w-4 h-4" />
                    Ouvrir la page de connexion Google
                  </button>

                  <details className="pt-2 border-t border-slate-200">
                    <summary className="cursor-pointer text-xs font-medium text-slate-500 hover:text-slate-700 select-none">
                      Options avancées (jeton d’accès manuel)
                    </summary>
                    <div className="mt-2.5 flex flex-col sm:flex-row gap-2">
                      <div className="relative flex-1">
                        <KeyRound className="w-4 h-4 text-slate-400 absolute left-3 top-3.5" />
                        <input
                          type="password"
                          value={quickGoogleTokenInput}
                          onChange={(e) => setQuickGoogleTokenInput(e.target.value)}
                          placeholder="Coller un jeton d'accès..."
                          className="w-full h-11 pl-9 pr-3 rounded-xl border border-slate-300 bg-white text-xs font-mono focus:outline-none focus:ring-2 focus:ring-blue-500"
                        />
                      </div>
                      <button
                        type="button"
                        disabled={isLoggingInGoogle || !quickGoogleTokenInput.trim()}
                        onClick={() => handleQuickGoogleTokenConnect(quickGoogleTokenInput)}
                        className="h-11 px-4 rounded-xl bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 disabled:opacity-50 shrink-0"
                      >
                        {isLoggingInGoogle ? 'Connexion...' : 'Connecter'}
                      </button>
                    </div>
                  </details>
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
        ) : isExploring ? (
          <section className="space-y-4">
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
                    aria-label="Retour"
                    className="min-w-[44px] min-h-[44px] -ml-1.5 flex items-center justify-center rounded-xl bg-white border border-slate-200/80 text-slate-700 hover:bg-slate-50 shadow-[0_1px_2px_rgba(15,23,42,0.03)] transition-colors shrink-0"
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
                          : ''}
                      </h2>
                      <span className="text-xs font-medium text-slate-500 tabular-nums shrink-0">
                        {displayedItems.length} élément{displayedItems.length > 1 ? 's' : ''}
                      </span>
                    </div>
                    {!searchQuery.trim() && breadcrumbs.length > 0 && (
                      <div className="flex items-center gap-1.5 text-xs text-slate-500 overflow-x-auto no-scrollbar mt-0.5">
                        <button
                          type="button"
                          onClick={() => setBrowseView({ kind: 'home' })}
                          className="hover:text-sky-600 whitespace-nowrap"
                        >
                          Accueil
                        </button>
                        {breadcrumbs.map((crumb) => (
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
                              className="hover:text-sky-600 whitespace-nowrap"
                            >
                              {crumb.name}
                            </button>
                          </React.Fragment>
                        ))}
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
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="h-9 px-3.5 rounded-xl bg-sky-600 text-white text-xs font-semibold hover:bg-sky-700 flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 shadow-xs"
                >
                  <Upload className="w-3.5 h-3.5" />
                  Importer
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
                {browseView.kind === 'folder' && (
                  <button
                    type="button"
                    onClick={handleCreateFolder}
                    className="h-9 px-3 rounded-xl bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
                  >
                    <FolderPlus className="w-3.5 h-3.5" />
                    Dossier
                  </button>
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
            </div>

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
                      : 'Importez vos fichiers ou ouvrez l’APK Android Pivot pour accéder automatiquement à tout le stockage du téléphone.'}
                  </p>
                  <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="h-9 px-4 rounded-xl bg-sky-600 text-white text-xs font-semibold hover:bg-sky-700"
                    >
                      Importer
                    </button>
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
              <div className="divide-y divide-slate-100 border border-slate-200/80 rounded-2xl bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden">
                {visibleItems.map((item) => {
                  const childCount =
                    item.kind === 'folder' ? folderChildCountMap.get(item.id) ?? 0 : 0;
                  const isSelected = selectedIds.has(item.id);
                  return (
                    <div
                      key={item.id}
                      className={`flex items-center justify-between gap-3 px-4 py-3 transition-colors min-h-[62px] ${
                        isSelected ? 'bg-sky-50/70' : 'hover:bg-slate-50/80'
                      }`}
                    >
                      {selectionMode && !item.isSystem && (
                        <button
                          type="button"
                          onClick={() => toggleSelectItem(item.id)}
                          aria-label={isSelected ? 'Désélectionner' : 'Sélectionner'}
                          className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg text-sky-600 shrink-0"
                        >
                          {isSelected ? (
                            <CheckSquare className="w-5 h-5" />
                          ) : (
                            <Square className="w-5 h-5 text-slate-300" />
                          )}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleItemClick(item)}
                        {...getMediaHoldProps(item)}
                        style={isHoldPreviewable(item) ? { WebkitTouchCallout: 'none' } : undefined}
                        className={`flex items-center gap-3.5 flex-1 min-w-0 text-left ${
                          isHoldPreviewable(item) ? 'select-none' : ''
                        }`}
                      >
                        <FileThumbnail entry={item} variant="compact" />
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-medium text-slate-900 truncate">
                            {item.name}
                          </p>
                          <p className="text-xs text-slate-500 tabular-nums mt-0.5 truncate">
                            {item.kind === 'folder'
                              ? `${childCount} élément${childCount > 1 ? 's' : ''}`
                              : formatBytes(item.size)}
                            <span className="mx-1.5">·</span>
                            {formatDateRelative(item.modifiedAt)}
                            {(item.source === 'android-device' || item.source === 'folder-sync') && (
                              <>
                                <span className="mx-1.5">·</span>
                                <span className="text-sky-600 font-medium">
                                  {item.parentFolderName || 'Mobile'}
                                </span>
                              </>
                            )}
                          </p>
                        </div>
                      </button>

                      {/* Row Actions */}
                      {!selectionMode && (
                        <div className="flex items-center gap-1 shrink-0">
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
                                onClick={() =>
                                  setConfirmDeleteModal({ ids: [item.id], fromTrash: true })
                                }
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
                                    onClick={() =>
                                      setMoveModalSource({ kind: 'local', entries: [item] })
                                    }
                                    aria-label="Déplacer ou transférer"
                                    title="Déplacer / Transférer"
                                    className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg text-slate-500 hover:text-sky-600 hover:bg-sky-50"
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
                                    onClick={() =>
                                      setConfirmDeleteModal({ ids: [item.id], fromTrash: false })
                                    }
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
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3.5">
                {visibleItems.map((item) => {
                  const childCount =
                    item.kind === 'folder' ? folderChildCountMap.get(item.id) ?? 0 : 0;
                  const isSelected = selectedIds.has(item.id);
                  return (
                    <div
                      key={item.id}
                      className={`group relative rounded-2xl border bg-white transition-all flex flex-col overflow-hidden ${
                        isSelected
                          ? 'border-sky-500 ring-2 ring-sky-500/30 bg-sky-50/30'
                          : 'border-slate-200/80 shadow-[0_1px_2px_rgba(15,23,42,0.03)] hover:border-sky-300 hover:shadow-sm'
                      }`}
                    >
                      {selectionMode && !item.isSystem && (
                        <button
                          type="button"
                          onClick={() => toggleSelectItem(item.id)}
                          aria-label={isSelected ? 'Désélectionner' : 'Sélectionner'}
                          className="absolute top-3 left-3 z-10 w-7 h-7 rounded-lg bg-white/95 shadow-sm border border-slate-200 flex items-center justify-center"
                        >
                          {isSelected ? (
                            <CheckSquare className="w-4 h-4 text-sky-600" />
                          ) : (
                            <Square className="w-4 h-4 text-slate-400" />
                          )}
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => handleItemClick(item)}
                        {...getMediaHoldProps(item)}
                        style={isHoldPreviewable(item) ? { WebkitTouchCallout: 'none' } : undefined}
                        className={`p-2.5 pb-2 text-left flex flex-col gap-2.5 flex-1 ${
                          isHoldPreviewable(item) ? 'select-none' : ''
                        }`}
                      >
                        <FileThumbnail entry={item} variant="tile" />
                        <div className="min-w-0 px-1">
                          <p className="text-sm font-medium text-slate-900 truncate">
                            {item.name}
                          </p>
                          <p className="text-xs text-slate-500 tabular-nums mt-0.5 truncate">
                            {item.kind === 'folder'
                              ? `${childCount} élément${childCount > 1 ? 's' : ''}`
                              : formatBytes(item.size)}
                            <span className="mx-1">·</span>
                            {formatDateRelative(item.modifiedAt)}
                          </p>
                        </div>
                      </button>

                      {!item.isSystem && !selectionMode && (
                        <div className="flex items-center justify-end gap-1 px-2.5 pb-2 pt-0.5 border-t border-slate-50">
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
                                className="min-w-[34px] min-h-[34px] flex items-center justify-center rounded-lg text-emerald-600 hover:bg-emerald-50"
                              >
                                <RotateCcw className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setConfirmDeleteModal({ ids: [item.id], fromTrash: true })
                                }
                                aria-label="Supprimer définitivement"
                                className="min-w-[34px] min-h-[34px] flex items-center justify-center rounded-lg text-rose-600 hover:bg-rose-50"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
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
                                  className="min-w-[34px] min-h-[34px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
                                >
                                  <Download className="w-3.5 h-3.5" />
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() =>
                                  setMoveModalSource({ kind: 'local', entries: [item] })
                                }
                                aria-label="Déplacer ou transférer"
                                title="Déplacer / Transférer"
                                className="min-w-[34px] min-h-[34px] flex items-center justify-center rounded-lg text-slate-500 hover:text-sky-600 hover:bg-sky-50"
                              >
                                <FolderInput className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleRenameEntry(item)}
                                aria-label="Renommer"
                                className="min-w-[34px] min-h-[34px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setConfirmDeleteModal({ ids: [item.id], fromTrash: false })
                                }
                                aria-label="Supprimer"
                                className="min-w-[34px] min-h-[34px] flex items-center justify-center rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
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

            {/* Installed Mobile Applications Panel */}
            {browseView.kind === 'category' && browseView.category === 'apps' && (
              <div className="pt-4 border-t border-slate-100 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900">
                      Applications installées sur le mobile ({installedApps.filter((a) => showSystemApps || !a.isSystem).length})
                    </h3>
                    <p className="text-xs text-slate-500">
                      Ouvrez ou désinstallez les applications directement depuis votre appareil.
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    {installedApps.length > 0 && (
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
                        : 'La liste complète des applications installées est disponible automatiquement dans l’APK Android Pivot.'}
                    </p>
                    <p className="text-xs text-slate-500">
                      {isNativeAndroidDevice()
                        ? 'Les applications installées sur ce téléphone sont détectées et mises à jour automatiquement.'
                        : 'Les fichiers installateurs .apk présents dans vos dossiers synchronisés apparaissent ci-dessus et peuvent être sélectionnés ou supprimés.'}
                    </p>
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100 border border-slate-200 rounded-2xl bg-white overflow-hidden">
                    {installedApps
                      .filter((a) => showSystemApps || !a.isSystem)
                      .map((app) => (
                        <div
                          key={app.packageName}
                          className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-slate-50/70"
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <div className="w-10 h-10 rounded-xl bg-lime-100 text-lime-700 flex items-center justify-center shrink-0">
                              <Package className="w-5 h-5" />
                            </div>
                            <div className="min-w-0">
                              <p className="text-sm font-medium text-slate-900 truncate">
                                {app.name}
                              </p>
                              <p className="text-xs text-slate-500 font-mono truncate">
                                {app.packageName} · v{app.versionName || '1.0'}
                                {app.size > 0 ? ` · ${formatBytes(app.size)}` : ''}
                              </p>
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            {app.canLaunch && (
                              <button
                                type="button"
                                onClick={() => launchAndroidApp(app.packageName)}
                                className="h-9 px-3 rounded-lg bg-sky-50 text-sky-700 hover:bg-sky-100 text-xs font-semibold flex items-center gap-1"
                              >
                                <ExternalLink className="w-3.5 h-3.5" />
                                Ouvrir
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={async () => {
                                await uninstallAndroidApp(app.packageName);
                                notify(`Désinstallation demandée pour ${app.name}.`);
                              }}
                              className="h-9 px-3 rounded-lg bg-rose-50 text-rose-700 hover:bg-rose-100 text-xs font-semibold flex items-center gap-1"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span className="hidden sm:inline">Désinstaller</span>
                            </button>
                          </div>
                        </div>
                      ))}
                  </div>
                )}
              </div>
            )}
          </section>
        ) : activeTab === 'local' ? (
          /* LOCAL TAB — Pivot Home Shortcuts */
          <section className="space-y-7">
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 pt-1">
              <button
                type="button"
                onClick={() =>
                  setBrowseView({
                    kind: 'category',
                    category: 'images',
                    title: 'Toutes les photos',
                  })
                }
                className="group rounded-2xl bg-white border border-slate-200/80 shadow-[0_1px_2px_rgba(15,23,42,0.03)] hover:border-purple-300/90 hover:shadow-sm active:scale-[0.98] transition-all p-3.5 sm:p-4 text-left flex flex-col gap-3"
              >
                <div className="w-11 h-11 rounded-xl bg-purple-600 text-white flex items-center justify-center shadow-xs group-hover:scale-105 transition-transform">
                  <ImageIcon className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <p className="font-display text-xs sm:text-sm font-semibold text-slate-900 truncate">
                    Photos
                  </p>
                  <p className="text-[11px] text-slate-500 tabular-nums mt-0.5 truncate">
                    {categoryStats.imagesCount} photo{categoryStats.imagesCount > 1 ? 's' : ''}
                  </p>
                </div>
              </button>

              <button
                type="button"
                onClick={() =>
                  setBrowseView({
                    kind: 'folder',
                    folderId: ROOT_IDS.PRIMARY,
                    title: 'Stockage principal',
                  })
                }
                className="group rounded-2xl bg-white border border-slate-200/80 shadow-[0_1px_2px_rgba(15,23,42,0.03)] hover:border-amber-300/90 hover:shadow-sm active:scale-[0.98] transition-all p-3.5 sm:p-4 text-left flex flex-col gap-3"
              >
                <div className="w-11 h-11 rounded-xl bg-amber-500 text-white flex items-center justify-center shadow-xs group-hover:scale-105 transition-transform">
                  <Smartphone className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <p className="font-display text-xs sm:text-sm font-semibold text-slate-900 truncate">
                    Stockage principal
                  </p>
                  <p className="text-[11px] text-slate-500 tabular-nums mt-0.5">
                    {categoryStats.primaryCount} élément{categoryStats.primaryCount > 1 ? 's' : ''}
                  </p>
                </div>
              </button>

              <button
                type="button"
                onClick={() =>
                  setBrowseView({
                    kind: 'folder',
                    folderId: ROOT_IDS.DOWNLOADS,
                    title: 'Téléchargements',
                  })
                }
                className="group rounded-2xl bg-white border border-slate-200/80 shadow-[0_1px_2px_rgba(15,23,42,0.03)] hover:border-sky-300/90 hover:shadow-sm active:scale-[0.98] transition-all p-3.5 sm:p-4 text-left flex flex-col gap-3"
              >
                <div className="w-11 h-11 rounded-xl bg-sky-600 text-white flex items-center justify-center shadow-xs group-hover:scale-105 transition-transform">
                  <Download className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <p className="font-display text-xs sm:text-sm font-semibold text-slate-900 truncate">
                    Téléchargements
                  </p>
                  <p className="text-[11px] text-slate-500 tabular-nums mt-0.5">
                    {categoryStats.downloadsCount} fichier{categoryStats.downloadsCount > 1 ? 's' : ''}
                  </p>
                </div>
              </button>

              <button
                type="button"
                onClick={() =>
                  setBrowseView({
                    kind: 'category',
                    category: 'apps',
                    title: 'Applications APK',
                  })
                }
                className="group rounded-2xl bg-white border border-slate-200/80 shadow-[0_1px_2px_rgba(15,23,42,0.03)] hover:border-lime-300/90 hover:shadow-sm active:scale-[0.98] transition-all p-3.5 sm:p-4 text-left flex flex-col gap-3"
              >
                <div className="w-11 h-11 rounded-xl bg-lime-600 text-white flex items-center justify-center shadow-xs group-hover:scale-105 transition-transform">
                  <Package className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <p className="font-display text-xs sm:text-sm font-semibold text-slate-900 truncate">
                    Applications
                  </p>
                  <p className="text-[11px] text-slate-500 tabular-nums mt-0.5">
                    {installedApps.length > 0
                      ? `${installedApps.filter((a) => !a.isSystem).length} installées`
                      : `${categoryStats.appsCount} APK`}
                  </p>
                </div>
              </button>

              <button
                type="button"
                onClick={() =>
                  setBrowseView({
                    kind: 'category',
                    category: 'trash',
                    title: 'Corbeille',
                  })
                }
                className="group rounded-2xl bg-white border border-slate-200/80 shadow-[0_1px_2px_rgba(15,23,42,0.03)] hover:border-slate-300 hover:shadow-sm active:scale-[0.98] transition-all p-3.5 sm:p-4 text-left flex flex-col gap-3"
              >
                <div className="w-11 h-11 rounded-xl bg-slate-600 text-white flex items-center justify-center shadow-xs group-hover:scale-105 transition-transform">
                  <Trash2 className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <p className="font-display text-xs sm:text-sm font-semibold text-slate-900 truncate">
                    Corbeille
                  </p>
                  <p className="text-[11px] text-slate-500 tabular-nums mt-0.5">
                    {categoryStats.trashCount} élément{categoryStats.trashCount > 1 ? 's' : ''}
                  </p>
                </div>
              </button>

              <button
                type="button"
                onClick={() => {
                  setBrowseView({
                    kind: 'category',
                    category: 'google_docs',
                    title: 'Google Docs & Drive',
                  });
                  if (googleToken) {
                    loadDriveDocs(googleToken);
                  }
                }}
                className="group rounded-2xl bg-white border border-slate-200/80 shadow-[0_1px_2px_rgba(15,23,42,0.03)] hover:border-blue-300/90 hover:shadow-sm active:scale-[0.98] transition-all p-3.5 sm:p-4 text-left flex flex-col gap-3"
              >
                <div className="w-11 h-11 rounded-xl bg-blue-600 text-white flex items-center justify-center shadow-xs group-hover:scale-105 transition-transform shrink-0">
                  <Cloud className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <p className="font-display text-xs sm:text-sm font-semibold text-slate-900 truncate">
                    Google Docs
                  </p>
                  <p className="text-[11px] text-slate-500 truncate mt-0.5">
                    {googleUser ? googleUser.email || 'Connecté' : 'Drive & Docs'}
                  </p>
                </div>
              </button>
            </div>

            {isNativeAndroidDevice() && deviceAccessStatus && (!deviceAccessStatus.hasAllMedia || deviceAccessStatus.persistedTrees === 0) && (
              <div className="p-4 rounded-2xl border border-amber-200/80 bg-amber-50/90 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0 flex-1">
                  <HardDrive className="w-5 h-5 text-amber-700 shrink-0" />
                  <p className="text-xs sm:text-sm font-medium text-amber-950">
                    {!deviceAccessStatus.hasAllMedia
                      ? 'Autorisez l’accès aux photos, vidéos et musiques, et liez votre dossier Documents/Téléchargements pour voir tous vos fichiers.'
                      : 'Liez votre dossier Documents ou Téléchargements pour voir aussi les PDF et fichiers Word créés par d’autres applications.'}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {!deviceAccessStatus.hasAllMedia && (
                    <button
                      type="button"
                      disabled={isSyncingDevice}
                      onClick={() => runDeviceSync({ requestPermission: true })}
                      className="h-9 px-3.5 rounded-xl bg-amber-600 text-white hover:bg-amber-700 text-xs font-semibold disabled:opacity-60"
                    >
                      Autoriser médias
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={isSyncingDevice}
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
                    className="h-9 px-3.5 rounded-xl bg-white border border-amber-300 text-amber-900 hover:bg-amber-100 text-xs font-semibold disabled:opacity-60"
                  >
                    Lier un dossier
                  </button>
                </div>
              </div>
            )}

            {/* Quick Access with Compact Visual Thumbnails (Photos, PDFs, Word, Videos) */}
            <div className="pt-2 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="font-display text-sm sm:text-base font-bold text-slate-900">
                    Aperçus récents
                  </h2>
                </div>
                <div className="flex items-center gap-3">
                  {recentPreviewItems.length > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        setBrowseView({
                          kind: 'category',
                          category: 'recent',
                          title: 'Nouveaux fichiers',
                        })
                      }
                      className="text-xs font-semibold text-sky-600 hover:text-sky-700"
                    >
                      Tout voir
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
                    Aucun fichier affiché pour le moment
                  </p>
                  <p className="text-xs text-slate-500 max-w-md mx-auto">
                    Les ajouts et modifications sur votre mobile (photos, vidéos, musiques, PDF et Word) apparaissent ici automatiquement.
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 gap-2.5 sm:gap-3">
                  {recentPreviewItems.map((docItem) => {
                    const isSelected = selectedIds.has(docItem.id);
                    return (
                      <button
                        key={docItem.id}
                        type="button"
                        onClick={() => handleItemClick(docItem)}
                        {...getMediaHoldProps(docItem)}
                        style={isHoldPreviewable(docItem) ? { WebkitTouchCallout: 'none' } : undefined}
                        className={`relative p-2 rounded-2xl border bg-white transition-all text-left flex flex-col gap-2 ${
                          isSelected
                            ? 'border-sky-500 ring-2 ring-sky-500/30 bg-sky-50/30'
                            : 'border-slate-200/80 shadow-[0_1px_2px_rgba(15,23,42,0.03)] hover:border-sky-300 hover:shadow-sm'
                        } ${isHoldPreviewable(docItem) ? 'select-none' : ''}`}
                      >
                        {selectionMode && (
                          <span className="absolute top-2.5 left-2.5 z-10 w-5 h-5 rounded-md bg-white/95 shadow-sm border border-slate-200 flex items-center justify-center">
                            {isSelected ? (
                              <CheckSquare className="w-3.5 h-3.5 text-sky-600" />
                            ) : (
                              <Square className="w-3.5 h-3.5 text-slate-400" />
                            )}
                          </span>
                        )}
                        <FileThumbnail entry={docItem} variant="mini-tile" />
                        <div className="min-w-0 px-0.5">
                          <p className="text-[11px] font-semibold text-slate-900 truncate">
                            {docItem.name}
                          </p>
                          <p className="text-[10px] text-slate-500 tabular-nums truncate mt-0.5">
                            {formatBytes(docItem.size)} · {formatDateRelative(docItem.modifiedAt)}
                          </p>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </section>
        ) : activeTab === 'library' ? (
          /* BIBLIOTHÈQUE TAB */
          <section className="pt-1 space-y-5">
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              <button
                type="button"
                onClick={() =>
                  setBrowseView({
                    kind: 'category',
                    category: 'images',
                    title: 'Images',
                  })
                }
                className="group rounded-2xl bg-white border border-slate-200/80 shadow-[0_1px_2px_rgba(15,23,42,0.03)] hover:border-purple-300/90 hover:shadow-sm active:scale-[0.98] transition-all p-4 text-left flex items-center gap-3.5"
              >
                <div className="w-12 h-12 rounded-xl bg-purple-600 text-white flex items-center justify-center shadow-xs group-hover:scale-105 transition-transform shrink-0">
                  <ImageIcon className="w-6 h-6" />
                </div>
                <div className="min-w-0">
                  <p className="font-display text-sm font-semibold text-slate-900 truncate">
                    Images
                  </p>
                  <p className="text-xs text-slate-500 tabular-nums mt-0.5 truncate">
                    {categoryStats.imagesCount} fichier{categoryStats.imagesCount > 1 ? 's' : ''} · {formatBytes(categoryStats.imagesBytes)}
                  </p>
                </div>
              </button>

              <button
                type="button"
                onClick={() =>
                  setBrowseView({
                    kind: 'category',
                    category: 'audio',
                    title: 'Audio',
                  })
                }
                className="group rounded-2xl bg-white border border-slate-200/80 shadow-[0_1px_2px_rgba(15,23,42,0.03)] hover:border-teal-300/90 hover:shadow-sm active:scale-[0.98] transition-all p-4 text-left flex items-center gap-3.5"
              >
                <div className="w-12 h-12 rounded-xl bg-teal-600 text-white flex items-center justify-center shadow-xs group-hover:scale-105 transition-transform shrink-0">
                  <Music className="w-6 h-6" />
                </div>
                <div className="min-w-0">
                  <p className="font-display text-sm font-semibold text-slate-900 truncate">
                    Audio
                  </p>
                  <p className="text-xs text-slate-500 tabular-nums mt-0.5 truncate">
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
                className="group rounded-2xl bg-white border border-slate-200/80 shadow-[0_1px_2px_rgba(15,23,42,0.03)] hover:border-rose-300/90 hover:shadow-sm active:scale-[0.98] transition-all p-4 text-left flex items-center gap-3.5"
              >
                <div className="w-12 h-12 rounded-xl bg-rose-600 text-white flex items-center justify-center shadow-xs group-hover:scale-105 transition-transform shrink-0">
                  <FileVideo className="w-6 h-6" />
                </div>
                <div className="min-w-0">
                  <p className="font-display text-sm font-semibold text-slate-900 truncate">
                    Vidéos
                  </p>
                  <p className="text-xs text-slate-500 tabular-nums mt-0.5 truncate">
                    {categoryStats.videosCount} vidéo{categoryStats.videosCount > 1 ? 's' : ''} · {formatBytes(categoryStats.videosBytes)}
                  </p>
                </div>
              </button>

              <button
                type="button"
                onClick={() =>
                  setBrowseView({
                    kind: 'category',
                    category: 'documents',
                    title: 'Documents (PDF & Word)',
                  })
                }
                className="group rounded-2xl bg-white border border-slate-200/80 shadow-[0_1px_2px_rgba(15,23,42,0.03)] hover:border-indigo-300/90 hover:shadow-sm active:scale-[0.98] transition-all p-4 text-left flex items-center gap-3.5"
              >
                <div className="w-12 h-12 rounded-xl bg-indigo-600 text-white flex items-center justify-center shadow-xs group-hover:scale-105 transition-transform shrink-0">
                  <FileText className="w-6 h-6" />
                </div>
                <div className="min-w-0">
                  <p className="font-display text-sm font-semibold text-slate-900 truncate">
                    Documents
                  </p>
                  <p className="text-xs text-slate-500 tabular-nums mt-0.5 truncate">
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
                className="group rounded-2xl bg-white border border-slate-200/80 shadow-[0_1px_2px_rgba(15,23,42,0.03)] hover:border-blue-300/90 hover:shadow-sm active:scale-[0.98] transition-all p-4 text-left flex items-center gap-3.5"
              >
                <div className="w-12 h-12 rounded-xl bg-blue-600 text-white flex items-center justify-center shadow-xs group-hover:scale-105 transition-transform shrink-0">
                  <Cloud className="w-6 h-6" />
                </div>
                <div className="min-w-0">
                  <p className="font-display text-sm font-semibold text-slate-900 truncate">
                    Google Docs
                  </p>
                  <p className="text-xs text-slate-500 truncate mt-0.5">
                    {googleUser ? googleUser.email || 'Compte connecté' : 'Drive & Docs'}
                  </p>
                </div>
              </button>

              <button
                type="button"
                onClick={() =>
                  setBrowseView({
                    kind: 'category',
                    category: 'recent',
                    title: 'Nouveaux fichiers',
                  })
                }
                className="group rounded-2xl bg-white border border-slate-200/80 shadow-[0_1px_2px_rgba(15,23,42,0.03)] hover:border-slate-300 hover:shadow-sm active:scale-[0.98] transition-all p-4 text-left flex items-center gap-3.5"
              >
                <div className="w-12 h-12 rounded-xl bg-slate-600 text-white flex items-center justify-center shadow-xs group-hover:scale-105 transition-transform shrink-0">
                  <Clock className="w-6 h-6" />
                </div>
                <div className="min-w-0">
                  <p className="font-display text-sm font-semibold text-slate-900 truncate">
                    Nouveaux fichiers
                  </p>
                  <p className="text-xs text-slate-500 tabular-nums mt-0.5 truncate">
                    20 derniers ajouts
                  </p>
                </div>
              </button>
            </div>
          </section>
        ) : (
          /* RÉSEAU TAB */
          <section className="space-y-6 pt-1">
            {/* Cloud & Wi-Fi Local Shortcuts */}
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-3 pb-2">
              <button
                type="button"
                onClick={() => {
                  setNetworkInitialProtocol('Wi-Fi (LAN)');
                  setNetworkModalOpen(true);
                }}
                className="group rounded-2xl bg-white border border-slate-200/80 shadow-[0_1px_2px_rgba(15,23,42,0.03)] hover:border-sky-300 hover:shadow-sm active:scale-[0.98] transition-all p-3.5 text-left flex flex-col gap-2.5"
              >
                <div className="w-11 h-11 rounded-xl bg-sky-600 text-white flex items-center justify-center shadow-xs group-hover:scale-105 transition-transform">
                  <Wifi className="w-5 h-5" />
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
                  const existing = cloudAccounts.find((a) => a.provider === 'google-drive');
                  if (existing) {
                    setActiveCloudBrowser(existing);
                  } else {
                    setCloudConnectTarget({ provider: 'google-drive' });
                  }
                }}
                className="group rounded-2xl bg-white border border-slate-200/80 shadow-[0_1px_2px_rgba(15,23,42,0.03)] hover:border-blue-300 hover:shadow-sm active:scale-[0.98] transition-all p-3.5 text-left flex flex-col gap-2.5"
              >
                <div className="w-11 h-11 rounded-xl bg-[#2563EB] text-white flex items-center justify-center shadow-xs group-hover:scale-105 transition-transform">
                  <Cloud className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <p className="font-display text-xs sm:text-sm font-semibold text-slate-900 truncate">
                    Google Drive
                  </p>
                  <p className="text-[11px] text-slate-500 truncate">
                    {cloudAccounts.some((a) => a.provider === 'google-drive') ? (
                      <span className="text-emerald-600 font-medium">Connecté</span>
                    ) : (
                      'Configurer'
                    )}
                  </p>
                </div>
              </button>

              <button
                type="button"
                onClick={() => {
                  const existing = cloudAccounts.find((a) => a.provider === 'onedrive');
                  if (existing) {
                    setActiveCloudBrowser(existing);
                  } else {
                    setCloudConnectTarget({ provider: 'onedrive' });
                  }
                }}
                className="group rounded-2xl bg-white border border-slate-200/80 shadow-[0_1px_2px_rgba(15,23,42,0.03)] hover:border-sky-300 hover:shadow-sm active:scale-[0.98] transition-all p-3.5 text-left flex flex-col gap-2.5"
              >
                <div className="w-11 h-11 rounded-xl bg-[#0078D4] text-white flex items-center justify-center shadow-xs group-hover:scale-105 transition-transform">
                  <Cloud className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <p className="font-display text-xs sm:text-sm font-semibold text-slate-900 truncate">
                    OneDrive
                  </p>
                  <p className="text-[11px] text-slate-500 truncate">
                    {cloudAccounts.some((a) => a.provider === 'onedrive') ? (
                      <span className="text-emerald-600 font-medium">Connecté</span>
                    ) : (
                      'Microsoft 365'
                    )}
                  </p>
                </div>
              </button>

              <button
                type="button"
                onClick={() => {
                  const existing = cloudAccounts.find((a) => a.provider === 'nextcloud');
                  if (existing) {
                    setActiveCloudBrowser(existing);
                  } else {
                    setCloudConnectTarget({ provider: 'nextcloud' });
                  }
                }}
                className="group rounded-2xl bg-white border border-slate-200/80 shadow-[0_1px_2px_rgba(15,23,42,0.03)] hover:border-sky-300 hover:shadow-sm active:scale-[0.98] transition-all p-3.5 text-left flex flex-col gap-2.5"
              >
                <div className="w-11 h-11 rounded-xl bg-[#0082C9] text-white flex items-center justify-center shadow-xs group-hover:scale-105 transition-transform">
                  <Cloud className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <p className="font-display text-xs sm:text-sm font-semibold text-slate-900 truncate">
                    Nextcloud
                  </p>
                  <p className="text-[11px] text-slate-500 truncate">
                    {cloudAccounts.some((a) => a.provider === 'nextcloud') ? (
                      <span className="text-emerald-600 font-medium">Connecté</span>
                    ) : (
                      'Cloud privé'
                    )}
                  </p>
                </div>
              </button>

              <button
                type="button"
                onClick={() => setCloudConnectTarget({ provider: 'dropbox' })}
                className="group rounded-2xl bg-white border border-slate-200/80 shadow-[0_1px_2px_rgba(15,23,42,0.03)] hover:border-emerald-300 hover:shadow-sm active:scale-[0.98] transition-all p-3.5 text-left flex flex-col gap-2.5"
              >
                <div className="w-11 h-11 rounded-xl bg-emerald-600 text-white flex items-center justify-center shadow-xs group-hover:scale-105 transition-transform">
                  <Cloud className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <p className="font-display text-xs sm:text-sm font-semibold text-slate-900 truncate">
                    Autres Clouds
                  </p>
                  <p className="text-[11px] text-slate-500 truncate">Dropbox, kDrive...</p>
                </div>
              </button>

              <button
                type="button"
                onClick={() => {
                  setNetworkInitialProtocol('SMB');
                  setNetworkModalOpen(true);
                }}
                className="group rounded-2xl bg-white border border-slate-200/80 shadow-[0_1px_2px_rgba(15,23,42,0.03)] hover:border-indigo-300 hover:shadow-sm active:scale-[0.98] transition-all p-3.5 text-left flex flex-col gap-2.5"
              >
                <div className="w-11 h-11 rounded-xl bg-indigo-600 text-white flex items-center justify-center shadow-xs group-hover:scale-105 transition-transform">
                  <Server className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <p className="font-display text-xs sm:text-sm font-semibold text-slate-900 truncate">
                    SMB / FTP
                  </p>
                  <p className="text-[11px] text-slate-500 truncate">PC, Mac &amp; NAS</p>
                </div>
              </button>
            </div>

            {/* Connected Cloud Services Section */}
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-semibold text-slate-900">
                    Services Cloud (OneDrive, Google Drive, Nextcloud &amp; WebDAV)
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Parcourez, ouvrez, envoyez et supprimez vos fichiers Cloud directement depuis Pivot.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setCloudConnectTarget({ provider: 'onedrive' })}
                  className="h-9 px-3.5 rounded-xl bg-blue-600 text-white hover:bg-blue-700 text-xs font-semibold flex items-center gap-1.5"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Ajouter un Cloud
                </button>
              </div>

              {cloudAccounts.length === 0 ? (
                <div className="p-4 rounded-2xl border border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-3">
                  <p className="text-xs sm:text-sm text-slate-600">
                    Aucun compte Cloud connecté. Ajoutez Microsoft OneDrive, Google Drive, Nextcloud, Dropbox, kDrive, pCloud ou Koofr.
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setCloudConnectTarget({ provider: 'onedrive' })}
                      className="h-8 px-3 rounded-lg bg-[#0078D4] text-white text-xs font-semibold hover:opacity-95"
                    >
                      OneDrive
                    </button>
                    <button
                      type="button"
                      onClick={() => setCloudConnectTarget({ provider: 'google-drive' })}
                      className="h-8 px-3 rounded-lg bg-[#2563EB] text-white text-xs font-semibold hover:opacity-95"
                    >
                      Google Drive
                    </button>
                    <button
                      type="button"
                      onClick={() => setCloudConnectTarget({ provider: 'nextcloud' })}
                      className="h-8 px-3 rounded-lg bg-[#0082C9] text-white text-xs font-semibold hover:opacity-95"
                    >
                      Nextcloud
                    </button>
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {cloudAccounts.map((acc) => {
                    const meta = getCloudProviderMeta(acc.provider);
                    return (
                      <div
                        key={acc.id}
                        className="p-4 rounded-2xl border border-slate-200 bg-white flex items-center justify-between gap-3"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <div
                            className="w-11 h-11 rounded-xl text-white flex items-center justify-center shrink-0"
                            style={{ backgroundColor: meta.color }}
                          >
                            <Cloud className="w-5 h-5" />
                          </div>
                          <div className="min-w-0">
                            <p className="text-sm font-semibold text-slate-900 truncate">
                              {acc.name}
                            </p>
                            <p className="text-xs text-slate-500 truncate">
                              {meta.label}
                              {acc.email
                                ? ` · ${acc.email}`
                                : acc.username
                                ? ` · ${acc.username}`
                                : ''}
                            </p>
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => setActiveCloudBrowser(acc)}
                            className="h-9 px-3 rounded-lg bg-sky-50 text-sky-700 hover:bg-sky-100 text-xs font-semibold"
                          >
                            Parcourir
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setCloudAccounts(deleteCloudAccount(acc.id));
                              notify(`${acc.name} retiré.`);
                            }}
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

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  Appareils Wi-Fi &amp; emplacements réseau
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Statut : {getWifiStatus().connectionType}
                  {lanScanProgress?.localIp ? ` · IP locale ${lanScanProgress.localIp}` : ''}
                  {' '}— Détection mDNS &amp; scan Wi-Fi local (Pivot, PC/Mac SMB, FTP, WebDAV).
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
                    setNetworkInitialProtocol('Wi-Fi (LAN)');
                    setNetworkModalOpen(true);
                  }}
                  className="h-10 px-3.5 rounded-xl bg-sky-600 text-white hover:bg-sky-700 text-xs sm:text-sm font-medium flex items-center gap-1.5"
                >
                  <Plus className="w-4 h-4" />
                  Connecter via Wi-Fi
                </button>
              </div>
            </div>

            {/* Device Wi-Fi Share Server Card (makes this Android device visible to other Pivot phones & PCs) */}
            {isNativeAndroidDevice() && (
              <div
                className={`p-4 rounded-2xl border flex flex-wrap items-center justify-between gap-3 ${
                  wifiShareStatus?.error && !wifiShareStatus?.running
                    ? 'border-amber-200 bg-amber-50/70'
                    : 'border-emerald-200 bg-emerald-50/70'
                }`}
              >
                <div className="flex items-center gap-3 min-w-0 flex-1">
                  <div
                    className={`w-10 h-10 rounded-xl text-white flex items-center justify-center shrink-0 ${
                      wifiShareStatus?.error && !wifiShareStatus?.running
                        ? 'bg-amber-600'
                        : 'bg-emerald-600'
                    }`}
                  >
                    <Smartphone className="w-5 h-5" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p
                      className={`text-sm font-semibold ${
                        wifiShareStatus?.error && !wifiShareStatus?.running
                          ? 'text-amber-950'
                          : 'text-emerald-950'
                      }`}
                    >
                      {wifiShareStatus?.running
                        ? `Cet appareil est visible sur le Wi-Fi (${wifiShareStatus.deviceName})`
                        : 'Partage Wi-Fi de cet appareil désactivé'}
                    </p>
                    <p
                      className={`text-xs truncate ${
                        wifiShareStatus?.error && !wifiShareStatus?.running
                          ? 'text-amber-900'
                          : 'font-mono text-emerald-800'
                      }`}
                    >
                      {wifiShareStatus?.running && wifiShareStatus.url
                        ? `${wifiShareStatus.url} · ${wifiShareStatus.sharedCount ?? 0} fichiers prêts à être vus / transférés`
                        : wifiShareStatus?.running
                        ? `Serveur actif sur le port ${wifiShareStatus.port} · activez le Wi-Fi pour obtenir une IP locale`
                        : wifiShareStatus?.error
                        ? wifiShareStatus.error
                        : 'Activez le partage pour que vos autres appareils trouvent ce téléphone sur le Wi-Fi'}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={togglingWifiShare}
                  onClick={async () => {
                    setTogglingWifiShare(true);
                    try {
                      if (wifiShareStatus?.running) {
                        const res = await stopWifiShareServer();
                        setWifiShareStatus(res);
                        notify('Partage Wi-Fi local arrêté.');
                      } else {
                        const res = await startWifiShareServer(8765);
                        setWifiShareStatus(res);
                        if (res.running) {
                          notify('Cet appareil est maintenant visible sur votre Wi-Fi local.');
                        } else {
                          notify(
                            res.error ||
                              'Impossible de démarrer le partage Wi-Fi sur cet appareil.'
                          );
                        }
                      }
                    } finally {
                      setTogglingWifiShare(false);
                    }
                  }}
                  className={`h-9 px-3.5 rounded-xl text-xs font-semibold shrink-0 transition-colors disabled:opacity-60 ${
                    wifiShareStatus?.running
                      ? 'bg-white border border-emerald-300 text-emerald-900 hover:bg-emerald-100'
                      : 'bg-emerald-600 text-white hover:bg-emerald-700'
                  }`}
                >
                  {togglingWifiShare
                    ? 'Activation...'
                    : wifiShareStatus?.running
                    ? 'Désactiver'
                    : 'Rendre visible'}
                </button>
              </div>
            )}

            {/* Automatic Local Wi-Fi Discovery Panel */}
            <div className="p-4 rounded-2xl border border-sky-100 bg-sky-50/60 space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-9 h-9 rounded-xl bg-sky-100 text-sky-600 flex items-center justify-center shrink-0">
                    <Wifi className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-slate-900">
                      {lanScanning
                        ? 'Recherche des appareils de partage sur votre Wi-Fi...'
                        : discoveredLanHosts.length > 0
                        ? `${discoveredLanHosts.length} appareil(s) prêt(s) sur le réseau local`
                        : lanScanProgress
                        ? 'Recherche réseau local terminée'
                        : 'Recherche réseau local en attente'}
                    </p>
                    <p className="text-xs text-slate-600 truncate">
                      {lanScanProgress
                        ? `${lanScanProgress.subnet ? `Sous-réseau ${lanScanProgress.subnet}.x · ` : ''}${lanScanProgress.scanned}/${lanScanProgress.total} adresses vérifiées`
                        : 'Appuyez sur « Rechercher » pour détecter les appareils Pivot, SMB, FTP et WebDAV'}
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

              {discoveredLanHosts.length > 0 ? (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                  {discoveredLanHosts.map((item) => {
                    const alreadySaved = networks.some(
                      (n) =>
                        n.host.toLowerCase() === item.host.toLowerCase() &&
                        n.port === item.port
                    );
                    const tempConn: NetworkConnection = {
                      id: `discovered-${item.id}`,
                      name: item.name,
                      protocol: item.protocol,
                      host: item.host,
                      port: item.port,
                      username: 'invité',
                      anonymous: true,
                      connected: true,
                      lastSyncedAt: Date.now(),
                    };
                    return (
                      <div
                        key={item.id}
                        className="p-3 rounded-xl bg-white border border-sky-200/80 flex items-center justify-between gap-2.5"
                      >
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-slate-900 truncate">
                            {item.name}
                          </p>
                          <p className="text-xs font-mono text-slate-500 truncate">
                            {item.protocol} · {item.host}:{item.port} · {item.latencyMs} ms
                          </p>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => setActiveLanBrowser(tempConn)}
                            className="h-8 px-2.5 rounded-lg bg-sky-600 text-white hover:bg-sky-700 text-xs font-semibold"
                          >
                            Parcourir
                          </button>
                          {!alreadySaved && (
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
                              className="h-8 px-2.5 rounded-lg bg-slate-100 text-slate-700 hover:bg-slate-200 text-xs font-medium"
                            >
                              Enregistrer
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : !lanScanning ? (
                <p className="text-xs text-slate-600">
                  {lanScanProgress?.mixedContentRestricted
                    ? 'Dans un navigateur HTTPS, seuls les appareils HTTPS/localhost répondent ; ouvrez l’application Android Pivot pour détecter les téléphones, PC et NAS sur votre Wi-Fi.'
                    : lanScanProgress
                    ? 'Aucun serveur de fichiers détecté sur ce Wi-Fi. Activez le partage SMB, FTP, WebDAV ou Pivot sur l’autre appareil.'
                    : 'La recherche ne démarre plus automatiquement. Cliquez sur « Rechercher » ci-dessus pour analyser votre Wi-Fi.'}
                </p>
              ) : null}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {networks.map((conn) => {
                const live = savedReachability[conn.id];
                return (
                <div
                  key={conn.id}
                  className="p-4 rounded-2xl border border-slate-200 bg-white flex items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-3.5 min-w-0">
                    <div className="w-11 h-11 rounded-xl bg-sky-50 text-sky-600 flex items-center justify-center shrink-0">
                      {conn.protocol === 'Wi-Fi (LAN)' || conn.connected ? (
                        <Wifi className="w-5 h-5" />
                      ) : (
                        <Server className="w-5 h-5" />
                      )}
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-slate-900 truncate">
                        {conn.name}
                      </p>
                      <p className="text-xs text-slate-500 font-mono truncate">
                        {conn.protocol} · {conn.host}:{conn.port}
                      </p>
                      {live && (
                        <p
                          className={`text-[11px] font-medium mt-0.5 ${
                            live.checking
                              ? 'text-slate-400'
                              : live.reachable
                              ? 'text-emerald-600'
                              : 'text-slate-400'
                          }`}
                        >
                          {live.checking
                            ? 'Vérification locale...'
                            : live.reachable
                            ? `Disponible en local (${live.latencyMs ?? 1} ms)`
                            : 'Non joignable sur le réseau local'}
                        </p>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => setActiveLanBrowser(conn)}
                      className="h-9 px-3 rounded-lg bg-sky-50 text-sky-700 hover:bg-sky-100 text-xs font-semibold transition-colors"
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
                      className={`h-9 px-3 rounded-lg text-xs font-medium transition-colors ${
                        conn.connected
                          ? 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                          : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                      }`}
                    >
                      {conn.connected ? 'Connecté' : 'Connecter'}
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await deleteNetworkConnection(conn.id);
                        await refreshData();
                      }}
                      aria-label="Supprimer serveur"
                      className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
                );
              })}
            </div>

          </section>
        )}
      </main>

      {/* Modals */}
      {cleanerOpen && (
        <CleanerModal
          files={files}
          onClose={() => setCleanerOpen(false)}
          onClean={async (opts) => {
            const freed = await cleanStorageItems(opts);
            await refreshData();
            return freed;
          }}
        />
      )}

      {networkModalOpen && (
        <NetworkModal
          initialProtocol={networkInitialProtocol}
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

      {cloudConnectTarget && (
        <CloudConnectModal
          initialProvider={cloudConnectTarget.provider}
          reconnectAccount={cloudConnectTarget.reconnectAccount}
          existingGoogleToken={googleToken || getGoogleAccessToken()}
          existingGoogleEmail={googleUser?.email}
          onGoogleSessionCreated={(session) => {
            setGoogleSession(session.accessToken, {
              email: session.email,
              displayName: session.displayName,
            }).catch(() => {});
            if (isGoogleDocsView) {
              loadDriveDocs(session.accessToken);
            }
          }}
          onClose={() => setCloudConnectTarget(null)}
          onSaveAccount={(acc) => {
            setCloudAccounts(saveCloudAccount(acc));
            if (acc.provider === 'google-drive' && acc.accessToken) {
              setGoogleSession(acc.accessToken, {
                email: acc.email || acc.name,
                displayName: acc.name,
              }).catch(() => {});
            }
            notify(`${acc.name} connecté.`);
            setActiveCloudBrowser(acc);
          }}
        />
      )}

      {activeCloudBrowser && (
        <CloudBrowserModal
          account={activeCloudBrowser}
          onClose={() => setActiveCloudBrowser(null)}
          onAccountUpdated={(updated) => {
            setCloudAccounts(saveCloudAccount(updated));
            setActiveCloudBrowser(updated);
          }}
          onRequestReconnect={(acc) => {
            setCloudConnectTarget({
              provider: acc.provider,
              reconnectAccount: acc,
            });
          }}
          onImportRemoteFile={async (name, bytes, mimeType) => {
            const saved = await saveNewFile({
              name,
              parentId: ROOT_IDS.DOWNLOADS,
              mimeType,
              data: bytes,
            });
            await refreshData();
            notify(`${name} importé depuis ${activeCloudBrowser.name}.`);
            await handleOpenFile(saved);
          }}
          onTransferRemoteFile={(fileName, bytes, mimeType, sourceLabel) => {
            setMoveModalSource({
              kind: 'remote',
              fileName,
              bytes,
              mimeType,
              sourceLabel,
            });
          }}
        />
      )}

      {activeLanBrowser && (
        <WifiLanBrowserModal
          connection={activeLanBrowser}
          onClose={() => setActiveLanBrowser(null)}
          onUpdateConnection={async (updated) => {
            await saveNetworkConnection(updated);
            setActiveLanBrowser(updated);
            await refreshData();
          }}
          onImportRemoteFile={async (name, bytes, mimeType) => {
            const saved = await saveNewFile({
              name,
              parentId: ROOT_IDS.DOWNLOADS,
              mimeType,
              data: bytes,
            });
            await refreshData();
            notify(`${name} importé via Wi-Fi dans Téléchargements.`);
            await handleOpenFile(saved);
          }}
          onTransferRemoteFile={(fileName, bytes, mimeType, sourceLabel) => {
            setMoveModalSource({
              kind: 'remote',
              fileName,
              bytes,
              mimeType,
              sourceLabel,
            });
          }}
        />
      )}

      {moveModalSource && (
        <MoveFilesModal
          source={moveModalSource}
          allFiles={files}
          networks={networks}
          cloudAccounts={cloudAccounts}
          onClose={() => setMoveModalSource(null)}
          onUpdateCloudAccount={(updated) => {
            setCloudAccounts(saveCloudAccount(updated));
          }}
          onOpenAddServer={() => {
            setActiveTab('network');
            setBrowseView({ kind: 'home' });
            setNetworkInitialProtocol('SMB');
            setNetworkModalOpen(true);
          }}
          onSuccess={async (msg) => {
            clearSelection();
            await refreshData();
            if (isNativeAndroidDevice()) {
              void runDeviceSync({ silent: true });
            }
            notify(msg);
          }}
        />
      )}

      {updateModalState.open && (
        <AppUpdateModal
          initialCheckResult={updateCheckResult}
          autoStart={updateModalState.autoStart}
          onUpdateStateChange={(res) => setUpdateCheckResult(res)}
          onClose={() => setUpdateModalState({ open: false, autoStart: false })}
        />
      )}

      {holdPreview && (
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
      )}

      {activePreview && (
        <FilePreviewModal
          entry={activePreview.entry}
          bytes={activePreview.bytes}
          onClose={() => setActivePreview(null)}
          onDownload={downloadOrShareFile}
          onSaveText={async (id, newBytes) => {
            const updated = await updateFileBlob(id, newBytes);
            await refreshData();
            if (updated) {
              setActivePreview({ entry: updated, bytes: newBytes });
            }
          }}
        />
      )}

      {activePdf && (
        <PdfEditorModal
          entry={activePdf.entry}
          initialBytes={activePdf.bytes}
          savedSignatures={signatures}
          onClose={() => setActivePdf(null)}
          onOverwritePdf={async (id, updatedBytes) => {
            const updated = await updateFileBlob(id, updatedBytes);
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
          onClose={() => setActiveDoc(null)}
          onRequestGoogleSignIn={async () => {
            setCloudConnectTarget({ provider: 'google-drive' });
            notify('Connectez votre compte Google Drive (jeton Bearer, code ou OAuth).');
            return false;
          }}
          onSaveLocalDocx={async (fileId, name, parentId, bytes) => {
            if (fileId) {
              const updated = await updateFileBlob(fileId, bytes, name);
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
                setPromptDialog(null);
                await fn(val);
              }}
              className="space-y-4"
            >
              <input
                type="text"
                autoFocus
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

      {selectedIds.size > 0 && (
        <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-40 w-[calc(100%-2rem)] max-w-md bg-slate-900 text-white rounded-2xl shadow-2xl px-4 py-3 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs sm:text-sm font-semibold tabular-nums">
              {selectedIds.size} élément{selectedIds.size > 1 ? 's' : ''} sélectionné{selectedIds.size > 1 ? 's' : ''}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={clearSelection}
              className="h-9 px-3 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-medium transition-colors"
            >
              Annuler
            </button>
            {!(browseView.kind === 'category' && browseView.category === 'trash') && (
              <button
                type="button"
                onClick={() => {
                  const chosen = files.filter(
                    (f) => selectedIds.has(f.id) && !f.isSystem && !f.trashed
                  );
                  if (chosen.length > 0) {
                    setMoveModalSource({ kind: 'local', entries: chosen });
                  }
                }}
                className="h-9 px-3.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors"
              >
                <FolderInput className="w-3.5 h-3.5" />
                Déplacer
              </button>
            )}
            <button
              type="button"
              onClick={() =>
                setConfirmDeleteModal({
                  ids: Array.from(selectedIds),
                  fromTrash:
                    browseView.kind === 'category' && browseView.category === 'trash',
                })
              }
              className="h-9 px-3.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Supprimer
            </button>
          </div>
        </div>
      )}

      {confirmDeleteModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/55 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="w-full sm:max-w-md bg-white rounded-t-3xl sm:rounded-2xl shadow-2xl p-5 space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-rose-50 text-rose-600 flex items-center justify-center shrink-0">
                <Trash2 className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  Supprimer {confirmDeleteModal.ids.length} élément{confirmDeleteModal.ids.length > 1 ? 's' : ''} ?
                </h3>
                <p className="text-xs text-slate-600 mt-1">
                  La suppression définitive retire les fichiers de Pivot et les efface également de votre appareil mobile / dossier synchronisé.
                </p>
              </div>
            </div>

            <div className="flex flex-col gap-2 pt-1">
              <button
                type="button"
                onClick={async () => {
                  const ids = confirmDeleteModal.ids;
                  setConfirmDeleteModal(null);
                  const res = await permanentlyDeleteMultipleFiles(ids, {
                    syncToDevice: true,
                  });
                  clearSelection();
                  await refreshData();
                  if (res.deviceSyncFailures > 0) {
                    notify(
                      `${res.deletedCount} supprimé(s) (${res.deviceSyncFailures} fichier(s) protégé(s) sur l’appareil).`
                    );
                  } else {
                    notify(
                      `${res.deletedCount} élément(s) supprimé(s) et synchronisé(s) avec le mobile.`
                    );
                  }
                }}
                className="w-full h-11 rounded-xl bg-rose-600 text-white text-sm font-semibold hover:bg-rose-700 transition-colors"
              >
                Supprimer définitivement (+ mobile)
              </button>

              {!confirmDeleteModal.fromTrash && (
                <button
                  type="button"
                  onClick={async () => {
                    const ids = confirmDeleteModal.ids;
                    setConfirmDeleteModal(null);
                    await trashMultipleFiles(ids);
                    clearSelection();
                    await refreshData();
                    notify(`${ids.length} élément(s) déplacé(s) vers la Corbeille.`);
                  }}
                  className="w-full h-11 rounded-xl bg-slate-100 text-slate-800 text-sm font-medium hover:bg-slate-200 transition-colors"
                >
                  Déplacer dans la Corbeille Pivot
                </button>
              )}

              <button
                type="button"
                onClick={() => setConfirmDeleteModal(null)}
                className="w-full h-11 rounded-xl border border-slate-200 text-slate-700 text-sm font-medium hover:bg-slate-50 transition-colors"
              >
                Annuler
              </button>
            </div>
          </div>
        </div>
      )}

      {statusMessage && (
        <div className="fixed bottom-5 left-1/2 -translate-x-1/2 z-50 bg-slate-900 text-white text-xs sm:text-sm font-medium px-4 py-2.5 rounded-xl shadow-xl">
          {statusMessage}
        </div>
      )}
    </div>
  );
}
