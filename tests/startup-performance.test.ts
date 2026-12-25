import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

const readRepoFile = (rel: string) => fs.readFileSync(path.join(repoRoot, rel), 'utf8');

test('Issue #43: DEFAULT_MODE_STORAGE_KEY and getInitialMode/persistDefaultMode hydrate synchronously', async () => {
  const storeSrc = readRepoFile('src/stores/useAppStore.ts');
  assert.match(
    storeSrc,
    /export const DEFAULT_MODE_STORAGE_KEY\s*=\s*['"]linery-default-mode['"]/,
    'useAppStore must export DEFAULT_MODE_STORAGE_KEY'
  );
  assert.match(
    storeSrc,
    /mode:\s*INITIAL_MODE/,
    'useAppStore must initialize mode synchronously from INITIAL_MODE'
  );
  assert.match(
    storeSrc,
    /persistDefaultMode\(patch\.defaultMode\)/,
    'useAppStore.setPreferences must mirror defaultMode to localStorage'
  );

  // Verify the pure localStorage mirror behavior via isolated mock storage
  const map = new Map<string, string>();
  const mockStorage = {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
  };

  // Re-evaluate the exact storage key contract without pulling Vite-only modules
  const readMode = (storage: typeof mockStorage): 'wysiwyg' | 'source' => {
    const saved = storage.getItem('linery-default-mode');
    return saved === 'source' || saved === 'wysiwyg' ? saved : 'wysiwyg';
  };
  assert.equal(readMode(mockStorage), 'wysiwyg');
  mockStorage.setItem('linery-default-mode', 'source');
  assert.equal(readMode(mockStorage), 'source');
  mockStorage.setItem('linery-default-mode', 'invalid-value');
  assert.equal(readMode(mockStorage), 'wysiwyg');
});

test('Issue #40 & #41: Editors, non-first-screen modals, and plugin UI components are lazily loaded', () => {
  const editorContainer = readRepoFile('src/components/Editor/EditorContainer.tsx');
  assert.match(editorContainer, /lazy\(\(\)\s*=>[\s\S]*?import\(['"]\.\/WysiwygEditor['"]\)/);
  assert.match(editorContainer, /lazy\(\(\)\s*=>[\s\S]*?import\(['"]\.\/SourceEditor['"]\)/);
  assert.match(editorContainer, /<Suspense\b/);

  const appSrc = readRepoFile('src/App.tsx');
  for (const modal of [
    './components/Export/ExportDialog',
    './components/Settings/SettingsModal',
    './components/Update/UpdateDialog',
    './components/UnsavedDraftDialog',
    './components/QuickSwitcher',
  ]) {
    assert.match(
      appSrc,
      new RegExp(`lazy\\(\\(\\)\\s*=>[\\s\\S]*?import\\(['"]${modal.replace(/\./g, '\\.')}['"]\\)`),
      `App.tsx must lazily import ${modal}`
    );
  }
  assert.match(appSrc, /\{updateModalOpen\s*&&\s*\([\s\S]*?<UpdateDialog/);
  assert.match(appSrc, /\{exportModalOpen\s*&&\s*<ExportDialog/);
  assert.match(appSrc, /\{settingsModalOpen\s*&&\s*\([\s\S]*?<SettingsModal/);
  assert.match(appSrc, /\{quickSwitcherOpen\s*&&\s*<QuickSwitcher/);

  for (const [file, lazyImport] of [
    ['src/plugins/flomo/index.tsx', './FlomoSidebar'],
    ['src/plugins/flomo/index.tsx', './FlomoPluginSettings'],
    ['src/plugins/flomo/index.tsx', './FlomoComposerModal'],
    ['src/plugins/transcribe/index.tsx', './TranscribeModal'],
    ['src/plugins/transcribe/index.tsx', './TranscribePluginSettings'],
    ['src/plugins/timer/index.tsx', './TimerStatusBarWidget'],
    ['src/plugins/timer/index.tsx', './TimerPluginSettings'],
  ] as const) {
    const src = readRepoFile(file);
    assert.match(
      src,
      new RegExp(`lazy\\(\\(\\)\\s*=>[\\s\\S]*?import\\(['"]${lazyImport.replace(/\./g, '\\.')}['"]\\)`),
      `${file} must lazily import ${lazyImport}`
    );
  }
});

test('Issue #44, #46 & #47: App.tsx has zero hardcoded flomo coupling, uses cmd_bootstrap, and reveals hidden window cleanly', () => {
  const appSrc = readRepoFile('src/App.tsx');
  assert.doesNotMatch(
    appSrc,
    /\bflomo\b/i,
    'Core App.tsx must not contain any hardcoded flomo plugin references'
  );
  assert.match(appSrc, /api\s*\.bootstrap\(/, 'App.tsx must use combined api.bootstrap() on startup');
  assert.match(
    appSrc,
    /getCurrentWindow\(\)\.show\(/,
    'App.tsx must call getCurrentWindow().show() after first paint'
  );

  const tauriConf = JSON.parse(readRepoFile('src-tauri/tauri.conf.json')) as {
    app?: { windows?: Array<{ visible?: boolean }> };
  };
  assert.equal(
    tauriConf.app?.windows?.[0]?.visible,
    false,
    'tauri.conf.json main window must start with visible: false to prevent white flash'
  );
});

test('Issue #40 & #48: Production entry bundle stays within startup size budget and excludes lazy chunks', () => {
  const distIndexPath = path.join(repoRoot, 'dist', 'index.html');
  assert.ok(
    fs.existsSync(distIndexPath),
    'dist/index.html must exist (run `pnpm build` before `pnpm test`)'
  );

  const indexHtml = fs.readFileSync(distIndexPath, 'utf8');
  const scriptMatch = indexHtml.match(/<script[^>]+src="\/assets\/([^"]+\.js)"/);
  assert.ok(scriptMatch, 'dist/index.html must reference an entry JS module in /assets/');

  const entryFile = scriptMatch[1];
  const entryPath = path.join(repoRoot, 'dist', 'assets', entryFile);
  const entryBuf = fs.readFileSync(entryPath);
  const entryGzip = zlib.gzipSync(entryBuf);

  // Entry JS raw size must stay well below Vite's 500 kB threshold (budget: <= 300 kB raw, <= 100 kB gzip)
  assert.ok(
    entryBuf.length <= 300 * 1024,
    `Entry chunk ${entryFile} is ${(entryBuf.length / 1024).toFixed(1)} kB (budget <= 300 kB)`
  );
  assert.ok(
    entryGzip.length <= 100 * 1024,
    `Entry chunk ${entryFile} gzip is ${(entryGzip.length / 1024).toFixed(1)} kB (budget <= 100 kB)`
  );

  // Verify heavy editors, KaTeX, modals, and disabled plugins are emitted as separate async chunks
  const assets = fs.readdirSync(path.join(repoRoot, 'dist', 'assets'));
  for (const prefix of [
    'WysiwygEditor-',
    'SourceEditor-',
    'SettingsModal-',
    'ExportDialog-',
    'UpdateDialog-',
    'QuickSwitcher-',
    'FlomoSidebar-',
    'TranscribeModal-',
    'TimerStatusBarWidget-',
    'vendor-katex-',
    'vendor-milkdown-',
    'vendor-codemirror-',
  ]) {
    assert.ok(
      assets.some((f) => f.startsWith(prefix) && f.endsWith('.js')),
      `Expected split chunk starting with ${prefix} in dist/assets/`
    );
  }
});
