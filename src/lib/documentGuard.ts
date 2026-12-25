export type UnsavedDraftChoice = 'save' | 'discard' | 'cancel';

export interface DocumentConflictLike {
  kind: 'modified' | 'deleted';
}

export interface DocumentGuardState {
  currentFilePath: string | null;
  currentFileName: string;
  isDirty: boolean;
  externalConflict: DocumentConflictLike | null;
}

export interface EnsureCanLeaveDeps {
  getState: () => DocumentGuardState;
  saveCurrentDocument: () => Promise<boolean>;
  promptUnsavedDraft: (fileName: string) => Promise<UnsavedDraftChoice>;
  onConflictBlocked?: (conflictKind: 'modified' | 'deleted') => void;
}

export function normalizePathForCompare(p: string): string {
  return p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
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
    const suffix = filePath.slice(oldPath.replace(/[\\/]+$/, '').length);
    return `${newPath.replace(/[\\/]+$/, '')}${suffix}`;
  }
  return null;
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
  T extends { currentFilePath: string | null; currentFileName: string },
>(state: T, path: string, name?: string): T {
  return {
    ...state,
    currentFilePath: path,
    currentFileName: name ?? state.currentFileName,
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
