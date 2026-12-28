import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  clampBoxRect,
  clampTypingSpeed,
  computeDefaultBoxRect,
  computeResizedBoxRect,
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
import {
  animateTypewriterReveal,
  getTypewriterTiming,
} from '../src/lib/revealAnimation.ts';
import {
  buildWysiwygInsertTransaction,
  collectInsertedTextSpans,
  computeSourceMarkdownInsert,
} from '../src/lib/editorInsert.ts';
import { Schema } from '@milkdown/kit/prose/model';
import { EditorState, TextSelection } from '@milkdown/kit/prose/state';
import { EditorState as CmEditorState } from '@codemirror/state';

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
  assert.match(box, /aria-label="对话输入框"/, 'DialogueFloatingBox section must have aria-label="对话输入框"');
  assert.match(box, /aria-label="对话输入内容"/, 'DialogueFloatingBox textarea must have distinct aria-label="对话输入内容"');
  assert.match(box, /beginMove/, 'DialogueFloatingBox must support drag-to-move');
  assert.match(box, /beginResize/, 'DialogueFloatingBox must support drag-to-resize');
  assert.match(box, /focusEditor:\s*false/, 'DialogueFloatingBox must preserve focus in composer after insert');
  assert.match(box, /scrollToInserted:\s*true/, 'DialogueFloatingBox must auto-scroll editor to inserted line');
  assert.match(box, /revealSpeedLevel:\s*prefs\.typingSpeed/, 'DialogueFloatingBox must pass typing speed level');
  assert.doesNotMatch(box, /key=\{recoilTick\}/, 'DialogueFloatingBox must never remount textarea on send');
  assert.doesNotMatch(box, /\btext-white\b/, 'DialogueFloatingBox must not hardcode text-white');
  assert.doesNotMatch(box, /入文/, 'DialogueFloatingBox must not use awkward term 入文');

  // Issue #63: IME guard must execute BEFORE Escape closeBox() and BEFORE e.preventDefault()
  const keydownBlock = box.match(/const handleComposerKeyDown[\s\S]*?^\s{2}\};/m)?.[0] ?? '';
  assert.ok(keydownBlock, 'DialogueFloatingBox must define handleComposerKeyDown');
  const imeIdx = keydownBlock.indexOf('isComposing');
  const escapeIdx = keydownBlock.indexOf("e.key === 'Escape'");
  const preventIdx = keydownBlock.indexOf('e.preventDefault()');
  assert.ok(imeIdx > -1 && imeIdx < escapeIdx, 'IME guard must precede Escape handling');
  assert.ok(imeIdx < preventIdx, 'IME guard must precede any e.preventDefault() call');
  assert.match(box, /onCompositionStart/, 'DialogueFloatingBox textarea must track onCompositionStart');
  assert.match(box, /onCompositionEnd/, 'DialogueFloatingBox textarea must track onCompositionEnd');

  // Issue #65: Memoized callbacks in App.tsx and ref-held getEditorDropRect + drag guard in DialogueFloatingBox
  const appCode = readRepoFile('src/App.tsx');
  assert.match(
    appCode,
    /const getEditorDropRect = useCallback\(/,
    'App.tsx must memoize getEditorDropRect with useCallback'
  );
  assert.match(
    appCode,
    /const handleInsertMarkdown = useCallback\(/,
    'App.tsx must memoize handleInsertMarkdown with useCallback'
  );
  assert.match(
    box,
    /getEditorDropRectRef\.current = getEditorDropRect/,
    'DialogueFloatingBox must store getEditorDropRect in a ref'
  );
  assert.match(
    box,
    /if \(!open \|\| interactionRef\.current !== null\) return;/,
    'DialogueFloatingBox must skip syncing liveRect while dragging or resizing'
  );

  // Issue #70: Keep .ln-dialogue-float-in steady and guard header double-click against buttons
  assert.match(
    box,
    /ln-dialogue-box ln-dialogue-float-in/,
    'DialogueFloatingBox must keep .ln-dialogue-float-in steady rather than toggling on isInteracting'
  );
  assert.match(
    box,
    /handleHeaderDoubleClick[\s\S]{0,160}\.closest\('button'\)/,
    'DialogueFloatingBox header onDoubleClick must ignore clicks on header buttons'
  );

  // Issue #71: Outer container provides visible paper-and-ink focus ring
  const css = readRepoFile('src/styles/theme.css');
  assert.match(
    css,
    /\.ln-dialogue-box:has\(\.ln-dialogue-textarea:focus-visible\)/,
    'theme.css must style outer .ln-dialogue-box when .ln-dialogue-textarea is focus-visible'
  );
  assert.match(
    css,
    /\.ln-dialogue-box:focus-within/,
    'theme.css must provide :focus-within fallback on .ln-dialogue-box'
  );

  // Issue #72 & #76 & #77: Unified dialogue naming, concise formal copy, and complete shortcut hints
  const settings = readRepoFile('src/plugins/dialogue/DialoguePluginSettings.tsx');
  const index = readRepoFile('src/plugins/dialogue/index.tsx');
  const model = readRepoFile('src/plugins/dialogue/dialogueModel.ts');
  for (const [label, src] of [
    ['DialogueFloatingBox.tsx', box],
    ['DialoguePluginSettings.tsx', settings],
    ['dialogue/index.tsx', index],
  ]) {
    assert.doesNotMatch(src, /悬浮对话框|对话框/, `${label} must use 对话输入框 instead of 对话框/悬浮对话框`);
    assert.doesNotMatch(src, /像聊天一样说出来|发送进正文/, `${label} must avoid colloquialisms and inconsistent verbs`);
  }
  assert.match(box, /收起对话输入框/, 'Close button must say 收起对话输入框');
  assert.match(box, /Ctrl\+Enter 发送 · Enter 换行/, 'mod-enter mode footer must also hint Enter 换行');
  assert.doesNotMatch(model, /自然口语|落入正文/, 'dialogueModel speed descriptions must use formal unified copy');
  assert.doesNotMatch(settings, /启用插件后/, 'DialoguePluginSettings enabled-only footer must not say 启用插件后');

  // Editors must fall back to end-of-document insertion, center-scroll, and play typewriter reveal
  const wysiwyg = readRepoFile('src/components/Editor/WysiwygEditor.tsx');
  assert.match(wysiwyg, /hasUserCursorRef/, 'WysiwygEditor must track whether user placed a cursor');
  assert.match(wysiwyg, /doc\.content\.size/, 'WysiwygEditor must append to end of doc when no cursor is active');
  assert.match(wysiwyg, /block:\s*'center'/, 'WysiwygEditor must center-scroll newly inserted line');
  assert.match(wysiwyg, /animateTypewriterReveal/, 'WysiwygEditor must animate character-by-character typing');
  assert.match(wysiwyg, /revealCleanupRef/, 'WysiwygEditor must store and invoke reveal cleanup');
  assert.match(wysiwyg, /clipContainer:\s*containerRef\.current/, 'WysiwygEditor must pass scroll container to clip caret');

  const source = readRepoFile('src/components/Editor/SourceEditor.tsx');
  assert.match(source, /hasUserCursorRef/, 'SourceEditor must track whether user placed a cursor');
  assert.match(source, /y:\s*'center'/, 'SourceEditor must center-scroll newly inserted line');
  assert.match(source, /animateTypewriterReveal/, 'SourceEditor must animate character-by-character typing');
  assert.match(source, /revealCleanupRef/, 'SourceEditor must store and invoke reveal cleanup');
  assert.match(source, /revealRafRef/, 'SourceEditor must cancel pending reveal rAF on next insert and unmount');
  assert.match(source, /clipContainer:\s*currentView\.scrollDOM/, 'SourceEditor must pass scrollDOM to clip caret');

  const reveal = readRepoFile('src/lib/revealAnimation.ts');
  assert.match(reveal, /prefers-reduced-motion:\s*reduce/, 'revealAnimation must guard prefers-reduced-motion');
  assert.match(reveal, /ln-typing-hidden/, 'revealAnimation must use CSS Custom Highlight API for character typing');
  assert.doesNotMatch(reveal, /backgroundColor/, 'revealAnimation must not add selection highlight wash');

  // Plugin settings: concise 正文/引用 labels, 4-level speed slider, live preview, and --ink-secondary helper copy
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
  assert.match(index, /defaultEnabled:\s*false/, 'dialoguePlugin must default to disabled');
  assert.match(index, /onDisable\s*:/, 'dialoguePlugin must implement onDisable');
  assert.match(index, /Ctrl \/ Cmd \+ Shift \+ D/, 'dialoguePlugin must declare shortcut');

  // CSS rules suppress inner :focus-visible outline and keep float-in under reduced-motion guard
  assert.match(css, /\.ln-dialogue-textarea/, 'theme.css must define .ln-dialogue-textarea');
  assert.match(
    css,
    /\.ln-dialogue-textarea:focus-visible\s*\{\s*outline:\s*none;/,
    'theme.css must suppress unlayered :focus-visible outline inside the dialogue composer container'
  );
  assert.match(css, /\.ln-dialogue-float-in/, 'theme.css must define floating entrance animation');
});

test('Issue #68: computeResizedBoxRect anchors opposite edge with zero drift across all directions', () => {
  const vp = { width: 1280, height: 800, topInset: 46, bottomInset: 34, sideInset: 12 };

  // 2A: West past MAX_WIDTH
  const originA = { x: 600, y: 500, width: 460, height: 136 };
  const resA = computeResizedBoxRect(originA, 'w', -500, 0, vp);
  assert.equal(resA.width, DIALOGUE_MAX_WIDTH);
  assert.equal(resA.x + resA.width, originA.x + originA.width, 'Right edge must stay anchored');

  // 2B: North past MAX_HEIGHT
  const resB = computeResizedBoxRect(originA, 'n', 0, -400, vp);
  assert.equal(resB.height, DIALOGUE_MAX_HEIGHT);
  assert.equal(resB.y + resB.height, originA.y + originA.height, 'Bottom edge must stay anchored');

  // 2C: West past left viewport inset
  const originC = { x: 200, y: 500, width: 460, height: 136 };
  const resC = computeResizedBoxRect(originC, 'w', -300, 0, vp);
  assert.equal(resC.x, 12);
  assert.equal(resC.x + resC.width, originC.x + originC.width, 'Right edge must not expand when hitting left inset');

  // 2D: North past top viewport inset
  const originD = { x: 600, y: 120, width: 460, height: 136 };
  const resD = computeResizedBoxRect(originD, 'n', 0, -200, vp);
  assert.equal(resD.y, 46);
  assert.equal(resD.y + resD.height, originD.y + originD.height, 'Bottom edge must not expand when hitting top inset');

  // NW corner hitting both limits simultaneously
  const resNW = computeResizedBoxRect(originC, 'nw', -400, -600, vp);
  assert.equal(resNW.x + resNW.width, originC.x + originC.width);
  assert.equal(resNW.y + resNW.height, originC.y + originC.height);

  // Shrinking past minimum from west/north keeps opposite edges anchored
  const resShrink = computeResizedBoxRect(originA, 'nw', 500, 500, vp);
  assert.equal(resShrink.width, DIALOGUE_MIN_WIDTH);
  assert.equal(resShrink.height, DIALOGUE_MIN_HEIGHT);
  assert.equal(resShrink.x + resShrink.width, originA.x + originA.width);
  assert.equal(resShrink.y + resShrink.height, originA.y + originA.height);

  // East/South hitting right/bottom viewport edges keep left/top anchored
  const originES = { x: 700, y: 500, width: 460, height: 136 };
  const resSE = computeResizedBoxRect(originES, 'se', 500, 500, vp);
  assert.equal(resSE.x, originES.x);
  assert.equal(resSE.y, originES.y);
  assert.ok(resSE.x + resSE.width <= vp.width - 12);
  assert.ok(resSE.y + resSE.height <= vp.height - 34);
});

const testSchema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    paragraph: { content: 'inline*', group: 'block' },
    blockquote: { content: 'block+', group: 'block' },
    bullet_list: { content: 'list_item+', group: 'block' },
    list_item: { content: 'paragraph block*' },
    text: { group: 'inline' },
  },
});

function makeDoc(...blocks: ReturnType<typeof testSchema.node>[]) {
  return testSchema.node('doc', null, blocks);
}
const p = (text?: string) =>
  testSchema.node('paragraph', null, text ? [testSchema.text(text)] : []);
const bq = (...blocks: ReturnType<typeof testSchema.node>[]) =>
  testSchema.node('blockquote', null, blocks);
const ul = (...items: ReturnType<typeof testSchema.node>[]) =>
  testSchema.node('bullet_list', null, items);
const li = (...blocks: ReturnType<typeof testSchema.node>[]) =>
  testSchema.node('list_item', null, blocks);

test('Issue #62: WYSIWYG consecutive blockquote inserts never nest and switching back to paragraph exits blockquote', () => {
  let state = EditorState.create({ schema: testSchema, doc: makeDoc(p('开头段落')) });

  // Quote 1 (no cursor yet -> append)
  const r1 = buildWysiwygInsertTransaction(state, makeDoc(bq(p('引用一'))), false);
  state = state.apply(r1.tr);
  assert.equal(state.doc.childCount, 2);
  assert.equal(state.doc.child(1).type.name, 'blockquote');

  // Quote 2 (cursor now inside blockquote 1 -> must insert sibling blockquote, NOT nest)
  const r2 = buildWysiwygInsertTransaction(state, makeDoc(bq(p('引用二'))), true);
  state = state.apply(r2.tr);
  assert.equal(state.doc.childCount, 3);
  assert.equal(state.doc.child(1).type.name, 'blockquote');
  assert.equal(state.doc.child(1).childCount, 1);
  assert.equal(state.doc.child(2).type.name, 'blockquote');
  assert.equal(state.doc.child(2).textContent, '引用二');

  // Quote 3 -> 3 sibling blockquotes
  const r3 = buildWysiwygInsertTransaction(state, makeDoc(bq(p('引用三'))), true);
  state = state.apply(r3.tr);
  assert.equal(state.doc.childCount, 4);
  assert.equal(state.doc.child(3).type.name, 'blockquote');
  assert.equal(state.doc.child(3).textContent, '引用三');

  // Switch back to normal paragraph -> must appear AFTER blockquote 3 as top-level paragraph
  const r4 = buildWysiwygInsertTransaction(state, makeDoc(p('普通正文')), true);
  state = state.apply(r4.tr);
  assert.equal(state.doc.childCount, 5);
  assert.equal(state.doc.child(3).type.name, 'blockquote');
  assert.equal(state.doc.child(3).childCount, 1);
  assert.equal(state.doc.child(4).type.name, 'paragraph');
  assert.equal(state.doc.child(4).textContent, '普通正文');

  // Empty lone blockquote replaced with blockquote must not nest
  const emptyQuoteDoc = makeDoc(bq(p()));
  const emptyQuoteState = EditorState.create({
    schema: testSchema,
    doc: emptyQuoteDoc,
    selection: TextSelection.create(emptyQuoteDoc, 2),
  });
  const rEmpty = buildWysiwygInsertTransaction(emptyQuoteState, makeDoc(bq(p('不嵌套'))), true);
  const nextEmpty = emptyQuoteState.apply(rEmpty.tr);
  assert.equal(nextEmpty.doc.childCount, 1);
  assert.equal(nextEmpty.doc.child(0).type.name, 'blockquote');
  assert.equal(nextEmpty.doc.child(0).child(0).type.name, 'paragraph');
  assert.equal(nextEmpty.doc.child(0).textContent, '不嵌套');
});

test('Issue #67: WYSIWYG reveal spans target ONLY newly inserted text in mid-paragraph and list inserts', () => {
  // Mid-paragraph insert
  const midDoc = makeDoc(p('已有很长的前文内容，光标放在这里继续写后面'));
  const cursorPos = 1 + '已有很长的前文内容，'.length;
  const midState = EditorState.create({
    schema: testSchema,
    doc: midDoc,
    selection: TextSelection.create(midDoc, cursorPos),
  });
  const midRes = buildWysiwygInsertTransaction(midState, makeDoc(p('新插入句')), true);
  const midAfter = midState.apply(midRes.tr);
  const midSpans = collectInsertedTextSpans(midAfter.doc, midRes.insertedFrom, midRes.insertedTo);
  assert.deepEqual(
    midSpans.map((s) => s.text),
    ['新插入句'],
    'Mid-paragraph insert must reveal only the newly inserted text, never existing prefix or suffix'
  );

  // Inside existing bullet list
  const listDoc = makeDoc(ul(li(p('第一条已有列表项')), li(p('第二条已有列表项'))));
  const listEndPos = listDoc.content.size - 3; // end of second list item's paragraph
  const listState = EditorState.create({
    schema: testSchema,
    doc: listDoc,
    selection: TextSelection.create(listDoc, listEndPos),
  });
  const listRes = buildWysiwygInsertTransaction(listState, makeDoc(p('新句子')), true);
  const listAfter = listState.apply(listRes.tr);
  const listSpans = collectInsertedTextSpans(
    listAfter.doc,
    listRes.insertedFrom,
    listRes.insertedTo
  );
  assert.deepEqual(
    listSpans.map((s) => s.text),
    ['新句子'],
    'List insert must reveal only the newly inserted text, never existing list items'
  );
});

test('Issue #66: SourceEditor Markdown block insertion normalizes spacing across consecutive, line-end, blockquote, mid-para, and empty docs', () => {
  const applyCm = (state: CmEditorState, md: string, useCursor: boolean) => {
    const plan = computeSourceMarkdownInsert(
      state.doc.toString(),
      state.selection.main,
      md,
      useCursor
    );
    assert.ok(plan);
    return state.update({
      changes: { from: plan.from, to: plan.to, insert: plan.insert },
      selection: { anchor: plan.anchor },
    }).state;
  };

  // 1A: Consecutive sends (no cursor -> cursor -> cursor) never produce \n\n\n
  let s1 = CmEditorState.create({ doc: '# 标题\n\n第一段' });
  s1 = applyCm(s1, formatDialogueForInsert('第一句', 'paragraph'), false);
  s1 = applyCm(s1, formatDialogueForInsert('第二句', 'paragraph'), true);
  s1 = applyCm(s1, formatDialogueForInsert('第三句', 'paragraph'), true);
  assert.equal(s1.doc.toString(), '# 标题\n\n第一段\n\n第一句\n\n第二句\n\n第三句\n');

  // 1B: Cursor at end of existing line separates with \n\n (no single-newline merge)
  const doc1B = '# 标题\n\n第一段';
  let s1B = CmEditorState.create({ doc: doc1B, selection: { anchor: doc1B.length } });
  s1B = applyCm(s1B, formatDialogueForInsert('第二段', 'paragraph'), true);
  assert.equal(s1B.doc.toString(), '# 标题\n\n第一段\n\n第二段\n');

  // 1C: Cursor at end of blockquote separates with \n\n (no lazy blockquote continuation)
  const doc1C = '> 引用一';
  let s1C = CmEditorState.create({ doc: doc1C, selection: { anchor: doc1C.length } });
  s1C = applyCm(s1C, formatDialogueForInsert('普通正文', 'paragraph'), true);
  assert.equal(s1C.doc.toString(), '> 引用一\n\n普通正文\n');

  // 1D: Empty document with cursor produces no leading blank line
  let s1D = CmEditorState.create({ doc: '', selection: { anchor: 0 } });
  s1D = applyCm(s1D, formatDialogueForInsert('你好', 'paragraph'), true);
  assert.equal(s1D.doc.toString(), '你好\n');

  // 1E: Cursor in middle of paragraph splits cleanly on both sides and handles consecutive inserts
  const doc1E = '前文后文';
  let s1E = CmEditorState.create({ doc: doc1E, selection: { anchor: 2 } });
  s1E = applyCm(s1E, formatDialogueForInsert('第一句', 'paragraph'), true);
  assert.equal(s1E.doc.toString(), '前文\n\n第一句\n\n后文');
  s1E = applyCm(s1E, formatDialogueForInsert('第二句', 'paragraph'), true);
  assert.equal(s1E.doc.toString(), '前文\n\n第一句\n\n第二句\n\n后文');
});

test('Issue #69: animateTypewriterReveal cleanup releases caret/ranges/rAF and clips caret against scroll container', () => {
  // Minimal mock DOM environment to run real animateTypewriterReveal logic offline
  const bodyChildren: Array<{ className: string; style: Record<string, string>; remove: () => void; setAttribute: () => void }> = [];
  const highlightsMap = new Map<string, Set<unknown>>();
  const rafMap = new Map<number, FrameRequestCallback>();
  let nextRafId = 1;
  let caretClientTop = 120;
  const scrollListeners = new Set<() => void>();

  const prevWindow = (globalThis as Record<string, unknown>).window;
  const prevDocument = (globalThis as Record<string, unknown>).document;
  const prevCSS = (globalThis as Record<string, unknown>).CSS;

  try {
    (globalThis as Record<string, unknown>).window = {
      matchMedia: () => ({ matches: false }),
      Highlight: Set,
      requestAnimationFrame: (cb: FrameRequestCallback) => {
        const id = nextRafId++;
        rafMap.set(id, cb);
        return id;
      },
      cancelAnimationFrame: (id: number) => {
        rafMap.delete(id);
      },
    };
    (globalThis as Record<string, unknown>).CSS = {
      highlights: highlightsMap,
    };
    (globalThis as Record<string, unknown>).document = {
      body: {
        appendChild: (el: (typeof bodyChildren)[number]) => {
          bodyChildren.push(el);
        },
      },
      createElement: () => {
        const el = {
          className: '',
          style: {} as Record<string, string>,
          setAttribute: () => {},
          remove: () => {
            const idx = bodyChildren.indexOf(el);
            if (idx >= 0) bodyChildren.splice(idx, 1);
          },
        };
        return el;
      },
      createRange: () => ({
        startNode: null as unknown,
        startOffset: 0,
        endNode: null as unknown,
        endOffset: 0,
        setStart(n: unknown, o: number) {
          this.startNode = n;
          this.startOffset = o;
        },
        setEnd(n: unknown, o: number) {
          this.endNode = n;
          this.endOffset = o;
        },
        getClientRects: () => [{ left: 100, top: caretClientTop, height: 22 }],
      }),
    };

    const textNode = { nodeType: 3, data: 'hello world', isConnected: true } as unknown as Text;
    const rangeTarget = {
      startContainer: textNode,
      endContainer: textNode,
      startOffset: 6,
      endOffset: 11,
    } as unknown as Range;
    const clipContainer = {
      isConnected: true,
      getBoundingClientRect: () => ({ top: 42, bottom: 500, left: 0, right: 800 }),
      addEventListener: (_ev: string, fn: () => void) => scrollListeners.add(fn),
      removeEventListener: (_ev: string, fn: () => void) => scrollListeners.delete(fn),
    } as unknown as HTMLElement;

    const cleanup = animateTypewriterReveal([rangeTarget], {
      speedLevel: 1,
      clipContainer,
    });

    assert.equal(bodyChildren.length, 1, 'One typing caret should be mounted');
    assert.equal(bodyChildren[0].style.opacity, '0.85', 'Caret visible inside clipContainer');
    assert.equal(highlightsMap.get('ln-typing-hidden')?.size, 1, 'One hidden range registered');
    assert.equal(rafMap.size, 1, 'One rAF scheduled');
    assert.equal(scrollListeners.size, 1, 'Scroll clip listener attached');

    // Scroll out of clipContainer bounds (above topbar at y=10) -> caret hides immediately
    caretClientTop = 10;
    for (const fn of scrollListeners) fn();
    assert.equal(bodyChildren[0].style.opacity, '0', 'Caret must hide when scrolled above clipContainer');

    // Scroll back into bounds -> caret reappears
    caretClientTop = 200;
    for (const fn of scrollListeners) fn();
    assert.equal(bodyChildren[0].style.opacity, '0.85', 'Caret visible again inside clipContainer');

    // Cleanup releases caret, highlight, rAF, and scroll listener immediately
    cleanup();
    assert.equal(bodyChildren.length, 0, 'Caret removed on cleanup');
    assert.equal(highlightsMap.size, 0, 'Typing highlight registry cleaned up');
    assert.equal(rafMap.size, 0, 'Pending rAF cancelled on cleanup');
    assert.equal(scrollListeners.size, 0, 'Scroll listener removed on cleanup');
  } finally {
    (globalThis as Record<string, unknown>).window = prevWindow;
    (globalThis as Record<string, unknown>).document = prevDocument;
    (globalThis as Record<string, unknown>).CSS = prevCSS;
  }
});
