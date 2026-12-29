import React from 'react';
import { AlertTriangle, FileText, Folder, X } from 'lucide-react';

export type TransferConflictResolution = 'overwrite' | 'keep-both' | 'skip' | 'cancel';

export interface TransferConflictItem {
  name: string;
  isDirectory?: boolean;
}

export interface TransferConflictRequest {
  conflicts: TransferConflictItem[];
  destinationLabel: string;
  mode: 'copy' | 'move';
  totalCount: number;
}

interface TransferConflictModalProps {
  request: TransferConflictRequest | null;
  onResolve: (resolution: TransferConflictResolution) => void;
}

export const TransferConflictModal: React.FC<TransferConflictModalProps> = ({
  request,
  onResolve,
}) => {
  if (!request || request.conflicts.length === 0) return null;

  const isSingle = request.conflicts.length === 1;
  const first = request.conflicts[0];
  const visibleConflicts = request.conflicts.slice(0, 6);
  const remainingCount = request.conflicts.length - visibleConflicts.length;
  const actionLabel = request.mode === 'move' ? 'déplacer' : 'copier';

  return (
    <div
      className="fixed inset-0 z-[120] flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-[2px]"
      role="presentation"
      onClick={() => onResolve('cancel')}
    >
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="transfer-conflict-title"
        aria-describedby="transfer-conflict-desc"
        className="w-full max-w-md overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 bg-amber-50/70 px-5 py-4">
          <div className="flex items-start gap-3 min-w-0">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-100 text-amber-700">
              <AlertTriangle className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h2
                id="transfer-conflict-title"
                className="text-sm sm:text-base font-bold text-slate-900"
              >
                {isSingle
                  ? `${first.isDirectory ? 'Ce dossier' : 'Ce fichier'} existe déjà`
                  : `${request.conflicts.length} éléments existent déjà`}
              </h2>
              <p
                id="transfer-conflict-desc"
                className="mt-1 text-xs text-slate-600 leading-relaxed"
              >
                {isSingle
                  ? `Un élément portant le nom « ${first.name} » se trouve déjà dans « ${request.destinationLabel} ». Voulez-vous l'écraser avant de ${actionLabel} ?`
                  : `${request.conflicts.length} sur ${request.totalCount} éléments portent déjà le même nom dans « ${request.destinationLabel} ». Voulez-vous les écraser avant de ${actionLabel} ?`}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onResolve('cancel')}
            aria-label="Fermer"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-amber-100/70 hover:text-slate-700 shrink-0"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-48 overflow-y-auto divide-y divide-slate-100 px-5 py-2">
          {visibleConflicts.map((item, idx) => (
            <div key={`${item.name}-${idx}`} className="flex items-center gap-2.5 py-2">
              {item.isDirectory ? (
                <Folder className="h-4 w-4 shrink-0 text-amber-600" />
              ) : (
                <FileText className="h-4 w-4 shrink-0 text-sky-600" />
              )}
              <span className="truncate text-xs font-medium text-slate-800">{item.name}</span>
            </div>
          ))}
          {remainingCount > 0 && (
            <p className="py-2 text-[11px] text-slate-500">
              + {remainingCount} autre{remainingCount > 1 ? 's' : ''} élément
              {remainingCount > 1 ? 's' : ''}
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-100 bg-slate-50 px-5 py-3.5">
          <button
            type="button"
            onClick={() => onResolve('cancel')}
            className="h-9 rounded-xl border border-slate-200 bg-white px-3.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
          >
            Annuler
          </button>
          {request.totalCount > request.conflicts.length && (
            <button
              type="button"
              onClick={() => onResolve('skip')}
              className="h-9 rounded-xl border border-slate-200 bg-white px-3.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
            >
              Ignorer doublons
            </button>
          )}
          <button
            type="button"
            onClick={() => onResolve('keep-both')}
            className="h-9 rounded-xl border border-sky-200 bg-sky-50 px-3.5 text-xs font-semibold text-sky-800 hover:bg-sky-100"
          >
            Garder les deux
          </button>
          <button
            type="button"
            onClick={() => onResolve('overwrite')}
            className="h-9 rounded-xl bg-amber-600 px-3.5 text-xs font-semibold text-white hover:bg-amber-700"
          >
            {isSingle ? 'Écraser' : 'Tout écraser'}
          </button>
        </div>
      </div>
    </div>
  );
};
