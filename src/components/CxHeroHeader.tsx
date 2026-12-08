import React, { useMemo, useState } from 'react';
import {
  FilePlus2,
  FolderPlus,
  FolderUp,
  MoreVertical,
  Plus,
  Search,
  Sparkles,
  Upload,
  Wifi,
  X,
} from 'lucide-react';
import type {
  DesktopDriveInfo,
  DeviceStorageStats,
  ExplorerTab,
  FileEntry,
  SavedSignature,
} from '../types/files';
import { formatBytes } from '../services/fileStore';
import { WindowsDiskHealthPanel } from './WindowsDiskHealthPanel';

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
  onImportFolder?: () => void;
  onCreateFolder: () => void;
  onConnectNetwork?: () => void;
  isDesktopApp?: boolean;
  activeTab?: ExplorerTab;
  desktopDrives?: DesktopDriveInfo[];
  loadingDesktopDrives?: boolean;
  onRefreshDesktopDrives?: () => void;
  onOpenDesktopDrive?: (drive: DesktopDriveInfo) => void;
}

export const CxHeroHeader: React.FC<CxHeroHeaderProps> = React.memo(
  ({
    files,
    signatures,
    storageStats,
    searchQuery,
    onSearchChange,
    onOpenCleaner,
    onCreateBlankPdf,
    onCreateBlankDoc,
    onImportFiles,
    onImportFolder,
    onCreateFolder,
    onConnectNetwork,
    isDesktopApp = false,
    activeTab = 'local',
    desktopDrives = [],
    loadingDesktopDrives = false,
    onRefreshDesktopDrives,
    onOpenDesktopDrive,
  }) => {
    const [heroSlide, setHeroSlide] = useState<0 | 1>(0);
    const [menuOpen, setMenuOpen] = useState(false);
    const [addMenuOpen, setAddMenuOpen] = useState(false);
    const [searchOpen, setSearchOpen] = useState(false);

    const stats = useMemo(() => {
      let activeCount = 0;
      let imagesSize = 0;
      let audioSize = 0;
      let videosSize = 0;
      let pdfCount = 0;
      let pdfSize = 0;
      let totalUserBytes = 0;

      for (const f of files) {
        if (f.trashed || f.kind === 'folder') continue;
        activeCount += 1;
        totalUserBytes += f.size;
        if (f.kind === 'image') imagesSize += f.size;
        else if (f.kind === 'audio') audioSize += f.size;
        else if (f.kind === 'video') videosSize += f.size;
        else if (f.kind === 'pdf') {
          pdfCount += 1;
          pdfSize += f.size;
        }
      }

      let usedBytes = totalUserBytes;
      let totalCapacityBytes = 0;
      if (
        storageStats &&
        (storageStats.source === 'android' || storageStats.source === 'desktop') &&
        storageStats.totalBytes > 0
      ) {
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

      const denominator = Math.max(1, totalUserBytes);

      return {
        activeCount,
        imagesSize,
        audioSize,
        videosSize,
        pdfCount,
        pdfSize,
        totalUserBytes,
        usedBytes,
        totalCapacityBytes,
        percent,
        breakdown: [
          {
            label: 'Images',
            bytes: imagesSize,
            share: Math.min(100, Math.round((imagesSize / denominator) * 100)),
          },
          {
            label: 'Documents PDF',
            bytes: pdfSize,
            share: Math.min(100, Math.round((pdfSize / denominator) * 100)),
          },
          {
            label: 'Audio',
            bytes: audioSize,
            share: Math.min(100, Math.round((audioSize / denominator) * 100)),
          },
          {
            label: 'Vidéos',
            bytes: videosSize,
            share: Math.min(100, Math.round((videosSize / denominator) * 100)),
          },
        ],
      };
    }, [files, storageStats]);

    const radius = 56;
    const circumference = 2 * Math.PI * radius;
    const dashOffset = circumference - (stats.percent / 100) * circumference;

    return (
      <header
        className={`relative z-30 text-white select-none ${
          isDesktopApp
            ? 'bg-gradient-to-r from-[#0F172A] via-[#0C4A6E] to-[#0369A1] border-b border-slate-200/80'
            : 'bg-gradient-to-br from-[#0369A1] via-[#0EA5E9] to-[#2563EB]'
        }`}
      >
        {!isDesktopApp && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 overflow-hidden bg-[radial-gradient(ellipse_at_top_left,rgba(255,255,255,0.22),transparent_58%)]"
          />
        )}

        <div
          className={`relative mx-auto px-4 sm:px-6 pt-safe ${
            isDesktopApp ? 'max-w-7xl' : 'max-w-6xl'
          }`}
        >
          {/* Top App Bar */}
          <div className="flex items-center justify-between gap-4 h-14">
            {isDesktopApp ? (
              <>
                <div className="flex items-center gap-2.5 shrink-0">
                  <img
                    src="/pivot-icon.png"
                    alt="Pivot"
                    className="w-7 h-7 rounded-lg shadow-xs ring-1 ring-white/25 object-cover shrink-0"
                  />
                  <h1 className="font-display text-lg font-bold tracking-tight whitespace-nowrap shrink-0">
                    Pivot
                  </h1>
                </div>

                {/* Inline Desktop Search Bar */}
                <div className="flex-1 max-w-md mx-2">
                  <div className="flex items-center gap-2 bg-white/12 hover:bg-white/16 focus-within:bg-white/20 border border-white/20 rounded-lg px-3 h-9 transition-colors">
                    <Search className="w-4 h-4 text-white/75 shrink-0" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => onSearchChange(e.target.value)}
                      placeholder="Rechercher fichiers, PDF, Word, images..."
                      className="w-full bg-transparent text-xs sm:text-sm text-white placeholder:text-white/65 focus:outline-none"
                    />
                    {searchQuery && (
                      <button
                        type="button"
                        onClick={() => onSearchChange('')}
                        aria-label="Effacer la recherche"
                        className="w-6 h-6 flex items-center justify-center rounded hover:bg-white/15 transition-colors"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0 relative">
                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      setAddMenuOpen((prev) => !prev);
                    }}
                    aria-label="Ajouter"
                    className="h-9 px-3 rounded-lg bg-white text-sky-700 hover:bg-sky-50 text-xs font-semibold flex items-center gap-1.5 shadow-xs transition-colors whitespace-nowrap shrink-0"
                  >
                    <Plus className="w-4 h-4" />
                    <span>Ajouter</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAddMenuOpen(false);
                      setMenuOpen((prev) => !prev);
                    }}
                    aria-label="Menu actions rapides"
                    className="w-9 h-9 flex items-center justify-center rounded-lg bg-white/12 hover:bg-white/20 border border-white/15 transition-colors"
                  >
                    <MoreVertical className="w-4 h-4" />
                  </button>

                  {addMenuOpen && (
                    <>
                      <div
                        className="fixed inset-0 z-40"
                        onClick={() => setAddMenuOpen(false)}
                      />
                      <div className="absolute right-10 top-11 z-50 w-64 bg-white text-slate-800 rounded-xl shadow-xl border border-slate-200/90 py-1.5 overflow-hidden">
                        <button
                          type="button"
                          onClick={() => {
                            setAddMenuOpen(false);
                            onImportFiles();
                          }}
                          className="w-full px-3.5 py-2.5 text-left text-sm font-medium flex items-center gap-3 hover:bg-slate-50 transition-colors"
                        >
                          <Upload className="w-4 h-4 text-sky-600" />
                          Ajouter des fichiers / PDF
                        </button>
                        {onImportFolder && (
                          <button
                            type="button"
                            onClick={() => {
                              setAddMenuOpen(false);
                              onImportFolder();
                            }}
                            className="w-full px-3.5 py-2.5 text-left text-sm font-medium flex items-center gap-3 hover:bg-slate-50 transition-colors"
                          >
                            <FolderUp className="w-4 h-4 text-indigo-600" />
                            Ajouter un dossier
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setAddMenuOpen(false);
                            onCreateFolder();
                          }}
                          className="w-full px-3.5 py-2.5 text-left text-sm font-medium flex items-center gap-3 hover:bg-slate-50 transition-colors"
                        >
                          <FolderPlus className="w-4 h-4 text-amber-600" />
                          Nouveau dossier
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setAddMenuOpen(false);
                            onCreateBlankPdf();
                          }}
                          className="w-full px-3.5 py-2.5 text-left text-sm font-medium flex items-center gap-3 hover:bg-slate-50 transition-colors"
                        >
                          <FilePlus2 className="w-4 h-4 text-rose-600" />
                          Nouveau document PDF
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setAddMenuOpen(false);
                            onCreateBlankDoc();
                          }}
                          className="w-full px-3.5 py-2.5 text-left text-sm font-medium flex items-center gap-3 hover:bg-slate-50 transition-colors"
                        >
                          <FilePlus2 className="w-4 h-4 text-blue-600" />
                          Nouveau document Word (.docx)
                        </button>
                        {onConnectNetwork && (
                          <>
                            <div className="my-1 border-t border-slate-100" />
                            <button
                              type="button"
                              onClick={() => {
                                setAddMenuOpen(false);
                                onConnectNetwork();
                              }}
                              className="w-full px-3.5 py-2.5 text-left text-sm font-medium flex items-center gap-3 hover:bg-slate-50 transition-colors"
                            >
                              <Wifi className="w-4 h-4 text-emerald-600" />
                              Connecter un appareil / Wi-Fi
                            </button>
                          </>
                        )}
                      </div>
                    </>
                  )}

                  {menuOpen && (
                    <>
                      <div
                        className="fixed inset-0 z-40"
                        onClick={() => setMenuOpen(false)}
                      />
                      <div className="absolute right-0 top-11 z-50 w-64 bg-white text-slate-800 rounded-xl shadow-xl border border-slate-200/90 py-1.5 overflow-hidden">
                        <button
                          type="button"
                          onClick={() => {
                            setMenuOpen(false);
                            onImportFiles();
                          }}
                          className="w-full px-3.5 py-2.5 text-left text-sm font-medium flex items-center gap-3 hover:bg-slate-50 transition-colors"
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
                          className="w-full px-3.5 py-2.5 text-left text-sm font-medium flex items-center gap-3 hover:bg-slate-50 transition-colors"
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
                          className="w-full px-3.5 py-2.5 text-left text-sm font-medium flex items-center gap-3 hover:bg-slate-50 transition-colors"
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
                          className="w-full px-3.5 py-2.5 text-left text-sm font-medium flex items-center gap-3 hover:bg-slate-50 transition-colors"
                        >
                          <FolderPlus className="w-4 h-4 text-amber-600" />
                          Nouveau dossier
                        </button>
                      </div>
                    </>
                  )}
                </div>
              </>
            ) : searchOpen ? (
              <div className="flex items-center gap-2 flex-1 bg-white/15 backdrop-blur-md border border-white/20 rounded-xl px-3 h-10">
                <Search className="w-4 h-4 text-white/85 shrink-0" />
                <input
                  type="text"
                  autoFocus
                  value={searchQuery}
                  onChange={(e) => onSearchChange(e.target.value)}
                  placeholder="Rechercher un fichier, PDF, Word, photo..."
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
                <div className="flex items-center gap-2.5 min-w-0">
                  <img
                    src="/pivot-icon.png"
                    alt="Pivot"
                    className="w-8 h-8 rounded-xl shadow-sm ring-1 ring-white/30 object-cover shrink-0"
                  />
                  <h1 className="font-display text-lg sm:text-xl font-bold tracking-tight whitespace-nowrap truncate">
                    Pivot
                  </h1>
                </div>

                <div className="flex items-center gap-1 shrink-0 relative">
                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      setAddMenuOpen((prev) => !prev);
                    }}
                    aria-label="Ajouter"
                    className="h-9 px-3 rounded-xl bg-white text-sky-700 hover:bg-sky-50 active:scale-[0.98] text-xs font-semibold flex items-center gap-1.5 shadow-sm transition-all whitespace-nowrap shrink-0"
                  >
                    <Plus className="w-4 h-4" />
                    <span>Ajouter</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAddMenuOpen(false);
                      setSearchOpen(true);
                    }}
                    aria-label="Rechercher des fichiers"
                    className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full hover:bg-white/15 active:bg-white/25 transition-colors"
                  >
                    <Search className="w-5 h-5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAddMenuOpen(false);
                      setMenuOpen((prev) => !prev);
                    }}
                    aria-label="Menu principal"
                    className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full hover:bg-white/15 active:bg-white/25 transition-colors"
                  >
                    <MoreVertical className="w-5 h-5" />
                  </button>

                  {addMenuOpen && (
                    <>
                      <div
                        className="fixed inset-0 z-40"
                        onClick={() => setAddMenuOpen(false)}
                      />
                      <div className="absolute right-2 top-12 z-50 w-64 bg-white text-slate-800 rounded-2xl shadow-xl border border-slate-200/80 py-1.5 overflow-hidden">
                        <button
                          type="button"
                          onClick={() => {
                            setAddMenuOpen(false);
                            onImportFiles();
                          }}
                          className="w-full px-4 py-3 text-left text-sm font-medium flex items-center gap-3 hover:bg-slate-50 transition-colors"
                        >
                          <Upload className="w-4 h-4 text-sky-600" />
                          Ajouter des fichiers / PDF
                        </button>
                        {onImportFolder && (
                          <button
                            type="button"
                            onClick={() => {
                              setAddMenuOpen(false);
                              onImportFolder();
                            }}
                            className="w-full px-4 py-3 text-left text-sm font-medium flex items-center gap-3 hover:bg-slate-50 transition-colors"
                          >
                            <FolderUp className="w-4 h-4 text-indigo-600" />
                            Ajouter un dossier
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setAddMenuOpen(false);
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
                            setAddMenuOpen(false);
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
                            setAddMenuOpen(false);
                            onCreateBlankDoc();
                          }}
                          className="w-full px-4 py-3 text-left text-sm font-medium flex items-center gap-3 hover:bg-slate-50 transition-colors"
                        >
                          <FilePlus2 className="w-4 h-4 text-blue-600" />
                          Nouveau document Word (.docx)
                        </button>
                        {onConnectNetwork && (
                          <>
                            <div className="my-1 border-t border-slate-100" />
                            <button
                              type="button"
                              onClick={() => {
                                setAddMenuOpen(false);
                                onConnectNetwork();
                              }}
                              className="w-full px-4 py-3 text-left text-sm font-medium flex items-center gap-3 hover:bg-slate-50 transition-colors"
                            >
                              <Wifi className="w-4 h-4 text-emerald-600" />
                              Connecter un appareil / Wi-Fi
                            </button>
                          </>
                        )}
                      </div>
                    </>
                  )}

                  {menuOpen && (
                    <>
                      <div
                        className="fixed inset-0 z-40"
                        onClick={() => setMenuOpen(false)}
                      />
                      <div className="absolute right-0 top-12 z-50 w-64 bg-white text-slate-800 rounded-2xl shadow-xl border border-slate-200/80 py-1.5 overflow-hidden">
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
                      </div>
                    </>
                  )}
                </div>
              </>
            )}
          </div>

          {/* Hero Dashboard Content: Windows Desktop vs Mobile/Web */}
          {isDesktopApp ? (
            activeTab === 'local' ? (
              <div className="pt-2 pb-5">
                <WindowsDiskHealthPanel
                  drives={desktopDrives}
                  loading={loadingDesktopDrives}
                  onRefresh={onRefreshDesktopDrives}
                  onOpenDrive={onOpenDesktopDrive}
                />
              </div>
            ) : null
          ) : (
            <div className="pt-2 pb-6 sm:pb-8">
              {heroSlide === 0 ? (
                <div className="grid grid-cols-1 md:grid-cols-12 items-center gap-5 md:gap-8 max-w-3xl mx-auto">
                  {/* Storage Gauge Ring */}
                  <div className="md:col-span-5 flex items-center justify-center">
                    <div className="relative w-36 h-36 sm:w-40 sm:h-40 flex items-center justify-center">
                      <svg className="w-full h-full -rotate-90" viewBox="0 0 132 132">
                        <defs>
                          <linearGradient id="pivotRingGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                            <stop offset="0%" stopColor="#FFFFFF" />
                            <stop offset="100%" stopColor="#BAE6FD" />
                          </linearGradient>
                        </defs>
                        <circle
                          cx="66"
                          cy="66"
                          r={radius}
                          fill="none"
                          stroke="rgba(255,255,255,0.22)"
                          strokeWidth="6.5"
                        />
                        <circle
                          cx="66"
                          cy="66"
                          r={radius}
                          fill="none"
                          stroke="url(#pivotRingGrad)"
                          strokeWidth="7"
                          strokeLinecap="round"
                          strokeDasharray={circumference}
                          strokeDashoffset={dashOffset}
                          className="transition-all duration-500"
                        />
                      </svg>
                      <div className="absolute inset-0 flex flex-col items-center justify-center text-center px-2">
                        <span className="font-display text-2xl sm:text-3xl font-bold tabular-nums tracking-tight">
                          {stats.percent}%
                        </span>
                        <span className="text-[11px] font-medium text-sky-100 mt-0.5">
                          Stockage
                        </span>
                        <span className="text-[11px] text-white/85 tabular-nums mt-0.5 truncate max-w-[116px]">
                          {stats.totalCapacityBytes > 0
                            ? `${formatBytes(stats.usedBytes)} / ${formatBytes(stats.totalCapacityBytes)}`
                            : `${formatBytes(stats.totalUserBytes)} (${stats.activeCount})`}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Right Breakdown Card + Nettoyer CTA */}
                  <div className="md:col-span-7 flex flex-col justify-center max-w-sm w-full mx-auto md:mx-0">
                    <div className="rounded-2xl bg-white/12 backdrop-blur-md border border-white/18 p-3.5 sm:p-4 space-y-2.5">
                      {stats.breakdown.map((row) => (
                        <div key={row.label} className="space-y-1">
                          <div className="flex items-center justify-between text-xs sm:text-sm">
                            <span className="text-white/95 font-medium">{row.label}</span>
                            <span className="font-semibold tabular-nums text-white">
                              {formatBytes(row.bytes)}
                            </span>
                          </div>
                          <div className="h-1 w-full rounded-full bg-white/18 overflow-hidden">
                            <div
                              className="h-full rounded-full bg-white/90 transition-all duration-300"
                              style={{ width: `${row.bytes > 0 ? Math.max(4, row.share) : 0}%` }}
                            />
                          </div>
                        </div>
                      ))}
                    </div>

                    <button
                      type="button"
                      onClick={onOpenCleaner}
                      className="mt-3 w-full h-10 rounded-xl bg-white text-sky-700 hover:bg-sky-50 active:scale-[0.99] text-sm font-semibold shadow-sm flex items-center justify-center gap-2 transition-all whitespace-nowrap"
                    >
                      <Sparkles className="w-4 h-4" />
                      Nettoyer le stockage
                    </button>
                  </div>
                </div>
              ) : (
                <div className="rounded-2xl bg-white/12 backdrop-blur-md border border-white/18 p-5 grid grid-cols-1 md:grid-cols-12 items-center gap-5 max-w-3xl mx-auto">
                  <div className="md:col-span-6 flex flex-col items-center md:items-start text-center md:text-left">
                    <span className="text-xs font-semibold text-sky-100 uppercase tracking-wider">
                      Atelier PDF &amp; Signature
                    </span>
                    <p className="font-display text-2xl sm:text-3xl font-bold tabular-nums mt-1">
                      {stats.pdfCount} document{stats.pdfCount > 1 ? 's' : ''} PDF
                    </p>
                    <p className="text-xs sm:text-sm text-white/90 mt-1">
                      {signatures.length} signature{signatures.length > 1 ? 's' : ''} mémorisée{signatures.length > 1 ? 's' : ''} · Formulaires AcroForm &amp; annotations
                    </p>
                  </div>
                  <div className="md:col-span-6 flex flex-col sm:flex-row gap-2.5 justify-center md:justify-end">
                    <button
                      type="button"
                      onClick={onImportFiles}
                      className="h-10 px-4 rounded-xl border border-white/40 bg-white/10 hover:bg-white/20 text-sm font-medium transition-colors whitespace-nowrap"
                    >
                      Importer un PDF
                    </button>
                    <button
                      type="button"
                      onClick={onCreateBlankPdf}
                      className="h-10 px-4 rounded-xl bg-white text-sky-700 hover:bg-sky-50 text-sm font-semibold transition-colors whitespace-nowrap shadow-sm"
                    >
                      Créer un PDF
                    </button>
                  </div>
                </div>
              )}

              {/* Slide Switcher */}
              <div className="flex items-center justify-center gap-2 mt-4">
                <button
                  type="button"
                  onClick={() => setHeroSlide(0)}
                  aria-label="Vue stockage"
                  className="min-w-[32px] min-h-[28px] flex items-center justify-center"
                >
                  <span
                    className={`h-1.5 rounded-full transition-all ${
                      heroSlide === 0 ? 'w-6 bg-white' : 'w-2 bg-white/45 hover:bg-white/70'
                    }`}
                  />
                </button>
                <button
                  type="button"
                  onClick={() => setHeroSlide(1)}
                  aria-label="Vue atelier PDF"
                  className="min-w-[32px] min-h-[28px] flex items-center justify-center"
                >
                  <span
                    className={`h-1.5 rounded-full transition-all ${
                      heroSlide === 1 ? 'w-6 bg-white' : 'w-2 bg-white/45 hover:bg-white/70'
                    }`}
                  />
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Seamless Curved Wave Bottom Transition only on Mobile/Web */}
        {!isDesktopApp && (
          <div className="relative h-5 sm:h-7 w-full overflow-hidden">
            <svg
              viewBox="0 0 1440 60"
              preserveAspectRatio="none"
              className="absolute inset-0 w-full h-full"
            >
              <path
                d="M0,22 C360,54 780,4 1140,32 C1290,44 1380,26 1440,12 L1440,60 L0,60 Z"
                fill="rgba(248,250,252,0.35)"
              />
              <path
                d="M0,36 C400,12 860,58 1240,26 C1340,18 1400,20 1440,24 L1440,60 L0,60 Z"
                fill="#F8FAFC"
              />
            </svg>
          </div>
        )}
      </header>
    );
  }
);

CxHeroHeader.displayName = 'CxHeroHeader';
