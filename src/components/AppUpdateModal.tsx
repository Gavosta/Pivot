import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  DownloadCloud,
  ExternalLink,
  RefreshCw,
  Sparkles,
  X,
} from 'lucide-react';
import {
  type UpdateCheckResult,
  type UpdateProgressEvent,
  applyOneClickAppUpdate,
  checkForAppUpdate,
  getCurrentAppInfo,
} from '../services/appUpdateService';
import { formatBytes } from '../services/fileStore';
import { backupPersistentStateNow } from '../services/persistenceBackupService';
import { PivotDeviceSync } from '../services/pivotDevicePlugin';

const LATEST_RELEASE_FALLBACK_URL = 'https://github.com/Gavosta/Pivot/releases/latest';

interface AppUpdateModalProps {
  initialCheckResult?: UpdateCheckResult | null;
  autoStart?: boolean;
  onUpdateStateChange?: (result: UpdateCheckResult) => void;
  onClose: () => void;
}

export const AppUpdateModal: React.FC<AppUpdateModalProps> = ({
  initialCheckResult = null,
  autoStart = false,
  onUpdateStateChange,
  onClose,
}) => {
  const current = getCurrentAppInfo();
  const [checking, setChecking] = useState(!initialCheckResult);
  const [result, setResult] = useState<UpdateCheckResult | null>(initialCheckResult);
  const [updating, setUpdating] = useState(false);
  const [progress, setProgress] = useState<UpdateProgressEvent | null>(null);
  const [error, setError] = useState<string | null>(null);

  const runCheck = useCallback(
    async (force = true) => {
      setChecking(true);
      setError(null);
      try {
        const res = await checkForAppUpdate({ force });
        setResult(res);
        onUpdateStateChange?.(res);
      } catch (err) {
        setError(
          err instanceof Error
            ? err.message
            : 'Impossible de vérifier les mises à jour pour le moment.'
        );
      } finally {
        setChecking(false);
      }
    },
    [onUpdateStateChange]
  );

  const handleLaunchUpdate = useCallback(async () => {
    setUpdating(true);
    setError(null);
    try {
      let target = result;
      if (!target || Date.now() - target.checkedAt > 10 * 1000 || (current.isNative && !target.otaAsset)) {
        target = await checkForAppUpdate({ force: true });
        setResult(target);
        onUpdateStateChange?.(target);
      }
      await applyOneClickAppUpdate(target, (ev) => setProgress(ev));
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'La mise à jour n’a pas pu être appliquée.'
      );
      setUpdating(false);
    }
  }, [result, current.isNative, onUpdateStateChange]);

  const didInitialRefreshRef = useRef(false);

  useEffect(() => {
    if (didInitialRefreshRef.current) return;
    didInitialRefreshRef.current = true;
    if (
      !initialCheckResult ||
      (!autoStart && Date.now() - initialCheckResult.checkedAt > 30000)
    ) {
      void runCheck(true);
    }
  }, [initialCheckResult, autoStart, runCheck]);

  const handleDownloadApk = useCallback(async () => {
    const targetUrl =
      result?.apkAsset?.browserDownloadUrl ||
      result?.releaseHtmlUrl ||
      LATEST_RELEASE_FALLBACK_URL;
    await backupPersistentStateNow().catch(() => false);
    if (current.isNative && PivotDeviceSync.openExternalUri) {
      try {
        await PivotDeviceSync.openExternalUri({ url: targetUrl });
        return;
      } catch {
        // Fall through to anchor click
      }
    }
    const a = document.createElement('a');
    a.href = targetUrl;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    document.body.appendChild(a);
    a.click();
    a.remove();
  }, [current.isNative, result?.apkAsset?.browserDownloadUrl, result?.releaseHtmlUrl]);

  useEffect(() => {
    if (autoStart && !checking && !updating && !error && result?.hasUpdate && !result?.requiresApkInstall) {
      if (!current.isNative || result.otaAsset) {
        void handleLaunchUpdate();
      }
    }
  }, [autoStart, checking, updating, error, current.isNative, result, handleLaunchUpdate]);

  const activeCurrent = result?.current || current;
  const requiresApkInstall = Boolean(activeCurrent.isNative && result?.requiresApkInstall);
  const isWindowsClient =
    Boolean(activeCurrent.isElectron) ||
    (typeof navigator !== 'undefined' && /windows/i.test(navigator.userAgent || ''));

  const canApplyPrimaryUpdate = requiresApkInstall
    ? true
    : activeCurrent.isNative
    ? Boolean(result?.otaAsset)
    : activeCurrent.isElectron
    ? Boolean(result?.winInstallerAsset || result?.winPortableAsset || result?.otaAsset)
    : true;

  const primaryButtonLabel = updating
    ? 'Mise à jour...'
    : requiresApkInstall
    ? 'Télécharger l’APK'
    : result?.hasUpdate
    ? 'Mettre à jour'
    : activeCurrent.isNative
    ? 'Réappliquer OTA'
    : activeCurrent.isElectron
    ? 'Réinstaller'
    : 'Recharger';

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/55 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="w-full sm:max-w-md bg-white rounded-t-3xl sm:rounded-2xl shadow-2xl overflow-hidden max-h-[90vh] flex flex-col">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100 shrink-0">
          <div className="flex items-center gap-2.5">
            <img
              src="/pivot-icon.png"
              alt="Pivot"
              className="w-7 h-7 rounded-lg shadow-xs object-cover shrink-0"
            />
            <h2 className="text-base font-semibold text-slate-900">
              Mise à jour de Pivot
            </h2>
          </div>
          <button
            type="button"
            disabled={updating}
            onClick={onClose}
            aria-label="Fermer"
            className="min-w-[44px] min-h-[44px] -mr-2 flex items-center justify-center rounded-full text-slate-500 hover:bg-slate-100 disabled:opacity-40"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-4 overflow-y-auto">
          <div className="rounded-xl bg-slate-50 border border-slate-200 p-3.5 flex items-center justify-between gap-3">
            <div>
              <p className="text-xs font-medium text-slate-500">
                Version installée{activeCurrent.isPortable ? ' (Portable)' : ''}
              </p>
              <p className="text-sm font-semibold text-slate-900 font-mono">
                {activeCurrent.releaseTag || `v${activeCurrent.version}`}
              </p>
            </div>
            <button
              type="button"
              disabled={checking || updating}
              onClick={() => void runCheck(true)}
              className="h-9 px-3 rounded-lg bg-white border border-slate-200 text-slate-700 hover:bg-slate-100 text-xs font-medium flex items-center gap-1.5 disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${checking ? 'animate-spin' : ''}`} />
              Vérifier
            </button>
          </div>

          {checking ? (
            <div className="py-6 text-center text-sm text-slate-500 flex flex-col items-center gap-2">
              <RefreshCw className="w-6 h-6 text-sky-600 animate-spin" />
              Recherche de mise à jour en cours...
            </div>
          ) : result ? (
            <div
              className={`rounded-xl border p-4 space-y-2.5 ${
                requiresApkInstall
                  ? 'bg-amber-50 border-amber-200'
                  : result.hasUpdate
                  ? 'bg-sky-50 border-sky-200'
                  : 'bg-emerald-50 border-emerald-200'
              }`}
            >
              <div className="flex items-start gap-2.5">
                {result.hasUpdate ? (
                  <Sparkles className={`w-5 h-5 shrink-0 mt-0.5 ${requiresApkInstall ? 'text-amber-600' : 'text-sky-600'}`} />
                ) : (
                  <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
                )}
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-slate-900">
                    {requiresApkInstall
                      ? 'Mise à jour APK requise (LibVLC)'
                      : result.hasUpdate
                      ? `Mise à jour disponible : ${result.latestVersionLabel}`
                      : `Version la plus récente (${result.latestVersionLabel})`}
                  </p>
                  <p className="text-xs text-slate-600 mt-0.5">{result.statusMessage}</p>
                  {result.otaAsset && activeCurrent.isNative && (
                    <p className="text-[11px] font-mono text-slate-500 mt-1">
                      Paquet OTA direct : {formatBytes(result.otaAsset.size)}
                    </p>
                  )}

                  <div className="mt-2.5 flex flex-col gap-1.5">
                    {isWindowsClient && result.winInstallerAsset && (
                      <a
                        href={result.winInstallerAsset.browserDownloadUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={() => void backupPersistentStateNow()}
                        className="inline-flex items-center gap-1.5 text-xs font-semibold text-sky-700 hover:text-sky-800 underline underline-offset-2"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        Installateur Windows .EXE ({formatBytes(result.winInstallerAsset.size)})
                      </a>
                    )}
                    {isWindowsClient && result.winPortableAsset && (
                      <a
                        href={result.winPortableAsset.browserDownloadUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={() => void backupPersistentStateNow()}
                        className="inline-flex items-center gap-1.5 text-xs font-semibold text-sky-700 hover:text-sky-800 underline underline-offset-2"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        Version Windows portable .EXE ({formatBytes(result.winPortableAsset.size)})
                      </a>
                    )}
                    {result.apkAsset && (
                      <a
                        href={result.apkAsset.browserDownloadUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={() => void backupPersistentStateNow()}
                        className="inline-flex items-center gap-1.5 text-xs font-semibold text-sky-700 hover:text-sky-800 underline underline-offset-2"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        Télécharger l’APK Android ({formatBytes(result.apkAsset.size)})
                      </a>
                    )}
                    {!isWindowsClient && result.winInstallerAsset && (
                      <a
                        href={result.winInstallerAsset.browserDownloadUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={() => void backupPersistentStateNow()}
                        className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 underline underline-offset-2"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        Installateur Windows .EXE ({formatBytes(result.winInstallerAsset.size)})
                      </a>
                    )}
                  </div>
                  <p className="mt-2.5 text-[11px] text-slate-600 bg-white/75 rounded-lg px-2.5 py-1.5 border border-slate-200/70">
                    Vos connexions serveurs, comptes Cloud, signatures et réglages sont conservés automatiquement durant la mise à jour.
                  </p>
                </div>
              </div>

              {result.releaseNotes && (
                <div className="pt-2 border-t border-slate-200/70">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
                    Notes de version
                  </p>
                  <div className="max-h-28 overflow-y-auto text-xs text-slate-700 whitespace-pre-line leading-relaxed pr-1">
                    {result.releaseNotes.slice(0, 900)}
                  </div>
                </div>
              )}
            </div>
          ) : null}

          {updating && progress && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs gap-2">
                <span className="font-medium text-sky-800 truncate">{progress.message}</span>
                <span className="font-mono font-semibold text-sky-700 tabular-nums shrink-0">
                  {progress.percent}%
                </span>
              </div>
              <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
                <div
                  className="h-full bg-sky-600 transition-all duration-200"
                  style={{ width: `${progress.percent}%` }}
                />
              </div>
            </div>
          )}

          {error && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800">
              {error}
            </div>
          )}

          <div className="flex items-center gap-3 pt-1">
            <button
              type="button"
              disabled={updating}
              onClick={onClose}
              className="flex-1 h-11 rounded-xl border border-slate-200 text-slate-700 text-sm font-medium hover:bg-slate-50 disabled:opacity-40"
            >
              Fermer
            </button>
            <button
              type="button"
              disabled={checking || updating || !canApplyPrimaryUpdate}
              onClick={() => void (requiresApkInstall ? handleDownloadApk() : handleLaunchUpdate())}
              className={`flex-1 h-11 rounded-xl text-white text-sm font-semibold disabled:opacity-50 flex items-center justify-center gap-2 shadow-sm ${
                requiresApkInstall
                  ? 'bg-amber-600 hover:bg-amber-700'
                  : 'bg-sky-600 hover:bg-sky-700'
              }`}
            >
              <DownloadCloud className="w-4 h-4" />
              {primaryButtonLabel}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
