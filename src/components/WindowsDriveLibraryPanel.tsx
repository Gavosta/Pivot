import React from 'react';
import {
  Download,
  FileText,
  FolderOpen,
  HardDrive,
  Image,
  Music2,
  Network,
  RefreshCw,
  Smartphone,
  Video,
} from 'lucide-react';
import type { DesktopDriveInfo, DesktopUserFolder } from '../types/files';
import { formatBytes } from '../services/fileStore';

interface WindowsDriveLibraryPanelProps {
  drives: DesktopDriveInfo[];
  userFolders: DesktopUserFolder[];
  sharedFolders?: DesktopUserFolder[];
  sharedFoldersError?: string | null;
  loading?: boolean;
  onRefresh?: () => void;
  onOpenFolder: (folder: DesktopUserFolder) => void;
  onOpenSharedFolder?: (folder: DesktopUserFolder) => void;
  onOpenDrive?: (drive: DesktopDriveInfo) => void;
}

const QUICK_FOLDER_ICONS: Record<string, React.ComponentType<{ className?: string }>> = {
  desktop: FolderOpen,
  downloads: Download,
  documents: FileText,
  pictures: Image,
  images: Image,
  music: Music2,
  videos: Video,
};

export const WindowsDriveLibraryPanel: React.FC<WindowsDriveLibraryPanelProps> = ({
  drives,
  userFolders,
  sharedFolders = [],
  sharedFoldersError = null,
  loading = false,
  onRefresh,
  onOpenFolder,
  onOpenSharedFolder,
  onOpenDrive,
}) => (
  <section aria-label="Bibliothèque de l’ordinateur" className="space-y-4">
    <div className="flex items-center justify-between gap-3">
      <div>
        <h2 className="text-sm font-semibold text-slate-900">Accès rapide</h2>
        <p className="text-xs text-slate-500">
          Glissez-déposez des fichiers entre Windows et Pivot.
        </p>
      </div>
      {onRefresh && (
        <button
          type="button"
          onClick={onRefresh}
          disabled={loading}
          className="h-8 px-3 rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-60 text-xs font-medium flex items-center gap-1.5"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Actualiser
        </button>
      )}
    </div>

    {userFolders.length > 0 && (
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
        {userFolders.map((folder) => {
          const Icon = QUICK_FOLDER_ICONS[folder.key.toLowerCase()] || FolderOpen;
          return (
            <button
              key={folder.key}
              type="button"
              onClick={() => onOpenFolder(folder)}
              className="rounded-xl border border-slate-200 bg-white px-3 py-3 text-left hover:border-sky-300 hover:bg-sky-50/50 transition-colors"
            >
              <Icon className="w-5 h-5 text-sky-600 mb-2" />
              <span className="block text-xs font-semibold text-slate-900 truncate">
                {folder.label}
              </span>
            </button>
          );
        })}
      </div>
    )}

    <div className="space-y-2">
      <h3 className="text-sm font-semibold text-slate-900">Dossiers partagés Windows</h3>
      {sharedFoldersError ? (
        <p className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">
          {sharedFoldersError}
        </p>
      ) : sharedFolders.length === 0 ? (
        <p className="rounded-xl border border-slate-200 bg-white p-3 text-xs text-slate-500">
          {loading ? 'Recherche des dossiers partagés…' : 'Aucun dossier partagé détecté.'}
        </p>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
          {sharedFolders.map((folder) => (
            <button
              key={folder.key}
              type="button"
              onClick={() => onOpenSharedFolder?.(folder)}
              disabled={!onOpenSharedFolder}
              className="rounded-xl border border-emerald-200 bg-emerald-50/60 px-3 py-3 text-left hover:border-emerald-400 hover:bg-emerald-50 disabled:opacity-60 transition-colors"
            >
              <FolderOpen className="w-5 h-5 text-emerald-700 mb-2" />
              <span className="block text-xs font-semibold text-slate-900 truncate">
                {folder.label}
              </span>
              <span className="mt-1 block text-[10px] text-slate-500 truncate">
                {folder.path}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>

    <div className="space-y-2">
      <h3 className="text-sm font-semibold text-slate-900">Ce PC</h3>
      {drives.length === 0 ? (
        <p className="rounded-xl border border-slate-200 bg-white p-4 text-xs text-slate-500">
          {loading ? 'Recherche des disques…' : 'Aucun disque détecté.'}
        </p>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
          {drives.map((drive) => {
            const isMobile = Boolean(drive.isMtp || drive.driveType === 'mobile-usb');
            const Icon = isMobile
              ? Smartphone
              : drive.driveType === 'network'
                ? Network
                : HardDrive;
            const usedPercent =
              drive.totalBytes > 0
                ? Math.min(100, Math.round((drive.usedBytes / drive.totalBytes) * 100))
                : 0;
            return (
              <button
                key={drive.rootPath}
                type="button"
                onClick={() => onOpenDrive?.(drive)}
                disabled={!onOpenDrive}
                className="rounded-xl border border-slate-200 bg-white p-3 text-left hover:border-sky-300 hover:bg-sky-50/40 disabled:cursor-default transition-colors"
              >
                <div className="flex items-center gap-2.5">
                  <Icon className="w-5 h-5 text-sky-700 shrink-0" />
                  <span className="text-xs font-semibold text-slate-900 truncate">
                    {isMobile ? drive.label : `${drive.label} (${drive.letter})`}
                  </span>
                </div>
                <div className="mt-2 h-1.5 rounded-full bg-slate-100 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-sky-600"
                    style={{ width: `${usedPercent}%` }}
                  />
                </div>
                <p className="mt-1.5 text-[11px] text-slate-500 truncate">
                  {drive.totalBytes > 0
                    ? `${formatBytes(drive.freeBytes)} libres sur ${formatBytes(drive.totalBytes)}`
                    : drive.note || drive.driveType}
                </p>
              </button>
            );
          })}
        </div>
      )}
    </div>
  </section>
);
