import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  clampBoxRect,
  clampTypingSpeed,
  computeDefaultBoxRect,
  DEFAULT_DIALOGUE_PREFS,
  deserializeBoxRect,
  deserializePrefs,
  DIALOGUE_MAX_HEIGHT,
  DIALOGUE_MAX_WIDTH,
  DIALOGUE_MIN_HEIGHT,
  DIALOGUE_MIN_WIDTH,
  formatDialogueForInsert,
  serializeBoxRect,
  serializePrefs,
} from '../src/plugins/dialogue/dialogueModel.ts';
import { getTypewriterTiming } from '../src/lib/revealAnimation.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const readRepoFile = (rel: string) => fs.readFileSync(path.join(repoRoot, rel), 'utf8');

test('dialogueModel: formatDialogueForInsert formats paragraph and blockquote cleanly', () => {
  assert.equal(
    formatDialogueForInsert('  进理发店就像一场没有律师的审讯  ', 'paragraph'),
    '\n进理发店就像一场没有律师的审讯\n\n'
  );
  assert.equal(
    formatDialogueForInsert('近视眼一摘眼镜\n直接变成开盲盒', 'blockquote'),
    '\n> 近视眼一摘眼镜\n> 直接变成开盲盒\n\n'
  );
  assert.equal(formatDialogueForInsert('   \n  ', 'paragraph'), '');
});

test('dialogueModel: clampBoxRect and computeDefaultBoxRect enforce min/max size and viewport bounds', () => {
  const viewport = { width: 1280, height: 800 };
  const def = computeDefaultBoxRect(viewport, { left: 244, width: 700, bottom: 772 });
  assert.ok(def.width >= DIALOGUE_MIN_WIDTH && def.width <= DIALOGUE_MAX_WIDTH);
  assert.ok(def.height >= DIALOGUE_MIN_HEIGHT && def.height <= DIALOGUE_MAX_HEIGHT);
  assert.ok(def.x >= 12 && def.x + def.width <= viewport.width - 12);
  assert.ok(def.y >= 46 && def.y + def.height <= viewport.height - 34);

  const clampedSmall = clampBoxRect({ x: -200, y: -50, width: 100, height: 40 }, viewport);
  assert.equal(clampedSmall.width, DIALOGUE_MIN_WIDTH);
  assert.equal(clampedSmall.height, DIALOGUE_MIN_HEIGHT);
  assert.equal(clampedSmall.x, 12);
  assert.equal(clampedSmall.y, 46);

  const clampedLarge = clampBoxRect({ x: 5000, y: 5000, width: 2000, height: 1000 }, viewport);
  assert.equal(clampedLarge.width, DIALOGUE_MAX_WIDTH);
  assert.equal(clampedLarge.height, DIALOGUE_MAX_HEIGHT);
  assert.ok(clampedLarge.x + clampedLarge.width <= viewport.width - 12);
  assert.ok(clampedLarge.y + clampedLarge.height <= viewport.height - 34);
});

test('dialogueModel: serialize/deserialize prefs, typingSpeed levels, and boxRect tolerate malformed input', () => {
  const prefs = deserializePrefs(
    serializePrefs({ sendKey: 'mod-enter', insertStyle: 'blockquote', typingSpeed: 4 })
  );
  assert.deepEqual(prefs, {
    sendKey: 'mod-enter',
    insertStyle: 'blockquote',
    typingSpeed: 4,
  });
  assert.deepEqual(deserializePrefs('invalid'), DEFAULT_DIALOGUE_PREFS);

  // Legacy animationEnabled compatibility
  assert.equal(deserializePrefs(JSON.stringify({ animationEnabled: false })).typingSpeed, 4);
  assert.equal(deserializePrefs(JSON.stringify({ animationEnabled: true })).typingSpeed, 2);
  assert.equal(clampTypingSpeed(3), 3);
  assert.equal(clampTypingSpeed(99), 2);

  // Speed timing table: 1 (slow) > 2 (medium) > 3 (fast), 4 -> null (instant)
  const t1 = getTypewriterTiming(1);
  const t2 = getTypewriterTiming(2);
  const t3 = getTypewriterTiming(3);
  const t4 = getTypewriterTiming(4);
  assert.ok(t1 && t2 && t3);
  assert.ok(t1.charMs > t2.charMs && t2.charMs > t3.charMs);
  assert.equal(t4, null);

  const rect = deserializeBoxRect(serializeBoxRect({ x: 320, y: 540, width: 480, height: 150 }));
  assert.deepEqual(rect, { x: 320, y: 540, width: 480, height: 150 });
  assert.equal(deserializeBoxRect('{bad'), null);
  assert.equal(deserializeBoxRect(JSON.stringify({ x: 10 })), null);
});

test('dialoguePlugin architecture & UI boundaries: isolation, draggable/resizable, IME safety, focus outline, and reduced-motion', () => {
  // Core purity: core files must never import src/plugins/dialogue directly
  for (const corePath of [
    'src/App.tsx',
    'src/components/Topbar.tsx',
    'src/components/Editor/EditorContainer.tsx',
    'src/components/Settings/SettingsModal.tsx',
  ]) {
    const code = readRepoFile(corePath);
    assert.doesNotMatch(
      code,
      /plugins\/dialogue/,
      `${corePath} must not import dialogue plugin directly`
    );
  }

  // Floating box checks: IME safety, drag & resize, a11y, zero text-white
  const box = readRepoFile('src/plugins/dialogue/DialogueFloatingBox.tsx');
  assert.match(box, /isComposing/, 'DialogueFloatingBox must guard Enter with isComposing');
  assert.match(box, /keyCode\s*===\s*229/, 'DialogueFloatingBox must include keyCode === 229 IME fallback');
  assert.match(box, /aria-label="对话输入框"/, 'DialogueFloatingBox textarea must have aria-label');
  assert.match(box, /beginMove/, 'DialogueFloatingBox must support drag-to-move');
  assert.match(box, /beginResize/, 'DialogueFloatingBox must support drag-to-resize');
  assert.match(box, /focusEditor:\s*false/, 'DialogueFloatingBox must preserve focus in composer after insert');
  assert.match(box, /scrollToInserted:\s*true/, 'DialogueFloatingBox must auto-scroll editor to inserted line');
  assert.match(box, /revealSpeedLevel:\s*prefs\.typingSpeed/, 'DialogueFloatingBox must pass typing speed level');
  assert.doesNotMatch(box, /key=\{recoilTick\}/, 'DialogueFloatingBox must never remount textarea on send');
  assert.doesNotMatch(box, /\btext-white\b/, 'DialogueFloatingBox must not hardcode text-white');
  assert.doesNotMatch(box, /入文/, 'DialogueFloatingBox must not use awkward term 入文');

  // Editors must fall back to end-of-document insertion, center-scroll, and play typewriter reveal
  const wysiwyg = readRepoFile('src/components/Editor/WysiwygEditor.tsx');
  assert.match(wysiwyg, /hasUserCursorRef/, 'WysiwygEditor must track whether user placed a cursor');
  assert.match(wysiwyg, /doc\.content\.size/, 'WysiwygEditor must append to end of doc when no cursor is active');
  assert.match(wysiwyg, /block:\s*'center'/, 'WysiwygEditor must center-scroll newly inserted line');
  assert.match(wysiwyg, /animateTypewriterReveal/, 'WysiwygEditor must animate character-by-character typing');

  const source = readRepoFile('src/components/Editor/SourceEditor.tsx');
  assert.match(source, /hasUserCursorRef/, 'SourceEditor must track whether user placed a cursor');
  assert.match(source, /y:\s*'center'/, 'SourceEditor must center-scroll newly inserted line');
  assert.match(source, /animateTypewriterReveal/, 'SourceEditor must animate character-by-character typing');

  const reveal = readRepoFile('src/lib/revealAnimation.ts');
  assert.match(reveal, /prefers-reduced-motion:\s*reduce/, 'revealAnimation must guard prefers-reduced-motion');
  assert.match(reveal, /ln-typing-hidden/, 'revealAnimation must use CSS Custom Highlight API for character typing');
  assert.doesNotMatch(reveal, /backgroundColor/, 'revealAnimation must not add selection highlight wash');

  // Plugin settings: concise 正文/引用 labels, 4-level speed slider, live preview, and --ink-secondary helper copy
  const settings = readRepoFile('src/plugins/dialogue/DialoguePluginSettings.tsx');
  assert.doesNotMatch(
    settings,
    /<p[^>]*--ink-muted/,
    'DialoguePluginSettings helper copy must use --ink-secondary'
  );
  assert.match(settings, /label:\s*'正文'/, 'DialoguePluginSettings must simplify format label to 正文');
  assert.match(settings, /label:\s*'引用'/, 'DialoguePluginSettings must simplify format label to 引用');
  assert.match(settings, /type="range"/, 'DialoguePluginSettings must provide a range slider for typing speed');
  assert.match(settings, /className="ln-range"/, 'DialoguePluginSettings must use Linery .ln-range slider');
  assert.match(settings, /效果预览/, 'DialoguePluginSettings must show live animated input preview');

  // Plugin index declares defaultEnabled: false, shortcuts, onDisable
  const index = readRepoFile('src/plugins/dialogue/index.tsx');
  assert.match(index, /defaultEnabled:\s*false/, 'dialoguePlugin must default to disabled');
  assert.match(index, /onDisable\s*:/, 'dialoguePlugin must implement onDisable');
  assert.match(index, /Ctrl \/ Cmd \+ Shift \+ D/, 'dialoguePlugin must declare shortcut');

  // CSS rules suppress inner :focus-visible outline and keep float-in under reduced-motion guard
  const css = readRepoFile('src/styles/theme.css');
  assert.match(css, /\.ln-dialogue-textarea/, 'theme.css must define .ln-dialogue-textarea');
  assert.match(
    css,
    /\.ln-dialogue-textarea:focus-visible\s*\{\s*outline:\s*none;/,
    'theme.css must suppress unlayered :focus-visible outline inside the dialogue composer container'
  );
  assert.match(css, /\.ln-dialogue-float-in/, 'theme.css must define floating entrance animation');
});
