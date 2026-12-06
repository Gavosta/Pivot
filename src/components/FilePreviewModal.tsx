import React, { useEffect, useState } from 'react';
import { Download, Package, Save, X } from 'lucide-react';
import type { FileEntry } from '../types/files';
import { formatBytes, formatDateRelative, getNativeMediaUrl } from '../services/fileStore';

interface FilePreviewModalProps {
  entry: FileEntry;
  bytes: Uint8Array;
  onClose: () => void;
  onDownload: (entry: FileEntry, bytes: Uint8Array) => void;
  onSaveText?: (id: string, newBytes: Uint8Array) => Promise<void>;
}

export const FilePreviewModal: React.FC<FilePreviewModalProps> = ({
  entry,
  bytes,
  onClose,
  onDownload,
  onSaveText,
}) => {
  const [objectUrl, setObjectUrl] = useState<string>('');
  const [textContent, setTextContent] = useState<string>('');
  const [savingText, setSavingText] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);

  useEffect(() => {
    if (entry.kind === 'image' || entry.kind === 'audio' || entry.kind === 'video') {
      const nativeUrl = getNativeMediaUrl(entry);
      if (nativeUrl && (bytes.byteLength === 0 || entry.kind === 'video')) {
        setObjectUrl(nativeUrl);
        return;
      }
      if (bytes.byteLength > 0) {
        const copy = new Uint8Array(bytes.byteLength);
        copy.set(bytes);
        const blob = new Blob([copy.buffer], { type: entry.mimeType });
        const url = URL.createObjectURL(blob);
        setObjectUrl(url);
        return () => URL.revokeObjectURL(url);
      }
      return;
    }

    if (entry.kind === 'document') {
      const decoded = new TextDecoder().decode(bytes);
      setTextContent(decoded);
    }
  }, [entry, bytes]);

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

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/65 backdrop-blur-sm flex items-center justify-center p-3 sm:p-6">
      <div className="w-full max-w-2xl bg-white rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        <div className="flex items-center justify-between gap-3 px-5 py-3.5 border-b border-slate-100">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-slate-900 truncate">
              {entry.name}
            </h2>
            <p className="text-xs text-slate-500 tabular-nums">
              {formatBytes(entry.size)} · {formatDateRelative(entry.modifiedAt)}
            </p>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => onDownload(entry, bytes)}
              aria-label="Télécharger"
              className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl text-slate-600 hover:bg-slate-100 transition-colors"
            >
              <Download className="w-5 h-5" />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Fermer"
              className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl text-slate-600 hover:bg-slate-100 transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        <div className="p-5 overflow-y-auto flex-1 bg-slate-50/70">
          {entry.kind === 'image' && objectUrl && (
            <div className="flex items-center justify-center">
              <img
                src={objectUrl}
                alt={entry.name}
                className="max-h-[65vh] rounded-xl object-contain shadow-sm bg-white"
              />
            </div>
          )}

          {entry.kind === 'audio' && objectUrl && (
            <div className="py-8 flex flex-col items-center gap-4">
              <audio controls src={objectUrl} className="w-full max-w-md" />
            </div>
          )}

          {entry.kind === 'video' && objectUrl && (
            <video
              controls
              src={objectUrl}
              className="w-full max-h-[60vh] rounded-xl bg-black"
            />
          )}

          {entry.kind === 'document' && (
            <div className="space-y-3">
              <textarea
                value={textContent}
                onChange={(e) => setTextContent(e.target.value)}
                rows={12}
                className="w-full rounded-xl border border-slate-200 bg-white p-4 text-sm font-mono text-slate-800 focus:outline-none focus:ring-2 focus:ring-sky-500"
              />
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

          {entry.kind === 'apk' && (
            <div className="bg-white rounded-2xl border border-slate-200 p-6 space-y-5">
              <div className="flex items-center gap-4">
                <div className="w-16 h-16 rounded-2xl bg-[#8BC34A] text-white flex items-center justify-center shrink-0">
                  <Package className="w-8 h-8" />
                </div>
                <div className="min-w-0">
                  <p className="text-base font-semibold text-slate-900 truncate">
                    {entry.name}
                  </p>
                  <p className="text-xs font-mono text-slate-500 mt-0.5">
                    {entry.apkPackage || 'com.android.package'} · v{entry.apkVersion || '1.0.0'}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 text-sm pt-2 border-t border-slate-100">
                <div>
                  <span className="text-xs text-slate-500">Taille du paquet</span>
                  <p className="font-semibold text-slate-900 tabular-nums">
                    {formatBytes(entry.size)}
                  </p>
                </div>
                <div>
                  <span className="text-xs text-slate-500">Architecture</span>
                  <p className="font-semibold text-slate-900">
                    arm64-v8a / armeabi-v7a
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => onDownload(entry, bytes)}
                className="w-full h-11 rounded-xl bg-[#7CB342] text-white text-sm font-semibold hover:bg-[#689F38] transition-colors flex items-center justify-center gap-2"
              >
                <Download className="w-4 h-4" />
                Exporter / Installer le paquet APK
              </button>
            </div>
          )}

          {entry.kind === 'archive' && (
            <div className="py-10 text-center space-y-3">
              <p className="text-sm text-slate-600">
                Fichier binaire / archive ({formatBytes(entry.size)}).
              </p>
              <button
                type="button"
                onClick={() => onDownload(entry, bytes)}
                className="h-10 px-5 rounded-xl bg-slate-900 text-white text-sm font-medium hover:bg-slate-800"
              >
                Télécharger le fichier
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
