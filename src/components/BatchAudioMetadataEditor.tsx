import React from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Calendar,
  Check,
  Disc3,
  Loader2,
  Mic,
  Pencil,
  RotateCcw,
  Save,
  ShieldCheck,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import type { FileEntry } from '../types/files';
import { formatBytes } from '../services/fileStore';
import { FileThumbnail } from './FileThumbnail';

export type BatchEditableField =
  | 'album'
  | 'artist'
  | 'albumArtist'
  | 'year'
  | 'composer';

export const BATCH_EDITABLE_FIELDS: BatchEditableField[] = [
  'album',
  'artist',
  'albumArtist',
  'year',
  'composer',
];

export interface BatchFieldSnapshot {
  commonValue: string;
  mixed: boolean;
  value: string;
  touched: boolean;
  cleared: boolean;
}

export type BatchTrackStatus =
  | 'pending'
  | 'saving'
  | 'saved'
  | 'skipped'
  | 'readonly'
  | 'error';

export interface BatchAudioMetadataEditorProps {
  tracks: FileEntry[];
  fields: Record<BatchEditableField, BatchFieldSnapshot>;
  loadingProgress: { done: number; total: number } | null;
  savingProgress: { done: number; total: number } | null;
  trackStatuses: Record<string, { status: BatchTrackStatus; message?: string }>;
  summaryMessage: string | null;
  summaryKind: 'success' | 'warning' | 'error' | null;
  needsAllFilesAccess: boolean;
  isNativeAndroid: boolean;
  onRequestAllFilesAccess: () => Promise<void> | void;
  onFieldChange: (field: BatchEditableField, value: string) => void;
  onFieldClear: (field: BatchEditableField) => void;
  onFieldRevert: (field: BatchEditableField) => void;
  onApply: () => void;
  onRemoveTrack: (trackId: string) => void;
  onClearSelection: () => void;
  onSwitchToSingle: () => void;
  onBackMobile: () => void;
}

const FIELD_CONFIG: Array<{
  key: BatchEditableField;
  label: string;
  placeholder: string;
  mixedPlaceholder: string;
  inputMode?: React.HTMLAttributes<HTMLInputElement>['inputMode'];
  icon: React.ComponentType<{ className?: string }>;
}> = [
  {
    key: 'album',
    label: 'Album',
    placeholder: "Nom de l'album",
    mixedPlaceholder: 'Valeurs multiples — laisser tel quel pour conserver',
    icon: Disc3,
  },
  {
    key: 'artist',
    label: 'Artiste',
    placeholder: 'Artiste',
    mixedPlaceholder: 'Valeurs multiples — laisser tel quel pour conserver',
    icon: Mic,
  },
  {
    key: 'albumArtist',
    label: "Artiste de l'album",
    placeholder: "Artiste de l'album",
    mixedPlaceholder: 'Valeurs multiples — laisser tel quel pour conserver',
    icon: Users,
  },
  {
    key: 'year',
    label: 'Année',
    placeholder: 'ex. 2026',
    mixedPlaceholder: 'Années multiples — laisser tel quel pour conserver',
    inputMode: 'numeric',
    icon: Calendar,
  },
  {
    key: 'composer',
    label: 'Compositeur',
    placeholder: 'Compositeur',
    mixedPlaceholder: 'Valeurs multiples — laisser tel quel pour conserver',
    icon: Pencil,
  },
];

const STATUS_META: Record<
  BatchTrackStatus,
  { label: string; className: string }
> = {
  pending: { label: 'Prêt', className: 'text-slate-500 bg-slate-100' },
  saving: { label: 'Écriture…', className: 'text-sky-700 bg-sky-100' },
  saved: { label: 'Enregistré', className: 'text-emerald-700 bg-emerald-100' },
  skipped: { label: 'Ignoré', className: 'text-amber-700 bg-amber-100' },
  readonly: { label: 'Lecture seule', className: 'text-rose-700 bg-rose-100' },
  error: { label: 'Erreur', className: 'text-rose-700 bg-rose-100' },
};

export const BatchAudioMetadataEditor: React.FC<BatchAudioMetadataEditorProps> = ({
  tracks,
  fields,
  loadingProgress,
  savingProgress,
  trackStatuses,
  summaryMessage,
  summaryKind,
  needsAllFilesAccess,
  isNativeAndroid,
  onRequestAllFilesAccess,
  onFieldChange,
  onFieldClear,
  onFieldRevert,
  onApply,
  onRemoveTrack,
  onClearSelection,
  onSwitchToSingle,
  onBackMobile,
}) => {
  const isLoading = Boolean(loadingProgress);
  const isSaving = Boolean(savingProgress);
  const touchedCount = BATCH_EDITABLE_FIELDS.filter(
    (key) => fields[key].touched || fields[key].cleared
  ).length;
  const canApply = tracks.length > 0 && touchedCount > 0 && !isLoading && !isSaving;

  const progressPct = savingProgress
    ? Math.round((savingProgress.done / Math.max(1, savingProgress.total)) * 100)
    : loadingProgress
      ? Math.round((loadingProgress.done / Math.max(1, loadingProgress.total)) * 100)
      : 0;

  return (
    <div>
      {/* Top Batch Editor Bar */}
      <div className="bg-slate-800 text-white px-3.5 sm:px-4 py-3 flex items-center justify-between gap-2.5">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={onBackMobile}
            aria-label="Retour à la liste"
            className="lg:hidden min-w-[40px] min-h-[40px] rounded-xl bg-white/10 hover:bg-white/20 flex items-center justify-center shrink-0"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <div className="min-w-0">
            <p className="text-sm sm:text-base font-semibold truncate">
              Édition groupée · {tracks.length} piste{tracks.length > 1 ? 's' : ''}
            </p>
            <p className="text-[11px] text-slate-300 truncate">
              Album, Artiste, Artiste de l’album, Année, Compositeur
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            disabled={isSaving}
            onClick={onSwitchToSingle}
            className="h-9 px-2.5 rounded-xl bg-white/15 hover:bg-white/25 disabled:opacity-50 text-white text-xs font-semibold whitespace-nowrap"
          >
            <span className="hidden sm:inline">Mode individuel</span>
            <span className="sm:hidden">1 piste</span>
          </button>
          <button
            type="button"
            disabled={!canApply}
            onClick={onApply}
            className="h-9 px-3 rounded-xl bg-[#0284C7] hover:bg-sky-500 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
          >
            {isSaving ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Save className="w-3.5 h-3.5" />
            )}
            <span>
              {savingProgress
                ? `${savingProgress.done}/${savingProgress.total}`
                : `Appliquer (${tracks.length})`}
            </span>
          </button>
        </div>
      </div>

      {/* Progress bar while loading or saving */}
      {(isLoading || isSaving) && (
        <div className="h-1 bg-slate-200 overflow-hidden">
          <div
            className={`h-full transition-all duration-200 ${
              isSaving ? 'bg-[#0284C7]' : 'bg-teal-500'
            }`}
            style={{ width: `${progressPct}%` }}
          />
        </div>
      )}

      {/* Status Banner */}
      <div className="p-4 border-b border-slate-100 bg-slate-50/70 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 min-w-0">
            {loadingProgress ? (
              <span className="inline-flex items-center gap-1.5 text-slate-600 font-medium">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-teal-600 shrink-0" />
                Lecture des tags existants ({loadingProgress.done}/{loadingProgress.total})…
              </span>
            ) : savingProgress ? (
              <span className="inline-flex items-center gap-1.5 text-sky-700 font-semibold">
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                Enregistrement sur {savingProgress.done}/{savingProgress.total} piste(s)…
              </span>
            ) : summaryMessage ? (
              <span
                className={`inline-flex items-center gap-1.5 font-semibold ${
                  summaryKind === 'success'
                    ? 'text-emerald-700'
                    : summaryKind === 'warning'
                      ? 'text-amber-700'
                      : 'text-rose-700'
                }`}
              >
                {summaryKind === 'success' ? (
                  <Check className="w-3.5 h-3.5 shrink-0" />
                ) : (
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                )}
                {summaryMessage}
              </span>
            ) : touchedCount > 0 ? (
              <span className="inline-flex items-center gap-1.5 text-sky-700 font-semibold">
                <Check className="w-3.5 h-3.5 shrink-0" />
                {touchedCount} champ{touchedCount > 1 ? 's' : ''} prêt
                {touchedCount > 1 ? 's' : ''} à être appliqué
                {touchedCount > 1 ? 's' : ''} aux {tracks.length} pistes
              </span>
            ) : (
              <span className="text-slate-600">
                Seuls les champs modifiés seront réécrits. Les titres, numéros de piste, pochettes et paroles restent intacts.
              </span>
            )}
          </div>

          {needsAllFilesAccess && isNativeAndroid && (
            <button
              type="button"
              onClick={() => void onRequestAllFilesAccess()}
              className="h-8 px-3 rounded-lg bg-amber-600 text-white hover:bg-amber-700 text-xs font-semibold inline-flex items-center gap-1.5 shrink-0"
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              Autoriser Admin Android
            </button>
          )}
        </div>
      </div>

      {/* 5 Requested Batch Fields (matching single-track divider list style) */}
      <div className="divide-y divide-slate-200/80 px-4 sm:px-5 pb-2">
        {FIELD_CONFIG.map(({ key, label, placeholder, mixedPlaceholder, inputMode, icon: Icon }) => {
          const state = fields[key];
          const isModified = state.touched || state.cleared;
          const displayValue = state.cleared ? '' : state.value;
          const effectivePlaceholder = state.cleared
            ? 'Sera effacé sur toutes les pistes sélectionnées'
            : state.mixed && !state.touched
              ? mixedPlaceholder
              : placeholder;

          return (
            <div key={key} className="py-3.5 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="text-[11px] font-medium text-slate-500">{label}</span>
                  {state.cleared ? (
                    <span className="text-[10px] font-semibold text-rose-700 bg-rose-50 px-1.5 py-0.5 rounded">
                      Effacé
                    </span>
                  ) : state.touched ? (
                    <span className="text-[10px] font-semibold text-sky-700 bg-sky-50 px-1.5 py-0.5 rounded">
                      Modifié
                    </span>
                  ) : state.mixed ? (
                    <span className="text-[10px] font-semibold text-amber-700 bg-amber-50 px-1.5 py-0.5 rounded">
                      Valeurs multiples
                    </span>
                  ) : null}
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  {isModified && (
                    <button
                      type="button"
                      disabled={isSaving}
                      onClick={() => onFieldRevert(key)}
                      className="text-[11px] font-medium text-slate-500 hover:text-slate-800 inline-flex items-center gap-1 disabled:opacity-50"
                      title="Conserver les valeurs actuelles de chaque piste"
                    >
                      <RotateCcw className="w-3 h-3" />
                      Annuler
                    </button>
                  )}
                  {!state.cleared && (state.value || state.mixed) && (
                    <button
                      type="button"
                      disabled={isSaving || isLoading}
                      onClick={() => onFieldClear(key)}
                      className="text-[11px] font-medium text-rose-600 hover:text-rose-800 inline-flex items-center gap-1 disabled:opacity-50"
                      title={`Effacer « ${label} » sur toutes les pistes sélectionnées`}
                    >
                      <Trash2 className="w-3 h-3" />
                      Vider
                    </button>
                  )}
                </div>
              </div>

              <label className="flex items-center justify-between gap-3">
                <input
                  type="text"
                  inputMode={inputMode}
                  disabled={isLoading || isSaving}
                  value={displayValue}
                  onChange={(e) => onFieldChange(key, e.target.value)}
                  placeholder={effectivePlaceholder}
                  className={`w-full bg-transparent text-sm sm:text-base font-medium placeholder:font-normal focus:outline-none disabled:opacity-60 ${
                    state.cleared
                      ? 'placeholder:text-rose-500 text-rose-700'
                      : state.mixed && !state.touched
                        ? 'placeholder:text-amber-600/80 text-slate-900'
                        : 'placeholder:text-slate-400 text-slate-900'
                  }`}
                />
                <Icon className="w-4 h-4 text-slate-500 shrink-0" />
              </label>
            </div>
          );
        })}
      </div>

      {/* Primary Action Row */}
      <div className="px-4 sm:px-5 py-3 border-t border-slate-100 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          disabled={isSaving}
          onClick={onClearSelection}
          className="h-9 px-3 rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 disabled:opacity-50 text-xs font-semibold"
        >
          Annuler la sélection
        </button>
        <button
          type="button"
          disabled={!canApply}
          onClick={onApply}
          className="h-9 px-4 rounded-xl bg-teal-600 hover:bg-teal-700 disabled:opacity-50 text-white text-xs sm:text-sm font-semibold flex items-center gap-1.5"
        >
          {savingProgress ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" />
              Enregistrement {savingProgress.done}/{savingProgress.total}…
            </>
          ) : (
            <>
              <Check className="w-4 h-4" />
              Appliquer aux {tracks.length} pistes
            </>
          )}
        </button>
      </div>

      {/* Selected Tracks List */}
      <div className="border-t border-slate-200/80">
        <div className="px-4 sm:px-5 py-2.5 bg-slate-50/60 flex items-center justify-between gap-2">
          <p className="text-[11px] font-semibold text-slate-600 uppercase tracking-wider">
            Pistes incluses ({tracks.length})
          </p>
        </div>
        <div className="divide-y divide-slate-100 max-h-64 overflow-y-auto">
          {tracks.map((track) => {
            const ext = (track.name.split('.').pop() || 'AUDIO').toUpperCase();
            const st = trackStatuses[track.id];
            const statusInfo = st ? STATUS_META[st.status] : STATUS_META.pending;
            return (
              <div
                key={track.id}
                className="px-4 sm:px-5 py-2 flex items-center gap-3 hover:bg-slate-50/80"
              >
                <FileThumbnail entry={track} variant="compact" />
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-semibold text-slate-900 truncate">
                    {track.name}
                  </p>
                  <p className="text-[11px] text-slate-500 truncate tabular-nums">
                    {ext} · {formatBytes(track.size)}
                    {track.parentFolderName ? ` · ${track.parentFolderName}` : ''}
                    {st?.message ? ` · ${st.message}` : ''}
                  </p>
                </div>
                {st && (
                  <span
                    className={`text-[10px] font-semibold px-2 py-0.5 rounded-md shrink-0 ${statusInfo.className}`}
                  >
                    {statusInfo.label}
                  </span>
                )}
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={() => onRemoveTrack(track.id)}
                  aria-label={`Retirer ${track.name} de la sélection`}
                  title="Retirer de l'édition groupée"
                  className="w-7 h-7 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 disabled:opacity-40 flex items-center justify-center shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
