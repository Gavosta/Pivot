import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  CheckSquare,
  Cloud,
  Copy,
  Download,
  FileArchive,
  FileSpreadsheet,
  FileText,
  Film,
  Folder,
  FolderInput,
  FolderPlus,
  Grid2x2,
  Image as ImageIcon,
  List,
  Music,
  Package,
  Play,
  RefreshCw,
  Square,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { Capacitor } from '@capacitor/core';
import type {
  CloudAccount,
  CloudRemoteItem,
  DesktopFsItem,
  FileEntry,
  FileKind,
  NetworkConnection,
} from '../types/files';
import {
  createCloudFolder,
  deleteCloudRemoteItem,
  downloadCloudFileBytes,
  getCloudProviderMeta,
  listCloudFolder,
  uploadCloudFile,
} from '../services/cloudStorageService';
import {
  isElectronDesktop,
  transferBetweenServers,
  transferDesktopItemsToCloud,
} from '../services/lanWifiService';
import {
  type MoveDestination,
  createFolder,
  detectKindFromFilename,
  formatBytes,
  getFileBlob,
  joinDesktopFsPath,
  permanentlyDeleteMultipleFiles,
  saveBytesToDestination,
} from '../services/fileStore';
import {
  createDesktopFolder,
  deleteMobilePath,
  listMobileDirectoryContents,
  readMobileFileBytes,
} from '../services/deviceSyncService';
import { PivotDeviceSync } from '../services/pivotDevicePlugin';
import { startBackgroundTransfer } from '../services/transferManager';
import {
  dropExternalToCloudFolder,
  extractExternalDropPayload,
  isExternalFileDrag,
} from '../services/externalDropService';
import {
  generateThumbnailFromBytes,
  generateVideoThumbnailFromUrl,
  getCachedRemoteThumbnailSync,
  isReadableTextFilename,
  setCachedRemoteThumbnail,
  type ThumbnailData,
} from '../services/thumbnailService';
import { DeviceSourcePickerModal } from './DeviceSourcePickerModal';
import { MoveFilesModal } from './MoveFilesModal';

export interface CloudPreviewPayload {
  account: CloudAccount;
  folderId: string;
  item: CloudRemoteItem;
  fileName: string;
  bytes: Uint8Array;
  mimeType: string;
}

interface CloudBrowserModalProps {
  account: CloudAccount;
  allConnections?: NetworkConnection[];
  allCloudAccounts?: CloudAccount[];
  allMobileFiles?: FileEntry[];
  onClose: () => void;
  onAccountUpdated?: (updated: CloudAccount) => void;
  onRequestReconnect?: (account: CloudAccount) => void;
  onImportRemoteFile: (
    name: string,
    bytes: Uint8Array,
    mimeType: string
  ) => Promise<void>;
  onMobileFilesChanged?: () => Promise<void>;
  onRequestAllFilesAccess?: () => Promise<void>;
  onPreviewCloudFile?: (payload: CloudPreviewPayload) => Promise<void>;
}

type CloudVisualCategory =
  | 'folder'
  | 'image'
  | 'pdf'
  | 'word'
  | 'sheet'
  | 'ppt'
  | 'video'
  | 'audio'
  | 'archive'
  | 'apk'
  | 'document';

function classifyCloudItem(item: CloudRemoteItem): {
  category: CloudVisualCategory;
  extLabel: string;
  baseKind: FileKind;
} {
  if (item.isDirectory) {
    return { category: 'folder', extLabel: 'DOSSIER', baseKind: 'folder' };
  }
  if (item.mimeType === 'application/vnd.google-apps.document') {
    return { category: 'word', extLabel: 'GDOC', baseKind: 'word' };
  }
  if (item.mimeType === 'application/vnd.google-apps.spreadsheet') {
    return { category: 'pdf', extLabel: 'GSHEET', baseKind: 'pdf' };
  }
  if (item.mimeType === 'application/vnd.google-apps.presentation') {
    return { category: 'pdf', extLabel: 'GSLIDE', baseKind: 'pdf' };
  }

  const lower = item.name.toLowerCase();
  const dot = lower.lastIndexOf('.');
  const rawExt =
    dot > 0 && dot < lower.length - 1
      ? lower.slice(dot + 1, dot + 6).toUpperCase()
      : 'FICHIER';
  const baseKind = detectKindFromFilename(item.name, item.mimeType);

  if (/\.(xlsx?|ods|csv)$/.test(lower)) {
    return { category: 'sheet', extLabel: rawExt, baseKind: 'document' };
  }
  if (/\.(pptx?|odp)$/.test(lower)) {
    return { category: 'ppt', extLabel: rawExt, baseKind: 'document' };
  }
  if (baseKind === 'image') return { category: 'image', extLabel: rawExt, baseKind };
  if (baseKind === 'pdf') return { category: 'pdf', extLabel: 'PDF', baseKind };
  if (baseKind === 'word') return { category: 'word', extLabel: rawExt, baseKind };
  if (baseKind === 'video') return { category: 'video', extLabel: rawExt, baseKind };
  if (baseKind === 'audio') return { category: 'audio', extLabel: rawExt, baseKind };
  if (baseKind === 'archive') return { category: 'archive', extLabel: rawExt, baseKind };
  if (baseKind === 'apk') return { category: 'apk', extLabel: 'APK', baseKind };
  return { category: 'document', extLabel: rawExt, baseKind };
}

const CLOUD_PREVIEWABLE_CATS = new Set<CloudVisualCategory>([
  'image',
  'video',
  'pdf',
  'word',
  'document',
  'sheet',
]);

const CloudItemIcon: React.FC<{
  item: CloudRemoteItem;
  variant: 'list' | 'grid';
  thumb?: ThumbnailData | null;
  onRequestPreview?: (item: CloudRemoteItem) => void;
}> = ({ item, variant, thumb, onRequestPreview }) => {
  const { category, extLabel } = classifyCloudItem(item);
  const isGrid = variant === 'grid';
  const containerRef = useRef<HTMLDivElement | null>(null);
  const requestedRef = useRef(false);

  const canPreview =
    !item.isDirectory &&
    CLOUD_PREVIEWABLE_CATS.has(category) &&
    (category !== 'sheet' || /\.csv$/i.test(item.name));

  useEffect(() => {
    requestedRef.current = false;
  }, [item.id, item.name, item.size, item.modifiedTime]);

  useEffect(() => {
    if (!canPreview || thumb || !onRequestPreview || requestedRef.current) return;
    const el = containerRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      requestedRef.current = true;
      onRequestPreview(item);
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            if (!requestedRef.current) {
              requestedRef.current = true;
              onRequestPreview(item);
            }
            observer.disconnect();
            break;
          }
        }
      },
      { rootMargin: '280px' }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [canPreview, item, onRequestPreview, thumb]);

  if (category === 'folder') {
    return (
      <div
        ref={containerRef}
        className={`relative rounded-xl bg-amber-50 border border-amber-200/80 flex items-center justify-center shrink-0 ${
          isGrid ? 'w-full aspect-square p-2' : 'w-10 h-10'
        }`}
      >
        <Folder className={`${isGrid ? 'w-9 h-9' : 'w-5 h-5'} text-amber-500`} />
      </div>
    );
  }

  if (thumb?.kind === 'image-url' && thumb.url) {
    if (category === 'video') {
      return (
        <div
          ref={containerRef}
          className={`relative rounded-xl overflow-hidden bg-slate-900 border border-slate-200/80 shrink-0 ${
            isGrid ? 'w-full aspect-square' : 'w-10 h-10'
          }`}
        >
          <img
            src={thumb.url}
            alt={item.name}
            loading="lazy"
            decoding="async"
            draggable={false}
            className="w-full h-full object-cover select-none pointer-events-none"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-slate-950/45 via-slate-950/10 to-transparent flex items-center justify-center">
            <div
              className={`rounded-full bg-white/95 text-slate-900 flex items-center justify-center shadow-sm ${
                isGrid ? 'w-8 h-8' : 'w-4 h-4'
              }`}
            >
              <Play
                className={`${
                  isGrid ? 'w-3.5 h-3.5 ml-0.5' : 'w-2 h-2 ml-0.5'
                } fill-slate-900`}
              />
            </div>
          </div>
          {isGrid && (
            <span className="absolute bottom-1 right-1 px-1 py-0.5 rounded bg-slate-950/80 text-white text-[8px] font-bold">
              {extLabel}
            </span>
          )}
        </div>
      );
    }

    return (
      <div
        ref={containerRef}
        className={`relative rounded-xl overflow-hidden bg-slate-100 border border-slate-200/80 shrink-0 ${
          isGrid ? 'w-full aspect-square' : 'w-10 h-10'
        }`}
      >
        <img
          src={thumb.url}
          alt={item.name}
          loading="lazy"
          decoding="async"
          draggable={false}
          className={`w-full h-full select-none pointer-events-none ${
            category === 'pdf' ? 'object-cover object-top bg-white' : 'object-cover'
          }`}
        />
        {category === 'pdf' ? (
          <span
            className={`absolute bottom-1 right-1 rounded font-bold uppercase tracking-wider bg-rose-600/95 text-white shadow-xs ${
              isGrid ? 'px-1 py-0.5 text-[8px]' : 'px-0.5 text-[6.5px]'
            }`}
          >
            PDF
          </span>
        ) : (
          isGrid && (
            <span className="absolute bottom-1 right-1 px-1 py-0.5 rounded bg-slate-900/70 text-white text-[8px] font-bold">
              {extLabel}
            </span>
          )
        )}
      </div>
    );
  }

  if (thumb?.kind === 'doc-snippet') {
    const isWord = category === 'word';
    const badgeLabel = thumb.formatBadge || (isWord ? 'DOC' : extLabel);
    if (isGrid) {
      return (
        <div
          ref={containerRef}
          className="relative w-full aspect-square rounded-xl bg-white border border-slate-200/90 overflow-hidden p-2 flex flex-col justify-between text-left"
        >
          <div
            className={`absolute top-0 left-0 right-0 h-1 ${
              isWord ? 'bg-blue-600' : 'bg-sky-500'
            }`}
          />
          <div className="pt-0.5 space-y-1 overflow-hidden">
            {thumb.title && (
              <p className="text-[10px] font-semibold text-slate-900 truncate">
                {thumb.title}
              </p>
            )}
            <div className="space-y-0.5">
              {(thumb.lines || []).slice(0, 3).map((line, idx) => (
                <p
                  key={idx}
                  className="text-[8.5px] leading-snug text-slate-600 line-clamp-1"
                >
                  {line}
                </p>
              ))}
            </div>
          </div>
          <div className="flex items-center justify-end pt-0.5">
            <span
              className={`px-1 py-0.5 text-[8px] font-bold uppercase rounded text-white ${
                isWord ? 'bg-blue-600' : 'bg-slate-600'
              }`}
            >
              {badgeLabel}
            </span>
          </div>
        </div>
      );
    }

    return (
      <div
        ref={containerRef}
        className="relative w-10 h-10 rounded-xl bg-white border border-slate-200/90 overflow-hidden p-1 flex flex-col justify-between shrink-0"
      >
        <div
          className={`absolute top-0 left-0 right-0 h-0.5 ${
            isWord ? 'bg-blue-600' : 'bg-sky-500'
          }`}
        />
        <div className="pt-0.5 space-y-0.5 overflow-hidden">
          <p className="text-[5.5px] font-bold text-slate-800 truncate leading-tight">
            {thumb.title}
          </p>
          <p className="text-[5px] text-slate-500 line-clamp-1 leading-tight">
            {(thumb.lines || []).join(' ')}
          </p>
        </div>
        <span
          className={`self-end text-[6px] font-bold uppercase px-1 rounded text-white ${
            isWord ? 'bg-blue-600' : 'bg-slate-500'
          }`}
        >
          {badgeLabel.slice(0, 3)}
        </span>
      </div>
    );
  }

  const palette: Record<
    Exclude<CloudVisualCategory, 'folder'>,
    { bg: string; badge: string; iconColor: string }
  > = {
    image: { bg: 'bg-purple-50 border-purple-200/80', badge: 'bg-purple-600', iconColor: 'text-purple-600' },
    pdf: { bg: 'bg-rose-50 border-rose-200/80', badge: 'bg-rose-600', iconColor: 'text-rose-600' },
    word: { bg: 'bg-blue-50 border-blue-200/80', badge: 'bg-blue-600', iconColor: 'text-blue-600' },
    sheet: { bg: 'bg-emerald-50 border-emerald-200/80', badge: 'bg-emerald-600', iconColor: 'text-emerald-600' },
    ppt: { bg: 'bg-orange-50 border-orange-200/80', badge: 'bg-orange-600', iconColor: 'text-orange-600' },
    video: { bg: 'bg-rose-50 border-rose-200/80', badge: 'bg-rose-700', iconColor: 'text-rose-600' },
    audio: { bg: 'bg-teal-50 border-teal-200/80', badge: 'bg-teal-600', iconColor: 'text-teal-600' },
    archive: { bg: 'bg-amber-50 border-amber-200/80', badge: 'bg-amber-600', iconColor: 'text-amber-600' },
    apk: { bg: 'bg-lime-50 border-lime-200/80', badge: 'bg-lime-600', iconColor: 'text-lime-700' },
    document: { bg: 'bg-slate-50 border-slate-200/80', badge: 'bg-slate-600', iconColor: 'text-slate-600' },
  };

  const style = palette[category];
  const iconSize = isGrid ? 'w-7 h-7' : 'w-4 h-4';

  const renderGlyph = () => {
    switch (category) {
      case 'image':
        return <ImageIcon className={`${iconSize} ${style.iconColor}`} />;
      case 'sheet':
        return <FileSpreadsheet className={`${iconSize} ${style.iconColor}`} />;
      case 'video':
        return (
          <div className="relative flex items-center justify-center">
            <Film className={`${iconSize} ${style.iconColor}`} />
            {isGrid && (
              <span className="absolute -bottom-1 -right-1 w-4 h-4 rounded-full bg-rose-600 text-white flex items-center justify-center shadow-xs">
                <Play className="w-2.5 h-2.5 fill-current" />
              </span>
            )}
          </div>
        );
      case 'audio':
        return <Music className={`${iconSize} ${style.iconColor}`} />;
      case 'archive':
        return <FileArchive className={`${iconSize} ${style.iconColor}`} />;
      case 'apk':
        return <Package className={`${iconSize} ${style.iconColor}`} />;
      default:
        return <FileText className={`${iconSize} ${style.iconColor}`} />;
    }
  };

  return (
    <div
      ref={containerRef}
      className={`relative rounded-xl border flex flex-col items-center justify-center shrink-0 ${
        style.bg
      } ${isGrid ? 'w-full aspect-square gap-1.5 p-2' : 'w-10 h-10'}`}
    >
      {renderGlyph()}
      {isGrid ? (
        <span
          className={`px-1.5 py-0.5 rounded text-[9px] font-bold text-white uppercase tracking-wide ${style.badge}`}
        >
          {extLabel}
        </span>
      ) : (
        <span
          className={`absolute -bottom-0.5 -right-0.5 px-1 rounded text-[7px] font-bold text-white uppercase ${style.badge}`}
        >
          {extLabel.slice(0, 3)}
        </span>
      )}
    </div>
  );
};

export const CloudBrowserModal: React.FC<CloudBrowserModalProps> = ({
  account,
  allConnections = [],
  allCloudAccounts = [],
  allMobileFiles = [],
  onClose,
  onAccountUpdated,
  onRequestReconnect,
  onImportRemoteFile,
  onMobileFilesChanged,
  onRequestAllFilesAccess,
  onPreviewCloudFile,
}) => {
  const [liveAccount, setLiveAccount] = useState<CloudAccount>(account);
  const meta = getCloudProviderMeta(liveAccount.provider);
  const [breadcrumbs, setBreadcrumbs] = useState<Array<{ id: string; name: string }>>([]);
  const [items, setItems] = useState<CloudRemoteItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [busyMessage, setBusyMessage] = useState<string | null>(null);
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmDeleteItems, setConfirmDeleteItems] = useState<CloudRemoteItem[] | null>(null);
  const [newFolderOpen, setNewFolderOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [viewMode, setViewMode] = useState<'list' | 'grid'>('list');
  const [thumbs, setThumbs] = useState<Record<string, ThumbnailData>>({});
  const thumbsRef = useRef<Record<string, ThumbnailData>>({});
  const previewQueueRef = useRef<CloudRemoteItem[]>([]);
  const previewSeenKeysRef = useRef<Set<string>>(new Set());
  const previewWorkersActiveRef = useRef(0);
  const browseGenRef = useRef(0);
  const [externalDropTarget, setExternalDropTarget] = useState<string | null>(null);

  // Unified Cloud -> Mobile / Pivot / Server / Cloud transfer modal state
  const [transferRequest, setTransferRequest] = useState<{
    items: CloudRemoteItem[];
    mode: 'copy' | 'move';
  } | null>(null);
  const [sourcePickerOpen, setSourcePickerOpen] = useState(false);

  const uploadInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    thumbsRef.current = thumbs;
  }, [thumbs]);

  useEffect(() => {
    const clearDrop = () => {
      setTimeout(() => setExternalDropTarget(null), 0);
    };
    window.addEventListener('dragend', clearDrop);
    window.addEventListener('drop', clearDrop);
    return () => {
      window.removeEventListener('dragend', clearDrop);
      window.removeEventListener('drop', clearDrop);
    };
  }, []);

  useEffect(() => {
    setLiveAccount(account);
  }, [account]);

  const handleAccountRefreshed = useCallback(
    (updated: CloudAccount) => {
      setLiveAccount(updated);
      onAccountUpdated?.(updated);
    },
    [onAccountUpdated]
  );

  const currentFolderId =
    breadcrumbs.length > 0 ? breadcrumbs[breadcrumbs.length - 1].id : '';

  const loadFolder = useCallback(
    async (folderId: string) => {
      browseGenRef.current += 1;
      setLoading(true);
      setError(null);
      try {
        const res = await listCloudFolder(liveAccount, folderId, handleAccountRefreshed);
        setItems(res);
      } catch (err) {
        setError(
          err instanceof Error ? err.message : 'Impossible de lire ce service Cloud.'
        );
      } finally {
        setLoading(false);
      }
    },
    [liveAccount, handleAccountRefreshed]
  );

  useEffect(() => {
    setSelectionMode(false);
    setSelectedIds(new Set());
    loadFolder(currentFolderId);
  }, [currentFolderId, loadFolder]);

  const getCloudPreviewCacheKey = useCallback(
    (acc: CloudAccount, item: CloudRemoteItem) =>
      `cloud::${acc.id}::${item.id || item.path || item.name}::${item.size || 0}::${item.modifiedTime || ''}`,
    []
  );

  const pumpPreviewQueue = useCallback(() => {
    const MAX_WORKERS = 3;
    while (
      previewWorkersActiveRef.current < MAX_WORKERS &&
      previewQueueRef.current.length > 0
    ) {
      const nextItem = previewQueueRef.current.shift();
      if (!nextItem) break;
      const genSnapshot = browseGenRef.current;
      const accountSnapshot = liveAccount;
      const cacheKey = getCloudPreviewCacheKey(accountSnapshot, nextItem);

      previewWorkersActiveRef.current += 1;
      void (async () => {
        try {
          if (browseGenRef.current !== genSnapshot) return;
          const cached = getCachedRemoteThumbnailSync(cacheKey);
          if (cached) {
            setThumbs((prev) => ({ ...prev, [cacheKey]: cached }));
            return;
          }

          const { category, baseKind } = classifyCloudItem(nextItem);
          const effectiveKind: FileKind =
            category === 'sheet' && /\.csv$/i.test(nextItem.name)
              ? 'document'
              : baseKind;

          if (effectiveKind === 'video' && nextItem.downloadUrl) {
            const vidThumb = await generateVideoThumbnailFromUrl(nextItem.downloadUrl, false);
            if (vidThumb) {
              setCachedRemoteThumbnail(cacheKey, vidThumb);
              if (browseGenRef.current === genSnapshot) {
                setThumbs((prev) => ({ ...prev, [cacheKey]: vidThumb }));
              }
              return;
            }
          }

          const maxBytes =
            effectiveKind === 'video'
              ? 30 * 1024 * 1024
              : effectiveKind === 'image'
              ? 20 * 1024 * 1024
              : effectiveKind === 'pdf'
              ? 20 * 1024 * 1024
              : effectiveKind === 'word'
              ? 10 * 1024 * 1024
              : 2 * 1024 * 1024;

          if (nextItem.size !== undefined && nextItem.size > maxBytes) {
            return;
          }
          if (
            effectiveKind === 'document' &&
            !isReadableTextFilename(nextItem.name) &&
            (nextItem.size === undefined || nextItem.size > 512 * 1024)
          ) {
            return;
          }

          const { bytes, mimeType, fileName } = await downloadCloudFileBytes(
            accountSnapshot,
            nextItem,
            handleAccountRefreshed
          );
          if (browseGenRef.current !== genSnapshot || bytes.byteLength === 0) return;

          const resolvedKind = detectKindFromFilename(fileName, mimeType);
          const generated = await generateThumbnailFromBytes({
            name: fileName,
            kind: resolvedKind === 'folder' ? effectiveKind : resolvedKind,
            mimeType: mimeType || 'application/octet-stream',
            bytes,
          });
          if (generated) {
            setCachedRemoteThumbnail(cacheKey, generated);
            if (browseGenRef.current === genSnapshot) {
              setThumbs((prev) => ({ ...prev, [cacheKey]: generated }));
            }
          }
        } catch {
          // Keep styled badge fallback
        } finally {
          previewWorkersActiveRef.current = Math.max(
            0,
            previewWorkersActiveRef.current - 1
          );
          if (browseGenRef.current === genSnapshot && previewQueueRef.current.length > 0) {
            pumpPreviewQueue();
          }
        }
      })();
    }
  }, [getCloudPreviewCacheKey, handleAccountRefreshed, liveAccount]);

  const requestItemPreview = useCallback(
    (item: CloudRemoteItem) => {
      if (item.isDirectory) return;
      const cacheKey = getCloudPreviewCacheKey(liveAccount, item);
      if (thumbsRef.current[cacheKey]) return;

      const cached = getCachedRemoteThumbnailSync(cacheKey);
      if (cached) {
        setThumbs((prev) => (prev[cacheKey] ? prev : { ...prev, [cacheKey]: cached }));
        return;
      }

      if (previewSeenKeysRef.current.has(cacheKey)) return;
      previewSeenKeysRef.current.add(cacheKey);
      previewQueueRef.current.push(item);
      pumpPreviewQueue();
    },
    [getCloudPreviewCacheKey, liveAccount, pumpPreviewQueue]
  );

  useEffect(() => {
    previewQueueRef.current = [];
    previewSeenKeysRef.current = new Set();

    if (loading || error || items.length === 0) return;
    const hydrated: Record<string, ThumbnailData> = {};
    let hasHydrated = false;
    for (const item of items) {
      if (item.isDirectory) continue;
      const cacheKey = getCloudPreviewCacheKey(liveAccount, item);
      const cached = getCachedRemoteThumbnailSync(cacheKey);
      if (cached) {
        hydrated[cacheKey] = cached;
        hasHydrated = true;
      }
    }
    if (hasHydrated) {
      setThumbs((prev) => ({ ...prev, ...hydrated }));
    }
  }, [error, getCloudPreviewCacheKey, items, liveAccount, loading]);

  const selectedCloudItems = useMemo(
    () => items.filter((it) => selectedIds.has(it.id)),
    [items, selectedIds]
  );

  const toggleSelectCloudItem = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleOpenItem = async (item: CloudRemoteItem) => {
    if (selectionMode) {
      toggleSelectCloudItem(item.id);
      return;
    }
    if (item.isDirectory) {
      setBreadcrumbs((prev) => [...prev, { id: item.path, name: item.name }]);
      return;
    }

    setBusyId(item.id);
    setError(null);
    try {
      const { bytes, mimeType, fileName } = await downloadCloudFileBytes(
        liveAccount,
        item,
        handleAccountRefreshed
      );
      if (onPreviewCloudFile) {
        await onPreviewCloudFile({
          account: liveAccount,
          folderId: currentFolderId,
          item,
          fileName,
          bytes,
          mimeType,
        });
        return;
      }
      await onImportRemoteFile(fileName, bytes, mimeType);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ouverture Cloud échouée.');
    } finally {
      setBusyId(null);
    }
  };

  const handleDownloadToDevice = async (item: CloudRemoteItem) => {
    if (item.isDirectory) return;
    setBusyId(item.id);
    setError(null);
    try {
      const { bytes, mimeType, fileName } = await downloadCloudFileBytes(
        liveAccount,
        item,
        handleAccountRefreshed
      );
      await onImportRemoteFile(fileName, bytes, mimeType);
      setStatusNote(`« ${fileName} » enregistré dans Téléchargements.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Téléchargement Cloud échoué.');
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmUnifiedTransfer = async (
    destination: MoveDestination
  ): Promise<string | void> => {
    if (!transferRequest || transferRequest.items.length === 0) return;
    const targetItems = [...transferRequest.items];
    const requestedMode = transferRequest.mode;
    const accountSnapshot = liveAccount;
    const folderSnapshot = currentFolderId;
    setError(null);
    setStatusNote(null);

    const shouldDeleteSource =
      (destination.mode ?? requestedMode) === 'move' ||
      Boolean(
        !destination.mode &&
          (destination.kind === 'lan-server' || destination.kind === 'cloud-account') &&
          destination.deleteSource
      );

    const destLabel =
      destination.kind === 'lan-server'
        ? destination.connection.name
        : destination.kind === 'cloud-account'
        ? destination.account.name
        : destination.kind === 'android-path'
        ? destination.folderName
        : destination.kind === 'desktop-path'
        ? destination.driveLabel
        : 'dossier Pivot';

    const titleText =
      targetItems.length === 1
        ? `${shouldDeleteSource ? 'Déplacement' : 'Copie'} de « ${targetItems[0].name} »`
        : `${shouldDeleteSource ? 'Déplacement' : 'Copie'} de ${targetItems.length} éléments`;

    if (destination.kind === 'lan-server' || destination.kind === 'cloud-account') {
      const { taskId } = startBackgroundTransfer({
        title: titleText,
        destinationLabel: destLabel,
        totalItems: Math.max(1, targetItems.length),
        run: async (reporter) => {
          const result = await transferBetweenServers({
            source: {
              kind: 'cloud',
              account: accountSnapshot,
              items: targetItems,
              onAccountRefreshed: handleAccountRefreshed,
            },
            destination:
              destination.kind === 'lan-server'
                ? {
                    kind: 'lan',
                    connection: destination.connection,
                    subPath: destination.subPath,
                  }
                : {
                    kind: 'cloud',
                    account: destination.account,
                    folderPathOrId: destination.folderPathOrId,
                    onAccountRefreshed: handleAccountRefreshed,
                  },
            deleteSource: shouldDeleteSource,
            onProgress: ({
              transferredFiles,
              totalFiles,
              transferredBytes,
              totalBytes,
              currentName,
            }) => {
              reporter.setProgress({
                completedItems: transferredFiles,
                totalItems: totalFiles,
                transferredBytes,
                totalBytes,
                currentItemName: currentName,
              });
            },
          });
          setSelectionMode(false);
          setSelectedIds(new Set());
          if (shouldDeleteSource) {
            void loadFolder(folderSnapshot);
          }
          const summary = `${result.transferredFiles} élément${
            result.transferredFiles > 1 ? 's' : ''
          } ${shouldDeleteSource ? 'déplacé' : 'transféré'}${
            result.transferredFiles > 1 ? 's' : ''
          } vers « ${destLabel} ».`;
          setStatusNote(summary);
          return summary;
        },
      });
      return taskId;
    }

    const { taskId } = startBackgroundTransfer({
      title: titleText,
      destinationLabel: destLabel,
      totalItems: Math.max(1, targetItems.length),
      run: async (reporter) => {
        const countCloudTree = async (
          item: CloudRemoteItem
        ): Promise<{ items: number; bytes: number }> => {
          if (!item.isDirectory) {
            return { items: 1, bytes: item.size || 0 };
          }
          const children = await listCloudFolder(
            accountSnapshot,
            item.path,
            handleAccountRefreshed
          ).catch(() => [] as CloudRemoteItem[]);
          let itemsSum = 1;
          let bytesSum = 0;
          for (const child of children) {
            const sub = await countCloudTree(child);
            itemsSum += sub.items;
            bytesSum += sub.bytes;
          }
          return { items: itemsSum, bytes: bytesSum };
        };

        try {
          let totalCount = 0;
          let totalByteSize = 0;
          for (const item of targetItems) {
            const sub = await countCloudTree(item);
            totalCount += sub.items;
            totalByteSize += sub.bytes;
          }
          reporter.setTotals(Math.max(1, totalCount), totalByteSize);
        } catch {
          // Keep baseline
        }

        let savedCount = 0;

        const saveCloudFileToDest = async (
          remoteFile: CloudRemoteItem,
          dest: MoveDestination
        ) => {
          reporter.setCurrentItem(remoteFile.name);
          const { bytes, mimeType, fileName } = await downloadCloudFileBytes(
            accountSnapshot,
            remoteFile,
            handleAccountRefreshed
          );
          await saveBytesToDestination({
            name: fileName,
            bytes,
            mimeType,
            destination: dest,
          });
          savedCount += 1;
          reporter.advance({
            items: 1,
            bytes: bytes.byteLength,
            currentItemName: fileName,
          });
        };

        const saveCloudFolderRecursive = async (
          folderItem: CloudRemoteItem,
          dest: MoveDestination
        ) => {
          reporter.setCurrentItem(folderItem.name);
          let nextDest: MoveDestination = dest;
          if (dest.kind === 'pivot-folder') {
            const createdFolder = await createFolder(folderItem.name, dest.folderId);
            nextDest = {
              kind: 'pivot-folder',
              folderId: createdFolder.id,
              mode: dest.mode,
            };
          } else if (dest.kind === 'desktop-path') {
            const nextDir = joinDesktopFsPath(dest.dirPath, folderItem.name);
            await createDesktopFolder(nextDir).catch(() => {});
            nextDest = {
              ...dest,
              dirPath: nextDir,
              driveLabel: folderItem.name,
            };
          } else if (dest.kind === 'android-path') {
            const cleanBase = dest.dirPath.replace(/\/+$/, '');
            let resolvedDir = `${cleanBase}/${folderItem.name}`;
            if (Capacitor.isNativePlatform()) {
              const created = await PivotDeviceSync.createDeviceDirectory({
                parentPath: cleanBase,
                name: folderItem.name,
              }).catch(() => ({ path: resolvedDir }));
              if (created.path) resolvedDir = created.path;
            }
            nextDest = {
              ...dest,
              dirPath: resolvedDir,
              folderName: folderItem.name,
            };
          }

          const children = await listCloudFolder(
            accountSnapshot,
            folderItem.path,
            handleAccountRefreshed
          );
          for (const child of children) {
            if (child.isDirectory) {
              await saveCloudFolderRecursive(child, nextDest);
            } else {
              await saveCloudFileToDest(child, nextDest);
            }
          }
          reporter.advance({
            items: 1,
            bytes: 0,
            currentItemName: folderItem.name,
          });
        };

        for (const item of targetItems) {
          if (item.isDirectory) {
            await saveCloudFolderRecursive(item, destination);
          } else {
            await saveCloudFileToDest(item, destination);
          }
          if (shouldDeleteSource) {
            await deleteCloudRemoteItem(
              accountSnapshot,
              item,
              handleAccountRefreshed
            );
          }
        }

        setSelectionMode(false);
        setSelectedIds(new Set());
        if (shouldDeleteSource) {
          void loadFolder(folderSnapshot);
        }
        if (onMobileFilesChanged) {
          await onMobileFilesChanged();
        }
        const summary = `${savedCount} fichier${savedCount > 1 ? 's' : ''} ${
          shouldDeleteSource ? 'déplacé' : 'enregistré'
        }${savedCount > 1 ? 's' : ''} vers « ${destLabel} ».`;
        setStatusNote(summary);
        return summary;
      },
    });
    return taskId;
  };

  const handleUploadFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const selected = e.target.files;
    if (!selected || selected.length === 0) return;
    setUploading(true);
    setError(null);
    try {
      for (const file of Array.from(selected)) {
        const buf = new Uint8Array(await file.arrayBuffer());
        await uploadCloudFile(
          liveAccount,
          currentFolderId,
          file.name,
          buf,
          file.type || 'application/octet-stream',
          handleAccountRefreshed
        );
      }
      await loadFolder(currentFolderId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Envoi vers le Cloud échoué.');
    } finally {
      e.target.value = '';
      setUploading(false);
    }
  };

  const handleUploadDesktopItemsToCloud = async (
    chosen: DesktopFsItem[],
    moveMode: boolean
  ) => {
    if (chosen.length === 0) return;
    const accountSnapshot = liveAccount;
    const folderSnapshot = currentFolderId;
    setSourcePickerOpen(false);
    setError(null);
    setStatusNote(null);

    startBackgroundTransfer({
      title:
        chosen.length === 1
          ? `${moveMode ? 'Déplacement' : 'Envoi'} de « ${chosen[0].name} »`
          : `${moveMode ? 'Déplacement' : 'Envoi'} de ${chosen.length} éléments PC`,
      destinationLabel: meta.shortLabel,
      totalItems: Math.max(1, chosen.length),
      run: async (reporter) => {
        const res = await transferDesktopItemsToCloud({
          items: chosen,
          account: accountSnapshot,
          folderPathOrId: folderSnapshot,
          moveMode,
          onAccountRefreshed: handleAccountRefreshed,
          onProgress: ({
            transferredFiles,
            totalFiles,
            transferredBytes,
            totalBytes,
            currentName,
          }) => {
            reporter.setProgress({
              completedItems: transferredFiles,
              totalItems: totalFiles,
              transferredBytes,
              totalBytes,
              currentItemName: currentName,
            });
          },
        });
        if (moveMode && onMobileFilesChanged) {
          await onMobileFilesChanged();
        }
        const summary = `${res.transferredFiles} élément${
          res.transferredFiles > 1 ? 's' : ''
        } ${moveMode ? 'déplacé' : 'envoyé'}${
          res.transferredFiles > 1 ? 's' : ''
        } vers ${meta.shortLabel}.`;
        setStatusNote(summary);
        void loadFolder(folderSnapshot);
        return summary;
      },
    });
  };

  const handleUploadPivotEntriesToCloud = async (
    chosen: FileEntry[],
    moveMode: boolean
  ) => {
    if (chosen.length === 0) return;
    const accountSnapshot = liveAccount;
    const folderSnapshot = currentFolderId;
    const filesSnapshot = [...allMobileFiles];
    setSourcePickerOpen(false);
    setError(null);
    setStatusNote(null);

    startBackgroundTransfer({
      title:
        chosen.length === 1
          ? `${moveMode ? 'Déplacement' : 'Envoi'} de « ${chosen[0].name} »`
          : `${moveMode ? 'Déplacement' : 'Envoi'} de ${chosen.length} éléments`,
      destinationLabel: meta.shortLabel,
      totalItems: Math.max(1, chosen.length),
      run: async (reporter) => {
        const countEntryTree = async (
          entry: FileEntry
        ): Promise<{ items: number; bytes: number }> => {
          if (entry.kind !== 'folder') {
            return { items: 1, bytes: entry.size || 0 };
          }
          let itemsSum = 1;
          let bytesSum = 0;
          if (entry.id.startsWith('mobile-dir::')) {
            const rawKey = entry.id.slice('mobile-dir::'.length);
            const isSaf = Boolean(
              (entry.deviceUri && entry.deviceUri.startsWith('content://')) ||
                entry.safTreeUri
            );
            const listing = await listMobileDirectoryContents({
              dirPath: isSaf ? undefined : entry.devicePath || rawKey,
              safTreeUri: entry.safTreeUri,
              documentId: entry.documentId || (isSaf ? rawKey : undefined),
            }).catch(() => ({ directories: [], files: [] }));
            for (const subDir of listing.directories || []) {
              const sub = await countEntryTree({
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
                safTreeUri: subDir.safTreeUri || entry.safTreeUri,
                documentId: subDir.documentId,
              });
              itemsSum += sub.items;
              bytesSum += sub.bytes;
            }
            for (const f of listing.files || []) {
              itemsSum += 1;
              bytesSum += f.size || 0;
            }
          } else {
            const children = filesSnapshot.filter(
              (f) => !f.trashed && f.parentId === entry.id
            );
            for (const child of children) {
              const sub = await countEntryTree(child);
              itemsSum += sub.items;
              bytesSum += sub.bytes;
            }
          }
          return { items: itemsSum, bytes: bytesSum };
        };

        try {
          let totalCount = 0;
          let totalBytes = 0;
          for (const c of chosen) {
            const sub = await countEntryTree(c);
            totalCount += sub.items;
            totalBytes += sub.bytes;
          }
          reporter.setTotals(Math.max(1, totalCount), totalBytes);
        } catch {
          // Keep baseline
        }

        let sent = 0;
        const pivotSentIds: string[] = [];

        const ensureCloudSub = async (parentIdOrPath: string, name: string) => {
          await createCloudFolder(
            accountSnapshot,
            parentIdOrPath,
            name,
            handleAccountRefreshed
          ).catch(() => {});
          if (
            accountSnapshot.provider === 'google-drive' ||
            accountSnapshot.provider === 'onedrive'
          ) {
            const list = await listCloudFolder(
              accountSnapshot,
              parentIdOrPath,
              handleAccountRefreshed
            ).catch(() => []);
            const found = list.find(
              (c) => c.isDirectory && c.name.toLowerCase() === name.toLowerCase()
            );
            if (found) return found.path;
          }
          const cleanParent = parentIdOrPath.replace(/^\/+|\/+$/g, '');
          return cleanParent ? `${cleanParent}/${name}` : name;
        };

        const sendEntryRecursive = async (
          entry: FileEntry,
          targetIdOrPath: string
        ) => {
          if (entry.kind === 'folder') {
            reporter.setCurrentItem(entry.name);
            const nextTarget = await ensureCloudSub(targetIdOrPath, entry.name);
            if (entry.id.startsWith('mobile-dir::')) {
              const rawKey = entry.id.slice('mobile-dir::'.length);
              const isSaf = Boolean(
                (entry.deviceUri && entry.deviceUri.startsWith('content://')) ||
                  entry.safTreeUri
              );
              const listing = await listMobileDirectoryContents({
                dirPath: isSaf ? undefined : entry.devicePath || rawKey,
                safTreeUri: entry.safTreeUri,
                documentId: entry.documentId || (isSaf ? rawKey : undefined),
              });
              for (const subDir of listing.directories || []) {
                await sendEntryRecursive(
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
                    safTreeUri: subDir.safTreeUri || entry.safTreeUri,
                    documentId: subDir.documentId,
                  },
                  nextTarget
                );
              }
              for (const f of listing.files || []) {
                await sendEntryRecursive(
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
                  nextTarget
                );
              }
              if (moveMode && (entry.devicePath || entry.deviceUri)) {
                await deleteMobilePath({
                  path: entry.devicePath,
                  uri: entry.deviceUri,
                }).catch(() => {});
              }
            } else {
              const children = filesSnapshot.filter(
                (f) => !f.trashed && f.parentId === entry.id
              );
              for (const child of children) {
                await sendEntryRecursive(child, nextTarget);
              }
              pivotSentIds.push(entry.id);
            }
            sent += 1;
            reporter.advance({ items: 1, bytes: 0, currentItemName: entry.name });
            return;
          }

          reporter.setCurrentItem(entry.name);
          let bytes: Uint8Array | null = null;
          if (
            (entry.id.startsWith('mobile-fs::') ||
              entry.source === 'android-device') &&
            (entry.devicePath || entry.deviceUri)
          ) {
            bytes = await readMobileFileBytes({
              path: entry.devicePath,
              uri: entry.deviceUri,
            });
          } else {
            bytes = await getFileBlob(entry.id);
          }
          if (!bytes) {
            throw new Error(`Contenu introuvable pour ${entry.name}`);
          }
          await uploadCloudFile(
            accountSnapshot,
            targetIdOrPath,
            entry.name,
            bytes,
            entry.mimeType || 'application/octet-stream',
            handleAccountRefreshed
          );
          if (moveMode) {
            if (entry.id.startsWith('mobile-fs::')) {
              await deleteMobilePath({
                path: entry.devicePath,
                uri: entry.deviceUri,
              }).catch(() => {});
            } else {
              pivotSentIds.push(entry.id);
            }
          }
          sent += 1;
          reporter.advance({
            items: 1,
            bytes: bytes.byteLength,
            currentItemName: entry.name,
          });
        };

        for (const entry of chosen) {
          await sendEntryRecursive(entry, folderSnapshot);
        }
        if (moveMode && pivotSentIds.length > 0) {
          await permanentlyDeleteMultipleFiles(pivotSentIds, { syncToDevice: true });
          if (onMobileFilesChanged) {
            await onMobileFilesChanged();
          }
        } else if (moveMode && onMobileFilesChanged) {
          await onMobileFilesChanged();
        }
        const summary = `${sent} élément${sent > 1 ? 's' : ''} ${
          moveMode ? 'déplacé' : 'envoyé'
        }${sent > 1 ? 's' : ''} vers ${meta.shortLabel}.`;
        setStatusNote(summary);
        void loadFolder(folderSnapshot);
        return summary;
      },
    });
  };

  const handleCreateFolderSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newFolderName.trim();
    if (!clean) return;
    setError(null);
    setNewFolderOpen(false);
    setNewFolderName('');
    setLoading(true);
    try {
      await createCloudFolder(liveAccount, currentFolderId, clean, handleAccountRefreshed);
      await loadFolder(currentFolderId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Création de dossier échouée.');
      setLoading(false);
    }
  };

  const confirmAndDelete = async () => {
    if (!confirmDeleteItems || confirmDeleteItems.length === 0) return;
    const targets = [...confirmDeleteItems];
    setConfirmDeleteItems(null);
    setBusyId(targets[0].id);
    setError(null);
    try {
      for (const item of targets) {
        await deleteCloudRemoteItem(liveAccount, item, handleAccountRefreshed);
      }
      setSelectionMode(false);
      setSelectedIds(new Set());
      await loadFolder(currentFolderId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Suppression impossible.');
    } finally {
      setBusyId(null);
    }
  };

  const looksExpired = Boolean(error && /401|expir|reconnect/i.test(error));

  const handleExternalDropOnCloud = async (
    e: React.DragEvent,
    targetFolderIdOrPath: string,
    label?: string
  ) => {
    e.preventDefault();
    e.stopPropagation();
    setExternalDropTarget(null);
    const drop = await extractExternalDropPayload(e.dataTransfer);
    if (!drop) return;
    const accountSnapshot = liveAccount;
    const activeViewFolderId = currentFolderId;
    setError(null);
    setStatusNote(null);
    dropExternalToCloudFolder({
      drop,
      account: accountSnapshot,
      targetFolderIdOrPath,
      destinationLabel: label || meta.shortLabel,
      onAccountRefreshed: handleAccountRefreshed,
      onComplete: (summary) => {
        setStatusNote(summary);
        void loadFolder(activeViewFolderId);
      },
    });
  };

  return (
    <div className="fixed inset-0 z-40 bg-slate-950/55 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
      <input
        ref={uploadInputRef}
        type="file"
        multiple
        onChange={handleUploadFiles}
        className="hidden"
      />
      <div className="w-full sm:max-w-xl bg-white rounded-t-3xl sm:rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[88vh]">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className="w-9 h-9 rounded-xl text-white flex items-center justify-center shrink-0"
              style={{ backgroundColor: meta.color }}
            >
              <Cloud className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-semibold text-slate-900 truncate">
                {liveAccount.name}
              </h2>
              <p className="text-xs text-slate-500 truncate">
                {meta.label}
                {liveAccount.email
                  ? ` · ${liveAccount.email}`
                  : liveAccount.username
                  ? ` · ${liveAccount.username}`
                  : ''}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => {
                setNewFolderName('');
                setNewFolderOpen(true);
              }}
              aria-label="Nouveau dossier"
              className="min-w-[36px] h-9 px-2.5 rounded-xl border border-slate-200 text-slate-700 hover:bg-slate-50 text-xs font-medium flex items-center gap-1"
            >
              <FolderPlus className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Dossier</span>
            </button>
            <button
              type="button"
              disabled={uploading}
              onClick={() => setSourcePickerOpen(true)}
              className="h-9 px-3 rounded-xl bg-sky-600 text-white hover:bg-sky-700 text-xs font-semibold flex items-center gap-1.5 disabled:opacity-60"
            >
              <Upload className="w-3.5 h-3.5" />
              {uploading ? 'Envoi...' : isElectronDesktop() ? 'Dossiers PC' : 'Dossiers'}
            </button>
            <button
              type="button"
              disabled={uploading}
              onClick={() => uploadInputRef.current?.click()}
              className="h-9 px-2.5 rounded-xl border border-slate-200 text-slate-700 hover:bg-slate-50 text-xs font-medium flex items-center gap-1.5 disabled:opacity-60"
            >
              <Upload className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Fichiers</span>
            </button>
            <button
              type="button"
              onClick={() => loadFolder(currentFolderId)}
              aria-label="Actualiser"
              className="min-w-[38px] min-h-[38px] flex items-center justify-center rounded-xl text-slate-600 hover:bg-slate-100"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Fermer"
              className="min-w-[38px] min-h-[38px] -mr-2 flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        <div
          onDragOver={(e) => {
            if (!isExternalFileDrag(e, false)) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = 'copy';
            if (externalDropTarget !== 'cloud-current') {
              setExternalDropTarget('cloud-current');
            }
          }}
          onDragLeave={(e) => {
            if (
              externalDropTarget === 'cloud-current' &&
              !e.currentTarget.contains(e.relatedTarget as Node | null)
            ) {
              setExternalDropTarget(null);
            }
          }}
          onDrop={(e) => {
            if (!isExternalFileDrag(e, false)) return;
            const label =
              breadcrumbs.length > 0
                ? breadcrumbs[breadcrumbs.length - 1].name
                : meta.shortLabel;
            void handleExternalDropOnCloud(e, currentFolderId, label);
          }}
          className={`p-4 overflow-y-auto flex-1 min-h-[260px] space-y-3 transition-colors ${
            externalDropTarget === 'cloud-current' ? 'bg-sky-50/60 ring-2 ring-inset ring-sky-400' : ''
          }`}
        >
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-2 min-w-0">
              {breadcrumbs.length > 0 && (
                <>
                  <button
                    type="button"
                    onClick={() => setBreadcrumbs((prev) => prev.slice(0, -1))}
                    onDragOver={(e) => {
                      if (!isExternalFileDrag(e, false)) return;
                      e.preventDefault();
                      e.stopPropagation();
                      e.dataTransfer.dropEffect = 'copy';
                      setExternalDropTarget('cloud-parent');
                    }}
                    onDragLeave={(e) => {
                      if (
                        externalDropTarget === 'cloud-parent' &&
                        !e.currentTarget.contains(e.relatedTarget as Node | null)
                      ) {
                        setExternalDropTarget(null);
                      }
                    }}
                    onDrop={(e) => {
                      if (!isExternalFileDrag(e, false)) return;
                      const parent =
                        breadcrumbs.length > 1 ? breadcrumbs[breadcrumbs.length - 2] : null;
                      void handleExternalDropOnCloud(
                        e,
                        parent ? parent.id : '',
                        parent ? parent.name : meta.shortLabel
                      );
                    }}
                    className={`h-8 px-3 rounded-lg text-xs font-medium flex items-center gap-1.5 shrink-0 transition-colors ${
                      externalDropTarget === 'cloud-parent'
                        ? 'bg-sky-600 text-white'
                        : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                    }`}
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    Retour
                  </button>
                  <div className="text-xs text-slate-500 truncate">
                    Racine / {breadcrumbs.map((b) => b.name).join(' / ')}
                  </div>
                </>
              )}
            </div>
            {items.length > 0 && (
              <div className="flex items-center gap-1.5 ml-auto">
                <div className="inline-flex items-center rounded-lg border border-slate-200 bg-white p-0.5">
                  <button
                    type="button"
                    onClick={() => setViewMode('list')}
                    aria-label="Vue liste"
                    className={`h-7 px-2 rounded-md flex items-center gap-1 text-xs font-medium ${
                      viewMode === 'list'
                        ? 'bg-slate-900 text-white'
                        : 'text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    <List className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewMode('grid')}
                    aria-label="Vue grille"
                    className={`h-7 px-2 rounded-md flex items-center gap-1 text-xs font-medium ${
                      viewMode === 'grid'
                        ? 'bg-slate-900 text-white'
                        : 'text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    <Grid2x2 className="w-3.5 h-3.5" />
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    if (selectionMode) {
                      setSelectionMode(false);
                      setSelectedIds(new Set());
                    } else {
                      setSelectionMode(true);
                    }
                  }}
                  className={`h-8 px-2.5 rounded-lg border text-xs font-semibold flex items-center gap-1.5 ${
                    selectionMode
                      ? 'bg-sky-600 border-sky-600 text-white'
                      : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <CheckSquare className="w-3.5 h-3.5" />
                  {selectionMode ? 'Terminer' : 'Sélectionner'}
                </button>
                {selectionMode && (
                  <button
                    type="button"
                    onClick={() => {
                      if (selectedIds.size >= items.length) {
                        setSelectedIds(new Set());
                      } else {
                        setSelectedIds(new Set(items.map((i) => i.id)));
                      }
                    }}
                    className="h-8 px-2.5 rounded-lg bg-slate-100 text-slate-800 hover:bg-slate-200 text-xs font-medium"
                  >
                    {selectedIds.size >= items.length ? 'Tout désél.' : 'Tout sél.'}
                  </button>
                )}
              </div>
            )}
          </div>

          {busyMessage && (
            <div className="p-3 rounded-xl bg-sky-50 border border-sky-200 text-xs text-sky-900 font-medium flex items-center gap-2">
              <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" />
              {busyMessage}
            </div>
          )}

          {statusNote && (
            <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 font-medium">
              {statusNote}
            </div>
          )}

          {error && (
            <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700 space-y-2">
              <p>{error}</p>
              {looksExpired && onRequestReconnect && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onRequestReconnect(liveAccount);
                  }}
                  className="h-8 px-3 rounded-lg bg-rose-600 text-white font-semibold hover:bg-rose-700"
                >
                  Reconnecter ce compte
                </button>
              )}
            </div>
          )}

          {loading ? (
            <div className="py-12 text-center text-sm text-slate-500">
              Chargement des fichiers {meta.shortLabel}...
            </div>
          ) : items.length === 0 ? (
            <div className="py-12 text-center text-sm text-slate-500">
              Ce dossier Cloud est vide. Utilisez « Envoyer » pour y transférer un fichier.
            </div>
          ) : viewMode === 'grid' ? (
            <div className="grid grid-cols-3 sm:grid-cols-4 gap-2.5">
              {items.map((item) => {
                const isSelected = selectedIds.has(item.id);
                const cacheKey = getCloudPreviewCacheKey(liveAccount, item);
                const thumb = thumbs[cacheKey];
                const dirDropKey = `cloud-dir::${item.id}`;
                const isDirDropOver = item.isDirectory && externalDropTarget === dirDropKey;
                return (
                  <div
                    key={item.id}
                    onDragOver={(e) => {
                      if (!item.isDirectory || !isExternalFileDrag(e, false)) return;
                      e.preventDefault();
                      e.stopPropagation();
                      e.dataTransfer.dropEffect = 'copy';
                      setExternalDropTarget(dirDropKey);
                    }}
                    onDragLeave={(e) => {
                      if (
                        externalDropTarget === dirDropKey &&
                        !e.currentTarget.contains(e.relatedTarget as Node | null)
                      ) {
                        setExternalDropTarget(null);
                      }
                    }}
                    onDrop={(e) => {
                      if (!item.isDirectory || !isExternalFileDrag(e, false)) return;
                      void handleExternalDropOnCloud(e, item.path, item.name);
                    }}
                    className={`relative rounded-xl border p-2 transition-colors flex flex-col gap-1.5 ${
                      isDirDropOver
                        ? 'bg-sky-50 border-sky-600 ring-2 ring-sky-500'
                        : isSelected
                        ? 'bg-sky-50/80 border-sky-400'
                        : 'bg-white border-slate-200/80 hover:bg-slate-50'
                    }`}
                  >
                    {selectionMode && (
                      <button
                        type="button"
                        onClick={() => toggleSelectCloudItem(item.id)}
                        aria-label={isSelected ? 'Désélectionner' : 'Sélectionner'}
                        className="absolute top-2 left-2 z-10 w-6 h-6 rounded-lg bg-white/95 shadow-xs border border-slate-200 flex items-center justify-center text-sky-600"
                      >
                        {isSelected ? (
                          <CheckSquare className="w-3.5 h-3.5" />
                        ) : (
                          <Square className="w-3.5 h-3.5 text-slate-400" />
                        )}
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={busyId === item.id}
                      onClick={() => handleOpenItem(item)}
                      className="text-left space-y-1.5 min-w-0"
                    >
                      <CloudItemIcon
                        item={item}
                        variant="grid"
                        thumb={thumb}
                        onRequestPreview={requestItemPreview}
                      />
                      <p className="text-xs font-medium text-slate-900 truncate">
                        {item.name}
                      </p>
                      <p className="text-[10px] text-slate-500 tabular-nums truncate">
                        {item.isDirectory
                          ? 'Dossier'
                          : item.size !== undefined
                          ? formatBytes(item.size)
                          : 'Fichier'}
                      </p>
                    </button>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="divide-y divide-slate-100 border border-slate-100 rounded-xl overflow-hidden">
              {items.map((item) => {
                const isSelected = selectedIds.has(item.id);
                const cacheKey = getCloudPreviewCacheKey(liveAccount, item);
                const thumb = thumbs[cacheKey];
                const dirDropKey = `cloud-dir::${item.id}`;
                const isDirDropOver = item.isDirectory && externalDropTarget === dirDropKey;
                return (
                  <div
                    key={item.id}
                    onDragOver={(e) => {
                      if (!item.isDirectory || !isExternalFileDrag(e, false)) return;
                      e.preventDefault();
                      e.stopPropagation();
                      e.dataTransfer.dropEffect = 'copy';
                      setExternalDropTarget(dirDropKey);
                    }}
                    onDragLeave={(e) => {
                      if (
                        externalDropTarget === dirDropKey &&
                        !e.currentTarget.contains(e.relatedTarget as Node | null)
                      ) {
                        setExternalDropTarget(null);
                      }
                    }}
                    onDrop={(e) => {
                      if (!item.isDirectory || !isExternalFileDrag(e, false)) return;
                      void handleExternalDropOnCloud(e, item.path, item.name);
                    }}
                    className={`flex items-center justify-between gap-2 px-3.5 py-2.5 transition-colors ${
                      isDirDropOver
                        ? 'bg-sky-100/90 ring-2 ring-inset ring-sky-500'
                        : isSelected
                        ? 'bg-sky-50/70'
                        : 'hover:bg-slate-50'
                    }`}
                  >
                    {selectionMode && (
                      <button
                        type="button"
                        onClick={() => toggleSelectCloudItem(item.id)}
                        aria-label={isSelected ? 'Désélectionner' : 'Sélectionner'}
                        className="min-w-[30px] min-h-[30px] flex items-center justify-center rounded-lg text-sky-600 shrink-0"
                      >
                        {isSelected ? (
                          <CheckSquare className="w-4 h-4" />
                        ) : (
                          <Square className="w-4 h-4 text-slate-300" />
                        )}
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={busyId === item.id}
                      onClick={() => handleOpenItem(item)}
                      className="flex-1 flex items-center gap-3 min-w-0 text-left"
                    >
                      <CloudItemIcon
                        item={item}
                        variant="list"
                        thumb={thumb}
                        onRequestPreview={requestItemPreview}
                      />
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-slate-900 truncate">
                          {item.name}
                        </p>
                        <p className="text-xs text-slate-500 tabular-nums truncate">
                          {item.isDirectory
                            ? 'Dossier'
                            : item.size !== undefined
                            ? formatBytes(item.size)
                            : 'Fichier'}
                          {item.modifiedTime
                            ? ` · ${new Date(item.modifiedTime).toLocaleDateString('fr-FR')}`
                            : ''}
                        </p>
                      </div>
                    </button>
                    {!selectionMode && (
                      <div className="flex items-center gap-1 shrink-0">
                        {!item.isDirectory && (
                          <>
                            <button
                              type="button"
                              disabled={busyId === item.id}
                              onClick={() => handleOpenItem(item)}
                              className="h-8 px-2.5 rounded-lg bg-sky-50 text-sky-700 hover:bg-sky-100 text-xs font-semibold flex items-center gap-1"
                            >
                              {busyId === item.id ? '...' : 'Ouvrir'}
                            </button>
                            <button
                              type="button"
                              disabled={busyId === item.id}
                              onClick={() => void handleDownloadToDevice(item)}
                              title="Télécharger vers Pivot"
                              aria-label="Télécharger vers Pivot"
                              className="min-w-[32px] min-h-[32px] flex items-center justify-center rounded-lg text-slate-500 hover:text-sky-700 hover:bg-sky-50"
                            >
                              <Download className="w-3.5 h-3.5" />
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          disabled={busyId === item.id}
                          onClick={() => setTransferRequest({ items: [item], mode: 'copy' })}
                          title="Copier (garder l’original)"
                          aria-label="Copier"
                          className="min-w-[32px] min-h-[32px] flex items-center justify-center rounded-lg text-slate-500 hover:text-indigo-700 hover:bg-indigo-50"
                        >
                          <Copy className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={busyId === item.id}
                          onClick={() => setTransferRequest({ items: [item], mode: 'move' })}
                          title="Déplacer (supprimer l’original après transfert)"
                          aria-label="Déplacer"
                          className="min-w-[32px] min-h-[32px] flex items-center justify-center rounded-lg text-slate-500 hover:text-sky-700 hover:bg-sky-50"
                        >
                          <FolderInput className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={busyId === item.id}
                          onClick={() => setConfirmDeleteItems([item])}
                          aria-label="Supprimer du Cloud"
                          className="min-w-[34px] min-h-[34px] flex items-center justify-center rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {selectedCloudItems.length > 0 && (
            <div className="sticky bottom-0 z-10 bg-slate-900/95 backdrop-blur-md text-white rounded-2xl border border-white/10 p-3 sm:px-4 sm:py-3 shadow-xl space-y-2.5">
              <div className="flex items-center justify-between gap-2 pb-2 border-b border-white/10">
                <span className="text-xs sm:text-sm font-semibold tabular-nums truncate">
                  {selectedCloudItems.length} sélectionné
                  {selectedCloudItems.length > 1 ? 's' : ''}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setSelectionMode(false);
                    setSelectedIds(new Set());
                  }}
                  className="h-8 px-3 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-medium whitespace-nowrap shrink-0 transition-colors"
                >
                  Annuler
                </button>
              </div>
              <div className="grid grid-cols-3 sm:flex sm:flex-wrap sm:items-center sm:justify-end gap-2 w-full">
                <button
                  type="button"
                  onClick={() => setTransferRequest({ items: selectedCloudItems, mode: 'copy' })}
                  className="h-9 px-3 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors"
                >
                  <Copy className="w-3.5 h-3.5 shrink-0" />
                  <span>Copier</span>
                </button>
                <button
                  type="button"
                  onClick={() => setTransferRequest({ items: selectedCloudItems, mode: 'move' })}
                  className="h-9 px-3 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors"
                >
                  <FolderInput className="w-3.5 h-3.5 shrink-0" />
                  <span>Déplacer</span>
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDeleteItems(selectedCloudItems)}
                  className="h-9 px-3 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors"
                >
                  <Trash2 className="w-3.5 h-3.5 shrink-0" />
                  <span>Supprimer</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {sourcePickerOpen && (
        <DeviceSourcePickerModal
          targetLabel={liveAccount.name}
          allMobileFiles={allMobileFiles}
          onClose={() => setSourcePickerOpen(false)}
          onConfirmDesktopItems={handleUploadDesktopItemsToCloud}
          onConfirmMobileEntries={handleUploadPivotEntriesToCloud}
          onOpenSystemFilePicker={() => uploadInputRef.current?.click()}
        />
      )}

      {/* Unified Cloud -> Mobile / Pivot / Server / Cloud Transfer Picker */}
      {transferRequest && transferRequest.items.length > 0 && (
        <MoveFilesModal
          itemsToMove={transferRequest.items.map((it) => {
            const ts =
              typeof it.modifiedTime === 'number'
                ? it.modifiedTime
                : it.modifiedTime
                ? Date.parse(String(it.modifiedTime)) || Date.now()
                : Date.now();
            return {
              id: `cloud-transfer::${it.id}`,
              name: it.name,
              parentId: null,
              kind: it.isDirectory
                ? 'folder'
                : detectKindFromFilename(it.name, it.mimeType),
              size: it.size || 0,
              mimeType: it.mimeType || 'application/octet-stream',
              createdAt: ts,
              modifiedAt: ts,
              trashed: false,
            };
          })}
          allFiles={allMobileFiles}
          networks={allConnections}
          cloudAccounts={allCloudAccounts}
          excludeServerId={liveAccount.id}
          allowDeleteSourceToggle={true}
          defaultMode={transferRequest.mode}
          defaultDeleteSource={transferRequest.mode === 'move'}
          defaultTab={
            Capacitor.isNativePlatform()
              ? 'mobile'
              : isElectronDesktop()
              ? 'desktop'
              : 'servers'
          }
          onCloudAccountUpdated={handleAccountRefreshed}
          onClose={() => setTransferRequest(null)}
          onConfirmMove={handleConfirmUnifiedTransfer}
          onRequestAllFilesAccess={onRequestAllFilesAccess}
          onFolderCreated={onMobileFilesChanged}
          confirmVerb={transferRequest.mode === 'move' ? 'Déplacer' : 'Copier'}
          customSubtitle="Copier conserve les fichiers sur le Cloud · Déplacer les supprime après transfert"
        />
      )}

      {confirmDeleteItems && confirmDeleteItems.length > 0 && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-white rounded-2xl shadow-2xl p-5 space-y-4">
            <h3 className="text-base font-semibold text-slate-900">
              Confirmer la suppression
            </h3>
            <p className="text-xs text-slate-600 leading-relaxed">
              {confirmDeleteItems.length === 1
                ? `Voulez-vous vraiment supprimer « ${confirmDeleteItems[0].name} » de ${meta.shortLabel} ?`
                : `Voulez-vous vraiment supprimer ${confirmDeleteItems.length} éléments sélectionnés de ${meta.shortLabel} ?`}
            </p>
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => setConfirmDeleteItems(null)}
                className="flex-1 h-10 rounded-xl border border-slate-200 text-slate-700 text-xs font-semibold hover:bg-slate-50"
              >
                Annuler
              </button>
              <button
                type="button"
                onClick={confirmAndDelete}
                className="flex-1 h-10 rounded-xl bg-rose-600 text-white text-xs font-semibold hover:bg-rose-700"
              >
                Supprimer du Cloud
              </button>
            </div>
          </div>
        </div>
      )}

      {newFolderOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateFolderSubmit}
            className="w-full max-w-sm bg-white rounded-2xl shadow-2xl p-5 space-y-4"
          >
            <h3 className="text-base font-semibold text-slate-900">
              Nouveau dossier sur {meta.shortLabel}
            </h3>
            <input
              type="text"
              autoFocus
              required
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              placeholder="Nom du dossier"
              className="w-full h-11 px-3.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-sky-500"
            />
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => setNewFolderOpen(false)}
                className="flex-1 h-10 rounded-xl border border-slate-200 text-slate-700 text-xs font-semibold hover:bg-slate-50"
              >
                Annuler
              </button>
              <button
                type="submit"
                className="flex-1 h-10 rounded-xl bg-sky-600 text-white text-xs font-semibold hover:bg-sky-700"
              >
                Créer
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
