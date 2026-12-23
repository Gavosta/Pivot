import { Capacitor, CapacitorHttp, WebView } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { uint8ToBase64 } from './fileStore';
import { PivotDeviceSync } from './pivotDevicePlugin';
import { extractZipArchive } from './zipExtractor';
import { backupPersistentStateNow } from './persistenceBackupService';

const GITHUB_REPO = 'Gavosta/Pivot';
const OTA_BUNDLE_DIR = 'ota-bundles';
const CHECK_CACHE_TTL_MS = 45 * 1000;

let cachedUpdateCheck: { at: number; result: UpdateCheckResult } | null = null;

interface WebViewCompat {
  setServerBasePath(options: { path: string }): Promise<void>;
  getServerBasePath(): Promise<{ path: string }>;
  persistServerBasePath(): Promise<void>;
}

const CapacitorWebView = WebView as unknown as WebViewCompat;

interface DesktopBridgeAppInfo {
  isElectron?: boolean;
  isPackaged?: boolean;
  isPortable?: boolean;
  portablePath?: string;
  execPath?: string;
  appVersion?: string;
  releaseTag?: string;
  buildId?: string;
  usingOtaDist?: boolean;
}

interface DesktopBridgeCapabilities {
  available?: boolean;
  updaterSupported?: boolean;
  appInfo?: DesktopBridgeAppInfo | null;
}

interface DesktopUpdateStatusResponse {
  status: 'idle' | 'running' | 'done' | 'error';
  stage:
    | 'idle'
    | 'downloading'
    | 'verifying'
    | 'extracting'
    | 'installing'
    | 'restarting'
    | 'done'
    | 'error';
  mode?: string;
  percent: number;
  downloadedBytes?: number;
  totalBytes?: number;
  message: string;
  error?: string | null;
  requiresRestart?: boolean;
}

export interface CurrentAppVersionInfo {
  version: string;
  buildId: string;
  buildTime: string;
  releaseTag: string;
  isNative: boolean;
  isElectron?: boolean;
  isPortable?: boolean;
  isPackaged?: boolean;
}

export interface RemoteReleaseAsset {
  id: number;
  name: string;
  size: number;
  browserDownloadUrl: string;
  apiAssetUrl: string;
}

export interface UpdateCheckResult {
  checkedAt: number;
  current: CurrentAppVersionInfo;
  hasUpdate: boolean;
  updateKind: 'win-desktop' | 'ota-android' | 'web-reload' | 'none';
  latestVersionLabel: string;
  latestTag?: string;
  releaseNotes?: string;
  publishedAt?: string;
  releaseHtmlUrl?: string;
  otaAsset?: RemoteReleaseAsset;
  apkAsset?: RemoteReleaseAsset;
  winInstallerAsset?: RemoteReleaseAsset;
  winPortableAsset?: RemoteReleaseAsset;
  webRemoteBuildId?: string;
  requiresApkInstall?: boolean;
  statusMessage: string;
}

export interface UpdateProgressEvent {
  stage: 'checking' | 'downloading' | 'extracting' | 'applying' | 'reloading' | 'done';
  percent: number;
  message: string;
}

function isElectronContext(): boolean {
  if (typeof window === 'undefined') return false;
  const w = window as unknown as { pivotDesktop?: { isElectron?: boolean } };
  if (w.pivotDesktop?.isElectron) return true;
  return typeof navigator !== 'undefined' && /electron/i.test(navigator.userAgent || '');
}

export function getCurrentAppInfo(): CurrentAppVersionInfo {
  const version =
    typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '1.0.0';
  const buildId =
    typeof __APP_BUILD_ID__ !== 'undefined' ? __APP_BUILD_ID__ : 'local';
  const buildTime =
    typeof __APP_BUILD_TIME__ !== 'undefined' ? __APP_BUILD_TIME__ : '';
  const releaseTag =
    typeof __APP_RELEASE_TAG__ !== 'undefined' ? __APP_RELEASE_TAG__ : '';

  return {
    version,
    buildId,
    buildTime,
    releaseTag,
    isNative: Capacitor.isNativePlatform(),
    isElectron: isElectronContext(),
  };
}

function parseVersionNumbers(tagOrVer: string): number[] {
  const match = tagOrVer.match(/(\d+)\.(\d+)\.(\d+)/);
  if (!match) return [];
  return [
    Number.parseInt(match[1], 10),
    Number.parseInt(match[2], 10),
    Number.parseInt(match[3], 10),
  ];
}

function isRemoteTagNewer(remoteTag: string, currentTag: string, currentVersion: string): boolean {
  const cleanRemote = remoteTag.trim();
  const cleanCurrent = currentTag.trim();
  if (!cleanRemote) return false;
  if (cleanCurrent && cleanRemote === cleanCurrent) return false;

  const remoteNums = parseVersionNumbers(cleanRemote);
  const currentNums = parseVersionNumbers(cleanCurrent || currentVersion);

  if (remoteNums.length === 3 && currentNums.length === 3) {
    for (let i = 0; i < 3; i += 1) {
      if (remoteNums[i] > currentNums[i]) return true;
      if (remoteNums[i] < currentNums[i]) return false;
    }
    return Boolean(cleanCurrent && cleanRemote !== cleanCurrent);
  }

  return cleanRemote !== cleanCurrent;
}

function base64ToUint8(base64: string): Uint8Array {
  const clean = base64.replace(/^data:[^;]+;base64,/, '');
  const binary = atob(clean);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

async function fetchJsonCrossPlatform<T>(url: string, timeoutMs = 9000): Promise<T> {
  if (Capacitor.isNativePlatform()) {
    const res = await CapacitorHttp.get({
      url,
      connectTimeout: timeoutMs,
      readTimeout: timeoutMs,
      headers: {
        Accept: 'application/vnd.github+json',
        'Cache-Control': 'no-cache',
      },
    });
    if (res.status < 200 || res.status >= 300) {
      throw new Error(`HTTP ${res.status}`);
    }
    return (typeof res.data === 'string' ? JSON.parse(res.data) : res.data) as T;
  }

  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = ctrl ? window.setTimeout(() => ctrl.abort(), timeoutMs) : null;
  try {
    const res = await fetch(url, {
      cache: 'no-store',
      signal: ctrl?.signal,
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    return (await res.json()) as T;
  } finally {
    if (timer !== null) {
      window.clearTimeout(timer);
    }
  }
}

async function fetchDesktopCapabilities(): Promise<DesktopBridgeCapabilities | null> {
  if (Capacitor.isNativePlatform() || typeof window === 'undefined') return null;
  if (!isElectronContext()) return null;
  try {
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctrl ? window.setTimeout(() => ctrl.abort(), 2500) : null;
    try {
      const res = await fetch('/__pivot_desktop/capabilities', {
        cache: 'no-store',
        signal: ctrl?.signal,
      });
      if (!res.ok) return null;
      return (await res.json()) as DesktopBridgeCapabilities;
    } finally {
      if (timer !== null) window.clearTimeout(timer);
    }
  } catch {
    return null;
  }
}

interface WebVersionManifest {
  version?: string;
  buildId?: string;
  buildTime?: string;
  releaseTag?: string;
}

interface GitHubLatestReleasePayload {
  tag_name?: string;
  name?: string;
  body?: string;
  published_at?: string;
  html_url?: string;
  assets?: Array<{
    id: number;
    name: string;
    size: number;
    browser_download_url: string;
    url: string;
  }>;
}

export async function checkForAppUpdate(options?: {
  force?: boolean;
}): Promise<UpdateCheckResult> {
  if (
    !options?.force &&
    cachedUpdateCheck &&
    Date.now() - cachedUpdateCheck.at < CHECK_CACHE_TTL_MS
  ) {
    return cachedUpdateCheck.result;
  }

  let current = getCurrentAppInfo();
  const checkedAt = Date.now();

  const desktopCaps = await fetchDesktopCapabilities();
  const desktopAppInfo = desktopCaps?.appInfo || null;
  const isDesktopElectron = Boolean(desktopCaps?.updaterSupported && desktopAppInfo?.isElectron);

  if (desktopAppInfo) {
    current = {
      ...current,
      version: desktopAppInfo.appVersion || current.version,
      releaseTag: desktopAppInfo.releaseTag || current.releaseTag,
      buildId: desktopAppInfo.buildId || current.buildId,
      isElectron: true,
      isPortable: Boolean(desktopAppInfo.isPortable),
      isPackaged: Boolean(desktopAppInfo.isPackaged),
    };
  }

  let webManifest: WebVersionManifest | null = null;
  if (!current.isNative) {
    try {
      const res = await fetch(`./version.json?t=${Date.now()}`, { cache: 'no-store' });
      if (res.ok) {
        webManifest = (await res.json()) as WebVersionManifest;
        if (!current.releaseTag && webManifest.releaseTag) {
          current = { ...current, releaseTag: webManifest.releaseTag };
        }
      }
    } catch {
      // Ignore offline/local manifest error
    }
  }

  let githubRelease: GitHubLatestReleasePayload | null = null;

  if (isDesktopElectron) {
    try {
      const bridgeRes = await fetchJsonCrossPlatform<{
        ok?: boolean;
        release?: GitHubLatestReleasePayload;
      }>(
        `/__pivot_desktop/update/github-latest?repo=${encodeURIComponent(GITHUB_REPO)}`,
        12000
      );
      if (bridgeRes?.ok && bridgeRes.release) {
        githubRelease = bridgeRes.release;
      }
    } catch {
      // Fall back to direct fetch below
    }
  }

  if (!githubRelease) {
    try {
      githubRelease = await fetchJsonCrossPlatform<GitHubLatestReleasePayload>(
        `https://api.github.com/repos/${GITHUB_REPO}/releases/latest`,
        9000
      );
    } catch {
      // GitHub API may be unreachable offline
    }
  }

  const assets: RemoteReleaseAsset[] = (githubRelease?.assets || []).map((a) => ({
    id: a.id,
    name: a.name,
    size: a.size,
    browserDownloadUrl: a.browser_download_url,
    apiAssetUrl: a.url,
  }));

  const otaAsset = assets.find((a) => a.name === 'pivot-web-bundle.zip');
  const apkAsset = assets.find(
    (a) => a.name.endsWith('.apk') && !a.name.includes('unsigned')
  );
  const winInstallerAsset = assets.find(
    (a) =>
      a.name.toLowerCase().endsWith('.exe') &&
      (a.name.toLowerCase().includes('setup') || !a.name.toLowerCase().includes('portable'))
  );
  const winPortableAsset = assets.find(
    (a) =>
      a.name.toLowerCase().endsWith('.exe') &&
      a.name.toLowerCase().includes('portable')
  );

  // 1. Native Android OTA & native capability check
  if (current.isNative) {
    const latestTag = githubRelease?.tag_name || '';
    const newer = Boolean(
      latestTag && isRemoteTagNewer(latestTag, current.releaseTag, current.version)
    );
    let apkSupportsLibVlc = false;
    try {
      const storageStatus = await PivotDeviceSync.getStorageStatus();
      apkSupportsLibVlc = Boolean(storageStatus?.supportsLibVlc);
    } catch {
      apkSupportsLibVlc = false;
    }

    if (!apkSupportsLibVlc) {
      const out: UpdateCheckResult = {
        checkedAt,
        current,
        hasUpdate: true,
        updateKind: 'ota-android',
        requiresApkInstall: true,
        latestVersionLabel: githubRelease?.name || latestTag || current.releaseTag || `v${current.version}`,
        latestTag: latestTag || current.releaseTag,
        releaseNotes: githubRelease?.body,
        publishedAt: githubRelease?.published_at,
        releaseHtmlUrl: githubRelease?.html_url,
        otaAsset,
        apkAsset,
        winInstallerAsset,
        winPortableAsset,
        statusMessage:
          'Mise à jour APK requise pour activer le lecteur vidéo intégré LibVLC (MKV, H.265, 10-bit, AC3/DTS). La mise à jour OTA seule ne peut pas ajouter de moteur natif.',
      };
      cachedUpdateCheck = { at: Date.now(), result: out };
      return out;
    }

    if (newer && otaAsset) {
      const out: UpdateCheckResult = {
        checkedAt,
        current,
        hasUpdate: true,
        updateKind: 'ota-android',
        latestVersionLabel: githubRelease?.name || latestTag,
        latestTag,
        releaseNotes: githubRelease?.body,
        publishedAt: githubRelease?.published_at,
        releaseHtmlUrl: githubRelease?.html_url,
        otaAsset,
        apkAsset,
        winInstallerAsset,
        winPortableAsset,
        statusMessage: `Nouvelle mise à jour prête (${latestTag}) — installation directe sans retélécharger l’APK.`,
      };
      cachedUpdateCheck = { at: Date.now(), result: out };
      return out;
    }

    if (newer && apkAsset) {
      const out: UpdateCheckResult = {
        checkedAt,
        current,
        hasUpdate: true,
        updateKind: 'ota-android',
        latestVersionLabel: githubRelease?.name || latestTag,
        latestTag,
        releaseNotes: githubRelease?.body,
        publishedAt: githubRelease?.published_at,
        releaseHtmlUrl: githubRelease?.html_url,
        apkAsset,
        winInstallerAsset,
        winPortableAsset,
        statusMessage: `Nouvelle version ${latestTag} disponible sur GitHub Releases.`,
      };
      cachedUpdateCheck = { at: Date.now(), result: out };
      return out;
    }

    const out: UpdateCheckResult = {
      checkedAt,
      current,
      hasUpdate: false,
      updateKind: 'none',
      latestVersionLabel: githubRelease?.name || current.releaseTag || `v${current.version}`,
      latestTag: latestTag || current.releaseTag,
      releaseNotes: githubRelease?.body,
      publishedAt: githubRelease?.published_at,
      releaseHtmlUrl: githubRelease?.html_url,
      otaAsset,
      apkAsset,
      winInstallerAsset,
      winPortableAsset,
      statusMessage: 'Votre application Android est déjà à jour.',
    };
    cachedUpdateCheck = { at: Date.now(), result: out };
    return out;
  }

  // 2. Windows Electron Desktop check
  const latestTag = githubRelease?.tag_name || webManifest?.releaseTag || '';
  const ghHasNewerTag = Boolean(
    latestTag && isRemoteTagNewer(latestTag, current.releaseTag, current.version)
  );

  if (isDesktopElectron) {
    const hasDesktopPkg = Boolean(
      (current.isPortable ? winPortableAsset || winInstallerAsset : winInstallerAsset || winPortableAsset) ||
        otaAsset
    );
    if (ghHasNewerTag && hasDesktopPkg) {
      const out: UpdateCheckResult = {
        checkedAt,
        current,
        hasUpdate: true,
        updateKind: 'win-desktop',
        latestVersionLabel: githubRelease?.name || latestTag,
        latestTag: latestTag || undefined,
        releaseNotes: githubRelease?.body,
        publishedAt: githubRelease?.published_at,
        releaseHtmlUrl: githubRelease?.html_url,
        otaAsset,
        apkAsset,
        winInstallerAsset,
        winPortableAsset,
        statusMessage: current.isPortable
          ? `Nouvelle version Windows Portable (${latestTag}) prête — remplacement et redémarrage automatiques.`
          : `Nouvelle version Windows (${latestTag}) prête — téléchargement et installation automatiques.`,
      };
      cachedUpdateCheck = { at: Date.now(), result: out };
      return out;
    }

    const out: UpdateCheckResult = {
      checkedAt,
      current,
      hasUpdate: false,
      updateKind: 'none',
      latestVersionLabel: githubRelease?.name || current.releaseTag || `v${current.version}`,
      latestTag: latestTag || current.releaseTag || undefined,
      releaseNotes: githubRelease?.body,
      publishedAt: githubRelease?.published_at,
      releaseHtmlUrl: githubRelease?.html_url,
      otaAsset,
      apkAsset,
      winInstallerAsset,
      winPortableAsset,
      statusMessage: 'Votre application Windows est déjà à jour.',
    };
    cachedUpdateCheck = { at: Date.now(), result: out };
    return out;
  }

  // 3. Web / Browser / PWA live version check
  const webHasNewBuild = Boolean(
    webManifest?.buildId &&
      webManifest.buildId !== current.buildId &&
      !current.buildId.startsWith('local-')
  );

  if (webHasNewBuild || ghHasNewerTag) {
    const out: UpdateCheckResult = {
      checkedAt,
      current,
      hasUpdate: true,
      updateKind: 'web-reload',
      latestVersionLabel:
        githubRelease?.name ||
        (webManifest?.version ? `v${webManifest.version}` : 'Nouvelle version'),
      latestTag: latestTag || undefined,
      releaseNotes: githubRelease?.body,
      publishedAt: githubRelease?.published_at,
      releaseHtmlUrl: githubRelease?.html_url,
      otaAsset,
      apkAsset,
      winInstallerAsset,
      winPortableAsset,
      webRemoteBuildId: webManifest?.buildId,
      statusMessage: 'Une nouvelle version de l’application est prête à être appliquée en 1 clic.',
    };
    cachedUpdateCheck = { at: Date.now(), result: out };
    return out;
  }

  const out: UpdateCheckResult = {
    checkedAt,
    current,
    hasUpdate: false,
    updateKind: 'none',
    latestVersionLabel:
      githubRelease?.name ||
      (webManifest?.version ? `v${webManifest.version}` : `v${current.version}`),
    latestTag: latestTag || undefined,
    releaseNotes: githubRelease?.body,
    publishedAt: githubRelease?.published_at,
    releaseHtmlUrl: githubRelease?.html_url,
    otaAsset,
    apkAsset,
    winInstallerAsset,
    winPortableAsset,
    webRemoteBuildId: webManifest?.buildId,
    statusMessage: 'L’application est à jour.',
  };
  cachedUpdateCheck = { at: Date.now(), result: out };
  return out;
}

async function clearBrowserCachesAndWorkers(): Promise<void> {
  if (typeof window === 'undefined') return;
  if ('caches' in window) {
    try {
      const keys = await window.caches.keys();
      await Promise.all(keys.map((key) => window.caches.delete(key)));
    } catch {
      // Ignore cache clear failure
    }
  }
  if ('serviceWorker' in navigator) {
    try {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(
        regs.map(async (reg) => {
          await reg.update().catch(() => {});
          if (reg.waiting) {
            reg.waiting.postMessage({ type: 'SKIP_WAITING' });
          }
        })
      );
    } catch {
      // Ignore SW error
    }
  }
}

async function downloadOtaZipBytes(initialUrl: string): Promise<Uint8Array> {
  let targetUrl = initialUrl;
  for (let hop = 0; hop < 8; hop += 1) {
    const isGitHubApi = /https?:\/\/api\.github\.com\//i.test(targetUrl);
    const res = await CapacitorHttp.get({
      url: targetUrl,
      headers: {
        // GitHub REST API only redirects to the binary asset when Accept is strictly application/octet-stream
        Accept: isGitHubApi ? 'application/octet-stream' : '*/*',
        'User-Agent': 'Pivot-Android-OTA/1.0',
      },
      responseType: 'arraybuffer',
    });

    if (
      (res.status === 301 || res.status === 302 || res.status === 307 || res.status === 308) &&
      res.headers
    ) {
      const nextLoc = res.headers.location || res.headers.Location;
      if (nextLoc) {
        targetUrl = new URL(nextLoc, targetUrl).toString();
        continue;
      }
    }

    if (res.status < 200 || res.status >= 300 || !res.data) {
      throw new Error(`Échec du téléchargement OTA (HTTP ${res.status}).`);
    }

    return typeof res.data === 'string'
      ? base64ToUint8(res.data)
      : new Uint8Array(res.data as ArrayBuffer);
  }
  throw new Error('Trop de redirections lors du téléchargement OTA.');
}

function buildOtaCandidateUrls(result: UpdateCheckResult): string[] {
  const candidates: string[] = [];
  const pushUnique = (raw?: string) => {
    const url = (raw || '').trim();
    if (url && !candidates.includes(url)) {
      candidates.push(url);
    }
  };
  pushUnique(result.otaAsset?.browserDownloadUrl);
  pushUnique(`https://github.com/${GITHUB_REPO}/releases/latest/download/pivot-web-bundle.zip`);
  pushUnique(result.otaAsset?.apiAssetUrl);
  return candidates;
}

function isNotFoundOrGoneError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err || '');
  return /\bHTTP\s*(404|410)\b/i.test(msg);
}

function isTransientNetworkError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err || '');
  return /\bHTTP\s*(429|500|502|503|504)\b/i.test(msg);
}

function mapDesktopStage(
  stage: DesktopUpdateStatusResponse['stage']
): UpdateProgressEvent['stage'] {
  switch (stage) {
    case 'downloading':
      return 'downloading';
    case 'verifying':
    case 'extracting':
      return 'extracting';
    case 'installing':
      return 'applying';
    case 'restarting':
      return 'reloading';
    case 'done':
      return 'done';
    default:
      return 'checking';
  }
}

async function applyWindowsDesktopUpdate(
  checkResult: UpdateCheckResult,
  onProgress?: (ev: UpdateProgressEvent) => void
): Promise<void> {
  onProgress?.({
    stage: 'downloading',
    percent: 4,
    message: 'Démarrage de la mise à jour Windows...',
  });

  const startRes = await fetch('/__pivot_desktop/update/start', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      kind: 'auto',
      installerUrl: checkResult.winInstallerAsset?.browserDownloadUrl,
      portableUrl: checkResult.winPortableAsset?.browserDownloadUrl,
      otaUrl: checkResult.otaAsset?.browserDownloadUrl,
      targetTag: checkResult.latestTag,
    }),
  });

  if (!startRes.ok) {
    const errPayload = (await startRes.json().catch(() => ({}))) as { error?: string };
    throw new Error(errPayload.error || `Impossible de démarrer la mise à jour (HTTP ${startRes.status}).`);
  }

  for (let tick = 0; tick < 1200; tick += 1) {
    await new Promise((r) => setTimeout(r, 320));
    const statusRes = await fetch('/__pivot_desktop/update/status', { cache: 'no-store' });
    if (!statusRes.ok) {
      throw new Error('Connexion perdue avec le service de mise à jour Windows.');
    }
    const st = (await statusRes.json()) as DesktopUpdateStatusResponse;
    onProgress?.({
      stage: mapDesktopStage(st.stage),
      percent: Math.max(2, Math.min(100, Number(st.percent || 0))),
      message: st.message || 'Mise à jour en cours...',
    });

    if (st.status === 'error') {
      throw new Error(st.error || st.message || 'Échec de la mise à jour Windows.');
    }
    if (st.status === 'done') {
      cachedUpdateCheck = null;
      await clearBrowserCachesAndWorkers();
      onProgress?.({
        stage: 'done',
        percent: 100,
        message: st.message || 'Mise à jour appliquée !',
      });
      return;
    }
  }

  throw new Error('Délai dépassé lors du téléchargement de la mise à jour Windows.');
}

export async function applyOneClickAppUpdate(
  checkResult: UpdateCheckResult,
  onProgress?: (ev: UpdateProgressEvent) => void
): Promise<void> {
  await backupPersistentStateNow().catch(() => false);

  // 1. Windows Electron Desktop update (.EXE portable swap, NSIS installer, or OTA zip fallback)
  if (!Capacitor.isNativePlatform() && (checkResult.current.isElectron || isElectronContext())) {
    const caps = await fetchDesktopCapabilities();
    if (caps?.updaterSupported) {
      await applyWindowsDesktopUpdate(checkResult, onProgress);
      return;
    }
  }

  // 2. Native Android OTA flow using native ZIP download/extraction + WebView cache clear + setServerBasePath
  if (Capacitor.isNativePlatform()) {
    let activeResult = checkResult;
    const isStaleCheck =
      !activeResult.checkedAt ||
      Date.now() - activeResult.checkedAt > 10 * 1000 ||
      !activeResult.otaAsset;
    if (isStaleCheck) {
      try {
        activeResult = await checkForAppUpdate({ force: true });
      } catch {
        // Continue with existing metadata and fallback URLs
      }
    }

    let didRefreshAfter404 = isStaleCheck;
    const triedUrls = new Set<string>();
    let candidateUrls = buildOtaCandidateUrls(activeResult);
    let targetTag =
      activeResult.latestTag?.replace(/[^a-zA-Z0-9._-]/g, '_') || `ota-${Date.now()}`;

    onProgress?.({
      stage: 'downloading',
      percent: 8,
      message: 'Préparation du téléchargement OTA...',
    });

    let progressSub: { remove: () => Promise<void> } | null = null;
    try {
      progressSub = await PivotDeviceSync.addListener('otaProgress', (ev) => {
        onProgress?.({
          stage: ev.stage,
          percent: ev.percent,
          message: ev.message,
        });
      });
    } catch {
      progressSub = null;
    }

    let nativeMissingMethod = false;
    let lastNativeErr: unknown = null;

    try {
      await clearBrowserCachesAndWorkers();

      for (let idx = 0; idx < candidateUrls.length; idx += 1) {
        const candidateUrl = candidateUrls[idx];
        if (!candidateUrl || triedUrls.has(candidateUrl)) continue;
        triedUrls.add(candidateUrl);

        if (idx > 0) {
          onProgress?.({
            stage: 'downloading',
            percent: 10,
            message: 'Nouvelle tentative de téléchargement OTA...',
          });
        }

        try {
          const nativeRes = await PivotDeviceSync.installOtaBundle({
            url: candidateUrl,
            tag: targetTag,
            buildId: activeResult.webRemoteBuildId,
          });
          if (nativeRes?.installed) {
            cachedUpdateCheck = null;
            onProgress?.({
              stage: 'done',
              percent: 100,
              message: 'Mise à jour installée ! Redémarrage...',
            });
            // Native side clears WebView cache and calls setServerBasePath(finalBasePath) cleanly after 180ms.
            // Only run safety reload if WebView somehow did not unload within 4.5s.
            let unloaded = false;
            const onPageHide = () => {
              unloaded = true;
            };
            window.addEventListener('pagehide', onPageHide, { once: true });
            window.setTimeout(() => {
              window.removeEventListener('pagehide', onPageHide);
              if (!unloaded) {
                const url = new URL(window.location.href);
                url.searchParams.set('ota', String(Date.now()));
                window.location.replace(url.toString());
              }
            }, 4500);
            return;
          }
        } catch (nativeErr) {
          lastNativeErr = nativeErr;
          const msg = nativeErr instanceof Error ? nativeErr.message : String(nativeErr || '');
          if (/not implemented|UNIMPLEMENTED/i.test(msg)) {
            nativeMissingMethod = true;
            break;
          }

          // If GitHub returned 404/410 (e.g. old release replaced/deleted), re-check latest release once
          if (isNotFoundOrGoneError(nativeErr)) {
            if (!didRefreshAfter404) {
              didRefreshAfter404 = true;
              try {
                const refreshed = await checkForAppUpdate({ force: true });
                activeResult = refreshed;
                targetTag =
                  refreshed.latestTag?.replace(/[^a-zA-Z0-9._-]/g, '_') || targetTag;
                for (const freshUrl of buildOtaCandidateUrls(refreshed)) {
                  if (!triedUrls.has(freshUrl) && !candidateUrls.includes(freshUrl)) {
                    candidateUrls.push(freshUrl);
                  }
                }
              } catch {
                // Keep trying remaining candidates
              }
            }
            continue;
          }

          if (isTransientNetworkError(nativeErr)) {
            await new Promise((r) => setTimeout(r, 900));
            continue;
          }

          // Older APKs receive JSON instead of a redirect on api.github.com when Accept includes */*
          if (/api\.github\.com/i.test(candidateUrl) || /HTML|ZIP/i.test(msg)) {
            continue;
          }

          throw nativeErr instanceof Error
            ? nativeErr
            : new Error('Échec de l’installation OTA.');
        }
      }

      if (!nativeMissingMethod && lastNativeErr) {
        if (isNotFoundOrGoneError(lastNativeErr)) {
          throw new Error(
            'Le paquet OTA (pivot-web-bundle.zip) est introuvable (HTTP 404). Vérifiez la dernière release sur GitHub ou téléchargez l’APK directement.'
          );
        }
        throw lastNativeErr instanceof Error
          ? lastNativeErr
          : new Error('Échec de l’installation OTA.');
      }
    } finally {
      if (progressSub) {
        await progressSub.remove().catch(() => {});
      }
    }

    // Legacy APK fallback (for older APKs before installOtaBundle native method)
    onProgress?.({
      stage: 'downloading',
      percent: 15,
      message: 'Téléchargement de la mise à jour en cours...',
    });

    let zipBytes: Uint8Array | null = null;
    let lastLegacyErr: unknown = null;
    const legacyTried = new Set<string>();
    const legacyCandidates = buildOtaCandidateUrls(activeResult);
    for (const candidateUrl of legacyCandidates) {
      if (!candidateUrl || legacyTried.has(candidateUrl)) continue;
      legacyTried.add(candidateUrl);
      try {
        zipBytes = await downloadOtaZipBytes(candidateUrl);
        break;
      } catch (err) {
        lastLegacyErr = err;
        if (isNotFoundOrGoneError(err) || isTransientNetworkError(err)) {
          continue;
        }
        throw err;
      }
    }
    if (!zipBytes) {
      if (isNotFoundOrGoneError(lastLegacyErr)) {
        throw new Error(
          'Le paquet OTA (pivot-web-bundle.zip) est introuvable (HTTP 404). Vérifiez la dernière release sur GitHub ou téléchargez l’APK directement.'
        );
      }
      throw lastLegacyErr instanceof Error
        ? lastLegacyErr
        : new Error('Échec du téléchargement OTA.');
    }

    onProgress?.({
      stage: 'extracting',
      percent: 45,
      message: 'Extraction des nouveaux fichiers de l’application...',
    });

    const rawEntries = await extractZipArchive(zipBytes);
    const hasRootIndex = rawEntries.some((e) => e.path === 'index.html');
    let entries = rawEntries;
    if (!hasRootIndex) {
      const nestedIndex = rawEntries.find((e) => /^[^/]+\/index\.html$/i.test(e.path));
      if (nestedIndex) {
        const prefix = nestedIndex.path.slice(0, nestedIndex.path.indexOf('/') + 1);
        entries = rawEntries
          .filter((e) => e.path.startsWith(prefix))
          .map((e) => ({ ...e, path: e.path.slice(prefix.length) }))
          .filter((e) => e.path.length > 0);
      }
    }
    if (!entries.some((e) => e.path === 'index.html')) {
      throw new Error('Le paquet de mise à jour ne contient pas index.html.');
    }

    const bundleRoot = `${OTA_BUNDLE_DIR}/${targetTag}`;
    const WRITE_CHUNK = 8;
    for (let i = 0; i < entries.length; i += WRITE_CHUNK) {
      const slice = entries.slice(i, i + WRITE_CHUNK);
      await Promise.all(
        slice.map((entry) =>
          Filesystem.writeFile({
            path: `${bundleRoot}/${entry.path}`,
            data: uint8ToBase64(entry.bytes),
            directory: Directory.Data,
            recursive: true,
          })
        )
      );

      const doneCount = Math.min(entries.length, i + slice.length);
      const pct = 50 + Math.round((doneCount / entries.length) * 38);
      onProgress?.({
        stage: 'applying',
        percent: pct,
        message: `Installation des fichiers (${doneCount}/${entries.length})...`,
      });
    }

    // Clean up older OTA directories BEFORE switching WebView base path
    try {
      const existingDirs = await Filesystem.readdir({
        path: OTA_BUNDLE_DIR,
        directory: Directory.Data,
      });
      await Promise.all(
        existingDirs.files
          .filter((f) => f.type === 'directory' && f.name !== targetTag)
          .map((f) =>
            Filesystem.rmdir({
              path: `${OTA_BUNDLE_DIR}/${f.name}`,
              directory: Directory.Data,
              recursive: true,
            }).catch(() => {})
          )
      );
    } catch {
      // Ignore cleanup errors
    }

    const uriRes = await Filesystem.getUri({
      directory: Directory.Data,
      path: bundleRoot,
    });
    const localFsPath = uriRes.uri.replace(/^file:\/\//, '');

    onProgress?.({
      stage: 'reloading',
      percent: 96,
      message: 'Activation de la nouvelle version...',
    });

    await clearBrowserCachesAndWorkers();
    await CapacitorWebView.setServerBasePath({ path: localFsPath });
    await CapacitorWebView.persistServerBasePath();

    cachedUpdateCheck = null;
    onProgress?.({
      stage: 'done',
      percent: 100,
      message: 'Mise à jour installée ! Redémarrage...',
    });

    let unloaded = false;
    const onPageHide = () => {
      unloaded = true;
    };
    window.addEventListener('pagehide', onPageHide, { once: true });
    window.setTimeout(() => {
      window.removeEventListener('pagehide', onPageHide);
      if (!unloaded) {
        const url = new URL(window.location.href);
        url.searchParams.set('ota', String(Date.now()));
        window.location.replace(url.toString());
      }
    }, 1800);
    return;
  }

  // 3. Web / Browser / PWA 1-click update
  onProgress?.({
    stage: 'downloading',
    percent: 35,
    message: 'Récupération de la dernière version...',
  });

  await clearBrowserCachesAndWorkers();
  cachedUpdateCheck = null;

  onProgress?.({
    stage: 'reloading',
    percent: 85,
    message: 'Application de la mise à jour...',
  });

  await new Promise((r) => setTimeout(r, 350));

  onProgress?.({
    stage: 'done',
    percent: 100,
    message: 'Rechargement de Pivot...',
  });

  const url = new URL(window.location.href);
  url.searchParams.set('v', String(Date.now()));
  window.location.replace(url.toString());
}
