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
  addListener(
    eventName: 'deviceFilesChanged',
    listenerFunc: (event: { granted: boolean; timestamp: number }) => void
  ): Promise<PluginListenerHandle>;
}

export const PivotDeviceSync =
  registerPlugin<PivotDeviceSyncPlugin>('PivotDeviceSync');
