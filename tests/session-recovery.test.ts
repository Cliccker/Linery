import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildRecoverySnapshot,
  DEFAULT_DRAFT_NAME,
  LAST_OPENED_FILE_SETTING_KEY,
  RECOVERY_SNAPSHOT_VERSION,
  resolveStartupSession,
  SESSION_INITIALIZED_SETTING_KEY,
} from '../src/lib/sessionRecovery.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const readRepoFile = (rel: string) => fs.readFileSync(path.join(repoRoot, rel), 'utf8');

const SAMPLE_WELCOME = '# Welcome to Linery';

test('Issue #49: first-ever launch loads welcome markdown and marks session initialized', async () => {
  const res = await resolveStartupSession({
    settings: {},
    recoverySnapshot: null,
    readDocument: async () => null,
    welcomeMarkdown: SAMPLE_WELCOME,
  });

  assert.equal(res.path, null);
  assert.equal(res.name, DEFAULT_DRAFT_NAME);
  assert.equal(res.content, SAMPLE_WELCOME);
  assert.equal(res.isDirty, false);
  assert.equal(res.recoveryNotice, null);
  assert.equal(res.markSessionInitialized, true);
  assert.equal(res.toastMessage, null);
});

test('Issue #49: returning user without last_opened_file gets blank draft instead of welcome page', async () => {
  const resByFlag = await resolveStartupSession({
    settings: { [SESSION_INITIALIZED_SETTING_KEY]: 'true' },
    recoverySnapshot: null,
    readDocument: async () => null,
    welcomeMarkdown: SAMPLE_WELCOME,
  });
  assert.equal(resByFlag.content, '');
  assert.equal(resByFlag.path, null);
  assert.equal(resByFlag.isDirty, false);
  assert.equal(resByFlag.markSessionInitialized, false);

  const resByWorkspace = await resolveStartupSession({
    settings: { last_workspace: 'D:\\Notes' },
    recoverySnapshot: null,
    readDocument: async () => null,
    welcomeMarkdown: SAMPLE_WELCOME,
  });
  assert.equal(resByWorkspace.content, '');
  assert.equal(resByWorkspace.isDirty, false);
  assert.equal(resByWorkspace.markSessionInitialized, true);
});

test('Issue #49: startup restores last_opened_file when present on disk', async () => {
  const res = await resolveStartupSession({
    settings: {
      [SESSION_INITIALIZED_SETTING_KEY]: 'true',
      [LAST_OPENED_FILE_SETTING_KEY]: 'D:\\Notes\\chapter1.md',
    },
    recoverySnapshot: null,
    readDocument: async (p) => ({
      path: p,
      name: 'chapter1.md',
      content: '# Chapter 1\n\nSaved content.',
      modifiedMs: 1700000000000,
    }),
    welcomeMarkdown: SAMPLE_WELCOME,
  });

  assert.equal(res.path, 'D:\\Notes\\chapter1.md');
  assert.equal(res.name, 'chapter1.md');
  assert.equal(res.content, '# Chapter 1\n\nSaved content.');
  assert.equal(res.modifiedMs, 1700000000000);
  assert.equal(res.isDirty, false);
  assert.equal(res.recoveryNotice, null);
  assert.equal(res.toastMessage, null);
});

test('Issue #49: startup falls back to blank draft with toast when last_opened_file is missing', async () => {
  const res = await resolveStartupSession({
    settings: {
      [SESSION_INITIALIZED_SETTING_KEY]: 'true',
      [LAST_OPENED_FILE_SETTING_KEY]: 'D:\\Notes\\deleted.md',
    },
    recoverySnapshot: null,
    readDocument: async () => {
      throw new Error('ENOENT');
    },
    welcomeMarkdown: SAMPLE_WELCOME,
  });

  assert.equal(res.path, null);
  assert.equal(res.name, DEFAULT_DRAFT_NAME);
  assert.equal(res.content, '');
  assert.equal(res.isDirty, false);
  assert.equal(res.clearLastOpenedFile, true);
  assert.ok(res.toastMessage && res.toastMessage.includes('空白草稿'));
});

test('Issue #49: crash recovery restores dirty untitled draft without losing unsaved edits', async () => {
  const snapshot = buildRecoverySnapshot(
    {
      currentFilePath: null,
      currentFileName: DEFAULT_DRAFT_NAME,
      markdown: '# 灵感碎片\n\n断电前刚写的一段话',
      lastKnownModifiedMs: null,
      isDirty: true,
    },
    1700000005000
  );
  assert.equal(snapshot.version, RECOVERY_SNAPSHOT_VERSION);

  const res = await resolveStartupSession({
    settings: { [SESSION_INITIALIZED_SETTING_KEY]: 'true' },
    recoverySnapshot: snapshot,
    readDocument: async () => null,
    welcomeMarkdown: SAMPLE_WELCOME,
  });

  assert.equal(res.path, null);
  assert.equal(res.content, '# 灵感碎片\n\n断电前刚写的一段话');
  assert.equal(res.isDirty, true);
  assert.equal(res.clearRecoverySnapshot, false);
  assert.deepEqual(res.recoveryNotice, {
    kind: 'draft',
    savedAtMs: 1700000005000,
  });
});

test('Issue #49: crash recovery for local file detects matching disk content, unsaved delta, external change, and deleted file', async () => {
  const baseSnapshot = buildRecoverySnapshot(
    {
      currentFilePath: 'D:\\Notes\\essay.md',
      currentFileName: 'essay.md',
      markdown: '# Essay\n\nUnsaved paragraph before power loss.',
      lastKnownModifiedMs: 1000,
      isDirty: true,
    },
    2000
  );

  // Case A: Disk already has identical content -> load cleanly and clear snapshot
  const alreadySaved = await resolveStartupSession({
    settings: { [SESSION_INITIALIZED_SETTING_KEY]: 'true' },
    recoverySnapshot: baseSnapshot,
    readDocument: async (p) => ({
      path: p,
      name: 'essay.md',
      content: baseSnapshot.content,
      modifiedMs: 1500,
    }),
    welcomeMarkdown: SAMPLE_WELCOME,
  });
  assert.equal(alreadySaved.isDirty, false);
  assert.equal(alreadySaved.recoveryNotice, null);
  assert.equal(alreadySaved.clearRecoverySnapshot, true);

  // Case B: Disk still has older content (unchanged externally) -> recover dirty content
  const unsavedDelta = await resolveStartupSession({
    settings: { [SESSION_INITIALIZED_SETTING_KEY]: 'true' },
    recoverySnapshot: baseSnapshot,
    readDocument: async (p) => ({
      path: p,
      name: 'essay.md',
      content: '# Essay\n\nOld disk content.',
      modifiedMs: 1000,
    }),
    welcomeMarkdown: SAMPLE_WELCOME,
  });
  assert.equal(unsavedDelta.path, 'D:\\Notes\\essay.md');
  assert.equal(unsavedDelta.content, baseSnapshot.content);
  assert.equal(unsavedDelta.modifiedMs, 1000);
  assert.equal(unsavedDelta.isDirty, true);
  assert.equal(unsavedDelta.clearRecoverySnapshot, false);
  assert.deepEqual(unsavedDelta.recoveryNotice, {
    kind: 'file',
    filePath: 'D:\\Notes\\essay.md',
    diskChangedExternally: false,
    savedAtMs: 2000,
  });

  // Case C: Disk also changed externally while app was closed -> flag diskChangedExternally
  const externalAlsoChanged = await resolveStartupSession({
    settings: { [SESSION_INITIALIZED_SETTING_KEY]: 'true' },
    recoverySnapshot: baseSnapshot,
    readDocument: async (p) => ({
      path: p,
      name: 'essay.md',
      content: '# Essay\n\nEdited in another app.',
      modifiedMs: 3000,
    }),
    welcomeMarkdown: SAMPLE_WELCOME,
  });
  assert.equal(externalAlsoChanged.isDirty, true);
  assert.deepEqual(externalAlsoChanged.recoveryNotice, {
    kind: 'file',
    filePath: 'D:\\Notes\\essay.md',
    diskChangedExternally: true,
    savedAtMs: 2000,
  });

  // Case D: Original file was deleted externally -> recover as detached draft
  const missingFile = await resolveStartupSession({
    settings: { [SESSION_INITIALIZED_SETTING_KEY]: 'true' },
    recoverySnapshot: baseSnapshot,
    readDocument: async () => null,
    welcomeMarkdown: SAMPLE_WELCOME,
  });
  assert.equal(missingFile.path, null);
  assert.equal(missingFile.name, 'essay.md');
  assert.equal(missingFile.content, baseSnapshot.content);
  assert.equal(missingFile.isDirty, true);
  assert.equal(missingFile.clearLastOpenedFile, true);
  assert.deepEqual(missingFile.recoveryNotice, {
    kind: 'missing-file',
    originalPath: 'D:\\Notes\\essay.md',
    savedAtMs: 2000,
  });
});

test('Issue #49: App.tsx and Rust lib.rs wire recovery commands, startup restore, and window close guard', () => {
  const appSrc = readRepoFile('src/App.tsx');
  assert.match(appSrc, /resolveStartupSession\(/, 'App.tsx must resolve startup session');
  assert.match(appSrc, /api\.saveRecoverySnapshot\(/, 'App.tsx must persist crash recovery snapshots');
  assert.match(appSrc, /api\.clearRecoverySnapshot\(/, 'App.tsx must clear snapshots after clean save/discard');
  assert.match(appSrc, /onCloseRequested\(/, 'App.tsx must guard window close when dirty or conflicted');
  assert.match(appSrc, /LAST_OPENED_FILE_SETTING_KEY/, 'App.tsx must persist last_opened_file');

  const rustLibSrc = readRepoFile('src-tauri/src/lib.rs');
  assert.match(rustLibSrc, /cmd_save_recovery_snapshot/);
  assert.match(rustLibSrc, /cmd_clear_recovery_snapshot/);
  assert.match(rustLibSrc, /load_recovery_snapshot/);
});
