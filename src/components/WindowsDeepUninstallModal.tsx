import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  FileText,
  Folder,
  Loader2,
  Package,
  RefreshCw,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import type {
  InstalledAppEntry,
  WindowsAppDeepCleanResult,
  WindowsAppLeftoverItem,
} from '../types/files';
import { formatBytes } from '../services/fileStore';
import {
  cleanWindowsAppLeftovers,
  getDesktopAdminStatus,
  scanWindowsAppLeftovers,
  uninstallDesktopApp,
} from '../services/deviceSyncService';

interface WindowsDeepUninstallModalProps {
  app: InstalledAppEntry;
  onClose: () => void;
  onUninstalled: (message?: string) => void | Promise<void>;
}

const KIND_BADGE_CLASSES: Record<WindowsAppLeftoverItem['kind'], string> = {
  install: 'bg-rose-50 text-rose-700 border-rose-200',
  appdata: 'bg-amber-50 text-amber-800 border-amber-200',
  localappdata: 'bg-amber-50 text-amber-800 border-amber-200',
  programdata: 'bg-indigo-50 text-indigo-700 border-indigo-200',
  programfiles: 'bg-sky-50 text-sky-700 border-sky-200',
  userprofile: 'bg-purple-50 text-purple-700 border-purple-200',
  temp: 'bg-slate-100 text-slate-700 border-slate-200',
  shortcut: 'bg-teal-50 text-teal-700 border-teal-200',
};

export const WindowsDeepUninstallModal: React.FC<WindowsDeepUninstallModalProps> = ({
  app,
  onClose,
  onUninstalled,
}) => {
  const [scanning, setScanning] = useState(true);
  const [launchingUninstaller, setLaunchingUninstaller] = useState(false);
  const [uninstallerLaunched, setUninstallerLaunched] = useState(false);
  const [cleaning, setCleaning] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [items, setItems] = useState<WindowsAppLeftoverItem[]>([]);
  const [resolvedInstallLocation, setResolvedInstallLocation] = useState(
    app.installLocation || ''
  );
  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(new Set());
  const [scanError, setScanError] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [cleanResult, setCleanResult] = useState<WindowsAppDeepCleanResult | null>(null);
  const [useAdmin, setUseAdmin] = useState(true);
  const [isElevated, setIsElevated] = useState(false);

  useEffect(() => {
    void getDesktopAdminStatus()
      .then((status) => setIsElevated(Boolean(status.isElevated)))
      .catch(() => {});
  }, []);

  const runScan = useCallback(async () => {
    setScanning(true);
    setScanError(null);
    setConfirmDeleteOpen(false);
    try {
      const res = await scanWindowsAppLeftovers(app);
      setItems(res.items);
      if (res.installLocation) {
        setResolvedInstallLocation(res.installLocation);
      }
      const nextSelected = new Set<string>();
      for (const item of res.items) {
        if (item.defaultSelected) nextSelected.add(item.path);
      }
      setSelectedPaths(nextSelected);
    } catch (err) {
      setScanError(
        err instanceof Error
          ? err.message
          : 'Impossible d’analyser les dossiers résiduels.'
      );
      setItems([]);
      setSelectedPaths(new Set());
    } finally {
      setScanning(false);
    }
  }, [app]);

  useEffect(() => {
    void runScan();
  }, [runScan]);

  const totalBytes = useMemo(
    () => items.reduce((acc, item) => acc + (item.size || 0), 0),
    [items]
  );

  const selectedBytes = useMemo(
    () =>
      items.reduce(
        (acc, item) => acc + (selectedPaths.has(item.path) ? item.size || 0 : 0),
        0
      ),
    [items, selectedPaths]
  );

  const allSelected = items.length > 0 && selectedPaths.size === items.length;

  const toggleItem = (targetPath: string) => {
    setConfirmDeleteOpen(false);
    setSelectedPaths((prev) => {
      const next = new Set(prev);
      if (next.has(targetPath)) {
        next.delete(targetPath);
      } else {
        next.add(targetPath);
      }
      return next;
    });
  };

  const toggleAll = () => {
    setConfirmDeleteOpen(false);
    if (allSelected) {
      setSelectedPaths(new Set());
    } else {
      setSelectedPaths(new Set(items.map((item) => item.path)));
    }
  };

  const handleLaunchUninstaller = async () => {
    setLaunchingUninstaller(true);
    setActionMessage(null);
    setScanError(null);
    try {
      await uninstallDesktopApp(app, { asAdmin: useAdmin });
      setUninstallerLaunched(true);
      setActionMessage(
        app.uninstallString
          ? useAdmin && !isElevated
            ? 'Désinstallateur officiel lancé avec droits administrateur (UAC). Une fois terminé, cliquez sur « Réanalyser les dossiers ».'
            : 'Désinstallateur officiel lancé. Une fois terminé, cliquez sur « Réanalyser les dossiers » pour supprimer les restes.'
          : 'Paramètres Windows ouverts. Une fois l’application désinstallée, cliquez sur « Réanalyser les dossiers ».'
      );
    } catch (err) {
      setScanError(
        err instanceof Error
          ? err.message
          : 'Impossible de lancer la désinstallation officielle.'
      );
    } finally {
      setLaunchingUninstaller(false);
    }
  };

  const handleConfirmClean = async () => {
    const targets = Array.from(selectedPaths);
    if (targets.length === 0) return;
    setCleaning(true);
    setConfirmDeleteOpen(false);
    setScanError(null);
    setActionMessage(null);
    try {
      const res = await cleanWindowsAppLeftovers(targets, { useAdmin });
      setCleanResult(res);
      await onUninstalled(
        res.deletedCount > 0
          ? `${res.deletedCount} élément(s) supprimé(s) pour ${app.name} (${formatBytes(res.freedBytes)} libérés${res.elevated ? ' · mode admin' : ''}).`
          : undefined
      );
      await runScan();
    } catch (err) {
      setScanError(
        err instanceof Error
          ? err.message
          : 'Erreur lors de la suppression des dossiers.'
      );
    } finally {
      setCleaning(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[60] bg-slate-900/55 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-label={`Désinstallation approfondie de ${app.name}`}
    >
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-2xl max-h-[88vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 px-4 sm:px-5 py-4 border-b border-slate-100">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-rose-50 text-rose-600 flex items-center justify-center shrink-0">
              <Package className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-bold text-slate-900 truncate">
                Désinstaller {app.name}
              </h2>
              <p className="text-xs text-slate-500 truncate">
                {[
                  app.publisher || null,
                  app.versionName ? `v${app.versionName}` : null,
                  app.size > 0 ? formatBytes(app.size) : null,
                ]
                  .filter(Boolean)
                  .join(' · ') || 'Application Windows'}
              </p>
              {resolvedInstallLocation && (
                <p className="text-[11px] text-slate-400 font-mono truncate mt-0.5">
                  {resolvedInstallLocation}
                </p>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer"
            className="w-8 h-8 rounded-lg text-slate-500 hover:bg-slate-100 flex items-center justify-center shrink-0 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-4 sm:px-5 py-4 space-y-4">
          {/* Step 1: Official uninstaller */}
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div>
                <p className="text-xs font-bold text-slate-900">
                  1. Désinstallateur officiel Windows
                </p>
                <p className="text-[11px] text-slate-500">
                  {app.uninstallString
                    ? 'Exécute d’abord le programme de désinstallation officiel pour retirer proprement l’exécutable.'
                    : 'Aucun désinstallateur direct détecté — ouvre les Paramètres Windows pour retirer le logiciel.'}
                </p>
              </div>
              <button
                type="button"
                onClick={handleLaunchUninstaller}
                disabled={launchingUninstaller || cleaning}
                className="h-9 px-3.5 rounded-lg bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-50 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
              >
                {launchingUninstaller ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <ExternalLink className="w-3.5 h-3.5" />
                )}
                <span>Lancer le désinstallateur</span>
              </button>
            </div>
            {uninstallerLaunched && actionMessage && (
              <p className="text-[11px] text-sky-700 bg-sky-50 border border-sky-200 rounded-lg px-2.5 py-1.5">
                {actionMessage}
              </p>
            )}
            <label className="flex items-center justify-between gap-2 pt-2 border-t border-slate-200/70 cursor-pointer">
              <div className="flex items-center gap-2 min-w-0">
                <ShieldCheck
                  className={`w-4 h-4 shrink-0 ${
                    isElevated ? 'text-emerald-600' : 'text-amber-600'
                  }`}
                />
                <span className="text-[11px] font-semibold text-slate-700 truncate">
                  {isElevated
                    ? 'Droits administrateur actifs'
                    : 'Exécuter avec droits administrateur (UAC)'}
                </span>
              </div>
              <input
                type="checkbox"
                checked={isElevated ? true : useAdmin}
                disabled={isElevated || cleaning || launchingUninstaller}
                onChange={(e) => setUseAdmin(e.target.checked)}
                className="h-4 w-4 accent-sky-600 rounded shrink-0"
              />
            </label>
          </div>

          {/* Cleanup result banner */}
          {cleanResult && (
            <div
              className={`rounded-xl border p-3 space-y-1.5 ${
                cleanResult.failedCount > 0
                  ? 'bg-amber-50 border-amber-200 text-amber-900'
                  : 'bg-emerald-50 border-emerald-200 text-emerald-900'
              }`}
            >
              <div className="flex items-center gap-2 text-xs font-semibold">
                {cleanResult.failedCount > 0 ? (
                  <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600" />
                ) : (
                  <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
                )}
                <span>
                  {cleanResult.deletedCount} élément(s) supprimé(s) ·{' '}
                  {formatBytes(cleanResult.freedBytes)} libérés
                  {cleanResult.elevated ? ' · Droits administrateur utilisés' : ''}
                  {cleanResult.failedCount > 0
                    ? ` · ${cleanResult.failedCount} ignoré(s) (verrouillé ou protégé)`
                    : ''}
                </span>
              </div>
              {cleanResult.errors.length > 0 && (
                <ul className="text-[11px] space-y-0.5 pl-6 list-disc text-amber-800">
                  {cleanResult.errors.slice(0, 6).map((err, idx) => (
                    <li key={idx} className="font-mono break-all">
                      {err}
                    </li>
                  ))}
                  {cleanResult.errors.length > 6 && (
                    <li>… et {cleanResult.errors.length - 6} autre(s)</li>
                  )}
                </ul>
              )}
            </div>
          )}

          {scanError && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 text-rose-800 px-3 py-2.5 text-xs flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 text-rose-600" />
              <span>{scanError}</span>
            </div>
          )}

          {/* Step 2: Leftover folders */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div>
                <p className="text-xs font-bold text-slate-900">
                  2. Dossiers et données résiduels sur le disque
                </p>
                <p className="text-[11px] text-slate-500">
                  {scanning
                    ? 'Analyse en cours…'
                    : `${items.length} élément(s) détecté(s) · ${formatBytes(totalBytes)}`}
                </p>
              </div>
              <div className="flex items-center gap-2">
                {items.length > 0 && (
                  <button
                    type="button"
                    onClick={toggleAll}
                    disabled={scanning || cleaning}
                    className="h-8 px-2.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-[11px] font-semibold text-slate-700 disabled:opacity-50 transition-colors"
                  >
                    {allSelected ? 'Tout désélectionner' : 'Tout sélectionner'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void runScan()}
                  disabled={scanning || cleaning}
                  className="h-8 px-2.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-[11px] font-semibold text-sky-700 flex items-center gap-1 disabled:opacity-50 transition-colors"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${scanning ? 'animate-spin' : ''}`} />
                  <span>Réanalyser les dossiers</span>
                </button>
              </div>
            </div>

            {scanning ? (
              <div className="border border-slate-200 rounded-xl p-8 flex flex-col items-center justify-center gap-2 text-slate-500">
                <Loader2 className="w-5 h-5 animate-spin text-sky-600" />
                <p className="text-xs">
                  Recherche dans AppData, ProgramData, Program Files, Temp et raccourcis…
                </p>
              </div>
            ) : items.length === 0 ? (
              <div className="border border-dashed border-slate-200 rounded-xl p-6 text-center space-y-1">
                <ShieldCheck className="w-6 h-6 text-emerald-500 mx-auto" />
                <p className="text-xs font-semibold text-slate-700">
                  Aucun dossier résiduel détecté
                </p>
                <p className="text-[11px] text-slate-500">
                  Après avoir exécuté le désinstallateur officiel, cliquez sur « Réanalyser les dossiers » pour vérifier à nouveau.
                </p>
              </div>
            ) : (
              <div className="border border-slate-200 rounded-xl divide-y divide-slate-100 overflow-hidden bg-white">
                {items.map((item) => {
                  const checked = selectedPaths.has(item.path);
                  return (
                    <label
                      key={item.id}
                      className={`flex items-start gap-2.5 px-3 py-2.5 cursor-pointer transition-colors ${
                        checked ? 'bg-rose-50/40' : 'hover:bg-slate-50'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleItem(item.path)}
                        disabled={cleaning}
                        className="mt-1 h-4 w-4 rounded border-slate-300 text-rose-600 focus:ring-rose-500"
                      />
                      <div className="mt-0.5 text-slate-500 shrink-0">
                        {item.isDirectory ? (
                          <Folder className="w-4 h-4 text-amber-500" />
                        ) : (
                          <FileText className="w-4 h-4 text-slate-400" />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span
                            className={`text-[10px] font-semibold px-1.5 py-0.5 rounded border ${KIND_BADGE_CLASSES[item.kind]}`}
                          >
                            {item.kindLabel}
                          </span>
                          {!item.defaultSelected && (
                            <span className="text-[10px] text-slate-500">
                              À vérifier
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] font-mono text-slate-700 break-all mt-1">
                          {item.path}
                        </p>
                      </div>
                      <span className="text-xs font-semibold text-slate-700 whitespace-nowrap shrink-0 mt-0.5">
                        {formatBytes(item.size)}
                      </span>
                    </label>
                  );
                })}
              </div>
            )}

            <p className="text-[11px] text-slate-400">
              Les dossiers système Windows, les dossiers personnels et les répertoires partagés sont automatiquement protégés.
            </p>
          </div>
        </div>

        {/* Footer */}
        <div className="border-t border-slate-100 bg-slate-50/80 px-4 sm:px-5 py-3 flex items-center justify-between gap-2 flex-wrap">
          <button
            type="button"
            onClick={onClose}
            disabled={cleaning}
            className="h-9 px-3.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-xs font-semibold text-slate-700 transition-colors"
          >
            Fermer
          </button>

          {confirmDeleteOpen ? (
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-xs font-semibold text-rose-700">
                Supprimer définitivement {selectedPaths.size} élément(s) ?
              </span>
              <button
                type="button"
                onClick={() => setConfirmDeleteOpen(false)}
                disabled={cleaning}
                className="h-9 px-3 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-xs font-semibold text-slate-700"
              >
                Annuler
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmClean()}
                disabled={cleaning}
                className="h-9 px-3.5 rounded-lg bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5"
              >
                {cleaning ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Trash2 className="w-3.5 h-3.5" />
                )}
                <span>Confirmer la suppression</span>
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmDeleteOpen(true)}
              disabled={scanning || cleaning || selectedPaths.size === 0}
              className="h-9 px-4 rounded-lg bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>
                Supprimer la sélection
                {selectedPaths.size > 0 ? ` (${formatBytes(selectedBytes)})` : ''}
              </span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
