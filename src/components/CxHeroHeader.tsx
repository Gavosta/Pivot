import React, { useState } from 'react';
import {
  DownloadCloud,
  FilePlus2,
  FolderPlus,
  MoreVertical,
  RefreshCw,
  Search,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import type { DeviceStorageStats, FileEntry, SavedSignature } from '../types/files';
import { formatBytes } from '../services/fileStore';

interface CxHeroHeaderProps {
  files: FileEntry[];
  signatures: SavedSignature[];
  storageStats?: DeviceStorageStats | null;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  onOpenCleaner: () => void;
  onCreateBlankPdf: () => void;
  onCreateBlankDoc: () => void;
  onImportFiles: () => void;
  onCreateFolder: () => void;
  onSyncDevice: () => void;
  isSyncingDevice?: boolean;
  onOpenApkInfo: () => void;
  onOpenAppUpdate: () => void;
  hasUpdateAvailable?: boolean;
}

export const CxHeroHeader: React.FC<CxHeroHeaderProps> = ({
  files,
  signatures,
  storageStats,
  searchQuery,
  onSearchChange,
  onOpenCleaner,
  onCreateBlankPdf,
  onCreateBlankDoc,
  onImportFiles,
  onCreateFolder,
  onSyncDevice,
  isSyncingDevice = false,
  onOpenApkInfo,
  onOpenAppUpdate,
  hasUpdateAvailable = false,
}) => {
  const [heroSlide, setHeroSlide] = useState<0 | 1>(0);
  const [menuOpen, setMenuOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);

  const activeFiles = files.filter((f) => !f.trashed && f.kind !== 'folder');
  const imagesSize = activeFiles
    .filter((f) => f.kind === 'image')
    .reduce((acc, f) => acc + f.size, 0);
  const audioSize = activeFiles
    .filter((f) => f.kind === 'audio')
    .reduce((acc, f) => acc + f.size, 0);
  const videosSize = activeFiles
    .filter((f) => f.kind === 'video')
    .reduce((acc, f) => acc + f.size, 0);
  const pdfCount = activeFiles.filter((f) => f.kind === 'pdf').length;
  const pdfSize = activeFiles
    .filter((f) => f.kind === 'pdf')
    .reduce((acc, f) => acc + f.size, 0);
  const totalUserBytes = activeFiles.reduce((acc, f) => acc + f.size, 0);

  let usedBytes = totalUserBytes;
  let totalCapacityBytes = 0;
  if (storageStats && storageStats.source === 'android' && storageStats.totalBytes > 0) {
    totalCapacityBytes = storageStats.totalBytes;
    usedBytes = Math.max(totalUserBytes, storageStats.totalBytes - storageStats.freeBytes);
  } else if (storageStats && storageStats.totalBytes > 0) {
    totalCapacityBytes = storageStats.totalBytes;
  }

  const percent =
    totalCapacityBytes > 0
      ? Math.min(
          99,
          usedBytes > 0 ? Math.max(1, Math.round((usedBytes / totalCapacityBytes) * 100)) : 0
        )
      : totalUserBytes > 0
      ? 100
      : 0;

  const radius = 56;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference - (percent / 100) * circumference;

  return (
    <header className="relative bg-gradient-to-b from-[#25A7DF] to-[#1D96CE] text-white select-none">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 pt-safe">
        {/* Top App Bar */}
        <div className="flex items-center justify-between gap-4 h-14">
          {searchOpen ? (
            <div className="flex items-center gap-2 flex-1 bg-white/15 rounded-xl px-3 h-10">
              <Search className="w-4 h-4 text-white/80 shrink-0" />
              <input
                type="text"
                autoFocus
                value={searchQuery}
                onChange={(e) => onSearchChange(e.target.value)}
                placeholder="Rechercher un fichier, PDF, APK..."
                className="w-full bg-transparent text-sm text-white placeholder:text-white/75 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => {
                  onSearchChange('');
                  setSearchOpen(false);
                }}
                aria-label="Fermer la recherche"
                className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg hover:bg-white/15 transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          ) : (
            <>
              <h1 className="text-lg sm:text-xl font-semibold tracking-tight whitespace-nowrap truncate">
                Pivot
              </h1>

              <div className="flex items-center gap-1 shrink-0 relative">
                <button
                  type="button"
                  onClick={onSyncDevice}
                  disabled={isSyncingDevice}
                  aria-label="Synchroniser avec le mobile"
                  title="Synchroniser avec le mobile"
                  className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full hover:bg-white/15 active:bg-white/25 transition-colors disabled:opacity-60"
                >
                  <RefreshCw className={`w-5 h-5 ${isSyncingDevice ? 'animate-spin' : ''}`} />
                </button>
                <button
                  type="button"
                  onClick={onOpenAppUpdate}
                  aria-label="Mettre à jour l'application"
                  title="Mettre à jour l'application"
                  className="relative min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full hover:bg-white/15 active:bg-white/25 transition-colors"
                >
                  <DownloadCloud className="w-5 h-5" />
                  {hasUpdateAvailable && (
                    <span className="absolute top-2.5 right-2.5 w-2.5 h-2.5 rounded-full bg-emerald-400 ring-2 ring-[#219ED6]" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setSearchOpen(true)}
                  aria-label="Rechercher des fichiers"
                  className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full hover:bg-white/15 active:bg-white/25 transition-colors"
                >
                  <Search className="w-5 h-5" />
                </button>
                <button
                  type="button"
                  onClick={() => setMenuOpen((prev) => !prev)}
                  aria-label="Menu principal"
                  className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full hover:bg-white/15 active:bg-white/25 transition-colors"
                >
                  <MoreVertical className="w-5 h-5" />
                </button>

                {menuOpen && (
                  <>
                    <div
                      className="fixed inset-0 z-40"
                      onClick={() => setMenuOpen(false)}
                    />
                    <div className="absolute right-0 top-12 z-50 w-60 bg-white text-slate-800 rounded-2xl shadow-xl border border-slate-100 py-1.5 overflow-hidden">
                      <button
                        type="button"
                        onClick={() => {
                          setMenuOpen(false);
                          onImportFiles();
                        }}
                        className="w-full px-4 py-3 text-left text-sm font-medium flex items-center gap-3 hover:bg-slate-50 transition-colors"
                      >
                        <Upload className="w-4 h-4 text-sky-600" />
                        Importer PDF / fichiers
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setMenuOpen(false);
                          onCreateBlankPdf();
                        }}
                        className="w-full px-4 py-3 text-left text-sm font-medium flex items-center gap-3 hover:bg-slate-50 transition-colors"
                      >
                        <FilePlus2 className="w-4 h-4 text-rose-600" />
                        Nouveau document PDF
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setMenuOpen(false);
                          onCreateBlankDoc();
                        }}
                        className="w-full px-4 py-3 text-left text-sm font-medium flex items-center gap-3 hover:bg-slate-50 transition-colors"
                      >
                        <FilePlus2 className="w-4 h-4 text-blue-600" />
                        Nouveau document Word (.docx)
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setMenuOpen(false);
                          onCreateFolder();
                        }}
                        className="w-full px-4 py-3 text-left text-sm font-medium flex items-center gap-3 hover:bg-slate-50 transition-colors"
                      >
                        <FolderPlus className="w-4 h-4 text-amber-600" />
                        Nouveau dossier
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setMenuOpen(false);
                          onSyncDevice();
                        }}
                        className="w-full px-4 py-3 text-left text-sm font-medium flex items-center gap-3 hover:bg-slate-50 transition-colors"
                      >
                        <RefreshCw className={`w-4 h-4 text-sky-600 ${isSyncingDevice ? 'animate-spin' : ''}`} />
                        Synchroniser le mobile
                      </button>
                      <div className="my-1 border-t border-slate-100" />
                      <button
                        type="button"
                        onClick={() => {
                          setMenuOpen(false);
                          onOpenAppUpdate();
                        }}
                        className="w-full px-4 py-3 text-left text-sm font-medium flex items-center justify-between gap-3 hover:bg-slate-50 transition-colors"
                      >
                        <span className="flex items-center gap-3">
                          <DownloadCloud className="w-4 h-4 text-sky-600" />
                          Mettre à jour l’application
                        </span>
                        {hasUpdateAvailable && (
                          <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setMenuOpen(false);
                          onOpenApkInfo();
                        }}
                        className="w-full px-4 py-3 text-left text-sm font-medium flex items-center gap-3 hover:bg-slate-50 transition-colors"
                      >
                        <Sparkles className="w-4 h-4 text-emerald-600" />
                        Build APK &amp; GitHub Release
                      </button>
                    </div>
                  </>
                )}
              </div>
            </>
          )}
        </div>

        {/* Hero Dashboard Content */}
        <div className="pt-3 pb-8 sm:pb-10">
          {heroSlide === 0 ? (
            <div className="grid grid-cols-1 md:grid-cols-12 items-center gap-6 md:gap-8 max-w-3xl mx-auto">
              {/* Storage Gauge Ring */}
              <div className="md:col-span-6 flex items-center justify-center">
                <div className="relative w-36 h-36 sm:w-40 sm:h-40 flex items-center justify-center">
                  <svg className="w-full h-full -rotate-90" viewBox="0 0 132 132">
                    <circle
                      cx="66"
                      cy="66"
                      r={radius}
                      fill="none"
                      stroke="rgba(255,255,255,0.28)"
                      strokeWidth="5.5"
                    />
                    <circle
                      cx="66"
                      cy="66"
                      r={radius}
                      fill="none"
                      stroke="#FFFFFF"
                      strokeWidth="6"
                      strokeLinecap="round"
                      strokeDasharray={circumference}
                      strokeDashoffset={dashOffset}
                      className="transition-all duration-500"
                    />
                  </svg>
                  <div className="absolute inset-0 flex flex-col items-center justify-center text-center px-2">
                    <span className="text-2xl sm:text-3xl font-semibold tabular-nums tracking-tight">
                      {percent}%
                    </span>
                    <span className="text-xs font-medium text-white/95 mt-0.5">
                      Stockage principal
                    </span>
                    <span className="text-[11px] text-white/85 tabular-nums mt-0.5 truncate max-w-[116px]">
                      {totalCapacityBytes > 0
                        ? `${formatBytes(usedBytes)} / ${formatBytes(totalCapacityBytes)}`
                        : `${formatBytes(totalUserBytes)} (${activeFiles.length})`}
                    </span>
                  </div>
                </div>
              </div>

              {/* Right Breakdown + Nettoyer Button */}
              <div className="md:col-span-6 flex flex-col justify-center max-w-xs w-full mx-auto md:mx-0">
                <div className="space-y-2 text-sm">
                  <div className="flex items-center justify-between">
                    <span className="text-white/90">Images</span>
                    <span className="font-medium tabular-nums">{formatBytes(imagesSize)}</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-white/90">Documents PDF</span>
                    <span className="font-medium tabular-nums">{formatBytes(pdfSize)}</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-white/90">Audio</span>
                    <span className="font-medium tabular-nums">{formatBytes(audioSize)}</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-white/90">Vidéos</span>
                    <span className="font-medium tabular-nums">{formatBytes(videosSize)}</span>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={onOpenCleaner}
                  className="mt-4 w-full h-11 rounded-md border border-white/85 bg-white/5 hover:bg-white/15 active:scale-[0.99] text-sm font-medium tracking-wide uppercase transition-all"
                >
                  Nettoyer
                </button>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-12 items-center gap-6 md:gap-8 max-w-3xl mx-auto py-1">
              <div className="md:col-span-6 flex flex-col items-center md:items-start text-center md:text-left">
                <span className="text-xs font-medium text-white/80 uppercase tracking-wider">
                  Atelier PDF &amp; Signature
                </span>
                <p className="text-3xl font-bold tabular-nums mt-1">
                  {pdfCount} document{pdfCount > 1 ? 's' : ''} PDF
                </p>
                <p className="text-sm text-white/90 mt-1">
                  {signatures.length} signature{signatures.length > 1 ? 's' : ''} enregistrée{signatures.length > 1 ? 's' : ''} · Formulaires AcroForm &amp; annotations
                </p>
              </div>
              <div className="md:col-span-6 flex flex-col sm:flex-row gap-3 justify-center md:justify-end">
                <button
                  type="button"
                  onClick={onImportFiles}
                  className="h-11 px-5 rounded-md border border-white/85 bg-white/10 hover:bg-white/20 text-sm font-medium transition-colors whitespace-nowrap"
                >
                  Importer un PDF
                </button>
                <button
                  type="button"
                  onClick={onCreateBlankPdf}
                  className="h-11 px-5 rounded-md bg-white text-sky-700 hover:bg-sky-50 text-sm font-semibold transition-colors whitespace-nowrap shadow-sm"
                >
                  Créer un PDF
                </button>
              </div>
            </div>
          )}

          {/* Slide Dots */}
          <div className="flex items-center justify-center gap-2.5 mt-5">
            <button
              type="button"
              onClick={() => setHeroSlide(0)}
              aria-label="Vue stockage"
              className="min-w-[24px] min-h-[24px] flex items-center justify-center"
            >
              <span
                className={`w-2.5 h-2.5 rounded-full transition-colors ${
                  heroSlide === 0 ? 'bg-indigo-600 ring-2 ring-white/50' : 'bg-white/45'
                }`}
              />
            </button>
            <button
              type="button"
              onClick={() => setHeroSlide(1)}
              aria-label="Vue atelier PDF"
              className="min-w-[24px] min-h-[24px] flex items-center justify-center"
            >
              <span
                className={`w-2.5 h-2.5 rounded-full transition-colors ${
                  heroSlide === 1 ? 'bg-indigo-600 ring-2 ring-white/50' : 'bg-white/45'
                }`}
              />
            </button>
          </div>
        </div>
      </div>

      {/* Curved Wave Bottom Transition matching Cx File Explorer */}
      <div className="relative h-6 sm:h-8 w-full overflow-hidden">
        <svg
          viewBox="0 0 1440 60"
          preserveAspectRatio="none"
          className="absolute inset-0 w-full h-full"
        >
          <path
            d="M0,22 C360,54 780,4 1140,32 C1290,44 1380,26 1440,12 L1440,60 L0,60 Z"
            fill="rgba(255,255,255,0.45)"
          />
          <path
            d="M0,36 C400,12 860,58 1240,26 C1340,18 1400,20 1440,24 L1440,60 L0,60 Z"
            fill="#FFFFFF"
          />
        </svg>
      </div>
    </header>
  );
};
