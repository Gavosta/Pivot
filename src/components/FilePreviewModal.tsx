import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  Check,
  Code2,
  Copy,
  Crop,
  Download,
  ExternalLink,
  Eye,
  FileCode,
  FileText,
  Globe,
  Magnet,
  Package,
  Pencil,
  RotateCcw,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import type { FileEntry } from '../types/files';
import {
  detectKindFromFilename,
  formatBytes,
  formatDateRelative,
  getNativeMediaUrl,
} from '../services/fileStore';
import {
  detectExternalOpenCapabilities,
  type ExternalOpenPlatformInfo,
  openFileWithExternalProgram,
} from '../services/deviceSyncService';
import {
  isTorrentFilename,
  parseTorrentMetadata,
  type TorrentMetadata,
} from '../services/torrentUtils';
import { extractZipArchive, type ZipFileEntry } from '../services/zipExtractor';
import {
  CROP_ASPECT_PRESETS,
  CropOverlay,
  type CropRect,
  FULL_CROP,
  computePresetCrop,
  isFullCrop,
} from './CropOverlay';
import { VideoCropEditor } from './VideoCropEditor';
import { VideoPlayerModal } from './VideoPlayerModal';

const MAX_TEXT_PREVIEW_BYTES = 2 * 1024 * 1024;

interface FilePreviewModalProps {
  entry: FileEntry;
  bytes: Uint8Array;
  previewUrl?: string;
  onClose: () => void;
  onDownload: (entry: FileEntry, bytes: Uint8Array) => void;
  onSaveBytes?: (id: string, newBytes: Uint8Array) => Promise<void>;
  onDelete?: () => Promise<void> | void;
}

interface ImageStroke {
  points: Array<{ x: number; y: number }>;
  color: string;
  width: number;
  opacity: number;
}

function getEditableImageMime(entry: FileEntry): string | null {
  if (entry.mimeType === 'image/jpeg' || /\.(jpe?g)$/i.test(entry.name)) return 'image/jpeg';
  if (entry.mimeType === 'image/png' || /\.png$/i.test(entry.name)) return 'image/png';
  if (entry.mimeType === 'image/webp' || /\.webp$/i.test(entry.name)) return 'image/webp';
  return null;
}

function isLikelyBinaryBytes(bytes: Uint8Array): boolean {
  if (bytes.byteLength === 0) return false;
  const sampleLen = Math.min(bytes.byteLength, 4096);
  let suspicious = 0;
  for (let i = 0; i < sampleLen; i += 1) {
    const b = bytes[i];
    if (b === 0) return true;
    if (b < 32 && b !== 9 && b !== 10 && b !== 13 && b !== 12) {
      suspicious += 1;
    }
  }
  return suspicious / sampleLen > 0.12;
}

function formatHexPreview(bytes: Uint8Array, maxBytes = 8192): string {
  const len = Math.min(bytes.byteLength, maxBytes);
  const lines: string[] = [];
  for (let offset = 0; offset < len; offset += 16) {
    const hexParts: string[] = [];
    let ascii = '';
    for (let i = 0; i < 16; i += 1) {
      if (offset + i < len) {
        const b = bytes[offset + i];
        hexParts.push(b.toString(16).padStart(2, '0'));
        ascii += b >= 32 && b <= 126 ? String.fromCharCode(b) : '.';
      } else {
        hexParts.push('  ');
        ascii += ' ';
      }
    }
    lines.push(
      `${offset.toString(16).padStart(8, '0')}  ${hexParts.slice(0, 8).join(' ')}  ${hexParts
        .slice(8)
        .join(' ')}  |${ascii}|`
    );
  }
  return lines.join('\n');
}

export const FilePreviewModal: React.FC<FilePreviewModalProps> = ({
  entry,
  bytes,
  previewUrl,
  onClose,
  onDownload,
  onSaveBytes,
  onDelete,
}) => {
  const [objectUrl, setObjectUrl] = useState<string>('');
  const [textContent, setTextContent] = useState<string>('');
  const [isBinaryDocument, setIsBinaryDocument] = useState(false);
  const [richPreviewMode, setRichPreviewMode] = useState<'rendered' | 'source'>('rendered');
  const [savingText, setSavingText] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [textEditMode, setTextEditMode] = useState(false);
  const [imageEditMode, setImageEditMode] = useState(false);
  const [imageTool, setImageTool] = useState<'draw' | 'crop'>('draw');
  const [imageCrop, setImageCrop] = useState<CropRect>({ ...FULL_CROP });
  const [imageCropRatio, setImageCropRatio] = useState<number | null>(null);
  const [imageDims, setImageDims] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const [imageHasAppliedCrop, setImageHasAppliedCrop] = useState(false);
  const [videoEditMode, setVideoEditMode] = useState(false);
  const [imageEditError, setImageEditError] = useState<string | null>(null);
  const [savingImage, setSavingImage] = useState(false);
  const [imageCanvasReady, setImageCanvasReady] = useState(false);
  const [imageStrokes, setImageStrokes] = useState<ImageStroke[]>([]);
  const [penColor, setPenColor] = useState('#ef4444');
  const [penWidth, setPenWidth] = useState(6);
  const [penOpacity, setPenOpacity] = useState(90);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [textTruncated, setTextTruncated] = useState(false);
  const [imagePreviewError, setImagePreviewError] = useState(false);
  const [audioPreviewError, setAudioPreviewError] = useState(false);
  const imageCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const sourceImageRef = useRef<HTMLImageElement | null>(null);
  const originalSourceImageRef = useRef<HTMLImageElement | null>(null);
  const activeImageStrokeRef = useRef<ImageStroke | null>(null);
  const imageStrokesRef = useRef<ImageStroke[]>([]);

  // Archive / APK in-app inspector
  const [zipEntries, setZipEntries] = useState<ZipFileEntry[] | null>(null);
  const [zipError, setZipError] = useState<string | null>(null);
  const [zipLoading, setZipLoading] = useState(false);
  const [selectedZipChild, setSelectedZipChild] = useState<ZipFileEntry | null>(null);
  const [zipChildUrl, setZipChildUrl] = useState<string>('');

  // Torrent inspector & external launcher
  const [torrentMeta, setTorrentMeta] = useState<TorrentMetadata | null>(null);
  const [torrentLoading, setTorrentLoading] = useState(false);
  const [torrentShowHex, setTorrentShowHex] = useState(false);
  const [torrentShowTrackers, setTorrentShowTrackers] = useState(false);
  const [torrentActionMsg, setTorrentActionMsg] = useState<string | null>(null);
  const [torrentActionErr, setTorrentActionErr] = useState<string | null>(null);
  const [torrentLaunching, setTorrentLaunching] = useState(false);
  const [copiedField, setCopiedField] = useState<'magnet' | 'hash' | null>(null);
  const [openCapabilities, setOpenCapabilities] = useState<ExternalOpenPlatformInfo>({
    androidNative: false,
    desktopBridge: false,
    desktopPlatform: 'web',
  });

  const lowerName = entry.name.toLowerCase();
  const isTorrentFile = isTorrentFilename(entry.name, entry.mimeType);
  const isHtmlOrSvg =
    lowerName.endsWith('.html') ||
    lowerName.endsWith('.htm') ||
    lowerName.endsWith('.svg');
  const isZipLike =
    entry.kind === 'archive' ||
    entry.kind === 'apk' ||
    /\.(zip|jar|apk|xapk|aab|epub|cbz)$/i.test(lowerName);
  const editableImageMime = getEditableImageMime(entry);

  useEffect(() => {
    setSelectedZipChild(null);
    setZipEntries(null);
    setZipError(null);
    setTextEditMode(false);
    setImageEditMode(false);
    setImageTool('draw');
    setImageCrop({ ...FULL_CROP });
    setImageCropRatio(null);
    setImageDims({ w: 0, h: 0 });
    setImageHasAppliedCrop(false);
    setVideoEditMode(false);
    setImageEditError(null);
    setImageCanvasReady(false);
    setImagePreviewError(false);
    setAudioPreviewError(false);
    setTextTruncated(false);
    imageStrokesRef.current = [];
    setImageStrokes([]);

    if (entry.kind === 'video') {
      // VideoPlayerModal handles native URL, desktop bridge, and FFmpeg transcoding directly.
      setObjectUrl(previewUrl || getNativeMediaUrl(entry) || '');
      return;
    }

    if (entry.kind === 'image' || entry.kind === 'audio') {
      if (previewUrl) {
        setObjectUrl(previewUrl);
        return;
      }
      const nativeUrl = getNativeMediaUrl(entry);
      if (nativeUrl && (bytes.byteLength === 0 || entry.kind === 'audio')) {
        setObjectUrl(nativeUrl);
        return;
      }
      if (bytes.byteLength > 0) {
        const blob = new Blob([bytes as BlobPart], {
          type: entry.mimeType || 'application/octet-stream',
        });
        const url = URL.createObjectURL(blob);
        setObjectUrl(url);
        return () => URL.revokeObjectURL(url);
      }
      setObjectUrl('');
      return;
    }

    if (entry.kind === 'document') {
      if (isTorrentFile) {
        setIsBinaryDocument(true);
        setTextContent('');
        return;
      }
      const binary = isLikelyBinaryBytes(bytes);
      setIsBinaryDocument(binary);
      if (!binary) {
        const slice =
          bytes.byteLength > MAX_TEXT_PREVIEW_BYTES
            ? bytes.subarray(0, MAX_TEXT_PREVIEW_BYTES)
            : bytes;
        setTextTruncated(bytes.byteLength > MAX_TEXT_PREVIEW_BYTES);
        const decoded = new TextDecoder('utf-8', { fatal: false }).decode(slice);
        setTextContent(decoded);
      } else {
        setTextContent('');
      }
    }
  }, [entry, bytes, previewUrl, isTorrentFile]);

  useEffect(() => {
    if (!isTorrentFile) {
      setTorrentMeta(null);
      setTorrentLoading(false);
      return;
    }
    let active = true;
    setTorrentMeta(null);
    setTorrentShowHex(false);
    setTorrentShowTrackers(false);
    setTorrentActionMsg(null);
    setTorrentActionErr(null);
    setCopiedField(null);
    setTorrentLoading(bytes.byteLength > 0);

    void detectExternalOpenCapabilities().then((caps) => {
      if (active) setOpenCapabilities(caps);
    });

    if (bytes.byteLength > 0) {
      void parseTorrentMetadata(bytes)
        .then((meta) => {
          if (active) setTorrentMeta(meta);
        })
        .finally(() => {
          if (active) setTorrentLoading(false);
        });
    }
    return () => {
      active = false;
    };
  }, [isTorrentFile, bytes, entry.id]);

  const redrawImageCanvas = useCallback(() => {
    const canvas = imageCanvasRef.current;
    const image = sourceImageRef.current;
    const context = canvas?.getContext('2d');
    if (!canvas || !image || !context) return;
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    for (const stroke of imageStrokesRef.current) {
      if (stroke.points.length === 0) continue;
      context.beginPath();
      context.lineCap = 'round';
      context.lineJoin = 'round';
      context.lineWidth = stroke.width;
      context.strokeStyle = stroke.color;
      context.globalAlpha = stroke.opacity;
      context.moveTo(stroke.points[0].x, stroke.points[0].y);
      for (const point of stroke.points.slice(1)) {
        context.lineTo(point.x, point.y);
      }
      context.stroke();
    }
    context.globalAlpha = 1;
  }, []);

  useEffect(() => {
    if (!imageEditMode || !objectUrl) return;
    let active = true;
    let temporaryUrl = '';
    setImageCanvasReady(false);
    const image = new Image();
    image.onload = () => {
      if (!active) return;
      const canvas = imageCanvasRef.current;
      if (!canvas) return;
      sourceImageRef.current = image;
      originalSourceImageRef.current = image;
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      setImageDims({ w: image.naturalWidth, h: image.naturalHeight });
      setImageCrop({ ...FULL_CROP });
      setImageCropRatio(null);
      setImageHasAppliedCrop(false);
      setImageCanvasReady(true);
      setImageEditError(null);
      redrawImageCanvas();
    };
    image.onerror = () => {
      if (active) setImageEditError('Impossible de charger cette image pour l’annotation.');
    };
    const loadImageSource = async () => {
      let sourceUrl = objectUrl;
      if (bytes.byteLength > 0) {
        temporaryUrl = URL.createObjectURL(
          new Blob([bytes as BlobPart], { type: entry.mimeType || 'application/octet-stream' })
        );
        sourceUrl = temporaryUrl;
      } else {
        const response = await fetch(objectUrl);
        if (!response.ok) throw new Error('Impossible de lire les données de cette image.');
        const blob = await response.blob();
        if (!active) return;
        temporaryUrl = URL.createObjectURL(blob);
        sourceUrl = temporaryUrl;
      }
      if (active) image.src = sourceUrl;
    };
    void loadImageSource().catch((err) => {
      if (active) {
        setImageEditError(
          err instanceof Error
            ? err.message
            : 'Impossible de charger les données de cette image.'
        );
      }
    });
    return () => {
      active = false;
      sourceImageRef.current = null;
      originalSourceImageRef.current = null;
      if (temporaryUrl) URL.revokeObjectURL(temporaryUrl);
    };
  }, [imageEditMode, objectUrl, bytes, entry.mimeType, redrawImageCanvas]);

  useEffect(() => {
    if (!isZipLike || bytes.byteLength === 0) return;
    let active = true;
    setZipLoading(true);
    extractZipArchive(bytes)
      .then((list) => {
        if (!active) return;
        setZipEntries(list);
        setZipError(null);
      })
      .catch((err) => {
        if (!active) return;
        setZipError(
          err instanceof Error
            ? err.message
            : 'Archive non-ZIP ou compressée dans un format binaire externe.'
        );
      })
      .finally(() => {
        if (active) setZipLoading(false);
      });
    return () => {
      active = false;
    };
  }, [isZipLike, bytes]);

  useEffect(() => {
    if (!selectedZipChild) {
      setZipChildUrl('');
      return;
    }
    const kind = detectKindFromFilename(selectedZipChild.path);
    if (kind === 'image' || kind === 'audio' || kind === 'video' || kind === 'pdf') {
      const mime =
        kind === 'pdf'
          ? 'application/pdf'
          : kind === 'image'
          ? 'image/png'
          : kind === 'audio'
          ? 'audio/mpeg'
          : 'video/mp4';
      const url = URL.createObjectURL(
        new Blob([selectedZipChild.bytes as BlobPart], { type: mime })
      );
      setZipChildUrl(url);
      return () => URL.revokeObjectURL(url);
    }
    setZipChildUrl('');
  }, [selectedZipChild]);

  const imageIsEditable = entry.kind === 'image' && Boolean(editableImageMime);

  const hexDump = useMemo(() => {
    if (!isBinaryDocument && !(zipError && bytes.byteLength > 0)) return '';
    return formatHexPreview(bytes, 8192);
  }, [isBinaryDocument, zipError, bytes]);

  const selectedChildText = useMemo(() => {
    if (!selectedZipChild) return '';
    if (isLikelyBinaryBytes(selectedZipChild.bytes)) {
      return formatHexPreview(selectedZipChild.bytes, 4096);
    }
    return new TextDecoder('utf-8', { fatal: false }).decode(
      selectedZipChild.bytes.subarray(0, 200000)
    );
  }, [selectedZipChild]);

  const handleImagePointerDown = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (!imageCanvasReady) return;
    event.preventDefault();
    const canvas = event.currentTarget;
    const rect = canvas.getBoundingClientRect();
    const point = {
      x: ((event.clientX - rect.left) / rect.width) * canvas.width,
      y: ((event.clientY - rect.top) / rect.height) * canvas.height,
    };
    const stroke: ImageStroke = {
      points: [point],
      color: penColor,
      width: penWidth,
      opacity: penOpacity / 100,
    };
    activeImageStrokeRef.current = stroke;
    canvas.setPointerCapture(event.pointerId);
    const context = canvas.getContext('2d');
    if (!context) return;
    context.beginPath();
    context.lineCap = 'round';
    context.lineJoin = 'round';
    context.lineWidth = stroke.width;
    context.strokeStyle = stroke.color;
    context.globalAlpha = stroke.opacity;
    context.moveTo(point.x, point.y);
    context.lineTo(point.x + 0.1, point.y + 0.1);
    context.stroke();
    context.globalAlpha = 1;
  };

  const handleImagePointerMove = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const stroke = activeImageStrokeRef.current;
    if (!stroke) return;
    event.preventDefault();
    const canvas = event.currentTarget;
    const rect = canvas.getBoundingClientRect();
    const point = {
      x: ((event.clientX - rect.left) / rect.width) * canvas.width,
      y: ((event.clientY - rect.top) / rect.height) * canvas.height,
    };
    const previous = stroke.points[stroke.points.length - 1];
    stroke.points.push(point);
    const context = canvas.getContext('2d');
    if (!context) return;
    context.beginPath();
    context.lineCap = 'round';
    context.lineJoin = 'round';
    context.lineWidth = stroke.width;
    context.strokeStyle = stroke.color;
    context.globalAlpha = stroke.opacity;
    context.moveTo(previous.x, previous.y);
    context.lineTo(point.x, point.y);
    context.stroke();
    context.globalAlpha = 1;
  };

  const handleImagePointerUp = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const stroke = activeImageStrokeRef.current;
    if (!stroke) return;
    activeImageStrokeRef.current = null;
    imageStrokesRef.current = [...imageStrokesRef.current, stroke];
    setImageStrokes(imageStrokesRef.current);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const handleUndoImageStroke = () => {
    imageStrokesRef.current = imageStrokesRef.current.slice(0, -1);
    setImageStrokes(imageStrokesRef.current);
    redrawImageCanvas();
  };

  const applyCropToCanvas = useCallback(async (): Promise<HTMLCanvasElement | null> => {
    const canvas = imageCanvasRef.current;
    if (!canvas || isFullCrop(imageCrop)) return canvas;
    const sx = Math.max(0, Math.round(imageCrop.x * canvas.width));
    const sy = Math.max(0, Math.round(imageCrop.y * canvas.height));
    const sw = Math.max(1, Math.min(canvas.width - sx, Math.round(imageCrop.w * canvas.width)));
    const sh = Math.max(1, Math.min(canvas.height - sy, Math.round(imageCrop.h * canvas.height)));

    const croppedCanvas = document.createElement('canvas');
    croppedCanvas.width = sw;
    croppedCanvas.height = sh;
    const ctx = croppedCanvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(canvas, sx, sy, sw, sh, 0, 0, sw, sh);

    const croppedBlob = await new Promise<Blob | null>((resolve) =>
      croppedCanvas.toBlob(resolve, 'image/png')
    );
    if (!croppedBlob) {
      throw new Error('Impossible d’appliquer le recadrage.');
    }
    const croppedUrl = URL.createObjectURL(croppedBlob);
    const croppedImg = new Image();
    try {
      await new Promise<void>((resolve, reject) => {
        croppedImg.onload = () => resolve();
        croppedImg.onerror = () => reject(new Error('Impossible d’appliquer le recadrage.'));
        croppedImg.src = croppedUrl;
      });
    } finally {
      URL.revokeObjectURL(croppedUrl);
    }

    sourceImageRef.current = croppedImg;
    imageStrokesRef.current = [];
    setImageStrokes([]);
    canvas.width = sw;
    canvas.height = sh;
    setImageDims({ w: sw, h: sh });
    setImageCrop({ ...FULL_CROP });
    setImageCropRatio(null);
    setImageHasAppliedCrop(true);
    const mainCtx = canvas.getContext('2d');
    if (mainCtx) {
      mainCtx.clearRect(0, 0, sw, sh);
      mainCtx.drawImage(croppedImg, 0, 0, sw, sh);
    }
    return canvas;
  }, [imageCrop]);

  const handleResetImageCrop = () => {
    setImageCrop({ ...FULL_CROP });
    setImageCropRatio(null);
    const orig = originalSourceImageRef.current;
    const canvas = imageCanvasRef.current;
    if (orig && canvas && imageHasAppliedCrop) {
      sourceImageRef.current = orig;
      imageStrokesRef.current = [];
      setImageStrokes([]);
      canvas.width = orig.naturalWidth;
      canvas.height = orig.naturalHeight;
      setImageDims({ w: orig.naturalWidth, h: orig.naturalHeight });
      setImageHasAppliedCrop(false);
      redrawImageCanvas();
    }
  };

  const handleSaveImage = async () => {
    const canvas = imageCanvasRef.current;
    if (!canvas || !editableImageMime || !onSaveBytes || savingImage) return;
    setSavingImage(true);
    setImageEditError(null);
    try {
      const targetCanvas = !isFullCrop(imageCrop)
        ? await applyCropToCanvas()
        : canvas;
      if (!targetCanvas) {
        throw new Error('Impossible d’appliquer le recadrage.');
      }
      const blob = await new Promise<Blob | null>((resolve) =>
        targetCanvas.toBlob(resolve, editableImageMime, 0.94)
      );
      if (!blob || blob.type !== editableImageMime) {
        throw new Error('Impossible d’encoder cette image dans son format d’origine.');
      }
      await onSaveBytes(entry.id, new Uint8Array(await blob.arrayBuffer()));
      setImageEditMode(false);
      setImageTool('draw');
      setImageCrop({ ...FULL_CROP });
      setImageCropRatio(null);
      setImageHasAppliedCrop(false);
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 2400);
    } catch (err) {
      setImageEditError(
        err instanceof Error ? err.message : 'Impossible d’enregistrer les modifications.'
      );
    } finally {
      setSavingImage(false);
    }
  };

  const handleSaveText = async () => {
    if (!onSaveBytes) return;
    setSavingText(true);
    try {
      const encoded = new TextEncoder().encode(textContent);
      await onSaveBytes(entry.id, encoded);
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 2000);
      setTextEditMode(false);
    } finally {
      setSavingText(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!onDelete || deleting) return;
    setDeleting(true);
    try {
      await onDelete();
      onClose();
    } finally {
      setDeleting(false);
    }
  };

  const handleOpenTorrentExternally = async (action: 'open' | 'openWith' | 'magnet') => {
    if (torrentLaunching) return;
    setTorrentLaunching(true);
    setTorrentActionErr(null);
    setTorrentActionMsg(null);
    try {
      const result = await openFileWithExternalProgram({
        fileName: entry.name,
        bytes,
        filePath: entry.devicePath,
        fileUri: entry.deviceUri,
        mimeType: 'application/x-bittorrent',
        magnetUri: torrentMeta?.magnetUri,
        action,
        chooserTitle: 'Ouvrir avec un programme torrent',
      });
      if (result.mode === 'android') {
        setTorrentActionMsg('Application torrent ouverte.');
      } else if (result.mode === 'android-share-fallback') {
        setTorrentActionMsg(
          'Menu de partage ouvert car votre APK actuel ne dispose pas encore de l’ouverture directe. Installez le nouvel APK pour ouvrir l’application torrent directement.'
        );
      } else if (result.mode === 'android-magnet-fallback') {
        setTorrentActionMsg(
          'Lien Magnet transmis à Android. Si aucune app ne s’ouvre, utilisez « Copier le Magnet » ou « Ouvrir avec une app torrent ».'
        );
      } else if (result.mode === 'android-cancelled') {
        // User dismissed the Android chooser silently
      } else if (result.mode === 'desktop-open-with') {
        setTorrentActionMsg('Fenêtre « Ouvrir avec… » ouverte.');
      } else if (result.mode === 'desktop-open') {
        setTorrentActionMsg('Fichier .torrent envoyé au programme par défaut.');
      } else if (result.mode === 'desktop-magnet') {
        setTorrentActionMsg('Lien Magnet envoyé au client torrent.');
      } else if (result.mode === 'web-magnet') {
        setTorrentActionMsg(
          'Lien Magnet transmis au navigateur. Si rien ne s’ouvre, copiez le lien Magnet ou téléchargez le fichier .torrent.'
        );
      } else {
        setTorrentActionErr(
          'Votre navigateur ne peut pas lancer directement un programme local. Téléchargez le fichier .torrent pour l’ouvrir dans qBittorrent, Transmission ou Flud.'
        );
      }
    } catch (err) {
      setTorrentActionErr(
        err instanceof Error
          ? err.message
          : 'Impossible d’ouvrir ce fichier torrent avec un programme externe.'
      );
    } finally {
      setTorrentLaunching(false);
    }
  };

  const handleCopyTorrentValue = async (value: string, field: 'magnet' | 'hash') => {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(field);
      setTimeout(() => {
        setCopiedField((prev) => (prev === field ? null : prev));
      }, 2000);
    } catch {
      setTorrentActionErr('Impossible de copier automatiquement dans le presse-papiers.');
    }
  };

  const isVideoModal = entry.kind === 'video';

  return (
    <div
      className={`fixed inset-0 z-50 backdrop-blur-sm flex items-center justify-center p-2.5 sm:p-6 ${
        isVideoModal ? 'bg-slate-950/90' : 'bg-slate-950/70'
      }`}
    >
      <div
        className={`w-full rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[94vh] ${
          isVideoModal
            ? 'max-w-5xl bg-slate-950 text-slate-100 ring-1 ring-white/10'
            : 'max-w-3xl bg-white'
        }`}
      >
        <div
          className={`flex items-center justify-between gap-3 px-4 sm:px-5 py-3.5 border-b ${
            isVideoModal ? 'border-white/10 bg-slate-950' : 'border-slate-100'
          }`}
        >
          <div className="min-w-0">
            <h2
              className={`text-sm sm:text-base font-semibold truncate ${
                isVideoModal ? 'text-white' : 'text-slate-900'
              }`}
            >
              {entry.name}
            </h2>
            <p
              className={`text-xs tabular-nums truncate ${
                isVideoModal ? 'text-slate-400' : 'text-slate-500'
              }`}
            >
              {formatBytes(entry.size)} · {formatDateRelative(entry.modifiedAt)}
              {entry.parentFolderName ? ` · ${entry.parentFolderName}` : ''}
            </p>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {onSaveBytes &&
              !videoEditMode &&
              (imageIsEditable ||
                entry.kind === 'video' ||
                (entry.kind === 'document' && !isTorrentFile && !isBinaryDocument)) && (
              <button
                type="button"
                onClick={() => {
                  if (imageIsEditable) {
                    imageStrokesRef.current = [];
                    setImageStrokes([]);
                    setImageTool('draw');
                    setImageCrop({ ...FULL_CROP });
                    setImageCropRatio(null);
                    setImageEditError(null);
                    setImageEditMode(true);
                  } else if (entry.kind === 'video') {
                    setVideoEditMode(true);
                  } else {
                    setTextEditMode(true);
                    if (isHtmlOrSvg) setRichPreviewMode('source');
                  }
                }}
                aria-label={
                  imageIsEditable
                    ? 'Modifier ou recadrer la photo'
                    : entry.kind === 'video'
                    ? 'Modifier ou recadrer la vidéo'
                    : 'Modifier le document'
                }
                title={
                  imageIsEditable
                    ? 'Modifier / Recadrer la photo'
                    : entry.kind === 'video'
                    ? 'Modifier / Recadrer la vidéo'
                    : 'Modifier le document'
                }
                className={`h-10 w-10 rounded-xl flex items-center justify-center transition-colors ${
                  isVideoModal
                    ? 'text-slate-300 hover:bg-white/10'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                <Pencil className="h-4 w-4" />
              </button>
            )}
            {onDelete && (
              <button
                type="button"
                onClick={() => setConfirmDeleteOpen((v) => !v)}
                aria-label="Supprimer le fichier"
                title="Supprimer"
                className={`h-10 px-3 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-colors ${
                  isVideoModal
                    ? 'bg-rose-500/15 text-rose-300 hover:bg-rose-500/25'
                    : 'bg-rose-50 text-rose-700 hover:bg-rose-100'
                }`}
              >
                <Trash2 className="w-4 h-4" />
                <span className="hidden sm:inline">Supprimer</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => onDownload(entry, bytes)}
              aria-label="Exporter ou partager"
              title="Exporter / Partager"
              className={`min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl transition-colors ${
                isVideoModal
                  ? 'text-slate-300 hover:bg-white/10'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              <Download className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Fermer"
              className={`min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl transition-colors ${
                isVideoModal
                  ? 'text-slate-300 hover:bg-white/10'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {confirmDeleteOpen && onDelete && (
          <div className="px-4 sm:px-5 py-3 bg-rose-50 border-b border-rose-200 flex flex-wrap items-center justify-between gap-2.5">
            <p className="text-xs sm:text-sm font-medium text-rose-900">
              Supprimer définitivement « {entry.name} » ?
            </p>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={deleting}
                onClick={() => setConfirmDeleteOpen(false)}
                className="h-8 px-3 rounded-lg border border-rose-200 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-50"
              >
                Annuler
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={() => void handleConfirmDelete()}
                className="h-8 px-3 rounded-lg bg-rose-600 text-white text-xs font-semibold hover:bg-rose-700 disabled:opacity-60"
              >
                {deleting ? 'Suppression...' : 'Confirmer'}
              </button>
            </div>
          </div>
        )}

        <div
          className={`p-3 sm:p-5 overflow-y-auto flex-1 ${
            isVideoModal ? 'bg-slate-950' : 'bg-slate-50/70'
          }`}
        >
          {entry.kind === 'image' && objectUrl && (
            imageEditMode ? (
              <div className="space-y-3">
                {/* Mode switcher: Annoter / Recadrer */}
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2">
                  <div className="flex items-center rounded-lg bg-slate-100 p-0.5 text-xs font-medium">
                    <button
                      type="button"
                      disabled={savingImage}
                      onClick={() => setImageTool('draw')}
                      className={`h-8 rounded-md px-3 flex items-center gap-1.5 transition-colors ${
                        imageTool === 'draw'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <Pencil className="h-3.5 w-3.5" />
                      Annoter
                    </button>
                    <button
                      type="button"
                      disabled={savingImage}
                      onClick={() => setImageTool('crop')}
                      className={`h-8 rounded-md px-3 flex items-center gap-1.5 transition-colors ${
                        imageTool === 'crop'
                          ? 'bg-white text-sky-700 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <Crop className="h-3.5 w-3.5" />
                      Recadrer
                    </button>
                  </div>
                  {imageDims.w > 0 && imageDims.h > 0 && (
                    <span className="rounded-md bg-slate-100 px-2 py-1 text-[11px] font-medium text-slate-600 tabular-nums">
                      {imageTool === 'crop'
                        ? `${Math.max(1, Math.round(imageCrop.w * imageDims.w))} × ${Math.max(
                            1,
                            Math.round(imageCrop.h * imageDims.h)
                          )} px`
                        : `${imageDims.w} × ${imageDims.h} px`}
                    </span>
                  )}
                </div>

                <div className="flex min-h-[30vh] items-center justify-center overflow-auto rounded-xl bg-slate-200 p-2">
                  {!imageCanvasReady && (
                    <p className="text-sm text-slate-600">Préparation de l’outil de retouche…</p>
                  )}
                  <div className={`relative inline-block leading-none ${imageCanvasReady ? '' : 'hidden'}`}>
                    <canvas
                      ref={imageCanvasRef}
                      aria-label={`Zone de retouche de ${entry.name}`}
                      onPointerDown={imageTool === 'draw' ? handleImagePointerDown : undefined}
                      onPointerMove={imageTool === 'draw' ? handleImagePointerMove : undefined}
                      onPointerUp={imageTool === 'draw' ? handleImagePointerUp : undefined}
                      onPointerCancel={imageTool === 'draw' ? handleImagePointerUp : undefined}
                      className={`block h-auto w-auto max-h-[62vh] max-w-full rounded-lg bg-white shadow-sm ${
                        imageTool === 'draw' ? 'touch-none cursor-crosshair' : 'pointer-events-none'
                      }`}
                    />
                    {imageCanvasReady && imageTool === 'crop' && (
                      <CropOverlay
                        crop={imageCrop}
                        onChange={setImageCrop}
                        aspectRatio={imageCropRatio}
                        mediaWidth={imageDims.w}
                        mediaHeight={imageDims.h}
                        disabled={savingImage}
                      />
                    )}
                  </div>
                </div>

                {imageTool === 'crop' ? (
                  <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-slate-200 bg-white p-3">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {CROP_ASPECT_PRESETS.map((preset) => {
                        const active =
                          (preset.ratio === null && imageCropRatio === null) ||
                          (preset.ratio !== null &&
                            imageCropRatio !== null &&
                            Math.abs(preset.ratio - imageCropRatio) < 0.01);
                        return (
                          <button
                            key={preset.label}
                            type="button"
                            disabled={savingImage || !imageCanvasReady}
                            onClick={() => {
                              setImageCropRatio(preset.ratio);
                              if (preset.ratio !== null && imageDims.w > 0 && imageDims.h > 0) {
                                setImageCrop(computePresetCrop(imageDims.w, imageDims.h, preset.ratio));
                              }
                            }}
                            className={`h-8 rounded-lg px-2.5 text-xs font-medium transition-colors disabled:opacity-50 ${
                              active
                                ? 'bg-sky-600 text-white'
                                : 'border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                            }`}
                          >
                            {preset.label}
                          </button>
                        );
                      })}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={savingImage || (!imageHasAppliedCrop && isFullCrop(imageCrop))}
                        onClick={handleResetImageCrop}
                        className="h-9 rounded-lg border border-slate-200 px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                      >
                        <RotateCcw className="mr-1 inline h-3.5 w-3.5" />
                        Réinitialiser
                      </button>
                      <button
                        type="button"
                        disabled={savingImage || !imageCanvasReady || isFullCrop(imageCrop)}
                        onClick={() => {
                          void applyCropToCanvas().catch((err) =>
                            setImageEditError(
                              err instanceof Error ? err.message : 'Impossible d’appliquer le recadrage.'
                            )
                          );
                        }}
                        className="h-9 rounded-lg border border-sky-200 bg-sky-50 px-3 text-xs font-semibold text-sky-700 hover:bg-sky-100 disabled:opacity-50"
                      >
                        Appliquer
                      </button>
                      <button
                        type="button"
                        disabled={savingImage}
                        onClick={() => {
                          setImageEditMode(false);
                          setImageTool('draw');
                          setImageEditError(null);
                        }}
                        className="h-9 rounded-lg border border-slate-200 px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                      >
                        Annuler
                      </button>
                      <button
                        type="button"
                        disabled={!imageCanvasReady || savingImage}
                        onClick={() => void handleSaveImage()}
                        className="h-9 rounded-lg bg-sky-600 px-3 text-xs font-semibold text-white hover:bg-sky-700 disabled:opacity-50"
                      >
                        {savingImage ? 'Enregistrement…' : 'Enregistrer'}
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 bg-white p-3">
                    <div className="flex items-center gap-1.5">
                      {['#ef4444', '#facc15', '#22c55e', '#2563eb', '#111827', '#ffffff'].map(
                        (color) => (
                          <button
                            key={color}
                            type="button"
                            onClick={() => setPenColor(color)}
                            aria-label={`Choisir la couleur ${color}`}
                            className={`h-7 w-7 rounded-full border ${
                              penColor === color ? 'ring-2 ring-sky-500 ring-offset-1' : ''
                            } ${color === '#ffffff' ? 'border-slate-300' : 'border-transparent'}`}
                            style={{ backgroundColor: color }}
                          />
                        )
                      )}
                    </div>
                    <label className="flex min-w-[110px] flex-1 items-center gap-2 text-xs text-slate-600">
                      Épaisseur
                      <input
                        type="range"
                        min="1"
                        max="24"
                        value={penWidth}
                        onChange={(event) => setPenWidth(Number(event.target.value))}
                        className="min-w-0 flex-1"
                      />
                    </label>
                    <label className="flex min-w-[110px] flex-1 items-center gap-2 text-xs text-slate-600">
                      Opacité
                      <input
                        type="range"
                        min="10"
                        max="100"
                        value={penOpacity}
                        onChange={(event) => setPenOpacity(Number(event.target.value))}
                        className="min-w-0 flex-1"
                      />
                    </label>
                    <button
                      type="button"
                      disabled={imageStrokes.length === 0 || savingImage}
                      onClick={handleUndoImageStroke}
                      className="h-9 rounded-lg border border-slate-200 px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                    >
                      <RotateCcw className="mr-1 inline h-3.5 w-3.5" />
                      Annuler trait
                    </button>
                    <button
                      type="button"
                      disabled={savingImage}
                      onClick={() => {
                        setImageEditMode(false);
                        setImageTool('draw');
                        setImageEditError(null);
                      }}
                      className="h-9 rounded-lg border border-slate-200 px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                    >
                      Annuler
                    </button>
                    <button
                      type="button"
                      disabled={!imageCanvasReady || savingImage}
                      onClick={() => void handleSaveImage()}
                      className="h-9 rounded-lg bg-sky-600 px-3 text-xs font-semibold text-white hover:bg-sky-700 disabled:opacity-50"
                    >
                      {savingImage ? 'Enregistrement…' : 'Enregistrer'}
                    </button>
                  </div>
                )}
                {imageEditError && (
                  <p role="alert" className="rounded-lg bg-rose-50 p-2.5 text-xs text-rose-700">
                    {imageEditError}
                  </p>
                )}
                <p className="text-[11px] text-slate-500">
                  L’enregistrement réencode l’image et peut retirer ses métadonnées EXIF.
                </p>
              </div>
            ) : (
              <div className="flex flex-col items-center justify-center gap-2.5">
                {savedNotice && (
                  <p className="rounded-lg bg-emerald-50 border border-emerald-200 px-3 py-1.5 text-xs font-medium text-emerald-700">
                    Modifications enregistrées directement sur le fichier source.
                  </p>
                )}
                {imagePreviewError ? (
                  <div className="rounded-xl bg-white border border-slate-200 px-6 py-10 text-center space-y-2">
                    <p className="text-sm font-semibold text-slate-800">
                      Impossible d’afficher cette image
                    </p>
                    <p className="text-xs text-slate-500">
                      Le fichier est peut-être encore en cours de transfert ou dans un format non pris en charge.
                    </p>
                  </div>
                ) : (
                  <img
                    src={objectUrl}
                    alt={entry.name}
                    onError={() => setImagePreviewError(true)}
                    className="max-h-[70vh] rounded-xl object-contain shadow-sm bg-white"
                  />
                )}
              </div>
            )
          )}

          {entry.kind === 'audio' && objectUrl && (
            <div className="py-10 flex flex-col items-center gap-4 bg-white rounded-2xl border border-slate-200 p-6">
              <p className="text-sm font-semibold text-slate-800 truncate max-w-full">
                {entry.name}
              </p>
              {audioPreviewError ? (
                <p className="text-xs text-rose-600 text-center">
                  Lecture audio impossible pour le moment. Réessayez après la fin du transfert ou téléchargez le fichier.
                </p>
              ) : (
                <audio
                  controls
                  autoPlay
                  src={objectUrl}
                  onError={() => setAudioPreviewError(true)}
                  className="w-full max-w-md"
                />
              )}
            </div>
          )}

          {entry.kind === 'video' && (
            videoEditMode && onSaveBytes ? (
              <VideoCropEditor
                entry={entry}
                bytes={bytes}
                previewUrl={previewUrl}
                onCancel={() => setVideoEditMode(false)}
                onSaveBytes={onSaveBytes}
                onSaved={() => {
                  setVideoEditMode(false);
                  setSavedNotice(true);
                  setTimeout(() => setSavedNotice(false), 2000);
                }}
              />
            ) : (
              <VideoPlayerModal
                entry={entry}
                bytes={bytes}
                previewUrl={previewUrl}
                onDownload={onDownload}
                onClose={onClose}
              />
            )
          )}

          {entry.kind === 'document' && !isTorrentFile && !isBinaryDocument && (
            <div className="space-y-3">
              {isHtmlOrSvg && (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-slate-600 flex items-center gap-1.5">
                    <FileCode className="w-4 h-4 text-sky-600" />
                    Aperçu intégré {lowerName.endsWith('.svg') ? 'SVG' : 'HTML'}
                  </span>
                  <div className="flex items-center p-1 bg-slate-200/80 rounded-lg text-xs font-medium">
                    <button
                      type="button"
                      onClick={() => setRichPreviewMode('rendered')}
                      className={`h-7 px-2.5 rounded-md flex items-center gap-1 ${
                        richPreviewMode === 'rendered'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600'
                      }`}
                    >
                      <Eye className="w-3.5 h-3.5" />
                      Rendu
                    </button>
                    <button
                      type="button"
                      onClick={() => setRichPreviewMode('source')}
                      className={`h-7 px-2.5 rounded-md flex items-center gap-1 ${
                        richPreviewMode === 'source'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600'
                      }`}
                    >
                      <Code2 className="w-3.5 h-3.5" />
                      Source
                    </button>
                  </div>
                </div>
              )}

              {isHtmlOrSvg && richPreviewMode === 'rendered' ? (
                <iframe
                  title={entry.name}
                  sandbox=""
                  srcDoc={textContent}
                  className="w-full h-[60vh] rounded-xl border border-slate-200 bg-white"
                />
              ) : (
                <textarea
                  value={textContent}
                  onChange={(e) => setTextContent(e.target.value)}
                  readOnly={!onSaveBytes || !textEditMode}
                  rows={16}
                  className="w-full rounded-xl border border-slate-200 bg-white p-4 text-xs sm:text-sm font-mono text-slate-800 focus:outline-none focus:ring-2 focus:ring-sky-500"
                />
              )}

              <div className="flex items-center justify-between">
                <span className="text-xs text-emerald-600 font-medium">
                  {savedNotice
                    ? 'Modifications enregistrées.'
                    : textTruncated
                    ? 'Aperçu limité aux 2 premiers Mo pour préserver la fluidité.'
                    : ''}
                </span>
                {onSaveBytes && textEditMode && (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={savingText}
                      onClick={() => {
                        const slice =
                          bytes.byteLength > MAX_TEXT_PREVIEW_BYTES
                            ? bytes.subarray(0, MAX_TEXT_PREVIEW_BYTES)
                            : bytes;
                        setTextContent(new TextDecoder('utf-8', { fatal: false }).decode(slice));
                        setTextEditMode(false);
                      }}
                      className="h-10 rounded-xl border border-slate-200 px-3 text-sm font-medium text-slate-700 hover:bg-slate-50"
                    >
                      Annuler
                    </button>
                    <button
                      type="button"
                      onClick={handleSaveText}
                      disabled={savingText}
                      className="h-10 px-4 rounded-xl bg-sky-600 text-white text-sm font-medium hover:bg-sky-700 flex items-center gap-2"
                    >
                      <Save className="w-4 h-4" />
                      {savingText ? 'Enregistrement...' : 'Enregistrer le texte'}
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}

          {isTorrentFile && (
            <div className="space-y-4">
              <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-start gap-4">
                  <div className="w-14 h-14 rounded-2xl bg-gradient-to-br from-emerald-500 to-teal-600 text-white flex items-center justify-center shrink-0 shadow-sm">
                    <Magnet className="w-7 h-7" />
                  </div>
                  <div className="min-w-0 flex-1 space-y-1">
                    <p className="text-base font-semibold text-slate-900 break-words">
                      {torrentMeta?.name || entry.name}
                    </p>
                    <p className="text-xs text-slate-500 tabular-nums">
                      Fichier BitTorrent (.torrent) · {formatBytes(entry.size)}
                      {torrentMeta
                        ? ` · Contenu : ${formatBytes(torrentMeta.totalSize)} · ${torrentMeta.files.length} fichier${
                            torrentMeta.files.length > 1 ? 's' : ''
                          }`
                        : ''}
                    </p>
                    {torrentMeta && (
                      <div className="flex flex-wrap items-center gap-2 pt-1 text-[11px] text-slate-600">
                        <span className="font-medium text-emerald-700">
                          {torrentMeta.trackers.length} tracker
                          {torrentMeta.trackers.length > 1 ? 's' : ''}
                        </span>
                        {torrentMeta.pieceCount > 0 && (
                          <span className="text-slate-400">·</span>
                        )}
                        {torrentMeta.pieceCount > 0 && (
                          <span className="tabular-nums">
                            {torrentMeta.pieceCount} pièce{torrentMeta.pieceCount > 1 ? 's' : ''} (
                            {formatBytes(torrentMeta.pieceLength)})
                          </span>
                        )}
                        {torrentMeta.isPrivate && (
                          <>
                            <span className="text-slate-400">·</span>
                            <span className="font-semibold text-amber-700">Torrent privé</span>
                          </>
                        )}
                      </div>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="button"
                    disabled={
                      torrentLaunching ||
                      (!openCapabilities.androidNative &&
                        !openCapabilities.desktopBridge &&
                        !torrentMeta?.magnetUri)
                    }
                    onClick={() =>
                      void handleOpenTorrentExternally(
                        !openCapabilities.androidNative &&
                          !openCapabilities.desktopBridge &&
                          torrentMeta?.magnetUri
                          ? 'magnet'
                          : 'open'
                      )
                    }
                    className="h-10 px-4 rounded-xl bg-emerald-600 text-white text-xs sm:text-sm font-semibold hover:bg-emerald-700 disabled:opacity-50 transition-colors flex items-center gap-2 shadow-xs"
                  >
                    <ExternalLink className="w-4 h-4" />
                    {torrentLaunching
                      ? 'Ouverture…'
                      : openCapabilities.androidNative
                      ? 'Ouvrir avec une app torrent'
                      : openCapabilities.desktopBridge
                      ? 'Ouvrir avec le programme torrent'
                      : 'Ouvrir avec un client torrent (Magnet)'}
                  </button>

                  {openCapabilities.desktopBridge &&
                    openCapabilities.desktopPlatform === 'win32' && (
                      <button
                        type="button"
                        disabled={torrentLaunching}
                        onClick={() => void handleOpenTorrentExternally('openWith')}
                        className="h-10 px-3.5 rounded-xl border border-slate-200 bg-white text-slate-800 text-xs sm:text-sm font-medium hover:bg-slate-50 disabled:opacity-50 transition-colors flex items-center gap-1.5"
                      >
                        Choisir le programme…
                      </button>
                    )}

                  {torrentMeta?.magnetUri &&
                    (openCapabilities.androidNative || openCapabilities.desktopBridge) && (
                      <button
                        type="button"
                        disabled={torrentLaunching}
                        onClick={() => void handleOpenTorrentExternally('magnet')}
                        className="h-10 px-3.5 rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-800 text-xs sm:text-sm font-medium hover:bg-emerald-100 disabled:opacity-50 transition-colors flex items-center gap-1.5"
                      >
                        <Magnet className="w-4 h-4" />
                        Lien Magnet
                      </button>
                    )}

                  {torrentMeta?.magnetUri && (
                    <button
                      type="button"
                      onClick={() => void handleCopyTorrentValue(torrentMeta.magnetUri, 'magnet')}
                      className="h-10 px-3.5 rounded-xl border border-slate-200 bg-white text-slate-700 text-xs sm:text-sm font-medium hover:bg-slate-50 transition-colors flex items-center gap-1.5"
                    >
                      {copiedField === 'magnet' ? (
                        <Check className="w-4 h-4 text-emerald-600" />
                      ) : (
                        <Copy className="w-4 h-4" />
                      )}
                      {copiedField === 'magnet' ? 'Lien Magnet copié' : 'Copier le Magnet'}
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => onDownload(entry, bytes)}
                    className="h-10 px-3.5 rounded-xl border border-slate-200 bg-white text-slate-700 text-xs sm:text-sm font-medium hover:bg-slate-50 transition-colors flex items-center gap-1.5"
                  >
                    <Download className="w-4 h-4" />
                    Télécharger (.torrent)
                  </button>
                </div>

                {!openCapabilities.androidNative && !openCapabilities.desktopBridge && (
                  <p className="text-xs text-slate-500 leading-relaxed">
                    Depuis le navigateur web, utilisez le bouton Magnet pour lancer votre client
                    torrent (qBittorrent, Transmission, µTorrent, Deluge, Flud…) ou téléchargez le
                    fichier <span className="font-mono">.torrent</span>.
                  </p>
                )}

                {torrentActionMsg && (
                  <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-800">
                    {torrentActionMsg}
                  </div>
                )}

                {torrentActionErr && (
                  <div
                    role="alert"
                    className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800"
                  >
                    {torrentActionErr}
                  </div>
                )}
              </div>

              {torrentLoading && (
                <div className="bg-white rounded-2xl border border-slate-200 p-6 text-center text-xs text-slate-500">
                  Analyse des métadonnées du fichier torrent…
                </div>
              )}

              {!torrentLoading && torrentMeta && (
                <>
                  <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
                    <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between gap-2">
                      <span className="text-xs sm:text-sm font-semibold text-slate-900">
                        Contenu du torrent ({torrentMeta.files.length} fichier
                        {torrentMeta.files.length > 1 ? 's' : ''})
                      </span>
                      <span className="text-xs font-medium text-slate-500 tabular-nums">
                        {formatBytes(torrentMeta.totalSize)}
                      </span>
                    </div>
                    <div className="divide-y divide-slate-100 max-h-[34vh] overflow-y-auto">
                      {torrentMeta.files.map((file, idx) => (
                        <div
                          key={`${file.path}-${idx}`}
                          className="px-4 py-2.5 flex items-center justify-between gap-3"
                        >
                          <span className="text-xs font-mono text-slate-800 truncate">
                            {file.path}
                          </span>
                          <span className="text-[11px] text-slate-500 tabular-nums shrink-0">
                            {formatBytes(file.length)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>

                  {(torrentMeta.infoHash ||
                    torrentMeta.createdBy ||
                    torrentMeta.comment ||
                    torrentMeta.creationDate) && (
                    <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-2.5 text-xs">
                      {torrentMeta.infoHash && (
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-slate-500 shrink-0">Info Hash (SHA-1)</span>
                          <div className="flex items-center gap-1.5 min-w-0">
                            <code className="font-mono text-[11px] text-slate-800 truncate">
                              {torrentMeta.infoHash}
                            </code>
                            <button
                              type="button"
                              onClick={() =>
                                void handleCopyTorrentValue(torrentMeta.infoHash, 'hash')
                              }
                              aria-label="Copier l’Info Hash"
                              className="p-1 rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-800 shrink-0"
                            >
                              {copiedField === 'hash' ? (
                                <Check className="w-3.5 h-3.5 text-emerald-600" />
                              ) : (
                                <Copy className="w-3.5 h-3.5" />
                              )}
                            </button>
                          </div>
                        </div>
                      )}
                      {torrentMeta.createdBy && (
                        <div className="flex items-center justify-between gap-3">
                          <span className="text-slate-500 shrink-0">Créé avec</span>
                          <span className="text-slate-800 truncate">{torrentMeta.createdBy}</span>
                        </div>
                      )}
                      {torrentMeta.creationDate && (
                        <div className="flex items-center justify-between gap-3">
                          <span className="text-slate-500 shrink-0">Date de création</span>
                          <span className="text-slate-800 tabular-nums">
                            {new Date(torrentMeta.creationDate).toLocaleDateString('fr-FR', {
                              day: '2-digit',
                              month: 'short',
                              year: 'numeric',
                            })}
                          </span>
                        </div>
                      )}
                      {torrentMeta.comment && (
                        <div className="pt-1 border-t border-slate-100 space-y-1">
                          <span className="text-slate-500 block">Commentaire</span>
                          <p className="text-slate-700 break-words">{torrentMeta.comment}</p>
                        </div>
                      )}
                    </div>
                  )}

                  {torrentMeta.trackers.length > 0 && (
                    <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
                      <button
                        type="button"
                        onClick={() => setTorrentShowTrackers((v) => !v)}
                        className="w-full px-4 py-3 flex items-center justify-between gap-2 text-left hover:bg-slate-50 transition-colors"
                      >
                        <span className="text-xs sm:text-sm font-semibold text-slate-900 flex items-center gap-2">
                          <Globe className="w-4 h-4 text-slate-500" />
                          Trackers ({torrentMeta.trackers.length})
                        </span>
                        <span className="text-xs font-medium text-sky-600">
                          {torrentShowTrackers ? 'Masquer' : 'Afficher'}
                        </span>
                      </button>
                      {torrentShowTrackers && (
                        <div className="border-t border-slate-100 divide-y divide-slate-100 max-h-48 overflow-y-auto">
                          {torrentMeta.trackers.map((tr) => (
                            <div
                              key={tr}
                              className="px-4 py-2 text-[11px] font-mono text-slate-700 break-all"
                            >
                              {tr}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </>
              )}

              <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
                <button
                  type="button"
                  onClick={() => setTorrentShowHex((v) => !v)}
                  className="w-full px-4 py-2.5 flex items-center justify-between gap-2 text-left hover:bg-slate-50 transition-colors"
                >
                  <span className="text-xs font-medium text-slate-600">
                    Inspecteur binaire hexadécimal ({formatBytes(bytes.byteLength)})
                  </span>
                  <span className="text-xs font-medium text-sky-600">
                    {torrentShowHex ? 'Masquer' : 'Afficher'}
                  </span>
                </button>
                {torrentShowHex && (
                  <div className="border-t border-slate-100 p-3">
                    <pre className="p-3 rounded-xl bg-slate-950 text-slate-100 text-[11px] font-mono overflow-x-auto max-h-[40vh] leading-relaxed">
                      {hexDump || 'Fichier vide.'}
                    </pre>
                  </div>
                )}
              </div>
            </div>
          )}

          {entry.kind === 'document' && !isTorrentFile && isBinaryDocument && (
            <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <FileText className="w-4 h-4 text-sky-600" />
                  <p className="text-xs sm:text-sm font-semibold text-slate-900">
                    Inspecteur binaire intégré ({formatBytes(bytes.byteLength)})
                  </p>
                </div>
                <span className="text-[11px] font-mono text-slate-500">
                  {entry.mimeType || 'application/octet-stream'}
                </span>
              </div>
              <pre className="p-3 rounded-xl bg-slate-950 text-slate-100 text-[11px] font-mono overflow-x-auto max-h-[56vh] leading-relaxed">
                {hexDump || 'Fichier vide.'}
              </pre>
            </div>
          )}

          {(entry.kind === 'apk' || entry.kind === 'archive') && (
            <div className="space-y-4">
              {entry.kind === 'apk' && (
                <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
                  <div className="flex items-center gap-4">
                    <div className="w-14 h-14 rounded-2xl bg-[#8BC34A] text-white flex items-center justify-center shrink-0">
                      <Package className="w-7 h-7" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-base font-semibold text-slate-900 truncate">
                        {entry.name}
                      </p>
                      <p className="text-xs font-mono text-slate-500 mt-0.5 truncate">
                        {entry.apkPackage || 'Application Android'} · v{entry.apkVersion || '1.0'}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => onDownload(entry, bytes)}
                      className="h-9 px-3.5 rounded-xl bg-[#7CB342] text-white text-xs font-semibold hover:bg-[#689F38] transition-colors flex items-center gap-1.5 shrink-0"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Installer / Partager
                    </button>
                  </div>
                </div>
              )}

              <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Archive className="w-4 h-4 text-amber-600" />
                    <span className="text-xs sm:text-sm font-semibold text-slate-900">
                      Contenu de l’archive
                      {zipEntries ? ` (${zipEntries.length} fichier${zipEntries.length > 1 ? 's' : ''})` : ''}
                    </span>
                  </div>
                  {selectedZipChild && (
                    <button
                      type="button"
                      onClick={() => setSelectedZipChild(null)}
                      className="text-xs font-semibold text-sky-600 hover:text-sky-700"
                    >
                      ← Liste des fichiers
                    </button>
                  )}
                </div>

                {zipLoading ? (
                  <div className="py-10 text-center text-xs text-slate-500">
                    Lecture du contenu de l’archive en cours...
                  </div>
                ) : selectedZipChild ? (
                  <div className="p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-mono font-semibold text-slate-800 truncate">
                        {selectedZipChild.path}
                      </p>
                      <span className="text-[11px] text-slate-500 tabular-nums shrink-0">
                        {formatBytes(selectedZipChild.bytes.byteLength)}
                      </span>
                    </div>
                    {zipChildUrl && detectKindFromFilename(selectedZipChild.path) === 'image' ? (
                      <div className="flex justify-center bg-slate-50 p-3 rounded-xl">
                        <img
                          src={zipChildUrl}
                          alt={selectedZipChild.path}
                          className="max-h-[48vh] object-contain rounded-lg"
                        />
                      </div>
                    ) : zipChildUrl && detectKindFromFilename(selectedZipChild.path) === 'pdf' ? (
                      <iframe
                        title={selectedZipChild.path}
                        src={zipChildUrl}
                        className="w-full h-[50vh] rounded-xl border border-slate-200"
                      />
                    ) : (
                      <pre className="p-3 rounded-xl bg-slate-950 text-slate-100 text-[11px] font-mono overflow-auto max-h-[48vh] whitespace-pre-wrap break-all">
                        {selectedChildText}
                      </pre>
                    )}
                  </div>
                ) : zipEntries && zipEntries.length > 0 ? (
                  <div className="divide-y divide-slate-100 max-h-[48vh] overflow-y-auto">
                    {zipEntries.map((child) => (
                      <button
                        key={child.path}
                        type="button"
                        onClick={() => setSelectedZipChild(child)}
                        className="w-full px-4 py-2.5 flex items-center justify-between gap-3 hover:bg-slate-50 text-left transition-colors"
                      >
                        <span className="text-xs font-mono text-slate-800 truncate">
                          {child.path}
                        </span>
                        <span className="text-[11px] text-slate-500 tabular-nums shrink-0">
                          {formatBytes(child.bytes.byteLength)}
                        </span>
                      </button>
                    ))}
                  </div>
                ) : (
                  <div className="p-4 space-y-3">
                    <p className="text-xs text-slate-600">
                      {zipError || 'Archive binaire — aperçu des octets ci-dessous.'}
                    </p>
                    {hexDump && (
                      <pre className="p-3 rounded-xl bg-slate-950 text-slate-100 text-[11px] font-mono overflow-x-auto max-h-[40vh]">
                        {hexDump}
                      </pre>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
