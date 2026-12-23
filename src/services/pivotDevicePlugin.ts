import { type PluginListenerHandle, registerPlugin } from '@capacitor/core';
import type {
  DeepCleanCategory,
  DeepCleanDeleteResult,
  InstalledAppEntry,
} from '../types/files';

export interface DeviceStorageStatusResult {
  granted: boolean;
  hasAllMedia?: boolean;
  allFilesAccess: boolean;
  persistedTrees?: number;
  sdkInt: number;
  totalBytes?: number;
  freeBytes?: number;
  supportsLibVlc?: boolean;
}

export interface ScannedDeviceFile {
  id: string;
  name: string;
  path: string;
  uri: string;
  kind:
    | 'pdf'
    | 'word'
    | 'image'
    | 'audio'
    | 'video'
    | 'apk'
    | 'archive'
    | 'document';
  size: number;
  mimeType: string;
  modifiedAt: number;
  parentFolder: string;
}

export interface NativeDiscoveredDevice {
  id: string;
  host: string;
  port: number;
  name: string;
  protocol: 'Wi-Fi (LAN)' | 'WebDAV' | 'SMB' | 'FTP' | 'SFTP';
  latencyMs: number;
  corsReadable: boolean;
  serviceType?: string;
  shareAvailable?: boolean;
  macAddress?: string;
  deviceType?: 'mobile' | 'pc' | 'nas' | 'device';
  hint?: string;
}

export interface WifiShareStatusResult {
  running: boolean;
  ip: string | null;
  tailscaleIp?: string | null;
  port: number;
  url: string | null;
  deviceName: string;
  sharedCount?: number;
  error?: string;
}

export interface DeviceDirectoryItem {
  name: string;
  path: string;
  uri?: string;
  safTreeUri?: string;
  documentId?: string;
  childDirCount: number;
  fileCount: number;
}

export interface DeviceStorageRoot {
  id: string;
  label: string;
  path: string;
  kind: 'internal' | 'external';
  totalBytes: number;
  freeBytes: number;
}

export interface SafTreeRoot {
  uri: string;
  documentId: string;
  label: string;
}

export interface RemoteTransferEndpoint {
  protocol: 'wifi-lan' | 'webdav' | 'ftp' | 'smb' | 'http';
  url?: string;
  method?: string;
  headers?: Record<string, string>;
  host?: string;
  port?: number;
  username?: string;
  password?: string;
  anonymous?: boolean;
  path?: string;
}

export interface PivotDeviceSyncPlugin {
  readClipboard(): Promise<{
    text: string;
    dataBase64: string;
    mimeType: string;
  }>;
  writeClipboardText(options: { text: string }): Promise<void>;
  writeClipboardImage(options: {
    dataBase64: string;
    mimeType: string;
  }): Promise<void>;
  getStorageStatus(): Promise<DeviceStorageStatusResult>;
  requestStorageAccess(options?: {
    openAllFilesSettings?: boolean;
  }): Promise<DeviceStorageStatusResult>;
  pickDeviceFolder(): Promise<{
    picked: boolean;
    uri?: string;
    persistedTrees?: number;
  }>;
  scanDeviceFiles(): Promise<{
    files: ScannedDeviceFile[];
    total: number;
    allFilesAccess: boolean;
  }>;
  listInstalledApps(): Promise<{
    apps: InstalledAppEntry[];
  }>;
  launchApp(options: { packageName: string }): Promise<void>;
  uninstallApp(options: { packageName: string }): Promise<void>;
  openFileWithSystem?(options: {
    path?: string;
    uri?: string;
    fileName?: string;
    dataBase64?: string;
    mimeType?: string;
    chooserTitle?: string;
    forceChooser?: boolean;
  }): Promise<{ opened: boolean }>;
  openExternalUri?(options: { url: string }): Promise<{ opened: boolean }>;
  openNativeVideoPlayer?(options: {
    path?: string;
    uri?: string;
    title?: string;
    mimeType?: string;
  }): Promise<{ opened: boolean; engine?: string }>;
  readDeviceFile(options: {
    path?: string;
    uri?: string;
  }): Promise<{ dataBase64: string; size: number }>;
  checkDeviceFilesExist?(options: {
    items: Array<{ id: string; path?: string; uri?: string }>;
  }): Promise<{ missingIds: string[] }>;
  getAudioCoverArt(options: {
    path?: string;
    uri?: string;
  }): Promise<{ dataBase64: string; mimeType: string }>;
  writeDeviceFile(options: {
    path?: string;
    uri?: string;
    folder?: string;
    name: string;
    dataBase64: string;
    overwriteOnly?: boolean;
  }): Promise<{
    saved?: boolean;
    path: string;
    uri: string;
    size: number;
    modifiedAt: number;
    needsAllFilesAccess?: boolean;
    error?: string;
  }>;
  deleteDeviceFile(options: {
    path?: string;
    uri?: string;
  }): Promise<{ deleted: boolean; needsAllFilesAccess?: boolean }>;
  renameDeviceFile(options: {
    path?: string;
    uri?: string;
    newName: string;
  }): Promise<{
    renamed: boolean;
    newPath?: string;
    newUri?: string;
    needsAllFilesAccess?: boolean;
  }>;
  getDeviceStorageRoots(): Promise<{
    roots: DeviceStorageRoot[];
    safTrees: SafTreeRoot[];
    allFilesAccess: boolean;
    persistedTrees: number;
  }>;
  listDeviceDirectoryContents(options?: {
    dirPath?: string;
    safTreeUri?: string;
    documentId?: string;
  }): Promise<{
    rootPath: string;
    currentPath: string;
    parentPath: string;
    allFilesAccess: boolean;
    directories: DeviceDirectoryItem[];
    files: ScannedDeviceFile[];
  }>;
  listDeviceDirectories(options?: {
    parentPath?: string;
  }): Promise<{
    rootPath: string;
    currentPath: string;
    parentPath: string;
    allFilesAccess: boolean;
    directories: DeviceDirectoryItem[];
  }>;
  createDeviceDirectory(options: {
    parentPath?: string;
    name: string;
  }): Promise<{
    created: boolean;
    name?: string;
    path?: string;
    needsAllFilesAccess?: boolean;
  }>;
  moveDeviceFile(options: {
    sourcePath?: string;
    sourceUri?: string;
    targetDirPath: string;
    fileName: string;
  }): Promise<{
    moved: boolean;
    newPath?: string;
    newUri?: string;
    parentFolderName?: string;
    modifiedAt?: number;
    needsAllFilesAccess?: boolean;
  }>;
  copyDeviceFile(options: {
    sourcePath?: string;
    sourceUri?: string;
    targetDirPath: string;
    fileName?: string;
    name?: string;
    isDirectory?: boolean;
  }): Promise<{
    ok?: boolean;
    copied?: boolean;
    moved?: boolean;
    newPath?: string;
    newUri?: string;
    parentFolderName?: string;
    modifiedAt?: number;
    needsAllFilesAccess?: boolean;
    error?: string;
  }>;
  transferDevicePath(options: {
    sourcePath?: string;
    sourceUri?: string;
    safTreeUri?: string;
    documentId?: string;
    targetDirPath: string;
    name?: string;
    fileName?: string;
    mode: 'copy' | 'move';
    isDirectory?: boolean;
  }): Promise<{
    ok: boolean;
    copied?: boolean;
    moved?: boolean;
    newPath?: string;
    newUri?: string;
    parentFolderName?: string;
    modifiedAt?: number;
    needsAllFilesAccess?: boolean;
    error?: string;
  }>;
  transferDeviceToRemote(options: {
    sourcePath?: string;
    sourceUri?: string;
    dest: RemoteTransferEndpoint;
  }): Promise<{ transferred: boolean; bytes: number }>;
  transferRemoteToDevice(options: {
    source: RemoteTransferEndpoint;
    targetDirPath: string;
    fileName: string;
  }): Promise<{ transferred: boolean; path: string; uri: string; bytes: number }>;
  transferRemoteToRemote(options: {
    source: RemoteTransferEndpoint;
    dest: RemoteTransferEndpoint;
  }): Promise<{ transferred: boolean; bytes: number }>;
  installOtaBundle(options: {
    url: string;
    tag?: string;
    buildId?: string;
  }): Promise<{ installed: boolean; basePath: string; fileCount: number }>;
  scanDeepStorageJunk(): Promise<{
    scannedAt: number;
    allFilesAccess: boolean;
    totalReclaimableBytes: number;
    totalItems: number;
    categories: DeepCleanCategory[];
  }>;
  deleteDeepStorageItems(options: {
    items: Array<{ path: string; isDirectory?: boolean; size?: number }>;
  }): Promise<DeepCleanDeleteResult>;
  startWifiShareServer(options?: { port?: number }): Promise<WifiShareStatusResult>;
  stopWifiShareServer(): Promise<WifiShareStatusResult>;
  getWifiShareStatus(): Promise<WifiShareStatusResult>;
  getLocalNetworkInfo(): Promise<{
    localIp: string | null;
    tailscaleIp?: string | null;
    subnet: string | null;
  }>;
  discoverLanDevices(options?: { timeoutMs?: number }): Promise<{
    localIp: string | null;
    subnet: string | null;
    devices: NativeDiscoveredDevice[];
    permissionDenied?: boolean;
  }>;
  probeTcpPort(options: {
    host: string;
    port: number;
    timeoutMs?: number;
  }): Promise<{
    reachable: boolean;
    latencyMs: number;
    name?: string;
  }>;
  browseFtp(options: {
    host: string;
    port?: number;
    username?: string;
    password?: string;
    anonymous?: boolean;
    path?: string;
  }): Promise<{
    items: Array<{
      name: string;
      path: string;
      isDirectory: boolean;
      size?: number;
    }>;
  }>;
  downloadFtpFile(options: {
    host: string;
    port?: number;
    username?: string;
    password?: string;
    anonymous?: boolean;
    path: string;
  }): Promise<{ dataBase64: string; size: number }>;
  uploadFtpFile(options: {
    host: string;
    port?: number;
    username?: string;
    password?: string;
    anonymous?: boolean;
    path: string;
    dataBase64: string;
  }): Promise<{ uploaded: boolean }>;
  createFtpFolder(options: {
    host: string;
    port?: number;
    username?: string;
    password?: string;
    anonymous?: boolean;
    path: string;
  }): Promise<{ created: boolean }>;
  deleteFtpPath(options: {
    host: string;
    port?: number;
    username?: string;
    password?: string;
    anonymous?: boolean;
    path: string;
    isDirectory?: boolean;
  }): Promise<{ deleted: boolean }>;
  renameFtpPath(options: {
    host: string;
    port?: number;
    username?: string;
    password?: string;
    anonymous?: boolean;
    fromPath: string;
    toPath: string;
  }): Promise<{ renamed: boolean }>;
  browseSmb(options: {
    host: string;
    port?: number;
    username?: string;
    password?: string;
    anonymous?: boolean;
    path?: string;
    shareName?: string;
  }): Promise<{
    items: Array<{
      name: string;
      path: string;
      isDirectory: boolean;
      size?: number;
      isShare?: boolean;
    }>;
    shareListingWarning?: string;
  }>;
  downloadSmbFile(options: {
    host: string;
    port?: number;
    username?: string;
    password?: string;
    anonymous?: boolean;
    path: string;
  }): Promise<{ dataBase64: string; size: number }>;
  uploadSmbFile(options: {
    host: string;
    port?: number;
    username?: string;
    password?: string;
    anonymous?: boolean;
    path: string;
    dataBase64: string;
  }): Promise<{ uploaded: boolean }>;
  createSmbFolder(options: {
    host: string;
    port?: number;
    username?: string;
    password?: string;
    anonymous?: boolean;
    path: string;
  }): Promise<{ created: boolean }>;
  deleteSmbPath(options: {
    host: string;
    port?: number;
    username?: string;
    password?: string;
    anonymous?: boolean;
    path: string;
    isDirectory?: boolean;
  }): Promise<{ deleted: boolean }>;
  renameSmbPath(options: {
    host: string;
    port?: number;
    username?: string;
    password?: string;
    anonymous?: boolean;
    fromPath: string;
    toPath: string;
  }): Promise<{ renamed: boolean }>;
  webdavRequest(options: {
    url: string;
    method: string;
    headers?: Record<string, string>;
    bodyText?: string;
    bodyBase64?: string;
  }): Promise<{
    status: number;
    finalUrl?: string;
    headers: Record<string, string>;
    dataText: string;
    dataBase64: string;
  }>;
  requestNotificationPermission?(): Promise<{ granted: boolean }>;
  updateTransferNotification?(options: {
    id: string;
    title: string;
    text: string;
    percent: number;
    indeterminate?: boolean;
    speedText?: string;
    etaText?: string;
  }): Promise<void>;
  finishTransferNotification?(options: {
    id: string;
    title: string;
    text: string;
    isError?: boolean;
  }): Promise<void>;
  cancelTransferNotification?(options: { id: string }): Promise<void>;
  addListener(
    eventName: 'deviceFilesChanged',
    listenerFunc: (event: { granted: boolean; timestamp: number }) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'lanScanProgress',
    listenerFunc: (event: {
      scanned: number;
      total: number;
      localIp: string | null;
      subnet: string | null;
      mixedContentRestricted: boolean;
    }) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'lanHostFound',
    listenerFunc: (event: NativeDiscoveredDevice) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'otaProgress',
    listenerFunc: (event: {
      stage: 'downloading' | 'extracting' | 'applying' | 'done';
      percent: number;
      message: string;
    }) => void
  ): Promise<PluginListenerHandle>;
}

export const PivotDeviceSync =
  registerPlugin<PivotDeviceSyncPlugin>('PivotDeviceSync');

