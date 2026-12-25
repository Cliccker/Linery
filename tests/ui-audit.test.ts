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

function rgbToLab(c: RgbaColor): { L: number; a: number; b: number } {
  const toLinear = (v: number) => {
    const s = v / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  const r = toLinear(c.r);
  const g = toLinear(c.g);
  const b = toLinear(c.b);
  const x = (r * 0.4124564 + g * 0.3575761 + b * 0.1804375) / 0.95047;
  const y = (r * 0.2126729 + g * 0.7151522 + b * 0.072175) / 1.0;
  const z = (r * 0.0193339 + g * 0.119192 + b * 0.9503041) / 1.08883;
  const f = (v: number) => (v > 0.008856 ? Math.cbrt(v) : 7.787 * v + 16 / 116);
  return {
    L: 116 * f(y) - 16,
    a: 500 * (f(x) - f(y)),
    b: 200 * (f(y) - f(z)),
  };
}

function deltaE76(c1: RgbaColor, c2: RgbaColor): number {
  const l1 = rgbToLab(c1);
  const l2 = rgbToLab(c2);
  return Math.hypot(l1.L - l2.L, l1.a - l2.a, l1.b - l2.b);
}

function colorsEqual(a: RgbaColor, b: RgbaColor): boolean {
  return (
    Math.round(a.r) === Math.round(b.r) &&
    Math.round(a.g) === Math.round(b.g) &&
    Math.round(a.b) === Math.round(b.b) &&
    Math.abs(a.a - b.a) < 0.001
  );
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

function extractBlockByMarker(css: string, selectorRegex: RegExp): string {
  const match = selectorRegex.exec(css);
  if (!match) return '';
  const start = css.indexOf('{', match.index);
  if (start === -1) return '';
  let depth = 0;
  for (let i = start; i < css.length; i += 1) {
    if (css[i] === '{') depth += 1;
    else if (css[i] === '}') {
      depth -= 1;
      if (depth === 0) return css.slice(start + 1, i);
    }
  }
  return '';
}

test('Issue #27: theme.css and skins.css semantic color pairs satisfy WCAG AA (>= 4.50:1) across all skins in light and dark modes', () => {
  const baseCss = readRepoFile('src/styles/theme.css');
  const skinsCss = readRepoFile('src/styles/skins.css');

  const paperTokens = parseLightDarkTokens(extractBlockByMarker(baseCss, /:root\s*\{/));
  const skinTokenMaps: Record<string, Record<string, { light: RgbaColor; dark: RgbaColor }>> = {
    paper: paperTokens,
    studio: {
      ...paperTokens,
      ...parseLightDarkTokens(
        extractBlockByMarker(skinsCss, /:root\[data-skin="studio"\]\s*\{/)
      ),
    },
    editorial: {
      ...paperTokens,
      ...parseLightDarkTokens(
        extractBlockByMarker(skinsCss, /:root\[data-skin="editorial"\]\s*\{/)
      ),
    },
  };

  const resolveToken = (
    tokens: Record<string, { light: RgbaColor; dark: RgbaColor }>,
    name: string,
    mode: 'light' | 'dark'
  ): RgbaColor | undefined => {
    if (tokens[name]?.[mode]) return tokens[name][mode];
    if (name === '--ink-active') return tokens['--ink-primary']?.[mode];
    if (name === '--tree-active-bg') return tokens['--bg-active']?.[mode];
    return undefined;
  };

  const checkPair = (
    skinId: string,
    tokens: Record<string, { light: RgbaColor; dark: RgbaColor }>,
    mode: 'light' | 'dark',
    fgName: string,
    bgName: string,
    overlayName?: string
  ) => {
    const fg = resolveToken(tokens, fgName, mode);
    const baseBg = resolveToken(tokens, bgName, mode);
    assert.ok(fg, `[${skinId}] Missing token ${fgName}`);
    assert.ok(baseBg, `[${skinId}] Missing token ${bgName}`);
    const bg = overlayName
      ? compositeOver(tokens[overlayName][mode], baseBg)
      : baseBg;
    const ratio = contrastRatio(fg, bg);
    const label = overlayName
      ? `[${skinId}/${mode}] ${fgName} on ${overlayName} over ${bgName}`
      : `[${skinId}/${mode}] ${fgName} on ${bgName}`;
    assert.ok(
      ratio >= 4.5,
      `${label} contrast ratio ${ratio.toFixed(2)}:1 is below WCAG AA 4.50:1`
    );
  };

  for (const [skinId, tokens] of Object.entries(skinTokenMaps)) {
    for (const mode of ['light', 'dark'] as const) {
      for (const surface of ['--bg-canvas', '--bg-sidebar', '--bg-elevated', '--bg-subtle']) {
        checkPair(skinId, tokens, mode, '--ink-secondary', surface);
      }
      for (const surface of ['--bg-canvas', '--bg-sidebar', '--bg-elevated']) {
        checkPair(skinId, tokens, mode, '--sage', surface);
        checkPair(skinId, tokens, mode, '--amber', surface);
      }
      // Neutral active/hover surface must stay readable with --ink-primary across every skin
      checkPair(skinId, tokens, mode, '--ink-primary', '--bg-active');
      // Active tree/nav row (may invert in Editorial or float in Studio)
      checkPair(skinId, tokens, mode, '--ink-active', '--tree-active-bg');
      checkPair(skinId, tokens, mode, '--danger', '--bg-elevated', '--danger-soft');
      checkPair(skinId, tokens, mode, '--accent', '--bg-elevated', '--accent-soft');
      checkPair(skinId, tokens, mode, '--on-accent', '--accent');
      checkPair(skinId, tokens, mode, '--on-danger', '--danger');

      // Accent must stay perceptually distinct from body ink (Delta-E >= 20)
      const accentColor = tokens['--accent']?.[mode];
      const inkColor = tokens['--ink-primary']?.[mode];
      assert.ok(accentColor && inkColor, `[${skinId}/${mode}] Missing --accent or --ink-primary`);
      const de = deltaE76(accentColor, inkColor);
      assert.ok(
        de >= 20,
        `[${skinId}/${mode}] ΔE(--accent, --ink-primary) = ${de.toFixed(1)} is below 20`
      );
    }

    // Light mode surface hierarchy: elevated/subtle/active must not collapse into canvas
    const lightCanvas = tokens['--bg-canvas'].light;
    const lightElevated = tokens['--bg-elevated'].light;
    const lightSubtle = tokens['--bg-subtle'].light;
    const lightActive = tokens['--bg-active'].light;
    assert.ok(
      !colorsEqual(lightElevated, lightCanvas) || !colorsEqual(lightSubtle, lightCanvas),
      `[${skinId}/light] --bg-elevated and --bg-subtle must not both collapse into --bg-canvas`
    );
    assert.ok(
      !colorsEqual(lightActive, lightCanvas),
      `[${skinId}/light] --bg-active must be visually distinct from --bg-canvas`
    );
  }

  // Studio light mode canvas must stay soft off-white (distinct from #FFFFFF elevated surfaces)
  const studioLightCanvas = skinTokenMaps.studio['--bg-canvas'].light;
  assert.ok(
    !colorsEqual(studioLightCanvas, { r: 255, g: 255, b: 255, a: 1 }),
    '[studio/light] --bg-canvas must not be pure #FFFFFF glare'
  );
  assert.ok(
    !colorsEqual(studioLightCanvas, skinTokenMaps.studio['--bg-elevated'].light),
    '[studio/light] --bg-elevated must be distinct from --bg-canvas'
  );
});

test('Multi-skin architecture: FOUC guard, state persistence, and UI entry points stay wired consistently', () => {
  const indexHtml = readRepoFile('index.html');
  assert.match(indexHtml, /localStorage\.getItem\(['"]linery-skin['"]\)/, 'index.html must hydrate linery-skin synchronously');
  assert.match(indexHtml, /html\[data-skin="studio"\]/, 'index.html must define studio FOUC background');
  assert.match(indexHtml, /html\[data-skin="editorial"\]/, 'index.html must define editorial FOUC background');

  const skinsLib = readRepoFile('src/lib/skins.ts');
  for (const id of ['paper', 'studio', 'editorial']) {
    assert.match(skinsLib, new RegExp(`id:\\s*['"]${id}['"]`), `skins.ts must register skin ${id}`);
  }

  const appSrc = readRepoFile('src/App.tsx');
  assert.match(appSrc, /SKIN_SETTING_KEY/, 'App.tsx bootstrap must hydrate persisted skin setting');
  assert.match(appSrc, /data-focus=/, 'App.tsx must expose data-focus for inset canvas zeroing in focus mode');

  const topbarSrc = readRepoFile('src/components/Topbar.tsx');
  assert.match(topbarSrc, /界面皮肤/, 'Topbar view menu must expose 界面皮肤 section');
  assert.match(topbarSrc, /SKIN_DEFINITIONS/, 'Topbar view menu must render options from SKIN_DEFINITIONS');

  const settingsSrc = readRepoFile('src/components/Settings/SettingsModal.tsx');
  assert.match(settingsSrc, /role="radiogroup"[\s\S]{0,80}aria-label="界面皮肤"/, 'SettingsModal must provide accessible skin radiogroup');
  assert.match(settingsSrc, /SKIN_DEFINITIONS/, 'SettingsModal must render preview cards from SKIN_DEFINITIONS');
  assert.match(
    settingsSrc,
    /role="radiogroup"[\s\S]{0,1400}tabIndex=\{selected \? 0 : -1\}/,
    'SettingsModal skin radiogroup must implement roving tabIndex'
  );
  assert.match(
    settingsSrc,
    /skinOptionRefs\.current\[nextIdx\]\?\.focus\(\)/,
    'SettingsModal skin radiogroup must move DOM focus on keyboard navigation'
  );
  assert.match(
    settingsSrc,
    /e\.key === 'Home'[\s\S]{0,160}e\.key === 'End'/,
    'SettingsModal skin radiogroup must support Home and End keys'
  );
});

test('Multi-skin QA gates: focus mode shell, Milkdown polish, focus rings, forced-colors, and readable copy', () => {
  const themeCss = readRepoFile('src/styles/theme.css');
  const skinsCss = readRepoFile('src/styles/skins.css');
  const quickSwitcher = readRepoFile('src/components/QuickSwitcher.tsx');
  const settingsSrc = readRepoFile('src/components/Settings/SettingsModal.tsx');
  const releaseNotes = readRepoFile('src/components/Update/ReleaseNotesMarkdown.tsx');

  // Focus mode must align --bg-shell with --bg-canvas to avoid top/bottom bands
  const focusBlock = extractBlockByMarker(themeCss, /\[data-focus="true"\]\s*\{/);
  assert.match(
    focusBlock,
    /--bg-shell:\s*var\(--bg-canvas\);/,
    '[data-focus="true"] must reset --bg-shell to var(--bg-canvas)'
  );

  // Studio & Editorial must not hardcode Tailwind blue focus ring; QuickSwitcher & CodeMirror align with --focus-ring-color
  assert.doesNotMatch(
    skinsCss,
    /59,\s*130,\s*246/,
    'skins.css must not hardcode Tailwind blue focus ring'
  );
  assert.match(
    quickSwitcher,
    /focus-within:ring-\[var\(--focus-ring-color\)\]/,
    'QuickSwitcher must use --focus-ring-color'
  );
  assert.match(
    themeCss,
    /\.cm-textfield:focus[\s\S]{0,180}var\(--focus-ring-color\)/,
    'CodeMirror .cm-textfield:focus must use --focus-ring-color'
  );

  // CodeMirror active line and text selection must be decoupled
  assert.match(
    themeCss,
    /\.ln-source-host\s+\.cm-activeLine\s*\{[^}]*var\(--editor-active-line-bg\)/,
    'CodeMirror .cm-activeLine must use --editor-active-line-bg'
  );
  assert.match(
    themeCss,
    /\.ln-source-host\s+\.cm-selectionBackground[\s\S]{0,120}var\(--selection-bg\)/,
    'CodeMirror selection must use --selection-bg'
  );

  // Milkdown outline, code block, table border, hr, blockquote::before, and :focus-visible
  assert.doesNotMatch(
    themeCss,
    /--crepe-color-outline:\s*var\(--border-strong\)/,
    '--crepe-color-outline must not be bound to low-contrast --border-strong'
  );
  assert.match(
    themeCss,
    /--crepe-color-outline:\s*var\(--ink-secondary\)/,
    '--crepe-color-outline must bind to --ink-secondary'
  );
  assert.match(
    themeCss,
    /\.ln-wysiwyg-host\s+\.milkdown\s+\.milkdown-code-block\s*\{[^}]*background:\s*var\(--bg-subtle\)/,
    'Milkdown code block must explicitly set background: var(--bg-subtle)'
  );
  assert.match(
    themeCss,
    /\.ln-wysiwyg-host\s+\.milkdown\s+\.milkdown-table-block\s+th[\s\S]{0,120}border-color:\s*var\(--border-strong\)/,
    'Milkdown table cells must explicitly set border-color: var(--border-strong)'
  );
  assert.match(
    themeCss,
    /\.ln-wysiwyg-host\s+\.milkdown\s+\.ProseMirror\s+hr\s*\{[^}]*background-color:\s*var\(--border-strong\)/,
    'Milkdown hr must explicitly set background-color: var(--border-strong)'
  );
  assert.match(
    themeCss,
    /\.ln-wysiwyg-host\s+\.milkdown\s+\.ProseMirror\s+blockquote::before\s*\{[^}]*content:\s*none/,
    'Milkdown blockquote::before must be cleared to prevent double vertical bars'
  );
  assert.match(
    themeCss,
    /\.ln-wysiwyg-host\s+\.milkdown\s+\.ProseMirror\s+blockquote\s*>\s*p:last-child\s*\{[^}]*margin-bottom:\s*0/,
    'Milkdown blockquote last paragraph must zero margin-bottom'
  );
  assert.match(
    themeCss,
    /\.ln-wysiwyg-host\s+\.milkdown\s+:where\([^)]*\):focus-visible\s*\{[^}]*outline:\s*2px\s+solid\s+var\(--accent\)/,
    'Milkdown interactive controls must restore :focus-visible outline'
  );

  // Forced-colors high contrast completeness
  const forcedBlock = extractBlockByMarker(themeCss, /@media\s*\(forced-colors:\s*active\)\s*\{/);
  assert.match(forcedBlock, /\.ln-tree-item-active/, 'forced-colors must style .ln-tree-item-active');
  assert.match(forcedBlock, /\.ln-switch-thumb/, 'forced-colors must style .ln-switch-thumb');
  assert.match(forcedBlock, /input\[type="range"\]\.ln-range/, 'forced-colors must restore native .ln-range');
  assert.match(forcedBlock, /progress\.ln-progress/, 'forced-colors must restore native .ln-progress');
  assert.match(forcedBlock, /\.ln-scroll\s*\{[^}]*scrollbar-color:\s*auto/, 'forced-colors must restore .ln-scroll scrollbar-color: auto');

  // Readable informational copy must use --ink-secondary rather than --ink-muted
  assert.doesNotMatch(
    settingsSrc,
    /--ink-muted[^>]*>\s*启用右上角开关后/,
    'SettingsModal disabled plugin description must not use --ink-muted'
  );
  assert.doesNotMatch(
    settingsSrc,
    /--ink-muted[^>]*>\s*\{localInfo \? localInfo\.summary/,
    'SettingsModal local data summary must not use --ink-muted'
  );
  assert.doesNotMatch(
    releaseNotes,
    /<blockquote[^>]*--ink-muted/,
    'ReleaseNotesMarkdown blockquote must not use --ink-muted'
  );
  assert.doesNotMatch(
    releaseNotes,
    /<p[^>]*--ink-muted/,
    'ReleaseNotesMarkdown paragraph must not use --ink-muted'
  );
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
