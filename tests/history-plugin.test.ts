import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_HISTORY_PREFS,
  deserializeHistoryPrefs,
  formatHistoryBytes,
  formatVersionTimestamp,
  formatWordDelta,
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

  // Preview overlay: semantic diff classes, no text-white, no hardcoded hex colors
  const preview = readRepoFile('src/plugins/history/HistoryPreviewOverlay.tsx');
  assert.match(preview, /ln-diff-ins/);
  assert.match(preview, /ln-diff-del/);
  assert.doesNotMatch(preview, /\btext-white\b/);
  assert.doesNotMatch(preview, /#[0-9a-fA-F]{3,6}\b/);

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
