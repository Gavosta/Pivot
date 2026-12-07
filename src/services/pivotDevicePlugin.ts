import { type PluginListenerHandle, registerPlugin } from '@capacitor/core';
import type { InstalledAppEntry } from '../types/files';

export interface DeviceStorageStatusResult {
  granted: boolean;
  hasAllMedia?: boolean;
  allFilesAccess: boolean;
  persistedTrees?: number;
  sdkInt: number;
  totalBytes?: number;
  freeBytes?: number;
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
}

export interface WifiShareStatusResult {
  running: boolean;
  ip: string | null;
  port: number;
  url: string | null;
  deviceName: string;
  sharedCount?: number;
  error?: string;
}

export interface PivotDeviceSyncPlugin {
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
  readDeviceFile(options: {
    path?: string;
    uri?: string;
  }): Promise<{ dataBase64: string; size: number }>;
  writeDeviceFile(options: {
    path?: string;
    folder?: string;
    name: string;
    dataBase64: string;
  }): Promise<{
    path: string;
    uri: string;
    size: number;
    modifiedAt: number;
  }>;
  deleteDeviceFile(options: {
    path?: string;
    uri?: string;
  }): Promise<{ deleted: boolean }>;
  listDeviceDirectories(options?: { path?: string }): Promise<{
    currentPath: string;
    displayName: string;
    canCreate: boolean;
    directories: Array<{
      name: string;
      path: string;
      dirCount: number;
      fileCount: number;
    }>;
  }>;
  createDeviceDirectory(options: {
    parentPath?: string;
    name: string;
  }): Promise<{
    name: string;
    path: string;
  }>;
  moveOrCopyDeviceFile(options: {
    sourcePath?: string;
    sourceUri?: string;
    targetDirPath: string;
    fileName: string;
    mode?: 'move' | 'copy';
    dataBase64?: string;
  }): Promise<{
    path: string;
    uri: string;
    size: number;
    modifiedAt: number;
    moved: boolean;
  }>;
  installOtaBundle(options: {
    url: string;
    tag: string;
  }): Promise<{
    installed: boolean;
    bundlePath: string;
    version?: string;
    buildId?: string;
    releaseTag?: string;
  }>;
  startWifiShareServer(options?: { port?: number }): Promise<WifiShareStatusResult>;
  stopWifiShareServer(): Promise<WifiShareStatusResult>;
  getWifiShareStatus(): Promise<WifiShareStatusResult>;
  discoverLanDevices(options?: { timeoutMs?: number }): Promise<{
    localIp: string | null;
    subnet: string | null;
    devices: NativeDiscoveredDevice[];
  }>;
  browseFtp(options: {
    host: string;
    port?: number;
    username?: string;
    password?: string;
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
    path: string;
  }): Promise<{ dataBase64: string; size: number }>;
  uploadFtpFile(options: {
    host: string;
    port?: number;
    username?: string;
    password?: string;
    path: string;
    dataBase64: string;
  }): Promise<{ uploaded: boolean }>;
  browseSmb(options: {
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
}

export const PivotDeviceSync =
  registerPlugin<PivotDeviceSyncPlugin>('PivotDeviceSync');

