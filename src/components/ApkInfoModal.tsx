import React from 'react';
import { CheckCircle2, DownloadCloud, GitBranch, Package, Smartphone, X } from 'lucide-react';

interface ApkInfoModalProps {
  onClose: () => void;
  onOpenAppUpdate?: () => void;
}

export const ApkInfoModal: React.FC<ApkInfoModalProps> = ({
  onClose,
  onOpenAppUpdate,
}) => {
  return (
    <div className="fixed inset-0 z-50 bg-slate-950/55 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="w-full sm:max-w-lg bg-white rounded-t-3xl sm:rounded-2xl shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100">
          <div className="flex items-center gap-2.5">
            <Package className="w-5 h-5 text-emerald-600" />
            <h2 className="text-base font-semibold text-slate-900">
              Android APK &amp; Release GitHub automatique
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

        <div className="p-5 space-y-4 text-sm text-slate-700">
          <div className="rounded-xl bg-emerald-50 border border-emerald-100 p-4 flex items-start gap-3">
            <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold text-slate-900">
                Pipeline GitHub Actions configuré
              </p>
              <p className="text-xs text-slate-600 mt-1">
                À chaque <code className="font-mono bg-white px-1 py-0.5 rounded">git push</code> (ajout ou mise à jour de fichier sur <code className="font-mono bg-white px-1 py-0.5 rounded">main</code> / <code className="font-mono bg-white px-1 py-0.5 rounded">master</code>), GitHub compile automatiquement l’APK Android et publie une nouvelle Release avec le paquet de mise à jour OTA.
              </p>
            </div>
          </div>

          <div className="space-y-2.5">
            <div className="flex items-start gap-3 p-3 rounded-xl border border-slate-200">
              <Smartphone className="w-5 h-5 text-sky-600 shrink-0 mt-0.5" />
              <div>
                <p className="font-medium text-slate-900">
                  Packaging natif Capacitor Android (Release signé)
                </p>
                <p className="text-xs text-slate-500 mt-0.5">
                  Build Release non-debuggable signé (<code className="font-mono">apksigner</code> v1/v2/v3), accès Scoped Storage standard (<code className="font-mono">READ_MEDIA_*</code>, <code className="font-mono">MediaStore</code>), éditeur Word/Google Docs et export natif des PDF signés.
                </p>
              </div>
            </div>

            <div className="flex items-start gap-3 p-3 rounded-xl border border-slate-200">
              <GitBranch className="w-5 h-5 text-indigo-600 shrink-0 mt-0.5" />
              <div>
                <p className="font-medium text-slate-900">
                  Fichier workflow &amp; configuration
                </p>
                <p className="text-xs font-mono text-slate-500 mt-0.5">
                  .github/workflows/release-apk.yml · capacitor.config.ts · scripts/configure-android.mjs
                </p>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-3">
            {onOpenAppUpdate && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenAppUpdate();
                }}
                className="flex-1 h-11 rounded-xl bg-sky-600 text-white text-sm font-semibold hover:bg-sky-700 transition-colors flex items-center justify-center gap-2"
              >
                <DownloadCloud className="w-4 h-4" />
                Mettre à jour
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="flex-1 h-11 rounded-xl bg-slate-900 text-white text-sm font-medium hover:bg-slate-800 transition-colors"
            >
              Fermer
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
