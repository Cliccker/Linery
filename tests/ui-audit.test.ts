import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

const readRepoFile = (rel: string) => fs.readFileSync(path.join(repoRoot, rel), 'utf8');

interface RgbaColor {
  r: number;
  g: number;
  b: number;
  a: number;
}

function parseColor(raw: string): RgbaColor {
  const s = raw.trim();
  const hexMatch = s.match(/^#([0-9a-fA-F]{6})$/);
  if (hexMatch) {
    const n = parseInt(hexMatch[1], 16);
    return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255, a: 1 };
  }
  const rgbaMatch = s.match(
    /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$/
  );
  if (rgbaMatch) {
    return {
      r: Number(rgbaMatch[1]),
      g: Number(rgbaMatch[2]),
      b: Number(rgbaMatch[3]),
      a: rgbaMatch[4] === undefined ? 1 : Number(rgbaMatch[4]),
    };
  }
  throw new Error(`Unsupported color token value: ${raw}`);
}

function compositeOver(fg: RgbaColor, bg: RgbaColor): RgbaColor {
  const a = fg.a;
  return {
    r: fg.r * a + bg.r * (1 - a),
    g: fg.g * a + bg.g * (1 - a),
    b: fg.b * a + bg.b * (1 - a),
    a: 1,
  };
}

function relativeLuminance(c: RgbaColor): number {
  const toLinear = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * toLinear(c.r) + 0.7152 * toLinear(c.g) + 0.0722 * toLinear(c.b);
}

function contrastRatio(fg: RgbaColor, bg: RgbaColor): number {
  const l1 = relativeLuminance(fg);
  const l2 = relativeLuminance(bg);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

function parseLightDarkTokens(css: string): Record<string, { light: RgbaColor; dark: RgbaColor }> {
  const tokens: Record<string, { light: RgbaColor; dark: RgbaColor }> = {};
  const re = /(--[a-z0-9-]+)\s*:\s*light-dark\(\s*([^,]+|rgba?\([^)]+\))\s*,\s*([^)]+|rgba?\([^)]+\))\s*\)\s*;/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(css)) !== null) {
    const name = m[1];
    try {
      tokens[name] = {
        light: parseColor(m[2]),
        dark: parseColor(m[3]),
      };
    } catch {
      // ignore non-color tokens if any
    }
  }
  return tokens;
}

test('Issue #27: theme.css semantic color pairs satisfy WCAG AA (>= 4.50:1) in both light and dark modes', () => {
  const css = readRepoFile('src/styles/theme.css');
  const tokens = parseLightDarkTokens(css);

  const checkPair = (
    mode: 'light' | 'dark',
    fgName: string,
    bgName: string,
    overlayName?: string
  ) => {
    const fg = tokens[fgName]?.[mode];
    const baseBg = tokens[bgName]?.[mode];
    assert.ok(fg, `Missing token ${fgName}`);
    assert.ok(baseBg, `Missing token ${bgName}`);
    const bg = overlayName
      ? compositeOver(tokens[overlayName][mode], baseBg)
      : baseBg;
    const ratio = contrastRatio(fg, bg);
    const label = overlayName
      ? `[${mode}] ${fgName} on ${overlayName} over ${bgName}`
      : `[${mode}] ${fgName} on ${bgName}`;
    assert.ok(
      ratio >= 4.5,
      `${label} contrast ratio ${ratio.toFixed(2)}:1 is below WCAG AA 4.50:1`
    );
  };

  for (const mode of ['light', 'dark'] as const) {
    for (const surface of ['--bg-canvas', '--bg-sidebar', '--bg-elevated', '--bg-subtle']) {
      checkPair(mode, '--ink-secondary', surface);
    }
    for (const surface of ['--bg-canvas', '--bg-sidebar', '--bg-elevated', '--bg-active']) {
      checkPair(mode, '--amber', surface);
    }
    checkPair(mode, '--sage', '--bg-sidebar', '--accent-soft');
    checkPair(mode, '--danger', '--bg-elevated', '--danger-soft');
    checkPair(mode, '--accent', '--bg-elevated', '--accent-soft');
    checkPair(mode, '--on-accent', '--accent');
    checkPair(mode, '--on-danger', '--danger');
  }
});

test('Issue #27 (Plugins): readable informational text uses --ink-secondary instead of --ink-muted', () => {
  const flomoSidebar = readRepoFile('src/plugins/flomo/FlomoSidebar.tsx');
  assert.doesNotMatch(flomoSidebar, /<time[^>]*--ink-muted/, 'FlomoSidebar timestamps must not use --ink-muted');
  assert.doesNotMatch(flomoSidebar, /上次同步：[\s\S]{0,120}--ink-muted/, 'FlomoSidebar lastSyncedAt must not use --ink-muted');
  assert.match(flomoSidebar, /<time[^>]*--ink-secondary/, 'FlomoSidebar timestamps must use --ink-secondary');

  const transcribeSettings = readRepoFile('src/plugins/transcribe/TranscribePluginSettings.tsx');
  assert.doesNotMatch(transcribeSettings, /<p[^>]*--ink-muted/, 'TranscribePluginSettings helper copy must use --ink-secondary');

  const timerSettings = readRepoFile('src/plugins/timer/TimerPluginSettings.tsx');
  assert.doesNotMatch(timerSettings, /<p[^>]*--ink-muted/, 'TimerPluginSettings helper copy must use --ink-secondary');
});

test('Issue #28: EditorContextMenu measures real DOM rect and closes on resize/scroll', () => {
  const code = readRepoFile('src/components/Editor/EditorContextMenu.tsx');
  assert.match(code, /useLayoutEffect/, 'EditorContextMenu must use useLayoutEffect');
  assert.match(code, /getBoundingClientRect\(/, 'EditorContextMenu must measure getBoundingClientRect()');
  assert.match(code, /addEventListener\(\s*['"]resize['"]/, 'EditorContextMenu must listen to window resize');
  assert.match(code, /addEventListener\(\s*['"]scroll['"]/, 'EditorContextMenu must listen to scroll');
});

test('Issue #29: QuickSwitcher provides focus-within ring, scrollIntoView, and combobox/listbox a11y semantics', () => {
  const code = readRepoFile('src/components/QuickSwitcher.tsx');
  assert.match(code, /focus-within:/, 'QuickSwitcher search container must provide focus-within visual ring');
  assert.match(code, /scrollIntoView\(/, 'QuickSwitcher must call scrollIntoView on active option');
  assert.match(code, /role="combobox"/, 'QuickSwitcher input must declare role="combobox"');
  assert.match(code, /role="listbox"/, 'QuickSwitcher list must declare role="listbox"');
  assert.match(code, /role="option"/, 'QuickSwitcher items must declare role="option"');
  assert.match(code, /aria-activedescendant/, 'QuickSwitcher input must declare aria-activedescendant');
});

test('Issue #30 & #34: theme.css styles CodeMirror search panel and guards prefers-reduced-motion', () => {
  const css = readRepoFile('src/styles/theme.css');
  assert.match(css, /\.ln-source-host\s+\.cm-panels/, 'theme.css must theme .cm-panels');
  assert.match(css, /\.ln-source-host\s+\.cm-panel\.cm-search/, 'theme.css must theme .cm-search');
  assert.match(css, /\.cm-textfield/, 'theme.css must theme .cm-textfield');
  assert.match(css, /\.cm-button/, 'theme.css must theme .cm-button');
  assert.match(css, /\.cm-searchMatch/, 'theme.css must theme .cm-searchMatch');

  const reducedMotionIdx = css.indexOf('@media (prefers-reduced-motion: reduce)');
  assert.ok(reducedMotionIdx !== -1, 'theme.css must include prefers-reduced-motion: reduce block');
  const reducedBlock = css.slice(reducedMotionIdx);
  assert.match(
    reducedBlock,
    /animation-iteration-count:\s*1\s*!important/,
    'prefers-reduced-motion must cap animation-iteration-count to 1'
  );
  assert.match(
    reducedBlock,
    /input\[type="range"\]\.ln-range:hover::-webkit-slider-thumb/,
    'prefers-reduced-motion must disable .ln-range webkit thumb hover scale'
  );
  assert.match(
    reducedBlock,
    /input\[type="range"\]\.ln-range:hover::-moz-range-thumb/,
    'prefers-reduced-motion must disable .ln-range moz thumb hover scale'
  );
});

test('Issue #31 & #32: FlomoNoteEditor uses viewport-aware popover and FlomoComposerModal focuses textarea on open', () => {
  const editor = readRepoFile('src/plugins/flomo/FlomoNoteEditor.tsx');
  assert.match(editor, /useLayoutEffect/, 'FlomoNoteEditor must use useLayoutEffect for popover positioning');
  assert.match(editor, /getBoundingClientRect\(/, 'FlomoNoteEditor must measure bounding rect to avoid clipping');
  assert.match(editor, /requestAnimationFrame\(/, 'FlomoNoteEditor must focus textarea via requestAnimationFrame');
  assert.match(editor, /setSelectionRange\(/, 'FlomoNoteEditor must move selection caret to end on focus');
  assert.match(editor, /setCaretPos\(/, 'FlomoNoteEditor must sync caretPos on focus');

  const composer = readRepoFile('src/plugins/flomo/FlomoComposerModal.tsx');
  assert.match(
    composer,
    /\{open\s*&&\s*\([\s\S]*?<FlomoNoteEditor/,
    'FlomoComposerModal must mount FlomoNoteEditor conditionally on open so focus and caretPos reset every time'
  );
});

test('Issue #33: TranscribeModal and SettingsModal have zero redundant dialog onClick backdrop closers', () => {
  const transcribe = readRepoFile('src/plugins/transcribe/TranscribeModal.tsx');
  assert.doesNotMatch(
    transcribe,
    /e\.target\s*===\s*dialogRef\.current/,
    'TranscribeModal must not bind redundant e.target === dialogRef.current onClick closer'
  );

  const settings = readRepoFile('src/components/Settings/SettingsModal.tsx');
  assert.doesNotMatch(
    settings,
    /e\.target\s*===\s*disableDialogRef\.current/,
    'SettingsModal must not bind redundant e.target === disableDialogRef.current onClick closer'
  );
});

test('Issue #35: App.tsx Escape handler guards defaultPrevented and open native dialogs', () => {
  const app = readRepoFile('src/App.tsx');
  assert.match(
    app,
    /e\.key\s*===\s*['"]Escape['"][\s\S]{0,160}e\.defaultPrevented/,
    'App.tsx Escape handler must check e.defaultPrevented'
  );
  assert.match(
    app,
    /e\.key\s*===\s*['"]Escape['"][\s\S]{0,160}dialog\[open\]/,
    'App.tsx Escape handler must guard document.querySelector("dialog[open]")'
  );
});

test('Issue #36: SettingsModal has zero hardcoded flomo shortcuts and flomoPlugin declares shortcuts dynamically', () => {
  const settings = readRepoFile('src/components/Settings/SettingsModal.tsx');
  const shortcutsMatch = settings.match(/const SHORTCUTS\s*=\s*\[[\s\S]*?\];/);
  assert.ok(shortcutsMatch, 'SettingsModal must define core SHORTCUTS');
  assert.doesNotMatch(
    shortcutsMatch[0],
    /flomo/i,
    'Core SHORTCUTS in SettingsModal must not hardcode flomo plugin shortcuts'
  );

  const flomoIndex = readRepoFile('src/plugins/flomo/index.tsx');
  assert.match(
    flomoIndex,
    /shortcuts\s*:\s*\[[\s\S]*?Ctrl \/ Cmd \+ Shift \+ F/,
    'flomoPlugin must declare its keyboard shortcut in LineryPlugin.shortcuts'
  );
});

test('Issue #37 (Plugins): plugin form controls and icon buttons provide accessible names', () => {
  const flomoSidebar = readRepoFile('src/plugins/flomo/FlomoSidebar.tsx');
  assert.match(flomoSidebar, /aria-label="搜索 flomo 卡片"/, 'FlomoSidebar search input must have aria-label');

  const flomoSettings = readRepoFile('src/plugins/flomo/FlomoPluginSettings.tsx');
  assert.match(flomoSettings, /<label\s+htmlFor=/, 'FlomoPluginSettings token input must have associated <label htmlFor>');

  const flomoEditor = readRepoFile('src/plugins/flomo/FlomoNoteEditor.tsx');
  assert.match(flomoEditor, /aria-label="flomo 卡片正文"/, 'FlomoNoteEditor textarea must have aria-label');
  assert.match(flomoEditor, /aria-label=\{`移除标签 \$\{tg\}`\}/, 'FlomoNoteEditor tag-remove button must have aria-label');

  const transcribeModal = readRepoFile('src/plugins/transcribe/TranscribeModal.tsx');
  assert.match(transcribeModal, /aria-label="转写结果文本"/, 'TranscribeModal result textarea must have aria-label');
});

test('Issue #38 & #39: copywriting avoids jargon and unifies terminology in App.tsx and TranscribeModal.tsx', () => {
  const app = readRepoFile('src/App.tsx');
  assert.doesNotMatch(app, /覆盖外部文件/, 'App.tsx must unify terminology to 覆盖外部文档');

  const transcribe = readRepoFile('src/plugins/transcribe/TranscribeModal.tsx');
  assert.match(transcribe, /语音识别包已就绪/, 'TranscribeModal must unify toast to 语音识别包已就绪');
  assert.doesNotMatch(transcribe, /本地语音模型与推理引擎已就绪/, 'TranscribeModal must not expose 推理引擎 jargon');
  assert.doesNotMatch(transcribe, /95Hz|防场噪误切分/, 'TranscribeModal must not expose audio engineering jargon');
});
