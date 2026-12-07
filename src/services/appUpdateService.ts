import { Capacitor, CapacitorHttp, WebView } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { uint8ToBase64 } from './fileStore';
import { PivotDeviceSync } from './pivotDevicePlugin';
import { extractZipArchive } from './zipExtractor';

const GITHUB_REPO = 'Gavosta/Pivot';
const OTA_BUNDLE_DIR = 'ota-bundles';
const CHECK_CACHE_TTL_MS = 3 * 60 * 1000;

let cachedUpdateCheck: { at: number; result: UpdateCheckResult } | null = null;

interface WebViewCompat {
  setServerBasePath(options: { path: string }): Promise<void>;
  getServerBasePath(): Promise<{ path: string }>;
  persistServerBasePath(): Promise<void>;
}

const CapacitorWebView = WebView as unknown as WebViewCompat;

export interface CurrentAppVersionInfo {
  version: string;
  buildId: string;
  buildTime: string;
  releaseTag: string;
  isNative: boolean;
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
  updateKind: 'ota-android' | 'web-reload' | 'none';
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
  statusMessage: string;
}

export interface UpdateProgressEvent {
  stage: 'checking' | 'downloading' | 'extracting' | 'applying' | 'reloading' | 'done';
  percent: number;
  message: string;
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

async function fetchJsonCrossPlatform<T>(url: string, timeoutMs = 8000): Promise<T> {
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

interface WebVersionManifest {
  version?: string;
  buildId?: string;
  buildTime?: string;
  releaseTag?: string;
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

  const current = getCurrentAppInfo();
  const checkedAt = Date.now();

  let webManifest: WebVersionManifest | null = null;

  if (!current.isNative) {
    try {
      const res = await fetch(`./version.json?t=${Date.now()}`, { cache: 'no-store' });
      if (res.ok) {
        webManifest = (await res.json()) as WebVersionManifest;
      }
    } catch {
      // Ignore offline/local manifest error
    }
  }

  let githubRelease: {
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
  } | null = null;

  try {
    githubRelease = await fetchJsonCrossPlatform(
      `https://api.github.com/repos/${GITHUB_REPO}/releases/latest`,
      8000
    );
  } catch {
    // GitHub API may be unreachable offline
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

  // 1. Native Android OTA check
  if (current.isNative) {
    const latestTag = githubRelease?.tag_name || '';
    const newer = Boolean(
      latestTag && isRemoteTagNewer(latestTag, current.releaseTag, current.version)
    );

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

  // 2. Web / PWA live version check
  const webHasNewBuild = Boolean(
    webManifest?.buildId &&
      webManifest.buildId !== current.buildId &&
      !current.buildId.startsWith('local-')
  );
  const latestTag = githubRelease?.tag_name || webManifest?.releaseTag || '';
  const ghHasNewerTag = Boolean(
    latestTag &&
      current.releaseTag &&
      isRemoteTagNewer(latestTag, current.releaseTag, current.version)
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
  for (let hop = 0; hop < 4; hop += 1) {
    const res = await CapacitorHttp.get({
      url: targetUrl,
      headers: {
        Accept: 'application/octet-stream, */*',
      },
      responseType: 'arraybuffer',
    });

    if (
      (res.status === 301 || res.status === 302 || res.status === 307 || res.status === 308) &&
      res.headers
    ) {
      const nextLoc = res.headers.location || res.headers.Location;
      if (nextLoc) {
        targetUrl = nextLoc;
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

export async function applyOneClickAppUpdate(
  checkResult: UpdateCheckResult,
  onProgress?: (ev: UpdateProgressEvent) => void
): Promise<void> {
  // Native Android OTA flow using native ZIP download/extraction + WebView cache clear + setServerBasePath
  if (Capacitor.isNativePlatform()) {
    const otaUrl =
      checkResult.otaAsset?.browserDownloadUrl ||
      `https://github.com/${GITHUB_REPO}/releases/latest/download/pivot-web-bundle.zip`;

    const targetTag =
      checkResult.latestTag?.replace(/[^a-zA-Z0-9._-]/g, '_') || `ota-${Date.now()}`;

    onProgress?.({
      stage: 'downloading',
      percent: 25,
      message: 'Téléchargement et installation de la mise à jour...',
    });

    try {
      await clearBrowserCachesAndWorkers();
      const nativeRes = await PivotDeviceSync.installOtaBundle({
        url: otaUrl,
        tag: targetTag,
        buildId: checkResult.webRemoteBuildId,
      });
      if (nativeRes?.installed) {
        cachedUpdateCheck = null;
        onProgress?.({
          stage: 'done',
          percent: 100,
          message: 'Mise à jour installée ! Redémarrage...',
        });
        // Native side calls clearCache(true) + setServerBasePath; safety reload only if WebView didn't navigate
        window.setTimeout(() => {
          const url = new URL(window.location.href);
          url.searchParams.set('ota', String(Date.now()));
          window.location.replace(url.toString());
        }, 2200);
        return;
      }
    } catch (nativeErr) {
      const msg = nativeErr instanceof Error ? nativeErr.message : String(nativeErr || '');
      const isMissingNativeMethod =
        /not implemented|UNIMPLEMENTED/i.test(msg);
      if (!isMissingNativeMethod) {
        throw nativeErr instanceof Error
          ? nativeErr
          : new Error('Échec de l’installation OTA.');
      }
    }

    // Legacy APK fallback (before APK includes installOtaBundle)
    onProgress?.({
      stage: 'downloading',
      percent: 15,
      message: 'Téléchargement de la mise à jour en cours...',
    });

    const zipBytes = await downloadOtaZipBytes(otaUrl);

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
      const pct = 50 + Math.round((doneCount / entries.length) * 40);
      onProgress?.({
        stage: 'applying',
        percent: pct,
        message: `Installation des fichiers (${doneCount}/${entries.length})...`,
      });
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

    // Clean up stale previous OTA bundle directories to reclaim mobile storage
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

    cachedUpdateCheck = null;
    onProgress?.({
      stage: 'done',
      percent: 100,
      message: 'Mise à jour installée ! Redémarrage...',
    });

    window.setTimeout(() => {
      const url = new URL(window.location.href);
      url.searchParams.set('ota', String(Date.now()));
      window.location.replace(url.toString());
    }, 650);
    return;
  }

  // Web / Browser / PWA 1-click update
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
