import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import {
  ArrowLeft,
  ArrowRightLeft,
  Calculator,
  Check,
  CheckSquare,
  ChevronRight,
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
  KeyRound,
  List,
  MoreVertical,
  Music,
  Package,
  Pencil,
  Play,
  RefreshCw,
  Search,
  Server,
  Smartphone,
  Square,
  Trash2,
  Upload,
  UserCheck,
  Wifi,
  X,
} from 'lucide-react';
import type {
  CloudAccount,
  DesktopFsItem,
  FileEntry,
  FileKind,
  NetworkConnection,
} from '../types/files';
import {
  type DiscoveredLanHost,
  type LanRemoteItem,
  browseFtpShare,
  browseSmbShare,
  browseWifiLanShare,
  createRemoteFolder,
  deleteRemoteItem,
  downloadRemoteItemBytes,
  downloadRemoteToMobileFolder,
  ensureLanFolderPath,
  formatConnectionAddress,
  getLanUrlSubpath,
  getRemoteDirectStreamUrl,
  isElectronDesktop,
  moveRemoteItem,
  renameRemoteItem,
  transferBetweenServers,
  transferDesktopItemsToServer,
  transferDeviceEntryToServer,
  uploadWifiLanFile,
} from '../services/lanWifiService';
import {
  getCloudProviderMeta,
  listCloudFolder,
} from '../services/cloudStorageService';
import {
  type MoveDestination,
  createFolder,
  detectKindFromFilename,
  formatBytesPrecise,
  formatSizeCompactMbGb,
  formatSizeMbAndGb,
  isHiddenIniFilename,
  joinDesktopFsPath,
  permanentlyDeleteMultipleFiles,
  saveBytesToDestination,
} from '../services/fileStore';
import {
  createDesktopFolder,
  deleteMobilePath,
  listMobileDirectoryContents,
} from '../services/deviceSyncService';
import { PivotDeviceSync } from '../services/pivotDevicePlugin';
import { startBackgroundTransfer } from '../services/transferManager';
import {
  dropExternalToLanServer,
  extractExternalDropPayload,
  isExternalFileDrag,
} from '../services/externalDropService';
import { DeviceSourcePickerModal } from './DeviceSourcePickerModal';
import { MoveFilesModal } from './MoveFilesModal';
import {
  generateThumbnailFromBytes,
  generateVideoThumbnailFromUrl,
  getCachedRemoteThumbnailSync,
  isReadableTextFilename,
  setCachedRemoteThumbnail,
  type ThumbnailData,
} from '../services/thumbnailService';

export interface RemoteEditPayload {
  connection: NetworkConnection;
  subPath: string;
  item: LanRemoteItem;
  bytes: Uint8Array;
  mimeType: string;
}

export interface RemotePreviewPayload {
  connection: NetworkConnection;
  subPath: string;
  item: LanRemoteItem;
  previewUrl?: string;
  bytes?: Uint8Array;
  mimeType: string;
}

interface WifiLanBrowserModalProps {
  connection: NetworkConnection;
  allMobileFiles: FileEntry[];
  allConnections?: NetworkConnection[];
  discoveredLanHosts?: DiscoveredLanHost[];
  lanScanning?: boolean;
  onRefreshLanDiscovery?: () => void;
  cloudAccounts?: CloudAccount[];
  onCloudAccountUpdated?: (updated: CloudAccount) => void;
  onClose: () => void;
  onUpdateConnection?: (updated: NetworkConnection) => Promise<void>;
  onImportRemoteFile: (
    name: string,
    bytes: Uint8Array,
    mimeType: string
  ) => Promise<void>;
  onEditRemoteFile?: (payload: RemoteEditPayload) => Promise<void>;
  onPreviewRemoteFile?: (payload: RemotePreviewPayload) => Promise<void>;
  onMobileFilesChanged?: () => Promise<void>;
  onRequestAllFilesAccess?: () => Promise<void>;
}

type RemoteVisualCategory =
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

interface FolderPeekSummary {
  totalCount: number;
  sampleKinds: RemoteVisualCategory[];
  summaryText: string;
}

interface RemoteFolderSizeInfo {
  bytes: number;
  fileCount: number;
  subfolderCount: number;
  unknownFiles: number;
  error?: string;
  pending?: boolean;
}

function normalizeRemoteFolderPath(rawPath: string): string {
  return rawPath
    .replace(/\\/g, '/')
    .replace(/^\/+|\/+$/g, '')
    .toLocaleLowerCase();
}

function makeRemoteFolderSizeKey(connId: string, dirPath: string): string {
  return `${connId}::${normalizeRemoteFolderPath(dirPath)}`;
}

function formatFolderCountSummary(size: RemoteFolderSizeInfo): string {
  const parts: string[] = [];
  if (size.subfolderCount > 0) {
    parts.push(`${size.subfolderCount} sous-dossier${size.subfolderCount > 1 ? 's' : ''}`);
  }
  if (size.fileCount > 0) {
    parts.push(`${size.fileCount} fichier${size.fileCount > 1 ? 's' : ''}`);
  }
  if (parts.length === 0 && !size.pending && !size.error) {
    return 'Dossier vide';
  }
  return parts.join(' · ');
}

function classifyRemoteItem(item: LanRemoteItem): {
  category: RemoteVisualCategory;
  extLabel: string;
  baseKind: FileKind;
} {
  if (item.isDirectory) {
    return {
      category: 'folder',
      extLabel: item.isShare ? 'SMB' : 'DOSSIER',
      baseKind: 'folder',
    };
  }
  const lower = item.name.toLowerCase();
  const dot = lower.lastIndexOf('.');
  const rawExt =
    dot > 0 && dot < lower.length - 1
      ? lower.slice(dot + 1, dot + 6).toUpperCase()
      : 'FICHIER';
  const baseKind = detectKindFromFilename(item.name);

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

function isRemoteItemEditableInApp(item: LanRemoteItem): boolean {
  if (item.isDirectory) return false;
  const { category } = classifyRemoteItem(item);
  if (category === 'pdf' || category === 'word') return true;
  const lower = item.name.toLowerCase();
  return /\.(txt|md|json|csv|log|xml|html?|ini|conf|yaml|yml)$/.test(lower);
}

function getRemoteItemKey(item: LanRemoteItem): string {
  return item.smbPath || item.ftpPath || item.url || item.name;
}

function formatCategoryWord(cat: RemoteVisualCategory): string {
  switch (cat) {
    case 'folder':
      return 'Dossiers';
    case 'image':
      return 'Photos';
    case 'pdf':
      return 'PDF';
    case 'word':
      return 'Word';
    case 'sheet':
      return 'Tableurs';
    case 'ppt':
      return 'Présentations';
    case 'video':
      return 'Vidéos';
    case 'audio':
      return 'Audio';
    case 'archive':
      return 'Archives';
    case 'apk':
      return 'APK';
    default:
      return 'Documents';
  }
}

function buildSubPathForDirectory(
  conn: NetworkConnection,
  currentSubPath: string,
  item: LanRemoteItem
): string {
  if (conn.protocol === 'SMB' && item.smbPath) {
    return item.smbPath.replace(/^\/+/, '');
  }
  if (conn.protocol === 'FTP' && item.ftpPath) {
    return item.ftpPath.replace(/^\/+/, '');
  }
  const relFromBase = getLanUrlSubpath(conn.host, conn.port, item.url);
  if (relFromBase) return relFromBase;
  return currentSubPath
    ? `${currentSubPath.replace(/\/$/, '')}/${item.name}`
    : item.name;
}

const MiniCellIcon: React.FC<{ cat: RemoteVisualCategory }> = ({ cat }) => {
  switch (cat) {
    case 'folder':
      return (
        <div className="w-full h-full rounded-[3px] bg-amber-100 text-amber-600 flex items-center justify-center">
          <Folder className="w-2.5 h-2.5" />
        </div>
      );
    case 'image':
      return (
        <div className="w-full h-full rounded-[3px] bg-purple-100 text-purple-600 flex items-center justify-center">
          <ImageIcon className="w-2.5 h-2.5" />
        </div>
      );
    case 'pdf':
      return (
        <div className="w-full h-full rounded-[3px] bg-rose-100 text-rose-600 flex items-center justify-center">
          <FileText className="w-2.5 h-2.5" />
        </div>
      );
    case 'word':
      return (
        <div className="w-full h-full rounded-[3px] bg-blue-100 text-blue-600 flex items-center justify-center">
          <FileText className="w-2.5 h-2.5" />
        </div>
      );
    case 'sheet':
      return (
        <div className="w-full h-full rounded-[3px] bg-emerald-100 text-emerald-600 flex items-center justify-center">
          <FileSpreadsheet className="w-2.5 h-2.5" />
        </div>
      );
    case 'video':
      return (
        <div className="w-full h-full rounded-[3px] bg-rose-100 text-rose-700 flex items-center justify-center">
          <Film className="w-2.5 h-2.5" />
        </div>
      );
    case 'audio':
      return (
        <div className="w-full h-full rounded-[3px] bg-teal-100 text-teal-600 flex items-center justify-center">
          <Music className="w-2.5 h-2.5" />
        </div>
      );
    case 'archive':
      return (
        <div className="w-full h-full rounded-[3px] bg-amber-100 text-amber-700 flex items-center justify-center">
          <FileArchive className="w-2.5 h-2.5" />
        </div>
      );
    case 'apk':
      return (
        <div className="w-full h-full rounded-[3px] bg-lime-100 text-lime-700 flex items-center justify-center">
          <Package className="w-2.5 h-2.5" />
        </div>
      );
    default:
      return (
        <div className="w-full h-full rounded-[3px] bg-slate-100 text-slate-600 flex items-center justify-center">
          <FileText className="w-2.5 h-2.5" />
        </div>
      );
  }
};

interface RemoteItemIconProps {
  item: LanRemoteItem;
  variant: 'list' | 'grid';
  thumb?: ThumbnailData | null;
  folderPeek?: FolderPeekSummary;
  onRequestPreview?: (item: LanRemoteItem) => void;
}

const REMOTE_PREVIEWABLE_CATS = new Set<RemoteVisualCategory>([
  'image',
  'video',
  'pdf',
  'word',
  'document',
  'sheet',
]);

const RemoteItemIcon: React.FC<RemoteItemIconProps> = ({
  item,
  variant,
  thumb,
  folderPeek,
  onRequestPreview,
}) => {
  const { category, extLabel } = classifyRemoteItem(item);
  const isGrid = variant === 'grid';
  const containerRef = useRef<HTMLDivElement | null>(null);
  const requestedRef = useRef(false);

  const canPreview =
    !item.isDirectory &&
    REMOTE_PREVIEWABLE_CATS.has(category) &&
    (category !== 'sheet' || /\.csv$/i.test(item.name));

  useEffect(() => {
    requestedRef.current = false;
  }, [item.url, item.name, item.size]);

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
      { rootMargin: '320px' }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [canPreview, item, onRequestPreview, thumb]);

  if (category === 'folder') {
    const samples = folderPeek?.sampleKinds.slice(0, 4) || [];
    return (
      <div
        ref={containerRef}
        className={`relative rounded-xl bg-amber-50 border border-amber-200/80 flex flex-col items-center justify-center shrink-0 overflow-hidden ${
          isGrid ? 'w-full aspect-square p-2' : 'w-10 h-10 p-1'
        }`}
      >
        {samples.length > 0 ? (
          <div
            className={`w-full h-full grid grid-cols-2 grid-rows-2 bg-white/85 rounded-lg border border-amber-200/60 ${
              isGrid ? 'gap-1 p-1.5' : 'gap-0.5 p-0.5'
            }`}
          >
            {samples.map((s, idx) => (
              <MiniCellIcon key={`${s}-${idx}`} cat={s} />
            ))}
          </div>
        ) : (
          <Folder className={`${isGrid ? 'w-9 h-9' : 'w-5 h-5'} text-amber-500`} />
        )}
        {isGrid && folderPeek && (
          <span className="absolute bottom-1 right-1 px-1.5 py-0.5 rounded bg-amber-600 text-white text-[9px] font-bold tabular-nums shadow-xs">
            {folderPeek.totalCount}
          </span>
        )}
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
    Exclude<RemoteVisualCategory, 'folder'>,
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

export const WifiLanBrowserModal: React.FC<WifiLanBrowserModalProps> = ({
  connection,
  allMobileFiles,
  allConnections = [],
  discoveredLanHosts = [],
  lanScanning = false,
  onRefreshLanDiscovery,
  cloudAccounts = [],
  onCloudAccountUpdated,
  onClose,
  onUpdateConnection,
  onImportRemoteFile,
  onEditRemoteFile,
  onPreviewRemoteFile,
  onMobileFilesChanged,
  onRequestAllFilesAccess,
}) => {
  const [activeConn, setActiveConn] = useState<NetworkConnection>(connection);
  const [subPath, setSubPath] = useState(
    connection.protocol === 'SMB' && connection.shareName
      ? connection.shareName.replace(/^\/+|\/+$/g, '')
      : ''
  );
  const [items, setItems] = useState<LanRemoteItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyMessage, setBusyMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [warningNote, setWarningNote] = useState<string | null>(null);
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const [downloadingName, setDownloadingName] = useState<string | null>(null);
  const [browserViewMode, setBrowserViewMode] = useState<'grid' | 'list'>('list');
  const [searchQuery, setSearchQuery] = useState('');
  const [remoteFolderSizes, setRemoteFolderSizes] = useState<
    Record<string, RemoteFolderSizeInfo>
  >({});
  const remoteFolderSizesRef = useRef<Record<string, RemoteFolderSizeInfo>>({});
  const [calculatingRemoteFolderSizes, setCalculatingRemoteFolderSizes] = useState(false);
  const sizeCalcGenRef = useRef(0);
  const uploadInputRef = useRef<HTMLInputElement | null>(null);

  // Rename connection state
  const [editingName, setEditingName] = useState(false);
  const [draftName, setDraftName] = useState(connection.name);

  // Selection & server operations state
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());
  const [actionSheetItem, setActionSheetItem] = useState<LanRemoteItem | null>(null);

  // Create folder bar
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');

  // Rename remote item bar
  const [renamingItem, setRenamingItem] = useState<LanRemoteItem | null>(null);
  const [renameDraft, setRenameDraft] = useState('');

  // Delete confirmation modal
  const [deleteConfirmItems, setDeleteConfirmItems] = useState<LanRemoteItem[] | null>(null);

  // Transfer Server -> Mobile (using MoveFilesModal)
  const [mobileTransferState, setMobileTransferState] = useState<{
    items: LanRemoteItem[];
    deleteFromServer: boolean;
  } | null>(null);

  // Move on same server modal
  const [serverMoveState, setServerMoveState] = useState<{
    items: LanRemoteItem[];
    targetSubPath: string;
    folders: LanRemoteItem[];
    loadingFolders: boolean;
  } | null>(null);

  // Unified destination chooser (Copier / Déplacer → Mobile, Dossier serveur, ou Autre serveur / Cloud)
  const [destinationPickerState, setDestinationPickerState] = useState<{
    items: LanRemoteItem[];
    mode: 'copy' | 'move';
  } | null>(null);

  // Transfer Server -> Other Server / Cloud modal
  const [serverTransferState, setServerTransferState] = useState<{
    items: LanRemoteItem[];
    deleteFromServer: boolean;
  } | null>(null);
  const [transferTarget, setTransferTarget] = useState<
    | { kind: 'lan'; conn: NetworkConnection }
    | { kind: 'cloud'; account: CloudAccount }
    | null
  >(null);
  const [transferTargetPath, setTransferTargetPath] = useState('');
  const [transferTargetFolders, setTransferTargetFolders] = useState<
    Array<{ name: string; path: string }>
  >([]);
  const [loadingTransferTargetFolders, setLoadingTransferTargetFolders] = useState(false);

  // Mobile / PC -> Server file & folder picker modal
  const [mobilePickerOpen, setMobilePickerOpen] = useState(false);

  // Content previews inside network folders (lazy viewport-driven for all previewable types)
  const [thumbs, setThumbs] = useState<Record<string, ThumbnailData>>({});
  const [folderPeeks, setFolderPeeks] = useState<Record<string, FolderPeekSummary>>({});
  const thumbsRef = useRef<Record<string, ThumbnailData>>({});
  const folderPeeksRef = useRef<Record<string, FolderPeekSummary>>({});
  const previewQueueRef = useRef<LanRemoteItem[]>([]);
  const previewSeenKeysRef = useRef<Set<string>>(new Set());
  const previewWorkersActiveRef = useRef(0);
  const browseGenRef = useRef(0);
  const [externalDropTarget, setExternalDropTarget] = useState<string | null>(null);
  const visibleItems = useMemo(() => {
    const query = searchQuery.trim().toLocaleLowerCase('fr');
    return query
      ? items.filter((item) => item.name.toLocaleLowerCase('fr').includes(query))
      : items;
  }, [items, searchQuery]);

  useEffect(() => {
    setSearchQuery('');
  }, [activeConn.id, subPath]);

  useEffect(() => {
    thumbsRef.current = thumbs;
  }, [thumbs]);

  useEffect(() => {
    folderPeeksRef.current = folderPeeks;
  }, [folderPeeks]);

  useEffect(() => {
    remoteFolderSizesRef.current = remoteFolderSizes;
  }, [remoteFolderSizes]);

  const currentFolderTotalInfo = useMemo(() => {
    let bytes = 0;
    let measuredFolders = 0;
    let totalFolders = 0;
    let unknownFiles = 0;
    let pendingFolders = 0;
    let hasError = false;

    for (const item of visibleItems) {
      if (item.isDirectory) {
        totalFolders += 1;
        const folderPath = buildSubPathForDirectory(activeConn, subPath, item);
        const key = makeRemoteFolderSizeKey(activeConn.id, folderPath);
        const info = remoteFolderSizes[key];
        if (info) {
          bytes += info.bytes;
          unknownFiles += info.unknownFiles;
          if (info.pending) {
            pendingFolders += 1;
          } else {
            measuredFolders += 1;
          }
          if (info.error) hasError = true;
        }
      } else if (typeof item.size === 'number' && Number.isFinite(item.size) && item.size >= 0) {
        bytes += item.size;
      } else {
        unknownFiles += 1;
      }
    }

    return {
      bytes,
      totalFolders,
      measuredFolders,
      pendingFolders,
      unknownFiles,
      hasError,
      complete: totalFolders === 0 || (measuredFolders === totalFolders && pendingFolders === 0),
    };
  }, [activeConn, remoteFolderSizes, subPath, visibleItems]);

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

  const isPasswordlessConn = (conn: NetworkConnection) =>
    typeof conn.anonymous === 'boolean'
      ? conn.anonymous
      : !conn.password &&
        (!conn.username ||
          ['invité', 'invite', 'anonymous', 'guest'].includes(
            conn.username.trim().toLowerCase()
          ));

  const initialAnon = isPasswordlessConn(connection);

  const [showAuthBar, setShowAuthBar] = useState(false);
  const [draftAnon, setDraftAnon] = useState(initialAnon);
  const [draftUser, setDraftUser] = useState(
    initialAnon ? '' : connection.username || ''
  );
  const [draftPass, setDraftPass] = useState(connection.password || '');
  const [draftShare, setDraftShare] = useState(connection.shareName || '');

  useEffect(() => {
    setActiveConn(connection);
    setDraftName(connection.name);
    setEditingName(false);
    const anon = isPasswordlessConn(connection);
    setDraftAnon(anon);
    setDraftUser(anon ? '' : connection.username || '');
    setDraftPass(connection.password || '');
    setDraftShare(connection.shareName || '');
    setSubPath(
      connection.protocol === 'SMB' && connection.shareName
        ? connection.shareName.replace(/^\/+|\/+$/g, '')
        : ''
    );
    sizeCalcGenRef.current += 1;
    setCalculatingRemoteFolderSizes(false);
    setRemoteFolderSizes({});
    remoteFolderSizesRef.current = {};
  }, [connection]);

  useEffect(() => {
    setSelectionMode(false);
    setSelectedKeys(new Set());
  }, [subPath, activeConn.id]);

  const supportsTransfer =
    activeConn.protocol === 'Wi-Fi (LAN)' ||
    activeConn.protocol === 'WebDAV' ||
    activeConn.protocol === 'FTP' ||
    activeConn.protocol === 'SMB';

  const supportsFolderAndMove =
    activeConn.protocol === 'SMB' ||
    activeConn.protocol === 'FTP' ||
    activeConn.protocol === 'WebDAV';

  const canWriteIntoCurrentPath =
    supportsTransfer && (activeConn.protocol !== 'SMB' || Boolean(subPath.trim()));

  const fetchDirectoryItems = useCallback(
    async (
      targetConn: NetworkConnection,
      pathToLoad: string
    ): Promise<{ items: LanRemoteItem[]; warning?: string }> => {
      if (targetConn.protocol === 'SMB') {
        const res = await browseSmbShare(targetConn, pathToLoad);
        return {
          items: (res.items || []).filter(
            (item) => item.isDirectory || !isHiddenIniFilename(item.name)
          ),
          warning: res.shareListingWarning,
        };
      }
      if (targetConn.protocol === 'FTP') {
        const res = await browseFtpShare(targetConn, pathToLoad);
        return {
          items: (res || []).filter(
            (item) => item.isDirectory || !isHiddenIniFilename(item.name)
          ),
        };
      }
      const res = await browseWifiLanShare(
        targetConn.host,
        targetConn.port,
        pathToLoad,
        targetConn.username,
        targetConn.password,
        targetConn.anonymous
      );
      return {
        items: (res || []).filter(
          (item) => item.isDirectory || !isHiddenIniFilename(item.name)
        ),
      };
    },
    []
  );

  const invalidateRemoteFolderSizes = useCallback(
    (connId: string, affectedPath?: string, clearAll = false) => {
      sizeCalcGenRef.current += 1;
      setCalculatingRemoteFolderSizes(false);
      setRemoteFolderSizes((previous) => {
        if (clearAll || !affectedPath) {
          const next: Record<string, RemoteFolderSizeInfo> = {};
          for (const [k, v] of Object.entries(previous)) {
            if (!k.startsWith(`${connId}::`)) next[k] = v;
          }
          remoteFolderSizesRef.current = next;
          return next;
        }
        const normTarget = normalizeRemoteFolderPath(affectedPath);
        const prefix = `${connId}::`;
        const next: Record<string, RemoteFolderSizeInfo> = {};
        for (const [k, v] of Object.entries(previous)) {
          if (!k.startsWith(prefix)) {
            next[k] = v;
            continue;
          }
          const rel = k.slice(prefix.length);
          const isSameOrDescendant =
            rel === normTarget ||
            normTarget === '' ||
            rel.startsWith(`${normTarget}/`);
          const isAncestor = normTarget.startsWith(`${rel}/`);
          if (!isSameOrDescendant && !isAncestor) {
            next[k] = v;
          }
        }
        remoteFolderSizesRef.current = next;
        return next;
      });
    },
    []
  );

  const loadDirectory = useCallback(
    async (
      pathToLoad: string,
      connOverride?: NetworkConnection,
      options?: { clearSizes?: boolean; invalidatePath?: string }
    ) => {
      const targetConn = connOverride || activeConn;
      browseGenRef.current += 1;
      sizeCalcGenRef.current += 1;
      setCalculatingRemoteFolderSizes(false);
      setLoading(true);
      setError(null);
      setWarningNote(null);
      if (options?.clearSizes) {
        invalidateRemoteFolderSizes(targetConn.id, pathToLoad, pathToLoad === '');
      } else if (options?.invalidatePath !== undefined) {
        invalidateRemoteFolderSizes(targetConn.id, options.invalidatePath, false);
      }
      try {
        const res = await fetchDirectoryItems(targetConn, pathToLoad);
        const sorted = [...res.items].sort((a, b) => {
          if (a.isDirectory && !b.isDirectory) return -1;
          if (!a.isDirectory && b.isDirectory) return 1;
          return a.name.localeCompare(b.name, 'fr');
        });
        setItems(sorted);
        if (res.warning) {
          setWarningNote(res.warning);
          setShowAuthBar(true);
        }
      } catch (err) {
        const msg =
          err instanceof Error
            ? err.message
            : 'Impossible de joindre cet appareil sur le réseau local Wi-Fi.';
        const cleanMsg = msg.replace(/^AUTH_REQUIRED:\s*/i, '');
        setError(cleanMsg);
        if (
          msg.includes('AUTH_REQUIRED') ||
          msg.includes('401') ||
          msg.includes('403') ||
          msg.toLowerCase().includes('authentification') ||
          msg.toLowerCase().includes('logon') ||
          msg.toLowerCase().includes('identifiant')
        ) {
          setShowAuthBar(true);
        }
      } finally {
        setLoading(false);
      }
    },
    [activeConn, fetchDirectoryItems, invalidateRemoteFolderSizes]
  );

  const handleStopRemoteFolderSizes = useCallback(() => {
    sizeCalcGenRef.current += 1;
    setCalculatingRemoteFolderSizes(false);
    setRemoteFolderSizes((previous) => {
      const next = { ...previous };
      for (const [k, v] of Object.entries(next)) {
        if (v.pending) {
          delete next[k];
        }
      }
      remoteFolderSizesRef.current = next;
      return next;
    });
  }, []);

  const handleCalculateRemoteFolderSizes = useCallback(
    async (options?: { force?: boolean; auto?: boolean }) => {
      const force = Boolean(options?.force);
      const isAuto = Boolean(options?.auto);
      const targetFolders = (isAuto ? items : visibleItems).filter((item) => item.isDirectory);
      if (targetFolders.length === 0) return;

      const foldersToMeasure = force
        ? targetFolders
        : targetFolders.filter((folder) => {
            const folderPath = buildSubPathForDirectory(activeConn, subPath, folder);
            const key = makeRemoteFolderSizeKey(activeConn.id, folderPath);
            const cached = remoteFolderSizesRef.current[key];
            return !cached || Boolean(cached.pending) || Boolean(cached.error);
          });

      if (foldersToMeasure.length === 0) return;

      const myBrowseGen = browseGenRef.current;
      const mySizeGen = sizeCalcGenRef.current + 1;
      sizeCalcGenRef.current = mySizeGen;
      const isStale = () =>
        browseGenRef.current !== myBrowseGen || sizeCalcGenRef.current !== mySizeGen;

      setCalculatingRemoteFolderSizes(true);
      if (!isAuto) setStatusNote(null);

      const MAX_DIRS_PER_ROOT = 5000;
      let completedRoots = 0;
      let incompleteRoots = 0;

      const patchSize = (key: string, info: RemoteFolderSizeInfo) => {
        if (isStale()) return;
        remoteFolderSizesRef.current = {
          ...remoteFolderSizesRef.current,
          [key]: info,
        };
        setRemoteFolderSizes((previous) => ({ ...previous, [key]: info }));
      };

      const computeNode = async (
        folderPath: string,
        visited: Set<string>,
        counter: { dirs: number },
        onProgressBytes?: (live: RemoteFolderSizeInfo) => void,
        liveAcc?: RemoteFolderSizeInfo
      ): Promise<RemoteFolderSizeInfo> => {
        const normPath = normalizeRemoteFolderPath(folderPath);
        const nodeKey = makeRemoteFolderSizeKey(activeConn.id, folderPath);

        if (visited.has(normPath)) {
          return { bytes: 0, fileCount: 0, subfolderCount: 0, unknownFiles: 0 };
        }
        visited.add(normPath);

        if (!force) {
          const cached = remoteFolderSizesRef.current[nodeKey];
          if (cached && !cached.pending && !cached.error) {
            if (liveAcc) {
              liveAcc.bytes += cached.bytes;
              liveAcc.fileCount += cached.fileCount;
              liveAcc.subfolderCount += cached.subfolderCount;
              liveAcc.unknownFiles += cached.unknownFiles;
              onProgressBytes?.({ ...liveAcc, pending: true });
            }
            return cached;
          }
        }

        counter.dirs += 1;
        if (counter.dirs > MAX_DIRS_PER_ROOT) {
          return {
            bytes: 0,
            fileCount: 0,
            subfolderCount: 0,
            unknownFiles: 0,
            error: `Limite de ${MAX_DIRS_PER_ROOT.toLocaleString('fr-FR')} dossiers atteinte; résultat partiel.`,
          };
        }

        let listing: { items: LanRemoteItem[] };
        try {
          listing = await fetchDirectoryItems(activeConn, folderPath);
        } catch (err) {
          return {
            bytes: 0,
            fileCount: 0,
            subfolderCount: 0,
            unknownFiles: 0,
            error: err instanceof Error ? err.message : 'Dossier inaccessible.',
          };
        }

        if (isStale()) {
          return { bytes: 0, fileCount: 0, subfolderCount: 0, unknownFiles: 0 };
        }

        let bytes = 0;
        let fileCount = 0;
        let subfolderCount = 0;
        let unknownFiles = 0;
        let firstError: string | undefined;
        const childDirs: LanRemoteItem[] = [];

        for (const child of listing.items) {
          if (child.isDirectory) {
            childDirs.push(child);
          } else {
            fileCount += 1;
            if (typeof child.size === 'number' && Number.isFinite(child.size) && child.size >= 0) {
              bytes += child.size;
              if (liveAcc) {
                liveAcc.bytes += child.size;
              }
            } else {
              unknownFiles += 1;
              if (liveAcc) {
                liveAcc.unknownFiles += 1;
              }
            }
            if (liveAcc) {
              liveAcc.fileCount += 1;
            }
          }
        }

        if (liveAcc && fileCount > 0) {
          onProgressBytes?.({ ...liveAcc, pending: true });
        }

        // Recurse into subfolders bottom-up (polite concurrency of 2) so every subfolder stores its own total
        let cursor = 0;
        const workerCount = Math.min(2, childDirs.length);
        const runWorker = async () => {
          while (cursor < childDirs.length && !isStale()) {
            const idx = cursor;
            cursor += 1;
            const childDir = childDirs[idx];
            const childPath = buildSubPathForDirectory(activeConn, folderPath, childDir);
            const subResult = await computeNode(
              childPath,
              visited,
              counter,
              onProgressBytes,
              liveAcc
            );
            if (isStale()) return;
            subfolderCount += 1 + subResult.subfolderCount;
            if (liveAcc) {
              liveAcc.subfolderCount += 1;
            }
            bytes += subResult.bytes;
            fileCount += subResult.fileCount;
            unknownFiles += subResult.unknownFiles;
            if (subResult.error && !firstError) {
              firstError = subResult.error;
            }
          }
        };

        if (workerCount > 0) {
          await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
        }

        if (isStale()) {
          return { bytes, fileCount, subfolderCount, unknownFiles, error: firstError };
        }

        const result: RemoteFolderSizeInfo = {
          bytes,
          fileCount,
          subfolderCount,
          unknownFiles,
          error: firstError,
          pending: false,
        };
        patchSize(nodeKey, result);
        return result;
      };

      for (const rootFolder of foldersToMeasure) {
        if (isStale()) return;
        const rootPath = buildSubPathForDirectory(activeConn, subPath, rootFolder);
        const rootKey = makeRemoteFolderSizeKey(activeConn.id, rootPath);
        const liveAcc: RemoteFolderSizeInfo = {
          bytes: 0,
          fileCount: 0,
          subfolderCount: 0,
          unknownFiles: 0,
          pending: true,
        };
        patchSize(rootKey, liveAcc);

        let lastLiveEmit = 0;
        const onProgressBytes = (live: RemoteFolderSizeInfo) => {
          const now = Date.now();
          if (now - lastLiveEmit < 120) return;
          lastLiveEmit = now;
          patchSize(rootKey, live);
        };

        const result = await computeNode(
          rootPath,
          new Set<string>(),
          { dirs: 0 },
          onProgressBytes,
          liveAcc
        );

        if (isStale()) return;
        patchSize(rootKey, { ...result, pending: false });
        completedRoots += 1;
        if (result.error || result.unknownFiles > 0) {
          incompleteRoots += 1;
        }
      }

      if (isStale()) return;
      setCalculatingRemoteFolderSizes(false);
      if (!isAuto) {
        setStatusNote(
          incompleteRoots
            ? `Tailles calculées pour ${completedRoots} dossier(s) et leurs sous-dossiers; ${incompleteRoots} résultat(s) incomplet(s).`
            : `Tailles totales calculées pour ${completedRoots} dossier(s) et leurs sous-dossiers.`
        );
      }
    },
    [activeConn, fetchDirectoryItems, items, subPath, visibleItems]
  );

  useEffect(() => {
    if (supportsTransfer) {
      loadDirectory(subPath);
    } else {
      setLoading(false);
      setError(
        `Le protocole ${activeConn.protocol} (${formatConnectionAddress(activeConn)}) n'est pas encore pris en charge pour le transfert direct dans cette vue. Utilisez SMB (port 445), FTP (port 21), WebDAV (port 5005) ou Pivot Partage Wi-Fi (port 8765).`
      );
    }
  }, [activeConn, subPath, loadDirectory, supportsTransfer]);

  // Automatically calculate recursive total sizes for all folders & subfolders when a directory loads
  useEffect(() => {
    if (loading || error || !supportsTransfer || items.length === 0) return;
    const hasUnmeasuredDir = items.some((item) => {
      if (!item.isDirectory) return false;
      const folderPath = buildSubPathForDirectory(activeConn, subPath, item);
      const key = makeRemoteFolderSizeKey(activeConn.id, folderPath);
      return !remoteFolderSizesRef.current[key];
    });
    if (!hasUnmeasuredDir) return;

    const timer = window.setTimeout(() => {
      void handleCalculateRemoteFolderSizes({ auto: true });
    }, 150);

    return () => {
      window.clearTimeout(timer);
    };
  }, [activeConn, error, handleCalculateRemoteFolderSizes, items, loading, subPath, supportsTransfer]);

  const getPreviewCacheKey = useCallback(
    (conn: NetworkConnection, item: LanRemoteItem) =>
      `${conn.id}::${getRemoteItemKey(item)}::${item.size || 0}`,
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
      const connSnapshot = activeConn;
      const cacheKey = getPreviewCacheKey(connSnapshot, nextItem);

      previewWorkersActiveRef.current += 1;
      void (async () => {
        try {
          if (browseGenRef.current !== genSnapshot) return;
          const cached = getCachedRemoteThumbnailSync(cacheKey);
          if (cached) {
            setThumbs((prev) => ({ ...prev, [cacheKey]: cached }));
            return;
          }

          const { category, baseKind } = classifyRemoteItem(nextItem);
          const effectiveKind: FileKind =
            category === 'sheet' && /\.csv$/i.test(nextItem.name)
              ? 'document'
              : baseKind;

          const directStreamUrl = getRemoteDirectStreamUrl(connSnapshot, nextItem);

          if (effectiveKind === 'image' && connSnapshot.protocol === 'Wi-Fi (LAN)' && directStreamUrl) {
            const directThumb: ThumbnailData = { kind: 'image-url', url: directStreamUrl };
            setCachedRemoteThumbnail(cacheKey, directThumb);
            if (browseGenRef.current === genSnapshot) {
              setThumbs((prev) => ({ ...prev, [cacheKey]: directThumb }));
            }
            return;
          }

          if (effectiveKind === 'video' && directStreamUrl) {
            const vidThumb = await generateVideoThumbnailFromUrl(directStreamUrl, false);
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
              ? 45 * 1024 * 1024
              : effectiveKind === 'image'
              ? 30 * 1024 * 1024
              : effectiveKind === 'pdf'
              ? 25 * 1024 * 1024
              : effectiveKind === 'word'
              ? 12 * 1024 * 1024
              : 4 * 1024 * 1024;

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

          const { bytes, mimeType } = await downloadRemoteItemBytes(connSnapshot, nextItem);
          if (browseGenRef.current !== genSnapshot || bytes.byteLength === 0) return;

          const generated = await generateThumbnailFromBytes({
            name: nextItem.name,
            kind: effectiveKind,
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
          // Keep clean category icon fallback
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
  }, [activeConn, getPreviewCacheKey]);

  const requestItemPreview = useCallback(
    (item: LanRemoteItem) => {
      if (item.isDirectory || !supportsTransfer) return;
      const cacheKey = getPreviewCacheKey(activeConn, item);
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
    [activeConn, getPreviewCacheKey, pumpPreviewQueue, supportsTransfer]
  );

  // Reset queue & hydrate any cached thumbnails whenever directory items change
  useEffect(() => {
    previewQueueRef.current = [];
    previewSeenKeysRef.current = new Set();

    if (loading || error || items.length === 0 || !supportsTransfer) return;

    const hydrated: Record<string, ThumbnailData> = {};
    let hasHydrated = false;
    for (const item of items) {
      if (item.isDirectory) continue;
      const cacheKey = getPreviewCacheKey(activeConn, item);
      const cached = getCachedRemoteThumbnailSync(cacheKey);
      if (cached) {
        hydrated[cacheKey] = cached;
        hasHydrated = true;
      }
    }
    if (hasHydrated) {
      setThumbs((prev) => ({ ...prev, ...hydrated }));
    }

    const myGen = browseGenRef.current;
    let cancelled = false;
    const isCancelled = () => cancelled || browseGenRef.current !== myGen;
    const isFastHttp = activeConn.protocol === 'Wi-Fi (LAN)';

    const folderCandidates = isFastHttp
      ? items
          .filter((item) => {
            if (!item.isDirectory) return false;
            const key = `${activeConn.id}::${getRemoteItemKey(item)}`;
            return !folderPeeksRef.current[key];
          })
          .slice(0, 12)
      : [];

    if (folderCandidates.length === 0) return;

    const timer = window.setTimeout(async () => {
      for (const dirItem of folderCandidates) {
        if (isCancelled()) return;
        const key = `${activeConn.id}::${getRemoteItemKey(dirItem)}`;
        const dirPath = buildSubPathForDirectory(activeConn, subPath, dirItem);
        try {
          const res = await fetchDirectoryItems(activeConn, dirPath);
          if (isCancelled()) return;
          const children = res.items || [];
          const sampleKinds: RemoteVisualCategory[] = [];
          const distinctLabels: string[] = [];
          for (const child of children) {
            const { category } = classifyRemoteItem(child);
            if (sampleKinds.length < 4) sampleKinds.push(category);
            const word = formatCategoryWord(category);
            if (!distinctLabels.includes(word) && distinctLabels.length < 3) {
              distinctLabels.push(word);
            }
          }
          const count = children.length;
          const summaryText =
            count === 0
              ? 'Dossier vide'
              : `${count} élément${count > 1 ? 's' : ''}${
                  distinctLabels.length > 0 ? ` · ${distinctLabels.join(', ')}` : ''
                }`;
          setFolderPeeks((prev) => ({
            ...prev,
            [key]: { totalCount: count, sampleKinds, summaryText },
          }));
        } catch {
          // Ignore unreadable folders cleanly
        }
      }
    }, 100);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    activeConn,
    error,
    fetchDirectoryItems,
    getPreviewCacheKey,
    items,
    loading,
    subPath,
    supportsTransfer,
  ]);

  const handleSaveRename = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = draftName.trim();
    if (!trimmed) return;
    const updated: NetworkConnection = {
      ...activeConn,
      name: trimmed,
    };
    setActiveConn(updated);
    setEditingName(false);
    if (onUpdateConnection) {
      await onUpdateConnection(updated).catch(() => {});
    }
    setStatusNote(`Connexion renommée en « ${trimmed} ».`);
  };

  const handleApplyAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    const effectiveAnon = draftAnon || (!draftUser.trim() && !draftPass);
    setDraftAnon(effectiveAnon);
    const updated: NetworkConnection = {
      ...activeConn,
      anonymous: effectiveAnon,
      username: effectiveAnon ? 'anonymous' : draftUser.trim(),
      password: effectiveAnon ? undefined : draftPass || undefined,
      shareName:
        activeConn.protocol === 'SMB' && draftShare.trim()
          ? draftShare.trim()
          : undefined,
    };
    setActiveConn(updated);
    const nextPath =
      updated.protocol === 'SMB' && updated.shareName
        ? updated.shareName.replace(/^\/+|\/+$/g, '')
        : subPath;
    setSubPath(nextPath);
    if (onUpdateConnection) {
      await onUpdateConnection(updated).catch(() => {});
    }
    await loadDirectory(nextPath, updated, { clearSizes: true });
  };

  const handleToggleAnonymousQuick = async () => {
    const nextAnon = !draftAnon;
    setDraftAnon(nextAnon);
    const updated: NetworkConnection = {
      ...activeConn,
      anonymous: nextAnon,
      username: nextAnon ? 'anonymous' : draftUser.trim(),
      password: nextAnon ? undefined : draftPass || undefined,
    };
    setActiveConn(updated);
    if (onUpdateConnection) {
      await onUpdateConnection(updated).catch(() => {});
    }
    if (nextAnon || draftUser.trim()) {
      await loadDirectory(subPath, updated, { clearSizes: true });
    } else {
      setShowAuthBar(true);
    }
  };

  const toggleSelectRemoteItem = (item: LanRemoteItem) => {
    if (item.isShare) return;
    const key = getRemoteItemKey(item);
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const selectedItems = useMemo(
    () => items.filter((item) => selectedKeys.has(getRemoteItemKey(item))),
    [items, selectedKeys]
  );

  const handleOpenOrDownloadRemote = async (
    item: LanRemoteItem,
    preferEdit = false
  ) => {
    if (item.isDirectory) {
      setSubPath(buildSubPathForDirectory(activeConn, subPath, item));
      return;
    }

    const { category } = classifyRemoteItem(item);
    const directUrl = getRemoteDirectStreamUrl(activeConn, item);
    if (
      !preferEdit &&
      directUrl &&
      onPreviewRemoteFile &&
      (category === 'image' || category === 'video' || category === 'audio')
    ) {
      const extKind = detectKindFromFilename(item.name);
      const mimeType =
        extKind === 'image'
          ? 'image/jpeg'
          : extKind === 'video'
          ? 'video/mp4'
          : 'audio/mpeg';
      await onPreviewRemoteFile({
        connection: activeConn,
        subPath,
        item,
        previewUrl: directUrl,
        mimeType,
      });
      return;
    }

    setDownloadingName(item.name);
    setError(null);
    try {
      const { bytes, mimeType } = await downloadRemoteItemBytes(activeConn, item);
      if (onEditRemoteFile && (preferEdit || isRemoteItemEditableInApp(item))) {
        await onEditRemoteFile({
          connection: activeConn,
          subPath,
          item,
          bytes,
          mimeType,
        });
        return;
      }
      if (onPreviewRemoteFile) {
        await onPreviewRemoteFile({
          connection: activeConn,
          subPath,
          item,
          bytes,
          mimeType,
        });
        return;
      }
      await onImportRemoteFile(item.name, bytes, mimeType);
      onClose();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Erreur lors de la lecture à distance.'
      );
    } finally {
      setDownloadingName(null);
    }
  };

  const handleItemClick = async (item: LanRemoteItem) => {
    if (selectionMode) {
      if (item.isShare && item.isDirectory) {
        setSubPath(buildSubPathForDirectory(activeConn, subPath, item));
        return;
      }
      toggleSelectRemoteItem(item);
      return;
    }
    await handleOpenOrDownloadRemote(item, false);
  };

  const handleUploadFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const selected = e.target.files;
    if (!selected || selected.length === 0) return;
    setBusyMessage('Envoi vers le serveur...');
    setError(null);
    setStatusNote(null);
    try {
      let sent = 0;
      for (const file of Array.from(selected)) {
        const buf = new Uint8Array(await file.arrayBuffer());
        await uploadWifiLanFile(
          activeConn,
          subPath,
          file.name,
          buf,
          file.type || 'application/octet-stream'
        );
        sent += 1;
      }
      setStatusNote(
        `${sent} fichier${sent > 1 ? 's' : ''} ajouté${sent > 1 ? 's' : ''} sur ${activeConn.name}.`
      );
      await loadDirectory(subPath, undefined, { invalidatePath: subPath });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Envoi réseau échoué.');
    } finally {
      e.target.value = '';
      setBusyMessage(null);
    }
  };

  const handleCreateFolderSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newFolderName.trim();
    if (!clean) return;
    setBusyMessage(`Création du dossier « ${clean} »...`);
    setError(null);
    try {
      await createRemoteFolder(activeConn, subPath, clean);
      setNewFolderName('');
      setCreatingFolder(false);
      setStatusNote(`Dossier « ${clean} » créé sur le serveur.`);
      await loadDirectory(subPath, undefined, { invalidatePath: subPath });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Impossible de créer le dossier.');
    } finally {
      setBusyMessage(null);
    }
  };

  const handleConfirmRenameRemote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!renamingItem) return;
    const clean = renameDraft.trim();
    if (!clean || clean === renamingItem.name) {
      setRenamingItem(null);
      return;
    }
    setBusyMessage(`Renommage en « ${clean} »...`);
    setError(null);
    try {
      await renameRemoteItem(activeConn, renamingItem, clean);
      setRenamingItem(null);
      setStatusNote(`Renommé en « ${clean} ».`);
      await loadDirectory(subPath, undefined, { invalidatePath: subPath });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Renommage impossible.');
    } finally {
      setBusyMessage(null);
    }
  };

  const handleExecuteDelete = async () => {
    if (!deleteConfirmItems || deleteConfirmItems.length === 0) return;
    const targets = deleteConfirmItems;
    setDeleteConfirmItems(null);
    setBusyMessage(
      `Suppression de ${targets.length} élément${targets.length > 1 ? 's' : ''}...`
    );
    setError(null);
    try {
      let deletedCount = 0;
      for (const item of targets) {
        await deleteRemoteItem(activeConn, item);
        deletedCount += 1;
      }
      setSelectionMode(false);
      setSelectedKeys(new Set());
      setStatusNote(
        `${deletedCount} élément${deletedCount > 1 ? 's' : ''} effacé${deletedCount > 1 ? 's' : ''} du serveur.`
      );
      await loadDirectory(subPath, undefined, { invalidatePath: subPath });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Suppression impossible.');
    } finally {
      setBusyMessage(null);
    }
  };

  const handleConfirmTransferToMobile = async (
    destination: MoveDestination
  ): Promise<string | void> => {
    if (!mobileTransferState || mobileTransferState.items.length === 0) return;
    const { items: targets, deleteFromServer } = mobileTransferState;
    const currentConn = activeConn;
    const currentSubPath = subPath;
    setError(null);

    const effectiveDelete = destination.mode
      ? destination.mode === 'move'
      : deleteFromServer ||
        Boolean(
          (destination.kind === 'lan-server' ||
            destination.kind === 'cloud-account') &&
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
      targets.length === 1
        ? `${effectiveDelete ? 'Déplacement' : 'Copie'} de « ${targets[0].name} »`
        : `${effectiveDelete ? 'Déplacement' : 'Copie'} de ${targets.length} éléments`;

    if (destination.kind === 'lan-server' || destination.kind === 'cloud-account') {
      const { taskId } = startBackgroundTransfer({
        title: titleText,
        destinationLabel: destLabel,
        totalItems: Math.max(1, targets.length),
        run: async (reporter) => {
          const result = await transferBetweenServers({
            source: {
              kind: 'lan',
              connection: currentConn,
              items: targets,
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
                    onAccountRefreshed: onCloudAccountUpdated,
                  },
            deleteSource: effectiveDelete,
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
          setSelectedKeys(new Set());
          if (effectiveDelete) {
            void loadDirectory(currentSubPath, currentConn, { invalidatePath: currentSubPath });
          }
          const summary = `${result.transferredFiles} élément${
            result.transferredFiles > 1 ? 's' : ''
          } ${effectiveDelete ? 'déplacé' : 'transféré'}${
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
      totalItems: Math.max(1, targets.length),
      run: async (reporter) => {
        const countRemoteTree = async (
          item: LanRemoteItem,
          parentSub: string
        ): Promise<{ items: number; bytes: number }> => {
          if (!item.isDirectory) {
            return { items: 1, bytes: item.size || 0 };
          }
          const nextPath = buildSubPathForDirectory(currentConn, parentSub, item);
          const res = await fetchDirectoryItems(currentConn, nextPath).catch(() => ({
            items: [] as LanRemoteItem[],
          }));
          let itemsSum = 1;
          let bytesSum = 0;
          for (const child of res.items || []) {
            const sub = await countRemoteTree(child, nextPath);
            itemsSum += sub.items;
            bytesSum += sub.bytes;
          }
          return { items: itemsSum, bytes: bytesSum };
        };

        try {
          let totalCount = 0;
          let totalByteSize = 0;
          for (const t of targets) {
            const sub = await countRemoteTree(t, currentSubPath);
            totalCount += sub.items;
            totalByteSize += sub.bytes;
          }
          reporter.setTotals(Math.max(1, totalCount), totalByteSize);
        } catch {
          // Keep initial baseline
        }

        let transferredFiles = 0;

        const transferSingleRemoteFile = async (
          remoteFile: LanRemoteItem,
          dest: MoveDestination
        ) => {
          reporter.setCurrentItem(remoteFile.name);
          let byteCount = remoteFile.size || 0;
          if (Capacitor.isNativePlatform() && dest.kind === 'android-path') {
            await downloadRemoteToMobileFolder({
              connection: currentConn,
              item: remoteFile,
              targetDirPath: dest.dirPath,
            });
          } else {
            const { bytes, mimeType } = await downloadRemoteItemBytes(
              currentConn,
              remoteFile
            );
            byteCount = bytes.byteLength;
            await saveBytesToDestination({
              name: remoteFile.name,
              bytes,
              mimeType,
              destination: dest,
            });
          }
          transferredFiles += 1;
          reporter.advance({
            items: 1,
            bytes: byteCount,
            currentItemName: remoteFile.name,
          });
        };

        const transferFolderRecursive = async (
          folderItem: LanRemoteItem,
          folderPath: string,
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

          const res = await fetchDirectoryItems(currentConn, folderPath);
          for (const child of res.items || []) {
            if (child.isDirectory) {
              const subChildPath = buildSubPathForDirectory(
                currentConn,
                folderPath,
                child
              );
              await transferFolderRecursive(child, subChildPath, nextDest);
            } else {
              await transferSingleRemoteFile(child, nextDest);
            }
          }
          reporter.advance({
            items: 1,
            bytes: 0,
            currentItemName: folderItem.name,
          });
        };

        for (const target of targets) {
          if (target.isDirectory) {
            const dirPath = buildSubPathForDirectory(
              currentConn,
              currentSubPath,
              target
            );
            await transferFolderRecursive(target, dirPath, destination);
          } else {
            await transferSingleRemoteFile(target, destination);
          }
          if (effectiveDelete && !target.isShare) {
            await deleteRemoteItem(currentConn, target);
          }
        }

        if (onMobileFilesChanged) {
          await onMobileFilesChanged();
        }
        setSelectionMode(false);
        setSelectedKeys(new Set());
        if (effectiveDelete) {
          void loadDirectory(currentSubPath, currentConn, { invalidatePath: currentSubPath });
        }
        const summary = `${transferredFiles} fichier${
          transferredFiles > 1 ? 's' : ''
        } ${effectiveDelete ? 'déplacé' : 'enregistré'}${
          transferredFiles > 1 ? 's' : ''
        } vers « ${destLabel} ».`;
        setStatusNote(summary);
        return summary;
      },
    });
    return taskId;
  };

  const openServerMoveBrowser = async (targets: LanRemoteItem[]) => {
    const startPath = subPath;
    setServerMoveState({
      items: targets,
      targetSubPath: startPath,
      folders: items.filter((i) => i.isDirectory),
      loadingFolders: false,
    });
  };

  const loadServerMoveFolders = async (nextPath: string) => {
    setServerMoveState((prev) =>
      prev ? { ...prev, targetSubPath: nextPath, loadingFolders: true } : null
    );
    try {
      const res = await fetchDirectoryItems(activeConn, nextPath);
      const dirs = (res.items || [])
        .filter((i) => i.isDirectory)
        .sort((a, b) => a.name.localeCompare(b.name, 'fr'));
      setServerMoveState((prev) =>
        prev ? { ...prev, folders: dirs, loadingFolders: false } : null
      );
    } catch (err) {
      setServerMoveState(null);
      setError(
        err instanceof Error ? err.message : 'Impossible de parcourir ce dossier.'
      );
    }
  };

  const handleConfirmServerMove = async () => {
    if (!serverMoveState) return;
    const { items: targets, targetSubPath } = serverMoveState;
    setServerMoveState(null);
    setBusyMessage('Déplacement sur le serveur...');
    setError(null);
    try {
      for (const item of targets) {
        await moveRemoteItem(activeConn, item, targetSubPath);
      }
      setSelectionMode(false);
      setSelectedKeys(new Set());
      setStatusNote(
        `${targets.length} élément${targets.length > 1 ? 's' : ''} déplacé${targets.length > 1 ? 's' : ''} sur le serveur.`
      );
      await loadDirectory(subPath, undefined, { clearSizes: true });
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Déplacement sur le serveur refusé.'
      );
    } finally {
      setBusyMessage(null);
    }
  };

  const loadTransferDestinationFolders = async (
    dest: { kind: 'lan'; conn: NetworkConnection } | { kind: 'cloud'; account: CloudAccount },
    targetPath: string
  ) => {
    setTransferTarget(dest);
    setTransferTargetPath(targetPath);
    setLoadingTransferTargetFolders(true);
    try {
      if (dest.kind === 'lan') {
        const res = await fetchDirectoryItems(dest.conn, targetPath);
        setTransferTargetFolders(
          (res.items || [])
            .filter((i) => i.isDirectory)
            .sort((a, b) => a.name.localeCompare(b.name, 'fr'))
            .map((i) => ({
              name: i.name,
              path: buildSubPathForDirectory(dest.conn, targetPath, i),
            }))
        );
      } else {
        const list = await listCloudFolder(
          dest.account,
          targetPath,
          onCloudAccountUpdated
        );
        setTransferTargetFolders(
          list
            .filter((i) => i.isDirectory)
            .sort((a, b) => a.name.localeCompare(b.name, 'fr'))
            .map((i) => ({ name: i.name, path: i.path }))
        );
      }
    } catch {
      setTransferTargetFolders([]);
    } finally {
      setLoadingTransferTargetFolders(false);
    }
  };

  const handleConfirmServerToServerTransfer = async () => {
    if (!serverTransferState || !transferTarget) return;
    const { items: targets, deleteFromServer } = serverTransferState;
    const dest = transferTarget;
    const destPath = transferTargetPath;
    const currentConn = activeConn;
    const currentSubPath = subPath;
    setServerTransferState(null);
    setTransferTarget(null);
    setError(null);
    setStatusNote(null);

    const destName = dest.kind === 'lan' ? dest.conn.name : dest.account.name;
    startBackgroundTransfer({
      title:
        targets.length === 1
          ? `${deleteFromServer ? 'Déplacement' : 'Transfert'} de « ${targets[0].name} »`
          : `${deleteFromServer ? 'Déplacement' : 'Transfert'} de ${targets.length} éléments`,
      destinationLabel: destName,
      totalItems: Math.max(1, targets.length),
      run: async (reporter) => {
        const result = await transferBetweenServers({
          source: {
            kind: 'lan',
            connection: currentConn,
            items: targets,
          },
          destination:
            dest.kind === 'lan'
              ? { kind: 'lan', connection: dest.conn, subPath: destPath }
              : {
                  kind: 'cloud',
                  account: dest.account,
                  folderPathOrId: destPath,
                  onAccountRefreshed: onCloudAccountUpdated,
                },
          deleteSource: deleteFromServer,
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
        setSelectedKeys(new Set());
        if (deleteFromServer) {
          void loadDirectory(currentSubPath, currentConn, { invalidatePath: currentSubPath });
        }
        const summary = `${result.transferredFiles} élément${
          result.transferredFiles > 1 ? 's' : ''
        } ${deleteFromServer ? 'déplacé' : 'transféré'}${
          result.transferredFiles > 1 ? 's' : ''
        } vers ${destName}.`;
        setStatusNote(summary);
        return summary;
      },
    });
  };

  const handleSendChosenDesktopItems = async (
    itemsToSend: DesktopFsItem[],
    moveMode: boolean
  ) => {
    if (itemsToSend.length === 0) return;
    const currentConn = activeConn;
    const currentSubPath = subPath;
    setMobilePickerOpen(false);
    setError(null);
    startBackgroundTransfer({
      title:
        itemsToSend.length === 1
          ? `${moveMode ? 'Déplacement' : 'Envoi'} de « ${itemsToSend[0].name} »`
          : `${moveMode ? 'Déplacement' : 'Envoi'} de ${itemsToSend.length} éléments PC`,
      destinationLabel: currentConn.name,
      totalItems: Math.max(1, itemsToSend.length),
      run: async (reporter) => {
        const res = await transferDesktopItemsToServer({
          items: itemsToSend,
          connection: currentConn,
          subPath: currentSubPath,
          moveMode,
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
        void loadDirectory(currentSubPath, currentConn, { invalidatePath: currentSubPath });
        const summary = `${res.transferredFiles} élément${
          res.transferredFiles > 1 ? 's' : ''
        } ${moveMode ? 'déplacé' : 'ajouté'}${
          res.transferredFiles > 1 ? 's' : ''
        } vers ${currentConn.name}.`;
        setStatusNote(summary);
        return summary;
      },
    });
  };

  const handleSendChosenMobileEntries = async (
    chosen: FileEntry[],
    moveMode: boolean
  ) => {
    if (chosen.length === 0) return;
    const currentConn = activeConn;
    const currentSubPath = subPath;
    const filesSnapshot = [...allMobileFiles];
    setMobilePickerOpen(false);
    setError(null);

    startBackgroundTransfer({
      title:
        chosen.length === 1
          ? `${moveMode ? 'Déplacement' : 'Envoi'} de « ${chosen[0].name} »`
          : `${moveMode ? 'Déplacement' : 'Envoi'} de ${chosen.length} éléments`,
      destinationLabel: currentConn.name,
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

        const sendMobileEntryRecursive = async (
          entry: FileEntry,
          targetSubPath: string
        ) => {
          if (entry.kind === 'folder') {
            reporter.setCurrentItem(entry.name);
            const nextRemoteSub = await ensureLanFolderPath(
              currentConn,
              targetSubPath,
              entry.name
            );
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
                await sendMobileEntryRecursive(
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
                  nextRemoteSub
                );
              }
              for (const f of listing.files || []) {
                await sendMobileEntryRecursive(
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
                  nextRemoteSub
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
                await sendMobileEntryRecursive(child, nextRemoteSub);
              }
              pivotSentIds.push(entry.id);
            }
            sent += 1;
            reporter.advance({ items: 1, bytes: 0, currentItemName: entry.name });
            return;
          }

          reporter.setCurrentItem(entry.name);
          await transferDeviceEntryToServer({
            entry,
            connection: currentConn,
            subPath: targetSubPath,
          });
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
            bytes: entry.size || 0,
            currentItemName: entry.name,
          });
        };

        for (const entry of chosen) {
          await sendMobileEntryRecursive(entry, currentSubPath);
        }

        if (moveMode && pivotSentIds.length > 0) {
          await permanentlyDeleteMultipleFiles(pivotSentIds, { syncToDevice: true });
          if (onMobileFilesChanged) {
            await onMobileFilesChanged();
          }
        } else if (moveMode && onMobileFilesChanged) {
          await onMobileFilesChanged();
        }
        void loadDirectory(currentSubPath, currentConn, { invalidatePath: currentSubPath });
        const summary = `${sent} élément${sent > 1 ? 's' : ''} ${
          moveMode ? 'déplacé' : 'ajouté'
        }${sent > 1 ? 's' : ''} vers ${currentConn.name}.`;
        setStatusNote(summary);
        return summary;
      },
    });
  };

  const pseudoFileEntriesForMoveModal = useMemo<FileEntry[]>(() => {
    if (!mobileTransferState) return [];
    const now = Date.now();
    return mobileTransferState.items.map((item, idx) => ({
      id: `remote-${idx}-${item.name}`,
      name: item.name,
      parentId: null,
      kind: item.isDirectory ? 'folder' : detectKindFromFilename(item.name),
      size: item.size || 0,
      mimeType: 'application/octet-stream',
      createdAt: now,
      modifiedAt: now,
      trashed: false,
    }));
  }, [mobileTransferState]);

  const handleExternalDropOnServer = async (
    e: React.DragEvent,
    targetSubPath: string
  ) => {
    e.preventDefault();
    e.stopPropagation();
    setExternalDropTarget(null);
    if (!supportsTransfer) return;
    if (activeConn.protocol === 'SMB' && !targetSubPath.trim()) {
      setError('Déposez dans un partage SMB ou ouvrez un dossier partagé.');
      return;
    }
    const drop = await extractExternalDropPayload(e.dataTransfer);
    if (!drop) return;
    const currentConn = activeConn;
    const activeViewSubPath = subPath;
    setError(null);
    setStatusNote(null);
    dropExternalToLanServer({
      drop,
      connection: currentConn,
      targetSubPath,
      onComplete: (summary) => {
        setStatusNote(summary);
        void loadDirectory(activeViewSubPath, currentConn, { clearSizes: true });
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
      <div className="w-full sm:max-w-2xl bg-white rounded-t-3xl sm:rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh] relative">
        {/* Top Header */}
        <div className="flex items-center justify-between px-4 sm:px-5 py-3.5 border-b border-slate-100 gap-2">
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            <Wifi className="w-5 h-5 text-sky-600 shrink-0" />
            <div className="min-w-0 flex-1">
              {editingName ? (
                <form onSubmit={handleSaveRename} className="flex items-center gap-1.5">
                  <input
                    type="text"
                    autoFocus
                    value={draftName}
                    onChange={(e) => setDraftName(e.target.value)}
                    placeholder="Nom de l'appareil"
                    className="flex-1 min-w-0 h-8 px-2.5 rounded-lg border border-sky-300 text-sm font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-sky-500"
                  />
                  <button
                    type="submit"
                    aria-label="Enregistrer le nom"
                    className="w-8 h-8 rounded-lg bg-sky-600 text-white flex items-center justify-center hover:bg-sky-700 shrink-0"
                  >
                    <Check className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setDraftName(activeConn.name);
                      setEditingName(false);
                    }}
                    aria-label="Annuler le renommage"
                    className="w-8 h-8 rounded-lg bg-slate-100 text-slate-600 flex items-center justify-center hover:bg-slate-200 shrink-0"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </form>
              ) : (
                <div className="flex items-center gap-1.5 min-w-0">
                  <h2 className="text-base font-semibold text-slate-900 truncate">
                    {activeConn.name}
                  </h2>
                  <button
                    type="button"
                    onClick={() => {
                      setDraftName(activeConn.name);
                      setEditingName(true);
                    }}
                    aria-label="Modifier le nom"
                    title="Modifier le nom"
                    className="w-7 h-7 rounded-lg text-slate-400 hover:text-sky-700 hover:bg-sky-50 flex items-center justify-center shrink-0"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
              <p className="text-xs font-mono text-slate-500 truncate">
                {formatConnectionAddress(activeConn, subPath)}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {supportsTransfer && (
              <button
                type="button"
                onClick={() => setShowAuthBar((v) => !v)}
                title="Connexion anonyme ou identifiants"
                className={`h-9 px-2.5 rounded-xl border text-xs font-semibold flex items-center gap-1.5 transition-colors ${
                  showAuthBar
                    ? 'bg-sky-50 border-sky-300 text-sky-800'
                    : draftAnon
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                    : 'bg-slate-50 border-slate-200 text-slate-700'
                }`}
              >
                {draftAnon ? (
                  <UserCheck className="w-3.5 h-3.5" />
                ) : (
                  <KeyRound className="w-3.5 h-3.5" />
                )}
                <span className="hidden sm:inline">
                  {draftAnon ? 'Anonyme' : 'Compte'}
                </span>
              </button>
            )}
            <button
              type="button"
              onClick={() => void loadDirectory(subPath, undefined, { clearSizes: true })}
              aria-label="Actualiser"
              className="min-w-[38px] min-h-[38px] flex items-center justify-center rounded-xl text-slate-600 hover:bg-slate-100"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Fermer"
              className="min-w-[38px] min-h-[38px] -mr-1.5 flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Inline Anonymous / Credentials / SMB Share Bar */}
        {showAuthBar && supportsTransfer && (
          <form
            onSubmit={handleApplyAuth}
            className="px-4 py-3 bg-slate-50 border-b border-slate-200 space-y-2.5"
          >
            <div className="flex items-center justify-between gap-2">
              <label className="flex items-center gap-2 text-xs font-semibold text-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={draftAnon}
                  onChange={(e) => setDraftAnon(e.target.checked)}
                  className="w-4 h-4 accent-sky-600 rounded"
                />
                Connexion anonyme (sans identifiant)
              </label>
              <button
                type="button"
                onClick={handleToggleAnonymousQuick}
                className="text-[11px] font-semibold text-sky-700 hover:underline"
              >
                {draftAnon ? 'Passer avec compte' : 'Essayer en anonyme'}
              </button>
            </div>

            {!draftAnon && (
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  value={draftUser}
                  onChange={(e) => setDraftUser(e.target.value)}
                  placeholder="Identifiant (ex : user)"
                  className="h-9 px-3 rounded-lg border border-slate-300 bg-white text-xs focus:outline-none focus:ring-2 focus:ring-sky-500"
                />
                <input
                  type="password"
                  value={draftPass}
                  onChange={(e) => setDraftPass(e.target.value)}
                  placeholder="Mot de passe"
                  className="h-9 px-3 rounded-lg border border-slate-300 bg-white text-xs focus:outline-none focus:ring-2 focus:ring-sky-500"
                />
              </div>
            )}

            <div className="flex items-center gap-2">
              {activeConn.protocol === 'SMB' && (
                <input
                  type="text"
                  value={draftShare}
                  onChange={(e) => setDraftShare(e.target.value)}
                  placeholder="Partage SMB (optionnel, ex : Public)"
                  className="flex-1 h-9 px-3 rounded-lg border border-slate-300 bg-white text-xs focus:outline-none focus:ring-2 focus:ring-sky-500"
                />
              )}
              <button
                type="submit"
                className="h-9 px-3.5 rounded-lg bg-sky-600 text-white hover:bg-sky-700 text-xs font-semibold ml-auto"
              >
                Appliquer
              </button>
            </div>
          </form>
        )}

        {/* Server Action Toolbar: Add / New Folder / Select / View */}
        {supportsTransfer && (
          <div className="px-4 py-2.5 bg-slate-50/70 border-b border-slate-100 flex flex-wrap items-center gap-2">
            {canWriteIntoCurrentPath && (
              <>
                <button
                  type="button"
                  disabled={Boolean(busyMessage)}
                  onClick={() => setMobilePickerOpen(true)}
                  className="h-8 px-2.5 rounded-lg bg-sky-600 text-white hover:bg-sky-700 text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50"
                >
                  {isElectronDesktop() ? (
                    <Folder className="w-3.5 h-3.5" />
                  ) : (
                    <Smartphone className="w-3.5 h-3.5" />
                  )}
                  {isElectronDesktop() ? 'Ajouter depuis PC' : 'Ajouter du mobile'}
                </button>
                <button
                  type="button"
                  disabled={Boolean(busyMessage)}
                  onClick={() => uploadInputRef.current?.click()}
                  className="h-8 px-2.5 rounded-lg bg-white border border-slate-200 text-slate-700 hover:bg-slate-100 text-xs font-medium flex items-center gap-1.5 disabled:opacity-50"
                >
                  <Upload className="w-3.5 h-3.5" />
                  Fichier...
                </button>
              </>
            )}

            {supportsFolderAndMove && canWriteIntoCurrentPath && (
              <button
                type="button"
                disabled={Boolean(busyMessage)}
                onClick={() => {
                  setCreatingFolder((v) => !v);
                  setNewFolderName('');
                }}
                className="h-8 px-2.5 rounded-lg bg-white border border-slate-200 text-slate-700 hover:bg-slate-100 text-xs font-medium flex items-center gap-1.5 disabled:opacity-50"
              >
                <FolderPlus className="w-3.5 h-3.5 text-amber-600" />
                Dossier
              </button>
            )}

            {visibleItems.some((item) => item.isDirectory) && (
              <button
                type="button"
                disabled={loading || Boolean(busyMessage)}
                onClick={() => {
                  if (calculatingRemoteFolderSizes) {
                    handleStopRemoteFolderSizes();
                  } else {
                    void handleCalculateRemoteFolderSizes({ force: true });
                  }
                }}
                title={
                  calculatingRemoteFolderSizes
                    ? 'Arrêter le calcul automatique des tailles'
                    : 'Recalculer la taille totale de chaque dossier et sous-dossier'
                }
                className={`h-8 px-2.5 rounded-lg border text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50 ${
                  calculatingRemoteFolderSizes
                    ? 'bg-amber-50 border-amber-200 text-amber-800 hover:bg-amber-100'
                    : 'bg-sky-50 border-sky-200 text-sky-800 hover:bg-sky-100'
                }`}
              >
                <Calculator
                  className={`w-3.5 h-3.5 ${
                    calculatingRemoteFolderSizes ? 'animate-pulse' : ''
                  }`}
                />
                {calculatingRemoteFolderSizes ? 'Arrêter calcul' : 'Recalculer tailles'}
              </button>
            )}

            {items.some((i) => !i.isShare) && (
              <button
                type="button"
                onClick={() => {
                  if (selectionMode) {
                    setSelectionMode(false);
                    setSelectedKeys(new Set());
                  } else {
                    setSelectionMode(true);
                  }
                }}
                className={`h-8 px-2.5 rounded-lg border text-xs font-semibold flex items-center gap-1.5 ml-auto ${
                  selectionMode
                    ? 'bg-slate-900 border-slate-900 text-white'
                    : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100'
                }`}
              >
                <CheckSquare className="w-3.5 h-3.5" />
                {selectionMode ? 'Terminer' : 'Sélectionner'}
              </button>
            )}
          </div>
        )}

        <div className="px-4 py-2.5 border-b border-slate-100 bg-white">
          <label className="relative block">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 pointer-events-none" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Rechercher dans ce dossier réseau…"
              aria-label="Rechercher dans le dossier réseau"
              className="w-full h-10 pl-9 pr-10 rounded-xl border border-slate-200 bg-slate-50 text-sm text-slate-800 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-sky-500/30 focus:border-sky-400"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Effacer la recherche"
                className="absolute right-2 top-1/2 -translate-y-1/2 w-7 h-7 rounded-lg flex items-center justify-center text-slate-500 hover:bg-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </label>
        </div>

        {/* Inline New Folder Bar */}
        {creatingFolder && (
          <form
            onSubmit={handleCreateFolderSubmit}
            className="px-4 py-2.5 bg-amber-50/60 border-b border-amber-200 flex items-center gap-2"
          >
            <input
              type="text"
              autoFocus
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              placeholder="Nom du nouveau dossier sur le serveur"
              className="flex-1 h-9 px-3 rounded-lg border border-amber-300 bg-white text-xs focus:outline-none focus:ring-2 focus:ring-amber-500"
            />
            <button
              type="submit"
              disabled={!newFolderName.trim() || Boolean(busyMessage)}
              className="h-9 px-3 rounded-lg bg-amber-600 text-white hover:bg-amber-700 text-xs font-semibold disabled:opacity-50"
            >
              Créer
            </button>
            <button
              type="button"
              onClick={() => setCreatingFolder(false)}
              className="h-9 px-2.5 rounded-lg bg-white border border-slate-200 text-xs text-slate-600"
            >
              Annuler
            </button>
          </form>
        )}

        {/* Inline Rename Remote Item Bar */}
        {renamingItem && (
          <form
            onSubmit={handleConfirmRenameRemote}
            className="px-4 py-2.5 bg-sky-50 border-b border-sky-200 flex items-center gap-2"
          >
            <Pencil className="w-4 h-4 text-sky-600 shrink-0" />
            <input
              type="text"
              autoFocus
              value={renameDraft}
              onChange={(e) => setRenameDraft(e.target.value)}
              placeholder="Nouveau nom"
              className="flex-1 h-9 px-3 rounded-lg border border-sky-300 bg-white text-xs focus:outline-none focus:ring-2 focus:ring-sky-500"
            />
            <button
              type="submit"
              disabled={!renameDraft.trim() || Boolean(busyMessage)}
              className="h-9 px-3 rounded-lg bg-sky-600 text-white hover:bg-sky-700 text-xs font-semibold disabled:opacity-50"
            >
              Renommer
            </button>
            <button
              type="button"
              onClick={() => setRenamingItem(null)}
              className="h-9 px-2.5 rounded-lg bg-white border border-slate-200 text-xs text-slate-600"
            >
              Annuler
            </button>
          </form>
        )}

        <div
          onDragOver={(e) => {
            if (!canWriteIntoCurrentPath || !isExternalFileDrag(e, false)) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = 'copy';
            if (externalDropTarget !== 'lan-current') {
              setExternalDropTarget('lan-current');
            }
          }}
          onDragLeave={(e) => {
            if (
              externalDropTarget === 'lan-current' &&
              !e.currentTarget.contains(e.relatedTarget as Node | null)
            ) {
              setExternalDropTarget(null);
            }
          }}
          onDrop={(e) => {
            if (!canWriteIntoCurrentPath || !isExternalFileDrag(e, false)) return;
            void handleExternalDropOnServer(e, subPath);
          }}
          className={`p-4 overflow-y-auto flex-1 min-h-[260px] space-y-3 transition-colors ${
            externalDropTarget === 'lan-current' ? 'bg-sky-50/60 ring-2 ring-inset ring-sky-400' : ''
          }`}
        >
          {/* Navigation & View switcher row */}
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0 flex-wrap">
              {subPath ? (
                <button
                  type="button"
                  onClick={() => {
                    const parts = subPath.split('/').filter(Boolean);
                    parts.pop();
                    setSubPath(parts.join('/'));
                  }}
                  onDragOver={(e) => {
                    if (!supportsTransfer || !isExternalFileDrag(e, false)) return;
                    const parts = subPath.split('/').filter(Boolean);
                    parts.pop();
                    const parentSub = parts.join('/');
                    if (activeConn.protocol === 'SMB' && !parentSub) return;
                    e.preventDefault();
                    e.stopPropagation();
                    e.dataTransfer.dropEffect = 'copy';
                    setExternalDropTarget('lan-parent');
                  }}
                  onDragLeave={(e) => {
                    if (
                      externalDropTarget === 'lan-parent' &&
                      !e.currentTarget.contains(e.relatedTarget as Node | null)
                    ) {
                      setExternalDropTarget(null);
                    }
                  }}
                  onDrop={(e) => {
                    if (!supportsTransfer || !isExternalFileDrag(e, false)) return;
                    const parts = subPath.split('/').filter(Boolean);
                    parts.pop();
                    const parentSub = parts.join('/');
                    if (activeConn.protocol === 'SMB' && !parentSub) return;
                    void handleExternalDropOnServer(e, parentSub);
                  }}
                  className={`h-9 px-3 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-colors shrink-0 ${
                    externalDropTarget === 'lan-parent'
                      ? 'bg-sky-600 text-white'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  Dossier parent
                </button>
              ) : (
                <span className="text-xs font-medium text-slate-500">
                  {visibleItems.length}
                  {searchQuery.trim() && ` / ${items.length}`} élément
                  {visibleItems.length > 1 ? 's' : ''}
                </span>
              )}
              {!loading && !error && visibleItems.length > 0 && (
                <span
                  className="text-xs font-semibold text-sky-800 bg-sky-50 border border-sky-200/80 rounded-lg px-2 py-1 tabular-nums inline-flex items-center gap-1.5"
                  title={`${formatSizeMbAndGb(currentFolderTotalInfo.bytes)} · ${currentFolderTotalInfo.bytes.toLocaleString('fr-FR')} octets${
                    currentFolderTotalInfo.totalFolders > 0
                      ? ` · ${currentFolderTotalInfo.measuredFolders}/${currentFolderTotalInfo.totalFolders} dossier(s) mesuré(s)`
                      : ''
                  }`}
                >
                  {calculatingRemoteFolderSizes && (
                    <RefreshCw className="w-3 h-3 animate-spin text-sky-600 shrink-0" />
                  )}
                  Total :{' '}
                  {currentFolderTotalInfo.hasError || currentFolderTotalInfo.unknownFiles > 0
                    ? '≥ '
                    : ''}
                  {formatSizeMbAndGb(currentFolderTotalInfo.bytes)}
                  {!currentFolderTotalInfo.complete && currentFolderTotalInfo.totalFolders > 0 && (
                    <span className="text-[10px] font-medium text-sky-600">
                      ({currentFolderTotalInfo.measuredFolders}/{currentFolderTotalInfo.totalFolders})
                    </span>
                  )}
                </span>
              )}
            </div>

            <div className="inline-flex items-center bg-slate-100 rounded-xl p-1 shrink-0">
              <button
                type="button"
                onClick={() => setBrowserViewMode('grid')}
                className={`h-7 px-2.5 rounded-lg text-xs font-medium flex items-center gap-1 transition-all ${
                  browserViewMode === 'grid'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Grid2x2 className="w-3.5 h-3.5" />
                Icônes
              </button>
              <button
                type="button"
                onClick={() => setBrowserViewMode('list')}
                className={`h-7 px-2.5 rounded-lg text-xs font-medium flex items-center gap-1 transition-all ${
                  browserViewMode === 'list'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <List className="w-3.5 h-3.5" />
                Liste
              </button>
            </div>
          </div>

          {busyMessage && (
            <div className="p-3 rounded-xl bg-sky-50 border border-sky-200 text-xs text-sky-900 font-medium flex items-center gap-2">
              <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" />
              {busyMessage}
            </div>
          )}

          {statusNote && (
            <div
              className={`p-3 rounded-xl border text-xs font-medium ${
                statusNote.includes('incomplet')
                  ? 'bg-amber-50 border-amber-200 text-amber-900'
                  : 'bg-emerald-50 border-emerald-200 text-emerald-800'
              }`}
            >
              {statusNote}
            </div>
          )}

          {warningNote && !error && (
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
              {warningNote}
            </div>
          )}

          {loading ? (
            <div className="py-12 text-center text-sm text-slate-500">
              Connexion à {activeConn.protocol} en cours...
            </div>
          ) : error ? (
            <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-xs sm:text-sm text-amber-900 space-y-2.5">
              <p className="font-semibold">
                {activeConn.protocol === 'SMB'
                  ? 'Connexion SMB'
                  : 'Partage local détecté'}
              </p>
              <p>{error}</p>
              {activeConn.protocol === 'SMB' && showAuthBar && (
                <div className="p-3 rounded-lg bg-white/80 border border-amber-200/80 text-xs text-slate-700 space-y-1.5">
                  <p className="font-semibold text-slate-900">
                    Aucun mot de passe créé sur cet appareil ?
                  </p>
                  <p>
                    Par défaut, Windows 10/11 bloque l&apos;accès réseau sans mot de passe même si aucun code n&apos;a été configuré :
                  </p>
                  <ul className="list-disc pl-4 space-y-0.5 text-[11px] text-slate-600">
                    <li>
                      <span className="font-medium text-slate-800">Option sans mot de passe (Windows) :</span>{' '}
                      Paramètres → Réseau et Internet → Paramètres réseau avancés → Paramètres de partage avancés → Tous les réseaux → Désactivez{' '}
                      <span className="font-medium text-slate-800">« Partage protégé par mot de passe »</span>, puis autorisez « Tout le monde » dans Propriétés du dossier → Partage.
                    </li>
                    <li>
                      <span className="font-medium text-slate-800">Option avec session :</span>{' '}
                      Saisissez le nom d&apos;utilisateur et le mot de passe du compte Windows/Mac (pas le code PIN Windows).
                    </li>
                  </ul>
                </div>
              )}
              {supportsTransfer && (
                <div className="flex flex-wrap gap-2 pt-1">
                  {(!draftAnon || activeConn.protocol === 'SMB') && (
                    <button
                      type="button"
                      onClick={() => {
                        if (draftAnon) {
                          void loadDirectory(subPath);
                        } else {
                          void handleToggleAnonymousQuick();
                        }
                      }}
                      className="h-8 px-3 rounded-lg bg-white border border-amber-300 text-amber-950 text-xs font-semibold hover:bg-amber-100"
                    >
                      {draftAnon
                        ? 'Réessayer sans mot de passe'
                        : 'Essayer en mode anonyme'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setShowAuthBar(true)}
                    className="h-8 px-3 rounded-lg bg-amber-900 text-white text-xs font-semibold hover:bg-amber-950"
                  >
                    {activeConn.protocol === 'SMB'
                      ? 'Partage / Identifiants'
                      : 'Identifiants'}
                  </button>
                </div>
              )}
            </div>
          ) : visibleItems.length === 0 ? (
            <div className="py-12 text-center text-sm text-slate-500">
              {items.length > 0
                ? `Aucun élément ne correspond à « ${searchQuery} » dans ce dossier.`
                : activeConn.protocol === 'SMB' && !subPath
                ? 'Aucun partage détecté automatiquement.'
                : 'Dossier vide. Utilisez « Ajouter du mobile » ou « Dossier » pour ajouter du contenu.'}
            </div>
          ) : browserViewMode === 'grid' ? (
            <div className="grid grid-cols-3 sm:grid-cols-4 gap-2.5 pb-4">
              {visibleItems.map((item) => {
                const itemKey = getRemoteItemKey(item);
                const peekKey = `${activeConn.id}::${itemKey}`;
                const folderPath = item.isDirectory
                  ? buildSubPathForDirectory(activeConn, subPath, item)
                  : '';
                const sizeKey = item.isDirectory
                  ? makeRemoteFolderSizeKey(activeConn.id, folderPath)
                  : '';
                const previewKey = getPreviewCacheKey(activeConn, item);
                const peek = folderPeeks[peekKey];
                const measuredSize = item.isDirectory ? remoteFolderSizes[sizeKey] : undefined;
                const thumb = thumbs[previewKey] || getCachedRemoteThumbnailSync(previewKey);
                const isDownloading = downloadingName === item.name;
                const isSelected = selectedKeys.has(itemKey);
                const dirDropKey = `lan-dir::${itemKey}`;
                const canDropDir = item.isDirectory && supportsTransfer;
                const isDirDropOver = canDropDir && externalDropTarget === dirDropKey;
                return (
                  <div
                    key={`${item.url}-${item.name}`}
                    onDragOver={(e) => {
                      if (!canDropDir || !isExternalFileDrag(e, false)) return;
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
                      if (!canDropDir || !isExternalFileDrag(e, false)) return;
                      const nextSub = buildSubPathForDirectory(activeConn, subPath, item);
                      void handleExternalDropOnServer(e, nextSub);
                    }}
                    className={`group relative rounded-xl border bg-white transition-all flex flex-col overflow-hidden ${
                      isDirDropOver
                        ? 'border-sky-600 ring-2 ring-sky-500 bg-sky-50'
                        : isSelected
                        ? 'border-sky-500 ring-2 ring-sky-500/30 bg-sky-50/30'
                        : 'border-slate-200/80 hover:border-sky-300 hover:shadow-sm'
                    }`}
                  >
                    {selectionMode && !item.isShare && (
                      <button
                        type="button"
                        onClick={() => toggleSelectRemoteItem(item)}
                        aria-label={isSelected ? 'Désélectionner' : 'Sélectionner'}
                        className="absolute top-2 left-2 z-10 w-6 h-6 rounded-md bg-white/95 shadow-sm border border-slate-200 flex items-center justify-center"
                      >
                        {isSelected ? (
                          <CheckSquare className="w-3.5 h-3.5 text-sky-600" />
                        ) : (
                          <Square className="w-3.5 h-3.5 text-slate-400" />
                        )}
                      </button>
                    )}

                    {!selectionMode && !item.isShare && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setActionSheetItem(item);
                        }}
                        aria-label={`Actions pour ${item.name}`}
                        className="absolute top-1.5 right-1.5 z-10 w-7 h-7 rounded-lg bg-white/90 hover:bg-white shadow-xs border border-slate-200/80 flex items-center justify-center text-slate-600"
                      >
                        <MoreVertical className="w-3.5 h-3.5" />
                      </button>
                    )}

                    <button
                      type="button"
                      disabled={isDownloading}
                      onClick={() => void handleItemClick(item)}
                      className="p-2 text-left flex flex-col gap-1.5 flex-1 min-w-0"
                    >
                      <RemoteItemIcon
                        item={item}
                        variant="grid"
                        thumb={thumb}
                        folderPeek={peek}
                        onRequestPreview={requestItemPreview}
                      />
                      <div className="min-w-0 px-0.5">
                        <p className="text-xs font-medium text-slate-900 truncate">
                          {item.name}
                        </p>
                        <p
                          className={`text-[10px] truncate mt-0.5 tabular-nums flex items-center gap-1 ${
                            item.isDirectory && measuredSize && !measuredSize.pending && !measuredSize.unknownFiles && !measuredSize.error
                              ? 'text-sky-800 font-semibold'
                              : item.isDirectory && measuredSize?.pending
                              ? 'text-sky-600 font-medium'
                              : 'text-slate-500'
                          }`}
                          title={
                            item.isDirectory && measuredSize
                              ? `${formatSizeMbAndGb(measuredSize.bytes)} · ${measuredSize.bytes.toLocaleString('fr-FR')} octets · ${formatFolderCountSummary(measuredSize)}${
                                  measuredSize.unknownFiles
                                    ? ` · ${measuredSize.unknownFiles} fichier(s) sans taille`
                                    : ''
                                }${measuredSize.error ? ` · ${measuredSize.error}` : ''}`
                              : item.size !== undefined
                              ? `${formatSizeMbAndGb(item.size)} · ${item.size.toLocaleString('fr-FR')} octets`
                              : undefined
                          }
                        >
                          {isDownloading
                            ? 'Transfert...'
                            : item.isDirectory
                            ? measuredSize
                              ? measuredSize.pending
                                ? (
                                    <>
                                      <RefreshCw className="w-2.5 h-2.5 animate-spin shrink-0" />
                                      <span>
                                        {measuredSize.bytes > 0
                                          ? `Calcul… ${formatSizeCompactMbGb(measuredSize.bytes)}`
                                          : 'Calcul…'}
                                      </span>
                                    </>
                                  )
                                : `${measuredSize.error ? 'Partiel · ' : ''}${
                                    measuredSize.unknownFiles ? '≥ ' : ''
                                  }${formatSizeCompactMbGb(measuredSize.bytes)}`
                              : peek?.summaryText ||
                                (item.isShare ? 'Partage réseau SMB' : 'Dossier')
                            : item.size !== undefined
                            ? formatSizeCompactMbGb(item.size)
                            : 'Fichier réseau'}
                        </p>
                      </div>
                    </button>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="divide-y divide-slate-100 border border-slate-100 rounded-xl overflow-hidden mb-4">
              {visibleItems.map((item) => {
                const itemKey = getRemoteItemKey(item);
                const peekKey = `${activeConn.id}::${itemKey}`;
                const folderPath = item.isDirectory
                  ? buildSubPathForDirectory(activeConn, subPath, item)
                  : '';
                const sizeKey = item.isDirectory
                  ? makeRemoteFolderSizeKey(activeConn.id, folderPath)
                  : '';
                const previewKey = getPreviewCacheKey(activeConn, item);
                const peek = folderPeeks[peekKey];
                const measuredSize = item.isDirectory ? remoteFolderSizes[sizeKey] : undefined;
                const thumb = thumbs[previewKey] || getCachedRemoteThumbnailSync(previewKey);
                const isSelected = selectedKeys.has(itemKey);
                const dirDropKey = `lan-dir::${itemKey}`;
                const canDropDir = item.isDirectory && supportsTransfer;
                const isDirDropOver = canDropDir && externalDropTarget === dirDropKey;
                return (
                  <div
                    key={`${item.url}-${item.name}`}
                    onDragOver={(e) => {
                      if (!canDropDir || !isExternalFileDrag(e, false)) return;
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
                      if (!canDropDir || !isExternalFileDrag(e, false)) return;
                      const nextSub = buildSubPathForDirectory(activeConn, subPath, item);
                      void handleExternalDropOnServer(e, nextSub);
                    }}
                    className={`flex items-center justify-between gap-2 px-3 py-2.5 transition-colors ${
                      isDirDropOver
                        ? 'bg-sky-100/90 ring-2 ring-inset ring-sky-500'
                        : isSelected
                        ? 'bg-sky-50/70'
                        : 'hover:bg-slate-50'
                    }`}
                  >
                    {selectionMode && !item.isShare && (
                      <button
                        type="button"
                        onClick={() => toggleSelectRemoteItem(item)}
                        aria-label={isSelected ? 'Désélectionner' : 'Sélectionner'}
                        className="w-8 h-8 flex items-center justify-center rounded-lg text-sky-600 shrink-0"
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
                      disabled={downloadingName === item.name}
                      onClick={() => void handleItemClick(item)}
                      className="flex items-center gap-3 min-w-0 flex-1 text-left"
                    >
                      <RemoteItemIcon
                        item={item}
                        variant="list"
                        thumb={thumb}
                        folderPeek={peek}
                        onRequestPreview={requestItemPreview}
                      />
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-medium text-slate-900 truncate">
                          {item.name}
                        </p>
                        <p className="text-xs truncate text-slate-500 tabular-nums">
                          {downloadingName === item.name
                            ? 'Transfert...'
                            : item.isDirectory
                            ? measuredSize
                              ? measuredSize.pending
                                ? `${formatFolderCountSummary(measuredSize) || 'Dossier réseau'} · Calcul…`
                                : formatFolderCountSummary(measuredSize) ||
                                  (item.isShare ? 'Partage réseau SMB' : 'Dossier réseau')
                              : peek?.summaryText ||
                                (item.isShare ? 'Partage réseau SMB' : 'Dossier réseau')
                            : item.size !== undefined
                            ? formatSizeMbAndGb(item.size)
                            : 'Fichier réseau'}
                        </p>
                      </div>
                      {item.isDirectory && downloadingName !== item.name && (
                        <span
                          className={`shrink-0 px-2 py-1 rounded-lg text-xs tabular-nums inline-flex items-center gap-1 whitespace-nowrap ${
                            measuredSize && !measuredSize.pending
                              ? measuredSize.error || measuredSize.unknownFiles > 0
                                ? 'bg-amber-50 text-amber-800 font-semibold border border-amber-200/70'
                                : 'bg-sky-50 text-sky-800 font-semibold border border-sky-200/70'
                              : measuredSize?.pending
                              ? 'bg-slate-50 text-sky-600 font-medium'
                              : 'text-slate-400 font-medium'
                          }`}
                          title={
                            measuredSize
                              ? `${formatSizeMbAndGb(measuredSize.bytes)} · ${measuredSize.bytes.toLocaleString('fr-FR')} octets${
                                  measuredSize.unknownFiles
                                    ? ` · ${measuredSize.unknownFiles} fichier(s) sans taille`
                                    : ''
                                }${measuredSize.error ? ` · ${measuredSize.error}` : ''}`
                              : 'Calcul en attente'
                          }
                        >
                          {measuredSize ? (
                            measuredSize.pending ? (
                              <>
                                <RefreshCw className="w-3 h-3 animate-spin shrink-0" />
                                <span>
                                  {measuredSize.bytes > 0
                                    ? formatSizeCompactMbGb(measuredSize.bytes)
                                    : 'Calcul…'}
                                </span>
                              </>
                            ) : (
                              <>
                                {measuredSize.error
                                  ? 'Partiel · '
                                  : measuredSize.unknownFiles > 0
                                  ? '≥ '
                                  : ''}
                                <span className="sm:hidden">
                                  {formatSizeCompactMbGb(measuredSize.bytes)}
                                </span>
                                <span className="hidden sm:inline">
                                  {formatSizeMbAndGb(measuredSize.bytes)}
                                </span>
                              </>
                            )
                          ) : (
                            '—'
                          )}
                        </span>
                      )}
                    </button>

                    {!selectionMode && !item.isShare && (
                      <div className="flex items-center gap-1 shrink-0">
                        {!item.isDirectory && (
                          <button
                            type="button"
                            onClick={() =>
                              setMobileTransferState({
                                items: [item],
                                deleteFromServer: false,
                              })
                            }
                            title="Enregistrer sur le mobile"
                            aria-label="Enregistrer sur le mobile"
                            className="w-8 h-8 rounded-lg text-sky-600 hover:bg-sky-50 flex items-center justify-center"
                          >
                            <Download className="w-4 h-4" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setActionSheetItem(item)}
                          title="Actions"
                          aria-label={`Actions pour ${item.name}`}
                          className="w-8 h-8 rounded-lg text-slate-500 hover:bg-slate-100 flex items-center justify-center"
                        >
                          <MoreVertical className="w-4 h-4" />
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Multi-selection Bottom Action Bar */}
        {selectionMode && selectedItems.length > 0 && (
          <div className="p-3 sm:px-4 sm:py-3 bg-slate-900 text-white border-t border-slate-800 space-y-2.5">
            <div className="flex items-center justify-between gap-2 pb-2 border-b border-white/10">
              <span className="text-xs sm:text-sm font-semibold tabular-nums truncate">
                {selectedItems.length} sélectionné{selectedItems.length > 1 ? 's' : ''}
              </span>
              <button
                type="button"
                onClick={() => {
                  setSelectionMode(false);
                  setSelectedKeys(new Set());
                }}
                className="h-8 px-3 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-medium whitespace-nowrap shrink-0 transition-colors"
              >
                Annuler
              </button>
            </div>
            <div className="grid grid-cols-3 gap-2 w-full">
              <button
                type="button"
                onClick={() =>
                  setDestinationPickerState({
                    items: selectedItems,
                    mode: 'copy',
                  })
                }
                className="h-10 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs sm:text-sm font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors"
              >
                <Copy className="w-4 h-4 shrink-0" />
                <span>Copier</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  setDestinationPickerState({
                    items: selectedItems,
                    mode: 'move',
                  })
                }
                className="h-10 px-3 rounded-xl bg-sky-600 hover:bg-sky-500 text-xs sm:text-sm font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors"
              >
                <FolderInput className="w-4 h-4 shrink-0" />
                <span>Déplacer</span>
              </button>
              <button
                type="button"
                onClick={() => setDeleteConfirmItems(selectedItems)}
                className="h-10 px-3 rounded-xl bg-rose-600 hover:bg-rose-500 text-xs sm:text-sm font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors"
              >
                <Trash2 className="w-4 h-4 shrink-0" />
                <span>Supprimer</span>
              </button>
            </div>
          </div>
        )}

        {/* Per-Item Bottom Action Sheet */}
        {actionSheetItem && (
          <div
            className="absolute inset-0 z-30 bg-slate-950/45 backdrop-blur-[1px] flex items-end justify-center"
            onClick={() => setActionSheetItem(null)}
          >
            <div
              className="w-full bg-white rounded-t-3xl shadow-2xl p-4 space-y-2 border-t border-slate-100"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between pb-2 border-b border-slate-100">
                <p className="text-sm font-semibold text-slate-900 truncate pr-2">
                  {actionSheetItem.name}
                </p>
                <button
                  type="button"
                  onClick={() => setActionSheetItem(null)}
                  className="w-8 h-8 rounded-lg text-slate-500 hover:bg-slate-100 flex items-center justify-center"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="grid grid-cols-1 gap-1.5">
                {!actionSheetItem.isDirectory && isRemoteItemEditableInApp(actionSheetItem) && (
                  <button
                    type="button"
                    onClick={() => {
                      const target = actionSheetItem;
                      setActionSheetItem(null);
                      void handleOpenOrDownloadRemote(target, true);
                    }}
                    className="w-full h-11 px-3.5 rounded-xl bg-sky-50 text-sky-800 hover:bg-sky-100 text-sm font-semibold flex items-center gap-2.5"
                  >
                    <Pencil className="w-4 h-4" />
                    Modifier le document (enregistrer sur le serveur)
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    const target = actionSheetItem;
                    setActionSheetItem(null);
                    setDestinationPickerState({ items: [target], mode: 'copy' });
                  }}
                  className="w-full h-11 px-3.5 rounded-xl bg-slate-50 text-slate-900 hover:bg-slate-100 text-sm font-medium flex items-center gap-2.5"
                >
                  <Copy className="w-4 h-4 text-emerald-600" />
                  Copier
                </button>

                <button
                  type="button"
                  onClick={() => {
                    const target = actionSheetItem;
                    setActionSheetItem(null);
                    setDestinationPickerState({ items: [target], mode: 'move' });
                  }}
                  className="w-full h-11 px-3.5 rounded-xl bg-slate-50 text-slate-900 hover:bg-slate-100 text-sm font-medium flex items-center gap-2.5"
                >
                  <FolderInput className="w-4 h-4 text-sky-600" />
                  Déplacer
                </button>

                {supportsFolderAndMove && (
                  <button
                    type="button"
                    onClick={() => {
                      const target = actionSheetItem;
                      setActionSheetItem(null);
                      setRenamingItem(target);
                      setRenameDraft(target.name);
                    }}
                    className="w-full h-11 px-3.5 rounded-xl bg-slate-50 text-slate-900 hover:bg-slate-100 text-sm font-medium flex items-center gap-2.5"
                  >
                    <Pencil className="w-4 h-4 text-slate-600" />
                    Renommer
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    const target = actionSheetItem;
                    setActionSheetItem(null);
                    setDeleteConfirmItems([target]);
                  }}
                  className="w-full h-11 px-3.5 rounded-xl bg-rose-50 text-rose-700 hover:bg-rose-100 text-sm font-semibold flex items-center gap-2.5"
                >
                  <Trash2 className="w-4 h-4" />
                  Supprimer
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Unified Destination Picker (Mobile / Dossier serveur / Autre serveur ou Cloud) */}
        {destinationPickerState && (
          <div
            className="absolute inset-0 z-40 bg-slate-950/50 backdrop-blur-[1px] flex items-end justify-center"
            onClick={() => setDestinationPickerState(null)}
          >
            <div
              className="w-full bg-white rounded-t-3xl shadow-2xl p-4 pb-6 space-y-2.5 border-t border-slate-100"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between pb-2 border-b border-slate-100">
                <div className="min-w-0 pr-2">
                  <p className="text-sm font-semibold text-slate-900">
                    {destinationPickerState.mode === 'copy' ? 'Copier vers…' : 'Déplacer vers…'}
                  </p>
                  <p className="text-xs text-slate-500 truncate">
                    {destinationPickerState.items.length === 1
                      ? destinationPickerState.items[0].name
                      : `${destinationPickerState.items.length} éléments sélectionnés`}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setDestinationPickerState(null)}
                  className="w-8 h-8 rounded-lg text-slate-500 hover:bg-slate-100 flex items-center justify-center shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="grid grid-cols-1 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const { items, mode } = destinationPickerState;
                    setDestinationPickerState(null);
                    setMobileTransferState({ items, deleteFromServer: mode === 'move' });
                  }}
                  className="w-full px-3.5 py-3 rounded-xl bg-slate-50 hover:bg-slate-100 text-left flex items-center justify-between gap-3 transition-colors"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-9 h-9 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
                      <Smartphone className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-slate-900">Mobile / Dossier local</p>
                      <p className="text-xs text-slate-500 truncate">
                        Choisir un dossier sur l’appareil
                      </p>
                    </div>
                  </div>
                  <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                </button>

                {destinationPickerState.mode === 'move' && supportsFolderAndMove && (
                  <button
                    type="button"
                    onClick={() => {
                      const { items } = destinationPickerState;
                      setDestinationPickerState(null);
                      void openServerMoveBrowser(items);
                    }}
                    className="w-full px-3.5 py-3 rounded-xl bg-slate-50 hover:bg-slate-100 text-left flex items-center justify-between gap-3 transition-colors"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-9 h-9 rounded-xl bg-amber-100 text-amber-700 flex items-center justify-center shrink-0">
                        <Folder className="w-4 h-4" />
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-slate-900">
                          Dossier sur {activeConn.name}
                        </p>
                        <p className="text-xs text-slate-500 truncate">
                          Choisir un autre dossier de ce serveur
                        </p>
                      </div>
                    </div>
                    <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    const { items, mode } = destinationPickerState;
                    setDestinationPickerState(null);
                    setServerTransferState({ items, deleteFromServer: mode === 'move' });
                    setTransferTarget(null);
                    setTransferTargetPath('');
                  }}
                  className="w-full px-3.5 py-3 rounded-xl bg-slate-50 hover:bg-slate-100 text-left flex items-center justify-between gap-3 transition-colors"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-9 h-9 rounded-xl bg-indigo-100 text-indigo-700 flex items-center justify-center shrink-0">
                      <Server className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-slate-900">
                        Serveur / Cloud
                      </p>
                      <p className="text-xs text-slate-500 truncate">
                        Choisir un serveur LAN, NAS ou Cloud
                      </p>
                    </div>
                  </div>
                  <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                </button>
              </div>
            </div>
          </div>
        )}

        {/* In-App Delete Confirmation Overlay */}
        {deleteConfirmItems && deleteConfirmItems.length > 0 && (
          <div className="absolute inset-0 z-40 bg-slate-950/55 backdrop-blur-xs flex items-center justify-center p-4">
            <div className="w-full max-w-sm bg-white rounded-2xl shadow-2xl p-5 space-y-4">
              <div className="space-y-1.5">
                <h3 className="text-base font-semibold text-slate-900">
                  Effacer sur {activeConn.name} ?
                </h3>
                <p className="text-xs text-slate-600">
                  {deleteConfirmItems.length === 1
                    ? `« ${deleteConfirmItems[0].name} » sera supprimé définitivement du serveur.`
                    : `${deleteConfirmItems.length} éléments seront supprimés définitivement du serveur.`}
                </p>
              </div>
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setDeleteConfirmItems(null)}
                  className="flex-1 h-10 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Annuler
                </button>
                <button
                  type="button"
                  onClick={() => void handleExecuteDelete()}
                  className="flex-1 h-10 rounded-xl bg-rose-600 text-white text-xs font-semibold hover:bg-rose-700"
                >
                  Effacer
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Move to Another Folder on Server Overlay */}
        {serverMoveState && (
          <div className="absolute inset-0 z-40 bg-slate-950/55 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
            <div className="w-full sm:max-w-md bg-white rounded-t-3xl sm:rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[82vh]">
              <div className="flex items-center justify-between px-4 py-3.5 border-b border-slate-100">
                <div className="min-w-0">
                  <h3 className="text-sm font-semibold text-slate-900 truncate">
                    Déplacer sur {activeConn.name}
                  </h3>
                  <p className="text-xs font-mono text-slate-500 truncate">
                    /{serverMoveState.targetSubPath || '(racine)'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setServerMoveState(null)}
                  className="w-8 h-8 rounded-lg text-slate-500 hover:bg-slate-100 flex items-center justify-center"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-3 overflow-y-auto flex-1 space-y-2">
                {serverMoveState.targetSubPath && (
                  <button
                    type="button"
                    onClick={() => {
                      const parts = serverMoveState.targetSubPath.split('/').filter(Boolean);
                      parts.pop();
                      void loadServerMoveFolders(parts.join('/'));
                    }}
                    className="h-9 px-3 rounded-lg bg-slate-100 text-slate-700 text-xs font-medium flex items-center gap-1.5"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    Dossier parent
                  </button>
                )}

                {serverMoveState.loadingFolders ? (
                  <p className="py-8 text-center text-xs text-slate-500">
                    Chargement des dossiers...
                  </p>
                ) : serverMoveState.folders.length === 0 ? (
                  <p className="py-8 text-center text-xs text-slate-500">
                    Aucun sous-dossier ici. Déplacez dans ce dossier.
                  </p>
                ) : (
                  <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
                    {serverMoveState.folders
                      .filter(
                        (dir) =>
                          !serverMoveState.items.some(
                            (moving) =>
                              getRemoteItemKey(moving) === getRemoteItemKey(dir)
                          )
                      )
                      .map((dir) => (
                        <button
                          key={getRemoteItemKey(dir)}
                          type="button"
                          onClick={() =>
                            void loadServerMoveFolders(
                              buildSubPathForDirectory(
                                activeConn,
                                serverMoveState.targetSubPath,
                                dir
                              )
                            )
                          }
                          className="w-full flex items-center justify-between gap-2 px-3.5 py-2.5 hover:bg-slate-50 text-left"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <Folder className="w-4 h-4 text-amber-500 shrink-0" />
                            <span className="text-sm font-medium text-slate-900 truncate">
                              {dir.name}
                            </span>
                          </div>
                          <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                        </button>
                      ))}
                  </div>
                )}
              </div>

              <div className="px-4 py-3 border-t border-slate-100 flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setServerMoveState(null)}
                  className="h-10 px-4 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700"
                >
                  Annuler
                </button>
                <button
                  type="button"
                  onClick={() => void handleConfirmServerMove()}
                  className="flex-1 h-10 px-4 rounded-xl bg-sky-600 text-white hover:bg-sky-700 text-xs font-semibold"
                >
                  Déplacer ici
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Pick Existing PC Folders/Files or Pivot Library Files to Add/Move to Server */}
        {mobilePickerOpen && (
          <DeviceSourcePickerModal
            targetLabel={activeConn.name}
            allMobileFiles={allMobileFiles}
            onClose={() => setMobilePickerOpen(false)}
            onConfirmDesktopItems={handleSendChosenDesktopItems}
            onConfirmMobileEntries={handleSendChosenMobileEntries}
            onOpenSystemFilePicker={() => uploadInputRef.current?.click()}
          />
        )}

        {/* Server-to-Server / Server-to-Cloud Transfer Destination Overlay */}
        {serverTransferState && (
          <div className="absolute inset-0 z-40 bg-slate-950/55 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
            <div className="w-full sm:max-w-md bg-white rounded-t-3xl sm:rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[85vh]">
              <div className="flex items-center justify-between px-4 py-3.5 border-b border-slate-100">
                <div className="min-w-0">
                  <h3 className="text-sm font-semibold text-slate-900 truncate">
                    {transferTarget
                      ? `Destination : ${
                          transferTarget.kind === 'lan'
                            ? transferTarget.conn.name
                            : transferTarget.account.name
                        }`
                      : `Transférer ${serverTransferState.items.length} élément${
                          serverTransferState.items.length > 1 ? 's' : ''
                        }`}
                  </h3>
                  <p className="text-xs text-slate-500 truncate">
                    {transferTarget
                      ? `Dossier : /${transferTargetPath || '(racine)'}`
                      : 'Transfert direct serveur à serveur sans limite'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setServerTransferState(null);
                    setTransferTarget(null);
                  }}
                  className="w-8 h-8 rounded-lg text-slate-500 hover:bg-slate-100 flex items-center justify-center"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-3.5 overflow-y-auto flex-1 space-y-2.5">
                {!transferTarget ? (
                  (() => {
                    const readyDiscovered: NetworkConnection[] = discoveredLanHosts
                      .filter(
                        (item) =>
                          item.shareAvailable !== false &&
                          item.host.toLowerCase() !== activeConn.host.toLowerCase() &&
                          !allConnections.some(
                            (n) =>
                              n.host.toLowerCase() === item.host.toLowerCase() &&
                              n.port === item.port
                          )
                      )
                      .map((item): NetworkConnection => ({
                        id: `discovered-${item.id}`,
                        name: item.name,
                        protocol: item.protocol,
                        host: item.host,
                        port: item.port,
                        username: 'anonymous',
                        anonymous: true,
                        connected: true,
                        lastSyncedAt: Date.now(),
                      }));
                    const targetLanList = [
                      ...readyDiscovered,
                      ...allConnections.filter((c) => c.id !== activeConn.id),
                    ];
                    if (targetLanList.length === 0 && cloudAccounts.length === 0) {
                      return (
                        <p className="py-8 text-center text-xs text-slate-500">
                          Ajoutez un autre appareil réseau (SMB / FTP / Wi-Fi / WebDAV) ou ouvrez Pivot sur votre mobile sur le même Wi-Fi pour transférer directement.
                        </p>
                      );
                    }
                    return (
                      <div className="space-y-2">
                        {targetLanList.map((conn) => (
                          <button
                            key={conn.id}
                            type="button"
                            onClick={() =>
                              void loadTransferDestinationFolders(
                                { kind: 'lan', conn },
                                conn.protocol === 'SMB' && conn.shareName
                                  ? conn.shareName.replace(/^\/+|\/+$/g, '')
                                  : ''
                              )
                            }
                            className="w-full p-3 rounded-xl border border-slate-200 hover:border-sky-300 hover:bg-sky-50/40 flex items-center justify-between gap-2.5 text-left"
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <div className="w-8 h-8 rounded-lg bg-sky-100 text-sky-700 flex items-center justify-center shrink-0">
                                {conn.protocol === 'Wi-Fi (LAN)' ? (
                                  <Wifi className="w-4 h-4" />
                                ) : (
                                  <Server className="w-4 h-4" />
                                )}
                              </div>
                              <div className="min-w-0">
                                <p className="text-xs sm:text-sm font-semibold text-slate-900 truncate">
                                  {conn.name}
                                </p>
                                <p className="text-[11px] font-mono text-slate-500 truncate">
                                  {conn.protocol} · {conn.host}:{conn.port}
                                </p>
                              </div>
                            </div>
                            <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                          </button>
                        ))}

                        {cloudAccounts.map((acc) => {
                          const accMeta = getCloudProviderMeta(acc.provider);
                          return (
                            <button
                              key={acc.id}
                              type="button"
                              onClick={() =>
                                void loadTransferDestinationFolders(
                                  { kind: 'cloud', account: acc },
                                  ''
                                )
                              }
                              className="w-full p-3 rounded-xl border border-slate-200 hover:border-indigo-300 hover:bg-indigo-50/40 flex items-center justify-between gap-2.5 text-left"
                            >
                              <div className="flex items-center gap-2.5 min-w-0">
                                <div
                                  className="w-8 h-8 rounded-lg text-white flex items-center justify-center shrink-0"
                                  style={{ backgroundColor: accMeta.color }}
                                >
                                  <Cloud className="w-4 h-4" />
                                </div>
                                <div className="min-w-0">
                                  <p className="text-xs sm:text-sm font-semibold text-slate-900 truncate">
                                    {acc.name}
                                  </p>
                                  <p className="text-[11px] text-slate-500 truncate">
                                    {accMeta.label}
                                  </p>
                                </div>
                              </div>
                              <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                            </button>
                          );
                        })}
                      </div>
                    );
                  })()
                ) : (
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => setTransferTarget(null)}
                        className="h-8 px-2.5 rounded-lg bg-slate-100 text-slate-700 text-xs font-medium"
                      >
                        ← Changer de serveur
                      </button>
                      {transferTargetPath && (
                        <button
                          type="button"
                          onClick={() => {
                            const parts = transferTargetPath.split('/').filter(Boolean);
                            parts.pop();
                            void loadTransferDestinationFolders(
                              transferTarget,
                              parts.join('/')
                            );
                          }}
                          className="h-8 px-2.5 rounded-lg bg-slate-100 text-slate-700 text-xs font-medium"
                        >
                          Dossier parent
                        </button>
                      )}
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          setServerTransferState((prev) =>
                            prev ? { ...prev, deleteFromServer: false } : null
                          )
                        }
                        className={`h-9 px-3 rounded-xl text-xs font-semibold border flex items-center justify-center gap-1.5 transition-colors ${
                          !serverTransferState.deleteFromServer
                            ? 'bg-emerald-600 text-white border-emerald-600'
                            : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        <Copy className="w-3.5 h-3.5" />
                        Copier (garder)
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setServerTransferState((prev) =>
                            prev ? { ...prev, deleteFromServer: true } : null
                          )
                        }
                        className={`h-9 px-3 rounded-xl text-xs font-semibold border flex items-center justify-center gap-1.5 transition-colors ${
                          serverTransferState.deleteFromServer
                            ? 'bg-sky-600 text-white border-sky-600'
                            : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        <FolderInput className="w-3.5 h-3.5" />
                        Déplacer (suppr.)
                      </button>
                    </div>

                    {loadingTransferTargetFolders ? (
                      <p className="py-8 text-center text-xs text-slate-500">
                        Lecture des dossiers...
                      </p>
                    ) : transferTargetFolders.length === 0 ? (
                      <p className="py-8 text-center text-xs text-slate-500">
                        Aucun sous-dossier ici. Transférez directement dans ce dossier.
                      </p>
                    ) : (
                      <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
                        {transferTargetFolders.map((dir) => (
                          <button
                            key={dir.path}
                            type="button"
                            onClick={() =>
                              void loadTransferDestinationFolders(transferTarget, dir.path)
                            }
                            className="w-full flex items-center justify-between gap-2 px-3 py-2.5 hover:bg-slate-50 text-left"
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <Folder className="w-4 h-4 text-amber-500 shrink-0" />
                              <span className="text-xs sm:text-sm font-medium text-slate-900 truncate">
                                {dir.name}
                              </span>
                            </div>
                            <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {transferTarget && (
                <div className="px-4 py-3 border-t border-slate-100 flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      setServerTransferState(null);
                      setTransferTarget(null);
                    }}
                    className="h-10 px-4 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700"
                  >
                    Annuler
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleConfirmServerToServerTransfer()}
                    className={`flex-1 h-10 px-4 rounded-xl text-white text-xs font-semibold ${
                      serverTransferState.deleteFromServer
                        ? 'bg-sky-600 hover:bg-sky-700'
                        : 'bg-emerald-600 hover:bg-emerald-700'
                    }`}
                  >
                    {serverTransferState.deleteFromServer
                      ? 'Déplacer ici'
                      : 'Copier ici'}
                  </button>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Choose Destination Folder on Mobile, Pivot, or Registered Server */}
      {mobileTransferState && (
        <MoveFilesModal
          itemsToMove={pseudoFileEntriesForMoveModal}
          allFiles={allMobileFiles}
          networks={allConnections}
          discoveredLanHosts={discoveredLanHosts}
          lanScanning={lanScanning}
          onRefreshLanDiscovery={onRefreshLanDiscovery}
          cloudAccounts={cloudAccounts}
          excludeServerId={activeConn.id}
          onCloudAccountUpdated={onCloudAccountUpdated}
          defaultDeleteSource={mobileTransferState.deleteFromServer}
          defaultMode={mobileTransferState.deleteFromServer ? 'move' : 'copy'}
          onClose={() => setMobileTransferState(null)}
          onConfirmMove={handleConfirmTransferToMobile}
          onRequestAllFilesAccess={onRequestAllFilesAccess}
          onFolderCreated={onMobileFilesChanged}
          confirmVerb={
            mobileTransferState.deleteFromServer ? 'Déplacer' : 'Copier'
          }
          customSubtitle={
            mobileTransferState.deleteFromServer
              ? 'Déplace vers le mobile, Pivot ou un autre serveur puis supprime la copie ici'
              : 'Copie vers le mobile, Pivot ou un autre serveur enregistré'
          }
        />
      )}
    </div>
  );
};
