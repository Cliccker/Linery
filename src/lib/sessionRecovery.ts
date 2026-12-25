import type { DocumentPayload, RecoveryNotice, RecoverySnapshot } from '../types';

export const LAST_OPENED_FILE_SETTING_KEY = 'last_opened_file';
export const SESSION_INITIALIZED_SETTING_KEY = 'session_initialized';
export const RECOVERY_SNAPSHOT_VERSION = 1;
export const DEFAULT_DRAFT_NAME = '未命名草稿.md';

export interface RecoverySourceState {
  currentFilePath: string | null;
  currentFileName: string;
  markdown: string;
  lastKnownModifiedMs: number | null;
  isDirty: boolean;
}

export interface StartupResolution {
  path: string | null;
  name: string;
  content: string;
  modifiedMs: number | null;
  isDirty: boolean;
  recoveryNotice: RecoveryNotice | null;
  clearRecoverySnapshot: boolean;
  clearLastOpenedFile: boolean;
  markSessionInitialized: boolean;
  toastMessage: string | null;
}

export interface ResolveStartupSessionInput {
  settings: Record<string, string>;
  recoverySnapshot: RecoverySnapshot | null;
  readDocument: (path: string) => Promise<DocumentPayload | null>;
  welcomeMarkdown: string;
}

export function buildRecoverySnapshot(
  state: RecoverySourceState,
  nowMs = Date.now()
): RecoverySnapshot {
  return {
    version: RECOVERY_SNAPSHOT_VERSION,
    filePath: state.currentFilePath,
    fileName: state.currentFileName || DEFAULT_DRAFT_NAME,
    content: state.markdown,
    baseModifiedMs: state.lastKnownModifiedMs,
    isDirty: state.isDirty,
    savedAtMs: nowMs,
  };
}

export async function resolveStartupSession(
  input: ResolveStartupSessionInput
): Promise<StartupResolution> {
  const { settings, recoverySnapshot, readDocument, welcomeMarkdown } = input;
  const sessionInitialized = settings[SESSION_INITIALIZED_SETTING_KEY] === 'true';
  const hasWorkspaceHistory = Boolean(settings.last_workspace?.trim());
  const lastOpenedFile = settings[LAST_OPENED_FILE_SETTING_KEY]?.trim() || null;
  const isReturningUser = sessionInitialized || hasWorkspaceHistory || Boolean(lastOpenedFile);

  const safeRead = async (filePath: string): Promise<DocumentPayload | null> => {
    try {
      return await readDocument(filePath);
    } catch {
      return null;
    }
  };

  const validRecoverySnapshot =
    recoverySnapshot && recoverySnapshot.version === RECOVERY_SNAPSHOT_VERSION
      ? recoverySnapshot
      : null;

  // Priority 1: Unexpected interruption left a dirty recovery snapshot
  if (validRecoverySnapshot && validRecoverySnapshot.isDirty) {
    const snapshotFilePath = validRecoverySnapshot.filePath?.trim() || null;
    if (!snapshotFilePath) {
      return {
        path: null,
        name: validRecoverySnapshot.fileName || DEFAULT_DRAFT_NAME,
        content: validRecoverySnapshot.content,
        modifiedMs: null,
        isDirty: true,
        recoveryNotice: {
          kind: 'draft',
          savedAtMs: validRecoverySnapshot.savedAtMs,
        },
        clearRecoverySnapshot: false,
        clearLastOpenedFile: false,
        markSessionInitialized: !sessionInitialized,
        toastMessage: null,
      };
    }

    const diskDoc = await safeRead(snapshotFilePath);
    if (diskDoc) {
      if (diskDoc.content === validRecoverySnapshot.content) {
        return {
          path: diskDoc.path,
          name: diskDoc.name,
          content: diskDoc.content,
          modifiedMs: diskDoc.modifiedMs,
          isDirty: false,
          recoveryNotice: null,
          clearRecoverySnapshot: true,
          clearLastOpenedFile: false,
          markSessionInitialized: !sessionInitialized,
          toastMessage: null,
        };
      }

      const validBaseModifiedMs =
        validRecoverySnapshot.baseModifiedMs !== null &&
        validRecoverySnapshot.baseModifiedMs > 0
          ? validRecoverySnapshot.baseModifiedMs
          : null;

      const diskChangedExternally =
        validBaseModifiedMs !== null && diskDoc.modifiedMs !== validBaseModifiedMs;

      return {
        path: diskDoc.path,
        name: diskDoc.name,
        content: validRecoverySnapshot.content,
        modifiedMs: validBaseModifiedMs ?? diskDoc.modifiedMs,
        isDirty: true,
        recoveryNotice: {
          kind: 'file',
          filePath: diskDoc.path,
          diskChangedExternally,
          savedAtMs: validRecoverySnapshot.savedAtMs,
        },
        clearRecoverySnapshot: false,
        clearLastOpenedFile: false,
        markSessionInitialized: !sessionInitialized,
        toastMessage: null,
      };
    }

    // Original local file was moved or deleted externally while Linery was closed
    return {
      path: null,
      name: validRecoverySnapshot.fileName || DEFAULT_DRAFT_NAME,
      content: validRecoverySnapshot.content,
      modifiedMs: null,
      isDirty: true,
      recoveryNotice: {
        kind: 'missing-file',
        originalPath: snapshotFilePath,
        savedAtMs: validRecoverySnapshot.savedAtMs,
      },
      clearRecoverySnapshot: false,
      clearLastOpenedFile: true,
      markSessionInitialized: !sessionInitialized,
      toastMessage: null,
    };
  }

  // Priority 2: Restore last opened local document
  if (lastOpenedFile) {
    const diskDoc = await safeRead(lastOpenedFile);
    if (diskDoc) {
      return {
        path: diskDoc.path,
        name: diskDoc.name,
        content: diskDoc.content,
        modifiedMs: diskDoc.modifiedMs,
        isDirty: false,
        recoveryNotice: null,
        clearRecoverySnapshot: Boolean(recoverySnapshot),
        clearLastOpenedFile: false,
        markSessionInitialized: !sessionInitialized,
        toastMessage: null,
      };
    }

    return {
      path: null,
      name: DEFAULT_DRAFT_NAME,
      content: '',
      modifiedMs: null,
      isDirty: false,
      recoveryNotice: null,
      clearRecoverySnapshot: Boolean(recoverySnapshot),
      clearLastOpenedFile: true,
      markSessionInitialized: !sessionInitialized,
      toastMessage: '上次编辑的文档已移动或删除，已打开空白草稿',
    };
  }

  // Priority 3: First-ever launch shows welcome page; returning users get a clean blank draft
  if (!isReturningUser) {
    return {
      path: null,
      name: DEFAULT_DRAFT_NAME,
      content: welcomeMarkdown,
      modifiedMs: null,
      isDirty: false,
      recoveryNotice: null,
      clearRecoverySnapshot: Boolean(recoverySnapshot),
      clearLastOpenedFile: false,
      markSessionInitialized: true,
      toastMessage: null,
    };
  }

  return {
    path: null,
    name: DEFAULT_DRAFT_NAME,
    content: '',
    modifiedMs: null,
    isDirty: false,
    recoveryNotice: null,
    clearRecoverySnapshot: Boolean(recoverySnapshot),
    clearLastOpenedFile: false,
    markSessionInitialized: !sessionInitialized,
    toastMessage: null,
  };
}
