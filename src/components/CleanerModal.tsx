import React, { useState } from 'react';
import { CheckCircle2, Sparkles, Trash2, X } from 'lucide-react';
import type { FileEntry } from '../types/files';
import { formatBytes } from '../services/fileStore';

interface CleanerModalProps {
  files: FileEntry[];
  onClose: () => void;
  onClean: (options: { cleanCache: boolean; emptyTrash: boolean }) => Promise<number>;
}

export const CleanerModal: React.FC<CleanerModalProps> = ({
  files,
  onClose,
  onClean,
}) => {
  const [cleanCache, setCleanCache] = useState(true);
  const [emptyTrash, setEmptyTrash] = useState(true);
  const [cleaning, setCleaning] = useState(false);
  const [freedResult, setFreedResult] = useState<number | null>(null);

  const cacheBytes = files
    .filter((f) => !f.trashed && f.isCache && f.kind !== 'folder')
    .reduce((acc, f) => acc + f.size, 0);
  const trashItems = files.filter((f) => f.trashed);
  const trashBytes = trashItems.reduce((acc, f) => acc + f.size, 0);

  const selectedBytes =
    (cleanCache ? cacheBytes : 0) + (emptyTrash ? trashBytes : 0);

  const handleClean = async () => {
    setCleaning(true);
    try {
      const freed = await onClean({ cleanCache, emptyTrash });
      setFreedResult(freed);
    } finally {
      setCleaning(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="w-full sm:max-w-md bg-white rounded-t-3xl sm:rounded-2xl shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100">
          <div className="flex items-center gap-2.5">
            <Sparkles className="w-5 h-5 text-sky-600" />
            <h2 className="text-base font-semibold text-slate-900">
              Nettoyeur de stockage
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer"
            className="min-w-[44px] min-h-[44px] -mr-2 flex items-center justify-center rounded-full text-slate-500 hover:bg-slate-100"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {freedResult !== null ? (
            <div className="py-6 text-center space-y-3">
              <div className="w-14 h-14 mx-auto rounded-full bg-emerald-50 text-emerald-600 flex items-center justify-center">
                <CheckCircle2 className="w-8 h-8" />
              </div>
              <p className="text-lg font-semibold text-slate-900">
                Nettoyage terminé
              </p>
              <p className="text-sm text-slate-600 tabular-nums">
                {formatBytes(freedResult)} libérés sur le stockage principal.
              </p>
              <button
                type="button"
                onClick={onClose}
                className="mt-2 w-full h-11 rounded-xl bg-slate-900 text-white text-sm font-medium hover:bg-slate-800 transition-colors"
              >
                Terminer
              </button>
            </div>
          ) : (
            <>
              <div className="rounded-xl bg-sky-50/70 border border-sky-100 p-4 flex items-center justify-between">
                <div>
                  <p className="text-xs font-medium text-sky-800">
                    Espace récupérable
                  </p>
                  <p className="text-2xl font-bold text-slate-900 tabular-nums mt-0.5">
                    {formatBytes(selectedBytes)}
                  </p>
                </div>
                <Trash2 className="w-7 h-7 text-sky-600" />
              </div>

              <label className="flex items-center justify-between p-3.5 rounded-xl border border-slate-200 cursor-pointer hover:bg-slate-50 transition-colors">
                <div className="flex items-center gap-3">
                  <input
                    type="checkbox"
                    checked={cleanCache}
                    onChange={(e) => setCleanCache(e.target.checked)}
                    className="w-5 h-5 accent-sky-600 rounded"
                  />
                  <div>
                    <p className="text-sm font-medium text-slate-900">
                      Cache système &amp; miniatures
                    </p>
                    <p className="text-xs text-slate-500">
                      Fichiers temporaires Android
                    </p>
                  </div>
                </div>
                <span className="text-sm font-semibold text-slate-700 tabular-nums">
                  {formatBytes(cacheBytes)}
                </span>
              </label>

              <label className="flex items-center justify-between p-3.5 rounded-xl border border-slate-200 cursor-pointer hover:bg-slate-50 transition-colors">
                <div className="flex items-center gap-3">
                  <input
                    type="checkbox"
                    checked={emptyTrash}
                    onChange={(e) => setEmptyTrash(e.target.checked)}
                    className="w-5 h-5 accent-sky-600 rounded"
                  />
                  <div>
                    <p className="text-sm font-medium text-slate-900">
                      Vider la Corbeille
                    </p>
                    <p className="text-xs text-slate-500">
                      {trashItems.length} élément{trashItems.length > 1 ? 's' : ''} supprimé{trashItems.length > 1 ? 's' : ''}
                    </p>
                  </div>
                </div>
                <span className="text-sm font-semibold text-slate-700 tabular-nums">
                  {formatBytes(trashBytes)}
                </span>
              </label>

              <div className="flex items-center gap-3 pt-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="flex-1 h-11 rounded-xl border border-slate-200 text-slate-700 text-sm font-medium hover:bg-slate-50 transition-colors"
                >
                  Annuler
                </button>
                <button
                  type="button"
                  disabled={cleaning || selectedBytes === 0}
                  onClick={handleClean}
                  className="flex-1 h-11 rounded-xl bg-sky-600 text-white text-sm font-semibold hover:bg-sky-700 disabled:opacity-50 transition-colors"
                >
                  {cleaning ? 'Nettoyage...' : 'Nettoyer maintenant'}
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
