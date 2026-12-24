import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  ChevronRight,
  Cloud,
  Copy,
  Download,
  File,
  FileArchive,
  FileText,
  Folder,
  FolderInput,
  FolderPlus,
  HardDrive,
  Image as ImageIcon,
  Loader2,
  Music,
  RefreshCw,
  Scissors,
  Search,
  Server,
  ShieldAlert,
  Smartphone,
  Video,
  Wifi,
  X,
} from 'lucide-react';
import { Capacitor } from '@capacitor/core';
import type {
  CloudAccount,
  DesktopDriveInfo,
  DesktopFsItem,
  DesktopUserFolder,
  FileEntry,
  NetworkConnection,
} from '../types/files';
import {
  ROOT_IDS,
  createFolder,
  formatBytes,
  joinDesktopFsPath,
  mapDeviceDirPathToPivotRoot,
  type MoveDestination,
} from '../services/fileStore';
import {
  createDesktopFolder,
  getMobileStorageRoots,
  listDesktopDirectory,
  listDesktopDrives,
  listDesktopUserFolders,
} from '../services/deviceSyncService';
import {
  type DeviceDirectoryItem,
  type DeviceStorageRoot,
  PivotDeviceSync,
} from '../services/pivotDevicePlugin';
import {
  type DiscoveredLanHost,
  type LanRemoteItem,
  browseFtpShare,
  browseSmbShare,
  browseWifiLanShare,
  createRemoteFolder,
  isElectronDesktop,
  probeLanEndpoint,
} from '../services/lanWifiService';
import {
  createCloudFolder,
  getCloudProviderMeta,
  listCloudFolder,
} from '../services/cloudStorageService';
import {
  cancelTransferTask,
  formatTransferEta,
  formatTransferSpeed,
  markTaskDisplayedInline,
  useTransferTask,
} from '../services/transferManager';

interface MoveFilesModalProps {
  itemsToMove: FileEntry[];
  allFiles: FileEntry[];
  onClose: () => void;
  onConfirmMove: (destination: MoveDestination) => Promise<string | void>;
  onRequestAllFilesAccess?: () => Promise<void>;
  onFolderCreated?: () => Promise<void>;
  customTitle?: string;
  customSubtitle?: string;
  confirmVerb?: string;
  networks?: NetworkConnection[];
  discoveredLanHosts?: DiscoveredLanHost[];
  lanScanning?: boolean;
  onRefreshLanDiscovery?: () => void;
  cloudAccounts?: CloudAccount[];
  excludeServerId?: string;
  onCloudAccountUpdated?: (updated: CloudAccount) => void;
  allowDeleteSourceToggle?: boolean;
  defaultDeleteSource?: boolean;
  defaultMode?: 'copy' | 'move';
  defaultTab?: 'mobile' | 'pivot' | 'servers' | 'desktop';
  initialDesktopPath?: string;
  initialMobilePath?: string;
}

type ServerBrowseTarget =
  | { kind: 'lan'; conn: NetworkConnection }
  | { kind: 'cloud'; account: CloudAccount };

interface ServerFolderItem {
  name: string;
  path: string;
}

interface ServerFileItem {
  name: string;
  path: string;
  size?: number;
  mimeType?: string;
}

interface DeviceDirectFileItem {
  name: string;
  path: string;
  size: number;
  mimeType?: string;
}

function normalizeForSearch(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

function isNoiseSystemFile(name: string): boolean {
  const lower = name.toLowerCase();
  return name.startsWith('.') || lower === 'desktop.ini' || lower === 'thumbs.db';
}

function renderDirectFileIcon(name: string, mimeType?: string) {
  const lower = name.toLowerCase();
  const mime = (mimeType || '').toLowerCase();
  if (
    mime.startsWith('video/') ||
    /\.(mp4|mkv|avi|mov|webm|wmv|flv|m4v|ts|mpg|mpeg)$/i.test(lower)
  ) {
    return <Video className="w-4 h-4 text-violet-500 shrink-0" />;
  }
  if (
    mime.startsWith('audio/') ||
    /\.(mp3|flac|wav|aac|m4a|ogg|opus|wma)$/i.test(lower)
  ) {
    return <Music className="w-4 h-4 text-pink-500 shrink-0" />;
  }
  if (
    mime.startsWith('image/') ||
    /\.(jpg|jpeg|png|gif|webp|bmp|heic|svg|avif)$/i.test(lower)
  ) {
    return <ImageIcon className="w-4 h-4 text-emerald-500 shrink-0" />;
  }
  if (/\.(zip|rar|7z|tar|gz|bz2|xz|iso)$/i.test(lower)) {
    return <FileArchive className="w-4 h-4 text-orange-500 shrink-0" />;
  }
  if (
    mime.includes('pdf') ||
    mime.includes('word') ||
    mime.includes('text') ||
    /\.(pdf|doc|docx|xls|xlsx|ppt|pptx|txt|csv|md|json|xml|srt|sub)$/i.test(lower)
  ) {
    return <FileText className="w-4 h-4 text-sky-500 shrink-0" />;
  }
  return <File className="w-4 h-4 text-slate-400 shrink-0" />;
}

function resolveLanDirSubPath(
  conn: NetworkConnection,
  currentSubPath: string,
  item: LanRemoteItem
): string {
  if (conn.protocol === 'SMB' && item.smbPath) {
    return item.smbPath.replace(/^\/+|\/+$/g, '');
  }
  if (conn.protocol === 'FTP' && item.ftpPath) {
    return item.ftpPath.replace(/^\/+|\/+$/g, '');
  }
  if (item.url) {
    try {
      const parsed = new URL(item.url);
      const rel = decodeURIComponent(parsed.pathname).replace(/^\/+|\/+$/g, '');
      if (rel) return rel;
    } catch {
      // Ignore malformed URL
    }
  }
  return currentSubPath
    ? `${currentSubPath.replace(/\/+$/, '')}/${item.name}`
    : item.name;
}

function formatDesktopDisplayPath(dirPath: string): string {
  if (!dirPath) return '';
  if (/^mtp:\/\//i.test(dirPath)) {
    const rest = dirPath.replace(/^mtp:\/\//i, '').replace(/\/+$/, '');
    const parts = rest.split('/').filter(Boolean).map((p) => {
      try {
        return decodeURIComponent(p);
      } catch {
        return p;
      }
    });
    return parts.length > 0 ? `Mobile USB · ${parts.join(' / ')}` : 'Mobile USB';
  }
  return dirPath;
}

function getDesktopFolderLeafName(dirPath: string): string {
  if (!dirPath) return 'Disques PC';
  if (/^mtp:\/\//i.test(dirPath)) {
    const rest = dirPath.replace(/^mtp:\/\//i, '').replace(/\/+$/, '');
    const parts = rest.split('/').filter(Boolean);
    const last = parts[parts.length - 1];
    if (!last) return 'Mobile USB';
    try {
      return decodeURIComponent(last);
    } catch {
      return last;
    }
  }
  const trimmed = dirPath.replace(/[\\/]+$/, '');
  const parts = trimmed.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] || dirPath;
}

export const MoveFilesModal: React.FC<MoveFilesModalProps> = ({
  itemsToMove,
  allFiles,
  onClose,
  onConfirmMove,
  onRequestAllFilesAccess,
  onFolderCreated,
  customTitle,
  customSubtitle,
  confirmVerb = 'Déplacer',
  networks = [],
  discoveredLanHosts = [],
  lanScanning = false,
  onRefreshLanDiscovery,
  cloudAccounts = [],
  excludeServerId,
  onCloudAccountUpdated,
  allowDeleteSourceToggle = true,
  defaultDeleteSource = false,
  defaultMode,
  defaultTab,
  initialDesktopPath,
  initialMobilePath,
}) => {
  const isNative = Capacitor.isNativePlatform();
  const isDesktop = !isNative && isElectronDesktop();
  const [browseTab, setBrowseTab] = useState<'mobile' | 'pivot' | 'servers' | 'desktop'>(() => {
    if (defaultTab === 'mobile' && !isNative) {
      return isDesktop ? 'desktop' : 'servers';
    }
    if (defaultTab === 'desktop' && !isDesktop) {
      return isNative ? 'mobile' : 'servers';
    }
    if (defaultTab && defaultTab !== 'pivot') return defaultTab;
    if (isNative) return 'mobile';
    if (isDesktop) return 'desktop';
    return 'servers';
  });

  // Explicit Move vs Copy mode across all destinations (never delete source unless user chooses Déplacer)
  const [transferMode, setTransferMode] = useState<'move' | 'copy'>(() => {
    if (defaultMode) return defaultMode;
    if (defaultDeleteSource) return 'move';
    const lowerVerb = confirmVerb.toLowerCase();
    if (lowerVerb.includes('déplac') || lowerVerb.includes('deplac')) return 'move';
    return 'copy';
  });

  // Android real storage browser state
  const [mobileRoots, setMobileRoots] = useState<DeviceStorageRoot[]>([]);
  const [rootPath, setRootPath] = useState('/storage/emulated/0');
  const [rootLabel, setRootLabel] = useState('Stockage interne');
  const [currentPath, setCurrentPath] = useState('/storage/emulated/0');
  const [parentPath, setParentPath] = useState('');
  const [allFilesAccess, setAllFilesAccess] = useState(true);
  const [deviceDirs, setDeviceDirs] = useState<DeviceDirectoryItem[]>([]);
  const [deviceFiles, setDeviceFiles] = useState<DeviceDirectFileItem[]>([]);
  const [loadingDirs, setLoadingDirs] = useState(false);
  const [dirError, setDirError] = useState<string | null>(null);

  // Windows Desktop drives & folder browser state
  const [desktopDrives, setDesktopDrives] = useState<DesktopDriveInfo[]>([]);
  const [desktopUserFolders, setDesktopUserFolders] = useState<DesktopUserFolder[]>([]);
  const [desktopPath, setDesktopPath] = useState<string>('');
  const [desktopParentPath, setDesktopParentPath] = useState<string | null>(null);
  const [desktopDirs, setDesktopDirs] = useState<DesktopFsItem[]>([]);
  const [desktopFiles, setDesktopFiles] = useState<DesktopFsItem[]>([]);
  const [loadingDesktop, setLoadingDesktop] = useState(false);
  const [desktopError, setDesktopError] = useState<string | null>(null);

  // Pivot folder browser state
  const [pivotParentId, setPivotParentId] = useState<string>(ROOT_IDS.PRIMARY);

  // Registered Servers & Cloud browser state
  const [selectedServer, setSelectedServer] = useState<ServerBrowseTarget | null>(null);
  const [serverSubPath, setServerSubPath] = useState('');
  const [serverFolders, setServerFolders] = useState<ServerFolderItem[]>([]);
  const [serverFiles, setServerFiles] = useState<ServerFileItem[]>([]);
  const [serverTrail, setServerTrail] = useState<Array<{ path: string; label: string }>>([]);
  const [loadingServerFolders, setLoadingServerFolders] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [probingHostKey, setProbingHostKey] = useState<string | null>(null);
  const [probedHostOverrides, setProbedHostOverrides] = useState<
    Record<string, DiscoveredLanHost>
  >({});

  // Search filter across current folder (subfolders + direct files) or servers list
  const [searchQuery, setSearchQuery] = useState('');

  // Create subfolder inline input
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [activeTaskId, setActiveTaskId] = useState<string | null>(null);
  const desktopPathRef = useRef<string>('');
  const activeTask = useTransferTask(activeTaskId);

  useEffect(() => {
    if (!activeTaskId) return;
    markTaskDisplayedInline(activeTaskId, true);
    return () => {
      markTaskDisplayedInline(activeTaskId, false);
    };
  }, [activeTaskId]);

  useEffect(() => {
    if (!activeTask || activeTask.status !== 'done') return;
    const timer = window.setTimeout(() => {
      markTaskDisplayedInline(activeTask.id, false);
      onClose();
    }, 550);
    return () => window.clearTimeout(timer);
  }, [activeTask, onClose]);

  const visibleNetworks = useMemo(
    () => networks.filter((n) => n.id !== excludeServerId),
    [networks, excludeServerId]
  );

  const visibleCloudAccounts = useMemo(
    () => cloudAccounts.filter((c) => c.id !== excludeServerId),
    [cloudAccounts, excludeServerId]
  );

  const mtpDesktopDrives = useMemo(
    () => desktopDrives.filter((d) => Boolean(d.isMtp || d.driveType === 'mobile-usb')),
    [desktopDrives]
  );

  const standardDesktopDrives = useMemo(
    () => desktopDrives.filter((d) => !d.isMtp && d.driveType !== 'mobile-usb'),
    [desktopDrives]
  );

  const extraDiscoveredHosts = useMemo(() => {
    const merged = new Map<string, DiscoveredLanHost>();
    for (const host of discoveredLanHosts) {
      const effective = probedHostOverrides[host.host] || host;
      const dedupeKey = `${effective.host.toLowerCase()}:${effective.port}`;
      if (!merged.has(dedupeKey)) {
        merged.set(dedupeKey, effective);
      }
    }
    for (const override of Object.values(probedHostOverrides)) {
      const dedupeKey = `${override.host.toLowerCase()}:${override.port}`;
      merged.set(dedupeKey, override);
    }

    const filtered: DiscoveredLanHost[] = [];
    for (const item of merged.values()) {
      const isPassive = item.shareAvailable === false;
      if (isPassive) continue;
      if (`discovered-${item.id}` === excludeServerId) continue;
      if (
        !isPassive &&
        Array.from(merged.values()).some(
          (x) => x.host.toLowerCase() === item.host.toLowerCase() && x.shareAvailable !== false && x.id !== item.id
        )
      ) {
        // Keep distinct active ports on same host
      } else if (
        isPassive &&
        Array.from(merged.values()).some(
          (x) => x.host.toLowerCase() === item.host.toLowerCase() && x.shareAvailable !== false
        )
      ) {
        continue;
      }
      const alreadySaved = networks.some(
        (n) =>
          n.host.toLowerCase() === item.host.toLowerCase() &&
          (isPassive || n.port === item.port)
      );
      if (alreadySaved) continue;
      filtered.push(item);
    }

    return filtered.sort((a, b) => {
      const aActive = a.shareAvailable !== false ? 0 : 1;
      const bActive = b.shareAvailable !== false ? 0 : 1;
      if (aActive !== bActive) return aActive - bActive;
      const aMob = a.deviceType === 'mobile' ? 0 : 1;
      const bMob = b.deviceType === 'mobile' ? 0 : 1;
      if (aMob !== bMob) return aMob - bMob;
      return a.latencyMs - b.latencyMs;
    });
  }, [discoveredLanHosts, excludeServerId, networks, probedHostOverrides]);

  const discoveredToTempConn = useCallback(
    (item: DiscoveredLanHost): NetworkConnection => {
      const isPassive = item.shareAvailable === false;
      const isMobileDevice = item.deviceType === 'mobile';
      return {
        id: `discovered-${item.id}`,
        name: item.name,
        protocol: isPassive ? (isMobileDevice ? 'Wi-Fi (LAN)' : 'SMB') : item.protocol,
        host: item.host,
        port: isPassive ? (isMobileDevice ? 8765 : 445) : item.port,
        username: 'anonymous',
        anonymous: true,
        connected: true,
        lastSyncedAt: Date.now(),
      };
    },
    []
  );

  const totalServerCount =
    visibleNetworks.length + visibleCloudAccounts.length + extraDiscoveredHosts.length;

  const movingFolderIds = useMemo(
    () => new Set(itemsToMove.filter((i) => i.kind === 'folder').map((i) => i.id)),
    [itemsToMove]
  );

  const loadAndroidDirectories = useCallback(
    async (pathToLoad: string, overrideRoot?: { path: string; label: string }) => {
      setLoadingDirs(true);
      setDirError(null);
      setSearchQuery('');
      try {
        const [res, rootsRes] = await Promise.all([
          PivotDeviceSync.listDeviceDirectoryContents({
            dirPath: pathToLoad || undefined,
          }).catch(() =>
            PivotDeviceSync.listDeviceDirectories({
              parentPath: pathToLoad || undefined,
            }).then((dirsOnly) => ({ ...dirsOnly, files: [] }))
          ),
          getMobileStorageRoots().catch(() => null),
        ]);
        const discoveredRoots = rootsRes?.roots || [];
        if (discoveredRoots.length > 0) {
          setMobileRoots(discoveredRoots);
        }
        const effectiveCurr = res.currentPath || pathToLoad || res.rootPath || '/storage/emulated/0';
        const matchedRoot =
          overrideRoot ||
          discoveredRoots.find(
            (r) =>
              effectiveCurr === r.path ||
              effectiveCurr.startsWith(`${r.path.replace(/\/+$/, '')}/`)
          );
        const resolvedRootPath = matchedRoot?.path || res.rootPath || '/storage/emulated/0';
        setRootPath(resolvedRootPath);
        setRootLabel(
          matchedRoot?.label ||
            (resolvedRootPath === '/storage/emulated/0'
              ? 'Stockage interne'
              : resolvedRootPath.split('/').filter(Boolean).pop() || 'Stockage')
        );
        setCurrentPath(effectiveCurr);
        setParentPath(res.parentPath || '');
        setAllFilesAccess(
          rootsRes ? Boolean(rootsRes.allFilesAccess) : Boolean(res.allFilesAccess)
        );
        setDeviceDirs(
          (res.directories || []).filter((d) => !d.name.startsWith('.'))
        );
        setDeviceFiles(
          (res.files || [])
            .filter((f) => !isNoiseSystemFile(f.name))
            .sort((a, b) => a.name.localeCompare(b.name, 'fr'))
            .map((f) => ({
              name: f.name,
              path: f.path || f.uri || f.name,
              size: Number(f.size) || 0,
              mimeType: f.mimeType,
            }))
        );
      } catch (err) {
        setDeviceFiles([]);
        setDirError(
          err instanceof Error
            ? err.message
            : 'Impossible de charger les dossiers du mobile.'
        );
      } finally {
        setLoadingDirs(false);
      }
    },
    []
  );

  useEffect(() => {
    if (browseTab === 'mobile' && isNative) {
      void loadAndroidDirectories(initialMobilePath || '');
    }
  }, [browseTab, initialMobilePath, isNative, loadAndroidDirectories]);

  const loadDesktopDrivesAndDir = useCallback(
    async (targetDirPath?: string, forceDriveRefresh = false) => {
      setLoadingDesktop(true);
      setDesktopError(null);
      setCreatingFolder(false);
      setSearchQuery('');
      try {
        const [drives, userFolders] = await Promise.all([
          listDesktopDrives(forceDriveRefresh),
          listDesktopUserFolders(),
        ]);
        setDesktopDrives(drives);
        setDesktopUserFolders(userFolders);
        const nextPath =
          targetDirPath !== undefined
            ? targetDirPath
            : desktopPathRef.current || userFolders[0]?.path || drives[0]?.rootPath || '';
        if (!nextPath) {
          setDesktopDirs([]);
          setDesktopFiles([]);
          desktopPathRef.current = '';
          setDesktopPath('');
          setDesktopParentPath(null);
          return;
        }
        const listing = await listDesktopDirectory(nextPath);
        desktopPathRef.current = listing.path;
        setDesktopPath(listing.path);
        setDesktopParentPath(listing.parentPath);
        setDesktopDirs(listing.items.filter((i) => i.isDirectory));
        setDesktopFiles(
          listing.items
            .filter((i) => !i.isDirectory && !isNoiseSystemFile(i.name))
            .sort((a, b) => a.name.localeCompare(b.name, 'fr'))
        );
      } catch (err) {
        setDesktopFiles([]);
        setDesktopError(
          err instanceof Error ? err.message : 'Impossible de lire ce disque PC.'
        );
      } finally {
        setLoadingDesktop(false);
      }
    },
    []
  );

  useEffect(() => {
    if (browseTab === 'desktop' && isDesktop) {
      void loadDesktopDrivesAndDir(initialDesktopPath || undefined, true);
    }
  }, [browseTab, initialDesktopPath, isDesktop, loadDesktopDrivesAndDir]);

  const loadServerDirectory = useCallback(
    async (
      target: ServerBrowseTarget,
      targetPath: string,
      nextTrail?: Array<{ path: string; label: string }>
    ) => {
      setSelectedServer(target);
      setServerSubPath(targetPath);
      if (nextTrail) {
        setServerTrail(nextTrail);
      }
      setLoadingServerFolders(true);
      setServerError(null);
      setCreatingFolder(false);
      setSearchQuery('');
      try {
        if (target.kind === 'lan') {
          const list =
            target.conn.protocol === 'SMB'
              ? (await browseSmbShare(target.conn, targetPath)).items
              : target.conn.protocol === 'FTP'
              ? await browseFtpShare(target.conn, targetPath)
              : await browseWifiLanShare(
                  target.conn.host,
                  target.conn.port,
                  targetPath,
                  target.conn.username,
                  target.conn.password,
                  target.conn.anonymous
                );
          setServerFolders(
            list
              .filter((item) => item.isDirectory && !item.name.startsWith('.'))
              .sort((a, b) => a.name.localeCompare(b.name, 'fr'))
              .map((item) => ({
                name: item.name,
                path: resolveLanDirSubPath(target.conn, targetPath, item),
              }))
          );
          setServerFiles(
            list
              .filter((item) => !item.isDirectory && !isNoiseSystemFile(item.name))
              .sort((a, b) => a.name.localeCompare(b.name, 'fr'))
              .map((item) => ({
                name: item.name,
                path: resolveLanDirSubPath(target.conn, targetPath, item),
                size: typeof item.size === 'number' ? item.size : undefined,
              }))
          );
        } else {
          const list = await listCloudFolder(
            target.account,
            targetPath,
            onCloudAccountUpdated
          );
          setServerFolders(
            list
              .filter((item) => item.isDirectory && !item.name.startsWith('.'))
              .sort((a, b) => a.name.localeCompare(b.name, 'fr'))
              .map((item) => ({
                name: item.name,
                path: item.path,
              }))
          );
          setServerFiles(
            list
              .filter((item) => !item.isDirectory && !isNoiseSystemFile(item.name))
              .sort((a, b) => a.name.localeCompare(b.name, 'fr'))
              .map((item) => ({
                name: item.name,
                path: item.path,
                size: typeof item.size === 'number' ? item.size : undefined,
                mimeType: item.mimeType,
              }))
          );
        }
      } catch (err) {
        setServerFolders([]);
        setServerFiles([]);
        setServerError(
          err instanceof Error
            ? err.message
            : 'Impossible de lire les dossiers de ce serveur.'
        );
      } finally {
        setLoadingServerFolders(false);
      }
    },
    [onCloudAccountUpdated]
  );

  const handleOpenDiscoveredHost = useCallback(
    async (item: DiscoveredLanHost) => {
      const isPassive = item.shareAvailable === false;
      if (!isPassive) {
        const tempConn = discoveredToTempConn(item);
        const startPath =
          tempConn.protocol === 'SMB' && tempConn.shareName
            ? tempConn.shareName.replace(/^\/+|\/+$/g, '')
            : '';
        setBrowseTab('servers');
        void loadServerDirectory({ kind: 'lan', conn: tempConn }, startPath, []);
        return;
      }

      setProbingHostKey(item.id);
      setServerError(null);
      try {
        const candidatePorts: Array<{
          port: number;
          protocol: NetworkConnection['protocol'];
        }> = [
          { port: 8765, protocol: 'Wi-Fi (LAN)' },
          { port: 445, protocol: 'SMB' },
          { port: 21, protocol: 'FTP' },
          { port: 2121, protocol: 'FTP' },
          { port: 5005, protocol: 'WebDAV' },
          { port: 80, protocol: 'Wi-Fi (LAN)' },
          { port: 8080, protocol: 'Wi-Fi (LAN)' },
        ];
        let firstHit: DiscoveredLanHost | null = null;
        for (const c of candidatePorts) {
          const hit = await probeLanEndpoint(
            item.host,
            c.port,
            1000,
            undefined,
            c.protocol
          );
          if (hit) {
            firstHit = hit;
            break;
          }
        }
        if (firstHit) {
          const resolvedHit: DiscoveredLanHost = {
            ...firstHit,
            name: item.name && item.name !== item.host ? item.name : firstHit.name,
            deviceType: firstHit.deviceType || item.deviceType,
          };
          setProbedHostOverrides((prev) => ({
            ...prev,
            [item.host]: resolvedHit,
          }));
          const tempConn = discoveredToTempConn(resolvedHit);
          setBrowseTab('servers');
          void loadServerDirectory({ kind: 'lan', conn: tempConn }, '', []);
        } else {
          setServerError(
            `Aucun partage ouvert détecté sur ${item.host}. Ouvrez Pivot sur le mobile (ou activez le partage SMB/FTP).`
          );
        }
      } finally {
        setProbingHostKey(null);
      }
    },
    [discoveredToTempConn, loadServerDirectory]
  );

  const androidQuickShortcuts = useMemo(
    () => [
      { label: 'Racine', path: rootPath, icon: HardDrive },
      { label: 'Documents', path: `${rootPath}/Documents`, icon: FileText },
      { label: 'Téléchargements', path: `${rootPath}/Download`, icon: Download },
      { label: 'DCIM', path: `${rootPath}/DCIM`, icon: ImageIcon },
      { label: 'Pictures', path: `${rootPath}/Pictures`, icon: ImageIcon },
      { label: 'Movies', path: `${rootPath}/Movies`, icon: Video },
      { label: 'Music', path: `${rootPath}/Music`, icon: Music },
    ],
    [rootPath]
  );

  const currentAndroidFolderName = useMemo(() => {
    if (!currentPath || currentPath === rootPath) return rootLabel || 'Stockage interne';
    const parts = currentPath.split('/').filter(Boolean);
    return parts[parts.length - 1] || rootLabel || 'Stockage interne';
  }, [currentPath, rootPath, rootLabel]);

  const androidBreadcrumb = useMemo(() => {
    const label = rootLabel || 'Stockage interne';
    if (!currentPath || currentPath === rootPath) return label;
    const rel = currentPath.startsWith(rootPath)
      ? currentPath.slice(rootPath.length).replace(/^\/+/, '')
      : currentPath;
    return rel ? `${label} / ${rel}` : label;
  }, [currentPath, rootPath, rootLabel]);

  // Pivot virtual folder children
  const pivotSubfolders = useMemo(() => {
    return allFiles
      .filter(
        (f) =>
          !f.trashed &&
          f.kind === 'folder' &&
          f.parentId === pivotParentId &&
          !movingFolderIds.has(f.id) &&
          !f.name.startsWith('.')
      )
      .sort((a, b) => a.name.localeCompare(b.name, 'fr'));
  }, [allFiles, pivotParentId, movingFolderIds]);

  const pivotDirectFiles = useMemo(() => {
    return allFiles
      .filter(
        (f) =>
          !f.trashed &&
          f.kind !== 'folder' &&
          f.parentId === pivotParentId &&
          !isNoiseSystemFile(f.name)
      )
      .sort((a, b) => a.name.localeCompare(b.name, 'fr'));
  }, [allFiles, pivotParentId]);

  const normalizedSearch = useMemo(
    () => normalizeForSearch(searchQuery.trim()),
    [searchQuery]
  );
  const isSearching = normalizedSearch.length > 0;

  const filteredDeviceDirs = useMemo(() => {
    if (!normalizedSearch) return deviceDirs;
    return deviceDirs.filter((d) =>
      normalizeForSearch(d.name).includes(normalizedSearch)
    );
  }, [deviceDirs, normalizedSearch]);

  const filteredDeviceFiles = useMemo(() => {
    if (!normalizedSearch) return deviceFiles;
    return deviceFiles.filter((f) =>
      normalizeForSearch(f.name).includes(normalizedSearch)
    );
  }, [deviceFiles, normalizedSearch]);

  const filteredDesktopDirs = useMemo(() => {
    if (!normalizedSearch) return desktopDirs;
    return desktopDirs.filter((d) =>
      normalizeForSearch(d.name).includes(normalizedSearch)
    );
  }, [desktopDirs, normalizedSearch]);

  const filteredDesktopFiles = useMemo(() => {
    if (!normalizedSearch) return desktopFiles;
    return desktopFiles.filter((f) =>
      normalizeForSearch(f.name).includes(normalizedSearch)
    );
  }, [desktopFiles, normalizedSearch]);

  const filteredServerFolders = useMemo(() => {
    if (!normalizedSearch) return serverFolders;
    return serverFolders.filter((d) =>
      normalizeForSearch(d.name).includes(normalizedSearch)
    );
  }, [serverFolders, normalizedSearch]);

  const filteredServerFiles = useMemo(() => {
    if (!normalizedSearch) return serverFiles;
    return serverFiles.filter((f) =>
      normalizeForSearch(f.name).includes(normalizedSearch)
    );
  }, [serverFiles, normalizedSearch]);

  const filteredPivotSubfolders = useMemo(() => {
    if (!normalizedSearch) return pivotSubfolders;
    return pivotSubfolders.filter((d) =>
      normalizeForSearch(d.name).includes(normalizedSearch)
    );
  }, [pivotSubfolders, normalizedSearch]);

  const filteredPivotDirectFiles = useMemo(() => {
    if (!normalizedSearch) return pivotDirectFiles;
    return pivotDirectFiles.filter((f) =>
      normalizeForSearch(f.name).includes(normalizedSearch)
    );
  }, [pivotDirectFiles, normalizedSearch]);

  const filteredExtraDiscoveredHosts = useMemo(() => {
    if (!normalizedSearch) return extraDiscoveredHosts;
    return extraDiscoveredHosts.filter((h) =>
      normalizeForSearch(`${h.name} ${h.host} ${h.protocol}`).includes(normalizedSearch)
    );
  }, [extraDiscoveredHosts, normalizedSearch]);

  const filteredVisibleNetworks = useMemo(() => {
    if (!normalizedSearch) return visibleNetworks;
    return visibleNetworks.filter((n) =>
      normalizeForSearch(`${n.name} ${n.host} ${n.protocol}`).includes(normalizedSearch)
    );
  }, [visibleNetworks, normalizedSearch]);

  const filteredVisibleCloudAccounts = useMemo(() => {
    if (!normalizedSearch) return visibleCloudAccounts;
    return visibleCloudAccounts.filter((c) =>
      normalizeForSearch(`${c.name} ${c.provider} ${c.email || ''}`).includes(normalizedSearch)
    );
  }, [visibleCloudAccounts, normalizedSearch]);

  const filteredServerRootCount =
    filteredExtraDiscoveredHosts.length +
    filteredVisibleNetworks.length +
    filteredVisibleCloudAccounts.length;

  const currentPivotFolder = useMemo(
    () => allFiles.find((f) => f.id === pivotParentId) || null,
    [allFiles, pivotParentId]
  );

  const currentPivotTitle = useMemo(() => {
    if (pivotParentId === ROOT_IDS.PRIMARY) return 'Stockage principal';
    return currentPivotFolder?.name || 'Dossier Pivot';
  }, [pivotParentId, currentPivotFolder]);

  const canCreateServerFolder = useMemo(() => {
    if (!selectedServer) return false;
    if (selectedServer.kind === 'cloud') return true;
    return (
      selectedServer.conn.protocol === 'SMB' ||
      selectedServer.conn.protocol === 'FTP' ||
      selectedServer.conn.protocol === 'WebDAV'
    );
  }, [selectedServer]);

  const serverCurrentLabel = useMemo(() => {
    if (!selectedServer) return 'Serveurs';
    const baseName =
      selectedServer.kind === 'lan'
        ? selectedServer.conn.name
        : selectedServer.account.name;
    if (serverTrail.length > 0) {
      return serverTrail[serverTrail.length - 1].label;
    }
    if (serverSubPath) {
      return serverSubPath.split('/').filter(Boolean).pop() || baseName;
    }
    return baseName;
  }, [selectedServer, serverTrail, serverSubPath]);

  const serverBreadcrumb = useMemo(() => {
    if (!selectedServer) return '';
    const baseName =
      selectedServer.kind === 'lan'
        ? selectedServer.conn.name
        : selectedServer.account.name;
    if (serverTrail.length > 0) {
      return `${baseName} / ${serverTrail.map((t) => t.label).join(' / ')}`;
    }
    if (serverSubPath) {
      return `${baseName} / ${serverSubPath}`;
    }
    return `${baseName} (Racine)`;
  }, [selectedServer, serverTrail, serverSubPath]);

  const handleCreateSubfolder = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newFolderName.trim();
    if (!clean) return;
    setSubmitting(true);
    setDirError(null);
    setServerError(null);
    try {
      if (browseTab === 'mobile' && isNative) {
        const res = await PivotDeviceSync.createDeviceDirectory({
          parentPath: currentPath,
          name: clean,
        });
        if (!res.created) {
          if (res.needsAllFilesAccess) {
            setDirError(
              'Autorisez « Accès tous les fichiers » pour créer un dossier ici.'
            );
          } else {
            setDirError('Impossible de créer le dossier à cet emplacement.');
          }
          return;
        }
        setNewFolderName('');
        setCreatingFolder(false);
        await loadAndroidDirectories(res.path || currentPath);
      } else if (browseTab === 'desktop' && isDesktop) {
        if (!desktopPath) return;
        const targetNewDir = joinDesktopFsPath(desktopPath, clean);
        await createDesktopFolder(targetNewDir);
        setNewFolderName('');
        setCreatingFolder(false);
        await loadDesktopDrivesAndDir(targetNewDir);
      } else if (browseTab === 'servers' && selectedServer) {
        if (selectedServer.kind === 'lan') {
          await createRemoteFolder(selectedServer.conn, serverSubPath, clean);
        } else {
          await createCloudFolder(
            selectedServer.account,
            serverSubPath,
            clean,
            onCloudAccountUpdated
          );
        }
        setNewFolderName('');
        setCreatingFolder(false);
        await loadServerDirectory(selectedServer, serverSubPath, serverTrail);
      } else {
        const created = await createFolder(clean, pivotParentId);
        setNewFolderName('');
        setCreatingFolder(false);
        setPivotParentId(created.id);
        if (onFolderCreated) await onFolderCreated();
      }
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Erreur lors de la création du dossier.';
      if (browseTab === 'servers') {
        setServerError(msg);
      } else if (browseTab === 'desktop') {
        setDesktopError(msg);
      } else {
        setDirError(msg);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const needsSmbShareSelection = Boolean(
    browseTab === 'servers' &&
      selectedServer?.kind === 'lan' &&
      selectedServer.conn.protocol === 'SMB' &&
      !serverSubPath.trim()
  );

  const handleMoveHere = async () => {
    if (browseTab === 'servers' && (!selectedServer || needsSmbShareSelection)) return;
    if (browseTab === 'desktop' && !desktopPath) return;
    setSubmitting(true);
    try {
      const effectiveMode: 'copy' | 'move' = allowDeleteSourceToggle
        ? transferMode
        : defaultMode || 'copy';
      const deleteSource = effectiveMode === 'move';
      let resultTaskId: string | void;
      if (browseTab === 'mobile' && isNative) {
        const sampleKind = itemsToMove[0]?.kind || 'document';
        resultTaskId = await onConfirmMove({
          kind: 'android-path',
          dirPath: currentPath,
          folderName: currentAndroidFolderName,
          pivotParentId: mapDeviceDirPathToPivotRoot(currentPath, sampleKind),
          mode: effectiveMode,
        });
      } else if (browseTab === 'desktop' && isDesktop) {
        const driveLabel = getDesktopFolderLeafName(desktopPath);
        resultTaskId = await onConfirmMove({
          kind: 'desktop-path',
          dirPath: desktopPath,
          driveLabel,
          mode: effectiveMode,
        });
      } else if (browseTab === 'servers' && selectedServer) {
        if (selectedServer.kind === 'lan') {
          resultTaskId = await onConfirmMove({
            kind: 'lan-server',
            connection: selectedServer.conn,
            subPath: serverSubPath,
            deleteSource,
            mode: effectiveMode,
          });
        } else {
          resultTaskId = await onConfirmMove({
            kind: 'cloud-account',
            account: selectedServer.account,
            folderPathOrId: serverSubPath,
            deleteSource,
            mode: effectiveMode,
          });
        }
      } else {
        resultTaskId = await onConfirmMove({
          kind: 'pivot-folder',
          folderId: pivotParentId,
          mode: effectiveMode,
        });
      }
      if (typeof resultTaskId === 'string' && resultTaskId) {
        setActiveTaskId(resultTaskId);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const actionVerb = transferMode === 'move' ? 'Déplacer' : 'Copier';

  const summaryLabel =
    customTitle ||
    (itemsToMove.length === 1
      ? `${actionVerb} « ${itemsToMove[0].name} »`
      : `${actionVerb} ${itemsToMove.length} éléments`);

  const ctaVerb = actionVerb;

  const desktopCurrentLabel = useMemo(
    () => getDesktopFolderLeafName(desktopPath),
    [desktopPath]
  );

  const destinationDisplayName =
    browseTab === 'mobile' && isNative
      ? currentAndroidFolderName
      : browseTab === 'desktop' && isDesktop
      ? desktopCurrentLabel
      : browseTab === 'servers'
      ? serverCurrentLabel
      : currentPivotTitle;

  const canNavigateServerUp = Boolean(
    selectedServer &&
      (serverTrail.length > 0 ||
        (selectedServer.kind === 'lan'
          ? serverSubPath &&
            serverSubPath !==
              (selectedServer.conn.shareName?.replace(/^\/+|\/+$/g, '') || '')
          : Boolean(serverSubPath)))
  );

  const handleServerNavigateUp = () => {
    if (!selectedServer) return;
    if (serverTrail.length > 0) {
      const nextTrail = serverTrail.slice(0, -1);
      const rootFallback =
        selectedServer.kind === 'lan' &&
        selectedServer.conn.protocol === 'SMB' &&
        selectedServer.conn.shareName
          ? selectedServer.conn.shareName.replace(/^\/+|\/+$/g, '')
          : '';
      const nextPath =
        nextTrail.length > 0
          ? nextTrail[nextTrail.length - 1].path
          : rootFallback;
      void loadServerDirectory(selectedServer, nextPath, nextTrail);
      return;
    }
    const parts = serverSubPath.split('/').filter(Boolean);
    parts.pop();
    void loadServerDirectory(selectedServer, parts.join('/'), []);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget && activeTask) {
          onClose();
        }
      }}
      className="fixed inset-0 z-50 bg-slate-950/55 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
    >
      <div className="w-full sm:max-w-lg bg-white rounded-t-3xl sm:rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[88vh]">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100 gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-sky-50 text-sky-600 flex items-center justify-center shrink-0">
              <FolderInput className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-semibold text-slate-900 truncate">
                {summaryLabel}
              </h2>
              <p className="text-xs text-slate-500 truncate">
                {customSubtitle ||
                  'Choisissez un dossier mobile, Pivot ou un serveur enregistré'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer"
            className="min-w-[38px] min-h-[38px] -mr-2 flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Destination Category Tabs */}
        <div className="px-4 pt-3 flex items-center gap-1.5">
          {isNative && (
            <button
              type="button"
              onClick={() => {
                setCreatingFolder(false);
                setSearchQuery('');
                setBrowseTab('mobile');
              }}
              className={`flex-1 h-9 px-2 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap ${
                browseTab === 'mobile'
                  ? 'bg-sky-600 text-white shadow-xs'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              <Smartphone className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">Tout le mobile</span>
            </button>
          )}
          {isDesktop && (
            <button
              type="button"
              onClick={() => {
                setCreatingFolder(false);
                setSearchQuery('');
                setBrowseTab('desktop');
              }}
              className={`flex-1 h-9 px-2 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap ${
                browseTab === 'desktop'
                  ? 'bg-sky-600 text-white shadow-xs'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              <HardDrive className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">Disques PC</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setCreatingFolder(false);
              setSearchQuery('');
              setBrowseTab('servers');
            }}
            className={`flex-1 h-9 px-2 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap ${
              browseTab === 'servers'
                ? 'bg-sky-600 text-white shadow-xs'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            <Server className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">
              Serveurs{totalServerCount > 0 ? ` (${totalServerCount})` : ''}
            </span>
          </button>
        </div>

        {/* Action Mode Selector: Déplacer (supprimer source) vs Copier (garder source) */}
        {allowDeleteSourceToggle && (
          <div className="px-4 pt-2.5">
            <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-slate-100 border border-slate-200/80">
              <button
                type="button"
                onClick={() => setTransferMode('move')}
                className={`px-2.5 py-2 rounded-lg text-left transition-all flex items-center gap-2 ${
                  transferMode === 'move'
                    ? 'bg-white text-slate-900 shadow-xs ring-1 ring-sky-500/40'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <div
                  className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                    transferMode === 'move'
                      ? 'bg-sky-600 text-white'
                      : 'bg-slate-200/80 text-slate-600'
                  }`}
                >
                  <Scissors className="w-3.5 h-3.5" />
                </div>
                <div className="min-w-0">
                  <p className="text-xs font-semibold leading-tight">Déplacer</p>
                  <p className="text-[10px] text-slate-500 truncate">
                    Supprime l’original (sans doublon)
                  </p>
                </div>
              </button>

              <button
                type="button"
                onClick={() => setTransferMode('copy')}
                className={`px-2.5 py-2 rounded-lg text-left transition-all flex items-center gap-2 ${
                  transferMode === 'copy'
                    ? 'bg-white text-slate-900 shadow-xs ring-1 ring-indigo-500/40'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <div
                  className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                    transferMode === 'copy'
                      ? 'bg-indigo-600 text-white'
                      : 'bg-slate-200/80 text-slate-600'
                  }`}
                >
                  <Copy className="w-3.5 h-3.5" />
                </div>
                <div className="min-w-0">
                  <p className="text-xs font-semibold leading-tight">Copier</p>
                  <p className="text-[10px] text-slate-500 truncate">
                    Garde l’original et duplique
                  </p>
                </div>
              </button>
            </div>
          </div>
        )}

        {/* Search Bar for folders, direct files & servers */}
        <div className="px-4 pt-2.5">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 pointer-events-none absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={
                browseTab === 'servers' && !selectedServer
                  ? 'Rechercher un serveur ou appareil...'
                  : 'Rechercher un sous-dossier ou fichier...'
              }
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
              className="w-full h-9 pl-9 pr-8 rounded-xl bg-slate-50 border border-slate-200 text-xs sm:text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-sky-500/40 focus:border-sky-400"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Effacer la recherche"
                className="w-6 h-6 rounded-full flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 absolute right-2 top-1/2 -translate-y-1/2"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Body */}
        <div className="p-4 overflow-y-auto flex-1 space-y-3">
          {browseTab === 'mobile' && isNative ? (
            <>
              {!allFilesAccess && (
                <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 flex items-center justify-between gap-2.5">
                  <div className="flex items-start gap-2 min-w-0">
                    <ShieldAlert className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                    <p className="text-xs text-amber-900">
                      Autorisez « Accès tous les fichiers » pour déplacer librement dans tous les dossiers Android.
                    </p>
                  </div>
                  {onRequestAllFilesAccess && (
                    <button
                      type="button"
                      onClick={onRequestAllFilesAccess}
                      className="h-8 px-2.5 rounded-lg bg-amber-600 text-white text-xs font-semibold shrink-0 hover:bg-amber-700"
                    >
                      Autoriser
                    </button>
                  )}
                </div>
              )}

              {/* All mobile storage volumes (Internal, SD Card, USB OTG) */}
              {mobileRoots.length > 1 && (
                <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
                  {mobileRoots.map((rt) => {
                    const active =
                      currentPath === rt.path ||
                      currentPath.startsWith(`${rt.path.replace(/\/+$/, '')}/`);
                    return (
                      <button
                        key={rt.id}
                        type="button"
                        onClick={() =>
                          void loadAndroidDirectories(rt.path, {
                            path: rt.path,
                            label: rt.label,
                          })
                        }
                        className={`h-8 px-2.5 rounded-lg border text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
                          active
                            ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                            : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        <Smartphone className="w-3.5 h-3.5 text-emerald-600" />
                        {rt.label}
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Quick shortcuts across active mobile root */}
              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
                {androidQuickShortcuts.map((sc) => {
                  const Icon = sc.icon;
                  const active = currentPath === sc.path;
                  return (
                    <button
                      key={sc.path}
                      type="button"
                      onClick={() => void loadAndroidDirectories(sc.path)}
                      className={`h-8 px-2.5 rounded-lg border text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
                        active
                          ? 'bg-sky-50 border-sky-300 text-sky-800 font-semibold'
                          : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                      {sc.label}
                    </button>
                  );
                })}
              </div>

              {/* Breadcrumb + Up + New folder */}
              <div className="flex items-center justify-between gap-2 bg-slate-50 border border-slate-200/80 rounded-xl px-3 py-2">
                <div className="flex items-center gap-2 min-w-0">
                  {currentPath !== rootPath && (
                    <button
                      type="button"
                      onClick={() => void loadAndroidDirectories(parentPath || rootPath)}
                      aria-label="Dossier parent"
                      className="w-8 h-8 rounded-lg bg-white border border-slate-200 flex items-center justify-center text-slate-700 hover:bg-slate-100 shrink-0"
                    >
                      <ArrowLeft className="w-4 h-4" />
                    </button>
                  )}
                  <p className="text-xs font-semibold text-slate-800 truncate">
                    {androidBreadcrumb}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setCreatingFolder((v) => !v)}
                  className="h-8 px-2.5 rounded-lg bg-white border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-100 flex items-center gap-1 shrink-0"
                >
                  <FolderPlus className="w-3.5 h-3.5 text-sky-600" />
                  Nouveau
                </button>
              </div>

              {creatingFolder && (
                <form
                  onSubmit={handleCreateSubfolder}
                  className="flex items-center gap-2"
                >
                  <input
                    type="text"
                    autoFocus
                    value={newFolderName}
                    onChange={(e) => setNewFolderName(e.target.value)}
                    placeholder="Nom du nouveau dossier"
                    className="flex-1 h-9 px-3 rounded-xl border border-slate-300 text-xs focus:outline-none focus:ring-2 focus:ring-sky-500"
                  />
                  <button
                    type="submit"
                    disabled={submitting || !newFolderName.trim()}
                    className="h-9 px-3.5 rounded-xl bg-sky-600 text-white text-xs font-semibold hover:bg-sky-700 disabled:opacity-60"
                  >
                    Créer
                  </button>
                </form>
              )}

              {dirError && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800">
                  {dirError}
                </div>
              )}

              {loadingDirs ? (
                <div className="py-10 text-center text-xs text-slate-500">
                  Lecture des dossiers du mobile...
                </div>
              ) : filteredDeviceDirs.length === 0 && filteredDeviceFiles.length === 0 ? (
                <div className="py-8 text-center text-xs text-slate-500 bg-slate-50 rounded-xl border border-slate-100">
                  {isSearching
                    ? `Aucun dossier ni fichier correspondant à « ${searchQuery.trim()} ».`
                    : `Aucun sous-dossier ni fichier ici. ${transferMode === 'move' ? 'Déplacez' : 'Copiez'} directement dans « ${currentAndroidFolderName} ».`}
                </div>
              ) : (
                <div className="space-y-3">
                  {filteredDeviceDirs.length > 0 && (
                    <div className="divide-y divide-slate-100 border border-slate-200/80 rounded-xl overflow-hidden">
                      {filteredDeviceDirs.map((dir) => (
                        <button
                          key={dir.path}
                          type="button"
                          onClick={() => void loadAndroidDirectories(dir.path)}
                          className="w-full flex items-center justify-between gap-2.5 px-3.5 py-2.5 hover:bg-slate-50 text-left transition-colors"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <Folder className="w-5 h-5 text-amber-500 shrink-0" />
                            <div className="min-w-0">
                              <p className="text-sm font-medium text-slate-900 truncate">
                                {dir.name}
                              </p>
                              <p className="text-[11px] text-slate-500 tabular-nums">
                                {dir.childDirCount} dossier{dir.childDirCount > 1 ? 's' : ''} · {dir.fileCount} fichier{dir.fileCount > 1 ? 's' : ''}
                              </p>
                            </div>
                          </div>
                          <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                        </button>
                      ))}
                    </div>
                  )}

                  {filteredDeviceFiles.length > 0 && (
                    <div className="space-y-1.5">
                      <p className="px-1 text-[11px] font-semibold text-slate-500 uppercase tracking-wide">
                        Fichiers dans ce dossier ({filteredDeviceFiles.length})
                      </p>
                      <div className="divide-y divide-slate-100 border border-slate-200/70 rounded-xl overflow-hidden bg-slate-50/40">
                        {filteredDeviceFiles.map((file) => (
                          <div
                            key={file.path}
                            className="flex items-center justify-between gap-2.5 px-3.5 py-2"
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              {renderDirectFileIcon(file.name, file.mimeType)}
                              <span className="text-xs font-medium text-slate-700 truncate">
                                {file.name}
                              </span>
                            </div>
                            <span className="text-[11px] text-slate-400 tabular-nums shrink-0">
                              {formatBytes(file.size)}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </>
          ) : browseTab === 'desktop' && isDesktop ? (
            <>
              {/* Mobiles détectés (USB MTP & Wi-Fi) — toujours visibles en haut */}
              {mtpDesktopDrives.length > 0 ? (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold uppercase tracking-wide text-emerald-800">
                      Mobile USB détecté ({mtpDesktopDrives.length})
                    </span>
                    <button
                      type="button"
                      onClick={() => void loadDesktopDrivesAndDir(desktopPath || undefined, true)}
                      className="text-[11px] font-semibold text-emerald-700 hover:text-emerald-900 flex items-center gap-1"
                    >
                      <RefreshCw className={`w-3 h-3 ${loadingDesktop ? 'animate-spin' : ''}`} />
                      Actualiser
                    </button>
                  </div>
                  <div className="grid grid-cols-1 gap-1.5">
                    {mtpDesktopDrives.map((drive) => {
                      const active = desktopPath
                        .toLowerCase()
                        .startsWith(drive.rootPath.toLowerCase());
                      return (
                        <button
                          key={drive.rootPath}
                          type="button"
                          onClick={() => void loadDesktopDrivesAndDir(drive.rootPath)}
                          className={`w-full px-3 py-2 rounded-xl border text-left flex items-center justify-between gap-2 transition-colors ${
                            active
                              ? 'bg-emerald-600 border-emerald-600 text-white shadow-xs'
                              : 'bg-emerald-50/70 border-emerald-200 text-emerald-950 hover:bg-emerald-100/70'
                          }`}
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <Smartphone
                              className={`w-4 h-4 shrink-0 ${
                                active ? 'text-white' : 'text-emerald-600'
                              }`}
                            />
                            <div className="min-w-0">
                              <p className="text-xs font-semibold truncate">{drive.label}</p>
                              <p
                                className={`text-[11px] truncate ${
                                  active ? 'text-emerald-100' : 'text-emerald-800/80'
                                }`}
                              >
                                {drive.note || 'Mobile USB (MTP)'}
                              </p>
                            </div>
                          </div>
                          <ChevronRight
                            className={`w-4 h-4 shrink-0 ${
                              active ? 'text-white' : 'text-emerald-600'
                            }`}
                          />
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : (
                <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200/80 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <Smartphone className="w-4 h-4 text-slate-500 shrink-0" />
                    <div className="min-w-0">
                      <p className="text-[11px] font-medium text-slate-700 truncate">
                        Aucun mobile USB détecté
                      </p>
                      <p className="text-[10px] text-slate-500 truncate">
                        Branchez en « Transfert de fichiers (MTP) » ou choisissez l’onglet Serveurs (Wi-Fi).
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {extraDiscoveredHosts.some(
                      (h) => h.deviceType === 'mobile' || h.shareAvailable !== false
                    ) && (
                      <button
                        type="button"
                        onClick={() => setBrowseTab('servers')}
                        className="h-7 px-2 rounded-lg bg-emerald-600 text-white text-[11px] font-semibold hover:bg-emerald-700"
                      >
                        Wi-Fi ({extraDiscoveredHosts.length})
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void loadDesktopDrivesAndDir(desktopPath || undefined, true)}
                      className="h-7 px-2 rounded-lg bg-white border border-slate-200 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 flex items-center gap-1"
                    >
                      <RefreshCw className={`w-3 h-3 ${loadingDesktop ? 'animate-spin' : ''}`} />
                      USB
                    </button>
                  </div>
                </div>
              )}

              {(desktopUserFolders.length > 0 || standardDesktopDrives.length > 0) && (
                <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
                  {standardDesktopDrives.map((drive) => {
                    const active = desktopPath
                      .toLowerCase()
                      .startsWith(drive.rootPath.toLowerCase());
                    return (
                      <button
                        key={drive.rootPath}
                        type="button"
                        onClick={() => void loadDesktopDrivesAndDir(drive.rootPath)}
                        className={`h-8 px-2.5 rounded-lg border text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
                          active
                            ? 'bg-sky-50 border-sky-300 text-sky-800 font-semibold'
                            : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        <HardDrive className="w-3.5 h-3.5" />
                        {`${drive.letter} ${drive.label ? `(${drive.label})` : ''}`}
                      </button>
                    );
                  })}
                  {desktopUserFolders.map((uf) => {
                    const active =
                      desktopPath.toLowerCase() === uf.path.toLowerCase();
                    return (
                      <button
                        key={uf.key}
                        type="button"
                        onClick={() => void loadDesktopDrivesAndDir(uf.path)}
                        className={`h-8 px-2.5 rounded-lg border text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
                          active
                            ? 'bg-amber-50 border-amber-300 text-amber-900 font-semibold'
                            : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        <Folder className="w-3.5 h-3.5 text-amber-500" />
                        {uf.label}
                      </button>
                    );
                  })}
                </div>
              )}

              <div className="flex items-center justify-between gap-2 bg-slate-50 border border-slate-200/80 rounded-xl px-3 py-2">
                <div className="flex items-center gap-2 min-w-0">
                  {desktopParentPath && (
                    <button
                      type="button"
                      onClick={() => void loadDesktopDrivesAndDir(desktopParentPath)}
                      aria-label="Dossier parent"
                      className="w-8 h-8 rounded-lg bg-white border border-slate-200 flex items-center justify-center text-slate-700 hover:bg-slate-100 shrink-0"
                    >
                      <ArrowLeft className="w-4 h-4" />
                    </button>
                  )}
                  <p className="text-xs font-semibold text-slate-800 truncate">
                    {formatDesktopDisplayPath(desktopPath) || 'Choisissez un disque'}
                  </p>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => void loadDesktopDrivesAndDir(desktopPath || undefined, true)}
                    title="Actualiser les disques et mobiles USB"
                    aria-label="Actualiser"
                    className="w-8 h-8 rounded-lg bg-white border border-slate-200 flex items-center justify-center text-slate-600 hover:bg-slate-100 shrink-0"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${loadingDesktop ? 'animate-spin' : ''}`} />
                  </button>
                  {desktopPath && (
                    <button
                      type="button"
                      onClick={() => setCreatingFolder((v) => !v)}
                      className="h-8 px-2.5 rounded-lg bg-white border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-100 flex items-center gap-1 shrink-0"
                    >
                      <FolderPlus className="w-3.5 h-3.5 text-sky-600" />
                      Nouveau
                    </button>
                  )}
                </div>
              </div>

              {creatingFolder && (
                <form
                  onSubmit={handleCreateSubfolder}
                  className="flex items-center gap-2"
                >
                  <input
                    type="text"
                    autoFocus
                    value={newFolderName}
                    onChange={(e) => setNewFolderName(e.target.value)}
                    placeholder="Nom du nouveau dossier"
                    className="flex-1 h-9 px-3 rounded-xl border border-slate-300 text-xs focus:outline-none focus:ring-2 focus:ring-sky-500"
                  />
                  <button
                    type="submit"
                    disabled={submitting || !newFolderName.trim()}
                    className="h-9 px-3.5 rounded-xl bg-sky-600 text-white text-xs font-semibold hover:bg-sky-700 disabled:opacity-60"
                  >
                    Créer
                  </button>
                </form>
              )}

              {desktopError && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800">
                  {desktopError}
                </div>
              )}

              {loadingDesktop ? (
                <div className="py-10 text-center text-xs text-slate-500">
                  Lecture des dossiers du disque...
                </div>
              ) : filteredDesktopDirs.length === 0 && filteredDesktopFiles.length === 0 ? (
                <div className="py-8 text-center text-xs text-slate-500 bg-slate-50 rounded-xl border border-slate-100">
                  {isSearching
                    ? `Aucun dossier ni fichier correspondant à « ${searchQuery.trim()} ».`
                    : `Aucun sous-dossier ni fichier ici. ${transferMode === 'move' ? 'Déplacez' : 'Copiez'} directement dans « ${desktopCurrentLabel} ».`}
                </div>
              ) : (
                <div className="space-y-3">
                  {filteredDesktopDirs.length > 0 && (
                    <div className="divide-y divide-slate-100 border border-slate-200/80 rounded-xl overflow-hidden">
                      {filteredDesktopDirs.map((dir) => (
                        <button
                          key={dir.path}
                          type="button"
                          onClick={() => void loadDesktopDrivesAndDir(dir.path)}
                          className="w-full flex items-center justify-between gap-2.5 px-3.5 py-2.5 hover:bg-slate-50 text-left transition-colors"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <Folder className="w-5 h-5 text-amber-500 shrink-0" />
                            <span className="text-sm font-medium text-slate-900 truncate">
                              {dir.name}
                            </span>
                          </div>
                          <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                        </button>
                      ))}
                    </div>
                  )}

                  {filteredDesktopFiles.length > 0 && (
                    <div className="space-y-1.5">
                      <p className="px-1 text-[11px] font-semibold text-slate-500 uppercase tracking-wide">
                        Fichiers dans ce dossier ({filteredDesktopFiles.length})
                      </p>
                      <div className="divide-y divide-slate-100 border border-slate-200/70 rounded-xl overflow-hidden bg-slate-50/40">
                        {filteredDesktopFiles.map((file) => (
                          <div
                            key={file.path}
                            className="flex items-center justify-between gap-2.5 px-3.5 py-2"
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              {renderDirectFileIcon(file.name, file.mimeType)}
                              <span className="text-xs font-medium text-slate-700 truncate">
                                {file.name}
                              </span>
                            </div>
                            <span className="text-[11px] text-slate-400 tabular-nums shrink-0">
                              {formatBytes(file.size || 0)}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </>
          ) : browseTab === 'servers' ? (
            <>
              {!selectedServer ? (
                <div className="space-y-2.5">
                  {onRefreshLanDiscovery && (
                    <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-sky-50/70 border border-sky-100">
                      <div className="flex items-center gap-2 min-w-0">
                        <Wifi className="w-4 h-4 text-sky-600 shrink-0" />
                        <p className="text-xs font-medium text-slate-700 truncate">
                          {lanScanning
                            ? 'Recherche des mobiles et serveurs Wi-Fi...'
                            : extraDiscoveredHosts.length > 0
                            ? `${extraDiscoveredHosts.length} appareil(s) détecté(s) sur le Wi-Fi`
                            : 'Appareils et serveurs sur votre réseau Wi-Fi'}
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={lanScanning}
                        onClick={onRefreshLanDiscovery}
                        className="h-7 px-2.5 rounded-lg bg-white border border-sky-200 text-[11px] font-semibold text-sky-700 hover:bg-sky-50 disabled:opacity-60 flex items-center gap-1 shrink-0"
                      >
                        <RefreshCw className={`w-3 h-3 ${lanScanning ? 'animate-spin' : ''}`} />
                        {lanScanning ? 'Scan...' : 'Scanner Wi-Fi'}
                      </button>
                    </div>
                  )}

                  {serverError && (
                    <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800">
                      {serverError}
                    </div>
                  )}

                  {totalServerCount === 0 ? (
                    <div className="py-8 px-4 text-center text-xs text-slate-500 bg-slate-50 rounded-xl border border-slate-100 space-y-2">
                      <p className="font-semibold text-slate-700">
                        Aucun mobile Wi-Fi ou serveur détecté
                      </p>
                      <p>
                        Ouvrez Pivot sur votre téléphone (sur le même Wi-Fi ou partage de connexion) ou ajoutez un serveur SMB / FTP dans l’onglet « Réseau ».
                      </p>
                    </div>
                  ) : filteredServerRootCount === 0 ? (
                    <div className="py-8 px-4 text-center text-xs text-slate-500 bg-slate-50 rounded-xl border border-slate-100">
                      Aucun serveur ni appareil correspondant à « {searchQuery.trim()} ».
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {filteredExtraDiscoveredHosts.map((item) => {
                        const isPassive = item.shareAvailable === false;
                        const isMobileDevice = item.deviceType === 'mobile';
                        const isProbing = probingHostKey === item.id;
                        return (
                          <button
                            key={`disc-${item.id}`}
                            type="button"
                            disabled={isProbing}
                            onClick={() => void handleOpenDiscoveredHost(item)}
                            className={`w-full p-3 rounded-xl border flex items-center justify-between gap-2.5 text-left transition-colors ${
                              isMobileDevice
                                ? 'border-emerald-200 bg-emerald-50/40 hover:border-emerald-300 hover:bg-emerald-50'
                                : 'border-sky-200 bg-sky-50/30 hover:border-sky-300 hover:bg-sky-50/60'
                            }`}
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <div
                                className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${
                                  isMobileDevice
                                    ? 'bg-emerald-100 text-emerald-700'
                                    : 'bg-sky-100 text-sky-700'
                                }`}
                              >
                                {isMobileDevice ? (
                                  <Smartphone className="w-4 h-4" />
                                ) : (
                                  <Wifi className="w-4 h-4" />
                                )}
                              </div>
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5">
                                  <p className="text-sm font-semibold text-slate-900 truncate">
                                    {item.name}
                                  </p>
                                  <span
                                    className={`px-1.5 py-0.5 rounded text-[10px] font-semibold shrink-0 ${
                                      isPassive
                                        ? 'bg-slate-200/80 text-slate-700'
                                        : 'bg-emerald-100 text-emerald-800'
                                    }`}
                                  >
                                    {isPassive
                                      ? isMobileDevice
                                        ? 'Mobile Wi-Fi'
                                        : 'Détecté'
                                      : 'Prêt Wi-Fi'}
                                  </span>
                                </div>
                                <p className="text-[11px] font-mono text-slate-500 truncate">
                                  {isPassive
                                    ? `${item.host}${item.hint ? ` · ${item.hint}` : ''}`
                                    : `${item.protocol} · ${item.host}:${item.port} · ${item.latencyMs} ms`}
                                </p>
                              </div>
                            </div>
                            <span className="text-xs font-semibold text-sky-700 shrink-0 flex items-center gap-1">
                              {isProbing ? (
                                <Loader2 className="w-4 h-4 animate-spin" />
                              ) : isPassive ? (
                                'Tester'
                              ) : (
                                <ChevronRight className="w-4 h-4 text-slate-400" />
                              )}
                            </span>
                          </button>
                        );
                      })}

                      {filteredVisibleNetworks.map((conn) => (
                        <button
                          key={conn.id}
                          type="button"
                          onClick={() => {
                            const startPath =
                              conn.protocol === 'SMB' && conn.shareName
                                ? conn.shareName.replace(/^\/+|\/+$/g, '')
                                : '';
                            void loadServerDirectory({ kind: 'lan', conn }, startPath, []);
                          }}
                          className="w-full p-3 rounded-xl border border-slate-200 hover:border-sky-300 hover:bg-sky-50/40 flex items-center justify-between gap-2.5 text-left transition-colors"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <div className="w-9 h-9 rounded-lg bg-sky-100 text-sky-700 flex items-center justify-center shrink-0">
                              {conn.protocol === 'Wi-Fi (LAN)' ? (
                                <Wifi className="w-4 h-4" />
                              ) : (
                                <Server className="w-4 h-4" />
                              )}
                            </div>
                            <div className="min-w-0">
                              <p className="text-sm font-semibold text-slate-900 truncate">
                                {conn.name}
                              </p>
                              <p className="text-[11px] font-mono text-slate-500 truncate">
                                {conn.protocol} · {conn.host}:{conn.port}
                                {conn.anonymous ? ' · Anonyme' : ''}
                              </p>
                            </div>
                          </div>
                          <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                        </button>
                      ))}

                      {filteredVisibleCloudAccounts.map((acc) => {
                        const accMeta = getCloudProviderMeta(acc.provider);
                        return (
                          <button
                            key={acc.id}
                            type="button"
                            onClick={() =>
                              void loadServerDirectory({ kind: 'cloud', account: acc }, '', [])
                            }
                            className="w-full p-3 rounded-xl border border-slate-200 hover:border-indigo-300 hover:bg-indigo-50/40 flex items-center justify-between gap-2.5 text-left transition-colors"
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <div
                                className="w-9 h-9 rounded-lg text-white flex items-center justify-center shrink-0"
                                style={{ backgroundColor: accMeta.color }}
                              >
                                <Cloud className="w-4 h-4" />
                              </div>
                              <div className="min-w-0">
                                <p className="text-sm font-semibold text-slate-900 truncate">
                                  {acc.name}
                                </p>
                                <p className="text-[11px] text-slate-500 truncate">
                                  {accMeta.label}
                                  {acc.email ? ` · ${acc.email}` : ''}
                                </p>
                              </div>
                            </div>
                            <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              ) : (
                <>
                  <div className="flex items-center justify-between gap-2 bg-slate-50 border border-slate-200/80 rounded-xl px-3 py-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedServer(null);
                          setServerSubPath('');
                          setServerTrail([]);
                          setServerFiles([]);
                          setServerError(null);
                          setCreatingFolder(false);
                          setSearchQuery('');
                        }}
                        aria-label="Changer de serveur"
                        className="h-8 px-2.5 rounded-lg bg-white border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-100 shrink-0"
                      >
                        Serveurs
                      </button>
                      {canNavigateServerUp && (
                        <button
                          type="button"
                          onClick={handleServerNavigateUp}
                          aria-label="Dossier parent"
                          className="w-8 h-8 rounded-lg bg-white border border-slate-200 flex items-center justify-center text-slate-700 hover:bg-slate-100 shrink-0"
                        >
                          <ArrowLeft className="w-4 h-4" />
                        </button>
                      )}
                      <p className="text-xs font-semibold text-slate-800 truncate">
                        {serverBreadcrumb}
                      </p>
                    </div>
                    {canCreateServerFolder && (
                      <button
                        type="button"
                        onClick={() => setCreatingFolder((v) => !v)}
                        className="h-8 px-2.5 rounded-lg bg-white border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-100 flex items-center gap-1 shrink-0"
                      >
                        <FolderPlus className="w-3.5 h-3.5 text-sky-600" />
                        Nouveau
                      </button>
                    )}
                  </div>

                  {creatingFolder && (
                    <form
                      onSubmit={handleCreateSubfolder}
                      className="flex items-center gap-2"
                    >
                      <input
                        type="text"
                        autoFocus
                        value={newFolderName}
                        onChange={(e) => setNewFolderName(e.target.value)}
                        placeholder="Nom du nouveau dossier"
                        className="flex-1 h-9 px-3 rounded-xl border border-slate-300 text-xs focus:outline-none focus:ring-2 focus:ring-sky-500"
                      />
                      <button
                        type="submit"
                        disabled={submitting || !newFolderName.trim()}
                        className="h-9 px-3.5 rounded-xl bg-sky-600 text-white text-xs font-semibold hover:bg-sky-700 disabled:opacity-60"
                      >
                        Créer
                      </button>
                    </form>
                  )}

                  {needsSmbShareSelection && (
                    <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 font-medium">
                      Ouvrez un dossier partagé ci-dessous (ex : Public, Users) avant de lancer le transfert.
                    </div>
                  )}

                  {serverError && (
                    <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800">
                      {serverError}
                    </div>
                  )}

                  {loadingServerFolders ? (
                    <div className="py-10 text-center text-xs text-slate-500">
                      Lecture des dossiers du serveur...
                    </div>
                  ) : filteredServerFolders.length === 0 && filteredServerFiles.length === 0 ? (
                    <div className="py-8 text-center text-xs text-slate-500 bg-slate-50 rounded-xl border border-slate-100">
                      {isSearching
                        ? `Aucun dossier ni fichier correspondant à « ${searchQuery.trim()} ».`
                        : `Aucun sous-dossier ni fichier ici. Transférez directement dans « ${serverCurrentLabel} ».`}
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {filteredServerFolders.length > 0 && (
                        <div className="divide-y divide-slate-100 border border-slate-200/80 rounded-xl overflow-hidden">
                          {filteredServerFolders.map((dir) => (
                            <button
                              key={dir.path}
                              type="button"
                              onClick={() =>
                                void loadServerDirectory(selectedServer, dir.path, [
                                  ...serverTrail,
                                  { path: dir.path, label: dir.name },
                                ])
                              }
                              className="w-full flex items-center justify-between gap-2.5 px-3.5 py-2.5 hover:bg-slate-50 text-left transition-colors"
                            >
                              <div className="flex items-center gap-2.5 min-w-0">
                                <Folder className="w-5 h-5 text-amber-500 shrink-0" />
                                <span className="text-sm font-medium text-slate-900 truncate">
                                  {dir.name}
                                </span>
                              </div>
                              <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                            </button>
                          ))}
                        </div>
                      )}

                      {filteredServerFiles.length > 0 && (
                        <div className="space-y-1.5">
                          <p className="px-1 text-[11px] font-semibold text-slate-500 uppercase tracking-wide">
                            Fichiers dans ce dossier ({filteredServerFiles.length})
                          </p>
                          <div className="divide-y divide-slate-100 border border-slate-200/70 rounded-xl overflow-hidden bg-slate-50/40">
                            {filteredServerFiles.map((file) => (
                              <div
                                key={file.path}
                                className="flex items-center justify-between gap-2.5 px-3.5 py-2"
                              >
                                <div className="flex items-center gap-2.5 min-w-0">
                                  {renderDirectFileIcon(file.name, file.mimeType)}
                                  <span className="text-xs font-medium text-slate-700 truncate">
                                    {file.name}
                                  </span>
                                </div>
                                {typeof file.size === 'number' && file.size > 0 && (
                                  <span className="text-[11px] text-slate-400 tabular-nums shrink-0">
                                    {formatBytes(file.size)}
                                  </span>
                                )}
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </>
              )}
            </>
          ) : (
            <>
              {/* Pivot folder hierarchy */}
              <div className="flex items-center justify-between gap-2 bg-slate-50 border border-slate-200/80 rounded-xl px-3 py-2">
                <div className="flex items-center gap-2 min-w-0">
                  {pivotParentId !== ROOT_IDS.PRIMARY && (
                    <button
                      type="button"
                      onClick={() => {
                        setSearchQuery('');
                        setPivotParentId(
                          currentPivotFolder?.parentId || ROOT_IDS.PRIMARY
                        );
                      }}
                      aria-label="Dossier parent"
                      className="w-8 h-8 rounded-lg bg-white border border-slate-200 flex items-center justify-center text-slate-700 hover:bg-slate-100 shrink-0"
                    >
                      <ArrowLeft className="w-4 h-4" />
                    </button>
                  )}
                  <p className="text-xs font-semibold text-slate-800 truncate">
                    {currentPivotTitle}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setCreatingFolder((v) => !v)}
                  className="h-8 px-2.5 rounded-lg bg-white border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-100 flex items-center gap-1 shrink-0"
                >
                  <FolderPlus className="w-3.5 h-3.5 text-sky-600" />
                  Nouveau
                </button>
              </div>

              {creatingFolder && (
                <form
                  onSubmit={handleCreateSubfolder}
                  className="flex items-center gap-2"
                >
                  <input
                    type="text"
                    autoFocus
                    value={newFolderName}
                    onChange={(e) => setNewFolderName(e.target.value)}
                    placeholder="Nom du nouveau dossier"
                    className="flex-1 h-9 px-3 rounded-xl border border-slate-300 text-xs focus:outline-none focus:ring-2 focus:ring-sky-500"
                  />
                  <button
                    type="submit"
                    disabled={submitting || !newFolderName.trim()}
                    className="h-9 px-3.5 rounded-xl bg-sky-600 text-white text-xs font-semibold hover:bg-sky-700 disabled:opacity-60"
                  >
                    Créer
                  </button>
                </form>
              )}

              {filteredPivotSubfolders.length === 0 && filteredPivotDirectFiles.length === 0 ? (
                <div className="py-8 text-center text-xs text-slate-500 bg-slate-50 rounded-xl border border-slate-100">
                  {isSearching
                    ? `Aucun dossier ni fichier correspondant à « ${searchQuery.trim()} ».`
                    : `Aucun sous-dossier ni fichier ici. ${transferMode === 'move' ? 'Déplacez' : 'Copiez'} directement dans « ${currentPivotTitle} ».`}
                </div>
              ) : (
                <div className="space-y-3">
                  {filteredPivotSubfolders.length > 0 && (
                    <div className="divide-y divide-slate-100 border border-slate-200/80 rounded-xl overflow-hidden">
                      {filteredPivotSubfolders.map((folder) => (
                        <button
                          key={folder.id}
                          type="button"
                          onClick={() => {
                            setSearchQuery('');
                            setPivotParentId(folder.id);
                          }}
                          className="w-full flex items-center justify-between gap-2.5 px-3.5 py-2.5 hover:bg-slate-50 text-left transition-colors"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <Folder className="w-5 h-5 text-amber-500 shrink-0" />
                            <span className="text-sm font-medium text-slate-900 truncate">
                              {folder.name}
                            </span>
                          </div>
                          <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                        </button>
                      ))}
                    </div>
                  )}

                  {filteredPivotDirectFiles.length > 0 && (
                    <div className="space-y-1.5">
                      <p className="px-1 text-[11px] font-semibold text-slate-500 uppercase tracking-wide">
                        Fichiers dans ce dossier ({filteredPivotDirectFiles.length})
                      </p>
                      <div className="divide-y divide-slate-100 border border-slate-200/70 rounded-xl overflow-hidden bg-slate-50/40">
                        {filteredPivotDirectFiles.map((file) => (
                          <div
                            key={file.id}
                            className="flex items-center justify-between gap-2.5 px-3.5 py-2"
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              {renderDirectFileIcon(file.name, file.mimeType)}
                              <span className="text-xs font-medium text-slate-700 truncate">
                                {file.name}
                              </span>
                            </div>
                            <span className="text-[11px] text-slate-400 tabular-nums shrink-0">
                              {formatBytes(file.size)}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>

        {/* Inline Live Transfer Progress + Background Close */}
        {activeTask ? (
          <div className="px-4 py-3.5 border-t border-slate-100 bg-sky-50/70 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Loader2
                  className={`w-4 h-4 shrink-0 ${
                    activeTask.status === 'running'
                      ? 'text-sky-600 animate-spin'
                      : activeTask.status === 'done'
                      ? 'text-emerald-600'
                      : 'text-rose-600'
                  }`}
                />
                <p className="text-xs font-semibold text-slate-900 truncate">
                  {activeTask.status === 'done'
                    ? activeTask.resultMessage || 'Transfert terminé'
                    : activeTask.status === 'error'
                    ? activeTask.errorMessage || 'Erreur lors du transfert'
                    : activeTask.currentItemName || 'Transfert en cours...'}
                </p>
              </div>
              <span className="text-xs font-bold tabular-nums text-sky-700 shrink-0">
                {activeTask.percent}%
              </span>
            </div>
            <div className="w-full h-1.5 rounded-full bg-white overflow-hidden">
              <div
                className={`h-full w-full rounded-full transition-transform duration-150 ease-out ${
                  activeTask.status === 'done'
                    ? 'bg-emerald-500'
                    : activeTask.status === 'error'
                    ? 'bg-rose-500'
                    : 'bg-sky-600'
                }`}
                style={{
                  transform: `scaleX(${Math.min(
                    1,
                    Math.max(activeTask.status === 'running' ? 0.03 : 0, activeTask.percent / 100)
                  )})`,
                  transformOrigin: 'left',
                }}
              />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-[11px] text-slate-600 tabular-nums space-x-1.5">
                <span>
                  {activeTask.completedItems}/{activeTask.totalItems} élément(s)
                  {activeTask.totalBytes > 0
                    ? ` · ${formatBytes(activeTask.transferredBytes)}/${formatBytes(activeTask.totalBytes)}`
                    : ''}
                </span>
                {activeTask.status === 'running' && (
                  <span className="text-slate-500">
                    {formatTransferSpeed(activeTask.speedBytesPerSec)
                      ? `· ${formatTransferSpeed(activeTask.speedBytesPerSec)} `
                      : ''}
                    ·{' '}
                    {formatTransferEta(activeTask.etaSeconds) === 'Calcul…'
                      ? 'Estimation…'
                      : `Reste ${formatTransferEta(activeTask.etaSeconds)}`}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {activeTask.status === 'running' && (
                  <button
                    type="button"
                    onClick={() => cancelTransferTask(activeTask.id)}
                    className="h-8 px-3 rounded-lg bg-white border border-rose-200 text-xs font-semibold text-rose-600 hover:bg-rose-50 whitespace-nowrap"
                  >
                    Annuler
                  </button>
                )}
                <button
                  type="button"
                  onClick={onClose}
                  className="h-8 px-3 rounded-lg bg-white border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-100 whitespace-nowrap"
                >
                  {activeTask.status === 'running'
                    ? 'Arrière-plan'
                    : 'Fermer'}
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div className="px-4 py-3.5 border-t border-slate-100 bg-slate-50/70 flex items-center justify-between gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="h-10 px-4 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-100"
            >
              Annuler
            </button>
            <button
              type="button"
              disabled={
                submitting ||
                (browseTab === 'servers' && (!selectedServer || needsSmbShareSelection)) ||
                (browseTab === 'desktop' && !desktopPath)
              }
              onClick={() => void handleMoveHere()}
              className="flex-1 h-10 px-4 rounded-xl bg-sky-600 text-white hover:bg-sky-700 text-xs sm:text-sm font-semibold flex items-center justify-center gap-1.5 disabled:opacity-60 shadow-xs"
            >
              <Check className="w-4 h-4 shrink-0" />
              <span className="truncate">
                {submitting
                  ? 'Démarrage...'
                  : browseTab === 'servers' && !selectedServer
                  ? 'Choisissez un serveur'
                  : needsSmbShareSelection
                  ? 'Ouvrez un partage SMB'
                  : browseTab === 'desktop' && !desktopPath
                  ? 'Choisissez un disque'
                  : `${ctaVerb} vers « ${destinationDisplayName} »`}
              </span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
