import React, { useEffect, useMemo, useState } from 'react';
import {
  Archive,
  Code2,
  Download,
  Eye,
  FileCode,
  FileText,
  Package,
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
import { extractZipArchive, type ZipFileEntry } from '../services/zipExtractor';

interface FilePreviewModalProps {
  entry: FileEntry;
  bytes: Uint8Array;
  previewUrl?: string;
  onClose: () => void;
  onDownload: (entry: FileEntry, bytes: Uint8Array) => void;
  onSaveText?: (id: string, newBytes: Uint8Array) => Promise<void>;
  onDelete?: () => Promise<void> | void;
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
  onSaveText,
  onDelete,
}) => {
  const [objectUrl, setObjectUrl] = useState<string>('');
  const [textContent, setTextContent] = useState<string>('');
  const [isBinaryDocument, setIsBinaryDocument] = useState(false);
  const [richPreviewMode, setRichPreviewMode] = useState<'rendered' | 'source'>('rendered');
  const [savingText, setSavingText] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  // Archive / APK in-app inspector
  const [zipEntries, setZipEntries] = useState<ZipFileEntry[] | null>(null);
  const [zipError, setZipError] = useState<string | null>(null);
  const [zipLoading, setZipLoading] = useState(false);
  const [selectedZipChild, setSelectedZipChild] = useState<ZipFileEntry | null>(null);
  const [zipChildUrl, setZipChildUrl] = useState<string>('');

  const lowerName = entry.name.toLowerCase();
  const isHtmlOrSvg =
    lowerName.endsWith('.html') ||
    lowerName.endsWith('.htm') ||
    lowerName.endsWith('.svg');
  const isZipLike =
    entry.kind === 'archive' ||
    entry.kind === 'apk' ||
    /\.(zip|jar|apk|xapk|aab|epub|cbz)$/i.test(lowerName);

  useEffect(() => {
    setSelectedZipChild(null);
    setZipEntries(null);
    setZipError(null);

    if (entry.kind === 'image' || entry.kind === 'audio' || entry.kind === 'video') {
      if (previewUrl) {
        setObjectUrl(previewUrl);
        return;
      }
      const nativeUrl = getNativeMediaUrl(entry);
      if (nativeUrl && (bytes.byteLength === 0 || entry.kind === 'video' || entry.kind === 'audio')) {
        setObjectUrl(nativeUrl);
        return;
      }
      if (bytes.byteLength > 0) {
        const copy = new Uint8Array(bytes.byteLength);
        copy.set(bytes);
        const blob = new Blob([copy.buffer], {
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
      const binary = isLikelyBinaryBytes(bytes);
      setIsBinaryDocument(binary);
      if (!binary) {
        const decoded = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
        setTextContent(decoded);
      } else {
        setTextContent('');
      }
    }
  }, [entry, bytes, previewUrl]);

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
      const copy = new Uint8Array(selectedZipChild.bytes.byteLength);
      copy.set(selectedZipChild.bytes);
      const url = URL.createObjectURL(new Blob([copy.buffer], { type: mime }));
      setZipChildUrl(url);
      return () => URL.revokeObjectURL(url);
    }
    setZipChildUrl('');
  }, [selectedZipChild]);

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

  const handleSaveText = async () => {
    if (!onSaveText) return;
    setSavingText(true);
    try {
      const encoded = new TextEncoder().encode(textContent);
      await onSaveText(entry.id, encoded);
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 2000);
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

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-sm flex items-center justify-center p-2.5 sm:p-6">
      <div className="w-full max-w-3xl bg-white rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
        <div className="flex items-center justify-between gap-3 px-4 sm:px-5 py-3.5 border-b border-slate-100">
          <div className="min-w-0">
            <h2 className="text-sm sm:text-base font-semibold text-slate-900 truncate">
              {entry.name}
            </h2>
            <p className="text-xs text-slate-500 tabular-nums truncate">
              {formatBytes(entry.size)} · {formatDateRelative(entry.modifiedAt)}
              {entry.parentFolderName ? ` · ${entry.parentFolderName}` : ''}
            </p>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {onDelete && (
              <button
                type="button"
                onClick={() => setConfirmDeleteOpen((v) => !v)}
                aria-label="Supprimer le fichier"
                title="Supprimer"
                className="h-10 px-3 rounded-xl bg-rose-50 text-rose-700 hover:bg-rose-100 text-xs font-semibold flex items-center gap-1.5 transition-colors"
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
              className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl text-slate-600 hover:bg-slate-100 transition-colors"
            >
              <Download className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Fermer"
              className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl text-slate-600 hover:bg-slate-100 transition-colors"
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

        <div className="p-4 sm:p-5 overflow-y-auto flex-1 bg-slate-50/70">
          {entry.kind === 'image' && objectUrl && (
            <div className="flex items-center justify-center">
              <img
                src={objectUrl}
                alt={entry.name}
                className="max-h-[70vh] rounded-xl object-contain shadow-sm bg-white"
              />
            </div>
          )}

          {entry.kind === 'audio' && objectUrl && (
            <div className="py-10 flex flex-col items-center gap-4 bg-white rounded-2xl border border-slate-200 p-6">
              <p className="text-sm font-semibold text-slate-800 truncate max-w-full">
                {entry.name}
              </p>
              <audio controls autoPlay src={objectUrl} className="w-full max-w-md" />
            </div>
          )}

          {entry.kind === 'video' && objectUrl && (
            <video
              controls
              playsInline
              autoPlay
              src={objectUrl}
              className="w-full max-h-[68vh] rounded-xl bg-black shadow-md"
            />
          )}

          {entry.kind === 'document' && !isBinaryDocument && (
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
                  readOnly={!onSaveText}
                  rows={16}
                  className="w-full rounded-xl border border-slate-200 bg-white p-4 text-xs sm:text-sm font-mono text-slate-800 focus:outline-none focus:ring-2 focus:ring-sky-500"
                />
              )}

              <div className="flex items-center justify-between">
                <span className="text-xs text-emerald-600 font-medium">
                  {savedNotice ? 'Modifications enregistrées.' : ''}
                </span>
                {onSaveText && (
                  <button
                    type="button"
                    onClick={handleSaveText}
                    disabled={savingText}
                    className="h-10 px-4 rounded-xl bg-sky-600 text-white text-sm font-medium hover:bg-sky-700 flex items-center gap-2"
                  >
                    <Save className="w-4 h-4" />
                    {savingText ? 'Enregistrement...' : 'Enregistrer le texte'}
                  </button>
                )}
              </div>
            </div>
          )}

          {entry.kind === 'document' && isBinaryDocument && (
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
