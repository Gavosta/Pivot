import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import {
  ArrowLeft,
  Check,
  ChevronRight,
  Cloud,
  Download,
  FileText,
  Film,
  Folder,
  FolderInput,
  FolderPlus,
  Image as ImageIcon,
  Music,
  Plus,
  RefreshCw,
  Server,
  Smartphone,
  Wifi,
  X,
} from 'lucide-react';
import type {
  CloudAccount,
  CloudRemoteItem,
  FileEntry,
  NetworkConnection,
} from '../types/files';
import {
  ROOT_IDS,
  createFolder,
  getFileBlob,
  listAllFiles,
  permanentlyDeleteMultipleFiles,
  saveNewFile,
  transferEntriesToDeviceDir,
  transferEntriesToPivotFolder,
} from '../services/fileStore';
import { PivotDeviceSync } from '../services/pivotDevicePlugin';
import {
  type LanRemoteItem,
  browseFtpShare,
  browseSmbShare,
  browseWifiLanShare,
  uploadWifiLanFile,
} from '../services/lanWifiService';
import {
  createCloudFolder,
  getCloudProviderMeta,
  listCloudFolder,
  uploadCloudFile,
} from '../services/cloudStorageService';

export type MoveSourcePayload =
  | {
      kind: 'local';
      entries: FileEntry[];
    }
  | {
      kind: 'remote';
      fileName: string;
      bytes: Uint8Array;
      mimeType: string;
      sourceLabel: string;
    };

interface MoveFilesModalProps {
  source: MoveSourcePayload;
  allFiles: FileEntry[];
  networks: NetworkConnection[];
  cloudAccounts: CloudAccount[];
  onClose: () => void;
  onSuccess: (message: string) => Promise<void> | void;
  onUpdateCloudAccount: (updated: CloudAccount) => void;
  onOpenAddServer: () => void;
}

type DestinationTab = 'mobile' | 'pivot' | 'servers';

interface DeviceDirEntry {
  name: string;
  path: string;
  dirCount: number;
  fileCount: number;
}

const MOBILE_SHORTCUTS: Array<{
  label: string;
  path: string;
  icon: 'doc' | 'down' | 'dcim' | 'pic' | 'vid' | 'aud';
}> = [
  { label: 'Documents', path: 'Documents', icon: 'doc' },
  { label: 'Download', path: 'Download', icon: 'down' },
  { label: 'DCIM', path: 'DCIM', icon: 'dcim' },
  { label: 'Pictures', path: 'Pictures', icon: 'pic' },
  { label: 'Movies', path: 'Movies', icon: 'vid' },
  { label: 'Music', path: 'Music', icon: 'aud' },
];

function uint8ToBase64(bytes: Uint8Array): string {
  let bin = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(bin);
}

function renderShortcutIcon(kind: 'doc' | 'down' | 'dcim' | 'pic' | 'vid' | 'aud') {
  switch (kind) {
    case 'doc':
      return <FileText className="w-3.5 h-3.5 text-slate-500" />;
    case 'down':
      return <Download className="w-3.5 h-3.5 text-slate-500" />;
    case 'dcim':
    case 'pic':
      return <ImageIcon className="w-3.5 h-3.5 text-slate-500" />;
    case 'vid':
      return <Film className="w-3.5 h-3.5 text-slate-500" />;
    case 'aud':
      return <Music className="w-3.5 h-3.5 text-slate-500" />;
  }
}

export const MoveFilesModal: React.FC<MoveFilesModalProps> = ({
  source,
  allFiles,
  networks,
  cloudAccounts,
  onClose,
  onSuccess,
  onUpdateCloudAccount,
  onOpenAddServer,
}) => {
  const isNative = Capacitor.isNativePlatform();
  const [activeDestTab, setActiveDestTab] = useState<DestinationTab>(
    isNative ? 'mobile' : 'pivot'
  );
  const [transferMode, setTransferMode] = useState<'move' | 'copy'>(
    source.kind === 'remote' ? 'copy' : 'move'
  );

  // 1. Mobile storage state
  const [mobilePath, setMobilePath] = useState('');
  const [mobileDisplayName, setMobileDisplayName] = useState('Stockage interne');
  const [mobileCanCreate, setMobileCanCreate] = useState(true);
  const [mobileDirs, setMobileDirs] = useState<DeviceDirEntry[]>([]);
  const [mobileLoading, setMobileLoading] = useState(false);
  const [mobileError, setMobileError] = useState<string | null>(null);
  const [newMobileFolderOpen, setNewMobileFolderOpen] = useState(false);
  const [newMobileFolderName, setNewMobileFolderName] = useState('');

  // 2. Pivot folders state
  const [pivotFilesSnapshot, setPivotFilesSnapshot] = useState<FileEntry[]>(allFiles);
  const [pivotParentId, setPivotParentId] = useState<string>(ROOT_IDS.PRIMARY);
  const [pivotHistory, setPivotHistory] = useState<Array<{ id: string; title: string }>>([]);
  const [newPivotFolderOpen, setNewPivotFolderOpen] = useState(false);
  const [newPivotFolderName, setNewPivotFolderName] = useState('');

  // 3. Servers tab state (LAN / SMB / FTP / WebDAV + Cloud accounts)
  const [selectedLanServer, setSelectedLanServer] = useState<NetworkConnection | null>(null);
  const [lanSubPath, setLanSubPath] = useState('');
  const [lanItems, setLanItems] = useState<LanRemoteItem[]>([]);
  const [lanLoading, setLanLoading] = useState(false);
  const [lanError, setLanError] = useState<string | null>(null);
  const [manualSmbShare, setManualSmbShare] = useState('');

  const [selectedCloudAccount, setSelectedCloudAccount] = useState<CloudAccount | null>(null);
  const [cloudBreadcrumbs, setCloudBreadcrumbs] = useState<Array<{ id: string; name: string }>>([]);
  const [cloudItems, setCloudItems] = useState<CloudRemoteItem[]>([]);
  const [cloudLoading, setCloudLoading] = useState(false);
  const [cloudError, setCloudError] = useState<string | null>(null);
  const [newCloudFolderOpen, setNewCloudFolderOpen] = useState(false);
  const [newCloudFolderName, setNewCloudFolderName] = useState('');

  // Execution state
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  useEffect(() => {
    setPivotFilesSnapshot(allFiles);
  }, [allFiles]);

  const titleText = useMemo(() => {
    if (source.kind === 'remote') {
      return `Transférer « ${source.fileName} »`;
    }
    if (source.entries.length === 1) {
      return `${transferMode === 'move' ? 'Déplacer' : 'Copier'} « ${source.entries[0].name} »`;
    }
    return `${transferMode === 'move' ? 'Déplacer' : 'Copier'} ${source.entries.length} éléments`;
  }, [source, transferMode]);

  const loadMobileDirectory = useCallback(
    async (targetPath: string) => {
      if (!isNative) return;
      setMobileLoading(true);
      setMobileError(null);
      try {
        const res = await PivotDeviceSync.listDeviceDirectories({ path: targetPath });
        setMobilePath(res.currentPath ?? targetPath);
        setMobileDisplayName(
          res.displayName || (targetPath ? targetPath.split('/').pop() || targetPath : 'Stockage interne')
        );
        setMobileCanCreate(res.canCreate !== false);
        setMobileDirs(
          (res.directories || []).filter((d) => d.name && !d.name.startsWith('.'))
        );
      } catch (err) {
        setMobileError(
          err instanceof Error
            ? err.message
            : 'Impossible de lister les dossiers du stockage mobile.'
        );
      } finally {
        setMobileLoading(false);
      }
    },
    [isNative]
  );

  useEffect(() => {
    if (activeDestTab === 'mobile' && isNative) {
      loadMobileDirectory(mobilePath);
    }
  }, [activeDestTab, isNative, mobilePath, loadMobileDirectory]);

  const loadLanServerDirectory = useCallback(
    async (conn: NetworkConnection, subPath: string) => {
      setLanLoading(true);
      setLanError(null);
      try {
        let items: LanRemoteItem[] = [];
        if (conn.protocol === 'SMB') {
          items = await browseSmbShare(conn, subPath);
        } else if (conn.protocol === 'FTP') {
          items = await browseFtpShare(conn, subPath);
        } else if (conn.protocol === 'Wi-Fi (LAN)' || conn.protocol === 'WebDAV') {
          items = await browseWifiLanShare(
            conn.host,
            conn.port,
            subPath,
            conn.anonymous ? undefined : conn.username,
            conn.anonymous ? undefined : conn.password
          );
        } else {
          throw new Error(
            `Protocole ${conn.protocol} non pris en charge pour le transfert direct.`
          );
        }
        setLanItems(items.filter((i) => i.isDirectory));
      } catch (err) {
        setLanItems([]);
        setLanError(
          err instanceof Error ? err.message : 'Impossible d’ouvrir ce serveur réseau.'
        );
      } finally {
        setLanLoading(false);
      }
    },
    []
  );

  useEffect(() => {
    if (activeDestTab === 'servers' && selectedLanServer) {
      loadLanServerDirectory(selectedLanServer, lanSubPath);
    }
  }, [activeDestTab, selectedLanServer, lanSubPath, loadLanServerDirectory]);

  const currentCloudFolderId =
    cloudBreadcrumbs.length > 0 ? cloudBreadcrumbs[cloudBreadcrumbs.length - 1].id : '';

  const loadCloudAccountFolder = useCallback(
    async (acc: CloudAccount, folderId: string) => {
      setCloudLoading(true);
      setCloudError(null);
      try {
        const list = await listCloudFolder(acc, folderId, (updated) => {
          setSelectedCloudAccount(updated);
          onUpdateCloudAccount(updated);
        });
        setCloudItems(list.filter((i) => i.isDirectory));
      } catch (err) {
        setCloudItems([]);
        setCloudError(
          err instanceof Error ? err.message : 'Impossible de lire ce dossier Cloud.'
        );
      } finally {
        setCloudLoading(false);
      }
    },
    [onUpdateCloudAccount]
  );

  useEffect(() => {
    if (activeDestTab === 'servers' && selectedCloudAccount) {
      loadCloudAccountFolder(selectedCloudAccount, currentCloudFolderId);
    }
  }, [activeDestTab, selectedCloudAccount, currentCloudFolderId, loadCloudAccountFolder]);

  // Pivot folder hierarchy helpers
  const sourceEntryIds = useMemo(() => {
    if (source.kind !== 'local') return new Set<string>();
    return new Set(source.entries.map((e) => e.id));
  }, [source]);

  const pivotCurrentFolderName = useMemo(() => {
    if (pivotParentId === ROOT_IDS.PRIMARY) return 'Dossiers Pivot';
    const found = pivotFilesSnapshot.find((f) => f.id === pivotParentId);
    return found?.name || 'Dossier Pivot';
  }, [pivotParentId, pivotFilesSnapshot]);

  const pivotChildFolders = useMemo(() => {
    return pivotFilesSnapshot
      .filter(
        (f) =>
          !f.trashed &&
          f.kind === 'folder' &&
          f.parentId === pivotParentId &&
          !sourceEntryIds.has(f.id)
      )
      .sort((a, b) => a.name.localeCompare(b.name, 'fr'));
  }, [pivotFilesSnapshot, pivotParentId, sourceEntryIds]);

  const pivotFolderCounts = useMemo(() => {
    const map = new Map<string, { dirs: number; files: number }>();
    for (const f of pivotFilesSnapshot) {
      if (f.trashed || !f.parentId) continue;
      const cur = map.get(f.parentId) || { dirs: 0, files: 0 };
      if (f.kind === 'folder') cur.dirs += 1;
      else cur.files += 1;
      map.set(f.parentId, cur);
    }
    return map;
  }, [pivotFilesSnapshot]);

  const handleCreateMobileFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newMobileFolderName.trim();
    if (!clean) return;
    setMobileError(null);
    try {
      const created = await PivotDeviceSync.createDeviceDirectory({
        parentPath: mobilePath,
        name: clean,
      });
      setNewMobileFolderOpen(false);
      setNewMobileFolderName('');
      if (created.path) {
        setMobilePath(created.path);
      } else {
        await loadMobileDirectory(mobilePath);
      }
    } catch (err) {
      setMobileError(
        err instanceof Error ? err.message : 'Impossible de créer le dossier sur le mobile.'
      );
    }
  };

  const handleCreatePivotFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newPivotFolderName.trim();
    if (!clean) return;
    const created = await createFolder(clean, pivotParentId);
    const refreshed = await listAllFiles();
    setPivotFilesSnapshot(refreshed);
    setNewPivotFolderOpen(false);
    setNewPivotFolderName('');
    setPivotHistory((prev) => [...prev, { id: pivotParentId, title: pivotCurrentFolderName }]);
    setPivotParentId(created.id);
  };

  const handleCreateCloudSubfolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCloudAccount) return;
    const clean = newCloudFolderName.trim();
    if (!clean) return;
    setCloudError(null);
    try {
      await createCloudFolder(
        selectedCloudAccount,
        currentCloudFolderId,
        clean,
        (updated) => {
          setSelectedCloudAccount(updated);
          onUpdateCloudAccount(updated);
        }
      );
      setNewCloudFolderOpen(false);
      setNewCloudFolderName('');
      await loadCloudAccountFolder(selectedCloudAccount, currentCloudFolderId);
    } catch (err) {
      setCloudError(
        err instanceof Error ? err.message : 'Impossible de créer le dossier Cloud.'
      );
    }
  };

  const collectLocalPayloads = useCallback(async () => {
    if (source.kind !== 'local') return [];
    const results: Array<{
      id: string;
      name: string;
      bytes: Uint8Array;
      mimeType: string;
    }> = [];
    const visitedIds = new Set<string>();

    const collectEntry = async (entry: FileEntry) => {
      if (entry.trashed || visitedIds.has(entry.id)) return;
      visitedIds.add(entry.id);
      if (entry.kind === 'folder') {
        const children = pivotFilesSnapshot.filter(
          (f) => !f.trashed && f.parentId === entry.id
        );
        for (const ch of children) {
          await collectEntry(ch);
        }
        return;
      }
      const bytes = await getFileBlob(entry.id);
      if (!bytes) return;
      results.push({
        id: entry.id,
        name: entry.name,
        bytes,
        mimeType: entry.mimeType || 'application/octet-stream',
      });
    };

    for (const entry of source.entries) {
      await collectEntry(entry);
    }
    return results;
  }, [source, pivotFilesSnapshot]);

  const destinationLabel = useMemo(() => {
    if (activeDestTab === 'mobile') return mobileDisplayName || 'Stockage interne';
    if (activeDestTab === 'pivot') return pivotCurrentFolderName;
    if (selectedLanServer) {
      const subLabel = lanSubPath ? lanSubPath.split('/').pop() : selectedLanServer.name;
      return subLabel || selectedLanServer.name;
    }
    if (selectedCloudAccount) {
      if (cloudBreadcrumbs.length > 0) {
        return cloudBreadcrumbs[cloudBreadcrumbs.length - 1].name;
      }
      return selectedCloudAccount.name;
    }
    return '';
  }, [
    activeDestTab,
    mobileDisplayName,
    pivotCurrentFolderName,
    selectedLanServer,
    lanSubPath,
    selectedCloudAccount,
    cloudBreadcrumbs,
  ]);

  const canConfirmDestination = useMemo(() => {
    if (submitting) return false;
    if (activeDestTab === 'mobile') return isNative;
    if (activeDestTab === 'pivot') return true;
    if (selectedLanServer) {
      if (selectedLanServer.protocol === 'SMB' && !lanSubPath.trim()) {
        return false;
      }
      return true;
    }
    return Boolean(selectedCloudAccount);
  }, [
    submitting,
    activeDestTab,
    isNative,
    selectedLanServer,
    lanSubPath,
    selectedCloudAccount,
  ]);

  const handleConfirmTransfer = async () => {
    setSubmitting(true);
    setSubmitError(null);
    try {
      const verbPast =
        source.kind === 'remote'
          ? 'transféré'
          : transferMode === 'move'
          ? 'déplacé'
          : 'copié';

      if (activeDestTab === 'mobile') {
        if (!isNative) {
          throw new Error('Utilisez l’application Android Pivot pour écrire dans le stockage mobile.');
        }
        if (source.kind === 'local') {
          const movedCount = await transferEntriesToDeviceDir(
            source.entries,
            mobilePath,
            mobileDisplayName,
            transferMode
          );
          if (movedCount === 0) {
            throw new Error('Aucun fichier valide à transférer (sélectionnez au moins un fichier).');
          }
          await onSuccess(
            `${movedCount} fichier${movedCount > 1 ? 's' : ''} ${verbPast}${movedCount > 1 ? 's' : ''} vers « ${mobileDisplayName} ».`
          );
        } else {
          await PivotDeviceSync.moveOrCopyDeviceFile({
            targetDirPath: mobilePath,
            fileName: source.fileName,
            mode: 'copy',
            dataBase64: uint8ToBase64(source.bytes),
          });
          await onSuccess(`« ${source.fileName} » transféré vers « ${mobileDisplayName} ».`);
        }
        onClose();
        return;
      }

      if (activeDestTab === 'pivot') {
        if (source.kind === 'local') {
          const count = await transferEntriesToPivotFolder(
            source.entries,
            pivotParentId,
            transferMode
          );
          if (count === 0) {
            throw new Error('Aucun élément n’a pu être transféré dans ce dossier.');
          }
          await onSuccess(
            `${count} élément${count > 1 ? 's' : ''} ${verbPast}${count > 1 ? 's' : ''} vers « ${pivotCurrentFolderName} ».`
          );
        } else {
          await saveNewFile({
            name: source.fileName,
            parentId: pivotParentId,
            mimeType: source.mimeType,
            data: source.bytes,
          });
          await onSuccess(`« ${source.fileName} » transféré vers « ${pivotCurrentFolderName} ».`);
        }
        onClose();
        return;
      }

      // Servers tab (LAN or Cloud)
      if (selectedLanServer) {
        if (source.kind === 'remote') {
          await uploadWifiLanFile(
            selectedLanServer,
            lanSubPath,
            source.fileName,
            source.bytes,
            source.mimeType
          );
          await onSuccess(`« ${source.fileName} » transféré vers ${selectedLanServer.name}.`);
          onClose();
          return;
        }

        const payloads = await collectLocalPayloads();
        if (payloads.length === 0) {
          throw new Error('Aucun fichier lisible à envoyer vers ce serveur.');
        }
        const sentIds: string[] = [];
        for (const item of payloads) {
          await uploadWifiLanFile(
            selectedLanServer,
            lanSubPath,
            item.name,
            item.bytes,
            item.mimeType
          );
          sentIds.push(item.id);
        }
        if (transferMode === 'move' && sentIds.length > 0) {
          await permanentlyDeleteMultipleFiles(sentIds, { syncToDevice: true });
        }
        await onSuccess(
          `${payloads.length} fichier${payloads.length > 1 ? 's' : ''} ${verbPast}${payloads.length > 1 ? 's' : ''} vers ${selectedLanServer.name}.`
        );
        onClose();
        return;
      }

      if (selectedCloudAccount) {
        if (source.kind === 'remote') {
          await uploadCloudFile(
            selectedCloudAccount,
            currentCloudFolderId,
            source.fileName,
            source.bytes,
            source.mimeType,
            onUpdateCloudAccount
          );
          await onSuccess(
            `« ${source.fileName} » transféré vers ${selectedCloudAccount.name}.`
          );
          onClose();
          return;
        }

        const payloads = await collectLocalPayloads();
        if (payloads.length === 0) {
          throw new Error('Aucun fichier lisible à envoyer vers ce Cloud.');
        }
        const sentIds: string[] = [];
        for (const item of payloads) {
          await uploadCloudFile(
            selectedCloudAccount,
            currentCloudFolderId,
            item.name,
            item.bytes,
            item.mimeType,
            onUpdateCloudAccount
          );
          sentIds.push(item.id);
        }
        if (transferMode === 'move' && sentIds.length > 0) {
          await permanentlyDeleteMultipleFiles(sentIds, { syncToDevice: true });
        }
        await onSuccess(
          `${payloads.length} fichier${payloads.length > 1 ? 's' : ''} ${verbPast}${payloads.length > 1 ? 's' : ''} vers ${selectedCloudAccount.name}.`
        );
        onClose();
      }
    } catch (err) {
      setSubmitError(
        err instanceof Error ? err.message : 'Le transfert a échoué. Vérifiez la destination.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const confirmVerb =
    source.kind === 'remote'
      ? 'Transférer'
      : transferMode === 'move'
      ? 'Déplacer'
      : 'Copier';

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/55 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="w-full sm:max-w-lg bg-white rounded-t-3xl sm:rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 px-5 pt-5 pb-3.5 border-b border-slate-100 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-sky-50 text-sky-600 flex items-center justify-center shrink-0">
              <FolderInput className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-semibold text-slate-900 truncate">
                {titleText}
              </h2>
              <p className="text-xs text-slate-500 truncate">
                {source.kind === 'remote'
                  ? `Depuis ${source.sourceLabel} · Choisissez la destination`
                  : 'Choisissez le dossier de destination sur le mobile, Pivot ou serveur'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer"
            className="min-w-[38px] min-h-[38px] -mr-2 flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Mode Déplacer / Copier */}
        {source.kind === 'local' && (
          <div className="px-5 pt-3 flex items-center justify-between gap-2 shrink-0">
            <span className="text-xs font-medium text-slate-500">Action :</span>
            <div className="inline-flex rounded-xl bg-slate-100 p-0.5">
              <button
                type="button"
                onClick={() => setTransferMode('move')}
                className={`h-7 px-3 rounded-lg text-xs font-semibold transition-colors ${
                  transferMode === 'move'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Déplacer
              </button>
              <button
                type="button"
                onClick={() => setTransferMode('copy')}
                className={`h-7 px-3 rounded-lg text-xs font-semibold transition-colors ${
                  transferMode === 'copy'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Copier
              </button>
            </div>
          </div>
        )}

        {/* 3 Destination Tabs: Tout le mobile | Dossiers Pivot | Serveurs */}
        <div className="px-5 pt-3 pb-2 shrink-0">
          <div className="grid grid-cols-3 gap-2">
            <button
              type="button"
              onClick={() => setActiveDestTab('mobile')}
              className={`h-11 px-2.5 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 border transition-colors ${
                activeDestTab === 'mobile'
                  ? 'bg-sky-600 text-white border-sky-600 shadow-xs'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
              }`}
            >
              <Smartphone className="w-4 h-4 shrink-0" />
              <span className="truncate">Tout le mobile</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveDestTab('pivot')}
              className={`h-11 px-2.5 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 border transition-colors ${
                activeDestTab === 'pivot'
                  ? 'bg-sky-600 text-white border-sky-600 shadow-xs'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
              }`}
            >
              <Folder className="w-4 h-4 shrink-0" />
              <span className="truncate">Dossiers Pivot</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveDestTab('servers')}
              className={`h-11 px-2.5 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 border transition-colors ${
                activeDestTab === 'servers'
                  ? 'bg-sky-600 text-white border-sky-600 shadow-xs'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
              }`}
            >
              <Server className="w-4 h-4 shrink-0" />
              <span className="truncate">
                Serveurs ({networks.length + cloudAccounts.length})
              </span>
            </button>
          </div>
        </div>

        {/* Scrollable Tab Content */}
        <div className="px-5 pb-4 pt-1 overflow-y-auto flex-1 space-y-3">
          {submitError && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700 font-medium">
              {submitError}
            </div>
          )}

          {/* TAB 1: TOUT LE MOBILE */}
          {activeDestTab === 'mobile' && (
            <>
              {!isNative ? (
                <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-600 space-y-2">
                  <p className="font-semibold text-slate-800">
                    Navigation directe du stockage mobile disponible dans l’APK Android
                  </p>
                  <p>
                    Utilisez « Dossiers Pivot » ou l’onglet « Serveurs » ci-dessus depuis votre navigateur.
                  </p>
                </div>
              ) : (
                <>
                  {/* Quick Mobile Shortcut Chips */}
                  <div className="flex items-center gap-2 overflow-x-auto pb-1 no-scrollbar">
                    {MOBILE_SHORTCUTS.map((chip) => {
                      const active =
                        mobilePath.toLowerCase() === chip.path.toLowerCase();
                      return (
                        <button
                          key={chip.path}
                          type="button"
                          onClick={() => {
                            setNewMobileFolderOpen(false);
                            setMobilePath(chip.path);
                          }}
                          className={`h-9 px-3 rounded-xl border text-xs font-medium flex items-center gap-1.5 shrink-0 transition-colors ${
                            active
                              ? 'border-sky-500 bg-sky-50 text-sky-700'
                              : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          {renderShortcutIcon(chip.icon)}
                          <span>{chip.label}</span>
                        </button>
                      );
                    })}
                  </div>

                  {/* Current Mobile Path Bar */}
                  <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200/80">
                    <div className="flex items-center gap-2 min-w-0">
                      {mobilePath !== '' && (
                        <button
                          type="button"
                          onClick={() => {
                            const parts = mobilePath.split('/').filter(Boolean);
                            parts.pop();
                            setMobilePath(parts.join('/'));
                          }}
                          className="h-8 px-2.5 rounded-lg bg-white border border-slate-200 text-slate-700 text-xs font-medium flex items-center gap-1 hover:bg-slate-100 shrink-0"
                        >
                          <ArrowLeft className="w-3.5 h-3.5" />
                          Retour
                        </button>
                      )}
                      <span className="text-sm font-semibold text-slate-800 truncate">
                        {mobileDisplayName}
                      </span>
                    </div>
                    {mobileCanCreate && (
                      <button
                        type="button"
                        onClick={() => {
                          setNewMobileFolderName('');
                          setNewMobileFolderOpen((v) => !v);
                        }}
                        className="h-8 px-2.5 rounded-lg bg-white border border-slate-200 text-slate-700 hover:bg-slate-100 text-xs font-semibold flex items-center gap-1.5 shrink-0"
                      >
                        <FolderPlus className="w-3.5 h-3.5 text-sky-600" />
                        Nouveau
                      </button>
                    )}
                  </div>

                  {newMobileFolderOpen && (
                    <form
                      onSubmit={handleCreateMobileFolder}
                      className="flex items-center gap-2 p-2.5 rounded-xl bg-sky-50/70 border border-sky-200"
                    >
                      <input
                        type="text"
                        autoFocus
                        value={newMobileFolderName}
                        onChange={(e) => setNewMobileFolderName(e.target.value)}
                        placeholder="Nom du nouveau dossier"
                        className="flex-1 h-9 px-3 rounded-lg border border-slate-300 bg-white text-xs focus:outline-none focus:ring-2 focus:ring-sky-500"
                      />
                      <button
                        type="submit"
                        className="h-9 px-3 rounded-lg bg-sky-600 text-white text-xs font-semibold hover:bg-sky-700"
                      >
                        Créer
                      </button>
                    </form>
                  )}

                  {mobileError && (
                    <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-800">
                      {mobileError}
                    </div>
                  )}

                  {mobileLoading ? (
                    <div className="py-10 text-center text-xs text-slate-500 flex items-center justify-center gap-2">
                      <RefreshCw className="w-4 h-4 animate-spin text-sky-600" />
                      Lecture des dossiers du téléphone...
                    </div>
                  ) : mobileDirs.length === 0 ? (
                    <div className="py-10 text-center text-xs text-slate-500 border border-slate-100 rounded-xl">
                      Aucun sous-dossier ici. Vous pouvez directement confirmer l’envoi dans « {mobileDisplayName} ».
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-100 border border-slate-200/80 rounded-2xl overflow-hidden bg-white">
                      {mobileDirs.map((dir) => (
                        <button
                          key={dir.path}
                          type="button"
                          onClick={() => {
                            setNewMobileFolderOpen(false);
                            setMobilePath(dir.path);
                          }}
                          className="w-full flex items-center justify-between gap-3 px-4 py-3 hover:bg-slate-50 transition-colors text-left"
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <Folder className="w-5 h-5 text-amber-500 shrink-0" />
                            <div className="min-w-0">
                              <p className="text-sm font-medium text-slate-900 truncate">
                                {dir.name}
                              </p>
                              <p className="text-xs text-slate-500 tabular-nums">
                                {dir.dirCount} dossier{dir.dirCount > 1 ? 's' : ''} ·{' '}
                                {dir.fileCount} fichier{dir.fileCount > 1 ? 's' : ''}
                              </p>
                            </div>
                          </div>
                          <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                        </button>
                      ))}
                    </div>
                  )}
                </>
              )}
            </>
          )}

          {/* TAB 2: DOSSIERS PIVOT */}
          {activeDestTab === 'pivot' && (
            <>
              <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200/80">
                <div className="flex items-center gap-2 min-w-0">
                  {pivotHistory.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        const prev = pivotHistory[pivotHistory.length - 1];
                        setPivotHistory((h) => h.slice(0, -1));
                        setPivotParentId(prev.id);
                      }}
                      className="h-8 px-2.5 rounded-lg bg-white border border-slate-200 text-slate-700 text-xs font-medium flex items-center gap-1 hover:bg-slate-100 shrink-0"
                    >
                      <ArrowLeft className="w-3.5 h-3.5" />
                      Retour
                    </button>
                  )}
                  <span className="text-sm font-semibold text-slate-800 truncate">
                    {pivotCurrentFolderName}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setNewPivotFolderName('');
                    setNewPivotFolderOpen((v) => !v);
                  }}
                  className="h-8 px-2.5 rounded-lg bg-white border border-slate-200 text-slate-700 hover:bg-slate-100 text-xs font-semibold flex items-center gap-1.5 shrink-0"
                >
                  <FolderPlus className="w-3.5 h-3.5 text-sky-600" />
                  Nouveau
                </button>
              </div>

              {newPivotFolderOpen && (
                <form
                  onSubmit={handleCreatePivotFolder}
                  className="flex items-center gap-2 p-2.5 rounded-xl bg-sky-50/70 border border-sky-200"
                >
                  <input
                    type="text"
                    autoFocus
                    value={newPivotFolderName}
                    onChange={(e) => setNewPivotFolderName(e.target.value)}
                    placeholder="Nom du dossier Pivot"
                    className="flex-1 h-9 px-3 rounded-lg border border-slate-300 bg-white text-xs focus:outline-none focus:ring-2 focus:ring-sky-500"
                  />
                  <button
                    type="submit"
                    className="h-9 px-3 rounded-lg bg-sky-600 text-white text-xs font-semibold hover:bg-sky-700"
                  >
                    Créer
                  </button>
                </form>
              )}

              {pivotChildFolders.length === 0 ? (
                <div className="py-10 text-center text-xs text-slate-500 border border-slate-100 rounded-xl">
                  Aucun sous-dossier ici. Appuyez sur le bouton bleu ci-dessous pour enregistrer dans « {pivotCurrentFolderName} ».
                </div>
              ) : (
                <div className="divide-y divide-slate-100 border border-slate-200/80 rounded-2xl overflow-hidden bg-white">
                  {pivotChildFolders.map((folder) => {
                    const counts = pivotFolderCounts.get(folder.id) || { dirs: 0, files: 0 };
                    return (
                      <button
                        key={folder.id}
                        type="button"
                        onClick={() => {
                          setNewPivotFolderOpen(false);
                          setPivotHistory((prev) => [
                            ...prev,
                            { id: pivotParentId, title: pivotCurrentFolderName },
                          ]);
                          setPivotParentId(folder.id);
                        }}
                        className="w-full flex items-center justify-between gap-3 px-4 py-3 hover:bg-slate-50 transition-colors text-left"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <Folder className="w-5 h-5 text-amber-500 shrink-0" />
                          <div className="min-w-0">
                            <p className="text-sm font-medium text-slate-900 truncate">
                              {folder.name}
                            </p>
                            <p className="text-xs text-slate-500 tabular-nums">
                              {counts.dirs} dossier{counts.dirs > 1 ? 's' : ''} · {counts.files}{' '}
                              fichier{counts.files > 1 ? 's' : ''}
                            </p>
                          </div>
                        </div>
                        <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                      </button>
                    );
                  })}
                </div>
              )}
            </>
          )}

          {/* TAB 3: SERVEURS ENREGISTRÉS (RÉSEAU LAN / SMB / FTP / WEBDAV + CLOUD) */}
          {activeDestTab === 'servers' && (
            <>
              {!selectedLanServer && !selectedCloudAccount ? (
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200/80">
                    <span className="text-xs font-semibold text-slate-700">
                      Choisissez un serveur enregistré ou un compte Cloud
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenAddServer();
                      }}
                      className="h-7 px-2.5 rounded-lg bg-white border border-slate-200 text-sky-700 hover:bg-sky-50 text-xs font-semibold flex items-center gap-1 shrink-0"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Ajouter
                    </button>
                  </div>

                  {networks.length === 0 && cloudAccounts.length === 0 ? (
                    <div className="py-10 px-4 text-center border border-slate-200/80 rounded-2xl space-y-3">
                      <Server className="w-8 h-8 text-slate-400 mx-auto" />
                      <div className="space-y-1">
                        <p className="text-sm font-semibold text-slate-800">
                          Aucun serveur enregistré
                        </p>
                        <p className="text-xs text-slate-500">
                          Ajoutez un serveur réseau (SMB, FTP, WebDAV, Wi-Fi) ou un compte Cloud dans l’onglet Réseau.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onOpenAddServer();
                        }}
                        className="h-9 px-4 rounded-xl bg-sky-600 text-white text-xs font-semibold hover:bg-sky-700"
                      >
                        Ajouter un serveur maintenant
                      </button>
                    </div>
                  ) : (
                    <>
                      {networks.length > 0 && (
                        <div className="space-y-1.5">
                          <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400 px-1">
                            Serveurs réseau (Wi-Fi / SMB / FTP / WebDAV)
                          </p>
                          <div className="divide-y divide-slate-100 border border-slate-200/80 rounded-2xl overflow-hidden bg-white">
                            {networks.map((conn) => (
                              <button
                                key={conn.id}
                                type="button"
                                onClick={() => {
                                  setLanSubPath('');
                                  setLanError(null);
                                  setSelectedLanServer(conn);
                                }}
                                className="w-full flex items-center justify-between gap-3 px-4 py-3 hover:bg-slate-50 transition-colors text-left"
                              >
                                <div className="flex items-center gap-3 min-w-0">
                                  <div className="w-9 h-9 rounded-xl bg-sky-50 text-sky-600 flex items-center justify-center shrink-0">
                                    {conn.protocol === 'Wi-Fi (LAN)' ? (
                                      <Wifi className="w-4 h-4" />
                                    ) : (
                                      <Server className="w-4 h-4" />
                                    )}
                                  </div>
                                  <div className="min-w-0">
                                    <p className="text-sm font-medium text-slate-900 truncate">
                                      {conn.name}
                                    </p>
                                    <p className="text-xs font-mono text-slate-500 truncate">
                                      {conn.protocol} · {conn.host}:{conn.port}
                                    </p>
                                  </div>
                                </div>
                                <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                              </button>
                            ))}
                          </div>
                        </div>
                      )}

                      {cloudAccounts.length > 0 && (
                        <div className="space-y-1.5">
                          <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400 px-1">
                            Comptes Cloud connectés
                          </p>
                          <div className="divide-y divide-slate-100 border border-slate-200/80 rounded-2xl overflow-hidden bg-white">
                            {cloudAccounts.map((acc) => {
                              const meta = getCloudProviderMeta(acc.provider);
                              return (
                                <button
                                  key={acc.id}
                                  type="button"
                                  onClick={() => {
                                    setCloudBreadcrumbs([]);
                                    setCloudError(null);
                                    setSelectedCloudAccount(acc);
                                  }}
                                  className="w-full flex items-center justify-between gap-3 px-4 py-3 hover:bg-slate-50 transition-colors text-left"
                                >
                                  <div className="flex items-center gap-3 min-w-0">
                                    <div
                                      className="w-9 h-9 rounded-xl text-white flex items-center justify-center shrink-0"
                                      style={{ backgroundColor: meta.color }}
                                    >
                                      <Cloud className="w-4 h-4" />
                                    </div>
                                    <div className="min-w-0">
                                      <p className="text-sm font-medium text-slate-900 truncate">
                                        {acc.name}
                                      </p>
                                      <p className="text-xs text-slate-500 truncate">
                                        {meta.shortLabel}
                                        {acc.email
                                          ? ` · ${acc.email}`
                                          : acc.username
                                          ? ` · ${acc.username}`
                                          : ''}
                                      </p>
                                    </div>
                                  </div>
                                  <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </>
                  )}
                </div>
              ) : selectedLanServer ? (
                <>
                  {/* LAN Server Path Bar */}
                  <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200/80">
                    <div className="flex items-center gap-2 min-w-0">
                      <button
                        type="button"
                        onClick={() => {
                          if (lanSubPath) {
                            const parts = lanSubPath.split('/').filter(Boolean);
                            parts.pop();
                            setLanSubPath(parts.join('/'));
                          } else {
                            setSelectedLanServer(null);
                          }
                        }}
                        className="h-8 px-2.5 rounded-lg bg-white border border-slate-200 text-slate-700 text-xs font-medium flex items-center gap-1 hover:bg-slate-100 shrink-0"
                      >
                        <ArrowLeft className="w-3.5 h-3.5" />
                        {lanSubPath ? 'Retour' : 'Serveurs'}
                      </button>
                      <span className="text-sm font-semibold text-slate-800 truncate">
                        {selectedLanServer.name}
                        {lanSubPath ? ` / ${lanSubPath}` : ''}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => loadLanServerDirectory(selectedLanServer, lanSubPath)}
                      aria-label="Actualiser"
                      className="min-w-[32px] h-8 flex items-center justify-center rounded-lg bg-white border border-slate-200 text-slate-600 hover:bg-slate-100"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${lanLoading ? 'animate-spin' : ''}`} />
                    </button>
                  </div>

                  {selectedLanServer.protocol === 'SMB' && !lanSubPath && (
                    <div className="p-3 rounded-xl bg-sky-50 border border-sky-200 text-xs text-sky-900 space-y-2">
                      <p>
                        Ouvrez d’abord un dossier partagé SMB ci-dessous avant d’y envoyer vos fichiers.
                      </p>
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          const clean = manualSmbShare.trim().replace(/^\/+|\/+$/g, '');
                          if (clean) {
                            setManualSmbShare('');
                            setLanSubPath(clean);
                          }
                        }}
                        className="flex items-center gap-2"
                      >
                        <input
                          type="text"
                          value={manualSmbShare}
                          onChange={(e) => setManualSmbShare(e.target.value)}
                          placeholder="Nom du partage (ex : Public, Disque dur)"
                          className="flex-1 h-8 px-2.5 rounded-lg border border-sky-300 bg-white text-xs"
                        />
                        <button
                          type="submit"
                          className="h-8 px-3 rounded-lg bg-sky-600 text-white text-xs font-semibold"
                        >
                          Ouvrir
                        </button>
                      </form>
                    </div>
                  )}

                  {lanError && (
                    <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
                      {lanError}
                    </div>
                  )}

                  {lanLoading ? (
                    <div className="py-10 text-center text-xs text-slate-500 flex items-center justify-center gap-2">
                      <RefreshCw className="w-4 h-4 animate-spin text-sky-600" />
                      Connexion à {selectedLanServer.name}...
                    </div>
                  ) : lanItems.length === 0 ? (
                    <div className="py-8 text-center text-xs text-slate-500 border border-slate-100 rounded-xl">
                      {selectedLanServer.protocol === 'SMB' && !lanSubPath
                        ? 'Saisissez ou sélectionnez le nom du partage SMB ci-dessus.'
                        : `Aucun sous-dossier ici. Vous pouvez envoyer directement dans « ${destinationLabel} ».`}
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-100 border border-slate-200/80 rounded-2xl overflow-hidden bg-white">
                      {lanItems.map((dir) => (
                        <button
                          key={`${dir.url}-${dir.name}`}
                          type="button"
                          onClick={() => {
                            if (selectedLanServer.protocol === 'SMB' && dir.smbPath) {
                              setLanSubPath(dir.smbPath.replace(/^\/+|\/+$/g, ''));
                              return;
                            }
                            if (selectedLanServer.protocol === 'FTP' && dir.ftpPath) {
                              setLanSubPath(dir.ftpPath.replace(/^\/+/, ''));
                              return;
                            }
                            const next = lanSubPath
                              ? `${lanSubPath.replace(/\/$/, '')}/${dir.name}`
                              : dir.name;
                            setLanSubPath(next);
                          }}
                          className="w-full flex items-center justify-between gap-3 px-4 py-3 hover:bg-slate-50 transition-colors text-left"
                        >
                          <div className="flex items-center gap-3 min-w-0">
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
                </>
              ) : selectedCloudAccount ? (
                <>
                  {/* Cloud Account Path Bar */}
                  <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200/80">
                    <div className="flex items-center gap-2 min-w-0">
                      <button
                        type="button"
                        onClick={() => {
                          if (cloudBreadcrumbs.length > 0) {
                            setCloudBreadcrumbs((prev) => prev.slice(0, -1));
                          } else {
                            setSelectedCloudAccount(null);
                          }
                        }}
                        className="h-8 px-2.5 rounded-lg bg-white border border-slate-200 text-slate-700 text-xs font-medium flex items-center gap-1 hover:bg-slate-100 shrink-0"
                      >
                        <ArrowLeft className="w-3.5 h-3.5" />
                        {cloudBreadcrumbs.length > 0 ? 'Retour' : 'Serveurs'}
                      </button>
                      <span className="text-sm font-semibold text-slate-800 truncate">
                        {cloudBreadcrumbs.length > 0
                          ? cloudBreadcrumbs[cloudBreadcrumbs.length - 1].name
                          : selectedCloudAccount.name}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setNewCloudFolderName('');
                        setNewCloudFolderOpen((v) => !v);
                      }}
                      className="h-8 px-2.5 rounded-lg bg-white border border-slate-200 text-slate-700 hover:bg-slate-100 text-xs font-semibold flex items-center gap-1.5 shrink-0"
                    >
                      <FolderPlus className="w-3.5 h-3.5 text-sky-600" />
                      Nouveau
                    </button>
                  </div>

                  {newCloudFolderOpen && (
                    <form
                      onSubmit={handleCreateCloudSubfolder}
                      className="flex items-center gap-2 p-2.5 rounded-xl bg-sky-50/70 border border-sky-200"
                    >
                      <input
                        type="text"
                        autoFocus
                        value={newCloudFolderName}
                        onChange={(e) => setNewCloudFolderName(e.target.value)}
                        placeholder="Nom du dossier Cloud"
                        className="flex-1 h-9 px-3 rounded-lg border border-slate-300 bg-white text-xs focus:outline-none focus:ring-2 focus:ring-sky-500"
                      />
                      <button
                        type="submit"
                        className="h-9 px-3 rounded-lg bg-sky-600 text-white text-xs font-semibold hover:bg-sky-700"
                      >
                        Créer
                      </button>
                    </form>
                  )}

                  {cloudError && (
                    <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700">
                      {cloudError}
                    </div>
                  )}

                  {cloudLoading ? (
                    <div className="py-10 text-center text-xs text-slate-500 flex items-center justify-center gap-2">
                      <RefreshCw className="w-4 h-4 animate-spin text-sky-600" />
                      Chargement des dossiers Cloud...
                    </div>
                  ) : cloudItems.length === 0 ? (
                    <div className="py-8 text-center text-xs text-slate-500 border border-slate-100 rounded-xl">
                      Aucun sous-dossier ici. Appuyez sur le bouton bleu ci-dessous pour envoyer dans « {destinationLabel} ».
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-100 border border-slate-200/80 rounded-2xl overflow-hidden bg-white">
                      {cloudItems.map((dir) => (
                        <button
                          key={dir.id}
                          type="button"
                          onClick={() => {
                            setNewCloudFolderOpen(false);
                            setCloudBreadcrumbs((prev) => [
                              ...prev,
                              { id: dir.path, name: dir.name },
                            ]);
                          }}
                          className="w-full flex items-center justify-between gap-3 px-4 py-3 hover:bg-slate-50 transition-colors text-left"
                        >
                          <div className="flex items-center gap-3 min-w-0">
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
                </>
              ) : null}
            </>
          )}
        </div>

        {/* Footer Buttons */}
        <div className="px-5 py-4 border-t border-slate-100 bg-white flex items-center gap-3 shrink-0">
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            className="h-11 px-5 rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 text-sm font-medium shrink-0 disabled:opacity-60"
          >
            Annuler
          </button>
          <button
            type="button"
            disabled={!canConfirmDestination}
            onClick={handleConfirmTransfer}
            className="flex-1 h-11 px-4 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-sm font-semibold flex items-center justify-center gap-2 disabled:opacity-50 transition-colors truncate"
          >
            {submitting ? (
              <>
                <RefreshCw className="w-4 h-4 animate-spin shrink-0" />
                <span>Transfert en cours...</span>
              </>
            ) : (
              <>
                <Check className="w-4 h-4 shrink-0" />
                <span className="truncate">
                  {destinationLabel
                    ? `${confirmVerb} vers « ${destinationLabel} »`
                    : 'Sélectionnez un serveur'}
                </span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
};
