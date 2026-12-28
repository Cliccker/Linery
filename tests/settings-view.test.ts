import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const readRepoFile = (rel: string) => fs.readFileSync(path.join(repoRoot, rel), 'utf8');

test('Full-window Settings view covers entire window, provides return action, and keeps sub-dialog native', () => {
  const settings = readRepoFile('src/components/Settings/SettingsModal.tsx');

  // Main settings view uses a full-window fixed overlay instead of a narrow modal dialog
  assert.match(settings, /ln-settings-view fixed inset-0 z-50/, 'Settings view must cover the full window at z-50');
  assert.match(settings, /<span>返回写作<\/span>/, 'Settings view must provide an explicit 返回写作 button');
  assert.match(settings, /aria-label="设置导航"/, 'Left navigation rail must declare accessible label');

  // Left navigation exposes enabled plugins directly for one-click access
  assert.match(settings, /activePluginsList\.map\(/, 'Left navigation must list enabled plugins for direct access');

  // Plugin disable confirmation stays a native <dialog> without redundant backdrop click handler
  assert.match(settings, /ref=\{disableDialogRef\}/, 'Disable plugin confirmation must remain a native <dialog>');
  assert.doesNotMatch(settings, /e\.target\s*===\s*disableDialogRef\.current/);

  // Readable secondary labels do not fall back to --ink-muted
  assert.doesNotMatch(settings, /text-\[12px\] text-\[var\(--ink-muted\)\]/);
});

test('App.tsx guards shortcuts while full-window Settings is open and layers Toast above Settings', () => {
  const app = readRepoFile('src/App.tsx');

  assert.match(
    app,
    /const isSettingsOpen = useAppStore\.getState\(\)\.settingsModalOpen/,
    'App.tsx keydown handler must check settingsModalOpen state'
  );
  assert.match(
    app,
    /if \(isSettingsOpen\)[\s\S]{0,220}setSettingsModalOpen\(false\)/,
    'App.tsx must close full-window Settings on Escape when no sub-dialog is open'
  );
  assert.match(
    app,
    /fixed bottom-10 right-4 z-\[60\]/,
    'Floating Toast must render above full-window Settings (z-[60] > z-50)'
  );
});
