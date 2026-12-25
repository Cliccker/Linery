import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

const appSource = () => fs.readFileSync(path.join(repoRoot, 'src/App.tsx'), 'utf8');
const storeSource = () => fs.readFileSync(path.join(repoRoot, 'src/stores/useAppStore.ts'), 'utf8');

test('Issue #1: useAppStore defines rebaseDocumentPath and handleRenameEntry uses it without clearing dirty state', async () => {
  const storeCode = storeSource();
  assert.match(
    storeCode,
    /rebaseDocumentPath\s*:/,
    'useAppStore must define a path-only rebaseDocumentPath action'
  );

  const appCode = appSource();
  const renameBlockMatch = appCode.match(
    /const handleRenameEntry = useCallback\([\s\S]*?\n  \);/
  );
  assert.ok(renameBlockMatch, 'handleRenameEntry must exist in src/App.tsx');
  const renameBlock = renameBlockMatch[0];

  assert.match(
    renameBlock,
    /rebaseDocumentPath\(/,
    'handleRenameEntry must call rebaseDocumentPath instead of markSaved'
  );
  assert.doesNotMatch(
    renameBlock,
    /markSaved\(/,
    'handleRenameEntry must NOT call markSaved when rebasing a renamed path'
  );
  assert.doesNotMatch(
    renameBlock,
    /setExternalConflict\(null\)/,
    'handleRenameEntry must NOT clear externalConflict without writing to disk'
  );
});

test('Issue #1: computeRenameRebase and rebaseRenamedPath preserve dirty state on file & parent folder rename', async () => {
  const mod = await import('../src/lib/documentGuard.ts');

  // Direct file rename
  const direct = mod.computeRenameRebase(
    { currentFilePath: 'D:\\Notes\\chapter1.md', currentFileName: 'chapter1.md' },
    'D:\\Notes\\chapter1.md',
    'D:\\Notes\\chapter1-final.md',
    'chapter1-final.md'
  );
  assert.deepEqual(direct, {
    path: 'D:\\Notes\\chapter1-final.md',
    name: 'chapter1-final.md',
  });

  // Parent directory rename keeps file name and rebases path
  const parentRename = mod.computeRenameRebase(
    { currentFilePath: 'D:\\Notes\\drafts\\chapter1.md', currentFileName: 'chapter1.md' },
    'D:\\Notes\\drafts',
    'D:\\Notes\\published',
    'published'
  );
  assert.deepEqual(parentRename, {
    path: 'D:\\Notes\\published\\chapter1.md',
    name: 'chapter1.md',
  });

  // Unrelated rename returns null
  const unrelated = mod.computeRenameRebase(
    { currentFilePath: 'D:\\Notes\\chapter1.md', currentFileName: 'chapter1.md' },
    'D:\\Notes\\other.md',
    'D:\\Notes\\other2.md',
    'other2.md'
  );
  assert.equal(unrelated, null);

  // Simulate pure state transition: rebasing path must keep isDirty, lastSavedAt, lastKnownModifiedMs, externalConflict
  const state = {
    currentFilePath: 'D:\\Notes\\drafts\\chapter1.md',
    currentFileName: 'chapter1.md',
    markdown: '# Unsaved edits',
    isDirty: true,
    lastSavedAt: '10:00:00',
    lastKnownModifiedMs: 1700000000000,
    externalConflict: { kind: 'modified' as const },
  };
  const next = mod.applyRebaseDocumentPath(state, parentRename!.path, parentRename!.name);
  assert.equal(next.currentFilePath, 'D:\\Notes\\published\\chapter1.md');
  assert.equal(next.currentFileName, 'chapter1.md');
  assert.equal(next.isDirty, true, 'isDirty must remain true after rename');
  assert.equal(next.lastSavedAt, '10:00:00', 'lastSavedAt must remain unchanged after rename');
  assert.equal(next.lastKnownModifiedMs, 1700000000000);
  assert.deepEqual(next.externalConflict, { kind: 'modified' });
});

test('Issue #2: ensureCanLeaveCurrentDocument blocks when externalConflict is active (Scenario A)', async () => {
  const { ensureCanLeaveCurrentDocument } = await import('../src/lib/documentGuard.ts');
  let saveCalled = false;
  let promptCalled = false;
  let blockedKind: string | null = null;

  const canLeave = await ensureCanLeaveCurrentDocument({
    getState: () => ({
      currentFilePath: 'D:\\Notes\\a.md',
      currentFileName: 'a.md',
      isDirty: true,
      externalConflict: { kind: 'modified' },
    }),
    saveCurrentDocument: async () => {
      saveCalled = true;
      return true;
    },
    promptUnsavedDraft: async () => {
      promptCalled = true;
      return 'discard';
    },
    onConflictBlocked: (kind) => {
      blockedKind = kind;
    },
  });

  assert.equal(canLeave, false);
  assert.equal(saveCalled, false);
  assert.equal(promptCalled, false);
  assert.equal(blockedKind, 'modified');
});

test('Issue #2: ensureCanLeaveCurrentDocument blocks leaving when saving associated file fails or hits CONFLICT (Scenario B)', async () => {
  const { ensureCanLeaveCurrentDocument } = await import('../src/lib/documentGuard.ts');

  // Case B1: save triggers CONFLICT and returns false
  let conflictState: { kind: 'modified' | 'deleted' } | null = null;
  let dirty = true;
  const blockedOnConflict = await ensureCanLeaveCurrentDocument({
    getState: () => ({
      currentFilePath: 'D:\\Notes\\a.md',
      currentFileName: 'a.md',
      isDirty: dirty,
      externalConflict: conflictState,
    }),
    saveCurrentDocument: async () => {
      conflictState = { kind: 'modified' };
      return false;
    },
    promptUnsavedDraft: async () => 'discard',
  });
  assert.equal(blockedOnConflict, false);

  // Case B2: save fails with IO error and returns false
  const blockedOnIoError = await ensureCanLeaveCurrentDocument({
    getState: () => ({
      currentFilePath: 'D:\\Notes\\a.md',
      currentFileName: 'a.md',
      isDirty: true,
      externalConflict: null,
    }),
    saveCurrentDocument: async () => false,
    promptUnsavedDraft: async () => 'discard',
  });
  assert.equal(blockedOnIoError, false);

  // Case B3: save succeeds and clears dirty state
  let isDirtyAfterSave = true;
  const allowedAfterSave = await ensureCanLeaveCurrentDocument({
    getState: () => ({
      currentFilePath: 'D:\\Notes\\a.md',
      currentFileName: 'a.md',
      isDirty: isDirtyAfterSave,
      externalConflict: null,
    }),
    saveCurrentDocument: async () => {
      isDirtyAfterSave = false;
      return true;
    },
    promptUnsavedDraft: async () => {
      throw new Error('should not prompt for associated file');
    },
  });
  assert.equal(allowedAfterSave, true);
});

test('Issue #2: ensureCanLeaveCurrentDocument protects untitled dirty draft (Scenario C)', async () => {
  const { ensureCanLeaveCurrentDocument } = await import('../src/lib/documentGuard.ts');

  // C1: user chooses Cancel -> blocked
  const cancelled = await ensureCanLeaveCurrentDocument({
    getState: () => ({
      currentFilePath: null,
      currentFileName: '未命名草稿.md',
      isDirty: true,
      externalConflict: null,
    }),
    saveCurrentDocument: async () => true,
    promptUnsavedDraft: async () => 'cancel',
  });
  assert.equal(cancelled, false);

  // C2: user chooses Discard -> allowed
  const discarded = await ensureCanLeaveCurrentDocument({
    getState: () => ({
      currentFilePath: null,
      currentFileName: '未命名草稿.md',
      isDirty: true,
      externalConflict: null,
    }),
    saveCurrentDocument: async () => {
      throw new Error('should not save when discarding');
    },
    promptUnsavedDraft: async () => 'discard',
  });
  assert.equal(discarded, true);

  // C3: user chooses Save, then cancels Save As dialog (saveCurrentDocument returns false) -> blocked
  const saveCancelled = await ensureCanLeaveCurrentDocument({
    getState: () => ({
      currentFilePath: null,
      currentFileName: '未命名草稿.md',
      isDirty: true,
      externalConflict: null,
    }),
    saveCurrentDocument: async () => false,
    promptUnsavedDraft: async () => 'save',
  });
  assert.equal(saveCancelled, false);

  // C4: user chooses Save and save succeeds -> allowed
  let draftDirty = true;
  let draftPath: string | null = null;
  const savedDraft = await ensureCanLeaveCurrentDocument({
    getState: () => ({
      currentFilePath: draftPath,
      currentFileName: '未命名草稿.md',
      isDirty: draftDirty,
      externalConflict: null,
    }),
    saveCurrentDocument: async () => {
      draftPath = 'D:\\Notes\\saved-draft.md';
      draftDirty = false;
      return true;
    },
    promptUnsavedDraft: async () => 'save',
  });
  assert.equal(savedDraft, true);
});

test('Issue #2: ensureCanLeaveCurrentDocument allows leaving clean document immediately (Scenario D)', async () => {
  const { ensureCanLeaveCurrentDocument } = await import('../src/lib/documentGuard.ts');

  const clean = await ensureCanLeaveCurrentDocument({
    getState: () => ({
      currentFilePath: null,
      currentFileName: '未命名草稿.md',
      isDirty: false,
      externalConflict: null,
    }),
    saveCurrentDocument: async () => {
      throw new Error('should not save clean doc');
    },
    promptUnsavedDraft: async () => {
      throw new Error('should not prompt for clean doc');
    },
  });
  assert.equal(clean, true);
});

test('Issue #2: App.tsx guards all document-leaving handlers with ensureCanLeaveCurrentDocument and handleSave returns boolean', () => {
  const appCode = appSource();
  assert.match(
    appCode,
    /const handleSave = useCallback\([\s\S]*?:\s*Promise<boolean>/,
    'handleSave must return Promise<boolean>'
  );
  assert.match(
    appCode,
    /const canLeaveCurrentDocument = useCallback\([\s\S]*?ensureCanLeaveCurrentDocument\(/,
    'canLeaveCurrentDocument must delegate to ensureCanLeaveCurrentDocument'
  );
  for (const handlerName of [
    'handleSelectFile',
    'handleNewDraft',
    'handleCreateDocumentWithContent',
    'handleCreateFile',
  ]) {
    const regex = new RegExp(`const ${handlerName} = useCallback\\([\\s\\S]*?\\n  \\);`);
    const match = appCode.match(regex);
    assert.ok(match, `${handlerName} must exist in src/App.tsx`);
    assert.match(
      match[0],
      /canLeaveCurrentDocument\(/,
      `${handlerName} must guard leaving current document via canLeaveCurrentDocument`
    );
  }
});
