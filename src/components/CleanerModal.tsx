import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  Check,
  CheckCircle2,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Clock,
  Code2,
  Copy,
  FileText,
  Folder,
  Globe,
  HardDrive,
  Image as ImageIcon,
  Loader2,
  MessageCircle,
  Package,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import type {
  DeepCleanCategory,
  DeepCleanDeleteResult,
  DeepCleanItem,
  DeepCleanScanResult,
  FileEntry,
} from '../types/files';
import {
  executeDeepStorageClean,
  scanDeepStorageJunk,
} from '../services/deviceSyncService';
import {
  detectKindFromFilename,
  formatBytes,
  isHiddenIniFilename,
} from '../services/fileStore';
import { FileThumbnail } from './FileThumbnail';

interface CleanerModalProps {
  files: FileEntry[];
  onClose: () => void;
  onCleaned: () => Promise<void>;
  onRequestAllFilesAccess?: () => Promise<void>;
}

function CategoryIcon({ categoryId }: { categoryId: string }) {
  switch (categoryId) {
    case 'app_cache':
      return <HardDrive className="w-4 h-4 text-sky-600 shrink-0" />;
    case 'browser_data':
      return <Globe className="w-4 h-4 text-rose-600 shrink-0" />;
    case 'pivot_trash_cache':
      return <Trash2 className="w-4 h-4 text-rose-600 shrink-0" />;
    case 'thumbnails':
    case 'temp_files':
    case 'temp_logs':
      return <ImageIcon className="w-4 h-4 text-indigo-600 shrink-0" />;
    case 'logs_dumps':
      return <FileText className="w-4 h-4 text-amber-600 shrink-0" />;
    case 'os_metadata':
      return <FileText className="w-4 h-4 text-slate-500 shrink-0" />;
    case 'installers':
    case 'apks_installers':
      return <Package className="w-4 h-4 text-orange-600 shrink-0" />;
    case 'old_downloads':
      return <Clock className="w-4 h-4 text-amber-600 shrink-0" />;
    case 'extracted_archives':
      return <Archive className="w-4 h-4 text-violet-600 shrink-0" />;
    case 'dev_caches':
      return <Code2 className="w-4 h-4 text-slate-700 shrink-0" />;
    case 'messaging_media':
      return <MessageCircle className="w-4 h-4 text-emerald-600 shrink-0" />;
    case 'incomplete_junk':
    case 'duplicates_large':
      return <Copy className="w-4 h-4 text-purple-600 shrink-0" />;
    case 'empty_items':
      return <Folder className="w-4 h-4 text-slate-600 shrink-0" />;
    default:
      return <Trash2 className="w-4 h-4 text-sky-600 shrink-0" />;
  }
}

export const CleanerModal: React.FC<CleanerModalProps> = ({
  files,
  onClose,
  onCleaned,
  onRequestAllFilesAccess,
}) => {
  const [scanning, setScanning] = useState(true);
  const [scanError, setScanError] = useState<string | null>(null);
  const [scanResult, setScanResult] = useState<DeepCleanScanResult | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [expandedCats, setExpandedCats] = useState<Set<string>>(new Set());
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [cleaning, setCleaning] = useState(false);
  const [cleanResult, setCleanResult] = useState<DeepCleanDeleteResult | null>(null);

  const runDeepScan = useCallback(async () => {
    setScanning(true);
    setScanError(null);
    setConfirmingDelete(false);
    setCleanResult(null);
    try {
      const res = await scanDeepStorageJunk(files);
      const filteredCategories = res.categories
        .map((cat) => {
          const allowOsMeta = cat.id === 'os_metadata';
          const items = cat.items.filter(
            (it) => allowOsMeta || it.isDirectory || !isHiddenIniFilename(it.name)
          );
          const totalBytes = items.reduce((sum, it) => sum + (it.size || 0), 0);
          return {
            ...cat,
            items,
            itemCount: items.length,
            totalBytes,
          };
        })
        .filter((cat) => cat.itemCount > 0);
      const filteredRes: DeepCleanScanResult = {
        ...res,
        categories: filteredCategories,
        totalItems: filteredCategories.reduce((sum, c) => sum + c.itemCount, 0),
        totalReclaimableBytes: filteredCategories.reduce((sum, c) => sum + c.totalBytes, 0),
        recommendedBytes: filteredCategories.reduce(
          (sum, c) =>
            sum +
            c.items.reduce(
              (acc, it) => acc + (it.defaultSelected ? it.size || 0 : 0),
              0
            ),
          0
        ),
      };
      setScanResult(filteredRes);
      const initialSelected = new Set<string>();
      for (const cat of filteredRes.categories) {
        for (const item of cat.items) {
          if (item.defaultSelected) {
            initialSelected.add(item.id);
          }
        }
      }
      setSelectedIds(initialSelected);
      if (filteredRes.categories.length > 0) {
        setExpandedCats(new Set([filteredRes.categories[0].id]));
      } else {
        setExpandedCats(new Set());
      }
    } catch (err) {
      setScanError(
        err instanceof Error
          ? err.message
          : 'Impossible d’analyser le stockage en profondeur.'
      );
    } finally {
      setScanning(false);
    }
  }, [files]);

  useEffect(() => {
    void runDeepScan();
  }, [runDeepScan]);

  const allItems = useMemo(() => {
    if (!scanResult) return [] as DeepCleanItem[];
    return scanResult.categories.flatMap((c) => c.items);
  }, [scanResult]);

  const previewEntryByItemId = useMemo(() => {
    const byId = new Map<string, FileEntry>();
    const byPath = new Map<string, FileEntry>();
    for (const f of files) {
      byId.set(f.id, f);
      if (f.devicePath) {
        byPath.set(f.devicePath.replace(/\\/g, '/').toLowerCase(), f);
      }
    }
    const map = new Map<string, FileEntry | null>();
    for (const item of allItems) {
      if (
        item.source === 'browser-cache' ||
        item.source === 'browser-storage' ||
        item.source === 'thumbnail-cache'
      ) {
        map.set(item.id, null);
        continue;
      }
      const matched =
        (item.pivotFileId && byId.get(item.pivotFileId)) ||
        (item.path ? byPath.get(item.path.replace(/\\/g, '/').toLowerCase()) : undefined);
      if (matched) {
        if (matched.kind !== 'folder' && !item.isDirectory) {
          const detected = detectKindFromFilename(matched.name, matched.mimeType);
          if (detected === 'image' && matched.kind !== 'image') {
            map.set(item.id, { ...matched, kind: 'image' });
            continue;
          }
        }
        map.set(item.id, matched);
        continue;
      }
      const isFolder = Boolean(item.isDirectory);
      const kind: FileEntry['kind'] = isFolder
        ? 'folder'
        : detectKindFromFilename(item.name);
      map.set(item.id, {
        id: `clean-preview::${item.source}::${item.path || item.id}`,
        name: item.name,
        parentId: null,
        kind,
        size: item.size || 0,
        mimeType:
          kind === 'pdf'
            ? 'application/pdf'
            : kind === 'image'
            ? /\.png$/i.test(item.name)
              ? 'image/png'
              : 'image/jpeg'
            : 'application/octet-stream',
        createdAt: item.modifiedAt || 0,
        modifiedAt: item.modifiedAt || 0,
        trashed: false,
        source:
          item.source === 'windows'
            ? 'desktop-device'
            : item.source === 'android'
            ? 'android-device'
            : 'local',
        devicePath:
          item.source === 'windows' || item.source === 'android'
            ? item.path
            : undefined,
      });
    }
    return map;
  }, [allItems, files]);

  const selectedItems = useMemo(
    () => allItems.filter((it) => selectedIds.has(it.id)),
    [allItems, selectedIds]
  );

  const selectedBytes = useMemo(
    () => selectedItems.reduce((acc, it) => acc + (it.size || 0), 0),
    [selectedItems]
  );

  const keptBytes = useMemo(
    () =>
      Math.max(0, (scanResult?.totalReclaimableBytes || 0) - selectedBytes),
    [scanResult, selectedBytes]
  );

  const toggleItem = (id: string) => {
    setConfirmingDelete(false);
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleCategoryAll = (cat: DeepCleanCategory) => {
    setConfirmingDelete(false);
    const catIds = cat.items.map((it) => it.id);
    const allChecked = catIds.length > 0 && catIds.every((id) => selectedIds.has(id));
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allChecked) {
        for (const id of catIds) next.delete(id);
      } else {
        for (const id of catIds) next.add(id);
      }
      return next;
    });
  };

  const toggleExpandCategory = (catId: string) => {
    setExpandedCats((prev) => {
      const next = new Set(prev);
      if (next.has(catId)) next.delete(catId);
      else next.add(catId);
      return next;
    });
  };

  const selectAllItems = () => {
    setConfirmingDelete(false);
    setSelectedIds(new Set(allItems.map((it) => it.id)));
  };

  const selectRecommendedOnly = () => {
    setConfirmingDelete(false);
    setSelectedIds(
      new Set(allItems.filter((it) => it.defaultSelected).map((it) => it.id))
    );
  };

  const keepEverything = () => {
    setConfirmingDelete(false);
    setSelectedIds(new Set());
  };

  const handleExecuteClean = async () => {
    if (selectedItems.length === 0) return;
    setCleaning(true);
    setConfirmingDelete(false);
    try {
      const res = await executeDeepStorageClean(selectedItems);
      setCleanResult(res);
      await onCleaned();
    } catch (err) {
      setScanError(
        err instanceof Error ? err.message : 'Erreur pendant le nettoyage.'
      );
    } finally {
      setCleaning(false);
    }
  };

  const platformBadgeLabel =
    scanResult?.platform === 'windows'
      ? 'Windows — Analyse système approfondie'
      : scanResult?.platform === 'android'
      ? 'Android — Analyse stockage complet'
      : 'Pivot — Analyse locale';

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/55 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="w-full sm:max-w-2xl bg-white rounded-t-3xl sm:rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-sky-50 text-sky-600 flex items-center justify-center shrink-0">
              <Sparkles className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-semibold text-slate-900 truncate">
                Nettoyage approfondi du stockage
              </h2>
              <p className="text-xs text-slate-500 truncate">
                {platformBadgeLabel} · Trié du plus volumineux au plus petit
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {!scanning && !cleaning && (
              <button
                type="button"
                onClick={() => void runDeepScan()}
                title="Réanalyser"
                className="h-9 px-2.5 rounded-xl text-slate-600 hover:bg-slate-100 text-xs font-medium flex items-center gap-1.5"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Réanalyser</span>
              </button>
            )}
            <button
              type="button"
              disabled={cleaning}
              onClick={onClose}
              aria-label="Fermer"
              className="min-w-[40px] min-h-[40px] -mr-1.5 flex items-center justify-center rounded-full text-slate-500 hover:bg-slate-100 disabled:opacity-40"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-3.5">
          {cleanResult ? (
            <div className="py-6 text-center space-y-3.5">
              <div className="w-16 h-16 mx-auto rounded-full bg-emerald-50 text-emerald-600 flex items-center justify-center">
                <CheckCircle2 className="w-9 h-9" />
              </div>
              <div className="space-y-1">
                <p className="text-lg font-semibold text-slate-900">
                  Nettoyage terminé
                </p>
                <p className="text-sm text-slate-600 tabular-nums">
                  <span className="font-bold text-emerald-700">
                    {formatBytes(cleanResult.freedBytes)}
                  </span>{' '}
                  libérés ({cleanResult.deletedCount} élément
                  {cleanResult.deletedCount > 1 ? 's' : ''} supprimé
                  {cleanResult.deletedCount > 1 ? 's' : ''})
                </p>
                {cleanResult.failedCount > 0 && (
                  <p className="text-xs text-amber-700">
                    {cleanResult.failedCount} élément(s) verrouillé(s) par une application en cours d’exécution ont été ignorés sans erreur.
                  </p>
                )}
              </div>
              {cleanResult.errors.length > 0 && (
                <div className="max-w-md mx-auto text-left rounded-xl bg-amber-50 border border-amber-200 p-3 text-[11px] text-amber-900 space-y-1">
                  {cleanResult.errors.map((e, idx) => (
                    <p key={idx} className="truncate">
                      • {e}
                    </p>
                  ))}
                </div>
              )}
              <div className="flex items-center justify-center gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => void runDeepScan()}
                  className="h-10 px-4 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Nouvelle analyse
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="h-10 px-6 rounded-xl bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800"
                >
                  Terminer
                </button>
              </div>
            </div>
          ) : scanning ? (
            <div className="py-14 text-center space-y-3">
              <Loader2 className="w-8 h-8 text-sky-600 animate-spin mx-auto" />
              <div>
                <p className="text-sm font-semibold text-slate-900">
                  Analyse approfondie en cours...
                </p>
                <p className="text-xs text-slate-500 mt-1">
                  Recherche des caches, fichiers temporaires, journaux, miniatures, doublons et installateurs volumineux.
                </p>
              </div>
            </div>
          ) : (
            <>
              {scanError && (
                <div className="rounded-xl bg-rose-50 border border-rose-200 px-3.5 py-2.5 text-xs text-rose-700 flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{scanError}</span>
                </div>
              )}

              {scanResult && scanResult.platform === 'android' && !scanResult.allFilesAccess && onRequestAllFilesAccess && (
                <div className="rounded-xl bg-amber-50 border border-amber-200 p-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-semibold text-amber-900">
                      Accès complet aux fichiers recommandé
                    </p>
                    <p className="text-[11px] text-amber-800">
                      Autorisez l’accès complet pour analyser tous les caches, APKs et résidus sur tout le mobile.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void onRequestAllFilesAccess()}
                    className="h-8 px-3 rounded-lg bg-amber-600 text-white text-xs font-semibold hover:bg-amber-700 shrink-0"
                  >
                    Autoriser
                  </button>
                </div>
              )}

              {/* Summary Dashboard */}
              <div className="rounded-2xl bg-gradient-to-br from-sky-50 to-slate-50 border border-sky-100 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="text-xs font-medium text-sky-800">
                      Sélectionné pour suppression
                    </p>
                    <p className="text-2xl font-bold text-slate-900 tabular-nums mt-0.5">
                      {formatBytes(selectedBytes)}
                    </p>
                    <p className="text-[11px] text-slate-500 tabular-nums">
                      {selectedItems.length} sur {allItems.length} élément
                      {allItems.length > 1 ? 's' : ''} sélectionné
                      {selectedItems.length > 1 ? 's' : ''} · Conservé :{' '}
                      <span className="font-semibold text-slate-700">
                        {formatBytes(keptBytes)}
                      </span>
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="text-[11px] text-slate-500">Total détecté</p>
                    <p className="text-sm font-semibold text-slate-800 tabular-nums">
                      {formatBytes(scanResult?.totalReclaimableBytes || 0)}
                    </p>
                  </div>
                </div>

                {allItems.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-sky-100/80">
                    <button
                      type="button"
                      onClick={selectRecommendedOnly}
                      className="h-7 px-2.5 rounded-lg bg-white border border-sky-200 text-sky-700 hover:bg-sky-50 text-[11px] font-semibold"
                    >
                      Sélection sûre ({formatBytes(scanResult?.recommendedBytes || 0)})
                    </button>
                    <button
                      type="button"
                      onClick={selectAllItems}
                      className="h-7 px-2.5 rounded-lg bg-white border border-slate-200 text-slate-700 hover:bg-slate-100 text-[11px] font-medium"
                    >
                      Tout sélectionner
                    </button>
                    <button
                      type="button"
                      onClick={keepEverything}
                      className="h-7 px-2.5 rounded-lg bg-white border border-slate-200 text-slate-700 hover:bg-slate-100 text-[11px] font-medium"
                    >
                      Tout garder (décocher)
                    </button>
                  </div>
                )}
              </div>

              {/* Categories List (Grouped: Nettoyage recommandé vs À vérifier avant de valider) */}
              {!scanResult || scanResult.categories.length === 0 ? (
                <div className="py-10 text-center rounded-2xl border border-slate-200 bg-slate-50/70 space-y-2">
                  <ShieldCheck className="w-9 h-9 text-emerald-600 mx-auto" />
                  <p className="text-sm font-semibold text-slate-900">
                    Votre stockage est déjà propre
                  </p>
                  <p className="text-xs text-slate-500">
                    Aucun cache, temporaire, journal, dossier vide, installateur ou doublon détecté pour le moment.
                  </p>
                </div>
              ) : (
                <div className="space-y-4">
                  {[
                    {
                      key: 'safe',
                      heading: 'Nettoyage recommandé',
                      subtitle: 'Caches, temporaires (> 24 h), miniatures, journaux, métadonnées OS, dossiers vides et anciens installateurs.',
                      items: scanResult.categories.filter((c) => c.safetyLevel === 'safe'),
                    },
                    {
                      key: 'review',
                      heading: 'À vérifier avant de valider',
                      subtitle: 'Doublons SHA-256, téléchargements > 30 j, archives extraites, caches dev, médias WhatsApp, données de navigation et corbeille.',
                      items: scanResult.categories.filter((c) => c.safetyLevel !== 'safe'),
                    },
                  ]
                    .filter((group) => group.items.length > 0)
                    .map((group) => (
                      <div key={group.key} className="space-y-2">
                        <div className="px-1">
                          <h3 className="text-xs font-bold uppercase tracking-wide text-slate-700">
                            {group.heading}
                          </h3>
                          <p className="text-[11px] text-slate-500">{group.subtitle}</p>
                        </div>
                        <div className="space-y-2.5">
                          {group.items.map((cat) => {
                            const isExpanded = expandedCats.has(cat.id);
                            const catSelectedItems = cat.items.filter((it) =>
                              selectedIds.has(it.id)
                            );
                            const catSelectedBytes = catSelectedItems.reduce(
                              (acc, it) => acc + (it.size || 0),
                              0
                            );
                            const allChecked =
                              cat.items.length > 0 &&
                              catSelectedItems.length === cat.items.length;
                            const someChecked =
                              catSelectedItems.length > 0 && !allChecked;

                            return (
                              <div
                                key={cat.id}
                                className="rounded-2xl border border-slate-200 bg-white overflow-hidden"
                              >
                                <div className="flex items-center gap-2.5 px-3.5 py-3 bg-slate-50/60 hover:bg-slate-50 transition-colors">
                                  <button
                                    type="button"
                                    onClick={() => toggleCategoryAll(cat)}
                                    aria-label={`Tout sélectionner ou garder dans ${cat.title}`}
                                    className="w-7 h-7 rounded-lg flex items-center justify-center text-sky-600 hover:bg-sky-50 shrink-0"
                                  >
                                    {allChecked ? (
                                      <CheckSquare className="w-4.5 h-4.5 text-sky-600" />
                                    ) : someChecked ? (
                                      <div className="w-4 h-4 rounded border-2 border-sky-600 bg-sky-100 flex items-center justify-center">
                                        <div className="w-2 h-0.5 bg-sky-700" />
                                      </div>
                                    ) : (
                                      <Square className="w-4.5 h-4.5 text-slate-400" />
                                    )}
                                  </button>

                                  <button
                                    type="button"
                                    onClick={() => toggleExpandCategory(cat.id)}
                                    className="flex-1 min-w-0 flex items-center justify-between gap-2 text-left"
                                  >
                                    <div className="flex items-start gap-2.5 min-w-0">
                                      <div className="mt-0.5">
                                        <CategoryIcon categoryId={cat.id} />
                                      </div>
                                      <div className="min-w-0">
                                        <div className="flex items-center gap-1.5 flex-wrap">
                                          <p className="text-xs sm:text-sm font-semibold text-slate-900 truncate">
                                            {cat.title}
                                          </p>
                                  {cat.safetyLevel === 'safe' ? (
                                    <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-semibold">
                                      <ShieldCheck className="w-2.5 h-2.5" />
                                      Sûr
                                    </span>
                                  ) : (
                                    <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-semibold">
                                      <ShieldAlert className="w-2.5 h-2.5" />
                                      À choisir
                                    </span>
                                  )}
                                </div>
                                <p className="text-[11px] text-slate-500 line-clamp-1 mt-0.5">
                                  {catSelectedItems.length}/{cat.itemCount} à supprimer ·{' '}
                                  {cat.description}
                                </p>
                              </div>
                            </div>

                            <div className="flex items-center gap-2 shrink-0">
                              <div className="text-right">
                                <p className="text-xs sm:text-sm font-bold text-slate-900 tabular-nums">
                                  {formatBytes(cat.totalBytes)}
                                </p>
                                {catSelectedBytes > 0 && catSelectedBytes < cat.totalBytes && (
                                  <p className="text-[10px] font-medium text-rose-600 tabular-nums">
                                    -{formatBytes(catSelectedBytes)}
                                  </p>
                                )}
                              </div>
                              {isExpanded ? (
                                <ChevronDown className="w-4 h-4 text-slate-400" />
                              ) : (
                                <ChevronRight className="w-4 h-4 text-slate-400" />
                              )}
                            </div>
                          </button>
                        </div>

                        {isExpanded && (
                          <div className="divide-y divide-slate-100 max-h-64 overflow-y-auto border-t border-slate-100">
                            {cat.items.map((item) => {
                              const checked = selectedIds.has(item.id);
                              const previewEntry = previewEntryByItemId.get(item.id) ?? null;
                              return (
                                <label
                                  key={item.id}
                                  className={`flex items-center justify-between gap-2.5 px-3.5 py-2 cursor-pointer transition-colors ${
                                    checked
                                      ? 'bg-rose-50/35 hover:bg-rose-50/60'
                                      : 'bg-white hover:bg-slate-50'
                                  }`}
                                >
                                  <div className="flex items-center gap-2.5 min-w-0 flex-1">
                                    <input
                                      type="checkbox"
                                      checked={checked}
                                      onChange={() => toggleItem(item.id)}
                                      className="w-4 h-4 accent-rose-600 rounded shrink-0"
                                    />
                                    {previewEntry ? (
                                      <FileThumbnail entry={previewEntry} variant="compact" />
                                    ) : (
                                      <div className="w-9 h-9 rounded-lg bg-slate-100 ring-1 ring-inset ring-slate-200/80 flex items-center justify-center shrink-0">
                                        <CategoryIcon categoryId={cat.id} />
                                      </div>
                                    )}
                                    <div className="min-w-0 flex-1">
                                      <p className="text-xs font-medium text-slate-900 truncate">
                                        {item.name}
                                      </p>
                                      <p className="text-[10px] text-slate-500 truncate">
                                        {item.reason ? `${item.reason} · ` : ''}
                                        {item.path}
                                      </p>
                                    </div>
                                  </div>
                                  <div className="flex items-center gap-2 shrink-0">
                                    <span
                                      className={`text-[10px] font-semibold px-1.5 py-0.5 rounded ${
                                        checked
                                          ? 'bg-rose-100 text-rose-700'
                                          : 'bg-slate-100 text-slate-600'
                                      }`}
                                    >
                                      {checked ? 'Supprimer' : 'Garder'}
                                    </span>
                                    <span className="text-xs font-semibold text-slate-800 tabular-nums min-w-[64px] text-right">
                                      {formatBytes(item.size)}
                                    </span>
                                  </div>
                                </label>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })}
                        </div>
                      </div>
                    ))}

                  <div className="px-1 text-[11px] text-slate-500 space-y-1">
                    <p className="flex items-start gap-1.5">
                      <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                      <span>
                        Liste blanche active : <span className="font-mono text-[10px]">.nomedia</span>, <span className="font-mono text-[10px]">System32</span>, <span className="font-mono text-[10px]">/System</span>, <span className="font-mono text-[10px]">/Android/obb</span>, <span className="font-mono text-[10px]">/DCIM/Camera</span>, <span className="font-mono text-[10px]">.env</span> et les fichiers temporaires de moins de 24 h sont exclus.
                      </span>
                    </p>
                    <p className="flex items-start gap-1.5">
                      <ShieldAlert className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
                      <span>
                        Les entrées du registre Windows et les caches privés des autres applis Android modernes ne sont pas modifiés automatiquement afin d’éviter tout bug système.
                      </span>
                    </p>
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        {/* Footer */}
        {!cleanResult && (
          <div className="px-4 sm:px-5 py-3.5 border-t border-slate-100 bg-slate-50/80 shrink-0">
            {confirmingDelete ? (
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <p className="text-xs font-semibold text-rose-800">
                  Supprimer définitivement {selectedItems.length} élément(s) ({formatBytes(selectedBytes)}) ?
                </p>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={cleaning}
                    onClick={() => setConfirmingDelete(false)}
                    className="h-9 px-3 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-100"
                  >
                    Annuler
                  </button>
                  <button
                    type="button"
                    disabled={cleaning}
                    onClick={() => void handleExecuteClean()}
                    className="h-9 px-4 rounded-xl bg-rose-600 text-white hover:bg-rose-700 text-xs font-semibold flex items-center gap-1.5"
                  >
                    <Check className="w-3.5 h-3.5" />
                    Confirmer la suppression
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  disabled={cleaning}
                  onClick={onClose}
                  className="h-10 px-4 rounded-xl border border-slate-200 bg-white text-slate-700 text-xs sm:text-sm font-medium hover:bg-slate-100 disabled:opacity-50"
                >
                  Annuler
                </button>
                <button
                  type="button"
                  disabled={scanning || cleaning || selectedItems.length === 0}
                  onClick={() => setConfirmingDelete(true)}
                  className="flex-1 h-10 px-4 rounded-xl bg-rose-600 text-white text-xs sm:text-sm font-semibold hover:bg-rose-700 disabled:opacity-50 flex items-center justify-center gap-2 transition-colors"
                >
                  {cleaning ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Suppression en cours...
                    </>
                  ) : (
                    <>
                      <Trash2 className="w-4 h-4" />
                      Supprimer la sélection ({formatBytes(selectedBytes)})
                    </>
                  )}
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
