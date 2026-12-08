import React, { useEffect, useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  FolderOpen,
  HardDrive,
  RefreshCw,
  Smartphone,
} from 'lucide-react';
import type { DesktopDriveInfo } from '../types/files';
import { formatBytes } from '../services/fileStore';

interface WindowsDiskHealthPanelProps {
  drives: DesktopDriveInfo[];
  loading?: boolean;
  onRefresh?: () => void;
  onOpenDrive?: (drive: DesktopDriveInfo) => void;
}

interface PhysicalDiskGroup {
  key: string;
  primaryDrive: DesktopDriveInfo;
  partitions: DesktopDriveInfo[];
  lettersLabel: string;
}

function getOrbClass(status: 'Bon' | 'Prudence' | 'Mauvais' | 'good' | 'warn' | 'bad'): string {
  if (status === 'Mauvais' || status === 'bad') {
    return 'bg-rose-500 ring-2 ring-rose-500/20';
  }
  if (status === 'Prudence' || status === 'warn') {
    return 'bg-amber-500 ring-2 ring-amber-500/20';
  }
  return 'bg-sky-500 ring-2 ring-sky-500/20';
}

function getHealthCardStyles(status: 'Bon' | 'Prudence' | 'Mauvais'): string {
  if (status === 'Mauvais') {
    return 'bg-rose-50/90 border-rose-200 text-rose-950';
  }
  if (status === 'Prudence') {
    return 'bg-amber-50/90 border-amber-200 text-amber-950';
  }
  return 'bg-sky-50/90 border-sky-200 text-slate-900';
}

function getTempCardStyles(tempC: number | null | undefined): string {
  if (tempC == null) {
    return 'bg-slate-50 border-slate-200 text-slate-700';
  }
  if (tempC >= 65) {
    return 'bg-rose-50/90 border-rose-200 text-rose-950';
  }
  if (tempC >= 50) {
    return 'bg-amber-50/90 border-amber-200 text-amber-950';
  }
  return 'bg-slate-50 border-slate-200 text-slate-900';
}

export const WindowsDiskHealthPanel: React.FC<WindowsDiskHealthPanelProps> = React.memo(
  ({ drives, loading = false, onRefresh, onOpenDrive }) => {
    const mobileUsbDrives = useMemo(
      () => drives.filter((d) => d.isMtp || d.driveType === 'mobile-usb'),
      [drives]
    );

    const groups = useMemo<PhysicalDiskGroup[]>(() => {
      const map = new Map<string, DesktopDriveInfo[]>();
      for (const drv of drives) {
        if (drv.isMtp || drv.driveType === 'mobile-usb') continue;
        const diskNum = drv.health?.diskNumber;
        const key =
          diskNum !== null && diskNum !== undefined && drv.driveType !== 'network'
            ? `disk-${diskNum}`
            : `vol-${drv.rootPath}`;
        const existing = map.get(key);
        if (existing) {
          existing.push(drv);
        } else {
          map.set(key, [drv]);
        }
      }

      const result: PhysicalDiskGroup[] = [];
      for (const [key, parts] of map.entries()) {
        const sortedParts = [...parts].sort((a, b) => a.letter.localeCompare(b.letter));
        const primaryDrive =
          sortedParts.find((p) => p.health?.smartAttributes?.length) || sortedParts[0];
        const lettersLabel = sortedParts.map((p) => p.letter).join(' ');
        result.push({
          key,
          primaryDrive,
          partitions: sortedParts,
          lettersLabel,
        });
      }

      result.sort((a, b) => {
        const da = a.primaryDrive.health?.diskNumber;
        const db = b.primaryDrive.health?.diskNumber;
        if (da != null && db != null && da !== db) return da - db;
        return a.lettersLabel.localeCompare(b.lettersLabel);
      });

      return result;
    }, [drives]);

    const [selectedKey, setSelectedKey] = useState<string>('');
    const [smartExpanded, setSmartExpanded] = useState<boolean>(true);

    useEffect(() => {
      if (groups.length === 0) return;
      if (!selectedKey || !groups.some((g) => g.key === selectedKey)) {
        const cGroup = groups.find((g) =>
          g.partitions.some((p) => p.letter.toUpperCase() === 'C:')
        );
        setSelectedKey((cGroup || groups[0]).key);
      }
    }, [groups, selectedKey]);

    const activeGroup = useMemo(
      () => groups.find((g) => g.key === selectedKey) || groups[0] || null,
      [groups, selectedKey]
    );

    if (groups.length === 0) {
      return (
        <div className="rounded-xl bg-white text-slate-900 border border-slate-200/90 shadow-sm p-4 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-lg bg-sky-50 border border-sky-100 text-sky-700 flex items-center justify-center shrink-0">
              <HardDrive className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <p className="font-display text-sm font-semibold text-slate-900">
                {loading
                  ? 'Analyse matérielle et S.M.A.R.T. des disques Windows...'
                  : 'Aucun disque détecté pour le diagnostic.'}
              </p>
              <p className="text-xs text-slate-500 mt-0.5">
                Lecture des contrôleurs physiques, températures et état de santé.
              </p>
            </div>
          </div>
          {onRefresh && (
            <button
              type="button"
              onClick={onRefresh}
              disabled={loading}
              className="h-9 px-3.5 rounded-lg bg-[#0284C7] text-white hover:bg-[#0369A1] disabled:opacity-60 text-xs font-semibold flex items-center gap-1.5 shrink-0 transition-colors whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Actualiser
            </button>
          )}
        </div>
      );
    }

    if (!activeGroup) return null;

    const drv = activeGroup.primaryDrive;
    const health = drv.health;
    const statusLabel: 'Bon' | 'Prudence' | 'Mauvais' = health?.healthStatus || 'Bon';
    const healthPct = health?.healthPercent ?? null;
    const tempC = health?.temperatureC ?? null;
    const physicalTotalBytes =
      health?.physicalSizeBytes && health.physicalSizeBytes > 0
        ? health.physicalSizeBytes
        : activeGroup.partitions.reduce((sum, p) => sum + p.totalBytes, 0);
    const totalPartitionFree = activeGroup.partitions.reduce(
      (sum, p) => sum + p.freeBytes,
      0
    );

    const modelName = health?.model || drv.label || 'Disque local';
    const isSsd =
      health?.spindleSpeedRpm === 0 ||
      drv.mediaKind === 'SSD' ||
      drv.mediaKind === 'NVMe';
    const spindleLabel = isSsd
      ? '---- (SSD)'
      : health?.spindleSpeedRpm != null && health.spindleSpeedRpm > 0
      ? `${health.spindleSpeedRpm} tr/min`
      : '—';

    const hasErrorCounters =
      health?.readErrorsUncorrected != null || health?.writeErrorsTotal != null;
    const errorCountersText = hasErrorCounters
      ? `${health?.readErrorsUncorrected ?? 0} lect. / ${health?.writeErrorsTotal ?? 0} écr.`
      : '—';

    const smartAttrs = health?.smartAttributes || [];
    const hasAtaColumns = smartAttrs.some((a) => a.worst != null || a.threshold != null);

    return (
      <section
        aria-label="Diagnostic des disques durs"
        className="rounded-xl bg-white text-slate-900 border border-slate-200/90 shadow-[0_8px_24px_rgba(15,23,42,0.14)] overflow-hidden"
      >
        {mobileUsbDrives.length > 0 && (
          <div className="bg-emerald-50/95 border-b border-emerald-200/80 px-3.5 py-2 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <div className="w-7 h-7 rounded-lg bg-emerald-600 text-white flex items-center justify-center shrink-0">
                <Smartphone className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <p className="text-xs font-semibold text-emerald-950 truncate">
                  {mobileUsbDrives.length === 1
                    ? `Mobile connecté en USB : ${mobileUsbDrives[0].label}`
                    : `${mobileUsbDrives.length} appareils mobiles connectés en USB`}
                </p>
                <p className="text-[11px] text-emerald-800 truncate">
                  {mobileUsbDrives[0].note || 'Accès direct aux dossiers et transferts sans relier l’application mobile'}
                </p>
              </div>
            </div>
            {onOpenDrive && (
              <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                {mobileUsbDrives.map((mob) => (
                  <button
                    key={mob.rootPath}
                    type="button"
                    onClick={() => onOpenDrive(mob)}
                    className="h-7 px-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap"
                  >
                    <FolderOpen className="w-3.5 h-3.5" />
                    Explorer {mob.label}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Top Drive Selector Bar */}
        <div className="bg-slate-50 border-b border-slate-200 flex items-stretch justify-between gap-3 px-2.5 pt-1.5">
          <div className="flex items-stretch gap-1 overflow-x-auto no-scrollbar min-w-0">
            {groups.map((grp) => {
              const isActive = grp.key === activeGroup.key;
              const gHealth = grp.primaryDrive.health;
              const gStatus = gHealth?.healthStatus || 'Bon';
              const gTemp = gHealth?.temperatureC ?? null;
              return (
                <button
                  key={grp.key}
                  type="button"
                  onClick={() => setSelectedKey(grp.key)}
                  className={`flex items-center gap-2.5 px-3 py-1.5 rounded-t-lg text-left transition-colors duration-150 shrink-0 border-b-2 whitespace-nowrap ${
                    isActive
                      ? 'bg-white border-[#0284C7] text-slate-950'
                      : 'bg-transparent border-transparent text-slate-600 hover:bg-white/70 hover:text-slate-900'
                  }`}
                >
                  <span
                    className={`w-2.5 h-2.5 rounded-full shrink-0 ${getOrbClass(
                      gStatus
                    )}`}
                  />
                  <div className="leading-tight">
                    <div className="flex items-center gap-1.5 text-[11px] text-slate-500">
                      <span className="font-semibold text-slate-700">{gStatus}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono font-semibold text-slate-800 tabular-nums">
                        {gTemp !== null ? `${gTemp} °C` : '— °C'}
                      </span>
                    </div>
                    <div className="text-xs font-display font-bold tracking-tight text-slate-950 mt-0.5">
                      {grp.lettersLabel}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-1.5 pb-1.5 shrink-0">
            {onRefresh && (
              <button
                type="button"
                onClick={onRefresh}
                disabled={loading}
                title="Actualiser les capteurs S.M.A.R.T."
                className="h-8 px-2.5 rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 disabled:opacity-60 text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                <span className="hidden sm:inline">Actualiser</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setSmartExpanded((prev) => !prev)}
              className="h-8 px-2.5 rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 text-xs font-medium flex items-center gap-1 transition-colors whitespace-nowrap shrink-0"
            >
              <span>S.M.A.R.T.</span>
              {smartExpanded ? (
                <ChevronUp className="w-3.5 h-3.5" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" />
              )}
            </button>
          </div>
        </div>

        {/* Selected Drive Model & Capacity Header */}
        <div className="px-4 py-2.5 bg-white border-b border-slate-200/80 flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="font-display text-base sm:text-lg font-bold text-slate-950 tracking-tight truncate">
              {modelName}
              <span className="text-slate-400 font-normal mx-2">·</span>
              <span className="font-mono text-sm sm:text-base font-semibold text-slate-700 tabular-nums">
                {formatBytes(physicalTotalBytes)}
              </span>
            </h2>
            <p className="text-[11px] text-slate-500 truncate mt-0.5">
              {drv.mediaKind} · {health?.interfaceName || drv.driveType} · {activeGroup.partitions.length} partition{activeGroup.partitions.length > 1 ? 's' : ''}
            </p>
          </div>

          {onOpenDrive && (
            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
              {activeGroup.partitions.map((part) => (
                <button
                  key={part.rootPath}
                  type="button"
                  onClick={() => onOpenDrive(part)}
                  className="h-8 px-3 rounded-lg bg-[#0284C7] hover:bg-[#0369A1] text-white text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                  Ouvrir {part.letter}\
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Status Summary + 2-Column Hardware Telemetry */}
        <div className="p-4 bg-white grid grid-cols-1 lg:grid-cols-12 gap-5 border-b border-slate-200/80">
          {/* Left Health & Temperature Cards */}
          <div className="lg:col-span-3 flex flex-row lg:flex-col items-stretch justify-center gap-3">
            <div className={`flex-1 rounded-lg border px-3.5 py-2.5 text-center flex flex-col justify-center ${getHealthCardStyles(statusLabel)}`}>
              <span className="text-[11px] font-medium text-slate-500">
                État de santé
              </span>
              <div className="flex items-center justify-center gap-2 mt-1">
                <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${getOrbClass(statusLabel)}`} />
                <span className="font-display text-base font-bold leading-tight">
                  {statusLabel}
                </span>
              </div>
              {healthPct !== null && (
                <div className="font-mono text-sm font-bold tabular-nums text-slate-700 mt-0.5">
                  {healthPct} %
                </div>
              )}
            </div>

            <div className={`flex-1 rounded-lg border px-3.5 py-2.5 text-center flex flex-col justify-center ${getTempCardStyles(tempC)}`}>
              <span className="text-[11px] font-medium text-slate-500">
                Température
              </span>
              <div className="font-display text-lg font-bold tabular-nums mt-1">
                {tempC !== null ? `${tempC} °C` : '— °C'}
              </div>
              {health?.temperatureMaxC != null && (
                <div className="font-mono text-[10px] text-slate-500 tabular-nums mt-0.5">
                  Seuil max : {health.temperatureMaxC} °C
                </div>
              )}
            </div>
          </div>

          {/* Right 2-Column Specs + Partition Bars */}
          <div className="lg:col-span-9 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-1.5 text-xs">
              <div className="space-y-1.5">
                <SpecRow label="Firmware" value={health?.firmware || '—'} mono />
                <SpecRow label="Numéro de série" value={health?.serialNumber || '—'} mono />
                <SpecRow
                  label="Interface"
                  value={health?.interfaceName || drv.mediaKind || '—'}
                />
                <SpecRow
                  label="Mode de transfert"
                  value={health?.transferMode || health?.interfaceName || '—'}
                />
                <SpecRow
                  label="Partition / Format"
                  value={
                    health?.partitionStyle
                      ? `${drv.fileSystem} (${health.partitionStyle})`
                      : drv.fileSystem || '—'
                  }
                />
                <SpecRow label="Lettre de lecteur" value={activeGroup.lettersLabel} mono />
                <SpecRow label="Standard" value={health?.standard || '—'} />
                <SpecRow
                  label="Fonctionnalités"
                  value={
                    health?.features && health.features.length > 0
                      ? health.features.join(', ')
                      : '—'
                  }
                />
              </div>

              <div className="space-y-1.5">
                <SpecRow
                  label="Capacité brute"
                  value={formatBytes(physicalTotalBytes)}
                  mono
                />
                <SpecRow
                  label="Espace libre total"
                  value={formatBytes(totalPartitionFree)}
                  mono
                />
                <SpecRow
                  label="Total lecture hôte"
                  value={
                    health?.hostReadsBytes != null && health.hostReadsBytes > 0
                      ? formatBytes(health.hostReadsBytes)
                      : '—'
                  }
                  mono
                />
                <SpecRow
                  label="Total écriture hôte"
                  value={
                    health?.hostWritesBytes != null && health.hostWritesBytes > 0
                      ? formatBytes(health.hostWritesBytes)
                      : '—'
                  }
                  mono
                />
                <SpecRow label="Vitesse de rotation" value={spindleLabel} mono />
                <SpecRow
                  label="Nombre d'allumages"
                  value={
                    health?.powerOnCount != null ? `${health.powerOnCount} fois` : '—'
                  }
                  mono
                />
                <SpecRow
                  label="Heures de fonctionnement"
                  value={
                    health?.powerOnHours != null ? `${health.powerOnHours} heures` : '—'
                  }
                  mono
                />
                <SpecRow label="Erreurs (Lect. / Écr.)" value={errorCountersText} mono />
              </div>
            </div>

            {/* Partition Capacity Bars */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
              {activeGroup.partitions.map((part) => {
                const usedPct =
                  part.totalBytes > 0
                    ? Math.min(
                        100,
                        Math.max(1, Math.round((part.usedBytes / part.totalBytes) * 100))
                      )
                    : 0;
                const barTone =
                  usedPct >= 90
                    ? 'bg-rose-500'
                    : usedPct >= 75
                    ? 'bg-amber-500'
                    : 'bg-[#0284C7]';
                return (
                  <button
                    key={part.rootPath}
                    type="button"
                    onClick={() => onOpenDrive?.(part)}
                    className="text-left rounded-lg border border-slate-200 bg-slate-50/60 hover:bg-sky-50/50 hover:border-sky-300 px-3 py-2 transition-colors space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-slate-800 truncate">
                        {part.label} ({part.letter}) · {part.fileSystem}
                      </span>
                      <span className="font-mono font-semibold text-slate-700 tabular-nums shrink-0">
                        {usedPct}%
                      </span>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-slate-200/80 overflow-hidden">
                      <div
                        className={`h-full rounded-full ${barTone}`}
                        style={{ width: `${usedPct}%` }}
                      />
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-slate-500 tabular-nums">
                      <span>Utilisé : {formatBytes(part.usedBytes)}</span>
                      <span>Libre : {formatBytes(part.freeBytes)}</span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* S.M.A.R.T. Attribute Table */}
        {smartExpanded && (
          <div className="bg-white">
            {smartAttrs.length > 0 ? (
              <div className="max-h-48 overflow-y-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="sticky top-0 bg-slate-50/95 backdrop-blur-xs border-b border-slate-200 text-[11px] text-slate-600 font-semibold z-10">
                    <tr>
                      <th className="py-1.5 pl-3.5 pr-1.5 w-8" aria-label="État" />
                      <th className="py-1.5 px-2 w-12">ID</th>
                      <th className="py-1.5 px-2">Nom d&apos;attribut</th>
                      {hasAtaColumns && (
                        <>
                          <th className="py-1.5 px-2 text-right w-14 hidden sm:table-cell">
                            Actuel
                          </th>
                          <th className="py-1.5 px-2 text-right w-14 hidden sm:table-cell">
                            Pire
                          </th>
                          <th className="py-1.5 px-2 text-right w-14 hidden sm:table-cell">
                            Seuil
                          </th>
                        </>
                      )}
                      <th className="py-1.5 pl-2 pr-3.5 text-right">Valeurs brutes</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {smartAttrs.map((attr) => (
                      <tr key={attr.id} className="hover:bg-sky-50/40 transition-colors">
                        <td className="py-1.5 pl-3.5 pr-1.5">
                          <span
                            className={`inline-block w-2.5 h-2.5 rounded-full ${getOrbClass(
                              attr.status
                            )}`}
                          />
                        </td>
                        <td className="py-1.5 px-2 font-mono font-semibold text-slate-700">
                          {attr.id}
                        </td>
                        <td className="py-1.5 px-2 text-slate-800 font-medium">
                          <span>{attr.name}</span>
                          {attr.rawDisplay && (
                            <span className="ml-2 text-[11px] font-normal text-slate-500">
                              ({attr.rawDisplay})
                            </span>
                          )}
                        </td>
                        {hasAtaColumns && (
                          <>
                            <td className="py-1.5 px-2 text-right font-mono text-slate-600 tabular-nums hidden sm:table-cell">
                              {attr.current ?? '—'}
                            </td>
                            <td className="py-1.5 px-2 text-right font-mono text-slate-500 tabular-nums hidden sm:table-cell">
                              {attr.worst ?? '—'}
                            </td>
                            <td className="py-1.5 px-2 text-right font-mono text-slate-500 tabular-nums hidden sm:table-cell">
                              {attr.threshold ?? '—'}
                            </td>
                          </>
                        )}
                        <td className="py-1.5 pl-2 pr-3.5 text-right font-mono font-semibold text-slate-900 tabular-nums">
                          {attr.rawHex}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="px-4 py-2.5 text-xs text-slate-500 bg-slate-50">
                Ce volume ou contrôleur ne publie pas de registres S.M.A.R.T. détaillés sans privilèges administrateur.
              </div>
            )}
          </div>
        )}
      </section>
    );
  }
);

WindowsDiskHealthPanel.displayName = 'WindowsDiskHealthPanel';

const SpecRow: React.FC<{ label: string; value: string; mono?: boolean }> = ({
  label,
  value,
  mono = false,
}) => (
  <div className="flex items-baseline justify-between gap-3 border-b border-slate-100 pb-1 min-w-0">
    <span className="text-slate-500 font-medium shrink-0">{label}</span>
    <span
      title={value}
      className={`text-slate-900 font-semibold text-right truncate ${
        mono ? 'font-mono text-[11px]' : ''
      }`}
    >
      {value}
    </span>
  </div>
);
