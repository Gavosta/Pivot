import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Check,
  ChevronRight,
  Download,
  FileText,
  Folder,
  FolderInput,
  FolderPlus,
  HardDrive,
  Image as ImageIcon,
  Music,
  ShieldAlert,
  Smartphone,
  Video,
  X,
} from 'lucide-react';
import { Capacitor } from '@capacitor/core';
import type { FileEntry } from '../types/files';
import {
  ROOT_IDS,
  createFolder,
  mapDeviceDirPathToPivotRoot,
  type MoveDestination,
} from '../services/fileStore';
import {
  type DeviceDirectoryItem,
  PivotDeviceSync,
} from '../services/pivotDevicePlugin';

interface MoveFilesModalProps {
  itemsToMove: FileEntry[];
  allFiles: FileEntry[];
  onClose: () => void;
  onConfirmMove: (destination: MoveDestination) => Promise<void>;
  onRequestAllFilesAccess?: () => Promise<void>;
  onFolderCreated?: () => Promise<void>;
  customTitle?: string;
  customSubtitle?: string;
  confirmVerb?: string;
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
}) => {
  const isNative = Capacitor.isNativePlatform();
  const [browseTab, setBrowseTab] = useState<'mobile' | 'pivot'>(
    isNative ? 'mobile' : 'pivot'
  );

  // Android real storage browser state
  const [rootPath, setRootPath] = useState('/storage/emulated/0');
  const [currentPath, setCurrentPath] = useState('/storage/emulated/0');
  const [parentPath, setParentPath] = useState('');
  const [allFilesAccess, setAllFilesAccess] = useState(true);
  const [deviceDirs, setDeviceDirs] = useState<DeviceDirectoryItem[]>([]);
  const [loadingDirs, setLoadingDirs] = useState(false);
  const [dirError, setDirError] = useState<string | null>(null);

  // Pivot folder browser state (used on Web or when switching to Dossiers Pivot)
  const [pivotParentId, setPivotParentId] = useState<string>(ROOT_IDS.PRIMARY);

  // Create subfolder inline input
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const movingFolderIds = useMemo(
    () => new Set(itemsToMove.filter((i) => i.kind === 'folder').map((i) => i.id)),
    [itemsToMove]
  );

  const loadAndroidDirectories = useCallback(async (pathToLoad: string) => {
    setLoadingDirs(true);
    setDirError(null);
    try {
      const res = await PivotDeviceSync.listDeviceDirectories({
        parentPath: pathToLoad || undefined,
      });
      setRootPath(res.rootPath || '/storage/emulated/0');
      setCurrentPath(res.currentPath || '/storage/emulated/0');
      setParentPath(res.parentPath || '');
      setAllFilesAccess(Boolean(res.allFilesAccess));
      setDeviceDirs(res.directories || []);
    } catch (err) {
      setDirError(
        err instanceof Error
          ? err.message
          : 'Impossible de charger les dossiers du mobile.'
      );
    } finally {
      setLoadingDirs(false);
    }
  }, []);

  useEffect(() => {
    if (browseTab === 'mobile' && isNative) {
      void loadAndroidDirectories('');
    }
  }, [browseTab, isNative, loadAndroidDirectories]);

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
    if (!currentPath || currentPath === rootPath) return 'Stockage interne';
    const parts = currentPath.split('/').filter(Boolean);
    return parts[parts.length - 1] || 'Stockage interne';
  }, [currentPath, rootPath]);

  const androidBreadcrumb = useMemo(() => {
    if (!currentPath || currentPath === rootPath) return 'Stockage interne';
    const rel = currentPath.startsWith(rootPath)
      ? currentPath.slice(rootPath.length).replace(/^\/+/, '')
      : currentPath;
    return rel ? `Stockage interne / ${rel}` : 'Stockage interne';
  }, [currentPath, rootPath]);

  // Pivot virtual folder children
  const pivotSubfolders = useMemo(() => {
    return allFiles
      .filter(
        (f) =>
          !f.trashed &&
          f.kind === 'folder' &&
          f.parentId === pivotParentId &&
          !movingFolderIds.has(f.id)
      )
      .sort((a, b) => a.name.localeCompare(b.name, 'fr'));
  }, [allFiles, pivotParentId, movingFolderIds]);

  const currentPivotFolder = useMemo(
    () => allFiles.find((f) => f.id === pivotParentId) || null,
    [allFiles, pivotParentId]
  );

  const currentPivotTitle = useMemo(() => {
    if (pivotParentId === ROOT_IDS.PRIMARY) return 'Stockage principal';
    return currentPivotFolder?.name || 'Dossier Pivot';
  }, [pivotParentId, currentPivotFolder]);

  const handleCreateSubfolder = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newFolderName.trim();
    if (!clean) return;
    setSubmitting(true);
    setDirError(null);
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
      } else {
        const created = await createFolder(clean, pivotParentId);
        setNewFolderName('');
        setCreatingFolder(false);
        setPivotParentId(created.id);
        if (onFolderCreated) await onFolderCreated();
      }
    } catch (err) {
      setDirError(
        err instanceof Error ? err.message : 'Erreur lors de la création du dossier.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleMoveHere = async () => {
    setSubmitting(true);
    try {
      if (browseTab === 'mobile' && isNative) {
        const sampleKind = itemsToMove[0]?.kind || 'document';
        await onConfirmMove({
          kind: 'android-path',
          dirPath: currentPath,
          folderName: currentAndroidFolderName,
          pivotParentId: mapDeviceDirPathToPivotRoot(currentPath, sampleKind),
        });
      } else {
        await onConfirmMove({
          kind: 'pivot-folder',
          folderId: pivotParentId,
        });
      }
    } finally {
      setSubmitting(false);
    }
  };

  const summaryLabel =
    customTitle ||
    (itemsToMove.length === 1
      ? `${confirmVerb} « ${itemsToMove[0].name} »`
      : `${confirmVerb} ${itemsToMove.length} éléments`);

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/55 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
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
                {customSubtitle || 'Choisissez le dossier de destination sur le mobile'}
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

        {/* Mode toggle when native */}
        {isNative && (
          <div className="px-4 pt-3 flex items-center gap-2">
            <button
              type="button"
              onClick={() => setBrowseTab('mobile')}
              className={`flex-1 h-9 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors ${
                browseTab === 'mobile'
                  ? 'bg-sky-600 text-white shadow-xs'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              <Smartphone className="w-3.5 h-3.5" />
              Tout le mobile
            </button>
            <button
              type="button"
              onClick={() => setBrowseTab('pivot')}
              className={`flex-1 h-9 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors ${
                browseTab === 'pivot'
                  ? 'bg-sky-600 text-white shadow-xs'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              <Folder className="w-3.5 h-3.5" />
              Dossiers Pivot
            </button>
          </div>
        )}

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

              {/* Quick shortcuts across mobile */}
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
              ) : deviceDirs.length === 0 ? (
                <div className="py-8 text-center text-xs text-slate-500 bg-slate-50 rounded-xl border border-slate-100">
                  Aucun sous-dossier ici. Vous pouvez déplacer directement dans « {currentAndroidFolderName} ».
                </div>
              ) : (
                <div className="divide-y divide-slate-100 border border-slate-200/80 rounded-xl overflow-hidden">
                  {deviceDirs.map((dir) => (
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
            </>
          ) : (
            <>
              {/* Pivot folder hierarchy */}
              <div className="flex items-center justify-between gap-2 bg-slate-50 border border-slate-200/80 rounded-xl px-3 py-2">
                <div className="flex items-center gap-2 min-w-0">
                  {pivotParentId !== ROOT_IDS.PRIMARY && (
                    <button
                      type="button"
                      onClick={() =>
                        setPivotParentId(
                          currentPivotFolder?.parentId || ROOT_IDS.PRIMARY
                        )
                      }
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

              {pivotSubfolders.length === 0 ? (
                <div className="py-8 text-center text-xs text-slate-500 bg-slate-50 rounded-xl border border-slate-100">
                  Aucun sous-dossier ici. Déplacez directement dans « {currentPivotTitle} ».
                </div>
              ) : (
                <div className="divide-y divide-slate-100 border border-slate-200/80 rounded-xl overflow-hidden">
                  {pivotSubfolders.map((folder) => (
                    <button
                      key={folder.id}
                      type="button"
                      onClick={() => setPivotParentId(folder.id)}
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
            </>
          )}
        </div>

        {/* Footer CTA */}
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
            disabled={submitting}
            onClick={() => void handleMoveHere()}
            className="flex-1 h-10 px-4 rounded-xl bg-sky-600 text-white hover:bg-sky-700 text-xs sm:text-sm font-semibold flex items-center justify-center gap-1.5 disabled:opacity-60 shadow-xs"
          >
            <Check className="w-4 h-4" />
            <span className="truncate">
              {submitting
                ? 'Transfert en cours...'
                : `${confirmVerb} vers « ${
                    browseTab === 'mobile' && isNative
                      ? currentAndroidFolderName
                      : currentPivotTitle
                  } »`}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
};
