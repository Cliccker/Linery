export interface FileTreeNode {
  name: string;
  path: string;
  isDir: boolean;
  children: FileTreeNode[] | null;
}

export interface WorkspaceSnapshot {
  rootPath: string;
  rootName: string;
  tree: FileTreeNode[];
}

export interface DocumentPayload {
  path: string;
  name: string;
  content: string;
  modifiedMs: number;
}

export interface SaveResult {
  path: string;
  modifiedMs: number;
  bytes: number;
}

export type LocalAssetErrorReason = 'missing' | 'unsaved_document' | 'invalid_path';

export interface ResolvedLocalAsset {
  rawSrc: string;
  exists: boolean;
  resolvedPath: string | null;
  reason: LocalAssetErrorReason | string | null;
}

export interface PandocEnvInfo {
  available: boolean;
  path: string | null;
  version: string | null;
  pdfEngines: string[];
}

export interface PandocExportRequest {
  content: string;
  sourcePath: string | null;
  outputPath: string;
  format: string;
  toc: boolean;
  numberSections: boolean;
  embedPaperCss: boolean;
  pdfEngine: string | null;
  referenceDoc: string | null;
  extraArgs: string | null;
  pandocPath: string | null;
}

export interface PandocExportResult {
  outputPath: string;
  format: string;
  stdout: string;
  warnings: string;
}

export interface FlomoAttachment {
  kind: string;
  localPath: string | null;
  url: string | null;
  name: string | null;
}

export interface FlomoMemo {
  id: string;
  flomoSlug: string | null;
  contentHtml: string;
  contentMd: string;
  contentPlain: string;
  createdAt: string;
  updatedAt: string;
  source: string;
  tags: string[];
  attachments: FlomoAttachment[];
}

export interface FlomoTagCount {
  tag: string;
  count: number;
}

export interface FlomoStats {
  totalMemos: number;
  totalTags: number;
  lastSyncedAt: string | null;
  latestMemoAt: string | null;
}

export interface ImportSummary {
  totalParsed: number;
  inserted: number;
  updated: number;
  skipped: number;
  attachmentsCopied: number;
}

export interface FlomoMcpConfig {
  endpoint: string;
  hasToken: boolean;
  fallbackDays: number;
}

export interface McpToolInfo {
  name: string;
  description: string | null;
  inputSchema: unknown;
}

export interface McpConnectionTestResult {
  connected: boolean;
  endpoint: string;
  serverName: string | null;
  serverVersion: string | null;
  tools: McpToolInfo[];
}

export interface FlomoSyncSummary {
  fetched: number;
  inserted: number;
  updated: number;
  skipped: number;
  lastSyncedAt: string;
  discoveredTools: string[];
  usedTool: string;
}

export interface FlomoUpdateResult {
  memo: FlomoMemo;
  syncedToCloud: boolean;
  note: string | null;
}

export interface FlomoLocalDataInfo {
  memoCount: number;
  attachmentBytes: number;
}

export interface FlomoClearDataResult {
  removedMemos: number;
  reclaimedBytes: number;
}

export interface AppPreferences {
  defaultMode: EditorMode;
  autoSaveEnabled: boolean;
  autoSaveDelayMs: number;
  autoCheckUpdate: boolean;
  editorLineHeight: number;
  editorPageWidth: number;
  pandocPath: string;
  pandocDefaultFormat: string;
  pandocDefaultToc: boolean;
  pandocDefaultNumberSections: boolean;
  pandocDefaultEmbedPaperCss: boolean;
  pandocDefaultPdfEngine: string;
  pandocDefaultReferenceDoc: string;
  pandocDefaultExtraArgs: string;
}

export type SettingsTab = 'general' | 'export' | 'plugins' | 'shortcuts' | 'about';

export interface OutlineItem {
  id: string;
  level: number;
  text: string;
  line: number;
}

export type EditorMode = 'wysiwyg' | 'source';
export type ThemePreference = 'system' | 'light' | 'dark';
export type FontPreset = 'serif' | 'sans';

export type AsrLanguage = 'auto' | 'zh' | 'en' | 'yue' | 'ja' | 'ko';
export type AsrOutputFormat = 'paragraphs' | 'timestamps';
export type AsrScenePreset = 'standard' | 'live' | 'noisy';

export interface AsrAssetItemStatus {
  id: string;
  name: string;
  ready: boolean;
  sizeBytes: number;
  path: string;
}

export interface AsrStatus {
  ready: boolean;
  engineReady: boolean;
  modelReady: boolean;
  vadReady: boolean;
  totalBytes: number;
  storageDir: string;
  enginePath: string | null;
  ffmpegAvailable: boolean;
  ffmpegPath: string | null;
  items: AsrAssetItemStatus[];
}

export interface AsrDownloadProgress {
  stage: 'downloading' | 'extracting' | 'done' | string;
  itemId: string;
  itemName: string;
  itemIndex: number;
  itemTotal: number;
  downloadedBytes: number;
  totalBytes: number | null;
  message: string;
}

export interface AsrTranscribeRequest {
  filePath: string;
  language?: AsrLanguage;
  outputFormat?: AsrOutputFormat;
  scene?: AsrScenePreset;
  numThreads?: number | null;
  customEnginePath?: string | null;
  customFfmpegPath?: string | null;
}

export interface AsrTranscribeSegment {
  startSec: number;
  endSec: number;
  text: string;
}

export interface AsrTranscribeProgress {
  stage: 'decoding' | 'transcribing' | 'done' | string;
  percent: number;
  durationSec: number | null;
  latestSegment: AsrTranscribeSegment | null;
  message: string;
}

export interface AsrTranscribeResult {
  markdown: string;
  segments: AsrTranscribeSegment[];
  durationSec: number;
  elapsedSec: number;
  decoderUsed: string;
}

export type UpdateDialogSource = 'startup' | 'manual';

export interface UpdaterEnvInfo {
  currentVersion: string;
  isPortable: boolean;
  platform: string;
  canAutoUpdate: boolean;
}

export interface RecoverySnapshot {
  version: number;
  filePath: string | null;
  fileName: string;
  content: string;
  baseModifiedMs: number | null;
  isDirty: boolean;
  savedAtMs: number;
}

export type RecoveryNotice =
  | {
      kind: 'draft';
      savedAtMs: number;
    }
  | {
      kind: 'file';
      filePath: string;
      diskChangedExternally: boolean;
      savedAtMs: number;
    }
  | {
      kind: 'missing-file';
      originalPath: string;
      savedAtMs: number;
    };

export interface BootstrapPayload {
  settings: Record<string, string>;
  updaterEnv: UpdaterEnvInfo;
  dbRecovered: boolean;
  recoverySnapshot: RecoverySnapshot | null;
}

export interface UpdateCheckResult {
  available: boolean;
  currentVersion: string;
  latestVersion: string;
  publishedAt: string | null;
  notes: string | null;
  releaseUrl: string;
  isPortable: boolean;
  downloadSize: number | null;
  canAutoInstall: boolean;
}

export interface UpdateProgressEvent {
  stage: 'downloading' | 'verifying' | 'installing' | 'restarting' | string;
  downloadedBytes: number;
  totalBytes: number | null;
  percent: number | null;
  message: string;
}

export type VersionSource = 'auto' | 'manual' | 'restore_backup';

export interface DocumentVersionMeta {
  id: string;
  filePath: string;
  fileName: string;
  contentHash: string;
  wordCount: number;
  wordDelta: number;
  byteLen: number;
  source: VersionSource;
  label: string | null;
  createdAtMs: number;
}

export interface DocumentVersionDetail extends DocumentVersionMeta {
  content: string;
  prevVersionId: string | null;
  prevContent: string | null;
}

export interface RecordVersionRequest {
  filePath: string;
  fileName: string;
  content: string;
  wordCount: number;
  source: VersionSource;
  label?: string | null;
  maxAutoVersions?: number | null;
}

export interface RecordVersionOutcome {
  status: 'inserted' | 'upgraded' | 'skipped';
  version: DocumentVersionMeta | null;
}

export interface HistoryLocalDataInfo {
  documentCount: number;
  versionCount: number;
  totalBytes: number;
}

export interface HistoryClearDataResult {
  removedVersions: number;
  reclaimedBytes: number;
}
