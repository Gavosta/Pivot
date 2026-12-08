export type FileKind =
  | 'folder'
  | 'pdf'
  | 'word'
  | 'image'
  | 'audio'
  | 'video'
  | 'apk'
  | 'document'
  | 'archive';

export interface FileEntry {
  id: string;
  name: string;
  parentId: string | null;
  kind: FileKind;
  size: number;
  mimeType: string;
  createdAt: number;
  modifiedAt: number;
  trashed: boolean;
  originalParentId?: string | null;
  isSystem?: boolean;
  isCache?: boolean;
  apkPackage?: string;
  apkVersion?: string;
  source?: 'local' | 'android-device' | 'desktop-device' | 'folder-sync';
  devicePath?: string;
  deviceUri?: string;
  syncRootId?: string;
  relativePath?: string;
  parentFolderName?: string;
  safTreeUri?: string;
  documentId?: string;
}

export interface InstalledAppEntry {
  packageName: string;
  name: string;
  versionName: string;
  versionCode: number;
  size: number;
  isSystem: boolean;
  lastUpdateTime: number;
  canLaunch: boolean;
  launchPath?: string;
  uninstallString?: string;
  publisher?: string;
}

export type AudioCodecFormat =
  | 'mp3'
  | 'wav'
  | 'flac'
  | 'ogg'
  | 'opus'
  | 'm4a'
  | 'aiff'
  | 'wma'
  | 'unknown';

export interface AudioCoverArt {
  mimeType: string;
  data: Uint8Array;
  dataUrl: string;
}

export interface AudioMetadata {
  title: string;
  composer: string;
  artist: string;
  albumArtist: string;
  album: string;
  genre: string;
  year: string;
  track: string;
  lyrics: string;
  coverArt: AudioCoverArt | null;
  format: AudioCodecFormat;
  writable: boolean;
}

export interface SyncRootRecord {
  id: string;
  name: string;
  handle: FileSystemDirectoryHandle;
  lastSyncedAt: number;
  fileCount: number;
}

export interface DeviceStorageStats {
  totalBytes: number;
  freeBytes: number;
  source: 'android' | 'desktop' | 'browser' | 'files';
}

export interface DesktopSmartAttribute {
  id: string;
  name: string;
  status: 'good' | 'warn' | 'bad';
  current?: number;
  worst?: number;
  threshold?: number;
  rawHex: string;
  rawDisplay?: string;
}

export interface DesktopDriveHealthInfo {
  diskNumber: number | null;
  driveLetters: string[];
  model: string | null;
  firmware: string | null;
  serialNumber: string | null;
  interfaceName: string | null;
  standard: string | null;
  transferMode?: string | null;
  partitionStyle: string | null;
  physicalSizeBytes: number | null;
  healthStatus: 'Bon' | 'Prudence' | 'Mauvais';
  healthPercent: number | null;
  operationalStatus: string | null;
  temperatureC: number | null;
  temperatureMaxC: number | null;
  wearPercent: number | null;
  spindleSpeedRpm: number | null;
  powerOnCount: number | null;
  powerOnHours: number | null;
  hostReadsBytes?: number | null;
  hostWritesBytes?: number | null;
  readErrorsTotal: number | null;
  readErrorsCorrected: number | null;
  readErrorsUncorrected: number | null;
  writeErrorsTotal: number | null;
  features: string[];
  smartSource?: 'wmi-smart' | 'storage-reliability' | 'basic';
  smartAttributes: DesktopSmartAttribute[];
}

export interface DesktopDriveInfo {
  letter: string;
  rootPath: string;
  label: string;
  driveType: string;
  mediaKind: string;
  fileSystem: string;
  totalBytes: number;
  freeBytes: number;
  usedBytes: number;
  isMtp?: boolean;
  note?: string;
  health?: DesktopDriveHealthInfo;
}

export interface DesktopFsItem {
  name: string;
  path: string;
  isDirectory: boolean;
  size: number;
  modifiedAt: number;
  mimeType: string;
}

export interface DesktopUserFolder {
  key: string;
  label: string;
  path: string;
}

export interface SavedSignature {
  id: string;
  name: string;
  dataUrl: string;
  kind: 'drawn' | 'typed' | 'image';
  createdAt: number;
}

export interface AcroFieldDescriptor {
  name: string;
  kind: 'text' | 'checkbox' | 'dropdown' | 'radio';
  pageIndex: number;
  xRatio: number;
  yRatio: number;
  wRatio: number;
  hRatio: number;
  value: string | boolean;
  options?: string[];
}

export interface TextAnnotation {
  id: string;
  pageIndex: number;
  xRatio: number;
  yRatio: number;
  text: string;
  fontSize: number;
  color: string;
}

export interface StampAnnotation {
  id: string;
  pageIndex: number;
  xRatio: number;
  yRatio: number;
  kind: 'check' | 'cross' | 'date' | 'approved';
  label: string;
  color: string;
}

export interface SignatureAnnotation {
  id: string;
  pageIndex: number;
  xRatio: number;
  yRatio: number;
  wRatio: number;
  hRatio: number;
  dataUrl: string;
}

export interface DrawStroke {
  id: string;
  pageIndex: number;
  points: Array<{ xRatio: number; yRatio: number }>;
  color: string;
  width: number;
  isHighlight: boolean;
}

export interface PdfEditsState {
  acroValues: Record<string, string | boolean>;
  texts: TextAnnotation[];
  stamps: StampAnnotation[];
  signatures: SignatureAnnotation[];
  strokes: DrawStroke[];
}

export interface NetworkConnection {
  id: string;
  name: string;
  protocol: 'Wi-Fi (LAN)' | 'FTP' | 'SMB' | 'WebDAV' | 'SFTP';
  host: string;
  port: number;
  username: string;
  password?: string;
  anonymous?: boolean;
  shareName?: string;
  connected: boolean;
  lastSyncedAt?: number;
}

export interface GoogleDriveDocItem {
  id: string;
  name: string;
  mimeType: string;
  modifiedTime?: string;
  size?: string;
  webViewLink?: string;
  kind: 'google-doc' | 'docx' | 'doc' | 'other';
}

export type CloudProviderId =
  | 'google-drive'
  | 'onedrive'
  | 'nextcloud'
  | 'dropbox'
  | 'kdrive'
  | 'pcloud'
  | 'koofr'
  | 'webdav';

export interface CloudAccount {
  id: string;
  provider: CloudProviderId;
  name: string;
  serverUrl?: string;
  username?: string;
  password?: string;
  accessToken?: string;
  refreshToken?: string;
  clientId?: string;
  region?: string;
  expiresAt?: number;
  email?: string;
  createdAt: number;
  lastSyncedAt?: number;
}

export interface CloudRemoteItem {
  id: string;
  name: string;
  path: string;
  isDirectory: boolean;
  size?: number;
  mimeType?: string;
  modifiedTime?: string;
  downloadUrl?: string;
  webUrl?: string;
}

export type ExplorerTab = 'local' | 'library' | 'audio_edit' | 'network';

export type SortField = 'name' | 'modifiedAt' | 'size' | 'kind';
export type SortDirection = 'asc' | 'desc';

export interface BackgroundTransferTask {
  id: string;
  title: string;
  destinationLabel: string;
  status: 'running' | 'done' | 'error';
  percent: number;
  completedItems: number;
  totalItems: number;
  transferredBytes: number;
  totalBytes: number;
  currentItemName: string;
  resultMessage?: string;
  errorMessage?: string;
  startedAt: number;
  finishedAt?: number;
}

export interface DeepCleanItem {
  id: string;
  name: string;
  path: string;
  size: number;
  modifiedAt: number;
  isDirectory?: boolean;
  categoryId: string;
  source: 'windows' | 'android' | 'pivot-idb';
  reason?: string;
  pivotFileId?: string;
  defaultSelected: boolean;
}

export interface DeepCleanCategory {
  id: string;
  title: string;
  description: string;
  safetyLevel: 'safe' | 'review';
  defaultSelected: boolean;
  totalBytes: number;
  itemCount: number;
  items: DeepCleanItem[];
}

export interface DeepCleanScanResult {
  scannedAt: number;
  platform: 'windows' | 'android' | 'web';
  totalReclaimableBytes: number;
  recommendedBytes: number;
  totalItems: number;
  allFilesAccess: boolean;
  categories: DeepCleanCategory[];
}

export interface DeepCleanDeleteResult {
  deletedCount: number;
  failedCount: number;
  freedBytes: number;
  errors: string[];
}
