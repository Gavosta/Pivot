import { Capacitor, CapacitorHttp, WebView } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { uint8ToBase64 } from './fileStore';
import { PivotDeviceSync } from './pivotDevicePlugin';
import { extractZipArchive } from './zipExtractor';

const GITHUB_REPO = 'Gavosta/Pivot';
const OTA_TAG_KEY = 'pivot_ota_installed_tag';
const OTA_BUILD_KEY = 'pivot_ota_installed_build_id';
const OTA_BUNDLE_DIR = 'ota-bundles';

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

async function fetchJsonCrossPlatform<T>(url: string): Promise<T> {
  if (Capacitor.isNativePlatform()) {
    const res = await CapacitorHttp.get({
      url,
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

  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  return (await res.json()) as T;
}

interface WebVersionManifest {
  version?: string;
  buildId?: string;
  buildTime?: string;
  releaseTag?: string;
}

export async function checkForAppUpdate(): Promise<UpdateCheckResult> {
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
      `https://api.github.com/repos/${GITHUB_REPO}/releases/latest`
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

  // 1. Native Android OTA check
  if (current.isNative) {
    const latestTag = githubRelease?.tag_name || '';
    const newer = Boolean(
      latestTag && isRemoteTagNewer(latestTag, current.releaseTag, current.version)
    );

    if (newer && otaAsset) {
      return {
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
        statusMessage: `Nouvelle mise à jour prête (${latestTag}) — installation directe sans retélécharger l’APK.`,
      };
    }

    if (newer && apkAsset) {
      return {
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
        statusMessage: `Nouvelle version ${latestTag} disponible sur GitHub Releases.`,
      };
    }

    return {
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
      statusMessage: 'Votre application Android est déjà à jour.',
    };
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
    return {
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
      webRemoteBuildId: webManifest?.buildId,
      statusMessage: 'Une nouvelle version de l’application est prête à être appliquée en 1 clic.',
    };
  }

  return {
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
    webRemoteBuildId: webManifest?.buildId,
    statusMessage: 'L’application est à jour.',
  };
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

export async function applyOneClickAppUpdate(
  checkResult: UpdateCheckResult,
  onProgress?: (ev: UpdateProgressEvent) => void
): Promise<void> {
  // Native Android OTA flow using native ZipInputStream + WebView cache clear + CAP_SERVER_PATH
  if (Capacitor.isNativePlatform()) {
    if (!checkResult.otaAsset) {
      throw new Error(
        'Aucun paquet OTA trouvé dans cette Release. Installez le nouvel APK directement.'
      );
    }

    const targetTag =
      checkResult.latestTag?.replace(/[^a-zA-Z0-9._-]/g, '_') || `ota-${Date.now()}`;

    onProgress?.({
      stage: 'downloading',
      percent: 20,
      message: 'Téléchargement et installation de la mise à jour...',
    });

    try {
      const nativeRes = await PivotDeviceSync.installOtaBundle({
        url: checkResult.otaAsset.browserDownloadUrl,
        tag: targetTag,
      });
      if (nativeRes?.installed) {
        if (checkResult.latestTag) {
          localStorage.setItem(OTA_TAG_KEY, checkResult.latestTag);
        }
        if (nativeRes.buildId) {
          localStorage.setItem(OTA_BUILD_KEY, nativeRes.buildId);
        }
        onProgress?.({
          stage: 'done',
          percent: 100,
          message: 'Mise à jour appliquée ! Redémarrage de Pivot...',
        });
        return;
      }
    } catch (nativeErr) {
      const msg = nativeErr instanceof Error ? nativeErr.message : String(nativeErr || '');
      if (!msg.toLowerCase().includes('not implemented') && !msg.toLowerCase().includes('unimplemented')) {
        throw nativeErr instanceof Error ? nativeErr : new Error(msg || 'Échec OTA natif.');
      }
      // Older APK without installOtaBundle: fall back to JS ZIP extractor below
    }

    const downloadRes = await CapacitorHttp.get({
      url: checkResult.otaAsset.browserDownloadUrl,
      responseType: 'arraybuffer',
    });

    if (downloadRes.status < 200 || downloadRes.status >= 300 || !downloadRes.data) {
      throw new Error(`Échec du téléchargement OTA (HTTP ${downloadRes.status}).`);
    }

    const zipBytes =
      typeof downloadRes.data === 'string'
        ? base64ToUint8(downloadRes.data)
        : new Uint8Array(downloadRes.data as ArrayBuffer);

    onProgress?.({
      stage: 'extracting',
      percent: 45,
      message: 'Extraction des nouveaux fichiers de l’application...',
    });

    const entries = await extractZipArchive(zipBytes);
    if (!entries.some((e) => e.path === 'index.html')) {
      throw new Error('Le paquet de mise à jour ne contient pas index.html.');
    }

    const bundleRoot = `${OTA_BUNDLE_DIR}/${targetTag}`;
    for (let i = 0; i < entries.length; i += 1) {
      const entry = entries[i];
      await Filesystem.writeFile({
        path: `${bundleRoot}/${entry.path}`,
        data: uint8ToBase64(entry.bytes),
        directory: Directory.Data,
        recursive: true,
      });

      if (i % 5 === 0 || i === entries.length - 1) {
        const pct = 50 + Math.round(((i + 1) / entries.length) * 40);
        onProgress?.({
          stage: 'applying',
          percent: pct,
          message: `Installation des fichiers (${i + 1}/${entries.length})...`,
        });
      }
    }

    const uriRes = await Filesystem.getUri({
      directory: Directory.Data,
      path: bundleRoot,
    });
    const localFsPath = uriRes.uri.replace(/^file:\/\//, '');

    if (checkResult.latestTag) {
      localStorage.setItem(OTA_TAG_KEY, checkResult.latestTag);
    }
    const versionEntry = entries.find((e) => e.path === 'version.json');
    if (versionEntry) {
      try {
        const parsed = JSON.parse(new TextDecoder().decode(versionEntry.bytes)) as {
          buildId?: string;
        };
        if (parsed.buildId) {
          localStorage.setItem(OTA_BUILD_KEY, parsed.buildId);
        }
      } catch {
        // Ignore version.json parse issues
      }
    }

    onProgress?.({
      stage: 'reloading',
      percent: 96,
      message: 'Activation de la nouvelle version...',
    });

    await CapacitorWebView.setServerBasePath({ path: localFsPath });
    await CapacitorWebView.persistServerBasePath();
    await new Promise((r) => setTimeout(r, 250));
    window.location.reload();

    onProgress?.({
      stage: 'done',
      percent: 100,
      message: 'Mise à jour installée ! Redémarrage...',
    });
    return;
  }

  // Web / Browser / PWA 1-click update
  onProgress?.({
    stage: 'downloading',
    percent: 35,
    message: 'Récupération de la dernière version...',
  });

  await clearBrowserCachesAndWorkers();

  if (checkResult.latestTag) {
    localStorage.setItem(OTA_TAG_KEY, checkResult.latestTag);
  }
  if (checkResult.webRemoteBuildId) {
    localStorage.setItem(OTA_BUILD_KEY, checkResult.webRemoteBuildId);
  }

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
