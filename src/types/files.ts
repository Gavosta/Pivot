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

export type ExplorerTab = 'local' | 'library' | 'network';

export type SortField = 'name' | 'modifiedAt' | 'size' | 'kind';
export type SortDirection = 'asc' | 'desc';
