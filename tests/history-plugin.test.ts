import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';
import {
  DEFAULT_HISTORY_PREFS,
  deserializeHistoryPrefs,
  formatHistoryBytes,
  formatVersionIso,
  formatVersionTimeOnly,
  formatVersionTimestamp,
  formatWordDelta,
  getVersionDateGroupLabel,
  groupVersionsByDay,
  normalizeLineEndings,
  serializeHistoryPrefs,
  shouldRecordAutoSnapshot,
} from '../src/plugins/history/historyModel.ts';
import {
  computeManuscriptDiff,
  foldDiffBlocks,
  tokenizeForInlineDiff,
} from '../src/plugins/history/historyDiff.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const readRepoFile = (rel: string) => fs.readFileSync(path.join(repoRoot, rel), 'utf8');

test('historyModel: prefs serialization/deserialization handles invalid values gracefully', () => {
  assert.deepEqual(
    deserializeHistoryPrefs(serializeHistoryPrefs({ autoIntervalMin: 10, maxVersionsPerDoc: 100 })),
    { autoIntervalMin: 10, maxVersionsPerDoc: 100 }
  );
  assert.deepEqual(deserializeHistoryPrefs(undefined), DEFAULT_HISTORY_PREFS);
  assert.deepEqual(deserializeHistoryPrefs('{not-json'), DEFAULT_HISTORY_PREFS);
  assert.deepEqual(
    deserializeHistoryPrefs(JSON.stringify({ autoIntervalMin: 7, maxVersionsPerDoc: 999 })),
    DEFAULT_HISTORY_PREFS
  );
  assert.deepEqual(
    deserializeHistoryPrefs(JSON.stringify({ autoIntervalMin: 0, maxVersionsPerDoc: 20 })),
    { autoIntervalMin: 0, maxVersionsPerDoc: 20 }
  );
});

test('historyModel: shouldRecordAutoSnapshot gates auto, manual, leave, and manual-only modes', () => {
  const base = {
    lastSnapshotAtMs: 1_000_000,
    lastContent: '旧内容',
    nextContent: '新内容',
  };

  // Blank content never creates automatic snapshots
  assert.equal(
    shouldRecordAutoSnapshot({
      ...base,
      nextContent: '   \n\t ',
      source: 'leave',
      autoIntervalMin: 5,
      nowMs: 2_000_000,
    }),
    false
  );

  // Identical content skipped
  assert.equal(
    shouldRecordAutoSnapshot({
      ...base,
      nextContent: '旧内容',
      source: 'leave',
      autoIntervalMin: 5,
      nowMs: 2_000_000,
    }),
    false
  );

  // Manual-only mode blocks all auto snapshots
  assert.equal(
    shouldRecordAutoSnapshot({
      ...base,
      source: 'leave',
      autoIntervalMin: 0,
      nowMs: 2_000_000,
    }),
    false
  );

  // Auto save within 5-minute window is skipped; after 5 minutes is recorded
  assert.equal(
    shouldRecordAutoSnapshot({
      ...base,
      source: 'auto',
      autoIntervalMin: 5,
      nowMs: 1_000_000 + 4 * 60_000,
    }),
    false
  );
  assert.equal(
    shouldRecordAutoSnapshot({
      ...base,
      source: 'auto',
      autoIntervalMin: 5,
      nowMs: 1_000_000 + 5 * 60_000,
    }),
    true
  );

  // Manual Ctrl+S uses 60-second cooldown
  assert.equal(
    shouldRecordAutoSnapshot({
      ...base,
      source: 'manual',
      autoIntervalMin: 5,
      nowMs: 1_000_000 + 30_000,
    }),
    false
  );
  assert.equal(
    shouldRecordAutoSnapshot({
      ...base,
      source: 'manual',
      autoIntervalMin: 5,
      nowMs: 1_000_000 + 60_000,
    }),
    true
  );

  // Switching/leaving document captures unsaved changes immediately
  assert.equal(
    shouldRecordAutoSnapshot({
      ...base,
      source: 'leave',
      autoIntervalMin: 5,
      nowMs: 1_000_000 + 5_000,
    }),
    true
  );

  // First snapshot for a document always records
  assert.equal(
    shouldRecordAutoSnapshot({
      ...base,
      lastSnapshotAtMs: null,
      lastContent: null,
      source: 'auto',
      autoIntervalMin: 5,
      nowMs: 1_000_000,
    }),
    true
  );
});

test('historyModel: timestamp, word delta, and byte formatting', () => {
  const now = new Date(2026, 11, 29, 20, 30).getTime();
  const todayEarlier = new Date(2026, 11, 29, 9, 5).getTime();
  const yesterday = new Date(2026, 11, 28, 21, 15).getTime();
  const earlierYear = new Date(2026, 3, 2, 8, 0).getTime();
  const lastYear = new Date(2025, 10, 12, 14, 22).getTime();

  assert.equal(formatVersionTimestamp(todayEarlier, now), '今天 09:05');
  assert.equal(formatVersionTimestamp(yesterday, now), '昨天 21:15');
  assert.equal(formatVersionTimestamp(earlierYear, now), '04-02 08:00');
  assert.equal(formatVersionTimestamp(lastYear, now), '2025-11-12 14:22');
  assert.equal(formatVersionTimeOnly(todayEarlier), '09:05');
  assert.equal(getVersionDateGroupLabel(todayEarlier, now), '今天');
  assert.equal(getVersionDateGroupLabel(yesterday, now), '昨天');

  const grouped = groupVersionsByDay(
    [
      { id: '1', createdAtMs: now },
      { id: '2', createdAtMs: todayEarlier },
      { id: '3', createdAtMs: yesterday },
    ],
    now
  );
  assert.equal(grouped.length, 2);
  assert.equal(grouped[0].label, '今天');
  assert.equal(grouped[0].items.length, 2);
  assert.equal(grouped[1].label, '昨天');
  assert.equal(grouped[1].items.length, 1);

  assert.equal(formatWordDelta(120), '+120');
  assert.equal(formatWordDelta(-35), '-35');
  assert.equal(formatWordDelta(0), '±0');

  assert.equal(formatHistoryBytes(0), '0 B');
  assert.equal(formatHistoryBytes(512), '512 B');
  assert.equal(formatHistoryBytes(2048), '2.0 KB');
  assert.equal(formatHistoryBytes(2 * 1024 * 1024), '2.0 MB');
});

test('historyDiff: Chinese-aware inline diff isolates changed characters cleanly', () => {
  const tokens = tokenizeForInlineDiff('你好Linery 2026。');
  assert.deepEqual(tokens, ['你', '好', 'Linery', ' ', '2026', '。']);

  const identical = computeManuscriptDiff('同一段文字', '同一段文字');
  assert.equal(identical.identical, true);
  assert.equal(identical.addedCount, 0);
  assert.equal(identical.removedCount, 0);

  const edited = computeManuscriptDiff('窗外的雨下了一整夜。', '窗外的雪静静落了一整夜。');
  assert.equal(edited.identical, false);
  assert.equal(edited.blocks.length, 1);
  assert.equal(edited.blocks[0].kind, 'change');

  if (edited.blocks[0].kind === 'change') {
    assert.deepEqual(edited.blocks[0].spans, [
      { kind: 'equal', text: '窗外的' },
      { kind: 'delete', text: '雨下' },
      { kind: 'insert', text: '雪静静落' },
      { kind: 'equal', text: '了一整夜。' },
    ]);
  }
  assert.equal(edited.removedCount, 1);
  assert.equal(edited.addedCount, 1);
});

test('historyDiff: multi-paragraph diff, folding unchanged sections, and large-doc fallback', () => {
  const oldLines = Array.from({ length: 12 }, (_, i) => `第 ${i + 1} 行内容`);
  const newLines = [...oldLines];
  newLines[6] = '第 7 行已修改内容';

  const diff = computeManuscriptDiff(oldLines.join('\n'), newLines.join('\n'));
  assert.equal(diff.identical, false);

  const folded = foldDiffBlocks(diff.blocks, true, 1);
  assert.ok(folded.some((item) => item.kind === 'collapsed' && item.hiddenLineCount > 0));
  assert.ok(folded.some((item) => item.kind === 'change'));

  // Large document fallback (> 2000 lines) must complete quickly without error
  const hugeOld = Array.from({ length: 2200 }, (_, i) => `Line ${i}`).join('\n');
  const hugeNew = hugeOld.replace('Line 1100', 'Line 1100 updated');
  const start = Date.now();
  const hugeDiff = computeManuscriptDiff(hugeOld, hugeNew);
  const elapsedMs = Date.now() - start;
  assert.equal(hugeDiff.identical, false);
  assert.ok(hugeDiff.addedCount === 1 && hugeDiff.removedCount === 0);
  assert.ok(elapsedMs < 200, `Large diff took too long: ${elapsedMs}ms`);
});

test('historyPlugin: core isolation, lazy loading, IME safety, contrast tokens, and a11y', () => {
  // Core purity: core files must never import src/plugins/history directly
  for (const corePath of [
    'src/App.tsx',
    'src/components/Topbar.tsx',
    'src/components/Sidebar/LeftSidebar.tsx',
    'src/components/Editor/EditorContainer.tsx',
    'src/components/Settings/SettingsModal.tsx',
  ]) {
    const code = readRepoFile(corePath);
    assert.doesNotMatch(
      code,
      /plugins\/history/,
      `${corePath} must not import history plugin directly`
    );
  }

  // Lazy loading & plugin contract
  const indexCode = readRepoFile('src/plugins/history/index.tsx');
  assert.match(indexCode, /defaultEnabled:\s*false/);
  assert.match(indexCode, /onDisable\s*:/);
  assert.match(indexCode, /onEnable\s*:/);
  assert.match(indexCode, /lazy\(\(\)\s*=>\s*import\(['"]\.\/HistoryTimelinePanel['"]\)/);
  assert.match(indexCode, /lazy\(\(\)\s*=>\s*import\(['"]\.\/HistoryPreviewOverlay['"]\)/);
  assert.match(indexCode, /lazy\(\(\)\s*=>\s*import\(['"]\.\/HistoryPluginSettings['"]\)/);
  assert.doesNotMatch(indexCode, /from ['"]\.\/historyDiff['"]/);

  // Timeline panel: IME guard precedes Escape/Enter/preventDefault, readable <time> token, no hardcoded colors
  const timeline = readRepoFile('src/plugins/history/HistoryTimelinePanel.tsx');
  assert.match(timeline, /isComposing/);
  assert.match(timeline, /keyCode\s*===\s*229/);
  assert.match(timeline, /<time[^>]*--ink-secondary/);
  assert.doesNotMatch(timeline, /<time[^>]*--ink-muted/);
  assert.doesNotMatch(timeline, /\btext-white\b/);
  assert.doesNotMatch(timeline, /#[0-9a-fA-F]{3,6}\b/);

  // Ensure IME check appears before Escape/preventDefault inside onKeyDown handlers
  const keyDownMatches = timeline.matchAll(/onKeyDown=\{\(e\)\s*=>\s*\{([\s\S]*?)\n\s+\}\}/g);
  let checkedHandlers = 0;
  for (const m of keyDownMatches) {
    checkedHandlers += 1;
    const body = m[1];
    const imeIdx = body.indexOf('isComposing');
    const escIdx = body.indexOf("e.key === 'Escape'");
    const prevIdx = body.indexOf('e.preventDefault()');
    assert.ok(imeIdx > -1 && imeIdx < escIdx, 'IME guard must precede Escape handling');
    assert.ok(imeIdx < prevIdx, 'IME guard must precede preventDefault');
  }
  assert.ok(checkedHandlers >= 2, 'Expected IME guards on both composer and inline edit inputs');

  // Preview overlay: semantic diff classes, single-row header without in-body notices, no text-white or hex colors
  const preview = readRepoFile('src/plugins/history/HistoryPreviewOverlay.tsx');
  assert.match(preview, /ln-diff-ins/);
  assert.match(preview, /ln-diff-del/);
  assert.doesNotMatch(preview, /ln-notice/);
  assert.equal(
    (preview.match(/<SegmentedControl\b/g) ?? []).length,
    1,
    'HistoryPreviewOverlay must consolidate view & compare modes into a single SegmentedControl'
  );
  assert.match(preview, /role="menu"/);
  assert.doesNotMatch(preview, /\btext-white\b/);
  assert.doesNotMatch(preview, /#[0-9a-fA-F]{3,6}\b/);

  // Timeline panel: inline hover actions without permanent bottom divider row
  assert.doesNotMatch(
    timeline,
    /ln-hover-actions[^"]*border-t/,
    'HistoryTimelinePanel hover actions must stay inline without a permanent footer row'
  );

  // Entry consolidation: no duplicate StatusBar button since LeftSidebar already hosts the history tab
  assert.doesNotMatch(indexCode, /StatusBarWidgets\s*:/);

  // Settings panel: labels bound to selects, helper text uses --ink-secondary
  const settings = readRepoFile('src/plugins/history/HistoryPluginSettings.tsx');
  assert.match(settings, /htmlFor=\{intervalId\}/);
  assert.match(settings, /htmlFor=\{capId\}/);
  assert.doesNotMatch(settings, /<p[^>]*--ink-muted/);

  // Registry & CSS theme
  const registry = readRepoFile('src/plugins/registry.ts');
  assert.match(registry, /historyPlugin/);

  const css = readRepoFile('src/styles/theme.css');
  assert.match(css, /\.ln-diff-ins/);
  assert.match(css, /\.ln-diff-del/);
});

test('Issue #89: groupVersionsByDay deduplicates non-contiguous days and invalid timestamps never crash formatting', () => {
  const t29Late = new Date(2026, 11, 29, 20, 30).getTime();
  const t28Noon = new Date(2026, 11, 28, 12, 0).getTime();
  const t29Early = new Date(2026, 11, 29, 9, 5).getTime();

  const grouped = groupVersionsByDay(
    [
      { id: '1', createdAtMs: t29Late },
      { id: '2', createdAtMs: t28Noon },
      { id: '3', createdAtMs: t29Early },
    ],
    t29Late
  );
  const keys = grouped.map((g) => g.key);
  assert.equal(keys.length, new Set(keys).size, `Duplicate group keys emitted: ${JSON.stringify(keys)}`);
  assert.equal(grouped.length, 2);
  assert.deepEqual(
    grouped[0].items.map((i) => i.id),
    ['1', '3']
  );

  // Invalid timestamps must return safe fallbacks instead of NaN strings or throwing
  for (const badTs of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 1e20]) {
    assert.doesNotMatch(formatVersionTimeOnly(badTs), /NaN/);
    assert.doesNotMatch(getVersionDateGroupLabel(badTs, t29Late), /NaN/);
    assert.doesNotMatch(formatVersionTimestamp(badTs, t29Late), /NaN/);
    assert.equal(formatVersionIso(badTs), undefined);
    assert.equal(formatVersionIso(t29Late), new Date(t29Late).toISOString());
  }

  // #88: CRLF/LF normalization helper
  assert.equal(normalizeLineEndings('a\r\nb\r\nc'), 'a\nb\nc');
  assert.equal(normalizeLineEndings('a\nb'), 'a\nb');

  const badGrouped = groupVersionsByDay(
    [
      { id: 'bad-1', createdAtMs: Number.NaN },
      { id: 'bad-2', createdAtMs: Number.POSITIVE_INFINITY },
    ],
    t29Late
  );
  assert.equal(badGrouped.length, 1);
  assert.doesNotMatch(badGrouped[0].key, /NaN/);
  assert.doesNotMatch(badGrouped[0].label, /NaN/);

  // Timeline and preview must use formatVersionIso instead of raw .toISOString()
  const timeline = readRepoFile('src/plugins/history/HistoryTimelinePanel.tsx');
  const preview = readRepoFile('src/plugins/history/HistoryPreviewOverlay.tsx');
  assert.doesNotMatch(timeline, /\.toISOString\(\)/);
  assert.doesNotMatch(preview, /\.toISOString\(\)/);
});

test('Issues #81, #83, #84, #85: shortcut altKey isolation, modal/menu Escape & Tab guards, IME guards, and labeled metadata truncation', () => {
  // #81: App.tsx core Ctrl+S and sibling non-Alt shortcuts must exclude e.altKey
  const app = readRepoFile('src/App.tsx');
  assert.match(
    app,
    /mod\s*&&\s*!e\.altKey\s*&&\s*!e\.shiftKey\s*&&\s*e\.key\.toLowerCase\(\)\s*===\s*['"]s['"]/,
    'App.tsx Ctrl+S branch must guard !e.altKey so Ctrl+Alt+S reaches historyPlugin'
  );
  assert.match(
    app,
    /mod\s*&&\s*!e\.altKey\s*&&\s*e\.shiftKey\s*&&\s*e\.key\.toLowerCase\(\)\s*===\s*['"]s['"]/,
    'App.tsx Ctrl+Shift+S branch must guard !e.altKey'
  );
  // #84: App.tsx global Escape handlers must guard IME composition
  assert.match(
    app,
    /e\.key\s*===\s*['"]Escape['"][\s\S]{0,160}e\.isComposing/,
    'App.tsx Escape handler must check e.isComposing'
  );

  // #83: HistoryPreviewOverlay overflow menu closes on settingsModalOpen, guards dialog[open]/settingsModalOpen/IME on Escape, and closes on Tab/focus leave
  const preview = readRepoFile('src/plugins/history/HistoryPreviewOverlay.tsx');
  assert.match(
    preview,
    /useAppStore\(\(s\)\s*=>\s*s\.settingsModalOpen\)/,
    'HistoryPreviewOverlay must observe settingsModalOpen'
  );
  assert.match(
    preview,
    /if\s*\(\s*settingsModalOpen\s*&&\s*moreMenuOpen\s*\)/,
    'HistoryPreviewOverlay must close overflow menu when settingsModalOpen becomes true'
  );
  assert.match(
    preview,
    /document\.querySelector\(['"]dialog\[open\]['"]\)/,
    'HistoryPreviewOverlay capture-phase Escape listener must guard open native <dialog>'
  );
  assert.match(
    preview,
    /e\.isComposing/,
    'HistoryPreviewOverlay capture-phase Escape listener must guard e.isComposing'
  );
  assert.match(
    preview,
    /e\.key\s*===\s*['"]Tab['"]\s*&&\s*moreMenuOpen/,
    'HistoryPreviewOverlay trigger keydown must close overflow menu on Tab'
  );

  // #85: Labeled timeline row secondary metadata must prevent overflow into hover actions
  const timeline = readRepoFile('src/plugins/history/HistoryTimelinePanel.tsx');
  const labeledBranchMatch = timeline.match(/\{v\.label \? \(\s*<>([\s\S]*?)<\/>\s*\) : \(/);
  assert.ok(labeledBranchMatch, 'Expected labeled branch in HistoryTimelinePanel');
  const labeledBranch = labeledBranchMatch[1];
  assert.match(
    labeledBranch,
    /overflow-hidden/,
    'Labeled timeline metadata row must apply overflow-hidden'
  );
  assert.doesNotMatch(
    labeledBranch,
    /shrink-0">\s*\{v\.wordCount\}/,
    'Labeled timeline wordCount must not be shrink-0 outside a truncating container'
  );
});

test('Issues #81, #82, #84, #86, #88, #89: runtime verification of history plugin shortcuts, preview rendering, store deletion, and invalid timestamps', async () => {
  const server = await createServer({
    root: repoRoot,
    logLevel: 'silent',
    server: { middlewareMode: true, hmr: false },
    appType: 'custom',
  });

  try {
    const [{ historyPlugin }, { useHistoryStore }, { HistoryPreviewOverlay }, { HistoryTimelinePanel }, { useAppStore }, { api }] =
      await Promise.all([
        server.ssrLoadModule('/src/plugins/history/index.tsx'),
        server.ssrLoadModule('/src/plugins/history/useHistoryStore.ts'),
        server.ssrLoadModule('/src/plugins/history/HistoryPreviewOverlay.tsx'),
        server.ssrLoadModule('/src/plugins/history/HistoryTimelinePanel.tsx'),
        server.ssrLoadModule('/src/stores/useAppStore.ts'),
        server.ssrLoadModule('/src/lib/tauri.ts'),
      ]);

    const origRecord = api.historyRecordVersion;
    const origList = api.historyListVersions;
    const origGet = api.historyGetVersion;
    const origDelete = api.historyDeleteVersion;
    const origHistoryInit = { ...useHistoryStore.getInitialState() };
    const origAppInit = { ...useAppStore.getInitialState() };
    const origShowToast = useAppStore.getState().showToast;
    useAppStore.setState({ showToast: () => {} });
    // In Zustand v5, React SSR reads getServerSnapshot -> api.getInitialState()
    const syncForSsr = () => {
      Object.assign(useHistoryStore.getInitialState(), useHistoryStore.getState());
      Object.assign(useAppStore.getInitialState(), useAppStore.getState());
    };

    try {
      // #84: IME composition Escape must NOT close preview
      useHistoryStore.setState({ selectedVersionId: 'v-ime', selectedDetail: null });
      let imePrevented = false;
      const imeHandled = historyPlugin.handleKeyDown?.({
        key: 'Escape',
        code: 'Escape',
        keyCode: 229,
        isComposing: true,
        ctrlKey: false,
        metaKey: false,
        altKey: false,
        shiftKey: false,
        preventDefault: () => {
          imePrevented = true;
        },
      } as unknown as KeyboardEvent);
      assert.equal(imeHandled, false, 'IME Escape must not be intercepted by historyPlugin');
      assert.equal(imePrevented, false, 'IME Escape must not call preventDefault');
      assert.equal(useHistoryStore.getState().selectedVersionId, 'v-ime');

      // #81: macOS Cmd+Option+S produces e.key === 'ß' with e.code === 'KeyS'
      let manualCalled = 0;
      const origCreateManual = useHistoryStore.getState().createManualVersion;
      useHistoryStore.setState({
        createManualVersion: async () => {
          manualCalled += 1;
          return true;
        },
      });
      let macPrevented = false;
      const macHandled = historyPlugin.handleKeyDown?.({
        key: 'ß',
        code: 'KeyS',
        keyCode: 83,
        isComposing: false,
        ctrlKey: false,
        metaKey: true,
        altKey: true,
        shiftKey: false,
        preventDefault: () => {
          macPrevented = true;
        },
      } as unknown as KeyboardEvent);
      useHistoryStore.setState({ createManualVersion: origCreateManual });
      assert.equal(macHandled, true, 'macOS Cmd+Option+S (key=ß, code=KeyS) must trigger historyPlugin');
      assert.equal(macPrevented, true);
      assert.equal(manualCalled, 1);

      // #82: Empty snapshot in diff-current and diff-previous must render diff spans, not empty fallback
      const nowMs = Date.now();
      useAppStore.setState({
        currentFilePath: '/tmp/story.md',
        currentFileName: 'story.md',
        markdown: '当前新增正文',
        isDirty: false,
        settingsModalOpen: false,
      });
      useHistoryStore.setState({
        selectedVersionId: 'v-empty',
        detailLoading: false,
        viewMode: 'diff',
        compareTarget: 'current',
        onlyChanges: false,
        selectedDetail: {
          id: 'v-empty',
          filePath: '/tmp/story.md',
          createdAtMs: nowMs,
          wordCount: 0,
          wordDelta: -6,
          source: 'manual',
          label: '空版本',
          content: '',
          prevVersionId: 'v-prev',
          prevContent: '上一版旧正文',
        },
      });

      syncForSsr();
      const diffCurrentHtml = renderToStaticMarkup(
        React.createElement(HistoryPreviewOverlay, {
          onRestoreContent: async () => true,
          onCreateDocumentWithContent: () => {},
        })
      );
      assert.match(diffCurrentHtml, /<ins class="ln-diff-ins">当前新增正文<\/ins>/);
      assert.doesNotMatch(diffCurrentHtml, /该版本内容为空/);

      useHistoryStore.setState({ compareTarget: 'previous' });
      syncForSsr();
      const diffPrevHtml = renderToStaticMarkup(
        React.createElement(HistoryPreviewOverlay, {
          onRestoreContent: async () => true,
          onCreateDocumentWithContent: () => {},
        })
      );
      assert.match(diffPrevHtml, /<del class="ln-diff-del">上一版旧正文<\/del>/);
      assert.doesNotMatch(diffPrevHtml, /该版本内容为空/);

      // Empty snapshot in raw mode SHOULD show empty fallback
      useHistoryStore.setState({ viewMode: 'raw' });
      syncForSsr();
      const rawEmptyHtml = renderToStaticMarkup(
        React.createElement(HistoryPreviewOverlay, {
          onRestoreContent: async () => true,
          onCreateDocumentWithContent: () => {},
        })
      );
      assert.match(rawEmptyHtml, /该版本内容为空/);

      // #88: CRLF vs LF must keep "与当前稿一致" and disabled restore button consistent
      useAppStore.setState({ markdown: '第一行\n第二行' });
      useHistoryStore.setState({
        selectedVersionId: 'v-crlf',
        viewMode: 'diff',
        compareTarget: 'current',
        selectedDetail: {
          id: 'v-crlf',
          filePath: '/tmp/story.md',
          createdAtMs: nowMs,
          wordCount: 6,
          wordDelta: 0,
          source: 'auto',
          label: null,
          content: '第一行\r\n第二行',
          prevVersionId: null,
          prevContent: null,
        },
      });
      syncForSsr();
      const crlfHtml = renderToStaticMarkup(
        React.createElement(HistoryPreviewOverlay, {
          onRestoreContent: async () => true,
          onCreateDocumentWithContent: () => {},
        })
      );
      assert.match(crlfHtml, /与当前稿一致/);
      const restoreBtnMatch = crlfHtml.match(/<button[^>]*>[\s\S]*?恢复此版本[\s\S]*?<\/button>/);
      assert.ok(restoreBtnMatch, 'Expected restore button in HistoryPreviewOverlay');
      assert.match(
        restoreBtnMatch[0],
        /\bdisabled\b/,
        'Restore button must be disabled when CRLF snapshot matches LF current markdown'
      );
      assert.doesNotMatch(
        restoreBtnMatch[0],
        /ln-btn-primary/,
        'Restore button must not stay primary when CRLF snapshot matches LF current markdown'
      );

      // #89: Invalid timestamps must not crash HistoryTimelinePanel or HistoryPreviewOverlay render
      useHistoryStore.setState({
        trackedFilePath: '/tmp/story.md',
        versions: [
          {
            id: 'v-nan',
            filePath: '/tmp/story.md',
            createdAtMs: Number.NaN,
            wordCount: 10,
            wordDelta: 2,
            source: 'manual',
            label: '异常时间',
          },
        ],
        selectedVersionId: 'v-nan',
        selectedDetail: {
          id: 'v-nan',
          filePath: '/tmp/story.md',
          createdAtMs: Number.NaN,
          wordCount: 10,
          wordDelta: 2,
          source: 'manual',
          label: '异常时间',
          content: '测试正文',
          prevVersionId: null,
          prevContent: null,
        },
      });
      syncForSsr();
      const timelineNanHtml = renderToStaticMarkup(
        React.createElement(HistoryTimelinePanel, {
          onSaveDocument: async () => true,
        })
      );
      assert.doesNotMatch(timelineNanHtml, /NaN/);
      const previewNanHtml = renderToStaticMarkup(
        React.createElement(HistoryPreviewOverlay, {
          onRestoreContent: async () => true,
          onCreateDocumentWithContent: () => {},
        })
      );
      assert.doesNotMatch(previewNanHtml, /NaN/);

      // #86: Deleting predecessor of currently previewed version refreshes selectedDetail
      let getVersionCalls: string[] = [];
      api.historyDeleteVersion = async () => true;
      api.historyListVersions = async () => [
        {
          id: 'v2',
          filePath: '/tmp/story.md',
          createdAtMs: nowMs,
          wordCount: 12,
          wordDelta: 12,
          source: 'auto',
          label: null,
        },
      ];
      api.historyGetVersion = async (id: string) => {
        getVersionCalls.push(id);
        return {
          id: 'v2',
          filePath: '/tmp/story.md',
          createdAtMs: nowMs,
          wordCount: 12,
          wordDelta: 12,
          source: 'auto',
          label: null,
          content: '第二版内容',
          prevVersionId: null,
          prevContent: null,
        };
      };

      useHistoryStore.setState({
        selectedVersionId: 'v2',
        selectedDetail: {
          id: 'v2',
          filePath: '/tmp/story.md',
          createdAtMs: nowMs,
          wordCount: 12,
          wordDelta: 6,
          source: 'auto',
          label: null,
          content: '第二版内容',
          prevVersionId: 'v1',
          prevContent: '第一版内容',
        },
      });

      const deleted = await useHistoryStore.getState().deleteVersion('v1');
      assert.equal(deleted, true);
      assert.deepEqual(getVersionCalls, ['v2']);
      assert.equal(useHistoryStore.getState().selectedDetail?.prevVersionId, null);
      assert.equal(useHistoryStore.getState().selectedDetail?.prevContent, null);

      // #86 stale race guard: if user switches selectedVersionId while re-fetch is in flight, stale result must not overwrite
      let resolveStale!: (val: unknown) => void;
      api.historyGetVersion = async () =>
        new Promise((resolve) => {
          resolveStale = resolve;
        }) as ReturnType<typeof origGet>;

      useHistoryStore.setState({
        selectedVersionId: 'v2',
        selectedDetail: {
          id: 'v2',
          filePath: '/tmp/story.md',
          createdAtMs: nowMs,
          wordCount: 12,
          wordDelta: 6,
          source: 'auto',
          label: null,
          content: '第二版内容',
          prevVersionId: 'v1',
          prevContent: '第一版内容',
        },
      });

      const pendingDelete = useHistoryStore.getState().deleteVersion('v1');
      // Wait a microtask tick for historyDeleteVersion & historyListVersions to resolve and reach historyGetVersion
      await new Promise((r) => setTimeout(r, 10));
      // Simulate user switching preview to v3 before stale v2 response arrives
      useHistoryStore.setState({
        selectedVersionId: 'v3',
        selectedDetail: {
          id: 'v3',
          filePath: '/tmp/story.md',
          createdAtMs: nowMs + 1000,
          wordCount: 20,
          wordDelta: 8,
          source: 'manual',
          label: 'V3',
          content: '第三版内容',
          prevVersionId: 'v2',
          prevContent: '第二版内容',
        },
      });
      resolveStale({
        id: 'v2',
        filePath: '/tmp/story.md',
        createdAtMs: nowMs,
        wordCount: 12,
        wordDelta: 12,
        source: 'auto',
        label: null,
        content: '第二版内容',
        prevVersionId: null,
        prevContent: null,
      });
      await pendingDelete;
      assert.equal(useHistoryStore.getState().selectedVersionId, 'v3');
      assert.equal(useHistoryStore.getState().selectedDetail?.id, 'v3');
    } finally {
      api.historyRecordVersion = origRecord;
      api.historyListVersions = origList;
      api.historyGetVersion = origGet;
      api.historyDeleteVersion = origDelete;
      useAppStore.setState({ showToast: origShowToast });
      Object.assign(useHistoryStore.getInitialState(), origHistoryInit);
      Object.assign(useAppStore.getInitialState(), origAppInit);
    }
  } finally {
    await server.close();
  }
});
