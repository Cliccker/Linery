export type UnsavedDraftChoice = 'save' | 'discard' | 'cancel';

export interface DocumentConflictLike {
  kind: 'modified' | 'deleted';
}

export interface DocumentRecoveryNoticeLike {
  kind: 'draft' | 'file' | 'missing-file';
}

export interface DocumentGuardState {
  currentFilePath: string | null;
  currentFileName: string;
  isDirty: boolean;
  externalConflict: DocumentConflictLike | null;
  recoveryNotice?: DocumentRecoveryNoticeLike | null;
}

export interface EnsureCanLeaveDeps {
  getState: () => DocumentGuardState;
  saveCurrentDocument: () => Promise<boolean>;
  promptUnsavedDraft: (fileName: string) => Promise<UnsavedDraftChoice>;
  onConflictBlocked?: (conflictKind: 'modified' | 'deleted') => void;
  onFileRecoveryBlocked?: () => void;
}

export interface SaveSnapshotMeta {
  savedRevision: number;
  savedContent: string;
}

export interface SaveCompletionState {
  currentFilePath: string | null;
  currentFileName: string;
  markdown: string;
  docRevision: number;
  isDirty: boolean;
  isSaving: boolean;
  lastSavedAt: string | null;
  lastKnownModifiedMs: number | null;
  externalConflict: DocumentConflictLike | null;
}

function stripWindowsVerbatimPrefix(p: string): string {
  if (/^(?:\\\\\?\\|\/\/\?\/)unc[\\/]/i.test(p)) {
    const sep = p.startsWith('\\\\') ? '\\\\' : '//';
    return `${sep}${p.slice(8)}`;
  }
  if (p.startsWith('\\\\?\\') || p.startsWith('//?/')) {
    return p.slice(4);
  }
  return p;
}

export function normalizePathForCompare(p: string): string {
  return stripWindowsVerbatimPrefix(p).replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
}

export function isSameOrChildPath(filePath: string, entryPath: string): boolean {
  const f = normalizePathForCompare(filePath);
  const e = normalizePathForCompare(entryPath);
  return f === e || f.startsWith(`${e}/`);
}

export function rebaseRenamedPath(filePath: string, oldPath: string, newPath: string): string | null {
  const fNorm = normalizePathForCompare(filePath);
  const oNorm = normalizePathForCompare(oldPath);
  if (fNorm === oNorm) return newPath;
  if (fNorm.startsWith(`${oNorm}/`)) {
    const fStripped = stripWindowsVerbatimPrefix(filePath);
    const oStripped = stripWindowsVerbatimPrefix(oldPath);
    const suffix = fStripped.slice(oStripped.replace(/[\\/]+$/, '').length);
    return `${newPath.replace(/[\\/]+$/, '')}${suffix}`;
  }
  return null;
}

export function applyMarkSaved<T extends SaveCompletionState>(
  state: T,
  params: {
    path?: string;
    name?: string;
    modifiedMs?: number | null;
    savedAt: string;
    snapshot?: SaveSnapshotMeta;
  }
): T {
  const { path, name, modifiedMs, savedAt, snapshot } = params;

  if (snapshot && state.docRevision !== snapshot.savedRevision) {
    return {
      ...state,
      isSaving: false,
    };
  }

  const hasNewerEdits = Boolean(snapshot && state.markdown !== snapshot.savedContent);

  return {
    ...state,
    currentFilePath: path ?? state.currentFilePath,
    currentFileName: name ?? state.currentFileName,
    isDirty: hasNewerEdits,
    isSaving: false,
    lastSavedAt: savedAt,
    lastKnownModifiedMs: modifiedMs !== undefined ? modifiedMs : state.lastKnownModifiedMs,
    externalConflict: null,
  };
}

export function shouldCancelUpdateOnClose(params: {
  updating: boolean;
  isLockedStage: boolean;
  alreadyCancelRequested: boolean;
}): boolean {
  return params.updating && !params.isLockedStage && !params.alreadyCancelRequested;
}

export function computeRenameRebase(
  state: Pick<DocumentGuardState, 'currentFilePath' | 'currentFileName'>,
  oldPath: string,
  newPath: string,
  newName: string
): { path: string; name: string } | null {
  if (!state.currentFilePath) return null;
  const rebased = rebaseRenamedPath(state.currentFilePath, oldPath, newPath);
  if (!rebased) return null;
  const nextName =
    normalizePathForCompare(state.currentFilePath) === normalizePathForCompare(oldPath)
      ? newName
      : state.currentFileName;
  return { path: rebased, name: nextName };
}

export function applyRebaseDocumentPath<
  T extends {
    currentFilePath: string | null;
    currentFileName: string;
    recoveryNotice?:
      | { kind: 'draft'; savedAtMs: number }
      | { kind: 'file'; filePath: string; diskChangedExternally: boolean; savedAtMs: number }
      | { kind: 'missing-file'; originalPath: string; savedAtMs: number }
      | null;
  },
>(state: T, path: string, name?: string): T {
  const nextRecoveryNotice =
    state.recoveryNotice?.kind === 'file'
      ? { ...state.recoveryNotice, filePath: path }
      : state.recoveryNotice;

  return {
    ...state,
    currentFilePath: path,
    currentFileName: name ?? state.currentFileName,
    ...(state.recoveryNotice !== undefined ? { recoveryNotice: nextRecoveryNotice } : {}),
  };
}

export async function ensureCanLeaveCurrentDocument(
  deps: EnsureCanLeaveDeps
): Promise<boolean> {
  const state = deps.getState();

  if (state.externalConflict) {
    deps.onConflictBlocked?.(state.externalConflict.kind);
    return false;
  }

  if (state.recoveryNotice?.kind === 'file') {
    deps.onFileRecoveryBlocked?.();
    return false;
  }

  if (!state.isDirty) {
    return true;
  }

  if (state.currentFilePath) {
    const saved = await deps.saveCurrentDocument();
    if (!saved) return false;
    const after = deps.getState();
    return !after.isDirty && !after.externalConflict;
  }

  const choice = await deps.promptUnsavedDraft(state.currentFileName);
  if (choice === 'discard') {
    return true;
  }
  if (choice === 'save') {
    const saved = await deps.saveCurrentDocument();
    if (!saved) return false;
    const after = deps.getState();
    return !after.isDirty && !after.externalConflict;
  }
  return false;
}
