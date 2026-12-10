import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  CheckSquare,
  Copy,
  Folder,
  FolderInput,
  HardDrive,
  Monitor,
  RefreshCw,
  Search,
  ShieldAlert,
  Smartphone,
  Square,
  Upload,
  X,
} from 'lucide-react';
import { Capacitor } from '@capacitor/core';
import type {
  DesktopDriveInfo,
  DesktopFsItem,
  DesktopUserFolder,
  FileEntry,
} from '../types/files';
import {
  getMobileStorageRoots,
  listDesktopDirectory,
  listDesktopDrives,
  listDesktopUserFolders,
  listMobileDirectoryContents,
} from '../services/deviceSyncService';
import {
  type DeviceDirectoryItem,
  type DeviceStorageRoot,
  PivotDeviceSync,
  type SafTreeRoot,
} from '../services/pivotDevicePlugin';
import { detectKindFromFilename, formatBytes, isHiddenIniFilename } from '../services/fileStore';
import { isElectronDesktop } from '../services/lanWifiService';
import { FileThumbnail } from './FileThumbnail';

function formatDesktopPickerPath(dirPath: string): string {
  if (!dirPath) return 'Chargement...';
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

interface DeviceSourcePickerModalProps {
  targetLabel: string;
  allMobileFiles: FileEntry[];
  onClose: () => void;
  onConfirmDesktopItems: (items: DesktopFsItem[], moveMode: boolean) => Promise<void>;
  onConfirmMobileEntries: (entries: FileEntry[], moveMode: boolean) => Promise<void>;
  onOpenSystemFilePicker?: () => void;
}

export const DeviceSourcePickerModal: React.FC<DeviceSourcePickerModalProps> = ({
  targetLabel,
  allMobileFiles,
  onClose,
  onConfirmDesktopItems,
  onConfirmMobileEntries,
  onOpenSystemFilePicker,
}) => {
  const isNative = Capacitor.isNativePlatform();
  const isDesktop = !isNative && isElectronDesktop();
  const [sourceTab, setSourceTab] = useState<'desktop' | 'mobile' | 'pivot'>(
    isDesktop ? 'desktop' : isNative ? 'mobile' : 'pivot'
  );
  const [query, setQuery] = useState('');
  const [submitting, setSubmitting] = useState<'copy' | 'move' | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Desktop PC browser state
  const [userFolders, setUserFolders] = useState<DesktopUserFolder[]>([]);
  const [drives, setDrives] = useState<DesktopDriveInfo[]>([]);
  const [currentPath, setCurrentPath] = useState('');
  const [parentPath, setParentPath] = useState<string | null>(null);
  const [desktopItems, setDesktopItems] = useState<DesktopFsItem[]>([]);
  const [loadingDesktop, setLoadingDesktop] = useState(false);
  const [selectedDesktopByPath, setSelectedDesktopByPath] = useState<
    Map<string, DesktopFsItem>
  >(new Map());

  // Android Mobile real storage browser state
  const [mobileRoots, setMobileRoots] = useState<DeviceStorageRoot[]>([]);
  const [mobileSafTrees, setMobileSafTrees] = useState<SafTreeRoot[]>([]);
  const [mobileAllFilesAccess, setMobileAllFilesAccess] = useState(true);
  const [mobileCurrentPath, setMobileCurrentPath] = useState('');
  const [mobileParentPath, setMobileParentPath] = useState('');
  const [mobileSafUri, setMobileSafUri] = useState<string | undefined>(undefined);
  const [mobileSafDocId, setMobileSafDocId] = useState<string | undefined>(undefined);
  const [safHistory, setSafHistory] = useState<
    Array<{ safTreeUri?: string; documentId?: string }>
  >([]);
  const [mobileDirs, setMobileDirs] = useState<DeviceDirectoryItem[]>([]);
  const [mobileFiles, setMobileFiles] = useState<
    Array<{
      id: string;
      name: string;
      path: string;
      uri: string;
      size: number;
      mimeType: string;
      modifiedAt: number;
      parentFolder: string;
    }>
  >([]);
  const [loadingMobile, setLoadingMobile] = useState(false);
  const [selectedMobileByKey, setSelectedMobileByKey] = useState<
    Map<string, FileEntry>
  >(new Map());

  // Pivot library selection state
  const [selectedPivotIds, setSelectedPivotIds] = useState<Set<string>>(new Set());

  const loadDesktopPath = useCallback(async (dirPath: string) => {
    if (!dirPath) return;
    setLoadingDesktop(true);
    setError(null);
    try {
      const listing = await listDesktopDirectory(dirPath);
      setCurrentPath(listing.path);
      setParentPath(listing.parentPath);
      setDesktopItems(listing.items);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Impossible d’ouvrir ce dossier PC.'
      );
    } finally {
      setLoadingDesktop(false);
    }
  }, []);

  const loadMobilePath = useCallback(
    async (opts: { dirPath?: string; safTreeUri?: string; documentId?: string }) => {
      setLoadingMobile(true);
      setError(null);
      try {
        const listing = await listMobileDirectoryContents(opts);
        setMobileCurrentPath(listing.currentPath || '');
        setMobileParentPath(listing.parentPath || '');
        setMobileSafUri(opts.safTreeUri);
        setMobileSafDocId(opts.documentId);
        setMobileDirs(
          (listing.directories || []).filter((d) => !d.name.startsWith('.'))
        );
        setMobileFiles(listing.files || []);
      } catch (err) {
        setError(
          err instanceof Error
            ? err.message
            : 'Impossible d’ouvrir ce dossier du mobile.'
        );
      } finally {
        setLoadingMobile(false);
      }
    },
    []
  );

  const refreshDesktopDrives = useCallback(async () => {
    if (!isDesktop) return;
    setLoadingDesktop(true);
    try {
      const [uf, drv] = await Promise.all([
        listDesktopUserFolders(),
        listDesktopDrives(true),
      ]);
      setUserFolders(uf);
      setDrives(drv);
      if (currentPath) {
        await loadDesktopPath(currentPath);
      } else {
        const startPath = uf[0]?.path || drv[0]?.rootPath || '';
        if (startPath) await loadDesktopPath(startPath);
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Impossible d’actualiser les disques et mobiles.'
      );
    } finally {
      setLoadingDesktop(false);
    }
  }, [currentPath, isDesktop, loadDesktopPath]);

  useEffect(() => {
    if (!isDesktop) return;
    let active = true;
    (async () => {
      setLoadingDesktop(true);
      try {
        const [uf, drv] = await Promise.all([
          listDesktopUserFolders(),
          listDesktopDrives(true),
        ]);
        if (!active) return;
        setUserFolders(uf);
        setDrives(drv);
        const startPath = uf[0]?.path || drv[0]?.rootPath || '';
        if (startPath) {
          await loadDesktopPath(startPath);
        }
      } catch (err) {
        if (active) {
          setError(
            err instanceof Error ? err.message : 'Impossible de lister le PC.'
          );
        }
      } finally {
        if (active) setLoadingDesktop(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [isDesktop, loadDesktopPath]);

  useEffect(() => {
    if (!isDesktop) return;
    let cancelled = false;
    const syncDrivesSilently = () => {
      if (document.visibilityState === 'hidden') return;
      void listDesktopDrives(true)
        .then((drv) => {
          if (!cancelled) setDrives(drv);
        })
        .catch(() => {});
    };
    const timer = window.setInterval(syncDrivesSilently, 5_000);
    window.addEventListener('focus', syncDrivesSilently);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener('focus', syncDrivesSilently);
    };
  }, [isDesktop]);

  const reloadMobileRootsAndList = useCallback(async () => {
    if (!isNative) return;
    setLoadingMobile(true);
    try {
      const res = await getMobileStorageRoots();
      setMobileRoots(res.roots || []);
      setMobileSafTrees(res.safTrees || []);
      setMobileAllFilesAccess(Boolean(res.allFilesAccess));
      setSafHistory([]);
      const startPath = mobileCurrentPath || res.roots?.[0]?.path || '/storage/emulated/0';
      await loadMobilePath({ dirPath: startPath });
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Impossible de lister le stockage mobile.'
      );
    } finally {
      setLoadingMobile(false);
    }
  }, [isNative, loadMobilePath, mobileCurrentPath]);

  useEffect(() => {
    if (!isNative) return;
    let active = true;
    (async () => {
      setLoadingMobile(true);
      try {
        const res = await getMobileStorageRoots();
        if (!active) return;
        setMobileRoots(res.roots || []);
        setMobileSafTrees(res.safTrees || []);
        setMobileAllFilesAccess(Boolean(res.allFilesAccess));
        setSafHistory([]);
        const startPath = res.roots?.[0]?.path || '/storage/emulated/0';
        await loadMobilePath({ dirPath: startPath });
      } catch (err) {
        if (active) {
          setError(
            err instanceof Error ? err.message : 'Impossible de lister le stockage mobile.'
          );
        }
      } finally {
        if (active) setLoadingMobile(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [isNative, loadMobilePath]);

  const filteredDesktopItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    const visible = desktopItems.filter(
      (item) => item.isDirectory || !isHiddenIniFilename(item.name)
    );
    const list = q
      ? visible.filter((item) => item.name.toLowerCase().includes(q))
      : visible;
    return [...list].sort((a, b) => {
      if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
      return a.name.localeCompare(b.name, 'fr');
    });
  }, [desktopItems, query]);

  const mobileDirEntries = useMemo<FileEntry[]>(() => {
    const q = query.trim().toLowerCase();
    return mobileDirs
      .filter((d) => !q || d.name.toLowerCase().includes(q))
      .map((dir) => ({
        id: `mobile-dir::${dir.path || dir.documentId}`,
        name: dir.name,
        parentId: null,
        kind: 'folder' as const,
        size: 0,
        mimeType: 'inode/directory',
        createdAt: Date.now(),
        modifiedAt: Date.now(),
        trashed: false,
        devicePath: dir.path,
        deviceUri: dir.uri,
        safTreeUri: dir.safTreeUri || mobileSafUri,
        documentId: dir.documentId,
      }));
  }, [mobileDirs, mobileSafUri, query]);

  const mobileFileEntries = useMemo<FileEntry[]>(() => {
    const q = query.trim().toLowerCase();
    return mobileFiles
      .filter((f) => !isHiddenIniFilename(f.name) && (!q || f.name.toLowerCase().includes(q)))
      .map((f) => ({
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
        parentFolderName: f.parentFolder,
      }));
  }, [mobileFiles, query]);

  const pivotCandidates = useMemo(() => {
    const q = query.trim().toLowerCase();
    return allMobileFiles
      .filter(
        (f) =>
          !f.trashed &&
          !f.isSystem &&
          (f.kind === 'folder' || !isHiddenIniFilename(f.name))
      )
      .filter((f) => !q || f.name.toLowerCase().includes(q))
      .sort((a, b) => {
        if (a.kind === 'folder' && b.kind !== 'folder') return -1;
        if (a.kind !== 'folder' && b.kind === 'folder') return 1;
        return b.modifiedAt - a.modifiedAt;
      })
      .slice(0, 200);
  }, [allMobileFiles, query]);

  const selectedCount =
    sourceTab === 'desktop'
      ? selectedDesktopByPath.size
      : sourceTab === 'mobile'
      ? selectedMobileByKey.size
      : selectedPivotIds.size;

  const toggleDesktopItem = (item: DesktopFsItem) => {
    setSelectedDesktopByPath((prev) => {
      const next = new Map(prev);
      if (next.has(item.path)) next.delete(item.path);
      else next.set(item.path, item);
      return next;
    });
  };

  const toggleMobileEntry = (entry: FileEntry) => {
    setSelectedMobileByKey((prev) => {
      const next = new Map(prev);
      if (next.has(entry.id)) next.delete(entry.id);
      else next.set(entry.id, entry);
      return next;
    });
  };

  const handleToggleAllVisible = () => {
    if (sourceTab === 'desktop') {
      const allVisibleSelected =
        filteredDesktopItems.length > 0 &&
        filteredDesktopItems.every((i) => selectedDesktopByPath.has(i.path));
      setSelectedDesktopByPath((prev) => {
        const next = new Map(prev);
        if (allVisibleSelected) {
          for (const i of filteredDesktopItems) next.delete(i.path);
        } else {
          for (const i of filteredDesktopItems) next.set(i.path, i);
        }
        return next;
      });
      return;
    }

    if (sourceTab === 'mobile') {
      const combined = [...mobileDirEntries, ...mobileFileEntries];
      const allSelected =
        combined.length > 0 && combined.every((e) => selectedMobileByKey.has(e.id));
      setSelectedMobileByKey((prev) => {
        const next = new Map(prev);
        if (allSelected) {
          for (const e of combined) next.delete(e.id);
        } else {
          for (const e of combined) next.set(e.id, e);
        }
        return next;
      });
      return;
    }

    const allIds = pivotCandidates.map((c) => c.id);
    if (selectedPivotIds.size >= allIds.length) {
      setSelectedPivotIds(new Set());
    } else {
      setSelectedPivotIds(new Set(allIds));
    }
  };

  const handleConfirm = async (moveMode: boolean) => {
    if (selectedCount === 0) return;
    setSubmitting(moveMode ? 'move' : 'copy');
    setError(null);
    try {
      if (sourceTab === 'desktop') {
        await onConfirmDesktopItems(
          Array.from(selectedDesktopByPath.values()),
          moveMode
        );
      } else if (sourceTab === 'mobile') {
        await onConfirmMobileEntries(
          Array.from(selectedMobileByKey.values()),
          moveMode
        );
      } else {
        const chosen = allMobileFiles.filter((f) => selectedPivotIds.has(f.id));
        await onConfirmMobileEntries(chosen, moveMode);
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Échec du transfert.');
    } finally {
      setSubmitting(null);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="w-full sm:max-w-xl bg-white rounded-t-3xl sm:rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[88vh]">
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3.5 border-b border-slate-100 gap-2">
          <div className="min-w-0">
            <h3 className="text-sm sm:text-base font-semibold text-slate-900 truncate">
              {isDesktop
                ? `Envoyer depuis ce PC vers ${targetLabel}`
                : `Envoyer vers ${targetLabel}`}
            </h3>
            <p className="text-xs text-slate-500 truncate">
              Cochez un ou plusieurs dossiers et fichiers (envoi complet des sous-dossiers)
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer"
            className="w-8 h-8 rounded-lg text-slate-500 hover:bg-slate-100 flex items-center justify-center shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Source Tabs */}
        {(isDesktop || isNative) && (
          <div className="px-4 pt-2.5 pb-1 flex items-center gap-1.5 border-b border-slate-100 bg-slate-50/40">
            {isDesktop && (
              <button
                type="button"
                onClick={() => setSourceTab('desktop')}
                className={`flex-1 h-8 px-3 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors ${
                  sourceTab === 'desktop'
                    ? 'bg-sky-600 text-white shadow-xs'
                    : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-100'
                }`}
              >
                <Monitor className="w-3.5 h-3.5" />
                Disques &amp; dossiers PC
                {selectedDesktopByPath.size > 0 && ` (${selectedDesktopByPath.size})`}
              </button>
            )}
            {isNative && (
              <button
                type="button"
                onClick={() => setSourceTab('mobile')}
                className={`flex-1 h-8 px-3 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors ${
                  sourceTab === 'mobile'
                    ? 'bg-sky-600 text-white shadow-xs'
                    : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-100'
                }`}
              >
                <HardDrive className="w-3.5 h-3.5" />
                Tout le mobile
                {selectedMobileByKey.size > 0 && ` (${selectedMobileByKey.size})`}
              </button>
            )}
            <button
              type="button"
              onClick={() => setSourceTab('pivot')}
              className={`flex-1 h-8 px-3 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors ${
                sourceTab === 'pivot'
                  ? 'bg-sky-600 text-white shadow-xs'
                  : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-100'
              }`}
            >
              <Smartphone className="w-3.5 h-3.5" />
              Bibliothèque Pivot
              {selectedPivotIds.size > 0 && ` (${selectedPivotIds.size})`}
            </button>
          </div>
        )}

        {/* Controls / Shortcuts / Search */}
        <div className="px-4 py-2.5 border-b border-slate-100 space-y-2 bg-slate-50/70">
          {sourceTab === 'desktop' && isDesktop && (
            <>
              {(() => {
                const mtpDrives = drives.filter((d) =>
                  Boolean(d.isMtp || d.driveType === 'mobile-usb')
                );
                const standardDrives = drives.filter(
                  (d) => !d.isMtp && d.driveType !== 'mobile-usb'
                );
                return (
                  <>
                    {mtpDrives.length > 0 ? (
                      <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
                        {mtpDrives.map((drv) => {
                          const active = currentPath
                            .toLowerCase()
                            .startsWith(drv.rootPath.toLowerCase());
                          return (
                            <button
                              key={drv.rootPath}
                              type="button"
                              onClick={() => void loadDesktopPath(drv.rootPath)}
                              className={`h-8 px-2.5 rounded-lg border text-[11px] font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
                                active
                                  ? 'bg-emerald-600 border-emerald-600 text-white'
                                  : 'bg-emerald-50 border-emerald-200 text-emerald-950 hover:bg-emerald-100'
                              }`}
                            >
                              <Smartphone
                                className={`w-3.5 h-3.5 ${
                                  active ? 'text-white' : 'text-emerald-600'
                                }`}
                              />
                              <span>{drv.label}</span>
                            </button>
                          );
                        })}
                      </div>
                    ) : (
                      <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-white border border-slate-200">
                        <span className="text-[11px] text-slate-600 truncate">
                          Mobile USB non détecté — activez « Transfert de fichiers (MTP) »
                        </span>
                        <button
                          type="button"
                          onClick={() => void refreshDesktopDrives()}
                          className="h-6 px-2 rounded-md bg-slate-100 hover:bg-slate-200 text-[10.5px] font-semibold text-slate-700 shrink-0"
                        >
                          Détecter USB
                        </button>
                      </div>
                    )}

                    <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
                      {standardDrives.map((drv) => {
                        const active = currentPath
                          .toLowerCase()
                          .startsWith(drv.rootPath.toLowerCase());
                        return (
                          <button
                            key={drv.rootPath}
                            type="button"
                            onClick={() => void loadDesktopPath(drv.rootPath)}
                            className={`h-7 px-2.5 rounded-lg border text-[11px] font-medium flex items-center gap-1 whitespace-nowrap shrink-0 ${
                              active
                                ? 'bg-sky-50 border-sky-300 text-sky-800 font-semibold'
                                : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100'
                            }`}
                          >
                            <HardDrive className="w-3 h-3 text-sky-600" />
                            {`${drv.letter} ${drv.label ? `(${drv.label})` : ''}`}
                          </button>
                        );
                      })}
                      {userFolders.map((uf) => {
                        const active = currentPath.toLowerCase() === uf.path.toLowerCase();
                        return (
                          <button
                            key={uf.key}
                            type="button"
                            onClick={() => void loadDesktopPath(uf.path)}
                            className={`h-7 px-2.5 rounded-lg border text-[11px] font-medium flex items-center gap-1 whitespace-nowrap shrink-0 ${
                              active
                                ? 'bg-amber-50 border-amber-300 text-amber-900 font-semibold'
                                : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100'
                            }`}
                          >
                            <Folder className="w-3 h-3 text-amber-500" />
                            {uf.label}
                          </button>
                        );
                      })}
                    </div>
                  </>
                );
              })()}

              <div className="flex items-center gap-2 bg-white border border-slate-200 rounded-xl px-2.5 py-1.5">
                {parentPath && (
                  <button
                    type="button"
                    onClick={() => void loadDesktopPath(parentPath)}
                    aria-label="Dossier parent"
                    className="w-7 h-7 rounded-lg bg-slate-100 hover:bg-slate-200 flex items-center justify-center text-slate-700 shrink-0"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                  </button>
                )}
                <p className="text-[11px] font-mono text-slate-700 truncate flex-1">
                  {formatDesktopPickerPath(currentPath)}
                </p>
                <button
                  type="button"
                  onClick={() => void refreshDesktopDrives()}
                  aria-label="Actualiser les disques et mobiles USB"
                  title="Actualiser"
                  className="w-7 h-7 rounded-lg bg-slate-100 hover:bg-slate-200 flex items-center justify-center text-slate-700 shrink-0"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loadingDesktop ? 'animate-spin' : ''}`} />
                </button>
                {onOpenSystemFilePicker && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenSystemFilePicker();
                    }}
                    className="h-7 px-2 rounded-lg bg-slate-100 hover:bg-slate-200 text-[11px] font-medium text-slate-700 flex items-center gap-1 shrink-0"
                  >
                    <Upload className="w-3 h-3" />
                    Explorateur
                  </button>
                )}
              </div>
            </>
          )}

          {sourceTab === 'mobile' && isNative && (
            <>
              {!mobileAllFilesAccess && (
                <div className="p-2 rounded-xl bg-amber-50 border border-amber-200 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <ShieldAlert className="w-4 h-4 text-amber-600 shrink-0" />
                    <p className="text-[11px] text-amber-900 truncate">
                      Autorisez l’accès complet pour voir tout le répertoire mobile.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      await PivotDeviceSync.requestStorageAccess({
                        openAllFilesSettings: true,
                      }).catch(() => {});
                      await reloadMobileRootsAndList();
                    }}
                    className="h-7 px-2.5 rounded-lg bg-amber-600 text-white text-[11px] font-semibold shrink-0 hover:bg-amber-700"
                  >
                    Autoriser tout
                  </button>
                </div>
              )}

              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
                {mobileRoots.map((rt) => {
                  const active =
                    !mobileSafUri &&
                    mobileCurrentPath.startsWith(rt.path);
                  return (
                    <button
                      key={rt.id}
                      type="button"
                      onClick={() => {
                        setSafHistory([]);
                        void loadMobilePath({ dirPath: rt.path });
                      }}
                      className={`h-7 px-2.5 rounded-lg border text-[11px] font-medium flex items-center gap-1 whitespace-nowrap shrink-0 ${
                        active
                          ? 'bg-sky-50 border-sky-300 text-sky-800 font-semibold'
                          : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      <HardDrive className="w-3 h-3 text-sky-600" />
                      {rt.label}
                    </button>
                  );
                })}
                {mobileSafTrees.map((tree) => (
                  <button
                    key={tree.uri}
                    type="button"
                    onClick={() => {
                      setSafHistory([]);
                      void loadMobilePath({
                        safTreeUri: tree.uri,
                        documentId: tree.documentId,
                      });
                    }}
                    className={`h-7 px-2.5 rounded-lg border text-[11px] font-medium flex items-center gap-1 whitespace-nowrap shrink-0 ${
                      mobileSafUri === tree.uri
                        ? 'bg-amber-50 border-amber-300 text-amber-900 font-semibold'
                        : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    <Folder className="w-3 h-3 text-amber-500" />
                    {tree.label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2 bg-white border border-slate-200 rounded-xl px-2.5 py-1.5">
                {(mobileParentPath && !mobileSafUri) || safHistory.length > 0 ? (
                  <button
                    type="button"
                    onClick={() => {
                      if (safHistory.length > 0) {
                        const prev = safHistory[safHistory.length - 1];
                        setSafHistory((h) => h.slice(0, -1));
                        void loadMobilePath(prev);
                      } else if (mobileParentPath) {
                        void loadMobilePath({ dirPath: mobileParentPath });
                      }
                    }}
                    aria-label="Dossier parent"
                    className="w-7 h-7 rounded-lg bg-slate-100 hover:bg-slate-200 flex items-center justify-center text-slate-700 shrink-0"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                  </button>
                ) : null}
                <p className="text-[11px] font-mono text-slate-700 truncate flex-1">
                  {mobileCurrentPath || 'Stockage interne'}
                </p>
                <button
                  type="button"
                  onClick={() => void reloadMobileRootsAndList()}
                  aria-label="Actualiser le mobile"
                  title="Actualiser"
                  className="w-7 h-7 rounded-lg bg-slate-100 hover:bg-slate-200 flex items-center justify-center text-slate-700 shrink-0"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loadingMobile ? 'animate-spin' : ''}`} />
                </button>
                {onOpenSystemFilePicker && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenSystemFilePicker();
                    }}
                    className="h-7 px-2 rounded-lg bg-slate-100 hover:bg-slate-200 text-[11px] font-medium text-slate-700 flex items-center gap-1 shrink-0"
                  >
                    <Upload className="w-3 h-3" />
                    Système
                  </button>
                )}
              </div>
            </>
          )}

          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={
                sourceTab === 'desktop'
                  ? 'Filtrer ce dossier PC...'
                  : sourceTab === 'mobile'
                  ? 'Filtrer ce dossier du mobile...'
                  : 'Rechercher un dossier ou fichier...'
              }
              className="w-full h-9 pl-9 pr-3 rounded-xl border border-slate-200 bg-white text-xs focus:outline-none focus:ring-2 focus:ring-sky-500"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] text-slate-500">
              {isDesktop
                ? 'Copier conserve vos fichiers sur le PC · Déplacer les supprime après transfert.'
                : 'Copier conserve vos fichiers sur l’appareil · Déplacer les supprime après transfert.'}
            </span>
            <button
              type="button"
              onClick={handleToggleAllVisible}
              className="text-xs font-semibold text-sky-700 hover:text-sky-800"
            >
              Tout sélectionner / désélectionner
            </button>
          </div>
        </div>

        {/* List */}
        <div className="p-3 overflow-y-auto flex-1 space-y-2">
          {error && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800">
              {error}
            </div>
          )}

          {sourceTab === 'desktop' && isDesktop ? (
            loadingDesktop ? (
              <p className="py-10 text-center text-xs text-slate-500">
                Lecture du dossier PC...
              </p>
            ) : filteredDesktopItems.length === 0 ? (
              <p className="py-10 text-center text-xs text-slate-500">
                Aucun dossier ou fichier ici.
              </p>
            ) : (
              <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
                {filteredDesktopItems.map((item) => {
                  const checked = selectedDesktopByPath.has(item.path);
                  return (
                    <div
                      key={item.path}
                      className={`flex items-center justify-between gap-2 px-3 py-2 transition-colors ${
                        checked ? 'bg-sky-50' : 'hover:bg-slate-50'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => toggleDesktopItem(item)}
                        aria-label={checked ? 'Désélectionner' : 'Sélectionner'}
                        className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0"
                      >
                        {checked ? (
                          <CheckSquare className="w-4 h-4 text-sky-600" />
                        ) : (
                          <Square className="w-4 h-4 text-slate-400" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (item.isDirectory) {
                            void loadDesktopPath(item.path);
                          } else {
                            toggleDesktopItem(item);
                          }
                        }}
                        className="flex-1 flex items-center gap-2.5 min-w-0 text-left"
                      >
                        <FileThumbnail
                          entry={{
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
                            devicePath: item.path,
                          }}
                          variant="compact"
                        />
                        <div className="min-w-0">
                          <p className="text-xs sm:text-sm font-medium text-slate-900 truncate">
                            {item.name}
                          </p>
                          <p className="text-[11px] text-slate-500 tabular-nums truncate">
                            {item.isDirectory
                              ? 'Dossier — cliquer pour ouvrir ou cocher à gauche'
                              : formatBytes(item.size)}
                          </p>
                        </div>
                      </button>
                      {item.isDirectory && (
                        <button
                          type="button"
                          onClick={() => void loadDesktopPath(item.path)}
                          className="h-7 px-2 rounded-lg border border-slate-200 bg-white text-[11px] font-medium text-slate-700 hover:bg-slate-100 shrink-0"
                        >
                          Ouvrir
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )
          ) : sourceTab === 'mobile' && isNative ? (
            loadingMobile ? (
              <p className="py-10 text-center text-xs text-slate-500">
                Lecture du dossier mobile...
              </p>
            ) : mobileDirEntries.length === 0 && mobileFileEntries.length === 0 ? (
              <p className="py-10 text-center text-xs text-slate-500">
                Aucun dossier ou fichier ici.
              </p>
            ) : (
              <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
                {mobileDirEntries.map((dirEntry, idx) => {
                  const rawDir = mobileDirs.find(
                    (d) => `mobile-dir::${d.path || d.documentId}` === dirEntry.id
                  );
                  const checked = selectedMobileByKey.has(dirEntry.id);
                  return (
                    <div
                      key={`${dirEntry.id}-${idx}`}
                      className={`flex items-center justify-between gap-2 px-3 py-2 transition-colors ${
                        checked ? 'bg-sky-50' : 'hover:bg-slate-50'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => toggleMobileEntry(dirEntry)}
                        aria-label={checked ? 'Désélectionner' : 'Sélectionner'}
                        className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0"
                      >
                        {checked ? (
                          <CheckSquare className="w-4 h-4 text-sky-600" />
                        ) : (
                          <Square className="w-4 h-4 text-slate-400" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (!rawDir) return;
                          const nextSafUri = rawDir.safTreeUri || mobileSafUri;
                          if (nextSafUri) {
                            setSafHistory((h) => [
                              ...h,
                              {
                                safTreeUri: mobileSafUri,
                                documentId: mobileSafDocId,
                              },
                            ]);
                          }
                          void loadMobilePath({
                            dirPath: rawDir.safTreeUri ? undefined : rawDir.path,
                            safTreeUri: nextSafUri,
                            documentId: rawDir.documentId,
                          });
                        }}
                        className="flex-1 flex items-center gap-2 min-w-0 text-left"
                      >
                        <Folder className="w-4 h-4 text-amber-500 shrink-0" />
                        <div className="min-w-0">
                          <p className="text-xs sm:text-sm font-medium text-slate-900 truncate">
                            {dirEntry.name}
                          </p>
                          <p className="text-[11px] text-slate-500 tabular-nums truncate">
                            Dossier — cocher à gauche ou ouvrir
                          </p>
                        </div>
                      </button>
                      {rawDir && (
                        <button
                          type="button"
                          onClick={() => {
                            const nextSafUri = rawDir.safTreeUri || mobileSafUri;
                            if (nextSafUri) {
                              setSafHistory((h) => [
                                ...h,
                                {
                                  safTreeUri: mobileSafUri,
                                  documentId: mobileSafDocId,
                                },
                              ]);
                            }
                            void loadMobilePath({
                              dirPath: rawDir.safTreeUri ? undefined : rawDir.path,
                              safTreeUri: nextSafUri,
                              documentId: rawDir.documentId,
                            });
                          }}
                          className="h-7 px-2 rounded-lg border border-slate-200 bg-white text-[11px] font-medium text-slate-700 hover:bg-slate-100 shrink-0"
                        >
                          Ouvrir
                        </button>
                      )}
                    </div>
                  );
                })}
                {mobileFileEntries.map((fileEntry) => {
                  const checked = selectedMobileByKey.has(fileEntry.id);
                  return (
                    <button
                      key={fileEntry.id}
                      type="button"
                      onClick={() => toggleMobileEntry(fileEntry)}
                      className={`w-full flex items-center justify-between gap-2.5 px-3 py-2 text-left transition-colors ${
                        checked ? 'bg-sky-50' : 'hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        {checked ? (
                          <CheckSquare className="w-4 h-4 text-sky-600 shrink-0" />
                        ) : (
                          <Square className="w-4 h-4 text-slate-300 shrink-0" />
                        )}
                        <FileThumbnail entry={fileEntry} variant="compact" />
                        <div className="min-w-0">
                          <p className="text-xs sm:text-sm font-medium text-slate-900 truncate">
                            {fileEntry.name}
                          </p>
                          <p className="text-[11px] text-slate-500 tabular-nums truncate">
                            {formatBytes(fileEntry.size)}
                          </p>
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            )
          ) : pivotCandidates.length === 0 ? (
            <p className="py-10 text-center text-xs text-slate-500">
              Aucun fichier trouvé dans la bibliothèque.
            </p>
          ) : (
            <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
              {pivotCandidates.map((entry) => {
                const checked = selectedPivotIds.has(entry.id);
                return (
                  <button
                    key={entry.id}
                    type="button"
                    onClick={() => {
                      setSelectedPivotIds((prev) => {
                        const next = new Set(prev);
                        if (next.has(entry.id)) next.delete(entry.id);
                        else next.add(entry.id);
                        return next;
                      });
                    }}
                    className={`w-full flex items-center justify-between gap-2.5 px-3 py-2 text-left transition-colors ${
                      checked ? 'bg-sky-50' : 'hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      {checked ? (
                        <CheckSquare className="w-4 h-4 text-sky-600 shrink-0" />
                      ) : (
                        <Square className="w-4 h-4 text-slate-300 shrink-0" />
                      )}
                      <FileThumbnail entry={entry} variant="compact" />
                      <div className="min-w-0">
                        <p className="text-xs sm:text-sm font-medium text-slate-900 truncate">
                          {entry.name}
                        </p>
                        <p className="text-[11px] text-slate-500 tabular-nums truncate">
                          {entry.kind === 'folder' ? 'Dossier' : formatBytes(entry.size)}
                          {entry.parentFolderName ? ` · ${entry.parentFolderName}` : ''}
                        </p>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-4 py-3 border-t border-slate-100 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onClose}
            className="h-10 px-3.5 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            Annuler
          </button>
          <button
            type="button"
            disabled={selectedCount === 0 || submitting !== null}
            onClick={() => void handleConfirm(false)}
            className="flex-1 min-w-[120px] h-10 px-3.5 rounded-xl bg-indigo-600 text-white hover:bg-indigo-700 text-xs font-semibold disabled:opacity-50 flex items-center justify-center gap-1.5"
          >
            <Copy className="w-3.5 h-3.5" />
            {submitting === 'copy' ? 'Copie...' : `Copier (${selectedCount})`}
          </button>
          <button
            type="button"
            disabled={selectedCount === 0 || submitting !== null}
            onClick={() => void handleConfirm(true)}
            className="flex-1 min-w-[120px] h-10 px-3.5 rounded-xl bg-sky-600 text-white hover:bg-sky-700 text-xs font-semibold disabled:opacity-50 flex items-center justify-center gap-1.5"
          >
            <FolderInput className="w-3.5 h-3.5" />
            {submitting === 'move' ? 'Déplacement...' : `Déplacer (${selectedCount})`}
          </button>
        </div>
      </div>
    </div>
  );
};
