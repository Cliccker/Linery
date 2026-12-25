import test from 'node:test';
import assert from 'node:assert/strict';
import { computeWordStats, extractOutline } from '../src/lib/markdown.ts';

test('Issue #24: extractOutline matches fence character and length (tilde inside backticks, 3-bt inside 4-bt)', () => {
  const mdTildeInsideBackticks = [
    '# Real 1',
    '```md',
    '~~~',
    '# Fake inside code',
    '```',
    '## Real 2',
  ].join('\n');

  const outline1 = extractOutline(mdTildeInsideBackticks);
  assert.deepEqual(
    outline1.map((h) => ({ level: h.level, text: h.text, line: h.line })),
    [
      { level: 1, text: 'Real 1', line: 1 },
      { level: 2, text: 'Real 2', line: 6 },
    ]
  );

  const mdNestedBackticks = [
    '# Real 1',
    '````markdown',
    '```',
    '# Fake inside 4-bt code',
    '```',
    '````',
    '## Real 2',
  ].join('\n');

  const outline2 = extractOutline(mdNestedBackticks);
  assert.deepEqual(
    outline2.map((h) => ({ level: h.level, text: h.text, line: h.line })),
    [
      { level: 1, text: 'Real 1', line: 1 },
      { level: 2, text: 'Real 2', line: 7 },
    ]
  );
});

test('Issue #24: extractOutline preserves trailing # in C# / F# while stripping space-preceded closing ATX hashes', () => {
  const md = [
    '## C#',
    '## F#',
    '## Title ##',
    '## C# ###  ',
  ].join('\n');

  const outline = extractOutline(md);
  assert.deepEqual(
    outline.map((h) => ({ level: h.level, text: h.text })),
    [
      { level: 2, text: 'C#' },
      { level: 2, text: 'F#' },
      { level: 2, text: 'Title' },
      { level: 2, text: 'C#' },
    ]
  );
});

test('Issue #24: computeWordStats preserves intra-word hyphens and accurately counts CJK + Latin words', () => {
  const hyphenStats = computeWordStats('well-known state-of-the-art');
  assert.equal(hyphenStats.cjkChars, 0);
  assert.equal(hyphenStats.latinWords, 2);
  assert.equal(hyphenStats.totalWords, 2);

  const mixedStats = computeWordStats([
    '# 标题',
    '- first-item',
    '- second item',
    '---',
    '这是中文与 well-known 英文混排。',
  ].join('\n'));
  // CJK: 标题(2) + 这是中文与(5) + 英文混排(4) = 11
  // Latin: first-item(1) + second(1) + item(1) + well-known(1) = 4
  assert.equal(mixedStats.cjkChars, 11);
  assert.equal(mixedStats.latinWords, 4);
  assert.equal(mixedStats.totalWords, 15);
});
