import { invoke } from '@tauri-apps/api/core';
import type {
  AsrStatus,
  AsrTranscribeRequest,
  AsrTranscribeResult,
  BootstrapPayload,
  DocumentPayload,
  DocumentVersionDetail,
  DocumentVersionMeta,
  FlomoMcpConfig,
  FlomoMemo,
  FlomoStats,
  FlomoSyncSummary,
  FlomoTagCount,
  FlomoUpdateResult,
  HistoryClearDataResult,
  HistoryLocalDataInfo,
  ImportSummary,
  McpConnectionTestResult,
  PandocEnvInfo,
  PandocExportRequest,
  PandocExportResult,
  RecordVersionOutcome,
  RecordVersionRequest,
  RecoverySnapshot,
  ResolvedLocalAsset,
  SaveResult,
  UpdateCheckResult,
  UpdaterEnvInfo,
  WorkspaceSnapshot,
} from '../types';

export function extractErrorMessage(err: unknown): string {
  if (typeof err === 'string') return err;
  if (err && typeof err === 'object') {
    const e = err as { message?: unknown; code?: unknown };
    if (typeof e.message === 'string') return e.message;
  }
  return '操作失败：发生未知错误，请稍后重试';
}

export function isConflictError(err: unknown): boolean {
  if (err && typeof err === 'object') {
    const e = err as { code?: unknown };
    return e.code === 'CONFLICT';
  }
  return false;
}

export const api = {
  bootstrap: () => invoke<BootstrapPayload>('cmd_bootstrap'),
  saveRecoverySnapshot: (snapshot: RecoverySnapshot, seq?: number) =>
    invoke<void>('cmd_save_recovery_snapshot', { snapshot, seq: seq ?? null }),
  clearRecoverySnapshot: (seq?: number) =>
    invoke<void>('cmd_clear_recovery_snapshot', { seq: seq ?? null }),
  openWorkspace: (path: string) =>
    invoke<WorkspaceSnapshot>('cmd_open_workspace', { path }),
  refreshWorkspace: (path: string) =>
    invoke<WorkspaceSnapshot>('cmd_refresh_workspace', { path }),
  readDocument: (path: string) =>
    invoke<DocumentPayload>('cmd_read_document', { path }),
  statDocument: (path: string) =>
    invoke<number | null>('cmd_stat_document', { path }),
  writeDocument: (
    path: string,
    content: string,
    opts?: { expectedModifiedMs?: number | null; force?: boolean }
  ) =>
    invoke<SaveResult>('cmd_write_document', {
      path,
      content,
      expectedModifiedMs: opts?.expectedModifiedMs ?? null,
      force: opts?.force ?? false,
    }),
  createFile: (parentDir: string, name: string) =>
    invoke<DocumentPayload>('cmd_create_file', { parentDir, name }),
  createFolder: (parentDir: string, name: string) =>
    invoke<string>('cmd_create_folder', { parentDir, name }),
  renameEntry: (oldPath: string, newName: string) =>
    invoke<string>('cmd_rename_entry', { oldPath, newName }),
  deleteEntry: (path: string) => invoke<void>('cmd_delete_entry', { path }),
  resolveLocalImages: (baseFilePath: string | null, sources: string[]) =>
    invoke<ResolvedLocalAsset[]>('cmd_resolve_local_images', {
      baseFilePath,
      sources,
    }),

  getSettings: () => invoke<Record<string, string>>('cmd_get_settings'),
  setSetting: (key: string, value: string) =>
    invoke<void>('cmd_set_setting', { key, value }),

  detectPandoc: (customPath?: string | null) =>
    invoke<PandocEnvInfo>('cmd_detect_pandoc', { customPath: customPath || null }),
  exportPandoc: (req: PandocExportRequest) =>
    invoke<PandocExportResult>('cmd_export_pandoc', { req }),

  flomoImportFile: (filePath: string) =>
    invoke<ImportSummary>('cmd_flomo_import_file', { filePath }),
  flomoQueryMemos: (params: {
    query?: string;
    tag?: string | null;
    limit?: number;
    offset?: number;
  }) =>
    invoke<FlomoMemo[]>('cmd_flomo_query_memos', {
      query: params.query || null,
      tag: params.tag || null,
      limit: params.limit ?? 80,
      offset: params.offset ?? 0,
    }),
  flomoListTags: () => invoke<FlomoTagCount[]>('cmd_flomo_list_tags'),
  flomoGetStats: () => invoke<FlomoStats>('cmd_flomo_get_stats'),
  flomoGetMcpConfig: () => invoke<FlomoMcpConfig>('cmd_flomo_get_mcp_config'),
  flomoSaveMcpConfig: (params: {
    endpoint: string;
    token?: string | null;
    fallbackDays?: number;
  }) =>
    invoke<FlomoMcpConfig>('cmd_flomo_save_mcp_config', {
      endpoint: params.endpoint,
      token: params.token ?? null,
      fallbackDays: params.fallbackDays ?? null,
    }),
  flomoTestMcp: (endpoint?: string, token?: string) =>
    invoke<McpConnectionTestResult>('cmd_flomo_test_mcp', {
      endpoint: endpoint || null,
      token: token || null,
    }),
  flomoOAuthLogin: (endpoint?: string) =>
    invoke<FlomoMcpConfig>('cmd_flomo_oauth_login', {
      endpoint: endpoint || null,
    }),
  flomoSyncIncremental: () =>
    invoke<FlomoSyncSummary>('cmd_flomo_sync_incremental'),
  flomoDeleteLocalMemo: (id: string) =>
    invoke<boolean>('cmd_flomo_delete_local_memo', { id }),
  flomoReconcileDeleted: () =>
    invoke<{ checked: number; removed: number }>('cmd_flomo_reconcile_deleted'),
  flomoCreateMemo: (content: string) =>
    invoke<FlomoMemo>('cmd_flomo_create_memo', { content }),
  flomoUpdateMemo: (id: string, content: string, syncToCloud = true) =>
    invoke<FlomoUpdateResult>('cmd_flomo_update_memo', {
      id,
      content,
      syncToCloud,
    }),
  flomoGetLocalDataInfo: () =>
    invoke<{ memoCount: number; attachmentBytes: number }>('cmd_flomo_get_local_data_info'),
  flomoClearLocalData: () =>
    invoke<{ removedMemos: number; reclaimedBytes: number }>('cmd_flomo_clear_local_data'),

  asrGetStatus: (opts?: { customEnginePath?: string | null; customFfmpegPath?: string | null }) =>
    invoke<AsrStatus>('cmd_asr_get_status', {
      customEnginePath: opts?.customEnginePath || null,
      customFfmpegPath: opts?.customFfmpegPath || null,
    }),
  asrDownloadAssets: (opts?: {
    customEnginePath?: string | null;
    customMirrorPrefix?: string | null;
  }) =>
    invoke<AsrStatus>('cmd_asr_download_assets', {
      customEnginePath: opts?.customEnginePath || null,
      customMirrorPrefix: opts?.customMirrorPrefix || null,
    }),
  asrCancelDownload: () => invoke<void>('cmd_asr_cancel_download'),
  asrDeleteAssets: () => invoke<number>('cmd_asr_delete_assets'),
  asrTranscribeFile: (req: AsrTranscribeRequest) =>
    invoke<AsrTranscribeResult>('cmd_asr_transcribe_file', { req }),
  asrCancelTranscribe: () => invoke<void>('cmd_asr_cancel_transcribe'),

  updaterGetEnv: () => invoke<UpdaterEnvInfo>('cmd_updater_get_env'),
  updaterCheck: () => invoke<UpdateCheckResult>('cmd_updater_check'),
  updaterInstall: () => invoke<void>('cmd_updater_install'),
  updaterCancel: () => invoke<void>('cmd_updater_cancel'),

  historyRecordVersion: (req: RecordVersionRequest) =>
    invoke<RecordVersionOutcome>('cmd_history_record_version', { req }),
  historyListVersions: (filePath: string, limit = 100) =>
    invoke<DocumentVersionMeta[]>('cmd_history_list_versions', { filePath, limit }),
  historyGetVersion: (id: string) =>
    invoke<DocumentVersionDetail>('cmd_history_get_version', { id }),
  historyUpdateLabel: (id: string, label: string | null) =>
    invoke<DocumentVersionMeta>('cmd_history_update_label', { id, label }),
  historyDeleteVersion: (id: string) =>
    invoke<boolean>('cmd_history_delete_version', { id }),
  historyGetLocalDataInfo: () =>
    invoke<HistoryLocalDataInfo>('cmd_history_get_local_data_info'),
  historyClearLocalData: () =>
    invoke<HistoryClearDataResult>('cmd_history_clear_local_data'),
};
