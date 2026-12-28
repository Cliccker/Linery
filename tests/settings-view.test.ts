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

test('Issue #64: Full-window Settings isolates background workspace focus, closes Topbar menu, and guards Ctrl+, against open native dialogs', () => {
  const app = readRepoFile('src/App.tsx');
  const topbar = readRepoFile('src/components/Topbar.tsx');
  const settings = readRepoFile('src/components/Settings/SettingsModal.tsx');

  assert.match(
    app,
    /inert=\{settingsModalOpen \|\| undefined\}/,
    'App.tsx must mark background workspace inert while Settings is open'
  );
  assert.match(
    app,
    /aria-hidden=\{settingsModalOpen \|\| undefined\}/,
    'App.tsx must mark background workspace aria-hidden while Settings is open'
  );
  assert.match(
    app,
    /if \(mod && e\.key === ','\)[\s\S]{0,100}document\.querySelector\('dialog\[open\]'\)/,
    'App.tsx Ctrl+, shortcut must guard against any open native <dialog open>'
  );
  assert.match(
    topbar,
    /if \(settingsModalOpen && openMenu !== null\)\s*\{\s*setOpenMenu\(null\);/,
    'Topbar must close any active dropdown menu when Settings opens'
  );
  assert.match(
    settings,
    /previouslyFocused\.focus\(\)/,
    'SettingsModal must restore focus cleanly when closing'
  );
});

test('Issues #73-#80: Settings, Topbar, Export, Timer, Flomo, and Rust OAuth copywriting boundaries', () => {
  const settings = readRepoFile('src/components/Settings/SettingsModal.tsx');
  const topbar = readRepoFile('src/components/Topbar.tsx');
  const exportDialog = readRepoFile('src/components/Export/ExportDialog.tsx');
  const timerSettings = readRepoFile('src/plugins/timer/TimerPluginSettings.tsx');
  const flomoSettings = readRepoFile('src/plugins/flomo/FlomoPluginSettings.tsx');
  const rustLib = readRepoFile('src-tauri/src/lib.rs');

  // #73: Unified 设置 header, 插件 navigation/title, and 停用 terminology
  assert.match(settings, />设置<\/span>/, 'Settings sidebar header must show 设置 title');
  assert.doesNotMatch(settings, /全部插件/, 'Settings must unify plugin overview title to 插件');
  assert.doesNotMatch(settings, /已关闭插件|关闭「|清理数据并关闭|保留数据并关闭/, 'Settings must use 停用 consistently');
  assert.match(settings, /停用「\{pendingDisable\.plugin\.name\}」/, 'Disable dialog title must use 停用');
  assert.match(settings, /清理数据并停用/, 'Disable dialog action must use 清理数据并停用');
  assert.match(settings, /保留数据并停用/, 'Disable dialog action must use 保留数据并停用');

  // #74: Detecting state before Pandoc detection completes
  assert.match(settings, /正在检测 Pandoc 环境…/, 'SettingsModal must display detecting state before Pandoc resolves');
  assert.match(exportDialog, /正在检测 Pandoc 环境…/, 'ExportDialog must display detecting state before Pandoc resolves');

  // #75: Topbar 插件 menu distinguishes menu-less enabled plugins from zero enabled plugins
  assert.match(
    topbar,
    /activePlugins\.length > 0[\s\S]{0,160}当前已启用插件无菜单入口/,
    'Topbar must explain when enabled plugins have no topbar menu entry'
  );

  // #77: Timer settings avoids 启用插件后 and 内存 jargon
  assert.doesNotMatch(timerSettings, /启用插件后|内存/, 'TimerPluginSettings must avoid 启用插件后 and 内存 jargon');

  // #78: Flomo settings & Rust OAuth error avoid Token/MCP tool list/OAuth jargon
  assert.doesNotMatch(
    flomoSettings,
    /授权或 Token|新 Token|Token 连接|flomo MCP|已发现.*个工具|tools\.map\(/,
    'FlomoPluginSettings must not expose Token/MCP/raw tool names in UI copy'
  );
  assert.match(flomoSettings, /连接成功，已就绪同步与写入能力/, 'FlomoPluginSettings must use user-facing connection success copy');
  assert.doesNotMatch(rustLib, /无法打开浏览器完成 OAuth 授权/, 'src-tauri/src/lib.rs must not expose OAuth jargon to users');
  assert.match(rustLib, /无法打开浏览器完成登录授权/, 'src-tauri/src/lib.rs must use clear login auth error message');

  // #79: Unified Pandoc export format names & chapter numbering checkbox
  for (const label of [
    'Word 文档 (.docx)',
    '网页文档 (.html)',
    'PDF 文档 (.pdf)',
    '电子书 (.epub)',
    'LaTeX (.tex)',
    'RTF 富文本 (.rtf)',
  ]) {
    assert.ok(settings.includes(label), `SettingsModal must include unified format label: ${label}`);
  }
  assert.match(settings, /导出时默认启用章节自动编号/, 'SettingsModal must use 导出时默认启用章节自动编号');

  // #80: Fixed grammar / word order in SettingsModal
  assert.match(settings, /开启右上角开关后，即可配置该插件的详细选项。/, 'SettingsModal must say 开启右上角开关');
  assert.match(settings, /启动时发现新版本将自动提示/, 'SettingsModal update description must have natural word order');
});
